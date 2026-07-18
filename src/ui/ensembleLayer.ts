import maplibregl from 'maplibre-gl';
import type { BBox } from '../engine/types';
import type { ArrivalQuantile, EnsembleAggregate, EnsembleLayer as EnsembleLayerKind } from '../engine/ensemble/types';

const SOURCE_ID = 'ensemble-raster';
const LAYER_ID = 'ensemble-raster';
const MARKER_SOURCE_ID = 'ensemble-ignitions';
const MARKER_LAYER_ID = 'ensemble-ignitions';
const OPACITY = 0.82;

const MASKED_COLOR: readonly [number, number, number, number] = [40, 44, 52, 70];

/** P̂(cell) color ramp: transparent (never ignited) → amber → red (certain). */
function probabilityColor(p: number): readonly [number, number, number, number] {
  if (p <= 0) return [0, 0, 0, 0];
  const t = Math.min(1, p);
  return [255, Math.round(210 * (1 - t)), 40, Math.round(60 + 175 * t)];
}

/** Arrival-quantile color ramp: cool (early) → warm (late), normalized against the scenario horizon. */
function arrivalColor(ticks: number, horizonTicks: number): readonly [number, number, number, number] {
  const t = horizonTicks > 0 ? Math.min(1, Math.max(0, ticks / horizonTicks)) : 0;
  return [Math.round(60 + 195 * t), Math.round(180 * (1 - t)), Math.round(220 * (1 - t)), 210];
}

export function quantileTicks(aggregate: EnsembleAggregate, quantile: ArrivalQuantile): Int32Array {
  return quantile === 'p10' ? aggregate.arrivalP10Ticks : quantile === 'p90' ? aggregate.arrivalP90Ticks : aggregate.arrivalP50Ticks;
}

/**
 * Allocation-free CPU raster compositor for one ensemble aggregate layer.
 * `output` is an RGBA byte view (`Uint8Array` or `Uint8ClampedArray`, e.g.
 * `ImageData.data`) sized `cellCount * 4`; mirrors `fireLayer.ts`'s
 * `writeRasterCell` compositor, adapted to the aggregate's two layer kinds.
 */
export function writeEnsembleRasterCell(
  aggregate: EnsembleAggregate,
  index: number,
  layer: EnsembleLayerKind,
  quantile: ArrivalQuantile,
  horizonTicks: number,
  output: Uint8Array | Uint8ClampedArray,
): void {
  const o = index * 4;
  let r: number, g: number, b: number, a: number;
  if (layer === 'probability') {
    [r, g, b, a] = probabilityColor(aggregate.probabilityCounts[index]! / aggregate.memberCount);
  } else {
    const ticks = quantileTicks(aggregate, quantile)[index]!;
    [r, g, b, a] = ticks < 0 ? MASKED_COLOR : arrivalColor(ticks, horizonTicks);
  }
  output[o] = r; output[o + 1] = g; output[o + 2] = b; output[o + 3] = a;
}

/**
 * Full-repaint aggregate overlay: renders only on Run completion or a layer
 * switch (never per-tick, unlike `FireRasterLayer`), so a native MapLibre
 * `canvas` raster source — reprojected by MapLibre itself — is the right,
 * much simpler tool for this job.
 */
export class EnsembleRasterOverlay {
  private map: maplibregl.Map | null = null;
  private readonly canvas: HTMLCanvasElement = document.createElement('canvas');

  attach(map: maplibregl.Map): void {
    this.map = map;
  }

  detach(): void {
    this.clear();
    this.map = null;
  }

  private clear(): void {
    const map = this.map;
    if (!map) return;
    if (map.getLayer(LAYER_ID)) map.removeLayer(LAYER_ID);
    if (map.getSource(SOURCE_ID)) map.removeSource(SOURCE_ID);
  }

  render(bbox: BBox, rows: number, cols: number, aggregate: EnsembleAggregate | null, layer: EnsembleLayerKind, quantile: ArrivalQuantile, horizonTicks: number): void {
    const map = this.map;
    if (!map) return;
    this.clear();
    if (!aggregate) return;
    this.canvas.width = cols;
    this.canvas.height = rows;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    const image = ctx.createImageData(cols, rows);
    for (let i = 0; i < rows * cols; i++) writeEnsembleRasterCell(aggregate, i, layer, quantile, horizonTicks, image.data);
    ctx.putImageData(image, 0, 0);
    map.addSource(SOURCE_ID, {
      type: 'canvas',
      canvas: this.canvas,
      coordinates: [[bbox.west, bbox.north], [bbox.east, bbox.north], [bbox.east, bbox.south], [bbox.west, bbox.south]],
      animate: false,
    });
    map.addLayer({ id: LAYER_ID, type: 'raster', source: SOURCE_ID, paint: { 'raster-opacity': OPACITY, 'raster-resampling': 'nearest' } });
  }
}

/** Tick-0 scenario ignition markers — plain GeoJSON circles, native MapLibre styling. */
export function ignitionMarkersGeoJSON(centers: readonly { lng: number; lat: number }[]): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: centers.map((center) => ({
      type: 'Feature',
      properties: {},
      geometry: { type: 'Point', coordinates: [center.lng, center.lat] },
    })),
  };
}

export function ensureIgnitionMarkerLayer(map: maplibregl.Map): void {
  if (!map.getSource(MARKER_SOURCE_ID)) {
    map.addSource(MARKER_SOURCE_ID, { type: 'geojson', data: ignitionMarkersGeoJSON([]) });
  }
  if (!map.getLayer(MARKER_LAYER_ID)) {
    map.addLayer({
      id: MARKER_LAYER_ID,
      type: 'circle',
      source: MARKER_SOURCE_ID,
      paint: {
        'circle-radius': 5,
        'circle-color': '#ff5a1f',
        'circle-stroke-color': '#fff4e6',
        'circle-stroke-width': 1.5,
      },
    });
  }
}

export function setIgnitionMarkers(map: maplibregl.Map, centers: readonly { lng: number; lat: number }[]): void {
  const source = map.getSource(MARKER_SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
  source?.setData(ignitionMarkersGeoJSON(centers));
}

export function removeIgnitionMarkerLayer(map: maplibregl.Map): void {
  if (map.getLayer(MARKER_LAYER_ID)) map.removeLayer(MARKER_LAYER_ID);
  if (map.getSource(MARKER_SOURCE_ID)) map.removeSource(MARKER_SOURCE_ID);
}
