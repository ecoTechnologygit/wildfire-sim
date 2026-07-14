/**
 * Deterministic PRNG (mulberry32). The engine is fully reproducible:
 * same seed + same area + same inputs → identical outcome. This matters
 * for the target audience (local government risk review): a scenario can
 * be re-run and audited.
 */
export type Rng = () => number;

export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** One deterministic Mulberry output addressed by a seed, without allocating a stream closure. */
export function mulberry32At(seed: number): number {
  let a = ((seed >>> 0) + 0x6d2b79f5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** Derive an independent stream from a seed (e.g. terrain vs. simulation). */
export function deriveSeed(seed: number, streamId: number): number {
  let h = (seed ^ Math.imul(streamId + 1, 0x9e3779b9)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}
