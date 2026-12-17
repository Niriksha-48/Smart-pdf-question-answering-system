import { runCodingAgent } from '../agents/codingAgent.js';
import { runImageGenerationAgent } from '../agents/imageGenerationAgent.js';
import { runImageVisionAgent } from '../agents/imageVisionAgent.js';
import { runInternetResearchAgent } from '../agents/internetResearchAgent.js';
import { runMathEquationAgent } from '../agents/mathEquationAgent.js';
import { runPdfUnderstandingAgent } from '../agents/pdfUnderstandingAgent.js';
import { runReasoningAnalysisAgent } from '../agents/reasoningAnalysisAgent.js';
import { runTeachingAgent } from '../agents/teachingAgent.js';
import {
  AgentId,
  AgentLifecycleStatus,
  AgentStatusItem,
  CodingFinding,
  ImageGenerationFinding,
  InternetResearchFinding,
  MathFinding,
  OrchestratorInput,
  OrchestratorResult,
  PdfFinding,
  QuestionPlan,
  QuestionTaskType,
  TeachingFinding,
  VerificationSummary,
  VisionFinding,
} from '../agents/types.js';
import { runVerificationAgent } from '../agents/verificationAgent.js';
import { detectMathInText } from './pdfProcessor.js';
import { isFollowUpStyleCommand } from './rag.js';

const VISUAL_INSPECTION_REGEX =
  /\b(explain|analy[sz]e|describe|read|interpret|inspect|what\s+does)\s+(?:this|the|my|that|uploaded|attached)?\s*(?:uploaded\s+|attached\s+)?(diagram|figure|fig\.?|chart|graph|plot|flowchart|image|screenshot|photo|picture|visual|schematic)\b/i;

const VISUAL_INTENT_REGEX =
  /\b(diagram|figure|fig\.?|chart|graph|plot|flowchart|architecture|schematic|image|images|illustration|drawing|visual|map|circuit|labels?|axes|axis|curve|topology|workflow|screenshot|photo|picture|attached\s+image)\b/i;

// Graph-theory, tree, traversal & data-structure graphs (MUST render as Mermaid/SVG node-edge diagrams, NOT Cartesian plots!)
const GRAPH_THEORY_DIAGRAM_REGEX =
  /\b(?:bfs|dfs|breadth[- ]first|depth[- ]first|graph\s+traversal|tree\s+traversal|directed\s+graph|undirected\s+graph|weighted\s+graph|bipartite\s+graph|acyclic\s+graph|\bdag\b|spanning\s+tree|dijkstra|bellman[- ]ford|shortest\s+path|topological\s+sort|adjacency\s+(?:graph|list|matrix)|state\s+machine|finite\s+automata|call\s+graph|dependency\s+graph|knowledge\s+graph)\b/i;

const GRAPH_GENERATION_REGEX =
  /\b(?:(?:draw|plot|graph|sketch|show|give|generate|create|visualize|render|make|build)\s+(?:me\s+)?(?:the\s+|a\s+|an\s+)?(?:(?:mathematical|function|coordinate|line|bar|scatter|2d|cartesian|data|parabola|quadratic|linear|trigonometric|trig)\s+)?(?:graph|plot|chart|curve|wave|parabola|hyperbola|histogram)\b|\b(?:plot|graph|draw|sketch|visualize)\s+(?:this|the|my|y\s*=|f\s*\(\s*x\s*\)\s*=|g\s*\(\s*x\s*\)\s*=|sin|cos|tan|log|ln|sqrt|e\^|x\^|x²|x³|-?\d*x|equation|function|formula|data)\b|\b(?:sine\s+wave|cosine\s+wave|tangent\s+curve|graph\s+of\s+(?:y\s*=|f\s*\(|sin|cos|tan|log|ln|e\^|x\^|x²|x³|-?\d*x))\b|\b(?:generate|create|make|draw|give|show)\s+(?:me\s+)?a\s+(?:graph|chart|plot)\s+(?:using|from|for|with)\s+(?:this|the|my)\s+data\b)/i;

const CARTESIAN_MATH_PLOT_HINT =
  /(?:y|f\s*\(\s*x\s*\)|g\s*\(\s*x\s*\))\s*=|\b(?:x\^|x²|x³|x-axis|y-axis|x-intercept|y-intercept|parabola|quadratic|hyperbola|sine\s+wave|cosine\s+wave|sin\s*\(|cos\s*\(|tan\s*\(|cartesian)\b/i;

const TECHNICAL_DIAGRAM_REGEX =
  /\b(?:flowchart|flow\s+chart|binary\s+tree|bst\b|avl\s+tree|red[- ]black\s+tree|heap\s+tree|trie\b|b-tree|linked\s+list|data\s+structure\s+(?:diagram|visual|graph)|network\s+(?:architecture|topology|diagram)|osi\s+model|tcp\/ip|tcp\s+handshake|dns\s+(?:resolution|flow|diagram)|http\s+(?:lifecycle|flow|diagram)|uml\s+(?:diagram|class|sequence|state|activity|use\s+case)|class\s+diagram|sequence\s+diagram|state\s+diagram|activity\s+diagram|system\s+architecture|microservices\s+(?:architecture|diagram)|cloud\s+architecture|er\s+diagram|entity[- ]relationship\s+(?:diagram|model)|database\s+schema\s+diagram|\berd\b|ai\s+agent\s+workflow|agent\s+workflow|multi[- ]agent\s+(?:workflow|architecture)|rag\s+(?:pipeline|architecture)|block\s+diagram|circuit\s+diagram|logic\s+gate\s+diagram|architecture\s+diagram|structure\s+of\s+a\s+computer|computer\s+architecture|von\s+neumann\s+(?:architecture|diagram)|neural\s+network\s+(?:diagram|architecture)|transformer\s+architecture|pipeline\s+diagram|workflow\s+diagram)\b/i;

const VISUAL_EXPLANATION_DIAGRAM_REGEX =
  /\b(?:(?:show|draw|create|generate|make|give|convert|turn|build|design|illustrate|visualize|render)\s+(?:me\s+)?(?:a\s+|an\s+|the\s+)?(?:[\w-]+\s+){0,5}(?:diagram|flowchart|flow\s+chart|schematic|visual\s+explanation|visual\s+representation|concept\s+map|mind\s+map|architecture|tree\s+diagram|graph\s+diagram|visual)\b|\b(?:diagram|flowchart|flow\s+chart|schematic|visual)\s+(?:of|for|showing|illustrating|comparing)\s+[\w\s-]{2,50}|\bconvert\s+(?:this|the|my)?\s*(?:pdf|chapter|section|text|explanation|notes)?\s*(?:explanation\s+)?into\s+(?:a\s+|an\s+)?(?:flowchart|diagram|chart|visual)\b|\b(?:human\s+heart|water\s+cycle|plant\s+cell|animal\s+cell|photosynthesis|neuron|digestive\s+system|respiratory\s+system|carbon\s+cycle|nitrogen\s+cycle|mitosis|meiosis|cpu|operating\s+system)\s+diagram\b|\bexplain\s+[\w\s-]{2,50}\s+(?:visually|with\s+a\s+diagram|using\s+a\s+diagram|with\s+a\s+flowchart)\b)/i;

const IMAGE_GENERATION_REGEX =
  /\b(?:generate|create|draw|make|give|show|design|render|produce|paint|sketch)\s+(?:me\s+)?(?:an?\s+)?(?:[\w-]+\s+){0,5}(?:image|picture|illustration|artwork|poster|logo|icon|portrait|wallpaper|graphic|photo|photograph|rendering|scene|visual\s+illustration)\b/i;

const EXPLICIT_VISUAL_REQUEST_VERB =
  /\b(show|draw|create|generate|make|give|build|convert|diagram|flowchart|plot|visualize|design|illustrate|render|graph|tree|visual)\b/i;

export function detectVisualGenerationIntent(
  question: string,
  hasUploadedImages: boolean
): import('../agents/types.js').VisualIntentKind | undefined {
  if (hasUploadedImages) return undefined;
  const q = question.trim();

  // If the user is asking to explain/analyze an already uploaded diagram/image (not create a new one), route to Vision Agent
  if (
    VISUAL_INSPECTION_REGEX.test(q) &&
    !/\b(generate|create|draw|plot|convert|make|render|build|give\s+me)\b/i.test(q)
  ) {
    return undefined;
  }

  // 0. Graph-theory / traversal / data-structure graphs (e.g. "give me graph of bfs and dfs", "directed graph")
  // MUST route to technical_diagram (Mermaid/SVG) before Cartesian math graph detection!
  if (
    GRAPH_THEORY_DIAGRAM_REGEX.test(q) &&
    EXPLICIT_VISUAL_REQUEST_VERB.test(q)
  ) {
    return 'technical_diagram';
  }

  // 1. Mathematical Graphs & Data Charts (equations, functions, waves, tabular/coordinate data)
  // Note: "vertex" is a standard parabola/quadratic term and must NEVER block Cartesian math plots!
  const isNonMathDiagramTopic =
    !CARTESIAN_MATH_PLOT_HINT.test(q) &&
    /\b(node|nodes|edge|edges|vertices|tree|bfs|dfs|network|architecture|workflow|uml|er\s+diagram|flowchart|heart|water\s+cycle)\b/i.test(q);

  if (
    GRAPH_GENERATION_REGEX.test(q) &&
    !GRAPH_THEORY_DIAGRAM_REGEX.test(q) &&
    !isNonMathDiagramTopic
  ) {
    return 'graph';
  }

  // 2. Explicit Structured Technical Diagrams (Mermaid / Circuit SVG)
  if (
    TECHNICAL_DIAGRAM_REGEX.test(q) &&
    (EXPLICIT_VISUAL_REQUEST_VERB.test(q) ||
      /\b(flowchart|diagram|tree|architecture|workflow|schematic|erd)\b/i.test(q)) &&
    !/\b(?:generate|create|render|paint)\s+(?:an?\s+)?(?:realistic\s+|3d\s+|photorealistic\s+)?(?:image|photo|artwork|illustration)\b/i.test(q)
  ) {
    return 'technical_diagram';
  }

  // 3. Actual Raster Image Generation (illustrations, scenes, solar system image, artwork, logos)
  if (IMAGE_GENERATION_REGEX.test(q) && !/\b(flowchart|uml|er\s+diagram|binary\s+tree|circuit\s+diagram|architecture\s+diagram)\b/i.test(q)) {
    return 'image';
  }

  // 4. Visual Explanations / Educational Diagrams (human heart diagram, water cycle diagram, PDF-to-flowchart, "diagram of X")
  if (VISUAL_EXPLANATION_DIAGRAM_REGEX.test(q)) {
    return 'visual_explanation';
  }

  return undefined;
}

/**
 * Detects whether a text response accidentally contains an ASCII-art or box-drawing diagram.
 */
function containsAsciiArtDiagram(markdown: string): boolean {
  // Unicode box-drawing characters (┌ ─ ┐ │ └ ┘ ├ ┤ ┬ ┴ ┼ ═ ║ ╔ ╗ ╚ ╝)
  if (/[┌─┐│└┘├┤┬┴┼═║╔╗╚╝]{3,}/.test(markdown)) {
    return true;
  }
  // Inspect fenced plain/text/ascii/untagged code blocks for ASCII tree or box-arrow art
  const blockRegex = /```([a-z0-9_-]*)\n([\s\S]*?)```/gi;
  let match: RegExpExecArray | null;
  while ((match = blockRegex.exec(markdown)) !== null) {
    const lang = (match[1] || '').toLowerCase();
    const body = match[2] || '';
    if (lang && !['text', 'txt', 'plain', 'plaintext', 'ascii', 'diagram'].includes(lang)) {
      continue;
    }
    const hasTreeSlash = /\/\s+\\/.test(body) && body.split('\n').length >= 3;
    const hasAsciiBox = /\+[-=]{2,}\+/.test(body) || /\|[^|\n]{2,}\|/.test(body);
    const hasAsciiArrows = /--{1,}>|<--{1,}|=={1,}>|\|\s*\n\s*v\b/i.test(body);
    if (hasTreeSlash || hasAsciiBox || hasAsciiArrows) {
      return true;
    }
  }
  return false;
}

function stripAsciiDiagramBlocks(markdown: string): string {
  const cleaned = markdown.replace(/```([a-z0-9_-]*)\n([\s\S]*?)```/gi, (full, langRaw: string, body: string) => {
    const lang = (langRaw || '').toLowerCase();
    if (lang && !['text', 'txt', 'plain', 'plaintext', 'ascii', 'diagram'].includes(lang)) {
      return full;
    }
    const isAscii =
      /[┌─┐│└┘├┤┬┴┼═║╔╗╚╝]{2,}/.test(body) ||
      (/\/\s+\\/.test(body) && body.split('\n').length >= 3) ||
      /\+[-=]{2,}\+/.test(body) ||
      /--{1,}>|<--{1,}|=={1,}>|\|\s*\n\s*v\b/i.test(body);
    return isAscii ? '' : full;
  });
  return cleaned.replace(/\n{3,}/g, '\n\n').trim();
}

const MATH_INTENT_REGEX =
  /\b(equation|equations|formula|formulas|solve|derive|derivation|calculate|compute|integral|integrate|derivative|differentiate|partial\s+derivative|limit|limits|matrix|matrices|determinant|inverse|eigenvalue|eigenvector|vector|cross\s+product|dot\s+product|theorem|proof|greek|symbol|symbols|notation|coefficient|variance|standard\s+deviation|median|mean|gradient|summation|probability|permutation|combination|binomial|poisson|normal\s+distribution|latex|exponent|subscript|superscript|quadratic|polynomial|factor|expand|simplify|factorial|logarithm|trigonometry|sine|cosine|tangent|sin|cos|tan|percentage|convert\s+\d+)\b|\d+(?:\.\d+)?\s*%\s+of\s+\d+|\d+\s*[+\-*/^×÷]\s*\d+/i;

const CODING_INTENT_REGEX =
  /\b(code|program|script|function|debug|bug|fix\s+(?:this|the|my)?\s*(?:code|error|bug)|stack\s*trace|traceback|exception|compile|runtime\s+error|syntax\s+error|python|javascript|typescript|react|node\.js|express|sql|html|css|java|c\+\+|rust|golang|bash|regex|algorithm|refactor|snippet|class|interface|api\s+endpoint|project\s+structure)\b|```/i;

const TEACHING_INTENT_REGEX =
  /\b(teach\s+me|explain\s+(?:to\s+me|in\s+simple|simply|like\s+i'?m|from\s+scratch|clearly)|simplify|simpler|beginner|for\s+beginners|easy\s+words?|plain\s+english|eli5|analogy|analogies|exam[- ]ready|exam\s+prep|study\s+notes|intuitive(?:ly)?|understand\s+this)\b/i;

const WRITING_INTENT_REGEX =
  /\b(rewrite|rephrase|paraphrase|proofread|grammar|tone|draft\s+(?:an?|the)\s+(?:email|letter|essay|message|report|bio|cover)|summarize\s+(?:this|the\s+following)\s+(?:text|paragraph|passage|notes|article)|make\s+(?:this|it)\s+(?:more\s+)?(?:formal|polite|concise|professional)|poem|haiku|story|creative\s+writing)\b/i;

const LOGIC_INTENT_REGEX =
  /\b(puzzle|riddle|logic|logical|deduce|break\s+down|step[- ]by[- ]step\s+plan|pros\s+and\s+cons|trade[- ]?offs|brainstorm|think\s+through|strategy|plan\s+for)\b/i;

const EXPLICIT_PDF_REGEX =
  /\b(pdf|document|documents|uploaded|file|files|page\s+\d+|chapter|section\s+\d+|in\s+this\s+paper|according\s+to\s+the\s+(?:pdf|doc|file|paper|notes))\b/i;

const EXPLICIT_WEB_REGEX =
  /\b(latest|recent|current|currently|today|now|2024|2025|2026|2027|live\s+web|internet(?:\s+research)?|search\s+(?:the\s+)?(?:web|internet|online)|web\s+search|external\s+source|websites?|online\s+sources?|multiple\s+sources|real[- ]world|benchmark|official\s+documentation|news|breaking|headline|headlines|what'?s\s+new|developments\s+in|updates\s+on|stock\s+price|weather|nobel\s+prize|release\s+date|who\s+won|current\s+(?:ceo|president|prime\s+minister))\b/i;

const ENTITY_FACT_LOOKUP_REGEX =
  /\b(who\s+won|who\s+is\s+the\s+(?:current|president|ceo|founder)|verify\s+(?:whether|if|this)|fact[- ]check|cite\s+sources)\b/i;

const HYBRID_EXPANSION_REGEX =
  /\b(compare|versus|vs\.?|contrast|additional\s+info|further\s+research|beyond\s+the\s+pdf|real[- ]world\s+application|what\s+else|more\s+about)\b/i;

const GENERAL_CONCEPT_REGEX =
  /^(?:hi|hello|hey|thanks|thank\s+you|explain|what\s+(?:is|are|was|were)|who\s+(?:is|was|are|invented|discovered|wrote)|when\s+(?:did|was)|where\s+(?:is|are)|how\s+(?:many|much|do|does|can|to|far|tall|old)|why\s+(?:is|are|do|does)|define|name\s+(?:the|some)|convert|give\s+(?:me\s+)?(?:a|the)|difference\s+between)\b/i;

const PDF_OVERVIEW_REGEX =
  /\b(summar(?:y|ize|ise)|overview|gist|abstract|main\s+points?|key\s+points?|important\s+points?|takeaways?|highlights?|what\s+is\s+(?:this|it|the\s+(?:pdf|doc(?:ument)?|file|paper|notes?))\s+about|explain\s+(?:this|the\s+(?:pdf|doc(?:ument)?|file|paper|notes?))(?:\s+to\s+me)?|from\s+this\s+chapter|this\s+pdf\s+explanation)\b/i;

const SHORT_LENGTH_REGEX =
  /\b(short\s+answer|keep\s+it\s+short|brief(?:ly)?|concise(?:ly)?|tldr|tl;dr|one[- ]liner|in\s+(?:a\s+few|1|one|2|two|3|three|4|four)\s+(?:words?|sentences?|lines?)|under\s+\d+\s+words?|just\s+the\s+answer|shortly|(?:small|short|brief|quick)\s+(?:summary|answer|explanation|overview)|in\s+small)\b/i;

const DETAILED_LENGTH_REGEX =
  /\b(detail|detailed|in[- ]depth|comprehensive|elaborate|thorough(?:ly)?|step[- ]by[- ]step|step\s+by\s+step|deep\s+dive|long\s+answer|explain\s+fully|full\s+explanation|with\s+examples?)\b/i;

const SIMPLE_EXCLUDED_REGEX =
  /\b(detail|detailed|in[- ]depth|comprehensive|elaborate|compare|contrast|versus|vs\.?|pros\s+and\s+cons|research|sources?|citations?|websites?|latest|recent|current|today|internet|online|developments|updates|news|2024|2025|2026|2027|step[- ]by[- ]step|step\s+by\s+step|derive|derivation|proof|examples?|analog(?:y|ies)|summarize|summary|outline|essay|report|diagram|flowchart|chart|graph|plot|all\s+about|everything\s+about)\b/i;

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
  visualGenKind: import('../agents/types.js').VisualIntentKind | undefined,
  requestedLength: 'short' | 'detailed' | 'auto'
): boolean {
  if (requestedLength === 'detailed') return false;
  if (visualGenKind) return false;
  if (requestedLength === 'short') {
    return !hasUploadedImages && !codingIntent && !writingIntent;
  }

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
  priorAssistantUsedPdf: boolean,
  mode: string
): {
  plan: QuestionPlan;
  isSimpleQuestion: boolean;
  isPdfOverviewQuery: boolean;
  visualIntent: boolean;
  mathIntent: boolean;
  codingIntent: boolean;
  teachingIntent: boolean;
  writingIntent: boolean;
  logicIntent: boolean;
  visualGenKind?: import('../agents/types.js').VisualIntentKind;
  explicitPdfIntent: boolean;
  explicitWebIntent: boolean;
  entityFactLookup: boolean;
  hybridWebIntent: boolean;
} {
  const visualGenKind = detectVisualGenerationIntent(question, hasUploadedImages);
  const imageGenIntent = Boolean(visualGenKind);

  const visualIntent = hasUploadedImages || (!imageGenIntent && VISUAL_INTENT_REGEX.test(question));
  const mathIntent =
    (!imageGenIntent || visualGenKind === 'graph') &&
    (MATH_INTENT_REGEX.test(question) || detectMathInText(question));
  const codingIntent = !imageGenIntent && CODING_INTENT_REGEX.test(question);
  const writingIntent = !imageGenIntent && WRITING_INTENT_REGEX.test(question);
  const logicIntent = !imageGenIntent && LOGIC_INTENT_REGEX.test(question);
  const explicitPdfIntent = EXPLICIT_PDF_REGEX.test(question);
  const explicitWebIntent = EXPLICIT_WEB_REGEX.test(question);
  const entityFactLookup = ENTITY_FACT_LOOKUP_REGEX.test(question);
  const hybridWebIntent = HYBRID_EXPANSION_REGEX.test(question);
  const teachingIntent =
    !imageGenIntent &&
    (mode === 'simple' || mode === 'exam' || TEACHING_INTENT_REGEX.test(question));

  const isPdfOverviewQuery =
    hasDocuments &&
    !hasUploadedImages &&
    PDF_OVERVIEW_REGEX.test(question) &&
    (explicitPdfIntent || !hasPriorAssistantTurn || /\b(pdf|doc(?:ument)?|file|paper|notes?|chapter)\b/i.test(question));

  const { requestedLength, lengthConstraint } = detectRequestedLength(question);

  const isSimpleQuestion = isSimpleDirectQuestion(
    question,
    hasUploadedImages,
    isPureStyleFollowUp,
    codingIntent,
    writingIntent,
    logicIntent,
    visualGenKind,
    requestedLength
  );

  const difficultyLevel: 'beginner' | 'intermediate' | 'advanced' =
    /\b(beginner|eli5|simple|easy|basic|101|from\s+scratch)\b/i.test(question) || mode === 'simple'
      ? 'beginner'
      : /\b(advanced|graduate|phd|proof|eigen|partial\s+differential|asymptotic|formal)\b/i.test(question)
      ? 'advanced'
      : 'intermediate';

  let questionType: QuestionTaskType = 'general_knowledge';
  if (visualGenKind === 'graph') questionType = 'graph_generation';
  else if (visualGenKind === 'technical_diagram' || visualGenKind === 'visual_explanation') questionType = 'diagram_generation';
  else if (visualGenKind === 'image') questionType = 'image_generation';
  else if (hasUploadedImages && mathIntent) questionType = 'mathematical';
  else if (hasUploadedImages || (hasDocuments && visualIntent)) questionType = 'visual';
  else if (mathIntent) questionType = 'mathematical';
  else if (codingIntent) questionType = 'coding';
  else if (teachingIntent && !explicitWebIntent && !hybridWebIntent) questionType = 'teaching_simplification';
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
    ((imageGenIntent && !explicitPdfIntent && !isPdfOverviewQuery) ||
      codingIntent ||
      writingIntent ||
      (isPureStyleFollowUp && !priorAssistantUsedPdf));

  const needsPdf = hasDocuments && !skipPdfForStandaloneGeneral;

  const needsTeaching =
    !imageGenIntent &&
    !codingIntent &&
    !isSimpleQuestion &&
    (teachingIntent || (isPdfOverviewQuery && mode === 'simple'));

  return {
    plan: {
      questionType,
      isSimpleQuestion,
      requestedLength,
      lengthConstraint,
      difficultyLevel,
      visualIntentKind: visualGenKind,
      needsPdf,
      needsTeaching,
      needsVision: visualIntent,
      needsMath: mathIntent,
      needsWebSearch: !imageGenIntent && (explicitWebIntent || entityFactLookup || (hasDocuments && hybridWebIntent)),
      needsCoding: codingIntent,
      needsImageGeneration: imageGenIntent,
      needsVerification:
        !imageGenIntent &&
        (mathIntent ||
          codingIntent ||
          explicitWebIntent ||
          entityFactLookup ||
          (needsPdf && !isSimpleQuestion && !isPdfOverviewQuery)),
      allowWebIfPdfInsufficient: !imageGenIntent && !codingIntent && !writingIntent && !isSimpleQuestion && !isPdfOverviewQuery,
      searchQueryHint: question.slice(0, 260),
    },
    isSimpleQuestion,
    isPdfOverviewQuery,
    visualIntent,
    mathIntent,
    codingIntent,
    teachingIntent,
    writingIntent,
    logicIntent,
    visualGenKind,
    explicitPdfIntent,
    explicitWebIntent,
    entityFactLookup,
    hybridWebIntent,
  };
}

function createInitialAgentStates(): AgentStatusItem[] {
  return [
    { id: 'orchestrator', label: 'Main Orchestrator', status: 'running', detail: 'Analyzing intent & routing specialists...' },
    { id: 'pdf_understanding', label: 'PDF Understanding', status: 'pending' },
    { id: 'teaching', label: 'Teaching & Simplification', status: 'pending' },
    { id: 'math_equation', label: 'Math & Equations', status: 'pending' },
    { id: 'image_vision', label: 'Vision Analysis', status: 'pending' },
    { id: 'internet_research', label: 'Internet Research', status: 'pending' },
    { id: 'coding', label: 'Coding Assistant', status: 'pending' },
    { id: 'reasoning_planning', label: 'Reasoning & Planning', status: 'pending' },
    { id: 'verification', label: 'Verification', status: 'pending' },
    { id: 'image_generation', label: 'Visual Intelligence', status: 'pending' },
  ];
}

/**
 * Agent 1: Main Orchestrator Agent
 * Intelligently classifies each request, creates a task plan, selects ONLY the relevant
 * specialist agents out of the 10-agent team, executes independent agents concurrently,
 * and coordinates verified final output including Visual Intelligence (graphs, diagrams, images).
 */
export async function orchestrateResearchAnswer(input: OrchestratorInput): Promise<OrchestratorResult> {
  const tOrchestratorStart = Date.now();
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
    teachingIntent,
    writingIntent,
    logicIntent,
    visualGenKind,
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
    priorAssistantUsedPdf,
    mode
  );

  // Stage 1A: Agent 2 (PDF Understanding) — runs first whenever PDFs are attached & relevant (including PDF-to-flowchart / PDF equation plotting)
  let pdfFinding: PdfFinding;
  if (plan.needsPdf) {
    const t0 = Date.now();
    setAgentStatus('pdf_understanding', 'running', 'Searching uploaded PDF passages...');
    pdfFinding = await runPdfUnderstandingAgent({
      question,
      documentIds,
      history,
      isOverviewRequest: isPdfOverviewQuery || Boolean(visualGenKind && explicitPdfIntent),
    });

    if (
      !explicitPdfIntent &&
      !isPdfOverviewQuery &&
      !pdfFinding.hasStrongEvidence &&
      (isSimpleQuestion || plan.requestedLength === 'short')
    ) {
      pdfFinding = {
        ...pdfFinding,
        chunks: [],
        sources: [],
        hasPartialEvidence: false,
        summaryNote: 'Not covered in selected PDF; answering directly.',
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
        : 'No PDF documents attached.',
    };
    setAgentStatus(
      'pdf_understanding',
      'skipped',
      hasDocuments ? 'Standalone general task' : 'No PDF attached'
    );
  }

  // Adaptive routing decisions for concurrent specialists
  const hasRelevantVisualPages = pdfFinding.visualPages.length > 0;
  const shouldRunVision =
    hasUploadedImages ||
    (plan.needsPdf &&
      !visualGenKind &&
      !isPureStyleFollowUp &&
      !isSimpleQuestion &&
      (visualIntent || (hasRelevantVisualPages && !pdfFinding.hasStrongEvidence))) ||
    (plan.needsPdf && !visualGenKind && visualIntent);

  const retrievedTextSample = pdfFinding.chunks.map((c) => c.content).join('\n');
  const pdfHasMathSignals = pdfFinding.mathPages.length > 0 || detectMathInText(retrievedTextSample);
  const shouldRunMath =
    !isPureStyleFollowUp &&
    (!visualGenKind || (visualGenKind === 'graph' && plan.needsPdf)) &&
    (mathIntent ||
      (plan.needsPdf &&
        pdfFinding.hasPartialEvidence &&
        pdfHasMathSignals &&
        /\b(explain|what|how|calculate|solve|formula|equation|variable|symbol|derive|plot|graph)\b/i.test(question)));

  const shouldRunTeaching =
    !visualGenKind &&
    !codingIntent &&
    !isSimpleQuestion &&
    (teachingIntent ||
      (plan.needsPdf && mode === 'simple') ||
      (plan.needsPdf && isPdfOverviewQuery && /\b(explain|easy|simple|understand)\b/i.test(question)));

  const shouldRunCoding = !visualGenKind && codingIntent && !isPureStyleFollowUp;

  const isStandaloneGeneralTask =
    !hasUploadedImages &&
    !mathIntent &&
    !explicitWebIntent &&
    !entityFactLookup &&
    !explicitPdfIntent &&
    (Boolean(visualGenKind) ||
      isSimpleQuestion ||
      codingIntent ||
      teachingIntent ||
      writingIntent ||
      logicIntent ||
      GENERAL_CONCEPT_REGEX.test(question.trim()) ||
      isPureStyleFollowUp);

  const pdfMissingRequestedInfo =
    plan.needsPdf &&
    !isPdfOverviewQuery &&
    !visualGenKind &&
    !pdfFinding.hasStrongEvidence &&
    (explicitPdfIntent || (!isStandaloneGeneralTask && !isSimpleQuestion));

  const shouldRunWeb =
    !visualGenKind &&
    !isPureStyleFollowUp &&
    (explicitWebIntent ||
      entityFactLookup ||
      (!isPdfOverviewQuery &&
        ((plan.needsPdf && hybridWebIntent && !isSimpleQuestion) ||
          (hasDocuments && pdfMissingRequestedInfo && !codingIntent && !writingIntent && !teachingIntent) ||
          (!hasDocuments &&
            !hasUploadedImages &&
            !isStandaloneGeneralTask &&
            !mathIntent &&
            !isSimpleQuestion &&
            question.split(/\s+/).length >= 3))));

  const shouldRunVisualGeneration = Boolean(visualGenKind);

  const specialistSignalsCount =
    (pdfFinding.executed && pdfFinding.chunks.length > 0 ? 1 : 0) +
    (shouldRunTeaching ? 1 : 0) +
    (shouldRunMath ? 1 : 0) +
    (shouldRunVision ? 1 : 0) +
    (shouldRunWeb ? 1 : 0) +
    (shouldRunCoding ? 1 : 0);

  plan.needsVision = shouldRunVision;
  plan.needsMath = shouldRunMath;
  plan.needsTeaching = shouldRunTeaching;
  plan.needsCoding = shouldRunCoding;
  plan.needsWebSearch = shouldRunWeb;
  plan.needsImageGeneration = shouldRunVisualGeneration;
  plan.needsVerification = Boolean(
    !shouldRunVisualGeneration &&
      (specialistSignalsCount >= 2 ||
        shouldRunMath ||
        shouldRunCoding ||
        shouldRunWeb ||
        (plan.needsPdf && pdfFinding.hasPartialEvidence && !isSimpleQuestion) ||
        hasUploadedImages)
  );

  const activeSpecialists: string[] = [];
  if (pdfFinding.executed && pdfFinding.chunks.length > 0) activeSpecialists.push('PDF');
  if (shouldRunTeaching) activeSpecialists.push('Teaching');
  if (shouldRunMath) activeSpecialists.push('Math');
  if (shouldRunVision) activeSpecialists.push('Vision');
  if (shouldRunWeb) activeSpecialists.push('Research');
  if (shouldRunCoding) activeSpecialists.push('Coding');
  if (shouldRunVisualGeneration) {
    activeSpecialists.push(
      visualGenKind === 'graph'
        ? 'Graph Plotting'
        : visualGenKind === 'technical_diagram' || visualGenKind === 'visual_explanation'
        ? 'Diagram Generation'
        : 'Image Generation'
    );
  }
  activeSpecialists.push('Reasoning');
  if (plan.needsVerification) activeSpecialists.push('Verification');

  setAgentStatus(
    'orchestrator',
    'completed',
    `Task: ${plan.questionType.replace(/_/g, ' ')} · Active: ${activeSpecialists.join(', ')}`,
    Date.now() - tOrchestratorStart
  );

  // Stage 1B: Concurrent specialized agents
  let teachingFinding: TeachingFinding | undefined;
  let imageGenerationFinding: ImageGenerationFinding | undefined;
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
  let codingFinding: CodingFinding | undefined;

  const concurrentTasks: Array<Promise<void>> = [];

  if (shouldRunTeaching) {
    concurrentTasks.push(
      (async () => {
        const t0 = Date.now();
        setAgentStatus('teaching', 'running', 'Preparing beginner-friendly breakdown & analogies...');
        try {
          teachingFinding = await runTeachingAgent({
            question,
            mode,
            difficultyLevel: plan.difficultyLevel,
            pdfFinding,
            history,
          });
          setAgentStatus(
            'teaching',
            teachingFinding.executed ? 'completed' : 'skipped',
            teachingFinding.summaryNote,
            Date.now() - t0
          );
        } catch (err) {
          setAgentStatus(
            'teaching',
            'error',
            err instanceof Error ? err.message : 'Teaching guide failed',
            Date.now() - t0
          );
        }
      })()
    );
  } else {
    setAgentStatus('teaching', 'skipped', 'Standard explanation depth sufficient');
  }

  if (shouldRunVision) {
    concurrentTasks.push(
      (async () => {
        const t0 = Date.now();
        setAgentStatus(
          'image_vision',
          'running',
          hasUploadedImages ? 'Analyzing attached image(s)...' : 'Inspecting PDF diagrams & charts...'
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
        setAgentStatus('math_equation', 'running', 'Computing symbolic/numeric math & LaTeX...');
        try {
          mathFinding = await runMathEquationAgent({
            question,
            pdfFinding,
            images,
            uploadsDir,
            questionHasMath: mathIntent,
            isSimpleMath: isSimpleQuestion,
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
        : 'Not needed for this query'
    );
  }

  await Promise.all(concurrentTasks);

  // If coding + uploaded image screenshot were both present, Coding Agent benefits from visionFinding
  if (shouldRunCoding) {
    const tCode = Date.now();
    setAgentStatus('coding', 'running', 'Writing/debugging code & analyzing edge cases...');
    try {
      codingFinding = await runCodingAgent({
        question,
        history,
        pdfFinding,
        visionFinding,
      });
      setAgentStatus(
        'coding',
        codingFinding.executed ? 'completed' : 'skipped',
        codingFinding.summaryNote,
        Date.now() - tCode
      );
    } catch (err) {
      setAgentStatus(
        'coding',
        'error',
        err instanceof Error ? err.message : 'Coding analysis failed',
        Date.now() - tCode
      );
    }
  } else {
    setAgentStatus('coding', 'skipped', 'No programming or debugging request');
  }

  // Visual Intelligence Agent (Graphs, Technical Diagrams, Educational SVGs, AI Images)
  if (shouldRunVisualGeneration && visualGenKind) {
    const tVis = Date.now();
    const runningDetail =
      visualGenKind === 'graph'
        ? 'Computing mathematical curve / chart coordinates...'
        : visualGenKind === 'technical_diagram' || visualGenKind === 'visual_explanation'
        ? 'Generating structured technical / educational diagram...'
        : 'Generating visual illustration via Gemini...';
    setAgentStatus('image_generation', 'running', runningDetail);
    try {
      imageGenerationFinding = await runImageGenerationAgent({
        question,
        uploadsDir,
        visualType: visualGenKind,
        pdfFinding,
        mathFinding,
        history,
      });
      setAgentStatus(
        'image_generation',
        imageGenerationFinding.generated
          ? 'completed'
          : imageGenerationFinding.requiresPaidKey ||
            imageGenerationFinding.statusCode === 429 ||
            imageGenerationFinding.errorCode === 'KEY_MISSING'
          ? 'unavailable'
          : 'error',
        imageGenerationFinding.summaryNote,
        Date.now() - tVis
      );
    } catch (err) {
      setAgentStatus(
        'image_generation',
        'error',
        err instanceof Error ? err.message : 'Visual generation failed',
        Date.now() - tVis
      );
    }
  } else {
    setAgentStatus('image_generation', 'skipped', 'No visual, graph, or diagram generation requested');
  }

  // Stage 2: Agent 8 (Reasoning & Planning)
  const tReason = Date.now();
  setAgentStatus(
    'reasoning_planning',
    'running',
    shouldRunVisualGeneration
      ? 'Writing explanation alongside generated visual...'
      : isSimpleQuestion
      ? 'Generating direct concise answer...'
      : 'Synthesizing final response...'
  );
  const draftAnswer = await runReasoningAnalysisAgent({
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
    hasUploadedImages,
  });
  setAgentStatus(
    'reasoning_planning',
    'completed',
    isSimpleQuestion
      ? 'Generated direct concise answer'
      : `Synthesized ${plan.questionType.replace(/_/g, ' ')} answer`,
    Date.now() - tReason
  );

  // Stage 3: Agent 9 (Verification) — adaptive!
  // Never overwrite an honest "internet research unavailable" notice when live search failed with no other evidence.
  let verifiedAnswer = draftAnswer;
  let verification: VerificationSummary | undefined;
  const isUnresolvedWebOnlyFailure =
    internetFinding.executed &&
    (!internetFinding.available ||
      internetFinding.sources.length === 0 ||
      (internetFinding.corroborationStatus === 'wikipedia_only' &&
        draftAnswer.startsWith('Reliable primary sources'))) &&
    pdfFinding.chunks.length === 0 &&
    !mathFinding.hasMath &&
    !codingFinding?.executed &&
    !hasUploadedImages;

  if (plan.needsVerification && !isUnresolvedWebOnlyFailure) {
    const tVerify = Date.now();
    setAgentStatus('verification', 'running', 'Verifying facts, math, code & citations...');
    const lastAssistantContext = [...history].reverse().find((h) => h.role === 'assistant')?.content;
    const verifyRes = await runVerificationAgent({
      question,
      draftAnswer,
      pdfFinding,
      visionFinding,
      mathFinding,
      internetFinding,
      codingFinding,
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
    setAgentStatus(
      'verification',
      'skipped',
      shouldRunVisualGeneration ? 'Visual verified deterministically' : 'Not needed for direct general question'
    );
  }

  // Final Anti-ASCII-Diagram Guard:
  // If no visual artifact was generated yet, but the LLM still produced an ASCII/box-drawing diagram,
  // automatically upgrade it to a real rendered Mermaid/SVG visual artifact and strip the ASCII block!
  const hasRenderedVisual = Boolean(
    imageGenerationFinding?.generated || imageGenerationFinding?.hasAlternativeVisual
  );
  if (!hasRenderedVisual && containsAsciiArtDiagram(verifiedAnswer)) {
    const tRescue = Date.now();
    setAgentStatus('image_generation', 'running', 'Upgrading diagram into real vector graphic...');
    try {
      const rescued = await runImageGenerationAgent({
        question,
        uploadsDir,
        visualType: 'technical_diagram',
        pdfFinding,
        mathFinding,
        history,
      });
      if (rescued.generated && rescued.visuals.length > 0) {
        imageGenerationFinding = rescued;
        verifiedAnswer = stripAsciiDiagramBlocks(verifiedAnswer) || rescued.explanationHint || verifiedAnswer;
        setAgentStatus('image_generation', 'completed', rescued.summaryNote, Date.now() - tRescue);
      } else {
        setAgentStatus('image_generation', 'skipped', 'No visual artifact attached', Date.now() - tRescue);
      }
    } catch {
      setAgentStatus('image_generation', 'skipped', 'No visual artifact attached', Date.now() - tRescue);
    }
  } else if (hasRenderedVisual && containsAsciiArtDiagram(verifiedAnswer)) {
    verifiedAnswer = stripAsciiDiagramBlocks(verifiedAnswer);
  }

  // Never allow stray Mermaid coloured-box blocks inside a mathematical graph response
  if (visualGenKind === 'graph' && /```mermaid\b/i.test(verifiedAnswer)) {
    verifiedAnswer = verifiedAnswer
      .replace(/```mermaid[\s\S]*?```/gi, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  const finalPdfSources =
    pdfFinding.hasPartialEvidence ||
    (plan.needsPdf && visionFinding.visualsFound) ||
    (plan.needsPdf && Boolean(imageGenerationFinding?.generated) && pdfFinding.sources.length > 0)
      ? pdfFinding.sources
      : [];

  return {
    answer: verifiedAnswer,
    pdfSources: finalPdfSources,
    externalSources: internetFinding.sources,
    generatedImages: imageGenerationFinding?.images || [],
    visuals: imageGenerationFinding?.visuals || [],
    agentTrace: agents.map((a) => ({ ...a })),
    verification,
    visionFinding,
    mathFinding,
  };
}
