import type { UseQueryResult } from '@tanstack/react-query';
import type { ReactNode } from 'react';

/** What a card reads of one query's state. */
export type Read<T> = Pick<UseQueryResult<T>, 'data' | 'error' | 'refetch'>;

type Props<T extends readonly unknown[]> = {
  /** The card's title, shown while it loads or when it could not. */
  label: string;
  results: { [K in keyof T]: Read<T[K]> };
  children: (...data: T) => ReactNode;
};

/**
 * One card's loading and failure. Until every read it needs has answered, the card shows its title
 * and "Loading…". A failed read says what went wrong and offers Retry; what the card showed before
 * stays below it, so a failure only ever affects this card.
 */
export function Loaded<T extends readonly unknown[]>({ label, results, children }: Props<T>) {
  const failed = results.filter((r) => r.error);
  const complete = results.every((r) => r.data !== undefined);
  const notice = failed.length > 0 && (
    <section className="card error" role="alert">
      <h2 className="label">{label}</h2>
      <p>Could not load: {failed.map((r) => r.error?.message).join('; ')}</p>
      <button type="button" onClick={() => failed.forEach((r) => void r.refetch())}>
        Retry
      </button>
    </section>
  );
  if (!complete) {
    return (
      notice || (
        <section className="card" aria-busy="true">
          <h2 className="label">{label}</h2>
          <p className="note">Loading…</p>
        </section>
      )
    );
  }
  return (
    <>
      {notice}
      {children(...(results.map((r) => r.data) as unknown as T))}
    </>
  );
}
