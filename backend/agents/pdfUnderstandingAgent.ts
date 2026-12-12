import { db } from '../database/db.js';
import { ConversationTurn } from '../services/gemini.js';
import { buildRetrievalQuery, buildSourcesFromChunks, retrieveRelevantChunks } from '../services/rag.js';
import { DocumentPageInfo, PdfFinding } from './types.js';

interface DocumentInfoRow {
  id: string;
  filename: string;
  stored_filename: string;
  page_count: number;
  is_scanned: number;
}

interface PageMetaRow {
  document_id: string;
  page_number: number;
  has_images: number;
  image_count: number;
  has_vector_graphics: number;
  has_math: number;
}

/**
 * Agent 1: PDF Understanding Agent
 * Extracts and retrieves structured PDF passages (headings, paragraphs, tables, OCR text),
 * inspects per-page visual/math flags, and measures grounding coverage.
 */
export async function runPdfUnderstandingAgent(params: {
  question: string;
  documentIds: string[];
  history: ConversationTurn[];
  isOverviewRequest?: boolean;
}): Promise<PdfFinding> {
  const { question, documentIds, history, isOverviewRequest = false } = params;

  if (documentIds.length === 0) {
    return {
      executed: false,
      chunks: [],
      sources: [],
      maxScore: 0,
      hasStrongEvidence: false,
      hasPartialEvidence: false,
      visualPages: [],
      mathPages: [],
      documentSummaries: [],
      summaryNote: 'No PDF documents selected.',
    };
  }

  const placeholders = documentIds.map(() => '?').join(',');
  const docRows = db
    .prepare(
      `SELECT id, filename, stored_filename, page_count, is_scanned FROM documents WHERE id IN (${placeholders}) AND processing_status = 'ready'`
    )
    .all(...documentIds) as DocumentInfoRow[];

  if (docRows.length === 0) {
    return {
      executed: false,
      chunks: [],
      sources: [],
      maxScore: 0,
      hasStrongEvidence: false,
      hasPartialEvidence: false,
      visualPages: [],
      mathPages: [],
      documentSummaries: [],
      summaryNote: 'Selected PDF documents are not ready.',
    };
  }

  const docMap = new Map(docRows.map((d) => [d.id, d]));

  const pageRows = db
    .prepare(
      `SELECT document_id, page_number, has_images, image_count, has_vector_graphics, has_math
       FROM document_pages
       WHERE document_id IN (${placeholders})
       ORDER BY page_number ASC`
    )
    .all(...documentIds) as PageMetaRow[];

  const visualPages: DocumentPageInfo[] = [];
  const mathPages: DocumentPageInfo[] = [];

  for (const p of pageRows) {
    const doc = docMap.get(p.document_id);
    if (!doc) continue;
    const info: DocumentPageInfo = {
      documentId: p.document_id,
      filename: doc.filename,
      storedFilename: doc.stored_filename,
      pageNumber: p.page_number,
      hasImages: Boolean(p.has_images),
      imageCount: p.image_count,
      hasVectorGraphics: Boolean(p.has_vector_graphics),
      hasMath: Boolean(p.has_math),
      isScanned: Boolean(doc.is_scanned),
    };
    if (info.hasImages || info.hasVectorGraphics || info.isScanned) {
      visualPages.push(info);
    }
    if (info.hasMath) {
      mathPages.push(info);
    }
  }

  if (isOverviewRequest) {
    const overviewChunks: Array<{
      documentId: string;
      filename: string;
      pageNumber: number;
      content: string;
      score: number;
    }> = [];
    const perDocLimit = Math.max(3, Math.floor(10 / docRows.length));

    for (const doc of docRows) {
      const allDocChunks = db
        .prepare(
          'SELECT page_number, content FROM document_chunks WHERE document_id = ? ORDER BY chunk_index ASC'
        )
        .all(doc.id) as Array<{ page_number: number; content: string }>;

      if (allDocChunks.length <= perDocLimit) {
        for (const c of allDocChunks) {
          overviewChunks.push({
            documentId: doc.id,
            filename: doc.filename,
            pageNumber: c.page_number,
            content: c.content,
            score: 0.92,
          });
        }
      } else {
        const step = (allDocChunks.length - 1) / (perDocLimit - 1);
        for (let i = 0; i < perDocLimit; i++) {
          const idx = Math.min(allDocChunks.length - 1, Math.round(i * step));
          overviewChunks.push({
            documentId: doc.id,
            filename: doc.filename,
            pageNumber: allDocChunks[idx].page_number,
            content: allDocChunks[idx].content,
            score: 0.92,
          });
        }
      }
    }

    const sources = buildSourcesFromChunks(overviewChunks);
    return {
      executed: true,
      chunks: overviewChunks,
      sources,
      maxScore: overviewChunks.length > 0 ? 0.92 : 0,
      hasStrongEvidence: overviewChunks.length > 0,
      hasPartialEvidence: overviewChunks.length > 0,
      visualPages,
      mathPages,
      documentSummaries: docRows.map((d) => ({
        id: d.id,
        filename: d.filename,
        storedFilename: d.stored_filename,
        pageCount: d.page_count,
        isScanned: Boolean(d.is_scanned),
      })),
      summaryNote:
        overviewChunks.length > 0
          ? `Sampled ${overviewChunks.length} representative passage(s) across ${sources.length} page(s) for document overview.`
          : 'No readable passages found in selected PDFs.',
    };
  }

  const retrievalQuery = buildRetrievalQuery(question, history);
  const chunks = await retrieveRelevantChunks({
    query: retrievalQuery,
    documentIds: docRows.map((d) => d.id),
    topK: 8,
  });

  const maxScore = chunks.length > 0 ? Math.max(...chunks.map((c) => c.score)) : 0;

  // Check lexical token overlap on top retrieved chunks using the resolved retrievalQuery
  // so follow-up commands ("give simpler", "points wise") evaluate against the actual topic terms.
  const queryTerms = retrievalQuery
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4);

  const combinedText = chunks
    .slice(0, 4)
    .map((c) => c.content.toLowerCase())
    .join(' ');
  const matchingTerms = queryTerms.filter((t) => combinedText.includes(t));
  const termOverlapRatio = queryTerms.length > 0 ? matchingTerms.length / queryTerms.length : 1;

  const hasStrongEvidence = chunks.length > 0 && maxScore >= 0.54 && (termOverlapRatio >= 0.25 || maxScore >= 0.65);
  const hasPartialEvidence = chunks.length > 0 && (maxScore >= 0.40 || termOverlapRatio >= 0.20);

  const sources = buildSourcesFromChunks(chunks);

  return {
    executed: true,
    chunks,
    sources,
    maxScore,
    hasStrongEvidence,
    hasPartialEvidence,
    visualPages,
    mathPages,
    documentSummaries: docRows.map((d) => ({
      id: d.id,
      filename: d.filename,
      storedFilename: d.stored_filename,
      pageCount: d.page_count,
      isScanned: Boolean(d.is_scanned),
    })),
    summaryNote:
      chunks.length === 0
        ? 'No matching passages found in uploaded PDFs.'
        : `Retrieved ${chunks.length} passage(s) across ${sources.length} page reference(s) (top score ${(maxScore * 100).toFixed(0)}%).`,
  };
}
