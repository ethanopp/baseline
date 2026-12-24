import type { Database } from 'bun:sqlite';

// A type-only import of bun:sqlite, so the web can import UNITS and the types from here.

/** The weight units the person can choose between. */
export const UNITS = ['lb', 'kg'] as const;
export type Units = (typeof UNITS)[number];

/**
 * Everything the person chooses in the app. `measureSources` maps a measure id to source ids,
 * best first; analytics/measures.ts decides which ids count.
 */
export type Settings = { units: Units; measureSources: Record<string, string[]> };

export const DEFAULT_SETTINGS: Settings = { units: 'lb', measureSources: {} };

/** How each setting's value is checked, whether it comes from a request or from the table. */
const CHECKS: { [K in keyof Settings]: (value: unknown) => value is Settings[K] } = {
  units: (value): value is Units => UNITS.includes(value as Units),
  // Shape only, so this file stays importable by the web without server code.
  measureSources: (value): value is Record<string, string[]> =>
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every((v) => Array.isArray(v) && v.every((s) => typeof s === 'string')),
};

function isKey(key: string): key is keyof Settings {
  return Object.hasOwn(CHECKS, key);
}

/** Set one setting when the value passes its check; false when it does not. */
function setChecked<K extends keyof Settings>(target: Partial<Settings>, key: K, value: unknown): boolean {
  const check: (value: unknown) => value is Settings[K] = CHECKS[key];
  if (!check(value)) return false;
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
