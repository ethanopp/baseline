import { type ReactNode, useEffect, useLayoutEffect, useRef } from 'react';
import { Icon } from './Icon';
import type { Page, View } from './pages';

type Props = { tabs: readonly Page[]; view: View; filter?: ReactNode; children: ReactNode };

/** Scrolls `bar`, and only it, the least that shows the whole current tab (scrollIntoView could move the page too). */
function revealCurrent(bar: HTMLElement) {
  const tab = bar.querySelector('[aria-current]');
  if (!tab) return;
  const b = bar.getBoundingClientRect();
  const t = tab.getBoundingClientRect();
  if (t.left < b.left) bar.scrollLeft += Math.floor(t.left - b.left);
  else if (t.right > b.right) bar.scrollLeft += Math.ceil(t.right - b.right);
}

/**
 * The frame around every view: the top bar (the logo, `public/logo.svg`, beside the app's name and
 * subtitle, and Settings), then a tab per page with the page's
 * filters (`filter`), when it has any, at the end of their row.
 * Tabs are links marked with aria-current: they change the address, and native links
 * are reached by Tab and followed by Enter without key handling of our own. Where the tabs do not
 * all fit, their bar scrolls to show the current one, again whenever the bar's width changes.
 */
export function Shell({ tabs, view, filter, children }: Props) {
  const current = (v: View) => (view === v ? 'page' : undefined);
  const bar = useRef<HTMLElement>(null);
  const ids = tabs.map((t) => t.id).join(' ');

  // Keyed by the tabs' ids, as tabs can come after the first paint, while the list itself is new on
  // every render: a refresh would undo scrolling by hand.
  useLayoutEffect(() => {
    if (bar.current) revealCurrent(bar.current);
  }, [view, ids]);

  // Turning a phone changes the bar's width, and tabs that fitted may no longer fit. At an unchanged
  // width (the first observation, a change of height) a bar scrolled by hand stays where it is. The
  // current tab is read when the width changes, so this needs no setting up again per page.
  useEffect(() => {
    const el = bar.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let width = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      revealCurrent(el);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <>
      <header className="topbar">
        <div className="brand">
          <img className="brand-logo" src="/logo.svg" alt="" aria-hidden="true" />
          <div>
            <h1>Baseline</h1>
            <p className="label">Your training, in one place</p>
          </div>
        </div>
        <a className="settings-link" href="#settings" aria-current={current('settings')}>
          <Icon name="settings" />
          <span>Settings</span>
        </a>
      </header>
      <div className="tabs-row">
        <nav ref={bar} className="tabs" aria-label="Pages">
          {tabs.map((t) => (
            <a key={t.id} className={view === t.id ? 'tab current' : 'tab'} href={`#${t.id}`} aria-current={current(t.id)}>
              <Icon name={t.icon} />
              <span>{t.label}</span>
            </a>
          ))}
        </nav>
        {filter}
      </div>
      {children}
    </>
  );
}
