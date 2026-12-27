import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import type { CardioEffort, CardioPage } from '../server/analytics/cardio';
import type { ActivityYear } from '../server/analytics/activity';
import type { BodyPage } from '../server/analytics/body';
import type { EffortByMovement } from '../server/analytics/effort-by-movement';
import type { MeasureId, MeasureSources, WeightReading } from '../server/analytics/measures';
import type { MuscleMap, MuscleName } from '../server/analytics/muscles';
import {
  DEFAULT_MOVEMENT_RANGE,
  type MovementProgress,
  type MovementRow,
} from '../server/analytics/movements';
import type { RangeId } from '../server/analytics/ranges';
import type { KpiSection } from '../server/analytics/overview';
import type { StrengthPage } from '../server/analytics/strength';
import type { Weekly } from '../server/analytics/weekly';
import type { WorkoutKind } from '../server/analytics/workout-records';
import type { WorkoutDetail, WorkoutHistory } from '../server/analytics/workouts';
import type { MuscleNames } from '../server/muscles';
import type { MaxHeartRate, Settings, Units } from '../server/settings';
import type { Credentials, SourceId, SourceStatus } from '../server/sources';
import type { WorkoutType } from '../server/workout-types';
import { Body } from './Body';
import { Cardio } from './Cardio';
import { CardioEffortCard } from './CardioEffort';
import { Heatmap } from './Heatmap';
import { MuscleMapCard } from './MuscleMap';
import { MovementsPage } from './Movements';
import { Overview } from './Overview';
import { type PageId, tabsFor, viewFor } from './pages';
import { SettingsScreen } from './Settings';
import { Shell } from './Shell';
import { Strength } from './Strength';
import { WeeklyCard } from './Weekly';
import { WorkoutHistoryCard } from './WorkoutHistory';
import { WorkoutSheet } from './WorkoutSheet';

/** How often the screen re-reads the server, so a scheduled sync shows up without a click. */
const REFRESH_MS = 60_000;
/** How often it re-reads while a sync is under way, so the result shows soon after it ends. */
const SYNCING_REFRESH_MS = 2_000;

/** The refresh delay for what is on screen: quicker while any source is syncing. */
export function refreshMs(sources: SourceStatus[] | null): number {
  return sources?.some((s) => s.syncing) ? SYNCING_REFRESH_MS : REFRESH_MS;
}

/** A JSON answer, or an error naming the status and the server's own `error` text when it sent one. */
async function getJson<T>(path: string, init?: RequestInit, fetchImpl: typeof fetch = fetch): Promise<T> {
  return readJson<T>(await fetchImpl(path, init));
}

async function readJson<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
    const detail = typeof body?.error === 'string' ? `: ${body.error}` : '';
    throw new Error(`${res.status} ${res.statusText}${detail}`);
  }
  return (await res.json()) as T;
}

/** Save a change to the settings; resolves to every setting as the server now has them. */
export function saveSettings(patch: Partial<Settings>, fetchImpl: typeof fetch = fetch): Promise<Settings> {
  const init = { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch) };
  return getJson<Settings>('/api/settings', init, fetchImpl);
}

/** Rank one measure's sources; resolves to the section as the server now has it. */
export function saveMeasureOrder(
  id: MeasureId,
  order: SourceId[],
  fetchImpl: typeof fetch = fetch,
): Promise<MeasureSources[]> {
  const init = { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ order }) };
  return getJson<MeasureSources[]>(`/api/measure-sources/${id}`, init, fetchImpl);
}

/** A workout's address under /api/workouts; its id holds a ':', so it is encoded. */
const workoutPath = (id: string) => `/api/workouts/${encodeURIComponent(id)}`;

/** A workout's sheet, as the server has it now; null when there is no such workout any more. */
export async function fetchWorkout(id: string, fetchImpl: typeof fetch = fetch): Promise<WorkoutDetail | null> {
  const res = await fetchImpl(workoutPath(id));
  return res.status === 404 ? null : readJson<WorkoutDetail>(res);
}

/** Split a merged workout into its sources' workouts, or merge it by hand with another (`withId`). */
export function chooseByHand(
  id: string,
  choice: { split: true } | { mergeWith: string },
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true }> {
  const init: RequestInit =
    'split' in choice
      ? { method: 'POST' }
      : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ with: choice.mergeWith }) };
  return getJson<{ ok: true }>(`${workoutPath(id)}/${'split' in choice ? 'split' : 'merge'}`, init, fetchImpl);
}

/** Connect a source with a password; resolves to every source's status as the server now has it. */
export function connectWithCredentials(
  id: SourceId,
  creds: Credentials,
  fetchImpl: typeof fetch = fetch,
): Promise<SourceStatus[]> {
  const init = { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(creds) };
  return getJson<SourceStatus[]>(`/api/sources/${id}/connect`, init, fetchImpl);
}

/** What Workout History asks for: one type or all, one source or all, and how many pages of the newest. */
type HistoryQuery = { type: WorkoutType | null; source: SourceId | null; pages: number };

/** The Workout History request for a query; the server owns the page size. */
function historyPath({ type, source, pages }: HistoryQuery): string {
  const params = new URLSearchParams({ pages: String(pages) });
  if (type) params.set('type', type);
  if (source) params.set('source', source);
  return `/api/workouts?${params}`;
}

/** What the Movements page asks for: the chosen movement (null is the most recently trained) and the range. */
type MovementQuery = { id: string | null; range: RangeId };

/** The movement shown: the one chosen while it is in the list, else the most recently trained. */
function shownMovement(chosen: string | null, list: readonly MovementRow[]): string | null {
  return list.find((m) => m.id === chosen)?.id ?? list[0]?.id ?? null;
}

/** A connect failure the server sent back in the address (`?connect_error=`). */
const CONNECT_ERROR = 'connect_error';

export function App() {
  const [sources, setSources] = useState<SourceStatus[] | null>(null);
  const [weights, setWeights] = useState<WeightReading[]>([]);
  const [kpis, setKpis] = useState<KpiSection[]>([]);
  const [effort, setEffort] = useState<CardioEffort | null>(null);
  const [cardio, setCardio] = useState<CardioPage | null>(null);
  // The workout types the connected sources have records of (before unticking): which tabs exist.
  const [workoutTypes, setWorkoutTypes] = useState<WorkoutType[]>([]);
  const [activity, setActivity] = useState<ActivityYear | null>(null);
  const [strength, setStrength] = useState<StrengthPage | null>(null);
  const [body, setBody] = useState<BodyPage | null>(null);
  const [weeklyData, setWeekly] = useState<Weekly | null>(null);
  const [muscles, setMuscles] = useState<MuscleMap | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [measureSources, setMeasureSources] = useState<MeasureSources[]>([]);
  const [workoutKinds, setWorkoutKinds] = useState<WorkoutKind[]>([]);
  const [muscleNames, setMuscleNames] = useState<MuscleName[]>([]);
  const [historyQuery, setHistoryQuery] = useState<HistoryQuery>({ type: null, source: null, pages: 1 });
  const [history, setHistory] = useState<WorkoutHistory | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  // The query the timer's refresh asks for, and a count of requests so only the latest is shown.
  const historyQueryRef = useRef(historyQuery);
  const historyRequest = useRef(0);
  // The open workout's sheet, as the server sent it; null when none is open.
  const [sheet, setSheet] = useState<WorkoutDetail | null>(null);
  const [sheetBusy, setSheetBusy] = useState(false);
  // Why the last choice made in the sheet was not saved, shown inside it (the page's error is behind it).
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [movements, setMovements] = useState<MovementRow[]>([]);
  const [movementQuery, setMovementQuery] = useState<MovementQuery>({ id: null, range: DEFAULT_MOVEMENT_RANGE });
  const [progress, setProgress] = useState<MovementProgress | null>(null);
  const [effortByMovement, setEffortByMovement] = useState<EffortByMovement | null>(null);
  // As for the history: what the refresh asks for, and a count so only the latest answer is shown.
  const movementQueryRef = useRef(movementQuery);
  const movementsRef = useRef(movements);
  const movementRequest = useRef(0);
  const [saving, setSaving] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<{ title: string; message: string } | null>(null);
  // Counts saves started, so a read that began before a save never overwrites what it returned.
  const saveCount = useRef(0);
  // Shown once: read from the address, then removed from it so a reload does not repeat it.
  const [connectError] = useState(() => new URL(window.location.href).searchParams.get(CONNECT_ERROR));
  // The current view lives in the address hash, so it survives a reload.
  const [hash, setHash] = useState(() => window.location.hash);

  useEffect(() => {
    const onHash = () => setHash(window.location.hash);
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // Only the latest request's answer is shown, so a slow answer for an earlier filter is dropped.
  const loadHistory = useCallback(async () => {
    const request = ++historyRequest.current;
    setHistoryLoading(true);
    try {
      const h = await getJson<WorkoutHistory>(historyPath(historyQueryRef.current));
      if (request === historyRequest.current) setHistory(h);
    } finally {
      if (request === historyRequest.current) setHistoryLoading(false);
    }
  }, []);

  // The chosen movement's progression; with none chosen, the most recently trained one's.
  const loadMovement = useCallback(async () => {
    const request = ++movementRequest.current;
    const { id: chosen, range } = movementQueryRef.current;
    const id = shownMovement(chosen, movementsRef.current);
    if (id === null) {
      setProgress(null);
      return;
    }
    const params = new URLSearchParams({ range });
    const p = await getJson<MovementProgress>(`/api/movements/${encodeURIComponent(id)}?${params}`);
    if (request === movementRequest.current) setProgress(p);
  }, []);

  // Failures keep what is on screen and say what went wrong. Statuses are read before figures,
  // so the figures shown are never older than a status saying a sync has ended.
  const load = useCallback(async () => {
    const savesBefore = saveCount.current;
    try {
      const s = await getJson<SourceStatus[]>('/api/sources');
      const wt = await getJson<WorkoutType[]>('/api/workout-types');
      await loadHistory();
      const w = await getJson<WeightReading[]>('/api/weights');
      const k = await getJson<KpiSection[]>('/api/kpis');
      const e = await getJson<CardioEffort | null>('/api/cardio-effort');
      const c = await getJson<CardioPage>('/api/cardio');
      const a = await getJson<ActivityYear | null>('/api/activity');
      const sp = await getJson<StrengthPage>('/api/strength');
      const bp = await getJson<BodyPage>('/api/body');
      const wy = await getJson<Weekly | null>('/api/weekly');
      const m = await getJson<MuscleMap | null>('/api/muscles');
      const st = await getJson<Settings>('/api/settings');
      const ms = await getJson<MeasureSources[]>('/api/measure-sources');
      const wk = await getJson<WorkoutKind[]>('/api/workout-kinds');
      const mn = await getJson<MuscleName[]>('/api/muscle-names');
      const mv = await getJson<MovementRow[]>('/api/movements');
      const ef = await getJson<EffortByMovement | null>('/api/effort-by-movement');
      movementsRef.current = mv;
      await loadMovement();
      setSources(s);
      setWorkoutTypes(wt);
      setMovements(mv);
      setEffortByMovement(ef);
      setWeights(w);
      setKpis(k);
      setEffort(e);
      setCardio(c);
      setActivity(a);
      setStrength(sp);
      setBody(bp);
      setWeekly(wy);
      setMuscles(m);
      if (saveCount.current === savesBefore) {
        setSettings(st);
        setMeasureSources(ms);
        setWorkoutKinds(wk);
        setMuscleNames(mn);
      }
      setError(null);
    } catch (err) {
      setError({ title: 'Could not load', message: `The data could not be loaded: ${String(err)}` });
    }
  }, [loadHistory, loadMovement]);

  // A new filter or "Show more" asks at once; the refresh below keeps asking for the same.
  useEffect(() => {
    historyQueryRef.current = historyQuery;
    loadHistory().catch((err) =>
      setError({ title: 'Could not load', message: `The workouts could not be loaded: ${String(err)}` }),
    );
  }, [historyQuery, loadHistory]);

  // A new movement or range asks at once; the refresh keeps asking for the same.
  useEffect(() => {
    movementQueryRef.current = movementQuery;
    loadMovement().catch((err) =>
      setError({ title: 'Could not load', message: `The movement could not be loaded: ${String(err)}` }),
    );
  }, [movementQuery, loadMovement]);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.has(CONNECT_ERROR)) {
      url.searchParams.delete(CONNECT_ERROR);
      window.history.replaceState(null, '', url);
    }
  }, []);

  useEffect(() => {
    // A day of use for the bet. Failing to record it never breaks the page.
    fetch('/api/opened', { method: 'POST' })
      .then((res) => {
        if (!res.ok) console.warn(`recording the open failed: ${res.status}`);
      })
      .catch((err) => console.warn('recording the open failed', err));

    void load();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [load]);

  // Re-read on a timer, so any sync (scheduled, after connecting, from another tab) shows up.
  const delay = refreshMs(sources);
  useEffect(() => {
    const timer = setInterval(() => void load(), delay);
    return () => clearInterval(timer);
  }, [delay, load]);

  // Starts the run (or joins the one under way); the timer above picks up its result.
  const sync = async (id: SourceId) => {
    try {
      setSources(await getJson<SourceStatus[]>(`/api/sources/${id}/sync`, { method: 'POST' }));
    } catch (err) {
      setError({ title: 'Sync failed', message: `The sync could not start: ${String(err)}` });
    }
  };

  // The screen shows only what the server returned; a failed save keeps the previous choice.
  const chooseUnits = async (units: Units) => {
    saveCount.current++;
    setSaving(true);
    try {
      setSettings(await saveSettings({ units }));
      setError(null);
    } catch (err) {
      setError({ title: 'Could not save', message: `Your choice was not saved: ${String(err)}` });
    } finally {
      setSaving(false);
    }
  };

  // The muscle map reads the setting on request, so re-reading once it is saved is all it takes.
  const saveMaxHeartRate = async (maxHeartRate: MaxHeartRate | null) => {
    saveCount.current++;
    setSaving(true);
    try {
      setSettings(await saveSettings({ maxHeartRate }));
      setError(null);
    } catch (err) {
      setError({ title: 'Could not save', message: `Your heart rate was not saved: ${String(err)}` });
      return;
    } finally {
      setSaving(false);
    }
    void load();
  };

  // Every figure reads the exclusion on request, so re-reading once it is saved is all it takes.
  const saveExcludedKinds = async (excludedKinds: string[]) => {
    saveCount.current++;
    setSaving(true);
    try {
      setSettings(await saveSettings({ excludedKinds }));
      setError(null);
    } catch (err) {
      setError({ title: 'Could not save', message: `Your workout types were not saved: ${String(err)}` });
      return;
    } finally {
      setSaving(false);
    }
    void load();
  };

  // Every muscle figure reads names through the saved choices, so re-reading once saved is all it takes.
  const saveMuscleNames = async (next: MuscleNames) => {
    saveCount.current++;
    setSaving(true);
    try {
      setSettings(await saveSettings({ muscleNames: next }));
      setError(null);
    } catch (err) {
      setError({ title: 'Could not save', message: `Your muscle names were not saved: ${String(err)}` });
      return;
    } finally {
      setSaving(false);
    }
    void load();
  };

  // Every figure resolves on read, so re-reading once the order is saved is all it takes.
  const reorder = async (id: MeasureId, order: SourceId[]) => {
    saveCount.current++;
    setSaving(true);
    try {
      setMeasureSources(await saveMeasureOrder(id, order));
      setError(null);
    } catch (err) {
      setError({ title: 'Could not save', message: `Your choice was not saved: ${String(err)}` });
      return;
    } finally {
      setSaving(false);
    }
    void load();
  };

  // The sync starts in the background; the statuses returned say so, and the timer follows it.
  const connect = async (id: SourceId, creds: Credentials) => {
    setConnecting(true);
    try {
      setSources(await connectWithCredentials(id, creds));
      setError(null);
    } catch (err) {
      setError({ title: 'Could not connect', message: String(err) });
      return;
    } finally {
      setConnecting(false);
    }
    void load();
  };

  const gone = { title: 'Could not load', message: 'That workout is no longer listed; the list has been re-read.' };

  const openWorkout = async (id: string) => {
    try {
      const detail = await fetchWorkout(id);
      setSheetError(null);
      setSheet(detail);
      if (!detail) {
        setError(gone);
        void load();
      }
    } catch (err) {
      setError({ title: 'Could not load', message: `The workout could not be loaded: ${String(err)}` });
    }
  };

  // Every total reads the choice on request, so closing the sheet and re-reading is all it takes.
  // A refused choice says why inside the sheet, which is re-read: a workout that has changed
  // shows as it now is, and one that no longer exists closes, with the page saying so.
  const choose = async (choice: { split: true } | { mergeWith: string }) => {
    if (!sheet) return;
    setSheetBusy(true);
    try {
      await chooseByHand(sheet.id, choice);
    } catch (err) {
      setSheetError(`Your choice was not saved: ${String(err)}`);
      try {
        const now = await fetchWorkout(sheet.id);
        setSheet(now);
        if (!now) setError(gone);
      } catch {
        // The server cannot be reached: keep the sheet as it was, with the reason shown.
      }
      void load();
      return;
    } finally {
      setSheetBusy(false);
    }
    setSheet(null);
    setError(null);
    void load();
  };

  const tabs = tabsFor(sources?.filter((s) => s.connected).map((s) => s.id) ?? [], workoutTypes);
  const view = viewFor(hash, tabs);

  return (
    <main className="page">
      <Shell tabs={tabs} view={view}>
        {connectError !== null && (
          <section className="card error" role="alert">
            <h2 className="label">Could not connect</h2>
            <p>{connectError}</p>
          </section>
        )}
        {error && (
          <section className="card error" role="alert">
            <h2 className="label">{error.title}</h2>
            <p>{error.message}</p>
          </section>
        )}
        {settings &&
          (view === 'settings' ? (
            <SettingsScreen
              units={settings.units}
              saving={saving}
              onChoose={chooseUnits}
              maxHeartRate={settings.maxHeartRate}
              onSaveMaxHeartRate={saveMaxHeartRate}
              workoutKinds={workoutKinds}
              excludedKinds={settings.excludedKinds}
              onSaveExcludedKinds={saveExcludedKinds}
              reportedMuscleNames={muscleNames}
              muscleNames={settings.muscleNames}
              onSaveMuscleNames={saveMuscleNames}
              measureSources={measureSources}
              onReorder={reorder}
              sources={sources ?? []}
              connecting={connecting}
              onConnect={connect}
            />
          ) : (
            sources && (
              <PageView
                id={view}
                sources={sources}
                kpis={kpis}
                effort={effort}
                cardio={cardio}
                activity={activity}
                strength={strength}
                body={body}
                weekly={weeklyData}
                muscles={muscles}
                weights={weights}
                units={settings.units}
                onSync={sync}
                movements={
                  <MovementsPage
                    movements={movements}
                    progress={progress}
                    effort={effortByMovement}
                    selected={shownMovement(movementQuery.id, movements)}
                    range={movementQuery.range}
                    onSelect={(id) => setMovementQuery((q) => ({ ...q, id }))}
                    onRange={(range) => setMovementQuery((q) => ({ ...q, range }))}
                    units={settings.units}
                  />
                }
                history={
                  <>
                    <WorkoutHistoryCard
                      history={history}
                      type={historyQuery.type}
                      onType={(type) => setHistoryQuery((q) => ({ ...q, type, pages: 1 }))}
                      source={historyQuery.source}
                      onSource={(source) => setHistoryQuery((q) => ({ ...q, source, pages: 1 }))}
                      onMore={() => setHistoryQuery((q) => ({ ...q, pages: q.pages + 1 }))}
                      loading={historyLoading}
                      units={settings.units}
                      onOpen={(id) => void openWorkout(id)}
                    />
                    {sheet && (
                      <WorkoutSheet
                        key={sheet.id}
                        detail={sheet}
                        units={settings.units}
                        busy={sheetBusy}
                        error={sheetError}
                        onSplit={() => void choose({ split: true })}
                        onMerge={(mergeWith) => void choose({ mergeWith })}
                        onOpenWorkout={(id) => void openWorkout(id)}
                        onClose={() => setSheet(null)}
                      />
                    )}
                  </>
                }
              />
            )
          ))}
      </Shell>
    </main>
  );
}

/** The view for each page. A page added to PAGES fails the type check here until it has one. */
function PageView({
  id,
  sources,
  kpis,
  effort,
  cardio,
  activity,
  strength,
  body,
  weekly,
  muscles,
  weights,
  units,
  onSync,
  movements,
  history,
}: {
  id: PageId;
  sources: SourceStatus[];
  kpis: KpiSection[];
  effort: CardioEffort | null;
  cardio: CardioPage | null;
  activity: ActivityYear | null;
  strength: StrengthPage | null;
  body: BodyPage | null;
  weekly: Weekly | null;
  muscles: MuscleMap | null;
  weights: WeightReading[];
  units: Units;
  onSync: (id: SourceId) => void;
  movements: ReactNode;
  history: ReactNode;
}) {
  switch (id) {
    case 'overview':
      return (
        <Overview
          kpis={kpis}
          heatmap={<Heatmap activity={activity} />}
          sources={sources}
          weights={weights}
          units={units}
          onSync={onSync}
          soreness={muscles && <MuscleMapCard data={muscles} />}
          cardio={effort && <CardioEffortCard key={effort.source.id} data={effort} />}
        />
      );
    case 'weekly':
      return <WeeklyCard weekly={weekly} units={units} />;
    case 'body':
      return body && <Body data={body} units={units} />;
    case 'strength':
      return strength && <Strength data={strength} units={units} />;
    case 'cardio':
      return cardio && <Cardio data={cardio} />;
    case 'movements':
      return movements;
    case 'workouts':
      return history;
    default: {
      const unhandled: never = id;
      return unhandled;
    }
  }
}
