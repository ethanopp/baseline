import type { ReactNode } from 'react';
import type { WeightReading } from '../server/analytics/measures';
import type { KpiSection } from '../server/analytics/overview';
import type { Units } from '../server/settings';
import type { SourceStatus } from '../server/sources';
import { Dashboard } from './Dashboard';
import { KpiBar } from './KpiBar';

type Slots = {
  /** The KPI bar. */
  kpis: ReactNode;
  /** The full-width activity heatmap, when there is one. */
  heatmap?: ReactNode;
  /** The half-width pair: the muscle soreness map, then the cardio effort chart. A lone card fills the row. */
  soreness?: ReactNode;
  cardio?: ReactNode;
  /** The sources and their controls, then the latest weights. */
  sources: ReactNode;
};

/**
 * The shared home, built from measures: the KPI bar, the heatmap, then the soreness and cardio
 * pair. A part with nothing to show is absent. The sources and their controls follow.
 */
export function OverviewLayout({ kpis, heatmap, soreness, cardio, sources }: Slots) {
  return (
    <>
      {kpis}
      {heatmap}
      {(soreness || cardio) && (
        <div className="overview-pair">
          {soreness}
          {cardio}
        </div>
      )}
      {sources}
    </>
  );
}

type Props = Omit<Slots, 'kpis' | 'sources'> & {
  kpis: KpiSection[];
  sources: SourceStatus[];
  weights?: WeightReading[];
  units: Units;
  onSync?: (id: SourceStatus['id']) => void;
  now?: Date;
};

/** The Overview from its figures, every one already read. */
export function Overview({ kpis, units, heatmap, soreness, cardio, ...dashboard }: Props) {
  return (
    <OverviewLayout
      kpis={<KpiBar sections={kpis} units={units} />}
      heatmap={heatmap}
      soreness={soreness}
      cardio={cardio}
      sources={<Dashboard units={units} {...dashboard} />}
    />
  );
}
