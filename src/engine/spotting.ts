import type { Rng } from './rng';

/**
 * Research-only ember transport constants and equations.
 *
 * Emission: Wickramasinghe, Khan & Moinuddin (2022), Fire 5(1),
 * doi:10.3390/fire5010006, Douglas-fir single-tree mean 3.22 pieces MW⁻¹ s⁻¹.
 * Transport: Trucchia et al. (2019), RandomFront 2.3, doi:10.5194/gmd-12-69-2019,
 * Eqs. (5)–(12). Firebrands measured by Manzello, Maranghides & Mell (2007),
 * doi:10.1071/WF06079, have 4 mm mean diameter. RandomFront's spherical 2 mm
 * radius is therefore a research proxy for predominantly cylindrical brands.
 */
export const SPHERICAL_PROXY_DISCLOSURE = 'RESEARCH-ONLY · SPHERICAL-PROXY' as const;
export const GROUP_ELIGIBILITY_DISCLOSURE = 'GROUP-LEVEL ELIGIBILITY' as const;
/**
 * Application-policy disclosure for the deliberately approximate FBFM40
 * selection below. Albini (1983) and Scott & Burgan (2005) do not publish a
 * direct FBFM40-to-Albini crosswalk. This research-only approximation MUST NOT
 * be interpreted or used as an operational spotting prediction.
 */
export const FBFM40_ALBINI_APPROXIMATION_DISCLOSURE = 'FBFM40→ALBINI APPROXIMATION · NOT AN OPERATIONAL SPOTTING PREDICTION' as const;
export const DOUGLAS_FIR_EMISSION_PIECES_PER_MW_S = 3.22;
export const RANDOM_FRONT = Object.freeze({
  rhoAirKgM3: 1.2, rhoFuelKgM3: 542, dragCoefficient: 0.45, percentileZ: 0.45,
  gravityMps2: 9.8, heatCombustionMJkg: 18.620, radiusM: 0.002,
});

export type EmberDiagnosticReason =
  | 'emitted' | 'uncalibrated-source' | 'invalid-intensity' | 'no-usable-wind'
  | 'invalid-albini-distance' | 'albini-outside-domain' | 'invalid-randomfront-parameters'
  | 'outside-grid' | 'unreceptive-target' | 'landing-gate-rejected' | 'ignited';

/** Immutable decode table; `EmberEventRing.push` receives a numeric code, not strings/arrays. */
export const EMBER_DIAGNOSTIC_REASONS = Object.freeze([
  'emitted', 'uncalibrated-source', 'invalid-intensity', 'no-usable-wind',
  'invalid-albini-distance', 'albini-outside-domain', 'invalid-randomfront-parameters',
  'outside-grid', 'unreceptive-target', 'landing-gate-rejected', 'ignited',
] as const satisfies readonly EmberDiagnosticReason[]);
export const EmberDiagnosticReasonCode = Object.freeze({
  Emitted: 0, UncalibratedSource: 1, InvalidIntensity: 2, NoUsableWind: 3,
  InvalidAlbiniDistance: 4, AlbiniOutsideDomain: 5, InvalidRandomFrontParameters: 6,
  OutsideGrid: 7, UnreceptiveTarget: 8, LandingGateRejected: 9, Ignited: 10,
} as const);
export type EmberDiagnosticReasonCode = (typeof EmberDiagnosticReasonCode)[keyof typeof EmberDiagnosticReasonCode];

export const EMBER_CALIBRATION_PROVENANCE = Object.freeze([
  'UNCALIBRATED', 'GROUP-LEVEL ELIGIBILITY',
] as const);
export const EmberCalibrationProvenanceCode = Object.freeze({ Uncalibrated: 0, GroupLevelEligibility: 1 } as const);
export type EmberCalibrationProvenanceCode = (typeof EmberCalibrationProvenanceCode)[keyof typeof EmberCalibrationProvenanceCode];

export interface RandomFrontParameters { readonly muM: number; readonly sigma: number; readonly loftableRadiusM: number; readonly loftHeightM: number; }

/**
 * Deterministic Poisson sampler. λ < 30 uses Knuth's product method; λ ≥ 30
 * uses Hörmann's PTRS transformed rejection algorithm (1993), evaluated in
 * log-space with Lanczos log Γ. Both are exact acceptance-rejection samplers,
 * allocation-free, and deliberately have no arbitrary count cap. Supported λ
 * is every finite non-negative IEEE-754 value for which an integer result is
 * representable; hostile/infinite inputs fail closed to zero at the caller.
 */
export function samplePoisson(lambda: number, rng: Rng): number {
  if (!(lambda > 0) || !Number.isFinite(lambda)) return 0;
  if (lambda < 30) {
    const threshold = Math.exp(-lambda);
    let product = 1;
    let count = 0;
    do { count++; product *= rng(); } while (product > threshold);
    return count - 1;
  }
  const sqrtLambda = Math.sqrt(lambda);
  const b = 0.931 + 2.53 * sqrtLambda;
  const a = -0.059 + 0.02483 * b;
  const inverseAlpha = 1.1239 + 1.1328 / (b - 3.4);
  const vr = 0.9277 - 3.6224 / (b - 2);
  const logLambda = Math.log(lambda);
  for (;;) {
    const u = rng() - .5;
    const v = rng();
    const absU = .5 - Math.abs(u);
    const count = Math.floor((2 * a / absU + b) * u + lambda + .43);
    if (absU >= .07 && v <= vr) return count;
    if (count < 0 || (absU < .013 && v > absU)) continue;
    const lhs = Math.log(v * inverseAlpha / (a / (absU * absU) + b));
    const rhs = -lambda + count * logLambda - logGamma(count + 1);
    if (lhs <= rhs) return count;
  }
}

/** Lanczos approximation of log Γ(x), valid for positive x without tables/allocations. */
function logGamma(x: number): number {
  const z = x - 1;
  const p = 0.99999999999980993 + 676.5203681218851 / (z + 1) - 1259.1392167224028 / (z + 2)
    + 771.32342877765313 / (z + 3) - 176.61502916214059 / (z + 4) + 12.507343278686905 / (z + 5)
    - .13857109526572012 / (z + 6) + 9.9843695780195716e-6 / (z + 7) + 1.5056327351493116e-7 / (z + 8);
  const t = z + 7.5;
  return .9189385332046727 + (z + .5) * Math.log(t) - t + Math.log(p);
}

export function expectedEmberCandidates(intensityMWPerM: number, activeFrontLengthM: number, tickSeconds: number): number {
  const lambda = DOUGLAS_FIR_EMISSION_PIECES_PER_MW_S * intensityMWPerM * activeFrontLengthM * tickSeconds;
  return Number.isFinite(lambda) && lambda > 0 ? lambda : 0;
}

/** Albini Table-4 model names; any FBFM40 selection is an explicit application approximation, never a direct source crosswalk. */
export type AlbiniSurfaceFuelModel = 'short-grass' | 'grassy-understory' | 'tall-grass' | 'hardwood-litter' | 'mature-chaparral' | 'young-chaparral' | 'dormant-brush' | 'southern-rough' | 'overgrown-slash' | 'light-conifer-slash' | 'medium-conifer-slash' | 'heavy-conifer-slash';
export const EmberAlbiniModelCode = Object.freeze({
  None: 0,
  ShortGrass: 1,
  GrassyUnderstory: 2,
  MatureChaparral: 3,
  MediumConiferSlash: 4,
} as const);
export type EmberAlbiniModelCode = (typeof EmberAlbiniModelCode)[keyof typeof EmberAlbiniModelCode];
const EMBER_ALBINI_MODELS: readonly (AlbiniSurfaceFuelModel | null)[] = Object.freeze([
  null, 'short-grass', 'grassy-understory', 'mature-chaparral', 'medium-conifer-slash',
]);
export interface Fbfm40AlbiniApproximation {
  readonly model: AlbiniSurfaceFuelModel;
  readonly modelCode: EmberAlbiniModelCode;
  readonly disclosure: typeof FBFM40_ALBINI_APPROXIMATION_DISCLOSURE;
}
/**
 * Deliberate application approximation, not a cited FBFM40-to-Albini crosswalk.
 * It preserves the original class selection solely for research-only transport;
 * callers MUST surface `disclosure` and MUST NOT use it operationally.
 */
export function approximateAlbiniSurfaceFuelModelForFbfm40(fuelCode: number): Fbfm40AlbiniApproximation | null {
  if (fuelCode >= 101 && fuelCode <= 109) {
    return { model: 'short-grass', modelCode: EmberAlbiniModelCode.ShortGrass, disclosure: FBFM40_ALBINI_APPROXIMATION_DISCLOSURE };
  }
  if (fuelCode >= 121 && fuelCode <= 124) {
    return { model: 'grassy-understory', modelCode: EmberAlbiniModelCode.GrassyUnderstory, disclosure: FBFM40_ALBINI_APPROXIMATION_DISCLOSURE };
  }
  if (fuelCode === 145) {
    return { model: 'mature-chaparral', modelCode: EmberAlbiniModelCode.MatureChaparral, disclosure: FBFM40_ALBINI_APPROXIMATION_DISCLOSURE };
  }
  if (fuelCode >= 201 && fuelCode <= 204) {
    return { model: 'medium-conifer-slash', modelCode: EmberAlbiniModelCode.MediumConiferSlash, disclosure: FBFM40_ALBINI_APPROXIMATION_DISCLOSURE };
  }
  return null;
}
export interface AlbiniSurfaceFuelMetadata { readonly model: AlbiniSurfaceFuelModel; readonly coefficientASeconds: number; readonly exponentB: number; readonly source: string; }
/** INT-RP-309 Table 4, E/I=A U^B, U at 10 m in m s⁻¹. */
export const ALBINI_SURFACE_FUEL_METADATA: Readonly<Record<AlbiniSurfaceFuelModel, AlbiniSurfaceFuelMetadata>> = Object.freeze({
  'short-grass': { model: 'short-grass', coefficientASeconds: 162, exponentB: -1.456, source: 'Albini (1983) INT-RP-309 Table 4, fuel model 1' },
  'grassy-understory': { model: 'grassy-understory', coefficientASeconds: 166, exponentB: -1.282, source: 'Albini (1983) INT-RP-309 Table 4, fuel model 2' },
  'tall-grass': { model: 'tall-grass', coefficientASeconds: 129, exponentB: -1.238, source: 'Albini (1983) INT-RP-309 Table 4, fuel model 3' },
  'hardwood-litter': { model: 'hardwood-litter', coefficientASeconds: 154, exponentB: -1.151, source: 'Albini (1983) INT-RP-309 Table 4, fuel model 9' },
  'mature-chaparral': { model: 'mature-chaparral', coefficientASeconds: 83.9, exponentB: -1.04, source: 'Albini (1983) INT-RP-309 Table 4, fuel model 4' },
  'young-chaparral': { model: 'young-chaparral', coefficientASeconds: 94.4, exponentB: -.881, source: 'Albini (1983) INT-RP-309 Table 4, fuel model 5' },
  'dormant-brush': { model: 'dormant-brush', coefficientASeconds: 74.1, exponentB: -.906, source: 'Albini (1983) INT-RP-309 Table 4, fuel model 6' },
  'southern-rough': { model: 'southern-rough', coefficientASeconds: 75.1, exponentB: -.884, source: 'Albini (1983) INT-RP-309 Table 4, fuel model 7' },
  'overgrown-slash': { model: 'overgrown-slash', coefficientASeconds: 66.1, exponentB: -.810, source: 'Albini (1983) INT-RP-309 Table 4, fuel model 10' },
  'light-conifer-slash': { model: 'light-conifer-slash', coefficientASeconds: 63.6, exponentB: -.776, source: 'Albini (1983) INT-RP-309 Table 4, fuel model 11' },
  'medium-conifer-slash': { model: 'medium-conifer-slash', coefficientASeconds: 69.6, exponentB: -.818, source: 'Albini (1983) INT-RP-309 Table 4, fuel model 12' },
  'heavy-conifer-slash': { model: 'heavy-conifer-slash', coefficientASeconds: 69.6, exponentB: -.835, source: 'Albini (1983) INT-RP-309 Table 4, fuel model 13' },
});
/**
 * Albini Eqs. (2)–(4), (7)–(8) and the cited Chase (1981) flat-terrain fall
 * transport. Inputs are Byram intensity in MW m⁻¹ (converted to kW m⁻¹) and
 * 10-m wind in m s⁻¹. Applies only to Table-4 no-timber surface models and
 * 5–30 m s⁻¹, the winds tabulated by Albini; callers reject all other cases.
 */
export function albiniMaximumDistanceM(intensityMWPerM: number, tenMeterWindMps: number, model: AlbiniSurfaceFuelModel = 'short-grass'): number {
  const metadata = ALBINI_SURFACE_FUEL_METADATA[model];
  if (!metadata || !(intensityMWPerM > 0) || !(tenMeterWindMps >= 5 && tenMeterWindMps <= 30) || !Number.isFinite(intensityMWPerM) || !Number.isFinite(tenMeterWindMps)) return 0;
  const thermalEnergyKJPerM = intensityMWPerM * 1000 * metadata.coefficientASeconds * Math.pow(tenMeterWindMps, metadata.exponentB);
  const heightM = .173 * Math.sqrt(thermalEnergyKJPerM);
  if (!(heightM > 0) || !Number.isFinite(heightM)) return 0;
  const windAtHeight = tenMeterWindMps * Math.pow(heightM / 10, 1 / 7);
  const loftDriftM = 2.78 * windAtHeight * Math.sqrt(heightM);
  // Chase's flat-terrain relation uses the effective cover height selected in
  // Albini's examples: short grass's 1.93 m cover gives 1.86, while the
  // chaparral example's surface cover gives 2.17. Never borrow chaparral's
  // coefficient for unrelated FBFM40 timber fuels.
  const fallCoefficient = model === 'mature-chaparral' ? 2.17 : 1.86;
  const windAt6KmH = tenMeterWindMps * Math.pow(.6, 1 / 7) * 3.6;
  const fallDistanceM = fallCoefficient * windAt6KmH * Math.sqrt(heightM);
  const distance = loftDriftM + fallDistanceM;
  return Number.isFinite(distance) && distance > 0 ? distance : 0;
}

/** RandomFront 2.3 Eqs. (5)–(12), SI inputs (I in MW m⁻¹, Hc in MJ kg⁻¹). */
export function randomFrontParameters(intensityMWPerM: number, windMps: number): RandomFrontParameters | null {
  const c = RANDOM_FRONT;
  if (!(intensityMWPerM > 0) || !(windMps > 0) || !Number.isFinite(intensityMWPerM) || !Number.isFinite(windMps)) return null;
  const gasVelocity = 9.35 * Math.cbrt((intensityMWPerM * 1000) / (c.heatCombustionMJkg * 1000));
  const loftableRadiusM = (c.rhoAirKgM3 * gasVelocity * gasVelocity) / (2 * c.dragCoefficient * c.rhoFuelKgM3 * c.gravityMps2);
  if (!(loftableRadiusM >= c.radiusM) || !Number.isFinite(loftableRadiusM)) return null;
  const loftHeightM = 1.46 * (c.rhoFuelKgM3 / c.rhoAirKgM3) * (Math.pow(loftableRadiusM, 2.5) / (c.dragCoefficient * Math.pow(c.radiusM, 1.5)));
  const muM = loftHeightM * Math.sqrt((3 * c.rhoAirKgM3 * c.dragCoefficient) / (2 * c.rhoFuelKgM3));
  const sigma = Math.log((windMps * windMps) / (c.radiusM * c.gravityMps2)) / (2 * c.percentileZ);
  return muM > 0 && sigma > 0 && Number.isFinite(muM) && Number.isFinite(sigma) ? { muM, sigma, loftableRadiusM, loftHeightM } : null;
}
function normalCdf(x: number): number { const sign = x < 0 ? -1 : 1; const z = Math.abs(x) / Math.SQRT2; const t = 1 / (1 + .3275911 * z); const erf = 1 - (((((1.061405429*t - 1.453152027)*t + 1.421413741)*t - .284496736)*t + .254829592)*t) * Math.exp(-z*z); return .5 * (1 + sign * erf); }
function inverseNormal(p: number): number { const a0=-39.6968302866538,a1=220.946098424521,a2=-275.928510446969,a3=138.357751867269,a4=-30.6647980661472,a5=2.50662827745924,b0=-54.4760987982241,b1=161.585836858041,b2=-155.698979859887,b3=66.8013118877197,b4=-13.2806815528857,c0=-.00778489400243029,c1=-.322396458041136,c2=-2.40075827716184,c3=-2.54973253934373,c4=4.37466414146497,c5=2.93816398269878,d0=.00778469570904146,d1=.32246712907004,d2=2.445134137143,d3=3.75440866190742; if (!(p>0&&p<1)) return p===0?-Infinity:p===1?Infinity:NaN; if(p<.02425){const q=Math.sqrt(-2*Math.log(p));return (((((c0*q+c1)*q+c2)*q+c3)*q+c4)*q+c5)/((((d0*q+d1)*q+d2)*q+d3)*q+1);} if(p>.97575){const q=Math.sqrt(-2*Math.log(1-p));return -(((((c0*q+c1)*q+c2)*q+c3)*q+c4)*q+c5)/((((d0*q+d1)*q+d2)*q+d3)*q+1);} const q=p-.5,r=q*q;return (((((a0*r+a1)*r+a2)*r+a3)*r+a4)*r+a5)*q/(((((b0*r+b1)*r+b2)*r+b3)*r+b4)*r+1); }
/** Samples the conditional lognormal q(l | 0 ≤ l ≤ Dmax) by inverse CDF: no retries, no cap extrapolation. */
export function sampleConditionalRandomFrontDistanceM(parameters: RandomFrontParameters, dmaxM: number, rng: Rng): number | null { if (!(dmaxM > 0) || !(parameters.muM > 0) || !(parameters.sigma > 0)) return null; const upper=normalCdf(Math.log(dmaxM/parameters.muM)/parameters.sigma); if (!(upper>0)||!Number.isFinite(upper)) return null; const p=Math.max(Number.MIN_VALUE,Math.min(1-Number.EPSILON,rng()*upper)); const distance=parameters.muM*Math.exp(parameters.sigma*inverseNormal(p)); return Number.isFinite(distance)&&distance>=0&&distance<=dmaxM?distance:null; }

export interface EvtEligibility { readonly code: number; readonly officialClassName: string; readonly officialDescription: string; readonly sourceUrl: string; readonly citation: string; }
/** Immutable, versioned transcription of the LF2024 EVT CONUS legend (released 2025-06). */
export const LF2024_EVT_ELIGIBILITY_LEGEND_VERSION = 'LF2024 EVT CONUS 2025-06-27' as const;
const LF2024_EVT_LEGEND_URL = 'https://www.landfire.gov/evt.php';
export const DOUGLAS_FIR_EVT_ELIGIBILITY: readonly EvtEligibility[] = Object.freeze([
  { code: 7018, officialClassName: 'East Cascades Mesic Montane Mixed-Conifer Forest and Woodland', officialDescription: 'Douglas-fir is a co-dominant with grand fir and white fir.', sourceUrl: LF2024_EVT_LEGEND_URL, citation: 'LANDFIRE LF2024 EVT CONUS legend, 2025-06-27.' },
  { code: 7027, officialClassName: 'Mediterranean California Dry-Mesic Mixed Conifer Forest and Woodland', officialDescription: 'Douglas-fir is a co-dominant with ponderosa pine and lodgepole pine.', sourceUrl: LF2024_EVT_LEGEND_URL, citation: 'LANDFIRE LF2024 EVT CONUS legend, 2025-06-27.' },
  { code: 7035, officialClassName: 'North Pacific Dry Douglas-fir-(Madrone) Forest and Woodland', officialDescription: 'Douglas-fir is the dominant tree.', sourceUrl: LF2024_EVT_LEGEND_URL, citation: 'LANDFIRE LF2024 EVT CONUS legend, 2025-06-27.' },
  { code: 7037, officialClassName: 'North Pacific Maritime Dry-Mesic Douglas-fir-Western Hemlock Forest', officialDescription: 'Douglas-fir and western hemlock are co-dominant.', sourceUrl: LF2024_EVT_LEGEND_URL, citation: 'LANDFIRE LF2024 EVT CONUS legend, 2025-06-27.' },
  { code: 7166, officialClassName: 'Middle Rocky Mountain Montane Douglas-fir Forest and Woodland', officialDescription: 'Douglas-fir is the dominant tree.', sourceUrl: LF2024_EVT_LEGEND_URL, citation: 'LANDFIRE LF2024 EVT CONUS legend, 2025-06-27.' },
]);
export function evtEligibility(code: number): EvtEligibility | null { for (const entry of DOUGLAS_FIR_EVT_ELIGIBILITY) if (entry.code === code) return entry; return null; }
export function isDouglasFirEligibleEvt(code: number): boolean { return evtEligibility(code) !== null; }

export const EMBER_EVENT_CAPACITY = 4096;
export const EmberEventOutcome = { Rejected: 0, Ignited: 1 } as const;
export type EmberAlbiniMapping = typeof FBFM40_ALBINI_APPROXIMATION_DISCLOSURE;
export interface EmberEvent { readonly tick:number; readonly sourceCell:number; readonly landingCell:number; readonly distanceM:number; readonly intensityMWPerM:number; readonly windMps:number; readonly evtCode:number; readonly provenance: typeof EMBER_CALIBRATION_PROVENANCE[number]; readonly outcome:number; readonly reason: EmberDiagnosticReason; readonly transport: typeof SPHERICAL_PROXY_DISCLOSURE; readonly albiniModel: AlbiniSurfaceFuelModel | null; readonly albiniMapping: EmberAlbiniMapping; }
/** Fixed typed storage. `push` performs no transient array or object allocation. `version` bumps on `push`/`clear`; `snapshot()` reuses the previous array when unchanged. */
export class EmberEventRing {
  readonly tick=new Int32Array(EMBER_EVENT_CAPACITY); readonly sourceCell=new Int32Array(EMBER_EVENT_CAPACITY); readonly landingCell=new Int32Array(EMBER_EVENT_CAPACITY); readonly distanceM=new Float32Array(EMBER_EVENT_CAPACITY); readonly intensityMWPerM=new Float32Array(EMBER_EVENT_CAPACITY); readonly windMps=new Float32Array(EMBER_EVENT_CAPACITY); readonly evtCode=new Int16Array(EMBER_EVENT_CAPACITY); readonly provenance=new Uint8Array(EMBER_EVENT_CAPACITY); readonly outcome=new Uint8Array(EMBER_EVENT_CAPACITY); readonly reason=new Uint8Array(EMBER_EVENT_CAPACITY); private cursor=0; private count=0; private ver=0; private snapshotVersion=-1; private snapshotCache:readonly EmberEvent[]=[];
  readonly albiniModel=new Uint8Array(EMBER_EVENT_CAPACITY);
  push(tick:number,sourceCell:number,landingCell:number,distanceM:number,intensityMWPerM:number,windMps:number,evtCode:number,provenance:EmberCalibrationProvenanceCode,outcome:number,reason:EmberDiagnosticReasonCode,albiniModel:EmberAlbiniModelCode=EmberAlbiniModelCode.None):void { const i=this.cursor; this.tick[i]=tick;this.sourceCell[i]=sourceCell;this.landingCell[i]=landingCell;this.distanceM[i]=distanceM;this.intensityMWPerM[i]=intensityMWPerM;this.windMps[i]=windMps;this.evtCode[i]=evtCode;this.provenance[i]=provenance;this.outcome[i]=outcome;this.reason[i]=reason;this.albiniModel[i]=albiniModel;this.cursor=(i+1)%EMBER_EVENT_CAPACITY;if(this.count<EMBER_EVENT_CAPACITY)this.count++;this.ver=(this.ver+1)>>>0; }
  clear():void{this.cursor=0;this.count=0;this.ver=(this.ver+1)>>>0;} get size():number{return this.count;} get version():number{return this.ver;}
  entries():readonly EmberEvent[]{const out:EmberEvent[]=[];const start=(this.cursor-this.count+EMBER_EVENT_CAPACITY)%EMBER_EVENT_CAPACITY;for(let n=0;n<this.count;n++){const i=(start+n)%EMBER_EVENT_CAPACITY;out.push({tick:this.tick[i],sourceCell:this.sourceCell[i],landingCell:this.landingCell[i],distanceM:this.distanceM[i],intensityMWPerM:this.intensityMWPerM[i],windMps:this.windMps[i],evtCode:this.evtCode[i],provenance:EMBER_CALIBRATION_PROVENANCE[this.provenance[i]]!,outcome:this.outcome[i],reason:EMBER_DIAGNOSTIC_REASONS[this.reason[i]]!,transport:SPHERICAL_PROXY_DISCLOSURE,albiniModel:EMBER_ALBINI_MODELS[this.albiniModel[i]] ?? null,albiniMapping:FBFM40_ALBINI_APPROXIMATION_DISCLOSURE});}return out;}
  /** Version-gated materialization: identity-stable across quiet ticks, a fresh array iff content changed since the last call. */
  snapshot():readonly EmberEvent[]{ if(this.snapshotVersion!==this.ver){this.snapshotCache=this.entries();this.snapshotVersion=this.ver;} return this.snapshotCache; }
}
