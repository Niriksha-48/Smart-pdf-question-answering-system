import { useMemo, useRef } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertTriangle, Download, Maximize2, TrendingUp } from 'lucide-react';
import { GraphVisualArtifact } from '../types';

const DEFAULT_COLORS = ['#4f46e5', '#059669', '#d97706', '#e11d48', '#0284c7'];

interface MathGraphCardProps {
  artifact: GraphVisualArtifact;
  expanded?: boolean;
  onExpand?: () => void;
}

function formatAxisTick(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (Math.abs(value) < 1e-9) return '0';
    return Number(value.toFixed(2)).toString();
  }
  return String(value ?? '');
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

  const isNumericFunction = artifact.chartType === 'function';

  // Merge multi-series rows on shared X values for LineChart / BarChart
  const { mergedRows, validPointCount } = useMemo(() => {
    if (artifact.chartType === 'scatter') {
      const count = artifact.series.reduce(
        (sum, s) => sum + s.points.filter((p) => typeof p.y === 'number' && Number.isFinite(p.y)).length,
        0
      );
      return { mergedRows: [], validPointCount: count };
    }

    const rowMap = new Map<string | number, Record<string, number | string | null>>();
    const orderedKeys: Array<string | number> = [];
    let validCount = 0;

    artifact.series.forEach((s, sIdx) => {
      const key = `s_${sIdx}`;
      for (const pt of s.points) {
        const xVal = isNumericFunction ? Number(pt.x) : pt.x;
        if (isNumericFunction && !Number.isFinite(Number(xVal))) continue;

        let row = rowMap.get(xVal);
        if (!row) {
          row = { x: xVal };
          rowMap.set(xVal, row);
          orderedKeys.push(xVal);
        }
        const yVal = typeof pt.y === 'number' && Number.isFinite(pt.y) ? pt.y : null;
        if (yVal !== null) validCount++;
        row[key] = yVal;
      }
    });

    const rows = orderedKeys.map((k) => rowMap.get(k)!);
    if (isNumericFunction) {
      rows.sort((a, b) => Number(a.x) - Number(b.x));
    }
    return { mergedRows: rows, validPointCount: validCount };
  }, [artifact, isNumericFunction]);

  const minRequiredPoints = isNumericFunction ? 2 : 1;
  const hasValidPlotData = artifact.series.length > 0 && validPointCount >= minRequiredPoints;

  const computedXDomain = useMemo<[number, number] | undefined>(() => {
    if (!isNumericFunction) return undefined;
    if (
      artifact.xDomain &&
      Number.isFinite(artifact.xDomain[0]) &&
      Number.isFinite(artifact.xDomain[1]) &&
      artifact.xDomain[1] > artifact.xDomain[0]
    ) {
      return artifact.xDomain;
    }
    const xs = mergedRows.map((r) => Number(r.x)).filter(Number.isFinite);
    if (xs.length < 2) return undefined;
    return [Math.min(...xs), Math.max(...xs)];
  }, [artifact.xDomain, isNumericFunction, mergedRows]);

  const computedYDomain = useMemo<[number, number] | undefined>(() => {
    if (!isNumericFunction) return undefined;
    if (
      artifact.yDomain &&
      Number.isFinite(artifact.yDomain[0]) &&
      Number.isFinite(artifact.yDomain[1]) &&
      artifact.yDomain[1] > artifact.yDomain[0]
    ) {
      return artifact.yDomain;
    }
    const ys: number[] = [];
    for (const s of artifact.series) {
      for (const pt of s.points) {
        if (typeof pt.y === 'number' && Number.isFinite(pt.y)) ys.push(pt.y);
      }
    }
    if (ys.length === 0) return undefined;
    const min = Math.min(...ys);
    const max = Math.max(...ys);
    const pad = max === min ? 2 : (max - min) * 0.12;
    return [Number((min - pad).toFixed(2)), Number((max + pad).toFixed(2))];
  }, [artifact.yDomain, artifact.series, isNumericFunction]);

  const showXZeroLine =
    isNumericFunction && computedXDomain && computedXDomain[0] <= 0 && computedXDomain[1] >= 0;
  const showYZeroLine =
    isNumericFunction && computedYDomain && computedYDomain[0] <= 0 && computedYDomain[1] >= 0;

  const visibleKeyPoints = useMemo(() => {
    if (!isNumericFunction || !artifact.keyPoints || !computedXDomain || !computedYDomain) return [];
    return artifact.keyPoints.filter(
      (kp) =>
        Number.isFinite(kp.x) &&
        Number.isFinite(kp.y) &&
        kp.x >= computedXDomain[0] &&
        kp.x <= computedXDomain[1] &&
        kp.y >= computedYDomain[0] &&
        kp.y <= computedYDomain[1]
    );
  }, [artifact.keyPoints, computedXDomain, computedYDomain, isNumericFunction]);

  const chartHeight = expanded ? 500 : 340;

  if (!hasValidPlotData) {
    return (
      <div
        role="alert"
        className="overflow-hidden rounded-xl border border-rose-200 bg-rose-50/70 p-4 text-xs text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200"
      >
        <div className="flex items-center gap-2 font-display font-semibold">
          <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
          <span>Graph Rendering Failed: {artifact.title}</span>
        </div>
        <p className="mt-1.5 leading-relaxed">
          No valid numerical coordinates were available to plot this equation. Try specifying an explicit function such as{' '}
          <code className="font-mono">y = x² - 4</code>, <code className="font-mono">y = 2x + 3</code>, or{' '}
          <code className="font-mono">y = sin(x)</code>.
        </p>
      </div>
    );
  }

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
      <div
        ref={chartContainerRef}
        className="w-full min-w-0 bg-white px-2 py-3 dark:bg-slate-950"
        style={{ height: chartHeight }}
      >
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          {artifact.chartType === 'bar' ? (
            <BarChart data={mergedRows} margin={{ top: 14, right: 24, left: 16, bottom: 26 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.28} />
              <XAxis
                dataKey="x"
                tick={{ fontSize: 11, fill: '#64748b' }}
                label={{ value: artifact.xLabel, position: 'insideBottom', offset: -14, fontSize: 12, fill: '#475569' }}
              />
              <YAxis
                tickFormatter={formatAxisTick}
                tick={{ fontSize: 11, fill: '#64748b' }}
                label={{ value: artifact.yLabel, angle: -90, position: 'insideLeft', offset: 0, fontSize: 12, fill: '#475569' }}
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
              <Legend verticalAlign="top" height={28} wrapperStyle={{ fontSize: '12px' }} />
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
            <ScatterChart margin={{ top: 14, right: 24, left: 16, bottom: 26 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.28} />
              <XAxis
                type="number"
                dataKey="x"
                name={artifact.xLabel}
                tickFormatter={formatAxisTick}
                tick={{ fontSize: 11, fill: '#64748b' }}
                label={{ value: artifact.xLabel, position: 'insideBottom', offset: -14, fontSize: 12, fill: '#475569' }}
              />
              <YAxis
                type="number"
                dataKey="y"
                name={artifact.yLabel}
                tickFormatter={formatAxisTick}
                tick={{ fontSize: 11, fill: '#64748b' }}
                label={{ value: artifact.yLabel, angle: -90, position: 'insideLeft', offset: 0, fontSize: 12, fill: '#475569' }}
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
              <Legend verticalAlign="top" height={28} wrapperStyle={{ fontSize: '12px' }} />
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
            <LineChart data={mergedRows} margin={{ top: 14, right: 28, left: 16, bottom: 28 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.32} />
              <XAxis
                dataKey="x"
                type={isNumericFunction ? 'number' : 'category'}
                domain={isNumericFunction && computedXDomain ? computedXDomain : ['auto', 'auto']}
                allowDataOverflow={false}
                tickCount={isNumericFunction ? 11 : undefined}
                tickFormatter={formatAxisTick}
                tick={{ fontSize: 11, fill: '#64748b' }}
                stroke="#94a3b8"
                label={{ value: artifact.xLabel, position: 'insideBottom', offset: -16, fontSize: 12, fontWeight: 600, fill: '#475569' }}
              />
              <YAxis
                type="number"
                domain={isNumericFunction && computedYDomain ? computedYDomain : ['auto', 'auto']}
                allowDataOverflow={false}
                tickCount={9}
                tickFormatter={formatAxisTick}
                tick={{ fontSize: 11, fill: '#64748b' }}
                stroke="#94a3b8"
                label={{ value: artifact.yLabel, angle: -90, position: 'insideLeft', offset: 0, fontSize: 12, fontWeight: 600, fill: '#475569' }}
              />
              {showXZeroLine && <ReferenceLine x={0} stroke="#475569" strokeWidth={1.5} />}
              {showYZeroLine && <ReferenceLine y={0} stroke="#475569" strokeWidth={1.5} />}
              <Tooltip
                labelFormatter={(val) => `${artifact.xLabel} = ${formatAxisTick(val)}`}
                formatter={(value: unknown, name: unknown) => [formatAxisTick(value), String(name ?? 'y')]}
                contentStyle={{
                  backgroundColor: 'rgba(15, 23, 42, 0.94)',
                  border: '1px solid #334155',
                  borderRadius: '8px',
                  fontSize: '12px',
                  color: '#f8fafc',
                }}
              />
              <Legend verticalAlign="top" height={28} wrapperStyle={{ fontSize: '12px' }} />
              {artifact.series.map((s, idx) => (
                <Line
                  key={s.name}
                  type="monotone"
                  dataKey={`s_${idx}`}
                  name={s.name}
                  stroke={s.color || DEFAULT_COLORS[idx % DEFAULT_COLORS.length]}
                  strokeWidth={2.5}
                  dot={isNumericFunction ? false : { r: 3.5 }}
                  activeDot={{ r: 5 }}
                  connectNulls={false}
                  isAnimationActive={false}
                />
              ))}
              {visibleKeyPoints.map((kp, idx) => {
                const isVertex = /vertex/i.test(kp.label);
                return (
                  <ReferenceDot
                    key={`${kp.label}-${idx}`}
                    x={kp.x}
                    y={kp.y}
                    r={4.5}
                    fill={isVertex ? '#e11d48' : '#059669'}
                    stroke="#ffffff"
                    strokeWidth={1.5}
                    ifOverflow="discard"
                  />
                );
              })}
            </LineChart>
          )}
        </ResponsiveContainer>
      </div>

      {/* Key mathematical highlights footer */}
      {artifact.keyPoints && artifact.keyPoints.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-slate-100 bg-slate-50/70 px-4 py-2 font-mono text-[11px] tabular-nums text-slate-700 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-300">
          {artifact.keyPoints.map((kp, i) => (
            <span key={i} className="inline-flex items-center gap-1.5">
              <span
                className={`inline-block h-2 w-2 rounded-full ${
                  /vertex/i.test(kp.label) ? 'bg-rose-600' : 'bg-emerald-600'
                }`}
                aria-hidden="true"
              />
              <span>{kp.label}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
