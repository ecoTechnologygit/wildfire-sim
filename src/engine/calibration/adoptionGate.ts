/**
 * T15 — adoption gate: the ONLY logic allowed to decide whether a fitted
 * candidate may replace literature defaults. Pure function over already-
 * computed scores (never loads fixtures itself — the one-shot held-out
 * evaluation happens exactly once, in `scripts/seedCalibrationAdoption.ts`,
 * which is the only script permitted to import T7's `loadCatalog()`).
 *
 * Reuses T7's `evaluateHeldOutRatchet` read-only; no forked ratchet logic.
 * "Improvement" mirrors T7's own tighten-only philosophy
 * (`proposeTightenedHeldOutRatchet`): every independent metric must be at
 * least as good as the prior held-out score, with at least one strictly
 * better — a single-metric trade-off (e.g. better IoU, worse arrival) is not
 * adoptable.
 */
import { evaluateHeldOutRatchet } from '../validation/ratchet';
import type { HeldOutRatchet, ReplayScores } from '../validation/types';

export interface AdoptionRecord {
  readonly candidateManifestId: string;
  readonly oldHeldOutScores: ReplayScores;
  readonly newHeldOutScores: ReplayScores;
}

export interface AdoptionEvaluation {
  readonly adoptable: boolean;
  readonly improved: boolean;
  readonly ratchetPassed: boolean;
  readonly reasons: readonly string[];
}

function noHeldOutRegression(old: ReplayScores, next: ReplayScores): boolean {
  return (
    next.macroIou >= old.macroIou &&
    next.macroSymmetricMeanBoundaryDistanceM <= old.macroSymmetricMeanBoundaryDistanceM &&
    next.arrival.meanIntervalExceedanceMinutes <= old.arrival.meanIntervalExceedanceMinutes &&
    next.arrival.withinIntervalFraction >= old.arrival.withinIntervalFraction
  );
}

function strictlyBetterSomewhere(old: ReplayScores, next: ReplayScores): boolean {
  return (
    next.macroIou > old.macroIou ||
    next.macroSymmetricMeanBoundaryDistanceM < old.macroSymmetricMeanBoundaryDistanceM ||
    next.arrival.meanIntervalExceedanceMinutes < old.arrival.meanIntervalExceedanceMinutes ||
    next.arrival.withinIntervalFraction > old.arrival.withinIntervalFraction
  );
}

/** Requires held-out improvement (no metric regresses, at least one strictly improves) AND ratchet bounds still passing. */
export function evaluateAdoptionCandidate(record: AdoptionRecord, ratchet: HeldOutRatchet): AdoptionEvaluation {
  const ratchetResult = evaluateHeldOutRatchet(record.newHeldOutScores, ratchet);
  const improved = noHeldOutRegression(record.oldHeldOutScores, record.newHeldOutScores) && strictlyBetterSomewhere(record.oldHeldOutScores, record.newHeldOutScores);
  const reasons: string[] = [];
  if (!improved) reasons.push('candidate does not improve every held-out metric (no regression allowed) with at least one strict improvement');
  if (!ratchetResult.passed) reasons.push(...ratchetResult.failures);
  return { adoptable: improved && ratchetResult.passed, improved, ratchetPassed: ratchetResult.passed, reasons };
}
