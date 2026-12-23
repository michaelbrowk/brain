import type { AppMeta } from "../apps/model";
import type {
  CollectionDefinition,
  CollectionRow,
} from "../collections/model";
import type { TaskAnchor, TaskRepeat } from "../tasks/model";
import type { ListName } from "../tasks/lists";

export interface Sticker {
  id: string;
  x: number; // px from the article's left edge (desktop layout)
  y: number; // px from the article's top edge
  text: string;
}

export type MetadataExpected = Partial<{
  title: string | null;
  icon: string | null;
  cover: string | null;
  public: boolean | null;
  shareEdit: boolean | null;
  shareLocked: boolean;
  shareExpiresAt: string | null;
  category: string | null;
  pinned: boolean | null;
  status: string | null;
  view: "board" | "sections" | null;
  font: "sans" | "serif" | "mono" | null;
  smallText: boolean | null;
  fullWidth: boolean | null;
  sections: string[] | null;
  stickers: Sticker[] | null;
  tags: string[] | null;
}>;

export type BoardMutationInput =
  | {
      operation: "move-card";
      boardId: string;
      cardId: string;
      status: string;
      beforeId: string | null;
    }
  | {
      operation: "rename-column";
      boardId: string;
      from: string;
      to: string;
    }
  | {
      operation: "delete-column";
      boardId: string;
      name: string;
      fallback: string;
    };

export interface PageMeta {
  id: string; // nanoid — canonical, immutable handle
  title: string; // display, mutable
  icon?: string;
  cover?: string;
  /** An app page: its body is an HTML application under `app/`, not Markdown
   *  the editor may open. The Markdown body stays the agent's one-paragraph
   *  description, which is what search indexes and what a client that cannot
   *  run the app sees. */
  kind?: "app";
  app?: AppMeta;
  order: string; // fractional-index key among siblings
  created: string; // ISO
  updated: string; // ISO
  public?: boolean; // shared read-only at /share/[id]
  sharePass?: string; // bcrypt hash — the shared page asks for this password
  shareVersion?: number; // invalidates already-issued share cookies on rotation
  shareExpiresAt?: string; // optional ISO deadline; elapsed/malformed fails closed
  shareEdit?: boolean; // root-only: the link may be written through as well as read
  /** This page's own grant was folded into an ancestor's, so the link people
   *  already hold opens inside that one. Not hierarchy: the folder tree stays
   *  the only source of containment (invariant 3), and this pointer is
   *  honoured only while the page it names is a live, public ancestor. */
  sharedUnder?: string;
  category?: string; // free-text label, suggested from existing ones
  pinned?: boolean; // shown in the sidebar's Pinned section
  updatedBy?: "me" | "claude" | "visitor"; // who wrote last (hub feed); absent on old pages
  updatedByName?: string; // display name a link visitor gave; only ever with updatedBy: "visitor"
  /** Internal stale-write fence. A synthesized structural move does not change
   *  Markdown, so body-only conflict merging stays disabled until a real body
   *  write establishes a new textual baseline. */
  structureWriteBarrier?: boolean;
  status?: string; // kanban column (pages that are cards on a board)
  view?: "board" | "sections"; // board = kanban; sections = AI/manual grouped doc
  font?: "sans" | "serif" | "mono"; // page-scoped reading/editor typeface
  smallText?: boolean; // compact page typography; absent means default sizing
  fullWidth?: boolean; // expand the page canvas; absent means default width
  sections?: string[]; // ordered section labels (for view:sections)
  collection?: CollectionDefinition; // source-backed database schema + views
  collectionRow?: CollectionRow; // typed values for a child row page
  stickers?: Sticker[]; // post-its pinned on the page
  /** Internal payload binding for a server-derived quick-capture page id. */
  quickCaptureFingerprint?: string;
  notionId?: string; // only on imported pages (idempotency)
  notionSourceHash?: string; // sha256 of the last finalized Notion source
  notionConversionHash?: string; // source + resolved page/attachment dependencies
  notionTargetRev?: string; // last-finalized title/icon/cover/body hash
  notionTargetParentId?: string | null; // last-finalized Brain hierarchy
  notionTargetBeforeId?: string | null; // next sibling at last finalize
  notionTargetOrder?: string; // last-finalized fractional order key
  notionImportHash?: string; // source hash currently reserved for import
  notionImportToken?: string; // short-lived ownership token for finalize/upload
  notionImportStarted?: string; // ISO timestamp for stale reservation takeover
  notionImportBaseRev?: string; // body hash at reserve time (prevents clobbering edits)
  notionImportCreated?: boolean; // reservation created this placeholder page
  notionImportOwnedCover?: string; // provisional cover to clear on placeholder abort
  notionImportParentId?: string | null; // desired parent for finalize
  notionImportBeforeId?: string | null; // desired next sibling for finalize
  notionImportBaseParentId?: string | null; // hierarchy at reserve time
  notionImportBaseBeforeId?: string | null; // next sibling at reserve time
  notionImportBaseOrder?: string; // order at reserve time
  notionAbortId?: string; // durable lost-ack receipt, keyed by normalized Notion id
  notionAbortSourceHash?: string;
  notionAbortTokenSha256?: string; // raw reservation tokens are never persisted here
  notionAbortStatus?: "detached" | "aborted";
  notionAbortStagingRemoved?: boolean;
  notionAbortCompletedAt?: string;
  deleted?: string; // ISO — soft-deleted (in trash), hidden from the tree
  tags?: string[]; // labels shown on kanban cards
}

export interface Page {
  meta: PageMeta;
  markdown: string;
  rev: string; // content hash — optimistic concurrency token (derived, not stored)
}

/** Secrets and importer lease internals never cross an API/MCP boundary. Server
 *  routes that enforce sharing still use Store.readPage() directly. */
export function redactPageMeta(meta: PageMeta): PageMeta {
  const safe = { ...meta };
  delete safe.sharePass;
  delete safe.notionImportToken;
  delete safe.notionImportHash;
  delete safe.notionImportStarted;
  delete safe.notionImportBaseRev;
  delete safe.notionImportCreated;
  delete safe.notionImportOwnedCover;
  delete safe.notionImportParentId;
  delete safe.notionImportBeforeId;
  delete safe.notionImportBaseParentId;
  delete safe.notionImportBaseBeforeId;
  delete safe.notionImportBaseOrder;
  delete safe.notionAbortId;
  delete safe.notionAbortSourceHash;
  delete safe.notionAbortTokenSha256;
  delete safe.notionAbortStatus;
  delete safe.notionAbortStagingRemoved;
  delete safe.notionAbortCompletedAt;
  delete safe.quickCaptureFingerprint;
  delete safe.structureWriteBarrier;
  return safe;
}

export function redactPage(page: Page): Page {
  return { ...page, meta: redactPageMeta(page.meta) };
}

export interface AttachmentInput {
  data: Uint8Array;
  originalName: string;
  mimeType: string;
}

export interface NotionAttachmentInput extends AttachmentInput {
  /** Hash captured from the source descriptor before reserve. */
  expectedSha256: string;
}

export interface SavedAttachment {
  url: string;
  name: string;
  size: number;
  type: string;
}

/** What `Store.readAttachment` found. `missing` covers both a name the notes
 *  folder cannot address and a name it does not hold, because a caller can
 *  act on neither: the file is not there to send. `too_large` is the caller's
 *  own budget, answered off the file's size before a buffer that size is
 *  allocated. */
export type ReadAttachmentResult =
  | {
      readonly kind: "file";
      readonly name: string;
      readonly mimeType: string;
      readonly data: Uint8Array;
    }
  | { readonly kind: "missing" }
  | { readonly kind: "too_large" };

export interface NotionImportStatus {
  id: string;
  title: string;
  icon?: string;
  notionId: string;
  sourceHash?: string;
  conversionHash?: string;
  current: {
    parentId: string | null;
    beforeId: string | null;
  };
  trackedBaseline?: {
    parentId: string | null;
    beforeId: string | null;
    order: string;
  };
  importing?: {
    sourceHash: string;
    started: string;
    leaseFresh: boolean;
    retryAfterMs: number;
  };
  /** Server-computed integrity flags. They expose no reservation secret and
   * let an external importer finish a complete read-only destination preflight
   * before its first reserve call. */
  integrity?: {
    trackedTargetIntact?: boolean;
    trackedAttachmentIntact?: boolean;
    importBaselineIntact?: boolean;
    abortBaselineIntact?: boolean;
    reservationOwned?: boolean;
  };
  pendingAbort?: {
    pageId: string;
    sourceHash: string;
    status: "detached" | "aborted";
    cleanup: {
      stagingRemoved: boolean;
      notionBindingRemoved: boolean;
      placeholderPreserved: true;
    };
  };
  deleted: boolean;
}

/** Metadata-only baseline used to review an existing Brain page before a
 * preserve/adopt decision. It deliberately omits title, body, order, and every
 * raw reservation capability. */
export interface NotionCandidateBaseline {
  id: string;
  rev: string;
  current: {
    parentId: string | null;
    beforeId: string | null;
  };
  deleted: boolean;
  bindingState:
    | "unbound"
    | "tracked"
    | "bound_untracked"
    | "import_pending"
    | "abort_pending";
  notionId?: string;
  sourceHash?: string;
  conversionHash?: string;
  trackedTargetIntact?: boolean;
  trackedAttachmentIntact?: boolean;
  /** True only for a legacy page whose sole Notion field is the matching
   * notionId. Partial tracking/reservation metadata is never upgradeable. */
  legacyBindingUpgradeable?: boolean;
}

export interface ReserveNotionImportInput {
  notionId: string;
  sourceHash: string;
  conversionHash?: string;
  parentId: string | null;
  beforeId: string | null;
  title: string;
  icon?: string;
  cover?: string;
  reservationToken: string;
  acknowledgedAbort?: {
    sourceHash: string;
    reservationToken: string;
  };
}

export type ReserveNotionImportResult =
  | {
      status: "unchanged";
      page: NotionImportStatus;
    }
  | {
      status: "conversion_required";
      page: NotionImportStatus;
    }
  | {
      status: "busy";
      page: NotionImportStatus;
      retryAfterMs: number;
    }
  | {
      status: "reserved";
      page: NotionImportStatus;
      reservationToken: string;
      created: boolean;
    };

export interface FinalizeNotionImportInput {
  notionId: string;
  sourceHash: string;
  conversionHash: string;
  reservationToken: string;
  markdown: string;
  title?: string;
  icon?: string;
  cover?: string;
  collection?: CollectionDefinition | null;
  collectionRow?: CollectionRow | null;
}

export interface AdoptNotionImportInput {
  pageId: string;
  notionId: string;
  sourceHash: string;
  conversionHash: string;
  expectedRev: string;
  expectedParentId: string | null;
  expectedBeforeId: string | null;
}

export interface AdoptNotionImportResult {
  status: "adopted";
  page: NotionImportStatus;
  rev: string;
}

export interface VerifyNotionAttachmentInput {
  notionId: string;
  sourceHash: string;
  reservationToken: string;
  url: string;
}

export interface VerifiedNotionAttachment {
  url: string;
  size: number;
  sha256: string;
}

export interface VerifyFinalizedNotionAttachmentInput {
  notionId: string;
  sourceHash: string;
  conversionHash: string;
  url: string;
}

export interface AbortNotionImportInput {
  notionId: string;
  sourceHash: string;
  reservationToken: string;
}

export type AbortNotionImportResult =
  | {
      status: "detached";
      pageId: string;
      cleanup: {
        stagingRemoved: boolean;
        notionBindingRemoved: true;
        placeholderPreserved: true;
      };
    }
  | {
      status: "aborted";
      pageId: string;
      cleanup: {
        stagingRemoved: boolean;
        notionBindingRemoved: false;
        placeholderPreserved: true;
      };
    };

export type FinalizeNotionImportResult =
  | {
      status: "unchanged";
      page: NotionImportStatus;
      rev: string;
      cleanup: {
        stagingRemoved: boolean;
      };
    }
  | {
      status: "finalized";
      page: NotionImportStatus;
      rev: string;
      cleanup: {
        stagingRemoved: boolean;
      };
    };

export interface TreeNode {
  id: string;
  parentId: string | null;
  title: string;
  icon?: string;
  cover?: string;
  /** The first words pinned to this page, for Home's sticker widget. */
  sticker?: string;
  /** Drawn as the AI chip wherever this page is named, and read by the shell
   *  to pick the app canvas instead of the editor. */
  kind?: "app";
  app?: AppMeta;
  order: string;
  public?: boolean;
  shareLocked?: boolean; // sharePass is set (the hash itself never leaves the server)
  shareExpiresAt?: string;
  shareEdit?: boolean; // the link admits writes as well as reads
  category?: string;
  pinned?: boolean;
  created: string;
  updated: string;
  updatedBy?: "me" | "claude" | "visitor";
  updatedByName?: string;
  status?: string;
  view?: "board" | "sections";
  font?: "sans" | "serif" | "mono";
  smallText?: boolean;
  fullWidth?: boolean;
  sections?: string[];
  notionId?: string;
  collection?: CollectionDefinition;
  collectionRow?: CollectionRow;
  tags?: string[];
  hasChildren: boolean;
  children: TreeNode[];
}

/** Owner-only disclosure snapshot for enabling a subtree share. The opaque
 * token binds the confirmation to both the current live descendants and the
 * root's current share authority without exposing password material. */
export interface ShareScopeSnapshot {
  rootId: string;
  descendantCount: number;
  overlappingRoots: Array<{
    rootId: string;
    title: string;
    /** An app page, so the overlap list names it the way every other surface
     *  that names a page does. */
    kind?: "app";
    relation: "ancestor" | "descendant";
    shareExpiresAt: string | null;
    /** A nested grant that asks for a password cannot be folded into a parent
     *  that does not, so the owner's surface has to know before it offers. */
    shareLocked: boolean;
  }>;
  scopeToken: string;
  public: boolean;
  shareLocked: boolean;
  shareEdit: boolean;
  shareExpiresAt: string | null;
  shareVersion: number;
}

export class RevConflictError extends Error {
  constructor(
    public currentRev: string,
    public expectedRev: string,
  ) {
    super("rev conflict");
    this.name = "RevConflictError";
  }
}

export class MetadataConflictError extends Error {
  constructor(public fields: string[]) {
    super("metadata conflict");
    this.name = "MetadataConflictError";
  }
}

export class ShareScopeConflictError extends Error {
  constructor(public snapshot: ShareScopeSnapshot) {
    super("share scope conflict");
    this.name = "ShareScopeConflictError";
  }
}

/** Editable sharing signs a link that only makes sense against one exact
 * origin: the CSRF check compares `Origin` to it, and without one every
 * visitor write would be refused after the grant was already made. Refuse the
 * grant instead, where the owner can see the refusal. */
export class ShareEditOriginError extends Error {
  constructor() {
    super("editable sharing needs BRAIN_PUBLIC_ORIGIN");
    this.name = "ShareEditOriginError";
  }
}

export function isShareEditOrigin(e: unknown): e is ShareEditOriginError {
  return e instanceof ShareEditOriginError;
}

/** A link visitor asked for one more subpage than MAX_SHARE_SUBTREE_PAGES
 * allows under this root. The share is untouched and still writable; only the
 * creation is refused, so the visitor route can say so without a 404 or a
 * 500. */
export class ShareSubtreeFullError extends Error {
  constructor() {
    super("shared subtree is full");
    this.name = "ShareSubtreeFullError";
  }
}

/** The attachment directory could not be made, opened or trusted during a
 * link visitor's upload. Nothing was written and the share is unchanged. The
 * owner's route reports this condition in the Notion importer's vocabulary
 * because it shares a client with the importer; a visitor route has no
 * importer, so it gets a name of its own. */
export class AttachmentStoreUnavailableError extends Error {
  constructor() {
    super("attachment store is unavailable");
    this.name = "AttachmentStoreUnavailableError";
  }
}

/** A link visitor's upload would take the root past SHARE_ROOT_UPLOAD_BYTES.
 * Nothing was written. The visitor route answers 413 root_quota. */
export class ShareUploadQuotaError extends Error {
  constructor() {
    super("shared root upload quota exceeded");
    this.name = "ShareUploadQuotaError";
  }
}

/** A link visitor's write introduces a reference to an attachment this root
 * does not own. Nothing was written. The visitor route answers 422
 * attachment_not_yours. */
export class ShareAttachmentScopeError extends Error {
  constructor(readonly attachment: string) {
    super("attachment is not in this shared root");
    this.name = "ShareAttachmentScopeError";
  }
}

/** A link visitor's write introduces a link or image destination whose scheme
 * is not http, https or mailto. The owner's editor renders a visitor's href
 * onto a real anchor, so `javascript:` and `data:` are refused before the
 * bytes land rather than stripped afterwards. Nothing was written. The visitor
 * route answers 422 unsafe_link. */
export class ShareLinkSchemeError extends Error {
  constructor(readonly destination: string) {
    super("link scheme is not allowed in a shared page");
    this.name = "ShareLinkSchemeError";
  }
}

/** A link visitor's write introduces an image, video or other subresource on
 * another origin. The owner reads the same body in their own editor and in the
 * version-history preview, neither of which carries the /share policy, so the
 * third party would learn the owner's IP, the time and the user agent. Nothing
 * was written. The visitor route answers 422 remote_media. */
export class ShareRemoteMediaError extends Error {
  constructor(readonly reference: string) {
    super("media from another site cannot be used in a shared page");
    this.name = "ShareRemoteMediaError";
  }
}

export class QuickCaptureConflictError extends Error {
  constructor() {
    super("quick capture payload conflict");
    this.name = "QuickCaptureConflictError";
  }
}

export class NotFoundError extends Error {
  constructor(public id: string) {
    super(`page not found: ${id}`);
    this.name = "NotFoundError";
  }
}

export class PageRefNestValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PageRefNestValidationError";
  }
}

export class NotionImportConflictError extends Error {
  constructor(
    public code:
      | "invalid_notion_id"
      | "invalid_source_hash"
      | "conversion_mismatch"
      | "conversion_issues"
      | "reservation_mismatch"
      | "source_changed"
      | "untracked_existing"
      | "already_imported"
      | "missing_attachment"
      | "attachment_not_owned"
      | "incompatible_icon"
      | "incompatible_cover"
      | "has_import_children"
      | "parent_not_found"
      | "parent_import_pending"
      | "sibling_import_pending"
      | "abort_ack_required"
      | "staging_unavailable"
      | "attachment_store_unavailable"
      | "page_deleted",
    message: string,
  ) {
    super(message);
    this.name = "NotionImportConflictError";
  }
}

export class AttachmentValidationError extends Error {
  constructor(
    public code:
      | "too_large"
      | "invalid_mime"
      | "blocked_mime"
      | "mime_mismatch"
      | "hash_mismatch"
      | "quota_exceeded"
      // An app asset whose name is not one an app may hold. The routes that
      // read this code already answer anything but `too_large` as an unsafe
      // type, which is what a refused name is.
      | "bad_type",
    message: string,
  ) {
    super(message);
    this.name = "AttachmentValidationError";
  }
}

/** A write whose bytes are over one of the three caps in `lib/apps/model.ts`.
 *  Nothing was written: the size is answered before the file is opened, the
 *  same way an attachment's is, so a caller collecting several files never
 *  holds more than the total it allows. */
export class AppSizeError extends Error {
  constructor(readonly what: "entry" | "assets" | "state") {
    super(`app ${what} is too large`);
    this.name = "AppSizeError";
  }
}

export function isAppSize(e: unknown): e is AppSizeError {
  return e instanceof Error && e.name === "AppSizeError";
}

/** An app asked to own one page more than `APP_MAX_OWNED` allows. Its own
 *  error rather than a boolean answer, because the cap is checked inside the
 *  store's lock, where two creates racing for the last slot are serialised,
 *  and a caller outside it has no way to ask first without racing. Nothing
 *  was created. */
export class AppOwnsFullError extends Error {
  constructor(readonly id: string) {
    super(`app owns list is full: ${id}`);
    this.name = "AppOwnsFullError";
  }
}

export function isAppOwnsFull(e: unknown): e is AppOwnsFullError {
  return e instanceof Error && e.name === "AppOwnsFullError";
}

/** A write aimed at a page that is not an app, or at one whose `app/` folder
 *  is a child page's rather than an app's file set.
 *
 *  The second half is the one that matters. `slugify("App")` is `app`, so
 *  `<parent>/app/` is an ordinary page's own folder in some notebooks, and
 *  the rename pair in `writeAppFiles` would carry that page and everything
 *  under it out of the tree and then delete it. `kind` on the page's own
 *  index, and the absence of an `index.md` under `app/`, are what tell the
 *  two apart, and both are read before the first rename rather than after. */
export class NotAnAppError extends Error {
  readonly code = "not_app";
  constructor(message = "page is not an app") {
    super(message);
    this.name = "NotAnAppError";
  }
}

export function isNotApp(e: unknown): e is NotAnAppError {
  return e instanceof Error && e.name === "NotAnAppError";
}

export interface AppAssetInput {
  readonly name: string;
  readonly data: Uint8Array;
}

export interface AppFilesInput {
  readonly entryHtml?: string;
  /** Replaces the asset folder whole. A rebuild that names no assets keeps
   *  the ones already there; one that names an empty array clears them. */
  readonly assets?: readonly AppAssetInput[];
  readonly state?: unknown;
}

export interface CreateAppPageInput {
  readonly icon?: string;
  readonly description: string;
  readonly entryHtml: string;
  readonly assets?: readonly AppAssetInput[];
  readonly owns?: readonly { title: string; icon?: string; markdown?: string }[];
  readonly state?: unknown;
  /** The client name out of the grant. */
  readonly builtBy: string;
  readonly reason?: string;
  readonly src?: string;
}

export type AppFileRead =
  | { readonly kind: "file"; readonly mimeType: string; readonly data: Uint8Array }
  | { readonly kind: "missing" };

/** Match store errors by NAME, never `instanceof`. Next bundles route handlers
 *  and RSC pages into separate module layers, each with its own copy of these
 *  classes — an error thrown by the (shared, globalThis-pinned) Store fails
 *  `instanceof` against another layer's class. That silently turned 409s into
 *  raw 500s: the client retried with the same stale rev forever (the
 *  RevConflictError storm in the service error log), and MCP clients read the 500
 *  as id=null. */
export function isRevConflict(e: unknown): e is RevConflictError {
  return e instanceof Error && e.name === "RevConflictError";
}

export function isMetadataConflict(
  e: unknown,
): e is MetadataConflictError {
  return e instanceof Error && e.name === "MetadataConflictError";
}

export function isShareScopeConflict(
  e: unknown,
): e is ShareScopeConflictError {
  return e instanceof Error && e.name === "ShareScopeConflictError";
}

export function isQuickCaptureConflict(
  e: unknown,
): e is QuickCaptureConflictError {
  return e instanceof Error && e.name === "QuickCaptureConflictError";
}

export function isNotFound(e: unknown): e is NotFoundError {
  return e instanceof Error && e.name === "NotFoundError";
}

export function isPageRefNestValidation(
  e: unknown,
): e is PageRefNestValidationError {
  return e instanceof Error && e.name === "PageRefNestValidationError";
}

export function isNotionImportConflict(
  e: unknown,
): e is NotionImportConflictError {
  return e instanceof Error && e.name === "NotionImportConflictError";
}

export function isAttachmentValidation(
  e: unknown,
): e is AttachmentValidationError {
  return e instanceof Error && e.name === "AttachmentValidationError";
}

export function isShareSubtreeFull(e: unknown): e is ShareSubtreeFullError {
  return e instanceof Error && e.name === "ShareSubtreeFullError";
}

export function isAttachmentStoreUnavailable(
  e: unknown,
): e is AttachmentStoreUnavailableError {
  return e instanceof Error && e.name === "AttachmentStoreUnavailableError";
}

export function isShareUploadQuota(e: unknown): e is ShareUploadQuotaError {
  return e instanceof Error && e.name === "ShareUploadQuotaError";
}

export function isShareRemoteMedia(e: unknown): e is ShareRemoteMediaError {
  return e instanceof Error && e.name === "ShareRemoteMediaError";
}

export function isShareLinkScheme(e: unknown): e is ShareLinkSchemeError {
  return e instanceof Error && e.name === "ShareLinkSchemeError";
}

export function isShareAttachmentScope(
  e: unknown,
): e is ShareAttachmentScopeError {
  return e instanceof Error && e.name === "ShareAttachmentScopeError";
}

/** A task create or patch the schema, the link rules or the `?today=` contract
 *  refuse. Carries the reason, because a route answers 400 with it rather than
 *  a 500 with nothing. */
/** A widget Home will not take, with the code an agent branches on. */
export class HomeWidgetError extends Error {
  readonly code: "bad_request" | "too_large" | "too_many" | "not_found";
  constructor(code: HomeWidgetError["code"], message: string) {
    super(message);
    this.name = "HomeWidgetError";
    this.code = code;
  }
}
/** By name, because Next's module layers can each hold a copy of the class. */
export function isHomeWidgetError(error: unknown): error is HomeWidgetError {
  return error instanceof Error && error.name === "HomeWidgetError";
}

export class TaskValidationError extends Error {
  constructor(public reason: string) {
    super(reason);
    this.name = "TaskValidationError";
  }
}

export function isTaskValidation(e: unknown): e is TaskValidationError {
  return e instanceof Error && e.name === "TaskValidationError";
}

/** Two writers and one instance of a repeating task.
 *
 *  Completing a repeat is not idempotent: each one appends a log entry and
 *  moves `when` a rule date further on, so two ticks of the SAME instance
 *  silently skip a period. `mutate()` serialises them, so the second reads the
 *  already-advanced record and has no way to notice on its own. The client
 *  sends the `when` it was looking at and this is the answer when the record
 *  has moved since.
 *
 *  A 409 rather than a 400: nothing about the request is malformed, the task
 *  moved. No task `rev` exists and none is added. `when` is the whole of what a
 *  completion depends on. */
export class TaskConflictError extends Error {
  constructor(
    public reason: string,
    /** Where the instance actually stands now, so a client can re-read. */
    public currentWhen: string | undefined,
  ) {
    super(reason);
    this.name = "TaskConflictError";
  }
}

export function isTaskConflict(e: unknown): e is TaskConflictError {
  return e instanceof Error && e.name === "TaskConflictError";
}

/** What a caller may set when a task is minted. `id`, `created`, `updated`,
 *  `done` and `doneAt` are the store's to write. */
export interface CreateTaskInput {
  title: string;
  /** `YYYY-MM-DD` or the word `someday`. */
  when?: string;
  /** `HH:MM`, 24-hour, wall clock in the owner's zone. Needs `when` to be a day. */
  time?: string;
  /** The evening of that day. Needs `when` to be a day. */
  evening?: true;
  deadline?: string;
  category?: string;
  relatedPageIds?: string[];
  /** Markdown notes stored in the task file body, not frontmatter. */
  body?: string;
  /** The note that holds the checkbox, for a linked task. */
  page?: string;
  anchor?: TaskAnchor;
  repeat?: TaskRepeat;
  src?: string;
}

/** A patch. `null` clears a field, `undefined` leaves it alone. */
export interface UpdateTaskPatch {
  /** Unlinked only: the note line owns a linked task's title. */
  title?: string;
  when?: string | null;
  /** Both are statements about a day, so a patch that parks the task or sends
   *  it back to the Inbox clears them whether or not the caller named them. */
  time?: string | null;
  evening?: true | null;
  deadline?: string | null;
  category?: string | null;
  relatedPageIds?: string[] | null;
  body?: string;
  /** Required when body is supplied; the hash from readTaskDetails. */
  bodyRev?: string;
  repeat?: TaskRepeat | null;
  /** Unlinked only in this release. A linked task is completed through its
   *  note, which is the reconcile path. */
  done?: boolean;
  /** The caller's own local calendar day, `YYYY-MM-DD`. Required with
   *  `done: true`, because `doneAt` files the task under that day in the
   *  Logbook and the server has no timezone to fall back on. */
  today?: string;
  /** The `when` of the instance the caller was looking at, `null` for one
   *  filed under no day. Only a repeating task's completion takes it, and
   *  only to refuse with a 409 when the record has moved since: two ticks of
   *  one instance would otherwise skip a period with nothing said. Omitted
   *  means no check. */
  expectedWhen?: string | null;
  src?: string;
}

export interface TaskListFilter {
  list?: ListName;
  category?: string;
  /** The reader's own UTC offset in minutes, east positive, the shape of
   *  `-new Date().getTimezoneOffset()`. A completion is one UTC instant and
   *  the day it falls on is the reader's, so any read that includes the
   *  Logbook has to carry it. */
  offsetMinutes?: number;
}
