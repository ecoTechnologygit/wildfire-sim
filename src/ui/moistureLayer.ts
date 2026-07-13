import { FUEL_BURNABLE } from '../engine/types';
import type { SimGrid } from '../engine/grid';

export type MoistureClass = '1h' | '10h' | '100h';
export const MOISTURE_SCALES: Record<MoistureClass, { readonly min: 0; readonly max: number; readonly colors: readonly [number, number, number][] }> = {
  '1h': { min: 0, max: 85, colors: [[196, 62, 32], [236, 178, 71], [71, 153, 116], [43, 91, 145]] },
  '10h': { min: 0, max: 60, colors: [[196, 62, 32], [236, 178, 71], [71, 153, 116], [43, 91, 145]] },
  '100h': { min: 0, max: 40, colors: [[196, 62, 32], [236, 178, 71], [71, 153, 116], [43, 91, 145]] },
};
export function moistureValue(grid: SimGrid, index: number, moistureClass: MoistureClass): number { return moistureClass === '1h' ? grid.deadFuelMoisture1hPct[index] : moistureClass === '10h' ? grid.deadFuelMoisture10hPct[index] : grid.deadFuelMoisture100hPct[index]; }
export function writeMoistureColor(grid: SimGrid, index: number, moistureClass: MoistureClass, output: Uint8Array): void {
  const offset = index * 4; const value = moistureValue(grid, index, moistureClass); if (!FUEL_BURNABLE[grid.fuel[index]] || !Number.isFinite(value)) { output[offset + 3] = 0; return; }
  const scale = MOISTURE_SCALES[moistureClass]; const position = Math.min(1, Math.max(0, value / scale.max)) * (scale.colors.length - 1); const low = Math.min(scale.colors.length - 2, Math.floor(position)); const fraction = position - low;
  for (let channel = 0; channel < 3; channel++) output[offset + channel] = Math.round(scale.colors[low][channel] + (scale.colors[low + 1][channel] - scale.colors[low][channel]) * fraction);
  output[offset + 3] = 210;
}
