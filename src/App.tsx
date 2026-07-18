import { useEffect } from 'react';
import { MapView } from './ui/MapView';
import { StatusBar } from './ui/StatusBar';
import { PlaybackBar } from './ui/PlaybackBar';
import { EnsembleBar } from './ui/EnsembleBar';
import { DetectionsBar } from './ui/DetectionsBar';
import { Legend } from './ui/Legend';
import { SimulationPanel } from './ui/panels/SimulationPanel';
import { EnvironmentPanel } from './ui/panels/EnvironmentPanel';
import { FactorsPanel } from './ui/panels/FactorsPanel';
import { CrownDiagnosticsPanel } from './ui/panels/CrownDiagnosticsPanel';
import { useSimStore } from './state/store';

export function App() {
  const untouched = useSimStore((s) => s.stats.burningCount + s.stats.burnedCount === 0);
  const engineStatus = useSimStore((s) => s.engineStatus);
  const engineDetail = useSimStore((s) => s.engineDetail);
  const mode = useSimStore((s) => s.mode);
  const ensembleIgnitionCount = useSimStore((s) => s.ensembleIgnitionCells.length);
  const detectionCandidateCount = useSimStore((s) => s.detectionCandidates.length);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName ?? '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON') return;
      const st = useSimStore.getState();
      // Live hotkeys are app-global but must not fire while a dedicated mode (Ensemble/Detections) is active.
      if (st.mode !== 'live') return;
      if (e.code === 'Space') {
        e.preventDefault();
        st.toggleRun();
      } else if (e.key === 's' || e.key === 'S') {
        st.stepOnce();
      } else if (e.key === 'r' || e.key === 'R') {
        st.resetFires();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className={`app${mode === 'live' ? '' : ` app-${mode}`}`}>
      <StatusBar />
      <div className="app-body">
        <div className="map-stage">
          <MapView />
          {mode === 'live' && untouched && (
            <div className="hint">
              <span className="hint-key">{engineStatus === 'ready' ? 'CLICK MAP TO IGNITE' : `MODEL INPUTS ${engineStatus.toUpperCase()}`}</span>
              <span className="hint-sub">{engineStatus === 'ready' ? 'SPACE RUN · S STEP · R RESET' : engineDetail}</span>
            </div>
          )}
          {mode === 'ensemble' && ensembleIgnitionCount === 0 && (
            <div className="hint">
              <span className="hint-key">CLICK MAP TO PLACE IGNITION MARKERS</span>
              <span className="hint-sub">SET HORIZON &amp; MEMBERS · THEN RUN</span>
            </div>
          )}
          {mode === 'detections' && detectionCandidateCount === 0 && (
            <div className="hint">
              <span className="hint-key">IMPORT A FIRMS ACTIVE-FIRE CSV</span>
              <span className="hint-sub">KEYLESS FILE-IMPORT · REVIEW &amp; CONFIRM TICK-0 IGNITIONS</span>
            </div>
          )}
          {mode === 'ensemble' ? <EnsembleBar /> : mode === 'detections' ? <DetectionsBar /> : <PlaybackBar />}
          <Legend />
        </div>
        <aside className="rail">
          <SimulationPanel />
          <CrownDiagnosticsPanel />
          <EnvironmentPanel />
          <FactorsPanel />
        </aside>
      </div>
    </div>
  );
}
