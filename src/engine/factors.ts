import type { SimGrid } from './grid';
import type { DataSourceRef } from './data/providers';
import type { DirEntry, EnvironmentState } from './types';
import { ENV_FIELD_EFFECTS, mergeEnvFieldEffects, type EnvFieldEffect, type SpreadConsumer } from './envEffects';

/**
 * Read-only view handed to factors on every spread attempt. `env` is the
 * source burning cell's local weather and is reused for all of its neighbors.
 */
export interface InfluenceContext {
  grid: SimGrid;
  env: EnvironmentState;
  tick: number;
  /** Source-constant wind vector, prepared once after field sampling. */
  windTowardE: number;
  windTowardN: number;
}

/**
 * A SpreadFactor is the extension point for non-physical ignition gates such
 * as roads or suppression. Fuel, dead-fuel moisture, wind, and slope are not
 * factors: the engine combines them only through Rothermel.
 *
 * Every tick, after computing Rothermel ROS for a burning → neighbor pair:
 *
 *   p = rothermelIgnitionProbability * Π influence_i ^ weight_i
 *
 * A factor returns a multiplier on ignition probability:
 *   1.0 → neutral, > 1 → accelerates, < 1 → dampens, 0 → blocks.
 *
 * Weights are exponents (geometric blending): weight 0 fully neutralizes a
 * factor, weight 1 applies it at full strength.
 *
 * ── HOW TO ADD A FACTOR ────────────────────────────────────────────────────
 * 1. Implement the interface:
 *
 *      export const roadFirebreakFactor: SpreadFactor = {
 *        id: 'roads',
 *        label: 'Road firebreaks',
 *        description: 'OSM roads act as spread barriers.',
 *        source: { name: 'OpenStreetMap Overpass', mode: 'planned', url: 'https://overpass-api.de' },
 *        defaultWeight: 1,
 *        async prepare({ grid }) { ...rasterize roads into a mask keyed by grid... },
 *        influence(ctx, _from, to) { return this.mask[to] ? 0.05 : 1; },
 *      };
 *
 * 2. Register it: pass it in `EngineOptions.factors` (UI picks it up
 *    automatically — toggle, weight slider, and provenance badge included).
 *
 * 3. Need per-cell data? Read it from `ctx.grid` layers or fetch it in
 *    `prepare()` (awaited via `engine.ready` before the first tick).
 *
 * Rules for implementations:
 * - MUST be pure w.r.t. (ctx, from, to, dir) during a tick — no RNG, no I/O.
 * - MUST return a finite value ≥ 0.
 * - Keep the hot path allocation-free: read typed arrays off `ctx.grid`.
 * ───────────────────────────────────────────────────────────────────────────
 */
export interface SpreadFactor {
  id: string;
  label: string;
  description: string;
  /** Where this factor's input currently comes from (shown in the UI). */
  source: DataSourceRef;
  /** Default blending weight in [0, 1]. */
  defaultWeight: number;
  /** Optional async setup: fetch/derive data for the current grid. */
  prepare?(ctx: { grid: SimGrid; env: EnvironmentState }): void | Promise<void>;
  /** Multiplier ≥ 0 on the ignition probability of `toIdx` from `fromIdx`. */
  influence(ctx: InfluenceContext, fromIdx: number, toIdx: number, dir: DirEntry): number;
  /**
   * Optional target-cell gate for nonlocal ember landings. It deliberately has
   * no neighbor direction: trajectories may overfly any intervening terrain.
   * A road/suppression factor that should apply at the landing cell implements
   * this alongside its local `influence` contract.
   */
  landingInfluence?(ctx: InfluenceContext, sourceIdx: number, landingIdx: number): number;
  /**
   * Declares which EnvironmentState fields `influence`/`landingInfluence`
   * read directly and what consumer id each read represents. Purely
   * declarative — the engine never inspects factor bodies — but a
   * registered factor's declared reads are merged into
   * `FactorRegistry.effectiveEnvEffects()` on top of the static
   * envEffects.ts declaration, so a future factor consuming an env field
   * has a computed record available for whatever surfaces it (a UI, an
   * export, a test) instead of that consumption going undeclared. No
   * production factor declares this today (store.ts registers none); the
   * merge path itself is covered by envEffects.test.ts with a synthetic
   * factor.
   */
  envReads?: Partial<Record<keyof EnvironmentState, readonly SpreadConsumer[]>>;
}

export interface FactorSlot {
  factor: SpreadFactor;
  enabled: boolean;
  weight: number;
}

/** Ordered collection of factors with per-factor enable/weight controls. */
export class FactorRegistry {
  private slots: FactorSlot[] = [];

  register(factor: SpreadFactor, opts?: { enabled?: boolean; weight?: number }): void {
    if (this.slots.some((s) => s.factor.id === factor.id)) {
      throw new Error(`Factor '${factor.id}' is already registered`);
    }
    this.slots.push({
      factor,
      enabled: opts?.enabled ?? true,
      weight: opts?.weight ?? factor.defaultWeight,
    });
  }

  remove(id: string): void {
    this.slots = this.slots.filter((s) => s.factor.id !== id);
  }

  /**
   * The static declared effect record (envEffects.ts `ENV_FIELD_EFFECTS`)
   * merged with every registered factor's declared `envReads`. Equals the
   * static declaration when no registered factor declares an env read.
   */
  effectiveEnvEffects(): Record<keyof EnvironmentState, EnvFieldEffect> {
    return mergeEnvFieldEffects(ENV_FIELD_EFFECTS, this.slots.map((s) => s.factor.envReads ?? {}));
  }

  setEnabled(id: string, enabled: boolean): void {
    this.slot(id).enabled = enabled;
  }

  setWeight(id: string, weight: number): void {
    this.slot(id).weight = Math.max(0, Math.min(1, weight));
  }

  list(): readonly FactorSlot[] {
    return this.slots;
  }

  private slot(id: string): FactorSlot {
    const s = this.slots.find((s) => s.factor.id === id);
    if (!s) throw new Error(`Unknown factor '${id}'`);
    return s;
  }

  /** Combined multiplier Π m_i^w_i over enabled factors. Hot path. */
  combined(ctx: InfluenceContext, fromIdx: number, toIdx: number, dir: DirEntry): number {
    let m = 1;
    for (const s of this.slots) {
      if (!s.enabled || s.weight === 0) continue;
      const v = s.factor.influence(ctx, fromIdx, toIdx, dir);
      m *= s.weight === 1 ? v : Math.pow(v, s.weight);
      if (m === 0) return 0;
    }
    return m;
  }

  /** Combined target-cell multiplier for nonlocal landings. Hot path, no direction fiction. */
  combinedLanding(ctx: InfluenceContext, sourceIdx: number, landingIdx: number): number {
    let m = 1;
    for (const s of this.slots) {
      if (!s.enabled || s.weight === 0 || !s.factor.landingInfluence) continue;
      const v = s.factor.landingInfluence(ctx, sourceIdx, landingIdx);
      m *= s.weight === 1 ? v : Math.pow(v, s.weight);
      if (m === 0) return 0;
    }
    return m;
  }
}
