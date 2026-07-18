/**
 * T15 — training report: the honesty-required companion to the candidate
 * manifest. States its scope explicitly (one training fire, no held-out
 * comparison, no cross-validation claim) — mirrors T7's report.ts pattern
 * (`HISTORICAL_BENCHMARK_SCOPE`) but for the training-only calibration run.
 */
import type { CandidateParameterManifest } from './candidate';

const SCOPE = 'Single-training-fire calibration objective (Northern California Douglas-fir historical replay, T7 fixture "hirz-2018"). No cross-validation claim: n=1 training fire. This report is training-objective + sensitivity only; it makes no held-out claim. Held-out improvement is evaluated exactly once, only as part of an explicit adoption record (see adoptionGate.ts).' as const;

export interface CalibrationTrainingReport {
  readonly schemaVersion: 1;
  readonly scope: typeof SCOPE;
  readonly candidateId: string;
  readonly trainingIncidentId: string;
  readonly objective: { readonly trainingLoss: number; readonly penalty: number; readonly total: number };
  readonly sweepsUsed: number;
  readonly clampedProposals: number;
  readonly boundarySuspect: readonly string[];
}

export function buildCalibrationTrainingReport(manifest: CandidateParameterManifest): CalibrationTrainingReport {
  return {
    schemaVersion: 1,
    scope: SCOPE,
    candidateId: manifest.id,
    trainingIncidentId: manifest.trainingFixture.incidentId,
    objective: manifest.objective,
    sweepsUsed: manifest.sweepsUsed,
    clampedProposals: manifest.clampedProposals,
    boundarySuspect: manifest.boundarySuspect,
  };
}

export function stableMachineReport(value: unknown): string {
  return `${JSON.stringify(value)}\n`;
}

export function conciseHumanSummary(report: CalibrationTrainingReport): string {
  const suspect = report.boundarySuspect.length === 0 ? 'no parameters landed on a bound' : `boundary-suspect: ${report.boundarySuspect.join(', ')}`;
  return [
    `CALIBRATE ${report.candidateId} · training ${report.trainingIncidentId}`,
    `objective total ${report.objective.total.toFixed(6)} (training loss ${report.objective.trainingLoss.toFixed(6)} + L2 penalty ${report.objective.penalty.toFixed(6)})`,
    `${report.sweepsUsed} sweeps, ${report.clampedProposals} clamped proposals, ${suspect}`,
    report.scope,
  ].join('\n');
}
