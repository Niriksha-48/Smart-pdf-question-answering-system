import express, { Request, Response } from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import { PROJECT_ROOT } from '../config/env.js';
import { db } from '../database/db.js';
import {
  AgentStatusItem,
  ChatAttachmentMeta,
  ChatImageInput,
  ExternalSource,
  VerificationSummary,
  VisualArtifact,
  VisualIntentKind,
} from '../agents/types.js';
import {
  AnswerMode,
  GeminiServiceError,
  generateImportantQuestionsFromContent,
  isGeminiConfigured,
  summarizePdfContent,
} from '../services/gemini.js';
import { runImageGenerationAgent } from '../agents/imageGenerationAgent.js';
import { runPdfUnderstandingAgent } from '../agents/pdfUnderstandingAgent.js';
import { detectVisualGenerationIntent, orchestrateResearchAnswer } from '../services/orchestrator.js';
import { generateId, PageMetadata, processPdfFile, sanitizeFilename } from '../services/pdfProcessor.js';
import { invalidateDocumentCache, SourceCitation } from '../services/rag.js';

export const UPLOADS_DIR = path.join(PROJECT_ROOT, 'uploads');
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

export const MAX_FILE_SIZE_MB = Math.max(1, Number(process.env.MAX_FILE_SIZE_MB) || 25);
const MAX_FILE_SIZE_BYTES = MAX_FILE_SIZE_MB * 1024 * 1024;

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, UPLOADS_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '.pdf').toLowerCase() === '.pdf' ? '.pdf' : '.pdf';
    cb(null, `${generateId()}${ext}`);
  },
});

export const uploadMiddleware = multer({
  storage,
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
    files: 10,
  },
  fileFilter: (_req, file, cb) => {
    const isPdfExt = file.originalname.toLowerCase().endsWith('.pdf');
    const isPdfMime = file.mimetype === 'application/pdf' || file.mimetype === 'application/x-pdf' || file.mimetype === 'application/octet-stream';
    if (!isPdfExt && !isPdfMime) {
      cb(new Error('Only PDF files (.pdf) are supported.'));
      return;
    }
    cb(null, true);
  },
});

interface DocumentRow {
  id: string;
  filename: string;
  stored_filename: string;
  file_size: number;
  page_count: number;
  upload_date: string;
  processing_status: string;
  error_message: string | null;
  is_scanned: number;
  suggested_questions: string;
  summary: string | null;
  visual_page_count?: number;
  math_page_count?: number;
}

interface ChatRow {
  id: string;
  title: string;
  selected_document_ids: string;
  created_at: string;
  updated_at: string;
  message_count?: number;
}

interface MessageRow {
  id: string;
  chat_id: string;
  role: 'user' | 'assistant' | 'error';
  content: string;
  sources: string;
  referenced_document_ids: string;
  timestamp: string;
  external_sources?: string;
  agent_trace?: string;
  verification_summary?: string | null;
  attachments?: string;
  visuals?: string;
}

function serializeDocument(row: DocumentRow) {
  let suggestedQuestions: string[] = [];
  try {
    suggestedQuestions = JSON.parse(row.suggested_questions || '[]');
  } catch {
    suggestedQuestions = [];
  }
  return {
    id: row.id,
    filename: row.filename,
    fileSize: row.file_size,
    pageCount: row.page_count,
    uploadDate: row.upload_date,
    processingStatus: row.processing_status,
    errorMessage: row.error_message,
    isScanned: Boolean(row.is_scanned),
    suggestedQuestions,
    visualPageCount: row.visual_page_count ?? 0,
    mathPageCount: row.math_page_count ?? 0,
  };
}

function serializeChat(row: ChatRow) {
  let selectedDocumentIds: string[] = [];
  try {
    selectedDocumentIds = JSON.parse(row.selected_document_ids || '[]');
  } catch {
    selectedDocumentIds = [];
  }
  return {
    id: row.id,
    title: row.title,
    selectedDocumentIds,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    messageCount: row.message_count ?? 0,
  };
}

function serializeMessage(row: MessageRow) {
  let sources: SourceCitation[] = [];
  let referencedDocumentIds: string[] = [];
  let externalSources: ExternalSource[] = [];
  let agentTrace: AgentStatusItem[] = [];
  let verification: VerificationSummary | undefined;
  let attachments: ChatAttachmentMeta[] = [];
  let visuals: VisualArtifact[] = [];

  try {
    sources = JSON.parse(row.sources || '[]');
  } catch {
    sources = [];
  }
  try {
    referencedDocumentIds = JSON.parse(row.referenced_document_ids || '[]');
  } catch {
    referencedDocumentIds = [];
  }
  try {
    externalSources = JSON.parse(row.external_sources || '[]');
  } catch {
    externalSources = [];
  }
  try {
    agentTrace = JSON.parse(row.agent_trace || '[]');
  } catch {
    agentTrace = [];
  }
  if (row.verification_summary) {
    try {
      verification = JSON.parse(row.verification_summary) as VerificationSummary;
    } catch {
      verification = undefined;
    }
  }
  try {
    attachments = JSON.parse(row.attachments || '[]');
  } catch {
    attachments = [];
  }
  try {
    visuals = JSON.parse(row.visuals || '[]');
  } catch {
    visuals = [];
  }

  return {
    id: row.id,
    chatId: row.chat_id,
    role: row.role,
    content: row.content,
    sources,
    referencedDocumentIds,
    timestamp: row.timestamp,
    externalSources,
    agentTrace,
    verification,
    attachments,
    visuals,
  };
}

function safeResolveUploadPath(storedFilename: string): string | null {
  const safeBase = path.basename(storedFilename);
  const resolved = path.resolve(UPLOADS_DIR, safeBase);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

const IMAGE_MIME_ALLOWLIST: Record<string, 'png' | 'jpg' | 'webp'> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
};

function matchesImageMagicBytes(buf: Buffer, ext: 'png' | 'jpg' | 'webp'): boolean {
  if (buf.length < 12) return false;
  if (ext === 'png') {
    return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  }
  if (ext === 'jpg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (ext === 'webp') {
    return (
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

function parseAndSaveChatImages(rawImages: unknown): {
  inputs: ChatImageInput[];
  meta: ChatAttachmentMeta[];
} {
  if (!Array.isArray(rawImages) || rawImages.length === 0) {
    return { inputs: [], meta: [] };
  }

  const MAX_IMAGES = 4;
  const MAX_IMAGE_BYTES = 6 * 1024 * 1024;
  const inputs: ChatImageInput[] = [];
  const meta: ChatAttachmentMeta[] = [];

  for (const item of rawImages.slice(0, MAX_IMAGES)) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const rawName = typeof record.name === 'string' && record.name.trim() ? record.name.trim() : 'image';
    const rawMime = typeof record.mimeType === 'string' ? record.mimeType.trim().toLowerCase() : '';
    const rawData = typeof record.data === 'string' ? record.data.trim() : '';
    if (!rawData) continue;

    let detectedMime = rawMime;
    let base64Payload = rawData;
    const dataUriMatch = rawData.match(/^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i);
    if (dataUriMatch) {
      detectedMime = dataUriMatch[1].toLowerCase();
      base64Payload = dataUriMatch[2];
    }

    const ext = IMAGE_MIME_ALLOWLIST[detectedMime];
    if (!ext) {
      throw new GeminiServiceError(
        'Only PNG, JPEG, and WEBP image attachments are supported.',
        400,
        'UNSUPPORTED_IMAGE'
      );
    }

    const buffer = Buffer.from(base64Payload, 'base64');
    if (buffer.length === 0 || buffer.length > MAX_IMAGE_BYTES) {
      throw new GeminiServiceError(
        'Each attached image must be non-empty and under 6 MB.',
        400,
        'IMAGE_TOO_LARGE'
      );
    }

    if (!matchesImageMagicBytes(buffer, ext)) {
      throw new GeminiServiceError(
        `Attached image "${rawName}" does not match a valid ${ext.toUpperCase()} file.`,
        400,
        'INVALID_IMAGE'
      );
    }

    const safeName = sanitizeFilename(rawName).slice(0, 80) || `image.${ext}`;
    const storedName = `img_${generateId()}.${ext}`;
    const targetPath = safeResolveUploadPath(storedName);
    if (!targetPath) continue;

    fs.writeFileSync(targetPath, buffer);
    const url = `/api/attachments/${storedName}`;
    const canonicalMime = ext === 'jpg' ? 'image/jpeg' : `image/${ext}`;

    inputs.push({ name: safeName, mimeType: canonicalMime, buffer, url });
    meta.push({ name: safeName, mimeType: canonicalMime, url });
  }

  return { inputs, meta };
}

function cleanupAttachmentsFromRows(rows: Array<{ attachments?: string }>) {
  for (const row of rows) {
    if (!row.attachments) continue;
    try {
      const items = JSON.parse(row.attachments) as ChatAttachmentMeta[];
      for (const item of items) {
        const match = typeof item.url === 'string' ? item.url.match(/^\/api\/attachments\/((?:img|gen)_[0-9a-f-]+\.(?:png|jpg|webp))$/i) : null;
        if (!match) continue;
        const resolved = safeResolveUploadPath(match[1]);
        if (resolved && fs.existsSync(resolved)) {
          fs.unlinkSync(resolved);
        }
      }
    } catch {
      // Ignore malformed attachment JSON
    }
  }
}

function sendApiError(res: Response, err: unknown, fallbackStatus = 500) {
  if (err instanceof GeminiServiceError) {
    res.status(err.statusCode).json({ error: err.message, code: err.code });
    return;
  }
  const message = err instanceof Error ? err.message : 'An unexpected server error occurred.';
  res.status(fallbackStatus).json({ error: message, code: 'SERVER_ERROR' });
}

function getEvenlySpacedDocumentExcerpts(documentIds: string[], maxTotalChunks = 24) {
  const placeholders = documentIds.map(() => '?').join(',');
  const docs = db
    .prepare(
      `SELECT id, filename, page_count FROM documents WHERE id IN (${placeholders}) AND processing_status = 'ready'`
    )
    .all(...documentIds) as Array<{ id: string; filename: string; page_count: number }>;

  if (docs.length === 0) return [];

  const perDocLimit = Math.max(4, Math.floor(maxTotalChunks / docs.length));

  return docs.map((doc) => {
    const allChunks = db
      .prepare(
        'SELECT page_number, content FROM document_chunks WHERE document_id = ? ORDER BY chunk_index ASC'
      )
      .all(doc.id) as Array<{ page_number: number; content: string }>;

    if (allChunks.length <= perDocLimit) {
      return {
        id: doc.id,
        filename: doc.filename,
        pageCount: doc.page_count,
        excerpts: allChunks.map((c) => ({ pageNumber: c.page_number, content: c.content })),
      };
    }

    const sampled: Array<{ pageNumber: number; content: string }> = [];
    const step = (allChunks.length - 1) / (perDocLimit - 1);
    for (let i = 0; i < perDocLimit; i++) {
      const idx = Math.min(allChunks.length - 1, Math.round(i * step));
      sampled.push({
        pageNumber: allChunks[idx].page_number,
        content: allChunks[idx].content,
      });
    }

    return {
      id: doc.id,
      filename: doc.filename,
      pageCount: doc.page_count,
      excerpts: sampled,
    };
  });
}

export const apiRouter = express.Router();

apiRouter.get('/health', (_req: Request, res: Response) => {
  try {
    db.prepare('SELECT 1').get();
    const tavilyKey = process.env.TAVILY_API_KEY?.trim();
    const geminiOk = isGeminiConfigured();
    res.json({
      status: 'ok',
      database: 'connected',
      geminiConfigured: geminiOk,
      searchConfigured: geminiOk || Boolean(tavilyKey && tavilyKey !== 'MY_TAVILY_API_KEY'),
      agentsCount: 10,
      maxFileSizeMb: MAX_FILE_SIZE_MB,
    });
  } catch (err) {
    sendApiError(res, err, 500);
  }
});

apiRouter.get('/attachments/:filename', (req: Request, res: Response) => {
  const filename = String(req.params.filename || '');
  const match = filename.match(/^(?:img|gen)_[0-9a-f-]+\.(png|jpg|webp)$/i);
  if (!match) {
    res.status(400).json({ error: 'Invalid attachment name.' });
    return;
  }
  const filePath = safeResolveUploadPath(filename);
  if (!filePath || !fs.existsSync(filePath)) {
    res.status(404).json({ error: 'Attachment not found.' });
    return;
  }
  const ext = match[1].toLowerCase();
  res.setHeader('Content-Type', ext === 'jpg' ? 'image/jpeg' : `image/${ext}`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.sendFile(filePath);
});

apiRouter.post('/images/generate', async (req: Request, res: Response) => {
  try {
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
    const messageId = typeof req.body?.messageId === 'string' ? req.body.messageId.trim() : '';
    const documentIds = Array.isArray(req.body?.documentIds)
      ? req.body.documentIds.filter((id: unknown): id is string => typeof id === 'string')
      : [];

    if (!prompt) {
      res.status(400).json({ error: 'Please provide an image generation prompt.', code: 'EMPTY_PROMPT' });
      return;
    }

    let pdfFinding;
    if (documentIds.length > 0) {
      pdfFinding = await runPdfUnderstandingAgent({
        question: prompt,
        documentIds,
        history: [],
        isOverviewRequest: true,
      });
    }

    const result = await runImageGenerationAgent({
      question: prompt,
      uploadsDir: UPLOADS_DIR,
      visualType: 'image',
      pdfFinding,
      allowAlternativeVisual: !messageId,
    });

    if (!result.generated) {
      const httpStatus = result.statusCode || (result.requiresPaidKey ? 429 : 502);
      res.status(httpStatus).json({
        error: result.errorMessage || 'Image generation failed.',
        requiresPaidKey: Boolean(result.requiresPaidKey),
        statusCode: httpStatus,
        code: result.errorCode || (result.requiresPaidKey ? 'QUOTA_EXCEEDED' : 'IMAGE_GEN_FAILED'),
        retryAfterSeconds: result.retryAfterSeconds,
        hasAlternativeVisual: Boolean(result.hasAlternativeVisual),
        alternativeFormat: result.alternativeFormat,
        visuals: result.visuals,
      });
      return;
    }

    // If retrying inside an existing assistant chat message, persist the recovered image in SQLite
    if (messageId && result.visuals.length > 0) {
      const row = db
        .prepare('SELECT id, visuals, attachments FROM messages WHERE id = ? AND role = ?')
        .get(messageId, 'assistant') as { id: string; visuals?: string; attachments?: string } | undefined;

      if (row) {
        let existingVisuals: VisualArtifact[] = [];
        let existingAttachments: ChatAttachmentMeta[] = [];
        try {
          existingVisuals = JSON.parse(row.visuals || '[]');
        } catch {
          existingVisuals = [];
        }
        try {
          existingAttachments = JSON.parse(row.attachments || '[]');
        } catch {
          existingAttachments = [];
        }

        const updatedVisuals: VisualArtifact[] = [
          ...existingVisuals.filter((v) => v.kind !== 'image_error'),
          ...result.visuals,
        ];
        const newAttachments: ChatAttachmentMeta[] = result.images.map((img) => ({
          name: `Generated: ${img.prompt.slice(0, 60)}`,
          mimeType: img.mimeType,
          url: img.url,
        }));
        const updatedAttachments = [...existingAttachments, ...newAttachments];

        db.prepare('UPDATE messages SET visuals = ?, attachments = ?, content = ? WHERE id = ?').run(
          JSON.stringify(updatedVisuals),
          JSON.stringify(updatedAttachments),
          result.explanationHint || `Generated image for "${prompt}".`,
          messageId
        );
      }
    }

    res.json({
      images: result.images,
      visuals: result.visuals,
      summaryNote: result.summaryNote,
      explanationHint: result.explanationHint,
    });
  } catch (err) {
    sendApiError(res, err);
  }
});

apiRouter.post('/visuals/generate', async (req: Request, res: Response) => {
  try {
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
    const requestedType = req.body?.visualType;
    const visualType: VisualIntentKind =
      requestedType === 'graph' ||
      requestedType === 'technical_diagram' ||
      requestedType === 'visual_explanation' ||
      requestedType === 'image'
        ? requestedType
        : detectVisualGenerationIntent(prompt, false) || 'technical_diagram';
    const documentIds = Array.isArray(req.body?.documentIds)
      ? req.body.documentIds.filter((id: unknown): id is string => typeof id === 'string')
      : [];

    if (!prompt) {
      res.status(400).json({ error: 'Please provide a visual generation prompt.', code: 'EMPTY_PROMPT' });
      return;
    }

    let pdfFinding;
    if (documentIds.length > 0) {
      pdfFinding = await runPdfUnderstandingAgent({
        question: prompt,
        documentIds,
        history: [],
        isOverviewRequest: true,
      });
    }

    const result = await runImageGenerationAgent({
      question: prompt,
      uploadsDir: UPLOADS_DIR,
      visualType,
      pdfFinding,
    });

    if (!result.generated) {
      const httpStatus = result.statusCode || (result.requiresPaidKey ? 429 : 502);
      res.status(httpStatus).json({
        error: result.errorMessage || 'Visual generation failed.',
        requiresPaidKey: Boolean(result.requiresPaidKey),
        statusCode: httpStatus,
        code: result.errorCode || (result.requiresPaidKey ? 'QUOTA_EXCEEDED' : 'VISUAL_GEN_FAILED'),
        retryAfterSeconds: result.retryAfterSeconds,
        visuals: result.visuals,
      });
      return;
    }

    res.json({
      visuals: result.visuals,
      images: result.images,
      summaryNote: result.summaryNote,
      explanationHint: result.explanationHint,
    });
  } catch (err) {
    sendApiError(res, err);
  }
});

apiRouter.post('/upload', uploadMiddleware.array('files', 10), async (req: Request, res: Response) => {
  const files = (req.files as Express.Multer.File[]) || [];
  if (files.length === 0) {
    res.status(400).json({ error: 'Please select at least one PDF file to upload.', code: 'NO_FILES' });
    return;
  }

  const uploadedDocs: ReturnType<typeof serializeDocument>[] = [];
  const errors: Array<{ filename: string; error: string; code?: string }> = [];

  const insertDoc = db.prepare(`
    INSERT INTO documents (
      id, filename, stored_filename, file_size, page_count,
      upload_date, processing_status, error_message, is_scanned, suggested_questions,
      visual_page_count, math_page_count
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertPageMeta = db.prepare(`
    INSERT OR REPLACE INTO document_pages (
      document_id, page_number, has_images, image_count, has_vector_graphics, has_math
    ) VALUES (?, ?, ?, ?, ?, ?)
  `);

  const insertChunk = db.prepare(`
    INSERT INTO document_chunks (id, document_id, page_number, chunk_index, content, embedding)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  const saveDocumentWithChunks = db.transaction(
    (
      docParams: [string, string, string, number, number, string, string, string | null, number, string, number, number],
      chunks: Array<{ pageNumber: number; chunkIndex: number; content: string; embedding: number[] }>,
      pageMeta: PageMetadata[]
    ) => {
      insertDoc.run(...docParams);
      for (const meta of pageMeta) {
        insertPageMeta.run(
          docParams[0],
          meta.pageNumber,
          meta.hasImages ? 1 : 0,
          meta.imageCount,
          meta.hasVectorGraphics ? 1 : 0,
          meta.hasMath ? 1 : 0
        );
      }
      for (const chunk of chunks) {
        insertChunk.run(
          generateId(),
          docParams[0],
          chunk.pageNumber,
          chunk.chunkIndex,
          chunk.content,
          JSON.stringify(chunk.embedding)
        );
      }
    }
  );

  for (const file of files) {
    const cleanName = sanitizeFilename(file.originalname);
    const docId = generateId();
    const now = new Date().toISOString();

    try {
      const processed = await processPdfFile(file.path, cleanName);
      const suggestedJson = JSON.stringify(processed.suggestedQuestions);
      const visualPageCount = processed.pageMetadata.filter((p) => p.hasImages || p.hasVectorGraphics).length;
      const mathPageCount = processed.pageMetadata.filter((p) => p.hasMath).length;

      saveDocumentWithChunks(
        [
          docId,
          cleanName,
          file.filename,
          file.size,
          processed.pageCount,
          now,
          'ready',
          null,
          processed.isScanned ? 1 : 0,
          suggestedJson,
          visualPageCount,
          mathPageCount,
        ],
        processed.chunks,
        processed.pageMetadata
      );

      const savedRow = db.prepare('SELECT * FROM documents WHERE id = ?').get(docId) as DocumentRow;
      uploadedDocs.push(serializeDocument(savedRow));
    } catch (err) {
      // Remove orphaned disk file if processing failed
      if (fs.existsSync(file.path)) {
        fs.unlinkSync(file.path);
      }
      const message = err instanceof Error ? err.message : 'Failed to process PDF file.';
      const code = err instanceof GeminiServiceError ? err.code : 'PROCESSING_FAILED';
      errors.push({ filename: cleanName, error: message, code });
    }
  }

  if (uploadedDocs.length === 0 && errors.length > 0) {
    const first = errors[0];
    const status =
      first.code === 'GEMINI_KEY_MISSING'
        ? 503
        : first.code === 'API_KEY_INVALID'
        ? 401
        : first.code === 'RESOURCE_EXHAUSTED'
        ? 429
        : 400;
    res.status(status).json({
      error: first.error,
      code: first.code,
      errors,
    });
    return;
  }

  res.status(201).json({
    documents: uploadedDocs,
    errors,
  });
});

apiRouter.get('/documents', (_req: Request, res: Response) => {
  try {
    const rows = db.prepare('SELECT * FROM documents ORDER BY upload_date DESC').all() as DocumentRow[];
    res.json({ documents: rows.map(serializeDocument) });
  } catch (err) {
    sendApiError(res, err);
  }
});

apiRouter.post('/chat/stream', async (req: Request, res: Response) => {
  try {
    const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
    const documentIds = Array.isArray(req.body?.documentIds)
      ? req.body.documentIds.filter((id: unknown): id is string => typeof id === 'string')
      : [];
    const mode: AnswerMode =
      req.body?.mode === 'simple' || req.body?.mode === 'exam' || req.body?.mode === 'key_points'
        ? req.body.mode
        : 'standard';

    const { inputs: imageInputs, meta: imageMeta } = parseAndSaveChatImages(req.body?.images);

    if (!question && imageInputs.length === 0) {
      res.status(400).json({ error: 'Please enter a question or attach an image.', code: 'EMPTY_QUESTION' });
      return;
    }

    const effectiveQuestion = question || 'Analyze the attached image(s) and explain what they show.';

    let validDocIds: string[] = [];
    if (documentIds.length > 0) {
      const placeholders = documentIds.map(() => '?').join(',');
      const readyDocs = db
        .prepare(`SELECT id FROM documents WHERE id IN (${placeholders}) AND processing_status = 'ready'`)
        .all(...documentIds) as Array<{ id: string }>;

      if (readyDocs.length === 0) {
        res.status(400).json({ error: 'None of the selected documents are ready for querying.', code: 'DOCUMENTS_NOT_READY' });
        return;
      }
      validDocIds = readyDocs.map((d) => d.id);
    }

    const requestedChatId = typeof req.body?.chatId === 'string' && req.body.chatId.trim() ? req.body.chatId : null;

    const previousRows = requestedChatId
      ? (db
          .prepare("SELECT role, content FROM messages WHERE chat_id = ? AND role IN ('user', 'assistant') ORDER BY timestamp ASC")
          .all(requestedChatId) as Array<{ role: 'user' | 'assistant'; content: string }>)
      : [];

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('Content-Encoding', 'none');
    res.flushHeaders?.();

    const sendEvent = (event: string, data: unknown) => {
      if (!res.writableEnded) {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      }
    };

    const heartbeat = setInterval(() => {
      if (!res.writableEnded) {
        res.write(': keepalive\n\n');
      }
    }, 8000);

    let result;
    try {
      result = await orchestrateResearchAnswer({
        question: effectiveQuestion,
        documentIds: validDocIds,
        images: imageInputs,
        history: previousRows,
        mode,
        uploadsDir: UPLOADS_DIR,
        onAgentUpdate: (agents) => {
          sendEvent('agent_status', { agents });
        },
      });
    } finally {
      clearInterval(heartbeat);
    }

    // Stream verified answer text cleanly in readable segments
    const chunkStep = 140;
    for (let i = 0; i < result.answer.length; i += chunkStep) {
      sendEvent('delta', { text: result.answer.slice(i, i + chunkStep) });
    }

    const userMsgTime = new Date().toISOString();
    const assistantMsgTime = new Date(Date.now() + 1).toISOString();
    const userMsgId = generateId();
    const assistantMsgId = generateId();

    let finalChatId = '';
    const saveTurn = db.transaction(() => {
      const chat = ensureChatForOperation(requestedChatId, validDocIds, effectiveQuestion);
      finalChatId = chat.id;

      db.prepare(
        'INSERT INTO messages (id, chat_id, role, content, sources, referenced_document_ids, timestamp, external_sources, agent_trace, verification_summary, attachments) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(
        userMsgId,
        chat.id,
        'user',
        effectiveQuestion,
        '[]',
        JSON.stringify(validDocIds),
        userMsgTime,
        '[]',
        '[]',
        null,
        JSON.stringify(imageMeta)
      );

      const assistantAttachments: ChatAttachmentMeta[] = (result.generatedImages || []).map((img, idx) => ({
        name: `Generated Image ${idx + 1}`,
        mimeType: img.mimeType,
        url: img.url,
      }));

      db.prepare(
        'INSERT INTO messages (id, chat_id, role, content, sources, referenced_document_ids, timestamp, external_sources, agent_trace, verification_summary, attachments, visuals) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(
        assistantMsgId,
        chat.id,
        'assistant',
        result.answer,
        JSON.stringify(result.pdfSources),
        JSON.stringify(validDocIds),
        assistantMsgTime,
        JSON.stringify(result.externalSources),
        JSON.stringify(result.agentTrace),
        result.verification ? JSON.stringify(result.verification) : null,
        JSON.stringify(assistantAttachments),
        JSON.stringify(result.visuals || [])
      );

      const nextTitle = chat.title === 'New Chat' ? effectiveQuestion.slice(0, 60) : chat.title;
      db.prepare('UPDATE chats SET title = ?, updated_at = ? WHERE id = ?').run(nextTitle, assistantMsgTime, chat.id);
    });

    saveTurn();

    const updatedChat = db
      .prepare(
        'SELECT c.*, COUNT(m.id) AS message_count FROM chats c LEFT JOIN messages m ON m.chat_id = c.id WHERE c.id = ? GROUP BY c.id'
      )
      .get(finalChatId) as ChatRow;
    const userMessage = db.prepare('SELECT * FROM messages WHERE id = ?').get(userMsgId) as MessageRow;
    const assistantMessage = db.prepare('SELECT * FROM messages WHERE id = ?').get(assistantMsgId) as MessageRow;

    sendEvent('done', {
      chat: serializeChat(updatedChat),
      userMessage: serializeMessage(userMessage),
      assistantMessage: serializeMessage(assistantMessage),
    });
    res.end();
  } catch (err) {
    if (res.headersSent) {
      const message = err instanceof Error ? err.message : 'Streaming failed.';
      res.write(`event: error\ndata: ${JSON.stringify({ error: message })}\n\n`);
      res.end();
      return;
    }
    sendApiError(res, err);
  }
});

apiRouter.get('/documents/:id', (req: Request, res: Response) => {
  try {
    const row = db.prepare('SELECT * FROM documents WHERE id = ?').get(req.params.id) as DocumentRow | undefined;
    if (!row) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    const countRow = db
      .prepare('SELECT COUNT(*) as chunkCount FROM document_chunks WHERE document_id = ?')
      .get(row.id) as { chunkCount: number };

    res.json({
      document: {
        ...serializeDocument(row),
        chunkCount: countRow.chunkCount,
      },
    });
  } catch (err) {
    sendApiError(res, err);
  }
});

apiRouter.get('/documents/:id/file', (req: Request, res: Response) => {
  try {
    const row = db.prepare('SELECT * FROM documents WHERE id = ?').get(req.params.id) as DocumentRow | undefined;
    if (!row) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    const filePath = safeResolveUploadPath(row.stored_filename);
    if (!filePath || !fs.existsSync(filePath)) {
      res.status(404).json({ error: 'PDF file is missing from storage.' });
      return;
    }

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${row.filename.replace(/"/g, '')}"`);
    res.sendFile(filePath);
  } catch (err) {
    sendApiError(res, err);
  }
});

apiRouter.delete('/documents/:id', (req: Request, res: Response) => {
  try {
    const row = db.prepare('SELECT * FROM documents WHERE id = ?').get(req.params.id) as DocumentRow | undefined;
    if (!row) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }

    const filePath = safeResolveUploadPath(row.stored_filename);
    db.prepare('DELETE FROM documents WHERE id = ?').run(row.id);
    invalidateDocumentCache(row.id);

    if (filePath && fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }

    // Remove deleted document ID from any chat's selected_document_ids
    const chats = db.prepare('SELECT id, selected_document_ids FROM chats').all() as Array<{
      id: string;
      selected_document_ids: string;
    }>;
    const updateChatDocs = db.prepare('UPDATE chats SET selected_document_ids = ? WHERE id = ?');
    for (const chat of chats) {
      try {
        const ids = JSON.parse(chat.selected_document_ids || '[]') as string[];
        if (ids.includes(row.id)) {
          updateChatDocs.run(JSON.stringify(ids.filter((id) => id !== row.id)), chat.id);
        }
      } catch {
        // Ignore malformed JSON
      }
    }

    res.json({ deleted: true, id: row.id });
  } catch (err) {
    sendApiError(res, err);
  }
});

apiRouter.get('/chats', (_req: Request, res: Response) => {
  try {
    const rows = db
      .prepare(
        `
        SELECT c.*, COUNT(m.id) AS message_count
        FROM chats c
        LEFT JOIN messages m ON m.chat_id = c.id
        GROUP BY c.id
        ORDER BY c.updated_at DESC
      `
      )
      .all() as ChatRow[];
    res.json({ chats: rows.map(serializeChat) });
  } catch (err) {
    sendApiError(res, err);
  }
});

apiRouter.post('/chats', (req: Request, res: Response) => {
  try {
    const title = typeof req.body?.title === 'string' && req.body.title.trim() ? req.body.title.trim().slice(0, 100) : 'New Chat';
    const selectedDocumentIds = Array.isArray(req.body?.selectedDocumentIds)
      ? req.body.selectedDocumentIds.filter((id: unknown): id is string => typeof id === 'string')
      : [];

    const id = generateId();
    const now = new Date().toISOString();

    db.prepare(
      'INSERT INTO chats (id, title, selected_document_ids, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
    ).run(id, title, JSON.stringify(selectedDocumentIds), now, now);

    const row = db.prepare('SELECT * FROM chats WHERE id = ?').get(id) as ChatRow;
    res.status(201).json({ chat: serializeChat({ ...row, message_count: 0 }) });
  } catch (err) {
    sendApiError(res, err);
  }
});

apiRouter.get('/chats/:id', (req: Request, res: Response) => {
  try {
    const chat = db.prepare('SELECT * FROM chats WHERE id = ?').get(req.params.id) as ChatRow | undefined;
    if (!chat) {
      res.status(404).json({ error: 'Chat not found.' });
      return;
    }

    const messages = db
      .prepare('SELECT * FROM messages WHERE chat_id = ? ORDER BY timestamp ASC')
      .all(chat.id) as MessageRow[];

    res.json({
      chat: serializeChat({ ...chat, message_count: messages.length }),
      messages: messages.map(serializeMessage),
    });
  } catch (err) {
    sendApiError(res, err);
  }
});

apiRouter.put('/chats/:id', (req: Request, res: Response) => {
  try {
    const existing = db.prepare('SELECT * FROM chats WHERE id = ?').get(req.params.id) as ChatRow | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Chat not found.' });
      return;
    }

    const title =
      typeof req.body?.title === 'string' && req.body.title.trim()
        ? req.body.title.trim().slice(0, 120)
        : existing.title;
    const selectedDocumentIds = Array.isArray(req.body?.selectedDocumentIds)
      ? JSON.stringify(req.body.selectedDocumentIds.filter((id: unknown): id is string => typeof id === 'string'))
      : existing.selected_document_ids;
    const now = new Date().toISOString();

    db.prepare('UPDATE chats SET title = ?, selected_document_ids = ?, updated_at = ? WHERE id = ?').run(
      title,
      selectedDocumentIds,
      now,
      existing.id
    );

    const updated = db.prepare('SELECT * FROM chats WHERE id = ?').get(existing.id) as ChatRow;
    res.json({ chat: serializeChat(updated) });
  } catch (err) {
    sendApiError(res, err);
  }
});

apiRouter.delete('/chats/:id/messages', (req: Request, res: Response) => {
  try {
    const existing = db.prepare('SELECT id FROM chats WHERE id = ?').get(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Chat not found.' });
      return;
    }
    const rows = db.prepare('SELECT attachments FROM messages WHERE chat_id = ?').all(req.params.id) as Array<{
      attachments?: string;
    }>;
    cleanupAttachmentsFromRows(rows);
    db.prepare('DELETE FROM messages WHERE chat_id = ?').run(req.params.id);
    db.prepare('UPDATE chats SET updated_at = ? WHERE id = ?').run(new Date().toISOString(), req.params.id);
    res.json({ cleared: true });
  } catch (err) {
    sendApiError(res, err);
  }
});

apiRouter.delete('/chats/:id', (req: Request, res: Response) => {
  try {
    const rows = db.prepare('SELECT attachments FROM messages WHERE chat_id = ?').all(req.params.id) as Array<{
      attachments?: string;
    }>;
    const info = db.prepare('DELETE FROM chats WHERE id = ?').run(req.params.id);
    if (info.changes === 0) {
      res.status(404).json({ error: 'Chat not found.' });
      return;
    }
    cleanupAttachmentsFromRows(rows);
    res.json({ deleted: true });
  } catch (err) {
    sendApiError(res, err);
  }
});

apiRouter.delete('/chats', (_req: Request, res: Response) => {
  try {
    const rows = db.prepare('SELECT attachments FROM messages').all() as Array<{ attachments?: string }>;
    db.prepare('DELETE FROM chats').run();
    cleanupAttachmentsFromRows(rows);
    res.json({ clearedAll: true });
  } catch (err) {
    sendApiError(res, err);
  }
});

function ensureChatForOperation(chatId: unknown, documentIds: string[], defaultTitle: string): ChatRow {
  const now = new Date().toISOString();
  if (typeof chatId === 'string' && chatId.trim()) {
    const existing = db.prepare('SELECT * FROM chats WHERE id = ?').get(chatId) as ChatRow | undefined;
    if (existing) {
      db.prepare('UPDATE chats SET selected_document_ids = ?, updated_at = ? WHERE id = ?').run(
        JSON.stringify(documentIds),
        now,
        existing.id
      );
      return db.prepare('SELECT * FROM chats WHERE id = ?').get(existing.id) as ChatRow;
    }
  }

  const newId = generateId();
  const cleanTitle = defaultTitle.trim().slice(0, 60) || 'New Chat';
  db.prepare(
    'INSERT INTO chats (id, title, selected_document_ids, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
  ).run(newId, cleanTitle, JSON.stringify(documentIds), now, now);
  return db.prepare('SELECT * FROM chats WHERE id = ?').get(newId) as ChatRow;
}

apiRouter.post('/chat', async (req: Request, res: Response) => {
  try {
    const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
    const documentIds = Array.isArray(req.body?.documentIds)
      ? req.body.documentIds.filter((id: unknown): id is string => typeof id === 'string')
      : [];
    const mode: AnswerMode =
      req.body?.mode === 'simple' || req.body?.mode === 'exam' || req.body?.mode === 'key_points'
        ? req.body.mode
        : 'standard';

    const { inputs: imageInputs, meta: imageMeta } = parseAndSaveChatImages(req.body?.images);

    if (!question && imageInputs.length === 0) {
      res.status(400).json({ error: 'Please enter a question or attach an image.', code: 'EMPTY_QUESTION' });
      return;
    }

    const effectiveQuestion = question || 'Analyze the attached image(s) and explain what they show.';

    let validDocIds: string[] = [];
    if (documentIds.length > 0) {
      const placeholders = documentIds.map(() => '?').join(',');
      const readyDocs = db
        .prepare(`SELECT id FROM documents WHERE id IN (${placeholders}) AND processing_status = 'ready'`)
        .all(...documentIds) as Array<{ id: string }>;

      if (readyDocs.length === 0) {
        res.status(400).json({ error: 'None of the selected documents are ready for querying.', code: 'DOCUMENTS_NOT_READY' });
        return;
      }
      validDocIds = readyDocs.map((d) => d.id);
    }

    const requestedChatId = typeof req.body?.chatId === 'string' && req.body.chatId.trim() ? req.body.chatId : null;

    const previousRows = requestedChatId
      ? (db
          .prepare("SELECT role, content FROM messages WHERE chat_id = ? AND role IN ('user', 'assistant') ORDER BY timestamp ASC")
          .all(requestedChatId) as Array<{ role: 'user' | 'assistant'; content: string }>)
      : [];

    const result = await orchestrateResearchAnswer({
      question: effectiveQuestion,
      documentIds: validDocIds,
      images: imageInputs,
      history: previousRows,
      mode,
      uploadsDir: UPLOADS_DIR,
    });

    const userMsgTime = new Date().toISOString();
    const assistantMsgTime = new Date(Date.now() + 1).toISOString();
    const userMsgId = generateId();
    const assistantMsgId = generateId();

    let finalChatId = '';
    const saveTurn = db.transaction(() => {
      const chat = ensureChatForOperation(requestedChatId, validDocIds, effectiveQuestion);
      finalChatId = chat.id;

      db.prepare(
        'INSERT INTO messages (id, chat_id, role, content, sources, referenced_document_ids, timestamp, external_sources, agent_trace, verification_summary, attachments) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(
        userMsgId,
        chat.id,
        'user',
        effectiveQuestion,
        '[]',
        JSON.stringify(validDocIds),
        userMsgTime,
        '[]',
        '[]',
        null,
        JSON.stringify(imageMeta)
      );

      const assistantAttachments: ChatAttachmentMeta[] = (result.generatedImages || []).map((img, idx) => ({
        name: `Generated Image ${idx + 1}`,
        mimeType: img.mimeType,
        url: img.url,
      }));

      db.prepare(
        'INSERT INTO messages (id, chat_id, role, content, sources, referenced_document_ids, timestamp, external_sources, agent_trace, verification_summary, attachments, visuals) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(
        assistantMsgId,
        chat.id,
        'assistant',
        result.answer,
        JSON.stringify(result.pdfSources),
        JSON.stringify(validDocIds),
        assistantMsgTime,
        JSON.stringify(result.externalSources),
        JSON.stringify(result.agentTrace),
        result.verification ? JSON.stringify(result.verification) : null,
        JSON.stringify(assistantAttachments),
        JSON.stringify(result.visuals || [])
      );

      const nextTitle = chat.title === 'New Chat' ? effectiveQuestion.slice(0, 60) : chat.title;
      db.prepare('UPDATE chats SET title = ?, updated_at = ? WHERE id = ?').run(nextTitle, assistantMsgTime, chat.id);
    });

    saveTurn();

    const updatedChat = db.prepare('SELECT * FROM chats WHERE id = ?').get(finalChatId) as ChatRow;
    const userMessage = db.prepare('SELECT * FROM messages WHERE id = ?').get(userMsgId) as MessageRow;
    const assistantMessage = db.prepare('SELECT * FROM messages WHERE id = ?').get(assistantMsgId) as MessageRow;

    res.json({
      chat: serializeChat(updatedChat),
      userMessage: serializeMessage(userMessage),
      assistantMessage: serializeMessage(assistantMessage),
    });
  } catch (err) {
    sendApiError(res, err);
  }
});

apiRouter.post('/chat/regenerate', async (req: Request, res: Response) => {
  try {
    const chatId = typeof req.body?.chatId === 'string' ? req.body.chatId : '';
    const mode: AnswerMode =
      req.body?.mode === 'simple' || req.body?.mode === 'exam' || req.body?.mode === 'key_points'
        ? req.body.mode
        : 'standard';

    if (!chatId) {
      res.status(400).json({ error: 'Chat ID is required to regenerate an answer.' });
      return;
    }

    const chat = db.prepare('SELECT * FROM chats WHERE id = ?').get(chatId) as ChatRow | undefined;
    if (!chat) {
      res.status(404).json({ error: 'Chat not found.' });
      return;
    }

    const messages = db
      .prepare('SELECT * FROM messages WHERE chat_id = ? ORDER BY timestamp ASC')
      .all(chat.id) as MessageRow[];

    const lastUserIdx = [...messages].reverse().findIndex((m) => m.role === 'user');
    if (lastUserIdx === -1) {
      res.status(400).json({ error: 'No previous user question found to regenerate.' });
      return;
    }
    const actualUserIdx = messages.length - 1 - lastUserIdx;
    const lastUserMessage = messages[actualUserIdx];

    let documentIds: string[] = Array.isArray(req.body?.documentIds)
      ? req.body.documentIds.filter((id: unknown): id is string => typeof id === 'string')
      : [];

    if (documentIds.length === 0) {
      try {
        documentIds = JSON.parse(lastUserMessage.referenced_document_ids || '[]');
      } catch {
        documentIds = [];
      }
    }

    const priorHistory = messages
      .slice(0, actualUserIdx)
      .filter((m): m is MessageRow & { role: 'user' | 'assistant' } => m.role === 'user' || m.role === 'assistant')
      .map((m) => ({ role: m.role, content: m.content }));

    const priorImages: ChatImageInput[] = [];
    if (lastUserMessage.attachments) {
      try {
        const storedAtts = JSON.parse(lastUserMessage.attachments) as ChatAttachmentMeta[];
        for (const att of storedAtts) {
          const match = att.url?.match(/^\/api\/attachments\/(img_[0-9a-f-]+\.(?:png|jpg|webp))$/i);
          if (!match) continue;
          const filePath = safeResolveUploadPath(match[1]);
          if (filePath && fs.existsSync(filePath)) {
            priorImages.push({
              name: att.name,
              mimeType: att.mimeType,
              buffer: fs.readFileSync(filePath),
              url: att.url,
            });
          }
        }
      } catch {
        // Ignore malformed attachment JSON
      }
    }

    const result = await orchestrateResearchAnswer({
      question: lastUserMessage.content,
      documentIds,
      images: priorImages,
      history: priorHistory,
      mode,
      uploadsDir: UPLOADS_DIR,
    });

    const newAssistantId = generateId();
    const now = new Date().toISOString();

    const replaceAssistant = db.transaction(() => {
      const trailingIds = messages.slice(actualUserIdx + 1).map((m) => m.id);
      if (trailingIds.length > 0) {
        const ph = trailingIds.map(() => '?').join(',');
        db.prepare(`DELETE FROM messages WHERE id IN (${ph})`).run(...trailingIds);
      }

      const assistantAttachments: ChatAttachmentMeta[] = (result.generatedImages || []).map((img, idx) => ({
        name: `Generated Image ${idx + 1}`,
        mimeType: img.mimeType,
        url: img.url,
      }));

      db.prepare(
        'INSERT INTO messages (id, chat_id, role, content, sources, referenced_document_ids, timestamp, external_sources, agent_trace, verification_summary, attachments, visuals) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(
        newAssistantId,
        chat.id,
        'assistant',
        result.answer,
        JSON.stringify(result.pdfSources),
        JSON.stringify(documentIds),
        now,
        JSON.stringify(result.externalSources),
        JSON.stringify(result.agentTrace),
        result.verification ? JSON.stringify(result.verification) : null,
        JSON.stringify(assistantAttachments),
        JSON.stringify(result.visuals || [])
      );

      db.prepare('UPDATE chats SET updated_at = ? WHERE id = ?').run(now, chat.id);
    });

    replaceAssistant();

    const assistantMessage = db.prepare('SELECT * FROM messages WHERE id = ?').get(newAssistantId) as MessageRow;
    res.json({ assistantMessage: serializeMessage(assistantMessage) });
  } catch (err) {
    sendApiError(res, err);
  }
});

apiRouter.post('/summarize', async (req: Request, res: Response) => {
  try {
    const documentIds = Array.isArray(req.body?.documentIds)
      ? req.body.documentIds.filter((id: unknown): id is string => typeof id === 'string')
      : [];
    const detailLevel = req.body?.detailLevel === 'concise' ? 'concise' : 'detailed';

    if (documentIds.length === 0) {
      res.status(400).json({ error: 'Please select at least one PDF document to summarize.' });
      return;
    }

    const docs = getEvenlySpacedDocumentExcerpts(documentIds, 24);
    if (docs.length === 0) {
      res.status(400).json({ error: 'Selected documents have no processed content.' });
      return;
    }

    const summary = await summarizePdfContent({ documents: docs, detailLevel });

    const sources: SourceCitation[] = docs.map((d) => ({
      documentId: d.id,
      filename: d.filename,
      pageNumber: d.excerpts[0]?.pageNumber ?? 1,
      passage: `Summary synthesized across ${d.pageCount} page(s) of ${d.filename}.`,
      score: 1,
    }));

    const docNames = docs.map((d) => d.filename).join(', ');
    const userPrompt = `Summarize ${docs.length === 1 ? docNames : `selected documents (${docNames})`}`;

    const userMsgTime = new Date().toISOString();
    const assistantMsgTime = new Date(Date.now() + 1).toISOString();
    const userMsgId = generateId();
    const assistantMsgId = generateId();

    let finalChatId = '';
    const saveSummary = db.transaction(() => {
      const chat = ensureChatForOperation(req.body?.chatId, documentIds, `Summary: ${docs[0].filename}`);
      finalChatId = chat.id;

      db.prepare(
        'INSERT INTO messages (id, chat_id, role, content, sources, referenced_document_ids, timestamp) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(userMsgId, chat.id, 'user', userPrompt, '[]', JSON.stringify(documentIds), userMsgTime);

      db.prepare(
        'INSERT INTO messages (id, chat_id, role, content, sources, referenced_document_ids, timestamp) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(
        assistantMsgId,
        chat.id,
        'assistant',
        summary,
        JSON.stringify(sources),
        JSON.stringify(documentIds),
        assistantMsgTime
      );

      const nextTitle = chat.title === 'New Chat' ? `Summary: ${docs[0].filename}`.slice(0, 60) : chat.title;
      db.prepare('UPDATE chats SET title = ?, updated_at = ? WHERE id = ?').run(nextTitle, assistantMsgTime, chat.id);
    });

    saveSummary();

    const updatedChat = db.prepare('SELECT * FROM chats WHERE id = ?').get(finalChatId) as ChatRow;
    const userMessage = db.prepare('SELECT * FROM messages WHERE id = ?').get(userMsgId) as MessageRow;
    const assistantMessage = db.prepare('SELECT * FROM messages WHERE id = ?').get(assistantMsgId) as MessageRow;

    res.json({
      chat: serializeChat(updatedChat),
      userMessage: serializeMessage(userMessage),
      assistantMessage: serializeMessage(assistantMessage),
      summary,
    });
  } catch (err) {
    sendApiError(res, err);
  }
});

apiRouter.post('/generate-questions', async (req: Request, res: Response) => {
  try {
    const documentIds = Array.isArray(req.body?.documentIds)
      ? req.body.documentIds.filter((id: unknown): id is string => typeof id === 'string')
      : [];
    const mode = req.body?.mode === 'key_points' ? 'key_points' : 'exam_questions';

    if (documentIds.length === 0) {
      res.status(400).json({ error: 'Please select at least one PDF document first.' });
      return;
    }

    const docs = getEvenlySpacedDocumentExcerpts(documentIds, 24);
    if (docs.length === 0) {
      res.status(400).json({ error: 'Selected documents have no processed content.' });
      return;
    }

    const content = await generateImportantQuestionsFromContent({ documents: docs, mode });

    const sources: SourceCitation[] = docs.map((d) => ({
      documentId: d.id,
      filename: d.filename,
      pageNumber: d.excerpts[0]?.pageNumber ?? 1,
      passage: `Generated from ${d.pageCount} page(s) of ${d.filename}.`,
      score: 1,
    }));

    const label = mode === 'key_points' ? 'Find key points' : 'Generate important exam questions';
    const userPrompt = `${label} for ${docs.map((d) => d.filename).join(', ')}`;
    const defaultTitle = mode === 'key_points' ? `Key Points: ${docs[0].filename}` : `Exam Questions: ${docs[0].filename}`;

    const userMsgTime = new Date().toISOString();
    const assistantMsgTime = new Date(Date.now() + 1).toISOString();
    const userMsgId = generateId();
    const assistantMsgId = generateId();

    let finalChatId = '';
    const saveStudyResult = db.transaction(() => {
      const chat = ensureChatForOperation(req.body?.chatId, documentIds, defaultTitle);
      finalChatId = chat.id;

      db.prepare(
        'INSERT INTO messages (id, chat_id, role, content, sources, referenced_document_ids, timestamp) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(userMsgId, chat.id, 'user', userPrompt, '[]', JSON.stringify(documentIds), userMsgTime);

      db.prepare(
        'INSERT INTO messages (id, chat_id, role, content, sources, referenced_document_ids, timestamp) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(
        assistantMsgId,
        chat.id,
        'assistant',
        content,
        JSON.stringify(sources),
        JSON.stringify(documentIds),
        assistantMsgTime
      );

      const nextTitle = chat.title === 'New Chat' ? defaultTitle.slice(0, 60) : chat.title;
      db.prepare('UPDATE chats SET title = ?, updated_at = ? WHERE id = ?').run(nextTitle, assistantMsgTime, chat.id);
    });

    saveStudyResult();

    const updatedChat = db.prepare('SELECT * FROM chats WHERE id = ?').get(finalChatId) as ChatRow;
    const userMessage = db.prepare('SELECT * FROM messages WHERE id = ?').get(userMsgId) as MessageRow;
    const assistantMessage = db.prepare('SELECT * FROM messages WHERE id = ?').get(assistantMsgId) as MessageRow;

    res.json({
      chat: serializeChat(updatedChat),
      userMessage: serializeMessage(userMessage),
      assistantMessage: serializeMessage(assistantMessage),
    });
  } catch (err) {
    sendApiError(res, err);
  }
});
