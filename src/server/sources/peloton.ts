/**
 * Peloton: UNOFFICIAL. Peloton has no public API; this adapter signs in and reads data the way
 * Peloton's own web app does, and may stop working whenever Peloton changes it. It is isolated
 * here, labelled in the app through its notice, and a failure shows only on Peloton's status line.
 *
 * The requests and the shape of their answers are adapted from the community notes at
 * https://github.com/edwork/homeassistant-peloton-sensor/blob/master/docs/api.md (Apache License 2.0);
 * no code is copied from that repository. What real data holds is in docs/peloton-field-note.md.
 *
 * The password is used for one sign-in and never kept: only the refresh token is stored. A sign-in
 * is never retried, since Peloton limits sign-ins per IP. Messages carry HTTP statuses, OAuth error
 * codes and endpoint templates only, never the password, a token, a response body or a caught
 * error's text.
 */
import type { Database } from 'bun:sqlite';
import { upsertRaw, upsertWorkoutSummary } from '../db';
import type { ReportedMuscles } from '../muscles';
import { workoutType } from '../workout-types';
import type { Credentials, SourceAdapter, SourceContext, SyncOutcome } from './index';
import { SignInRefused, type TokenSet, TokenKeeper, saveConnection } from './tokens';
import { walkList } from './walk';

// ---- Constants (unofficial; from the community notes) ----------------------------
export const AUTH_URL = 'https://auth.onepeloton.com/oauth/token';
/** The client id of Peloton's own web and iOS apps. */
export const CLIENT_ID = 'mgsmWCD0A8Qn6uz6mmqI6qeBNHH9IPwS';
const SCOPE = 'openid offline_access';
export const API_BASE = 'https://api.onepeloton.com';
/** Endpoint templates; `{userId}`, `{workoutId}` and `{rideId}` are filled in per call. */
export const PATHS = {
  me: '/api/me',
  settings: '/api/user/{userId}/settings',
  overview: '/api/user/{userId}/overview',
  /** Paged with `page` and `limit`; the response carries `data` and `total`. */
  workouts: '/api/user/{userId}/workouts',
  workout: '/api/workout/{workoutId}',
  graph: '/api/workout/{workoutId}/performance_graph',
  /**
   * Peloton's class library, read only by scripts/peloton-scan.ts. A guess from the community notes:
   * paged with `page` and `limit`, the response carries `data` (classes), `total` and `page_count`.
   */
  library: '/api/v2/ride/archived',
  /**
   * One class's details, with the muscles it works (`ride.muscle_group_score`); read by the sync
   * for each class taken, and by scripts/peloton-scan.ts. Served (docs/peloton-strength-note.md).
   */
  rideDetails: '/api/ride/{rideId}/details',
} as const;
export const PAGE_SIZE = 100;
/** Seconds per performance-graph sample. */
const GRAPH_EVERY_N = 5;
/** Pause between API calls, to keep the unofficial API's load gentle. */
export const PAUSE_MS = 500;
/** The access token's claim that holds the Peloton user id. */
export const USER_ID_CLAIM = 'http://onepeloton.com/user_id';
/** Joins that put the class (ride) and its instructor on each workout. */
const JOINS = 'ride,ride.instructor';
/** The keys a per-workout record is stored under (SQL on a stored list workout `w`): the workout's id, or its class's. */
const WORKOUT_ID = 'w.vendor_id';
const RIDE_ID = "COALESCE(json_extract(w.payload, '$.ride.id'), json_extract(w.payload, '$.ride_id'))";
const SOURCE = 'peloton';
const LABEL = 'Peloton';
/** Shown when Peloton refuses a password sign-in; built from the status, never from Peloton's text. */
const WRONG_SIGN_IN = "Peloton didn't accept that email and password; check them and try again";
export const NOTICE =
  "Peloton has no public API. Baseline signs in the way Peloton's app does; this is unofficial and may stop working. " +
  'Your password is used once to sign in and is never saved.';
const KM_PER_UNIT: Readonly<Record<string, number>> = { mi: 1.609344, km: 1, m: 0.001 };
// ---------------------------------------------------------------------------------

type Item = Record<string, unknown>;

export const pelotonAdapter = {
  id: SOURCE,
  requiredEnv: [],

  connect: {
    kind: 'credentials',
    notice: NOTICE,

    /** Exactly one token request, whatever it answers. */
    async connectWithCredentials(ctx: SourceContext, creds: Credentials) {
      const res = await tokenRequest(ctx, {
        grant_type: 'password',
        scope: SCOPE,
        username: creds.username,
        password: creds.password,
      });
      if (!res.ok) {
        const code = await errorCode(res, 'sign-in failed');
        if (res.status === 429) throw new Error('Peloton is limiting sign-ins; wait a few minutes before trying again');
        if (code === 'mfa_required') throw new Error('Peloton accounts with multi-factor sign-in are not supported');
        if (code === 'invalid_grant' || code === 'access_denied' || res.status === 401 || res.status === 403) {
          throw new Error(WRONG_SIGN_IN);
        }
        throw new Error(`Peloton: ${code} (HTTP ${res.status})`);
      }
      const body = (await res.json()) as Item;
      if (typeof body.refresh_token !== 'string') throw new Error('Peloton did not allow staying signed in');
      const tokens = tokenSet(body, body.refresh_token);
      saveConnection(ctx.db, SOURCE, { ...tokens, vendorUserId: userIdOf(tokens.accessToken) }, ctx.now());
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
    throw new Error('Peloton could not be reached');
  }
}

function tokenRequest(ctx: SourceContext, body: Record<string, string>): Promise<Response> {
  return send(ctx, AUTH_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_id: CLIENT_ID, ...body }),
  });
}

/** The OAuth error code only; its `error_description` is free text and is never used. */
async function errorCode(res: Response, fallback: string): Promise<string> {
  const body = (await res.json().catch(() => ({}))) as { error?: unknown };
  return typeof body.error === 'string' ? body.error : fallback;
}

function tokenSet(body: Item, refreshToken: string): TokenSet {
  return { accessToken: String(body.access_token), refreshToken, expiresInS: Number(body.expires_in) };
}

/** The Peloton user id, from the access token's claims (its middle, base64url segment). */
function userIdOf(accessToken: string): string {
  let claims: Item = {};
  try {
    claims = JSON.parse(Buffer.from(accessToken.split('.')[1] ?? '', 'base64url').toString('utf8')) as Item;
  } catch {
    // Not a readable token: the fixed message below says so.
  }
  const id = claims[USER_ID_CLAIM];
  if (typeof id !== 'string' || !id) throw new Error("Peloton's sign-in did not say which account it is");
  return id;
}

/** Stored records keep the progress, so the next run carries on from here. */
function rateLimited(): Error {
  return new Error('Peloton rate limit reached; the sync resumes where it stopped next time');
}

class PelotonHttpError extends Error {
  constructor(
    readonly status: number,
    template: string,
  ) {
    super(`Peloton: HTTP ${status} (${template})`);
  }
}

/** A record Peloton does not serve (403 or 404), which a run may skip. */
const notServed = (err: unknown) => err instanceof PelotonHttpError && (err.status === 403 || err.status === 404);

const fill = (template: string, vars: Record<string, string>) =>
  template.replace(/\{(\w+)\}/g, (_, name: string) => encodeURIComponent(vars[name] ?? ''));

/**
 * How Baseline calls Peloton's API: the access token, the pause before every call after the first,
 * one token refresh on the first 401, and 429 and HTTP errors as fixed messages. The sync and
 * scripts/peloton-scan.ts both call through it, so neither is less gentle than the other.
 */
export class PelotonApi {
  private readonly tokens: TokenKeeper;
  /** The token was refreshed by this caller, so a 401 now is a refusal, not expiry. */
  private refreshed = false;
  /** The API has been called, so the next call waits first. */
  private called = false;

  constructor(private readonly ctx: SourceContext) {
    this.tokens = new TokenKeeper(ctx, SOURCE, LABEL, async (refreshToken) => {
      const res = await tokenRequest(ctx, { grant_type: 'refresh_token', refresh_token: refreshToken });
      if (res.status === 429) throw rateLimited();
      if (!res.ok) {
        const code = await errorCode(res, '');
        if (res.status === 400 || res.status === 401 || res.status === 403 || code === 'invalid_grant') {
          throw new SignInRefused('Peloton no longer accepts the saved sign-in; reconnect Peloton in Settings');
        }
        throw new PelotonHttpError(res.status, 'oauth/token');
      }
      // A refresh returns no new refresh token (community notes), so the saved one stays in use.
      return tokenSet((await res.json()) as Item, refreshToken);
    });
  }

  /** One API call, after the pause; the first 401 refreshes the token and repeats the call once. */
  private async call(template: string, vars: Record<string, string>, query: Record<string, string>): Promise<Response> {
    const q = new URLSearchParams(query).toString();
    const url = `${API_BASE}${fill(template, vars)}${q ? `?${q}` : ''}`;
    const get = async (token: string) => {
      if (this.called) await this.ctx.sleep(PAUSE_MS);
      this.called = true;
      return send(this.ctx, url, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Peloton-Platform': 'web' },
      });
    };
    let res = await get(await this.tokens.get());
    if (res.status === 401 && !this.refreshed) {
      this.refreshed = true;
      res = await get(await this.tokens.get(true));
    }
    if (res.status === 429) throw rateLimited();
    if (!res.ok) throw new PelotonHttpError(res.status, template);
    return res;
  }

  /** The parsed answer of one call to an endpoint template from PATHS. */
  async json(template: string, vars: Record<string, string>, query: Record<string, string> = {}): Promise<unknown> {
    return (await (await this.call(template, vars, query)).json()) as unknown;
  }
}

/** One sync run: the streams, called through one PelotonApi. */
class Run {
  private readonly api: PelotonApi;

  constructor(private readonly ctx: SourceContext) {
    this.api = new PelotonApi(ctx);
  }

  private get db(): Database {
    return this.ctx.db;
  }

  async streams(): Promise<SyncOutcome> {
    const row = this.db
      .query<{ vendor_user_id: string | null }, []>("SELECT vendor_user_id FROM connections WHERE source = 'peloton'")
      .get();
    if (!row?.vendor_user_id) throw new Error('Peloton has no saved account; connect again');
    const userId = row.vendor_user_id;
    const vars = { userId };
    this.store('user', await this.api.json(PATHS.me, {}), userId);
    const notOffered: string[] = [];
    for (const kind of ['settings', 'overview'] as const) {
      try {
        this.store(kind, await this.api.json(PATHS[kind], vars), userId);
      } catch (err) {
        if (!notServed(err)) throw err;
        notOffered.push(kind);
      }
    }
    await walkList(this.db, {
      source: SOURCE,
      stream: 'workout',
      gone: 'workout',
      order: 'newest-first',
      fetchPage: async (offset) => {
        const body = (await this.api.json(PATHS.workouts, vars, {
          joins: JOINS,
          limit: String(PAGE_SIZE),
          page: String(Math.floor(offset / PAGE_SIZE)),
          sort_by: '-created',
        })) as Item;
        const items = Array.isArray(body.data) ? (body.data as Item[]) : [];
        return { items, total: num(body.total) };
      },
      store: (page) => {
        for (const w of page) this.store('workout', w, String(w.id));
      },
    }, this.ctx.now());
    await this.eachMissing('workout_detail', WORKOUT_ID, (workoutId) =>
      this.api.json(PATHS.workout, { workoutId }, { joins: JOINS }),
    );
    await this.eachMissing('performance_graph', WORKOUT_ID, (workoutId) =>
      this.api.json(PATHS.graph, { workoutId }, { every_n: String(GRAPH_EVERY_N) }),
    );
    await this.eachMissing('ride_details', RIDE_ID, (rideId) => this.api.json(PATHS.rideDetails, { rideId }));
    return { message: notOffered.length ? `not offered: ${notOffered.join(', ')}` : null };
  }

  /**
   * One record of `kind` for each distinct `key` (WORKOUT_ID or RIDE_ID) of the completed workouts
   * that has none yet, newest first, each stored as it arrives under that key: the stored records
   * are the resume point. A record Peloton does not serve is skipped.
   */
  private async eachMissing(kind: string, key: string, fetchOne: (id: string) => Promise<unknown>): Promise<void> {
    const missing = this.db
      .query<{ id: string }, [string]>(
        `SELECT ${key} AS id FROM raw_records w
         WHERE w.source = 'peloton' AND w.kind = 'workout' AND json_extract(w.payload, '$.status') = 'COMPLETE'
           AND COALESCE(${key}, '') != ''
           AND NOT EXISTS (SELECT 1 FROM raw_records d WHERE d.source = 'peloton' AND d.kind = ? AND d.vendor_id = ${key})
         GROUP BY id ORDER BY MAX(json_extract(w.payload, '$.start_time')) DESC`,
      )
      .all(kind);
    for (const { id } of missing) {
      try {
        this.store(kind, await fetchOne(id), id);
      } catch (err) {
        if (!notServed(err)) throw err;
      }
    }
  }

  private store(kind: string, doc: unknown, vendorId: string): void {
    upsertRaw(this.db, { source: SOURCE, kind, vendorId, payload: doc, fetchedAt: this.ctx.now() });
  }
}

// ---- Readers: every Peloton field name the normalizer uses (see docs/peloton-field-note.md) ----
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const obj = (v: unknown): Item => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Item) : {});
const list = (v: unknown): Item[] => (Array.isArray(v) ? (v as Item[]).map(obj) : []);
/** Peloton reports 0 for what a class does not measure (output off the bike, distance in yoga). */
const positive = (v: unknown): number | null => {
  const n = num(v);
  return n !== null && n > 0 ? n : null;
};

/**
 * A class's muscle scores as Peloton reported them: each muscle name with its percentage, a
 * repeated name added up; names without a positive percentage are left out. Null without any.
 */
function muscleScores(ride: Item): ReportedMuscles | null {
  const scores: ReportedMuscles = {};
  for (const s of list(ride.muscle_group_score)) {
    const name = str(s.muscle_group) ?? str(s.display_name);
    const weight = num(s.percentage) ?? 0;
    if (name && weight > 0) scores[name] = (scores[name] ?? 0) + weight;
  }
  return Object.keys(scores).length > 0 ? scores : null;
}

/** The class id a workout from the list took; RIDE_ID reads the same fields in SQL. */
const rideIdOf = (w: Item): string | null => str(obj(w.ride).id) ?? str(w.ride_id);

/** A workout from the list, with its details and its class's details when fetched; times are unix seconds. */
function workout(w: Item, detail: Item | undefined, classDetail: Item | undefined) {
  const ride = obj((detail ?? w).ride);
  const start = (num(w.start_time) ?? Number.NaN) * 1000;
  // A start the person backed out of is saved as COMPLETE with its end at (or seconds after) its
  // start; that is the time it ran, never the class's length, which is `plannedS`.
  const end = Math.max((num(w.end_time) ?? 0) * 1000, start);
  const work = positive(obj(detail).total_work) ?? positive(w.total_work);
  const originated = w.is_peloton_originated_workout;
  return {
    id: String(w.id),
    start,
    end,
    complete: w.status === 'COMPLETE',
    discipline: str(w.fitness_discipline) ?? 'unknown',
    title: str(ride.title),
    /** The class's length in seconds. */
    plannedS: positive(ride.duration),
    /** Joules, as Peloton reports work. */
    workJ: work,
    strive: num(obj(obj(detail).effort_zones).total_effort_points),
    muscleShares: muscleScores(obj(obj(classDetail).ride)) ?? muscleScores(ride),
    /** A copy Peloton imported from another app (Apple Health) when it says it did not originate it. */
    imported: originated === false ? true : originated === true ? false : null,
  };
}

/** The performance graph's metrics the workout sheet charts, in chart order; any other slug is ignored. */
export const PERFORMANCE_METRICS = ['output', 'cadence', 'resistance', 'heart_rate'] as const;
export type PerformanceSlug = (typeof PERFORMANCE_METRICS)[number];
/** One metric over the workout: [seconds since the start, value] pairs. */
export type PerformanceMetric = { slug: PerformanceSlug; points: [number, number][] };

/**
 * The graph's metrics over time, one per PERFORMANCE_METRICS slug the workout reported with at
 * least two samples. Each `values[i]` pairs with `seconds_since_pedaling_start[i]` (the time axis,
 * a guess the field note asks the owner's data to confirm); a sample missing either is dropped, as
 * is a heart rate of 0 or less (no reading). Other metrics keep 0: coasting is a real 0. A metric
 * Peloton does not report, or a graph without a time axis, gives no entry, never an error.
 */
export function performanceMetrics(g: unknown): PerformanceMetric[] {
  const seconds = Array.isArray(obj(g).seconds_since_pedaling_start) ? (obj(g).seconds_since_pedaling_start as unknown[]) : [];
  const metrics = list(obj(g).metrics);
  return PERFORMANCE_METRICS.flatMap((slug): PerformanceMetric[] => {
    const values = metrics.find((m) => m.slug === slug)?.values;
    const points = (Array.isArray(values) ? values : []).flatMap((v, i): [number, number][] => {
      const s = num(seconds[i]);
      const n = num(v);
      return s !== null && n !== null && (slug !== 'heart_rate' || n > 0) ? [[s, n]] : [];
    });
    return points.length >= 2 ? [{ slug, points }] : [];
  });
}

/** A workout's stored performance graph read by performanceMetrics; empty when none was stored. */
export function storedPerformance(db: Database, vendorId: string): PerformanceMetric[] {
  const row = db
    .query<{ payload: string }, [string, string]>(
      "SELECT payload FROM raw_records WHERE source = ? AND kind = 'performance_graph' AND vendor_id = ?",
    )
    .get(SOURCE, vendorId);
  return row ? performanceMetrics(JSON.parse(row.payload)) : [];
}

/** The performance graph's totals and heart rate. */
function graph(g: Item | undefined) {
  const summary = (...slugs: string[]) => list(obj(g).summaries).find((s) => slugs.includes(String(s.slug)));
  const hr = list(obj(g).metrics).find((m) => m.slug === 'heart_rate');
  const distance = summary('distance');
  const perKm = KM_PER_UNIT[String(distance?.display_unit)];
  const distanceInUnit = positive(distance?.value);
  return {
    outputKj: positive(summary('total_output')?.value),
    calories: num(summary('total_calories', 'calories')?.value),
    distanceM: distanceInUnit !== null && perKm !== undefined ? distanceInUnit * perKm * 1000 : null,
    avgHr: num(hr?.average_value),
    maxHr: num(hr?.max_value),
    hrSeries: performanceMetrics(g).find((m) => m.slug === 'heart_rate')?.points ?? null,
    strive: num(obj(obj(g).effort_zones).total_effort_points),
  };
}
// ---------------------------------------------------------------------------------

/**
 * Rebuild Peloton's common workout records from its raw records; idempotent. Peloton records no
 * sets; it reports the share of each class every muscle takes, from the class's details.
 */
function normalize(db: Database): void {
  const raw = (kind: string) =>
    db
      .query<{ vendor_id: string; payload: string }, [string, string]>(
        'SELECT vendor_id, payload FROM raw_records WHERE source = ? AND kind = ?',
      )
      .all(SOURCE, kind);
  const byId = (kind: string) => new Map(raw(kind).map((r) => [r.vendor_id, JSON.parse(r.payload) as Item]));
  const details = byId('workout_detail');
  const graphs = byId('performance_graph');
  const classes = byId('ride_details');
  db.transaction(() => {
    for (const r of raw('workout')) {
      const listed = JSON.parse(r.payload) as Item;
      const rideId = rideIdOf(listed);
      const w = workout(listed, details.get(r.vendor_id), rideId ? classes.get(rideId) : undefined);
      if (!w.complete || Number.isNaN(w.start)) continue;
      const g = graph(graphs.get(r.vendor_id));
      upsertWorkoutSummary(db, {
        source: SOURCE,
        vendorId: w.id,
        startedAt: new Date(w.start).toISOString(),
        endedAt: new Date(w.end).toISOString(),
        kind: w.discipline,
        workoutType: workoutType(w.discipline, w.title),
        name: w.title,
        durationS: (w.end - w.start) / 1000,
        calories: g.calories,
        distanceM: g.distanceM,
        avgHr: g.avgHr,
        maxHr: g.maxHr,
        output: w.workJ !== null ? w.workJ / 1000 : g.outputKj,
        effort: w.strive ?? g.strive,
        custom: null,
        program: null,
        exerciseCount: null,
        volumeKg: null,
        hrSeries: g.hrSeries,
        intensity: null,
        muscleShares: w.muscleShares,
        imported: w.imported,
        plannedS: w.plannedS,
      });
    }
  })();
}
