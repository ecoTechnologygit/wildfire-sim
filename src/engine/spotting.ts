import type { Rng } from './rng';

/**
 * Research-only ember transport constants and equations.
 *
 * Emission: Wickramasinghe, Khan & Moinuddin (2022), Fire 5(1),
 * doi:10.3390/fire5010006, Douglas-fir single-tree mean 3.22 pieces MW⁻¹ s⁻¹.
 * Transport: Trucchia et al. (2019), RandomFront 2.3, doi:10.5194/gmd-12-69-2019,
 * Eqs. (5)–(12). Firebrands measured by Manzello, Maranghides & Mell (2007),
 * doi:10.1071/WF06079, have 4 mm mean diameter; RandomFront treats the 2 mm
 * radius as spherical although those Douglas-fir brands were predominantly
 * cylindrical. This is a RESEARCH-ONLY · SPHERICAL-PROXY, not a forecast.
 */
export const SPHERICAL_PROXY_DISCLOSURE = 'RESEARCH-ONLY · SPHERICAL-PROXY' as const;
export const GROUP_ELIGIBILITY_DISCLOSURE = 'GROUP-LEVEL ELIGIBILITY' as const;
export const DOUGLAS_FIR_EMISSION_PIECES_PER_MW_S = 3.22;
export const RANDOM_FRONT = Object.freeze({
  rhoAirKgM3: 1.2,
  rhoFuelKgM3: 542,
  dragCoefficient: 0.45,
  percentileZ: 0.45,
  gravityMps2: 9.8,
  heatCombustionMJkg: 18.620,
  radiusM: 0.002,
});

export type EmberDiagnosticReason =
  | 'emitted'
  | 'uncalibrated-source'
  | 'invalid-intensity'
  | 'no-usable-wind'
  | 'invalid-albini-distance'
  | 'invalid-randomfront-parameters'
  | 'outside-grid'
  | 'unreceptive-target'
  | 'landing-gate-rejected'
  | 'ignited';

export interface RandomFrontParameters {
  readonly muM: number;
  readonly sigma: number;
  readonly loftableRadiusM: number;
  readonly loftHeightM: number;
}

/** Exact allocation-free Knuth sampler for small λ and PTRS-free inversion for all λ.
 * The inversion form is intentionally bounded by the Poisson CDF rather than a retry loop;
 * callers use the isolated ember stream, so unrelated local random draws cannot perturb it. */
export function samplePoisson(lambda: number, rng: Rng): number {
  if (!(lambda > 0) || !Number.isFinite(lambda)) return 0;
  // CDF inversion is deterministic and exact enough for emitted candidate counts.
  // The recurrence is stable for the calibrated per-cell lambda range; cap protects
  // hostile inputs from unbounded diagnostic/proposal allocation, not physical output.
  const u = rng();
  let probability = Math.exp(-lambda);
  let cumulative = probability;
  let count = 0;
  while (u > cumulative && count < 1_000_000) {
    count++;
    probability *= lambda / count;
    cumulative += probability;
  }
  return count;
}

export function expectedEmberCandidates(
  intensityMWPerM: number,
  activeFrontLengthM: number,
  tickSeconds: number,
): number {
  const lambda = DOUGLAS_FIR_EMISSION_PIECES_PER_MW_S * intensityMWPerM * activeFrontLengthM * tickSeconds;
  return Number.isFinite(lambda) && lambda > 0 ? lambda : 0;
}

/**
 * Albini (1983), INT-RP-309, Eqs. (2)–(4), in SI surface-fire form.
 * A line thermal has E = I·f(U), H = 0.173√E, with f(U)=A U^B seconds;
 * the conservative generic surface-fuel envelope uses A=83.9, B=-1.04
 * (the chaparral vector in §Spotting Distance Examples), then adds the Eq. (3)
 * lofting drift X=2.78 U(H)√H. This v1 cap explicitly applies only to a flat,
 * wind-driven surface fire and is never used to extend RandomFront transport.
 */
export function albiniMaximumDistanceM(intensityMWPerM: number, tenMeterWindMps: number): number {
  if (!(intensityMWPerM > 0) || !(tenMeterWindMps > 0) || !Number.isFinite(intensityMWPerM) || !Number.isFinite(tenMeterWindMps)) return 0;
  const intensityKWPerM = intensityMWPerM * 1000;
  const thermalSeconds = 83.9 * Math.pow(tenMeterWindMps, -1.04);
  const thermalEnergyKJPerM = intensityKWPerM * thermalSeconds;
  const heightM = 0.173 * Math.sqrt(thermalEnergyKJPerM);
  if (!(heightM > 0) || !Number.isFinite(heightM)) return 0;
  const windAtHeight = tenMeterWindMps * Math.pow(heightM / 10, 1 / 7);
  const loftDriftM = 2.78 * windAtHeight * Math.sqrt(heightM);
  // Chase (1981) flat-ground fall-distance approximation, used by Albini's
  // worked examples, with U at 6 m expressed in km/h and result in km.
  const windAt6KmH = tenMeterWindMps * Math.pow(0.6, 1 / 7) * 3.6;
  const fallDistanceM = Math.max(0, (0.00057 * windAt6KmH * Math.sqrt(heightM)) * 1000);
  const distance = loftDriftM + fallDistanceM;
  return Number.isFinite(distance) && distance > 0 ? distance : 0;
}

/** RandomFront 2.3 Eqs. (5)–(12), SI inputs (I in MW m⁻¹, Hc in MJ kg⁻¹). */
export function randomFrontParameters(intensityMWPerM: number, windMps: number): RandomFrontParameters | null {
  const c = RANDOM_FRONT;
  if (!(intensityMWPerM > 0) || !(windMps > 0) || !Number.isFinite(intensityMWPerM) || !Number.isFinite(windMps)) return null;
  // Eq. (6): I/Hc is evaluated in kJ m⁻¹ s⁻¹ divided by kJ kg⁻¹.
  const gasVelocity = 9.35 * Math.cbrt((intensityMWPerM * 1000) / (c.heatCombustionMJkg * 1000));
  const loftableRadiusM = (c.rhoAirKgM3 * gasVelocity * gasVelocity) / (2 * c.dragCoefficient * c.rhoFuelKgM3 * c.gravityMps2);
  if (!(loftableRadiusM >= c.radiusM) || !Number.isFinite(loftableRadiusM)) return null;
  const loftHeightM = 1.46 * (c.rhoFuelKgM3 / c.rhoAirKgM3) *
    (Math.pow(loftableRadiusM, 2.5) / (c.dragCoefficient * Math.pow(c.radiusM, 1.5)));
  const muM = loftHeightM * Math.sqrt((3 * c.rhoAirKgM3 * c.dragCoefficient) / (2 * c.rhoFuelKgM3));
  const sigma = Math.log((windMps * windMps) / (c.radiusM * c.gravityMps2)) / (2 * c.percentileZ);
  if (!(muM > 0) || !(sigma > 0) || !Number.isFinite(muM) || !Number.isFinite(sigma)) return null;
  return { muM, sigma, loftableRadiusM, loftHeightM };
}

function normalCdf(x: number): number {
  // Abramowitz & Stegun 7.1.26; max absolute error 7.5e-8.
  const sign = x < 0 ? -1 : 1;
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * z);
  const erf = 1 - (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t) * Math.exp(-z * z);
  return 0.5 * (1 + sign * erf);
}

function inverseNormal(p: number): number {
  // Peter J. Acklam's rational approximation, deterministic without tables.
  const a = [-39.6968302866538, 220.946098424521, -275.928510446969, 138.357751867269, -30.6647980661472, 2.50662827745924];
  const b = [-54.4760987982241, 161.585836858041, -155.698979859887, 66.8013118877197, -13.2806815528857];
  const c = [-0.00778489400243029, -0.322396458041136, -2.40075827716184, -2.54973253934373, 4.37466414146497, 2.93816398269878];
  const d = [0.00778469570904146, 0.32246712907004, 2.445134137143, 3.75440866190742];
  if (!(p > 0 && p < 1)) return p === 0 ? -Infinity : p === 1 ? Infinity : NaN;
  if (p < 0.02425) { const q = Math.sqrt(-2 * Math.log(p)); return (((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5]) / ((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1); }
  if (p > 0.97575) { const q = Math.sqrt(-2 * Math.log(1-p)); return -(((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5]) / ((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1); }
  const q = p - .5; const r = q * q;
  return (((((a[0]*r+a[1])*r+a[2])*r+a[3])*r+a[4])*r+a[5])*q / (((((b[0]*r+b[1])*r+b[2])*r+b[3])*r+b[4])*r+1);
}

/** Samples the conditional lognormal q(l | 0 ≤ l ≤ Dmax) by inverse CDF: no retries, no cap extrapolation. */
export function sampleConditionalRandomFrontDistanceM(parameters: RandomFrontParameters, dmaxM: number, rng: Rng): number | null {
  if (!(dmaxM > 0) || !(parameters.muM > 0) || !(parameters.sigma > 0)) return null;
  const upper = normalCdf((Math.log(dmaxM / parameters.muM)) / parameters.sigma);
  if (!(upper > 0) || !Number.isFinite(upper)) return null;
  const p = Math.max(Number.MIN_VALUE, Math.min(1 - Number.EPSILON, rng() * upper));
  const distance = parameters.muM * Math.exp(parameters.sigma * inverseNormal(p));
  return Number.isFinite(distance) && distance >= 0 && distance <= dmaxM ? distance : null;
}

export interface EvtEligibility {
  readonly code: number;
  readonly officialClassName: string;
  readonly officialDescription: string;
  readonly sourceUrl: string;
  readonly citation: string;
}

/**
 * Immutable allowlist copied from the LF2024 EVT legend. Eligibility is an
 * ecological-group proxy only: descriptions explicitly name Douglas-fir as
 * dominant or co-dominant; pixels are not species observations.
 */
export const DOUGLAS_FIR_EVT_ELIGIBILITY: readonly EvtEligibility[] = Object.freeze([
  { code: 7018, officialClassName: 'East Cascades Mesic Montane Mixed-Conifer Forest and Woodland', officialDescription: 'Douglas-fir is named by the official LF2024 fuel-group description as a co-dominant with grand fir and white fir.', sourceUrl: 'https://lfps.usgs.gov/arcgis/rest/services/Landfire_LF2024/LF2024_EVT_CONUS/ImageServer', citation: 'LANDFIRE LF2024 Existing Vegetation Type class table.' },
  { code: 7027, officialClassName: 'Mediterranean California Dry-Mesic Mixed Conifer Forest and Woodland', officialDescription: 'Douglas-fir is named by the official LF2024 fuel-group description as a co-dominant with ponderosa pine and lodgepole pine.', sourceUrl: 'https://lfps.usgs.gov/arcgis/rest/services/Landfire_LF2024/LF2024_EVT_CONUS/ImageServer', citation: 'LANDFIRE LF2024 Existing Vegetation Type class table.' },
  { code: 7035, officialClassName: 'North Pacific Dry Douglas-fir-(Madrone) Forest and Woodland', officialDescription: 'Douglas-fir is named as the dominant tree in the official class name and Douglas-fir forest-and-woodland group.', sourceUrl: 'https://lfps.usgs.gov/arcgis/rest/services/Landfire_LF2024/LF2024_EVT_CONUS/ImageServer', citation: 'LANDFIRE LF2024 Existing Vegetation Type class table.' },
  { code: 7037, officialClassName: 'North Pacific Maritime Dry-Mesic Douglas-fir-Western Hemlock Forest', officialDescription: 'Douglas-fir is named as a co-dominant in the official Douglas-fir-Western Hemlock forest-and-woodland group.', sourceUrl: 'https://lfps.usgs.gov/arcgis/rest/services/Landfire_LF2024/LF2024_EVT_CONUS/ImageServer', citation: 'LANDFIRE LF2024 Existing Vegetation Type class table.' },
  { code: 7166, officialClassName: 'Middle Rocky Mountain Montane Douglas-fir Forest and Woodland', officialDescription: 'Douglas-fir is named as the dominant tree in the official class name and Douglas-fir forest-and-woodland group.', sourceUrl: 'https://lfps.usgs.gov/arcgis/rest/services/Landfire_LF2024/LF2024_EVT_CONUS/ImageServer', citation: 'LANDFIRE LF2024 Existing Vegetation Type class table.' },
]);

export function isDouglasFirEligibleEvt(code: number): boolean {
  return DOUGLAS_FIR_EVT_ELIGIBILITY.some((entry) => entry.code === code);
}

/** Fixed-capacity typed-array diagnostic ring; writes overwrite oldest entries deterministically. */
export const EMBER_EVENT_CAPACITY = 4096;
export const EmberEventOutcome = { Rejected: 0, Ignited: 1 } as const;
export interface EmberEvent {
  readonly tick: number;
  readonly sourceCell: number;
  readonly landingCell: number;
  readonly distanceM: number;
  readonly intensityMWPerM: number;
  readonly windMps: number;
  readonly eligible: boolean;
  readonly outcome: number;
  readonly reason: EmberDiagnosticReason;
  readonly transport: typeof SPHERICAL_PROXY_DISCLOSURE;
}
export class EmberEventRing {
  readonly tick = new Int32Array(EMBER_EVENT_CAPACITY);
  readonly sourceCell = new Int32Array(EMBER_EVENT_CAPACITY);
  readonly landingCell = new Int32Array(EMBER_EVENT_CAPACITY);
  readonly distanceM = new Float32Array(EMBER_EVENT_CAPACITY);
  readonly intensityMWPerM = new Float32Array(EMBER_EVENT_CAPACITY);
  readonly windMps = new Float32Array(EMBER_EVENT_CAPACITY);
  readonly eligible = new Uint8Array(EMBER_EVENT_CAPACITY);
  readonly outcome = new Uint8Array(EMBER_EVENT_CAPACITY);
  readonly reason = new Uint8Array(EMBER_EVENT_CAPACITY);
  private cursor = 0;
  private count = 0;
  push(tick: number, sourceCell: number, landingCell: number, distanceM: number, intensityMWPerM: number, windMps: number, eligible: boolean, outcome: number, reason: EmberDiagnosticReason): void {
    const i = this.cursor;
    this.tick[i] = tick; this.sourceCell[i] = sourceCell; this.landingCell[i] = landingCell;
    this.distanceM[i] = distanceM; this.intensityMWPerM[i] = intensityMWPerM; this.windMps[i] = windMps;
    this.eligible[i] = eligible ? 1 : 0; this.outcome[i] = outcome;
    this.reason[i] = ['emitted','uncalibrated-source','invalid-intensity','no-usable-wind','invalid-albini-distance','invalid-randomfront-parameters','outside-grid','unreceptive-target','landing-gate-rejected','ignited'].indexOf(reason);
    this.cursor = (i + 1) % EMBER_EVENT_CAPACITY; if (this.count < EMBER_EVENT_CAPACITY) this.count++;
  }
  clear(): void {
    this.cursor = 0;
    this.count = 0;
  }
  get size(): number { return this.count; }
  /** Oldest retained event is index 0; this allocates only for UI inspection, never per proposal. */
  entries(): readonly EmberEvent[] {
    const out: EmberEvent[] = [];
    const reasons: EmberDiagnosticReason[] = ['emitted','uncalibrated-source','invalid-intensity','no-usable-wind','invalid-albini-distance','invalid-randomfront-parameters','outside-grid','unreceptive-target','landing-gate-rejected','ignited'];
    const start = (this.cursor - this.count + EMBER_EVENT_CAPACITY) % EMBER_EVENT_CAPACITY;
    for (let n = 0; n < this.count; n++) { const i = (start + n) % EMBER_EVENT_CAPACITY; out.push({ tick: this.tick[i], sourceCell: this.sourceCell[i], landingCell: this.landingCell[i], distanceM: this.distanceM[i], intensityMWPerM: this.intensityMWPerM[i], windMps: this.windMps[i], eligible: this.eligible[i] === 1, outcome: this.outcome[i], reason: reasons[this.reason[i]]!, transport: SPHERICAL_PROXY_DISCLOSURE }); }
    return out;
  }
}
