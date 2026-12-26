/**
 * A one-off scan of Peloton's strength class library, printed as markdown for
 * docs/peloton-strength-note.md: the words class titles use, and any muscle data Peloton reports.
 *
 * It calls Peloton through the sync's own PelotonApi, so it pauses PAUSE_MS between calls and
 * refreshes the token the same way. It never signs in, never retries: the first error of any kind
 * ends fetching and the report says what stopped it. It writes nothing but a refreshed access
 * token, as every sync does.
 */
import type { Database } from 'bun:sqlite';
import { dataDir, openDb } from '../src/server/db';
import { muscleOf, musclesInTitle } from '../src/server/muscles';
import type { SourceContext } from '../src/server/sources';
import { PATHS, PelotonApi } from '../src/server/sources/peloton';

/** The most library classes listed: 10 pages of LIBRARY_PAGE. */
export const LIBRARY_CAP = 1000;
const LIBRARY_PAGE = 100;
/** Classes whose details are fetched, spread evenly over the listing so old and new are both sampled. */
export const DETAIL_SAMPLE = 200;
/** Key paths that may say which muscles a class trains. */
const MUSCLE_LIKE = /muscle|body|focus|target|class_type/i;
const TOP_WORDS = 60;
const EXAMPLES = 5;

type Item = Record<string, unknown>;

export type Scan = {
  /** Strength classes from the library listing. */
  library: Item[];
  /** Details of a sample of them. */
  details: Item[];
  /** The owner's stored strength workout details (raw records; no calls). */
  stored: Item[];
  /** The message of the error that ended fetching, if one did. */
  stoppedBy: string | null;
};

const obj = (v: unknown): Item => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Item) : {});
const list = (v: unknown): Item[] => (Array.isArray(v) ? v.map(obj) : []);

/** Every `count`-th of `items`, spread from first to last; all of them when there are fewer. */
function spread<T>(items: readonly T[], count: number): T[] {
  if (items.length <= count) return [...items];
  return Array.from({ length: count }, (_, i) => items[Math.floor((i * items.length) / count)] as T);
}

function storedStrength(db: Database): Item[] {
  return db
    .query<{ payload: string }, []>(
      `SELECT payload FROM raw_records WHERE source = 'peloton' AND kind = 'workout_detail'
         AND json_extract(payload, '$.fitness_discipline') = 'strength'`,
    )
    .all()
    .map((r) => JSON.parse(r.payload) as Item);
}

export async function scanLibrary(ctx: SourceContext): Promise<Scan> {
  const connected = ctx.db
    .query("SELECT 1 FROM connections WHERE source = 'peloton' AND access_token IS NOT NULL AND refresh_token IS NOT NULL")
    .get();
  if (!connected) throw new Error('Peloton is not connected; connect it in Settings first');
  const api = new PelotonApi(ctx);
  const scan: Scan = { library: [], details: [], stored: storedStrength(ctx.db), stoppedBy: null };
  try {
    for (let page = 0; scan.library.length < LIBRARY_CAP; page++) {
      const body = obj(
        await api.json(PATHS.library, {}, {
          browse_category: 'strength',
          content_format: 'audio,video',
          limit: String(LIBRARY_PAGE),
          page: String(page),
          sort_by: 'original_air_time',
          desc: 'true',
        }),
      );
      const rides = list(body.data);
      scan.library.push(...rides.slice(0, LIBRARY_CAP - scan.library.length));
      const pages = typeof body.page_count === 'number' ? body.page_count : Number.POSITIVE_INFINITY;
      if (rides.length === 0 || page + 1 >= pages) break;
    }
    for (const ride of spread(scan.library, DETAIL_SAMPLE)) {
      scan.details.push(obj(await api.json(PATHS.rideDetails, { rideId: String(ride.id) })));
    }
  } catch (err) {
    // PelotonApi's messages carry statuses and endpoint templates only, never a token or a body.
    scan.stoppedBy = err instanceof Error ? err.message : 'unknown error';
  }
  return scan;
}

// ---- The report -------------------------------------------------------------------

const titleOf = (doc: Item): string | null => {
  const t = doc.title ?? obj(doc.ride).title;
  return typeof t === 'string' && t ? t : null;
};

/** A title's words as musclesInTitle reads them, less numbers and `min`. */
const words = (title: string) =>
  title
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w && w !== 'min' && !/^\d+$/.test(w));

const shown = (muscles: readonly string[]) => (muscles.length ? muscles.join(', ') : '—');

function titleWords(titles: readonly string[]): string[] {
  const counts = new Map<string, number>();
  for (const title of titles) {
    const ws = words(title);
    const terms = new Set([...ws, ...ws.slice(1).map((w, i) => `${ws[i]} ${w}`)]);
    for (const t of terms) counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  const top = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, TOP_WORDS);
  return [
    '| Word | Titles | Muscles today |',
    '| --- | --- | --- |',
    ...top.map(([w, n]) => `| ${w} | ${n} | ${shown(musclesInTitle(w))} |`),
  ];
}

function coverage(label: string, titles: readonly string[]): string {
  const none = titles.filter((t) => musclesInTitle(t).length === 0).length;
  const pct = titles.length ? Math.round((100 * none) / titles.length) : 0;
  return `- ${label}: ${none} of ${titles.length} titles (${pct}%) name no muscle today.`;
}

const empty = (v: unknown) =>
  v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0) || (typeof v === 'object' && Object.keys(v).length === 0);

/** Every value in `doc` by key path, array indices collapsed to `[]`. */
function walk(v: unknown, path: string, out: Map<string, unknown[]>): void {
  if (path) {
    const values = out.get(path) ?? [];
    values.push(v);
    out.set(path, values);
  }
  if (Array.isArray(v)) for (const x of v) walk(x, `${path}[]`, out);
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, path ? `${path}.${k}` : k, out);
}

const example = (v: unknown) => {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > 60 ? `${s.slice(0, 57)}...` : s;
};

function muscleFields(label: string, docs: readonly Item[]): string[] {
  const filled = new Map<string, { n: number; examples: Set<string> }>();
  for (const doc of docs) {
    const paths = new Map<string, unknown[]>();
    walk(doc, '', paths);
    for (const [path, values] of paths) {
      if (!MUSCLE_LIKE.test(path)) continue;
      const f = filled.get(path) ?? { n: 0, examples: new Set<string>() };
      filled.set(path, f);
      const real = values.filter((v) => !empty(v));
      if (real.length) f.n++;
      for (const v of real) if (f.examples.size < EXAMPLES) f.examples.add(example(v));
    }
  }
  const head = `### ${label} (${docs.length})`;
  if (!filled.size) return [head, '', 'No muscle-like field.'];
  return [
    head,
    '',
    '| Path | Filled | Examples |',
    '| --- | --- | --- |',
    ...[...filled]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([path, f]) => `| \`${path}\` | ${f.n}/${docs.length} | ${[...f.examples].map((e) => `\`${e}\``).join(', ')} |`),
  ];
}

/** Distinct strings under muscle paths and class type names, with what the app reads them as. */
function muscleNames(docs: readonly Item[]): string[] {
  const counts = new Map<string, number>();
  for (const doc of docs) {
    const paths = new Map<string, unknown[]>();
    walk(doc, '', paths);
    for (const [path, values] of paths) {
      if (!/muscle/i.test(path) && !/class_types\[\]\.name$/.test(path)) continue;
      for (const v of values) if (typeof v === 'string' && v) counts.set(v, (counts.get(v) ?? 0) + 1);
    }
  }
  if (!counts.size) return ['No muscle names found.'];
  return [
    '| Name | Count | Reads as (muscleOf, else musclesInTitle) |',
    '| --- | --- | --- |',
    ...[...counts]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([name, n]) => {
        const one = muscleOf(name, {});
        const reads = one ? [one] : musclesInTitle(name);
        return `| ${name} | ${n} | ${reads.length ? reads.join(', ') : 'unknown'} |`;
      }),
  ];
}

export function renderNote(scan: Scan, now: Date): string {
  const libraryTitles = scan.library.map(titleOf).filter((t): t is string => t !== null);
  const storedTitles = scan.stored.map(titleOf).filter((t): t is string => t !== null);
  return [
    '# Peloton strength library note',
    '',
    `Produced by \`scripts/peloton-scan.ts\` on ${now.toISOString().slice(0, 10)}.`,
    '',
    `- Library strength classes listed: ${scan.library.length}`,
    `- Class details fetched: ${scan.details.length}`,
    `- Your stored strength classes: ${scan.stored.length}`,
    ...(scan.stoppedBy ? [`- Stopped early by: ${scan.stoppedBy}`] : []),
    '',
    '## Title words',
    '',
    `Words and adjacent pairs in the titles of the library classes and your stored classes, counted once per title; the top ${TOP_WORDS}. "Muscles today" is what \`musclesInTitle\` reads.`,
    '',
    ...titleWords([...libraryTitles, ...storedTitles]),
    '',
    '## Coverage',
    '',
    coverage('Library', libraryTitles),
    coverage('Your stored classes', storedTitles),
    '',
    '## Muscle-like fields',
    '',
    `Key paths matching \`${MUSCLE_LIKE.source}\`, with how many records have a non-empty value there.`,
    '',
    ...muscleFields('Library listing', scan.library),
    '',
    ...muscleFields('Library class details', scan.details),
    '',
    ...muscleFields('Your stored workout details', scan.stored),
    '',
    '## Muscle names',
    '',
    ...muscleNames([...scan.library, ...scan.details, ...scan.stored]),
    '',
  ].join('\n');
}

if (import.meta.main) {
  const db = openDb(dataDir());
  const ctx: SourceContext = { db, env: process.env, fetch, now: () => new Date(), sleep: (ms) => Bun.sleep(ms) };
  try {
    console.log(renderNote(await scanLibrary(ctx), new Date()));
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  } finally {
    db.close();
  }
}
