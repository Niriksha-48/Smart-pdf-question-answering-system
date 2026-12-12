import { AnswerMode, ConversationTurn, RetrievedChunkContext } from '../services/gemini.js';
import { SourceCitation } from '../services/rag.js';

export type AgentId =
  | 'pdf_understanding'
  | 'image_vision'
  | 'math_equation'
  | 'internet_research'
  | 'reasoning_analysis'
  | 'verification';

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
  documentSummaries: Array<{ id: string; filename: string; storedFilename: string; pageCount: number; isScanned: boolean }>;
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
  computedChecks: Array<{ expression: string; result: string }>;
  markdownSummary: string;
  summaryNote: string;
}

export interface ExternalSource {
  title: string;
  url: string;
  domain: string;
  snippet?: string;
  sourceType: 'academic' | 'documentation' | 'educational' | 'web';
}

export interface InternetResearchFinding {
  executed: boolean;
  available: boolean;
  provider: 'tavily' | 'google_search' | 'none';
  searchQueries: string[];
  researchSummary: string;
  sources: ExternalSource[];
  unavailableReason?: string;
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
  | 'complex_research';

export interface QuestionPlan {
  questionType: QuestionTaskType;
  isSimpleQuestion?: boolean;
  requestedLength?: 'short' | 'detailed' | 'auto';
  lengthConstraint?: string;
  needsPdf: boolean;
  needsVision: boolean;
  needsMath: boolean;
  needsWebSearch: boolean;
  needsVerification: boolean;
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
  agentTrace: AgentStatusItem[];
  verification?: VerificationSummary;
  visionFinding: VisionFinding;
  mathFinding: MathFinding;
}
