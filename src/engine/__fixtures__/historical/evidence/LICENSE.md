# Historical replay fixture license evidence

## Progression truth: USGS GeoMAC fire perimeter archive

The observed fire-progression geometries committed under `hirz-2018/raw/` and
`delta-2018/raw/` are byte-exact copies of per-incident, per-timestamp perimeter
shapefile zips originally published by the USGS GeoMAC service at
`https://rmgsc.cr.usgs.gov/outgoing/GeoMAC/2018_fire_data/California/`.

- **Public-domain basis**: GeoMAC perimeter data is a USGS product — a work of the
  United States Government (17 U.S.C. § 105).
- **Explicit constraint statement**: the official GeoMAC FGDC metadata
  (`perimeters_dd83_METADATA.htm`, contact `geomac@usgs.gov`) declares
  `Access_Constraints: None` and `Use_Constraints: None`. The committed capture
  `evidence/perimeters_dd83_METADATA.htm` (sha256
  `26854845c4ed80993ac4afeee42e6d758bdf94e0002fbc8485608961778d6a0f`) was taken
  byte-exact from
  <https://web.archive.org/web/20161214205227id_/https://rmgsc.cr.usgs.gov/outgoing/GeoMAC/historic_fire_data/perimeters_dd83_METADATA.htm>.
- **Archive identification**: USGS ScienceBase item `5d810421e4b0c4f70d053c32`
  ("GeoMAC Downloadable Fire Perimeters").
- **Acquisition**: rmgsc.cr.usgs.gov is decommissioned; every committed zip was
  fetched from a Wayback Machine `id_` (unmodified-bytes) capture. Per-artifact
  original URL, exact capture URL, byte size, SHA-256, and acquisition time are
  recorded in `evidence/acquisition.json` and in each fixture manifest.
- **Timestamp convention**: GeoMAC filename times equal the `perDatTime`
  attribute in each shapefile's DBF, declared Etc/UTC. Both are recorded per
  observation in the manifests.

## Engine inputs

- **USGS 3DEP elevation** — US Government work, public domain
  (<https://www.usgs.gov/3d-elevation-program>).
- **LANDFIRE LF2016 FBFM40** — US Government work, public domain
  (<https://landfire.gov/data/policies>). The pre-fire LF2016 vintage is
  mandatory: later vintages encode the 2018 burn scars being predicted.
- **gridMET dead fuel moisture** — public domain (CC0), University of California
  Merced / Northwest Knowledge Network (<https://www.climatologylab.org/gridmet.html>).
- **Open-Meteo ERA5 archive weather** — CC-BY-4.0. Attribution: weather data by
  Open-Meteo.com (<https://open-meteo.com/>), based on Copernicus ERA5 reanalysis.
