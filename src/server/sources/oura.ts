import type { Database } from 'bun:sqlite';
import {
  type DailyScores,
  type GoneKind,
  INTENSITIES,
  liveRaw,
  readCursor,
  reconcileGone,
  replaceDailyScores,
  upsertRaw,
  upsertWorkoutSummary,
  writeCursor,
} from '../db';
import { workoutType } from '../workout-types';
import type { SourceAdapter, SourceContext, SyncOutcome } from './index';
import { type TokenSet, TokenKeeper, saveConnection } from './tokens';
import { reconcileDue } from './walk';

// ---- Constants (Oura API v2: cloud.ouraring.com/v2/docs, OpenAPI 1.44) ----
const AUTH_URL = 'https://cloud.ouraring.com/oauth/authorize';
const TOKEN_URL = 'https://api.ouraring.com/oauth/token';
const API_BASE = 'https://api.ouraring.com/v2/usercollection/';
/**
 * Every scope, asked for once at connect: adding one later means approving again.
 * `stress` and `ring_configuration` are not in spec 1.44; see docs/oura-field-note.md.
 */
export const SCOPES = 'email personal daily heartrate workout tag session spo2 heart_health stress ring_configuration';
/** Oura may answer 403 to a request without a User-Agent. */
const USER_AGENT = 'Baseline/1.0';
const ENV = {
  clientId: 'OURA_CLIENT_ID',
  clientSecret: 'OURA_CLIENT_SECRET',
  redirectUri: 'OURA_REDIRECT_URI',
} as const;
/** The first pass of a date-range stream asks from here: before any Oura ring. */
const HISTORY_START = '2015-01-01';
/** Each later pass starts this many days before the last one: sleep and readiness arrive late and get revised. */
const REFETCH_DAYS = 7;
/** Heart-rate and battery series are fetched this many days per window. */
const WINDOW_DAYS = 30;
/** Series windows are re-walked this many days back, for samples the ring uploads late. */
const SERIES_REFETCH_DAYS = 2;
const SOURCE = 'oura';
// ---------------------------------------------------------------------------------

type Item = Record<string, unknown>;
type Body = Record<string, unknown>;

/**
 * Every endpoint and how it is fetched:
 * - `single`: one document; `list`: paged, no date range;
 * - `range`: documents by `start_date`/`end_date`, stored by their `id`. One with `gone` feeds
 *   something, so once a day its pass reads the whole history and marks the stored documents it no
 *   longer lists gone at the source, under that record family;
 * - `series`: samples by `start_datetime`/`end_datetime`, stored one row per UTC date as `kind`.
 * Run in this order; the series walk from the earliest daily document or workout.
 */
type Stream = { endpoint: string } & (
  { shape: 'single' } | { shape: 'list' } | { shape: 'range'; gone?: GoneKind } | { shape: 'series'; kind: string }
);
const STREAMS: readonly Stream[] = [
  { endpoint: 'personal_info', shape: 'single' },
  { endpoint: 'ring_configuration', shape: 'list' },
  { endpoint: 'workout', shape: 'range', gone: 'workout' },
  { endpoint: 'daily_activity', shape: 'range', gone: 'record' },
  { endpoint: 'daily_sleep', shape: 'range', gone: 'record' },
  { endpoint: 'daily_readiness', shape: 'range', gone: 'record' },
  { endpoint: 'daily_stress', shape: 'range' },
  { endpoint: 'daily_resilience', shape: 'range' },
  { endpoint: 'daily_spo2', shape: 'range' },
  { endpoint: 'daily_cardiovascular_age', shape: 'range' },
  { endpoint: 'vO2_max', shape: 'range', gone: 'record' },
  { endpoint: 'sleep', shape: 'range', gone: 'record' },
  { endpoint: 'sleep_time', shape: 'range' },
  { endpoint: 'session', shape: 'range' },
  { endpoint: 'tag', shape: 'range' },
  { endpoint: 'enhanced_tag', shape: 'range' },
  { endpoint: 'rest_mode_period', shape: 'range' },
  { endpoint: 'heartrate', shape: 'series', kind: 'heartrate_day' },
  { endpoint: 'ring_battery_level', shape: 'series', kind: 'battery_day' },
];
/** The raw kinds whose earliest `day` starts the series walk. */
const SERIES_FROM_KINDS = ['daily_activity', 'daily_sleep', 'workout'] as const;
/** Which daily document carries which score. */
const SCORE_KINDS = { daily_sleep: 'sleep', daily_readiness: 'readiness', daily_activity: 'activity' } as const;

/**
 * `since` null means the full history; mid-pass, `nextToken`, `pendingStart` and `pendingSince` say
 * where the pass is. `reconciledAt` is when the stream was last read whole (a complete read).
 */
type RangeCursor = { since: string | null; nextToken?: string; pendingStart?: string; pendingSince?: string; reconciledAt?: string };
type SeriesCursor = { next: string };

export const ouraAdapter = {
  id: SOURCE,
  requiredEnv: Object.values(ENV),

  connect: {
    kind: 'oauth',

    authorizeUrl(ctx, state) {
      const q = new URLSearchParams({
        response_type: 'code',
        client_id: env(ctx, ENV.clientId),
        redirect_uri: env(ctx, ENV.redirectUri),
        scope: SCOPES,
        state,
      });
      return `${AUTH_URL}?${q}`;
    },

    async completeConnect(ctx, params) {
      const error = params.get('error');
      if (error) throw new Error(`Oura: access was not granted (${error})`);
      const res = await requestToken(ctx, {
        grant_type: 'authorization_code',
        code: params.get('code') ?? '',
        redirect_uri: env(ctx, ENV.redirectUri),
      });
      // Messages carry the HTTP status and Oura's error code only, never the code or tokens.
      if (!res.ok) throw new Error(`Oura: ${await errorCode(res)} (HTTP ${res.status})`);
      saveConnection(ctx.db, SOURCE, tokenSet((await res.json()) as Body), ctx.now());
    },
  },

  async sync(ctx) {
    try {
      return await new Run(ctx).streams();
    } finally {
      // From local raw records only, so a run stopped part way still shows what it got.
      normalize(ctx.db);
    }
  },

  normalize,
} satisfies SourceAdapter;

function env(ctx: SourceContext, name: string): string {
  return ctx.env[name] ?? '';
}

function tokenSet(body: Body): TokenSet {
  return {
    accessToken: String(body.access_token),
    refreshToken: String(body.refresh_token),
    expiresInS: Number(body.expires_in),
  };
}

function requestToken(ctx: SourceContext, form: Record<string, string>): Promise<Response> {
  return ctx.fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'User-Agent': USER_AGENT, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env(ctx, ENV.clientId), client_secret: env(ctx, ENV.clientSecret), ...form }),
  });
}

async function errorCode(res: Response): Promise<string> {
  const body = (await res.json().catch(() => ({}))) as { error?: unknown };
  return typeof body.error === 'string' ? body.error : 'token request failed';
}

/** Saved cursors keep the progress, so the next run carries on from here. */
function rateLimited(): Error {
  return new Error('Oura rate limit reached; the sync resumes where it stopped next time');
}

class OuraHttpError extends Error {
  constructor(
    readonly status: number,
    endpoint: string,
  ) {
    super(`Oura: HTTP ${status} (${endpoint})`);
  }

  /**
   * Oura refuses a data type the person unticked at consent (401 with a fresh token, or 403).
   * Its token response does not say which scopes were granted, so this is how we learn it.
   */
  get refused(): boolean {
    return this.status === 401 || this.status === 403;
  }
}

/** One sync run: the access token and the stream loops. */
class Run {
  private readonly tokens: TokenKeeper;
  /** The access token was refreshed in this run, so a 401 now means a refusal, not expiry. */
  private refreshed = false;
  /** Data calls Oura answered in this run. */
  private answered = 0;

  constructor(private readonly ctx: SourceContext) {
    // Oura's refresh token is single use; the keeper saves the rotated pair before use.
    this.tokens = new TokenKeeper(ctx, SOURCE, 'Oura', async (refreshToken) => {
      const res = await requestToken(ctx, { grant_type: 'refresh_token', refresh_token: refreshToken });
      if (res.status === 429) throw rateLimited();
      if (res.status === 400 || res.status === 401) {
        throw new Error(`Oura rejected the saved token; connect again (${await errorCode(res)})`);
      }
      if (!res.ok) throw new OuraHttpError(res.status, 'oauth/token');
      return tokenSet((await res.json()) as Body);
    });
  }

  private get db(): Database {
    return this.ctx.db;
  }

  /**
   * Every stream, in order. A stream Oura refuses is named as not shared and the run goes on;
   * the run fails only when Oura refused and answered nothing at all (an ended membership, say).
   */
  async streams(): Promise<SyncOutcome> {
    const notShared: string[] = [];
    for (const s of STREAMS) {
      try {
        if (s.shape === 'single') this.store(s.endpoint, [await this.call(s.endpoint, {})]);
        else if (s.shape === 'list') await this.list(s.endpoint);
        else if (s.shape === 'range') await this.range(s.endpoint, s.gone);
        else await this.series(s.endpoint, s.kind);
      } catch (err) {
        if (!(err instanceof OuraHttpError && err.refused)) throw err;
        notShared.push(s.endpoint);
      }
    }
    if (notShared.length > 0 && this.answered === 0) {
      throw new Error('Oura refused every data type; the membership may have ended, or connect again');
    }
    return { message: notShared.length ? `not shared: ${notShared.join(', ')}` : null };
  }

  /** One data call; the first 401 of a run refreshes the token and retries the call. */
  private async call(endpoint: string, params: Record<string, string>): Promise<Body> {
    const url = `${API_BASE}${endpoint}?${new URLSearchParams(params)}`;
    const get = async (token: string) =>
      this.ctx.fetch(url, { headers: { Authorization: `Bearer ${token}`, 'User-Agent': USER_AGENT } });
    let res = await get(await this.tokens.get());
    if (res.status === 401 && !this.refreshed) {
      this.refreshed = true;
      res = await get(await this.tokens.get(true));
    }
    if (res.status === 429) throw rateLimited();
    if (!res.ok) throw new OuraHttpError(res.status, endpoint);
    this.answered++;
    return (await res.json()) as Body;
  }

  private store(kind: string, docs: unknown): void {
    const fetchedAt = this.ctx.now();
    for (const doc of Array.isArray(docs) ? (docs as Item[]) : []) {
      upsertRaw(this.db, { source: SOURCE, kind, vendorId: String(doc.id), payload: doc, fetchedAt });
    }
  }

  /** A small paged collection with no date range, fetched whole each run. */
  private async list(endpoint: string): Promise<void> {
    let nextToken: string | undefined;
    do {
      const body = await this.call(endpoint, nextToken ? { next_token: nextToken } : {});
      this.store(endpoint, body.data);
      nextToken = typeof body.next_token === 'string' ? body.next_token : undefined;
    } while (nextToken);
  }

  /**
   * Page through one date-range collection, saving the cursor with each page. A pass starts a week
   * before the last one, or at HISTORY_START on the first pass and, for a stream with `gone`, once a
   * day (reconcileDue). A pass that asked from HISTORY_START, started at its first page in this run,
   * reached the last page and listed something is a complete read: in the last page's transaction
   * the stored documents it did not list are marked gone at the source, listed ones unmarked, and
   * `reconciledAt` stamped. A run that throws, resumes a pass, or restarts one after a rejected
   * next_token hides nothing, and the stream stays due.
   */
  private async range(endpoint: string, gone: GoneKind | undefined): Promise<void> {
    const now = this.ctx.now();
    const saved = readCursor<RangeCursor>(this.db, SOURCE, endpoint) ?? { since: null };
    const fromFirst = saved.nextToken === undefined;
    const weekBefore = saved.since ? addDays(saved.since, -REFETCH_DAYS) : HISTORY_START;
    // A pass interrupted part way keeps its dates, so its next_token still matches the query.
    const start = !fromFirst
      ? (saved.pendingStart ?? weekBefore)
      : gone && reconcileDue(saved.reconciledAt, now)
        ? HISTORY_START
        : weekBefore;
    const pendingSince = saved.pendingSince ?? isoDate(now);
    const query = { start_date: start, end_date: addDays(pendingSince, 1) };
    const listed = new Set<string>();
    let nextToken = saved.nextToken;
    for (;;) {
      let body: Body;
      try {
        body = await this.call(endpoint, nextToken ? { ...query, next_token: nextToken } : query);
      } catch (err) {
        // A saved next_token Oura no longer accepts: start this pass again from its first page.
        if (nextToken && nextToken === saved.nextToken && err instanceof OuraHttpError && err.status === 400) {
          nextToken = undefined;
          continue;
        }
        throw err;
      }
      nextToken = typeof body.next_token === 'string' ? body.next_token : undefined;
      for (const doc of Array.isArray(body.data) ? (body.data as Item[]) : []) listed.add(String(doc.id));
      const proof = !nextToken && gone !== undefined && fromFirst && start === HISTORY_START && listed.size > 0;
      const reconciledAt = proof ? now.toISOString() : saved.reconciledAt;
      const cursor: RangeCursor = nextToken
        ? { since: saved.since, nextToken, pendingStart: start, pendingSince, reconciledAt }
        : { since: pendingSince, reconciledAt };
      this.db.transaction(() => {
        this.store(endpoint, body.data);
        if (proof) reconcileGone(this.db, { source: SOURCE, kind: gone, stream: endpoint, listed, at: now });
        writeCursor(this.db, SOURCE, endpoint, cursor);
      })();
      if (!nextToken) return;
    }
  }

  /**
   * Walk a sample series in windows from the earliest daily document or workout to today,
   * storing each UTC date's samples, as received, as one raw record keyed by the date.
   */
  private async series(endpoint: string, kind: string): Promise<void> {
    const earliest = this.db
      .query<{ first: string | null }, string[]>(
        `SELECT MIN(json_extract(payload, '$.day')) AS first FROM raw_records
         WHERE source = ? AND kind IN (${SERIES_FROM_KINDS.map(() => '?').join(', ')})`,
      )
      .get(SOURCE, ...SERIES_FROM_KINDS)?.first;
    if (!earliest) return;
    const today = isoDate(this.ctx.now());
    const saved = readCursor<SeriesCursor>(this.db, SOURCE, endpoint);
    let from = saved ? minDate(saved.next, addDays(today, -SERIES_REFETCH_DAYS)) : earliest;
    if (from < earliest) from = earliest;
    while (from <= today) {
      const to = minDate(addDays(from, WINDOW_DAYS), addDays(today, 1));
      const query = { start_datetime: `${from}T00:00:00+00:00`, end_datetime: `${to}T00:00:00+00:00` };
      const byDay = new Map<string, Item[]>();
      let nextToken: string | undefined;
      do {
        const body = await this.call(endpoint, nextToken ? { ...query, next_token: nextToken } : query);
        for (const s of Array.isArray(body.data) ? (body.data as Item[]) : []) {
          const day = isoDate(new Date(Date.parse(String(s.timestamp))));
          if (day < from || day >= to) continue;
          byDay.set(day, [...(byDay.get(day) ?? []), s]);
        }
        nextToken = typeof body.next_token === 'string' ? body.next_token : undefined;
      } while (nextToken);
      const fetchedAt = this.ctx.now();
      this.db.transaction(() => {
        for (const [day, samples] of byDay) {
          upsertRaw(this.db, { source: SOURCE, kind, vendorId: day, payload: samples, fetchedAt });
        }
        writeCursor(this.db, SOURCE, endpoint, { next: to } satisfies SeriesCursor);
      })();
      from = to;
    }
  }
}

/**
 * Rebuild Oura's daily scores, steps, resting heart rate, HRV and VO2 max and its workout
 * summaries from its live raw records (liveRaw: a document marked gone at the source builds
 * nothing); idempotent. Its daily_scores rows are replaced whole, so a gone document's figure
 * leaves and comes back with it. A night's resting heart rate and HRV come from its `long_sleep`
 * period (the longest when a day has several): a nap's lowest heart rate is not resting.
 */
function normalize(db: Database): void {
  const raw = (kind: string) => liveRaw(db, SOURCE, kind) as Item[];
  db.transaction(() => {
    const days = new Map<string, DailyScores>();
    const on = (day: string): DailyScores => {
      const row = days.get(day) ?? { day };
      days.set(day, row);
      return row;
    };
    for (const [kind, score] of Object.entries(SCORE_KINDS) as [string, 'sleep' | 'readiness' | 'activity'][]) {
      for (const doc of raw(kind)) if (typeof doc.day === 'string') on(doc.day)[score] = num(doc.score);
    }
    for (const doc of raw('daily_activity')) if (typeof doc.day === 'string') on(doc.day).steps = num(doc.steps);
    const nights = new Map<string, Item>();
    for (const doc of raw('sleep')) {
      if (doc.type !== 'long_sleep' || typeof doc.day !== 'string') continue;
      const kept = nights.get(doc.day);
      if (!kept || (num(doc.total_sleep_duration) ?? -1) > (num(kept.total_sleep_duration) ?? -1)) nights.set(doc.day, doc);
    }
    for (const [day, doc] of nights) Object.assign(on(day), { restingHr: num(doc.lowest_heart_rate), hrv: num(doc.average_hrv) });
    for (const doc of raw('vO2_max')) if (typeof doc.day === 'string') on(doc.day).vo2Max = num(doc.vo2_max);
    replaceDailyScores(db, SOURCE, [...days.values()]);
    for (const w of raw('workout')) {
      const start = Date.parse(String(w.start_datetime));
      const end = Date.parse(String(w.end_datetime));
      if (Number.isNaN(start) || Number.isNaN(end)) continue;
      const series = ouraSamplesBetween(db, start, end);
      const bpm = series.map(([, b]) => b);
      // Oura's own figures when it has them; otherwise from the samples.
      let hr = { avg: num(w.average_heart_rate), max: num(w.max_heart_rate) };
      if (hr.avg === null && hr.max === null && bpm.length > 0) {
        hr = { avg: bpm.reduce((a, b) => a + b, 0) / bpm.length, max: Math.max(...bpm) };
      }
      const activity = String(w.activity ?? 'unknown');
      const name = typeof w.label === 'string' && w.label ? w.label : activity;
      upsertWorkoutSummary(db, {
        source: SOURCE,
        vendorId: String(w.id),
        startedAt: new Date(start).toISOString(),
        endedAt: new Date(end).toISOString(),
        kind: activity,
        workoutType: workoutType(activity, name),
        name,
        durationS: (end - start) / 1000,
        calories: num(w.calories),
        distanceM: num(w.distance),
        avgHr: hr.avg,
        maxHr: hr.max,
        // Oura reports neither output nor an effort score (only intensity: easy, moderate, hard).
        output: null,
        effort: null,
        // Oura has no programs, custom workouts, exercises or lifted volume.
        custom: null,
        program: null,
        exerciseCount: null,
        volumeKg: null,
        hrSeries: series.length > 0 ? series : null,
        intensity: INTENSITIES.find((i) => i === w.intensity) ?? null,
      });
    }
  })();
}

/**
 * Oura's all-day heart-rate samples (its `heartrate_day` raw rows, one per UTC date) whose time falls
 * within [startMs, endMs], as [seconds from start, bpm], oldest first. The one reader of Oura's
 * samples for a window: Oura's own workouts take their series from it, and so does a workout of
 * another source that has none of its own (analytics/cardio-effort.ts `withSamples`).
 */
export function ouraSamplesBetween(db: Database, startMs: number, endMs: number): [number, number][] {
  const samplesOn = db.query<{ payload: string }, [string, string]>(
    "SELECT payload FROM raw_records WHERE source = ? AND kind = 'heartrate_day' AND vendor_id = ?",
  );
  const samples: Item[] = [];
  for (let day = isoDate(new Date(startMs)); day <= isoDate(new Date(endMs)); day = addDays(day, 1)) {
    const row = samplesOn.get(SOURCE, day);
    if (row) samples.push(...(JSON.parse(row.payload) as Item[]));
  }
  return hrSeries(samples, startMs, endMs);
}

/** The samples whose timestamp falls within [startMs, endMs], as [seconds from start, bpm], oldest first. */
function hrSeries(samples: Item[], startMs: number, endMs: number): [number, number][] {
  const series: [number, number][] = [];
  for (const s of samples) {
    const t = Date.parse(String(s.timestamp));
    const bpm = Number(s.bpm);
    if (t >= startMs && t <= endMs && Number.isFinite(bpm)) series.push([(t - startMs) / 1000, bpm]);
  }
  return series.sort((a, b) => a[0] - b[0]);
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function addDays(date: string, n: number): string {
  return isoDate(new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000));
}

function minDate(a: string, b: string): string {
  return a < b ? a : b;
}
