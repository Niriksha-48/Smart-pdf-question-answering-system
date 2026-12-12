import { Type } from '@google/genai';
import {
  ConversationTurn,
  generateTextWithFallback,
  getGeminiClient,
  isGeminiConfigured,
} from '../services/gemini.js';
import { CodingFinding, PdfFinding, VisionFinding } from './types.js';

function inferCodingTaskType(question: string): CodingFinding['taskType'] {
  if (/\b(debug|bug|fix|error|exception|traceback|stack\s*trace|not\s+working|crash|broken|fails?|issue)\b/i.test(question)) {
    return 'debugging';
  }
  if (/\b(refactor|optimi[sz]e|clean\s+up|improve|best\s+practice)\b/i.test(question)) {
    return 'refactoring';
  }
  if (/\b(architecture|project\s+structure|folder\s+structure|design\s+pattern|system\s+design)\b/i.test(question)) {
    return 'architecture';
  }
  if (/\b(explain|what\s+does|how\s+does|difference\s+between|what\s+is)\b/i.test(question) && !/\b(write|create|build|implement|code\s+for|program\s+to)\b/i.test(question)) {
    return 'explanation';
  }
  return 'generation';
}

function inferProgrammingLanguage(question: string): string {
  const match = question.match(
    /\b(python|typescript|javascript|react|node\.js|java|c\+\+|cpp|c#|csharp|golang|go|rust|sql|html|css|bash|shell|php|ruby|kotlin|swift|c\s+program)\b/i
  );
  if (!match) return 'auto';
  const raw = match[1].toLowerCase();
  if (raw === 'c program') return 'c';
  if (raw === 'cpp') return 'c++';
  if (raw === 'csharp') return 'c#';
  if (raw === 'golang') return 'go';
  return raw;
}

/**
 * Agent 7: Coding Agent
 * Handles code generation, debugging, multi-language software engineering,
 * project structure guidance, and time/space complexity analysis.
 */
export async function runCodingAgent(params: {
  question: string;
  history: ConversationTurn[];
  pdfFinding: PdfFinding;
  visionFinding?: VisionFinding;
}): Promise<CodingFinding> {
  const { question, history, pdfFinding, visionFinding } = params;
  const taskType = inferCodingTaskType(question);
  const language = inferProgrammingLanguage(question);

  if (!isGeminiConfigured()) {
    return {
      executed: false,
      taskType,
      language,
      solutionSummary: '',
      codeSnippets: [],
      debuggingNotes: [],
      summaryNote: 'Gemini unavailable for code synthesis.',
    };
  }

  const pdfContext = pdfFinding.chunks
    .slice(0, 4)
    .map((c) => `[${c.filename} | p.${c.pageNumber}]\n${c.content.slice(0, 600)}`)
    .join('\n\n');

  const visionContext =
    visionFinding && visionFinding.visualsFound
      ? visionFinding.items.map((v) => `${v.visualType}: ${v.labelsAndText.join(' ')} — ${v.explanation}`).join('\n')
      : '';

  const recentHistory = history
    .slice(-4)
    .map((h) => `${h.role === 'user' ? 'User' : 'Assistant'}: ${h.content.slice(0, 900)}`)
    .join('\n\n');

  const ai = getGeminiClient(25000);

  try {
    const response = await generateTextWithFallback(
      ai,
      `You are Agent 7 (Coding Agent), a senior software engineer supporting Python, Java, JavaScript/TypeScript, C, C++, HTML/CSS, SQL, React, Node.js, and algorithms.

USER CODING REQUEST:
${question}

TASK TYPE: ${taskType}
DETECTED LANGUAGE: ${language}
${recentHistory ? `\nCONVERSATION CONTEXT:\n${recentHistory}\n` : ''}
${pdfContext ? `\nRELATED PDF CODE/DOCS:\n${pdfContext}\n` : ''}
${visionContext ? `\nCODE SCREENSHOT / VISUAL TRANSCRIPTION:\n${visionContext}\n` : ''}

Instructions:
1. Write clean, idiomatic, bug-free, complete runnable code using modern best practices (never leave placeholder TODOs or broken imports).
2. If debugging, pinpoint the exact root cause, explain why it fails, and provide the corrected code.
3. Include realistic edge-case handling and brief time/space complexity notes when relevant.`,
      {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            language: { type: Type.STRING },
            solutionSummary: { type: Type.STRING },
            codeSnippets: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  language: { type: Type.STRING },
                  code: { type: Type.STRING },
                },
                required: ['title', 'language', 'code'],
              },
            },
            debuggingNotes: { type: Type.ARRAY, items: { type: Type.STRING } },
            complexityNote: { type: Type.STRING },
          },
          required: ['language', 'solutionSummary', 'codeSnippets', 'debuggingNotes'],
        },
      }
    );

    const parsed = JSON.parse((response.text ?? '{}').trim()) as {
      language?: string;
      solutionSummary?: string;
      codeSnippets?: Array<{ title: string; language: string; code: string }>;
      debuggingNotes?: string[];
      complexityNote?: string;
    };

    const snippets = Array.isArray(parsed.codeSnippets) ? parsed.codeSnippets.slice(0, 4) : [];
    const resolvedLang = parsed.language || language;

    return {
      executed: true,
      taskType,
      language: resolvedLang,
      solutionSummary: (parsed.solutionSummary || '').trim(),
      codeSnippets: snippets,
      debuggingNotes: Array.isArray(parsed.debuggingNotes) ? parsed.debuggingNotes.filter(Boolean).slice(0, 5) : [],
      complexityNote: parsed.complexityNote?.trim() || undefined,
      summaryNote: `Prepared ${taskType} output${resolvedLang !== 'auto' ? ` (${resolvedLang})` : ''} with ${snippets.length} code block(s).`,
    };
  } catch {
    return {
      executed: false,
      taskType,
      language,
      solutionSummary: '',
      codeSnippets: [],
      debuggingNotes: [],
      summaryNote: 'Coding specialist encountered a transient error; handing off to Reasoning Agent.',
    };
  }
}
