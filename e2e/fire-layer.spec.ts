import { test, expect, type Page } from '@playwright/test';

/**
 * T18 real-browser smoke: ignite -> run -> captureViewArea -> the rendered
 * fire raster tracks the new bbox. Covers the invariant the fake-GL unit
 * suite structurally cannot: a misprojected quad or stale texture only
 * shows up in an actual GPU/compositor render (see fireLayer.ts's own
 * design note on mercator->latitude reprojection). Excluded from `npm
 * test`; run via `npm run test:e2e`.
 *
 * Deterministic and network-free: the harness page (e2e/harness/) builds
 * its `SimulationEngine` from the repo's existing synthetic/offline
 * providers (`engine/data/synthetic.ts`) with a fixed seed — no live
 * USGS/LANDFIRE/gridMET calls, no external tiles.
 */

declare global {
  interface Window {
    __harness: {
      isReady(): boolean;
      tick(n?: number): void;
      gridCenterLngLat(): { lng: number; lat: number };
      cellCenterScreen(lng: number, lat: number): { x: number; y: number };
      stopCamera(): void;
      captureViewArea(): { west: number; south: number; east: number; north: number };
      readCanvasPixel(cssX: number, cssY: number): [number, number, number, number];
    };
  }
}

/** Sum of the warm channels (R+G) — the EMBER_RAMP fire palette is bright yellow/orange; the harness background is near-black (#0b0e11). Deliberately not asserting exact ramp bytes (T17's future parity concern). */
async function warmth(page: Page, x: number, y: number): Promise<number> {
  const [r, g] = await page.evaluate(([px, py]) => window.__harness.readCanvasPixel(px, py), [x, y] as const);
  return r + g;
}

async function settle(page: Page): Promise<void> {
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
}

test.describe('fire layer real-browser smoke', () => {
  test('ignite -> run -> captureViewArea: rendered raster follows the new bbox', async ({ page }) => {
    await page.goto('/e2e/harness/index.html');
    await page.waitForFunction(() => window.__harness?.isReady() === true);

    const centerA = await page.evaluate(() => window.__harness.gridCenterLngLat());
    const screenA = await page.evaluate((c) => window.__harness.cellCenterScreen(c.lng, c.lat), centerA);

    const beforeIgniteA = await warmth(page, screenA.x, screenA.y);

    await page.mouse.click(screenA.x, screenA.y);
    await settle(page);
    const afterIgniteA = await warmth(page, screenA.x, screenA.y);
    expect(afterIgniteA, 'a real map click on the ignition cell must render a bright fire pixel there').toBeGreaterThan(beforeIgniteA + 150);

    await page.evaluate(() => window.__harness.tick(4));
    await settle(page);

    // Real drag gesture: pan far enough that the two bboxes cannot overlap
    // at the ignition point.
    const viewport = page.viewportSize()!;
    await page.mouse.move(viewport.width / 2, viewport.height / 2);
    await page.mouse.down();
    await page.mouse.move(viewport.width / 2 - 320, viewport.height / 2 - 220, { steps: 12 });
    await page.mouse.up();
    await page.evaluate(() => window.__harness.stopCamera()); // cancel drag-release inertia before reading bounds
    await page.waitForTimeout(50);
    await settle(page);

    await page.evaluate(() => window.__harness.captureViewArea());
    await settle(page);

    const afterCaptureAtOldSpot = await warmth(page, screenA.x, screenA.y);
    expect(afterCaptureAtOldSpot, 'captureViewArea replaces the grid; the old fire pixel must not persist').toBeLessThan(afterIgniteA - 100);

    const centerB = await page.evaluate(() => window.__harness.gridCenterLngLat());
    const screenB = await page.evaluate((c) => window.__harness.cellCenterScreen(c.lng, c.lat), centerB);
    const beforeIgniteB = await warmth(page, screenB.x, screenB.y);

    await page.mouse.click(screenB.x, screenB.y);
    await settle(page);
    const afterIgniteB = await warmth(page, screenB.x, screenB.y);
    expect(afterIgniteB, 'the raster must track the new bbox: igniting the new grid center renders fire there').toBeGreaterThan(beforeIgniteB + 150);
  });
});
