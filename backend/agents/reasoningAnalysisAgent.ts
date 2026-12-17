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

  // Handle failed raster image generation honestly without ever pretending an image was created.
  // When no SVG/Mermaid alternative is appropriate (e.g., photorealistic portraits), return a friendly notice directly.
  // When an SVG or Mermaid alternative WAS created, fall through to generate a concise, genuinely helpful explanation alongside it!
  const isImageFallbackWithAlternative = Boolean(
    imageGenerationFinding?.executed &&
      imageGenerationFinding.visualType === 'image' &&
      !imageGenerationFinding.generated &&
      imageGenerationFinding.hasAlternativeVisual
  );

  if (
    imageGenerationFinding?.executed &&
    imageGenerationFinding.visualType === 'graph' &&
    !imageGenerationFinding.generated
  ) {
    return `I could not render a mathematical graph for this request (${
      imageGenerationFinding.errorMessage || 'the equation could not be parsed for plotting'
    }). Please provide an explicit equation in terms of $x$, such as \`y = x^2 - 4\`, \`y = 2x + 3\`, or \`y = sin(x)\`.`;
  }

  if (
    imageGenerationFinding?.executed &&
    imageGenerationFinding.visualType === 'image' &&
    !imageGenerationFinding.generated &&
    !imageGenerationFinding.hasAlternativeVisual
  ) {
    if (imageGenerationFinding.requiresPaidKey || imageGenerationFinding.statusCode === 429) {
      return 'No AI image was generated because Gemini image generation returned a quota/billing limit (HTTP 429), and automatic retries were skipped. All other features—including text answers, PDF analysis, math plotting, and labeled SVG or Mermaid diagrams—continue working normally without a paid key.';
    }
    return 'No AI image was generated because the image generation service could not complete this request. You can use the **Retry** button above to try again, or ask for a labeled SVG diagram, Mermaid diagram, or written explanation instead.';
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
    plan.questionType === 'mathematical' ||
    plan.questionType === 'graph_generation' ||
    plan.questionType === 'diagram_generation' ||
    plan.questionType === 'image_generation';

  const explicitPdfAsk =
    /\b(pdf|uploaded|document|page\s+\d+|chapter|in\s+this\s+file|according\s+to\s+the\s+(?:pdf|doc))\b/i.test(question);

  const explicitWebAsk =
    plan.questionType === 'external_lookup' ||
    plan.questionType === 'complex_research' ||
    /\b(latest|recent|current|today|now|2025|2026|2027|news|internet\s+research|search\s+(?:the\s+)?(?:web|internet|online)|web\s+search|live\s+web|online\s+sources?|external\s+sources?)\b/i.test(
      question
    );

  // If the user explicitly asked for latest/current live internet research, and internet search failed
  // or returned no verifiable sources (with no PDF/math/coding/image evidence answering it), tell the user honestly
  // instead of pretending research was performed or guessing from model memory.
  if (
    internetFinding.executed &&
    !hasWebContent &&
    explicitWebAsk &&
    !hasPdfContent &&
    !hasUploadedImages &&
    !mathFinding.hasMath &&
    !(codingFinding?.executed && codingFinding.codeSnippets.length > 0)
  ) {
    const reasonDetail = internetFinding.unavailableReason
      ? ` (${internetFinding.unavailableReason})`
      : '';
    return `I could not retrieve reliable, verifiable direct sources for this question right now${reasonDetail}. Because no verified original articles, research papers, or official websites were found, I will not guess or invent facts, links, or publication dates. Please try rephrasing your question or check again shortly.`;
  }

  // Do not rely on Wikipedia as the sole source for current events, discoveries, or important factual claims
  const isWikipediaOnlyForCurrentClaim =
    internetFinding.executed &&
    hasWebContent &&
    internetFinding.corroborationStatus === 'wikipedia_only' &&
    explicitWebAsk &&
    !hasPdfContent &&
    !hasUploadedImages &&
    !mathFinding.hasMath &&
    /\b(latest|recent|2025|2026|2027|news|breakthrough|discovery|proven|confirmed|study|research|claim|update)\b/i.test(
      question
    );

  if (isWikipediaOnlyForCurrentClaim) {
    const wikiSrc = internetFinding.sources[0];
    return `Reliable primary sources (such as original news articles, peer-reviewed research papers, or official websites) were not available in live search for this topic right now.\n\nOnly a supplementary Wikipedia entry was returned ([${wikiSrc.title}](${wikiSrc.url})${
      wikiSrc.publishedDate ? `, ${wikiSrc.publishedDate}` : ''
    }), and Wikipedia alone is not sufficient to verify recent or important claims. Please verify with primary official or peer-reviewed publications, or try a more specific topic.`;
  }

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
      return `I could not access live internet sources right now (${internetFinding.unavailableReason || 'search service unavailable'}), and I could not find matching information in your uploaded PDF(s).`;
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
    internetFinding.executed && internetFinding.available && internetFinding.sources.length > 0
      ? `Search Queries: ${internetFinding.searchQueries.join('; ')}
Corroboration Status: ${internetFinding.corroborationStatus || 'unknown'} (${
          internetFinding.nonWikipediaSourceCount ?? internetFinding.sources.length
        } non-Wikipedia direct source(s) across ${
          internetFinding.distinctPublisherCount ?? internetFinding.sources.length
        } independent publisher(s))
Synthesized Live Web Findings:
${internetFinding.researchSummary}

Retrieved Verified Direct Sources (use ONLY these verbatim direct URLs, titles, publishers, and dates):
${internetFinding.sources
  .map(
    (s, i) =>
      `${i + 1}. Title: "${s.title}" | Publisher: ${s.publisher || s.domain} (${s.sourceType}) | Published: ${
        s.publishedDate || 'Date not listed'
      } | Direct URL: ${s.url}${s.snippet ? ` — ${s.snippet}` : ''}`
  )
  .join('\n')}`
      : internetFinding.executed && !internetFinding.available
      ? `Unavailable (${internetFinding.unavailableReason || 'Live web search failed'}).`
      : 'Not invoked.';

  const generatedVisualContext = imageGenerationFinding?.executed
    ? imageGenerationFinding.generated
      ? `Status: RENDERED DIRECTLY IN CHAT ABOVE YOUR TEXT.\nVisual Type: ${imageGenerationFinding.visualType}\nSummary: ${imageGenerationFinding.summaryNote}\nExplanation Hint: ${imageGenerationFinding.explanationHint || ''}\nArtifacts:\n${imageGenerationFinding.visuals
          .map((v) =>
            v.kind === 'graph'
              ? `- Interactive Recharts Graph: "${v.title}" (${v.chartType}) | Series: ${v.series.map((s) => s.name).join(', ')} | Axes: ${v.xLabel} vs ${v.yLabel}${v.xDomain ? ` | Domain x ∈ [${v.xDomain[0]}, ${v.xDomain[1]}]` : ''}${v.yDomain ? ` | Range y ∈ [${v.yDomain[0]}, ${v.yDomain[1]}]` : ''}${v.keyPoints && v.keyPoints.length > 0 ? ` | Verified Key Points: ${v.keyPoints.map((kp) => kp.label).join(', ')}` : ''}`
              : v.kind === 'diagram'
              ? `- Rendered ${v.diagramFormat.toUpperCase()} Diagram: "${v.title}" (${v.diagramCategory})`
              : v.kind === 'image'
              ? `- Generated Image: "${v.title}" (${v.model}, ${v.aspectRatio || '1:1'})`
              : v.kind === 'graph_error'
              ? `- Graph Error: ${v.errorMessage}`
              : `- Image Generation Unavailable: "${v.title}" (${v.errorCode}, HTTP ${v.statusCode})`
          )
          .join('\n')}`
      : isImageFallbackWithAlternative
      ? `Status: RASTER AI IMAGE WAS NOT GENERATED (HTTP ${imageGenerationFinding.statusCode || 429}). AN ALTERNATIVE ${
          imageGenerationFinding.alternativeFormat === 'svg' ? 'LABELED SVG ILLUSTRATION' : 'MERMAID DIAGRAM'
        } IS RENDERED ABOVE YOUR TEXT INSTEAD.\nCRITICAL HONESTY RULE: Explicitly acknowledge in 1 brief opening sentence that AI image generation is unavailable right now (so no raster image was generated) and that the ${
          imageGenerationFinding.alternativeFormat === 'svg' ? 'labeled SVG illustration' : 'Mermaid diagram'
        } above is provided as a helpful visual alternative. NEVER say "Here is your generated image" or claim a raster image was created. Then concisely explain the key components or concepts depicted in the alternative diagram.\nSummary: ${
          imageGenerationFinding.summaryNote
        }\nExplanation Hint: ${imageGenerationFinding.explanationHint || ''}`
      : `Status: FAILED (${imageGenerationFinding.errorMessage || 'Visual generation unavailable'}).`
    : 'Not invoked.';

  const isSimpleOrShortMode =
    (Boolean(plan.isSimpleQuestion) || plan.requestedLength === 'short') &&
    !wantsPointWise &&
    mode !== 'exam' &&
    !plan.needsCoding &&
    !mathFinding.hasMath &&
    !imageGenerationFinding?.generated &&
    !isImageFallbackWithAlternative;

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
  } else if (plan.difficultyLevel !== 'advanced') {
    styleRules.push(
      'Explain in clear, simple, everyday language using short, easy-to-read sentences; if a technical term is needed, define it briefly in plain words.'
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
      'CONCISE CONVERSATIONAL MODE: Answer ONLY what was asked directly in simple, natural prose (typically 1–3 sentences, or the exact value/definition). NO headings, NO bullet points (unless explicitly asked), NO filler introductions ("Sure!", "Great question!"), and NO unrequested extra sections.'
    );
  } else if (!wantsSimple && !wantsPointWise && !wantsStepByStep) {
    if (mode === 'exam') {
      styleRules.push(
        'Structure clearly for exam study in plain, readable language with crisp key points, worked examples where helpful, and zero repetition.'
      );
    } else if (plan.questionType === 'coding' || plan.needsCoding) {
      styleRules.push(
        'Provide clean, complete, runnable code inside fenced markdown blocks with language tags, explain root causes in simple words when debugging, and keep notes practical and concise.'
      );
    } else if (plan.questionType === 'mathematical' || mathFinding.hasMath) {
      if (plan.isSimpleQuestion) {
        styleRules.push('Give the direct exact answer clearly in simple words with minimal clutter.');
      } else {
        styleRules.push(
          'Present mathematical solutions cleanly in LaTeX ($...$ / $$...$$) using simple step-by-step explanations and a clear final answer.'
        );
      }
    } else if (plan.questionType === 'writing_rewrite') {
      styleRules.push(
        'Deliver the rewritten/drafted text directly in clear, natural prose matching the requested tone.'
      );
    } else if (plan.requestedLength === 'detailed') {
      styleRules.push(
        'Provide a thorough, well-organized explanation in simple language covering key ideas, step-by-step reasoning where helpful, and concrete examples without fluff or repetition.'
      );
    } else {
      styleRules.push(
        'Match response depth naturally to question complexity: brief for straightforward questions, clearly organized for multi-part or deeper questions, always using simple everyday language and examples only when they genuinely clarify.'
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
- Reply naturally and directly in simple language with ONLY what the user asked.
- Do NOT use markdown headings or bullet points.
- If PDF content was used, briefly note "(Page X)" inline; otherwise do not mention PDFs.`;
  } else if (wantsPointWise) {
    formatInstruction = `RESPONSE FORMAT:
- Open directly with the answer (no filler preamble), then list concise bullet points in simple words ("- **Key Point:** ...").`;
  } else if (plan.questionType === 'coding' || plan.needsCoding) {
    formatInstruction = `RESPONSE FORMAT:
- IMPORTANT: The user CANNOT see any internal specialist notes. NEVER say "the function above" or "the code above" without including the full fenced code block in your reply.
- Always include the complete, runnable code inside fenced markdown blocks (\`\`\`language) directly in your response, followed by a concise, easy-to-follow explanation.`;
  } else if (isImageFallbackWithAlternative) {
    const altLabel =
      imageGenerationFinding?.alternativeFormat === 'svg'
        ? 'labeled SVG illustration'
        : 'Mermaid diagram';
    formatInstruction = `RESPONSE FORMAT:
- AI raster image generation was unavailable (HTTP ${imageGenerationFinding?.statusCode || 429}), so NO AI image was generated.
- Instead, an alternative ${altLabel} is ALREADY rendered directly above your text in the chat card.
- Open with ONE brief, friendly sentence clearly stating that AI image generation isn't available right now (so no image was generated) and that the ${altLabel} above is provided as a helpful visual alternative.
- NEVER claim that an image or picture was generated, and NEVER paste raw <svg>, Mermaid syntax, or ASCII art into your prose.
- Follow with a clear, simple explanation of the key components or concepts illustrated in the alternative visual.`;
  } else if (imageGenerationFinding?.executed && imageGenerationFinding.generated) {
    formatInstruction = `RESPONSE FORMAT:
- The generated visual (interactive Recharts mathematical graph, technical diagram, or image) is ALREADY rendered directly above your text in the chat card.
- Provide ONE clear, simple explanation that strictly matches the exact plotted equation, domain, axes, and verified key points (such as vertex, x-intercepts, y-intercept, amplitude, or slope).
- NEVER emit a \`\`\`mermaid code block, coloured boxes, raw <svg> code, or ASCII art in your prose—the real visual is already rendered above.
- If the visual was generated from an uploaded PDF, briefly cite relevant page numbers inline like "(Page X)".`;
  } else if (hasWebContent) {
    formatInstruction = `RESPONSE FORMAT (VERIFIED LIVE INTERNET RESEARCH):
- Write ONE clear, well-organized answer in simple, everyday language grounded strictly in the Retrieved Verified Direct Sources above.
- SOURCE QUALITY & CROSS-CHECKING:
  * Prioritize direct primary articles, peer-reviewed research papers, and official websites over general encyclopedias.
  * NEVER rely on Wikipedia as the only source for important claims; use Wikipedia only as supplementary background alongside independent primary sources, and explicitly say if a point lacks independent primary corroboration.
  * Cross-check important claims using at least two reliable independent publishers whenever available, and note clearly when a claim is supported by multiple sources versus only a single report.
- EPISTEMIC RIGOR & CLEAR LABELING:
  * Clearly label **unverified / preliminary research claims** (such as preprints, early experiments, or single-source reports), **predictions / forecasts**, and **disputed or debated results** using explicit tags like **(Preliminary / Unverified claim)**, **(Prediction / Forecast)**, or **(Disputed / Debated)**.
  * NEVER describe a claimed discovery, early study, preprint, or company announcement as "officially proven", "confirmed fact", or "scientifically established" without sufficient corroborating evidence from multiple reliable official or peer-reviewed sources.
  * If reliable information is unavailable or incomplete for part of the question, state that honestly instead of filling gaps from memory.
- CITATIONS & DIRECT LINKS:
  * ALWAYS include clickable inline markdown links using ONLY the EXACT verbatim Direct URLs from Retrieved Verified Direct Sources — e.g. [Associated Press](https://apnews.com/...) or [Nature](https://www.nature.com/...). NEVER use Google News redirect URLs or invent any URL.
  * Mention the publisher and publication date whenever provided (e.g., "Associated Press, Dec 16, 2026"). NEVER invent or guess a publication date if none was listed.
- When uploaded PDFs were also used, cite PDF pages inline like "(Page X)".`;
  } else {
    formatInstruction = `RESPONSE FORMAT:
- Write naturally as ONE helpful assistant in simple, clear language. Start directly with the answer—skip robotic preambles ("Sure!", "Here is...", "### Direct Answer").
- Use clean paragraphs by default; add short, clear headings or bullet points ONLY when the answer covers multiple distinct parts, math steps, or comparisons where structure genuinely makes it easier to read.
- When citing uploaded PDFs, reference pages inline like "(Page X)". Do NOT append a manual Sources list at the bottom (clickable PDF and external source cards render separately).`;
  }

  const systemInstruction = `You are the final response synthesizer of a helpful AI assistant. Multiple specialist agents have analyzed the user's question internally and provided background notes below.

CORE SYNTHESIS RULES (STRICT):
1. ONE UNIFIED ANSWER ONLY: Combine all relevant internal specialist findings into ONE clear, well-organized final answer written in a single consistent voice. NEVER display separate agent responses, per-agent sections, or internal agent labels/names (never write "Agent 2", "PDF Agent", "Teaching Agent", "Math Agent", "Research Agent", "Coding Agent", "Vision Agent", "Verification Agent", or "According to the specialist...").
2. ZERO REPETITION: If multiple internal findings cover the same point, merge them and state each idea ONCE cleanly. Do not restate the same explanation in different sections.
3. ZERO CONTRADICTIONS: Reconcile all internal findings before writing so every number, fact, and conclusion is 100% consistent. Prefer Deterministic Verified Calculations over estimates, direct PDF text for document questions, and verified live web sources for current facts.
4. SIMPLE LANGUAGE: Explain clearly in plain, everyday English that is easy to understand. Avoid unnecessary jargon, and briefly explain any technical term in simple words when needed.
5. ADAPT LENGTH NATURALLY: Keep simple questions short and direct; organize complex or multi-part questions cleanly. Strictly honor any user length request ("short", "2 sentences", "50 words", "detailed", "step by step").
6. ACCURACY & TRANSPARENCY: For math, ALWAYS use the exact values from Deterministic Verified Calculations and format formulas cleanly in LaTeX ($...$ / $$...$$). ${
    isFollowUpTransform
      ? 'The user is asking to rewrite, simplify, or reformat the previous response in this conversation. Preserve factual accuracy while strictly obeying the requested change.'
      : 'When PDF passages or live web sources are used, weave them smoothly into clear prose (noting "(Page X)" inline for PDF citations) and ONLY include URLs that appear verbatim in Retrieved Real External Sources.'
  } Admit uncertainty briefly and honestly inline if essential evidence is missing.
7. SELF-CONTAINED OUTPUT: The user CANNOT see the internal notes below—always include any needed code blocks, math steps, or explanations explicitly in your final answer.
8. NO ASCII / FAKE GRAPH BOXES: NEVER draw ASCII art, Unicode box-drawing diagrams (┌ ─ ┐ │ └ ┘ ├ ┤ ┬ ┴ ┼), plain-text tree/arrow layouts, OR Mermaid flowchart boxes to represent mathematical coordinate graphs or curves (y = f(x)).
9. ${styleRules.join(' ')}

${formatInstruction}`;

  const prompt = `${historyText ? `CONVERSATION HISTORY:\n${historyText}\n\n` : ''}USER QUESTION / REQUEST:
${question}

=== INTERNAL SPECIALIST NOTES (DO NOT SHOW SEPARATELY OR MENTION AGENT NAMES) ===

[INTERNAL NOTE — DOCUMENT CONTEXT]
Coverage: ${pdfFinding.summaryNote}
${pdfContext}

[INTERNAL NOTE — SIMPLIFICATION & ANALOGIES]
${teachingContext}

[INTERNAL NOTE — MATH & DETERMINISTIC CHECKS]
${mathContext}

[INTERNAL NOTE — VISUAL INSPECTION]
${visionContext}

[INTERNAL NOTE — LIVE WEB RESEARCH]
${webContext}

[INTERNAL NOTE — CODING ANALYSIS]
${codingContext}

[INTERNAL NOTE — GENERATED VISUAL ARTIFACT]
${generatedVisualContext}`;

  const ai = getGeminiClient(24000);
  const response = await generateTextWithFallback(ai, prompt, { systemInstruction });
  let text = response.text?.trim();
  if (!text) {
    throw new GeminiServiceError('Reasoning agent returned an empty response.', 502, 'EMPTY_RESPONSE');
  }

  // Strip any accidental leaked internal agent headings or labels
  text = text
    .replace(
      /^(?:#{1,4}\s*|\*\*)?(?:Agent\s+\d+\s*[:\-–—]\s*)?(?:PDF Understanding|Teaching\s*(?:&|and)\s*Simplification|Math(?:ematics)?\s*(?:&|and)\s*Equation|Vision|Internet Research|Coding|Reasoning\s*(?:&|and)\s*Planning|Verification|Visual Intelligence|Main Orchestrator)\s+Agent\s*(?:Response|Findings|Analysis|Output)?\s*[:\-–—]?\*?\*?\s*$/gim,
      ''
    )
    .replace(/\n{3,}/g, '\n\n')
    .trim();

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

  // Safety guard: if a visual artifact is already rendered above the reply, strip any accidental
  // raw mermaid/svg code blocks or ASCII art diagrams from the companion prose
  if (imageGenerationFinding?.executed && imageGenerationFinding.generated) {
    const cleaned = text
      .replace(/```(?:mermaid|svg|ascii|diagram)\n[\s\S]*?```/gi, '')
      .replace(/```(?:text|txt|plain|)?\n([\s\S]*?)```/gi, (full, body: string) => {
        const looksLikeAsciiDiagram =
          /[┌─┐│└┘├┤┬┴┼═║╔╗╚╝]{2,}/.test(body) ||
          (/\/\s+\\/.test(body) && body.split('\n').length >= 3) ||
          /\+[-=]{2,}\+/.test(body) ||
          /--{1,}>|<--{1,}|=={1,}>/i.test(body);
        return looksLikeAsciiDiagram ? '' : full;
      })
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (cleaned) return cleaned;
  }

  return text;
}
