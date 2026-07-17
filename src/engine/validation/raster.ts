import type { BurnedRaster, PolygonGeometry, ReplayGrid } from './types';

function pointOnSegment(x: number, y: number, a: readonly [number, number], b: readonly [number, number]): boolean {
  const cross = (x - a[0]) * (b[1] - a[1]) - (y - a[1]) * (b[0] - a[0]);
  if (Math.abs(cross) > 1e-9) return false;
  const dot = (x - a[0]) * (x - b[0]) + (y - a[1]) * (y - b[1]);
  return dot <= 1e-9;
}

/**
 * Even-odd point-in-polygon across every ring, so holes are excluded and
 * disjoint burned patches are included. Points on any ring boundary count as
 * inside for stable cells.
 */
export function pointInPolygon(x: number, y: number, geometry: PolygonGeometry): boolean {
  let inside = false;
  for (const ring of geometry.coordinates) {
    for (let current = 0, previous = ring.length - 1; current < ring.length; previous = current++) {
      const a = ring[previous];
      const b = ring[current];
      if (pointOnSegment(x, y, a, b)) return true;
      const crosses = (a[1] > y) !== (b[1] > y);
      if (crosses && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
    }
  }
  return inside;
}

/**
 * Rasterizes geometry by cell centre onto the one manifest-owned grid. `originY`
 * is the grid's south edge; row zero remains north, matching `SimGrid`.
 */
export function rasterizeBurnedExtent(grid: ReplayGrid, geometry: PolygonGeometry): BurnedRaster {
  const cells = new Uint8Array(grid.rows * grid.cols);
  for (let row = 0; row < grid.rows; row++) {
    const y = grid.originY + (grid.rows - row - 0.5) * grid.cellSizeM;
    for (let col = 0; col < grid.cols; col++) {
      const x = grid.originX + (col + 0.5) * grid.cellSizeM;
      if (pointInPolygon(x, y, geometry)) cells[row * grid.cols + col] = 1;
    }
  }
  return { rows: grid.rows, cols: grid.cols, cells };
}

export function rasterFromCells(rows: number, cols: number, burned: readonly number[]): BurnedRaster {
  const cells = new Uint8Array(rows * cols);
  for (const index of burned) {
    if (!Number.isInteger(index) || index < 0 || index >= cells.length) throw new RangeError('burned cell index is outside raster');
    cells[index] = 1;
  }
  return { rows, cols, cells };
}

export function assertSameRasterGeometry(a: BurnedRaster, b: BurnedRaster): void {
  if (a.rows !== b.rows || a.cols !== b.cols) throw new Error('raster dimensions differ');
}
