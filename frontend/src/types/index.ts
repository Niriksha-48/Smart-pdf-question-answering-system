export type AnswerMode = 'standard' | 'simple' | 'exam' | 'key_points';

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
