import type { MeasureId, MeasureSources as Section } from '../server/analytics/measures';
import type { MuscleName } from '../server/analytics/muscles';
import type { WorkoutKind } from '../server/analytics/workout-records';
import type { MuscleNames } from '../server/muscles';
import { type MaxHeartRate, type Settings, UNITS, type Units } from '../server/settings';
import type { Credentials, SourceId, SourceStatus } from '../server/sources';
import { ConnectForm } from './ConnectForm';
import { HeartRateSetting } from './HeartRateSetting';
import { MeasureSources } from './MeasureSources';
import { MuscleNamesSetting } from './MuscleNamesSetting';
import { type WorkoutTypeSettings, WorkoutTypesSetting } from './WorkoutTypesSetting';

/** A label for every unit; the type makes a new unit name its label here. */
const UNIT_LABELS: Record<Units, string> = { lb: 'Pounds (lb)', kg: 'Kilograms (kg)' };

type Props = {
  /** The unit the server has saved; the radios show only this. */
  units: Units;
  saving: boolean;
  onChoose: (units: Units) => void;
  /** The max heart rate or birthday the server has saved. */
  maxHeartRate: MaxHeartRate | null;
  onSaveMaxHeartRate: (value: MaxHeartRate | null) => void;
  /** Every workout kind across the connected sources, and the keys the server has saved as unticked. */
  workoutKinds: WorkoutKind[];
  workoutTypes: WorkoutTypeSettings;
  onSaveWorkoutTypes: (patch: Partial<Settings>) => void;
  /** Every muscle name the connected sources reported, and the person's choices the server has saved. */
  reportedMuscleNames: MuscleName[];
  muscleNames: MuscleNames;
  onSaveMuscleNames: (muscleNames: MuscleNames) => void;
  measureSources: Section[];
  onReorder: (id: MeasureId, order: SourceId[]) => void;
  sources: SourceStatus[];
  connecting: boolean;
  onConnect: (id: SourceId, creds: Credentials) => Promise<unknown>;
};

/** The person's choices. A choice shows once the server has saved it. */
export function SettingsScreen({
  units,
  saving,
  onChoose,
  maxHeartRate,
  onSaveMaxHeartRate,
  workoutKinds,
  workoutTypes,
  onSaveWorkoutTypes,
  reportedMuscleNames,
  muscleNames,
  onSaveMuscleNames,
  measureSources,
  onReorder,
  sources,
  connecting,
  onConnect,
}: Props) {
  return (
    <>
      {/* Sources that sign in with a password connect here; OAuth sources connect from the Overview. */}
      {sources.map((s) =>
        s.connect?.kind === 'credentials' && s.missingEnv.length === 0 ? (
          <ConnectForm
            key={s.id}
            source={s}
            notice={s.connect.notice}
            connecting={connecting}
            onConnect={(creds) => onConnect(s.id, creds)}
          />
        ) : null,
      )}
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
      <HeartRateSetting value={maxHeartRate} saving={saving} onSave={onSaveMaxHeartRate} />
      <WorkoutTypesSetting kinds={workoutKinds} settings={workoutTypes} saving={saving} onSave={onSaveWorkoutTypes} />
      <MuscleNamesSetting names={reportedMuscleNames} muscleNames={muscleNames} saving={saving} onSave={onSaveMuscleNames} />
      <MeasureSources section={measureSources} saving={saving} onReorder={onReorder} />
    </>
  );
}
