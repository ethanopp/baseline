import type { ValueRange } from '../server/analytics/cardio';

/**
 * A soft grey band for the person's usual range behind a chart's line, from its points in order at
 * their drawn `x`. It breaks where a point has no range yet.
 */
export function RangeBand({ points, y }: { points: readonly { x: number; range?: ValueRange | null }[]; y: (value: number) => number }) {
  const runs: { x: number; range: ValueRange }[][] = [[]];
  for (const { x, range } of points) {
    if (range) runs.at(-1)?.push({ x, range });
    else runs.push([]);
  }
  return runs.map((run) => {
    const [first] = run;
    if (!first) return null;
    const edge = (side: keyof ValueRange) => run.map((p) => `${p.x},${y(p.range[side])}`);
    return <polygon key={first.x} className="band" points={[...edge('high'), ...edge('low').reverse()].join(' ')} />;
  });
}
