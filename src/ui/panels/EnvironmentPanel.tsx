import { useSimStore } from '../../state/store';
import { Slider } from '../controls/Slider';
import { WindDial } from '../controls/WindDial';

export function EnvironmentPanel() {
  const env = useSimStore((s) => s.env);
  const setEnvField = useSimStore((s) => s.setEnvField);
  const mode = useSimStore((s) => s.environmentMode);
  const weatherStatus = useSimStore((s) => s.weatherStatus);
  const weatherError = useSimStore((s) => s.weatherError);
  const sampleLabel = useSimStore((s) => s.weatherSampleLabel);
  const fetchLiveWeather = useSimStore((s) => s.fetchLiveWeather);

  return (
    <section className="panel">
      <header className="panel-head">
        <h2 className="panel-title">ENVIRONMENT</h2>
        <span className="panel-sub">{mode.toUpperCase()} · {sampleLabel}</span>
        <button
          type="button"
          className="mini-btn"
          disabled={weatherStatus === 'loading'}
          onClick={() => void fetchLiveWeather()}
          title="Fetch one batched 7-day Open-Meteo forecast for this grid"
        >
          {weatherStatus === 'loading' ? 'FETCHING…' : 'FETCH LIVE'}
        </button>
      </header>

      {weatherError && (
        <div className="ctl-row" role="alert" title={weatherError}>
          <span className="ctl-label">OPEN-METEO ERROR</span>
          <span className="ctl-value">MANUAL CONTROLS AVAILABLE</span>
        </div>
      )}

      <WindDial
        fromDeg={env.windFromDeg}
        speedMps={env.windSpeedMps}
        onChange={(deg) => setEnvField({ windFromDeg: deg })}
      />

      <Slider
        label="WIND SPEED"
        value={env.windSpeedMps}
        min={0}
        max={30}
        step={0.5}
        display={`${env.windSpeedMps.toFixed(1)} M/S`}
        onChange={(v) => setEnvField({ windSpeedMps: v })}
      />
      <Slider
        label="REL. HUMIDITY"
        value={env.relHumidityPct}
        min={0}
        max={100}
        step={1}
        display={`${env.relHumidityPct} %`}
        onChange={(v) => setEnvField({ relHumidityPct: v })}
      />
      <Slider
        label="AIR TEMP"
        value={env.airTempC}
        min={-5}
        max={45}
        step={1}
        display={`${env.airTempC} °C`}
        onChange={(v) => setEnvField({ airTempC: v })}
      />
      <div className="ctl-row" title="Open-Meteo forecast model is sampled on an approximately 3 km lattice; RH is an ambient heuristic, not dead-fuel moisture.">
        <span className="ctl-label">SOURCE</span>
        <span className="ctl-value">{mode === 'live' ? 'OPEN-METEO · ~3 KM' : 'MANUAL CONSTANT'}</span>
      </div>
    </section>
  );
}
