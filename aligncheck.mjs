import { fromArrayBuffer } from 'geotiff';

const M = 111_320;
const center = { lat: 39.762, lng: -121.605 };
const spanM = 12_000;
const latSpan = spanM / M;
const lngSpan = spanM / (M * Math.cos((center.lat * Math.PI) / 180));
const bbox = {
  west: center.lng - lngSpan / 2, east: center.lng + lngSpan / 2,
  south: center.lat - latSpan / 2, north: center.lat + latSpan / 2,
};
const cols = 400, rows = 400;
const url = `https://lfps.usgs.gov/arcgis/rest/services/Landfire_LF2024/LF2024_FBFM40_CONUS/ImageServer/exportImage?bbox=${bbox.west},${bbox.south},${bbox.east},${bbox.north}&bboxSR=4326&imageSR=4326&size=${cols},${rows}&format=tiff&pixelType=S16&interpolation=RSP_NearestNeighbor&f=image`;
const res = await fetch(url);
const tiff = await fromArrayBuffer(await res.arrayBuffer());
const img = await tiff.getImage();

// 1. Does the returned georeferencing match the REQUESTED bbox?
const [minX, minY, maxX, maxY] = img.getBoundingBox();
const err = {
  west: (minX - bbox.west) * M * Math.cos(center.lat * Math.PI / 180),
  east: (maxX - bbox.east) * M * Math.cos(center.lat * Math.PI / 180),
  south: (minY - bbox.south) * M,
  north: (maxY - bbox.north) * M,
};
console.log('returned-vs-requested bbox error (meters):',
  Object.fromEntries(Object.entries(err).map(([k, v]) => [k, v.toFixed(2)])));
console.log('pixel scale (deg):', img.getResolution().slice(0, 2), 'size:', img.getWidth(), 'x', img.getHeight());

// 2. Ground-truth probes at known real-world features
const [data] = await img.readRasters();
const cellAt = (lat, lng) => {
  const c = Math.min(cols - 1, Math.floor(((lng - bbox.west) / (bbox.east - bbox.west)) * cols));
  const r = Math.min(rows - 1, Math.floor(((bbox.north - lat) / (bbox.north - bbox.south)) * rows));
  return data[r * cols + c];
};
const probes = [
  ['Downtown Paradise (Skyway x Pearson)', 39.7546, -121.6089, [91]],
  ['Paradise town center-north (Skyway x Bille)', 39.7702, -121.6180, [91]],
  ['Forest NE corner (Sierra slope)', 39.8100, -121.5450, [161,162,163,164,165,181,182,183,184,185,186,187,188,189,141,142,143,144,145,146,147,148,149]],
  ['Grass/oak SW corner (Durham-Pentz area)', 39.7150, -121.6650, [101,102,103,104,121,122,141,142,145]],
];
for (const [name, lat, lng, expected] of probes) {
  const code = cellAt(lat, lng);
  console.log(`${expected.includes(code) ? 'OK  ' : 'MISS'} ${name}: code=${code}`);
}

// 3. Urban concentration: urban cells centroid should sit on Paradise (39.75-39.77, -121.63..-121.59)
let n = 0, latSum = 0, lngSum = 0;
for (let r = 0; r < rows; r++) {
  for (let c = 0; c < cols; c++) {
    if (data[r * cols + c] === 91) {
      n++;
      latSum += bbox.north - ((r + 0.5) / rows) * (bbox.north - bbox.south);
      lngSum += bbox.west + ((c + 0.5) / cols) * (bbox.east - bbox.west);
    }
  }
}
console.log(`urban cells: ${n} (${(100 * n / (rows * cols)).toFixed(1)}%), centroid: ${(latSum / n).toFixed(4)}, ${(lngSum / n).toFixed(4)} (Paradise town hall: 39.7596, -121.6219)`);
