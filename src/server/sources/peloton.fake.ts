/**
 * A fake Peloton for tests: its token endpoint and every API endpoint the adapter calls, in memory.
 * Shapes follow the community notes (docs/peloton-field-note.md); the fields the notes do not show
 * (the Strive Score, the heart-rate series' clock, the birthday and max heart rate) are guesses,
 * listed there. No test talks to the real one.
 *
 * The class library (read only by scripts/peloton-scan.ts) is a guess from the community notes. A
 * class's details carry `ride.muscle_group_score` as docs/peloton-strength-note.md shows it; the
 * library classes' scores (with an unknown `hip_flexors`) exercise the scan's field walk, and the
 * stored strength class's score is a realistic one the sync reads.
 */
import { API_BASE, AUTH_URL, CLIENT_ID, PAGE_SIZE, PATHS, USER_ID_CLAIM } from './peloton';

export const FAKE_PELOTON_USERNAME = 'owner@example.com';
export const FAKE_PELOTON_PASSWORD = 'peloton-correct-horse-battery';
export const FAKE_PELOTON_USER_ID = 'peloton-user-1';
/** The newest workout starts here (unix seconds); each older one a day before. */
export const FAKE_PELOTON_NEWEST = Date.parse('2026-06-14T07:00:00Z') / 1000;

export type FakePelotonOptions = {
  /** Workouts in the history, newest first; more than PAGE_SIZE forces paging. */
  workouts?: number;
  /** After this many data calls, every data call answers 500. */
  failAfter?: number;
  /** After this many data calls, every data call answers 429. */
  rateLimitAfter?: number;
  /** The refresh grant is refused (a revoked sign-in). */
  refreshRejects?: boolean;
  /** The password grant answers 429 (Peloton limits sign-ins per IP). */
  signInRateLimited?: boolean;
  /** Every call, sign-in and data, answers 503. */
  errorsEverything?: boolean;
  /** The newest workout is still under way. */
  inProgressNewest?: boolean;
  /** Strength classes in the class library; with none, the library is empty. */
  libraryClasses?: number;
  /** After this many library and class-details calls, both answer 429. */
  libraryFailAfter?: number;
  /** The stored workouts' class details answer 404. */
  rideDetailsNotServed?: boolean;
  /** The strength workout's joined class carries its muscle scores too. */
  joinedRideScore?: boolean;
};

type Item = Record<string, unknown>;
export type FakePelotonCall = { path: string; query: Record<string, string> };

/** The disciplines in turn, each with a class title and length. */
const CLASSES: { discipline: string; title: string; duration: number }[] = [
  { discipline: 'cycling', title: '30 min Climb Ride', duration: 1800 },
  { discipline: 'strength', title: '20 min Upper Body Strength', duration: 1200 },
  { discipline: 'running', title: '20 min Tempo Run', duration: 1200 },
  { discipline: 'yoga', title: '10 min Yoga Flow', duration: 600 },
  { discipline: 'caesar', title: '15 min Row', duration: 900 },
  { discipline: 'bike_bootcamp', title: '45 min Bike Bootcamp', duration: 2700 },
];

/** Strength class titles in the library, in turn. */
const LIBRARY_TITLES = [
  '20 min Glutes & Legs Strength',
  '10 min Core Strength',
  '30 min Upper Body Push',
  '20 min Full Body Strength',
  '15 min Strength Basics',
];

function libraryClassAt(i: number): Item {
  return {
    id: `class-${String(i).padStart(4, '0')}`,
    title: LIBRARY_TITLES[i % LIBRARY_TITLES.length],
    fitness_discipline: 'strength',
    duration: 1200,
    original_air_time: FAKE_PELOTON_NEWEST - i * 86_400,
  };
}

/** A class's details; every other class carries the invented muscle field (see the header). */
function classDetails(ride: Item, i: number): Item {
  return {
    ride: {
      ...ride,
      ...(i % 2 === 0
        ? {
            muscle_group_score: [
              { muscle_group: 'glutes', percentage: 40 },
              { muscle_group: 'hip_flexors', percentage: 20 },
            ],
          }
        : {}),
    },
    class_types: [{ name: String(ride.title).includes('Legs') ? 'Glutes & Legs' : 'Full Body' }],
    segments: [],
  };
}

/** The stored strength class's muscle scores, shaped as the note shows (percentages add to 100). */
export const FAKE_STRENGTH_SCORE = [
  { muscle_group: 'core', display_name: 'Core', score: 1320, percentage: 35, bucket: 3 },
  { muscle_group: 'quads', display_name: 'Quads', score: 600, percentage: 16, bucket: 2 },
  { muscle_group: 'glutes', display_name: 'Glutes', score: 390, percentage: 11, bucket: 2 },
  { muscle_group: 'low_back', display_name: 'Low Back', score: 380, percentage: 10, bucket: 2 },
  { muscle_group: 'hips', display_name: 'Hips', score: 300, percentage: 8, bucket: 1 },
  { muscle_group: 'mid_back', display_name: 'Mid Back', score: 230, percentage: 6, bucket: 1 },
  { muscle_group: 'traps', display_name: 'Traps', score: 190, percentage: 5, bucket: 1 },
  { muscle_group: 'lats', display_name: 'Lats', score: 190, percentage: 5, bucket: 1 },
  { muscle_group: 'hamstrings', display_name: 'Hamstrings', score: 90, percentage: 2, bucket: 1 },
  { muscle_group: 'calves', display_name: 'Calves', score: 60, percentage: 2, bucket: 1 },
  // A name the app does not know: stored as reported, listed in Settings, not counted.
  { muscle_group: 'serratus', display_name: 'Serratus', score: 30, percentage: 1, bucket: 1 },
];

const jwtPart = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
/** An unsigned, JWT-shaped access token carrying the user id claim. */
const accessToken = (n: number) =>
  `${jwtPart({ alg: 'none' })}.${jwtPart({ [USER_ID_CLAIM]: FAKE_PELOTON_USER_ID, exp: 2_000_000_000, n })}.sig${n}`;

function workoutAt(i: number, joinedRideScore = false): Item {
  const c = CLASSES[Math.abs(i) % CLASSES.length] as (typeof CLASSES)[number];
  const start = FAKE_PELOTON_NEWEST - i * 86_400;
  const ride = {
    id: `ride-${c.discipline}`,
    title: c.title,
    duration: c.duration,
    fitness_discipline: c.discipline,
    instructor: { id: 'ins-1', name: 'Sam Coach' },
    ...(joinedRideScore && c.discipline === 'strength' ? { muscle_group_score: FAKE_STRENGTH_SCORE } : {}),
  };
  return {
    id: `wo-${String(i).padStart(4, '0')}`,
    user_id: FAKE_PELOTON_USER_ID,
    status: 'COMPLETE',
    fitness_discipline: c.discipline,
    created_at: start,
    start_time: start,
    // Yoga ends when it starts: a start backed out of, which Peloton saves as COMPLETE.
    end_time: c.discipline === 'yoga' ? start : start + c.duration,
    name: `${c.discipline} Workout`,
    total_work: c.discipline === 'cycling' ? 312_456.7 : 0,
    // The sixth workout is a copy Peloton imported from Apple Health, as the owner's data shows
    // (there its class id is all zeros; the fake keeps its class so class details stay one per class).
    ...(i === 5
      ? { is_peloton_originated_workout: false, device_type: 'apple_health' }
      : { is_peloton_originated_workout: true, device_type: 'home_bike_v1' }),
    ride,
  };
}

function graphFor(w: Item): Item {
  const seconds = [0, 5, 10, 15];
  const rideOrRun = w.fitness_discipline === 'cycling' || w.fitness_discipline === 'running';
  return {
    duration: Number((w.ride as Item).duration),
    seconds_since_pedaling_start: seconds,
    summaries: [
      { display_name: 'Total Output', slug: 'total_output', value: rideOrRun ? 312 : 0, display_unit: 'kj' },
      { display_name: 'Distance', slug: 'distance', value: rideOrRun ? 10.5 : 0, display_unit: w.fitness_discipline === 'running' ? 'km' : 'mi' },
      { display_name: 'Calories', slug: 'calories', value: 420, display_unit: 'kcal' },
    ],
    metrics: [
      { slug: 'output', display_unit: 'watts', average_value: 170, max_value: 260, values: [150, 170, 180, 175] },
      { slug: 'cadence', display_unit: 'rpm', average_value: 85, max_value: 100, values: [80, 85, 90, 88] },
      { slug: 'resistance', display_unit: '%', average_value: 45, max_value: 55, values: [40, 45, 50, 48] },
      { slug: 'heart_rate', display_unit: 'bpm', average_value: 148, max_value: 171, values: [120, 140, 160, 171] },
    ],
    effort_zones: { total_effort_points: 61.2 },
  };
}

export function fakePeloton(opts: FakePelotonOptions = {}) {
  let issued = 0;
  const state = {
    calls: [] as FakePelotonCall[],
    tokenCalls: 0,
    dataCalls: 0,
    accessToken: '',
    refreshToken: '',
    /** Newest first, as Peloton lists them with `sort_by=-created`. */
    workouts: Array.from({ length: opts.workouts ?? 6 }, (_, i) => workoutAt(i, opts.joinedRideScore)),
    failAfter: opts.failAfter,
    rateLimitAfter: opts.rateLimitAfter,
    refreshRejects: opts.refreshRejects ?? false,
    errorsEverything: opts.errorsEverything ?? false,
    library: Array.from({ length: opts.libraryClasses ?? 0 }, (_, i) => libraryClassAt(i)),
    libraryHits: 0,
  };
  if (opts.inProgressNewest && state.workouts[0]) state.workouts[0] = { ...state.workouts[0], status: 'IN_PROGRESS', end_time: null };

  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  const issue = (withRefresh: boolean) => {
    issued++;
    state.accessToken = accessToken(issued);
    if (withRefresh) state.refreshToken = `peloton-refresh-${issued}`;
    return {
      access_token: state.accessToken,
      id_token: `peloton-id-${issued}`,
      // A refresh returns no new refresh token, as the community notes say.
      ...(withRefresh ? { refresh_token: state.refreshToken } : {}),
      scope: 'openid offline_access',
      expires_in: 172_800,
      token_type: 'Bearer',
    };
  };

  const workoutById = (id: string) => state.workouts.find((w) => w.id === id);
  const route = (path: string): ((q: Record<string, string>) => Response) | null => {
    const user = (template: string) => template.replace('{userId}', FAKE_PELOTON_USER_ID);
    if (path === PATHS.me) {
      return () =>
        json(200, {
          id: FAKE_PELOTON_USER_ID,
          username: 'sam',
          email: FAKE_PELOTON_USERNAME,
          birthday: 631_152_000,
          customized_max_heart_rate: 182,
          total_workouts: state.workouts.length,
        });
    }
    if (path === user(PATHS.settings)) return () => json(200, { distance_unit: 'imperial', max_heart_rate: 182 });
    if (path === user(PATHS.overview)) return () => json(200, { workout_counts: { total_workouts: state.workouts.length } });
    if (path === user(PATHS.workouts)) {
      return (q) => {
        const limit = Number(q.limit ?? PAGE_SIZE);
        const page = Number(q.page ?? 0);
        const joined = (q.joins ?? '').split(',').includes('ride');
        const data = state.workouts
          .slice(page * limit, page * limit + limit)
          .map((w) => (joined ? w : { ...w, ride: undefined }));
        return json(200, { data, total: state.workouts.length, page, limit, page_count: Math.ceil(state.workouts.length / limit) });
      };
    }
    if (path === PATHS.library) {
      return (q) => {
        const limit = Number(q.limit ?? PAGE_SIZE);
        const page = Number(q.page ?? 0);
        const data = state.library.slice(page * limit, page * limit + limit);
        return json(200, { data, total: state.library.length, page, limit, page_count: Math.ceil(state.library.length / limit) });
      };
    }
    const ride = /^\/api\/ride\/([^/]+)\/details$/.exec(path);
    if (ride) {
      const id = decodeURIComponent(ride[1] ?? '');
      const i = state.library.findIndex((c) => c.id === id);
      const c = state.library[i];
      if (c) return () => json(200, classDetails(c, i));
      // A class the owner took: its details, the strength class with its muscle scores.
      const taken = state.workouts.map((w) => w.ride as Item).find((r) => r.id === id);
      if (!taken || opts.rideDetailsNotServed) return () => json(404, { error: 'not found' });
      const { muscle_group_score: _, ...plain } = taken;
      const score = taken.fitness_discipline === 'strength' ? { muscle_group_score: FAKE_STRENGTH_SCORE } : {};
      return () => json(200, { ride: { ...plain, ...score }, class_types: [], segments: {} });
    }
    const graph = /^\/api\/workout\/([^/]+)\/performance_graph$/.exec(path);
    if (graph) {
      const w = workoutById(decodeURIComponent(graph[1] ?? ''));
      return () => (w ? json(200, graphFor(w)) : json(404, { error: 'not found' }));
    }
    const detail = /^\/api\/workout\/([^/]+)$/.exec(path);
    if (detail) {
      const w = workoutById(decodeURIComponent(detail[1] ?? ''));
      return () => (w ? json(200, { ...w, effort_zones: { total_effort_points: 58.4 } }) : json(404, { error: 'not found' }));
    }
    return null;
  };

  const fakeFetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const headers = new Headers(init?.headers);

    if (url.href === AUTH_URL) {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, string>;
      state.tokenCalls++;
      state.calls.push({ path: 'oauth/token', query: { grant_type: body.grant_type ?? '' } });
      if (state.errorsEverything) return json(503, { error: 'temporarily_unavailable' });
      if (body.client_id !== CLIENT_ID) return json(401, { error: 'invalid_client' });
      if (body.grant_type === 'password') {
        if (opts.signInRateLimited) return json(429, { error: 'too_many_attempts' });
        if (body.username !== FAKE_PELOTON_USERNAME || body.password !== FAKE_PELOTON_PASSWORD) {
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

    if (url.origin !== API_BASE) throw new Error(`fake Peloton: unexpected ${url}`);
    state.calls.push({ path: url.pathname, query: Object.fromEntries(url.searchParams) });
    state.dataCalls++;
    if (state.errorsEverything) return json(503, { error: 'unavailable' });
    if (headers.get('authorization') !== `Bearer ${state.accessToken}`) return json(401, { error: 'unauthorized' });
    if (headers.get('peloton-platform') !== 'web') return json(403, { error: 'platform' });
    if (state.rateLimitAfter !== undefined && state.dataCalls > state.rateLimitAfter) return json(429, { error: 'slow down' });
    if (state.failAfter !== undefined && state.dataCalls > state.failAfter) return json(500, { error: 'boom' });
    if (url.pathname === PATHS.library || url.pathname.startsWith('/api/ride/')) {
      state.libraryHits++;
      if (opts.libraryFailAfter !== undefined && state.libraryHits > opts.libraryFailAfter) return json(429, { error: 'slow down' });
    }
    const handler = route(url.pathname);
    return handler ? handler(Object.fromEntries(url.searchParams)) : json(404, { error: 'not found' });
  };

  return {
    fetch: fakeFetch as typeof fetch,
    state,
    /** Peloton stops accepting the current access token early; the refresh token still works. */
    expireAccess(): void {
      state.accessToken = `peloton-revoked-${issued}`;
    },
    /** Calls to the workout list, in order. */
    listCalls(): FakePelotonCall[] {
      return state.calls.filter((c) => c.path === PATHS.workouts.replace('{userId}', FAKE_PELOTON_USER_ID));
    },
    /** Calls for one workout's details or performance graph. */
    perWorkoutCalls(): FakePelotonCall[] {
      return state.calls.filter((c) => c.path.startsWith('/api/workout/'));
    },
    /** Calls to the class library and class details (the scan's and the sync's), in order. */
    libraryCalls(): FakePelotonCall[] {
      return state.calls.filter((c) => c.path === PATHS.library || c.path.startsWith('/api/ride/'));
    },
    /** A new workout arrives at the top of the list. */
    addWorkout(): void {
      state.workouts.unshift({ ...workoutAt(-1, opts.joinedRideScore), id: `wo-new-${state.workouts.length}` });
    },
    /** The workouts with these ids are deleted from the list. */
    deleteWorkouts(ids: readonly string[]): void {
      state.workouts = state.workouts.filter((w) => !ids.includes(String(w.id)));
    },
    /** The newest workout finishes. */
    completeNewest(): void {
      if (state.workouts[0]) state.workouts[0] = workoutAt(0, opts.joinedRideScore);
    },
  };
}
