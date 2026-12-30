import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import type { Effort } from '../server/analytics/cardio-effort';
import type { MergeDetail, WorkoutDetail, WorkoutSection } from '../server/analytics/workouts';
import type { Units } from '../server/settings';
import { TYPE_LABELS } from '../server/workout-types';
import { ZoneTimes } from './CardioZones';
import { PelotonPerformance } from './PelotonPerformance';
import { TonalWorkout } from './TonalWorkout';
import { formatDay, formatDistance, formatMinutes } from './units';

type Measure = MergeDetail['used'][number]['measure'];

const MEASURE_LABEL: Record<Measure, string> = {
  heartRate: 'Heart rate',
  calories: 'Calories',
  duration: 'Duration',
  distance: 'Distance',
  output: 'Output',
};

/** One figure in the person's units. */
function formatFigure(measure: Measure, value: number, units: Units): string {
  switch (measure) {
    case 'heartRate':
      return `${Math.round(value)} bpm`;
    case 'calories':
      return `${Math.round(value)} kcal`;
    case 'duration':
      return formatMinutes(value);
    case 'distance':
      return formatDistance(value, units);
    case 'output':
      return `${Math.round(value)} kJ`;
  }
}

/** Baseline's effort score, whole, with "Est." when estimated from the workout's length. */
export function EffortFigure({ effort }: { effort: Effort }) {
  return (
    <>
      {Math.round(effort.value)}
      {effort.estimated && (
        <>
          {' '}
          <abbr className="est" title="Estimated from the workout's length">
            Est.
          </abbr>
        </>
      )}
    </>
  );
}

/** "Peloton and Oura", "Peloton, Oura and Tonal". */
const andList = (names: string[]) =>
  names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;

type SectionProps<K extends WorkoutSection['kind']> = {
  section: Extract<WorkoutSection, { kind: K }>;
  units: Units;
  onOpenWorkout: (id: string) => void;
};

/** Each source part's view, by its kind; a source with its own part adds one entry here. */
const SECTION_VIEWS: { [K in WorkoutSection['kind']]: (props: SectionProps<K>) => ReactNode } = {
  tonal: TonalWorkout,
  peloton: PelotonPerformance,
};

/** A section through its kind's view. */
function Section<K extends WorkoutSection['kind']>(props: SectionProps<K>) {
  const View = SECTION_VIEWS[props.section.kind] as (p: SectionProps<K>) => ReactNode;
  return <View {...props} />;
}

/**
 * Which sources recorded a workout, each measure's value with a grey "from X" tag and the other
 * sources' own figures beside it, and the person's split and merge as plain text buttons.
 */
function Merge({
  merge,
  units,
  busy,
  onSplit,
  onMerge,
}: {
  merge: MergeDetail;
  units: Units;
  busy: boolean;
  onSplit: () => void;
  onMerge: (withId: string) => void;
}) {
  const rows = merge.used.filter((u) => u.value !== null);
  return (
    <>
      <p className="note">{`Recorded by ${andList(merge.sources.map((s) => s.label))}`}</p>
      <ul className="sheet-figures">
        {rows.map((u) => {
          const others = merge.members.filter((m) => m.source !== u.source && m.figures[u.column] !== null);
          return (
            <li key={u.measure} className="sheet-figure">
              <span className="label">{MEASURE_LABEL[u.measure]}</span>
              <span className="sheet-used">
                <span className="reading">{formatFigure(u.measure, u.value as number, units)}</span>
                {u.sourceLabel && <span className="sheet-from">{`from ${u.sourceLabel}`}</span>}
              </span>
              {others.length > 0 && (
                <span className="sheet-others">
                  {others.map((m) => (
                    <span key={m.source}>
                      {`${m.sourceLabel}${m.imported ? ' (imported)' : ''}: ${formatFigure(u.measure, m.figures[u.column] as number, units)}`}
                    </span>
                  ))}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {merge.members.some((m) => m.imported) && (
        <p className="note">
          {`${andList(merge.members.filter((m) => m.imported).map((m) => m.sourceLabel))}: an imported copy, used only where no other source has a figure.`}
        </p>
      )}
      {merge.canSplit && (
        <button type="button" className="text-button" disabled={busy} onClick={onSplit}>
          Split into separate workouts
        </button>
      )}
      {merge.candidates.length > 0 && (
        <details className="sheet-merge">
          <summary className="text-button">Merge with…</summary>
          <ul className="sheet-candidates">
            {merge.candidates.map((c) => (
              <li key={c.id}>
                <button type="button" className="text-button" disabled={busy} onClick={() => onMerge(c.id)}>
                  {`${c.name} · ${formatDay(c.day)} · ${andList(c.sources.map((s) => s.label))}`}
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

/** One workout the sheet can page to: its merged id and name. */
export type SheetPage = { id: string; name: string };
/** Where the shown workout sits among the pages, and its neighbours (null at either end). */
export type Pager = { at: number; total: number; prev: SheetPage | null; next: SheetPage | null };

/** The shown workout's place among `pages`; null when it is not one of them or there is only one. */
export function pagerFor(pages: readonly SheetPage[], id: string): Pager | null {
  const at = pages.findIndex((p) => p.id === id);
  if (at === -1 || pages.length < 2) return null;
  return { at, total: pages.length, prev: pages[at - 1] ?? null, next: pages[at + 1] ?? null };
}

/** A swipe as a page step: a mostly sideways move of 50 px or more; to the left is the next page. */
export function swipeStep(dx: number, dy: number): -1 | 0 | 1 {
  if (Math.abs(dx) < 50 || Math.abs(dx) <= 1.5 * Math.abs(dy)) return 0;
  return dx < 0 ? 1 : -1;
}

/** What `lockPage` needs of the page's root element. */
type PageRoot = { clientWidth: number; style: { overflow: string; scrollbarGutter: string } };

/**
 * Stops the page scrolling and returns what lets it scroll again; the browser keeps its place
 * meanwhile. Where a scrollbar takes width (the window is wider than the root), its room stays
 * reserved, so nothing behind the sheet shifts.
 */
export function lockPage({ clientWidth, style }: PageRoot, windowWidth: number): () => void {
  const { overflow, scrollbarGutter } = style;
  // `clientWidth` is read above, before the scrollbar goes.
  if (windowWidth > clientWidth) style.scrollbarGutter = 'stable';
  style.overflow = 'hidden';
  return () => {
    style.overflow = overflow;
    style.scrollbarGutter = scrollbarGutter;
  };
}

/**
 * A workout's sheet (design.md: a modal sheet, full screen on a phone): its name, date and type,
 * the merge details when two or more sources record workouts, a cardio workout's heart rate zones,
 * then each source's own part. Only the server's answer is shown; the buttons wait while a request is under way. With a `pager` it
 * pages through several workouts: arrows named after the neighbours and "n of N", Left and Right,
 * and a sideways swipe. The page behind it does not scroll while it is open.
 */
export function WorkoutSheet({
  detail,
  units,
  busy,
  error,
  onSplit,
  onMerge,
  onOpenWorkout,
  onClose,
  pager = null,
  onPage,
  focusOn = null,
}: {
  detail: WorkoutDetail;
  units: Units;
  busy: boolean;
  /** Why the last split or merge was not saved; null when none failed. */
  error: string | null;
  onSplit: () => void;
  onMerge: (withId: string) => void;
  /** Open another workout's sheet in this one's place. */
  onOpenWorkout: (id: string) => void;
  onClose: () => void;
  /** Where this workout sits among the ones it pages through; null when it pages through none. */
  pager?: Pager | null;
  /** Show the neighbouring workout `id`, reached by the `from` arrow. */
  onPage?: (id: string, from: 'prev' | 'next') => void;
  /** The arrow this workout was reached by, which takes focus (the other one at an end); else the sheet itself. */
  focusOn?: 'prev' | 'next' | null;
}) {
  const sheet = useRef<HTMLElement>(null);
  const prev = useRef<HTMLButtonElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => lockPage(document.documentElement, window.innerWidth), []);
  useEffect(() => {
    const arrows = focusOn === 'prev' ? [prev, next] : focusOn === 'next' ? [next, prev] : [];
    // The dialog itself, not a control in it: a long sheet opens at its top, and Tab goes to its first control.
    (arrows.map((a) => a.current).find(Boolean) ?? sheet.current)?.focus({ preventScroll: true });
  }, []);
  const page = (step: -1 | 0 | 1) => {
    const to = step === -1 ? pager?.prev : step === 1 ? pager?.next : null;
    if (to) onPage?.(to.id, step === -1 ? 'prev' : 'next');
  };
  return (
    <div className="sheet-backdrop">
      <section
        ref={sheet}
        className="card sheet"
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={detail.name}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose();
          // A chart's own tip keeps the arrows (it prevents their default), and so does a text field.
          const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key] as -1 | 1 | undefined;
          if (!pager || !step || e.defaultPrevented || e.target instanceof HTMLInputElement) return;
          e.preventDefault();
          page(step);
        }}
        // A sideways finger swipe pages; a chart keeps its own touches.
        onPointerDown={(e) => {
          const onChart = e.target instanceof Element && e.target.closest('svg');
          touch.current = e.pointerType === 'touch' && !onChart ? { x: e.clientX, y: e.clientY } : null;
        }}
        onPointerUp={(e) => {
          const from = touch.current;
          touch.current = null;
          if (pager && from) page(swipeStep(e.clientX - from.x, e.clientY - from.y));
        }}
      >
        <h2 className="sheet-title">{detail.name}</h2>
        {pager && (
          <div className="sheet-pager">
            {pager.prev && (
              <button
                type="button"
                ref={prev}
                className="text-button"
                aria-label={`Previous: ${pager.prev.name}`}
                onClick={() => page(-1)}
              >
                <span aria-hidden="true">‹</span>
                <span className="sheet-page-name">{pager.prev.name}</span>
              </button>
            )}
            <span className="chip">{`${pager.at + 1} of ${pager.total}`}</span>
            {pager.next && (
              <button
                type="button"
                ref={next}
                className="text-button"
                aria-label={`Next: ${pager.next.name}`}
                onClick={() => page(1)}
              >
                <span className="sheet-page-name">{pager.next.name}</span>
                <span aria-hidden="true">›</span>
              </button>
            )}
          </div>
        )}
        <p className="sheet-facts">
          <span>{formatDay(detail.day)}</span>
          <span className="chip">{TYPE_LABELS[detail.workoutType]}</span>
        </p>
        {detail.effort && (
          <ul className="sheet-figures">
            <li className="sheet-figure">
              <span className="label">Effort</span>
              <span className="sheet-used">
                <span className="reading">
                  <EffortFigure effort={detail.effort} />
                </span>
              </span>
            </li>
          </ul>
        )}
        {detail.merge && <Merge merge={detail.merge} units={units} busy={busy} onSplit={onSplit} onMerge={onMerge} />}
        {detail.zones && (
          <section className="sheet-zones" aria-label="Heart rate zones">
            <h3 className="label">Heart rate zones</h3>
            <ZoneTimes data={detail.zones} />
          </section>
        )}
        {detail.sections.map((section) => (
          <Section key={section.kind} section={section} units={units} onOpenWorkout={onOpenWorkout} />
        ))}
        {error && (
          <p className="note failed" role="alert">
            {error}
          </p>
        )}
        <button type="button" className="sheet-close" onClick={onClose}>
          Close
        </button>
      </section>
    </div>
  );
}
