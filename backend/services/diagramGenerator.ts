import { Type } from '@google/genai';
import {
  ConversationTurn,
  generateTextWithFallback,
  getGeminiClient,
  isGeminiConfigured,
} from './gemini.js';
import { generateId } from './pdfProcessor.js';
import { DiagramCategory, DiagramVisualArtifact, PdfFinding } from '../agents/types.js';

function detectDiagramCategory(question: string): {
  category: DiagramCategory;
  preferredFormat: 'mermaid' | 'svg';
} {
  const q = question.toLowerCase();

  if (/\b(circuit|resistor|capacitor|transistor|inductor|op-amp|logic\s+gate|schematic|voltage\s+source|led\s+circuit|ohm)\b/i.test(q)) {
    return { category: 'circuit', preferredFormat: 'svg' };
  }
  if (/\b(human\s+heart|heart\s+diagram|water\s+cycle|plant\s+cell|animal\s+cell|photosynthesis\s+diagram|solar\s+system\s+diagram|atom\s+diagram|dna\s+diagram|digestive|respiratory|neuron\s+diagram|anatomy|labeled\s+diagram|labelled\s+diagram)\b/i.test(q)) {
    return { category: 'educational', preferredFormat: 'svg' };
  }
  if (/\b(er\s+diagram|entity[- ]relationship|database\s+schema|erd)\b/i.test(q)) {
    return { category: 'er_diagram', preferredFormat: 'mermaid' };
  }
  if (/\b(uml|class\s+diagram|sequence\s+diagram|state\s+diagram|use\s+case)\b/i.test(q)) {
    return { category: 'uml', preferredFormat: 'mermaid' };
  }
  if (/\b(binary\s+tree|bst|avl\s+tree|red[- ]black\s+tree|heap\s+tree|trie)\b/i.test(q)) {
    return { category: 'binary_tree', preferredFormat: 'mermaid' };
  }
  if (/\b(data\s+structure|linked\s+list|stack|queue|hash\s+table|graph\s+traversal|b-tree)\b/i.test(q)) {
    return { category: 'data_structure', preferredFormat: 'mermaid' };
  }
  if (/\b(network\s+architecture|network\s+topology|osi\s+model|tcp\/ip|vpc|load\s+balancer|firewall|router|subnet)\b/i.test(q)) {
    return { category: 'network', preferredFormat: 'mermaid' };
  }
  if (/\b(ai\s+agent|multi[- ]agent|agent\s+workflow|rag\s+pipeline|llm\s+pipeline|orchestrator)\b/i.test(q)) {
    return { category: 'agent_workflow', preferredFormat: 'mermaid' };
  }
  if (/\b(system\s+architecture|microservices|cloud\s+architecture|backend\s+architecture|full[- ]stack\s+architecture)\b/i.test(q)) {
    return { category: 'system_architecture', preferredFormat: 'mermaid' };
  }
  if (/\b(structure\s+of\s+a\s+computer|computer\s+architecture|von\s+neumann|cpu\s+architecture|block\s+diagram)\b/i.test(q)) {
    return { category: 'block_diagram', preferredFormat: 'mermaid' };
  }
  if (/\b(flowchart|flow\s+chart|process\s+flow|workflow|decision\s+tree|algorithm\s+flow)\b/i.test(q)) {
    return { category: 'flowchart', preferredFormat: 'mermaid' };
  }

  return { category: 'flowchart', preferredFormat: 'mermaid' };
}

/**
 * Strips markdown code fences and fixes common Mermaid quoting issues so mermaid.render succeeds cleanly.
 */
export function sanitizeMermaidCode(raw: string): string {
  let code = raw.trim();
  const fenceMatch = code.match(/```(?:mermaid)?\s*([\s\S]*?)```/i);
  if (fenceMatch) {
    code = fenceMatch[1].trim();
  }

  // Ensure line breaks are Unix-normalized and remove trailing semicolons that trip older parsers in some diagrams
  code = code.replace(/\r\n/g, '\n').trim();

  // Fix common unquoted parentheses inside square-bracket node labels: A[CPU (Central)] -> A["CPU (Central)"]
  code = code.replace(
    /(\b[A-Za-z0-9_]+)\[([^\]"\n]*[():][^\]"\n]*)\]/g,
    (_m, id: string, label: string) => `${id}["${label.replace(/"/g, "'")}"]`
  );

  // Remove HTML <script> tags if any ever appeared
  code = code.replace(/<script[\s\S]*?<\/script>/gi, '');

  return code;
}

/**
 * Strictly sanitizes generated SVG markup to prevent XSS and ensure responsive viewBox sizing.
 */
export function sanitizeSvgMarkup(raw: string): string | null {
  let svg = raw.trim();
  const fenceMatch = svg.match(/```(?:svg|xml|html)?\s*([\s\S]*?)```/i);
  if (fenceMatch) {
    svg = fenceMatch[1].trim();
  }

  const startIdx = svg.search(/<svg[\s>]/i);
  const endIdx = svg.toLowerCase().lastIndexOf('</svg>');
  if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx) {
    return null;
  }

  svg = svg.slice(startIdx, endIdx + 6);

  // Strip dangerous tags and event attributes
  svg = svg
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
    .replace(/<object[\s\S]*?<\/object>/gi, '')
    .replace(/<embed[^>]*>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(?:xlink:)?href\s*=\s*["']\s*(?:javascript:|data:text\/html|https?:\/\/)[^"']*["']/gi, '');

  // Ensure xmlns and responsive viewBox exist
  if (!/xmlns\s*=\s*["']http:\/\/www\.w3\.org\/2000\/svg["']/i.test(svg)) {
    svg = svg.replace(/<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  if (!/viewBox\s*=/i.test(svg)) {
    svg = svg.replace(/<svg/i, '<svg viewBox="0 0 800 500"');
  }

  return svg;
}

/**
 * Generates structured technical diagrams (Mermaid) or clean educational/circuit vector diagrams (SVG),
 * grounded in uploaded PDF passages whenever PDFs are selected.
 */
export async function generateDiagramVisual(params: {
  question: string;
  pdfFinding?: PdfFinding;
  history?: ConversationTurn[];
}): Promise<{ artifact: DiagramVisualArtifact | null; explanationHint: string; errorMessage?: string }> {
  const { question, pdfFinding, history = [] } = params;
  const { category, preferredFormat } = detectDiagramCategory(question);

  if (!isGeminiConfigured()) {
    return {
      artifact: null,
      explanationHint: '',
      errorMessage: 'Gemini API key is required on the backend to generate technical diagrams.',
    };
  }

  const pdfContext =
    pdfFinding?.executed && pdfFinding.chunks.length > 0
      ? pdfFinding.chunks
          .slice(0, 7)
          .map((c) => `[${c.filename} | Page ${c.pageNumber}]\n${c.content.slice(0, 750)}`)
          .join('\n\n---\n\n')
      : '';

  const recentHistory = history
    .slice(-4)
    .map((h) => `${h.role === 'user' ? 'User' : 'Assistant'}: ${h.content.slice(0, 800)}`)
    .join('\n\n');

  const ai = getGeminiClient(28000);

  const formatGuidelines =
    preferredFormat === 'svg'
      ? `OUTPUT FORMAT: Clean, publication-grade standalone SVG ("svg").
SVG DESIGN RULES:
- Use <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500"> with a crisp light canvas background (<rect width="800" height="500" rx="12" fill="#f8fafc" />).
- Use clean vector shapes (paths, ellipses, rounded rects, directional arrowheads via <defs><marker id="arrow" ...>), cohesive color palette (#1e293b dark ink, #4f46e5 indigo, #0284c7 sky blue, #dc2626 crimson for oxygenated blood/VCC, #2563eb blue for deoxygenated/water, #059669 emerald, #d97706 amber).
- Every label MUST have legible typography (font-family="system-ui, sans-serif", font-size="13" to "16", fill="#0f172a"), generous spacing, and ZERO overlapping text.
- For circuit diagrams: draw standard IEC/IEEE symbols (zigzag resistors, parallel-plate capacitors, battery long/short plates, LED triangle+bar, ground symbol, labeled nodes & values, orthogonal wire routing).
- For educational/anatomical diagrams (e.g. human heart, water cycle, cell): clearly depict the real structural parts with directional flow arrows and clean callout leader lines.`
      : `OUTPUT FORMAT: Valid, clean Mermaid.js diagram syntax ("mermaid").
MERMAID RULES:
- Start directly with the valid diagram declaration:
  * Flowcharts / Binary Trees / Data Structures / Block Diagrams / System & Network Architecture / AI Agent Workflows: "flowchart TD" or "flowchart LR"
  * UML Sequence: "sequenceDiagram"
  * UML Class: "classDiagram"
  * UML State: "stateDiagram-v2"
  * Entity-Relationship: "erDiagram"
- ALWAYS wrap node labels that contain spaces, parentheses, colons, slashes, or punctuation in double quotes: e.g., A["Control Unit (CU)"] --> B["ALU (Arithmetic & Logic)"].
- Keep node IDs simple alphanumeric (N1, CPU, DB, etc.) with NO spaces or hyphens inside IDs.
- Use subgraphs cleanly for architectural layers (e.g., subgraph Client, subgraph Backend, subgraph Storage).
- For binary trees, clearly show left/right branches and edge labels (e.g. |"Left"| and |"Right"|).
- Never wrap the code in markdown backticks inside the JSON string.`;

  try {
    const response = await generateTextWithFallback(
      ai,
      `You are a Technical & Educational Diagram Architect.
Generate a clear, accurate, readable visual diagram for the user's request.

USER REQUEST:
${question}

TARGET DIAGRAM CATEGORY: ${category}
PREFERRED FORMAT: ${preferredFormat}
${pdfContext ? `\nSOURCE PDF CONTENT (ground every node/label accurately in these PDF passages):\n${pdfContext}\n` : ''}
${recentHistory ? `\nCONVERSATION CONTEXT:\n${recentHistory}\n` : ''}

${formatGuidelines}

Return structured JSON with title, subtitle, diagramFormat ("mermaid" or "svg"), code (raw Mermaid syntax or standalone <svg>...</svg>), and explanationHint (2-sentence summary of what the diagram depicts).`,
      {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            subtitle: { type: Type.STRING },
            diagramFormat: { type: Type.STRING, enum: ['mermaid', 'svg'] },
            code: { type: Type.STRING },
            explanationHint: { type: Type.STRING },
          },
          required: ['title', 'diagramFormat', 'code', 'explanationHint'],
        },
      }
    );

    const parsed = JSON.parse((response.text ?? '{}').trim()) as {
      title?: string;
      subtitle?: string;
      diagramFormat?: 'mermaid' | 'svg';
      code?: string;
      explanationHint?: string;
    };

    const chosenFormat = parsed.diagramFormat === 'svg' ? 'svg' : 'mermaid';
    const rawCode = (parsed.code || '').trim();
    if (!rawCode) {
      return {
        artifact: null,
        explanationHint: '',
        errorMessage: 'Diagram architect returned empty diagram code.',
      };
    }

    if (chosenFormat === 'svg') {
      const sanitizedSvg = sanitizeSvgMarkup(rawCode);
      if (!sanitizedSvg) {
        return {
          artifact: null,
          explanationHint: '',
          errorMessage: 'Generated SVG markup failed structural validation.',
        };
      }
      return {
        artifact: {
          id: generateId(),
          kind: 'diagram',
          diagramFormat: 'svg',
          diagramCategory: category,
          title: parsed.title?.trim() || 'Visual Diagram',
          subtitle: parsed.subtitle?.trim() || undefined,
          code: sanitizedSvg,
        },
        explanationHint: parsed.explanationHint?.trim() || `Generated labeled SVG diagram: ${parsed.title || category}.`,
      };
    }

    const sanitizedMermaid = sanitizeMermaidCode(rawCode);
    if (sanitizedMermaid.length < 10) {
      return {
        artifact: null,
        explanationHint: '',
        errorMessage: 'Generated Mermaid diagram was incomplete.',
      };
    }

    return {
      artifact: {
        id: generateId(),
        kind: 'diagram',
        diagramFormat: 'mermaid',
        diagramCategory: category,
        title: parsed.title?.trim() || 'Technical Diagram',
        subtitle: parsed.subtitle?.trim() || undefined,
        code: sanitizedMermaid,
      },
      explanationHint: parsed.explanationHint?.trim() || `Generated Mermaid ${category.replace(/_/g, ' ')}: ${parsed.title || 'Diagram'}.`,
    };
  } catch (err) {
    return {
      artifact: null,
      explanationHint: '',
      errorMessage: err instanceof Error ? err.message : 'Diagram generation failed.',
    };
  }
}
