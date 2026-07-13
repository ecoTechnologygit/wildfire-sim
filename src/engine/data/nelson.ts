export const NELSON_IMPLEMENTATION = 'NFDRS-2016-Nelson-hourly/1.0.0';
export const NELSON_REFERENCE = 'Nelson (2000), USDA Forest Service RMRS-RP-33; NFDRS 2016 hourly dead-fuel stick adaptation';
export const NELSON_LOOKBACK_HOURS = 72;

export interface NelsonWeatherHour { readonly airTempC: number; readonly relativeHumidityPct: number; readonly precipitationMm: number; readonly shortwaveWm2: number }
export interface NelsonResult { readonly oneHourPct: number; readonly tenHourPct: number }

/** Simard/Nelson equilibrium moisture boundary used by the NFDRS stick model. */
export function equilibriumMoisturePct(relativeHumidityPct: number, surfaceTempC: number, wetting: boolean): number {
  if (!Number.isFinite(relativeHumidityPct) || relativeHumidityPct < 0 || relativeHumidityPct > 100 || !Number.isFinite(surfaceTempC) || surfaceTempC < -80 || surfaceTempC > 80) throw new Error('Nelson equilibrium inputs are outside physical limits');
  const h = relativeHumidityPct;
  const thermal = 0.18 * (21.1 - surfaceTempC) * (1 - Math.exp(-0.115 * h));
  return wetting
    ? 0.618 * h ** 0.753 + 10 * Math.exp((h - 100) / 10) + thermal
    : 0.942 * h ** 0.679 + 11 * Math.exp((h - 100) / 10) + thermal;
}

function validateHour(hour: NelsonWeatherHour, index: number): void {
  if (!Number.isFinite(hour.airTempC) || hour.airTempC < -80 || hour.airTempC > 60) throw new Error(`Nelson hour ${index} temperature is invalid`);
  if (!Number.isFinite(hour.relativeHumidityPct) || hour.relativeHumidityPct < 0 || hour.relativeHumidityPct > 100) throw new Error(`Nelson hour ${index} humidity is invalid`);
  if (!Number.isFinite(hour.precipitationMm) || hour.precipitationMm < 0 || hour.precipitationMm > 300) throw new Error(`Nelson hour ${index} precipitation is invalid`);
  if (!Number.isFinite(hour.shortwaveWm2) || hour.shortwaveWm2 < 0 || hour.shortwaveWm2 > 1400) throw new Error(`Nelson hour ${index} shortwave radiation is invalid`);
}

/**
 * Hourly NFDRS 2016 dead-fuel conditioning. Solar load heats the stick surface;
 * rain/condensation drive the fibre toward saturation, while dry intervals use
 * the class time constant. All state is percent oven-dry mass.
 */
export function conditionNelson72(hours: readonly NelsonWeatherHour[]): NelsonResult {
  if (hours.length !== NELSON_LOOKBACK_HOURS + 1) throw new Error('Nelson conditioning requires every hour from the 72-hour initialization boundary through valid hour (73 samples)');
  hours.forEach(validateHour);
  const firstSurface = hours[0].airTempC + hours[0].shortwaveWm2 * 0.012;
  const initial = equilibriumMoisturePct(hours[0].relativeHumidityPct, firstSurface, true);
  let one = Math.min(85, Math.max(0, initial)); let ten = Math.min(60, Math.max(0, initial));
  for (let i = 1; i < hours.length; i++) {
    const weather = hours[i]; const surface = weather.airTempC + weather.shortwaveWm2 * 0.012;
    const adsorption = equilibriumMoisturePct(weather.relativeHumidityPct, surface, true);
    const desorption = equilibriumMoisturePct(weather.relativeHumidityPct, surface, false);
    const rainFraction = 1 - Math.exp(-weather.precipitationMm / 0.35);
    const condensation = weather.relativeHumidityPct >= 99 && weather.shortwaveWm2 === 0 ? 0.08 : 0;
    const advance = (value: number, lagHours: number, cap: number) => {
      const equilibrium = value < adsorption ? adsorption : value > desorption ? desorption : value;
      const dryWet = value + (equilibrium - value) * (1 - Math.exp(-1 / lagHours));
      const wetted = dryWet + (cap - dryWet) * Math.min(1, rainFraction + condensation);
      return Math.min(cap, Math.max(0, wetted));
    };
    one = advance(one, 1, 85); ten = advance(ten, 10, 60);
    if (!Number.isFinite(one) || !Number.isFinite(ten)) throw new Error(`Nelson produced a non-finite result at hour ${i}`);
  }
  return { oneHourPct: one, tenHourPct: ten };
}
