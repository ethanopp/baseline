import { expect, test } from 'bun:test';
import { renderToString } from 'react-dom/server';
import { SOURCES, type SourceStatus } from '../server/sources';
import { Dashboard } from './Dashboard';

test('with nothing connected the dashboard offers to connect every source', () => {
  const sources: SourceStatus[] = SOURCES.map(({ id, label }) => ({
    id,
    label,
    connected: false,
    lastSuccessfulSyncAt: null,
  }));
  const html = renderToString(<Dashboard sources={sources} />);
  expect(html).toContain('Connect a source');
  for (const { label } of SOURCES) expect(html).toContain(label);
  expect(html).not.toMatch(/error|could not/i);
});
