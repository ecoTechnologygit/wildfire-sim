import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const view = vi.hoisted(() => ({
  state: {
    running: false,
    speedTps: 10,
    minutesPerTick: 1,
    engineStatus: 'loading' as 'loading' | 'ready' | 'error',
    toggleRun: vi.fn(),
    stepOnce: vi.fn(),
    resetFires: vi.fn(),
    setSpeed: vi.fn(),
  },
}));

vi.mock('../../state/store', () => ({
  useSimStore: (selector: (state: typeof view.state) => unknown) => selector(view.state),
}));

import { PlaybackBar } from '../PlaybackBar';

describe('playback readiness controls', () => {
  it('disables run and step with a concrete loading explanation', () => {
    view.state.engineStatus = 'loading';
    const markup = renderToStaticMarkup(createElement(PlaybackBar));
    expect(markup.match(/disabled=""/g)).toHaveLength(2);
    expect(markup).toContain('Simulation inputs are loading');
  });

  it('enables run and step only when the complete engine is ready', () => {
    view.state.engineStatus = 'ready';
    const markup = renderToStaticMarkup(createElement(PlaybackBar));
    expect(markup).not.toContain('disabled=""');
    expect(markup).toContain('Run (Space)');
    expect(markup).toContain('Step one tick (S)');
  });
});
