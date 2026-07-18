import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const view = vi.hoisted(() => ({
  state: {
    mode: 'live' as const,
    detectionCandidates: [] as unknown[],
    gridInfo: { rows: 2, cols: 3, cellSizeM: 30, seed: 1 },
    spreadScale: 1,
    spreadScaleOrigin: { kind: 'literature' } as { kind: 'literature' } | { kind: 'fitted'; manifestId: string } | { kind: 'manual' },
    fuelData: { mode: 'live', detail: 'LANDFIRE ready' },
    elevationData: { mode: 'ready', detail: '3DEP ready' },
    moistureData: { mode: 'ready', detail: 'REPLAY retained inputs', replay: true, gridMetValidDayMs: undefined as number | undefined, gridMetAgeMs: undefined as number | undefined },
    moistureLivePolicy: 'verified' as 'verified' | 'degraded',
    moistureSnapshots: [],
    setSpreadScale: vi.fn(),
    rerollSeed: vi.fn(),
    captureViewArea: vi.fn(),
    refreshMoistureSnapshots: vi.fn(),
    replayMoistureSnapshot: vi.fn(),
    deleteMoistureSnapshot: vi.fn(),
    setMoistureLivePolicy: vi.fn(),
  },
}));
vi.mock('../../state/store', () => ({ useSimStore: (selector: (state: typeof view.state) => unknown) => selector(view.state) }));
import { SimulationPanel } from '../panels/SimulationPanel';

function render(): string {
  return renderToStaticMarkup(createElement(SimulationPanel));
}

describe('T15 SimulationPanel: ROS scale provenance badge', () => {
  it('renders LITERATURE for the literature-default origin', () => {
    view.state.spreadScaleOrigin = { kind: 'literature' };
    expect(render()).toContain('LITERATURE');
  });

  it('renders FITTED·<manifest-id> for an adopted fitted manifest, truncated with the id visible', () => {
    view.state.spreadScaleOrigin = { kind: 'fitted', manifestId: 'cal1-0123456789abcdef01234567' };
    const markup = render();
    expect(markup).toContain('FITTED·cal1-012345');
    expect(markup).toContain('cal1-0123456789abcdef01234567'); // full id present in the tooltip
  });

  it('renders MANUAL after the operator moves the slider (manual origin)', () => {
    view.state.spreadScaleOrigin = { kind: 'manual' };
    const markup = render();
    expect(markup).toContain('MANUAL');
    expect(markup).not.toContain('LITERATURE');
  });
});
