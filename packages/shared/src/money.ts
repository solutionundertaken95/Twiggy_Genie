/**
 * All money is handled as integer paise (1 rupee = 100 paise) to avoid floating-point
 * rounding errors. Rupees only appear at the edges (dataset import, API output, UI).
 */

export function rupeesToPaise(rupees: number): number {
  if (!Number.isFinite(rupees) || rupees < 0) {
    throw new RangeError(`Invalid rupee amount: ${rupees}`);
  }
  const paise = Math.round(rupees * 100);
  if (Math.abs(paise - rupees * 100) > 1e-6) {
    throw new RangeError(`Rupee amount has more than 2 decimal places: ${rupees}`);
  }
  return paise;
}

export function paiseToRupees(paise: number): number {
  if (!Number.isSafeInteger(paise)) {
    throw new RangeError(`Paise must be a safe integer: ${paise}`);
  }
  return paise / 100;
}

const inrWhole = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
});
const inrFractional = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** Formats paise for display, e.g. 34300 → "₹343", 34350 → "₹343.50", 250000 → "₹2,500". */
export function formatINR(paise: number): string {
  const rupees = paiseToRupees(paise);
  return paise % 100 === 0 ? inrWhole.format(rupees) : inrFractional.format(rupees);
}
