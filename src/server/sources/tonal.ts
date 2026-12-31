/**
 * Tonal: UNOFFICIAL. Tonal has no public API; this adapter signs in and reads data the way
 * Tonal's own app does, and may stop working whenever Tonal changes it. It is isolated here,
 * and a failure shows only on Tonal's status line.
 *
 * The sign-in (Auth0 password grant with Tonal's public client id), the bearer (the id token),
 * the endpoints and their paging are adapted from toneget, https://github.com/curlrequests/toneget
 * (MIT License, "Copyright (c) 2025"; the license text is in that repository).
 *
 * The password is used for one sign-in and never kept: only the refresh token is stored.
 * Messages carry HTTP statuses, Auth0 error codes and endpoint templates only, never the
 * password, a token, a response body or a caught error's text.
 */
import type { Database } from 'bun:sqlite';
import {
  type MuscleReadiness,
  type MuscleScore,
  type Region,
  localDate,
  replaceMuscleReadiness,
  replaceMuscleScores,
  replaceStrengthSets,
  replaceWorkoutSets,
  upsertDailyScores,
  upsertMovement,
  upsertRaw,
  upsertWorkoutSummary,
} from '../db';
import { nameKey } from '../muscles';
import { workoutType } from '../workout-types';
import type { Credentials, SourceAdapter, SourceContext, SyncOutcome } from './index';
import { type TokenSet, TokenKeeper, saveConnection } from './tokens';
import { walkList } from './walk';

// ---- Constants (unofficial; from toneget's sync_workouts.py) ----------------------
export const AUTH_URL = 'https://tonal.auth0.com/oauth/token';
/** Tonal's public Auth0 client id, the one its mobile app uses. */
export const CLIENT_ID = 'ERCyexW-xoVG_Yy3RDe-eV4xsOnRHP6L';
const SCOPE = 'openid profile email offline_access';
export const API_BASE = 'https://api.tonal.com';
/** Endpoint templates; `{userId}` and `{workoutId}` are filled in per call. */
export const PATHS = {
  userinfo: '/v6/users/userinfo',
  profile: '/v6/users/{userId}/profile',
  /** Paged with `pg-offset`/`pg-limit` request headers; `pg-total` comes back in the response. */
  activities: '/v6/users/{userId}/workout-activities',
  workout: '/v6/workouts/{workoutId}',
  /** Not in toneget: a guess, so a refusal here is tolerated. */
  movements: '/v6/movements',
  scoreHistory: '/v6/users/{userId}/strength-scores/history',
  scoreCurrent: '/v6/users/{userId}/strength-scores/current',
  /**
   * Not in toneget: ts-tonal-client's `getMuscleReadiness` (src/services/user-service.ts, base
   * `https://api.tonal.com/v6`); unconfirmed on a real account, so a refusal is tolerated.
   */
  readiness: '/v6/users/{userId}/muscle-readiness/current',
} as const;
export const PAGE_SIZE = 100;
/** Strength-score history entries asked for at once (toneget's value). */
const HISTORY_LIMIT = 5000;
/** Every Tonal workout's kind; workout-types.ts maps it to strength. */
const KIND = 'Strength training';
/**
 * Tonal's catalogue workout types and the category shown for each; any other type is the
 * person's own workout (toneget's rule). The raw code stays in raw_records.
 */
const CATALOGUE_TYPES: Readonly<Record<string, string>> = {
  PROGRAM: 'Program',
  ON_DEMAND: 'On demand',
  QUICK_FIT: 'Quick fit',
  LIVE: 'Live',
  MOVEMENT: 'Movement',
  ASSESSMENT: 'Assessment',
};
/** Shown when Tonal refuses a password sign-in; built from the status, never from Tonal's text. */
const WRONG_SIGN_IN = "Tonal didn't accept that email and password; check them and try again";
/** Tonal reports weight, volume and estimated one-rep max in pounds. */
const LB_PER_KG = 2.20462262;
const SOURCE = 'tonal';
/** Tonal's body region names (compared lower-cased) and the region each is stored as. */
const REGION_NAMES: Readonly<Record<string, Region>> = { upper: 'upper', lower: 'lower', core: 'core' };
const LABEL = 'Tonal';
/** The movement Tonal lists pauses under, as `nameKey` reads it: its sets are no training, so their time is not stored. */
const REST = 'rest';
export const NOTICE =
  "Tonal has no public API. Baseline signs in the way Tonal's app does; this is unofficial and may stop working. " +
  'Your password is used once to sign in and is never saved.';
// ---------------------------------------------------------------------------------

type Item = Record<string, unknown>;

export const tonalAdapter = {
  id: SOURCE,
  requiredEnv: [],

  connect: {
    kind: 'credentials',
    notice: NOTICE,

    async connectWithCredentials(ctx: SourceContext, creds: Credentials) {
      const res = await tokenRequest(ctx, {
        grant_type: 'password',
        username: creds.username,
        password: creds.password,
        scope: SCOPE,
      });
      if (!res.ok) {
        const code = await errorCode(res, 'sign-in failed');
        if (code === 'invalid_grant' || res.status === 401 || res.status === 403) throw new Error(WRONG_SIGN_IN);
        throw new Error(`Tonal: ${code} (HTTP ${res.status})`);
      }
      const body = (await res.json()) as Item;
      if (typeof body.refresh_token !== 'string') throw new Error('Tonal did not allow staying signed in');
      const tokens = tokenSet(body, body.refresh_token);
      const info = await send(ctx, `${API_BASE}${PATHS.userinfo}`, {
        headers: { Authorization: `Bearer ${tokens.accessToken}` },
      });
      if (!info.ok) throw new TonalHttpError(info.status, PATHS.userinfo);
      const user = (await info.json()) as Item;
      saveConnection(ctx.db, SOURCE, { ...tokens, vendorUserId: String(user.id) }, ctx.now());
    },
  },

  async sync(ctx: SourceContext): Promise<SyncOutcome> {
    try {
      return await new Run(ctx).streams();
    } finally {
      // From local raw records only, so a run stopped part way still shows what it got.
      normalize(ctx.db);
    }
  },

  normalize,
} satisfies SourceAdapter;

/** A vendor call; a network failure becomes a fixed message, since its text may echo the request. */
async function send(ctx: SourceContext, url: string, init: RequestInit): Promise<Response> {
  try {
    return await ctx.fetch(url, init);
  } catch {
    throw new Error('Tonal could not be reached');
  }
}

function tokenRequest(ctx: SourceContext, body: Record<string, string>): Promise<Response> {
  return send(ctx, AUTH_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_id: CLIENT_ID, ...body }),
  });
}

/** Auth0's error code only; its `error_description` is free text and is never used. */
async function errorCode(res: Response, fallback: string): Promise<string> {
  const body = (await res.json().catch(() => ({}))) as { error?: unknown };
  return typeof body.error === 'string' ? body.error : fallback;
}

/** API calls carry the id token, as in toneget. */
function tokenSet(body: Item, refreshToken: string): TokenSet {
  return { accessToken: String(body.id_token), refreshToken, expiresInS: Number(body.expires_in) };
}

/** Saved cursors and stored records keep the progress, so the next run carries on from here. */
function rateLimited(): Error {
  return new Error('Tonal rate limit reached; the sync resumes where it stopped next time');
}

class TonalHttpError extends Error {
  constructor(
    readonly status: number,
    template: string,
  ) {
    super(`Tonal: HTTP ${status} (${template})`);
  }
}

const fill = (template: string, vars: Record<string, string>) =>
  template.replace(/\{(\w+)\}/g, (_, name: string) => encodeURIComponent(vars[name] ?? ''));

/** One sync run: the token and the streams. */
class Run {
  private readonly tokens: TokenKeeper;
  /** The token was refreshed in this run, so a 401 now is a refusal, not expiry. */
  private refreshed = false;

  constructor(private readonly ctx: SourceContext) {
    this.tokens = new TokenKeeper(ctx, SOURCE, LABEL, async (refreshToken) => {
      const res = await tokenRequest(ctx, { grant_type: 'refresh_token', refresh_token: refreshToken });
      if (res.status === 429) throw rateLimited();
      if (res.status === 400 || res.status === 401 || res.status === 403) {
        throw new Error('Tonal no longer accepts the saved sign-in; reconnect Tonal in Settings');
      }
      if (!res.ok) throw new TonalHttpError(res.status, 'oauth/token');
      const body = (await res.json()) as Item;
      // Auth0 may not rotate the refresh token; then the saved one stays in use.
      return tokenSet(body, typeof body.refresh_token === 'string' ? body.refresh_token : refreshToken);
    });
  }

  private get db(): Database {
    return this.ctx.db;
  }

  async streams(): Promise<SyncOutcome> {
    const user = await this.json(PATHS.userinfo, {});
    const userId = String((user as Item).id);
    this.store('user', [user], () => userId);
    const vars = { userId };
    this.store('profile', [await this.json(PATHS.profile, vars)], () => userId);
    await this.activities(vars);
    await this.workoutDetails();
    const notOffered: string[] = [];
    try {
      this.store('movement', await this.json(PATHS.movements, {}), (m) => String(m.id));
    } catch (err) {
      if (!(err instanceof TonalHttpError && (err.status === 403 || err.status === 404))) throw err;
      notOffered.push('movements');
    }
    const history = await this.json(PATHS.scoreHistory, vars, {
      limit: String(HISTORY_LIMIT),
      endDate: localDate(this.ctx.now()),
    });
    this.store('strength_score_history', history, (e) => String(e.id ?? historyEntry(e).at));
    this.store('strength_score_current', [await this.json(PATHS.scoreCurrent, vars)], () => userId);
    // Last, so its failure skips nothing; any failure here leaves the rest of the run successful.
    let error: string | null = null;
    try {
      this.store('muscle_readiness', [await this.json(PATHS.readiness, vars)], () => userId);
    } catch (err) {
      if (err instanceof TonalHttpError && (err.status === 403 || err.status === 404)) notOffered.push('muscle readiness');
      // Every error reaching here is built from statuses and templates only (see the header).
      else error = `muscle readiness: ${err instanceof Error ? err.message : String(err)}`;
    }
    return { message: notOffered.length ? `not offered: ${notOffered.join(', ')}` : null, error };
  }

  /** One data call; the first 401 of a run refreshes the token and retries the call. */
  private async call(
    template: string,
    vars: Record<string, string>,
    query: Record<string, string> = {},
    headers: Record<string, string> = {},
  ): Promise<Response> {
    const q = new URLSearchParams(query).toString();
    const url = `${API_BASE}${fill(template, vars)}${q ? `?${q}` : ''}`;
    const get = async (token: string) => send(this.ctx, url, { headers: { ...headers, Authorization: `Bearer ${token}` } });
    let res = await get(await this.tokens.get());
    if (res.status === 401 && !this.refreshed) {
      this.refreshed = true;
      res = await get(await this.tokens.get(true));
    }
    if (res.status === 429) throw rateLimited();
    if (!res.ok) throw new TonalHttpError(res.status, template);
    return res;
  }

  private async json(template: string, vars: Record<string, string>, query: Record<string, string> = {}) {
    return (await (await this.call(template, vars, query)).json()) as unknown;
  }

  private store(kind: string, docs: unknown, idOf: (doc: Item) => string): void {
    const fetchedAt = this.ctx.now();
    for (const doc of Array.isArray(docs) ? (docs as Item[]) : []) {
      upsertRaw(this.db, { source: SOURCE, kind, vendorId: idOf(doc), payload: doc, fetchedAt });
    }
  }

  /** Every workout, through the shared walk; Tonal lists them oldest first (docs/tonal-field-note.md) and pages with request headers. */
  private async activities(vars: Record<string, string>): Promise<void> {
    await walkList(this.db, {
      source: SOURCE,
      stream: 'workout_activity',
      gone: 'workout',
      order: 'oldest-first',
      fetchPage: async (offset) => {
        const res = await this.call(PATHS.activities, vars, {}, { 'pg-offset': String(offset), 'pg-limit': String(PAGE_SIZE) });
        const items = (await res.json()) as unknown;
        return { items: Array.isArray(items) ? (items as Item[]) : [], total: Number(res.headers.get('pg-total') ?? 0) };
      },
      store: (page) => this.store('workout_activity', page, (a) => String(a.id)),
    }, this.ctx.now());
  }

  /** Each workout's details, fetched once: the stored records say which are still missing. */
  private async workoutDetails(): Promise<void> {
    const missing = this.db
      .query<{ id: string }, []>(
        `SELECT DISTINCT json_extract(a.payload, '$.workoutId') AS id FROM raw_records a
         WHERE a.source = 'tonal' AND a.kind = 'workout_activity' AND json_extract(a.payload, '$.workoutId') IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM raw_records w WHERE w.source = 'tonal' AND w.kind = 'workout'
                           AND w.vendor_id = json_extract(a.payload, '$.workoutId'))`,
      )
      .all();
    for (const { id } of missing) {
      try {
        this.store('workout', [await this.json(PATHS.workout, { workoutId: id })], () => id);
      } catch (err) {
        // A workout Tonal no longer serves (a deleted custom one, say) leaves the activity unnamed.
        if (!(err instanceof TonalHttpError && (err.status === 403 || err.status === 404))) throw err;
      }
    }
  }
}

// ---- Readers: every Tonal field name Baseline uses (see docs/tonal-field-note.md) ----
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/** Pounds as kg; Tonal's 0 (or less) means no value, as no set lifts nothing. */
const kg = (lb: number | null): number | null => (lb === null || lb <= 0 ? null : lb / LB_PER_KG);

/** Tonal's 0 means not measured. */
const measured = (v: number | null): number | null => (v === null || v <= 0 ? null : v);

/**
 * The field each per-set measure is read from, or the fields in order of preference. Every name
 * must be on the list of keys real sets carry (`tonal.set-keys.ts`; a test checks it). Units marked
 * unconfirmed are still unknown, so the sheet shows no unit. Sets also carry `baseWeight`,
 * `minWeight`, `maxWeight` and `totalVolume` (meaning unconfirmed), `weightControlMode` (a numeric
 * code of unknown meaning) and `inconsistencyScore` (-1 when not measured, higher is worse); none
 * is read. Tonal has no per-set effort percent.
 */
export const SET_FIELDS = {
  movementId: 'movementId',
  /** Pounds, Tonal's average per cable; 0 or less is no value. */
  weight: 'avgWeight',
  /**
   * Pounds; Tonal's own set volume, the on-machine figure, else `volume` (ts-tonal-client's
   * fallback). Never weight × reps: weight is per cable.
   */
  volume: ['totalOnMachineVolume', 'volume'],
  reps: 'repCount',
  /** Assumed pounds, like `avgWeight` (unconfirmed). */
  oneRepMax: 'oneRepMax',
  /** Absent on some sets. */
  targetReps: 'prescribedReps',
  /** true / false; 1 / 0 are also accepted, since older notes recorded it as an SQLite query printed it. */
  warmUp: 'warmUp',
  /** A decimal, or null. */
  repsInReserve: 'repsInReserve',
  /** 0 means not measured; unit unconfirmed. */
  rangeOfMotion: 'rom',
  /** The peak; 0 means not measured; unit unconfirmed. */
  peakPower: 'maxConPower',
  /** 0 means not measured; unit unconfirmed. */
  work: 'totalConcentricWork',
  /** Seconds the set took; absent on skipped sets. */
  duration: 'duration',
} as const satisfies Record<string, string | readonly string[]>;

/** One Tonal set, every measure converted (weights in kg); a measure Tonal did not send is null, never 0. */
export type TonalSet = ReturnType<typeof set>;

/** One set. Per-set `beginTime` is fake-only, so a set takes its workout's start. */
function set(s: Item) {
  // The first listed field that holds a number wins (else the first field's value, read as absent).
  const f = (key: keyof typeof SET_FIELDS) => {
    const names: readonly string[] = ([] as string[]).concat(SET_FIELDS[key]);
    return s[names.find((n) => num(s[n]) !== null) ?? names[0]!];
  };
  const w = f('warmUp');
  return {
    movementId: str(f('movementId')),
    weightKg: kg(num(f('weight'))),
    volumeKg: kg(num(f('volume'))),
    reps: num(f('reps')),
    oneRepMaxKg: kg(num(f('oneRepMax'))),
    targetReps: num(f('targetReps')),
    warmUp: w === true || w === 1 ? true : w === false || w === 0 ? false : null,
    repsInReserve: num(f('repsInReserve')),
    rangeOfMotion: measured(num(f('rangeOfMotion'))),
    peakPower: measured(num(f('peakPower'))),
    work: measured(num(f('work'))),
    durationS: measured(num(f('duration'))),
  };
}

/**
 * One stored `workout_activity` payload, read: the one reader of Tonal's workout and set fields,
 * used by the normalizer and by every view that needs more than the common tables hold
 * (`analytics/tonal-activities.ts`). `start` is NaN when Tonal gave no usable start.
 */
export function readTonalActivity(a: Item) {
  const start = Date.parse(String(a.beginTime));
  const duration = num(a.totalDuration) ?? num(a.duration);
  const ended = Date.parse(String(a.endTime));
  const end = Number.isNaN(ended) ? start + (duration ?? 0) * 1000 : ended;
  const sets = (Array.isArray(a.workoutSetActivity) ? (a.workoutSetActivity as Item[]) : []).map(set);
  const type = str(a.workoutType);
  const volumeLb = num(a.totalVolume);
  return {
    id: String(a.id),
    workoutId: str(a.workoutId),
    start,
    end,
    durationS: end > start ? (end - start) / 1000 : null,
    volumeKg: volumeLb === null ? null : volumeLb / LB_PER_KG,
    sets,
    movements: new Set(sets.map((s) => s.movementId).filter((m) => m !== null)).size,
    type,
    custom: type === null ? null : !(type in CATALOGUE_TYPES),
    category: type === null ? null : (CATALOGUE_TYPES[type] ?? null),
  };
}

/**
 * A movement record; its id is the raw record's key. Equipment follows ts-tonal-client's movement type:
 * on the machine (`onMachine`), the attachment `onMachineInfo.accessory`, else 'Machine'; then any
 * `offMachineAccessory` (a bench, say), joined with ', '. Off the machine with no accessory, none.
 */
function movement(m: Item) {
  const info = m.onMachineInfo && typeof m.onMachineInfo === 'object' ? (m.onMachineInfo as Item) : {};
  const onMachine = m.onMachine === true ? (str(info.accessory) ?? 'Machine') : null;
  const equipment = [...new Set([onMachine, str(m.offMachineAccessory)].filter((e) => e !== null))];
  return {
    name: str(m.name),
    muscleGroups: Array.isArray(m.muscleGroups) ? m.muscleGroups.filter((g): g is string => typeof g === 'string' && g !== '') : [],
    equipment: equipment.length ? equipment.join(', ') : null,
  };
}

function workout(w: Item | undefined) {
  return { title: w ? (str(w.title) ?? str(w.name)) : null };
}

function historyEntry(e: Item) {
  return {
    at: str(e.activityTime) ?? str(e.createdAt),
    overall: num(e.overall),
    upper: num(e.upper),
    lower: num(e.lower),
    core: num(e.core),
  };
}

/** Each muscle's current score, from the regions upper, lower and core; any other region is skipped. */
function currentScores(doc: unknown): MuscleScore[] {
  const regions = Array.isArray(doc) ? (doc as Item[]) : [];
  return regions.flatMap((r) => {
    const region = REGION_NAMES[(str(r.strengthBodyRegion) ?? '').toLowerCase()];
    const muscles = Array.isArray(r.familyActivity) ? (r.familyActivity as Item[]) : [];
    if (!region) return [];
    return muscles.flatMap((f) => {
      const muscle = str(f.strengthFamily);
      const score = num(f.score);
      return muscle === null || score === null ? [] : [{ muscle, region, score, updatedAt: str(f.updatedAt) }];
    });
  });
}

/**
 * Each muscle's readiness as Tonal named it: the response is one object of muscle name to a score
 * from 0 to 100 (ts-tonal-client's `TonalMuscleReadiness`); an entry without a number is skipped.
 */
function readinessScores(doc: unknown): MuscleReadiness[] {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return [];
  return Object.entries(doc as Item).flatMap(([muscle, v]) => {
    const score = num(v);
    return muscle === '' || score === null ? [] : [{ muscle, score }];
  });
}
// ---------------------------------------------------------------------------------

/**
 * Rebuild Tonal's workout summaries, sets, movements, daily strength scores, muscle scores and
 * muscle readiness from its raw records; idempotent.
 */
function normalize(db: Database): void {
  const raw = (kind: string) =>
    db
      .query<{ vendor_id: string; payload: string; fetched_at: string }, [string, string]>(
        'SELECT vendor_id, payload, fetched_at FROM raw_records WHERE source = ? AND kind = ?',
      )
      .all(SOURCE, kind);
  const workouts = new Map(raw('workout').map((r) => [r.vendor_id, JSON.parse(r.payload) as Item]));
  const movements = new Map(raw('movement').map((r) => [r.vendor_id, movement(JSON.parse(r.payload) as Item)]));
  // Each movement's muscle names as Tonal reported them, one per spelling-blind name (the first
  // spelling kept); a movement Tonal did not serve (or no movements at all) gives its sets none.
  const muscles = new Map<string, string[]>(
    [...movements].map(([id, m]) => {
      const names = new Map<string, string>();
      for (const g of m.muscleGroups) if (!names.has(nameKey(g))) names.set(nameKey(g), g);
      return [id, [...names.values()]];
    }),
  );
  const isRest = (movementId: string) => nameKey(movements.get(movementId)?.name ?? '') === REST;
  db.transaction(() => {
    for (const r of raw('workout_activity')) {
      const a = readTonalActivity(JSON.parse(r.payload) as Item);
      if (Number.isNaN(a.start)) continue;
      const startedAt = new Date(a.start).toISOString();
      // Every set counts, warm-ups too; only Effort by movement leaves warm-ups out.
      replaceStrengthSets(
        db,
        SOURCE,
        a.id,
        a.sets.flatMap((s) =>
          s.movementId === null
            ? []
            : [
                {
                  movementId: s.movementId,
                  startedAt,
                  weightKg: s.weightKg,
                  volumeKg: s.volumeKg,
                  reps: s.reps,
                  oneRepMaxKg: s.oneRepMaxKg,
                  durationS: isRest(s.movementId) ? null : s.durationS,
                },
              ],
        ),
      );
      const name = workout(a.workoutId ? workouts.get(a.workoutId) : undefined).title;
      upsertWorkoutSummary(db, {
        source: SOURCE,
        vendorId: a.id,
        startedAt,
        endedAt: new Date(a.end).toISOString(),
        kind: KIND,
        workoutType: workoutType(KIND, name),
        name,
        durationS: a.durationS,
        // Tonal's calorie and heart-rate fields are unconfirmed (field note); it reports no distance, output or effort.
        calories: null,
        distanceM: null,
        avgHr: null,
        maxHr: null,
        output: null,
        effort: null,
        custom: a.custom,
        program: a.category,
        exerciseCount: a.movements || null,
        volumeKg: a.volumeKg,
        hrSeries: null,
        intensity: null,
      });
      replaceWorkoutSets(
        db,
        SOURCE,
        a.id,
        a.sets.map((s) => ({ movementId: s.movementId, muscles: (s.movementId && muscles.get(s.movementId)) || [] })),
      );
    }
    for (const [vendorId, m] of movements) upsertMovement(db, { source: SOURCE, vendorId, ...m });
    // Oldest first, so a day's last entry is the one kept, for the overall score and every region.
    const entries = raw('strength_score_history')
      .map((r) => historyEntry(JSON.parse(r.payload) as Item))
      .filter((e): e is ReturnType<typeof historyEntry> & { at: string; overall: number } => e.at !== null && e.overall !== null)
      .sort((x, y) => Date.parse(x.at) - Date.parse(y.at));
    for (const e of entries) {
      upsertDailyScores(db, {
        source: SOURCE,
        day: localDate(new Date(e.at)),
        strength: e.overall,
        strengthUpper: e.upper,
        strengthLower: e.lower,
        strengthCore: e.core,
      });
    }
    // No current record yet leaves the muscles as they were.
    const current = raw('strength_score_current')[0];
    if (current) replaceMuscleScores(db, SOURCE, currentScores(JSON.parse(current.payload)));
    // Read when it was fetched; no record yet leaves the readiness as it was.
    const readiness = raw('muscle_readiness')[0];
    if (readiness) replaceMuscleReadiness(db, SOURCE, readinessScores(JSON.parse(readiness.payload)), readiness.fetched_at);
  })();
}
