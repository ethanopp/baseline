import type { ReactNode } from 'react';
import { Icon } from './Icon';
import type { Page, View } from './pages';

type Props = { tabs: readonly Page[]; view: View; children: ReactNode };

/**
 * The frame around every view: the top bar with Settings, then a tab per page.
 * Tabs are links marked with aria-current: they change the address, and native links
 * are reached by Tab and followed by Enter without key handling of our own.
 */
export function Shell({ tabs, view, children }: Props) {
  const current = (v: View) => (view === v ? 'page' : undefined);
  return (
    <>
      <header className="topbar">
        <div>
          <h1>Baseline</h1>
          <p className="label">Your training, in one place</p>
        </div>
        <a className="settings-link" href="#settings" aria-current={current('settings')}>
          <Icon name="settings" />
          <span>Settings</span>
        </a>
      </header>
      <nav className="tabs" aria-label="Pages">
        {tabs.map((t) => (
          <a key={t.id} className={view === t.id ? 'tab current' : 'tab'} href={`#${t.id}`} aria-current={current(t.id)}>
            <Icon name={t.icon} />
            <span>{t.label}</span>
          </a>
        ))}
      </nav>
      {children}
    </>
  );
}
