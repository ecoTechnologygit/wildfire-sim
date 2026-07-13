export interface RegularGrid {
  /** Coordinates increase west-to-east and south-to-north. Values use south-first rows. */
  readonly west: number;
  readonly east: number;
  readonly south: number;
  readonly north: number;
  readonly rows: number;
  readonly cols: number;
  readonly values: Float32Array;
}

/** Edge-strict bilinear sampling. Every corner, including zero-weight corners, must be valid. */
export function sampleBilinear(grid: RegularGrid, longitude: number, latitude: number): number {
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude) || longitude < grid.west || longitude > grid.east || latitude < grid.south || latitude > grid.north) {
    throw new Error('Moisture sample lies outside source-grid centers; geographic extrapolation is prohibited');
  }
  if (grid.rows < 2 || grid.cols < 2 || grid.values.length !== grid.rows * grid.cols) throw new Error('Invalid bilinear source grid');
  const x = ((longitude - grid.west) * (grid.cols - 1)) / (grid.east - grid.west);
  const y = ((latitude - grid.south) * (grid.rows - 1)) / (grid.north - grid.south);
  const c0 = Math.min(Math.floor(x), grid.cols - 2);
  const r0 = Math.min(Math.floor(y), grid.rows - 2);
  const tx = x - c0;
  const ty = y - r0;
  const nw = [r0 * grid.cols + c0, r0 * grid.cols + c0 + 1, (r0 + 1) * grid.cols + c0, (r0 + 1) * grid.cols + c0 + 1];
  const [v00, v10, v01, v11] = nw.map((index) => grid.values[index]);
  if (![v00, v10, v01, v11].every(Number.isFinite)) throw new Error('Moisture interpolation requires four valid source corners');
  return (v00 * (1 - tx) + v10 * tx) * (1 - ty) + (v01 * (1 - tx) + v11 * tx) * ty;
}

export function targetCellCenter(bbox: { west: number; east: number; south: number; north: number }, rows: number, cols: number, row: number, col: number): [number, number] {
  return [bbox.west + ((col + 0.5) * (bbox.east - bbox.west)) / cols, bbox.north - ((row + 0.5) * (bbox.north - bbox.south)) / rows];
}
