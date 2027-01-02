import { type ReactNode, type Ref, useLayoutEffect, useRef, useState } from 'react';
import type { EffortByMovement, MovementEffort } from '../server/analytics/effort-by-movement';
import { EFFORT_WINDOW_DAYS, type EffortTag, type EffortZone } from '../server/analytics/effort-zones';
import type { MovementProgress, MovementRow, ValueBasis } from '../server/analytics/movements';
import { RANGES, type RangeId } from '../server/analytics/ranges';
import { BODY_REGIONS, type Region } from '../server/muscles';
import type { Units } from '../server/settings';
import { ChartGuide, ChartTip, useChartTip } from './ChartTip';
import { niceStep, smoothPath, useChartSize } from './chart';
import { changeSuffix } from './DateFilter';
import { DATE_AXIS_HEIGHT, DateAxis } from './DateAxis';
import { changeTone, formatChange } from './KpiBar';
import { useSideBySide } from './layout';
import { Loaded, type Read } from './Loaded';
import { formatDay, formatWeight, toUnits } from './units';

/** The muscle filter's choice for movements with no muscle group; '' is every muscle. */
export const NO_MUSCLE = '(none)';

/** `effort` is one tag, '' every movement (those with no effort too). */
export type MovementFilter = { search: string; muscle: string; effort: EffortTag | '' };
const ALL: MovementFilter = { search: '', muscle: '', effort: '' };

const TAG: Record<ValueBasis, string> = { 'tonal-1rm': 'Est. 1RM', heaviest: 'Heaviest' };
/** The chosen movement's card title after its name. */
const TITLE: Record<ValueBasis, string> = { 'tonal-1rm': 'One Rep Max', heaviest: 'Heaviest' };
/** Each effort tag's words, in the filter's order; the row's pill and the filter both read them. */
const EFFORT_TAG: Record<EffortTag, string> = {
  'room-to-push': 'Room to push',
  'on-target': 'On target',
  'at-the-limit': 'At the limit',
};

/** A movement's name, else its id: Tonal's movement records are not always there (field note). */
export const movementName = (m: { id: string; name: string | null }) => m.name ?? `Movement ${m.id}`;

const weight = (kg: number, units: Units) => {
  const w = formatWeight(kg, units);
  return `${w.value} ${w.unit}`;
};

/**
 * One row of the Movements card: a movement, its current value (`row`, null when it has no weight and
 * no one-rep max, so no value and no chart) and its effort over the last days (`effort`, null when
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
 * The rows a filter shows: name search (any case), a muscle among the movement's groups and an
 * effort tag, most recently trained first, then by name; movements with no value come last.
 */
export function visibleMovements(lines: readonly MovementLine[], { search, muscle, effort }: MovementFilter): MovementLine[] {
  const q = search.trim().toLowerCase();
  return lines
    .filter(
      (l) =>
        l.name.toLowerCase().includes(q) &&
        (muscle === '' || (muscle === NO_MUSCLE ? musclesOf(l).length === 0 : musclesOf(l).includes(muscle))) &&
        (effort === '' || l.effort?.tag === effort),
    )
    .sort((a, b) => (b.row?.lastDay ?? '').localeCompare(a.row?.lastDay ?? '') || a.name.localeCompare(b.name));
}

const ZONES: { zone: EffortZone; label: string }[] = [
  { zone: 'easy', label: 'Easy' },
  { zone: 'optimal', label: 'Optimal' },
  { zone: 'max', label: 'Max' },
];

/** Each zone's share of a movement's counted sets, as a rounded percent. */
const shares = (m: MovementEffort) => ZONES.map(({ zone, label }) => ({ zone, label, pct: Math.round((m[zone] / m.sets) * 100) }));

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/**
 * A movement's sets by zone in the effort window: one segment per zone that has sets, as wide as its
 * share and at least as wide as its name and percent, which it holds; then its counts.
 */
function EffortBar({ m }: { m: MovementEffort }) {
  const parts = shares(m).filter(({ zone }) => m[zone] > 0);
  return (
    <div className="movement-effort">
      <div className="effort-bar" role="img" aria-label={`Effort: ${parts.map((p) => `${p.label} ${p.pct}%`).join(', ')}`}>
        {parts.map(({ zone, label, pct }) => (
          <span key={zone} className={`effort-${zone}`} style={{ flex: `${m[zone]} 1 0` }}>
            {`${label} ${pct}%`}
          </span>
        ))}
      </div>
      <p className="note">{`${plural(m.sessions, 'session')} · ${plural(m.sets, 'set')} · last ${EFFORT_WINDOW_DAYS} days`}</p>
    </div>
  );
}

/**
 * A row's name, muscles and effort tag on the left; its current value and that value's change over
 * the page's range on the right.
 */
function MovementHead({ line, range, units }: { line: MovementLine; range: RangeId; units: Units }) {
  const m = line.row;
  const c = m?.change[range];
  const label = RANGES.find((r) => r.id === range)?.label ?? range;
  return (
    <>
      <span className="movement-main">
        <span className="movement-name">{line.name}</span>
        {m && (m.muscleGroups.length > 0 || m.equipment) && (
          <span className="note">{[m.muscleGroups.join(', '), m.equipment].filter(Boolean).join(' · ')}</span>
        )}
        {line.effort && <span className="effort-tag">{EFFORT_TAG[line.effort.tag]}</span>}
      </span>
      <span className="movement-best">
        <span className="movement-value">{m ? weight(m.currentKg, units) : '—'}</span>
        {m && <span className="note">{TAG[m.basis]}</span>}
        {c && <span className={changeTone(c.change)}>{formatChange(c.change, changeSuffix({ label }, c.against))}</span>}
      </span>
    </>
  );
}

/**
 * The searchable list, one row per movement: its current value with its change and, when Tonal gave
 * estimates, its effort tag. A movement with a value opens its chart; one with only effort has no
 * chart, so its row is not a button. `under` shows inside the selected movement's row, after its
 * button, so it hides with the row when a filter does. A region with no movement shows only a note
 * saying so. Stateless: the row holds the filter.
 */
export function MovementList({
  lines,
  region,
  effort,
  range,
  filter,
  onFilter,
  selected,
  onSelect,
  units,
  under,
  selectedRow,
}: {
  /** From `movementLines`. */
  lines: readonly MovementLine[];
  /** The page's region, for the note when it has no movement; null is every region. */
  region: Region | null;
  effort: EffortByMovement | null;
  range: RangeId;
  filter: MovementFilter;
  onFilter: (f: MovementFilter) => void;
  selected: string | null;
  onSelect: (id: string) => void;
  units: Units;
  under?: ReactNode;
  selectedRow?: Ref<HTMLLIElement>;
}) {
  const groups = [...new Set(lines.flatMap(musclesOf))].sort();
  const rows = visibleMovements(lines, filter);
  const regionWord = BODY_REGIONS.find((r) => r.id === region)?.label.toLowerCase();
  if (lines.length === 0)
    return (
      <section className="card movement-list" aria-label="Movements">
        <h2 className="label">Movements</h2>
        <p className="note">{regionWord ? `No ${regionWord} movements yet` : 'No movements yet'}</p>
      </section>
    );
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
        {effort && (
          <label>
            <span>Effort</span>
            <select value={filter.effort} onChange={(e) => onFilter({ ...filter, effort: e.target.value as EffortTag | '' })}>
              <option value="">All</option>
              {Object.entries(EFFORT_TAG).map(([tag, words]) => (
                <option key={tag} value={tag}>
                  {words}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {rows.length === 0 ? (
        <p className="note">No movements match</p>
      ) : (
        // Keyed by the filter, so a changed list opens at its top; choosing a movement keeps its place.
        <ul key={`${filter.search}/${filter.muscle}/${filter.effort}`} className="movement-rows fill-scroll">
          {rows.map((l) => (
            <li key={l.id} ref={l.id === selected ? selectedRow : undefined}>
              {l.row ? (
                <button
                  type="button"
                  className="movement-row"
                  aria-pressed={l.id === selected}
                  onClick={() => onSelect(l.id)}
                >
                  <MovementHead line={l} range={range} units={units} />
                </button>
              ) : (
                <div className="movement-row">
                  <MovementHead line={l} range={range} units={units} />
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
const PAD = { left: 8, right: 40, top: 10, bottom: DATE_AXIS_HEIGHT };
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
  const { active, svgProps } = useChartTip(
    progress.points.map((p, i) => ({ x: x(i), y: y(values[i] ?? 0), title: formatDay(p.day), lines: [weight(p.valueKg, units)] })),
  );
  return (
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
        <DateAxis points={progress.points.map((p, i) => ({ x: x(i), day: p.day }))} height={H} />
        <ChartGuide point={active} height={H - PAD.bottom} />
      </svg>
      <ChartTip point={active} width={W} />
    </div>
  );
}

/** The weight with the list row's percent beside it, unsigned as the weight's sign gives the direction. */
const changeText = (kg: number, pct: number | null, units: Units) => {
  const w = formatWeight(kg, units);
  return `${kg > 0 ? '+' : ''}${w.value} ${w.unit}${pct === null ? '' : ` (${Math.abs(pct)}%)`}`;
};

/**
 * The chosen movement over the page's range: titled by what its value is, the summary with its effort
 * bar beside it (when Tonal gave estimates), and the chart.
 */
export function MovementProgressCard({
  progress,
  effort,
  units,
}: {
  progress: MovementProgress;
  effort: MovementEffort | null;
  units: Units;
}) {
  const { lowKg, highKg, changeKg, changePct } = progress;
  return (
    <section className="card movement-progress" aria-label="Progression">
      <h2 className="label">{`${movementName(progress)} ${TITLE[progress.basis]}`}</h2>
      <div className="movement-figures">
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
              {changeKg === null ? '—' : changeText(changeKg, changePct, units)}
            </dd>
          </div>
        </dl>
        {effort && <EffortBar m={effort} />}
      </div>
      {progress.points.length === 0 ? (
        <p className="note">No sessions in this range</p>
      ) : (
        <ProgressChart progress={progress} units={units} />
      )}
    </section>
  );
}

/**
 * The Strength page's movements row: every movement Tonal has sets for, searchable, with its current
 * value, its change over `range` and its effort tag when Tonal gave estimates, and the chosen
 * movement's progression with its effort: beside the list, or directly under its row where cards
 * stack. The progression loads and fails in that place, leaving the list. Every figure comes from
 * the server as given. A region with no movement shows only the list card, saying so.
 */
export function MovementsRow({
  movements,
  region,
  progress,
  effort,
  range,
  selected,
  onSelect,
  units,
}: {
  movements: readonly MovementRow[];
  region: Region | null;
  progress: Read<MovementProgress>;
  /** Null when Tonal's sets in the window carry no estimate: the rows show no effort. */
  effort: EffortByMovement | null;
  range: RangeId;
  selected: string | null;
  onSelect: (id: string) => void;
  units: Units;
}) {
  const lines = movementLines(movements, effort);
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

  const line = lines.find((l) => l.id === selected && l.row);
  // Keyed by movement, so a failed read never shows the previous movement's card as its own.
  const chosen = line && (
    <div key={line.id} className="movement-chosen">
      <Loaded label={line.name} results={[{ data, error: progress.error, refetch: progress.refetch }]}>
        {(p) => <MovementProgressCard progress={p} effort={line.effort} units={units} />}
      </Loaded>
    </div>
  );
  return (
    <div className="movements fill-height">
      <MovementList
        lines={lines}
        region={region}
        effort={effort}
        range={range}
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
