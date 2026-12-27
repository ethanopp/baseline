import type { ChartLine } from './TrendChart';

/** `shown` with `key` added when it was hidden, removed when it was shown; hiding the last is allowed. */
export function toggleShown<K extends string>(shown: readonly K[], key: K): K[] {
  return shown.includes(key) ? shown.filter((k) => k !== key) : [...shown, key];
}

/**
 * A pill per chart line, each with a dot in the line's colour, that shows or hides the line. Each is
 * a native button, so it is in the tab order and Enter or Space toggles it, and `aria-pressed` says
 * whether its line is shown.
 */
export function SeriesPills<K extends string>({
  label,
  lines,
  shown,
  onToggle,
}: {
  label: string;
  lines: (Pick<ChartLine, 'label' | 'tone'> & { key: K })[];
  shown: readonly K[];
  onToggle: (key: K) => void;
}) {
  return (
    <div className="series-pills" role="group" aria-label={label}>
      {lines.map((l) => (
        <button key={l.key} type="button" aria-pressed={shown.includes(l.key)} onClick={() => onToggle(l.key)}>
          <span className={`series-dot ${l.tone}`} aria-hidden="true" />
          {l.label}
        </button>
      ))}
    </div>
  );
}
