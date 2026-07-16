# T8 decision

T8 separates a private preparation generation from the published engine. Provider callbacks are scoped to the private generation and publication waits for provider settlement plus a complete hash manifest. The previously published engine remains the renderer's source while marked superseded, so it cannot be replaced by a partial raster or mutated by a stale completion.

Recovery deliberately does not reuse a failed/private engine. Live retry constructs a fresh live-only generation. Offline retry constructs a distinct generation from an explicitly saved complete profile and validates all six typed artifacts, hashes, byte lengths, exact geometry/configuration, seed, tuning, factor choices, environment, and spotting selection before installation.

A complete profile owns raw provider-result arrays rather than relying on the older moisture-byte cache. The cache remains inspectable but cannot create a runnable engine. This avoids mixing a retained moisture input with newly fetched or synthetic terrain/fuel/EVT data. LANDFIRE now fails the private live generation rather than writing a synthetic fallback.

The tradeoff is that a profile captures a constant selected environment sample; dynamic weather-field replay is not represented as a complete profile and therefore cannot be selected as offline fallback. This is intentionally fail-closed rather than claiming a current or synthetic weather field.