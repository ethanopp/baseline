import { type FormEvent, useState } from 'react';
import { MAX_HR_BPM, type MaxHeartRate } from '../server/settings';

type Props = {
  /** What the server has saved; the "Saved" line shows only this. */
  value: MaxHeartRate | null;
  saving: boolean;
  onSave: (value: MaxHeartRate | null) => void;
};

const savedText = (v: MaxHeartRate | null) =>
  v === null ? 'Not set' : v.kind === 'max' ? `Max heart rate ${v.bpm} bpm` : `Birthday ${v.date}`;

/** The max heart rate or birthday the muscle map's heart-rate estimate uses; the server checks the value. */
export function HeartRateSetting({ value, saving, onSave }: Props) {
  const [kind, setKind] = useState<MaxHeartRate['kind']>(value?.kind ?? 'max');
  const [bpm, setBpm] = useState(value?.kind === 'max' ? String(value.bpm) : '');
  const [date, setDate] = useState(value?.kind === 'birthday' ? value.date : '');

  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSave(kind === 'max' ? { kind, bpm: Number(bpm) } : { kind, date });
  };

  return (
    <section className="card">
      <h2 className="label">Heart rate</h2>
      <p className="note">Used for the effort score, heart rate zones and the muscle map's heart rate estimate.</p>
      <p>{savedText(value)}</p>
      <form className="credentials" onSubmit={submit}>
        <fieldset className="choices" disabled={saving}>
          <legend>Work it out from</legend>
          <label className="choice">
            <input type="radio" name="max-hr-kind" value="max" checked={kind === 'max'} onChange={() => setKind('max')} />
            Max heart rate
          </label>
          <label className="choice">
            <input
              type="radio"
              name="max-hr-kind"
              value="birthday"
              checked={kind === 'birthday'}
              onChange={() => setKind('birthday')}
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
              onChange={(e) => setBpm(e.target.value)}
            />
          </>
        ) : (
          <>
            <label htmlFor="max-hr-birthday">Birthday</label>
            <input id="max-hr-birthday" type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
          </>
        )}
        <button type="submit" disabled={saving}>
          Save
        </button>
        <button type="button" disabled={saving || value === null} onClick={() => onSave(null)}>
          Clear
        </button>
      </form>
    </section>
  );
}
