import type { Units } from '../server/settings';

/** Pounds per kilogram. Weights are stored as received (kg) and converted only for display. */
const LB_PER_KG = 2.20462262;

/** A weight in kg as a number in the person's chosen unit. The one conversion for display. */
export function toUnits(kg: number, units: Units): number {
  return units === 'lb' ? kg * LB_PER_KG : kg;
}

/** A weight or volume for display, in the person's chosen unit, to one decimal. The one weight formatter. */
export function formatWeight(kg: number, units: Units): { value: string; unit: Units } {
  return { value: toUnits(kg, units).toFixed(1), unit: units };
}

/**
 * A weight total for a headline figure: from 1000 up, compact ("145K", "1.1M") so it fits a
 * tile at 390 px; below that, formatWeight's. Converted to the person's unit like formatWeight.
 */
export function formatWeightCompact(kg: number, units: Units): { value: string; unit: Units } {
  const n = toUnits(kg, units);
  if (n < 1000) return formatWeight(kg, units);
  const [scaled, suffix] = n >= 1e6 ? [n / 1e6, 'M'] : [n / 1e3, 'K'];
  // Whole numbers from 100 up; otherwise one decimal, without a trailing ".0".
  const value = scaled >= 100 ? String(Math.round(scaled)) : String(Number(scaled.toFixed(1)));
  return { value: `${value}${suffix}`, unit: units };
}

/** A training-time total in hours to one decimal ("12.5 h"). */
export function formatHours(seconds: number): { value: string; unit: 'h' } {
  return { value: (seconds / 3600).toFixed(1), unit: 'h' };
}

/** A duration in whole minutes ("45 min"), or a dash when there is none. The one duration formatter. */
export function formatMinutes(seconds: number | null): string {
  return seconds === null ? '—' : `${Math.round(seconds / 60)} min`;
}

/** A time from seconds to many hours: whole minutes under an hour ("42 min"), else hours ("12.5 h"). */
export function formatTrainingTime(seconds: number): string {
  if (Math.round(seconds / 60) < 60) return formatMinutes(seconds);
  const { value, unit } = formatHours(seconds);
  return `${value} ${unit}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** `YYYY-MM-DD` as "Jun 8", read as a calendar date (never shifted by the browser's zone). */
export function formatDay(day: string): string {
  const [, m = 1, d = 1] = day.split('-').map(Number);
  return `${MONTHS[m - 1]} ${d}`;
}

/** `YYYY-MM-DD` as "Jun 2024", for dates more than a year apart. */
export function formatMonth(day: string): string {
  const [y, m = 1] = day.split('-').map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}

/** Metres per mile. Distances are stored in metres and shown in miles alongside pounds, else in km. */
const M_PER_MILE = 1609.344;

/**
 * A distance in metres for display, to two decimals: miles when weights are in lb, else km, as
 * its number and unit. The one distance formatter.
 */
export function formatDistanceParts(m: number, units: Units): { value: string; unit: 'mi' | 'km' } {
  return units === 'lb' ? { value: (m / M_PER_MILE).toFixed(2), unit: 'mi' } : { value: (m / 1000).toFixed(2), unit: 'km' };
}

/** A distance in metres as one string ("5.00 km"), through formatDistanceParts. */
export function formatDistance(m: number, units: Units): string {
  const { value, unit } = formatDistanceParts(m, units);
  return `${value} ${unit}`;
}

/**
 * A pace in seconds per metre for display, as minutes and whole seconds per mile when weights are
 * in lb, else per km ("5:12 /km"). The one pace formatter.
 */
export function formatPace(secondsPerMetre: number, units: Units): string {
  const [metres, unit] = units === 'lb' ? [M_PER_MILE, 'mi'] : [1000, 'km'];
  const total = Math.round(secondsPerMetre * metres);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')} /${unit}`;
}
