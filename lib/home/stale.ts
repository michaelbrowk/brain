import type { TaskView } from "../tasks/model";
import { actionsOf, type HomeAction, type HomeWidgetRecord } from "./model";
import { shiftDays } from "./signals";

/** What a suggestion is measured against. `tasks` is null until they have
 *  answered, and a suggestion is not called stale on a guess. */
export interface HomeWorld {
  readonly tasks: readonly TaskView[] | null;
  readonly tasksOn: boolean;
  readonly mailOn: boolean;
  readonly today: string;
  readonly hasPage: (id: string) => boolean;
}

/** Whether a press would no longer do anything: the task is done or already
 *  on that day, the page is gone, the module is off. */
export function isStale(
  action: HomeAction,
  widget: Pick<HomeWidgetRecord, "updated">,
  world: HomeWorld,
): boolean {
  if (action.do === "open_page") return !world.hasPage(action.page);
  if (action.do === "open_mail") return !world.mailOn;
  if (!world.tasksOn) return true;
  if (world.tasks === null) return false;
  const task = world.tasks.find((entry) => entry.id === action.task);
  if (!task || task.done) return true;
  if (action.do === "move_task") return task.when === dayFor(action.to, world.today);
  // A repeating task is never done: finishing it moves it on. One that has
  // changed since the suggestion was written has had its answer.
  return task.repeat !== undefined && task.updated > widget.updated;
}

export function dayFor(to: "today" | "tomorrow" | "someday", today: string): string {
  if (to === "someday") return "someday";
  return to === "today" ? today : shiftDays(today, 1);
}

/** A widget made of suggestions that have all been answered. One with nothing
 *  to press is never spent: it was there to be read. */
export function isSpent(widget: HomeWidgetRecord, world: HomeWorld): boolean {
  const actions = actionsOf(widget);
  return actions.length > 0 && actions.every((action) => isStale(action, widget, world));
}
