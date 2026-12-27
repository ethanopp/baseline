import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { DEFAULT_MOVEMENT_RANGE, type MovementProgress } from '../server/analytics/movements';
import type { WorkoutDetail } from '../server/analytics/workouts';
import type { Units } from '../server/settings';
import type { SourceId } from '../server/sources';
import {
  chooseByHand,
  fetchWorkout,
  type HistoryQuery,
  type MovementQuery,
  queries,
  refreshData,
  shownMovement,
  startSync,
} from './api';
import { Body } from './Body';
import { Cardio } from './Cardio';
import { PersonalBestsCard } from './CardioBests';
import { CardioEffortCard } from './CardioEffort';
import { SourcesCard, WeightsCard } from './Dashboard';
import { Heatmap } from './Heatmap';
import { KpiBar } from './KpiBar';
import { Loaded, type Read } from './Loaded';
import { MovementsPage } from './Movements';
import { MuscleMapCard } from './MuscleMap';
import { OverviewLayout } from './Overview';
import type { PageId } from './pages';
import { Strength } from './Strength';
import { WeeklyCard } from './Weekly';
import { WorkoutHistoryCard } from './WorkoutHistory';
import { WorkoutSheet } from './WorkoutSheet';

/** A failure of something the person did (a sync, a save), shown above the page until the next one. */
export type PageError = { title: string; message: string };
/** Shows an action's failure on the page, or clears it (null) once one succeeds. */
export type Report = (error: PageError | null) => void;

/**
 * The view for each page. Each card reads only what it shows, so a page asks only for its own
 * data, and its reads run together. A page added to PAGES fails the type check here until it has one.
 */
export function PageView({ id, report }: { id: PageId; report: Report }) {
  switch (id) {
    case 'overview':
      return <OverviewView report={report} />;
    case 'weekly':
      return <WeeklyView />;
    case 'body':
      return <BodyView />;
    case 'strength':
      return <StrengthPageView />;
    case 'cardio':
      return <CardioView report={report} />;
    case 'movements':
      return <MovementsView />;
    case 'workouts':
      return <WorkoutsView report={report} />;
    default: {
      const unhandled: never = id;
      return unhandled;
    }
  }
}

function OverviewView({ report }: { report: Report }) {
  const client = useQueryClient();
  const settings = useQuery(queries.settings);
  const kpis = useQuery(queries.kpis);
  const activity = useQuery(queries.activity);
  const muscles = useQuery(queries.muscles);
  const effort = useQuery(queries.cardioEffort);
  const sources = useQuery(queries.sources);
  const weights = useQuery(queries.weights);

  // Starts the run (or joins the one under way); the statuses it returns say so and are followed.
  const sync = async (id: SourceId) => {
    try {
      client.setQueryData(queries.sources.queryKey, await startSync(id));
    } catch (err) {
      report({ title: 'Sync failed', message: `The sync could not start: ${String(err)}` });
    }
  };

  return (
    <OverviewLayout
      kpis={
        <Loaded label="Key figures" results={[kpis, settings]}>
          {(k, s) => <KpiBar sections={k} units={s.units} />}
        </Loaded>
      }
      heatmap={
        <Loaded label="Activity" results={[activity]}>
          {(a) => <Heatmap activity={a} />}
        </Loaded>
      }
      // A card the server says has nothing to show is absent, so the other fills the row.
      soreness={
        muscles.data !== null && (
          <Loaded label="Muscle load" results={[muscles]}>
            {(m) => m && <MuscleMapCard data={m} />}
          </Loaded>
        )
      }
      cardio={
        effort.data !== null && (
          <Loaded label="Cardio effort" results={[effort]}>
            {(e) => e && <CardioEffortCard data={e} />}
          </Loaded>
        )
      }
      sources={
        <>
          <Loaded label="Sources" results={[sources]}>
            {(s) => <SourcesCard sources={s} onSync={(id) => void sync(id)} />}
          </Loaded>
          <Loaded label="Weight" results={[weights, settings]}>
            {(w, s) => <WeightsCard weights={w} units={s.units} />}
          </Loaded>
        </>
      }
    />
  );
}

function WeeklyView() {
  const weekly = useQuery(queries.weekly);
  const settings = useQuery(queries.settings);
  return (
    <Loaded label="Last 12 weeks" results={[weekly, settings]}>
      {(w, s) => <WeeklyCard weekly={w} units={s.units} />}
    </Loaded>
  );
}

function BodyView() {
  const body = useQuery(queries.body);
  const settings = useQuery(queries.settings);
  return (
    <Loaded label="Body" results={[body, settings]}>
      {(b, s) => <Body data={b} units={s.units} />}
    </Loaded>
  );
}

function StrengthPageView() {
  const strength = useQuery(queries.strength);
  const settings = useQuery(queries.settings);
  return (
    <Loaded label="Strength" results={[strength, settings]}>
      {(st, s) => <Strength data={st} units={s.units} />}
    </Loaded>
  );
}

/**
 * The fitness trend beside the Overview's weekly effort card, from the same cached read, then the
 * personal bests, whose names open a workout's sheet; absent when no workout qualifies.
 */
function CardioView({ report }: { report: Report }) {
  const cardio = useQuery(queries.cardio);
  const effort = useQuery(queries.cardioEffort);
  const settings = useQuery(queries.settings);
  const workout = useWorkoutSheet(report);
  return (
    <>
      <div className="card-pair">
        <Loaded label="Fitness trend" results={[cardio]}>
          {(c) => <Cardio data={c} />}
        </Loaded>
        {effort.data !== null && (
          <Loaded label="Cardio effort" results={[effort]}>
            {(e) => e && <CardioEffortCard data={e} />}
          </Loaded>
        )}
      </div>
      {cardio.data?.bests.length !== 0 && (
        <Loaded label="Personal bests" results={[cardio, settings]}>
          {(c, s) => (
            <>
              <PersonalBestsCard bests={c.bests} units={s.units} onOpen={workout.open} />
              {workout.sheet(s.units)}
            </>
          )}
        </Loaded>
      )}
    </>
  );
}

function MovementsView() {
  const [query, setQuery] = useState<MovementQuery>({ id: null, range: DEFAULT_MOVEMENT_RANGE });
  const movements = useQuery(queries.movements);
  const effort = useQuery(queries.effortByMovement);
  const settings = useQuery(queries.settings);
  // The chosen movement's progression; with none chosen, the most recently trained one's.
  const selected = shownMovement(query.id, movements.data ?? []);
  const progress = useQuery(queries.movement(selected, query.range));
  // With no movement there is no progression to wait for.
  const shown: Read<MovementProgress | null> = selected === null ? { data: null, error: null, refetch: progress.refetch } : progress;
  return (
    <Loaded label="Movements" results={[movements, effort, settings, shown]}>
      {(list, e, s, p) => (
        <MovementsPage
          movements={list}
          progress={p}
          effort={e}
          selected={selected}
          range={query.range}
          onSelect={(id) => setQuery((q) => ({ ...q, id }))}
          onRange={(range) => setQuery((q) => ({ ...q, range }))}
          units={s.units}
        />
      )}
    </Loaded>
  );
}

/**
 * A workout's sheet, opened by id from any card: `open` loads it, and `sheet` renders it in the
 * person's units (nothing when none is open). A split or merge chosen in it re-reads the page's data; a refused one
 * says why inside the sheet and re-reads it, and one that no longer exists closes, the page saying so.
 */
function useWorkoutSheet(report: Report): { open: (id: string) => void; sheet: (units: Units) => ReactNode } {
  const client = useQueryClient();
  // The open workout's sheet, as the server sent it; null when none is open.
  const [sheet, setSheet] = useState<WorkoutDetail | null>(null);
  const [sheetBusy, setSheetBusy] = useState(false);
  // Why the last choice made in the sheet was not saved, shown inside it (the page's error is behind it).
  const [sheetError, setSheetError] = useState<string | null>(null);

  const gone = { title: 'Could not load', message: 'That workout is no longer listed; the list has been re-read.' };

  const openWorkout = async (id: string) => {
    try {
      const detail = await fetchWorkout(id);
      setSheetError(null);
      setSheet(detail);
      if (!detail) {
        report(gone);
        void refreshData(client);
      }
    } catch (err) {
      report({ title: 'Could not load', message: `The workout could not be loaded: ${String(err)}` });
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
        if (!now) report(gone);
      } catch {
        // The server cannot be reached: keep the sheet as it was, with the reason shown.
      }
      void refreshData(client);
      return;
    } finally {
      setSheetBusy(false);
    }
    setSheet(null);
    report(null);
    void refreshData(client);
  };

  return {
    open: (id) => void openWorkout(id),
    sheet: (units) =>
      sheet && (
      <WorkoutSheet
        key={sheet.id}
        detail={sheet}
        units={units}
        busy={sheetBusy}
        error={sheetError}
        onSplit={() => void choose({ split: true })}
        onMerge={(mergeWith) => void choose({ mergeWith })}
        onOpenWorkout={(id) => void openWorkout(id)}
        onClose={() => setSheet(null)}
      />
    ),
  };
}

function WorkoutsView({ report }: { report: Report }) {
  const [query, setQuery] = useState<HistoryQuery>({ type: null, source: null, pages: 1 });
  const history = useQuery(queries.workouts(query));
  const settings = useQuery(queries.settings);
  const workout = useWorkoutSheet(report);

  return (
    <Loaded label="Workout History" results={[history, settings]}>
      {(h, s) => (
        <>
          <WorkoutHistoryCard
            history={h}
            type={query.type}
            onType={(type) => setQuery((q) => ({ ...q, type, pages: 1 }))}
            source={query.source}
            onSource={(source) => setQuery((q) => ({ ...q, source, pages: 1 }))}
            onMore={() => setQuery((q) => ({ ...q, pages: q.pages + 1 }))}
            loading={history.isFetching}
            units={s.units}
            onOpen={workout.open}
          />
          {workout.sheet(s.units)}
        </>
      )}
    </Loaded>
  );
}
