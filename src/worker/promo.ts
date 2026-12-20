/**
 * Promo codes: custom per-night prices the owner gives to returning guests.
 *
 * A code names its own price for any of the four season months. The guest pays that
 * price or the website's price for the month, whichever is lower, so a code can never
 * make a stay dearer than booking without one — and a later change to the website's
 * prices cannot push a code's guest above what they were promised. A month the code
 * leaves empty simply costs the website's price.
 *
 * The full price is never touched: guests and invoices always see it, with the code's
 * price shown as the discount from it.
 *
 * Pure functions with no Worker or DOM dependency, so the worker, the admin page and
 * the booking page all use them.
 */
import { SEASON_MONTHS, type PricingMap, type SeasonMonth } from './pricing';

/** Codes are uppercase letters and digits. The owner may type any 4–12 of them. */
export const PROMO_MIN_LEN = 4;
export const PROMO_MAX_LEN = 12;
/** Length of a generated code. */
export const PROMO_GENERATED_LEN = 6;

/**
 * Letters and digits for generated codes, without the look-alikes 0/O and 1/I/L, so a
 * code read out over the phone or copied off a screen comes through as written.
 */
const GENERATE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** The promo_codes column holding each month's price. */
export const PROMO_MONTH_COLUMNS: Record<SeasonMonth, 'jun_eur' | 'jul_eur' | 'aug_eur' | 'sep_eur'> = {
  6: 'jun_eur', 7: 'jul_eur', 8: 'aug_eur', 9: 'sep_eur',
};

/** A code's own per-night price for each season month; null where it sets none. */
export type PromoPrices = Record<SeasonMonth, number | null>;

/** What the user typed, in the form codes are stored and compared in. */
export function normalizePromoCode(raw: string): string {
  return raw.trim().toUpperCase();
}

export function isValidPromoCode(code: string): boolean {
  return new RegExp(`^[A-Z0-9]{${PROMO_MIN_LEN},${PROMO_MAX_LEN}}$`).test(code);
}

export function generatePromoCode(): string {
  const bytes = new Uint8Array(PROMO_GENERATED_LEN);
  crypto.getRandomValues(bytes);
  // 256 is not a multiple of the alphabet length, so the modulo leans very slightly
  // toward the first few characters. Irrelevant for a code that only unlocks a price
  // the owner still approves by hand.
  return Array.from(bytes, b => GENERATE_ALPHABET[b % GENERATE_ALPHABET.length]).join('');
}

/** The prices off a promo_codes row. */
export function promoPricesOf(row: Record<'jun_eur' | 'jul_eur' | 'aug_eur' | 'sep_eur', number | null>): PromoPrices {
  const out = {} as PromoPrices;
  for (const m of SEASON_MONTHS) out[m] = row[PROMO_MONTH_COLUMNS[m]];
  return out;
}

/** True when the code sets a price for at least one month — otherwise it changes nothing. */
export function hasAnyPromoPrice(prices: PromoPrices): boolean {
  return SEASON_MONTHS.some(m => prices[m] !== null);
}

/**
 * Whether a code is still accepted on `today` (YYYY-MM-DD, Croatian date). The expiry
 * date itself is the last day it works; a code with none never expires.
 */
export function isPromoExpired(expiresOn: string | null, today: string): boolean {
  return expiresOn !== null && today > expiresOn;
}

/**
 * The website's pricing with a code applied: each month the code prices is charged at
 * the lower of the code's price and the website's own charged price. Full prices are
 * left exactly as they are.
 */
export function applyPromo(pricing: PricingMap, prices: PromoPrices): PricingMap {
  const out: PricingMap = {};
  for (const [month, rate] of Object.entries(pricing)) out[Number(month)] = { ...rate };
  for (const m of SEASON_MONTHS) {
    const p = prices[m];
    if (p === null) continue;
    const base = out[m] ?? { full: p, discount: p };
    out[m] = { full: base.full, discount: Math.min(base.discount, p) };
  }
  return out;
}
