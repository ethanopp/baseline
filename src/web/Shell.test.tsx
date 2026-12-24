import { expect, test } from 'bun:test';
import { renderToString } from 'react-dom/server';
import { SOURCES, type SourceStatus } from '../server/sources';
import { Dashboard } from './Dashboard';
import { type Page, PAGES, tabsFor } from './pages';
import { Shell } from './Shell';

const links = (html: string) => html.match(/<a [^>]*>/g) ?? [];
const tabLinks = (html: string) => links(html).filter((a) => /class="tab( current)?"/.test(a));
const settingsLink = (html: string) => links(html).find((a) => a.includes('class="settings-link"'));

test('the current tab is marked, and Settings is a link in the top bar', () => {
  const html = renderToString(<Shell tabs={tabsFor([])} view="overview">{null}</Shell>);
  expect(html).toMatch(/<header class="topbar">.*href="#settings".*<\/header>/);
  expect(html).toContain('<nav class="tabs" aria-label="Pages">');
  expect(tabLinks(html)).toEqual([expect.stringMatching(/class="tab current" href="#overview" aria-current="page"/)]);
  expect(settingsLink(html)).not.toContain('aria-current');
});

test('on Settings, the Settings link is marked and no tab is', () => {
  const html = renderToString(<Shell tabs={tabsFor([])} view="settings">{null}</Shell>);
  expect(settingsLink(html)).toContain('aria-current="page"');
  for (const a of tabLinks(html)) expect(a).not.toMatch(/aria-current|current/);
});

test('every tab is a link, so Tab reaches it, and only the current one is marked', () => {
  const extra: Page = { id: 'body' as Page['id'], label: 'Body', icon: 'overview', anyOf: ['withings'] };
  const html = renderToString(<Shell tabs={tabsFor(['withings'], [...PAGES, extra])} view="overview">{null}</Shell>);
  const tabs = tabLinks(html);
  expect(tabs).toHaveLength(2);
  for (const a of tabs) expect(a).toMatch(/href="#[a-z]+"/);
  expect(tabs.filter((a) => a.includes('aria-current="page"'))).toHaveLength(1);
  expect(tabs[1]).toMatch(/class="tab" href="#body"/);
});

test('with nothing connected, the Overview offers to connect a source', () => {
  const none: SourceStatus[] = SOURCES.map(({ id, label }) => ({
    id,
    label,
    available: id === 'withings',
    missingEnv: [],
    connected: false,
    lastSuccessfulSyncAt: null,
    lastError: null,
    syncing: false,
  }));
  const html = renderToString(
    <Shell tabs={tabsFor([])} view="overview">
      <Dashboard sources={none} />
    </Shell>,
  );
  expect(html).toContain('Connect a source');
  expect(html).toContain('href="/api/sources/withings/connect"');
  expect(html).not.toMatch(/error|could not/i);
});
