import type { WorkoutKind } from '../server/analytics/workout-records';

type Props = {
  /** Every workout kind across the connected sources. */
  kinds: WorkoutKind[];
  /** The keys the server has saved as unticked; the boxes show only this. */
  excludedKinds: string[];
  saving: boolean;
  onSave: (excludedKinds: string[]) => void;
};

/** Which workout kinds count in the charts and totals; a kind not unticked counts, a new one too. */
export function WorkoutTypesSetting({ kinds, excludedKinds, saving, onSave }: Props) {
  const toggle = (key: string, counts: boolean) =>
    onSave(counts ? excludedKinds.filter((k) => k !== key) : [...excludedKinds, key]);
  return (
    <section className="card">
      <h2 className="label">Workout types</h2>
      <p className="note">
        Unticked types are left out of every chart and total. They stay in Workout History, marked excluded.
      </p>
      {kinds.length === 0 ? (
        <p className="note">No workouts yet</p>
      ) : (
        <fieldset className="choices" disabled={saving}>
          <legend>Count these</legend>
          {kinds.map((k) => (
            <label key={k.key} className="choice">
              <input
                type="checkbox"
                value={k.key}
                checked={!excludedKinds.includes(k.key)}
                onChange={(e) => toggle(k.key, e.target.checked)}
              />
              {k.label}
            </label>
          ))}
        </fieldset>
      )}
    </section>
  );
}
