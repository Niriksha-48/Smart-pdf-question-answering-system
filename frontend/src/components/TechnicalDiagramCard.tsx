import { useEffect, useId, useState } from 'react';
import mermaid from 'mermaid';
import { AlertCircle, Check, Code2, Copy, Download, Loader2, Maximize2, Workflow } from 'lucide-react';
import { DiagramVisualArtifact } from '../types';

interface TechnicalDiagramCardProps {
  artifact: DiagramVisualArtifact;
  expanded?: boolean;
  onExpand?: () => void;
}

let mermaidInitialized = false;

function ensureMermaidInitialized() {
  if (mermaidInitialized) return;
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme: 'base',
    fontFamily: 'Plus Jakarta Sans, system-ui, -apple-system, sans-serif',
    themeVariables: {
      primaryColor: '#eef2ff',
      primaryTextColor: '#0f172a',
      primaryBorderColor: '#4f46e5',
      secondaryColor: '#f0f9ff',
      secondaryTextColor: '#0c4a6e',
      secondaryBorderColor: '#0284c7',
      tertiaryColor: '#ecfdf5',
      tertiaryTextColor: '#064e3b',
      tertiaryBorderColor: '#059669',
      lineColor: '#475569',
      textColor: '#0f172a',
      mainBkg: '#ffffff',
      clusterBkg: '#f8fafc',
      clusterBorder: '#cbd5e1',
      edgeLabelBackground: '#ffffff',
      fontSize: '14px',
    },
    flowchart: {
      useMaxWidth: true,
      curve: 'basis',
      nodeSpacing: 44,
      rankSpacing: 52,
      padding: 14,
    },
    sequence: {
      useMaxWidth: true,
      actorMargin: 48,
      messageMargin: 36,
    },
    er: {
      useMaxWidth: true,
    },
  });
  mermaidInitialized = true;
}

function formatCategoryLabel(category: string): string {
  return category
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Client-side Mermaid syntax repair fallback in case an edge-case label or subgraph trips Mermaid's parser.
 */
function repairMermaidCode(raw: string): string {
  let code = raw
    .replace(/```(?:mermaid)?\s*([\s\S]*?)```/gi, '$1')
    .replace(/\r\n/g, '\n')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/<br\s*\/?>/gi, ' - ')
    .trim();

  // Expand collapsed single-line Mermaid code into valid multi-line statements
  code = code
    .replace(/^((?:flowchart|graph)\s+(?:TD|TB|BT|RL|LR))\s+(?=\S)/i, '$1\n')
    .replace(/^(sequenceDiagram|classDiagram|stateDiagram(?:-v2)?|erDiagram|mindmap|timeline|gitGraph)\s+(?=\S)/i, '$1\n')
    .replace(/;\s*(?=\S)/g, ';\n')
    .replace(/\s+(subgraph\s+[A-Za-z0-9_]+(?:\s*\["[^"]*"\])?)/gi, '\n$1')
    .replace(/(subgraph\s+[A-Za-z0-9_]+\s*\["[^"]*"\])\s+(?=\S)/gi, '$1\n  ')
    .replace(/\s+\bend\b(?=\s+(?:subgraph|classDef|class|style|linkStyle|[A-Za-z0-9_]+|$))/gi, '\nend\n')
    .replace(/\s+(classDef|class|style|linkStyle)\s+/gi, '\n$1 ');

  if (/^(?:flowchart|graph)\b/i.test(code)) {
    code = code
      .split('\n')
      .flatMap((line) => {
        const trimmed = line.trim();
        if (!trimmed || /^(?:flowchart|graph|subgraph|end|classDef|class|style|linkStyle)\b/i.test(trimmed)) {
          return [line];
        }
        return line
          .replace(
            /([\]\)\}])\s+(?=[A-Za-z][A-Za-z0-9_]*(?:\s*(?:\[|\(|\{)[^\n\]\)\}]*[\]\)\}])?\s*(?:-->|---|-\.->|==>|<-->))/g,
            '$1\n  '
          )
          .split('\n');
      })
      .join('\n');

    let sgIdx = 1;
    code = code
      .split('\n')
      .map((line) => {
        const trimmed = line.trim();
        if (/^subgraph\s+/i.test(trimmed)) {
          if (/^subgraph\s+[A-Za-z0-9_]+\s*\["[^"]*"\]\s*$/i.test(trimmed)) return line;
          const indent = line.match(/^\s*/)?.[0] || '';
          const title = trimmed.replace(/^subgraph\s+/i, '').trim().replace(/^["']|["']$/g, '').replace(/"/g, "'");
          return `${indent}subgraph SGF${sgIdx++}["${title}"]`;
        }
        return line;
      })
      .join('\n');

    code = code.replace(/(\b[A-Za-z][A-Za-z0-9_]*)\[([^\]"\n]+)\]/g, (_m, id: string, label: string) => {
      const safe = label.replace(/"/g, "'").trim();
      return `${id}["${safe}"]`;
    });
    code = code.replace(/(\b[A-Za-z][A-Za-z0-9_]*)\{([^}"\n]+)\}/g, (_m, id: string, label: string) => {
      const safe = label.replace(/"/g, "'").trim();
      return `${id}{"${safe}"}`;
    });
    code = code.replace(/\|([^|"\n]+)\|/g, (_m, edgeLabel: string) => {
      const safe = edgeLabel.replace(/"/g, "'").trim();
      return `|"${safe}"|`;
    });
  }

  return code;
}

/**
 * Strips potentially dangerous SVG tags/attributes (for defense-in-depth on inline SVGs)
 * and ensures responsive rendering without collapsing width/height.
 */
function prepareSafeResponsiveSvg(rawSvg: string): string {
  let svg = rawSvg
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
    .replace(/<object[\s\S]*?<\/object>/gi, '')
    .replace(/<embed[^>]*>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');

  // Ensure root <svg> scales cleanly within its container
  svg = svg.replace(/<svg([^>]*)>/i, (full, attrs: string) => {
    let cleanedAttrs = attrs;
    if (!/xmlns=/i.test(cleanedAttrs)) {
      cleanedAttrs += ' xmlns="http://www.w3.org/2000/svg"';
    }
    // Preserve aspect ratio cleanly
    if (!/preserveAspectRatio=/i.test(cleanedAttrs)) {
      cleanedAttrs += ' preserveAspectRatio="xMidYMid meet"';
    }
    return `<svg${cleanedAttrs}>`;
  });

  return svg;
}

function cleanupMermaidTempNode(id: string) {
  const orphan = document.getElementById(`d${id}`) || document.getElementById(id);
  if (orphan && orphan.parentElement === document.body) {
    orphan.remove();
  }
}

function downloadSvgText(svgMarkup: string, title: string) {
  const blob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 50) || 'diagram'}.svg`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function TechnicalDiagramCard({ artifact, expanded = false, onExpand }: TechnicalDiagramCardProps) {
  const reactId = useId().replace(/[^a-zA-Z0-9]/g, '');
  const [renderedSvg, setRenderedSvg] = useState<string>(
    artifact.diagramFormat === 'svg' ? prepareSafeResponsiveSvg(artifact.code) : ''
  );
  const [renderError, setRenderError] = useState<string | null>(null);
  const [isRendering, setIsRendering] = useState(artifact.diagramFormat === 'mermaid');
  const [showSource, setShowSource] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (artifact.diagramFormat === 'svg') {
      setRenderedSvg(prepareSafeResponsiveSvg(artifact.code));
      setRenderError(null);
      setIsRendering(false);
      return;
    }

    let cancelled = false;

    const renderMermaidDiagram = async () => {
      setIsRendering(true);
      setRenderError(null);
      ensureMermaidInitialized();

      const primaryId = `mmd_${reactId}_${Date.now()}`;
      try {
        const { svg } = await mermaid.render(primaryId, artifact.code);
        if (!cancelled) {
          setRenderedSvg(prepareSafeResponsiveSvg(svg));
          setIsRendering(false);
        }
        return;
      } catch {
        cleanupMermaidTempNode(primaryId);
      }

      // Automatic repair retry if the initial Mermaid syntax had minor quoting/label issues
      const retryId = `mmd_fix_${reactId}_${Date.now()}`;
      try {
        const repaired = repairMermaidCode(artifact.code);
        const { svg } = await mermaid.render(retryId, repaired);
        if (!cancelled) {
          setRenderedSvg(prepareSafeResponsiveSvg(svg));
          setIsRendering(false);
        }
        return;
      } catch (err) {
        cleanupMermaidTempNode(retryId);
        // Final retry: drop optional classDef/style lines in case a styling directive caused the parse error
        const strippedId = `mmd_plain_${reactId}_${Date.now()}`;
        try {
          const withoutStyles = repairMermaidCode(artifact.code)
            .split('\n')
            .filter((l) => !/^\s*(?:classDef|class|style|linkStyle)\s+/i.test(l))
            .join('\n');
          const { svg } = await mermaid.render(strippedId, withoutStyles);
          if (!cancelled) {
            setRenderedSvg(prepareSafeResponsiveSvg(svg));
            setIsRendering(false);
          }
          return;
        } catch {
          cleanupMermaidTempNode(strippedId);
          if (!cancelled) {
            setRenderError(
              err instanceof Error ? err.message : 'Diagram syntax could not be rendered cleanly.'
            );
            setIsRendering(false);
          }
        }
      }
    };

    renderMermaidDiagram();

    return () => {
      cancelled = true;
    };
  }, [artifact.code, artifact.diagramFormat, reactId]);

  const handleCopySource = async () => {
    try {
      await navigator.clipboard.writeText(artifact.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard fallback ignored
    }
  };

  return (
    <div className="my-3 overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-950">
      {/* Header Bar */}
      <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-4 py-3 dark:border-slate-800">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Workflow className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
            <h4 className="truncate font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              {artifact.title}
            </h4>
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            <span>{formatCategoryLabel(artifact.diagramCategory)}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">{artifact.diagramFormat.toUpperCase()}</span>
            {artifact.subtitle && (
              <>
                <span aria-hidden="true">·</span>
                <span className="truncate">{artifact.subtitle}</span>
              </>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => setShowSource((v) => !v)}
            title="Toggle diagram source"
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <Code2 className="h-3 w-3" />
            {showSource ? 'View' : 'Code'}
          </button>

          {renderedSvg && (
            <button
              type="button"
              onClick={() => downloadSvgText(renderedSvg, artifact.title)}
              title="Download diagram as SVG"
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <Download className="h-3 w-3" />
              SVG
            </button>
          )}

          {!expanded && onExpand && renderedSvg && (
            <button
              type="button"
              onClick={onExpand}
              title="Expand diagram"
              aria-label="Expand diagram"
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <Maximize2 className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {/* Body Canvas (Crisp light drawing surface so technical diagrams & labels remain WCAG-readable in both light & dark themes) */}
      {showSource ? (
        <div className="bg-slate-950 p-3.5 text-slate-100">
          <div className="mb-2 flex items-center justify-between text-[11px] text-slate-400">
            <span className="font-mono">{artifact.diagramFormat} source</span>
            <button
              type="button"
              onClick={handleCopySource}
              className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-slate-300 hover:bg-slate-800 hover:text-white"
            >
              {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <pre className="max-h-72 overflow-auto text-xs leading-relaxed">
            <code>{artifact.code}</code>
          </pre>
        </div>
      ) : isRendering ? (
        <div className="flex items-center justify-center gap-2 bg-slate-50 py-14 text-xs text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
          <span>Rendering {formatCategoryLabel(artifact.diagramCategory)}...</span>
        </div>
      ) : renderError ? (
        <div className="bg-amber-50/70 p-4 text-xs text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
          <div className="flex items-center gap-2 font-medium">
            <AlertCircle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>Diagram preview could not render automatically ({renderError}).</span>
          </div>
          <pre className="mt-2.5 max-h-56 overflow-auto rounded-lg bg-slate-950 p-3 text-[11px] text-slate-100">
            <code>{artifact.code}</code>
          </pre>
        </div>
      ) : (
        <div
          data-visual-diagram="true"
          className={`flex w-full items-center justify-center overflow-x-auto bg-white p-4 sm:p-5 ${
            expanded ? 'min-h-[480px]' : 'min-h-[200px]'
          }`}
        >
          <div
            className={`flex w-full items-center justify-center [&>svg]:mx-auto [&>svg]:block [&>svg]:h-auto [&>svg]:max-w-full ${
              expanded ? '[&>svg]:max-h-[76vh]' : '[&>svg]:max-h-[480px]'
            }`}
            dangerouslySetInnerHTML={{ __html: renderedSvg }}
          />
        </div>
      )}
    </div>
  );
}
