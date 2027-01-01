import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import type { MeasureId } from '../server/analytics/measures';
import type { MuscleNames } from '../server/muscles';
import { type MaxHeartRate, type Settings, UNITS, type Units } from '../server/settings';
import type { Credentials, SourceId, SourceStatus } from '../server/sources';
import {
  beforeSave,
  connectWithCredentials,
  disconnectSource,
  queries,
  refreshData,
  saveMeasureOrder,
  saveSettings,
  showStatuses,
  startSync,
} from './api';
import { HeartRateSetting } from './HeartRateSetting';
import { Loaded } from './Loaded';
import { MeasureSources } from './MeasureSources';
import { MuscleNamesSetting } from './MuscleNamesSetting';
import type { Report } from './PageView';
import { SourceDialog, type UnderWay } from './SourceDialog';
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
  // The source whose dialog is open; the ref is for an answer that arrives after it was closed or
  // changed, or after the person left Settings, which closes it too.
  const [open, setOpen] = useState<SourceId | null>(null);
  const openNow = useRef<SourceId | null>(null);
  useEffect(
    () => () => {
      openNow.current = null;
    },
    [],
  );
  const [underWay, setUnderWay] = useState<UnderWay | null>(null);
  // Why the dialog's last action failed, shown inside it (the page's error is behind it).
  const [dialogError, setDialogError] = useState<string | null>(null);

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

  const showDialog = (id: SourceId | null) => {
    openNow.current = id;
    setOpen(id);
    setDialogError(null);
  };

  // A connect or disconnect from a source's dialog: the row shows the result, so the dialog closes;
  // a failure stays in it, or goes to the page once the dialog is no longer that source's. After a
  // connect the sync starts in the background; the statuses returned say so and are followed.
  const act = async (now: UnderWay, request: () => Promise<SourceStatus[]>) => {
    setUnderWay(now);
    setDialogError(null);
    try {
      await showStatuses(client, await request());
      report(null);
      if (openNow.current === now.id) showDialog(null);
    } catch (err) {
      const title = `Could not ${now.action}`;
      if (openNow.current === now.id) setDialogError(`${title}: ${String(err)}`);
      else report({ title, message: String(err) });
    } finally {
      setUnderWay(null);
    }
  };
  const connect = (id: SourceId, creds: Credentials) =>
    act({ id, action: 'connect' }, () => connectWithCredentials(id, creds));
  const disconnect = (id: SourceId) => act({ id, action: 'disconnect' }, () => disconnectSource(id));

  // Starts the run (or joins the one under way); the statuses it returns say so and are followed.
  const sync = async (id: SourceId) => {
    try {
      await showStatuses(client, await startSync(id));
    } catch (err) {
      report({ title: 'Sync failed', message: `The sync could not start: ${String(err)}` });
    }
  };

  // The open dialog's source, after the columns so it is never the last card of one.
  const source = sources.data?.find((s) => s.id === open);

  // One screen in four columns, the last card of each taking what its column leaves: Sources and
  // Measure sources, Preferences, Workout types, Muscle names. Every source syncs from its row in the
  // Sources card, and connects and disconnects in its dialog.
  return (
    <div className="settings-page fill-height">
      <div className="settings-column">
        <Loaded label="Sources" results={[sources]}>
          {(statuses) => <SourcesCard sources={statuses} onSync={(id) => void sync(id)} onSettings={showDialog} />}
        </Loaded>
        <Loaded label="Measure sources" results={[measureSources]}>
          {(section) => <MeasureSources section={section} saving={saving} onReorder={(id, o) => void reorder(id, o)} />}
        </Loaded>
      </div>
      <div className="settings-column">
        <Loaded label="Preferences" results={[settings]}>
          {(s) => (
            <Preferences
              settings={s}
              saving={saving}
              onUnits={(u) => void chooseUnits(u)}
              onMaxHeartRate={(v) => void saveMaxHeartRate(v)}
            />
          )}
        </Loaded>
      </div>
      <div className="settings-column">
        <Loaded label="Workout types" results={[settings, workoutKinds]}>
          {(s, kinds) => (
            <WorkoutTypesSetting kinds={kinds} settings={s} saving={saving} onSave={(p) => void saveWorkoutTypes(p)} />
          )}
        </Loaded>
      </div>
      <div className="settings-column">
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
      </div>
      {source && (
        <SourceDialog
          source={source}
          underWay={underWay}
          error={dialogError}
          onConnect={(creds) => connect(source.id, creds)}
          onDisconnect={() => void disconnect(source.id)}
          onClose={() => showDialog(null)}
        />
      )}
    </div>
  );
}

type PreferencesProps = {
  settings: Pick<Settings, 'units' | 'maxHeartRate'>;
  saving: boolean;
  onUnits: (units: Units) => void;
  onMaxHeartRate: (value: MaxHeartRate | null) => void;
};

/**
 * How figures are shown and worked out: the units and the heart rate, in one card. The heart rate form
 * is keyed on what the server saved, so after a save, or a failed one, it shows the saved value again.
 */
export function Preferences({ settings, saving, onUnits, onMaxHeartRate }: PreferencesProps) {
  return (
    <section className="card preferences">
      <h2 className="label">Preferences</h2>
      <UnitsSetting units={settings.units} saving={saving} onChoose={onUnits} />
      <HeartRateSetting
        key={JSON.stringify(settings.maxHeartRate)}
        value={settings.maxHeartRate}
        saving={saving}
        onSave={onMaxHeartRate}
      />
    </section>
  );
}

/** The weight unit; the radios show only the unit the server has saved. */
export function UnitsSetting({ units, saving, onChoose }: { units: Units; saving: boolean; onChoose: (units: Units) => void }) {
  return (
    <div className="preference">
      <h3 className="label">Units</h3>
      <fieldset className="choices" disabled={saving}>
        <legend>Weight</legend>
        {UNITS.map((u) => (
          <label key={u} className="choice">
            <input type="radio" name="units" value={u} checked={u === units} onChange={() => onChoose(u)} />
            {UNIT_LABELS[u]}
          </label>
        ))}
      </fieldset>
    </div>
  );
}
