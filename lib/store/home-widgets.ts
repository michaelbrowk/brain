import fs from "node:fs/promises";
import path from "node:path";
import matter from "gray-matter";
import {
  homeLayoutSchema,
  homeWidgetSchema,
  type HomeLayout,
  type HomeWidgetRecord,
} from "../home/model";
import { atomicWrite, syncDirectory } from "./atomic";
import { assertInRoot } from "./paths";
import { readMatter } from "./read-matter";
import { assertRealDirectory, ensureRealDirectory } from "./real-directory";

/** WHERE HOME'S OWN FILES LIVE: `.home/`, one file per widget and one for the
 *  owner's layout.
 *
 *  A dot folder, because `isReservedDir` has skipped those since the first
 *  version: an older Brain started over the same notes sees no page here. The
 *  git snapshot still carries it, so a widget has a history like a note.
 *
 *  A file that does not parse is a widget that is not drawn, never a Home that
 *  does not open. It stays on disk for whoever wants to look. */
const directory = (root: string) => assertInRoot(root, path.join(root, ".home"));
const LAYOUT = "layout.md";
const EMPTY: HomeLayout = { schema: 1, pinned: [], hidden: [] };

const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT";

async function readData(file: string): Promise<unknown> {
  if ((await fs.lstat(file)).isSymbolicLink()) throw new Error("must not be a symbolic link");
  return readMatter(await fs.readFile(file, "utf8")).data;
}

function skipped(name: string, error: unknown): void {
  console.warn(
    `[brain/home] skipped .home/${name}: ${error instanceof Error ? error.name : "unreadable"}`,
  );
}

export async function readHomeWidgets(root: string): Promise<HomeWidgetRecord[]> {
  let names: string[];
  try {
    await assertRealDirectory(directory(root));
    names = await fs.readdir(directory(root));
  } catch (error) {
    if (missing(error)) return [];
    throw error;
  }
  const widgets: HomeWidgetRecord[] = [];
  for (const name of names.sort()) {
    if (!name.endsWith(".md") || name === LAYOUT) continue;
    try {
      const widget = homeWidgetSchema.parse(await readData(path.join(directory(root), name)));
      if (`${widget.id}.md` !== name) throw new Error("the id is not the file's name");
      widgets.push(widget);
    } catch (error) {
      // Deleted between the listing and the read is not worth a line.
      if (!missing(error)) skipped(name, error);
    }
  }
  return widgets;
}

export async function readHomeLayout(root: string): Promise<HomeLayout> {
  try {
    await assertRealDirectory(directory(root));
    return homeLayoutSchema.parse(await readData(path.join(directory(root), LAYOUT)));
  } catch (error) {
    if (!missing(error)) skipped(LAYOUT, error);
    return EMPTY;
  }
}

async function write(root: string, name: string, data: object): Promise<void> {
  await ensureRealDirectory(directory(root));
  const file = path.join(directory(root), name);
  try {
    if ((await fs.lstat(file)).isSymbolicLink()) throw new Error("must not be a symbolic link");
  } catch (error) {
    if (!missing(error)) throw error;
  }
  // Through JSON, because YAML refuses a key that is present and undefined.
  await atomicWrite(file, matter.stringify("", JSON.parse(JSON.stringify(data)) as object));
}

export async function writeHomeWidgetFile(root: string, widget: HomeWidgetRecord): Promise<void> {
  await write(root, `${widget.id}.md`, homeWidgetSchema.parse(widget));
}

export async function writeHomeLayout(root: string, layout: HomeLayout): Promise<void> {
  await write(root, LAYOUT, homeLayoutSchema.parse(layout));
}

export async function deleteHomeWidgetFile(root: string, id: string): Promise<boolean> {
  try {
    await assertRealDirectory(directory(root));
    await fs.unlink(path.join(directory(root), `${id}.md`));
    await syncDirectory(directory(root));
    return true;
  } catch (error) {
    if (missing(error)) return false;
    throw error;
  }
}
