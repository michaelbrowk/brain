import { describe, expect, it } from "vitest";
import type { TaskView } from "../tasks/model";
import type { HomeAction, HomeWidgetRecord } from "./model";
import { isSpent, isStale, type HomeWorld } from "./stale";

const TODAY = "2026-09-30";
const task = (over: Partial<TaskView> = {}): TaskView => ({
  id: "t",
  title: "t",
  created: "2026-09-01T00:00:00.000Z",
  updated: "2026-09-01T00:00:00.000Z",
  done: false,
  ...over,
});
const world = (over: Partial<HomeWorld> = {}): HomeWorld => ({
  tasks: [task()],
  tasksOn: true,
  mailOn: true,
  today: TODAY,
  hasPage: (id) => id === "p",
  ...over,
});
const written = { updated: "2026-09-30T05:00:00.000Z" };
const complete: HomeAction = { do: "complete_task", task: "t" };
const move = (to: "today" | "tomorrow" | "someday"): HomeAction => ({ do: "move_task", task: "t", to });

describe("a suggestion that has had its answer", () => {
  it("is one whose task is done, gone, or already on that day", () => {
    expect(isStale(complete, written, world())).toBe(false);
    expect(isStale(complete, written, world({ tasks: [task({ done: true })] }))).toBe(true);
    expect(isStale(complete, written, world({ tasks: [] }))).toBe(true);
    expect(isStale(move("someday"), written, world({ tasks: [task({ when: "someday" })] }))).toBe(true);
    // The first of the month is the day after the thirtieth.
    expect(isStale(move("tomorrow"), written, world({ tasks: [task({ when: "2026-10-01" })] }))).toBe(true);
    expect(isStale(move("today"), written, world({ tasks: [task({ when: "2026-10-01" })] }))).toBe(false);
  });

  it("does not ask for a repeating task to be finished twice", () => {
    const repeat = { every: "day" } as unknown as TaskView["repeat"];
    expect(isStale(complete, written, world({ tasks: [task({ repeat })] }))).toBe(false);
    expect(
      isStale(complete, written, world({ tasks: [task({ repeat, updated: "2026-09-30T06:00:00.000Z" })] })),
    ).toBe(true);
  });

  it("is not guessed at before the tasks have answered, and follows the modules", () => {
    expect(isStale(complete, written, world({ tasks: null }))).toBe(false);
    expect(isStale(complete, written, world({ tasksOn: false }))).toBe(true);
    const mail: HomeAction = { do: "open_mail", account: "a", thread: "m" };
    expect(isStale(mail, written, world())).toBe(false);
    expect(isStale(mail, written, world({ mailOn: false }))).toBe(true);
    expect(isStale({ do: "open_page", page: "gone" }, written, world())).toBe(true);
  });

  it("spends a widget only when every press on it is answered", () => {
    const widget = (actions: HomeAction[]) =>
      ({
        ...written,
        blocks: actions.length
          ? [{ type: "actions", items: actions.map((action) => ({ label: "Go", action })) }]
          : [{ type: "text", text: "Read me" }],
      }) as unknown as HomeWidgetRecord;
    const done = world({ tasks: [task({ done: true })] });
    expect(isSpent(widget([complete, { do: "open_page", page: "p" }]), done)).toBe(false);
    expect(isSpent(widget([complete, move("today")]), done)).toBe(true);
    expect(isSpent(widget([]), done)).toBe(false);
  });
});
