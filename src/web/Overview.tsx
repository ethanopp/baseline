import type { ReactNode } from 'react';
import type { ActivityYear } from '../server/analytics/activity';
import type { KpiSection } from '../server/analytics/overview';
import type { Units } from '../server/settings';
import { Heatmap } from './Heatmap';
import { KpiBar, KpiTiles } from './KpiBar';

/** The KPI section shown in the activity card, beside the heatmap it describes, not in the KPI bar. */
const ACTIVITY_SECTION: KpiSection['id'] = 'last30';

/** The KPI bar: the tiles of every section but the one the activity card shows. */
export function KeyFigures({ kpis, units }: { kpis: KpiSection[]; units: Units }) {
  return <KpiBar tiles={kpis.filter((s) => s.id !== ACTIVITY_SECTION).flatMap((s) => s.tiles)} units={units} />;
}

/** The activity card: the heatmap, with the last 30 days' tiles at its head; a chosen day opens its workouts. */
export function ActivityCard({
  activity,
  kpis,
  units,
  onOpenDay,
}: {
  activity: ActivityYear | null;
  kpis: KpiSection[];
  units: Units;
  onOpenDay?: (day: string) => void;
}) {
  const near = kpis.find((s) => s.id === ACTIVITY_SECTION);
  const figures = near && (
    <div className="heatmap-figures">
      <h3 className="label">{near.label}</h3>
      <KpiTiles tiles={near.tiles} units={units} />
    </div>
  );
  return <Heatmap activity={activity} figures={figures} onOpenDay={onOpenDay} />;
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
 * The shared home, built from measures: the KPI bar, the activity card with the last 30
 * days' tiles beside the heatmap, then the soreness and cardio pair, which takes the rest of the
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
  kpis: KpiSection[];
  units: Units;
  /** Whether any source is connected; with none the Overview points to Settings. */
  anyConnected: boolean;
  /** The heatmap's year, when a connected source records workouts. */
  activity: ActivityYear | null;
};

/** The Overview from its figures, every one already read. */
export function Overview({ kpis, units, anyConnected, activity, soreness, cardio }: Props) {
  if (!anyConnected) return <NothingConnected />;
  return (
    <OverviewLayout
      kpis={<KeyFigures kpis={kpis} units={units} />}
      activity={<ActivityCard activity={activity} kpis={kpis} units={units} />}
      soreness={soreness}
      cardio={cardio}
    />
  );
}
