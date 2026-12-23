import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HomeWidgetInput } from "../home/model";
import { latestStoreEventSequence, replayStoreEvents } from "./events";
import { Store } from "./store";

const roots: string[] = [];
async function tmpStore() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "brain-home-"));
  roots.push(root);
  const store = new Store(root);
  await store.init();
  return { store, root };
}
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

const widget = (over: Partial<HomeWidgetInput> = {}): HomeWidgetInput => ({
  id: "trip",
  title: "Trip",
  size: "small",
  blocks: [{ type: "text", text: "Pack: socks # and 'quotes'" }],
  ...over,
});

const HOUR = 3_600_000;

describe("Home's widgets in the store", () => {
  it("keeps one file per widget, replaces it by id, and makes no page of it", async () => {
    const { store, root } = await tmpStore();
    const before = latestStoreEventSequence();
    await store.writeHomeWidget(widget(), "Codex");
    await store.writeHomeWidget(widget({ title: "Seoul" }), "Codex");

    expect(await fs.readdir(path.join(root, ".home"))).toEqual(["trip.md"]);
    const { widgets } = await store.homeState();
    expect(widgets).toHaveLength(1);
    expect(widgets[0]).toMatchObject({ title: "Seoul", by: "Codex", background: "plain" });
    expect(widgets[0]?.blocks).toEqual([{ type: "text", text: "Pack: socks # and 'quotes'" }]);
    expect(replayStoreEvents(before).events.map((event) => event.type)).toEqual(["home", "home"]);

    const again = new Store(root);
    await again.init();
    expect(again.getTree()).toEqual([]);
    expect((await again.homeState()).widgets[0]?.title).toBe("Seoul");
  });

  it("lets a widget go when its time is up and clears the file on the next write", async () => {
    const { store, root } = await tmpStore();
    await store.writeHomeWidget(widget({ id: "old", ttlHours: 1 }), "Codex");
    expect((await store.homeState(Date.now() + 2 * HOUR)).widgets).toEqual([]);

    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 2 * HOUR);
    await store.writeHomeWidget(widget(), "Codex");
    expect(await fs.readdir(path.join(root, ".home"))).toEqual(["trip.md"]);
  });

  it("refuses what points nowhere, does not fit, or is one too many", async () => {
    const { store } = await tmpStore();
    const press = (action: object) =>
      widget({ blocks: [{ type: "actions", items: [{ label: "Go", action }] }] } as never);
    await expect(store.writeHomeWidget(press({ do: "open_page", page: "nope" }), "x")).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(
      store.writeHomeWidget(press({ do: "complete_task", task: "nope" }), "x"),
    ).rejects.toMatchObject({ code: "not_found" });
    await expect(
      store.writeHomeWidget(widget({ blocks: [{ type: "text", text: "word ".repeat(60) }] }), "x"),
    ).rejects.toMatchObject({ code: "too_large" });
    await expect(store.writeHomeWidget(widget({ background: "picture" }), "x")).rejects.toMatchObject({
      code: "bad_request",
    });

    const page = await store.createPage(null, "Seoul");
    await store.writeHomeWidget(press({ do: "open_page", page: page.id }), "x");
    for (let index = 1; index < 12; index += 1) {
      await store.writeHomeWidget(widget({ id: `w${index}` }), "x");
    }
    await expect(store.writeHomeWidget(widget({ id: "more" }), "x")).rejects.toMatchObject({
      code: "too_many",
    });
    await store.writeHomeWidget(widget({ id: "w3", title: "Still fine" }), "x");
  });

  it("skips a broken file, or one that is a link, and draws the rest", async () => {
    const { store, root } = await tmpStore();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await store.writeHomeWidget(widget(), "Codex");
    await fs.writeFile(path.join(root, ".home", "broken.md"), "---\nschema: [\n---\n");
    await fs.writeFile(path.join(root, ".home", "code.md"), "---js\n{ schema: 1 }\n---\n");
    await fs.writeFile(path.join(root, ".home", "layout.md"), "---\npinned: 7\n---\n");
    await fs.symlink("/etc/hosts", path.join(root, ".home", "link.md"));

    const state = await store.homeState();
    expect(state.widgets.map((entry) => entry.id)).toEqual(["trip"]);
    expect(state.pinned).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(4);
    expect(warn.mock.calls.flat().join(" ")).not.toContain(root);
  });

  it("keeps the owner's pin and hide through a rewrite, one or the other", async () => {
    const { store } = await tmpStore();
    await store.placeHomeWidget("mail", "pinned");
    await store.placeHomeWidget("trip", "pinned");
    await store.placeHomeWidget("trip", "hidden");
    expect((await store.writeHomeWidget(widget(), "Codex")).hidden).toBe(true);
    expect(await store.homeState()).toMatchObject({ pinned: ["mail"], hidden: ["trip"] });
    await store.placeHomeWidget("trip", "auto");
    expect((await store.homeState()).hidden).toEqual([]);
    await expect(store.placeHomeWidget("../x", "pinned")).rejects.toMatchObject({ code: "bad_request" });
  });

  it("holds the headline beside the layout, for as long as it is good", async () => {
    const { store } = await tmpStore();
    await store.placeHomeWidget("mail", "pinned");
    await store.setHomeHeadline("  Макет\n сегодня ", "Codex");
    expect((await store.homeState()).headline).toBe("Макет сегодня");
    expect((await store.homeState(Date.now() + 13 * HOUR)).headline).toBeNull();
    await store.setHomeHeadline(null, "Codex");
    expect(await store.homeState()).toMatchObject({ headline: null, pinned: ["mail"] });
    await expect(store.setHomeHeadline(" ", "Codex")).rejects.toMatchObject({ code: "bad_request" });
  });

  it("deletes by id and says when there was nothing", async () => {
    const { store } = await tmpStore();
    await store.writeHomeWidget(widget(), "Codex");
    await store.deleteHomeWidget("trip");
    expect((await store.homeState()).widgets).toEqual([]);
    for (const id of ["trip", "layout", "../index"]) {
      await expect(store.deleteHomeWidget(id)).rejects.toMatchObject({ code: "not_found" });
    }
  });
});
