# T2 decision

Open-Meteo multi-location responses are mapped to requested lattice slots exclusively by response array order, matching the provider contract. Returned latitude and longitude remain required metadata and are rejected unless they are finite and within inclusive WGS84 geographic ranges (`[-90, 90]`, `[-180, 180]`). The requested lattice is deliberately retained on `OpenMeteoForecastData` and remains the interpolation geometry.

This removes coordinate-nearest-neighbor matching, tolerance constants, uniqueness tracking, and ambiguity checks because model-grid snapping can legitimately move or duplicate returned coordinates. We rejected using returned coordinates as interpolation points: duplicates make that geometry degenerate and the provider contract promises order, not exact requested-coordinate echoes. No other response validation was changed; batch cardinality, 168-hour aligned timelines, current time, units, finite values, and weather ranges remain fail-closed.

The Environment panel places the concrete error in the alert's visible text beside the manual-control fallback rather than relying on tooltip-only disclosure.
