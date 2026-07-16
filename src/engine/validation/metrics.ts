import { assertSameRasterGeometry } from './raster';
import type { ArrivalScore, BurnedRaster } from './types';

export function intersectionOverUnion(predicted: BurnedRaster, observed: BurnedRaster): number {
  assertSameRasterGeometry(predicted, observed);
  let intersection = 0;
  let union = 0;
  for (let index = 0; index < predicted.cells.length; index++) {
    const predictedBurned = predicted.cells[index] !== 0;
    const observedBurned = observed.cells[index] !== 0;
    if (predictedBurned && observedBurned) intersection++;
    if (predictedBurned || observedBurned) union++;
  }
  return union === 0 ? 1 : intersection / union;
}

interface BoundaryCell {
  row: number;
  col: number;
}

/** A burned cell is boundary when a cardinal neighbour is unburned or outside the grid. */
export function burnedBoundaryCells(raster: BurnedRaster): readonly BoundaryCell[] {
  const boundary: BoundaryCell[] = [];
  const { rows, cols, cells } = raster;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const index = row * cols + col;
      if (cells[index] === 0) continue;
      if (
        row === 0 || row === rows - 1 || col === 0 || col === cols - 1 ||
        cells[index - cols] === 0 || cells[index + cols] === 0 || cells[index - 1] === 0 || cells[index + 1] === 0
      ) boundary.push({ row, col });
    }
  }
  return boundary;
}

function meanNearestDistance(from: readonly BoundaryCell[], to: readonly BoundaryCell[], cellSizeM: number): number {
  let total = 0;
  for (const cell of from) {
    let nearest = Infinity;
    for (const target of to) {
      const distance = Math.hypot(cell.row - target.row, cell.col - target.col) * cellSizeM;
      if (distance < nearest) nearest = distance;
    }
    total += nearest;
  }
  return total / from.length;
}

/** Symmetric mean nearest boundary-cell distance, measured in metres. */
export function symmetricMeanBoundaryDistanceM(predicted: BurnedRaster, observed: BurnedRaster, cellSizeM: number): number {
  assertSameRasterGeometry(predicted, observed);
  if (!Number.isFinite(cellSizeM) || cellSizeM <= 0) throw new RangeError('cellSizeM must be positive');
  const predictedBoundary = burnedBoundaryCells(predicted);
  const observedBoundary = burnedBoundaryCells(observed);
  if (predictedBoundary.length === 0 && observedBoundary.length === 0) return 0;
  if (predictedBoundary.length === 0 || observedBoundary.length === 0) return Infinity;
  return (meanNearestDistance(predictedBoundary, observedBoundary, cellSizeM) + meanNearestDistance(observedBoundary, predictedBoundary, cellSizeM)) / 2;
}

export interface TimedObservedRaster {
  timestampMs: number;
  raster: BurnedRaster;
}

function requireOrderedSnapshots(observed: readonly TimedObservedRaster[]): void {
  if (observed.length < 2) throw new Error('arrival scoring requires at least two observations');
  let previous = -Infinity;
  for (const snapshot of observed) {
    if (!Number.isFinite(snapshot.timestampMs) || snapshot.timestampMs <= previous) throw new Error('observed timestamps must be strictly increasing');
    previous = snapshot.timestampMs;
  }
}

/**
 * Scores arrivals only where a cell is first observable as newly burned. A
 * missing predicted arrival is interpreted at the replay horizon, so it cannot
 * disappear from the error statistic.
 */
export function scoreIntervalCensoredArrival(
  observed: readonly TimedObservedRaster[],
  predictedArrivalMs: readonly (number | null)[],
  replayHorizonMs: number,
): ArrivalScore {
  requireOrderedSnapshots(observed);
  if (!Number.isFinite(replayHorizonMs) || replayHorizonMs < observed[observed.length - 1].timestampMs) {
    throw new Error('replay horizon must be at or after the final observation');
  }
  const first = observed[0].raster;
  if (predictedArrivalMs.length !== first.cells.length) throw new Error('arrival raster length differs from observations');
  for (const snapshot of observed) assertSameRasterGeometry(first, snapshot.raster);

  const alreadyObservedBurned = new Uint8Array(first.cells);
  let errorMinutes = 0;
  let withinInterval = 0;
  let observableCells = 0;
  for (let snapshotIndex = 1; snapshotIndex < observed.length; snapshotIndex++) {
    const previous = observed[snapshotIndex - 1];
    const current = observed[snapshotIndex];
    for (let cell = 0; cell < current.raster.cells.length; cell++) {
      if (alreadyObservedBurned[cell] !== 0 || current.raster.cells[cell] === 0) continue;
      observableCells++;
      const arrival = predictedArrivalMs[cell] ?? replayHorizonMs;
      if (!Number.isFinite(arrival)) throw new Error('predicted arrival must be finite or null');
      if (arrival >= previous.timestampMs && arrival <= current.timestampMs) withinInterval++;
      else {
        const nearestBound = arrival < previous.timestampMs ? previous.timestampMs : current.timestampMs;
        errorMinutes += Math.abs(arrival - nearestBound) / 60_000;
      }
      alreadyObservedBurned[cell] = 1;
    }
  }
  return {
    meanIntervalExceedanceMinutes: observableCells === 0 ? 0 : errorMinutes / observableCells,
    withinIntervalFraction: observableCells === 0 ? 1 : withinInterval / observableCells,
    observableCells,
  };
}
