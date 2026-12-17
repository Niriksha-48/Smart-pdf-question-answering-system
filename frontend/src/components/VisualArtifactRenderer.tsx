import { useEffect, useState } from 'react';
import { AlertCircle, AlertTriangle, Download, Layers, Loader2, Maximize2, RotateCcw, X } from 'lucide-react';
import { apiUrl } from '../services/api';
import {
  GeneratedImageVisualArtifact,
  GraphErrorVisualArtifact,
  ImageErrorVisualArtifact,
  VisualArtifact,
} from '../types';
import { MathGraphCard } from './MathGraphCard';
import { TechnicalDiagramCard } from './TechnicalDiagramCard';

function resolveVisualUrl(rawUrl: string): string {
  if (rawUrl.startsWith('data:image/') || rawUrl.startsWith('blob:')) return rawUrl;
  if (rawUrl.startsWith('/api/')) return apiUrl(rawUrl);
  return rawUrl;
}

function getErrorStatusLabel(artifact: ImageErrorVisualArtifact): string {
  if (artifact.errorCode === 'QUOTA_EXCEEDED') {
    return `HTTP ${artifact.statusCode || 429} · Quota / Billing Limit · No image generated`;
  }
  if (artifact.errorCode === 'RATE_LIMITED') {
    return `HTTP ${artifact.statusCode || 429} · Rate Limit · No image generated`;
  }
  if (artifact.errorCode === 'KEY_MISSING') {
    return `HTTP ${artifact.statusCode || 503} · API Key Not Configured`;
  }
  if (artifact.errorCode === 'KEY_INVALID') {
    return `HTTP ${artifact.statusCode || 401} · Invalid API Key`;
  }
  return `HTTP ${artifact.statusCode || 502} · No image generated`;
}

function ImageGenerationErrorCard({
  artifact,
  onRetryImage,
}: {
  artifact: ImageErrorVisualArtifact;
  onRetryImage?: (prompt: string, artifactId: string) => Promise<void>;
}) {
  const [retrying, setRetrying] = useState(false);
  const [retryCount, setRetryCount] = useState(0);

  const handleRetry = async () => {
    if (!onRetryImage || retrying) return;
    setRetrying(true);
    try {
      await onRetryImage(artifact.prompt, artifact.id);
      setRetryCount((c) => c + 1);
    } finally {
      setRetrying(false);
    }
  };

  const altLabel =
    artifact.alternativeFormat === 'svg'
      ? 'Labeled SVG illustration'
      : artifact.alternativeFormat === 'mermaid'
      ? 'Mermaid diagram'
      : null;

  return (
    <div
      role="alert"
      className="overflow-hidden rounded-xl border border-amber-200 bg-amber-50/70 dark:border-amber-900/60 dark:bg-amber-950/30"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200/80 bg-amber-100/50 px-4 py-2.5 dark:border-amber-900/50 dark:bg-amber-950/50">
        <div className="flex min-w-0 items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
          <div className="min-w-0">
            <div className="truncate font-display text-xs font-semibold text-amber-950 dark:text-amber-100">
              AI Image Generation Unavailable
            </div>
            <div className="font-mono text-[11px] text-amber-800 dark:text-amber-300">
              {getErrorStatusLabel(artifact)} · {artifact.model}
            </div>
          </div>
        </div>

        {onRetryImage && (
          <button
            type="button"
            disabled={retrying}
            onClick={handleRetry}
            className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-white px-3 py-1.5 text-xs font-medium text-amber-950 transition-colors hover:bg-amber-50 disabled:opacity-60 dark:border-amber-700 dark:bg-slate-900 dark:text-amber-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            {retrying ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Retrying...
              </>
            ) : (
              <>
                <RotateCcw className="h-3.5 w-3.5" />
                Retry Image Generation
              </>
            )}
          </button>
        )}
      </div>

      <div className="space-y-2 px-4 py-3 text-xs leading-relaxed text-amber-950 dark:text-amber-100">
        <p>{artifact.errorMessage}</p>

        {artifact.hasAlternativeVisual && altLabel && (
          <div className="flex items-center gap-2 rounded-lg border border-indigo-200/80 bg-indigo-50/70 px-3 py-2 text-[11px] text-indigo-950 dark:border-indigo-900/60 dark:bg-indigo-950/40 dark:text-indigo-200">
            <Layers className="h-3.5 w-3.5 shrink-0 text-indigo-600 dark:text-indigo-400" />
            <span>
              <strong className="font-semibold">Alternative visual below:</strong> {altLabel} generated without requiring paid image quota.
            </span>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-amber-200/70 pt-2 text-[11px] text-amber-800 dark:border-amber-900/50 dark:text-amber-300">
          <span className="truncate">
            <strong className="font-semibold">Requested prompt:</strong> {artifact.prompt}
          </span>
          {retryCount > 0 && !retrying && (
            <span className="shrink-0 font-mono">
              Retried ({retryCount}x) — still unavailable
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

function GraphErrorCard({ artifact }: { artifact: GraphErrorVisualArtifact }) {
  return (
    <div
      role="alert"
      className="overflow-hidden rounded-xl border border-rose-200 bg-rose-50/70 dark:border-rose-900/60 dark:bg-rose-950/30"
    >
      <div className="flex items-center gap-2 border-b border-rose-200/80 bg-rose-100/50 px-4 py-2.5 dark:border-rose-900/50 dark:bg-rose-950/50">
        <AlertTriangle className="h-4 w-4 shrink-0 text-rose-700 dark:text-rose-400" />
        <div className="min-w-0">
          <div className="truncate font-display text-xs font-semibold text-rose-950 dark:text-rose-100">
            {artifact.title || 'Graph Rendering Unavailable'}
          </div>
          <div className="font-mono text-[11px] text-rose-800 dark:text-rose-300">
            Mathematical Plot Error · Unable to render curve
          </div>
        </div>
      </div>
      <div className="space-y-1.5 px-4 py-3 text-xs leading-relaxed text-rose-950 dark:text-rose-100">
        <p>{artifact.errorMessage}</p>
        {artifact.equation && (
          <div className="border-t border-rose-200/70 pt-2 font-mono text-[11px] text-rose-800 dark:border-rose-900/50 dark:text-rose-300">
            Input: {artifact.equation}
          </div>
        )}
      </div>
    </div>
  );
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

export function VisualArtifactRenderer({
  visuals,
  onRetryImage,
}: {
  visuals?: VisualArtifact[];
  onRetryImage?: (prompt: string, artifactId: string) => Promise<void>;
}) {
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
          if (artifact.kind === 'image_error') {
            return (
              <ImageGenerationErrorCard
                key={artifact.id}
                artifact={artifact}
                onRetryImage={onRetryImage}
              />
            );
          }
          if (artifact.kind === 'graph_error') {
            return <GraphErrorCard key={artifact.id} artifact={artifact} />;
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
      {expandedVisual && expandedVisual.kind !== 'image_error' && expandedVisual.kind !== 'graph_error' && (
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
