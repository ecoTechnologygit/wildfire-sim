import { intersectionOverUnion, scoreIntervalCensoredArrival, symmetricMeanBoundaryDistanceM, type TimedObservedRaster } from './metrics';
import type { ArrivalScore, BurnedRaster, ReplayScores, TimestampScore } from './types';

export interface TimedPredictedRaster {
  timestampMs: number;
  raster: BurnedRaster;
}

export function scoreTimestampedReplay(
  predicted: readonly TimedPredictedRaster[],
  observed: readonly TimedObservedRaster[],
  cellSizeM: number,
  predictedArrivalMs: readonly (number | null)[],
  replayHorizonMs: number,
): ReplayScores {
  if (predicted.length !== observed.length || predicted.length === 0) throw new Error('predicted and observed snapshot counts must match and be non-zero');
  const perTimestamp: TimestampScore[] = [];
  for (let index = 0; index < observed.length; index++) {
    if (predicted[index].timestampMs !== observed[index].timestampMs) throw new Error('predicted and observed timestamps must align exactly');
    perTimestamp.push({
      timestamp: new Date(observed[index].timestampMs).toISOString(),
      iou: intersectionOverUnion(predicted[index].raster, observed[index].raster),
      symmetricMeanBoundaryDistanceM: symmetricMeanBoundaryDistanceM(predicted[index].raster, observed[index].raster, cellSizeM),
    });
  }
  const macroIou = perTimestamp.reduce((sum, score) => sum + score.iou, 0) / perTimestamp.length;
  const macroSymmetricMeanBoundaryDistanceM = perTimestamp.reduce((sum, score) => sum + score.symmetricMeanBoundaryDistanceM, 0) / perTimestamp.length;
  const arrival: ArrivalScore = scoreIntervalCensoredArrival(observed, predictedArrivalMs, replayHorizonMs);
  return { perTimestamp, macroIou, macroSymmetricMeanBoundaryDistanceM, arrival };
}
