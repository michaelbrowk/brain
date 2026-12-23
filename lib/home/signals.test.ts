import { describe, expect, it } from "vitest";
import type { TaskView } from "../tasks/model";
import { headlineFor, monthCells, overdueCount, stuckTask, weekSummary } from "./signals";

const today = "2026-12-23";
const task = (values: Partial<TaskView>): TaskView => ({
  id: "t", title: "T", created: "2026-12-20T08:00:00Z", updated: "2026-12-20T08:00:00Z", done: false, ...values,
});

describe("weekSummary", () => {
  it("counts completions on the reader's own day, and the week before", () => {
    const summary = weekSummary(
      [
        // 23:30 UTC on the 22nd is already the 23rd at +04:00
        task({ done: true, doneAt: "2026-12-22T23:30:00Z" }),
        task({ done: true, doneAt: "2026-12-17T08:00:00Z" }),
        task({ done: true, doneAt: "2026-12-12T08:00:00Z" }),
      ],
      today,
      240,
    );
    expect(summary.days.map((day) => day.count)).toEqual([1, 0, 0, 0, 0, 0, 1]);
    expect(summary).toMatchObject({ total: 2, previous: 1 });
  });

  it("counts each time a repeating task was finished, once", () => {
    const at = "2026-12-23T08:00:00Z";
    const summary = weekSummary(
      [task({ done: true, doneAt: at, log: [{ completedAt: at }, { completedAt: "2026-12-22T08:00:00Z" }] })],
      today,
      0,
    );
    expect(summary.total).toBe(2);
  });
});

describe("stuckTask", () => {
  it("finds the longest untouched open task and ignores what was put off", () => {
    const old = "2026-11-01T08:00:00Z";
    const found = stuckTask(
      [
        task({ id: "someday", when: "someday", updated: old }),
        task({ id: "later", when: "2027-01-10", updated: old }),
        task({ id: "done", done: true, doneAt: old, updated: old }),
        task({ id: "inbox", updated: "2026-11-12T08:00:00Z" }),
        task({ id: "fresh" }),
      ],
      today,
      0,
    );
    expect(found).toMatchObject({ days: 41, task: { id: "inbox" } });
  });

  it("says nothing before two weeks", () => {
    expect(stuckTask([task({ updated: "2026-12-10T08:00:00Z" })], today, 0)).toBeNull();
  });
});

it("counts a passed day or deadline as overdue, and today as not", () => {
  expect(
    overdueCount(
      [task({ when: "2026-12-22" }), task({ deadline: "2026-12-01", when: "someday" }), task({ when: today }), task({ when: "2026-12-01", done: true })],
      today,
    ),
  ).toBe(2);
});

it("lays the month out from Monday", () => {
  const cells = monthCells(today);
  expect(cells.slice(0, 2)).toEqual([null, 1]);
  expect(cells).toHaveLength(32);
});

it("says the day in one line", () => {
  expect(headlineFor(5, 1, 0)).toBe("5 tasks today");
  expect(headlineFor(1, 1, 0)).toBe("1 task is late");
  expect(headlineFor(0, 0, 3)).toBe("Done for today");
  expect(headlineFor(0, 0, 0)).toBe("Nothing due today");
});
