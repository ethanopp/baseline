import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { renderToString } from 'react-dom/server';
import { LEVELS, LOAD_MUSCLES, MODERATE_POINTS, POINTS_PER_SET, READINESS_LEVELS, readinessLevelOf } from '../server/analytics/muscle-load';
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
    opens: () => true,
  });
const data = loadWith(null);

/** The run's share, in sets, on each muscle running loads. */
const run = Math.round((MODERATE_POINTS / POINTS_PER_SET / muscleLoads('running').muscles.length) * 10) / 10;

const html = renderToString(<MuscleMapCard data={data} />);
const text = (h: string) => h.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
/** Each muscle region's label and level class, by aria-label. */
const regions = [...html.matchAll(/<g class="muscle (\w+)"[^>]*aria-label="([^"]+)"/g)].map((m) => [m[2], m[1]]);
/** The card shows no figures: nothing on hover, and no score or set count in any label. */
const noFigures = (h: string) => {
  expect(h).not.toContain('<title>');
  expect(h).not.toContain(' title="');
  const labels = [...h.matchAll(/aria-label="([^"]+)"/g)].map((m) => m[1]);
  expect(labels.length).toBeGreaterThan(0);
  for (const label of labels) expect(label).not.toMatch(/\d|\bsets?\b|readiness/i);
};

describe('the muscle load card', () => {
  test('each muscle is shaded by the level the server gives it, and labelled by its name and level', () => {
    // The fixtures sit either side of the thresholds, whatever they are tuned to.
    expect(4).toBeLessThanOrEqual(LEVELS.recovering);
    expect(7).toBeGreaterThan(LEVELS.recovering);
    expect(7).toBeLessThanOrEqual(LEVELS.fatigued);
    expect(11).toBeGreaterThan(LEVELS.fatigued);
    expect(run).toBeLessThanOrEqual(LEVELS.recovering);
    expect(regions).toContainEqual(['Chest: fresh', 'fresh']);
    expect(regions).toContainEqual(['Back: recovering', 'recovering']);
    expect(regions).toContainEqual(['Quads: fatigued', 'fatigued']);
    expect(regions).toContainEqual(['Calves: fresh', 'fresh']);
    expect(regions).toContainEqual(['Biceps: fresh', 'fresh']);
  });

  test('shows no figures: no hover text, and no score or set count in any label', () => {
    noFigures(html);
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
    expect(tags.Fresh).toEqual(LOAD_MUSCLES.filter((m) => m.id !== 'back' && m.id !== 'quads').map((m) => [m.label, 'fresh']));
    for (const t of html.match(/<button[^>]*class="muscle-tag[^>]*>/g) ?? []) expect(t).toContain('type="button"');
  });

  test('a level with no muscles says None', () => {
    const quiet = muscleLoad({ workouts: [], sets: new Map(), effortHistory: {}, maxHeartRate: null, today: TODAY, readiness: null, opens: () => true });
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

  test('every muscle the map scores is drawn and keyboard-reachable; one drawn on both figures has a region on each', () => {
    for (const m of LOAD_MUSCLES) expect(regions.some(([label]) => label?.startsWith(`${m.label}:`))).toBe(true);
    expect(regions.filter(([label]) => label?.startsWith('Shoulders:'))).toHaveLength(2);
    expect(regions.filter(([label]) => label?.startsWith('Glutes:'))).toHaveLength(2);
    for (const g of html.match(/<g class="muscle[^>]*>/g) ?? []) expect(g).toMatch(/tabindex="0".*role="button"/);
    expect(html.match(/<svg class="muscle-figure"/g)).toHaveLength(2);
  });

  test("Tonal's eleven: forearms have no region or tag, and are drawn on both figures in the plain body colour", () => {
    expect(html).not.toMatch(/aria-label="Forearms/);
    expect(html).not.toMatch(/class="muscle-tag[^"]*"[^>]*>Forearms/);
    // The forearm shape, mirrored, on each figure, as body: never shaded, nothing to choose.
    expect(html.match(/<path class="body" d="M19,67 [^"]*"[^>]*>/g)).toHaveLength(4);
  });

  test('titled, with no note under the title', () => {
    expect(html).toMatch(/<h2 class="label">Muscle load<\/h2><div class="muscle-body">/);
    expect(text(html)).not.toContain('an estimate from');
    expect(text(html)).not.toContain('An estimate from');
  });

  test('a muscle is a plain button, not a toggle, and no workout list is drawn under the card', () => {
    expect(html).not.toContain('aria-pressed');
    expect(html).not.toContain('muscle-detail');
    expect(html).not.toContain('muscle-workouts');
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
    expect(html).toMatch(/<svg class="muscle-figure" viewBox="0 0 100 210"[^>]* width="100%"/);
    expect(html).not.toContain('style=');
  });
});

describe("with Tonal connected, Tonal's reading", () => {
  const READ_AT = at(0);
  /** The highest score that is still fatigued. */
  const LOW = READINESS_LEVELS.recovering;
  /** A reading as muscleReadiness gives it; quads 90, every other muscle in `ids` LOW. */
  const view = (ids: readonly MuscleId[], stale = false): MuscleReadinessView => ({
    readAt: READ_AT,
    stale,
    muscles: MUSCLES.map(({ id, label }) => {
      const score = ids.includes(id) ? (id === 'quads' ? 90 : LOW) : null;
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
  const render = (map: MuscleMap) => renderToString(<MuscleMapCard data={map} />);
  /** No note under the title, and no text that says where the levels came from. */
  const noNote = (h: string) => {
    expect(h).toMatch(/<h2 class="label">Muscle load<\/h2><div class="muscle-body">/);
    expect(text(h)).not.toContain('From Tonal');
    expect(text(h)).not.toMatch(/an estimate from/i);
  };
  /** Each tag's text and title, by muscle label. */
  const tags = (h: string) =>
    Object.fromEntries([...h.matchAll(/<button[^>]*class="muscle-tag[^"]*"([^>]*)>([^<]+)<\/button>/g)].map((t) => [t[2]?.split(' · ')[0], [t[2], t[1]?.match(/title="([^"]+)"/)?.[1] ?? null]]));

  test('read for every muscle: no note, and each region its read level', () => {
    const h = render(cases.every as MuscleMap);
    noNote(h);
    expect(h).toContain('aria-label="Quads: fresh"');
    expect(h).toContain('aria-label="Chest: fatigued"');
    expect(h).not.toContain('estimate');
  });

  test('read for some muscles: the tags of those without a score are marked estimate, with no hover text', () => {
    const map = cases.some as MuscleMap;
    const h = render(map);
    expect(h).toMatch(/<h2 class="label">Muscle load<\/h2><div class="muscle-body">/);
    expect(text(h)).not.toContain('From Tonal');
    const t = tags(h);
    expect(t.Chest).toEqual(['Chest · estimate', null]);
    expect(t.Back?.[0]).toBe('Back · estimate');
    expect(t.Quads).toEqual(['Quads', null]);
    expect(t.Calves).toEqual(['Calves', null]);
    expect(h).toContain('aria-label="Back: recovering"');
    expect(h).toContain('aria-label="Quads: fresh"');
  });

  test('no reading, or a stale one: every level is the estimate, with no note', () => {
    for (const map of [cases.none, cases.stale] as MuscleMap[]) {
      const h = render(map);
      noNote(h);
      expect(h).toContain('aria-label="Quads: fatigued"');
      expect(h).not.toContain('readiness');
      // Every muscle is an estimate, so nothing is marked: no tag, and no region's label.
      expect(h).not.toContain('estimate');
    }
  });

  test('shows no figures, whatever Tonal read', () => {
    for (const map of Object.values(cases)) noFigures(render(map));
  });
});

