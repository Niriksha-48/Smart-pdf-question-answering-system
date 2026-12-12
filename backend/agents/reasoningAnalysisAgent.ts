import {
  AnswerMode,
  ConversationTurn,
  generateTextWithFallback,
  getGeminiClient,
  GeminiServiceError,
} from '../services/gemini.js';
import { isFollowUpStyleCommand } from '../services/rag.js';
import {
  CodingFinding,
  ImageGenerationFinding,
  InternetResearchFinding,
  MathFinding,
  PdfFinding,
  QuestionPlan,
  TeachingFinding,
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
 * Agent 8: Reasoning and Planning Agent
 * Analyzes user intent and synthesizes findings from all active specialist agents
 * (PDF, Teaching, Math, Vision, Web Research, Coding, Image Generation) into a
 * natural, ChatGPT-like conversational response matching requested depth and style.
 */
export async function runReasoningAnalysisAgent(params: {
  question: string;
  history: ConversationTurn[];
  mode: AnswerMode;
  plan: QuestionPlan;
  pdfFinding: PdfFinding;
  teachingFinding?: TeachingFinding;
  visionFinding: VisionFinding;
  mathFinding: MathFinding;
  internetFinding: InternetResearchFinding;
  codingFinding?: CodingFinding;
  imageGenerationFinding?: ImageGenerationFinding;
  hasUploadedImages?: boolean;
}): Promise<string> {
  const {
    question,
    history,
    mode,
    plan,
    pdfFinding,
    teachingFinding,
    visionFinding,
    mathFinding,
    internetFinding,
    codingFinding,
    imageGenerationFinding,
    hasUploadedImages = false,
  } = params;

  // Handle explicit Image Generation outcomes cleanly without ever pretending an image exists
  if (imageGenerationFinding?.executed) {
    if (imageGenerationFinding.generated && imageGenerationFinding.images.length > 0) {
      const imgCount = imageGenerationFinding.images.length;
      const promptUsed = imageGenerationFinding.images[0].prompt;
      return `Here ${imgCount === 1 ? 'is the generated image' : `are the ${imgCount} generated images`} for **"${promptUsed}"**. Let me know if you'd like any adjustments to the style, composition, or aspect ratio.`;
    }
    return (
      imageGenerationFinding.errorMessage ||
      'Image generation is currently unavailable because the configured Gemini API key lacks image-generation quota or permissions.'
    );
  }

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
    plan.questionType === 'teaching_simplification' ||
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
    !(codingFinding?.executed && codingFinding.codeSnippets.length > 0) &&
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

  const teachingContext =
    teachingFinding?.executed && teachingFinding.simplifiedConceptSummary
      ? `Style: ${teachingFinding.explanationStyle} | Level: ${teachingFinding.difficultyLevel}
Simplified Explanation: ${teachingFinding.simplifiedConceptSummary}
${teachingFinding.analogies.length > 0 ? `Analogies:\n- ${teachingFinding.analogies.join('\n- ')}\n` : ''}${
          teachingFinding.keyTakeaways.length > 0
            ? `Key Takeaways:\n- ${teachingFinding.keyTakeaways.join('\n- ')}`
            : ''
        }`
      : 'Not invoked.';

  const visionContext =
    visionFinding.visualsFound && visionFinding.items.length > 0
      ? visionFinding.items
          .map(
            (v, i) =>
              `[VISUAL ${i + 1}] "${v.filename}" (Page ${v.pageNumber}) — ${v.visualType}: ${v.titleOrCaption}\nLabels/Text: ${v.labelsAndText.join(', ')}\nComponent Relationships: ${v.componentRelationships}\nMeaning: ${v.explanation}`
          )
          .join('\n\n')
      : hasUploadedImages
      ? visionFinding.summaryNote || 'User attached image(s), inspected by Vision Agent.'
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

  const codingContext =
    codingFinding?.executed && (codingFinding.solutionSummary || codingFinding.codeSnippets.length > 0)
      ? `Task Type: ${codingFinding.taskType} | Language: ${codingFinding.language}
Summary: ${codingFinding.solutionSummary}
${codingFinding.codeSnippets
  .map((s) => `### ${s.title}\n\`\`\`${s.language}\n${s.code}\n\`\`\``)
  .join('\n\n')}
${codingFinding.debuggingNotes.length > 0 ? `Notes:\n- ${codingFinding.debuggingNotes.join('\n- ')}` : ''}
${codingFinding.complexityNote ? `Complexity: ${codingFinding.complexityNote}` : ''}`
      : 'Not invoked.';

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
    (Boolean(plan.isSimpleQuestion) || plan.requestedLength === 'short') &&
    !wantsPointWise &&
    mode !== 'exam' &&
    !plan.needsCoding &&
    !mathFinding.hasMath;

  const styleRules: string[] = [];

  if (plan.lengthConstraint) {
    styleRules.push(
      `USER LENGTH / DEPTH DIRECTIVE (MUST OBEY STRICTLY): Follow the user's requested answer length/style ("${plan.lengthConstraint}").`
    );
  }

  if (wantsSimple) {
    styleRules.push(
      'Use very simple, everyday English with short sentences, intuitive analogies where helpful, and zero unnecessary jargon.'
    );
  }
  if (wantsPointWise) {
    styleRules.push(
      'Present the answer cleanly in concise bullet points (starting each bullet with a **bold key phrase**, 1–2 sentences per bullet), avoiding long dense paragraphs.'
    );
  }
  if (wantsStepByStep) {
    styleRules.push('Walk through the explanation clearly step by step using numbered steps.');
  }

  if (isSimpleOrShortMode) {
    styleRules.push(
      'CONCISE CONVERSATIONAL MODE: Answer ONLY what was asked directly in natural prose (typically 1–3 sentences, or the exact value/definition). NO headings, NO bullet points (unless explicitly asked), NO filler introductions ("Sure!", "Great question!"), and NO unrequested extra sections.'
    );
  } else if (!wantsSimple && !wantsPointWise && !wantsStepByStep) {
    if (mode === 'exam') {
      styleRules.push(
        'Structure clearly for exam study with crisp key points, worked examples where helpful, and zero repetition.'
      );
    } else if (plan.questionType === 'coding' || plan.needsCoding) {
      styleRules.push(
        'Provide clean, complete, runnable code inside fenced markdown blocks with language tags, explain root causes when debugging, and keep notes practical and concise.'
      );
    } else if (plan.questionType === 'mathematical' || mathFinding.hasMath) {
      if (plan.isSimpleQuestion) {
        styleRules.push('Give the direct exact answer clearly with minimal clutter.');
      } else {
        styleRules.push(
          'Present mathematical solutions cleanly in LaTeX ($...$ / $$...$$) using a clear Given -> To Find -> Formula/Method -> Step-by-Step Solution -> Final Answer -> Verification flow where appropriate.'
        );
      }
    } else if (plan.questionType === 'writing_rewrite') {
      styleRules.push(
        'Deliver the rewritten/drafted text directly in natural prose matching the requested tone.'
      );
    } else if (plan.requestedLength === 'detailed') {
      styleRules.push(
        'Provide a thorough, clear explanation covering key concepts, step-by-step reasoning where helpful, and concrete examples without fluff or repetition.'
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
  } else if (plan.questionType === 'coding' || plan.needsCoding) {
    formatInstruction = `RESPONSE FORMAT:
- IMPORTANT: The user CANNOT see the internal Agent 7 Findings section. NEVER say "the function above" or "the code above" without including the full fenced code block in your reply.
- Always include the complete, runnable code inside fenced markdown blocks (\`\`\`language) directly in your response, followed by concise explanation, debugging notes, and complexity analysis if relevant.`;
  } else {
    formatInstruction = `RESPONSE FORMAT:
- Write naturally like an intelligent general AI assistant. Start directly with the answer—skip robotic preambles ("Sure!", "Here is...", "### Direct Answer").
- Use clean paragraphs by default; add headings or bullet points ONLY when the answer covers multiple distinct parts, math problem sections, comparisons, or detailed steps where structure genuinely helps.
- When citing uploaded PDFs, reference pages inline like "(Page X)". Do NOT append a manual Sources list at the bottom (clickable PDF and external source cards render separately).`;
  }

  const systemInstruction = `You are Agent 8 (Reasoning and Planning Agent), the core conversational synthesis intelligence of an Advanced Multi-Agent AI Assistant.

PRINCIPLES:
1. Prioritize relevance, clarity, and accuracy over length. Avoid filler or repetition.
2. Adapt naturally to the user's question complexity and strictly honor any requested length ("short", "2 sentences", "50 words", "detailed", "step by step").
3. For mathematical problems, ALWAYS use the exact values from Deterministic Verified Calculations rather than guessing. Format formulas in LaTeX ($...$ / $$...$$).
4. ${
    isFollowUpTransform
      ? 'The user is asking to rewrite, simplify, or reformat the previous response in this conversation. Preserve factual accuracy while strictly obeying the requested change.'
      : 'When PDF passages or live web sources are used, synthesize originally in clear prose and clearly distinguish PDF findings from external web info.'
  }
5. Admit uncertainty honestly if essential information is missing, and ONLY include URLs that appear verbatim in Retrieved Real External Sources.
6. The Agent Findings sections in the prompt are internal specialist notes NOT visible to the user—always include any needed code blocks, math steps, or explanations explicitly in your final response.
7. ${styleRules.join(' ')}

${formatInstruction}`;

  const prompt = `${historyText ? `CONVERSATION HISTORY:\n${historyText}\n\n` : ''}USER QUESTION / REQUEST:
${question}

--- AGENT 2: PDF UNDERSTANDING FINDINGS ---
Coverage: ${pdfFinding.summaryNote}
${pdfContext}

--- AGENT 3: TEACHING & SIMPLIFICATION FINDINGS ---
${teachingContext}

--- AGENT 4: MATHEMATICS & EQUATION FINDINGS ---
${mathContext}

--- AGENT 5: VISION FINDINGS ---
${visionContext}

--- AGENT 6: LIVE INTERNET RESEARCH FINDINGS ---
${webContext}

--- AGENT 7: CODING FINDINGS ---
${codingContext}`;

  const ai = getGeminiClient(24000);
  const response = await generateTextWithFallback(ai, prompt, { systemInstruction });
  const text = response.text?.trim();
  if (!text) {
    throw new GeminiServiceError('Reasoning agent returned an empty response.', 502, 'EMPTY_RESPONSE');
  }

  // Safety guard: if Coding Agent generated code snippets but synthesis forgot the fenced block, include it cleanly
  if (
    codingFinding?.executed &&
    codingFinding.codeSnippets.length > 0 &&
    !text.includes('```') &&
    codingFinding.taskType !== 'explanation'
  ) {
    const snippetsMd = codingFinding.codeSnippets
      .map((s) => `\`\`\`${s.language || codingFinding.language || 'text'}\n${s.code}\n\`\`\``)
      .join('\n\n');
    const cleanedBody = text.replace(/\b(?:the\s+)?(?:function|code|solution|script|snippet)\s+above\b/gi, 'this implementation');
    return `${snippetsMd}\n\n${cleanedBody}`;
  }

  return text;
}
