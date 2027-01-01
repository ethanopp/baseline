import type { ReactNode } from 'react';
import type { ActivityYear } from '../server/analytics/activity';
import type { KpiFigures, KpiSection } from '../server/analytics/overview';
import type { RangeId } from '../server/analytics/ranges';
import type { Units } from '../server/settings';
import { periodLabel } from './DateFilter';
import { Heatmap } from './Heatmap';
import { KpiBar, KpiTiles } from './KpiBar';
import type { SheetPage } from './WorkoutSheet';

/** The KPI section shown in the activity card, beside the heatmap it describes, not in the KPI bar. */
const ACTIVITY_SECTION: KpiSection['id'] = 'totals';

/** The KPI bar: the range's tiles of every section but the one the activity card shows. */
export function KeyFigures({ kpis, range, units }: { kpis: KpiFigures; range: RangeId; units: Units }) {
  const chosen = kpis.ranges.find((r) => r.id === range);
  if (!chosen) return null;
  const tiles = kpis.sections[range].filter((s) => s.id !== ACTIVITY_SECTION).flatMap((s) => s.tiles);
  return <KpiBar tiles={tiles} range={chosen} units={units} />;
}

/** The activity card: the year heatmap, with the range's workout totals at its head; a chosen day opens its workouts. */
export function ActivityCard({
  activity,
  kpis,
  range,
  units,
  onOpen,
}: {
  activity: ActivityYear | null;
  kpis: KpiFigures;
  range: RangeId;
  units: Units;
  onOpen?: (pages: SheetPage[]) => void;
}) {
  const chosen = kpis.ranges.find((r) => r.id === range);
  const near = kpis.sections[range].find((s) => s.id === ACTIVITY_SECTION);
  const figures = chosen && near && (
    <div className="heatmap-figures">
      <h3 className="label">{periodLabel(chosen)}</h3>
      <KpiTiles tiles={near.tiles} range={chosen} units={units} />
    </div>
  );
  return <Heatmap activity={activity} figures={figures} onOpen={onOpen} />;
}

/** What the Overview shows with no source connected: where to connect one. */
export function NothingConnected() {
  return (
    <section className="card">
      <h2 className="label">Connect a source</h2>
      <p className="note">
        Connect your sources in <a href="#settings">Settings</a> and your figures appear here.
      </p>
    </section>
  );
}

type Slots = {
  /** The KPI bar. */
  kpis: ReactNode;
  /** The full-width activity card, when there is one. */
  activity?: ReactNode;
  /** The half-width pair: the muscle soreness map, then the cardio effort chart. A lone card fills the row. */
  soreness?: ReactNode;
  cardio?: ReactNode;
};

/**
 * The shared home, built from measures: the KPI bar, the activity card with the workout
 * totals beside the heatmap, then the soreness and cardio pair, which takes the rest of the
 * window's height on a computer. A part with nothing to show is absent. Sources connect and sync in Settings.
 */
export function OverviewLayout({ kpis, activity, soreness, cardio }: Slots) {
  return (
    <div className="overview">
      {kpis}
      {activity}
      {(soreness || cardio) && (
        <div className="card-pair fill-height">
          {soreness}
          {cardio}
        </div>
      )}
    </div>
  );
}

type Props = Omit<Slots, 'kpis' | 'activity'> & {
  kpis: KpiFigures;
  range: RangeId;
  units: Units;
  /** Whether any source is connected; with none the Overview points to Settings. */
  anyConnected: boolean;
  /** The heatmap's year, when a connected source records workouts. */
  activity: ActivityYear | null;
};

/** The Overview from its figures, every one already read. */
export function Overview({ kpis, range, units, anyConnected, activity, soreness, cardio }: Props) {
  if (!anyConnected) return <NothingConnected />;
  return (
    <OverviewLayout
      kpis={<KeyFigures kpis={kpis} range={range} units={units} />}
      activity={<ActivityCard activity={activity} kpis={kpis} range={range} units={units} />}
      soreness={soreness}
      cardio={cardio}
    />
  );
}
