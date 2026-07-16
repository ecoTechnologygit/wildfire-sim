import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const view = vi.hoisted(() => ({
  state: {
    crownData: { mode: 'ready' as 'ready' | 'loading' | 'unavailable', detail: 'LF2022 CBH · 30 m native', coveredBurnableCells: 64 },
    crownEvents: Array.from({ length: 10 }, (_, sourceCell) => ({
      tick: sourceCell,
      sourceCell,
      canopyBaseHeightM: 5,
      byramIntensityMWPerM: .25,
      criticalIntensityKWPerM: .01118,
      reason: sourceCell % 2 === 0 ? 'surface-only' : 'crown-initiated',
      provenance: 'MIXED-VINTAGE · LF2022 CBH / LF2024 FUEL-VEGETATION',
    })),
  },
}));

vi.mock('../../state/store', () => ({
  useSimStore: (selector: (state: typeof view.state) => unknown) => selector(view.state),
}));

import { CrownDiagnosticsPanel } from '../panels/CrownDiagnosticsPanel';

describe('CrownDiagnosticsPanel', () => {
  it('prominently discloses initiation-only scope, mixed vintages, units, capacity, and a bounded newest-event view', () => {
    const markup = renderToStaticMarkup(createElement(CrownDiagnosticsPanel));
    expect(markup).toContain('INITIATION DIAGNOSTIC ONLY · NO CROWN SPREAD MODEL');
    expect(markup).toContain('MIXED-VINTAGE · LF2022 CBH / LF2024 FUEL-VEGETATION');
    expect(markup).toContain('Icrit_kW/m = (0.010 × CBH_m)^1.5');
    expect(markup).toContain('MW/M × 1,000 → KW/M');
    expect(markup).toContain('10 / 4,096 retained');
    expect(markup).toContain('SOURCE 9');
    expect(markup).toContain('SOURCE 2');
    expect(markup).not.toContain('SOURCE 1 ·');
    expect(markup).toContain('Van Wagner, C.E. (1977)');
  });

  it('surfaces fail-closed provider errors without hiding the mixed-vintage contract', () => {
    view.state.crownData = { mode: 'unavailable', detail: 'LF2022 CBH lacks complete coverage for 3 burnable cells', coveredBurnableCells: 0 };
    const markup = renderToStaticMarkup(createElement(CrownDiagnosticsPanel));
    expect(markup).toContain('UNAVAILABLE');
    expect(markup).toContain('lacks complete coverage for 3 burnable cells');
    expect(markup).toContain('MIXED-VINTAGE');
  });
});
