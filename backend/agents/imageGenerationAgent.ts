import fs from 'fs';
import path from 'path';
import { getGeminiClient, isGeminiConfigured } from '../services/gemini.js';
import { generateId } from '../services/pdfProcessor.js';
import { GeneratedImageMeta, ImageGenerationFinding } from './types.js';

const STANDARD_IMAGE_MODEL = 'gemini-3.1-flash-lite-image';
const HIGH_RES_IMAGE_MODEL = 'gemini-nano-banana-3';

function selectAspectRatio(prompt: string): string {
  const lower = prompt.toLowerCase();
  if (/\b(16:9|widescreen|banner|landscape|wallpaper)\b/.test(lower)) return '16:9';
  if (/\b(9:16|portrait|vertical|mobile|phone\s+wallpaper|story)\b/.test(lower)) return '9:16';
  if (/\b(4:3|presentation|slide)\b/.test(lower)) return '4:3';
  if (/\b(3:4|poster|book\s+cover)\b/.test(lower)) return '3:4';
  return '1:1';
}

function cleanImagePrompt(rawQuestion: string): string {
  return rawQuestion
    .replace(/^(?:please\s+)?(?:can\s+you\s+)?(?:generate|create|draw|make|design|render|produce)\s+(?:an?\s+)?(?:image|picture|illustration|diagram|artwork|poster|icon|logo|photo)\s+(?:of|for|showing|depicting|about)?\s*/i, '')
    .trim() || rawQuestion.trim();
}

function safeResolveUploadPath(uploadsDir: string, storedFilename: string): string | null {
  const safeBase = path.basename(storedFilename);
  const resolved = path.resolve(uploadsDir, safeBase);
  if (!resolved.startsWith(uploadsDir + path.sep)) return null;
  return resolved;
}

/**
 * Agent 10: Image Generation Agent
 * Uses Gemini native image generation (`gemini-3.1-flash-lite-image`, or `gemini-nano-banana-3`
 * for 2K/4K/transparent requests) and saves real generated PNG/JPEG/WEBP files locally.
 * Never fabricates or mocks an image when the model or billing key is unavailable.
 */
export async function runImageGenerationAgent(params: {
  question: string;
  uploadsDir: string;
}): Promise<ImageGenerationFinding> {
  const { question, uploadsDir } = params;

  if (!isGeminiConfigured()) {
    return {
      executed: true,
      generated: false,
      images: [],
      errorMessage:
        'Image generation requires a configured GEMINI_API_KEY on the backend server.',
      requiresPaidKey: true,
      summaryNote: 'Gemini API key missing for image generation.',
    };
  }

  const prompt = cleanImagePrompt(question);
  const aspectRatio = selectAspectRatio(question);
  const wantsHighResOrTransparent =
    /\b(2k|4k|high[- ]?res(?:olution)?|ultra\s+hd|transparent\s+background)\b/i.test(question);

  const model = wantsHighResOrTransparent ? HIGH_RES_IMAGE_MODEL : STANDARD_IMAGE_MODEL;
  const ai = getGeminiClient(45000);

  try {
    const response = await ai.models.generateContent({
      model,
      contents: prompt,
      config: {
        responseModalities: ['IMAGE'],
        imageConfig: {
          aspectRatio,
          ...(wantsHighResOrTransparent ? { imageSize: /\b4k\b/i.test(question) ? '4K' : '2K' } : {}),
        },
      },
    });

    const parts = response.candidates?.[0]?.content?.parts || [];
    const generatedImages: GeneratedImageMeta[] = [];

    for (const part of parts) {
      // Skip thinking/intermediate candidate images if marked as thought
      if ((part as { thought?: boolean }).thought) continue;
      const inline = part.inlineData;
      if (!inline?.data) continue;

      const mimeType = (inline.mimeType || 'image/png').toLowerCase();
      const ext = mimeType.includes('jpeg') || mimeType.includes('jpg')
        ? 'jpg'
        : mimeType.includes('webp')
        ? 'webp'
        : 'png';

      const id = generateId();
      const storedName = `gen_${id}.${ext}`;
      const targetPath = safeResolveUploadPath(uploadsDir, storedName);
      if (!targetPath) continue;

      const buffer = Buffer.from(inline.data, 'base64');
      if (buffer.length === 0) continue;

      fs.writeFileSync(targetPath, buffer);
      generatedImages.push({
        id,
        url: `/api/attachments/${storedName}`,
        prompt,
        mimeType: ext === 'jpg' ? 'image/jpeg' : `image/${ext}`,
        aspectRatio,
        model,
      });
    }

    if (generatedImages.length === 0) {
      return {
        executed: true,
        generated: false,
        images: [],
        errorMessage:
          'The image generation model completed without returning an image payload. Try rephrasing the prompt.',
        summaryNote: 'No image returned by Gemini image model.',
      };
    }

    return {
      executed: true,
      generated: true,
      images: generatedImages,
      summaryNote: `Generated ${generatedImages.length} image(s) using ${model} (${aspectRatio}).`,
    };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    let cleanMsg = rawMsg;
    try {
      const jsonStart = rawMsg.indexOf('{');
      if (jsonStart !== -1) {
        const parsed = JSON.parse(rawMsg.slice(jsonStart)) as { error?: { message?: string } };
        if (parsed?.error?.message) cleanMsg = parsed.error.message.split('\n')[0];
      }
    } catch {
      // Keep rawMsg fallback
    }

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
      images: [],
      requiresPaidKey: isKeyOrQuotaIssue,
      errorMessage: isKeyOrQuotaIssue
        ? `Real image generation (${model}) could not run because the configured Gemini API key lacks paid image-generation quota or billing access (${cleanMsg}).`
        : `Image generation failed: ${cleanMsg}`,
      summaryNote: isKeyOrQuotaIssue
        ? 'Image generation unavailable (requires paid Gemini API key / quota).'
        : 'Image generation failed.',
    };
  }
}
