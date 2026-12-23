import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Store } from "@/lib/store/store";
import { CodexServiceError, type CodexClient } from "./client";
import type { CollectPort } from "./collect";

let dir: string;
let store: Store;
vi.mock("@/lib/store", () => ({ getStore: async () => store }));
const { clearCodexTiles, runCodex, tickCodex } = await import("./run");
const { CODEX_OFF, readCodexSettings, updateCodexSettings } = await import("./settings");

const NOW = Date.now();
const ANSWER = {
  headline: "Pack for Seoul",
  suggestions: [],
  widgets: [
    {
      id: "trip",
      title: "Seoul",
      size: "small",
      sticker: false,
      relevance: 0.8,
      blocks: [{ type: "number", value: "12", unit: "days", note: null }],
    },
  ],
};
let note = "Flights on the fourth";
const port: CollectPort = {
  tasks: () => [],
  tree: () => store.getTree(),
  markdown: async () => note,
  accounts: async () => [],
  letters: async () => [],
};
const client = (run: () => Promise<unknown>, state = "connected") => {
  const spy = vi.fn(run);
  return { run: spy, status: async () => ({ state, running: false }) } as unknown as CodexClient & {
    run: typeof spy;
  };
};
const ids = async () => (await store.homeState()).widgets.map((widget) => widget.id);

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "brain-codex-run-"));
  vi.stubEnv("BRAIN_SETTINGS_STATE_DIR", path.join(dir, "settings"));
  store = new Store(path.join(dir, "notes"));
  await store.init();
  await store.createPage(null, "Seoul");
  note = "Flights on the fourth";
  await updateCodexSettings({ ...CODEX_OFF, enabled: true });
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await fs.rm(dir, { recursive: true, force: true });
});

describe("a run", () => {
  it("draws the answer, and asks again only when there is something new to tell", async () => {
    const codex = client(async () => ANSWER);
    await runCodex({ client: codex, port });
    expect(await store.homeState()).toMatchObject({ headline: "Pack for Seoul", widgets: [{ id: "codex-trip", by: "Codex" }] });
    expect(await readCodexSettings()).toMatchObject({ problem: null, failures: 0 });

    await runCodex({ client: codex, port });
    expect(codex.run).toHaveBeenCalledTimes(1);
    await runCodex({ client: codex, port, force: true });
    expect(codex.run).toHaveBeenCalledTimes(2);
    note = "Flights on the fifth";
    await runCodex({ client: codex, port });
    expect(codex.run).toHaveBeenCalledTimes(3);
  });

  it("draws nothing when Codex was disconnected while it was thinking", async () => {
    await runCodex({
      client: client(async () => {
        await updateCodexSettings({ enabled: false });
        return ANSWER;
      }),
      port,
    });
    expect(await ids()).toEqual([]);
  });

  it("remembers why it failed, and leaves Home as it was", async () => {
    await runCodex({ client: client(async () => ANSWER), port });
    for (const [answer, problem] of [
      [async () => Promise.reject(new CodexServiceError("usage_limit")), "usage_limit"],
      [async () => "Sorry", "bad_answer"],
    ] as const) {
      await runCodex({ client: client(answer), port, force: true });
      expect((await readCodexSettings()).problem).toBe(problem);
    }
    expect((await readCodexSettings()).failures).toBe(2);
    expect(await ids()).toEqual(["codex-trip"]);
  });

  it("is one at a time, however many ask", async () => {
    const codex = client(async () => ANSWER);
    await Promise.all([runCodex({ client: codex, port, force: true }), runCodex({ client: codex, port, force: true })]);
    expect(codex.run).toHaveBeenCalledTimes(1);
  });
});

describe("the timer", () => {
  it("does nothing until Codex is connected and signed in, and then runs once", async () => {
    await updateCodexSettings({ enabled: false });
    const codex = client(async () => ANSWER);
    await tickCodex({ client: codex, port, now: () => NOW });
    await updateCodexSettings({ enabled: true });
    await tickCodex({ client: client(async () => ANSWER, "waiting"), port, now: () => NOW });
    expect(await ids()).toEqual([]);
    expect((await readCodexSettings()).problem).toBeNull();

    await tickCodex({ client: codex, port, now: () => NOW });
    await tickCodex({ client: codex, port, now: () => NOW });
    expect(codex.run).toHaveBeenCalledTimes(1);
    expect(await ids()).toEqual(["codex-trip"]);
  });
});

describe("taking Codex off Home", () => {
  it("removes its tiles and its line, and nobody else's", async () => {
    await runCodex({ client: client(async () => ANSWER), port });
    await store.writeHomeWidget({ id: "report", title: "Report", size: "small", blocks: [{ type: "text", text: "x" }] }, "Claude");
    await clearCodexTiles();
    expect(await store.homeState()).toMatchObject({ headline: null, widgets: [{ id: "report" }] });

    await store.setHomeHeadline("From somebody else", "Claude");
    await clearCodexTiles();
    expect((await store.homeState()).headline).toBe("From somebody else");
  });
});
