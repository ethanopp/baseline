import type { Database } from 'bun:sqlite';
import { type DailyScores, type GoneKind, liveRaw, readCursor, reconcileGone, replaceDailyScores, upsertRaw, writeCursor } from '../db';
import type { SourceAdapter, SourceContext, SyncOutcome } from './index';
import { type TokenSet, TokenKeeper, saveConnection } from './tokens';
import { reconcileDue } from './walk';

// ---- Constants (Withings public API: developer.withings.com/api-reference) ----
const AUTH_URL = 'https://account.withings.com/oauth2_user/authorize2';
const API_BASE = 'https://wbsapi.withings.net';
/** Every scope, asked for once at connect: adding one later means approving again. */
export const SCOPES = 'user.info,user.metrics,user.activity,user.sleepevents';
/** Data calls per sync run, under Withings' limit of about 120 a minute. */
export const REQUEST_BUDGET_PER_RUN = 100;
/** Each incremental pass starts this far before the previous one, so nothing slips between runs. */
const LASTUPDATE_OVERLAP_S = 60;
/** History windows (intraday, sleep series) are re-fetched this many days back for late uploads. */
const WINDOW_REFETCH_DAYS = 2;
/**
 * Once a day (reconcileDue) each list stream is read again by date range, so a record deleted in
 * Withings, absent from that read, is marked gone at the source. Each pass reads the last
 * RECONCILE_RECENT_DAYS days and one older RECONCILE_SWEEP_DAYS window, which moves back through
 * the history a pass at a time and then starts again.
 */
export const RECONCILE_RECENT_DAYS = 30;
export const RECONCILE_SWEEP_DAYS = 365;
/** A reconcile read stops, proving nothing, rather than leave fewer calls than this for the rest of the run. */
export const RECONCILE_KEEP_BUDGET = 10;
/** Withings statuses: 0 ok, 601 too many requests, 401 invalid or expired token. */
const STATUS_OK = 0;
const STATUS_RATE_LIMITED = 601;
const STATUS_INVALID_TOKEN = 401;
/** Every field each endpoint documents, so nothing it offers is left behind. */
const DATA_FIELDS = {
  activity:
    'steps,distance,elevation,soft,moderate,intense,active,calories,totalcalories,hr_average,hr_min,hr_max,hr_zone_0,hr_zone_1,hr_zone_2,hr_zone_3',
  intraday: 'steps,elevation,calories,distance,stroke,pool_lap,duration,heart_rate,spo2_auto',
  workouts:
    'calories,intensity,manual_distance,manual_calories,hr_average,hr_min,hr_max,hr_zone_0,hr_zone_1,hr_zone_2,hr_zone_3,pause_duration,algo_pause_duration,spo2_average,steps,distance,elevation,pool_laps,strokes,pool_length',
  sleepSummary:
    'nb_rem_episodes,sleep_efficiency,sleep_latency,total_sleep_time,total_timeinbed,wakeup_latency,waso,apnea_hypopnea_index,breathing_disturbances_intensity,asleepduration,deepsleepduration,durationtosleep,durationtowakeup,hr_average,hr_max,hr_min,lightsleepduration,night_events,out_of_bed_count,remsleepduration,rr_average,rr_max,rr_min,sleep_score,snoring,snoringepisodecount,wakeupcount,wakeupduration',
  sleepSeries: 'hr,rr,snoring,sdnn_1,rmssd,mvt_score',
} as const;
/** Measure groups in this category are real readings; category 2 is the person's objectives. */
const CATEGORY_MEASURE = 1;
const ENV = {
  clientId: 'WITHINGS_CLIENT_ID',
  clientSecret: 'WITHINGS_CLIENT_SECRET',
  redirectUri: 'WITHINGS_REDIRECT_URI',
} as const;
const SOURCE = 'withings';
// ---------------------------------------------------------------------------------

type Item = Record<string, unknown>;
type Body = Record<string, unknown>;

/**
 * Incremental streams: Withings returns everything modified since `since`
 * (0 means the full history), in pages joined by `more` and `offset`.
 *
 * `reconcile` says how the stream is read by date range: the record family a missing item is
 * marked as, the request for the UTC dates `from` to `to` (both ISO, `to` included), and the UTC
 * date a stored record is filed under (null when it has none).
 */
type PagedStream = {
  stream: string;
  path: string;
  action: string;
  kind: string;
  params: (since: number, nowS: number) => Record<string, string>;
  items: (body: Body) => unknown;
  idOf: (item: Item) => unknown;
  reconcile: {
    gone: GoneKind;
    range: (from: string, to: string) => Record<string, string>;
    day: (item: Item) => string | null;
  };
};

/** A date range as Withings' unix `startdate`/`enddate`: from the start of `from` to the end of `to`, UTC. */
function unixRange(from: string, to: string): Record<string, string> {
  return { startdate: String(unixDay(from)), enddate: String(unixDay(addDays(to, 1))) };
}

/** A date range as Withings' `startdateymd`/`enddateymd`, with every field the stream offers. */
function ymdRange(dataFields: string) {
  return (from: string, to: string) => ({ startdateymd: from, enddateymd: to, data_fields: dataFields });
}

function dayOfUnix(s: unknown): string | null {
  return typeof s === 'number' && Number.isFinite(s) ? isoDate(new Date(s * 1000)) : null;
}

function dayOfYmd(d: unknown): string | null {
  return typeof d === 'string' ? d : null;
}

const PAGED_STREAMS: readonly PagedStream[] = [
  {
    // No meastype and no category: every measure type, readings and objectives alike.
    stream: 'measures',
    path: '/measure',
    action: 'getmeas',
    kind: 'measure_group',
    params: (since) => ({ lastupdate: String(since) }),
    items: (b) => b.measuregrps,
    idOf: (g) => g.grpid,
    // With no category the range read lists objectives and readings alike, as stored.
    reconcile: { gone: 'record', range: unixRange, day: (g) => dayOfUnix(g.date) },
  },
  {
    stream: 'activity',
    path: '/v2/measure',
    action: 'getactivity',
    kind: 'activity_day',
    params: (since) => ({ lastupdate: String(since), data_fields: DATA_FIELDS.activity }),
    items: (b) => b.activities,
    idOf: (a) => `${a.date}:${a.hash_deviceid ?? ''}`,
    reconcile: { gone: 'record', range: ymdRange(DATA_FIELDS.activity), day: (a) => dayOfYmd(a.date) },
  },
  {
    stream: 'workouts',
    path: '/v2/measure',
    action: 'getworkouts',
    kind: 'workout',
    params: (since) => ({ lastupdate: String(since), data_fields: DATA_FIELDS.workouts }),
    items: (b) => b.series,
    idOf: (w) => w.id,
    reconcile: { gone: 'workout', range: ymdRange(DATA_FIELDS.workouts), day: (w) => dayOfYmd(w.date) },
  },
  {
    stream: 'sleep_summary',
    path: '/v2/sleep',
    action: 'getsummary',
    kind: 'sleep_summary',
    params: (since) => ({ lastupdate: String(since), data_fields: DATA_FIELDS.sleepSummary }),
    items: (b) => b.series,
    idOf: (s) => s.id,
    reconcile: { gone: 'record', range: ymdRange(DATA_FIELDS.sleepSummary), day: (s) => dayOfYmd(s.date) },
  },
  {
    // Heart list takes a date range rather than lastupdate.
    stream: 'heart',
    path: '/v2/heart',
    action: 'list',
    kind: 'heart_record',
    params: (since, nowS) => ({ startdate: String(since), enddate: String(nowS) }),
    items: (b) => b.series,
    idOf: (h) => (h.ecg as Item | undefined)?.signalid ?? h.timestamp,
    reconcile: { gone: 'record', range: unixRange, day: (h) => dayOfUnix(h.timestamp) },
  },
];

/** History fetched one 24-hour window per call, for every day from the earliest daily summary to today. */
const WINDOW_STREAMS = [
  {
    path: '/v2/measure',
    action: 'getintradayactivity',
    kind: 'intraday_activity',
    data_fields: DATA_FIELDS.intraday,
  },
  { path: '/v2/sleep', action: 'get', kind: 'sleep_series', data_fields: DATA_FIELDS.sleepSeries },
] as const;

type PagedCursor = { since: number; offset?: number; pendingSince?: number };
type WindowCursor = { next: string };
/**
 * Where a stream's reconcile stands, kept apart from its incremental cursor: when the recent range
 * was last read whole, and the last day of the next sweep window (none: start below the recent range).
 */
type ReconcileCursor = { reconciledAt?: string; sweepTo?: string };

export const withingsAdapter = {
  id: SOURCE,
  requiredEnv: Object.values(ENV),

  connect: {
    kind: 'oauth',

    authorizeUrl(ctx, state) {
      const q = new URLSearchParams({
        response_type: 'code',
        client_id: env(ctx, ENV.clientId),
        scope: SCOPES,
        redirect_uri: env(ctx, ENV.redirectUri),
        state,
      });
      return `${AUTH_URL}?${q}`;
    },

    async completeConnect(ctx, params) {
      const error = params.get('error');
      if (error) throw new Error(`Withings: access was not granted (${error})`);
      const { status, body, error: reason } = await requestToken(ctx, {
        grant_type: 'authorization_code',
        code: params.get('code') ?? '',
        redirect_uri: env(ctx, ENV.redirectUri),
      });
      // Messages carry Withings' status and error text only, never the code or tokens.
      if (status !== STATUS_OK) throw new Error(`Withings: ${reason ?? 'token request failed'} (status ${status})`);
      saveConnection(ctx.db, SOURCE, tokenSet(body), ctx.now());
    },
  },

  async sync(ctx) {
    try {
      const run = new Run(ctx);
      for (const stream of PAGED_STREAMS) await run.paged(stream);
      for (const stream of PAGED_STREAMS) await run.reconcile(stream);
      await run.devices();
      await run.heartSignals();
      return await run.windows();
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
    vendorUserId: body.userid === undefined ? null : String(body.userid),
    scope: body.scope === undefined ? null : String(body.scope),
  };
}

/** POST a form to Withings and unwrap its `{status, body, error}` envelope. */
async function post(
  ctx: SourceContext,
  path: string,
  form: Record<string, string>,
  accessToken?: string,
): Promise<{ status: number; body: Body; error?: string }> {
  const res = await ctx.fetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
    body: new URLSearchParams(form),
  });
  if (!res.ok) throw new Error(`Withings: HTTP ${res.status}`);
  const json = (await res.json()) as { status?: number; body?: Body; error?: string };
  return { status: Number(json.status), body: json.body ?? {}, error: json.error };
}

/**
 * The token endpoint, with the client secret in the form (Withings accepts it in place of
 * a signed nonce for `requesttoken`).
 */
function requestToken(ctx: SourceContext, form: Record<string, string>) {
  return post(ctx, '/v2/oauth2', {
    action: 'requesttoken',
    client_id: env(ctx, ENV.clientId),
    client_secret: env(ctx, ENV.clientSecret),
    ...form,
  });
}

/** Saved cursors keep the progress, so the next run carries on from here. */
function rateLimited(): Error {
  return new Error('Withings rate limit reached; the sync resumes where it stopped next time');
}

/** One sync run: the access token, the request budget and the stream loops. */
class Run {
  private budget = REQUEST_BUDGET_PER_RUN;
  /** Withings rotates the refresh token on every refresh; the keeper saves the pair before use. */
  private readonly tokens: TokenKeeper;

  constructor(private readonly ctx: SourceContext) {
    this.tokens = new TokenKeeper(ctx, SOURCE, 'Withings', async (refreshToken) => {
      const { status, body } = await requestToken(ctx, { grant_type: 'refresh_token', refresh_token: refreshToken });
      if (status === STATUS_RATE_LIMITED) throw rateLimited();
      if (status !== STATUS_OK) throw new Error(`Withings rejected the saved token; connect again (status ${status})`);
      return tokenSet(body);
    });
  }

  private get db(): Database {
    return this.ctx.db;
  }

  get budgetLeft(): number {
    return this.budget;
  }

  /** One data call: counts against the budget; an expired token is refreshed once and retried. */
  async call(path: string, params: Record<string, string>): Promise<Body> {
    if (this.budget <= 0) {
      throw new Error('Withings request budget for this run is used up; the sync resumes where it stopped next time');
    }
    this.budget--;
    let res = await post(this.ctx, path, params, await this.tokens.get());
    if (res.status === STATUS_INVALID_TOKEN) {
      res = await post(this.ctx, path, params, await this.tokens.get(true));
      if (res.status === STATUS_INVALID_TOKEN) throw new Error('Withings rejected the saved token; connect again');
    }
    if (res.status === STATUS_RATE_LIMITED) throw rateLimited();
    if (res.status !== STATUS_OK) {
      throw new Error(`Withings: ${res.error ?? 'request failed'} (status ${res.status}, ${params.action})`);
    }
    return res.body;
  }

  private store(kind: string, items: unknown, idOf: (item: Item) => unknown) {
    const fetchedAt = this.ctx.now();
    for (const item of Array.isArray(items) ? (items as Item[]) : []) {
      upsertRaw(this.db, { source: SOURCE, kind, vendorId: String(idOf(item)), payload: item, fetchedAt });
    }
  }

  /** Page through one incremental stream, saving the cursor with each page. */
  async paged(s: PagedStream): Promise<void> {
    const saved = readCursor<PagedCursor>(this.db, SOURCE, s.stream) ?? { since: 0 };
    const nowS = Math.floor(this.ctx.now().getTime() / 1000);
    // A pass interrupted part way keeps its start; a new pass starts now (less the overlap).
    const pendingSince = saved.pendingSince ?? nowS - LASTUPDATE_OVERLAP_S;
    let offset = saved.offset;
    for (;;) {
      const params: Record<string, string> = { action: s.action, ...s.params(saved.since, nowS) };
      if (offset !== undefined) params.offset = String(offset);
      const body = await this.call(s.path, params);
      const more = Boolean(body.more) && body.offset !== undefined;
      offset = more ? Number(body.offset) : undefined;
      const cursor: PagedCursor = more ? { since: saved.since, offset, pendingSince } : { since: pendingSince };
      this.db.transaction(() => {
        this.store(s.kind, s.items(body), s.idOf);
        writeCursor(this.db, SOURCE, s.stream, cursor);
      })();
      if (!more) return;
    }
  }

  /**
   * Once a day (reconcileDue), read the stream's recent range, then its next sweep window, each
   * through readRange. A range read whole stamps its part of the cursor in the same transaction as
   * its proof; one stopped by the budget floor leaves it, so the stream stays due. A stream with
   * nothing stored has nothing to hide and reads nothing.
   */
  async reconcile(s: PagedStream): Promise<void> {
    const now = this.ctx.now();
    const key = `reconcile:${s.stream}`;
    const saved = readCursor<ReconcileCursor>(this.db, SOURCE, key) ?? {};
    if (!reconcileDue(saved.reconciledAt, now)) return;
    const earliest = this.earliestDay(s);
    if (!earliest) return;
    const today = isoDate(now);
    const recentFrom = addDays(today, -RECONCILE_RECENT_DAYS);
    const recent: ReconcileCursor = { ...saved, reconciledAt: now.toISOString() };
    if (!(await this.readRange(s, recentFrom, today, recent))) return;

    const to = recent.sweepTo ?? addDays(recentFrom, -1);
    if (to < earliest) return;
    const from = maxDate(earliest, addDays(to, 1 - RECONCILE_SWEEP_DAYS));
    const { sweepTo: _, ...restart } = recent;
    await this.readRange(s, from, to, from <= earliest ? restart : { ...recent, sweepTo: addDays(from, -1) });
  }

  /** The earliest UTC date any stored record of the stream is filed under. */
  private earliestDay(s: PagedStream): string | null {
    let earliest: string | null = null;
    for (const { payload } of this.db
      .query<{ payload: string }, [string, string]>('SELECT payload FROM raw_records WHERE source = ? AND kind = ?')
      .iterate(SOURCE, s.kind)) {
      const day = s.reconcile.day(JSON.parse(payload) as Item);
      if (day !== null && (earliest === null || day < earliest)) earliest = day;
    }
    return earliest;
  }

  /**
   * Read the stream's records dated `from` to `to`, every page, storing them as received. The
   * request asks a day more at each end, so neither Withings' boundaries nor its local dates can
   * leave out a record filed inside. Reaching the last page is the proof: in its transaction the
   * stored records filed inside that it did not list are marked gone at the source (when it listed
   * something), listed ones unmarked, and `cursor` written. Returns false, proving nothing, when the
   * budget falls to RECONCILE_KEEP_BUDGET first; a failed call throws, also proving nothing.
   */
  private async readRange(s: PagedStream, from: string, to: string, cursor: ReconcileCursor): Promise<boolean> {
    const now = this.ctx.now();
    const listed = new Set<string>();
    const within = (p: unknown) => {
      const day = s.reconcile.day(p as Item);
      return day !== null && day >= from && day <= to;
    };
    let offset: number | undefined;
    for (;;) {
      if (this.budgetLeft <= RECONCILE_KEEP_BUDGET) return false;
      const params: Record<string, string> = { action: s.action, ...s.reconcile.range(addDays(from, -1), addDays(to, 1)) };
      if (offset !== undefined) params.offset = String(offset);
      const body = await this.call(s.path, params);
      const items = s.items(body);
      for (const item of Array.isArray(items) ? (items as Item[]) : []) listed.add(String(s.idOf(item)));
      const more = Boolean(body.more) && body.offset !== undefined;
      offset = more ? Number(body.offset) : undefined;
      this.db.transaction(() => {
        this.store(s.kind, items, s.idOf);
        if (more) return;
        if (listed.size > 0) {
          reconcileGone(this.db, { source: SOURCE, kind: s.reconcile.gone, stream: s.kind, listed, at: now, within });
        }
        writeCursor(this.db, SOURCE, `reconcile:${s.stream}`, cursor);
      })();
      if (!more) return true;
    }
  }

  /** The person's devices: one call, no paging. */
  async devices(): Promise<void> {
    const body = await this.call('/v2/user', { action: 'getdevice' });
    this.store('device', body.devices, (d) => d.deviceid ?? d.hash_deviceid);
  }

  /** The ECG signal behind each heart record that has one, fetched once. */
  async heartSignals(): Promise<void> {
    const pending = this.db
      .query<{ signalid: number | string }, []>(
        `SELECT json_extract(h.payload, '$.ecg.signalid') AS signalid FROM raw_records h
         WHERE h.source = '${SOURCE}' AND h.kind = 'heart_record'
           AND json_extract(h.payload, '$.ecg.signalid') IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM raw_records s WHERE s.source = h.source AND s.kind = 'heart_signal'
                           AND s.vendor_id = CAST(json_extract(h.payload, '$.ecg.signalid') AS TEXT))`,
      )
      .all();
    for (const { signalid } of pending) {
      const body = await this.call('/v2/heart', { action: 'get', signalid: String(signalid) });
      this.store('heart_signal', [body], () => signalid);
    }
  }

  /**
   * Walk the days that have a daily summary, one 24-hour window per stream per day,
   * with whatever budget the incremental streams left. Running out is not a failure.
   */
  async windows(): Promise<SyncOutcome> {
    const earliest = this.db
      .query<{ first: string | null }, []>(
        `SELECT MIN(json_extract(payload, '$.date')) AS first FROM raw_records
         WHERE source = '${SOURCE}' AND kind IN ('activity_day', 'sleep_summary')`,
      )
      .get()?.first;
    if (!earliest) return { message: null };
    const today = isoDate(this.ctx.now());
    const saved = readCursor<WindowCursor>(this.db, SOURCE, 'history');
    const refetchFrom = addDays(today, -WINDOW_REFETCH_DAYS);
    let day = saved ? minDate(saved.next, refetchFrom) : earliest;
    if (day < earliest) day = earliest;
    for (; day <= today; day = addDays(day, 1)) {
      if (this.budgetLeft < WINDOW_STREAMS.length) {
        return { message: `history backfill: ${daysBetween(day, today) + 1} days left` };
      }
      const startS = Date.parse(`${day}T00:00:00Z`) / 1000;
      const fetched: { kind: string; body: Body }[] = [];
      for (const w of WINDOW_STREAMS) {
        const body = await this.call(w.path, {
          action: w.action,
          startdate: String(startS),
          enddate: String(startS + 86_400),
          data_fields: w.data_fields,
        });
        fetched.push({ kind: w.kind, body });
      }
      this.db.transaction(() => {
        for (const { kind, body } of fetched) if (hasData(body.series)) this.store(kind, [body], () => day);
        writeCursor(this.db, SOURCE, 'history', { next: addDays(day, 1) } satisfies WindowCursor);
      })();
    }
    return { message: null };
  }
}

/**
 * Rebuild Withings' body measures and daily figures from its live raw records (liveRaw: a record
 * marked gone at the source builds nothing); idempotent. Its body_measures and daily_scores rows
 * are replaced whole, so a group edited in Withings holds exactly its new measures, and a gone
 * record's rows leave and come back with it. Objectives (category 2) stay raw only. A night with
 * several summaries keeps the longest sleep's score; a day with several devices keeps the most
 * steps, never their sum.
 */
function normalize(db: Database): void {
  const raw = (kind: string) => liveRaw(db, SOURCE, kind) as Item[];
  db.transaction(() => {
    db.query('DELETE FROM body_measures WHERE source = ?').run(SOURCE);
    for (const group of raw('measure_group')) if (Number(group.category) === CATEGORY_MEASURE) insertMeasureGroup(db, group);

    const days = new Map<string, DailyScores>();
    const on = (day: string): DailyScores => {
      const row = days.get(day) ?? { day };
      days.set(day, row);
      return row;
    };
    const sleepLength = new Map<string, number>();
    for (const s of raw('sleep_summary')) {
      if (typeof s.date !== 'string') continue;
      const data = (s.data ?? {}) as Item;
      const length = num(data.total_sleep_time) ?? -1;
      const kept = sleepLength.get(s.date);
      if (kept === undefined || length > kept) {
        sleepLength.set(s.date, length);
        on(s.date).sleep = num(data.sleep_score);
      }
    }
    for (const a of raw('activity_day')) {
      if (typeof a.date !== 'string') continue;
      const value = num(a.steps);
      const row = on(a.date);
      const kept = row.steps ?? null;
      row.steps = kept === null || (value !== null && value > kept) ? value : kept;
    }
    replaceDailyScores(db, SOURCE, [...days.values()]);
  })();
}

/** Insert one measure group's readings into body_measures. */
function insertMeasureGroup(db: Database, group: Item): void {
  const groupId = String(group.grpid);
  const measuredAt = new Date(Number(group.date) * 1000).toISOString();
  const insert = db.query(
    'INSERT INTO body_measures (source, group_id, type, measured_at, value, unit) VALUES (?, ?, ?, ?, ?, ?)',
  );
  for (const m of (group.measures as Item[] | undefined) ?? []) {
    insert.run(SOURCE, groupId, Number(m.type), measuredAt, Number(m.value), Number(m.unit));
  }
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function hasData(series: unknown): boolean {
  if (Array.isArray(series)) return series.length > 0;
  return typeof series === 'object' && series !== null && Object.keys(series).length > 0;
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

function maxDate(a: string, b: string): string {
  return a > b ? a : b;
}

function unixDay(date: string): number {
  return Date.parse(`${date}T00:00:00Z`) / 1000;
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}
