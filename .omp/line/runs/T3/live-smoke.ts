import { bboxFromCenter, gridConfigFromBBox, SimGrid } from '../../../../src/engine/grid';
import { fetch3depElevation } from '../../../../src/engine/data/usgs3dep';
import { fromArrayBuffer } from 'geotiff';

const originalFetch = globalThis.fetch;
let http = { status: 0, contentType: '', endpoint: '' };
let affineTags: Record<string, unknown> = {};
globalThis.fetch = async (input, init) => {
  const response = await originalFetch(input, init);
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  http = {
    status: response.status,
    contentType: response.headers.get('content-type') ?? '',
    endpoint: `${url.origin}${url.pathname}`,
  };
  const image = await (await fromArrayBuffer(await response.clone().arrayBuffer())).getImage();
  const directory = image.getFileDirectory();
  affineTags = Object.fromEntries(
    ['ModelTiepoint', 'ModelPixelScale', 'ModelTransformation']
      .filter((name) => directory.hasTag(name))
      .map((name) => [name, directory.getValue(name)]),
  );
  return response;
};

const grid = new SimGrid(gridConfigFromBBox(bboxFromCenter(39.762, -121.605, 12_000), 1409));
const result = await fetch3depElevation(grid);
const center = ((grid.rows / 2) | 0) * grid.cols + ((grid.cols / 2) | 0);
console.log(JSON.stringify({
  affineTags,
  http,
  requestSize: [result.request.width, result.request.height],
  outputSize: [result.raster.width, result.raster.height],
  requestedExtent: result.request.extent,
  returnedExtent: {
    west: result.raster.west,
    south: result.raster.south,
    east: result.raster.east,
    north: result.raster.north,
  },
  coverage: `${result.samples.validCells}/${grid.size}`,
  minM: result.samples.minM,
  maxM: result.samples.maxM,
  centerElevationM: result.samples.values[center],
}, null, 2));
