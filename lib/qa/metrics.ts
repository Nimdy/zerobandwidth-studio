/**
 * Pure metric parsing shared by telemetry recorders. Dependency-free so the
 * "not measured vs zero" rule lives in one unit-tested place. Thresholds and
 * causal labels do not belong here: they require instrument calibration and
 * artifact-bound evidence.
 */

/**
 * Coerce a raw metric to a number, or null when it's genuinely NOT MEASURED.
 * The trap this exists to close: `Number(null) === 0` (and `Number("") === 0`)
 * in JS, so a naive `Number(x)` silently turns an absent measurement into a real
 * 0 — which then trips gates that test `< threshold`. Here null/undefined/""
 * stay null; a genuine 0 still comes through as 0.
 */
export function measured(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
