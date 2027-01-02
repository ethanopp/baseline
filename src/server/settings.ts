import type { Database } from 'bun:sqlite';
import { ALL_MUSCLES, type MuscleId, type MuscleNames } from './muscles';
import { UNTICKED_BY_DEFAULT } from './workout-types';

// A type-only import of bun:sqlite, so the web can import UNITS and the types from here (muscles.ts
// is plain data too).

/** The weight units the person can choose between. */
export const UNITS = ['lb', 'kg'] as const;
export type Units = (typeof UNITS)[number];

/** The max heart rates the person can enter, in bpm. */
export const MAX_HR_BPM = { min: 100, max: 230 } as const;

/** The minimum workout lengths the person can enter, in whole minutes; 0 keeps every workout. */
export const MIN_WORKOUT_MINUTES = { min: 0, max: 60 } as const;

/** The person's max heart rate, or the birthday (`YYYY-MM-DD`) it is worked out from. */
export type MaxHeartRate = { kind: 'max'; bpm: number } | { kind: 'birthday'; date: string };

/**
 * Everything the person chooses in the app. `measureSources` maps a measure id to source ids,
 * best first; analytics/measures.ts decides which ids count. `maxHeartRate` sets the heart-rate
 * zones the soreness map estimates effort from (analytics/muscles.ts); null when not set.
 * `excludedKinds` holds the keys (`nameKey` in muscles.ts) of the workout kinds the person has
 * unticked; analytics/workout-records.ts leaves them out of every computed figure. A deny-list,
 * so a kind seen for the first time counts, except the entries `UNTICKED_BY_DEFAULT` names
 * (workout-types.ts), which count only once listed in `countedKinds`; `countsKind` reads the two.
 * `minWorkoutMinutes`: a workout record that ran less than this is ignored everywhere (merge.ts);
 * 0 turns that off. `muscleNames` holds the person's choice of muscle (or
 * `'ignore'`) for a source's muscle name, keyed by `nameKey`, only where it differs from the
 * shipped mapping; muscles.ts reads names through it.
 */
export type Settings = {
  units: Units;
  measureSources: Record<string, string[]>;
  maxHeartRate: MaxHeartRate | null;
  excludedKinds: string[];
  countedKinds: string[];
  minWorkoutMinutes: number;
  muscleNames: MuscleNames;
};

export const DEFAULT_SETTINGS: Settings = {
  units: 'lb',
  measureSources: {},
  maxHeartRate: null,
  excludedKinds: [],
  countedKinds: [],
  minWorkoutMinutes: 3,
  muscleNames: {},
};

/**
 * Whether a Workout types entry (its key from `kindKey` in workout-types.ts) is ticked: not
 * unticked by the person, and, for an entry unticked by default, ticked by them. The one owner of
 * that rule.
 */
export function countsKind(settings: Pick<Settings, 'excludedKinds' | 'countedKinds'>, key: string): boolean {
  if (settings.excludedKinds.includes(key)) return false;
  return !UNTICKED_BY_DEFAULT.includes(key) || settings.countedKinds.includes(key);
}

/** The settings change that ticks (`counts`) or unticks one Workout types entry. */
export function kindChoicePatch(
  settings: Pick<Settings, 'excludedKinds' | 'countedKinds'>,
  key: string,
  counts: boolean,
): Partial<Settings> {
  const field = UNTICKED_BY_DEFAULT.includes(key) ? 'countedKinds' : 'excludedKinds';
  const others = settings[field].filter((k) => k !== key);
  return { [field]: counts === (field === 'countedKinds') ? [...others, key] : others };
}

const pad = (n: number) => String(n).padStart(2, '0');

/** The earliest birthday the person can enter. */
export const BIRTHDAY_FROM = '1900-01-01';

/** A real calendar date from `BIRTHDAY_FROM` to today (the machine's own date). */
function isBirthday(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y = 0, m = 0, d = 0] = value.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  if (date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d) return false;
  const now = new Date();
  return value >= BIRTHDAY_FROM && value <= `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function isMaxHeartRate(value: unknown): value is MaxHeartRate | null {
  if (value === null) return true;
  if (typeof value !== 'object' || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  const keys = Object.keys(v).sort().join(',');
  if (v.kind === 'max') {
    return keys === 'bpm,kind' && Number.isInteger(v.bpm) && (v.bpm as number) >= MAX_HR_BPM.min && (v.bpm as number) <= MAX_HR_BPM.max;
  }
  return v.kind === 'birthday' && keys === 'date,kind' && isBirthday(v.date);
}

/** Distinct kind keys, the shape nameKey gives: lowercase letters and digits only. */
function isKindKeys(value: unknown): value is string[] {
  return (
    Array.isArray(value) && new Set(value).size === value.length && value.every((k) => typeof k === 'string' && /^[a-z0-9]*$/.test(k))
  );
}

/** How each setting's value is checked, whether it comes from a request or from the table. */
const CHECKS: { [K in keyof Settings]: (value: unknown) => value is Settings[K] } = {
  units: (value): value is Units => UNITS.includes(value as Units),
  // Shape only, so this file stays importable by the web without server code.
  measureSources: (value): value is Record<string, string[]> =>
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every((v) => Array.isArray(v) && v.every((s) => typeof s === 'string')),
  maxHeartRate: isMaxHeartRate,
  excludedKinds: isKindKeys,
  countedKinds: isKindKeys,
  minWorkoutMinutes: (value): value is number =>
    Number.isInteger(value) && (value as number) >= MIN_WORKOUT_MINUTES.min && (value as number) <= MIN_WORKOUT_MINUTES.max,
  // Name keys (nameKey's shape) to one of the muscles or 'ignore'.
  muscleNames: (value): value is MuscleNames =>
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.entries(value).every(
      ([k, v]) => /^[a-z0-9]+$/.test(k) && (v === 'ignore' || ALL_MUSCLES.includes(v as MuscleId)),
    ),
};

/** Whether `value` is one the setting `key` can hold: the same check a request to save it passes. */
export function isSettingValue<K extends keyof Settings>(key: K, value: unknown): value is Settings[K] {
  const check: (value: unknown) => value is Settings[K] = CHECKS[key];
  return check(value);
}

function isKey(key: string): key is keyof Settings {
  return Object.hasOwn(CHECKS, key);
}

/** Set one setting when the value passes its check; false when it does not. */
function setChecked<K extends keyof Settings>(target: Partial<Settings>, key: K, value: unknown): boolean {
  if (!isSettingValue(key, value)) return false;
  target[key] = value;
  return true;
}

/** The saved settings over the defaults. Unknown keys and values that fail their check are ignored. */
export function readSettings(db: Database): Settings {
  const settings: Settings = { ...DEFAULT_SETTINGS };
  const rows = db.query<{ key: string; value: string }, []>('SELECT key, value FROM settings').all();
  for (const { key, value } of rows) {
    if (!isKey(key)) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(value);
    } catch {
      continue;
    }
    setChecked(settings, key, parsed);
  }
  return settings;
}

export type SettingsPatch = { ok: true; patch: Partial<Settings> } | { ok: false; error: string };

/** A request body that changes one or more known settings to valid values. */
export function parseSettingsPatch(body: unknown): SettingsPatch {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return { ok: false, error: 'Settings must be a JSON object' };
  }
  const entries = Object.entries(body);
  if (entries.length === 0) return { ok: false, error: 'No settings to change' };
  const patch: Partial<Settings> = {};
  for (const [key, value] of entries) {
    if (!isKey(key)) return { ok: false, error: `Unknown setting: ${key}` };
    if (!setChecked(patch, key, value)) return { ok: false, error: `Invalid value for ${key}: ${JSON.stringify(value)}` };
  }
  return { ok: true, patch };
}

/** Save the changed settings in one transaction and answer with all settings as now stored. */
export function writeSettings(db: Database, patch: Partial<Settings>): Settings {
  const upsert = db.query(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
  );
  db.transaction(() => {
    for (const [key, value] of Object.entries(patch)) upsert.run(key, JSON.stringify(value));
  })();
  return readSettings(db);
}
