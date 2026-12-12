import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import { PDFDocument } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { embedTexts, generateSuggestedQuestions, ocrScannedPdfWithGemini } from './gemini.js';

export interface PageText {
  pageNumber: number;
  text: string;
}

export interface PageMetadata {
  pageNumber: number;
  hasImages: boolean;
  imageCount: number;
  hasVectorGraphics: boolean;
  hasMath: boolean;
}

export interface TextChunk {
  pageNumber: number;
  chunkIndex: number;
  content: string;
}

export interface ProcessedPdfResult {
  pageCount: number;
  isScanned: boolean;
  chunks: Array<TextChunk & { embedding: number[] }>;
  pageMetadata: PageMetadata[];
  suggestedQuestions: string[];
}

const MATH_SYMBOL_REGEX = /[=≈≠≤≥±×÷∑∏∫∂∇√∞α-ωΑ-Ω∈∉⊂⊆∪∩∀∃⇒⇔°µ]/;
const MATH_EXPR_REGEX = /\b(sin|cos|tan|log|ln|lim|det|matrix|eigenvalue|equation|theorem|formula|derivative|integral|dx|dy)\b|[a-zA-Z]\([a-zA-Z0-9,\s]+\)\s*=/i;

export function detectMathInText(text: string): boolean {
  return MATH_SYMBOL_REGEX.test(text) || MATH_EXPR_REGEX.test(text);
}

export function isValidPdfBuffer(buffer: Buffer): boolean {
  if (!buffer || buffer.length < 5) return false;
  const header = buffer.subarray(0, 1024).toString('latin1');
  return header.includes('%PDF-');
}

export function sanitizeFilename(originalName: string): string {
  const base = path.basename(originalName || 'document.pdf');
  const cleaned = base.replace(/[^\w.\- ()]/g, '_').trim();
  return cleaned || 'document.pdf';
}

function cleanPageText(raw: string): string {
  return raw
    .replace(/\u0000/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function extractPagesWithPdfJs(
  pdfBuffer: Buffer
): Promise<{ pageCount: number; pages: PageText[]; pageMetadata: PageMetadata[] }> {
  const uint8 = new Uint8Array(pdfBuffer);
  const loadingTask = pdfjsLib.getDocument({
    data: uint8,
    useWorkerFetch: false,
    useSystemFonts: true,
    verbosity: 0,
  });

  const pdfDoc = await loadingTask.promise;
  const pageCount = pdfDoc.numPages;
  const pages: PageText[] = [];
  const pageMetadata: PageMetadata[] = [];

  const ops = pdfjsLib.OPS;
  const imageOps = new Set<number>([
    ops.paintImageXObject,
    ops.paintInlineImageXObject,
    ops.paintImageMaskXObject,
    ops.paintImageXObjectRepeat,
  ]);
  const vectorOps = new Set<number>([
    ops.constructPath,
    ops.curveTo,
    ops.curveTo2,
    ops.curveTo3,
    ops.stroke,
    ops.fill,
    ops.eoFill,
  ]);

  try {
    for (let pageNum = 1; pageNum <= pageCount; pageNum++) {
      const page = await pdfDoc.getPage(pageNum);
      const [textContent, opList] = await Promise.all([
        page.getTextContent(),
        page.getOperatorList().catch(() => ({ fnArray: [] as number[] })),
      ]);

      let imageCount = 0;
      let vectorCount = 0;
      for (const fn of opList.fnArray || []) {
        if (imageOps.has(fn)) imageCount++;
        else if (vectorOps.has(fn)) vectorCount++;
      }

      let lastY: number | null = null;
      let lastEndX: number | null = null;
      const parts: string[] = [];

      for (const item of textContent.items) {
        if ('str' in item) {
          const currentY = Array.isArray(item.transform) ? item.transform[5] : null;
          const currentX = Array.isArray(item.transform) ? item.transform[4] : null;
          const width = typeof item.width === 'number' ? item.width : 0;

          if (lastY !== null && currentY !== null && Math.abs(currentY - lastY) > 5) {
            parts.push('\n');
            lastEndX = null;
          } else if (
            lastEndX !== null &&
            currentX !== null &&
            currentX - lastEndX > 22 &&
            parts.length > 0 &&
            !parts[parts.length - 1].endsWith('\n')
          ) {
            // Preserve tabular column separation
            parts.push(' | ');
          } else if (
            parts.length > 0 &&
            !parts[parts.length - 1].endsWith('\n') &&
            !parts[parts.length - 1].endsWith(' ')
          ) {
            parts.push(' ');
          }

          parts.push(item.str);
          if (currentY !== null) lastY = currentY;
          if (currentX !== null) lastEndX = currentX + width;
        }
      }

      const text = cleanPageText(parts.join(''));
      if (text.length > 0) {
        pages.push({ pageNumber: pageNum, text });
      }

      pageMetadata.push({
        pageNumber: pageNum,
        hasImages: imageCount > 0,
        imageCount,
        hasVectorGraphics: vectorCount >= 12,
        hasMath: detectMathInText(text),
      });

      page.cleanup();
    }
  } finally {
    await loadingTask.destroy();
  }

  return { pageCount, pages, pageMetadata };
}

/**
 * Slices specific 1-indexed pages from a PDF file using pdf-lib so Vision/Math agents
 * only send the relevant pages to Gemini multimodal instead of an entire large PDF.
 */
export async function slicePdfPages(filePath: string, pageNumbers: number[]): Promise<Buffer | null> {
  try {
    if (!fs.existsSync(filePath) || pageNumbers.length === 0) return null;
    const rawBuffer = fs.readFileSync(filePath);
    const srcDoc = await PDFDocument.load(rawBuffer, { ignoreEncryption: true });
    const totalPages = srcDoc.getPageCount();
    const validZeroBased = Array.from(
      new Set(
        pageNumbers
          .map((p) => p - 1)
          .filter((idx) => Number.isInteger(idx) && idx >= 0 && idx < totalPages)
      )
    ).slice(0, 4);

    if (validZeroBased.length === 0) return null;
    if (totalPages <= 3 && validZeroBased.length === totalPages) {
      return rawBuffer;
    }

    const outDoc = await PDFDocument.create();
    const copied = await outDoc.copyPages(srcDoc, validZeroBased);
    for (const p of copied) {
      outDoc.addPage(p);
    }
    const bytes = await outDoc.save();
    return Buffer.from(bytes);
  } catch {
    return null;
  }
}

export function chunkPages(pages: PageText[], chunkSize = 1800, overlap = 220): TextChunk[] {
  const chunks: TextChunk[] = [];
  let globalIndex = 0;

  for (const page of pages) {
    const text = page.text.trim();
    if (!text) continue;

    if (text.length <= chunkSize) {
      chunks.push({
        pageNumber: page.pageNumber,
        chunkIndex: globalIndex++,
        content: text,
      });
      continue;
    }

    let start = 0;
    while (start < text.length) {
      let end = Math.min(start + chunkSize, text.length);

      if (end < text.length) {
        const searchWindow = text.slice(start + Math.floor(chunkSize * 0.6), end);
        const lastPeriod = Math.max(
          searchWindow.lastIndexOf('. '),
          searchWindow.lastIndexOf('.\n'),
          searchWindow.lastIndexOf('? '),
          searchWindow.lastIndexOf('! '),
          searchWindow.lastIndexOf('\n\n')
        );
        if (lastPeriod !== -1) {
          end = start + Math.floor(chunkSize * 0.6) + lastPeriod + 1;
        } else {
          const lastSpace = text.lastIndexOf(' ', end);
          if (lastSpace > start + Math.floor(chunkSize * 0.5)) {
            end = lastSpace;
          }
        }
      }

      const slice = text.slice(start, end).trim();
      if (slice.length > 0) {
        chunks.push({
          pageNumber: page.pageNumber,
          chunkIndex: globalIndex++,
          content: slice,
        });
      }

      if (end >= text.length) break;
      start = Math.max(end - overlap, start + 1);
    }
  }

  return chunks;
}

export async function processPdfFile(filePath: string, originalFilename: string): Promise<ProcessedPdfResult> {
  const buffer = fs.readFileSync(filePath);

  if (!isValidPdfBuffer(buffer)) {
    throw new Error('The uploaded file is not a valid PDF document.');
  }

  let extraction: { pageCount: number; pages: PageText[]; pageMetadata: PageMetadata[] };
  try {
    extraction = await extractPagesWithPdfJs(buffer);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Failed to parse PDF structure: ${msg}`);
  }

  if (extraction.pageCount === 0) {
    throw new Error('The uploaded PDF contains 0 pages.');
  }

  const totalExtractedChars = extraction.pages.reduce((sum, p) => sum + p.text.length, 0);
  let pages = extraction.pages;
  const pageMetadata = [...extraction.pageMetadata];
  let isScanned = false;

  // If virtually no text was extracted, treat as scanned PDF and attempt real Gemini multimodal OCR
  if (totalExtractedChars < 40) {
    isScanned = true;
    const ocrPages = await ocrScannedPdfWithGemini(buffer, originalFilename);
    const ocrChars = ocrPages.reduce((sum, p) => sum + p.text.length, 0);
    if (ocrPages.length === 0 || ocrChars < 20) {
      throw new Error(
        'This appears to be a scanned or image-only PDF, and readable text could not be extracted from its pages.'
      );
    }
    pages = ocrPages;
    for (const ocrPage of ocrPages) {
      const meta = pageMetadata.find((m) => m.pageNumber === ocrPage.pageNumber);
      if (meta) {
        meta.hasImages = true;
        meta.hasMath = detectMathInText(ocrPage.text);
      }
    }
  }

  const textChunks = chunkPages(pages);
  if (textChunks.length === 0) {
    throw new Error('No readable text content was found in this PDF.');
  }

  const sampleText = pages
    .slice(0, 5)
    .map((p) => `[Page ${p.pageNumber}] ${p.text}`)
    .join('\n\n');

  const [embeddings, suggestedQuestions] = await Promise.all([
    embedTexts(textChunks.map((c) => c.content)),
    generateSuggestedQuestions(originalFilename, sampleText),
  ]);

  const chunksWithEmbeddings = textChunks.map((chunk, i) => ({
    ...chunk,
    embedding: embeddings[i],
  }));

  return {
    pageCount: extraction.pageCount,
    isScanned,
    chunks: chunksWithEmbeddings,
    pageMetadata,
    suggestedQuestions,
  };
}

export function generateId(): string {
  return randomUUID();
}
