import { zonedInstant } from "@/lib/reminders/due";
import type { CodexSettings } from "./settings";

/** Morning, midday, evening, on the owner's own clock. */
export const CODEX_TIMES = ["08:00", "13:00", "18:00"] as const;

const DAY_MS = 86_400_000;
const RETRY_MS = 30 * 60_000;
const TRIES = 3;
/** Trying again cannot help with these until something else changes. */
const FINAL = new Set(["signed_out", "usage_limit"]);

export function dayIn(zone: string, at: number): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);
}

function runsAround(now: number, zone: string): number[] {
  return [now - DAY_MS, now, now + DAY_MS]
    .flatMap((at) => CODEX_TIMES.map((time) => zonedInstant(dayIn(zone, at), time, zone)))
    .filter((at): at is number => at !== null)
    .sort((a, b) => a - b);
}

export function nextRun(now: number, zone: string): number | null {
  return runsAround(now, zone).find((at) => at > now) ?? null;
}

/** ONE RUN PER TIME, HOWEVER LONG BRAIN WAS OFF. What is asked is whether the
 *  latest time that has passed has been answered, so three missed ones are
 *  caught up by one run, and the first run after connecting is at once. */
export function isDue(
  now: number,
  zone: string,
  settings: Pick<CodexSettings, "updated" | "tried" | "problem" | "failures">,
): boolean {
  const last = runsAround(now, zone).findLast((at) => at <= now) ?? now;
  if (settings.updated !== null && settings.updated >= last) return false;
  if (settings.tried === null || settings.problem === null || settings.tried < last) return true;
  if (FINAL.has(settings.problem) || settings.failures >= TRIES) return false;
  return now - settings.tried >= RETRY_MS;
}
