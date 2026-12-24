import type { MeasureId, MeasureSources as Section } from '../server/analytics/measures';
import { UNITS, type Units } from '../server/settings';
import type { SourceId } from '../server/sources';
import { MeasureSources } from './MeasureSources';

/** A label for every unit; the type makes a new unit name its label here. */
const UNIT_LABELS: Record<Units, string> = { lb: 'Pounds (lb)', kg: 'Kilograms (kg)' };

type Props = {
  /** The unit the server has saved; the radios show only this. */
  units: Units;
  saving: boolean;
  onChoose: (units: Units) => void;
  measureSources: Section[];
  onReorder: (id: MeasureId, order: SourceId[]) => void;
};

/** The person's choices. A choice shows once the server has saved it. */
export function SettingsScreen({ units, saving, onChoose, measureSources, onReorder }: Props) {
  return (
    <>
      <section className="card">
        <h2 className="label">Units</h2>
        <fieldset className="choices" disabled={saving}>
          <legend>Weight</legend>
          {UNITS.map((u) => (
            <label key={u} className="choice">
              <input type="radio" name="units" value={u} checked={u === units} onChange={() => onChoose(u)} />
              {UNIT_LABELS[u]}
            </label>
          ))}
        </fieldset>
      </section>
      <MeasureSources section={measureSources} saving={saving} onReorder={onReorder} />
    </>
  );
}
