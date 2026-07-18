/**
 * Rothermel surface-fire model (USDA Forest Service Research Paper INT-115,
 * Rothermel 1972), with Albini's 1976 FIREMOD weighting corrections.
 *
 * Fuel parameters are the Scott & Burgan 40-model catalog as published by
 * BehavePlus/FireLib and reproduced by Pyretechnics 2024. The catalog uses
 * US customary units internally (ft, lb, Btu, min); this module is the sole
 * conversion boundary from public SI wind and percent-dry-mass moisture.
 *
 * Dynamic herbaceous loading needs live moisture, which is not an engine input.
 * Until a live-fuel contract exists, the documented Scott & Burgan benchmark
 * value of 90% is fixed here for both live herbaceous and live woody fuel.
 * At 90%, dynamic herbaceous models transfer one third of herb load to dead 1h.
 * All per-model terms independent of cell moisture/wind/slope are precomputed.
 */

const MPS_TO_FT_PER_MIN = 196.8503937007874;
const FT_TO_M = 0.3048;
const FT_PER_MIN_TO_MPH = 60 / 5280;
const LIVE_HERB_MOISTURE = 0.9;
const LIVE_WOODY_MOISTURE = 0.9;
const PARTICLE_DENSITY_LB_FT3 = 32;
const TOTAL_MINERAL = 0.0555;
const EFFECTIVE_MINERAL = 0.01;
const MINERAL_DAMPING = 0.174 * Math.pow(EFFECTIVE_MINERAL, -0.19);
const EPSILON = 1e-9;

/** Public moisture values are percentage points of oven-dry fuel mass. */
export type DeadFuelMoisturePct = number;

interface CompactFuelBed {
  readonly depthFt: number;
  readonly deadExtinctionPct: number;
  readonly heatKBTUPerLb: number;
  readonly load1h: number;
  readonly load10h: number;
  readonly load100h: number;
  readonly loadLiveHerb: number;
  readonly loadLiveWoody: number;
  readonly sav1h: number;
  readonly sav10h: number;
  readonly sav100h: number;
  readonly savLiveHerb: number;
  readonly savLiveWoody: number;
}

interface PreparedFuelBed {
  readonly burnable: boolean;
  readonly deadExtinction: number;
  readonly heatBtuPerLb: number;
  readonly load1h: number;
  readonly load10h: number;
  readonly load100h: number;
  readonly loadDeadHerb: number;
  readonly loadLiveHerb: number;
  readonly loadLiveWoody: number;
  readonly sav1h: number;
  readonly sav10h: number;
  readonly sav100h: number;
  readonly savDeadHerb: number;
  readonly savLiveHerb: number;
  readonly savLiveWoody: number;
  readonly f1h: number;
  readonly f10h: number;
  readonly f100h: number;
  readonly fDeadHerb: number;
  readonly fLiveHerb: number;
  readonly fLiveWoody: number;
  readonly fDead: number;
  readonly fLive: number;
  readonly g1h: number;
  readonly g10h: number;
  readonly g100h: number;
  readonly gDeadHerb: number;
  readonly gLiveHerb: number;
  readonly gLiveWoody: number;
  readonly sigmaPrime: number;
  readonly beta: number;
  readonly betaRatio: number;
  readonly reactionVelocity: number;
  readonly fluxRatio: number;
  readonly bulkDensity: number;
  readonly epsilon1h: number;
  readonly epsilon10h: number;
  readonly epsilon100h: number;
  readonly epsilonDeadHerb: number;
  readonly epsilonLiveHerb: number;
  readonly epsilonLiveWoody: number;
  readonly liveLoadingFactor: number;
  readonly deadLoadingFactor: number;
  readonly deadLoading1h: number;
  readonly deadLoading10h: number;
  readonly deadLoading100h: number;
  readonly deadNetLoad: number;
  readonly liveNetLoad: number;
  readonly heatSink1h: number;
  readonly heatSink10h: number;
  readonly heatSink100h: number;
  readonly heatSinkLive: number;
  readonly windAdjustmentFactor: number;
  readonly windB: number;
  readonly windC: number;
  readonly windE: number;
}

function bed(
  depthFt: number,
  deadExtinctionPct: number,
  heatKBTUPerLb: number,
  load1h: number,
  load10h: number,
  load100h: number,
  loadLiveHerb: number,
  loadLiveWoody: number,
  sav1h: number,
  sav10h: number,
  sav100h: number,
  savLiveHerb: number,
  savLiveWoody: number,
): CompactFuelBed {
  return { depthFt, deadExtinctionPct, heatKBTUPerLb, load1h, load10h, load100h, loadLiveHerb, loadLiveWoody, sav1h, sav10h, sav100h, savLiveHerb, savLiveWoody };
}

/** Scott & Burgan (2005), RMRS-GTR-153 table 8; loads are lb/ft². */
const COMPACT_FUEL_BEDS: Readonly<Record<number, CompactFuelBed>> = {
  101: bed(0.4,15,8, .0046,0,0,.0138,0, 2200,109,30,2000,0),
  102: bed(1.0,15,8, .0046,0,0,.0459,0, 2000,109,30,1800,0),
  103: bed(2.0,30,8, .0046,.0184,0,.0689,0, 1500,109,30,1300,0),
  104: bed(2.0,15,8, .0115,0,0,.0872,0, 2000,109,30,1800,0),
  105: bed(1.5,40,8, .0184,0,0,.1148,0, 1800,109,30,1600,0),
  106: bed(1.5,40,9, .0046,0,0,.1561,0, 2200,109,30,2000,0),
  107: bed(3.0,15,8, .0459,0,0,.2479,0, 2000,109,30,1800,0),
  108: bed(4.0,30,8, .0230,.0459,0,.3352,0, 1500,109,30,1300,0),
  109: bed(5.0,40,8, .0459,.0459,0,.4132,0, 1800,109,30,1600,0),
  121: bed(.9,15,8, .0092,0,0,.0230,.0298, 2000,109,30,1800,1800),
  122: bed(1.5,15,8, .0230,.0230,0,.0275,.0459, 2000,109,30,1800,1800),
  123: bed(1.8,40,8, .0138,.0115,0,.0666,.0574, 1800,109,30,1600,1600),
  124: bed(2.1,40,8, .0872,.0138,.0046,.1561,.3260, 1800,109,30,1600,1600),
  141: bed(1,15,8, .0115,.0115,0,.0069,.0597, 2000,109,30,1800,1600),
  142: bed(1,15,8, .0620,.1102,.0344,0,.1768, 2000,109,30,0,1600),
  143: bed(2.4,40,8, .0207,.1377,0,0,.2847, 1600,109,30,0,1400),
  144: bed(3,30,8, .0390,.0528,.0092,0,.1171, 2000,109,30,1800,1600),
  145: bed(6,15,8, .1653,.0964,0,0,.1331, 750,109,30,0,1600),
  146: bed(2,30,8, .1331,.0666,0,0,.0643, 750,109,30,0,1600),
  147: bed(6,15,8, .1607,.2433,.1010,0,.1561, 750,109,30,0,1600),
  148: bed(3,40,8, .0941,.1561,.0390,0,.1997, 750,109,30,0,1600),
  149: bed(4.4,40,8, .2066,.1125,0,.0712,.3214, 750,109,30,1800,1500),
  161: bed(.6,20,8, .0092,.0413,.0689,.0092,.0413, 2000,109,30,1800,1600),
  162: bed(1,30,8, .0436,.0826,.0574,0,.0092, 2000,109,30,0,1600),
  163: bed(1.3,30,8, .0505,.0069,.0115,.0298,.0505, 1800,109,30,1600,1400),
  164: bed(.5,12,8, .2066,0,0,0,.0918, 2300,109,30,0,2000),
  165: bed(1,25,8, .1837,.1837,.1377,0,.1377, 1500,109,30,0,750),
  181: bed(.2,30,8, .0459,.1010,.1653,0,0, 2000,109,30,0,0),
  182: bed(.2,25,8, .0643,.1056,.1010,0,0, 2000,109,30,0,0),
  183: bed(.3,20,8, .0230,.1010,.1286,0,0, 2000,109,30,0,0),
  184: bed(.4,25,8, .0230,.0689,.1928,0,0, 2000,109,30,0,0),
  185: bed(.6,25,8, .0528,.1148,.2020,0,0, 2000,109,30,0,1600),
  186: bed(.3,25,8, .1102,.0551,.0551,0,0, 2000,109,30,0,0),
  187: bed(.4,25,8, .0138,.0643,.3719,0,0, 2000,109,30,0,0),
  188: bed(.3,35,8, .2663,.0643,.0505,0,0, 1800,109,30,0,0),
  189: bed(.6,35,8, .3053,.1515,.1905,0,0, 1800,109,30,0,1600),
  201: bed(1,25,8, .0689,.1377,.5051,0,0, 2000,109,30,0,0),
  202: bed(1,25,8, .2066,.1951,.1837,0,0, 2000,109,30,0,0),
  203: bed(1.2,25,8, .2525,.1263,.1377,0,0, 2000,109,30,0,0),
  204: bed(2.7,25,8, .2410,.1607,.2410,0,0, 2000,109,30,0,0),
};

function sizeClass(sav: number): number {
  return sav >= 1200 ? 1 : sav >= 192 ? 2 : sav >= 96 ? 3 : sav >= 48 ? 4 : sav >= 16 ? 5 : 6;
}

function sameClassWeight(targetSav: number, aSav: number, a: number, bSav: number, b: number, cSav = 0, c = 0, dSav = 0, d = 0): number {
  const target = sizeClass(targetSav);
  return (sizeClass(aSav) === target ? a : 0) + (sizeClass(bSav) === target ? b : 0) + (sizeClass(cSav) === target ? c : 0) + (sizeClass(dSav) === target ? d : 0);
}

function prepareFuelBed(c: CompactFuelBed): PreparedFuelBed {
  for (const value of Object.values(c)) {
    if (!Number.isFinite(value) || value < 0) throw new Error('Invalid Rothermel fuel parameter');
  }
  if (c.depthFt <= 0 || c.deadExtinctionPct <= 0 || c.heatKBTUPerLb <= 0 || c.sav1h <= 0) {
    throw new Error('Invalid burnable Rothermel fuel bed');
  }

  const greenFraction = Math.max(0, Math.min(1, LIVE_HERB_MOISTURE / 0.9 - 1 / 3));
  const loadDeadHerb = c.loadLiveHerb * (1 - greenFraction);
  const loadLiveHerb = c.loadLiveHerb * greenFraction;
  const savDeadHerb = c.savLiveHerb;
  const area1 = c.sav1h * c.load1h / PARTICLE_DENSITY_LB_FT3;
  const area10 = c.sav10h * c.load10h / PARTICLE_DENSITY_LB_FT3;
  const area100 = c.sav100h * c.load100h / PARTICLE_DENSITY_LB_FT3;
  const areaDeadHerb = savDeadHerb * loadDeadHerb / PARTICLE_DENSITY_LB_FT3;
  const areaLiveHerb = c.savLiveHerb * loadLiveHerb / PARTICLE_DENSITY_LB_FT3;
  const areaLiveWoody = c.savLiveWoody * c.loadLiveWoody / PARTICLE_DENSITY_LB_FT3;
  const deadArea = area1 + area10 + area100 + areaDeadHerb;
  const liveArea = areaLiveHerb + areaLiveWoody;
  const totalArea = deadArea + liveArea;
  const f1h = deadArea > 0 ? area1 / deadArea : 0;
  const f10h = deadArea > 0 ? area10 / deadArea : 0;
  const f100h = deadArea > 0 ? area100 / deadArea : 0;
  const fDeadHerb = deadArea > 0 ? areaDeadHerb / deadArea : 0;
  const fLiveHerb = liveArea > 0 ? areaLiveHerb / liveArea : 0;
  const fLiveWoody = liveArea > 0 ? areaLiveWoody / liveArea : 0;
  const fDead = totalArea > 0 ? deadArea / totalArea : 0;
  const fLive = totalArea > 0 ? liveArea / totalArea : 0;
  const g1h = sameClassWeight(c.sav1h, c.sav1h, f1h, c.sav10h, f10h, c.sav100h, f100h, savDeadHerb, fDeadHerb);
  const g10h = sameClassWeight(c.sav10h, c.sav1h, f1h, c.sav10h, f10h, c.sav100h, f100h, savDeadHerb, fDeadHerb);
  const g100h = sameClassWeight(c.sav100h, c.sav1h, f1h, c.sav10h, f10h, c.sav100h, f100h, savDeadHerb, fDeadHerb);
  const gDeadHerb = sameClassWeight(savDeadHerb, c.sav1h, f1h, c.sav10h, f10h, c.sav100h, f100h, savDeadHerb, fDeadHerb);
  const gLiveHerb = sameClassWeight(c.savLiveHerb, c.savLiveHerb, fLiveHerb, c.savLiveWoody, fLiveWoody);
  const gLiveWoody = sameClassWeight(c.savLiveWoody, c.savLiveHerb, fLiveHerb, c.savLiveWoody, fLiveWoody);
  const sigmaDead = f1h*c.sav1h + f10h*c.sav10h + f100h*c.sav100h + fDeadHerb*savDeadHerb;
  const sigmaLive = fLiveHerb*c.savLiveHerb + fLiveWoody*c.savLiveWoody;
  const sigmaPrime = fDead*sigmaDead + fLive*sigmaLive;
  const totalLoad = c.load1h + c.load10h + c.load100h + loadDeadHerb + loadLiveHerb + c.loadLiveWoody;
  const beta = totalLoad / (PARTICLE_DENSITY_LB_FT3 * c.depthFt);
  const betaOptimum = 3.348 * Math.pow(sigmaPrime, -0.8189);
  const betaRatio = beta / betaOptimum;
  const reactionA = 133 * Math.pow(sigmaPrime, -0.7913);
  const sigma15 = Math.pow(sigmaPrime, 1.5);
  const maxReactionVelocity = sigma15 / (495 + 0.0594 * sigma15);
  const reactionVelocity = maxReactionVelocity * Math.pow(betaRatio, reactionA) * Math.exp(reactionA * (1 - betaRatio));
  const fluxRatio = Math.exp((0.792 + 0.681 * Math.sqrt(sigmaPrime)) * (beta + 0.1)) / (192 + 0.2595 * sigmaPrime);
  const heating = (sav: number) => sav > 0 ? Math.exp(-138 / sav) : 0;
  const liveLoadingFactor = loadLiveHerb * (c.savLiveHerb > 0 ? Math.exp(-500/c.savLiveHerb) : 0) + c.loadLiveWoody * (c.savLiveWoody > 0 ? Math.exp(-500/c.savLiveWoody) : 0);
  const deadLoading1h = c.load1h*heating(c.sav1h) + loadDeadHerb*heating(savDeadHerb);
  const deadLoading10h = c.load10h*heating(c.sav10h);
  const deadLoading100h = c.load100h*heating(c.sav100h);
  const deadLoadingFactor = deadLoading1h + deadLoading10h + deadLoading100h;
  const deadNetLoad = (g1h*c.load1h + g10h*c.load10h + g100h*c.load100h + gDeadHerb*loadDeadHerb) * (1-TOTAL_MINERAL);
  const liveNetLoad = (gLiveHerb*loadLiveHerb + gLiveWoody*c.loadLiveWoody) * (1-TOTAL_MINERAL);
  const heatSink1h = fDead*(f1h*heating(c.sav1h) + fDeadHerb*heating(savDeadHerb));
  const heatSink10h = fDead*f10h*heating(c.sav10h);
  const heatSink100h = fDead*f100h*heating(c.sav100h);
  const heatSinkLive = fLive*(fLiveHerb*heating(c.savLiveHerb)*(250+1116*LIVE_HERB_MOISTURE) + fLiveWoody*heating(c.savLiveWoody)*(250+1116*LIVE_WOODY_MOISTURE));
  return {
    burnable: true, deadExtinction: c.deadExtinctionPct * .01, heatBtuPerLb: c.heatKBTUPerLb * 1000,
    load1h:c.load1h, load10h:c.load10h, load100h:c.load100h, loadDeadHerb, loadLiveHerb, loadLiveWoody:c.loadLiveWoody,
    sav1h:c.sav1h, sav10h:c.sav10h, sav100h:c.sav100h, savDeadHerb, savLiveHerb:c.savLiveHerb, savLiveWoody:c.savLiveWoody,
    f1h,f10h,f100h,fDeadHerb,fLiveHerb,fLiveWoody,fDead,fLive,g1h,g10h,g100h,gDeadHerb,gLiveHerb,gLiveWoody,
    sigmaPrime,beta,betaRatio,reactionVelocity,fluxRatio,bulkDensity:totalLoad/c.depthFt,
    epsilon1h:heating(c.sav1h), epsilon10h:heating(c.sav10h), epsilon100h:heating(c.sav100h), epsilonDeadHerb:heating(savDeadHerb), epsilonLiveHerb:heating(c.savLiveHerb), epsilonLiveWoody:heating(c.savLiveWoody),
    liveLoadingFactor,
    deadLoadingFactor,deadLoading1h,deadLoading10h,deadLoading100h,deadNetLoad,liveNetLoad,
    heatSink1h,heatSink10h,heatSink100h,heatSinkLive,
    windAdjustmentFactor:.87*1.83/Math.log((20+.36*c.depthFt)/(.13*c.depthFt)),
    windB:.02526*Math.pow(sigmaPrime,.54), windC:7.47*Math.exp(-.133*Math.pow(sigmaPrime,.55)), windE:.715*Math.exp(-3.59*sigmaPrime*1e-4),
  };
}

const PREPARED: readonly (PreparedFuelBed | undefined)[] = (() => {
  const out = new Array<PreparedFuelBed | undefined>(256);
  for (const [code, params] of Object.entries(COMPACT_FUEL_BEDS)) out[Number(code)] = prepareFuelBed(params);
  return out;
})();

export function hasRothermelFuelModel(code: number): boolean {
  return code === 91 || code === 92 || code === 93 || code === 98 || code === 99 || PREPARED[code] !== undefined;
}

/** Convert the public 10 m wind to unsheltered midflame wind (Albini & Baughman 1979). */
export function midflameWindSpeedMps(fuelCode: number, tenMeterWindSpeedMps: number): number {
  const model = PREPARED[fuelCode];
  return model ? Math.max(0, tenMeterWindSpeedMps) * model.windAdjustmentFactor : 0;
}

function fuelMoistureDamping(fuelMoistureFraction: number, extinctionFraction: number): number {
  const ratio = fuelMoistureFraction / extinctionFraction;
  return ratio >= 1 ? 0 : 1 - 2.59*ratio + 5.11*ratio*ratio - 3.52*ratio*ratio*ratio;
}


/**
 * Scalar-only directional surface ROS for the per-neighbor spread hot path.
 * Direction vectors use east/north components; `slopeGrade` is rise/run and
 * points upslope. This function deliberately does not construct a result
 * object: local spread needs only a number.
 */
export function rothermelSpreadRateMPerMin(
  fuelCode: number,
  deadFuelMoisture1hPct: DeadFuelMoisturePct,
  deadFuelMoisture10hPct: DeadFuelMoisturePct,
  deadFuelMoisture100hPct: DeadFuelMoisturePct,
  midflameWindSpeedMps: number,
  windTowardE: number,
  windTowardN: number,
  slopeGrade: number,
  slopeTowardE: number,
  slopeTowardN: number,
  spreadTowardE: number,
  spreadTowardN: number,
): number {
  const m = PREPARED[fuelCode];
  if (!m) return 0;
  const m1 = deadFuelMoisture1hPct * .01;
  const m10 = deadFuelMoisture10hPct * .01;
  const m100 = deadFuelMoisture100hPct * .01;
  const deadWeighted = m.f1h*m1 + m.f10h*m10 + m.f100h*m100 + m.fDeadHerb*m1;
  const deadEta = fuelMoistureDamping(deadWeighted, m.deadExtinction);
  const deadMoistureFactor = m1*m.deadLoading1h + m10*m.deadLoading10h + m100*m.deadLoading100h;
  const liveExtinction = m.deadLoadingFactor > EPSILON && m.liveLoadingFactor > EPSILON
    ? Math.max(m.deadExtinction, 2.9*(m.deadLoadingFactor/m.liveLoadingFactor)*(1-(deadMoistureFactor/m.deadLoadingFactor)/m.deadExtinction)-.226)
    : m.deadExtinction;
  const liveWeighted = m.fLiveHerb*LIVE_HERB_MOISTURE + m.fLiveWoody*LIVE_WOODY_MOISTURE;
  const liveEta = fuelMoistureDamping(liveWeighted, liveExtinction);
  const reactionIntensity = m.reactionVelocity * m.heatBtuPerLb * MINERAL_DAMPING * (m.deadNetLoad*deadEta + m.liveNetLoad*liveEta);
  if (!(reactionIntensity > 0)) return 0;
  const heatSink = m.bulkDensity * (
    m.heatSink1h*(250+1116*m1) +
    m.heatSink10h*(250+1116*m10) +
    m.heatSink100h*(250+1116*m100) +
    m.heatSinkLive
  );
  if (!(heatSink > 0)) return 0;
  const baseRosFtMin = reactionIntensity * m.fluxRatio / heatSink;
  const windFtMin = Math.max(0, midflameWindSpeedMps) * MPS_TO_FT_PER_MIN;
  const phiWind = windFtMin > 0 ? m.windC*Math.pow(windFtMin,m.windB)*Math.pow(m.betaRatio,-m.windE) : 0;
  const phiSlope = slopeGrade > 0 ? 5.275*Math.pow(m.beta,-.3)*slopeGrade*slopeGrade : 0;
  let phiE = phiWind*windTowardE + phiSlope*slopeTowardE;
  let phiN = phiWind*windTowardN + phiSlope*slopeTowardN;
  let phiMagnitude = Math.hypot(phiE, phiN);
  let effectiveWindFtMin = phiMagnitude > 0 ? Math.pow(phiMagnitude/(m.windC*Math.pow(m.betaRatio,-m.windE)),1/m.windB) : 0;
  const maxEffectiveWindFtMin = .9*reactionIntensity;
  if (effectiveWindFtMin > maxEffectiveWindFtMin && effectiveWindFtMin > 0) {
    effectiveWindFtMin = maxEffectiveWindFtMin;
    const limitedPhi = m.windC*Math.pow(effectiveWindFtMin,m.windB)*Math.pow(m.betaRatio,-m.windE);
    const phiScale = limitedPhi/phiMagnitude;
    phiE *= phiScale;
    phiN *= phiScale;
    phiMagnitude = limitedPhi;
  }
  const maxRosFtMin = baseRosFtMin*(1+phiMagnitude);
  if (phiMagnitude <= EPSILON) return maxRosFtMin * FT_TO_M;
  const maxE = phiE/phiMagnitude;
  const maxN = phiN/phiMagnitude;
  const cosOffset = Math.max(-1, Math.min(1, maxE*spreadTowardE + maxN*spreadTowardN));
  const effectiveWindMph = effectiveWindFtMin*FT_PER_MIN_TO_MPH;
  const lengthToWidth = 1 + .25*effectiveWindMph;
  const eccentricity = Math.sqrt(lengthToWidth*lengthToWidth-1)/lengthToWidth;
  return maxRosFtMin*((1-eccentricity)/(1-eccentricity*cosOffset)) * FT_TO_M;
}

/**
 * Result of one directional Rothermel evaluation for once-per-source
 * spotting. `byramFirelineIntensityMWPerM` is Byram's $I = H w R$: heat
 * released per unit area (Btu ft⁻²) multiplied by directional ROS (ft min⁻¹),
 * converted once with 1 Btu = 1.055056 kJ and 1 ft = 0.3048 m.
 */
export interface RothermelResult {
  readonly spreadRateMPerMin: number;
  readonly byramFirelineIntensityMWPerM: number;
}

const BTU_PER_FT_MIN_TO_MW_PER_M = 1.055056 / (60 * FT_TO_M) / 1000;

/** Computes Byram's consumed-fuel heat term without creating an intermediate object. */
function byramHeatPerAreaBtuFt2(
  fuelCode: number,
  deadFuelMoisture1hPct: DeadFuelMoisturePct,
  deadFuelMoisture10hPct: DeadFuelMoisturePct,
  deadFuelMoisture100hPct: DeadFuelMoisturePct,
): number {
  const m = PREPARED[fuelCode];
  if (!m) return 0;
  const m1 = deadFuelMoisture1hPct * .01;
  const m10 = deadFuelMoisture10hPct * .01;
  const m100 = deadFuelMoisture100hPct * .01;
  const deadWeighted = m.f1h*m1 + m.f10h*m10 + m.f100h*m100 + m.fDeadHerb*m1;
  const deadEta = fuelMoistureDamping(deadWeighted, m.deadExtinction);
  const deadMoistureFactor = m1*m.deadLoading1h + m10*m.deadLoading10h + m100*m.deadLoading100h;
  const liveExtinction = m.deadLoadingFactor > EPSILON && m.liveLoadingFactor > EPSILON
    ? Math.max(m.deadExtinction, 2.9*(m.deadLoadingFactor/m.liveLoadingFactor)*(1-(deadMoistureFactor/m.deadLoadingFactor)/m.deadExtinction)-.226)
    : m.deadExtinction;
  const liveWeighted = m.fLiveHerb*LIVE_HERB_MOISTURE + m.fLiveWoody*LIVE_WOODY_MOISTURE;
  const liveEta = fuelMoistureDamping(liveWeighted, liveExtinction);
  return Math.max(0, m.heatBtuPerLb * (m.deadNetLoad * deadEta + m.liveNetLoad * liveEta));
}
/**
 * Allocation-free Byram intensity seam for a directional Rothermel spread
 * rate. The returned unit is MW m⁻¹; crown diagnostics convert it explicitly
 * to Van Wagner's kW m⁻¹ threshold unit.
 */
export function byramFirelineIntensityMWPerM(
  fuelCode: number,
  deadFuelMoisture1hPct: DeadFuelMoisturePct,
  deadFuelMoisture10hPct: DeadFuelMoisturePct,
  deadFuelMoisture100hPct: DeadFuelMoisturePct,
  spreadRateMPerMin: number,
): number {
  const heatPerAreaBtuFt2 = byramHeatPerAreaBtuFt2(
    fuelCode, deadFuelMoisture1hPct, deadFuelMoisture10hPct, deadFuelMoisture100hPct,
  );
  return Math.max(0, heatPerAreaBtuFt2 * (spreadRateMPerMin / FT_TO_M) * BTU_PER_FT_MIN_TO_MW_PER_M);
}

/**
 * Byram (1959) flame-length relation in its standard metric form —
 * L(m) = 0.0775 × I(kW/m)^0.46 — as reproduced by Rothermel (1983, USDA
 * Forest Service GTR-INT-143, "How to Predict the Spread and Intensity of
 * Forest and Range Fires") and the NWCG Fireline Handbook Appendix B
 * fire-behavior interpretation table (PMS 410-1). Pinned in rothermel.test.ts
 * against that table's I=100 and I=1,000 Btu ft⁻¹ s⁻¹ rows.
 */
export const BYRAM_1959_FLAME_LENGTH_CITATION =
  'Byram (1959) flame length L(m) = 0.0775 × I(kW/m)^0.46, via Rothermel (1983, GTR-INT-143) / NWCG Fireline Handbook (PMS 410-1)' as const;

/** Takes the kW/m unit already used at the Van Wagner crown boundary (crown.ts `byramIntensityKWPerM`). NaN/non-positive intensity is explicit no-data. */
export function flameLengthM(intensityKWPerM: number): number {
  if (!(intensityKWPerM > 0) || !Number.isFinite(intensityKWPerM)) return Number.NaN;
  return 0.0775 * Math.pow(intensityKWPerM, 0.46);
}

/** Typed Byram result for the once-per-source spotting phase. */
export function rothermelResult(
  fuelCode: number,
  deadFuelMoisture1hPct: DeadFuelMoisturePct,
  deadFuelMoisture10hPct: DeadFuelMoisturePct,
  deadFuelMoisture100hPct: DeadFuelMoisturePct,
  midflameWindSpeedMps: number,
  windTowardE: number,
  windTowardN: number,
  slopeGrade: number,
  slopeTowardE: number,
  slopeTowardN: number,
  spreadTowardE: number,
  spreadTowardN: number,
): RothermelResult {
  const spreadRateMPerMin = rothermelSpreadRateMPerMin(
    fuelCode, deadFuelMoisture1hPct, deadFuelMoisture10hPct, deadFuelMoisture100hPct,
    midflameWindSpeedMps, windTowardE, windTowardN, slopeGrade, slopeTowardE, slopeTowardN,
    spreadTowardE, spreadTowardN,
  );
  return {
    spreadRateMPerMin,
    byramFirelineIntensityMWPerM: byramFirelineIntensityMWPerM(
      fuelCode, deadFuelMoisture1hPct, deadFuelMoisture10hPct, deadFuelMoisture100hPct, spreadRateMPerMin,
    ),
  };
}
