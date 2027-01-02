import { type ComponentProps, useEffect, useRef } from 'react';
import { Icon } from './Icon';

/** What `lockPage` needs of the page's root element. */
type PageRoot = { clientWidth: number; style: { overflow: string; scrollbarGutter: string } };

/**
 * Stops the page scrolling and returns what lets it scroll again; the browser keeps its place
 * meanwhile. Where a scrollbar takes width (the window is wider than the root), its room stays
 * reserved, so nothing behind the modal shifts.
 */
export function lockPage({ clientWidth, style }: PageRoot, windowWidth: number): () => void {
  const { overflow, scrollbarGutter } = style;
  // `clientWidth` is read above, before the scrollbar goes.
  if (windowWidth > clientWidth) style.scrollbarGutter = 'stable';
  style.overflow = 'hidden';
  return () => {
    style.overflow = overflow;
    style.scrollbarGutter = scrollbarGutter;
  };
}

/** What Tab can reach inside a modal. */
const CONTROLS = 'a[href], button, input, select, textarea, summary, [tabindex]';

/**
 * Where Tab (or Shift+Tab, `back`) must be sent so focus stays in the modal; null when the browser's
 * own next stop is inside it. `before` and `after` are how many controls lie on either side of what
 * has focus, or null when focus is outside the modal.
 */
export function tabTo(around: { before: number; after: number } | null, back: boolean): 'first' | 'last' | null {
  if (around && (back ? around.before : around.after) > 0) return null;
  return back ? 'last' : 'first';
}

/** Keeps a Tab press inside `section`, by document order, so a stop `CONTROLS` does not list cannot let focus out. */
function containTab(section: HTMLElement, e: KeyboardEvent): void {
  const controls = [...section.querySelectorAll<HTMLElement>(CONTROLS)].filter(
    (el) => el.tabIndex >= 0 && !el.matches(':disabled') && el.checkVisibility(),
  );
  const active = document.activeElement;
  const lying = (side: number) => controls.filter((el) => active && active.compareDocumentPosition(el) & side).length;
  const around = section.contains(active)
    ? { before: lying(Node.DOCUMENT_POSITION_PRECEDING), after: lying(Node.DOCUMENT_POSITION_FOLLOWING) }
    : null;
  const to = tabTo(around, e.shiftKey);
  if (!to) return;
  e.preventDefault();
  controls.at(to === 'first' ? 0 : -1)?.focus();
}

type Props = Pick<ComponentProps<'section'>, 'children' | 'onKeyDown' | 'onPointerDown' | 'onPointerUp'> & {
  /** The dialog's name for a screen reader. */
  label: string;
  onClose: () => void;
};

/**
 * The one modal (design.md), which every dialog renders through: full screen on a phone, a centred
 * card on a computer. While it is open the page behind does not scroll, Tab and Shift+Tab stay
 * inside, and Escape, its X or a click on the backdrop closes it. The X is its first child, so it can
 * stay at the top right while the dialog scrolls (`.sheet-close`). It takes focus as it opens, and
 * gives it back on close to what had it, without moving the page.
 */
export function Modal({ label, onClose, children, ...handlers }: Props) {
  const section = useRef<HTMLElement>(null);
  // Whether the press now ending began on the backdrop: one that began in the dialog (selecting text,
  // a swipe on the pager) and ends outside it still clicks the backdrop, and must not close it.
  const pressedOutside = useRef(false);
  useEffect(() => {
    const opener = document.activeElement;
    const unlock = lockPage(document.documentElement, window.innerWidth);
    // The dialog itself, not a control in it: a long one opens at its top, and Tab goes to its first control.
    section.current?.focus({ preventScroll: true });
    return () => {
      unlock();
      // When another modal takes this one's place (paging), it opens after this and finds the same opener.
      // An SVG opener too: a muscle on the body figure, a week of the effort chart.
      if ((opener instanceof HTMLElement || opener instanceof SVGElement) && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  // On the document: a focused button that becomes disabled drops focus to the body, outside the section.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'Tab' && section.current) containTab(section.current, e);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div
      className="sheet-backdrop"
      onPointerDown={(e) => {
        pressedOutside.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (pressedOutside.current && e.target === e.currentTarget) onClose();
        pressedOutside.current = false;
      }}
    >
      <section ref={section} className="card sheet" tabIndex={-1} role="dialog" aria-modal="true" aria-label={label} {...handlers}>
        <button type="button" className="icon-button sheet-close" aria-label="Close" title="Close" onClick={onClose}>
          <Icon name="close" />
        </button>
        {children}
      </section>
    </div>
  );
}
