import { doneDayOf, listOf } from "../tasks/lists";
import type { TaskView } from "../tasks/model";

/** The facts Home's own widgets draw, derived from the task records this tab
 *  already holds. `today` and the offset come from the caller, the way every
 *  other derive over tasks takes them, so nothing here reads a clock. */

/** Two weeks without a touch. A task that old in Today or the Inbox is not
 *  waiting for its turn, it has been walked past. */
export const STUCK_AFTER_DAYS = 14;

const DAY_MS = 86_400_000;
const dayMs = (day: string) => Date.parse(`${day}T00:00:00Z`);
export const shiftDays = (day: string, by: number): string =>
  new Date(dayMs(day) + by * DAY_MS).toISOString().slice(0, 10);
const daysBetween = (from: string, to: string): number =>
  Math.round((dayMs(to) - dayMs(from)) / DAY_MS);

export interface WeekSummary {
  /** Seven days ending today, oldest first. */
  readonly days: readonly { readonly day: string; readonly count: number }[];
  readonly total: number;
  readonly previous: number;
}

/** Completions per day, a repeating task counted once for every time it was
 *  finished rather than once for the record. */
export function weekSummary(
  tasks: readonly TaskView[],
  today: string,
  offsetMinutes: number,
): WeekSummary {
  const perDay = new Map<string, number>();
  const count = (iso: string) => {
    const day = doneDayOf(iso, offsetMinutes);
    perDay.set(day, (perDay.get(day) ?? 0) + 1);
  };
  for (const task of tasks) {
    const log = task.log ?? [];
    for (const entry of log) count(entry.completedAt);
    if (
      task.done &&
      task.doneAt &&
      !log.some((entry) => entry.completedAt === task.doneAt)
    ) {
      count(task.doneAt);
    }
  }
  const run = (from: number) =>
    Array.from({ length: 7 }, (_, index) => {
      const day = shiftDays(today, from + index);
      return { day, count: perDay.get(day) ?? 0 };
    });
  const sum = (days: readonly { count: number }[]) =>
    days.reduce((total, day) => total + day.count, 0);
  const days = run(-6);
  return { days, total: sum(days), previous: sum(run(-13)) };
}

export interface StuckTask {
  readonly task: TaskView;
  readonly days: number;
}

/** The open task that has gone longest without a change. Someday and Upcoming
 *  are left out: both are somebody saying "not now", which is a decision. */
export function stuckTask(
  tasks: readonly TaskView[],
  today: string,
  offsetMinutes: number,
): StuckTask | null {
  let worst: StuckTask | null = null;
  for (const task of tasks) {
    if (task.done || task.repeat) continue;
    const list = listOf(task, today, offsetMinutes);
    if (list !== "inbox" && list !== "today") continue;
    const days = daysBetween(doneDayOf(task.updated, offsetMinutes), today);
    if (days < STUCK_AFTER_DAYS || (worst && days <= worst.days)) continue;
    worst = { task, days };
  }
  return worst;
}

/** Open tasks whose day or deadline has already gone by. */
export function overdueCount(tasks: readonly TaskView[], today: string): number {
  return tasks.filter(
    (task) =>
      !task.done &&
      ((task.when !== undefined && task.when !== "someday" && task.when < today) ||
        (task.deadline !== undefined && task.deadline < today)),
  ).length;
}

/** The month as the calendar widget draws it: Monday first, `null` for the
 *  cells before the first. */
export function monthCells(today: string): (number | null)[] {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const lead = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;
  const length = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return [
    ...Array.from({ length: lead }, () => null),
    ...Array.from({ length }, (_, index) => index + 1),
  ];
}

/** What Home says at the top when no agent has written a line for the day. */
export function headlineFor(open: number, overdue: number, doneToday: number): string {
  if (open === 0) return doneToday > 0 ? "Done for today" : "Nothing due today";
  if (overdue === open) return open === 1 ? "1 task is late" : `${open} tasks are late`;
  return open === 1 ? "1 task today" : `${open} tasks today`;
}
