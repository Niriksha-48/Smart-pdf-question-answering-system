import { all, create, MathJsInstance } from 'mathjs';
import { Type } from '@google/genai';
import {
  ConversationTurn,
  generateTextWithFallback,
  getGeminiClient,
  isGeminiConfigured,
} from './gemini.js';
import { generateId } from './pdfProcessor.js';
import { GraphSeries, GraphVisualArtifact, MathFinding, PdfFinding } from '../agents/types.js';

const math: MathJsInstance = create(all, {
  number: 'number',
  precision: 14,
});

const SERIES_COLORS = ['#4f46e5', '#059669', '#d97706', '#e11d48', '#0284c7'];

const UNSAFE_IDENTIFIERS =
  /\b(import|create|evaluate|parse|compile|simplify|derivative|format|config|resolve|typed)\b/i;

function normalizePlotExpression(raw: string): string {
  let expr = raw
    .trim()
    .replace(/²/g, '^2')
    .replace(/³/g, '^3')
    .replace(/⁴/g, '^4')
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/−|–|—/g, '-')
    .replace(/π/g, 'pi')
    .replace(/√\s*\(/g, 'sqrt(')
    .replace(/√\s*(\d+(?:\.\d+)?|[a-zA-Z])/g, 'sqrt($1)')
    .replace(/\*\*/g, '^')
    .replace(/^\s*(?:y|f\s*\(\s*x\s*\)|g\s*\(\s*x\s*\)|h\s*\(\s*x\s*\))\s*=\s*/i, '')
    .replace(/\bln\s*\(/gi, 'log(')
    .replace(/\be\s*\^/g, 'exp_base^')
    .trim();

  // Convert e^(...) or e^x cleanly into mathjs exp(...) or e^...
  expr = expr.replace(/exp_base\^/g, 'e^');
  // Implicit multiplication: 2x -> 2*x, 2sin(x) -> 2*sin(x), x(x+1) -> x*(x+1), )x -> )*x
  expr = expr
    .replace(/(\d)\s*([a-zA-Z(])/g, '$1*$2')
    .replace(/\)\s*\(/g, ')*(')
    .replace(/\)\s*([a-zA-Z0-9])/g, ')*$1');

  return expr;
}

function roundClean(val: number, digits = 4): number {
  if (!Number.isFinite(val)) return 0;
  if (Math.abs(val) < 1e-10) return 0;
  const factor = Math.pow(10, digits);
  return Math.round(val * factor) / factor;
}

/**
 * Deterministically evaluates a mathematical expression y = f(x) over [xMin, xMax]
 * using mathjs (zero eval / Function). Automatically breaks across vertical asymptotes
 * or undefined domains (e.g., log(x) for x <= 0, 1/x at x = 0, tan(x) at pi/2).
 */
export function sampleMathFunction(
  rawExpression: string,
  xMin = -10,
  xMax = 10,
  sampleCount = 200
): {
  points: Array<{ x: number; y: number | null }>;
  validCount: number;
  yMin: number;
  yMax: number;
  keyPoints: Array<{ label: string; x: number; y: number }>;
} {
  const normalized = normalizePlotExpression(rawExpression);
  if (
    !normalized ||
    normalized.length > 220 ||
    UNSAFE_IDENTIFIERS.test(normalized) ||
    !/^[0-9a-zA-Z_+\-*/%^().\s,]+$/.test(normalized)
  ) {
    return { points: [], validCount: 0, yMin: -10, yMax: 10, keyPoints: [] };
  }

  let compiled: { evaluate: (scope?: Record<string, unknown>) => unknown };
  try {
    compiled = math.compile(normalized);
  } catch {
    return { points: [], validCount: 0, yMin: -10, yMax: 10, keyPoints: [] };
  }

  const lo = Number.isFinite(xMin) ? xMin : -10;
  const hi = Number.isFinite(xMax) && xMax > lo ? xMax : lo + 20;
  const count = Math.max(40, Math.min(360, sampleCount));
  const step = (hi - lo) / (count - 1);

  const rawValues: Array<{ x: number; y: number | null }> = [];
  const finiteYs: number[] = [];

  for (let i = 0; i < count; i++) {
    const x = lo + i * step;
    let y: number | null = null;
    try {
      const evaluated = compiled.evaluate({ x, pi: Math.PI, e: Math.E });
      if (typeof evaluated === 'number' && Number.isFinite(evaluated) && Math.abs(evaluated) < 1e6) {
        y = evaluated;
        finiteYs.push(evaluated);
      }
    } catch {
      y = null;
    }
    rawValues.push({ x: roundClean(x, 4), y });
  }

  if (finiteYs.length === 0) {
    return { points: [], validCount: 0, yMin: -10, yMax: 10, keyPoints: [] };
  }

  // Compute robust Y bounds (percentile-clamped so vertical asymptotes like 1/x or tan(x) stay readable)
  const sorted = [...finiteYs].sort((a, b) => a - b);
  const p05 = sorted[Math.floor(sorted.length * 0.04)] ?? sorted[0];
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.96))] ?? sorted[sorted.length - 1];
  const spread = Math.max(1e-6, p95 - p05);
  const absLimit = Math.max(25, Math.max(Math.abs(p05), Math.abs(p95)) + spread * 1.8);

  const points: Array<{ x: number; y: number | null }> = [];
  let prevY: number | null = null;
  let validCount = 0;
  let actualMin = Infinity;
  let actualMax = -Infinity;

  for (let i = 0; i < rawValues.length; i++) {
    const { x, y } = rawValues[i];
    if (y === null || Math.abs(y) > absLimit) {
      points.push({ x, y: null });
      prevY = null;
      continue;
    }

    // Detect sudden discontinuity / asymptote sign flip (e.g., tan(x) or 1/x)
    if (prevY !== null && Math.abs(y - prevY) > Math.max(20, spread * 3.5)) {
      points.push({ x, y: null });
      prevY = null;
      continue;
    }

    const roundedY = roundClean(y, 4);
    points.push({ x, y: roundedY });
    validCount++;
    if (roundedY < actualMin) actualMin = roundedY;
    if (roundedY > actualMax) actualMax = roundedY;
    prevY = y;
  }

  if (validCount === 0) {
    return { points: [], validCount: 0, yMin: -10, yMax: 10, keyPoints: [] };
  }

  // Extract notable points (y-intercept if in range, global min/max in domain)
  const keyPoints: Array<{ label: string; x: number; y: number }> = [];
  if (lo <= 0 && hi >= 0) {
    try {
      const y0 = compiled.evaluate({ x: 0, pi: Math.PI, e: Math.E });
      if (typeof y0 === 'number' && Number.isFinite(y0) && Math.abs(y0) <= absLimit) {
        keyPoints.push({ label: `y-intercept (0, ${roundClean(y0, 2)})`, x: 0, y: roundClean(y0, 4) });
      }
    } catch {
      // Undefined at x=0
    }
  }

  const padding = actualMax === actualMin ? 2 : (actualMax - actualMin) * 0.12;
  const yMin = roundClean(actualMin - padding, 2);
  const yMax = roundClean(actualMax + padding, 2);

  return { points, validCount, yMin, yMax, keyPoints };
}

/**
 * Fast deterministic extraction for obvious direct function plots when Gemini is unnecessary or as fallback.
 */
function tryDeterministicGraphSpec(question: string): GraphVisualArtifact | null {
  const q = question.trim();
  const lower = q.toLowerCase();

  // Common named trigonometric/standard waves
  if (/\b(sine\s+wave|sin\s*\(?\s*x\s*\)?)\b/i.test(lower) && /\b(cosine\s+wave|cos\s*\(?\s*x\s*\)?)\b/i.test(lower)) {
    const s1 = sampleMathFunction('sin(x)', -2 * Math.PI, 2 * Math.PI, 200);
    const s2 = sampleMathFunction('cos(x)', -2 * Math.PI, 2 * Math.PI, 200);
    return {
      id: generateId(),
      kind: 'graph',
      chartType: 'function',
      title: 'Sine and Cosine Waves',
      subtitle: 'y = sin(x) and y = cos(x) over [-2π, 2π]',
      xLabel: 'x (radians)',
      yLabel: 'y',
      xDomain: [roundClean(-2 * Math.PI, 2), roundClean(2 * Math.PI, 2)],
      yDomain: [-1.25, 1.25],
      series: [
        { name: 'y = sin(x)', expression: 'sin(x)', color: SERIES_COLORS[0], type: 'line', points: s1.points },
        { name: 'y = cos(x)', expression: 'cos(x)', color: SERIES_COLORS[1], type: 'line', points: s2.points },
      ],
      keyPoints: s1.keyPoints,
    };
  }

  if (/\b(sine\s+wave|graph\s+of\s+sin)\b/i.test(lower) && !/=/.test(q)) {
    const sampled = sampleMathFunction('sin(x)', -2 * Math.PI, 2 * Math.PI, 200);
    return {
      id: generateId(),
      kind: 'graph',
      chartType: 'function',
      title: 'Sine Wave: y = sin(x)',
      subtitle: 'Period 2π, Amplitude 1',
      xLabel: 'x (radians)',
      yLabel: 'y = sin(x)',
      xDomain: [roundClean(-2 * Math.PI, 2), roundClean(2 * Math.PI, 2)],
      yDomain: [-1.25, 1.25],
      series: [
        { name: 'y = sin(x)', expression: 'sin(x)', color: SERIES_COLORS[0], type: 'line', points: sampled.points },
      ],
      keyPoints: sampled.keyPoints,
    };
  }

  if (/\b(cosine\s+wave|graph\s+of\s+cos)\b/i.test(lower) && !/=/.test(q)) {
    const sampled = sampleMathFunction('cos(x)', -2 * Math.PI, 2 * Math.PI, 200);
    return {
      id: generateId(),
      kind: 'graph',
      chartType: 'function',
      title: 'Cosine Wave: y = cos(x)',
      subtitle: 'Period 2π, Amplitude 1',
      xLabel: 'x (radians)',
      yLabel: 'y = cos(x)',
      xDomain: [roundClean(-2 * Math.PI, 2), roundClean(2 * Math.PI, 2)],
      yDomain: [-1.25, 1.25],
      series: [
        { name: 'y = cos(x)', expression: 'cos(x)', color: SERIES_COLORS[0], type: 'line', points: sampled.points },
      ],
      keyPoints: sampled.keyPoints,
    };
  }

  // Direct single equation: y = ... or f(x) = ...
  const eqMatch = q.match(/(?:y|f\s*\(\s*x\s*\))\s*=\s*([0-9a-zA-Z_+\-*/^().\s²³⁴×÷−π√]+)/);
  if (eqMatch && !/\b(and|,)\s*(?:y|g\s*\(\s*x\s*\))\s*=/i.test(q) && !/\b(data|table|bar|scatter|pdf|document|chapter)\b/i.test(lower)) {
    const rawExpr = eqMatch[1].trim().replace(/[?.!,;]+$/, '');
    const isTrig = /\b(sin|cos|tan)\b/i.test(rawExpr);
    const isLog = /\b(log|ln|sqrt)\b/i.test(rawExpr);
    const xMin = isLog ? 0.05 : isTrig ? roundClean(-2 * Math.PI, 2) : -10;
    const xMax = isLog ? 12 : isTrig ? roundClean(2 * Math.PI, 2) : 10;
    const sampled = sampleMathFunction(rawExpr, xMin, xMax, 200);
    if (sampled.validCount >= 10) {
      return {
        id: generateId(),
        kind: 'graph',
        chartType: 'function',
        title: `Graph of y = ${rawExpr}`,
        subtitle: `Domain [${xMin}, ${xMax}]`,
        xLabel: 'x',
        yLabel: 'y',
        xDomain: [xMin, xMax],
        yDomain: [sampled.yMin, sampled.yMax],
        series: [
          {
            name: `y = ${rawExpr}`,
            expression: rawExpr,
            color: SERIES_COLORS[0],
            type: 'line',
            points: sampled.points,
          },
        ],
        keyPoints: sampled.keyPoints,
      };
    }
  }

  return null;
}

/**
 * Deterministically extracts explicit y = f(x) or f(x) = ... equations from retrieved PDF chunks
 * or Math Agent findings so PDF equation plotting is fast, exact, and resilient to API timeouts.
 */
function tryDeterministicFromContext(
  pdfFinding?: PdfFinding,
  mathFinding?: MathFinding,
  history: ConversationTurn[] = []
): GraphVisualArtifact | null {
  const candidates: Array<{ expr: string; sourceLabel: string }> = [];

  if (mathFinding?.equations?.length) {
    for (const eq of mathFinding.equations) {
      if (eq.originalExpression) {
        candidates.push({ expr: eq.originalExpression, sourceLabel: 'Detected Equation' });
      }
    }
  }

  if (pdfFinding?.executed && pdfFinding.chunks.length > 0) {
    const eqRegex = /\b(?:y|f\s*\(\s*x\s*\)|g\s*\(\s*x\s*\))\s*=\s*([0-9a-zA-Z_+\-*/%^().\s²³⁴×÷−–π√]+)/g;
    for (const chunk of pdfFinding.chunks.slice(0, 6)) {
      let match: RegExpExecArray | null;
      while ((match = eqRegex.exec(chunk.content)) !== null) {
        const rhs = match[1].trim().replace(/[.,;:\s]+$/, '');
        if (rhs && /\bx\b/i.test(rhs) && rhs.length <= 120) {
          candidates.push({
            expr: rhs,
            sourceLabel: `${chunk.filename} (Page ${chunk.pageNumber})`,
          });
        }
      }
    }
  }

  if (candidates.length === 0 && history.length > 0) {
    const eqRegex = /\b(?:y|f\s*\(\s*x\s*\))\s*=\s*([0-9a-zA-Z_+\-*/%^().\s²³⁴×÷−–π√]+)/g;
    for (let i = history.length - 1; i >= Math.max(0, history.length - 4); i--) {
      let match: RegExpExecArray | null;
      while ((match = eqRegex.exec(history[i].content)) !== null) {
        const rhs = match[1].trim().replace(/[.,;:\s]+$/, '');
        if (rhs && /\bx\b/i.test(rhs) && rhs.length <= 120) {
          candidates.push({ expr: rhs, sourceLabel: 'Conversation Equation' });
        }
      }
    }
  }

  const seen = new Set<string>();
  const builtSeries: GraphSeries[] = [];
  let globalYMin = Infinity;
  let globalYMax = -Infinity;
  const allKeyPoints: Array<{ label: string; x: number; y: number }> = [];
  let chosenSourceLabel = '';

  for (const cand of candidates) {
    const normalized = normalizePlotExpression(cand.expr);
    if (!normalized || seen.has(normalized) || !/\bx\b/i.test(normalized)) continue;
    seen.add(normalized);

    const isTrig = /\b(sin|cos|tan)\b/i.test(normalized);
    const isLogOrSqrt = /\b(log|sqrt)\b/i.test(normalized);
    const xMin = isLogOrSqrt ? 0.1 : isTrig ? -6.2832 : -10;
    const xMax = isLogOrSqrt ? 10 : isTrig ? 6.2832 : 10;

    const sampled = sampleMathFunction(normalized, xMin, xMax, 200);
    if (sampled.validCount >= 10) {
      if (!chosenSourceLabel) chosenSourceLabel = cand.sourceLabel;
      builtSeries.push({
        name: `y = ${normalized}`,
        expression: normalized,
        color: SERIES_COLORS[builtSeries.length % SERIES_COLORS.length],
        type: 'line',
        points: sampled.points,
      });
      if (sampled.yMin < globalYMin) globalYMin = sampled.yMin;
      if (sampled.yMax > globalYMax) globalYMax = sampled.yMax;
      if (builtSeries.length === 1) allKeyPoints.push(...sampled.keyPoints);
      if (builtSeries.length >= 3) break;
    }
  }

  if (builtSeries.length === 0) return null;

  const firstExpr = builtSeries[0].expression || '';
  const isTrig = /\b(sin|cos|tan)\b/i.test(firstExpr);
  const isLogOrSqrt = /\b(log|sqrt)\b/i.test(firstExpr);
  const xMin = isLogOrSqrt ? 0.1 : isTrig ? -6.28 : -10;
  const xMax = isLogOrSqrt ? 10 : isTrig ? 6.28 : 10;

  return {
    id: generateId(),
    kind: 'graph',
    chartType: 'function',
    title: `Graph of ${builtSeries[0].name}`,
    subtitle: `${chosenSourceLabel} · Plotted over x ∈ [${xMin}, ${xMax}]`,
    xLabel: 'x',
    yLabel: 'y',
    xDomain: [xMin, xMax],
    yDomain: [
      Number.isFinite(globalYMin) ? roundClean(globalYMin, 2) : -10,
      Number.isFinite(globalYMax) ? roundClean(globalYMax, 2) : 10,
    ],
    series: builtSeries,
    keyPoints: allKeyPoints.slice(0, 4),
  };
}

interface ExtractedGraphSpec {
  chartType: 'function' | 'line' | 'bar' | 'scatter';
  title: string;
  subtitle?: string;
  xLabel: string;
  yLabel: string;
  xMin?: number;
  xMax?: number;
  functions?: Array<{ name: string; expression: string }>;
  dataSeries?: Array<{
    name: string;
    points: Array<{ x: string; y: number }>;
  }>;
  explanationNote?: string;
}

/**
 * Generates a mathematically accurate GraphVisualArtifact.
 * - For mathematical functions / equations (including equations found in uploaded PDFs),
 *   ALL plotted coordinates are computed deterministically with mathjs.
 * - For user-provided tabular/coordinate data, plots exact data points as line/bar/scatter charts.
 */
export async function generateGraphVisual(params: {
  question: string;
  pdfFinding?: PdfFinding;
  mathFinding?: MathFinding;
  history?: ConversationTurn[];
}): Promise<{ artifact: GraphVisualArtifact | null; explanationHint: string; errorMessage?: string }> {
  const { question, pdfFinding, mathFinding, history = [] } = params;

  const hasPdfContext = Boolean(pdfFinding?.executed && pdfFinding.chunks.length > 0);
  const hasHistoryContext = history.length > 0 && /\b(this|that|above|previous|the\s+equation|the\s+function|the\s+data)\b/i.test(question);

  // Use instant deterministic extraction when no PDF/history/data-table ambiguity is present
  if (!hasPdfContext && !hasHistoryContext) {
    const fast = tryDeterministicGraphSpec(question);
    if (fast) {
      return {
        artifact: fast,
        explanationHint: `Mathematically plotted ${fast.series.map((s) => s.name).join(', ')} using deterministic mathjs evaluation over x ∈ [${fast.xDomain?.[0]}, ${fast.xDomain?.[1]}].`,
      };
    }
  }

  // If the user explicitly asks to plot an equation from their PDF (not tabular/bar/scatter data),
  // try deterministic extraction from PDF chunks + Math Agent findings first for instant exact plotting.
  const isExplicitDataChart = /\b(bar\s+chart|bar\s+graph|scatter\s+plot|table|tabular|data\s+points|csv|dataset)\b/i.test(question);
  if (hasPdfContext && !isExplicitDataChart) {
    const pdfDeterministic = tryDeterministicFromContext(pdfFinding, mathFinding, history);
    if (pdfDeterministic) {
      return {
        artifact: pdfDeterministic,
        explanationHint: `Extracted ${pdfDeterministic.series.map((s) => s.name).join(', ')} from the uploaded PDF and plotted it accurately with mathjs over x ∈ [${pdfDeterministic.xDomain?.[0]}, ${pdfDeterministic.xDomain?.[1]}].`,
      };
    }
  }

  if (!isGeminiConfigured()) {
    const fallback = tryDeterministicGraphSpec(question) || tryDeterministicFromContext(pdfFinding, mathFinding, history);
    if (fallback) {
      return {
        artifact: fallback,
        explanationHint: `Plotted ${fallback.title} deterministically.`,
      };
    }
    return {
      artifact: null,
      explanationHint: '',
      errorMessage: 'Could not extract a mathematical equation or dataset to plot without Gemini configured.',
    };
  }

  const pdfContext = hasPdfContext
    ? pdfFinding!.chunks
        .slice(0, 6)
        .map((c) => `[${c.filename} | Page ${c.pageNumber}]\n${c.content.slice(0, 700)}`)
        .join('\n\n---\n\n')
    : '';

  const mathContext =
    mathFinding?.hasMath && mathFinding.equations.length > 0
      ? mathFinding.equations.map((eq) => `${eq.originalExpression} (LaTeX: ${eq.latex})`).join('\n')
      : '';

  const recentHistory = history
    .slice(-4)
    .map((h) => `${h.role === 'user' ? 'User' : 'Assistant'}: ${h.content.slice(0, 800)}`)
    .join('\n\n');

  const ai = getGeminiClient(35000);

  try {
    const response = await generateTextWithFallback(
      ai,
      `You are a Mathematical Graph Specification Extractor.
Convert the user's plotting request into a structured graph specification.

USER REQUEST:
${question}
${pdfContext ? `\nUPLOADED PDF EXCERPTS:\n${pdfContext}\n` : ''}
${mathContext ? `\nDETECTED EQUATIONS:\n${mathContext}\n` : ''}
${recentHistory ? `\nCONVERSATION CONTEXT:\n${recentHistory}\n` : ''}

Rules:
1. If plotting mathematical function(s) or equation(s) (e.g. y = x^2, sin(x), e^x, equations from PDF or history):
   - Set chartType = "function".
   - Populate "functions" with clean mathjs-compatible expressions in variable x (e.g., "x^2", "sin(x)", "2*x + 3", "exp(-x^2)", "1/x", "log(x)").
   - Choose a sensible domain [xMin, xMax] (e.g. [-10, 10] for polynomials, [-6.28, 6.28] for trig, [0.1, 10] for log/sqrt, or the user's specified range).
   - Do NOT invent fake coordinates in dataSeries when chartType = "function".
2. If plotting explicit coordinate pairs or tabular data provided by the user or PDF:
   - Set chartType = "line", "bar", or "scatter" depending on the data.
   - Populate "dataSeries" with the exact user/PDF data points (never fabricate data).
3. Always provide clear title, xLabel, yLabel, and a concise 1-sentence explanationNote.`,
      {
        temperature: 0.1,
        maxOutputTokens: 1200,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            chartType: { type: Type.STRING, enum: ['function', 'line', 'bar', 'scatter'] },
            title: { type: Type.STRING },
            subtitle: { type: Type.STRING },
            xLabel: { type: Type.STRING },
            yLabel: { type: Type.STRING },
            xMin: { type: Type.NUMBER },
            xMax: { type: Type.NUMBER },
            functions: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  name: { type: Type.STRING },
                  expression: { type: Type.STRING },
                },
                required: ['name', 'expression'],
              },
            },
            dataSeries: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  name: { type: Type.STRING },
                  points: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        x: { type: Type.STRING },
                        y: { type: Type.NUMBER },
                      },
                      required: ['x', 'y'],
                    },
                  },
                },
                required: ['name', 'points'],
              },
            },
            explanationNote: { type: Type.STRING },
          },
          required: ['chartType', 'title', 'xLabel', 'yLabel'],
        },
      }
    );

    const spec = JSON.parse((response.text ?? '{}').trim()) as ExtractedGraphSpec;

    if (spec.chartType === 'function' && Array.isArray(spec.functions) && spec.functions.length > 0) {
      const xMin = typeof spec.xMin === 'number' && Number.isFinite(spec.xMin) ? spec.xMin : -10;
      const xMax = typeof spec.xMax === 'number' && Number.isFinite(spec.xMax) && spec.xMax > xMin ? spec.xMax : xMin + 20;

      const builtSeries: GraphSeries[] = [];
      let globalYMin = Infinity;
      let globalYMax = -Infinity;
      const allKeyPoints: Array<{ label: string; x: number; y: number }> = [];

      spec.functions.slice(0, 5).forEach((fn, idx) => {
        const sampled = sampleMathFunction(fn.expression, xMin, xMax, 200);
        if (sampled.validCount >= 2) {
          builtSeries.push({
            name: fn.name || `y = ${fn.expression}`,
            expression: fn.expression,
            color: SERIES_COLORS[idx % SERIES_COLORS.length],
            type: 'line',
            points: sampled.points,
          });
          if (sampled.yMin < globalYMin) globalYMin = sampled.yMin;
          if (sampled.yMax > globalYMax) globalYMax = sampled.yMax;
          if (idx === 0) allKeyPoints.push(...sampled.keyPoints);
        }
      });

      if (builtSeries.length > 0) {
        const artifact: GraphVisualArtifact = {
          id: generateId(),
          kind: 'graph',
          chartType: 'function',
          title: spec.title || `Graph of ${builtSeries[0].name}`,
          subtitle: spec.subtitle || `Plotted over x ∈ [${roundClean(xMin, 2)}, ${roundClean(xMax, 2)}]`,
          xLabel: spec.xLabel || 'x',
          yLabel: spec.yLabel || 'y',
          xDomain: [roundClean(xMin, 2), roundClean(xMax, 2)],
          yDomain: [
            Number.isFinite(globalYMin) ? roundClean(globalYMin, 2) : -10,
            Number.isFinite(globalYMax) ? roundClean(globalYMax, 2) : 10,
          ],
          series: builtSeries,
          keyPoints: allKeyPoints.slice(0, 4),
        };
        return {
          artifact,
          explanationHint:
            spec.explanationNote ||
            `Plotted ${builtSeries.map((s) => s.name).join(', ')} accurately with mathjs over x ∈ [${roundClean(xMin, 2)}, ${roundClean(xMax, 2)}].`,
        };
      }
    }

    if (Array.isArray(spec.dataSeries) && spec.dataSeries.length > 0) {
      const builtSeries: GraphSeries[] = spec.dataSeries
        .slice(0, 5)
        .map((ds, idx) => {
          const pts = (ds.points || [])
            .filter((p) => typeof p.y === 'number' && Number.isFinite(p.y))
            .map((p) => {
              const maybeNum = Number(p.x);
              return {
                x: spec.chartType === 'scatter' && !Number.isNaN(maybeNum) ? maybeNum : p.x,
                y: roundClean(p.y, 4),
              };
            });
          const seriesType: GraphSeries['type'] =
            spec.chartType === 'bar' ? 'bar' : spec.chartType === 'scatter' ? 'scatter' : 'line';
          return {
            name: ds.name || `Series ${idx + 1}`,
            color: SERIES_COLORS[idx % SERIES_COLORS.length],
            type: seriesType,
            points: pts,
          };
        })
        .filter((s) => s.points.length > 0);

      if (builtSeries.length > 0) {
        const artifact: GraphVisualArtifact = {
          id: generateId(),
          kind: 'graph',
          chartType: spec.chartType === 'function' ? 'line' : spec.chartType,
          title: spec.title || 'Data Graph',
          subtitle: spec.subtitle,
          xLabel: spec.xLabel || 'X',
          yLabel: spec.yLabel || 'Y',
          series: builtSeries,
        };
        return {
          artifact,
          explanationHint:
            spec.explanationNote || `Generated ${artifact.chartType} chart "${artifact.title}" from the provided data.`,
        };
      }
    }

    const fallback =
      tryDeterministicGraphSpec(question) || tryDeterministicFromContext(pdfFinding, mathFinding, history);
    if (fallback) {
      return {
        artifact: fallback,
        explanationHint: `Plotted ${fallback.title} deterministically.`,
      };
    }

    return {
      artifact: null,
      explanationHint: '',
      errorMessage: 'Could not extract a valid plottable mathematical function or coordinate dataset from the request.',
    };
  } catch (err) {
    const fallback =
      tryDeterministicGraphSpec(question) || tryDeterministicFromContext(pdfFinding, mathFinding, history);
    if (fallback) {
      return {
        artifact: fallback,
        explanationHint: `Plotted ${fallback.title} deterministically.`,
      };
    }
    return {
      artifact: null,
      explanationHint: '',
      errorMessage: err instanceof Error ? err.message : 'Graph generation failed.',
    };
  }
}
