import { useSimStore } from '../state/store';
import { formatTickDuration } from './format';

function IconPlay() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden>
      <path d="M4 2 L13 8 L4 14 Z" fill="currentColor" />
    </svg>
  );
}

function IconPause() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden>
      <rect x="3" y="2" width="3.6" height="12" fill="currentColor" />
      <rect x="9.4" y="2" width="3.6" height="12" fill="currentColor" />
    </svg>
  );
}

function IconStep() {
  return (
    <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden>
      <path d="M2 2 L9 8 L2 14 Z" fill="currentColor" />
      <rect x="11" y="2" width="2.6" height="12" fill="currentColor" />
    </svg>
  );
}

function IconReset() {
  return (
    <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden>
      <path
        d="M8 2 A6 6 0 1 0 14 8"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      <path d="M14 2 L14 8 L8 8" fill="none" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  );
}

export function PlaybackBar() {
  const running = useSimStore((s) => s.running);
  const speedTps = useSimStore((s) => s.speedTps);
  const toggleRun = useSimStore((s) => s.toggleRun);
  const stepOnce = useSimStore((s) => s.stepOnce);
  const resetFires = useSimStore((s) => s.resetFires);
  const setSpeed = useSimStore((s) => s.setSpeed);
  const minutesPerTick = useSimStore((s) => s.minutesPerTick);
  const engineStatus = useSimStore((s) => s.engineStatus);
  const blockedReason = engineStatus === 'loading' ? 'Simulation inputs are loading' : 'Simulation inputs failed; retry elevation';
  const blocked = engineStatus !== 'ready';

  return (
    <div className="playbar">
      <button type="button" className="pb-btn" aria-label="Reset fires (R)" title="Reset fires (R)" onClick={resetFires}>
        <IconReset />
      </button>
      <button type="button" className="pb-btn" aria-label="Step one tick (S)" title={blocked ? blockedReason : 'Step one tick (S)'} disabled={blocked} onClick={stepOnce}>
        <IconStep />
      </button>
      <button
        type="button"
        className={`pb-btn pb-primary${running ? ' is-running' : ''}`}
        aria-label={blocked ? blockedReason : running ? 'Pause (Space)' : 'Run (Space)'}
        title={blocked ? blockedReason : running ? 'Pause (Space)' : 'Run (Space)'}
        disabled={blocked}
        onClick={toggleRun}
      >
        {running ? <IconPause /> : <IconPlay />}
      </button>
      <div className="pb-speed">
        <span className="pb-speed-head">
          <span>SPEED</span>
          <span className="pb-speed-value">×{speedTps} T/S</span>
        </span>
        <input
          type="range"
          min={1}
          max={40}
          step={1}
          value={speedTps}
          aria-label="Simulation speed, ticks per second"
          onChange={(e) => setSpeed(Number(e.target.value))}
        />
      </div>
      <span className="pb-note">1 TICK = {formatTickDuration(minutesPerTick)}</span>
    </div>
  );
}
