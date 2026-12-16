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
//
// The ceiling itself is noisy by a small margin: "created_at" (when our scraper
// first saw a dog) doesn't perfectly track real intake order. A Stray Hold
// listing gets posted almost immediately (a legal requirement), while a regular
// intake can take a few days to clear vetting before going "available" -- so a
// slower-processed dog can be scraped a day or more AFTER a higher-numbered
// Stray Hold dog, landing a few numbers below the ceiling despite being
// genuinely brand new, not a reused tag. Real returns sit dramatically further
// below the ceiling than that (422 against a ceiling near 87000, for example),
// so only flag a candidate once it trails the ceiling by more than this buffer
// -- comfortably bigger than a few days' worth of ordinary intake volume, but
// tiny next to the gap a genuine old return shows.
const RETURN_GAP_BUFFER = 300;

export const isReturningAhnmA = (ahnmA: unknown, maxKnownAhnmA: number): boolean =>
  typeof ahnmA === 'number' && ahnmA > 0 && ahnmA <= maxKnownAhnmA - RETURN_GAP_BUFFER;
