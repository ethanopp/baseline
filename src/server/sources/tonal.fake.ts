/**
 * A fake Tonal for tests: its Auth0 token endpoint and every API endpoint the adapter calls, in
 * memory. Per-set names and shapes follow the owner's real data (`tonal.set-keys.ts` and
 * docs/tonal-field-note.md); `timeUnderTension` is the one per-set name only the fake uses. Other shapes follow toneget's
 * README sample (`totalVolume` in pounds; strength-score regions with `familyActivity`); movements
 * follow ts-tonal-client's movement type (`onMachine`, `onMachineInfo`, `offMachineAccessory`) and
 * muscle readiness its `TonalMuscleReadiness` (one object of eleven muscle names to 0–100); the
 * remaining guessed names are listed in docs/tonal-field-note.md.
 * No test talks to the real one.
 */
import { API_BASE, AUTH_URL, CLIENT_ID, PAGE_SIZE, PATHS } from './tonal';

export const FAKE_TONAL_USERNAME = 'owner@example.com';
export const FAKE_TONAL_PASSWORD = 'correct-horse-battery-staple';
export const FAKE_TONAL_USER_ID = 'tonal-user-1';
/** The newest of the starting workouts begins here; each older one a day before. */
export const FAKE_TONAL_NEWEST = '2026-06-14T17:00:00.000Z';

export type FakeTonalOptions = {
  /** Workouts in the history, listed oldest first; more than PAGE_SIZE forces paging. */
  workouts?: number;
  /** After this many data calls, every data call answers 500. */
  failAfter?: number;
  /** After this many data calls, every data call answers 429. */
  rateLimitAfter?: number;
  /** The refresh grant is refused (a revoked sign-in). */
  refreshRejects?: boolean;
  /** The movements endpoint answers 404. */
  movements404?: boolean;
  /** The muscle readiness endpoint answers this status (403, 404, 500…) instead of a reading. */
  readinessStatus?: number;
  /** Every call, sign-in and data, answers 503. */
  errorsEverything?: boolean;
};

type Item = Record<string, unknown>;
export type FakeTonalCall = { path: string; headers: Record<string, string>; query: Record<string, string> };

/** One of each equipment case: attachment plus off-machine accessory, attachment, machine alone, none. */
const MOVEMENTS: Item[] = [
  {
    id: 'mv-bench',
    name: 'Bench Press',
    muscleGroups: ['Chest', 'Triceps'],
    onMachine: true,
    onMachineInfo: { accessory: 'Handles' },
    offMachineAccessory: 'Bench',
  },
  {
    id: 'mv-row',
    name: 'Bent Over Row',
    // Serratus is a name the app does not know: stored as reported, listed in Settings, not counted.
    muscleGroups: ['Back', 'Biceps', 'Serratus'],
    onMachine: true,
    onMachineInfo: { accessory: 'Smart Bar' },
    offMachineAccessory: '',
  },
  { id: 'mv-squat', name: 'Goblet Squat', muscleGroups: ['Quads', 'Glutes'], onMachine: true, offMachineAccessory: '' },
  // No set uses it.
  { id: 'mv-pushup', name: 'Push Up', muscleGroups: ['Chest'], onMachine: false, offMachineAccessory: '' },
];

/** ts-tonal-client's eleven names (it has no Forearms), across all three levels. */
export const FAKE_TONAL_READINESS = {
  Chest: 85,
  Shoulders: 92,
  Back: 64,
  Triceps: 80,
  Biceps: 71.5,
  Abs: 100,
  Obliques: 59,
  Quads: 22,
  Glutes: 60,
  Hamstrings: 35,
  Calves: 97,
};

/** Templates the activities refer to; the last is the person's own. */
const TEMPLATES: Item[] = [
  { id: 'wk-program', title: 'Full Body Strength', type: 'PROGRAM' },
  { id: 'wk-ondemand', title: 'Upper Body Burn', type: 'ON_DEMAND' },
  { id: 'wk-custom', title: 'My Push Day', type: 'Custom', userId: FAKE_TONAL_USER_ID },
];
/** The template only workouts added with `addWorkout` use, so a test can see their details arrive. */
export const FAKE_TONAL_NEW_WORKOUT_ID = 'wk-new';
const NEW_TEMPLATE: Item = { id: FAKE_TONAL_NEW_WORKOUT_ID, title: 'Lower Body Blast', type: 'ON_DEMAND' };

function set(activityId: string, i: number, movementId: string): Item {
  const s: Item = {
    id: `${activityId}-set-${i}`,
    movementId,
    // Per cable, so with two cables Tonal's own volume is about twice `avgWeight` × `repCount`.
    // The last set reads 0 (no weight); the third has only `volume`, no on-machine figure.
    avgWeight: i === 3 ? 0 : 60 + i * 5,
    repCount: 10,
    [i === 2 ? 'volume' : 'totalOnMachineVolume']: 2 * (60 + i * 5) * 10,
    oneRepMax: 80 + i * 5,
    // Real names and shapes (field note): every set has these; -1 is "not measured".
    warmUp: i === 0,
    weightControlMode: 0,
    inconsistencyScore: -1,
    beginTime: FAKE_TONAL_NEWEST,
    // Seconds; the last set has none, as a skipped one.
    ...(i === 3 ? {} : { duration: 30 + i * 5 }),
  };
  // Measured sets carry values; the others carry Tonal's 0 and null for "not measured", or lack the
  // field. `timeUnderTension` is a name only the fake uses (not read).
  if (i % 2 === 0) Object.assign(s, { rom: 42.5, maxConPower: 210.5, repsInReserve: 2.4, timeUnderTension: 32.4 });
  if (i % 2 === 1)
    Object.assign(s, {
      prescribedReps: 12,
      totalConcentricWork: 1500 + i * 100,
      rom: 0,
      maxConPower: 0,
      repsInReserve: null,
      inconsistencyScore: 3.2,
    });
  return s;
}

function activityAt(i: number): Item {
  const id = `act-${String(i).padStart(4, '0')}`;
  const template = TEMPLATES[Math.abs(i) % TEMPLATES.length] as Item;
  const begin = new Date(Date.parse(FAKE_TONAL_NEWEST) - i * 86_400_000);
  const sets = [set(id, 0, 'mv-bench'), set(id, 1, 'mv-bench'), set(id, 2, 'mv-row'), set(id, 3, 'mv-squat')];
  return {
    id,
    userId: FAKE_TONAL_USER_ID,
    workoutId: template.id,
    workoutType: template.type,
    beginTime: begin.toISOString(),
    endTime: new Date(begin.getTime() + 45 * 60_000).toISOString(),
    totalDuration: 2700,
    totalVolume: 5000 + i,
    totalReps: 40,
    workoutSetActivity: sets,
  };
}

export function fakeTonal(opts: FakeTonalOptions = {}) {
  let issued = 0;
  const state = {
    calls: [] as FakeTonalCall[],
    dataCalls: 0,
    idToken: '',
    refreshToken: '',
    /** Oldest first, as Tonal lists them (observed 2026-12-28): `act-0000`, the newest, is last. */
    activities: Array.from({ length: opts.workouts ?? 3 }, (_, i) => activityAt((opts.workouts ?? 3) - 1 - i)),
    failAfter: opts.failAfter,
    rateLimitAfter: opts.rateLimitAfter,
    refreshRejects: opts.refreshRejects ?? false,
    errorsEverything: opts.errorsEverything ?? false,
  };

  /** Workouts `deleteWorkout` removed, with where they were, so `relist` can put them back. */
  const deleted = new Map<string, { at: number; item: Item }>();

  const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

  const issue = (withRefresh: boolean) => {
    issued++;
    state.idToken = `tonal-id-${issued}`;
    if (withRefresh) state.refreshToken = `tonal-refresh-${issued}`;
    return {
      access_token: `tonal-access-${issued}`,
      id_token: state.idToken,
      // Like Auth0 without rotation, a refresh does not return a new refresh token.
      ...(withRefresh ? { refresh_token: state.refreshToken } : {}),
      scope: 'openid profile email offline_access',
      expires_in: 86_400,
      token_type: 'Bearer',
    };
  };

  const route = (path: string): ((q: Record<string, string>, h: Headers) => Response) | null => {
    const user = (template: string) => template.replace('{userId}', FAKE_TONAL_USER_ID);
    if (path === PATHS.userinfo) return () => json(200, { id: FAKE_TONAL_USER_ID, email: FAKE_TONAL_USERNAME, firstName: 'Sam' });
    if (path === user(PATHS.profile)) return () => json(200, { userId: FAKE_TONAL_USER_ID, totalWorkouts: state.activities.length });
    if (path === user(PATHS.activities)) {
      return (_q, h) => {
        const offset = Number(h.get('pg-offset') ?? 0);
        const limit = Number(h.get('pg-limit') ?? PAGE_SIZE);
        return json(200, state.activities.slice(offset, offset + limit), { 'pg-total': String(state.activities.length) });
      };
    }
    const workout = PATHS.workout.replace('{workoutId}', '');
    if (path.startsWith(workout)) {
      const template = [...TEMPLATES, NEW_TEMPLATE].find((t) => t.id === decodeURIComponent(path.slice(workout.length)));
      return () => (template ? json(200, template) : json(404, { error: 'not found' }));
    }
    if (path === PATHS.movements) return () => (opts.movements404 ? json(404, { error: 'not found' }) : json(200, MOVEMENTS));
    if (path === user(PATHS.scoreHistory)) {
      return () =>
        json(200, [
          // Newest first; two entries on one day, the later of which is the day's score.
          { id: 'ss-3', userId: FAKE_TONAL_USER_ID, overall: 487.4, upper: 512, lower: 445, core: 398, activityTime: '2026-06-14T18:00:00Z' },
          { id: 'ss-2', userId: FAKE_TONAL_USER_ID, overall: 480, upper: 505, lower: 440, core: 395, activityTime: '2026-06-14T09:00:00Z' },
          { id: 'ss-1', userId: FAKE_TONAL_USER_ID, overall: 470, upper: 495, lower: 430, core: 390, activityTime: '2026-05-01T09:00:00Z' },
        ]);
    }
    if (path === user(PATHS.scoreCurrent)) {
      return () =>
        json(200, [
          { strengthBodyRegion: 'Overall', score: 487.4, familyActivity: [] },
          {
            strengthBodyRegion: 'Upper',
            score: 512,
            familyActivity: [
              { strengthFamily: 'Chest', score: 523.2, updatedAt: '2026-06-14T18:00:00Z' },
              { strengthFamily: 'Back', score: 498.7, updatedAt: '2026-06-14T18:00:00Z' },
            ],
          },
          { strengthBodyRegion: 'Lower', score: 445, familyActivity: [{ strengthFamily: 'Quads', score: 450.1 }] },
          { strengthBodyRegion: 'Core', score: 398, familyActivity: [] },
        ]);
    }
    if (path === user(PATHS.readiness)) {
      return () => (opts.readinessStatus ? json(opts.readinessStatus, { error: 'refused' }) : json(200, FAKE_TONAL_READINESS));
    }
    return null;
  };

  const fakeFetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const headers = new Headers(init?.headers);

    if (url.href === AUTH_URL) {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, string>;
      state.calls.push({ path: 'oauth/token', headers: {}, query: { grant_type: body.grant_type ?? '' } });
      if (state.errorsEverything) return json(503, { error: 'temporarily_unavailable' });
      if (body.client_id !== CLIENT_ID) return json(401, { error: 'invalid_client' });
      if (body.grant_type === 'password') {
        if (body.username !== FAKE_TONAL_USERNAME || body.password !== FAKE_TONAL_PASSWORD) {
          // Auth0's free-text description is never shown; it echoes nothing here either way.
          return json(403, { error: 'invalid_grant', error_description: 'Wrong email or password.' });
        }
        return json(200, issue(true));
      }
      if (body.grant_type === 'refresh_token') {
        if (state.refreshRejects || body.refresh_token !== state.refreshToken) {
          return json(403, { error: 'invalid_grant', error_description: 'Unknown or invalid refresh token.' });
        }
        return json(200, issue(false));
      }
      return json(400, { error: 'unsupported_grant_type' });
    }

    if (url.origin !== API_BASE) throw new Error(`fake Tonal: unexpected ${url}`);
    state.calls.push({
      path: url.pathname,
      headers: Object.fromEntries([...headers].filter(([k]) => k.startsWith('pg-'))),
      query: Object.fromEntries(url.searchParams),
    });
    state.dataCalls++;
    if (state.errorsEverything) return json(503, { error: 'unavailable' });
    if (headers.get('authorization') !== `Bearer ${state.idToken}`) return json(401, { error: 'unauthorized' });
    if (state.rateLimitAfter !== undefined && state.dataCalls > state.rateLimitAfter) return json(429, { error: 'slow down' });
    if (state.failAfter !== undefined && state.dataCalls > state.failAfter) return json(500, { error: 'boom' });
    const handler = route(url.pathname);
    return handler ? handler(Object.fromEntries(url.searchParams), headers) : json(404, { error: 'not found' });
  };

  return {
    fetch: fakeFetch as typeof fetch,
    state,
    /** Tonal stops accepting the current id token early; the refresh token still works. */
    expireIdToken(): void {
      state.idToken = `tonal-revoked-${issued}`;
    },
    /** Calls to the workout list, in order. */
    activityCalls(): FakeTonalCall[] {
      return state.calls.filter((c) => c.path === PATHS.activities.replace('{userId}', FAKE_TONAL_USER_ID));
    },
    /** A workout newer than all the others arrives at the end of the list. */
    addWorkout(): void {
      state.activities.push({ ...activityAt(-1), id: `act-new-${state.activities.length}`, workoutId: FAKE_TONAL_NEW_WORKOUT_ID });
    },
    /** The `n` oldest workouts are deleted, so every later one moves `n` places nearer the start. Returns their ids. */
    deleteWorkouts(n: number): string[] {
      return state.activities.splice(0, n).map((a) => String(a.id));
    },
    /** One workout is deleted wherever it is in the list; `relist` puts it back. */
    deleteWorkout(id: string): void {
      const at = state.activities.findIndex((a) => a.id === id);
      if (at >= 0) deleted.set(id, { at, item: state.activities.splice(at, 1)[0] as Item });
    },
    /** A workout `deleteWorkout` removed is listed again, unchanged, where it was. */
    relist(id: string): void {
      const gone = deleted.get(id);
      if (gone) state.activities.splice(gone.at, 0, gone.item);
      deleted.delete(id);
    },
    /** A workout that arrived late, listed at `index`, where a walk of the tail never reaches. Returns its id. */
    insertWorkoutAt(index: number): string {
      const id = `act-late-${state.activities.length}`;
      state.activities.splice(index, 0, { ...activityAt(-1), id });
      return id;
    },
  };
}
