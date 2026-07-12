import { useSimStore } from '../state/store';
import { formatHa, formatSimTime } from './format';

export function StatusBar() {
  const stats = useSimStore((s) => s.stats);
  const risk = useSimStore((s) => s.risk);
  const weatherSampleLabel = useSimStore((s) => s.weatherSampleLabel);
  const running = useSimStore((s) => s.running);

  return (
    <header className="statusbar">
      <div className="wordmark-block">
        <div className="wordmark">
          <span className="wordmark-flame">▲</span> EMBERLINE
        </div>
        <div className="wordmark-sub">WILDFIRE SPREAD SIMULATION FRAMEWORK · v0.1</div>
      </div>

      <div className="metric">
        <span className="metric-label">
          <span className={`live-dot${running ? ' running' : ''}`} /> SIM TIME
        </span>
        <span className="metric-value">T+{formatSimTime(stats.simMinutes)}</span>
      </div>
      <div className="metric">
        <span className="metric-label">TICK</span>
        <span className="metric-value">{String(stats.tick).padStart(5, '0')}</span>
      </div>
      <div className="metric">
        <span className="metric-label">ACTIVE FRONT</span>
        <span className="metric-value metric-ember">{stats.burningCount.toLocaleString('en-US')}</span>
      </div>
      <div className="metric">
        <span className="metric-label">FOOTPRINT</span>
        <span className="metric-value">{formatHa(stats.footprintHa)} HA</span>
      </div>

      <div className="statusbar-spacer" />

      <div className="metric metric-risk" title="Heuristic composite of wind, dryness and heat — not an official fire danger rating">
        <span className="metric-label">CONVERGENCE RISK · {weatherSampleLabel}</span>
        <span className={`risk-chip risk-${risk.band.toLowerCase()}`}>
          {risk.score} · {risk.band}
        </span>
      </div>
    </header>
  );
}
