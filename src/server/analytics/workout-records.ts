import type { Database, SQLQueryBindings } from 'bun:sqlite';
import type { GoneKind } from '../db';
import { countsKind, readSettings } from '../settings';
import type { SourceId } from '../sources';
import { kindKey, kindLabel, TYPE_LABELS, WORKOUT_TYPES, type WorkoutType } from '../workout-types';
import { overridesIn } from './measures';
import { MERGED_COLUMNS, type MergeRecord, type MergedWorkout, type Placements, mergeWorkouts, recordKey } from './merge';

/**
 * A subquery of workout records to put in a FROM or JOIN as `${r.sql} w`, with the values for its
 * placeholders in order. The relation sits before any WHERE of the outer query, so its params come
 * first: `.all(...r.params, from)`.
 */
export type Relation = { sql: string; params: string[] };

const marks = (values: readonly unknown[]) => values.map(() => '?').join(', ');

/** The (kind, workout type) pairs of the connected sources' workouts whose Settings entry is unticked. */
function excludedKinds(db: Database, connected: readonly SourceId[]): [string, string][] {
  const settings = readSettings(db);
  return db
    .query<{ kind: string; type: string }, string[]>(
      `SELECT DISTINCT kind, workout_type AS type FROM workout_summaries WHERE source IN (${marks(connected)})`,
    )
    .all(...connected)
    .filter((r) => !countsKind(settings, kindKey(r.kind, r.type)))
    .map((r) => [r.kind, r.type]);
}

/** The gone_at_source family whose rows hide a workout record. */
const GONE_WORKOUT: GoneKind = 'workout';

/**
 * Every workout record of the connected sources that its source still lists (none marked gone in
 * gone_at_source), as each source stored it (unmerged), each with `excluded` (1 when its Workout
 * types entry, `kindKey`, is unticked in Settings, else 0). The one place a gone record is left
 * out: merging, counting and every reader below build on it. What
 * merging reads, and what answers "what do the connected sources record" (`connectedWorkoutTypes`,
 * `workoutKinds`), which neither merging nor an unticked kind changes.
 */
export function connectedWorkouts(db: Database, connected: readonly SourceId[]): Relation {
  const excluded = excludedKinds(db, connected);
  const flag = excluded.length ? `(kind, workout_type) IN (VALUES ${excluded.map(() => '(?, ?)').join(', ')})` : '0';
  return {
    sql: `(SELECT *, ${flag} AS excluded FROM workout_summaries WHERE source IN (${marks(connected)})
      AND NOT EXISTS (SELECT 1 FROM gone_at_source g WHERE g.source = workout_summaries.source
                      AND g.kind = ? AND g.vendor_id = workout_summaries.vendor_id))`,
    params: [...excluded.flat(), ...connected, GONE_WORKOUT],
  };
}

/**
 * The workout types the connected sources have any record of, in WORKOUT_TYPES order. Read before
 * unticking, so unticking a kind never hides a tab.
 */
export function connectedWorkoutTypes(db: Database, connected: readonly SourceId[]): WorkoutType[] {
  const w = connectedWorkouts(db, connected);
  const found = new Set(
    db
      .query<{ type: string }, string[]>(`SELECT DISTINCT workout_type AS type FROM ${w.sql} w`)
      .all(...w.params)
      .map((r) => r.type),
  );
  return WORKOUT_TYPES.filter((t) => found.has(t));
}

/**
 * The person's manual merges and splits for the connected sources' records (the only reader of
 * workout_placements). A disconnected source's rows are left out, as its records are.
 */
function placementsIn(db: Database, connected: readonly SourceId[]): Placements {
  const rows = db
    .query<{ source: string; vendor_id: string; grp: string }, string[]>(
      `SELECT source, vendor_id, grp FROM workout_placements WHERE source IN (${marks(connected)})`,
    )
    .all(...connected);
  return new Map(rows.map((r) => [recordKey(r.source, r.vendor_id), r.grp]));
}

/**
 * Every table the merge reads: the records, which of them are gone at the source, their `excluded`
 * flag, the manual placements, and the settings for measure ranks, minimum length and workout-type
 * ticks. A new input of the merge must
 * be added here, or a write to it would leave the merged workouts stale. The connected sources are
 * not read from a table: they are the cache key.
 */
const MERGE_INPUTS = ['workout_summaries', 'gone_at_source', 'workout_placements', 'settings'] as const;

const watched = new WeakSet<Database>();

/**
 * A value that moves whenever any MERGE_INPUTS table is written: a counter bumped by this
 * connection's TEMP triggers (any insert, replace, update or delete, whichever code makes it, and
 * rolled back with the write), with `PRAGMA data_version`, which moves on a commit by another
 * connection to the same file.
 */
function inputsStamp(db: Database): string {
  if (!watched.has(db)) {
    db.run('CREATE TEMP TABLE IF NOT EXISTS merge_inputs_stamp (n INTEGER NOT NULL)');
    db.run('INSERT INTO temp.merge_inputs_stamp SELECT 0 WHERE NOT EXISTS (SELECT 1 FROM temp.merge_inputs_stamp)');
    for (const table of MERGE_INPUTS) {
      for (const op of ['INSERT', 'UPDATE', 'DELETE']) {
        db.run(
          `CREATE TEMP TRIGGER IF NOT EXISTS merge_input_${table}_${op} AFTER ${op} ON main.${table}
           BEGIN UPDATE merge_inputs_stamp SET n = n + 1; END`,
        );
      }
    }
    watched.add(db);
  }
  const { n } = db.query<{ n: number }, []>('SELECT n FROM temp.merge_inputs_stamp').get()!;
  const { data_version } = db.query<{ data_version: number }, []>('PRAGMA data_version').get()!;
  return `${n}:${data_version}`;
}

/** One merge of the inputs as they stood at `stamp`, and the TEMP table holding it. */
type Generation = { stamp: string; list: readonly MergedWorkout[]; table: string };

const generations = new WeakMap<Database, Map<string, Generation>>();

/** The current merge for this connection and connected set: reused while the inputs stamp holds, else merged afresh. */
function generation(db: Database, connected: readonly SourceId[]): Generation {
  const ids = [...connected].sort();
  const key = ids.join(',');
  // Read before building: the TEMP table written below is not an input, so it does not move the stamp.
  const stamp = inputsStamp(db);
  let byKey = generations.get(db);
  if (!byKey) generations.set(db, (byKey = new Map()));
  const current = byKey.get(key);
  if (current?.stamp === stamp) return current;

  const all = connectedWorkouts(db, connected);
  const records = db.query<MergeRecord, string[]>(`SELECT * FROM ${all.sql} w`).all(...all.params);
  const list = mergeWorkouts(records, overridesIn(db), placementsIn(db, connected), readSettings(db).minWorkoutMinutes * 60);

  // Named from SOURCES ids only, so a safe identifier. No declared column types, so each value keeps
  // the storage class it is bound with (integers stay INTEGER, as integer division expects).
  const table = `merged_workouts_${ids.join('_') || 'none'}`;
  const stored = db.query<{ name: string }, []>('PRAGMA table_info(workout_summaries)').all().map((c) => c.name);
  const columns = [...stored, 'excluded', ...MERGED_COLUMNS];
  const insert = `INSERT INTO temp."${table}" VALUES (${marks(columns)})`;
  db.transaction(() => {
    db.run(`DROP TABLE IF EXISTS temp."${table}"`);
    db.run(`CREATE TEMP TABLE "${table}" (${columns.map((c) => `"${c}"`).join(', ')})`);
    const row = db.query<unknown, SQLQueryBindings[]>(insert);
    for (const w of list) {
      row.run(...columns.map((c) => (c === 'members' ? JSON.stringify(w.members) : ((w[c] ?? null) as SQLQueryBindings))));
    }
  })();
  const made = { stamp, list, table };
  byKey.set(key, made);
  return made;
}

/**
 * The connected sources' real-world workouts, oldest first, excluded ones included (`excluded` is
 * the lead record's flag): what `mergeWorkouts` makes of the stored records, the person's manual
 * merges and splits and the current measure ranks. Merged once per change of its inputs (a
 * MERGE_INPUTS table or the connected set) and reused across requests until then, so neither a
 * ranking change nor a manual choice needs a sync, and no read merges twice. Each has
 * `workout_summaries`' columns and `excluded`, holding the lead's values and each measure resolved
 * from the members, plus `id`, `members` (each record with its own figures) and `<column>_source`
 * for each resolved column (`MERGED_COLUMNS`). Shared between callers, so read only. For Workout
 * History and a workout's sheet; every total reads it through `countedWorkouts`.
 */
export function mergedWorkoutList(db: Database, connected: readonly SourceId[]): readonly MergedWorkout[] {
  return generation(db, connected).list;
}

/**
 * `mergedWorkoutList` as a relation, `members` as JSON: a per-connection TEMP table built once per
 * change of the merge's inputs. Nothing of it is stored in the database file.
 */
export function mergedWorkouts(db: Database, connected: readonly SourceId[]): Relation {
  return { sql: `(SELECT * FROM temp."${generation(db, connected).table}")`, params: [] };
}

/**
 * The workouts every figure the app computes counts: the merged workouts less those whose kind is
 * unticked. The only place that decides which workouts count; a session two sources recorded counts
 * once. Nothing is deleted, so ticking a kind again brings its workouts straight back, and every
 * source's own record stays as received.
 */
export function countedWorkouts(db: Database, connected: readonly SourceId[]): Relation {
  const merged = mergedWorkouts(db, connected);
  return { sql: `(SELECT * FROM ${merged.sql} WHERE NOT excluded)`, params: merged.params };
}

/** One entry of Settings' Workout types list. */
export type WorkoutKind = { key: string; label: string };

/**
 * Every Workout types entry across the connected sources, one per `kindKey` (so 'Walking' and
 * 'walking' are one, and every warm-up or cool-down is the one 'Warm-up & cool-down' entry), a
 * kind labelled by the `kindLabel` of its alphabetically first spelling, sorted by label.
 */
export function workoutKinds(db: Database, connected: readonly SourceId[]): WorkoutKind[] {
  const w = connectedWorkouts(db, connected);
  const byKey = new Map<string, string>();
  for (const { kind, type } of db
    .query<{ kind: string; type: string }, string[]>(
      `SELECT DISTINCT kind, workout_type AS type FROM ${w.sql} ORDER BY kind`,
    )
    .all(...w.params)) {
    const key = kindKey(kind, type);
    if (!byKey.has(key)) byKey.set(key, type === 'warmup' ? TYPE_LABELS.warmup : kindLabel(kind));
  }
  return [...byKey].map(([key, label]) => ({ key, label })).sort((a, b) => a.label.localeCompare(b.label));
}
