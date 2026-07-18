import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { ParameterOrigin } from '../../engine/calibration/provenance';

interface TestFactorView {
  id: string; label: string; description: string; sourceName: string; sourceMode: string;
  enabled: boolean; weight: number; origin: ParameterOrigin;
}

const view = vi.hoisted(() => ({
  state: {
    factors: [] as TestFactorView[],
    fuelData: { mode: 'live', detail: 'LANDFIRE ready' },
    setFactorEnabled: vi.fn(),
    setFactorWeight: vi.fn(),
  },
}));
vi.mock('../../state/store', () => ({ useSimStore: (selector: (state: typeof view.state) => unknown) => selector(view.state) }));
import { FactorsPanel } from '../panels/FactorsPanel';

function factor(id: string, origin: ParameterOrigin): TestFactorView {
  return { id, label: id, description: 'test factor', sourceName: 'test', sourceMode: 'synthetic', enabled: true, weight: 0.5, origin };
}

describe('T15 FactorsPanel: per-weight provenance badge', () => {
  it('renders LITERATURE for a literature-default factor weight', () => {
    view.state.factors = [factor('wind', { kind: 'literature' })];
    expect(renderToStaticMarkup(createElement(FactorsPanel))).toContain('LITERATURE');
  });

  it('renders FITTED·<manifest-id> for an adopted fitted factor weight', () => {
    view.state.factors = [factor('wind', { kind: 'fitted', manifestId: 'cal1-abcdefabcdefabcdefabcdef' })];
    const markup = renderToStaticMarkup(createElement(FactorsPanel));
    expect(markup).toContain('FITTED·cal1-abcdef');
  });

  it('renders MANUAL after an operator moves that factor\'s weight slider', () => {
    view.state.factors = [factor('wind', { kind: 'manual' })];
    expect(renderToStaticMarkup(createElement(FactorsPanel))).toContain('MANUAL');
  });

  it('badges each factor independently — one literature, one fitted, one manual, side by side', () => {
    view.state.factors = [
      factor('wind', { kind: 'literature' }),
      factor('slope', { kind: 'fitted', manifestId: 'cal1-111111111111111111111111' }),
      factor('fuel', { kind: 'manual' }),
    ];
    const markup = renderToStaticMarkup(createElement(FactorsPanel));
    expect(markup).toContain('LITERATURE');
    expect(markup).toContain('FITTED·cal1-111111');
    expect(markup).toContain('MANUAL');
  });
});
