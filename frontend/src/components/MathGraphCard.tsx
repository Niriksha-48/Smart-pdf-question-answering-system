import { useMemo, useRef } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Download, Maximize2, TrendingUp } from 'lucide-react';
import { GraphVisualArtifact } from '../types';

const DEFAULT_COLORS = ['#4f46e5', '#059669', '#d97706', '#e11d48', '#0284c7'];

interface MathGraphCardProps {
  artifact: GraphVisualArtifact;
  expanded?: boolean;
  onExpand?: () => void;
}

function downloadSvgFromContainer(container: HTMLElement | null, filenameBase: string) {
  if (!container) return;
  const svgEl = container.querySelector('svg');
  if (!svgEl) return;
  const clone = svgEl.cloneNode(true) as SVGSVGElement;
  if (!clone.getAttribute('xmlns')) {
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  }
  const serialized = new XMLSerializer().serializeToString(clone);
  const blob = new Blob([serialized], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${filenameBase.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 50) || 'graph'}.svg`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function MathGraphCard({ artifact, expanded = false, onExpand }: MathGraphCardProps) {
  const chartContainerRef = useRef<HTMLDivElement | null>(null);

  // Merge multi-series rows on shared X values for LineChart / BarChart
  const mergedRows = useMemo(() => {
    if (artifact.chartType === 'scatter') return [];
    const rowMap = new Map<string | number, Record<string, number | string | null>>();
    const orderedKeys: Array<string | number> = [];

    artifact.series.forEach((s, sIdx) => {
      const key = `s_${sIdx}`;
      for (const pt of s.points) {
        let row = rowMap.get(pt.x);
        if (!row) {
          row = { x: pt.x };
          rowMap.set(pt.x, row);
          orderedKeys.push(pt.x);
        }
        row[key] = pt.y;
      }
    });

    const rows = orderedKeys.map((k) => rowMap.get(k)!);
    if (artifact.chartType === 'function') {
      rows.sort((a, b) => Number(a.x) - Number(b.x));
    }
    return rows;
  }, [artifact]);

  const isNumericFunction = artifact.chartType === 'function';
  const showOriginLines =
    isNumericFunction &&
    artifact.xDomain &&
    artifact.yDomain &&
    artifact.xDomain[0] <= 0 &&
    artifact.xDomain[1] >= 0;
  const showYZeroLine =
    isNumericFunction &&
    artifact.yDomain &&
    artifact.yDomain[0] <= 0 &&
    artifact.yDomain[1] >= 0;

  const chartHeight = expanded ? 480 : 300;

  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-950">
      {/* Header Bar */}
      <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-4 py-3 dark:border-slate-800">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <TrendingUp className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
            <h4 className="truncate font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              {artifact.title}
            </h4>
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            <span>{isNumericFunction ? 'Mathematical Plot' : `${artifact.chartType.toUpperCase()} Chart`}</span>
            {artifact.subtitle && (
              <>
                <span aria-hidden="true">·</span>
                <span className="truncate font-mono">{artifact.subtitle}</span>
              </>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => downloadSvgFromContainer(chartContainerRef.current, artifact.title)}
            title="Download graph as SVG"
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <Download className="h-3 w-3" />
            SVG
          </button>
          {!expanded && onExpand && (
            <button
              type="button"
              onClick={onExpand}
              title="Expand graph"
              aria-label="Expand graph"
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <Maximize2 className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {/* Interactive Recharts Canvas */}
      <div ref={chartContainerRef} className="w-full bg-white px-2 py-4 dark:bg-slate-950" style={{ height: chartHeight }}>
        <ResponsiveContainer width="100%" height="100%">
          {artifact.chartType === 'bar' ? (
            <BarChart data={mergedRows} margin={{ top: 10, right: 24, left: 12, bottom: 22 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.28} />
              <XAxis
                dataKey="x"
                tick={{ fontSize: 11, fill: '#64748b' }}
                label={{ value: artifact.xLabel, position: 'insideBottom', offset: -12, fontSize: 11, fill: '#64748b' }}
              />
              <YAxis
                tick={{ fontSize: 11, fill: '#64748b' }}
                label={{ value: artifact.yLabel, angle: -90, position: 'insideLeft', offset: 2, fontSize: 11, fill: '#64748b' }}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: 'rgba(15, 23, 42, 0.94)',
                  border: '1px solid #334155',
                  borderRadius: '8px',
                  fontSize: '12px',
                  color: '#f8fafc',
                }}
              />
              <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
              {artifact.series.map((s, idx) => (
                <Bar
                  key={s.name}
                  dataKey={`s_${idx}`}
                  name={s.name}
                  fill={s.color || DEFAULT_COLORS[idx % DEFAULT_COLORS.length]}
                  radius={[4, 4, 0, 0]}
                />
              ))}
            </BarChart>
          ) : artifact.chartType === 'scatter' ? (
            <ScatterChart margin={{ top: 10, right: 24, left: 12, bottom: 22 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.28} />
              <XAxis
                type="number"
                dataKey="x"
                name={artifact.xLabel}
                tick={{ fontSize: 11, fill: '#64748b' }}
                label={{ value: artifact.xLabel, position: 'insideBottom', offset: -12, fontSize: 11, fill: '#64748b' }}
              />
              <YAxis
                type="number"
                dataKey="y"
                name={artifact.yLabel}
                tick={{ fontSize: 11, fill: '#64748b' }}
                label={{ value: artifact.yLabel, angle: -90, position: 'insideLeft', offset: 2, fontSize: 11, fill: '#64748b' }}
              />
              <Tooltip
                cursor={{ strokeDasharray: '3 3' }}
                contentStyle={{
                  backgroundColor: 'rgba(15, 23, 42, 0.94)',
                  border: '1px solid #334155',
                  borderRadius: '8px',
                  fontSize: '12px',
                  color: '#f8fafc',
                }}
              />
              <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
              {artifact.series.map((s, idx) => (
                <Scatter
                  key={s.name}
                  name={s.name}
                  data={s.points.filter((p) => p.y !== null)}
                  fill={s.color || DEFAULT_COLORS[idx % DEFAULT_COLORS.length]}
                />
              ))}
            </ScatterChart>
          ) : (
            <LineChart data={mergedRows} margin={{ top: 10, right: 24, left: 12, bottom: 22 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.28} />
              <XAxis
                dataKey="x"
                type={isNumericFunction ? 'number' : 'category'}
                domain={isNumericFunction && artifact.xDomain ? artifact.xDomain : ['auto', 'auto']}
                tickCount={isNumericFunction ? 9 : undefined}
                tick={{ fontSize: 11, fill: '#64748b' }}
                label={{ value: artifact.xLabel, position: 'insideBottom', offset: -12, fontSize: 11, fill: '#64748b' }}
              />
              <YAxis
                type="number"
                domain={isNumericFunction && artifact.yDomain ? artifact.yDomain : ['auto', 'auto']}
                tick={{ fontSize: 11, fill: '#64748b' }}
                label={{ value: artifact.yLabel, angle: -90, position: 'insideLeft', offset: 2, fontSize: 11, fill: '#64748b' }}
              />
              {showOriginLines && <ReferenceLine x={0} stroke="#64748b" strokeWidth={1.25} />}
              {showYZeroLine && <ReferenceLine y={0} stroke="#64748b" strokeWidth={1.25} />}
              <Tooltip
                labelFormatter={(val) => `${artifact.xLabel} = ${val}`}
                contentStyle={{
                  backgroundColor: 'rgba(15, 23, 42, 0.94)',
                  border: '1px solid #334155',
                  borderRadius: '8px',
                  fontSize: '12px',
                  color: '#f8fafc',
                }}
              />
              <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
              {artifact.series.map((s, idx) => (
                <Line
                  key={s.name}
                  type="monotone"
                  dataKey={`s_${idx}`}
                  name={s.name}
                  stroke={s.color || DEFAULT_COLORS[idx % DEFAULT_COLORS.length]}
                  strokeWidth={2.25}
                  dot={isNumericFunction ? false : { r: 3.5 }}
                  activeDot={{ r: 5 }}
                  connectNulls={false}
                  isAnimationActive={false}
                />
              ))}
            </LineChart>
          )}
        </ResponsiveContainer>
      </div>

      {/* Key mathematical highlights footer */}
      {artifact.keyPoints && artifact.keyPoints.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-slate-100 bg-slate-50/70 px-4 py-2 font-mono text-[11px] tabular-nums text-slate-600 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
          {artifact.keyPoints.map((kp, i) => (
            <span key={i}>{kp.label}</span>
          ))}
        </div>
      )}
    </div>
  );
}
