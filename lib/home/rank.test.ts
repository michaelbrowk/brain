import { describe, expect, it } from "vitest";
import {
  arrangeWidgets,
  dayPartOf,
  holdOrder,
  rankWidgets,
  type BuiltInKind,
  type HomeWidget,
  type RankSignals,
} from "./rank";

const calm: RankSignals = { part: "morning", overdue: 0, openToday: 3, unreadPeople: 0 };
const SIZES: Record<BuiltInKind, HomeWidget["size"]> = {
  today: "large", calendar: "small", mail: "medium", recent: "large",
  week: "medium", stuck: "small", sticker: "small", photo: "small",
};
const all = (Object.keys(SIZES) as BuiltInKind[]).map(
  (kind): HomeWidget => ({ id: kind, kind, size: SIZES[kind] }),
);
const ids = (widgets: readonly HomeWidget[]) => widgets.map((widget) => widget.id);
const place = (widgets: readonly HomeWidget[], id: string) => ids(widgets).indexOf(id);

/** The browser's `grid-auto-flow: dense`, for counting holes. */
function holes(widgets: readonly HomeWidget[], columns: number): number {
  const taken = new Set<string>();
  let bottom = 0;
  for (const widget of widgets) {
    const w = widget.size === "small" ? 1 : 2;
    const h = widget.size === "large" ? 2 : 1;
    for (let slot = 0; ; slot += 1) {
      const x = slot % columns;
      const y = Math.floor(slot / columns);
      if (x + w > columns) continue;
      const cells = Array.from({ length: w * h }, (_, i) => `${x + (i % w)},${y + Math.floor(i / w)}`);
      if (cells.some((cell) => taken.has(cell))) continue;
      cells.forEach((cell) => taken.add(cell));
      bottom = Math.max(bottom, y + h);
      break;
    }
  }
  return bottom * columns - taken.size;
}

describe("rankWidgets", () => {
  it("opens the morning with the plan and the evening with the review", () => {
    expect(ids(rankWidgets(all, calm))[0]).toBe("today");
    const evening = rankWidgets(all, { ...calm, part: "evening", openToday: 0 });
    expect(ids(evening)[0]).toBe("week");
    expect(place(evening, "stuck")).toBeLessThan(place(evening, "calendar"));
  });

  it("puts a late task first at any hour", () => {
    for (const part of ["morning", "day", "evening", "night"] as const) {
      expect(ids(rankWidgets(all, { ...calm, part, overdue: 1 }))[0]).toBe("today");
    }
  });

  it("raises mail when a person is waiting and lowers it when none is", () => {
    const quiet = rankWidgets(all, calm);
    const waiting = rankWidgets(all, { ...calm, unreadPeople: 2 });
    expect(place(waiting, "mail")).toBeLessThan(place(quiet, "mail"));
  });

  it("never lets an agent's own estimate beat a late task or a pin", () => {
    const loud: HomeWidget = { id: "agent", kind: "custom", size: "medium", relevance: 99 };
    const pinned: HomeWidget = { id: "sticker", kind: "sticker", size: "small", pinned: true };
    const order = ids(
      rankWidgets([loud, ...all.filter((w) => w.id !== "sticker"), pinned], { ...calm, overdue: 1 }),
    );
    expect(order.slice(0, 2)).toEqual(["sticker", "today"]);
  });

  it("orders agent widgets by relevance and breaks a tie by id", () => {
    const custom = (id: string, relevance: number): HomeWidget => ({ id, kind: "custom", size: "medium", relevance });
    expect(ids(rankWidgets([custom("b", 0.5), custom("a", 0.5), custom("c", 0.9)], calm))).toEqual(["c", "a", "b"]);
  });
});

describe("arrangeWidgets", () => {
  it("leaves no hole at two columns whatever the order", () => {
    for (let turn = 0; turn < all.length; turn += 1) {
      const order = [...all.slice(turn), ...all.slice(0, turn)];
      expect(holes(arrangeWidgets(order), 2)).toBe(0);
    }
  });

  it("leaves no hole above the last row at four columns", () => {
    for (let turn = 0; turn < all.length; turn += 1) {
      const order = [...all.slice(turn), ...all.slice(0, turn)];
      expect(holes(arrangeWidgets(order), 4)).toBeLessThanOrEqual(4);
    }
  });

  it("stretches the least important small widget when there is an odd one", () => {
    const odd: HomeWidget[] = [
      { id: "a", kind: "photo", size: "small", grows: "medium" },
      { id: "b", kind: "sticker", size: "small", grows: "medium" },
      { id: "c", kind: "calendar", size: "small" },
    ];
    const arranged = arrangeWidgets(odd);
    expect(arranged.find((w) => w.id === "b")?.size).toBe("medium");
    expect(holes(arranged, 2)).toBe(0);
  });
});

describe("holdOrder", () => {
  it("drops what has gone, adds what is new at the end and moves nothing else", () => {
    const widget = (id: string) => ({ id });
    expect(
      holdOrder(["a", "b", "c"], [widget("d"), widget("c"), widget("a")]).map((w) => w.id),
    ).toEqual(["a", "c", "d"]);
  });
});

it("names the part of the day", () => {
  expect([4, 5, 11, 17, 22].map(dayPartOf)).toEqual(["night", "morning", "day", "evening", "night"]);
});
