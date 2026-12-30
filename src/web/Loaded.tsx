import type { UseQueryResult } from '@tanstack/react-query';
import { type ReactNode, useEffect, useRef } from 'react';

/** What a card reads of one query's state. */
export type Read<T> = Pick<UseQueryResult<T>, 'data' | 'error' | 'refetch'>;

type Results<T extends readonly unknown[]> = { [K in keyof T]: Read<T[K]> };

type Props<T extends readonly unknown[]> = {
  /** The card's title, shown while it loads or when it could not. */
  label: string;
  results: Results<T>;
  children: (...data: T) => ReactNode;
};

/** Every read's answer once all have answered; undefined while any has not. */
function answered<T extends readonly unknown[]>(results: Results<T>): T | undefined {
  return results.every((r) => r.data !== undefined) ? (results.map((r) => r.data) as unknown as T) : undefined;
}

/**
 * What a card shows: its reads' answers once all have answered. While a read has failed with no
 * answer (a new filter or movement that could not be read), what the card showed last (`kept`).
 */
export function shownData<T extends readonly unknown[]>(results: Results<T>, kept: T | undefined): T | undefined {
  return answered(results) ?? (results.some((r) => r.error) ? kept : undefined);
}

/** `shownData` for reads on screen, remembering what they last answered. */
export function useShown<T extends readonly unknown[]>(results: Results<T>): T | undefined {
  const kept = useRef<T | undefined>(undefined);
  const current = answered(results);
  useEffect(() => {
    if (current) kept.current = current;
  });
  return shownData(results, kept.current);
}

/**
 * One card's loading and failure. Until every read it needs has answered, the card shows its title
 * and "Loading…". A failed read says what went wrong and offers Retry; what the card showed before
 * stays below it, so a failure only ever affects this card.
 */
export function Loaded<T extends readonly unknown[]>({ label, results, children }: Props<T>) {
  const failed = results.filter((r) => r.error);
  const data = useShown(results);
  const notice = failed.length > 0 && (
    <section className="card error" role="alert">
      <h2 className="label">{label}</h2>
      <p>Could not load: {failed.map((r) => r.error?.message).join('; ')}</p>
      <button type="button" onClick={() => failed.forEach((r) => void r.refetch())}>
        Retry
      </button>
    </section>
  );
  if (!data) {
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
      {children(...data)}
    </>
  );
}
