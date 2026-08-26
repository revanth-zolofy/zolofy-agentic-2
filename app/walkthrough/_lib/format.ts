/* ------------------------------------------------------------------ */
/*  Deterministic formatting.                                          */
/*                                                                     */
/*  Everything here renders identically on the server and in the       */
/*  browser: money is formatted from integer minor units, and every    */
/*  timestamp is pinned to UTC. Locale- or zone-dependent output would */
/*  hydrate differently than it was rendered, and on a page whose      */
/*  whole point is that the values are real, a flicker between two     */
/*  spellings of the same fact is not acceptable.                      */
/* ------------------------------------------------------------------ */

import type { SafeMoney } from './projection';

export function money(value: SafeMoney): string {
  const sign = value.amountMinor < 0 ? '-' : '';
  const absolute = Math.abs(value.amountMinor);
  const major = Math.trunc(absolute / 100);
  const minor = String(absolute % 100).padStart(2, '0');
  const grouped = String(major).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const symbol = value.currency === 'USD' ? '$' : '';
  return `${sign}${symbol}${grouped}.${minor}`;
}

/** `14:33:05.801` — the precision that makes an ordered trail readable. */
export function clock(iso: string): string {
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return '';
  const date = new Date(parsed);
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const mm = String(date.getUTCMinutes()).padStart(2, '0');
  const ss = String(date.getUTCSeconds()).padStart(2, '0');
  const ms = String(date.getUTCMilliseconds()).padStart(3, '0');
  return `${hh}:${mm}:${ss}.${ms}`;
}

/** `22 Aug 2026` */
export function day(iso: string): string {
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return '';
  const date = new Date(parsed);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${date.getUTCDate()} ${months[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

/** Shorten a digest or long identifier for display without losing its ends. */
export function abbreviate(value: string, head = 10, tail = 6): string {
  if (value.length <= head + tail + 1) return value;
  return `${value.slice(0, head)}…${value.slice(-tail)}`;
}
