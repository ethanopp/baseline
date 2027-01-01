import { useEffect, useRef, useState } from 'react';
import type { MeasureId, MeasureSources as Section } from '../server/analytics/measures';
import type { SourceId } from '../server/sources';

/** The ids with the one at `from` moved so that it ends at index `to` (0 to the last index). */
export function movedTo(ids: readonly SourceId[], from: number, to: number): SourceId[] {
  const next = [...ids];
  const [id] = next.splice(from, 1);
  if (id !== undefined) next.splice(to, 0, id);
  return next;
}

/** The ids with the one at `index` moved by `by` places (-1 up, 1 down). */
export function moved(ids: readonly SourceId[], index: number, by: -1 | 1): SourceId[] {
  return movedTo(ids, index, index + by);
}

/** Where the row held at `from` lands with the pointer at `y`: how many of the other rows' midpoints lie above it. */
export function indexAt(mids: readonly number[], from: number, y: number): number {
  return mids.filter((mid, j) => j !== from && mid < y).length;
}

/** A drag in progress: which row of which measure is held, the row it is over, and the rows' midpoints. */
export type Drag = { measure: MeasureId; from: number; over: number; mids: number[] };

type Props = {
  /** The measures two or more connected sources report, as the server returned them. */
  section: Section[];
  saving: boolean;
  onReorder: (id: MeasureId, order: SourceId[]) => void;
};

type ViewProps = Props & {
  drag: Drag | null;
  onDrag: (drag: Drag | null) => void;
  /** What the live region last said about a move. */
  announcement: string;
  onAnnounce: (text: string) => void;
  /** Told when a reorder came from the keyboard, so focus can stay on the handle that moved. */
  onKeyMove?: (measure: MeasureId, source: SourceId) => void;
  handleRef?: (measure: MeasureId, source: SourceId, el: HTMLButtonElement | null) => void;
};

const HINT_ID = 'measure-sources-hint';

/** Which source supplies each measure, best first, reordered by dragging a row's handle or with its arrow keys. */
export function MeasureSourcesView({
  section,
  saving,
  onReorder,
  drag,
  onDrag,
  announcement,
  onAnnounce,
  onKeyMove,
  handleRef,
}: ViewProps) {
  if (section.length === 0) return null;
  return (
    <section className="card">
      <h2 className="label">Measure sources</h2>
      <p id={HINT_ID} className="visually-hidden">
        Drag, or use the up and down arrow keys, to change the order.
      </p>
      <p className="visually-hidden" aria-live="polite">
        {announcement}
      </p>
      <ul className="rankings fill-scroll">
        {section.map((m) => {
          const ids = m.sources.map((s) => s.id);
          const n = ids.length;
          const held = drag?.measure === m.id ? drag : null;
          const move = (from: number, to: number) => {
            const label = m.sources[from]?.label;
            onReorder(m.id, movedTo(ids, from, to));
            onAnnounce(`${label} moved to position ${to + 1} of ${n} for ${m.label}`);
          };
          return (
            <li key={m.id}>
              <h3 className="ranking-label">{m.label}</h3>
              <ol className="ranking">
                {m.sources.map((s, i) => (
                  <li
                    key={s.id}
                    className={held?.from === i ? 'dragging' : held && held.over === i ? 'drop-target' : undefined}
                  >
                    <span className="rank-number" aria-hidden="true">
                      {i + 1}
                    </span>
                    <span className="rank-source">{s.label}</span>
                    <button
                      type="button"
                      className="drag-handle"
                      ref={handleRef && ((el) => handleRef(m.id, s.id, el))}
                      aria-label={`Reorder ${s.label} for ${m.label}, position ${i + 1} of ${n}`}
                      aria-describedby={HINT_ID}
                      aria-disabled={saving || undefined}
                      onKeyDown={(e) => {
                        if (saving || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
                        e.preventDefault();
                        const to = e.key === 'ArrowUp' ? i - 1 : i + 1;
                        if (to < 0) return onAnnounce(`${s.label} is already at position 1`);
                        if (to >= n) return onAnnounce(`${s.label} is already at the bottom`);
                        onKeyMove?.(m.id, s.id);
                        move(i, to);
                      }}
                      onPointerDown={(e) => {
                        if (saving || e.button !== 0) return;
                        e.preventDefault();
                        e.currentTarget.setPointerCapture(e.pointerId);
                        // Read once: rows don't move while held, so their midpoints stay put.
                        const rows = Array.from(e.currentTarget.closest('ol')?.children ?? []);
                        const mids = rows.map((row) => {
                          const r = row.getBoundingClientRect();
                          return r.top + r.height / 2;
                        });
                        onDrag({ measure: m.id, from: i, over: i, mids });
                      }}
                      onPointerMove={(e) => {
                        if (!held) return;
                        const over = indexAt(held.mids, held.from, e.clientY);
                        if (over !== held.over) onDrag({ ...held, over });
                      }}
                      onPointerUp={() => {
                        if (!held) return;
                        if (held.over !== held.from) move(held.from, held.over);
                        onDrag(null);
                      }}
                      onPointerCancel={() => held && onDrag(null)}
                      onLostPointerCapture={() => held && onDrag(null)}
                    >
                      <svg
                        width="18"
                        height="18"
                        viewBox="0 0 24 24"
                        aria-hidden="true"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                      >
                        <path d="M5 7h14M5 12h14M5 17h14" />
                      </svg>
                    </button>
                  </li>
                ))}
              </ol>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Which source supplies each measure, best first. Absent when no measure has two sources. */
export function MeasureSources(props: Props) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const handles = useRef(new Map<string, HTMLButtonElement>());
  // The handle an arrow key moved; React moves its row when the saved order comes back, which can drop focus.
  const refocus = useRef<string | null>(null);
  useEffect(() => {
    if (props.saving) return;
    const key = refocus.current;
    refocus.current = null;
    if (key) handles.current.get(key)?.focus();
  }, [props.section, props.saving]);
  return (
    <MeasureSourcesView
      {...props}
      drag={drag}
      onDrag={setDrag}
      announcement={announcement}
      onAnnounce={setAnnouncement}
      onKeyMove={(measure, source) => {
        refocus.current = `${measure}/${source}`;
      }}
      handleRef={(measure, source, el) => {
        const key = `${measure}/${source}`;
        if (el) handles.current.set(key, el);
        else handles.current.delete(key);
      }}
    />
  );
}
