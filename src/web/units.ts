import type { Units } from '../server/settings';

/** Pounds per kilogram. Weights are stored as received (kg) and converted only for display. */
const LB_PER_KG = 2.20462262;

/** A weight or volume for display, in the person's chosen unit, to one decimal. The one weight formatter. */
export function formatWeight(kg: number, units: Units): { value: string; unit: Units } {
  return { value: (units === 'lb' ? kg * LB_PER_KG : kg).toFixed(1), unit: units };
}

/** A duration in whole minutes ("45 min"), or a dash when there is none. The one duration formatter. */
export function formatMinutes(seconds: number | null): string {
  return seconds === null ? '—' : `${Math.round(seconds / 60)} min`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** `YYYY-MM-DD` as "Jun 8", read as a calendar date (never shifted by the browser's zone). */
export function formatDay(day: string): string {
  const [, m = 1, d = 1] = day.split('-').map(Number);
  return `${MONTHS[m - 1]} ${d}`;
}
