import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { renderToString } from 'react-dom/server';
import { LEVELS, MODERATE_POINTS, POINTS_PER_SET, readinessLevelOf } from '../server/analytics/muscle-load';
import { type LoadInput, type LoadRow, type MuscleMap, muscleLoad } from '../server/analytics/muscles';
import type { MuscleReadinessView } from '../server/analytics/readiness';
import { addDays } from '../server/db';
import { MUSCLES, type MuscleId } from '../server/muscles';
import { muscleLoads } from '../server/workout-types';
import { MuscleMapCard } from './MuscleMap';

const TODAY = '2026-06-14';
const at = (n: number) => new Date(`${addDays(TODAY, -n)}T12:00:00`).toISOString();
const workout = (vendorId: string, n: number, kind: string, name: string): LoadRow => {
  const source = vendorId.startsWith('t') ? 'tonal' : 'oura';
  return {
    id: `${source}:${vendorId}`,
    source,
    startedAt: at(n),
    durationS: 1800,
    kind,
    name,
    effort: null,
    effortSource: null,
    hrSeries: null,
    intensity: null,
    muscleShares: null,
  };
};
const times = (n: number, muscles: MuscleId[]) => Array.from({ length: n }, () => muscles);

/**
 * Fixed fixtures through the real pure function: 4 chest, 7 back and 11 quads recorded on Tonal,
 * and an Oura run with nothing to go on, a moderate session spread over the muscles running loads.
 * `readiness` is Tonal's reading, null when Tonal is not connected.
 */
const loadWith = (readiness: LoadInput['readiness']) =>
  muscleLoad({
    workouts: [
      workout('t1', 0, 'Strength training', 'Upper body'),
      workout('t2', 2, 'Strength training', 'Full body'),
      workout('o1', 1, 'running', 'Easy run'),
    ],
    sets: new Map([
      ['tonal:t1', [...times(4, ['chest']), ...times(7, ['back'])]],
      ['tonal:t2', times(11, ['quads'])],
    ]),
    effortHistory: {},
    maxHeartRate: null,
    today: TODAY,
    readiness,
  });
const data = loadWith(null);

/** The run's share on each muscle running loads, as the card shows it. */
const run = Math.round((MODERATE_POINTS / POINTS_PER_SET / muscleLoads('running').muscles.length) * 10) / 10;

const html = renderToString(<MuscleMapCard data={data} />);
const text = (h: string) => h.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
/** Each muscle region's label and level class, by aria-label. */
const regions = [...html.matchAll(/<g class="muscle (\w+)"[^>]*aria-label="([^"]+)"/g)].map((m) => [m[2], m[1]]);

describe('the muscle load card', () => {
  test('each muscle is shaded by the level the server gives it, with its set count in its label', () => {
    // The fixtures sit either side of the thresholds, whatever they are tuned to.
    expect(4).toBeLessThanOrEqual(LEVELS.recovering);
    expect(7).toBeGreaterThan(LEVELS.recovering);
    expect(7).toBeLessThanOrEqual(LEVELS.fatigued);
    expect(11).toBeGreaterThan(LEVELS.fatigued);
    expect(run).toBeLessThanOrEqual(LEVELS.recovering);
    expect(regions).toContainEqual(['Chest: 4 sets, fresh', 'fresh']);
    expect(regions).toContainEqual(['Back: 7 sets, recovering', 'recovering']);
    expect(regions).toContainEqual([`Quads: ${11 + run} sets, fatigued`, 'fatigued']);
    expect(regions).toContainEqual([`Calves: ${run} sets, fresh`, 'fresh']);
    expect(regions).toContainEqual(['Biceps: 0 sets, fresh', 'fresh']);
  });

  test('Fresh, Recovering and Fatigued each list exactly their muscles as tags, in order', () => {
    // Each group's name, then its tags' labels and level classes.
    const tags = Object.fromEntries(
      html
        .split('<div class="muscle-level"')
        .slice(1)
        .map((g) => [
          g.match(/aria-label="(\w+)"/)?.[1],
          [...g.matchAll(/<button[^>]*class="muscle-tag (\w+)"[^>]*>([^<]+)<\/button>/g)].map((t) => [t[2], t[1]]),
        ]),
    );
    expect(Object.keys(tags)).toEqual(['Fresh', 'Recovering', 'Fatigued']);
    expect(tags.Recovering).toEqual([['Back', 'recovering']]);
    expect(tags.Fatigued).toEqual([['Quads', 'fatigued']]);
    expect(tags.Fresh).toEqual(MUSCLES.filter((m) => m.id !== 'back' && m.id !== 'quads').map((m) => [m.label, 'fresh']));
    for (const t of html.match(/<button[^>]*class="muscle-tag[^>]*>/g) ?? []) expect(t).toMatch(/type="button".*aria-pressed/);
  });

  test('a level with no muscles says None', () => {
    const quiet = muscleLoad({ workouts: [], sets: new Map(), effortHistory: {}, maxHeartRate: null, today: TODAY, readiness: null });
    const levels = text(renderToString(<MuscleMapCard data={quiet} />));
    expect(levels).toContain('Recovering None Fatigued None');
  });

  test('Back is one muscle: one region on the back figure, none on the front, and one tag', () => {
    const back = html.split('aria-label="Back of the body"')[1] ?? '';
    const front = html.split('aria-label="Back of the body"')[0] ?? '';
    expect(back.match(/aria-label="Back: /g)).toHaveLength(1);
    expect(front).not.toContain('aria-label="Back: ');
    expect(html.match(/class="muscle-tag[^"]*"[^>]*>Back</g)).toHaveLength(1);
    expect(regions.map(([label]) => label?.split(':')[0])).not.toContainEqual(expect.stringMatching(/Lats|Traps|Lower back/));
  });

  test('every muscle is drawn and keyboard-reachable; one drawn on both figures has a region on each', () => {
    for (const m of MUSCLES) expect(regions.some(([label]) => label?.startsWith(`${m.label}:`))).toBe(true);
    expect(regions.filter(([label]) => label?.startsWith('Shoulders:'))).toHaveLength(2);
    expect(regions.filter(([label]) => label?.startsWith('Glutes:'))).toHaveLength(2);
    for (const g of html.match(/<g class="muscle[^>]*>/g) ?? []) expect(g).toMatch(/tabindex="0".*role="button".*aria-pressed/);
    expect(html.match(/<svg class="muscle-figure"/g)).toHaveLength(2);
  });

  test('labelled an estimate', () => {
    expect(text(html)).toContain('Muscle load');
    expect(text(html)).toContain('An estimate from the last four days of workouts.');
  });

  test('no muscle is chosen at first: nothing is pressed and no workout list is open', () => {
    expect(html).not.toContain('aria-pressed="true"');
    expect(html).not.toContain('muscle-detail');
    expect(html).not.toContain('muscle-workouts');
  });

  test('a chosen muscle lists the workouts that loaded it, with sets and basis', () => {
    const chosen = renderToString(<MuscleMapCard data={data} initialMuscle="quads" />);
    // Pressed on the figure and on its tag.
    expect(chosen.match(/aria-pressed="true"/g)).toHaveLength(2);
    expect(chosen).toMatch(/aria-pressed="true" aria-label="Quads: /);
    expect(chosen).toMatch(/aria-pressed="true"[^>]*>Quads<\/button>/);
    const detail = text(chosen.split('class="muscle-detail"')[1] ?? '');
    expect(detail).toContain(`Quads ${11 + run} sets`);
    expect(detail).toContain(`Easy run Jun 13 · Oura · from duration ${run} Full body Jun 12 · Tonal · recorded sets 11`);
    expect(detail).not.toContain('Upper body');
  });

  test('a map with nothing loaded says so for the chosen muscle', () => {
    const fresh = muscleLoad({ workouts: [], sets: new Map(), effortHistory: {}, maxHeartRate: null, today: TODAY, readiness: null });
    expect(text(renderToString(<MuscleMapCard data={fresh} initialMuscle="chest" />))).toContain('No workouts in the last four days');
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

describe("with Tonal connected, Tonal's reading", () => {
  const READ_AT = at(0);
  /** A reading as muscleReadiness gives it; quads 90, every other muscle in `scores` 50. */
  const view = (ids: readonly MuscleId[], stale = false): MuscleReadinessView => ({
    readAt: READ_AT,
    stale,
    muscles: MUSCLES.map(({ id, label }) => {
      const score = ids.includes(id) ? (id === 'quads' ? 90 : 50) : null;
      return { id, label, score, level: score === null ? null : readinessLevelOf(score) };
    }),
    notCounted: [],
  });
  const ALL = MUSCLES.map((m) => m.id);
  const cases: Record<string, MuscleMap> = {
    every: loadWith({ view: view(ALL) }),
    some: loadWith({ view: view(ALL.filter((id) => id !== 'chest' && id !== 'back')) }),
    none: loadWith({ view: null }),
    stale: loadWith({ view: view(ALL, true) }),
  };
  const render = (map: MuscleMap, initialMuscle?: MuscleId) => renderToString(<MuscleMapCard data={map} initialMuscle={initialMuscle} />);
  const note = (map: MuscleMap) => text(render(map).match(/<h2[^]*?<p class="note">([^<]*)<\/p>/)?.[1] ?? '').replace(/&#x27;/g, "'");
  const readTime = `${new Date(READ_AT).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}, ${new Date(READ_AT).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
  /** Each tag's text and title, by muscle label. */
  const tags = (h: string) =>
    Object.fromEntries([...h.matchAll(/<button[^>]*class="muscle-tag[^"]*"([^>]*)>([^<]+)<\/button>/g)].map((t) => [t[2]?.split(' · ')[0], [t[2], t[1]?.match(/title="([^"]+)"/)?.[1] ?? null]]));

  test('read for every muscle: the note says From Tonal with when it was read, and each region its score', () => {
    expect(note(cases.every as MuscleMap)).toBe(`From Tonal, read ${readTime}.`);
    const h = render(cases.every as MuscleMap);
    expect(h).toContain('aria-label="Quads: Tonal readiness 90, fresh"');
    expect(h).toContain('<title>Quads: Tonal readiness 90, fresh</title>');
    expect(h).toContain('aria-label="Chest: Tonal readiness 50, fatigued"');
    expect(h).not.toContain('estimate');
    const detail = text(render(cases.every as MuscleMap, 'quads').split('class="muscle-detail"')[1] ?? '');
    expect(detail).toContain(`Quads Tonal readiness 90 · ${11 + run} sets`);
  });

  test('read for some muscles: those without a score are marked estimate, on the tag, the region and when chosen', () => {
    const map = cases.some as MuscleMap;
    expect(note(map)).toBe(`From Tonal, read ${readTime}. Muscles marked estimate have no Tonal reading and are an estimate from the last four days of workouts.`);
    const h = render(map);
    const t = tags(h);
    expect(t.Chest).toEqual(['Chest · estimate', 'No Tonal reading: an estimate from the last four days of workouts']);
    expect(t.Back?.[0]).toBe('Back · estimate');
    expect(t.Quads).toEqual(['Quads', null]);
    expect(t.Calves).toEqual(['Calves', null]);
    expect(h).toContain('aria-label="Back: 7 sets, recovering, estimate"');
    expect(h).toContain('aria-label="Quads: Tonal readiness 90, fresh"');
    expect(text(render(map, 'back').split('class="muscle-detail"')[1] ?? '')).toContain('Back 7 sets · estimate');
  });

  test('no reading, or a stale one: every level is the estimate and the note says why', () => {
    expect(note(cases.none as MuscleMap)).toBe('Tonal gave no muscle readiness reading, so this is an estimate from the last four days of workouts.');
    expect(note(cases.stale as MuscleMap)).toBe(`Tonal's reading, read ${readTime}, is too old to use, so this is an estimate from the last four days of workouts.`);
    for (const map of [cases.none, cases.stale] as MuscleMap[]) {
      const h = render(map);
      expect(h).toContain('aria-label="Quads: ');
      expect(h).toContain(`aria-label="Quads: ${11 + run} sets, fatigued, estimate"`);
      expect(h).not.toContain('readiness 90');
      // Every muscle is an estimate, so the note says it once and no tag is marked.
      expect(h).not.toContain(' · estimate</button>');
    }
  });

  test('the workouts listed under a chosen muscle are the same whatever the reading', () => {
    const listed = (map: MuscleMap) => text(render(map, 'quads').split('class="muscle-workouts"')[1] ?? '');
    expect(listed(data)).toContain('Full body');
    for (const map of Object.values(cases)) expect(listed(map)).toBe(listed(data));
  });
});

