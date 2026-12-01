import {
  validateBounds,
  validateLayerRule,
  validateOverlapRule,
  ValidationContext,
} from './layerRule';

export type { ValidationContext } from './layerRule';
export { validateBounds, validateLayerRule, validateOverlapRule } from './layerRule';

export type SubmitValidator = (ctx: ValidationContext) => Promise<void>;

/**
 * Ordered list of validators executed on RFI submission.
 * Future rules (e.g. curing time, minimum length) can be appended here.
 */
export const submitValidators: SubmitValidator[] = [
  validateBounds,
  validateLayerRule,
  validateOverlapRule,
];

export async function runSubmitValidators(ctx: ValidationContext): Promise<void> {
  for (const validator of submitValidators) {
    await validator(ctx);
  }
}
