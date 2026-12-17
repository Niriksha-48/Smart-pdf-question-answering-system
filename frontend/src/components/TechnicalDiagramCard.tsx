import { useEffect, useId, useState } from 'react';
import mermaid from 'mermaid';
import { AlertCircle, Check, Code2, Copy, Download, Loader2, Maximize2, Workflow } from 'lucide-react';
import { DiagramVisualArtifact } from '../types';

interface TechnicalDiagramCardProps {
  artifact: DiagramVisualArtifact;
  expanded?: boolean;
  onExpand?: () => void;
}

function formatCategoryLabel(category: string): string {
  return category
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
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
  const [renderedSvg, setRenderedSvg] = useState<string>(artifact.diagramFormat === 'svg' ? artifact.code : '');
  const [renderError, setRenderError] = useState<string | null>(null);
  const [isRendering, setIsRendering] = useState(artifact.diagramFormat === 'mermaid');
  const [showSource, setShowSource] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (artifact.diagramFormat === 'svg') {
      setRenderedSvg(artifact.code);
      setRenderError(null);
      setIsRendering(false);
      return;
    }

    let cancelled = false;

    const renderMermaidDiagram = async () => {
      setIsRendering(true);
      setRenderError(null);

      try {
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          theme: 'neutral',
          fontFamily: 'Plus Jakarta Sans, system-ui, sans-serif',
          flowchart: { useMaxWidth: true, curve: 'basis' },
        });

        const uniqueId = `mmd_${reactId}_${Date.now()}`;
        const { svg } = await mermaid.render(uniqueId, artifact.code);
        if (!cancelled) {
          setRenderedSvg(svg);
          setIsRendering(false);
        }
      } catch (err) {
        if (!cancelled) {
          setRenderError(
            err instanceof Error ? err.message : 'Diagram syntax could not be rendered cleanly.'
          );
          setIsRendering(false);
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
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-950">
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

      {/* Body Canvas (Always crisp light canvas so technical labels & Mermaid edges stay WCAG-readable in both themes) */}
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
          className={`flex w-full items-center justify-center overflow-x-auto bg-slate-50 p-4 ${
            expanded ? 'min-h-[460px]' : 'max-h-[460px]'
          }`}
        >
          <div
            className="w-full [&>svg]:mx-auto [&>svg]:h-auto [&>svg]:max-h-[420px] [&>svg]:max-w-full"
            dangerouslySetInnerHTML={{ __html: renderedSvg }}
          />
        </div>
      )}
    </div>
  );
}
