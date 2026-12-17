import { AnswerMode, ConversationTurn, RetrievedChunkContext } from '../services/gemini.js';
import { SourceCitation } from '../services/rag.js';

export type AgentId =
  | 'orchestrator'
  | 'pdf_understanding'
  | 'teaching'
  | 'math_equation'
  | 'image_vision'
  | 'internet_research'
  | 'coding'
  | 'reasoning_planning'
  | 'verification'
  | 'image_generation';

export type AgentLifecycleStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'skipped'
  | 'unavailable'
  | 'error';

export interface AgentStatusItem {
  id: AgentId;
  label: string;
  status: AgentLifecycleStatus;
  detail?: string;
  durationMs?: number;
}

export interface ChatImageInput {
  name: string;
  mimeType: string;
  buffer: Buffer;
  url?: string;
}

export interface ChatAttachmentMeta {
  name: string;
  mimeType: string;
  url: string;
}

export interface GeneratedImageMeta {
  id: string;
  url: string;
  prompt: string;
  mimeType: string;
  aspectRatio?: string;
  model: string;
}

export interface DocumentPageInfo {
  documentId: string;
  filename: string;
  storedFilename: string;
  pageNumber: number;
  hasImages: boolean;
  imageCount: number;
  hasVectorGraphics: boolean;
  hasMath: boolean;
  isScanned: boolean;
}

export interface PdfFinding {
  executed: boolean;
  chunks: RetrievedChunkContext[];
  sources: SourceCitation[];
  maxScore: number;
  hasStrongEvidence: boolean;
  hasPartialEvidence: boolean;
  visualPages: DocumentPageInfo[];
  mathPages: DocumentPageInfo[];
  documentSummaries: Array<{
    id: string;
    filename: string;
    storedFilename: string;
    pageCount: number;
    isScanned: boolean;
  }>;
  summaryNote: string;
}

export interface TeachingFinding {
  executed: boolean;
  explanationStyle: 'beginner' | 'step_by_step' | 'exam_prep' | 'analogy';
  difficultyLevel: 'beginner' | 'intermediate' | 'advanced';
  simplifiedConceptSummary: string;
  analogies: string[];
  keyTakeaways: string[];
  summaryNote: string;
}

export interface VisionDiagramItem {
  filename: string;
  pageNumber: number;
  visualType: string;
  titleOrCaption: string;
  labelsAndText: string[];
  componentRelationships: string;
  explanation: string;
}

export interface VisionFinding {
  executed: boolean;
  visualsFound: boolean;
  items: VisionDiagramItem[];
  analyzedPages: Array<{ filename: string; pageNumber: number }>;
  summaryNote: string;
}

export interface MathEquationItem {
  originalExpression: string;
  latex: string;
  meaning: string;
  variables: string;
  stepByStepSolution: string;
  computedResult?: string;
  pageNumber?: number;
  filename?: string;
}

export interface MathFinding {
  executed: boolean;
  hasMath: boolean;
  equations: MathEquationItem[];
  computedChecks: Array<{ expression: string; result: string; kind?: string; latex?: string }>;
  markdownSummary: string;
  summaryNote: string;
}

export interface CodingFinding {
  executed: boolean;
  taskType: 'generation' | 'debugging' | 'explanation' | 'refactoring' | 'architecture';
  language: string;
  solutionSummary: string;
  codeSnippets: Array<{ title: string; language: string; code: string }>;
  debuggingNotes: string[];
  complexityNote?: string;
  summaryNote: string;
}

export interface ExternalSource {
  title: string;
  publisher?: string;
  url: string;
  domain: string;
  snippet?: string;
  publishedDate?: string;
  sourceType: 'academic' | 'documentation' | 'educational' | 'news' | 'web';
}

export interface InternetResearchFinding {
  executed: boolean;
  available: boolean;
  provider: 'tavily' | 'google_search' | 'live_web' | 'none';
  searchQueries: string[];
  researchSummary: string;
  sources: ExternalSource[];
  corroborationStatus?: 'multi_source' | 'single_source' | 'wikipedia_only' | 'unavailable';
  nonWikipediaSourceCount?: number;
  distinctPublisherCount?: number;
  unavailableReason?: string;
}

export type VisualIntentKind =
  | 'image'
  | 'graph'
  | 'technical_diagram'
  | 'visual_explanation';

export type DiagramCategory =
  | 'flowchart'
  | 'data_structure'
  | 'binary_tree'
  | 'network'
  | 'uml'
  | 'system_architecture'
  | 'er_diagram'
  | 'agent_workflow'
  | 'block_diagram'
  | 'circuit'
  | 'educational';

export interface GraphSeries {
  name: string;
  expression?: string;
  color?: string;
  type?: 'line' | 'bar' | 'scatter';
  points: Array<{ x: number | string; y: number | null }>;
}

export interface GraphVisualArtifact {
  id: string;
  kind: 'graph';
  chartType: 'function' | 'line' | 'bar' | 'scatter';
  title: string;
  subtitle?: string;
  xLabel: string;
  yLabel: string;
  xDomain?: [number, number];
  yDomain?: [number, number];
  series: GraphSeries[];
  keyPoints?: Array<{ label: string; x: number; y: number }>;
}

export interface DiagramVisualArtifact {
  id: string;
  kind: 'diagram';
  diagramFormat: 'mermaid' | 'svg';
  diagramCategory: DiagramCategory;
  title: string;
  subtitle?: string;
  code: string;
}

export interface GeneratedImageVisualArtifact {
  id: string;
  kind: 'image';
  title: string;
  prompt: string;
  url: string;
  mimeType: string;
  aspectRatio?: string;
  model: string;
}

export interface ImageErrorVisualArtifact {
  id: string;
  kind: 'image_error';
  title: string;
  prompt: string;
  model: string;
  statusCode: number;
  errorCode: 'QUOTA_EXCEEDED' | 'RATE_LIMITED' | 'KEY_MISSING' | 'KEY_INVALID' | 'MODEL_ERROR';
  errorMessage: string;
  requiresPaidKey?: boolean;
  retryAfterSeconds?: number;
  hasAlternativeVisual?: boolean;
  alternativeFormat?: 'svg' | 'mermaid';
}

export interface GraphErrorVisualArtifact {
  id: string;
  kind: 'graph_error';
  title: string;
  equation?: string;
  errorMessage: string;
}

export type VisualArtifact =
  | GraphVisualArtifact
  | DiagramVisualArtifact
  | GeneratedImageVisualArtifact
  | ImageErrorVisualArtifact
  | GraphErrorVisualArtifact;

export interface ImageGenerationFinding {
  executed: boolean;
  generated: boolean;
  visualType?: VisualIntentKind;
  images: GeneratedImageMeta[];
  visuals: VisualArtifact[];
  explanationHint?: string;
  errorMessage?: string;
  errorCode?: 'QUOTA_EXCEEDED' | 'RATE_LIMITED' | 'KEY_MISSING' | 'KEY_INVALID' | 'MODEL_ERROR';
  statusCode?: number;
  requiresPaidKey?: boolean;
  retryAfterSeconds?: number;
  hasAlternativeVisual?: boolean;
  alternativeFormat?: 'svg' | 'mermaid';
  summaryNote: string;
}

export interface VerificationSummary {
  verified: boolean;
  confidence: 'high' | 'medium' | 'low';
  notes: string[];
  unverifiedClaims: string[];
  contradictions: string[];
  removedInvalidUrlsCount: number;
}

export type QuestionTaskType =
  | 'general_knowledge'
  | 'teaching_simplification'
  | 'coding'
  | 'writing_rewrite'
  | 'logical_reasoning'
  | 'factual'
  | 'definition'
  | 'comparison'
  | 'analysis'
  | 'application'
  | 'visual'
  | 'mathematical'
  | 'external_lookup'
  | 'complex_research'
  | 'image_generation'
  | 'graph_generation'
  | 'diagram_generation';

export interface QuestionPlan {
  questionType: QuestionTaskType;
  isSimpleQuestion?: boolean;
  requestedLength?: 'short' | 'detailed' | 'auto';
  lengthConstraint?: string;
  difficultyLevel?: 'beginner' | 'intermediate' | 'advanced';
  visualIntentKind?: VisualIntentKind;
  needsPdf: boolean;
  needsTeaching: boolean;
  needsVision: boolean;
  needsMath: boolean;
  needsWebSearch: boolean;
  needsCoding: boolean;
  needsVerification: boolean;
  needsImageGeneration: boolean;
  allowWebIfPdfInsufficient: boolean;
  searchQueryHint: string;
}

export interface OrchestratorInput {
  question: string;
  documentIds: string[];
  images?: ChatImageInput[];
  history: ConversationTurn[];
  mode: AnswerMode;
  uploadsDir: string;
  onAgentUpdate?: (agents: AgentStatusItem[]) => void;
}

export interface OrchestratorResult {
  answer: string;
  pdfSources: SourceCitation[];
  externalSources: ExternalSource[];
  generatedImages: GeneratedImageMeta[];
  visuals: VisualArtifact[];
  agentTrace: AgentStatusItem[];
  verification?: VerificationSummary;
  visionFinding: VisionFinding;
  mathFinding: MathFinding;
}
