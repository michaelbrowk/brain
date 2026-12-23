import type { TreeNode } from "../store/types";

/** Home reads the tree as a list: every page, whatever its depth. */
export interface FlatPage {
  id: string;
  title: string;
  icon?: string;
  kind?: "app";
  created: string;
  updated: string;
  updatedBy?: TreeNode["updatedBy"];
  updatedByName?: string;
  public?: boolean;
  pinned?: boolean;
  cover?: string;
  sticker?: string;
}

export function flattenPages(tree: TreeNode[]): FlatPage[] {
  const out: FlatPage[] = [];
  const walk = (nodes: TreeNode[]) => {
    for (const n of nodes) {
      out.push({
        id: n.id,
        title: n.title,
        icon: n.icon,
        kind: n.kind,
        created: n.created,
        updated: n.updated,
        updatedBy: n.updatedBy,
        updatedByName: n.updatedByName,
        public: n.public,
        pinned: n.pinned,
        cover: n.cover,
        sticker: n.sticker,
      });
      walk(n.children);
    }
  };
  walk(tree);
  return out;
}

const newest = (pages: readonly FlatPage[]): FlatPage | null =>
  pages.reduce<FlatPage | null>(
    (latest, page) => (!latest || page.updated > latest.updated ? page : latest),
    null,
  );

/** The sticker worth showing: the one on the page touched last. */
export function stickerPage(pages: readonly FlatPage[]): FlatPage | null {
  return newest(pages.filter((page) => page.sticker));
}

/** The picture of the day. Pinned pages first, and one of them per day, so
 *  the tile changes overnight and never while somebody is looking at it. A
 *  `grad:` cover is a tint, not a picture. */
export function photoPage(pages: readonly FlatPage[], today: string): FlatPage | null {
  const pictured = pages.filter((page) => page.cover && !page.cover.startsWith("grad:"));
  const pinned = pictured.filter((page) => page.pinned);
  const from = (pinned.length > 0 ? pinned : pictured).sort((a, b) => (a.id < b.id ? -1 : 1));
  if (from.length === 0) return null;
  return from[Math.floor(Date.parse(`${today}T00:00:00Z`) / 86_400_000) % from.length] ?? null;
}
