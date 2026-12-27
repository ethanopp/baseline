import { useId } from 'react';
import { niceStep, smoothPath } from './chart';

const whole = (n: number) => String(Math.round(n));

/**
 * A line over the points, oldest first, spaced by day, with a soft fill and faint gridlines. `format`
 * writes the axis ticks; `minStep` is the smallest gap between them, so a series that barely moves
 * still shows its movement.
 */
export function TrendChart({
  points,
  label,
  small = false,
  format = whole,
  minStep = 1,
}: {
  points: { day: string; value: number }[];
  label: string;
  small?: boolean;
  format?: (n: number) => string;
  minStep?: number;
}) {
  // React's ids carry characters a url(#…) reference may not survive.
  const fillId = `trend-fill-${useId().replace(/[^\w-]/g, '')}`;
  const W = 320;
  const H = small ? 100 : 160;
  const PAD = { left: 8, right: 36, top: 10, bottom: 10 };
  if (points.length === 0) return <p className="note">No readings in this range</p>;
  const values = points.map((p) => p.value);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const step = niceStep(Math.max(minStep, (hi - lo) / 3));
  const yMin = Math.floor(lo / step) * step - (hi === lo ? step : 0);
  const yMax = Math.ceil(hi / step) * step + (hi === lo ? step : 0);
  const ticks = Array.from({ length: Math.round((yMax - yMin) / step) + 1 }, (_, i) => yMin + i * step);
  const times = points.map((p) => Date.parse(p.day));
  const t0 = times[0] ?? 0;
  const span = (times.at(-1) ?? t0) - t0;
  const x = (t: number) => PAD.left + (span > 0 ? ((t - t0) / span) * (W - PAD.left - PAD.right) : (W - PAD.left - PAD.right) / 2);
  const y = (v: number) => PAD.top + (H - PAD.top - PAD.bottom) * (1 - (v - yMin) / (yMax - yMin));
  const pts = points.map((p, i): [number, number] => [x(times[i] ?? t0), y(p.value)]);
  const line = smoothPath(pts);
  const [first, last] = [pts[0] ?? [0, 0], pts.at(-1) ?? [0, 0]];
  const bottom = H - PAD.bottom;
  return (
    <svg className="trend-chart" viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={label}>
      <defs>
        <linearGradient id={fillId} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopOpacity="0.35" />
          <stop offset="1" stopOpacity="0" />
        </linearGradient>
      </defs>
      {ticks.map((t) => (
        <g key={t}>
          <line className="grid" x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} />
          <text className="axis" x={W - PAD.right + 6} y={y(t)} dominantBaseline="middle">
            {format(t)}
          </text>
        </g>
      ))}
      {line && (
        <>
          <path className="area" fill={`url(#${fillId})`} d={`${line} L${last[0]},${bottom} L${first[0]},${bottom} Z`} />
          <path className="line" d={line} />
        </>
      )}
      <circle className="dot" cx={last[0]} cy={last[1]} r={3.5} />
    </svg>
  );
}
