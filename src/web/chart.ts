/** Helpers shared by the plain-SVG charts. */

/** A round step near `raw`: 1, 2 or 5 times a power of ten. */
export function niceStep(raw: number): number {
  const power = 10 ** Math.floor(Math.log10(raw));
  const f = raw / power;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * power;
}

/** A smooth path through the points that never overshoots between them (monotone cubic). */
export function smoothPath(pts: readonly [number, number][]): string {
  if (pts.length < 2) return '';
  const n = pts.length;
  const slope = (i: number) => {
    const [x0, y0] = pts[i] ?? [0, 0];
    const [x1, y1] = pts[i + 1] ?? [0, 0];
    return (y1 - y0) / (x1 - x0);
  };
  const tangent = pts.map((_, i) => {
    if (i === 0) return slope(0);
    if (i === n - 1) return slope(n - 2);
    const a = slope(i - 1);
    const b = slope(i);
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  });
  let d = `M${pts[0]?.[0]},${pts[0]?.[1]}`;
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = pts[i] ?? [0, 0];
    const [x1, y1] = pts[i + 1] ?? [0, 0];
    const h = (x1 - x0) / 3;
    d += ` C${x0 + h},${y0 + (tangent[i] ?? 0) * h} ${x1 - h},${y1 - (tangent[i + 1] ?? 0) * h} ${x1},${y1}`;
  }
  return d;
}

/** How many series colours there are (`--series-1` … in styles.css); a longer list cycles. */
export const SERIES_TONES = 6;

/**
 * The colour of the i-th series, as a class (`tone-1` …) that sets `color`, so a line, its dot and
 * its pill draw in `currentColor`. The first is the accent, so a lone line looks as every chart does.
 */
export function seriesTone(i: number): string {
  return `tone-${(i % SERIES_TONES) + 1}`;
}
