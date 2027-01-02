import { expect, test } from 'bun:test';
import { renderToString } from 'react-dom/server';
import { DateFilter } from './DateFilter';
import { tabsFor } from './pages';
import { Shell } from './Shell';

const links = (html: string) => html.match(/<a [^>]*>/g) ?? [];
const tabLinks = (html: string) => links(html).filter((a) => /class="tab( current)?"/.test(a));
const settingsLink = (html: string) => links(html).find((a) => a.includes('class="settings-link"'));

test('the current tab is marked, and Settings is a link in the top bar', () => {
  const html = renderToString(<Shell tabs={tabsFor([], [])} view="overview">{null}</Shell>);
  expect(html).toMatch(/<header class="topbar">.*href="#settings".*<\/header>/);
  expect(html).toContain('<nav class="tabs" aria-label="Pages">');
  expect(tabLinks(html)).toEqual([expect.stringMatching(/class="tab current" href="#overview" aria-current="page"/)]);
  expect(settingsLink(html)).not.toContain('aria-current');
});

test("the page's date filter sits in the tabs' row, after them; a page without one leaves nothing", () => {
  const html = renderToString(<Shell tabs={tabsFor([], [])} view="overview" filter={<DateFilter range="90d" onRange={() => {}} />}>{null}</Shell>);
  expect(html).toMatch(/<div class="tabs-row"><nav class="tabs".*<\/nav><div class="segmented date-filter" role="group" aria-label="Date range">/);
  expect(renderToString(<Shell tabs={tabsFor([], [])} view="overview">{null}</Shell>)).not.toContain('date-filter');
});

test('on Settings, the Settings link is marked and no tab is', () => {
  const html = renderToString(<Shell tabs={tabsFor([], [])} view="settings">{null}</Shell>);
  expect(settingsLink(html)).toContain('aria-current="page"');
  for (const a of tabLinks(html)) expect(a).not.toMatch(/aria-current|current/);
});

test('every tab is a link, so Tab reaches it, and only the current one is marked', () => {
  const html = renderToString(<Shell tabs={tabsFor(['withings'], [])} view="overview">{null}</Shell>);
  const tabs = tabLinks(html);
  // Overview and Body.
  expect(tabs).toHaveLength(2);
  for (const a of tabs) expect(a).toMatch(/href="#[a-z]+"/);
  expect(tabs.filter((a) => a.includes('aria-current="page"'))).toHaveLength(1);
  expect(tabs[1]).toMatch(/class="tab" href="#body"/);
});

test('the logo leads the top bar, hidden from a screen reader, which reads "Baseline" once; Settings comes after', () => {
  const html = renderToString(<Shell tabs={tabsFor([], [])} view="overview">{null}</Shell>);
  const header = html.match(/<header class="topbar">.*<\/header>/)?.[0] ?? '';
  expect(header).toMatch(
    /^<header class="topbar"><div class="brand"><img class="brand-logo" src="\/logo.svg" alt="" aria-hidden="true"\/><div><h1>Baseline<\/h1>.*<\/div><\/div><a class="settings-link"/,
  );
  expect(header.match(/Baseline/g)).toHaveLength(1);
});

test('the logo is committed exactly as the PRD draws it, and is the tab icon', async () => {
  const dir = import.meta.dir;
  expect(await Bun.file(`${dir}/public/logo.svg`).text()).toBe(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#16181c" stroke="#25282e"/><path d="M10 38H24L28 30L33 46L38 18L42 38H54" fill="none" stroke="#5b84b1" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  );
  expect(await Bun.file(`${dir}/index.html`).text()).toContain('<link rel="icon" type="image/svg+xml" href="/logo.svg" />');
});
