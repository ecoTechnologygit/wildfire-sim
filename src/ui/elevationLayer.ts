/** Fixed Viridis control points, expanded once into the renderer's 256-entry LUT. */
const VIRIDIS_HEX = [
  '#440154', '#481567', '#482677', '#453781', '#404788', '#39568C', '#33638D', '#2D708E',
  '#287D8E', '#238A8D', '#1F968B', '#20A387', '#29AF7F', '#3CBB75', '#55C667', '#73D055',
  '#95D840', '#B8DE29', '#DCE319', '#FDE725',
] as const;

function rgb(hex: string): readonly [number, number, number] {
  return [Number.parseInt(hex.slice(1, 3), 16), Number.parseInt(hex.slice(3, 5), 16), Number.parseInt(hex.slice(5, 7), 16)];
}

export const VIRIDIS_LUT = (() => {
  const lut = new Uint8Array(256 * 3);
  for (let i = 0; i < 256; i++) {
    const p = (i / 255) * (VIRIDIS_HEX.length - 1);
    const lo = Math.floor(p);
    const hi = Math.min(VIRIDIS_HEX.length - 1, lo + 1);
    const f = p - lo;
    const a = rgb(VIRIDIS_HEX[lo]);
    const b = rgb(VIRIDIS_HEX[hi]);
    lut[i * 3] = Math.round(a[0] + (b[0] - a[0]) * f);
    lut[i * 3 + 1] = Math.round(a[1] + (b[1] - a[1]) * f);
    lut[i * 3 + 2] = Math.round(a[2] + (b[2] - a[2]) * f);
  }
  return lut;
})();

export interface ElevationColorScale {
  minM: number;
  maxM: number;
  flat: boolean;
  rgba: Uint8Array;
}

export interface ElevationLegendTick {
  valueM: number;
  label: string;
  color: string;
}

export function elevationLutIndex(valueM: number, minM: number, maxM: number): number {
  if (maxM === minM) return 128;
  const normalized = Math.max(0, Math.min(1, (valueM - minM) / (maxM - minM)));
  return Math.round(normalized * 255);
}

export function viridisCss(index: number): string {
  const clamped = Math.max(0, Math.min(255, Math.round(index))) * 3;
  return `rgb(${VIRIDIS_LUT[clamped]},${VIRIDIS_LUT[clamped + 1]},${VIRIDIS_LUT[clamped + 2]})`;
}

/** Compute generation-local bounds and reusable RGBA texture once when a grid becomes ready. */
export function buildElevationColorScale(elevation: Float32Array, reuse?: Uint8Array): ElevationColorScale {
  let minM = Number.POSITIVE_INFINITY;
  let maxM = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < elevation.length; i++) {
    const value = elevation[i];
    if (!Number.isFinite(value)) throw new Error(`Cannot color non-finite elevation at cell ${i}`);
    if (value < minM) minM = value;
    if (value > maxM) maxM = value;
  }
  if (elevation.length === 0) throw new Error('Cannot color an empty elevation grid');
  const rgba = reuse?.length === elevation.length * 4 ? reuse : new Uint8Array(elevation.length * 4);
  for (let i = 0; i < elevation.length; i++) {
    const source = elevationLutIndex(elevation[i], minM, maxM) * 3;
    const target = i * 4;
    rgba[target] = VIRIDIS_LUT[source];
    rgba[target + 1] = VIRIDIS_LUT[source + 1];
    rgba[target + 2] = VIRIDIS_LUT[source + 2];
    rgba[target + 3] = 190;
  }
  return { minM, maxM, flat: minM === maxM, rgba };
}

function distinctPrecision(values: number[]): number {
  for (let precision = 0; precision <= 2; precision++) {
    const labels = values.map((value) => value.toFixed(precision));
    if (new Set(labels).size === labels.length) return precision;
  }
  return 2;
}

export function elevationLegendTicks(minM: number, maxM: number): ElevationLegendTick[] {
  if (minM === maxM) return [{ valueM: minM, label: `${minM.toFixed(2).replace(/\.00$/, '')} m`, color: viridisCss(128) }];
  const values = Array.from({ length: 5 }, (_, index) => minM + ((maxM - minM) * index) / 4);
  const precision = distinctPrecision(values);
  return values.map((valueM, index) => ({
    valueM,
    label: `${valueM.toFixed(precision)} m`,
    color: viridisCss((index * 255) / 4),
  }));
}
