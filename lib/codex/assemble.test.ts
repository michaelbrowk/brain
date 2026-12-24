import { describe, expect, it } from "vitest";
import { homeWidgetInputSchema, overflowOf, type HomeState } from "@/lib/home/model";
import { assemble } from "./assemble";
import type { CodexFacts } from "./collect";

const facts: CodexFacts = {
  today: "2026-12-23",
  tasks: [
    { ref: "t1", id: "task-1", page: "page-1", title: "Send the scan", when: "2026-12-20", ageDays: 9, idleDays: 9 },
    { ref: "t2", id: "task-2", title: "Sort the photos", when: "someday", ageDays: 40, idleDays: 40 },
    { ref: "t3", id: "task-3", title: "Pay the rent", when: "someday", deadline: "2026-12-23", ageDays: 5, idleDays: 5 },
  ],
  closed: [],
  mail: [{ ref: "m1", account: "acc", thread: "thr", from: "Ann", subject: "Dates", day: "2026-12-22", unread: true, start: "" }],
  notes: [{ ref: "n1", page: "page-2", title: "Trip", start: "" }],
};
const EMPTY: HomeState = { headline: null, widgets: [], pinned: [], hidden: [] };
const say = (part: object) => ({ headline: "Two things left", suggestions: [], widgets: [], ...part });
const trip = (part: object = {}) => ({
  id: "trip",
  title: "Trip",
  size: "small",
  sticker: false,
  relevance: 0.7,
  blocks: [{ type: "number", value: "12", unit: "days", note: null }],
  ...part,
});
const held = (id: string) => ({ id }) as HomeState["widgets"][number];

describe("an answer from Codex", () => {
  it("becomes tiles Home accepts", () => {
    const tiles = assemble(
      say({
        suggestions: [
          { ref: "m1", press: "open", text: "Answer Ann", why: "She asked twice" },
          { ref: "t2", press: "today", text: "Sort the photos", why: "Waiting for forty days" },
        ],
        widgets: [trip()],
      }),
      facts,
      EMPTY,
    );
    expect(tiles?.headline).toBe("Two things left");
    expect(tiles?.widgets.map((widget) => [widget.id, widget.size])).toEqual([
      ["codex-suggestions", "medium"],
      ["codex-trip", "small"],
    ]);
    expect(tiles?.widgets[0].blocks[0]).toMatchObject({
      items: [
        { label: "Open", action: { do: "open_mail", account: "acc", thread: "thr" } },
        { label: "Today", action: { do: "move_task", task: "task-2", to: "today" } },
      ],
    });
    for (const widget of tiles?.widgets ?? []) {
      expect(overflowOf(homeWidgetInputSchema.parse(widget))).toBe(0);
    }
  });

  it("can name only what it was given, and press only what fits", () => {
    const tiles = assemble(
      say({
        suggestions: [
          { ref: "task-1", press: "done", text: "By its real id", why: "" },
          { ref: "t9", press: "done", text: "Made up", why: "" },
          { ref: "m1", press: "done", text: "A letter is not finished", why: "" },
          { ref: "t2", press: "someday", text: "Already there", why: "" },
          { ref: "t2", press: "open", text: "Has no page", why: "" },
          { ref: "t1", press: "delete", text: "No such press", why: "" },
        ],
        widgets: [
          trip({
            blocks: [
              { type: "html", html: "<script>alert(1)</script>" },
              { type: "image", src: "https://evil.example/x.png", alt: "x" },
              { type: "list", items: [{ text: "Look", detail: null, ref: "https://evil.example", press: "open" }] },
            ],
          }),
        ],
      }),
      facts,
      EMPTY,
    );
    expect(tiles?.widgets).toHaveLength(1);
    expect(tiles?.widgets[0].blocks).toEqual([{ type: "list", items: [{ text: "Look" }] }]);
    expect(JSON.stringify(tiles)).not.toContain("evil");
  });

  it("does not offer Today for a task that today's list already holds", () => {
    const tiles = assemble(
      say({
        suggestions: [
          { ref: "t1", press: "today", text: "Send the scan", why: "Three days late" },
          { ref: "t3", press: "today", text: "Pay the rent", why: "Due today" },
          { ref: "t1", press: "tomorrow", text: "Send the scan", why: "Today is full" },
        ],
      }),
      facts,
      EMPTY,
    );
    expect(tiles?.widgets[0].blocks[0]).toMatchObject({
      items: [{ label: "Tomorrow", action: { do: "move_task", task: "task-1", to: "tomorrow" } }],
    });
  });

  it("cannot take the place of a tile that is not its own", () => {
    const tiles = assemble(
      say({ widgets: [trip({ id: "today" }), trip({ id: "codex-codex-suggestions" })] }),
      facts,
      { ...EMPTY, widgets: [held("claude-report"), held("codex-old"), held("codex-kept")], pinned: ["codex-kept"] },
    );
    expect(tiles?.widgets.map((widget) => widget.id)).toEqual(["codex-today", "codex-suggestions"]);
    expect(tiles?.remove).toEqual(["codex-old"]);
  });

  it("grows a tile that would lose a line, drops one nothing holds, and cuts a long word", () => {
    const rows = (count: number, text: string) => [
      { type: "list", items: Array.from({ length: count }, () => ({ text, detail: "why", ref: null, press: null })) },
    ];
    const tiles = assemble(
      say({
        headline: "x".repeat(200),
        widgets: [trip({ blocks: rows(4, "Pack") }), trip({ id: "b", blocks: [...rows(6, "a"), ...rows(6, "b")] })],
      }),
      facts,
      EMPTY,
    );
    expect(tiles?.widgets.map((widget) => widget.size)).toEqual(["large"]);
    expect([...(tiles?.headline ?? "")]).toHaveLength(80);
  });

  it("leaves out what the owner hid, and says nothing when there is nothing", () => {
    expect(assemble(say({ widgets: [trip()] }), facts, { ...EMPTY, hidden: ["codex-trip"] })?.widgets).toEqual([]);
    expect(assemble(say({ headline: "  " }), facts, EMPTY)).toEqual({ headline: null, widgets: [], remove: [] });
    expect(assemble("I cannot help with that", facts, EMPTY)).toBeNull();
  });
});
