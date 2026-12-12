import path from 'path';
import { Type } from '@google/genai';
import { generateTextWithFallback, getGeminiClient, isGeminiConfigured } from '../services/gemini.js';
import { slicePdfPages } from '../services/pdfProcessor.js';
import { ChatImageInput, DocumentPageInfo, PdfFinding, VisionDiagramItem, VisionFinding } from './types.js';

function safeResolveUploadPath(uploadsDir: string, storedFilename: string): string | null {
  const safeBase = path.basename(storedFilename);
  const resolved = path.resolve(uploadsDir, safeBase);
  if (!resolved.startsWith(uploadsDir + path.sep)) return null;
  return resolved;
}

function selectTargetVisualPages(pdfFinding: PdfFinding, maxPages = 3): DocumentPageInfo[] {
  if (pdfFinding.visualPages.length === 0) {
    const docMap = new Map(pdfFinding.documentSummaries.map((d) => [d.id, d]));
    const seen = new Set<string>();
    const fallback: DocumentPageInfo[] = [];
    for (const chunk of pdfFinding.chunks) {
      const key = `${chunk.documentId}:${chunk.pageNumber}`;
      if (seen.has(key)) continue;
      const doc = docMap.get(chunk.documentId);
      if (!doc) continue;
      seen.add(key);
      fallback.push({
        documentId: chunk.documentId,
        filename: doc.filename,
        storedFilename: doc.storedFilename,
        pageNumber: chunk.pageNumber,
        hasImages: false,
        imageCount: 0,
        hasVectorGraphics: false,
        hasMath: false,
        isScanned: doc.isScanned,
      });
      if (fallback.length >= maxPages) break;
    }
    return fallback;
  }

  const retrievedPageKeys = new Set(pdfFinding.chunks.map((c) => `${c.documentId}:${c.pageNumber}`));
  const prioritized = [
    ...pdfFinding.visualPages.filter((vp) => retrievedPageKeys.has(`${vp.documentId}:${vp.pageNumber}`)),
    ...pdfFinding.visualPages.filter((vp) => !retrievedPageKeys.has(`${vp.documentId}:${vp.pageNumber}`)),
  ];

  return prioritized.slice(0, maxPages);
}

/**
 * Agent 2: Image and Vision Agent
 * Handles BOTH directly uploaded images in chat (screenshots, photos, charts, handwritten notes, diagrams)
 * AND visual diagrams/charts inside uploaded PDFs using Gemini Multimodal Vision.
 */
export async function runImageVisionAgent(params: {
  question: string;
  pdfFinding: PdfFinding;
  images?: ChatImageInput[];
  uploadsDir: string;
}): Promise<VisionFinding> {
  const { question, pdfFinding, images = [], uploadsDir } = params;

  if (!isGeminiConfigured()) {
    return {
      executed: false,
      visualsFound: false,
      items: [],
      analyzedPages: [],
      summaryNote: 'Gemini unavailable for visual analysis.',
    };
  }

  const ai = getGeminiClient(28000);
  const allItems: VisionDiagramItem[] = [];
  const analyzedPages: Array<{ filename: string; pageNumber: number }> = [];

  // 1. Analyze directly uploaded chat images (if present)
  if (images.length > 0) {
    const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = images.map((img) => ({
      inlineData: {
        mimeType: img.mimeType,
        data: img.buffer.toString('base64'),
      },
    }));

    parts.push({
      text: `You are Agent 2 (Image and Vision Analysis Agent).
Analyze the attached image(s): ${images.map((i) => i.name).join(', ')}.
User prompt / question: "${question}"

Instructions:
- Identify what the image shows (diagram, chart, UI screenshot, code snippet/error, handwritten math, photo, flowchart, table, etc.).
- Accurately transcribe any visible text, labels, numbers, equations, or error messages.
- Explain relationships, structure, or key visual details relevant to answering the user's question.
- Never fabricate visual elements that are not actually visible in the image.`,
    });

    try {
      const response = await generateTextWithFallback(
        ai,
        { parts },
        {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              visualsFound: { type: Type.BOOLEAN },
              items: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    filename: { type: Type.STRING },
                    visualType: { type: Type.STRING },
                    titleOrCaption: { type: Type.STRING },
                    labelsAndText: { type: Type.ARRAY, items: { type: Type.STRING } },
                    componentRelationships: { type: Type.STRING },
                    explanation: { type: Type.STRING },
                  },
                  required: ['visualType', 'titleOrCaption', 'labelsAndText', 'componentRelationships', 'explanation'],
                },
              },
            },
            required: ['visualsFound', 'items'],
          },
        }
      );

      const parsed = JSON.parse((response.text ?? '{}').trim()) as {
        visualsFound?: boolean;
        items?: Array<Partial<VisionDiagramItem>>;
      };

      if (parsed.visualsFound && Array.isArray(parsed.items)) {
        parsed.items.forEach((item, idx) => {
          const fallbackName = images[idx]?.name || images[0].name;
          allItems.push({
            filename: item.filename || fallbackName,
            pageNumber: 1,
            visualType: item.visualType || 'Image',
            titleOrCaption: item.titleOrCaption || fallbackName,
            labelsAndText: Array.isArray(item.labelsAndText) ? item.labelsAndText.slice(0, 25) : [],
            componentRelationships: item.componentRelationships || '',
            explanation: item.explanation || '',
          });
        });
      }
      for (const img of images) {
        analyzedPages.push({ filename: img.name, pageNumber: 1 });
      }
    } catch (err) {
      if (!pdfFinding.executed || pdfFinding.visualPages.length === 0) {
        throw err instanceof Error ? err : new Error('Failed to analyze attached image.');
      }
    }
  }

  // 2. Analyze visual PDF pages (if PDFs were queried & targeted)
  if (pdfFinding.executed) {
    const targetPages = selectTargetVisualPages(pdfFinding, 3);
    if (targetPages.length > 0) {
      const pagesByDoc = new Map<string, DocumentPageInfo[]>();
      for (const tp of targetPages) {
        const arr = pagesByDoc.get(tp.documentId) || [];
        arr.push(tp);
        pagesByDoc.set(tp.documentId, arr);
      }

      for (const [, docPages] of pagesByDoc) {
        const first = docPages[0];
        const filePath = safeResolveUploadPath(uploadsDir, first.storedFilename);
        if (!filePath) continue;

        const pageNumbers = docPages.map((p) => p.pageNumber);
        const slicedBuffer = await slicePdfPages(filePath, pageNumbers);
        if (!slicedBuffer) continue;

        for (const p of docPages) {
          analyzedPages.push({ filename: p.filename, pageNumber: p.pageNumber });
        }

        const pageOrderNote = pageNumbers
          .map((num, idx) => `Slice page ${idx + 1} = Original PDF Page ${num}`)
          .join(', ');

        try {
          const response = await generateTextWithFallback(
            ai,
            {
              parts: [
                {
                  inlineData: {
                    mimeType: 'application/pdf',
                    data: slicedBuffer.toString('base64'),
                  },
                },
                {
                  text: `You are Agent 2 (Image and Vision Analysis Agent).
Inspect the visual content (diagrams, flowcharts, charts, graphs, tables, illustrations, or figure labels) in these pages of "${first.filename}" (${pageOrderNote}).
User question context: "${question}"

Rules:
- Identify any diagrams, graphs, charts, flowcharts, schemas, or illustrations visible on these pages.
- Transcribe important labels, axes, legend entries, and text inside images accurately.
- Explain the meaning, purpose, and relationships between components or data trends.
- Map "pageNumber" back to the ORIGINAL PDF page number using (${pageOrderNote}).
- If a page contains ONLY plain text paragraphs with no figures/diagrams/charts, set visualsFound=false and items=[]. Never invent diagrams that are not visibly present.`,
                },
              ],
            },
            {
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  visualsFound: { type: Type.BOOLEAN },
                  items: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        pageNumber: { type: Type.INTEGER },
                        visualType: { type: Type.STRING },
                        titleOrCaption: { type: Type.STRING },
                        labelsAndText: { type: Type.ARRAY, items: { type: Type.STRING } },
                        componentRelationships: { type: Type.STRING },
                        explanation: { type: Type.STRING },
                      },
                      required: [
                        'pageNumber',
                        'visualType',
                        'titleOrCaption',
                        'labelsAndText',
                        'componentRelationships',
                        'explanation',
                      ],
                    },
                  },
                },
                required: ['visualsFound', 'items'],
              },
            }
          );

          const parsed = JSON.parse((response.text ?? '{}').trim()) as {
            visualsFound?: boolean;
            items?: Array<Omit<VisionDiagramItem, 'filename'>>;
          };

          if (parsed.visualsFound && Array.isArray(parsed.items)) {
            for (const item of parsed.items) {
              allItems.push({
                filename: first.filename,
                pageNumber: Number.isInteger(item.pageNumber) ? item.pageNumber : pageNumbers[0],
                visualType: item.visualType || 'Diagram',
                titleOrCaption: item.titleOrCaption || 'Visual Element',
                labelsAndText: Array.isArray(item.labelsAndText) ? item.labelsAndText.slice(0, 20) : [],
                componentRelationships: item.componentRelationships || '',
                explanation: item.explanation || '',
              });
            }
          }
        } catch {
          // Non-fatal
        }
      }
    }
  }

  if (analyzedPages.length === 0) {
    return {
      executed: false,
      visualsFound: false,
      items: [],
      analyzedPages: [],
      summaryNote: 'Skipped (no images or visual PDF pages targeted).',
    };
  }

  return {
    executed: true,
    visualsFound: allItems.length > 0,
    items: allItems,
    analyzedPages,
    summaryNote:
      allItems.length > 0
        ? `Analyzed ${analyzedPages.length} visual source(s) and extracted ${allItems.length} visual finding(s).`
        : `Inspected ${analyzedPages.length} page(s)/image(s); no complex diagrams required extraction.`,
  };
}
