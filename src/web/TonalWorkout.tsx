import { useState } from 'react';
import { HIGH_EFFORT_PCT } from '../server/analytics/effort-zones';
import type { TonalColumn, TonalExercise, TonalSection, TonalSetRow } from '../server/analytics/tonal-workout';
import type { Units } from '../server/settings';
import { movementName } from './Movements';
import { formatDay, formatMinutes, formatWeight } from './units';

const weight = (kg: number, units: Units) => {
  const w = formatWeight(kg, units);
  return `${w.value} ${w.unit}`;
};
/** A figure to at most one decimal, without a trailing ".0". */
const plain = (n: number) => String(Number(n.toFixed(1)));

/** Each column's header; weights carry the person's unit. */
const header = (c: TonalColumn, units: Units): string =>
  ({
    warmUp: 'Warm-up',
    weight: `Weight (${units})`,
    reps: 'Reps',
    volume: `Volume (${units})`,
    oneRepMax: `1RM (${units})`,
    mode: 'Mode',
    effortPct: 'Effort',
    repsInReserve: 'RIR',
    rangeOfMotion: 'ROM',
    power: 'Power',
    work: 'Work',
    consistency: 'Consistency',
  })[c];

/**
 * One cell; empty when the set does not have that measure (never a zero). The units of power and
 * work, and the scale of consistency, are unconfirmed (docs/tonal-field-note.md): power is shown in
 * watts and the others as received, rounded. Range of motion is a fraction, shown as a percent.
 */
function Cell({ column, row, units }: { column: TonalColumn; row: TonalSetRow; units: Units }) {
  const kg = (v: number | null) => (v === null ? '' : formatWeight(v, units).value);
  switch (column) {
    case 'warmUp':
      return <td>{row.warmUp ? 'Yes' : ''}</td>;
    case 'weight':
      return <td>{kg(row.weightKg)}</td>;
    case 'reps':
      return <td>{row.reps === null ? '' : row.targetReps === null ? plain(row.reps) : `${plain(row.reps)}/${plain(row.targetReps)}`}</td>;
    case 'volume':
      return <td>{kg(row.volumeKg)}</td>;
    case 'oneRepMax':
      return <td>{kg(row.oneRepMaxKg)}</td>;
    case 'mode':
      return <td>{row.mode && <span className="tonal-mode">{row.mode}</span>}</td>;
    case 'effortPct':
      return (
        <td>
          {row.effortPct !== null && (
            <span className={row.effortPct >= HIGH_EFFORT_PCT ? 'tonal-effort high' : 'tonal-effort'}>{`${Math.round(row.effortPct)}%`}</span>
          )}
        </td>
      );
    case 'repsInReserve':
      return <td>{row.repsInReserve === null ? '' : plain(row.repsInReserve)}</td>;
    case 'rangeOfMotion':
      return <td>{row.rangeOfMotion === null ? '' : `${Math.round(row.rangeOfMotion * 100)}%`}</td>;
    case 'power':
      return <td>{row.power === null ? '' : `${Math.round(row.power)} W`}</td>;
    case 'work':
      return <td>{row.work === null ? '' : String(Math.round(row.work))}</td>;
    case 'consistency':
      return <td>{row.consistency === null ? '' : plain(row.consistency)}</td>;
  }
}

/** The totals row's cell for a column: reps, volume and work add up; the rest stay empty. */
function total(column: TonalColumn, e: TonalExercise, units: Units): string {
  const t = e.totals;
  if (column === 'reps' && t.reps !== null) return plain(t.reps);
  if (column === 'volume' && t.volumeKg !== null) return formatWeight(t.volumeKg, units).value;
  if (column === 'work' && t.work !== null) return String(Math.round(t.work));
  return '';
}

function Exercise({
  e,
  columns,
  units,
  open,
  onToggle,
}: {
  e: TonalExercise;
  columns: TonalColumn[];
  units: Units;
  open: boolean;
  onToggle: (open: boolean) => void;
}) {
  const facts = [
    `${e.sets} set${e.sets === 1 ? '' : 's'}`,
    e.bestWeightKg !== null && `best ${weight(e.bestWeightKg, units)}`,
    e.oneRepMaxKg !== null && `1RM ${weight(e.oneRepMaxKg, units)}`,
  ].filter(Boolean);
  return (
    <li>
      <details className="tonal-exercise" open={open} onToggle={(ev) => onToggle(ev.currentTarget.open)}>
        <summary>
          <span className="tonal-exercise-name">{movementName({ id: e.movementId, name: e.name })}</span>
          <span className="note">{facts.join(' · ')}</span>
        </summary>
        {/* The table scrolls inside its card, never the page, at 390 px. */}
        <div className="tonal-table-wrap">
          <table className="tonal-table">
            <thead>
              <tr>
                <th scope="col">Set</th>
                {columns.map((c) => (
                  <th key={c} scope="col">
                    {header(c, units)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {e.rows.map((r, i) => (
                // Sets have no id of their own; their order is fixed.
                <tr key={i}>
                  <th scope="row">{i + 1}</th>
                  {columns.map((c) => (
                    <Cell key={c} column={c} row={r} units={units} />
                  ))}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">Total</th>
                {columns.map((c) => (
                  <td key={c}>{total(c, e, units)}</td>
                ))}
              </tr>
            </tfoot>
          </table>
        </div>
      </details>
    </li>
  );
}

/**
 * A Tonal workout's part of the workout sheet (design.md, Workout detail): the "#n of N" pill, the
 * change since the last time with a link to that session's sheet, six tiles (each only when the
 * workout has it), then each exercise, which opens to its per-set table with only the columns
 * the workout's sets report, and a compact view that closes them all.
 */
export function TonalWorkout({
  section,
  units,
  onOpenWorkout,
}: {
  section: TonalSection;
  units: Units;
  onOpenWorkout: (id: string) => void;
}) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const { times, last, tiles } = section;
  const change = last?.volumeChangeKg ?? null;
  const tileList = [
    ['Duration', tiles.durationS === null ? null : formatMinutes(tiles.durationS)],
    ['Volume', tiles.volumeKg === null ? null : weight(tiles.volumeKg, units)],
    ['Work', tiles.work === null ? null : String(Math.round(tiles.work))],
    ['Sets', String(tiles.sets)],
    ['Reps', tiles.reps === null ? null : plain(tiles.reps)],
    ['Exercises', String(tiles.exercises)],
  ].filter((t): t is [string, string] => t[1] !== null);
  const compact = open.size === 0;
  return (
    <div className="tonal-workout">
      {times && <span className="chip tonal-times">{`#${times.n} of ${times.of}`}</span>}
      {last && (
        <p className="tonal-last">
          {change !== null && change !== 0 && (
            <span className={change > 0 ? 'tonal-change up' : 'tonal-change down'}>
              {`${change > 0 ? '▲ +' : '▼ −'}${weight(Math.abs(change), units)}`}
              {last.volumeChangePct !== null && ` (${change > 0 ? '+' : '−'}${plain(Math.abs(last.volumeChangePct))}%)`}
            </span>
          )}
          {change === 0 && <span className="tonal-change">Same volume</span>}
          <span>
            {'vs last time, '}
            {last.id ? (
              <button type="button" className="text-button" onClick={() => onOpenWorkout(last.id as string)}>
                {formatDay(last.day)}
              </button>
            ) : (
              formatDay(last.day)
            )}
          </span>
        </p>
      )}
      <ul className="tonal-tiles">
        {tileList.map(([label, value]) => (
          <li key={label} className="tonal-tile">
            <span className="label">{label}</span>
            <span className="reading">{value}</span>
          </li>
        ))}
      </ul>
      {section.exercises.length > 0 && (
        <>
          <button
            type="button"
            className="text-button tonal-compact"
            aria-pressed={compact}
            onClick={() => setOpen(compact ? new Set(section.exercises.map((e) => e.movementId)) : new Set())}
          >
            Compact view
          </button>
          <ul className="tonal-exercises">
            {section.exercises.map((e) => (
              <Exercise
                key={e.movementId}
                e={e}
                columns={section.columns}
                units={units}
                open={open.has(e.movementId)}
                onToggle={(isOpen) =>
                  setOpen((now) => {
                    if (isOpen === now.has(e.movementId)) return now;
                    const next = new Set(now);
                    if (isOpen) next.add(e.movementId);
                    else next.delete(e.movementId);
                    return next;
                  })
                }
              />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
