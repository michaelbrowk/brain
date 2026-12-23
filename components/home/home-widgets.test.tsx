// @vitest-environment jsdom

// THE GRID ON HOME. What is under test is which tiles exist, and that nothing
// moves or folds under a hand once the reader has arrived. The arithmetic of
// the order has its own tests in lib/home/rank.test.ts.

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiFetch } from "@/lib/client";
import type { HomePlace, HomeState, HomeWidgetRecord } from "@/lib/home/model";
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

const HOME: HomeState = { headline: null, widgets: [], pinned: [], hidden: [] };

const widget = (over: Partial<HomeWidgetRecord> = {}): HomeWidgetRecord => ({
  schema: 1,
  id: "suggestions",
  title: "Suggestions",
  size: "medium",
  background: "plain",
  relevance: 0.5,
  blocks: [
    {
      type: "list",
      items: [
        { text: "<b>Park</b> it", label: "Someday", action: { do: "move_task", task: "one", to: "someday" } },
      ],
    },
  ],
  by: "Codex",
  updated: "2026-09-13T05:00:00.000Z",
  expires: "2026-09-14T05:00:00.000Z",
  ...over,
});

const placed: [string, HomePlace][] = [];
const selected: string[] = [];
const patches: unknown[] = [];
let host: HTMLDivElement;
let root: Root;
let token = 100;

async function mount(
  tasks: TaskView[],
  pages: FlatPage[],
  over: { visit?: number; onOpenTasks?: undefined; home?: HomeState } = {},
) {
  vi.mocked(apiFetch).mockImplementation(async (input, init) => {
    if (init?.method === "PATCH") {
      const body = JSON.parse(String(init.body)) as Partial<TaskView>;
      patches.push([String(input), body]);
      const saved = { ...tasks.find((entry) => String(input).endsWith(entry.id)), ...body };
      return { ok: true, status: 200, json: async () => ({ task: saved }) } as Response;
    }
    if (String(input).startsWith("/api/tasks?")) {
      return { ok: true, status: 200, json: async () => ({ tasks }) } as Response;
    }
    throw new Error(`unexpected request: ${String(input)}`);
  });
  await act(async () => {
    root.render(
      <HomeWidgets
        home={HOME}
        onPlace={async (id, place) => {
          placed.push([id, place]);
          return true;
        }}
        pages={pages}
        now={NOON.getTime()}
        visit={1}
        lastVisit={null}
        lastOpened={null}
        today={TODAY}
        taskRefreshToken={token}
        flight={null}
        capturedId={null}
        onSelect={(id) => selected.push(id)}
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
  placed.length = selected.length = patches.length = 0;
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

  it("draws an agent's words as words and runs its press through the task's own write", async () => {
    const pages = [page("a")];
    const home = { ...HOME, widgets: [widget()] };
    await mount([task("one"), task("two")], pages, { home });
    const tile = () => host.querySelector<HTMLElement>('[data-widget="suggestions"]');
    expect(tile()?.textContent).toContain("<b>Park</b> it");
    expect(tile()?.querySelector("b")).toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(1_300);
    });

    await act(async () => tile()?.querySelector<HTMLButtonElement>(".brain-block-button")?.click());
    expect(patches).toEqual([["/api/tasks/one", { when: "someday" }]]);
    // Answered, it stays where it was pressed and says so.
    expect(tile()?.querySelector("li")?.dataset.done).toBe("");
    expect(tile()?.querySelector<HTMLButtonElement>(".brain-block-button")?.disabled).toBe(true);

    // And the next visit does not bring it back.
    await mount([task("one", { when: "someday" }), task("two")], pages, { home, visit: 2 });
    expect(tile()).toBeNull();
  });

  it("opens the page a widget names, and leaves out one outside its hours", async () => {
    const open = widget({
      id: "trip",
      blocks: [{ type: "actions", items: [{ label: "Open", action: { do: "open_page", page: "a" } }] }],
    });
    const hour = NOON.getHours();
    const later = widget({
      id: "later",
      hours: { from: (hour + 2) % 24, to: (hour + 3) % 24 },
      blocks: [{ type: "text", text: "Later" }],
    });
    await mount([], [page("a")], { home: { ...HOME, widgets: [open, later] } });
    expect(tiles()).toContain("trip");
    expect(tiles()).not.toContain("later");
    await act(async () => host.querySelector<HTMLButtonElement>(".brain-block-button")?.click());
    expect(selected).toEqual(["a"]);
  });

  it("puts a pinned tile first, and lists a hidden one with the way back", async () => {
    const pages = [page("a"), page("b", { sticker: "Note" })];
    await mount([task("one")], pages, { home: { ...HOME, pinned: ["sticker"], hidden: ["calendar"] } });
    expect(tiles()[0]).toBe("sticker");
    expect(tiles()).not.toContain("calendar");

    const list = host.querySelector<HTMLElement>(".brain-home-hidden");
    expect(list?.textContent).toBe("Hidden1");
    await act(async () => list?.querySelector("button")?.click());
    await act(async () =>
      list?.querySelector<HTMLButtonElement>('[aria-label="Show Calendar"]')?.click(),
    );
    expect(placed).toEqual([["calendar", "auto"]]);
  });
});
