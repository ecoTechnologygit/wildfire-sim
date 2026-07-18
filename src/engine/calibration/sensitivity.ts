/**
 * T15 — one-at-a-time ± perturbation sensitivity table around the candidate,
 * per the T15 card's "Reporting honesty" decision (no cross-validation claim
 * at n=1 training fire; sensitivity is the honest substitute).
 */
import type { CalibrationParameterSpec, CalibrationSchema } from './schema';

export interface SensitivityRow {
  readonly parameterId: string;
  readonly perturbationFraction: number;
  readonly baseline: { readonly theta: number; readonly objective: number };
  readonly minus: { readonly theta: number; readonly objective: number };
  readonly plus: { readonly theta: number; readonly objective: number };
  /** True when either perturbation had to clamp at a schema bound (e.g. the candidate already sits near a bound). */
  readonly boundaryClamped: boolean;
}

function normalize(parameter: CalibrationParameterSpec, value: number): number {
  if (parameter.scale === 'log') {
    const lo = Math.log(parameter.bounds.min);
    const hi = Math.log(parameter.bounds.max);
    return (Math.log(value) - lo) / (hi - lo);
  }
  return (value - parameter.bounds.min) / (parameter.bounds.max - parameter.bounds.min);
}

function denormalize(parameter: CalibrationParameterSpec, u: number): number {
  const clampedU = Math.min(1, Math.max(0, u));
  if (parameter.scale === 'log') {
    const lo = Math.log(parameter.bounds.min);
    const hi = Math.log(parameter.bounds.max);
    return Math.exp(lo + clampedU * (hi - lo));
  }
  return parameter.bounds.min + clampedU * (parameter.bounds.max - parameter.bounds.min);
}

export async function buildSensitivityTable(
  schema: CalibrationSchema,
  candidateTheta: Readonly<Record<string, number>>,
  candidateObjective: number,
  objective: (theta: Readonly<Record<string, number>>) => Promise<number>,
  perturbationFraction: number,
): Promise<readonly SensitivityRow[]> {
  const rows: SensitivityRow[] = [];
  for (const parameter of schema.parameters) {
    const baseU = normalize(parameter, candidateTheta[parameter.id]);
    const minusURaw = baseU - perturbationFraction;
    const plusURaw = baseU + perturbationFraction;
    const minusU = Math.min(1, Math.max(0, minusURaw));
    const plusU = Math.min(1, Math.max(0, plusURaw));
    const minusTheta = { ...candidateTheta, [parameter.id]: denormalize(parameter, minusU) };
    const plusTheta = { ...candidateTheta, [parameter.id]: denormalize(parameter, plusU) };
    const minusObjective = await objective(minusTheta);
    const plusObjective = await objective(plusTheta);
    rows.push({
      parameterId: parameter.id,
      perturbationFraction,
      baseline: { theta: candidateTheta[parameter.id], objective: candidateObjective },
      minus: { theta: minusTheta[parameter.id], objective: minusObjective },
      plus: { theta: plusTheta[parameter.id], objective: plusObjective },
      boundaryClamped: minusU !== minusURaw || plusU !== plusURaw,
    });
  }
  return rows;
}
