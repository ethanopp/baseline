/**
 * A fake Withings for tests: the token endpoint and every data endpoint the adapter calls,
 * in memory, with the same `{status, body, error}` envelope. No test talks to the real one.
 */

/** Every fixture is dated on or before this moment (2026-06-01T08:00:00Z). */
export const FAKE_BASE_S = Date.UTC(2026, 5, 1, 8) / 1000;
const DAY_S = 86_400;

export type FakeWithingsOptions = {
  /** The fake's clock, used to stamp new and modified records. Default: real time. */
  now?: () => Date;
  /** Items per page on paged endpoints. */
  pageSize?: number;
  /** Days of daily activity, ending on the base date. */
  activityDays?: number;
  /** After this many data calls, every data call answers 601 (too many requests). */
  rateLimitAfter?: number;
  /** Refuse every token. */
  rejectTokens?: boolean;
  /** An authorization code the token endpoint refuses. */
  denyCode?: string;
};

type Item = Record<string, unknown>;
export type FakeKind = 'measure' | 'activity' | 'workout' | 'sleep' | 'heart';
const LISTS = {
  measure: 'measuregrps',
  activity: 'activities',
  workout: 'workouts',
  sleep: 'sleepSummaries',
  heart: 'heart',
} as const;
export type FakeCall = { path: string; action: string; params: Record<string, string> };

export function fakeWithings(opts: FakeWithingsOptions = {}) {
  const now = opts.now ?? (() => new Date());
  const nowS = () => Math.floor(now().getTime() / 1000);
  const dateOf = (s: number) => new Date(s * 1000).toISOString().slice(0, 10);

  let issued = 0;
  const state = {
    calls: [] as FakeCall[],
    dataCalls: 0,
    /** Items per page on paged endpoints; a test may change it between runs. */
    pageSize: opts.pageSize ?? 10,
    rateLimitAfter: opts.rateLimitAfter,
    /** Data calls this matches fail with status 503, as a Withings outage would answer. */
    failWhen: undefined as ((call: FakeCall) => boolean) | undefined,
    rejectTokens: opts.rejectTokens ?? false,
    accessToken: '',
    refreshToken: '',
    usedRefreshTokens: [] as string[],
    measuregrps: [] as Item[],
    activities: [] as Item[],
    workouts: [] as Item[],
    sleepSummaries: [] as Item[],
    heart: [] as Item[],
    signals: { 555: { signal: [12, -4, 30], sampling_frequency: 500, wearposition: 1 } } as Record<string, Item>,
    devices: [{ deviceid: 'scale-1', hash_deviceid: 'scale-1', type: 'Scale', model: 'Body+' }] as Item[],
  };

  let nextGrpId = 1000;
  const group = (date: number, measures: Item[], category = 1): Item => ({
    grpid: nextGrpId++,
    attrib: 0,
    date,
    created: date,
    modified: date + 3600,
    category,
    deviceid: 'scale-1',
    measures,
  });
  const weight = (grams: number): Item => ({ value: grams, type: 1, unit: -3, algo: 0, fm: 1 });

  // 36 daily weigh-ins, newest first; the newest also has fat, muscle and bone.
  for (let i = 0; i < 36; i++) {
    const measures = [weight(80_000 - i * 100)];
    if (i === 0) {
      measures.push(
        { value: 215, type: 6, unit: -1 },
        { value: 17200, type: 8, unit: -3 },
        { value: 59800, type: 76, unit: -3 },
        { value: 3100, type: 88, unit: -3 },
      );
    }
    state.measuregrps.push(group(FAKE_BASE_S - i * DAY_S, measures));
  }
  // An objective (category 2), dated after every reading: stored raw, never shown as a weight.
  state.measuregrps.push(group(FAKE_BASE_S + DAY_S, [weight(70_000)], 2));

  const activityDays = opts.activityDays ?? 3;
  for (let i = 0; i < activityDays; i++) {
    state.activities.push({
      date: dateOf(FAKE_BASE_S - i * DAY_S),
      timezone: 'UTC',
      hash_deviceid: 'tracker-1',
      steps: 8000 + i,
      distance: 6100 + i,
      hr_average: 70,
      modified: FAKE_BASE_S,
    });
  }
  state.workouts.push({
    id: 42,
    category: 1,
    startdate: FAKE_BASE_S - 7200,
    enddate: FAKE_BASE_S - 5400,
    date: dateOf(FAKE_BASE_S),
    data: { calories: 210, hr_average: 128 },
    modified: FAKE_BASE_S,
  });
  for (const i of [0, 1]) {
    state.sleepSummaries.push({
      id: 700 + i,
      date: dateOf(FAKE_BASE_S - i * DAY_S),
      startdate: FAKE_BASE_S - i * DAY_S - 8 * 3600,
      enddate: FAKE_BASE_S - i * DAY_S,
      data: { total_sleep_time: 25_000, sleep_score: 80 + i },
      modified: FAKE_BASE_S,
    });
  }
  state.heart.push(
    { deviceid: 'bpm-1', ecg: { signalid: 555, afib: 0 }, heart_rate: 61, timestamp: FAKE_BASE_S - 3600 },
    { deviceid: 'bpm-1', bloodpressure: { systole: 120, diastole: 80 }, heart_rate: 64, timestamp: FAKE_BASE_S - 7200 },
    // Years old: only a request for the full history finds it.
    { deviceid: 'bpm-1', heart_rate: 58, timestamp: Date.UTC(2019, 0, 15) / 1000 },
  );

  const issueTokens = () => {
    issued++;
    state.accessToken = `access-${issued}`;
    state.refreshToken = `refresh-${issued}`;
    return {
      userid: 31337,
      access_token: state.accessToken,
      refresh_token: state.refreshToken,
      expires_in: 10800,
      scope: 'user.info,user.metrics,user.activity,user.sleepevents',
      token_type: 'Bearer',
    };
  };

  const page = (items: Item[], key: string, params: Record<string, string>) => {
    const offset = Number(params.offset ?? 0);
    const { pageSize } = state;
    const slice = items.slice(offset, offset + pageSize);
    const more = offset + pageSize < items.length;
    return { [key]: slice, more, offset: more ? offset + pageSize : 0 };
  };
  // A request with `lastupdate` lists what changed since; one with dates lists what is dated in them
  // (`startdate`/`enddate` in unix seconds, `startdateymd`/`enddateymd` inclusive). Deleted items are in neither.
  const modifiedAfter = (items: Item[], params: Record<string, string>) =>
    items.filter((i) => params.lastupdate === undefined || Number(i.modified) > Number(params.lastupdate));
  const inUnixRange = (items: Item[], p: Record<string, string>, at: string) =>
    p.startdate === undefined
      ? items
      : items.filter((i) => Number(i[at]) >= Number(p.startdate) && Number(i[at]) <= Number(p.enddate));
  const inYmdRange = (items: Item[], p: Record<string, string>) =>
    p.startdateymd === undefined
      ? items
      : items.filter((i) => String(i.date) >= String(p.startdateymd) && String(i.date) <= String(p.enddateymd));
  const listed = (items: Item[], p: Record<string, string>) => inYmdRange(modifiedAfter(items, p), p);
  const daysWith = (items: Item[]) => new Set(items.map((i) => String(i.date)));

  const data: Record<string, (p: Record<string, string>) => unknown> = {
    '/measure getmeas': (p) =>
      page(narrowMeasures(inUnixRange(modifiedAfter(state.measuregrps, p), p, 'date'), p), 'measuregrps', p),
    '/v2/measure getactivity': (p) =>
      page(
        listed(state.activities, p).map((a) => onlyFields(a, p, ACTIVITY_FIELDS)),
        'activities',
        p,
      ),
    '/v2/measure getworkouts': (p) => page(listed(state.workouts, p).map((w) => withDataFields(w, p)), 'series', p),
    '/v2/sleep getsummary': (p) => page(listed(state.sleepSummaries, p).map((s) => withDataFields(s, p)), 'series', p),
    '/v2/heart list': (p) => page(inUnixRange(state.heart, p, 'timestamp'), 'series', p),
    '/v2/heart get': (p) => state.signals[p.signalid ?? ''] ?? {},
    '/v2/user getdevice': () => ({ devices: state.devices }),
    '/v2/measure getintradayactivity': (p) => {
      const day = dateOf(Number(p.startdate));
      const sample = onlyFields({ steps: 12, heart_rate: 66 }, p, ['steps', 'heart_rate']);
      return { series: daysWith(state.activities).has(day) ? { [p.startdate ?? '']: sample } : {} };
    },
    '/v2/sleep get': (p) => {
      const day = dateOf(Number(p.startdate));
      return {
        series: daysWith(state.sleepSummaries).has(day)
          ? [
              onlyFields(
                { startdate: Number(p.startdate), enddate: Number(p.startdate) + 600, state: 1, hr: { 0: 52 }, rr: { 0: 14 } },
                p,
                ['hr', 'rr'],
              ),
            ]
          : [],
      };
    },
  };

  // Withings returns only what a request asks for: the measure types and category sent, and the
  // data_fields listed (without data_fields, only the first field), so a narrowed request loses data here too.
  const ACTIVITY_FIELDS = ['steps', 'distance', 'hr_average'];
  const requested = (p: Record<string, string>, all: string[]) =>
    p.data_fields === undefined ? all.slice(0, 1) : p.data_fields.split(',');
  const onlyFields = (item: Item, p: Record<string, string>, fields: string[]): Item => {
    const keep = requested(p, fields);
    return Object.fromEntries(Object.entries(item).filter(([k]) => !fields.includes(k) || keep.includes(k)));
  };
  const withDataFields = (item: Item, p: Record<string, string>): Item => {
    const data = item.data as Item;
    return { ...item, data: onlyFields(data, p, Object.keys(data)) };
  };
  const narrowMeasures = (groups: Item[], p: Record<string, string>): Item[] => {
    const types = (p.meastypes ?? p.meastype)?.split(',').map(Number);
    return groups
      .filter((g) => p.category === undefined || g.category === Number(p.category))
      .map((g) => (types ? { ...g, measures: (g.measures as Item[]).filter((m) => types.includes(Number(m.type))) } : g))
      .filter((g) => (g.measures as Item[]).length > 0);
  };

  const reply = (status: number, body: unknown = {}, error?: string) =>
    new Response(JSON.stringify({ status, body, ...(error ? { error } : {}) }), {
      headers: { 'content-type': 'application/json' },
    });

  const fakeFetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin !== 'https://wbsapi.withings.net') throw new Error(`fake Withings: unexpected ${url}`);
    const params = Object.fromEntries(new URLSearchParams(String(init?.body ?? '')));
    const path = url.pathname;
    const action = params.action ?? '';
    state.calls.push({ path, action, params });

    if (path === '/v2/oauth2' && action === 'requesttoken') {
      if (params.client_id !== 'fake-client-id' || params.client_secret !== 'fake-client-secret') {
        return reply(503, {}, 'invalid client');
      }
      if (params.grant_type === 'authorization_code') {
        if (!params.code || params.code === opts.denyCode) return reply(503, {}, 'invalid code');
        return reply(0, issueTokens());
      }
      if (params.grant_type === 'refresh_token') {
        if (state.rejectTokens || params.refresh_token !== state.refreshToken) {
          return reply(503, {}, 'invalid refresh_token');
        }
        state.usedRefreshTokens.push(state.refreshToken);
        return reply(0, issueTokens());
      }
      return reply(503, {}, 'invalid params');
    }

    const handler = data[`${path} ${action}`];
    if (!handler) return reply(2554, {}, 'unknown action');
    state.dataCalls++;
    const auth = new Headers(init?.headers).get('authorization');
    if (state.rejectTokens || auth !== `Bearer ${state.accessToken}`) return reply(401, {}, 'invalid_token');
    if (state.rateLimitAfter !== undefined && state.dataCalls > state.rateLimitAfter) {
      return reply(601, {}, 'too many requests');
    }
    if (state.failWhen?.({ path, action, params })) return reply(503, {}, 'fake failure');
    return reply(0, handler(params));
  };

  return {
    fetch: fakeFetch as typeof fetch,
    state,
    /** A new weigh-in now, as a scale upload would add it. Returns its group id. */
    addMeasure(grams: number): number {
      const at = nowS();
      const g = group(at, [weight(grams)]);
      g.modified = at;
      state.measuregrps.push(g);
      return Number(g.grpid);
    },
    /** Change an existing group's measures, as an edit in the Withings app would. */
    modifyGroup(grpid: number, measures: Item[]): void {
      const g = state.measuregrps.find((m) => m.grpid === grpid);
      if (!g) throw new Error(`fake Withings: no group ${grpid}`);
      g.measures = measures;
      g.modified = nowS();
    },
    /** Delete the first record `match` accepts in Withings: no read lists it any more. Returns it, for `restore`. */
    remove(kind: FakeKind, match: (item: Item) => boolean): Item {
      const list = state[LISTS[kind]];
      const i = list.findIndex(match);
      if (i < 0) throw new Error(`fake Withings: no such ${kind}`);
      return list.splice(i, 1)[0] as Item;
    },
    /** Put a removed record back, with its `modified` unchanged, so only a range read lists it again. */
    restore(kind: FakeKind, item: Item): void {
      state[LISTS[kind]].push(item);
    },
    /** Withings stops accepting the current access token early; the refresh token still works. */
    expireAccessToken(): void {
      state.accessToken = `revoked-${issued}`;
    },
    /** Data calls of one action, in order. */
    callsOf(action: string): FakeCall[] {
      return state.calls.filter((c) => c.action === action);
    },
  };
}

/** The variables that turn Withings on, with the values the fake accepts. */
export const FAKE_WITHINGS_ENV = {
  WITHINGS_CLIENT_ID: 'fake-client-id',
  WITHINGS_CLIENT_SECRET: 'fake-client-secret',
  WITHINGS_REDIRECT_URI: 'https://baseline.home.example/api/sources/withings/callback',
};
