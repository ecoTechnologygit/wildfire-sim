import { TerrainWindEnvironmentField } from '../data/windField';
import type { EnvironmentField } from '../types';

export const HORIZON_PRESET_MINUTES = [60, 180, 360, 720, 1_440] as const;
export const DEFAULT_HORIZON_MINUTES = 360;
export const MEMBER_COUNT_PRESETS = [16, 32, 64, 128] as const;
export const DEFAULT_MEMBER_COUNT = 64;

/**
 * Compact per-member arrival ticks are Uint16 (`ARRIVAL_NEVER` reserves the
 * ceiling). The widest preset (24 h) against any grid this app can build
 * never approaches this — enforced here, not assumed, so a future preset
 * change fails loudly at setup instead of silently truncating.
 */
export const MAX_HORIZON_TICKS = 0xfffe;

/** `horizonTicks = ceil(horizonMinutes / minutesPerTick)`, computed once at run start (T12 decided). */
export function horizonTicksFor(horizonMinutes: number, minutesPerTick: number): number {
  if (!Number.isFinite(horizonMinutes) || horizonMinutes <= 0) throw new Error('ensemble horizon minutes must be positive');
  if (!Number.isFinite(minutesPerTick) || minutesPerTick <= 0) throw new Error('minutes per tick must be positive');
  const ticks = Math.ceil(horizonMinutes / minutesPerTick);
  if (ticks > MAX_HORIZON_TICKS) throw new Error(`ensemble horizon of ${ticks} ticks exceeds the ${MAX_HORIZON_TICKS}-tick compact-arrival ceiling`);
  return ticks;
}

export interface HorizonPresetAvailability {
  readonly minutes: number;
  readonly available: boolean;
  readonly reason: string | null;
}

/**
 * Weather coverage in sim-minutes from tick 0, or `null` when the active
 * field has no hard horizon (manual/live-forecast fields clamp instead of
 * throwing — only `TerrainWindEnvironmentField.resolveTick` is hard-bounded).
 */
export function weatherCoverageMinutes(field: EnvironmentField): number | null {
  if (!(field instanceof TerrainWindEnvironmentField)) return null;
  const validTimesMs = field.series.validTimesMs;
  const last = validTimesMs[validTimesMs.length - 1]!;
  return Math.max(0, (last - field.startTimeMs) / 60_000);
}

/**
 * Setup-time gate: disables any preset beyond the generation's weather
 * coverage with a reason, so a worker never discovers the horizon throw
 * mid-run.
 */
export function horizonPresetAvailability(coverageMinutes: number | null): readonly HorizonPresetAvailability[] {
  return HORIZON_PRESET_MINUTES.map((minutes) => {
    if (coverageMinutes === null || minutes <= coverageMinutes) return { minutes, available: true, reason: null };
    const hours = (coverageMinutes / 60).toFixed(1);
    return { minutes, available: false, reason: `Beyond the published generation's solved terrain-wind coverage (${hours}h)` };
  });
}
