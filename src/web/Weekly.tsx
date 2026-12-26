import type { Weekly, WeeklyWeek } from '../server/analytics/weekly';
import type { Units } from '../server/settings';
import { formatDay, formatMinutes, formatWeight } from './units';

type ColumnId = Weekly['columns'][number]['id'];

/** A weight change with its sign, in the person's unit; no sign when it rounds to zero. */
function formatChange(kg: number, units: Units): string {
  const { value, unit } = formatWeight(Math.abs(kg), units);
  const sign = Number(value) === 0 ? '' : kg > 0 ? '+' : '−';
  return `${sign}${value} ${unit}`;
}

/** One cell's text; a missing value is a dash. */
function cell(id: ColumnId, value: number | null | undefined, units: Units): string {
  if (value === null || value === undefined) return '—';
  if (id === 'trainingS') return formatMinutes(value);
  if (id === 'weightChange') return formatChange(value, units);
  return String(value);
}

/** A week by its Sunday ("Jun 7"), month and day kept together; the newest is "This week". */
const weekLabel = (w: WeeklyWeek, newest: boolean) => (newest ? 'This week' : formatDay(w.start).replace(' ', '\u00a0'));

/** The Weekly page: one row per week, newest first, with the columns the connected sources provide. */
export function WeeklyCard({ weekly, units }: { weekly: Weekly | null; units: Units }) {
  return (
    <section className="card weekly-card" aria-label="Weekly">
      <h2 className="label">Last 12 weeks</h2>
      {weekly === null ? (
        <p className="note">No weekly data yet from the connected sources.</p>
      ) : (
        <table className="weekly-table">
          <thead>
            <tr>
              <th scope="col">Week of</th>
              {weekly.columns.map((c) => (
                <th key={c.id} scope="col">
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {weekly.weeks.map((w, i) => (
              <tr key={w.start}>
                <th scope="row">{weekLabel(w, i === 0)}</th>
                {weekly.columns.map((c) => (
                  <td key={c.id}>{cell(c.id, w.values[c.id], units)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
