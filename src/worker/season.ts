/**
 * Seasons. A season runs from 1 November to 31 October of the following year and is
 * named after the year it ends in, which is the summer it leads up to: Season 2027 is
 * 1 Nov 2026 – 31 Oct 2027.
 *
 * The season says which year a stay belongs to; it puts no limit on the dates. Stays
 * mostly fall between June and September, but a stay on any date has a season. The
 * public booking window, the part of the season guests can book online, is a separate
 * thing: see bookingWindow().
 *
 * Pure functions with no Worker or DOM dependency, so the worker and the admin page
 * both use them.
 */

/** Month (1–12) a new season starts in. */
export const SEASON_START_MONTH = 11;

/** The property's time zone. "Today" is Croatian today, wherever the code runs. */
const TIME_ZONE = 'Europe/Zagreb';

export interface DateRange { start: string; end: string }

/** Today's date in Croatia as YYYY-MM-DD. Workers run on UTC, so this is not getDate(). */
export function todayIso(now: Date = new Date()): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
}

/** The season (its year) a YYYY-MM-DD date falls in. */
export function seasonOf(iso: string): number {
  const [y, m] = iso.split('-').map(Number);
  return m >= SEASON_START_MONTH ? y + 1 : y;
}

/** The season running today. */
export function currentSeason(now: Date = new Date()): number {
  return seasonOf(todayIso(now));
}

/** First and last day of a season, both inclusive. */
export function seasonRange(season: number): DateRange {
  const startMonth = String(SEASON_START_MONTH).padStart(2, '0');
  const endMonth   = String(SEASON_START_MONTH - 1).padStart(2, '0');
  const endDay     = new Date(Date.UTC(season, SEASON_START_MONTH - 1, 0)).getUTCDate();
  return { start: `${season - 1}-${startMonth}-01`, end: `${season}-${endMonth}-${endDay}` };
}

/**
 * Settings key holding whether a season is open for online booking ('1' open, '0' or no
 * row closed). One key per season, so a new season starts closed until the owner opens it.
 */
export function bookingOpenKey(season: number): string {
  return `booking_open_${season}`;
}

/**
 * The dates guests can book online in a season, both inclusive: 1 June – 30 September
 * of the season's year. Manual reservations entered in the admin panel are not held to it.
 */
export function bookingWindow(season: number): DateRange {
  return { start: `${season}-06-01`, end: `${season}-09-30` };
}
