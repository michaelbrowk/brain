import { describe, it, expect, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import matter from "gray-matter";
import { Store } from "./store";
import { serializeLivePage, serializePage } from "./frontmatter";
import {
  AttachmentStoreUnavailableError,
  AttachmentValidationError,
  RevConflictError,
  ShareAttachmentScopeError,
  ShareLinkSchemeError,
  ShareRemoteMediaError,
  ShareSubtreeFullError,
  ShareUploadQuotaError,
  type AttachmentInput,
  type ReserveNotionImportInput,
  type PageMeta,
  type TreeNode,
} from "./types";
import {
  attachmentGrantsRoot,
  readAttachmentScope,
  recordBaseline,
  recordUpload,
  rootIsScoped,
  rootUploadBytes,
  writeAttachmentScope,
} from "./attachment-scope";
import {
  canonicalizeNotionImportTarget,
  notionConversionHash,
} from "../notion/protocol";
import { notionAttachmentUrl } from "../attachments";
import {
  assertGitSnapshotHealthy,
  beginGitSnapshotBarrier,
  scheduleCommit,
  scheduleDirtyCommit,
} from "./git";
import { standalonePageRefOccurrences } from "../page-ref-nesting";
import { brainEvents, latestStoreEventSequence } from "./events";
import { listOf } from "../tasks/lists";
import {
  hashTaskText,
  normalizeTaskText,
  parseTaskLines,
} from "../tasks/task-lines";
import type { TaskView } from "../tasks/model";
import {
  resolveFoldedShareRoot,
  resolveShareAccess,
  ShareAccessNotFoundError,
} from "../share-access";
import { resolveInheritedShareGrants } from "../share-grants";
import {
  MAX_SHARE_SUBTREE_PAGES,
  SHARE_ROOT_UPLOAD_BYTES,
} from "./share-limits";

const execFileAsync = promisify(execFile);
const SOURCE_A = "a".repeat(64);
const SOURCE_B = "b".repeat(64);
// Synthetic source ids only. Real workspace ids must never enter fixtures or
// a repository that may later be published.
const NOTION_PAGE = "8".repeat(32);
const NOTION_PAGE_B = "9".repeat(32);
const NOTION_PAGE_C = "f".repeat(32);
let reservationSequence = 0;

type TestReserveInput = Omit<
  ReserveNotionImportInput,
  "beforeId" | "reservationToken"
> & {
  beforeId?: string | null;
  reservationToken?: string;
};

async function reserveNotionImport(store: Store, input: TestReserveInput) {
  reservationSequence += 1;
  return store.reserveNotionImport({
    ...input,
    beforeId: input.beforeId ?? null,
    reservationToken:
      input.reservationToken ??
      `test_reservation_${String(reservationSequence).padStart(8, "0")}`,
  });
}

async function saveNotionAttachment(
  store: Store,
  notionId: string,
  sourceHash: string,
  reservationToken: string,
  input: AttachmentInput,
) {
  return store.saveNotionAttachment(
    notionId,
    sourceHash,
    reservationToken,
    {
      ...input,
      expectedSha256: createHash("sha256").update(input.data).digest("hex"),
    },
  );
}

function conversionHash(
  sourceHash: string,
  title: string,
  markdown: string,
  icon?: string,
  cover?: string,
  parentId: string | null = null,
  beforeId: string | null = null,
): string {
  return notionConversionHash(
    canonicalizeNotionImportTarget({
      sourceHash,
      parentId,
      beforeId,
      title,
      icon,
      cover,
      markdown,
    }),
  );
}

async function git(root: string, ...args: string[]): Promise<string> {
  const { stdout } = await execFileAsync(
    "git",
    [
      "-c",
      "user.name=Brain Test",
      "-c",
      "user.email=brain-test@local",
      ...args,
    ],
    { cwd: root, encoding: "utf8" },
  );
  return stdout;
}

async function commitAll(root: string, message: string): Promise<string> {
  await git(root, "add", "-A");
  await git(root, "commit", "-q", "-m", message);
  return (await git(root, "rev-parse", "HEAD")).trim();
}

/** Run the snapshot debounce out, under fake timers, until nothing is left in
 *  flight. One pass is not enough: a commit that was still running when the
 *  debounce fired re-arms the timer behind itself, so the pass that waits for
 *  it has to be followed by one that lets the re-armed timer fire. */
async function settleGitSnapshot(root: string): Promise<void> {
  for (let pass = 0; pass < 3; pass += 1) {
    await vi.advanceTimersByTimeAsync(5_000);
    await assertGitSnapshotHealthy(root);
  }
}

async function waitForHeadChange(
  root: string,
  baselineHead: string,
): Promise<string> {
  let currentHead = baselineHead;
  await vi.waitFor(
    async () => {
      currentHead = (await git(root, "rev-parse", "HEAD")).trim();
      expect(currentHead).not.toBe(baselineHead);
    },
    { timeout: 5_000, interval: 25 },
  );
  return currentHead;
}

async function tmpStore(options: { publicOrigin?: string | null } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "brain-"));
  const s = new Store(root, options);
  await s.init();
  await s.whenChildLinksBackfilled();
  return { s, root };
}

interface AbortCrashFixture {
  root: string;
  dir: string;
  pageId: string;
  notionId: string;
  sourceHash: string;
  reservationToken: string;
  beforeRaw: string;
  nextRaw: string;
}

interface SeedAbortCrashOptions {
  canonical: string | null;
  captured?: string | null;
  transaction?: "directory" | "missing" | "symlink";
  before?: string | null;
  next?: string | null;
  intentPatch?: Record<string, unknown>;
  extraIntent?: boolean;
}

function textFixtureDigest(text: string) {
  const bytes = Buffer.from(text, "utf8");
  return {
    sha256: createHash("sha256").update(bytes).digest("hex"),
    size: bytes.byteLength,
  };
}

async function prepareAbortCrashFixture(
  configure?: (store: Store, pageId: string) => Promise<void>,
): Promise<AbortCrashFixture> {
  const { s, root } = await tmpStore();
  const reserved = await reserveNotionImport(s, {
    notionId: NOTION_PAGE,
    sourceHash: SOURCE_A,
    parentId: null,
    title: "Crash-safe placeholder",
  });
  if (reserved.status !== "reserved") throw new Error("expected reservation");
  await configure?.(s, reserved.page.id);
  const dir = s.resolve(reserved.page.id);
  const indexPath = path.join(dir, "index.md");
  const beforeRaw = await fs.readFile(indexPath, "utf8");
  await s.abortNotionImport({
    notionId: NOTION_PAGE,
    sourceHash: SOURCE_A,
    reservationToken: reserved.reservationToken,
  });
  const nextRaw = await fs.readFile(indexPath, "utf8");
  for (const name of await fs.readdir(dir)) {
    if (name.startsWith(".brain-abort-recovery-")) {
      await fs.unlink(path.join(dir, name));
    }
  }
  // The fixture now impersonates an interrupted process. Cancel the snapshot
  // armed by the successful reference abort before seeding transient helpers.
  await beginGitSnapshotBarrier(root);
  return {
    root,
    dir,
    pageId: reserved.page.id,
    notionId: NOTION_PAGE,
    sourceHash: SOURCE_A,
    reservationToken: reserved.reservationToken,
    beforeRaw,
    nextRaw,
  };
}

async function prepareAdoptedAbortCrashFixture(): Promise<AbortCrashFixture> {
  const { s, root } = await tmpStore();
  const page = await s.createPage(null, "Crash-safe adopted", {
    markdown: "adopted body",
  });
  await adoptExisting(s, page.id, NOTION_PAGE, SOURCE_A);
  const reserved = await reserveNotionImport(s, {
    notionId: NOTION_PAGE,
    sourceHash: SOURCE_B,
    parentId: null,
    title: "Crash-safe adopted",
  });
  if (reserved.status !== "reserved") throw new Error("expected reservation");
  const dir = s.resolve(page.id);
  const indexPath = path.join(dir, "index.md");
  const beforeRaw = await fs.readFile(indexPath, "utf8");
  await s.abortNotionImport({
    notionId: NOTION_PAGE,
    sourceHash: SOURCE_B,
    reservationToken: reserved.reservationToken,
  });
  const nextRaw = await fs.readFile(indexPath, "utf8");
  for (const name of await fs.readdir(dir)) {
    if (name.startsWith(".brain-abort-recovery-")) {
      await fs.unlink(path.join(dir, name));
    }
  }
  await beginGitSnapshotBarrier(root);
  return {
    root,
    dir,
    pageId: page.id,
    notionId: NOTION_PAGE,
    sourceHash: SOURCE_B,
    reservationToken: reserved.reservationToken,
    beforeRaw,
    nextRaw,
  };
}

async function seedAbortCrashState(
  fixture: AbortCrashFixture,
  options: SeedAbortCrashOptions,
) {
  const nonce = "n".repeat(24);
  const beforeFile = `.brain-abort-recovery-${nonce}.md`;
  const transactionDirectory = `.brain-abort-txn-${nonce}`;
  const nextFile = `.brain-abort-next-${nonce}.md`;
  const intentFile = `.brain-abort-intent-${nonce}.json`;
  const beforeRaw = options.before === undefined ? fixture.beforeRaw : options.before;
  const nextRaw = options.next === undefined ? fixture.nextRaw : options.next;
  const beforeDigest = textFixtureDigest(fixture.beforeRaw);
  const nextDigest = textFixtureDigest(fixture.nextRaw);
  const intent = {
    version: 1,
    operation: "notion-abort",
    nonce,
    pageId: fixture.pageId,
    notionId: fixture.notionId,
    sourceHash: fixture.sourceHash,
    reservationToken: fixture.reservationToken,
    pageDirectory: path
      .relative(fixture.root, fixture.dir)
      .split(path.sep)
      .join("/"),
    beforeFile,
    beforeSha256: beforeDigest.sha256,
    beforeSize: beforeDigest.size,
    transactionDirectory,
    capturedFile: "captured.md",
    nextFile,
    nextSha256: nextDigest.sha256,
    nextSize: nextDigest.size,
    ...options.intentPatch,
  };
  const indexPath = path.join(fixture.dir, "index.md");
  await fs.rm(indexPath, { force: true });
  if (options.canonical !== null) {
    await fs.writeFile(indexPath, options.canonical, { flag: "wx" });
  }
  if (beforeRaw !== null) {
    await fs.writeFile(path.join(fixture.dir, beforeFile), beforeRaw, { flag: "wx" });
  }
  if (nextRaw !== null) {
    await fs.writeFile(path.join(fixture.dir, nextFile), nextRaw, { flag: "wx" });
  }
  const transactionPath = path.join(fixture.dir, transactionDirectory);
  const transaction = options.transaction ?? "directory";
  if (transaction === "directory") {
    await fs.mkdir(transactionPath, { mode: 0o700 });
    if (options.captured !== undefined && options.captured !== null) {
      await fs.writeFile(
        path.join(transactionPath, "captured.md"),
        options.captured,
        { flag: "wx" },
      );
    }
  } else if (transaction === "symlink") {
    const target = path.join(fixture.root, "synthetic-abort-transaction-target");
    await fs.mkdir(target, { mode: 0o700 });
    await fs.symlink(target, transactionPath);
  }
  const intentPath = path.join(fixture.dir, intentFile);
  const intentRaw = `${JSON.stringify(intent)}\n`;
  await fs.writeFile(intentPath, intentRaw, { flag: "wx" });
  if (options.extraIntent) {
    await fs.writeFile(
      path.join(fixture.dir, `.brain-abort-intent-${"m".repeat(24)}.json`),
      intentRaw,
      { flag: "wx" },
    );
  }
  return {
    ...intent,
    intentPath,
    intentRaw,
    indexPath,
    beforePath: path.join(fixture.dir, beforeFile),
    nextPath: path.join(fixture.dir, nextFile),
    transactionPath,
    capturedPath: path.join(transactionPath, "captured.md"),
  };
}

async function expectAbortCrashHelpersClean(
  fixture: AbortCrashFixture,
  seeded: Awaited<ReturnType<typeof seedAbortCrashState>>,
) {
  await expect(fs.lstat(seeded.intentPath)).rejects.toMatchObject({ code: "ENOENT" });
  await expect(fs.lstat(seeded.nextPath)).rejects.toMatchObject({ code: "ENOENT" });
  await expect(fs.lstat(seeded.transactionPath)).rejects.toMatchObject({ code: "ENOENT" });
  await expect(fs.readFile(seeded.beforePath, "utf8")).resolves.toBe(
    fixture.beforeRaw,
  );
}

function notionStagingRoot(root: string): string {
  const rootKey = createHash("sha256")
    .update(path.resolve(root))
    .digest("hex")
    .slice(0, 20);
  return path.join(os.tmpdir(), "brain-notion-imports", rootKey);
}

async function adoptExisting(
  s: Store,
  pageId: string,
  notionId: string,
  sourceHash = SOURCE_A,
) {
  const page = await s.readPage(pageId);
  const placement = findPlacement(s.getTree(), pageId);
  if (!placement) throw new Error(`page is missing from tree: ${pageId}`);
  const targetHash = conversionHash(
    sourceHash,
    page.meta.title,
    page.markdown,
    page.meta.icon,
    page.meta.cover,
    placement.parentId,
    placement.beforeId,
  );
  const adopted = await s.adoptNotionImport({
    pageId,
    notionId,
    sourceHash,
    conversionHash: targetHash,
    expectedRev: page.rev,
    expectedParentId: placement.parentId,
    expectedBeforeId: placement.beforeId,
  });
  return { adopted, targetHash };
}

async function writeRawPageMeta(
  store: Store,
  pageId: string,
  patch: Partial<PageMeta>,
): Promise<void> {
  const page = await store.readPage(pageId);
  await fs.writeFile(
    path.join(store.resolve(pageId), "index.md"),
    serializePage({ ...page.meta, ...patch }, page.markdown),
  );
}

function findPlacement(
  nodes: TreeNode[],
  pageId: string,
  parentId: string | null = null,
): { parentId: string | null; beforeId: string | null } | null {
  for (const [index, node] of nodes.entries()) {
    if (node.id === pageId) {
      return { parentId, beforeId: nodes[index + 1]?.id ?? null };
    }
    const nested = findPlacement(node.children, pageId, node.id);
    if (nested) return nested;
  }
  return null;
}

/** Simulate process death after a durable move intent was written by preventing
 * the live Store from reconciling its own injected failure. A fresh Store then
 * exercises the real startup recovery path. */
function blockMoveIntentReconciliation(store: Store): () => void {
  const internal = store as unknown as {
    reconcileMoveIntent: () => Promise<void>;
  };
  const original = internal.reconcileMoveIntent;
  internal.reconcileMoveIntent = async () => {
    throw new Error("simulated process stop before reconciliation");
  };
  return () => {
    internal.reconcileMoveIntent = original;
  };
}

function blockBoardIntentReconciliation(store: Store): () => void {
  const internal = store as unknown as {
    reconcileBoardIntent: () => Promise<void>;
  };
  const original = internal.reconcileBoardIntent;
  internal.reconcileBoardIntent = async () => {
    throw new Error("simulated process stop before board reconciliation");
  };
  return () => {
    internal.reconcileBoardIntent = original;
  };
}

async function writePageFixture(
  root: string,
  dirName: string,
  idYaml: string,
): Promise<string> {
  const dir = path.join(root, dirName);
  await fs.mkdir(dir);
  const indexPath = path.join(dir, "index.md");
  await fs.writeFile(
    indexPath,
    `---\nid: ${idYaml}\ntitle: Fixture\norder: a0\ncreated: 2026-01-01T00:00:00.000Z\nupdated: 2026-01-01T00:00:00.000Z\n---\nbody\n`,
  );
  return indexPath;
}

describe("Store", () => {
  it("creates, reads, and lists pages", async () => {
    const { s } = await tmpStore();
    const a = await s.createPage(null, "Alpha", { markdown: "# hi" });
    const page = await s.readPage(a.id);
    expect(page.markdown).toContain("hi");
    const tree = s.getTree();
    expect(tree).toHaveLength(1);
    expect(tree[0].title).toBe("Alpha");
  });

  it("does not stamp, write, or emit when writePage receives the unchanged body", async () => {
    const { s, root } = await tmpStore();
    const created = await s.createPage(null, "Quiet", { markdown: "# hi" });
    await writeRawPageMeta(s, created.id, {
      updated: "2026-01-01T00:00:00.000Z",
      updatedBy: "claude",
    });
    const reloaded = new Store(root);
    await reloaded.init();
    const indexPath = path.join(reloaded.resolve(created.id), "index.md");
    const rawBefore = await fs.readFile(indexPath, "utf8");
    const before = await reloaded.readPage(created.id);
    const sequenceBefore = latestStoreEventSequence();

    const result = await reloaded.writePage(
      created.id,
      "# hi\n\n",
      before.rev,
      "me",
    );

    expect(result.rev).toBe(before.rev);
    expect(result.markdown).toBe("# hi");
    expect(result.meta.updated).toBe("2026-01-01T00:00:00.000Z");
    expect(result.meta.updatedBy).toBe("claude");
    expect(await fs.readFile(indexPath, "utf8")).toBe(rawBefore);
    expect(latestStoreEventSequence()).toBe(sequenceBefore);

    const changed = await reloaded.writePage(
      created.id,
      "# hi there",
      before.rev,
      "me",
    );
    expect(changed.rev).not.toBe(before.rev);
    expect(changed.meta.updated).not.toBe("2026-01-01T00:00:00.000Z");
    expect(changed.meta.updatedBy).toBe("me");
    expect(latestStoreEventSequence()).toBe(sequenceBefore + 1);
  });

  it("carries the first written sticker's words in the tree, and nothing for a blank one", async () => {
    const { s } = await tmpStore();
    const noted = await s.createPage(null, "Noted");
    const blank = await s.createPage(null, "Blank");
    await s.updateMeta(noted.id, {
      stickers: [
        { id: "s1", x: 0, y: 0, text: "  " },
        { id: "s2", x: 0, y: 0, text: " Call back " },
      ],
    });
    await s.updateMeta(blank.id, { stickers: [{ id: "s3", x: 0, y: 0, text: "" }] });
    const tree = s.getTree();
    expect(tree.find((node) => node.id === noted.id)?.sticker).toBe("Call back");
    expect(tree.find((node) => node.id === blank.id)?.sticker).toBeUndefined();
  });

  it("does not stamp, persist, or emit on a no-op metadata patch", async () => {
    const { s, root } = await tmpStore();
    const created = await s.createPage(null, "Quiet", { icon: "🌱" });
    const stickers = [{ id: "s1", x: 10, y: 20, text: "note" }];
    await s.updateMeta(created.id, { stickers, pinned: true });
    await writeRawPageMeta(s, created.id, {
      updated: "2026-01-01T00:00:00.000Z",
      updatedBy: "claude",
    });
    const reloaded = new Store(root);
    await reloaded.init();
    const indexPath = path.join(reloaded.resolve(created.id), "index.md");
    const rawBefore = await fs.readFile(indexPath, "utf8");
    const sequenceBefore = latestStoreEventSequence();

    const same = await reloaded.updateMeta(created.id, {
      stickers: stickers.map((sticker) => ({ ...sticker })),
      pinned: true,
      icon: "🌱",
      tags: [],
      expected: { stickers },
      by: "me",
    });

    expect(same.updated).toBe("2026-01-01T00:00:00.000Z");
    expect(same.updatedBy).toBe("claude");
    expect(await fs.readFile(indexPath, "utf8")).toBe(rawBefore);
    expect(latestStoreEventSequence()).toBe(sequenceBefore);

    const changed = await reloaded.updateMeta(created.id, {
      pinned: false,
      by: "me",
    });
    expect(changed.updated).not.toBe("2026-01-01T00:00:00.000Z");
    expect(changed.updatedBy).toBe("me");
    expect(changed.pinned).toBeUndefined();
    expect(latestStoreEventSequence()).toBe(sequenceBefore + 1);
    expect(await fs.readFile(indexPath, "utf8")).not.toBe(rawBefore);
  });

  it("projects only ordered ordinary direct children for public sharing", async () => {
    const { s, root } = await tmpStore();
    const parent = await s.createPage(null, "Parent");
    const first = await s.createPage(parent.id, "First", { icon: "🌱" });
    const collectionRow = await s.createPage(parent.id, "Collection row");
    const deleted = await s.createPage(parent.id, "Deleted");
    const second = await s.createPage(parent.id, "Second");
    await writeRawPageMeta(s, collectionRow.id, {
      collectionRow: {
        source: "notion",
        version: 1,
        databaseId: "synthetic-database",
        values: {},
      },
    });

    const reloaded = new Store(root);
    await reloaded.init();
    await reloaded.deletePage(deleted.id);
    const children = reloaded.readDirectChildren(parent.id);

    expect(children).toEqual([
      { id: first.id, title: "First", icon: "🌱" },
      { id: second.id, title: "Second" },
    ]);
    expect(Object.keys(children[0]).sort()).toEqual(["icon", "id", "title"]);
    expect(Object.keys(children[1]).sort()).toEqual(["id", "title"]);
    expect(Object.isFrozen(children)).toBe(true);
    expect(children.every(Object.isFrozen)).toBe(true);
  });

  it("reads one page's live label, and nothing for a row or an id the tree does not have", async () => {
    const { s, root } = await tmpStore();
    const parent = await s.createPage(null, "Parent");
    const child = await s.createPage(parent.id, "Untitled");
    await s.updateMeta(child.id, { title: "Pantry", icon: "🥫", by: "me" });
    const collectionRow = await s.createPage(parent.id, "Collection row");
    await writeRawPageMeta(s, collectionRow.id, {
      collectionRow: {
        source: "notion",
        version: 1,
        databaseId: "synthetic-database",
        values: {},
      },
    });

    const reloaded = new Store(root);
    await reloaded.init();

    const label = reloaded.readPageLabel(child.id);
    expect(label).toEqual({ id: child.id, title: "Pantry", icon: "🥫" });
    expect(Object.isFrozen(label)).toBe(true);
    expect(reloaded.readPageLabel(parent.id)).toEqual({
      id: parent.id,
      title: "Parent",
    });
    // A row of a collection is not a page a shared body may draw as one,
    // which is the rule `readDirectChildren` keeps for the derived tail.
    expect(reloaded.readPageLabel(collectionRow.id)).toBeNull();
    expect(reloaded.readPageLabel("no-such-page")).toBeNull();
  });

  it("returns an existing deterministic page id instead of creating a duplicate", async () => {
    const { s, root } = await tmpStore();
    const id = "Ky7fPq2vR8sT4wX1zB6nD";
    const fingerprint = "a".repeat(64);
    const first = await s.createPage(null, "Captured thought", {
      id,
      quickCaptureFingerprint: fingerprint,
    });
    const parent = await s.createPage(null, "Filed home");
    await s.renamePage(id, "Renamed thought");
    await s.movePage(id, parent.id);
    const reloaded = new Store(root);
    await reloaded.init();
    const retry = await reloaded.createPage(null, "Captured thought", {
      id,
      quickCaptureFingerprint: fingerprint,
    });

    expect(retry.id).toBe(first.id);
    expect(retry.title).toBe("Renamed thought");
    expect(
      reloaded.getTree()[0].children.filter((page) => page.id === id),
    ).toHaveLength(1);
    await expect(
      reloaded.createPage(null, "Different thought", {
        id,
        quickCaptureFingerprint: "b".repeat(64),
      }),
    ).rejects.toMatchObject({ name: "QuickCaptureConflictError" });
    expect(
      reloaded.getTree()[0].children.filter((page) => page.id === id),
    ).toHaveLength(1);
  });

  it("probes a committed Git notes root without leaving readiness files", async () => {
    const { s, root } = await tmpStore();
    await expect(s.readiness()).rejects.toThrow();

    await git(root, "init", "-q");
    await git(root, "commit", "--allow-empty", "-q", "-m", "initial notes");
    await expect(s.readiness()).resolves.toBeUndefined();

    const entries = await fs.readdir(root);
    expect(
      entries.some((entry) => entry.startsWith(".brain-readiness-")),
    ).toBe(false);
    const gitEntries = await fs.readdir(path.join(root, ".git"));
    expect(
      gitEntries.some((entry) => entry.startsWith(".brain-readiness-")),
    ).toBe(false);

    if (typeof process.getuid !== "function" || process.getuid() !== 0) {
      await fs.chmod(path.join(root, ".git"), 0o555);
      try {
        await expect(s.readiness()).rejects.toThrow();
      } finally {
        await fs.chmod(path.join(root, ".git"), 0o755);
      }
    }
  });

  it("snapshots a dirty Git worktree left behind by an interrupted debounce", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "brain-dirty-start-"));
    await git(root, "init", "-q");
    await fs.writeFile(path.join(root, "seed.txt"), "seed\n");
    await commitAll(root, "initial notes");
    await fs.writeFile(path.join(root, "interrupted.txt"), "durable save\n");

    vi.useFakeTimers();
    try {
      const store = new Store(root);
      await store.init();
      await vi.advanceTimersByTimeAsync(4_100);
    } finally {
      vi.useRealTimers();
    }

    // Poll the committed object, not `git status`: status may refresh the
    // index and briefly own index.lock while the background `git add` starts,
    // turning the test itself into the competing Git process it is observing.
    await vi.waitFor(
      async () => {
        expect(await git(root, "show", "HEAD:interrupted.txt")).toBe(
          "durable save\n",
        );
      },
      { timeout: 2_000, interval: 25 },
    );
    expect((await git(root, "status", "--porcelain")).trim()).toBe("");
  });

  it("makes a background Git snapshot failure visible until a later snapshot heals it", async () => {
    const { s, root } = await tmpStore();
    await git(root, "init", "-q");
    await git(root, "commit", "--allow-empty", "-q", "-m", "initial notes");
    await fs.writeFile(path.join(root, "durable.txt"), "saved body\n");
    const lockPath = path.join(root, ".git", "index.lock");
    await fs.writeFile(lockPath, "held by another writer\n");

    vi.useFakeTimers();
    try {
      scheduleCommit(root);
      await vi.advanceTimersByTimeAsync(4_100);
      await expect(s.readiness()).rejects.toThrow(
        "Git history snapshot is unhealthy",
      );

      await fs.rm(lockPath);
      scheduleCommit(root);
      await vi.advanceTimersByTimeAsync(4_100);
      await expect(s.readiness()).resolves.toBeUndefined();
      expect(await git(root, "show", "HEAD:durable.txt")).toBe("saved body\n");
    } finally {
      vi.useRealTimers();
      await fs.rm(lockPath, { force: true });
    }
  });

  it("never reports green before a dirty startup snapshot is attempted", async () => {
    const { root } = await tmpStore();
    await git(root, "init", "-q");
    await git(root, "commit", "--allow-empty", "-q", "-m", "initial notes");
    await fs.writeFile(path.join(root, "durable.txt"), "saved before restart\n");
    const lockPath = path.join(root, ".git", "index.lock");
    await fs.writeFile(lockPath, "held across restart\n");

    const restarted = new Store(root);
    await restarted.init();
    await expect(restarted.readiness()).rejects.toThrow(
      "Git history snapshot is unhealthy",
    );

    await fs.rm(lockPath);
    await scheduleDirtyCommit(root);
    await expect(restarted.readiness()).resolves.toBeUndefined();
    expect(await git(root, "show", "HEAD:durable.txt")).toBe(
      "saved before restart\n",
    );
  });

  it("nests children", async () => {
    const { s } = await tmpStore();
    const parent = await s.createPage(null, "Parent");
    await s.createPage(parent.id, "Child");
    const tree = s.getTree();
    expect(tree[0].hasChildren).toBe(true);
    expect(tree[0].children[0].title).toBe("Child");
  });

  it("keeps sibling order stable and distinct", async () => {
    const { s } = await tmpStore();
    await s.createPage(null, "One");
    await s.createPage(null, "Two");
    await s.createPage(null, "Three");
    const tree = s.getTree();
    expect(tree.map((n) => n.title)).toEqual(["One", "Two", "Three"]);
    expect(new Set(tree.map((n) => n.order)).size).toBe(3);
  });

  it("serializes concurrent creates: distinct order keys, none dropped", async () => {
    // Fired in parallel (Promise.all) this is exactly the MCP-under-load case
    // that used to mint duplicate order keys — the mutation mutex must give
    // every sibling a distinct fractional index.
    const { s } = await tmpStore();
    const parent = await s.createPage(null, "Parent");
    const metas = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        s.createPage(parent.id, `Child ${i}`),
      ),
    );
    expect(metas.every((m) => typeof m.id === "string" && m.id)).toBe(true);
    const orders = metas.map((m) => m.order);
    expect(new Set(orders).size).toBe(orders.length); // all distinct
    const kids = s.getTree()[0].children;
    expect(kids).toHaveLength(12);
    expect(new Set(kids.map((k) => k.order)).size).toBe(12);
  });

  it("writes with rev, rejects a stale rev", async () => {
    const { s } = await tmpStore();
    const a = await s.createPage(null, "A", { markdown: "v1" });
    const p1 = await s.readPage(a.id);
    const p2 = await s.writePage(a.id, "v2", p1.rev);
    expect(p2.markdown).toBe("v2");
    await expect(s.writePage(a.id, "v3", p1.rev)).rejects.toBeInstanceOf(
      RevConflictError,
    );
    expect((await s.readPage(a.id)).markdown).toBe("v2");
  });

  it("merges a body write over metadata-only revision changes", async () => {
    const { s } = await tmpStore();
    const page = await s.createPage(null, "Before", { markdown: "body v1" });
    const stale = await s.readPage(page.id);

    await s.updateMeta(page.id, { title: "After", icon: "🧠" });
    const written = await s.writePage(
      page.id,
      "body v2",
      stale.rev,
      "me",
      undefined,
      stale.markdown,
    );

    expect(written.markdown).toBe("body v2");
    expect(written.meta).toMatchObject({ title: "After", icon: "🧠" });
  });

  it("persists page appearance and removes false toggles from frontmatter", async () => {
    const { s, root } = await tmpStore();
    const page = await s.createPage(null, "Appearance", { markdown: "body" });

    await s.updateMeta(page.id, {
      font: "serif",
      smallText: true,
      fullWidth: true,
      src: "appearance-test",
    });
    expect(s.getTree()[0]).toMatchObject({
      font: "serif",
      smallText: true,
      fullWidth: true,
    });

    const reloaded = new Store(root);
    await reloaded.init();
    expect((await reloaded.readPage(page.id)).meta).toMatchObject({
      font: "serif",
      smallText: true,
      fullWidth: true,
    });

    const cleared = await reloaded.updateMeta(page.id, {
      font: "sans",
      smallText: false,
      fullWidth: false,
    });
    expect(cleared.font).toBe("sans");
    expect(cleared.smallText).toBeUndefined();
    expect(cleared.fullWidth).toBeUndefined();

    const afterClear = new Store(root);
    await afterClear.init();
    const persisted = await afterClear.readPage(page.id);
    expect(persisted.meta.font).toBe("sans");
    expect(persisted.meta.smallText).toBeUndefined();
    expect(persisted.meta.fullWidth).toBeUndefined();
    const raw = await fs.readFile(
      path.join(afterClear.resolve(page.id), "index.md"),
      "utf8",
    );
    expect(raw).toMatch(/^font: sans$/m);
    expect(raw).not.toMatch(/^(smallText|fullWidth):/m);
  });

  it("keeps page appearance when duplicating a page", async () => {
    const { s } = await tmpStore();
    const page = await s.createPage(null, "Styled", { markdown: "body" });
    await s.updateMeta(page.id, {
      font: "mono",
      smallText: true,
      fullWidth: true,
    });

    const copy = await s.duplicatePage(page.id);

    expect(copy).toMatchObject({
      title: "Styled (copy)",
      font: "mono",
      smallText: true,
      fullWidth: true,
    });
    await expect(s.readPage(copy.id)).resolves.toMatchObject({ markdown: "body" });
  });

  it("rejects stale writes to the same metadata field", async () => {
    const { s } = await tmpStore();
    const page = await s.createPage(null, "Before");

    await s.updateMeta(page.id, {
      title: "First",
      expected: { title: "Before" },
    });
    await expect(
      s.updateMeta(page.id, {
        title: "Second",
        expected: { title: "Before" },
      }),
    ).rejects.toMatchObject({
      name: "MetadataConflictError",
      fields: ["title"],
    });
    await expect(s.readPage(page.id)).resolves.toMatchObject({
      meta: { title: "First" },
    });
  });

  /** THE FIRST STICKER ON A PAGE.
   *
   *  A page with no stickers holds no `stickers` key at all, so a client that
   *  read it has `[]` as its baseline and nothing else to send. That has to
   *  match, in both orders around the page's own autosave, or the first
   *  sticker anybody pins is a 409 and the toast says it changed elsewhere
   *  while nothing else has touched the page. */
  it("accepts an empty list as the baseline for a list the page does not hold", async () => {
    const { s } = await tmpStore();
    const page = await s.createPage(null, "Note");
    const typed = await s.writePage(page.id, "A paragraph.", undefined, "me");
    const sticker = { id: "s1", x: 40, y: 40, text: "" };

    // the autosave first, then the sticker
    const withSticker = await s.updateMeta(page.id, {
      stickers: [sticker],
      expected: { stickers: [] },
      by: "me",
    });
    expect(withSticker.stickers).toEqual([sticker]);

    // the sticker first, then the autosave, then a second sticker move whose
    // baseline is the page's own, and the body write must not move it
    const afterSticker = await s.readPage(page.id);
    expect(afterSticker.meta.stickers).toEqual([sticker]);
    // the rev the tab still holds is the one from before its sticker write:
    // the sticker PATCH answers with metadata and no rev, so the body it
    // loaded is what carries this save past the rev check
    await s.writePage(
      page.id,
      "A paragraph, longer.",
      typed.rev,
      "me",
      undefined,
      "A paragraph.",
    );
    const moved = await s.updateMeta(page.id, {
      stickers: [{ ...sticker, x: 120 }],
      expected: { stickers: [sticker] },
      by: "me",
    });
    expect(moved.stickers).toEqual([{ ...sticker, x: 120 }]);

    // and the same rule on the way back: the last sticker removed leaves the
    // field absent, so the next one starts from `[]` again
    await s.updateMeta(page.id, {
      stickers: [],
      expected: { stickers: [{ ...sticker, x: 120 }] },
      by: "me",
    });
    expect((await s.readPage(page.id)).meta.stickers).toBeUndefined();
    await expect(
      s.updateMeta(page.id, {
        stickers: [sticker],
        expected: { stickers: [] },
        by: "me",
      }),
    ).resolves.toMatchObject({ stickers: [sticker] });
  });

  it("still refuses a list baseline the page does not hold", async () => {
    const { s } = await tmpStore();
    const page = await s.createPage(null, "Note");

    await expect(
      s.updateMeta(page.id, {
        stickers: [{ id: "mine", x: 10, y: 10, text: "" }],
        expected: { stickers: [{ id: "theirs", x: 80, y: 80, text: "hi" }] },
        by: "me",
      }),
    ).rejects.toMatchObject({
      name: "MetadataConflictError",
      fields: ["stickers"],
    });

    await s.updateMeta(page.id, { tags: ["books"], by: "me" });
    await expect(
      s.updateMeta(page.id, { tags: ["films"], expected: { tags: [] }, by: "me" }),
    ).rejects.toMatchObject({
      name: "MetadataConflictError",
      fields: ["tags"],
    });
  });

  it("allows concurrent metadata writes to different fields", async () => {
    const { s } = await tmpStore();
    const page = await s.createPage(null, "Before");

    await Promise.all([
      s.updateMeta(page.id, {
        title: "After",
        expected: { title: "Before" },
      }),
      s.updateMeta(page.id, {
        icon: "🧠",
        expected: { icon: null },
      }),
    ]);

    await expect(s.readPage(page.id)).resolves.toMatchObject({
      meta: { title: "After", icon: "🧠" },
    });
  });

  it("checks share password state without exposing its hash", async () => {
    const { s } = await tmpStore();
    const page = await s.createPage(null, "Shared");
    await s.updateMeta(page.id, {
      sharePass: "hash-one",
      expected: { shareLocked: false },
    });

    await expect(
      s.updateMeta(page.id, {
        sharePass: "hash-two",
        expected: { shareLocked: false },
      }),
    ).rejects.toMatchObject({
      fields: ["shareLocked"],
    });
  });

  it("moves a board card status and position in one Store mutation", async () => {
    const { s, root } = await tmpStore();
    const board = await s.createPage(null, "Board");
    await s.updateMeta(board.id, {
      view: "board",
      sections: ["Todo", "Done"],
    });
    const todo = await s.createPage(board.id, "Todo card", { status: "Todo" });
    const done = await s.createPage(board.id, "Done card", { status: "Done" });

    await s.mutateBoard({
      operation: "move-card",
      boardId: board.id,
      cardId: todo.id,
      status: "Done",
      beforeId: done.id,
    });

    const restarted = new Store(root);
    await restarted.init();
    const boardNode = restarted.getTree()[0];
    expect(boardNode.children.map((card) => card.id)).toEqual([
      todo.id,
      done.id,
    ]);
    await expect(restarted.readPage(todo.id)).resolves.toMatchObject({
      meta: { status: "Done" },
    });
    await expect(
      fs.stat(path.join(root, ".brain-board-intent.json")),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("renames a populated board column atomically across restart", async () => {
    const { s, root } = await tmpStore();
    const board = await s.createPage(null, "Board");
    await s.updateMeta(board.id, {
      view: "board",
      sections: ["Todo", "Done"],
    });
    const first = await s.createPage(board.id, "First", { status: "Todo" });
    const second = await s.createPage(board.id, "Second", { status: "Todo" });

    await s.mutateBoard({
      operation: "rename-column",
      boardId: board.id,
      from: "Todo",
      to: "Next",
    });

    const restarted = new Store(root);
    await restarted.init();
    await expect(restarted.readPage(board.id)).resolves.toMatchObject({
      meta: { sections: ["Next", "Done"] },
    });
    await expect(restarted.readPage(first.id)).resolves.toMatchObject({
      meta: { status: "Next" },
    });
    await expect(restarted.readPage(second.id)).resolves.toMatchObject({
      meta: { status: "Next" },
    });
  });

  it("keeps board journal writer and recovery page-count limits identical", async () => {
    const { s, root } = await tmpStore();
    const internal = s as unknown as {
      writeBoardIntent: (intent: unknown) => Promise<void>;
      reconcileBoardIntent: () => Promise<void>;
    };
    const intent = (count: number) => ({
      version: 1,
      operation: "board",
      boardId: "board",
      pages: Array.from({ length: count }, (_, index) => {
        const pageId = `page-${index}`;
        const beforeRaw = serializePage(
          {
            id: pageId,
            title: "Before",
            order: `order-${index}`,
            created: "2026-01-01T00:00:00.000Z",
            updated: "2026-01-01T00:00:00.000Z",
          },
          "",
        );
        const afterRaw = serializePage(
          {
            id: pageId,
            title: "After",
            order: `order-${index}`,
            created: "2026-01-01T00:00:00.000Z",
            updated: "2026-01-01T00:00:01.000Z",
          },
          "",
        );
        return {
          pageId,
          indexFile: `missing-${index}/index.md`,
          beforeRaw,
          beforeRev: createHash("sha1")
            .update(beforeRaw)
            .digest("hex")
            .slice(0, 12),
          afterRaw,
          afterRev: createHash("sha1")
            .update(afterRaw)
            .digest("hex")
            .slice(0, 12),
        };
      }),
    });

    await internal.writeBoardIntent(intent(1_000));
    await expect(internal.reconcileBoardIntent()).rejects.toMatchObject({
      code: "ENOENT",
    });
    await fs.rm(path.join(root, ".brain-board-intent.json"));

    await expect(internal.writeBoardIntent(intent(1_001))).rejects.toThrow(
      "too many pages",
    );
    await expect(
      fs.stat(path.join(root, ".brain-board-intent.json")),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

  it.each(["board", "first-card", "second-card"] as const)(
    "finishes every page after a crash before writing %s",
    async (crashAt) => {
    const { s, root } = await tmpStore();
    const board = await s.createPage(null, "Board");
    await s.updateMeta(board.id, {
      view: "board",
      sections: ["Todo", "Done"],
    });
    const first = await s.createPage(board.id, "First", { status: "Todo" });
    const second = await s.createPage(board.id, "Second", { status: "Todo" });
    const crashIndex = path.join(
      s.resolve(
        crashAt === "board"
          ? board.id
          : crashAt === "first-card"
            ? first.id
            : second.id,
      ),
      "index.md",
    );
    const restoreReconciliation = blockBoardIntentReconciliation(s);
    const realRename = fs.rename.bind(fs);
    let injected = false;
    const rename = vi.spyOn(fs, "rename").mockImplementation(async (...args) => {
      if (!injected && String(args[1]) === crashIndex) {
        injected = true;
        throw new Error(`simulated stop before ${crashAt}`);
      }
      return realRename(...args);
    });
    try {
      await expect(
        s.mutateBoard({
          operation: "rename-column",
          boardId: board.id,
          from: "Todo",
          to: "Next",
        }),
      ).rejects.toThrow("could not be reconciled");
    } finally {
      rename.mockRestore();
      restoreReconciliation();
    }
    expect(injected).toBe(true);
    await expect(
      fs.stat(path.join(root, ".brain-board-intent.json")),
    ).resolves.toBeDefined();

    const restarted = new Store(root);
    await restarted.init();
    await expect(restarted.readPage(board.id)).resolves.toMatchObject({
      meta: { sections: ["Next", "Done"] },
    });
    await expect(restarted.readPage(first.id)).resolves.toMatchObject({
      meta: { status: "Next" },
    });
    await expect(restarted.readPage(second.id)).resolves.toMatchObject({
      meta: { status: "Next" },
    });
    await expect(
      fs.stat(path.join(root, ".brain-board-intent.json")),
    ).rejects.toMatchObject({ code: "ENOENT" });
    },
  );

  it("rejects a stale body baseline after a real text change", async () => {
    const { s } = await tmpStore();
    const page = await s.createPage(null, "Conflict", { markdown: "body v1" });
    const stale = await s.readPage(page.id);
    await s.writePage(page.id, "remote body", stale.rev);

    await expect(
      s.writePage(
        page.id,
        "local body",
        stale.rev,
        "me",
        undefined,
        stale.markdown,
      ),
    ).rejects.toBeInstanceOf(RevConflictError);
    await expect(s.readPage(page.id)).resolves.toMatchObject({
      markdown: "remote body",
    });
  });

  it("serializes concurrent appends without losing fragments", async () => {
    const { s } = await tmpStore();
    const page = await s.createPage(null, "Log", { markdown: "start" });
    const fragments = Array.from({ length: 16 }, (_, i) => `fragment-${i}`);

    await Promise.all(fragments.map((fragment) => s.appendPage(page.id, fragment)));

    const markdown = (await s.readPage(page.id)).markdown;
    expect(markdown.split("\n\n")).toEqual(["start", ...fragments]);
  });

  it("persists share credentials and rotates their token version", async () => {
    const { s, root } = await tmpStore();
    const page = await s.createPage(null, "Shared");
    const first = await s.updateMeta(page.id, {
      public: true,
      sharePass: "hash-one",
      shareExpiresAt: "2026-08-03T12:00:00.000Z",
    });
    expect(first.shareVersion).toBeGreaterThan(0);

    const reloaded = new Store(root);
    await reloaded.init();
    const persisted = await reloaded.readPage(page.id);
    expect(persisted.meta.sharePass).toBe("hash-one");
    expect(persisted.meta.shareExpiresAt).toBe("2026-08-03T12:00:00.000Z");
    expect(persisted.meta.shareVersion).toBe(first.shareVersion);

    const expiryRotated = await reloaded.updateMeta(page.id, {
      shareExpiresAt: "2026-08-10T12:00:00.000Z",
    });
    expect(expiryRotated.shareVersion).toBe(first.shareVersion! + 1);
    const expiryVersion = expiryRotated.shareVersion!;

    const rotated = await reloaded.updateMeta(page.id, { sharePass: "hash-two" });
    expect(rotated.shareVersion).toBe(expiryVersion + 1);
  });

  it("counts the exact live subtree and binds enablement to that disclosure", async () => {
    const { s } = await tmpStore();
    const root = await s.createPage(null, "Root");
    const child = await s.createPage(root.id, "Child");
    await s.createPage(child.id, "Grandchild");
    await s.createPage(null, "Unrelated");

    const disclosed = await s.readShareScope(root.id);
    expect(disclosed).toMatchObject({
      rootId: root.id,
      descendantCount: 2,
      public: false,
      shareLocked: false,
    });

    await s.createPage(root.id, "Future child");
    await expect(
      s.configureShare(root.id, {
        enabled: true,
        expectedScopeToken: disclosed.scopeToken,
        canEdit: false,
        sharePass: "hash",
        shareExpiresAt: "2026-08-03T12:00:00.000Z",
      }),
    ).rejects.toMatchObject({
      name: "ShareScopeConflictError",
      snapshot: { descendantCount: 3, public: false },
    });
    const unchanged = await s.readPage(root.id);
    expect(unchanged.meta.public).toBeUndefined();
    expect(unchanged.meta.sharePass).toBeUndefined();
    expect(unchanged.meta.shareExpiresAt).toBeUndefined();
  });

  it("discloses every configured overlapping root in stable token-bound order", async () => {
    const { s } = await tmpStore();
    const ancestor = await s.createPage(null, "Ancestor");
    const root = await s.createPage(ancestor.id, "Root");
    const descendantB = await s.createPage(root.id, "Descendant B");
    const descendantA = await s.createPage(root.id, "Descendant A");
    const unrelated = await s.createPage(null, "Unrelated");
    await s.updateMeta(ancestor.id, {
      public: true,
      shareExpiresAt: "2020-01-01T00:00:00.000Z",
    });
    await s.updateMeta(descendantB.id, {
      public: true,
      shareExpiresAt: "not-an-iso-date",
    });
    await s.updateMeta(descendantA.id, { public: true });
    await s.updateMeta(unrelated.id, { public: true });

    const snapshot = await s.readShareScope(root.id);
    const descendants = [
      {
        rootId: descendantA.id,
        title: "Descendant A",
        relation: "descendant" as const,
        shareExpiresAt: null,
        shareLocked: false,
      },
      {
        rootId: descendantB.id,
        title: "Descendant B",
        relation: "descendant" as const,
        shareExpiresAt: "not-an-iso-date",
        shareLocked: false,
      },
    ].sort((a, b) => (a.rootId < b.rootId ? -1 : 1));
    expect(snapshot.overlappingRoots).toEqual([
      {
        rootId: ancestor.id,
        title: "Ancestor",
        relation: "ancestor",
        shareExpiresAt: "2020-01-01T00:00:00.000Z",
        shareLocked: false,
      },
      ...descendants,
    ]);

    await s.updateMeta(descendantA.id, { public: false });
    const changed = await s.readShareScope(root.id);
    expect(changed.scopeToken).not.toBe(snapshot.scopeToken);
    expect(changed.overlappingRoots.map((entry) => entry.rootId)).not.toContain(
      descendantA.id,
    );
    await expect(
      s.configureShare(root.id, {
        enabled: true,
        expectedScopeToken: snapshot.scopeToken,
        canEdit: false,
      }),
    ).rejects.toMatchObject({
      name: "ShareScopeConflictError",
      snapshot: { scopeToken: changed.scopeToken },
    });
    expect((await s.readPage(root.id)).meta.public).toBeUndefined();
  });

  it("blocks a fresh nested grant but lets an existing overlapping root edit and revoke", async () => {
    const { s } = await tmpStore();
    const ancestor = await s.createPage(null, "Ancestor");
    const root = await s.createPage(ancestor.id, "Root");
    await s.updateMeta(ancestor.id, { public: true });

    const blocked = await s.readShareScope(root.id);
    await expect(
      s.configureShare(root.id, {
        enabled: true,
        expectedScopeToken: blocked.scopeToken,
        canEdit: false,
      }),
    ).rejects.toMatchObject({
      name: "ShareScopeConflictError",
      snapshot: {
        overlappingRoots: [
          expect.objectContaining({
            rootId: ancestor.id,
            relation: "ancestor",
          }),
        ],
      },
    });
    expect((await s.readPage(root.id)).meta.public).toBeUndefined();

    // A legacy overlap is not migrated or frozen: management and revocation
    // remain available until the owner removes it explicitly.
    await s.updateMeta(root.id, { public: true });
    const existing = await s.readShareScope(root.id);
    await expect(
      s.configureShare(root.id, {
        enabled: true,
        expectedScopeToken: existing.scopeToken,
        canEdit: false,
        sharePass: "replacement-hash",
      }),
    ).resolves.toBeUndefined();
    expect((await s.readPage(root.id)).meta.sharePass).toBe("replacement-hash");
    await expect(
      s.configureShare(root.id, { enabled: false }),
    ).resolves.toBeUndefined();
    expect((await s.readPage(root.id)).meta.public).toBeUndefined();
  });

  it("serializes concurrent ancestor and descendant grants so only one wins", async () => {
    const { s } = await tmpStore();
    const ancestor = await s.createPage(null, "Ancestor");
    const descendant = await s.createPage(ancestor.id, "Descendant");
    const [ancestorScope, descendantScope] = await Promise.all([
      s.readShareScope(ancestor.id),
      s.readShareScope(descendant.id),
    ]);

    const results = await Promise.allSettled([
      s.configureShare(ancestor.id, {
        enabled: true,
        expectedScopeToken: ancestorScope.scopeToken,
        canEdit: false,
      }),
      s.configureShare(descendant.id, {
        enabled: true,
        expectedScopeToken: descendantScope.scopeToken,
        canEdit: false,
      }),
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((result) => result.status === "rejected");
    expect(rejected).toMatchObject({
      status: "rejected",
      reason: {
        name: "ShareScopeConflictError",
        snapshot: { overlappingRoots: [expect.any(Object)] },
      },
    });
    const publicRoots = (
      await Promise.all([s.readPage(ancestor.id), s.readPage(descendant.id)])
    ).filter((page) => page.meta.public);
    expect(publicRoots).toHaveLength(1);
  });

  it("persists public authority, password, and expiry in one share mutation", async () => {
    const { s, root } = await tmpStore();
    const page = await s.createPage(null, "Shared");
    const disclosed = await s.readShareScope(page.id);
    const persist = vi.spyOn(
      s as unknown as { persist: (entry: unknown) => Promise<void> },
      "persist",
    );

    await s.configureShare(page.id, {
      enabled: true,
      expectedScopeToken: disclosed.scopeToken,
      canEdit: false,
      sharePass: "protected-hash",
      shareExpiresAt: "2026-08-03T12:00:00.000Z",
    });

    expect(persist).toHaveBeenCalledTimes(1);
    const reloaded = new Store(root);
    await reloaded.init();
    await expect(reloaded.readPage(page.id)).resolves.toMatchObject({
      meta: {
        public: true,
        sharePass: "protected-hash",
        shareExpiresAt: "2026-08-03T12:00:00.000Z",
        shareVersion: 1,
      },
    });
  });

  it("preserves disabled share credentials when re-enabling without replacements", async () => {
    const { s } = await tmpStore();
    const page = await s.createPage(null, "Shared");
    await s.updateMeta(page.id, {
      sharePass: "existing-hash",
      shareExpiresAt: "2026-08-03T12:00:00.000Z",
    });
    const disclosed = await s.readShareScope(page.id);

    await s.configureShare(page.id, {
      enabled: true,
      expectedScopeToken: disclosed.scopeToken,
      canEdit: false,
    });

    await expect(s.readPage(page.id)).resolves.toMatchObject({
      meta: {
        public: true,
        sharePass: "existing-hash",
        shareExpiresAt: "2026-08-03T12:00:00.000Z",
      },
    });
  });

  it("revokes sharing without a stale subtree precondition", async () => {
    const { s } = await tmpStore();
    const root = await s.createPage(null, "Root");
    const disclosed = await s.readShareScope(root.id);
    await s.configureShare(root.id, {
      enabled: true,
      expectedScopeToken: disclosed.scopeToken,
      canEdit: false,
      sharePass: null,
      shareExpiresAt: null,
    });
    await s.createPage(root.id, "New child");

    await s.configureShare(root.id, { enabled: false });

    const readBack = await s.readShareScope(root.id);
    expect(readBack).toMatchObject({
      descendantCount: 1,
      public: false,
    });
  });

  it("turns off sharing for a deleted subtree", async () => {
    const { s } = await tmpStore();
    const parent = await s.createPage(null, "Parent");
    const child = await s.createPage(parent.id, "Child");
    await s.updateMeta(parent.id, {
      public: true,
      sharePass: "parent-hash",
      shareExpiresAt: "2026-08-03T12:00:00.000Z",
    });
    await s.updateMeta(child.id, {
      public: true,
      sharePass: "child-hash",
      shareExpiresAt: "2026-08-03T12:00:00.000Z",
    });

    await s.deletePage(parent.id);

    expect(s.isDeleted(parent.id)).toBe(true);
    expect(s.isDeleted(child.id)).toBe(true);
    expect((await s.readPage(parent.id)).meta.public).toBeUndefined();
    expect((await s.readPage(parent.id)).meta.sharePass).toBeUndefined();
    expect((await s.readPage(parent.id)).meta.shareExpiresAt).toBeUndefined();
    expect((await s.readPage(child.id)).meta.public).toBeUndefined();
    expect((await s.readPage(child.id)).meta.sharePass).toBeUndefined();
    expect((await s.readPage(child.id)).meta.shareExpiresAt).toBeUndefined();
  });

  it("clears the edit grant when a shared subtree is deleted, and restore does not bring it back", async () => {
    const { s } = await tmpStore({ publicOrigin: "https://brain.test" });
    const parent = await s.createPage(null, "Parent");
    await s.createPage(parent.id, "Child");
    const disclosed = await s.readShareScope(parent.id);
    await s.configureShare(parent.id, {
      enabled: true,
      expectedScopeToken: disclosed.scopeToken,
      canEdit: true,
    });
    expect((await s.readPage(parent.id)).meta.shareEdit).toBe(true);

    await s.deletePage(parent.id);

    const deleted = (await s.readPage(parent.id)).meta;
    expect(deleted.public).toBeUndefined();
    expect(deleted.shareEdit).toBeUndefined();
    expect(deleted.shareVersion).toBe(2);

    await s.restorePage(parent.id);

    const restored = (await s.readPage(parent.id)).meta;
    expect(restored.public).toBeUndefined();
    expect(restored.shareEdit).toBeUndefined();
    expect((await s.readShareScope(parent.id)).shareEdit).toBe(false);
  });

  it("checks subtree membership without exposing mutable tree state", async () => {
    const { s } = await tmpStore();
    const root = await s.createPage(null, "Root");
    const child = await s.createPage(root.id, "Child");
    const grandchild = await s.createPage(child.id, "Grandchild");
    const sibling = await s.createPage(null, "Sibling");

    expect(s.isWithinSubtree(root.id, root.id)).toBe(true);
    expect(s.isWithinSubtree(root.id, child.id)).toBe(true);
    expect(s.isWithinSubtree(root.id, grandchild.id)).toBe(true);
    expect(s.isWithinSubtree(child.id, grandchild.id)).toBe(true);
    expect(s.isWithinSubtree(child.id, root.id)).toBe(false);
    expect(s.isWithinSubtree(root.id, sibling.id)).toBe(false);
    expect(s.isWithinSubtree(root.id, "missing-page")).toBe(false);
    expect(s.isWithinSubtree("missing-root", child.id)).toBe(false);
  });

  it("writes attachments atomically through the store", async () => {
    const { s, root } = await tmpStore();
    const saved = await s.saveAttachment({
      data: new TextEncoder().encode("hello"),
      originalName: "notes.txt",
      mimeType: "text/plain",
    });

    expect(saved.name).toBe("notes.txt");
    expect(saved.url).toBe(
      `/_attachments-v2/${createHash("sha256").update("hello").digest("hex")}.txt`,
    );
    const fileName = saved.url.slice("/_attachments-v2/".length);
    await expect(
      fs.readFile(path.join(root, "_attachments", fileName), "utf8"),
    ).resolves.toBe("hello");
  });

  /** THE NAME IS THE BYTES, SO A SECOND SAVE IS THE FIRST FILE.
   *
   *  The general save used to mint a fresh `nanoid(12)`, which meant the same
   *  mail attachment saved twice left two files, two urls and two Markdown
   *  lines. The inode is what says the second call wrote nothing: an
   *  `atomicWrite` renames a fresh temp file into place, so a rewrite would
   *  show up as a different one even though the bytes match.
   *
   *  The mtime is the other half, and it moves. The sweep collects an
   *  unreferenced file 24 hours after that stamp, so a save that left the stamp
   *  alone would answer a url whose grace had already run out. Backdated before
   *  the second save so the refresh is visible rather than a tie inside one
   *  millisecond. */
  it("answers the existing file for a second save of the same bytes", async () => {
    const { s, root } = await tmpStore();
    const file = () => ({
      data: new TextEncoder().encode("one invoice"),
      originalName: "invoice.txt",
      mimeType: "text/plain",
    });
    const directory = path.join(root, "_attachments");

    const first = await s.saveAttachment(file());
    const name = first.url.slice("/_attachments-v2/".length);
    const before = await fs.stat(path.join(directory, name));
    const backdated = new Date(Date.now() - 48 * 60 * 60 * 1000);
    await fs.utimes(path.join(directory, name), backdated, backdated);
    const second = await s.saveAttachment(file());

    expect(second).toEqual(first);
    expect(await fs.readdir(directory)).toEqual([name]);
    const after = await fs.stat(path.join(directory, name));
    expect(after.ino).toBe(before.ino);
    expect(after.mtimeMs).toBeGreaterThan(backdated.getTime());
  });

  /** A URL A SWEEP IS ABOUT TO DELETE IS NOT AN ANSWER.
   *
   *  An abandoned file sits in the folder until the sweep's 24 hours are up.
   *  Saving those bytes again hands the caller its url, and the line naming it
   *  is written after that: under the old naming the file was always brand new,
   *  so the window was zero, and a save that wrote nothing and touched nothing
   *  would have made it the whole grace period. */
  it("keeps a file a second save handed out, even one the sweep was about to take", async () => {
    const { s, root } = await tmpStore();
    const directory = path.join(root, "_attachments");
    const file = () => ({
      data: new TextEncoder().encode("abandoned once"),
      originalName: "draft.txt",
      mimeType: "text/plain",
    });

    const first = await s.saveAttachment(file());
    const name = first.url.slice("/_attachments-v2/".length);
    const old = new Date(Date.now() - 48 * 60 * 60 * 1000);
    await fs.utimes(path.join(directory, name), old, old);

    const second = await s.saveAttachment(file());
    expect(second.url).toBe(first.url);

    // A purge is what runs the sweep, and nothing references the file.
    const doomed = await s.createPage(null, "Doomed");
    await s.deletePage(doomed.id);
    await s.purgePage(doomed.id);

    await expect(
      fs.access(path.join(directory, name)),
    ).resolves.toBeUndefined();
  });

  it("adds no commit for a second save of the same bytes", async () => {
    const { s, root } = await tmpStore();
    await git(root, "init", "-q");
    await git(root, "commit", "--allow-empty", "-q", "-m", "initial notes");
    const file = () => ({
      data: new TextEncoder().encode("one receipt"),
      originalName: "receipt.txt",
      mimeType: "text/plain",
    });

    vi.useFakeTimers();
    try {
      await s.saveAttachment(file());
      await settleGitSnapshot(root);
      const afterFirst = (await git(root, "rev-parse", "HEAD")).trim();
      await s.saveAttachment(file());
      await settleGitSnapshot(root);

      expect((await git(root, "rev-parse", "HEAD")).trim()).toBe(afterFirst);
      expect((await git(root, "status", "--porcelain")).trim()).toBe("");
    } finally {
      vi.useRealTimers();
    }
  });

  /** A NAME ALWAYS HOLDS THE BYTES IT IS THE DIGEST OF.
   *
   *  That invariant is what the whole share index rests on: a grant recorded
   *  against a name can never come to point at different content. The disk
   *  probe asks for the digest and not merely for a file, so a name carrying
   *  anything else is corruption to be repaired rather than a second version of
   *  these bytes to be answered. Reachable by a truncated write from an older
   *  install, a restore that put half a file back, or a notes folder edited by
   *  hand. */
  it("rewrites a file whose bytes do not match the name it is under", async () => {
    const { s, root } = await tmpStore();
    const directory = path.join(root, "_attachments");
    const data = new TextEncoder().encode("the real bytes");
    const name = `${createHash("sha256").update(data).digest("hex")}.txt`;
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(path.join(directory, name), "not these bytes at all");

    const saved = await s.saveAttachment({
      data,
      originalName: "notes.txt",
      mimeType: "text/plain",
    });

    expect(saved.url).toBe(`/_attachments-v2/${name}`);
    await expect(
      fs.readFile(path.join(directory, name), "utf8"),
    ).resolves.toBe("the real bytes");
  });

  it("writes a second file when one original name carries different bytes", async () => {
    const { s, root } = await tmpStore();
    const save = (body: string) =>
      s.saveAttachment({
        data: new TextEncoder().encode(body),
        originalName: "invoice.txt",
        mimeType: "text/plain",
      });

    const first = await save("March");
    const second = await save("April");

    expect(second.url).not.toBe(first.url);
    expect(await fs.readdir(path.join(root, "_attachments"))).toHaveLength(2);
  });

  it.each(["generic", "notion"] as const)(
    "rejects a permanent attachment parent symlink for %s writes without touching its target",
    async (kind) => {
      const { s, root } = await tmpStore();
      const outside = await fs.mkdtemp(
        path.join(os.tmpdir(), "brain-attachment-outside-"),
      );
      await fs.symlink(outside, path.join(root, "_attachments"));
      let reservationToken = "";
      let sha256 = "";
      let failure: unknown;
      try {
        if (kind === "generic") {
          await s.saveAttachment({
            data: new TextEncoder().encode("must stay inside"),
            originalName: "blocked.txt",
            mimeType: "text/plain",
          });
        } else {
          const reserved = await reserveNotionImport(s, {
            notionId: NOTION_PAGE,
            sourceHash: SOURCE_A,
            parentId: null,
            title: "Blocked promotion",
          });
          if (reserved.status !== "reserved") {
            throw new Error("expected reservation");
          }
          reservationToken = reserved.reservationToken;
          const bytes = new TextEncoder().encode("staged only");
          const saved = await saveNotionAttachment(
            s,
            NOTION_PAGE,
            SOURCE_A,
            reservationToken,
            {
              data: bytes,
              originalName: "blocked.txt",
              mimeType: "text/plain",
            },
          );
          sha256 = createHash("sha256").update(bytes).digest("hex");
          const markdown = `[blocked](${saved.url})`;
          await s.finalizeNotionImport({
            notionId: NOTION_PAGE,
            sourceHash: SOURCE_A,
            conversionHash: conversionHash(
              SOURCE_A,
              "Blocked promotion",
              markdown,
            ),
            reservationToken,
            markdown,
          });
        }
      } catch (error) {
        failure = error;
      }
      expect(failure).toMatchObject({
        code: "attachment_store_unavailable",
        message: "Attachment store is unavailable",
      });
      const message = failure instanceof Error ? failure.message : String(failure);
      if (reservationToken) expect(message).not.toContain(reservationToken);
      if (sha256) expect(message).not.toContain(sha256);
      await expect(fs.readdir(outside)).resolves.toEqual([]);
      await fs.rm(outside, { recursive: true, force: true });
    },
  );

  it("validates attachment size, active MIME, and known signatures in Store", async () => {
    const { s } = await tmpStore();

    await expect(
      s.saveAttachment({
        data: new Uint8Array(25 * 1024 * 1024 + 1),
        originalName: "large.bin",
        mimeType: "application/octet-stream",
      }),
    ).rejects.toMatchObject({
      name: "AttachmentValidationError",
      code: "too_large",
    });
    await expect(
      s.saveAttachment({
        data: new TextEncoder().encode("<script>alert(1)</script>"),
        originalName: "active.html",
        mimeType: "text/html",
      }),
    ).rejects.toMatchObject({
      code: "blocked_mime",
    });
    await expect(
      s.saveAttachment({
        data: new TextEncoder().encode("not a png"),
        originalName: "fake.png",
        mimeType: "image/png",
      }),
    ).rejects.toMatchObject({
      code: "mime_mismatch",
    });
  });

  it("derives a safe stored extension from MIME instead of an active filename", async () => {
    const { s } = await tmpStore();
    const text = await s.saveAttachment({
      data: new TextEncoder().encode("safe"),
      originalName: "renamed.html",
      mimeType: "text/plain; charset=utf-8",
    });
    const binary = await s.saveAttachment({
      data: new Uint8Array([1, 2, 3]),
      originalName: "unknown.html",
      mimeType: "application/octet-stream",
    });

    expect(text.url).toMatch(/\.txt$/);
    expect(text.type).toBe("text/plain");
    expect(binary.url).toMatch(/\.bin$/);
  });

  it("uses canonical raster MIME for signatures, URLs, and returned types", async () => {
    const { s } = await tmpStore();
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0x00]);
    const png = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    const misleadingJpg = await s.saveAttachment({
      data: jpeg,
      originalName: "photo.png",
      mimeType: "image/jpg",
    });
    const progressiveJpg = await s.saveAttachment({
      data: jpeg,
      originalName: "extensionless",
      mimeType: "image/pjpeg",
    });
    const extensionlessPng = await s.saveAttachment({
      data: png,
      originalName: "extensionless",
      mimeType: "image/x-png",
    });

    expect(misleadingJpg).toMatchObject({ type: "image/jpeg" });
    expect(misleadingJpg.url).toMatch(/\.jpg$/);
    expect(progressiveJpg).toMatchObject({ type: "image/jpeg" });
    expect(progressiveJpg.url).toMatch(/\.jpg$/);
    expect(extensionlessPng).toMatchObject({ type: "image/png" });
    expect(extensionlessPng.url).toMatch(/\.png$/);
    await expect(
      s.saveAttachment({
        data: png,
        originalName: "misleading.png",
        mimeType: "image/jpg",
      }),
    ).rejects.toMatchObject({ code: "mime_mismatch" });
  });

  it.each(["image/x-svg+xml", "application/svg+xml"])(
    "blocks canonical SVG alias %s from generic attachment upload",
    async (mimeType) => {
      const { s } = await tmpStore();
      await expect(
        s.saveAttachment({
          data: new TextEncoder().encode(
            '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
          ),
          originalName: "misleading.png",
          mimeType,
        }),
      ).rejects.toMatchObject({ code: "blocked_mime" });
    },
  );

  it("allows canonical SVG aliases only in Notion staging as downloadable files", async () => {
    const { s, root } = await tmpStore();
    const reserved = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      parentId: null,
      title: "SVG file",
    });
    if (reserved.status !== "reserved") throw new Error("expected reservation");
    const bytes = new TextEncoder().encode(
      '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
    );
    const saved = await saveNotionAttachment(
      s,
      NOTION_PAGE,
      SOURCE_A,
      reserved.reservationToken,
      {
        data: bytes,
        originalName: "misleading.png",
        mimeType: "image/x-svg+xml",
      },
    );
    expect(saved.type).toBe("image/svg+xml");
    expect(saved.url).toMatch(/\.svg$/);
    const markdown = `[download SVG](${saved.url})`;
    await s.finalizeNotionImport({
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      conversionHash: conversionHash(SOURCE_A, "SVG file", markdown),
      reservationToken: reserved.reservationToken,
      markdown,
    });
    expect(
      new Uint8Array(
        await fs.readFile(
          path.join(
            root,
            "_attachments",
            saved.url.slice("/_attachments-v2/".length),
          ),
        ),
      ),
    ).toEqual(bytes);
  });

  it("keeps aliased Notion cover URL, bytes, and type canonical", async () => {
    const { s, root } = await tmpStore();
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0x00]);
    const hash = createHash("sha256").update(bytes).digest("hex");
    const cover = notionAttachmentUrl(hash, "misleading.png", "image/jpg");
    expect(cover).toBe(`/_attachments-v2/${hash}.jpg`);
    const reserved = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      parentId: null,
      title: "Aliased cover",
      cover,
    });
    if (reserved.status !== "reserved") throw new Error("expected reservation");
    const saved = await saveNotionAttachment(
      s,
      NOTION_PAGE,
      SOURCE_A,
      reserved.reservationToken,
      {
        data: bytes,
        originalName: "misleading.png",
        mimeType: "image/jpg",
      },
    );
    expect(saved).toMatchObject({ url: cover, type: "image/jpeg" });
    await s.finalizeNotionImport({
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      conversionHash: conversionHash(
        SOURCE_A,
        "Aliased cover",
        "body",
        undefined,
        cover,
      ),
      reservationToken: reserved.reservationToken,
      cover,
      markdown: "body",
    });
    expect(
      new Uint8Array(await fs.readFile(path.join(root, "_attachments", `${hash}.jpg`))),
    ).toEqual(bytes);
  });

  it("atomically reserves one page for concurrent calls with the same notionId", async () => {
    const { s } = await tmpStore();
    const attempts = await Promise.all(
      Array.from({ length: 12 }, () =>
        reserveNotionImport(s, {
          notionId: NOTION_PAGE,
          sourceHash: SOURCE_A,
          parentId: null,
          title: "Harvest Log",
        }),
      ),
    );

    expect(attempts.filter((result) => result.status === "reserved")).toHaveLength(1);
    const busy = attempts.filter((result) => result.status === "busy");
    expect(busy).toHaveLength(11);
    expect(busy[0]).toMatchObject({
      retryAfterMs: expect.any(Number),
    });
    if (busy[0]?.status === "busy") {
      expect(busy[0].retryAfterMs).toBeGreaterThan(14 * 60 * 1_000);
      expect(busy[0].retryAfterMs).toBeLessThanOrEqual(15 * 60 * 1_000);
    }
    expect(new Set(attempts.map((result) => result.page.id)).size).toBe(1);
    expect(s.getTree()).toHaveLength(1);
  });

  it("reconciles a completed reserve rename after a transient directory fsync failure", async () => {
    const { s, root } = await tmpStore();
    const realOpen = fs.open.bind(fs);
    let injected = false;
    const open = vi.spyOn(fs, "open").mockImplementation(async (...args) => {
      const handle = await realOpen(...args);
      const [file, flags] = args;
      if (
        !injected &&
        flags === "r" &&
        path.dirname(String(file)) === root &&
        path.basename(String(file)) === "page"
      ) {
        injected = true;
        vi.spyOn(handle, "sync").mockRejectedValueOnce(
          new Error("transient directory fsync failure"),
        );
      }
      return handle;
    });
    try {
      const token = "client_saved_token_1234567890";
      const reserved = await reserveNotionImport(s, {
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        parentId: null,
        title: "Page",
        reservationToken: token,
      });

      expect(injected).toBe(true);
      expect(reserved).toMatchObject({
        status: "reserved",
        reservationToken: token,
      });
      expect(s.getTree()).toHaveLength(1);
      await expect(
        reserveNotionImport(s, {
          notionId: NOTION_PAGE,
          sourceHash: SOURCE_A,
          parentId: null,
          title: "Page",
          reservationToken: token,
        }),
      ).resolves.toMatchObject({
        status: "reserved",
        page: { id: reserved.page.id },
      });
      expect(s.getTree()).toHaveLength(1);
    } finally {
      open.mockRestore();
    }
  });

  it("does not acknowledge reserve while post-rename directory fsync keeps failing", async () => {
    const { s } = await tmpStore();
    const realOpen = fs.open.bind(fs);
    const token = "persistent_fsync_token_1234";
    const open = vi.spyOn(fs, "open").mockImplementation(async (...args) => {
      const handle = await realOpen(...args);
      const [file, flags] = args;
      if (flags === "r" && path.basename(String(file)) === "page") {
        vi.spyOn(handle, "sync").mockRejectedValue(
          new Error("persistent directory fsync failure"),
        );
      }
      return handle;
    });
    try {
      await expect(
        reserveNotionImport(s, {
          notionId: NOTION_PAGE,
          sourceHash: SOURCE_A,
          parentId: null,
          title: "Page",
          reservationToken: token,
        }),
      ).rejects.toThrow("persistent directory fsync failure");
      expect(s.findNotionPage(NOTION_PAGE)).toMatchObject({
        notionId: NOTION_PAGE,
        importing: { sourceHash: SOURCE_A },
      });
      expect(s.getTree()).toHaveLength(1);
    } finally {
      open.mockRestore();
    }

    await expect(
      reserveNotionImport(s, {
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        parentId: null,
        title: "Page",
        reservationToken: token,
      }),
    ).resolves.toMatchObject({
      status: "reserved",
      reservationToken: token,
      created: false,
    });
    expect(s.getTree()).toHaveLength(1);
  });

  it.each(["adopted", "finalized"] as const)(
    "keeps a visible %s-page reservation owned after persistent post-rename fsync failure",
    async (kind) => {
      const { s } = await tmpStore();
      let pageId: string;
      if (kind === "adopted") {
        const page = await s.createPage(null, "Existing", { markdown: "old" });
        await adoptExisting(s, page.id, NOTION_PAGE, SOURCE_A);
        pageId = page.id;
      } else {
        const first = await reserveNotionImport(s, {
          notionId: NOTION_PAGE,
          sourceHash: SOURCE_A,
          parentId: null,
          title: "Existing",
        });
        if (first.status !== "reserved") throw new Error("expected reservation");
        await s.finalizeNotionImport({
          notionId: NOTION_PAGE,
          sourceHash: SOURCE_A,
          conversionHash: conversionHash(SOURCE_A, "Existing", "old"),
          reservationToken: first.reservationToken,
          markdown: "old",
        });
        pageId = first.page.id;
      }

      const pageDir = s.resolve(pageId);
      const indexPath = path.join(pageDir, "index.md");
      const ownerToken = `visible_${kind}_owner_token_0001`;
      const competitorToken = `visible_${kind}_competitor_0001`;
      const realOpen = fs.open.bind(fs);
      const open = vi.spyOn(fs, "open").mockImplementation(async (...args) => {
        const handle = await realOpen(...args);
        const [file, flags] = args;
        if (flags === "r" && String(file) === pageDir) {
          vi.spyOn(handle, "sync").mockRejectedValue(
            new Error("persistent existing reserve directory fsync failure"),
          );
        }
        return handle;
      });
      try {
        await expect(
          reserveNotionImport(s, {
            notionId: NOTION_PAGE,
            sourceHash: SOURCE_B,
            parentId: null,
            title: "Existing",
            reservationToken: ownerToken,
          }),
        ).rejects.toThrow("persistent existing reserve directory fsync failure");
      } finally {
        open.mockRestore();
      }

      expect(s.findNotionPage(NOTION_PAGE)).toMatchObject({
        id: pageId,
        importing: { sourceHash: SOURCE_B, leaseFresh: true },
      });
      expect((await s.readPage(pageId)).meta.notionImportToken).toBe(ownerToken);

      await expect(
        reserveNotionImport(s, {
          notionId: NOTION_PAGE,
          sourceHash: SOURCE_B,
          parentId: null,
          title: "Existing",
          reservationToken: competitorToken,
        }),
      ).resolves.toMatchObject({ status: "busy", page: { id: pageId } });
      expect(await fs.readFile(indexPath, "utf8")).not.toContain(competitorToken);

      await expect(
        reserveNotionImport(s, {
          notionId: NOTION_PAGE,
          sourceHash: SOURCE_B,
          parentId: null,
          title: "Existing",
          reservationToken: ownerToken,
        }),
      ).resolves.toMatchObject({
        status: "reserved",
        page: { id: pageId },
        reservationToken: ownerToken,
      });
    },
  );

  it("does not fall back to root when a notion parent is missing", async () => {
    const { s } = await tmpStore();

    await expect(
      reserveNotionImport(s, {
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        parentId: "missing-parent",
        title: "Child",
      }),
    ).rejects.toMatchObject({ name: "NotFoundError" });
    expect(s.getTree()).toHaveLength(0);
    expect(s.findNotionPage(NOTION_PAGE)).toBeNull();
  });

  it("enforces one page per notionId even through the generic Store API", async () => {
    const { s } = await tmpStore();
    const first = await s.createPage(null, "First", { notionId: NOTION_PAGE });

    await expect(
      s.createPage(null, "Duplicate", { notionId: NOTION_PAGE }),
    ).rejects.toMatchObject({
      name: "NotionImportConflictError",
      code: "reservation_mismatch",
    });
    expect(s.getTree().map((page) => page.id)).toEqual([first.id]);
  });

  it("persists reservation ownership across a Store restart", async () => {
    const { s, root } = await tmpStore();
    const reserved = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      parentId: null,
      title: "Page",
    });
    if (reserved.status !== "reserved") throw new Error("expected reservation");

    const reloaded = new Store(root);
    await reloaded.init();
    const resumed = await reserveNotionImport(reloaded, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      parentId: null,
      title: "Page",
      reservationToken: reserved.reservationToken,
    });

    expect(resumed).toMatchObject({
      status: "reserved",
      page: { id: reserved.page.id },
      reservationToken: reserved.reservationToken,
      created: false,
    });
  });

  it("takes over an abandoned reservation only after its TTL", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-07-11T10:00:00.000Z"));
      const { s } = await tmpStore();
      const first = await reserveNotionImport(s, {
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        parentId: null,
        title: "Page",
      });
      if (first.status !== "reserved") throw new Error("expected reservation");

      vi.setSystemTime(new Date("2026-07-11T10:16:00.000Z"));
      const takeover = await reserveNotionImport(s, {
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_B,
        parentId: null,
        title: "Page",
      });

      expect(takeover.status).toBe("reserved");
      if (takeover.status !== "reserved") throw new Error("expected takeover");
      expect(takeover.reservationToken).not.toBe(first.reservationToken);
      expect(takeover.created).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("renews the reservation lease when an attachment upload makes progress", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-07-11T10:00:00.000Z"));
      const { s } = await tmpStore();
      const first = await reserveNotionImport(s, {
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        parentId: null,
        title: "Page",
      });
      if (first.status !== "reserved") throw new Error("expected reservation");

      vi.setSystemTime(new Date("2026-07-11T10:14:00.000Z"));
      await saveNotionAttachment(s,
        NOTION_PAGE,
        SOURCE_A,
        first.reservationToken,
        {
          data: new TextEncoder().encode("progress"),
          originalName: "progress.txt",
          mimeType: "text/plain",
        },
      );
      vi.setSystemTime(new Date("2026-07-11T10:16:00.000Z"));
      await expect(
        reserveNotionImport(s, {
          notionId: NOTION_PAGE,
          sourceHash: SOURCE_B,
          parentId: null,
          title: "Page",
        }),
      ).resolves.toMatchObject({ status: "busy" });

      vi.setSystemTime(new Date("2026-07-11T10:31:00.000Z"));
      await expect(
        reserveNotionImport(s, {
          notionId: NOTION_PAGE,
          sourceHash: SOURCE_B,
          parentId: null,
          title: "Page",
        }),
      ).resolves.toMatchObject({ status: "reserved" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a visibly renewed near-expiry lease owned after post-rename fsync failure", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-07-11T10:00:00.000Z"));
      const { s } = await tmpStore();
      const ownerToken = "near_expiry_owner_token_0001";
      const competitorToken = "near_expiry_competitor_0001";
      const first = await reserveNotionImport(s, {
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        parentId: null,
        title: "Page",
        reservationToken: ownerToken,
      });
      if (first.status !== "reserved") throw new Error("expected reservation");

      const pageDir = s.resolve(first.page.id);
      const indexPath = path.join(pageDir, "index.md");
      vi.setSystemTime(new Date("2026-07-11T10:14:59.000Z"));
      const realOpen = fs.open.bind(fs);
      const open = vi.spyOn(fs, "open").mockImplementation(async (...args) => {
        const handle = await realOpen(...args);
        const [file, flags] = args;
        if (flags === "r" && String(file) === pageDir) {
          vi.spyOn(handle, "sync").mockRejectedValue(
            new Error("persistent renewal directory fsync failure"),
          );
        }
        return handle;
      });
      try {
        await expect(
          reserveNotionImport(s, {
            notionId: NOTION_PAGE,
            sourceHash: SOURCE_A,
            parentId: null,
            title: "Page",
            reservationToken: ownerToken,
          }),
        ).rejects.toThrow("persistent renewal directory fsync failure");
      } finally {
        open.mockRestore();
      }

      vi.setSystemTime(new Date("2026-07-11T10:15:01.000Z"));
      expect(s.findNotionPage(NOTION_PAGE)).toMatchObject({
        importing: { sourceHash: SOURCE_A, leaseFresh: true },
      });
      expect((await s.readPage(first.page.id)).meta.notionImportToken).toBe(
        ownerToken,
      );
      await expect(
        reserveNotionImport(s, {
          notionId: NOTION_PAGE,
          sourceHash: SOURCE_B,
          parentId: null,
          title: "Page",
          reservationToken: competitorToken,
        }),
      ).resolves.toMatchObject({ status: "busy", page: { id: first.page.id } });
      expect(await fs.readFile(indexPath, "utf8")).not.toContain(competitorToken);

      await expect(
        reserveNotionImport(s, {
          notionId: NOTION_PAGE,
          sourceHash: SOURCE_A,
          parentId: null,
          title: "Page",
          reservationToken: ownerToken,
        }),
      ).resolves.toMatchObject({
        status: "reserved",
        page: { id: first.page.id },
        reservationToken: ownerToken,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("finalizes a notion reservation once and makes retries idempotent", async () => {
    const { s, root } = await tmpStore();
    const reserved = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      parentId: null,
      title: "Harvest Log",
    });
    expect(reserved.status).toBe("reserved");
    if (reserved.status !== "reserved") throw new Error("expected reservation");

    const finalized = await s.finalizeNotionImport({
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      conversionHash: conversionHash(
        SOURCE_A,
        "🧺 Harvest Log",
        "Imported body",
      ),
      reservationToken: reserved.reservationToken,
      title: "🧺 Harvest Log",
      markdown: "Imported body",
    });
    const repeated = await s.finalizeNotionImport({
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      conversionHash: conversionHash(
        SOURCE_A,
        "🧺 Harvest Log",
        "Imported body",
      ),
      reservationToken: reserved.reservationToken,
      markdown: "must not overwrite",
    });
    const skipped = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      conversionHash: conversionHash(
        SOURCE_A,
        "🧺 Harvest Log",
        "Imported body",
      ),
      parentId: null,
      title: "ignored",
    });

    expect(finalized.status).toBe("finalized");
    expect(repeated.status).toBe("unchanged");
    expect(skipped.status).toBe("unchanged");
    await expect(
      s.finalizeNotionImport({
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        conversionHash: conversionHash(
          SOURCE_A,
          "🧺 Harvest Log",
          "Imported body",
        ),
        reservationToken: "short",
        markdown: "Imported body",
      }),
    ).rejects.toMatchObject({ code: "reservation_mismatch" });
    await expect(s.readPage(reserved.page.id)).resolves.toMatchObject({
      markdown: "Imported body",
      meta: {
        title: "🧺 Harvest Log",
        notionId: NOTION_PAGE,
        notionSourceHash: SOURCE_A,
        notionTargetRev: expect.stringMatching(/^[a-f0-9]{64}$/),
      },
    });

    const reloaded = new Store(root);
    await reloaded.init();
    expect(reloaded.findNotionPage(NOTION_PAGE)).toMatchObject({
      id: reserved.page.id,
      sourceHash: SOURCE_A,
    });
  });

  it("reconciles a finalized page after persistent post-rename directory fsync failure", async () => {
    const { s, root } = await tmpStore();
    const reserved = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      parentId: null,
      title: "Durable finalize",
    });
    if (reserved.status !== "reserved") throw new Error("expected reservation");
    const pageDir = s.resolve(reserved.page.id);
    const input = {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      conversionHash: conversionHash(
        SOURCE_A,
        "Durable finalize",
        "finalized despite the durability error",
      ),
      reservationToken: reserved.reservationToken,
      markdown: "finalized despite the durability error",
    };
    const realOpen = fs.open.bind(fs);
    const open = vi.spyOn(fs, "open").mockImplementation(async (...args) => {
      const handle = await realOpen(...args);
      const [file, flags] = args;
      if (flags === "r" && String(file) === pageDir) {
        vi.spyOn(handle, "sync").mockRejectedValue(
          new Error("persistent finalize directory fsync failure"),
        );
      }
      return handle;
    });
    try {
      await expect(s.finalizeNotionImport(input)).rejects.toThrow(
        "persistent finalize directory fsync failure",
      );
    } finally {
      open.mockRestore();
    }

    const reloaded = new Store(root);
    await reloaded.init();
    const reloadedPage = await reloaded.readPage(reserved.page.id);
    expect(reloadedPage).toMatchObject({
      markdown: "finalized despite the durability error",
      meta: {
        notionId: NOTION_PAGE,
        notionSourceHash: SOURCE_A,
      },
    });
    expect(reloadedPage.meta.notionImportHash).toBeUndefined();
    await expect(reloaded.finalizeNotionImport(input)).resolves.toMatchObject({
      status: "unchanged",
      page: { id: reserved.page.id },
    });
  });

  it("performs a complete unchanged second run without rewriting notes", async () => {
    const { s } = await tmpStore();
    const reserved = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      parentId: null,
      beforeId: null,
      title: "Page",
    });
    if (reserved.status !== "reserved") throw new Error("expected reservation");
    const targetHash = conversionHash(SOURCE_A, "Page", "body");
    await s.finalizeNotionImport({
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      conversionHash: targetHash,
      reservationToken: reserved.reservationToken,
      markdown: "body",
    });
    const indexPath = path.join(s.resolve(reserved.page.id), "index.md");
    const before = await fs.readFile(indexPath, "utf8");
    const realRename = fs.rename.bind(fs);
    const noteRenames: string[] = [];
    const rename = vi.spyOn(fs, "rename").mockImplementation(async (...args) => {
      if (String(args[1]) === indexPath) noteRenames.push(String(args[1]));
      return realRename(...args);
    });
    try {
      await expect(
        reserveNotionImport(s, {
          notionId: NOTION_PAGE,
          sourceHash: SOURCE_A,
          conversionHash: targetHash,
          parentId: null,
          beforeId: null,
          title: "Page",
        }),
      ).resolves.toMatchObject({ status: "unchanged" });
      await expect(
        s.finalizeNotionImport({
          notionId: NOTION_PAGE,
          sourceHash: SOURCE_A,
          conversionHash: targetHash,
          reservationToken: reserved.reservationToken,
          markdown: "body",
        }),
      ).resolves.toMatchObject({ status: "unchanged" });
    } finally {
      rename.mockRestore();
    }
    expect(noteRenames).toEqual([]);
    expect(await fs.readFile(indexPath, "utf8")).toBe(before);
  });

  it("rejects a manual reorder without an importer write", async () => {
    const { s } = await tmpStore();
    const next = await s.createPage(null, "Next");
    const reserved = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      parentId: null,
      beforeId: next.id,
      title: "Page",
    });
    if (reserved.status !== "reserved") throw new Error("expected reservation");
    const targetHash = conversionHash(
      SOURCE_A,
      "Page",
      "body",
      undefined,
      undefined,
      null,
      next.id,
    );
    await s.finalizeNotionImport({
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      conversionHash: targetHash,
      reservationToken: reserved.reservationToken,
      markdown: "body",
    });
    await s.movePage(reserved.page.id, null, null, "manual-test");
    const indexPath = path.join(s.resolve(reserved.page.id), "index.md");
    const before = await fs.readFile(indexPath, "utf8");
    const realRename = fs.rename.bind(fs);
    const noteRenames: string[] = [];
    const rename = vi.spyOn(fs, "rename").mockImplementation(async (...args) => {
      if (String(args[1]) === indexPath) noteRenames.push(String(args[1]));
      return realRename(...args);
    });
    try {
      await expect(
        reserveNotionImport(s, {
          notionId: NOTION_PAGE,
          sourceHash: SOURCE_A,
          conversionHash: targetHash,
          parentId: null,
          beforeId: next.id,
          title: "Page",
        }),
      ).rejects.toMatchObject({ code: "source_changed" });
    } finally {
      rename.mockRestore();
    }
    expect(noteRenames).toEqual([]);
    expect(await fs.readFile(indexPath, "utf8")).toBe(before);
  });

  it("updates an imported page in place when its source hash changes", async () => {
    const { s } = await tmpStore();
    const first = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      parentId: null,
      title: "Page",
    });
    if (first.status !== "reserved") throw new Error("expected reservation");
    await s.finalizeNotionImport({
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      conversionHash: conversionHash(SOURCE_A, "Page", "v1"),
      reservationToken: first.reservationToken,
      markdown: "v1",
    });

    const second = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_B,
      parentId: null,
      title: "Page",
    });
    expect(second.status).toBe("reserved");
    if (second.status !== "reserved") throw new Error("expected reservation");
    expect(second.page.id).toBe(first.page.id);
    await s.finalizeNotionImport({
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_B,
      conversionHash: conversionHash(SOURCE_B, "Page", "v2"),
      reservationToken: second.reservationToken,
      markdown: "v2",
    });
    await expect(s.readPage(first.page.id)).resolves.toMatchObject({
      markdown: "v2",
      meta: { notionSourceHash: SOURCE_B },
    });
  });

  it("refuses changed-source import after a manual edit since the last finalize", async () => {
    const { s } = await tmpStore();
    const first = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      parentId: null,
      title: "Page",
    });
    if (first.status !== "reserved") throw new Error("expected reservation");
    await s.finalizeNotionImport({
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      conversionHash: conversionHash(SOURCE_A, "Page", "source v1"),
      reservationToken: first.reservationToken,
      markdown: "source v1",
    });
    await s.writePage(first.page.id, "manual edit after import", undefined, "me");

    await expect(
      reserveNotionImport(s, {
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_B,
        parentId: null,
        title: "Page",
      }),
    ).rejects.toMatchObject({
      name: "NotionImportConflictError",
      code: "source_changed",
    });
    await expect(s.readPage(first.page.id)).resolves.toMatchObject({
      markdown: "manual edit after import",
      meta: { notionSourceHash: SOURCE_A },
    });
    expect(s.findNotionPage(NOTION_PAGE)?.importing).toBeUndefined();
  });

  it("tracks finalized title, icon, and cover when guarding a later source update", async () => {
    const { s } = await tmpStore();
    const coverBytes = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    const cover = `/_attachments-v2/${createHash("sha256").update(coverBytes).digest("hex")}.png`;
    const reserved = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      parentId: null,
      title: "Page",
      icon: "📄",
      cover,
    });
    if (reserved.status !== "reserved") throw new Error("expected reservation");
    await saveNotionAttachment(
      s,
      NOTION_PAGE,
      SOURCE_A,
      reserved.reservationToken,
      {
        data: coverBytes,
        originalName: "cover.png",
        mimeType: "image/png",
      },
    );
    await s.finalizeNotionImport({
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      conversionHash: conversionHash(
        SOURCE_A,
        "Page",
        "source v1",
        "📄",
        cover,
      ),
      reservationToken: reserved.reservationToken,
      title: "Page",
      icon: "📄",
      cover,
      markdown: "source v1",
    });
    await s.updateMeta(reserved.page.id, { title: "Manual title", by: "me" });

    await expect(
      reserveNotionImport(s, {
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_B,
        parentId: null,
        title: "Page from Notion",
      }),
    ).rejects.toMatchObject({ code: "source_changed" });
    expect((await s.readPage(reserved.page.id)).meta.title).toBe("Manual title");
  });

  it("fails safe for an existing notionId without a trusted target baseline", async () => {
    const { s } = await tmpStore();
    const existing = await s.createPage(null, "Previously imported", {
      notionId: NOTION_PAGE,
      markdown: "manual or legacy content",
    });

    await expect(
      reserveNotionImport(s, {
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        parentId: null,
        title: "Previously imported",
      }),
    ).rejects.toMatchObject({
      name: "NotionImportConflictError",
      code: "untracked_existing",
    });
    const preserved = await s.readPage(existing.id);
    expect(preserved.markdown).toBe("manual or legacy content");
    expect(preserved.meta.notionSourceHash).toBeUndefined();
  });

  it("refuses to finalize over a body edit made after reservation", async () => {
    const { s } = await tmpStore();
    const reserved = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      parentId: null,
      title: "Page",
    });
    if (reserved.status !== "reserved") throw new Error("expected reservation");
    await s.writePage(reserved.page.id, "manual edit", undefined, "me");

    await expect(
      s.finalizeNotionImport({
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        conversionHash: conversionHash(SOURCE_A, "Page", "imported"),
        reservationToken: reserved.reservationToken,
        markdown: "imported",
      }),
    ).rejects.toMatchObject({
      name: "NotionImportConflictError",
      code: "source_changed",
    });
    await expect(s.readPage(reserved.page.id)).resolves.toMatchObject({
      markdown: "manual edit",
    });
  });

  it("refuses to finalize over a title edit made after reservation", async () => {
    const { s } = await tmpStore();
    const reserved = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      parentId: null,
      title: "Source title",
    });
    if (reserved.status !== "reserved") throw new Error("expected reservation");
    await s.updateMeta(reserved.page.id, { title: "Manual title", by: "me" });

    await expect(
      s.finalizeNotionImport({
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        conversionHash: conversionHash(
          SOURCE_A,
          "Imported title",
          "imported",
        ),
        reservationToken: reserved.reservationToken,
        title: "Imported title",
        markdown: "imported",
      }),
    ).rejects.toMatchObject({ code: "source_changed" });
    expect((await s.readPage(reserved.page.id)).meta.title).toBe("Manual title");
  });

  it("allows attachment uploads only for the matching notion reservation", async () => {
    const { s } = await tmpStore();
    const reserved = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      parentId: null,
      title: "Page",
    });
    if (reserved.status !== "reserved") throw new Error("expected reservation");
    const input = {
      data: new TextEncoder().encode("attachment"),
      originalName: "note.txt",
      mimeType: "text/plain",
    };

    await expect(
      saveNotionAttachment(s, NOTION_PAGE, SOURCE_A, "wrong-token", input),
    ).rejects.toMatchObject({
      code: "reservation_mismatch",
    });
    const first = await saveNotionAttachment(s,
      NOTION_PAGE,
      SOURCE_A,
      reserved.reservationToken,
      input,
    );
    const repeated = await saveNotionAttachment(s,
      NOTION_PAGE,
      SOURCE_A,
      reserved.reservationToken,
      input,
    );
    expect(first).toMatchObject({ name: "note.txt", type: "text/plain" });
    expect(repeated.url).toBe(first.url);
  });

  it("adopts a reviewed existing page without changing content or hierarchy", async () => {
    const { s } = await tmpStore();
    const parent = await s.createPage(null, "Field Guide");
    const page = await s.createPage(parent.id, "Family", {
      markdown: "Existing reviewed body",
      icon: "👨‍👩‍👧‍👦",
    });
    const beforePath = s.resolve(page.id);
    const before = await s.readPage(page.id);
    const { adopted, targetHash } = await adoptExisting(
      s,
      page.id,
      NOTION_PAGE,
    );

    expect(adopted).toMatchObject({
      status: "adopted",
      page: {
        id: page.id,
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        current: { parentId: parent.id, beforeId: null },
        trackedBaseline: {
          parentId: parent.id,
          beforeId: null,
          order: expect.any(String),
        },
      },
    });
    expect(s.resolve(page.id)).toBe(beforePath);
    expect(await s.readPage(page.id)).toMatchObject({
      markdown: before.markdown,
      meta: { title: "Family", icon: "👨‍👩‍👧‍👦" },
    });
    await expect(
      reserveNotionImport(s, {
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        conversionHash: targetHash,
        parentId: parent.id,
        beforeId: null,
        title: "Family",
      }),
    ).resolves.toMatchObject({ status: "unchanged", page: { id: page.id } });
  });

  it("inspects adoption candidates without returning bodies or reservation capabilities", async () => {
    const { s } = await tmpStore();
    const parent = await s.createPage(null, "Root");
    const unbound = await s.createPage(parent.id, "Private candidate", {
      markdown: "body must not cross the candidate boundary",
    });
    const unboundRead = await s.readPage(unbound.id);
    const unboundPlacement = findPlacement(s.getTree(), unbound.id);
    if (!unboundPlacement) throw new Error("candidate placement is missing");
    const inspected = await s.inspectNotionCandidate(unbound.id);
    expect(inspected).toEqual({
      id: unbound.id,
      rev: unboundRead.rev,
      current: unboundPlacement,
      deleted: false,
      bindingState: "unbound",
      notionId: undefined,
      sourceHash: undefined,
      conversionHash: undefined,
      trackedTargetIntact: undefined,
      trackedAttachmentIntact: undefined,
      legacyBindingUpgradeable: false,
    });
    expect(inspected).not.toHaveProperty("title");
    expect(inspected).not.toHaveProperty("markdown");
    expect(inspected).not.toHaveProperty("order");
    expect(JSON.stringify(inspected)).not.toContain("Token");

    const tracked = await s.createPage(parent.id, "Tracked", {
      markdown: "tracked body",
    });
    await adoptExisting(s, tracked.id, NOTION_PAGE);
    await expect(s.inspectNotionCandidate(tracked.id)).resolves.toMatchObject({
      id: tracked.id,
      bindingState: "tracked",
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      trackedTargetIntact: true,
      trackedAttachmentIntact: true,
    });
    await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_B,
      parentId: parent.id,
      beforeId: null,
      title: "Tracked",
    });
    const pending = await s.inspectNotionCandidate(tracked.id);
    expect(pending).toMatchObject({
      id: tracked.id,
      bindingState: "import_pending",
      notionId: NOTION_PAGE,
    });
    expect(JSON.stringify(pending)).not.toContain("reservationToken");

    const deleted = await s.createPage(null, "Deleted candidate");
    await s.deletePage(deleted.id);
    await expect(s.inspectNotionCandidate(deleted.id)).resolves.toMatchObject({
      id: deleted.id,
      deleted: true,
      bindingState: "unbound",
    });
  });

  it("upgrades only an exact notionId-only legacy binding", async () => {
    const { s, root } = await tmpStore();
    const parent = await s.createPage(null, "Root");
    const legacy = await s.createPage(parent.id, "Spanish", {
      markdown: "legacy body",
    });
    await writeRawPageMeta(s, legacy.id, { notionId: NOTION_PAGE });

    const reloaded = new Store(root);
    await reloaded.init();
    const candidate = await reloaded.inspectNotionCandidate(legacy.id);
    expect(candidate).toMatchObject({
      bindingState: "bound_untracked",
      notionId: NOTION_PAGE,
      legacyBindingUpgradeable: true,
    });
    const before = await reloaded.readPage(legacy.id);
    const placement = findPlacement(reloaded.getTree(), legacy.id);
    if (!placement) throw new Error("legacy page is missing from tree");
    await expect(
      reloaded.adoptNotionImport({
        pageId: legacy.id,
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        conversionHash: conversionHash(
          SOURCE_A,
          before.meta.title,
          before.markdown,
          before.meta.icon,
          before.meta.cover,
          placement.parentId,
          placement.beforeId,
        ),
        expectedRev: before.rev,
        expectedParentId: placement.parentId,
        expectedBeforeId: placement.beforeId,
      }),
    ).resolves.toMatchObject({
      status: "adopted",
      page: { id: legacy.id, notionId: NOTION_PAGE },
    });
    await expect(reloaded.readPage(legacy.id)).resolves.toMatchObject({
      markdown: before.markdown,
      meta: { title: before.meta.title },
    });

    const partial = await reloaded.createPage(parent.id, "Partial", {
      markdown: "partial body",
    });
    await writeRawPageMeta(reloaded, partial.id, {
      notionId: NOTION_PAGE_B,
      notionSourceHash: SOURCE_A,
    });
    const partialReloaded = new Store(root);
    await partialReloaded.init();
    await expect(
      partialReloaded.inspectNotionCandidate(partial.id),
    ).resolves.toMatchObject({
      bindingState: "bound_untracked",
      notionId: NOTION_PAGE_B,
      legacyBindingUpgradeable: false,
    });
    const partialRead = await partialReloaded.readPage(partial.id);
    const partialPlacement = findPlacement(partialReloaded.getTree(), partial.id);
    if (!partialPlacement) throw new Error("partial page is missing from tree");
    await expect(
      partialReloaded.adoptNotionImport({
        pageId: partial.id,
        notionId: NOTION_PAGE_B,
        sourceHash: SOURCE_A,
        conversionHash: conversionHash(
          SOURCE_A,
          partialRead.meta.title,
          partialRead.markdown,
          partialRead.meta.icon,
          partialRead.meta.cover,
          partialPlacement.parentId,
          partialPlacement.beforeId,
        ),
        expectedRev: partialRead.rev,
        expectedParentId: partialPlacement.parentId,
        expectedBeforeId: partialPlacement.beforeId,
      }),
    ).rejects.toMatchObject({ code: "already_imported" });
  });

  it("reconciles adoption after persistent post-rename directory fsync failure", async () => {
    const { s, root } = await tmpStore();
    const page = await s.createPage(null, "Durable adoption", {
      markdown: "reviewed body",
    });
    const read = await s.readPage(page.id);
    const placement = findPlacement(s.getTree(), page.id);
    if (!placement) throw new Error("page is missing from tree");
    const input = {
      pageId: page.id,
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      conversionHash: conversionHash(
        SOURCE_A,
        "Durable adoption",
        "reviewed body",
        undefined,
        undefined,
        placement.parentId,
        placement.beforeId,
      ),
      expectedRev: read.rev,
      expectedParentId: placement.parentId,
      expectedBeforeId: placement.beforeId,
    };
    const pageDir = s.resolve(page.id);
    const realOpen = fs.open.bind(fs);
    const open = vi.spyOn(fs, "open").mockImplementation(async (...args) => {
      const handle = await realOpen(...args);
      const [file, flags] = args;
      if (flags === "r" && String(file) === pageDir) {
        vi.spyOn(handle, "sync").mockRejectedValue(
          new Error("persistent adoption directory fsync failure"),
        );
      }
      return handle;
    });
    try {
      await expect(s.adoptNotionImport(input)).rejects.toThrow(
        "persistent adoption directory fsync failure",
      );
    } finally {
      open.mockRestore();
    }

    const reloaded = new Store(root);
    await reloaded.init();
    expect(reloaded.findNotionPage(NOTION_PAGE)).toMatchObject({
      id: page.id,
      sourceHash: SOURCE_A,
    });
    await expect(reloaded.adoptNotionImport(input)).resolves.toMatchObject({
      status: "adopted",
      page: { id: page.id },
    });
    expect((await reloaded.readPage(page.id)).markdown).toBe("reviewed body");
  });

  it("rejects stale or duplicate adoption without changing either page", async () => {
    const { s } = await tmpStore();
    const first = await s.createPage(null, "First", { markdown: "one" });
    const second = await s.createPage(null, "Second", { markdown: "two" });
    const stale = await s.readPage(first.id);
    const firstPlacement = findPlacement(s.getTree(), first.id);
    if (!firstPlacement) throw new Error("first page is missing from tree");
    await s.writePage(first.id, "edited", stale.rev, "me");

    await expect(
      s.adoptNotionImport({
        pageId: first.id,
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        conversionHash: conversionHash(SOURCE_A, "First", "one"),
        expectedRev: stale.rev,
        expectedParentId: firstPlacement.parentId,
        expectedBeforeId: firstPlacement.beforeId,
      }),
    ).rejects.toBeInstanceOf(RevConflictError);
    expect(s.findNotionPage(NOTION_PAGE)).toBeNull();

    await adoptExisting(s, first.id, NOTION_PAGE);
    const secondRead = await s.readPage(second.id);
    const secondPlacement = findPlacement(s.getTree(), second.id);
    if (!secondPlacement) throw new Error("second page is missing from tree");
    await expect(
      s.adoptNotionImport({
        pageId: second.id,
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        conversionHash: conversionHash(SOURCE_A, "Second", "two"),
        expectedRev: secondRead.rev,
        expectedParentId: secondPlacement.parentId,
        expectedBeforeId: secondPlacement.beforeId,
      }),
    ).rejects.toMatchObject({ code: "reservation_mismatch" });
    expect((await s.readPage(second.id)).meta.notionId).toBeUndefined();
  });

  it("rejects adoption when an unchanged page gains a different next sibling", async () => {
    const { s } = await tmpStore();
    const first = await s.createPage(null, "First", { markdown: "one" });
    const second = await s.createPage(null, "Second", { markdown: "two" });
    const read = await s.readPage(first.id);
    const placement = findPlacement(s.getTree(), first.id);
    if (!placement) throw new Error("first page is missing from tree");
    const inserted = await s.createPage(null, "Inserted");
    await s.movePage(inserted.id, null, second.id);

    await expect(
      s.adoptNotionImport({
        pageId: first.id,
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        conversionHash: conversionHash(SOURCE_A, "First", "one"),
        expectedRev: read.rev,
        expectedParentId: placement.parentId,
        expectedBeforeId: placement.beforeId,
      }),
    ).rejects.toMatchObject({ code: "source_changed" });
    expect(s.findNotionPage(NOTION_PAGE)).toBeNull();
  });

  it("rejects a mismatched target hash before moving or overwriting the page", async () => {
    const { s } = await tmpStore();
    const p1 = await s.createPage(null, "P1");
    const p2 = await s.createPage(null, "P2");
    const page = await s.createPage(p1.id, "Child", { markdown: "old" });
    await adoptExisting(s, page.id, NOTION_PAGE);
    const reserved = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_B,
      parentId: p2.id,
      beforeId: null,
      title: "Child",
    });
    if (reserved.status !== "reserved") throw new Error("expected reservation");
    const completeHash = conversionHash(SOURCE_B, "Child", "complete body");

    await expect(
      s.finalizeNotionImport({
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_B,
        conversionHash: completeHash,
        reservationToken: reserved.reservationToken,
        markdown: "truncated",
      }),
    ).rejects.toMatchObject({ code: "conversion_mismatch" });
    expect(s.getTree().find((node) => node.id === p1.id)?.children).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: page.id })]),
    );
    expect((await s.readPage(page.id)).markdown).toBe("old");
    expect(s.findNotionPage(NOTION_PAGE)?.importing).toMatchObject({
      sourceHash: SOURCE_B,
    });
  });

  it("rejects a file or URL page icon before moving or overwriting the page", async () => {
    const { s } = await tmpStore();
    const p1 = await s.createPage(null, "P1");
    const p2 = await s.createPage(null, "P2");
    const page = await s.createPage(p1.id, "Child", { markdown: "old" });
    await adoptExisting(s, page.id, NOTION_PAGE);
    const reserved = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_B,
      parentId: p2.id,
      beforeId: null,
      title: "Child",
    });
    if (reserved.status !== "reserved") throw new Error("expected reservation");
    const icon = "https://notion.test/custom-icon.png";

    await expect(
      s.finalizeNotionImport({
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_B,
        conversionHash: conversionHash(SOURCE_B, "Child", "new", icon),
        reservationToken: reserved.reservationToken,
        icon,
        markdown: "new",
      }),
    ).rejects.toMatchObject({ code: "incompatible_icon" });
    expect((await s.readPage(page.id)).markdown).toBe("old");
    expect(s.getTree().find((node) => node.id === p1.id)?.children[0]?.id).toBe(
      page.id,
    );
  });

  it("stops when a sibling is inserted after reserve without touching the page rev", async () => {
    const { s } = await tmpStore();
    const page = await s.createPage(null, "A", { markdown: "a" });
    const next = await s.createPage(null, "B", { markdown: "b" });
    await adoptExisting(s, page.id, NOTION_PAGE);
    const reserved = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_B,
      parentId: null,
      beforeId: next.id,
      title: "A",
    });
    if (reserved.status !== "reserved") throw new Error("expected reservation");
    const inserted = await s.createPage(null, "Inserted");
    await s.movePage(inserted.id, null, next.id);

    await expect(
      s.finalizeNotionImport({
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_B,
        conversionHash: conversionHash(SOURCE_B, "A", "a"),
        reservationToken: reserved.reservationToken,
        markdown: "a",
      }),
    ).rejects.toMatchObject({ code: "source_changed" });
    expect(s.getTree().map((node) => node.title)).toEqual([
      "A",
      "Inserted",
      "B",
    ]);
  });

  it("does not certify an idempotent finalize after a manual target edit", async () => {
    const { s } = await tmpStore();
    const reserved = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      parentId: null,
      title: "Page",
    });
    if (reserved.status !== "reserved") throw new Error("expected reservation");
    const targetHash = conversionHash(SOURCE_A, "Page", "imported");
    await s.finalizeNotionImport({
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      conversionHash: targetHash,
      reservationToken: reserved.reservationToken,
      markdown: "imported",
    });
    await s.writePage(reserved.page.id, "manual edit", undefined, "me");

    await expect(
      s.finalizeNotionImport({
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        conversionHash: targetHash,
        reservationToken: reserved.reservationToken,
        markdown: "imported",
      }),
    ).rejects.toMatchObject({ code: "source_changed" });
    expect((await s.readPage(reserved.page.id)).markdown).toBe("manual edit");
  });

  it("fails closed when the reserved target parent is deleted before finalize", async () => {
    const { s } = await tmpStore();
    const p1 = await s.createPage(null, "P1");
    const p2 = await s.createPage(null, "P2");
    const page = await s.createPage(p1.id, "Child", { markdown: "old" });
    await adoptExisting(s, page.id, NOTION_PAGE);
    const reserved = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_B,
      parentId: p2.id,
      title: "Child",
    });
    if (reserved.status !== "reserved") throw new Error("expected reservation");
    await s.deletePage(p2.id);

    await expect(
      s.finalizeNotionImport({
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_B,
        conversionHash: conversionHash(SOURCE_B, "Child", "new"),
        reservationToken: reserved.reservationToken,
        markdown: "new",
      }),
    ).rejects.toMatchObject({ code: "page_deleted" });
    expect((await s.readPage(page.id)).markdown).toBe("old");
    expect(s.getTree().find((node) => node.id === p1.id)?.children[0]?.id).toBe(
      page.id,
    );
  });

  it("enforces parent-first and next-sibling-first finalization for exact order", async () => {
    const { s } = await tmpStore();
    const a = await s.createPage(null, "A", { markdown: "a" });
    const b = await s.createPage(null, "B", { markdown: "b" });
    const c = await s.createPage(null, "C", { markdown: "c" });
    await adoptExisting(s, a.id, NOTION_PAGE);
    await adoptExisting(s, b.id, NOTION_PAGE_B);
    await adoptExisting(s, c.id, NOTION_PAGE_C);

    const reservations = new Map<string, string>();
    const desiredBefore = new Map<string, string | null>();
    for (const input of [
      { notionId: NOTION_PAGE, title: "A", beforeId: null },
      { notionId: NOTION_PAGE_B, title: "B", beforeId: a.id },
      { notionId: NOTION_PAGE_C, title: "C", beforeId: b.id },
    ]) {
      const result = await reserveNotionImport(s, {
        ...input,
        sourceHash: SOURCE_B,
        parentId: null,
      });
      if (result.status !== "reserved") throw new Error("expected reservation");
      reservations.set(input.notionId, result.reservationToken);
      desiredBefore.set(input.notionId, input.beforeId);
    }

    await expect(
      s.finalizeNotionImport({
        notionId: NOTION_PAGE_C,
        sourceHash: SOURCE_B,
        conversionHash: conversionHash(SOURCE_B, "C", "c"),
        reservationToken: reservations.get(NOTION_PAGE_C)!,
        markdown: "c",
      }),
    ).rejects.toMatchObject({ code: "sibling_import_pending" });

    for (const input of [
      { notionId: NOTION_PAGE, title: "A", markdown: "a" },
      { notionId: NOTION_PAGE_B, title: "B", markdown: "b" },
      { notionId: NOTION_PAGE_C, title: "C", markdown: "c" },
    ]) {
      await s.finalizeNotionImport({
        ...input,
        sourceHash: SOURCE_B,
        conversionHash: conversionHash(
          SOURCE_B,
          input.title,
          input.markdown,
          undefined,
          undefined,
          null,
          desiredBefore.get(input.notionId) ?? null,
        ),
        reservationToken: reservations.get(input.notionId)!,
      });
    }
    expect(s.getTree().map((node) => node.title)).toEqual(["C", "B", "A"]);

    const parentReservation = await reserveNotionImport(s, {
      notionId: "3".repeat(32),
      sourceHash: SOURCE_A,
      parentId: null,
      title: "Parent",
    });
    if (parentReservation.status !== "reserved")
      throw new Error("expected parent reservation");
    const childReservation = await reserveNotionImport(s, {
      notionId: "4".repeat(32),
      sourceHash: SOURCE_A,
      parentId: parentReservation.page.id,
      title: "Child",
    });
    if (childReservation.status !== "reserved")
      throw new Error("expected child reservation");
    await expect(
      s.finalizeNotionImport({
        notionId: "4".repeat(32),
        sourceHash: SOURCE_A,
        conversionHash: conversionHash(
          SOURCE_A,
          "Child",
          "child",
          undefined,
          undefined,
          parentReservation.page.id,
          null,
        ),
        reservationToken: childReservation.reservationToken,
        markdown: "child",
      }),
    ).rejects.toMatchObject({ code: "parent_import_pending" });
    await s.finalizeNotionImport({
      notionId: "3".repeat(32),
      sourceHash: SOURCE_A,
      conversionHash: conversionHash(SOURCE_A, "Parent", "parent"),
      reservationToken: parentReservation.reservationToken,
      markdown: "parent",
    });
    await s.finalizeNotionImport({
      notionId: "4".repeat(32),
      sourceHash: SOURCE_A,
      conversionHash: conversionHash(
        SOURCE_A,
        "Child",
        "child",
        undefined,
        undefined,
        parentReservation.page.id,
        null,
      ),
      reservationToken: childReservation.reservationToken,
      markdown: "child",
    });
    expect(
      s.getTree().find((node) => node.id === parentReservation.page.id)
        ?.children[0]?.id,
    ).toBe(childReservation.page.id);
  });

  it("does not let abort roll back a manual hierarchy move", async () => {
    const { s } = await tmpStore();
    const p1 = await s.createPage(null, "P1");
    const p2 = await s.createPage(null, "P2");
    const p3 = await s.createPage(null, "P3");
    const page = await s.createPage(p1.id, "Child", { markdown: "body" });
    await adoptExisting(s, page.id, NOTION_PAGE);
    const reserved = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_B,
      parentId: p2.id,
      title: "Child",
    });
    if (reserved.status !== "reserved") throw new Error("expected reservation");
    await s.movePage(page.id, p3.id);

    await expect(
      s.abortNotionImport({
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_B,
        reservationToken: reserved.reservationToken,
      }),
    ).rejects.toMatchObject({ code: "source_changed" });
    expect(s.getTree().find((node) => node.id === p3.id)?.children[0]?.id).toBe(
      page.id,
    );
  });

  it("preserves a pristine placeholder and detaches its Notion binding", async () => {
    const { s } = await tmpStore();
    const reserved = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      parentId: null,
      title: "Placeholder",
    });
    if (reserved.status !== "reserved") throw new Error("expected reservation");
    await saveNotionAttachment(s,
      NOTION_PAGE,
      SOURCE_A,
      reserved.reservationToken,
      {
        data: new TextEncoder().encode("staged"),
        originalName: "staged.txt",
        mimeType: "text/plain",
      },
    );

    await expect(
      s.abortNotionImport({
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        reservationToken: reserved.reservationToken,
      }),
    ).resolves.toMatchObject({
      status: "detached",
      pageId: reserved.page.id,
      cleanup: {
        stagingRemoved: true,
        notionBindingRemoved: true,
        placeholderPreserved: true,
      },
    });
    expect(s.findNotionPage(NOTION_PAGE)).toMatchObject({
      id: reserved.page.id,
      pendingAbort: {
        sourceHash: SOURCE_A,
        status: "detached",
        cleanup: { stagingRemoved: true, notionBindingRemoved: true },
      },
    });
    expect(s.getTree().map((node) => node.id)).toContain(reserved.page.id);
    const preservedPage = await s.readPage(reserved.page.id);
    expect(preservedPage.meta.id).toBe(reserved.page.id);
    expect(preservedPage.meta.notionId).toBeUndefined();
    expect(
      (await fs.readdir(s.resolve(reserved.page.id))).some((name) =>
        name.startsWith(".brain-abort-recovery-"),
      ),
    ).toBe(true);
  });

  it("replays a detached abort across restart and reuses it only after durable acknowledgement", async () => {
    const { s, root } = await tmpStore();
    const reserved = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      parentId: null,
      title: "Placeholder",
    });
    if (reserved.status !== "reserved") throw new Error("expected reservation");
    const first = await s.abortNotionImport({
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      reservationToken: reserved.reservationToken,
    });
    const reloaded = new Store(root);
    await reloaded.init();
    const owned = await reloaded.inspectNotionPage(
      NOTION_PAGE,
      reserved.reservationToken,
    );
    expect(owned).toMatchObject({
      id: reserved.page.id,
      pendingAbort: { status: "detached", sourceHash: SOURCE_A },
      integrity: { reservationOwned: true, abortBaselineIntact: true },
    });
    expect(JSON.stringify(owned)).not.toContain(reserved.reservationToken);
    expect(JSON.stringify(owned)).not.toContain(
      createHash("sha256").update(reserved.reservationToken).digest("hex"),
    );
    await expect(
      reloaded.abortNotionImport({
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_B,
        reservationToken: reserved.reservationToken,
      }),
    ).rejects.toMatchObject({ code: "reservation_mismatch" });
    await expect(
      reloaded.abortNotionImport({
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        reservationToken: "wrong_receipt_token_0001",
      }),
    ).rejects.toMatchObject({ code: "reservation_mismatch" });
    await expect(
      reloaded.abortNotionImport({
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        reservationToken: reserved.reservationToken,
      }),
    ).resolves.toEqual(first);

    const beforeMissingAck = await fs.readFile(
      path.join(reloaded.resolve(reserved.page.id), "index.md"),
      "utf8",
    );
    await expect(
      reserveNotionImport(reloaded, {
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        parentId: null,
        title: "Imported",
      }),
    ).rejects.toMatchObject({ code: "abort_ack_required" });
    expect(
      await fs.readFile(
        path.join(reloaded.resolve(reserved.page.id), "index.md"),
        "utf8",
      ),
    ).toBe(beforeMissingAck);

    const resumed = await reserveNotionImport(reloaded, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      parentId: null,
      title: "Imported",
      acknowledgedAbort: {
        sourceHash: SOURCE_A,
        reservationToken: reserved.reservationToken,
      },
    });
    expect(resumed).toMatchObject({
      status: "reserved",
      page: { id: reserved.page.id },
    });
    if (resumed.status !== "reserved") throw new Error("expected resumed reservation");
    await expect(
      reloaded.finalizeNotionImport({
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        conversionHash: conversionHash(SOURCE_A, "Imported", "body"),
        reservationToken: resumed.reservationToken,
        title: "Imported",
        icon: "",
        cover: "",
        markdown: "body",
      }),
    ).resolves.toMatchObject({ status: "finalized" });
    expect(await reloaded.readPage(reserved.page.id)).toMatchObject({
      meta: { title: "Imported" },
      markdown: "body",
    });
  });

  it.each(["title", "body", "hierarchy"] as const)(
    "rejects acknowledged detached reuse after a manual %s change without another write",
    async (change) => {
      const { s } = await tmpStore();
      const reserved = await reserveNotionImport(s, {
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        parentId: null,
        title: "Placeholder",
      });
      if (reserved.status !== "reserved") throw new Error("expected reservation");
      await s.abortNotionImport({
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        reservationToken: reserved.reservationToken,
      });
      if (change === "title") {
        await s.updateMeta(reserved.page.id, { title: "Manual title", by: "me" });
      } else if (change === "body") {
        await s.writePage(reserved.page.id, "manual body", undefined, "me");
      } else {
        const parent = await s.createPage(null, "Manual parent");
        await s.movePage(reserved.page.id, parent.id, null, "manual");
      }
      const indexPath = path.join(s.resolve(reserved.page.id), "index.md");
      const before = await fs.readFile(indexPath, "utf8");
      const treeBefore = JSON.stringify(s.getTree());
      await expect(
        reserveNotionImport(s, {
          notionId: NOTION_PAGE,
          sourceHash: SOURCE_A,
          parentId: null,
          title: "Imported",
          acknowledgedAbort: {
            sourceHash: SOURCE_A,
            reservationToken: reserved.reservationToken,
          },
        }),
      ).rejects.toMatchObject({ code: "source_changed" });
      expect(await fs.readFile(indexPath, "utf8")).toBe(before);
      expect(JSON.stringify(s.getTree())).toBe(treeBefore);
    },
  );

  it.each(["title", "icon", "cover", "body", "hierarchy"] as const)(
    "preserves a pre-abort manual %s change but refuses to bless it on acknowledgement",
    async (change) => {
      const { s, root } = await tmpStore();
      const reserved = await reserveNotionImport(s, {
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        parentId: null,
        title: "Placeholder",
        icon: "📄",
      });
      if (reserved.status !== "reserved") throw new Error("expected reservation");
      if (change === "title") {
        await s.updateMeta(reserved.page.id, { title: "Manual title", by: "me" });
      } else if (change === "icon") {
        await s.updateMeta(reserved.page.id, { icon: "🧑", by: "me" });
      } else if (change === "cover") {
        await s.updateMeta(reserved.page.id, {
          cover: `/_attachments-v2/${"c".repeat(64)}.jpg`,
          by: "me",
        });
      } else if (change === "body") {
        const current = await s.readPage(reserved.page.id);
        await s.writePage(reserved.page.id, "manual body", current.rev, "me");
      } else {
        const parent = await s.createPage(null, "Manual parent");
        await s.movePage(reserved.page.id, parent.id, null, "manual");
      }

      await expect(
        s.abortNotionImport({
          notionId: NOTION_PAGE,
          sourceHash: SOURCE_A,
          reservationToken: reserved.reservationToken,
        }),
      ).resolves.toMatchObject({ status: "detached" });
      const reloaded = new Store(root);
      await reloaded.init();
      const indexPath = path.join(
        reloaded.resolve(reserved.page.id),
        "index.md",
      );
      const afterAbort = await fs.readFile(indexPath, "utf8");
      const treeAfterAbort = JSON.stringify(reloaded.getTree());
      await expect(
        reserveNotionImport(reloaded, {
          notionId: NOTION_PAGE,
          sourceHash: SOURCE_A,
          parentId: null,
          title: "Imported",
          acknowledgedAbort: {
            sourceHash: SOURCE_A,
            reservationToken: reserved.reservationToken,
          },
        }),
      ).rejects.toMatchObject({ code: "source_changed" });
      expect(await fs.readFile(indexPath, "utf8")).toBe(afterAbort);
      expect(JSON.stringify(reloaded.getTree())).toBe(treeAfterAbort);
    },
  );

  it("replays an adopted abort and durably advances staging cleanup false to true", async () => {
    const { s, root } = await tmpStore();
    const existing = await s.createPage(null, "Existing", { markdown: "body" });
    await adoptExisting(s, existing.id, NOTION_PAGE);
    const reserved = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_B,
      parentId: null,
      title: "Existing",
    });
    if (reserved.status !== "reserved") throw new Error("expected reservation");
    await saveNotionAttachment(
      s,
      NOTION_PAGE,
      SOURCE_B,
      reserved.reservationToken,
      {
        data: new TextEncoder().encode("staged receipt bytes"),
        originalName: "receipt.txt",
        mimeType: "text/plain",
      },
    );
    const realRm = fs.rm.bind(fs);
    let blocked = true;
    const rm = vi.spyOn(fs, "rm").mockImplementation(async (...args) => {
      if (
        blocked &&
        path.basename(String(args[0])) === reserved.reservationToken
      ) {
        throw new Error("synthetic abort cleanup failure");
      }
      return realRm(...args);
    });
    try {
      await expect(
        s.abortNotionImport({
          notionId: NOTION_PAGE,
          sourceHash: SOURCE_B,
          reservationToken: reserved.reservationToken,
        }),
      ).resolves.toMatchObject({
        status: "aborted",
        cleanup: { stagingRemoved: false, notionBindingRemoved: false },
      });
      blocked = false;
      await expect(
        s.abortNotionImport({
          notionId: NOTION_PAGE,
          sourceHash: SOURCE_B,
          reservationToken: reserved.reservationToken,
        }),
      ).resolves.toMatchObject({
        status: "aborted",
        cleanup: { stagingRemoved: true, notionBindingRemoved: false },
      });
    } finally {
      rm.mockRestore();
    }
    const reloaded = new Store(root);
    await reloaded.init();
    expect(reloaded.findNotionPage(NOTION_PAGE)).toMatchObject({
      id: existing.id,
      pendingAbort: {
        status: "aborted",
        cleanup: { stagingRemoved: true, notionBindingRemoved: false },
      },
    });
  });

  it("blocks adoption and purge while an abort receipt is unacknowledged", async () => {
    const { s } = await tmpStore();
    const reserved = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      parentId: null,
      title: "Receipt",
    });
    if (reserved.status !== "reserved") throw new Error("expected reservation");
    await s.abortNotionImport({
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      reservationToken: reserved.reservationToken,
    });
    const page = await s.readPage(reserved.page.id);
    const placement = findPlacement(s.getTree(), reserved.page.id);
    if (!placement) throw new Error("receipt page is missing");
    await expect(
      s.adoptNotionImport({
        pageId: reserved.page.id,
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        conversionHash: conversionHash(
          SOURCE_A,
          page.meta.title,
          page.markdown,
          page.meta.icon,
          page.meta.cover,
          placement.parentId,
          placement.beforeId,
        ),
        expectedRev: page.rev,
        expectedParentId: placement.parentId,
        expectedBeforeId: placement.beforeId,
      }),
    ).rejects.toMatchObject({ code: "abort_ack_required" });
    const directory = s.resolve(reserved.page.id);
    await s.deletePage(reserved.page.id);
    await expect(s.purgePage(reserved.page.id)).rejects.toMatchObject({
      code: "abort_ack_required",
    });
    await expect(fs.stat(directory)).resolves.toBeDefined();
  });

  it("blocks a receipt notion id from adoption or direct creation on another page", async () => {
    const { s, root } = await tmpStore();
    const reserved = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      parentId: null,
      title: "Receipt",
    });
    if (reserved.status !== "reserved") throw new Error("expected reservation");
    await s.abortNotionImport({
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      reservationToken: reserved.reservationToken,
    });
    const other = await s.createPage(null, "Other", { markdown: "keep" });
    const receiptRaw = await fs.readFile(
      path.join(s.resolve(reserved.page.id), "index.md"),
      "utf8",
    );
    const otherRaw = await fs.readFile(
      path.join(s.resolve(other.id), "index.md"),
      "utf8",
    );

    await expect(
      adoptExisting(s, other.id, NOTION_PAGE),
    ).rejects.toMatchObject({ code: "abort_ack_required" });
    await expect(
      s.createPage(null, "Conflicting", { notionId: NOTION_PAGE }),
    ).rejects.toMatchObject({ code: "abort_ack_required" });
    expect(
      await fs.readFile(
        path.join(s.resolve(reserved.page.id), "index.md"),
        "utf8",
      ),
    ).toBe(receiptRaw);
    expect(
      await fs.readFile(path.join(s.resolve(other.id), "index.md"), "utf8"),
    ).toBe(otherRaw);

    const reloaded = new Store(root);
    await expect(reloaded.init()).resolves.toBeUndefined();
    expect(reloaded.findNotionPage(NOTION_PAGE)).toMatchObject({
      id: reserved.page.id,
      pendingAbort: { status: "detached" },
    });
  });

  it("preflights a mixed receipt subtree before removing any active staging", async () => {
    const { s, root } = await tmpStore();
    const parent = await s.createPage(null, "Trash root");
    const receipt = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      parentId: parent.id,
      title: "Receipt child",
    });
    const active = await reserveNotionImport(s, {
      notionId: NOTION_PAGE_B,
      sourceHash: SOURCE_A,
      parentId: parent.id,
      title: "Active child",
    });
    if (receipt.status !== "reserved" || active.status !== "reserved") {
      throw new Error("expected reservations");
    }
    await s.abortNotionImport({
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      reservationToken: receipt.reservationToken,
    });
    await s.deletePage(parent.id);
    const activeStage = path.join(
      notionStagingRoot(root),
      active.reservationToken,
    );
    await fs.mkdir(activeStage, { mode: 0o700 });
    const sentinel = path.join(activeStage, "sentinel.bin");
    await fs.writeFile(sentinel, "keep");
    const parentDirectory = s.resolve(parent.id);

    await expect(s.purgePage(parent.id)).rejects.toMatchObject({
      code: "abort_ack_required",
    });
    await expect(fs.readFile(sentinel, "utf8")).resolves.toBe("keep");
    await expect(fs.stat(parentDirectory)).resolves.toBeDefined();
  });

  it("preflights every trash root before purging an earlier active subtree", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-07-12T00:00:00.000Z"));
      const { s, root } = await tmpStore();
      const activeRoot = await s.createPage(null, "Active root");
      const receiptRoot = await s.createPage(null, "Receipt root");
      const active = await reserveNotionImport(s, {
        notionId: NOTION_PAGE_B,
        sourceHash: SOURCE_A,
        parentId: activeRoot.id,
        title: "Active child",
      });
      const receipt = await reserveNotionImport(s, {
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        parentId: receiptRoot.id,
        title: "Receipt child",
      });
      if (active.status !== "reserved" || receipt.status !== "reserved") {
        throw new Error("expected reservations");
      }
      await s.abortNotionImport({
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        reservationToken: receipt.reservationToken,
      });
      await s.deletePage(receiptRoot.id);
      vi.setSystemTime(new Date("2026-07-12T00:00:01.000Z"));
      await s.deletePage(activeRoot.id);
      const activeStage = path.join(
        notionStagingRoot(root),
        active.reservationToken,
      );
      await fs.mkdir(activeStage, { recursive: true, mode: 0o700 });
      const sentinel = path.join(activeStage, "sentinel.bin");
      await fs.writeFile(sentinel, "keep");
      const activeDirectory = s.resolve(activeRoot.id);
      const receiptDirectory = s.resolve(receiptRoot.id);

      expect(s.trashList().map((item) => item.id).slice(0, 2)).toEqual([
        activeRoot.id,
        receiptRoot.id,
      ]);
      await expect(s.emptyTrash()).rejects.toMatchObject({
        code: "abort_ack_required",
      });
      await expect(fs.readFile(sentinel, "utf8")).resolves.toBe("keep");
      await expect(fs.stat(activeDirectory)).resolves.toBeDefined();
      await expect(fs.stat(receiptDirectory)).resolves.toBeDefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it("clears only the importer-owned cover when detaching a fresh placeholder", async () => {
    const { s } = await tmpStore();
    const importedCover = `/_attachments-v2/${"a".repeat(64)}.png`;
    const manualCover = `/_attachments-v2/${"b".repeat(64)}.jpg`;
    const untouched = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      parentId: null,
      title: "Untouched",
      cover: importedCover,
    });
    const edited = await reserveNotionImport(s, {
      notionId: NOTION_PAGE_B,
      sourceHash: SOURCE_A,
      parentId: null,
      title: "Edited",
      cover: importedCover,
    });
    if (untouched.status !== "reserved" || edited.status !== "reserved") {
      throw new Error("expected reservations");
    }
    await s.updateMeta(edited.page.id, { cover: manualCover, by: "me" });

    const untouchedAbort = await s.abortNotionImport({
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      reservationToken: untouched.reservationToken,
    });
    const editedAbort = await s.abortNotionImport({
      notionId: NOTION_PAGE_B,
      sourceHash: SOURCE_A,
      reservationToken: edited.reservationToken,
    });

    expect(untouchedAbort).toMatchObject({
      status: "detached",
      cleanup: { placeholderPreserved: true },
    });
    expect(editedAbort).toMatchObject({
      status: "detached",
      cleanup: { placeholderPreserved: true },
    });
    expect((await s.readPage(untouched.page.id)).meta.cover).toBeUndefined();
    expect((await s.readPage(edited.page.id)).meta.cover).toBe(manualCover);
  });

  it("preserves edited and child-bearing placeholders without masking cleanup", async () => {
    const { s } = await tmpStore();
    const edited = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      parentId: null,
      title: "Edited",
    });
    const parent = await reserveNotionImport(s, {
      notionId: NOTION_PAGE_B,
      sourceHash: SOURCE_A,
      parentId: null,
      title: "Parent",
    });
    if (edited.status !== "reserved" || parent.status !== "reserved") {
      throw new Error("expected reservations");
    }
    const editedPage = await s.readPage(edited.page.id);
    await s.writePage(edited.page.id, "manual note", editedPage.rev, "me");
    const child = await s.createPage(parent.page.id, "Manual child", {
      markdown: "keep me",
    });

    await expect(
      s.abortNotionImport({
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        reservationToken: edited.reservationToken,
      }),
    ).resolves.toMatchObject({
      status: "detached",
      cleanup: { placeholderPreserved: true },
    });
    await expect(
      s.abortNotionImport({
        notionId: NOTION_PAGE_B,
        sourceHash: SOURCE_A,
        reservationToken: parent.reservationToken,
      }),
    ).resolves.toMatchObject({
      status: "detached",
      cleanup: { placeholderPreserved: true },
    });
    expect((await s.readPage(edited.page.id)).markdown).toBe("manual note");
    expect((await s.readPage(child.id)).markdown).toBe("keep me");
  });

  it.each([1, 2])(
    "blocks parent detach until a depth-%i Notion descendant is aborted leaf-first",
    async (depth) => {
      const { s, root } = await tmpStore();
      const parent = await reserveNotionImport(s, {
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        parentId: null,
        title: "Reserved parent",
      });
      if (parent.status !== "reserved") throw new Error("expected parent reservation");
      const child = await reserveNotionImport(s, {
        notionId: NOTION_PAGE_B,
        sourceHash: SOURCE_A,
        parentId: parent.page.id,
        title: "Reserved child",
      });
      if (child.status !== "reserved") throw new Error("expected child reservation");
      const grandchild =
        depth === 2
          ? await reserveNotionImport(s, {
              notionId: NOTION_PAGE_C,
              sourceHash: SOURCE_A,
              parentId: child.page.id,
              title: "Reserved grandchild",
            })
          : undefined;
      if (grandchild && grandchild.status !== "reserved") {
        throw new Error("expected grandchild reservation");
      }
      const parentIndex = path.join(s.resolve(parent.page.id), "index.md");
      const parentBefore = await fs.readFile(parentIndex, "utf8");

      await expect(
        s.abortNotionImport({
          notionId: NOTION_PAGE,
          sourceHash: SOURCE_A,
          reservationToken: parent.reservationToken,
        }),
      ).rejects.toMatchObject({ code: "has_import_children" });
      expect(await fs.readFile(parentIndex, "utf8")).toBe(parentBefore);
      expect(s.findNotionPage(NOTION_PAGE)).toMatchObject({
        id: parent.page.id,
        importing: { sourceHash: SOURCE_A },
      });
      expect((await s.readPage(parent.page.id)).meta.notionImportToken).toBe(
        parent.reservationToken,
      );

      if (grandchild?.status === "reserved") {
        await s.abortNotionImport({
          notionId: NOTION_PAGE_C,
          sourceHash: SOURCE_A,
          reservationToken: grandchild.reservationToken,
        });
      }
      await s.abortNotionImport({
        notionId: NOTION_PAGE_B,
        sourceHash: SOURCE_A,
        reservationToken: child.reservationToken,
      });
      await s.abortNotionImport({
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        reservationToken: parent.reservationToken,
      });
      expect(s.findNotionPage(NOTION_PAGE)).toMatchObject({
        id: parent.page.id,
        pendingAbort: { sourceHash: SOURCE_A, status: "detached" },
      });

      await expect(
        reserveNotionImport(s, {
          notionId: NOTION_PAGE,
          sourceHash: SOURCE_A,
          parentId: null,
          title: "Reserved parent retry",
        }),
      ).rejects.toMatchObject({ code: "abort_ack_required" });
      const retried = await reserveNotionImport(s, {
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        parentId: null,
        title: "Reserved parent retry",
        acknowledgedAbort: {
          sourceHash: SOURCE_A,
          reservationToken: parent.reservationToken,
        },
      });
      expect(retried).toMatchObject({ status: "reserved" });
      expect(retried.page.id).toBe(parent.page.id);
      const reloaded = new Store(root);
      await reloaded.init();
      expect(reloaded.findNotionPage(NOTION_PAGE)).toMatchObject({
        id: retried.page.id,
      });
    },
  );

  it.each(["manual file", "symlink", "hidden directory"])(
    "never recursively deletes a pristine placeholder containing %s",
    async (kind) => {
      const { s, root } = await tmpStore();
      const reserved = await reserveNotionImport(s, {
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        parentId: null,
        title: "Preserve inventory",
      });
      if (reserved.status !== "reserved") throw new Error("expected reservation");
      const dir = s.resolve(reserved.page.id);
      let unknownPath: string;
      if (kind === "manual file") {
        unknownPath = path.join(dir, "manual.txt");
        await fs.writeFile(unknownPath, "keep");
      } else if (kind === "symlink") {
        const target = path.join(root, "manual-target.txt");
        await fs.writeFile(target, "keep");
        unknownPath = path.join(dir, "manual-link");
        await fs.symlink(target, unknownPath);
      } else {
        unknownPath = path.join(dir, ".manual");
        await fs.mkdir(unknownPath);
        await fs.writeFile(path.join(unknownPath, "keep.txt"), "keep");
      }

      await expect(
        s.abortNotionImport({
          notionId: NOTION_PAGE,
          sourceHash: SOURCE_A,
          reservationToken: reserved.reservationToken,
        }),
      ).resolves.toMatchObject({
        status: "detached",
        cleanup: { placeholderPreserved: true },
      });
      await expect(fs.lstat(unknownPath)).resolves.toBeDefined();
      expect((await s.readPage(reserved.page.id)).meta.notionId).toBeUndefined();
    },
  );

  it("captures an external index replacement before abort and preserves its body", async () => {
    const { s } = await tmpStore();
    const reserved = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      parentId: null,
      title: "Raced placeholder",
    });
    if (reserved.status !== "reserved") throw new Error("expected reservation");
    const dir = s.resolve(reserved.page.id);
    const indexPath = path.join(dir, "index.md");
    const externalRaw =
      (await fs.readFile(indexPath, "utf8")) + "manual external edit\n";
    const realRename = fs.rename.bind(fs);
    let injected = false;
    const rename = vi.spyOn(fs, "rename").mockImplementation(async (...args) => {
      if (
        !injected &&
        String(args[0]) === indexPath &&
        path.basename(String(args[1])) === "captured.md" &&
        path.basename(path.dirname(String(args[1]))).startsWith(
          ".brain-abort-txn-",
        )
      ) {
        injected = true;
        await fs.writeFile(indexPath, externalRaw);
      }
      return realRename(...args);
    });
    try {
      await expect(
        s.abortNotionImport({
          notionId: NOTION_PAGE,
          sourceHash: SOURCE_A,
          reservationToken: reserved.reservationToken,
        }),
      ).rejects.toMatchObject({ code: "source_changed" });
    } finally {
      rename.mockRestore();
    }
    expect(injected).toBe(true);
    expect((await s.readPage(reserved.page.id)).markdown).toContain(
      "manual external edit",
    );
    const recovery = (await fs.readdir(dir)).find((name) =>
      name.startsWith(".brain-abort-recovery-"),
    );
    expect(recovery).toBeDefined();
    expect(await fs.readFile(path.join(dir, recovery!), "utf8")).toContain(
      "notionImportToken",
    );
    await expect(
      s.abortNotionImport({
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        reservationToken: reserved.reservationToken,
      }),
    ).resolves.toMatchObject({ status: "detached" });
  });

  it("never overwrites a raced canonical save and can retry from it", async () => {
    const { s } = await tmpStore();
    const reserved = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      parentId: null,
      title: "No-overwrite abort",
    });
    if (reserved.status !== "reserved") throw new Error("expected reservation");
    const dir = s.resolve(reserved.page.id);
    const indexPath = path.join(dir, "index.md");
    const externalRaw =
      (await fs.readFile(indexPath, "utf8")) + "manual retry edit\n";
    const realLink = fs.link.bind(fs);
    let injected = false;
    const link = vi.spyOn(fs, "link").mockImplementation(async (...args) => {
      if (
        !injected &&
        path.basename(String(args[0])).startsWith(".brain-abort-next-") &&
        String(args[1]) === indexPath
      ) {
        injected = true;
        await fs.writeFile(indexPath, externalRaw, { flag: "wx" });
      }
      return realLink(...args);
    });
    try {
      await expect(
        s.abortNotionImport({
          notionId: NOTION_PAGE,
          sourceHash: SOURCE_A,
          reservationToken: reserved.reservationToken,
        }),
      ).rejects.toMatchObject({ code: "source_changed" });
    } finally {
      link.mockRestore();
    }
    expect(injected).toBe(true);
    expect(await fs.readFile(indexPath, "utf8")).toBe(externalRaw);

    await expect(
      s.abortNotionImport({
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        reservationToken: reserved.reservationToken,
      }),
    ).resolves.toMatchObject({
      status: "detached",
      cleanup: { placeholderPreserved: true },
    });
    expect((await s.readPage(reserved.page.id)).markdown).toContain(
      "manual retry edit",
    );
  });

  it.each(["created", "adopted"] as const)(
    "keeps an external atomic save immediately after successful abort publish for %s pages",
    async (kind) => {
      const { s } = await tmpStore();
      let pageId: string;
      let sourceHash: string;
      let reservationToken: string;
      if (kind === "created") {
        const reserved = await reserveNotionImport(s, {
          notionId: NOTION_PAGE,
          sourceHash: SOURCE_A,
          parentId: null,
          title: "Created race",
        });
        if (reserved.status !== "reserved") throw new Error("expected reservation");
        pageId = reserved.page.id;
        sourceHash = SOURCE_A;
        reservationToken = reserved.reservationToken;
      } else {
        const page = await s.createPage(null, "Adopted race", {
          markdown: "adopted body",
        });
        await adoptExisting(s, page.id, NOTION_PAGE, SOURCE_A);
        const reserved = await reserveNotionImport(s, {
          notionId: NOTION_PAGE,
          sourceHash: SOURCE_B,
          parentId: null,
          title: "Adopted race",
        });
        if (reserved.status !== "reserved") throw new Error("expected reservation");
        pageId = page.id;
        sourceHash = SOURCE_B;
        reservationToken = reserved.reservationToken;
      }
      const indexPath = path.join(s.resolve(pageId), "index.md");
      const externalRaw =
        (await fs.readFile(indexPath, "utf8")) + "manual post-link save\n";
      const realLink = fs.link.bind(fs);
      let injected = false;
      const link = vi.spyOn(fs, "link").mockImplementation(async (...args) => {
        const result = await realLink(...args);
        if (
          !injected &&
          path.basename(String(args[0])).startsWith(".brain-abort-next-") &&
          String(args[1]) === indexPath
        ) {
          injected = true;
          const externalTemp = path.join(
            path.dirname(indexPath),
            ".synthetic-external-save",
          );
          await fs.writeFile(externalTemp, externalRaw, { flag: "wx" });
          await fs.rename(externalTemp, indexPath);
        }
        return result;
      });
      try {
        await expect(
          s.abortNotionImport({
            notionId: NOTION_PAGE,
            sourceHash,
            reservationToken,
          }),
        ).rejects.toMatchObject({ code: "source_changed" });
      } finally {
        link.mockRestore();
      }
      expect(injected).toBe(true);
      expect(await fs.readFile(indexPath, "utf8")).toBe(externalRaw);
      await expect(
        s.abortNotionImport({
          notionId: NOTION_PAGE,
          sourceHash,
          reservationToken,
        }),
      ).resolves.toMatchObject({
        status: kind === "created" ? "detached" : "aborted",
      });
      expect((await s.readPage(pageId)).markdown).toContain(
        "manual post-link save",
      );
    },
  );

  it.each(["before-detach", "after-detach", "after-publish"] as const)(
    "recovers the durable abort crash point %s and remains idempotent",
    async (crashPoint) => {
      const fixture = await prepareAbortCrashFixture();
      const seeded = await seedAbortCrashState(fixture, {
        canonical:
          crashPoint === "after-detach"
            ? null
            : crashPoint === "after-publish"
              ? fixture.nextRaw
              : fixture.beforeRaw,
        captured:
          crashPoint === "before-detach" ? undefined : fixture.beforeRaw,
      });
      const recovered = new Store(fixture.root);
      await recovered.init();
      await expectAbortCrashHelpersClean(fixture, seeded);
      expect(await fs.readFile(seeded.indexPath, "utf8")).toBe(
        crashPoint === "after-publish" ? fixture.nextRaw : fixture.beforeRaw,
      );
      if (crashPoint === "after-publish") {
        expect(recovered.findNotionPage(NOTION_PAGE)).toMatchObject({
          pendingAbort: { status: "detached", sourceHash: SOURCE_A },
        });
      } else {
        expect(recovered.findNotionPage(NOTION_PAGE)).toMatchObject({
          id: fixture.pageId,
          importing: { sourceHash: SOURCE_A },
        });
      }

      const reloaded = new Store(fixture.root);
      await reloaded.init();
      expect(await fs.readFile(seeded.indexPath, "utf8")).toBe(
        crashPoint === "after-publish" ? fixture.nextRaw : fixture.beforeRaw,
      );
      if (crashPoint !== "after-publish") {
        await expect(
          reloaded.abortNotionImport({
            notionId: NOTION_PAGE,
            sourceHash: SOURCE_A,
            reservationToken: fixture.reservationToken,
          }),
        ).resolves.toMatchObject({ status: "detached" });
      }
    },
  );

  it.each(["created", "adopted"] as const)(
    "keeps an external atomic save after reconciler intent cleanup for %s pages",
    async (kind) => {
      const fixture =
        kind === "created"
          ? await prepareAbortCrashFixture()
          : await prepareAdoptedAbortCrashFixture();
      const seeded = await seedAbortCrashState(fixture, {
        canonical: fixture.nextRaw,
        captured: fixture.beforeRaw,
      });
      const externalRaw = fixture.nextRaw + "manual post-intent save\n";
      const realUnlink = fs.unlink.bind(fs);
      let injected = false;
      const unlink = vi.spyOn(fs, "unlink").mockImplementation(async (...args) => {
        const result = await realUnlink(...args);
        if (!injected && String(args[0]) === seeded.intentPath) {
          injected = true;
          const externalTemp = path.join(
            fixture.dir,
            ".synthetic-post-intent-save",
          );
          await fs.writeFile(externalTemp, externalRaw, { flag: "wx" });
          await fs.rename(externalTemp, seeded.indexPath);
        }
        return result;
      });
      const recovered = new Store(fixture.root);
      try {
        await recovered.init();
      } finally {
        unlink.mockRestore();
      }
      expect(injected).toBe(true);
      expect(await fs.readFile(seeded.indexPath, "utf8")).toBe(externalRaw);
      expect(recovered.findNotionPage(NOTION_PAGE)).toMatchObject({
        id: fixture.pageId,
        pendingAbort: {
          status: kind === "created" ? "detached" : "aborted",
        },
      });
      await expect(
        recovered.inspectNotionPage(
          NOTION_PAGE,
          fixture.reservationToken,
        ),
      ).resolves.toMatchObject({
        integrity: {
          abortBaselineIntact: false,
          reservationOwned: true,
        },
      });

      const reloaded = new Store(fixture.root);
      await expect(reloaded.init()).resolves.toBeUndefined();
      expect(await fs.readFile(seeded.indexPath, "utf8")).toBe(externalRaw);
    },
  );

  it.each(["intent-only", "intent-and-empty-transaction"] as const)(
    "recovers the earliest abort crash point %s",
    async (crashPoint) => {
      const fixture = await prepareAbortCrashFixture();
      const seeded = await seedAbortCrashState(fixture, {
        canonical: fixture.beforeRaw,
        before: null,
        next: null,
        transaction:
          crashPoint === "intent-only" ? "missing" : "directory",
      });
      const recovered = new Store(fixture.root);
      await recovered.init();
      expect(await fs.readFile(seeded.indexPath, "utf8")).toBe(
        fixture.beforeRaw,
      );
      expect(recovered.findNotionPage(NOTION_PAGE)).toMatchObject({
        id: fixture.pageId,
        importing: { sourceHash: SOURCE_A },
      });
      await expect(fs.lstat(seeded.intentPath)).rejects.toMatchObject({
        code: "ENOENT",
      });
      await expect(fs.lstat(seeded.transactionPath)).rejects.toMatchObject({
        code: "ENOENT",
      });
      await expect(fs.lstat(seeded.beforePath)).rejects.toMatchObject({
        code: "ENOENT",
      });
      await expect(fs.lstat(seeded.nextPath)).rejects.toMatchObject({
        code: "ENOENT",
      });
      const reloaded = new Store(fixture.root);
      await reloaded.init();
      expect(await fs.readFile(seeded.indexPath, "utf8")).toBe(
        fixture.beforeRaw,
      );
    },
  );

  it("restores an after-detach placeholder with its manual child intact", async () => {
    let childId = "";
    const fixture = await prepareAbortCrashFixture(async (store, parentId) => {
      const child = await store.createPage(parentId, "Manual child", {
        markdown: "manual child body",
      });
      childId = child.id;
    });
    const seeded = await seedAbortCrashState(fixture, {
      canonical: null,
      captured: fixture.beforeRaw,
    });
    const recovered = new Store(fixture.root);
    await recovered.init();
    expect(await fs.readFile(seeded.indexPath, "utf8")).toBe(fixture.beforeRaw);
    expect((await recovered.readPage(childId)).markdown).toBe(
      "manual child body",
    );
    expect(
      recovered
        .getTree()
        .find((node) => node.id === fixture.pageId)
        ?.children.map((node) => node.id),
    ).toContain(childId);
    await expectAbortCrashHelpersClean(fixture, seeded);
  });

  it("recovers an adopted page abort with binding, body, and tracked hierarchy intact", async () => {
    const { s, root } = await tmpStore();
    const trackedParent = await s.createPage(null, "Tracked parent");
    const desiredParent = await s.createPage(null, "Desired parent");
    const page = await s.createPage(trackedParent.id, "Adopted", {
      markdown: "adopted manual body",
    });
    await adoptExisting(s, page.id, NOTION_PAGE, SOURCE_A);
    const reserved = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_B,
      parentId: desiredParent.id,
      title: "Adopted",
    });
    if (reserved.status !== "reserved") throw new Error("expected reservation");
    await s.movePage(page.id, desiredParent.id);

    let beforeRaw: string | undefined;
    const realRename = fs.rename.bind(fs);
    const rename = vi.spyOn(fs, "rename").mockImplementation(async (...args) => {
      if (
        path.basename(String(args[0])) === "index.md" &&
        path.basename(String(args[1])) === "captured.md" &&
        path.basename(path.dirname(String(args[1]))).startsWith(
          ".brain-abort-txn-",
        )
      ) {
        beforeRaw = await fs.readFile(String(args[0]), "utf8");
      }
      return realRename(...args);
    });
    try {
      await s.abortNotionImport({
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_B,
        reservationToken: reserved.reservationToken,
      });
    } finally {
      rename.mockRestore();
    }
    if (!beforeRaw) throw new Error("failed to capture adopted abort bytes");
    const dir = s.resolve(page.id);
    const indexPath = path.join(dir, "index.md");
    const nextRaw = await fs.readFile(indexPath, "utf8");
    for (const name of await fs.readdir(dir)) {
      if (name.startsWith(".brain-abort-recovery-")) {
        await fs.unlink(path.join(dir, name));
      }
    }
    await beginGitSnapshotBarrier(root);
    const fixture: AbortCrashFixture = {
      root,
      dir,
      pageId: page.id,
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_B,
      reservationToken: reserved.reservationToken,
      beforeRaw,
      nextRaw,
    };
    const seeded = await seedAbortCrashState(fixture, {
      canonical: null,
      captured: beforeRaw,
    });

    const recovered = new Store(root);
    await recovered.init();
    expect((await recovered.readPage(page.id)).markdown).toBe(
      "adopted manual body",
    );
    expect(recovered.findNotionPage(NOTION_PAGE)).toMatchObject({
      id: page.id,
      importing: { sourceHash: SOURCE_B },
    });
    expect(findPlacement(recovered.getTree(), page.id)?.parentId).toBe(
      trackedParent.id,
    );
    await expectAbortCrashHelpersClean(fixture, seeded);

    const reloaded = new Store(root);
    await reloaded.init();
    expect(findPlacement(reloaded.getTree(), page.id)?.parentId).toBe(
      trackedParent.id,
    );
    await expect(
      reloaded.abortNotionImport({
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_B,
        reservationToken: reserved.reservationToken,
      }),
    ).resolves.toMatchObject({
      status: "aborted",
      cleanup: { notionBindingRemoved: false },
    });
    expect(reloaded.findNotionPage(NOTION_PAGE)).toMatchObject({
      id: page.id,
      importing: undefined,
    });
    expect(findPlacement(reloaded.getTree(), page.id)?.parentId).toBe(
      trackedParent.id,
    );
  });

  it("restores the atomically captured external writer bytes and permits retry", async () => {
    const fixture = await prepareAbortCrashFixture();
    const externalRaw = fixture.beforeRaw + "manual captured edit\n";
    const seeded = await seedAbortCrashState(fixture, {
      canonical: null,
      captured: externalRaw,
    });
    const recovered = new Store(fixture.root);
    await recovered.init();
    expect(await fs.readFile(seeded.indexPath, "utf8")).toBe(externalRaw);
    expect(recovered.findNotionPage(NOTION_PAGE)).toMatchObject({
      id: fixture.pageId,
      importing: { sourceHash: SOURCE_A },
    });
    await expectAbortCrashHelpersClean(fixture, seeded);
    await expect(
      recovered.abortNotionImport({
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        reservationToken: fixture.reservationToken,
      }),
    ).resolves.toMatchObject({ status: "detached" });
    expect((await recovered.readPage(fixture.pageId)).markdown).toContain(
      "manual captured edit",
    );
  });

  it.each(["absent", "before", "same-external"] as const)(
    "keeps an external canonical when captured is %s",
    async (capturedState) => {
      const fixture = await prepareAbortCrashFixture();
      const externalRaw = fixture.nextRaw + `manual ${capturedState} edit\n`;
      const seeded = await seedAbortCrashState(fixture, {
        canonical: externalRaw,
        captured:
          capturedState === "before"
            ? fixture.beforeRaw
            : capturedState === "same-external"
              ? externalRaw
              : undefined,
      });
      const recovered = new Store(fixture.root);
      await recovered.init();
      expect(await fs.readFile(seeded.indexPath, "utf8")).toBe(externalRaw);
      expect(recovered.findNotionPage(NOTION_PAGE)).toMatchObject({
        pendingAbort: { status: "detached", sourceHash: SOURCE_A },
      });
      await expectAbortCrashHelpersClean(fixture, seeded);
    },
  );

  it("fails closed with two distinct external candidates and preserves both", async () => {
    const fixture = await prepareAbortCrashFixture();
    const canonicalExternal = fixture.nextRaw + "canonical external\n";
    const capturedExternal = fixture.beforeRaw + "captured external\n";
    const seeded = await seedAbortCrashState(fixture, {
      canonical: canonicalExternal,
      captured: capturedExternal,
    });
    await expect(new Store(fixture.root).init()).rejects.toThrow(
      /two distinct external canonical candidates/,
    );
    await expect(fs.readFile(seeded.indexPath, "utf8")).resolves.toBe(
      canonicalExternal,
    );
    await expect(fs.readFile(seeded.capturedPath, "utf8")).resolves.toBe(
      capturedExternal,
    );
    await expect(fs.readFile(seeded.intentPath, "utf8")).resolves.toBe(
      seeded.intentRaw,
    );
  });

  it.each([
    "corrupt-before",
    "corrupt-next",
    "traversal",
    "symlink-transaction",
    "symlink-intent",
    "symlink-canonical",
    "symlink-before",
    "symlink-next",
    "symlink-captured",
    "multiple-intents",
  ] as const)("fails closed on invalid abort state: %s", async (kind) => {
    const fixture = await prepareAbortCrashFixture();
    const seeded = await seedAbortCrashState(fixture, {
      canonical: fixture.beforeRaw,
      captured: kind === "symlink-captured" ? fixture.beforeRaw : undefined,
      before:
        kind === "corrupt-before"
          ? fixture.beforeRaw + "corrupt\n"
          : undefined,
      next:
        kind === "corrupt-next" ? fixture.nextRaw + "corrupt\n" : undefined,
      transaction:
        kind === "symlink-transaction" ? "symlink" : "directory",
      intentPatch: kind === "traversal" ? { pageDirectory: "../escape" } : undefined,
      extraIntent: kind === "multiple-intents",
    });
    const symlinkTargets = {
      "symlink-intent": [seeded.intentPath, seeded.intentRaw],
      "symlink-canonical": [seeded.indexPath, fixture.beforeRaw],
      "symlink-before": [seeded.beforePath, fixture.beforeRaw],
      "symlink-next": [seeded.nextPath, fixture.nextRaw],
      "symlink-captured": [seeded.capturedPath, fixture.beforeRaw],
    } as const;
    if (kind in symlinkTargets) {
      const [linkPath, content] = symlinkTargets[
        kind as keyof typeof symlinkTargets
      ];
      const target = path.join(
        fixture.root,
        `synthetic-${kind.replace("symlink-", "")}-target`,
      );
      await fs.writeFile(target, content);
      await fs.rm(linkPath);
      await fs.symlink(target, linkPath);
    }
    await expect(new Store(fixture.root).init()).rejects.toThrow();
    await expect(fs.readFile(seeded.indexPath, "utf8")).resolves.toBe(
      fixture.beforeRaw,
    );
    await expect(fs.readFile(seeded.intentPath, "utf8")).resolves.toBe(
      seeded.intentRaw,
    );
    if (kind.startsWith("symlink-") && kind !== "symlink-transaction") {
      const linkPath = symlinkTargets[
        kind as keyof typeof symlinkTargets
      ][0];
      expect((await fs.lstat(linkPath)).isSymbolicLink()).toBe(true);
    }
  });

  it("rejects an oversized sparse abort intent before allocating its body", async () => {
    const fixture = await prepareAbortCrashFixture();
    const seeded = await seedAbortCrashState(fixture, {
      canonical: fixture.beforeRaw,
    });
    await fs.truncate(seeded.intentPath, 64 * 1024 + 1);
    await expect(new Store(fixture.root).init()).rejects.toThrow(
      /intent exceeds the maximum size/,
    );
    expect((await fs.stat(seeded.intentPath)).size).toBe(64 * 1024 + 1);
    expect(await fs.readFile(seeded.indexPath, "utf8")).toBe(
      fixture.beforeRaw,
    );
  });

  it("keeps the external intent durable when canonical file fsync fails", async () => {
    const fixture = await prepareAbortCrashFixture();
    const externalRaw = fixture.nextRaw + "external fsync edit\n";
    const seeded = await seedAbortCrashState(fixture, {
      canonical: externalRaw,
      captured: fixture.beforeRaw,
    });
    const realOpen = fs.open.bind(fs);
    let injected = false;
    const open = vi.spyOn(fs, "open").mockImplementation(async (...args) => {
      const handle = await realOpen(...args);
      if (String(args[0]) === seeded.indexPath) {
        vi.spyOn(handle, "sync").mockImplementation(async () => {
          injected = true;
          throw new Error("synthetic external canonical fsync failure");
        });
      }
      return handle;
    });
    try {
      await expect(new Store(fixture.root).init()).rejects.toThrow(
        /synthetic external canonical fsync failure/,
      );
    } finally {
      open.mockRestore();
    }
    expect(injected).toBe(true);
    await expect(fs.readFile(seeded.intentPath, "utf8")).resolves.toBe(
      seeded.intentRaw,
    );
    await expect(fs.readFile(seeded.indexPath, "utf8")).resolves.toBe(
      externalRaw,
    );

    const recovered = new Store(fixture.root);
    await recovered.init();
    await expectAbortCrashHelpersClean(fixture, seeded);
    expect(await fs.readFile(seeded.indexPath, "utf8")).toBe(externalRaw);
  });

  it("rolls back to the durable recovery copy when captured-file fsync fails", async () => {
    const { s } = await tmpStore();
    const reserved = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      parentId: null,
      title: "Captured fsync failure",
    });
    if (reserved.status !== "reserved") throw new Error("expected reservation");
    const dir = s.resolve(reserved.page.id);
    const indexPath = path.join(dir, "index.md");
    const beforeRaw = await fs.readFile(indexPath, "utf8");
    const realOpen = fs.open.bind(fs);
    let injected = false;
    const open = vi.spyOn(fs, "open").mockImplementation(async (...args) => {
      const handle = await realOpen(...args);
      if (
        !injected &&
        path.basename(String(args[0])) === "captured.md" &&
        path.basename(path.dirname(String(args[0]))).startsWith(
          ".brain-abort-txn-",
        )
      ) {
        vi.spyOn(handle, "sync").mockImplementation(async () => {
          injected = true;
          throw new Error("synthetic captured file fsync failure");
        });
      }
      return handle;
    });
    try {
      await expect(
        s.abortNotionImport({
          notionId: NOTION_PAGE,
          sourceHash: SOURCE_A,
          reservationToken: reserved.reservationToken,
        }),
      ).rejects.toMatchObject({ code: "source_changed" });
    } finally {
      open.mockRestore();
    }
    expect(injected).toBe(true);
    expect(await fs.readFile(indexPath, "utf8")).toBe(beforeRaw);
    expect(s.findNotionPage(NOTION_PAGE)).toMatchObject({
      id: reserved.page.id,
      importing: { sourceHash: SOURCE_A },
    });
    expect(
      (await fs.readdir(dir)).some((name) =>
        name.startsWith(".brain-abort-intent-"),
      ),
    ).toBe(false);
    const recoveryName = (await fs.readdir(dir)).find((name) =>
      name.startsWith(".brain-abort-recovery-"),
    );
    expect(recoveryName).toBeDefined();
    const [canonicalStat, recoveryStat] = await Promise.all([
      fs.stat(indexPath),
      fs.stat(path.join(dir, recoveryName!)),
    ]);
    expect({ dev: canonicalStat.dev, ino: canonicalStat.ino }).toEqual({
      dev: recoveryStat.dev,
      ino: recoveryStat.ino,
    });
    await expect(
      s.abortNotionImport({
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        reservationToken: reserved.reservationToken,
      }),
    ).resolves.toMatchObject({ status: "detached" });
  });

  it("keeps Git snapshots behind the abort barrier until one stable commit", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let releaseLink: (() => void) | undefined;
    let abortPromise: Promise<unknown> | undefined;
    let linkSpy: ReturnType<typeof vi.spyOn> | undefined;
    try {
      const { s, root } = await tmpStore();
      const reserved = await reserveNotionImport(s, {
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        parentId: null,
        title: "Git abort barrier",
      });
      if (reserved.status !== "reserved") throw new Error("expected reservation");
      await git(root, "init", "-q");
      const baselineHead = await commitAll(root, "baseline before abort");
      const dir = s.resolve(reserved.page.id);
      const indexPath = path.join(dir, "index.md");
      const baselineRaw = await fs.readFile(indexPath, "utf8");
      const relativeIndex = path.relative(root, indexPath);
      scheduleCommit(root);

      let reachedResolve!: () => void;
      const reached = new Promise<void>((resolve) => {
        reachedResolve = resolve;
      });
      const gate = new Promise<void>((resolve) => {
        releaseLink = resolve;
      });
      const realLink = fs.link.bind(fs);
      linkSpy = vi.spyOn(fs, "link").mockImplementation(async (...args) => {
        if (
          path.basename(String(args[0])).startsWith(".brain-abort-next-") &&
          String(args[1]) === indexPath
        ) {
          reachedResolve();
          await gate;
        }
        return realLink(...args);
      });
      abortPromise = s.abortNotionImport({
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        reservationToken: reserved.reservationToken,
      });
      await reached;
      await vi.advanceTimersByTimeAsync(5_000);
      expect((await git(root, "rev-parse", "HEAD")).trim()).toBe(baselineHead);
      expect(await git(root, "show", `HEAD:${relativeIndex}`)).toBe(
        baselineRaw,
      );
      expect(await git(root, "ls-tree", "-r", "--name-only", "HEAD")).not.toMatch(
        /\.brain-abort-(?:intent|next|txn)/,
      );

      releaseLink!();
      releaseLink = undefined;
      await abortPromise;
      abortPromise = undefined;
      await vi.advanceTimersByTimeAsync(5_000);
      const stableHead = await waitForHeadChange(root, baselineHead);
      expect(Number((await git(root, "rev-list", "--count", `${baselineHead}..${stableHead}`)).trim())).toBe(1);
      const committed = await git(root, "show", `${stableHead}:${relativeIndex}`);
      expect(committed).not.toContain("notionImportToken");
      expect(await git(root, "ls-tree", "-r", "--name-only", stableHead)).not.toMatch(
        /\.brain-abort-(?:intent|next|txn)/,
      );
    } finally {
      releaseLink?.();
      await abortPromise?.catch(() => undefined);
      linkSpy?.mockRestore();
      vi.useRealTimers();
    }
  });

  it("holds the barrier and poisons writes until an abort MOVE_INTENT is recovered", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let rmSpy: ReturnType<typeof vi.spyOn> | undefined;
    try {
      const { s, root } = await tmpStore();
      const trackedParent = await s.createPage(null, "Tracked parent");
      const desiredParent = await s.createPage(null, "Desired parent");
      const page = await s.createPage(trackedParent.id, "Moved adopted page", {
        markdown: "manual adopted body",
      });
      await adoptExisting(s, page.id, NOTION_PAGE, SOURCE_A);
      const reserved = await reserveNotionImport(s, {
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_B,
        parentId: desiredParent.id,
        title: "Moved adopted page",
      });
      if (reserved.status !== "reserved") throw new Error("expected reservation");
      await s.movePage(page.id, desiredParent.id);
      await git(root, "init", "-q");
      const baselineHead = await commitAll(root, "baseline before move recovery");
      scheduleCommit(root);

      const realRm = fs.rm.bind(fs);
      let injected = false;
      rmSpy = vi.spyOn(fs, "rm").mockImplementation(async (...args) => {
        if (
          String(args[0]) === path.join(root, ".brain-move-intent.json")
        ) {
          injected = true;
          throw new Error("synthetic clearMoveIntent failure");
        }
        return realRm(...args);
      });
      await expect(
        s.abortNotionImport({
          notionId: NOTION_PAGE,
          sourceHash: SOURCE_B,
          reservationToken: reserved.reservationToken,
        }),
      ).rejects.toThrow(/could not be reconciled|synthetic clearMoveIntent failure/);
      expect(injected).toBe(true);
      await expect(
        fs.readFile(path.join(root, ".brain-move-intent.json"), "utf8"),
      ).resolves.toContain(page.id);
      await expect(s.createPage(null, "Blocked after move intent")).rejects.toThrow(
        /mutations are blocked by an unresolved Notion abort intent/,
      );
      await vi.advanceTimersByTimeAsync(5_000);
      expect((await git(root, "rev-parse", "HEAD")).trim()).toBe(baselineHead);

      rmSpy.mockRestore();
      rmSpy = undefined;
      const recovered = new Store(root);
      await recovered.init();
      await expect(
        fs.lstat(path.join(root, ".brain-move-intent.json")),
      ).rejects.toMatchObject({ code: "ENOENT" });
      expect(findPlacement(recovered.getTree(), page.id)?.parentId).toBe(
        trackedParent.id,
      );
      expect(recovered.findNotionPage(NOTION_PAGE)).toMatchObject({
        id: page.id,
        importing: { sourceHash: SOURCE_B },
      });
      await vi.advanceTimersByTimeAsync(5_000);
      const stableHead = await waitForHeadChange(root, baselineHead);
      expect(Number((await git(root, "rev-list", "--count", `${baselineHead}..${stableHead}`)).trim())).toBe(1);
      expect(await git(root, "ls-tree", "-r", "--name-only", stableHead)).not.toContain(
        ".brain-move-intent.json",
      );
      await expect(
        recovered.abortNotionImport({
          notionId: NOTION_PAGE,
          sourceHash: SOURCE_B,
          reservationToken: reserved.reservationToken,
        }),
      ).resolves.toMatchObject({ status: "aborted" });
    } finally {
      rmSpy?.mockRestore();
      vi.useRealTimers();
    }
  });

  it.each(["occupied-directory", "symlink"] as const)(
    "never reuses a raced abort transaction %s and poisons further writes",
    async (kind) => {
      const { s, root } = await tmpStore();
      const reserved = await reserveNotionImport(s, {
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        parentId: null,
        title: "Transaction collision",
      });
      if (reserved.status !== "reserved") throw new Error("expected reservation");
      const realMkdir = fs.mkdir.bind(fs);
      let racedPath = "";
      const mkdir = vi.spyOn(fs, "mkdir").mockImplementation(async (...args) => {
        const directory = String(args[0]);
        if (
          !racedPath &&
          path.basename(directory).startsWith(".brain-abort-txn-")
        ) {
          racedPath = directory;
          if (kind === "occupied-directory") {
            await realMkdir(directory, { mode: 0o700 });
            await fs.writeFile(path.join(directory, "attacker.txt"), "keep");
          } else {
            const target = path.join(root, "abort-transaction-race-target");
            await realMkdir(target, { mode: 0o700 });
            await fs.writeFile(path.join(target, "keep.txt"), "keep");
            await fs.symlink(target, directory);
          }
          throw Object.assign(new Error("synthetic transaction collision"), {
            code: "EEXIST",
          });
        }
        return realMkdir(...args);
      });
      try {
        await expect(
          s.abortNotionImport({
            notionId: NOTION_PAGE,
            sourceHash: SOURCE_A,
            reservationToken: reserved.reservationToken,
          }),
        ).rejects.toThrow(/intent reconciliation also failed/);
      } finally {
        mkdir.mockRestore();
      }
      expect(racedPath).not.toBe("");
      expect(
        (await fs.readdir(s.resolve(reserved.page.id))).some((name) =>
          name.startsWith(".brain-abort-intent-"),
        ),
      ).toBe(true);
      await expect(s.createPage(null, "Must remain blocked")).rejects.toThrow(
        /mutations are blocked by an unresolved Notion abort intent/,
      );
      if (kind === "occupied-directory") {
        await expect(
          fs.readFile(path.join(racedPath, "attacker.txt"), "utf8"),
        ).resolves.toBe("keep");
      } else {
        expect((await fs.lstat(racedPath)).isSymbolicLink()).toBe(true);
      }
    },
  );

  it("reports destination baseline integrity without exposing reservation tokens", async () => {
    const { s } = await tmpStore();
    const existing = await s.createPage(null, "Existing", { markdown: "body" });
    await adoptExisting(s, existing.id, NOTION_PAGE);
    await expect(s.inspectNotionPage(NOTION_PAGE)).resolves.toMatchObject({
      integrity: { trackedTargetIntact: true },
    });
    const read = await s.readPage(existing.id);
    await s.writePage(existing.id, "manual edit", read.rev, "me");
    await expect(s.inspectNotionPage(NOTION_PAGE)).resolves.toMatchObject({
      integrity: { trackedTargetIntact: false },
    });

    const pending = await reserveNotionImport(s, {
      notionId: NOTION_PAGE_B,
      sourceHash: SOURCE_A,
      parentId: null,
      title: "Pending",
    });
    if (pending.status !== "reserved") throw new Error("expected reservation");
    const intact = await s.inspectNotionPage(NOTION_PAGE_B);
    expect(intact).toMatchObject({
      integrity: { importBaselineIntact: true },
    });
    expect(JSON.stringify(intact)).not.toContain(pending.reservationToken);
    const pendingRead = await s.readPage(pending.page.id);
    await s.writePage(pending.page.id, "manual pending edit", pendingRead.rev, "me");
    await expect(s.inspectNotionPage(NOTION_PAGE_B)).resolves.toMatchObject({
      integrity: { importBaselineIntact: false },
    });
  });

  it("reads back and hashes the exact staged attachment bytes", async () => {
    const { s, root } = await tmpStore();
    const reserved = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      parentId: null,
      title: "Attachment",
    });
    if (reserved.status !== "reserved") throw new Error("expected reservation");
    const bytes = new TextEncoder().encode("verified staged bytes");
    const saved = await saveNotionAttachment(
      s,
      NOTION_PAGE,
      SOURCE_A,
      reserved.reservationToken,
      { data: bytes, originalName: "asset.txt", mimeType: "text/plain" },
    );
    const expectedSha256 = createHash("sha256").update(bytes).digest("hex");
    await expect(
      s.verifyNotionAttachment({
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        reservationToken: reserved.reservationToken,
        url: saved.url,
      }),
    ).resolves.toEqual({
      url: saved.url,
      size: bytes.byteLength,
      sha256: expectedSha256,
    });
    const staged = path.join(
      notionStagingRoot(root),
      reserved.reservationToken,
      saved.url.slice("/_attachments-v2/".length),
    );
    await fs.writeFile(staged, "corrupt");
    await expect(
      s.verifyNotionAttachment({
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        reservationToken: reserved.reservationToken,
        url: saved.url,
      }),
    ).rejects.toMatchObject({ code: "missing_attachment" });
    await fs.writeFile(staged, bytes);
    await s.abortNotionImport({
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      reservationToken: reserved.reservationToken,
    });
  });

  it("verifies permanent bytes only for the intact finalized owning page", async () => {
    const { s, root } = await tmpStore();
    const firstParent = await s.createPage(null, "First parent");
    const secondParent = await s.createPage(null, "Second parent");
    const finalizeAttachment = async (
      notionId: string,
      title: string,
      body: string,
      parentId: string,
    ) => {
      const reserved = await reserveNotionImport(s, {
        notionId,
        sourceHash: SOURCE_A,
        parentId,
        title,
      });
      if (reserved.status !== "reserved") throw new Error("expected reservation");
      const bytes = new TextEncoder().encode(body + " bytes");
      const saved = await saveNotionAttachment(
        s,
        notionId,
        SOURCE_A,
        reserved.reservationToken,
        { data: bytes, originalName: title + ".txt", mimeType: "text/plain" },
      );
      const markdown = `[file](${saved.url})`;
      const targetHash = conversionHash(
        SOURCE_A,
        title,
        markdown,
        undefined,
        undefined,
        parentId,
      );
      await s.finalizeNotionImport({
        notionId,
        sourceHash: SOURCE_A,
        conversionHash: targetHash,
        reservationToken: reserved.reservationToken,
        markdown,
      });
      return { reserved, bytes, saved, targetHash };
    };
    const first = await finalizeAttachment(
      NOTION_PAGE,
      "First",
      "first",
      firstParent.id,
    );
    const second = await finalizeAttachment(
      NOTION_PAGE_B,
      "Second",
      "second",
      secondParent.id,
    );
    const verifyFirst = {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      conversionHash: first.targetHash,
      url: first.saved.url,
    };
    await expect(s.verifyFinalizedNotionAttachment(verifyFirst)).resolves.toEqual({
      url: first.saved.url,
      size: first.bytes.byteLength,
      sha256: createHash("sha256").update(first.bytes).digest("hex"),
    });
    await expect(
      s.verifyFinalizedNotionAttachment({
        ...verifyFirst,
        conversionHash: "f".repeat(64),
      }),
    ).rejects.toMatchObject({ code: "source_changed" });
    await expect(
      s.verifyFinalizedNotionAttachment({
        ...verifyFirst,
        url: second.saved.url,
      }),
    ).rejects.toMatchObject({ code: "attachment_not_owned" });
    await expect(
      s.verifyFinalizedNotionAttachment({
        notionId: NOTION_PAGE_B,
        sourceHash: SOURCE_A,
        conversionHash: second.targetHash,
        url: first.saved.url,
      }),
    ).rejects.toMatchObject({ code: "attachment_not_owned" });

    const canonical = path.join(
      root,
      "_attachments",
      first.saved.url.slice("/_attachments-v2/".length),
    );
    await fs.rm(canonical);
    await expect(
      s.verifyFinalizedNotionAttachment(verifyFirst),
    ).rejects.toMatchObject({ code: "missing_attachment" });
    await fs.writeFile(canonical, first.bytes);
    await fs.writeFile(canonical, "tampered");
    await expect(
      s.verifyFinalizedNotionAttachment(verifyFirst),
    ).rejects.toMatchObject({ code: "missing_attachment" });
    await fs.writeFile(canonical, first.bytes);
    const symlinkTarget = path.join(root, "synthetic-attachment-target");
    await fs.writeFile(symlinkTarget, first.bytes);
    await fs.rm(canonical);
    await fs.symlink(symlinkTarget, canonical);
    await expect(
      s.verifyFinalizedNotionAttachment(verifyFirst),
    ).rejects.toMatchObject({ code: "missing_attachment" });
    await fs.rm(canonical);
    await fs.writeFile(canonical, first.bytes);

    const openedCanonical = canonical + ".opened";
    const realOpen = fs.open.bind(fs);
    let swappedAfterOpen = false;
    const open = vi.spyOn(fs, "open").mockImplementation(async (...args) => {
      const handle = await realOpen(...args);
      if (
        !swappedAfterOpen &&
        String(args[0]) === canonical &&
        typeof args[1] === "number"
      ) {
        swappedAfterOpen = true;
        await fs.rename(canonical, openedCanonical);
        await fs.symlink(symlinkTarget, canonical);
      }
      return handle;
    });
    try {
      await expect(
        s.verifyFinalizedNotionAttachment(verifyFirst),
      ).rejects.toMatchObject({ code: "missing_attachment" });
      expect(swappedAfterOpen).toBe(true);
    } finally {
      open.mockRestore();
      await fs.rm(canonical, { force: true });
      await fs.rename(openedCanonical, canonical);
    }

    const read = await s.readPage(first.reserved.page.id);
    await s.writePage(first.reserved.page.id, read.markdown + "\nmanual", read.rev, "me");
    await expect(
      s.verifyFinalizedNotionAttachment(verifyFirst),
    ).rejects.toMatchObject({ code: "source_changed" });
  });

  it("verifies a finalized cover from the permanent attachment store", async () => {
    const { s } = await tmpStore();
    const bytes = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const cover = notionAttachmentUrl(sha256, "cover.png", "image/png");
    const reserved = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      parentId: null,
      title: "Cover",
      cover,
    });
    if (reserved.status !== "reserved") throw new Error("expected reservation");
    await saveNotionAttachment(
      s,
      NOTION_PAGE,
      SOURCE_A,
      reserved.reservationToken,
      { data: bytes, originalName: "cover.png", mimeType: "image/png" },
    );
    const targetHash = conversionHash(
      SOURCE_A,
      "Cover",
      "",
      undefined,
      cover,
    );
    await s.finalizeNotionImport({
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      conversionHash: targetHash,
      reservationToken: reserved.reservationToken,
      cover,
      markdown: "",
    });
    await expect(
      s.verifyFinalizedNotionAttachment({
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        conversionHash: targetHash,
        url: cover,
      }),
    ).resolves.toEqual({ url: cover, size: bytes.byteLength, sha256 });
  });

  it("repairs matching canonical symlinks on first finalize and unchanged reruns", async () => {
    const { s, root } = await tmpStore();
    const reserved = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      parentId: null,
      title: "Files",
    });
    if (reserved.status !== "reserved") throw new Error("expected reservation");
    const bytes = new TextEncoder().encode("private attachment");
    const saved = await saveNotionAttachment(s,
      NOTION_PAGE,
      SOURCE_A,
      reserved.reservationToken,
      { data: bytes, originalName: "привет.txt", mimeType: "text/plain" },
    );
    const name = saved.url.slice("/_attachments-v2/".length);
    const canonical = path.join(root, "_attachments", name);
    await expect(fs.readFile(canonical)).rejects.toMatchObject({ code: "ENOENT" });
    await fs.mkdir(path.dirname(canonical), { recursive: true });
    const symlinkTarget = path.join(root, "matching-attachment-target");
    await fs.writeFile(symlinkTarget, bytes);
    await fs.symlink(symlinkTarget, canonical);
    const markdown = `[привет](${saved.url})`;
    await s.finalizeNotionImport({
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      conversionHash: conversionHash(SOURCE_A, "Files", markdown),
      reservationToken: reserved.reservationToken,
      markdown,
    });
    expect(new Uint8Array(await fs.readFile(canonical))).toEqual(bytes);
    expect((await fs.lstat(canonical)).isSymbolicLink()).toBe(false);

    await fs.rm(canonical);
    await fs.symlink(symlinkTarget, canonical);
    const repair = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      conversionHash: conversionHash(SOURCE_A, "Files", markdown),
      parentId: null,
      beforeId: null,
      title: "Files",
    });
    if (repair.status !== "reserved") throw new Error("expected repair reservation");
    await saveNotionAttachment(s, NOTION_PAGE, SOURCE_A, repair.reservationToken, {
      data: bytes,
      originalName: "привет.txt",
      mimeType: "text/plain",
    });
    await s.finalizeNotionImport({
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      conversionHash: conversionHash(SOURCE_A, "Files", markdown),
      reservationToken: repair.reservationToken,
      markdown,
    });
    expect(new Uint8Array(await fs.readFile(canonical))).toEqual(bytes);
    expect((await fs.lstat(canonical)).isSymbolicLink()).toBe(false);

    await fs.writeFile(canonical, "corrupt");
    const corruptRepair = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      conversionHash: conversionHash(SOURCE_A, "Files", markdown),
      parentId: null,
      beforeId: null,
      title: "Files",
    });
    if (corruptRepair.status !== "reserved") {
      throw new Error("expected corrupt-byte repair reservation");
    }
    await saveNotionAttachment(
      s,
      NOTION_PAGE,
      SOURCE_A,
      corruptRepair.reservationToken,
      {
        data: bytes,
        originalName: "привет.txt",
        mimeType: "text/plain",
      },
    );
    await s.finalizeNotionImport({
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      conversionHash: conversionHash(SOURCE_A, "Files", markdown),
      reservationToken: corruptRepair.reservationToken,
      markdown,
    });
    expect(new Uint8Array(await fs.readFile(canonical))).toEqual(bytes);
  });

  it("streams attachment promotion without reading a staged batch into memory", async () => {
    const { s, root } = await tmpStore();
    const reserved = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      parentId: null,
      title: "Streamed files",
    });
    if (reserved.status !== "reserved") throw new Error("expected reservation");
    const firstBytes = new TextEncoder().encode("first streamed attachment");
    const secondBytes = new TextEncoder().encode("second streamed attachment");
    const first = await saveNotionAttachment(
      s,
      NOTION_PAGE,
      SOURCE_A,
      reserved.reservationToken,
      {
        data: firstBytes,
        originalName: "first.txt",
        mimeType: "text/plain",
      },
    );
    const second = await saveNotionAttachment(
      s,
      NOTION_PAGE,
      SOURCE_A,
      reserved.reservationToken,
      {
        data: secondBytes,
        originalName: "second.txt",
        mimeType: "text/plain",
      },
    );
    const markdown = `[first](${first.url})\n\n[second](${second.url})`;
    const stagingRoot = notionStagingRoot(root);
    const attachmentRoot = path.join(root, "_attachments");
    const realReadFile = fs.readFile.bind(fs);
    const readFile = vi.spyOn(fs, "readFile").mockImplementation(async (...args) => {
      const file = String(args[0]);
      if (
        file.startsWith(stagingRoot + path.sep) ||
        file.startsWith(attachmentRoot + path.sep)
      ) {
        throw new Error("promotion attempted buffered readFile");
      }
      return realReadFile(...args);
    });
    try {
      await s.finalizeNotionImport({
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        conversionHash: conversionHash(
          SOURCE_A,
          "Streamed files",
          markdown,
        ),
        reservationToken: reserved.reservationToken,
        markdown,
      });
    } finally {
      readFile.mockRestore();
    }
    expect(
      new Uint8Array(
        await fs.readFile(
          path.join(attachmentRoot, first.url.slice("/_attachments-v2/".length)),
        ),
      ),
    ).toEqual(firstBytes);
    expect(
      new Uint8Array(
        await fs.readFile(
          path.join(attachmentRoot, second.url.slice("/_attachments-v2/".length)),
        ),
      ),
    ).toEqual(secondBytes);
  });

  it("fails missing attachment preflight without changing the page", async () => {
    const { s, root } = await tmpStore();
    const reserved = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      parentId: null,
      title: "Missing",
    });
    if (reserved.status !== "reserved") throw new Error("expected reservation");
    const staged = await saveNotionAttachment(s,
      NOTION_PAGE,
      SOURCE_A,
      reserved.reservationToken,
      {
        data: new TextEncoder().encode("available"),
        originalName: "available.txt",
        mimeType: "text/plain",
      },
    );
    const missingUrl = `/_attachments-v2/${"f".repeat(64)}.txt`;
    const markdown = `[available](${staged.url})\n\n[missing](${missingUrl})`;

    await expect(
      s.finalizeNotionImport({
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        conversionHash: conversionHash(SOURCE_A, "Missing", markdown),
        reservationToken: reserved.reservationToken,
        markdown,
      }),
    ).rejects.toMatchObject({ code: "missing_attachment" });
    expect((await s.readPage(reserved.page.id)).markdown).toBe("");
    await expect(
      fs.readFile(
        path.join(
          root,
          "_attachments",
          staged.url.slice("/_attachments-v2/".length),
        ),
      ),
    ).rejects.toMatchObject({ code: "ENOENT" });
    await expect(
      fs.readFile(path.join(root, "_attachments", `${"f".repeat(64)}.txt`)),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("preserves active Notion downloads under an inert binary attachment name", async () => {
    const { s, root } = await tmpStore();
    const reserved = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      parentId: null,
      title: "Archive",
    });
    if (reserved.status !== "reserved") throw new Error("expected reservation");
    const bytes = new TextEncoder().encode("<script>alert(1)</script>");
    const saved = await saveNotionAttachment(s,
      NOTION_PAGE,
      SOURCE_A,
      reserved.reservationToken,
      {
        data: bytes,
        originalName: "snapshot.html",
        mimeType: "text/html",
      },
    );
    expect(saved.url).toMatch(/\.bin$/);
    expect(saved.type).toBe("text/html");
    const markdown = `[snapshot.html](${saved.url})`;
    await s.finalizeNotionImport({
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      conversionHash: conversionHash(SOURCE_A, "Archive", markdown),
      reservationToken: reserved.reservationToken,
      markdown,
    });
    expect(
      new Uint8Array(
        await fs.readFile(
          path.join(
            root,
            "_attachments",
            saved.url.slice("/_attachments-v2/".length),
          ),
        ),
      ),
    ).toEqual(bytes);
  });

  it("enforces one aggregate staging quota across multiple reservations", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "brain-quota-"));
    const s = new Store(root, {
      notionStagingLimits: { maxFiles: 10, maxBytes: 7, minFreeBytes: 0 },
    });
    await s.init();
    const first = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      parentId: null,
      title: "First",
    });
    const second = await reserveNotionImport(s, {
      notionId: NOTION_PAGE_B,
      sourceHash: SOURCE_A,
      parentId: null,
      title: "Second",
    });
    if (first.status !== "reserved" || second.status !== "reserved") {
      throw new Error("expected reservations");
    }
    await saveNotionAttachment(
      s,
      NOTION_PAGE,
      SOURCE_A,
      first.reservationToken,
      {
        data: new TextEncoder().encode("1234"),
        originalName: "first.txt",
        mimeType: "text/plain",
      },
    );

    await expect(
      saveNotionAttachment(
        s,
        NOTION_PAGE_B,
        SOURCE_A,
        second.reservationToken,
        {
          data: new TextEncoder().encode("5678"),
          originalName: "second.txt",
          mimeType: "text/plain",
        },
      ),
    ).rejects.toMatchObject({ code: "quota_exceeded" });
  });

  it.each([
    ["parentId", ""],
    ["parentId", "bad/id"],
    ["parentId", "x".repeat(129)],
    ["beforeId", ""],
    ["beforeId", "bad/id"],
    ["beforeId", "x".repeat(129)],
  ] as const)(
    "rejects invalid Notion placement %s before any filesystem mutation",
    async (field, value) => {
      const { s, root } = await tmpStore();
      const filesBefore = (await fs.readdir(root)).sort();
      const treeBefore = JSON.stringify(s.getTree());
      await expect(
        s.reserveNotionImport({
          notionId: NOTION_PAGE,
          sourceHash: SOURCE_A,
          parentId: field === "parentId" ? value : null,
          beforeId: field === "beforeId" ? value : null,
          title: "Invalid placement",
          reservationToken: "invalid_placement_token_0001",
        }),
      ).rejects.toMatchObject({ code: "reservation_mismatch" });
      expect(JSON.stringify(s.getTree())).toBe(treeBefore);
      expect((await fs.readdir(root)).sort()).toEqual(filesBefore);
    },
  );

  it.each([
    ["base symlink", "base", "symlink"],
    ["base mode", "base", "mode"],
    ["root symlink", "root", "symlink"],
    ["root mode", "root", "mode"],
  ] as const)("rejects hostile precreated notion staging %s", async (_name, level, kind) => {
    const sandbox = await fs.mkdtemp(path.join("/tmp", "brain-stage-hostile-"));
    await fs.chmod(sandbox, 0o700);
    const tmpdir = vi.spyOn(os, "tmpdir").mockReturnValue(sandbox);
    try {
      const root = path.join(sandbox, "notes");
      const stagingRoot = notionStagingRoot(root);
      const base = path.dirname(stagingRoot);
      if (level === "root") await fs.mkdir(base, { mode: 0o700 });
      const hostile = level === "base" ? base : stagingRoot;
      if (kind === "symlink") {
        const target = path.join(sandbox, `${level}-target`);
        await fs.mkdir(target, { mode: 0o700 });
        await fs.symlink(target, hostile);
      } else {
        await fs.mkdir(hostile, { mode: 0o777 });
        await fs.chmod(hostile, 0o777);
      }
      await expect(new Store(root).init()).rejects.toMatchObject({
        code: "staging_unavailable",
        message: "Notion attachment staging is unavailable",
      });
    } finally {
      tmpdir.mockRestore();
      await fs.rm(sandbox, { recursive: true, force: true });
    }
  });

  it.each(["symlink", "mode"] as const)(
    "rejects a hostile active token %s before attachment upload",
    async (kind) => {
      const sandbox = await fs.mkdtemp(path.join("/tmp", "brain-stage-token-"));
      await fs.chmod(sandbox, 0o700);
      const tmpdir = vi.spyOn(os, "tmpdir").mockReturnValue(sandbox);
      try {
        const root = path.join(sandbox, "notes");
        const s = new Store(root);
        await s.init();
        const reserved = await reserveNotionImport(s, {
          notionId: NOTION_PAGE,
          sourceHash: SOURCE_A,
          parentId: null,
          title: "Hostile token",
        });
        if (reserved.status !== "reserved") throw new Error("expected reservation");
        const tokenDir = path.join(
          notionStagingRoot(root),
          reserved.reservationToken,
        );
        if (kind === "symlink") {
          const target = path.join(sandbox, "token-target");
          await fs.mkdir(target, { mode: 0o700 });
          await fs.symlink(target, tokenDir);
        } else {
          await fs.mkdir(tokenDir, { mode: 0o777 });
          await fs.chmod(tokenDir, 0o777);
        }
        await expect(
          saveNotionAttachment(
            s,
            NOTION_PAGE,
            SOURCE_A,
            reserved.reservationToken,
            {
              data: new TextEncoder().encode("must not be written"),
              originalName: "blocked.txt",
              mimeType: "text/plain",
            },
          ),
        ).rejects.toMatchObject({
          code: "staging_unavailable",
          message: "Notion attachment staging is unavailable",
        });
        if (kind === "symlink") {
          await expect(
            fs.readdir(path.join(sandbox, "token-target")),
          ).resolves.toEqual([]);
        } else {
          await expect(fs.readdir(tokenDir)).resolves.toEqual([]);
        }
      } finally {
        tmpdir.mockRestore();
        await fs.rm(sandbox, { recursive: true, force: true });
      }
    },
  );

  it("rejects staging ancestry not owned by the effective uid", async () => {
    const sandbox = await fs.mkdtemp(path.join("/tmp", "brain-stage-owner-"));
    await fs.chmod(sandbox, 0o700);
    const tmpdir = vi.spyOn(os, "tmpdir").mockReturnValue(sandbox);
    const realEffectiveUid = process.geteuid?.();
    if (realEffectiveUid === undefined) throw new Error("POSIX uid is required");
    await fs.mkdir(path.join(sandbox, "brain-notion-imports"), { mode: 0o700 });
    const getEffectiveUid = vi
      .spyOn(process, "geteuid")
      .mockReturnValue(realEffectiveUid + 1);
    try {
      await expect(
        new Store(path.join(sandbox, "notes")).init(),
      ).rejects.toMatchObject({
        code: "staging_unavailable",
        message: "Notion attachment staging is unavailable",
      });
    } finally {
      getEffectiveUid.mockRestore();
      tmpdir.mockRestore();
      await fs.rm(sandbox, { recursive: true, force: true });
    }
  });

  it("reconciles fresh, orphan, and exact-TTL staging across restarts", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const started = new Date("2026-07-11T10:00:00.000Z");
      vi.setSystemTime(started);
      const { s, root } = await tmpStore();
      const reserved = await reserveNotionImport(s, {
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        parentId: null,
        title: "Page",
      });
      if (reserved.status !== "reserved") throw new Error("expected reservation");
      const saved = await saveNotionAttachment(
        s,
        NOTION_PAGE,
        SOURCE_A,
        reserved.reservationToken,
        {
          data: new TextEncoder().encode("staged"),
          originalName: "staged.txt",
          mimeType: "text/plain",
        },
      );
      const stagingRoot = notionStagingRoot(root);
      const stagedFile = path.join(
        stagingRoot,
        reserved.reservationToken,
        saved.url.slice("/_attachments-v2/".length),
      );
      const orphan = path.join(stagingRoot, "orphan_token_1234567890");
      await fs.mkdir(orphan, { recursive: true });
      await fs.writeFile(path.join(orphan, "orphan.bin"), "orphan");

      vi.setSystemTime(new Date(started.getTime() + 15 * 60 * 1_000 - 1));
      const freshReload = new Store(root);
      await freshReload.init();
      await expect(fs.stat(stagedFile)).resolves.toBeDefined();
      await expect(fs.stat(orphan)).rejects.toMatchObject({ code: "ENOENT" });

      vi.setSystemTime(new Date(started.getTime() + 15 * 60 * 1_000));
      const staleReload = new Store(root);
      await staleReload.init();
      await expect(fs.stat(stagedFile)).rejects.toMatchObject({ code: "ENOENT" });
      expect(staleReload.findNotionPage(NOTION_PAGE)?.importing).toBeDefined();

      const resumed = await reserveNotionImport(staleReload, {
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        parentId: null,
        title: "Page",
        reservationToken: reserved.reservationToken,
      });
      expect(resumed).toMatchObject({
        status: "reserved",
        reservationToken: reserved.reservationToken,
      });
      await expect(
        saveNotionAttachment(
          staleReload,
          NOTION_PAGE,
          SOURCE_A,
          reserved.reservationToken,
          {
            data: new TextEncoder().encode("staged"),
            originalName: "staged.txt",
            mimeType: "text/plain",
          },
        ),
      ).resolves.toMatchObject({ url: saved.url });

      const indexPath = path.join(
        staleReload.resolve(reserved.page.id),
        "index.md",
      );
      const setStarted = async (value: string) => {
        const raw = await fs.readFile(indexPath, "utf8");
        await fs.writeFile(
          indexPath,
          raw.replace(/^notionImportStarted:.*$/m, `notionImportStarted: ${value}`),
        );
      };
      await setStarted("2099-01-01T00:00:00.000Z");
      const futureReload = new Store(root);
      await futureReload.init();
      await expect(fs.stat(stagedFile)).rejects.toMatchObject({ code: "ENOENT" });

      await reserveNotionImport(futureReload, {
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        parentId: null,
        title: "Page",
        reservationToken: reserved.reservationToken,
      });
      await saveNotionAttachment(
        futureReload,
        NOTION_PAGE,
        SOURCE_A,
        reserved.reservationToken,
        {
          data: new TextEncoder().encode("staged"),
          originalName: "staged.txt",
          mimeType: "text/plain",
        },
      );
      await setStarted("not-a-date");
      const invalidReload = new Store(root);
      await invalidReload.init();
      await expect(fs.stat(stagedFile)).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("fails closed when staging reconciliation cannot read the filesystem", async () => {
    const { s, root } = await tmpStore();
    const reserved = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      parentId: null,
      title: "Page",
    });
    if (reserved.status !== "reserved") throw new Error("expected reservation");
    await saveNotionAttachment(
      s,
      NOTION_PAGE,
      SOURCE_A,
      reserved.reservationToken,
      {
        data: new TextEncoder().encode("staged"),
        originalName: "staged.txt",
        mimeType: "text/plain",
      },
    );
    const denied = Object.assign(new Error("staging denied"), { code: "EACCES" });
    const realReaddir = fs.readdir.bind(fs);
    const stagingRoot = notionStagingRoot(root);
    const readdir = vi.spyOn(fs, "readdir").mockImplementation(async (...args) => {
      if (String(args[0]) === stagingRoot) throw denied;
      return realReaddir(...args);
    });
    try {
      await expect(new Store(root).init()).rejects.toMatchObject({
        code: "staging_unavailable",
        message: "Notion attachment staging is unavailable",
      });
    } finally {
      readdir.mockRestore();
    }
  });

  it("keeps adoption one-shot after a finalized page is manually edited", async () => {
    const { s } = await tmpStore();
    const reserved = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      parentId: null,
      title: "Page",
    });
    if (reserved.status !== "reserved") throw new Error("expected reservation");
    await s.finalizeNotionImport({
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      conversionHash: conversionHash(SOURCE_A, "Page", "source"),
      reservationToken: reserved.reservationToken,
      markdown: "source",
    });
    await s.writePage(reserved.page.id, "manual", undefined, "me");
    const manual = await s.readPage(reserved.page.id);
    const placement = findPlacement(s.getTree(), reserved.page.id);
    if (!placement) throw new Error("page is missing from tree");

    await expect(
      s.adoptNotionImport({
        pageId: reserved.page.id,
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        conversionHash: conversionHash(
          SOURCE_A,
          "Page",
          "manual",
          undefined,
          undefined,
          placement.parentId,
          placement.beforeId,
        ),
        expectedRev: manual.rev,
        expectedParentId: placement.parentId,
        expectedBeforeId: placement.beforeId,
      }),
    ).rejects.toMatchObject({ code: "already_imported" });
    await expect(
      reserveNotionImport(s, {
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_B,
        parentId: null,
        title: "Page",
      }),
    ).rejects.toMatchObject({ code: "source_changed" });
  });

  it("supports source-order sibling pass one, restart, and reverse finalize", async () => {
    const { s, root } = await tmpStore();
    const tokenA = "fresh_sibling_token_A_1234";
    const tokenB = "fresh_sibling_token_B_1234";
    const firstA = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      parentId: null,
      beforeId: null,
      title: "A",
      reservationToken: tokenA,
    });
    const firstB = await reserveNotionImport(s, {
      notionId: NOTION_PAGE_B,
      sourceHash: SOURCE_A,
      parentId: null,
      beforeId: null,
      title: "B",
      reservationToken: tokenB,
    });
    if (firstA.status !== "reserved" || firstB.status !== "reserved") {
      throw new Error("expected reservations");
    }

    const reloaded = new Store(root);
    await reloaded.init();
    await reserveNotionImport(reloaded, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      parentId: null,
      beforeId: firstB.page.id,
      title: "A",
      reservationToken: tokenA,
    });
    await reserveNotionImport(reloaded, {
      notionId: NOTION_PAGE_B,
      sourceHash: SOURCE_A,
      parentId: null,
      beforeId: null,
      title: "B",
      reservationToken: tokenB,
    });
    await reloaded.finalizeNotionImport({
      notionId: NOTION_PAGE_B,
      sourceHash: SOURCE_A,
      conversionHash: conversionHash(SOURCE_A, "B", "b"),
      reservationToken: tokenB,
      markdown: "b",
    });
    await reloaded.finalizeNotionImport({
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      conversionHash: conversionHash(
        SOURCE_A,
        "A",
        "a",
        undefined,
        undefined,
        null,
        firstB.page.id,
      ),
      reservationToken: tokenA,
      markdown: "a",
    });
    expect(reloaded.getTree().map((node) => node.id)).toEqual([
      firstA.page.id,
      firstB.page.id,
    ]);
  });

  it("reports finalize staging cleanup failure without rolling back the page", async () => {
    const { s } = await tmpStore();
    const reserved = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      parentId: null,
      title: "Page",
    });
    if (reserved.status !== "reserved") throw new Error("expected reservation");
    await saveNotionAttachment(
      s,
      NOTION_PAGE,
      SOURCE_A,
      reserved.reservationToken,
      {
        data: new TextEncoder().encode("cleanup probe"),
        originalName: "cleanup.txt",
        mimeType: "text/plain",
      },
    );
    const realRm = fs.rm.bind(fs);
    const rm = vi.spyOn(fs, "rm").mockImplementation(async (...args) => {
      if (path.basename(String(args[0])) === reserved.reservationToken) {
        throw new Error("cleanup failed");
      }
      return realRm(...args);
    });
    let finalized;
    try {
      finalized = await s.finalizeNotionImport({
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        conversionHash: conversionHash(SOURCE_A, "Page", "body"),
        reservationToken: reserved.reservationToken,
        markdown: "body",
      });
    } finally {
      rm.mockRestore();
    }
    expect(finalized).toMatchObject({
      status: "finalized",
      cleanup: { stagingRemoved: false },
    });
    expect((await s.readPage(reserved.page.id)).markdown).toBe("body");
    await expect(
      s.finalizeNotionImport({
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        conversionHash: conversionHash(SOURCE_A, "Page", "body"),
        reservationToken: reserved.reservationToken,
        markdown: "body",
      }),
    ).resolves.toMatchObject({
      status: "unchanged",
      cleanup: { stagingRemoved: true },
    });
  });

  it("persists explicit empty icon and cover removal across reserve restart and finalize", async () => {
    const { s, root } = await tmpStore();
    const coverBytes = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    const cover = notionAttachmentUrl(
      createHash("sha256").update(coverBytes).digest("hex"),
      "cover.png",
      "image/png",
    );
    const first = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      parentId: null,
      title: "Page",
      icon: "📄",
      cover,
    });
    if (first.status !== "reserved") throw new Error("expected reservation");
    await saveNotionAttachment(
      s,
      NOTION_PAGE,
      SOURCE_A,
      first.reservationToken,
      {
        data: coverBytes,
        originalName: "cover.png",
        mimeType: "image/png",
      },
    );
    await s.finalizeNotionImport({
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      conversionHash: conversionHash(
        SOURCE_A,
        "Page",
        "before",
        "📄",
        cover,
      ),
      reservationToken: first.reservationToken,
      title: "Page",
      icon: "📄",
      cover,
      markdown: "before",
    });

    const targetHash = conversionHash(SOURCE_B, "Page", "after");
    const second = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_B,
      conversionHash: targetHash,
      parentId: null,
      beforeId: null,
      title: "Page",
      icon: "",
      cover: "",
    });
    if (second.status !== "reserved") throw new Error("expected update reservation");
    const reloaded = new Store(root);
    await reloaded.init();
    await expect(
      reloaded.finalizeNotionImport({
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_B,
        conversionHash: targetHash,
        reservationToken: second.reservationToken,
        title: "Page",
        icon: "",
        cover: "",
        markdown: "after",
      }),
    ).resolves.toMatchObject({ status: "finalized" });
    const finalized = await reloaded.readPage(first.page.id);
    expect(finalized.markdown).toBe("after");
    expect(finalized.meta.icon).toBeUndefined();
    expect(finalized.meta.cover).toBeUndefined();
  });

  it("rejects unsupported conversion markers before any page write", async () => {
    const { s } = await tmpStore();
    const reserved = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      parentId: null,
      title: "Page",
    });
    if (reserved.status !== "reserved") throw new Error("expected reservation");
    const markdown = [
      "```notion-unsupported",
      '{"type":"future","raw":"source"}',
      "```",
    ].join("\n");

    await expect(
      s.finalizeNotionImport({
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        conversionHash: conversionHash(SOURCE_A, "Page", markdown),
        reservationToken: reserved.reservationToken,
        markdown,
      }),
    ).rejects.toMatchObject({ code: "conversion_issues" });
    expect((await s.readPage(reserved.page.id)).markdown).toBe("");
  });

  it("rejects attachment bytes that do not match the source descriptor hash", async () => {
    const { s } = await tmpStore();
    const reserved = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      parentId: null,
      title: "Page",
    });
    if (reserved.status !== "reserved") throw new Error("expected reservation");

    await expect(
      s.saveNotionAttachment(
        NOTION_PAGE,
        SOURCE_A,
        reserved.reservationToken,
        {
          data: new TextEncoder().encode("wrong bytes"),
          originalName: "file.txt",
          mimeType: "text/plain",
          expectedSha256: "f".repeat(64),
        },
      ),
    ).rejects.toMatchObject({ code: "hash_mismatch" });
  });

  it("rejects external and non-raster Notion cover URLs before reserve", async () => {
    const { s } = await tmpStore();
    for (const cover of [
      "https://notion.test/signed-cover.png",
      `/_attachments-v2/${"c".repeat(64)}.svg`,
      `/_attachments-v2/${"c".repeat(64)}.bin`,
    ]) {
      await expect(
        reserveNotionImport(s, {
          notionId: NOTION_PAGE,
          sourceHash: SOURCE_A,
          parentId: null,
          title: "Page",
          cover,
        }),
      ).rejects.toMatchObject({ code: "incompatible_cover" });
    }
    expect(s.findNotionPage(NOTION_PAGE)).toBeNull();
  });

  it("renames without moving the folder", async () => {
    const { s } = await tmpStore();
    const a = await s.createPage(null, "Old");
    const before = s.resolve(a.id);
    await s.renamePage(a.id, "New");
    expect(s.resolve(a.id)).toBe(before);
    expect(s.getTree()[0].title).toBe("New");
  });

  it("moves a page under a new parent", async () => {
    const { s } = await tmpStore();
    const p1 = await s.createPage(null, "P1");
    const p2 = await s.createPage(null, "P2");
    const child = await s.createPage(p1.id, "Child");
    await s.movePage(child.id, p2.id);
    const tree = s.getTree();
    expect(tree.find((n) => n.title === "P2")!.children.map((c) => c.title)).toContain(
      "Child",
    );
    expect(tree.find((n) => n.title === "P1")!.hasChildren).toBe(false);
  });

  it("nests one page reference and returns the authoritative parent", async () => {
    const { s } = await tmpStore();
    const parent = await s.createPage(null, "Parent", {
      markdown: "Intro",
    });
    const source = await s.createPage(parent.id, "Source");
    const target = await s.createPage(parent.id, "Target");
    const markdown = [
      "Intro",
      `[Source](/p/${source.id})`,
      `Inline [Source](/p/${source.id}) stays`,
      `[Target](/p/${target.id})`,
    ].join("\n\n");
    const current = await s.writePage(parent.id, markdown);

    const result = await s.nestPageRef(
      source.id,
      target.id,
      parent.id,
      current.rev,
      0,
      `[Source](/p/${source.id})`,
      "nest-test",
    );

    const expectedMarkdown = [
      "Intro",
      `Inline [Source](/p/${source.id}) stays`,
      `[Target](/p/${target.id})`,
    ].join("\n\n");
    expect(result.removed).toBe(true);
    expect(result.moved.id).toBe(source.id);
    expect(result.parent).toMatchObject({
      meta: { id: parent.id, updatedBy: "me" },
      markdown: expectedMarkdown,
    });
    const authoritative = await s.readPage(parent.id);
    expect(result.parent).toEqual(authoritative);
    expect(findPlacement(s.getTree(), source.id)?.parentId).toBe(target.id);
    await expect(s.readPage(target.id)).resolves.toMatchObject({
      markdown: `[📄 Source](/p/${source.id})`,
    });
    expect(s.trashList()).toEqual([]);
  });

  it("rejects page-ref nesting that would create a new public-share overlap", async () => {
    const { s, root } = await tmpStore();
    const parent = await s.createPage(null, "Parent");
    const source = await s.createPage(parent.id, "Shared source");
    const target = await s.createPage(parent.id, "Shared target");
    await s.updateMeta(source.id, { public: true });
    await s.updateMeta(target.id, {
      public: true,
      shareExpiresAt: "2020-01-01T00:00:00.000Z",
    });
    const sourceRef = `[Shared source](/p/${source.id})`;
    const targetRef = `[Shared target](/p/${target.id})`;
    const current = await s.writePage(
      parent.id,
      `${sourceRef}\n\n${targetRef}`,
    );
    const targetBefore = await s.readPage(target.id);

    await expect(
      s.nestPageRef(
        source.id,
        target.id,
        parent.id,
        current.rev,
        0,
        sourceRef,
        "share-overlap-test",
      ),
    ).rejects.toThrow("public share roots cannot overlap");

    expect(findPlacement(s.getTree(), source.id)?.parentId).toBe(parent.id);
    await expect(s.readPage(parent.id)).resolves.toEqual(current);
    await expect(s.readPage(target.id)).resolves.toEqual(targetBefore);
    await expect(
      fs.stat(path.join(root, ".brain-move-intent.json")),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("moves a referenced direct child onto an external tree target as its last child", async () => {
    const { s } = await tmpStore();
    const parent = await s.createPage(null, "Parent");
    const source = await s.createPage(parent.id, "Source");
    const target = await s.createPage(null, "External target");
    const existing = await s.createPage(target.id, "Existing child");
    const sourceRef = `[Source](/p/${source.id})`;
    const current = await s.writePage(parent.id, `Intro\n\n${sourceRef}\n\nTail`);

    const result = await s.nestPageRef(
      source.id,
      target.id,
      parent.id,
      current.rev,
      0,
      sourceRef,
      "tree-drop-test",
      "tree",
    );

    expect(result.removed).toBe(true);
    expect(result.parent.markdown).toBe("Intro\n\nTail");
    expect(findPlacement(s.getTree(), source.id)?.parentId).toBe(target.id);
    await expect(s.readPage(target.id)).resolves.toMatchObject({
      markdown: `[📄 Existing child](/p/${existing.id})\n\n[📄 Source](/p/${source.id})`,
    });
    expect(
      s.getTree().find((node) => node.id === target.id)?.children.map((child) => child.id),
    ).toEqual([existing.id, source.id]);
  });

  it("moves a referenced page from another branch onto a sidebar target", async () => {
    const { s } = await tmpStore();
    const originalParent = await s.createPage(null, "Original parent");
    const source = await s.createPage(originalParent.id, "Source");
    const refOwner = await s.createPage(null, "Reference owner");
    const target = await s.createPage(null, "Target");
    const sourceRef = `[Source](/p/${source.id})`;
    const current = await s.writePage(refOwner.id, `Before\n\n${sourceRef}\n\nAfter`);

    const result = await s.nestPageRef(
      source.id,
      target.id,
      refOwner.id,
      current.rev,
      0,
      sourceRef,
      "tree-drop-test",
      "tree",
    );

    expect(result.parent.markdown).toBe("Before\n\nAfter");
    expect(findPlacement(s.getTree(), source.id)?.parentId).toBe(target.id);
    await expect(s.readPage(target.id)).resolves.toMatchObject({
      markdown: `[📄 Source](/p/${source.id})`,
    });
  });

  it("rejects an external tree target inside the source subtree without mutation", async () => {
    const { s } = await tmpStore();
    const parent = await s.createPage(null, "Parent");
    const source = await s.createPage(parent.id, "Source");
    const descendant = await s.createPage(source.id, "Descendant");
    const sourceRef = `[Source](/p/${source.id})`;
    const current = await s.writePage(parent.id, sourceRef);

    await expect(
      s.nestPageRef(
        source.id,
        descendant.id,
        parent.id,
        current.rev,
        0,
        sourceRef,
        "tree-drop-test",
        "tree",
      ),
    ).rejects.toMatchObject({ name: "PageRefNestValidationError" });

    await expect(s.readPage(parent.id)).resolves.toEqual(current);
    expect(findPlacement(s.getTree(), source.id)?.parentId).toBe(parent.id);
    expect(findPlacement(s.getTree(), descendant.id)?.parentId).toBe(source.id);
  });

  it("rejects a tree move whose exact reference is owned by the source subtree", async () => {
    const { s, root } = await tmpStore();
    const source = await s.createPage(null, "Source");
    const referenceOwner = await s.createPage(source.id, "Reference owner");
    const target = await s.createPage(null, "Target");
    const sourceRef = `[Source](/p/${source.id})`;
    const referenceBefore = await s.writePage(referenceOwner.id, sourceRef);

    await expect(
      s.nestPageRef(
        source.id,
        target.id,
        referenceOwner.id,
        referenceBefore.rev,
        0,
        sourceRef,
        "tree-owner-cycle-test",
        "tree",
      ),
    ).rejects.toMatchObject({ name: "PageRefNestValidationError" });

    await expect(s.readPage(referenceOwner.id)).resolves.toEqual(referenceBefore);
    expect(findPlacement(s.getTree(), source.id)?.parentId).toBeNull();
    expect(findPlacement(s.getTree(), referenceOwner.id)?.parentId).toBe(source.id);
    const restarted = new Store(root);
    await expect(restarted.init()).resolves.toBeUndefined();
    expect(findPlacement(restarted.getTree(), referenceOwner.id)?.parentId).toBe(
      source.id,
    );
  });

  it("nests a synthesized direct-child reference and fences the old revision", async () => {
    const { s } = await tmpStore();
    const parent = await s.createPage(null, "Parent", {
      markdown: "Body without persisted child references",
    });
    const source = await s.createPage(parent.id, "Source");
    const target = await s.createPage(parent.id, "Target");
    const before = await s.writePage(parent.id, "Body without persisted child references");
    const beforeRaw = await fs.readFile(
      path.join(s.resolve(parent.id), "index.md"),
      "utf8",
    );

    const result = await s.nestPageRef(
      source.id,
      target.id,
      parent.id,
      before.rev,
      null,
      null,
    );

    expect(result.removed).toBe(false);
    expect(result.parent.markdown).toBe(before.markdown);
    expect(result.parent.rev).not.toBe(before.rev);
    expect(result.parent.meta.structureWriteBarrier).toBe(true);
    await expect(s.readPage(parent.id)).resolves.toEqual(result.parent);
    await expect(
      fs.readFile(path.join(s.resolve(parent.id), "index.md"), "utf8"),
    ).resolves.not.toBe(beforeRaw);
    await expect(
      s.writePage(
        parent.id,
        `${before.markdown}\n\n[Stale source](/p/${source.id})`,
        before.rev,
        "me",
        undefined,
        before.markdown,
      ),
    ).rejects.toMatchObject({
      name: "RevConflictError",
      currentRev: result.parent.rev,
      expectedRev: before.rev,
    });

    const established = await s.writePage(
      parent.id,
      "Fresh body after nesting",
      result.parent.rev,
      "me",
      undefined,
      result.parent.markdown,
    );
    expect(established.meta.structureWriteBarrier).toBeUndefined();
    await s.updateMeta(parent.id, { title: "Renamed parent" });
    await expect(
      s.writePage(
        parent.id,
        "Fresh body after harmless metadata change",
        established.rev,
        "me",
        undefined,
        established.markdown,
      ),
    ).resolves.toMatchObject({
      markdown: "Fresh body after harmless metadata change",
      meta: { title: "Renamed parent" },
    });
    expect(findPlacement(s.getTree(), source.id)?.parentId).toBe(target.id);
  });

  it("validates the selected occurrence and removes all old-parent rows", async () => {
    const { s } = await tmpStore();
    const parent = await s.createPage(null, "Parent");
    const source = await s.createPage(parent.id, "Source");
    const target = await s.createPage(parent.id, "Target");
    const first = `[First label](/p/${source.id})`;
    const second = `[Second label](/p/${source.id})`;
    const current = await s.writePage(
      parent.id,
      `${first}\n\n${second}\n\n[Target](/p/${target.id})`,
    );

    const result = await s.nestPageRef(
      source.id,
      target.id,
      parent.id,
      current.rev,
      1,
      second,
    );

    expect(result.removed).toBe(true);
    expect(result.parent.markdown).toBe(
      `[Target](/p/${target.id})`,
    );
  });

  it("cleans an exact stale grandparent ref when the source is already nested", async () => {
    const { s, root } = await tmpStore();
    const parent = await s.createPage(null, "Parent");
    const target = await s.createPage(parent.id, "Target");
    const source = await s.createPage(target.id, "Source", {
      markdown: "Source body stays untouched",
    });
    const first = `[First stale label](/p/${source.id})`;
    const selected = `[Selected stale label](/p/${source.id})`;
    const targetRef = `[Target](/p/${target.id})`;
    const current = await s.writePage(
      parent.id,
      `${first}\n\n${selected}\n\n${targetRef}`,
    );
    const sourceBefore = await s.readPage(source.id);
    const targetBefore = await s.readPage(target.id);
    const sourceDir = s.resolve(source.id);

    const result = await s.nestPageRef(
      source.id,
      target.id,
      parent.id,
      current.rev,
      1,
      selected,
      "cleanup-test",
    );

    expect(result).toMatchObject({
      removed: true,
      moved: sourceBefore.meta,
      parent: {
        meta: {
          id: parent.id,
          updatedBy: "me",
          structureWriteBarrier: undefined,
        },
        markdown: `${first}\n\n${targetRef}`,
      },
    });
    expect(result.parent.rev).not.toBe(current.rev);
    await expect(s.readPage(parent.id)).resolves.toEqual(result.parent);
    await expect(s.readPage(source.id)).resolves.toEqual(sourceBefore);
    await expect(s.readPage(target.id)).resolves.toMatchObject({
      meta: { id: target.id, updatedBy: "me" },
      markdown: `[📄 Source](/p/${source.id})`,
    });
    expect((await s.readPage(target.id)).rev).toBe(targetBefore.rev);
    expect(s.resolve(source.id)).toBe(sourceDir);
    expect(findPlacement(s.getTree(), source.id)?.parentId).toBe(target.id);
    expect(findPlacement(s.getTree(), target.id)?.parentId).toBe(parent.id);
    expect(s.trashList()).toEqual([]);
    await expect(
      fs.stat(path.join(root, ".brain-move-intent.json")),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("cleans an exact stale tree-drop ref after the hierarchy move already committed", async () => {
    const { s } = await tmpStore();
    const parent = await s.createPage(null, "Parent");
    const target = await s.createPage(null, "External target");
    const source = await s.createPage(target.id, "Source");
    const sourceRef = `[Stale source](/p/${source.id})`;
    const current = await s.writePage(parent.id, sourceRef);

    const result = await s.nestPageRef(
      source.id,
      target.id,
      parent.id,
      current.rev,
      0,
      sourceRef,
      "tree-cleanup-test",
      "tree",
    );

    expect(result.removed).toBe(true);
    expect(result.parent.markdown).toBe("");
    expect(findPlacement(s.getTree(), source.id)?.parentId).toBe(target.id);
    await expect(s.readPage(target.id)).resolves.toMatchObject({
      markdown: `[📄 Source](/p/${source.id})`,
    });
    await expect(
      s.nestPageRef(
        source.id,
        target.id,
        parent.id,
        result.parent.rev,
        null,
        null,
        "tree-cleanup-test",
        "tree",
      ),
    ).rejects.toMatchObject({ name: "PageRefNestValidationError" });
  });

  it("keeps cleanup-only rev and exact-occurrence safeguards fail-closed", async () => {
    const { s, root } = await tmpStore();
    const parent = await s.createPage(null, "Parent");
    const target = await s.createPage(parent.id, "Target");
    const source = await s.createPage(target.id, "Source");
    const sourceRef = `[Source](/p/${source.id})`;
    const targetRef = `[Target](/p/${target.id})`;
    const current = await s.writePage(
      parent.id,
      `${sourceRef}\n\n${targetRef}`,
    );

    await expect(
      s.nestPageRef(
        source.id,
        target.id,
        parent.id,
        current.rev,
        0,
        `[Wrong](/p/${source.id})`,
      ),
    ).rejects.toMatchObject({ name: "PageRefNestValidationError" });
    await expect(
      s.nestPageRef(
        source.id,
        target.id,
        parent.id,
        current.rev,
        null,
        null,
      ),
    ).rejects.toMatchObject({ name: "PageRefNestValidationError" });
    await expect(s.readPage(parent.id)).resolves.toEqual(current);

    const concurrent = await s.writePage(
      parent.id,
      `Concurrent edit\n\n${sourceRef}\n\n${targetRef}`,
      current.rev,
    );
    await expect(
      s.nestPageRef(
        source.id,
        target.id,
        parent.id,
        current.rev,
        0,
        sourceRef,
      ),
    ).rejects.toMatchObject({
      name: "RevConflictError",
      currentRev: concurrent.rev,
      expectedRev: current.rev,
    });

    await expect(s.readPage(parent.id)).resolves.toEqual(concurrent);
    expect(findPlacement(s.getTree(), source.id)?.parentId).toBe(target.id);
    expect(s.trashList()).toEqual([]);
    await expect(
      fs.stat(path.join(root, ".brain-move-intent.json")),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("rejects a mismatched physical or synthesized page-ref selection", async () => {
    const { s, root } = await tmpStore();
    const parent = await s.createPage(null, "Parent");
    const source = await s.createPage(parent.id, "Source");
    const target = await s.createPage(parent.id, "Target");
    const current = await s.writePage(
      parent.id,
      `[Source](/p/${source.id})\n\n[Target](/p/${target.id})`,
    );

    await expect(
      s.nestPageRef(
        source.id,
        target.id,
        parent.id,
        current.rev,
        0,
        `[Wrong](/p/${source.id})`,
      ),
    ).rejects.toMatchObject({ name: "PageRefNestValidationError" });
    await expect(
      s.nestPageRef(
        source.id,
        target.id,
        parent.id,
        current.rev,
        null,
        null,
      ),
    ).rejects.toMatchObject({ name: "PageRefNestValidationError" });

    await expect(s.readPage(parent.id)).resolves.toEqual(current);
    expect(findPlacement(s.getTree(), source.id)?.parentId).toBe(parent.id);
    await expect(
      fs.stat(path.join(root, ".brain-move-intent.json")),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("rejects a synthesized arbitrary-tree move before changing body or hierarchy", async () => {
    const { s } = await tmpStore();
    const originalParent = await s.createPage(null, "Original parent");
    const source = await s.createPage(originalParent.id, "Source");
    const referenceOwner = await s.createPage(null, "Reference owner");
    const target = await s.createPage(null, "Target");
    const referenceBefore = await s.writePage(
      referenceOwner.id,
      "Body without a source reference",
    );
    const targetBefore = await s.readPage(target.id);

    await expect(
      s.nestPageRef(
        source.id,
        target.id,
        referenceOwner.id,
        referenceBefore.rev,
        null,
        null,
        "tree-synthesized-test",
        "tree",
      ),
    ).rejects.toMatchObject({ name: "PageRefNestValidationError" });

    await expect(s.readPage(referenceOwner.id)).resolves.toEqual(
      referenceBefore,
    );
    await expect(s.readPage(target.id)).resolves.toEqual(targetBefore);
    expect(findPlacement(s.getTree(), source.id)?.parentId).toBe(
      originalParent.id,
    );
  });

  it("rejects stale page-ref nesting before changing body or hierarchy", async () => {
    const { s } = await tmpStore();
    const parent = await s.createPage(null, "Parent");
    const source = await s.createPage(parent.id, "Source");
    const target = await s.createPage(parent.id, "Target");
    const linked = await s.writePage(
      parent.id,
      `[Source](/p/${source.id})\n\n[Target](/p/${target.id})`,
    );
    const concurrent = await s.writePage(
      parent.id,
      `Concurrent edit\n\n[Source](/p/${source.id})\n\n[Target](/p/${target.id})`,
      linked.rev,
    );

    await expect(
      s.nestPageRef(
        source.id,
        target.id,
        parent.id,
        linked.rev,
        0,
        `[Source](/p/${source.id})`,
      ),
    ).rejects.toMatchObject({
      name: "RevConflictError",
      currentRev: concurrent.rev,
      expectedRev: linked.rev,
    });

    await expect(s.readPage(parent.id)).resolves.toEqual(concurrent);
    expect(findPlacement(s.getTree(), source.id)?.parentId).toBe(parent.id);
    expect(findPlacement(s.getTree(), target.id)?.parentId).toBe(parent.id);
  });

  it("restores the parent body and metadata when page-ref nesting move fails", async () => {
    const { s } = await tmpStore();
    const parent = await s.createPage(null, "Parent");
    const source = await s.createPage(parent.id, "Source");
    const target = await s.createPage(parent.id, "Target");
    const original = await s.writePage(
      parent.id,
      `Before\n\n[Source](/p/${source.id})\n\n[Target](/p/${target.id})`,
    );
    const parentIndex = path.join(s.resolve(parent.id), "index.md");
    const originalRaw = await fs.readFile(parentIndex, "utf8");
    const originalSourceDir = s.resolve(source.id);
    const realRename = fs.rename.bind(fs);
    const rename = vi.spyOn(fs, "rename").mockImplementation(async (...args) => {
      if (String(args[0]) === originalSourceDir) {
        throw new Error("nest move failed");
      }
      return realRename(...args);
    });
    try {
      await expect(
        s.nestPageRef(
          source.id,
          target.id,
          parent.id,
          original.rev,
          0,
          `[Source](/p/${source.id})`,
        ),
      ).rejects.toThrow("nest move failed");
    } finally {
      rename.mockRestore();
    }

    expect(await fs.readFile(parentIndex, "utf8")).toBe(originalRaw);
    await expect(s.readPage(parent.id)).resolves.toEqual(original);
    expect(s.resolve(source.id)).toBe(originalSourceDir);
    expect(findPlacement(s.getTree(), source.id)?.parentId).toBe(parent.id);
    expect(findPlacement(s.getTree(), target.id)?.parentId).toBe(parent.id);
    expect(s.trashList()).toEqual([]);
  });

  it("rolls an arbitrary tree reference back to its real original parent without poisoning mutations", async () => {
    const { s } = await tmpStore();
    const originalParent = await s.createPage(null, "Original parent");
    const source = await s.createPage(originalParent.id, "Source");
    const referenceOwner = await s.createPage(null, "Reference owner");
    const target = await s.createPage(null, "Target");
    const sourceRef = `[Source](/p/${source.id})`;
    const current = await s.writePage(referenceOwner.id, sourceRef);
    const referenceBefore = await s.readPage(referenceOwner.id);
    const targetBefore = await s.readPage(target.id);
    const originalSourceDir = s.resolve(source.id);
    const realRename = fs.rename.bind(fs);
    const rename = vi.spyOn(fs, "rename").mockImplementation(async (...args) => {
      if (String(args[0]) === originalSourceDir) {
        throw new Error("tree move failed before rename");
      }
      return realRename(...args);
    });
    try {
      await expect(
        s.nestPageRef(
          source.id,
          target.id,
          referenceOwner.id,
          current.rev,
          0,
          sourceRef,
          "tree-rollback-test",
          "tree",
        ),
      ).rejects.toThrow("tree move failed before rename");
    } finally {
      rename.mockRestore();
    }

    expect(findPlacement(s.getTree(), source.id)?.parentId).toBe(
      originalParent.id,
    );
    await expect(s.readPage(referenceOwner.id)).resolves.toEqual(
      referenceBefore,
    );
    await expect(s.readPage(target.id)).resolves.toEqual(targetBefore);
    await expect(
      s.updateMeta(referenceOwner.id, { title: "Reference owner still writable" }),
    ).resolves.toMatchObject({ title: "Reference owner still writable" });
  });

  it("finishes stale-reference cleanup into the destination body after a crash", async () => {
    const { s, root } = await tmpStore();
    const referenceOwner = await s.createPage(null, "Reference owner");
    const target = await s.createPage(null, "Target");
    const source = await s.createPage(target.id, "Source");
    await s.writePage(target.id, "");
    const sourceRef = `[Stale source](/p/${source.id})`;
    const current = await s.writePage(referenceOwner.id, sourceRef);
    const targetIndex = path.join(s.resolve(target.id), "index.md");
    const restoreReconciliation = blockBoardIntentReconciliation(s);
    const realRename = fs.rename.bind(fs);
    let injected = false;
    const rename = vi.spyOn(fs, "rename").mockImplementation(async (...args) => {
      if (!injected && String(args[1]) === targetIndex) {
        injected = true;
        throw new Error("simulated stop before destination body write");
      }
      return realRename(...args);
    });
    try {
      await expect(
        s.nestPageRef(
          source.id,
          target.id,
          referenceOwner.id,
          current.rev,
          0,
          sourceRef,
          "cleanup-crash-test",
          "tree",
        ),
      ).rejects.toThrow("could not be reconciled");
    } finally {
      rename.mockRestore();
      restoreReconciliation();
    }

    expect(injected).toBe(true);
    await expect(
      fs.stat(path.join(root, ".brain-board-intent.json")),
    ).resolves.toBeDefined();

    const restarted = new Store(root);
    await restarted.init();
    await expect(restarted.readPage(referenceOwner.id)).resolves.toMatchObject({
      markdown: "",
    });
    await expect(restarted.readPage(target.id)).resolves.toMatchObject({
      markdown: `[📄 Source](/p/${source.id})`,
    });
    expect(findPlacement(restarted.getTree(), source.id)?.parentId).toBe(
      target.id,
    );
    await expect(
      fs.stat(path.join(root, ".brain-board-intent.json")),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("keeps Git snapshots behind page-ref reconciliation until one stable commit", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let rename: ReturnType<typeof vi.spyOn> | undefined;
    try {
      const { s, root } = await tmpStore();
      const parent = await s.createPage(null, "Parent");
      const source = await s.createPage(parent.id, "Source");
      const target = await s.createPage(parent.id, "Target");
      const original = await s.writePage(
        parent.id,
        `[Source](/p/${source.id})\n\n[Target](/p/${target.id})`,
      );
      await git(root, "init", "-q");
      const baselineHead = await commitAll(root, "baseline before page-ref nest");
      const parentIndex = path.join(s.resolve(parent.id), "index.md");
      const relativeParentIndex = path.relative(root, parentIndex);
      const baselineParentRaw = await fs.readFile(parentIndex, "utf8");
      const originalSourceDir = s.resolve(source.id);
      scheduleCommit(root);

      const realRename = fs.rename.bind(fs);
      let injected = false;
      rename = vi.spyOn(fs, "rename").mockImplementation(async (...args) => {
        if (!injected && String(args[0]) === originalSourceDir) {
          injected = true;
          await realRename(...args);
          await vi.advanceTimersByTimeAsync(5_000);
          expect((await git(root, "rev-parse", "HEAD")).trim()).toBe(
            baselineHead,
          );
          expect(await git(root, "show", `HEAD:${relativeParentIndex}`)).toBe(
            baselineParentRaw,
          );
          expect(
            await git(root, "ls-tree", "-r", "--name-only", "HEAD"),
          ).not.toContain(".brain-move-intent.json");
          throw new Error("simulated crash after directory rename");
        }
        return realRename(...args);
      });
      const result = await s.nestPageRef(
        source.id,
        target.id,
        parent.id,
        original.rev,
        0,
        `[Source](/p/${source.id})`,
      );

      expect(injected).toBe(true);
      expect(result.removed).toBe(true);
      expect(findPlacement(s.getTree(), source.id)?.parentId).toBe(target.id);
      expect(result.parent.markdown).toBe(`[Target](/p/${target.id})`);
      await expect(s.readPage(parent.id)).resolves.toEqual(result.parent);
      await expect(
        fs.stat(path.join(root, ".brain-move-intent.json")),
      ).rejects.toMatchObject({ code: "ENOENT" });

      await vi.advanceTimersByTimeAsync(5_000);
      const stableHead = await waitForHeadChange(root, baselineHead);
      expect(
        Number(
          (
            await git(
              root,
              "rev-list",
              "--count",
              `${baselineHead}..${stableHead}`,
            )
          ).trim(),
        ),
      ).toBe(1);
      expect(await git(root, "show", `${stableHead}:${relativeParentIndex}`)).toBe(
        await fs.readFile(parentIndex, "utf8"),
      );
      const relativeMovedIndex = path.relative(
        root,
        path.join(s.resolve(source.id), "index.md"),
      );
      expect(
        await git(root, "ls-tree", "-r", "--name-only", stableHead),
      ).toContain(relativeMovedIndex);
      expect(
        await git(root, "ls-tree", "-r", "--name-only", stableHead),
      ).not.toContain(".brain-move-intent.json");
    } finally {
      rename?.mockRestore();
      vi.useRealTimers();
    }
  });

  it("keeps cleanup-only parent replacement behind the Git snapshot barrier", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let rename: ReturnType<typeof vi.spyOn> | undefined;
    try {
      const { s, root } = await tmpStore();
      const parent = await s.createPage(null, "Parent");
      const target = await s.createPage(parent.id, "Target");
      const source = await s.createPage(target.id, "Source");
      const sourceRef = `[Source](/p/${source.id})`;
      const targetRef = `[Target](/p/${target.id})`;
      const original = await s.writePage(
        parent.id,
        `${sourceRef}\n\n${targetRef}`,
      );
      const parentIndex = path.join(s.resolve(parent.id), "index.md");
      const relativeParentIndex = path.relative(root, parentIndex);
      const originalParentRaw = await fs.readFile(parentIndex, "utf8");
      const sourceDir = s.resolve(source.id);
      await git(root, "init", "-q");
      const baselineHead = await commitAll(
        root,
        "baseline before stale page-ref cleanup",
      );
      scheduleCommit(root);

      const realRename = fs.rename.bind(fs);
      let observedBarrier = false;
      rename = vi.spyOn(fs, "rename").mockImplementation(async (...args) => {
        if (
          !observedBarrier &&
          path.dirname(String(args[0])) === path.dirname(parentIndex) &&
          path.basename(String(args[0])).startsWith(".tmp-") &&
          String(args[1]) === parentIndex
        ) {
          observedBarrier = true;
          await vi.advanceTimersByTimeAsync(5_000);
          expect((await git(root, "rev-parse", "HEAD")).trim()).toBe(
            baselineHead,
          );
          expect(await git(root, "show", `HEAD:${relativeParentIndex}`)).toBe(
            originalParentRaw,
          );
        }
        return realRename(...args);
      });

      const result = await s.nestPageRef(
        source.id,
        target.id,
        parent.id,
        original.rev,
        0,
        sourceRef,
      );

      expect(observedBarrier).toBe(true);
      expect(result.parent.markdown).toBe(targetRef);
      expect(s.resolve(source.id)).toBe(sourceDir);
      expect(findPlacement(s.getTree(), source.id)?.parentId).toBe(target.id);
      await expect(
        fs.stat(path.join(root, ".brain-move-intent.json")),
      ).rejects.toMatchObject({ code: "ENOENT" });

      await vi.advanceTimersByTimeAsync(5_000);
      const stableHead = await waitForHeadChange(root, baselineHead);
      expect(
        Number(
          (
            await git(
              root,
              "rev-list",
              "--count",
              `${baselineHead}..${stableHead}`,
            )
          ).trim(),
        ),
      ).toBe(1);
      expect(await git(root, "show", `${stableHead}:${relativeParentIndex}`)).toBe(
        await fs.readFile(parentIndex, "utf8"),
      );
      expect(
        await git(root, "ls-tree", "-r", "--name-only", stableHead),
      ).not.toContain(".brain-move-intent.json");
    } finally {
      rename?.mockRestore();
      vi.useRealTimers();
    }
  });

  it("rolls an intent-only synthesized nesting back on restart", async () => {
    const { s, root } = await tmpStore();
    const parent = await s.createPage(null, "Parent", {
      markdown: "Parent body stays byte-identical",
    });
    const source = await s.createPage(parent.id, "Source");
    const target = await s.createPage(parent.id, "Target");
    const before = await s.writePage(parent.id, "Parent body stays byte-identical");
    const beforeRaw = await fs.readFile(
      path.join(s.resolve(parent.id), "index.md"),
      "utf8",
    );
    const originalSourceDir = s.resolve(source.id);
    const restoreReconciliation = blockMoveIntentReconciliation(s);
    const realRename = fs.rename.bind(fs);
    const rename = vi.spyOn(fs, "rename").mockImplementation(async (...args) => {
      if (String(args[0]) === originalSourceDir) {
        throw new Error("simulated stop before child rename");
      }
      return realRename(...args);
    });
    try {
      await expect(
        s.nestPageRef(
          source.id,
          target.id,
          parent.id,
          before.rev,
          null,
          null,
        ),
      ).rejects.toThrow("move state could not be reconciled");
    } finally {
      rename.mockRestore();
      restoreReconciliation();
    }

    await expect(
      fs.stat(path.join(root, ".brain-move-intent.json")),
    ).resolves.toBeDefined();
    const restarted = new Store(root);
    await restarted.init();
    expect(findPlacement(restarted.getTree(), source.id)?.parentId).toBe(
      parent.id,
    );
    await expect(restarted.readPage(parent.id)).resolves.toEqual(before);
    await expect(
      fs.readFile(path.join(restarted.resolve(parent.id), "index.md"), "utf8"),
    ).resolves.toBe(beforeRaw);
    await expect(
      fs.stat(path.join(root, ".brain-move-intent.json")),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("holds the Git barrier after poisoned nesting until restart recovery", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let rename: ReturnType<typeof vi.spyOn> | undefined;
    let restoreReconciliation: (() => void) | undefined;
    try {
      const { s, root } = await tmpStore();
      const parent = await s.createPage(null, "Parent", {
        markdown: "Stable parent body",
      });
      const source = await s.createPage(parent.id, "Source");
      const target = await s.createPage(parent.id, "Target");
      const before = await s.writePage(parent.id, "Stable parent body");
      const parentIndex = path.join(s.resolve(parent.id), "index.md");
      const relativeParentIndex = path.relative(root, parentIndex);
      const beforeRaw = await fs.readFile(parentIndex, "utf8");
      await git(root, "init", "-q");
      const baselineHead = await commitAll(
        root,
        "baseline before poisoned page-ref nest",
      );
      scheduleCommit(root);

      restoreReconciliation = blockMoveIntentReconciliation(s);
      const originalSourceDir = s.resolve(source.id);
      const realRename = fs.rename.bind(fs);
      rename = vi.spyOn(fs, "rename").mockImplementation(async (...args) => {
        if (String(args[0]) === originalSourceDir) {
          throw new Error("simulated stop before child rename");
        }
        return realRename(...args);
      });
      await expect(
        s.nestPageRef(
          source.id,
          target.id,
          parent.id,
          before.rev,
          null,
          null,
        ),
      ).rejects.toThrow("move state could not be reconciled");

      await vi.advanceTimersByTimeAsync(5_000);
      expect((await git(root, "rev-parse", "HEAD")).trim()).toBe(baselineHead);
      expect(await git(root, "show", `HEAD:${relativeParentIndex}`)).toBe(
        beforeRaw,
      );
      expect(
        await git(root, "ls-tree", "-r", "--name-only", "HEAD"),
      ).not.toContain(".brain-move-intent.json");
      await expect(
        fs.stat(path.join(root, ".brain-move-intent.json")),
      ).resolves.toBeDefined();

      rename.mockRestore();
      rename = undefined;
      restoreReconciliation();
      restoreReconciliation = undefined;
      const restarted = new Store(root);
      await restarted.init();
      expect(findPlacement(restarted.getTree(), source.id)?.parentId).toBe(
        parent.id,
      );
      await expect(restarted.readPage(parent.id)).resolves.toEqual(before);
      await expect(
        fs.stat(path.join(root, ".brain-move-intent.json")),
      ).rejects.toMatchObject({ code: "ENOENT" });

      const recovered = await restarted.writePage(
        parent.id,
        "Write after restart recovery",
        before.rev,
      );
      await vi.advanceTimersByTimeAsync(5_000);
      const recoveredHead = await waitForHeadChange(root, baselineHead);
      expect(
        await git(root, "show", `${recoveredHead}:${relativeParentIndex}`),
      ).toBe(await fs.readFile(parentIndex, "utf8"));
      expect(recovered.markdown).toBe("Write after restart recovery");
      expect(
        await git(root, "ls-tree", "-r", "--name-only", recoveredHead),
      ).not.toContain(".brain-move-intent.json");
    } finally {
      rename?.mockRestore();
      restoreReconciliation?.();
      vi.useRealTimers();
    }
  });

  it("finishes child and parent after restart between rename and parent write", async () => {
    const { s, root } = await tmpStore();
    const parent = await s.createPage(null, "Parent");
    const source = await s.createPage(parent.id, "Source");
    const target = await s.createPage(parent.id, "Target");
    const sourceRef = `[Source](/p/${source.id})`;
    const targetRef = `[Target](/p/${target.id})`;
    const before = await s.writePage(
      parent.id,
      `${sourceRef}\n\n${targetRef}`,
    );
    const originalSourceDir = s.resolve(source.id);
    const restoreReconciliation = blockMoveIntentReconciliation(s);
    const realRename = fs.rename.bind(fs);
    let injected = false;
    const rename = vi.spyOn(fs, "rename").mockImplementation(async (...args) => {
      if (!injected && String(args[0]) === originalSourceDir) {
        injected = true;
        await realRename(...args);
        throw new Error("simulated stop after child rename");
      }
      return realRename(...args);
    });
    try {
      await expect(
        s.nestPageRef(
          source.id,
          target.id,
          parent.id,
          before.rev,
          0,
          sourceRef,
        ),
      ).rejects.toThrow("move state could not be reconciled");
    } finally {
      rename.mockRestore();
      restoreReconciliation();
    }

    expect(injected).toBe(true);
    // The child rename committed, but the parent write had not started.
    await expect(fs.readFile(path.join(s.resolve(parent.id), "index.md"), "utf8"))
      .resolves.toContain(sourceRef);
    const restarted = new Store(root);
    await restarted.init();
    expect(findPlacement(restarted.getTree(), source.id)?.parentId).toBe(
      target.id,
    );
    await expect(restarted.readPage(parent.id)).resolves.toMatchObject({
      markdown: targetRef,
    });
    await expect(
      fs.stat(path.join(root, ".brain-move-intent.json")),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("idempotently clears a fully written nesting intent on restart", async () => {
    const { s, root } = await tmpStore();
    const parent = await s.createPage(null, "Parent");
    const source = await s.createPage(parent.id, "Source");
    const target = await s.createPage(parent.id, "Target");
    const sourceRef = `[Source](/p/${source.id})`;
    const targetRef = `[Target](/p/${target.id})`;
    const before = await s.writePage(
      parent.id,
      `${sourceRef}\n\n${targetRef}`,
    );
    const intentPath = path.join(root, ".brain-move-intent.json");
    const restoreReconciliation = blockMoveIntentReconciliation(s);
    const realRm = fs.rm.bind(fs);
    let injected = false;
    const rm = vi.spyOn(fs, "rm").mockImplementation(async (...args) => {
      if (!injected && String(args[0]) === intentPath) {
        injected = true;
        throw new Error("simulated stop before intent clear");
      }
      return realRm(...args);
    });
    try {
      await expect(
        s.nestPageRef(
          source.id,
          target.id,
          parent.id,
          before.rev,
          0,
          sourceRef,
        ),
      ).rejects.toThrow("move state could not be reconciled");
    } finally {
      rm.mockRestore();
      restoreReconciliation();
    }

    expect(injected).toBe(true);
    await expect(fs.stat(intentPath)).resolves.toBeDefined();
    const restarted = new Store(root);
    await restarted.init();
    expect(findPlacement(restarted.getTree(), source.id)?.parentId).toBe(
      target.id,
    );
    await expect(restarted.readPage(parent.id)).resolves.toMatchObject({
      markdown: targetRef,
    });
    await expect(fs.stat(intentPath)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("rejects a move that would introduce nested public roots before filesystem access", async () => {
    const { s } = await tmpStore();
    const source = await s.createPage(null, "Source");
    const movingRoot = await s.createPage(source.id, "Moving public root");
    const destination = await s.createPage(null, "Destination", {
      markdown: "Destination body",
    });
    await s.updateMeta(movingRoot.id, {
      public: true,
      shareExpiresAt: "malformed-deadline",
    });
    await s.updateMeta(destination.id, {
      public: true,
      shareExpiresAt: "2020-01-01T00:00:00.000Z",
    });
    const originalDir = s.resolve(source.id);
    const readFile = vi.spyOn(fs, "readFile");
    try {
      await expect(s.movePage(source.id, destination.id)).rejects.toThrow(
        "public share roots cannot overlap",
      );
      expect(readFile).not.toHaveBeenCalled();
    } finally {
      readFile.mockRestore();
    }

    expect(s.resolve(source.id)).toBe(originalDir);
    expect(findPlacement(s.getTree(), source.id)?.parentId).toBeNull();
    await expect(s.readPage(destination.id)).resolves.toMatchObject({
      markdown: "Destination body",
    });
  });

  it("allows unrelated moves and movement within the same legacy public root", async () => {
    const { s } = await tmpStore();
    const sharedAncestor = await s.createPage(null, "Shared ancestor");
    const left = await s.createPage(sharedAncestor.id, "Left");
    const right = await s.createPage(sharedAncestor.id, "Right");
    const legacyNestedRoot = await s.createPage(left.id, "Legacy nested root");
    const privateLeaf = await s.createPage(left.id, "Private leaf");
    const unrelatedPublic = await s.createPage(null, "Unrelated public");
    const privateDestination = await s.createPage(null, "Private destination");
    await s.updateMeta(sharedAncestor.id, { public: true });
    await s.updateMeta(legacyNestedRoot.id, { public: true });
    await s.updateMeta(unrelatedPublic.id, { public: true });

    await expect(
      s.movePage(legacyNestedRoot.id, right.id),
    ).resolves.toMatchObject({ id: legacyNestedRoot.id });
    await expect(
      s.movePage(legacyNestedRoot.id, null),
    ).resolves.toMatchObject({ id: legacyNestedRoot.id });
    await expect(s.movePage(privateLeaf.id, right.id)).resolves.toMatchObject({
      id: privateLeaf.id,
    });
    await expect(
      s.movePage(unrelatedPublic.id, privateDestination.id),
    ).resolves.toMatchObject({ id: unrelatedPublic.id });
  });

  it("moves under a page and appends one visible destination page ref", async () => {
    const { s } = await tmpStore();
    const origin = await s.createPage(null, "Origin");
    const destination = await s.createPage(null, "Destination", {
      markdown: "Destination notes",
    });
    const child = await s.createPage(origin.id, "Child", {
      icon: "🧩",
      markdown: "Child body",
    });

    await s.movePage(child.id, destination.id);

    expect(findPlacement(s.getTree(), child.id)?.parentId).toBe(destination.id);
    await expect(s.readPage(child.id)).resolves.toMatchObject({
      markdown: "Child body",
    });
    const destinationAfter = await s.readPage(destination.id);
    expect(destinationAfter.markdown).toBe(
      `Destination notes\n\n[🧩 Child](/p/${child.id})`,
    );
    expect(
      standalonePageRefOccurrences(destinationAfter.markdown, child.id),
    ).toHaveLength(1);
  });

  it("appends the moved source when the destination references another child", async () => {
    const { s } = await tmpStore();
    const destination = await s.createPage(null, "Destination");
    const existingChild = await s.createPage(destination.id, "Existing child");
    const moving = await s.createPage(null, "Moving", { icon: "🚚" });
    const existingRef = `[Existing child](/p/${existingChild.id})`;
    const before = await s.writePage(destination.id, existingRef);

    await s.movePage(moving.id, destination.id);

    expect(findPlacement(s.getTree(), moving.id)?.parentId).toBe(destination.id);
    const after = await s.readPage(destination.id);
    expect(after.markdown).toBe(
      `${before.markdown}\n\n[🚚 Moving](/p/${moving.id})`,
    );
    expect(
      standalonePageRefOccurrences(after.markdown, existingChild.id),
    ).toHaveLength(1);
    expect(
      standalonePageRefOccurrences(after.markdown, moving.id),
    ).toHaveLength(1);
  });

  it("preserves a destination body byte-for-byte when it already has refs", async () => {
    const { s } = await tmpStore();
    const origin = await s.createPage(null, "Origin");
    const destination = await s.createPage(null, "Destination");
    const child = await s.createPage(origin.id, "Child");
    const existing = `[First](/p/${child.id})\n\n[Second](/p/${child.id})\n`;
    const before = await s.writePage(destination.id, existing);

    await s.movePage(child.id, destination.id);

    const after = await s.readPage(destination.id);
    expect(after.markdown).toBe(existing.trimEnd());
    expect(after.rev).toBe(before.rev);
    expect(
      standalonePageRefOccurrences(after.markdown, child.id),
    ).toHaveLength(2);
  });

  it("leaves bodies alone for a reorder and takes the reference out when the page leaves", async () => {
    const { s } = await tmpStore();
    const parent = await s.createPage(null, "Parent", {
      markdown: "Parent body",
    });
    const first = await s.createPage(parent.id, "First", {
      markdown: "First body",
    });
    const moving = await s.createPage(parent.id, "Moving", {
      markdown: "Moving body",
    });
    const parentBefore = await s.readPage(parent.id);

    await s.movePage(moving.id, parent.id, first.id);
    await expect(s.readPage(parent.id)).resolves.toMatchObject({
      markdown: parentBefore.markdown,
      rev: parentBefore.rev,
    });
    await expect(s.readPage(moving.id)).resolves.toMatchObject({
      markdown: "Moving body",
    });

    await s.movePage(moving.id, null);
    const withoutMoving = `Parent body\n\n[📄 First](/p/${first.id})`;
    await expect(s.readPage(parent.id)).resolves.toMatchObject({ markdown: withoutMoving });
    await expect(s.readPage(moving.id)).resolves.toMatchObject({
      markdown: "Moving body",
    });

    await s.movePage(moving.id, parent.id);
    const afterFirstReparent = await s.readPage(parent.id);
    expect(
      standalonePageRefOccurrences(afterFirstReparent.markdown, moving.id),
    ).toHaveLength(1);

    // The line the move wrote stops being true the moment the page leaves, so
    // the same operation takes it back out and the prose around it is exactly
    // where it was before any of this started.
    await s.movePage(moving.id, null);
    const afterLeaving = await s.readPage(parent.id);
    expect(
      standalonePageRefOccurrences(afterLeaving.markdown, moving.id),
    ).toHaveLength(0);
    expect(afterLeaving.markdown).toBe(withoutMoving);

    // Coming back writes one reference, not a second one.
    await s.movePage(moving.id, parent.id);
    const afterReturn = await s.readPage(parent.id);
    expect(
      standalonePageRefOccurrences(afterReturn.markdown, moving.id),
    ).toHaveLength(1);
  });

  it("takes only the structural reference out, never a sentence", async () => {
    const { s } = await tmpStore();
    const parent = await s.createPage(null, "Field Guide");
    const moving = await s.createPage(parent.id, "Tomato Trial Rows");
    const staying = await s.createPage(parent.id, "Other Child");
    const body = [
      "## Beds & Borders",
      `[Tomato Trial Rows](/p/${moving.id})`,
      `[Other Child](/p/${staying.id})`,
      "## Notes",
      `The brief for [Tomato Trial Rows](/p/${moving.id}) was written in March.`,
      "Tail prose stays in place.",
    ].join("\n\n");
    const current = await s.readPage(parent.id);
    await s.writePage(parent.id, body, current.rev);

    const moved = await s.movePageWithBodyReport(moving.id, null);
    expect(moved.unlinkedFrom).toBe(parent.id);

    const after = await s.readPage(parent.id);
    // The standalone line under the heading is gone: it claimed a structure
    // that stopped being true.
    expect(
      standalonePageRefOccurrences(after.markdown, moving.id),
    ).toHaveLength(0);
    // The same page id inside a sentence is prose. The sentence is intact,
    // word for word, and so is everything around it.
    expect(after.markdown).toContain(
      `The brief for [Tomato Trial Rows](/p/${moving.id}) was written in March.`,
    );
    expect(after.markdown).toContain("## Beds & Borders");
    expect(after.markdown).toContain("## Notes");
    expect(after.markdown).toContain("Tail prose stays in place.");
    expect(after.markdown).toContain(`[Other Child](/p/${staying.id})`);
    expect(findPlacement(s.getTree(), moving.id)?.parentId).toBe(null);
  });

  it("takes every standalone reference out, and reports nothing when there was none", async () => {
    const { s } = await tmpStore();
    const parent = await s.createPage(null, "Parent");
    const destination = await s.createPage(null, "Destination");
    const moving = await s.createPage(parent.id, "Moving");
    const listed = [
      "Intro",
      `[Moving](/p/${moving.id})`,
      "## Again",
      `[Moving](/p/${moving.id})`,
      "Outro",
    ].join("\n\n");
    const current = await s.readPage(parent.id);
    await s.writePage(parent.id, listed, current.rev);

    const moved = await s.movePageWithBodyReport(moving.id, destination.id);
    expect(moved.unlinkedFrom).toBe(parent.id);
    expect(
      standalonePageRefOccurrences(
        (await s.readPage(parent.id)).markdown,
        moving.id,
      ),
    ).toHaveLength(0);
    expect((await s.readPage(parent.id)).markdown).toBe("Intro\n\n## Again\n\nOutro");
    // The destination gained the block in the same operation.
    expect(
      standalonePageRefOccurrences(
        (await s.readPage(destination.id)).markdown,
        moving.id,
      ),
    ).toHaveLength(1);

    // A manually removed row has nothing left for the move to sweep.
    const grandchild = await s.createPage(moving.id, "Grandchild");
    await s.writePage(moving.id, "");
    const back = await s.movePageWithBodyReport(grandchild.id, null);
    expect(back.unlinkedFrom).toBe(null);
  });

  it("validates the numbered row past a foreign directive and sweeps all old-parent rows", async () => {
    // `:::toggle{title="T"}` came in through MCP write_page. The editor turns
    // it into literal prose and hoists its body, so the `[Source]` inside it
    // is row 0 and the one at the tail is row 1. The Store once parsed the
    // directive as one opaque block, called the tail row 0, and took the
    // tail off the disk when the reader dragged the first row — with a
    // fingerprint from the same wrong list agreeing all the way.
    const { s } = await tmpStore();
    const parent = await s.createPage(null, "Parent");
    const source = await s.createPage(parent.id, "Source");
    const target = await s.createPage(parent.id, "Target");
    const row = `[Source](/p/${source.id})`;
    const body = [
      "Intro",
      `:::toggle{title="T"}\n${row}\n:::`,
      `[Target](/p/${target.id})`,
      row,
    ].join("\n\n");
    const current = await s.writePage(parent.id, body);
    expect(standalonePageRefOccurrences(body, source.id)).toEqual([row, row]);

    await s.nestPageRef(source.id, target.id, parent.id, current.rev, 0, row);

    const after = await s.readPage(parent.id);
    expect(after.markdown).toBe(
      [
        "Intro",
        ':::toggle{title="T"}\n:::',
        `[Target](/p/${target.id})`,
      ].join("\n\n"),
    );
    expect(findPlacement(s.getTree(), source.id)?.parentId).toBe(target.id);
  });

  it("sweeps only exact page rows: a link with a fragment, a query or a slash is prose", async () => {
    const { s } = await tmpStore();
    const parent = await s.createPage(null, "Parent");
    const moving = await s.createPage(parent.id, "Moving");
    const prose = [
      `[Раздел](/p/${moving.id}#section)`,
      `[Поиск](/p/${moving.id}?q=1)`,
      `[Слэш](/p/${moving.id}/)`,
    ];
    const body = ["Intro", `[Moving](/p/${moving.id})`, ...prose, "Tail"].join(
      "\n\n",
    );
    await s.writePage(parent.id, body, (await s.readPage(parent.id)).rev);

    const moved = await s.movePageWithBodyReport(moving.id, null);
    expect(moved.unlinkedFrom).toBe(parent.id);
    expect((await s.readPage(parent.id)).markdown).toBe(
      ["Intro", ...prose, "Tail"].join("\n\n"),
    );
  });

  it("does not add a row to a body that already mentions the page in a sentence", async () => {
    // One rule for "already linked", the derived tail's: a mention anywhere.
    // The tail hides such a child and the editor refuses to file it, so a
    // move adding a second reference left the reader with a row they never
    // wrote and no row to take back.
    const { s } = await tmpStore();
    const parent = await s.createPage(null, "Parent");
    const destination = await s.createPage(null, "Destination");
    const moving = await s.createPage(parent.id, "Moving");
    const destinationBody = `See [Moving](/p/${moving.id}) for the brief.`;
    await s.writePage(
      destination.id,
      destinationBody,
      (await s.readPage(destination.id)).rev,
    );
    await s.writePage(
      parent.id,
      `[Moving](/p/${moving.id})`,
      (await s.readPage(parent.id)).rev,
    );

    const moved = await s.movePageWithBodyReport(moving.id, destination.id);
    expect(moved.unlinkedFrom).toBe(parent.id);
    expect((await s.readPage(destination.id)).markdown).toBe(destinationBody);
    expect(findPlacement(s.getTree(), moving.id)?.parentId).toBe(destination.id);
  });

  it("appends the row at the top level, after what the destination left open", async () => {
    const { s } = await tmpStore();
    const fenced = await s.createPage(null, "Fenced", {
      markdown: "Intro\n\n```js\nconst x = 1;",
    });
    const columns = await s.createPage(null, "Columns", {
      markdown: "::::cols\n:::col\n## Left\n\n[Other](/p/other)",
    });
    const first = await s.createPage(null, "First");
    const second = await s.createPage(null, "Second");

    await s.movePage(first.id, fenced.id);
    expect((await s.readPage(fenced.id)).markdown).toBe(
      `Intro\n\n\`\`\`js\nconst x = 1;\n\`\`\`\n\n[📄 First](/p/${first.id})`,
    );

    await s.movePage(second.id, columns.id);
    expect((await s.readPage(columns.id)).markdown).toBe(
      `::::cols\n:::col\n## Left\n\n[Other](/p/other)\n:::\n::::\n\n[📄 Second](/p/${second.id})`,
    );
  });

  it("stamps both rewritten bodies with who asked for the move", async () => {
    const { s } = await tmpStore();
    const parent = await s.createPage(null, "Parent");
    const destination = await s.createPage(null, "Destination");
    const moving = await s.createPage(parent.id, "Moving");
    const seed = await s.readPage(parent.id);
    await s.writePage(
      parent.id,
      ["Intro", `[Moving](/p/${moving.id})`].join("\n\n"),
      seed.rev,
    );

    // Claude moved it through MCP: the old parent lost a paragraph and the
    // new one gained one, and both say so. The moved page itself is not
    // restamped — its body did not change.
    await s.movePageWithBodyReport(
      moving.id,
      destination.id,
      null,
      undefined,
      "claude",
    );
    expect((await s.readPage(parent.id)).meta.updatedBy).toBe("claude");
    expect((await s.readPage(destination.id)).meta.updatedBy).toBe("claude");
    expect(s.getTree().find((n) => n.id === parent.id)?.updatedBy).toBe(
      "claude",
    );

    // A human's move, the default, stamps the same two bodies with "me".
    await s.movePageWithBodyReport(moving.id, parent.id);
    expect((await s.readPage(parent.id)).meta.updatedBy).toBe("me");
    expect((await s.readPage(destination.id)).meta.updatedBy).toBe("me");
  });

  it("leaves the old parent's document untouched when the move fails", async () => {
    const { s, root } = await tmpStore();
    const parent = await s.createPage(null, "Parent");
    const destination = await s.createPage(null, "Destination");
    const moving = await s.createPage(parent.id, "Moving");
    const body = ["Intro", `[Moving](/p/${moving.id})`, "Outro"].join("\n\n");
    const seedRev = (await s.readPage(parent.id)).rev;
    await s.writePage(parent.id, body, seedRev);
    const parentBefore = await s.readPage(parent.id);

    const movingDir = s.resolve(moving.id);
    const realRename = fs.rename.bind(fs);
    const rename = vi.spyOn(fs, "rename").mockImplementation(async (...args) => {
      if (String(args[0]) === movingDir) {
        throw new Error("rename refused");
      }
      return realRename(...args);
    });
    try {
      await expect(s.movePage(moving.id, destination.id)).rejects.toThrow(
        "rename refused",
      );
    } finally {
      rename.mockRestore();
    }

    // Both surfaces are exactly as they were: the hierarchy and the document.
    expect(findPlacement(s.getTree(), moving.id)?.parentId).toBe(parent.id);
    await expect(s.readPage(parent.id)).resolves.toMatchObject({
      markdown: parentBefore.markdown,
      rev: parentBefore.rev,
    });
    expect(
      standalonePageRefOccurrences(
        (await s.readPage(destination.id)).markdown,
        moving.id,
      ),
    ).toHaveLength(0);
    await expect(
      fs.stat(path.join(root, ".brain-move-intent.json")),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("finishes the old parent's body after a recoverable write failure", async () => {
    const { s, root } = await tmpStore();
    const parent = await s.createPage(null, "Parent");
    const moving = await s.createPage(parent.id, "Moving");
    const body = ["Intro", `[Moving](/p/${moving.id})`, "Outro"].join("\n\n");
    const seedRev = (await s.readPage(parent.id)).rev;
    await s.writePage(parent.id, body, seedRev);

    const parentIndex = path.join(s.resolve(parent.id), "index.md");
    const realRename = fs.rename.bind(fs);
    let injected = false;
    const rename = vi.spyOn(fs, "rename").mockImplementation(async (...args) => {
      if (
        !injected &&
        path.basename(String(args[0])).startsWith(".tmp-") &&
        String(args[1]) === parentIndex
      ) {
        injected = true;
        throw new Error("origin write failed once");
      }
      return realRename(...args);
    });
    try {
      await expect(s.movePage(moving.id, null)).resolves.toMatchObject({
        id: moving.id,
      });
    } finally {
      rename.mockRestore();
    }

    expect(injected).toBe(true);
    expect(findPlacement(s.getTree(), moving.id)?.parentId).toBe(null);
    expect(
      standalonePageRefOccurrences(
        (await s.readPage(parent.id)).markdown,
        moving.id,
      ),
    ).toHaveLength(0);
    await expect(
      fs.stat(path.join(root, ".brain-move-intent.json")),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("finishes destination body persistence after a recoverable write failure", async () => {
    const { s, root } = await tmpStore();
    const origin = await s.createPage(null, "Origin");
    const destination = await s.createPage(null, "Destination", {
      markdown: "Destination body",
    });
    const child = await s.createPage(origin.id, "Child");
    const destinationIndex = path.join(s.resolve(destination.id), "index.md");
    const realRename = fs.rename.bind(fs);
    let injected = false;
    const rename = vi.spyOn(fs, "rename").mockImplementation(async (...args) => {
      if (
        !injected &&
        path.basename(String(args[0])).startsWith(".tmp-") &&
        String(args[1]) === destinationIndex
      ) {
        injected = true;
        throw new Error("destination write failed once");
      }
      return realRename(...args);
    });
    try {
      await expect(s.movePage(child.id, destination.id)).resolves.toMatchObject({
        id: child.id,
      });
    } finally {
      rename.mockRestore();
    }

    expect(injected).toBe(true);
    expect(findPlacement(s.getTree(), child.id)?.parentId).toBe(destination.id);
    expect(
      standalonePageRefOccurrences(
        (await s.readPage(destination.id)).markdown,
        child.id,
      ),
    ).toHaveLength(1);
    await expect(
      fs.stat(path.join(root, ".brain-move-intent.json")),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("leaves hierarchy unchanged when the directory move rename fails", async () => {
    const { s } = await tmpStore();
    const p1 = await s.createPage(null, "P1");
    const p2 = await s.createPage(null, "P2", { markdown: "P2 body" });
    const child = await s.createPage(p1.id, "Child", { markdown: "safe" });
    const originalDir = s.resolve(child.id);
    const destinationBefore = await s.readPage(p2.id);
    const realRename = fs.rename.bind(fs);
    const rename = vi.spyOn(fs, "rename").mockImplementation(async (...args) => {
      if (String(args[0]) === originalDir) throw new Error("move rename failed");
      return realRename(...args);
    });
    try {
      await expect(s.movePage(child.id, p2.id)).rejects.toThrow(
        "move rename failed",
      );
    } finally {
      rename.mockRestore();
    }

    expect(s.resolve(child.id)).toBe(originalDir);
    expect(s.getTree().find((node) => node.id === p1.id)?.children[0]?.id).toBe(
      child.id,
    );
    expect((await s.readPage(child.id)).markdown).toBe("safe");
    await expect(s.readPage(p2.id)).resolves.toMatchObject({
      markdown: destinationBefore.markdown,
      rev: destinationBefore.rev,
    });
  });

  it("reconciles a crash after cross-parent rename on Store restart", async () => {
    const { s, root } = await tmpStore();
    const p1 = await s.createPage(null, "P1");
    const p2 = await s.createPage(null, "P2");
    const next = await s.createPage(p2.id, "Next");
    const child = await s.createPage(p1.id, "Child", { markdown: "safe" });
    const originalDir = s.resolve(child.id);
    const restoreReconciliation = blockMoveIntentReconciliation(s);
    const realRename = fs.rename.bind(fs);
    let injected = false;
    const rename = vi.spyOn(fs, "rename").mockImplementation(async (...args) => {
      if (!injected && String(args[0]) === originalDir) {
        injected = true;
        await realRename(...args);
        throw new Error("simulated crash after directory rename");
      }
      return realRename(...args);
    });
    try {
      await expect(s.movePage(child.id, p2.id, next.id)).rejects.toThrow(
        "page bodies could not be reconciled",
      );
    } finally {
      rename.mockRestore();
      restoreReconciliation();
    }
    expect(injected).toBe(true);
    await expect(
      fs.stat(path.join(root, ".brain-move-intent.json")),
    ).resolves.toBeDefined();

    const restarted = new Store(root);
    await restarted.init();
    expect(
      restarted.getTree().find((node) => node.id === p1.id)?.children,
    ).toHaveLength(0);
    expect(
      restarted
        .getTree()
        .find((node) => node.id === p2.id)
        ?.children.map((node) => node.id),
    ).toEqual([child.id, next.id]);
    expect((await restarted.readPage(child.id)).markdown).toBe("safe");
    expect(
      standalonePageRefOccurrences(
        (await restarted.readPage(p2.id)).markdown,
        child.id,
      ),
    ).toHaveLength(1);
    await expect(
      fs.stat(path.join(root, ".brain-move-intent.json")),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("waits for the writer that was active when the stable reader arrived", async () => {
    const { s } = await tmpStore();
    const page = await s.createPage(null, "Shared");
    const indexPath = path.join(s.resolve(page.id), "index.md");
    const realReadFile = fs.readFile.bind(fs);
    let releaseRead!: () => void;
    const readGate = new Promise<void>((resolve) => {
      releaseRead = resolve;
    });
    let markReadStarted!: () => void;
    const readStarted = new Promise<void>((resolve) => {
      markReadStarted = resolve;
    });
    let blocked = false;
    const readFile = vi.spyOn(fs, "readFile").mockImplementation(
      async (...args) => {
        if (!blocked && String(args[0]) === indexPath) {
          blocked = true;
          markReadStarted();
          await readGate;
        }
        return realReadFile(...args);
      },
    );

    try {
      const writing = s.writePage(page.id, "updated");
      await readStarted;
      expect(s.readMutationState().active).toBe(true);

      const waiting = s.waitForMutationIdle(1_000);
      releaseRead();

      await expect(waiting).resolves.toBe(true);
      await expect(writing).resolves.toMatchObject({ markdown: "updated" });
      expect(s.readMutationState().active).toBe(false);
    } finally {
      releaseRead();
      readFile.mockRestore();
    }
  });

  it("rolls a cross-parent move back when order persistence fails", async () => {
    const { s, root } = await tmpStore();
    const p1 = await s.createPage(null, "P1");
    const p2 = await s.createPage(null, "P2");
    const child = await s.createPage(p1.id, "Child", { markdown: "safe" });
    const originalDir = s.resolve(child.id);
    const original = await s.readPage(child.id);
    const targetParentDir = s.resolve(p2.id);
    const realRename = fs.rename.bind(fs);
    let directoryMoved = false;
    let injected = false;
    let rollbackStarted!: () => void;
    const duringRollback = new Promise<void>(
      (resolve) => (rollbackStarted = resolve),
    );
    let releaseRollback!: () => void;
    const rollbackGate = new Promise<void>(
      (resolve) => (releaseRollback = resolve),
    );
    const beforeMutation = s.readMutationState();
    const rename = vi.spyOn(fs, "rename").mockImplementation(async (...args) => {
      const from = String(args[0]);
      const to = String(args[1]);
      if (from === originalDir) directoryMoved = true;
      if (
        directoryMoved &&
        !injected &&
        path.basename(from).startsWith(".tmp-") &&
        to.startsWith(targetParentDir + path.sep) &&
        path.basename(to) === "index.md"
      ) {
        injected = true;
        throw new Error("order persist failed");
      }
      if (
        directoryMoved &&
        injected &&
        path.basename(from).startsWith(".tmp-") &&
        to.startsWith(targetParentDir + path.sep) &&
        path.basename(to) === "index.md"
      ) {
        rollbackStarted();
        await rollbackGate;
      }
      return realRename(...args);
    });
    try {
      const moving = s.movePage(child.id, p2.id);
      await duringRollback;
      expect(s.readMutationState()).toMatchObject({
        active: true,
      });
      expect(s.readMutationState().generation).toBeGreaterThan(
        beforeMutation.generation,
      );
      releaseRollback();
      await expect(moving).rejects.toThrow("order persist failed");
    } finally {
      releaseRollback();
      rename.mockRestore();
    }

    expect(injected).toBe(true);
    expect(s.readMutationState()).toMatchObject({ active: false });
    expect(s.readMutationState().generation).toBeGreaterThan(
      beforeMutation.generation,
    );
    expect(s.resolve(child.id)).toBe(originalDir);
    await expect(s.readPage(child.id)).resolves.toMatchObject({
      markdown: "safe",
      meta: { order: original.meta.order },
    });
    expect(s.getTree().find((node) => node.id === p1.id)?.children[0]?.id).toBe(
      child.id,
    );
    const restarted = new Store(root);
    await restarted.init();
    expect(
      restarted.getTree().find((node) => node.id === p1.id)?.children[0]?.id,
    ).toBe(child.id);
  });

  // The Inbox is gone, and with it store.fileInbox. Every mechanism its tests
  // covered — cross-parent filing, the visible destination ref, rollback on a
  // failed persist, crash recovery — is the same movePage machinery, already
  // pinned by the move tests above. What is new is what the removal promises:
  // a note captured now carries no marker, a note captured before it keeps
  // the key its file already holds, and a move intent journalled by the old
  // release still recovers.

  it("writes no inbox marker when a page is captured", async () => {
    const { s } = await tmpStore();
    const note = await s.createPage(null, "Captured thought", {
      id: "Ky7fPq2vR8sT4wX1zB6nD",
      quickCaptureFingerprint: "a".repeat(64),
      markdown: "safe",
    });

    const raw = await fs.readFile(
      path.join(s.resolve(note.id), "index.md"),
      "utf8",
    );
    expect(raw).not.toContain("inbox");
    expect(findPlacement(s.getTree(), note.id)?.parentId).toBeNull();
  });

  it("carries a note captured before the Inbox was removed without reading it", async () => {
    const { s, root } = await tmpStore();
    const note = await s.createPage(null, "Legacy capture", { markdown: "safe" });
    const indexPath = path.join(s.resolve(note.id), "index.md");
    // exactly what the old release left on disk
    await fs.writeFile(
      indexPath,
      (await fs.readFile(indexPath, "utf8")).replace(
        "\norder:",
        "\ninbox: true\norder:",
      ),
    );

    const restarted = new Store(root);
    await restarted.init();
    // the tree no longer has anywhere to put it
    expect(restarted.getTree()[0]).not.toHaveProperty("inbox");
    // and a later metadata write leaves the key alone rather than erasing it
    await restarted.updateMeta(note.id, { pinned: true });
    const after = await fs.readFile(indexPath, "utf8");
    expect(after).toContain("inbox: true");
    expect(after).toContain("pinned: true");
    expect((await restarted.readPage(note.id)).markdown).toBe("safe");
  });

  it("reconciles a move intent journalled before clearInbox was removed", async () => {
    const { s, root } = await tmpStore();
    const source = await s.createPage(null, "Source");
    const destination = await s.createPage(null, "Destination");
    const note = await s.createPage(source.id, "Legacy capture", {
      markdown: "safe",
    });
    const originalDir = s.resolve(note.id);
    const restoreReconciliation = blockMoveIntentReconciliation(s);
    const realRename = fs.rename.bind(fs);
    let injected = false;
    const rename = vi.spyOn(fs, "rename").mockImplementation(async (...args) => {
      if (!injected && String(args[0]) === originalDir) {
        injected = true;
        await realRename(...args);
        throw new Error("simulated crash after directory rename");
      }
      return realRename(...args);
    });
    try {
      await expect(s.movePage(note.id, destination.id)).rejects.toThrow(
        "page bodies could not be reconciled",
      );
    } finally {
      rename.mockRestore();
      restoreReconciliation();
    }
    expect(injected).toBe(true);

    // age the journal back to the old format: the field the old release wrote
    const intentPath = path.join(root, ".brain-move-intent.json");
    const intent = JSON.parse(await fs.readFile(intentPath, "utf8"));
    await fs.writeFile(
      intentPath,
      JSON.stringify({ ...intent, clearInbox: true }),
    );

    // recovery must accept the unknown key, not fail the whole Store open
    const restarted = new Store(root);
    await restarted.init();
    expect(findPlacement(restarted.getTree(), note.id)?.parentId).toBe(
      destination.id,
    );
    expect((await restarted.readPage(note.id)).markdown).toBe("safe");
    await expect(fs.stat(intentPath)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("retries a read that lands between rename and index update", async () => {
    const { s } = await tmpStore();
    const a = await s.createPage(null, "A");
    const b = await s.createPage(null, "B");
    const child = await s.createPage(a.id, "Child", { markdown: "safe" });
    const realRename = fs.rename.bind(fs);
    let renamed!: () => void;
    const afterRename = new Promise<void>((resolve) => (renamed = resolve));
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const rename = vi.spyOn(fs, "rename").mockImplementation(async (from, to) => {
      await realRename(from, to);
      renamed();
      await gate;
    });

    try {
      const moving = s.movePage(child.id, b.id);
      await afterRename;
      const reading = s.readPage(child.id);
      release();
      await moving;
      await expect(reading).resolves.toMatchObject({ markdown: "safe" });
    } finally {
      rename.mockRestore();
      release();
    }
  });

  it("does not spin forever when creating a directory fails for another reason", async () => {
    const { s } = await tmpStore();
    const denied = Object.assign(new Error("denied"), { code: "EACCES" });
    const mkdir = vi.spyOn(fs, "mkdir").mockRejectedValueOnce(denied);
    try {
      await expect(s.createPage(null, "Nope")).rejects.toBe(denied);
    } finally {
      mkdir.mockRestore();
    }
  });

  it("fails initialization when the notes tree cannot be read", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "brain-denied-"));
    const denied = Object.assign(new Error("denied"), { code: "EACCES" });
    const readdir = vi.spyOn(fs, "readdir").mockRejectedValueOnce(denied);
    try {
      await expect(new Store(root).init()).rejects.toBe(denied);
    } finally {
      readdir.mockRestore();
    }
  });

  it("does not treat an unreadable index.md as a transparent folder", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "brain-denied-index-"));
    await writePageFixture(root, "page", "valid-id");
    const denied = Object.assign(new Error("denied"), { code: "EACCES" });
    const readFile = vi.spyOn(fs, "readFile").mockRejectedValueOnce(denied);
    try {
      await expect(new Store(root).init()).rejects.toBe(denied);
    } finally {
      readFile.mockRestore();
    }
  });

  it("fails initialization on duplicate page ids and reports both paths", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "brain-duplicate-"));
    const first = await writePageFixture(root, "first", "duplicate-id");
    const second = await writePageFixture(root, "second", "duplicate-id");

    let message = "";
    try {
      await new Store(root).init();
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }

    expect(message).toContain('duplicate page id "duplicate-id"');
    expect(message).toContain(first);
    expect(message).toContain(second);
  });

  it.each([
    ["a non-string id", "123"],
    ["an id outside the canonical alphabet", "bad.id"],
  ])("fails initialization on %s", async (_label, idYaml) => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "brain-invalid-id-"));
    const indexPath = await writePageFixture(root, "invalid", idYaml);

    await expect(new Store(root).init()).rejects.toThrow(
      `invalid page id in ${indexPath}`,
    );
  });

  it("keeps history and version reads after moving a page", async () => {
    const { s, root } = await tmpStore();
    await git(root, "init", "-q");
    const page = await s.createPage(null, "Moving", { markdown: "before" });
    const beforeSha = await commitAll(root, "before move");
    const parent = await s.createPage(null, "Parent");
    await s.movePage(page.id, parent.id);
    await s.writePage(page.id, "after");
    await commitAll(root, "move page");

    const versions = await s.history(page.id);
    expect(versions.map((version) => version.sha)).toContain(beforeSha);
    await expect(s.markdownAt(page.id, beforeSha)).resolves.toBe("before");
  });

  it("resolves an exact old rev to the id-bound historical body", async () => {
    const { s, root } = await tmpStore();
    await git(root, "init", "-q");
    const page = await s.createPage(null, "Historical base", {
      markdown: "body before metadata",
    });
    const stale = await s.readPage(page.id);
    await commitAll(root, "historical base");

    await s.updateMeta(page.id, { title: "Metadata changed", icon: "🧠" });

    await expect(
      s.historicalMarkdownForRev(page.id, stale.rev),
    ).resolves.toBe("body before metadata");
  });

  it("fails closed for malformed or uncommitted revision tokens", async () => {
    const { s } = await tmpStore();
    const page = await s.createPage(null, "No Git history", {
      markdown: "uncommitted body",
    });
    const current = await s.readPage(page.id);

    for (const revision of [
      "",
      "a".repeat(11),
      "a".repeat(13),
      "A".repeat(12),
      "g".repeat(12),
    ]) {
      await expect(
        s.historicalMarkdownForRev(page.id, revision),
      ).resolves.toBeNull();
    }
    await expect(
      s.historicalMarkdownForRev(page.id, current.rev),
    ).resolves.toBeNull();
  });

  it("refuses to restore history over a concurrently changed page", async () => {
    const { s, root } = await tmpStore();
    await git(root, "init", "-q");
    const page = await s.createPage(null, "Restore conflict", {
      markdown: "historical body",
    });
    const historicalSha = await commitAll(root, "historical body");
    const staleRevision = (await s.readPage(page.id)).rev;

    await s.writePage(page.id, "external edit", staleRevision);

    await expect(
      s.restoreVersion(page.id, historicalSha, staleRevision),
    ).rejects.toBeInstanceOf(RevConflictError);
    await expect(s.readPage(page.id)).resolves.toMatchObject({
      markdown: "external edit",
    });
  });

  it("binds historical reads to page id when a current path was reused", async () => {
    const { s, root } = await tmpStore();
    await git(root, "init", "-q");
    const originalParent = await s.createPage(null, "Original parent");
    const pageA = await s.createPage(originalParent.id, "Same slug", {
      markdown: "body A",
    });
    const pageB = await s.createPage(null, "Same slug", {
      markdown: "body B",
    });
    const pageARevision = (await s.readPage(pageA.id)).rev;
    const pageBRevision = (await s.readPage(pageB.id)).rev;
    const destination = await s.createPage(null, "Destination");
    const beforeMoves = await commitAll(root, "before path reuse");

    await s.movePage(pageB.id, destination.id);
    await s.movePage(pageA.id, null);
    await commitAll(root, "reuse old path");

    await expect(s.markdownAt(pageA.id, beforeMoves)).resolves.toBe("body A");
    await expect(
      s.historicalMarkdownForRev(pageA.id, pageARevision),
    ).resolves.toBe("body A");
    // The current path contained page B at this commit. Its raw revision must
    // never be accepted as page A's recovery baseline.
    await expect(
      s.historicalMarkdownForRev(pageA.id, pageBRevision),
    ).resolves.toBeNull();
  });

  it("refuses to move a page into its own descendant", async () => {
    const { s } = await tmpStore();
    const a = await s.createPage(null, "A");
    const b = await s.createPage(a.id, "B");
    await expect(s.movePage(a.id, b.id)).rejects.toThrow();
  });

  it("deletes a page and its subtree", async () => {
    const { s } = await tmpStore();
    const a = await s.createPage(null, "A");
    await s.createPage(a.id, "B");
    await s.deletePage(a.id);
    expect(s.getTree()).toHaveLength(0);
  });

  it("rejects a new child under a soft-deleted parent as not found", async () => {
    const { s } = await tmpStore();
    const parent = await s.createPage(null, "Deleted parent");
    await s.deletePage(parent.id);

    await expect(
      s.createPage(parent.id, "Invisible child"),
    ).rejects.toMatchObject({ name: "NotFoundError" });
    expect(s.getTree()).toHaveLength(0);
    expect(s.trashList()).toEqual([
      expect.objectContaining({ id: parent.id }),
    ]);
  });

  it("collects unreferenced attachments after a purge and keeps everything referenced", async () => {
    const { s, root } = await tmpStore();
    const attachmentsDir = path.join(root, "_attachments");
    const save = (name: string, body: string) =>
      s.saveAttachment({
        data: new TextEncoder().encode(body),
        originalName: name,
        mimeType: "text/plain",
      });
    const age = async (url: string) => {
      const old = new Date(Date.now() - 48 * 60 * 60 * 1000);
      await fs.utimes(
        path.join(attachmentsDir, url.slice("/_attachments-v2/".length)),
        old,
        old,
      );
    };
    const fileFor = (url: string) =>
      path.join(attachmentsDir, url.slice("/_attachments-v2/".length));

    const doomed = await s.createPage(null, "Doomed");
    const keeper = await s.createPage(null, "Keeper");
    const trashed = await s.createPage(null, "Trashed but restorable");

    const onlyDoomed = await save("only-doomed.txt", "a");
    const shared = await save("shared.txt", "b");
    const inTrash = await save("in-trash.txt", "c");
    const orphan = await save("orphan.txt", "d");
    const freshOrphan = await save("fresh-orphan.txt", "e");
    const cover = await save("cover.txt", "f");

    await s.writePage(doomed.id, `![a](${onlyDoomed.url})\n\n![b](${shared.url})`);
    await s.writePage(keeper.id, `![b](${shared.url})`);
    await s.updateMeta(keeper.id, { cover: cover.url });
    await s.writePage(trashed.id, `![c](${inTrash.url})`);
    await s.deletePage(trashed.id);

    for (const saved of [onlyDoomed, shared, inTrash, orphan, cover]) {
      await age(saved.url);
    }

    await s.deletePage(doomed.id);
    await s.purgePage(doomed.id);

    // gone: the purged page's private file and the aged orphan
    await expect(fs.access(fileFor(onlyDoomed.url))).rejects.toMatchObject({
      code: "ENOENT",
    });
    await expect(fs.access(fileFor(orphan.url))).rejects.toMatchObject({
      code: "ENOENT",
    });
    // kept: still referenced by a live page, a cover, a trashed-but-restorable
    // page, and a fresh upload inside the grace window
    await expect(fs.access(fileFor(shared.url))).resolves.toBeUndefined();
    await expect(fs.access(fileFor(cover.url))).resolves.toBeUndefined();
    await expect(fs.access(fileFor(inTrash.url))).resolves.toBeUndefined();
    await expect(fs.access(fileFor(freshOrphan.url))).resolves.toBeUndefined();

    // restoring the trashed page still renders its attachment
    await s.restorePage(trashed.id);
    await expect(s.readPage(trashed.id)).resolves.toMatchObject({
      markdown: expect.stringContaining(inTrash.url),
    });
  });

  /** ONE FILE, TWO PAGES, AND A PURGE OF ONE OF THEM.
   *
   *  The sweep collects by reference rather than by owner, so this has always
   *  been its rule. What is new is that two saves of the same bytes are the
   *  way two pages come to carry one file, so the rule now decides a case an
   *  owner reaches by pasting the same picture twice rather than by hand. */
  it("keeps a file two pages carry until the last of them is purged", async () => {
    const { s, root } = await tmpStore();
    const attachmentsDir = path.join(root, "_attachments");
    const picture = () => ({
      data: new TextEncoder().encode("one diagram"),
      originalName: "diagram.txt",
      mimeType: "text/plain",
    });

    const first = await s.saveAttachment(picture());
    const second = await s.saveAttachment(picture());
    expect(second.url).toBe(first.url);
    const name = first.url.slice("/_attachments-v2/".length);
    const doomed = await s.createPage(null, "Pasted it first");
    const keeper = await s.createPage(null, "Pasted the same one");
    await s.writePage(doomed.id, `[a](${first.url})`);
    await s.writePage(keeper.id, `[a](${second.url})`);
    const old = new Date(Date.now() - 48 * 60 * 60 * 1000);
    await fs.utimes(path.join(attachmentsDir, name), old, old);

    await s.deletePage(doomed.id);
    await s.purgePage(doomed.id);

    await expect(
      fs.access(path.join(attachmentsDir, name)),
    ).resolves.toBeUndefined();
    await expect(s.readPage(keeper.id)).resolves.toMatchObject({
      markdown: expect.stringContaining(first.url),
    });

    await s.deletePage(keeper.id);
    await s.purgePage(keeper.id);

    await expect(
      fs.access(path.join(attachmentsDir, name)),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("refuses to permanently purge a page that was restored", async () => {
    const { s } = await tmpStore();
    const page = await s.createPage(null, "Restore before purge");
    await s.deletePage(page.id);
    await s.restorePage(page.id);

    await expect(s.purgePage(page.id)).rejects.toThrow(
      "cannot purge active page",
    );
    await expect(s.readPage(page.id)).resolves.toMatchObject({
      meta: { id: page.id },
    });
  });

  it("restores a page whose ancestor is also in the trash, together with the chain", async () => {
    const { s } = await tmpStore();
    const a = await s.createPage(null, "A");
    const b = await s.createPage(a.id, "B");
    const c = await s.createPage(b.id, "C");
    await s.deletePage(c.id);
    await s.deletePage(a.id);

    // C sits inside A's trashed subtree — it is not separately restorable,
    // so it must not be listed as its own trash root.
    expect(s.trashList().map((item) => item.id)).toEqual([a.id]);

    await s.restorePage(c.id);

    // The old implementation cleared only C's flag: restore reported success,
    // C stayed invisible under deleted A, and Empty Trash then destroyed it.
    expect(s.isDeleted(a.id)).toBe(false);
    expect(s.isDeleted(b.id)).toBe(false);
    expect(s.isDeleted(c.id)).toBe(false);
    expect(s.trashList()).toEqual([]);

    await s.emptyTrash();
    await expect(s.readPage(c.id)).resolves.toMatchObject({
      meta: { id: c.id },
    });
    const ids = new Set<string>();
    const walk = (nodes: ReturnType<typeof s.getTree>) => {
      for (const node of nodes) {
        ids.add(node.id);
        walk(node.children);
      }
    };
    walk(s.getTree());
    expect(ids.has(a.id) && ids.has(b.id) && ids.has(c.id)).toBe(true);
  });

  it("surfaces a nested trash root once the outer subtree is restored", async () => {
    const { s } = await tmpStore();
    const a = await s.createPage(null, "A");
    const b = await s.createPage(a.id, "B");
    const c = await s.createPage(b.id, "C");
    await s.deletePage(c.id);
    await s.deletePage(a.id);

    // Restoring the outer root does not resurrect the separately deleted C —
    // its own flag survives and it becomes an independently restorable root.
    await s.restorePage(a.id);
    expect(s.isDeleted(a.id)).toBe(false);
    expect(s.isDeleted(b.id)).toBe(false);
    expect(s.isDeleted(c.id)).toBe(true);
    expect(s.trashList().map((item) => item.id)).toEqual([c.id]);

    await s.restorePage(c.id);
    expect(s.isDeleted(c.id)).toBe(false);
    expect(s.trashList()).toEqual([]);
  });

  it("does not let emptyTrash purge a concurrently restored page", async () => {
    const { s } = await tmpStore();
    const page = await s.createPage(null, "Restore wins");
    await s.deletePage(page.id);

    // Queue restore first, then emptyTrash in the same tick. The old composite
    // implementation captured a stale trashList before restore acquired the
    // mutation lock, then purged the now-active page after restore succeeded.
    const restoring = s.restorePage(page.id);
    const emptying = s.emptyTrash();
    await Promise.all([restoring, emptying]);

    const restored = await s.readPage(page.id);
    expect(restored.meta.id).toBe(page.id);
    expect(restored.meta.deleted).toBeUndefined();
    expect(s.getTree().map((node) => node.id)).toContain(page.id);
  });

  it("keeps foreign frontmatter keys through rebuild and metadata saves", async () => {
    const { s, root } = await tmpStore();
    const page = await s.createPage(null, "Handmade");
    // hand-edit the file the way an external tool would: add keys Brain
    // does not manage
    const files = await fs.readdir(root, { withFileTypes: true });
    const pageDir = files.find((f) => f.isDirectory() && f.name !== "_attachments");
    if (!pageDir) throw new Error("page folder missing");
    const file = path.join(root, pageDir.name, "index.md");
    const raw = await fs.readFile(file, "utf8");
    await fs.writeFile(
      file,
      raw.replace(
        /^---\n/,
        "---\naliases:\n  - handmade-note\ncustomRank: 7\n",
      ),
    );
    await s.rebuild();

    // a metadata save used to rebuild the frontmatter from an allowlist and
    // erase both keys — they must survive verbatim
    await s.updateMeta(page.id, { title: "Handmade renamed" });
    const after = await fs.readFile(file, "utf8");
    expect(after).toContain("aliases:");
    expect(after).toContain("handmade-note");
    expect(after).toContain("customRank: 7");
    expect(after).toContain("title: Handmade renamed");
  });

  it("self-heals a hand-created folder on rebuild", async () => {
    const { s, root } = await tmpStore();
    await fs.mkdir(path.join(root, "manual"));
    await fs.writeFile(
      path.join(root, "manual", "index.md"),
      "just a body, no frontmatter\n",
    );
    await s.rebuild();
    expect(s.getTree().some((n) => n.title === "Manual")).toBe(true);
    const raw = await fs.readFile(path.join(root, "manual", "index.md"), "utf8");
    expect(raw).toMatch(/^id:/m);
  });

  it("survives a full reload from disk", async () => {
    const { root } = await tmpStore();
    const s1 = new Store(root);
    await s1.init();
    const a = await s1.createPage(null, "Persisted", { markdown: "body" });
    const kid = await s1.createPage(a.id, "Kid");
    const s2 = new Store(root); // fresh instance, same dir
    await s2.init();
    const tree = s2.getTree();
    expect(tree[0].title).toBe("Persisted");
    expect(tree[0].children[0].title).toBe("Kid");
    expect((await s2.readPage(a.id)).markdown).toBe(`body\n\n[📄 Kid](/p/${kid.id})`);
  });
});

describe("order comparison (ASCII, not locale)", () => {
  it("keeps a page moved before the first sibling at the top", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "brain-"));
    const s = new Store(root);
    await s.init();
    const a = await s.createPage(null, "A");
    await s.createPage(null, "B");
    const c = await s.createPage(null, "C");
    await s.movePage(c.id, null, a.id); // C before A -> key like 'Zz' (uppercase)
    expect(s.getTree().map((n) => n.title)).toEqual(["C", "A", "B"]);
  });
});

describe("move a page with children", () => {
  it("keeps descendant paths valid after reparenting a subtree", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "brain-"));
    const s = new Store(root);
    await s.init();
    const a = await s.createPage(null, "A");
    const child = await s.createPage(a.id, "Child");
    const grand = await s.createPage(child.id, "Grand");
    const b = await s.createPage(null, "B");
    await s.movePage(a.id, b.id); // A (with Child/Grand) under B
    expect((await s.readPage(grand.id)).meta.title).toBe("Grand");
    const tree = s.getTree();
    const bNode = tree.find((n) => n.title === "B")!;
    const aNode = bNode.children.find((c) => c.title === "A")!;
    expect(aNode.children[0].title).toBe("Child");
    expect(aNode.children[0].children[0].title).toBe("Grand");
  });
});

describe("editable share authority", () => {
  it("persists shareEdit, exposes it on the snapshot and the tree, and rotates on the flip", async () => {
    const { s } = await tmpStore({ publicOrigin: "https://brain.test" });
    const root = await s.createPage(null, "Shared root");
    const before = await s.readShareScope(root.id);
    await s.configureShare(root.id, {
      enabled: true,
      expectedScopeToken: before.scopeToken,
      canEdit: true,
    });

    const enabled = await s.readShareScope(root.id);
    expect(enabled.shareEdit).toBe(true);
    expect(enabled.public).toBe(true);
    expect(enabled.shareVersion).toBe(1);
    expect((await s.readPage(root.id)).meta.shareEdit).toBe(true);

    const node = s.getTree().find((n: TreeNode) => n.id === root.id);
    expect(node?.shareEdit).toBe(true);

    await s.configureShare(root.id, {
      enabled: true,
      expectedScopeToken: enabled.scopeToken,
      canEdit: false,
    });
    const off = await s.readShareScope(root.id);
    expect(off.shareEdit).toBe(false);
    expect(off.shareVersion).toBe(2);
    expect(off.public).toBe(true);
  });

  it("clears shareEdit on disable, unlike the password and the deadline", async () => {
    const { s } = await tmpStore({ publicOrigin: "https://brain.test" });
    const root = await s.createPage(null, "Shared root");
    const before = await s.readShareScope(root.id);
    await s.configureShare(root.id, {
      enabled: true,
      expectedScopeToken: before.scopeToken,
      canEdit: true,
      sharePass: "bcrypt-hash-stand-in",
    });
    await s.configureShare(root.id, { enabled: false });

    const meta = (await s.readPage(root.id)).meta;
    expect(meta.shareEdit).toBeUndefined();
    expect(meta.sharePass).toBe("bcrypt-hash-stand-in");
    expect(meta.public).toBeUndefined();
  });

  it("refuses an enable that does not state canEdit", async () => {
    const { s } = await tmpStore({ publicOrigin: "https://brain.test" });
    const root = await s.createPage(null, "Shared root");
    const before = await s.readShareScope(root.id);
    await expect(
      s.configureShare(root.id, {
        enabled: true,
        expectedScopeToken: before.scopeToken,
      } as unknown as Parameters<typeof s.configureShare>[1]),
    ).rejects.toThrow("share enable requires an explicit canEdit");
  });

  it("clears shareEdit through the legacy public:false revoke and rotates", async () => {
    const { s } = await tmpStore({ publicOrigin: "https://brain.test" });
    const root = await s.createPage(null, "Shared root");
    const before = await s.readShareScope(root.id);
    await s.configureShare(root.id, {
      enabled: true,
      expectedScopeToken: before.scopeToken,
      canEdit: true,
    });
    await s.updateMeta(root.id, { public: false });

    const meta = (await s.readPage(root.id)).meta;
    expect(meta.shareEdit).toBeUndefined();
    expect(meta.public).toBeUndefined();
    expect(meta.shareVersion).toBe(2);
  });

  it("refuses to grant editing without a configured public origin", async () => {
    const { s } = await tmpStore(); // tmpStore builds a Store with no publicOrigin
    const root = await s.createPage(null, "Shared root");
    const before = await s.readShareScope(root.id);
    await expect(
      s.configureShare(root.id, {
        enabled: true,
        expectedScopeToken: before.scopeToken,
        canEdit: true,
      }),
    ).rejects.toThrow("editable sharing needs BRAIN_PUBLIC_ORIGIN");
  });
});

describe("folding a nested share into its parent", () => {
  /** Furniture is shared; the owner opens Share on Apartment. */
  async function nestedShare(options: { canEdit?: boolean } = {}) {
    const { s, root } = await tmpStore({ publicOrigin: "https://brain.test" });
    const parent = await s.createPage(null, "Apartment");
    const child = await s.createPage(parent.id, "Furniture");
    const grandchild = await s.createPage(child.id, "Sofa");
    const disclosed = await s.readShareScope(child.id);
    await s.configureShare(child.id, {
      enabled: true,
      expectedScopeToken: disclosed.scopeToken,
      canEdit: options.canEdit ?? true,
    });
    return { s, root, parent, child, grandchild };
  }

  /** The one authority the tree resolves for a page under the fold. */
  function inheritedRoot(s: Store, childId: string) {
    const tree = s.getTree();
    const path: TreeNode[] = [];
    const walk = (nodes: TreeNode[]): boolean =>
      nodes.some((node) => {
        path.push(node);
        if (node.id === childId || walk(node.children)) return true;
        path.pop();
        return false;
      });
    walk(tree);
    return resolveInheritedShareGrants(path).active;
  }

  it("makes the parent the one authority and keeps the nested link alive", async () => {
    const { s, parent, child, grandchild } = await nestedShare();
    const disclosed = await s.readShareScope(parent.id);
    expect(disclosed.overlappingRoots).toEqual([
      expect.objectContaining({
        rootId: child.id,
        relation: "descendant",
        shareLocked: false,
      }),
    ]);

    await s.absorbNestedShares(parent.id, {
      expectedScopeToken: disclosed.scopeToken,
    });

    const absorbed = await s.readShareScope(parent.id);
    expect(absorbed).toMatchObject({
      public: true,
      shareEdit: true,
      shareVersion: 1,
      overlappingRoots: [],
    });
    const folded = (await s.readPage(child.id)).meta;
    expect(folded.public).toBeUndefined();
    expect(folded.shareEdit).toBeUndefined();
    expect(folded.sharedUnder).toBe(parent.id);
    expect(folded.shareVersion).toBe(2);
    expect(inheritedRoot(s, grandchild.id)?.id).toBe(parent.id);
    expect(inheritedRoot(s, child.id)?.id).toBe(parent.id);
  });

  it("turns edit on when any absorbed grant carried it", async () => {
    const { s, parent, child } = await nestedShare({ canEdit: false });
    const second = await s.createPage(parent.id, "Rugs");
    const secondScope = await s.readShareScope(second.id);
    await s.configureShare(second.id, {
      enabled: true,
      expectedScopeToken: secondScope.scopeToken,
      canEdit: true,
    });

    const disclosed = await s.readShareScope(parent.id);
    await s.absorbNestedShares(parent.id, {
      expectedScopeToken: disclosed.scopeToken,
    });

    expect((await s.readShareScope(parent.id)).shareEdit).toBe(true);
    expect((await s.readPage(child.id)).meta.sharedUnder).toBe(parent.id);
    expect((await s.readPage(second.id)).meta.sharedUnder).toBe(parent.id);
  });

  it("leaves an expired nested link dead rather than reviving it", async () => {
    const { s } = await tmpStore({ publicOrigin: "https://brain.test" });
    const parent = await s.createPage(null, "Apartment");
    const child = await s.createPage(parent.id, "Furniture");
    await s.updateMeta(child.id, {
      public: true,
      shareExpiresAt: "2020-01-01T00:00:00.000Z",
    });

    const disclosed = await s.readShareScope(parent.id);
    await s.absorbNestedShares(parent.id, {
      expectedScopeToken: disclosed.scopeToken,
    });

    const folded = (await s.readPage(child.id)).meta;
    expect(folded.public).toBeUndefined();
    expect(folded.sharedUnder).toBeUndefined();
    expect((await s.readShareScope(parent.id)).public).toBe(true);
  });

  it("refuses a fold that would take a live nested link's deadline away", async () => {
    const { s } = await tmpStore({ publicOrigin: "https://brain.test" });
    const parent = await s.createPage(null, "Apartment");
    const child = await s.createPage(parent.id, "Furniture");
    const friday = new Date(Date.now() + 7 * 86_400_000).toISOString();
    await s.updateMeta(child.id, { public: true, shareExpiresAt: friday });

    const disclosed = await s.readShareScope(parent.id);
    await expect(
      s.absorbNestedShares(parent.id, {
        expectedScopeToken: disclosed.scopeToken,
      }),
    ).rejects.toMatchObject({ name: "ShareScopeConflictError" });
    // the gate is still where the owner put it, on the link that carries it
    expect((await s.readPage(parent.id)).meta.public).toBeUndefined();
    expect((await s.readPage(child.id)).meta.shareExpiresAt).toBe(friday);
  });

  it("refuses a page that overlaps a parent's grant as well as a nested one", async () => {
    // The mixed case. Each half on its own is caught by another clause, and
    // folding here would leave the building's grant and this one stacked over
    // the same pages, which is the one thing the model forbids.
    const { s } = await tmpStore({ publicOrigin: "https://brain.test" });
    const building = await s.createPage(null, "Building");
    const middle = await s.createPage(building.id, "Floor");
    const deep = await s.createPage(middle.id, "Apartment");
    const deepScope = await s.readShareScope(deep.id);
    await s.configureShare(deep.id, {
      enabled: true,
      expectedScopeToken: deepScope.scopeToken,
      canEdit: false,
    });
    // the legacy enable, which is how an overlap this shape comes about at all
    await s.updateMeta(building.id, { public: true });

    const disclosed = await s.readShareScope(middle.id);
    expect(disclosed.overlappingRoots.map((overlap) => overlap.relation)).toEqual([
      "ancestor",
      "descendant",
    ]);
    await expect(
      s.absorbNestedShares(middle.id, {
        expectedScopeToken: disclosed.scopeToken,
      }),
    ).rejects.toMatchObject({ name: "ShareScopeConflictError" });
    expect((await s.readPage(middle.id)).meta.public).toBeUndefined();
    expect((await s.readPage(deep.id)).meta.sharedUnder).toBeUndefined();
  });

  it("takes the new root's password and deadline off the grants it absorbs, not off its own revoked link", async () => {
    // A parent shared once and revoked keeps its credential and its deadline
    // in the file: configureShare preserves both for an owner re-enabling
    // their own link. The fold is the one caller that never passes explicit
    // values, so preserving them here would turn a credential nobody holds
    // back on — or, with a deadline five years past, publish a grant that is
    // born dead while the card says the links inside still work.
    const { s } = await tmpStore({ publicOrigin: "https://brain.test" });
    const parent = await s.createPage(null, "Apartment");
    const child = await s.createPage(parent.id, "Furniture");
    const parentScope = await s.readShareScope(parent.id);
    await s.configureShare(parent.id, {
      enabled: true,
      expectedScopeToken: parentScope.scopeToken,
      canEdit: false,
      sharePass: "old-parent-hash",
      shareExpiresAt: "2020-01-01T00:00:00.000Z",
    });
    await s.configureShare(parent.id, { enabled: false });
    expect((await s.readPage(parent.id)).meta.sharePass).toBe("old-parent-hash");
    const childScope = await s.readShareScope(child.id);
    await s.configureShare(child.id, {
      enabled: true,
      expectedScopeToken: childScope.scopeToken,
      canEdit: false,
    });

    const disclosed = await s.readShareScope(parent.id);
    await s.absorbNestedShares(parent.id, {
      expectedScopeToken: disclosed.scopeToken,
    });

    const absorbed = await s.readShareScope(parent.id);
    expect(absorbed).toMatchObject({
      public: true,
      shareLocked: false,
      shareExpiresAt: null,
    });
    expect((await s.readPage(parent.id)).meta.sharePass).toBeUndefined();
    // and the promise the card makes holds: the old address resolves, and the
    // grant it lands in is a grant that answers
    expect(resolveFoldedShareRoot(s, child.id)).toBe(parent.id);
    await expect(
      resolveShareAccess(s, { rootId: parent.id }),
    ).resolves.toMatchObject({ kind: "granted" });
  });

  it("refuses a fold that would drop a password or answer an ancestor grant", async () => {
    const { s } = await tmpStore({ publicOrigin: "https://brain.test" });
    const parent = await s.createPage(null, "Apartment");
    const child = await s.createPage(parent.id, "Furniture");
    await s.updateMeta(child.id, { public: true, sharePass: "child-hash" });
    const locked = await s.readShareScope(parent.id);
    expect(locked.overlappingRoots[0]).toMatchObject({ shareLocked: true });
    await expect(
      s.absorbNestedShares(parent.id, {
        expectedScopeToken: locked.scopeToken,
      }),
    ).rejects.toMatchObject({ name: "ShareScopeConflictError" });
    expect((await s.readPage(parent.id)).meta.public).toBeUndefined();

    const ancestor = await s.createPage(null, "Building");
    const middle = await s.createPage(ancestor.id, "Floor");
    await s.updateMeta(ancestor.id, { public: true });
    const inherited = await s.readShareScope(middle.id);
    await expect(
      s.absorbNestedShares(middle.id, {
        expectedScopeToken: inherited.scopeToken,
      }),
    ).rejects.toMatchObject({ name: "ShareScopeConflictError" });
    expect((await s.readPage(middle.id)).meta.public).toBeUndefined();
  });

  it("refuses a stale disclosure and a page with nothing nested to absorb", async () => {
    const { s, parent } = await nestedShare();
    await expect(
      s.absorbNestedShares(parent.id, {
        expectedScopeToken: "b".repeat(64),
      }),
    ).rejects.toMatchObject({ name: "ShareScopeConflictError" });

    const alone = await s.createPage(null, "Garage");
    const disclosed = await s.readShareScope(alone.id);
    await expect(
      s.absorbNestedShares(alone.id, {
        expectedScopeToken: disclosed.scopeToken,
      }),
    ).rejects.toMatchObject({ name: "ShareScopeConflictError" });
  });

  it("clears the fold when the parent's own share is revoked", async () => {
    const { s, parent, child } = await nestedShare();
    const disclosed = await s.readShareScope(parent.id);
    await s.absorbNestedShares(parent.id, {
      expectedScopeToken: disclosed.scopeToken,
    });

    await s.configureShare(parent.id, { enabled: false });

    expect((await s.readPage(child.id)).meta.sharedUnder).toBeUndefined();
    expect(s.readShareNode(child.id)).toMatchObject({
      public: false,
      sharedUnder: null,
    });
    await expect(
      resolveShareAccess(s, { rootId: child.id }),
    ).rejects.toBeInstanceOf(ShareAccessNotFoundError);
  });

  it("clears the fold through the legacy revoke as well, so a re-share revives nothing", async () => {
    const { s, parent, child } = await nestedShare();
    const disclosed = await s.readShareScope(parent.id);
    await s.absorbNestedShares(parent.id, {
      expectedScopeToken: disclosed.scopeToken,
    });

    // not the card's revoke: the plain metadata patch, which ends the same
    // links and must let go of the same addresses
    await s.updateMeta(parent.id, { public: false });
    expect((await s.readPage(child.id)).meta.sharedUnder).toBeUndefined();

    const again = await s.readShareScope(parent.id);
    await s.configureShare(parent.id, {
      enabled: true,
      expectedScopeToken: again.scopeToken,
      canEdit: false,
    });
    expect(resolveFoldedShareRoot(s, child.id)).toBeNull();
    await expect(
      resolveShareAccess(s, { rootId: child.id }),
    ).rejects.toBeInstanceOf(ShareAccessNotFoundError);
  });

  it("keeps the fold through a reload and reads it back from the file", async () => {
    const { s, root, parent, child } = await nestedShare();
    const disclosed = await s.readShareScope(parent.id);
    await s.absorbNestedShares(parent.id, {
      expectedScopeToken: disclosed.scopeToken,
    });

    const reloaded = new Store(root);
    await reloaded.init();
    expect(reloaded.readShareNode(child.id)).toEqual({
      public: false,
      shareExpiresAt: null,
      sharedUnder: parent.id,
    });
    expect(reloaded.readShareNode("missing")).toBeNull();
    const raw = await fs.readFile(
      path.join(s.resolve(child.id), "index.md"),
      "utf8",
    );
    // The serializer quotes an id that starts with `-`, which one nanoid in
    // sixty-four does, so the file is matched with or without the quotes.
    expect(raw).toMatch(new RegExp(`^sharedUnder: '?${parent.id}'?$`, "m"));
  });
});

describe("share-aware Store leaves", () => {
  const PNG = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0,
  ]);
  /** A DIFFERENT PICTURE EVERY CALL.
   *
   *  The store names a saved file by the sha256 of its bytes, so a fixture
   *  that wants to be a second attachment has to be a second picture. The
   *  counter goes in the four bytes after the signature, which keeps every
   *  fixture the same length as `PNG` and the quota arithmetic below exact.
   *  A test that wants one file twice reuses one `shot()`. */
  let shotSequence = 0;
  const shot = (): AttachmentInput => {
    shotSequence += 1;
    const data = Uint8Array.from(PNG);
    new DataView(data.buffer).setUint32(8, shotSequence);
    return { data, originalName: "shot.png", mimeType: "image/png" };
  };

  async function editableRoot(shareExpiresAt?: string) {
    const { s, root } = await tmpStore({ publicOrigin: "https://brain.test" });
    const page = await s.createPage(null, "Shared root");
    const child = await s.createPage(page.id, "Child");
    const before = await s.readShareScope(page.id);
    await s.configureShare(page.id, {
      enabled: true,
      expectedScopeToken: before.scopeToken,
      canEdit: true,
      ...(shareExpiresAt === undefined ? {} : { shareExpiresAt }),
    });
    const version = (await s.readShareScope(page.id)).shareVersion;
    return { s, root, rootId: page.id, childId: child.id, version };
  }

  /** The frontmatter as the file holds it. `resolve` is how every other test
   *  in this file reaches a page folder. */
  const readIndexRaw = (s: Store, id: string) =>
    fs.readFile(path.join(s.resolve(id), "index.md"), "utf8");

  /** What the lock-free guard hands a request: the version it authorised
   *  against, read outside the writer queue. The race tests carry this value
   *  into writes queued behind an owner action, which is the exact order the
   *  leaves exist to refuse. */
  /** A write parked in the queue rejects whenever the queue reaches it, which
   *  can be before the test has attached its assertion. Node would report that
   *  as an unhandled rejection. This marks the rejection as expected and
   *  hands back the same promise, so every assertion below still sees the
   *  real settled state. */
  const queued = <T,>(p: Promise<T>): Promise<T> => {
    p.catch(() => undefined);
    return p;
  };

  async function authorisedVersion(
    s: Store,
    rootId: string,
    targetId: string,
  ): Promise<number> {
    const access = await resolveShareAccess(s, { rootId, targetId });
    if (access.kind !== "granted") throw new Error("expected a granted share");
    return access.shareVersion;
  }

  it("writes the body and stamps the visitor and their name", async () => {
    const { s, rootId, childId, version } = await editableRoot();
    const written = await s.writeSharedPage({
      rootId,
      targetId: childId,
      shareVersion: version,
      markdown: "Corrected by a stranger",
      visitorName: "Ada",
    });

    expect(written.markdown).toBe("Corrected by a stranger");
    const meta = (await s.readPage(childId)).meta;
    expect(meta.updatedBy).toBe("visitor");
    expect(meta.updatedByName).toBe("Ada");
    const raw = await readIndexRaw(s, childId);
    expect(raw).toContain("updatedBy: visitor");
    expect(raw).toContain("updatedByName: Ada");
  });

  it("keeps the rev contract: a stale rev conflicts, a matching body does not", async () => {
    const { s, rootId, childId, version } = await editableRoot();
    const first = await s.writeSharedPage({
      rootId,
      targetId: childId,
      shareVersion: version,
      markdown: "one",
      visitorName: "Ada",
    });
    await expect(
      s.writeSharedPage({
        rootId,
        targetId: childId,
        shareVersion: version,
        markdown: "two",
        expectedRev: "0".repeat(12),
        visitorName: "Ada",
      }),
    ).rejects.toBeInstanceOf(RevConflictError);
    await expect(
      s.writeSharedPage({
        rootId,
        targetId: childId,
        shareVersion: version,
        markdown: "two",
        expectedRev: "0".repeat(12),
        expectedMarkdown: "one",
        visitorName: "Ada",
      }),
    ).resolves.toMatchObject({ markdown: "two" });
    await expect(
      s.writeSharedPage({
        rootId,
        targetId: childId,
        shareVersion: version,
        markdown: "three",
        expectedRev: first.rev,
        visitorName: "Ada",
      }),
    ).rejects.toBeInstanceOf(RevConflictError);
  });

  it("treats an unchanged body as no edit: no stamp, no new rev", async () => {
    const { s, rootId, childId, version } = await editableRoot();
    const owner = await s.writePage(
      childId,
      "as the owner left it",
      undefined,
      "me",
    );
    const again = await s.writeSharedPage({
      rootId,
      targetId: childId,
      shareVersion: version,
      markdown: "as the owner left it",
      visitorName: "Ada",
    });
    expect(again.rev).toBe(owner.rev);
    const meta = (await s.readPage(childId)).meta;
    expect(meta.updatedBy).toBe("me");
    expect(meta.updatedByName).toBeUndefined();
  });

  it("refuses a read-only link even though the root is public", async () => {
    const { s } = await tmpStore({ publicOrigin: "https://brain.test" });
    const page = await s.createPage(null, "Read only");
    const child = await s.createPage(page.id, "Child");
    const before = await s.readShareScope(page.id);
    await s.configureShare(page.id, {
      enabled: true,
      expectedScopeToken: before.scopeToken,
      canEdit: false,
    });
    const version = await authorisedVersion(s, page.id, child.id);
    await expect(
      s.writeSharedPage({
        rootId: page.id,
        targetId: child.id,
        shareVersion: version,
        markdown: "nope",
        visitorName: "Ada",
      }),
    ).rejects.toBeInstanceOf(ShareAccessNotFoundError);
    expect((await s.readPage(child.id)).markdown).toBe("");
  });

  it(
    "404s every write queued behind an owner action and lands the one queued ahead of it",
    async () => {
      type Ids = {
        rootId: string;
        childId: string;
        awayId: string;
        scopeToken: string;
      };
      const cases: {
        name: string;
        act: (s: Store, ids: Ids) => Promise<unknown>;
        /** The action leaves the root public and readable, so a re-check that
         *  looked at `public` alone would wave the queued writes through. */
        stillReadable?: true;
      }[] = [
        {
          name: "configureShare({ enabled: false })",
          act: (s, { rootId }) => s.configureShare(rootId, { enabled: false }),
        },
        {
          name: "configureShare({ canEdit: false })",
          act: (s, { rootId, scopeToken }) =>
            s.configureShare(rootId, {
              enabled: true,
              expectedScopeToken: scopeToken,
              canEdit: false,
            }),
          stillReadable: true,
        },
        {
          name: "updateMeta({ public: false })",
          act: (s, { rootId }) => s.updateMeta(rootId, { public: false }),
        },
        {
          name: "deletePage(root)",
          act: (s, { rootId }) => s.deletePage(rootId),
        },
        {
          name: "deletePage(target)",
          act: (s, { childId }) => s.deletePage(childId),
        },
        {
          name: "movePage(target, out of the subtree)",
          act: (s, { childId, awayId }) => s.movePage(childId, awayId),
        },
      ];
      for (const { name, act, stillReadable } of cases) {
        const { s, rootId, childId } = await editableRoot();
        const away = await s.createPage(null, "Away");
        const scopeToken = (await s.readShareScope(rootId)).scopeToken;
        const version = await authorisedVersion(s, rootId, childId);
        const write = (n: number) =>
          s.writeSharedPage({
            rootId,
            targetId: childId,
            shareVersion: version,
            markdown: `late ${n}`,
            visitorName: "Ada",
          });

        // Queue position is the race. Nothing is awaited until every call is
        // in the FIFO chain, so each write's place relative to the owner's
        // action is fixed by construction, not by scheduler luck: one write
        // sits ahead of the action, five sit behind it.
        const ahead = queued(write(0));
        const acted = queued(
          act(s, { rootId, childId, awayId: away.id, scopeToken }),
        );
        const behind = Array.from({ length: 5 }, (_, n) =>
          queued(write(n + 1)),
        );

        await expect(ahead, name).resolves.toMatchObject({ markdown: "late 0" });
        await acted;
        if (stillReadable) {
          const read = await resolveShareAccess(s, { rootId, targetId: childId });
          expect(read.kind, name).toBe("granted");
        }
        for (const late of behind) {
          await expect(late, name).rejects.toBeInstanceOf(
            ShareAccessNotFoundError,
          );
        }
        const raw = await readIndexRaw(s, childId);
        expect(raw, name).toContain("late 0");
        expect(raw, name).not.toMatch(/late [1-5]/);
      }
    },
    30_000,
  );

  it("404s a write authorised before the deadline that lands after it", async () => {
    const start = Date.now();
    const { s, rootId, childId } = await editableRoot(
      new Date(start + 60_000).toISOString(),
    );
    const version = await authorisedVersion(s, rootId, childId);
    const write = (markdown: string) =>
      s.writeSharedPage({
        rootId,
        targetId: childId,
        shareVersion: version,
        markdown,
        visitorName: "Ada",
      });
    await expect(write("on time")).resolves.toMatchObject({
      markdown: "on time",
    });
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(start + 120_000);
      await expect(write("too late")).rejects.toBeInstanceOf(
        ShareAccessNotFoundError,
      );
    } finally {
      vi.useRealTimers();
    }
    const raw = await readIndexRaw(s, childId);
    expect(raw).toContain("on time");
    expect(raw).not.toContain("too late");
  });

  it("404s a stale shareVersion, including the one a re-enable retires", async () => {
    const { s, rootId, childId, version } = await editableRoot();
    const write = (shareVersion: number, markdown: string) =>
      s.writeSharedPage({
        rootId,
        targetId: childId,
        shareVersion,
        markdown,
        visitorName: "Ada",
      });
    for (const stale of [version - 1, version + 1]) {
      await expect(write(stale, "nope")).rejects.toBeInstanceOf(
        ShareAccessNotFoundError,
      );
    }
    await s.configureShare(rootId, { enabled: false });
    const scope = await s.readShareScope(rootId);
    await s.configureShare(rootId, {
      enabled: true,
      expectedScopeToken: scope.scopeToken,
      canEdit: true,
    });
    const fresh = (await s.readShareScope(rootId)).shareVersion;
    expect(fresh).toBeGreaterThan(version);
    await expect(write(version, "old link")).rejects.toBeInstanceOf(
      ShareAccessNotFoundError,
    );
    await expect(write(fresh, "new link")).resolves.toMatchObject({
      markdown: "new link",
    });
  });

  /** The authority re-check reads `public`, `shareEdit`, the expiry and the
   *  version. It never reads `sharePass`, so a share that gains a password is
   *  protected by the version alone: `configureShare` rotates whenever the
   *  password changes, and the rotation is what retires the tokens minted
   *  while the root was open. Take the rotation out of that predicate and
   *  this test is the one that says so. */
  it("retires an edit token through the version when the root gains a password", async () => {
    const { s, rootId, childId, version } = await editableRoot();
    const write = (shareVersion: number, markdown: string) =>
      s.writeSharedPage({
        rootId,
        targetId: childId,
        shareVersion,
        markdown,
        visitorName: "Ada",
      });
    await expect(write(version, "before the lock")).resolves.toMatchObject({
      markdown: "before the lock",
    });

    const scope = await s.readShareScope(rootId);
    await s.configureShare(rootId, {
      enabled: true,
      expectedScopeToken: scope.scopeToken,
      canEdit: true,
      sharePass: "a-hash-that-is-not-a-secret",
    });

    const locked = await s.readShareScope(rootId);
    expect(locked.shareLocked).toBe(true);
    expect(locked.shareEdit).toBe(true);
    expect(locked.shareVersion).toBeGreaterThan(version);
    await expect(write(version, "after the lock")).rejects.toBeInstanceOf(
      ShareAccessNotFoundError,
    );
    const raw = await readIndexRaw(s, childId);
    expect(raw).toContain("before the lock");
    expect(raw).not.toContain("after the lock");
  });

  it("creates a subpage that inherits the share and carries no share key", async () => {
    const { s, rootId, childId, version } = await editableRoot();
    const made = await s.createSharedSubpage({
      rootId,
      parentId: childId,
      shareVersion: version,
      title: "A note from a visitor",
      visitorName: "Ada",
    });

    expect(made.public).toBeUndefined();
    expect(made.shareEdit).toBeUndefined();
    expect(made.updatedBy).toBe("visitor");
    expect(made.updatedByName).toBe("Ada");
    expect(s.isWithinSubtree(rootId, made.id)).toBe(true);
    expect(s.readDirectChildren(childId).map((c) => c.id)).toEqual([made.id]);
    const raw = await readIndexRaw(s, made.id);
    expect(raw).toContain("updatedBy: visitor");
    expect(raw).toContain("updatedByName: Ada");
    expect(raw).not.toMatch(/^(public|shareEdit|shareVersion):/m);
  });

  it("refuses a subpage under a parent outside the subtree or in the trash", async () => {
    const { s, rootId, childId, version } = await editableRoot();
    const outside = await s.createPage(null, "Outside");
    await expect(
      s.createSharedSubpage({
        rootId,
        parentId: outside.id,
        shareVersion: version,
        title: "nope",
        visitorName: "Ada",
      }),
    ).rejects.toBeInstanceOf(ShareAccessNotFoundError);
    await s.deletePage(childId);
    await expect(
      s.createSharedSubpage({
        rootId,
        parentId: childId,
        shareVersion: version,
        title: "nope",
        visitorName: "Ada",
      }),
    ).rejects.toBeInstanceOf(ShareAccessNotFoundError);
  });

  it(
    "stops at the descendant ceiling and counts only live pages",
    async () => {
      const { s, rootId, childId, version } = await editableRoot();
      const fillers: string[] = [];
      for (let i = 0; i < MAX_SHARE_SUBTREE_PAGES - 2; i += 1) {
        fillers.push((await s.createPage(rootId, `Filler ${i}`)).id);
      }
      const make = (title: string) =>
        s.createSharedSubpage({
          rootId,
          parentId: childId,
          shareVersion: version,
          title,
          visitorName: "Ada",
        });
      // child + 198 fillers = 199 live descendants: one seat left.
      await expect(make("the last seat")).resolves.toMatchObject({
        title: "the last seat",
      });
      await expect(make("one too many")).rejects.toBeInstanceOf(
        ShareSubtreeFullError,
      );
      await s.deletePage(fillers[0]);
      await expect(make("after a trash")).resolves.toMatchObject({
        title: "after a trash",
      });
    },
    60_000,
  );

  it("saves an attachment with nothing relaxed and refuses one on a revoked root", async () => {
    const { s, rootId, childId, version } = await editableRoot();
    const saved = await s.saveSharedAttachment({
      rootId,
      targetId: childId,
      shareVersion: version,
      file: shot(),
    });
    expect(saved.url).toMatch(/^\/_attachments-v2\/[a-f0-9]{64}\.png$/);
    expect(saved).toMatchObject({
      name: "shot.png",
      size: PNG.byteLength,
      type: "image/png",
    });
    await expect(
      s.saveSharedAttachment({
        rootId,
        targetId: childId,
        shareVersion: version,
        file: {
          data: new Uint8Array([1, 2, 3]),
          originalName: "shot.png",
          mimeType: "image/png",
        },
      }),
    ).rejects.toBeInstanceOf(AttachmentValidationError);

    await s.configureShare(rootId, { enabled: false });
    await expect(
      s.saveSharedAttachment({
        rootId,
        targetId: childId,
        shareVersion: version,
        file: shot(),
      }),
    ).rejects.toBeInstanceOf(ShareAccessNotFoundError);
  });

  it("404s a subpage and an upload queued behind a revoke and leaves nothing behind", async () => {
    const { s, root, rootId, childId } = await editableRoot();
    const version = await authorisedVersion(s, rootId, childId);

    const revoked = queued(s.configureShare(rootId, { enabled: false }));
    const create = queued(
      s.createSharedSubpage({
        rootId,
        parentId: childId,
        shareVersion: version,
        title: "late note",
        visitorName: "Ada",
      }),
    );
    const upload = queued(
      s.saveSharedAttachment({
        rootId,
        targetId: childId,
        shareVersion: version,
        file: shot(),
      }),
    );

    await revoked;
    await expect(create).rejects.toBeInstanceOf(ShareAccessNotFoundError);
    await expect(upload).rejects.toBeInstanceOf(ShareAccessNotFoundError);
    expect(s.readDirectChildren(childId)).toEqual([]);
    await expect(
      fs.readdir(path.join(s.resolve(childId))),
    ).resolves.toEqual(["index.md"]);
    await expect(
      fs.readdir(path.join(root, "_attachments")).catch(() => []),
    ).resolves.toEqual([]);
  });

  it("names a store failure on a visitor upload without the importer's vocabulary", async () => {
    const { s, root, rootId, childId, version } = await editableRoot();
    const attachments = path.join(root, "_attachments");
    await fs.rm(attachments, { recursive: true, force: true });
    await fs.writeFile(attachments, "not a directory");
    await expect(
      s.saveSharedAttachment({
        rootId,
        targetId: childId,
        shareVersion: version,
        file: shot(),
      }),
    ).rejects.toBeInstanceOf(AttachmentStoreUnavailableError);
    await expect(
      s.saveSharedAttachment({
        rootId,
        targetId: childId,
        shareVersion: version,
        file: {
          data: new Uint8Array([1, 2, 3]),
          originalName: "shot.png",
          mimeType: "image/png",
        },
      }),
    ).rejects.toBeInstanceOf(AttachmentValidationError);
  });

  it("serializes updatedByName only beside updatedBy: visitor", () => {
    const base = {
      id: "p1",
      title: "T",
      order: "a0",
      created: "2026-01-01T00:00:00.000Z",
      updated: "2026-01-01T00:00:00.000Z",
    };
    expect(
      serializePage({ ...base, updatedBy: "visitor", updatedByName: "Ada" }, ""),
    ).toContain("updatedByName: Ada");
    for (const updatedBy of ["me", "claude", undefined] as const) {
      const meta: PageMeta = { ...base, updatedBy, updatedByName: "Ada" };
      expect(serializePage(meta, "")).not.toContain("updatedByName");
      // serializePage is pure; taking the stale name out of the live entry is
      // serializeLivePage's job, which every writer goes through.
      expect(meta.updatedByName).toBe("Ada");
      expect(serializeLivePage(meta, "")).not.toContain("updatedByName");
      expect(meta.updatedByName).toBeUndefined();
    }
  });

  it("drops the visitor name when an owner writes next, in the file and in the tree", async () => {
    const { s, rootId, childId, version } = await editableRoot();
    const visitorWrite = (markdown: string) =>
      s.writeSharedPage({
        rootId,
        targetId: childId,
        shareVersion: version,
        markdown,
        visitorName: "Ada",
      });
    const childNode = (): TreeNode => {
      const find = (nodes: TreeNode[]): TreeNode | undefined => {
        for (const node of nodes) {
          if (node.id === childId) return node;
          const nested = find(node.children);
          if (nested) return nested;
        }
        return undefined;
      };
      const node = find(s.getTree());
      if (!node) throw new Error("child missing from tree");
      return node;
    };
    const expectOwner = async (by: "me" | "claude") => {
      const raw = await readIndexRaw(s, childId);
      expect(raw).toContain(`updatedBy: ${by}`);
      expect(raw).not.toContain("updatedByName");
      expect(childNode().updatedBy).toBe(by);
      expect(childNode().updatedByName).toBeUndefined();
      expect((await s.readPage(childId)).meta.updatedByName).toBeUndefined();
    };

    await visitorWrite("from Ada");
    expect(childNode()).toMatchObject({
      updatedBy: "visitor",
      updatedByName: "Ada",
    });
    await s.writePage(childId, "owner rewrite", undefined, "me");
    await expectOwner("me");

    await visitorWrite("from Ada again");
    await s.appendPage(childId, "owner appendix", "claude");
    await expectOwner("claude");

    await visitorWrite("from Ada once more");
    await s.updateMeta(childId, { title: "Renamed", by: "me" });
    await expectOwner("me");
  });

  const attachmentName = (url: string) => url.split("/").pop()!;

  it("refuses a write that names an attachment this root does not own", async () => {
    const { s, rootId, childId, version } = await editableRoot();
    const mine = await s.saveSharedAttachment({
      rootId,
      targetId: childId,
      shareVersion: version,
      file: { ...shot(), originalName: "mine.png" },
    });
    const foreign = await s.saveAttachment({
      ...shot(),
      originalName: "private.png",
    });

    await expect(
      s.writeSharedPage({
        rootId,
        targetId: childId,
        shareVersion: version,
        markdown: `![](${mine.url})`,
        visitorName: "Ada",
      }),
    ).resolves.toBeTruthy();

    const refused = s.writeSharedPage({
      rootId,
      targetId: childId,
      shareVersion: version,
      markdown: `![](${mine.url})\n\n![](${foreign.url})`,
      visitorName: "Ada",
    });
    await expect(refused).rejects.toBeInstanceOf(ShareAttachmentScopeError);
    await expect(refused).rejects.toMatchObject({
      attachment: attachmentName(foreign.url),
    });
    expect((await s.readPage(childId)).markdown).toBe(`![](${mine.url})`);
  });

  it("refuses a write whose link carries a scheme the owner's editor would run", async () => {
    const { s, rootId, childId, version } = await editableRoot();
    // The owner's editor is not sanitized, so a visitor's javascript: href
    // becomes a live anchor in the owner's DOM at /p/. Refused, not stripped:
    // a silent rewrite would hand the visitor back a body they did not write
    // and put the editor's draft out of step with the file.
    for (const href of [
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "javascript&#58;alert(1)",
    ]) {
      const refused = s.writeSharedPage({
        rootId,
        targetId: childId,
        shareVersion: version,
        markdown: `[read this](${href})`,
        visitorName: "Ada",
      });
      await expect(refused, href).rejects.toBeInstanceOf(ShareLinkSchemeError);
      await expect(refused, href).rejects.toMatchObject({ destination: href });
    }
    expect((await s.readPage(childId)).markdown).toBe("");

    // The three a note has a reason to carry still land.
    await expect(
      s.writeSharedPage({
        rootId,
        targetId: childId,
        shareVersion: version,
        markdown: "[a](https://brain.test) [b](mailto:ada@brain.test) [c](/p/x)",
        visitorName: "Ada",
      }),
    ).resolves.toBeTruthy();
  });

  it("refuses a write that names media on another site, which would beacon the owner", async () => {
    const { s, rootId, childId, version } = await editableRoot();
    // The /share policy blocks a remote image for other visitors. The owner
    // reads the same body in their own editor and in the history preview,
    // neither of which carries that policy, so the refusal has to be here.
    for (const reference of [
      "![](https://example.invalid/x.png)",
      "![](//example.invalid/x.png)",
      '<img src="https://example.invalid/x.png">',
      '<video src="https://example.invalid/v.mp4"></video>',
    ]) {
      const refused = s.writeSharedPage({
        rootId,
        targetId: childId,
        shareVersion: version,
        markdown: reference,
        visitorName: "Ada",
      });
      await expect(refused, reference).rejects.toBeInstanceOf(
        ShareRemoteMediaError,
      );
    }
    expect((await s.readPage(childId)).markdown).toBe("");

    // A link to another site is not a fetch, and an uploaded image is local.
    const mine = await s.saveSharedAttachment({
      rootId,
      targetId: childId,
      shareVersion: version,
      file: { ...shot(), originalName: "mine.png" },
    });
    await expect(
      s.writeSharedPage({
        rootId,
        targetId: childId,
        shareVersion: version,
        markdown: `[read this](https://example.invalid/page)\n\n![](${mine.url})`,
        visitorName: "Ada",
      }),
    ).resolves.toBeTruthy();
  });

  it("refuses a backslash standing in for the slash that starts an authority", async () => {
    const { s, rootId, childId, version } = await editableRoot();
    const BS = String.fromCharCode(92);
    // A browser reads these as //evil.test and fetches from it. Only the
    // Markdown form below survives CommonMark unescaped; the other two reach
    // the owner through raw HTML, which the history preview renders as markup.
    for (const body of [
      `![](/${BS}evil.test/x.gif)`,
      `<img src="/${BS}evil.test/x.gif">`,
      `<img src="${BS}${BS}evil.test/x.gif">`,
      `<img src="${BS}/evil.test/x.gif">`,
      "![](///evil.test/x.gif)",
      "![](/&#92;evil.test/x.gif)",
    ]) {
      await expect(
        s.writeSharedPage({
          rootId,
          targetId: childId,
          shareVersion: version,
          markdown: body,
          visitorName: "Ada",
        }),
        body,
      ).rejects.toBeInstanceOf(ShareRemoteMediaError);
    }
    expect((await s.readPage(childId)).markdown).toBe("");
  });

  it("keeps a visitor's own upload usable when they move it between pages", async () => {
    const { s, rootId, childId, version } = await editableRoot();
    const second = await s.createPage(rootId, "Second");
    const mine = await s.saveSharedAttachment({
      rootId,
      targetId: childId,
      shareVersion: version,
      file: { ...shot(), originalName: "mine.png" },
    });
    const write = (targetId: string, markdown: string) =>
      s.writeSharedPage({
        rootId,
        targetId,
        shareVersion: version,
        markdown,
        visitorName: "Ada",
      });

    await write(childId, `![](${mine.url})`);
    // The cut, saved on its own: nothing under the root shows the image now.
    await write(childId, "moved it");
    // The paste. An upload's home root grants it with no live page behind it,
    // so the live-reference rule that bites an owner's image does not bite
    // the visitor's own upload.
    await expect(write(second.id, `![](${mine.url})`)).resolves.toBeTruthy();
  });

  it("diffs against index.md, not the visitor's baseMarkdown", async () => {
    const { s, rootId, childId, version } = await editableRoot();
    const foreign = await s.saveAttachment({
      ...shot(),
      originalName: "private.png",
    });
    const current = await s.writeSharedPage({
      rootId,
      targetId: childId,
      shareVersion: version,
      markdown: "plain text",
      visitorName: "Ada",
    });

    // A fabricated baseMarkdown claiming the reference was already there, with
    // a rev that matches. writePage ignores expectedMarkdown when the rev is
    // current, and so must the diff.
    await expect(
      s.writeSharedPage({
        rootId,
        targetId: childId,
        shareVersion: version,
        markdown: `![](${foreign.url})`,
        expectedRev: current.rev,
        expectedMarkdown: `![](${foreign.url})`,
        visitorName: "Ada",
      }),
    ).rejects.toBeInstanceOf(ShareAttachmentScopeError);
    expect((await s.readPage(childId)).markdown).toBe("plain text");
  });

  it("keeps a reference the page already held, wherever it came from", async () => {
    const { s, rootId, childId, version } = await editableRoot();
    await s.writeSharedPage({
      rootId,
      targetId: childId,
      shareVersion: version,
      markdown: "first visit builds the baseline",
      visitorName: "Ada",
    });
    // The owner adds an attachment after the baseline exists. A visitor who
    // edits around it introduces nothing, so the diff has nothing to refuse.
    const later = await s.saveAttachment({
      ...shot(),
      originalName: "later.png",
    });
    await s.writePage(childId, `![](${later.url})`, undefined, "me");
    await expect(
      s.writeSharedPage({
        rootId,
        targetId: childId,
        shareVersion: version,
        markdown: `![](${later.url})\n\nand a caption`,
        visitorName: "Ada",
      }),
    ).resolves.toMatchObject({ markdown: `![](${later.url})\n\nand a caption` });
  });

  it("refuses an upload past the per-root quota and allows one that lands on it", async () => {
    const { s, root, rootId, childId, version } = await editableRoot();
    const scope = await readAttachmentScope(root);
    // Pre-load the ledger instead of uploading 200 MiB: one filler entry
    // leaves exactly one PNG of room.
    await writeAttachmentScope(
      root,
      recordUpload(
        recordBaseline(scope, rootId, []),
        "filler000001.bin",
        rootId,
        SHARE_ROOT_UPLOAD_BYTES - PNG.byteLength,
        "2026-09-05T10:00:00.000Z",
      ),
    );
    const upload = () =>
      s.saveSharedAttachment({
        rootId,
        targetId: childId,
        shareVersion: version,
        file: shot(),
      });
    const landed = await upload();
    await expect(upload()).rejects.toBeInstanceOf(ShareUploadQuotaError);

    const after = await readAttachmentScope(root);
    expect(Object.keys(after.uploads).sort()).toEqual(
      ["filler000001.bin", attachmentName(landed.url)].sort(),
    );
    await expect(fs.readdir(path.join(root, "_attachments"))).resolves.toEqual(
      [attachmentName(landed.url), "scope.json"].sort(),
    );
  });

  /** BYTES THE FOLDER ALREADY HOLDS ARE A GRANT, NOT A DEBT.
   *
   *  The name is the digest, so a visitor can upload bytes that are already on
   *  the disk: the owner's own private picture, or one the link itself shows.
   *  Nothing lands, so nothing may be charged. Charging for it was a quota a
   *  visitor could burn to the last byte at no disk cost and that no sweep could
   *  give back, because `forgetUploads` only fires when the sweep removes a file
   *  and the owner's page keeps this one forever.
   *
   *  The grant is still recorded. The visitor supplied these bytes, so naming
   *  them in their own page is theirs to do, which is the rule for any upload
   *  whose bytes no page shows yet. */
  it("charges a visitor nothing for bytes the notes folder already holds", async () => {
    const { s, root, rootId, childId, version } = await editableRoot();
    const picture = shot();
    const priv = await s.createPage(null, "The owner's own page");
    const owned = await s.saveAttachment(picture);
    await s.writePage(priv.id, `![](${owned.url})`, undefined, "me");
    const before = await fs.readdir(path.join(root, "_attachments"));

    const uploaded = await s.saveSharedAttachment({
      rootId,
      targetId: childId,
      shareVersion: version,
      file: picture,
    });

    expect(uploaded.url).toBe(owned.url);
    expect(
      (await fs.readdir(path.join(root, "_attachments"))).sort(),
    ).toEqual([...before, "scope.json"].sort());
    expect(rootUploadBytes(await readAttachmentScope(root), rootId)).toBe(0);
    // The grant stands, so the visitor may show what they uploaded.
    await expect(
      s.writeSharedPage({
        rootId,
        targetId: childId,
        shareVersion: version,
        markdown: `![](${uploaded.url})`,
        visitorName: "Ada",
      }),
    ).resolves.toMatchObject({ markdown: `![](${uploaded.url})` });
  });

  it("does not refuse bytes the folder already holds to a root with no quota left", async () => {
    const { s, root, rootId, childId, version } = await editableRoot();
    const picture = shot();
    const held = await s.saveAttachment(picture);
    const priv = await s.createPage(null, "The owner's own page");
    await s.writePage(priv.id, `![](${held.url})`, undefined, "me");
    // Full to the last byte, and nothing unreferenced for the sweep to reclaim.
    await writeAttachmentScope(
      root,
      recordUpload(
        recordBaseline(await readAttachmentScope(root), rootId, []),
        "filler000001.bin",
        rootId,
        SHARE_ROOT_UPLOAD_BYTES,
        "2026-09-05T10:00:00.000Z",
      ),
    );

    await expect(
      s.saveSharedAttachment({
        rootId,
        targetId: childId,
        shareVersion: version,
        file: picture,
      }),
    ).resolves.toMatchObject({ url: held.url });
    expect(rootUploadBytes(await readAttachmentScope(root), rootId)).toBe(
      SHARE_ROOT_UPLOAD_BYTES,
    );
  });

  it("keeps the charge on a visitor's own upload when they send it twice", async () => {
    const { s, root, rootId, childId, version } = await editableRoot();
    const picture = shot();
    const upload = () =>
      s.saveSharedAttachment({
        rootId,
        targetId: childId,
        shareVersion: version,
        file: picture,
      });

    const first = await upload();
    expect(rootUploadBytes(await readAttachmentScope(root), rootId)).toBe(
      PNG.byteLength,
    );
    // The bytes are on the disk and charged where they landed. A repeat wrote
    // nothing, and must not discharge what the first one paid for either.
    await expect(upload()).resolves.toMatchObject({ url: first.url });
    expect(rootUploadBytes(await readAttachmentScope(root), rootId)).toBe(
      PNG.byteLength,
    );
  });

  it("frees a root's quota when the sweep collects an unreferenced visitor upload", async () => {
    const { s, root, rootId, childId, version } = await editableRoot();
    const upload = () =>
      s.saveSharedAttachment({
        rootId,
        targetId: childId,
        shareVersion: version,
        file: shot(),
      });
    const orphan = await upload();
    // Pre-load the ledger so the orphan's bytes are the only room there was.
    await writeAttachmentScope(
      root,
      recordUpload(
        await readAttachmentScope(root),
        "filler000001.bin",
        rootId,
        SHARE_ROOT_UPLOAD_BYTES - PNG.byteLength,
        "2026-09-05T10:00:00.000Z",
      ),
    );
    await expect(upload()).rejects.toBeInstanceOf(ShareUploadQuotaError);

    // Nobody referenced the orphan. Age it past the grace window and purge
    // something, which is what runs the sweep.
    const old = new Date(Date.now() - 48 * 60 * 60 * 1000);
    await fs.utimes(
      path.join(root, "_attachments", attachmentName(orphan.url)),
      old,
      old,
    );
    const doomed = await s.createPage(null, "Doomed");
    await s.deletePage(doomed.id);
    await s.purgePage(doomed.id);

    const after = await readAttachmentScope(root);
    expect(after.uploads[attachmentName(orphan.url)]).toBeUndefined();
    expect(rootUploadBytes(after, rootId)).toBe(
      SHARE_ROOT_UPLOAD_BYTES - PNG.byteLength,
    );
    await expect(upload()).resolves.toMatchObject({ size: PNG.byteLength });
  });

  it("says so at startup when a root allows edits and no public origin is configured", async () => {
    const { s, root, rootId } = await editableRoot();
    expect((await s.readPage(rootId)).meta.shareEdit).toBe(true);
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    // The same notes folder, opened by a process whose BRAIN_PUBLIC_ORIGIN
    // was removed or given a trailing slash after the grant. configureShare
    // cannot see that happen; every visitor write from here is a 403 the
    // owner is given no reason for.
    const reopened = new Store(root, { publicOrigin: null });
    await reopened.init();

    expect(logged).toHaveBeenCalledTimes(1);
    expect(String(logged.mock.calls[0]?.[0])).toContain("BRAIN_PUBLIC_ORIGIN");

    // A folder with no editable share says nothing.
    logged.mockClear();
    await reopened.updateMeta(rootId, { public: false, by: "me" });
    const quiet = new Store(root, { publicOrigin: null });
    await quiet.init();
    expect(logged).not.toHaveBeenCalled();
    logged.mockRestore();
  });

  it("gives a full root its bytes back without waiting for an owner action", async () => {
    const { s, root, rootId, childId, version } = await editableRoot();
    const upload = () =>
      s.saveSharedAttachment({
        rootId,
        targetId: childId,
        shareVersion: version,
        file: shot(),
      });
    const orphan = await upload();
    await writeAttachmentScope(
      root,
      recordUpload(
        await readAttachmentScope(root),
        "filler000001.bin",
        rootId,
        SHARE_ROOT_UPLOAD_BYTES - PNG.byteLength,
        "2026-09-05T10:00:00.000Z",
      ),
    );
    // Nobody referenced the orphan, and nobody is going to: the visitor who
    // uploaded it closed the tab. Age it past the sweep's grace.
    const old = new Date(Date.now() - 48 * 60 * 60 * 1000);
    await fs.utimes(
      path.join(root, "_attachments", attachmentName(orphan.url)),
      old,
      old,
    );

    // No purge, no empty-trash, no owner at all. The refusal itself pays for
    // the walk, once, and the next visitor's upload lands.
    await expect(upload()).resolves.toMatchObject({ size: PNG.byteLength });
    const after = await readAttachmentScope(root);
    expect(after.uploads[attachmentName(orphan.url)]).toBeUndefined();
  });

  it("builds the baseline once, on the first visitor write, and grants nothing else", async () => {
    const { s, root, rootId, childId, version } = await editableRoot();
    const inBody = await s.saveAttachment({
      ...shot(),
      originalName: "already-here.png",
    });
    const asCover = await s.saveAttachment({
      ...shot(),
      originalName: "cover.png",
    });
    const inTrash = await s.saveAttachment({
      ...shot(),
      originalName: "trashed.png",
    });
    await s.writePage(childId, `![](${inBody.url})`, undefined, "me");
    await s.updateMeta(rootId, { cover: asCover.url, by: "me" });
    const trashed = await s.createPage(rootId, "Trashed", {
      markdown: `![](${inTrash.url})`,
    });
    await s.deletePage(trashed.id);
    expect(rootIsScoped(await readAttachmentScope(root), rootId)).toBe(false);

    await s.writeSharedPage({
      rootId,
      targetId: childId,
      shareVersion: version,
      markdown: `![](${inBody.url})\n\nand a note`,
      visitorName: "Ada",
    });

    const scope = await readAttachmentScope(root);
    expect(rootIsScoped(scope, rootId)).toBe(true);
    for (const url of [inBody.url, asCover.url]) {
      expect(attachmentGrantsRoot(scope, attachmentName(url), rootId)).toBe(true);
      expect(
        attachmentGrantsRoot(scope, attachmentName(url), "some-other-root"),
      ).toBe(false);
    }
    // A trashed descendant is not shown by the link, so a visitor cannot
    // resurface its image by naming it in a live page.
    expect(attachmentGrantsRoot(scope, attachmentName(inTrash.url), rootId)).toBe(
      false,
    );
    expect(attachmentGrantsRoot(scope, "unknown00001.png", rootId)).toBe(false);
  });

  /** The first visitor write, which is what puts the root in the index. */
  const scopeTheRoot = (
    s: Store,
    rootId: string,
    childId: string,
    version: number,
  ) =>
    s.writeSharedPage({
      rootId,
      targetId: childId,
      shareVersion: version,
      markdown: "first visit builds the baseline",
      visitorName: "Ada",
    });

  /** A SECOND LINK IN THE SAME NOTES FOLDER.
   *
   *  One file can now be carried by pages under two different links, because
   *  the saved name is the sha256 of the bytes. The index is keyed by that
   *  name, so both of the tests below are about what one key may say for two
   *  roots. Siblings, not nested: an overlapping enable is its own refusal. */
  async function secondEditableRoot(s: Store) {
    const page = await s.createPage(null, "Other shared root");
    const child = await s.createPage(page.id, "Other child");
    const before = await s.readShareScope(page.id);
    await s.configureShare(page.id, {
      enabled: true,
      expectedScopeToken: before.scopeToken,
      canEdit: true,
    });
    const version = (await s.readShareScope(page.id)).shareVersion;
    return { rootId: page.id, childId: child.id, version };
  }

  /** TWO VISITORS, ONE PICTURE, AND A LEDGER KEYED BY THE NAME.
   *
   *  An upload's entry in the index is the one grant that stands with no live
   *  page behind it: nothing shows the bytes yet and the visitor is the one who
   *  put them there. The name used to be a fresh nanoid, so two uploads were
   *  two entries and could not disagree. Now the second upload writes nothing
   *  and lands on the first one's key, so the entry has to hold both links or
   *  one visitor's next write is refused for a file they uploaded themselves.
   *
   *  The bytes stay charged to the link whose upload put them on the disk: the
   *  quota is about what lands in the notes folder, and the second upload
   *  landed nothing. */
  it("lets both links name a picture two visitors uploaded from the same bytes", async () => {
    const { s, root, rootId, childId, version } = await editableRoot();
    const other = await secondEditableRoot(s);
    const picture = shot();

    const mine = await s.saveSharedAttachment({
      rootId,
      targetId: childId,
      shareVersion: version,
      file: picture,
    });
    const theirs = await s.saveSharedAttachment({
      rootId: other.rootId,
      targetId: other.childId,
      shareVersion: other.version,
      file: picture,
    });
    expect(theirs.url).toBe(mine.url);

    await expect(
      s.writeSharedPage({
        rootId: other.rootId,
        targetId: other.childId,
        shareVersion: other.version,
        markdown: `![](${theirs.url})`,
        visitorName: "Bo",
      }),
    ).resolves.toMatchObject({ markdown: `![](${theirs.url})` });
    await expect(
      s.writeSharedPage({
        rootId,
        targetId: childId,
        shareVersion: version,
        markdown: `![](${mine.url})`,
        visitorName: "Ada",
      }),
    ).resolves.toMatchObject({ markdown: `![](${mine.url})` });

    const scope = await readAttachmentScope(root);
    expect(rootUploadBytes(scope, rootId)).toBe(PNG.byteLength);
    expect(rootUploadBytes(scope, other.rootId)).toBe(0);
  });

  it("grants one shared file only to the link whose page carries it", async () => {
    const { s, root, rootId, childId, version } = await editableRoot();
    const other = await secondEditableRoot(s);
    await scopeTheRoot(s, rootId, childId, version);
    await scopeTheRoot(s, other.rootId, other.childId, other.version);

    // Saved twice and one file, which is the whole reason this test exists:
    // before the name was the bytes, two links could not collide on one key.
    const picture = shot();
    const saved = await s.saveAttachment(picture);
    expect((await s.saveAttachment(picture)).url).toBe(saved.url);
    const name = attachmentName(saved.url);
    await s.writePage(childId, `![](${saved.url})`, undefined, "me");

    const scope = await readAttachmentScope(root);
    expect(attachmentGrantsRoot(scope, name, rootId)).toBe(true);
    // The second link shows no page that names the file, so the key it shares
    // with the first link does not put it on that link.
    expect(attachmentGrantsRoot(scope, name, other.rootId)).toBe(false);
  });

  it("keeps the second link's grant on a shared file when the first is revoked", async () => {
    const { s, root, rootId, childId, version } = await editableRoot();
    const other = await secondEditableRoot(s);
    await scopeTheRoot(s, rootId, childId, version);
    await scopeTheRoot(s, other.rootId, other.childId, other.version);

    const picture = shot();
    const saved = await s.saveAttachment(picture);
    expect((await s.saveAttachment(picture)).url).toBe(saved.url);
    const name = attachmentName(saved.url);
    await s.writePage(childId, `![](${saved.url})`, undefined, "me");
    await s.writePage(other.childId, `![](${saved.url})`, undefined, "me");
    expect(
      attachmentGrantsRoot(await readAttachmentScope(root), name, other.rootId),
    ).toBe(true);

    await s.configureShare(rootId, { enabled: false });

    // Revoking a link ends that link. It does not reach into a key another
    // link is standing on, and it does not take the bytes away.
    const scope = await readAttachmentScope(root);
    expect(attachmentGrantsRoot(scope, name, other.rootId)).toBe(true);
    await expect(
      fs.access(path.join(root, "_attachments", name)),
    ).resolves.toBeUndefined();
    await expect(
      resolveShareAccess(s, {
        rootId,
        targetId: childId,
        requestedVersion: String(version),
      }),
    ).rejects.toBeInstanceOf(ShareAccessNotFoundError);
  });

  it("grants an image the owner adds after the baseline was taken", async () => {
    const { s, root, rootId, childId, version } = await editableRoot();
    await scopeTheRoot(s, rootId, childId, version);
    const later = await s.saveAttachment({
      ...shot(),
      originalName: "later.png",
    });
    await s.writePage(childId, `![](${later.url})`, undefined, "me");

    const scope = await readAttachmentScope(root);
    expect(attachmentGrantsRoot(scope, attachmentName(later.url), rootId)).toBe(
      true,
    );
    expect(
      attachmentGrantsRoot(scope, attachmentName(later.url), "some-other-root"),
    ).toBe(false);
  });

  it("grants an image the owner appends after the baseline was taken", async () => {
    const { s, root, rootId, childId, version } = await editableRoot();
    await scopeTheRoot(s, rootId, childId, version);
    const later = await s.saveAttachment({
      ...shot(),
      originalName: "appended.png",
    });
    await s.appendPage(childId, `![](${later.url})`, "claude");

    const scope = await readAttachmentScope(root);
    expect(attachmentGrantsRoot(scope, attachmentName(later.url), rootId)).toBe(
      true,
    );
  });

  it("leaves the index unwritten when no root has ever been editable", async () => {
    const { s, root } = await tmpStore();
    const page = await s.createPage(null, "Private");
    const image = await s.saveAttachment({
      ...shot(),
      originalName: "own.png",
    });
    await s.writePage(page.id, `![](${image.url})`, undefined, "me");

    // Almost every owner write is this one, so it costs no ancestor walk and
    // no file write.
    await expect(
      fs.access(path.join(root, "_attachments", "scope.json")),
    ).rejects.toMatchObject({ code: "ENOENT" });
    expect(await readAttachmentScope(root)).toEqual({
      roots: [],
      uploads: {},
      baseline: {},
    });
  });

  it("grants an owner's image to every scoped root the page sits inside", async () => {
    const { s, root } = await tmpStore({ publicOrigin: "https://brain.test" });
    const outer = await s.createPage(null, "Outer");
    const inner = await s.createPage(outer.id, "Inner");
    const leaf = await s.createPage(inner.id, "Leaf");
    // A move can nest one editable root inside another after both were
    // enabled, which readShareScope reports as an overlap. The index can
    // hold an ancestor and a descendant of the same page at once.
    await writeAttachmentScope(root, {
      roots: [outer.id, inner.id],
      uploads: {},
      baseline: {},
    });
    const image = await s.saveAttachment({
      ...shot(),
      originalName: "leaf.png",
    });
    await s.writePage(leaf.id, `![](${image.url})`, undefined, "me");

    const scope = await readAttachmentScope(root);
    const name = attachmentName(image.url);
    expect(attachmentGrantsRoot(scope, name, outer.id)).toBe(true);
    expect(attachmentGrantsRoot(scope, name, inner.id)).toBe(true);
    expect(attachmentGrantsRoot(scope, name, leaf.id)).toBe(false);
  });

  it("grants nothing for an owner write into a trashed page", async () => {
    // A trashed page is not part of what the link shows, which is the rule
    // the first baseline walk already follows.
    const { s, root, rootId, childId, version } = await editableRoot();
    const trashed = await s.createPage(rootId, "Trashed");
    await scopeTheRoot(s, rootId, childId, version);
    await s.deletePage(trashed.id);
    const image = await s.saveAttachment({
      ...shot(),
      originalName: "trashed.png",
    });
    await s.writePage(trashed.id, `![](${image.url})`, undefined, "me");

    expect(
      attachmentGrantsRoot(
        await readAttachmentScope(root),
        attachmentName(image.url),
        rootId,
      ),
    ).toBe(false);
  });

  it("refuses a visitor a private attachment after the index is lost", async () => {
    const { s, root, rootId, childId, version } = await editableRoot();
    await scopeTheRoot(s, rootId, childId, version);
    const hidden = await s.saveAttachment({
      ...shot(),
      originalName: "hidden.png",
    });
    // A restore from before the index existed, or a corrupted file, reads as
    // an empty scope. The write boundary rebuilds the root's baseline from
    // the live subtree, so a name the subtree does not show is still refused.
    // The read boundary leans on this, which is why it is pinned here.
    await fs.rm(path.join(root, "_attachments", "scope.json"));
    await expect(
      s.writeSharedPage({
        rootId,
        targetId: childId,
        shareVersion: version,
        markdown: `![](${hidden.url})`,
        visitorName: "Ada",
      }),
    ).rejects.toBeInstanceOf(ShareAttachmentScopeError);
  });

  it("grants an image on a page the owner creates inside a scoped subtree", async () => {
    const { s, root, rootId, childId, version } = await editableRoot();
    await scopeTheRoot(s, rootId, childId, version);
    const image = await s.saveAttachment({
      ...shot(),
      originalName: "created.png",
    });
    const made = await s.createPage(childId, "Made", {
      markdown: `![](${image.url})`,
      by: "me",
    });

    const scope = await readAttachmentScope(root);
    expect(attachmentGrantsRoot(scope, attachmentName(image.url), rootId)).toBe(
      true,
    );
    // A duplicate goes through createPage, so the copy is granted too.
    await s.duplicatePage(made.id);
    expect(
      attachmentGrantsRoot(
        await readAttachmentScope(root),
        attachmentName(image.url),
        rootId,
      ),
    ).toBe(true);
  });

  it("grants the whole moved subtree when the owner drags a page into a scoped one", async () => {
    const { s, root, rootId, childId, version } = await editableRoot();
    await scopeTheRoot(s, rootId, childId, version);
    const onParent = await s.saveAttachment({
      ...shot(),
      originalName: "parent.png",
    });
    const onDescendant = await s.saveAttachment({
      ...shot(),
      originalName: "descendant.png",
    });
    const outside = await s.createPage(null, "Outside", {
      markdown: `![](${onParent.url})`,
      by: "me",
    });
    await s.createPage(outside.id, "Nested", {
      markdown: `![](${onDescendant.url})`,
      by: "me",
    });
    expect(
      attachmentGrantsRoot(
        await readAttachmentScope(root),
        attachmentName(onParent.url),
        rootId,
      ),
    ).toBe(false);

    await s.movePage(outside.id, childId, null, undefined, "me");

    const scope = await readAttachmentScope(root);
    for (const url of [onParent.url, onDescendant.url]) {
      expect(attachmentGrantsRoot(scope, attachmentName(url), rootId)).toBe(
        true,
      );
    }
  });

  it("stops letting a visitor name an image the owner has moved out of the root", async () => {
    const { s, root, rootId, childId, version } = await editableRoot();
    const image = await s.saveAttachment({
      ...shot(),
      originalName: "leaving.png",
    });
    const inside = await s.createPage(childId, "Inside", {
      markdown: `![](${image.url})`,
      by: "me",
    });
    await scopeTheRoot(s, rootId, childId, version);
    // While the page is inside, a visitor may put the image on another page.
    await expect(
      s.writeSharedPage({
        rootId,
        targetId: childId,
        shareVersion: version,
        markdown: `![](${image.url})`,
        visitorName: "Ada",
      }),
    ).resolves.toBeTruthy();
    await s.writePage(childId, "", undefined, "me");

    // A move out costs nothing: the index is not walked and the entry stays,
    // because introducing a reference is the rare path and a move is not.
    await s.movePage(inside.id, null, null, undefined, "me");
    const scope = await readAttachmentScope(root);
    expect(attachmentGrantsRoot(scope, attachmentName(image.url), rootId)).toBe(
      true,
    );
    expect(scope.roots).toEqual([rootId]);

    // What the entry no longer buys is a new reference. Nothing live under the
    // root shows this image now, so a visitor who saw it while the page was
    // inside cannot put it back on the link.
    await expect(
      s.writeSharedPage({
        rootId,
        targetId: childId,
        shareVersion: version,
        markdown: `![](${image.url})`,
        visitorName: "Ada",
      }),
    ).rejects.toBeInstanceOf(ShareAttachmentScopeError);
  });

  it("leaves a page that still shows the image able to keep showing it", async () => {
    const { s, root, rootId, childId, version } = await editableRoot();
    const image = await s.saveAttachment({
      ...shot(),
      originalName: "shared.png",
    });
    const staying = await s.createPage(childId, "Staying", {
      markdown: `![](${image.url})`,
      by: "me",
    });
    const leaving = await s.createPage(childId, "Leaving", {
      markdown: `![](${image.url})`,
      by: "me",
    });
    await scopeTheRoot(s, rootId, childId, version);
    await s.movePage(leaving.id, null, null, undefined, "me");

    // The live-reference test cannot darken a page that references the image,
    // by construction: the page holding it is the thing the test looks for.
    await expect(
      s.writeSharedPage({
        rootId,
        targetId: staying.id,
        shareVersion: version,
        markdown: `![](${image.url})\n\nplus a caption`,
        visitorName: "Ada",
      }),
    ).resolves.toBeTruthy();
    // And another page under the root may still name it, because it is live.
    await expect(
      s.writeSharedPage({
        rootId,
        targetId: childId,
        shareVersion: version,
        markdown: `![](${image.url})`,
        visitorName: "Ada",
      }),
    ).resolves.toBeTruthy();
    expect(
      attachmentGrantsRoot(
        await readAttachmentScope(root),
        attachmentName(image.url),
        rootId,
      ),
    ).toBe(true);
  });

  it("lets a visitor name the image they just uploaded, which no page shows yet", async () => {
    const { s, rootId, childId, version } = await editableRoot();
    const mine = await s.saveSharedAttachment({
      rootId,
      targetId: childId,
      shareVersion: version,
      file: { ...shot(), originalName: "mine.png" },
    });
    await expect(
      s.writeSharedPage({
        rootId,
        targetId: childId,
        shareVersion: version,
        markdown: `![](${mine.url})`,
        visitorName: "Ada",
      }),
    ).resolves.toBeTruthy();
  });

  it("follows an owner's move of a visitor's upload into a second shared root", async () => {
    const { s, root, rootId, childId, version } = await editableRoot();
    const mine = await s.saveSharedAttachment({
      rootId,
      targetId: childId,
      shareVersion: version,
      file: { ...shot(), originalName: "mine.png" },
    });
    await s.writeSharedPage({
      rootId,
      targetId: childId,
      shareVersion: version,
      markdown: `![](${mine.url})`,
      visitorName: "Ada",
    });

    // A second editable share elsewhere in the folder, scoped by its own
    // first visitor write.
    const second = await s.createPage(null, "Second root");
    const secondChild = await s.createPage(second.id, "Second child");
    const before = await s.readShareScope(second.id);
    await s.configureShare(second.id, {
      enabled: true,
      expectedScopeToken: before.scopeToken,
      canEdit: true,
    });
    const secondVersion = (await s.readShareScope(second.id)).shareVersion;
    await s.writeSharedPage({
      rootId: second.id,
      targetId: secondChild.id,
      shareVersion: secondVersion,
      markdown: "first visit builds the baseline",
      visitorName: "Bob",
    });

    // The owner moves the page carrying the upload into the second share. An
    // upload that belonged to exactly one root forever went dark here, with
    // no owner-visible signal and no action that repaired it.
    await s.movePage(childId, secondChild.id, null, undefined, "me");

    expect(
      attachmentGrantsRoot(
        await readAttachmentScope(root),
        attachmentName(mine.url),
        second.id,
      ),
    ).toBe(true);
  });

  it("scopes every shared ancestor of the page a visitor writes, not only the root they wrote through", async () => {
    // Two overlapping shares, the narrower one read-only. Before this, the
    // narrower root stayed unscoped, so the read boundary fell back to the
    // reference check for a page that by then held visitor Markdown, and a
    // visitor of the wider share could widen what the narrower link served.
    const { s, root } = await tmpStore({ publicOrigin: "https://brain.test" });
    const wide = await s.createPage(null, "Wide");
    const narrow = await s.createPage(wide.id, "Narrow");
    const leaf = await s.createPage(narrow.id, "Leaf");
    const before = await s.readShareScope(wide.id);
    await s.configureShare(wide.id, {
      enabled: true,
      expectedScopeToken: before.scopeToken,
      canEdit: true,
    });
    // configureShare and movePage both refuse to nest one share inside
    // another, so the legacy metadata patch is the path that reaches the
    // overlap. It has no such guard.
    await s.updateMeta(narrow.id, { public: true, by: "me" });
    const wideVersion = (await s.readShareScope(wide.id)).shareVersion;

    await s.writeSharedPage({
      rootId: wide.id,
      targetId: leaf.id,
      shareVersion: wideVersion,
      markdown: "a visitor was here",
      visitorName: "Ada",
    });

    const scope = await readAttachmentScope(root);
    expect([...scope.roots].sort()).toEqual([wide.id, narrow.id].sort());
  });

  it("grants an image again when the owner restores a page into a scoped subtree", async () => {
    const { s, root, rootId, childId, version } = await editableRoot();
    const image = await s.saveAttachment({
      ...shot(),
      originalName: "restored.png",
    });
    const trashed = await s.createPage(childId, "Trashed", {
      markdown: `![](${image.url})`,
      by: "me",
    });
    await s.deletePage(trashed.id);
    await scopeTheRoot(s, rootId, childId, version);
    // The first walk skipped it, because the link did not show it.
    expect(
      attachmentGrantsRoot(
        await readAttachmentScope(root),
        attachmentName(image.url),
        rootId,
      ),
    ).toBe(false);

    await s.restorePage(trashed.id);

    expect(
      attachmentGrantsRoot(
        await readAttachmentScope(root),
        attachmentName(image.url),
        rootId,
      ),
    ).toBe(true);
  });

  it("grants an image a Notion import lands inside a scoped subtree", async () => {
    const { s, root, rootId, childId, version } = await editableRoot();
    await scopeTheRoot(s, rootId, childId, version);
    const reserved = await reserveNotionImport(s, {
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      parentId: childId,
      title: "Imported",
    });
    if (reserved.status !== "reserved") throw new Error("expected reservation");
    const saved = await saveNotionAttachment(
      s,
      NOTION_PAGE,
      SOURCE_A,
      reserved.reservationToken,
      shot(),
    );
    const markdown = `![](${saved.url})`;
    await s.finalizeNotionImport({
      notionId: NOTION_PAGE,
      sourceHash: SOURCE_A,
      conversionHash: conversionHash(
        SOURCE_A,
        "Imported",
        markdown,
        undefined,
        undefined,
        childId,
      ),
      reservationToken: reserved.reservationToken,
      markdown,
    });

    expect(
      attachmentGrantsRoot(
        await readAttachmentScope(root),
        attachmentName(saved.url),
        rootId,
      ),
    ).toBe(true);
  });

  it("grants the pictures of a sibling that a restore makes visible again", async () => {
    const { s, root, rootId, childId, version } = await editableRoot();
    const image = await s.saveAttachment({
      ...shot(),
      originalName: "sibling.png",
    });
    const folder = await s.createPage(childId, "Folder");
    const restored = await s.createPage(folder.id, "Restored");
    await s.createPage(folder.id, "Sibling", {
      markdown: `![](${image.url})`,
      by: "me",
    });
    await s.deletePage(folder.id);
    await scopeTheRoot(s, rootId, childId, version);
    expect(
      attachmentGrantsRoot(
        await readAttachmentScope(root),
        attachmentName(image.url),
        rootId,
      ),
    ).toBe(false);

    // Restoring one page clears the deleted flag on the folder above it, so
    // the sibling is back on the link too.
    await s.restorePage(restored.id);

    expect(
      attachmentGrantsRoot(
        await readAttachmentScope(root),
        attachmentName(image.url),
        rootId,
      ),
    ).toBe(true);
  });

  it("hands a scoped root inside the restored folder nothing from outside it", async () => {
    const { s, root, rootId, childId, version } = await editableRoot();
    await scopeTheRoot(s, rootId, childId, version);
    const image = await s.saveAttachment({
      ...shot(),
      originalName: "beside.png",
    });
    const folder = await s.createPage(childId, "Folder");
    const inner = await s.createPage(folder.id, "Inner");
    const deep = await s.createPage(inner.id, "Deep");
    await s.createPage(folder.id, "Beside", {
      markdown: `![](${image.url})`,
      by: "me",
    });
    // A second scoped root, inside the folder that is about to be trashed.
    const seeded = await readAttachmentScope(root);
    await writeAttachmentScope(root, { ...seeded, roots: [rootId, inner.id] });
    await s.deletePage(folder.id);

    await s.restorePage(deep.id);

    const scope = await readAttachmentScope(root);
    const name = attachmentName(image.url);
    expect(attachmentGrantsRoot(scope, name, rootId)).toBe(true);
    // Beside sits outside inner, so inner's link never showed it.
    expect(attachmentGrantsRoot(scope, name, inner.id)).toBe(false);
  });

  it("grants nothing when the move that would carry the pictures in fails", async () => {
    const { s, root, rootId, childId, version } = await editableRoot();
    await scopeTheRoot(s, rootId, childId, version);
    const image = await s.saveAttachment({
      ...shot(),
      originalName: "failed.png",
    });
    const outside = await s.createPage(null, "Outside");
    await s.createPage(outside.id, "Carried", {
      markdown: `![](${image.url})`,
      by: "me",
    });
    // The move reads the moved page's own index.md. Without it the move
    // fails and the subtree never enters the share.
    await fs.rm(path.join(s.resolve(outside.id), "index.md"));

    await expect(
      s.movePage(outside.id, childId, null, undefined, "me"),
    ).rejects.toThrow();

    expect(
      attachmentGrantsRoot(
        await readAttachmentScope(root),
        attachmentName(image.url),
        rootId,
      ),
    ).toBe(false);
  });

  it("walks no subtree for a move under no scoped root while another root is scoped", async () => {
    const { s, root, rootId, childId, version } = await editableRoot();
    await scopeTheRoot(s, rootId, childId, version);
    const image = await s.saveAttachment({
      ...shot(),
      originalName: "elsewhere.png",
    });
    const away = await s.createPage(null, "Away", {
      markdown: `![](${image.url})`,
      by: "me",
    });
    const other = await s.createPage(null, "Other");
    const walk = vi.spyOn(
      s as unknown as {
        subtreeAttachmentNamesUnlocked: (id: string) => Promise<string[]>;
      },
      "subtreeAttachmentNamesUnlocked",
    );

    await s.movePage(away.id, other.id, null, undefined, "me");

    expect(walk).not.toHaveBeenCalled();
    walk.mockRestore();
    expect(
      attachmentGrantsRoot(
        await readAttachmentScope(root),
        attachmentName(image.url),
        rootId,
      ),
    ).toBe(false);
  });

  it("does not fail an upload whose bytes landed because the ledger write did not", async () => {
    const { s, root, rootId, childId, version } = await editableRoot();
    // A scope.json that cannot be written: the atomic rename lands on a
    // directory. Standing in for a full disk, or an _attachments whose
    // identity changed under the write.
    await fs.mkdir(path.join(root, "_attachments", "scope.json"), {
      recursive: true,
    });
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    const saved = await s.saveSharedAttachment({
      rootId,
      targetId: childId,
      shareVersion: version,
      file: { ...shot(), originalName: "landed.png" },
    });

    // The bytes are on the disk, so the caller hears that and not a 500 that
    // would make it retry and land a second copy against the same quota.
    expect(saved.url).toContain("/_attachments-v2/");
    await expect(
      fs.stat(path.join(root, "_attachments", attachmentName(saved.url))),
    ).resolves.toBeTruthy();
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
  });

  it("takes a baseline when a page becomes public with a scoped root already inside it", async () => {
    // The other half of the overlap. A visitor writes first, scoping the inner
    // root; the owner shares an ancestor afterwards. The new link's subtree
    // already holds visitor Markdown, so the reference check alone must not
    // decide for it.
    const { s, root } = await tmpStore({ publicOrigin: "https://brain.test" });
    const outer = await s.createPage(null, "Outer");
    const inner = await s.createPage(outer.id, "Inner");
    const child = await s.createPage(inner.id, "Child");
    const image = await s.saveAttachment({
      ...shot(),
      originalName: "owned.png",
    });
    await s.writePage(child.id, `![](${image.url})`, undefined, "me");
    const before = await s.readShareScope(inner.id);
    await s.configureShare(inner.id, {
      enabled: true,
      expectedScopeToken: before.scopeToken,
      canEdit: true,
    });
    const version = (await s.readShareScope(inner.id)).shareVersion;
    await s.writeSharedPage({
      rootId: inner.id,
      targetId: child.id,
      shareVersion: version,
      markdown: `![](${image.url})\n\na visitor was here`,
      visitorName: "Ada",
    });
    expect((await readAttachmentScope(root)).roots).toEqual([inner.id]);

    await s.updateMeta(outer.id, { public: true, by: "me" });

    const scope = await readAttachmentScope(root);
    expect([...scope.roots].sort()).toEqual([inner.id, outer.id].sort());
    expect(
      attachmentGrantsRoot(scope, attachmentName(image.url), outer.id),
    ).toBe(true);
  });

  it("takes a baseline when the page becomes public by absorbing the scoped root inside it", async () => {
    // The same overlap arriving by the other route. The fold makes the outer
    // page the one authority for a subtree that already holds visitor
    // Markdown, so it owes the same walk the enable path above owes — without
    // it the new root grants no picture the inner link was showing.
    const { s, root } = await tmpStore({ publicOrigin: "https://brain.test" });
    const outer = await s.createPage(null, "Outer");
    const inner = await s.createPage(outer.id, "Inner");
    const child = await s.createPage(inner.id, "Child");
    const image = await s.saveAttachment({
      ...shot(),
      originalName: "folded.png",
    });
    await s.writePage(child.id, `![](${image.url})`, undefined, "me");
    const before = await s.readShareScope(inner.id);
    await s.configureShare(inner.id, {
      enabled: true,
      expectedScopeToken: before.scopeToken,
      canEdit: true,
    });
    const version = (await s.readShareScope(inner.id)).shareVersion;
    await s.writeSharedPage({
      rootId: inner.id,
      targetId: child.id,
      shareVersion: version,
      markdown: `![](${image.url})\n\na visitor was here`,
      visitorName: "Ada",
    });
    expect((await readAttachmentScope(root)).roots).toEqual([inner.id]);

    const disclosed = await s.readShareScope(outer.id);
    await s.absorbNestedShares(outer.id, {
      expectedScopeToken: disclosed.scopeToken,
    });

    const scope = await readAttachmentScope(root);
    expect([...scope.roots].sort()).toEqual([inner.id, outer.id].sort());
    expect(
      attachmentGrantsRoot(scope, attachmentName(image.url), outer.id),
    ).toBe(true);
  });

  it("leaves the index unwritten on create, duplicate, move and restore when no root has ever been editable", async () => {
    const { s, root } = await tmpStore();
    const image = await s.saveAttachment({
      ...shot(),
      originalName: "own.png",
    });
    const home = await s.createPage(null, "Home");
    const page = await s.createPage(home.id, "Page", {
      markdown: `![](${image.url})`,
      by: "me",
    });
    await s.duplicatePage(page.id);
    await s.movePage(page.id, null, null, undefined, "me");
    await s.deletePage(page.id);
    await s.restorePage(page.id);

    await expect(
      fs.access(path.join(root, "_attachments", "scope.json")),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("hands a visitor no new reference of their own after an owner extends the baseline", async () => {
    const { s, root, rootId, childId, version } = await editableRoot();
    await scopeTheRoot(s, rootId, childId, version);
    const shown = await s.saveAttachment({
      ...shot(),
      originalName: "shown.png",
    });
    const hidden = await s.saveAttachment({
      ...shot(),
      originalName: "hidden.png",
    });
    await s.writePage(childId, `![](${shown.url})`, undefined, "me");

    await expect(
      s.writeSharedPage({
        rootId,
        targetId: childId,
        shareVersion: version,
        markdown: `![](${shown.url})\n\nand a caption`,
        visitorName: "Ada",
      }),
    ).resolves.toBeTruthy();
    await expect(
      s.writeSharedPage({
        rootId,
        targetId: childId,
        shareVersion: version,
        markdown: `![](${shown.url})\n\n![](${hidden.url})`,
        visitorName: "Ada",
      }),
    ).rejects.toBeInstanceOf(ShareAttachmentScopeError);
    expect(
      attachmentGrantsRoot(
        await readAttachmentScope(root),
        attachmentName(hidden.url),
        rootId,
      ),
    ).toBe(false);
  });
});

describe("the _tasks directory", () => {
  it("does not walk _tasks as a page tree", async () => {
    const { s, root } = await tmpStore();
    await fs.mkdir(path.join(root, "_tasks"), { recursive: true });
    await fs.writeFile(
      path.join(root, "_tasks", "task-alpha.md"),
      "---\nid: task-alpha\ntitle: Water the plants\ncreated: 2026-09-13T09:00:00.000Z\nupdated: 2026-09-13T09:00:00.000Z\n---\n",
    );
    await s.rebuild();
    expect(s.getTree().find((n) => n.title === "Water the plants")).toBeUndefined();
  });

  it("does not walk a subfolder of _tasks as a page", async () => {
    const { s, root } = await tmpStore();
    await fs.mkdir(path.join(root, "_tasks", "archive"), { recursive: true });
    await fs.writeFile(
      path.join(root, "_tasks", "archive", "index.md"),
      "---\nid: sneaky\ntitle: Not a page\n---\n",
    );
    await s.rebuild();
    expect(s.getTree().find((n) => n.id === "sneaky")).toBeUndefined();
  });
});

describe("task records", () => {
  const TODAY = "2026-09-13";
  const TOMORROW = "2026-09-14";
  /** A reader in UTC. Any read that can return a completion carries one. */
  const UTC = { offsetMinutes: 0 };

  async function taskFile(root: string, id: string): Promise<string> {
    return fs.readFile(path.join(root, "_tasks", `${id}.md`), "utf8");
  }

  /** The anchor the promote gesture mints, built the one way `task-lines.ts`
   *  builds one. A linked record with no anchor is refused by the schema: the
   *  anchor IS the link, and without it the reconcile has nothing to look for. */
  function anchorFor(text: string, line = 0) {
    const normalized = normalizeTaskText(text);
    return { text: normalized, hash: hashTaskText(normalized), ordinal: 0, line };
  }

  function captureEvents(): { types: string[]; stop: () => void } {
    const types: string[] = [];
    const onChange = (ev: { type: string }) => types.push(ev.type);
    brainEvents.on("change", onChange);
    return { types, stop: () => brainEvents.off("change", onChange) };
  }

  it("creates a task with a minted id and returns it in listTasks", async () => {
    const { s } = await tmpStore();
    const task = await s.createTask({ title: "Water the plants", when: TODAY });

    expect(task.id).toMatch(/^[A-Za-z0-9_-]{1,128}$/);
    expect(task.done).toBe(false);
    expect(s.listTasks(TODAY, { list: "today" }).map((t) => t.id)).toEqual([
      task.id,
    ]);
    expect(s.getTask(task.id)?.title).toBe("Water the plants");
  });

  it("writes through atomicWrite and lands the file at _tasks/<id>.md", async () => {
    const { s, root } = await tmpStore();
    const task = await s.createTask({ title: "Water the plants" });

    // Through the parser, not as a raw substring. `nanoid`'s alphabet holds
    // `-`, so one id in 64 starts with one, and js-yaml correctly quotes a
    // plain scalar that would: `id: '-V1StGXR8_Z5jdHi6B'` on disk, parsed back
    // as the same string. A `toContain("id: <id>")` misses that file and fails
    // one run in sixty-four for no fault of the code.
    expect(matter(await taskFile(root, task.id), { language: "yaml" }).data.id).toBe(
      task.id,
    );
    // atomicWrite renames its temp file into place, so none is left behind.
    const left = await fs.readdir(path.join(root, "_tasks"));
    expect(left).toEqual([`${task.id}.md`]);
  });

  it("refuses an id that is not [A-Za-z0-9_-]{1,128} before any path join", async () => {
    const { s } = await tmpStore();
    for (const id of ["", "with space", "a".repeat(129), "dot.dot"]) {
      expect(() => s.getTask(id)).toThrow();
      await expect(s.updateTask(id, { category: "x" })).rejects.toThrow();
      await expect(s.deleteTask(id)).rejects.toThrow();
    }
  });

  it("refuses a task id containing ../ and does not write outside the root", async () => {
    const { s, root } = await tmpStore();
    const outside = path.join(path.dirname(root), "escaped.md");

    await expect(s.updateTask("../escaped", { category: "x" })).rejects.toThrow();
    await expect(s.deleteTask("../../escaped")).rejects.toThrow();

    await expect(fs.access(outside)).rejects.toThrow();
  });

  it("updates when, deadline and category without touching title for a linked task", async () => {
    const { s, root } = await tmpStore();
    const meta = await s.createPage(null, "Groceries");
    const created = await s.createTask({
      title: "Buy milk",
      page: meta.id,
      anchor: { text: "buy milk", hash: "8f14e45fceea167a", ordinal: 0, line: 3 },
    });

    const updated = await s.updateTask(created.id, {
      when: TOMORROW,
      deadline: "2026-09-20",
      category: "home",
    });

    expect(updated.title).toBe("Buy milk");
    expect(updated.when).toBe(TOMORROW);
    expect(updated.deadline).toBe("2026-09-20");
    expect(updated.category).toBe("home");
    await expect(
      s.updateTask(created.id, { title: "Buy oat milk" }),
    ).rejects.toThrow(/title/);
    expect(await taskFile(root, created.id)).toContain("title: Buy milk");
  });

  it("never writes done into the file for a linked task", async () => {
    const { s, root } = await tmpStore();
    const meta = await s.createPage(null, "Groceries");
    const written = await s.writePage(meta.id, "- [ ] Buy milk", undefined, "me");
    const [line] = parseTaskLines(written.markdown);
    const created = await s.createTask({
      title: line.normalized,
      page: meta.id,
      anchor: {
        text: line.normalized,
        hash: line.hash,
        ordinal: line.ordinal,
        line: line.index,
      },
    });

    // Completing it writes the note's checkbox, not the record's `done`: the
    // box is the truth and a second copy of it would be a second answer.
    // `lib/store/store.tasks-reconcile.test.ts` owns that path whole.
    const done = await s.updateTask(created.id, { done: true });
    expect(done.done).toBe(true);

    const raw = await taskFile(root, created.id);
    expect(raw).not.toContain("done:");
    expect((await s.readPage(meta.id)).markdown).toContain("- [x] Buy milk");
  });

  it("completes a numbered task line, the one the index also reads", async () => {
    const { s } = await tmpStore();
    const meta = await s.createPage(null, "Groceries");
    const written = await s.writePage(meta.id, "1. [ ] Buy milk\n2) [ ] Buy eggs", undefined, "me");
    const lines = parseTaskLines(written.markdown);
    expect(lines).toHaveLength(2);
    const created = await s.createTask({
      title: lines[1].normalized,
      page: meta.id,
      anchor: {
        text: lines[1].normalized,
        hash: lines[1].hash,
        ordinal: lines[1].ordinal,
        line: lines[1].index,
      },
    });

    const done = await s.updateTask(created.id, { done: true });
    expect(done.done).toBe(true);
    expect((await s.readPage(meta.id)).markdown).toBe("1. [ ] Buy milk\n2) [x] Buy eggs");
  });

  it("refuses a task linked to a page with no anchor, at both ends", async () => {
    const { s, root } = await tmpStore();
    const meta = await s.createPage(null, "Groceries");

    // The anchor is the link. Without it the reconcile has nothing to look
    // for, so the record would be born broken: no checkbox to answer its
    // `done`, no line to refresh its title. The promote gesture always knows
    // the line, so the shape has no honest source and the schema refuses it.
    await expect(
      s.createTask({ title: "Buy milk", page: meta.id }),
    ).rejects.toThrow(/anchor/);

    // And a file somebody hand-wrote into that shape is skipped at load with
    // the schema's own reason, never read as a task and never detached.
    await fs.mkdir(path.join(root, "_tasks"), { recursive: true });
    await fs.writeFile(
      path.join(root, "_tasks", "task-broken.md"),
      `---\nid: task-broken\ntitle: Buy milk\npage: ${meta.id}\ncreated: '2026-09-13T09:00:00.000Z'\nupdated: '2026-09-13T09:00:00.000Z'\n---\n`,
    );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    let said = "";
    try {
      await s.rebuild();
      // Read before restoring: `mockRestore` clears the recorded calls.
      said = warn.mock.calls.flat().join(" ");
    } finally {
      warn.mockRestore();
    }

    expect(s.getTask("task-broken")).toBeNull();
    expect(said).toContain("page requires anchor");
    // Skipped, not rewritten and not deleted: it is still the person's file.
    await expect(
      fs.access(path.join(root, "_tasks", "task-broken.md")),
    ).resolves.toBeUndefined();
  });

  it("writes done and doneAt into the file for an unlinked task", async () => {
    const { s, root } = await tmpStore();
    const created = await s.createTask({ title: "Water the plants" });

    const done = await s.updateTask(created.id, { done: true });

    expect(done.done).toBe(true);
    // A full UTC instant. The reader's Logbook day is derived from it in the
    // reader's own zone, so the server writes no calendar day of its own.
    expect(done.doneAt).toMatch(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/);
    const raw = await taskFile(root, created.id);
    expect(raw).toContain("done: true");
    expect(raw).toContain("doneAt:");

    const reopened = await s.updateTask(created.id, { done: false });
    expect(reopened.done).toBe(false);
    expect(reopened.doneAt).toBeUndefined();
    expect(await taskFile(root, created.id)).not.toContain("doneAt:");
  });

  it("takes today only when it completes a repeating task", async () => {
    const { s } = await tmpStore();
    const plain = await s.createTask({ title: "Water the plants" });
    const repeating = await s.createTask({
      title: "Learn words",
      repeat: { freq: "daily" },
    });

    // Nothing else needs it, so anywhere else it is a caller mistake.
    await expect(
      s.updateTask(plain.id, { done: true, today: TODAY }),
    ).rejects.toThrow(/today/);
    await expect(
      s.updateTask(plain.id, { when: TODAY, today: TODAY }),
    ).rejects.toThrow(/today/);

    await expect(s.updateTask(repeating.id, { done: true })).rejects.toThrow(
      /bad_today/,
    );
    await expect(
      s.updateTask(repeating.id, { done: true, today: "2026-9-1" }),
    ).rejects.toThrow(/bad_today/);
    // And with it the completion is the rule's: the log takes the entry and
    // `when` moves on, so the record stays open on its next occurrence rather
    // than turning into a done one. `store.tasks-repeat.test.ts` owns the
    // whole of that path.
    await expect(
      s.updateTask(repeating.id, { done: true, today: TODAY }),
    ).resolves.toMatchObject({ done: false, when: TOMORROW });
  });

  it("serializes two patches so neither loses the other's field", async () => {
    const { s } = await tmpStore();
    const created = await s.createTask({ title: "Water the plants" });

    // Both callers read the record, merge their own field into it and write
    // the whole frontmatter back. Read outside the lock, the second write
    // lands whole and the first patch is gone with no error anywhere.
    await Promise.all([
      s.updateTask(created.id, { when: TODAY }),
      s.updateTask(created.id, { category: "home" }),
    ]);

    const task = s.getTask(created.id);
    expect(task?.when).toBe(TODAY);
    expect(task?.category).toBe("home");
  });

  it("refuses to link a task to a page that is not there", async () => {
    const { s } = await tmpStore();

    await expect(
      s.createTask({ title: "Buy milk", page: "page-missing" }),
    ).rejects.toThrow(/page not found/);
    expect(s.listTasks(TODAY, UTC)).toEqual([]);
  });

  it("refuses to link a task to a page in the trash", async () => {
    const { s } = await tmpStore();
    const meta = await s.createPage(null, "Groceries");
    await s.deletePage(meta.id);

    await expect(
      s.createTask({ title: "Buy milk", page: meta.id }),
    ).rejects.toThrow(/trash/);
    expect(s.listTasks(TODAY, UTC)).toEqual([]);
  });

  it("keeps a done record with no doneAt where listOf puts it", async () => {
    const { s, root } = await tmpStore();
    await fs.mkdir(path.join(root, "_tasks"), { recursive: true });
    // The crash case the spec names: the note has the tick and the record has
    // no instant yet. A hand edit reaches the same record.
    await fs.writeFile(
      path.join(root, "_tasks", "task-noinstant.md"),
      "---\nid: task-noinstant\ntitle: Water the plants\ndone: true\ncreated: '2026-09-13T09:00:00.000Z'\nupdated: '2026-09-13T09:00:00.000Z'\n---\n",
    );
    await s.rebuild();

    const view = s.getTask("task-noinstant");
    expect(view?.doneAt).toBeUndefined();
    expect(listOf(view as TaskView, TODAY)).toBe("logbook");
    expect(
      s.listTasks(TODAY, { list: "logbook", offsetMinutes: 0 }).map((t) => t.id),
    ).toEqual(["task-noinstant"]);
    expect(s.listTasks(TODAY, UTC).map((t) => t.id)).toEqual(["task-noinstant"]);
  });

  it("deletes the file and drops it from both index maps", async () => {
    const { s, root } = await tmpStore();
    const meta = await s.createPage(null, "Groceries");
    const created = await s.createTask({
      title: "Buy milk",
      page: meta.id,
      anchor: anchorFor("Buy milk"),
    });

    await s.deleteTask(created.id);

    expect(s.getTask(created.id)).toBeNull();
    expect(s.tasksForPage(meta.id)).toEqual([]);
    await expect(
      fs.access(path.join(root, "_tasks", `${created.id}.md`)),
    ).rejects.toThrow();
  });

  it("emits a StoreEvent of type task on create, update and delete", async () => {
    const { s } = await tmpStore();
    const seen = captureEvents();
    try {
      const created = await s.createTask({ title: "Water the plants" });
      await s.updateTask(created.id, { when: TODAY });
      await s.deleteTask(created.id);
    } finally {
      seen.stop();
    }
    expect(seen.types).toEqual(["task", "task", "task"]);
  });

  it("derives lists from listTasks(today) and not from anything stored", async () => {
    const { s, root } = await tmpStore();
    const created = await s.createTask({ title: "Water the plants", when: TOMORROW });

    expect(s.listTasks(TODAY, { list: "upcoming" }).map((t) => t.id)).toEqual([
      created.id,
    ]);
    expect(s.listTasks(TOMORROW, { list: "today" }).map((t) => t.id)).toEqual([
      created.id,
    ]);
    expect(s.listTasks(TODAY, { list: "today" })).toEqual([]);
    const raw = await taskFile(root, created.id);
    expect(raw).not.toContain("list:");
  });

  it("reloads the index on rebuild and keeps a hand-written record", async () => {
    const { s, root } = await tmpStore();
    await fs.mkdir(path.join(root, "_tasks"), { recursive: true });
    await fs.writeFile(
      path.join(root, "_tasks", "task-alpha.md"),
      "---\nid: task-alpha\ntitle: Water the plants\nwhen: '2026-09-13'\ncreated: '2026-09-13T09:00:00.000Z'\nupdated: '2026-09-13T09:00:00.000Z'\n---\n",
    );

    await s.rebuild();

    expect(s.getTask("task-alpha")?.title).toBe("Water the plants");
    expect(s.listTasks(TODAY, { list: "today" }).map((t) => t.id)).toEqual([
      "task-alpha",
    ]);
  });

  it("hides the tasks of a trashed page from every list", async () => {
    const { s } = await tmpStore();
    const meta = await s.createPage(null, "Groceries");
    const created = await s.createTask({
      title: "Buy milk",
      page: meta.id,
      anchor: anchorFor("Buy milk"),
      when: TODAY,
    });

    expect(s.listTasks(TODAY, UTC).map((t) => t.id)).toEqual([created.id]);
    await s.deletePage(meta.id);
    expect(s.listTasks(TODAY, UTC)).toEqual([]);
    // The record is still readable by id, which is what MCP answers 409 on.
    expect(s.getTask(created.id)?.page).toBe(meta.id);
  });

  it("files a completion under the reader's own day, not the UTC one", async () => {
    const { s, root } = await tmpStore();
    await fs.mkdir(path.join(root, "_tasks"), { recursive: true });
    await fs.writeFile(
      path.join(root, "_tasks", "task-evening.md"),
      "---\nid: task-evening\ntitle: Water the plants\ndone: true\ndoneAt: '2026-09-13T20:30:00.000Z'\ncreated: '2026-09-13T09:00:00.000Z'\nupdated: '2026-09-13T20:30:00.000Z'\n---\n",
    );
    await s.rebuild();

    // 20:30Z on the 13th is already the 14th in Dubai. The window is counted
    // in the reader's days, so the same record falls either side of it.
    const dubai = { list: "logbook" as const, offsetMinutes: 240 };
    expect(s.listTasks("2026-10-14", dubai).map((t) => t.id)).toEqual([
      "task-evening",
    ]);
    expect(
      s.listTasks("2026-10-14", { list: "logbook", offsetMinutes: 0 }),
    ).toEqual([]);
  });

  it("refuses a logbook read without the reader's offset", async () => {
    const { s } = await tmpStore();

    expect(() => s.listTasks(TODAY)).toThrow(/bad_offset/);
    expect(() => s.listTasks(TODAY, { list: "logbook" })).toThrow(/bad_offset/);
    expect(() =>
      s.listTasks(TODAY, { list: "logbook", offsetMinutes: 99_999 }),
    ).toThrow(/bad_offset/);
    // A list that cannot hold a completion needs no offset.
    expect(s.listTasks(TODAY, { list: "today" })).toEqual([]);
  });

  it("keeps the logbook to its 30 day window", async () => {
    const { s, root } = await tmpStore();
    await fs.mkdir(path.join(root, "_tasks"), { recursive: true });
    const record = (id: string, doneAt: string) =>
      `---\nid: ${id}\ntitle: Water the plants\ndone: true\ndoneAt: '${doneAt}'\ncreated: '2026-06-01T09:00:00.000Z'\nupdated: '${doneAt}'\n---\n`;
    await fs.writeFile(
      path.join(root, "_tasks", "task-recent.md"),
      record("task-recent", "2026-09-10T09:00:00.000Z"),
    );
    await fs.writeFile(
      path.join(root, "_tasks", "task-old.md"),
      record("task-old", "2026-07-01T09:00:00.000Z"),
    );
    await s.rebuild();

    expect(
      s.listTasks(TODAY, { list: "logbook", offsetMinutes: 0 }).map((t) => t.id),
    ).toEqual(["task-recent"]);
  });

  it("allTasks returns every record, trashed page and old completion included", async () => {
    const { s, root } = await tmpStore();
    await fs.mkdir(path.join(root, "_tasks"), { recursive: true });
    await fs.writeFile(
      path.join(root, "_tasks", "task-old.md"),
      `---\nid: task-old\ntitle: Renew the visa\ndone: true\ndoneAt: '2026-07-01T09:00:00.000Z'\ncreated: '2026-06-01T09:00:00.000Z'\nupdated: '2026-07-01T09:00:00.000Z'\n---\n`,
    );
    await s.rebuild();
    const meta = await s.createPage(null, "Trip");
    const linked = await s.createTask({
      title: "Book the flight",
      page: meta.id,
      anchor: anchorFor("Book the flight"),
    });
    const open = await s.createTask({ title: "Pack", when: TOMORROW });
    await s.deletePage(meta.id);

    // The list view drops both: one page is in the Trash, one completion is
    // older than the Logbook window.
    expect(s.listTasks(TODAY, UTC).map((t) => t.id)).toEqual([open.id]);
    expect(s.allTasks().map((t) => t.id).sort()).toEqual(
      [linked.id, open.id, "task-old"].sort(),
    );
  });

  it("pageTasks answers every record of one page, open, done, detached and out of the window", async () => {
    const { s, root } = await tmpStore();
    const meta = await s.createPage(null, "Trip");
    const other = await s.createPage(null, "Garden");
    const written = await s.writePage(
      meta.id,
      "- [ ] Book the flight",
      undefined,
      "me",
    );
    const [line] = parseTaskLines(written.markdown);
    const open = await s.createTask({
      title: line.normalized,
      page: meta.id,
      anchor: {
        text: line.normalized,
        hash: line.hash,
        ordinal: line.ordinal,
        line: line.index,
      },
    });
    const elsewhere = await s.createTask({
      title: "Water the plants",
      page: other.id,
      anchor: anchorFor("Water the plants"),
    });
    const unlinked = await s.createTask({ title: "Pack" });

    // A completion older than the Logbook window, still pointing at this
    // page. The list endpoint drops it, and the note's own line still needs
    // to read Done, which is why the lookup is by page and not by list.
    await fs.writeFile(
      path.join(root, "_tasks", "task-ancient.md"),
      `---\nid: task-ancient\ntitle: Renew the visa\npage: ${meta.id}\ndetachedAt: '2026-07-01T09:00:00.000Z'\ndone: true\ndoneAt: '2026-07-01T09:00:00.000Z'\ncreated: '2026-06-01T09:00:00.000Z'\nupdated: '2026-07-01T09:00:00.000Z'\n---\n`,
    );
    await s.rebuild();

    const found = s.pageTasks(meta.id);
    expect(found.map((t) => t.id).sort()).toEqual(
      [open.id, "task-ancient"].sort(),
    );
    expect(found.find((t) => t.id === "task-ancient")?.done).toBe(true);
    expect(found.map((t) => t.id)).not.toContain(elsewhere.id);
    expect(found.map((t) => t.id)).not.toContain(unlinked.id);
    // Out of the window for the list view, present here.
    expect(
      s.listTasks(TODAY, { list: "logbook", offsetMinutes: 0 }).map((t) => t.id),
    ).toEqual([]);
    expect(s.pageTasks("page-missing")).toEqual([]);
  });

  it("reads a task's hand written body, and the empty string when there is none", async () => {
    const { s, root } = await tmpStore();
    const plain = await s.createTask({ title: "Water the plants" });
    expect(await s.readTaskBody(plain.id)).toBe("");

    await fs.mkdir(path.join(root, "_tasks"), { recursive: true });
    await fs.writeFile(
      path.join(root, "_tasks", "task-noted.md"),
      `---\nid: task-noted\ntitle: Renew the visa\ndone: false\ncreated: '2026-09-01T09:00:00.000Z'\nupdated: '2026-09-01T09:00:00.000Z'\n---\nThe consulate wants two photos.\n`,
    );
    await s.rebuild();
    expect(await s.readTaskBody("task-noted")).toBe(
      "The consulate wants two photos.\n",
    );
    expect(await s.readTaskBody("task-missing")).toBe("");
  });

  it("keeps a hand written body when the record is written again", async () => {
    const { s, root } = await tmpStore();
    await fs.mkdir(path.join(root, "_tasks"), { recursive: true });
    await fs.writeFile(
      path.join(root, "_tasks", "task-noted.md"),
      `---\nid: task-noted\ntitle: Renew the visa\ndone: false\ncreated: '2026-09-01T09:00:00.000Z'\nupdated: '2026-09-01T09:00:00.000Z'\n---\nThe consulate wants two photos.\n`,
    );
    await s.rebuild();
    await s.updateTask("task-noted", { when: TOMORROW });
    expect(await s.readTaskBody("task-noted")).toBe(
      "The consulate wants two photos.\n",
    );
  });

  it("imports a record verbatim, id, timestamps, body and all", async () => {
    const { s } = await tmpStore();
    const record = {
      id: "task-imported",
      title: "Renew the visa",
      when: "2026-10-01",
      deadline: "2026-10-05",
      category: "Admin",
      done: true,
      doneAt: "2026-07-01T09:00:00.000Z",
      repeat: { freq: "weekly", byWeekday: ["mon"] },
      log: [
        { scheduled: "2026-06-22", completedAt: "2026-06-22T09:00:00.000Z" },
      ],
      created: "2026-06-01T09:00:00.000Z",
      updated: "2026-07-01T09:00:00.000Z",
    };
    const written = await s.importTask(record, "Two photos, no glasses.\n");

    expect(written).toEqual(record);
    expect(s.getTask("task-imported")).toMatchObject(record);
    expect(await s.readTaskBody("task-imported")).toBe(
      "Two photos, no glasses.\n",
    );
  });

  it("mints a fresh id when an imported record's id is already taken", async () => {
    const { s } = await tmpStore();
    const first = await s.createTask({ title: "Water the plants" });
    const clash = { ...s.allTasks()[0], title: "Water the plants again" };
    const written = await s.importTask(clash, "");

    expect(written.id).not.toBe(first.id);
    expect(s.getTask(first.id)?.title).toBe("Water the plants");
    expect(s.getTask(written.id)?.title).toBe("Water the plants again");
    expect(s.allTasks()).toHaveLength(2);
  });

  it("refuses an imported record the task schema does not accept", async () => {
    const { s } = await tmpStore();
    await expect(
      s.importTask({ id: "task-bad", title: "" }, ""),
    ).rejects.toThrow();
    expect(s.allTasks()).toHaveLength(0);
  });

  it("mints a fresh id when a task file the index skipped already holds it", async () => {
    const { s, root } = await tmpStore();
    await fs.mkdir(path.join(root, "_tasks"), { recursive: true });
    // Valid YAML the index still refuses: the frontmatter id does not match
    // the filename, so the record is invisible in memory and present on disk.
    const onDisk =
      `---\nid: task-other\ntitle: Renew the visa\ndone: false\ncreated: '2026-06-01T09:00:00.000Z'\nupdated: '2026-06-01T09:00:00.000Z'\n---\nSOMEBODY'S OWN NOTES\n`;
    await fs.writeFile(path.join(root, "_tasks", "task-scratch.md"), onDisk);
    await s.rebuild();
    expect(s.allTasks()).toHaveLength(0);

    const written = await s.importTask(
      {
        id: "task-scratch",
        title: "Book the flight",
        done: false,
        created: "2026-09-01T09:00:00.000Z",
        updated: "2026-09-01T09:00:00.000Z",
      },
      "from the archive\n",
    );

    expect(written.id).not.toBe("task-scratch");
    expect(
      await fs.readFile(path.join(root, "_tasks", "task-scratch.md"), "utf8"),
    ).toBe(onDisk);
    expect(await s.readTaskBody(written.id)).toBe("from the archive\n");
  });

  it("mints a fresh id when a task file with broken YAML already holds it", async () => {
    const { s, root } = await tmpStore();
    await fs.mkdir(path.join(root, "_tasks"), { recursive: true });
    const onDisk = "---\nid: [unclosed\n---\nSOMEBODY'S OWN NOTES\n";
    await fs.writeFile(path.join(root, "_tasks", "task-scratch.md"), onDisk);
    await s.rebuild();

    const written = await s.importTask(
      {
        id: "task-scratch",
        title: "Book the flight",
        done: false,
        created: "2026-09-01T09:00:00.000Z",
        updated: "2026-09-01T09:00:00.000Z",
      },
      "",
    );

    expect(written.id).not.toBe("task-scratch");
    expect(
      await fs.readFile(path.join(root, "_tasks", "task-scratch.md"), "utf8"),
    ).toBe(onDisk);
  });

  /** Spec row 150, for the two body writers that are not `writePage`.
   *
   *  A Notion re-import replaces a page's body wholesale. The records under it
   *  keep their old anchors and the index keeps its old answer for `done`,
   *  so without a reconcile a task whose line moved still names the old index,
   *  one whose text changed still shows the old title, and one whose new line
   *  is `[x]` still reads as open. */
  describe("the Notion writers and a promoted task", () => {
    it("rebinds a task line the finalize rewrote, and reads its checkbox", async () => {
      const { s } = await tmpStore();
      const reserved = await reserveNotionImport(s, {
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        parentId: null,
        title: "Planning",
      });
      if (reserved.status !== "reserved") throw new Error("expected reservation");
      const first = "- [ ] Draft the plan";
      await s.finalizeNotionImport({
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_A,
        conversionHash: conversionHash(SOURCE_A, "Planning", first),
        reservationToken: reserved.reservationToken,
        markdown: first,
      });
      const pageId = reserved.page.id;
      const [line] = parseTaskLines((await s.readPage(pageId)).markdown);
      const task = await s.createTask({
        title: line.normalized,
        page: pageId,
        anchor: {
          text: line.normalized,
          hash: line.hash,
          ordinal: line.ordinal,
          line: line.index,
        },
      });
      expect(s.getTask(task.id)?.done).toBe(false);

      // The re-import: a paragraph above the line, and the box ticked in
      // Notion.
      const again = await reserveNotionImport(s, {
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_B,
        parentId: null,
        title: "Planning",
      });
      if (again.status !== "reserved") throw new Error("expected reservation");
      const second = "A paragraph from Notion.\n\n- [x] Draft the plan";
      await s.finalizeNotionImport({
        notionId: NOTION_PAGE,
        sourceHash: SOURCE_B,
        conversionHash: conversionHash(SOURCE_B, "Planning", second),
        reservationToken: again.reservationToken,
        markdown: second,
      });

      const after = s.getTask(task.id);
      expect(after?.detachedAt).toBeUndefined();
      expect(after?.page).toBe(pageId);
      expect(after?.done).toBe(true);
      expect(after?.anchor?.line).toBe(2);
    });

    it("rebinds a task line the adopt found on disk, and reads its checkbox", async () => {
      const { s } = await tmpStore();
      const page = await s.createPage(null, "Planning");
      await s.writePage(page.id, "- [ ] Draft the plan", undefined, "me");
      const [line] = parseTaskLines((await s.readPage(page.id)).markdown);
      const task = await s.createTask({
        title: line.normalized,
        page: page.id,
        anchor: {
          text: line.normalized,
          hash: line.hash,
          ordinal: line.ordinal,
          line: line.index,
        },
      });

      // The body arrives past `writePage`: a `git pull`, a restore, a hand
      // edit. The index still holds the old anchor and the old answer for
      // `done`. The adopt then writes this page's body itself, and a body
      // write is where the records come back in step.
      const meta = (await s.readPage(page.id)).meta;
      await fs.writeFile(
        path.join(s.resolve(page.id), "index.md"),
        serializeLivePage(meta, "A paragraph from Notion.\n\n- [x] Draft the plan"),
      );
      await adoptExisting(s, page.id, NOTION_PAGE_B);

      const after = s.getTask(task.id);
      expect(after?.detachedAt).toBeUndefined();
      expect(after?.done).toBe(true);
      expect(after?.anchor?.line).toBe(2);
    });
  });
});

describe("the clock on a task, through the store", () => {
  it("creates a task with a time and an evening", async () => {
    const { s } = await tmpStore();
    const task = await s.createTask({
      title: "Water the plants",
      when: "2026-09-13",
      time: "13:00",
      evening: true,
    });
    expect(task).toMatchObject({ time: "13:00", evening: true });
  });

  it("refuses a time on a task with no day, in the schema's own words", async () => {
    const { s } = await tmpStore();
    await expect(
      s.createTask({ title: "Water the plants", time: "13:00" }),
    ).rejects.toThrow("time: time needs a day to be a time on");
  });

  it("clears the mark when the day moves", async () => {
    const { s } = await tmpStore();
    const made = await s.createTask({
      title: "Water the plants",
      when: "2026-09-13",
      time: "13:00",
    });
    await s.markTaskReminded(made.id, "2026-09-13T12:00:00.000Z");
    const moved = await s.updateTask(made.id, { when: "2026-09-14" });
    expect(moved.remindedAt).toBeUndefined();
  });

  it("clears the mark when the time moves", async () => {
    const { s } = await tmpStore();
    const made = await s.createTask({
      title: "Water the plants",
      when: "2026-09-13",
      time: "13:00",
    });
    await s.markTaskReminded(made.id, "2026-09-13T12:00:00.000Z");
    const retimed = await s.updateTask(made.id, { time: "18:00" });
    expect(retimed.remindedAt).toBeUndefined();
  });

  it("leaves the mark alone when something else is patched", async () => {
    const { s } = await tmpStore();
    const made = await s.createTask({
      title: "Water the plants",
      when: "2026-09-13",
      time: "13:00",
    });
    await s.markTaskReminded(made.id, "2026-09-13T12:00:00.000Z");
    const filed = await s.updateTask(made.id, { category: "Home" });
    expect(filed.remindedAt).toBe("2026-09-13T12:00:00.000Z");
  });

  it("takes the clock with the day when a task is parked", async () => {
    const { s } = await tmpStore();
    const made = await s.createTask({
      title: "Water the plants",
      when: "2026-09-13",
      time: "13:00",
      evening: true,
    });
    const parked = await s.updateTask(made.id, { when: "someday" });
    expect(parked.time).toBeUndefined();
    expect(parked.evening).toBeUndefined();
  });

  it("takes the clock with the day when a task goes back to the inbox", async () => {
    const { s } = await tmpStore();
    const made = await s.createTask({
      title: "Water the plants",
      when: "2026-09-13",
      time: "13:00",
    });
    const inbox = await s.updateTask(made.id, { when: null });
    expect(inbox.when).toBeUndefined();
    expect(inbox.time).toBeUndefined();
  });

  it("sets a day and a time in one call", async () => {
    const { s } = await tmpStore();
    const made = await s.createTask({ title: "Water the plants" });
    const set = await s.updateTask(made.id, {
      when: "2026-09-13",
      time: "13:00",
    });
    expect(set).toMatchObject({ when: "2026-09-13", time: "13:00" });
  });

  it("refuses a time in the same call as a completion", async () => {
    const { s } = await tmpStore();
    const made = await s.createTask({
      title: "Take the bins out",
      when: "2026-09-13",
      repeat: { freq: "daily" },
    });
    await expect(
      s.updateTask(made.id, {
        done: true,
        today: "2026-09-13",
        time: "13:00",
      }),
    ).rejects.toThrow(
      "time cannot be set in the same call as a repeating task's completion",
    );
  });

  // A patch that does not move the day gets no help from the clearing rule.
  // The clock the caller named is theirs, so the schema answers for it in the
  // same words `createTask` answers in, and the record is left alone. A 200
  // here would be a write nobody asked for: a bumped `updated`, a file on disk
  // and a `task` event, for a field that was dropped on the way past.
  it("refuses a time on a task with no day rather than dropping it", async () => {
    const { s, root } = await tmpStore();
    const made = await s.createTask({ title: "Water the plants" });
    const file = path.join(root, "_tasks", `${made.id}.md`);
    const before = await fs.readFile(file, "utf8");

    await expect(s.updateTask(made.id, { time: "13:00" })).rejects.toThrow(
      "time: time needs a day to be a time on",
    );

    expect(s.getTask(made.id)?.updated).toBe(made.updated);
    expect(await fs.readFile(file, "utf8")).toBe(before);
  });

  it("refuses an evening on a someday task rather than dropping it", async () => {
    const { s, root } = await tmpStore();
    const made = await s.createTask({
      title: "Water the plants",
      when: "someday",
    });
    const file = path.join(root, "_tasks", `${made.id}.md`);
    const before = await fs.readFile(file, "utf8");

    await expect(s.updateTask(made.id, { evening: true })).rejects.toThrow(
      "evening: the evening needs a day to be the evening of",
    );

    expect(s.getTask(made.id)?.updated).toBe(made.updated);
    expect(await fs.readFile(file, "utf8")).toBe(before);
  });

  it("refuses a park that carries a time, rather than half-applying it", async () => {
    const { s, root } = await tmpStore();
    const made = await s.createTask({
      title: "Water the plants",
      when: "2026-09-13",
      time: "09:00",
    });
    const file = path.join(root, "_tasks", `${made.id}.md`);
    const before = await fs.readFile(file, "utf8");

    await expect(
      s.updateTask(made.id, { when: "someday", time: "13:00" }),
    ).rejects.toThrow("time: time needs a day to be a time on");

    expect(s.getTask(made.id)).toMatchObject({
      when: "2026-09-13",
      time: "09:00",
      updated: made.updated,
    });
    expect(await fs.readFile(file, "utf8")).toBe(before);
  });
});

describe("task views for the reminder scan", () => {
  it("returns every record as a view, with no day and no list", async () => {
    const { s } = await tmpStore();
    await s.createTask({
      title: "Water the plants",
      when: "2026-09-14",
      time: "13:00",
    });
    await s.createTask({ title: "Call the bank" });

    const views = s.allTaskViews();
    expect(views.map((view) => view.title).sort()).toEqual([
      "Call the bank",
      "Water the plants",
    ]);
    // A view, not a record: `done` is answered for every one of them, which is
    // what keeps the scan from ringing for a line ticked in a note.
    expect(views.every((view) => typeof view.done === "boolean")).toBe(true);
  });

  /** WHY IT IS `allTaskViews` AND NOT `allTasks` (spec row 145).
   *
   *  A linked record never stores its own `done`: the checkbox in the note is
   *  the answer, and the record file is refused if it carries one. A scan
   *  reading records would therefore see `done: undefined` for a line ticked
   *  in the note an hour ago, and ring for it.
   */
  it("answers done from the note for a linked record, which the record file cannot", async () => {
    const { s, root } = await tmpStore();
    const page = await s.createPage(null, "Errands");
    await s.writePage(page.id, "- [ ] Water the plants", undefined, "me");
    const [line] = parseTaskLines((await s.readPage(page.id)).markdown);
    const task = await s.createTask({
      title: line.normalized,
      when: "2026-09-14",
      time: "13:00",
      page: page.id,
      anchor: {
        text: line.normalized,
        hash: line.hash,
        ordinal: line.ordinal,
        line: line.index,
      },
    });
    expect(s.allTaskViews().map((view) => view.done)).toEqual([false]);

    await s.writePage(page.id, "- [x] Water the plants", undefined, "me");

    expect(s.allTaskViews().map((view) => view.done)).toEqual([true]);
    // And the record on disk still says nothing about it, so a scan over
    // records rather than views would still be ringing.
    const record = matter(
      await fs.readFile(path.join(root, "_tasks", `${task.id}.md`), "utf8"),
    ).data;
    expect(record.done).toBeUndefined();
  });

  it("leaves out a record whose page is in the trash", async () => {
    const { s } = await tmpStore();
    const page = await s.createPage(null, "Errands");
    await s.createTask({
      title: "Water the plants",
      when: "2026-09-14",
      time: "13:00",
      page: page.id,
      anchor: { text: "water the plants", hash: "a".repeat(16), ordinal: 0, line: 0 },
    });
    expect(s.allTaskViews()).toHaveLength(1);

    await s.deletePage(page.id);
    expect(s.allTaskViews()).toEqual([]);
  });
});

describe("markTaskReminded, the scheduler's one write", () => {
  it("writes remindedAt and leaves updated where it was", async () => {
    const { s } = await tmpStore();
    const made = await s.createTask({
      title: "Water the plants",
      when: "2026-09-14",
      time: "13:00",
    });

    const marked = await s.markTaskReminded(made.id, "2026-09-14T12:00:00.000Z");
    expect(marked.remindedAt).toBe("2026-09-14T12:00:00.000Z");
    // A reminder having fired is not an edit to the task. A bumped `updated`
    // would read in a git diff as a change nobody made.
    expect(marked.updated).toBe(made.updated);
    expect(s.getTask(made.id)?.updated).toBe(made.updated);
  });

  it("throws NotFoundError for an id no record carries", async () => {
    const { s } = await tmpStore();
    await expect(
      s.markTaskReminded("task-nobody", "2026-09-14T12:00:00.000Z"),
    ).rejects.toMatchObject({ name: "NotFoundError" });
  });

  it("refuses an `at` that is not a UTC instant, and writes nothing", async () => {
    const { s, root } = await tmpStore();
    const made = await s.createTask({
      title: "Water the plants",
      when: "2026-09-14",
      time: "13:00",
    });
    const before = await fs.readFile(path.join(root, "_tasks", `${made.id}.md`), "utf8");

    await expect(s.markTaskReminded(made.id, "2026-09-14 12:00")).rejects.toThrow(
      /remindedAt/,
    );

    expect(s.getTask(made.id)?.remindedAt).toBeUndefined();
    expect(await fs.readFile(path.join(root, "_tasks", `${made.id}.md`), "utf8")).toBe(
      before,
    );
  });
});

describe("a completion read in the reader's own day", () => {
  /** 03:30Z on the 15th is 23:30 on the 14th in New York, so the UTC day and
   *  the reader's day are two different answers. `listOf` has to be asked in
   *  the reader's, the way `groupFor` already is. */
  async function newYorkEvening() {
    const { s, root } = await tmpStore();
    await fs.mkdir(path.join(root, "_tasks"), { recursive: true });
    await fs.writeFile(
      path.join(root, "_tasks", "task-late.md"),
      "---\nid: task-late\ntitle: Water the plants\nwhen: '2026-09-14'\ndone: true\ndoneAt: '2026-09-15T03:30:00.000Z'\ncreated: '2026-09-14T09:00:00.000Z'\nupdated: '2026-09-15T03:30:00.000Z'\n---\n",
    );
    await fs.writeFile(
      path.join(root, "_tasks", "task-ahead.md"),
      "---\nid: task-ahead\ntitle: Call the bank\nwhen: '2026-09-20'\ncreated: '2026-09-14T09:00:00.000Z'\nupdated: '2026-09-14T09:00:00.000Z'\n---\n",
    );
    await s.rebuild();
    return s;
  }

  it("keeps tonight's completion in Today for a reader west of UTC", async () => {
    const s = await newYorkEvening();
    expect(
      s.listTasks("2026-09-14", { list: "today", offsetMinutes: -300 }).map((t) => t.id),
    ).toEqual(["task-late"]);
    // The same record, read in UTC, is already yesterday's and belongs to the
    // Logbook. Both answers are right for their own reader.
    expect(
      s.listTasks("2026-09-14", { list: "today", offsetMinutes: 0 }).map((t) => t.id),
    ).toEqual([]);
  });

  it("orders it as a Today row, so the store agrees with groupFor", async () => {
    const s = await newYorkEvening();
    expect(
      s.listTasks("2026-09-14", { offsetMinutes: -300 }).map((t) => t.id),
    ).toEqual(["task-late", "task-ahead"]);
  });
});
