import { expect, test } from 'bun:test';
import { QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import type { MaxHeartRate } from '../server/settings';
import { SOURCES, type SourceStatus } from '../server/sources';
import { HeartRateSetting } from './HeartRateSetting';
import { createQueryClient, queries } from './api';
import { ConnectForms, SettingsView, UnitsSetting } from './Settings';
import { WorkoutTypesSetting } from './WorkoutTypesSetting';

/** The value of every checked radio. */
const checked = (html: string) =>
  [...html.matchAll(/<input[^>]*>/g)].filter((m) => / checked/.test(m[0])).map((m) => /value="(\w+)"/.exec(m[0])?.[1]);

/** Text only, so assertions read what a person sees. */
const text = (html: string) => html.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

const NOTICE = 'Tonal has no public API; this is unofficial and may stop working.';

const statuses = (tonal: Partial<SourceStatus> = {}): SourceStatus[] =>
  SOURCES.map(({ id, label }): SourceStatus => ({
    id,
    label,
    available: id !== 'peloton',
    missingEnv: [],
    connect: id === 'tonal' ? { kind: 'credentials', notice: NOTICE } : id === 'peloton' ? null : { kind: 'oauth' },
    connected: false,
    lastSuccessfulSyncAt: null,
    lastError: null,
    syncing: false,
    ...(id === 'tonal' ? tonal : {}),
  }));

const screen = (
  units: 'lb' | 'kg',
  sources: SourceStatus[] = [],
  maxHeartRate: MaxHeartRate | null = null,
  workoutKinds: { key: string; label: string }[] = [],
) =>
  renderToString(
    <>
      <ConnectForms sources={sources} connecting={false} onConnect={async () => {}} />
      <UnitsSetting units={units} saving={false} onChoose={() => {}} />
      <HeartRateSetting value={maxHeartRate} saving={false} onSave={() => {}} />
      <WorkoutTypesSetting
        kinds={workoutKinds}
        settings={{ excludedKinds: [], countedKinds: [], minWorkoutMinutes: 3 }}
        saving={false}
        onSave={() => {}}
      />
    </>,
  );

test('the units radios show the saved choice, and both are offered', () => {
  const lb = screen('lb');
  expect(lb).toContain('Pounds (lb)');
  expect(lb).toContain('Kilograms (kg)');
  expect(checked(lb)).toEqual(['lb', 'max']);
  expect(checked(screen('kg'))).toEqual(['kg', 'max']);
});

test('the Workout types list shows every kind, ticked when nothing is excluded', () => {
  const html = screen('lb', [], null, [{ key: 'running', label: 'Running' }]);
  expect(text(html)).toContain('Workout types');
  expect(checked(html)).toContain('running');
});

test('a source that signs in with a password gets a form with its notice; OAuth sources get none', () => {
  const html = screen('lb', statuses());
  expect(text(html)).toContain('Connect Tonal');
  expect(html).toContain(NOTICE);
  expect(html).toMatch(/<input[^>]*type="password"[^>]*autoComplete="current-password"/);
  expect(html).toMatch(/<input[^>]*autoComplete="username"/);
  expect(html).not.toMatch(/Withings|Oura|Peloton/);
});

test('once connected the form offers to reconnect', () => {
  expect(text(screen('lb', statuses({ connected: true })))).toContain('Reconnect Tonal');
});

test('the heart rate card offers a max heart rate or a birthday and shows what the server saved', () => {
  const unset = screen('lb');
  expect(text(unset)).toContain('Used for the effort score, heart rate zones and the muscle map&#x27;s heart rate estimate.');
  expect(text(unset)).toContain('Not set');
  expect(unset).toMatch(/<input[^>]*type="number"[^>]*min="100"[^>]*max="230"/);
  expect(unset).toMatch(/<button[^>]*disabled=""[^>]*>Clear/);

  const bpm = screen('lb', [], { kind: 'max', bpm: 182 });
  expect(text(bpm)).toContain('Max heart rate 182 bpm');
  expect(bpm).toMatch(/<input[^>]*type="number"[^>]*value="182"/);

  const birthday = screen('lb', [], { kind: 'birthday', date: '1985-03-02' });
  expect(text(birthday)).toContain('Birthday 1985-03-02');
  expect(checked(birthday)).toEqual(['lb', 'birthday']);
  expect(birthday).toMatch(/<input[^>]*type="date"[^>]*value="1985-03-02"/);
  expect(birthday).not.toMatch(/<button[^>]*disabled=""[^>]*>Clear/);
});

test('Settings opens with the Sources card (Connect and Sync), above the sign-in forms', () => {
  const client = createQueryClient();
  client.setQueryData(queries.sources.queryKey, statuses({ connected: true }));
  const t = text(
    renderToString(
      <QueryClientProvider client={client}>
        <SettingsView report={() => {}} />
      </QueryClientProvider>,
    ),
  );
  expect(t.indexOf(' Sources ')).toBeGreaterThan(-1);
  expect(t.indexOf(' Sources ')).toBeLessThan(t.indexOf('Reconnect Tonal'));
  // OAuth sources connect from the card; the password source syncs there and signs in below.
  expect(t).toContain('Withings Connect');
  expect(t).toMatch(/Tonal never synced Sync/);
});
