export const NELSON_IMPLEMENTATION = 'FireLab-NFDRS4-c6368b0f/DeadFuelMoisture-1.0.0';
export const NELSON_REFERENCE = 'FireLab NFDRS4 DeadFuelMoisture, commit c6368b0f317fff33ab5358b95078919fa25d5550, deadfuelmoisture.cpp (Nelson 2000 as modified by Bevins 2005)';
export const NELSON_LOOKBACK_HOURS = 72;

export interface NelsonWeatherHour { readonly airTempC: number; readonly relativeHumidityPct: number; readonly precipitationMm: number; readonly shortwaveWm2: number }
export interface NelsonResult { readonly oneHourPct: number; readonly tenHourPct: number }

const KELVIN = 273.2;
const PI = 3.141592654;
const AP = 0.000772;
const PR = 0.7;
const SC = 0.58;
const SMV = 94.743;
const ST = 72.8;
const WL = 0.0023;
const SRF = 14.82052;
const WSF = 4.60517;
const HFS = 0.99;
const HRD = 0.116171;
const HRN = 0.112467;
const SIR = 0.0714285;
const SCR = 0.285714;
const AKS = 2e-13;

type StickState = 'none' | 'adsorption' | 'desorption' | 'condensation' | 'evaporation' | 'rainfall' | 'stagnation';

/** NFDRS4 sorption isotherm, returned as percent oven-dry mass. */
export function equilibriumMoisturePct(relativeHumidityPct: number, surfaceTempC: number): number {
  if (!Number.isFinite(relativeHumidityPct) || relativeHumidityPct < 0 || relativeHumidityPct > 100 || !Number.isFinite(surfaceTempC) || surfaceTempC < -80 || surfaceTempC > 80) throw new Error('Nelson equilibrium inputs are outside physical limits');
  const hf = Math.min(HFS, Math.max(0.001, relativeHumidityPct / 100));
  const c1 = 0.1617 - 0.001419 * surfaceTempC;
  const c2 = 0.4657 + 0.003578 * surfaceTempC;
  return 100 * c1 * (-Math.log(1 - hf)) ** c2;
}

function validateHour(hour: NelsonWeatherHour, index: number): void {
  if (!Number.isFinite(hour.airTempC) || hour.airTempC < -60 || hour.airTempC > 60) throw new Error(`Nelson hour ${index} temperature is invalid`);
  if (!Number.isFinite(hour.relativeHumidityPct) || hour.relativeHumidityPct < 0.1 || hour.relativeHumidityPct > 100) throw new Error(`Nelson hour ${index} humidity is invalid`);
  if (!Number.isFinite(hour.precipitationMm) || hour.precipitationMm < 0 || hour.precipitationMm > 300) throw new Error(`Nelson hour ${index} precipitation is invalid`);
  if (!Number.isFinite(hour.shortwaveWm2) || hour.shortwaveWm2 < 0 || hour.shortwaveWm2 > 1400) throw new Error(`Nelson hour ${index} shortwave radiation is invalid`);
}

/**
 * Literal deterministic port of FireLab NFDRS4 DeadFuelMoisture's CDB-method
 * update. Units and statement ordering follow the cited C++ source. NFDRS4's
 * standard 1 h and 10 h radii/adsorption rates/local maximum are used.
 */
class DeadFuelStick {
  private readonly nodes: number;
  private readonly mSteps: number;
  private readonly dSteps: number;
  private readonly hc: number;
  private readonly stca: number;
  private readonly stcd = 0.06;
  private readonly rai0: number;
  private readonly density = 0.4;
  private readonly length = 41;
  private readonly wmx = 0.35;
  private readonly dx: number;
  private readonly x: Float64Array;
  private readonly v: Float64Array;
  private readonly t: Float64Array;
  private readonly s: Float64Array;
  private readonly d: Float64Array;
  private readonly w: Float64Array;
  private readonly oldW: Float64Array;
  private readonly oldT: Float64Array;
  private readonly oldS: Float64Array;
  private readonly transfer: Float64Array;
  private readonly freeTransfer: Float64Array;
  private readonly hwf: number;
  private readonly amlf: number;
  private readonly capf: number;
  private readonly vf: number;
  private readonly wmax: number;
  private ta = 20; private ha = 0.2; private sv = 0; private bp = 0.0218;
  private hf = 0.2; private wsa = 0.3; private rainDuration = 0; private wfilm = 0;
  state: StickState = 'none';

  constructor(radius: number, adsorption: number, first: NelsonWeatherHour) {
    this.nodes = Math.floor(10.727 + 0.1746 / radius) | 1;
    this.mSteps = Math.floor(9.8202 + 26.865 / radius ** 1.4);
    this.dSteps = Math.floor(4.777 + 2.496 / radius ** 1.3);
    this.hc = 0.2195 + 0.05260 / radius ** 2.5;
    this.stca = adsorption;
    this.rai0 = 0.02822 + 0.1056 / radius ** 2.2;
    this.dx = radius / (this.nodes - 1);
    this.x = new Float64Array(this.nodes); this.v = new Float64Array(this.nodes);
    this.t = new Float64Array(this.nodes); this.s = new Float64Array(this.nodes); this.d = new Float64Array(this.nodes); this.w = new Float64Array(this.nodes);
    this.oldW = new Float64Array(this.nodes); this.oldT = new Float64Array(this.nodes); this.oldS = new Float64Array(this.nodes); this.transfer = new Float64Array(this.nodes); this.freeTransfer = new Float64Array(this.nodes);
    for (let i = 0; i < this.nodes; i++) this.x[i] = i === this.nodes - 1 ? 0 : radius - this.dx * i;
    let ro = radius; let ri = ro - 0.5 * this.dx; const a2 = radius * radius; this.v[0] = (ro * ro - ri * ri) / a2;
    for (let i = 1; i < this.nodes - 1; i++) { ro = ri; ri = ro - this.dx; this.v[i] = (ro * ro - ri * ri) / a2; }
    this.v[this.nodes - 1] = ri * ri / a2;
    this.wmax = 1 / this.density - 1 / 1.53;
    this.hwf = 0.622 * this.hc * (PR / SC) ** 0.667;
    this.amlf = this.hwf / (0.24 * this.density * radius);
    const rcav = 0.5 * 0.8 * WL;
    this.capf = 3600 * PI * ST * rcav * rcav / (16 * radius * radius * this.length * this.density);
    this.vf = ST / (this.density * WL * SCR);
    const initial = equilibriumMoisturePct(first.relativeHumidityPct, first.airTempC) / 100;
    this.ta = first.airTempC; this.ha = first.relativeHumidityPct / 100; this.sv = first.shortwaveWm2 / SMV;
    this.hf = Math.min(HFS, this.ha); this.wsa = initial + 0.1;
    this.t.fill(first.airTempC); this.w.fill(initial); this.s.fill(0);
    this.diffusivity();
  }

  private diffusivity(): void {
    for (let i = 0; i < this.nodes; i++) {
      const tk = this.t[i] + KELVIN; const qv = 13550 - 10.22 * tk; const cpv = 7.22 + 0.002374 * tk + 2.67e-7 * tk * tk;
      const dv = 0.22 * 3600 * (0.0242 / this.bp) * (tk / KELVIN) ** 1.75; const ps1 = 0.0000239 * Math.exp(20.58 - 5205 / tk);
      const c1 = 0.1617 - 0.001419 * this.t[i]; const c2 = 0.4657 + 0.003578 * this.t[i]; let wc: number; let dhdm = 0;
      if (this.w[i] < this.wsa) { wc = this.w[i]; if (c2 !== 1 && this.hf < 1 && c1 && c2) dhdm = (1 - this.hf) * (-Math.log(1 - this.hf)) ** (1 - c2) / (c1 * c2); }
      else { wc = this.wsa; if (c2 !== 1 && c1 && c2) dhdm = (1 - HFS) * WSF ** (1 - c2) / (c1 * c2); }
      const daw = 1.3 - 0.64 * wc; const svaw = 1 / daw; const vfaw = svaw * wc / (0.685 + svaw * wc); const vfcw = (0.685 + svaw * wc) / (1 / this.density + svaw * wc);
      const rfcw = 1 - Math.sqrt(1 - vfcw); const fac = 1 / (rfcw * vfcw); const con = 1 / (2 - vfaw); const qw = 5040 * Math.exp(-14 * wc); const e = (qv + qw - cpv * tk) / 1.2;
      const dvpr = 18 * 0.016 * (1 - vfcw) * dv * ps1 * dhdm / (this.density * 1.987 * tk);
      this.d[i] = dvpr + 3600 * 0.0985 * con * fac * Math.exp(-e / (1.987 * tk));
    }
  }

  update(next: NelsonWeatherHour): void {
    const oldTa = this.ta; const oldHa = this.ha; const oldSv = this.sv; const oldBp = this.bp;
    this.ta = next.airTempC; this.ha = next.relativeHumidityPct / 100; this.sv = next.shortwaveWm2 / SMV;
    const rainCm = next.precipitationMm / 10; const precipitationRate = rainCm / PI;
    if (rainCm < 0.0001) this.rainDuration = 0;
    const mdt = 1 / this.mSteps; const mdt2 = 2 * mdt; const ddt = 1 / this.dSteps;
    let rainRunoff = mdt * this.rai0 * (1 - Math.exp(-100 * precipitationRate));
    if (this.ha < oldHa) rainRunoff *= 0.15;
    let diffusivityNext = ddt;
    // Preserve the reference's update-expression ordering exactly: tt=mdt is
    // evaluated twice, followed by 2*mdt through mSteps*mdt.
    for (let step = 0; step <= this.mSteps; step++) {
      const tt = Math.max(1, step) * mdt; const fraction = tt; const ta = oldTa + (this.ta - oldTa) * fraction; const ha = oldHa + (this.ha - oldHa) * fraction; const sv = oldSv + (this.sv - oldSv) * fraction; const bp = oldBp + (this.bp - oldBp) * fraction;
      const fsc = sv / SRF; const tka = ta + KELVIN; const tdw = 5205 / (5205 / tka - Math.log(ha)); const dewpoint = tdw - KELVIN;
      const sky = (fsc < 0.000001 ? 3 : 6) + KELVIN; const hr = fsc < 0.000001 ? HRN : HRD; const solar = fsc < 0.000001 ? 0 : SRF * fsc;
      const psa = 0.0000239 * Math.exp(20.58 - 5205 / tka); const pa = ha * psa; const psd = 0.0000239 * Math.exp(20.58 - 5205 / tdw);
      this.rainDuration = rainCm > 0.0001 ? this.rainDuration + mdt : 0;
      const tfd = ta + (solar - hr * (ta - sky + KELVIN)) / (hr + this.hc); const qv = 13550 - 10.22 * (tfd + KELVIN); const hw = this.hwf * AP / 0.24 * qv / 18;
      this.t[0] = tfd - hw * (tfd - ta) / (hr + this.hc + hw); const qw = 5040 * Math.exp(-14 * this.w[0]); const tkf = this.t[0] + KELVIN;
      const gnu = 0.00439 + 0.00000177 * (338.76 - tkf) ** 2.1237; const c1 = 0.1617 - 0.001419 * this.t[0]; const c2 = 0.4657 + 0.003578 * this.t[0];
      this.wsa = c1 * WSF ** c2; const wdiff = Math.max(0.000001, this.wmax - this.wsa); const ps1 = 0.0000239 * Math.exp(20.58 - 5205 / tkf);
      let p1 = Math.max(0.000001, pa + AP * bp * (qv / (qv + qw)) * (tka - tkf)); this.hf = Math.min(HFS, p1 / ps1); const sem = c1 * (-Math.log(1 - this.hf)) ** c2;
      let sNew = this.s[0]; let wNew = this.w[0]; const wOld = wNew; let bi = 0; this.wfilm = 0;
      if (rainCm > 0) { this.state = 'rainfall'; wNew = wOld + rainRunoff; sNew = (wNew - this.wsa) / wdiff; this.t[0] = tfd; this.hf = HFS; }
      else if (wOld > this.wsa) { p1 = ps1; this.hf = HFS; let aml = this.amlf * (ps1 - psd) / bp; if (this.t[0] <= dewpoint && p1 > psd) aml = 0; wNew = wOld - aml * mdt2; if (aml > 0) wNew -= mdt * this.capf / gnu; wNew = Math.min(this.wmx, wNew); sNew = (wNew - this.wsa) / wdiff; this.state = wNew > wOld ? 'condensation' : wNew === wOld ? 'stagnation' : 'evaporation'; }
      else if (this.t[0] <= dewpoint) { this.state = 'condensation'; const aml = p1 > psd ? 0 : this.amlf * (p1 - psd) / bp; wNew = wOld - aml * mdt2; sNew = (wNew - this.wsa) / wdiff; }
      else { this.state = wOld >= sem ? 'desorption' : 'adsorption'; bi = (this.state === 'desorption' ? this.stcd : this.stca) * this.dx / this.d[0]; wNew = (this.w[1] + bi * sem) / (1 + bi); sNew = 0; }
      this.w[0] = Math.min(this.wmx, wNew); this.s[0] = Math.max(0, sNew);
      for (let i = 0; i < this.nodes; i++) { this.oldW[i] = this.w[i]; this.oldS[i] = this.s[i]; this.oldT[i] = this.t[i]; this.transfer[i] = this.d[i] * this.x[i]; }
      if (this.state !== 'stagnation') {
        for (let i = 0; i < this.nodes; i++) { this.freeTransfer[i] = 0; const saturation = (this.w[i] - this.wsa) / wdiff; if (saturation >= SIR && saturation <= SCR) { const permeability = AKS * (2 * Math.sqrt(saturation / SCR) - 1); this.freeTransfer[i] = permeability / (gnu * wdiff) * this.x[i] * this.vf * (SCR / saturation) ** 1.5; } }
        for (let i = 1; i < this.nodes - 1; i++) { const ae = this.freeTransfer[i + 1] / this.dx; const aw = this.freeTransfer[i - 1] / this.dx; const ar = this.x[i] * this.dx / mdt; this.s[i] = Math.min(SIR, Math.max(0, (ae * this.oldS[i + 1] + aw * this.oldS[i - 1] + ar * this.oldS[i]) / (ae + aw + ar))); }
        this.s[this.nodes - 1] = this.s[this.nodes - 2]; let continuous = true; for (let i = 1; i < this.nodes - 1; i++) if (this.s[i] < SIR) { continuous = false; break; }
        if (continuous) for (let i = 1; i < this.nodes - 1; i++) this.w[i] = Math.min(this.wmx, Math.max(0, this.wsa + this.s[i] * wdiff));
        else for (let i = 1; i < this.nodes - 1; i++) { const ae = this.transfer[i + 1] / this.dx; const aw = this.transfer[i - 1] / this.dx; const ar = this.x[i] * this.dx / mdt; this.w[i] = Math.min(this.wmx, Math.max(0, (ae * this.oldW[i + 1] + aw * this.oldW[i - 1] + ar * this.oldW[i]) / (ae + aw + ar))); }
        this.w[this.nodes - 1] = this.w[this.nodes - 2];
      }
      for (let i = 1; i < this.nodes - 1; i++) { const ae = 8 * this.x[i + 1] / this.dx; const aw = 8 * this.x[i - 1] / this.dx; const ar = this.x[i] * this.dx / mdt; this.t[i] = Math.min(71, (ae * this.oldT[i + 1] + aw * this.oldT[i - 1] + ar * this.oldT[i]) / (ae + aw + ar)); }
      this.t[this.nodes - 1] = this.t[this.nodes - 2];
      if (diffusivityNext - tt < 0.5 * mdt) { this.diffusivity(); diffusivityNext += ddt; }
      if (![this.w[0], this.t[0], this.d[0]].every(Number.isFinite)) throw new Error('NFDRS4 Nelson stick produced a non-finite state');
    }
  }

  moisturePct(): number { let mean = 0; for (let i = 0; i < this.nodes; i++) mean += this.w[i] * this.v[i]; return 100 * (Math.min(this.wmx, mean) + this.wfilm); }
}

export function conditionNelson72(hours: readonly NelsonWeatherHour[]): NelsonResult {
  if (hours.length !== NELSON_LOOKBACK_HOURS + 1) throw new Error('Nelson conditioning requires every hour from the 72-hour initialization boundary through valid hour (73 samples)');
  hours.forEach(validateHour);
  const one = new DeadFuelStick(0.2, 0.462252733, hours[0]);
  const ten = new DeadFuelStick(0.64, 0.079548303, hours[0]);
  for (let hour = 1; hour < hours.length; hour++) { one.update(hours[hour]); ten.update(hours[hour]); }
  const oneHourPct = one.moisturePct(); const tenHourPct = ten.moisturePct();
  if (!Number.isFinite(oneHourPct) || oneHourPct < 0 || oneHourPct > 85 || !Number.isFinite(tenHourPct) || tenHourPct < 0 || tenHourPct > 60) throw new Error('NFDRS4 Nelson output is outside class limits');
  return { oneHourPct, tenHourPct };
}
