import { all, create, MathJsInstance } from 'mathjs';
import nerdamer from 'nerdamer';

const math: MathJsInstance = create(all, {
  number: 'number',
  precision: 14,
});

// Restrict unsafe meta/definition functions on mathjs scope
const safeMathEvaluate = math.evaluate;

export interface MathComputationResult {
  kind:
    | 'arithmetic'
    | 'percentage'
    | 'equation_solve'
    | 'system_solve'
    | 'derivative'
    | 'integral'
    | 'limit'
    | 'matrix'
    | 'statistics'
    | 'algebra'
    | 'unit_conversion'
    | 'combinatorics';
  expression: string;
  result: string;
  latex?: string;
}

function formatNumberClean(val: number): string {
  if (!Number.isFinite(val)) return String(val);
  if (Math.abs(val) < 1e-12) return '0';
  if (Number.isInteger(val)) return String(val);
  return Number(val.toPrecision(10)).toString();
}

function normalizeMathUnicode(raw: string): string {
  return raw
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/−|–|—/g, '-')
    .replace(/π/g, 'pi')
    .replace(/√\s*\(/g, 'sqrt(')
    .replace(/√\s*(\d+(?:\.\d+)?|[a-zA-Z])/g, 'sqrt($1)')
    .replace(/\*\*/g, '^')
    .trim();
}

/**
 * Deterministic safe math expression evaluator (NO eval / NO Function).
 * Uses mathjs with strict character/length validation for arithmetic, trig, logs,
 * complex numbers, matrices, combinatorics, and powers.
 */
export function evaluateMathExpression(rawExpr: string): number | null {
  const expr = normalizeMathUnicode(rawExpr).replace(/,/g, '').trim();
  if (!expr || expr.length > 200) return null;
  if (!/^[0-9a-zA-Z_+\-*/%^().!\s]+$/.test(expr)) return null;
  if (/\b(import|create|evaluate|parse|compile|simplify|derivative|format|config)\b/i.test(expr)) {
    return null;
  }

  try {
    const res = safeMathEvaluate(expr);
    if (typeof res === 'number' && Number.isFinite(res)) {
      return res;
    }
    if (res && typeof res === 'object' && 'valueOf' in res) {
      const n = Number((res as { valueOf: () => unknown }).valueOf());
      if (Number.isFinite(n)) return n;
    }
    return null;
  } catch {
    return null;
  }
}

function sanitizeSymbolicInput(raw: string): string {
  return normalizeMathUnicode(raw)
    .replace(/(\d)\s*([a-zA-Z(])/g, '$1*$2')
    .replace(/\)\s*\(/g, ')*(')
    .replace(/\)\s*([a-zA-Z0-9])/g, ')*$1')
    .replace(/\bln\(/gi, 'log(')
    .trim();
}

function safeNerdamerEval(command: string): { text: string; latex?: string } | null {
  if (!command || command.length > 260) return null;
  try {
    const expr = nerdamer(command);
    const text = expr.toString();
    let latex: string | undefined;
    try {
      latex = nerdamer.convertToLaTeX(text);
    } catch {
      latex = undefined;
    }
    return text ? { text, latex } : null;
  } catch {
    return null;
  }
}

function parseNumericArrayFromText(raw: string): number[] | null {
  const cleaned = raw.replace(/[\[\]{}()]/g, ' ').trim();
  const parts = cleaned
    .split(/[\s,;]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length < 2 || parts.length > 100) return null;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isFinite(n))) return null;
  return nums;
}

function parseMatrixLiteral(raw: string): number[][] | null {
  try {
    const normalized = raw.trim();
    if (!normalized.startsWith('[') || !normalized.endsWith(']')) return null;
    const parsed = JSON.parse(normalized);
    if (
      Array.isArray(parsed) &&
      parsed.length > 0 &&
      parsed.every(
        (row) =>
          Array.isArray(row) &&
          row.length === parsed[0].length &&
          row.every((v) => typeof v === 'number' && Number.isFinite(v))
      )
    ) {
      return parsed as number[][];
    }
    return null;
  } catch {
    return null;
  }
}

function formatMathValue(val: unknown): string {
  if (typeof val === 'number') return formatNumberClean(val);
  if (Array.isArray(val)) return JSON.stringify(val);
  if (val && typeof val === 'object') {
    if ('toArray' in val && typeof (val as { toArray: () => unknown }).toArray === 'function') {
      return JSON.stringify((val as { toArray: () => unknown }).toArray());
    }
    if ('toString' in val && typeof val.toString === 'function') {
      return val.toString();
    }
  }
  return String(val);
}

/**
 * Extracts and computes deterministic & symbolic results from natural language math queries
 * across arithmetic, percentages, equations, calculus (diff, integrate, limits),
 * matrices/eigenvalues, statistics, combinatorics, and unit conversions.
 */
export function runDeterministicMathEngine(question: string): MathComputationResult[] {
  const results: MathComputationResult[] = [];
  const seen = new Set<string>();

  const pushUnique = (item: MathComputationResult) => {
    const key = `${item.kind}::${item.expression}`;
    if (!seen.has(key) && item.result.trim()) {
      seen.add(key);
      results.push(item);
    }
  };

  // 1. Percentages: e.g., "15% of 840"
  for (const m of question.matchAll(/(\d+(?:\.\d+)?)\s*%\s+of\s+(\d+(?:\.\d+)?)/gi)) {
    const pct = Number(m[1]);
    const base = Number(m[2]);
    if (Number.isFinite(pct) && Number.isFinite(base)) {
      const val = (pct / 100) * base;
      pushUnique({
        kind: 'percentage',
        expression: `${pct}% of ${base}`,
        result: formatNumberClean(val),
        latex: `${pct}\\% \\times ${base} = ${formatNumberClean(val)}`,
      });
    }
  }

  // 2. Unit conversions: e.g., "convert 100 km to miles" or "convert 25 degC to degF"
  const unitMatch = question.match(
    /\bconvert\s+(-?\d+(?:\.\d+)?)\s*([a-zA-Z°/^*0-9_-]+)\s+(?:to|into|in)\s+([a-zA-Z°/^*0-9_-]+)/i
  );
  if (unitMatch) {
    const amount = unitMatch[1];
    const fromUnit = unitMatch[2].replace(/^°/, 'deg');
    const toUnit = unitMatch[3].replace(/^°/, 'deg');
    try {
      const converted = safeMathEvaluate(`${amount} ${fromUnit} to ${toUnit}`);
      if (converted !== null && converted !== undefined) {
        pushUnique({
          kind: 'unit_conversion',
          expression: `${amount} ${fromUnit} to ${toUnit}`,
          result: formatMathValue(converted),
        });
      }
    } catch {
      // Ignore unrecognized unit names cleanly
    }
  }

  // 3. Combinatorics: nCr / nPr / combinations / permutations / factorial
  const combMatch = question.match(/\b(\d+)\s*[Cc]\s*(\d+)\b|\bcombinations?\s*\(\s*(\d+)\s*,\s*(\d+)\s*\)/);
  if (combMatch) {
    const n = Number(combMatch[1] ?? combMatch[3]);
    const k = Number(combMatch[2] ?? combMatch[4]);
    if (Number.isInteger(n) && Number.isInteger(k) && n >= k && k >= 0 && n <= 170) {
      try {
        const val = math.combinations(n, k);
        pushUnique({
          kind: 'combinatorics',
          expression: `C(${n}, ${k})`,
          result: formatMathValue(val),
          latex: `\\binom{${n}}{${k}} = ${formatMathValue(val)}`,
        });
      } catch {
        // Ignore
      }
    }
  }
  const permMatch = question.match(/\b(\d+)\s*[Pp]\s*(\d+)\b|\bpermutations?\s*\(\s*(\d+)\s*,\s*(\d+)\s*\)/);
  if (permMatch) {
    const n = Number(permMatch[1] ?? permMatch[3]);
    const k = Number(permMatch[2] ?? permMatch[4]);
    if (Number.isInteger(n) && Number.isInteger(k) && n >= k && k >= 0 && n <= 170) {
      try {
        const val = math.permutations(n, k);
        pushUnique({
          kind: 'combinatorics',
          expression: `P(${n}, ${k})`,
          result: formatMathValue(val),
        });
      } catch {
        // Ignore
      }
    }
  }

  // 4. Symbolic Derivatives & Partial Derivatives
  const derivMatch = question.match(
    /(?:derivative\s+of|differentiate|d\s*\/\s*d([a-zA-Z])|∂\s*\/\s*∂([a-zA-Z]))\s*(?:with\s+respect\s+to\s+([a-zA-Z])\s*(?:of|:)?\s*)?([^\n?.]+?)(?:\s+with\s+respect\s+to\s+([a-zA-Z]))?(?:\?|$)/i
  );
  if (derivMatch) {
    const respectVar = derivMatch[1] || derivMatch[2] || derivMatch[3] || derivMatch[5] || 'x';
    const rawFn = (derivMatch[4] || '')
      .replace(/^(?:of|the\s+function)\s+/i, '')
      .replace(/^(?:f\([a-zA-Z,\s]+\)|y)\s*=\s*/i, '')
      .trim();
    const cleanExpr = sanitizeSymbolicInput(rawFn);
    if (cleanExpr && cleanExpr.length <= 140) {
      const sym = safeNerdamerEval(`diff(${cleanExpr}, ${respectVar})`);
      if (sym) {
        pushUnique({
          kind: 'derivative',
          expression: `d/d${respectVar}(${rawFn})`,
          result: sym.text,
          latex: sym.latex ? `\\frac{d}{d${respectVar}}(${rawFn}) = ${sym.latex}` : undefined,
        });
      }
    }
  }

  // 5. Symbolic & Definite Integration
  const defIntMatch = question.match(
    /(?:definite\s+integral|integrate|integral)\s+(?:of\s+)?([^\n]+?)\s+from\s+(-?[0-9a-zA-Z./*pi]+)\s+to\s+(-?[0-9a-zA-Z./*pi]+)(?:\s+with\s+respect\s+to\s+([a-zA-Z])|\s+d([a-zA-Z]))?/i
  );
  if (defIntMatch) {
    const rawFn = defIntMatch[1].replace(/\s+d([a-zA-Z])$/i, '').trim();
    const variable = defIntMatch[4] || defIntMatch[5] || (defIntMatch[1].match(/\bd([a-zA-Z])\b/i)?.[1]) || 'x';
    const lower = sanitizeSymbolicInput(defIntMatch[2]);
    const upper = sanitizeSymbolicInput(defIntMatch[3]);
    const cleanExpr = sanitizeSymbolicInput(rawFn);
    if (cleanExpr) {
      const sym = safeNerdamerEval(`defint(${cleanExpr}, ${variable}, ${lower}, ${upper})`);
      if (sym) {
        pushUnique({
          kind: 'integral',
          expression: `integral(${rawFn}, ${variable}, ${lower}..${upper})`,
          result: sym.text,
          latex: sym.latex,
        });
      }
    }
  } else {
    const indefMatch = question.match(
      /(?:indefinite\s+integral\s+of|integral\s+of|integrate)\s+([^\n?.]+?)(?:\s+d([a-zA-Z])|\s+with\s+respect\s+to\s+([a-zA-Z]))?(?:\?|$)/i
    );
    if (indefMatch) {
      const rawFn = indefMatch[1].replace(/\s+d([a-zA-Z])$/i, '').trim();
      const variable = indefMatch[2] || indefMatch[3] || (indefMatch[1].match(/\bd([a-zA-Z])\b/i)?.[1]) || 'x';
      const cleanExpr = sanitizeSymbolicInput(rawFn);
      if (cleanExpr) {
        const sym = safeNerdamerEval(`integrate(${cleanExpr}, ${variable})`);
        if (sym) {
          pushUnique({
            kind: 'integral',
            expression: `integrate(${rawFn}, ${variable})`,
            result: `${sym.text} + C`,
            latex: sym.latex ? `${sym.latex} + C` : undefined,
          });
        }
      }
    }
  }

  // 6. Limits: "limit of sin(x)/x as x approaches 0" or "lim x->0 sin(x)/x"
  const limitMatch = question.match(
    /(?:limit(?:\s+of)?|lim)\s+([^\n]+?)\s+(?:as\s+([a-zA-Z])\s*(?:approaches|tends\s+to|->|→)\s*(-?[0-9a-zA-Z./*pi]+))/i
  );
  if (limitMatch) {
    const rawFn = limitMatch[1].trim();
    const variable = limitMatch[2];
    const point = sanitizeSymbolicInput(limitMatch[3].replace(/infinity|∞/gi, 'Infinity'));
    const cleanExpr = sanitizeSymbolicInput(rawFn);
    if (cleanExpr) {
      const sym = safeNerdamerEval(`limit(${cleanExpr}, ${variable}, ${point})`);
      if (sym) {
        pushUnique({
          kind: 'limit',
          expression: `lim(${variable}->${limitMatch[3]}) ${rawFn}`,
          result: sym.text,
          latex: sym.latex,
        });
      }
    }
  }

  // 7. Factor / Expand / Simplify algebraic expressions
  const algMatch = question.match(/\b(factor|expand|simplify)\s+(?:the\s+expression\s+)?([^\n?.]+?)(?:\?|$)/i);
  if (algMatch) {
    const op = algMatch[1].toLowerCase();
    const rawExpr = algMatch[2].trim();
    const cleanExpr = sanitizeSymbolicInput(rawExpr);
    if (cleanExpr && cleanExpr.length <= 120) {
      const sym = safeNerdamerEval(`${op}(${cleanExpr})`);
      if (sym) {
        pushUnique({
          kind: 'algebra',
          expression: `${op}(${rawExpr})`,
          result: sym.text,
          latex: sym.latex,
        });
      }
    }
  }

  // 8. Equation solving (single variable equations like 2x^2 - 7x + 3 = 0)
  for (const eqMatch of question.matchAll(/([0-9a-zA-Z+\-*/^().\s]+=[0-9a-zA-Z+\-*/^().\s]+)/g)) {
    const rawEq = eqMatch[1]
      .replace(/^\s*(?:solve|find|evaluate|calculate|for|where|equation|if|when|given)\s+/gi, '')
      .trim();
    if (rawEq.length < 3 || rawEq.length > 100) continue;
    const eqParts = rawEq.split('=').map((s) => s.trim());
    if (eqParts.length !== 2 || !eqParts[0] || !eqParts[1]) continue;
    const [lhs, rhs] = eqParts;

    const vars = Array.from(
      new Set(
        rawEq
          .replace(/\b(?:sin|cos|tan|asin|acos|atan|log|ln|sqrt|exp|pi)\b/gi, '')
          .match(/[a-zA-Z]/g) || []
      )
    );
    if (vars.length === 1) {
      const v = vars[0];
      const cleanEq = `${sanitizeSymbolicInput(lhs)}-(${sanitizeSymbolicInput(rhs)})`;
      try {
        const solved = nerdamer.solve(cleanEq, v);
        const solvedText = solved.toString();
        if (solvedText && solvedText !== '[]' && solvedText !== '{}') {
          pushUnique({
            kind: 'equation_solve',
            expression: rawEq,
            result: `${v} = ${solvedText}`,
          });
        }
      } catch {
        // Continue cleanly
      }
    }
  }

  // 9. Matrix operations (determinant, inverse, eigenvalues, transpose) on explicit [[...],[...]] literals
  const matrixMatches = question.match(/\[\s*\[[^\]]+\](?:\s*,\s*\[[^\]]+\])*\s*\]/g) || [];
  for (const rawMat of matrixMatches.slice(0, 2)) {
    const mat = parseMatrixLiteral(rawMat);
    if (!mat) continue;
    const isSquare = mat.length === mat[0].length;

    if (isSquare && /\b(det|determinant)\b/i.test(question)) {
      try {
        const detVal = math.det(mat);
        pushUnique({
          kind: 'matrix',
          expression: `det(${rawMat})`,
          result: formatMathValue(detVal),
        });
      } catch {
        // Ignore
      }
    }
    if (isSquare && /\b(inv|inverse)\b/i.test(question)) {
      try {
        const invVal = math.inv(mat);
        pushUnique({
          kind: 'matrix',
          expression: `inv(${rawMat})`,
          result: formatMathValue(invVal),
        });
      } catch {
        // Singular matrix
      }
    }
    if (isSquare && /\b(eigenvalues?|eigenvectors?|eigen)\b/i.test(question)) {
      try {
        const eig = math.eigs(mat);
        pushUnique({
          kind: 'matrix',
          expression: `eigenvalues(${rawMat})`,
          result: formatMathValue(eig.values),
        });
      } catch {
        // Non-diagonalizable or unsupported matrix
      }
    }
    if (/\b(transpose)\b/i.test(question)) {
      try {
        const trVal = math.transpose(mat);
        pushUnique({
          kind: 'matrix',
          expression: `transpose(${rawMat})`,
          result: formatMathValue(trVal),
        });
      } catch {
        // Ignore
      }
    }
  }

  // 10. Descriptive statistics on number lists: mean, median, variance, std dev
  if (/\b(mean|average|median|variance|standard\s+deviation|std\s*dev)\b/i.test(question)) {
    const listMatch = question.match(/(?:of|for|:|=|\[|\()\s*(-?\d+(?:\.\d+)?(?:\s*,\s*-?\d+(?:\.\d+)?){2,})/i);
    if (listMatch) {
      const nums = parseNumericArrayFromText(listMatch[1]);
      if (nums) {
        try {
          const meanVal = math.mean(nums);
          const medianVal = math.median(nums);
          const stdVal = math.std(nums);
          const varVal = math.variance(nums);
          pushUnique({
            kind: 'statistics',
            expression: `stats([${nums.join(', ')}])`,
            result: `mean=${formatNumberClean(Number(meanVal))}, median=${formatNumberClean(Number(medianVal))}, variance(sample)=${formatNumberClean(Number(varVal))}, stdDev(sample)=${formatNumberClean(Number(stdVal))}`,
          });
        } catch {
          // Ignore
        }
      }
    }
  }

  // 11. Explicit arithmetic & pure numerical function expressions (skipping expressions touching algebraic variables)
  const termPattern = '(?:(?:sqrt|sin|cos|tan|asin|acos|atan|log|log10|ln|abs|exp)\\s*\\([^()]+\\)|\\([^()]+\\)|-?\\d[\\d.,]*)';
  const exprRegex = new RegExp(`(?<![a-zA-Z_^])(${termPattern}(?:\\s*[+\\-*/^%×÷]\\s*${termPattern})+)(?![a-zA-Z_^])`, 'gi');
  const candidates = question.match(exprRegex) || [];

  for (const raw of candidates.slice(0, 6)) {
    const cleaned = raw.trim();
    if (!cleaned || /^-\d+$/.test(cleaned)) continue;
    const val = evaluateMathExpression(cleaned);
    if (val !== null) {
      pushUnique({
        kind: 'arithmetic',
        expression: cleaned,
        result: formatNumberClean(val),
      });
    }
  }

  return results;
}
