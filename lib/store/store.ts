import fs from "node:fs/promises";
import { constants as fsConstants, type Stats } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { setImmediate as yieldToEventLoop } from "node:timers/promises";
import { createHash, timingSafeEqual } from "node:crypto";
import { nanoid } from "nanoid";
import { generateKeyBetween, generateNKeysBetween } from "fractional-indexing";
import { parsePage, serializeLivePage, serializePage } from "./frontmatter";
import { atomicWrite, hashRev, syncDirectory } from "./atomic";
import { applyBodyPatch, bodyHash, type BodyPatch } from "../body-patch";
import { slugify, assertInRoot, isReservedDir } from "./paths";
import {
  APP_ASSETS_DIR,
  APP_ASSETS_MAX_BYTES,
  APP_ENTRY_MAX_BYTES,
  APP_ENTRY_PATH,
  APP_MAX_OWNED,
  APP_STAGING_DIR,
  APP_STATE_MAX_BYTES,
  APP_STATE_PATH,
  appAssetMimeType,
  appAssetPath,
  appMetaSchema,
  validAppMeta,
  type AppMeta,
} from "../apps/model";
import { ensureWritableNotesRoot } from "./notes-root";
import {
  assertRealDirectory,
  ensureRealDirectory,
  type DirectoryIdentity,
} from "./real-directory";
import {
  assertGitReady,
  assertGitSnapshotHealthy,
  beginGitSnapshotBarrier,
  commitSnapshot,
  resumeGitSnapshotsAfterRecovery,
  scheduleCommit,
  logForPath,
  showPageAtRevision,
  showAttachmentAtRevision,
  type Version,
} from "./git";
import { emitStore } from "./events";
import { taskRecordFields } from "../tasks/model";
import { taskBodySchema, taskCategorySchema, taskCategoryKey, normalizeTaskCategoryName, type TaskCategory } from "../tasks/details";
import { readTaskCatalog, writeTaskCatalog } from "./task-categories";
import { readTaskOrder, writeTaskOrder, type TaskOrder } from "./task-order";
import {
  deleteHomeWidgetFile,
  readHomeLayout,
  readHomeWidgets,
  writeHomeLayout,
  writeHomeWidgetFile,
} from "./home-widgets";
import {
  actionsOf,
  HOME_WIDGET_ID_RE,
  HOME_WIDGET_MAX,
  HOME_WIDGET_MAX_BYTES,
  HOME_WIDGET_TTL_HOURS,
  homeWidgetInputSchema,
  overflowOf,
  type HomePlace,
  type HomeState,
  type HomeWidgetInput,
  type HomeWidgetRecord,
} from "../home/model";
import { taskMoveSchema, planTaskMove, compareTaskOrder, type TaskMoveInput } from "../tasks/order";
import {
  attachmentMimeTypeForName,
  canonicalAttachmentMimeType,
  canonicalAttachmentExtension,
  localAttachmentName,
  normalizeAttachmentDisplayName,
  referencedAttachmentNames,
  referencedAttachmentUrls,
} from "../attachments";
import {
  linkDestinations,
  remoteMediaReference,
  remoteMediaReferences,
  unsafeLinkDestination,
} from "../link-schemes";
import {
  isBrainCompatibleNotionCover,
  isBrainCompatibleNotionIcon,
  notionConversionHash,
} from "../notion/protocol";
import { canonicalPageMarkdown } from "../page-markdown";
import { ownerSettingsDirectory } from "../owner-settings";
import {
  removeStandalonePageRefOccurrence,
  appendStandalonePageRef,
  removeStandalonePageRefs,
  standalonePageRefOccurrences,
} from "../page-ref-nesting";
import { referencedPageIds } from "../derived-page-refs";
import {
  ShareAccessNotFoundError,
  type ShareFoldNode,
} from "../share-access";
import { isShareExpired } from "../sharing";
import {
  MAX_SHARE_SUBTREE_PAGES,
  SHARE_ROOT_UPLOAD_BYTES,
  SHARE_UPLOAD_RECLAIM_INTERVAL_MS,
} from "./share-limits";
import {
  attachmentGrantsRoot,
  extendBaseline,
  forgetUploads,
  readAttachmentScope,
  recordBaseline,
  recordUpload,
  rootIsScoped,
  rootOwnsUpload,
  rootUploadBytes,
  writeAttachmentScope,
  type AttachmentScope,
} from "./attachment-scope";
import {
  assertCollectionRowMatchesDefinition,
  collectionDefinitionSchema,
  collectionRowSchema,
} from "../collections/model";
import {
  type AbortNotionImportInput,
  type AbortNotionImportResult,
  type AdoptNotionImportInput,
  type AdoptNotionImportResult,
  type AttachmentInput,
  type BoardMutationInput,
  type FinalizeNotionImportInput,
  type FinalizeNotionImportResult,
  type NotionCandidateBaseline,
  type NotionImportStatus,
  type NotionAttachmentInput,
  type Page,
  type PageMeta,
  type MetadataExpected,
  type ReadAttachmentResult,
  type ReserveNotionImportInput,
  type ReserveNotionImportResult,
  type SavedAttachment,
  type ShareScopeSnapshot,
  type TreeNode,
  type VerifiedNotionAttachment,
  type VerifyFinalizedNotionAttachmentInput,
  type VerifyNotionAttachmentInput,
  type AppAssetInput,
  type AppFileRead,
  type AppFilesInput,
  type CreateAppPageInput,
  AppOwnsFullError,
  AppSizeError,
  NotAnAppError,
  AttachmentStoreUnavailableError,
  AttachmentValidationError,
  NotFoundError,
  MetadataConflictError,
  ShareAttachmentScopeError,
  ShareEditOriginError,
  ShareLinkSchemeError,
  ShareRemoteMediaError,
  ShareScopeConflictError,
  ShareSubtreeFullError,
  ShareUploadQuotaError,
  NotionImportConflictError,
  PageRefNestValidationError,
  QuickCaptureConflictError,
  RevConflictError,
  TaskConflictError,
  HomeWidgetError,
  TaskValidationError,
  type CreateTaskInput,
  type TaskListFilter,
  type UpdateTaskPatch,
} from "./types";
import {
  TASKS_DIR,
  TaskIndex,
  deleteTaskFile,
  loadTaskIndex,
  logbookWindowStart,
  readTaskBody,
  taskFileExists,
  writeTaskFile,
} from "../tasks/index-store";
import {
  TASK_ID_RE,
  isLinkedTask,
  parseTaskRecord,
  type TaskRecord,
  type TaskRepeat,
  type TaskView,
} from "../tasks/model";
import {
  compareGroups,
  compareInGroup,
  doneDayOf,
  groupFor,
  listOf,
  logbookRows,
  type ListName,
  type LogbookRow,
} from "../tasks/lists";
import { TASK_TOKEN_RE, parseTaskLines } from "../tasks/task-lines";
import {
  mergeCheckboxStates,
  type CheckboxMergeResult,
} from "../tasks/merge-checkboxes";
import { reconcilePageTasks } from "../tasks/reconcile";
import { RecurrenceError, advance, revert } from "../tasks/recurrence";

interface Entry {
  dir: string;
  parentId: string | null;
  meta: PageMeta;
}

/** What `createPage` takes, named because the unlocked half of it takes the
 *  same thing and two copies of a fourteen-key shape drift. */
interface CreatePageOptions {
  /** Importers install final bodies and view metadata before filing children. */
  deferParentLink?: boolean;
  /** Server-derived identity for idempotent create operations. Never pass a
   * raw client-supplied page id. */
  id?: string;
  quickCaptureFingerprint?: string;
  markdown?: string;
  notionId?: string;
  icon?: string;
  cover?: string;
  status?: string;
  font?: PageMeta["font"];
  smallText?: boolean;
  fullWidth?: boolean;
  by?: "me" | "claude";
  src?: string;
}

export interface PageMoveResult {
  meta: PageMeta;
  /** The old parent whose body stopped listing this page, when the move made
   * a standalone reference there untrue. Null when nothing was rewritten. */
  unlinkedFrom: string | null;
}

interface MoveIntent {
  version: 1;
  pageId: string;
  originalDir: string;
  targetDir: string;
  originalParentId: string | null;
  targetParentId: string | null;
  nextOrder: string;
  updated: string;
  /** The old parent's body, before and after it stopped listing the page that
   * left it. Carried in the same durable intent as the rename so a restart can
   * never leave a document claiming a child it no longer has. */
  originPageRef?: {
    pageId: string;
    indexFile: string;
    beforeRaw: string;
    beforeRev: string;
    afterRaw: string;
    afterRev: string;
  };
  destinationPageRef?: {
    pageId: string;
    indexFile: string;
    beforeRaw: string;
    beforeRev: string;
    afterRaw: string;
    afterRev: string;
  };
  pageRefNest?: {
    parentPageId: string;
    parentIndex: string;
    originalParentRaw: string;
    originalParentRev: string;
    nextParentRaw: string;
    nextParentRev: string;
    removed: boolean;
    targetPage?: {
      pageId: string;
      indexFile: string;
      beforeRaw: string;
      beforeRev: string;
      afterRaw: string;
      afterRev: string;
    };
  };
}

function isCompositeMoveIntent(intent: MoveIntent | undefined): boolean {
  return Boolean(
    intent?.pageRefNest ||
      intent?.destinationPageRef ||
      intent?.originPageRef,
  );
}

/** The first sticker that says something, cut to what a small tile can show.
 *  Hand-edited frontmatter reaches this, so nothing about it is assumed. */
function stickerPreview(stickers: PageMeta["stickers"]): string | undefined {
  if (!Array.isArray(stickers)) return undefined;
  for (const sticker of stickers) {
    const text = typeof sticker?.text === "string" ? sticker.text.trim() : "";
    if (text) return text.slice(0, 160);
  }
  return undefined;
}

interface BoardMutationIntent {
  version: 1;
  operation: "board" | "page-ref-cleanup";
  boardId: string;
  pages: Array<{
    pageId: string;
    indexFile: string;
    beforeRaw: string;
    beforeRev: string;
    afterRaw: string;
    afterRev: string;
  }>;
}

interface AbortIndexIntent {
  version: 1;
  operation: "notion-abort";
  nonce: string;
  pageId: string;
  notionId: string;
  sourceHash: string;
  reservationToken: string;
  pageDirectory: string;
  beforeFile: string;
  beforeSha256: string;
  beforeSize: number;
  transactionDirectory: string;
  capturedFile: string;
  nextFile: string;
  nextSha256: string;
  nextSize: number;
}

interface NotionAbortReceipt {
  notionId: string;
  sourceHash: string;
  tokenSha256: string;
  status: "detached" | "aborted";
  stagingRemoved: boolean;
  completedAt: string;
}

const now = () => new Date().toISOString();
const PAGE_ID_RE = /^[A-Za-z0-9_-]+$/;
const REV_TOKEN_RE = /^[0-9a-f]{12}$/;
const NOTION_ID_RE = /^[a-f0-9]{32}$/;
const SOURCE_HASH_RE = /^[a-f0-9]{64}$/;
const NOTION_RESERVATION_TTL_MS = 15 * 60 * 1000;
const MOVE_INTENT_FILE = ".brain-move-intent.json";
const BOARD_INTENT_FILE = ".brain-board-intent.json";
const MAX_BOARD_INTENT_BYTES = 64 * 1024 * 1024;
const MAX_BOARD_INTENT_PAGES = 1_000;
const ABORT_INTENT_RE = /^\.brain-abort-intent-([A-Za-z0-9_-]{24})\.json$/;
const ABORT_NONCE_RE = /^[A-Za-z0-9_-]{24}$/;
const MAX_ABORT_INTENT_BYTES = 64 * 1024;

function metadataValue(
  meta: PageMeta,
  field: keyof MetadataExpected,
): unknown {
  if (field === "shareLocked") return Boolean(meta.sharePass);
  const value = meta[field as keyof PageMeta];
  return value === undefined ? null : value;
}

/** An empty list and an absent one are ONE state on this store: `updateMeta`
 *  stores a list it empties as absent and `serializePage` omits it, so no page
 *  can hold `stickers: []`. A client that reads the page and finds no stickers
 *  has `[]` and nothing else to send, and comparing that against the absent
 *  field's `null` made the first sticker on a page a 409 against nobody: the
 *  precondition could not be met by any client, on any page, ever. A baseline
 *  that names a list the page does not have still conflicts, which is the part
 *  that protects a second writer. */
function metadataList(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function metadataValuesEqual(current: unknown, expected: unknown): boolean {
  if (Array.isArray(current) || Array.isArray(expected)) {
    return (
      JSON.stringify(metadataList(current)) ===
      JSON.stringify(metadataList(expected))
    );
  }
  return Object.is(current, expected);
}

export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
// A fresh upload is unreferenced until its markdown save lands; the sweep
// never touches files younger than this.
const ATTACHMENT_SWEEP_GRACE_MS = 24 * 60 * 60 * 1000;
const MAX_CHILD_LINK_BACKFILL_PAGE_BYTES = 1024 * 1024;
const MAX_NOTION_STAGE_FILES = 200;
const MAX_NOTION_STAGE_BYTES = 256 * 1024 * 1024;
const DEFAULT_NOTION_STAGE_LIMITS: NotionStagingLimits = {
  maxFiles: 1_000,
  maxBytes: 512 * 1024 * 1024,
  minFreeBytes: 512 * 1024 * 1024,
};
const NOTION_IMPORT_META_FIELDS: ReadonlyArray<keyof PageMeta> = [
  "notionId",
  "notionSourceHash",
  "notionConversionHash",
  "notionTargetRev",
  "notionTargetParentId",
  "notionTargetBeforeId",
  "notionTargetOrder",
  "notionImportHash",
  "notionImportToken",
  "notionImportStarted",
  "notionImportBaseRev",
  "notionImportCreated",
  "notionImportOwnedCover",
  "notionImportParentId",
  "notionImportBeforeId",
  "notionImportBaseParentId",
  "notionImportBaseBeforeId",
  "notionImportBaseOrder",
];
const NOTION_ABORT_META_FIELDS: ReadonlyArray<keyof PageMeta> = [
  "notionAbortId",
  "notionAbortSourceHash",
  "notionAbortTokenSha256",
  "notionAbortStatus",
  "notionAbortStagingRemoved",
  "notionAbortCompletedAt",
];

export interface NotionStagingLimits {
  maxFiles: number;
  maxBytes: number;
  minFreeBytes: number;
}

export interface StoreOptions {
  /** Defaults to Brain's settings state directory; injectable for isolated tests. */
  childLinksStateDirectory?: string;
  notionStagingLimits?: Partial<NotionStagingLimits>;
  /** The origin page links are classified against — the browser's
   *  `window.location.origin`, as the same rule. A body's rows have to count
   *  the same on both sides of an API call, or "row n" of a request names a
   *  different row on the disk. Null means only `/p/<id>` is a page link. */
  publicOrigin?: string | null;
  /** Whether the Tasks module is on. Read at reconcile time rather than
   *  captured, because the Store is a process-wide singleton on globalThis
   *  (`lib/store/index.ts`) with no invalidation: a boolean taken at
   *  construction would outlive every switch flip until a restart.
   *  Synchronous by signature, so the guard cannot quietly become a file read
   *  on the page-save path; `lib/store/index.ts` gives it the memoised peek.
   *  Absent means on, which is what every existing caller and every test that
   *  has no opinion gets. */
  tasksEnabled?: () => boolean;
}

/** Fractional-index keys MUST be compared by code point (ASCII), never
 *  localeCompare — locale collation is case-insensitive ('Zz' > 'a0') and
 *  breaks the ordering invariant of generateKeyBetween. */
const byOrder = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

async function ensurePrivateOwnedDirectory(
  directory: string,
): Promise<DirectoryIdentity> {
  let created = false;
  try {
    await fs.mkdir(directory, { mode: 0o700 });
    created = true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  const identity = await assertPrivateOwnedDirectory(directory);
  if (created) await syncDirectory(path.dirname(directory));
  return identity;
}

async function assertPrivateOwnedDirectory(
  directory: string,
  expected?: DirectoryIdentity,
): Promise<DirectoryIdentity> {
  const effectiveUid = process.geteuid?.();
  if (effectiveUid === undefined) {
    throw new Error("notion staging requires an effective uid");
  }
  const before = await fs.lstat(directory);
  if (
    before.isSymbolicLink() ||
    !before.isDirectory() ||
    before.uid !== effectiveUid ||
    (before.mode & 0o777) !== 0o700
  ) {
    throw new Error(
      "notion staging directory must be a real euid-owned 0700 directory",
    );
  }
  const handle = await fs.open(
    directory,
    fsConstants.O_RDONLY | fsConstants.O_DIRECTORY | fsConstants.O_NOFOLLOW,
  );
  try {
    const opened = await handle.stat();
    const after = await fs.lstat(directory);
    const identity = { dev: opened.dev, ino: opened.ino };
    if (
      !opened.isDirectory() ||
      opened.uid !== effectiveUid ||
      (opened.mode & 0o777) !== 0o700 ||
      after.isSymbolicLink() ||
      !after.isDirectory() ||
      after.dev !== opened.dev ||
      after.ino !== opened.ino ||
      (expected &&
        (expected.dev !== identity.dev || expected.ino !== identity.ino))
    ) {
      throw new Error("notion staging directory identity changed");
    }
    return identity;
  } finally {
    await handle.close();
  }
}

function rethrowStagingFailure(error: unknown): never {
  if (
    error instanceof AttachmentValidationError ||
    error instanceof NotionImportConflictError
  ) {
    throw error;
  }
  throw new NotionImportConflictError(
    "staging_unavailable",
    "Notion attachment staging is unavailable",
  );
}

/** Every authority failure inside a visitor leaf is the same 404 the guard
 *  gives, so a refusal found inside the queue says nothing a refusal found
 *  outside it did not already say. */
function denyShareWrite(): never {
  throw new ShareAccessNotFoundError();
}

function rethrowAttachmentStoreFailure(error: unknown): never {
  if (
    error instanceof AttachmentValidationError ||
    error instanceof NotionImportConflictError
  ) {
    throw error;
  }
  throw new NotionImportConflictError(
    "attachment_store_unavailable",
    "Attachment store is unavailable",
  );
}

/** The visitor upload's failure vocabulary. A validation refusal passes
 *  through with its code; anything else the attachment store threw is a
 *  store failure and is named as one. The owner's wrapper above speaks the
 *  Notion importer's vocabulary because that route shares a client with the
 *  importer; a visitor route has no importer, and a Notion-named conflict on
 *  it would be wrong. */
function rethrowSharedAttachmentFailure(error: unknown): never {
  if (error instanceof AttachmentValidationError) throw error;
  throw new AttachmentStoreUnavailableError();
}

export class Store {
  readonly root: string;
  private readonly publicOrigin: string | null;
  private readonly childLinksMarker: string;
  private readonly tasksEnabled: () => boolean;
  private readonly notionStagingRoot: string;
  private readonly notionStagingLimits: NotionStagingLimits;
  private index = new Map<string, Entry>();
  private notionIndex = new Map<string, string>();
  private abortReceiptIndex = new Map<string, string>();
  private taskIndex = new TaskIndex();
  private taskOrder: TaskOrder = {};
  private mutationPoison: Error | undefined;
  /** When the last quota-triggered attachment sweep ran. Per process, which is
   *  what a single-writer Store is. */
  private lastUploadReclaimAt = 0;
  private mutationGeneration = 0;
  private mutationActive = false;

  // Serialize every mutation. The store is the single writer, but MCP, the web
  // UI, and the Notion importer all fire create/move/delete concurrently, and
  // each mutator does a read-then-write on the in-memory index (last-sibling
  // order key, parent dir). Unserialized, two concurrent createPage() under one
  // parent both read the same `last` sibling and mint the SAME fractional-index
  // order key, and a child create can race its parent's index.set() and throw
  // NotFoundError (surfaced to MCP as id=null → page lands at root). A plain
  // promise-chain queue fixes the whole class. NB: NOT reentrant — a mutator
  // wrapped in mutate() must never call another mutate()-wrapped method, or it
  // deadlocks waiting on itself. Composites that delegate to wrapped leaves
  // (duplicatePage, renamePage) deliberately stay unwrapped;
  // emptyTrash instead owns one lock and calls its private unwrapped purge leaf.
  private mutationTail: Promise<unknown> = Promise.resolve();

  private mutate<T>(fn: () => Promise<T>): Promise<T> {
    const guarded = async () => {
      this.mutationActive = true;
      this.mutationGeneration += 1;
      try {
        if (this.mutationPoison) throw this.mutationPoison;
        return await fn();
      } finally {
        // Stay active through the complete mutator, including every rollback
        // and reconciliation await. Public readers can therefore distinguish a
        // stable tree from a transient move that is about to be rolled back.
        this.mutationGeneration += 1;
        this.mutationActive = false;
      }
    };
    const run = this.mutationTail.then(guarded, guarded);
    // keep the queue alive whether this op resolves or rejects
    this.mutationTail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  /** Caller owns mutate(). Keep the ordinary debounced snapshot from
   * observing only some files of a structural operation. */
  private async withGitSnapshotBarrier<T>(work: () => Promise<T>): Promise<T> {
    const release = await beginGitSnapshotBarrier(this.root);
    try {
      return await work();
    } finally {
      release();
    }
  }

  /** Synchronous seqlock-style snapshot for public authorization reads.
   * An unchanged inactive generation brackets one stable Store view. */
  readMutationState(): { generation: number; active: boolean } {
    return {
      generation: this.mutationGeneration,
      active: this.mutationActive,
    };
  }

  /** Wait for the writer queue snapshot that was already present at call time.
   * This never acquires the writer lock and does not include mutations queued
   * after the snapshot. */
  waitForMutationIdle(timeoutMs: number): Promise<boolean> {
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      return Promise.resolve(false);
    }
    const tail = this.mutationTail;
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (completed: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(completed);
      };
      const timer = setTimeout(() => finish(false), Math.ceil(timeoutMs));
      timer.unref?.();
      void tail.then(() => finish(true));
    });
  }

  constructor(root: string, options: StoreOptions = {}) {
    this.root = path.resolve(/* turbopackIgnore: true */ root);
    this.publicOrigin = options.publicOrigin ?? null;
    this.tasksEnabled = options.tasksEnabled ?? (() => true);
    const rootKey = createHash("sha256").update(this.root).digest("hex").slice(0, 20);
    this.childLinksMarker = path.join(
      options.childLinksStateDirectory ?? ownerSettingsDirectory(),
      `child-page-links-v1-${rootKey}.json`,
    );
    this.notionStagingRoot = path.join(
      os.tmpdir(),
      "brain-notion-imports",
      rootKey,
    );
    this.notionStagingLimits = normalizeNotionStagingLimits(
      options.notionStagingLimits,
    );
  }

  async init(): Promise<void> {
    await ensureWritableNotesRoot(this.root);
    // No snapshot may record an app as deleted while its retired folder is
    // waiting for recovery. Successful init resumes deferred snapshots below;
    // a failed recovery keeps them paused, like the other startup journals.
    await beginGitSnapshotBarrier(this.root);
    await this.ensureNotionStagingRoot().catch(rethrowStagingFailure);
    await this.reconcileMoveIntent();
    await this.reconcileBoardIntent();
    await reconcileAbortIntents(this.root);
    await this.loadTaskIndex();
    await this.rebuild();
    await this.mutate(async () => {
      for (const entry of this.index.values()) {
        if (this.readAppMeta(entry.meta.id) === null) continue;
        await assertAppFolderIsNotAPage(entry.dir);
        await recoverCrashedAppSwap(entry.dir);
      }
      await this.reconcileNotionStaging().catch(rethrowStagingFailure);
    });
    resumeGitSnapshotsAfterRecovery(this.root);
    this.warnIfShareEditHasNoOrigin();
    this.childLinksBackfill = this.backfillChildPageLinks();
  }

  /** Settles once the one-time child-link backfill has run or failed. It never
   *  rejects; only tests wait on it, so a fixture's mocks do not race it. */
  whenChildLinksBackfilled(): Promise<void> {
    return this.childLinksBackfill;
  }

  /** BRAIN_PUBLIC_ORIGIN is what every visitor write is checked against, and
   *  configureShare already refuses to grant editing without it. That gate is
   *  the better place to refuse: it does not take the whole app down for a
   *  feature nobody has turned on, and it puts the error where the owner is
   *  looking. What it cannot see is the variable being removed, or given a
   *  trailing slash, after a root is already editable. From then on every
   *  visitor write is a 403 bad_origin with nothing on the server saying why,
   *  and the owner's own pages look fine.
   *
   *  So: one line once the index exists, and not a throw. Refusing to boot
   *  would take the notes down over one share. */
  private warnIfShareEditHasNoOrigin(): void {
    if (this.publicOrigin !== null) return;
    const editable = [...this.index.values()].filter(
      (entry) => entry.meta.shareEdit === true && !entry.meta.deleted,
    ).length;
    if (editable === 0) return;
    console.error(
      `[brain/store] ${editable} shared page(s) allow visitor edits and BRAIN_PUBLIC_ORIGIN is unset or is not an exact origin, so every visitor write will be refused. Set it to the scheme and host the share links use, with no trailing slash and no path.`,
    );
  }

  /** Walk the folder tree from disk, self-heal missing metadata. */
  async rebuild(): Promise<void> {
    this.index.clear();
    this.notionIndex.clear();
    this.abortReceiptIndex.clear();
    // Before the walk, because the per-page reconcile needs an index to
    // reconcile against. Reconciling against one that is not there yet would
    // detach every task on restart.
    await this.loadTaskIndex();
    this.walkedTaskPages = new Map();
    await this.walk(this.root, null);
    await this.normalizeOrders();
    // This is the path that heals a notes directory restored from a backup,
    // edited by hand, or pulled with `git pull`. The note wins the text and
    // the completion; the record keeps its `when`, `deadline`, `category` and
    // `repeat`, none of which the reconcile touches.
    //
    // After the walk rather than inside it: the walk reads its directories
    // concurrently, and a page's reconcile writes task records. Ordering the
    // pages by id makes a restart's writes the same every time. It costs no
    // I/O, because the markdown was already read to build the page index.
    const walked = this.walkedTaskPages;
    this.walkedTaskPages = null;
    if (walked) {
      for (const pageId of [...walked.keys()].sort()) {
        await this.reconcilePageTasksUnlocked(pageId, walked.get(pageId) as string);
      }
    }
  }

  private async walk(dir: string, parentId: string | null): Promise<void> {
    let entries: import("node:fs").Dirent[];
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch (error) {
      // A container can disappear only when an external filesystem writer races
      // startup. Permission and I/O failures must fail closed: silently omitting
      // a branch makes the app look healthy while notes have disappeared.
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    // read + recurse the children of this directory concurrently — cold start
    // used to be one blocking readFile at a time down the whole tree
    await Promise.all(
      entries.map(async (e) => {
        if (!e.isDirectory()) return;
        if (isReservedDir(e.name)) {
          // ONE EXCEPTION, AND ONLY THIS ONE. `slugify("App")` is `app`, so a
          // notebook written before apps existed can hold an ordinary page in
          // the folder this release reserves. Skipping it would take that page
          // out of the tree on upgrade with nothing said and the file still on
          // disk. An app's own file set never holds an `index.md`, because the
          // name rule in `lib/apps/model.ts` refuses every `.md` at every
          // depth, so the presence of one is what tells the two apart.
          if (e.name !== "app") return;
          const legacyIndex = path.join(dir, e.name, "index.md");
          if (!(await readOptionalFile(legacyIndex))) return;
        }
        const pageDir = path.join(dir, e.name);
        const indexPath = path.join(pageDir, "index.md");
        let raw: string;
        try {
          raw = await fs.readFile(indexPath, "utf8");
        } catch (error) {
          // folder without index.md: transparent container, recurse with same parent
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
          await this.walk(pageDir, parentId);
          return;
        }
        const { meta: partial, markdown } = parsePage(raw);
        let id: string;
        if (partial.id === undefined) {
          id = nanoid();
        } else {
          if (typeof partial.id !== "string" || !PAGE_ID_RE.test(partial.id)) {
            throw new Error(`invalid page id in ${indexPath}`);
          }
          id = partial.id;
        }
        const existing = this.index.get(id);
        if (existing) {
          throw new Error(
            `duplicate page id "${id}" in ${path.join(existing.dir, "index.md")} and ${indexPath}`,
          );
        }
        // spread partial so every persisted field survives a rebuild (deleted,
        // tags, …) — only the load-bearing ones get self-healed defaults
        const meta: PageMeta = {
          ...partial,
          id,
          title: partial.title || deslug(e.name),
          order: partial.order || "",
          created: partial.created || now(),
          updated: partial.updated || now(),
        } as PageMeta;
        // Reserve the identity before any self-heal await. Sibling reads run in
        // parallel, and delaying index.set would let two incomplete files with
        // the same id both pass the duplicate check.
        this.index.set(meta.id, { dir: pageDir, parentId, meta });
        // Only the pages something is anchored to, so a notebook with no tasks
        // carries nothing extra through a restart.
        if (this.walkedTaskPages && this.taskIndex.byPage(meta.id).length > 0) {
          this.walkedTaskPages.set(meta.id, markdown);
        }
        if (meta.notionId) {
          const notionId = normalizeNotionId(meta.notionId);
          const existingNotionPage = this.notionIndex.get(notionId);
          if (existingNotionPage) {
            throw new Error(
              `duplicate notionId "${notionId}" on pages "${existingNotionPage}" and "${meta.id}"`,
            );
          }
          const receiptPage = this.abortReceiptIndex.get(notionId);
          if (receiptPage && receiptPage !== meta.id) {
            throw new Error(
              `notionId "${notionId}" conflicts with pending abort receipt on page "${receiptPage}"`,
            );
          }
          this.notionIndex.set(notionId, meta.id);
        }
        const receipt = notionAbortReceipt(meta);
        if (receipt) {
          const existingReceiptPage = this.abortReceiptIndex.get(
            receipt.notionId,
          );
          if (existingReceiptPage) {
            throw new Error(
              `duplicate notion abort receipt "${receipt.notionId}" on pages "${existingReceiptPage}" and "${meta.id}"`,
            );
          }
          const boundPage = this.notionIndex.get(receipt.notionId);
          if (boundPage && boundPage !== meta.id) {
            throw new Error(
              `notion abort receipt "${receipt.notionId}" conflicts with bound page "${boundPage}"`,
            );
          }
          this.abortReceiptIndex.set(receipt.notionId, meta.id);
        }
        // self-heal id/title/created if they were missing
        if (partial.id === undefined || !partial.title || !partial.created) {
          await atomicWrite(indexPath, serializeLivePage(meta, markdown));
        }
        await this.walk(pageDir, meta.id);
      }),
    );
  }

  /** Give every sibling group valid, distinct fractional orders. */
  private async normalizeOrders(): Promise<void> {
    const groups = new Map<string | null, Entry[]>();
    for (const entry of this.index.values()) {
      const arr = groups.get(entry.parentId) || [];
      arr.push(entry);
      groups.set(entry.parentId, arr);
    }
    for (const arr of groups.values()) {
      const orders = arr.map((e) => e.meta.order);
      const ok =
        orders.every(Boolean) && new Set(orders).size === orders.length;
      if (ok) continue;
      arr.sort(
        (a, b) =>
          byOrder(a.meta.order || "~", b.meta.order || "~") ||
          a.meta.title.localeCompare(b.meta.title),
      );
      const keys = generateNKeysBetween(null, null, arr.length);
      for (let i = 0; i < arr.length; i++) {
        if (arr[i].meta.order === keys[i]) continue;
        arr[i].meta.order = keys[i];
        await this.persist(arr[i]);
      }
    }
  }

  private async persist(entry: Entry): Promise<void> {
    const indexPath = path.join(entry.dir, "index.md");
    const { markdown } = parsePage(await fs.readFile(indexPath, "utf8"));
    await atomicWrite(indexPath, serializeLivePage(entry.meta, markdown));
  }

  private moveIntentPath(): string {
    return assertInRoot(this.root, path.join(this.root, MOVE_INTENT_FILE));
  }

  private async writeMoveIntent(intent: MoveIntent): Promise<void> {
    try {
      await fs.stat(this.moveIntentPath());
      throw new Error("an unresolved cross-parent move intent already exists");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    await atomicWrite(this.moveIntentPath(), `${JSON.stringify(intent)}\n`);
  }

  private async clearMoveIntent(): Promise<void> {
    await fs.rm(this.moveIntentPath(), { force: true });
    await syncDirectory(this.root);
  }

  private boardIntentPath(): string {
    return assertInRoot(this.root, path.join(this.root, BOARD_INTENT_FILE));
  }

  private async writeBoardIntent(intent: BoardMutationIntent): Promise<void> {
    if (
      intent.pages.length === 0 ||
      intent.pages.length > MAX_BOARD_INTENT_PAGES
    ) {
      throw new Error("board mutation intent has too many pages");
    }
    const serialized = `${JSON.stringify(intent)}\n`;
    if (Buffer.byteLength(serialized, "utf8") > MAX_BOARD_INTENT_BYTES) {
      throw new Error("board mutation intent is too large");
    }
    try {
      await fs.stat(this.boardIntentPath());
      throw new Error("an unresolved board mutation intent already exists");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    await atomicWrite(this.boardIntentPath(), serialized);
  }

  private async clearBoardIntent(): Promise<void> {
    await fs.rm(this.boardIntentPath(), { force: true });
    await syncDirectory(this.root);
  }

  /** Finish an interrupted multi-page board mutation before rebuilding the
   * in-memory tree. Each page may be either at the exact before bytes or the
   * exact after bytes; any third state fails closed instead of guessing. */
  private async reconcileBoardIntent(): Promise<void> {
    let raw: string;
    try {
      raw = await fs.readFile(this.boardIntentPath(), "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    if (Buffer.byteLength(raw, "utf8") > MAX_BOARD_INTENT_BYTES) {
      throw new Error("board mutation intent is too large");
    }
    const intent = parseBoardMutationIntent(raw);
    for (const page of intent.pages) {
      const indexFile = moveIntentFile(this.root, page.indexFile);
      const currentRaw = await fs.readFile(indexFile, "utf8");
      const currentRev = hashRev(currentRaw);
      if (currentRaw === page.afterRaw && currentRev === page.afterRev) {
        continue;
      }
      if (currentRaw !== page.beforeRaw || currentRev !== page.beforeRev) {
        throw new Error(
          `board mutation page revision mismatch: ${page.pageId}`,
        );
      }
      await atomicWrite(indexFile, page.afterRaw);
    }
    await this.clearBoardIntent();
  }

  /** Complete or abandon one cross-parent move that was interrupted between
   *  the directory rename and order persistence. Runs before index rebuild so
   *  the in-memory hierarchy is always derived from a reconciled disk state. */
  private async reconcileMoveIntent(): Promise<void> {
    let raw: string;
    try {
      raw = await fs.readFile(this.moveIntentPath(), "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    const intent = parseMoveIntent(raw);
    const originalDir = moveIntentDirectory(this.root, intent.originalDir);
    const targetDir = moveIntentDirectory(this.root, intent.targetDir);
    if (originalDir === targetDir) {
      throw new Error("cross-parent move intent has identical directories");
    }
    const originalIndex = path.join(originalDir, "index.md");
    const targetIndex = path.join(targetDir, "index.md");
    const nest = intent.pageRefNest;
    const destinationPage = nest?.targetPage ?? intent.destinationPageRef;
    const originPage = intent.originPageRef;
    let parentIndex: string | undefined;
    let parentRaw: string | null = null;
    let destinationPageIndex: string | undefined;
    let destinationPageRaw: string | null = null;
    let originPageIndex: string | undefined;
    let originPageRaw: string | null = null;
    if (nest) {
      parentIndex = moveIntentFile(this.root, nest.parentIndex);
      if (parentIndex === originalIndex || parentIndex === targetIndex) {
        throw new Error("page-ref move intent parent overlaps its source page");
      }
      parentRaw = await readOptionalFile(parentIndex);
      const parentRev = parentRaw === null ? null : hashRev(parentRaw);
      const parentIsOriginal =
        parentRaw === nest.originalParentRaw &&
        parentRev === nest.originalParentRev;
      const parentIsNext =
        parentRaw === nest.nextParentRaw && parentRev === nest.nextParentRev;
      if (parentRaw === null || (!parentIsOriginal && !parentIsNext)) {
        throw new Error(
          `page-ref move intent parent revision mismatch: ${nest.parentPageId}`,
        );
      }
    }
    if (destinationPage) {
      destinationPageIndex = moveIntentFile(
        this.root,
        destinationPage.indexFile,
      );
      if (
        destinationPageIndex === originalIndex ||
        destinationPageIndex === targetIndex ||
        destinationPageIndex === parentIndex
      ) {
        throw new Error(
          "move intent destination page overlaps another participant",
        );
      }
      destinationPageRaw = await readOptionalFile(destinationPageIndex);
      const destinationPageRev =
        destinationPageRaw === null ? null : hashRev(destinationPageRaw);
      const destinationPageIsBefore =
        destinationPageRaw === destinationPage.beforeRaw &&
        destinationPageRev === destinationPage.beforeRev;
      const destinationPageIsAfter =
        destinationPageRaw === destinationPage.afterRaw &&
        destinationPageRev === destinationPage.afterRev;
      if (
        destinationPageRaw === null ||
        (!destinationPageIsBefore && !destinationPageIsAfter)
      ) {
        throw new Error(
          `move intent destination revision mismatch: ${destinationPage.pageId}`,
        );
      }
    }
    if (originPage) {
      originPageIndex = moveIntentFile(this.root, originPage.indexFile);
      if (
        originPageIndex === originalIndex ||
        originPageIndex === targetIndex ||
        originPageIndex === parentIndex ||
        originPageIndex === destinationPageIndex
      ) {
        throw new Error(
          "move intent origin page overlaps another participant",
        );
      }
      originPageRaw = await readOptionalFile(originPageIndex);
      const originPageRev =
        originPageRaw === null ? null : hashRev(originPageRaw);
      const originPageIsBefore =
        originPageRaw === originPage.beforeRaw &&
        originPageRev === originPage.beforeRev;
      const originPageIsAfter =
        originPageRaw === originPage.afterRaw &&
        originPageRev === originPage.afterRev;
      if (
        originPageRaw === null ||
        (!originPageIsBefore && !originPageIsAfter)
      ) {
        throw new Error(
          `move intent origin revision mismatch: ${originPage.pageId}`,
        );
      }
    }
    const [originalRaw, targetRaw] = await Promise.all([
      readOptionalFile(originalIndex),
      readOptionalFile(targetIndex),
    ]);
    if (originalRaw !== null && targetRaw !== null) {
      throw new Error(`ambiguous move intent for page ${intent.pageId}`);
    }
    if (targetRaw !== null) {
      const current = parsePage(targetRaw);
      if (current.meta.id !== intent.pageId) {
        throw new Error(`move intent target id mismatch: ${intent.pageId}`);
      }
      const nextMeta = {
        ...current.meta,
        order: intent.nextOrder,
        updated: intent.updated,
      } as PageMeta;
      await atomicWrite(targetIndex, serializeLivePage(nextMeta, current.markdown));
      if (nest && parentIndex && parentRaw !== nest.nextParentRaw) {
        await atomicWrite(parentIndex, nest.nextParentRaw);
      }
      if (
        destinationPage &&
        destinationPageIndex &&
        destinationPageRaw !== destinationPage.afterRaw
      ) {
        await atomicWrite(destinationPageIndex, destinationPage.afterRaw);
      }
      if (
        originPage &&
        originPageIndex &&
        originPageRaw !== originPage.afterRaw
      ) {
        await atomicWrite(originPageIndex, originPage.afterRaw);
      }
      await syncDirectory(path.dirname(originalDir));
      if (path.dirname(targetDir) !== path.dirname(originalDir)) {
        await syncDirectory(path.dirname(targetDir));
      }
      await this.clearMoveIntent();
      return;
    }
    if (originalRaw !== null) {
      const current = parsePage(originalRaw);
      if (current.meta.id !== intent.pageId) {
        throw new Error(`move intent source id mismatch: ${intent.pageId}`);
      }
      if (nest && parentIndex && parentRaw !== nest.originalParentRaw) {
        await atomicWrite(parentIndex, nest.originalParentRaw);
      }
      if (
        destinationPage &&
        destinationPageIndex &&
        destinationPageRaw !== destinationPage.beforeRaw
      ) {
        await atomicWrite(destinationPageIndex, destinationPage.beforeRaw);
      }
      if (
        originPage &&
        originPageIndex &&
        originPageRaw !== originPage.beforeRaw
      ) {
        await atomicWrite(originPageIndex, originPage.beforeRaw);
      }
      try {
        await fs.rmdir(targetDir);
        await syncDirectory(path.dirname(targetDir));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      await this.clearMoveIntent();
      return;
    }
    throw new Error(`move intent lost both page locations: ${intent.pageId}`);
  }

  /** A rename is atomic on disk but there is a tiny await boundary before the
   *  in-memory paths are swapped. A concurrent read that hits that boundary
   *  retries after the active mutation queue settles instead of surfacing a
   *  transient ENOENT as a 500. */
  private async readRaw(id: string): Promise<{ entry: Entry; raw: string }> {
    let entry = this.get(id);
    const read = (e: Entry) =>
      fs.readFile(
        assertInRoot(this.root, path.join(e.dir, "index.md")),
        "utf8",
      );
    try {
      return { entry, raw: await read(entry) };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      const pending = this.mutationTail;
      await pending;
      entry = this.get(id);
      return { entry, raw: await read(entry) };
    }
  }

  private get(id: string): Entry {
    const e = this.index.get(id);
    if (!e) throw new NotFoundError(id);
    return e;
  }

  private notionEntry(notionId: string): Entry | undefined {
    const pageId = this.notionIndex.get(notionId);
    return pageId ? this.index.get(pageId) : undefined;
  }

  private abortReceiptEntry(notionId: string): Entry | undefined {
    const pageId = this.abortReceiptIndex.get(notionId);
    return pageId ? this.index.get(pageId) : undefined;
  }

  /** Reconcile one entry after a no-overwrite abort rollback/race. The canonical
   * regular index is the only authority; stale in-memory Notion mappings are
   * removed before the exact visible binding is reinstalled. */
  private async refreshEntryFromCanonical(entry: Entry): Promise<void> {
    const indexPath = assertInRoot(this.root, path.join(entry.dir, "index.md"));
    const canonical = await readRegularTextNoFollow(indexPath);
    if (!canonical) throw new Error("notion abort canonical index is missing");
    const parsed = parsePage(canonical.text);
    const meta = {
      ...parsed.meta,
      id: parsed.meta.id || entry.meta.id,
      title: parsed.meta.title || entry.meta.title,
      order: parsed.meta.order || entry.meta.order,
      created: parsed.meta.created || entry.meta.created,
      updated: parsed.meta.updated || entry.meta.updated,
    } as PageMeta;
    if (meta.id !== entry.meta.id) {
      throw new Error("notion abort canonical page id changed");
    }
    for (const [candidateNotionId, pageId] of this.notionIndex) {
      if (pageId === entry.meta.id) this.notionIndex.delete(candidateNotionId);
    }
    for (const [candidateNotionId, pageId] of this.abortReceiptIndex) {
      if (pageId === entry.meta.id) {
        this.abortReceiptIndex.delete(candidateNotionId);
      }
    }
    entry.meta = meta;
    if (meta.notionId) {
      const notionId = normalizeNotionId(meta.notionId);
      const existing = this.notionIndex.get(notionId);
      if (existing && existing !== entry.meta.id) {
        throw new Error(`duplicate notionId after abort reconciliation: ${notionId}`);
      }
      this.notionIndex.set(notionId, entry.meta.id);
    }
    const receipt = notionAbortReceipt(meta);
    if (receipt) {
      const existing = this.abortReceiptIndex.get(receipt.notionId);
      if (existing && existing !== entry.meta.id) {
        throw new Error(
          `duplicate notion abort receipt after reconciliation: ${receipt.notionId}`,
        );
      }
      const bound = this.notionIndex.get(receipt.notionId);
      if (bound && bound !== entry.meta.id) {
        throw new Error(
          `notion abort receipt conflicts after reconciliation: ${receipt.notionId}`,
        );
      }
      this.abortReceiptIndex.set(receipt.notionId, entry.meta.id);
    }
  }

  private async abortTransactionIsReleaseSafe(entry: Entry): Promise<boolean> {
    try {
      await fs.lstat(this.moveIntentPath());
      return false;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") return false;
    }
    const entries = await fs.readdir(entry.dir, { withFileTypes: true });
    if (entries.some((candidate) => candidate.name.startsWith(".brain-abort-intent-"))) {
      return false;
    }
    const canonical = await readRegularTextNoFollow(
      assertInRoot(this.root, path.join(entry.dir, "index.md")),
    );
    if (!canonical || parsePage(canonical.text).meta.id !== entry.meta.id) return false;
    await this.refreshEntryFromCanonical(entry);
    return true;
  }

  private notionStatus(entry: Entry): NotionImportStatus {
    const receipt = notionAbortReceipt(entry.meta);
    const notionId = entry.meta.notionId ?? receipt?.notionId;
    if (!notionId) {
      throw new Error(`page is not bound to Notion: ${entry.meta.id}`);
    }
    return {
      id: entry.meta.id,
      title: entry.meta.title,
      icon: entry.meta.icon,
      notionId,
      sourceHash: entry.meta.notionSourceHash,
      conversionHash: entry.meta.notionConversionHash,
      current: {
        parentId: entry.parentId,
        beforeId: this.beforeIdFor(entry),
      },
      trackedBaseline:
        entry.meta.notionTargetParentId !== undefined &&
        entry.meta.notionTargetBeforeId !== undefined &&
        entry.meta.notionTargetOrder
          ? {
              parentId: entry.meta.notionTargetParentId,
              beforeId: entry.meta.notionTargetBeforeId,
              order: entry.meta.notionTargetOrder,
            }
          : undefined,
      importing:
        entry.meta.notionImportHash && entry.meta.notionImportStarted
          ? (() => {
              const retryAfterMs = notionLeaseRemainingMs(
                entry.meta.notionImportStarted,
              );
              return {
                sourceHash: entry.meta.notionImportHash,
                started: entry.meta.notionImportStarted,
                leaseFresh: retryAfterMs > 0,
                retryAfterMs,
              };
            })()
          : undefined,
      pendingAbort: receipt
        ? {
            pageId: entry.meta.id,
            sourceHash: receipt.sourceHash,
            status: receipt.status,
            cleanup: {
              stagingRemoved: receipt.stagingRemoved,
              notionBindingRemoved: receipt.status === "detached",
              placeholderPreserved: true,
            },
          }
        : undefined,
      deleted: this.isDeleted(entry.meta.id),
    };
  }

  /** Caller owns mutate(). Refreshes the lease only after disk state and the
   *  target baseline still match the token. */
  private async renewNotionReservation(
    entry: Entry,
    sourceHash: string,
    reservationToken: string,
    src?: string,
  ): Promise<void> {
    if (this.isDeleted(entry.meta.id)) {
      throw new NotionImportConflictError(
        "page_deleted",
        `notion page is in trash: ${entry.meta.notionId ?? entry.meta.id}`,
      );
    }
    const indexPath = assertInRoot(this.root, path.join(entry.dir, "index.md"));
    const raw = await fs.readFile(indexPath, "utf8");
    const current = parsePage(raw);
    const loadedMeta = {
      ...current.meta,
      id: current.meta.id || entry.meta.id,
      title: current.meta.title || entry.meta.title,
      order: current.meta.order || entry.meta.order,
      created: current.meta.created || entry.meta.created,
      updated: current.meta.updated || entry.meta.updated,
    } as PageMeta;
    if (
      loadedMeta.notionImportHash !== sourceHash ||
      loadedMeta.notionImportToken !== reservationToken
    ) {
      throw new NotionImportConflictError(
        "reservation_mismatch",
        `notion reservation does not match: ${loadedMeta.notionId ?? entry.meta.id}`,
      );
    }
    if (
      notionImportBaseRev(loadedMeta, current.markdown) !==
      loadedMeta.notionImportBaseRev
    ) {
      throw new NotionImportConflictError(
        "source_changed",
        `page changed after notion reservation: ${entry.meta.id}`,
      );
    }
    const atBaseline = this.notionBaselinePlacementIntact(entry, loadedMeta);
    const atDesired =
      entry.parentId === loadedMeta.notionImportParentId &&
      this.beforeIdFor(entry) === loadedMeta.notionImportBeforeId;
    if (!atBaseline && !atDesired) {
      throw new NotionImportConflictError(
        "source_changed",
        `page hierarchy changed after notion reservation: ${entry.meta.id}`,
      );
    }
    const nextMeta: PageMeta = {
      ...loadedMeta,
      notionImportStarted: now(),
    };
    const content = serializeLivePage(nextMeta, current.markdown);
    let durabilityError: unknown;
    try {
      await atomicWrite(indexPath, content);
    } catch (error) {
      // A post-rename directory fsync failure can leave the renewed lease fully
      // visible. Keep memory aligned with that exact disk state so another token
      // cannot take over based on the expired pre-renewal timestamp.
      if (!(await fileHasExactContent(indexPath, content))) throw error;
      durabilityError = error;
    }
    entry.meta = nextMeta;
    scheduleCommit(this.root);
    if (durabilityError) throw durabilityError;
    emitStore({ type: "meta", id: entry.meta.id, src });
  }

  private notionStageDir(reservationToken: string): string {
    if (!/^[A-Za-z0-9_-]{16,128}$/.test(reservationToken)) {
      throw new NotionImportConflictError(
        "reservation_mismatch",
        "invalid notion reservation token",
      );
    }
    return assertInRoot(
      this.notionStagingRoot,
      path.join(this.notionStagingRoot, reservationToken),
    );
  }

  private async ensureNotionStagingRoot(): Promise<void> {
    const base = path.dirname(this.notionStagingRoot);
    const baseIdentity = await ensurePrivateOwnedDirectory(base);
    await ensurePrivateOwnedDirectory(this.notionStagingRoot);
    await assertPrivateOwnedDirectory(base, baseIdentity);
  }

  private async ensureNotionStageDirectory(
    reservationToken: string,
  ): Promise<{ dir: string; identity: DirectoryIdentity }> {
    await this.ensureNotionStagingRoot();
    const rootIdentity = await assertPrivateOwnedDirectory(
      this.notionStagingRoot,
    );
    const dir = this.notionStageDir(reservationToken);
    const identity = await ensurePrivateOwnedDirectory(dir);
    await assertPrivateOwnedDirectory(this.notionStagingRoot, rootIdentity);
    return { dir, identity };
  }

  private async stageNotionAttachment(
    reservationToken: string,
    input: NotionAttachmentInput,
  ): Promise<SavedAttachment> {
    // Notion may contain HTML/JS/XML downloads. They are preserved only in the
    // importer path and receive a .bin canonical name, so media serves them as
    // octet-stream + attachment + nosniff instead of active same-origin data.
    const mimeType = validateAttachment(input, { allowActive: true });
    const displayName = normalizeAttachmentDisplayName(input.originalName);
    const extension = canonicalAttachmentExtension(displayName, mimeType);
    const contentHash = createHash("sha256").update(input.data).digest("hex");
    const expectedSha256 = input.expectedSha256.toLowerCase();
    if (!SOURCE_HASH_RE.test(expectedSha256) || contentHash !== expectedSha256) {
      throw new AttachmentValidationError(
        "hash_mismatch",
        "notion attachment bytes do not match expectedSha256",
      );
    }
    const savedName = `${contentHash}${extension}`;
    const { dir, identity: stageIdentity } =
      await this.ensureNotionStageDirectory(reservationToken);
    const file = assertInRoot(dir, path.join(dir, savedName));
    // The Store mutation queue serializes cleanup, accounting, and the write,
    // so concurrent reservations cannot both observe the same remaining quota.
    await this.reconcileNotionStaging();
    const existing = await regularFileDigestNoFollow(file);
    if (existing) {
      if (existing.sha256 !== contentHash) {
        throw new Error("staged attachment hash mismatch");
      }
    } else {
      try {
        await fs.lstat(file);
        throw new Error("staged attachment is not a stable regular file");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      const reservationUsage = await this.scanNotionStageDirectory(dir);
      if (reservationUsage.files >= MAX_NOTION_STAGE_FILES) {
        throw new AttachmentValidationError(
          "quota_exceeded",
          `notion reservation exceeds ${MAX_NOTION_STAGE_FILES} staged files`,
        );
      }
      if (
        reservationUsage.bytes + input.data.byteLength >
        MAX_NOTION_STAGE_BYTES
      ) {
        throw new AttachmentValidationError(
          "quota_exceeded",
          `notion reservation exceeds ${MAX_NOTION_STAGE_BYTES} staged bytes`,
        );
      }
      const globalUsage = await this.scanNotionStagingUsage();
      if (globalUsage.files + 1 > this.notionStagingLimits.maxFiles) {
        throw new AttachmentValidationError(
          "quota_exceeded",
          `notion staging exceeds ${this.notionStagingLimits.maxFiles} total files`,
        );
      }
      if (
        globalUsage.bytes + input.data.byteLength >
        this.notionStagingLimits.maxBytes
      ) {
        throw new AttachmentValidationError(
          "quota_exceeded",
          `notion staging exceeds ${this.notionStagingLimits.maxBytes} total bytes`,
        );
      }
      const disk = await fs.statfs(dir);
      const freeBytes = disk.bavail * disk.bsize;
      if (
        freeBytes - input.data.byteLength <
        this.notionStagingLimits.minFreeBytes
      ) {
        throw new AttachmentValidationError(
          "quota_exceeded",
          "not enough disk headroom for notion attachment staging",
        );
      }
      await atomicWrite(file, input.data);
      await assertPrivateOwnedDirectory(dir, stageIdentity);
    }
    return {
      url: `/_attachments-v2/${savedName}`,
      name: displayName,
      size: input.data.byteLength,
      type: mimeType,
    };
  }

  /** Copy only files referenced by the finalized Markdown into the canonical
   *  notes tree. Staged extras remain ephemeral and are removed after success. */
  private async promoteNotionAttachments(
    reservationToken: string,
    markdown: string,
    extraUrls: Array<string | undefined> = [],
  ): Promise<void> {
    const names = referencedAttachmentNames(markdown);
    for (const url of extraUrls) {
      if (!url) continue;
      const name = localAttachmentName(url);
      if (name) names.add(name);
    }
    if (names.size === 0) return;
    const stageDir = this.notionStageDir(reservationToken);
    await assertPrivateOwnedDirectory(stageDir).catch(rethrowStagingFailure);
    const attachmentDir = assertInRoot(
      this.root,
      path.join(this.root, "_attachments"),
    );
    const attachmentIdentity = await ensureRealDirectory(attachmentDir).catch(
      rethrowAttachmentStoreFailure,
    );
    const plan: Array<{
      canonical: string;
      staged: string;
      expectedHash: string;
      size: number;
    }> = [];
    for (const name of names) {
      const expectedHash = name.split(".", 1)[0];
      if (!/^[a-f0-9]{64}$/.test(expectedHash)) {
        throw new NotionImportConflictError(
          "missing_attachment",
          "notion attachment is not content-addressed",
        );
      }
      const canonical = assertInRoot(
        attachmentDir,
        path.join(attachmentDir, name),
      );
      const canonicalDigest = await regularFileDigestNoFollow(canonical).catch(
        rethrowAttachmentStoreFailure,
      );
      const canonicalHealthy = canonicalDigest?.sha256 === expectedHash;
      if (canonicalHealthy) continue;
      const staged = assertInRoot(stageDir, path.join(stageDir, name));
      const stagedDigest = await regularFileDigestNoFollow(staged).catch(
        rethrowStagingFailure,
      );
      if (!stagedDigest) {
        throw new NotionImportConflictError(
          "missing_attachment",
          "attachment was not uploaded for this reservation",
        );
      }
      if (stagedDigest.sha256 !== expectedHash) {
        throw new NotionImportConflictError(
          "missing_attachment",
          "attachment content hash mismatch",
        );
      }
      plan.push({ canonical, staged, expectedHash, size: stagedDigest.size });
    }
    if (plan.length === 0) return;
    const disk = await fs.statfs(attachmentDir).catch(
      rethrowAttachmentStoreFailure,
    );
    const promotionBytes = plan.reduce(
      (total, item) => total + item.size,
      0,
    );
    if (
      disk.bavail * disk.bsize - promotionBytes <
      this.notionStagingLimits.minFreeBytes
    ) {
      throw new AttachmentValidationError(
        "quota_exceeded",
        "not enough disk headroom to promote notion attachments",
      );
    }
    for (const item of plan) {
      await atomicCopyFileVerified(
        item.staged,
        item.canonical,
        item.expectedHash,
        attachmentIdentity,
      ).catch(rethrowAttachmentStoreFailure);
    }
    await assertRealDirectory(attachmentDir, attachmentIdentity).catch(
      rethrowAttachmentStoreFailure,
    );
  }

  private async canonicalAttachmentsHealthy(
    markdown: string,
    extraUrls: Array<string | undefined> = [],
  ): Promise<boolean> {
    const attachmentDir = assertInRoot(
      this.root,
      path.join(this.root, "_attachments"),
    );
    const names = referencedAttachmentNames(markdown);
    for (const url of extraUrls) {
      if (!url) continue;
      const name = localAttachmentName(url);
      if (name) names.add(name);
    }
    if (names.size === 0) return true;
    let attachmentIdentity: DirectoryIdentity;
    try {
      attachmentIdentity = await assertRealDirectory(attachmentDir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
      rethrowAttachmentStoreFailure(error);
    }
    for (const name of names) {
      const expectedHash = name.split(".", 1)[0];
      if (!/^[a-f0-9]{64}$/.test(expectedHash)) return false;
      const digest = await regularFileDigestNoFollow(
        assertInRoot(attachmentDir, path.join(attachmentDir, name)),
      );
      if (digest?.sha256 !== expectedHash) return false;
    }
    await assertRealDirectory(attachmentDir, attachmentIdentity).catch(
      rethrowAttachmentStoreFailure,
    );
    return true;
  }

  private async removeNotionStaging(reservationToken: string): Promise<void> {
    try {
      await this.ensureNotionStagingRoot();
      const dir = this.notionStageDir(reservationToken);
      try {
        await assertPrivateOwnedDirectory(dir);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
        throw error;
      }
      await fs.rm(dir, {
        recursive: true,
        force: true,
      });
    } catch (error) {
      rethrowStagingFailure(error);
    }
  }

  private async tryRemoveNotionStaging(
    reservationToken: string,
  ): Promise<boolean> {
    try {
      await this.removeNotionStaging(reservationToken);
      return true;
    } catch {
      return false;
    }
  }

  private assertNotionCleanupTokenUnowned(
    reservationToken: string,
    finalizedPageId: string,
  ): void {
    const owner = [...this.index.values()].find(
      (candidate) => candidate.meta.notionImportToken === reservationToken,
    );
    if (owner && owner.meta.id !== finalizedPageId) {
      throw new NotionImportConflictError(
        "reservation_mismatch",
        "notion reservation token belongs to another page",
      );
    }
  }

  /** Remove orphan/stale staging while leaving the reservation frontmatter in
   *  place. A stale owner can therefore resume with the same journal token and
   *  re-upload, or a new token can take over through the normal reserve path. */
  private async reconcileNotionStaging(): Promise<void> {
    await this.ensureNotionStagingRoot();
    let entries: import("node:fs").Dirent[];
    try {
      entries = await fs.readdir(this.notionStagingRoot, {
        withFileTypes: true,
      });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    const activeTokens = new Map<string, boolean>();
    const timestamp = Date.now();
    for (const entry of this.index.values()) {
      const token = entry.meta.notionImportToken;
      if (!token) continue;
      normalizeReservationToken(token);
      if (activeTokens.has(token)) {
        throw new Error("duplicate notion reservation token");
      }
      activeTokens.set(
        token,
        isNotionLeaseFresh(entry.meta.notionImportStarted, timestamp),
      );
    }
    for (const entry of entries) {
      const dir = assertInRoot(
        this.notionStagingRoot,
        path.join(this.notionStagingRoot, entry.name),
      );
      if (activeTokens.get(entry.name) === true) {
        if (!entry.isDirectory()) {
          throw new Error("active notion staging entry is not a directory");
        }
        await assertPrivateOwnedDirectory(dir);
      } else {
        await fs.rm(dir, { recursive: true, force: true });
      }
    }
  }

  /** Fail closed on nested directories, symlinks, sockets, or disappearing
   *  entries. Only regular staged files participate in quota accounting. */
  private async scanNotionStageDirectory(
    dir: string,
  ): Promise<{ files: number; bytes: number }> {
    const identity = await assertPrivateOwnedDirectory(dir);
    const entries = await fs.readdir(dir, { withFileTypes: true });
    let bytes = 0;
    for (const entry of entries) {
      if (!entry.isFile()) {
        throw new Error("unexpected notion staging entry");
      }
      const digest = await regularFileDigestNoFollow(
        assertInRoot(dir, path.join(dir, entry.name)),
      );
      if (!digest) {
        throw new Error("unexpected notion staging entry");
      }
      bytes += digest.size;
    }
    await assertPrivateOwnedDirectory(dir, identity);
    return { files: entries.length, bytes };
  }

  private async scanNotionStagingUsage(): Promise<{
    files: number;
    bytes: number;
  }> {
    await this.ensureNotionStagingRoot();
    const rootIdentity = await assertPrivateOwnedDirectory(
      this.notionStagingRoot,
    );
    const entries = await fs.readdir(this.notionStagingRoot, {
      withFileTypes: true,
    });
    let files = 0;
    let bytes = 0;
    for (const entry of entries) {
      if (!entry.isDirectory()) {
        throw new Error("unexpected notion staging entry");
      }
      await assertPrivateOwnedDirectory(
        assertInRoot(
          this.notionStagingRoot,
          path.join(this.notionStagingRoot, entry.name),
        ),
      );
      const usage = await this.scanNotionStageDirectory(
        assertInRoot(
          this.notionStagingRoot,
          path.join(this.notionStagingRoot, entry.name),
        ),
      );
      files += usage.files;
      bytes += usage.bytes;
    }
    await assertPrivateOwnedDirectory(this.notionStagingRoot, rootIdentity);
    return { files, bytes };
  }

  private siblings(parentId: string | null): Entry[] {
    return [...this.index.values()]
      .filter((e) => e.parentId === parentId && !e.meta.deleted)
      .sort((a, b) => byOrder(a.meta.order, b.meta.order));
  }

  private beforeIdFor(entry: Entry): string | null {
    const siblings = this.siblings(entry.parentId);
    const index = siblings.findIndex((candidate) => candidate.meta.id === entry.meta.id);
    return index >= 0 ? siblings[index + 1]?.meta.id ?? null : null;
  }

  /** Import pass one may append more fresh placeholders after this entry. They
   *  are an importer-owned extension of the original slot, not a manual
   *  hierarchy edit. All ordinary intervening pages still invalidate the base. */
  private notionBaselinePlacementIntact(
    entry: Entry,
    meta: PageMeta,
  ): boolean {
    if (
      entry.parentId !== meta.notionImportBaseParentId ||
      meta.order !== meta.notionImportBaseOrder
    ) {
      return false;
    }
    const baselineBeforeId = meta.notionImportBaseBeforeId;
    if (this.beforeIdFor(entry) === baselineBeforeId) return true;
    const siblings = this.siblings(entry.parentId);
    const entryIndex = siblings.findIndex(
      (candidate) => candidate.meta.id === entry.meta.id,
    );
    const boundaryIndex = baselineBeforeId
      ? siblings.findIndex((candidate) => candidate.meta.id === baselineBeforeId)
      : siblings.length;
    if (entryIndex < 0 || boundaryIndex <= entryIndex) return false;
    const intervening = siblings.slice(entryIndex + 1, boundaryIndex);
    return (
      intervening.length > 0 &&
      intervening.every(
        (candidate) =>
          candidate.meta.notionImportCreated === true &&
          Boolean(candidate.meta.notionImportHash) &&
          Boolean(candidate.meta.notionImportToken),
      )
    );
  }

  private orderForPlacement(
    parentId: string | null,
    beforeId: string | null,
    excludeId?: string,
  ): string {
    const siblings = this.siblings(parentId).filter(
      (candidate) => candidate.meta.id !== excludeId,
    );
    const index = beforeId
      ? siblings.findIndex((candidate) => candidate.meta.id === beforeId)
      : siblings.length;
    if (beforeId && index < 0) {
      throw new NotionImportConflictError(
        "reservation_mismatch",
        `before page is not an active sibling: ${beforeId}`,
      );
    }
    const previous = index > 0 ? siblings[index - 1] : null;
    const next = index < siblings.length ? siblings[index] : null;
    return generateKeyBetween(
      previous ? previous.meta.order : null,
      next ? next.meta.order : null,
    );
  }

  /** Validate a desired import slot without requiring the next sibling to have
   *  moved there yet. Pass two can therefore reserve a whole cross-parent
   *  reorder; finalize still enforces next-sibling-first before the real move. */
  private validateNotionPlacement(
    parentId: string | null,
    beforeId: string | null,
    excludeId?: string,
  ): boolean {
    if (!beforeId) return false;
    if (beforeId === excludeId) {
      throw new NotionImportConflictError(
        "reservation_mismatch",
        "a notion page cannot be placed before itself",
      );
    }
    const before = this.get(beforeId);
    if (this.isDeleted(beforeId)) {
      throw new NotionImportConflictError(
        "page_deleted",
        `next notion sibling is in trash: ${beforeId}`,
      );
    }
    const futureParent =
      before.meta.notionImportHash &&
      before.meta.notionImportParentId !== undefined
        ? before.meta.notionImportParentId
        : before.parentId;
    if (futureParent !== parentId) {
      throw new NotionImportConflictError(
        "reservation_mismatch",
        `before page is not reserved for the target parent: ${beforeId}`,
      );
    }
    return before.parentId === parentId;
  }

  // ── public API ──────────────────────────────────────────────

  resolve(id: string): string {
    return assertInRoot(this.root, this.get(id).dir);
  }

  /** Deep production readiness check. It runs through the same mutation queue
   *  as page writes, verifies the Git-backed source of truth, and performs a
   *  durable write/read/unlink cycle without creating a note or Git commit. */
  async readiness(): Promise<void> {
    return this.mutate(async () => {
      await assertGitReady(this.root);
      await assertGitSnapshotHealthy(this.root);
      const probe = assertInRoot(
        this.root,
        path.join(
          /* turbopackIgnore: true */ this.root,
          `.brain-readiness-${process.pid}-${nanoid(12)}`,
        ),
      );
      const expected = `brain-readiness ${now()}\n`;
      let written = false;
      try {
        await atomicWrite(probe, expected);
        written = true;
        const actual = await fs.readFile(probe, "utf8");
        if (actual !== expected) throw new Error("readiness probe mismatch");
      } finally {
        if (written) {
          await fs.rm(probe);
          await syncDirectory(this.root);
        } else {
          await fs.rm(probe, { force: true }).catch(() => undefined);
        }
      }
    });
  }

  readDirectChildren(
    parentId: string,
  ): readonly Readonly<{
    id: string;
    title: string;
    icon?: string;
    kind?: "app";
  }>[] {
    this.get(parentId);
    return Object.freeze(
      this.siblings(parentId)
        .filter((entry) => !entry.meta.collectionRow)
        .map((entry) =>
          Object.freeze({
            id: entry.meta.id,
            title: entry.meta.title,
            ...(entry.meta.icon === undefined
              ? {}
              : { icon: entry.meta.icon }),
            ...(entry.meta.kind === undefined
              ? {}
              : { kind: entry.meta.kind }),
          }),
        ),
    );
  }

  /** The live title and icon of one page, for a surface that has already
   *  decided it may show them — the gate is the caller's, never this method's.
   *  Same projection as `readDirectChildren`, one page at a time, so a shared
   *  page can draw a link to a grandchild with the name it carries now, and a
   *  collection row is as little a page here as it is there. An id the tree
   *  does not have answers null rather than throwing: a public caller learns
   *  nothing from the difference between a page that moved away and one that
   *  never existed. */
  readPageLabel(
    id: string,
  ): Readonly<{
    id: string;
    title: string;
    icon?: string;
    kind?: "app";
  }> | null {
    const entry = this.index.get(id);
    if (!entry || entry.meta.collectionRow) return null;
    return Object.freeze({
      id: entry.meta.id,
      title: entry.meta.title,
      ...(entry.meta.icon === undefined ? {} : { icon: entry.meta.icon }),
      ...(entry.meta.kind === undefined ? {} : { kind: entry.meta.kind }),
    });
  }

  getTree(): TreeNode[] {
    const build = (parentId: string | null): TreeNode[] =>
      this.siblings(parentId).map((e) => {
        const children = build(e.meta.id);
        return {
          id: e.meta.id,
          parentId,
          title: e.meta.title,
          icon: e.meta.icon,
          cover: e.meta.cover,
          sticker: stickerPreview(e.meta.stickers),
          order: e.meta.order,
          public: e.meta.public,
          shareLocked: e.meta.sharePass ? true : undefined,
          shareExpiresAt: e.meta.shareExpiresAt,
          shareEdit: e.meta.shareEdit,
          category: e.meta.category,
          pinned: e.meta.pinned,
          created: e.meta.created,
          updated: e.meta.updated,
          updatedBy: e.meta.updatedBy,
          updatedByName: e.meta.updatedByName,
          status: e.meta.status,
          tags: e.meta.tags,
          view: e.meta.view,
          font: e.meta.font,
          smallText: e.meta.smallText,
          fullWidth: e.meta.fullWidth,
          sections: e.meta.sections,
          notionId: e.meta.notionId,
          collection: e.meta.collection,
          collectionRow: e.meta.collectionRow,
          kind: e.meta.kind,
          // Through the same validation every other app-aware reader uses.
          // `TreeNode.app` is typed `AppMeta` and this projection is what the
          // whole client reads, so a map off somebody's disk handed on here
          // is a shape React is told it can trust and cannot. The node keeps
          // its `kind`: the page is an app page with no usable app, which is
          // what the canvas has to draw.
          app: validAppMeta(e.meta.app) ?? undefined,
          hasChildren: children.length > 0,
          children,
        };
      });
    return build(null);
  }

  /** True when this page or any ancestor is soft-deleted. Shared routes use
   *  this in addition to public metadata so old/partial trash state stays safe. */
  isDeleted(id: string): boolean {
    return this.isDeletedAfterRestore(id);
  }

  private isDeletedAfterRestore(id: string, restoredIds?: ReadonlySet<string>): boolean {
    let current: Entry | undefined = this.get(id);
    while (current) {
      if (current.meta.deleted && !restoredIds?.has(current.meta.id)) return true;
      current = current.parentId ? this.index.get(current.parentId) : undefined;
    }
    return false;
  }

  /** Read-only ancestry check for public surfaces. The root contains itself.
   * Missing ids fail closed instead of exposing Store internals or throwing
   * different errors to a public caller. */
  isWithinSubtree(rootId: string, targetId: string): boolean {
    if (!this.index.has(rootId)) return false;
    let current = this.index.get(targetId);
    const seen = new Set<string>();
    while (current && !seen.has(current.meta.id)) {
      if (current.meta.id === rootId) return true;
      seen.add(current.meta.id);
      current = current.parentId
        ? this.index.get(current.parentId)
        : undefined;
    }
    return false;
  }

  /** The three share facts a folded link is resolved from, off the index and
   *  without touching the disk: whether this page is a root of its own, when
   *  that grant ends, and which ancestor absorbed the grant it used to have.
   *  A missing id is null, the same fail-closed answer the ancestry check
   *  gives a public caller. */
  readShareNode(id: string): ShareFoldNode | null {
    const entry = this.index.get(id);
    if (!entry) return null;
    return Object.freeze({
      public: entry.meta.public === true,
      shareExpiresAt: entry.meta.shareExpiresAt ?? null,
      sharedUnder: entry.meta.sharedUnder ?? null,
    });
  }

  private shareScopeSnapshot(id: string): ShareScopeSnapshot {
    const root = this.get(id);
    if (this.isDeleted(id)) throw new NotFoundError(id);
    const descendants = [...this.index.values()]
      .filter(
        (entry) =>
          entry.meta.id !== id &&
          this.isWithinSubtree(id, entry.meta.id) &&
          !this.isDeleted(entry.meta.id),
      )
      .map((entry) => `${entry.meta.id}:${entry.parentId ?? ""}`)
      .sort();
    const overlappingRoots = [...this.index.values()]
      .filter(
        (entry) =>
          entry.meta.id !== id &&
          !!entry.meta.public &&
          (this.isWithinSubtree(entry.meta.id, id) ||
            this.isWithinSubtree(id, entry.meta.id)),
      )
      .map((entry) => ({
        rootId: entry.meta.id,
        title: entry.meta.title,
        ...(entry.meta.kind === undefined ? {} : { kind: entry.meta.kind }),
        relation: (this.isWithinSubtree(entry.meta.id, id)
          ? "ancestor"
          : "descendant") as "ancestor" | "descendant",
        shareExpiresAt:
          typeof entry.meta.shareExpiresAt === "string"
            ? entry.meta.shareExpiresAt
            : null,
        shareLocked: !!entry.meta.sharePass,
      }))
      .sort((a, b) => {
        if (a.relation !== b.relation) {
          return a.relation === "ancestor" ? -1 : 1;
        }
        return a.rootId < b.rootId ? -1 : a.rootId > b.rootId ? 1 : 0;
      });
    const scopeToken = createHash("sha256")
      .update(
        JSON.stringify({
          rootId: id,
          descendants,
          overlappingRoots,
          public: !!root.meta.public,
          sharePass: root.meta.sharePass ?? null,
          shareExpiresAt: root.meta.shareExpiresAt ?? null,
          shareVersion: root.meta.shareVersion ?? 0,
          shareEdit: !!root.meta.shareEdit,
        }),
      )
      .digest("hex");
    return {
      rootId: id,
      descendantCount: descendants.length,
      overlappingRoots,
      scopeToken,
      public: !!root.meta.public,
      shareLocked: !!root.meta.sharePass,
      shareEdit: !!root.meta.shareEdit,
      shareExpiresAt: root.meta.shareExpiresAt ?? null,
      shareVersion: root.meta.shareVersion ?? 0,
    };
  }

  /** Stable owner disclosure read. A synchronous snapshot bracketed by the
   * seqlock cannot overlap an in-flight writer; queued writers may proceed
   * afterward and are detected by configureShare's token check. */
  async readShareScope(id: string): Promise<ShareScopeSnapshot> {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const before = this.readMutationState();
      if (before.active) {
        await this.waitForMutationIdle(250);
        continue;
      }
      const snapshot = this.shareScopeSnapshot(id);
      const after = this.readMutationState();
      if (!after.active && after.generation === before.generation) {
        return snapshot;
      }
    }
    throw new Error("share scope is busy");
  }

  async readPage(id: string): Promise<Page> {
    const { entry, raw } = await this.readRaw(id);
    const { meta: fresh, markdown } = parsePage(raw);
    // Do not assign disk state back into the shared Entry from a read. A read
    // can overlap an updateMeta() await and would otherwise clobber its pending
    // in-memory patch with the previous on-disk metadata.
    const meta = {
      ...fresh,
      id: fresh.id || entry.meta.id,
      title: fresh.title || entry.meta.title,
      order: fresh.order || entry.meta.order,
      created: fresh.created || entry.meta.created,
      updated: fresh.updated || entry.meta.updated,
    } as PageMeta;
    return { meta, markdown, rev: hashRev(raw) };
  }

  /** Return the one page bound to a Notion id without exposing reservation
   *  tokens or unrelated private metadata. */
  findNotionPage(rawNotionId: string): NotionImportStatus | null {
    const notionId = normalizeNotionId(rawNotionId);
    const entry =
      this.notionEntry(notionId) ?? this.abortReceiptEntry(notionId);
    return entry ? this.notionStatus(entry) : null;
  }

  /** Read the page and calculate import-baseline integrity without exposing
   * reservation ownership. The importer uses this for a complete destination
   * preflight before it issues any mutating reserve request. */
  async inspectNotionPage(
    rawNotionId: string,
    candidateReservationToken?: string,
  ): Promise<NotionImportStatus | null> {
    const notionId = normalizeNotionId(rawNotionId);
    const indexed =
      this.notionEntry(notionId) ?? this.abortReceiptEntry(notionId);
    if (!indexed) return null;
    const { entry, raw } = await this.readRaw(indexed.meta.id);
    const current = parsePage(raw);
    const loadedMeta = {
      ...current.meta,
      id: current.meta.id || entry.meta.id,
      title: current.meta.title || entry.meta.title,
      order: current.meta.order || entry.meta.order,
      created: current.meta.created || entry.meta.created,
      updated: current.meta.updated || entry.meta.updated,
    } as PageMeta;
    const snapshot: Entry = { ...entry, meta: loadedMeta };
    const status = this.notionStatus(snapshot);
    const currentTargetRev = notionImportBaseRev(loadedMeta, current.markdown);
    const trackedTargetIntact = loadedMeta.notionSourceHash
      ? Boolean(
          loadedMeta.notionTargetRev &&
            loadedMeta.notionTargetParentId !== undefined &&
            loadedMeta.notionTargetBeforeId !== undefined &&
            loadedMeta.notionTargetOrder &&
            currentTargetRev === loadedMeta.notionTargetRev &&
            entry.parentId === loadedMeta.notionTargetParentId &&
            this.beforeIdFor(entry) === loadedMeta.notionTargetBeforeId &&
            loadedMeta.order === loadedMeta.notionTargetOrder,
        )
      : undefined;
    const trackedAttachmentIntact = loadedMeta.notionSourceHash
      ? await this.canonicalAttachmentsHealthy(current.markdown, [
          loadedMeta.cover,
        ])
      : undefined;
    const importBaselineIntact = loadedMeta.notionImportHash
      ? Boolean(
          loadedMeta.notionImportBaseRev &&
            currentTargetRev === loadedMeta.notionImportBaseRev &&
            (this.notionBaselinePlacementIntact(entry, loadedMeta) ||
              (entry.parentId === loadedMeta.notionImportParentId &&
                this.beforeIdFor(entry) === loadedMeta.notionImportBeforeId)),
        )
      : undefined;
    const receipt = notionAbortReceipt(loadedMeta);
    const abortBaselineIntact = receipt
      ? Boolean(
          loadedMeta.notionTargetRev &&
            loadedMeta.notionTargetParentId !== undefined &&
            loadedMeta.notionTargetBeforeId !== undefined &&
            loadedMeta.notionTargetOrder &&
            currentTargetRev === loadedMeta.notionTargetRev &&
            entry.parentId === loadedMeta.notionTargetParentId &&
            this.beforeIdFor(entry) === loadedMeta.notionTargetBeforeId &&
            loadedMeta.order === loadedMeta.notionTargetOrder,
        )
      : undefined;
    const normalizedCandidate = candidateReservationToken
      ? normalizeReservationToken(candidateReservationToken)
      : undefined;
    const reservationOwned = loadedMeta.notionImportHash
      ? Boolean(
          normalizedCandidate &&
            loadedMeta.notionImportToken &&
            reservationTokenMatches(
              normalizedCandidate,
              loadedMeta.notionImportToken,
            ),
        )
      : receipt
        ? Boolean(
            normalizedCandidate &&
              reservationTokenHashMatches(
                normalizedCandidate,
                receipt.tokenSha256,
              ),
          )
        : undefined;
    return {
      ...status,
      integrity: {
        trackedTargetIntact,
        trackedAttachmentIntact,
        importBaselineIntact,
        abortBaselineIntact,
        reservationOwned,
      },
    };
  }

  /** Inspect one explicitly selected Brain page as a preserve/adopt candidate.
   * This returns only identity, revision, placement, and coarse binding state.
   * Bodies, titles, order keys, and reservation capabilities never cross this
   * boundary. */
  async inspectNotionCandidate(
    pageId: string,
  ): Promise<NotionCandidateBaseline> {
    const { entry, raw } = await this.readRaw(pageId);
    const current = parsePage(raw);
    const loadedMeta = {
      ...current.meta,
      id: current.meta.id || entry.meta.id,
      title: current.meta.title || entry.meta.title,
      order: current.meta.order || entry.meta.order,
      created: current.meta.created || entry.meta.created,
      updated: current.meta.updated || entry.meta.updated,
    } as PageMeta;
    const receipt = notionAbortReceipt(loadedMeta);
    const hasReservationState = NOTION_IMPORT_META_FIELDS.slice(7).some(
      (field) => loadedMeta[field] !== undefined,
    );
    const hasNonIdImportState = NOTION_IMPORT_META_FIELDS.slice(1).some(
      (field) => loadedMeta[field] !== undefined,
    );
    const notionId = receipt?.notionId ?? normalizeOptionalNotionId(loadedMeta.notionId);
    const hasTrackedBaseline = Boolean(
      notionId &&
        loadedMeta.notionSourceHash &&
        loadedMeta.notionConversionHash &&
        loadedMeta.notionTargetRev &&
        loadedMeta.notionTargetParentId !== undefined &&
        loadedMeta.notionTargetBeforeId !== undefined &&
        loadedMeta.notionTargetOrder,
    );
    const bindingState: NotionCandidateBaseline["bindingState"] = receipt
      ? "abort_pending"
      : hasReservationState
        ? "import_pending"
        : notionId
          ? hasTrackedBaseline
            ? "tracked"
            : "bound_untracked"
          : NOTION_IMPORT_META_FIELDS.some(
                (field) => loadedMeta[field] !== undefined,
              )
            ? "bound_untracked"
            : "unbound";
    let trackedTargetIntact: boolean | undefined;
    let trackedAttachmentIntact: boolean | undefined;
    const legacyBindingUpgradeable = Boolean(
      bindingState === "bound_untracked" &&
        notionId &&
        !hasNonIdImportState &&
        !receipt,
    );
    if (bindingState === "tracked") {
      const currentTargetRev = notionImportBaseRev(loadedMeta, current.markdown);
      trackedTargetIntact = Boolean(
        loadedMeta.notionTargetRev === currentTargetRev &&
          entry.parentId === loadedMeta.notionTargetParentId &&
          this.beforeIdFor(entry) === loadedMeta.notionTargetBeforeId &&
          loadedMeta.order === loadedMeta.notionTargetOrder,
      );
      trackedAttachmentIntact = await this.canonicalAttachmentsHealthy(
        current.markdown,
        [loadedMeta.cover],
      );
    }
    return {
      id: loadedMeta.id,
      rev: hashRev(raw),
      current: {
        parentId: entry.parentId,
        beforeId: this.beforeIdFor(entry),
      },
      deleted: this.isDeleted(entry.meta.id),
      bindingState,
      notionId,
      sourceHash: loadedMeta.notionSourceHash,
      conversionHash: loadedMeta.notionConversionHash,
      trackedTargetIntact,
      trackedAttachmentIntact,
      legacyBindingUpgradeable,
    };
  }

  /** Explicitly bind a reviewed existing Brain page to a Notion source.
   *  Adoption never changes visible content or hierarchy and is guarded by the
   *  raw page rev plus a server-verifiable conversion hash. */
  async adoptNotionImport(
    input: AdoptNotionImportInput,
  ): Promise<AdoptNotionImportResult> {
    return this.mutate(async () => {
      const notionId = normalizeNotionId(input.notionId);
      const sourceHash = normalizeSourceHash(input.sourceHash);
      const conversionHash = normalizeSourceHash(input.conversionHash);
      const entry = this.get(input.pageId);
      if (this.abortReceiptEntry(notionId)) {
        throw new NotionImportConflictError(
          "abort_ack_required",
          `Notion abort must be acknowledged before adoption: ${notionId}`,
        );
      }
      if (this.isDeleted(entry.meta.id)) {
        throw new NotionImportConflictError(
          "page_deleted",
          `cannot adopt a page in trash: ${entry.meta.id}`,
        );
      }
      const alreadyBound = this.notionIndex.get(notionId);
      if (alreadyBound && alreadyBound !== entry.meta.id) {
        throw new NotionImportConflictError(
          "reservation_mismatch",
          `notion page is already bound to another Brain page: ${notionId}`,
        );
      }
      if (
        entry.meta.notionId &&
        normalizeNotionId(entry.meta.notionId) !== notionId
      ) {
        throw new NotionImportConflictError(
          "reservation_mismatch",
          `Brain page is already bound to another Notion page: ${entry.meta.id}`,
        );
      }
      const indexPath = assertInRoot(this.root, path.join(entry.dir, "index.md"));
      const raw = await fs.readFile(indexPath, "utf8");
      const currentRev = hashRev(raw);
      if (
        entry.parentId !== input.expectedParentId ||
        this.beforeIdFor(entry) !== input.expectedBeforeId
      ) {
        throw new NotionImportConflictError(
          "source_changed",
          `page hierarchy changed before adoption: ${entry.meta.id}`,
        );
      }
      const current = parsePage(raw);
      const loadedMeta = {
        ...current.meta,
        id: current.meta.id || entry.meta.id,
        title: current.meta.title || entry.meta.title,
        order: current.meta.order || entry.meta.order,
        created: current.meta.created || entry.meta.created,
        updated: current.meta.updated || entry.meta.updated,
      } as PageMeta;
      if (notionAbortReceipt(loadedMeta)) {
        throw new NotionImportConflictError(
          "abort_ack_required",
          `Brain page has an unacknowledged Notion abort: ${entry.meta.id}`,
        );
      }
      const alreadyExact =
        loadedMeta.notionId !== undefined &&
        normalizeNotionId(loadedMeta.notionId) === notionId &&
        loadedMeta.notionSourceHash === sourceHash &&
        loadedMeta.notionConversionHash === conversionHash &&
        !loadedMeta.notionImportHash &&
        loadedMeta.notionTargetRev ===
          notionImportBaseRev(loadedMeta, current.markdown) &&
        loadedMeta.notionTargetParentId === entry.parentId &&
        loadedMeta.notionTargetBeforeId === this.beforeIdFor(entry) &&
        loadedMeta.notionTargetOrder === loadedMeta.order;
      if (alreadyExact) {
        entry.meta = loadedMeta;
        this.notionIndex.set(notionId, entry.meta.id);
        return {
          status: "adopted",
          page: this.notionStatus(entry),
          rev: currentRev,
        };
      }
      if (currentRev !== input.expectedRev) {
        throw new RevConflictError(currentRev, input.expectedRev);
      }
      const legacyBindingUpgradeable = Boolean(
        loadedMeta.notionId &&
          normalizeNotionId(loadedMeta.notionId) === notionId &&
          NOTION_IMPORT_META_FIELDS.slice(1).every(
            (field) => loadedMeta[field] === undefined,
          ),
      );
      if (
        NOTION_IMPORT_META_FIELDS.some(
          (field) => loadedMeta[field] !== undefined,
        ) &&
        !legacyBindingUpgradeable
      ) {
        throw new NotionImportConflictError(
          "already_imported",
          `Brain page already has Notion import state: ${entry.meta.id}`,
        );
      }
      assertNotionIconCompatible(loadedMeta.icon);
      assertNotionCoverCompatible(loadedMeta.cover);
      const canonicalMarkdown = parsePage(
        serializePage(loadedMeta, current.markdown),
      ).markdown;
      const expectedConversionHash = notionConversionHash({
        sourceHash,
        parentId: entry.parentId,
        beforeId: this.beforeIdFor(entry),
        title: loadedMeta.title,
        icon: loadedMeta.icon,
        cover: loadedMeta.cover,
        markdown: canonicalMarkdown,
        collection: loadedMeta.collection,
        collectionRow: loadedMeta.collectionRow,
      });
      if (conversionHash !== expectedConversionHash) {
        throw new NotionImportConflictError(
          "conversion_mismatch",
          "conversion hash does not match the existing Brain target",
        );
      }
      const nextMeta: PageMeta = {
        ...loadedMeta,
        notionId,
        notionSourceHash: sourceHash,
        notionConversionHash: conversionHash,
        notionTargetRev: notionImportBaseRev(loadedMeta, canonicalMarkdown),
        notionTargetParentId: entry.parentId,
        notionTargetBeforeId: this.beforeIdFor(entry),
        notionTargetOrder: loadedMeta.order,
      };
      const content = serializeLivePage(nextMeta, canonicalMarkdown);
      let durabilityError: unknown;
      try {
        await atomicWrite(indexPath, content);
      } catch (error) {
        if (!(await fileHasExactContent(indexPath, content))) throw error;
        durabilityError = error;
      }
      entry.meta = nextMeta;
      this.notionIndex.set(notionId, entry.meta.id);
      // A body write is where a page's records come back in step with its
      // lines (spec row 150). This one does not go through `writePage`, so it
      // has to say so itself, or a task under this page keeps the anchor and
      // the completion the body had before the adopt read it.
      await this.reconcilePageTasksUnlocked(entry.meta.id, canonicalMarkdown);
      scheduleCommit(this.root);
      const rev = hashRev(content);
      emitStore({ type: "meta", id: entry.meta.id });
      if (durabilityError) throw durabilityError;
      return {
        status: "adopted",
        page: this.notionStatus(entry),
        rev,
      };
    });
  }

  /** Atomically find-or-create a placeholder and reserve its next source
   *  version. This is phase one of the importer: every page id can be mapped
   *  before any body is written, so internal links never need a root fallback. */
  async reserveNotionImport(
    input: ReserveNotionImportInput,
  ): Promise<ReserveNotionImportResult> {
    return this.mutate(async () => {
      const notionId = normalizeNotionId(input.notionId);
      const sourceHash = normalizeSourceHash(input.sourceHash);
      const conversionHash = input.conversionHash
        ? normalizeSourceHash(input.conversionHash)
        : undefined;
      if (input.parentId === undefined || input.beforeId === undefined) {
        throw new NotionImportConflictError(
          "reservation_mismatch",
          "parentId and beforeId must be explicit (null is allowed)",
        );
      }
      assertNotionPlacementId(input.parentId, "parentId");
      assertNotionPlacementId(input.beforeId, "beforeId");
      const reservationToken = normalizeReservationToken(
        input.reservationToken,
      );
      const provisionalIcon = input.icon || undefined;
      const provisionalCover = input.cover || undefined;
      assertNotionIconCompatible(provisionalIcon);
      assertNotionCoverCompatible(provisionalCover);
      const desiredBeforeId = input.beforeId;
      const receiptEntry = this.abortReceiptEntry(notionId);
      if (receiptEntry) {
        return this.reserveAfterAcknowledgedAbort(
          receiptEntry,
          input,
          notionId,
          sourceHash,
          reservationToken,
        );
      }
      let entry = this.notionEntry(notionId);
      let created = false;

      if (!entry) {
        if (input.parentId) {
          this.get(input.parentId);
          if (this.isDeleted(input.parentId)) {
            throw new NotionImportConflictError(
              "page_deleted",
              `notion parent is in trash: ${input.parentId}`,
            );
          }
        }
        const parentDir = input.parentId
          ? this.get(input.parentId).dir
          : this.root;
        const title = input.title.trim() || "Untitled";
        const beforeIsCurrent = this.validateNotionPlacement(
          input.parentId,
          desiredBeforeId,
        );
        const order = this.orderForPlacement(
          input.parentId,
          beforeIsCurrent ? desiredBeforeId : null,
        );
        const slug = slugify(title);
        const dir = await uniqueDir(
          parentDir,
          slug,
          this.appReservesChildDir(input.parentId ?? null, slug),
        );
        const started = now();
        const token = reservationToken;
        if (
          [...this.index.values()].some(
            (candidate) => candidate.meta.notionImportToken === token,
          )
        ) {
          throw new NotionImportConflictError(
            "reservation_mismatch",
            "notion reservation token is already active",
          );
        }
        const meta: PageMeta = {
          id: nanoid(),
          title,
          icon: provisionalIcon,
          cover: provisionalCover,
          order,
          created: started,
          updated: started,
          updatedBy: "claude",
          notionId,
          notionImportHash: sourceHash,
          notionImportToken: token,
          notionImportStarted: started,
          notionImportCreated: true,
          notionImportOwnedCover: provisionalCover,
          notionImportParentId: input.parentId,
          notionImportBeforeId: desiredBeforeId,
          notionImportBaseParentId: input.parentId,
          notionImportBaseBeforeId: beforeIsCurrent ? desiredBeforeId : null,
          notionImportBaseOrder: order,
        };
        meta.notionImportBaseRev = notionImportBaseRev(meta, "");
        const indexPath = path.join(dir, "index.md");
        const serialized = serializeLivePage(meta, "");
        let durabilityError: unknown;
        try {
          await atomicWrite(indexPath, serialized);
        } catch (error) {
          // atomicWrite may have completed its rename before directory fsync
          // failed. Reconcile that exact postcondition so an immediate retry
          // cannot create a duplicate notionId in the same process.
          let committed = false;
          try {
            committed = (await fs.readFile(indexPath, "utf8")) === serialized;
          } catch {
            // The final path was never installed; preserve the original error.
          }
          if (!committed) {
            await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
            throw error;
          }
          // The rename is visible but the directory entry is still not known
          // durable after atomicWrite's retry. Index the exact postcondition so
          // the same journal token can recover idempotently, but never report a
          // successful reservation for a write that may disappear on crash.
          durabilityError = error;
        }
        entry = { dir, parentId: input.parentId, meta };
        this.index.set(meta.id, entry);
        this.notionIndex.set(notionId, meta.id);
        scheduleCommit(this.root);
        if (durabilityError) throw durabilityError;
        emitStore({ type: "create", id: meta.id });
        created = true;
        return {
          status: "reserved",
          page: this.notionStatus(entry),
          reservationToken: token,
          created,
        };
      }

      if (this.isDeleted(entry.meta.id)) {
        throw new NotionImportConflictError(
          "page_deleted",
          `notion page is in trash: ${notionId}`,
        );
      }
      if (input.parentId) {
        this.get(input.parentId);
        if (this.isDeleted(input.parentId)) {
          throw new NotionImportConflictError(
            "page_deleted",
            `notion parent is in trash: ${input.parentId}`,
          );
        }
        if (
          input.parentId === entry.meta.id ||
          this.isDescendant(input.parentId, entry.meta.id)
        ) {
          throw new NotionImportConflictError(
            "reservation_mismatch",
            "cannot import a page into itself or its descendant",
          );
        }
      }
      this.validateNotionPlacement(
        input.parentId,
        desiredBeforeId,
        entry.meta.id,
      );

      if (
        entry.meta.notionSourceHash === sourceHash &&
        !entry.meta.notionImportHash
      ) {
        if (!conversionHash) {
          return {
            status: "conversion_required",
            page: this.notionStatus(entry),
          };
        }
      }

      const pending = entry.meta.notionImportHash;
      if (pending) {
        const ownsReservation =
          reservationToken === entry.meta.notionImportToken &&
          pending === sourceHash;
        if (ownsReservation) {
          await this.renewNotionReservation(entry, sourceHash, reservationToken);
          if (
            entry.meta.notionImportParentId !== input.parentId ||
            entry.meta.notionImportBeforeId !== desiredBeforeId
          ) {
            // Pass two now knows every sibling id. Updating the desired slot is
            // safe while the immutable base parent/order still matches.
            this.validateNotionPlacement(
              input.parentId,
              desiredBeforeId,
              entry.meta.id,
            );
            const nextMeta: PageMeta = {
              ...entry.meta,
              notionImportParentId: input.parentId,
              notionImportBeforeId: desiredBeforeId,
              notionImportStarted: now(),
            };
            const currentMarkdown = parsePage(
              await fs.readFile(path.join(entry.dir, "index.md"), "utf8"),
            ).markdown;
            await atomicWrite(
              path.join(entry.dir, "index.md"),
              serializeLivePage(nextMeta, currentMarkdown),
            );
            entry.meta = nextMeta;
            scheduleCommit(this.root);
          }
          return {
            status: "reserved",
            page: this.notionStatus(entry),
            reservationToken,
            created,
          };
        }
        const leaseRemainingMs = notionLeaseRemainingMs(
          entry.meta.notionImportStarted,
        );
        if (leaseRemainingMs > 0) {
          return {
            status: "busy",
            page: this.notionStatus(entry),
            retryAfterMs: Math.max(
              1_000,
              leaseRemainingMs,
            ),
          };
        }
      }

      const raw = await fs.readFile(path.join(entry.dir, "index.md"), "utf8");
      const { meta: fresh, markdown } = parsePage(raw);
      const loadedMeta = {
        ...fresh,
        id: fresh.id || entry.meta.id,
        title: fresh.title || entry.meta.title,
        order: fresh.order || entry.meta.order,
        created: fresh.created || entry.meta.created,
        updated: fresh.updated || entry.meta.updated,
      } as PageMeta;
      const currentTargetRev = notionImportBaseRev(loadedMeta, markdown);
      if (pending) {
        if (
          !loadedMeta.notionImportBaseRev ||
          currentTargetRev !== loadedMeta.notionImportBaseRev
        ) {
          throw new NotionImportConflictError(
            "source_changed",
            `page changed after stale notion reservation: ${entry.meta.id}`,
          );
        }
        const atBaseHierarchy = this.notionBaselinePlacementIntact(
          entry,
          loadedMeta,
        );
        const atDesiredHierarchy =
          entry.parentId === loadedMeta.notionImportParentId &&
          this.beforeIdFor(entry) === loadedMeta.notionImportBeforeId;
        if (!atBaseHierarchy && !atDesiredHierarchy) {
          throw new NotionImportConflictError(
            "source_changed",
            `page hierarchy changed after stale notion reservation: ${entry.meta.id}`,
          );
        }
      } else {
        if (
          !loadedMeta.notionSourceHash ||
          !loadedMeta.notionTargetRev ||
          loadedMeta.notionTargetParentId === undefined ||
          loadedMeta.notionTargetBeforeId === undefined ||
          !loadedMeta.notionTargetOrder
        ) {
          throw new NotionImportConflictError(
            "untracked_existing",
            `existing notion page has no trusted import baseline: ${entry.meta.id}`,
          );
        }
        if (currentTargetRev !== loadedMeta.notionTargetRev) {
          throw new NotionImportConflictError(
            "source_changed",
            `page changed since the last notion finalize: ${entry.meta.id}`,
          );
        }
        if (
          entry.parentId !== loadedMeta.notionTargetParentId ||
          loadedMeta.order !== loadedMeta.notionTargetOrder ||
          this.beforeIdFor(entry) !== loadedMeta.notionTargetBeforeId
        ) {
          throw new NotionImportConflictError(
            "source_changed",
            `page hierarchy changed since the last notion finalize: ${entry.meta.id}`,
          );
        }
        if (
          loadedMeta.notionSourceHash === sourceHash &&
          conversionHash !== undefined &&
          loadedMeta.notionConversionHash === conversionHash &&
          entry.parentId === input.parentId &&
          this.beforeIdFor(entry) === desiredBeforeId &&
          (await this.canonicalAttachmentsHealthy(markdown, [loadedMeta.cover]))
        ) {
          entry.meta = loadedMeta;
          return { status: "unchanged", page: this.notionStatus(entry) };
        }
      }
      const supersededToken = pending ? loadedMeta.notionImportToken : undefined;
      const token = reservationToken;
      if (
        [...this.index.values()].some(
          (candidate) =>
            candidate.meta.id !== entry!.meta.id &&
            candidate.meta.notionImportToken === token,
        )
      ) {
        throw new NotionImportConflictError(
          "reservation_mismatch",
          "notion reservation token is already active",
        );
      }
      const nextMeta: PageMeta = {
        ...loadedMeta,
        notionId,
        notionImportHash: sourceHash,
        notionImportToken: token,
        notionImportStarted: now(),
        notionImportBaseRev: currentTargetRev,
        notionImportParentId: input.parentId,
        notionImportBeforeId: desiredBeforeId,
        notionImportBaseParentId: entry.parentId,
        notionImportBaseBeforeId: this.beforeIdFor(entry),
        notionImportBaseOrder: loadedMeta.order,
        updated: now(),
      };
      if (supersededToken) {
        // A stale source's files cannot be reused for a new reservation. Delete
        // them before persisting the takeover, and fail closed on any I/O error.
        await this.removeNotionStaging(supersededToken);
      }
      const indexPath = path.join(entry.dir, "index.md");
      const content = serializeLivePage(nextMeta, markdown);
      let durabilityError: unknown;
      try {
        await atomicWrite(indexPath, content);
      } catch (error) {
        // atomicWrite can install the exact reservation before a repeated
        // directory fsync failure is reported. Treat that visible lease as
        // authoritative in this process so a competing token cannot bypass it.
        if (!(await fileHasExactContent(indexPath, content))) throw error;
        durabilityError = error;
      }
      entry.meta = nextMeta;
      scheduleCommit(this.root);
      if (durabilityError) throw durabilityError;
      emitStore({ type: "meta", id: entry.meta.id });
      return {
        status: "reserved",
        page: this.notionStatus(entry),
        reservationToken: token,
        created,
      };
    });
  }

  /** Clear a durable abort receipt and install the next reservation in the
   * same canonical write. Missing or wrong acknowledgement performs no write. */
  private async reserveAfterAcknowledgedAbort(
    entry: Entry,
    input: ReserveNotionImportInput,
    notionId: string,
    sourceHash: string,
    reservationToken: string,
  ): Promise<ReserveNotionImportResult> {
    if (!input.acknowledgedAbort) {
      throw new NotionImportConflictError(
        "abort_ack_required",
        `notion abort must be journaled before reserving again: ${notionId}`,
      );
    }
    const acknowledgedSourceHash = normalizeSourceHash(
      input.acknowledgedAbort.sourceHash,
    );
    const acknowledgedToken = normalizeReservationToken(
      input.acknowledgedAbort.reservationToken,
    );
    if (this.isDeleted(entry.meta.id)) {
      throw new NotionImportConflictError(
        "page_deleted",
        `notion abort receipt page is in trash: ${notionId}`,
      );
    }
    if (input.parentId) {
      this.get(input.parentId);
      if (this.isDeleted(input.parentId)) {
        throw new NotionImportConflictError(
          "page_deleted",
          `notion parent is in trash: ${input.parentId}`,
        );
      }
      if (
        input.parentId === entry.meta.id ||
        this.isDescendant(input.parentId, entry.meta.id)
      ) {
        throw new NotionImportConflictError(
          "reservation_mismatch",
          "cannot import a page into itself or its descendant",
        );
      }
    }
    this.validateNotionPlacement(input.parentId, input.beforeId, entry.meta.id);
    if (
      [...this.index.values()].some(
        (candidate) =>
          candidate.meta.id !== entry.meta.id &&
          candidate.meta.notionImportToken === reservationToken,
      )
    ) {
      throw new NotionImportConflictError(
        "reservation_mismatch",
        "notion reservation token is already active",
      );
    }

    const indexPath = assertInRoot(this.root, path.join(entry.dir, "index.md"));
    const raw = await fs.readFile(indexPath, "utf8");
    const current = parsePage(raw);
    const loadedMeta = {
      ...current.meta,
      id: current.meta.id || entry.meta.id,
      title: current.meta.title || entry.meta.title,
      order: current.meta.order || entry.meta.order,
      created: current.meta.created || entry.meta.created,
      updated: current.meta.updated || entry.meta.updated,
    } as PageMeta;
    const receipt = notionAbortReceipt(loadedMeta);
    if (
      !receipt ||
      receipt.notionId !== notionId ||
      receipt.sourceHash !== acknowledgedSourceHash ||
      !reservationTokenHashMatches(
        acknowledgedToken,
        receipt.tokenSha256,
      )
    ) {
      throw new NotionImportConflictError(
        "reservation_mismatch",
        `notion abort acknowledgement does not match: ${notionId}`,
      );
    }
    const detached = receipt.status === "detached";
    const baseRev = notionImportBaseRev(loadedMeta, current.markdown);
    if (
      !loadedMeta.notionTargetRev ||
      baseRev !== loadedMeta.notionTargetRev ||
      loadedMeta.notionTargetParentId === undefined ||
      loadedMeta.notionTargetBeforeId === undefined ||
      !loadedMeta.notionTargetOrder ||
      entry.parentId !== loadedMeta.notionTargetParentId ||
      this.beforeIdFor(entry) !== loadedMeta.notionTargetBeforeId ||
      loadedMeta.order !== loadedMeta.notionTargetOrder
    ) {
      throw new NotionImportConflictError(
        "source_changed",
        `page changed after completed notion abort: ${entry.meta.id}`,
      );
    }

    const clearedMeta = clearNotionAbortReceipt(loadedMeta);
    const started = now();
    const nextMeta: PageMeta = {
      ...clearedMeta,
      title: clearedMeta.title,
      icon: clearedMeta.icon,
      cover: clearedMeta.cover,
      notionId,
      notionImportHash: sourceHash,
      notionImportToken: reservationToken,
      notionImportStarted: started,
      notionImportBaseRev: baseRev,
      notionImportCreated: detached || undefined,
      notionImportOwnedCover: undefined,
      notionImportParentId: input.parentId,
      notionImportBeforeId: input.beforeId,
      notionImportBaseParentId: entry.parentId,
      notionImportBaseBeforeId: this.beforeIdFor(entry),
      notionImportBaseOrder: loadedMeta.order,
      updated: started,
    };
    const content = serializeLivePage(nextMeta, current.markdown);
    let durabilityError: unknown;
    try {
      await atomicWrite(indexPath, content);
    } catch (error) {
      if (!(await fileHasExactContent(indexPath, content))) throw error;
      durabilityError = error;
    }
    entry.meta = nextMeta;
    this.abortReceiptIndex.delete(notionId);
    this.notionIndex.set(notionId, entry.meta.id);
    scheduleCommit(this.root);
    emitStore({ type: "meta", id: entry.meta.id });
    if (durabilityError) throw durabilityError;
    return {
      status: "reserved",
      page: this.notionStatus(entry),
      reservationToken,
      created: detached,
    };
  }

  /** Finalize only the reservation owner and refuse to overwrite any body edit
   *  made after reserve. Repeating a completed finalize is idempotent. */
  async finalizeNotionImport(
    input: FinalizeNotionImportInput,
  ): Promise<FinalizeNotionImportResult> {
    return this.mutate(() => this.withGitSnapshotBarrier(async () => {
      const notionId = normalizeNotionId(input.notionId);
      const sourceHash = normalizeSourceHash(input.sourceHash);
      const conversionHash = normalizeSourceHash(input.conversionHash);
      const reservationToken = normalizeReservationToken(
        input.reservationToken,
      );
      if (containsNotionUnsupportedMarker(input.markdown)) {
        throw new NotionImportConflictError(
          "conversion_issues",
          "notion conversion contains unsupported or unresolved blocks",
        );
      }
      const entry = this.notionEntry(notionId);
      if (!entry) throw new NotFoundError(notionId);
      if (this.isDeleted(entry.meta.id)) {
        throw new NotionImportConflictError(
          "page_deleted",
          `notion page is in trash: ${notionId}`,
        );
      }
      let indexPath = assertInRoot(this.root, path.join(entry.dir, "index.md"));
      const raw = await fs.readFile(indexPath, "utf8");
      const current = parsePage(raw);
      const loadedMeta = {
        ...current.meta,
        id: current.meta.id || entry.meta.id,
        title: current.meta.title || entry.meta.title,
        order: current.meta.order || entry.meta.order,
        created: current.meta.created || entry.meta.created,
        updated: current.meta.updated || entry.meta.updated,
      } as PageMeta;

      if (
        loadedMeta.notionSourceHash === sourceHash &&
        loadedMeta.notionConversionHash === conversionHash &&
        !loadedMeta.notionImportHash
      ) {
        const currentTargetRev = notionImportBaseRev(
          loadedMeta,
          current.markdown,
        );
        if (
          !loadedMeta.notionTargetRev ||
          currentTargetRev !== loadedMeta.notionTargetRev ||
          loadedMeta.notionTargetParentId === undefined ||
          loadedMeta.notionTargetBeforeId === undefined ||
          !loadedMeta.notionTargetOrder ||
          entry.parentId !== loadedMeta.notionTargetParentId ||
          loadedMeta.order !== loadedMeta.notionTargetOrder ||
          this.beforeIdFor(entry) !== loadedMeta.notionTargetBeforeId
        ) {
          throw new NotionImportConflictError(
            "source_changed",
            `page changed since the last notion finalize: ${entry.meta.id}`,
          );
        }
        if (
          !(await this.canonicalAttachmentsHealthy(current.markdown, [
            loadedMeta.cover,
          ]))
        ) {
          throw new NotionImportConflictError(
            "missing_attachment",
            "finalized attachment is missing or corrupt; reserve a repair",
          );
        }
        entry.meta = loadedMeta;
        await this.saveChildLinkEditUnlocked(
          await this.parentChildLinkEditUnlocked(entry.parentId, entry.meta), "claude", undefined, true,
        );
        this.assertNotionCleanupTokenUnowned(
          reservationToken,
          entry.meta.id,
        );
        const stagingRemoved = await this.tryRemoveNotionStaging(
          reservationToken,
        );
        return {
          status: "unchanged",
          page: this.notionStatus(entry),
          rev: hashRev(raw),
          cleanup: { stagingRemoved },
        };
      }

      if (
        loadedMeta.notionImportHash !== sourceHash ||
        loadedMeta.notionImportToken !== reservationToken
      ) {
        throw new NotionImportConflictError(
          "reservation_mismatch",
          `notion reservation does not match: ${notionId}`,
        );
      }
      if (
        notionImportBaseRev(loadedMeta, current.markdown) !==
        loadedMeta.notionImportBaseRev
      ) {
        throw new NotionImportConflictError(
          "source_changed",
          `page changed after notion reservation: ${entry.meta.id}`,
        );
      }

      const desiredParentId = loadedMeta.notionImportParentId;
      const desiredBeforeId = loadedMeta.notionImportBeforeId;
      if (desiredParentId === undefined || desiredBeforeId === undefined) {
        throw new NotionImportConflictError(
          "reservation_mismatch",
          "notion reservation has no hierarchy target",
        );
      }
      if (desiredParentId) {
        let desiredParent: Entry;
        try {
          desiredParent = this.get(desiredParentId);
        } catch (error) {
          if (error instanceof Error && error.name === "NotFoundError") {
            throw new NotionImportConflictError(
              "parent_not_found",
              `notion target parent no longer exists: ${desiredParentId}`,
            );
          }
          throw error;
        }
        if (this.isDeleted(desiredParent.meta.id)) {
          throw new NotionImportConflictError(
            "page_deleted",
            `notion target parent is in trash: ${desiredParentId}`,
          );
        }
        if (
          desiredParentId === entry.meta.id ||
          this.isDescendant(desiredParentId, entry.meta.id)
        ) {
          throw new NotionImportConflictError(
            "reservation_mismatch",
            "cannot import a page into itself or its descendant",
          );
        }
      }
      let ancestorId: string | null = desiredParentId;
      while (ancestorId) {
        const ancestor = this.get(ancestorId);
        if (ancestor.meta.notionImportCreated && ancestor.meta.notionImportHash) {
          throw new NotionImportConflictError(
            "parent_import_pending",
            `finalize notion parent before child: ${ancestorId}`,
          );
        }
        ancestorId = ancestor.parentId;
      }
      if (desiredBeforeId) {
        let nextSibling: Entry;
        try {
          nextSibling = this.get(desiredBeforeId);
        } catch (error) {
          if (error instanceof Error && error.name === "NotFoundError") {
            throw new NotionImportConflictError(
              "reservation_mismatch",
              `next notion sibling no longer exists: ${desiredBeforeId}`,
            );
          }
          throw error;
        }
        if (this.isDeleted(nextSibling.meta.id)) {
          throw new NotionImportConflictError(
            "page_deleted",
            `next notion sibling is in trash: ${desiredBeforeId}`,
          );
        }
        if (nextSibling.meta.notionImportHash) {
          throw new NotionImportConflictError(
            "sibling_import_pending",
            `finalize the next notion sibling first: ${desiredBeforeId}`,
          );
        }
        if (nextSibling.parentId !== desiredParentId) {
          throw new NotionImportConflictError(
            "reservation_mismatch",
            `next notion sibling is not under the target parent: ${desiredBeforeId}`,
          );
        }
      }
      const currentBeforeId = this.beforeIdFor(entry);
      const atBaseline = this.notionBaselinePlacementIntact(entry, loadedMeta);
      const atDesired =
        entry.parentId === desiredParentId && currentBeforeId === desiredBeforeId;
      if (!atBaseline && !atDesired) {
        throw new NotionImportConflictError(
          "source_changed",
          `page hierarchy changed after notion reservation: ${entry.meta.id}`,
        );
      }

      // Validate the exact target and every referenced attachment before a
      // visible hierarchy mutation. Content-addressed attachment promotion may
      // leave an unreachable duplicate on a later I/O failure, but a rejected
      // payload never moves or overwrites the page.
      const targetMeta: PageMeta = { ...loadedMeta };
      if (input.title !== undefined)
        targetMeta.title = input.title.trim() || "Untitled";
      if (input.icon !== undefined) targetMeta.icon = input.icon || undefined;
      if (input.cover !== undefined) targetMeta.cover = input.cover || undefined;
      try {
        if (input.collection !== undefined) {
          targetMeta.collection = input.collection
            ? collectionDefinitionSchema.parse(input.collection)
            : undefined;
        }
        if (input.collectionRow !== undefined) {
          targetMeta.collectionRow = input.collectionRow
            ? collectionRowSchema.parse(input.collectionRow)
            : undefined;
        }
      } catch {
        throw new NotionImportConflictError(
          "conversion_issues",
          "notion collection metadata is invalid",
        );
      }
      if (targetMeta.collection && targetMeta.collectionRow) {
        throw new NotionImportConflictError(
          "conversion_issues",
          "a notion page cannot be both a collection and a collection row",
        );
      }
      if (targetMeta.collection?.databaseId !== undefined) {
        if (normalizeNotionId(targetMeta.collection.databaseId) !== notionId) {
          throw new NotionImportConflictError(
            "conversion_issues",
            "collection database id does not match the notion page",
          );
        }
      }
      if (targetMeta.collectionRow) {
        if (!desiredParentId) {
          throw new NotionImportConflictError(
            "conversion_issues",
            "a collection row requires a collection parent",
          );
        }
        const parentCollection = this.get(desiredParentId).meta.collection;
        if (!parentCollection) {
          throw new NotionImportConflictError(
            "conversion_issues",
            "collection row parent has no collection metadata",
          );
        }
        try {
          assertCollectionRowMatchesDefinition(
            parentCollection,
            targetMeta.collectionRow,
          );
        } catch {
          throw new NotionImportConflictError(
            "conversion_issues",
            "collection row does not match its parent schema",
          );
        }
      } else if (desiredParentId && this.get(desiredParentId).meta.collection) {
        throw new NotionImportConflictError(
          "conversion_issues",
          "a direct collection child must preserve row metadata",
        );
      }
      assertNotionIconCompatible(targetMeta.icon);
      assertNotionCoverCompatible(targetMeta.cover);
      const finalizedMarkdown = parsePage(
        serializePage(targetMeta, input.markdown),
      ).markdown;
      const expectedConversionHash = notionConversionHash({
        sourceHash,
        parentId: desiredParentId,
        beforeId: desiredBeforeId,
        title: targetMeta.title,
        icon: targetMeta.icon,
        cover: targetMeta.cover,
        markdown: finalizedMarkdown,
        collection: targetMeta.collection,
        collectionRow: targetMeta.collectionRow,
      });
      if (conversionHash !== expectedConversionHash) {
        throw new NotionImportConflictError(
          "conversion_mismatch",
          "conversion hash does not match the finalized Brain target",
        );
      }
      await this.promoteNotionAttachments(
        reservationToken,
        finalizedMarkdown,
        [targetMeta.cover],
      );

      entry.meta = loadedMeta;
      if (!atDesired) {
        if (entry.parentId !== desiredParentId) {
          await this.movePageWithBodyRefsUnlocked(entry.meta.id, desiredParentId, desiredBeforeId, "notion-import", "claude", true);
        } else {
          await this.movePageUnlocked(entry.meta.id, desiredParentId, desiredBeforeId, "notion-import");
        }
        indexPath = assertInRoot(this.root, path.join(entry.dir, "index.md"));
      }

      const nextMeta: PageMeta = {
        ...entry.meta,
        title: targetMeta.title,
        icon: targetMeta.icon,
        cover: targetMeta.cover,
        collection: targetMeta.collection,
        collectionRow: targetMeta.collectionRow,
      };
      nextMeta.notionSourceHash = sourceHash;
      nextMeta.notionConversionHash = conversionHash;
      nextMeta.notionImportHash = undefined;
      nextMeta.notionImportToken = undefined;
      nextMeta.notionImportStarted = undefined;
      nextMeta.notionImportBaseRev = undefined;
      nextMeta.notionImportCreated = undefined;
      nextMeta.notionImportOwnedCover = undefined;
      nextMeta.notionImportParentId = undefined;
      nextMeta.notionImportBeforeId = undefined;
      nextMeta.notionImportBaseParentId = undefined;
      nextMeta.notionImportBaseBeforeId = undefined;
      nextMeta.notionImportBaseOrder = undefined;
      nextMeta.notionTargetParentId = entry.parentId;
      nextMeta.notionTargetBeforeId = this.beforeIdFor(entry);
      nextMeta.notionTargetOrder = entry.meta.order;
      nextMeta.updated = now();
      nextMeta.updatedBy = "claude";
      nextMeta.notionTargetRev = notionImportBaseRev(
        nextMeta,
        finalizedMarkdown,
      );
      await this.extendScopedBaselinesUnlocked(entry.meta.id, () => [
        ...referencedAttachmentNames(finalizedMarkdown),
      ]);
      const content = serializeLivePage(nextMeta, finalizedMarkdown);
      let durabilityError: unknown;
      try {
        await atomicWrite(indexPath, content);
      } catch (error) {
        if (!(await fileHasExactContent(indexPath, content))) throw error;
        durabilityError = error;
      }
      entry.meta = nextMeta;
      // The re-import replaced this page's body wholesale. Without this a task
      // promoted from one of its lines keeps the old anchor, the old title
      // cache and the old answer for `done` until the page is written again
      // (spec row 150).
      await this.reconcilePageTasksUnlocked(entry.meta.id, finalizedMarkdown);
      await this.saveChildLinkEditUnlocked(
        await this.parentChildLinkEditUnlocked(entry.parentId, entry.meta), "claude", undefined, true,
      );
      const stagingRemoved = await this.tryRemoveNotionStaging(
        reservationToken,
      );
      scheduleCommit(this.root);
      const rev = hashRev(content);
      emitStore({ type: "write", id: entry.meta.id, rev });
      if (durabilityError) throw durabilityError;
      return {
        status: "finalized",
        page: this.notionStatus(entry),
        rev,
        cleanup: { stagingRemoved },
      };
    }));
  }

  /** Release a token-owned reservation without losing raced filesystem edits.
   * Created placeholders are detached, never hard-deleted. Before importer
   * metadata changes, the exact prior index is retained as a hidden recovery
   * file and the new canonical index is installed without overwrite. */
  async abortNotionImport(
    input: AbortNotionImportInput,
  ): Promise<AbortNotionImportResult> {
    return this.mutate(async () => {
      const notionId = normalizeNotionId(input.notionId);
      const sourceHash = normalizeSourceHash(input.sourceHash);
      const reservationToken = normalizeReservationToken(
        input.reservationToken,
      );
      const receiptEntry = this.abortReceiptEntry(notionId);
      if (receiptEntry) {
        return this.replayNotionAbortReceipt(
          receiptEntry,
          notionId,
          sourceHash,
          reservationToken,
        );
      }
      const entry = this.notionEntry(notionId);
      if (!entry) throw new NotFoundError(notionId);
      let indexPath = assertInRoot(this.root, path.join(entry.dir, "index.md"));
      const raw = await fs.readFile(indexPath, "utf8");
      const current = parsePage(raw);
      const loadedMeta = {
        ...current.meta,
        id: current.meta.id || entry.meta.id,
        title: current.meta.title || entry.meta.title,
        order: current.meta.order || entry.meta.order,
        created: current.meta.created || entry.meta.created,
        updated: current.meta.updated || entry.meta.updated,
      } as PageMeta;
      if (
        loadedMeta.notionImportHash !== sourceHash ||
        loadedMeta.notionImportToken !== reservationToken
      ) {
        throw new NotionImportConflictError(
          "reservation_mismatch",
          `notion reservation does not match: ${notionId}`,
        );
      }

      const detached = Boolean(loadedMeta.notionImportCreated);
      if (
        detached &&
        [...this.index.values()].some(
          (candidate) =>
            candidate.meta.id !== entry.meta.id &&
            candidate.dir.startsWith(entry.dir + path.sep) &&
            Boolean(candidate.meta.notionId),
        )
      ) {
        throw new NotionImportConflictError(
          "has_import_children",
          `abort notion children before their placeholder parent: ${entry.meta.id}`,
        );
      }
      const atBaseHierarchy = this.notionBaselinePlacementIntact(
        entry,
        loadedMeta,
      );
      const atDesiredHierarchy =
        entry.parentId === loadedMeta.notionImportParentId &&
        this.beforeIdFor(entry) === loadedMeta.notionImportBeforeId;
      if (!detached && !atBaseHierarchy && !atDesiredHierarchy) {
        throw new NotionImportConflictError(
          "source_changed",
          `page hierarchy changed after notion reservation: ${entry.meta.id}`,
        );
      }
      const releaseGitBarrier = await beginGitSnapshotBarrier(this.root);
      let releaseSafe = false;
      try {
        let stagingRemoved = true;
        await this.removeNotionStaging(reservationToken).catch(() => {
          stagingRemoved = false;
        });
        entry.meta = loadedMeta;
        if (
          !detached &&
          loadedMeta.notionTargetParentId !== undefined &&
          loadedMeta.notionTargetBeforeId !== undefined &&
          (entry.parentId !== loadedMeta.notionTargetParentId ||
            this.beforeIdFor(entry) !== loadedMeta.notionTargetBeforeId)
        ) {
          if (entry.parentId !== loadedMeta.notionTargetParentId) {
            await this.movePageWithBodyRefsUnlocked(entry.meta.id, loadedMeta.notionTargetParentId, loadedMeta.notionTargetBeforeId, "notion-import-abort", "claude", true);
          } else {
            await this.movePageUnlocked(entry.meta.id, loadedMeta.notionTargetParentId, loadedMeta.notionTargetBeforeId, "notion-import-abort");
          }
          indexPath = assertInRoot(this.root, path.join(entry.dir, "index.md"));
        }
        const preserved = await preservingIndexUpdate(
          this.root,
          indexPath,
          {
            pageId: entry.meta.id,
            notionId,
            sourceHash,
            reservationToken,
          },
          (latestRaw) => {
            const latest = parsePage(latestRaw);
            const latestMeta = {
              ...latest.meta,
              id: latest.meta.id || entry.meta.id,
              title: latest.meta.title || entry.meta.title,
              order: latest.meta.order || entry.meta.order,
              created: latest.meta.created || entry.meta.created,
              updated: latest.meta.updated || entry.meta.updated,
            } as PageMeta;
            if (
              latestMeta.notionImportHash !== sourceHash ||
              latestMeta.notionImportToken !== reservationToken ||
              Boolean(latestMeta.notionImportCreated) !== detached
            ) {
              throw new NotionImportConflictError(
                "reservation_mismatch",
                `notion reservation changed during abort: ${notionId}`,
              );
            }
            const nextMeta: PageMeta = {
              ...latestMeta,
              cover:
                detached &&
                latestMeta.notionImportOwnedCover !== undefined &&
                latestMeta.cover === latestMeta.notionImportOwnedCover
                  ? undefined
                  : latestMeta.cover,
              notionId: detached ? undefined : latestMeta.notionId,
              notionSourceHash: detached
                ? undefined
                : latestMeta.notionSourceHash,
              notionConversionHash: detached
                ? undefined
                : latestMeta.notionConversionHash,
              notionTargetRev: latestMeta.notionTargetRev,
              notionTargetParentId: latestMeta.notionTargetParentId,
              notionTargetBeforeId: latestMeta.notionTargetBeforeId,
              notionTargetOrder: latestMeta.notionTargetOrder,
              notionImportHash: undefined,
              notionImportToken: undefined,
              notionImportStarted: undefined,
              notionImportBaseRev: undefined,
              notionImportCreated: undefined,
              notionImportOwnedCover: undefined,
              notionImportParentId: undefined,
              notionImportBeforeId: undefined,
              notionImportBaseParentId: undefined,
              notionImportBaseBeforeId: undefined,
              notionImportBaseOrder: undefined,
              notionAbortId: notionId,
              notionAbortSourceHash: sourceHash,
              notionAbortTokenSha256: reservationTokenSha256(
                reservationToken,
              ),
              notionAbortStatus: detached ? "detached" : "aborted",
              notionAbortStagingRemoved: stagingRemoved,
              notionAbortCompletedAt: now(),
              updated: now(),
            };
            if (detached) {
              const exactBaseHierarchy =
                entry.parentId === latestMeta.notionImportBaseParentId &&
                this.beforeIdFor(entry) ===
                  latestMeta.notionImportBaseBeforeId &&
                latestMeta.order === latestMeta.notionImportBaseOrder;
              const exactBaseBody =
                Boolean(latestMeta.notionImportBaseRev) &&
                notionImportBaseRev(latestMeta, latest.markdown) ===
                  latestMeta.notionImportBaseRev;
              if (exactBaseHierarchy && exactBaseBody) {
                nextMeta.notionTargetParentId = entry.parentId;
                nextMeta.notionTargetBeforeId = this.beforeIdFor(entry);
                nextMeta.notionTargetOrder = latestMeta.order;
                nextMeta.notionTargetRev = notionImportBaseRev(
                  nextMeta,
                  latest.markdown,
                );
              } else {
                // Preserve the original reservation baseline as negative proof:
                // abort keeps the user's edit, but a later journal ack cannot
                // silently bless and overwrite it.
                nextMeta.notionTargetParentId =
                  latestMeta.notionImportBaseParentId;
                nextMeta.notionTargetBeforeId =
                  latestMeta.notionImportBaseBeforeId;
                nextMeta.notionTargetOrder = latestMeta.notionImportBaseOrder;
                nextMeta.notionTargetRev = latestMeta.notionImportBaseRev;
              }
            }
            return {
              content: serializeLivePage(nextMeta, latest.markdown),
              value: nextMeta,
            };
          },
        ).catch(async (error: unknown) => {
          try {
            await this.refreshEntryFromCanonical(entry);
          } catch (refreshError) {
            throw new AggregateError(
              [error, refreshError],
              "notion abort failed and canonical in-memory reconciliation failed",
            );
          }
          throw error;
        });
        if (preserved.state !== "next" || !preserved.value) {
          await this.refreshEntryFromCanonical(entry);
          throw new NotionImportConflictError(
            "source_changed",
            `page changed while completing notion abort: ${notionId}`,
          );
        }
        const nextMeta = preserved.value;
        entry.meta = nextMeta;
        if (detached) this.notionIndex.delete(notionId);
        this.abortReceiptIndex.set(notionId, entry.meta.id);
        emitStore({ type: "meta", id: entry.meta.id });
        if (preserved.durabilityError) throw preserved.durabilityError;
        await this.saveChildLinkEditUnlocked(
          await this.parentChildLinkEditUnlocked(entry.parentId, entry.meta), "claude", undefined, true,
        );
        releaseSafe = true;
        return detached
          ? {
              status: "detached",
              pageId: entry.meta.id,
              cleanup: {
                stagingRemoved,
                notionBindingRemoved: true,
                placeholderPreserved: true,
              },
            }
          : {
              status: "aborted",
              pageId: entry.meta.id,
              cleanup: {
                stagingRemoved,
                notionBindingRemoved: false,
                placeholderPreserved: true,
              },
            };
      } catch (error) {
        try {
          releaseSafe = await this.abortTransactionIsReleaseSafe(entry);
        } catch {
          releaseSafe = false;
        }
        if (!releaseSafe) {
          this.mutationPoison = new Error(
            "Store mutations are blocked by an unresolved Notion abort intent",
          );
        }
        throw error;
      } finally {
        if (releaseSafe) {
          // Arm a snapshot on both success and reconciled failure. The barrier
          // defers it until canonical index + recovery/intent state is stable.
          scheduleCommit(this.root);
          releaseGitBarrier();
        }
      }
    });
  }

  /** Replay a completed abort after its response was lost. The raw token is
   * compared only through the receipt hash and is never returned or logged. */
  private async replayNotionAbortReceipt(
    entry: Entry,
    notionId: string,
    sourceHash: string,
    reservationToken: string,
  ): Promise<AbortNotionImportResult> {
    const indexPath = assertInRoot(this.root, path.join(entry.dir, "index.md"));
    const canonical = await readRegularTextNoFollow(indexPath);
    if (!canonical) throw new NotFoundError(notionId);
    const parsed = parsePage(canonical.text);
    const loadedMeta = {
      ...parsed.meta,
      id: parsed.meta.id || entry.meta.id,
      title: parsed.meta.title || entry.meta.title,
      order: parsed.meta.order || entry.meta.order,
      created: parsed.meta.created || entry.meta.created,
      updated: parsed.meta.updated || entry.meta.updated,
    } as PageMeta;
    const receipt = notionAbortReceipt(loadedMeta);
    if (
      !receipt ||
      receipt.notionId !== notionId ||
      receipt.sourceHash !== sourceHash ||
      !reservationTokenHashMatches(reservationToken, receipt.tokenSha256)
    ) {
      throw new NotionImportConflictError(
        "reservation_mismatch",
        `notion reservation does not match: ${notionId}`,
      );
    }

    if (!receipt.stagingRemoved) {
      const stagingRemoved = await this.tryRemoveNotionStaging(
        reservationToken,
      );
      if (stagingRemoved) {
        const releaseGitBarrier = await beginGitSnapshotBarrier(this.root);
        let releaseSafe = false;
        try {
          const preserved = await preservingIndexUpdate(
            this.root,
            indexPath,
            {
              pageId: entry.meta.id,
              notionId,
              sourceHash,
              reservationToken,
            },
            (latestRaw) => {
              const latest = parsePage(latestRaw);
              const nextMeta = {
                ...latest.meta,
                id: latest.meta.id || entry.meta.id,
                title: latest.meta.title || entry.meta.title,
                order: latest.meta.order || entry.meta.order,
                created: latest.meta.created || entry.meta.created,
                updated: latest.meta.updated || entry.meta.updated,
                notionAbortStagingRemoved: true,
              } as PageMeta;
              const latestReceipt = notionAbortReceipt(nextMeta);
              if (
                !latestReceipt ||
                latestReceipt.notionId !== notionId ||
                latestReceipt.sourceHash !== sourceHash ||
                !reservationTokenHashMatches(
                  reservationToken,
                  latestReceipt.tokenSha256,
                )
              ) {
                throw new NotionImportConflictError(
                  "reservation_mismatch",
                  `notion abort receipt changed: ${notionId}`,
                );
              }
              return {
                content: serializeLivePage(nextMeta, latest.markdown),
                value: nextMeta,
              };
            },
          );
          if (preserved.state !== "next" || !preserved.value) {
            await this.refreshEntryFromCanonical(entry);
            throw new NotionImportConflictError(
              "source_changed",
              `page changed while acknowledging notion abort: ${notionId}`,
            );
          }
          entry.meta = preserved.value;
          releaseSafe = true;
          if (preserved.durabilityError) throw preserved.durabilityError;
        } catch (error) {
          try {
            releaseSafe = await this.abortTransactionIsReleaseSafe(entry);
          } catch {
            releaseSafe = false;
          }
          if (!releaseSafe) {
            this.mutationPoison = new Error(
              "Store mutations are blocked by an unresolved Notion abort intent",
            );
          }
          throw error;
        } finally {
          if (releaseSafe) {
            scheduleCommit(this.root);
            releaseGitBarrier();
          }
        }
      }
    }
    await this.refreshEntryFromCanonical(entry);
    const finalReceipt = notionAbortReceipt(entry.meta);
    if (!finalReceipt) {
      throw new Error("notion abort receipt disappeared during replay");
    }
    await this.saveChildLinkEditUnlocked(
      await this.parentChildLinkEditUnlocked(entry.parentId, entry.meta), "claude", undefined, true,
    );
    return finalReceipt.status === "detached"
      ? {
          status: "detached",
          pageId: entry.meta.id,
          cleanup: {
            stagingRemoved: finalReceipt.stagingRemoved,
            notionBindingRemoved: true,
            placeholderPreserved: true,
          },
        }
      : {
          status: "aborted",
          pageId: entry.meta.id,
          cleanup: {
            stagingRemoved: finalReceipt.stagingRemoved,
            notionBindingRemoved: false,
            placeholderPreserved: true,
          },
        };
  }

  async writePage(
    id: string,
    markdown: string,
    expectedRev?: string,
    by?: "me" | "claude",
    src?: string,
    expectedMarkdown?: string,
  ): Promise<Page> {
    return this.mutate(() =>
      this.writePageUnlocked(id, markdown, expectedRev, by, src, expectedMarkdown),
    );
  }

  /** The save a closing tab sends (see `lib/body-patch.ts`): one span per body
   *  the tab knows the page may hold, keyed by that body's hash. The span whose
   *  body is the page's body now is applied, and that body becomes the
   *  expected one, so the write is exactly an ordinary save made against it.
   *  A page holding any other body is a 409: no tick merge, because a merge
   *  needs the full baseline this request is too small to carry, and the
   *  tab's local draft stays behind for the next load to save in full. */
  async writePageBodyPatch(
    id: string,
    patches: readonly BodyPatch[],
    expectedRev?: string,
    by?: "me" | "claude",
    src?: string,
  ): Promise<Page> {
    return this.mutate(async () => {
      const e = this.get(id);
      const indexPath = assertInRoot(this.root, path.join(e.dir, "index.md"));
      const currentRaw = await fs.readFile(indexPath, "utf8");
      const currentRev = hashRev(currentRaw);
      const parsed = parsePage(currentRaw);
      const current = bodyHash(parsed.markdown);
      const patch = patches.find((candidate) => candidate.base === current);
      const body = patch ? applyBodyPatch(parsed.markdown, patch) : null;
      // The barrier refuses a matching body under a stale rev in an ordinary
      // save too; a hash match is no stronger than a body match.
      if (
        body === null ||
        (parsed.meta.structureWriteBarrier === true && expectedRev !== currentRev)
      ) {
        throw new RevConflictError(currentRev, expectedRev ?? "");
      }
      return this.writePageUnlocked(id, body, currentRev, by, src, parsed.markdown);
    });
  }

  private async writePageUnlocked(
    id: string,
    markdown: string,
    expectedRev?: string,
    by?: PageMeta["updatedBy"],
    src?: string,
    expectedMarkdown?: string,
    structural?: { visitorName?: string; preserveNotionBaseline?: boolean },
  ): Promise<Page> {
    {
      const e = this.get(id);
      const indexPath = assertInRoot(this.root, path.join(e.dir, "index.md"));
      const currentRaw = await fs.readFile(indexPath, "utf8");
      const currentRev = hashRev(currentRaw);
      const parsed = parsePage(currentRaw);
      const bodyStillMatches =
        parsed.meta.structureWriteBarrier !== true &&
        expectedMarkdown !== undefined &&
        parsed.markdown === canonicalPageMarkdown(expectedMarkdown);
      // One silent resolution, and one only: the server changed nothing but
      // checkbox tokens, on lines this writer did not touch. That is a tick
      // arriving from Tasks or from a phone while this body was being typed,
      // and refusing it puts a conflict banner on every completion against an
      // open note. Everything else is the 409 it has always been, thrown here
      // in the one shape `lib/api/page-write.ts` answers with.
      let body = markdown;
      if (
        expectedRev !== undefined &&
        expectedRev !== currentRev &&
        !bodyStillMatches
      ) {
        const merged = mergeConcurrentTicks(parsed, expectedMarkdown, markdown);
        if (!merged.ok) throw new RevConflictError(currentRev, expectedRev);
        body = merged.merged;
      }
      const fresh = parsed.meta;
      e.meta = {
        ...fresh,
        id: fresh.id || e.meta.id,
        title: fresh.title || e.meta.title,
        order: fresh.order || e.meta.order,
        created: fresh.created || e.meta.created,
        updated: fresh.updated || e.meta.updated,
      } as PageMeta;
      const bodyChanged = canonicalPageMarkdown(body) !== parsed.markdown;
      // An unchanged body is not an edit: no `updated` stamp, no disk write,
      // no event, no Git commit. Opening a page must not read as editing it.
      if (!bodyChanged) {
        return { meta: e.meta, markdown: parsed.markdown, rev: currentRev };
      }
      e.meta.updated = now();
      if (by) e.meta.updatedBy = by;
      if (structural?.visitorName) e.meta.updatedByName = structural.visitorName;
      // Only importer-generated additions can extend an intact import
      // baseline. Never bless an unrelated body edit made after reservation.
      if (structural?.preserveNotionBaseline) {
        extendNotionBodyBaseline(e.meta, parsed.markdown, body);
      }
      delete e.meta.structureWriteBarrier;
      await this.extendScopedBaselinesUnlocked(id, () => [
        ...referencedAttachmentNames(body),
      ]);
      const content = serializeLivePage(e.meta, body);
      await atomicWrite(indexPath, content);
      // After the page, because the note is the truth. A record that cannot
      // be written is logged and left behind, and the next reconcile of this
      // page heals it (spec row 495). The other way round, one unreadable
      // file under `_tasks/` would make every save of every page that holds a
      // task fail, and the person's edit would be the thing that was lost.
      await this.reconcilePageTasksUnlocked(id, body, src);
      scheduleCommit(this.root);
      const rev = hashRev(content);
      emitStore({ type: "write", id, rev, src });
      return { meta: e.meta, markdown: body.trimEnd(), rev };
    }
  }

  /** Append inside the mutation queue. Keeping read + join + atomic write in
   *  one critical section prevents concurrent MCP calls losing a fragment. */
  async appendPage(
    id: string,
    markdown: string,
    by?: "me" | "claude",
    src?: string,
  ): Promise<Page> {
    return this.mutate(async () => {
      const e = this.get(id);
      const indexPath = assertInRoot(this.root, path.join(e.dir, "index.md"));
      const currentRaw = await fs.readFile(indexPath, "utf8");
      const { meta: fresh, markdown: currentMarkdown } = parsePage(currentRaw);
      e.meta = {
        ...fresh,
        id: fresh.id || e.meta.id,
        title: fresh.title || e.meta.title,
        order: fresh.order || e.meta.order,
        created: fresh.created || e.meta.created,
        updated: fresh.updated || e.meta.updated,
      } as PageMeta;
      e.meta.updated = now();
      if (by) e.meta.updatedBy = by;
      const base = currentMarkdown.trimEnd();
      const addition = markdown.trimStart();
      const joined = base ? `${base}\n\n${addition}` : addition;
      await this.extendScopedBaselinesUnlocked(id, () => [
        ...referencedAttachmentNames(joined),
      ]);
      const content = serializeLivePage(e.meta, joined);
      await atomicWrite(indexPath, content);
      await this.reconcilePageTasksUnlocked(id, joined, src);
      scheduleCommit(this.root);
      const rev = hashRev(content);
      emitStore({ type: "write", id, rev, src });
      return { meta: e.meta, markdown: joined.trimEnd(), rev };
    });
  }

  async createPage(
    parentId: string | null,
    title = "Untitled",
    opts: CreatePageOptions = {},
  ): Promise<PageMeta> {
    return this.mutate(() => this.withGitSnapshotBarrier(
      () => this.createPageUnlocked(parentId, title, opts),
    ));
  }

  /** All callers own mutate(). Read the parent's current revision rather
   * than a UI snapshot; the normal save still enforces that revision. */
  private async parentChildLinkEditUnlocked(
    parentId: string | null,
    child: PageMeta,
    remove = false,
  ): Promise<{ id: string; markdown: string; rev: string } | null> {
    if (!parentId || child.collectionRow || this.isDeleted(parentId)) return null;
    const page = await this.readPage(parentId);
    if (!acceptsChildPageLinks(page.meta)) return null;
    const markdown = remove
      ? removeStandalonePageRefs(page.markdown, child.id, this.publicOrigin).markdown
      : this.appendMissingChildLinks(page.markdown, [child]);
    return markdown === page.markdown
      ? null
      : { id: parentId, markdown, rev: page.rev };
  }

  private appendMissingChildLinks(
    markdown: string,
    children: readonly PageMeta[],
  ): string {
    const referenced = referencedPageIds(markdown, this.publicOrigin);
    let next = markdown;
    for (const child of children) {
      if (child.collectionRow || child.notionImportToken || referenced.has(child.id)) {
        continue;
      }
      next = appendStandalonePageRef(
        next,
        `${child.icon || "📄"} ${child.title}`,
        child.id,
        this.publicOrigin,
      );
      referenced.add(child.id);
    }
    return next;
  }

  private async saveChildLinkEditUnlocked(
    edit: { id: string; markdown: string; rev: string } | null,
    by: PageMeta["updatedBy"] = "me",
    visitorName?: string,
    preserveNotionBaseline = false,
  ): Promise<void> {
    if (!edit) return;
    // No src: this is a server-generated body, so even the initiating tab
    // needs the ordinary remote-write path to receive it.
    await this.writePageUnlocked(
      edit.id, edit.markdown, edit.rev, by, undefined, undefined,
      { visitorName, preserveNotionBaseline },
    );
  }

  /** Import completion: one normal save per eligible parent, after the
   * imported bodies and collection/app metadata have all landed. */
  async fileChildPages(
    parentIds: readonly string[],
    by: "me" | "claude" = "me",
    childIds?: readonly string[],
  ): Promise<void> {
    return this.mutate(() => this.withGitSnapshotBarrier(async () => {
      await this.fileChildPagesUnlocked(parentIds, by, childIds ? new Set(childIds) : undefined);
    }));
  }

  private async fileChildPagesUnlocked(
    parentIds: readonly string[],
    by: "me" | "claude",
    childIds?: ReadonlySet<string>,
  ): Promise<number> {
    const edits = await this.planChildPageLinksUnlocked(parentIds, childIds);
    for (const edit of edits) {
      await this.saveChildLinkEditUnlocked(edit, by, undefined, true);
    }
    return edits.length;
  }

  private async planChildPageLinksUnlocked(
    parentIds: readonly string[],
    childIds?: ReadonlySet<string>,
    restoredIds?: ReadonlySet<string>,
  ): Promise<{ id: string; markdown: string; rev: string }[]> {
    const edits: { id: string; markdown: string; rev: string }[] = [];
    for (const id of new Set(parentIds)) {
      if (this.isDeletedAfterRestore(id, restoredIds)) continue;
      const page = await this.readPage(id);
      if (!acceptsChildPageLinks(page.meta)) continue;
      const markdown = this.appendMissingChildLinks(
        page.markdown, [...this.index.values()]
          .filter((entry) => entry.parentId === id &&
            !this.isDeletedAfterRestore(entry.meta.id, restoredIds) &&
            (!childIds || childIds.has(entry.meta.id)))
          .sort((a, b) => byOrder(a.meta.order, b.meta.order))
          .map((entry) => entry.meta),
      );
      if (markdown !== page.markdown) edits.push({ id, markdown, rev: page.rev });
    }
    // Structural operations preflight the entire batch before changing flags.
    return edits;
  }

  private childLinksBackfill: Promise<void> = Promise.resolve();

  private async backfillChildPageLinks(): Promise<void> {
    let phase = "marker_read";
    const logFailure = (parentId?: string) => console.error(JSON.stringify({
      event: "child_page_links_backfill_failed", phase,
      ...(parentId ? { parentId } : {}),
    }));
    try {
      await this.mutate(async () => {
        // Reserve the writer queue now, but let init/getStore resolve before
        // reading the marker or doing any migration work. Reads can serve
        // throughout; mutations still share the one writer and Git barrier.
        await yieldToEventLoop();
        let pending = false;
        try {
          const marker = JSON.parse(await fs.readFile(this.childLinksMarker, "utf8"));
          if (!marker || marker.version !== 1 || marker.root !== this.root || typeof marker.complete !== "boolean") {
            throw new Error("invalid child-page links migration marker");
          }
          if (marker.complete) {
            phase = "startup_snapshot";
            const release = await beginGitSnapshotBarrier(this.root);
            try {
              if (await this.hasNotesGit()) await commitSnapshot(this.root, `auto ${now()}`);
            } finally {
              release();
            }
            return;
          }
          pending = true;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
            // Invalid/unreadable state is never a completed migration. Drop
            // the unusable marker when possible so the next start replans.
            await fs.rm(this.childLinksMarker, { force: true }).catch(() => undefined);
            throw error;
          }
        }
        phase = "snapshot_barrier";
        const release = await beginGitSnapshotBarrier(this.root);
        try {
          // A pending run owns the dirty changes it installed before a crash.
          // Keep them for its named commit instead of the generic startup auto.
          const hasGit = await this.hasNotesGit();
          if (!pending && hasGit) {
            phase = "startup_snapshot";
            await commitSnapshot(this.root, `auto ${now()}`);
            await assertGitSnapshotHealthy(this.root);
          }
          const edits: { id: string; markdown: string; rev: string }[] = [];
          let refused = false;
          for (const [id, entry] of this.index) {
            if (this.isDeleted(id) || !acceptsChildPageLinks(entry.meta)) continue;
            if (!this.siblings(id).some((child) =>
              !child.meta.collectionRow && !child.meta.notionImportToken)) continue;
            phase = "parent_plan";
            try {
              const file = assertInRoot(this.root, path.join(entry.dir, "index.md"));
              if ((await fs.stat(file)).size > MAX_CHILD_LINK_BACKFILL_PAGE_BYTES) {
                phase = "parent_size_limit";
                throw new Error("backfill page size limit");
              }
              edits.push(...await this.planChildPageLinksUnlocked([id]));
            } catch {
              // A refusal belongs to this parent, not to the notebook. The
              // pending marker retries it next start after its body is repaired.
              refused = true;
              logFailure(id);
            }
          }
          const mark = (complete: boolean) => atomicWrite(
            this.childLinksMarker,
            JSON.stringify({ version: 1, root: this.root, complete }) + "\n",
          );
          phase = "marker_pending";
          await mark(false);
          phase = "parent_write";
          for (const edit of edits) {
            await this.saveChildLinkEditUnlocked(edit, "me", undefined, true);
          }
          if (edits.length > 0 || hasGit) {
            phase = "migration_snapshot";
            await commitSnapshot(this.root, "migrate: file child pages in their parents");
          }
          if (!refused) {
            phase = "marker_complete";
            try {
              await mark(true);
            } catch (error) {
              // An atomic rename may have installed `complete` before a later
              // directory fsync failed. A failed acknowledgement must retry.
              await fs.rm(this.childLinksMarker, { force: true }).catch(() => undefined);
              throw error;
            }
          }
        } finally {
          // A failed migration must not strand ordinary saves behind a Git
          // barrier. Its pending marker, not an immortal lock, owns the retry.
          release();
        }
      });
    } catch {
      // Never print exception text: it can contain note or Git hook output.
      logFailure();
    }
  }

  private async hasNotesGit(): Promise<boolean> {
    return fs.lstat(path.join(/* turbopackIgnore: true */ this.root, ".git")).then(
      () => true,
      (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return false;
        throw error;
      },
    );
  }

  /** The whole of `createPage` with the lock taken off, so a composite that
   *  has to be atomic with something else can take the lock once and call
   *  this (invariant 4: `mutate()` is not reentrant, so a wrapped method may
   *  never call another). `createOwnedPage` is the one caller. */
  private async createPageUnlocked(
    parentId: string | null,
    title: string,
    opts: CreatePageOptions,
  ): Promise<PageMeta> {
    {
      if (
        opts.id !== undefined &&
        (!PAGE_ID_RE.test(opts.id) || opts.id.length > 128)
      ) {
        throw new Error("invalid deterministic page id");
      }
      if (
        (opts.id === undefined) !==
          (opts.quickCaptureFingerprint === undefined) ||
        (opts.quickCaptureFingerprint !== undefined &&
          !SOURCE_HASH_RE.test(opts.quickCaptureFingerprint))
      ) {
        throw new Error("invalid deterministic page fingerprint");
      }
      if (opts.id) {
        const existing = this.index.get(opts.id);
        if (existing) {
          if (
            existing.meta.quickCaptureFingerprint !==
            opts.quickCaptureFingerprint
          ) {
            throw new QuickCaptureConflictError();
          }
          return existing.meta;
        }
      }
      if (parentId) {
        const parent = this.get(parentId); // validate parent exists
        if (this.isDeleted(parentId)) throw new NotFoundError(parentId);
        if (parent.meta.collection) {
          throw new Error("collection rows can only be created by a source import");
        }
      }
      const notionId = opts.notionId
        ? normalizeNotionId(opts.notionId)
        : undefined;
      if (
        notionId &&
        (this.notionIndex.has(notionId) ||
          this.abortReceiptIndex.has(notionId))
      ) {
        throw new NotionImportConflictError(
          this.abortReceiptIndex.has(notionId)
            ? "abort_ack_required"
            : "reservation_mismatch",
          "notion page already has an active binding or abort receipt",
        );
      }
      await this.extendScopedBaselinesUnlocked(parentId, () => [
        ...referencedAttachmentNames(opts.markdown || ""),
      ]);
      const parentDir = parentId ? this.get(parentId).dir : this.root;
      const slug = slugify(title);
      const last = this.siblings(parentId).at(-1);
      const meta: PageMeta = {
        id: opts.id ?? nanoid(),
        title,
        icon: opts.icon,
        cover: opts.cover,
        order: generateKeyBetween(last ? last.meta.order : null, null),
        created: now(),
        updated: now(),
        updatedBy: opts.by,
        status: opts.status,
        font: opts.font,
        smallText: opts.smallText,
        fullWidth: opts.fullWidth,
        quickCaptureFingerprint: opts.quickCaptureFingerprint,
        notionId,
      };
      const parentEdit = opts.deferParentLink
        ? null
        : await this.parentChildLinkEditUnlocked(parentId, meta);
      const dir = await uniqueDir(parentDir, slug, this.appReservesChildDir(parentId, slug));
      await atomicWrite(
        path.join(dir, "index.md"),
        serializeLivePage(meta, opts.markdown || ""),
      );
      this.index.set(meta.id, { dir, parentId, meta });
      if (notionId) this.notionIndex.set(notionId, meta.id);
      await this.saveChildLinkEditUnlocked(parentEdit, opts.by);
      scheduleCommit(this.root);
      emitStore({ type: "create", id: meta.id, src: opts.src });
      return meta;
    }
  }

  /** A CHILD OF AN APP, OWNED FROM THE SAME WRITE THAT MADE IT.
   *
   *  The bridge's create route used to call `createPage` and then
   *  `setAppMeta` with a spread of the `app` map it had read before either
   *  ran. Two things were wrong with that and both are closed here.
   *
   *  It was two mutations. A crash between them leaves a child page under the
   *  app that the app may never write, because `appMayWrite` asks `owns`, so
   *  the app's next run creates it again, and again, up to the cap.
   *
   *  And the map it wrote back was a snapshot. `setAppMeta` REPLACES the map,
   *  so a state write or a second create that landed in between was spread
   *  away: a flag back to false and the app's memory unreadable, or a page
   *  silently unowned. The map is re-read here, inside the lock, where
   *  nothing else can have moved it.
   *
   *  Wrapped once and delegating only to unlocked internals, per invariant 4. */
  async createOwnedPage(
    appId: string,
    input: { title: string; icon?: string; markdown?: string },
    by: "me" | "claude" = "claude",
    src?: string,
  ): Promise<{ page: PageMeta; app: AppMeta }> {
    return this.mutate(async () => {
      const e = this.get(appId);
      // Through `readAppMeta`, never off `meta.app`: it is the one validation
      // every app-aware caller comes through, so a map that does not parse
      // authorises nothing here either.
      const app = this.readAppMeta(appId);
      if (app === null) throw new NotAnAppError();
      // Checked in here rather than in the route, so two creates racing for
      // the last slot cannot both read 63 and both write.
      if (app.owns.length >= APP_MAX_OWNED) throw new AppOwnsFullError(appId);
      const page = await this.createPageUnlocked(appId, input.title, {
        icon: input.icon,
        markdown: input.markdown ?? "",
        by,
        src,
      });
      e.meta.app = appMetaSchema.parse({ ...app, owns: [...app.owns, page.id] });
      e.meta.updated = now();
      e.meta.updatedBy = by;
      await this.persist(e);
      scheduleCommit(this.root);
      emitStore({ type: "meta", id: appId, src });
      return { page, app: e.meta.app };
    });
  }

  /** WHOSE NAME `app` IS, ASKED BEFORE A FOLDER IS PICKED.
   *
   *  `slugify("App")` is `app`, and under an app page that is the name of the
   *  app's OWN file set: `isReservedDir` skips it, so a page that landed
   *  there would be gone from the tree on the next reopen, and
   *  `writeAppFiles` renames it out of the way on every write, so the rewrite
   *  after that would carry it and its whole subtree off. The second such
   *  child was always safe, because the app's `app/` folder was already on
   *  disk and `uniqueDir` stepped past it. This makes the FIRST one safe too,
   *  and makes it safe before the folder exists, which is the window a
   *  portable restore and `createAppPage` both open.
   *
   *  `kind` is the reading, not the folder: a page says it is an app before
   *  it writes a byte, and an app whose map this release cannot validate
   *  still owns its own `app/`. Ordinary pages are untouched, so a notebook
   *  that has a page called "App" under a plain parent keeps it exactly
   *  where it is. */
  private appReservesChildDir(parentId: string | null, base: string): boolean {
    if (base !== "app" || parentId === null) return false;
    return this.index.get(parentId)?.meta.kind === "app";
  }

  /** AN APP PAGE, ITS FILES, AND THE CHILDREN IT IS ALLOWED TO WRITE.
   *
   *  Unwrapped on purpose (invariant 4): it delegates to `createPage` for the
   *  page and for each owned child, and to the two leaves below for the files
   *  and the metadata, every one of which takes the lock itself. A composite
   *  that took the lock as well would deadlock on its own first delegate.
   *
   *  `owns` arrives as titles because the agent has no ids to give yet, and
   *  leaves as ids: a title is a label somebody may change, and the write
   *  check has to mean the same page tomorrow. */
  async createAppPage(
    parentId: string | null,
    title: string,
    input: CreateAppPageInput,
  ): Promise<{ meta: PageMeta; owned: readonly PageMeta[] }> {
    // EVERY QUESTION BEFORE THE FIRST WRITE.
    //
    // The page, each owned child, the files and the metadata are four
    // separate writes, and this composite has no rollback of its own. A
    // question asked late therefore costs the owner an orphan: a page in
    // their tree with no `kind`, no files and children they never asked for.
    // The sizes were always checked here; the reason, the asset names and the
    // owned titles were checked inside the writes that follow, which is too
    // late. They are all asked here now, and the code below may assume the
    // answers.
    assertAppEntrySize(input.entryHtml);
    assertAppAssetsSize(input.assets);
    assertAppStateSize(input.state);
    assertAppAssetNames(input.assets);
    // Through the schema's own transform, so what is validated here is the
    // string `setAppMeta` will later store, not the one the caller passed.
    if (input.reason !== undefined) {
      appMetaSchema.shape.reason.parse(input.reason);
    }
    if ((input.owns?.length ?? 0) > APP_MAX_OWNED) {
      throw new Error(`an app may own at most ${APP_MAX_OWNED} pages`);
    }
    for (const child of input.owns ?? []) {
      if (typeof child.title !== "string" || child.title.trim().length === 0) {
        throw new Error("an owned page needs a title");
      }
    }
    const meta = await this.createPage(parentId, title, {
      icon: input.icon,
      markdown: input.description,
      by: "claude",
      src: input.src,
    });
    const app = appMetaSchema.parse({
      entry: APP_ENTRY_PATH,
      version: 1,
      builtBy: input.builtBy,
      builtAt: now(),
      owns: [],
      state: input.state !== undefined,
      ...(input.reason === undefined ? {} : { reason: input.reason }),
    });
    // THE METADATA BEFORE THE CHILDREN, and before the files.
    //
    // Before the children because `slugify("App")` is `app`: an owned page
    // with that title would take the folder this app's own file set is about
    // to use, and the write that followed refused the whole create with the
    // page and the child already on disk. `appReservesChildDir` reads `kind`,
    // so saying what this page is here is what sends the child to `app-2`.
    //
    // Before the files because `writeAppFiles` refuses a page that is not an
    // app, which is what keeps it from renaming a child page's folder out of
    // the tree. It also means a create that dies between the two leaves a
    // page with `kind: app` and no entry, which the canvas draws as the
    // missing-files state, rather than a page with an app's files and no sign
    // that it has them.
    let withApp = await this.setAppMeta(meta.id, app, "claude", input.src);
    const owned: PageMeta[] = [];
    for (const child of input.owns ?? []) {
      owned.push(
        await this.createPage(meta.id, child.title, {
          icon: child.icon,
          markdown: child.markdown,
          by: "claude",
          src: input.src,
        }),
      );
    }
    // The same map again, now that `owns` has ids to name. A title is a label
    // somebody may change and the write check has to mean the same page
    // tomorrow, so the list only exists once the children do.
    //
    // Two writes and not one because neither can move. A child's id is
    // minted by the create that makes it, so the list cannot be written
    // before the children, and the children cannot be made before the first
    // map says `kind: app` (above). An app that owns nothing has its whole
    // map in the first write already, and writes it once.
    if (owned.length > 0) {
      withApp = await this.setAppMeta(
        meta.id,
        appMetaSchema.parse({ ...app, owns: owned.map((child) => child.id) }),
        "claude",
        input.src,
      );
    }
    await this.writeAppFiles(meta.id, {
      entryHtml: input.entryHtml,
      assets: input.assets ?? [],
      ...(input.state === undefined ? {} : { state: input.state }),
    });
    return { meta: withApp, owned };
  }

  /** THE WHOLE FILE SET, OR NONE OF IT.
   *
   *  A rewrite would otherwise be `rm -rf app/assets` followed by one
   *  `atomicWrite` per file. Each write is atomic and the SET is not: a
   *  refused asset half way down, or a full disk, leaves the owner with the
   *  old entry, some of the new assets and none of the old ones. That is an
   *  app that loads and paints nothing, which is worse than a refusal.
   *
   *  So the new set is assembled in `.app-next/` beside `app/` and then
   *  swapped in: validate everything, write everything, rename the old set
   *  out and the new set in, delete the old. The staging directory is
   *  dot-prefixed, which `isReservedDir` already skips, so an `init()` that
   *  runs against a half-written set never walks it.
   *
   *  Files the caller does not name are carried over, not dropped: a rewrite
   *  that changes only the entry keeps the assets the app was shipped with.
   *  `assets: []` is how an app clears them, which is a caller saying so
   *  rather than a caller forgetting to mention them.
   *
   *  The rename pair is not one atomic operation on any filesystem, so the
   *  window between them is real: a crash there leaves the page with no
   *  `app/` at all and the ONLY copy of its files in `.app-next-old/`. That
   *  is the artefact that holds the data, not `.app-next/`, and the recovery
   *  at the top of the swap is what puts it back. Without it the next write
   *  carried nothing over from a live set that was not there and then
   *  deleted the retired one, which cost an app its entry and every asset on
   *  one ordinary state write. */
  async writeAppFiles(id: string, files: AppFilesInput): Promise<void> {
    assertAppEntrySize(files.entryHtml);
    assertAppAssetsSize(files.assets);
    assertAppStateSize(files.state);
    assertAppAssetNames(files.assets);
    return this.mutate(async () => {
      const e = this.get(id);
      // WHOSE FOLDER `app/` IS, decided before the first rename.
      //
      // The swap below renames `<dir>/app` out of the way and a staged set
      // in. On a page that is not an app, `<dir>/app` is a CHILD PAGE's
      // folder, because `slugify("App")` is `app`, and the pair would carry
      // that page and its whole subtree out of the tree and then delete it.
      // Portable import reached this on every restore, and so would every
      // route that writes files to an existing page.
      if (this.readAppMeta(id) === null) throw new NotAnAppError();
      await assertAppFolderIsNotAPage(e.dir);
      // `turbopackIgnore` on this and the two `"app"` joins in
      // `assertAppFolderIsNotAPage` below: `e.dir` is inside the notes folder
      // and is a runtime value, so Turbopack resolves the literal tail against
      // the PROJECT root instead and traces `app/**` — this repository's App
      // Router source, test files and all — into the standalone artifact.
      const live = assertInRoot(this.root, path.join(/*turbopackIgnore: true*/ e.dir, "app"));
      const staged = assertInRoot(this.root, path.join(e.dir, APP_STAGING_DIR));
      const retired = assertInRoot(
        this.root,
        path.join(e.dir, `${APP_STAGING_DIR}-old`),
      );
      await recoverCrashedAppSwap(e.dir);
      await fs.rm(staged, { recursive: true, force: true });
      await fs.mkdir(staged, { recursive: true });
      try {
        // What the caller did not name, carried over from the live set.
        if (files.entryHtml === undefined) {
          await copyIfPresent(path.join(live, "index.html"), path.join(staged, "index.html"));
        } else {
          await atomicWrite(path.join(staged, "index.html"), files.entryHtml);
        }
        if (files.assets === undefined) {
          await copyDirIfPresent(path.join(live, "assets"), path.join(staged, "assets"));
        } else {
          for (const asset of files.assets) {
            const relative = appAssetPath(asset.name)!.slice("app/".length);
            await atomicWrite(
              assertInRoot(staged, path.join(staged, relative)),
              asset.data,
            );
          }
        }
        if (files.state === undefined) {
          await copyIfPresent(path.join(live, "state.json"), path.join(staged, "state.json"));
        } else {
          await atomicWrite(path.join(staged, "state.json"), JSON.stringify(files.state));
        }
      } catch (error) {
        await fs.rm(staged, { recursive: true, force: true });
        throw error;
      }
      // The swap. `retired` is dot-prefixed too, so neither half of the pair
      // is ever a folder the walk would read.
      await fs.rm(retired, { recursive: true, force: true });
      const hadLive = await fs.rename(live, retired).then(
        () => true,
        () => false,
      );
      await fs.rename(staged, live);
      await syncDirectory(e.dir);
      if (hadLive) await fs.rm(retired, { recursive: true, force: true });
      scheduleCommit(this.root);
      emitStore({ type: "write", id });
    });
  }

  /** The `app` map, and only it. Separate from `updateMeta` because that
   *  method is the owner's patch surface and an app map is never something a
   *  person types into a field.
   *
   *  This is where a page BECOMES an app, so it is the one place that has to
   *  ask whether `<dir>/app/` is already a child page's folder. Saying yes
   *  here would hand the next `writeAppFiles` a page to rename away.
   *
   *  TWO FORMS, AND THE SECOND IS THE ONE A REWRITE WANTS. An object replaces
   *  the map outright, which is what a create does: there is nothing there to
   *  keep. A FUNCTION is evaluated here, inside the lock, over whatever the
   *  map holds at that moment.
   *
   *  A rebuild needs the second because of how long it takes. It reads the
   *  map, then `writeAppFiles` copies the whole file set and commits it, and
   *  only then does it write the map back. The frame is running throughout:
   *  a `create.page` in that window appends an id to `owns`, and a first
   *  `state.set` flips `state`. A caller spreading its own pre-write snapshot
   *  back drops both, which leaves a page the app made and can no longer
   *  write. Those two fields are the whole reason this method exists, so
   *  losing them to the method meant to keep them is the bug worth a second
   *  signature.
   *
   *  `createOwnedPage` re-reads the map for the same reason and does it in
   *  its own lock; this is the same move made available to the caller that
   *  cannot be folded into one store method, because the long thing in the
   *  middle is `writeAppFiles`. */
  async setAppMeta(
    id: string,
    app: AppMeta | ((live: AppMeta) => AppMeta),
    by?: "me" | "claude",
    src?: string,
  ): Promise<PageMeta> {
    return this.mutate(async () => {
      const e = this.get(id);
      // A patch has nothing to patch on a page that is not an app. Asked
      // through `readAppMeta`, never off `meta.app`: it is the one validation
      // every app-aware caller comes through, so a map that does not parse
      // authorises nothing here either, and the answer is the word the rest
      // of the app surface already uses for it.
      let next: AppMeta;
      if (typeof app === "function") {
        const live = this.readAppMeta(id);
        if (live === null) throw new NotAnAppError();
        next = app(live);
      } else {
        next = app;
      }
      await assertAppFolderIsNotAPage(e.dir);
      e.meta.kind = "app";
      e.meta.app = appMetaSchema.parse(next);
      e.meta.updated = now();
      if (by) e.meta.updatedBy = by;
      await this.persist(e);
      scheduleCommit(this.root);
      emitStore({ type: "meta", id, src });
      return e.meta;
    });
  }

  /** THE APP'S CROSS-DEVICE MEMORY, AND THE ONE FILE IT TOUCHES.
   *
   *  Its own leaf, not a `writeAppFiles({ state })`. That method stages a
   *  whole new `app/` folder and swaps it in, which is right for a rewrite
   *  and wrong here twice over. It copies the entry and every asset, up to
   *  12 MiB, on a path the bridge runs once per card an app answers. And it
   *  enters the rename window its own comment admits to: a crash between the
   *  two renames leaves `app/` missing, and the next write through that path
   *  carries nothing over and deletes the retired copy, so the entry is gone
   *  for good. A rewrite is rare and agent-driven; this is a keystroke.
   *
   *  One atomic write of one small file, and the flag in the SAME mutation.
   *  `readAppState` gates on `app.state === true`, so a file written without
   *  the flag is a file nothing will read, and a flag written without the
   *  file is a read that answers null. Neither half is worth having alone.
   *
   *  `writeAppFiles`'s own `state` branch stays, for the rewrite that
   *  legitimately replaces the entry, the assets and the memory at once, and
   *  this asks the two questions that method asks before it touches `app/`:
   *  the page validates as an app, and `app/` is its file set rather than a
   *  child page's folder. */
  async writeAppState(
    id: string,
    json: unknown,
    by: "me" | "claude" = "claude",
    src?: string,
  ): Promise<void> {
    assertAppStateSize(json);
    return this.mutate(async () => {
      const e = this.get(id);
      if (this.readAppMeta(id) === null) throw new NotAnAppError();
      await assertAppFolderIsNotAPage(e.dir);
      // A crashed rewrite left the app's only copy in `.app-next-old/`, and a
      // state write is the likeliest next write there is. Put it back before
      // writing into `app/`, or this leaf would create a folder holding one
      // `state.json` beside the files nobody goes on to look for.
      await recoverCrashedAppSwap(e.dir);
      const file = assertInRoot(this.root, path.join(e.dir, APP_STATE_PATH));
      await fs.mkdir(path.dirname(file), { recursive: true });
      await atomicWrite(file, JSON.stringify(json));
      if (e.meta.app?.state !== true) {
        e.meta.app = appMetaSchema.parse({ ...e.meta.app, state: true });
        e.meta.updated = now();
        e.meta.updatedBy = by;
        await this.persist(e);
      }
      scheduleCommit(this.root);
      emitStore({ type: "write", id, src });
    });
  }

  /** The app map this page carries, or null when it carries none this release
   *  can read. Every app-aware caller comes through here rather than through
   *  `meta.app`, so a shape off somebody's disk is never handed on typed as
   *  an `AppMeta` it is not. A page whose map fails is a page with
   *  `kind: app` and no usable app: still readable, renameable and movable,
   *  and unable to authorise anything. */
  readAppMeta(id: string): AppMeta | null {
    const entry = this.index.get(id);
    if (!entry || entry.meta.kind !== "app") return null;
    return validAppMeta(entry.meta.app);
  }

  /** One file out of an app's folder, by the path the frame asked for. A
   *  read, so it takes no `mutate()`. The path is matched against the two
   *  names an app may hold before it is joined, and the join goes through
   *  `assertInRoot`, so a traversal reads as missing rather than as an error:
   *  a caller can act on neither. */
  async readAppFile(id: string, relativePath: string): Promise<AppFileRead> {
    const entry = this.index.get(id);
    if (this.readAppMeta(id) === null || !entry) return { kind: "missing" };
    let mimeType: string;
    let relative: string;
    if (relativePath === APP_ENTRY_PATH) {
      relative = APP_ENTRY_PATH;
      mimeType = "text/html; charset=utf-8";
    } else {
      const name = relativePath.startsWith(`${APP_ASSETS_DIR}/`)
        ? relativePath.slice(APP_ASSETS_DIR.length + 1)
        : null;
      const checked = name === null ? null : appAssetPath(name);
      const type = name === null ? null : appAssetMimeType(name);
      if (checked === null || type === null) return { kind: "missing" };
      relative = checked;
      mimeType = type;
    }
    try {
      const file = assertInRoot(this.root, path.join(entry.dir, relative));
      const data = await fs.readFile(file);
      return { kind: "file", mimeType, data: new Uint8Array(data) };
    } catch {
      return { kind: "missing" };
    }
  }

  /** The asset names one app holds, relative to its assets folder, depth
   *  first and sorted, so an export writes the same archive twice running. */
  async listAppAssets(id: string): Promise<string[]> {
    const entry = this.index.get(id);
    if (this.readAppMeta(id) === null || !entry) return [];
    const base = assertInRoot(this.root, path.join(entry.dir, APP_ASSETS_DIR));
    const walkAssets = async (dir: string, prefix: string): Promise<string[]> => {
      const found = await fs.readdir(dir, { withFileTypes: true }).catch(() => null);
      if (found === null) return [];
      const names: string[] = [];
      for (const item of [...found].sort((a, b) => a.name.localeCompare(b.name))) {
        const name = prefix ? `${prefix}/${item.name}` : item.name;
        if (item.isDirectory()) names.push(...(await walkAssets(path.join(dir, item.name), name)));
        else if (appAssetPath(name) !== null) names.push(name);
      }
      return names;
    };
    return walkAssets(base, "");
  }

  async readAppState(id: string): Promise<unknown> {
    const entry = this.index.get(id);
    if (!entry || this.readAppMeta(id)?.state !== true) return null;
    try {
      const file = assertInRoot(this.root, path.join(entry.dir, APP_STATE_PATH));
      return JSON.parse(await fs.readFile(file, "utf8"));
    } catch {
      return null;
    }
  }

  /** Whether this app may write this page. `owns` and nothing else: not the
   *  app page itself, whose body is the agent's description, and not a
   *  descendant that is not in the list. A page that has left the app's
   *  subtree is refused too, so moving a page out of an app takes it away. */
  appMayWrite(appId: string, targetId: string): boolean {
    const app = this.readAppMeta(appId);
    if (!app || appId === targetId) return false;
    if (!app.owns.includes(targetId)) return false;
    // An app page's body is the agent's description of it, which the canvas
    // draws and the owner reads under the title. `appId === targetId` above
    // keeps an app off its own, and a second app page underneath it is the
    // same page by another name. `owns` cannot settle this: it is a list an
    // agent wrote, and this is the check that does not take its word.
    if (this.index.get(targetId)?.meta.kind === "app") return false;
    return this.isWithinSubtree(appId, targetId) && !this.isDeleted(targetId);
  }

  /** Attachments share the same one-writer queue and atomic write primitive as
   *  notes. Routes pass bytes and untrusted display metadata, never a path. */
  async saveAttachment(
    input: AttachmentInput,
    src?: string,
  ): Promise<SavedAttachment> {
    return this.mutate(async () => {
      const { saved } = await this.saveAttachmentUnlocked(input, src).catch(
        rethrowAttachmentStoreFailure,
      );
      return saved;
    });
  }

  /**
   * The second authority check, and the real one. `resolveShareAccess` runs
   * lock-free outside the queue, so a request it authorised can still be
   * waiting behind the owner's revoke when the revoke lands. This runs INSIDE
   * the caller's own mutate(), against frontmatter re-read from disk, and it
   * is what makes a revoke revoke, an expiry expire, and a page moved out of
   * the subtree stop being writable for the requests already queued.
   *
   * mutate() is not reentrant (AGENTS.md invariant 4), so this uses only the
   * synchronous index readers plus a direct read of the root's index.md.
   * Caller owns mutate().
   */
  private async assertSharedWriteAuthorityUnlocked(
    rootId: string,
    targetId: string,
    shareVersion: number,
  ): Promise<void> {
    // 1 existence, 2 root liveness
    const rootEntry = this.index.get(rootId);
    if (!rootEntry || this.isDeleted(rootId)) denyShareWrite();
    const rootIndex = assertInRoot(
      this.root,
      path.join(rootEntry.dir, "index.md"),
    );
    let raw: string;
    try {
      raw = await fs.readFile(rootIndex, "utf8");
    } catch {
      // An I/O failure on the root's index.md becomes the same 404 as a
      // revoke. Right for the visitor, who must not learn the difference.
      // Worth knowing on the owner side: a visitor 404 here can be a disk
      // fault, not a revoke.
      denyShareWrite();
    }
    const meta = parsePage(raw).meta;
    // 3 authority, 4 the edit capability, 5 expiry, 6 version
    if (
      meta.public !== true ||
      meta.shareEdit !== true ||
      isShareExpired(meta.shareExpiresAt) ||
      (meta.shareVersion ?? 0) !== shareVersion
    ) {
      denyShareWrite();
    }
    // 7 subtree membership and target liveness
    if (
      !this.index.has(targetId) ||
      !this.isWithinSubtree(rootId, targetId) ||
      this.isDeleted(targetId)
    ) {
      denyShareWrite();
    }
  }

  /** The attachment scope index with every shared root that contains this
   *  page in it. The first visitor write to a root builds that root's baseline
   *  from every attachment its live subtree names today, one O(subtree) walk
   *  that runs inside that write's own mutate() and never inside
   *  configureShare, where it would hold the queue during the owner's
   *  confirmation click. Every later call is one small file read.
   *
   *  Every shared root containing the page, not only the one the visitor came
   *  through: two shares can overlap, and the moment a visitor's Markdown
   *  lands in a page the narrower share also shows, that share's subtree stops
   *  being all owner-authored. Its baseline has to be the snapshot from before
   *  that, which is now. Without it the read boundary kept falling back to the
   *  bare reference check for the narrower root, and a visitor of the wider
   *  share could widen what the narrower link served.
   *
   *  `built` tells the caller whether the index changed and has to be
   *  persisted. Caller owns mutate(). */
  private async scopedAttachmentIndexUnlocked(
    rootId: string,
    targetId: string,
  ): Promise<{ scope: AttachmentScope; built: boolean }> {
    let scope = await readAttachmentScope(this.root);
    let built = false;
    for (const id of this.sharedRootsContainingUnlocked(rootId, targetId)) {
      if (scope.roots.includes(id)) continue;
      scope = recordBaseline(
        scope,
        id,
        await this.subtreeAttachmentNamesUnlocked(id),
      );
      built = true;
    }
    return { scope, built };
  }

  /** The root the visitor came through, plus every live public page from the
   *  target up to the folder root. Public is the only flag that makes a page a
   *  share root; a descendant's own sharing metadata is ignored by
   *  resolveShareAccess, but a public ancestor is a link somebody may hold.
   *  Caller owns mutate(). */
  private sharedRootsContainingUnlocked(
    rootId: string,
    targetId: string,
  ): string[] {
    const roots = new Set<string>([rootId]);
    const seen = new Set<string>();
    let current = this.index.get(targetId);
    while (current && !seen.has(current.meta.id)) {
      seen.add(current.meta.id);
      if (current.meta.public === true && !this.isDeleted(current.meta.id)) {
        roots.add(current.meta.id);
      }
      current = current.parentId ? this.index.get(current.parentId) : undefined;
    }
    return [...roots];
  }

  /** A page becoming public while a scoped root already sits inside it takes
   *  its baseline now, before anyone can read through the new link. Every
   *  other new share can skip the walk: an unscoped subtree holds no visitor
   *  Markdown, so the reference check still decides for it, which is what a
   *  read-only share has always done. Caller owns mutate(). */
  private async scopeNewShareRootUnlocked(id: string): Promise<void> {
    const scope = await readAttachmentScope(this.root);
    if (scope.roots.includes(id)) return;
    if (!scope.roots.some((scoped) => this.isWithinSubtree(id, scoped))) return;
    const next = recordBaseline(
      scope,
      id,
      await this.subtreeAttachmentNamesUnlocked(id),
    );
    if (next !== scope) await writeAttachmentScope(this.root, next);
  }

  /** An owner action that puts an attachment reference inside a scoped
   *  subtree adds what it names to that root's baseline. Without this the
   *  baseline stays the snapshot the first visitor write took, and every
   *  picture the owner adds afterwards is a broken picture on a page the
   *  owner is working on. Every owner path that can introduce a reference
   *  comes here: the body writes, a create, a move in, a restore and the
   *  Notion import.
   *
   *  `fromId` is where the ancestor walk starts, which is the page itself for
   *  a body write and the destination parent for a create or a move: a page
   *  can sit inside more than one scoped root, so every scoped ancestor gets
   *  the names. The scoped ancestors are resolved first, from the in-memory
   *  index, and `names` is a thunk so that a page under no scoped root pays
   *  nothing for the answer. That matters past the first visitor write in
   *  the folder: a move would otherwise walk its whole subtree, and read one
   *  file per page in it, to feed grants that all no-op. Caller owns
   *  mutate(). */
  private async extendScopedBaselinesUnlocked(
    fromId: string | null,
    names: () => readonly string[] | Promise<readonly string[]>,
  ): Promise<void> {
    if (fromId === null) return;
    const scope = await readAttachmentScope(this.root);
    // A trashed page is not part of what the link shows, the same rule the
    // first baseline walk follows.
    if (scope.roots.length === 0 || this.isDeleted(fromId)) return;
    const scoped = this.scopedAncestorsUnlocked(fromId, scope);
    if (scoped.length === 0) return;
    const introduced = await names();
    if (introduced.length === 0) return;
    let next = scope;
    for (const root of scoped) next = extendBaseline(next, root, introduced);
    if (next !== scope) await writeAttachmentScope(this.root, next);
  }

  /** The scoped roots this page sits inside, nearest first. The parent chain
   *  is the same one isWithinSubtree walks, so every id it returns contains
   *  the page by construction, and the seen set guards a cyclic index the
   *  way that reader does. Caller owns mutate(). */
  private scopedAncestorsUnlocked(
    fromId: string,
    scope: AttachmentScope,
  ): string[] {
    const roots: string[] = [];
    const seen = new Set<string>();
    let current = this.index.get(fromId);
    while (current && !seen.has(current.meta.id)) {
      seen.add(current.meta.id);
      if (rootIsScoped(scope, current.meta.id)) roots.push(current.meta.id);
      current = current.parentId ? this.index.get(current.parentId) : undefined;
    }
    return roots;
  }

  /** Every attachment name the root's live subtree references today, in a
   *  body or as a cover. A trashed descendant is not part of what the link
   *  shows, so what it names is not part of what the link grants. Caller
   *  owns mutate(). */
  private async subtreeAttachmentNamesUnlocked(
    rootId: string,
  ): Promise<string[]> {
    const names = new Set<string>();
    for (const entry of this.index.values()) {
      if (
        !this.isWithinSubtree(rootId, entry.meta.id) ||
        this.isDeleted(entry.meta.id)
      ) {
        continue;
      }
      const cover = entry.meta.cover
        ? localAttachmentName(entry.meta.cover)
        : null;
      if (cover) names.add(cover);
      let raw: string;
      try {
        raw = await fs.readFile(path.join(entry.dir, "index.md"), "utf8");
      } catch {
        continue;
      }
      for (const name of referencedAttachmentNames(parsePage(raw).markdown)) {
        names.add(name);
      }
    }
    return [...names];
  }

  /** The moved subtree brings its pictures with it, so the destination's
   *  scoped roots learn what it names. It runs where the move is acknowledged
   *  and not before: every step up to that point can still put the page back,
   *  and a grant for a subtree that never arrived would be a grant for files
   *  the link never showed. What can still fail after it is the index write
   *  itself, which leaves the move done and the grant missing. That is the
   *  broken picture this rule exists to prevent rather than a grant nobody
   *  asked for, and it is the safe direction to fail in.
   *
   *  A move out grants nothing and takes nothing back. Caller owns mutate(). */
  private async grantMovedSubtreeUnlocked(
    id: string,
    originalParentId: string | null,
    newParentId: string | null,
  ): Promise<void> {
    if (originalParentId === newParentId) return;
    await this.extendScopedBaselinesUnlocked(newParentId, () =>
      this.subtreeAttachmentNamesUnlocked(id),
    );
  }

  /** A link visitor's body write. Same rev contract as writePage, same atomic
   *  write, same commit, and two extra frontmatter keys so the attribution is
   *  in the file and shows up in the git diff of the edit. */
  async writeSharedPage(input: {
    rootId: string;
    targetId: string;
    shareVersion: number;
    markdown: string;
    expectedRev?: string;
    expectedMarkdown?: string;
    visitorName: string;
    src?: string;
  }): Promise<Page> {
    return this.mutate(async () => {
      await this.assertSharedWriteAuthorityUnlocked(
        input.rootId,
        input.targetId,
        input.shareVersion,
      );
      const e = this.get(input.targetId);
      const indexPath = assertInRoot(this.root, path.join(e.dir, "index.md"));
      const currentRaw = await fs.readFile(indexPath, "utf8");
      const currentRev = hashRev(currentRaw);
      const parsed = parsePage(currentRaw);
      const bodyStillMatches =
        parsed.meta.structureWriteBarrier !== true &&
        input.expectedMarkdown !== undefined &&
        parsed.markdown === canonicalPageMarkdown(input.expectedMarkdown);
      // The same one resolution as `writePage`, and the same refusal. A
      // visitor's stale body merges over a tick that arrived while they were
      // typing, and nothing else merges.
      let body = input.markdown;
      if (
        input.expectedRev !== undefined &&
        input.expectedRev !== currentRev &&
        !bodyStillMatches
      ) {
        const merged = mergeConcurrentTicks(
          parsed,
          input.expectedMarkdown,
          input.markdown,
        );
        if (!merged.ok) throw new RevConflictError(currentRev, input.expectedRev);
        body = merged.merged;
      }
      const fresh = parsed.meta;
      e.meta = {
        ...fresh,
        id: fresh.id || e.meta.id,
        title: fresh.title || e.meta.title,
        order: fresh.order || e.meta.order,
        created: fresh.created || e.meta.created,
        updated: fresh.updated || e.meta.updated,
      } as PageMeta;
      const bodyChanged = canonicalPageMarkdown(body) !== parsed.markdown;
      // Same rule as writePage: an unchanged body is not an edit.
      if (!bodyChanged) {
        return { meta: e.meta, markdown: parsed.markdown, rev: currentRev };
      }
      // A link scheme the owner's editor would put on a live anchor is
      // refused here, where the visitor's text still has somewhere to go
      // back to. Refused rather than stripped: a silent rewrite would hand
      // the visitor a body they did not write and leave their draft out of
      // step with the file, which is a conflict loop rather than a message.
      // Same held rule as the references below.
      const unsafeLink = unsafeLinkDestination(
        body,
        linkDestinations(parsed.markdown),
      );
      if (unsafeLink !== null) throw new ShareLinkSchemeError(unsafeLink);
      // And a subresource on another origin, for the same reason one step
      // further on. The /share policy blocks those for other visitors, but the
      // owner reads this body in their own editor and in the history preview,
      // neither of which carries that policy, and a policy there would break
      // the owner's own remote media. A visitor has no need for one: uploading
      // is the supported path and an upload is same-origin.
      const remote = remoteMediaReference(
        body,
        remoteMediaReferences(parsed.markdown),
      );
      if (remote !== null) throw new ShareRemoteMediaError(remote);
      // The reference diff runs inside this critical section, against the
      // body just read from index.md, never against the visitor's
      // expectedMarkdown, which the rev rule above ignores when the rev
      // matches. A reference the page already holds is not the visitor's
      // to introduce and passes; a new one passes only if the index grants
      // it to this root.
      const { scope, built } = await this.scopedAttachmentIndexUnlocked(
        input.rootId,
        input.targetId,
      );
      const held = referencedAttachmentNames(parsed.markdown);
      // The subtree walk, computed once and only if a name gets this far.
      // Introducing a reference is the rare path: typing text introduces
      // nothing, and a body that only rearranges what it already holds
      // introduces nothing either.
      let liveNames: ReadonlySet<string> | null = null;
      for (const name of referencedAttachmentNames(body)) {
        if (held.has(name)) continue;
        if (!attachmentGrantsRoot(scope, name, input.rootId)) {
          throw new ShareAttachmentScopeError(name);
        }
        // An index entry is not by itself a grant. A baseline entry says the
        // subtree showed this file when the walk ran; the owner may have moved
        // the page that showed it out since, and a visitor who saw it then
        // must not be able to put it back on the link. The live question
        // cannot darken a page that shows the file, by construction: the page
        // holding it is the thing the walk looks for. An upload's home root is
        // exempt, because nothing shows those bytes yet and the visitor is the
        // one who put them there.
        if (rootOwnsUpload(scope, name, input.rootId)) continue;
        liveNames ??= new Set(
          await this.subtreeAttachmentNamesUnlocked(input.rootId),
        );
        if (!liveNames.has(name)) throw new ShareAttachmentScopeError(name);
      }
      if (built) await writeAttachmentScope(this.root, scope);
      e.meta.updated = now();
      e.meta.updatedBy = "visitor";
      e.meta.updatedByName = input.visitorName;
      delete e.meta.structureWriteBarrier;
      const content = serializeLivePage(e.meta, body);
      await atomicWrite(indexPath, content);
      // A visitor's write may flip a linked task's `done` and may detach a task
      // whose line they deleted. It may do nothing else: no task is created,
      // scheduled, categorised or deleted on this path. After the page write,
      // for the same reason the owner's is.
      await this.reconcilePageTasksUnlocked(input.targetId, body, input.src);
      scheduleCommit(this.root);
      const rev = hashRev(content);
      emitStore({ type: "write", id: input.targetId, rev, src: input.src });
      return { meta: e.meta, markdown: body.trimEnd(), rev };
    });
  }

  /** A link visitor's new subpage. It inherits the share by construction and
   *  carries no share key of its own: descendant sharing metadata is ignored
   *  by resolveShareAccess, so writing one would be a second source of truth. */
  async createSharedSubpage(input: {
    rootId: string;
    parentId: string;
    shareVersion: number;
    title: string;
    visitorName: string;
    src?: string;
  }): Promise<PageMeta> {
    return this.mutate(() => this.withGitSnapshotBarrier(async () => {
      await this.assertSharedWriteAuthorityUnlocked(
        input.rootId,
        input.parentId,
        input.shareVersion,
      );
      const parent = this.get(input.parentId);
      if (parent.meta.collection) denyShareWrite();
      const live = [...this.index.values()].filter(
        (entry) =>
          entry.meta.id !== input.rootId &&
          this.isWithinSubtree(input.rootId, entry.meta.id) &&
          !this.isDeleted(entry.meta.id),
      ).length;
      if (live >= MAX_SHARE_SUBTREE_PAGES) throw new ShareSubtreeFullError();
      const slug = slugify(input.title);
      const dir = await uniqueDir(
        parent.dir,
        slug,
        this.appReservesChildDir(input.parentId, slug),
      );
      const last = this.siblings(input.parentId).at(-1);
      const meta: PageMeta = {
        id: nanoid(),
        title: input.title,
        order: generateKeyBetween(last ? last.meta.order : null, null),
        created: now(),
        updated: now(),
        updatedBy: "visitor",
        updatedByName: input.visitorName,
      };
      const parentEdit = await this.parentChildLinkEditUnlocked(input.parentId, meta);
      await atomicWrite(path.join(dir, "index.md"), serializeLivePage(meta, ""));
      this.index.set(meta.id, { dir, parentId: input.parentId, meta });
      await this.saveChildLinkEditUnlocked(parentEdit, "visitor", input.visitorName);
      scheduleCommit(this.root);
      emitStore({ type: "create", id: meta.id, src: input.src });
      return meta;
    }));
  }

  /** A link visitor's upload. Nothing is relaxed: the same size cap, the same
   *  blocked MIME list, the same magic-byte checks, the same content-addressed
   *  name and the same extension canonicalisation as the owner's route. */
  async saveSharedAttachment(input: {
    rootId: string;
    targetId: string;
    shareVersion: number;
    file: AttachmentInput;
    src?: string;
  }): Promise<SavedAttachment> {
    return this.mutate(async () => {
      await this.assertSharedWriteAuthorityUnlocked(
        input.rootId,
        input.targetId,
        input.shareVersion,
      );
      let { scope, built } = await this.scopedAttachmentIndexUnlocked(
        input.rootId,
        input.targetId,
      );
      // Bytes the folder already holds are not an upload. The save below will
      // write nothing for them, so the quota has nothing to weigh and nothing
      // to refuse: asking first is what keeps a full root from turning down a
      // picture it is already showing.
      const held = await this.attachmentIsHeldUnlocked(input.file).catch(
        rethrowSharedAttachmentFailure,
      );
      // Checked before a byte is written: the quota is about what lands on
      // the disk and in git history, not about what was attempted.
      const overQuota = (index: AttachmentScope) =>
        rootUploadBytes(index, input.rootId) + input.file.data.byteLength >
        SHARE_ROOT_UPLOAD_BYTES;
      if (!held && overQuota(scope)) {
        // The sweep used to run only on an owner purge and on empty-trash, so
        // a visitor who uploaded and then closed the tab left bytes charged
        // against the root with nothing referencing them, and no visitor
        // action and no owner action short of purging some other page could
        // clear them. A root could reach a permanent 413. The request that
        // the quota refuses is the one with a reason to pay for the walk.
        if (built) {
          await writeAttachmentScope(this.root, scope);
          built = false;
        }
        if (await this.reclaimAbandonedUploadsUnlocked()) {
          scope = await readAttachmentScope(this.root);
        }
        if (overQuota(scope)) throw new ShareUploadQuotaError();
      }
      const { saved, wrote } = await this.saveAttachmentUnlocked(
        input.file,
        input.src,
      ).catch(rethrowSharedAttachmentFailure);
      const name = localAttachmentName(saved.url);
      const next = name
        ? recordUpload(
            scope,
            name,
            input.rootId,
            // What the save reports, not what the probe above saw: the sweep
            // the gate may have run can have removed the file between them, and
            // a root is charged for bytes exactly when they land.
            wrote ? saved.size : 0,
            new Date().toISOString(),
          )
        : scope;
      if (next !== scope || built) {
        // The bytes are on the disk by now. A ledger write that fails after
        // them must not answer 500 for an upload that landed: the client
        // retries and lands a second copy, and the first sits unreferenced
        // against the same quota until a sweep. Report what happened, leave
        // the cause in the log where the owner can act on it, and let the
        // next write to this root read the ledger again. The cost of failing
        // this way is that the file is ungranted until then, so naming it is
        // a 422 rather than a broken picture.
        await writeAttachmentScope(this.root, next).catch((error: unknown) => {
          console.error(
            `[brain/store] attachment scope index write failed after the upload ${saved.name} landed:`,
            error,
          );
        });
      }
      return saved;
    });
  }

  /** The sweep, at most once every SHARE_UPLOAD_RECLAIM_INTERVAL_MS, for a
   *  root whose quota is full. It reads one index.md per page, so it cannot
   *  run on every refusal; and the sweep's own 24 h grace means a second run
   *  a minute later would find exactly what the first one did. Returns
   *  whether anything came back. Caller owns mutate(). */
  private async reclaimAbandonedUploadsUnlocked(): Promise<boolean> {
    const at = Date.now();
    if (at - this.lastUploadReclaimAt < SHARE_UPLOAD_RECLAIM_INTERVAL_MS) {
      return false;
    }
    this.lastUploadReclaimAt = at;
    return (await this.sweepUnreferencedAttachmentsUnlocked()) > 0;
  }

  /** Read one exact private attachment for an owner-requested portable export.
   * The final component is never followed, and identity is rechecked after the
   * bounded read so a path swap cannot smuggle different bytes into a backup. */
  async readPortableAttachment(name: string): Promise<Uint8Array> {
    if (localAttachmentName(`/_attachments-v2/${name}`) !== name) {
      throw new Error("portable export attachment name is invalid");
    }
    const read = await this.readAttachmentFile(name, MAX_ATTACHMENT_BYTES);
    if (read.ok) return read.data;
    if (read.why === "changed") {
      throw new Error(`portable export attachment changed while reading: ${name}`);
    }
    throw new Error(`portable export attachment is missing or too large: ${name}`);
  }

  /** One attachment's bytes by its own name, for a caller that has already
   *  decided the page naming it may hand the file over. A read, so it takes
   *  no `mutate()`: the writer's queue is for writes.
   *
   *  The name is matched against the same pattern the media route uses, and
   *  the joined path goes through `assertInRoot`, so a caller cannot hand in
   *  a traversal and cannot reach outside the attachments directory. A name
   *  this folder cannot address reads as missing rather than as an error,
   *  because the caller can act on neither.
   *
   *  `maxBytes` is the caller's own remaining budget. A file above it is
   *  answered off its size, before a buffer that size is allocated, so a
   *  caller collecting several files never holds more than the total it
   *  allows. */
  async readAttachment(
    name: string,
    maxBytes: number,
  ): Promise<ReadAttachmentResult> {
    if (localAttachmentName(`/_attachments-v2/${name}`) !== name) {
      return { kind: "missing" };
    }
    const budget =
      Number.isSafeInteger(maxBytes) && maxBytes > 0
        ? Math.min(maxBytes, MAX_ATTACHMENT_BYTES)
        : 0;
    const read = await this.readAttachmentFile(name, budget);
    if (read.ok) {
      return {
        kind: "file",
        name,
        mimeType: attachmentMimeTypeForName(name),
        data: read.data,
      };
    }
    if (read.why === "changed") {
      throw new Error(`attachment changed while reading: ${name}`);
    }
    return { kind: read.why };
  }

  /** The bytes of one file in the attachments directory: opened without
   *  following its final component, read whole against a caller's ceiling,
   *  and its identity rechecked afterwards so a path swap cannot smuggle
   *  different bytes past the size that was measured. One copy of that dance
   *  for the portable export and the read leaf above, which differ only in
   *  how they word what went wrong. Both have matched the name first. */
  private async readAttachmentFile(
    name: string,
    maxBytes: number,
  ): Promise<
    | { ok: true; data: Uint8Array }
    | { ok: false; why: "missing" | "too_large" | "changed" }
  > {
    const directory = assertInRoot(
      this.root,
      path.join(/* turbopackIgnore: true */ this.root, "_attachments"),
    );
    const file = assertInRoot(directory, path.join(directory, name));
    // A notes folder nothing has been uploaded into holds no attachments
    // directory at all, which is one more way for the file not to be there.
    const directoryIdentity = await assertRealDirectory(directory).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return null;
        throw error;
      },
    );
    if (directoryIdentity === null) return { ok: false, why: "missing" };
    const opened = await openRegularFileNoFollow(file);
    if (
      !opened ||
      !Number.isSafeInteger(opened.stat.size) ||
      opened.stat.size < 0
    ) {
      await opened?.handle.close().catch(() => undefined);
      return { ok: false, why: "missing" };
    }
    if (opened.stat.size > maxBytes) {
      await opened.handle.close().catch(() => undefined);
      return { ok: false, why: "too_large" };
    }
    try {
      const bytes = Buffer.alloc(opened.stat.size);
      let offset = 0;
      while (offset < bytes.byteLength) {
        const { bytesRead } = await opened.handle.read(
          bytes,
          offset,
          bytes.byteLength - offset,
          offset,
        );
        if (bytesRead === 0) return { ok: false, why: "changed" };
        offset += bytesRead;
      }
      const probe = Buffer.alloc(1);
      const extra = await opened.handle.read(probe, 0, 1, offset);
      const final = await opened.handle.stat();
      if (
        extra.bytesRead !== 0 ||
        !sameFileVersion(opened.stat, final) ||
        !(await pathStillReferencesRegularFile(file, opened.stat))
      ) {
        return { ok: false, why: "changed" };
      }
      await assertRealDirectory(directory, directoryIdentity);
      return { ok: true, data: new Uint8Array(bytes) };
    } finally {
      await opened.handle.close();
    }
  }

  /** The dry-run import path uses the same MIME and signature policy as the
   * eventual Store write, without creating a file. */
  validatePortableAttachment(input: AttachmentInput): string {
    return validateAttachment(input);
  }

  /** Import uploads are accepted only while the caller owns the matching page
   *  reservation. This keeps the MCP surface from becoming a generic blob
   *  endpoint and keeps every filesystem write inside Store's one-writer lock. */
  async saveNotionAttachment(
    notionIdInput: string,
    sourceHashInput: string,
    reservationToken: string,
    input: NotionAttachmentInput,
    src?: string,
  ): Promise<SavedAttachment> {
    return this.mutate(async () => {
      const notionId = normalizeNotionId(notionIdInput);
      const sourceHash = normalizeSourceHash(sourceHashInput);
      const entry = this.notionEntry(notionId);
      if (!entry) {
        throw new NotionImportConflictError(
          "reservation_mismatch",
          `notion reservation does not match: ${notionId}`,
        );
      }
      await this.renewNotionReservation(
        entry,
        sourceHash,
        reservationToken,
        src,
      );
      const saved = await this.stageNotionAttachment(
        reservationToken,
        input,
      ).catch(rethrowStagingFailure);
      return saved;
    });
  }

  /** Hash the exact staged bytes under a live reservation. This is intentionally
   * narrower than a generic attachment read endpoint: callers must own the
   * matching page reservation and can address only a content-addressed v2 URL. */
  async verifyNotionAttachment(
    input: VerifyNotionAttachmentInput,
  ): Promise<VerifiedNotionAttachment> {
    const notionId = normalizeNotionId(input.notionId);
    const sourceHash = normalizeSourceHash(input.sourceHash);
    const reservationToken = normalizeReservationToken(input.reservationToken);
    const entry = this.notionEntry(notionId);
    if (!entry) {
      throw new NotionImportConflictError(
        "reservation_mismatch",
        `notion reservation does not match: ${notionId}`,
      );
    }
    const raw = await fs.readFile(
      assertInRoot(this.root, path.join(entry.dir, "index.md")),
      "utf8",
    );
    const loadedMeta = parsePage(raw).meta;
    if (
      loadedMeta.notionImportHash !== sourceHash ||
      loadedMeta.notionImportToken !== reservationToken
    ) {
      throw new NotionImportConflictError(
        "reservation_mismatch",
        `notion reservation does not match: ${notionId}`,
      );
    }
    const match = /^\/_attachments-v2\/([a-f0-9]{64}\.[A-Za-z0-9_-]{1,32})$/.exec(
      input.url,
    );
    if (!match) {
      throw new NotionImportConflictError(
        "missing_attachment",
        "notion verification requires an exact content-addressed v2 URL",
      );
    }
    const expectedSha256 = match[1].split(".", 1)[0];
    const stageDir = this.notionStageDir(reservationToken);
    const stageIdentity = await assertPrivateOwnedDirectory(stageDir).catch(
      rethrowStagingFailure,
    );
    const file = assertInRoot(
      stageDir,
      path.join(stageDir, match[1]),
    );
    const digest = await regularFileDigestNoFollow(file).catch(
      rethrowStagingFailure,
    );
    if (!digest) {
      throw new NotionImportConflictError(
        "missing_attachment",
        "notion staged attachment is not a regular file",
      );
    }
    if (digest.sha256 !== expectedSha256) {
      throw new NotionImportConflictError(
        "missing_attachment",
        "notion staged attachment failed byte hash verification",
      );
    }
    await assertPrivateOwnedDirectory(stageDir, stageIdentity).catch(
      rethrowStagingFailure,
    );
    return { url: input.url, size: digest.size, sha256: digest.sha256 };
  }

  /** Read back a finalized imported attachment from the permanent store. The
   * page must still match its tracked body/meta/hierarchy baseline, and the
   * exact v2 URL must be an actual Markdown destination or the tracked cover. */
  async verifyFinalizedNotionAttachment(
    input: VerifyFinalizedNotionAttachmentInput,
  ): Promise<VerifiedNotionAttachment> {
    const notionId = normalizeNotionId(input.notionId);
    const sourceHash = normalizeSourceHash(input.sourceHash);
    const conversionHash = normalizeSourceHash(input.conversionHash);
    const entry = this.notionEntry(notionId);
    if (!entry) throw new NotFoundError(notionId);
    if (this.isDeleted(entry.meta.id)) {
      throw new NotionImportConflictError(
        "page_deleted",
        `notion page is in trash: ${notionId}`,
      );
    }
    const raw = await fs.readFile(
      assertInRoot(this.root, path.join(entry.dir, "index.md")),
      "utf8",
    );
    const current = parsePage(raw);
    const loadedMeta = {
      ...current.meta,
      id: current.meta.id || entry.meta.id,
      title: current.meta.title || entry.meta.title,
      order: current.meta.order || entry.meta.order,
      created: current.meta.created || entry.meta.created,
      updated: current.meta.updated || entry.meta.updated,
    } as PageMeta;
    const targetIntact = Boolean(
      !loadedMeta.notionImportHash &&
        loadedMeta.notionSourceHash === sourceHash &&
        loadedMeta.notionConversionHash === conversionHash &&
        loadedMeta.notionTargetRev &&
        notionImportBaseRev(loadedMeta, current.markdown) ===
          loadedMeta.notionTargetRev &&
        loadedMeta.notionTargetParentId !== undefined &&
        loadedMeta.notionTargetBeforeId !== undefined &&
        loadedMeta.notionTargetOrder &&
        entry.parentId === loadedMeta.notionTargetParentId &&
        this.beforeIdFor(entry) === loadedMeta.notionTargetBeforeId &&
        loadedMeta.order === loadedMeta.notionTargetOrder,
    );
    if (!targetIntact) {
      throw new NotionImportConflictError(
        "source_changed",
        `finalized notion target has drifted: ${entry.meta.id}`,
      );
    }
    const match = /^\/_attachments-v2\/([a-f0-9]{64}\.[A-Za-z0-9_-]{1,32})$/.exec(
      input.url,
    );
    if (!match) {
      throw new NotionImportConflictError(
        "missing_attachment",
        "finalized notion verification requires an exact content-addressed v2 URL",
      );
    }
    if (
      loadedMeta.cover !== input.url &&
      !referencedAttachmentUrls(current.markdown).has(input.url)
    ) {
      throw new NotionImportConflictError(
        "attachment_not_owned",
        "attachment URL is not owned by the finalized notion page",
      );
    }
    const expectedSha256 = match[1].split(".", 1)[0];
    const file = assertInRoot(
      this.root,
      path.join(this.root, "_attachments", match[1]),
    );
    const attachmentDir = assertInRoot(
      this.root,
      path.join(this.root, "_attachments"),
    );
    const attachmentIdentity = await assertRealDirectory(
      attachmentDir,
    ).catch(rethrowAttachmentStoreFailure);
    const digest = await regularFileDigestNoFollow(file).catch(
      rethrowAttachmentStoreFailure,
    );
    if (!digest) {
      throw new NotionImportConflictError(
        "missing_attachment",
        "finalized notion attachment is not a regular file",
      );
    }
    if (digest.sha256 !== expectedSha256) {
      throw new NotionImportConflictError(
        "missing_attachment",
        "finalized notion attachment failed byte hash verification",
      );
    }
    await assertRealDirectory(attachmentDir, attachmentIdentity).catch(
      rethrowAttachmentStoreFailure,
    );
    return { url: input.url, size: digest.size, sha256: digest.sha256 };
  }

  /** THE FILE IS NAMED BY ITS OWN BYTES.
   *
   *  `sha256(bytes) + extension`, the way `stageNotionAttachment` has always
   *  named a Notion download. A fresh `nanoid(12)` per call meant the same
   *  mail attachment saved twice left two files, two urls and therefore two
   *  Markdown lines, so the line guard in `save_mail_attachment` could never
   *  match and the tool could not honestly call itself idempotent. It also
   *  meant the notes folder kept N copies of one picture, whoever uploaded it.
   *
   *  Files saved under the old names keep working: nothing reads a name for
   *  its shape, `localAttachmentName` admits both, and no migration is needed.
   *
   *  Caller owns mutate(). */
  private async saveAttachmentUnlocked(
    input: AttachmentInput,
    src?: string,
  ): Promise<{ saved: SavedAttachment; wrote: boolean }> {
    const { mimeType, displayName, contentHash, savedName, dir, file } =
      this.prepareAttachment(input);
    const identity = await ensureRealDirectory(dir);
    const saved: SavedAttachment = {
      url: `/_attachments-v2/${savedName}`,
      name: displayName,
      size: input.data.byteLength,
      type: mimeType,
    };
    // A file already under this name holds these bytes, so there is nothing to
    // write and nothing for the notes history to say. Skipping the write is
    // what keeps a second save from renaming a fresh copy over a file other
    // pages are reading, and skipping the commit is what keeps it from asking
    // for a snapshot of an unchanged folder. A file whose digest does not
    // match its own name is corruption rather than a second version of it, and
    // the write below is the repair.
    const existing = await regularFileDigestNoFollow(file);
    if (existing?.sha256 === contentHash) {
      // THE GRACE RESTARTS EVEN THOUGH NOTHING IS WRITTEN.
      //
      // The sweep collects an unreferenced file 24 hours after its mtime, and
      // under the old naming every save minted a brand new file with a brand
      // new 24 hours. Leaving the stamp alone would hand a caller a url whose
      // grace had already run out, and the next purge, empty-trash or
      // quota-full sweep would delete the file between that answer and the line
      // that names it. The bytes do not change, so the inode does not and the
      // notes history has nothing to say: only the clock moves.
      const now = new Date();
      await fs.utimes(file, now, now);
      await assertRealDirectory(dir, identity);
      return { saved, wrote: false };
    }
    await atomicWrite(file, input.data);
    await assertRealDirectory(dir, identity);
    scheduleCommit(this.root);
    // Existing event vocabulary is intentionally reused: clients refresh
    // their tree, while no open page id can match this generated filename.
    emitStore({ type: "write", id: savedName, src });
    return { saved, wrote: true };
  }

  /** The name these bytes take and the path they take it at: the validation,
   *  the extension rule, the digest and the path jail, with nothing written and
   *  nothing read. */
  private prepareAttachment(input: AttachmentInput): {
    mimeType: string;
    displayName: string;
    contentHash: string;
    savedName: string;
    dir: string;
    file: string;
  } {
    const mimeType = validateAttachment(input);
    const displayName = normalizeAttachmentDisplayName(input.originalName);
    const extension = canonicalAttachmentExtension(displayName, mimeType);
    const contentHash = createHash("sha256").update(input.data).digest("hex");
    const savedName = `${contentHash}${extension}`;
    const dir = assertInRoot(
      this.root,
      path.join(/* turbopackIgnore: true */ this.root, "_attachments"),
    );
    const file = assertInRoot(
      this.root,
      path.join(/* turbopackIgnore: true */ dir, savedName),
    );
    return { mimeType, displayName, contentHash, savedName, dir, file };
  }

  /** Whether the folder already holds exactly these bytes under their own name,
   *  so a save of them would write nothing.
   *
   *  `saveSharedAttachment` asks before its quota gate, because bytes that are
   *  already there cost the folder nothing: they must neither be refused for
   *  want of room nor charged against it. The directory is proven real before
   *  anything under it is opened, the same order the write takes, so a
   *  symlinked `_attachments` cannot turn this into a read outside the notes
   *  folder. A folder with nothing in it yet holds nothing.
   *
   *  This is a read, and the sweep the quota gate may run can remove the file
   *  it saw, which is why the charge is decided by what the save reports rather
   *  than by this. Caller owns mutate(). */
  private async attachmentIsHeldUnlocked(
    input: AttachmentInput,
  ): Promise<boolean> {
    const { contentHash, dir, file } = this.prepareAttachment(input);
    const identity = await assertRealDirectory(dir).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return null;
        throw error;
      },
    );
    if (identity === null) return false;
    const existing = await regularFileDigestNoFollow(file);
    await assertRealDirectory(dir, identity);
    return existing?.sha256 === contentHash;
  }

  async renamePage(id: string, title: string): Promise<PageMeta> {
    return this.updateMeta(id, { title });
  }

  /** Copy a single page (not its children) as a sibling; fresh id, no share/notion. */
  async duplicatePage(id: string): Promise<PageMeta> {
    const e = this.get(id);
    const src = await this.readPage(id);
    const meta = await this.createPage(e.parentId, `${e.meta.title} (copy)`, {
      markdown: src.markdown,
      icon: e.meta.icon,
      cover: e.meta.cover,
      font: e.meta.font,
      smallText: e.meta.smallText,
      fullWidth: e.meta.fullWidth,
      by: "me",
    });
    return meta;
  }

  async updateMeta(
    id: string,
    patch: {
      title?: string;
      icon?: string;
      cover?: string;
      public?: boolean;
      sharePass?: string | null;
      shareExpiresAt?: string | null;
      category?: string;
      pinned?: boolean;
      status?: string;
      view?: "board" | "sections" | null;
      font?: PageMeta["font"] | null;
      smallText?: boolean;
      fullWidth?: boolean;
      sections?: string[];
      tags?: string[];
      stickers?: import("./types").Sticker[];
      expected?: MetadataExpected;
      by?: "me" | "claude";
      src?: string;
    },
  ): Promise<PageMeta> {
    return this.mutate(async () => {
      const e = this.get(id);
      const conflicts = Object.entries(patch.expected ?? {})
        .filter(([field, expected]) =>
          !metadataValuesEqual(
            metadataValue(e.meta, field as keyof MetadataExpected),
            expected,
          ),
        )
        .map(([field]) => field);
      if (conflicts.length) throw new MetadataConflictError(conflicts);
      const before = JSON.stringify(e.meta);
      const nextPublic =
        patch.public === undefined ? e.meta.public : patch.public || undefined;
      const nextSharePass =
        patch.sharePass === undefined
          ? e.meta.sharePass
          : patch.sharePass || undefined;
      const nextShareExpiresAt =
        patch.shareExpiresAt === undefined
          ? e.meta.shareExpiresAt
          : patch.shareExpiresAt || undefined;
      // An edit grant is a capability, not a stored credential: the legacy
      // `{"public": false}` revoke takes it away and does not hand it back on
      // the next enable.
      const nextShareEdit =
        patch.public === false ? undefined : e.meta.shareEdit;
      const rotateShare =
        nextPublic !== e.meta.public ||
        nextSharePass !== e.meta.sharePass ||
        nextShareExpiresAt !== e.meta.shareExpiresAt ||
        nextShareEdit !== e.meta.shareEdit;
      // The legacy enable, which has no overlap guard of its own, so this is
      // the path by which a page becomes a link with a scoped root already
      // inside it. Same rule as configureShare: take the baseline before the
      // flag lands.
      if (nextPublic === true && e.meta.public !== true) {
        await this.scopeNewShareRootUnlocked(id);
      }
      if (patch.title !== undefined) e.meta.title = patch.title;
      if (patch.icon !== undefined) e.meta.icon = patch.icon || undefined;
      if (patch.cover !== undefined) e.meta.cover = patch.cover || undefined;
      if (patch.public !== undefined) e.meta.public = patch.public || undefined;
      if (patch.sharePass !== undefined)
        e.meta.sharePass = patch.sharePass || undefined;
      if (patch.shareExpiresAt !== undefined)
        e.meta.shareExpiresAt = patch.shareExpiresAt || undefined;
      e.meta.shareEdit = nextShareEdit;
      if (rotateShare)
        e.meta.shareVersion = (e.meta.shareVersion ?? 0) + 1;
      if (patch.category !== undefined)
        e.meta.category = patch.category || undefined;
      if (patch.pinned !== undefined) e.meta.pinned = patch.pinned || undefined;
      if (patch.status !== undefined) e.meta.status = patch.status || undefined;
      if (patch.view !== undefined) e.meta.view = patch.view || undefined;
      if (patch.font !== undefined)
        e.meta.font = patch.font || undefined;
      if (patch.smallText !== undefined)
        e.meta.smallText = patch.smallText || undefined;
      if (patch.fullWidth !== undefined)
        e.meta.fullWidth = patch.fullWidth || undefined;
      if (patch.sections !== undefined)
        e.meta.sections = patch.sections.length ? patch.sections : undefined;
      if (patch.tags !== undefined)
        e.meta.tags = patch.tags.length ? patch.tags : undefined;
      if (patch.stickers !== undefined)
        e.meta.stickers = patch.stickers.length ? patch.stickers : undefined;
      // A patch that changes nothing is not an edit: skip the `updated` stamp,
      // the disk write, the event, and the Git commit.
      if (JSON.stringify(e.meta) === before) return e.meta;
      if (patch.by) e.meta.updatedBy = patch.by;
      e.meta.updated = now();
      await this.persist(e);
      // The legacy revoke ends the same links configureShare's does, the
      // folded ones included. Leaving their pointers on this root would mean a
      // later share of it silently answering addresses the owner has already
      // turned off once.
      if (patch.public === false) {
        await this.releaseFoldedGrantsUnlocked(id, patch.src);
      }
      scheduleCommit(this.root);
      emitStore({ type: "meta", id, src: patch.src });
      return e.meta;
    });
  }

  /** Atomically establishes or revokes root-owned share authority. Enabling
   * requires the exact disclosure token shown to the owner; password, expiry,
   * and public visibility are persisted together so no unprotected public gap
   * can exist. Revocation deliberately does not depend on subtree shape. */
  async configureShare(
    id: string,
    input:
      | {
          enabled: true;
          expectedScopeToken: string;
          /** Required and explicitly boolean on every enable. Never preserved
           *  from a previous value: see the comment on nextShareEdit below. */
          canEdit: boolean;
          /** undefined preserves the disabled root's existing credential. */
          sharePass?: string | null;
          /** undefined preserves the disabled root's existing deadline. */
          shareExpiresAt?: string | null;
          src?: string;
        }
      | {
          enabled: false;
          src?: string;
        },
  ): Promise<void> {
    return this.mutate(async () => {
      if (input.enabled && typeof input.canEdit !== "boolean") {
        throw new Error("share enable requires an explicit canEdit");
      }
      if (input.enabled && input.canEdit && !this.publicOrigin) {
        throw new ShareEditOriginError();
      }
      const before = this.shareScopeSnapshot(id);
      if (
        input.enabled &&
        input.expectedScopeToken !== before.scopeToken
      ) {
        throw new ShareScopeConflictError(before);
      }
      const entry = this.get(id);
      if (
        input.enabled &&
        !entry.meta.public &&
        before.overlappingRoots.length > 0
      ) {
        throw new ShareScopeConflictError(before);
      }
      const nextPublic = input.enabled ? true : undefined;
      const nextSharePass = input.enabled
        ? input.sharePass === undefined
          ? entry.meta.sharePass
          : input.sharePass || undefined
        : entry.meta.sharePass;
      const nextShareExpiresAt = input.enabled
        ? input.shareExpiresAt === undefined
          ? entry.meta.shareExpiresAt
          : input.shareExpiresAt || undefined
        : entry.meta.shareExpiresAt;
      // Disable clears it, unlike sharePass and shareExpiresAt above.
      const nextShareEdit = input.enabled
        ? input.canEdit || undefined
        : undefined;
      const rotateShare =
        nextPublic !== entry.meta.public ||
        nextSharePass !== entry.meta.sharePass ||
        nextShareExpiresAt !== entry.meta.shareExpiresAt ||
        nextShareEdit !== entry.meta.shareEdit;
      // Before the flag lands, so the snapshot is what the subtree showed
      // while nobody could hold this link. Skipped, at the cost of one small
      // file read, unless a scoped root already sits inside this one.
      if (input.enabled && !entry.meta.public) {
        await this.scopeNewShareRootUnlocked(id);
      }
      entry.meta.public = nextPublic;
      entry.meta.sharePass = nextSharePass;
      entry.meta.shareExpiresAt = nextShareExpiresAt;
      entry.meta.shareEdit = nextShareEdit;
      if (rotateShare) {
        entry.meta.shareVersion = (entry.meta.shareVersion ?? 0) + 1;
      }
      entry.meta.updatedBy = "me";
      entry.meta.updated = now();
      await this.persist(entry);
      // A revoke ends every link this root answers for, the folded ones
      // included: a page whose own grant was absorbed here goes back to being
      // private, and its old address stops resolving with the rest.
      if (!input.enabled) await this.releaseFoldedGrantsUnlocked(id, input.src);
      scheduleCommit(this.root);
      emitStore({ type: "meta", id, src: input.src });
    });
  }

  /** Share the parent instead: one grant for the whole subtree, made out of
   *  the nested ones already inside it. The owner reached a dead end here —
   *  every nested grant had to be revoked by hand first, and each revoke broke
   *  a link somebody was holding. So this takes them all in one mutation: the
   *  parent becomes the root, each nested page stops being one, and the pages
   *  whose links are still alive record which root absorbed them, so those
   *  links go on opening inside the new one.
   *
   *  What it will not do: answer for an ancestor's grant (that root is already
   *  the authority and the page is already inside its link), or take away a
   *  gate a live nested link carries — a password, or a deadline — by folding
   *  it under a parent that has none. The owner lifts that gate where it
   *  stands, on the link that carries it. Both come back as the scope conflict
   *  the enable path uses, with the fresh disclosure, so a caller shows the
   *  truth rather than an error of its own.
   *
   *  The new root's settings come off the grants being absorbed and from
   *  nowhere else. `shareEdit` is inherited the safe way round for the reader
   *  who already holds a link: on if any absorbed grant had it. The password
   *  and the deadline are CLEARED rather than preserved, unlike every other
   *  field a revoke leaves on a page: `configureShare`'s preservation exists
   *  for an owner re-enabling their own link, and it is the popover's explicit
   *  values that answer for it there. Here it would turn a credential revoked
   *  long ago back on under links that have never seen it, which is the one
   *  way this action can destroy what it promises to keep.
   *
   *  An expired nested grant grants nothing — it is cleared like the rest, so
   *  one authority is left, but it records no pointer and its dead link stays
   *  dead. */
  async absorbNestedShares(
    id: string,
    input: { expectedScopeToken: string; src?: string },
  ): Promise<void> {
    return this.mutate(async () => {
      const before = this.shareScopeSnapshot(id);
      if (input.expectedScopeToken !== before.scopeToken) {
        throw new ShareScopeConflictError(before);
      }
      const entry = this.get(id);
      const nested = before.overlappingRoots.filter(
        (overlap) => overlap.relation === "descendant",
      );
      if (
        entry.meta.public ||
        nested.length === 0 ||
        nested.length !== before.overlappingRoots.length
      ) {
        throw new ShareScopeConflictError(before);
      }
      const live = nested.filter(
        (overlap) => !isShareExpired(overlap.shareExpiresAt ?? undefined),
      );
      // A live grant's deadline is a gate like its password: `live` holds only
      // the unexpired ones, so a deadline on one of them is a date still to
      // come, and folding it away would make a link the owner set to die next
      // week live for good.
      if (
        live.some(
          (overlap) => overlap.shareLocked || overlap.shareExpiresAt !== null,
        )
      ) {
        throw new ShareScopeConflictError(before);
      }
      const canEdit = live.some(
        (overlap) => this.get(overlap.rootId).meta.shareEdit === true,
      );
      if (canEdit && !this.publicOrigin) throw new ShareEditOriginError();
      // Before the flag lands, for the same reason configureShare takes it
      // there: the baseline is what the subtree showed while nobody could
      // hold the parent's link. Every absorbed root is inside this one, so a
      // scoped one among them is exactly the case this walk is for.
      await this.scopeNewShareRootUnlocked(id);
      const stamp = now();
      const folded = new Set(live.map((overlap) => overlap.rootId));
      for (const overlap of nested) {
        const child = this.get(overlap.rootId);
        child.meta.public = undefined;
        child.meta.sharePass = undefined;
        child.meta.shareExpiresAt = undefined;
        child.meta.shareEdit = undefined;
        child.meta.shareVersion = (child.meta.shareVersion ?? 0) + 1;
        child.meta.sharedUnder = folded.has(overlap.rootId) ? id : undefined;
        child.meta.updatedBy = "me";
        child.meta.updated = stamp;
        await this.persist(child);
      }
      entry.meta.public = true;
      entry.meta.sharePass = undefined;
      entry.meta.shareExpiresAt = undefined;
      entry.meta.shareEdit = canEdit || undefined;
      entry.meta.shareVersion = (entry.meta.shareVersion ?? 0) + 1;
      entry.meta.updatedBy = "me";
      entry.meta.updated = stamp;
      await this.persist(entry);
      scheduleCommit(this.root);
      for (const overlap of nested) {
        emitStore({ type: "meta", id: overlap.rootId, src: input.src });
      }
      emitStore({ type: "meta", id, src: input.src });
    });
  }

  /** The pointers this root absorbed, given back. Caller owns mutate(). */
  private async releaseFoldedGrantsUnlocked(
    id: string,
    src?: string,
  ): Promise<void> {
    for (const entry of this.index.values()) {
      if (entry.meta.sharedUnder !== id) continue;
      entry.meta.sharedUnder = undefined;
      entry.meta.updated = now();
      await this.persist(entry);
      emitStore({ type: "meta", id: entry.meta.id, src });
    }
  }

  /** Import-only collection metadata restore. Ordinary UI/MCP mutations keep
   * collection ownership closed; a fully validated portable bundle may restore
   * the existing narrow collection model after all page folders exist. */
  async applyPortableCollectionMeta(
    id: string,
    collectionInput?: unknown,
    rowInput?: unknown,
    src?: string,
  ): Promise<PageMeta> {
    const collection =
      collectionInput === undefined
        ? undefined
        : collectionDefinitionSchema.parse(collectionInput);
    const collectionRow =
      rowInput === undefined ? undefined : collectionRowSchema.parse(rowInput);
    if (collection && collectionRow) {
      throw new Error("a portable page cannot be both a collection and a row");
    }
    return this.mutate(async () => {
      const entry = this.get(id);
      if (collectionRow) {
        const parent = entry.parentId ? this.get(entry.parentId) : null;
        if (
          !parent?.meta.collection ||
          parent.meta.collection.databaseId !== collectionRow.databaseId
        ) {
          throw new Error("portable collection row has an invalid parent");
        }
      }
      if (collection !== undefined) entry.meta.collection = collection;
      if (collectionRow !== undefined) entry.meta.collectionRow = collectionRow;
      entry.meta.updated = now();
      entry.meta.updatedBy = "me";
      await this.persist(entry);
      scheduleCommit(this.root);
      emitStore({ type: "meta", id, src });
      return entry.meta;
    });
  }

  private validateManualMove(id: string, newParentId: string | null): void {
    // Collection membership is imported source metadata, not ordinary page
    // hierarchy. Manual UI/MCP moves must not silently turn a database row
    // into a normal page or place an unrelated page inside a collection.
    // The importer owns the mutation lock and calls movePageUnlocked while
    // applying its validated target metadata, so its placeholder phase stays
    // possible without weakening the public boundary.
    const entry = this.get(id);
    const targetCollection = newParentId
      ? this.get(newParentId).meta.collection
      : undefined;
    if (entry.meta.collectionRow) {
      if (
        !targetCollection ||
        targetCollection.databaseId !== entry.meta.collectionRow.databaseId
      ) {
        throw new Error("collection rows must stay inside their source collection");
      }
    } else if (targetCollection) {
      throw new Error("only source collection rows can be moved into a collection");
    }
  }

  /** Caller owns mutate(). Reject before any move intent or page file is read:
   * a configured public root may not gain a different configured public
   * ancestor. Existing legacy overlap can move within or out of that ancestor.
   * Deadlines are deliberately irrelevant because expired and malformed grants
   * remain configured authority until explicitly revoked. */
  private validateShareRootMove(id: string, newParentId: string | null): void {
    const source = this.get(id);
    if (source.parentId === newParentId || newParentId === null) return;

    const movingPublicRoots = [...this.index.values()]
      .filter(
        (entry) =>
          !!entry.meta.public && this.isWithinSubtree(id, entry.meta.id),
      )
      .map((entry) => ({
        rootId: entry.meta.id,
        existingPublicAncestors: (() => {
          const ids = new Set<string>();
          let ancestorId = entry.parentId;
          while (ancestorId) {
            const ancestor = this.get(ancestorId);
            if (ancestor.meta.public) ids.add(ancestorId);
            ancestorId = ancestor.parentId;
          }
          return ids;
        })(),
      }));
    if (movingPublicRoots.length === 0) return;

    let ancestorId: string | null = newParentId;
    while (ancestorId) {
      const candidateAncestorId = ancestorId;
      const ancestor = this.get(candidateAncestorId);
      if (
        ancestor.meta.public &&
        movingPublicRoots.some(
          ({ rootId, existingPublicAncestors }) =>
            rootId !== candidateAncestorId &&
            !existingPublicAncestors.has(candidateAncestorId),
        )
      ) {
        throw new Error("public share roots cannot overlap");
      }
      ancestorId = ancestor.parentId;
    }
  }

  /** Apply one board gesture as a crash-recoverable multi-page transaction.
   * The durable intent is written before the first page replacement and
   * removed only after every exact after-image is installed. */
  async mutateBoard(input: BoardMutationInput, src?: string): Promise<void> {
    return this.mutate(async () => {
      const board = this.get(input.boardId);
      if (this.isDeleted(input.boardId)) {
        throw new Error("cannot mutate a board in trash");
      }
      if (board.meta.view !== "board") {
        throw new Error("page is not a board");
      }
      const defaultColumns = ["Backlog", "In progress", "Done"];
      const columns = board.meta.sections?.length
        ? [...board.meta.sections]
        : defaultColumns;
      const patches = new Map<string, Partial<PageMeta>>();
      const columnName = (value: string, label: string) => {
        const normalized = value.trim();
        if (
          !normalized ||
          normalized.length > 120 ||
          /[\r\n]/.test(normalized)
        ) {
          throw new Error(`invalid ${label}`);
        }
        return normalized;
      };

      if (input.operation === "move-card") {
        const status = columnName(input.status, "board status");
        if (!columns.includes(status)) {
          throw new Error("target board column does not exist");
        }
        const card = this.get(input.cardId);
        if (card.parentId !== input.boardId || this.isDeleted(input.cardId)) {
          throw new Error("board card is not an active direct child");
        }
        if (input.beforeId === input.cardId) {
          throw new Error("board card cannot be placed before itself");
        }
        if (input.beforeId) {
          const before = this.get(input.beforeId);
          if (
            before.parentId !== input.boardId ||
            this.isDeleted(input.beforeId) ||
            (before.meta.status ?? columns[0]) !== status
          ) {
            throw new Error("before card is not in the target board column");
          }
        }
        patches.set(input.cardId, {
          status,
          order: this.orderForPlacement(
            input.boardId,
            input.beforeId,
            input.cardId,
          ),
        });
      } else if (input.operation === "rename-column") {
        const from = columnName(input.from, "source board column");
        const to = columnName(input.to, "target board column");
        if (!columns.includes(from)) {
          throw new Error("source board column does not exist");
        }
        if (from !== to && columns.includes(to)) {
          throw new Error("target board column already exists");
        }
        if (from === to) return;
        patches.set(input.boardId, {
          sections: columns.map((column) => (column === from ? to : column)),
        });
        for (const child of this.siblings(input.boardId)) {
          if ((child.meta.status ?? columns[0]) === from) {
            patches.set(child.meta.id, { status: to });
          }
        }
      } else {
        const name = columnName(input.name, "board column");
        const fallback = columnName(input.fallback, "fallback board column");
        if (!columns.includes(name)) {
          throw new Error("board column does not exist");
        }
        const rest = columns.filter((column) => column !== name);
        if (rest.length > 0 && !rest.includes(fallback)) {
          throw new Error("fallback board column does not exist");
        }
        if (rest.length === 0 && fallback !== defaultColumns[0]) {
          throw new Error("invalid fallback for the last board column");
        }
        patches.set(input.boardId, {
          sections: rest.length ? rest : undefined,
        });
        for (const child of this.siblings(input.boardId)) {
          if ((child.meta.status ?? columns[0]) === name) {
            patches.set(child.meta.id, { status: fallback });
          }
        }
      }

      const timestamp = now();
      const pages: BoardMutationIntent["pages"] = [];
      for (const [pageId, patch] of patches) {
        const entry = this.get(pageId);
        const indexFile = assertInRoot(
          this.root,
          path.join(entry.dir, "index.md"),
        );
        const beforeRaw = await fs.readFile(indexFile, "utf8");
        const parsed = parsePage(beforeRaw);
        if (parsed.meta.id !== pageId) {
          throw new Error(`board mutation page id mismatch: ${pageId}`);
        }
        const freshMeta = {
          ...entry.meta,
          ...parsed.meta,
          id: pageId,
          title: parsed.meta.title || entry.meta.title,
          order: parsed.meta.order || entry.meta.order,
          created: parsed.meta.created || entry.meta.created,
          updated: parsed.meta.updated || entry.meta.updated,
        } as PageMeta;
        const afterMeta = {
          ...freshMeta,
          ...patch,
          updated: timestamp,
          updatedBy: "me",
        } as PageMeta;
        if (patch.sections === undefined && pageId === input.boardId) {
          delete afterMeta.sections;
        }
        const afterRaw = serializeLivePage(afterMeta, parsed.markdown);
        pages.push({
          pageId,
          indexFile: path.relative(this.root, indexFile),
          beforeRaw,
          beforeRev: hashRev(beforeRaw),
          afterRaw,
          afterRev: hashRev(afterRaw),
        });
      }
      const intent: BoardMutationIntent = {
        version: 1,
        operation: "board",
        boardId: input.boardId,
        pages,
      };
      const releaseGitBarrier = await beginGitSnapshotBarrier(this.root);
      let releaseSafe = false;
      try {
        try {
          await this.writeBoardIntent(intent);
          for (const page of pages) {
            await atomicWrite(
              moveIntentFile(this.root, page.indexFile),
              page.afterRaw,
            );
          }
          await this.clearBoardIntent();
        } catch (operationError) {
          try {
            await fs.stat(this.boardIntentPath());
          } catch (statError) {
            if ((statError as NodeJS.ErrnoException).code === "ENOENT") {
              releaseSafe = true;
              throw operationError;
            }
            throw statError;
          }
          try {
            await this.reconcileBoardIntent();
            const completed = await Promise.all(
              pages.map(async (page) => {
                const current = await fs.readFile(
                  moveIntentFile(this.root, page.indexFile),
                  "utf8",
                );
                return current === page.afterRaw;
              }),
            );
            if (completed.some((value) => !value)) throw operationError;
          } catch (reconcileError) {
            this.mutationPoison = new Error(
              "Store mutations are blocked after board reconciliation failed",
            );
            throw new AggregateError(
              [operationError, reconcileError],
              "board mutation failed and could not be reconciled",
            );
          }
        }

        for (const page of pages) {
          const entry = this.get(page.pageId);
          entry.meta = parsePage(page.afterRaw).meta as PageMeta;
          emitStore({ type: "meta", id: page.pageId, src });
        }
        scheduleCommit(this.root);
        releaseSafe = true;
      } finally {
        if (releaseSafe) releaseGitBarrier();
      }
    });
  }

  async movePage(
    id: string,
    newParentId: string | null,
    beforeId?: string | null,
    src?: string,
    by: "me" | "claude" = "me",
  ): Promise<PageMeta> {
    return (
      await this.movePageWithBodyReport(id, newParentId, beforeId, src, by)
    ).meta;
  }

  /** `movePage` for the callers that have to tell a reader what the move did
   * to the old parent's document. Every other caller keeps the plain-meta
   * signature above. `by` is who asked: a cross-parent move rewrites up to
   * two other pages' bodies, and those pages carry it as their last editor. */
  async movePageWithBodyReport(
    id: string,
    newParentId: string | null,
    beforeId?: string | null,
    src?: string,
    by: "me" | "claude" = "me",
  ): Promise<PageMoveResult> {
    return this.mutate(async () => {
      this.validateManualMove(id, newParentId);
      this.validateShareRootMove(id, newParentId);
      const source = this.get(id);
      if (source.parentId !== newParentId) {
        return this.movePageWithBodyRefsUnlocked(
          id,
          newParentId,
          beforeId ?? null,
          src,
          by,
        );
      }
      // A reorder inside one parent changes no document. Where a page sits
      // among its siblings is the tree's business; the order of blocks in a
      // body is the author's.
      return {
        meta: await this.movePageUnlocked(
          id,
          newParentId,
          beforeId ?? null,
          src,
        ),
        unlinkedFrom: null,
      };
    });
  }

  /** Caller owns mutate(). A manual cross-parent move is one logical operation
   * over as many as three files: the hierarchy, the destination's visible
   * child block, and the old parent's body, which stops listing a page it no
   * longer has. Either all of them remain before the move or all of them
   * finish after it.
   *
   * Only a standalone reference paragraph leaves the old parent. A reference
   * written inside a sentence is prose, not structure, and no move edits a
   * sentence — `removeStandalonePageRefs` cannot match one. */
  private async movePageWithBodyRefsUnlocked(
    id: string,
    newParentId: string | null,
    beforeId: string | null,
    src: string | undefined,
    by: "me" | "claude",
    preserveNotionBaseline = false,
  ): Promise<PageMoveResult> {
    const source = this.get(id);
    const originParentId = source.parentId;

    const destinationPage = newParentId === null ? null : this.get(newParentId);
    const destinationIndex = destinationPage
      ? assertInRoot(this.root, path.join(destinationPage.dir, "index.md"))
      : null;
    const destinationBeforeRaw = destinationIndex
      ? await fs.readFile(destinationIndex, "utf8")
      : null;
    const parsedDestination =
      destinationBeforeRaw === null ? null : parsePage(destinationBeforeRaw);
    // Existing references are user data. A retry or a deliberately duplicated
    // page block must not rewrite or deduplicate the destination body. And a
    // body that links the page anywhere — in a sentence as much as in a row —
    // already has it, so a move does not add a second reference either.
    const writesDestination =
      parsedDestination !== null &&
      acceptsChildPageLinks(parsedDestination.meta) &&
      !source.meta.collectionRow &&
      !source.meta.notionImportToken &&
      !referencedPageIds(parsedDestination.markdown, this.publicOrigin).has(id);

    const originPage = originParentId ? this.get(originParentId) : null;
    const originIndex = originPage
      ? assertInRoot(this.root, path.join(originPage.dir, "index.md"))
      : null;
    const originBeforeRaw = originIndex
      ? await fs.readFile(originIndex, "utf8")
      : null;
    const parsedOrigin =
      originBeforeRaw === null ? null : parsePage(originBeforeRaw);
    const originSweep = parsedOrigin && acceptsChildPageLinks(parsedOrigin.meta) && !source.meta.collectionRow
      ? removeStandalonePageRefs(parsedOrigin.markdown, id, this.publicOrigin)
      : null;
    const writesOrigin = originSweep !== null && originSweep.removed > 0;

    if (!writesDestination && !writesOrigin) {
      return {
        meta: await this.movePageUnlocked(
          id,
          newParentId,
          beforeId,
          src,
        ),
        unlinkedFrom: null,
      };
    }

    const nextOrder = this.orderForPlacement(newParentId, beforeId, id);
    const targetDir = await availableUniqueDir(
      destinationPage ? destinationPage.dir : this.root,
      path.basename(source.dir),
      this.appReservesChildDir(newParentId, path.basename(source.dir)),
    );
    const participantUpdated = [
      source.meta.updated,
      destinationPage?.meta.updated,
      originPage?.meta.updated,
    ]
      .map((value) => (value ? Date.parse(value) : Number.NaN))
      .filter((value) => Number.isFinite(value))
      .map((value) => value + 1);
    const operationUpdated = new Date(
      Math.max(Date.now(), ...participantUpdated),
    ).toISOString();

    const freshMeta = (
      parsed: { meta: Partial<PageMeta>; markdown: string },
      entry: Entry,
      nextMarkdown: string,
    ): PageMeta => {
      const meta = {
        ...parsed.meta,
        id: parsed.meta.id || entry.meta.id,
        title: parsed.meta.title || entry.meta.title,
        order: parsed.meta.order || entry.meta.order,
        created: parsed.meta.created || entry.meta.created,
        updated: operationUpdated,
        updatedBy: by,
      } as PageMeta;
      if (preserveNotionBaseline) {
        extendNotionBodyBaseline(meta, parsed.markdown, nextMarkdown);
      }
      return meta;
    };

    let destinationRef: MoveIntent["destinationPageRef"];
    let nextDestinationMeta: PageMeta | null = null;
    if (writesDestination && destinationPage && destinationIndex) {
      const nextMarkdown = appendStandalonePageRef(
        parsedDestination!.markdown,
        `${source.meta.icon || "📄"} ${source.meta.title}`,
        id,
        this.publicOrigin,
      );
      nextDestinationMeta = freshMeta(parsedDestination!, destinationPage, nextMarkdown);
      const afterRaw = serializeLivePage(nextDestinationMeta, nextMarkdown);
      destinationRef = {
        pageId: newParentId!,
        indexFile: path.relative(this.root, destinationIndex),
        beforeRaw: destinationBeforeRaw!,
        beforeRev: hashRev(destinationBeforeRaw!),
        afterRaw,
        afterRev: hashRev(afterRaw),
      };
    }

    let originRef: MoveIntent["originPageRef"];
    let nextOriginMeta: PageMeta | null = null;
    if (writesOrigin && originPage && originIndex) {
      nextOriginMeta = freshMeta(parsedOrigin!, originPage, originSweep!.markdown);
      const afterRaw = serializeLivePage(nextOriginMeta, originSweep!.markdown);
      originRef = {
        pageId: originParentId!,
        indexFile: path.relative(this.root, originIndex),
        beforeRaw: originBeforeRaw!,
        beforeRev: hashRev(originBeforeRaw!),
        afterRaw,
        afterRev: hashRev(afterRaw),
      };
    }

    const moveIntent: MoveIntent = {
      version: 1,
      pageId: id,
      originalDir: path.relative(this.root, source.dir),
      targetDir: path.relative(this.root, targetDir),
      originalParentId: originParentId,
      targetParentId: newParentId,
      nextOrder,
      updated: operationUpdated,
      ...(originRef ? { originPageRef: originRef } : {}),
      ...(destinationRef ? { destinationPageRef: destinationRef } : {}),
    };

    const releaseGitBarrier = await beginGitSnapshotBarrier(this.root);
    let releaseSafe = false;
    try {
      let moved: PageMeta;
      try {
        await this.writeMoveIntent(moveIntent);
        moved = await this.movePageUnlocked(
          id,
          newParentId,
          beforeId,
          src,
          moveIntent,
        );
        if (destinationRef && destinationIndex) {
          await atomicWrite(destinationIndex, destinationRef.afterRaw);
        }
        if (originRef && originIndex) {
          await atomicWrite(originIndex, originRef.afterRaw);
        }
        await this.clearMoveIntent();
      } catch (operationError) {
        let reconciledSource: Entry;
        try {
          await this.reconcileMoveIntent();
          await this.rebuild();
          reconciledSource = this.get(id);
        } catch (reconcileError) {
          this.mutationPoison = new Error(
            "Store mutations are blocked after move body reconciliation failed",
          );
          throw new AggregateError(
            [operationError, reconcileError],
            "move failed and its page bodies could not be reconciled",
          );
        }

        if (reconciledSource.parentId === newParentId) {
          moved = reconciledSource.meta;
        } else if (reconciledSource.parentId === moveIntent.originalParentId) {
          releaseSafe = true;
          throw operationError;
        } else {
          this.mutationPoison = new Error(
            "Store mutations are blocked by an unknown destination move state",
          );
          throw new AggregateError(
            [
              operationError,
              new Error(
                `page reconciled under unexpected parent: ${String(
                  reconciledSource.parentId,
                )}`,
              ),
            ],
            "move failed with an unknown hierarchy state",
          );
        }
      }

      if (nextDestinationMeta && newParentId) {
        this.get(newParentId).meta = nextDestinationMeta;
      }
      if (nextOriginMeta && originParentId) {
        this.get(originParentId).meta = nextOriginMeta;
      }
      emitStore({ type: "move", id, src });
      if (destinationRef && newParentId) {
        emitStore({
          type: "write",
          id: newParentId,
          rev: destinationRef.afterRev,
        });
      }
      if (originRef && originParentId) {
        emitStore({
          type: "write",
          id: originParentId,
          rev: originRef.afterRev,
        });
      }
      scheduleCommit(this.root);
      releaseSafe = true;
      // Past the barrier release, so a failure to write the index cannot
      // strand the Git snapshot barrier as well.
      await this.grantMovedSubtreeUnlocked(id, originParentId, newParentId);
      return { meta: moved, unlinkedFrom: originRef ? originParentId : null };
    } finally {
      if (releaseSafe) releaseGitBarrier();
    }
  }

  /** Reflect an editor page-ref nesting gesture in body + hierarchy under one
   * durable intent, so restart can deterministically roll back or finish it. */
  async nestPageRef(
    sourceId: string,
    targetId: string,
    parentPageId: string,
    expectedParentRev: string,
    sourceOccurrence: number | null,
    sourceFingerprint: string | null,
    src?: string,
    scope: "sibling" | "tree" = "sibling",
  ): Promise<{ moved: PageMeta; parent: Page; removed: boolean }> {
    return this.mutate(async () => {
      const source = this.get(sourceId);
      const target = this.get(targetId);
      const parent = this.get(parentPageId);

      if (sourceId === targetId) {
        throw new PageRefNestValidationError("cannot nest a page into itself");
      }
      if (sourceId === parentPageId || targetId === parentPageId) {
        throw new PageRefNestValidationError(
          "nesting pages must be children of the current page",
        );
      }
      if (
        this.isDeleted(sourceId) ||
        this.isDeleted(targetId) ||
        this.isDeleted(parentPageId)
      ) {
        throw new PageRefNestValidationError("cannot nest pages in trash");
      }
      const movesSource =
        source.parentId === parentPageId && target.parentId === parentPageId;
      const cleansAlreadyNestedSource =
        source.parentId === targetId && target.parentId === parentPageId;
      const cleansAlreadyTreeTargetSource =
        scope === "tree" && source.parentId === targetId;
      const cleanupOnly =
        scope === "tree"
          ? cleansAlreadyTreeTargetSource
          : cleansAlreadyNestedSource;
      const movesSourceToTreeTarget =
        scope === "tree" &&
        targetId !== source.parentId;
      if (
        scope === "tree" &&
        this.isDescendant(targetId, sourceId)
      ) {
        throw new PageRefNestValidationError(
          "cannot nest a page into its own descendant",
        );
      }
      if (
        scope === "tree" &&
        this.isDescendant(parentPageId, sourceId)
      ) {
        throw new PageRefNestValidationError(
          "cannot move a page using a reference owned by its own descendant",
        );
      }
      if (
        scope === "sibling"
          ? !movesSource && !cleansAlreadyNestedSource
          : !movesSourceToTreeTarget && !cleansAlreadyTreeTargetSource
      ) {
        throw new PageRefNestValidationError(
          scope === "tree"
            ? "the moved page cannot stay under its current parent"
            : "nesting pages must be direct siblings or already nested",
        );
      }
      if (source.meta.collectionRow) {
        throw new PageRefNestValidationError(
          "collection rows must stay inside their source collection",
        );
      }
      if (target.meta.collection || target.meta.collectionRow) {
        throw new PageRefNestValidationError(
          "pages cannot be nested into a collection",
        );
      }
      const synthesized =
        sourceOccurrence === null && sourceFingerprint === null;
      if (
        scope === "tree" &&
        source.parentId !== parentPageId &&
        synthesized
      ) {
        throw new PageRefNestValidationError(
          "moving a page from another branch requires an exact source page reference selection",
        );
      }
      if (cleanupOnly && synthesized) {
        throw new PageRefNestValidationError(
          "already nested cleanup requires an exact source page reference selection",
        );
      }
      if (
        !synthesized &&
        (!Number.isSafeInteger(sourceOccurrence) ||
          sourceOccurrence === null ||
          sourceOccurrence < 0 ||
          typeof sourceFingerprint !== "string" ||
          !sourceFingerprint)
      ) {
        throw new PageRefNestValidationError(
          "invalid source page reference selection",
        );
      }

      if (!cleanupOnly) {
        this.validateShareRootMove(sourceId, targetId);
      }

      const parentIndex = assertInRoot(
        this.root,
        path.join(parent.dir, "index.md"),
      );
      const originalRaw = await fs.readFile(parentIndex, "utf8");
      const currentRev = hashRev(originalRaw);
      if (currentRev !== expectedParentRev) {
        throw new RevConflictError(currentRev, expectedParentRev);
      }

      const parsed = parsePage(originalRaw);
      const originalParentMeta = parent.meta;
      const freshParentMeta = {
        ...parsed.meta,
        id: parsed.meta.id || originalParentMeta.id,
        title: parsed.meta.title || originalParentMeta.title,
        order: parsed.meta.order || originalParentMeta.order,
        created: parsed.meta.created || originalParentMeta.created,
        updated: parsed.meta.updated || originalParentMeta.updated,
      } as PageMeta;
      const fingerprints = standalonePageRefOccurrences(
        parsed.markdown,
        sourceId,
        this.publicOrigin,
      );
      if (synthesized && fingerprints.length > 0) {
        throw new PageRefNestValidationError(
          "source page reference selection does not match the parent revision",
        );
      }
      if (
        !synthesized &&
        fingerprints[sourceOccurrence!] !== sourceFingerprint
      ) {
        throw new PageRefNestValidationError(
          "source page reference selection does not match the parent revision",
        );
      }
      let removal = synthesized
        ? { markdown: parsed.markdown, removed: false }
        : removeStandalonePageRefOccurrence(
            parsed.markdown,
            sourceId,
            sourceOccurrence!,
            sourceFingerprint!,
            this.publicOrigin,
          );
      if (!synthesized && !removal.removed) {
        throw new PageRefNestValidationError(
          "source page reference selection does not match the parent revision",
        );
      }
      if (!cleanupOnly && source.parentId === parentPageId && acceptsChildPageLinks(freshParentMeta)) {
        const sweep = removeStandalonePageRefs(parsed.markdown, sourceId, this.publicOrigin);
        removal = { markdown: sweep.markdown, removed: sweep.removed > 0 };
      }

      // A child page is a real block in Brain, not just a filesystem/tree
      // relationship. Moving a page onto another page must therefore install
      // the page block in the destination body in the same durable intent.
      // Existing blocks are preserved so retries remain idempotent.
      const targetIndex = assertInRoot(
        this.root,
        path.join(target.dir, "index.md"),
      );
      const originalTargetRaw = await fs.readFile(targetIndex, "utf8");
      const parsedTarget = parsePage(originalTargetRaw);
      const freshTargetMeta = {
        ...parsedTarget.meta,
        id: parsedTarget.meta.id || target.meta.id,
        title: parsedTarget.meta.title || target.meta.title,
        order: parsedTarget.meta.order || target.meta.order,
        created: parsedTarget.meta.created || target.meta.created,
        updated: parsedTarget.meta.updated || target.meta.updated,
      } as PageMeta;
      // The same rule as a move: a body that links the page anywhere has it.
      const targetAlreadyReferencesSource = !acceptsChildPageLinks(freshTargetMeta) || referencedPageIds(
        parsedTarget.markdown,
        this.publicOrigin,
      ).has(sourceId);
      const nextTargetMarkdown = targetAlreadyReferencesSource
        ? parsedTarget.markdown
        : appendStandalonePageRef(
            parsedTarget.markdown,
            `${source.meta.icon || "📄"} ${source.meta.title}`,
            sourceId,
            this.publicOrigin,
          );

      const previousUpdated = Date.parse(freshParentMeta.updated);
      const operationUpdated = new Date(
        Math.max(
          Date.now(),
          Number.isFinite(previousUpdated) ? previousUpdated + 1 : Date.now(),
        ),
      ).toISOString();
      const nextParentMeta: PageMeta = {
        ...freshParentMeta,
        updated: operationUpdated,
        updatedBy: "me",
        structureWriteBarrier: removal.removed ? undefined : true,
      };
      const nextParentRaw = serializeLivePage(nextParentMeta, removal.markdown);
      const nextParentRev = hashRev(nextParentRaw);
      const originalTargetRev = hashRev(originalTargetRaw);
      const nextTargetMeta: PageMeta = targetAlreadyReferencesSource
        ? freshTargetMeta
        : {
            ...freshTargetMeta,
            updated: operationUpdated,
            updatedBy: "me",
          };
      const nextTargetRaw = targetAlreadyReferencesSource
        ? originalTargetRaw
        : serializeLivePage(nextTargetMeta, nextTargetMarkdown);
      const nextTargetRev = hashRev(nextTargetRaw);
      // A tree drop can originate in a reference owned by another branch.
      // Its selected occurrence leaves that document, while every standalone
      // child row leaves the actual old parent in the same durable intent.
      let originRef: MoveIntent["originPageRef"];
      if (!cleanupOnly && source.parentId !== parentPageId) {
        const edit = await this.parentChildLinkEditUnlocked(source.parentId, source.meta, true);
        if (edit) {
          const entry = this.get(edit.id);
          const indexFile = assertInRoot(this.root, path.join(entry.dir, "index.md"));
          const beforeRaw = await fs.readFile(indexFile, "utf8");
          if (hashRev(beforeRaw) !== edit.rev) throw new RevConflictError(hashRev(beforeRaw), edit.rev);
          const afterRaw = serializeLivePage({ ...parsePage(beforeRaw).meta, updated: operationUpdated, updatedBy: "me" } as PageMeta, edit.markdown);
          originRef = { pageId: edit.id, indexFile: path.relative(this.root, indexFile), beforeRaw, beforeRev: edit.rev, afterRaw, afterRev: hashRev(afterRaw) };
        }
      }
      if (nextParentRev === currentRev) {
        throw new Error("page-ref nesting did not advance the parent revision");
      }
      if (cleanupOnly) {
        const releaseGitBarrier = await beginGitSnapshotBarrier(this.root);
        let releaseSafe = false;
        try {
          if (targetAlreadyReferencesSource) {
            // The destination already owns a visible child block, so cleanup
            // touches only the stale reference owner and remains one atomic
            // page replacement.
            await atomicWrite(parentIndex, nextParentRaw);
          } else {
            // The hierarchy may already have moved while the destination body
            // did not. Persist one two-page intent before removing the stale
            // source block so a crash can only finish both page writes, never
            // expose a tree/body split.
            const pages: BoardMutationIntent["pages"] = [
              {
                pageId: parentPageId,
                indexFile: path.relative(this.root, parentIndex),
                beforeRaw: originalRaw,
                beforeRev: currentRev,
                afterRaw: nextParentRaw,
                afterRev: nextParentRev,
              },
              {
                pageId: targetId,
                indexFile: path.relative(this.root, targetIndex),
                beforeRaw: originalTargetRaw,
                beforeRev: originalTargetRev,
                afterRaw: nextTargetRaw,
                afterRev: nextTargetRev,
              },
            ];
            const intent: BoardMutationIntent = {
              version: 1,
              operation: "page-ref-cleanup",
              boardId: targetId,
              pages,
            };
            try {
              await this.writeBoardIntent(intent);
              for (const page of pages) {
                await atomicWrite(
                  moveIntentFile(this.root, page.indexFile),
                  page.afterRaw,
                );
              }
              await this.clearBoardIntent();
            } catch (operationError) {
              try {
                await fs.stat(this.boardIntentPath());
              } catch (statError) {
                if ((statError as NodeJS.ErrnoException).code === "ENOENT") {
                  releaseSafe = true;
                  throw operationError;
                }
                throw statError;
              }
              try {
                await this.reconcileBoardIntent();
                const completed = await Promise.all(
                  pages.map(async (page) => {
                    const current = await fs.readFile(
                      moveIntentFile(this.root, page.indexFile),
                      "utf8",
                    );
                    return current === page.afterRaw;
                  }),
                );
                if (completed.some((value) => !value)) throw operationError;
              } catch (reconcileError) {
                this.mutationPoison = new Error(
                  "Store mutations are blocked after page-ref cleanup reconciliation failed",
                );
                throw new AggregateError(
                  [operationError, reconcileError],
                  "page-ref cleanup failed and could not be reconciled",
                );
              }
            }
          }

          parent.meta = nextParentMeta;
          if (!targetAlreadyReferencesSource) {
            target.meta = nextTargetMeta;
          }
          releaseSafe = true;
          scheduleCommit(this.root);
          emitStore({
            type: "write",
            id: parentPageId,
            rev: nextParentRev,
            src,
          });
          if (!targetAlreadyReferencesSource) {
            emitStore({
              type: "write",
              id: targetId,
              rev: nextTargetRev,
              src,
            });
          }
          return {
            moved: source.meta,
            removed: removal.removed,
            parent: {
              meta: nextParentMeta,
              markdown: removal.markdown.trimEnd(),
              rev: nextParentRev,
            },
          };
        } finally {
          if (releaseSafe) {
            releaseGitBarrier();
          }
        }
      }
      const nextOrder = this.orderForPlacement(targetId, null, sourceId);
      const originalDir = source.dir;
      const targetParentDir = target.dir;
      const destination = await availableUniqueDir(
        targetParentDir,
        path.basename(originalDir),
        this.appReservesChildDir(targetId, path.basename(originalDir)),
      );
      const moveIntent: MoveIntent = {
        version: 1,
        pageId: sourceId,
        originalDir: path.relative(this.root, originalDir),
        targetDir: path.relative(this.root, destination),
        originalParentId: source.parentId,
        targetParentId: targetId,
        nextOrder,
        updated: operationUpdated,
        ...(originRef ? { originPageRef: originRef } : {}),
        pageRefNest: {
          parentPageId,
          parentIndex: path.relative(this.root, parentIndex),
          originalParentRaw: originalRaw,
          originalParentRev: currentRev,
          nextParentRaw,
          nextParentRev,
          removed: removal.removed,
          ...(!targetAlreadyReferencesSource
            ? {
                targetPage: {
                  pageId: targetId,
                  indexFile: path.relative(this.root, targetIndex),
                  beforeRaw: originalTargetRaw,
                  beforeRev: originalTargetRev,
                  afterRaw: nextTargetRaw,
                  afterRev: nextTargetRev,
                },
              }
            : {}),
        },
      };
      const releaseGitBarrier = await beginGitSnapshotBarrier(this.root);
      let releaseSafe = false;
      try {
        let moved: PageMeta;
        try {
          await this.writeMoveIntent(moveIntent);
          // The durable combined intent comes first. Child placement commits
          // second, the exact parent body third, and intent removal is the final
          // acknowledgement. Startup can therefore roll back an original-dir
          // state or finish a target-dir state without guessing.
          moved = await this.movePageUnlocked(
            sourceId,
            targetId,
            null,
            src,
            moveIntent,
          );
          await atomicWrite(parentIndex, nextParentRaw);
          if (!targetAlreadyReferencesSource) {
            await atomicWrite(targetIndex, nextTargetRaw);
          }
          if (originRef) await atomicWrite(moveIntentFile(this.root, originRef.indexFile), originRef.afterRaw);
          await this.clearMoveIntent();
        } catch (operationError) {
          let reconciledSource: Entry;
          try {
            await this.reconcileMoveIntent();
            await this.rebuild();
            reconciledSource = this.get(sourceId);
          } catch (reconcileError) {
            this.mutationPoison = new Error(
              "Store mutations are blocked after page-ref nesting reconciliation failed",
            );
            throw new AggregateError(
              [operationError, reconcileError],
              "page-ref nesting failed and its move state could not be reconciled",
            );
          }

          if (reconciledSource.parentId === targetId) {
            moved = reconciledSource.meta;
          } else if (
            reconciledSource.parentId === moveIntent.originalParentId
          ) {
            releaseSafe = true;
            throw operationError;
          } else {
            this.mutationPoison = new Error(
              "Store mutations are blocked by an unknown page-ref nesting state",
            );
            throw new AggregateError(
              [
                operationError,
                new Error(
                  `page-ref source reconciled under unexpected parent: ${String(
                    reconciledSource.parentId,
                  )}`,
                ),
              ],
              "page-ref nesting failed with an unknown hierarchy state",
            );
          }
        }

        releaseSafe = true;
        const authoritativeParentMeta = nextParentMeta;
        this.get(parentPageId).meta = authoritativeParentMeta;
        if (originRef) {
          this.get(originRef.pageId).meta = parsePage(originRef.afterRaw).meta as PageMeta;
          emitStore({ type: "write", id: originRef.pageId, rev: originRef.afterRev });
        }
        if (!targetAlreadyReferencesSource) {
          this.get(targetId).meta = nextTargetMeta;
        }
        const parentRev = nextParentRev;
        emitStore({ type: "move", id: sourceId, src });
        emitStore({ type: "write", id: parentPageId, rev: parentRev, src });
        if (!targetAlreadyReferencesSource) {
          emitStore({ type: "write", id: targetId, rev: nextTargetRev });
        }
        await this.grantMovedSubtreeUnlocked(sourceId, parentPageId, targetId);
        return {
          moved,
          removed: removal.removed,
          parent: {
            meta: authoritativeParentMeta,
            markdown: removal.markdown.trimEnd(),
            rev: parentRev,
          },
        };
      } finally {
        if (releaseSafe) {
          // Queue one coherent Git snapshot only after the child hierarchy,
          // exact parent body, and recovery intent agree on the outcome.
          scheduleCommit(this.root);
          releaseGitBarrier();
        }
      }
    });
  }

  /** Caller owns mutate(). */
  private async movePageUnlocked(
    id: string,
    newParentId: string | null,
    beforeId: string | null,
    src?: string,
    preparedIntent?: MoveIntent,
  ): Promise<PageMeta> {
    const e = this.get(id);
    if (newParentId === id) throw new Error("cannot move a page into itself");
    if (newParentId && this.isDescendant(newParentId, id)) {
      throw new Error("cannot move a page into its own descendant");
    }
    if (newParentId && this.isDeleted(newParentId)) {
      throw new Error("cannot move a page into trash");
    }
    // Validate beforeId before any filesystem mutation.
    const nextOrder =
      preparedIntent?.nextOrder ??
      this.orderForPlacement(newParentId, beforeId, id);
    const originalParentId = e.parentId;
    const originalDir = e.dir;
    const originalMeta = { ...e.meta };
    const originalRaw = await fs.readFile(
      assertInRoot(this.root, path.join(originalDir, "index.md")),
      "utf8",
    );
    const moveUpdated = preparedIntent?.updated ?? now();
    let moved = false;
    let targetParentDirectory: string | undefined;
    let oldParentDir: string | undefined;
    let moveIntent: MoveIntent | undefined;
    const remapDirectories = (from: string, to: string) => {
      for (const entry of this.index.values()) {
        if (entry.dir === from) entry.dir = to;
        else if (entry.dir.startsWith(from + path.sep)) {
          entry.dir = to + entry.dir.slice(from.length);
        }
      }
    };
    if (originalParentId !== newParentId) {
      const targetParentDir = newParentId
        ? this.get(newParentId).dir
        : this.root;
      const sourceParentDir = path.dirname(originalDir);
      const moveBase = path.basename(originalDir);
      const dest = preparedIntent
        ? moveIntentDirectory(this.root, preparedIntent.targetDir)
        : await uniqueDir(
            targetParentDir,
            moveBase,
            this.appReservesChildDir(newParentId, moveBase),
          );
      if (preparedIntent) {
        if (
          preparedIntent.pageId !== id ||
          moveIntentDirectory(this.root, preparedIntent.originalDir) !==
            originalDir ||
          path.dirname(dest) !== targetParentDir ||
          preparedIntent.originalParentId !== originalParentId ||
          preparedIntent.targetParentId !== newParentId ||
          preparedIntent.nextOrder !== nextOrder
        ) {
          throw new Error("prepared move intent does not match the requested move");
        }
        moveIntent = preparedIntent;
      } else {
        moveIntent = {
          version: 1,
          pageId: id,
          originalDir: path.relative(this.root, originalDir),
          targetDir: path.relative(this.root, dest),
          originalParentId,
          targetParentId: newParentId,
          nextOrder,
          updated: moveUpdated,
        };
        try {
          await this.writeMoveIntent(moveIntent);
        } catch (error) {
          await fs.rmdir(dest).catch(() => undefined);
          await syncDirectory(targetParentDir).catch(() => undefined);
          throw error;
        }
      }
      try {
        await fs.rename(originalDir, dest);
      } catch (error) {
        const [sourceVisible, targetVisible] = await Promise.all([
          readOptionalFile(path.join(originalDir, "index.md")),
          readOptionalFile(path.join(dest, "index.md")),
        ]);
        if (sourceVisible !== null && targetVisible === null) {
          if (!isCompositeMoveIntent(moveIntent)) {
            await fs.rmdir(dest).catch(() => undefined);
            await syncDirectory(targetParentDir).catch(() => undefined);
            await this.clearMoveIntent().catch(() => undefined);
          }
        }
        // If targetVisible is present, the rename happened despite the error.
        // Leave the durable intent for startup instead of guessing or claiming
        // success. Ambiguous/missing locations also remain fail-closed.
        throw error;
      }
      remapDirectories(originalDir, dest);
      e.parentId = newParentId;
      moved = true;
      // Assign outer-scope values only after the rename has installed dest.
      targetParentDirectory = targetParentDir;
      oldParentDir = sourceParentDir;
    }
    const nextMeta: PageMeta = {
      ...originalMeta,
      order: nextOrder,
      updated: moveUpdated,
    };
    const nextContent = serializeLivePage(nextMeta, parsePage(originalRaw).markdown);
    try {
      if (moved) {
        await syncDirectory(oldParentDir!);
        if (targetParentDirectory !== oldParentDir) {
          await syncDirectory(targetParentDirectory!);
        }
      }
      await atomicWrite(
        assertInRoot(this.root, path.join(e.dir, "index.md")),
        nextContent,
      );
    } catch (error) {
      let rollbackHealthy = true;
      try {
        await atomicWrite(
          assertInRoot(this.root, path.join(e.dir, "index.md")),
          originalRaw,
        );
      } catch {
        rollbackHealthy = false;
      }
      if (moved) {
        const movedDir = e.dir;
        try {
          await fs.rename(movedDir, originalDir);
          remapDirectories(movedDir, originalDir);
          e.parentId = originalParentId;
          await syncDirectory(path.dirname(originalDir));
          if (path.dirname(movedDir) !== path.dirname(originalDir)) {
            await syncDirectory(path.dirname(movedDir));
          }
        } catch {
          rollbackHealthy = false;
        }
      }
      e.meta = originalMeta;
      if (rollbackHealthy && moveIntent && !isCompositeMoveIntent(moveIntent)) {
        try {
          await this.clearMoveIntent();
        } catch {
          rollbackHealthy = false;
        }
      }
      if (!rollbackHealthy) {
        // Never leave the in-memory writer pointing at a path/order different
        // from disk, even when rollback itself encounters an I/O failure.
        try {
          if (moveIntent) await this.reconcileMoveIntent();
          await this.rebuild();
        } catch (recoveryError) {
          throw new AggregateError(
            [error, recoveryError],
            "move failed and Store reconciliation also failed",
          );
        }
      }
      throw error;
    }
    e.meta = nextMeta;
    if (moveIntent && !isCompositeMoveIntent(moveIntent)) {
      await this.clearMoveIntent();
    }
    if (!isCompositeMoveIntent(moveIntent)) {
      scheduleCommit(this.root);
      emitStore({ type: "move", id, src });
      await this.grantMovedSubtreeUnlocked(id, originalParentId, newParentId);
    }
    return e.meta;
  }

  /** Soft delete — mark the page (and thus its subtree) as trashed. Hidden from
   *  the tree via siblings(), recoverable until purged. */
  async deletePage(id: string, src?: string, by: "me" | "claude" = "me"): Promise<void> {
    return this.mutate(() => this.withGitSnapshotBarrier(async () => {
      const e = this.get(id);
      const parentEdit = await this.parentChildLinkEditUnlocked(e.parentId, e.meta, true);
      const deletedAt = now();
      const subtree = [...this.index.values()]
        .filter(
          (entry) =>
            entry.dir === e.dir || entry.dir.startsWith(e.dir + path.sep),
        );
      for (const entry of subtree) {
        if (entry.meta.notionImportToken) {
          await this.removeNotionStaging(entry.meta.notionImportToken);
        }
      }
      // Sharing is disabled and persisted before the root receives its trash
      // marker. If any write fails, delete fails visibly and no still-public
      // page is hidden under a deleted ancestor.
      for (const entry of subtree) {
        const hadSharing = Boolean(
          entry.meta.public ||
            entry.meta.sharePass ||
            entry.meta.shareExpiresAt ||
            entry.meta.shareEdit,
        );
        if (hadSharing) {
          entry.meta.public = undefined;
          entry.meta.sharePass = undefined;
          entry.meta.shareExpiresAt = undefined;
          // The edit grant is a capability and must not survive into the
          // trash: a restored page comes back unshared and unwritable.
          entry.meta.shareEdit = undefined;
          entry.meta.shareVersion = (entry.meta.shareVersion ?? 0) + 1;
          entry.meta.updated = deletedAt;
          await this.persist(entry);
        }
      }
      e.meta.deleted = deletedAt;
      e.meta.updated = deletedAt;
      await this.persist(e);
      await this.saveChildLinkEditUnlocked(parentEdit, by);
      scheduleCommit(this.root);
      emitStore({ type: "delete", id, src });
    }));
  }

  async restorePage(id: string, src?: string): Promise<void> {
    return this.mutate(() => this.withGitSnapshotBarrier(async () => {
      const e = this.get(id);
      // Deletion marks only the subtree root; descendants are trashed through
      // the ancestor walk in isDeleted(). Clearing one flag under a still-
      // deleted ancestor used to "succeed" while the page stayed invisible —
      // and Empty Trash then destroyed it with the ancestor. Restore therefore
      // clears every deleted ancestor too: restoring means the page is
      // visible again, exactly where it was (the Notion model).
      const restoredIds: string[] = [];
      let current: Entry | undefined = e;
      while (current) {
        if (current.meta.deleted) {
          restoredIds.push(current.meta.id);
        }
        current = current.parentId
          ? this.index.get(current.parentId)
          : undefined;
      }
      const restoring = new Set(restoredIds);
      const outermost = restoredIds.at(-1);
      const restoredRoot = outermost === undefined ? undefined : this.get(outermost);
      const returned = restoredRoot ? [...this.index.values()].filter((entry) =>
        (entry.dir === restoredRoot.dir || entry.dir.startsWith(restoredRoot.dir + path.sep)) &&
        !this.isDeletedAfterRestore(entry.meta.id, restoring),
      ) : [];
      // Plan against the projected live tree before clearing anything on disk
      // or in the index. A refused append leaves the entire restore retryable.
      const linkEdits = await this.planChildPageLinksUnlocked(
        returned.flatMap((entry) => entry.parentId ? [entry.parentId] : []),
        new Set(returned.map((entry) => entry.meta.id)), restoring,
      );
      for (const restoredId of restoredIds) {
        const entry = this.get(restoredId);
        entry.meta.deleted = undefined;
        entry.meta.updated = now();
        await this.persist(entry);
      }
      // The first baseline walk skipped this subtree because the link did
      // not show it. The link shows it again now, and it shows all of the
      // outermost node the loop above un-trashed, not only the page asked
      // for: a sibling of it is back on the link too. Both the names and the
      // roots that receive them come from that node. Starting the ancestor
      // walk lower would hand a scoped root between here and there names
      // from outside its own subtree.
      if (outermost !== undefined) {
        await this.extendScopedBaselinesUnlocked(outermost, () =>
          this.subtreeAttachmentNamesUnlocked(outermost),
        );
      }
      for (const edit of linkEdits) {
        // Descendants hidden through their ancestor return too, including
        // legacy trash whose bodies predate automatic child links. Batch each
        // parent once, without filing unrelated unlinked siblings outside it.
        // Persisting a restored parent's flag changed its revision. Keep the
        // preflight body, paired with the revision just installed above.
        const page = await this.readPage(edit.id);
        await this.saveChildLinkEditUnlocked({ ...edit, rev: page.rev }, "me", undefined, true);
      }
      scheduleCommit(this.root);
      emitStore({ type: "create", id, src });
      for (const restoredId of restoredIds) {
        if (restoredId !== id) {
          emitStore({ type: "create", id: restoredId, src });
        }
      }
    }));
  }

  /** Permanent removal — delete the folder + subtree from disk and index. */
  async purgePage(id: string): Promise<void> {
    return this.mutate(async () => {
      const e = this.get(id);
      // A Trash dialog can be stale, or another tab can restore between listing
      // and confirmation. Permanent deletion is legal only while the mutation
      // lock still observes this exact page as deleted.
      if (!e.meta.deleted) {
        throw new Error(`cannot purge active page: ${id}`);
      }
      await this.purgeEntry(e);
      await this.sweepUnreferencedAttachmentsUnlocked();
    });
  }

  /** Permanently remove an already-validated trash root. Caller owns mutate(). */
  private async purgeEntry(e: Entry): Promise<void> {
    const id = e.meta.id;
    const dir = assertInRoot(this.root, e.dir);
    const subtree = [...this.index.values()].filter(
      (entry) => entry.dir === dir || entry.dir.startsWith(dir + path.sep),
    );
    for (const entry of subtree) {
      if (entry.meta.notionAbortId) {
        notionAbortReceipt(entry.meta);
        throw new NotionImportConflictError(
          "abort_ack_required",
          `cannot purge a page with an unacknowledged notion abort: ${entry.meta.id}`,
        );
      }
    }
    for (const entry of subtree) {
      if (entry.meta.notionImportToken) {
        await this.removeNotionStaging(entry.meta.notionImportToken);
      }
    }
    const purgedPageIds = new Set(subtree.map((entry) => entry.meta.id));
    await fs.rm(dir, { recursive: true, force: true });
    // After the folder, because deleting a task is the irreversible half. An
    // `rm` that fails leaves the notes, their lines and their tasks all where
    // they were; the other order would delete the tasks off lines that are
    // still on the page.
    await this.purgeSubtreeTasksUnlocked(purgedPageIds);
    for (const [key, entry] of this.index) {
      if (entry.dir === dir || entry.dir.startsWith(dir + path.sep)) {
        if (entry.meta.notionId) {
          this.notionIndex.delete(normalizeNotionId(entry.meta.notionId));
        }
        if (entry.meta.notionAbortId) {
          this.abortReceiptIndex.delete(
            normalizeNotionId(entry.meta.notionAbortId),
          );
        }
        this.index.delete(key);
      }
    }
    await syncDirectory(path.dirname(dir));
    scheduleCommit(this.root);
    emitStore({ type: "delete", id });
  }

  /** Roots of trashed subtrees (a deleted page under a deleted parent isn't
   *  listed separately). Most-recently-deleted first. */
  trashList(): {
    id: string;
    title: string;
    icon?: string;
    kind?: "app";
    deleted: string;
  }[] {
    // Root detection walks the whole ancestor chain, not just the immediate
    // parent: a flagged page inside another trashed subtree is not separately
    // restorable, so listing it implied an operation that could not work.
    // It surfaces as its own root once the outer subtree is restored.
    return [...this.index.values()]
      .filter(
        (e) =>
          e.meta.deleted && !(e.parentId && this.isDeleted(e.parentId)),
      )
      .sort((a, b) => (a.meta.deleted! > b.meta.deleted! ? -1 : 1))
      .map((e) => ({
        id: e.meta.id,
        title: e.meta.title,
        icon: e.meta.icon,
        ...(e.meta.kind === undefined ? {} : { kind: e.meta.kind }),
        deleted: e.meta.deleted!,
      }));
  }

  async emptyTrash(): Promise<void> {
    return this.mutate(async () => {
      // Snapshot and purge under one lock. A restore queued before this operation
      // runs first and disappears from trashList; a later restore sees NotFound.
      // There is no ordering in which restore succeeds and a stale purge follows.
      const items = this.trashList();
      const selected = items
        .map((item) => this.index.get(item.id))
        .filter((entry): entry is Entry => Boolean(entry?.meta.deleted));
      for (const root of selected) {
        for (const entry of this.index.values()) {
          if (
            (entry.dir === root.dir ||
              entry.dir.startsWith(root.dir + path.sep)) &&
            entry.meta.notionAbortId
          ) {
            notionAbortReceipt(entry.meta);
            throw new NotionImportConflictError(
              "abort_ack_required",
              "cannot empty trash while a Notion abort is unacknowledged",
            );
          }
        }
      }
      for (const item of items) {
        const entry = this.index.get(item.id);
        if (entry?.meta.deleted) await this.purgeEntry(entry);
      }
      await this.sweepUnreferencedAttachmentsUnlocked();
    });
  }

  /** Attachments are shared files in one directory; pages only reference
   *  them, and purging a page folder never touched the files, so every
   *  deletion left its attachments behind and nothing ever collected them.
   *  After every permanent deletion, remove files no page — live or
   *  trashed — references any more. The reference tokenizer is the same one that authorizes
   *  /api/media reads, so a file outside this set cannot be served at all
   *  and deleting it cannot break a rendered page. Caller owns mutate(). */
  private async sweepUnreferencedAttachmentsUnlocked(
    graceMs = ATTACHMENT_SWEEP_GRACE_MS,
  ): Promise<number> {
    const directory = path.join(this.root, "_attachments");
    let names: string[];
    try {
      names = await fs.readdir(directory);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0;
      throw error;
    }
    const referenced = new Set<string>();
    const addUrl = (url: string | undefined) => {
      if (!url) return;
      const name = localAttachmentName(url);
      if (name) referenced.add(name);
    };
    for (const entry of this.index.values()) {
      // Trashed pages keep their attachments — restore must stay lossless.
      addUrl(entry.meta.cover);
      addUrl(entry.meta.notionImportOwnedCover);
      let raw: string;
      try {
        raw = await fs.readFile(path.join(entry.dir, "index.md"), "utf8");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
        throw error;
      }
      for (const name of referencedAttachmentNames(parsePage(raw).markdown)) {
        referenced.add(name);
      }
    }
    const cutoff = Date.now() - graceMs;
    const removed: string[] = [];
    for (const name of names) {
      if (referenced.has(name)) continue;
      // Only well-formed attachment names are ever considered.
      if (localAttachmentName(`/_attachments-v2/${name}`) !== name) continue;
      const file = path.join(directory, name);
      let stat: Stats;
      try {
        stat = await fs.lstat(file);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
        throw error;
      }
      if (!stat.isFile() || stat.mtimeMs > cutoff) continue;
      await fs.rm(file, { force: true });
      removed.push(name);
    }
    if (removed.length > 0) {
      await syncDirectory(directory);
      // A visitor upload counts against its root's quota until the file is
      // gone, so the ledger has to hear that it is: otherwise a root fills
      // up with bytes that no longer exist and never drains.
      const scope = await readAttachmentScope(this.root);
      const forgotten = forgetUploads(scope, removed);
      if (forgotten !== scope) await writeAttachmentScope(this.root, forgotten);
      scheduleCommit(this.root);
    }
    return removed.length;
  }

  // ── version history (git) ───────────────────────────
  private relIndex(id: string): string {
    const e = this.get(id);
    return path.relative(this.root, path.join(e.dir, "index.md"));
  }

  /** Commit history of this page's index.md, newest first. */
  history(id: string): Promise<Version[]> {
    return logForPath(this.root, this.relIndex(id));
  }

  /** Resolve an optimistic-concurrency token to a trusted historical body.
   * The search is deliberately limited to the same capped history used by the
   * version UI. `showPageAtRevision` also verifies the immutable page id, so a
   * moved page or a path later reused by another page cannot supply the base. */
  async historicalMarkdownForRev(
    id: string,
    revision: string,
  ): Promise<string | null> {
    if (!REV_TOKEN_RE.test(revision)) return null;
    const currentRel = this.relIndex(id);
    const versions = await logForPath(this.root, currentRel);
    for (const version of versions) {
      const raw = await showPageAtRevision(
        this.root,
        version.sha,
        currentRel,
        id,
      );
      if (raw && hashRev(raw) === revision) return parsePage(raw).markdown;
    }
    return null;
  }

  /** The page's markdown body as it was at a given commit. */
  async markdownAt(id: string, sha: string): Promise<string | null> {
    const raw = await showPageAtRevision(
      this.root,
      sha,
      this.relIndex(id),
      id,
    );
    if (!raw) return null;
    return parsePage(raw).markdown;
  }

  /** Roll the page body back to a past version (writes it as the current one). */
  async restoreVersion(
    id: string,
    sha: string,
    expectedRev: string,
    src?: string,
  ): Promise<Page> {
    return this.mutate(() => this.withGitSnapshotBarrier(async () => {
      const current = await this.readPage(id);
      if (current.rev !== expectedRev) {
        throw new RevConflictError(current.rev, expectedRev);
      }
      const md = await this.markdownAt(id, sha);
      if (md === null) throw new NotFoundError(id);
      for (const name of referencedAttachmentNames(md)) {
        const held = await this.readAttachmentFile(name, MAX_ATTACHMENT_BYTES);
        if (held.ok) continue;
        if (held.why !== "missing") throw new AttachmentStoreUnavailableError();
        const data = await showAttachmentAtRevision(this.root, sha, name, MAX_ATTACHMENT_BYTES);
        if (data === null) throw new NotFoundError(name);
        validateAttachment({ data, originalName: name, mimeType: attachmentMimeTypeForName(name) });
        const contentHash = createHash("sha256").update(data).digest("hex");
        const namedHash = /^([0-9a-f]{64})(?:\.|$)/.exec(name)?.[1];
        if (namedHash !== undefined && namedHash !== contentHash) {
          throw new AttachmentStoreUnavailableError();
        }
        // Retain the historical name, including files from before content-
        // addressed uploads, so the restored Markdown keeps its exact URLs.
        const dir = assertInRoot(this.root, path.join(/* turbopackIgnore: true */ this.root, "_attachments"));
        const identity = await ensureRealDirectory(dir);
        await atomicWrite(assertInRoot(dir, path.join(dir, name)), data);
        await assertRealDirectory(dir, identity);
        scheduleCommit(this.root);
      }
      return this.writePageUnlocked(id, md, expectedRev, "me", src);
    }));
  }

  private isDescendant(id: string, ancestorId: string): boolean {
    let cur: string | null = id;
    while (cur) {
      if (cur === ancestorId) return true;
      cur = this.index.get(cur)?.parentId ?? null;
    }
    return false;
  }

  // ── Home ───────────────────────────────────────────────────────────────
  //
  // Widgets an agent wrote, the day's headline and the owner's layout, all
  // under `.home/`. Read from disk when asked: a dozen small files, asked for
  // once per visit.

  async homeState(now = Date.now()): Promise<HomeState> {
    const [widgets, layout] = await Promise.all([
      readHomeWidgets(this.root),
      readHomeLayout(this.root),
    ]);
    const { headline } = layout;
    return {
      headline: headline && Date.parse(headline.expires) > now ? headline.text : null,
      widgets: widgets.filter((widget) => Date.parse(widget.expires) > now),
      pinned: layout.pinned,
      hidden: layout.hidden,
    };
  }

  /** Create a widget or replace the one with its id. Everything it points at
   *  has to exist now: a button that opens nothing is worse than no button. */
  async writeHomeWidget(
    input: HomeWidgetInput,
    by: string,
    src?: string,
  ): Promise<{ widget: HomeWidgetRecord; hidden: boolean }> {
    const parsed = homeWidgetInputSchema.safeParse(input);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new HomeWidgetError(
        "bad_request",
        `${issue?.path.join(".") || "widget"}: ${issue?.message ?? "not a widget"}`,
      );
    }
    const { ttlHours = HOME_WIDGET_TTL_HOURS, ...body } = parsed.data;
    if (Buffer.byteLength(JSON.stringify(body), "utf8") > HOME_WIDGET_MAX_BYTES) {
      throw new HomeWidgetError("too_large", "that widget is over 8 KB");
    }
    if ((body.background === "picture") !== (body.picture !== undefined)) {
      throw new HomeWidgetError("bad_request", "picture goes with the picture background, and only with it");
    }
    const over = overflowOf(body);
    if (over > 0) {
      throw new HomeWidgetError(
        "too_large",
        `that is about ${over}px too tall for a ${body.size} tile: take something out or use a larger size`,
      );
    }
    return this.mutate(async () => {
      for (const action of actionsOf(body)) {
        if (action.do === "open_page" && !this.index.has(action.page)) {
          throw new HomeWidgetError("not_found", `there is no page ${action.page}`);
        }
        if ((action.do === "complete_task" || action.do === "move_task") && !this.taskIndex.get(action.task)) {
          throw new HomeWidgetError("not_found", `there is no task ${action.task}`);
        }
      }
      const now = Date.now();
      const held = await readHomeWidgets(this.root);
      const live = held.filter((widget) => Date.parse(widget.expires) > now);
      if (live.length >= HOME_WIDGET_MAX && !live.some((widget) => widget.id === body.id)) {
        throw new HomeWidgetError("too_many", `Home holds ${HOME_WIDGET_MAX} widgets: delete one first`);
      }
      const widget: HomeWidgetRecord = {
        schema: 1,
        ...body,
        by: by.slice(0, 200),
        updated: new Date(now).toISOString(),
        expires: new Date(now + ttlHours * 3_600_000).toISOString(),
      };
      await writeHomeWidgetFile(this.root, widget);
      // The expired ones go with the next write rather than on a timer, so a
      // notebook nobody writes to is a notebook nothing changes.
      for (const old of held) {
        if (old.id !== widget.id && !live.includes(old)) await deleteHomeWidgetFile(this.root, old.id);
      }
      scheduleCommit(this.root);
      emitStore({ type: "home", id: widget.id, src });
      return { widget, hidden: (await readHomeLayout(this.root)).hidden.includes(widget.id) };
    });
  }

  async deleteHomeWidget(id: string, src?: string): Promise<void> {
    if (!HOME_WIDGET_ID_RE.test(id) || id === "layout") throw new HomeWidgetError("not_found", `there is no widget ${id}`);
    await this.mutate(async () => {
      if (!(await deleteHomeWidgetFile(this.root, id))) {
        throw new HomeWidgetError("not_found", `there is no widget ${id}`);
      }
      scheduleCommit(this.root);
      emitStore({ type: "home", id, src });
    });
  }

  /** The line over Home. `null` gives it back to Brain's own count. */
  async setHomeHeadline(
    text: string | null,
    by: string,
    ttlHours = 12,
    src?: string,
  ): Promise<void> {
    const line = text?.replace(/\s+/g, " ").trim() ?? null;
    if (line !== null && (line.length === 0 || line.length > 80)) {
      throw new HomeWidgetError("bad_request", "a headline is 1 to 80 characters");
    }
    await this.mutate(async () => {
      const { headline: _, ...layout } = await readHomeLayout(this.root);
      await writeHomeLayout(this.root, {
        ...layout,
        ...(line === null
          ? {}
          : {
              headline: {
                text: line,
                by: by.slice(0, 200),
                expires: new Date(Date.now() + ttlHours * 3_600_000).toISOString(),
              },
            }),
      });
      scheduleCommit(this.root);
      emitStore({ type: "home", id: "headline", src });
    });
  }

  /** The owner's own word on a tile, Brain's or an agent's: first, gone, or
   *  wherever the order puts it. */
  async placeHomeWidget(id: string, place: HomePlace, src?: string): Promise<void> {
    if (!HOME_WIDGET_ID_RE.test(id)) throw new HomeWidgetError("bad_request", "not a widget");
    await this.mutate(async () => {
      const layout = await readHomeLayout(this.root);
      const without = (ids: readonly string[]) => ids.filter((held) => held !== id);
      // The newest forty of each: a name nobody has written in months should
      // not be what refuses the next pin.
      const add = (ids: readonly string[], here: boolean) =>
        (here ? [...without(ids), id] : without(ids)).slice(-40);
      await writeHomeLayout(this.root, {
        ...layout,
        pinned: add(layout.pinned, place === "pinned"),
        hidden: add(layout.hidden, place === "hidden"),
      });
      scheduleCommit(this.root);
      emitStore({ type: "home", id, src });
    });
  }

  // ── Tasks ──────────────────────────────────────────────────────────────
  //
  // One record per file under `_tasks/`, one map of them in memory. Read
  // paths answer from the map and never touch the disk. Every write is one
  // `atomicWrite` inside one `mutate()`, so `git add -A` and the 4 second
  // commit debounce carry a note edit and a task edit together.

  /** The markdown of every walked page that has a task anchored to it, held
   *  only for the length of one `rebuild()`. Null at every other moment. */
  private walkedTaskPages: Map<string, string> | null = null;

  private async loadTaskIndex(): Promise<void> {
    this.taskIndex = await loadTaskIndex(this.root);
    this.taskOrder = await readTaskOrder(this.root);
  }

  /** The tasks of one page, for the reconcile. */
  tasksForPage(pageId: string): TaskRecord[] {
    return this.taskIndex.byPage(pageId);
  }

  /** Every record the index holds, filtered by nothing.
   *
   *  `listTasks` is a list view: it wants the reader's day, hides a task whose
   *  page is in the Trash, and stops the Logbook at its window. A portable
   *  export is not a reader and has to carry the notebook whole, so it asks
   *  for the records themselves.
   */
  allTasks(): TaskRecord[] {
    return this.taskIndex.all();
  }

  /** EVERY RECORD AS A READER SEES IT, WITH NO DAY AND NO LIST.
   *
   *  The reminder scan runs on a timer with no request behind it, so it
   *  cannot hand `listTasks` a reader's `today` and `offsetMinutes`, and
   *  `allTasks` gives records rather than views: a LINKED task's `done` lives
   *  in its note's checkbox and is never in the file, so a scan reading
   *  records alone would ring for a task that was ticked in the note an hour
   *  ago. A record whose page is hidden is left out for the same reason
   *  `listTasks` leaves it out: a reminder for a row the surface will not draw
   *  is a notification with nowhere to go.
   */
  allTaskViews(): TaskView[] {
    return this.taskIndex
      .all()
      .filter((task) => !this.taskHidden(task))
      .flatMap((task) => {
        const view = this.taskIndex.view(task.id);
        return view ? [this.attributed(view)] : [];
      });
  }

  /** One note's records, as a reader sees them: linked and detached, done and
   *  open, whatever their age.
   *
   *  This is a lookup and not a list. The editor draws a word on every task
   *  line it owns, and it has to find the record behind a line in every state
   *  that record can be in. `listTasks` answers none of them: it drops a task
   *  whose page is hidden, it stops the Logbook at 30 days, and it takes a
   *  reader's day this question does not have. A line whose record the editor
   *  could not find offers "+ Task" again, and the line is promoted twice.
   */
  pageTasks(pageId: string): TaskView[] {
    return this.taskIndex
      .byPage(pageId)
      .flatMap((task) => {
        const view = this.taskIndex.view(task.id);
        return view ? [this.attributed(view)] : [];
      })
      .sort((a, b) => compareInGroup(a, b, "today"));
  }

  /** WHO ANSWERED A LINKED TASK'S `done` (spec row 145).
   *
   *  A share visitor may tick a checkbox in a note they can edit, and the
   *  Logbook says so: "done by ‹name› via link". The note owns a linked
   *  task's completion, so it owns the attribution too, and the page's own
   *  `updatedBy` / `updatedByName` are where it already lives. Read here
   *  rather than written into the record: a record that stored a name would
   *  have to be rewritten by every visitor write, and the note is the truth
   *  either way.
   *
   *  Only for a task that is DONE and still LINKED. A detached or unlinked
   *  record owns its own completion, and a page whose last writer was the
   *  owner has nothing to attribute.
   *
   *  Every answer a caller can hold a record in goes through here, the writes
   *  included: the surface moves its rows from what `createTask` and
   *  `updateTask` answered rather than waiting for the next list, so an answer
   *  that skipped this dropped the name off the row until something else
   *  invalidated the set. */
  private attributed(view: TaskView): TaskView {
    const key = taskCategoryKey(view.category ?? "");
    const group = Object.hasOwn(this.taskOrder, key) ? this.taskOrder[key] : undefined;
    const order = group && Object.hasOwn(group, view.id) ? group[view.id] : undefined;
    if (order !== undefined) view = {...view, order};
    if (!view.done || !isLinkedTask(view)) return view;
    const entry = view.page !== undefined ? this.index.get(view.page) : undefined;
    const meta = entry?.meta;
    if (meta?.updatedBy !== "visitor" || meta.updatedByName === undefined) {
      return view;
    }
    return { ...view, updatedByName: meta.updatedByName };
  }

  /** The record and notes as one snapshot. The body hash protects a dialog
   *  save from overwriting notes edited by another client. */
  async readTaskDetails(id: string): Promise<{task: TaskView; body: string; bodyRev: string}> {
    assertTaskId(id);
    return this.mutate(async () => {
      const task = this.getTask(id);
      if (!task) throw new NotFoundError(id);
      const body = await readTaskBody(this.root, id);
      return {task, body, bodyRev: hashRev(body)};
    });
  }

  /** Catalog entries outlive their tasks; legacy free-form names remain visible. */
  async listTaskCategories(): Promise<TaskCategory[]> {
    const categories = await readTaskCatalog(this.root);
    const seen = new Set(categories.map(category => taskCategoryKey(category.name)));
    for (const task of this.taskIndex.all()) {
      if (!task.category || seen.has(taskCategoryKey(task.category))) continue;
      categories.push({name: task.category});
      seen.add(taskCategoryKey(task.category));
    }
    return categories;
  }

  async createTaskCategory(name: string, icon?: string, src?: string): Promise<TaskCategory> {
    return this.mutate(async () => {
      const parsed = taskCategorySchema.safeParse({name: normalizeTaskCategoryName(name), ...(icon === undefined ? {} : {icon})});
      if (!parsed.success) throw new TaskValidationError("invalid category name or icon");
      const current = await this.listTaskCategories();
      const existing = current.find(category => taskCategoryKey(category.name) === taskCategoryKey(parsed.data.name));
      const category = existing ?? parsed.data;
      const catalog = await readTaskCatalog(this.root);
      if (!catalog.some(entry => taskCategoryKey(entry.name) === taskCategoryKey(category.name))) {
        await writeTaskCatalog(this.root, existing ? current : [...current, category]);
        scheduleCommit(this.root);
        emitStore({type: "task", id: "categories", src});
      }
      return category;
    });
  }

  async updateTaskCategory(name: string, icon: string | null, src?: string): Promise<TaskCategory> {
    return this.mutate(async () => {
      const existing = (await this.listTaskCategories()).find(category => taskCategoryKey(category.name) === taskCategoryKey(name));
      if (!existing) throw new TaskValidationError("category not found");
      const parsed = taskCategorySchema.safeParse({name: existing.name, ...(icon === null ? {} : {icon})});
      if (!parsed.success) throw new TaskValidationError("invalid category icon");
      const catalog = await this.listTaskCategories();
      const index = catalog.findIndex(entry => taskCategoryKey(entry.name) === taskCategoryKey(name));
      catalog[index] = parsed.data;
      await writeTaskCatalog(this.root, catalog);
      scheduleCommit(this.root);
      emitStore({type: "task", id: "categories", src});
      return parsed.data;
    });
  }

  /** Delete the label, keeping every task and its notes. The catalog goes
   *  last: if clearing a record fails, a retry can still find the category. */
  async deleteTaskCategory(name: string, src?: string): Promise<{cleared: number}> {
    return this.mutate(async () => {
      const parsed = taskCategorySchema.safeParse({name});
      if (!parsed.success || !normalizeTaskCategoryName(parsed.data.name)) {
        throw new TaskValidationError("invalid category name");
      }
      const key = taskCategoryKey(parsed.data.name);
      const catalog = await readTaskCatalog(this.root);
      const remaining = catalog.filter(category => taskCategoryKey(category.name) !== key);
      // Include completed, hidden and legacy records, not a visible list or
      // its Logbook window: any remaining label would recreate the category.
      const tasks = this.taskIndex.all().filter(task => task.category !== undefined && taskCategoryKey(task.category) === key);
      for (const task of tasks) {
        await this.writeTaskUnlocked(applyTaskPatch(task, {category: null}), src);
      }
      if (remaining.length !== catalog.length) {
        await writeTaskCatalog(this.root, remaining);
        scheduleCommit(this.root);
      }
      if (tasks.length || remaining.length !== catalog.length) {
        emitStore({type: "task", id: "categories", src});
      }
      return {cleared: tasks.length};
    });
  }

  async importTaskCategories(categories: TaskCategory[], src?: string): Promise<void> {
    return this.mutate(async () => {
      const catalog = await readTaskCatalog(this.root);
      const current = await this.listTaskCategories();
      const persisted = new Set(catalog.map(category => taskCategoryKey(category.name)));
      const seen = new Set(current.map(category => taskCategoryKey(category.name)));
      for (const raw of categories) {
        const parsed = taskCategorySchema.safeParse(raw);
        if (!parsed.success) throw new TaskValidationError("invalid imported category");
        if (seen.has(taskCategoryKey(parsed.data.name))) {
          if (!persisted.has(taskCategoryKey(parsed.data.name))) {
            const index = current.findIndex(category => taskCategoryKey(category.name) === taskCategoryKey(parsed.data.name));
            current[index] = {...parsed.data, name: current[index].name};
          }
          continue;
        }
        current.push(parsed.data);
        seen.add(taskCategoryKey(parsed.data.name));
      }
      await writeTaskCatalog(this.root, current);
      scheduleCommit(this.root);
      emitStore({type: "task", id: "categories", src});
    });
  }

  async readTaskBody(id: string): Promise<string> {
    assertTaskId(id);
    return readTaskBody(this.root, id);
  }

  /** Land one whole record, with its body, exactly as it is given.
   *
   *  The portable import needs this and `createTask` cannot serve it:
   *  `createTask` validates a creation input and mints the id, the timestamps
   *  and the completion itself, which is right for a new task and wrong for
   *  one that already has a history. Here the record is the truth and the
   *  store writes it down.
   *
   *  The id is kept unless the notebook already has it. An import never
   *  overwrites what is there, the same promise the page import keeps by
   *  always minting a fresh page, so a clash takes a fresh id and both
   *  records live.
   *
   *  "Already has it" is a question for the disk. The index skips a file it
   *  cannot read or parse and one whose frontmatter id does not match its
   *  filename, and such a file is exactly the one somebody has been editing by
   *  hand. Asking the index alone would call that id free and write over it.
   */
  async importTask(
    raw: unknown,
    body: string,
    src?: string,
  ): Promise<TaskRecord> {
    const record = parseTask(raw);
    return this.mutate(async () => {
      this.assertLinkablePageUnlocked(record.page);
      for (const pageId of record.relatedPageIds ?? []) this.assertLinkablePageUnlocked(pageId);
      const taken =
        this.taskIndex.get(record.id) !== undefined ||
        (await taskFileExists(this.root, record.id));
      const landed = taken ? parseTask({ ...record, id: nanoid() }) : record;
      await this.writeTaskUnlocked(landed, src, body);
      return landed;
    });
  }

  /** Read this page's body and bring its tasks back in step with it.
   *
   *  For a caller that landed records on a page that was already written. The
   *  page write's own reconcile ran when the page had no records, so nothing
   *  told the index what the checkboxes say, and a linked completion reads as
   *  open until the page is saved again or the process restarts. The portable
   *  import is the one such caller: it writes every page first and lands the
   *  records after.
   *
   *  A page the index does not hold is a no-op rather than a throw, because a
   *  record naming a page nobody here has is a shape the import already
   *  handles by dropping the link. */
  async reconcileTasksForPage(pageId: string, src?: string): Promise<void> {
    return this.mutate(async () => {
      if (!this.index.has(pageId)) return;
      const entry = this.get(pageId);
      const indexPath = assertInRoot(this.root, path.join(entry.dir, "index.md"));
      const parsed = parsePage(await fs.readFile(indexPath, "utf8"));
      await this.reconcilePageTasksUnlocked(pageId, parsed.markdown, src);
    });
  }

  /** One task by id, or null. A malformed id is refused rather than answered
   *  with a miss, so a caller learns it built the wrong request. */
  getTask(id: string): TaskView | null {
    assertTaskId(id);
    const view = this.taskIndex.view(id);
    return view ? this.attributed(view) : null;
  }

  /** True when a task points at a page that cannot be opened. Such a task is
   *  in no list, because the surface cannot complete what it cannot show. */
  taskPageTrashed(id: string): boolean {
    assertTaskId(id);
    const task = this.taskIndex.get(id);
    return task !== undefined && this.taskHidden(task);
  }

  /** True when this record's completion lives in a note nobody can open.
   *
   *  Only while it is LINKED. A detached record owns its own `done` and its
   *  `page` is a name the row reads back, not a link it depends on, so it
   *  stays visible whatever became of the page. That is what keeps a finished
   *  task in the Logbook after its page is purged (spec row 149). */
  private taskHidden(task: Pick<TaskRecord, "page" | "detachedAt">): boolean {
    return isLinkedTask(task) && this.pageHidden(task.page);
  }

  /** A page in the trash, and a page the index does not hold at all, are one
   *  answer (spec row 148). The second is a folder somebody removed by hand,
   *  or a page whose frontmatter stopped parsing. Either way the note cannot
   *  be opened, and drawing a row whose only action is a write to a note that
   *  is not there is worse than not drawing it. The record itself is left
   *  alone: `rebuild()` reconciles only the pages it walked, so a page it
   *  never reached detaches nothing and the task comes back with the page. */
  private pageHidden(pageId: string | undefined): boolean {
    if (pageId === undefined) return false;
    return !this.index.has(pageId) || this.isDeleted(pageId);
  }

  /** Every task of one list, group-collated, for the caller's own `today`.
   *
   *  No list membership is stored, so this is a pure derivation over the
   *  index plus one date. Tasks whose page is in the trash are in no list,
   *  and the Logbook stops at its window.
   *
   *  `list: "logbook"` is the one branch that does not return records. The
   *  Logbook draws one row per COMPLETION, and a repeating task's completions
   *  live in its `log` while the record itself stays open, so a filter over
   *  records would answer that nothing repeating was ever finished. The
   *  unfiltered read still returns records: the surface fetches everything and
   *  derives its own rows, and it needs the open instance as itself.
   */
  listTasks(today: string, filter: TaskListFilter = {}): TaskView[] {
    assertToday(today);
    // A read that can return a completed task needs the reader's offset, for
    // the same reason it needs their today: `doneAt` is one UTC instant and
    // the day it falls on is theirs. Completing at 23:30 in Dubai would
    // otherwise file the task under yesterday.
    const readsLogbook = filter.list === undefined || filter.list === "logbook";
    if (readsLogbook) assertOffsetMinutes(filter.offsetMinutes);
    const offsetMinutes = filter.offsetMinutes ?? 0;
    if (filter.list === "logbook") {
      return this.logbookRowsFor(today, offsetMinutes, filter.category).map(
        (row) => row.task,
      );
    }
    const windowStart = logbookWindowStart(today);
    const visible = this.taskIndex.views().filter((task) => {
      if (this.taskHidden(task)) return false;
      // The reader's offset, because a completion stays in its list for the
      // rest of THEIR day. Asked in UTC, a task ticked at 23:30 in New York
      // falls into the Logbook while `groupFor`, which is asked in the
      // reader's day, still draws it under Today.
      const list = listOf(task, today, offsetMinutes);
      // A done record with no instant is reachable from a hand edit and from
      // the crash between a note write and its reconcile. `lists.ts` places it
      // deliberately, at the foot of the Logbook under no header, so there is
      // nothing for the window to measure and it must not be dropped.
      if (
        list === "logbook" &&
        task.doneAt !== undefined &&
        doneDayOf(task.doneAt, offsetMinutes) < windowStart
      ) {
        return false;
      }
      if (filter.list && list !== filter.list) return false;
      if (
        filter.category !== undefined &&
        taskCategoryKey(task.category ?? "") !== taskCategoryKey(filter.category)
      ) {
        return false;
      }
      return true;
    });
    const ordered = visible.map((task) => this.attributed(task))
      .sort((a, b) => compareTasks(a, b, today, offsetMinutes));
    // Keep API list/date/evening groups intact. Within each group, project
    // manual category order into that category's existing slots. The Tasks
    // surface reads the same ranks to build its own category-based views.
    const positions = new Map<string, number[]>();
    ordered.forEach((task, index) => {
      if (task.done) return;
      const key = JSON.stringify([
        listOf(task, today, offsetMinutes),
        groupFor(task, today, offsetMinutes).key,
        taskCategoryKey(task.category ?? ""),
      ]);
      const slots = positions.get(key) ?? [];
      slots.push(index); positions.set(key, slots);
    });
    for (const slots of positions.values()) {
      const tasks = slots.map(index => ordered[index]);
      if (!tasks.some(task => task.order !== undefined)) continue;
      tasks.sort((a, b) => compareTaskOrder(a, b, today));
      slots.forEach((index, at) => { ordered[index] = tasks[at]; });
    }
    return ordered;
  }

  /** The Logbook as ROWS: one per completion, each carrying the key a record
   *  id is not.
   *
   *  A daily task finished seven days running is seven rows of one record, so
   *  `listTasks(today, { list: "logbook" })` hands a caller seven objects with
   *  the same `id`, differing only in `doneAt` and `when`. The surface never
   *  meets that, because it fetches every record and derives its own rows. The
   *  two callers that ask the store for the list are the tasks route and MCP,
   *  and an agent keying on `id` collapses the history or mis-attributes it.
   *  So they read this instead, and get the `key` every other consumer of
   *  `logbookRows` already sees, plus whether an untick is offered. */
  listLogbook(
    today: string,
    filter: { offsetMinutes: number; category?: string },
  ): LogbookRow[] {
    assertToday(today);
    assertOffsetMinutes(filter.offsetMinutes);
    return this.logbookRowsFor(today, filter.offsetMinutes, filter.category);
  }

  private logbookRowsFor(
    today: string,
    offsetMinutes: number,
    category: string | undefined,
  ): LogbookRow[] {
    const shown = this.taskIndex
      .views()
      .filter(
        (task) =>
          !this.taskHidden(task) &&
          (category === undefined ||
            taskCategoryKey(task.category ?? "") === taskCategoryKey(category)),
      )
      .map((task) => this.attributed(task));
    return logbookRows(shown, today, offsetMinutes);
  }

  async createTask(input: CreateTaskInput): Promise<TaskView> {
    return this.mutate(async () => {
      assertRepeatUnlinked(input.repeat, input.page);
      this.assertLinkablePageUnlocked(input.page);
      const parsedRefs = parseTaskRefs(input.relatedPageIds);
      for (const pageId of parsedRefs ?? []) this.assertLinkablePageUnlocked(pageId);
      if (input.body !== undefined) assertTaskBody(input.body);
      const now = new Date().toISOString();
      const record = parseTask({
        id: nanoid(),
        title: input.title,
        ...(input.when !== undefined ? { when: input.when } : {}),
        ...(input.time !== undefined ? { time: input.time } : {}),
        ...(input.evening !== undefined ? { evening: input.evening } : {}),
        ...(input.deadline !== undefined ? { deadline: input.deadline } : {}),
        ...(input.category !== undefined ? { category: input.category } : {}),
        ...(parsedRefs !== undefined ? { relatedPageIds: parsedRefs } : {}),
        ...(input.page !== undefined ? { page: input.page } : {}),
        ...(input.anchor !== undefined ? { anchor: input.anchor } : {}),
        ...(input.repeat !== undefined ? { repeat: input.repeat } : {}),
        // An unlinked task owns its completion from the first write, so a
        // reopened one has a field to clear rather than a key to invent.
        ...(input.page === undefined ? { done: false } : {}),
        created: now,
        updated: now,
      });
      await this.writeTaskUnlocked(record, input.src, input.body);
      return this.attributed(this.taskIndex.view(record.id) as TaskView);
    });
  }

  /** The read, the merge and the write are one critical section. `mutate()`
   *  exists because a read-then-write on the in-memory index loses an update
   *  when two of them interleave, and a patch is exactly that shape: both
   *  callers would compute a whole record from the same `current` and the
   *  second write would land whole, dropping the first patch's fields. */
  async updateTask(id: string, patch: UpdateTaskPatch): Promise<TaskView> {
    assertTaskId(id);
    return this.mutate(async () => {
      let current = this.taskIndex.get(id);
      if (!current) throw new NotFoundError(id);
      assertTodayUsage(current, patch);
      if (patch.bodyRev !== undefined && patch.body === undefined) {
        throw new TaskValidationError("bodyRev requires body");
      }
      if (patch.body !== undefined) {
        assertTaskBody(patch.body);
        if (typeof patch.bodyRev !== "string") throw new TaskValidationError("bodyRev is required when editing notes");
        const body = await readTaskBody(this.root, id);
        const currentBodyRev = hashRev(body);
        if (currentBodyRev !== patch.bodyRev) {
          throw Object.assign(new Error("Notes changed elsewhere. Reload the task and try again."), {name: "TaskBodyConflictError", currentBodyRev});
        }
      }
      if (patch.relatedPageIds !== undefined && patch.relatedPageIds !== null) {
        for (const pageId of parseTaskRefs(patch.relatedPageIds) ?? []) {
          if (!current.relatedPageIds?.includes(pageId)) this.assertLinkablePageUnlocked(pageId);
        }
      }
      // A repeating task is never linked and never detached: the schema
      // refuses `repeat` beside `page`, so its completion can only be the
      // rule's, and the branch below cannot compete with the note's.
      //
      // `current.done` on a record that also carries a rule is a shape only a
      // hand edit or an import can make (the patch path refuses it). Such a
      // record owns its completion through `done` and the untick belongs to
      // that, not to the log, so it takes the ordinary path below.
      const ownsItsDone = patch.done === false && current.done === true;
      if (patch.done !== undefined && current.repeat && !ownsItsDone) {
        await this.advanceTaskUnlocked(current, patch);
        return this.attributed(this.taskIndex.view(id) as TaskView);
      }
      if (patch.done !== undefined && isLinkedTask(current)) {
        // A linked task's completion lives in the note, so completing one
        // from Tasks or unticking one from the Logbook writes the checkbox
        // and lets the reconcile derive the rest. Two files, one `mutate()`.
        assertOnlyCompletion(patch, "a linked task's done");
        // A task whose page is hidden is in no list, and the same answer is
        // owed to a caller that reaches it by id: a refusal naming the page,
        // never a `NotFoundError` thrown out of the lock by `this.get`.
        this.assertLinkablePageUnlocked(current.page);
        await this.writeLinkedCheckboxUnlocked(current, patch.done, patch.src);
        current = this.taskIndex.get(id);
        if (!current) throw new NotFoundError(id);
        // Still linked means the note answered and the reconcile wrote it.
        // Otherwise the line went between the list being drawn and this
        // write, the reconcile detached the record, and the record owns its
        // completion now, so the ordinary path below applies it.
        if (isLinkedTask(current)) {
          return this.attributed(this.taskIndex.view(id) as TaskView);
        }
      }
      await this.writeTaskUnlocked(applyTaskPatch(current, patch), patch.src, patch.body);
      return this.attributed(this.taskIndex.view(id) as TaskView);
    });
  }

  /** Membership stays in the task record. Destination order is prepared first:
   * if its subsequent category write fails, that rank is dormant and the old
   * category/order still answer correctly. No second task file is rewritten. */
  async moveTask(id: string, input: TaskMoveInput, src?: string): Promise<TaskView> {
    assertTaskId(id);
    const parsed = taskMoveSchema.safeParse(input);
    if (!parsed.success) throw new TaskValidationError(parsed.error.issues[0]?.message ?? "invalid task move");
    return this.mutate(async () => {
      const record = this.taskIndex.get(id);
      if (!record) throw new NotFoundError(id);
      if (this.taskHidden(record)) throw new TaskValidationError("This task is no longer available to move.");
      let plan: ReturnType<typeof planTaskMove>;
      try { plan = planTaskMove(this.allTaskViews(), id, parsed.data); }
      catch (error) { throw new TaskValidationError(error instanceof Error ? error.message : "invalid task move"); }
      const category = taskCategoryKey(parsed.data.category ?? "");
      const next = {...this.taskOrder, [category]: plan.order};
      await writeTaskOrder(this.root, next);
      this.taskOrder = next;
      scheduleCommit(this.root);
      if (taskCategoryKey(record.category ?? "") !== category) {
        await this.writeTaskUnlocked(applyTaskPatch(record, {category: parsed.data.category}), src);
      } else {
        emitStore({type: "task", id, src});
      }
      return this.getTask(id)!;
    });
  }

  async deleteTask(id: string, src?: string): Promise<void> {
    assertTaskId(id);
    await this.mutate(async () => {
      // Inside the lock, because `deleteTaskUnlocked` removes unconditionally:
      // outside it, a delete racing a create removes a record minted after the
      // check passed and still answers 200.
      if (!this.taskIndex.get(id)) throw new NotFoundError(id);
      await this.deleteTaskUnlocked(id, src);
    });
  }

  /** THE MARK THAT THIS INSTANCE'S REMINDER HAS FIRED.
   *
   *  Its own method rather than a patch, because `applyTaskPatch` clears
   *  `remindedAt` whenever the day or the clock moves, and a reminder writing
   *  through that path would clear the mark it is setting. It writes one field
   *  and touches nothing else, not even `updated`: the record did not change
   *  for the person, and a bumped `updated` would reorder nothing but would
   *  read in a git diff as an edit nobody made.
   */
  async markTaskReminded(id: string, at: string): Promise<TaskView> {
    assertTaskId(id);
    return this.mutate(async () => {
      const current = this.taskIndex.get(id);
      if (!current) throw new NotFoundError(id);
      await this.writeTaskUnlocked(parseTask({ ...current, remindedAt: at }));
      return this.attributed(this.taskIndex.view(id) as TaskView);
    });
  }

  /** THE ONE OPEN INSTANCE, MOVED ON.
   *
   *  Completing a repeating task is not a `done` to write. The rule owns where
   *  the series goes next, so the completion joins `log` and `when` moves to
   *  the first day the rule names after the later of today and the day this
   *  instance was owed, and `done` is never set: a record carrying both would
   *  stand in the Logbook and in Today at once. Unticking is that read
   *  backwards, on the newest entry and no other.
   *
   *  One record, one `atomicWrite`, one `task` event, so there is no half
   *  state to journal: `advance` and `revert` are pure and the whole change is
   *  the one file this writes.
   *
   *  `RecurrenceError` is turned into a validation refusal rather than allowed
   *  out. Both of its reachable reasons are already refused above this line,
   *  `no-repeat` by the `repeat` check in `updateTask` and `bad-today` by
   *  `assertTodayUsage`, so anything arriving here is a caller Brain has not
   *  thought of, and it is owed a 400 naming the reason rather than a 500.
   *
   *  Caller owns mutate(). */
  private async advanceTaskUnlocked(
    current: TaskRecord,
    patch: UpdateTaskPatch,
  ): Promise<void> {
    // A completion moves `when`, so a `when` in the same call would be two
    // answers to where the task goes next, and a silently dropped one is the
    // worse of the two. The caller sends them as two requests.
    assertOnlyCompletion(patch, "a repeating task's completion");
    // TWO TICKS OF ONE INSTANCE. Completing a repeat is not idempotent: each
    // one appends an entry and moves `when` a rule date on, so a double press,
    // a retried request or a second tab would silently skip a period.
    // `mutate()` serialises them, so the second read is of the already
    // advanced record and cannot notice on its own. The caller sends the
    // `when` it was looking at, and this is where a stale one is refused.
    // `when` is the whole of what a completion depends on, so no task `rev`
    // is needed for it.
    if (
      patch.expectedWhen !== undefined &&
      patch.expectedWhen !== (current.when ?? null)
    ) {
      throw new TaskConflictError(
        "this task has already moved on: reload and try again",
        current.when,
      );
    }
    const at = new Date().toISOString();
    let next: TaskRecord;
    try {
      next = patch.done
        ? advance(current, { completedAt: at, today: patch.today as string })
        : revert(current);
    } catch (error) {
      if (error instanceof RecurrenceError) {
        throw new TaskValidationError(error.message);
      }
      throw error;
    }
    await this.writeTaskUnlocked(parseTask({ ...next, updated: at }), patch.src);
  }

  /** A page id passes the schema on its shape alone, which is not enough. A
   *  task linked to a page that is not there refuses every title and every
   *  completion for the rest of its life, because both are the note line's to
   *  own; one linked to a trashed page is hidden from every list, so the
   *  caller is told it worked and can never see it.
   *
   *  Caller owns mutate(). */
  private assertLinkablePageUnlocked(pageId: string | undefined): void {
    if (pageId === undefined) return;
    if (!this.index.has(pageId)) {
      throw new TaskValidationError(`page not found: ${pageId}`);
    }
    if (this.isDeleted(pageId)) {
      throw new TaskValidationError(`page is in the trash: ${pageId}`);
    }
  }

  /** Caller owns mutate(). With no `body` the file's own body is kept. */
  private async writeTaskUnlocked(
    task: TaskRecord,
    src?: string,
    body?: string,
  ): Promise<void> {
    await writeTaskFile(this.root, task, body);
    this.taskIndex.put(task);
    scheduleCommit(this.root);
    emitStore({ type: "task", id: task.id, src });
  }

  /** Bring this page's tasks back in step with the lines it now has.
   *
   *  Everything the reconcile decides is decided in `lib/tasks/reconcile.ts`,
   *  which has no filesystem and no clock. This applies the decisions: it
   *  refreshes the anchor and the title cache, recomputes `done` from the
   *  checkbox into the in-memory index, and detaches a task whose line is
   *  gone. It never creates a task, because a checkbox becomes a task only
   *  through the gesture, and it never deletes one, because a person's task
   *  is not the note's to discard.
   *
   *  The record file is written only when a stored field changed. An anchor
   *  that moved, a title that was edited and a completion that flipped are all
   *  stored; a line that stayed put is not, so opening and saving a page does
   *  not rewrite every task under it.
   *
   *  Caller owns mutate(). */
  private async reconcilePageTasksUnlocked(
    pageId: string,
    markdown: string,
    src?: string,
  ): Promise<void> {
    // TASKS OFF: THE NOTE IS THE ONLY THING A TICK WRITES.
    //
    // Every page save runs this, from all eight call sites. Without the
    // guard a `- [x]` typed while the module is off would rewrite the record
    // under `_tasks/` and emit a `task` event for a surface nobody can see,
    // and a line whose checkbox the writer deleted would detach its record.
    // Skipped whole: nothing is written, nothing is detached, nothing is
    // emitted, and the task files are exactly what the switch found. The next
    // save of this note after the module comes back reconciles it, and the
    // existing checkbox-aware merge takes the note's state as the truth for
    // the tick, which is the whole of "nothing is lost and nothing conflicts".
    if (!this.tasksEnabled()) return;
    const records = this.taskIndex.byPage(pageId);
    if (records.length === 0) return;
    const at = now();
    const decisions = reconcilePageTasks({
      page: pageId,
      lines: parseTaskLines(markdown),
      tasks: records.map((task) => ({
        task,
        done: this.taskIndex.view(task.id)?.done ?? false,
      })),
      at,
    });

    for (const bound of decisions.rebound) {
      const task = this.taskIndex.get(bound.id);
      if (!task) continue;
      if (bound.recordChanged) {
        const next: Record<string, unknown> = {
          ...task,
          anchor: bound.anchor,
          title: bound.title,
          updated: at,
        };
        // `done` itself is never written for a linked task. Its instant is,
        // because the Logbook orders on it and the note holds no timestamp,
        // so the write that flipped the checkbox is where it comes from.
        if (bound.doneAt === undefined) delete next.doneAt;
        else next.doneAt = bound.doneAt;
        await this.tryTaskWriteUnlocked(bound.id, () =>
          this.writeTaskUnlocked(parseTask(next), src),
        );
      }
      // After the write, and whether or not it landed: the note is where this
      // was read from, so the view matches the note even when the file behind
      // it could not be rewritten.
      this.taskIndex.setLinkedDone(bound.id, bound.done);
    }

    for (const gone of decisions.detached) {
      await this.tryTaskWriteUnlocked(gone.id, () =>
        this.detachTaskUnlocked(gone.id, gone, src),
      );
    }
  }

  /** One record's write, which must never take a note edit down with it.
   *
   *  `writeTaskFile` rethrows everything that is not `ENOENT`, which is the
   *  rule that stops a hand-broken record being silently overwritten. Without
   *  this, one unreadable file under `_tasks/` would make every save of every
   *  page that holds a task fail, and a person would lose the edit they were
   *  making rather than the record they had already broken.
   *
   *  Caller owns mutate(). */
  private async tryTaskWriteUnlocked(
    id: string,
    write: () => Promise<void>,
  ): Promise<void> {
    try {
      await write();
    } catch (error) {
      console.error(
        `[brain/tasks] could not write ${TASKS_DIR}/${id}.md during reconcile, leaving it for the next one: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  /** Move a linked task's checkbox in its note, and let the reconcile read the
   *  completion back off it.
   *
   *  The note is the truth for a linked task, so this is the only way its
   *  `done` can move. It takes no `expectedRev`: the mutation lock is held,
   *  the body was read inside it, and the one silent merge in `writePage`
   *  exists for a client that loaded a body earlier. There is no such client
   *  here, so there is nothing to conflict with and this write cannot 409.
   *
   *  Caller owns mutate(). */
  private async writeLinkedCheckboxUnlocked(
    task: TaskRecord,
    checked: boolean,
    src?: string,
  ): Promise<void> {
    const pageId = task.page;
    if (pageId === undefined) return;
    const e = this.get(pageId);
    const indexPath = assertInRoot(this.root, path.join(e.dir, "index.md"));
    const parsed = parsePage(await fs.readFile(indexPath, "utf8"));
    const lines = parseTaskLines(parsed.markdown);
    // Which line is this task's is the reconcile's question, asked the same
    // way here so the answer cannot differ from the one the page write gets.
    const decisions = reconcilePageTasks({
      page: pageId,
      lines,
      tasks: this.taskIndex.byPage(pageId).map((record) => ({
        task: record,
        done: this.taskIndex.view(record.id)?.done ?? false,
      })),
      at: now(),
    });
    const bound = decisions.rebound.find((rebind) => rebind.id === task.id);
    const body =
      bound === undefined
        ? parsed.markdown
        : withCheckbox(parsed.markdown, lines[bound.index].index, checked);
    if (body !== parsed.markdown) {
      const fresh = parsed.meta;
      e.meta = {
        ...fresh,
        id: fresh.id || e.meta.id,
        title: fresh.title || e.meta.title,
        order: fresh.order || e.meta.order,
        created: fresh.created || e.meta.created,
        updated: fresh.updated || e.meta.updated,
      } as PageMeta;
      e.meta.updated = now();
      e.meta.updatedBy = "me";
      // THE BARRIER STAYS UP. `writePage` clears it only after a write has
      // survived the rev check the barrier forces, because the fence exists
      // for the tab that has not seen the structural move. This write passes
      // no rev at all, and the tab whose completion it is has not seen the
      // move either, so clearing it here would hand that tab's next save a
      // silent merge against a baseline the page no longer has. The barrier
      // comes down on the first real page write, where it always did.
      const content = serializeLivePage(e.meta, body);
      await atomicWrite(indexPath, content);
      emitStore({ type: "write", id: pageId, rev: hashRev(content), src });
    }
    // Always, even when the token was already where it should be: this is
    // where a task whose line has gone learns that, and detaches.
    await this.reconcilePageTasksUnlocked(pageId, body, src);
    scheduleCommit(this.root);
  }

  /** The task keeps its last known title, schedule and category, keeps `page`
   *  so the row can read "line removed from <page>", keeps `anchor` as the
   *  last place the line was, and takes ownership of its completion. Without
   *  that last part the record comes back from disk with `done` undefined,
   *  which reads as reopened, and a finished task reappears in Today.
   *
   *  Caller owns mutate(). */
  private async detachTaskUnlocked(
    id: string,
    lastKnown: { detachedAt: string; done: boolean; doneAt?: string },
    src?: string,
  ): Promise<void> {
    const task = this.taskIndex.get(id);
    if (!task) return;
    const next: Record<string, unknown> = {
      ...task,
      detachedAt: lastKnown.detachedAt,
      done: lastKnown.done,
      updated: lastKnown.detachedAt,
    };
    if (lastKnown.doneAt === undefined) delete next.doneAt;
    else next.doneAt = lastKnown.doneAt;
    await this.writeTaskUnlocked(parseTask(next), src);
  }

  /** What a purged subtree does to the tasks that pointed into it.
   *
   *  An open linked task goes with the page: keeping it would fill the Inbox
   *  with the tails of pages somebody deliberately threw away. A done one
   *  stays, detached, because the Logbook is a record of what was finished
   *  and deleting the page does not unfinish it. A task that had already
   *  detached is nobody's to touch; its page id is a name now, not a link.
   *
   *  Caller owns mutate(). */
  private async purgeSubtreeTasksUnlocked(pageIds: Set<string>): Promise<void> {
    const at = now();
    for (const task of this.taskIndex.all()) {
      if (task.page === undefined || !pageIds.has(task.page)) continue;
      if (!isLinkedTask(task)) continue;
      const done = this.taskIndex.view(task.id)?.done ?? false;
      await this.tryTaskWriteUnlocked(task.id, () =>
        done
          ? this.detachTaskUnlocked(task.id, {
              detachedAt: at,
              done: true,
              doneAt: task.doneAt ?? at,
            })
          : this.deleteTaskUnlocked(task.id),
      );
    }
  }

  /** Caller owns mutate(). */
  private async deleteTaskUnlocked(id: string, src?: string): Promise<void> {
    await deleteTaskFile(this.root, id);
    this.taskIndex.remove(id);
    scheduleCommit(this.root);
    emitStore({ type: "task", id, src });
  }
}

/** A task id reaches a path the same way a page id does, so it is checked
 *  against the bounded rule before any `path.join`. */
function assertTaskId(id: string): void {
  if (!TASK_ID_RE.test(id)) {
    throw new TaskValidationError(`invalid task id: ${JSON.stringify(id)}`);
  }
}

const TASK_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** The caller's own local calendar day. The server never substitutes its own:
 *  a UTC "today" flips the list at 03:00 in Moscow and a day early in Dubai. */
function assertToday(today: string | undefined): asserts today is string {
  if (typeof today !== "string" || !TASK_DAY_RE.test(today)) {
    throw new TaskValidationError("bad_today");
  }
}

/** The checkbox token is `TASK_TOKEN_RE` from `lib/tasks/task-lines.ts`, the
 *  same marker `parseTaskLines` reads. The line number comes from
 *  `parseTaskLines`, which splits on /\r?\n/; splitting on "\n" alone and
 *  joining the same way agrees with it on every index and returns a CRLF
 *  body byte for byte. */
function withCheckbox(
  markdown: string,
  line: number,
  checked: boolean,
): string {
  const lines = markdown.split("\n");
  const raw = lines[line];
  if (raw === undefined) return markdown;
  const next = raw.replace(
    TASK_TOKEN_RE,
    (_match, head: string, _token: string, tail: string) =>
      `${head}${checked ? "x" : " "}${tail}`,
  );
  if (next === raw) return markdown;
  lines[line] = next;
  return lines.join("\n");
}

/** A completion that cannot carry anything else.
 *
 *  A LINKED task's completion is a write to its note, and the note cannot hold
 *  a schedule or a category, so the two would be two files written for two
 *  unrelated reasons under one result. A REPEATING task's completion moves
 *  `when` itself, so a `when` beside it is a second answer to where the task
 *  goes next. Either way the caller sends two requests and learns which of
 *  them failed. */
function assertOnlyCompletion(patch: UpdateTaskPatch, subject: string): void {
  const others: (keyof UpdateTaskPatch)[] = [
    "title",
    "when",
    "time",
    "evening",
    "deadline",
    "category",
    "relatedPageIds",
    "body",
    "repeat",
  ];
  for (const key of others) {
    if (patch[key] !== undefined) {
      throw new TaskValidationError(
        `${key} cannot be set in the same call as ${subject}`,
      );
    }
  }
}

/** `today` is the one parameter the server cannot derive, and a repeating task
 *  needs it on completion because the next occurrence comes off
 *  max(when, today). Nothing else takes it, so anywhere else it is a caller
 *  mistake worth hearing about rather than a value to ignore. */
function assertTodayUsage(current: TaskRecord, patch: UpdateTaskPatch): void {
  const completingRepeat = patch.done === true && current.repeat !== undefined;
  if (patch.today !== undefined && !completingRepeat) {
    throw new TaskValidationError(
      "today is only accepted when completing a repeating task",
    );
  }
  if (completingRepeat) assertToday(patch.today);
}

/** A task that came from a note line cannot repeat (decision 14). Otherwise
 *  every completion would have to write `[ ]` back into somebody's document
 *  every morning.
 *
 *  The schema refuses the same pair, in the words of its own two fields. This
 *  says it in the words a person would use, and it says it for a DETACHED
 *  record too: that one has no line left, and the reason it still cannot
 *  repeat is the note it came from rather than a `page` key it happens to
 *  carry. */
function assertRepeatUnlinked(
  repeat: TaskRepeat | null | undefined,
  page: string | undefined,
): void {
  if (repeat === undefined || repeat === null || page === undefined) return;
  throw new TaskValidationError("a task that came from a note line cannot repeat");
}

/** The one shape a rev conflict is allowed to resolve silently.
 *
 *  `mergeCheckboxStates` decides it. This only answers the two questions that
 *  belong to the page write: whether there is a base body to merge from, and
 *  whether the structure barrier is up. The barrier means a structural write
 *  moved this body in a way a line index cannot follow, and it already refuses
 *  a byte-identical body, so it refuses a merge for the same reason.
 */
function mergeConcurrentTicks(
  parsed: { meta: Partial<PageMeta>; markdown: string },
  expectedMarkdown: string | undefined,
  markdown: string,
): CheckboxMergeResult {
  if (parsed.meta.structureWriteBarrier === true) return { ok: false };
  if (expectedMarkdown === undefined) return { ok: false };
  // All three through the same function. The merge compares the three bodies
  // line by line from both ends, so one body carrying a trailing blank the
  // other two do not have makes every shared tail zero, and only a tick ABOVE
  // the client's first edit could ever come back. The client's body is the
  // one that carries it: Milkdown's serializer ends a body with a newline,
  // and `parsePage` and the stored baseline are both trimmed already.
  return mergeCheckboxStates(
    canonicalPageMarkdown(expectedMarkdown),
    canonicalPageMarkdown(markdown),
    parsed.markdown,
  );
}

function assertTaskBody(body: unknown): asserts body is string {
  if (!taskBodySchema.safeParse(body).success) throw new TaskValidationError("notes must be text up to 100000 characters");
}
function parseTaskRefs(refs: unknown): string[] | undefined {
  const parsed = taskRecordFields.shape.relatedPageIds.safeParse(refs);
  if (!parsed.success) throw new TaskValidationError("relatedPageIds must be up to 64 unique page ids");
  return parsed.data;
}

function parseTask(raw: unknown): TaskRecord {
  const parsed = parseTaskRecord(raw);
  if (!parsed.ok) throw new TaskValidationError(parsed.reason);
  return parsed.task;
}

function assignOrClear(
  target: Record<string, unknown>,
  key: string,
  value: unknown,
): void {
  if (value === undefined) return;
  if (value === null) delete target[key];
  else target[key] = value;
}

function applyTaskPatch(
  current: TaskRecord,
  patch: UpdateTaskPatch,
): TaskRecord {
  assertRepeatUnlinked(patch.repeat, current.page);
  // A rule belongs to a task that is still going. On a DONE record it would
  // describe a series with no open instance: `listOf` files the record in the
  // Logbook because `done` is true, and the rule promises a next occurrence
  // nothing will ever write. The surface does not offer the chip on a done
  // row; this is the same answer for a caller that asks anyway.
  if (patch.repeat !== undefined && patch.repeat !== null && current.done) {
    throw new TaskValidationError(
      "a task that is already done cannot take a repeat rule",
    );
  }
  const next: Record<string, unknown> = { ...current };
  if (patch.title !== undefined) {
    // The note line is a linked task's title. The copy in the file is a cache
    // for list rendering and writing over it would make it a second answer.
    // A detached record has no line left to own it, so the title is its own
    // again.
    if (isLinkedTask(current)) {
      throw new TaskValidationError(
        "title is owned by the note line of a linked task",
      );
    }
    next.title = patch.title;
  }
  if (patch.when !== undefined && patch.when !== null && current.repeat) {
    // A reschedule moves THIS instance and leaves the rule where it is, which
    // is `advance`'s other path and the reason no Skip control exists: moving
    // the daily to Thursday is also skipping Tuesday and Wednesday, because
    // there is only ever one open instance.
    next.when = advance(current, { to: patch.when }).when;
  } else {
    assignOrClear(next, "when", patch.when);
  }
  assignOrClear(next, "deadline", patch.deadline);
  // A CLOCK WITH NO DAY NAMES NO INSTANT. `time` and `evening` are both
  // statements about a day, so a patch that parks the task or sends it back to
  // the Inbox takes the clock it finds with it. Without this a plain "move to
  // Someday" would come back as a 400 naming a field the caller never sent.
  //
  // Only the clock ALREADY on the record, and only when this patch moved the
  // day. A clock the caller names in the same call is theirs, and it falls
  // through to `parseTask` below, which refuses it in the same words
  // `createTask` refuses it in. Dropping it instead would answer 200 to a
  // request that was not carried out, and bump `updated` and write a file and
  // emit an event for a change nobody made.
  const landsOnADay = typeof next.when === "string" && next.when !== "someday";
  if (patch.when !== undefined && !landsOnADay) {
    delete next.time;
    delete next.evening;
  }
  assignOrClear(next, "time", patch.time);
  assignOrClear(next, "evening", patch.evening);
  // THE MARK IS ABOUT ONE INSTANT, and both of these move it. A reminder that
  // already fired for 13:00 today has nothing to say about 18:00 tomorrow, so
  // the edit re-arms it. Anything else leaves the mark where it is.
  if (patch.when !== undefined || patch.time !== undefined) {
    delete next.remindedAt;
  }
  assignOrClear(next, "category", patch.category);
  assignOrClear(next, "relatedPageIds", patch.relatedPageIds);
  assignOrClear(next, "repeat", patch.repeat);
  // `log` STAYS when the rule goes. Stopping a repeat leaves the instance as
  // an ordinary task, and its completions are the Logbook's: up to thirty
  // days of rows, one of which may be the row the person is looking at when
  // they pick "Don't repeat". They are read-only history from here on, and
  // `logbookRows` draws them whether or not a rule is still there.
  if (patch.done !== undefined) {
    // A linked task is completed by its checkbox, so `updateTask` writes the
    // note and the reconcile derives this. A detached one owns its own
    // completion again and lands here.
    if (isLinkedTask(current)) {
      throw new TaskValidationError("done is not stored for a linked task");
    }
    next.done = patch.done;
    // A full UTC instant. The Logbook day is the reader's own, derived from
    // this instant in their zone, so the server writes the instant and makes
    // no guess about which calendar day it falls on.
    if (patch.done) next.doneAt = new Date().toISOString();
    else delete next.doneAt;
  }
  next.updated = new Date().toISOString();
  return parseTask(next);
}

/** Real offsets run from -12:00 to +14:00. Anything outside that is a caller
 *  sending milliseconds or a sign error, not a timezone. */
const MAX_OFFSET_MINUTES = 840;

function assertOffsetMinutes(value: number | undefined): void {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    Math.abs(value) > MAX_OFFSET_MINUTES
  ) {
    throw new TaskValidationError("bad_offset");
  }
}

/** The order the lists are read in on the surface. */
const TASK_LIST_ORDER: ListName[] = [
  "inbox",
  "today",
  "upcoming",
  "someday",
  "logbook",
];

function compareTasks(
  a: TaskView,
  b: TaskView,
  today: string,
  offsetMinutes: number,
): number {
  // Same offset `groupFor` is given two lines down. Without it the block a
  // row is sorted into and the header it is drawn under are two answers, and
  // a completion made this evening sorts to the Logbook under a Today header.
  const listA = listOf(a, today, offsetMinutes);
  const listB = listOf(b, today, offsetMinutes);
  if (listA !== listB) {
    return TASK_LIST_ORDER.indexOf(listA) - TASK_LIST_ORDER.indexOf(listB);
  }
  const byGroup = compareGroups(
    groupFor(a, today, offsetMinutes),
    groupFor(b, today, offsetMinutes),
  );
  return byGroup !== 0 ? byGroup : compareInGroup(a, b, listA);
}

function deslug(name: string): string {
  return name
    .replace(/-/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\w/, (c) => c.toUpperCase());
}

/** `skipBase` starts the search at `<base>-2` instead of at `base`, for the
 *  one name a caller may not hand out even when the folder is free. See
 *  `Store.appReservesChildDir`. */
async function uniqueDir(
  parentDir: string,
  base: string,
  skipBase = false,
): Promise<string> {
  let n = skipBase ? 2 : 1;
  let name = skipBase ? `${base}-${n}` : base;
  for (;;) {
    const dir = path.join(parentDir, name);
    try {
      await fs.mkdir(dir, { recursive: false });
      try {
        await syncDirectory(parentDir);
      } catch (error) {
        await fs.rmdir(dir).catch(() => undefined);
        throw error;
      }
      return dir;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      name = `${base}-${++n}`;
    }
  }
}

/** Pick a free destination without touching the tree. The combined page-ref
 * intent must be durable before its first filesystem mutation; the Store mutex
 * is the only supported writer, so the read-only reservation stays stable. */
async function availableUniqueDir(
  parentDir: string,
  base: string,
  skipBase = false,
): Promise<string> {
  let n = skipBase ? 2 : 1;
  let name = skipBase ? `${base}-${n}` : base;
  for (;;) {
    const dir = path.join(parentDir, name);
    try {
      await fs.lstat(dir);
      name = `${base}-${++n}`;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return dir;
      throw error;
    }
  }
}

const BLOCKED_ATTACHMENT_MIME = new Set([
  "text/html",
  "application/xhtml+xml",
  "application/javascript",
  "text/javascript",
  "application/xml",
  "text/xml",
  "image/svg+xml",
]);

function normalizeNotionId(input: string): string {
  const notionId = input.replace(/-/g, "").toLowerCase();
  if (!NOTION_ID_RE.test(notionId)) {
    throw new NotionImportConflictError(
      "invalid_notion_id",
      "notionId must be a 32-character hexadecimal id",
    );
  }
  return notionId;
}

function normalizeOptionalNotionId(input: unknown): string | undefined {
  return typeof input === "string" ? normalizeNotionId(input) : undefined;
}

function normalizeSourceHash(input: string): string {
  const sourceHash = input.toLowerCase();
  if (!SOURCE_HASH_RE.test(sourceHash)) {
    throw new NotionImportConflictError(
      "invalid_source_hash",
      "sourceHash must be a 64-character sha256 hex digest",
    );
  }
  return sourceHash;
}

function normalizeReservationToken(input: string): string {
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(input)) {
    throw new NotionImportConflictError(
      "reservation_mismatch",
      "invalid notion reservation token",
    );
  }
  return input;
}

function assertNotionPlacementId(
  value: string | null,
  field: "parentId" | "beforeId",
): void {
  if (
    value !== null &&
    (!PAGE_ID_RE.test(value) || value.length < 1 || value.length > 128)
  ) {
    throw new NotionImportConflictError(
      "reservation_mismatch",
      `${field} must be null or a valid Brain page id`,
    );
  }
}

function reservationTokenMatches(left: string, right: string): boolean {
  const leftHash = createHash("sha256").update(left).digest();
  const rightHash = createHash("sha256").update(right).digest();
  return timingSafeEqual(leftHash, rightHash);
}

function reservationTokenSha256(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function reservationTokenHashMatches(token: string, expectedHash: string): boolean {
  if (!SOURCE_HASH_RE.test(expectedHash)) return false;
  return timingSafeEqual(
    Buffer.from(reservationTokenSha256(token), "hex"),
    Buffer.from(expectedHash, "hex"),
  );
}

function notionAbortReceipt(meta: Partial<PageMeta>): NotionAbortReceipt | undefined {
  const hasAny = NOTION_ABORT_META_FIELDS.some(
    (field) => meta[field] !== undefined,
  );
  if (!hasAny) return undefined;
  if (
    typeof meta.notionAbortId !== "string" ||
    typeof meta.notionAbortSourceHash !== "string" ||
    typeof meta.notionAbortTokenSha256 !== "string" ||
    (meta.notionAbortStatus !== "detached" &&
      meta.notionAbortStatus !== "aborted") ||
    typeof meta.notionAbortStagingRemoved !== "boolean" ||
    typeof meta.notionAbortCompletedAt !== "string" ||
    !Number.isFinite(Date.parse(meta.notionAbortCompletedAt))
  ) {
    throw new Error("invalid notion abort receipt fields");
  }
  const notionId = normalizeNotionId(meta.notionAbortId);
  const sourceHash = normalizeSourceHash(meta.notionAbortSourceHash);
  if (!SOURCE_HASH_RE.test(meta.notionAbortTokenSha256)) {
    throw new Error("invalid notion abort receipt token hash");
  }
  for (const field of NOTION_IMPORT_META_FIELDS.slice(7)) {
    if (meta[field] !== undefined) {
      throw new Error("notion abort receipt still contains reservation state");
    }
  }
  const boundNotionId = normalizeOptionalNotionId(meta.notionId);
  if (
    (meta.notionAbortStatus === "detached" && boundNotionId !== undefined) ||
    (meta.notionAbortStatus === "aborted" && boundNotionId !== notionId)
  ) {
    throw new Error("notion abort receipt binding does not match its status");
  }
  return {
    notionId,
    sourceHash,
    tokenSha256: meta.notionAbortTokenSha256,
    status: meta.notionAbortStatus,
    stagingRemoved: meta.notionAbortStagingRemoved,
    completedAt: meta.notionAbortCompletedAt,
  };
}

function clearNotionAbortReceipt(meta: PageMeta): PageMeta {
  const next = { ...meta };
  next.notionAbortId = undefined;
  next.notionAbortSourceHash = undefined;
  next.notionAbortTokenSha256 = undefined;
  next.notionAbortStatus = undefined;
  next.notionAbortStagingRemoved = undefined;
  next.notionAbortCompletedAt = undefined;
  return next;
}

function notionLeaseRemainingMs(
  startedInput: string | undefined,
  timestamp = Date.now(),
): number {
  const started = Date.parse(startedInput ?? "");
  const age = timestamp - started;
  if (!Number.isFinite(started) || age < 0 || age >= NOTION_RESERVATION_TTL_MS) {
    return 0;
  }
  return NOTION_RESERVATION_TTL_MS - age;
}

function isNotionLeaseFresh(
  startedInput: string | undefined,
  timestamp = Date.now(),
): boolean {
  return notionLeaseRemainingMs(startedInput, timestamp) > 0;
}

function normalizeNotionStagingLimits(
  input: Partial<NotionStagingLimits> | undefined,
): NotionStagingLimits {
  const limits = { ...DEFAULT_NOTION_STAGE_LIMITS, ...input };
  if (!Number.isSafeInteger(limits.maxFiles) || limits.maxFiles <= 0) {
    throw new Error("notion staging maxFiles must be a positive safe integer");
  }
  if (!Number.isSafeInteger(limits.maxBytes) || limits.maxBytes <= 0) {
    throw new Error("notion staging maxBytes must be a positive safe integer");
  }
  if (!Number.isSafeInteger(limits.minFreeBytes) || limits.minFreeBytes < 0) {
    throw new Error("notion staging minFreeBytes must be a non-negative safe integer");
  }
  return limits;
}

function parseMoveIntent(raw: string): MoveIntent {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error("invalid cross-parent move intent JSON");
  }
  if (!value || typeof value !== "object") {
    throw new Error("invalid cross-parent move intent");
  }
  const candidate = value as Partial<MoveIntent>;
  const validParent = (parentId: unknown) =>
    parentId === null ||
    (typeof parentId === "string" && PAGE_ID_RE.test(parentId));
  const nest = candidate.pageRefNest as
    | Partial<NonNullable<MoveIntent["pageRefNest"]>>
    | undefined;
  const targetPage = nest?.targetPage as
    | Partial<NonNullable<NonNullable<MoveIntent["pageRefNest"]>["targetPage"]>>
    | undefined;
  const destinationPageRef = candidate.destinationPageRef as
    | Partial<NonNullable<MoveIntent["destinationPageRef"]>>
    | undefined;
  const originPageRef = candidate.originPageRef as
    | Partial<NonNullable<MoveIntent["originPageRef"]>>
    | undefined;
  const validTargetPage =
    targetPage === undefined ||
    (targetPage !== null &&
      typeof targetPage === "object" &&
      typeof targetPage.pageId === "string" &&
      PAGE_ID_RE.test(targetPage.pageId) &&
      targetPage.pageId === candidate.targetParentId &&
      typeof targetPage.indexFile === "string" &&
      Boolean(targetPage.indexFile) &&
      !path.isAbsolute(targetPage.indexFile) &&
      path.basename(targetPage.indexFile) === "index.md" &&
      typeof targetPage.beforeRaw === "string" &&
      typeof targetPage.beforeRev === "string" &&
      REV_TOKEN_RE.test(targetPage.beforeRev) &&
      hashRev(targetPage.beforeRaw) === targetPage.beforeRev &&
      typeof targetPage.afterRaw === "string" &&
      typeof targetPage.afterRev === "string" &&
      REV_TOKEN_RE.test(targetPage.afterRev) &&
      hashRev(targetPage.afterRaw) === targetPage.afterRev &&
      targetPage.beforeRev !== targetPage.afterRev &&
      parsePage(targetPage.beforeRaw).meta.id === targetPage.pageId &&
      parsePage(targetPage.afterRaw).meta.id === targetPage.pageId);
  const validDestinationPageRef =
    destinationPageRef === undefined ||
    (destinationPageRef !== null &&
      typeof destinationPageRef === "object" &&
      typeof destinationPageRef.pageId === "string" &&
      PAGE_ID_RE.test(destinationPageRef.pageId) &&
      destinationPageRef.pageId === candidate.targetParentId &&
      typeof destinationPageRef.indexFile === "string" &&
      Boolean(destinationPageRef.indexFile) &&
      !path.isAbsolute(destinationPageRef.indexFile) &&
      path.basename(destinationPageRef.indexFile) === "index.md" &&
      typeof destinationPageRef.beforeRaw === "string" &&
      typeof destinationPageRef.beforeRev === "string" &&
      REV_TOKEN_RE.test(destinationPageRef.beforeRev) &&
      hashRev(destinationPageRef.beforeRaw) === destinationPageRef.beforeRev &&
      typeof destinationPageRef.afterRaw === "string" &&
      typeof destinationPageRef.afterRev === "string" &&
      REV_TOKEN_RE.test(destinationPageRef.afterRev) &&
      hashRev(destinationPageRef.afterRaw) === destinationPageRef.afterRev &&
      destinationPageRef.beforeRev !== destinationPageRef.afterRev &&
      parsePage(destinationPageRef.beforeRaw).meta.id ===
        destinationPageRef.pageId &&
      parsePage(destinationPageRef.afterRaw).meta.id ===
        destinationPageRef.pageId);
  const validOriginPageRef =
    originPageRef === undefined ||
    (originPageRef !== null &&
      typeof originPageRef === "object" &&
      typeof originPageRef.pageId === "string" &&
      PAGE_ID_RE.test(originPageRef.pageId) &&
      originPageRef.pageId === candidate.originalParentId &&
      typeof originPageRef.indexFile === "string" &&
      Boolean(originPageRef.indexFile) &&
      !path.isAbsolute(originPageRef.indexFile) &&
      path.basename(originPageRef.indexFile) === "index.md" &&
      typeof originPageRef.beforeRaw === "string" &&
      typeof originPageRef.beforeRev === "string" &&
      REV_TOKEN_RE.test(originPageRef.beforeRev) &&
      hashRev(originPageRef.beforeRaw) === originPageRef.beforeRev &&
      typeof originPageRef.afterRaw === "string" &&
      typeof originPageRef.afterRev === "string" &&
      REV_TOKEN_RE.test(originPageRef.afterRev) &&
      hashRev(originPageRef.afterRaw) === originPageRef.afterRev &&
      originPageRef.beforeRev !== originPageRef.afterRev &&
      parsePage(originPageRef.beforeRaw).meta.id === originPageRef.pageId &&
      parsePage(originPageRef.afterRaw).meta.id === originPageRef.pageId);
  const validNest =
    nest === undefined ||
    (nest !== null &&
      typeof nest === "object" &&
      typeof nest.parentPageId === "string" &&
      PAGE_ID_RE.test(nest.parentPageId) &&
      typeof nest.parentIndex === "string" &&
      Boolean(nest.parentIndex) &&
      !path.isAbsolute(nest.parentIndex) &&
      path.basename(nest.parentIndex) === "index.md" &&
      typeof nest.originalParentRaw === "string" &&
      typeof nest.originalParentRev === "string" &&
      REV_TOKEN_RE.test(nest.originalParentRev) &&
      hashRev(nest.originalParentRaw) === nest.originalParentRev &&
      typeof nest.nextParentRaw === "string" &&
      typeof nest.nextParentRev === "string" &&
      REV_TOKEN_RE.test(nest.nextParentRev) &&
      hashRev(nest.nextParentRaw) === nest.nextParentRev &&
      nest.originalParentRev !== nest.nextParentRev &&
      typeof nest.removed === "boolean" &&
      (nest.removed ||
        (parsePage(nest.originalParentRaw).markdown ===
          parsePage(nest.nextParentRaw).markdown &&
          parsePage(nest.nextParentRaw).meta.structureWriteBarrier === true)) &&
      parsePage(nest.originalParentRaw).meta.id === nest.parentPageId &&
      parsePage(nest.nextParentRaw).meta.id === nest.parentPageId &&
      validTargetPage);
  if (
    candidate.version !== 1 ||
    typeof candidate.pageId !== "string" ||
    !PAGE_ID_RE.test(candidate.pageId) ||
    typeof candidate.originalDir !== "string" ||
    !candidate.originalDir ||
    typeof candidate.targetDir !== "string" ||
    !candidate.targetDir ||
    !validParent(candidate.originalParentId) ||
    !validParent(candidate.targetParentId) ||
    typeof candidate.nextOrder !== "string" ||
    !candidate.nextOrder ||
    typeof candidate.updated !== "string" ||
    !Number.isFinite(Date.parse(candidate.updated)) ||
    !validNest ||
    !validDestinationPageRef ||
    !validOriginPageRef ||
    (destinationPageRef !== undefined && nest !== undefined) ||
    // A reference in another branch can move a child out of its real parent.
    // Two participants must still never own the same file.
    (originPageRef !== undefined && nest !== undefined &&
      originPageRef.pageId === nest.parentPageId)
  ) {
    throw new Error("invalid cross-parent move intent fields");
  }
  return candidate as MoveIntent;
}

function parseBoardMutationIntent(raw: string): BoardMutationIntent {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error("invalid board mutation intent JSON");
  }
  if (!value || typeof value !== "object") {
    throw new Error("invalid board mutation intent");
  }
  const candidate = value as Partial<BoardMutationIntent>;
  if (
    candidate.version !== 1 ||
    (candidate.operation !== "board" &&
      candidate.operation !== "page-ref-cleanup") ||
    typeof candidate.boardId !== "string" ||
    !PAGE_ID_RE.test(candidate.boardId) ||
    !Array.isArray(candidate.pages) ||
    candidate.pages.length === 0 ||
    candidate.pages.length > MAX_BOARD_INTENT_PAGES
  ) {
    throw new Error("invalid board mutation intent fields");
  }
  const ids = new Set<string>();
  for (const page of candidate.pages) {
    if (
      !page ||
      typeof page !== "object" ||
      typeof page.pageId !== "string" ||
      !PAGE_ID_RE.test(page.pageId) ||
      ids.has(page.pageId) ||
      typeof page.indexFile !== "string" ||
      !page.indexFile ||
      path.isAbsolute(page.indexFile) ||
      path.basename(page.indexFile) !== "index.md" ||
      typeof page.beforeRaw !== "string" ||
      typeof page.beforeRev !== "string" ||
      !REV_TOKEN_RE.test(page.beforeRev) ||
      hashRev(page.beforeRaw) !== page.beforeRev ||
      parsePage(page.beforeRaw).meta.id !== page.pageId ||
      typeof page.afterRaw !== "string" ||
      typeof page.afterRev !== "string" ||
      !REV_TOKEN_RE.test(page.afterRev) ||
      hashRev(page.afterRaw) !== page.afterRev ||
      parsePage(page.afterRaw).meta.id !== page.pageId ||
      page.beforeRev === page.afterRev
    ) {
      throw new Error("invalid board mutation intent page");
    }
    ids.add(page.pageId);
  }
  return candidate as BoardMutationIntent;
}

function moveIntentDirectory(root: string, relative: string): string {
  if (path.isAbsolute(relative)) {
    throw new Error("move intent directory must be relative");
  }
  return assertInRoot(root, path.join(root, relative));
}

function moveIntentFile(root: string, relative: string): string {
  if (path.isAbsolute(relative) || path.basename(relative) !== "index.md") {
    throw new Error("move intent page file must be a relative index.md");
  }
  return assertInRoot(root, path.join(root, relative));
}

async function readOptionalFile(file: string): Promise<string | null> {
  try {
    return await fs.readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/** Carry one file over into the staged set. A file that is not there is not
 *  an error: an app that has never written state has no `state.json`, and a
 *  rewrite that does not mention state must leave it that way. */
async function copyIfPresent(from: string, to: string): Promise<void> {
  const data = await fs.readFile(from).catch(() => null);
  if (data === null) return;
  await atomicWrite(to, new Uint8Array(data));
}

async function copyDirIfPresent(from: string, to: string): Promise<void> {
  const entries = await fs.readdir(from, { withFileTypes: true }).catch(() => null);
  if (entries === null) return;
  await fs.mkdir(to, { recursive: true });
  for (const entry of entries) {
    const source = path.join(from, entry.name);
    const target = path.join(to, entry.name);
    if (entry.isDirectory()) await copyDirIfPresent(source, target);
    else await copyIfPresent(source, target);
  }
}

/** Whether this path is a directory. A missing one is not an error here: the
 *  swap's recovery asks about two folders that are each absent most of the
 *  time. */
async function directoryExists(dir: string): Promise<boolean> {
  return fs.stat(dir).then(
    (stats) => stats.isDirectory(),
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return false;
      throw error;
    },
  );
}

/** Refuse when `<dir>/app/` holds an `index.md`, which is to say when it is a
 *  page's folder rather than an app's file set. The same reading the walk
 *  uses for its one reservation exception, asked on the write side so the two
 *  cannot disagree. An app's own set never holds one, because the name rule
 *  in `lib/apps/model.ts` refuses every `.md` at every depth. */
/** Recover a crashed swap at startup and before an app write touches `app/`.
 *
 *  `writeAppFiles` swaps a staged set in by renaming `app/` out to
 *  `.app-next-old/` and `.app-next/` in. That pair is not one operation on
 *  any filesystem, so a crash can land between the two.
 *
 *  Two states it can leave, told apart by whether `app/` is there. No `app/`
 *  beside a `.app-next-old/` means the crash landed between the renames and
 *  the retired folder is the only copy of the app: put it back. Both present
 *  means the crash landed after the second rename, so `app/` is already the
 *  new set and the retired one is stale: drop it. Doing neither is what let
 *  one state write carry nothing over and then delete the only surviving
 *  files.
 *
 *  Run before init resolves, by the rewrite AND by the state leaf, which no longer goes through the
 *  swap: the state write is by far the most frequent thing an app does, so it
 *  is the write most likely to be the next one after a crash, and the promise
 *  is that the next write finds the files. Two `stat`s in the ordinary case. */
async function recoverCrashedAppSwap(dir: string): Promise<void> {
  const retired = path.join(dir, `${APP_STAGING_DIR}-old`);
  let changed = false;
  if (await directoryExists(retired)) {
    await assertRealDirectory(retired);
    if (await directoryExists(path.join(/*turbopackIgnore: true*/ dir, "app"))) {
      await assertRealDirectory(path.join(/*turbopackIgnore: true*/ dir, "app"));
      await fs.rm(retired, { recursive: true, force: true });
    } else {
      await fs.rename(retired, path.join(/*turbopackIgnore: true*/ dir, "app"));
    }
    changed = true;
  }
  // The staged set is only ever meaningful inside the one `writeAppFiles`
  // call that made it, so anything still here is a half-written folder a
  // crash left. Dropped after the decision above, never before it: in the
  // between-the-renames case it is exactly the half-written set that must NOT
  // become `app/`.
  const staged = path.join(dir, APP_STAGING_DIR);
  if (await directoryExists(staged)) {
    await assertRealDirectory(staged);
    await fs.rm(staged, { recursive: true, force: true });
    changed = true;
  }
  if (changed) await syncDirectory(dir);
}

async function assertAppFolderIsNotAPage(dir: string): Promise<void> {
  const legacyIndex = await readOptionalFile(
    path.join(/*turbopackIgnore: true*/ dir, "app", "index.md"),
  );
  if (legacyIndex !== null) {
    throw new NotAnAppError("this page already has a child page whose folder is app");
  }
}

/** Every asset's name, before the first byte of the set is written, so a set
 *  holding one refused name costs nothing and changes nothing. Both the
 *  create and the rewrite ask this, and they ask the same function: a create
 *  that left the check to the write it delegates to has already minted the
 *  page by the time the answer comes back. */
function assertAppAssetNames(
  assets: readonly AppAssetInput[] | undefined,
): void {
  for (const asset of assets ?? []) {
    if (appAssetPath(asset.name) === null || appAssetMimeType(asset.name) === null) {
      throw new AttachmentValidationError(
        "bad_type",
        `app asset refused: ${asset.name}`,
      );
    }
  }
}

function assertAppEntrySize(html: string | undefined): void {
  if (html === undefined) return;
  if (Buffer.byteLength(html, "utf8") > APP_ENTRY_MAX_BYTES) {
    throw new AppSizeError("entry");
  }
}

function assertAppAssetsSize(assets: readonly AppAssetInput[] | undefined): void {
  if (assets === undefined) return;
  const total = assets.reduce((sum, asset) => sum + asset.data.byteLength, 0);
  if (total > APP_ASSETS_MAX_BYTES) throw new AppSizeError("assets");
}

function assertAppStateSize(state: unknown): void {
  if (state === undefined) return;
  if (Buffer.byteLength(JSON.stringify(state) ?? "", "utf8") > APP_STATE_MAX_BYTES) {
    throw new AppSizeError("state");
  }
}

function containsNotionUnsupportedMarker(markdown: string): boolean {
  return /^(?:`{3,}|~{3,})notion-unsupported(?:[ \t].*)?$/m.test(markdown);
}

function assertNotionIconCompatible(icon: string | undefined): void {
  if (!isBrainCompatibleNotionIcon(icon)) {
    throw new NotionImportConflictError(
      "incompatible_icon",
      "Notion file or URL icons are not representable as Brain page icons",
    );
  }
}

function assertNotionCoverCompatible(cover: string | undefined): void {
  if (!isBrainCompatibleNotionCover(cover)) {
    throw new NotionImportConflictError(
      "incompatible_cover",
      "Notion covers must be deterministic local content-addressed attachments",
    );
  }
}

function validateAttachment(
  input: AttachmentInput,
  options: { allowActive?: boolean } = {},
): string {
  if (input.data.byteLength > MAX_ATTACHMENT_BYTES) {
    throw new AttachmentValidationError(
      "too_large",
      `attachment exceeds ${MAX_ATTACHMENT_BYTES} bytes`,
    );
  }
  const mimeType = canonicalAttachmentMimeType(
    input.mimeType || "application/octet-stream",
  );
  if (!/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/.test(mimeType)) {
    throw new AttachmentValidationError("invalid_mime", "invalid attachment MIME type");
  }
  if (BLOCKED_ATTACHMENT_MIME.has(mimeType) && !options.allowActive) {
    throw new AttachmentValidationError(
      "blocked_mime",
      `active attachment MIME type is blocked: ${mimeType}`,
    );
  }
  if (!matchesKnownSignature(mimeType, input.data)) {
    throw new AttachmentValidationError(
      "mime_mismatch",
      `attachment bytes do not match ${mimeType}`,
    );
  }
  return mimeType;
}

function matchesKnownSignature(mimeType: string, data: Uint8Array): boolean {
  const starts = (...bytes: number[]) =>
    data.byteLength >= bytes.length && bytes.every((byte, index) => data[index] === byte);
  switch (mimeType) {
    case "image/png":
      return starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
    case "image/jpeg":
      return starts(0xff, 0xd8, 0xff);
    case "image/gif":
      return starts(0x47, 0x49, 0x46, 0x38, 0x37, 0x61) ||
        starts(0x47, 0x49, 0x46, 0x38, 0x39, 0x61);
    case "image/webp":
      return (
        starts(0x52, 0x49, 0x46, 0x46) &&
        data.byteLength >= 12 &&
        data[8] === 0x57 &&
        data[9] === 0x45 &&
        data[10] === 0x42 &&
        data[11] === 0x50
      );
    case "application/pdf":
      return indexOfBytes(
        data.slice(0, 1_024),
        new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]),
      ) >= 0;
    case "application/zip":
      return (
        starts(0x50, 0x4b, 0x03, 0x04) ||
        starts(0x50, 0x4b, 0x05, 0x06) ||
        starts(0x50, 0x4b, 0x07, 0x08)
      );
    case "image/svg+xml": {
      let head = new TextDecoder()
        .decode(data.slice(0, 16_384))
        .replace(/^\uFEFF/, "")
        .trimStart();
      head = head.replace(/^<\?xml[\s\S]*?\?>\s*/i, "");
      for (;;) {
        const next = head
          .replace(/^<!--[\s\S]*?-->\s*/, "")
          .replace(/^<!doctype\s+svg[\s\S]*?>\s*/i, "")
          .replace(/^<\?[\s\S]*?\?>\s*/, "");
        if (next === head) break;
        head = next;
      }
      return /^<svg[\s>]/i.test(head);
    }
    default:
      return true;
  }
}

function indexOfBytes(haystack: Uint8Array, needle: Uint8Array): number {
  outer: for (let offset = 0; offset <= haystack.length - needle.length; offset++) {
    for (let index = 0; index < needle.length; index++) {
      if (haystack[offset + index] !== needle[index]) continue outer;
    }
    return offset;
  }
  return -1;
}

async function openRegularFileNoFollow(
  file: string,
): Promise<{ handle: FileHandle; stat: Stats } | null> {
  let handle: FileHandle;
  try {
    handle = await fs.open(
      file,
      fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK,
    );
  } catch (error) {
    if (
      ["ENOENT", "ENOTDIR", "ELOOP", "ENXIO"].includes(
        (error as NodeJS.ErrnoException).code ?? "",
      )
    ) {
      return null;
    }
    throw error;
  }
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) {
      await handle.close();
      return null;
    }
    return { handle, stat };
  } catch (error) {
    await handle.close().catch(() => undefined);
    throw error;
  }
}

function sameFileVersion(left: Stats, right: Stats): boolean {
  return (
    left.dev === right.dev &&
    left.ino === right.ino &&
    left.size === right.size &&
    left.mtimeMs === right.mtimeMs &&
    left.ctimeMs === right.ctimeMs
  );
}

async function pathStillReferencesRegularFile(
  file: string,
  opened: Stats,
): Promise<boolean> {
  try {
    const current = await fs.lstat(file);
    return (
      current.isFile() &&
      !current.isSymbolicLink() &&
      current.dev === opened.dev &&
      current.ino === opened.ino
    );
  } catch (error) {
    if (
      ["ENOENT", "ENOTDIR"].includes(
        (error as NodeJS.ErrnoException).code ?? "",
      )
    ) {
      return false;
    }
    throw error;
  }
}

async function digestOpenedRegularFile(
  handle: FileHandle,
  initial: Stats,
): Promise<{ sha256: string; size: number } | null> {
  const hash = createHash("sha256");
  const buffer = Buffer.allocUnsafe(64 * 1024);
  let position = 0;
  while (position < initial.size) {
    const length = Math.min(buffer.byteLength, initial.size - position);
    const { bytesRead } = await handle.read(buffer, 0, length, position);
    if (bytesRead === 0) return null;
    hash.update(buffer.subarray(0, bytesRead));
    position += bytesRead;
  }
  const probe = await handle.read(buffer, 0, 1, position);
  const final = await handle.stat();
  if (probe.bytesRead !== 0 || !sameFileVersion(initial, final)) return null;
  return { sha256: hash.digest("hex"), size: position };
}

async function regularFileDigestNoFollow(
  file: string,
): Promise<{ sha256: string; size: number } | null> {
  const opened = await openRegularFileNoFollow(file);
  if (!opened) return null;
  try {
    const digest = await digestOpenedRegularFile(opened.handle, opened.stat);
    if (!digest || !(await pathStillReferencesRegularFile(file, opened.stat))) {
      return null;
    }
    return digest;
  } finally {
    await opened.handle.close();
  }
}

/** Kernel-stream a staged file into one temporary canonical file, verify the
 *  copied bytes, fsync, and rename. No promotion batch is retained in memory. */
async function atomicCopyFileVerified(
  source: string,
  destination: string,
  expectedHash: string,
  directoryIdentity: DirectoryIdentity,
): Promise<void> {
  const dir = path.dirname(destination);
  await assertRealDirectory(dir, directoryIdentity);
  const temporary = assertInRoot(
    dir,
    path.join(dir, `.tmp-notion-${process.pid}-${nanoid(12)}`),
  );
  let sourceHandle: FileHandle | undefined;
  let temporaryHandle: FileHandle | undefined;
  try {
    const opened = await openRegularFileNoFollow(source);
    if (!opened) {
      throw new NotionImportConflictError(
        "missing_attachment",
        "attachment is not a regular staged file",
      );
    }
    sourceHandle = opened.handle;
    temporaryHandle = await fs.open(
      temporary,
      fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL,
      0o600,
    );
    const hash = createHash("sha256");
    const buffer = Buffer.allocUnsafe(64 * 1024);
    let sourcePosition = 0;
    let destinationPosition = 0;
    while (sourcePosition < opened.stat.size) {
      const length = Math.min(
        buffer.byteLength,
        opened.stat.size - sourcePosition,
      );
      const { bytesRead } = await sourceHandle.read(
        buffer,
        0,
        length,
        sourcePosition,
      );
      if (bytesRead === 0) {
        throw new NotionImportConflictError(
          "missing_attachment",
          "attachment changed during promotion",
        );
      }
      hash.update(buffer.subarray(0, bytesRead));
      let offset = 0;
      while (offset < bytesRead) {
        const result = await temporaryHandle.write(
          buffer,
          offset,
          bytesRead - offset,
          destinationPosition + offset,
        );
        if (result.bytesWritten === 0) {
          throw new Error("notion attachment copy made no progress");
        }
        offset += result.bytesWritten;
      }
      sourcePosition += bytesRead;
      destinationPosition += bytesRead;
    }
    const probe = await sourceHandle.read(buffer, 0, 1, sourcePosition);
    const finalSourceStat = await sourceHandle.stat();
    const copiedHash = hash.digest("hex");
    if (
      probe.bytesRead !== 0 ||
      !sameFileVersion(opened.stat, finalSourceStat) ||
      !(await pathStillReferencesRegularFile(source, opened.stat)) ||
      copiedHash !== expectedHash
    ) {
      throw new NotionImportConflictError(
        "missing_attachment",
        "attachment changed during promotion",
      );
    }
    await temporaryHandle.sync();
    await temporaryHandle.close();
    temporaryHandle = undefined;
    await sourceHandle.close();
    sourceHandle = undefined;
    await fs.rename(temporary, destination);
    await syncDirectory(dir);
    await assertRealDirectory(dir, directoryIdentity);
  } catch (error) {
    await temporaryHandle?.close().catch(() => undefined);
    await sourceHandle?.close().catch(() => undefined);
    await fs.rm(temporary, { force: true }).catch(() => undefined);
    // As with atomicWrite, a post-rename fsync error is recoverable only when
    // the exact content-addressed destination is visible and a retry fsyncs it.
    try {
      if ((await regularFileDigestNoFollow(destination))?.sha256 === expectedHash) {
        await syncDirectory(dir);
        await assertRealDirectory(dir, directoryIdentity);
        return;
      }
    } catch {
      // Preserve the original copy/hash/rename error.
    }
    throw error;
  }
}

async function fileHasExactContent(file: string, content: string): Promise<boolean> {
  try {
    return (await fs.readFile(file, "utf8")) === content;
  } catch {
    return false;
  }
}

interface RegularTextDigest {
  text: string;
  sha256: string;
  size: number;
}

function textDigest(text: string): Omit<RegularTextDigest, "text"> {
  const bytes = Buffer.from(text, "utf8");
  return {
    sha256: createHash("sha256").update(bytes).digest("hex"),
    size: bytes.byteLength,
  };
}

function sameDigest(
  left: Pick<RegularTextDigest, "sha256" | "size">,
  right: Pick<RegularTextDigest, "sha256" | "size">,
): boolean {
  return left.sha256 === right.sha256 && left.size === right.size;
}

async function readRegularTextNoFollow(
  file: string,
  syncData = false,
  maxBytes?: number,
): Promise<RegularTextDigest | null> {
  const opened = await openRegularFileNoFollow(file);
  if (!opened) {
    try {
      await fs.lstat(file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
    throw new Error(`notion abort state is not a regular file: ${file}`);
  }
  try {
    if (!Number.isSafeInteger(opened.stat.size) || opened.stat.size < 0) {
      throw new Error("notion abort file size is invalid");
    }
    if (maxBytes !== undefined && opened.stat.size > maxBytes) {
      throw new Error("notion abort intent exceeds the maximum size");
    }
    const bytes = Buffer.alloc(opened.stat.size);
    let offset = 0;
    while (offset < bytes.byteLength) {
      const result = await opened.handle.read(
        bytes,
        offset,
        bytes.byteLength - offset,
        offset,
      );
      if (result.bytesRead === 0) {
        throw new Error("notion abort file changed while reading");
      }
      offset += result.bytesRead;
    }
    const probe = Buffer.alloc(1);
    const extra = await opened.handle.read(probe, 0, 1, offset);
    if (syncData) await opened.handle.sync();
    const final = await opened.handle.stat();
    if (
      extra.bytesRead !== 0 ||
      !sameFileVersion(opened.stat, final) ||
      !(await pathStillReferencesRegularFile(file, opened.stat))
    ) {
      throw new Error("notion abort file changed while reading");
    }
    return {
      text: new TextDecoder("utf-8", { fatal: true }).decode(bytes),
      sha256: createHash("sha256").update(bytes).digest("hex"),
      size: bytes.byteLength,
    };
  } finally {
    await opened.handle.close();
  }
}

function relativePageDirectory(root: string, directory: string): string {
  const relative = path.relative(root, directory);
  if (
    !relative ||
    path.isAbsolute(relative) ||
    relative === ".." ||
    relative.startsWith(".." + path.sep)
  ) {
    throw new Error("notion abort page directory is outside the notes tree");
  }
  return relative.split(path.sep).join("/");
}

function abortIntentDirectory(root: string, relative: string): string {
  if (
    !relative ||
    relative.includes("\\") ||
    relative.split("/").some((part) => !part || part === "." || part === "..")
  ) {
    throw new Error("notion abort intent page directory is invalid");
  }
  const directory = assertInRoot(root, path.join(root, ...relative.split("/")));
  if (relativePageDirectory(root, directory) !== relative) {
    throw new Error("notion abort intent page directory is not canonical");
  }
  return directory;
}

async function assertPrivateAbortTransactionDirectory(
  directory: string,
  capturedFile: string,
): Promise<boolean> {
  let stat: Stats;
  try {
    stat = await fs.lstat(directory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw new Error("notion abort transaction path must be a real directory");
  }
  const effectiveUserId = process.geteuid?.();
  if (effectiveUserId === undefined || stat.uid !== effectiveUserId) {
    throw new Error("notion abort transaction directory has the wrong owner");
  }
  if ((stat.mode & 0o777) !== 0o700) {
    throw new Error("notion abort transaction directory mode must be 0700");
  }
  const entries = await fs.readdir(directory, { withFileTypes: true });
  if (
    entries.some(
      (entry) =>
        entry.name !== capturedFile || !entry.isFile(),
    ) ||
    entries.length > 1
  ) {
    throw new Error("notion abort transaction directory has unexpected entries");
  }
  return true;
}

function parseAbortIndexIntent(
  raw: string,
  intentPath: string,
  root: string,
): AbortIndexIntent {
  let input: unknown;
  try {
    input = JSON.parse(raw);
  } catch {
    throw new Error("notion abort intent is not valid JSON");
  }
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("notion abort intent must be an object");
  }
  const value = input as Record<string, unknown>;
  const expectedKeys = [
    "beforeFile",
    "beforeSha256",
    "beforeSize",
    "capturedFile",
    "nextFile",
    "nextSha256",
    "nextSize",
    "nonce",
    "notionId",
    "operation",
    "pageDirectory",
    "pageId",
    "reservationToken",
    "sourceHash",
    "transactionDirectory",
    "version",
  ].sort().join(",");
  if (Object.keys(value).sort().join(",") !== expectedKeys) {
    throw new Error("notion abort intent has unknown or missing fields");
  }
  if (
    value.version !== 1 ||
    value.operation !== "notion-abort" ||
    typeof value.nonce !== "string" ||
    !ABORT_NONCE_RE.test(value.nonce) ||
    typeof value.pageId !== "string" ||
    !PAGE_ID_RE.test(value.pageId) ||
    typeof value.notionId !== "string" ||
    !NOTION_ID_RE.test(value.notionId) ||
    typeof value.sourceHash !== "string" ||
    !SOURCE_HASH_RE.test(value.sourceHash) ||
    typeof value.reservationToken !== "string" ||
    !/^[A-Za-z0-9_-]{16,128}$/.test(value.reservationToken) ||
    typeof value.pageDirectory !== "string" ||
    typeof value.beforeFile !== "string" ||
    value.beforeFile !== `.brain-abort-recovery-${value.nonce}.md` ||
    typeof value.transactionDirectory !== "string" ||
    value.transactionDirectory !== `.brain-abort-txn-${value.nonce}` ||
    typeof value.capturedFile !== "string" ||
    value.capturedFile !== "captured.md" ||
    typeof value.nextFile !== "string" ||
    value.nextFile !== `.brain-abort-next-${value.nonce}.md` ||
    typeof value.beforeSha256 !== "string" ||
    !SOURCE_HASH_RE.test(value.beforeSha256) ||
    !Number.isSafeInteger(value.beforeSize) ||
    (value.beforeSize as number) < 1 ||
    typeof value.nextSha256 !== "string" ||
    !SOURCE_HASH_RE.test(value.nextSha256) ||
    !Number.isSafeInteger(value.nextSize) ||
    (value.nextSize as number) < 1
  ) {
    throw new Error("notion abort intent is invalid");
  }
  const nonceFromName = ABORT_INTENT_RE.exec(path.basename(intentPath))?.[1];
  if (nonceFromName !== value.nonce) {
    throw new Error("notion abort intent nonce does not match its filename");
  }
  const directory = abortIntentDirectory(root, value.pageDirectory);
  if (directory !== path.dirname(intentPath)) {
    throw new Error("notion abort intent is in the wrong page directory");
  }
  return value as unknown as AbortIndexIntent;
}

function assertAbortPageIdentity(
  raw: string,
  identity: AbortPreservationIdentity,
  requireReservation: boolean,
): void {
  const parsed = parsePage(raw).meta;
  const activeReservationMatches =
    normalizeOptionalNotionId(parsed.notionId) === identity.notionId &&
    parsed.notionImportHash === identity.sourceHash &&
    parsed.notionImportToken === identity.reservationToken;
  const receiptMatches =
    parsed.notionAbortId === identity.notionId &&
    parsed.notionAbortSourceHash === identity.sourceHash &&
    typeof parsed.notionAbortTokenSha256 === "string" &&
    reservationTokenHashMatches(
      identity.reservationToken,
      parsed.notionAbortTokenSha256,
    );
  if (
    parsed.id !== identity.pageId ||
    (requireReservation && !activeReservationMatches && !receiptMatches)
  ) {
    throw new Error("notion abort page identity does not match its intent");
  }
}

function assertAbortIntentFiles(
  intent: AbortIndexIntent,
  before: RegularTextDigest | null,
  next: RegularTextDigest | null,
): void {
  const identity: AbortPreservationIdentity = intent;
  if (before) {
    if (!sameDigest(before, { sha256: intent.beforeSha256, size: intent.beforeSize })) {
      throw new Error("notion abort recovery file hash or size is invalid");
    }
    assertAbortPageIdentity(before.text, identity, true);
  }
  if (next) {
    if (!before) {
      throw new Error("notion abort next file exists without its recovery file");
    }
    if (!sameDigest(next, { sha256: intent.nextSha256, size: intent.nextSize })) {
      throw new Error("notion abort next file hash or size is invalid");
    }
    assertAbortPageIdentity(next.text, identity, false);
    const meta = parsePage(next.text).meta;
    for (const field of NOTION_IMPORT_META_FIELDS.slice(7)) {
      if (meta[field] !== undefined) {
        throw new Error("notion abort next file still contains reservation state");
      }
    }
    const beforeMeta = parsePage(before.text).meta;
    const detached =
      Boolean(beforeMeta.notionImportCreated) ||
      beforeMeta.notionAbortStatus === "detached";
    if (
      detached
        ? meta.notionId !== undefined
        : normalizeNotionId(String(meta.notionId ?? "")) !== intent.notionId
    ) {
      throw new Error("notion abort next file has an invalid Notion binding");
    }
  }
}

async function removeExactRegularFile(
  file: string,
  expected: Pick<RegularTextDigest, "sha256" | "size">,
): Promise<void> {
  const current = await readRegularTextNoFollow(file);
  if (!current || !sameDigest(current, expected)) {
    throw new Error(`refusing to remove changed notion abort state: ${file}`);
  }
  await fs.unlink(file);
}

async function reconcileAbortIntent(
  intentPath: string,
  root: string,
): Promise<"before" | "next" | "external"> {
  const intentRead = await readRegularTextNoFollow(
    intentPath,
    false,
    MAX_ABORT_INTENT_BYTES,
  );
  if (!intentRead) {
    const error = new Error("notion abort intent is missing") as NodeJS.ErrnoException;
    error.code = "ENOENT";
    throw error;
  }
  const intent = parseAbortIndexIntent(intentRead.text, intentPath, root);
  const dir = path.dirname(intentPath);
  const indexPath = path.join(dir, "index.md");
  const beforePath = path.join(dir, intent.beforeFile);
  const transactionPath = path.join(dir, intent.transactionDirectory);
  const transactionExists = await assertPrivateAbortTransactionDirectory(
    transactionPath,
    intent.capturedFile,
  );
  const capturedPath = path.join(transactionPath, intent.capturedFile);
  const nextPath = path.join(dir, intent.nextFile);
  const [canonical, before, captured, next] = await Promise.all([
    readRegularTextNoFollow(indexPath),
    readRegularTextNoFollow(beforePath),
    transactionExists
      ? readRegularTextNoFollow(capturedPath)
      : Promise.resolve(null),
    readRegularTextNoFollow(nextPath),
  ]);
  assertAbortIntentFiles(intent, before, next);
  const beforeExpected = {
    sha256: intent.beforeSha256,
    size: intent.beforeSize,
  };
  const nextExpected = { sha256: intent.nextSha256, size: intent.nextSize };
  const capturedIsBefore = Boolean(
    captured && sameDigest(captured, beforeExpected),
  );
  if (captured) {
    assertAbortPageIdentity(captured.text, intent, capturedIsBefore);
  }

  let state: "before" | "next" | "external";
  let externalExpected: RegularTextDigest | undefined;
  if (canonical && sameDigest(canonical, beforeExpected)) {
    assertAbortPageIdentity(canonical.text, intent, true);
    state = "before";
  } else if (canonical && sameDigest(canonical, nextExpected)) {
    if (!before) {
      throw new Error("notion abort completed without its recovery file");
    }
    assertAbortPageIdentity(canonical.text, intent, false);
    state = "next";
  } else if (!canonical && captured && !capturedIsBefore) {
    // `capturedPath` is the atomically moved actual canonical entry. Even when
    // its hash differs from the pre-intent snapshot, it is unambiguous external
    // truth and wins on both runtime recovery and startup.
    await fs.link(capturedPath, indexPath);
    await syncDirectory(dir);
    state = "external";
    externalExpected = captured;
  } else if (!canonical) {
    // A digest-matching captured inode may still have failed its own data
    // fsync. The separately written recovery file was fsynced before detach,
    // so it is the only safe rollback source for the reserved `before` state.
    if (!before) {
      throw new Error("notion abort canonical and recovery files are missing");
    }
    await fs.link(beforePath, indexPath);
    await syncDirectory(dir);
    state = "before";
  } else {
    assertAbortPageIdentity(canonical.text, intent, false);
    if (
      !captured ||
      capturedIsBefore ||
      sameDigest(canonical, captured)
    ) {
      state = "external";
      externalExpected = canonical;
    } else {
      throw new Error(
        "notion abort has two distinct external canonical candidates",
      );
    }
  }

  const authoritativeExpected =
    state === "before"
      ? beforeExpected
      : state === "next"
        ? nextExpected
        : externalExpected;
  const durableCanonical = await readRegularTextNoFollow(indexPath, true);
  if (
    !authoritativeExpected ||
    !durableCanonical ||
    !sameDigest(durableCanonical, authoritativeExpected)
  ) {
    throw new Error("notion abort canonical changed before fsync");
  }
  await syncDirectory(dir);

  if (next) {
    await removeExactRegularFile(nextPath, nextExpected);
    await syncDirectory(dir);
  }
  if (captured) {
    const canonicalAfter = await readRegularTextNoFollow(indexPath);
    if (!canonicalAfter || !sameDigest(canonicalAfter, captured)) {
      if (
        capturedIsBefore &&
        before &&
        (state === "next" || state === "external")
      ) {
        // Successful abort or a raced canonical: beforePath retains the exact
        // pre-abort bytes while index.md retains the authoritative visible state.
      } else {
        throw new Error("refusing to remove the only captured notion abort bytes");
      }
    }
    await removeExactRegularFile(capturedPath, captured);
    await syncDirectory(transactionPath);
  }
  if (transactionExists) {
    await fs.rmdir(transactionPath);
    await syncDirectory(dir);
  }
  await removeExactRegularFile(intentPath, intentRead);
  await syncDirectory(dir);
  return state;
}

async function reconcileAbortIntents(root: string): Promise<void> {
  const visit = async (directory: string): Promise<void> => {
    const entries = await fs.readdir(directory, { withFileTypes: true });
    const intentEntries = entries.filter((entry) =>
      entry.name.startsWith(".brain-abort-intent-"),
    );
    if (intentEntries.length > 1) {
      throw new Error(`multiple notion abort intents in ${directory}`);
    }
    if (intentEntries.length === 1) {
      const intentEntry = intentEntries[0];
      if (!intentEntry.isFile() || !ABORT_INTENT_RE.test(intentEntry.name)) {
        throw new Error(`invalid notion abort intent entry in ${directory}`);
      }
      await reconcileAbortIntent(
        assertInRoot(root, path.join(directory, intentEntry.name)),
        root,
      );
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || isReservedDir(entry.name)) continue;
      await visit(assertInRoot(root, path.join(directory, entry.name)));
    }
  };
  await visit(root);
}

interface AbortPreservationIdentity {
  pageId: string;
  notionId: string;
  sourceHash: string;
  reservationToken: string;
}

/** Preserve the exact canonical file under a hidden recovery name before an
 * abort changes importer metadata. A nonce-bound intent is fsynced before
 * `index.md` is removed, and startup reconciles every possible durable state
 * before it builds the page tree. The replacement is installed with a kernel
 * no-overwrite hard link, so a raced external save always wins. */
async function preservingIndexUpdate<T>(
  root: string,
  indexPath: string,
  identity: AbortPreservationIdentity,
  transform: (latestRaw: string) => { content: string; value: T },
): Promise<{
  state: "before" | "next" | "external";
  canonical: string;
  value?: T;
  durabilityError?: unknown;
}> {
  const dir = path.dirname(indexPath);
  const before = await readRegularTextNoFollow(indexPath);
  if (!before) throw new Error("notion abort canonical index is missing");
  assertAbortPageIdentity(before.text, identity, true);
  const next = transform(before.text);
  const nextDigest = textDigest(next.content);
  const nonce = nanoid(24);
  if (!ABORT_NONCE_RE.test(nonce)) throw new Error("invalid notion abort nonce");
  const relativeDirectory = relativePageDirectory(root, dir);
  const beforeFile = `.brain-abort-recovery-${nonce}.md`;
  const transactionDirectory = `.brain-abort-txn-${nonce}`;
  const capturedFile = "captured.md";
  const nextFile = `.brain-abort-next-${nonce}.md`;
  const intentFile = `.brain-abort-intent-${nonce}.json`;
  const beforePath = path.join(dir, beforeFile);
  const transactionPath = path.join(dir, transactionDirectory);
  const capturedPath = path.join(transactionPath, capturedFile);
  const nextPath = path.join(dir, nextFile);
  const intentPath = path.join(dir, intentFile);
  const intent: AbortIndexIntent = {
    version: 1,
    operation: "notion-abort",
    nonce,
    pageId: identity.pageId,
    notionId: identity.notionId,
    sourceHash: identity.sourceHash,
    reservationToken: identity.reservationToken,
    pageDirectory: relativeDirectory,
    beforeFile,
    beforeSha256: before.sha256,
    beforeSize: before.size,
    transactionDirectory,
    capturedFile,
    nextFile,
    nextSha256: nextDigest.sha256,
    nextSize: nextDigest.size,
  };
  const intentContent = `${JSON.stringify(intent)}\n`;

  try {
    // The intent is the authority for every later missing-index state. It is
    // durable before either helper file or the canonical path is touched.
    await writeFileNoReplaceDurable(intentPath, intentContent);
    await fs.mkdir(transactionPath, { mode: 0o700 });
    await syncDirectory(dir);
    await assertPrivateAbortTransactionDirectory(transactionPath, capturedFile);
    await writeFileNoReplaceDurable(beforePath, before.text);
    await writeFileNoReplaceDurable(nextPath, next.content);
    const current = await readRegularTextNoFollow(indexPath);
    if (!current || !sameDigest(current, before)) {
      throw new Error("notion abort canonical index changed before detach");
    }
    // Rename the actual directory entry rather than unlinking after a digest
    // check. If an external atomic save wins the final race, its bytes move to
    // `capturedPath`, are detected below, and are never deleted or overwritten.
    await fs.rename(indexPath, capturedPath);
    // The renamed directory entry can contain an external writer's still-dirty
    // in-place bytes. Make those exact bytes durable on the same no-follow fd
    // used for hash/inode verification before making the namespace durable.
    const captured = await readRegularTextNoFollow(capturedPath, true);
    const capturedExpected = Boolean(captured && sameDigest(captured, before));
    await syncDirectory(transactionPath);
    await syncDirectory(dir);
    if (!capturedExpected) {
      throw new Error("notion abort captured a raced canonical save");
    }
    const [durableBefore, durableNext] = await Promise.all([
      readRegularTextNoFollow(beforePath),
      readRegularTextNoFollow(nextPath),
    ]);
    if (!durableBefore || !sameDigest(durableBefore, before)) {
      throw new Error("notion abort recovery file changed before publish");
    }
    if (!durableNext || !sameDigest(durableNext, nextDigest)) {
      throw new Error("notion abort next file changed before publish");
    }
    await fs.link(nextPath, indexPath);
    await syncDirectory(dir);
    // Re-enter the same reconciler used after crashes before claiming success.
    // An external atomic save can replace index.md immediately after publish.
    await reconcileAbortIntent(intentPath, root);
    const canonical = await readRegularTextNoFollow(indexPath);
    if (!canonical) throw new Error("notion abort canonical vanished after publish");
    const finalState = sameDigest(canonical, nextDigest)
      ? "next"
      : sameDigest(canonical, before)
        ? "before"
        : "external";
    return {
      state: finalState,
      canonical: canonical.text,
      value: finalState === "next" ? next.value : undefined,
    };
  } catch (error) {
    try {
      await reconcileAbortIntent(intentPath, root);
      const canonical = await readRegularTextNoFollow(indexPath);
      if (canonical) {
        const finalState = sameDigest(canonical, nextDigest)
          ? "next"
          : sameDigest(canonical, before)
            ? "before"
            : "external";
        return {
          state: finalState,
          canonical: canonical.text,
          value: finalState === "next" ? next.value : undefined,
          durabilityError: error,
        };
      }
    } catch (recoveryError) {
      if ((recoveryError as NodeJS.ErrnoException).code === "ENOENT") {
        const current = await readRegularTextNoFollow(indexPath);
        if (current && sameDigest(current, nextDigest)) {
          return {
            state: "next",
            canonical: current.text,
            value: next.value,
            durabilityError: error,
          };
        }
      }
      throw new AggregateError(
        [error, recoveryError],
        "notion abort failed and intent reconciliation also failed",
      );
    }
    throw error;
  }
}

async function writeFileNoReplaceDurable(
  destination: string,
  content: string,
): Promise<void> {
  const dir = path.dirname(destination);
  let handle: FileHandle | undefined;
  try {
    handle = await fs.open(
      destination,
      fsConstants.O_WRONLY |
        fsConstants.O_CREAT |
        fsConstants.O_EXCL |
        fsConstants.O_NOFOLLOW,
      0o600,
    );
    await handle.writeFile(content, "utf8");
    await handle.sync();
    await handle.close();
    handle = undefined;
    await syncDirectory(dir);
  } catch (error) {
    await handle?.close().catch(() => undefined);
    // Partial files remain under an exact intent-bound name. Startup either
    // validates their full hash/size or fails closed; no anonymous temp orphan
    // can be committed after a crash.
    throw error;
  }
}

function notionImportBaseRev(meta: PageMeta, markdown: string): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        title: meta.title,
        icon: meta.icon ?? null,
        cover: meta.cover ?? null,
        ...(meta.collection !== undefined
          ? { collection: meta.collection }
          : {}),
        ...(meta.collectionRow !== undefined
          ? { collectionRow: meta.collectionRow }
          : {}),
        markdown,
      }),
    )
    .digest("hex");
}

/** Children are already represented by cards/rows or an app's own UI there. */
function acceptsChildPageLinks(meta: Partial<PageMeta>): boolean {
  return meta.kind !== "app" && meta.view !== "board" &&
    !meta.collection && !meta.collectionRow;
}

/** A generated child-link edit can extend a trusted importer baseline, but
 * an author edit that already invalidated it must remain a conflict. */
function extendNotionBodyBaseline(meta: PageMeta, before: string, after: string): void {
  const beforeRev = notionImportBaseRev(meta, before);
  const afterRev = notionImportBaseRev(meta, canonicalPageMarkdown(after));
  if (meta.notionTargetRev === beforeRev) meta.notionTargetRev = afterRev;
  if (meta.notionImportBaseRev === beforeRev) meta.notionImportBaseRev = afterRev;
}
