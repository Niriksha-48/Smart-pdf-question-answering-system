import { useEffect, useState } from 'react';
import { AlertCircle, Download, Maximize2, X } from 'lucide-react';
import { apiUrl } from '../services/api';
import { GeneratedImageVisualArtifact, VisualArtifact } from '../types';
import { MathGraphCard } from './MathGraphCard';
import { TechnicalDiagramCard } from './TechnicalDiagramCard';

function resolveVisualUrl(rawUrl: string): string {
  if (rawUrl.startsWith('data:image/') || rawUrl.startsWith('blob:')) return rawUrl;
  if (rawUrl.startsWith('/api/')) return apiUrl(rawUrl);
  return rawUrl;
}

function GeneratedVisualImageCard({
  artifact,
  expanded = false,
  onExpand,
}: {
  artifact: GeneratedImageVisualArtifact;
  expanded?: boolean;
  onExpand?: () => void;
}) {
  const [broken, setBroken] = useState(false);
  const src = resolveVisualUrl(artifact.url);

  if (broken) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-400">
        <AlertCircle className="h-4 w-4 shrink-0" />
        <span>Generated image preview is unavailable.</span>
      </div>
    );
  }

  return (
    <div className="group relative overflow-hidden rounded-xl border border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-950">
      <div className="flex items-center justify-between gap-2 border-b border-slate-200/80 bg-white px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900">
        <div className="min-w-0">
          <div className="truncate font-display text-xs font-semibold text-slate-900 dark:text-slate-100">
            {artifact.title}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            AI Generated Image{artifact.aspectRatio ? ` · ${artifact.aspectRatio}` : ''}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <a
            href={src}
            download={`${artifact.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'generated-image'}.png`}
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <Download className="h-3 w-3" />
            Download
          </a>
          {!expanded && onExpand && (
            <button
              type="button"
              onClick={onExpand}
              aria-label="View image full size"
              title="View full size"
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <Maximize2 className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      <div className="flex items-center justify-center bg-slate-100/70 p-2 dark:bg-slate-950">
        <img
          src={src}
          alt={artifact.prompt || artifact.title}
          referrerPolicy="no-referrer"
          onError={() => setBroken(true)}
          onClick={onExpand}
          className={`${
            expanded ? 'max-h-[75vh]' : 'max-h-[420px] cursor-zoom-in'
          } w-auto max-w-full rounded-lg object-contain`}
        />
      </div>
    </div>
  );
}

export function VisualArtifactRenderer({ visuals }: { visuals?: VisualArtifact[] }) {
  const [expandedVisual, setExpandedVisual] = useState<VisualArtifact | null>(null);

  useEffect(() => {
    if (!expandedVisual) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpandedVisual(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [expandedVisual]);

  if (!visuals || visuals.length === 0) return null;

  return (
    <>
      <div className="mb-4 space-y-3">
        {visuals.map((artifact) => {
          if (artifact.kind === 'graph') {
            return (
              <MathGraphCard
                key={artifact.id}
                artifact={artifact}
                onExpand={() => setExpandedVisual(artifact)}
              />
            );
          }
          if (artifact.kind === 'diagram') {
            return (
              <TechnicalDiagramCard
                key={artifact.id}
                artifact={artifact}
                onExpand={() => setExpandedVisual(artifact)}
              />
            );
          }
          return (
            <GeneratedVisualImageCard
              key={artifact.id}
              artifact={artifact}
              onExpand={() => setExpandedVisual(artifact)}
            />
          );
        })}
      </div>

      {/* Fullscreen Lightbox Modal */}
      {expandedVisual && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label={`Expanded view: ${expandedVisual.title}`}
          onClick={() => setExpandedVisual(null)}
        >
          <div
            className="relative max-h-[92vh] w-full max-w-5xl overflow-auto rounded-2xl bg-white p-3 shadow-2xl dark:bg-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setExpandedVisual(null)}
              aria-label="Close expanded visual"
              className="absolute right-4 top-4 z-10 flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white/95 text-slate-600 shadow-xs transition-colors hover:bg-slate-100 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <X className="h-4 w-4" />
            </button>

            {expandedVisual.kind === 'graph' ? (
              <MathGraphCard artifact={expandedVisual} expanded={true} />
            ) : expandedVisual.kind === 'diagram' ? (
              <TechnicalDiagramCard artifact={expandedVisual} expanded={true} />
            ) : (
              <GeneratedVisualImageCard artifact={expandedVisual} expanded={true} />
            )}
          </div>
        </div>
      )}
    </>
  );
}
