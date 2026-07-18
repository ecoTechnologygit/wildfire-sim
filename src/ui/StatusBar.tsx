import { useSimStore } from '../state/store';
import { formatHa, formatSimTime } from './format';
import { FBFM40_ALBINI_APPROXIMATION_DISCLOSURE } from '../engine/spotting';
import { CROWN_INITIATION_DISCLOSURE, CROWN_MIXED_VINTAGE_PROVENANCE } from '../engine/crown';
const UNAVAILABLE_SPOTTING = { mode: 'unavailable' as const, detail: 'LF2024 EVT eligibility unavailable' };
import { WIND_FIELD_DISCLOSURE } from '../engine/data/windField';

export function StatusBar() {
  const mode = useSimStore((s) => s.mode);
  const enterEnsembleMode = useSimStore((s) => s.enterEnsembleMode);
  const exitEnsembleMode = useSimStore((s) => s.exitEnsembleMode);
  const enterDetectionsMode = useSimStore((s) => s.enterDetectionsMode);
  const exitDetectionsMode = useSimStore((s) => s.exitDetectionsMode);
  const stats = useSimStore((s) => s.stats);
  const risk = useSimStore((s) => s.risk);
  const windFieldStatus = useSimStore((s) => s.windFieldStatus ?? 'raw-nbm');
  const windFieldDetail = useSimStore((s) => s.windFieldDetail ?? 'Raw NBM comparison-only; terrain-solved mode unavailable until complete validated import.');
  const weatherSampleLabel = useSimStore((s) => s.weatherSampleLabel);
  const running = useSimStore((s) => s.running);
  const engineStatus = useSimStore((s) => s.engineStatus);
  const engineDetail = useSimStore((s) => s.engineDetail);
  const elevationData = useSimStore((s) => s.elevationData);
  const retryElevation = useSimStore((s) => s.retryElevation);
  const moistureData = useSimStore((s) => s.moistureData);
  const moistureLabel = moistureData?.replay
    ? `REPLAY · CURRENT-AGE EXEMPT · ORIGINAL ${moistureData.livePolicy?.toUpperCase() ?? 'VERIFIED'} LIVE POLICY`
    : moistureData?.livePolicy === 'degraded'
      ? `DEGRADED LIVE · GRIDMET ≤${(moistureData.gridMetFreshnessLimitMs ?? 0) / 3_600_000}H · NOT FOR OPERATIONAL DECISIONS`
      : `VERIFIED LIVE ${moistureData?.mode === 'ready' ? '· FRESH' : `· ${moistureData?.mode.toUpperCase()}`}`;
  const spottingEnabled = useSimStore((s) => s.spottingEnabled ?? false);
  const spottingData = useSimStore((s) => s.spottingData ?? UNAVAILABLE_SPOTTING);
  const spottingAlbiniApproximationDisclosure = useSimStore((s) => s.spottingAlbiniApproximationDisclosure ?? FBFM40_ALBINI_APPROXIMATION_DISCLOSURE);
  const crownData = useSimStore((s) => s.crownData) ?? { mode: 'unavailable' as const, detail: 'LF2022 CBH unavailable', coveredBurnableCells: 0 };

  return (
    <header className="statusbar">
      <div className="wordmark-block">
        <div className="wordmark">
          <span className="wordmark-flame">▲</span> EMBERLINE
        </div>
        <div className="wordmark-sub">WILDFIRE SPREAD SIMULATION FRAMEWORK · v0.1</div>
      </div>

      <div className="mode-toggle" role="group" aria-label="Simulation mode">
        <button
          type="button"
          className={`mode-toggle-btn${mode === 'live' ? ' is-active' : ''}`}
          onClick={() => { if (mode === 'ensemble') exitEnsembleMode(); else if (mode === 'detections') exitDetectionsMode(); }}
          disabled={mode === 'live'}
        >
          LIVE
        </button>
        <button
          type="button"
          className={`mode-toggle-btn${mode === 'ensemble' ? ' is-active' : ''}`}
          onClick={enterEnsembleMode}
          disabled={mode === 'ensemble' || engineStatus !== 'ready'}
          title={engineStatus !== 'ready' ? 'Ensemble mode requires a complete published generation' : 'Run N deterministic members against a frozen scenario'}
        >
          ENSEMBLE
        </button>
        <button
          type="button"
          className={`mode-toggle-btn${mode === 'detections' ? ' is-active' : ''}`}
          onClick={enterDetectionsMode}
          disabled={mode === 'detections' || engineStatus !== 'ready'}
          title={engineStatus !== 'ready' ? 'Detections mode requires a complete published generation' : 'Import a FIRMS active-fire CSV and review candidate ignitions'}
        >
          DETECTIONS
        </button>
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

      <div className="metric metric-inputs" title={`${engineDetail} · ${elevationData.detail}`}>
        <span className="metric-label">MODEL INPUTS · {engineStatus.toUpperCase()}</span>
        <span className={`metric-value input-${engineStatus}`}>3DEP {elevationData.mode.toUpperCase()}</span>
        {engineStatus === 'error' && (
          <button type="button" className="retry-inputs" onClick={retryElevation}>RETRY 3DEP</button>
        )}
      </div>
      {moistureData && (
        <div className="metric metric-inputs" title={moistureData.detail}>
          <span className="metric-label">DEAD-FUEL MOISTURE · {moistureData.mode.toUpperCase()}</span>
          <span className={`metric-value input-${moistureData.mode}`}>
            {moistureLabel}
            {moistureData.coveragePct == null ? ' · COVERAGE —' : ` · ${moistureData.coveragePct.toFixed(1)}% COVERAGE`}
            {moistureData.nbmValidHourMs == null ? ' · NBM VALID —' : ` · NBM VALID ${new Date(moistureData.nbmValidHourMs).toISOString()}`}
            {moistureData.nbmAgeMs == null ? ' · NBM AGE —' : ` · NBM AGE ${(moistureData.nbmAgeMs / 3600000).toFixed(1)}H`}
            {moistureData.gridMetValidDayMs == null ? ' · GRIDMET VALID —' : ` · GRIDMET VALID ${new Date(moistureData.gridMetValidDayMs).toISOString()}`}
            {moistureData.gridMetAgeMs == null ? ' · GRIDMET AGE —' : ` · GRIDMET AGE ${(moistureData.gridMetAgeMs / 3600000).toFixed(1)}H`}
          </span>
          {moistureData.snapshotId && <span className="metric-label">SNAPSHOT {moistureData.snapshotId}</span>}
        </div>
      )}
      <div className="metric metric-inputs" title={spottingData.detail}>
        <span className="metric-label">EMBER SPOTTING · {spottingEnabled ? 'ENABLED' : 'DISABLED'}</span>
        <span className={`metric-value input-${spottingData.mode}`}>
          LF2024 EVT {spottingData.mode.toUpperCase()} · GROUP-LEVEL ELIGIBILITY · RESEARCH-ONLY · SPHERICAL-PROXY · {spottingAlbiniApproximationDisclosure}
        </span>
      </div>
      <div className="metric metric-inputs" title={crownData.detail}>
        <span className="metric-label">CROWN INITIATION · {crownData.mode.toUpperCase()}</span>
        <span className={`metric-value input-${crownData.mode}`}>
          LF2022 CBH · {CROWN_MIXED_VINTAGE_PROVENANCE} · {CROWN_INITIATION_DISCLOSURE}
        </span>
      </div>
      <div className="metric metric-inputs" title={windFieldDetail}>
        <span className="metric-label">WIND FIELD · {windFieldStatus.toUpperCase()}</span>
        <span className={`metric-value input-${windFieldStatus === 'error' ? 'error' : 'live'}`}>{windFieldDetail} · {WIND_FIELD_DISCLOSURE}</span>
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
