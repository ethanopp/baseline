import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { MeasureId } from '../server/analytics/measures';
import type { MuscleNames } from '../server/muscles';
import { type MaxHeartRate, type Settings, UNITS, type Units } from '../server/settings';
import type { Credentials, SourceId, SourceStatus } from '../server/sources';
import { beforeSave, connectWithCredentials, queries, refreshData, saveMeasureOrder, saveSettings, startSync } from './api';
import { ConnectForm } from './ConnectForm';
import { HeartRateSetting } from './HeartRateSetting';
import { Loaded } from './Loaded';
import { MeasureSources } from './MeasureSources';
import { MuscleNamesSetting } from './MuscleNamesSetting';
import type { Report } from './PageView';
import { SourcesCard } from './Sources';
import { WorkoutTypesSetting } from './WorkoutTypesSetting';

/** A label for every unit; the type makes a new unit name its label here. */
const UNIT_LABELS: Record<Units, string> = { lb: 'Pounds (lb)', kg: 'Kilograms (kg)' };

/** The person's choices. A choice shows once the server has saved it; each card loads on its own. */
export function SettingsView({ report }: { report: Report }) {
  const client = useQueryClient();
  const sources = useQuery(queries.sources);
  const settings = useQuery(queries.settings);
  const workoutKinds = useQuery(queries.workoutKinds);
  const muscleNames = useQuery(queries.muscleNames);
  const measureSources = useQuery(queries.measureSources);
  const [saving, setSaving] = useState(false);
  const [connecting, setConnecting] = useState(false);

  // The screen shows only what the server returned; a failed save keeps the previous choice. Every
  // figure reads the settings on request, so re-reading once they are saved is all it takes.
  const save = async (write: () => Promise<unknown>, failure: string, refresh = true) => {
    setSaving(true);
    try {
      await beforeSave(client);
      await write();
      report(null);
    } catch (err) {
      report({ title: 'Could not save', message: `${failure} was not saved: ${String(err)}` });
      return;
    } finally {
      setSaving(false);
    }
    if (refresh) void refreshData(client);
  };
  const saveSetting = (patch: Partial<Settings>, failure: string, refresh = true) =>
    save(async () => client.setQueryData(queries.settings.queryKey, await saveSettings(patch)), failure, refresh);

  // Units are only how figures are shown, so nothing is re-read.
  const chooseUnits = (units: Units) => saveSetting({ units }, 'Your choice', false);
  const saveMaxHeartRate = (maxHeartRate: MaxHeartRate | null) => saveSetting({ maxHeartRate }, 'Your heart rate');
  const saveWorkoutTypes = (patch: Partial<Settings>) => saveSetting(patch, 'Your workout types');
  const saveMuscleNames = (next: MuscleNames) => saveSetting({ muscleNames: next }, 'Your muscle names');
  const reorder = (id: MeasureId, order: SourceId[]) =>
    save(
      async () => client.setQueryData(queries.measureSources.queryKey, await saveMeasureOrder(id, order)),
      'Your choice',
    );

  // The sync starts in the background; the statuses returned say so, and are followed until it ends.
  const connect = async (id: SourceId, creds: Credentials) => {
    setConnecting(true);
    try {
      client.setQueryData(queries.sources.queryKey, await connectWithCredentials(id, creds));
      report(null);
    } catch (err) {
      report({ title: 'Could not connect', message: String(err) });
    } finally {
      setConnecting(false);
    }
  };

  // Starts the run (or joins the one under way); the statuses it returns say so and are followed.
  const sync = async (id: SourceId) => {
    try {
      client.setQueryData(queries.sources.queryKey, await startSync(id));
    } catch (err) {
      report({ title: 'Sync failed', message: `The sync could not start: ${String(err)}` });
    }
  };

  // Every source connects and syncs here: OAuth sources from the Sources card, password sources
  // from their forms below it.
  return (
    <>
      <Loaded label="Sources" results={[sources]}>
        {(s) => <SourcesCard sources={s} onSync={(id) => void sync(id)} />}
      </Loaded>
      <Loaded label="Connect" results={[sources]}>
        {(s) => <ConnectForms sources={s} connecting={connecting} onConnect={connect} />}
      </Loaded>
      <Loaded label="Units" results={[settings]}>
        {(s) => <UnitsSetting units={s.units} saving={saving} onChoose={(u) => void chooseUnits(u)} />}
      </Loaded>
      <Loaded label="Heart rate" results={[settings]}>
        {(s) => <HeartRateSetting value={s.maxHeartRate} saving={saving} onSave={(v) => void saveMaxHeartRate(v)} />}
      </Loaded>
      <Loaded label="Workout types" results={[settings, workoutKinds]}>
        {(s, kinds) => (
          <WorkoutTypesSetting kinds={kinds} settings={s} saving={saving} onSave={(p) => void saveWorkoutTypes(p)} />
        )}
      </Loaded>
      <Loaded label="Muscle names" results={[settings, muscleNames]}>
        {(s, names) => (
          <MuscleNamesSetting
            names={names}
            muscleNames={s.muscleNames}
            saving={saving}
            onSave={(n) => void saveMuscleNames(n)}
          />
        )}
      </Loaded>
      <Loaded label="Measure sources" results={[measureSources]}>
        {(section) => <MeasureSources section={section} saving={saving} onReorder={(id, o) => void reorder(id, o)} />}
      </Loaded>
    </>
  );
}

/** The sign-in forms of the sources that connect with a password, below the Sources card. */
export function ConnectForms({
  sources,
  connecting,
  onConnect,
}: {
  sources: SourceStatus[];
  connecting: boolean;
  onConnect: (id: SourceId, creds: Credentials) => Promise<unknown>;
}) {
  return sources.map((s) =>
    s.connect?.kind === 'credentials' && s.missingEnv.length === 0 ? (
      <ConnectForm
        key={s.id}
        source={s}
        notice={s.connect.notice}
        connecting={connecting}
        onConnect={(creds) => onConnect(s.id, creds)}
      />
    ) : null,
  );
}

/** The weight unit; the radios show only the unit the server has saved. */
export function UnitsSetting({ units, saving, onChoose }: { units: Units; saving: boolean; onChoose: (units: Units) => void }) {
  return (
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
  );
}
