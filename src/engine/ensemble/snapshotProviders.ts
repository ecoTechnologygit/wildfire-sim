import type { SimGrid } from '../grid';
import type { LayerProvider, ProviderSet } from '../data/providers';
import { decodeNormalizedWeather } from '../data/weatherProfile';
import { TerrainWindEnvironmentField } from '../data/windField';
import type { EnvironmentField } from '../types';
import type { EnsembleSnapshot } from './types';

function snapshotProvider(id: string, assign: (grid: SimGrid) => void): LayerProvider {
  return {
    id,
    source: { name: `Ensemble frozen snapshot · ${id}`, mode: 'replay' },
    fill(grid: SimGrid): void {
      assign(grid);
    },
  };
}

/**
 * Synchronous, no-network providers that copy a frozen generation snapshot
 * straight into a member's grid — the "never provider re-fetch in workers"
 * contract. Crown (CBH) is intentionally absent: it is diagnostic-only and
 * not part of the captured normalized snapshot (T12 constraints).
 */
export function snapshotProviders(snapshot: EnsembleSnapshot): ProviderSet {
  return {
    elevation: snapshotProvider('ensemble-snapshot-elevation', (grid) => grid.elevation.set(snapshot.elevation)),
    fuel: snapshotProvider('ensemble-snapshot-fuel', (grid) => grid.fuel.set(snapshot.fuel)),
    deadFuelMoisture: snapshotProvider('ensemble-snapshot-moisture', (grid) => {
      grid.deadFuelMoisture1hPct.set(snapshot.moisture1h);
      grid.deadFuelMoisture10hPct.set(snapshot.moisture10h);
      grid.deadFuelMoisture100hPct.set(snapshot.moisture100h);
    }),
    spottingEligibility: snapshotProvider('ensemble-snapshot-evt', (grid) => grid.evt.set(snapshot.evt)),
  };
}

/**
 * Reconstructs the member's weather field from frozen snapshot data only:
 * a solved terrain-wind series is reused as-is (already validated/hash-bound
 * into the run manifest), otherwise the normalized weather JSON is decoded —
 * exactly the same decode path the live replay/offline-fallback flow uses.
 */
export function buildMemberEnvironmentField(snapshot: EnsembleSnapshot): EnvironmentField {
  if (snapshot.windSeries) {
    return new TerrainWindEnvironmentField({
      bbox: snapshot.bbox,
      series: snapshot.windSeries,
      relativeHumidityPct: snapshot.env.relHumidityPct,
      airTempC: snapshot.env.airTempC,
    });
  }
  return decodeNormalizedWeather(snapshot.weatherBytes, snapshot.bbox, snapshot.env, snapshot.weatherProviderId).field;
}
