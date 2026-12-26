import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../src/server/db';
import type { SourceContext } from '../src/server/sources';
import { PATHS, PAUSE_MS, pelotonAdapter } from '../src/server/sources/peloton';
import {
  FAKE_PELOTON_PASSWORD,
  FAKE_PELOTON_USERNAME,
  type FakePelotonOptions,
  fakePeloton,
} from '../src/server/sources/peloton.fake';
import { DETAIL_SAMPLE, LIBRARY_CAP, renderNote, scanLibrary } from './peloton-scan';

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-peloton-scan-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const NOW = new Date('2026-06-15T12:00:00Z');

function setup(opts: FakePelotonOptions = {}) {
  const fake = fakePeloton(opts);
  const sleeps: number[] = [];
  const ctx: SourceContext = {
    db: openDb(tempDir()),
    env: {},
    fetch: fake.fetch,
    now: () => NOW,
    sleep: async (ms) => void sleeps.push(ms),
  };
  return { ctx, fake, sleeps };
}

/** Connected with a valid token; the scan's own calls are then all that is counted. */
async function connected(opts: FakePelotonOptions = {}) {
  const s = setup(opts);
  await pelotonAdapter.connect.connectWithCredentials(s.ctx, { username: FAKE_PELOTON_USERNAME, password: FAKE_PELOTON_PASSWORD });
  s.fake.state.calls.length = 0;
  return s;
}

const rows = (ctx: SourceContext) =>
  ['raw_records', 'workout_summaries'].map((t) => (ctx.db.query(`SELECT count(*) AS n FROM ${t}`).get() as { n: number }).n);

describe('the Peloton library scan', () => {
  test('lists every library page, fetches a bounded sample of details, and pauses before every call after the first', async () => {
    const { ctx, fake, sleeps } = await connected({ libraryClasses: 250 });
    const scan = await scanLibrary(ctx);
    expect(scan.stoppedBy).toBeNull();
    expect(scan.library).toHaveLength(250);
    expect(scan.details).toHaveLength(DETAIL_SAMPLE);
    const listing = fake.state.calls.filter((c) => c.path === PATHS.library);
    expect(listing.map((c) => c.query.page)).toEqual(['0', '1', '2']);
    expect(listing[0]?.query).toMatchObject({ browse_category: 'strength', limit: '100' });
    expect(fake.state.calls).toHaveLength(3 + DETAIL_SAMPLE);
    expect(sleeps).toEqual(Array(fake.state.calls.length - 1).fill(PAUSE_MS));
  });

  test('never lists past the cap', async () => {
    const { ctx, fake } = await connected({ libraryClasses: LIBRARY_CAP + 250 });
    const scan = await scanLibrary(ctx);
    expect(scan.library).toHaveLength(LIBRARY_CAP);
    const pages = fake.state.calls.filter((c) => c.path === PATHS.library).map((c) => Number(c.query.page));
    expect(Math.max(...pages)).toBe(LIBRARY_CAP / 100 - 1);
  });

  test('a 429 among the detail calls ends fetching with no further call, and the partial report says what stopped it', async () => {
    // Three listing pages, one detail call, then 429.
    const { ctx, fake } = await connected({ libraryClasses: 250, libraryFailAfter: 4 });
    const scan = await scanLibrary(ctx);
    expect(fake.state.calls).toHaveLength(5);
    expect(scan.library).toHaveLength(250);
    expect(scan.details).toHaveLength(1);
    const note = renderNote(scan, NOW);
    expect(note).toContain('- Stopped early by:');
    for (const section of ['## Title words', '## Coverage', '## Muscle-like fields', '## Muscle names']) {
      expect(note).toContain(section);
    }
  });

  test('reports title words, muscle-like fields with fill rates, and muscle names, and writes nothing', async () => {
    const { ctx, fake } = await connected({ libraryClasses: 10 });
    await pelotonAdapter.sync(ctx);
    const before = rows(ctx);
    const note = renderNote(await scanLibrary(ctx), NOW);
    expect(rows(ctx)).toEqual(before);

    // Counted once per title, with what musclesInTitle reads today.
    expect(note).toContain('| legs | 2 | quads, adductors, glutes, hamstrings, calves |');
    expect(note).toContain('| upper body | 3 | chest, shoulders, biceps, triceps, forearms, back |');
    expect(note).toContain('| basics | 2 | — |');
    expect(note).toContain('- Library: 2 of 10 titles (20%) name no muscle today.');
    // The invented field on every other class's details, and the owner's stored strength class.
    expect(note).toContain('| `ride.muscle_group_score[].muscle_group` | 5/10 |');
    expect(note).toContain('- Your stored strength classes: 1');
    expect(note).toContain('| hip_flexors | 5 | unknown |');
    expect(note).toContain('| glutes | 5 | glutes |');
    expect(note).toContain('| Glutes & Legs | 2 | quads, adductors, glutes, hamstrings, calves |');

    const { access_token, refresh_token } = ctx.db
      .query("SELECT access_token, refresh_token FROM connections WHERE source = 'peloton'")
      .get() as { access_token: string; refresh_token: string };
    expect(note).not.toContain(access_token);
    expect(note).not.toContain(refresh_token);
    expect(fake.state.calls.some((c) => c.path === 'oauth/token')).toBe(false);
  });

  test('not connected says so and calls nothing', async () => {
    const { ctx, fake } = setup({ libraryClasses: 10 });
    await expect(scanLibrary(ctx)).rejects.toThrow(/not connected/);
    expect(fake.state.calls).toHaveLength(0);
  });
});
