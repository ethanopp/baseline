import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import type { RangeId } from '../server/analytics/ranges';
import type { WorkoutDetail } from '../server/analytics/workouts';
import type { Units } from '../server/settings';
import type { Region } from '../server/muscles';
import type { CardioFamily } from '../server/workout-types';
import {
  chooseByHand,
  fetchWorkout,
  type HistoryQuery,
  queries,
  refreshData,
  shownMovement,
} from './api';
import { Body } from './Body';
import { Cardio } from './Cardio';
import { DistanceCard } from './CardioDistance';
import { CardioEffortCard } from './CardioEffort';
import { CardioSignalsCard } from './CardioSignals';
import { CardioStrip } from './CardioStrip';
import { HeartRateZonesCard } from './CardioZones';
import { Loaded } from './Loaded';
import { MovementsRow } from './Movements';
import { MuscleMapCard } from './MuscleMap';
import { ActivityCard, KeyFigures, NothingConnected, OverviewLayout } from './Overview';
import type { PageId, View } from './pages';
import { Strength } from './Strength';
import { WorkoutHistoryCard } from './WorkoutHistory';
import { pagerFor, type SheetPage, WorkoutSheet } from './WorkoutSheet';

/** A failure of something the person did (a sync, a save), shown above the page until the next one. */
export type PageError = { title: string; message: string };
/** Shows an action's failure on the page, or clears it (null) once one succeeds. */
export type Report = (error: PageError | null) => void;

/**
 * Whether a view has anything the date filter changes, so shows it: the Overview's key figures and
 * cardio effort, Body's measures, Workout History's list. Once the Overview's or Body's data says
 * there is none, neither has one; until then they are taken to have some, so the filter does not
 * come and go. It asks only for the view's own data.
 */
export function useDateFilter(view: View): boolean {
  const kpis = useQuery({ ...queries.kpis, enabled: view === 'overview' });
  const effort = useQuery({ ...queries.cardioEffort, enabled: view === 'overview' });
  const body = useQuery({ ...queries.body, enabled: view === 'body' });
  switch (view) {
    case 'overview':
      if (kpis.data === undefined || effort.data === undefined) return true;
      return (effort.data?.weeks.length ?? 0) > 0 || Object.values(kpis.data.sections).some((s) => s.length > 0);
    case 'body':
      return body.data === undefined || body.data.measures.length > 0;
    case 'strength':
    case 'cardio':
    case 'workouts':
      return true;
    case 'settings':
      return false;
  }
}

type Props = {
  id: PageId;
  range: RangeId;
  /** The workout type the Cardio page is asked for; null for every type. */
  cardioType: CardioFamily | null;
  /** The body region the Strength page is asked for; null for every region. */
  strengthRegion: Region | null;
  report: Report;
};

/**
 * The view for each page, its dated charts, figures and Workout History's list over `range`, Cardio's
 * for `cardioType`, Strength's for `strengthRegion`. Each card reads only what it shows, so a page asks only for its own data, and its
 * reads run together. A page added to PAGES fails the type check here until it has one.
 */
export function PageView({ id, range, cardioType, strengthRegion, report }: Props) {
  switch (id) {
    case 'overview':
      return <OverviewView range={range} report={report} />;
    case 'body':
      return <BodyView range={range} />;
    case 'strength':
      return <StrengthPageView range={range} region={strengthRegion} />;
    case 'cardio':
      return <CardioView range={range} type={cardioType} report={report} />;
    case 'workouts':
      return <WorkoutsView range={range} report={report} />;
    default: {
      const unhandled: never = id;
      return unhandled;
    }
  }
}

function OverviewView({ range, report }: { range: RangeId; report: Report }) {
  const settings = useQuery(queries.settings);
  const kpis = useQuery(queries.kpis);
  const activity = useQuery(queries.activity);
  const muscles = useQuery(queries.muscles);
  const effort = useQuery(queries.cardioEffort);
  const sources = useQuery(queries.sources);
  const workout = useWorkoutSheet(report);

  // Until the statuses arrive the cards load as usual; with none connected, the Overview points to Settings.
  if (sources.data && !sources.data.some((s) => s.connected)) return <NothingConnected />;
  return (
    <>
      <OverviewLayout
        kpis={
          <Loaded label="Key figures" results={[kpis, settings]}>
            {(k, s) => <KeyFigures kpis={k} range={range} units={s.units} />}
          </Loaded>
        }
        activity={
          <Loaded label="Activity" results={[activity, kpis, settings]}>
            {(a, k, s) => <ActivityCard activity={a} kpis={k} range={range} units={s.units} onOpen={workout.openPages} />}
          </Loaded>
        }
        // A card the server says has nothing to show is absent, so the other fills the row.
        soreness={
          muscles.data !== null && (
            <Loaded label="Muscle load" results={[muscles]}>
              {(m) => m && <MuscleMapCard data={m} onOpen={workout.openPages} />}
            </Loaded>
          )
        }
        cardio={
          effort.data !== null && (
            <Loaded label="Cardio effort" results={[effort]}>
              {(e) => e && <CardioEffortCard data={e} range={range} onOpen={workout.openPages} />}
            </Loaded>
          )
        }
      />
      {/* Outside the layout, so a muscle or a week opens it even when the Activity card failed to load. */}
      {settings.data && workout.sheet(settings.data.units)}
    </>
  );
}

function BodyView({ range }: { range: RangeId }) {
  const body = useQuery(queries.body);
  const settings = useQuery(queries.settings);
  return (
    <Loaded label="Body" results={[body, settings]}>
      {(b, s) => <Body data={b} units={s.units} range={range} />}
    </Loaded>
  );
}

/**
 * The Strength page's two rows, each with its own reads, so a failure in one leaves the other: the
 * scores beside the muscles, then the movements with the chosen one's progression, whose own read
 * loads and fails in its place. Without any movement (no Tonal, or no sets yet; the reads for every
 * region decide it) there is no second row. A region with none keeps the row, and the Movements card
 * says so.
 * Every read but the chosen movement's and those every-region ones is narrowed to `region` by the
 * server, the scores excepted.
 */
function StrengthPageView({ range, region }: { range: RangeId; region: Region | null }) {
  // The movement the person chose; null until they do.
  const [chosen, setChosen] = useState<string | null>(null);
  const strength = useQuery(queries.strength(region));
  const movements = useQuery(queries.movements(region));
  const effort = useQuery(queries.effortByMovement(region));
  // Every region's answers, only to decide whether there is a second row; in All these are the same reads.
  const everyMovement = useQuery(queries.movements(null));
  const everyEffort = useQuery(queries.effortByMovement(null));
  const settings = useQuery(queries.settings);
  // The chosen movement's progression; with none chosen, or one outside the region's list, the
  // list's most recently trained one's.
  const selected = shownMovement(chosen, movements.data ?? []);
  const progress = useQuery(queries.movement(selected, range));
  return (
    <div className="strength-page fill-height">
      <Loaded label="Strength" results={[strength, settings]}>
        {(st, s) => <Strength data={st} units={s.units} range={range} />}
      </Loaded>
      {!(everyMovement.data?.length === 0 && everyEffort.data === null) && (
        <Loaded label="Movements" results={[movements, effort, settings]}>
          {(list, e, s) => (
            <MovementsRow
              movements={list}
              region={region}
              progress={progress}
              effort={e}
              range={range}
              selected={selected}
              onSelect={setChosen}
              units={s.units}
            />
          )}
        </Loaded>
      )}
    </div>
  );
}

/**
 * The Cardio page on one screen, narrowed to the type chosen beside the date filter: the strip of
 * headline figures, then the fitness trend beside the weekly effort, then the distance this year beside the heart rate
 * zones and the body signals. One read answers every workout figure for the chosen type; the server
 * decides which type applied, and the body figures and body signals are never narrowed. The distance
 * and heart rate zones cards are always there (each says when it has nothing to show); the effort and
 * the body signals are absent when they have nothing to show. The two rows of cards share the window's
 * height equally on a computer.
 */
function CardioView({ range, type, report }: { range: RangeId; type: CardioFamily | null; report: Report }) {
  const cardio = useQuery(queries.cardio(type));
  const signals = useQuery(queries.cardioSignals);
  const settings = useQuery(queries.settings);
  // While a type is chosen, the body signals say they are not narrowed by it.
  const narrowed = cardio.data !== undefined && cardio.data.filter.type !== null;
  const workout = useWorkoutSheet(report);
  return (
    <>
      <div className="cardio-page">
        <Loaded label="Key figures" results={[cardio, settings]}>
          {(c, s) => <CardioStrip data={c} range={range} units={s.units} />}
        </Loaded>
        <div className="cardio-row cardio-middle fill-height">
          <Loaded label="Fitness trend" results={[cardio]}>
            {(c) => <Cardio data={c} range={range} />}
          </Loaded>
          {cardio.data?.effort !== null && (
            <Loaded label="Cardio effort" results={[cardio]}>
              {(c) => c.effort && <CardioEffortCard data={c.effort} range={range} onOpen={workout.openPages} />}
            </Loaded>
          )}
        </div>
        <div className="cardio-row cardio-bottom fill-height">
          <Loaded label="Distance this year" results={[cardio, settings]}>
            {(c, s) => <DistanceCard years={c.distance} units={s.units} />}
          </Loaded>
          <Loaded label="Heart rate zones" results={[cardio]}>
            {(c) => <HeartRateZonesCard data={c} range={range} />}
          </Loaded>
          {signals.data !== null && (
            <Loaded label="Body signals" results={[signals]}>
              {(s) => s && <CardioSignalsCard data={s} range={range} unfiltered={narrowed} />}
            </Loaded>
          )}
        </div>
      </div>
      {settings.data && workout.sheet(settings.data.units)}
    </>
  );
}

/**
 * A workout's sheet, opened from any card: `open` loads one workout (Workout History), and
 * `openPages` opens the first of a card's pages (`sheetPages`: the heatmap's day, a muscle, a week)
 * and pages through them; with no pages it opens nothing. `sheet` renders it in the person's units
 * (nothing when none is open). The pages are the list as it was when opened. A split or merge chosen
 * in it closes it and re-reads the page's data; a refused one says why inside the sheet and re-reads
 * it, and one that no longer exists (opened, or paged to) closes, the page saying so.
 */
function useWorkoutSheet(report: Report): {
  open: (id: string) => void;
  openPages: (pages: readonly SheetPage[]) => void;
  sheet: (units: Units) => ReactNode;
} {
  const client = useQueryClient();
  // The open workout's sheet, as the server sent it; null when none is open.
  const [sheet, setSheet] = useState<WorkoutDetail | null>(null);
  const [sheetBusy, setSheetBusy] = useState(false);
  // Why the last choice made in the sheet was not saved, shown inside it (the page's error is behind it).
  const [sheetError, setSheetError] = useState<string | null>(null);
  // The arrow the open workout was paged to by, which takes focus in it; null when opened from a card.
  const [arrivedBy, setArrivedBy] = useState<'prev' | 'next' | null>(null);
  // The pages the open sheet steps through; null when it was opened on one workout.
  const [pages, setPages] = useState<readonly SheetPage[] | null>(null);
  const close = () => setSheet(null);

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
    close();
    report(null);
    void refreshData(client);
  };

  return {
    open: (id) => {
      setPages(null);
      setArrivedBy(null);
      void openWorkout(id);
    },
    openPages: (list) => {
      const first = list[0];
      if (!first) return;
      setPages(list);
      setArrivedBy(null);
      void openWorkout(first.id);
    },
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
        onClose={close}
        pager={pages ? pagerFor(pages, sheet.id) : null}
        onPage={(id, from) => {
          setArrivedBy(from);
          void openWorkout(id);
        }}
        focusOn={arrivedBy}
      />
    ),
  };
}

/** Workout History, over the page's range: a new range starts at the first page and keeps the chosen type and source. */
function WorkoutsView({ range, report }: { range: RangeId; report: Report }) {
  const [query, setQuery] = useState<HistoryQuery>({ type: null, source: null, range, pages: 1 });
  // While rendering, not in an effect, so the new range is never asked for with the old one's page count.
  if (query.range !== range) setQuery((q) => ({ ...q, range, pages: 1 }));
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
            range={range}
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
