import express, { Request, Response } from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import { PROJECT_ROOT } from '../config/env.js';
import { db } from '../database/db.js';
import {
  AnswerMode,
  GeminiServiceError,
  generateImportantQuestionsFromContent,
  isGeminiConfigured,
  summarizePdfContent,
} from '../services/gemini.js';
import { generateId, processPdfFile, sanitizeFilename } from '../services/pdfProcessor.js';
import { answerQuestionWithRag, invalidateDocumentCache, prepareRagStream, SourceCitation } from '../services/rag.js';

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
  return {
    id: row.id,
    chatId: row.chat_id,
    role: row.role,
    content: row.content,
    sources,
    referencedDocumentIds,
    timestamp: row.timestamp,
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
    res.json({
      status: 'ok',
      database: 'connected',
      geminiConfigured: isGeminiConfigured(),
      maxFileSizeMb: MAX_FILE_SIZE_MB,
    });
  } catch (err) {
    sendApiError(res, err, 500);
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
      upload_date, processing_status, error_message, is_scanned, suggested_questions
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertChunk = db.prepare(`
    INSERT INTO document_chunks (id, document_id, page_number, chunk_index, content, embedding)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  const saveDocumentWithChunks = db.transaction(
    (
      docParams: [string, string, string, number, number, string, string, string | null, number, string],
      chunks: Array<{ pageNumber: number; chunkIndex: number; content: string; embedding: number[] }>
    ) => {
      insertDoc.run(...docParams);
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
        ],
        processed.chunks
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

    if (!question) {
      res.status(400).json({ error: 'Please enter a question.', code: 'EMPTY_QUESTION' });
      return;
    }

    if (documentIds.length === 0) {
      res.status(400).json({ error: 'Please upload and select at least one PDF document first.', code: 'NO_DOCUMENT_SELECTED' });
      return;
    }

    const placeholders = documentIds.map(() => '?').join(',');
    const readyDocs = db
      .prepare(`SELECT id FROM documents WHERE id IN (${placeholders}) AND processing_status = 'ready'`)
      .all(...documentIds) as Array<{ id: string }>;

    if (readyDocs.length === 0) {
      res.status(400).json({ error: 'None of the selected documents are ready for querying.', code: 'DOCUMENTS_NOT_READY' });
      return;
    }

    const validDocIds = readyDocs.map((d) => d.id);
    const requestedChatId = typeof req.body?.chatId === 'string' && req.body.chatId.trim() ? req.body.chatId : null;

    const previousRows = requestedChatId
      ? (db
          .prepare("SELECT role, content FROM messages WHERE chat_id = ? AND role IN ('user', 'assistant') ORDER BY timestamp ASC")
          .all(requestedChatId) as Array<{ role: 'user' | 'assistant'; content: string }>)
      : [];

    const { candidateSources, stream } = await prepareRagStream({
      question,
      documentIds: validDocIds,
      history: previousRows,
      mode,
    });

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendEvent = (event: string, data: unknown) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    let fullText = '';
    if (!stream) {
      fullText = "I couldn't find sufficient information to answer this question in the uploaded PDF.";
      sendEvent('delta', { text: fullText });
    } else {
      for await (const delta of stream) {
        fullText += delta;
        sendEvent('delta', { text: delta });
      }
    }

    const finalAnswer = fullText.trim() || "I couldn't find sufficient information to answer this question in the uploaded PDF.";
    const isInsufficient = finalAnswer
      .toLowerCase()
      .includes("couldn't find sufficient information to answer this question in the uploaded pdf");
    const finalSources = isInsufficient ? [] : candidateSources;

    const userMsgTime = new Date().toISOString();
    const assistantMsgTime = new Date(Date.now() + 1).toISOString();
    const userMsgId = generateId();
    const assistantMsgId = generateId();

    let finalChatId = '';
    const saveTurn = db.transaction(() => {
      const chat = ensureChatForOperation(requestedChatId, validDocIds, question);
      finalChatId = chat.id;

      db.prepare(
        'INSERT INTO messages (id, chat_id, role, content, sources, referenced_document_ids, timestamp) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(userMsgId, chat.id, 'user', question, '[]', JSON.stringify(validDocIds), userMsgTime);

      db.prepare(
        'INSERT INTO messages (id, chat_id, role, content, sources, referenced_document_ids, timestamp) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(
        assistantMsgId,
        chat.id,
        'assistant',
        finalAnswer,
        JSON.stringify(finalSources),
        JSON.stringify(validDocIds),
        assistantMsgTime
      );

      const nextTitle = chat.title === 'New Chat' ? question.slice(0, 60) : chat.title;
      db.prepare('UPDATE chats SET title = ?, updated_at = ? WHERE id = ?').run(nextTitle, assistantMsgTime, chat.id);
    });

    saveTurn();

    const updatedChat = db.prepare('SELECT * FROM chats WHERE id = ?').get(finalChatId) as ChatRow;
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
    db.prepare('DELETE FROM messages WHERE chat_id = ?').run(req.params.id);
    db.prepare('UPDATE chats SET updated_at = ? WHERE id = ?').run(new Date().toISOString(), req.params.id);
    res.json({ cleared: true });
  } catch (err) {
    sendApiError(res, err);
  }
});

apiRouter.delete('/chats/:id', (req: Request, res: Response) => {
  try {
    const info = db.prepare('DELETE FROM chats WHERE id = ?').run(req.params.id);
    if (info.changes === 0) {
      res.status(404).json({ error: 'Chat not found.' });
      return;
    }
    res.json({ deleted: true });
  } catch (err) {
    sendApiError(res, err);
  }
});

apiRouter.delete('/chats', (_req: Request, res: Response) => {
  try {
    db.prepare('DELETE FROM chats').run();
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

    if (!question) {
      res.status(400).json({ error: 'Please enter a question.', code: 'EMPTY_QUESTION' });
      return;
    }

    if (documentIds.length === 0) {
      res.status(400).json({ error: 'Please upload and select at least one PDF document first.', code: 'NO_DOCUMENT_SELECTED' });
      return;
    }

    const placeholders = documentIds.map(() => '?').join(',');
    const readyDocs = db
      .prepare(`SELECT id FROM documents WHERE id IN (${placeholders}) AND processing_status = 'ready'`)
      .all(...documentIds) as Array<{ id: string }>;

    if (readyDocs.length === 0) {
      res.status(400).json({ error: 'None of the selected documents are ready for querying.', code: 'DOCUMENTS_NOT_READY' });
      return;
    }

    const validDocIds = readyDocs.map((d) => d.id);
    const requestedChatId = typeof req.body?.chatId === 'string' && req.body.chatId.trim() ? req.body.chatId : null;

    const previousRows = requestedChatId
      ? (db
          .prepare("SELECT role, content FROM messages WHERE chat_id = ? AND role IN ('user', 'assistant') ORDER BY timestamp ASC")
          .all(requestedChatId) as Array<{ role: 'user' | 'assistant'; content: string }>)
      : [];

    const { answer, sources } = await answerQuestionWithRag({
      question,
      documentIds: validDocIds,
      history: previousRows,
      mode,
    });

    const userMsgTime = new Date().toISOString();
    const assistantMsgTime = new Date(Date.now() + 1).toISOString();
    const userMsgId = generateId();
    const assistantMsgId = generateId();

    let finalChatId = '';
    const saveTurn = db.transaction(() => {
      const chat = ensureChatForOperation(requestedChatId, validDocIds, question);
      finalChatId = chat.id;

      db.prepare(
        'INSERT INTO messages (id, chat_id, role, content, sources, referenced_document_ids, timestamp) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(userMsgId, chat.id, 'user', question, '[]', JSON.stringify(validDocIds), userMsgTime);

      db.prepare(
        'INSERT INTO messages (id, chat_id, role, content, sources, referenced_document_ids, timestamp) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(
        assistantMsgId,
        chat.id,
        'assistant',
        answer,
        JSON.stringify(sources),
        JSON.stringify(validDocIds),
        assistantMsgTime
      );

      // Update chat title if it's still "New Chat"
      const nextTitle = chat.title === 'New Chat' ? question.slice(0, 60) : chat.title;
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

    if (documentIds.length === 0) {
      res.status(400).json({ error: 'Please select at least one PDF document.' });
      return;
    }

    const priorHistory = messages
      .slice(0, actualUserIdx)
      .filter((m): m is MessageRow & { role: 'user' | 'assistant' } => m.role === 'user' || m.role === 'assistant')
      .map((m) => ({ role: m.role, content: m.content }));

    const { answer, sources } = await answerQuestionWithRag({
      question: lastUserMessage.content,
      documentIds,
      history: priorHistory,
      mode,
    });

    const newAssistantId = generateId();
    const now = new Date().toISOString();

    const replaceAssistant = db.transaction(() => {
      // Remove any assistant message(s) after the last user message
      const trailingIds = messages.slice(actualUserIdx + 1).map((m) => m.id);
      if (trailingIds.length > 0) {
        const ph = trailingIds.map(() => '?').join(',');
        db.prepare(`DELETE FROM messages WHERE id IN (${ph})`).run(...trailingIds);
      }

      db.prepare(
        'INSERT INTO messages (id, chat_id, role, content, sources, referenced_document_ids, timestamp) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(newAssistantId, chat.id, 'assistant', answer, JSON.stringify(sources), JSON.stringify(documentIds), now);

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
