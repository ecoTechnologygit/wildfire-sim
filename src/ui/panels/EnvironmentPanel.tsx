import { useSimStore } from '../../state/store';
import { Slider } from '../controls/Slider';
import { WindDial } from '../controls/WindDial';

export function EnvironmentPanel() {
  const env = useSimStore((s) => s.env);
  const setEnvField = useSimStore((s) => s.setEnvField);

  return (
    <section className="panel">
      <header className="panel-head">
        <h2 className="panel-title">ENVIRONMENT</h2>
        <span className="panel-sub">MANUAL · OPEN-METEO PLANNED</span>
      </header>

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
    </section>
  );
}
