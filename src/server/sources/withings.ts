import type { Database } from 'bun:sqlite';
import { readCursor, upsertRaw, writeCursor } from '../db';
import type { SourceAdapter, SourceContext, SyncOutcome } from './index';

// ---- Constants (Withings public API: developer.withings.com/api-reference) ----
const AUTH_URL = 'https://account.withings.com/oauth2_user/authorize2';
const API_BASE = 'https://wbsapi.withings.net';
/** Every scope, asked for once at connect: adding one later means approving again. */
export const SCOPES = 'user.info,user.metrics,user.activity,user.sleepevents';
/** Data calls per sync run, under Withings' limit of about 120 a minute. */
export const REQUEST_BUDGET_PER_RUN = 100;
/** Refresh the access token (3 hours) this long before it expires. */
const REFRESH_MARGIN_MS = 5 * 60_000;
/** Each incremental pass starts this far before the previous one, so nothing slips between runs. */
const LASTUPDATE_OVERLAP_S = 60;
/** History windows (intraday, sleep series) are re-fetched this many days back for late uploads. */
const WINDOW_REFETCH_DAYS = 2;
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
 */
type PagedStream = {
  stream: string;
  path: string;
  action: string;
  kind: string;
  params: (since: number, nowS: number) => Record<string, string>;
  items: (body: Body) => unknown;
  idOf: (item: Item) => unknown;
  normalize?: (db: Database, item: Item) => void;
};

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
    normalize: normalizeMeasureGroup,
  },
  {
    stream: 'activity',
    path: '/v2/measure',
    action: 'getactivity',
    kind: 'activity_day',
    params: (since) => ({ lastupdate: String(since), data_fields: DATA_FIELDS.activity }),
    items: (b) => b.activities,
    idOf: (a) => `${a.date}:${a.hash_deviceid ?? ''}`,
  },
  {
    stream: 'workouts',
    path: '/v2/measure',
    action: 'getworkouts',
    kind: 'workout',
    params: (since) => ({ lastupdate: String(since), data_fields: DATA_FIELDS.workouts }),
    items: (b) => b.series,
    idOf: (w) => w.id,
  },
  {
    stream: 'sleep_summary',
    path: '/v2/sleep',
    action: 'getsummary',
    kind: 'sleep_summary',
    params: (since) => ({ lastupdate: String(since), data_fields: DATA_FIELDS.sleepSummary }),
    items: (b) => b.series,
    idOf: (s) => s.id,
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

export const withingsAdapter: SourceAdapter = {
  id: SOURCE,
  requiredEnv: Object.values(ENV),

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
    const now = ctx.now();
    ctx.db
      .query(
        `INSERT INTO connections (source, connected_at, access_token, refresh_token, expires_at, vendor_user_id, scope)
         VALUES ($source, $connectedAt, $access, $refresh, $expiresAt, $userId, $scope)
         ON CONFLICT (source) DO UPDATE SET connected_at = excluded.connected_at,
           access_token = excluded.access_token, refresh_token = excluded.refresh_token,
           expires_at = excluded.expires_at, vendor_user_id = excluded.vendor_user_id, scope = excluded.scope`,
      )
      .run({
        source: SOURCE,
        connectedAt: now.toISOString(),
        access: String(body.access_token),
        refresh: String(body.refresh_token),
        expiresAt: expiresAt(now, body),
        userId: body.userid === undefined ? null : String(body.userid),
        scope: body.scope === undefined ? null : String(body.scope),
      });
  },

  async sync(ctx) {
    const run = new Run(ctx);
    for (const stream of PAGED_STREAMS) await run.paged(stream);
    await run.devices();
    await run.heartSignals();
    return run.windows();
  },
};

function env(ctx: SourceContext, name: string): string {
  return ctx.env[name] ?? '';
}

function expiresAt(now: Date, body: Body): string {
  return new Date(now.getTime() + Number(body.expires_in) * 1000).toISOString();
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
  private token: string | null = null;

  constructor(private readonly ctx: SourceContext) {}

  private get db(): Database {
    return this.ctx.db;
  }

  /**
   * A usable access token, refreshing it when it is due (or `force`). Withings rotates the
   * refresh token on every refresh, so the new pair is saved before it is used.
   */
  private async accessToken(force = false): Promise<string> {
    if (this.token && !force) return this.token;
    const row = this.db
      .query<{ access_token: string | null; refresh_token: string | null; expires_at: string | null }, [string]>(
        'SELECT access_token, refresh_token, expires_at FROM connections WHERE source = ?',
      )
      .get(SOURCE);
    if (!row?.access_token || !row.refresh_token) throw new Error('Withings has no saved token; connect again');
    const now = this.ctx.now();
    const due = !row.expires_at || Date.parse(row.expires_at) - REFRESH_MARGIN_MS <= now.getTime();
    if (!force && !due) return (this.token = row.access_token);
    const { status, body } = await requestToken(this.ctx, {
      grant_type: 'refresh_token',
      refresh_token: row.refresh_token,
    });
    if (status === STATUS_RATE_LIMITED) throw rateLimited();
    if (status !== STATUS_OK) throw new Error(`Withings rejected the saved token; connect again (status ${status})`);
    this.db
      .query('UPDATE connections SET access_token = ?, refresh_token = ?, expires_at = ? WHERE source = ?')
      .run(String(body.access_token), String(body.refresh_token), expiresAt(now, body), SOURCE);
    return (this.token = String(body.access_token));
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
    let res = await post(this.ctx, path, params, await this.accessToken());
    if (res.status === STATUS_INVALID_TOKEN) {
      res = await post(this.ctx, path, params, await this.accessToken(true));
      if (res.status === STATUS_INVALID_TOKEN) throw new Error('Withings rejected the saved token; connect again');
    }
    if (res.status === STATUS_RATE_LIMITED) throw rateLimited();
    if (res.status !== STATUS_OK) {
      throw new Error(`Withings: ${res.error ?? 'request failed'} (status ${res.status}, ${params.action})`);
    }
    return res.body;
  }

  private store(kind: string, items: unknown, idOf: (item: Item) => unknown, normalize?: PagedStream['normalize']) {
    const fetchedAt = this.ctx.now();
    for (const item of Array.isArray(items) ? (items as Item[]) : []) {
      upsertRaw(this.db, { source: SOURCE, kind, vendorId: String(idOf(item)), payload: item, fetchedAt });
      normalize?.(this.db, item);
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
        this.store(s.kind, s.items(body), s.idOf, s.normalize);
        writeCursor(this.db, SOURCE, s.stream, cursor);
      })();
      if (!more) return;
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

/** Replace a group's normalized measures with what it holds now. Objectives stay raw only. */
function normalizeMeasureGroup(db: Database, group: Item): void {
  const groupId = String(group.grpid);
  db.query('DELETE FROM body_measures WHERE source = ? AND group_id = ?').run(SOURCE, groupId);
  if (Number(group.category) !== CATEGORY_MEASURE) return;
  const measuredAt = new Date(Number(group.date) * 1000).toISOString();
  const insert = db.query(
    'INSERT INTO body_measures (source, group_id, type, measured_at, value, unit) VALUES (?, ?, ?, ?, ?, ?)',
  );
  for (const m of (group.measures as Item[] | undefined) ?? []) {
    insert.run(SOURCE, groupId, Number(m.type), measuredAt, Number(m.value), Number(m.unit));
  }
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

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}
