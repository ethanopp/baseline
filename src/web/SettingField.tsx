import { type HTMLInputTypeAttribute, useState } from 'react';

/** What leaving a typed setting's field (or Enter in it) does. */
export type Commit<T> = { kind: 'none' } | { kind: 'clear' } | { kind: 'save'; value: T } | { kind: 'invalid' };

/**
 * What to do with the text in a setting's field, the one rule for every typed setting: the saved
 * value unchanged does nothing, an empty field clears the setting, and otherwise the value read from
 * the text is saved when `valid` accepts it and refused when not. `text` is null when the browser
 * cannot read what was typed (a half-typed date, "-" in a number field), which it would otherwise
 * report as empty: that is refused, never a clear. `savedText` is what the field shows for the saved
 * value, '' when none.
 */
export function commitOf<T>(text: string | null, savedText: string, parse: (text: string) => T, valid: (value: T) => boolean): Commit<T> {
  if (text === null) return { kind: 'invalid' };
  const typed = text.trim();
  if (typed === savedText) return { kind: 'none' };
  if (typed === '') return { kind: 'clear' };
  const value = parse(typed);
  return valid(value) ? { kind: 'save', value } : { kind: 'invalid' };
}

type Props<T> = {
  id: string;
  label: string;
  type: HTMLInputTypeAttribute;
  inputMode?: 'numeric';
  min?: number;
  max?: number;
  /** What the field shows for the saved value, '' when none. */
  savedText: string;
  saving: boolean;
  /** Why a value is refused, shown under the field. */
  why: string;
  parse: (text: string) => T;
  valid: (value: T) => boolean;
  onSave: (value: T) => void;
  onClear: () => void;
};

/**
 * A typed setting that saves itself when the field is left or on Enter (`commitOf`). A refused value
 * stays in the field with why under it, and nothing is saved. Once a save is answered, and whenever
 * the saved value changes with none under way, the field shows what the server holds.
 */
export function SettingField<T>({ id, label, type, inputMode, min, max, savedText, saving, why, parse, valid, onSave, onClear }: Props<T>) {
  const [text, setText] = useState(savedText);
  const [invalid, setInvalid] = useState(false);
  const [was, setWas] = useState({ saving, savedText });
  if (saving !== was.saving || savedText !== was.savedText) {
    setWas({ saving, savedText });
    if (!saving) {
      setText(savedText);
      setInvalid(false);
    }
  }
  const commit = (input: HTMLInputElement) => {
    const c = commitOf(input.validity.badInput ? null : text, savedText, parse, valid);
    setInvalid(c.kind === 'invalid');
    if (c.kind === 'save') onSave(c.value);
    else if (c.kind === 'clear') onClear();
  };
  const whyId = `${id}-why`;
  return (
    <>
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type={type}
        inputMode={inputMode}
        min={min}
        max={max}
        step={type === 'number' ? 1 : undefined}
        value={text}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? whyId : undefined}
        onChange={(e) => setText(e.target.value)}
        onBlur={(e) => commit(e.currentTarget)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          commit(e.currentTarget);
        }}
      />
      {invalid && (
        <p className="note failed" role="alert" id={whyId}>
          {why}
        </p>
      )}
    </>
  );
}
