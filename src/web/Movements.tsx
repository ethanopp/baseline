import { useState } from 'react';
import type { EffortByMovement, MovementEffort } from '../server/analytics/effort-by-movement';
import { EFFORT_VISIBLE_ROWS, EFFORT_WINDOW_DAYS, type EffortZone } from '../server/analytics/effort-zones';
import {
  type MovementProgress,
  type MovementRow,
  type ValueBasis,
} from '../server/analytics/movements';
import { RANGES, type RangeId } from '../server/analytics/ranges';
import type { Units } from '../server/settings';
import { niceStep, smoothPath } from './chart';
import { formatDay, formatWeight, toUnits } from './units';

/** The muscle filter's choice for movements with no muscle group; '' is every muscle. */
export const NO_MUSCLE = '(none)';

export type MovementSort = 'recent' | 'name';
export type MovementFilter = { search: string; muscle: string; sort: MovementSort };
const ALL: MovementFilter = { search: '', muscle: '', sort: 'recent' };

const TAG: Record<ValueBasis, string> = { 'tonal-1rm': 'Est. 1RM', heaviest: 'Heaviest' };
const BASIS: Record<ValueBasis, string> = {
  'tonal-1rm': "Tonal's estimated one-rep max",
  heaviest: 'Heaviest weight lifted — Tonal gives no estimated one-rep max for this movement',
};

/** A movement's name, else its id: Tonal's movement records are not always there (field note). */
export const movementName = (m: { id: string; name: string | null }) => m.name ?? `Movement ${m.id}`;

const weight = (kg: number, units: Units) => {
  const w = formatWeight(kg, units);
  return `${w.value} ${w.unit}`;
};

/** The rows a filter shows: name search (any case), a muscle among the movement's groups, and the order. */
export function visibleMovements(list: readonly MovementRow[], { search, muscle, sort }: MovementFilter): MovementRow[] {
  const q = search.trim().toLowerCase();
  const rows = list.filter(
    (m) =>
      movementName(m).toLowerCase().includes(q) &&
      (muscle === '' || (muscle === NO_MUSCLE ? m.muscleGroups.length === 0 : m.muscleGroups.includes(muscle))),
  );
  const byName = (a: MovementRow, b: MovementRow) => movementName(a).localeCompare(movementName(b));
  return rows.sort(sort === 'name' ? byName : (a, b) => b.lastDay.localeCompare(a.lastDay) || byName(a, b));
}

/** The searchable list. Stateless: the page holds the filter. */
export function MovementList({
  movements,
  filter,
  onFilter,
  selected,
  onSelect,
  units,
}: {
  movements: readonly MovementRow[];
  filter: MovementFilter;
  onFilter: (f: MovementFilter) => void;
  selected: string | null;
  onSelect: (id: string) => void;
  units: Units;
}) {
  const groups = [...new Set(movements.flatMap((m) => m.muscleGroups))].sort();
  const rows = visibleMovements(movements, filter);
  return (
    <section className="card movement-list" aria-label="Movements">
      <h2 className="label">Movements</h2>
      <div className="movement-filters">
        <label>
          <span>Search</span>
          <input
            type="search"
            value={filter.search}
            onChange={(e) => onFilter({ ...filter, search: e.target.value })}
          />
        </label>
        <label>
          <span>Muscle</span>
          <select value={filter.muscle} onChange={(e) => onFilter({ ...filter, muscle: e.target.value })}>
            <option value="">All muscles</option>
            {groups.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
            {movements.some((m) => m.muscleGroups.length === 0) && <option value={NO_MUSCLE}>No muscle group</option>}
          </select>
        </label>
        <label>
          <span>Sort</span>
          <select value={filter.sort} onChange={(e) => onFilter({ ...filter, sort: e.target.value as MovementSort })}>
            <option value="recent">Recently trained</option>
            <option value="name">Name</option>
          </select>
        </label>
      </div>
      {rows.length === 0 ? (
        <p className="note">No movements match</p>
      ) : (
        <ul className="movement-rows">
          {rows.map((m) => (
            <li key={m.id}>
              <button
                type="button"
                className="movement-row"
                aria-pressed={m.id === selected}
                onClick={() => onSelect(m.id)}
              >
                <span className="movement-main">
                  <span className="movement-name">{movementName(m)}</span>
                  {(m.muscleGroups.length > 0 || m.equipment) && (
                    <span className="note">{[m.muscleGroups.join(', '), m.equipment].filter(Boolean).join(' · ')}</span>
                  )}
                </span>
                <span className="movement-best">
                  <span className="movement-value">{weight(m.bestKg, units)}</span>
                  <span className="note">{`${TAG[m.basis]} · ${formatDay(m.bestDay)}`}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// The chart's drawing box; the SVG scales to the card's width.
const W = 320;
const H = 150;
const PAD = { left: 8, right: 40, top: 10, bottom: 10 };
const tick = (n: number) => String(Number(n.toFixed(2)));

/** One point per workout, evenly spaced, in the person's unit; one point is just a dot. */
function ProgressChart({ progress, units }: { progress: MovementProgress; units: Units }) {
  const values = progress.points.map((p) => toUnits(p.valueKg, units));
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const step = niceStep((hi - lo || Math.max(hi, 1) / 5) / 3);
  const yMin = Math.floor(lo / step) * step;
  const yMax = Math.max(Math.ceil(hi / step) * step, yMin + step);
  const ticks = Array.from({ length: Math.round((yMax - yMin) / step) + 1 }, (_, i) => yMin + i * step);
  const plotW = W - PAD.left - PAD.right;
  const x = (i: number) => PAD.left + (values.length === 1 ? plotW / 2 : (plotW * i) / (values.length - 1));
  const y = (v: number) => PAD.top + (H - PAD.top - PAD.bottom) * (1 - (v - yMin) / (yMax - yMin));
  const pts = values.map((v, i): [number, number] => [x(i), y(v)]);
  const line = smoothPath(pts);
  const first = progress.points[0];
  const last = progress.points.at(-1);
  return (
    <>
      <svg
        className="movement-chart"
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        role="img"
        aria-label={`${movementName(progress)} per workout`}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line className="grid" x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} />
            <text className="axis" x={W - PAD.right + 6} y={y(t)} dominantBaseline="middle">
              {tick(t)}
            </text>
          </g>
        ))}
        {line && (
          <>
            <path className="area" d={`${line} L${x(values.length - 1)},${H - PAD.bottom} L${x(0)},${H - PAD.bottom} Z`} />
            <path className="line" d={line} />
          </>
        )}
        {pts.map(([cx, cy], i) => (
          <circle key={progress.points[i]?.startedAt} className="dot" cx={cx} cy={cy} r={3} />
        ))}
      </svg>
      {first && last && (
        <p className="movement-axis note">
          <span>{formatDay(first.day)}</span>
          {last !== first && <span>{formatDay(last.day)}</span>}
        </p>
      )}
    </>
  );
}

const changeText = (kg: number, units: Units) => {
  const w = formatWeight(kg, units);
  return `${kg > 0 ? '+' : ''}${w.value} ${w.unit}`;
};

/** The chosen movement: what its value is, the range control, the summary and the chart. */
export function MovementProgressCard({
  progress,
  range,
  onRange,
  units,
}: {
  progress: MovementProgress;
  range: RangeId;
  onRange: (r: RangeId) => void;
  units: Units;
}) {
  const { lowKg, highKg, changeKg } = progress;
  return (
    <section className="card movement-progress" aria-label="Progression">
      <h2 className="label">{movementName(progress)}</h2>
      <p className="movement-basis">{BASIS[progress.basis]}</p>
      <div className="segmented" role="group" aria-label="Range">
        {RANGES.map((r) => (
          <button key={r.id} type="button" aria-pressed={r.id === range} onClick={() => onRange(r.id)}>
            {r.label}
          </button>
        ))}
      </div>
      <dl className="movement-stats">
        <div>
          <dt>Sessions</dt>
          <dd>{progress.sessions}</dd>
        </div>
        <div>
          <dt>Range</dt>
          <dd>{lowKg === null || highKg === null ? '—' : `${formatWeight(lowKg, units).value} – ${weight(highKg, units)}`}</dd>
        </div>
        <div>
          <dt>Change</dt>
          <dd className={changeKg === null || changeKg === 0 ? undefined : changeKg > 0 ? 'change up' : 'change down'}>
            {changeKg === null ? '—' : changeText(changeKg, units)}
          </dd>
        </div>
      </dl>
      {progress.points.length === 0 ? (
        <p className="note">No sessions in this range</p>
      ) : (
        <ProgressChart progress={progress} units={units} />
      )}
    </section>
  );
}

const ZONES: { zone: EffortZone; label: string }[] = [
  { zone: 'easy', label: 'Easy' },
  { zone: 'optimal', label: 'Optimal' },
  { zone: 'max', label: 'Max' },
];

/** Each zone's share of a movement's counted sets, as a rounded percent. */
const shares = (m: MovementEffort) => ZONES.map(({ zone, label }) => ({ zone, label, pct: Math.round((m[zone] / m.sets) * 100) }));

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** One movement: name, tag and counts, its segmented bar, and the percentages under it. */
function EffortRow({ m }: { m: MovementEffort }) {
  const parts = shares(m);
  const text = parts.map((p) => `${p.label} ${p.pct}%`).join(' · ');
  return (
    <li className="effort-row">
      <div className="effort-head">
        <span className="movement-name">
          {movementName(m)}
          {m.roomToPush && <span className="effort-tag">Room to push</span>}
        </span>
        <span className="note">{`${plural(m.sessions, 'session')} · ${plural(m.sets, 'set')}`}</span>
      </div>
      <div className="effort-bar" role="img" aria-label={`${movementName(m)}: ${text}`}>
        {ZONES.filter(({ zone }) => m[zone] > 0).map(({ zone }) => (
          <span key={zone} className={`effort-${zone}`} style={{ width: `${(m[zone] / m.sets) * 100}%` }} />
        ))}
      </div>
      <p className="note">{text}</p>
    </li>
  );
}

/** The rows a search shows (name, any case), cut to the first few until "Show all"; `matching` counts them all. */
export function visibleEffort(list: readonly MovementEffort[], search: string, showAll: boolean) {
  const q = search.trim().toLowerCase();
  const matching = list.filter((m) => movementName(m).toLowerCase().includes(q));
  return { rows: showAll ? matching : matching.slice(0, EFFORT_VISIBLE_ROWS), matching: matching.length };
}

/**
 * Effort by movement: each movement's sets in the last days split by Tonal's estimate of reps in
 * reserve. Zones and the room-to-push tag come from the server; this only lays them out.
 */
export function EffortByMovementCard({ effort }: { effort: EffortByMovement }) {
  const [search, setSearch] = useState('');
  const [showAll, setShowAll] = useState(false);
  const { rows, matching } = visibleEffort(effort.movements, search, showAll);
  return (
    <section className="card effort-card" aria-label="Effort by movement">
      <h2 className="label">Effort by movement</h2>
      <p className="note">
        {`Tonal's estimate of reps left in each set (reps in reserve), last ${EFFORT_WINDOW_DAYS} days. Warm-up sets and sets without an estimate are left out.`}
      </p>
      <div className="movement-filters">
        <label>
          <span>Search</span>
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>
      </div>
      {matching === 0 ? (
        <p className="note">No movements match</p>
      ) : (
        <ul className="movement-rows">
          {rows.map((m) => (
            <EffortRow key={m.id} m={m} />
          ))}
        </ul>
      )}
      {rows.length < matching && (
        <button type="button" className="text-button" onClick={() => setShowAll(true)}>
          {`Show all (${matching})`}
        </button>
      )}
    </section>
  );
}

/**
 * Movements: every movement Tonal has sets for, searchable, with its best value, the chosen
 * movement's progression, and effort by movement when Tonal gave estimates. Every figure comes from the server as given.
 */
export function MovementsPage({
  movements,
  progress,
  effort,
  selected,
  range,
  onSelect,
  onRange,
  units,
}: {
  movements: readonly MovementRow[];
  progress: MovementProgress | null;
  /** Null when Tonal's sets in the window carry no estimate: the section is absent. */
  effort: EffortByMovement | null;
  selected: string | null;
  range: RangeId;
  onSelect: (id: string) => void;
  onRange: (r: RangeId) => void;
  units: Units;
}) {
  const [filter, setFilter] = useState<MovementFilter>(ALL);
  if (movements.length === 0) {
    return (
      <section className="card" aria-label="Movements">
        <h2 className="label">Movements</h2>
        <p className="note">No movements yet: they appear after Tonal syncs a workout</p>
      </section>
    );
  }
  return (
    <div className="movements">
      <MovementList
        movements={movements}
        filter={filter}
        onFilter={setFilter}
        selected={selected}
        onSelect={onSelect}
        units={units}
      />
      {progress?.id === selected && <MovementProgressCard progress={progress} range={range} onRange={onRange} units={units} />}
      {effort && <EffortByMovementCard effort={effort} />}
    </div>
  );
}
