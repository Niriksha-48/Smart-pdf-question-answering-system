import { db } from '../database/db.js';
import {
  AnswerMode,
  ConversationTurn,
  embedTexts,
  GeminiServiceError,
  generateGroundedAnswer,
  generateGroundedAnswerStream,
  RetrievedChunkContext,
} from './gemini.js';

export interface SourceCitation {
  documentId: string;
  filename: string;
  pageNumber: number;
  passage: string;
  score: number;
}

interface StoredChunkRow {
  id: string;
  document_id: string;
  filename: string;
  page_number: number;
  chunk_index: number;
  content: string;
  embedding: string;
}

interface CachedChunk {
  id: string;
  documentId: string;
  filename: string;
  pageNumber: number;
  content: string;
  lowerContent: string;
  vector: number[];
}

// Per-document chunk+vector cache to avoid reading/parsing SQLite embedding JSON on every query
const documentChunksCache = new Map<string, CachedChunk[]>();
// Bounded query-embedding cache for instant repeat/follow-up lookups
const queryEmbeddingCache = new Map<string, number[]>();

export function invalidateDocumentCache(documentId: string): void {
  documentChunksCache.delete(documentId);
}

function getChunksForDocument(documentId: string): CachedChunk[] {
  const cached = documentChunksCache.get(documentId);
  if (cached) return cached;

  const rows = db
    .prepare(`
      SELECT c.id, c.document_id, d.filename, c.page_number, c.chunk_index, c.content, c.embedding
      FROM document_chunks c
      INNER JOIN documents d ON d.id = c.document_id
      WHERE c.document_id = ? AND d.processing_status = 'ready'
      ORDER BY c.chunk_index ASC
    `)
    .all(documentId) as StoredChunkRow[];

  if (rows.length === 0) return [];

  const parsed: CachedChunk[] = rows.map((row) => {
    let vector: number[] = [];
    try {
      vector = JSON.parse(row.embedding) as number[];
    } catch {
      vector = [];
    }
    return {
      id: row.id,
      documentId: row.document_id,
      filename: row.filename,
      pageNumber: row.page_number,
      content: row.content,
      lowerContent: row.content.toLowerCase(),
      vector,
    };
  });

  if (documentChunksCache.size > 40) {
    documentChunksCache.clear();
  }
  documentChunksCache.set(documentId, parsed);
  return parsed;
}

async function getQueryEmbedding(query: string): Promise<number[] | null> {
  const key = query.trim().toLowerCase();
  const cached = queryEmbeddingCache.get(key);
  if (cached) return cached;

  try {
    const [embedding] = await embedTexts([query], 0);
    if (queryEmbeddingCache.size > 200) {
      queryEmbeddingCache.clear();
    }
    queryEmbeddingCache.set(key, embedding);
    return embedding;
  } catch (err) {
    // Only fall back to lexical retrieval on transient embedding rate-limit/availability errors;
    // invalid API key or permission errors must still propagate.
    if (err instanceof GeminiServiceError && (err.statusCode === 429 || err.statusCode === 503)) {
      return null;
    }
    throw err;
  }
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

const STYLE_REWRITE_REGEX =
  /\b(simpler|simple words?|easy words?|easier|more\s+simply|plain english|eli5|beginner|points?\s*wise|point-wise|bullet\s*points?|bullets?|in\s+points|as\s+points|to\s+points|numbered\s+list|summar(?:y|ize|ise)\s+(?:of\s+)?(?:this|that|it|above)|(?:small|short|brief)\s+summary|shorter|short|small(?:\s+answer)?|brief(?:ly)?|concise|more\s+detail|elaborate|step\s+by\s+step|\d+\s+(?:sentences?|lines?|words?))\b/i;

const PURE_FOLLOWUP_STYLE_REGEX =
  /^(?:please\s+)?(?:can\s+you\s+)?(?:could\s+you\s+)?(?:explain|give|make|write|rewrite|keep|convert|summarize|summarise|put|answer|tell|say|show)?\s*(?:me\s+)?(?:a\s+|an\s+|the\s+)?(?:it|this|that|above|answer|them|summary)?\s*(?:of\s+(?:it|this|that|above)\s*)?(?:in\s+|with\s+|as\s+|using\s+|to\s+|into\s+)?(?:a\s+)?(?:small|short|brief|concise|simple|easy)?\s*(?:simpler(?:\s+words?)?|simple\s+words?|easy\s+words?|easier|more\s+simply|plain\s+english|eli5|points?\s*wise|point-wise|bullet\s*points?|bullets?|points|numbered\s+list|shorter|short(?:\s+answer)?|small(?:\s+answer)?|brief(?:ly)?|concise(?:ly)?|summar(?:y|ize|ise)|more\s+detail(?:ed)?|in\s+detail|detailed|step\s+by\s+step|examples?|\d+\s+(?:sentences?|lines?|words?))(?:\s+(?:of\s+(?:it|this|that|above)|please))*\s*[.!?]*$/i;

export function isFollowUpStyleCommand(question: string): boolean {
  const trimmed = question.trim();
  if (!trimmed || trimmed.length > 100) return false;
  if (PURE_FOLLOWUP_STYLE_REGEX.test(trimmed)) {
    return true;
  }
  const refersToPrior = /\b(it|this|that|above|previous(?:\s+answer)?|the\s+answer)\b/i.test(trimmed);
  return refersToPrior && STYLE_REWRITE_REGEX.test(trimmed);
}

export function buildRetrievalQuery(question: string, history: ConversationTurn[]): string {
  if (history.length === 0) return question;
  const lower = question.toLowerCase();
  const isFollowUp =
    question.length < 75 ||
    isFollowUpStyleCommand(question) ||
    /\b(it|that|this|they|them|those|these|above|previous|simpler|explain more|example|points?\s*wise|bullet)\b/.test(
      lower
    );
  if (!isFollowUp) return question;

  // Walk backwards to find the most recent substantive user question (skipping short style-only commands)
  const userTurns = history.filter((h) => h.role === 'user');
  const substantiveUserTurn =
    [...userTurns].reverse().find((h) => !isFollowUpStyleCommand(h.content)) ||
    userTurns[userTurns.length - 1];

  const lastAssistantTurn = [...history].reverse().find((h) => h.role === 'assistant');

  if (substantiveUserTurn && lastAssistantTurn) {
    return `${substantiveUserTurn.content.slice(0, 220)} — ${lastAssistantTurn.content.slice(0, 260)}`;
  }
  if (substantiveUserTurn) {
    return `${substantiveUserTurn.content.slice(0, 240)} — ${question}`;
  }
  return question;
}

export function buildSourcesFromChunks(retrievedChunks: RetrievedChunkContext[]): SourceCitation[] {
  const citationMap = new Map<string, SourceCitation>();
  for (const chunk of retrievedChunks.slice(0, 6)) {
    const key = `${chunk.documentId}:${chunk.pageNumber}`;
    if (!citationMap.has(key)) {
      citationMap.set(key, {
        documentId: chunk.documentId,
        filename: chunk.filename,
        pageNumber: chunk.pageNumber,
        passage: chunk.content.length > 260 ? `${chunk.content.slice(0, 260).trim()}...` : chunk.content,
        score: Number(chunk.score.toFixed(3)),
      });
    }
  }
  return Array.from(citationMap.values());
}

const STOP_WORDS = new Set([
  'is', 'in', 'on', 'of', 'to', 'at', 'by', 'or', 'an', 'as', 'it', 'be', 'do', 'if',
  'the', 'and', 'for', 'are', 'was', 'were', 'can', 'how', 'why', 'who',
  'what', 'when', 'where', 'which', 'that', 'this', 'with', 'from', 'have', 'about',
  'define', 'explain', 'give', 'tell', 'does', 'into', 'your', 'please', 'short', 'long',
]);

function extractTokens(query: string): string[] {
  return Array.from(
    new Set(
      query
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 2 && !STOP_WORDS.has(w))
    )
  );
}

function lexicalRelevanceScore(tokens: string[], lowerContent: string): number {
  if (tokens.length === 0) return 0;
  let uniqueHits = 0;
  let termFreqScore = 0;
  for (const token of tokens) {
    let idx = lowerContent.indexOf(token);
    if (idx !== -1) {
      uniqueHits++;
      let tf = 0;
      while (idx !== -1 && tf < 6) {
        tf++;
        idx = lowerContent.indexOf(token, idx + token.length);
      }
      termFreqScore += 1 - Math.exp(-0.5 * tf);
    }
  }
  const coverage = uniqueHits / tokens.length;
  const tfNorm = termFreqScore / tokens.length;
  return coverage * 0.65 + tfNorm * 0.35;
}

export async function retrieveRelevantChunks(params: {
  query: string;
  documentIds: string[];
  topK?: number;
}): Promise<RetrievedChunkContext[]> {
  const { query, documentIds, topK = 6 } = params;
  if (documentIds.length === 0) return [];

  const chunks: CachedChunk[] = [];
  for (const docId of documentIds) {
    chunks.push(...getChunksForDocument(docId));
  }
  if (chunks.length === 0) return [];

  const queryEmbedding = await getQueryEmbedding(query);
  const tokens = extractTokens(query);

  const scored: RetrievedChunkContext[] = chunks.map((chunk) => {
    const lexical = lexicalRelevanceScore(tokens, chunk.lowerContent);
    const semantic = queryEmbedding ? cosineSimilarity(queryEmbedding, chunk.vector) : 0;
    const score = queryEmbedding ? semantic + lexical * 0.16 : lexical;
    return {
      documentId: chunk.documentId,
      filename: chunk.filename,
      pageNumber: chunk.pageNumber,
      content: chunk.content,
      score,
    };
  });

  scored.sort((a, b) => b.score - a.score);

  if (documentIds.length > 1) {
    const selected: RetrievedChunkContext[] = [];
    const seenKeys = new Set<string>();
    const perDocQuota = Math.max(2, Math.floor(topK / documentIds.length));

    for (const docId of documentIds) {
      const docChunks = scored.filter((s) => s.documentId === docId).slice(0, perDocQuota);
      for (const chunk of docChunks) {
        const key = `${chunk.documentId}:${chunk.pageNumber}:${chunk.content.slice(0, 40)}`;
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          selected.push(chunk);
        }
      }
    }

    for (const chunk of scored) {
      if (selected.length >= topK) break;
      const key = `${chunk.documentId}:${chunk.pageNumber}:${chunk.content.slice(0, 40)}`;
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        selected.push(chunk);
      }
    }

    return selected.sort((a, b) => b.score - a.score).slice(0, topK);
  }

  return scored.slice(0, topK);
}

export async function answerQuestionWithRag(params: {
  question: string;
  documentIds: string[];
  history: ConversationTurn[];
  mode?: AnswerMode;
}): Promise<{ answer: string; sources: SourceCitation[] }> {
  const { question, documentIds, history, mode = 'standard' } = params;

  const retrievalQuery = buildRetrievalQuery(question, history);
  const retrievedChunks = await retrieveRelevantChunks({
    query: retrievalQuery,
    documentIds,
    topK: 6,
  });

  if (retrievedChunks.length === 0) {
    return {
      answer: "I couldn't find sufficient information to answer this question in the uploaded PDF.",
      sources: [],
    };
  }

  const answer = await generateGroundedAnswer({
    question,
    retrievedChunks,
    history,
    mode,
  });

  const isInsufficient = answer
    .toLowerCase()
    .includes("couldn't find sufficient information to answer this question in the uploaded pdf");

  if (isInsufficient) {
    return {
      answer: "I couldn't find sufficient information to answer this question in the uploaded PDF.",
      sources: [],
    };
  }

  return {
    answer,
    sources: buildSourcesFromChunks(retrievedChunks),
  };
}

export async function prepareRagStream(params: {
  question: string;
  documentIds: string[];
  history: ConversationTurn[];
  mode?: AnswerMode;
}): Promise<{
  retrievedChunks: RetrievedChunkContext[];
  candidateSources: SourceCitation[];
  stream: AsyncGenerator<string, void, unknown> | null;
}> {
  const { question, documentIds, history, mode = 'standard' } = params;
  const retrievalQuery = buildRetrievalQuery(question, history);
  const retrievedChunks = await retrieveRelevantChunks({
    query: retrievalQuery,
    documentIds,
    topK: 6,
  });

  if (retrievedChunks.length === 0) {
    return { retrievedChunks: [], candidateSources: [], stream: null };
  }

  const stream = generateGroundedAnswerStream({
    question,
    retrievedChunks,
    history,
    mode,
  });

  return {
    retrievedChunks,
    candidateSources: buildSourcesFromChunks(retrievedChunks),
    stream,
  };
}
