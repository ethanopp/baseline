import type { MeasureId, MeasureSources as Section } from '../server/analytics/measures';
import type { SourceId } from '../server/sources';

/** The ids with the one at `index` moved by `by` places (-1 up, 1 down). */
export function moved(ids: readonly SourceId[], index: number, by: -1 | 1): SourceId[] {
  const next = [...ids];
  const [id] = next.splice(index, 1);
  if (id !== undefined) next.splice(index + by, 0, id);
  return next;
}

type Props = {
  /** The measures two or more connected sources report, as the server returned them. */
  section: Section[];
  saving: boolean;
  onReorder: (id: MeasureId, order: SourceId[]) => void;
};

/** Which source supplies each measure, best first. Absent when no measure has two sources. */
export function MeasureSources({ section, saving, onReorder }: Props) {
  if (section.length === 0) return null;
  return (
    <section className="card">
      <h2 className="label">Measure sources</h2>
      <ul className="rankings">
        {section.map((m) => {
          const ids = m.sources.map((s) => s.id);
          return (
            <li key={m.id}>
              <h3 className="ranking-label">{m.label}</h3>
              <ol className="ranking">
                {m.sources.map((s, i) => (
                  <li key={s.id}>
                    <span>{s.label}</span>
                    <span className="controls">
                      <button
                        type="button"
                        aria-label={`Move ${s.label} up for ${m.label}`}
                        disabled={saving || i === 0}
                        onClick={() => onReorder(m.id, moved(ids, i, -1))}
                      >
                        Up
                      </button>
                      <button
                        type="button"
                        aria-label={`Move ${s.label} down for ${m.label}`}
                        disabled={saving || i === ids.length - 1}
                        onClick={() => onReorder(m.id, moved(ids, i, 1))}
                      >
                        Down
                      </button>
                    </span>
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
