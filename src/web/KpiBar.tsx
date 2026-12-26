import type { KpiAgainst, KpiSection, KpiTile, KpiUnit } from '../server/analytics/overview';
import type { Units } from '../server/settings';
import { formatHours, formatWeightCompact } from './units';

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
    case 'score':
    case 'count':
      return { value: String(Math.round(v)), unit: '' };
  }
}

/** A change's class: green up, orange down, flat for none. */
export function changeTone(change: number | null): string {
  if (change === null || change === 0) return 'change flat';
  return change > 0 ? 'change up' : 'change down';
}

/** A tile's change class; a neutral measure (body weight) is neither up nor down. */
export function changeClass(tile: KpiTile): string {
  return tile.neutral ? 'change neutral' : changeTone(tile.change);
}

const AGAINST: Record<KpiAgainst, string> = { average: 'vs 30-day avg', previous: 'vs prior 30d' };

/** A whole-percent change for display: an arrow, the size of the change and what it is against. */
export function formatChange(change: number | null, suffix: string): string {
  if (change === null) return '—';
  const arrow = change > 0 ? '▲ ' : change < 0 ? '▼ ' : '';
  return `${arrow}${Math.abs(change)}% ${suffix}`;
}

const changeText = ({ change, against }: KpiTile): string => formatChange(change, AGAINST[against]);

/** A workout tile's per-source split as one line, `Tonal 4 · Peloton 9`; empty when there is none. */
export function partsText(tile: KpiTile, units: Units): string {
  return tile.parts
    .map((p) => {
      const { value, unit } = formatValue(p.value, tile.unit, units);
      return `${p.source.label} ${value}${unit ? ` ${unit}` : ''}`;
    })
    .join(' · ');
}

/**
 * The sections the server built, in its order, one tile per measure. Nothing at all when no
 * connected source reports one; a divider separates sections only when two render.
 */
export function KpiBar({ sections, units }: { sections: KpiSection[]; units: Units }) {
  if (sections.length === 0) return null;
  return (
    <section className="card kpis" aria-label="Key figures">
      {sections.map((s) => (
        <div key={s.id} className="kpi-section">
          <h2 className="label">{s.label}</h2>
          <ul>
            {s.tiles.map((t) => {
              const { value, unit } = formatKpi(t, units);
              return (
                <li key={t.id} className="kpi">
                  <h3 className="label">{t.label}</h3>
                  <p className="kpi-value">
                    {value}
                    {unit && <span className="unit"> {unit}</span>}
                  </p>
                  {t.source && <p className="tag">{`from ${t.source.label}`}</p>}
                  {t.parts.length > 0 && <p className="tag kpi-parts">{partsText(t, units)}</p>}
                  <p className={changeClass(t)}>{changeText(t)}</p>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </section>
  );
}
