import type { Units } from '../server/settings';

/** Pounds per kilogram. Weights are stored as received (kg) and converted only for display. */
const LB_PER_KG = 2.20462262;

/** A weight or volume for display, in the person's chosen unit, to one decimal. The one weight formatter. */
export function formatWeight(kg: number, units: Units): { value: string; unit: Units } {
  return { value: (units === 'lb' ? kg * LB_PER_KG : kg).toFixed(1), unit: units };
}
