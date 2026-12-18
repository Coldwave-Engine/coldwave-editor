/**
 * Times as the landing says them: a moment of a game (`0:06.4`), a step (`2,517`), and when a
 * game was last worked on, short on a card (`18 min`, `Yesterday`, `Sunday`, `14 Nov`) and as
 * a sentence beside the game in front (`18 minutes ago`, `yesterday at 18:40`).
 */
import { tx } from "@/platform/i18n";

/** Seconds of a game as minutes, seconds and a tenth: `0:06.4`. */
export function clock(seconds: number): string {
  const tenths = Math.max(0, Math.round(seconds * 10));
  const minutes = Math.floor(tenths / 600);
  const rest = (tenths % 600) / 10;
  return `${minutes}:${rest.toFixed(1).padStart(4, "0")}`;
}

/** A step with its thousands marked: `2,517`. */
export function steps(step: number): string {
  return Math.round(step).toLocaleString("en-US");
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

function dayStart(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

const hhmm = (ms: number) => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};
const weekday = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { weekday: "long" });
const date = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

/** How many whole days before `now`'s day `ms` was. */
function daysBefore(ms: number, now: number): number {
  return Math.round((dayStart(now) - dayStart(ms)) / 86_400_000);
}

/** When, on a card: `now`, `18 min`, `3 h`, `Yesterday`, a weekday within the week, else the date. */
export function shortWhen(ms: number, now = Date.now()): string {
  const days = daysBefore(ms, now);
  const ago = now - ms;
  // Under an hour is minutes, even across midnight.
  if (ago < MINUTE) return tx("now");
  if (ago < HOUR) {
    const minutes = Math.floor(ago / MINUTE);
    return tx`${minutes} min`;
  }
  if (days <= 0) {
    const hours = Math.floor(ago / HOUR);
    return tx`${hours} h`;
  }
  if (days === 1) return tx("Yesterday");
  if (days < 7) return weekday(ms);
  return date(ms);
}

/** When, as a sentence's end: `18 minutes ago`, `yesterday at 18:40`, `on Sunday at 21:15`, `on 14 Nov`. */
export function leftWhen(ms: number, now = Date.now()): string {
  const days = daysBefore(ms, now);
  const ago = now - ms;
  // Under an hour is minutes, even across midnight.
  if (ago < MINUTE) return tx("a moment ago");
  if (ago < HOUR) {
    const minutes = Math.floor(ago / MINUTE);
    return minutes === 1 ? tx("a minute ago") : tx`${minutes} minutes ago`;
  }
  if (days <= 0) {
    const time = hhmm(ms);
    return tx`today at ${time}`;
  }
  const time = hhmm(ms);
  if (days === 1) return tx`yesterday at ${time}`;
  const day = days < 7 ? weekday(ms) : date(ms);
  return days < 7 ? tx`on ${day} at ${time}` : tx`on ${day}`;
}
