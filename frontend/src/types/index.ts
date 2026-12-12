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
  url: string;
  domain: string;
  snippet?: string;
  sourceType: 'academic' | 'documentation' | 'educational' | 'web';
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
