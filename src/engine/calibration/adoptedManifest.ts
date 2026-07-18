/**
 * T15 — THE single adoption point. A fitted candidate becomes the active
 * default ONLY by replacing this constant in a reviewed commit whose message
 * (or an accompanying adoption record produced by
 * `scripts/seedCalibrationAdoption.ts`) records the candidate manifest hash
 * and the old/new one-shot held-out scores that satisfied `adoptionGate.ts`.
 *
 * A single data-carried reference (not scattered constant edits) keeps the
 * badge and the adopted manifest id coupled: `store.ts` reads this constant
 * once at generation-default-resolution time, so the SimulationPanel/
 * FactorsPanel origin badges and the actual default `spreadScale`/factor
 * weights can never drift apart.
 *
 * `null` — the v1 shipped state — means no candidate has been adopted: every
 * default and every badge stays literature, and engine behavior is
 * byte-for-byte unchanged from pre-calibration (T15 card's "No-adoption
 * regression" acceptance criterion).
 */
export interface AdoptedCalibrationManifest {
  readonly id: string;
  /** paramId -> value, using the same ids as `CALIBRATION_SCHEMA_V1` (`spreadScale`, `factorWeight:wind`, …). */
  readonly candidate: Readonly<Record<string, number>>;
}

export const ADOPTED_CALIBRATION_MANIFEST: AdoptedCalibrationManifest | null = null;
