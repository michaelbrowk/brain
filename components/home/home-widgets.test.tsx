// @vitest-environment jsdom

// THE GRID ON HOME. What is under test is which tiles exist, and that nothing
// moves or folds under a hand once the reader has arrived. The arithmetic of
// the order has its own tests in lib/home/rank.test.ts.

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiFetch } from "@/lib/client";
import type { FlatPage } from "@/lib/home/pages";
import type { TaskView } from "@/lib/tasks/model";

vi.mock("@/lib/client", () => ({ apiFetch: vi.fn(), CLIENT_ID: "test-client" }));
vi.mock("framer-motion", () => import("@/test/framer-motion-mock"));

const { localDay, mutateTasks, resetTasksStore } = await import("../tasks-client");
const { HomeWidgets } = await import("./home-widgets");

const NOON = new Date("2026-09-13T12:00:00.000Z");
const TODAY = localDay(NOON).today;

const task = (id: string, over: Partial<TaskView> = {}): TaskView => ({
  id,
  title: id,
  created: "2026-09-12T09:00:00.000Z",
  updated: "2026-09-12T09:00:00.000Z",
  done: false,
  when: TODAY,
  ...over,
});

const page = (id: string, over: Partial<FlatPage> = {}): FlatPage => ({
  id,
  title: id,
  created: "2026-09-12T09:00:00.000Z",
  updated: "2026-09-12T09:00:00.000Z",
  ...over,
});

let host: HTMLDivElement;
let root: Root;
let token = 100;

async function mount(
  tasks: TaskView[],
  pages: FlatPage[],
  over: { visit?: number; onOpenTasks?: undefined } = {},
) {
  vi.mocked(apiFetch).mockImplementation(async (input) => {
    if (String(input).startsWith("/api/tasks?")) {
      return { ok: true, status: 200, json: async () => ({ tasks }) } as Response;
    }
    throw new Error(`unexpected request: ${String(input)}`);
  });
  await act(async () => {
    root.render(
      <HomeWidgets
        pages={pages}
        now={NOON.getTime()}
        visit={1}
        lastVisit={null}
        lastOpened={null}
        today={TODAY}
        taskRefreshToken={token}
        flight={null}
        capturedId={null}
        onSelect={() => {}}
        onOpenTasks={() => {}}
        {...over}
      />,
    );
  });
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

const tiles = () =>
  [...host.querySelectorAll<HTMLElement>("[data-widget]")].map((node) => node.dataset.widget);
const size = (id: string) =>
  host.querySelector<HTMLElement>(`[data-widget="${id}"]`)?.dataset.size;

beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
    true;
  vi.useFakeTimers({ now: NOON, toFake: ["Date", "setTimeout", "clearTimeout"] });
  token += 1;
  resetTasksStore();
  localStorage.clear();
  sessionStorage.clear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  resetTasksStore();
  vi.useRealTimers();
});

describe("the grid on Home", () => {
  it("draws only the tiles that have something to say", async () => {
    await mount([task("one")], [page("a")]);
    expect(new Set(tiles())).toEqual(new Set(["today", "calendar", "recent"]));
  });

  it("adds a tile per source that has an answer", async () => {
    await mount(
      [
        task("one"),
        task("did", { done: true, doneAt: `${TODAY}T06:00:00.000Z` }),
        task("old", { when: undefined, updated: "2026-07-01T09:00:00.000Z" }),
      ],
      [page("a", { cover: "/a.jpg" }), page("b", { sticker: "Call back" })],
    );
    expect(new Set(tiles())).toEqual(
      new Set(["today", "calendar", "recent", "photo", "sticker", "week", "stuck"]),
    );
    expect(host.querySelector('[data-widget="sticker"]')?.textContent).toContain("Call back");
  });

  it("draws nothing over an empty notebook, whose teaching screen is Home's", async () => {
    await mount([], []);
    expect(tiles()).toEqual([]);
  });

  it("has no task tiles when the module is off", async () => {
    await mount([task("one")], [page("a")], { onOpenTasks: undefined });
    expect(new Set(tiles())).toEqual(new Set(["calendar", "recent"]));
  });

  it("holds order and size once settled, and lets go on the next arrival", async () => {
    const pages = [page("a"), page("b", { sticker: "Note" })];
    const open = [task("a1"), task("a2"), task("a3")];
    await mount(open, pages);
    expect(size("today")).toBe("large");
    await act(async () => {
      vi.advanceTimersByTime(1_300);
    });
    const before = tiles();

    await act(async () => {
      mutateTasks((list) => list.filter((entry) => entry.id === "a1"));
    });
    expect(size("today")).toBe("large");
    expect(tiles()).toEqual(before);

    await mount([task("a1")], pages, { visit: 2 });
    expect(size("today")).toBe("medium");
  });
});
