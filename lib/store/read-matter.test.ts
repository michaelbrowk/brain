import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import matter from "gray-matter";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parsePage } from "./frontmatter";
import { readMatter } from "./read-matter";
import { readTaskCatalog } from "./task-categories";
import { readTaskOrder } from "./task-order";

const probe = globalThis as { __brainMatterRan?: boolean };
const hostile = (language: string) =>
  `---${language}\n{ schema: (globalThis.__brainMatterRan = true, 1), categories: [] }\n---\n\nbody\n`;

describe("readMatter", () => {
  let root: string;
  beforeEach(async () => {
    delete probe.__brainMatterRan;
    root = await fs.mkdtemp(path.join(os.tmpdir(), "brain-matter-"));
  });
  afterEach(async () => {
    delete probe.__brainMatterRan;
    await fs.rm(root, { recursive: true, force: true });
  });

  it.each(["js", "javascript", "JS", "JavaScript"])("never runs a ---%s block", (language) => {
    expect(() => readMatter(hostile(language))).toThrow("executable frontmatter");
    expect(() => parsePage(hostile(language))).toThrow("executable frontmatter");
    expect(probe.__brainMatterRan).toBeUndefined();
  });

  it("still reads a YAML block, named or not", () => {
    expect(readMatter("---\nid: a\n---\nbody\n")).toEqual({ data: { id: "a" }, content: "body\n" });
    expect(readMatter("---yaml\nid: a\n---\nbody\n")).toEqual({ data: { id: "a" }, content: "body\n" });
  });

  it.each([
    ["_catalog", readTaskCatalog, "schema: 1\ncategories: []"],
    ["_order", readTaskOrder, "schema: 1\ncategories: {}"],
  ] as const)("reads %s without running or caching it", async (name, read, valid) => {
    const directory = path.join(root, "_tasks", name);
    await fs.mkdir(directory, { recursive: true });
    const file = path.join(directory, "index.md");

    await fs.writeFile(file, hostile("js"));
    await expect(read(root)).rejects.toThrow("executable frontmatter");
    expect(probe.__brainMatterRan).toBeUndefined();

    const cache = (matter as typeof matter & { cache: Record<string, unknown> }).cache;
    const raw = `---\n${valid}\n---\n\nkept ${name}\n`;
    await fs.writeFile(file, raw);
    await read(root);
    expect(cache[raw]).toBeUndefined();
  });
});
