import { type FormEvent, useState } from 'react';
import { MAX_HR_BPM, type MaxHeartRate } from '../server/settings';

type Props = {
  /** What the server has saved, shown in the fields, and again once any save is answered. */
  value: MaxHeartRate | null;
  saving: boolean;
  onSave: (value: MaxHeartRate | null) => void;
};

/** The form's fields for a saved value: the max heart rate typed, or the birthday. */
const fieldsOf = (v: MaxHeartRate | null) => ({
  kind: v?.kind ?? 'max',
  bpm: v?.kind === 'max' ? String(v.bpm) : '',
  date: v?.kind === 'birthday' ? v.date : '',
});

/** The max heart rate or birthday the muscle map's heart-rate estimate uses; the server checks the value. */
export function HeartRateSetting({ value, saving, onSave }: Props) {
  const [{ kind, bpm, date }, setFields] = useState(() => fieldsOf(value));
  const edit = (change: Partial<ReturnType<typeof fieldsOf>>) => setFields((f) => ({ ...f, ...change }));
  // Once a save is answered the fields show what the server holds: the new value, or after a refusal
  // the previous one, never the refused one.
  const [wasSaving, setWasSaving] = useState(saving);
  if (saving !== wasSaving) {
    setWasSaving(saving);
    if (!saving) setFields(fieldsOf(value));
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSave(kind === 'max' ? { kind, bpm: Number(bpm) } : { kind, date });
  };

  return (
    <div className="preference">
      <h3 className="label">Heart rate</h3>
      <p className="note">Used for the effort score, heart rate zones and the muscle map's heart rate estimate.</p>
      <form className="credentials" onSubmit={submit}>
        <fieldset className="choices" disabled={saving}>
          <legend>Work it out from</legend>
          <label className="choice">
            <input type="radio" name="max-hr-kind" value="max" checked={kind === 'max'} onChange={() => edit({ kind: 'max' })} />
            Max heart rate
          </label>
          <label className="choice">
            <input
              type="radio"
              name="max-hr-kind"
              value="birthday"
              checked={kind === 'birthday'}
              onChange={() => edit({ kind: 'birthday' })}
            />
            Birthday
          </label>
        </fieldset>
        {kind === 'max' ? (
          <>
            <label htmlFor="max-hr-bpm">Max heart rate (bpm)</label>
            <input
              id="max-hr-bpm"
              type="number"
              inputMode="numeric"
              min={MAX_HR_BPM.min}
              max={MAX_HR_BPM.max}
              step={1}
              required
              value={bpm}
              onChange={(e) => edit({ bpm: e.target.value })}
            />
          </>
        ) : (
          <>
            <label htmlFor="max-hr-birthday">Birthday</label>
            <input id="max-hr-birthday" type="date" required value={date} onChange={(e) => edit({ date: e.target.value })} />
          </>
        )}
        <div className="form-actions">
          <button type="submit" disabled={saving}>
            Save
          </button>
          <button type="button" disabled={saving || value === null} onClick={() => onSave(null)}>
            Clear
          </button>
        </div>
      </form>
    </div>
  );
}
