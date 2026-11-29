// AHNM-A tag numbers are assigned once, in increasing order, as the shelter takes
// in new animals. So a dog is a genuinely new intake only if its number is higher
// than every number already known across the whole system (any status) — if its
// number already exists in the sequence, the dog must be resurfacing from an
// adoption that predates it being re-scraped, even if no adopted->available
// dog_history event exists to prove that the normal way.
//
// There's no fixed cutoff between "old" and "new" numbers: returns have been seen
// with AHNM-A as low as 422, so callers must pass in the current known ceiling
// (maxKnownAhnmA) rather than relying on a hardcoded threshold that drifts stale
// as real intakes climb past it.
export const isReturningAhnmA = (ahnmA: unknown, maxKnownAhnmA: number): boolean =>
  typeof ahnmA === 'number' && ahnmA > 0 && ahnmA <= maxKnownAhnmA;
