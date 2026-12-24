/** Pounds per kilogram. Weights are stored as received (kg) and converted only for display. */
const LB_PER_KG = 2.20462262;

/** A weight for display, in pounds (the default unit) to one decimal. */
export function formatWeight(kg: number): { value: string; unit: string } {
  return { value: (kg * LB_PER_KG).toFixed(1), unit: 'lb' };
}
