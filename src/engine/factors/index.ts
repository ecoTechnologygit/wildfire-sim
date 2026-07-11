import type { SpreadFactor } from '../factors';
import { windFactor } from './wind';
import { slopeFactor } from './slope';
import { fuelFactor } from './fuel';
import { moistureFactor } from './moisture';

/** Factors shipped with the framework. Order defines UI order. */
export function defaultFactors(): SpreadFactor[] {
  return [windFactor, slopeFactor, fuelFactor, moistureFactor];
}
