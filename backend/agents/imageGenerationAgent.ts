import fs from 'fs';
import path from 'path';
import { ConversationTurn, getGeminiClient, isGeminiConfigured } from '../services/gemini.js';
import { generateDiagramVisual } from '../services/diagramGenerator.js';
import { generateGraphVisual } from '../services/graphGenerator.js';
import { generateId } from '../services/pdfProcessor.js';
import {
  GeneratedImageMeta,
  GeneratedImageVisualArtifact,
  ImageGenerationFinding,
  MathFinding,
  PdfFinding,
  VisualArtifact,
  VisualIntentKind,
} from './types.js';

const STANDARD_IMAGE_MODEL = 'gemini-3.1-flash-lite-image';
const HIGH_RES_IMAGE_MODEL = 'gemini-nano-banana-3';

function selectAspectRatio(prompt: string): '1:1' | '16:9' | '9:16' | '4:3' | '3:4' {
  const lower = prompt.toLowerCase();
  if (/\b(16:9|widescreen|banner|landscape|wallpaper)\b/.test(lower)) return '16:9';
  if (/\b(9:16|portrait|vertical|mobile|phone\s+wallpaper|story)\b/.test(lower)) return '9:16';
  if (/\b(4:3|presentation|slide)\b/.test(lower)) return '4:3';
  if (/\b(3:4|poster|book\s+cover)\b/.test(lower)) return '3:4';
  return '1:1';
}

function cleanImagePrompt(rawQuestion: string): string {
  return (
    rawQuestion
      .replace(
        /^(?:please\s+)?(?:can\s+you\s+)?(?:generate|create|draw|make|design|render|produce|show\s+me)\s+(?:an?\s+)?(?:realistic\s+|detailed\s+|high[- ]res(?:olution)?\s+)?(?:image|picture|illustration|artwork|poster|icon|logo|photo)\s+(?:of|for|showing|depicting|about)?\s*/i,
        ''
      )
      .trim() || rawQuestion.trim()
  );
}

function safeResolveUploadPath(uploadsDir: string, storedFilename: string): string | null {
  const safeBase = path.basename(storedFilename);
  const resolved = path.resolve(uploadsDir, safeBase);
  if (!resolved.startsWith(uploadsDir + path.sep)) return null;
  return resolved;
}

function extractCleanApiError(rawMsg: string): string {
  try {
    const jsonStart = rawMsg.indexOf('{');
    if (jsonStart !== -1) {
      const parsed = JSON.parse(rawMsg.slice(jsonStart)) as { error?: { message?: string } };
      if (parsed?.error?.message) return parsed.error.message.split('\n')[0];
    }
  } catch {
    // Keep raw fallback
  }
  return rawMsg.slice(0, 220);
}

async function runNativeRasterImageGeneration(params: {
  question: string;
  uploadsDir: string;
  pdfFinding?: PdfFinding;
}): Promise<ImageGenerationFinding> {
  const { question, uploadsDir, pdfFinding } = params;

  if (!isGeminiConfigured()) {
    return {
      executed: true,
      generated: false,
      visualType: 'image',
      images: [],
      visuals: [],
      errorMessage: 'Image generation requires a configured GEMINI_API_KEY on the backend server.',
      requiresPaidKey: true,
      summaryNote: 'Gemini API key missing for image generation.',
    };
  }

  let prompt = cleanImagePrompt(question);
  if (pdfFinding?.executed && pdfFinding.chunks.length > 0) {
    const snippet = pdfFinding.chunks[0].content.slice(0, 320).replace(/\s+/g, ' ');
    prompt = `${prompt}. Grounded context from "${pdfFinding.chunks[0].filename}": ${snippet}`;
  }

  const aspectRatio = selectAspectRatio(question);
  const wantsHighRes = /\b(2k|4k|high[- ]?res(?:olution)?|ultra\s+hd)\b/i.test(question);
  const model = wantsHighRes ? HIGH_RES_IMAGE_MODEL : STANDARD_IMAGE_MODEL;
  const ai = getGeminiClient(55000);

  try {
    const interaction = await ai.interactions.create({
      model,
      input: prompt,
      response_format: {
        type: 'image',
        aspect_ratio: aspectRatio,
        ...(wantsHighRes ? { image_size: /\b4k\b/i.test(question) ? '4K' : '2K' } : {}),
      },
      store: false,
    });

    const imagePayloads: Array<{ data: string; mimeType: string }> = [];

    for (const step of interaction.steps ?? []) {
      if (step.type === 'model_output') {
        for (const block of step.content ?? []) {
          if (block.type === 'image' && block.data) {
            imagePayloads.push({
              data: block.data,
              mimeType: (block.mime_type || 'image/png').toLowerCase(),
            });
          }
        }
      }
    }

    if (imagePayloads.length === 0 && interaction.output_image?.data) {
      imagePayloads.push({
        data: interaction.output_image.data,
        mimeType: (interaction.output_image.mime_type || 'image/png').toLowerCase(),
      });
    }

    const generatedImages: GeneratedImageMeta[] = [];
    const visuals: VisualArtifact[] = [];

    for (const payload of imagePayloads) {
      const ext =
        payload.mimeType.includes('jpeg') || payload.mimeType.includes('jpg')
          ? 'jpg'
          : payload.mimeType.includes('webp')
          ? 'webp'
          : 'png';

      const id = generateId();
      const storedName = `gen_${id}.${ext}`;
      const targetPath = safeResolveUploadPath(uploadsDir, storedName);
      if (!targetPath) continue;

      const buffer = Buffer.from(payload.data, 'base64');
      if (buffer.length === 0) continue;

      fs.writeFileSync(targetPath, buffer);
      const canonicalMime = ext === 'jpg' ? 'image/jpeg' : `image/${ext}`;
      const url = `/api/attachments/${storedName}`;
      const displayPrompt = cleanImagePrompt(question);

      generatedImages.push({
        id,
        url,
        prompt: displayPrompt,
        mimeType: canonicalMime,
        aspectRatio,
        model,
      });

      const visualItem: GeneratedImageVisualArtifact = {
        id,
        kind: 'image',
        title: displayPrompt.slice(0, 80),
        prompt: displayPrompt,
        url,
        mimeType: canonicalMime,
        aspectRatio,
        model,
      };
      visuals.push(visualItem);
    }

    if (generatedImages.length === 0) {
      return {
        executed: true,
        generated: false,
        visualType: 'image',
        images: [],
        visuals: [],
        errorMessage:
          'The image generation model completed without returning an image payload. Try rephrasing the prompt.',
        summaryNote: 'No image returned by Gemini image model.',
      };
    }

    return {
      executed: true,
      generated: true,
      visualType: 'image',
      images: generatedImages,
      visuals,
      explanationHint: `Generated ${generatedImages.length} image(s) for "${cleanImagePrompt(question)}" using ${model}.`,
      summaryNote: `Generated ${generatedImages.length} image(s) using ${model} (${aspectRatio}).`,
    };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const cleanMsg = extractCleanApiError(rawMsg);
    const lower = rawMsg.toLowerCase();
    const isKeyOrQuotaIssue =
      lower.includes('permission_denied') ||
      lower.includes('403') ||
      lower.includes('resource_exhausted') ||
      lower.includes('429') ||
      lower.includes('quota') ||
      lower.includes('billing') ||
      lower.includes('paid') ||
      lower.includes('not_found') ||
      lower.includes('404');

    return {
      executed: true,
      generated: false,
      visualType: 'image',
      images: [],
      visuals: [],
      requiresPaidKey: isKeyOrQuotaIssue,
      errorMessage: isKeyOrQuotaIssue
        ? `Actual AI image generation (${model}) is currently unavailable because the configured Gemini API key does not have paid image-generation quota or billing enabled (${cleanMsg}). You can still generate accurate mathematical graphs, Mermaid technical diagrams, and labeled SVG diagrams without a paid image-generation tier.`
        : `Image generation failed: ${cleanMsg}`,
      summaryNote: isKeyOrQuotaIssue
        ? 'AI image generation requires a billed Gemini API key / quota.'
        : 'Image generation failed.',
    };
  }
}

/**
 * Agent 10: Visual Intelligence & Image Generation Agent
 * Intelligently selects and executes the right visual engine:
 * 1. `graph` -> Deterministic mathjs mathematical plotting & interactive data charts
 * 2. `technical_diagram` -> Structured Mermaid.js or precision SVG (flowcharts, trees, UML, ER, networks, circuits, block diagrams)
 * 3. `visual_explanation` -> Structured educational SVG / Mermaid conceptual diagrams (heart, water cycle, computer structure, PDF-to-diagram)
 * 4. `image` -> Native Gemini image generation via Interactions API (never fabricates images if billing/quota is unavailable)
 */
export async function runImageGenerationAgent(params: {
  question: string;
  uploadsDir: string;
  visualType?: VisualIntentKind;
  pdfFinding?: PdfFinding;
  mathFinding?: MathFinding;
  history?: ConversationTurn[];
}): Promise<ImageGenerationFinding> {
  const { question, uploadsDir, visualType = 'image', pdfFinding, mathFinding, history = [] } = params;

  if (visualType === 'graph') {
    const graphRes = await generateGraphVisual({
      question,
      pdfFinding,
      mathFinding,
      history,
    });
    if (!graphRes.artifact) {
      return {
        executed: true,
        generated: false,
        visualType: 'graph',
        images: [],
        visuals: [],
        errorMessage: graphRes.errorMessage || 'Could not generate a mathematical graph for this request.',
        summaryNote: 'Graph generation failed.',
      };
    }
    return {
      executed: true,
      generated: true,
      visualType: 'graph',
      images: [],
      visuals: [graphRes.artifact],
      explanationHint: graphRes.explanationHint,
      summaryNote: `Plotted "${graphRes.artifact.title}" (${graphRes.artifact.series.length} series via mathjs).`,
    };
  }

  if (visualType === 'technical_diagram' || visualType === 'visual_explanation') {
    const diagramRes = await generateDiagramVisual({
      question,
      pdfFinding,
      history,
    });
    if (!diagramRes.artifact) {
      return {
        executed: true,
        generated: false,
        visualType,
        images: [],
        visuals: [],
        errorMessage: diagramRes.errorMessage || 'Could not generate a diagram for this request.',
        summaryNote: 'Diagram generation failed.',
      };
    }
    return {
      executed: true,
      generated: true,
      visualType,
      images: [],
      visuals: [diagramRes.artifact],
      explanationHint: diagramRes.explanationHint,
      summaryNote: `Rendered ${diagramRes.artifact.diagramFormat.toUpperCase()} ${diagramRes.artifact.diagramCategory.replace(/_/g, ' ')}: "${diagramRes.artifact.title}".`,
    };
  }

  return runNativeRasterImageGeneration({ question, uploadsDir, pdfFinding });
}
