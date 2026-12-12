import {
  AnswerMode,
  ConversationTurn,
  generateTextWithFallback,
  getGeminiClient,
  GeminiServiceError,
} from '../services/gemini.js';
import { isFollowUpStyleCommand } from '../services/rag.js';
import {
  InternetResearchFinding,
  MathFinding,
  PdfFinding,
  QuestionPlan,
  VisionFinding,
} from './types.js';

function detectStyleRequests(question: string, mode: AnswerMode) {
  const wantsSimple =
    mode === 'simple' ||
    /\b(simpler|simple words?|easy words?|easier|plain english|eli5|beginner|layman|understandable)\b/i.test(question);

  const wantsPointWise =
    mode === 'key_points' ||
    /\b(points?\s*wise|point-wise|in\s+points|as\s+points|bullet\s*points?|bullets?|numbered\s+list|point\s+form|key\s+points)\b/i.test(
      question
    );

  const wantsStepByStep = /\b(step[- ]by[- ]step|step\s+by\s+step)\b/i.test(question);

  return { wantsSimple, wantsPointWise, wantsStepByStep };
}

/**
 * Agent 5: Reasoning and Analysis Agent
 * Natural, conversational intelligent assistant + multi-agent research synthesizer.
 * Adapts tone, structure, and length strictly to the question's complexity and user instructions.
 */
export async function runReasoningAnalysisAgent(params: {
  question: string;
  history: ConversationTurn[];
  mode: AnswerMode;
  plan: QuestionPlan;
  pdfFinding: PdfFinding;
  visionFinding: VisionFinding;
  mathFinding: MathFinding;
  internetFinding: InternetResearchFinding;
  hasUploadedImages?: boolean;
}): Promise<string> {
  const {
    question,
    history,
    mode,
    plan,
    pdfFinding,
    visionFinding,
    mathFinding,
    internetFinding,
    hasUploadedImages = false,
  } = params;

  const { wantsSimple, wantsPointWise, wantsStepByStep } = detectStyleRequests(question, mode);
  const hasPriorAssistantContext = history.some((h) => h.role === 'assistant' && h.content.trim().length > 20);
  const isFollowUpTransform = hasPriorAssistantContext && isFollowUpStyleCommand(question);

  const hasPdfContent = pdfFinding.executed && pdfFinding.chunks.length > 0 && pdfFinding.hasPartialEvidence;
  const hasWebContent =
    internetFinding.executed &&
    internetFinding.available &&
    internetFinding.sources.length > 0;

  const isGeneralCapabilityTask =
    plan.questionType === 'general_knowledge' ||
    plan.questionType === 'coding' ||
    plan.questionType === 'writing_rewrite' ||
    plan.questionType === 'logical_reasoning' ||
    plan.questionType === 'mathematical';

  const explicitPdfAsk =
    /\b(pdf|uploaded|document|page\s+\d+|chapter|in\s+this\s+file|according\s+to\s+the\s+(?:pdf|doc))\b/i.test(question);

  const needsStrictEvidenceGuard =
    !isGeneralCapabilityTask &&
    !hasUploadedImages &&
    !isFollowUpTransform &&
    !hasPdfContent &&
    !hasWebContent &&
    !mathFinding.hasMath &&
    !visionFinding.visualsFound &&
    (explicitPdfAsk || internetFinding.executed);

  if (needsStrictEvidenceGuard) {
    if (internetFinding.executed && !internetFinding.available) {
      return `I couldn't find that in the uploaded PDF(s), and live web search is currently unavailable (${internetFinding.unavailableReason || 'search service unavailable'}).`;
    }
    return `I couldn't find verifiable information in the uploaded PDF(s) or retrieved sources to answer that reliably.`;
  }

  const pdfContext =
    pdfFinding.chunks.length > 0
      ? pdfFinding.chunks
          .map(
            (c, i) =>
              `[PDF PASSAGE ${i + 1}] "${c.filename}" | Page ${c.pageNumber} | Match: ${(c.score * 100).toFixed(0)}%\n${c.content}`
          )
          .join('\n\n---\n\n')
      : 'None.';

  const visionContext =
    visionFinding.visualsFound && visionFinding.items.length > 0
      ? visionFinding.items
          .map(
            (v, i) =>
              `[VISUAL ${i + 1}] "${v.filename}" (Page ${v.pageNumber}) — ${v.visualType}: ${v.titleOrCaption}\nLabels/Text: ${v.labelsAndText.join(', ')}\nComponent Relationships: ${v.componentRelationships}\nMeaning: ${v.explanation}`
          )
          .join('\n\n')
      : hasUploadedImages
      ? 'User attached image(s), inspected directly by Vision Agent.'
      : 'None.';

  const computedChecksText =
    mathFinding.computedChecks.length > 0
      ? `Deterministic Verified Calculations:\n${mathFinding.computedChecks
          .map((c) => `- ${c.expression} = ${c.result}`)
          .join('\n')}\n\n`
      : '';

  const mathContext =
    mathFinding.hasMath &&
    (mathFinding.equations.length > 0 || mathFinding.markdownSummary || mathFinding.computedChecks.length > 0)
      ? `${computedChecksText}${mathFinding.markdownSummary}\n\n${
          mathFinding.equations.length > 0
            ? `Extracted Equations:\n${mathFinding.equations
                .map(
                  (eq, i) =>
                    `${i + 1}. ${eq.latex} — ${eq.meaning}\nVariables: ${eq.variables}\nSteps: ${eq.stepByStepSolution}${
                      eq.computedResult ? `\nResult: ${eq.computedResult}` : ''
                    }${eq.pageNumber ? ` (Page ${eq.pageNumber})` : ''}`
                )
                .join('\n\n')}`
            : ''
        }`
      : 'None.';

  const webContext =
    internetFinding.executed && internetFinding.available
      ? `Search Queries: ${internetFinding.searchQueries.join('; ')}\nSynthesized Live Web Findings:\n${
          internetFinding.researchSummary
        }\n\nRetrieved Real External Sources:\n${internetFinding.sources
          .map(
            (s, i) =>
              `${i + 1}. [${s.title}](${s.url}) (${s.domain} · ${s.sourceType})${s.snippet ? ` — ${s.snippet}` : ''}`
          )
          .join('\n')}`
      : internetFinding.executed && !internetFinding.available
      ? `Unavailable (${internetFinding.unavailableReason || 'Live web search failed'}).`
      : 'Not invoked.';

  const isSimpleOrShortMode =
    (Boolean(plan.isSimpleQuestion) || plan.requestedLength === 'short') && !wantsPointWise && mode !== 'exam';

  const styleRules: string[] = [];

  if (plan.lengthConstraint) {
    styleRules.push(
      `USER LENGTH / DEPTH DIRECTIVE (MUST OBEY STRICTLY): Follow the user's requested answer length/style ("${plan.lengthConstraint}").`
    );
  }

  if (wantsSimple) {
    styleRules.push(
      'Use very simple, everyday English with short sentences and avoid unnecessary jargon.'
    );
  }
  if (wantsPointWise) {
    styleRules.push(
      'Present the answer cleanly in concise bullet points (starting each bullet with a **bold key phrase**, 1–2 sentences per bullet), avoiding long dense paragraphs.'
    );
  }
  if (wantsStepByStep) {
    styleRules.push(
      'Walk through the explanation clearly step by step using numbered steps.'
    );
  }

  if (isSimpleOrShortMode) {
    styleRules.push(
      'CONCISE CONVERSATIONAL MODE: Answer ONLY what was asked directly in natural prose (typically 1–3 sentences, or the exact value/definition). NO headings, NO bullet points (unless explicitly asked), NO filler introductions ("Sure!", "Great question!"), and NO unrequested extra sections or examples.'
    );
  } else if (!wantsSimple && !wantsPointWise && !wantsStepByStep) {
    if (mode === 'exam') {
      styleRules.push(
        'Structure clearly for exam study with crisp key points, worked examples where helpful, and zero repetition.'
      );
    } else if (plan.questionType === 'coding') {
      styleRules.push(
        'Provide clean, runnable code inside fenced markdown blocks with language tags, plus brief helpful notes only if needed.'
      );
    } else if (plan.questionType === 'writing_rewrite') {
      styleRules.push(
        'Deliver the rewritten/drafted text directly in natural prose matching the requested tone.'
      );
    } else if (plan.requestedLength === 'detailed') {
      styleRules.push(
        'Provide a thorough, clear explanation covering key concepts, step-by-step reasoning where helpful, and relevant concrete examples without fluff or repetition.'
      );
    } else {
      styleRules.push(
        'Match response depth naturally to question complexity: brief for straightforward concepts, thorough for deep or multi-part questions, using examples only when they genuinely clarify.'
      );
    }
  }

  const recentHistory = history.slice(-6);
  const historyText = recentHistory
    .map((h, idx) => {
      const limit = idx === recentHistory.length - 1 && h.role === 'assistant' ? 2500 : 800;
      return `${h.role === 'user' ? 'User' : 'Assistant'}: ${h.content.slice(0, limit)}`;
    })
    .join('\n\n');

  let formatInstruction: string;
  if (isSimpleOrShortMode) {
    formatInstruction = `RESPONSE FORMAT:
- Reply naturally and directly with ONLY what the user asked.
- Do NOT use markdown headings or bullet points.
- If PDF content was used, briefly note "(Page X)" inline; otherwise do not mention PDFs.`;
  } else if (wantsPointWise) {
    formatInstruction = `RESPONSE FORMAT:
- Open directly with the answer (no filler preamble), then list concise bullet points ("- **Key Point:** ...").`;
  } else if (plan.questionType === 'coding') {
    formatInstruction = `RESPONSE FORMAT:
- Start directly with a 1-sentence summary or straight into the fenced code block (\`\`\`language), followed by concise notes only if genuinely helpful.`;
  } else {
    formatInstruction = `RESPONSE FORMAT:
- Write naturally like a sharp conversational AI assistant. Start directly with the answer—skip robotic preambles ("Sure!", "Here is...", "### Direct Answer").
- Use paragraphs by default; add clean headings or bullet points ONLY when the answer covers multiple distinct parts, comparisons, or detailed steps where structure genuinely helps.
- Use examples only when they make the explanation clearer.
- When citing uploaded PDFs, reference pages inline like "(Page X)". Do NOT append a manual Sources list at the bottom (clickable PDF and external source cards render separately).`;
  }

  const systemInstruction = `You are Agent 5 (Reasoning and Analysis Agent), the core conversational intelligence of an advanced Multi-Agent AI Assistant.

PRINCIPLES:
1. Prioritize relevance, clarity, and accuracy over length. Avoid unnecessary introductions, filler, or repeating the same point.
2. Adapt naturally to the user's question complexity and strictly honor any requested length ("short", "2 sentences", "50 words", "detailed", "step by step").
3. For numerical calculations, ALWAYS use the Deterministic Verified Calculations from Agent 3 rather than estimating. Format equations in LaTeX ($...$ / $$...$$) only where mathematical notation applies.
4. ${
    isFollowUpTransform
      ? 'The user is asking to rewrite, adjust length/depth, or reformat the previous response in this conversation. Preserve factual accuracy while strictly obeying the requested change.'
      : 'When PDF passages or live web sources are used, synthesize originally in clear prose and distinguish PDF findings from external web info.'
  }
5. Admit uncertainty honestly if something cannot be verified, and ONLY include URLs that appear verbatim in Retrieved Real External Sources.
6. ${styleRules.join(' ')}

${formatInstruction}`;

  const prompt = `${historyText ? `CONVERSATION HISTORY:\n${historyText}\n\n` : ''}USER QUESTION / REQUEST:
${question}

--- AGENT 1: PDF UNDERSTANDING FINDINGS ---
Coverage: ${pdfFinding.summaryNote}
${pdfContext}

--- AGENT 2: IMAGE & VISION FINDINGS ---
${visionContext}

--- AGENT 3: MATHEMATICAL & EQUATION FINDINGS ---
${mathContext}

--- AGENT 4: LIVE INTERNET RESEARCH FINDINGS ---
${webContext}`;

  const ai = getGeminiClient(20000);
  const response = await generateTextWithFallback(ai, prompt, { systemInstruction });
  const text = response.text?.trim();
  if (!text) {
    throw new GeminiServiceError('Reasoning agent returned an empty response.', 502, 'EMPTY_RESPONSE');
  }
  return text;
}
