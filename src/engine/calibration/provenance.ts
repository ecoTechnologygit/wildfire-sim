/**
 * T15 — provenance badges for calibratable parameters (SimulationPanel's
 * spreadScale slider, FactorsPanel's per-factor weight sliders). Mirrors
 * envEffects.ts's declared-effect-to-badge convention: one small pure
 * mapping shared by every control, never a per-control literal.
 */
export type ParameterOrigin =
  | { readonly kind: 'literature' }
  | { readonly kind: 'fitted'; readonly manifestId: string }
  | { readonly kind: 'manual' };

export const LITERATURE_ORIGIN: ParameterOrigin = { kind: 'literature' };
export const MANUAL_ORIGIN: ParameterOrigin = { kind: 'manual' };

/** Badge text: LITERATURE | FITTED·<manifest-id> | MANUAL, per the T15 card. */
export function originBadgeText(origin: ParameterOrigin): string {
  switch (origin.kind) {
    case 'literature':
      return 'LITERATURE';
    case 'fitted':
      return `FITTED·${origin.manifestId.slice(0, 12)}`;
    case 'manual':
      return 'MANUAL';
  }
}

export function originBadgeClass(origin: ParameterOrigin): string {
  switch (origin.kind) {
    case 'literature':
      return 'badge-literature';
    case 'fitted':
      return 'badge-fitted';
    case 'manual':
      return 'badge-manual';
  }
}

export function originBadgeTooltip(origin: ParameterOrigin): string {
  switch (origin.kind) {
    case 'literature':
      return 'Literature-default value; not fitted or manually overridden.';
    case 'fitted':
      return `Adopted from calibration candidate manifest ${origin.manifestId} (npm run calibrate). See the adoption commit for the recorded held-out comparison.`;
    case 'manual':
      return 'Manually overridden by the operator; no longer tracks literature or fitted provenance until reset.';
  }
}
