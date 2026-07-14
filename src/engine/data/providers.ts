import type { SimGrid } from '../grid';

/** Provenance of an input: how the data currently reaches the simulation. */
export type SourceMode = 'manual' | 'synthetic' | 'live' | 'replay' | 'planned';

export interface DataSourceRef {
  name: string;
  mode: SourceMode;
  url?: string;
  note?: string;
}

/**
 * A LayerProvider populates one (or more) grid layers for the simulation
 * area. Providers are the second extension point of the framework: replacing
 * a synthetic provider with one that fetches a public dataset upgrades the
 * whole simulation without touching the engine or the factors.
 *
 * - `fill` MUST be deterministic w.r.t. `grid.seed` + `grid.bbox` (reproducibility).
 * - May be async (network fetch); the engine awaits required providers in `ready`.
 * - Optional background providers MUST implement `dispose` when they own abortable
 *   work so a replaced engine cannot retain a request or callback.
 */
export interface LayerProvider {
  id: string;
  source: DataSourceRef;
  fill(grid: SimGrid): void | Promise<void>;
  dispose?(): void;
}

export interface ProviderSet {
  elevation: LayerProvider;
  fuel: LayerProvider;
  deadFuelMoisture: LayerProvider;
  /**
   * Mandatory eligibility data when spotting is requested. Its failure is
   * fail-closed for spotting, but must not make established local spread
   * unavailable.
   */
  spottingEligibility?: LayerProvider;
}
