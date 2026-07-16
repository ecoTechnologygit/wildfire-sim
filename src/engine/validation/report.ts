import { evaluateHeldOutRatchet } from './ratchet';
import type { HistoricalReplayManifest, HeldOutRatchet, ReplayScores } from './types';

export interface HistoricalValidationReport {
  schemaVersion: 1;
  scope: 'Northern California Douglas-fir forest historical replay benchmark only; not a general-CONUS accuracy claim.';
  training: { incidentId: string; scores: ReplayScores };
  heldOut: { incidentId: string; scores: ReplayScores; ratchetPassed: boolean; ratchetFailures: readonly string[] };
}

/** Training data is reported for calibration visibility but has no baseline input. */
export function buildHistoricalValidationReport(
  trainingManifest: HistoricalReplayManifest,
  trainingScores: ReplayScores,
  heldOutManifest: HistoricalReplayManifest,
  heldOutScores: ReplayScores,
  heldOutRatchet: HeldOutRatchet,
): HistoricalValidationReport {
  if (trainingManifest.role !== 'training') throw new Error('training manifest must have role training');
  if (heldOutManifest.role !== 'held-out') throw new Error('held-out manifest must have role held-out');
  if (trainingManifest.egpIncidentId === heldOutManifest.egpIncidentId) throw new Error('training and held-out incidents must differ');
  const ratchet = evaluateHeldOutRatchet(heldOutScores, heldOutRatchet);
  return {
    schemaVersion: 1,
    scope: 'Northern California Douglas-fir forest historical replay benchmark only; not a general-CONUS accuracy claim.',
    training: { incidentId: trainingManifest.egpIncidentId, scores: trainingScores },
    heldOut: {
      incidentId: heldOutManifest.egpIncidentId,
      scores: heldOutScores,
      ratchetPassed: ratchet.passed,
      ratchetFailures: ratchet.failures,
    },
  };
}

export function stableMachineReport(report: HistoricalValidationReport): string {
  return `${JSON.stringify(report)}\n`;
}

export function conciseHumanSummary(report: HistoricalValidationReport): string {
  const heldOut = report.heldOut.scores;
  const status = report.heldOut.ratchetPassed ? 'PASS' : 'FAIL';
  return [
    `${status} historical replay validation`,
    `held-out ${report.heldOut.incidentId}: IoU ${heldOut.macroIou.toFixed(4)}, boundary ${heldOut.macroSymmetricMeanBoundaryDistanceM.toFixed(2)}m, arrival exceedance ${heldOut.arrival.meanIntervalExceedanceMinutes.toFixed(2)}m`,
    report.heldOut.ratchetFailures.length === 0 ? 'independent held-out ratchet satisfied' : report.heldOut.ratchetFailures.join('; '),
  ].join('\n');
}
