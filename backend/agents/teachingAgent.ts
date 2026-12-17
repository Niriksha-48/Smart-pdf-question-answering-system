import { Type } from '@google/genai';
import {
  AnswerMode,
  ConversationTurn,
  generateTextWithFallback,
  getGeminiClient,
  isGeminiConfigured,
} from '../services/gemini.js';
import { PdfFinding, TeachingFinding } from './types.js';

/**
 * Agent 3: Teaching and Simplification Agent
 * Explains academic, scientific, or technical topics in beginner-friendly language,
 * creates analogies, scaffolds step-by-step explanations, and supports exam prep.
 */
export async function runTeachingAgent(params: {
  question: string;
  mode: AnswerMode;
  difficultyLevel?: 'beginner' | 'intermediate' | 'advanced';
  pdfFinding: PdfFinding;
  history: ConversationTurn[];
}): Promise<TeachingFinding> {
  const { question, mode, difficultyLevel = 'beginner', pdfFinding, history } = params;

  const explanationStyle: TeachingFinding['explanationStyle'] =
    mode === 'exam' || /\b(exam|marks|viva|test\s+prep|revision)\b/i.test(question)
      ? 'exam_prep'
      : /\b(analog(?:y|ies)|real[- ]world\s+example|metaphor)\b/i.test(question)
      ? 'analogy'
      : /\b(step[- ]by[- ]step|step\s+by\s+step|walk\s+me\s+through)\b/i.test(question)
      ? 'step_by_step'
      : 'beginner';

  if (!isGeminiConfigured()) {
    return {
      executed: false,
      explanationStyle,
      difficultyLevel,
      simplifiedConceptSummary: '',
      analogies: [],
      keyTakeaways: [],
      summaryNote: 'Gemini unavailable for teaching scaffold.',
    };
  }

  const pdfContext = pdfFinding.chunks
    .slice(0, 6)
    .map((c) => `[${c.filename} | Page ${c.pageNumber}]\n${c.content.slice(0, 700)}`)
    .join('\n\n---\n\n');

  const priorAssistant = [...history].reverse().find((h) => h.role === 'assistant')?.content.slice(0, 1200) || '';

  const ai = getGeminiClient(22000);

  try {
    const response = await generateTextWithFallback(
      ai,
      `You are Agent 3 (Teaching and Simplification Agent).
Your job is to break down complex academic, technical, or textbook concepts so a student understands them intuitively and accurately.

USER REQUEST:
${question}

TARGET STYLE: ${explanationStyle}
TARGET LEVEL: ${difficultyLevel}
${pdfContext ? `\nSOURCE PDF MATERIAL (stay faithful to these facts and page context):\n${pdfContext}\n` : ''}
${priorAssistant ? `\nPREVIOUS ASSISTANT EXPLANATION TO BUILD UPON OR SIMPLIFY:\n${priorAssistant}\n` : ''}

Instructions:
- Translate heavy jargon into crystal-clear everyday language without losing technical accuracy.
- Include 1–2 concrete, intuitive real-world analogies when helpful.
- Extract 3–5 concise key takeaways (or exam-ready revision points if style is exam_prep).
- NEVER draw ASCII art, Unicode box-drawing diagrams, or plain-text node/arrow trees.`,
      {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            simplifiedConceptSummary: { type: Type.STRING },
            analogies: { type: Type.ARRAY, items: { type: Type.STRING } },
            keyTakeaways: { type: Type.ARRAY, items: { type: Type.STRING } },
          },
          required: ['simplifiedConceptSummary', 'analogies', 'keyTakeaways'],
        },
      }
    );

    const parsed = JSON.parse((response.text ?? '{}').trim()) as {
      simplifiedConceptSummary?: string;
      analogies?: string[];
      keyTakeaways?: string[];
    };

    const simplifiedConceptSummary = (parsed.simplifiedConceptSummary || '').trim();
    const analogies = Array.isArray(parsed.analogies) ? parsed.analogies.filter(Boolean).slice(0, 3) : [];
    const keyTakeaways = Array.isArray(parsed.keyTakeaways) ? parsed.keyTakeaways.filter(Boolean).slice(0, 6) : [];

    return {
      executed: true,
      explanationStyle,
      difficultyLevel,
      simplifiedConceptSummary,
      analogies,
      keyTakeaways,
      summaryNote: `Prepared ${explanationStyle.replace(/_/g, ' ')} teaching guide (${difficultyLevel} level).`,
    };
  } catch {
    return {
      executed: false,
      explanationStyle,
      difficultyLevel,
      simplifiedConceptSummary: '',
      analogies: [],
      keyTakeaways: [],
      summaryNote: 'Teaching simplification skipped due to transient API error.',
    };
  }
}
