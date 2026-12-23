import { describe, expect, it } from "vitest";
import type { TreeNode } from "../store/types";
import { flattenPages, photoPage, stickerPage, type FlatPage } from "./pages";

const page = (id: string, over: Partial<FlatPage> = {}): FlatPage => ({
  id,
  title: id,
  created: "2026-09-01T00:00:00.000Z",
  updated: "2026-09-01T00:00:00.000Z",
  ...over,
});

describe("flattenPages", () => {
  it("lists every page, parents before children", () => {
    const node = (id: string, children: TreeNode[] = []) =>
      ({ ...page(id), children }) as unknown as TreeNode;
    expect(flattenPages([node("a", [node("b", [node("c")])]), node("d")]).map((p) => p.id)).toEqual(
      ["a", "b", "c", "d"],
    );
  });
});

describe("stickerPage", () => {
  it("takes the sticker on the page touched last", () => {
    const pages = [
      page("old", { sticker: "one", updated: "2026-09-02T00:00:00.000Z" }),
      page("new", { sticker: "two", updated: "2026-09-03T00:00:00.000Z" }),
      page("bare", { updated: "2026-09-04T00:00:00.000Z" }),
    ];
    expect(stickerPage(pages)?.id).toBe("new");
    expect(stickerPage([page("bare")])).toBeNull();
  });
});

describe("photoPage", () => {
  it("prefers a pinned page's cover and never takes a gradient for a picture", () => {
    const pages = [
      page("a", { cover: "/a.jpg" }),
      page("b", { cover: "/b.jpg", pinned: true }),
      page("c", { cover: "grad:sky", pinned: true }),
    ];
    expect(photoPage(pages, "2026-09-13")?.id).toBe("b");
    expect(photoPage([page("c", { cover: "grad:sky" })], "2026-09-13")).toBeNull();
  });

  it("holds one picture for the day and moves on overnight", () => {
    const pages = [page("a", { cover: "/a.jpg" }), page("b", { cover: "/b.jpg" })];
    const first = photoPage(pages, "2026-09-13")?.id;
    expect(photoPage([...pages].reverse(), "2026-09-13")?.id).toBe(first);
    expect(photoPage(pages, "2026-09-14")?.id).not.toBe(first);
  });
});
