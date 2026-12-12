import { runImageVisionAgent } from '../agents/imageVisionAgent.js';
import { runInternetResearchAgent } from '../agents/internetResearchAgent.js';
import { runMathEquationAgent } from '../agents/mathEquationAgent.js';
import { runPdfUnderstandingAgent } from '../agents/pdfUnderstandingAgent.js';
import { runReasoningAnalysisAgent } from '../agents/reasoningAnalysisAgent.js';
import {
  AgentId,
  AgentLifecycleStatus,
  AgentStatusItem,
  InternetResearchFinding,
  MathFinding,
  OrchestratorInput,
  OrchestratorResult,
  PdfFinding,
  QuestionPlan,
  QuestionTaskType,
  VerificationSummary,
  VisionFinding,
} from '../agents/types.js';
import { runVerificationAgent } from '../agents/verificationAgent.js';
import { detectMathInText } from './pdfProcessor.js';
import { isFollowUpStyleCommand } from './rag.js';

const VISUAL_INTENT_REGEX =
  /\b(diagram|figure|fig\.?|chart|graph|plot|flowchart|architecture|schematic|image|images|illustration|drawing|visual|map|circuit|labels?|axes|axis|curve|topology|workflow|screenshot|photo|picture|attached\s+image)\b/i;

const MATH_INTENT_REGEX =
  /\b(equation|equations|formula|formulas|solve|derive|derivation|calculate|compute|integral|derivative|matrix|eigen|theorem|proof|greek|symbol|symbols|notation|coefficient|variance|gradient|summation|probability|latex|exponent|subscript|superscript|quadratic|factorial|logarithm|percentage)\b|\d+(?:\.\d+)?\s*%\s+of\s+\d+|\d+\s*[+\-*/^×÷]\s*\d+/i;

const CODING_INTENT_REGEX =
  /\b(code|program|script|function|debug|bug|stack\s*trace|compile|runtime\s+error|syntax\s+error|python|javascript|typescript|react|node\.js|express|sql|html|css|java|c\+\+|rust|golang|bash|regex|algorithm|refactor|snippet|class|interface|api\s+endpoint)\b|```/i;

const WRITING_INTENT_REGEX =
  /\b(rewrite|rephrase|paraphrase|proofread|grammar|tone|draft\s+(?:an?|the)\s+(?:email|letter|essay|message|report|bio|cover)|summarize\s+(?:this|the\s+following)\s+(?:text|paragraph|passage|notes|article)|make\s+(?:this|it)\s+(?:more\s+)?(?:formal|polite|concise|professional)|poem|haiku|story|creative\s+writing)\b/i;

const LOGIC_INTENT_REGEX =
  /\b(puzzle|riddle|logic|logical|deduce|break\s+down|step[- ]by[- ]step\s+plan|pros\s+and\s+cons|trade[- ]?offs|brainstorm|think\s+through|strategy|plan\s+for)\b/i;

const EXPLICIT_PDF_REGEX =
  /\b(pdf|document|documents|uploaded|file|files|page\s+\d+|chapter|section\s+\d+|in\s+this\s+paper|according\s+to\s+the\s+(?:pdf|doc|file|paper|notes))\b/i;

const EXPLICIT_WEB_REGEX =
  /\b(latest|recent|current|today|now|2024|2025|2026|2027|live\s+web|internet|search\s+online|web\s+search|external\s+source|websites?|online\s+sources?|multiple\s+sources|real[- ]world|benchmark|official\s+documentation|news|stock\s+price|weather|nobel\s+prize|release\s+date|who\s+won|current\s+(?:ceo|president|prime\s+minister))\b/i;

const ENTITY_FACT_LOOKUP_REGEX =
  /\b(who\s+won|who\s+is\s+the\s+(?:current|president|ceo|founder)|verify\s+(?:whether|if|this)|fact[- ]check|cite\s+sources)\b/i;

const HYBRID_EXPANSION_REGEX =
  /\b(compare|versus|vs\.?|contrast|additional\s+info|further\s+research|beyond\s+the\s+pdf|real[- ]world\s+application|what\s+else|more\s+about)\b/i;

const GENERAL_CONCEPT_REGEX =
  /^(?:hi|hello|hey|thanks|thank\s+you|explain|what\s+(?:is|are|was|were)|who\s+(?:is|was|are|invented|discovered|wrote)|when\s+(?:did|was)|where\s+(?:is|are)|how\s+(?:many|much|do|does|can|to|far|tall|old)|why\s+(?:is|are|do|does)|define|name\s+(?:the|some)|convert|give\s+(?:me\s+)?(?:a|the)|difference\s+between)\b/i;

const PDF_OVERVIEW_REGEX =
  /\b(summar(?:y|ize|ise)|overview|gist|abstract|main\s+points?|key\s+points?|important\s+points?|takeaways?|highlights?|what\s+is\s+(?:this|it|the\s+(?:pdf|doc(?:ument)?|file|paper|notes?))\s+about|explain\s+(?:this|the\s+(?:pdf|doc(?:ument)?|file|paper|notes?))(?:\s+to\s+me)?)\b/i;

const SHORT_LENGTH_REGEX =
  /\b(short\s+answer|keep\s+it\s+short|brief(?:ly)?|concise(?:ly)?|tldr|tl;dr|one[- ]liner|in\s+(?:a\s+few|1|one|2|two|3|three|4|four)\s+(?:words?|sentences?|lines?)|under\s+\d+\s+words?|just\s+the\s+answer|shortly|(?:small|short|brief|quick)\s+(?:summary|answer|explanation|overview)|in\s+small)\b/i;

const DETAILED_LENGTH_REGEX =
  /\b(detail|detailed|in[- ]depth|comprehensive|elaborate|thorough(?:ly)?|step[- ]by[- ]step|step\s+by\s+step|deep\s+dive|long\s+answer|explain\s+fully|full\s+explanation|with\s+examples?)\b/i;

const SIMPLE_EXCLUDED_REGEX =
  /\b(detail|detailed|in[- ]depth|comprehensive|elaborate|compare|contrast|versus|vs\.?|pros\s+and\s+cons|research|sources?|citations?|websites?|latest|current|news|2024|2025|2026|2027|step[- ]by[- ]step|step\s+by\s+step|derive|derivation|proof|examples?|analog(?:y|ies)|summarize|summary|outline|essay|report|diagram|flowchart|chart|graph|all\s+about|everything\s+about)\b/i;

function detectRequestedLength(question: string): {
  requestedLength: 'short' | 'detailed' | 'auto';
  lengthConstraint?: string;
} {
  const exactMatch = question.match(
    /\b(?:in|under|max(?:imum)?|at\s+most|within)\s+(?:about\s+)?(\d+|one|two|three|four|five|a\s+few)\s+(words?|sentences?|lines?|paragraphs?)\b/i
  );
  if (exactMatch) {
    const qty = exactMatch[1].toLowerCase();
    const unit = exactMatch[2].toLowerCase();
    const isLarge = /^\d+$/.test(qty) && Number(qty) >= 150 && unit.startsWith('word');
    return {
      requestedLength: isLarge ? 'detailed' : 'short',
      lengthConstraint: `${exactMatch[0].trim()}`,
    };
  }

  if (SHORT_LENGTH_REGEX.test(question)) {
    return { requestedLength: 'short', lengthConstraint: 'short and concise' };
  }

  if (DETAILED_LENGTH_REGEX.test(question)) {
    return {
      requestedLength: 'detailed',
      lengthConstraint: /\bstep[- ]by[- ]step|step\s+by\s+step\b/i.test(question)
        ? 'detailed step-by-step explanation'
        : 'detailed and thorough explanation',
    };
  }

  return { requestedLength: 'auto' };
}

function isSimpleDirectQuestion(
  question: string,
  hasUploadedImages: boolean,
  isPureStyleFollowUp: boolean,
  codingIntent: boolean,
  writingIntent: boolean,
  logicIntent: boolean,
  requestedLength: 'short' | 'detailed' | 'auto'
): boolean {
  if (requestedLength === 'detailed') return false;
  if (requestedLength === 'short') return !hasUploadedImages && !codingIntent && !writingIntent;

  const trimmed = question.trim();
  if (!trimmed || hasUploadedImages || isPureStyleFollowUp) return false;
  if (codingIntent || writingIntent || logicIntent) return false;
  if (trimmed.length > 130) return false;

  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length > 18) return false;

  const qMarks = (trimmed.match(/\?/g) || []).length;
  if (qMarks > 1) return false;
  if (/\band\s+(?:also|explain|solve|compare|give|list)\b/i.test(trimmed)) return false;

  if (SIMPLE_EXCLUDED_REGEX.test(trimmed)) return false;

  return true;
}

function classifyQuestionIntent(
  question: string,
  hasDocuments: boolean,
  hasUploadedImages: boolean,
  isPureStyleFollowUp: boolean,
  hasPriorAssistantTurn: boolean,
  priorAssistantUsedPdf: boolean
): {
  plan: QuestionPlan;
  isSimpleQuestion: boolean;
  isPdfOverviewQuery: boolean;
  visualIntent: boolean;
  mathIntent: boolean;
  codingIntent: boolean;
  writingIntent: boolean;
  logicIntent: boolean;
  explicitPdfIntent: boolean;
  explicitWebIntent: boolean;
  entityFactLookup: boolean;
  hybridWebIntent: boolean;
} {
  const visualIntent = hasUploadedImages || VISUAL_INTENT_REGEX.test(question);
  const mathIntent = MATH_INTENT_REGEX.test(question) || detectMathInText(question);
  const codingIntent = CODING_INTENT_REGEX.test(question);
  const writingIntent = WRITING_INTENT_REGEX.test(question);
  const logicIntent = LOGIC_INTENT_REGEX.test(question);
  const explicitPdfIntent = EXPLICIT_PDF_REGEX.test(question);
  const explicitWebIntent = EXPLICIT_WEB_REGEX.test(question);
  const entityFactLookup = ENTITY_FACT_LOOKUP_REGEX.test(question);
  const hybridWebIntent = HYBRID_EXPANSION_REGEX.test(question);

  const isPdfOverviewQuery =
    hasDocuments &&
    !hasUploadedImages &&
    PDF_OVERVIEW_REGEX.test(question) &&
    (explicitPdfIntent || !hasPriorAssistantTurn || /\b(pdf|doc(?:ument)?|file|paper|notes?)\b/i.test(question));

  const { requestedLength, lengthConstraint } = detectRequestedLength(question);

  const isSimpleQuestion = isSimpleDirectQuestion(
    question,
    hasUploadedImages,
    isPureStyleFollowUp,
    codingIntent,
    writingIntent,
    logicIntent,
    requestedLength
  );

  let questionType: QuestionTaskType = 'general_knowledge';
  if (hasUploadedImages && mathIntent) questionType = 'mathematical';
  else if (hasUploadedImages || (hasDocuments && visualIntent)) questionType = 'visual';
  else if (mathIntent) questionType = 'mathematical';
  else if (codingIntent) questionType = 'coding';
  else if (writingIntent && !isPdfOverviewQuery) questionType = 'writing_rewrite';
  else if (logicIntent) questionType = 'logical_reasoning';
  else if (hasDocuments && (explicitWebIntent || hybridWebIntent)) questionType = 'complex_research';
  else if (explicitWebIntent || entityFactLookup) questionType = 'external_lookup';
  else if (hasDocuments && /\b(compare|versus|vs\.?|difference|contrast)\b/i.test(question)) questionType = 'comparison';
  else if (hasDocuments && (isPdfOverviewQuery || !isSimpleQuestion)) questionType = 'analysis';
  else if (GENERAL_CONCEPT_REGEX.test(question.trim())) questionType = 'general_knowledge';

  const skipPdfForStandaloneGeneral =
    hasDocuments &&
    !explicitPdfIntent &&
    !isPdfOverviewQuery &&
    !visualIntent &&
    (codingIntent || writingIntent || (isPureStyleFollowUp && !priorAssistantUsedPdf));

  const needsPdf = hasDocuments && !skipPdfForStandaloneGeneral;

  return {
    plan: {
      questionType,
      isSimpleQuestion,
      requestedLength,
      lengthConstraint,
      needsPdf,
      needsVision: visualIntent,
      needsMath: mathIntent,
      needsWebSearch: explicitWebIntent || entityFactLookup || (hasDocuments && hybridWebIntent),
      needsVerification:
        mathIntent || explicitWebIntent || entityFactLookup || (needsPdf && !isSimpleQuestion && !isPdfOverviewQuery),
      allowWebIfPdfInsufficient: !codingIntent && !writingIntent && !isSimpleQuestion && !isPdfOverviewQuery,
      searchQueryHint: question.slice(0, 260),
    },
    isSimpleQuestion,
    isPdfOverviewQuery,
    visualIntent,
    mathIntent,
    codingIntent,
    writingIntent,
    logicIntent,
    explicitPdfIntent,
    explicitWebIntent,
    entityFactLookup,
    hybridWebIntent,
  };
}

function createInitialAgentStates(): AgentStatusItem[] {
  return [
    { id: 'pdf_understanding', label: 'PDF Analysis', status: 'pending' },
    { id: 'image_vision', label: 'Image & Vision', status: 'pending' },
    { id: 'math_equation', label: 'Math & Equations', status: 'pending' },
    { id: 'internet_research', label: 'Internet Research', status: 'pending' },
    { id: 'reasoning_analysis', label: 'Reasoning & Analysis', status: 'pending' },
    { id: 'verification', label: 'Verification', status: 'pending' },
  ];
}

/**
 * Central Multi-Agent Orchestrator
 * Adaptively routes each question ONLY to the agents genuinely needed, matching
 * response length and conversational tone to the user's question and explicit preferences.
 */
export async function orchestrateResearchAnswer(input: OrchestratorInput): Promise<OrchestratorResult> {
  const { question, documentIds, images = [], history, mode, uploadsDir, onAgentUpdate } = input;
  const agents = createInitialAgentStates();

  const emitUpdate = () => {
    onAgentUpdate?.(agents.map((a) => ({ ...a })));
  };

  const setAgentStatus = (
    id: AgentId,
    status: AgentLifecycleStatus,
    detail?: string,
    durationMs?: number
  ) => {
    const item = agents.find((a) => a.id === id);
    if (!item) return;
    item.status = status;
    if (detail !== undefined) item.detail = detail;
    if (durationMs !== undefined) item.durationMs = durationMs;
    emitUpdate();
  };

  emitUpdate();

  const hasDocuments = documentIds.length > 0;
  const hasUploadedImages = images.length > 0;
  const lastAssistantTurn = [...history].reverse().find((h) => h.role === 'assistant' && h.content.trim().length > 20);
  const hasPriorAssistantTurn = Boolean(lastAssistantTurn);
  const priorAssistantUsedPdf = Boolean(
    lastAssistantTurn && /\(Page\s+\d+|Page\s+\d+\)/i.test(lastAssistantTurn.content)
  );
  const isPureStyleFollowUp = hasPriorAssistantTurn && isFollowUpStyleCommand(question);

  const {
    plan,
    isSimpleQuestion,
    isPdfOverviewQuery,
    visualIntent,
    mathIntent,
    codingIntent,
    writingIntent,
    logicIntent,
    explicitPdfIntent,
    explicitWebIntent,
    entityFactLookup,
    hybridWebIntent,
  } = classifyQuestionIntent(
    question,
    hasDocuments,
    hasUploadedImages,
    isPureStyleFollowUp,
    hasPriorAssistantTurn,
    priorAssistantUsedPdf
  );

  // Stage 1A: Agent 1 (PDF Understanding) — only when relevant
  let pdfFinding: PdfFinding;
  if (plan.needsPdf) {
    const t0 = Date.now();
    setAgentStatus('pdf_understanding', 'running', 'Checking uploaded PDF passages...');
    pdfFinding = await runPdfUnderstandingAgent({
      question,
      documentIds,
      history,
      isOverviewRequest: isPdfOverviewQuery,
    });

    // Ignore weak/accidental PDF hits for general questions that don't mention the PDF
    if (!explicitPdfIntent && !isPdfOverviewQuery && !pdfFinding.hasStrongEvidence && (isSimpleQuestion || plan.requestedLength === 'short')) {
      pdfFinding = {
        ...pdfFinding,
        chunks: [],
        sources: [],
        hasPartialEvidence: false,
        summaryNote: 'Not covered in selected PDF; answering question directly.',
      };
      setAgentStatus('pdf_understanding', 'skipped', 'General question outside selected PDF', Date.now() - t0);
    } else {
      setAgentStatus('pdf_understanding', 'completed', pdfFinding.summaryNote, Date.now() - t0);
    }
  } else {
    pdfFinding = {
      executed: false,
      chunks: [],
      sources: [],
      maxScore: 0,
      hasStrongEvidence: false,
      hasPartialEvidence: false,
      visualPages: [],
      mathPages: [],
      documentSummaries: [],
      summaryNote: hasDocuments
        ? 'Skipped PDF lookup for standalone general request.'
        : 'No PDF documents selected.',
    };
    setAgentStatus(
      'pdf_understanding',
      'skipped',
      hasDocuments ? 'Standalone general task' : 'No PDF selected'
    );
  }

  // Adaptive decisions for Stage 1B concurrent agents
  const hasRelevantVisualPages = pdfFinding.visualPages.length > 0;
  const shouldRunVision =
    hasUploadedImages ||
    (plan.needsPdf &&
      !isPureStyleFollowUp &&
      !isSimpleQuestion &&
      (visualIntent || (hasRelevantVisualPages && !pdfFinding.hasStrongEvidence))) ||
    (plan.needsPdf && visualIntent);

  const retrievedTextSample = pdfFinding.chunks.map((c) => c.content).join('\n');
  const pdfHasMathSignals = pdfFinding.mathPages.length > 0 || detectMathInText(retrievedTextSample);
  const shouldRunMath =
    !isPureStyleFollowUp &&
    (mathIntent ||
      (plan.needsPdf &&
        pdfFinding.hasPartialEvidence &&
        pdfHasMathSignals &&
        /\b(explain|what|how|calculate|solve|formula|equation|variable|symbol|derive)\b/i.test(question)));

  const isStandaloneGeneralTask =
    !hasUploadedImages &&
    !mathIntent &&
    !explicitWebIntent &&
    !entityFactLookup &&
    !explicitPdfIntent &&
    (isSimpleQuestion ||
      codingIntent ||
      writingIntent ||
      logicIntent ||
      GENERAL_CONCEPT_REGEX.test(question.trim()) ||
      isPureStyleFollowUp);

  const pdfMissingRequestedInfo =
    plan.needsPdf &&
    !isPdfOverviewQuery &&
    !pdfFinding.hasStrongEvidence &&
    (explicitPdfIntent || (!isStandaloneGeneralTask && !isSimpleQuestion));

  const shouldRunWeb =
    !isPureStyleFollowUp &&
    !isPdfOverviewQuery &&
    (explicitWebIntent ||
      entityFactLookup ||
      (plan.needsPdf && hybridWebIntent && !isSimpleQuestion) ||
      (hasDocuments && pdfMissingRequestedInfo && !codingIntent && !writingIntent) ||
      (!hasDocuments &&
        !hasUploadedImages &&
        !isStandaloneGeneralTask &&
        !mathIntent &&
        !isSimpleQuestion &&
        question.split(/\s+/).length >= 3));

  plan.needsVision = shouldRunVision;
  plan.needsMath = shouldRunMath;
  plan.needsWebSearch = shouldRunWeb;
  plan.needsVerification = Boolean(
    shouldRunMath ||
      shouldRunWeb ||
      (plan.needsPdf && pdfFinding.hasPartialEvidence && !isSimpleQuestion) ||
      hasUploadedImages
  );

  // Stage 1B: Concurrent specialized agents
  let visionFinding: VisionFinding = {
    executed: false,
    visualsFound: false,
    items: [],
    analyzedPages: [],
    summaryNote: 'Skipped (no images or diagram query).',
  };
  let mathFinding: MathFinding = {
    executed: false,
    hasMath: false,
    equations: [],
    computedChecks: [],
    markdownSummary: '',
    summaryNote: 'Skipped (no mathematical expressions detected).',
  };
  let internetFinding: InternetResearchFinding = {
    executed: false,
    available: false,
    provider: 'none',
    searchQueries: [],
    researchSummary: '',
    sources: [],
  };

  const concurrentTasks: Array<Promise<void>> = [];

  if (shouldRunVision) {
    concurrentTasks.push(
      (async () => {
        const t0 = Date.now();
        setAgentStatus(
          'image_vision',
          'running',
          hasUploadedImages ? 'Analyzing uploaded image(s)...' : 'Inspecting PDF diagrams, charts, and labels...'
        );
        try {
          visionFinding = await runImageVisionAgent({ question, pdfFinding, images, uploadsDir });
          setAgentStatus(
            'image_vision',
            visionFinding.executed ? 'completed' : 'skipped',
            visionFinding.summaryNote,
            Date.now() - t0
          );
        } catch (err) {
          setAgentStatus(
            'image_vision',
            'error',
            err instanceof Error ? err.message : 'Vision inspection failed',
            Date.now() - t0
          );
        }
      })()
    );
  } else {
    setAgentStatus('image_vision', 'skipped', 'No image or visual query needed');
  }

  if (shouldRunMath) {
    concurrentTasks.push(
      (async () => {
        const t0 = Date.now();
        setAgentStatus('math_equation', 'running', 'Computing expressions & solving equations...');
        try {
          mathFinding = await runMathEquationAgent({
            question,
            pdfFinding,
            images,
            uploadsDir,
            questionHasMath: mathIntent,
          });
          setAgentStatus('math_equation', 'completed', mathFinding.summaryNote, Date.now() - t0);
        } catch (err) {
          setAgentStatus(
            'math_equation',
            'error',
            err instanceof Error ? err.message : 'Math evaluation failed',
            Date.now() - t0
          );
        }
      })()
    );
  } else {
    setAgentStatus('math_equation', 'skipped', 'No mathematical notation detected');
  }

  if (shouldRunWeb) {
    concurrentTasks.push(
      (async () => {
        const t0 = Date.now();
        setAgentStatus('internet_research', 'running', 'Searching live web sources...');
        try {
          const searchHint =
            plan.needsPdf && question.length < 45 && pdfFinding.documentSummaries[0]
              ? `${question} (${pdfFinding.documentSummaries[0].filename.replace(/\.pdf$/i, '')})`
              : question;
          internetFinding = await runInternetResearchAgent({
            question,
            searchQueryHint: searchHint,
          });
          if (!internetFinding.available) {
            setAgentStatus(
              'internet_research',
              'unavailable',
              internetFinding.unavailableReason || 'Live web search unavailable',
              Date.now() - t0
            );
          } else {
            setAgentStatus(
              'internet_research',
              'completed',
              `Retrieved ${internetFinding.sources.length} external source(s)`,
              Date.now() - t0
            );
          }
        } catch (err) {
          setAgentStatus(
            'internet_research',
            'unavailable',
            err instanceof Error ? err.message : 'Live web search failed',
            Date.now() - t0
          );
        }
      })()
    );
  } else {
    setAgentStatus(
      'internet_research',
      'skipped',
      plan.needsPdf && pdfFinding.hasStrongEvidence
        ? 'Covered by uploaded PDF'
        : isSimpleQuestion
        ? 'Not needed for simple direct question'
        : 'Not needed for general reasoning task'
    );
  }

  await Promise.all(concurrentTasks);

  // Stage 2: Agent 5 (Reasoning & Analysis) — always runs
  const tReason = Date.now();
  setAgentStatus(
    'reasoning_analysis',
    'running',
    isSimpleQuestion ? 'Generating direct concise answer...' : 'Generating natural response...'
  );
  const draftAnswer = await runReasoningAnalysisAgent({
    question,
    history,
    mode,
    plan,
    pdfFinding,
    visionFinding,
    mathFinding,
    internetFinding,
    hasUploadedImages,
  });
  setAgentStatus(
    'reasoning_analysis',
    'completed',
    isSimpleQuestion
      ? 'Generated direct concise answer'
      : `Generated ${plan.questionType.replace(/_/g, ' ')} response`,
    Date.now() - tReason
  );

  // Stage 3: Agent 6 (Verification) — adaptive!
  let verifiedAnswer = draftAnswer;
  let verification: VerificationSummary | undefined;

  if (plan.needsVerification) {
    const tVerify = Date.now();
    setAgentStatus('verification', 'running', 'Verifying facts, calculations, and citations...');
    const lastAssistantContext = [...history].reverse().find((h) => h.role === 'assistant')?.content;
    const verifyRes = await runVerificationAgent({
      question,
      draftAnswer,
      pdfFinding,
      visionFinding,
      mathFinding,
      internetFinding,
      hasUploadedImages,
      isSimpleQuestion,
      lengthConstraint: plan.lengthConstraint,
      priorAssistantContext: isPureStyleFollowUp ? lastAssistantContext : undefined,
    });
    verifiedAnswer = verifyRes.verifiedAnswer;
    verification = verifyRes.verification;

    const verifyDetail =
      verification.contradictions.length > 0
        ? `Completed (${verification.contradictions.length} contradiction note(s))`
        : verification.unverifiedClaims.length > 0
        ? `Completed (${verification.unverifiedClaims.length} uncertainty caveat(s))`
        : `Verified (${verification.confidence} confidence)`;
    setAgentStatus('verification', 'completed', verifyDetail, Date.now() - tVerify);
  } else {
    setAgentStatus('verification', 'skipped', 'Not needed for direct question');
  }

  const finalPdfSources =
    pdfFinding.hasPartialEvidence || (plan.needsPdf && visionFinding.visualsFound) ? pdfFinding.sources : [];

  return {
    answer: verifiedAnswer,
    pdfSources: finalPdfSources,
    externalSources: internetFinding.sources,
    agentTrace: agents.map((a) => ({ ...a })),
    verification,
    visionFinding,
    mathFinding,
  };
}
