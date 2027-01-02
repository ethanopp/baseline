import { type FormEvent, useState } from 'react';
import type { WorkoutKind } from '../server/analytics/workout-records';
import { countsKind, kindChoicePatch, MIN_WORKOUT_MINUTES, type Settings } from '../server/settings';

/** The settings this card shows, as the server saved them. */
export type WorkoutTypeSettings = Pick<Settings, 'excludedKinds' | 'countedKinds' | 'minWorkoutMinutes'>;

type Props = {
  /** Every Workout types entry across the connected sources. */
  kinds: WorkoutKind[];
  /** What the server has saved; the boxes and the length field show only this. */
  settings: WorkoutTypeSettings;
  saving: boolean;
  onSave: (patch: Partial<Settings>) => void;
};

/**
 * Which workout types count in the charts and totals, and the shortest workout that counts at all.
 * A type counts unless unticked, a new one too, except those unticked by default (warm-ups).
 */
export function WorkoutTypesSetting({ kinds, settings, saving, onSave }: Props) {
  return (
    <section className="card">
      <h2 className="label">Workout types</h2>
      <p className="note">
        Unticked types are left out of every chart and total. They stay in Workout History, marked excluded.
      </p>
      {kinds.length === 0 ? (
        <p className="note">No workouts yet</p>
      ) : (
        <fieldset className="choices workout-type-choices fill-scroll" disabled={saving}>
          <legend>Count these</legend>
          {kinds.map((k) => (
            <label key={k.key} className="choice">
              <input
                type="checkbox"
                value={k.key}
                checked={countsKind(settings, k.key)}
                onChange={(e) => onSave(kindChoicePatch(settings, k.key, e.target.checked))}
              />
              {k.label}
            </label>
          ))}
        </fieldset>
      )}
      <MinLength saved={settings.minWorkoutMinutes} saving={saving} onSave={(minWorkoutMinutes) => onSave({ minWorkoutMinutes })} />
    </section>
  );
}

/**
 * The minimum workout length; shorter records appear nowhere. The server checks the value. Once a
 * save is answered the field shows what the server holds, never a refused value.
 */
function MinLength({ saved, saving, onSave }: { saved: number; saving: boolean; onSave: (minutes: number) => void }) {
  const [minutes, setMinutes] = useState(String(saved));
  const [wasSaving, setWasSaving] = useState(saving);
  if (saving !== wasSaving) {
    setWasSaving(saving);
    if (!saving) setMinutes(String(saved));
  }
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSave(Number(minutes));
  };
  return (
    <form className="credentials" onSubmit={submit}>
      <label htmlFor="min-workout-minutes">Ignore workouts shorter than (minutes)</label>
      <input
        id="min-workout-minutes"
        type="number"
        inputMode="numeric"
        min={MIN_WORKOUT_MINUTES.min}
        max={MIN_WORKOUT_MINUTES.max}
        step={1}
        required
        value={minutes}
        onChange={(e) => setMinutes(e.target.value)}
      />
      <p className="note">0 keeps every workout.</p>
      <div className="form-actions">
        <button type="submit" disabled={saving}>
          Save
        </button>
      </div>
    </form>
  );
}
