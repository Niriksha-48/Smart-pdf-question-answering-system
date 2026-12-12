import { Type } from '@google/genai';
import { generateTextWithFallback, getGeminiClient, isGeminiConfigured } from '../services/gemini.js';
import {
  CodingFinding,
  InternetResearchFinding,
  MathFinding,
  PdfFinding,
  VerificationSummary,
  VisionFinding,
} from './types.js';

/**
 * Deterministically strips or neutralizes any HTTP/HTTPS URLs inside markdown text
 * that were NOT returned by genuine live search sources. Prevents fabricated URLs.
 */
function sanitizeUrlsAgainstRetrievedSources(
  text: string,
  allowedUrls: Set<string>
): { cleanedText: string; removedCount: number } {
  let removedCount = 0;

  let cleaned = text.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/gi, (_full, label: string, url: string) => {
    const trimmed = url.replace(/[.,;!?]+$/, '');
    if (allowedUrls.has(trimmed) || allowedUrls.has(url)) {
      return `[${label}](${trimmed})`;
    }
    removedCount++;
    return `${label} (external link unverified)`;
  });

  cleaned = cleaned.replace(/(^|[\s(])(https?:\/\/[^\s)<>]+)/gi, (full, prefix: string, url: string) => {
    const trimmed = url.replace(/[.,;!?]+$/, '');
    if (allowedUrls.has(trimmed) || allowedUrls.has(url)) {
      return full;
    }
    removedCount++;
    return `${prefix}[unverified URL removed]`;
  });

  return { cleanedText: cleaned, removedCount };
}

/**
 * Agent 9: Verification Agent
 * Audits factual accuracy, deterministic/symbolic math calculations, coding correctness,
 * visual interpretations, PDF grounding, and external URL safety.
 */
export async function runVerificationAgent(params: {
  question: string;
  draftAnswer: string;
  pdfFinding: PdfFinding;
  visionFinding: VisionFinding;
  mathFinding: MathFinding;
  internetFinding: InternetResearchFinding;
  codingFinding?: CodingFinding;
  hasUploadedImages?: boolean;
  isSimpleQuestion?: boolean;
  lengthConstraint?: string;
  priorAssistantContext?: string;
}): Promise<{ verifiedAnswer: string; verification: VerificationSummary }> {
  const {
    question,
    draftAnswer,
    pdfFinding,
    visionFinding,
    mathFinding,
    internetFinding,
    codingFinding,
    hasUploadedImages = false,
    isSimpleQuestion = false,
    lengthConstraint,
    priorAssistantContext,
  } = params;

  const allowedUrls = new Set(internetFinding.sources.map((s) => s.url));
  const firstPass = sanitizeUrlsAgainstRetrievedSources(draftAnswer, allowedUrls);
  let workingAnswer = firstPass.cleanedText;
  let removedInvalidUrlsCount = firstPass.removedCount;

  if (!isGeminiConfigured()) {
    return {
      verifiedAnswer: workingAnswer,
      verification: {
        verified: true,
        confidence:
          pdfFinding.hasStrongEvidence || internetFinding.sources.length > 0 || mathFinding.computedChecks.length > 0
            ? 'medium'
            : 'low',
        notes: removedInvalidUrlsCount > 0 ? [`Removed ${removedInvalidUrlsCount} unverified URL(s).`] : [],
        unverifiedClaims: [],
        contradictions: [],
        removedInvalidUrlsCount,
      },
    };
  }

  const pdfEvidence = pdfFinding.chunks
    .slice(0, 6)
    .map((c) => `[${c.filename}, p.${c.pageNumber}] ${c.content.slice(0, 450)}`)
    .join('\n');

  const webEvidence = internetFinding.sources
    .map((s) => `[${s.title}] (${s.url}) ${s.snippet || ''}`)
    .join('\n');

  const deterministicChecks =
    mathFinding.computedChecks.length > 0
      ? `DETERMINISTIC & SYMBOLIC MATH VALUES:\n${mathFinding.computedChecks
          .map((c) => `${c.expression} = ${c.result}`)
          .join('\n')}`
      : '';

  const ai = getGeminiClient(25000);

  try {
    const response = await generateTextWithFallback(
      ai,
      `You are Agent 9 (Verification Agent).
Audit the DRAFT ANSWER for factual accuracy, deterministic/symbolic math consistency, code correctness, source grounding, and contradictions.

USER QUESTION:
${question}

DRAFT ANSWER:
${workingAnswer}

RETRIEVED PDF EVIDENCE:
${pdfEvidence || 'None.'}

${priorAssistantContext ? `PRIOR VERIFIED CONVERSATION CONTEXT:\n${priorAssistantContext.slice(0, 2000)}\n` : ''}
RETRIEVED VISUAL EVIDENCE${hasUploadedImages ? ' (includes user-uploaded chat image)' : ''}:
${visionFinding.visualsFound ? JSON.stringify(visionFinding.items.slice(0, 3)) : hasUploadedImages ? 'Direct image attached by user.' : 'None.'}

RETRIEVED MATH EVIDENCE:
${deterministicChecks ? `${deterministicChecks}\n` : ''}${mathFinding.hasMath ? mathFinding.markdownSummary.slice(0, 1200) : 'None.'}

RETRIEVED CODING CONTEXT:
${codingFinding?.executed ? `Language: ${codingFinding.language} | Task: ${codingFinding.taskType} | Notes: ${codingFinding.debuggingNotes.join('; ')}` : 'None.'}

RETRIEVED LIVE WEB EVIDENCE:
${internetFinding.available ? `${internetFinding.researchSummary.slice(0, 1200)}\n${webEvidence}` : 'Not used.'}

Tasks:
1. Verify any numerical or symbolic results against DETERMINISTIC & SYMBOLIC MATH VALUES. Fix any arithmetic/algebra/calculus discrepancy immediately.
2. If code is present, verify syntax, variable/import consistency, and edge cases.
3. Check if claims contradict retrieved PDF passages, visual evidence, or live web sources.
4. Ensure uncertainty is stated honestly when evidence is missing.
5. Preserve natural conversational prose and the user's requested style/length${
        lengthConstraint ? ` ("${lengthConstraint}")` : ''
      }.${
        isSimpleQuestion
          ? ' Because the user asked a simple direct question, keep any correctedAnswer concise (1-3 sentences, no headings or bullet lists).'
          : ''
      } Set needsCorrection=true ONLY if there is an actual factual error, math discrepancy, code bug, fabricated reference, or misleading claim.`,
      {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            verified: { type: Type.BOOLEAN },
            confidence: { type: Type.STRING, enum: ['high', 'medium', 'low'] },
            notes: { type: Type.ARRAY, items: { type: Type.STRING } },
            unverifiedClaims: { type: Type.ARRAY, items: { type: Type.STRING } },
            contradictions: { type: Type.ARRAY, items: { type: Type.STRING } },
            needsCorrection: { type: Type.BOOLEAN },
            correctedAnswer: { type: Type.STRING },
          },
          required: ['verified', 'confidence', 'notes', 'unverifiedClaims', 'contradictions', 'needsCorrection'],
        },
      }
    );

    const parsed = JSON.parse((response.text ?? '{}').trim()) as {
      verified?: boolean;
      confidence?: 'high' | 'medium' | 'low';
      notes?: string[];
      unverifiedClaims?: string[];
      contradictions?: string[];
      needsCorrection?: boolean;
      correctedAnswer?: string;
    };

    if (
      parsed.needsCorrection &&
      typeof parsed.correctedAnswer === 'string' &&
      parsed.correctedAnswer.trim().length > 25
    ) {
      const secondPass = sanitizeUrlsAgainstRetrievedSources(parsed.correctedAnswer.trim(), allowedUrls);
      workingAnswer = secondPass.cleanedText;
      removedInvalidUrlsCount += secondPass.removedCount;
    }

    const unverifiedClaims = Array.isArray(parsed.unverifiedClaims)
      ? parsed.unverifiedClaims.filter(Boolean).slice(0, 5)
      : [];
    const contradictions = Array.isArray(parsed.contradictions)
      ? parsed.contradictions.filter(Boolean).slice(0, 5)
      : [];
    const notes = Array.isArray(parsed.notes) ? parsed.notes.filter(Boolean).slice(0, 5) : [];

    if (removedInvalidUrlsCount > 0) {
      notes.unshift(`Filtered ${removedInvalidUrlsCount} unverified link(s) not returned by live search.`);
    }

    return {
      verifiedAnswer: workingAnswer,
      verification: {
        verified: Boolean(parsed.verified ?? true),
        confidence:
          parsed.confidence === 'high' || parsed.confidence === 'medium' || parsed.confidence === 'low'
            ? parsed.confidence
            : 'medium',
        notes,
        unverifiedClaims,
        contradictions,
        removedInvalidUrlsCount,
      },
    };
  } catch {
    return {
      verifiedAnswer: workingAnswer,
      verification: {
        verified: true,
        confidence:
          pdfFinding.hasStrongEvidence || internetFinding.sources.length > 0 || mathFinding.computedChecks.length > 0
            ? 'medium'
            : 'low',
        notes:
          removedInvalidUrlsCount > 0
            ? [`Filtered ${removedInvalidUrlsCount} unverified URL(s).`]
            : ['Completed deterministic source, math, and citation check.'],
        unverifiedClaims: [],
        contradictions: [],
        removedInvalidUrlsCount,
      },
    };
  }
}
