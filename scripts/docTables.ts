/**
 * Anti-drift table generator for `docs/MODEL_CARD.md`.
 *
 * Every table below is derived, at import time, from the same source-of-truth
 * modules the engine runs on — never retyped. `regenerateModelCard` rewrites
 * only the text between each `<!-- GENERATED:<NAME>:START/END -->` marker
 * pair; everything else in the file (hand-written methodology prose,
 * citations, honesty framing) is left untouched. Regeneration is a pure
 * function of the imported data, so re-running it twice in a row — or on two
 * machines — produces byte-identical output.
 *
 * Consumed two ways:
 *  - `scripts/genDocTables.ts` (via `scripts/run.mjs`) for `npm run docs:tables`.
 *  - `src/engine/__tests__/docs.test.ts` (via Vitest's native TS loader) for
 *    the `--check` assertion in `npm test`, so drift fails CI without a
 *    separate process spawn.
 */
import { ENGINE_IDENTITY } from '../src/engine/data/runManifest';
import { PUBLIC_SOURCES } from '../src/engine/data/sources';
import { DEFAULT_TUNING, FUEL_MODELS, REFERENCE_CELL_M } from '../src/engine/types';

export type GeneratedTableName = 'PUBLIC_SOURCES' | 'FUEL_MODELS' | 'TUNING_DEFAULTS' | 'ENGINE_IDENTITY';

export const GENERATED_TABLE_NAMES: readonly GeneratedTableName[] = Object.freeze([
  'PUBLIC_SOURCES',
  'FUEL_MODELS',
  'TUNING_DEFAULTS',
  'ENGINE_IDENTITY',
]);


/** Escapes literal pipes so a source string can never break table column alignment. */
function cell(value: string | number): string {
  return String(value).replace(/\|/g, '\\|');
}

function table(header: readonly string[], rows: readonly (readonly (string | number)[])[]): string {
  const headerLine = `| ${header.map(cell).join(' | ')} |`;
  const ruleLine = `| ${header.map(() => '---').join(' | ')} |`;
  const bodyLines = rows.map((row) => `| ${row.map(cell).join(' | ')} |`);
  return [headerLine, ruleLine, ...bodyLines].join('\n');
}

function buildPublicSourcesTable(): string {
  const rows = PUBLIC_SOURCES.map((source) => [
    source.key,
    source.name,
    source.status,
    source.provides,
    source.consumer,
    source.url,
  ]);
  return table(['Key', 'Name', 'Status', 'Provides', 'Consumer', 'URL'], rows);
}

function buildFuelModelsTable(): string {
  const rows = FUEL_MODELS.map((model) => [
    model.code,
    model.key,
    model.label,
    model.group,
    model.burnable ? 'yes' : 'no',
    model.rosMPerMin,
    model.residenceMin,
  ]);
  return [
    table(
      ['FBFM40 code', 'Key', 'Label', 'Group', 'Burnable', 'Benchmark ROS (m/min)', 'Residence (min)'],
      rows,
    ),
    '',
    '_Benchmark ROS is coarse per-model reference metadata (legend/UI only) — it is never used to compute spread; the engine always evaluates the full Rothermel path (see §1) with the cell\'s actual moisture, wind, and slope. Residence is a heuristic flaming-duration input to the residence-time attack-window calibration described in §4._',
  ].join('\n');
}

function buildTuningDefaultsTable(): string {
  const rows: (readonly (string | number)[])[] = [
    ['spreadScale', DEFAULT_TUNING.spreadScale, 'dimensionless multiplier on every effective ROS'],
    ['maxSpreadProb', DEFAULT_TUNING.maxSpreadProb, 'per-tick ignition probability ceiling (CFL-style speed cap)'],
    ['REFERENCE_CELL_M', REFERENCE_CELL_M, 'meters; calibration cell size at which one tick = one simulated minute'],
  ];
  return table(['Parameter', 'Value', 'Notes'], rows);
}

function buildEngineIdentityTable(): string {
  const rows: (readonly (string | number)[])[] = [
    ['name', ENGINE_IDENTITY.name, 'engine identity name; part of the run-manifest strict parse gate'],
    ['version', ENGINE_IDENTITY.version, 'package version; MUST match CITATION.cff `version`'],
    ['modelVersion', ENGINE_IDENTITY.modelVersion, 'physics/heuristics identifier bound into every run manifest'],
  ];
  return table(['Field', 'Value', 'Notes'], rows);
}

const BUILDERS: Readonly<Record<GeneratedTableName, () => string>> = Object.freeze({
  PUBLIC_SOURCES: buildPublicSourcesTable,
  FUEL_MODELS: buildFuelModelsTable,
  TUNING_DEFAULTS: buildTuningDefaultsTable,
  ENGINE_IDENTITY: buildEngineIdentityTable,
});

/** Pure: same inputs always produce the same generated region text. */
export function buildGeneratedRegions(): Readonly<Record<GeneratedTableName, string>> {
  return Object.freeze(
    Object.fromEntries(GENERATED_TABLE_NAMES.map((name) => [name, BUILDERS[name]()])) as Record<GeneratedTableName, string>,
  );
}

export class DocTableMarkerError extends Error {}

/**
 * Replaces the text strictly between each marker pair with freshly generated
 * content. Every declared marker MUST appear, in order, exactly once;
 * missing/duplicated/reordered markers fail closed rather than silently
 * generating a malformed document.
 */
export function regenerateModelCard(currentContent: string): string {
  const regions = buildGeneratedRegions();
  let result = currentContent;
  for (const name of GENERATED_TABLE_NAMES) {
    const start = `<!-- GENERATED:${name}:START -->`;
    const end = `<!-- GENERATED:${name}:END -->`;
    const startIndex = result.indexOf(start);
    if (startIndex === -1) throw new DocTableMarkerError(`missing start marker for ${name}`);
    const contentStart = startIndex + start.length;
    const endIndex = result.indexOf(end, contentStart);
    if (endIndex === -1) throw new DocTableMarkerError(`missing end marker for ${name}`);
    if (result.indexOf(start, contentStart) !== -1 && result.indexOf(start, contentStart) < endIndex) {
      throw new DocTableMarkerError(`duplicated start marker for ${name} before its end marker`);
    }
    result = `${result.slice(0, contentStart)}\n${regions[name]}\n${result.slice(endIndex)}`;
  }
  return result;
}

export interface DocTableCheckResult {
  readonly ok: boolean;
  readonly diffSummary?: string;
}

/** Byte-exact check: fails loudly (with a line-level summary) the moment any generated region drifts from source. */
export function checkModelCard(currentContent: string): DocTableCheckResult {
  const expected = regenerateModelCard(currentContent);
  if (expected === currentContent) return { ok: true };
  const actualLines = currentContent.split('\n');
  const expectedLines = expected.split('\n');
  const max = Math.max(actualLines.length, expectedLines.length);
  const mismatches: string[] = [];
  for (let i = 0; i < max; i++) {
    if (actualLines[i] !== expectedLines[i]) {
      mismatches.push(`line ${i + 1}:\n  - actual:   ${actualLines[i] ?? '<missing>'}\n  - expected: ${expectedLines[i] ?? '<missing>'}`);
      if (mismatches.length >= 20) {
        mismatches.push('… (further mismatches truncated)');
        break;
      }
    }
  }
  return { ok: false, diffSummary: mismatches.join('\n') };
}
