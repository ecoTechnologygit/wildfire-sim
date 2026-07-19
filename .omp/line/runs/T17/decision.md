# T17 decision log (PARTIAL — see handoff.md for what remains)

## Scope actually delivered

1. **Ring versioning** (`crown.ts` CrownEventRing, `spotting.ts` EmberEventRing): each ring
   now carries a monotonic `version` counter bumped on `push`/`clear`, plus a `snapshot()`
   method that reuses the previously materialized array whenever the version hasn't
   changed since the last call. `store.ts`'s `publishState` and `onTick` now call
   `.snapshot()` instead of `.entries()`, giving zustand a stable array identity on
   quiet ticks and a fresh one exactly when ring content changed. `entries()` itself is
   untouched (still always-allocating) — existing tests that call `.entries()` directly
   keep their exact semantics.

2. **Instance-held InfluenceContext** (`engine.ts`): `step()` no longer allocates a new
   `{grid, env, tick, windTowardE, windTowardN}` object every call. A single `this.ctx`
   is constructed once and its mutable fields (`tick`, `windTowardE`, `windTowardN`) are
   overwritten at the top of every `step()`; `env` is a stable reference to the
   already-reused `this.localEnv`.

   **Critical, non-obvious finding**: giving `ctx` an *enumerable* own data property (or
   even an *enumerable* getter) that resolves to `this.grid` — i.e. a second reachable
   path to the SimGrid's typed arrays from a long-lived object — reproducibly regressed
   specific vitest specs (`storeWeather.test.ts`, `storePortableImport.test.ts`) from
   ~400ms to 7-9s (consistently hitting the 5000ms test timeout), confirmed via
   `--trace-gc`: a sustained scavenge storm growing old-space from ~50MB to ~230MB.
   A raw, non-mocked, non-vitest benchmark (`node scripts/run.mjs`) of the exact same
   engine code showed **no** regression (7ms construct, 2.8ms/50 steps) — this is a
   vitest/mock/module-transform-specific pathology, not a real V8 or production
   performance issue (isolated by bisection: any *enumerable* extra reference to `this.grid`
   held on any other instance field reproduces it; a small object — e.g. `this.localEnv`
   — held the same way does not; a *non-enumerable* accessor for `grid` does not).
   The shipped fix: `ctx.grid` is defined via `Object.defineProperty(this.ctx, 'grid', {
   get: () => this.grid })` with `enumerable` left at its default (`false`). This gives
   `ctx.grid` byte-identical read behavior to a stored property (used by
   `registry.combined`/`combinedLanding`/factor `influence` implementations, none of
   which enumerate `ctx`'s keys) while avoiding whatever enumerable-property walk in this
   test toolchain was pathological. Documented here because it is completely
   non-obvious and the natural "fix" (dropping `enumerable: true`, which looks like an
   oversight) is in fact load-bearing.

3. **Ember RNG reuse** (`rng.ts` `MulberrySequence`, `engine.ts`): the per-source
   `mulberry32(seed)` closure allocated once per eligible spotting source per tick is
   replaced by one instance-held `MulberrySequence` (`reseed(seed)` + a stable bound
   `next: Rng` created once in its constructor). `reseed` only mutates a private `a`
   field; `next()` runs the exact same four `mulberry32` lines. Byte-identical sequence
   per source, zero allocation.

4. **Changed-cells contract** (`engine.ts`): `ignitedCells` (backed by the existing
   `proposalTargets` buffer — already exact: a target is only pushed once per tick and
   its `Fuel` state can't change before the commit loop reaches it) and `retiredCells`
   (a new reusable `retiredCellsBuf`, pushed to inside the existing burnout commit loop)
   are exposed as live views with the same "valid until next step()" contract as
   `burningCells`. Both are reset (`.length = 0`) at the top of `step()`, before the
   early-return-on-empty-frontier path, so a no-op tick correctly reports empty lists.

## Verification actually run

- `npx tsc --noEmit`: clean.
- `npx vitest run src/engine/__tests__ src/state`: **51 files / 394 tests, all green**,
  including the byte-identity/determinism suites (`spottingEngine.test.ts`,
  `crownEngine.test.ts`) and every existing store test — unchanged pass, confirming the
  ring-snapshot and ctx/RNG reuse are behavior-preserving.

## NOT delivered in this session (see handoff.md)

- The fireLayer.ts GPU-side age / data-texel renderer redesign, its parity/upload tests,
  and the browser smoke.
- The committed benchmark script and its before/after numbers.
- New unit tests for: ring-version-gating, ctx-field-overwrite, ignitedCells/retiredCells
  exactness (the implementations exist and pass the FULL existing suite unchanged, but
  have no dedicated new assertions yet).
