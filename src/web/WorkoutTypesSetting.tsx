import type { WorkoutKind } from '../server/analytics/workout-records';
import { countsKind, DEFAULT_SETTINGS, isSettingValue, kindChoicePatch, MIN_WORKOUT_MINUTES, type Settings } from '../server/settings';
import { SettingField } from './SettingField';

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
 * The minimum workout length; shorter records appear nowhere. It saves itself (SettingField), and
 * emptying it puts back the default, as a required setting has no "none".
 */
function MinLength({ saved, saving, onSave }: { saved: number; saving: boolean; onSave: (minutes: number) => void }) {
  return (
    <div className="credentials">
      <SettingField
        id="min-workout-minutes"
        label="Ignore workouts shorter than (minutes)"
        type="number"
        inputMode="numeric"
        min={MIN_WORKOUT_MINUTES.min}
        max={MIN_WORKOUT_MINUTES.max}
        savedText={String(saved)}
        saving={saving}
        why={`Enter a whole number from ${MIN_WORKOUT_MINUTES.min} to ${MIN_WORKOUT_MINUTES.max}.`}
        parse={Number}
        valid={(v) => isSettingValue('minWorkoutMinutes', v)}
        onSave={onSave}
        onClear={() => onSave(DEFAULT_SETTINGS.minWorkoutMinutes)}
      />
      <p className="note">0 keeps every workout.</p>
    </div>
  );
}
