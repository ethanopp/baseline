import type { HistoryWorkout, WorkoutHistory } from '../server/analytics/workouts';
import type { Units } from '../server/settings';
import type { SourceId } from '../server/sources';
import { WORKOUT_TYPES, type WorkoutType } from '../server/workout-types';
import { formatDay, formatMinutes, formatWeight } from './units';

const TYPE_LABEL: Record<WorkoutType, string> = { strength: 'Strength', cardio: 'Cardio', other: 'Other' };

const ago = (days: number) => (days === 0 ? 'today' : days === 1 ? '1 day ago' : `${days} days ago`);

/**
 * One workout. A field the source does not have renders nothing at all. A workout of a type
 * unticked in Settings is muted and marked Excluded: no figure counts it, but it is still here.
 */
function Row({ w, units, onOpen }: { w: HistoryWorkout; units: Units; onOpen: ((id: string) => void) | null }) {
  const volume = w.volumeKg === null ? null : formatWeight(w.volumeKg, units);
  return (
    <li className={w.excluded ? 'workout-row excluded' : 'workout-row'}>
      <div className="workout-main">
        <p className="workout-name">
          {onOpen ? (
            <button type="button" className="text-button workout-open" onClick={() => onOpen(w.id)}>
              {w.name}
            </button>
          ) : (
            w.name
          )}
          {w.custom === true && <span className="workout-custom">Custom</span>}
        </p>
        {w.program !== null && <p className="workout-program">{w.program}</p>}
        <p className="workout-facts">
          {w.kind !== w.name && <span className="chip workout-kind">{w.kind}</span>}
          <span className="chip">{TYPE_LABEL[w.workoutType]}</span>
          {w.excluded && <span className="chip workout-excluded">Excluded</span>}
          {w.durationS !== null && <span className="workout-duration">{formatMinutes(w.durationS)}</span>}
          {w.exerciseCount !== null && (
            <span className="workout-exercises">{`${w.exerciseCount} exercise${w.exerciseCount === 1 ? '' : 's'}`}</span>
          )}
          {volume && <span className="workout-volume">{`${volume.value} ${volume.unit}`}</span>}
          {w.output !== null && <span className="workout-output">{`${Math.round(w.output)} kJ`}</span>}
        </p>
      </div>
      <div className="workout-when">
        <p>{formatDay(w.day)}</p>
        <p className="note">{ago(w.daysAgo)}</p>
        {w.sources.length >= 2 ? (
          <span className="workout-sources">
            {w.sources.map((s) => (
              <span key={s.id} className="workout-source">
                {s.label}
              </span>
            ))}
          </span>
        ) : (
          <span className="workout-source">{w.sourceLabel}</span>
        )}
      </div>
    </li>
  );
}

/** A segmented filter: All, then one button per option. */
function Filter<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { id: T; label: string }[];
  value: T | null;
  onChange: (v: T | null) => void;
}) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {[{ id: null, label: 'All' }, ...options].map((f) => (
        <button key={f.label} type="button" aria-pressed={f.id === value} onClick={() => onChange(f.id)}>
          {f.label}
        </button>
      ))}
    </div>
  );
}

/**
 * Workout History: every connected training source's workouts, newest first, filterable by type,
 * and by source once two or more record workouts. Then too each workout's name opens its sheet
 * (merge details, split and merge), and a merged one lists its sources stacked. Built only from
 * the common workout records and the sources the server sends, so a new source needs no change here.
 */
export function WorkoutHistoryCard({
  history,
  type,
  onType,
  source,
  onSource,
  onMore,
  loading,
  units,
  onOpen,
}: {
  history: WorkoutHistory | null;
  type: WorkoutType | null;
  onType: (t: WorkoutType | null) => void;
  source: SourceId | null;
  onSource: (s: SourceId | null) => void;
  onMore: () => void;
  loading: boolean;
  units: Units;
  onOpen: (id: string) => void;
}) {
  const sources = history?.sources ?? [];
  // The same gate as the source filter and the server's: below two sources nothing merges.
  const open = sources.length >= 2 ? onOpen : null;
  const sourceLabel = sources.find((s) => s.id === source)?.label;
  const filtered = [type && TYPE_LABEL[type].toLowerCase(), 'workouts', sourceLabel && `from ${sourceLabel}`];
  return (
    <section className="card workouts" aria-label="Workout History">
      <div className="workouts-head">
        <h2 className="label">Workout History</h2>
        <div className="workouts-filters">
          <Filter
            label="Workout type"
            options={WORKOUT_TYPES.map((t) => ({ id: t, label: TYPE_LABEL[t] }))}
            value={type}
            onChange={onType}
          />
          {sources.length >= 2 && <Filter label="Source" options={sources} value={source} onChange={onSource} />}
        </div>
      </div>
      {history &&
        (history.workouts.length === 0 ? (
          <p className="note">{type || sourceLabel ? `No ${filtered.filter(Boolean).join(' ')}` : 'No workouts yet'}</p>
        ) : (
          <ul className="workout-list">
            {history.workouts.map((w) => (
              <Row key={w.id} w={w} units={units} onOpen={open} />
            ))}
          </ul>
        ))}
      {history?.more && (
        <button type="button" className="workouts-more" disabled={loading} onClick={onMore}>
          Show more
        </button>
      )}
    </section>
  );
}
