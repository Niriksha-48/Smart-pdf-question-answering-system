import fs from 'fs';
import path from 'path';
import { ConversationTurn, getGeminiClient, isGeminiConfigured } from '../services/gemini.js';
import { generateDiagramVisual } from '../services/diagramGenerator.js';
import { generateGraphVisual } from '../services/graphGenerator.js';
import { generateId } from '../services/pdfProcessor.js';
import {
  GeneratedImageMeta,
  GeneratedImageVisualArtifact,
  GraphErrorVisualArtifact,
  ImageErrorVisualArtifact,
  ImageGenerationFinding,
  MathFinding,
  PdfFinding,
  VisualArtifact,
  VisualIntentKind,
} from './types.js';

const DEFAULT_STANDARD_IMAGE_MODEL = 'gemini-3.1-flash-lite-image';
const HIGH_RES_IMAGE_MODEL = 'gemini-nano-banana-3';

export function getConfiguredImageModel(wantsHighRes = false): string {
  const envOverride = process.env.GEMINI_IMAGE_MODEL?.trim();
  if (envOverride && !wantsHighRes) return envOverride;
  return wantsHighRes ? HIGH_RES_IMAGE_MODEL : DEFAULT_STANDARD_IMAGE_MODEL;
}

function selectAspectRatio(prompt: string): '1:1' | '16:9' | '9:16' | '4:3' | '3:4' {
  const lower = prompt.toLowerCase();
  if (/\b(16:9|widescreen|banner|landscape|wallpaper|panorama|solar\s+system)\b/.test(lower)) return '16:9';
  if (/\b(9:16|portrait|vertical|mobile|phone\s+wallpaper|story)\b/.test(lower)) return '9:16';
  if (/\b(4:3|presentation|slide|scientific|educational|anatomy|cross[- ]section|diagram|illustration)\b/.test(lower)) return '4:3';
  if (/\b(3:4|poster|book\s+cover)\b/.test(lower)) return '3:4';
  return '1:1';
}

function cleanImagePrompt(rawQuestion: string): string {
  return (
    rawQuestion
      .replace(
        /^(?:please\s+)?(?:can\s+you\s+)?(?:generate|create|draw|make|give\s+me|show\s+me|design|render|produce|paint|sketch)\s+(?:me\s+)?(?:an?\s+)?(?:realistic\s+|detailed\s+|high[- ]res(?:olution)?\s+|educational\s+|scientific\s+)?(?:image|picture|illustration|artwork|poster|icon|logo|photo|photograph|rendering|scene)\s+(?:of|for|showing|depicting|about)?\s*/i,
        ''
      )
      .trim() || rawQuestion.trim()
  );
}

/**
 * Enhances raw user image prompts with clean visual composition cues for educational,
 * scientific, object, or general illustrations without altering the requested subject.
 */
function buildEnhancedImagePrompt(question: string, pdfFinding?: PdfFinding): string {
  const subject = cleanImagePrompt(question);
  const lower = question.toLowerCase();

  let styleGuidance = '';
  if (/\b(scientific|anatomy|biology|cell|molecule|atom|volcano|solar\s+system|earth\s+layers|ecosystem|physics|chemistry|optics|cross[- ]section)\b/.test(lower)) {
    styleGuidance =
      'Clean, accurate scientific textbook illustration on a crisp neutral background, sharp vector-like clarity, balanced studio lighting, clearly distinguished anatomical or physical parts.';
  } else if (/\b(educational|diagram|infographic|classroom|learning|how\s+.*\s+works|historical|geography)\b/.test(lower)) {
    styleGuidance =
      'Clear, well-structured educational illustration with crisp details, cohesive color palette, uncluttered composition, and easy-to-distinguish visual components.';
  } else if (/\b(object|product|device|instrument|machine|tool|microscope|telescope|robot|car|camera|watch)\b/.test(lower)) {
    styleGuidance =
      'Clean studio-lit visual rendering of the object with sharp details, realistic materials, and clean background separation.';
  }

  let prompt = styleGuidance ? `${subject}. ${styleGuidance}` : subject;

  if (pdfFinding?.executed && pdfFinding.chunks.length > 0) {
    const snippet = pdfFinding.chunks[0].content.slice(0, 320).replace(/\s+/g, ' ');
    prompt = `${prompt} Grounded context from "${pdfFinding.chunks[0].filename}": ${snippet}`;
  }

  return prompt;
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
  return rawMsg.replace(/\s+/g, ' ').trim().slice(0, 220);
}

function parseRetryAfterSeconds(rawMsg: string): number | undefined {
  const match = rawMsg.match(/retry\s+(?:in|after)\s+(\d+(?:\.\d+)?)\s*s/i);
  if (match) {
    const sec = Math.ceil(Number(match[1]));
    if (Number.isFinite(sec) && sec > 0 && sec <= 120) return sec;
  }
  return undefined;
}

/**
 * Decides whether a labeled SVG illustration or Mermaid diagram is an appropriate,
 * genuinely helpful visual alternative when raster AI image generation is unavailable.
 * Returns null for purely photorealistic/artistic requests (e.g. portraits, DSLR photos, oil paintings)
 * where a vector diagram would feel forced.
 */
function determineAlternativeVisualFormat(question: string): 'svg' | 'mermaid' | null {
  const q = question.toLowerCase();

  const isEducationalOrStructured =
    /\b(diagram|illustration|educational|scientific|anatomy|biology|chemistry|physics|astronomy|geography|geology|cross[- ]section|layers?|cycle|heart|cell|dna|atom|molecule|volcano|solar\s+system|planet|earth|water\s+cycle|photosynthesis|ecosystem|food\s+chain|circuit|computer|cpu|motherboard|engine|machine|microscope|telescope|structure|parts?\s+of|how\s+.*\s+works|flowchart|workflow|architecture|network|tree|graph|algorithm|uml|er\s+diagram|timeline|hierarchy|lifecycle|process|steps|pipeline|compare|comparison|pdf|document|chapter)\b/i.test(
      q
    );

  const isPurePhotoOrFineArt =
    /\b(photorealistic|hyperrealistic|realistic\s+(?:photo|picture|image|scene|painting)|photograph|selfie|headshot|portrait|candid\s+photo|dslr|bokeh|cinematic\s+still|oil\s+painting|watercolor\s+painting|anime\s+character|fashion\s+photo|street\s+photography|cute\s+(?:cat|dog|puppy|kitten|animal|pet)|sunset\s+over|beautiful\s+(?:garden|landscape|forest|beach))\b/i.test(
      q
    );

  if (isPurePhotoOrFineArt && !isEducationalOrStructured) {
    return null;
  }

  const prefersMermaid =
    /\b(flowchart|flow\s+chart|workflow|process\s+flow|pipeline|lifecycle|architecture|microservices|network\s+topology|uml|sequence|class\s+diagram|state\s+machine|er\s+diagram|entity[- ]relationship|binary\s+tree|data\s+structure|algorithm|hierarchy|org\s+chart|decision\s+tree|roadmap|steps\s+of)\b/i.test(
      q
    );

  if (prefersMermaid) {
    return 'mermaid';
  }

  return 'svg';
}

function classifyImageApiError(rawMsg: string, model: string): {
  statusCode: number;
  errorCode: ImageErrorVisualArtifact['errorCode'];
  requiresPaidKey: boolean;
  retryAfterSeconds?: number;
  userMessage: string;
  summaryNote: string;
} {
  const cleanMsg = extractCleanApiError(rawMsg);
  const lower = rawMsg.toLowerCase();
  const retryAfterSeconds = parseRetryAfterSeconds(rawMsg);

  const isZeroFreeTierQuota =
    lower.includes('limit: 0') ||
    lower.includes('free tier') ||
    lower.includes('billing') ||
    lower.includes('paid');

  const isRateOrQuota429 =
    lower.includes('429') ||
    lower.includes('resource_exhausted') ||
    lower.includes('rate limit') ||
    lower.includes('quota');

  if (lower.includes('api_key_invalid') || lower.includes('api key not valid') || lower.includes('401')) {
    return {
      statusCode: 401,
      errorCode: 'KEY_INVALID',
      requiresPaidKey: false,
      userMessage:
        'AI image generation could not run because the configured Gemini API key appears invalid. Please check GEMINI_API_KEY in Settings > Secrets (or your local .env file).',
      summaryNote: 'Gemini API key invalid.',
    };
  }

  if (isZeroFreeTierQuota || lower.includes('permission_denied') || lower.includes('403')) {
    return {
      statusCode: 429,
      errorCode: 'QUOTA_EXCEEDED',
      requiresPaidKey: true,
      userMessage:
        'AI image generation isn’t available on the current Gemini API plan (HTTP 429 quota/billing limit), so no raster image was generated. All other features—text Q&A, PDF analysis, math plotting, and diagrams—continue working normally without a paid key.',
      summaryNote: 'HTTP 429: Image generation quota unavailable on current key.',
    };
  }

  if (isRateOrQuota429) {
    const waitHint = retryAfterSeconds
      ? ` Please wait about ${retryAfterSeconds} seconds before clicking Retry.`
      : ' Please wait a moment before clicking Retry.';
    return {
      statusCode: 429,
      errorCode: 'RATE_LIMITED',
      requiresPaidKey: false,
      retryAfterSeconds,
      userMessage: `AI image generation temporarily reached its rate limit (HTTP 429), so no raster image was generated and automatic retries were skipped.${waitHint}`,
      summaryNote: 'HTTP 429: Temporary image generation rate limit reached.',
    };
  }

  return {
    statusCode: 502,
    errorCode: 'MODEL_ERROR',
    requiresPaidKey: false,
    userMessage: `AI image generation (${model}) could not complete right now (${cleanMsg}), so no raster image was generated. You can try again with the Retry button.`,
    summaryNote: `Image generation failed (${model}).`,
  };
}

function buildErrorArtifact(params: {
  question: string;
  model: string;
  statusCode: number;
  errorCode: ImageErrorVisualArtifact['errorCode'];
  errorMessage: string;
  requiresPaidKey?: boolean;
  retryAfterSeconds?: number;
  hasAlternativeVisual?: boolean;
  alternativeFormat?: 'svg' | 'mermaid';
}): ImageErrorVisualArtifact {
  const displayPrompt = cleanImagePrompt(params.question);
  return {
    id: generateId(),
    kind: 'image_error',
    title: displayPrompt.slice(0, 80) || 'Image Generation',
    prompt: displayPrompt,
    model: params.model,
    statusCode: params.statusCode,
    errorCode: params.errorCode,
    errorMessage: params.errorMessage,
    requiresPaidKey: params.requiresPaidKey,
    retryAfterSeconds: params.retryAfterSeconds,
    hasAlternativeVisual: params.hasAlternativeVisual,
    alternativeFormat: params.alternativeFormat,
  };
}

async function runNativeRasterImageGeneration(params: {
  question: string;
  uploadsDir: string;
  pdfFinding?: PdfFinding;
  history?: ConversationTurn[];
  allowAlternativeVisual?: boolean;
}): Promise<ImageGenerationFinding> {
  const { question, uploadsDir, pdfFinding, history = [], allowAlternativeVisual = true } = params;
  const wantsHighRes = /\b(2k|4k|high[- ]?res(?:olution)?|ultra\s+hd|transparent|cutout)\b/i.test(question);
  const primaryModel = getConfiguredImageModel(wantsHighRes);

  if (!isGeminiConfigured()) {
    const errorMessage =
      'AI image generation requires GEMINI_API_KEY in backend environment variables (Settings > Secrets or your local .env file), so no image was generated.';
    const errorArtifact = buildErrorArtifact({
      question,
      model: primaryModel,
      statusCode: 503,
      errorCode: 'KEY_MISSING',
      errorMessage,
      requiresPaidKey: false,
    });
    return {
      executed: true,
      generated: false,
      visualType: 'image',
      images: [],
      visuals: [errorArtifact],
      errorMessage,
      errorCode: 'KEY_MISSING',
      statusCode: 503,
      requiresPaidKey: false,
      summaryNote: 'GEMINI_API_KEY missing for image generation.',
    };
  }

  const prompt = buildEnhancedImagePrompt(question, pdfFinding);
  const aspectRatio = selectAspectRatio(question);
  const ai = getGeminiClient(60000);

  const attemptModel = async (modelName: string) => {
    const isNanoBanana3 = modelName === HIGH_RES_IMAGE_MODEL;
    return ai.interactions.create(
      {
        model: modelName,
        input: prompt,
        response_format: {
          type: 'image',
          aspect_ratio: aspectRatio,
          ...(isNanoBanana3 ? { image_size: /\b4k\b/i.test(question) ? '4K' : /\b2k\b/i.test(question) ? '2K' : '1K' } : {}),
        },
        store: false,
      },
      { maxRetries: 0 }
    );
  };

  let interaction: Awaited<ReturnType<typeof attemptModel>> | null = null;
  let usedModel = primaryModel;
  let lastError: unknown = null;

  // Make a single call without automatic retries on HTTP 429 or quota/billing errors.
  // Only fall back once if the configured model alias itself returns 404/NOT_FOUND.
  try {
    interaction = await attemptModel(usedModel);
  } catch (err) {
    lastError = err;
    const rawMsg = err instanceof Error ? err.message : String(err);
    const lower = rawMsg.toLowerCase();
    const isModelAliasNotFound =
      (lower.includes('not_found') || lower.includes('404')) &&
      !lower.includes('429') &&
      !lower.includes('quota') &&
      !lower.includes('billing') &&
      !lower.includes('rate limit');

    if (isModelAliasNotFound) {
      usedModel = usedModel === DEFAULT_STANDARD_IMAGE_MODEL ? HIGH_RES_IMAGE_MODEL : DEFAULT_STANDARD_IMAGE_MODEL;
      try {
        interaction = await attemptModel(usedModel);
        lastError = null;
      } catch (fallbackErr) {
        lastError = fallbackErr;
      }
    }
  }

  if (lastError || !interaction) {
    const rawMsg = lastError instanceof Error ? lastError.message : String(lastError || 'Unknown image API error');
    const classified = classifyImageApiError(rawMsg, usedModel);

    // Whenever appropriate (educational, scientific, conceptual, structural, or process requests),
    // automatically provide a helpful labeled SVG illustration or Mermaid diagram using the free-tier text model
    // while transparently keeping `generated: false` so we NEVER claim an AI raster image was generated.
    const visuals: VisualArtifact[] = [];
    let alternativeArtifact: VisualArtifact | null = null;
    let alternativeFormat: 'svg' | 'mermaid' | undefined;
    let alternativeHint: string | undefined;

    if (
      allowAlternativeVisual &&
      classified.errorCode !== 'KEY_MISSING' &&
      classified.errorCode !== 'KEY_INVALID'
    ) {
      const preferredAlt = determineAlternativeVisualFormat(question);
      if (preferredAlt) {
        try {
          const referencesPriorContext = /\b(this|that|above|previous|it|same)\b/i.test(question);
          const altResult = await generateDiagramVisual({
            question,
            pdfFinding,
            history: referencesPriorContext ? history : [],
            preferredFormatOverride: preferredAlt,
            fallbackSubtitlePrefix:
              preferredAlt === 'svg'
                ? 'Alternative Labeled SVG Illustration'
                : 'Alternative Mermaid Diagram',
          });
          if (altResult.artifact) {
            alternativeArtifact = altResult.artifact;
            alternativeFormat = altResult.artifact.diagramFormat;
            alternativeHint = altResult.explanationHint;
          }
        } catch {
          // Non-fatal: still return the friendly error card cleanly
        }
      }
    }

    const friendlyMessage = alternativeFormat
      ? `${classified.userMessage} As a helpful alternative, I created a ${
          alternativeFormat === 'svg' ? 'labeled SVG illustration' : 'Mermaid diagram'
        } below.`
      : classified.userMessage;

    const errorArtifact = buildErrorArtifact({
      question,
      model: usedModel,
      statusCode: classified.statusCode,
      errorCode: classified.errorCode,
      errorMessage: friendlyMessage,
      requiresPaidKey: classified.requiresPaidKey,
      retryAfterSeconds: classified.retryAfterSeconds,
      hasAlternativeVisual: Boolean(alternativeArtifact),
      alternativeFormat,
    });

    visuals.push(errorArtifact);
    if (alternativeArtifact) {
      visuals.push(alternativeArtifact);
    }

    return {
      executed: true,
      generated: false,
      visualType: 'image',
      images: [],
      visuals,
      explanationHint: alternativeHint,
      errorMessage: friendlyMessage,
      errorCode: classified.errorCode,
      statusCode: classified.statusCode,
      requiresPaidKey: classified.requiresPaidKey,
      retryAfterSeconds: classified.retryAfterSeconds,
      hasAlternativeVisual: Boolean(alternativeArtifact),
      alternativeFormat,
      summaryNote: alternativeFormat
        ? `Image API HTTP ${classified.statusCode} — provided ${
            alternativeFormat === 'svg' ? 'labeled SVG illustration' : 'Mermaid diagram'
          } alternative.`
        : classified.summaryNote,
    };
  }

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
      model: usedModel,
    });

    const visualItem: GeneratedImageVisualArtifact = {
      id,
      kind: 'image',
      title: displayPrompt.slice(0, 80),
      prompt: displayPrompt,
      url,
      mimeType: canonicalMime,
      aspectRatio,
      model: usedModel,
    };
    visuals.push(visualItem);
  }

  if (generatedImages.length === 0) {
    const errorMessage =
      'The image model finished without returning an image payload. Please rephrase your request or click Retry.';
    const errorArtifact = buildErrorArtifact({
      question,
      model: usedModel,
      statusCode: 502,
      errorCode: 'MODEL_ERROR',
      errorMessage,
    });
    return {
      executed: true,
      generated: false,
      visualType: 'image',
      images: [],
      visuals: [errorArtifact],
      errorMessage,
      errorCode: 'MODEL_ERROR',
      statusCode: 502,
      summaryNote: 'No image payload returned by Gemini image model.',
    };
  }

  return {
    executed: true,
    generated: true,
    visualType: 'image',
    images: generatedImages,
    visuals,
    explanationHint: `Generated ${generatedImages.length} image(s) for "${cleanImagePrompt(question)}" using ${usedModel}.`,
    summaryNote: `Generated ${generatedImages.length} image(s) using ${usedModel} (${aspectRatio}).`,
  };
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
  allowAlternativeVisual?: boolean;
}): Promise<ImageGenerationFinding> {
  const {
    question,
    uploadsDir,
    visualType = 'image',
    pdfFinding,
    mathFinding,
    history = [],
    allowAlternativeVisual = true,
  } = params;

  if (visualType === 'graph') {
    const graphRes = await generateGraphVisual({
      question,
      pdfFinding,
      mathFinding,
      history,
    });
    if (!graphRes.artifact) {
      const errMsg =
        graphRes.errorMessage ||
        'Could not parse a valid mathematical function or dataset to plot. Please enter an explicit equation such as y = x² - 4, y = 2x + 3, or y = sin(x).';
      const graphErrArtifact: GraphErrorVisualArtifact = {
        id: generateId(),
        kind: 'graph_error',
        title: 'Graph Plotting Error',
        equation: question.slice(0, 120),
        errorMessage: errMsg,
      };
      return {
        executed: true,
        generated: false,
        visualType: 'graph',
        images: [],
        visuals: [graphErrArtifact],
        errorMessage: errMsg,
        summaryNote: 'Graph generation failed — returned error notice.',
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

  return runNativeRasterImageGeneration({
    question,
    uploadsDir,
    pdfFinding,
    history,
    allowAlternativeVisual,
  });
}
