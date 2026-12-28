/**
 * A fake Oura for tests: the OAuth token endpoint and every v2 usercollection endpoint the
 * adapter calls, in memory, with Oura's shapes (`{data, next_token}`, workout times local with
 * an offset, heart-rate timestamps in UTC). No test talks to the real one.
 */

export type FakeOuraOptions = {
  /** Items per page on paged endpoints. */
  pageSize?: number;
  /** After this many data calls, every data call answers 429 with Retry-After. */
  rateLimitAfter?: number;
  /** Refuse every token. */
  rejectTokens?: boolean;
  /** An authorization code the token endpoint refuses. */
  denyCode?: string;
  /** Every data call answers this HTTP status. */
  failWith?: number;
  /** Endpoints Oura refuses, and how (401 or 403), as for a data type unticked at consent. */
  refuse?: Record<string, 401 | 403>;
};

type Item = Record<string, unknown>;
export type FakeOuraCall = { endpoint: string; params: Record<string, string> };

/** The newest daily document's day; the 40 days of daily scores end here. */
export const FAKE_OURA_LAST_DAY = '2026-06-01';
const DAILY_DAYS = 40;

const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** A heart-rate sample as Oura sends it: UTC timestamp with an offset, plus the unix seconds. */
const sample = (iso: string, bpm: number, source = 'workout'): Item => ({
  timestamp: new Date(iso).toISOString().replace('.000Z', '+00:00'),
  timestamp_unix: Date.parse(iso) / 1000,
  bpm,
  source,
});

export function fakeOura(opts: FakeOuraOptions = {}) {
  const pageSize = opts.pageSize ?? 10;
  let issued = 0;

  const state = {
    calls: [] as FakeOuraCall[],
    dataCalls: 0,
    rateLimitAfter: opts.rateLimitAfter,
    rejectTokens: opts.rejectTokens ?? false,
    failWith: opts.failWith,
    /** Data calls to `endpoint` with this next_token (null: the first page) answer `status`. */
    failPage: undefined as { endpoint: string; token: string | null; status: number } | undefined,
    accessToken: '',
    refreshToken: '',
    usedRefreshTokens: [] as string[],
    /** Date-range collections, by endpoint. */
    collections: {} as Record<string, Item[]>,
    heartrate: [] as Item[],
    battery: [] as Item[],
    ringConfigurations: [{ id: 'ring-1', color: 'silver', design: 'heritage', hardware_type: 'gen3', size: 9 }] as Item[],
    personalInfo: { id: 'user-1', age: 41, weight: 80.5, height: 1.8, biological_sex: 'male', email: 'owner@example.com' },
  };

  const daily = (endpoint: string, extra: (i: number) => Item) => {
    state.collections[endpoint] = Array.from({ length: DAILY_DAYS }, (_, i) => {
      const day = addDays(FAKE_OURA_LAST_DAY, -i);
      return { id: `${endpoint}-${day}`, day, timestamp: `${day}T00:00:00+00:00`, ...extra(i) };
    });
  };
  daily('daily_sleep', (i) => ({ score: 80 - (i % 10), contributors: { deep_sleep: 70 } }));
  daily('daily_readiness', (i) => ({ score: 70 + (i % 10), temperature_deviation: 0.1 }));
  daily('daily_activity', (i) => ({ score: 60 + (i % 20), steps: 8000 + i, active_calories: 400 }));
  // Each night's main sleep period, with its resting heart rate and HRV.
  daily('sleep', (i) => ({
    type: 'long_sleep',
    lowest_heart_rate: 52 + (i % 5),
    average_hrv: 40 + (i % 8),
    total_sleep_duration: 27_000,
  }));
  // On the newest day, a shorter second long sleep and a longer nap, both lower: neither is that night's.
  state.collections.sleep?.push({
    id: `sleep-${FAKE_OURA_LAST_DAY}-short`,
    day: FAKE_OURA_LAST_DAY,
    timestamp: `${FAKE_OURA_LAST_DAY}T05:00:00+00:00`,
    type: 'long_sleep',
    lowest_heart_rate: 48,
    average_hrv: 60,
    total_sleep_duration: 10_800,
  }, {
    id: `sleep-${FAKE_OURA_LAST_DAY}-nap`,
    day: FAKE_OURA_LAST_DAY,
    timestamp: `${FAKE_OURA_LAST_DAY}T15:00:00+00:00`,
    type: 'late_nap',
    lowest_heart_rate: 45,
    average_hrv: 70,
    // Longer than the night's long sleep, so only its type keeps it out.
    total_sleep_duration: 40_000,
  });

  state.collections.workout = [
    {
      // 11:00–11:45 UTC; samples every 5 minutes inside, and one just after.
      id: 'w-run',
      activity: 'running',
      calories: 420,
      day: '2026-05-30',
      distance: 7400,
      start_datetime: '2026-05-30T07:00:00.000-04:00',
      end_datetime: '2026-05-30T07:45:00.000-04:00',
      intensity: 'hard',
      label: null,
      source: 'manual',
    },
    {
      // 23:40–00:30 UTC: spans two UTC dates, so its samples come from two days' rows.
      id: 'w-lift',
      activity: 'strength_training',
      calories: 250,
      day: '2026-05-31',
      distance: null,
      start_datetime: '2026-05-31T19:40:00.000-04:00',
      end_datetime: '2026-05-31T20:30:00.000-04:00',
      intensity: 'moderate',
      label: 'Upper body',
      source: 'manual',
    },
    {
      // No heart-rate samples at all: its heart rate stays empty.
      id: 'w-yoga',
      activity: 'yoga',
      calories: 90,
      day: '2026-05-20',
      distance: null,
      start_datetime: '2026-05-20T06:00:00.000-04:00',
      end_datetime: '2026-05-20T06:30:00.000-04:00',
      intensity: 'easy',
      label: null,
      source: 'manual',
    },
  ];
  for (const endpoint of [
    'daily_spo2',
    'daily_stress',
    'daily_resilience',
    'daily_cardiovascular_age',
    // No vo2_max value, as the owner's account so far; a test sets documents with one.
    'vO2_max',
    'sleep_time',
    'session',
    'tag',
    'enhanced_tag',
    'rest_mode_period',
  ]) {
    state.collections[endpoint] = [{ id: `${endpoint}-1`, day: '2026-05-28' }];
  }

  // The run: 120..160 bpm every 5 minutes from 11:00 to 11:45 UTC, then 190 at 11:50 (outside).
  for (let m = 0; m <= 45; m += 5) {
    state.heartrate.push(sample(`2026-05-30T11:${String(m).padStart(2, '0')}:00Z`, 120 + Math.round((m / 45) * 40)));
  }
  state.heartrate.push(sample('2026-05-30T11:50:00Z', 190, 'awake'));
  // The lift: 100 and 110 before UTC midnight, 130 after.
  state.heartrate.push(sample('2026-05-31T23:45:00Z', 100), sample('2026-05-31T23:55:00Z', 110));
  state.heartrate.push(sample('2026-06-01T00:20:00Z', 130));
  // Resting samples on an older day, so the walk covers more than one window.
  state.heartrate.push(sample('2026-04-25T03:00:00Z', 52, 'rest'));

  state.battery.push(
    { timestamp: '2026-05-30T10:00:00+00:00', timestamp_unix: Date.parse('2026-05-30T10:00:00Z') / 1000, level: 80, charging: false },
  );

  const issueTokens = () => {
    issued++;
    state.accessToken = `oura-access-${issued}`;
    state.refreshToken = `oura-refresh-${issued}`;
    return {
      access_token: state.accessToken,
      refresh_token: state.refreshToken,
      expires_in: 86_400,
      // As documented, the response does not say which scopes were granted.
      token_type: 'bearer',
    };
  };

  const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

  /** next_token is an opaque string to the client; here it carries the offset. */
  const page = (items: Item[], params: Record<string, string>) => {
    const token = params.next_token;
    if (token !== undefined && !/^page-\d+$/.test(token)) return json(400, { detail: 'invalid next_token' });
    const offset = token ? Number(token.slice(5)) : 0;
    const more = offset + pageSize < items.length;
    return json(200, { data: items.slice(offset, offset + pageSize), next_token: more ? `page-${offset + pageSize}` : null });
  };
  const inDays = (items: Item[], p: Record<string, string>) =>
    items.filter((i) => String(i.day) >= (p.start_date ?? '') && String(i.day) <= (p.end_date ?? '9999'));
  const inTimes = (items: Item[], p: Record<string, string>) =>
    items.filter(
      (i) =>
        Date.parse(String(i.timestamp)) >= Date.parse(p.start_datetime ?? '') &&
        Date.parse(String(i.timestamp)) <= Date.parse(p.end_datetime ?? ''),
    );

  const data = (endpoint: string, p: Record<string, string>): Response | null => {
    if (endpoint === 'personal_info') return json(200, state.personalInfo);
    if (endpoint === 'ring_configuration') return page(state.ringConfigurations, p);
    if (endpoint === 'heartrate') return page(inTimes(state.heartrate, p), p);
    if (endpoint === 'ring_battery_level') return page(inTimes(state.battery, p), p);
    const docs = state.collections[endpoint];
    return docs ? page(inDays(docs, p), p) : null;
  };

  const fakeFetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const headers = new Headers(init?.headers);
    if (!headers.get('user-agent')) throw new Error(`fake Oura: no User-Agent on ${url.pathname}`);

    if (url.href === 'https://api.ouraring.com/oauth/token') {
      const form = Object.fromEntries(new URLSearchParams(String(init?.body ?? '')));
      state.calls.push({ endpoint: 'oauth/token', params: form });
      if (form.client_id !== 'fake-oura-client-id' || form.client_secret !== 'fake-oura-client-secret') {
        return json(401, { error: 'invalid_client' });
      }
      if (form.grant_type === 'authorization_code') {
        if (!form.code || form.code === opts.denyCode) return json(400, { error: 'invalid_grant' });
        return json(200, issueTokens());
      }
      if (form.grant_type === 'refresh_token') {
        // Refresh tokens are single use: an already-used one is refused.
        if (state.rejectTokens || form.refresh_token !== state.refreshToken) return json(400, { error: 'invalid_grant' });
        state.usedRefreshTokens.push(state.refreshToken);
        return json(200, issueTokens());
      }
      return json(400, { error: 'unsupported_grant_type' });
    }

    const prefix = '/v2/usercollection/';
    if (url.origin !== 'https://api.ouraring.com' || !url.pathname.startsWith(prefix)) {
      throw new Error(`fake Oura: unexpected ${url}`);
    }
    const endpoint = url.pathname.slice(prefix.length);
    const params = Object.fromEntries(url.searchParams);
    state.calls.push({ endpoint, params });
    state.dataCalls++;
    const auth = headers.get('authorization') ?? '';
    if (!auth.startsWith('Bearer ')) throw new Error(`fake Oura: no Bearer token on ${endpoint}`);
    if (state.rejectTokens || auth !== `Bearer ${state.accessToken}`) return json(401, { detail: 'invalid token' });
    if (state.rateLimitAfter !== undefined && state.dataCalls > state.rateLimitAfter) {
      return json(429, { detail: 'rate limited' }, { 'retry-after': '300' });
    }
    if (state.failWith !== undefined) return json(state.failWith, { detail: 'failed' });
    const fail = state.failPage;
    if (fail && fail.endpoint === endpoint && fail.token === (params.next_token ?? null)) {
      return json(fail.status, { detail: 'failed' });
    }
    const refusal = opts.refuse?.[endpoint];
    if (refusal) return json(refusal, { detail: 'not authorized for this data type' });
    return data(endpoint, params) ?? json(404, { detail: 'not found' });
  };

  return {
    fetch: fakeFetch as typeof fetch,
    state,
    /** Oura stops accepting the current access token early; the refresh token still works. */
    expireAccessToken(): void {
      state.accessToken = `oura-revoked-${issued}`;
    },
    /** Data calls to one endpoint, in order. */
    callsOf(endpoint: string): FakeOuraCall[] {
      return state.calls.filter((c) => c.endpoint === endpoint);
    },
  };
}

/** The variables that turn Oura on, with the values the fake accepts. */
export const FAKE_OURA_ENV = {
  OURA_CLIENT_ID: 'fake-oura-client-id',
  OURA_CLIENT_SECRET: 'fake-oura-client-secret',
  OURA_REDIRECT_URI: 'https://baseline.home.example/api/sources/oura/callback',
};
