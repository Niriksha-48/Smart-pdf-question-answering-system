import path from 'path';
import { Type } from '@google/genai';
import { generateTextWithFallback, getGeminiClient, isGeminiConfigured } from '../services/gemini.js';
import { evaluateMathExpression, runDeterministicMathEngine } from '../services/mathEngine.js';
import { slicePdfPages } from '../services/pdfProcessor.js';
import { ChatImageInput, MathEquationItem, MathFinding, PdfFinding } from './types.js';

export { evaluateMathExpression };

function safeResolveUploadPath(uploadsDir: string, storedFilename: string): string | null {
  const safeBase = path.basename(storedFilename);
  const resolved = path.resolve(uploadsDir, safeBase);
  if (!resolved.startsWith(uploadsDir + path.sep)) return null;
  return resolved;
}

/**
 * Agent 4: Mathematics and Equation Agent
 * Combines deterministic & symbolic computation (mathjs + nerdamer — zero eval/guessing)
 * across arithmetic, algebra, calculus (limits, derivatives, integrals), trigonometry,
 * linear algebra (matrices, eigenvalues), statistics, and probability,
 * plus Gemini Vision OCR for handwritten/screenshot math and LaTeX step formatting.
 */
export async function runMathEquationAgent(params: {
  question: string;
  pdfFinding: PdfFinding;
  images?: ChatImageInput[];
  uploadsDir: string;
  questionHasMath: boolean;
  isSimpleMath?: boolean;
}): Promise<MathFinding> {
  const { question, pdfFinding, images = [], uploadsDir, questionHasMath, isSimpleMath = false } = params;

  const computedResults = runDeterministicMathEngine(question);
  const computedChecks = computedResults.map((c) => ({
    expression: c.expression,
    result: c.result,
    kind: c.kind,
    latex: c.latex,
  }));

  if (!isGeminiConfigured()) {
    return {
      executed: computedChecks.length > 0,
      hasMath: computedChecks.length > 0,
      equations: [],
      computedChecks,
      markdownSummary:
        computedChecks.length > 0
          ? computedChecks.map((c) => `- $${c.expression} = ${c.result}$`).join('\n')
          : '',
      summaryNote:
        computedChecks.length > 0
          ? `Computed ${computedChecks.length} verified mathematical result(s).`
          : 'Gemini unavailable for symbolic math explanation.',
    };
  }

  const contextText = pdfFinding.chunks
    .slice(0, 6)
    .map((c) => `[${c.filename} | Page ${c.pageNumber}]\n${c.content}`)
    .join('\n\n---\n\n');

  const hasScannedDoc = pdfFinding.documentSummaries.some((d) => d.isScanned);
  const textAlreadyHasFormula = /[=+\-*/^√∑∫∂∆πθαβλ]/.test(contextText) || /[=+\-*/^]/.test(question);
  const shouldAttachVisualSlice =
    pdfFinding.mathPages.length > 0 &&
    pdfFinding.chunks.length > 0 &&
    (hasScannedDoc || !textAlreadyHasFormula);

  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];

  for (const img of images.slice(0, 3)) {
    parts.push({
      inlineData: {
        mimeType: img.mimeType,
        data: img.buffer.toString('base64'),
      },
    });
  }

  if (shouldAttachVisualSlice) {
    const retrievedPageSet = new Set(pdfFinding.chunks.map((c) => `${c.documentId}:${c.pageNumber}`));
    const prioritizedMathPages = [
      ...pdfFinding.mathPages.filter((mp) => retrievedPageSet.has(`${mp.documentId}:${mp.pageNumber}`)),
      ...pdfFinding.mathPages.filter((mp) => !retrievedPageSet.has(`${mp.documentId}:${mp.pageNumber}`)),
    ].slice(0, 2);

    if (prioritizedMathPages.length > 0) {
      const targetDoc = prioritizedMathPages[0];
      const sameDocPages = prioritizedMathPages
        .filter((p) => p.documentId === targetDoc.documentId)
        .map((p) => p.pageNumber);
      const filePath = safeResolveUploadPath(uploadsDir, targetDoc.storedFilename);
      if (filePath) {
        const sliced = await slicePdfPages(filePath, sameDocPages);
        if (sliced) {
          parts.push({
            inlineData: {
              mimeType: 'application/pdf',
              data: sliced.toString('base64'),
            },
          });
          parts.push({
            text: `Visual math page reference from "${targetDoc.filename}" (original PDF pages: ${sameDocPages.join(', ')}).`,
          });
        }
      }
    }
  }

  const deterministicBlock =
    computedChecks.length > 0
      ? `\nDETERMINISTIC & SYMBOLIC MATH ENGINE RESULTS (verified exact values — DO NOT contradict or estimate):\n${computedChecks
          .map((c) => `- [${c.kind || 'calc'}] ${c.expression} => ${c.result}${c.latex ? ` (LaTeX: ${c.latex})` : ''}`)
          .join('\n')}\n`
      : '';

  const structureInstruction = isSimpleMath
    ? 'For simple direct arithmetic, keep markdownSummary concise (just the exact calculation and result).'
    : `For multi-step math problems, equations, calculus, linear algebra, probability, or physics/engineering formulas, organize markdownSummary using clear sections when helpful:
1. **Given**
2. **To Find**
3. **Formula / Method**
4. **Step-by-Step Solution**
5. **Final Answer**
6. **Verification** (plug solution back in or cross-check against the deterministic engine result)`;

  parts.push({
    text: `You are Agent 4 (Mathematics and Equation Agent).
Solve and explain the mathematical problem with high precision across arithmetic, algebra, calculus (limits, derivatives, partial derivatives, integrals, ODEs), trigonometry, matrices/vectors/eigenvalues, statistics, probability, discrete math, and scientific/engineering formulas.

USER QUESTION:
${question}
${deterministicBlock}
${contextText ? `EXTRACTED PDF PASSAGES:\n${contextText}\n` : ''}
Instructions:
1. Recognize equations, Greek letters (α, β, γ, θ, λ, μ, σ, Σ, Δ, Ω, π), subscripts/superscripts, and scientific notation from text, attached images (including handwritten equations), or PDF pages.
2. Format every formula cleanly in valid LaTeX wrapped with $...$ (inline) or $$...$$ (display equations).
3. ALWAYS incorporate the exact verified numbers/derivatives/integrals/roots from DETERMINISTIC & SYMBOLIC MATH ENGINE RESULTS when present.
4. ${structureInstruction}
5. Only set hasMath=true if genuine mathematical formulas, symbols, equations, or calculations are involved.`,
  });

  const ai = getGeminiClient(30000);

  try {
    const response = await generateTextWithFallback(
      ai,
      { parts },
      {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            hasMath: { type: Type.BOOLEAN },
            equations: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  originalExpression: { type: Type.STRING },
                  latex: { type: Type.STRING },
                  meaning: { type: Type.STRING },
                  variables: { type: Type.STRING },
                  stepByStepSolution: { type: Type.STRING },
                  computedResult: { type: Type.STRING },
                  pageNumber: { type: Type.INTEGER },
                  filename: { type: Type.STRING },
                },
                required: ['originalExpression', 'latex', 'meaning', 'variables', 'stepByStepSolution'],
              },
            },
            markdownSummary: { type: Type.STRING },
          },
          required: ['hasMath', 'equations', 'markdownSummary'],
        },
      }
    );

    const parsed = JSON.parse((response.text ?? '{}').trim()) as {
      hasMath?: boolean;
      equations?: MathEquationItem[];
      markdownSummary?: string;
    };

    const equations = Array.isArray(parsed.equations) ? parsed.equations.slice(0, 8) : [];
    const hasMath =
      Boolean(parsed.hasMath || questionHasMath || computedChecks.length > 0) &&
      (equations.length > 0 || Boolean(parsed.markdownSummary) || computedChecks.length > 0);

    return {
      executed: true,
      hasMath,
      equations,
      computedChecks,
      markdownSummary: parsed.markdownSummary || '',
      summaryNote: hasMath
        ? `Evaluated ${Math.max(equations.length, computedChecks.length)} math/equation item(s) with symbolic & LaTeX verification.`
        : 'No mathematical formulas or calculations needed.',
    };
  } catch {
    return {
      executed: computedChecks.length > 0,
      hasMath: computedChecks.length > 0,
      equations: [],
      computedChecks,
      markdownSummary: computedChecks.map((c) => `- $${c.expression} = ${c.result}$`).join('\n'),
      summaryNote:
        computedChecks.length > 0
          ? `Computed ${computedChecks.length} deterministic calculation(s).`
          : 'Math parsing encountered a transient issue.',
    };
  }
}
