export type AnswerMode = 'standard' | 'simple' | 'exam' | 'key_points';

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

export interface ChatAttachmentMeta {
  name: string;
  mimeType: string;
  url: string;
}

export interface ImageUploadInput {
  name: string;
  mimeType: string;
  data: string;
  previewUrl?: string;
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

export interface VerificationSummary {
  verified: boolean;
  confidence: 'high' | 'medium' | 'low';
  notes: string[];
  unverifiedClaims: string[];
  contradictions: string[];
  removedInvalidUrlsCount: number;
}

export interface DocumentItem {
  id: string;
  filename: string;
  fileSize: number;
  pageCount: number;
  uploadDate: string;
  processingStatus: 'processing' | 'ready' | 'error';
  errorMessage: string | null;
  isScanned: boolean;
  suggestedQuestions: string[];
  visualPageCount?: number;
  mathPageCount?: number;
}

export interface SourceCitation {
  documentId: string;
  filename: string;
  pageNumber: number;
  passage: string;
  score: number;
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

export interface ChatMessage {
  id: string;
  chatId: string;
  role: 'user' | 'assistant' | 'error';
  content: string;
  sources: SourceCitation[];
  referencedDocumentIds: string[];
  timestamp: string;
  externalSources?: ExternalSource[];
  agentTrace?: AgentStatusItem[];
  verification?: VerificationSummary;
  attachments?: ChatAttachmentMeta[];
  visuals?: VisualArtifact[];
}

export interface ChatSummary {
  id: string;
  title: string;
  selectedDocumentIds: string[];
  createdAt: string;
  updatedAt: string;
  messageCount: number;
}

export interface HealthStatus {
  status: string;
  database: string;
  geminiConfigured: boolean;
  searchConfigured?: boolean;
  agentsCount?: number;
  maxFileSizeMb: number;
}

export interface AppSettings {
  defaultMode: AnswerMode;
  showSourcePassages: boolean;
  theme: 'light' | 'dark';
}

export interface PdfViewerTarget {
  documentId: string;
  filename: string;
  pageNumber: number;
}
