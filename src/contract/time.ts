/**
 * SHARED CONTRACT - FROZEN.
 * Owner: Team Leader. Do NOT edit without telling the whole team first.
 *
 * Timestamps are always "YYYY-MM-DDTHH:MM:SS+06:00" (PS 7.2). Dhaka is UTC+6, no DST.
 */

const TS_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\+06:00$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;
const MS_PER_MIN = 60_000;
const MS_PER_DAY = 86_400_000;

/** Epoch ms of a timestamp, or null if it is malformed / impossible. */
export function parseTs(ts: unknown): number | null {
  if (typeof ts !== 'string') return null;
  const m = TS_RE.exec(ts);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number) as [number, number, number, number, number, number];
  const utc = Date.UTC(y, mo - 1, d, h, mi, s);
  const check = new Date(utc);
  const valid =
    check.getUTCFullYear() === y && check.getUTCMonth() === mo - 1 && check.getUTCDate() === d &&
    check.getUTCHours() === h && check.getUTCMinutes() === mi && check.getUTCSeconds() === s;
  return valid ? utc - DHAKA_OFFSET_MS : null;
}

/** Epoch ms of Dhaka midnight for a "YYYY-MM-DD" date, or null if malformed. */
export function parseDate(date: unknown): number | null {
  if (typeof date !== 'string') return null;
  const m = DATE_RE.exec(date);
  if (!m) return null;
  const [y, mo, d] = m.slice(1).map(Number) as [number, number, number];
  const utc = Date.UTC(y, mo - 1, d);
  const check = new Date(utc);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
  return utc - DHAKA_OFFSET_MS;
}

/** Hour 0-23 a Dhaka clock shows at this instant. */
export function dhakaHour(tsMs: number): number {
  return new Date(tsMs + DHAKA_OFFSET_MS).getUTCHours();
}

/** "YYYY-MM-DDTHH" Dhaka hour bucket, used for hold capacity (PS 10.3). */
export function dhakaHourKey(tsMs: number): string {
  return new Date(tsMs + DHAKA_OFFSET_MS).toISOString().slice(0, 13);
}

/** Dhaka calendar day number (days since epoch, Dhaka-local). */
export function dhakaDayNumber(tsMs: number): number {
  return Math.floor((tsMs + DHAKA_OFFSET_MS) / MS_PER_DAY);
}

/** Whole minutes, rounded down, from `fromMs` to `toMs` (RL 1.6 item 4). */
export function wholeMinutesBetween(fromMs: number, toMs: number): number {
  return Math.floor((toMs - fromMs) / MS_PER_MIN);
}

/** True if `eventMs` lies in [t - W minutes, t], both ends included (RL 1.6 item 4). */
export function inWindow(eventMs: number, currentMs: number, windowMinutes: number): boolean {
  return eventMs >= currentMs - windowMinutes * MS_PER_MIN && eventMs <= currentMs;
}
