import { useState } from 'react';
import { BIRTHDAY_FROM, isSettingValue, MAX_HR_BPM, type MaxHeartRate } from '../server/settings';
import { SettingField } from './SettingField';

type Props = {
  /** What the server has saved, shown in the fields, and again once any save is answered. */
  value: MaxHeartRate | null;
  saving: boolean;
  onSave: (value: MaxHeartRate | null) => void;
};

const valid = (v: MaxHeartRate) => isSettingValue('maxHeartRate', v);

/**
 * The max heart rate or birthday the muscle map's heart-rate estimate uses. Choosing which shows
 * that field and saves nothing; the field saves itself (SettingField). Each field shows the saved
 * value only when it is of its kind, so leaving the other kind's empty field changes nothing.
 */
export function HeartRateSetting({ value, saving, onSave }: Props) {
  const savedKind = value?.kind ?? 'max';
  const [kind, setKind] = useState(savedKind);
  // Once a save is answered the kind shown is the one the server holds.
  const [was, setWas] = useState({ saving, savedKind });
  if (saving !== was.saving || savedKind !== was.savedKind) {
    setWas({ saving, savedKind });
    if (!saving) setKind(savedKind);
  }
  const clear = () => onSave(null);

  return (
    <div className="preference">
      <h3 className="label">Heart rate</h3>
      <p className="note">Used for the effort score, heart rate zones and the muscle map's heart rate estimate.</p>
      <div className="credentials">
        <fieldset className="choices" disabled={saving}>
          <legend>Work it out from</legend>
          <label className="choice">
            <input type="radio" name="max-hr-kind" value="max" checked={kind === 'max'} onChange={() => setKind('max')} />
            Max heart rate
          </label>
          <label className="choice">
            <input type="radio" name="max-hr-kind" value="birthday" checked={kind === 'birthday'} onChange={() => setKind('birthday')} />
            Birthday
          </label>
        </fieldset>
        {kind === 'max' ? (
          <SettingField
            key="max"
            id="max-hr-bpm"
            label="Max heart rate (bpm)"
            type="number"
            inputMode="numeric"
            min={MAX_HR_BPM.min}
            max={MAX_HR_BPM.max}
            savedText={value?.kind === 'max' ? String(value.bpm) : ''}
            saving={saving}
            why={`Enter a whole number from ${MAX_HR_BPM.min} to ${MAX_HR_BPM.max}.`}
            parse={(t): MaxHeartRate => ({ kind: 'max', bpm: Number(t) })}
            valid={valid}
            onSave={onSave}
            onClear={clear}
          />
        ) : (
          <SettingField
            key="birthday"
            id="max-hr-birthday"
            label="Birthday"
            type="date"
            savedText={value?.kind === 'birthday' ? value.date : ''}
            saving={saving}
            why={`Enter a date from ${BIRTHDAY_FROM} to today.`}
            parse={(t): MaxHeartRate => ({ kind: 'birthday', date: t })}
            valid={valid}
            onSave={onSave}
            onClear={clear}
          />
        )}
      </div>
    </div>
  );
}
