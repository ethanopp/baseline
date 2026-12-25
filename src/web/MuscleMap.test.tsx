import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { renderToString } from 'react-dom/server';
import { MODERATE_POINTS, POINTS_PER_SET, TINTS } from '../server/analytics/muscle-load';
import { type LoadRow, muscleLoad } from '../server/analytics/muscles';
import { addDays } from '../server/db';
import { MUSCLES, type MuscleId } from '../server/muscles';
import { muscleLoads } from '../server/workout-types';
import { MuscleMapCard } from './MuscleMap';

const TODAY = '2026-06-14';
const at = (n: number) => new Date(`${addDays(TODAY, -n)}T12:00:00`).toISOString();
const workout = (vendorId: string, n: number, kind: string, name: string): LoadRow => ({
  source: vendorId.startsWith('t') ? 'tonal' : 'oura',
  vendorId,
  startedAt: at(n),
  durationS: 1800,
  kind,
  name,
  effort: null,
  hrSeries: null,
});
const times = (n: number, muscles: MuscleId[]) => Array.from({ length: n }, () => muscles);

/**
 * Fixed fixtures through the real pure function: 4 chest, 7 lats and 11 quads recorded on Tonal,
 * and an Oura run with nothing to go on, a moderate session spread over the muscles running loads.
 */
const data = muscleLoad({
  workouts: [
    workout('t1', 0, 'Strength training', 'Upper body'),
    workout('t2', 2, 'Strength training', 'Full body'),
    workout('o1', 1, 'running', 'Easy run'),
  ],
  sets: new Map([
    ['tonal:t1', [...times(4, ['chest']), ...times(7, ['lats'])]],
    ['tonal:t2', times(11, ['quads'])],
  ]),
  effortHistory: {},
  effortOrder: ['oura', 'tonal'],
  maxHeartRate: null,
  today: TODAY,
});

/** The run's share on each muscle running loads, as the card shows it. */
const run = Math.round((MODERATE_POINTS / POINTS_PER_SET / muscleLoads('running').length) * 10) / 10;

const html = renderToString(<MuscleMapCard data={data} />);
const text = (h: string) => h.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
/** Each muscle button's label and tint class, by aria-label. */
const regions = [...html.matchAll(/<g class="muscle (\w+)"[^>]*aria-label="([^"]+)"/g)].map((m) => [m[2], m[1]]);

describe('the muscle load card', () => {
  test('each muscle is tinted as the server says, with its set count in its label', () => {
    // The fixtures sit either side of the thresholds, whatever they are tuned to.
    expect(4).toBeLessThanOrEqual(TINTS.light);
    expect(7).toBeGreaterThan(TINTS.light);
    expect(7).toBeLessThanOrEqual(TINTS.strong);
    expect(11).toBeGreaterThan(TINTS.strong);
    expect(run).toBeLessThanOrEqual(TINTS.light);
    expect(regions).toContainEqual(['Chest: 4 sets, fresh', 'none']);
    expect(regions).toContainEqual(['Lats: 7 sets, light', 'light']);
    expect(regions).toContainEqual([`Quads: ${11 + run} sets, strong`, 'strong']);
    expect(regions).toContainEqual([`Calves: ${run} sets, fresh`, 'none']);
    expect(regions).toContainEqual(['Biceps: 0 sets, fresh', 'none']);
  });

  test('every muscle is drawn and keyboard-reachable; one drawn on both figures has a region on each', () => {
    for (const m of MUSCLES) expect(regions.some(([label]) => label?.startsWith(`${m.label}:`))).toBe(true);
    expect(regions.filter(([label]) => label?.startsWith('Shoulders:'))).toHaveLength(2);
    for (const g of html.match(/<g class="muscle[^>]*>/g) ?? []) expect(g).toMatch(/tabindex="0".*role="button".*aria-pressed/);
    expect(html.match(/<svg class="muscle-figure"/g)).toHaveLength(2);
  });

  test('labelled an estimate', () => {
    expect(text(html)).toContain('Muscle load');
    expect(text(html)).toContain('An estimate from the last four days of workouts.');
  });

  test('the chosen muscle (the most loaded at first) lists the workouts that loaded it, with sets and basis', () => {
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(html).toMatch(/aria-pressed="true" aria-label="Quads: /);
    const detail = text(html.split('class="muscle-detail"')[1] ?? '');
    expect(detail).toContain(`Quads ${11 + run} sets`);
    expect(detail).toContain(`Easy run Jun 13 · Oura · estimated ${run} Full body Jun 12 · Tonal · recorded sets 11`);
    expect(detail).not.toContain('Upper body');
  });

  test('a map with nothing loaded says so for the chosen muscle', () => {
    const fresh = muscleLoad({ workouts: [], sets: new Map(), effortHistory: {}, effortOrder: [], maxHeartRate: null, today: TODAY });
    expect(text(renderToString(<MuscleMapCard data={fresh} />))).toContain('No workouts in the last four days');
  });

  // No browser runs in the tests, so this is a static check of what would make the card wider than a phone.
  test('at 390 px wide: the figures share the card by their viewBox and nothing sets a wider width', async () => {
    const css = await Bun.file(join(import.meta.dir, 'styles.css')).text();
    const rules = [...css.matchAll(/\.muscle[\w-]*[^{]*\{([^}]*)\}/g)].map((m) => m[1] ?? '');
    expect(rules.length).toBeGreaterThan(0);
    for (const body of rules) {
      for (const [, px] of body.matchAll(/(?:^|\s)(?:min-)?width:\s*(\d+)px/g)) expect(Number(px)).toBeLessThanOrEqual(358);
      expect(body).not.toContain('nowrap');
    }
    expect(css).toMatch(/\.muscle-figures\s*\{[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
    expect(html).toMatch(/<svg class="muscle-figure" viewBox="0 0 100 210" width="100%"/);
    expect(html).not.toContain('style=');
  });
});
