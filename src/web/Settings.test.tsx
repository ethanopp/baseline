import { expect, test } from 'bun:test';
import { QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import type { MaxHeartRate } from '../server/settings';
import { SOURCES, type SourceStatus } from '../server/sources';
import { HeartRateSetting } from './HeartRateSetting';
import { createQueryClient, queries } from './api';
import { SettingsView, UnitsSetting } from './Settings';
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
  maxHeartRate: MaxHeartRate | null = null,
  workoutKinds: { key: string; label: string }[] = [],
) =>
  renderToString(
    <>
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
  const html = screen('lb', null, [{ key: 'running', label: 'Running' }]);
  expect(text(html)).toContain('Workout types');
  expect(checked(html)).toContain('running');
});

test('the heart rate card offers a max heart rate or a birthday and shows what the server saved', () => {
  const unset = screen('lb');
  expect(text(unset)).toContain('Used for the effort score, heart rate zones and the muscle map&#x27;s heart rate estimate.');
  expect(text(unset)).toContain('Not set');
  expect(unset).toMatch(/<input[^>]*type="number"[^>]*min="100"[^>]*max="230"/);
  expect(unset).toMatch(/<button[^>]*disabled=""[^>]*>Clear/);

  const bpm = screen('lb', { kind: 'max', bpm: 182 });
  expect(text(bpm)).toContain('Max heart rate 182 bpm');
  expect(bpm).toMatch(/<input[^>]*type="number"[^>]*value="182"/);

  const birthday = screen('lb', { kind: 'birthday', date: '1985-03-02' });
  expect(text(birthday)).toContain('Birthday 1985-03-02');
  expect(checked(birthday)).toEqual(['lb', 'birthday']);
  expect(birthday).toMatch(/<input[^>]*type="date"[^>]*value="1985-03-02"/);
  expect(birthday).not.toMatch(/<button[^>]*disabled=""[^>]*>Clear/);
});

test('Settings has the Sources card and no sign-in form on the page, connected or not', () => {
  for (const connected of [false, true]) {
    const client = createQueryClient();
    client.setQueryData(queries.sources.queryKey, statuses({ connected }));
    const html = renderToString(
      <QueryClientProvider client={client}>
        <SettingsView report={() => {}} />
      </QueryClientProvider>,
    );
    expect(text(html)).toMatch(connected ? /Sources .*Tonal never synced Sync/ : /Connect a source .*Tonal Not connected/);
    expect(html).toContain('aria-label="Tonal settings"');
    expect(html).not.toMatch(/type="password"|role="dialog"/);
    expect(html).not.toContain(NOTICE);
  }
});
