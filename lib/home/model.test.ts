import { describe, expect, it } from "vitest";
import {
  homeActionSchema,
  homeImageSchema,
  homeWidgetInputSchema,
  inHours,
  overflowOf,
  type HomeWidgetInput,
} from "./model";

const widget = (over: Partial<HomeWidgetInput> = {}): HomeWidgetInput => ({
  id: "trip",
  title: "Trip",
  size: "small",
  blocks: [{ type: "text", text: "Pack" }],
  ...over,
});

describe("a widget an agent sends", () => {
  it("is data: markup is text, and an unknown field or block is refused", () => {
    const parsed = homeWidgetInputSchema.parse(widget({ title: "  <b>A</b>\n B " }));
    expect(parsed.title).toBe("<b>A</b> B");
    expect(homeWidgetInputSchema.safeParse({ ...widget(), color: "red" }).success).toBe(false);
    expect(
      homeWidgetInputSchema.safeParse({ ...widget(), blocks: [{ type: "html", html: "<b>" }] }).success,
    ).toBe(false);
  });

  it("cannot take a name of Brain's own or leave the folder", () => {
    for (const id of ["today", "layout", "../x", "a/b", "A", "-a", ""]) {
      expect(homeWidgetInputSchema.safeParse(widget({ id })).success, id).toBe(false);
    }
  });

  it("shows only pictures from this notebook", () => {
    expect(homeImageSchema.safeParse("/_attachments-v2/abc.jpg").success).toBe(true);
    for (const src of [
      "https://example.com/a.jpg",
      "//example.com/a.jpg",
      "/_attachments/../secret",
      "/api/page/x",
      "data:image/png;base64,AA",
    ]) {
      expect(homeImageSchema.safeParse(src).success, src).toBe(false);
    }
  });

  it("can suggest, open and re-date, and nothing else", () => {
    expect(homeActionSchema.safeParse({ do: "move_task", task: "t", to: "someday" }).success).toBe(true);
    for (const action of [
      { do: "send_mail", account: "a", thread: "t" },
      { do: "delete_task", task: "t" },
      { do: "open_url", url: "https://example.com" },
    ]) {
      expect(homeActionSchema.safeParse(action).success).toBe(false);
    }
  });
});

describe("the hours a widget is worth seeing", () => {
  it("stops at its end hour and runs over midnight", () => {
    expect(inHours({}, 3)).toBe(true);
    expect(inHours({ hours: { from: 7, to: 11 } }, 10)).toBe(true);
    expect(inHours({ hours: { from: 7, to: 11 } }, 11)).toBe(false);
    expect(inHours({ hours: { from: 22, to: 6 } }, 2)).toBe(true);
    expect(inHours({ hours: { from: 22, to: 6 } }, 12)).toBe(false);
  });
});

describe("whether it fits", () => {
  it("lets a tile's worth through and measures what is past the edge", () => {
    const items = (count: number) => Array.from({ length: count }, () => ({ text: "One", detail: "two" }));
    const list = (size: "medium" | "large", count: number) =>
      overflowOf(homeWidgetInputSchema.parse(widget({ size, blocks: [{ type: "list", items: items(count) }] })));
    expect(list("medium", 2)).toBe(0);
    expect(list("medium", 3)).toBeGreaterThan(0);
    expect(list("large", 6)).toBe(0);
    expect(list("large", 7)).toBeGreaterThan(0);
  });
});
