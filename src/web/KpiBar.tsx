import type { ChangeTone } from '../server/analytics/measures';
import type { ChangeUnit, KpiTile, KpiUnit } from '../server/analytics/overview';
import type { CardRange } from '../server/analytics/ranges';
import type { Units } from '../server/settings';
import { changeSuffix, previousSuffix } from './DateFilter';
import { formatDistanceParts, formatHours, formatWeightCompact } from './units';

/** A tile's value for display, with its unit; a missing value is a dash. */
export function formatKpi(tile: KpiTile, units: Units): { value: string; unit: string } {
  return tile.value === null ? { value: '—', unit: '' } : formatValue(tile.value, tile.unit, units);
}

/** A value in a tile's unit, for display. */
function formatValue(v: number, unit: KpiUnit, units: Units): { value: string; unit: string } {
  switch (unit) {
    case 'kg':
      return formatWeightCompact(v, units);
    case 'seconds':
      return formatHours(v);
    case 'percent':
      return { value: v.toFixed(1), unit: '%' };
    case 'metres':
      return formatDistanceParts(v, units);
    case 'kj':
      return { value: String(Math.round(v)), unit: 'kJ' };
    case 'bpm':
      return { value: String(Math.round(v)), unit: 'bpm' };
    case 'score':
    case 'count':
      return { value: String(Math.round(v)), unit: '' };
  }
}

/**
 * A change's class: green up, orange down, flat for none. A neutral measure (body weight) is
 * neither; an inverted one (body fat) swaps the colours.
 */
export function changeTone(change: number | null, tone: ChangeTone = 'normal'): string {
  if (tone === 'neutral') return 'change neutral';
  if (change === null || change === 0) return 'change flat';
  const direction = change > 0 ? 'change up' : 'change down';
  return tone === 'inverted' ? `${direction} inverted` : direction;
}

/**
 * A change for display: an arrow, the size of the change (whole percent, or percentage points with
 * one decimal) and what it is against.
 */
export function formatChange(change: number | null, suffix: string, changeUnit: ChangeUnit = 'percent'): string {
  if (change === null) return '—';
  const arrow = change > 0 ? '▲ ' : change < 0 ? '▼ ' : '';
  const size = changeUnit === 'points' ? `${Math.abs(change).toFixed(1)} pts` : `${Math.abs(change)}%`;
  return `${arrow}${size} ${suffix}`;
}

/** A tile's change over the range; null, and no line at all, for a total over all time, which nothing comes before. */
function changeText({ change, changeUnit, against }: KpiTile, range: CardRange): string | null {
  const suffix = against === 'previous' ? previousSuffix(range) : changeSuffix(range, against);
  return suffix === null ? null : formatChange(change, suffix, changeUnit);
}

/** A workout tile's per-source split as one line, `Tonal 4 · Peloton 9`; empty when there is none. */
export function partsText(tile: KpiTile, units: Units): string {
  return tile.parts
    .map((p) => {
      const { value, unit } = formatValue(p.value, tile.unit, units);
      return `${p.source.label} ${value}${unit ? ` ${unit}` : ''}`;
    })
    .join(' · ');
}

type Props = {
  tiles: KpiTile[];
  /** The range the tiles are for, which words their changes. */
  range: CardRange;
  units: Units;
};

/** A section's tiles, one per measure: how a KPI tile renders, wherever its section is placed. */
export function KpiTiles({ tiles, range, units }: Props) {
  return (
    <ul className="kpi-tiles">
      {tiles.map((t) => {
        const { value, unit } = formatKpi(t, units);
        const change = changeText(t, range);
        return (
          <li key={t.id} className="kpi">
            <h3 className="label">{t.label}</h3>
            <p className="kpi-value">
              {value}
              {unit && <span className="unit"> {unit}</span>}
            </p>
            {t.source && <p className="tag">{`from ${t.source.label}`}</p>}
            {t.parts.length > 0 && <p className="tag kpi-parts">{partsText(t, units)}</p>}
            {change !== null && <p className={changeTone(t.change, t.tone)}>{change}</p>}
          </li>
        );
      })}
    </ul>
  );
}

/** The KPI bar: the tiles given, across the whole card with no title. Nothing at all when there are none. */
export function KpiBar({ tiles, range, units }: Props) {
  if (tiles.length === 0) return null;
  return (
    <section className="card kpis" aria-label="Key figures">
      <KpiTiles tiles={tiles} range={range} units={units} />
    </section>
  );
}
