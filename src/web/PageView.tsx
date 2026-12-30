import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useRef, useState } from 'react';
import type { RangeId } from '../server/analytics/ranges';
import type { WorkoutDetail } from '../server/analytics/workouts';
import type { Units } from '../server/settings';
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
import { dayPages } from './Heatmap';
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
  report: Report;
};

/**
 * The view for each page, its dated charts, figures and Workout History's list over `range`, Cardio's
 * for `cardioType`. Each card reads only what it shows, so a page asks only for its own data, and its
 * reads run together. A page added to PAGES fails the type check here until it has one.
 */
export function PageView({ id, range, cardioType, report }: Props) {
  switch (id) {
    case 'overview':
      return <OverviewView range={range} report={report} />;
    case 'body':
      return <BodyView range={range} />;
    case 'strength':
      return <StrengthPageView range={range} />;
    case 'cardio':
      return <CardioView range={range} type={cardioType} />;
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
  // The heatmap day whose workouts the open sheet pages through; its pages come from the live read.
  const [day, setDay] = useState<string | null>(null);
  const pagesOf = (d: string | null) => dayPages(activity.data?.days.find((x) => x.day === d));

  // Until the statuses arrive the cards load as usual; with none connected, the Overview points to Settings.
  if (sources.data && !sources.data.some((s) => s.connected)) return <NothingConnected />;
  return (
    <OverviewLayout
      kpis={
        <Loaded label="Key figures" results={[kpis, settings]}>
          {(k, s) => <KeyFigures kpis={k} range={range} units={s.units} />}
        </Loaded>
      }
      activity={
        <Loaded label="Activity" results={[activity, kpis, settings]}>
          {(a, k, s) => (
            <>
              <ActivityCard
                activity={a}
                kpis={k}
                range={range}
                units={s.units}
                onOpenDay={(d) => {
                  const first = pagesOf(d)[0];
                  if (!first) return;
                  setDay(d);
                  workout.open(first.id);
                }}
              />
              {workout.sheet(s.units, pagesOf(day))}
            </>
          )}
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
            {(e) => e && <CardioEffortCard data={e} range={range} />}
          </Loaded>
        )
      }
    />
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
 * loads and fails in its place. Without a movement (no Tonal, or no sets yet) there is no second row.
 */
function StrengthPageView({ range }: { range: RangeId }) {
  // The movement the person chose; null until they do.
  const [chosen, setChosen] = useState<string | null>(null);
  const strength = useQuery(queries.strength);
  const movements = useQuery(queries.movements);
  const effort = useQuery(queries.effortByMovement);
  const settings = useQuery(queries.settings);
  // The chosen movement's progression; with none chosen, the most recently trained one's.
  const selected = shownMovement(chosen, movements.data ?? []);
  const progress = useQuery(queries.movement(selected, range));
  return (
    <div className="strength-page fill-height">
      <Loaded label="Strength" results={[strength, settings]}>
        {(st, s) => <Strength data={st} units={s.units} range={range} />}
      </Loaded>
      {!(movements.data?.length === 0 && effort.data === null) && (
        <Loaded label="Movements" results={[movements, effort, settings]}>
          {(list, e, s) => (
            <MovementsRow
              movements={list}
              progress={progress}
              effort={e}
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
 * the body signals are absent when they have nothing to show.
 */
function CardioView({ range, type }: { range: RangeId; type: CardioFamily | null }) {
  const cardio = useQuery(queries.cardio(type));
  const signals = useQuery(queries.cardioSignals);
  const settings = useQuery(queries.settings);
  // While a type is chosen, the body signals say they are not narrowed by it.
  const narrowed = cardio.data !== undefined && cardio.data.filter.type !== null;
  return (
    <div className="cardio-page">
      <Loaded label="Key figures" results={[cardio, settings]}>
        {(c, s) => <CardioStrip data={c} range={range} units={s.units} />}
      </Loaded>
      <div className="cardio-row cardio-middle">
        <Loaded label="Fitness trend" results={[cardio]}>
          {(c) => <Cardio data={c} range={range} />}
        </Loaded>
        {cardio.data?.effort !== null && (
          <Loaded label="Cardio effort" results={[cardio]}>
            {(c) => c.effort && <CardioEffortCard data={c.effort} range={range} />}
          </Loaded>
        )}
      </div>
      <div className="cardio-row cardio-bottom">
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
  );
}

/**
 * A workout's sheet, opened by id from any card (Workout History, the Overview's heatmap): `open` loads it, and `sheet` renders it in the person's units (nothing when
 * none is open), paging through `pages` when the open workout is one of several. Closing gives focus
 * back to what opened it. A split or merge chosen in it closes it and re-reads the page's data, so
 * the pages are read afresh; a refused one says why inside the sheet and re-reads it, and one that no
 * longer exists closes, the page saying so.
 */
function useWorkoutSheet(report: Report): {
  open: (id: string) => void;
  sheet: (units: Units, pages?: readonly SheetPage[]) => ReactNode;
} {
  const client = useQueryClient();
  // The open workout's sheet, as the server sent it; null when none is open.
  const [sheet, setSheet] = useState<WorkoutDetail | null>(null);
  const [sheetBusy, setSheetBusy] = useState(false);
  // Why the last choice made in the sheet was not saved, shown inside it (the page's error is behind it).
  const [sheetError, setSheetError] = useState<string | null>(null);
  // The arrow the open workout was paged to by, which takes focus in it; null when opened from a card.
  const [arrivedBy, setArrivedBy] = useState<'prev' | 'next' | null>(null);
  // What had focus when the sheet opened, given it back on close.
  const opener = useRef<HTMLElement | null>(null);

  // Closing, by the person or after a saved choice, gives focus back to what opened the sheet,
  // without moving the page.
  const close = () => {
    setSheet(null);
    if (opener.current?.isConnected) opener.current.focus({ preventScroll: true });
  };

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
      if (!sheet) opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setArrivedBy(null);
      void openWorkout(id);
    },
    sheet: (units, pages) =>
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
