import { deriveSeed } from '../rng';

/**
 * ASCII "ENSM" — a dedicated ensemble RNG stream, distinct from the sequential
 * local stream (id 0) and the ember counter-based stream (`0x454d4245`,
 * ASCII "EMBE"). Member identity never collides with either.
 */
export const ENSEMBLE_SEED_STREAM_ID = 0x454e534d;
export const ENSEMBLE_SEED_RULE_ID = 'ensemble-seed-v1';

/**
 * `memberSeed_i = deriveSeed(deriveSeed(gridSeed, ENSEMBLE_SEED_STREAM_ID), i)`.
 * Deterministic, dedicated, and independent of the terrain/simulation
 * streams — the manifest still records the RESOLVED seed list (see
 * `manifest.ts`) so replay survives a future rule change.
 */
export function deriveMemberSeeds(gridSeed: number, memberCount: number): number[] {
  if (!Number.isSafeInteger(memberCount) || memberCount < 1) {
    throw new Error('ensemble member count must be a positive integer');
  }
  const base = deriveSeed(gridSeed, ENSEMBLE_SEED_STREAM_ID);
  const seeds: number[] = new Array(memberCount);
  for (let i = 0; i < memberCount; i++) seeds[i] = deriveSeed(base, i);
  return seeds;
}
