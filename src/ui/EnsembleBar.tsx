import { useSimStore } from '../state/store';
import { MEMBER_COUNT_PRESETS } from '../engine/ensemble/horizon';
import type { ArrivalQuantile } from '../engine/ensemble/types';

const QUANTILES: readonly ArrivalQuantile[] = ['p10', 'p50', 'p90'];

function horizonLabel(minutes: number): string {
  return minutes < 60 ? `${minutes}M` : `${minutes / 60}H`;
}

export function EnsembleBar() {
  const ignitionCells = useSimStore((s) => s.ensembleIgnitionCells);
  const horizonMinutes = useSimStore((s) => s.ensembleHorizonMinutes);
  const horizonPresets = useSimStore((s) => s.ensembleHorizonPresets);
  const memberCount = useSimStore((s) => s.ensembleMemberCount);
  const status = useSimStore((s) => s.ensembleStatus);
  const progress = useSimStore((s) => s.ensembleProgress);
  const error = useSimStore((s) => s.ensembleError);
  const layer = useSimStore((s) => s.ensembleLayer);
  const arrivalQuantile = useSimStore((s) => s.ensembleArrivalQuantile);
  const setEnsembleHorizonMinutes = useSimStore((s) => s.setEnsembleHorizonMinutes);
  const setEnsembleMemberCount = useSimStore((s) => s.setEnsembleMemberCount);
  const setEnsembleLayer = useSimStore((s) => s.setEnsembleLayer);
  const setEnsembleArrivalQuantile = useSimStore((s) => s.setEnsembleArrivalQuantile);
  const runEnsemble = useSimStore((s) => s.runEnsemble);
  const cancelEnsemble = useSimStore((s) => s.cancelEnsemble);
  const exitEnsembleMode = useSimStore((s) => s.exitEnsembleMode);

  const running = status === 'running';
  const complete = status === 'complete';

  return (
    <div className="playbar ensemblebar">
      <div className="eb-group">
        <span className="ctl-label">HORIZON</span>
        <div className="eb-presets">
          {horizonPresets.map((preset) => (
            <button
              key={preset.minutes}
              type="button"
              className={`eb-preset-btn${preset.minutes === horizonMinutes ? ' is-active' : ''}`}
              disabled={running || !preset.available}
              title={preset.reason ?? `${horizonLabel(preset.minutes)} horizon`}
              onClick={() => setEnsembleHorizonMinutes(preset.minutes)}
            >
              {horizonLabel(preset.minutes)}
            </button>
          ))}
        </div>
      </div>

      <div className="eb-group">
        <span className="ctl-label">MEMBERS</span>
        <div className="eb-presets">
          {MEMBER_COUNT_PRESETS.map((count) => (
            <button
              key={count}
              type="button"
              className={`eb-preset-btn${count === memberCount ? ' is-active' : ''}`}
              disabled={running}
              onClick={() => setEnsembleMemberCount(count)}
            >
              {count}
            </button>
          ))}
        </div>
      </div>

      <div className="eb-group">
        {running ? (
          <>
            <span className="eb-progress">{progress?.completed ?? 0}/{progress?.total ?? memberCount} MEMBERS</span>
            <button type="button" className="pb-btn eb-cancel" onClick={cancelEnsemble}>CANCEL</button>
          </>
        ) : (
          <button
            type="button"
            className="pb-btn pb-primary"
            disabled={ignitionCells.length === 0}
            title={ignitionCells.length === 0 ? 'Click the map to place at least one ignition marker' : 'Run the ensemble'}
            onClick={() => void runEnsemble()}
          >
            RUN
          </button>
        )}
      </div>

      {complete && (
        <div className="eb-group">
          <div className="eb-presets" role="group" aria-label="Ensemble aggregate layer">
            <button type="button" className={`eb-preset-btn${layer === 'probability' ? ' is-active' : ''}`} onClick={() => setEnsembleLayer('probability')}>P(IGNITED)</button>
            <button type="button" className={`eb-preset-btn${layer === 'arrival' ? ' is-active' : ''}`} onClick={() => setEnsembleLayer('arrival')}>ARRIVAL</button>
          </div>
          {layer === 'arrival' && (
            <div className="eb-presets" role="group" aria-label="Arrival quantile">
              {QUANTILES.map((quantile) => (
                <button
                  key={quantile}
                  type="button"
                  className={`eb-preset-btn${quantile === arrivalQuantile ? ' is-active' : ''}`}
                  onClick={() => setEnsembleArrivalQuantile(quantile)}
                >
                  {quantile.toUpperCase()}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {error && <div className="eb-error" role="alert">{error}</div>}

      <button type="button" className="pb-btn eb-exit" aria-label="Exit Ensemble mode" title="Exit Ensemble mode" onClick={exitEnsembleMode}>
        EXIT
      </button>
    </div>
  );
}
