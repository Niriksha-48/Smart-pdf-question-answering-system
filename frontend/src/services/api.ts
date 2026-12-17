import {
  AnswerMode,
  ChatMessage,
  ChatSummary,
  DocumentItem,
  HealthStatus,
  ImageUploadInput,
  VisualArtifact,
} from '../types';

const API_BASE_URL = (import.meta.env?.VITE_API_BASE_URL || '').replace(/\/+$/, '');

export function apiUrl(path: string): string {
  return `${API_BASE_URL}${path}`;
}

export class ApiError extends Error {
  status: number;
  code?: string;
  details?: Record<string, unknown>;

  constructor(message: string, status = 500, code?: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function requestJson<T>(url: string, options?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(apiUrl(url), {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(options?.headers || {}),
      },
    });
  } catch {
    throw new ApiError(
      'Unable to reach the backend server. Ensure the server is running and check your network connection.',
      0,
      'NETWORK_ERROR'
    );
  }

  let data: Record<string, unknown> = {};
  try {
    data = (await response.json()) as Record<string, unknown>;
  } catch {
    // Non-JSON response
  }

  if (!response.ok) {
    const message =
      typeof data.error === 'string' && data.error.trim()
        ? data.error
        : `Request failed with status ${response.status}`;
    const code = typeof data.code === 'string' ? data.code : undefined;
    throw new ApiError(message, response.status, code, data);
  }

  return data as T;
}

export function fetchHealth(): Promise<HealthStatus> {
  return requestJson<HealthStatus>('/api/health');
}

export function fetchDocuments(): Promise<{ documents: DocumentItem[] }> {
  return requestJson<{ documents: DocumentItem[] }>('/api/documents');
}

export function uploadPdfs(
  files: File[],
  onProgress?: (percent: number, stage: 'uploading' | 'processing') => void
): Promise<{
  documents: DocumentItem[];
  errors: Array<{ filename: string; error: string; code?: string }>;
}> {
  return new Promise((resolve, reject) => {
    const formData = new FormData();
    for (const file of files) {
      formData.append('files', file);
    }

    const xhr = new XMLHttpRequest();
    xhr.open('POST', apiUrl('/api/upload'));

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) {
        const pct = Math.round((event.loaded / event.total) * 100);
        onProgress(pct, pct >= 100 ? 'processing' : 'uploading');
      }
    };

    xhr.upload.onload = () => {
      onProgress?.(100, 'processing');
    };

    xhr.onload = () => {
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(xhr.responseText || '{}') as Record<string, unknown>;
      } catch {
        // Ignore parse failure
      }

      if (xhr.status >= 200 && xhr.status < 300) {
        resolve({
          documents: (parsed.documents as DocumentItem[]) || [],
          errors: (parsed.errors as Array<{ filename: string; error: string; code?: string }>) || [],
        });
      } else {
        const msg =
          typeof parsed.error === 'string' && parsed.error
            ? parsed.error
            : `Upload failed with status ${xhr.status}`;
        reject(new ApiError(msg, xhr.status, typeof parsed.code === 'string' ? parsed.code : undefined));
      }
    };

    xhr.onerror = () => {
      reject(
        new ApiError(
          'Network error while uploading PDF. Ensure the backend server is running.',
          0,
          'NETWORK_ERROR'
        )
      );
    };

    xhr.send(formData);
  });
}

export function deleteDocument(id: string): Promise<{ deleted: boolean; id: string }> {
  return requestJson<{ deleted: boolean; id: string }>(`/api/documents/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function fetchChats(): Promise<{ chats: ChatSummary[] }> {
  return requestJson<{ chats: ChatSummary[] }>('/api/chats');
}

export function createChat(params: {
  title?: string;
  selectedDocumentIds?: string[];
}): Promise<{ chat: ChatSummary }> {
  return requestJson<{ chat: ChatSummary }>('/api/chats', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export function fetchChatDetail(id: string): Promise<{ chat: ChatSummary; messages: ChatMessage[] }> {
  return requestJson<{ chat: ChatSummary; messages: ChatMessage[] }>(`/api/chats/${encodeURIComponent(id)}`);
}

export function updateChat(
  id: string,
  params: { title?: string; selectedDocumentIds?: string[] }
): Promise<{ chat: ChatSummary }> {
  return requestJson<{ chat: ChatSummary }>(`/api/chats/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(params),
  });
}

export function deleteChat(id: string): Promise<{ deleted: boolean }> {
  return requestJson<{ deleted: boolean }>(`/api/chats/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function clearChatMessages(id: string): Promise<{ cleared: boolean }> {
  return requestJson<{ cleared: boolean }>(`/api/chats/${encodeURIComponent(id)}/messages`, {
    method: 'DELETE',
  });
}

export function clearAllChats(): Promise<{ clearedAll: boolean }> {
  return requestJson<{ clearedAll: boolean }>('/api/chats', {
    method: 'DELETE',
  });
}

export function sendChatQuestion(params: {
  chatId?: string | null;
  question: string;
  documentIds: string[];
  images?: ImageUploadInput[];
  mode?: AnswerMode;
}): Promise<{ chat: ChatSummary; userMessage: ChatMessage; assistantMessage: ChatMessage }> {
  return requestJson('/api/chat', {
    method: 'POST',
    body: JSON.stringify({
      ...params,
      images: params.images?.map(({ name, mimeType, data }) => ({ name, mimeType, data })),
    }),
  });
}

export async function streamChatQuestion(
  params: {
    chatId?: string | null;
    question: string;
    documentIds: string[];
    images?: ImageUploadInput[];
    mode?: AnswerMode;
  },
  callbacks: {
    onAgentUpdate?: (agents: import('../types').AgentStatusItem[]) => void;
    onDelta: (chunkText: string) => void;
    onDone: (result: { chat: ChatSummary; userMessage: ChatMessage; assistantMessage: ChatMessage }) => void;
  }
): Promise<void> {
  let response: Response;
  try {
    response = await fetch(apiUrl('/api/chat/stream'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...params,
        images: params.images?.map(({ name, mimeType, data }) => ({ name, mimeType, data })),
      }),
    });
  } catch {
    throw new ApiError(
      'Unable to reach the backend server. Ensure the server is running and check your network connection.',
      0,
      'NETWORK_ERROR'
    );
  }

  if (!response.ok) {
    let errBody: Record<string, unknown> = {};
    try {
      errBody = (await response.json()) as Record<string, unknown>;
    } catch {
      // Ignore
    }
    throw new ApiError(
      typeof errBody.error === 'string' ? errBody.error : `Request failed with status ${response.status}`,
      response.status,
      typeof errBody.code === 'string' ? errBody.code : undefined
    );
  }

  const reader = response.body?.getReader();
  if (!reader) {
    throw new ApiError('Streaming response body unavailable.', 500);
  }

  const decoder = new TextDecoder();
  let buffer = '';
  let receivedDone = false;

  const processBlock = (rawBlock: string) => {
    const block = rawBlock.trim();
    if (!block) return;

    let eventName = 'message';
    const dataLines: string[] = [];
    for (const rawLine of block.split('\n')) {
      const line = rawLine.replace(/\r$/, '');
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    const dataPayload = dataLines.join('\n');
    if (!dataPayload) return;

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(dataPayload) as Record<string, unknown>;
    } catch {
      return;
    }

    if (eventName === 'agent_status' && Array.isArray(parsed.agents)) {
      callbacks.onAgentUpdate?.(parsed.agents as import('../types').AgentStatusItem[]);
    } else if (eventName === 'delta' && typeof parsed.text === 'string') {
      callbacks.onDelta(parsed.text);
    } else if (eventName === 'done') {
      receivedDone = true;
      callbacks.onDone(
        parsed as unknown as { chat: ChatSummary; userMessage: ChatMessage; assistantMessage: ChatMessage }
      );
    } else if (eventName === 'error') {
      throw new ApiError(
        typeof parsed.error === 'string' ? parsed.error : 'Streaming failed.',
        500
      );
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');

    const blocks = buffer.split('\n\n');
    buffer = blocks.pop() ?? '';

    for (const block of blocks) {
      processBlock(block);
    }
  }

  buffer += decoder.decode().replace(/\r\n/g, '\n');
  if (buffer.trim()) {
    for (const block of buffer.split('\n\n')) {
      processBlock(block);
    }
  }

  if (!receivedDone) {
    throw new ApiError(
      'Streaming response ended before completion.',
      502,
      'INCOMPLETE_STREAM'
    );
  }
}


export function regenerateAnswer(params: {
  chatId: string;
  documentIds: string[];
  mode?: AnswerMode;
}): Promise<{ assistantMessage: ChatMessage }> {
  return requestJson('/api/chat/regenerate', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export function summarizeDocuments(params: {
  chatId?: string | null;
  documentIds: string[];
  detailLevel?: 'concise' | 'detailed';
}): Promise<{ chat: ChatSummary; userMessage: ChatMessage; assistantMessage: ChatMessage; summary: string }> {
  return requestJson('/api/summarize', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export function generateStudyContent(params: {
  chatId?: string | null;
  documentIds: string[];
  mode: 'exam_questions' | 'key_points';
}): Promise<{ chat: ChatSummary; userMessage: ChatMessage; assistantMessage: ChatMessage }> {
  return requestJson('/api/generate-questions', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export function generateImage(params: {
  prompt: string;
  messageId?: string;
  documentIds?: string[];
}): Promise<{
  images: Array<{ url: string; mimeType: string; prompt: string; aspectRatio?: string; model: string }>;
  visuals: VisualArtifact[];
  summaryNote?: string;
  explanationHint?: string;
}> {
  return requestJson('/api/images/generate', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}
