import path from 'path';
import { Type } from '@google/genai';
import { generateTextWithFallback, getGeminiClient, isGeminiConfigured } from '../services/gemini.js';
import { slicePdfPages } from '../services/pdfProcessor.js';
import { ChatImageInput, MathEquationItem, MathFinding, PdfFinding } from './types.js';

function safeResolveUploadPath(uploadsDir: string, storedFilename: string): string | null {
  const safeBase = path.basename(storedFilename);
  const resolved = path.resolve(uploadsDir, safeBase);
  if (!resolved.startsWith(uploadsDir + path.sep)) return null;
  return resolved;
}

/**
 * Deterministic safe recursive-descent math expression evaluator (NO eval / NO Function).
 * Supports +, -, *, /, %, ^, parentheses, constants (pi, e), and functions
 * (sqrt, abs, sin, cos, tan, asin, acos, atan, log, log10, ln, exp, floor, ceil, round).
 */
export function evaluateMathExpression(rawExpr: string): number | null {
  const expr = rawExpr
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/−/g, '-')
    .replace(/\*\*/g, '^')
    .replace(/,/g, '')
    .trim();

  if (!expr || expr.length > 160) return null;
  if (!/^[0-9a-zA-Z_+\-*/%^().\s]+$/.test(expr)) return null;

  type Token =
    | { type: 'num'; value: number }
    | { type: 'id'; value: string }
    | { type: 'op'; value: string };

  const tokens: Token[] = [];
  let i = 0;

  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let numStr = '';
      while (i < expr.length && /[0-9.]/.test(expr[i])) {
        numStr += expr[i++];
      }
      const val = Number(numStr);
      if (!Number.isFinite(val)) return null;
      tokens.push({ type: 'num', value: val });
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let id = '';
      while (i < expr.length && /[a-zA-Z0-9_]/.test(expr[i])) {
        id += expr[i++];
      }
      tokens.push({ type: 'id', value: id.toLowerCase() });
      continue;
    }
    if ('+-*/%^()'.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i++;
      continue;
    }
    return null;
  }

  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  function parseExpression(): number {
    let val = parseTerm();
    while (peek()?.type === 'op' && (peek()?.value === '+' || peek()?.value === '-')) {
      const op = consume().value;
      const rhs = parseTerm();
      val = op === '+' ? val + rhs : val - rhs;
    }
    return val;
  }

  function parseTerm(): number {
    let val = parsePower();
    while (
      peek()?.type === 'op' &&
      (peek()?.value === '*' || peek()?.value === '/' || peek()?.value === '%')
    ) {
      const op = consume().value;
      const rhs = parsePower();
      if (op === '*') val *= rhs;
      else if (op === '/') {
        if (rhs === 0) throw new Error('Division by zero');
        val /= rhs;
      } else {
        if (rhs === 0) throw new Error('Modulo by zero');
        val %= rhs;
      }
    }
    return val;
  }

  function parsePower(): number {
    const base = parseUnary();
    if (peek()?.type === 'op' && peek()?.value === '^') {
      consume();
      const exp = parsePower();
      return Math.pow(base, exp);
    }
    return base;
  }

  function parseUnary(): number {
    if (peek()?.type === 'op' && (peek()?.value === '+' || peek()?.value === '-')) {
      const op = consume().value;
      const val = parseUnary();
      return op === '-' ? -val : val;
    }
    return parsePrimary();
  }

  function parsePrimary(): number {
    const tok = peek();
    if (!tok) throw new Error('Unexpected end');

    if (tok.type === 'num') {
      consume();
      return tok.value;
    }

    if (tok.type === 'id') {
      consume();
      if (tok.value === 'pi') return Math.PI;
      if (tok.value === 'e') return Math.E;

      if (peek()?.type === 'op' && peek()?.value === '(') {
        consume();
        const arg = parseExpression();
        if (peek()?.type !== 'op' || peek()?.value !== ')') {
          throw new Error('Expected )');
        }
        consume();
        switch (tok.value) {
          case 'sqrt':
            if (arg < 0) throw new Error('Negative sqrt');
            return Math.sqrt(arg);
          case 'abs':
            return Math.abs(arg);
          case 'sin':
            return Math.sin(arg);
          case 'cos':
            return Math.cos(arg);
          case 'tan':
            return Math.tan(arg);
          case 'asin':
            return Math.asin(arg);
          case 'acos':
            return Math.acos(arg);
          case 'atan':
            return Math.atan(arg);
          case 'log':
          case 'log10':
            if (arg <= 0) throw new Error('Non-positive log');
            return Math.log10(arg);
          case 'ln':
            if (arg <= 0) throw new Error('Non-positive ln');
            return Math.log(arg);
          case 'exp':
            return Math.exp(arg);
          case 'floor':
            return Math.floor(arg);
          case 'ceil':
            return Math.ceil(arg);
          case 'round':
            return Math.round(arg);
          default:
            throw new Error(`Unknown function ${tok.value}`);
        }
      }
      throw new Error(`Unexpected identifier ${tok.value}`);
    }

    if (tok.type === 'op' && tok.value === '(') {
      consume();
      const val = parseExpression();
      if (peek()?.type !== 'op' || peek()?.value !== ')') {
        throw new Error('Expected )');
      }
      consume();
      return val;
    }

    throw new Error('Unexpected token');
  }

  try {
    const result = parseExpression();
    if (pos !== tokens.length || !Number.isFinite(result)) return null;
    return result;
  } catch {
    return null;
  }
}

function extractArithmeticChecksFromText(question: string): Array<{ expression: string; result: string }> {
  const checks: Array<{ expression: string; result: string }> = [];
  const seen = new Set<string>();

  // Match explicit arithmetic sub-expressions with at least one operator and numbers
  const candidates = question.match(/(?:sqrt|sin|cos|tan|log|log10|ln|abs|exp)?\s*\(?-?\d[\d.,]*(?:\s*[\+\-\*\/\^%×÷]\s*\(?\s*-?\d[\d.,]*\)?)+\)?/gi) || [];

  // Also check percentage phrases like "15% of 840"
  const pctMatches = Array.from(question.matchAll(/(\d+(?:\.\d+)?)\s*%\s+of\s+(\d+(?:\.\d+)?)/gi));
  for (const m of pctMatches) {
    const pct = Number(m[1]);
    const base = Number(m[2]);
    if (Number.isFinite(pct) && Number.isFinite(base)) {
      const val = (pct / 100) * base;
      const exprLabel = `${pct}% of ${base}`;
      if (!seen.has(exprLabel)) {
        seen.add(exprLabel);
        checks.push({ expression: exprLabel, result: Number.isInteger(val) ? String(val) : Number(val.toFixed(6)).toString() });
      }
    }
  }

  for (const raw of candidates.slice(0, 5)) {
    const cleaned = raw.trim();
    if (seen.has(cleaned)) continue;
    const val = evaluateMathExpression(cleaned);
    if (val !== null) {
      seen.add(cleaned);
      const formatted = Number.isInteger(val) ? String(val) : Number(val.toFixed(8)).toString();
      checks.push({ expression: cleaned, result: formatted });
    }
  }

  return checks;
}

/**
 * Agent 3: Mathematical and Equation Agent
 * Combines a deterministic math evaluator (never guessing arithmetic!) with Gemini symbolic
 * solving, equation extraction, LaTeX formatting, and PDF/image math recognition.
 */
export async function runMathEquationAgent(params: {
  question: string;
  pdfFinding: PdfFinding;
  images?: ChatImageInput[];
  uploadsDir: string;
  questionHasMath: boolean;
}): Promise<MathFinding> {
  const { question, pdfFinding, images = [], uploadsDir, questionHasMath } = params;

  const computedChecks = extractArithmeticChecksFromText(question);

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
          ? `Computed ${computedChecks.length} deterministic calculation(s).`
          : 'Gemini unavailable for symbolic math processing.',
    };
  }

  const contextText = pdfFinding.chunks
    .slice(0, 6)
    .map((c) => `[${c.filename} | Page ${c.pageNumber}]\n${c.content}`)
    .join('\n\n---\n\n');

  const hasScannedDoc = pdfFinding.documentSummaries.some((d) => d.isScanned);
  const textAlreadyHasFormula = /[=+\-*/^√∑∫]/.test(contextText) || /[=+\-*/^]/.test(question);
  const shouldAttachVisualSlice =
    pdfFinding.mathPages.length > 0 &&
    pdfFinding.chunks.length > 0 &&
    (hasScannedDoc || !textAlreadyHasFormula);

  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];

  for (const img of images.slice(0, 2)) {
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
      ? `\nDETERMINISTIC CALCULATOR RESULTS (use these exact computed numbers):\n${computedChecks
          .map((c) => `- ${c.expression} = ${c.result}`)
          .join('\n')}\n`
      : '';

  parts.push({
    text: `You are Agent 3 (Mathematical and Equation Agent).
Analyze and solve the mathematical problem or equations accurately.

USER QUESTION:
${question}
${deterministicBlock}
${contextText ? `EXTRACTED PDF PASSAGES:\n${contextText}\n` : ''}
Instructions:
1. Identify mathematical equations, formulas, Greek symbols (α, β, θ, λ, Σ, etc.), subscripts/superscripts, and scientific notation from the question, attached images, or PDF passages.
2. Convert every formula into clean, valid LaTeX wrapped with $...$ (inline) or $$...$$ (display block).
3. Define variables clearly and provide exact step-by-step solutions (never guess arithmetic—verify every step).
4. Only set hasMath=true if genuine mathematical formulas, symbols, equations, or numerical calculations are involved.`,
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
        ? `Solved/interpreted ${Math.max(equations.length, computedChecks.length)} mathematical item(s) in LaTeX.`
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
