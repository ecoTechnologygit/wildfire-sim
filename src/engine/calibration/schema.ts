/**
 * T15 — versioned, bounded calibratable-parameter schema.
 *
 * Calibratable set v1 (5 scalars, per the T15 card): the global ROS scale
 * plus one blending weight per registered spread factor (wind/slope/fuel/
 * moisture). `maxSpreadProb` is explicitly EXCLUDED — it doubles as the
 * CFL-style front-speed ceiling (types.ts `SimTuning.maxSpreadProb`), a
 * physics guard rather than a fit parameter — and every cited literature
 * constant in rothermel.ts/crown.ts/spotting.ts stays fixed (see
 * `CALIBRATION_FIXED_CONSTANTS`).
 *
 * Architectural note (read the code, not just the card): the production
 * factor registry is empty (`store.ts` constructs every engine generation
 * with `factors: []`, and `completeProfile.ts`'s `SUPPORTED_FACTOR_IDS` is
 * `[]`), and T7's headless replay harness (`validation/replay.ts`) also
 * hardcodes `factors: []`. No `wind`/`slope`/`fuel`/`moisture` `SpreadFactor`
 * is registered anywhere today — those inputs already flow into Rothermel
 * directly, not through `FactorRegistry`. The four `factorWeight:*`
 * parameters below are still declared (bounds identical to
 * `FactorRegistry.setWeight`'s runtime clamp) so the schema, the adoption
 * machinery, and the provenance badges are ready the moment a real factor is
 * registered; until then the training objective is structurally incapable of
 * being sensitive to them (see `objective.ts`), and the optimizer honestly
 * reports that in the sensitivity table rather than fabricating a gradient.
 */
import { BYRAM_1959_FLAME_LENGTH_CITATION } from '../rothermel';
import { VAN_WAGNER_1977_CITATION } from '../crown';

export class CalibrationSchemaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CalibrationSchemaError';
  }
}

export type CalibrationParameterKind = 'spreadScale' | 'factorWeight';

export interface CalibrationParameterBounds {
  readonly min: number;
  readonly max: number;
}

export interface CalibrationParameterSpec {
  /** Unique within the schema; `spreadScale` or `factorWeight:<factorId>`. */
  readonly id: string;
  readonly kind: CalibrationParameterKind;
  /** Present only for `kind: 'factorWeight'`; the `FactorRegistry`/`FactorView` id this weight would bind to. */
  readonly factorId?: string;
  readonly bounds: CalibrationParameterBounds;
  /** How the optimizer parameterizes the search interior — spreadScale is searched log-uniform. */
  readonly scale: 'linear' | 'log';
  /** Literature default; also the L2 penalty's anchor. */
  readonly default: number;
  readonly provenance: 'literature';
}

export interface CalibrationFixedConstant {
  readonly id: string;
  readonly citation: string;
}

export interface CalibrationSchema {
  readonly version: 1;
  readonly parameters: readonly CalibrationParameterSpec[];
  /** L2 penalty strength toward literature defaults, recorded so the objective is reproducible from the schema alone. */
  readonly penalty: { readonly strength: number };
  readonly fixedConstants: readonly CalibrationFixedConstant[];
}

export const CALIBRATION_FIXED_CONSTANTS: readonly CalibrationFixedConstant[] = [
  {
    id: 'maxSpreadProb',
    citation: 'SimTuning.maxSpreadProb (types.ts) is the CFL-style front-speed ceiling — a physics guard bounding the fastest representable front, fixed independent of calibration, not a literature-fit target.',
  },
  {
    id: 'rothermelSurfaceFireModel',
    citation: 'Rothermel (1972) USDA Forest Service Research Paper INT-115 surface-fire spread model, with Albini (1976) FIREMOD weighting corrections and the Scott & Burgan (2005) RMRS-GTR-153 40-fuel-model catalog (rothermel.ts). Every coefficient is a published literature constant; none is a calibration target.',
  },
  { id: 'byramFlameLength', citation: BYRAM_1959_FLAME_LENGTH_CITATION },
  { id: 'vanWagnerCrownInitiation', citation: VAN_WAGNER_1977_CITATION },
  {
    id: 'albiniEmberTransport',
    citation: 'Albini (1983) INT-RP-309 Table 4 ember-transport coefficients (spotting.ts ALBINI_SURFACE_FUEL_METADATA).',
  },
];

const FACTOR_WEIGHT_IDS = ['wind', 'slope', 'fuel', 'moisture'] as const;

/**
 * spreadScale bounds sit strictly inside CompleteProfileConfiguration's
 * validity domain (0, 100] (completeProfile.ts: `tuning.spreadScale <= 0 ||
 * tuning.spreadScale > 100`) and are searched log-scale per the T15 card.
 * factorWeight bounds are identical to `FactorRegistry.setWeight`'s runtime
 * clamp (`Math.max(0, Math.min(1, weight))`, factors.ts) — proven by test.
 */
export const CALIBRATION_SCHEMA_V1: CalibrationSchema = Object.freeze({
  version: 1,
  parameters: Object.freeze([
    Object.freeze({ id: 'spreadScale', kind: 'spreadScale', bounds: Object.freeze({ min: 0.5, max: 2 }), scale: 'log', default: 1, provenance: 'literature' }),
    // default 0.5, not 1: FactorRegistry's `defaultWeight: 1` convention is a
    // per-implementation choice (see factors.ts's SpreadFactor docstring
    // example), not a literature constant for a not-yet-implemented factor.
    // Sitting the calibration schema's "literature default" AT the [0,1]
    // bound would make the L2 penalty always pull an unmoved parameter onto
    // a bound, permanently defeating "boundary-landing fits are flagged in
    // the report" as a real signal.
    ...FACTOR_WEIGHT_IDS.map((factorId) =>
      Object.freeze({ id: `factorWeight:${factorId}`, kind: 'factorWeight', factorId, bounds: Object.freeze({ min: 0, max: 1 }), scale: 'linear', default: 0.5, provenance: 'literature' }),
    ),
  ]) as readonly CalibrationParameterSpec[],
  penalty: Object.freeze({ strength: 0.05 }),
  fixedConstants: CALIBRATION_FIXED_CONSTANTS,
});

function record(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new CalibrationSchemaError(`${label} is malformed`);
  return value as Record<string, unknown>;
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[], label: string): void {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
    throw new CalibrationSchemaError(`${label} has unsupported or missing fields`);
  }
}

function finiteNumber(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new CalibrationSchemaError(`${label} must be a finite number`);
  return value;
}

function parseBounds(value: unknown, label: string): CalibrationParameterBounds {
  const source = record(value, label);
  exactKeys(source, ['min', 'max'], label);
  const min = finiteNumber(source.min, `${label}.min`);
  const max = finiteNumber(source.max, `${label}.max`);
  if (min >= max) throw new CalibrationSchemaError(`${label}.min must be less than ${label}.max`);
  return { min, max };
}

function parseParameter(value: unknown, label: string): CalibrationParameterSpec {
  const source = record(value, label);
  const kind = source.kind;
  if (kind !== 'spreadScale' && kind !== 'factorWeight') throw new CalibrationSchemaError(`${label}.kind is invalid`);
  exactKeys(source, kind === 'factorWeight' ? ['id', 'kind', 'factorId', 'bounds', 'scale', 'default', 'provenance'] : ['id', 'kind', 'bounds', 'scale', 'default', 'provenance'], label);
  if (typeof source.id !== 'string' || !source.id) throw new CalibrationSchemaError(`${label}.id is required`);
  if (kind === 'factorWeight' && (typeof source.factorId !== 'string' || !source.factorId)) throw new CalibrationSchemaError(`${label}.factorId is required for factorWeight parameters`);
  const bounds = parseBounds(source.bounds, `${label}.bounds`);
  if (source.scale !== 'linear' && source.scale !== 'log') throw new CalibrationSchemaError(`${label}.scale is invalid`);
  if (source.scale === 'log' && bounds.min <= 0) throw new CalibrationSchemaError(`${label}.bounds.min must be positive for a log-scale parameter`);
  const value_ = finiteNumber(source.default, `${label}.default`);
  if (value_ < bounds.min || value_ > bounds.max) throw new CalibrationSchemaError(`${label}.default must lie within bounds`);
  if (source.provenance !== 'literature') throw new CalibrationSchemaError(`${label}.provenance must be 'literature'`);
  return kind === 'factorWeight'
    ? { id: source.id, kind, factorId: source.factorId as string, bounds, scale: source.scale, default: value_, provenance: 'literature' }
    : { id: source.id, kind, bounds, scale: source.scale, default: value_, provenance: 'literature' };
}

/** Strict canonical-JSON parser (exactKeys pattern), matching the repo-wide manifest-parsing convention. */
export function parseCalibrationSchema(value: unknown): CalibrationSchema {
  const source = record(value, 'schema');
  exactKeys(source, ['version', 'parameters', 'penalty', 'fixedConstants'], 'schema');
  if (source.version !== 1) throw new CalibrationSchemaError('schema.version must be 1');
  if (!Array.isArray(source.parameters) || source.parameters.length === 0) throw new CalibrationSchemaError('schema.parameters must be a non-empty array');
  const parameters = source.parameters.map((parameter, index) => parseParameter(parameter, `schema.parameters[${index}]`));
  const ids = new Set(parameters.map((parameter) => parameter.id));
  if (ids.size !== parameters.length) throw new CalibrationSchemaError('schema.parameters ids must be unique');
  const penaltySource = record(source.penalty, 'schema.penalty');
  exactKeys(penaltySource, ['strength'], 'schema.penalty');
  const strength = finiteNumber(penaltySource.strength, 'schema.penalty.strength');
  if (strength < 0) throw new CalibrationSchemaError('schema.penalty.strength must be non-negative');
  if (!Array.isArray(source.fixedConstants)) throw new CalibrationSchemaError('schema.fixedConstants must be an array');
  const fixedConstants = source.fixedConstants.map((entry, index) => {
    const label = `schema.fixedConstants[${index}]`;
    const entrySource = record(entry, label);
    exactKeys(entrySource, ['id', 'citation'], label);
    if (typeof entrySource.id !== 'string' || !entrySource.id) throw new CalibrationSchemaError(`${label}.id is required`);
    if (typeof entrySource.citation !== 'string' || !entrySource.citation) throw new CalibrationSchemaError(`${label}.citation is required`);
    return { id: entrySource.id, citation: entrySource.citation };
  });
  return { version: 1, parameters, penalty: { strength }, fixedConstants };
}

export function findParameter(schema: CalibrationSchema, id: string): CalibrationParameterSpec {
  const parameter = schema.parameters.find((candidate) => candidate.id === id);
  if (!parameter) throw new CalibrationSchemaError(`unknown calibration parameter '${id}'`);
  return parameter;
}

/** Clamps a raw value into a parameter's bounds; returns whether clamping was necessary (an out-of-bounds proposal). */
export function clampToParameterBounds(parameter: CalibrationParameterSpec, value: number): { value: number; clamped: boolean } {
  const clamped = Math.min(parameter.bounds.max, Math.max(parameter.bounds.min, value));
  return { value: clamped, clamped: clamped !== value };
}
