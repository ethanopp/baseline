import { type ReactNode, type Ref, useLayoutEffect, useRef, useState } from 'react';
import type { EffortByMovement, MovementEffort } from '../server/analytics/effort-by-movement';
import { EFFORT_WINDOW_DAYS, type EffortZone } from '../server/analytics/effort-zones';
import {
  type MovementProgress,
  type MovementRow,
  type ValueBasis,
} from '../server/analytics/movements';
import { RANGES, type RangeId } from '../server/analytics/ranges';
import type { Units } from '../server/settings';
import { ChartGuide, ChartTip, useChartTip } from './ChartTip';
import { niceStep, smoothPath, useChartSize } from './chart';
import { useSideBySide } from './layout';
import { Loaded, type Read } from './Loaded';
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

/**
 * One row of the Movements card: a movement, its best value (`row`, null when it has no weight and
 * no one-rep max, so no best and no chart) and its effort over the last days (`effort`, null when
 * Tonal gave no estimate for it). Every movement in either answer has exactly one line.
 */
export type MovementLine = { id: string; name: string; row: MovementRow | null; effort: MovementEffort | null };

/** The one place that decides which movement rows exist: the list's, then those only effort has. */
export function movementLines(list: readonly MovementRow[], effort: EffortByMovement | null): MovementLine[] {
  const efforts = new Map((effort?.movements ?? []).map((m) => [m.id, m]));
  const listed = new Set(list.map((m) => m.id));
  return [
    ...list.map((row) => ({ id: row.id, name: movementName(row), row, effort: efforts.get(row.id) ?? null })),
    ...[...efforts.values()]
      .filter((m) => !listed.has(m.id))
      .map((m) => ({ id: m.id, name: movementName(m), row: null, effort: m })),
  ];
}

const musclesOf = (l: MovementLine) => l.row?.muscleGroups ?? [];

/**
 * The rows a filter shows: name search (any case), a muscle among the movement's groups, and the
 * order. Recently trained puts the movements with no best value last, by name.
 */
export function visibleMovements(lines: readonly MovementLine[], { search, muscle, sort }: MovementFilter): MovementLine[] {
  const q = search.trim().toLowerCase();
  const rows = lines.filter(
    (l) =>
      l.name.toLowerCase().includes(q) &&
      (muscle === '' || (muscle === NO_MUSCLE ? musclesOf(l).length === 0 : musclesOf(l).includes(muscle))),
  );
  const byName = (a: MovementLine, b: MovementLine) => a.name.localeCompare(b.name);
  const byRecent = (a: MovementLine, b: MovementLine) =>
    (b.row?.lastDay ?? '').localeCompare(a.row?.lastDay ?? '') || byName(a, b);
  return rows.sort(sort === 'name' ? byName : byRecent);
}

const ZONES: { zone: EffortZone; label: string }[] = [
  { zone: 'easy', label: 'Easy' },
  { zone: 'optimal', label: 'Optimal' },
  { zone: 'max', label: 'Max' },
];

/** Each zone's share of a movement's counted sets, as a rounded percent. */
const shares = (m: MovementEffort) => ZONES.map(({ zone, label }) => ({ zone, label, pct: Math.round((m[zone] / m.sets) * 100) }));

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** A movement's effort under its name: the segmented bar, then its shares, counts and tag in words. */
function EffortFigures({ m }: { m: MovementEffort }) {
  return (
    <span className="movement-effort">
      {/* The words after it say what the bar shows. */}
      <span className="effort-bar" aria-hidden="true">
        {ZONES.filter(({ zone }) => m[zone] > 0).map(({ zone }) => (
          <span key={zone} className={`effort-${zone}`} style={{ width: `${(m[zone] / m.sets) * 100}%` }} />
        ))}
      </span>
      <span className="movement-effort-text note">
        <span>{shares(m).map((p) => `${p.label} ${p.pct}%`).join(' · ')}</span>
        <span>{`${plural(m.sessions, 'session')} · ${plural(m.sets, 'set')}`}</span>
        {m.roomToPush && <span className="effort-tag">Room to push</span>}
      </span>
    </span>
  );
}

/** A row's name and muscles on the left, its best value on the right. */
function MovementHead({ line, units }: { line: MovementLine; units: Units }) {
  const m = line.row;
  return (
    <>
      <span className="movement-main">
        <span className="movement-name">{line.name}</span>
        {m && (m.muscleGroups.length > 0 || m.equipment) && (
          <span className="note">{[m.muscleGroups.join(', '), m.equipment].filter(Boolean).join(' · ')}</span>
        )}
      </span>
      <span className="movement-best">
        <span className="movement-value">{m ? weight(m.bestKg, units) : '—'}</span>
        {m && <span className="note">{`${TAG[m.basis]} · ${formatDay(m.bestDay)}`}</span>}
      </span>
    </>
  );
}

/**
 * The searchable list, one row per movement: its best value and, when Tonal gave estimates, its
 * effort under it. A movement with a best opens its chart; one with only effort has no chart, so its
 * row is not a button. `under` shows inside the selected movement's row, after its button, so it
 * hides with the row when a filter does. Stateless: the row holds the filter.
 */
export function MovementList({
  movements,
  effort,
  filter,
  onFilter,
  selected,
  onSelect,
  units,
  under,
  selectedRow,
}: {
  movements: readonly MovementRow[];
  effort: EffortByMovement | null;
  filter: MovementFilter;
  onFilter: (f: MovementFilter) => void;
  selected: string | null;
  onSelect: (id: string) => void;
  units: Units;
  under?: ReactNode;
  selectedRow?: Ref<HTMLLIElement>;
}) {
  const lines = movementLines(movements, effort);
  const groups = [...new Set(movements.flatMap((m) => m.muscleGroups))].sort();
  const rows = visibleMovements(lines, filter);
  return (
    <section className="card movement-list" aria-label="Movements">
      <h2 className="label">Movements</h2>
      {effort && (
        <p className="note">
          {`Effort is Tonal's estimate of reps left in each set (reps in reserve), last ${EFFORT_WINDOW_DAYS} days. Warm-up sets and sets without an estimate are left out.`}
        </p>
      )}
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
            {lines.some((l) => musclesOf(l).length === 0) && <option value={NO_MUSCLE}>No muscle group</option>}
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
        // Keyed by the filter, so a changed list opens at its top; choosing a movement keeps its place.
        <ul key={`${filter.search}/${filter.muscle}/${filter.sort}`} className="movement-rows fill-scroll">
          {rows.map((l) => (
            <li key={l.id} ref={l.id === selected ? selectedRow : undefined}>
              {l.row ? (
                <button
                  type="button"
                  className="movement-row"
                  aria-pressed={l.id === selected}
                  onClick={() => onSelect(l.id)}
                >
                  <MovementHead line={l} units={units} />
                  {l.effort && <EffortFigures m={l.effort} />}
                </button>
              ) : (
                <div className="movement-row">
                  <MovementHead line={l} units={units} />
                  {l.effort && <EffortFigures m={l.effort} />}
                </div>
              )}
              {l.id === selected && under}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// The size the chart is drawn at before its box is measured (server rendering, tests).
const FALLBACK = { width: 320, height: 160 };
const PAD = { left: 8, right: 40, top: 10, bottom: 10 };
const tick = (n: number) => String(Number(n.toFixed(2)));

/** One point per workout, evenly spaced, in the person's unit; one point is just a dot. */
function ProgressChart({ progress, units }: { progress: MovementProgress; units: Units }) {
  const [{ width: W, height: H }, ref] = useChartSize<HTMLDivElement>(FALLBACK);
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
  const { active, svgProps } = useChartTip(
    progress.points.map((p, i) => ({ x: x(i), y: y(values[i] ?? 0), title: formatDay(p.day), lines: [weight(p.valueKg, units)] })),
  );
  return (
    <>
      <div ref={ref} className="chart-box fill">
      <svg
        className="movement-chart"
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        role="img"
        aria-label={`${movementName(progress)} per workout`}
        {...svgProps}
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
        <ChartGuide point={active} height={H} />
      </svg>
      <ChartTip point={active} width={W} />
      </div>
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
      <div className="strength-head">
        <h2 className="label">{movementName(progress)}</h2>
        <div className="segmented" role="group" aria-label="Range">
          {RANGES.map((r) => (
            <button key={r.id} type="button" aria-pressed={r.id === range} onClick={() => onRange(r.id)}>
              {r.label}
            </button>
          ))}
        </div>
      </div>
      <p className="movement-basis">{BASIS[progress.basis]}</p>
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

/**
 * The Strength page's movements row: every movement Tonal has sets for, searchable, with its best value and its effort
 * when Tonal gave estimates, and the chosen movement's progression: beside the list, or directly
 * under its row where cards stack. The progression loads and fails in that place, leaving the list.
 * Every figure comes from the server as given.
 */
export function MovementsRow({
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
  progress: Read<MovementProgress>;
  /** Null when Tonal's sets in the window carry no estimate: the rows show no effort. */
  effort: EffortByMovement | null;
  selected: string | null;
  range: RangeId;
  onSelect: (id: string) => void;
  onRange: (r: RangeId) => void;
  units: Units;
}) {
  const [filter, setFilter] = useState<MovementFilter>(ALL);
  const sideBySide = useSideBySide();
  const selectedRow = useRef<HTMLLIElement>(null);
  // Set by a person's choice, a new object each time, until the page has scrolled for it.
  const [tap, setTap] = useState<object | null>(null);

  // While another movement's answer loads, the read still holds the previous one's.
  const data = progress.data?.id === selected ? progress.data : undefined;
  const settled = data !== undefined || progress.error !== null;

  // Only a choice scrolls, never a load, a range or a refresh: at once, as a card closing above moves
  // the row, and again when the card has its full height.
  useLayoutEffect(() => {
    if (!tap) return;
    if (!sideBySide) selectedRow.current?.scrollIntoView({ block: 'nearest' });
    if (settled) setTap(null);
  }, [tap, settled, sideBySide]);

  const row = movements.find((m) => m.id === selected);
  // Keyed by movement, so a failed read never shows the previous movement's card as its own.
  const chosen = row && (
    <div key={row.id} className="movement-chosen">
      <Loaded label={movementName(row)} results={[{ data, error: progress.error, refetch: progress.refetch }]}>
        {(p) => <MovementProgressCard progress={p} range={range} onRange={onRange} units={units} />}
      </Loaded>
    </div>
  );
  return (
    <div className="movements fill-height">
      <MovementList
        movements={movements}
        effort={effort}
        filter={filter}
        onFilter={setFilter}
        selected={selected}
        onSelect={(id) => {
          setTap({});
          onSelect(id);
        }}
        units={units}
        under={sideBySide ? null : chosen}
        selectedRow={selectedRow}
      />
      {sideBySide && chosen}
    </div>
  );
}
