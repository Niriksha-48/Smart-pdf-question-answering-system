import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

export class GeminiServiceError extends Error {
  statusCode: number;
  code: string;

  constructor(message: string, statusCode = 500, code = 'GEMINI_ERROR') {
    super(message);
    this.name = 'GeminiServiceError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export const CHAT_MODEL = 'gemini-3.1-flash-lite';
export const FALLBACK_CHAT_MODEL = 'gemini-4-hydrogen';
const EMBEDDING_MODEL = 'gemini-embedding-2';

export function getGeminiClient(timeoutMs = 28000): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new GeminiServiceError(
      'Gemini API key is missing. Set GEMINI_API_KEY in Settings > Secrets (or in your .env file when running locally).',
      503,
      'GEMINI_KEY_MISSING'
    );
  }

  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
      timeout: timeoutMs,
    },
  });
}

function getClient(): GoogleGenAI {
  return getGeminiClient(28000);
}

export function isGeminiConfigured(): boolean {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  return Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY');
}

function extractCleanErrorMessage(raw: string): string {
  try {
    const parsed = JSON.parse(raw) as { error?: { message?: string } };
    if (parsed?.error?.message) return parsed.error.message;
  } catch {
    const jsonStart = raw.indexOf('{');
    if (jsonStart !== -1) {
      try {
        const parsed = JSON.parse(raw.slice(jsonStart)) as { error?: { message?: string } };
        if (parsed?.error?.message) return parsed.error.message;
      } catch {
        // Ignore
      }
    }
  }
  return raw;
}

export function handleGeminiError(err: unknown): never {
  if (err instanceof GeminiServiceError) {
    throw err;
  }

  const rawMessage = err instanceof Error ? err.message : String(err);
  const message = extractCleanErrorMessage(rawMessage);
  const lower = rawMessage.toLowerCase();

  if (lower.includes('api_key_invalid') || lower.includes('api key not valid') || lower.includes('401')) {
    throw new GeminiServiceError(
      'The configured Gemini API key is invalid. Please check GEMINI_API_KEY in Settings > Secrets or your .env file.',
      401,
      'API_KEY_INVALID'
    );
  }
  if (lower.includes('permission_denied') || lower.includes('403')) {
    throw new GeminiServiceError(
      'Permission denied by Gemini API. Please verify your API key permissions in Settings > Secrets.',
      403,
      'PERMISSION_DENIED'
    );
  }
  if (lower.includes('resource_exhausted') || lower.includes('429') || lower.includes('quota')) {
    throw new GeminiServiceError(
      'Gemini API rate limit or quota exceeded. Please wait a few seconds and try again.',
      429,
      'RESOURCE_EXHAUSTED'
    );
  }
  if (lower.includes('503') || lower.includes('unavailable') || lower.includes('high demand')) {
    throw new GeminiServiceError(
      'Gemini AI service is temporarily experiencing high demand. Please retry in a few seconds.',
      503,
      'GEMINI_UNAVAILABLE'
    );
  }
  if (lower.includes('not_found') || lower.includes('404')) {
    throw new GeminiServiceError(
      `Gemini model unavailable or not found: ${message}`,
      502,
      'MODEL_NOT_FOUND'
    );
  }
  if (lower.includes('fetch') || lower.includes('network') || lower.includes('enotfound') || lower.includes('econnrefused') || lower.includes('timeout') || lower.includes('deadline') || lower.includes('abort')) {
    throw new GeminiServiceError(
      'Network or timeout error while connecting to the Gemini API. Please try again.',
      503,
      'GEMINI_UNAVAILABLE'
    );
  }

  throw new GeminiServiceError(`Gemini API request failed: ${message}`, 502, 'GEMINI_API_FAILURE');
}

function isTransientError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return (
    msg.includes('429') ||
    msg.includes('503') ||
    msg.includes('unavailable') ||
    msg.includes('high demand') ||
    msg.includes('resource_exhausted') ||
    msg.includes('timeout') ||
    msg.includes('deadline') ||
    msg.includes('temporarily') ||
    msg.includes('abort')
  );
}

export async function withRetry<T>(fn: () => Promise<T>, retries = 1): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (!isTransientError(err) || attempt === retries) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 450 * Math.pow(2, attempt)));
    }
  }
  return handleGeminiError(lastError);
}

export async function generateTextWithFallback(
  ai: GoogleGenAI,
  contents: Parameters<GoogleGenAI['models']['generateContent']>[0]['contents'],
  config?: Omit<NonNullable<Parameters<GoogleGenAI['models']['generateContent']>[0]['config']>, 'thinkingConfig'>
) {
  try {
    return await withRetry(
      () =>
        ai.models.generateContent({
          model: CHAT_MODEL,
          contents,
          config,
        }),
      0
    );
  } catch (err) {
    if (err instanceof GeminiServiceError && (err.statusCode === 503 || err.statusCode === 429)) {
      try {
        return await withRetry(
          () =>
            ai.models.generateContent({
              model: FALLBACK_CHAT_MODEL,
              contents,
              config: {
                ...config,
                thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              },
            }),
          0
        );
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 900));
        return await withRetry(
          () =>
            ai.models.generateContent({
              model: CHAT_MODEL,
              contents,
              config,
            }),
          0
        );
      }
    }
    throw err;
  }
}

export async function embedTexts(texts: string[], retries = 2): Promise<number[][]> {
  if (texts.length === 0) return [];
  const ai = getClient();

  const results: number[][] = new Array(texts.length);
  const concurrency = 6;
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < texts.length) {
      const idx = nextIndex++;
      const text = texts[idx];
      const response = await withRetry(
        () =>
          ai.models.embedContent({
            model: EMBEDDING_MODEL,
            contents: text,
          }),
        retries
      );

      const vector = response.embeddings?.[0]?.values;
      if (!vector || vector.length === 0) {
        throw new GeminiServiceError('Embedding service returned empty vector values.', 502, 'EMBEDDING_EMPTY');
      }
      results[idx] = vector;
    }
  }

  const workerCount = Math.min(concurrency, texts.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}

export interface RetrievedChunkContext {
  documentId: string;
  filename: string;
  pageNumber: number;
  content: string;
  score: number;
}

export interface ConversationTurn {
  role: 'user' | 'assistant';
  content: string;
}

export type AnswerMode = 'standard' | 'simple' | 'exam' | 'key_points';

function buildRagPromptAndInstruction(params: {
  question: string;
  retrievedChunks: RetrievedChunkContext[];
  history: ConversationTurn[];
  mode?: AnswerMode;
}) {
  const { question, retrievedChunks, history, mode = 'standard' } = params;

  const contextBlock = retrievedChunks
    .map(
      (chunk, idx) =>
        `[PASSAGE ${idx + 1}] Document: "${chunk.filename}" | Page: ${chunk.pageNumber} | Relevance: ${(chunk.score * 100).toFixed(1)}%\n${chunk.content}`
    )
    .join('\n\n---\n\n');

  const modeInstruction =
    mode === 'simple'
      ? 'Explain the answer in very simple, beginner-friendly English with clear everyday analogies where supported by the PDF.'
      : mode === 'exam'
      ? 'Format the answer in a well-structured, student-friendly exam-ready style (Introduction, Core Explanation, Key Points, and Example if present in the PDF, plus Conclusion if appropriate) without adding outside facts.'
      : mode === 'key_points'
      ? 'Extract and present the key points clearly as concise, well-organized bullet points strictly grounded in the retrieved passages.'
      : 'Adapt the answer format naturally to the question type: direct concise answers for factual questions, clear definitions for definition questions, structured sections (Introduction, Main Explanation, Important Points, Example from PDF if present, Conclusion) for long questions, a Markdown comparison table for comparison questions, and numbered steps for step-by-step questions.';

  const systemInstruction = `You are an accurate Academic PDF Question Answering Assistant.

STRICT GROUNDING RULES (NON-NEGOTIABLE):
1. Answer ONLY using the provided PDF passages below. Do NOT use outside general knowledge, assumptions, or training memory.
2. Prioritize factual accuracy over creativity. Never invent facts, figures, definitions, dates, names, formulas, or examples.
3. Read all provided passages carefully. If the passages explain or mention the asked topic—even briefly—synthesize an accurate, helpful answer strictly from those passages and cite the page numbers like (Page X) or (Document Name, Page X).
4. Only if NONE of the provided passages contain relevant facts to answer the question, respond with EXACTLY:
"I couldn't find sufficient information to answer this question in the uploaded PDF."
5. If the passages contain conflicting statements across sections or documents, explicitly point out the conflict and cite both pages instead of guessing.
6. Use clear, student-friendly English. ${modeInstruction}
7. Do NOT include a separate "Sources" list at the bottom of your response text because the UI renders a dedicated interactive Sources panel below your message.`;

  const historyLines = history
    .slice(-4)
    .map((t) => `${t.role === 'user' ? 'Student' : 'Assistant'}: ${t.content.slice(0, 600)}`)
    .join('\n');

  const prompt = `${historyLines ? `RECENT CONVERSATION CONTEXT:\n${historyLines}\n\n` : ''}RETRIEVED PDF PASSAGES:\n${contextBlock}\n\nCURRENT QUESTION:\n${question}`;

  return { prompt, systemInstruction };
}

export async function generateGroundedAnswer(params: {
  question: string;
  retrievedChunks: RetrievedChunkContext[];
  history: ConversationTurn[];
  mode?: AnswerMode;
}): Promise<string> {
  const ai = getClient();
  const { prompt, systemInstruction } = buildRagPromptAndInstruction(params);

  const response = await generateTextWithFallback(ai, prompt, { systemInstruction });

  const text = response.text?.trim();
  if (!text) {
    throw new GeminiServiceError('Gemini returned an empty response.', 502, 'EMPTY_RESPONSE');
  }
  return text;
}

export async function* generateGroundedAnswerStream(params: {
  question: string;
  retrievedChunks: RetrievedChunkContext[];
  history: ConversationTurn[];
  mode?: AnswerMode;
}): AsyncGenerator<string, void, unknown> {
  const ai = getClient();
  const { prompt, systemInstruction } = buildRagPromptAndInstruction(params);

  let yieldedAny = false;
  try {
    const stream = await ai.models.generateContentStream({
      model: CHAT_MODEL,
      contents: prompt,
      config: { systemInstruction },
    });

    for await (const chunk of stream) {
      if (chunk.text) {
        yieldedAny = true;
        yield chunk.text;
      }
    }
    return;
  } catch (err) {
    if (yieldedAny || !isTransientError(err)) {
      handleGeminiError(err);
    }
    await new Promise((resolve) => setTimeout(resolve, 350));
  }

  try {
    const fallbackStream = await ai.models.generateContentStream({
      model: FALLBACK_CHAT_MODEL,
      contents: prompt,
      config: {
        systemInstruction,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });
    for await (const chunk of fallbackStream) {
      if (chunk.text) {
        yield chunk.text;
      }
    }
    return;
  } catch (fallbackErr) {
    if (!isTransientError(fallbackErr)) {
      handleGeminiError(fallbackErr);
    }
  }

  try {
    await new Promise((resolve) => setTimeout(resolve, 900));
    const retryStream = await ai.models.generateContentStream({
      model: CHAT_MODEL,
      contents: prompt,
      config: { systemInstruction },
    });
    for await (const chunk of retryStream) {
      if (chunk.text) {
        yield chunk.text;
      }
    }
  } catch (retryErr) {
    handleGeminiError(retryErr);
  }
}

export async function summarizePdfContent(params: {
  documents: Array<{ filename: string; pageCount: number; excerpts: Array<{ pageNumber: number; content: string }> }>;
  detailLevel?: 'concise' | 'detailed';
}): Promise<string> {
  const ai = getClient();
  const { documents, detailLevel = 'detailed' } = params;

  const docText = documents
    .map((doc) => {
      const body = doc.excerpts.map((e) => `[Page ${e.pageNumber}] ${e.content}`).join('\n\n');
      return `=== DOCUMENT: ${doc.filename} (${doc.pageCount} pages) ===\n${body}`;
    })
    .join('\n\n');

  const response = await generateTextWithFallback(
    ai,
    `Summarize ONLY the following uploaded PDF content. Organize the summary cleanly with:\n- Document Overview\n- Main Topics & Chapter Highlights (cite Page numbers)\n- Key Takeaways for Exam Revision\n\nKeep the tone clear and student-friendly (${detailLevel}). Never invent details outside the text.\n\n${docText}`,
    {
      systemInstruction:
        'You summarize uploaded study PDFs accurately using strictly the provided text and cite page numbers.',
    }
  );

  const text = response.text?.trim();
  if (!text) {
    throw new GeminiServiceError('Failed to generate summary from Gemini.', 502, 'EMPTY_SUMMARY');
  }
  return text;
}

export async function generateImportantQuestionsFromContent(params: {
  documents: Array<{ filename: string; excerpts: Array<{ pageNumber: number; content: string }> }>;
  mode?: 'exam_questions' | 'key_points';
}): Promise<string> {
  const ai = getClient();
  const { documents, mode = 'exam_questions' } = params;

  const docText = documents
    .map((doc) => {
      const body = doc.excerpts.map((e) => `[Page ${e.pageNumber}] ${e.content}`).join('\n\n');
      return `=== DOCUMENT: ${doc.filename} ===\n${body}`;
    })
    .join('\n\n');

  const prompt =
    mode === 'key_points'
      ? `Extract the most important key points, definitions, formulas, and core concepts from the uploaded PDF content below. Group them logically by topic and cite the page numbers (e.g., Page 3). Use strictly the provided text.\n\n${docText}`
      : `Based strictly on the uploaded PDF content below, generate important study and exam preparation questions along with concise model answers grounded in the text (citing page numbers).\n\nInclude:\n1. Short-Answer Questions (2–3 marks style)\n2. Long-Answer / Conceptual Questions (5–10 marks style)\n3. Quick Revision Checkpoints\n\nDo not invent topics not present in the document.\n\n${docText}`;

  const response = await generateTextWithFallback(ai, prompt, {
    systemInstruction:
      'You are an academic study assistant creating exam-relevant questions or key points strictly from the uploaded PDF content.',
  });

  const text = response.text?.trim();
  if (!text) {
    throw new GeminiServiceError('Gemini returned an empty response.', 502, 'EMPTY_RESPONSE');
  }
  return text;
}

export async function generateSuggestedQuestions(filename: string, sampleText: string): Promise<string[]> {
  if (!isGeminiConfigured() || !sampleText.trim()) return [];
  const ai = getClient();

  try {
    const response = await generateTextWithFallback(
      ai,
      `Based strictly on the following excerpt from "${filename}", generate 4 specific, helpful questions a college student could ask about this document.\n\nExcerpt:\n${sampleText.slice(0, 5000)}`,
      {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
        },
      }
    );
    const parsed = JSON.parse((response.text ?? '[]').trim());
    return Array.isArray(parsed) ? parsed.filter((q): q is string => typeof q === 'string').slice(0, 4) : [];
  } catch {
    return [];
  }
}

export async function ocrScannedPdfWithGemini(pdfBuffer: Buffer, filename: string): Promise<Array<{ pageNumber: number; text: string }>> {
  const ai = getClient();

  if (pdfBuffer.length > 18 * 1024 * 1024) {
    throw new GeminiServiceError(
      'Scanned PDF is too large for automatic OCR (limit 18 MB). Please upload a smaller PDF or a text-searchable PDF.',
      413,
      'OCR_FILE_TOO_LARGE'
    );
  }

  const response = await generateTextWithFallback(
    ai,
    {
      parts: [
        {
          inlineData: {
            mimeType: 'application/pdf',
            data: pdfBuffer.toString('base64'),
          },
        },
        {
          text: `Extract all readable text from every page of this PDF ("${filename}").
Rules:
- Preserve headings, paragraphs, bullet lists, and format tables cleanly using Markdown tables.
- Preserve Greek letters, special symbols, subscripts, superscripts, scientific notation, and mathematical equations using standard LaTeX ($...$ or $$...$$) where appropriate.
- If a page contains diagrams, charts, or flowcharts with labels, also briefly note "[Diagram/Figure labels: ...]" on that page.
Return a JSON array where each element has "pageNumber" (1-indexed integer) and "text" (the extracted text on that page). If no readable text exists on any page, return an empty array [].`,
        },
      ],
    },
    {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            pageNumber: { type: Type.INTEGER },
            text: { type: Type.STRING },
          },
          required: ['pageNumber', 'text'],
        },
      },
    }
  );

  const parsed = JSON.parse((response.text ?? '[]').trim());
  if (!Array.isArray(parsed)) return [];
  return parsed
    .filter((p) => p && typeof p.pageNumber === 'number' && typeof p.text === 'string' && p.text.trim().length > 0)
    .map((p) => ({ pageNumber: p.pageNumber, text: p.text.trim() }));
}
