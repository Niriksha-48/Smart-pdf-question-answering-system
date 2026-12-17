import { Type } from '@google/genai';
import {
  ConversationTurn,
  generateTextWithFallback,
  getGeminiClient,
  isGeminiConfigured,
} from './gemini.js';
import { generateId } from './pdfProcessor.js';
import { DiagramCategory, DiagramVisualArtifact, PdfFinding } from '../agents/types.js';

const VALID_MERMAID_HEADER_REGEX =
  /^(?:flowchart|graph|sequenceDiagram|classDiagram|stateDiagram(?:-v2)?|erDiagram|mindmap|timeline|gitGraph|pie|gantt)\b/i;

function detectDiagramCategory(question: string): {
  category: DiagramCategory;
  preferredFormat: 'mermaid' | 'svg';
} {
  const q = question.toLowerCase();

  if (/\b(circuit|resistor|capacitor|transistor|inductor|op-amp|logic\s+gate|schematic|voltage\s+source|led\s+circuit|ohm)\b/i.test(q)) {
    return { category: 'circuit', preferredFormat: 'svg' };
  }
  if (/\b(human\s+heart|heart\s+diagram|water\s+cycle|plant\s+cell|animal\s+cell|photosynthesis\s+diagram|solar\s+system\s+diagram|atom\s+diagram|dna\s+diagram|digestive|respiratory|neuron\s+diagram|carbon\s+cycle|nitrogen\s+cycle|mitosis|meiosis|anatomy|labeled\s+diagram|labelled\s+diagram)\b/i.test(q)) {
    return { category: 'educational', preferredFormat: 'svg' };
  }
  if (/\b(er\s+diagram|entity[- ]relationship|database\s+schema|erd)\b/i.test(q)) {
    return { category: 'er_diagram', preferredFormat: 'mermaid' };
  }
  if (/\b(uml|class\s+diagram|sequence\s+diagram|state\s+diagram|state\s+machine|use\s+case|activity\s+diagram)\b/i.test(q)) {
    return { category: 'uml', preferredFormat: 'mermaid' };
  }
  if (/\b(binary\s+tree|bst\b|avl\s+tree|red[- ]black\s+tree|heap\s+tree|trie\b|b-tree|spanning\s+tree)\b/i.test(q)) {
    return { category: 'binary_tree', preferredFormat: 'mermaid' };
  }
  if (/\b(bfs|dfs|breadth[- ]first|depth[- ]first|graph\s+traversal|tree\s+traversal|directed\s+graph|undirected\s+graph|weighted\s+graph|dijkstra|shortest\s+path|topological\s+sort|\bdag\b|data\s+structure|linked\s+list|stack|queue|hash\s+table)\b/i.test(q)) {
    return { category: 'data_structure', preferredFormat: 'mermaid' };
  }
  if (/\b(network\s+architecture|network\s+topology|osi\s+model|tcp\/ip|tcp\s+handshake|dns\b|http\s+lifecycle|vpc|load\s+balancer|firewall|router|subnet)\b/i.test(q)) {
    return { category: 'network', preferredFormat: 'mermaid' };
  }
  if (/\b(ai\s+agent|multi[- ]agent|agent\s+workflow|rag\s+pipeline|llm\s+pipeline|orchestrator|neural\s+network|transformer\s+architecture)\b/i.test(q)) {
    return { category: 'agent_workflow', preferredFormat: 'mermaid' };
  }
  if (/\b(system\s+architecture|microservices|cloud\s+architecture|backend\s+architecture|full[- ]stack\s+architecture)\b/i.test(q)) {
    return { category: 'system_architecture', preferredFormat: 'mermaid' };
  }
  if (/\b(structure\s+of\s+a\s+computer|computer\s+architecture|von\s+neumann|cpu\s+architecture|block\s+diagram)\b/i.test(q)) {
    return { category: 'block_diagram', preferredFormat: 'mermaid' };
  }
  if (/\b(flowchart|flow\s+chart|process\s+flow|workflow|decision\s+tree|algorithm\s+flow|pipeline|lifecycle)\b/i.test(q)) {
    return { category: 'flowchart', preferredFormat: 'mermaid' };
  }

  return { category: 'flowchart', preferredFormat: 'mermaid' };
}

/**
 * Strips markdown code fences, normalizes Mermaid syntax, quotes special characters in labels,
 * and ensures valid Mermaid structure so mermaid.render() renders a crisp visual SVG every time.
 */
export function sanitizeMermaidCode(raw: string): string {
  let code = raw.trim();
  const fenceMatch = code.match(/```(?:mermaid)?\s*([\s\S]*?)```/i);
  if (fenceMatch) {
    code = fenceMatch[1].trim();
  }

  code = code
    .replace(/\r\n/g, '\n')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .trim();

  // Strip any leading conversational lines before the Mermaid diagram declaration
  const lines = code.split('\n');
  const headerIdx = lines.findIndex((line) => VALID_MERMAID_HEADER_REGEX.test(line.trim()));
  if (headerIdx > 0) {
    code = lines.slice(headerIdx).join('\n').trim();
  }

  // Reject raw ASCII box-drawing art pretending to be Mermaid
  if (/[┌─┐│└┘├┤┬┴┼═║╔╗╚╝]{2,}/.test(code)) {
    return '';
  }

  // Expand collapsed single-line Mermaid outputs (common when JSON serializers omit \n)
  code = code
    .replace(/^((?:flowchart|graph)\s+(?:TD|TB|BT|RL|LR))\s+(?=\S)/i, '$1\n')
    .replace(/^(sequenceDiagram|classDiagram|stateDiagram(?:-v2)?|erDiagram|mindmap|timeline|gitGraph)\s+(?=\S)/i, '$1\n')
    .replace(/;\s*(?=\S)/g, ';\n')
    .replace(/\s+(subgraph\s+[A-Za-z0-9_]+(?:\s*\["[^"]*"\])?)/gi, '\n$1')
    .replace(/(subgraph\s+[A-Za-z0-9_]+\s*\["[^"]*"\])\s+(?=\S)/gi, '$1\n  ')
    .replace(/\s+\bend\b(?=\s+(?:subgraph|classDef|class|style|linkStyle|[A-Za-z0-9_]+|$))/gi, '\nend\n')
    .replace(/\s+(classDef|class|style|linkStyle)\s+/gi, '\n$1 ');

  const isFlowchart = /^(?:flowchart|graph)\b/i.test(code);

  if (isFlowchart) {
    // Split multiple edges that were collapsed onto a single line (e.g. `B1((A)) --> B2((B)) B1 --> B3((C))`)
    code = code
      .split('\n')
      .flatMap((line) => {
        const trimmed = line.trim();
        if (!trimmed || /^(?:flowchart|graph|subgraph|end|classDef|class|style|linkStyle)\b/i.test(trimmed)) {
          return [line];
        }
        // Insert newline between a closing node token (], ), }) and a subsequent edge start (`NodeId ... -->`)
        const expanded = line.replace(
          /([\]\)\}])\s+(?=[A-Za-z][A-Za-z0-9_]*(?:\s*(?:\[|\(|\{)[^\n\]\)\}]*[\]\)\}])?\s*(?:-->|---|-\.->|==>|<-->))/g,
          '$1\n  '
        );
        return expanded.split('\n');
      })
      .join('\n');

    // Normalize HTML <br/> tags inside labels to clean separators safe under securityLevel: 'strict'
    code = code.replace(/<br\s*\/?>/gi, ' — ');

    // Fix unquoted subgraph titles that contain parentheses, colons, or spaces:
    // e.g. `subgraph BFS: Level-by-Level (Queue)` -> `subgraph SG1["BFS: Level-by-Level (Queue)"]`
    let sgCounter = 1;
    code = code
      .split('\n')
      .map((line) => {
        const trimmed = line.trim();
        if (!/^subgraph\s+/i.test(trimmed)) return line;
        // Already formatted like `subgraph ID["Title"]` or `subgraph ID`
        if (/^subgraph\s+[A-Za-z0-9_]+\s*\["[^"]*"\]\s*$/i.test(trimmed)) return line;
        if (/^subgraph\s+[A-Za-z0-9_]+\s*$/i.test(trimmed)) return line;
        const indent = line.match(/^\s*/)?.[0] || '';
        const titleRaw = trimmed.replace(/^subgraph\s+/i, '').trim().replace(/^["']|["']$/g, '');
        const safeTitle = titleRaw.replace(/"/g, "'");
        const id = `SG${sgCounter++}`;
        return `${indent}subgraph ${id}["${safeTitle}"]`;
      })
      .join('\n');

    // Quote unquoted square-bracket node labels that contain parentheses, colons, slashes, commas, or symbols
    code = code.replace(
      /(\b[A-Za-z][A-Za-z0-9_]*)\[([^\]"\n]*[():/,&+#=?<>][^\]"\n]*)\]/g,
      (_m, id: string, label: string) => `${id}["${label.replace(/"/g, "'").trim()}"]`
    );

    // Quote unquoted diamond labels with special characters: D{Is valid?} -> D{"Is valid?"}
    code = code.replace(
      /(\b[A-Za-z][A-Za-z0-9_]*)\{([^\}"\n]*[():/,&+#=?<>][^}"\n]*)\}/g,
      (_m, id: string, label: string) => `${id}{"${label.replace(/"/g, "'").trim()}"}`
    );

    // Quote unquoted circular node labels with special characters: C((1: Root)) -> C(("1: Root"))
    code = code.replace(
      /(\b[A-Za-z][A-Za-z0-9_]*)\(\(([^)"\n]*[:/,&+#=?<>][^)"\n]*)\)\)/g,
      (_m, id: string, label: string) => `${id}(("${label.replace(/"/g, "'").trim()}"))`
    );
  }

  return code.trim();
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

  // Ensure the SVG actually draws vector geometry (not just empty <svg> or plain text)
  const hasShapes = /<(?:path|rect|circle|ellipse|polygon|polyline|line)\b/i.test(svg);
  if (!hasShapes) {
    return null;
  }

  return svg;
}

/**
 * Generates structured technical diagrams (Mermaid) or clean educational/circuit vector diagrams (SVG),
 * grounded in uploaded PDF passages whenever PDFs are selected. Never outputs ASCII art.
 */
export async function generateDiagramVisual(params: {
  question: string;
  pdfFinding?: PdfFinding;
  history?: ConversationTurn[];
  preferredFormatOverride?: 'svg' | 'mermaid';
  fallbackSubtitlePrefix?: string;
}): Promise<{ artifact: DiagramVisualArtifact | null; explanationHint: string; errorMessage?: string }> {
  const {
    question,
    pdfFinding,
    history = [],
    preferredFormatOverride,
    fallbackSubtitlePrefix,
  } = params;
  const detected = detectDiagramCategory(question);
  const category: DiagramCategory =
    preferredFormatOverride === 'svg' && detected.preferredFormat !== 'svg'
      ? 'educational'
      : detected.category;
  const preferredFormat = preferredFormatOverride || detected.preferredFormat;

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

  const ai = getGeminiClient(35000);

  const formatGuidelines =
    preferredFormat === 'svg'
      ? `OUTPUT FORMAT: Clean, publication-grade standalone SVG ("svg").
SVG DESIGN RULES:
- Use <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 840 520"> with a crisp light canvas background (<rect width="840" height="520" rx="12" fill="#f8fafc" />).
- Use clean, rich vector geometry (at least 12-20 distinct SVG elements: smooth curves/paths, ellipses, rounded rects, directional arrowheads via <defs><marker id="arrow" ...>, subtle drop-shadow or tint fills, legend box) with a cohesive palette (#0f172a dark ink, #4f46e5 indigo, #0284c7 sky blue, #dc2626 crimson for oxygenated blood/VCC, #2563eb blue for deoxygenated/water, #059669 emerald, #d97706 amber).
- Every label MUST have legible typography (font-family="Plus Jakarta Sans, system-ui, sans-serif", font-size="13" to "16", fill="#0f172a"), generous spacing, and ZERO overlapping text.
- For circuit diagrams: draw standard IEC/IEEE symbols (zigzag resistors, parallel-plate capacitors, battery long/short plates, LED triangle+bar, ground symbol, labeled nodes & values, orthogonal wire routing).
- For educational/anatomical diagrams (e.g. human heart, water cycle, cell): clearly depict the real structural parts with directional flow arrows and clean callout leader lines.
- NEVER use ASCII art or monospace text diagrams inside the SVG.`
      : `OUTPUT FORMAT: Valid, clean Mermaid.js diagram syntax ("mermaid").
MERMAID DESIGN & SYNTAX RULES:
- CRITICAL FORMATTING: Put EVERY statement (header, subgraph, edge, end, classDef, class) on its OWN SEPARATE LINE using \\n newline characters inside the JSON string. NEVER collapse multiple statements onto a single line!
- Start DIRECTLY with the valid Mermaid diagram declaration on line 1:
  * Flowcharts / Binary Trees / Graphs (BFS, DFS, DAG, weighted graphs) / Data Structures / Block Diagrams / System & Network Architecture / AI Agent Workflows: "flowchart TD" or "flowchart LR"
  * UML Sequence: "sequenceDiagram"
  * UML Class: "classDiagram"
  * UML State: "stateDiagram-v2"
  * Entity-Relationship: "erDiagram"
- ALWAYS wrap node labels in double quotes: e.g., A["Root Node A"] --> B["Node B"]. Never leave unquoted parentheses, colons, or slashes inside brackets.
- Use simple alphanumeric node IDs ONLY (A, B, N1, CPU, DB, BFS_A, DFS_A) with NO spaces, dashes, or punctuation in node IDs.
- For subgraphs, ALWAYS use explicit ID + quoted title syntax on its own line: e.g. subgraph SG1["BFS: Level-by-Level (Queue)"] ... end.
- For comparisons like BFS vs DFS, show BOTH algorithms clearly in labeled subgraphs on the same example graph (using unique node IDs like B1, B2 vs D1, D2) with edge labels indicating traversal order (e.g., |"1st"| , |"2nd"| , |"3rd"|) AND styled nodes using classDef!
- Add crisp, readable styling via classDef for flowcharts (e.g., classDef root fill:#4f46e5,stroke:#312e81,color:#ffffff,stroke-width:2px; classDef level1 fill:#e0e7ff,stroke:#4f46e5,color:#1e1b4b,stroke-width:1.5px; classDef level2 fill:#ecfdf5,stroke:#059669,color:#064e3b,stroke-width:1.5px;).
- NEVER use HTML <br> tags, NEVER use ASCII box-drawing characters, and NEVER wrap the code in markdown backticks inside the JSON string.`;

  const basePrompt = `You are a Technical & Educational Diagram Architect.
Generate a clear, accurate, visually attractive vector diagram for the user's request.
NEVER generate ASCII art, box-drawing characters, or plain-text layouts.

USER REQUEST:
${question}

TARGET DIAGRAM CATEGORY: ${category}
PREFERRED FORMAT: ${preferredFormat}
${pdfContext ? `\nSOURCE PDF CONTENT (ground every node/label accurately in these PDF passages):\n${pdfContext}\n` : ''}
${recentHistory ? `\nCONVERSATION CONTEXT:\n${recentHistory}\n` : ''}

${formatGuidelines}

Return structured JSON with title, subtitle, diagramFormat ("mermaid" or "svg"), code (raw Mermaid syntax or standalone <svg>...</svg>), and explanationHint (2-sentence summary of what the diagram depicts).`;

  const attemptGenerate = async (extraCorrection?: string) => {
    const response = await generateTextWithFallback(
      ai,
      extraCorrection ? `${basePrompt}\n\nIMPORTANT CORRECTION: ${extraCorrection}` : basePrompt,
      {
        temperature: 0.15,
        maxOutputTokens: 2800,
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
      return { ok: false as const, reason: 'Diagram architect returned empty diagram code.' };
    }

    const formatSubtitle = (rawSub?: string, fmt?: 'svg' | 'mermaid') => {
      const cleaned = rawSub?.trim();
      if (!fallbackSubtitlePrefix) return cleaned || undefined;
      const prefix =
        fallbackSubtitlePrefix ||
        (fmt === 'svg' ? 'Alternative Labeled SVG Illustration' : 'Alternative Mermaid Diagram');
      return cleaned ? `${prefix} · ${cleaned}` : prefix;
    };

    if (chosenFormat === 'svg') {
      const sanitizedSvg = sanitizeSvgMarkup(rawCode);
      if (!sanitizedSvg) {
        return { ok: false as const, reason: 'Generated SVG markup failed structural validation.' };
      }
      return {
        ok: true as const,
        artifact: {
          id: generateId(),
          kind: 'diagram' as const,
          diagramFormat: 'svg' as const,
          diagramCategory: category,
          title: parsed.title?.trim() || 'Visual Diagram',
          subtitle: formatSubtitle(parsed.subtitle, 'svg'),
          code: sanitizedSvg,
        },
        explanationHint:
          parsed.explanationHint?.trim() || `Created a labeled SVG illustration: ${parsed.title || category}.`,
      };
    }

    const sanitizedMermaid = sanitizeMermaidCode(rawCode);
    if (sanitizedMermaid.length < 15 || !VALID_MERMAID_HEADER_REGEX.test(sanitizedMermaid)) {
      return { ok: false as const, reason: 'Generated Mermaid diagram lacked a valid Mermaid diagram header.' };
    }

    return {
      ok: true as const,
      artifact: {
        id: generateId(),
        kind: 'diagram' as const,
        diagramFormat: 'mermaid' as const,
        diagramCategory: category,
        title: parsed.title?.trim() || 'Technical Diagram',
        subtitle: formatSubtitle(parsed.subtitle, 'mermaid'),
        code: sanitizedMermaid,
      },
      explanationHint:
        parsed.explanationHint?.trim() ||
        `Created a Mermaid ${category.replace(/_/g, ' ')}: ${parsed.title || 'Diagram'}.`,
    };
  };

  try {
    const first = await attemptGenerate();
    if (first.ok) {
      return { artifact: first.artifact, explanationHint: first.explanationHint };
    }

    // Automatic second attempt with explicit correction if first output was malformed
    const retry = await attemptGenerate(
      `Previous output was invalid (${first.reason}). Output clean, strictly valid ${preferredFormat.toUpperCase()} syntax starting immediately with ${
        preferredFormat === 'svg' ? '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 840 520">' : 'flowchart TD'
      }.`
    );
    if (retry.ok) {
      return { artifact: retry.artifact, explanationHint: retry.explanationHint };
    }

    return {
      artifact: null,
      explanationHint: '',
      errorMessage: retry.reason,
    };
  } catch (err) {
    return {
      artifact: null,
      explanationHint: '',
      errorMessage: err instanceof Error ? err.message : 'Diagram generation failed.',
    };
  }
}
