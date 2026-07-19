// T17 evidence-only benchmark (NOT CI-gated): large-front scenario, N ticks,
// reports ticks/s and a heap-delta proxy. Run via:
//   node scripts/run.mjs scripts/benchmark.ts [rows] [ticks]
//
// Deliberately uses ONLY the engine's pre-T17-stable public surface
// (constructor, ready, ignite, step, tick, burningCells) — no ignitedCells/
// retiredCells/crownChangedCells — so the exact same script can be run
// unmodified against the pre-T17 `main` engine.ts/crown.ts/spotting.ts for a
// true before/after comparison (see decision.md for the recorded numbers and
// the exact procedure used to produce them).
//
// Scope: the engine hot path (ring snapshots feed the store, not measured
// here directly; ctx reuse, inline ember RNG, and the commit loop itself
// are). The GPU renderer redesign is a browser-only concern (WebGL2,
// requestAnimationFrame) that cannot run under Node — its efficiency claim
// (upload volume scales with changes, not frontier) is proven by
// src/ui/__tests__/fireLayerUpload.test.ts instead, and its correctness by
// the Playwright e2e smoke (e2e/fire-layer.spec.ts).
import { SimulationEngine } from '../src/engine/engine.ts';
import { benchmarkDeadFuelMoisture, uniformElevation, uniformFuel } from '../src/engine/data/synthetic.ts';
import { ConstantEnvironmentField, FBFM, type BBox } from '../src/engine/types.ts';

const rows = Number(process.argv[3] ?? 300);
const cols = rows;
const ticks = Number(process.argv[4] ?? 150);

const bbox: BBox = { west: -121.6, south: 39.6, east: -121.0, north: 40.2 };
const DOUGLAS_FIR_EVT_CODE = 7018;

function buildEngine(): SimulationEngine {
  return new SimulationEngine({
    grid: { rows, cols, cellSizeM: 30, seed: 42, bbox },
    providers: {
      elevation: uniformElevation(800),
      fuel: uniformFuel(FBFM.GR2),
      deadFuelMoisture: benchmarkDeadFuelMoisture,
      spottingEligibility: {
        id: 'evt-benchmark-fixture',
        source: { name: 'Douglas-fir EVT benchmark fixture', mode: 'synthetic' },
        fill(grid) { grid.evt.fill(DOUGLAS_FIR_EVT_CODE); },
      },
    },
    factors: [],
    environmentField: new ConstantEnvironmentField({ windSpeedMps: 7, windFromDeg: 225, relHumidityPct: 20, airTempC: 32 }),
    spottingEnabled: true,
  });
}

async function main(): Promise<void> {
  const constructStart = performance.now();
  const engine = buildEngine();
  await engine.ready;
  await engine.spottingReady;
  const constructMs = performance.now() - constructStart;

  // A cluster of ignition points near center produces a genuinely large,
  // multi-directional front quickly rather than one slow-growing circle.
  const cr = rows >> 1;
  const cc = cols >> 1;
  let ignitedCount = 0;
  for (let dr = -2; dr <= 2; dr++) {
    for (let dc = -2; dc <= 2; dc++) {
      if (engine.ignite(cr + dr, cc + dc)) ignitedCount++;
    }
  }

  if (typeof global.gc === 'function') global.gc();
  const heapBefore = process.memoryUsage().heapUsed;

  // Mirrors store.ts's per-tick ring read: pre-T17 `main` only has
  // `entries()` (always allocates a fresh array); T17 added `snapshot()`
  // (reuses the previous array whenever the ring's version hasn't changed
  // since the last call). Feature-detecting lets this ONE script measure
  // the real store-facing behavior difference on both sides.
  const crownRing = engine.crownEvents as { snapshot?: () => unknown; entries: () => unknown };
  const emberRing = engine.emberEvents as { snapshot?: () => unknown; entries: () => unknown };
  const usesSnapshot = typeof crownRing.snapshot === 'function';
  let ringArraysMaterialized = 0;
  let lastCrownEntries: unknown = null;
  let lastEmberEntries: unknown = null;

  const stepStart = performance.now();
  let maxFrontier = 0;
  for (let t = 0; t < ticks; t++) {
    engine.step();
    const crownEntries = usesSnapshot ? crownRing.snapshot!() : crownRing.entries();
    const emberEntries = usesSnapshot ? emberRing.snapshot!() : emberRing.entries();
    if (crownEntries !== lastCrownEntries) { ringArraysMaterialized++; lastCrownEntries = crownEntries; }
    if (emberEntries !== lastEmberEntries) { ringArraysMaterialized++; lastEmberEntries = emberEntries; }
    if (engine.burningCells.length > maxFrontier) maxFrontier = engine.burningCells.length;
    if (engine.burningCells.length === 0) break;
  }
  const stepMs = performance.now() - stepStart;

  // Idle phase: the sim is PAUSED (no step() calls) but a UI store still
  // re-reads the rings repeatedly (re-renders, panel polling, etc.) — the
  // exact "quiet tick" scenario ring versioning targets. Materialization
  // count here should stay at 0 additional allocations with snapshot()
  // (identity-stable), vs. N more on pre-T17 `main`'s always-`entries()`.
  const idleRereads = 500;
  let idleArraysMaterialized = 0;
  for (let r = 0; r < idleRereads; r++) {
    const crownEntries = usesSnapshot ? crownRing.snapshot!() : crownRing.entries();
    const emberEntries = usesSnapshot ? emberRing.snapshot!() : emberRing.entries();
    if (crownEntries !== lastCrownEntries) { idleArraysMaterialized++; lastCrownEntries = crownEntries; }
    if (emberEntries !== lastEmberEntries) { idleArraysMaterialized++; lastEmberEntries = emberEntries; }
  }

  // No forced GC here on purpose: the whole point of the heap-delta proxy is
  // to see whether the hot loop above accumulated retained garbage. Forcing
  // a GC before this read would hide exactly the allocation pressure the
  // T17 card set out to eliminate; forcing one is only valid on the BEFORE
  // sample too (both runs below use the identical, unforced measurement).
  const heapAfter = process.memoryUsage().heapUsed;

  const ticksPerSecond = (ticks * 1000) / stepMs;
  const burnedCount = engine.stats().burnedCount;

  process.stdout.write(`${JSON.stringify({
    scenario: { rows, cols, cells: rows * cols, ignitedCount, ticksRequested: ticks },
    constructMs: Number(constructMs.toFixed(2)),
    stepMs: Number(stepMs.toFixed(2)),
    ticksPerSecond: Number(ticksPerSecond.toFixed(1)),
    maxFrontier,
    burnedCount,
    ringSnapshotAvailable: usesSnapshot,
    ringArraysMaterialized,
    idleRereads,
    idleArraysMaterialized,
    finalTick: engine.tick,
    heapUsedBeforeMB: Number((heapBefore / (1024 * 1024)).toFixed(2)),
    heapUsedAfterMB: Number((heapAfter / (1024 * 1024)).toFixed(2)),
    heapDeltaMB: Number(((heapAfter - heapBefore) / (1024 * 1024)).toFixed(2)),
    gcForcedBeforeSample: typeof global.gc === 'function',
  }, null, 2)}\n`);
}

await main();
