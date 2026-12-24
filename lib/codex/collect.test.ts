import { afterEach, describe, expect, it, vi } from "vitest";
import type { TreeNode } from "@/lib/store/types";
import type { TaskView } from "@/lib/tasks/model";
import { collectFacts, factsToSend, type CollectPort } from "./collect";

const NOW = Date.parse("2026-12-23T10:00:00Z");
const task = (part: Partial<TaskView>) =>
  ({ id: "task-id", title: "Task", done: false, created: "2026-12-01T00:00:00Z", updated: "2026-12-20T00:00:00Z", ...part }) as TaskView;
const page = (part: Partial<TreeNode>) =>
  ({ id: "page-id", title: "Page", updated: "2026-12-23T09:00:00Z", children: [], ...part }) as TreeNode;
const letter = (part: object = {}) => ({
  threadId: "thread-id",
  subject: "Dates",
  participants: [{ name: "Ann", address: "ann@example.com" }],
  lastMessageAt: NOW - 3_600_000,
  unread: true,
  snippet: "Which day suits you?",
  ...part,
});
const port = (part: Partial<CollectPort> = {}): CollectPort => ({
  tasks: () => [task({ when: "2026-12-20", page: "page-id" }), task({ done: true, doneAt: "2026-12-22T09:00:00Z", title: "Done" })],
  tree: () => [page({ children: [page({ id: "child-id", title: "Child" })] })],
  markdown: async () => "Text of the note",
  accounts: async () => [{ accountId: "account-id" }],
  letters: async () => [letter()] as unknown as Awaited<ReturnType<CollectPort["letters"]>>,
  ...part,
});
const ALL = { mail: true, notes: true, modules: { mail: true, tasks: true } };

afterEach(() => vi.restoreAllMocks());

describe("what is gathered for Codex", () => {
  it("names everything by a ref, and keeps every id at home", async () => {
    const facts = await collectFacts(port(), ALL, NOW, "UTC");
    expect(facts.tasks[0]).toMatchObject({ ref: "t1", id: "task-id", overdueDays: 3, idleDays: 3 });
    expect(facts.closed).toEqual([{ title: "Done", category: undefined, day: "2026-12-22" }]);
    expect(facts.notes.map((note) => note.page)).toEqual(["page-id", "child-id"]);
    const sent = JSON.stringify(factsToSend(facts));
    expect(sent).toContain("Which day suits you?");
    expect(sent).not.toMatch(/-id"/);
  });

  it("does not open what the owner switched off", async () => {
    const never = () => {
      throw new Error("must not be read");
    };
    const closed = port({ tasks: never, tree: never, markdown: never, accounts: never, letters: never });
    const nothing = { today: "2026-12-23", tasks: [], closed: [], mail: [], notes: [] };
    expect(await collectFacts(closed, { mail: true, notes: false, modules: { mail: false, tasks: false } }, NOW, "UTC")).toEqual(nothing);
    expect(await collectFacts(closed, { mail: false, notes: false, modules: { mail: true, tasks: false } }, NOW, "UTC")).toEqual(nothing);
  });

  it("goes without letters when the mail service is down", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const facts = await collectFacts(port({ accounts: async () => Promise.reject(new Error("down")) }), ALL, NOW, "UTC");
    expect(facts.mail).toEqual([]);
    expect(facts.tasks).toHaveLength(1);
  });

  it("takes only what is recent, and the beginning of it", async () => {
    const facts = await collectFacts(
      port({
        tree: () => [page({ updated: "2026-12-10T00:00:00Z" }), page({ kind: "app" }), page({ title: "Long" })],
        markdown: async () => "я".repeat(5_000),
        letters: async () => [letter({ lastMessageAt: NOW - 8 * 86_400_000 })] as never,
      }),
      ALL,
      NOW,
      "UTC",
    );
    expect(facts.notes.map((note) => [note.title, note.start.length])).toEqual([["Long", 1_800]]);
    expect(facts.mail).toEqual([]);
  });
});
