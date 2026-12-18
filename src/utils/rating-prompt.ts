/**
 * When to ask for a star rating.
 *
 * The count is real: one visit is one browser session that opened the app.
 * The app asks after a few visits, at most once every few days after a
 * dismiss, and never again after the user rates. The flag lives in the
 * browser, so nobody is asked on their first look.
 */

const VISITS_KEY = "evercode.rating.visits.v1";
const COUNTED_KEY = "evercode.rating.counted.v1";
const SNOOZE_KEY = "evercode.rating.snooze-until.v1";
const RATED_KEY = "evercode.rating.rated.v1";

/** The app asks on the 4th visit and later. */
export const RATING_AFTER_VISITS = 4;
/** After a dismiss, wait this long before asking again. */
export const RATING_SNOOZE_DAYS = 3;

function readNumber(key: string): number {
  try {
    const raw = window.localStorage.getItem(key);
    const value = raw ? Number(raw) : 0;
    return Number.isFinite(value) ? value : 0;
  } catch {
    return 0;
  }
}

function write(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Private mode: the prompt simply does not show.
  }
}

/** Count one visit per browser session. Returns the new visit count. */
export function recordAppVisit(): number {
  try {
    if (window.sessionStorage.getItem(COUNTED_KEY) === "1") {
      return readNumber(VISITS_KEY);
    }
    window.sessionStorage.setItem(COUNTED_KEY, "1");
  } catch {
    // No session storage: fall through and count the load.
  }
  const next = readNumber(VISITS_KEY) + 1;
  write(VISITS_KEY, String(next));
  return next;
}

export function hasRated(): boolean {
  try {
    return window.localStorage.getItem(RATED_KEY) !== null;
  } catch {
    return false;
  }
}

export function markRated(): void {
  write(RATED_KEY, new Date().toISOString());
}

export function snoozeRating(days = RATING_SNOOZE_DAYS): void {
  write(SNOOZE_KEY, String(Date.now() + days * 24 * 60 * 60 * 1000));
}

export function shouldAskForRating(visits: number): boolean {
  if (hasRated()) return false;
  if (visits < RATING_AFTER_VISITS) return false;
  const snoozedUntil = readNumber(SNOOZE_KEY);
  return snoozedUntil <= Date.now();
}
