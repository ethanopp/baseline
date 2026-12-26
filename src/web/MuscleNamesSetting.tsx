import type { MuscleName } from '../server/analytics/muscles';
import { MUSCLES, type MuscleChoice, type MuscleNames, muscleChoiceOf, withChoice } from '../server/muscles';

type Props = {
  /** Every muscle name the connected sources have reported. */
  names: MuscleName[];
  /** The person's choices as the server saved them; the selects show only this. */
  muscleNames: MuscleNames;
  saving: boolean;
  onSave: (muscleNames: MuscleNames) => void;
};

/** Which of the muscles each source's muscle name counts toward; a name the app does not know is flagged. */
export function MuscleNamesSetting({ names, muscleNames, saving, onSave }: Props) {
  return (
    <section className="card">
      <h2 className="label">Muscle names</h2>
      <p className="note">
        Each name a source reports counts toward one muscle. A name the app does not know is not counted until you pick
        one.
      </p>
      {names.length === 0 ? (
        <p className="note">No muscle names yet</p>
      ) : (
        <ul className="muscle-names">
          {names.map((n) => {
            const choice = muscleChoiceOf(n.label, muscleNames);
            const id = `muscle-name-${n.key}`;
            return (
              <li key={n.key} className="muscle-name">
                <label htmlFor={id}>
                  {n.label}
                  {choice === null && <span className="muscle-name-new">Not counted</span>}
                  <span className="tag">{n.sourceLabels.join(', ')}</span>
                </label>
                <select
                  id={id}
                  value={choice ?? ''}
                  disabled={saving}
                  onChange={(e) => onSave(withChoice(muscleNames, n.label, e.target.value as MuscleChoice))}
                >
                  {choice === null && (
                    <option value="" disabled>
                      Not counted: pick a muscle
                    </option>
                  )}
                  {MUSCLES.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                  <option value="ignore">Ignore</option>
                </select>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
