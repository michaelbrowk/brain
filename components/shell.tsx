"use client";

import { apiFetch, CLIENT_ID } from "@/lib/client";
import {
  canResumeConflictedDraft,
  createKeyedQueue,
  decodeDraft,
  encodeSaveRequest,
  encodeUnloadSaveRequest,
  isDraftOperation,
  isRetryableSaveFailure,
  latchDraftConflict,
  ownSavesAround,
  persistDraft,
  SaveRequestError,
  saveOperationSeq,
  saveRetryDelay,
  SaveSupersededError,
  saveMarkdown,
  type SentUnloadSave,
  type StoredDraft,
  unloadSaveBases,
} from "@/lib/autosave";
import { canonicalPageMarkdown } from "@/lib/page-markdown";
import { openTodayCount } from "./tasks-lists";
import { requestOpenThread } from "./mail-surface-client";
import { reloadTasks, useTasks } from "./tasks-client";
import { parseTaskLines } from "@/lib/tasks/task-lines";
import { sectionPageIds } from "@/lib/dated-sections";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Kbd, Skeleton, useShortcutTitle, type ToastOptions } from "./ui/primitives";
import { Empty } from "./ui/empty";
import { Button } from "./ui/button";
import { Background } from "./ui/background";
import { DUR, EASE_OUT, pageFade, pageTransition } from "@/lib/motion";
import { isEditableEventTarget } from "@/lib/editable-target";
import { serverBuildDiffers } from "@/lib/stale-chunk";
import {
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type SetStateAction,
} from "react";
import type { TreeNode } from "@/lib/store/types";
import type { SmartSortResult } from "./smart-sort-preview";
import dynamic from "next/dynamic";
import { useTheme } from "next-themes";
import type { PageMenuHandlers } from "./tree/row-menu";
import type { ExternalWriteResult } from "./editor/external-write";
import {
  CommandPalette,
  type CommandPaletteSelection,
} from "./command-palette";
import {
  parseSettingsPath,
  settingsPath,
  type SettingsSection,
} from "./settings/sections";
// `@/lib/modules` and not `@/lib/owner-settings`: this is a client component,
// and the settings file's reader imports `node:fs/promises`, which Turbopack
// refuses to put in a browser chunk.
import { ALL_MODULES_ON, type ModuleSwitches } from "@/lib/modules";
// code-split the mail client out of the notes bundle the same way as the
// editor — opening a note must not download ~9k lines of mail UI
const MailSurface = dynamic(
  () => import("./mail-surface").then((m) => m.MailSurface),
  { ssr: false },
);
// the settings surface code-splits the same way: the sections load when
// /settings opens, not with every note
const SettingsSurface = dynamic(
  () => import("./settings/settings-surface").then((m) => m.SettingsSurface),
  { ssr: false },
);
// and the tasks surface: someone opening a note must not download the lists
const TasksSurface = dynamic(
  () => import("./tasks-surface").then((m) => m.TasksSurface),
  { ssr: false },
);
import type { ShareEnableResult } from "./share-popover";
import { Hub } from "./hub";
import { MobileTabBar } from "./mobile-tab-bar";
import { KEYBOARD_MIN } from "./editor/touch-dock";
import { MobilePagesView } from "./mobile-pages-view";
import { MOVE_BLOCKED_MESSAGE } from "./page-move-dialog";
import {
  claimDialogFocus,
  type DialogFocusLease,
} from "./ui/dialog-focus-return";
import type { Template } from "@/lib/templates";
import { requestCompose } from "./mail-commands";
import { StickersLayer, stickerPrintCanvasHeight } from "./stickers";
import type { Sticker } from "@/lib/store/types";
import {
  LOSSY_LOAD_EVENT,
  NESTED_TABLE_BLOCKED_EVENT,
  TASKS_CHANGED_EVENT,
} from "@/lib/editor-events";
import {
  dispatchMailChange,
  parseBrainMailEvent,
  type BrainMailEvent,
} from "@/lib/mail/mail-events";
import {
  appendStandalonePageRef,
  mapMarkdownOffset,
  removeStandalonePageRefOccurrenceWithRestore,
  restoreStandalonePageRefAtOffset,
  standalonePageRefOccurrences,
  type StandalonePageRefRestorePoint,
} from "@/lib/page-ref-nesting";
import type {
  SearchHighlightRequest,
  SearchHighlightStatus,
  SearchTextTarget,
} from "@/lib/search-navigation";
import {
  isActiveShareGrant,
  isShareGrantExpired,
  resolveInheritedShareGrants,
} from "@/lib/share-grants";
import {
  loadStickerDraft,
  persistStickerDraft,
  saveStickerDraft,
} from "@/lib/sticker-draft";
import {
  PageRefNestingRequest,
  PageRefNestingScope,
  PageRefNestingSource,
  standalonePageRefAnchors,
  validatePageRefNestingTarget,
} from "./editor/page-ref-nesting";
import {
  adoptPrefetch,
  applyMove,
  canvasPresenceKey,
  COVER_GRADIENTS,
  DAILY_PARENT_TEMPLATE,
  dailyTemplateFor,
  dialogFocusFallback,
  fetchWithDeadline,
  findDailyChild,
  findDailyParent,
  findPath,
  firstId,
  FOCUS_STORAGE_KEY,
  formatLocalISODate,
  isShareScopeSnapshot,
  isVisibleFocusTarget,
  LOCAL_RECOVERY_UNAVAILABLE,
  loadedPageFromResponse,
  navigationPresenceReducer,
  PAGE_CACHE_CAP,
  NEWER_EDITS_KEPT,
  PAGE_REF_BODY_CHANGED,
  PAGE_REF_READBACK_FAILED,
  RECENT_LIMIT,
  RECENT_STORAGE_KEY,
  reconcileStructureMutation,
  removeNode,
  saveOperationKey,
  shareTreeRevision,
  SMART_UNDO_MS,
  smartChildSignature,
  STRUCTURE_MUTATION_TIMEOUT_MS,
  captureThought,
  type CreatedPageRef,
  type EditorContextPageRef,
  type FocusDialogSession,
  type FocusPageDialogTarget,
  type LoadedPage,
  type PageRefNestingOperation,
  type PageRefRemoveTarget,
  type PageRefUndo,
  toastAdmit,
  toastRelease,
  type SaveState,
  type ShellInitialPage,
  type ShellSurface,
  type ShellToast,
  type ShellToastPill,
  type TasksListState,
  type ToastAdmission,
} from "./shell/helpers";
import {
  reconcilePageRefEffect,
  type PageRefEffectReceipt,
} from "./shell/page-ref-reconcile";
import { ShellSidebar } from "./shell/sidebar";
import { ShellTopbar, type ShellTopbarProps } from "./shell/topbar";
import { PageCover, PageHead } from "./shell/page-head";
import { PageBody } from "./shell/page-body";
import { AppCanvas } from "./shell/app-canvas";
import { CanvasPresence } from "./shell/canvas-presence";
import { ShellOverlays } from "./shell/overlays";
import {
  draftSourcesForOperation,
  draftStorageKey,
  draftStoragePrefix,
  isDraftStorageKeyForPage,
  legacyDraftStorageKey,
  mergeDraftSources,
} from "./shell/draft-sources";

export type { ShellInitialPage } from "./shell/helpers";

/**
 * How long a plain message stands. It is tuned for a sentence nobody has to
 * act on — a caller that owes the reader a way back passes its own window.
 */
const TOAST_MS = 2200;

/**
 * How long a refusal stands. Shorter than a report: it answers a gesture the
 * reader has just made and is still watching, so it has nothing to be found
 * and nothing to be reached for.
 */
const URGENT_TOAST_MS = 3200;
/** Window of the "Brain was updated" pill: the undo length, since it too
 *  carries a press the reader has to notice and reach. A pill with an
 *  action holds the queue behind it, so it cannot stand without a window. */
const REDEPLOY_TOAST_MS = 10_000;

/** One standing pill's own window and the state of its own action. */
type ToastClock = {
  /** Its place in the column, kept by a report that takes it by id. */
  key: number;
  timer: ReturnType<typeof setTimeout> | null;
  endsAt: number;
  /** What a hover-paused window has left to run. */
  leftMs: number;
  /** True from the moment its action spends it, so that a same-id message
   *  said from inside the press does not count as the window taking it: only
   *  a pill that leaves unspent owes its caller `onExpire`. */
  spent: boolean;
  /** Its action has begun and not yet settled. */
  pending: boolean;
};

/** How long the sorted body keeps its arrival flag. Long enough for the
 *  ladder to finish, short enough that a later re-render cannot replay it. */
const SORTED_IN_MS = 900;
/** The undo pill waits for the document to settle before it rises. */
const SMART_UNDO_RISE_MS = 400;

/** Search and Pages are layers over a canvas that stays mounted, so they own
 *  no URL of their own. They do own a history entry, at the URL underneath:
 *  that is what makes the phone's Back gesture and the iOS edge swipe leave
 *  them, and it is the affordance whose absence used to force a Back row into
 *  each header. */
type MobileOverlay = "pages" | "search";

/** Whether a note's markdown holds a checkbox line at all. The store's own
 *  reader, so "a task line" means here exactly what the reconcile means by it
 *  — a `[x]` counts, and a bracket pair inside a fence does not. */
function hasTaskLine(markdown: string): boolean {
  return parseTaskLines(markdown).length > 0;
}

function currentOverlayEntry(): MobileOverlay | null {
  const state = window.history.state as { brainMobileOverlay?: unknown } | null;
  const overlay = state?.brainMobileOverlay;
  return overlay === "pages" || overlay === "search" ? overlay : null;
}

/** One entry serves both layers: opening Search over Pages replaces the
 *  entry rather than stacking a second one, so a single Back leaves. */
function pushOverlayEntry(overlay: MobileOverlay) {
  const state = { brainMobileOverlay: overlay };
  if (currentOverlayEntry()) {
    window.history.replaceState(state, "", window.location.href);
    return;
  }
  window.history.pushState(state, "", window.location.href);
}

/** Body of a notes canvas: a `fallback` (skeleton or load error) while the
 *  page is cold, then the resolved page. The fallback exits in place
 *  (absolute skeleton, fast fade) while the body fades in, so the canvas is
 *  never empty between the two. A page already on hand when the canvas
 *  mounted (SSR seed, cache hit) rides the canvas enter instead of running a
 *  second fade. */
function NotesCanvasBody({
  ready,
  /** The body was just written by Smart sort: its blocks assemble in reading
   *  order rather than the document appearing whole (`milkdown.css`). */
  sortedIn = false,
  fallback,
  children,
}: {
  ready: boolean;
  sortedIn?: boolean;
  fallback: ReactNode;
  children: ReactNode;
}) {
  const [readyAtMount] = useState(ready);
  return (
    <>
      <AnimatePresence>{ready ? null : fallback}</AnimatePresence>
      {ready && (
        <motion.div
          className="brain-page-body"
          data-sorted-in={sortedIn ? "" : undefined}
          initial={readyAtMount ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: DUR.base, ease: EASE_OUT }}
        >
          {children}
        </motion.div>
      )}
    </>
  );
}

export function Shell({
  tree: initialTree,
  initialSelectedId,
  initialSurface = "notes",
  initialSettingsSection = null,
  initialMailSettingsAccountId = null,
  initialPage,
  modules: initialModules = ALL_MODULES_ON,
}: {
  tree: TreeNode[];
  initialSelectedId?: string | null;
  /** "settings" mounts the settings surface (/settings and
   *  /settings/[section]); "tasks" mounts the tasks surface (/tasks). */
  initialSurface?: ShellSurface;
  /** The section of a /settings/[section] deep link; null is the root list
   *  (mobile) — desktop normalises it to "appearance" on mount. */
  initialSettingsSection?: SettingsSection | null;
  /** The /settings/mail?account=<id> deep link. */
  initialMailSettingsAccountId?: string | null;
  /** Server-read body of `initialSelectedId` (deep link / reload). Seeds the
   *  page cache so the first paint is content; the load effect still
   *  revalidates it against the server like any cache hit. */
  initialPage?: ShellInitialPage;
  /** The owner's module switches, read by the server component that renders
   *  this shell, so a page never paints a module that is off. Optional and
   *  defaulting to both on, because the DOM contract and several unit
   *  harnesses render <Shell> directly and none of them is about modules. */
  modules?: ModuleSwitches;
}) {
  const [tree, setTree] = useState(initialTree);
  // Server truth that changes at runtime, held the way the tree is held: a
  // useState seeded from a prop and refreshed by the live stream. It is not
  // navigation, so it stays out of navigationPresenceReducer.
  const [modules, setModules] = useState(initialModules);
  const [
    {
      selectedId,
      surface,
      settingsSection,
      tasksList,
      epoch: navigationPresenceEpoch,
    },
    dispatchNavigationPresence,
  ] = useReducer(navigationPresenceReducer, {
    selectedId:
      initialSurface !== "notes"
        ? null
        : initialSelectedId === undefined
          ? firstId(initialTree)
          : initialSelectedId,
    surface: initialSurface,
    settingsSection:
      initialSurface === "settings" ? initialSettingsSection : null,
    // no deep link into a list yet: /tasks is the whole route, and the open
    // list lives in navigation state from there
    tasksList: null,
    epoch: 0,
  });
  const mailOpen = surface === "mail";
  const tasksOpen = surface === "tasks";
  const settingsActive = surface === "settings";
  const setSelectedId = useCallback(
    (value: SetStateAction<string | null>) =>
      dispatchNavigationPresence({ type: "selected-id", value }),
    [],
  );
  /** Move the canvas to a surface. It was a two-state `setMailOpen`, and a
   *  third destination left it with nowhere to send "not mail": leaving Tasks
   *  would have landed on notes by accident. */
  const setSurface = useCallback(
    (next: ShellSurface) =>
      dispatchNavigationPresence({ type: "surface", surface: next }),
    [],
  );
  const [mailSurfaceRevision, setMailSurfaceRevision] = useState(0);
  // Bumped by a task written anywhere but this tab (another tab, an MCP call,
  // the repeat rule advancing one). The surface refetches on it.
  const [taskSurfaceRevision, setTaskSurfaceRevision] = useState(0);
  // A pending New task request is acknowledged by the dialog's surface.
  // Keep the serial separate so a later Tasks remount cannot replay it.
  const taskCaptureSerial = useRef(0);
  const [taskCaptureRequest, setTaskCaptureRequest] = useState(0);
  const taskCaptureHandled = useCallback((request: number) => {
    setTaskCaptureRequest((current) => current === request ? 0 : current);
  }, []);
  // Bumped by a notification written anywhere but this tab (the reminder scan,
  // the mail poll, another tab's read). The bell and Home's first row refetch
  // on it, through the one module both subscribe to.
  const [homeRevision, setHomeRevision] = useState(0);
  const [notificationRevision, setNotificationRevision] = useState(0);
  const selectedIdRef = useRef(selectedId);
  const surfaceRef = useRef(surface);
  const treeRef = useRef(tree);
  useLayoutEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);
  useLayoutEffect(() => {
    surfaceRef.current = surface;
  }, [surface]);
  useLayoutEffect(() => {
    treeRef.current = tree;
  }, [tree]);
  const [recentIds, setRecentIds] = useState<string[]>([]);
  const [seededPage] = useState(() =>
    initialPage && initialPage.id === selectedId
      ? loadedPageFromResponse(initialPage.id, initialPage)
      : null,
  );
  const [page, setPage] = useState<LoadedPage | null>(seededPage);
  // A cold page whose GET failed: id + HTTP status (null for a network-level
  // failure). Without it the reader sat on the skeleton forever. Cleared by
  // Try again (which re-runs the load effect via pageLoadAttempt) — a later
  // successful load renders `page`, which always wins over this branch.
  const [pageLoadError, setPageLoadError] = useState<{
    id: string;
    status: number | null;
  } | null>(null);
  const [pageLoadAttempt, setPageLoadAttempt] = useState(0);
  const retryPageLoad = useCallback(() => {
    setPageLoadError(null);
    setPageLoadAttempt((attempt) => attempt + 1);
  }, []);
  const [save, setSave] = useState<SaveState>("idle");
  const [recoveryCopyId, setRecoveryCopyId] = useState<string | null>(null);
  // The way out of a conflict that is running ("Keep mine" or "Take
  // theirs"; "Save a copy" is `recoveryCopyId`). The ref refuses a second
  // press in the same frame, the state draws the pill.
  const [conflictChoice, setConflictChoice] = useState<{
    id: string;
    kind: "mine" | "theirs";
  } | null>(null);
  const conflictChoiceRef = useRef<string | null>(null);
  const [recoveryMessage, setRecoveryMessage] = useState<{
    id: string;
    text: string;
  } | null>(null);
  const [localRecoveryUnavailableIds, setLocalRecoveryUnavailableIds] =
    useState<Set<string>>(new Set());
  const [mobilePagesOpen, setMobilePagesOpen] = useState(false);
  /** A mail sheet is up: the composer or an attachment viewer. It reports
   *  through `MailSurface`'s `onSheetOpenChange`, the way the surface
   *  already reports its account status: the sheet is a portal at the body
   *  and the shell cannot see it in its own tree, but the shell is what has
   *  to step back from it. */
  const [mailSheetOpen, setMailSheetOpen] = useState(false);
  const [taskDialogOpen, setTaskDialogOpen] = useState(false);
  const [mobileViewport, setMobileViewport] = useState(false);
  const mobileSearchTabRef = useRef<HTMLButtonElement | null>(null);
  const mobilePagesTabRef = useRef<HTMLButtonElement | null>(null);
  const mainRef = useRef<HTMLElement | null>(null);
  const [focusMode, setFocusMode] = useState(false);
  const [focusModeLoaded, setFocusModeLoaded] = useState(false);
  const exitFocusTitle = useShortcutTitle("Exit focus mode", "⌘\\");
  // B5: the canvas offset follows the sidebar in ONE reflow — on collapse
  // once the transform spring settles (onCollapsed), on expand at once so
  // the panel slides into room that is already there.
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  // leaving focus mode re-arms the collapse for the next entry (a derived
  // reset during render, not an effect: the offset must be back before the
  // panel starts sliding in)
  if (!focusMode && sidebarCollapsed) setSidebarCollapsed(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [focusTitleId, setFocusTitleId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{
    id: string;
    title: string;
    error?: string;
  } | null>(null);
  const [countdown, setCountdown] = useState(7);
  const deleteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const countdownTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const deletingRef = useRef<Set<string>>(new Set());
  const [paletteOpen, setPaletteOpen] = useState(false);
  const paletteReturnFocusRef = useRef<HTMLElement | null>(null);
  const searchHighlightRequestRef = useRef(0);
  const searchHighlightRef = useRef<SearchHighlightRequest | null>(null);
  const [searchHighlight, setSearchHighlight] =
    useState<SearchHighlightRequest | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  // /settings/mail?account=<id> — the account whose details the Mail section
  // opens. Set by the deep-link toasts and re-read from the URL on popstate.
  const [mailSettingsAccountId, setMailSettingsAccountId] = useState<
    string | null
  >(initialMailSettingsAccountId);
  // Settings entered from inside the app: closing goes history.back() and the
  // previous page restores from the cache. A cold /settings load exits home.
  const settingsEnteredInAppRef = useRef(false);
  // The mobile drill-down that pushed /settings/<section> over the root list:
  // its Back pops history; a deep link straight into a section rewrites in
  // place instead (no synthetic history).
  const settingsDrilledFromRootRef = useRef(false);
  /** A command that navigates out of a layer spends that layer's history
   *  entry through the navigation itself, and a create runs a request before
   *  it navigates. The flag tells the close that follows not to pop the same
   *  entry a second time; a command that ends without navigating spends it on
   *  the way out instead. */
  const overlayNavigationRef = useRef(false);

  const dialogFocusOwnerRef = useRef(0);
  const historyOpenRequestRef = useRef(0);
  const dialogReturnFocusRef = useRef<DialogFocusLease | null>(null);
  const [renameTarget, setRenameTarget] =
    useState<FocusPageDialogTarget | null>(null);
  const [moveTarget, setMoveTarget] = useState<FocusPageDialogTarget | null>(null);
  const [editorContextTargetId, setEditorContextTargetId] = useState<
    string | null
  >(null);
  const editorContextTargetRef = useRef<string | null>(null);
  const [editorContextPageRef, setEditorContextPageRef] =
    useState<EditorContextPageRef | null>(null);
  const editorContextPageRefRef = useRef<EditorContextPageRef | null>(null);
  const [pageRefRemoveTarget, setPageRefRemoveTarget] =
    useState<PageRefRemoveTarget | null>(null);
  const pageRefRemovalBusyRef = useRef(false);
  const pageRefRemovalAttemptRef = useRef<{
    key: string;
    markdown: string;
    restorePoint: StandalonePageRefRestorePoint;
    receipt: PageRefEffectReceipt;
  } | null>(null);
  const [pageRefUndo, setPageRefUndo] = useState<PageRefUndo | null>(null);
  const pageRefUndoRef = useRef<PageRefUndo | null>(null);
  const [mobileKeyboardOpen, setMobileKeyboardOpen] = useState(false);
  const [trashOpen, setTrashOpen] = useState(false);
  const [historyDialog, setHistoryDialog] =
    useState<FocusDialogSession | null>(null);
  const historyOpen = historyDialog?.open ?? false;
  const [historyBaseRevision, setHistoryBaseRevision] = useState("");
  /** The general-purpose pills, oldest first, as the overlay draws them. */
  const [toasts, setToasts] = useState<readonly ShellToastPill[]>([]);
  /** The refusal channel: one sentence, its own pill, never queued. */
  const [urgentToast, setUrgentToast] = useState<string | null>(null);
  const urgentTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** The standing pills, oldest first, readable synchronously from inside
   *  `showToast`. */
  const toastsRef = useRef<readonly ShellToast[]>([]);
  /** Each standing pill's own window and the state of its own action. Every
   *  pill counts, pauses and is spent on its own, so two undos up at once
   *  never share a timer or a lock. */
  const toastClocks = useRef(new Map<ShellToast, ToastClock>());
  const toastKeys = useRef(0);
  /** Reports waiting for the standing undos to live out their windows. */
  const toastQueue = useRef<ShellToast[]>([]);
  const leaveToastRef = useRef<(toast: ShellToast, spent: boolean) => void>(() => {});
  /** One Smart sort, from the press to Apply or Cancel. It exists from the
   *  click, holding the children it will rearrange, and `result` is the
   *  arrangement when it lands: the client already has the titles and icons,
   *  so the wait can show the pile rather than a skeleton of it. */
  const [smartSort, setSmartSort] = useState<{
    pageId: string;
    childSig: string;
    pages: TreeNode[];
    result: SmartSortResult | null;
  } | null>(null);
  /** Cancel's abort, and the guard that keeps a late answer out of a dialog
   *  the reader has already closed. */
  const smartAbort = useRef<AbortController | null>(null);
  const [smartLoading, setSmartLoading] = useState(false);
  /** The Apply write is in flight. The dialog holds through it, so a save
   *  that fails can answer where the reader pressed instead of leaving a
   *  closed dialog over an unchanged document. */
  const [smartApplying, setSmartApplying] = useState(false);
  const [smartApplyError, setSmartApplyError] = useState<string | null>(null);
  /** The page whose body was just written by Smart sort, so the document
   *  assembles instead of appearing whole. It is a page id and not a flag:
   *  the window is 900ms, and a reader who leaves inside it would otherwise
   *  watch the NEXT page ladder in as though it had been sorted. */
  const [sortedIn, setSortedIn] = useState<string | null>(null);
  const sortedInTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const smartUndoOpenTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [smartUndoOpen, setSmartUndoOpen] = useState(false);
  const [smartUndoPageId, setSmartUndoPageId] = useState<string | null>(null);
  const smartUndoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const smartUndoEndsAt = useRef(0);
  const smartUndoLeftMs = useRef(0);
  /** Drops the open Smart sort and the request behind it. Cancel is this
   *  with a button on it, and navigation is this on the way out — the dialog
   *  now exists while the model is working, so leaving has something to
   *  abort rather than letting the call run on to its own 25s ceiling. */
  const discardSmartSort = useCallback(() => {
    smartAbort.current?.abort();
    smartAbort.current = null;
    setSmartSort(null);
    setSmartApplying(false);
    setSmartApplyError(null);
  }, []);

  const updateMailConfiguredFromSettings = useCallback(
    () => {
      setMailSurfaceRevision((revision) => revision + 1);
    },
    [],
  );

  // Desktop has no settings root list: the bare /settings (a deep link, or
  // the viewport crossing to desktop) normalises to the first section in
  // place — no extra history entry.
  useEffect(() => {
    if (!settingsActive || settingsSection !== null) return;
    if (window.matchMedia("(max-width: 767px)").matches) return;
    window.history.replaceState({}, "", settingsPath("appearance"));
    dispatchNavigationPresence({
      type: "surface",
      surface: "settings",
      settingsSection: "appearance",
    });
  }, [settingsActive, settingsSection, mobileViewport]);

  // A MODULE THAT GOES OFF WHILE ITS SURFACE IS THE ONE ON SCREEN.
  //
  // The server component turns a fresh load away and `onPop` turns a back
  // button away, and neither of those is the case where the switch moves
  // under a tab that is already open: the canvas would sit on a Mail surface
  // whose routes now answer 409. `replaceState` and not a push, because the
  // surface the reader was on no longer exists and must not become a back
  // target.
  useEffect(() => {
    if ((surface === "mail" && !modules.mail) || (surface === "tasks" && !modules.tasks)) {
      window.history.replaceState({}, "", "/");
      dispatchNavigationPresence({ type: "surface", surface: "notes" });
      return;
    }
    if (surface === "settings" && settingsSection === "mail" && !modules.mail) {
      window.history.replaceState({}, "", settingsPath("appearance"));
      dispatchNavigationPresence({
        type: "surface",
        surface: "settings",
        settingsSection: "appearance",
      });
    }
  }, [modules, surface, settingsSection]);

  useEffect(() => {
    const mobile = window.matchMedia("(max-width: 767px)");
    const updateMobileViewport = () => setMobileViewport(mobile.matches);
    updateMobileViewport();
    mobile.addEventListener("change", updateMobileViewport);
    return () => mobile.removeEventListener("change", updateMobileViewport);
  }, []);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const updateKeyboard = () => {
      const covered =
        window.innerHeight - (viewport.offsetTop + viewport.height);
      setMobileKeyboardOpen(covered > KEYBOARD_MIN);
    };
    updateKeyboard();
    viewport.addEventListener("resize", updateKeyboard);
    viewport.addEventListener("scroll", updateKeyboard);
    return () => {
      viewport.removeEventListener("resize", updateKeyboard);
      viewport.removeEventListener("scroll", updateKeyboard);
    };
  }, []);

  const rememberPaletteInvoker = useCallback((invoker?: HTMLElement) => {
    const target = invoker ?? document.activeElement;
    paletteReturnFocusRef.current =
      target instanceof HTMLElement && target !== document.body ? target : null;
  }, []);

  const clearSearchHighlightIntent = useCallback(() => {
    searchHighlightRequestRef.current += 1;
    searchHighlightRef.current = null;
    setSearchHighlight(null);
  }, []);

  useEffect(() => {
    const current = searchHighlightRef.current;
    if (current && current.pageId !== selectedId) {
      clearSearchHighlightIntent();
    }
  }, [clearSearchHighlightIntent, selectedId]);

  const openPalette = useCallback(
    (invoker?: HTMLElement) => {
      clearSearchHighlightIntent();
      rememberPaletteInvoker(invoker);
      if (mobileViewport) {
        setMobilePagesOpen(false);
        pushOverlayEntry("search");
      }
      setPaletteOpen(true);
    },
    [
      clearSearchHighlightIntent,
      mobileViewport,
      rememberPaletteInvoker,
    ],
  );

  const onPaletteOpenChange = useCallback((open: boolean) => {
    if (open) {
      setPaletteOpen(true);
      return;
    }
    const target = paletteReturnFocusRef.current;
    paletteReturnFocusRef.current = null;
    setPaletteOpen(false);
    // Spend the entry the phone's Search rode in on, unless a command is
    // already navigating out of it and will rewrite the same entry.
    const navigating = overlayNavigationRef.current;
    overlayNavigationRef.current = false;
    if (!navigating && currentOverlayEntry() === "search") {
      window.history.back();
    }
    // The desktop palette is a modal that stays mounted through its exit
    // tween, so the app is still aria-hidden for a few frames after close.
    // Poll (bounded) until a visible target exists instead of assuming two.
    let attemptsLeft = 24;
    const restoreFocus = () => {
      const currentSearchTrigger = Array.from(
        document.querySelectorAll<HTMLElement>(
          '[data-mobile-tab="search"], [data-search-trigger="desktop"]',
        ),
      ).find(isVisibleFocusTarget);
      const focusTarget = isVisibleFocusTarget(target)
        ? target
        : (currentSearchTrigger ?? mainRef.current);
      if (isVisibleFocusTarget(focusTarget)) {
        focusTarget.focus({ preventScroll: true });
        return;
      }
      attemptsLeft -= 1;
      if (attemptsLeft > 0) window.requestAnimationFrame(restoreFocus);
    };
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(restoreFocus);
    });
  }, []);
  // Smart Sort writes plain markdown (headings + page links) into the body;
  // undo restores the prior body verbatim
  const smartUndo = useRef<{
    id: string;
    markdown: string;
    rev: string;
  } | null>(null);
  const [editorEpoch, setEditorEpoch] = useState(0);
  const [nestingEditor, setNestingEditor] = useState<{
    pageId: string;
    sourceId: string;
    occurrence: number;
  } | null>(null);
  const { theme, resolvedTheme, setTheme } = useTheme();
  const revisionsRef = useRef<Map<string, string>>(new Map());
  // Body paired with revisionsRef. Unlike the navigation cache, this advances
  // only when the editor adopts a server revision or a PUT is confirmed.
  const baseMarkdownRef = useRef<Map<string, string>>(new Map());
  const saveQueueRef = useRef(createKeyedQueue());
  const queuedSaveRef = useRef<Map<string, { id: string; promise: Promise<boolean> }>>(
    new Map(),
  );
  // Canonical bodies of this tab's saves that are queued or on the wire, by
  // page and operation. Any of them may be what the server holds by the time
  // a closing-tab save lands, so that save cuts a span against each.
  const sentBodiesRef = useRef<Map<string, Map<string, string>>>(new Map());
  // Closing-tab saves sent per page, oldest first. An edit made before one
  // (by `saveOperationSeq`) is stale behind it and must never write over it;
  // an edit made after it, a typed one or a rewrite, is newer.
  const unloadSavesRef = useRef<Map<string, SentUnloadSave[]>>(new Map());
  // Numbers this document's edits in the order they are made.
  const saveSeqRef = useRef(0);
  // A save that failed for a reason time can fix is tried again while the tab
  // lives, further apart each round (`saveRetryDelay`), until one lands. The
  // failure toast has told the owner, and the save dot stays on error until
  // then. One timer per page.
  const saveRetriesRef = useRef(
    new Map<string, { timer: ReturnType<typeof setTimeout> | null; failures: number }>(),
  );
  const retrySaveLaterRef = useRef<(id: string, operationId: string) => void>(
    () => {},
  );
  const conflictedPagesRef = useRef<Set<string>>(new Set());
  const localRecoveryUnavailableRef = useRef<Set<string>>(new Set());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingRef = useRef<{
    id: string;
    md: string;
    operationId: string;
  } | null>(null);
  const flushPendingRef = useRef<() => Promise<boolean>>(() =>
    Promise.resolve(true),
  );
  const editorFlushRef = useRef<() => void>(() => {});
  // A slash creation places the server's new child link at the cursor.
  const cursorPageCreationRef = useRef<string | null>(null);
  // The live editor's in-place apply of a body written elsewhere, filed under
  // the page it shows: a late answer for another page must never reach it.
  const editorExternalWriteRef = useRef<{
    pageId: string;
    apply: (markdown: string) => ExternalWriteResult;
  } | null>(null);
  const editorDirtyRef = useRef<string | null>(null);
  const coverQueueRef = useRef(createKeyedQueue());
  const coverConfirmedRef = useRef<Map<string, string | undefined>>(new Map());
  const coverLatestOperationRef = useRef<Map<string, number>>(new Map());
  const coverOperationRef = useRef(0);
  // Smart Sort snapshots the current direct-child set before its async preview.
  const curChildrenRef = useRef<TreeNode[]>([]);
  // Only one centre-drop may be active. The editor remains server-first and
  // frozen while this operation settles, so autosave cannot race its body move.
  const pageRefNestingOperationsRef = useRef(
    new Map<string, PageRefNestingOperation>(),
  );

  /** Whether a pill's own action has begun and not yet settled. */
  const toastPending = useCallback(
    (toast: ShellToast) => toastClocks.current.get(toast)?.pending ?? false,
    [],
  );

  /** Hands the overlay what stands now. */
  const publishToasts = useCallback(() => {
    setToasts(
      toastsRef.current.map((toast) => {
        const clock = toastClocks.current.get(toast);
        return { key: clock?.key ?? 0, toast, pending: clock?.pending ?? false };
      }),
    );
  }, []);

  /** Arms the dismissal for one standing pill, `ms` from now. */
  const armToast = useCallback((toast: ShellToast, ms: number) => {
    const clock = toastClocks.current.get(toast);
    if (!clock) return;
    if (clock.timer) clearTimeout(clock.timer);
    clock.endsAt = Date.now() + ms;
    clock.leftMs = ms;
    clock.timer = setTimeout(() => {
      clock.timer = null;
      // An undo under way is the way back being taken, not lost: the pill
      // stands, saying so, and the settle takes it down.
      if (clock.pending) return;
      leaveToastRef.current(toast, false);
    }, ms);
  }, []);

  /**
   * Puts one step of the column on screen and starts the window of the pill
   * that just arrived.
   *
   * `durationMs: null` starts NO window. The pill stands until a message
   * wearing its id replaces it or its action is spent — which is what a
   * sentence said before its answer has landed needs (a task's "Completed"),
   * since the alternative is a guessed duration that either leaves before the
   * answer does or draws a countdown over a deadline nobody has.
   *
   * A pill leaving unspent is an event its caller may be waiting on — a delete
   * parked behind an Undo goes out at this moment and no other. Spent by its
   * own action it owes nothing; taken by its window, by a message wearing its
   * id, or by a fourth undo arriving, it says so through `onExpire`, once the
   * column already says who stands now.
   */
  const applyToasts = useCallback(
    (admitted: ToastAdmission) => {
      const clocks = toastClocks.current;
      // A pill whose action is settling is spent as far as `onExpire` goes:
      // the way back is being taken, and flushing behind it would undo the
      // Undo.
      const owed = admitted.left.filter((toast) => {
        const clock = clocks.get(toast);
        return !clock?.spent && !clock?.pending;
      });
      let inherited = admitted.replaced ? clocks.get(admitted.replaced)?.key : undefined;
      for (const toast of toastsRef.current) {
        if (admitted.present.includes(toast)) continue;
        const clock = clocks.get(toast);
        if (clock?.timer) clearTimeout(clock.timer);
        clocks.delete(toast);
      }
      toastsRef.current = admitted.present;
      toastQueue.current = [...admitted.waiting];
      for (const toast of admitted.present) {
        if (clocks.has(toast)) continue;
        const key = inherited ?? ++toastKeys.current;
        inherited = undefined;
        clocks.set(toast, {
          key,
          timer: null,
          endsAt: 0,
          leftMs: 0,
          spent: false,
          pending: false,
        });
        if (toast.durationMs !== null) armToast(toast, toast.durationMs ?? TOAST_MS);
      }
      publishToasts();
      for (const toast of owed) toast.onExpire?.();
    },
    [armToast, publishToasts],
  );

  /** One pill leaves the column: its window closed (`spent` false) or its
   *  action was spent. A pill already gone — replaced under its id while its
   *  action was open, say — is not taken down a second time. */
  const leaveToast = useCallback(
    (toast: ShellToast, spent: boolean) => {
      const clock = toastClocks.current.get(toast);
      if (!clock || !toastsRef.current.includes(toast)) return;
      const owes = !spent && !clock.spent && !clock.pending;
      applyToasts(toastRelease(toastsRef.current, toastQueue.current, toast, toastPending));
      if (owes) toast.onExpire?.();
    },
    [applyToasts, toastPending],
  );
  useEffect(() => {
    leaveToastRef.current = leaveToast;
  }, [leaveToast]);

  /**
   * The shell's one general-purpose snackbar. Most callers pass a sentence and
   * nothing else — it says it and goes. `options` is for the few that owe the
   * reader a way back: an undo action, and the longer window it takes to
   * notice one and reach it.
   *
   * A message never overwrites a standing UNDO. One that carries a way back of
   * its own stands on top of it at once, and both stay live (`toastAdmit`):
   * block a sender, then press a section's Done, and there are two pills, two
   * rings and two Undos. A REPORT waits while any undo stands. The one thing
   * that may take a pill's place is a message wearing the SAME id: that is the
   * same sentence said again, not a second one, and it carries its own way
   * back with it. Mail's section Done leans on exactly that: every Done wears
   * one id, so a second Done takes the pill from the first, and the first
   * hears `onExpire` and sends what it held.
   *
   * The exception is `urgent`. Waiting is right for a REPORT and wrong for a
   * REFUSAL — an Accept the service does not take has to say so with the
   * press, not nine seconds later when a standing undo's window closes and
   * the sentence is no longer even true. So a refusal takes its own pill
   * above the standing ones and never touches the queue.
   */
  const showToast = useCallback(
    (title: string, options?: ToastOptions) => {
      if (options?.urgent) {
        setUrgentToast(title);
        if (urgentTimer.current) clearTimeout(urgentTimer.current);
        urgentTimer.current = setTimeout(() => {
          urgentTimer.current = null;
          setUrgentToast(null);
        }, URGENT_TOAST_MS);
        return;
      }
      applyToasts(
        toastAdmit(
          toastsRef.current,
          toastQueue.current,
          { title, ...options },
          toastPending,
        ),
      );
    },
    [applyToasts, toastPending],
  );

  /**
   * Runs one pill's own action, then takes that pill down so the undo cannot
   * be pressed twice while the restore is still running — in that order,
   * because an action that REFUSES (`false`: another mail action holds the
   * lock, or there is nothing left to bring back) must not spend the way
   * back. A refused press leaves the message and its remaining window exactly
   * where they were. The pills beside it are not touched.
   */
  const runToastAction = useCallback(
    (toast: ShellToast) => {
      const clock = toastClocks.current.get(toast);
      const action = toast.onAction;
      // One open action per pill. A second press, or ⌘Z, while the first is
      // still settling would start the same reversal twice.
      if (!clock || !action || clock.pending) return;
      // Spent BEFORE the action runs: an action may say the same pill again
      // from inside the press (the discard's Undo after its account left
      // flushes and respeaks), and that replacement is the press spending
      // the pill, not the window closing on it, so no `onExpire` is owed. A
      // refusal hands the flag back, since the pill goes on standing with
      // its window; a pending promise hands it back too, and the settle
      // spends it.
      clock.spent = true;
      let outcome: ReturnType<typeof action>;
      try {
        outcome = action();
      } catch (error) {
        // A throw is not a spend: nothing was taken back, so the pill goes on
        // standing with its window, and still owes `onExpire` when that
        // closes. The error goes on to the page like any other.
        clock.spent = false;
        throw error;
      }
      if (outcome === false) {
        clock.spent = false;
        return;
      }
      if (!(outcome instanceof Promise)) {
        leaveToast(toast, true);
        return;
      }
      clock.spent = false;
      /* The action has begun but cannot finish yet — an undo whose own
         request is still out (a Block taken back, a letter archived again).
         The pill stands, its button out of reach, until the promise settles;
         only THEN is it spent. Its window closing meanwhile does not take it
         down and owes no `onExpire`. A pill that left meanwhile (a same-id
         message took it) is not taken down a second time. */
      clock.pending = true;
      publishToasts();
      void outcome.then(
        () => {},
        () => {},
      ).then(() => {
        clock.pending = false;
        leaveToast(toast, true);
      });
    },
    [leaveToast, publishToasts],
  );

  /** Hover holds the hovered message. Its drain ring pauses under the pointer
   *  (one `animation-play-state` on that pill), and its timer with it — the
   *  pills beside it go on counting, since the hand is reaching for one Undo
   *  and not the others. */
  const pauseToast = useCallback((toast: ShellToast) => {
    const clock = toastClocks.current.get(toast);
    if (!clock?.timer) return;
    clearTimeout(clock.timer);
    clock.timer = null;
    clock.leftMs = Math.max(0, clock.endsAt - Date.now());
  }, []);
  const resumeToast = useCallback(
    (toast: ShellToast) => {
      const clock = toastClocks.current.get(toast);
      // A window-less pill has nothing to resume. The overlay does not wire
      // hover on such a pill either; this is the guard for the other order.
      if (!clock || clock.timer || toast.durationMs === null) return;
      armToast(toast, clock.leftMs);
    },
    [armToast],
  );
  useEffect(
    () => () => {
      for (const clock of toastClocks.current.values()) {
        if (clock.timer) clearTimeout(clock.timer);
      }
      if (urgentTimer.current) clearTimeout(urgentTimer.current);
      if (sortedInTimer.current) clearTimeout(sortedInTimer.current);
      if (smartUndoOpenTimer.current) clearTimeout(smartUndoOpenTimer.current);
    },
    [],
  );

  /**
   * ⌘Z reaches the NEWEST standing pill's action, the way it already reaches
   * a pending page delete three hundred lines below. Without it the way back
   * lived only under the pointer — the pill is a `role="status"`, focus never
   * moves there, and the Tab order does not pass through it — so the ten
   * seconds a bulk archive offers were mouse-only. With two undos up, the
   * newest is the one the reader just did; once it has gone, a second ⌘Z
   * reaches the one under it. While the newest's own undo is still going out,
   * ⌘Z is swallowed and does nothing: a second press inside that moment is the
   * same gesture twice, and passing it to the pill underneath would take back
   * something the reader never asked about. A held key's repeats are ignored
   * for the same reason.
   *
   * Not while the caret is in a typing surface. The window listener runs
   * AFTER the field or ProseMirror has done its own undo, so ⌘Z to fix a typo
   * in the composer would take the letter back AND roll an archive of eleven
   * threads back with it — the pill leaving looking spent, with nothing said.
   */
  useEffect(() => {
    const newest = toasts.findLast((pill) => pill.toast.onAction);
    if (!newest) return;
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "z") {
        return;
      }
      if (isEditableEventTarget(event.target)) return;
      event.preventDefault();
      if (event.repeat || newest.pending) return;
      runToastAction(newest.toast);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toasts, runToastAction]);

  const onSearchHighlightStatus = useCallback(
    (requestId: number, status: SearchHighlightStatus) => {
      if (status === "exact") return;
      const current = searchHighlightRef.current;
      if (
        !current ||
        current.requestId !== requestId ||
        selectedIdRef.current !== current.pageId
      ) {
        return;
      }
      searchHighlightRef.current = null;
      setSearchHighlight(null);
      if (status === "missing" || status === "ambiguous") {
        showToast("That search match changed. Opened the page instead.");
      }
    },
    [showToast],
  );

  const clearPageRefNesting = useCallback((operationId: string) => {
    const operation = pageRefNestingOperationsRef.current.get(operationId);
    pageRefNestingOperationsRef.current.delete(operationId);
    if (operation) {
      setNestingEditor((current) =>
        current?.pageId === operation.pageId ? null : current,
      );
    }
  }, []);

  const markLocalRecoveryUnavailable = useCallback((id: string) => {
    if (localRecoveryUnavailableRef.current.has(id)) return;
    localRecoveryUnavailableRef.current.add(id);
    setLocalRecoveryUnavailableIds(
      new Set(localRecoveryUnavailableRef.current),
    );
  }, []);

  const clearLocalRecoveryUnavailable = useCallback((id: string) => {
    if (!localRecoveryUnavailableRef.current.delete(id)) return;
    setLocalRecoveryUnavailableIds(
      new Set(localRecoveryUnavailableRef.current),
    );
  }, []);

  const localRecoveryUnavailable =
    !!selectedId && localRecoveryUnavailableIds.has(selectedId);

  const blockConflictMutation = useCallback(
    (
      context: string | null | readonly (string | null)[],
      text = "Save a copy before changing page structure.",
    ) => {
      const ids =
        typeof context === "string" || context === null ? [context] : context;
      const conflictId = ids.find(
        (id): id is string => !!id && conflictedPagesRef.current.has(id),
      );
      if (!conflictId) return false;
      setRecoveryMessage({ id: conflictId, text });
      if (selectedIdRef.current !== conflictId) showToast("Save a copy first.");
      return true;
    },
    [showToast],
  );

  useEffect(() => {
    const onNestedTableBlocked = () => {
      showToast("Tables can't be nested");
    };
    window.addEventListener(NESTED_TABLE_BLOCKED_EVENT, onNestedTableBlocked);
    return () =>
      window.removeEventListener(
        NESTED_TABLE_BLOCKED_EVENT,
        onNestedTableBlocked,
      );
  }, [showToast]);

  // `<client>:<seq>.<random>`: the sequence orders this tab's edits against
  // its closing-tab saves (`saveOperationSeq`), the random part keeps the id
  // unique across reloads of the same draft.
  const nextSaveOperation = useCallback(() => {
    saveSeqRef.current += 1;
    return `${CLIENT_ID}:${saveSeqRef.current}.${
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`
    }`;
  }, []);

  const clearDraftOperation = useCallback(
    (id: string, operationId: string) => {
      try {
        const ownKey = draftStorageKey(id);
        const own = localStorage.getItem(ownKey);
        if (own !== null && isDraftOperation(own, operationId)) {
          const sources = decodeDraft(own).sources;
          localStorage.removeItem(ownKey);
          for (const source of sources) {
            if (!isDraftStorageKeyForPage(id, source.key)) continue;
            const sourceRaw = localStorage.getItem(source.key);
            if (
              sourceRaw !== null &&
              isDraftOperation(sourceRaw, source.operationId)
            ) {
              localStorage.removeItem(source.key);
            }
          }
        }
      } catch {}
    },
    [],
  );

  const registerEditorFlush = useCallback((flush: () => void) => {
    editorFlushRef.current = flush;
    return () => {
      if (editorFlushRef.current === flush) editorFlushRef.current = () => {};
    };
  }, []);

  const registerEditorExternalWrite = useCallback(
    (pageId: string, apply: (markdown: string) => ExternalWriteResult) => {
      const entry = { pageId, apply };
      editorExternalWriteRef.current = entry;
      return () => {
        if (editorExternalWriteRef.current === entry) {
          editorExternalWriteRef.current = null;
        }
      };
    },
    [],
  );

  /** Put a body written elsewhere into the open editor in place: the caret,
   *  the scroll and the undo history stay (C9). "refused" when the editor
   *  could not take it (not mounted yet, opened read-only, a parse that would
   *  drop content), and the caller remounts the editor on the body instead.
   *  "dirty" when the editor held a keystroke the shell had not been handed:
   *  it has been handed over now (`onChange` ran), nothing was applied, and
   *  the caller must leave the page's base alone so that edit's save meets
   *  the other version as a conflict. */
  const applyToLiveEditor = useCallback(
    (id: string, markdown: string): ExternalWriteResult => {
      const live = editorExternalWriteRef.current;
      if (!live || live.pageId !== id) return "refused";
      return live.apply(markdown);
    },
    [],
  );

  // ── page cache (instant re-navigation + hover prefetch) ──────
  const pageCache = useRef<Map<string, LoadedPage>>(
    new Map(seededPage ? [[seededPage.id, seededPage]] : []),
  );
  // In-flight hover prefetches. The load effect adopts one for the same id
  // instead of re-fetching, so hover → click costs a single GET.
  const prefetchInflight = useRef<Map<string, Promise<LoadedPage | null>>>(
    new Map(),
  );
  // Id whose load-effect GET is in flight. The first SSE "ready" reconcile
  // skips `reloadCurrent` for it — the load already returns the latest body.
  const pageLoadInflightRef = useRef<string | null>(null);
  const cachePut = useCallback((p: LoadedPage) => {
    const m = pageCache.current;
    m.delete(p.id); // re-insert to move to MRU end
    m.set(p.id, p);
    if (m.size > PAGE_CACHE_CAP) {
      const evictedId = m.keys().next().value as string;
      m.delete(evictedId);
      // Baseline bodies follow the same cap. Preserve an active page until its
      // pending/queued write finishes even if aggressive prefetch evicts it.
      if (
        evictedId !== selectedIdRef.current &&
        pendingRef.current?.id !== evictedId &&
        !saveQueueRef.current.has(evictedId)
      ) {
        revisionsRef.current.delete(evictedId);
        baseMarkdownRef.current.delete(evictedId);
      }
    }
  }, []);
  const prefetchPage = useCallback(
    (id: string) => {
      // The open page is already being loaded or revalidated by the load
      // effect — a hover-intent timer that fires after the click must not
      // issue a second GET for it.
      if (
        id === selectedIdRef.current ||
        pageCache.current.has(id) ||
        prefetchInflight.current.has(id)
      )
        return;
      const request = apiFetch(`/api/page/${id}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((p): LoadedPage | null => {
          if (!p) return null;
          const loaded = loadedPageFromResponse(id, p);
          cachePut(loaded);
          return loaded;
        })
        .catch(() => null)
        .finally(() => prefetchInflight.current.delete(id));
      prefetchInflight.current.set(id, request);
    },
    [cachePut],
  );

  // value #3 — a save failure must never be silent. The save-dot lives in the
  // sidebar, which is hidden in focus mode; a toast is fixed-position and shows
  // regardless, so an error is always visible where you're writing.
  useEffect(() => {
    if (save !== "error" || localRecoveryUnavailable) return;
    const frame = requestAnimationFrame(() => {
      showToast("Couldn't save. Your draft is safe.");
    });
    return () => cancelAnimationFrame(frame);
  }, [localRecoveryUnavailable, save, showToast]);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      try {
        setFocusMode(localStorage.getItem(FOCUS_STORAGE_KEY) === "true");
      } catch {}
      setFocusModeLoaded(true);
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    if (!focusModeLoaded) return;
    try {
      localStorage.setItem(FOCUS_STORAGE_KEY, String(focusMode));
    } catch {}
  }, [focusMode, focusModeLoaded]);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      try {
        const raw = localStorage.getItem(RECENT_STORAGE_KEY);
        if (!raw) return;
        const parsed: unknown = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          setRecentIds(
            parsed
              .filter((id): id is string => typeof id === "string")
              .slice(0, RECENT_LIMIT),
          );
        }
      } catch {}
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  const rememberRecent = useCallback((id: string) => {
    setRecentIds((ids) => {
      const next = [id, ...ids.filter((recentId) => recentId !== id)].slice(0, RECENT_LIMIT);
      try {
        localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  }, []);

  const refreshTree = useCallback(async () => {
    const r = await apiFetch("/api/tree");
    if (!r.ok) throw new Error(`Tree request returned ${r.status}`);
    const { tree: nextTree } = (await r.json()) as { tree: TreeNode[] };
    const activeId = selectedIdRef.current;
    if (activeId) {
      const current = findPath(treeRef.current, activeId).at(-1);
      const incoming = findPath(nextTree, activeId).at(-1);
      const currentUsesEditor =
        current?.view !== "board" && !current?.collection;
      const incomingUsesEditor =
        incoming?.view !== "board" && !incoming?.collection;
      if (currentUsesEditor && !incomingUsesEditor) {
        // A tree refresh can conditionally replace the editor with a board or
        // imported collection, including after an external MCP change. Flush
        // at the exact boundary so the final transaction cannot disappear on
        // unmount.
        editorFlushRef.current();
        flushPendingRef.current();
      }
    }
    treeRef.current = nextTree;
    setTree(nextTree);
    return nextTree;
  }, []);

  // reload the open page from disk if it changed externally (MCP / another tab).
  // A rev match means it was our own write — skip it (no self-reload flicker).
  const reloadCurrent = useCallback(
    async function reload(id: string, retries = 2): Promise<void> {
      const revisionAtRequest = revisionsRef.current.get(id);
      const r = await apiFetch(`/api/page/${id}`);
      if (!r.ok) return;
      const p = await r.json();
      // A PUT or a newer GET may finish while this response is in flight. The
      // old body must not replace either the cache or the live editor after its
      // request baseline has advanced. That baseline may have moved to a body
      // older than this answer (two writes back to back, their reads
      // overlapping), so a read that still differs is asked again rather
      // than dropped, a bounded number of times.
      if (revisionsRef.current.get(id) !== revisionAtRequest) {
        if (p.rev !== revisionsRef.current.get(id) && retries > 0) {
          await reload(id, retries - 1);
        }
        return;
      }
      if (p.rev === revisionsRef.current.get(id)) return;
      const loaded: LoadedPage = {
        id,
        title: p.meta.title,
        icon: p.meta.icon,
        cover: p.meta.cover,
        stickers: p.meta.stickers ?? [],
        markdown: p.markdown,
        rev: p.rev,
      };
      coverConfirmedRef.current.set(id, loaded.cover);
      cachePut(loaded);
      // An async SSE read may finish after navigation or after local typing
      // began. It may refresh the server cache, never the wrong active editor
      // or the base revision of an unsaved draft.
      if (
        cursorPageCreationRef.current === id ||
        pendingRef.current?.id === id ||
        editorDirtyRef.current === id ||
        coverQueueRef.current.has(id)
      )
        return;
      if (selectedIdRef.current !== id) {
        revisionsRef.current.set(id, p.rev);
        baseMarkdownRef.current.set(id, p.markdown);
        return;
      }
      // Silent: an external change just refreshes the page, no toast. It
      // lands in the live editor where it differs, and a new editor is
      // built only when that one cannot take it. The editor answers first,
      // before the base moves: a keystroke it had not handed over yet keeps
      // the old base, and its save becomes a conflict instead of vanishing
      // under the other version.
      const applied = applyToLiveEditor(id, loaded.markdown);
      if (applied === "dirty") return;
      revisionsRef.current.set(id, p.rev);
      baseMarkdownRef.current.set(id, p.markdown);
      setPage(loaded);
      if (applied === "refused") setEditorEpoch((e) => e + 1);
    },
    [applyToLiveEditor, cachePut],
  );

  const mutate = useCallback(
    async (input: RequestInfo, init?: RequestInit) => {
      try {
        const res = await apiFetch(input, init);
        if (!res.ok) throw new Error(String(res.status));
        return true;
      } catch {
        showToast("Couldn't save. Brain refreshed the latest version.");
        void refreshTree().catch(() => {});
        return false;
      }
    },
    [showToast, refreshTree],
  );

  // live-sync: subscribe to store mutations. Structural changes refresh the
  // tree; a change to the OPEN page reloads it — unless you're mid-edit
  // (pending unsaved body), where a reload would clobber your typing.
  const startDialogFocus = useCallback((invoker: HTMLElement | null) => {
    const owner = ++dialogFocusOwnerRef.current;
    claimDialogFocus(
      dialogReturnFocusRef,
      owner,
      invoker,
      dialogFocusFallback,
    );
    return owner;
  }, []);
  const invalidateHistoryOpenRequests = useCallback(() => {
    historyOpenRequestRef.current += 1;
  }, []);
  const openRenameDialog = useCallback(
    (id: string, title: string, invoker: HTMLElement | null) => {
      invalidateHistoryOpenRequests();
      const owner = startDialogFocus(invoker);
      setRenameTarget({ id, title, open: true, owner });
    },
    [invalidateHistoryOpenRequests, startDialogFocus],
  );
  const openMoveDialog = useCallback(
    (id: string, title: string, invoker: HTMLElement | null) => {
      invalidateHistoryOpenRequests();
      const owner = startDialogFocus(invoker);
      setMoveTarget({ id, title, open: true, owner });
    },
    [invalidateHistoryOpenRequests, startDialogFocus],
  );
  const openHistory = useCallback(async (invoker: HTMLElement | null) => {
    const request = ++historyOpenRequestRef.current;
    const id = selectedIdRef.current;
    if (!id) return;
    editorFlushRef.current();
    const firstSaved = await flushPendingRef.current();
    // A newer History request, another page dialog, or any navigation cancels
    // this delayed continuation. The id check alone cannot catch A -> B -> A.
    if (
      historyOpenRequestRef.current !== request ||
      selectedIdRef.current !== id
    )
      return;
    // Milkdown marks the editor dirty synchronously, but its normal markdown
    // emission is delayed. Materialize the live document again after the PUT so
    // an edit made while that request was in flight cannot be mistaken for the
    // just-confirmed operation. Do this even when the PUT failed so the latest
    // live document reaches the recovery draft before History aborts.
    editorFlushRef.current();
    if (!firstSaved) return;
    // The editor stays usable while the first PUT is in flight. Flush once
    // more at this decision point so text typed during that request is also
    // confirmed. If yet another edit arrives during this bounded second pass,
    // abort instead of opening stale History or waiting forever.
    if (pendingRef.current?.id === id) {
      const secondSaved = await flushPendingRef.current();
      if (
        historyOpenRequestRef.current !== request ||
        selectedIdRef.current !== id
      )
        return;
      // Keep the wait bounded at two saves. A third edit is materialized for
      // crash recovery and normal autosave, then the final dirty check below
      // aborts this History opening instead of waiting indefinitely.
      editorFlushRef.current();
      if (!secondSaved) return;
    }
    if (
      pendingRef.current?.id === id ||
      editorDirtyRef.current === id
    )
      return;
    const owner = startDialogFocus(invoker);
    setHistoryBaseRevision(revisionsRef.current.get(id) ?? "");
    setHistoryDialog({ open: true, owner });
  }, [startDialogFocus]);

  // A page the editor could not load whole opens read-only. The toast says
  // so and offers the one way the owner can see the file as it is on disk:
  // its History, which reads the stored revisions rather than the editor.
  useEffect(() => {
    const onLossyLoad = () => {
      showToast("Opened read-only", {
        subtitle: "Part of this page can't be shown, and an edit would lose it.",
        actionLabel: "Open history",
        onAction: () => {
          void openHistory(null);
        },
        id: "editor-lossy-load",
      });
    };
    window.addEventListener(LOSSY_LOAD_EVENT, onLossyLoad);
    return () => window.removeEventListener(LOSSY_LOAD_EVENT, onLossyLoad);
  }, [openHistory, showToast]);
  useEffect(() => {
    let es: EventSource | null = null;
    let t: ReturnType<typeof setTimeout>;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
    // The browser only auto-retries a dropped connection. An HTTP error or a
    // non-stream response — nginx answering 502 while a deploy restarts the
    // server — moves the EventSource to CLOSED permanently, which used to
    // kill live-sync for the rest of the tab's life. Recreate it ourselves
    // with backoff; `hasOpened` survives recreation, so the first successful
    // reopen still runs the reconcile pass.
    let reconnectDelay = 1_000;
    let disposed = false;
    let hasOpened = false;
    let reconciling = false;
    let reconcileAgain = false;

    const reconcile = async (options?: { skipInflightLoad?: boolean }) => {
      if (reconciling) {
        reconcileAgain = true;
        return;
      }
      reconciling = true;
      try {
        await refreshTree();
        const cur = selectedIdRef.current;
        if (
          cur &&
          pendingRef.current?.id !== cur &&
          editorDirtyRef.current !== cur &&
          !coverQueueRef.current.has(cur) &&
          !(options?.skipInflightLoad && pageLoadInflightRef.current === cur)
        )
          await reloadCurrent(cur);
      } catch {
        // EventSource keeps reconnecting. The next successful open retries this.
      } finally {
        reconciling = false;
        if (reconcileAgain) {
          reconcileAgain = false;
          void reconcile();
        }
      }
    };

    // A reopen after the server restarted is the moment to ask which build it
    // runs now. Once per effect lifetime, and the once is reserved BEFORE the
    // awaits: a restart drops the stream more than once, so two reopens land
    // close together and both would otherwise reach showToast. A "no", or an
    // ask that fails (offline, nginx still answering 502), hands the
    // reservation back so the next reopen asks again.
    let redeployNoticed = false;
    const noticeRedeploy = async () => {
      if (redeployNoticed) return;
      redeployNoticed = true;
      let differs = false;
      try {
        const response = await fetch("/api/health", { cache: "no-store" });
        if (response.ok) differs = serverBuildDiffers(await response.json());
      } catch {
        // offline: the stale-chunk recovery handles the next navigation
      }
      if (!differs) {
        redeployNoticed = false;
        return;
      }
      if (disposed) return;
      showToast("Brain was updated", {
        actionLabel: "Reload",
        onAction: () => window.location.reload(),
        durationMs: REDEPLOY_TOAST_MS,
      });
    };

    const connect = () => {
      if (disposed) return;
      const source = new EventSource("/api/events");
      es = source;
      source.onopen = () => {
        reconnectDelay = 1_000;
        if (hasOpened) {
          void reconcile();
          void noticeRedeploy();
          // Mail events are not in the replay journal, so whatever the gap
          // held is gone: Mail reads what it shows again, once.
          dispatchMailChange({ kind: "mail", changeKind: "reset" });
        }
        hasOpened = true;
      };
      // Listener registration happens after the initial RSC/page read. A first
      // reconcile closes the gap where a mutation could otherwise be missed.
      // The open page is exempt while its own load is still in flight — that
      // GET already returns the current body, a second one would be a double.
      source.addEventListener(
        "ready",
        () => void reconcile({ skipInflightLoad: true }),
      );
      source.addEventListener("reconcile", () => void reconcile());
      // The mail service's changes, through Brain's change-feed loop. The
      // shell only passes them on: the Mail surface and the reader decide
      // what each one means for what they show, and nothing here touches the
      // page tree.
      source.addEventListener("mail", (event) => {
        let change: BrainMailEvent | null = null;
        try {
          change = parseBrainMailEvent(JSON.parse((event as MessageEvent<string>).data));
        } catch {
          return;
        }
        if (change !== null) dispatchMailChange(change);
      });
      source.onerror = () => {
        // CONNECTING means the browser is already retrying on its own.
        if (disposed || source.readyState !== EventSource.CLOSED) return;
        source.close();
        if (es === source) es = null;
        reconnectTimer = setTimeout(connect, reconnectDelay);
        reconnectDelay = Math.min(reconnectDelay * 2, 30_000);
      };
      source.onmessage = (e) => {
      let ev: {
        type: string;
        id: string;
        rev?: string;
        src?: string;
        modules?: ModuleSwitches;
      };
      try {
        ev = JSON.parse(e.data);
      } catch {
        return;
      }
      // our own write echoed back — this tab already holds that state
      if (ev.src === CLIENT_ID) return;
      // A switch flipped in Settings, in this tab or another. It carries the
      // pair, so nothing is fetched, and it changes no page in the tree, so
      // this returns before the tree refresh below. The guard above lets it
      // by because the route emits it without a `src`: the tab that flipped
      // the switch has to re-render too, and re-setting the value it already
      // holds costs one render.
      if (ev.type === "modules") {
        if (ev.modules) setModules(ev.modules);
        return;
      }
      // A task write touches no page in the tree, so refreshing the tree here
      // would refetch the whole thing on every tick. The tasks surface takes
      // it instead.
      if (ev.type === "task") {
        setTaskSurfaceRevision((revision) => revision + 1);
        // The open note's editor keeps its own copy of this page's records and
        // is not React, so it cannot subscribe to the line above. Without this
        // a line whose task was completed, deleted or detached somewhere else
        // keeps its word until the editor remounts. One window event, whose
        // name both sides take from `lib/editor-events.ts`: the editor is
        // dynamically imported to keep Milkdown out of this bundle, so the two
        // cannot import each other and the seam is a module with no runtime.
        // This tab's own writes never reach here (the `src` check above), so a
        // promotion made in the editor does not bounce back at it.
        window.dispatchEvent(new CustomEvent(TASKS_CHANGED_EVENT));
        return;
      }
      // A widget, the headline or a pin: Home's own files, and no page.
      if (ev.type === "home") {
        setHomeRevision((revision) => revision + 1);
        return;
      }
      // A notification changes nothing in the page tree either. The bell and
      // Home's first row subscribe to the same module, so one revision bump
      // moves both, and without this early return every reminder that fired
      // would refetch the whole tree.
      if (ev.type === "notification") {
        setNotificationRevision((revision) => revision + 1);
        return;
      }
      clearTimeout(t);
      t = setTimeout(() => void refreshTree().catch(() => {}), 500);
      const cur = selectedIdRef.current;
      if (
        cur !== ev.id ||
        cursorPageCreationRef.current === cur ||
        pendingRef.current?.id === cur ||
        editorDirtyRef.current === cur ||
        coverQueueRef.current.has(cur)
      )
        return;
      // the event carries the resulting rev — skip the GET when we have it
      if (ev.rev && ev.rev === revisionsRef.current.get(cur)) return;
      void reloadCurrent(cur).catch(() => {});
      };
    };
    connect();
    return () => {
      disposed = true;
      clearTimeout(t);
      clearTimeout(reconnectTimer);
      es?.close();
    };
  }, [refreshTree, reloadCurrent, showToast]);

  /** A navigation entry, or the layer's own entry rewritten as the
   *  destination when one is on the stack. Leaving Search or Pages for a page
   *  must not leave a closed sheet behind for Back to land on. */
  const pushNavigationEntry = useCallback((url: string) => {
    if (currentOverlayEntry()) {
      overlayNavigationRef.current = false;
      window.history.replaceState({}, "", url);
      return;
    }
    window.history.pushState({}, "", url);
  }, []);

  const runOverlayNavigation = useCallback(async (run: () => unknown) => {
    overlayNavigationRef.current = true;
    try {
      await run();
    } finally {
      if (overlayNavigationRef.current) {
        overlayNavigationRef.current = false;
        if (currentOverlayEntry()) window.history.back();
      }
    }
  }, []);

  const select = useCallback((id: string, target?: SearchTextTarget) => {
    const requestId = ++searchHighlightRequestRef.current;
    const nextSearchHighlight = target
      ? { requestId, pageId: id, target }
      : null;
    searchHighlightRef.current = nextSearchHighlight;
    setSearchHighlight(nextSearchHighlight);
    historyOpenRequestRef.current += 1;
    editorFlushRef.current();
    flushPendingRef.current();
    setSelectedId(id);
    setSurface("notes");
    discardSmartSort();
    editorContextTargetRef.current = null;
    setEditorContextTargetId(null);
    editorContextPageRefRef.current = null;
    setEditorContextPageRef(null);
    setMobilePagesOpen(false);
    rememberRecent(id);
    pushNavigationEntry(`/p/${id}`);
  }, [
    discardSmartSort,
    pushNavigationEntry,
    rememberRecent,
    setSelectedId,
    setSurface,
  ]);

  // The page the reader had open last, written wherever it changes rather
  // than only where `select` runs — a deep link and a reload set it too, and
  // the phone's Home tab reads it to return to the page it owns.
  useEffect(() => {
    if (!selectedId) return;
    try {
      localStorage.setItem("brain-last-opened", selectedId);
    } catch {}
  }, [selectedId]);

  /** The page Home returns to. Home owns the whole notes surface, so a tap
   *  from Mail or Settings goes back to the page that was open there instead
   *  of to the hub. An id that has left the tree falls through to the hub. */
  const lastOpenedPageId = useCallback(() => {
    let id: string | null = null;
    try {
      id = localStorage.getItem("brain-last-opened");
    } catch {}
    if (!id || findPath(treeRef.current, id).length === 0) return null;
    return id;
  }, []);

  const goHome = useCallback(() => {
    clearSearchHighlightIntent();
    historyOpenRequestRef.current += 1;
    editorFlushRef.current();
    flushPendingRef.current();
    setSelectedId(null);
    setSurface("notes");
    discardSmartSort();
    editorContextTargetRef.current = null;
    setEditorContextTargetId(null);
    editorContextPageRefRef.current = null;
    setEditorContextPageRef(null);
    setMobilePagesOpen(false);
    pushNavigationEntry("/");
  }, [
    clearSearchHighlightIntent,
    discardSmartSort,
    pushNavigationEntry,
    setSelectedId,
    setSurface,
  ]);

  const openMail = useCallback(() => {
    clearSearchHighlightIntent();
    historyOpenRequestRef.current += 1;
    editorFlushRef.current();
    flushPendingRef.current();
    setSelectedId(null);
    setSurface("mail");
    discardSmartSort();
    editorContextTargetRef.current = null;
    setEditorContextTargetId(null);
    editorContextPageRefRef.current = null;
    setEditorContextPageRef(null);
    setMobilePagesOpen(false);
    if (currentOverlayEntry() || window.location.pathname !== "/mail") {
      pushNavigationEntry("/mail");
    }
  }, [
    clearSearchHighlightIntent,
    discardSmartSort,
    pushNavigationEntry,
    setSelectedId,
    setSurface,
  ]);

  const openTasks = useCallback(() => {
    clearSearchHighlightIntent();
    historyOpenRequestRef.current += 1;
    editorFlushRef.current();
    flushPendingRef.current();
    setSelectedId(null);
    setSurface("tasks");
    discardSmartSort();
    editorContextTargetRef.current = null;
    setEditorContextTargetId(null);
    editorContextPageRefRef.current = null;
    setEditorContextPageRef(null);
    setMobilePagesOpen(false);
    if (
      currentOverlayEntry() ||
      !window.location.pathname.startsWith("/tasks")
    ) {
      pushNavigationEntry("/tasks");
    }
  }, [
    clearSearchHighlightIntent,
    discardSmartSort,
    pushNavigationEntry,
    setSelectedId,
    setSurface,
  ]);

  /** A notification's href is a path on this origin (the schema enforces it),
   *  and the shell already knows how to reach each of them. Routing on the
   *  path rather than on the kind keeps the centre generic: a kind added later
   *  needs no branch here. */
  const openNotification = useCallback(
    (href: string) => {
      if (href.startsWith("/mail")) {
        openMail();
        return;
      }
      if (href.startsWith("/tasks")) {
        // A task row names one record (`/tasks?task=<id>`) and the surface
        // reads that query. `openTasks` writes the bare path, and writes
        // nothing at all when Tasks already holds the screen, so the entry is
        // written here first and openTasks then finds the path it wanted.
        if (href !== "/tasks") {
          pushNavigationEntry(href);
          // A pushed entry fires no popstate and Tasks, already on screen,
          // commits no state this press touches, so useNamedTask would not
          // run again until the next task event, Back/Forward or reload.
          // Bumping the token useTasks keys its load on forces that commit.
          setTaskSurfaceRevision((revision) => revision + 1);
        }
        openTasks();
        return;
      }
      goHome();
    },
    [goHome, openMail, openTasks, pushNavigationEntry, setTaskSurfaceRevision],
  );

  /** THE SIDEBAR'S TASKS COUNT COMES OFF THE SURFACE'S OWN FETCH.
   *
   *  `components/tasks-client` holds one set of records keyed by the reader's
   *  day and this token, so the shell subscribing here and the surface
   *  subscribing there are one request, not two, and a completion's
   *  optimistic write decrements the number and moves the row in the same
   *  commit. The badge is on screen while Mail or a note is, which is the
   *  whole reason it exists, so the subscription is the shell's and not the
   *  surface's.
   */
  // A shell with Tasks off asks for no records at all.
  const taskRecords = useTasks(taskSurfaceRevision, modules.tasks);
  const tasksOpenToday =
    modules.tasks && taskRecords.day
      ? openTodayCount(taskRecords.tasks, taskRecords.day.today)
      : undefined;

  /** A linked task names the note it came from, and the chip in an expanded
   *  row opens it. The tree is the shell's, so the lookup is too. */
  const pageTitleOf = useCallback(
    (pageId: string): string | undefined => {
      const walk = (nodes: TreeNode[]): string | undefined => {
        for (const node of nodes) {
          if (node.id === pageId) return node.title;
          const found = walk(node.children);
          if (found !== undefined) return found;
        }
        return undefined;
      };
      return walk(treeRef.current);
    },
    [],
  );

  /** The open list, kept in navigation state beside the settings section.
   *  Changing it does not re-key the canvas, so the rows move between the
   *  lists instead of the canvas cross-fading. */
  const selectTasksList = useCallback(
    (list: TasksListState | null) =>
      dispatchNavigationPresence({
        type: "surface",
        surface: "tasks",
        tasksList: list,
      }),
    [],
  );

  /** "New task" from the palette and from the head's plus: the surface is
   *  where a task is written, so open it and ask it for the caret. The list
   *  is whatever was last open there (Today until somebody picks another), so
   *  the row lands where the reader was looking rather than in a list they
   *  have to go and find. */
  const newTask = useCallback(() => {
    openTasks();
    setTaskCaptureRequest(++taskCaptureSerial.current);
  }, [openTasks]);

  /** "New message", the same way: the composer belongs to Mail's own column,
   *  so open Mail and leave the ask standing. The surface takes it when it has
   *  an account to send from, through the same gates the palette's Compose
   *  goes through (`components/mail-commands.ts`). */
  const newMessage = useCallback(() => {
    openMail();
    requestCompose();
  }, [openMail]);

  // browser back/forward moves between pages, mail, tasks, and settings
  useEffect(() => {
    const onPop = () => {
      clearSearchHighlightIntent();
      historyOpenRequestRef.current += 1;
      editorFlushRef.current();
      flushPendingRef.current();
      discardSmartSort();
      const overlay = currentOverlayEntry();
      overlayNavigationRef.current = false;
      const wasSettings = surfaceRef.current === "settings";
      const settingsTarget = parseSettingsPath(location.pathname);
      if (settingsTarget !== undefined) {
        // /settings or /settings/<section>. Desktop has no root list — a
        // popstate landing on the bare /settings normalises to appearance.
        let nextSection = settingsTarget;
        if (
          nextSection === null &&
          !window.matchMedia("(max-width: 767px)").matches
        ) {
          nextSection = "appearance";
          window.history.replaceState({}, "", settingsPath(nextSection));
        }
        // a forward-revisit re-enters over an in-app entry, so Back keeps
        // working as "leave settings"
        settingsEnteredInAppRef.current = true;
        setMailSettingsAccountId(
          nextSection === "mail"
            ? new URLSearchParams(location.search).get("account")
            : null,
        );
        dispatchNavigationPresence({
          type: "surface",
          surface: "settings",
          settingsSection: nextSection,
        });
        setSelectedId(null);
        setMobilePagesOpen(false);
        return;
      }
      // startsWith, not ===: a category view is /tasks with the list in
      // navigation state, and a deep link later is /tasks/<list>
      // A module that is off is not a destination, whichever way the reader
      // arrived: a back button onto /tasks lands on Home, the same place the
      // server component sends a fresh load.
      const nextTasksOpen =
        modules.tasks && location.pathname.startsWith("/tasks");
      const nextMailOpen = modules.mail && location.pathname === "/mail";
      const m = location.pathname.match(/^\/p\/([\w-]+)/);
      const nextSelectedId = !nextMailOpen && !nextTasksOpen && m ? m[1] : null;
      setSelectedId(nextSelectedId);
      setSurface(nextTasksOpen ? "tasks" : nextMailOpen ? "mail" : "notes");
      // The entry we landed on says whether a layer belongs on this screen,
      // so Back leaves Search and Pages and Forward brings them back.
      setMobilePagesOpen(overlay === "pages");
      if (overlay === "search") {
        setPaletteOpen(true);
      } else if (window.matchMedia("(max-width: 767px)").matches) {
        paletteReturnFocusRef.current = null;
        setPaletteOpen(false);
      }
      if (wasSettings) {
        settingsDrilledFromRootRef.current = false;
        if (overlay === "pages") {
          // Settings was opened out of the Pages sheet and stacked on top of
          // the sheet's own entry. Landing back on it restores the sheet, and
          // the gear that opened Settings owns focus again.
          window.requestAnimationFrame(() => {
            window.requestAnimationFrame(() => {
              const gear = Array.from(
                document.querySelectorAll<HTMLButtonElement>(
                  '[data-settings-trigger="mobile-pages"]',
                ),
              ).find(isVisibleFocusTarget);
              if (gear) gear.focus({ preventScroll: true });
            });
          });
          return;
        }
        // leaving settings returns focus the way the dialog did: the
        // Settings row, else the Pages tab — retried over a few frames while
        // that chrome slides back in — else the main region
        let attemptsLeft = 24;
        const focusReturnTarget = () => {
          const target = Array.from(
            document.querySelectorAll<HTMLButtonElement>(
              '[data-settings-trigger="desktop"], [data-mobile-tab="pages"]',
            ),
          ).find(isVisibleFocusTarget);
          if (target) {
            target.focus({ preventScroll: true });
            return;
          }
          attemptsLeft -= 1;
          if (attemptsLeft > 0) {
            window.requestAnimationFrame(focusReturnTarget);
            return;
          }
          if (isVisibleFocusTarget(mainRef.current)) {
            mainRef.current.focus({ preventScroll: true });
          }
        };
        window.requestAnimationFrame(focusReturnTarget);
        return;
      }
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [clearSearchHighlightIntent, discardSmartSort, modules, setSelectedId, setSurface]);

  const toggleExpand = useCallback((id: string) => {
    setExpanded((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }, []);

  // ── load selected page ──────────────────────────────
  useEffect(() => {
    let live = true;
    // Aborts the in-flight GET when the effect re-runs or unmounts. The
    // `live` guard in the catch keeps a cleanup abort silent — only the
    // 12s timeout below may surface the retry Empty state.
    const loadAbort = new AbortController();
    const frame = requestAnimationFrame(() => {
      if (!selectedId) {
        pageLoadInflightRef.current = null;
        setPage(null);
        return;
      }
      setSave("idle");
      let storedDraft: StoredDraft | null = null;
      let storedDraftSource: string | null = null;
      let storedDraftSourceRaw: string | null = null;
      const storedStickerDraft = loadStickerDraft(localStorage, selectedId);
      try {
        const ownKey = draftStorageKey(selectedId);
        const own = localStorage.getItem(ownKey);
        if (own !== null) {
          storedDraft = decodeDraft(own);
          storedDraftSource = ownKey;
          storedDraftSourceRaw = own;
        } else {
          const legacyKey = legacyDraftStorageKey(selectedId);
          const legacy = localStorage.getItem(legacyKey);
          if (legacy !== null) {
            storedDraft = decodeDraft(legacy);
            storedDraftSource = legacyKey;
            storedDraftSourceRaw = legacy;
          } else {
            // A closed/crashed tab leaves its tab-scoped localStorage draft. Do
            // not discard it: recover the newest candidate into this tab while
            // leaving every other operation intact until a server confirmation.
            const candidates: Array<{
              key: string;
              raw: string;
              draft: StoredDraft;
            }> = [];
            const prefix = draftStoragePrefix(selectedId);
            for (let i = 0; i < localStorage.length; i += 1) {
              const key = localStorage.key(i);
              if (!key?.startsWith(prefix)) continue;
              const raw = localStorage.getItem(key);
              if (raw !== null) {
                candidates.push({ key, raw, draft: decodeDraft(raw) });
              }
            }
            candidates.sort(
              (a, b) => (b.draft.updatedAt ?? 0) - (a.draft.updatedAt ?? 0),
            );
            if (candidates[0]) {
              storedDraft = candidates[0].draft;
              storedDraftSource = candidates[0].key;
              storedDraftSourceRaw = candidates[0].raw;
            }
          }
        }
      } catch {}
      if (storedDraft) {
      const operationId = storedDraft.operationId ?? nextSaveOperation();
      pendingRef.current = { id: selectedId, md: storedDraft.markdown, operationId };
      if (storedDraft.conflicted) {
        conflictedPagesRef.current.add(selectedId);
        setSave("conflict");
      }
      // A legacy draft has no trustworthy base revision. Empty rev forces a
      // safe 409 instead of allowing it to overwrite newer server content.
      revisionsRef.current.set(selectedId, storedDraft.revision ?? "");
      if (storedDraft.baseMarkdown !== null) {
        baseMarkdownRef.current.set(selectedId, storedDraft.baseMarkdown);
      } else {
        baseMarkdownRef.current.delete(selectedId);
      }
      const ownKey = draftStorageKey(selectedId);
      const sources =
        storedDraftSource !== null &&
        storedDraftSource !== ownKey &&
        storedDraft.operationId !== null
          ? mergeDraftSources(storedDraft.sources, {
              key: storedDraftSource,
              operationId: storedDraft.operationId,
            })
          : storedDraft.sources;
      const persisted = persistDraft(
        localStorage,
        ownKey,
        storedDraft.markdown,
        storedDraft.revision ?? "",
        operationId,
        storedDraft.updatedAt ?? Date.now(),
        storedDraft.baseMarkdown,
        storedDraft.conflicted,
        sources,
      );
      if (persisted) clearLocalRecoveryUnavailable(selectedId);
      else markLocalRecoveryUnavailable(selectedId);
      if (
        persisted &&
        storedDraft.operationId === null &&
        storedDraftSource !== null &&
        storedDraftSource !== ownKey &&
        storedDraftSourceRaw !== null
      ) {
        try {
          if (localStorage.getItem(storedDraftSource) === storedDraftSourceRaw) {
            localStorage.removeItem(storedDraftSource);
          }
        } catch {}
      }
      }
      // instant paint from cache; a cold page shows the skeleton
      const cached = pageCache.current.get(selectedId);
      if (cached) {
      setPage(
        storedDraft || storedStickerDraft
          ? {
              ...cached,
              ...(storedDraft ? { markdown: storedDraft.markdown } : {}),
              ...(storedStickerDraft
                ? { stickers: storedStickerDraft.stickers }
                : {}),
            }
          : cached,
      );
      if (!storedDraft) {
        revisionsRef.current.set(selectedId, cached.rev);
        baseMarkdownRef.current.set(selectedId, cached.markdown);
      }
      } else {
        setPage(null);
      }
      // always revalidate against the server
      const revisionAtRevalidation = revisionsRef.current.get(selectedId);
      const loadSignal = AbortSignal.any([
        loadAbort.signal,
        AbortSignal.timeout(12_000),
      ]);
      const fetchPage = (): Promise<LoadedPage> =>
        apiFetch(`/api/page/${selectedId}`, { signal: loadSignal })
          .then((r) =>
            r.ok
              ? r.json()
              : Promise.reject(
                  Object.assign(new Error(`page load failed: ${r.status}`), {
                    status: r.status,
                  }),
                ),
          )
          .then((p) => loadedPageFromResponse(selectedId, p));
      // A hover prefetch already on the wire is adopted, not duplicated. One
      // that resolved empty (non-OK, network) falls through to a real GET so
      // the error state still carries the status.
      const inflightPrefetch = prefetchInflight.current.get(selectedId);
      pageLoadInflightRef.current = selectedId;
      (inflightPrefetch
        ? adoptPrefetch(inflightPrefetch, loadSignal).then(
            (loaded) => loaded ?? fetchPage(),
          )
        : fetchPage()
      )
      .then((serverLoaded) => {
        if (!live) return;
        if (
          revisionsRef.current.get(selectedId) !== revisionAtRevalidation
        )
          return;
        const visibleLoaded = storedStickerDraft
          ? { ...serverLoaded, stickers: storedStickerDraft.stickers }
          : serverLoaded;
        coverConfirmedRef.current.set(selectedId, serverLoaded.cover);
        // The cache is server-authoritative. Local drafts stay in localStorage
        // and pendingRef until a response confirms that exact body.
        cachePut(serverLoaded);
        // A cached editor is interactive while this revalidation is in flight.
        // Turn the synchronous dirty marker into a real draft before deciding
        // whether a newer server body may replace the live editor.
        if (
          cached &&
          selectedIdRef.current === selectedId &&
          editorDirtyRef.current === selectedId
        ) {
          editorFlushRef.current();
        }
        const pending =
          pendingRef.current?.id === selectedId ? pendingRef.current : null;
        if (pending) {
          // Old drafts did not retain a base body. It is safe to recover one
          // only when their full revision still matches this exact response or
          // when the draft already equals the server body. Any other case stays
          // a real conflict rather than guessing over somebody else's text.
          if (
            !baseMarkdownRef.current.has(selectedId) &&
            (storedDraft?.revision === serverLoaded.rev ||
              (storedDraft !== null &&
                canonicalPageMarkdown(storedDraft.markdown) === serverLoaded.markdown))
          ) {
            baseMarkdownRef.current.set(selectedId, serverLoaded.markdown);
          }
          // Older releases permanently latched a draft after any 409. Recheck
          // that latch on a later clean load: metadata-only changes and an
          // already-committed local body can safely resume normal autosave.
          // A different server body remains a real conflict and is never
          // overwritten automatically.
          if (
            storedDraft?.conflicted === true &&
            conflictedPagesRef.current.has(selectedId) &&
            canResumeConflictedDraft(
              {
                markdown: pending.md,
                baseMarkdown:
                  baseMarkdownRef.current.get(selectedId) ??
                  storedDraft.baseMarkdown,
              },
              serverLoaded.markdown,
            )
          ) {
            conflictedPagesRef.current.delete(selectedId);
            revisionsRef.current.set(selectedId, serverLoaded.rev);
            baseMarkdownRef.current.set(selectedId, serverLoaded.markdown);
            const persisted = persistDraft(
              localStorage,
              draftStorageKey(selectedId),
              pending.md,
              serverLoaded.rev,
              pending.operationId,
              Date.now(),
              serverLoaded.markdown,
              false,
              draftSourcesForOperation(selectedId, pending.operationId),
            );
            if (persisted) clearLocalRecoveryUnavailable(selectedId);
            else markLocalRecoveryUnavailable(selectedId);
            if (selectedIdRef.current === selectedId) setSave("saving");
          }
          if (!cached) {
            setPage({
              ...visibleLoaded,
              markdown: pending.md,
              rev: revisionsRef.current.get(selectedId) ?? "",
            });
          }
          if (!conflictedPagesRef.current.has(selectedId)) {
            showToast("Recovered unsaved draft");
          }
          // Equality with the current server body is not proof that this edit
          // is confirmed: an older cross-tab request may still be in flight
          // (A-B-A). Reserve a real serialized save before cleanup.
          if (!conflictedPagesRef.current.has(selectedId)) {
            queueMicrotask(() => {
              if (
                pendingRef.current?.id === selectedId &&
                pendingRef.current.operationId === pending.operationId
              )
                flushPendingRef.current();
            });
          }
          return;
        }
        // If the editor could not serialize yet, preserving its live document
        // is safer than remounting it. The listener will retry on blur/save.
        if (editorDirtyRef.current === selectedId) return;
        revisionsRef.current.set(selectedId, serverLoaded.rev);
        baseMarkdownRef.current.set(selectedId, serverLoaded.markdown);
        // cached and unchanged → the editor already shows it, skip the remount
        if (
          cached &&
          cached.rev === serverLoaded.rev &&
          cached.markdown === serverLoaded.markdown
        )
          return;
        setPage(visibleLoaded);
        if (cached) setEditorEpoch((e) => e + 1); // content changed under a live key
        })
        .catch((error: unknown) => {
          if (!live || selectedIdRef.current !== selectedId) return;
          // A cached body keeps rendering and the SSE reconcile retries it
          // later. Only a cold page would otherwise sit on the skeleton
          // forever with nothing to click.
          if (cached) return;
          const status = (error as { status?: unknown }).status;
          setPageLoadError({
            id: selectedId,
            status: typeof status === "number" ? status : null,
          });
        })
        .finally(() => {
          // A superseded load (new id, retry) already re-armed the marker.
          if (live) pageLoadInflightRef.current = null;
        });
    });
    return () => {
      live = false;
      loadAbort.abort();
      cancelAnimationFrame(frame);
    };
  }, [
    selectedId,
    // Try again bumps the attempt counter to re-run this load for the same id.
    pageLoadAttempt,
    showToast,
    cachePut,
    clearLocalRecoveryUnavailable,
    markLocalRecoveryUnavailable,
    nextSaveOperation,
  ]);

  // ── autosave ────────────────────────────────────────
  const doSave = useCallback(
    (
      id: string,
      md: string,
      operationId: string,
      prerequisite?: Promise<boolean>,
    ): Promise<boolean> => {
      const operationKey = saveOperationKey(id, operationId);
      const queued = queuedSaveRef.current.get(operationKey);
      if (queued) return queued.promise;

      const promise = saveQueueRef.current.run(id, async () => {
        // A real body conflict is terminal for PUTs to this original page.
        // New edits still replace the local draft and can be recovered as a
        // sibling, but background/queued saves must stay fail-closed.
        if (conflictedPagesRef.current.has(id)) {
          return false;
        }
        // Programmatic rewrites reserve their position immediately after the
        // edit visible when the action was invoked. If that edit fails, the
        // rewrite is skipped; edits typed later are already queued after it.
        if (prerequisite && !(await prerequisite)) return false;
        // A closing-tab save of a later edit, seen to land, already holds
        // newer text than this body.
        const seq = saveOperationSeq(operationId, CLIENT_ID);
        const unloadSaves = unloadSavesRef.current.get(id) ?? [];
        if (unloadSaves.some((sent) => sent.landed && sent.seq > seq)) {
          return false;
        }
        // What the store held for this note before this save, for the task
        // check below. Read here because `saveMarkdown` moves the base
        // markdown on and `cachePut` moves the cache on.
        const markdownBefore =
          pageCache.current.get(id)?.markdown ?? baseMarkdownRef.current.get(id) ?? "";
        try {
          const revision = await saveMarkdown({
            fetcher: apiFetch,
            id,
            markdown: md,
            getRevision: () => revisionsRef.current.get(id) ?? "",
            setRevision: (next) => revisionsRef.current.set(id, next),
            getBaseMarkdown: () => baseMarkdownRef.current.get(id),
            setBaseMarkdown: (next) => baseMarkdownRef.current.set(id, next),
            ownSaves: () =>
              ownSavesAround(unloadSavesRef.current.get(id) ?? [], seq),
          });
          // A closing-tab save this one has now written over, or that left
          // before it, is history: keep only those of later edits.
          const stillNewer = (unloadSavesRef.current.get(id) ?? []).filter(
            (sent) => sent.seq > seq,
          );
          if (stillNewer.length) unloadSavesRef.current.set(id, stillNewer);
          else unloadSavesRef.current.delete(id);
          const retry = saveRetriesRef.current.get(id);
          if (retry?.timer) clearTimeout(retry.timer);
          saveRetriesRef.current.delete(id);
          setPage((current) =>
            current?.id === id ? { ...current, rev: revision } : current,
          );
          const currentPending =
            pendingRef.current?.id === id ? pendingRef.current : null;
          const isCurrentOperation =
            !currentPending || currentPending.operationId === operationId;
          if (selectedIdRef.current === id && isCurrentOperation) setSave("saved");
          // Keep the server-authoritative cache current. The operation identity
          // below, rather than markdown equality, decides draft cleanup.
          // The rev paired with this body is the one `saveMarkdown` kept: after
          // the server merged a tick in, that is the old rev, so a save typed
          // on the cached copy after coming back is merged again too.
          const prev = pageCache.current.get(id);
          if (prev) {
            cachePut({
              ...prev,
              markdown: md,
              rev: revisionsRef.current.get(id) ?? revision,
            });
          }
          // A TICK AND A DELETED LINE ARE TASK WRITES TOO, AND THIS IS THE
          // ONLY PLACE THEY SETTLE.
          //
          // The note's checkbox and its lines are markdown, so both gestures
          // reach the store as this PUT, which runs `reconcilePageTasks` and
          // emits the same `type: "task"` event a promote does — carrying this
          // tab's own `src`, which the forwarder above drops. Unlike the
          // promote there is no record to hand over: the page answer carries a
          // rev and nothing about the tasks the reconcile decided. So the set
          // is re-asked once, and Tasks, Home's Today block and the sidebar
          // count move with the note. Only for a note that has a task line or
          // had one, which is what makes typing prose cost nothing.
          if (hasTaskLine(md) || hasTaskLine(markdownBefore)) reloadTasks();
          const newerPending =
            pendingRef.current?.id === id ? pendingRef.current : null;
          if (newerPending && newerPending.operationId !== operationId) {
            const sources = draftSourcesForOperation(
              id,
              newerPending.operationId,
            );
            const persisted = persistDraft(
              localStorage,
              draftStorageKey(id),
              newerPending.md,
              revision,
              newerPending.operationId,
              Date.now(),
              canonicalPageMarkdown(md),
              false,
              sources,
            );
            if (persisted) clearLocalRecoveryUnavailable(id);
            else markLocalRecoveryUnavailable(id);
          }
          if (
            pendingRef.current?.id === id &&
            pendingRef.current.operationId === operationId
          ) {
            pendingRef.current = null;
            if (editorDirtyRef.current === id) editorDirtyRef.current = null;
          }
          clearDraftOperation(id, operationId);
          if (isCurrentOperation && !newerPending) {
            clearLocalRecoveryUnavailable(id);
          }
          if (selectedIdRef.current === id && isCurrentOperation) {
            setTimeout(() => setSave((s) => (s === "saved" ? "idle" : s)), 1200);
          }
          return true;
        } catch (error) {
          const currentPending =
            pendingRef.current?.id === id ? pendingRef.current : null;
          if (error instanceof SaveSupersededError) {
            // Not a failure and not a conflict: the newer body is this tab's
            // own. The newest edit saves next, against that body. When the
            // server was seen holding it (it became the base), it has landed,
            // and every other stale save of this page stays unsent: under
            // the rev just adopted one would otherwise be accepted.
            const base = baseMarkdownRef.current.get(id);
            for (const sent of unloadSavesRef.current.get(id) ?? []) {
              if (sent.seq > seq && sent.markdown === base) sent.landed = true;
            }
            if (currentPending && currentPending.operationId !== operationId) {
              queueMicrotask(() => flushPendingRef.current());
            }
            return false;
          }
          if (error instanceof SaveRequestError && error.status === 409) {
            conflictedPagesRef.current.add(id);
            const latest = currentPending ?? { id, md, operationId };
            const latched = latchDraftConflict(
              localStorage,
              draftStorageKey(id),
              {
                markdown: latest.md,
                revision: revisionsRef.current.get(id) ?? "",
                operationId: latest.operationId,
                updatedAt: Date.now(),
                baseMarkdown: baseMarkdownRef.current.get(id) ?? null,
                sources: draftSourcesForOperation(id, latest.operationId),
              },
            );
            if (latched.persisted) clearLocalRecoveryUnavailable(id);
            else markLocalRecoveryUnavailable(id);
            if (selectedIdRef.current === id) setSave("conflict");
            return false;
          }
          if (
            selectedIdRef.current === id &&
            (!currentPending || currentPending.operationId === operationId)
          )
            setSave("error");
          if (isRetryableSaveFailure(error)) {
            retrySaveLaterRef.current(id, operationId);
          }
          return false;
        }
      });
      queuedSaveRef.current.set(operationKey, { id, promise });
      const sentBodies = sentBodiesRef.current.get(id) ?? new Map<string, string>();
      sentBodies.set(operationId, canonicalPageMarkdown(md));
      sentBodiesRef.current.set(id, sentBodies);
      void promise.finally(() => {
        if (queuedSaveRef.current.get(operationKey)?.promise === promise) {
          queuedSaveRef.current.delete(operationKey);
        }
        const bodies = sentBodiesRef.current.get(id);
        bodies?.delete(operationId);
        if (bodies && !bodies.size) sentBodiesRef.current.delete(id);
      });
      return promise;
    },
    [
      cachePut,
      clearDraftOperation,
      clearLocalRecoveryUnavailable,
      markLocalRecoveryUnavailable,
    ],
  );

  useEffect(() => {
    flushPendingRef.current = () => {
      const pending = pendingRef.current;
      if (!pending) return Promise.resolve(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      return doSave(pending.id, pending.md, pending.operationId);
    };
  }, [doSave]);

  useEffect(() => {
    const retries = saveRetriesRef.current;
    retrySaveLaterRef.current = (id, operationId) => {
      const retry = retries.get(id) ?? { timer: null, failures: 0 };
      retry.failures += 1;
      if (retry.timer) clearTimeout(retry.timer);
      retry.timer = setTimeout(() => {
        retry.timer = null;
        // Only the page's newest edit is worth sending: a newer one carries
        // everything the failed body had. That is the pending edit while the
        // page is open, or the failed one itself while its draft is still
        // the page's newest. A programmatic save that failed has no draft;
        // its caller reported it and decides whether to try again.
        const pending = pendingRef.current?.id === id ? pendingRef.current : null;
        if (pending) {
          void doSave(pending.id, pending.md, pending.operationId);
          return;
        }
        try {
          const raw = localStorage.getItem(draftStorageKey(id));
          if (raw !== null && isDraftOperation(raw, operationId)) {
            void doSave(id, decodeDraft(raw).markdown, operationId);
          }
        } catch {}
      }, saveRetryDelay(retry.failures));
      retries.set(id, retry);
    };
  }, [doSave]);

  useEffect(() => {
    const retries = saveRetriesRef.current;
    return () => {
      retrySaveLaterRef.current = () => {};
      for (const retry of retries.values()) {
        if (retry.timer) clearTimeout(retry.timer);
      }
      retries.clear();
    };
  }, []);

  // Every navigation path, including internal setSelectedId calls, flushes the
  // page being left before the next editor can start producing changes.
  useEffect(
    () => () => {
      flushPendingRef.current();
    },
    [selectedId],
  );

  const mapPageRefUndoThroughEdit = useCallback(
    (pageId: string, markdown: string) => {
      const undo = pageRefUndoRef.current;
      if (!undo || undo.sourcePageId !== pageId) return;
      const mappedOffset =
        undo.restorePoint === null
          ? null
          : mapMarkdownOffset(
              undo.mappedMarkdown,
              markdown,
              undo.restorePoint.insertionOffset,
            );
      pageRefUndoRef.current = {
        ...undo,
        mappedMarkdown: markdown,
        restorePoint:
          undo.restorePoint === null || mappedOffset === null
            ? null
            : { ...undo.restorePoint, insertionOffset: mappedOffset },
      };
    },
    [],
  );

  const onChange = useCallback(
    (pageId: string, md: string) => {
      // A page switch intentionally defers the next load to the following
      // frame. The old editor may still deliver one final transaction during
      // that gap; bind edits to the page that rendered the editor and reject
      // them once selection has moved so A can never become a draft/save for B.
      if (selectedIdRef.current !== pageId) return;
      const undo = pageRefUndoRef.current;
      if (undo?.sourcePageId === pageId && undo.status === "restoring") return;
      const conflicted = conflictedPagesRef.current.has(pageId);
      mapPageRefUndoThroughEdit(pageId, md);
      // Keep the local body and editor value aligned with the real Markdown.
      // Page hierarchy no longer synthesizes or deletes references implicitly.
      setPage((p) =>
        p?.id === pageId && p.markdown !== md ? { ...p, markdown: md } : p,
      );
      // record the unsaved body: a crash-recovery draft + a flush target on unload
      const previousPending =
        pendingRef.current?.id === pageId ? pendingRef.current : null;
      const operationId = nextSaveOperation();
      const sources = previousPending
        ? draftSourcesForOperation(pageId, previousPending.operationId)
        : [];
      pendingRef.current = { id: pageId, md, operationId };
      const persisted = persistDraft(
        localStorage,
        draftStorageKey(pageId),
        md,
        revisionsRef.current.get(pageId) ?? "",
        operationId,
        Date.now(),
        baseMarkdownRef.current.get(pageId) ?? null,
        conflicted,
        sources,
      );
      if (persisted) clearLocalRecoveryUnavailable(pageId);
      else markLocalRecoveryUnavailable(pageId);
      if (conflicted) {
        if (timer.current) clearTimeout(timer.current);
        timer.current = null;
        setSave("conflict");
        return;
      }
      setSave("saving");
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(
        () => doSave(pageId, md, operationId),
        700,
      );
    },
    [
      clearLocalRecoveryUnavailable,
      doSave,
      mapPageRefUndoThroughEdit,
      markLocalRecoveryUnavailable,
      nextSaveOperation,
    ],
  );

  // Save as soon as the tab backgrounds or goes away. A closing tab, and an
  // iOS tab frozen right after it hides, never sends an ordinary fetch made
  // then, so the newest body also leaves as a keepalive request, whatever is
  // queued. The local draft remains until an ordinary save confirms it, so a
  // request the browser still drops is recovered on the next load.
  useEffect(() => {
    const sendUnloadSave = () => {
      editorFlushRef.current();
      const p = pendingRef.current;
      if (!p) return;
      if (conflictedPagesRef.current.has(p.id)) return;
      const sent = unloadSavesRef.current.get(p.id) ?? [];
      // visibilitychange and pagehide both fire on a close: one request per
      // edit is enough, and a second would only spend the keepalive budget.
      if (sent.some((entry) => entry.operationId === p.operationId)) return;
      const revision = revisionsRef.current.get(p.id) ?? "";
      const base = baseMarkdownRef.current.get(p.id);
      const seq = saveOperationSeq(p.operationId, CLIENT_ID);
      const queued = sentBodiesRef.current.get(p.id) ?? new Map<string, string>();
      // Browsers refuse keepalive bodies over 64 KiB in flight per page.
      const budget = 60 * 1024;
      const body =
        encodeUnloadSaveRequest(
          p.md,
          revision,
          unloadSaveBases(queued, sent, base, seq, CLIENT_ID),
          budget,
        ) ??
        // A legacy draft with no trusted base and nothing on the wire can
        // only go whole, under its exact rev, when it fits.
        (base === undefined && queued.size === 0 && sent.length === 0
          ? encodeSaveRequest(p.md, revision)
          : null);
      if (body === null || new TextEncoder().encode(body).byteLength > budget) {
        return;
      }
      const entry: SentUnloadSave = {
        operationId: p.operationId,
        seq,
        markdown: canonicalPageMarkdown(p.md),
        landed: false,
      };
      const pageId = p.id;
      unloadSavesRef.current.set(pageId, [...sent, entry].slice(-4));
      void apiFetch(`/api/page/${pageId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body,
        keepalive: true, // survives the unload
      })
        .then(async (response) => {
          if (!response.ok) return;
          entry.landed = true;
          const page = (await response.json()) as { markdown?: unknown; rev?: unknown };
          // Adopt the landed body as the tab's base, unless a save of this
          // edit or a later one already confirmed something newer (it drops
          // the entry when it does).
          if (
            typeof page.markdown !== "string" ||
            typeof page.rev !== "string" ||
            !page.rev ||
            !(unloadSavesRef.current.get(pageId) ?? []).includes(entry)
          ) {
            return;
          }
          revisionsRef.current.set(pageId, page.rev);
          baseMarkdownRef.current.set(pageId, page.markdown);
          setPage((current) =>
            current?.id === pageId ? { ...current, rev: page.rev as string } : current,
          );
          // And in the draft, so a reload starts from it too.
          const pending = pendingRef.current?.id === pageId ? pendingRef.current : null;
          if (!pending) return;
          const persisted = persistDraft(
            localStorage,
            draftStorageKey(pageId),
            pending.md,
            page.rev,
            pending.operationId,
            Date.now(),
            page.markdown,
            false,
            draftSourcesForOperation(pageId, pending.operationId),
          );
          if (persisted) clearLocalRecoveryUnavailable(pageId);
          else markLocalRecoveryUnavailable(pageId);
        })
        .catch(() => {});
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        sendUnloadSave();
        flushPendingRef.current();
      }
    };
    const onOnline = () => {
      editorFlushRef.current();
      flushPendingRef.current();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("online", onOnline);
    window.addEventListener("pagehide", sendUnloadSave);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("pagehide", sendUnloadSave);
    };
  }, [clearLocalRecoveryUnavailable, markLocalRecoveryUnavailable]);

  /** A structure write can rewrite the destination's body, the old parent's
   *  body, or both. Whichever of them is the open page has to be serialized
   *  and settled first, so the composite Store write can never overtake a
   *  draft the reader has not saved. Any other page returns true untouched. */
  const prepareOpenPageForStructureWrite = useCallback(
    async (destinationId: string, failureMessage = "Couldn't save this page. Move cancelled.") => {
      if (selectedIdRef.current !== destinationId) return true;

      const failClosed = () => {
        showToast(failureMessage);
        return false;
      };
      if (coverQueueRef.current.has(destinationId)) return failClosed();

      // A move into the open page writes that page body on the server. First
      // serialize and confirm the local editor so the composite Store write
      // can never overtake an unsaved destination draft.
      editorFlushRef.current();
      if (!(await flushPendingRef.current())) return failClosed();
      if (selectedIdRef.current !== destinationId) return false;

      // The editor remains usable while the first PUT is in flight. Mirror the
      // bounded History preflight: materialize once more and confirm at most
      // one newer draft, then fail closed if edits keep arriving.
      editorFlushRef.current();
      if (pendingRef.current?.id === destinationId) {
        if (!(await flushPendingRef.current())) return failClosed();
        if (selectedIdRef.current !== destinationId) return false;
        editorFlushRef.current();
      }

      // doSave owns the keyed queue, but an already-running operation may have
      // started before this preflight had a pending draft to flush.
      const queued = [...queuedSaveRef.current.values()]
        .filter((entry) => entry.id === destinationId)
        .map((entry) => entry.promise);
      if (queued.length) {
        const results = await Promise.all(queued);
        if (results.some((saved) => !saved)) return failClosed();
        editorFlushRef.current();
      }

      // Let the keyed queue finish retiring whatever it was already running.
      // Without this the page reads as busy for one microtask turn after its
      // save resolved — which is exactly the state a page is in a moment after
      // the editor normalizes it on open.
      await saveQueueRef.current.settled(destinationId);

      if (
        selectedIdRef.current !== destinationId ||
        pendingRef.current?.id === destinationId ||
        editorDirtyRef.current === destinationId ||
        saveQueueRef.current.has(destinationId) ||
        coverQueueRef.current.has(destinationId)
      ) {
        return failClosed();
      }
      return true;
    },
    [showToast],
  );

  // ── mutations ───────────────────────────────────────
  const requestCreatePage = useCallback(
    async (
      parentId: string | null,
      template?: Template,
    ): Promise<CreatedPageRef | null> => {
      const body: Record<string, unknown> = { parentId, title: template?.title ?? "Untitled" };
      if (template && template.id !== "blank") {
        body.markdown = template.markdown;
        if (template.emoji) body.icon = template.emoji;
      }
      let r: Response;
      try {
        r = await apiFetch("/api/page", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
      } catch {
        showToast("Couldn't create page");
        return null;
      }
      if (!r.ok) {
        showToast("Couldn't create page");
        return null;
      }
      let meta: CreatedPageRef;
      try {
        meta = (await r.json()) as CreatedPageRef;
        if (!meta.id || !meta.title) throw new Error("invalid page metadata");
      } catch {
        showToast("Couldn't confirm page creation. Refresh before retrying");
        return null;
      }
      return meta;
    },
    [showToast],
  );

  const createPage = useCallback(
    async (
      parentId: string | null,
      template?: Template,
      options?: { selectCreated?: boolean },
    ) => {
      if (
        blockConflictMutation(
          [selectedIdRef.current, parentId],
          "Save a copy before adding a child page.",
        )
      )
        return null;
      if (options?.selectCreated !== false) {
        editorFlushRef.current();
        flushPendingRef.current();
      }
      if (parentId && !(await prepareOpenPageForStructureWrite(
        parentId, "Couldn't save this page. Page creation cancelled.",
      ))) return null;
      const meta = await requestCreatePage(parentId, template);
      if (!meta) return null;
      await refreshTree();
      if (parentId) setExpanded((s) => new Set(s).add(parentId));
      if (options?.selectCreated === false) return meta.id;
      // The request may have been slow enough for another editor transaction.
      // Flush once more at the exact navigation boundary, then use the common
      // selection path so URL/history and draft guarantees stay consistent.
      editorFlushRef.current();
      flushPendingRef.current();
      select(meta.id);
      // a template drops you into the body; a blank page focuses the title
      if (!template || template.id === "blank") setFocusTitleId(meta.id);
      return meta.id;
    },
    [blockConflictMutation, prepareOpenPageForStructureWrite, refreshTree, requestCreatePage, select],
  );

  const createPageFromSlash = useCallback(
    async (insertPageRef: (page: CreatedPageRef) => boolean) => {
      const parentId = selectedIdRef.current;
      if (!parentId) return;
      if (blockConflictMutation(parentId, "Save a copy before adding a child page."))
        return;

      // The server appends the child immediately; this editor places that
      // same link at the cursor. Hold remote reloads until its save settles.
      cursorPageCreationRef.current = parentId;
      try {
        editorFlushRef.current();
        if (timer.current) clearTimeout(timer.current);
        timer.current = null;
        await saveQueueRef.current.settled(parentId);
        const baseBeforeCreate = baseMarkdownRef.current.get(parentId);
        const meta = await requestCreatePage(parentId);
        if (!meta) return;
        let appendedParent: { markdown: string; rev: string } | null = null;
        try {
          const response = await apiFetch(`/api/page/${parentId}`);
          if (response.ok && baseBeforeCreate !== undefined) {
            const parent = await response.json() as { markdown: string; rev: string };
            const expected = appendStandalonePageRef(
              baseBeforeCreate, `${meta.icon || "📄"} ${meta.title}`, meta.id, window.location.origin,
            );
            // Adopt only our exact generated append. An unrelated remote edit
            // keeps the old revision and meets the ordinary conflict path.
            if (parent.markdown === canonicalPageMarkdown(expected)) {
              appendedParent = parent;
            }
          }
        } catch {
          // The child already exists. Preserve the local cursor placement and
          // let its normal save/recovery path handle a failed baseline read.
        }
        const refreshCreatedPage = async () => {
          try {
            await refreshTree();
            setExpanded((current) => new Set(current).add(parentId));
            return true;
          } catch {
            return false;
          }
        };
        let inserted = false;
        try {
          inserted = selectedIdRef.current === parentId && insertPageRef(meta);
        } catch {
          // A replaced/destroyed view can throw as well as refuse insertion.
        }
        if (!inserted) {
          cursorPageCreationRef.current = null;
          await reloadCurrent(parentId).catch(() => {});
          void refreshCreatedPage().then((refreshed) => {
            if (selectedIdRef.current === parentId) {
              showToast(
                refreshed
                  ? "Page created, but couldn't place it at the cursor"
                  : "Page created. Refresh to update the sidebar",
              );
            }
          });
          return;
        }

        // Serialize the inserted page-ref synchronously, then await that exact
        // parent save before a tree refresh or navigation can tear down Milkdown.
        editorFlushRef.current();
        const pending =
          pendingRef.current?.id === parentId ? pendingRef.current : null;
        if (!pending) {
          cursorPageCreationRef.current = null;
          await reloadCurrent(parentId).catch(() => {});
          void refreshCreatedPage().then((refreshed) => {
            showToast(
              refreshed
                ? "Page created, but couldn't save its link"
                : "Page created. Refresh to update the sidebar",
            );
          });
          return;
        }
        // The editor now contains the link. Only now may its cursor save use
        // the revision of the server's automatic append.
        if (appendedParent) {
          revisionsRef.current.set(parentId, appendedParent.rev);
          baseMarkdownRef.current.set(parentId, appendedParent.markdown);
        }
        if (timer.current) clearTimeout(timer.current);
        timer.current = null;
        const saved = await doSave(
          parentId,
          pending.md,
          pending.operationId,
        );
        if (!saved) {
          showToast(
            localRecoveryUnavailableRef.current.has(parentId)
              ? LOCAL_RECOVERY_UNAVAILABLE
              : "Page created. Its link is safe in your local draft",
          );
          void refreshCreatedPage();
          return;
        }
        if (selectedIdRef.current === parentId) {
          select(meta.id);
          setFocusTitleId(meta.id);
        }
        void refreshCreatedPage().then((refreshed) => {
          if (!refreshed) {
            showToast("Page created. Refresh to update the sidebar");
          }
        });
      } finally {
        cursorPageCreationRef.current = null;
      }
    },
    [
      blockConflictMutation,
      doSave,
      reloadCurrent,
      refreshTree,
      requestCreatePage,
      select,
      showToast,
    ],
  );

  const openingDailyRef = useRef<Promise<void> | null>(null);
  const openDailyPage = useCallback(
    (date = formatLocalISODate(new Date())) => {
      if (openingDailyRef.current) return openingDailyRef.current;

      const task = (async () => {
        let dailyParent = findDailyParent(tree);

        if (!dailyParent) {
          const parentId = await createPage(null, DAILY_PARENT_TEMPLATE, {
            selectCreated: false,
          });
          if (!parentId) return;

          const nextTree = await refreshTree();
          dailyParent = findDailyParent(nextTree);
          const existing = dailyParent ? findDailyChild(dailyParent, date) : null;
          if (existing) {
            setExpanded((s) => new Set(s).add(existing.parentId ?? parentId));
            select(existing.id);
            return;
          }

          const createdId = await createPage(
            dailyParent?.id ?? parentId,
            dailyTemplateFor(date),
            { selectCreated: false },
          );
          if (createdId) {
            setExpanded((s) => new Set(s).add(dailyParent?.id ?? parentId));
            select(createdId);
          }
          return;
        }

        const existing = findDailyChild(dailyParent, date);
        if (existing) {
          setExpanded((s) => new Set(s).add(dailyParent.id));
          select(existing.id);
          return;
        }

        const createdId = await createPage(dailyParent.id, dailyTemplateFor(date), {
          selectCreated: false,
        });
        if (createdId) {
          setExpanded((s) => new Set(s).add(dailyParent.id));
          select(createdId);
        }
      })().finally(() => {
        openingDailyRef.current = null;
      });

      openingDailyRef.current = task;
      return task;
    },
    [createPage, refreshTree, select, tree],
  );

  // App-level shortcuts. Milkdown owns editor formatting keymaps inside the editor.
  // ⌘K opens the command palette; ⌘⌥N creates a top-level blank page.
  // (plain ⌘N is reserved by the browser for a new window, so it never reaches
  //  the page — ⌥ makes it web-safe while keeping the "N = new" mnemonic)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey && !e.ctrlKey) return;
      // A mail sheet owns the window while it is up. The shell under it is
      // inert, and a chord that opened the palette or folded the sidebar
      // there would act on a window nobody can see. ⌘↵ is the composer's own.
      if (mailSheetOpen) return;
      // ⌘K — match by key (K is never a dead key). ⌘⇧K is the editor's
      // link field, so the shifted chord is not the palette's.
      if (e.key.toLowerCase() === "k" && !e.altKey && !e.shiftKey) {
        e.preventDefault();
        if (paletteOpen) onPaletteOpenChange(false);
        else openPalette();
      }
      // ⌘⌥N — match by physical code: on Mac ⌥N is a dead key so e.key is "Dead",
      // never "n"; e.code stays "KeyN" regardless of modifiers.
      // Nests under the OPEN page — "create new while inside X" means "inside X"
      if (e.code === "KeyN" && e.altKey) {
        e.preventDefault();
        createPage(selectedIdRef.current);
      }
      // ⌘\ — focus mode is desktop-only; mobile has no sidebar to hide.
      if (e.code === "Backslash" || e.key === "\\") {
        e.preventDefault();
        if (window.matchMedia("(min-width: 768px)").matches) {
          setFocusMode((on) => !on);
        }
      }
      // ⌘/ — shortcuts cheatsheet.
      if ((e.code === "Slash" || e.key === "/") && !e.altKey && !e.shiftKey) {
        e.preventDefault();
        setShortcutsOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mailSheetOpen, createPage, onPaletteOpenChange, openPalette, paletteOpen]);

  const clearDeleteTimers = useCallback(() => {
    if (deleteTimer.current) clearTimeout(deleteTimer.current);
    if (countdownTimer.current) clearInterval(countdownTimer.current);
    deleteTimer.current = null;
    countdownTimer.current = null;
  }, []);

  // the page is already soft-deleted server-side (in requestDelete); this just
  // ends the undo window
  const commitDelete = useCallback(() => {
    clearDeleteTimers();
    setPendingDelete(null);
  }, [clearDeleteTimers]);

  // Delete is reflected locally only after the server confirms it. This keeps a
  // failed request from hiding a page or presenting an Undo action for a delete
  // that never happened.
  const requestDelete = useCallback(
    async (id: string, title: string) => {
      const parentId = findPath(treeRef.current, id).at(-1)?.parentId ?? null;
      if (blockConflictMutation([selectedIdRef.current, id, parentId])) return;
      if (deletingRef.current.has(id)) return;
      deletingRef.current.add(id);
      try {
        if (selectedIdRef.current === id) editorFlushRef.current();
        const unsaved = pendingRef.current?.id === id ? pendingRef.current : null;
        if (unsaved) {
          if (timer.current) clearTimeout(timer.current);
          timer.current = null;
          if (!(await doSave(id, unsaved.md, unsaved.operationId))) {
            showToast(
              localRecoveryUnavailableRef.current.has(id)
                ? `Couldn't delete. ${LOCAL_RECOVERY_UNAVAILABLE}`
                : "Couldn't delete. Your unsaved draft is safe.",
            );
            return;
          }
        }
        const response = await apiFetch(`/api/page/${id}`, { method: "DELETE" });
        if (!response.ok) throw new Error(String(response.status));
        if (pendingDelete) commitDelete();
        if (pendingRef.current?.id === id) {
          pendingRef.current = null;
          if (timer.current) clearTimeout(timer.current);
          timer.current = null;
          try {
            localStorage.removeItem(draftStorageKey(id));
          } catch {}
        }
        pageCache.current.delete(id);
        revisionsRef.current.delete(id);
        baseMarkdownRef.current.delete(id);
        coverConfirmedRef.current.delete(id);
        coverLatestOperationRef.current.delete(id);
        if (editorDirtyRef.current === id) editorDirtyRef.current = null;
        setTree((current) => removeNode(current, id));
        setSelectedId((current) => (current === id ? null : current));
        setPendingDelete({ id, title });
        setCountdown(7);
        countdownTimer.current = setInterval(
          () => setCountdown((current) => Math.max(0, current - 1)),
          1000,
        );
        deleteTimer.current = setTimeout(() => commitDelete(), 7000);
      } catch {
        showToast("Couldn't move page to trash. Try again.");
      } finally {
        deletingRef.current.delete(id);
      }
    },
    [
      blockConflictMutation,
      pendingDelete,
      commitDelete,
      doSave,
      showToast,
      setSelectedId,
    ],
  );

  const undoDelete = useCallback(async () => {
    const target = pendingDelete;
    if (!target) return;
    clearDeleteTimers();
    try {
      const response = await apiFetch(`/api/trash/${target.id}`, { method: "POST" });
      if (!response.ok) throw new Error(String(response.status));
    } catch {
      setPendingDelete({ ...target, error: "Couldn't restore. Try again." });
      setCountdown(7);
      countdownTimer.current = setInterval(
        () => setCountdown((current) => Math.max(0, current - 1)),
        1000,
      );
      deleteTimer.current = setTimeout(() => commitDelete(), 7000);
      return;
    }

    setPendingDelete(null);
    try {
      const nextTree = await refreshTree();
      setSelectedId((current) => current ?? firstId(nextTree));
    } catch {
      showToast("Page restored. Refresh to see it.");
    }
  }, [
    pendingDelete,
    clearDeleteTimers,
    refreshTree,
    commitDelete,
    showToast,
    setSelectedId,
  ]);

  // hover pauses the delete timer (Sonner principle)
  const pauseDelete = useCallback(() => clearDeleteTimers(), [clearDeleteTimers]);
  const resumeDelete = useCallback(() => {
    const target = pendingDelete;
    if (!target) return;
    countdownTimer.current = setInterval(
      () => setCountdown((c) => Math.max(0, c - 1)),
      1000,
    );
    deleteTimer.current = setTimeout(() => commitDelete(), countdown * 1000);
  }, [pendingDelete, countdown, commitDelete]);

  // ⌘Z undoes a pending delete while the snackbar is up
  useEffect(() => {
    if (!pendingDelete) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        undoDelete();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pendingDelete, undoDelete]);

  const onMove = useCallback(
    async (id: string, newParentId: string | null, beforeId: string | null) => {
      const oldParentId = findPath(treeRef.current, id).at(-1)?.parentId ?? null;
      if (
        blockConflictMutation([
          selectedIdRef.current,
          id,
          oldParentId,
          newParentId,
        ])
      )
        return false;
      const reparenting = oldParentId !== newParentId;
      if (
        reparenting &&
        newParentId !== null &&
        !(await prepareOpenPageForStructureWrite(newParentId))
      ) {
        return false;
      }
      // The old parent's body is the other document this move can edit: a page
      // that leaves stops being listed where it used to be.
      if (
        reparenting &&
        oldParentId !== null &&
        !(await prepareOpenPageForStructureWrite(oldParentId))
      ) {
        return false;
      }
      const previousTree = treeRef.current;
      const oldParentTitle = oldParentId
        ? (findPath(previousTree, oldParentId).at(-1)?.title ?? null)
        : null;
      const optimisticTree = applyMove(previousTree, id, newParentId, beforeId);
      treeRef.current = optimisticTree;
      setTree(optimisticTree); // optimistic — no snap-back
      if (newParentId) setExpanded((s) => new Set(s).add(newParentId));
      let saved = true;
      let unlinkedFrom: string | null = null;
      try {
        const res = await fetchWithDeadline(
          "/api/move",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id, newParentId, beforeId }),
          },
          STRUCTURE_MUTATION_TIMEOUT_MS,
        );
        if (!res.ok) throw new Error(String(res.status));
        const payload = (await res.json().catch(() => null)) as {
          unlinkedFrom?: unknown;
        } | null;
        if (typeof payload?.unlinkedFrom === "string") {
          unlinkedFrom = payload.unlinkedFrom;
        }
      } catch {
        // A timeout can lose only the response after the Store has committed.
        // Read server truth before reverting so a successful move is never
        // presented as a failure or accidentally retried.
        const reconciled = await reconcileStructureMutation(
          id,
          newParentId,
          beforeId,
          oldParentId !== newParentId && newParentId !== null,
        );
        saved = reconciled.confirmed;
        const authoritativeTree = reconciled.tree ?? previousTree;
        treeRef.current = authoritativeTree;
        setTree(authoritativeTree);
        if (!saved) showToast("Couldn't move — reverted");
      }
      if (saved && reparenting && selectedIdRef.current !== null) {
        // Whichever of the two documents the reader is looking at, they watch
        // it change rather than find out later that it was stale.
        const open = selectedIdRef.current;
        if (open === newParentId || open === oldParentId) {
          await reloadCurrent(open).catch(() => {});
        }
      }
      // A move that only reorders the tree says nothing. A move that also took
      // a line out of a document does — the reader did not type that edit.
      if (saved && unlinkedFrom && unlinkedFrom !== selectedIdRef.current) {
        showToast(
          oldParentTitle
            ? `Moved — ${oldParentTitle} no longer lists it`
            : "Moved — its old page no longer lists it",
        );
      }
      // The mutation result is authoritative. Reconcile in the background so
      // a large tree (or a transient tree request) cannot keep the confirmed
      // Move dialog visibly busy after the server has already committed.
      void refreshTree().catch(() => {});
      return saved;
    },
    [
      blockConflictMutation,
      prepareOpenPageForStructureWrite,
      refreshTree,
      reloadCurrent,
      showToast,
    ],
  );

  const onReparentPageRef = useCallback(
    (
      dragged: PageRefNestingSource,
      targetId: string,
      scope: PageRefNestingScope = "sibling",
    ): PageRefNestingRequest | null => {
      if (pageRefNestingOperationsRef.current.size > 0) {
        showToast("Finish the current move first");
        return null;
      }
      const pageId = selectedIdRef.current;
      const sourceId = dragged.id;
      const validation = validatePageRefNestingTarget({
        tree: treeRef.current,
        pageId,
        source: dragged,
        targetId,
        scope,
      });
      if (!validation.valid || !pageId) {
        showToast("Can't nest this page here");
        return null;
      }
      const staleDirectChildCleanup = validation.cleanupRetry;
      if (blockConflictMutation([pageId, sourceId, targetId])) return null;

      // Serialize the last transaction and queue the composite mutation behind
      // that exact save immediately. The accepted drop freezes this document,
      // so no later body PUT can overtake the hierarchy + parent-body commit.
      // Serializing a pristine editor can normalize display-only page labels.
      // A real document transaction sets the synchronous dirty latch before the listener's
      // 200 ms delay; a pending body without that latch is passive
      // normalization and is discarded before the structural request.
      const hasDocumentEdit = editorDirtyRef.current === pageId;
      const passivePending =
        !hasDocumentEdit && pendingRef.current?.id === pageId
          ? pendingRef.current
          : null;
      if (passivePending) {
        if (timer.current) clearTimeout(timer.current);
        timer.current = null;
        pendingRef.current = null;
        clearDraftOperation(pageId, passivePending.operationId);
        clearLocalRecoveryUnavailable(pageId);
        const authoritativeMarkdown = baseMarkdownRef.current.get(pageId) ?? "";
        setPage((current) =>
          current?.id === pageId
            ? { ...current, markdown: authoritativeMarkdown }
            : current,
        );
        setSave("idle");
      }
      if (hasDocumentEdit) {
        editorFlushRef.current();
      }
      const previousSave = flushPendingRef.current();
      const operationId = nextSaveOperation();

      const adoptParent = (parent: {
        meta: {
          id: string;
          title: string;
          icon?: string;
          cover?: string;
          stickers?: Sticker[];
        };
        markdown: string;
        rev: string;
      }) => {
        if (
          parent?.meta?.id !== pageId ||
          typeof parent.markdown !== "string" ||
          typeof parent.rev !== "string" ||
          !parent.rev
        ) {
          return false;
        }
        const loaded: LoadedPage = {
          id: pageId,
          title: parent.meta.title,
          icon: parent.meta.icon,
          cover: parent.meta.cover,
          stickers: parent.meta.stickers ?? [],
          markdown: parent.markdown,
          rev: parent.rev,
        };
        revisionsRef.current.set(pageId, parent.rev);
        baseMarkdownRef.current.set(pageId, parent.markdown);
        cachePut(loaded);
        if (selectedIdRef.current === pageId) {
          setPage(loaded);
          setEditorEpoch((epoch) => epoch + 1);
        }
        return true;
      };

      const fetchWithDeadline = async (
        input: RequestInfo | URL,
        init: RequestInit = {},
        timeoutMs = 5_000,
      ) => {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), timeoutMs);
        try {
          return await apiFetch(input, { ...init, signal: controller.signal });
        } finally {
          clearTimeout(timeout);
        }
      };

      const readAuthoritativeParent = async () => {
        const response = await fetchWithDeadline(
          `/api/page/${pageId}`,
          {},
          2_000,
        );
        if (!response.ok) return null;
        return (await response.json()) as Parameters<typeof adoptParent>[0];
      };

      const fetchTreeSnapshot = async () => {
        const response = await fetchWithDeadline("/api/tree", {}, 2_000);
        if (!response.ok) throw new Error(`Tree request returned ${response.status}`);
        const payload = (await response.json()) as { tree?: TreeNode[] };
        if (!Array.isArray(payload.tree)) throw new Error("Invalid tree response");
        return payload.tree;
      };

      const reconcileLostResponse = async (
        expectedParentRev: string,
        sourceOccurrence: number | null,
        sourceFingerprint: string | null,
        sourceReferenceCountBefore: number,
        sourceFingerprintCountBefore: number,
      ) => {
        // The Store moves the directory before committing the parent body. A
        // tree placement alone is therefore not a commit marker: require the
        // parent revision to advance too. Cleanup-only starts with the source
        // already nested, so also require the selected stale ref to disappear.
        for (let attempt = 0; attempt < 3; attempt += 1) {
          try {
            const nextTree = await fetchTreeSnapshot();
            const actual = findPath(nextTree, sourceId).at(-1);
            const parent =
              actual?.parentId === targetId
                ? await readAuthoritativeParent()
                : null;
            const authoritativeOccurrences = standalonePageRefOccurrences(
              parent?.markdown ?? "",
              sourceId,
              window.location.origin,
            );
            const cleanupConfirmed =
              !staleDirectChildCleanup ||
              (sourceOccurrence !== null &&
                sourceFingerprint !== null &&
                authoritativeOccurrences.length < sourceReferenceCountBefore &&
                authoritativeOccurrences.filter(
                  (fingerprint) => fingerprint === sourceFingerprint,
                ).length < sourceFingerprintCountBefore);
            if (
              parent?.rev &&
              parent.rev !== expectedParentRev &&
              cleanupConfirmed
            ) {
              treeRef.current = nextTree;
              setTree(nextTree);
              setExpanded((current) => new Set(current).add(targetId));
              return adoptParent(parent);
            }
          } catch {}
          if (attempt < 2) {
            await new Promise((resolve) => setTimeout(resolve, 250));
          }
        }
        return false;
      };

      const result = saveQueueRef.current
        .run(pageId, async () => {
          if (!(await previousSave)) {
            showToast("Couldn't move. Your unsaved draft is safe.");
            return false;
          }

          const parentMarkdown = baseMarkdownRef.current.get(pageId) ?? "";
          const expectedParentRev = revisionsRef.current.get(pageId) ?? "";
          const occurrences = standalonePageRefOccurrences(
            parentMarkdown,
            sourceId,
            window.location.origin,
          );
          if (
            occurrences.length > 0 &&
            dragged.occurrence >= occurrences.length
          ) {
            showToast("Page changed. Try the move again.");
            return false;
          }
          const sourceFingerprint =
            occurrences.length === 0
              ? null
              : occurrences[dragged.occurrence] ?? null;
          const sourceOccurrence =
            sourceFingerprint === null ? null : dragged.occurrence;
          const sourceFingerprintCountBefore =
            sourceFingerprint === null
              ? 0
              : occurrences.filter(
                  (fingerprint) => fingerprint === sourceFingerprint,
                ).length;

          let response: Response;
          try {
            response = await fetchWithDeadline(
              "/api/page-ref/nest",
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  sourceId,
                  targetId,
                  parentPageId: pageId,
                  expectedParentRev,
                  sourceOccurrence,
                  sourceFingerprint,
                  scope,
                }),
              },
              15_000,
            );
          } catch {
            const reconciled = await reconcileLostResponse(
              expectedParentRev,
              sourceOccurrence,
              sourceFingerprint,
              occurrences.length,
              sourceFingerprintCountBefore,
            );
            if (!reconciled) showToast("Couldn't move. Nothing changed.");
            return reconciled;
          }

          if (!response.ok) {
            if (
              response.status >= 500 &&
              (await reconcileLostResponse(
                expectedParentRev,
                sourceOccurrence,
                sourceFingerprint,
                occurrences.length,
                sourceFingerprintCountBefore,
              ))
            ) {
              return true;
            }
            showToast(
              response.status === 409
                ? "Page changed. Try the move again."
                : "Couldn't move. Nothing changed.",
            );
            return false;
          }

          try {
            const payload = (await response.json()) as {
              parent: Parameters<typeof adoptParent>[0];
            };
            if (
              payload.parent?.rev === expectedParentRev ||
              !adoptParent(payload.parent)
            ) {
              return await reconcileLostResponse(
                expectedParentRev,
                sourceOccurrence,
                sourceFingerprint,
                occurrences.length,
                sourceFingerprintCountBefore,
              );
            }
            // A stale grandparent reference can point at a page that is
            // already under this target. The server only cleans that exact
            // Markdown occurrence, so keep the already-correct tree order.
            const nextTree = staleDirectChildCleanup
              ? treeRef.current
              : applyMove(treeRef.current, sourceId, targetId, null);
            treeRef.current = nextTree;
            setTree(nextTree);
            setExpanded((current) => new Set(current).add(targetId));
            // The response already contains authoritative body + revision; a
            // tree refresh is best-effort and must not keep editing frozen.
            void refreshTree().catch(() => {});
            return true;
          } catch {
            return await reconcileLostResponse(
              expectedParentRev,
              sourceOccurrence,
              sourceFingerprint,
              occurrences.length,
              sourceFingerprintCountBefore,
            );
          }
        })
        .catch(() => {
          showToast("Couldn't move. Nothing changed.");
          return false;
        });

      const operation: PageRefNestingOperation = {
        id: operationId,
        pageId,
        sourceId,
        sourceOccurrence: dragged.occurrence,
        targetId,
        result,
      };
      pageRefNestingOperationsRef.current.set(operationId, operation);
      setNestingEditor({
        pageId,
        sourceId,
        occurrence: dragged.occurrence,
      });
      void result.then(
        () => clearPageRefNesting(operationId),
        () => clearPageRefNesting(operationId),
      );

      return { operationId, result };
    },
    [
      blockConflictMutation,
      cachePut,
      clearDraftOperation,
      clearLocalRecoveryUnavailable,
      clearPageRefNesting,
      nextSaveOperation,
      refreshTree,
      showToast,
    ],
  );

  const onDuplicate = useCallback(
    async (id: string) => {
      const parentId = findPath(treeRef.current, id).at(-1)?.parentId ?? null;
      if (blockConflictMutation([selectedIdRef.current, id, parentId])) return;
      // Duplicate the body the user can currently see, including a final
      // Milkdown transaction that has not reached the autosave debounce yet.
      if (selectedIdRef.current === id) editorFlushRef.current();
      const unsaved = pendingRef.current?.id === id ? pendingRef.current : null;
      if (unsaved) {
        if (timer.current) clearTimeout(timer.current);
        timer.current = null;
        if (!(await doSave(id, unsaved.md, unsaved.operationId))) {
          showToast(
            localRecoveryUnavailableRef.current.has(id)
              ? `Couldn't duplicate. ${LOCAL_RECOVERY_UNAVAILABLE}`
              : "Couldn't duplicate. Your unsaved draft is safe.",
          );
          return;
        }
      }
      const before = new Set<string>();
      const collect = (nodes: TreeNode[]) => {
        for (const n of nodes) {
          before.add(n.id);
          collect(n.children);
        }
      };
      collect(tree);
      if (!(await mutate(`/api/page/${id}/duplicate`, { method: "POST" }))) return;
      const next = await refreshTree();
      const findCreated = (nodes: TreeNode[]): string | null => {
        for (const n of nodes) {
          if (!before.has(n.id)) return n.id;
          const found = findCreated(n.children);
          if (found) return found;
        }
        return null;
      };
      const createdId = findCreated(next);
      if (createdId) select(createdId);
    },
    [blockConflictMutation, tree, doSave, mutate, refreshTree, select, showToast],
  );

  const onTogglePin = useCallback(
    async (id: string, pinned: boolean) => {
      if (blockConflictMutation(id)) return;
      if (await mutate(`/api/page/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pinned }),
      }))
        refreshTree();
    },
    [blockConflictMutation, mutate, refreshTree],
  );

  const renamePage = useCallback(
    async (id: string, title: string) => {
      if (blockConflictMutation(id)) throw new Error("rename blocked");
      const previous = findPath(treeRef.current, id).at(-1)?.title ?? "Untitled";
      if (title === previous) return;
      if (selectedIdRef.current === id) {
        setPage((current) =>
          current?.id === id ? { ...current, title } : current,
        );
      }
      const ok = await mutate(`/api/page/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, expected: { title: previous } }),
      });
      if (!ok) {
        if (selectedIdRef.current === id) {
          setPage((current) =>
            current?.id === id ? { ...current, title: previous } : current,
          );
        }
        throw new Error("rename failed");
      }
      // The rename itself is already committed. A transient tree refresh
      // failure must not turn that successful mutation into a false error in
      // the dialog; SSE or the next refresh will reconcile the sidebar.
      void refreshTree().catch(() => {});
    },
    [blockConflictMutation, mutate, refreshTree],
  );

  const copyPageLink = useCallback(
    async (id: string) => {
      try {
        await navigator.clipboard.writeText(`${location.origin}/p/${id}`);
        showToast("Link copied");
      } catch {
        showToast("Couldn't copy. Try again.");
      }
    },
    [showToast],
  );

  // Stable identities for the tree props: the SortableTree memo exists so
  // typing in the editor does not re-render the whole tree, and an inline
  // arrow per render silently defeated it (audit 2026-08-19).
  const onTreeCopyLink = useCallback(
    (id: string) => {
      void copyPageLink(id);
    },
    [copyPageLink],
  );
  const onTreeMoveRequest = useCallback(
    (id: string, title: string, invoker: HTMLElement | null) => {
      const oldParentId = findPath(treeRef.current, id).at(-1)?.parentId ?? null;
      if (blockConflictMutation([selectedIdRef.current, id, oldParentId]))
        return;
      openMoveDialog(id, title, invoker);
    },
    [blockConflictMutation, openMoveDialog],
  );

  const commitTitle = useCallback(
    async (title: string) => {
      if (!page) return false;
      if (title === page.title) return true;
      try {
        await renamePage(page.id, title);
        return true;
      } catch {
        return false;
      }
    },
    [page, renamePage],
  );

  const setIcon = useCallback(
    async (icon: string) => {
      if (!page) return;
      const target = page;
      setPage((current) =>
        current?.id === target.id
          ? { ...current, icon: icon || undefined }
          : current,
      );
      if (await mutate(`/api/page/${target.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ icon }),
      }))
        refreshTree();
      else
        setPage((current) =>
          current?.id === target.id
            ? { ...current, icon: target.icon }
            : current,
        );
    },
    [page, mutate, refreshTree],
  );

  const setCover = useCallback(
    async (cover: string) => {
      if (!page) return false;
      const target = page;
      const next = cover || undefined;
      if (!coverQueueRef.current.has(target.id) && target.cover === next) return true;
      if (!coverConfirmedRef.current.has(target.id)) {
        coverConfirmedRef.current.set(target.id, target.cover);
      }
      const operation = ++coverOperationRef.current;
      coverLatestOperationRef.current.set(target.id, operation);
      setPage((current) =>
        selectedIdRef.current === target.id && current?.id === target.id
          ? { ...current, cover: next }
          : current,
      );
      const ok = await coverQueueRef.current.run(target.id, async () => {
        const saved = await mutate(`/api/page/${target.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ cover }),
        });
        if (saved) coverConfirmedRef.current.set(target.id, next);
        return saved;
      });
      if (ok) {
        void refreshTree().catch(() => {});
        return true;
      }
      // A failed older request must not roll back a newer optimistic choice.
      if (coverLatestOperationRef.current.get(target.id) === operation) {
        const confirmed = coverConfirmedRef.current.get(target.id);
        setPage((current) =>
          current?.id === target.id ? { ...current, cover: confirmed } : current,
        );
      }
      return false;
    },
    [page, mutate, refreshTree],
  );

  const uploadCover = useCallback(
    async (file: File) => {
      const fd = new FormData();
      fd.append("file", file);
      try {
        const r = await apiFetch("/api/upload", { method: "POST", body: fd });
        if (!r.ok) throw new Error(String(r.status));
        const { url } = (await r.json()) as { url?: string };
        if (!url) throw new Error("missing upload url");
        return setCover(url);
      } catch {
        showToast("Couldn't upload cover");
        return false;
      }
    },
    [setCover, showToast],
  );

  const path = useMemo(
    () => (selectedId ? findPath(tree, selectedId) : []),
    [tree, selectedId],
  );
  const currentNode = path.at(-1) ?? null;
  /** The tree as it stands, for the app canvas to hand its bridge. A ref
   *  rather than the state value, so the getter is stable across renders and
   *  still answers with what the last SSE event left. */
  const liveTree = useCallback(() => treeRef.current, []);
  const inheritedShareGrants = resolveInheritedShareGrants(path);
  const inheritedShareRoot = inheritedShareGrants.active;
  const expiredInheritedShareRoot = inheritedShareGrants.expired;
  const activeShareRoot =
    currentNode?.public
      ? currentNode
      : inheritedShareRoot ?? expiredInheritedShareRoot ?? currentNode;
  const inheritedSettingsRoot =
    inheritedShareRoot ?? expiredInheritedShareRoot;
  const currentShareActive = currentNode
    ? isActiveShareGrant(currentNode)
    : false;
  const hasActiveShare = currentShareActive || !!inheritedShareRoot;
  const hasConfiguredShare =
    !!currentNode?.public ||
    !!inheritedShareRoot ||
    !!expiredInheritedShareRoot;
  const shareScopeRevision = useMemo(() => shareTreeRevision(tree), [tree]);
  // ── a page in conflict: the ways out (H13) ─────────────────
  // A conflict used to end only in a copy, and until then the page took no
  // save at all. Each way out below ends it in place, on the page, and the
  // page saves again afterwards.

  /** The page as the server holds it now, or null when it cannot be read. */
  const readServerPage = useCallback(async (id: string) => {
    try {
      const response = await apiFetch(`/api/page/${id}`);
      if (!response.ok) return null;
      return loadedPageFromResponse(id, await response.json());
    } catch {
      return null;
    }
  }, []);

  /** The other version wins: it becomes this tab's base and goes into the
   *  live editor in place, and the local text is let go of, draft and latch
   *  together, because the writer chose that. What the writer chose to let
   *  go of is the local text as it stood at the press (`chosenOperation`, the
   *  pending edit then, null for none): text typed while the other version
   *  was being read is newer than the choice, so nothing is taken, the page
   *  stays in conflict and the answer is false. */
  const takeServerBody = useCallback(
    (id: string, latest: LoadedPage, chosenOperation: string | null) => {
      // The keystrokes the editor has not handed over yet count too.
      if (selectedIdRef.current === id) editorFlushRef.current();
      const pending = pendingRef.current?.id === id ? pendingRef.current : null;
      if ((pending?.operationId ?? null) !== chosenOperation) return false;
      // The editor answers before anything is let go of: a refusal remounts
      // it on the body below, and an edit it still held is newer text.
      let remount = false;
      if (selectedIdRef.current === id) {
        const applied = applyToLiveEditor(id, latest.markdown);
        if (applied === "dirty") return false;
        remount = applied === "refused";
      }
      if (pending) clearDraftOperation(id, pending.operationId);
      try {
        const key = draftStorageKey(id);
        const raw = localStorage.getItem(key);
        if (raw !== null && decodeDraft(raw).conflicted) localStorage.removeItem(key);
      } catch {}
      if (pendingRef.current?.id === id) pendingRef.current = null;
      if (editorDirtyRef.current === id) editorDirtyRef.current = null;
      conflictedPagesRef.current.delete(id);
      revisionsRef.current.set(id, latest.rev);
      baseMarkdownRef.current.set(id, latest.markdown);
      cachePut(latest);
      clearLocalRecoveryUnavailable(id);
      setRecoveryMessage((current) => (current?.id === id ? null : current));
      if (selectedIdRef.current !== id) return true;
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      setPage((current) =>
        current?.id === id
          ? { ...current, markdown: latest.markdown, rev: latest.rev }
          : current,
      );
      if (remount) setEditorEpoch((e) => e + 1);
      setSave("idle");
      return true;
    },
    [applyToLiveEditor, cachePut, clearDraftOperation, clearLocalRecoveryUnavailable],
  );

  const takeTheirs = useCallback(async () => {
    const id = selectedIdRef.current;
    if (
      !id ||
      !conflictedPagesRef.current.has(id) ||
      conflictChoiceRef.current === id ||
      recoveryCopyId === id
    )
      return;
    conflictChoiceRef.current = id;
    setConflictChoice({ id, kind: "theirs" });
    try {
      // The local text the writer lets go of is the text at the press.
      editorFlushRef.current();
      const chosen = pendingRef.current?.id === id ? pendingRef.current.operationId : null;
      const latest = await readServerPage(id);
      if (!conflictedPagesRef.current.has(id)) return;
      if (!latest) {
        setRecoveryMessage({
          id,
          text: "Couldn't read the other version. Your local draft is still safe.",
        });
        return;
      }
      if (!takeServerBody(id, latest, chosen)) {
        setRecoveryMessage({ id, text: NEWER_EDITS_KEPT });
      }
    } finally {
      if (conflictChoiceRef.current === id) conflictChoiceRef.current = null;
      setConflictChoice((current) => (current?.id === id ? null : current));
    }
  }, [readServerPage, recoveryCopyId, takeServerBody]);

  const keepMine = useCallback(async () => {
    const id = selectedIdRef.current;
    if (
      !id ||
      !conflictedPagesRef.current.has(id) ||
      conflictChoiceRef.current === id ||
      recoveryCopyId === id
    )
      return;
    conflictChoiceRef.current = id;
    setConflictChoice({ id, kind: "mine" });
    try {
      // The text visible at the press, not what the deferred serialize last
      // handed over.
      editorFlushRef.current();
      const latest = await readServerPage(id);
      if (!conflictedPagesRef.current.has(id)) return;
      if (!latest) {
        setRecoveryMessage({
          id,
          text: "Couldn't read the other version. Your local draft is still safe.",
        });
        return;
      }
      // Read after the request: an edit typed while it was out is the
      // newest local text, and that is what is kept.
      const pending = pendingRef.current?.id === id ? pendingRef.current : null;
      if (!pending) {
        // Nothing local is left to keep: the draft went with an earlier copy.
        // A key typed during the read is newer text, and the page says so.
        if (!takeServerBody(id, latest, null)) {
          setRecoveryMessage({ id, text: NEWER_EDITS_KEPT });
        }
        return;
      }
      // Mine goes over the version just read: that body becomes the base and
      // its rev the one the save carries. A third write between this read
      // and the save is a conflict again, never overwritten unseen.
      conflictedPagesRef.current.delete(id);
      revisionsRef.current.set(id, latest.rev);
      baseMarkdownRef.current.set(id, latest.markdown);
      cachePut(latest);
      const persisted = persistDraft(
        localStorage,
        draftStorageKey(id),
        pending.md,
        latest.rev,
        pending.operationId,
        Date.now(),
        latest.markdown,
        false,
        draftSourcesForOperation(id, pending.operationId),
      );
      if (persisted) clearLocalRecoveryUnavailable(id);
      else markLocalRecoveryUnavailable(id);
      setRecoveryMessage((current) => (current?.id === id ? null : current));
      if (selectedIdRef.current === id) setSave("saving");
      await doSave(pending.id, pending.md, pending.operationId);
    } finally {
      if (conflictChoiceRef.current === id) conflictChoiceRef.current = null;
      setConflictChoice((current) => (current?.id === id ? null : current));
    }
  }, [
    cachePut,
    clearLocalRecoveryUnavailable,
    doSave,
    markLocalRecoveryUnavailable,
    readServerPage,
    recoveryCopyId,
    takeServerBody,
  ]);

  const saveConflictCopy = useCallback(async () => {
    const sourceId = selectedIdRef.current;
    const sourcePath = sourceId ? findPath(treeRef.current, sourceId) : [];
    const sourceNode = sourcePath.at(-1) ?? null;
    const sourcePage = sourceId ? pageCache.current.get(sourceId) ?? null : null;
    if (
      !sourceId ||
      !conflictedPagesRef.current.has(sourceId) ||
      recoveryCopyId === sourceId ||
      conflictChoiceRef.current === sourceId
    )
      return;
    if (!sourceNode && !sourcePage) {
      setRecoveryMessage({
        id: sourceId,
        text: localRecoveryUnavailableRef.current.has(sourceId)
          ? LOCAL_RECOVERY_UNAVAILABLE
          : "Couldn't read the page details. Your local draft is still safe.",
      });
      return;
    }

    // Milkdown's normal listener is debounced. Serialize synchronously so the
    // recovery copy contains the exact document visible at the click.
    editorFlushRef.current();
    const draft =
      pendingRef.current?.id === sourceId ? pendingRef.current : null;
    if (!draft) {
      setRecoveryMessage({
        id: sourceId,
        text: "Couldn't read the local draft. Reload this page and try again.",
      });
      return;
    }

    setRecoveryCopyId(sourceId);
    setRecoveryMessage((current) => (current?.id === sourceId ? null : current));
    let copyId: string;
    try {
      const title = sourceNode?.title ?? sourcePage?.title ?? "Recovered page";
      const icon = sourceNode?.icon ?? sourcePage?.icon;
      const cover = sourceNode?.cover ?? sourcePage?.cover;
      const createCopy = (parentId: string | null) =>
        apiFetch("/api/page", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            parentId,
            title: `${title} (recovered)`,
            markdown: draft.md,
            ...(icon ? { icon } : {}),
            ...(cover ? { cover } : {}),
          }),
        });
      // A generic page cannot be inserted into an imported collection as a
      // row because it has no typed collectionRow metadata. Recover it next to
      // the collection instead, where it remains visible and editable.
      const collectionParent = sourceNode?.collectionRow
        ? sourcePath.at(-2) ?? null
        : null;
      const requestedParent = collectionParent
        ? collectionParent.parentId
        : sourceNode?.parentId ?? null;
      let response = await createCopy(requestedParent);
      // The source or its parent may disappear between the conflict and the
      // explicit recovery click. A root copy is still safe and discoverable.
      if (response.status === 404 && requestedParent !== null) {
        response = await createCopy(null);
      }
      if (!response.ok) throw new Error(`Recovery copy returned ${response.status}`);
      const created = (await response.json()) as { id?: unknown };
      if (typeof created.id !== "string" || !created.id) {
        throw new Error("Recovery copy response did not include an id");
      }
      copyId = created.id;
    } catch {
      if (selectedIdRef.current === sourceId) setSave("conflict");
      setRecoveryMessage({
        id: sourceId,
        text: localRecoveryUnavailableRef.current.has(sourceId)
          ? LOCAL_RECOVERY_UNAVAILABLE
          : "Couldn't save the copy. Your local draft is still safe.",
      });
      setRecoveryCopyId((current) => (current === sourceId ? null : current));
      return;
    }

    // POST 200 is the durability boundary. Only now may this exact operation's
    // draft be removed. If the user typed during the request, the newer draft
    // remains conflicted and gets its own explicit recovery.
    clearDraftOperation(sourceId, draft.operationId);
    let newerStoredDraft = false;
    try {
      const raw = localStorage.getItem(draftStorageKey(sourceId));
      newerStoredDraft =
        raw !== null && decodeDraft(raw).operationId !== draft.operationId;
    } catch {}
    const newerPendingDraft =
      pendingRef.current?.id === sourceId &&
      pendingRef.current.operationId !== draft.operationId;
    const hasNewerDraft = newerStoredDraft || newerPendingDraft;
    if (hasNewerDraft) {
      setRecoveryMessage((current) => (current?.id === sourceId ? null : current));
      setRecoveryCopyId((current) => (current === sourceId ? null : current));
      await refreshTree().catch(() => {});
      showToast(`Copy saved. ${NEWER_EDITS_KEPT}`);
      return;
    }
    // The copy holds the local text, so the page itself takes the other
    // version and stays open, saving again. The copy is one press away.
    const latest = await readServerPage(sourceId);
    setRecoveryCopyId((current) => (current === sourceId ? null : current));
    await refreshTree().catch(() => {});
    const openCopy = () => select(copyId);
    if (latest && conflictedPagesRef.current.has(sourceId)) {
      if (takeServerBody(sourceId, latest, draft.operationId)) {
        showToast("Draft saved as a copy", { actionLabel: "Open", onAction: openCopy });
      } else {
        // Typed while the other version was read: the copy has the text up
        // to the press, the page keeps the rest and stays in conflict.
        showToast(`Copy saved. ${NEWER_EDITS_KEPT}`, {
          actionLabel: "Open",
          onAction: openCopy,
        });
      }
      return;
    }
    // The other version could not be read: the page leaves the conflict
    // and the copy opens, as it always did. Coming back loads the page anew.
    if (pendingRef.current?.id === sourceId) pendingRef.current = null;
    if (editorDirtyRef.current === sourceId) editorDirtyRef.current = null;
    conflictedPagesRef.current.delete(sourceId);
    clearLocalRecoveryUnavailable(sourceId);
    setRecoveryMessage((current) => (current?.id === sourceId ? null : current));
    if (selectedIdRef.current === sourceId) {
      setSave("saved");
      openCopy();
    }
    showToast("Draft saved as a copy");
  }, [
    clearDraftOperation,
    clearLocalRecoveryUnavailable,
    readServerPage,
    recoveryCopyId,
    refreshTree,
    select,
    showToast,
    takeServerBody,
  ]);
  const editorContextNode = useMemo(
    () =>
      editorContextTargetId
        ? findPath(tree, editorContextTargetId).at(-1) ?? null
        : null,
    [editorContextTargetId, tree],
  );
  const getEditorContextNode = useCallback(() => {
    const id = editorContextTargetRef.current;
    return id ? findPath(treeRef.current, id).at(-1) ?? null : null;
  }, []);

  const adoptPageRefBody = useCallback(
    (
      sourcePageId: string,
      payload: {
        meta?: {
          id?: unknown;
          title?: unknown;
          icon?: string;
          cover?: string;
          stickers?: Sticker[];
        };
        markdown?: unknown;
        rev?: unknown;
      },
    ) => {
      if (
        payload.meta?.id !== sourcePageId ||
        typeof payload.meta.title !== "string" ||
        typeof payload.markdown !== "string" ||
        typeof payload.rev !== "string" ||
        !payload.rev
      ) {
        return false;
      }
      const loaded: LoadedPage = {
        id: sourcePageId,
        title: payload.meta.title,
        icon: payload.meta.icon,
        cover: payload.meta.cover,
        stickers: payload.meta.stickers ?? [],
        markdown: payload.markdown,
        rev: payload.rev,
      };
      revisionsRef.current.set(sourcePageId, payload.rev);
      baseMarkdownRef.current.set(sourcePageId, payload.markdown);
      cachePut(loaded);
      if (selectedIdRef.current === sourcePageId) {
        setPage(loaded);
        setEditorEpoch((epoch) => epoch + 1);
      }
      return true;
    },
    [cachePut],
  );

  const persistAndReadPageRefBody = useCallback(
    async (sourcePageId: string, expectedMarkdown: string) => {
      if (
        (baseMarkdownRef.current.get(sourcePageId) ?? "") !== expectedMarkdown
      ) {
        await saveQueueRef.current.run(sourcePageId, () =>
          saveMarkdown({
            fetcher: apiFetch,
            id: sourcePageId,
            markdown: expectedMarkdown,
            getRevision: () => revisionsRef.current.get(sourcePageId) ?? "",
            setRevision: (revision) =>
              revisionsRef.current.set(sourcePageId, revision),
            getBaseMarkdown: () => baseMarkdownRef.current.get(sourcePageId),
            setBaseMarkdown: (markdown) =>
              baseMarkdownRef.current.set(sourcePageId, markdown),
          }),
        );
      }
      const response = await apiFetch(`/api/page/${sourcePageId}`);
      if (!response.ok) throw new Error(PAGE_REF_READBACK_FAILED);
      const payload = await response.json();
      if (
        payload.markdown !== expectedMarkdown ||
        !adoptPageRefBody(sourcePageId, payload)
      ) {
        throw new Error(PAGE_REF_BODY_CHANGED);
      }
    },
    [adoptPageRefBody],
  );

  const openPageRefRemoveDialog = useCallback(
    (invoker: HTMLElement | null) => {
      const context = editorContextPageRefRef.current;
      const sourcePageId = selectedIdRef.current;
      const source = sourcePageId
        ? findPath(treeRef.current, sourcePageId).at(-1)
        : null;
      const target = context
        ? findPath(treeRef.current, context.id).at(-1)
        : null;
      if (!context || !sourcePageId || !source) return;
      if (blockConflictMutation(sourcePageId)) return;
      if (pageRefRemovalBusyRef.current) {
        showToast("Finish removing the current reference first");
        return;
      }

      editorFlushRef.current();
      const markdown =
        pendingRef.current?.id === sourcePageId
          ? pendingRef.current.md
          : (baseMarkdownRef.current.get(sourcePageId) ?? "");
      const fingerprint = standalonePageRefOccurrences(
        markdown,
        context.id,
        window.location.origin,
      )[context.occurrence];
      if (!fingerprint) {
        showToast("This reference changed. Try again.");
        return;
      }

      invalidateHistoryOpenRequests();
      const owner = startDialogFocus(invoker);
      pageRefRemovalAttemptRef.current = null;
      setPageRefRemoveTarget({
        id: context.id,
        title: target?.title ?? context.label?.trim() ?? context.id,
        sourcePageId,
        sourceTitle: source.title,
        targetMissing: !target,
        occurrence: context.occurrence,
        fingerprint,
        open: true,
        owner,
      });
    },
    [
      blockConflictMutation,
      invalidateHistoryOpenRequests,
      showToast,
      startDialogFocus,
    ],
  );

  const requestEditorPageRefRemoval = useCallback(
    (source: EditorContextPageRef) => {
      editorContextTargetRef.current = source.id;
      setEditorContextTargetId(source.id);
      editorContextPageRefRef.current = source;
      setEditorContextPageRef(source);
      openPageRefRemoveDialog(
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null,
      );
    },
    [openPageRefRemoveDialog],
  );

  const removeConfirmedPageRef = useCallback(async () => {
    const target = pageRefRemoveTarget;
    if (!target || pageRefRemovalBusyRef.current) return;
    pageRefRemovalBusyRef.current = true;
    const attemptKey = `${target.sourcePageId}:${target.id}:${target.occurrence}:${target.fingerprint}`;
    try {
      if (selectedIdRef.current !== target.sourcePageId) {
        throw new Error("The source page changed. Close this dialog and retry.");
      }
      if (blockConflictMutation(target.sourcePageId)) {
        throw new Error(
          "Page changed elsewhere. Close this dialog, review it, and retry.",
        );
      }

      editorFlushRef.current();
      if (!(await flushPendingRef.current())) {
        throw new Error(
          conflictedPagesRef.current.has(target.sourcePageId)
            ? "Page changed elsewhere. Close this dialog, review it, and retry."
            : "Couldn't save your latest text. It is still safe in this tab.",
        );
      }

      const currentMarkdown =
        baseMarkdownRef.current.get(target.sourcePageId) ?? "";
      let attempt =
        pageRefRemovalAttemptRef.current?.key === attemptKey
          ? pageRefRemovalAttemptRef.current
          : null;
      let mappedNotApplied:
        | { receipt: PageRefEffectReceipt; offset: number }
        | null = null;
      if (attempt) {
        const reconciliation = reconcilePageRefEffect(
          attempt.receipt,
          currentMarkdown,
          window.location.origin,
        );
        if (
          reconciliation.state === "applied" &&
          reconciliation.mappedOffset !== undefined
        ) {
          attempt = {
            ...attempt,
            markdown: currentMarkdown,
            restorePoint: {
              ...attempt.restorePoint,
              insertionOffset: reconciliation.mappedOffset,
            },
          };
          pageRefRemovalAttemptRef.current = attempt;
        } else if (
          reconciliation.state === "not-applied" &&
          reconciliation.mappedOffset !== undefined
        ) {
          mappedNotApplied = {
            receipt: attempt.receipt,
            offset: reconciliation.mappedOffset,
          };
          attempt = null;
          pageRefRemovalAttemptRef.current = null;
        } else {
          throw new Error(
            "Couldn't safely verify this removal. Close the dialog and review the page before trying again.",
          );
        }
      }
      if (!attempt) {
        const mappedText = mappedNotApplied?.receipt.text;
        const mappedOffset = mappedNotApplied?.offset;
        const mappedIdentityMatches =
          mappedText !== undefined &&
          mappedOffset !== undefined &&
          mappedText.includes(target.fingerprint) &&
          currentMarkdown.slice(
            mappedOffset,
            mappedOffset + mappedText.length,
          ) === mappedText;
        const removal = mappedNotApplied
          ? mappedIdentityMatches
            ? {
                markdown:
                  currentMarkdown.slice(0, mappedOffset) +
                  currentMarkdown.slice(mappedOffset + mappedText.length),
                removed: true,
                restorePoint: {
                  removedMarkdown: mappedText,
                  insertionOffset: mappedOffset,
                },
              }
            : { markdown: currentMarkdown, removed: false }
          : removeStandalonePageRefOccurrenceWithRestore(
              currentMarkdown,
              target.id,
              target.occurrence,
              target.fingerprint,
            );
        if (!removal.removed || !removal.restorePoint) {
          throw new Error(
            "Page changed elsewhere. Close this dialog, review it, and retry.",
          );
        }
        const canonicalRemoval = canonicalPageMarkdown(removal.markdown);
        const canonicalOffset = mapMarkdownOffset(
          removal.markdown,
          canonicalRemoval,
          removal.restorePoint.insertionOffset,
        );
        if (canonicalOffset === null) {
          throw new Error(
            "The reference position changed. Close this dialog and retry.",
          );
        }
        attempt = {
          key: attemptKey,
          markdown: canonicalRemoval,
          restorePoint: {
            ...removal.restorePoint,
            insertionOffset: canonicalOffset,
          },
          receipt: {
            kind: "remove",
            pageRefId: target.id,
            fingerprint: target.fingerprint,
            beforeMarkdown: currentMarkdown,
            afterMarkdown: canonicalRemoval,
            beforeOffset: removal.restorePoint.insertionOffset,
            afterOffset: canonicalOffset,
            text: removal.restorePoint.removedMarkdown,
          },
        };
        pageRefRemovalAttemptRef.current = attempt;
      }

      await persistAndReadPageRefBody(target.sourcePageId, attempt.markdown);

      const undo: PageRefUndo = {
        sourcePageId: target.sourcePageId,
        targetTitle: target.title,
        mappedMarkdown: attempt.markdown,
        restorePoint: attempt.restorePoint,
        status: "ready",
      };
      pageRefUndoRef.current = undo;
      setPageRefUndo(undo);
      pageRefRemovalAttemptRef.current = null;
    } catch (cause) {
      if (cause instanceof SaveRequestError && cause.status === 409) {
        await reloadCurrent(target.sourcePageId).catch(() => {});
        throw new Error(
          "Page changed elsewhere. Close this dialog, review it, and retry.",
        );
      }
      if (cause instanceof Error && cause.message === PAGE_REF_READBACK_FAILED) {
        throw new Error(
          "Couldn't verify the removal. Retry to check the saved page.",
        );
      }
      if (cause instanceof Error && cause.message === PAGE_REF_BODY_CHANGED) {
        await reloadCurrent(target.sourcePageId).catch(() => {});
        throw new Error(
          "Page changed elsewhere. Close this dialog, review it, and retry.",
        );
      }
      if (cause instanceof Error) throw cause;
      throw new Error("Couldn't remove this reference. Try again.");
    } finally {
      pageRefRemovalBusyRef.current = false;
    }
  }, [
    blockConflictMutation,
    pageRefRemoveTarget,
    persistAndReadPageRefBody,
    reloadCurrent,
  ]);

  const restoreRemovedPageRef = useCallback(async () => {
    const initial = pageRefUndoRef.current;
    if (!initial || initial.status === "restoring") return;
    if (selectedIdRef.current !== initial.sourcePageId) {
      const failed: PageRefUndo = {
        ...initial,
        status: "error",
        error: "Open the source page to restore this reference.",
      };
      pageRefUndoRef.current = failed;
      setPageRefUndo(failed);
      return;
    }
    if (blockConflictMutation(initial.sourcePageId)) {
      const failed: PageRefUndo = {
        ...initial,
        status: "error",
        error: "Page changed elsewhere. Save a copy before retrying.",
      };
      pageRefUndoRef.current = failed;
      setPageRefUndo(failed);
      return;
    }

    // Capture the last accepted editor transaction before the synchronous
    // restoring latch makes every later mutation a no-op.
    editorFlushRef.current();
    const restoring: PageRefUndo = {
      ...initial,
      status: "restoring",
      error: undefined,
    };
    pageRefUndoRef.current = restoring;
    setPageRefUndo(restoring);

    try {
      if (!(await flushPendingRef.current())) {
        throw new Error(
          conflictedPagesRef.current.has(restoring.sourcePageId)
            ? "Page changed elsewhere. Save a copy before retrying."
            : "Couldn't save your latest text. It is still safe in this tab.",
        );
      }

      const currentMarkdown =
        baseMarkdownRef.current.get(restoring.sourcePageId) ?? "";
      let restoreAttempt = restoring.restoreAttempt;
      let expectedMarkdown: string | null = null;
      if (restoreAttempt) {
        const reconciliation = reconcilePageRefEffect(
          restoreAttempt,
          currentMarkdown,
          window.location.origin,
        );
        if (reconciliation.state === "applied") {
          expectedMarkdown = currentMarkdown;
        } else if (reconciliation.state === "not-applied") {
          restoreAttempt = undefined;
          pageRefUndoRef.current = {
            ...restoring,
            restoreAttempt: undefined,
          };
        } else {
          throw new Error(
            "Couldn't safely verify this restore. Review the page before trying again.",
          );
        }
      }
      if (!restoreAttempt) {
        const mappedOffset =
          restoring.restorePoint === null
            ? null
            : mapMarkdownOffset(
                restoring.mappedMarkdown,
                currentMarkdown,
                restoring.restorePoint.insertionOffset,
              );
        if (mappedOffset === null || restoring.restorePoint === null) {
          throw new Error(
            "The original position changed. Review the page and retry.",
          );
        }
        const restored = restoreStandalonePageRefAtOffset(currentMarkdown, {
          ...restoring.restorePoint,
          insertionOffset: mappedOffset,
        });
        if (!restored.restored) {
          throw new Error(
            "The original position changed. Review the page and retry.",
          );
        }
        expectedMarkdown = canonicalPageMarkdown(restored.markdown);
        const canonicalOffset = mapMarkdownOffset(
          restored.markdown,
          expectedMarkdown,
          mappedOffset,
        );
        if (canonicalOffset === null) {
          throw new Error(
            "The original position changed. Review the page and retry.",
          );
        }
        restoreAttempt = {
          kind: "restore",
          beforeMarkdown: currentMarkdown,
          afterMarkdown: expectedMarkdown,
          beforeOffset: mappedOffset,
          afterOffset: canonicalOffset,
          text: restoring.restorePoint.removedMarkdown,
        };
        const attempted: PageRefUndo = {
          ...restoring,
          restoreAttempt,
        };
        pageRefUndoRef.current = attempted;
      }

      if (expectedMarkdown === null) {
        throw new Error(
          "Couldn't safely verify this restore. Review the page before trying again.",
        );
      }
      await persistAndReadPageRefBody(
        restoring.sourcePageId,
        expectedMarkdown,
      );
      pageRefUndoRef.current = null;
      setPageRefUndo(null);
      showToast("Reference restored");
    } catch (cause) {
      const bodyConflict =
        cause instanceof Error && cause.message === PAGE_REF_BODY_CHANGED;
      const saveConflict =
        cause instanceof SaveRequestError && cause.status === 409;
      if (saveConflict || bodyConflict) {
        await reloadCurrent(restoring.sourcePageId).catch(() => {});
      }
      const message =
        cause instanceof Error && cause.message === PAGE_REF_READBACK_FAILED
          ? "Couldn't verify the restore. Retry to check the saved page."
          : cause instanceof Error && cause.message === PAGE_REF_BODY_CHANGED
            ? "Page changed elsewhere. Review the page and retry."
            : cause instanceof Error
              ? cause.message
              : "Couldn't restore this reference. Try again.";
      const failed: PageRefUndo = {
        ...(pageRefUndoRef.current ?? restoring),
        status: "error",
        error: message,
      };
      pageRefUndoRef.current = failed;
      setPageRefUndo(failed);
    }
  }, [
    blockConflictMutation,
    persistAndReadPageRefBody,
    reloadCurrent,
    showToast,
  ]);
  const reduce = useReducedMotion();
  const setPageAppearance = useCallback(
    async (
      patch: Partial<
        Pick<TreeNode, "font" | "smallText" | "fullWidth">
      >,
    ) => {
      const id = selectedIdRef.current;
      if (!id) return;
      const current = findPath(treeRef.current, id).at(-1);
      if (!current) return;
      const expected = Object.fromEntries(
        Object.keys(patch).map((field) => [
          field,
          current[field as keyof TreeNode] ?? null,
        ]),
      );
      const walk = (nodes: TreeNode[]): TreeNode[] =>
        nodes.map((node) => ({
          ...(node.id === id ? { ...node, ...patch } : node),
          children: walk(node.children),
        }));
      setTree((current) => walk(current));
      const ok = await mutate(`/api/page/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...patch, expected }),
      });
      if (ok) await refreshTree().catch(() => {});
    },
    [mutate, refreshTree],
  );
  const ordinaryChildren = useMemo(
    () => currentNode?.children.filter((child) => !child.collectionRow) ?? [],
    [currentNode],
  );
  useEffect(() => {
    curChildrenRef.current = ordinaryChildren;
  }, [ordinaryChildren]);
  const isBoard = currentNode?.view === "board";
  const isCollection = !!currentNode?.collection;
  const parentCollection = currentNode?.collectionRow
    ? path.at(-2)?.collection
    : undefined;
  const sidebarSelectedId = currentNode?.collectionRow
    ? path.at(-2)?.id ?? selectedId
    : selectedId;
  // The editor renders only persisted Markdown. Tree hierarchy never
  // auto-materializes a missing page reference.
  const editorValue = page?.markdown ?? "";
  const pageRefRestorePending =
    pageRefUndo?.status === "restoring" &&
    pageRefUndo.sourcePageId === page?.id;

  // one walk of the tree, memoized — recomputed only when the tree changes, not
  // on every keystroke (setPage used to trigger four full walks of it each)
  const { allPages, pinnedPages, allCategories } = useMemo(() => {
    const all: { id: string; title: string; icon?: string; kind?: "app"; path?: string }[] = [];
    const pinned: { id: string; title: string; icon?: string; kind?: "app" }[] = [];
    const cats = new Set<string>();
    const walk = (nodes: TreeNode[], ancestors: string[] = []) => {
      for (const n of nodes) {
        const lite = { id: n.id, title: n.title, icon: n.icon, kind: n.kind, path: ancestors.join(" / ") };
        all.push(lite);
        if (n.pinned) pinned.push(lite);
        if (n.category) cats.add(n.category);
        walk(n.children, [...ancestors, n.title]);
      }
    };
    walk(tree);
    return {
      allPages: all,
      pinnedPages: pinned,
      allCategories: [...cats].sort(),
    };
  }, [tree]);

  const createFromHub = useCallback(
    async (title: string, idempotencyKey: string): Promise<string | null> => {
      // a captured thought becomes a root page and opens straight away — also
      // when the server says the key already made it (`captureThought`)
      try {
        const id = await captureThought(title, idempotencyKey);
        void refreshTree().catch(() => {});
        select(id);
        return id;
      } catch {
        showToast("Couldn't capture this note. Try again.");
        return null;
      }
    },
    [refreshTree, select, showToast],
  );

  const stickerTimers = useRef(
    new Map<string, ReturnType<typeof setTimeout>>(),
  );
  const stickerSaveQueueRef = useRef(createKeyedQueue());
  const flushStickerDraft = useCallback(
    (id: string): Promise<boolean> =>
      stickerSaveQueueRef.current.run(id, async () => {
        const result = await saveStickerDraft(localStorage, id, apiFetch);
        if (result === "retry") {
          if (selectedIdRef.current === id)
            showToast("Stickers are safe here. Brain will retry.");
          return false;
        }
        if (result === "conflict") {
          if (selectedIdRef.current === id)
            showToast("Stickers changed elsewhere. Your draft is still safe.");
          return false;
        }
        return true;
      }),
    [showToast],
  );
  useEffect(
    () => () => {
      stickerTimers.current.forEach((timer) => clearTimeout(timer));
      stickerTimers.current.clear();
    },
    [],
  );
  const setStickers = useCallback(
    (next: Sticker[]) => {
      const id = selectedIdRef.current;
      if (!id) return;
      const existingDraft = loadStickerDraft(localStorage, id);
      const expected =
        existingDraft?.expected ??
        (page?.id === id ? (page.stickers ?? []) : undefined);
      const operationId = nextSaveOperation();
      if (
        !persistStickerDraft(localStorage, {
          version: 1,
          pageId: id,
          stickers: next,
          expected,
          operationId,
          updatedAt: Date.now(),
        })
      ) {
        showToast("Stickers couldn't be stored on this device.");
        return;
      }
      setPage((current) =>
        current?.id === id ? { ...current, stickers: next } : current,
      );
      const existing = stickerTimers.current.get(id);
      if (existing) clearTimeout(existing);
      const timer = setTimeout(() => {
        stickerTimers.current.delete(id);
        void flushStickerDraft(id);
      }, 500);
      stickerTimers.current.set(id, timer);
    },
    [flushStickerDraft, nextSaveOperation, page, showToast],
  );

  useEffect(() => {
    if (!selectedId) return;
    const id = selectedId;
    const recover = () => {
      const draft = loadStickerDraft(localStorage, id);
      if (!draft) return;
      setPage((current) =>
        current?.id === id
          ? { ...current, stickers: draft.stickers }
          : current,
      );
      void flushStickerDraft(id);
    };
    recover();
    window.addEventListener("online", recover);
    return () => window.removeEventListener("online", recover);
  }, [flushStickerDraft, selectedId]);

  const setView = useCallback(
    async (view: "board" | null) => {
      if (!selectedId) return;
      if (await mutate(`/api/page/${selectedId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ view }),
      }))
        refreshTree();
    },
    [selectedId, mutate, refreshTree],
  );

  const addCard = useCallback(
    async (status: string, title: string) => {
      if (!selectedId || !currentNode) return;
      // the composer sits at the TOP of the column — the card must land there,
      // not at the sibling-append position createPage gives it
      const cols = currentNode.sections?.length
        ? currentNode.sections
        : ["Backlog", "In progress", "Done"];
      const head = currentNode.children.find(
        (c) => (c.status ?? cols[0]) === status,
      );
      const r = await apiFetch("/api/page", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ parentId: selectedId, title, status }),
      });
      if (!r.ok) {
        showToast("Couldn't add this card. Try again.");
        return;
      }
      if (r.ok && head) {
        const meta = (await r.json()) as { id: string };
        if (!(await mutate("/api/move", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: meta.id,
            newParentId: selectedId,
            beforeId: head.id,
          }),
        }))) return;
      }
      void refreshTree().catch(() => {});
    },
    [selectedId, currentNode, mutate, refreshTree, showToast],
  );

  // ── board columns + card tags ─────────────────────────
  const boardColumns = () =>
    currentNode?.sections?.length ? currentNode.sections : ["Backlog", "In progress", "Done"];

  // optimistic tree patch — the board reflects a column op instantly, the
  // network follows, refreshTree reconciles (same pattern as onMove)
  const patchTreeNode = useCallback((id: string, patch: Partial<TreeNode>) => {
    const walk = (nodes: TreeNode[]): TreeNode[] =>
      nodes.map((n) => ({
        ...(n.id === id ? { ...n, ...patch } : n),
        children: walk(n.children),
      }));
    setTree((t) => walk(t));
  }, []);

  // A board drop is optimistic in the UI but one crash-recoverable Store
  // mutation on disk: status and fractional order can never split.
  const onMoveCard = useCallback(
    async (cardId: string, status: string, beforeId: string | null) => {
      if (!selectedId) return;
      patchTreeNode(cardId, { status });
      setTree((t) => applyMove(t, cardId, selectedId, beforeId));
      if (!(await mutate("/api/board", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          operation: "move-card",
          boardId: selectedId,
          cardId,
          status,
          beforeId,
        }),
      }))) return;
      void refreshTree().catch(() => {});
    },
    [selectedId, mutate, patchTreeNode, refreshTree],
  );

  const setColumns = useCallback(
    async (cols: string[]) => {
      if (!selectedId) return false;
      patchTreeNode(selectedId, { sections: cols });
      return mutate(`/api/page/${selectedId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sections: cols }),
      });
    },
    [selectedId, mutate, patchTreeNode],
  );

  const addColumn = useCallback(
    async (name: string) => {
      if (await setColumns([...boardColumns(), name])) refreshTree();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [setColumns, refreshTree],
  );

  const renameColumn = useCallback(
    async (from: string, to: string) => {
      if (!currentNode || !selectedId) return;
      const next = boardColumns().map((c) => (c === from ? to : c));
      const cards = currentNode.children.filter(
        (c) => (c.status ?? boardColumns()[0]) === from,
      );
      // instant: retitle the column and restatus its cards locally
      patchTreeNode(selectedId, { sections: next });
      cards.forEach((c) => patchTreeNode(c.id, { status: to }));
      if (
        await mutate("/api/board", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            operation: "rename-column",
            boardId: selectedId,
            from,
            to,
          }),
        })
      )
        refreshTree();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [currentNode, selectedId, mutate, patchTreeNode, refreshTree],
  );

  const deleteColumn = useCallback(
    async (name: string) => {
      if (!currentNode || !selectedId) return;
      const rest = boardColumns().filter((c) => c !== name);
      const fallback = rest[0] ?? "Backlog";
      const cards = currentNode.children.filter(
        (c) => (c.status ?? boardColumns()[0]) === name,
      );
      // instant: drop the column, move its cards to the fallback locally
      patchTreeNode(selectedId, { sections: rest });
      cards.forEach((c) => patchTreeNode(c.id, { status: fallback }));
      if (
        await mutate("/api/board", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            operation: "delete-column",
            boardId: selectedId,
            name,
            fallback,
          }),
        })
      )
        refreshTree();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [currentNode, selectedId, mutate, patchTreeNode, refreshTree],
  );

  const setTags = useCallback(
    async (cardId: string, tags: string[]) => {
      if (await mutate(`/api/page/${cardId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tags }),
      }))
        refreshTree();
    },
    [mutate, refreshTree],
  );

  // ── Smart Sorting (AI broom) ──────────────────────────
  const patchParentSections = useCallback(
    async (
      targetId: string,
      sections: string[],
      view?: "board" | "sections" | null,
    ) => {
      return mutate(`/api/page/${targetId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sections, ...(view !== undefined ? { view } : {}) }),
      });
    },
    [mutate],
  );

  /** Arms the Smart sort undo window, `ms` from now. */
  const armSmartUndo = useCallback((ms: number) => {
    if (smartUndoTimer.current) clearTimeout(smartUndoTimer.current);
    smartUndoEndsAt.current = Date.now() + ms;
    smartUndoLeftMs.current = ms;
    smartUndoTimer.current = setTimeout(() => {
      smartUndoTimer.current = null;
      setSmartUndoOpen(false);
    }, ms);
  }, []);
  /** Hover holds the way back. The ring pauses under the pointer on its own
   *  `animation-play-state`, so the timer pauses with it or the two disagree
   *  and the pill leaves from under the hand reaching for Undo. */
  const pauseSmartUndo = useCallback(() => {
    if (!smartUndoTimer.current) return;
    clearTimeout(smartUndoTimer.current);
    smartUndoTimer.current = null;
    smartUndoLeftMs.current = Math.max(0, smartUndoEndsAt.current - Date.now());
  }, []);
  const resumeSmartUndo = useCallback(() => {
    if (smartUndoTimer.current || smartUndoLeftMs.current <= 0) return;
    armSmartUndo(smartUndoLeftMs.current);
  }, [armSmartUndo]);

  const runSmartSort = useCallback(async () => {
    if (!selectedId) return;
    const targetId = selectedId;
    if (
      blockConflictMutation(
        targetId,
        "Save a copy before sorting this local draft.",
      )
    )
      return;
    // The heap comes from `ordinaryChildren`, the same set the staleness
    // guard is computed from, so what the reader is shown before the answer
    // and what Apply checks against are one list.
    const pages = curChildrenRef.current;
    const expectedChildren = smartChildSignature(pages);
    smartAbort.current?.abort();
    const request = new AbortController();
    smartAbort.current = request;
    setSmartLoading(true);
    setSmartApplying(false);
    setSmartApplyError(null);
    setSmartSort({
      pageId: targetId,
      childSig: expectedChildren,
      pages,
      result: null,
    });
    try {
      const r = await apiFetch("/api/smart-sort", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ parentId: targetId }),
        signal: request.signal,
      });
      if (!r.ok) throw new Error(String(r.status));
      const result = (await r.json()) as SmartSortResult;
      if (request.signal.aborted) return;
      // The session the answer belongs to may already be gone — cancelled,
      // or replaced by a later run. `selectedIdRef` guards a page switch and
      // does not guard either of those.
      setSmartSort((current) =>
        current && current.pageId === targetId && !current.result
          ? { ...current, result }
          : current,
      );
    } catch {
      // An abort is the reader leaving, not a failure. It says nothing.
      if (request.signal.aborted) return;
      setSmartSort((current) =>
        current?.pageId === targetId && !current.result ? null : current,
      );
      if (selectedIdRef.current === targetId) {
        showToast("Couldn't sort these pages. Try again.");
      }
    } finally {
      // Only the run that is still the current one may put the trigger back:
      // a superseded request clearing the flag would take "Sorting…" off a
      // page head that is still waiting on the newer one.
      if (smartAbort.current === request) {
        smartAbort.current = null;
        setSmartLoading(false);
      }
    }
  }, [blockConflictMutation, selectedId, showToast]);

  // Write the AI grouping as plain markdown into the page body: `## Section`
  // headings + the child pages as links. Result is an ordinary doc the user
  // can freely edit, reorder, or strip headings from — no special view/state.
  const writeBody = useCallback(
    async (
      target: { id: string; rev: string },
      md: string,
    ): Promise<boolean> => {
      if (selectedIdRef.current === target.id) editorFlushRef.current();
      const pending =
        pendingRef.current?.id === target.id ? pendingRef.current : null;
      if (pending && timer.current) {
        clearTimeout(timer.current);
        timer.current = null;
      }
      const pendingSave = pending
        ? doSave(target.id, pending.md, pending.operationId)
        : Promise.resolve(true);
      // Queue immediately, before awaiting the older edit. Any keystroke that
      // happens after Smart Sort was invoked therefore remains newer than it.
      const programmaticSave = doSave(
        target.id,
        md,
        nextSaveOperation(),
        pendingSave,
      );
      const saved = await programmaticSave;
      if (!saved) return false;
      const revision = revisionsRef.current.get(target.id) ?? target.rev;
      if (pendingRef.current?.id === target.id) return false;
      setPage((current) =>
        current?.id === target.id
          ? { ...current, markdown: md, rev: revision }
          : current,
      );
      if (selectedIdRef.current === target.id) {
        setEditorEpoch((e) => e + 1); // force the editor to reload the new body
      }
      return true;
    },
    [doSave, nextSaveOperation],
  );

  const applySmartSort = useCallback(async () => {
    const session = smartSort;
    const p = session?.result;
    if (!session || !p || !currentNode || !page) return;
    if (
      blockConflictMutation(
        page.id,
        "Save a copy before sorting this local draft.",
      )
    )
      return;
    const liveChildSig = smartChildSignature(ordinaryChildren);
    if (session.pageId !== page.id || session.childSig !== liveChildSig) {
      setSmartSort(null);
      showToast("Pages changed — run Smart sort again");
      return;
    }
    const target = page;
    // Milkdown's transaction listener can still be inside its 200 ms window.
    // Serialize it before capturing Undo so the snapshot includes the final
    // keystroke visible when Apply was pressed.
    if (selectedIdRef.current === target.id) editorFlushRef.current();
    const visibleBody =
      pendingRef.current?.id === target.id
        ? pendingRef.current.md
        : target.markdown;
    const visibleRevision = revisionsRef.current.get(target.id) ?? target.rev;
    setSmartApplyError(null);
    setSmartApplying(true);
    smartUndo.current = {
      id: target.id,
      markdown: visibleBody,
      rev: visibleRevision,
    };
    setSmartUndoPageId(target.id);
    // The pages the reader was shown, which the childSig check has just
    // confirmed are still the page's children.
    const byId = new Map(session.pages.map((c) => [c.id, c] as const));
    const blocks: string[] = [];
    for (const section of p.sections) {
      const links = sectionPageIds(p, section)
        .map((id) => byId.get(id))
        .filter((c): c is TreeNode => !!c)
        .map((c) => `[${c.icon ? c.icon + " " : ""}${c.title}](/p/${c.id})`);
      if (links.length) blocks.push(`## ${section}\n\n${links.join("\n\n")}`);
    }
    // lay the sections out in two columns (Notion-style) — split in reading
    // order, left column first. Drops to a single flow for one section.
    let organized: string;
    if (blocks.length >= 2) {
      const mid = Math.ceil(blocks.length / 2);
      const colA = blocks.slice(0, mid).join("\n\n");
      const colB = blocks.slice(mid).join("\n\n");
      organized = `::::cols\n:::col\n${colA}\n:::\n\n:::col\n${colB}\n:::\n::::`;
    } else {
      organized = blocks.join("\n\n");
    }
    // replace the body with the fresh layout (re-running the broom re-organizes,
    // it doesn't stack). Undo restores the prior body verbatim.
    // The dialog is still up. A write that fails says so in its own footer and
    // takes the undo ref back with it: closing first left the reader with a
    // pressed button, an unchanged document, no word, and a way back that
    // pointed at a body nothing had replaced.
    const written = await writeBody(target, organized);
    if (!written) {
      setSmartApplying(false);
      smartUndo.current = null;
      setSmartUndoPageId(null);
      setSmartApplyError("Couldn't save the sorted page. Try again.");
      return;
    }
    // `smartApplying` stays true through the close: it is what puts
    // `data-commit` on the dialog, and the closed-state keyframe reads that
    // attribute at the moment it starts. The next run clears it.
    setSmartSort(null);
    if (selectedIdRef.current === target.id) {
      // The editor has just remounted on the new body (writeBody bumped the
      // epoch in the same batch), so the document assembles from this frame.
      setSortedIn(target.id);
      if (sortedInTimer.current) clearTimeout(sortedInTimer.current);
      sortedInTimer.current = setTimeout(() => setSortedIn(null), SORTED_IN_MS);
    }
    // it's a plain doc now — drop any legacy sections-view state
    await patchParentSections(target.id, [], null);
    await refreshTree();
    if (selectedIdRef.current !== target.id) {
      smartUndo.current = null;
      setSmartUndoPageId(null);
      return;
    }
    // The way back rises after the document has settled, not over the top of
    // it: at the press the eye is on the sections assembling, and a pill in
    // the corner would take it off them.
    if (smartUndoOpenTimer.current) clearTimeout(smartUndoOpenTimer.current);
    smartUndoOpenTimer.current = setTimeout(() => {
      smartUndoOpenTimer.current = null;
      if (selectedIdRef.current !== target.id) return;
      setSmartUndoOpen(true);
      armSmartUndo(SMART_UNDO_MS);
    }, SMART_UNDO_RISE_MS);
  }, [
    smartSort,
    currentNode,
    page,
    ordinaryChildren,
    armSmartUndo,
    blockConflictMutation,
    showToast,
    writeBody,
    patchParentSections,
    refreshTree,
  ]);

  const undoSmartSort = useCallback(async () => {
    const u = smartUndo.current;
    if (!u) return;
    if (selectedIdRef.current !== u.id) {
      smartUndo.current = null;
      setSmartUndoPageId(null);
      setSmartUndoOpen(false);
      return;
    }
    if (await writeBody(u, u.markdown)) {
      smartUndo.current = null;
      setSmartUndoPageId(null);
    }
  }, [writeBody]);

  const setCategory = useCallback(
    async (category: string) => {
      if (!selectedId) return;
      if (await mutate(`/api/page/${selectedId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ category }),
      }))
        refreshTree();
    },
    [selectedId, mutate, refreshTree],
  );

  const readShareScope = useCallback(async (rootId: string) => {
    const response = await apiFetch(`/api/page/${rootId}/share`);
    if (!response.ok) {
      throw new Error(`Share scope request returned ${response.status}`);
    }
    const snapshot: unknown = await response.json();
    if (!isShareScopeSnapshot(snapshot) || snapshot.rootId !== rootId) {
      throw new Error("Invalid share scope read-back");
    }
    return snapshot;
  }, []);

  const updateShareSettings = useCallback(
    async ({
      password,
      expiresAt,
      canEdit,
    }: {
      password?: string | null;
      expiresAt?: string | null;
      canEdit?: boolean;
    }) => {
      if (!selectedId) throw new Error("no page selected");
      const rootId = selectedId;
      const disclosed = await readShareScope(rootId);
      if (!disclosed.public) {
        throw new Error("share settings require an active direct grant");
      }
      const nextCanEdit = canEdit ?? disclosed.shareEdit;

      const response = await apiFetch(`/api/page/${rootId}/share`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled: true,
          expectedScopeToken: disclosed.scopeToken,
          canEdit: nextCanEdit,
          ...(password !== undefined ? { password } : {}),
          ...(expiresAt !== undefined ? { expiresAt } : {}),
        }),
      });
      const payload: unknown = await response.json().catch(() => null);
      if (
        !response.ok ||
        !isShareScopeSnapshot(payload) ||
        payload.rootId !== rootId ||
        !payload.public
      ) {
        throw new Error(`Share settings update returned ${response.status}`);
      }

      // Do not report a settings save until the durable authority can be read
      // independently and matches the requested credential change.
      const readBack = await readShareScope(rootId);
      if (
        !readBack.public ||
        readBack.shareEdit !== nextCanEdit ||
        (password !== undefined && readBack.shareLocked !== !!password) ||
        (expiresAt !== undefined && readBack.shareExpiresAt !== expiresAt)
      ) {
        throw new Error("Share settings read-back mismatch");
      }
      await refreshTree().catch(() => {});
      return readBack;
    },
    [readShareScope, refreshTree, selectedId],
  );

  const onSetShareProtection = useCallback(
    async (input: {
      password?: string | null;
      expiresAt?: string | null;
    }) => {
      await updateShareSettings(input);
      showToast("Link protection updated");
    },
    [showToast, updateShareSettings],
  );

  const onSetShareEditable = useCallback(
    async (canEdit: boolean) => {
      // Either direction rotates shareVersion, so every visitor's cookie dies
      // with the flip. The card cannot say this before the press without
      // asserting it of a card nobody has touched, so it is said here, once
      // the read-back has confirmed the flip landed, and it reads the password
      // off that same authority rather than off the tree.
      const readBack = await updateShareSettings({ canEdit });
      showToast(
        `${canEdit ? "Editing turned on" : "Editing turned off"}. Everyone ` +
          `using the link will need to open it again${
            readBack.shareLocked ? " with the password" : ""
          }.`,
      );
    },
    [showToast, updateShareSettings],
  );

  const onPrepareShare = useCallback(
    async (rootId: string) => readShareScope(rootId),
    [readShareScope],
  );

  const onEnableShare = useCallback(
    async ({
      expectedScopeToken,
      canEdit,
      password,
      expiresAt,
    }: {
      expectedScopeToken: string;
      canEdit: boolean;
      password?: string | null;
      expiresAt?: string | null;
    }): Promise<ShareEnableResult> => {
      if (!currentNode) throw new Error("no page selected");
      const rootId = currentNode.id;
      const response = await apiFetch(`/api/page/${rootId}/share`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled: true,
          expectedScopeToken,
          canEdit,
          password,
          expiresAt,
        }),
      });
      const payload: unknown = await response.json().catch(() => null);
      if (response.status === 409) {
        const snapshot =
          payload &&
          typeof payload === "object" &&
          !Array.isArray(payload) &&
          "snapshot" in payload
            ? (payload as { snapshot: unknown }).snapshot
            : null;
        if (!isShareScopeSnapshot(snapshot) || snapshot.rootId !== rootId) {
          throw new Error("Invalid refreshed share scope");
        }
        return { status: "conflict", snapshot };
      }
      if (
        !response.ok ||
        !isShareScopeSnapshot(payload) ||
        payload.rootId !== rootId
      ) {
        throw new Error(`Share enable returned ${response.status}`);
      }

      // Prove the durable authority visible to later public requests. Success
      // and clipboard effects are forbidden until this separate read-back.
      const readBack = await readShareScope(rootId);
      if (
        !readBack.public ||
        readBack.shareEdit !== !!canEdit ||
        (password !== undefined &&
          readBack.shareLocked !== !!password) ||
        (expiresAt !== undefined &&
          readBack.shareExpiresAt !== expiresAt)
      ) {
        throw new Error("Share enable read-back mismatch");
      }
      await refreshTree().catch(() => {});
      if (
        readBack.public &&
        !isShareGrantExpired(readBack.shareExpiresAt)
      ) {
        try {
          await navigator.clipboard.writeText(
            `${location.origin}/share/${rootId}`,
          );
          showToast("Public link copied");
        } catch {
          showToast("Sharing enabled — copy the link manually");
        }
      } else {
        showToast("Sharing enabled, but the link is expired");
      }
      return { status: "enabled", snapshot: readBack };
    },
    [currentNode, readShareScope, refreshTree, showToast],
  );

  /** Share this page instead of the grants already inside it. The request
   *  carries the disclosure token and nothing else — the fold takes its
   *  settings off the grants it absorbs — and success is still the separate
   *  durable read-back every other share write waits for. */
  const onAbsorbNestedShares = useCallback(
    async ({
      expectedScopeToken,
    }: {
      expectedScopeToken: string;
    }): Promise<ShareEnableResult> => {
      if (!currentNode) throw new Error("no page selected");
      const rootId = currentNode.id;
      const response = await apiFetch(`/api/page/${rootId}/share`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled: true,
          absorbNested: true,
          expectedScopeToken,
        }),
      });
      const payload: unknown = await response.json().catch(() => null);
      if (response.status === 409) {
        const snapshot =
          payload &&
          typeof payload === "object" &&
          !Array.isArray(payload) &&
          "snapshot" in payload
            ? (payload as { snapshot: unknown }).snapshot
            : null;
        if (!isShareScopeSnapshot(snapshot) || snapshot.rootId !== rootId) {
          throw new Error("Invalid refreshed share scope");
        }
        return { status: "conflict", snapshot };
      }
      if (
        !response.ok ||
        !isShareScopeSnapshot(payload) ||
        payload.rootId !== rootId
      ) {
        throw new Error(`Share fold returned ${response.status}`);
      }

      // The fold's whole promise is that the links inside go on working, so
      // the read-back asks whether the root they now hang from is a link that
      // works: public, nothing left overlapping it, and neither locked nor
      // expired — the two gates it clears and the two the enable path reads
      // back the same way. A toast may not say the links work until this has.
      const readBack = await readShareScope(rootId);
      if (
        !readBack.public ||
        readBack.overlappingRoots.length > 0 ||
        readBack.shareLocked ||
        isShareGrantExpired(readBack.shareExpiresAt)
      ) {
        throw new Error("Share fold read-back mismatch");
      }
      await refreshTree().catch(() => {});
      try {
        await navigator.clipboard.writeText(
          `${location.origin}/share/${rootId}`,
        );
        showToast("Public link copied. The links inside it still work.");
      } catch {
        showToast("Shared — copy the link manually. The links inside it still work.");
      }
      return { status: "enabled", snapshot: readBack };
    },
    [currentNode, readShareScope, refreshTree, showToast],
  );

  const revokeShare = useCallback(async (rootId: string) => {
    const response = await apiFetch(`/api/page/${rootId}/share`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: false }),
    });
    const payload: unknown = await response.json().catch(() => null);
    if (
      !response.ok ||
      !isShareScopeSnapshot(payload) ||
      payload.rootId !== rootId
    ) {
      throw new Error(`Share revoke returned ${response.status}`);
    }
    const readBack = await readShareScope(rootId);
    if (readBack.public) throw new Error("Share revoke read-back mismatch");
    await refreshTree().catch(() => {});
    return readBack;
  }, [readShareScope, refreshTree]);

  const onDisableShare = useCallback(async () => {
    if (!currentNode) throw new Error("no page selected");
    const readBack = await revokeShare(currentNode.id);
    showToast(
      inheritedShareRoot
        ? "Own link turned off; parent share remains"
        : expiredInheritedShareRoot
          ? "Own link turned off; parent link is expired"
        : "Sharing turned off",
    );
    return readBack;
  }, [
    currentNode,
    expiredInheritedShareRoot,
    inheritedShareRoot,
    revokeShare,
    showToast,
  ]);

  const copyVerifiedShareLink = useCallback(async (
    rootId: string,
    targetId: string,
  ) => {
    const readBack = await readShareScope(rootId);
    if (
      !readBack.public ||
      isShareGrantExpired(readBack.shareExpiresAt)
    ) {
      throw new Error("Share is not active");
    }
    const url = `${location.origin}/share/${rootId}${
      rootId !== targetId
        ? `?page=${encodeURIComponent(targetId)}`
        : ""
    }`;
    await navigator.clipboard.writeText(url);
    showToast("Link copied");
  }, [readShareScope, showToast]);

  const onCopyShareLink = useCallback(async (rootId: string) => {
    if (!currentNode) throw new Error("no page selected");
    await copyVerifiedShareLink(rootId, currentNode.id);
  }, [copyVerifiedShareLink, currentNode]);

  const createChildPage = useCallback(() => {
    if (currentNode) createPage(currentNode.id);
  }, [createPage, currentNode]);

  const toggleTheme = useCallback(() => {
    const currentTheme = theme === "system" ? resolvedTheme : theme;
    setTheme(currentTheme === "dark" ? "light" : "dark");
  }, [resolvedTheme, setTheme, theme]);

  const exportPdf = useCallback(() => {
    editorFlushRef.current();
    flushPendingRef.current();
    requestAnimationFrame(() => window.print());
  }, []);

  const exportMarkdown = useCallback(async () => {
    if (!currentNode) return;
    editorFlushRef.current();
    if (!(await flushPendingRef.current())) {
      showToast("Couldn't export. Your unsaved draft is safe.");
      return;
    }
    try {
      const response = await fetch(
        `/api/portable/export?id=${encodeURIComponent(currentNode.id)}`,
      );
      if (!response.ok) throw new Error(String(response.status));
      const blob = await response.blob();
      const disposition = response.headers.get("content-disposition") ?? "";
      const fileName =
        /filename="([^"]+)"/.exec(disposition)?.[1] ??
        "brain-page.brain.tar.gz";
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName;
      link.click();
      URL.revokeObjectURL(url);
      showToast("Markdown archive downloaded");
    } catch {
      showToast("Couldn't export this page. Try again.");
    }
  }, [currentNode, showToast]);

  /** Navigate to the settings surface. Without a section it is the front
   *  door: /settings/appearance on desktop, the /settings root list on
   *  mobile. With one (a deep link — Mail reauth, sharing) both go straight
   *  to /settings/<section>. */
  const openSettings = useCallback(
    (section?: SettingsSection, options?: { accountId?: string | null }) => {
      clearSearchHighlightIntent();
      historyOpenRequestRef.current += 1;
      editorFlushRef.current();
      flushPendingRef.current();
      if (paletteOpen) {
        paletteReturnFocusRef.current = null;
        setPaletteOpen(false);
      }
      settingsEnteredInAppRef.current = true;
      settingsDrilledFromRootRef.current = false;
      const mobile = window.matchMedia("(max-width: 767px)").matches;
      const target: SettingsSection | null =
        section === undefined ? (mobile ? null : "appearance") : section;
      const accountId = target === "mail" ? (options?.accountId ?? null) : null;
      setMailSettingsAccountId(accountId);
      dispatchNavigationPresence({
        type: "surface",
        surface: "settings",
        settingsSection: target,
      });
      setSelectedId(null);
      discardSmartSort();
      editorContextTargetRef.current = null;
      setEditorContextTargetId(null);
      editorContextPageRefRef.current = null;
      setEditorContextPageRef(null);
      setMobilePagesOpen(false);
      // A plain push, not pushNavigationEntry: Settings opened out of the
      // Pages sheet stacks ON TOP of the sheet's entry, so Back lands on it
      // and the sheet comes back. That used to be a ref and a hand-rolled
      // restore.
      window.history.pushState(
        {},
        "",
        settingsPath(target) +
          (accountId ? `?account=${encodeURIComponent(accountId)}` : ""),
      );
    },
    [clearSearchHighlightIntent, discardSmartSort, paletteOpen, setSelectedId],
  );

  /** A section change inside the surface. The mobile root list drills down
   *  with a real history entry (Back returns to the list); a desktop change
   *  rewrites in place (Back leaves settings in one step). */
  const selectSettingsSection = useCallback(
    (section: SettingsSection) => {
      setMailSettingsAccountId(null);
      const fromRoot = settingsSection === null;
      dispatchNavigationPresence({
        type: "surface",
        surface: "settings",
        settingsSection: section,
      });
      if (fromRoot) {
        settingsDrilledFromRootRef.current = true;
        window.history.pushState({}, "", settingsPath(section));
      } else {
        window.history.replaceState({}, "", settingsPath(section));
      }
    },
    [settingsSection],
  );

  /** Leave the settings surface: history.back() restores the page the user
   *  came from (instant from the cache); a cold /settings load goes home. */
  const exitSettings = useCallback(() => {
    if (settingsEnteredInAppRef.current) {
      window.history.back();
      return;
    }
    goHome();
    window.requestAnimationFrame(() => {
      const trigger = Array.from(
        document.querySelectorAll<HTMLButtonElement>(
          '[data-settings-trigger="desktop"]',
        ),
      ).find(isVisibleFocusTarget);
      const target = trigger ?? mainRef.current;
      if (isVisibleFocusTarget(target)) target.focus({ preventScroll: true });
    });
  }, [goHome]);

  /** The mobile Back of a settings screen: a drilled section pops back to
   *  the root list, a deep-linked section rewrites to the list in place,
   *  and the root exits the surface. */
  const settingsBack = useCallback(() => {
    if (settingsSection !== null && window.matchMedia("(max-width: 767px)").matches) {
      if (settingsDrilledFromRootRef.current) {
        settingsDrilledFromRootRef.current = false;
        window.history.back();
        return;
      }
      setMailSettingsAccountId(null);
      dispatchNavigationPresence({
        type: "surface",
        surface: "settings",
        settingsSection: null,
      });
      window.history.replaceState({}, "", settingsPath(null));
      return;
    }
    exitSettings();
  }, [exitSettings, settingsSection]);

  // Esc leaves settings (desktop) or steps back one screen (mobile) — unless
  // an overlay owns the key, or the user is typing in a field.
  useEffect(() => {
    if (!settingsActive) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (paletteOpen || trashOpen || shortcutsOpen) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.closest("input, textarea, select, [contenteditable]") ||
          target.closest('[role="dialog"], [role="menu"], [role="listbox"]'))
      ) {
        return;
      }
      if (
        document.querySelector(
          '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]',
        )
      ) {
        return;
      }
      event.preventDefault();
      if (window.matchMedia("(max-width: 767px)").matches) {
        settingsBack();
      } else {
        exitSettings();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    exitSettings,
    paletteOpen,
    settingsActive,
    settingsBack,
    shortcutsOpen,
    trashOpen,
  ]);

  /** Focus the tab that is current once a layer has gone. The bar the reader
   *  pressed lived inside that layer's focus scope, so its node leaves with
   *  it; the replacement arrives within a few frames. */
  const focusCurrentMobileTab = useCallback(() => {
    let attemptsLeft = 24;
    const attempt = () => {
      const tab = Array.from(
        document.querySelectorAll<HTMLButtonElement>(
          '[data-mobile-tab][aria-current="page"]',
        ),
      ).find(isVisibleFocusTarget);
      if (tab) {
        tab.focus({ preventScroll: true });
        return;
      }
      attemptsLeft -= 1;
      if (attemptsLeft > 0) window.requestAnimationFrame(attempt);
    };
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(attempt);
    });
  }, []);

  /** Leave Search or Pages without navigating. The canvas underneath is still
   *  mounted, so this is the whole move, and the entry the layer pushed is
   *  spent here the way the phone's own Back gesture spends it. */
  const leaveMobileOverlay = useCallback(() => {
    paletteReturnFocusRef.current = null;
    setPaletteOpen(false);
    setMobilePagesOpen(false);
    if (currentOverlayEntry()) window.history.back();
    focusCurrentMobileTab();
  }, [focusCurrentMobileTab]);

  const closePaletteForNavigation = useCallback(() => {
    // Mobile tab changes own their destination focus. Skip the palette's
    // generic Search-trigger restore so it cannot steal focus later.
    paletteReturnFocusRef.current = null;
    setPaletteOpen(false);
  }, []);

  const focusMobileHomeAfterTransition = useCallback(() => {
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        const homeTab = Array.from(
          document.querySelectorAll<HTMLButtonElement>(
            '[data-mobile-tab="home"]',
          ),
        ).find(isVisibleFocusTarget);
        const target = homeTab ?? mainRef.current;
        if (isVisibleFocusTarget(target)) {
          target.focus({ preventScroll: true });
        }
      });
    });
  }, []);

  const openMobilePages = useCallback((invoker: HTMLElement) => {
    if (invoker instanceof HTMLButtonElement) mobilePagesTabRef.current = invoker;
    if (paletteOpen) closePaletteForNavigation();
    pushOverlayEntry("pages");
    setMobilePagesOpen(true);
  }, [closePaletteForNavigation, paletteOpen]);

  const mobileSearchOpen = paletteOpen && mobileViewport;
  // A surface that owns the whole window. Pages and the phone's search did
  // this below md; the mail sheets (the composer, an attachment viewer) do it
  // on every width. While one is up the canvas is inert and out of the
  // accessibility tree and the tab bar leaves (unmounted under Pages and
  // search, which draw their own; hidden on its 200ms under a sheet), because
  // what is under a sheet that takes the window is not a place.
  const blockingSurfaceOpen = mobilePagesOpen || mobileSearchOpen || mailSheetOpen;
  // The sidebar is translated off-canvas on mobile (Pages is its own view)
  // and in desktop focus mode. Off-screen must also mean out of the tab order
  // and the accessibility tree, or Tab walks into invisible controls. That is
  // all it does now — it used to carry a second job, telling mail whether the
  // rail was on screen to own account and folder navigation, and mail's head
  // read it. Mail's navigation has one owner in its own column at every width,
  // so the sidebar has nothing left to say about it.
  //
  // The compose sheet is not in this list on purpose: it covers the sidebar
  // rather than replacing it, so folding the panel away under the sheet would
  // play a slide nobody sees and then a slide back as the sheet leaves. The
  // sidebar goes inert with the whole shell root instead (below).
  const sidebarOffCanvas =
    mobileViewport || focusMode || mobilePagesOpen || mobileSearchOpen;

  const mobileTabBarHidden =
    taskDialogOpen ||
    mobileKeyboardOpen ||
    settingsActive ||
    trashOpen ||
    historyOpen ||
    !!renameTarget ||
    !!moveTarget ||
    !!smartSort;

  const mobileTabBarProps = {
    modules,
    // Home owns the whole notes surface, hub and open page both. It used to
    // exclude an open page, which left the place the reader spends the day in
    // none of the five slots — and that is why each sheet had to draw a way
    // back of its own.
    homeActive: surface === "notes" && !mobilePagesOpen && !mobileSearchOpen,
    searchActive: mobileSearchOpen,
    tasksActive: tasksOpen && !mobilePagesOpen && !mobileSearchOpen,
    onTasks: () => {
      if (paletteOpen) closePaletteForNavigation();
      openTasks();
    },
    pagesActive: mobilePagesOpen,
    mailActive: mailOpen && !mobilePagesOpen && !mobileSearchOpen,
    hidden: mobileTabBarHidden,
    searchRef: mobileSearchTabRef,
    pagesRef: mobilePagesTabRef,
    onHome: () => {
      // A layer over the notes surface leaves the page or the hub mounted
      // underneath, so closing it is the whole move.
      if ((mobilePagesOpen || mobileSearchOpen) && surface === "notes") {
        leaveMobileOverlay();
        return;
      }
      if (paletteOpen) closePaletteForNavigation();
      // Not current: return to the page that was open on this surface. Tapped
      // again on that page, Home pops to the hub, the way a phone's own tab
      // bar does.
      if (surface !== "notes") {
        const lastOpened = lastOpenedPageId();
        if (lastOpened) {
          select(lastOpened);
          return;
        }
      }
      goHome();
      if (mobileViewport) focusMobileHomeAfterTransition();
    },
    onSearch: openPalette,
    onNew: (template: Template) => {
      if (paletteOpen) closePaletteForNavigation();
      setMobilePagesOpen(false);
      void runOverlayNavigation(() => createPage(null, template));
    },
    onNewTask: () => {
      if (paletteOpen) closePaletteForNavigation();
      setMobilePagesOpen(false);
      newTask();
    },
    onNewMessage: () => {
      if (paletteOpen) closePaletteForNavigation();
      setMobilePagesOpen(false);
      newMessage();
    },
    onPages: openMobilePages,
    onMail: () => {
      if (paletteOpen) closePaletteForNavigation();
      openMail();
    },
  };

  const commandPalette = (
    <CommandPalette
      open={paletteOpen}
      onOpenChange={onPaletteOpenChange}
      tree={tree}
      onSelect={(selection: CommandPaletteSelection) => {
        if (selection.kind === "mail") {
          // The same door the notification centre uses: the ids go into the
          // latch, Mail mounts and answers them when its list is in. The
          // mailbox rides along, because the search read the account's widest
          // one and the letter may not be in Inbox.
          requestOpenThread(
            selection.accountId,
            selection.threadId,
            selection.mailboxId,
          );
          openMail();
          return;
        }
        if (selection.kind === "task") {
          // A task row is a `/tasks?task=<id>` href, and openNotification
          // already knows the three steps that make the surface find it.
          openNotification(`/tasks?task=${encodeURIComponent(selection.id)}`);
          return;
        }
        if (selection.kind === "text" && !selection.target) {
          select(selection.id);
          showToast("That search match changed. Opened the page instead.");
          return;
        }
        select(
          selection.id,
          selection.kind === "text"
            ? (selection.target ?? undefined)
            : undefined,
        );
      }}
      hasCurrent={!!currentNode && !isCollection}
      recentIds={recentIds}
      onNewPage={() => runOverlayNavigation(() => createPage(null))}
      onNewChild={() => void runOverlayNavigation(createChildPage)}
      onToday={() => void runOverlayNavigation(() => openDailyPage())}
      onHome={goHome}
      // Every one of these rows is built inside an `if (onX)` in the palette,
      // so a module that is off simply has no row to reach.
      onOpenMail={modules.mail ? openMail : undefined}
      onOpenTasks={modules.tasks ? openTasks : undefined}
      onNewTask={modules.tasks ? newTask : undefined}
      onNewMessage={modules.mail ? newMessage : undefined}
      // The Mail and Tasks groups follow the same switches: a module that is
      // off has no group and the palette asks its route for nothing.
      searchMail={modules.mail}
      tasks={modules.tasks ? taskRecords.tasks : undefined}
      today={taskRecords.day?.today}
      onOpenTrash={() => setTrashOpen(true)}
      onOpenSettings={openSettings}
      onToggleTheme={toggleTheme}
      mobile={mobileViewport}
      mobileFooter={<MobileTabBar {...mobileTabBarProps} />}
    />
  );

  // Shared by the mobile and desktop header rows; a plain object, rebuilt
  // every render like the JSX props it replaces.
  const topbarProps: Omit<ShellTopbarProps, "variant"> = {
    currentNode,
    path,
    surface,
    settingsSection,
    onSelectSettingsSection: selectSettingsSection,
    isBoard,
    isCollection,
    activeShareRoot,
    inheritedShareRoot,
    expiredInheritedShareRoot,
    inheritedSettingsRoot,
    hasActiveShare,
    hasConfiguredShare,
    shareScopeRevision,
    onSelect: select,
    onPrepareShare,
    onEnableShare,
    onAbsorbNestedShares,
    onDisableShare,
    onCopyShareLink,
    onSetShareProtection,
    onSetShareEditable,
    onOpenSharingSettings: () => openSettings("sharing"),
    onSetPageAppearance: setPageAppearance,
    onTogglePin,
    onCopyPageLink: copyPageLink,
    onDuplicate,
    onDialogIntent: invalidateHistoryOpenRequests,
    onOpenMoveDialog: openMoveDialog,
    onExportPdf: exportPdf,
    onExportMarkdown: exportMarkdown,
    onOpenHistory: openHistory,
    onRequestDelete: requestDelete,
  };

  // Right-click page menu over the editor. Plain closures rebuilt every
  // render, like the JSX props they replace: each resolves its target from
  // the refs at click time and runs the conflict guard first.
  const editorContextMenu: PageMenuHandlers = {
    pinned: editorContextNode?.pinned,
    canAddChild:
      save !== "conflict" &&
      !!editorContextNode &&
      !editorContextNode.collection,
    onAddChild: () => {
      if (blockConflictMutation(selectedIdRef.current)) return;
      const target = getEditorContextNode();
      if (target && !target.collection) void createPage(target.id);
    },
    onRename: (invoker) => {
      if (blockConflictMutation(selectedIdRef.current)) return;
      const target = getEditorContextNode();
      if (target)
        openRenameDialog(target.id, target.title, invoker);
    },
    onCopyLink: () => {
      const target = getEditorContextNode();
      if (target) void copyPageLink(target.id);
    },
    onDuplicate: () => {
      if (blockConflictMutation(selectedIdRef.current)) return;
      const target = getEditorContextNode();
      if (target) void onDuplicate(target.id);
    },
    onDialogIntent: invalidateHistoryOpenRequests,
    onMoveRequest: (invoker) => {
      if (blockConflictMutation(selectedIdRef.current)) return;
      const target = getEditorContextNode();
      if (target)
        openMoveDialog(target.id, target.title, invoker);
    },
    onTogglePin: () => {
      if (blockConflictMutation(selectedIdRef.current)) return;
      const target = getEditorContextNode();
      if (target) void onTogglePin(target.id, !target.pinned);
    },
    deleteLabel: editorContextPageRef ? "Remove reference" : undefined,
    deleteReturnsFocus: !!editorContextPageRef,
    onDelete: (invoker) => {
      if (blockConflictMutation(selectedIdRef.current)) return;
      if (editorContextPageRefRef.current) {
        openPageRefRemoveDialog(invoker);
        return;
      }
      const target = getEditorContextNode();
      if (target) requestDelete(target.id, target.title);
    },
  };

  const onEditorContextMenuCapture = (event: MouseEvent<HTMLDivElement>) => {
    const anchor = (event.target as Element).closest(
      "a[data-page-ref]",
    );
    const id = anchor?.getAttribute("data-page-ref") ?? null;
    if (!id) {
      editorContextPageRefRef.current = null;
      setEditorContextPageRef(null);
      event.stopPropagation();
      return;
    }
    const editor = anchor?.closest<HTMLElement>(".ProseMirror") ?? null;
    let standalone: EditorContextPageRef | null = null;
    if (editor) {
      // The row menu removes one exact reference, so it has to number the rows
      // the same way the drag does — every lane, document order.
      const occurrence = standalonePageRefAnchors(editor)
        .filter((candidate) => candidate.dataset.pageRef === id)
        .indexOf(anchor as HTMLElement);
      if (occurrence >= 0) {
        standalone = {
          id,
          occurrence,
          label: anchor?.textContent?.trim() || id,
        };
      }
    }
    editorContextTargetRef.current = id;
    setEditorContextTargetId(id);
    editorContextPageRefRef.current = standalone;
    setEditorContextPageRef(standalone);
  };

  const onEditorDirty = (pageId: string) => {
    if (searchHighlight?.pageId === pageId) {
      clearSearchHighlightIntent();
    }
    const undo = pageRefUndoRef.current;
    if (
      undo?.sourcePageId !== pageId ||
      undo.status !== "restoring"
    ) {
      editorDirtyRef.current = pageId;
      // The keystroke is what makes the page unsaved; the serialize that
      // hands over its Markdown follows up to a second later
      // (components/editor/deferred-serialize.ts), and `onChange` says
      // "saving" again then. A page in conflict stays in conflict.
      if (
        selectedIdRef.current === pageId &&
        !conflictedPagesRef.current.has(pageId)
      ) {
        setSave("saving");
      }
    }
  };

  const onEditorSerialized = (pageId: string) => {
    if (
      editorDirtyRef.current === pageId &&
      pendingRef.current?.id !== pageId
    ) {
      editorDirtyRef.current = null;
    }
  };

  return (
    <motion.div
      className="brain-shell flex h-dvh overflow-hidden"
      data-sidebar-collapsed={focusMode && sidebarCollapsed ? "" : undefined}
      // A mail sheet is a portal at the body, so the whole shell, the
      // sidebar and the pills included, is what stands under it. `<main>`
      // alone carried this for the phone's surfaces because their tab bar
      // still had to be reachable; the sheet takes the bar with it.
      aria-hidden={mailSheetOpen || undefined}
      inert={mailSheetOpen || undefined}
      // And it recedes: scale .98 at half opacity over the page duration as
      // the sheet fades in over it, back the same way as the sheet leaves.
      // Reduced motion leaves the shell exactly where it is. At rest framer
      // writes `transform: none`, so nothing fixed inside the shell changes
      // its containing block while no sheet is up.
      initial={false}
      animate={
        mailSheetOpen && !reduce ? { scale: 0.98, opacity: 0.5 } : { scale: 1, opacity: 1 }
      }
      transition={reduce ? { duration: 0 } : { duration: DUR.page, ease: EASE_OUT }}
    >
      {/* the paper and the static edge tints the glass refracts — on the
          shell, which never scrolls; the scroller above it is transparent */}
      <Background />
      <ShellSidebar
        tree={tree}
        modules={modules}
        selectedId={selectedId}
        sidebarSelectedId={sidebarSelectedId}
        expanded={expanded}
        focusMode={focusMode}
        offCanvas={sidebarOffCanvas}
        surface={surface}
        settingsSection={settingsSection}
        onSelectSettingsSection={selectSettingsSection}
        pinnedPages={pinnedPages}
        onGoHome={goHome}
        onCloseSettings={exitSettings}
        onOpenPalette={openPalette}
        onCreatePage={createPage}
        onOpenDailyPage={openDailyPage}
        onOpenMail={openMail}
        onOpenTasks={openTasks}
        onNewTask={newTask}
        onNewMessage={newMessage}
        onNavigateNotification={openNotification}
        notificationRefreshToken={notificationRevision}
        tasksOpenTodayCount={tasksOpenToday}
        onSelect={select}
        onToggleExpand={toggleExpand}
        onDelete={requestDelete}
        onRename={openRenameDialog}
        onCopyLink={onTreeCopyLink}
        onDuplicate={onDuplicate}
        onDialogIntent={invalidateHistoryOpenRequests}
        onMoveRequest={onTreeMoveRequest}
        onTogglePin={onTogglePin}
        onMove={onMove}
        onReparentPageRef={onReparentPageRef}
        onPrefetch={prefetchPage}
        onOpenSettings={openSettings}
        onOpenTrash={() => setTrashOpen(true)}
        onCollapsed={() => setSidebarCollapsed(true)}
      />

      <main
        ref={mainRef}
        tabIndex={-1}
        data-dialog-focus-fallback
        aria-hidden={blockingSurfaceOpen || undefined}
        inert={blockingSurfaceOpen || undefined}
        className="brain-main flex min-w-0 flex-1 flex-col outline-none"
      >
        {focusMode && (
          /* a thin chip, quiet until hovered */
          <button
            type="button"
            onClick={() => setFocusMode(false)}
            title={exitFocusTitle}
            className="brain-focus-exit mat-thin text-control"
          >
            <Kbd>{"⌘\\"}</Kbd>
            <span>Exit focus</span>
          </button>
        )}
        <ShellTopbar variant="mobile" {...topbarProps} />
        <ShellTopbar variant="desktop" {...topbarProps} />

        <div className="brain-page-scroll flex-1 overflow-y-auto overflow-x-clip">
          {/* initial={false}: the first canvas (hub, or an SSR-seeded page)
              paints at once instead of fading in behind hydration. The
              leaving canvas goes inert as its exit starts (canvas-presence) */}
          <AnimatePresence mode="wait" initial={false}>
            <CanvasPresence
              key={canvasPresenceKey({
                selectedId,
                surface,
                settingsSection,
                // carried, and deliberately not part of the identity: Inbox
                // to Today moves rows inside the surface
                tasksList,
                epoch: navigationPresenceEpoch,
              })}
              {...(reduce ? pageFade : pageTransition)}
              className={
                mailOpen || settingsActive || tasksOpen
                  ? "min-h-full"
                  : selectedId
                    ? // `min-h-full` for the reason the three surfaces above
                      // take it: the wrapper is at least as tall as the
                      // scroller, which is as tall as the window. An app page
                      // then becomes a column, because that is the only way
                      // the height reaches its canvas — `min-height` never
                      // makes a box's height definite, so a canvas asking for
                      // 100% of this wrapper is handed nothing and its frame
                      // stands at its floor. The tail is the document's:
                      // 160px of paper under the last line, where a click
                      // starts a new paragraph. An app has no last line, so
                      // under one that padding is only paper to scroll past.
                      `brain-page-frame relative min-h-full${
                        currentNode?.kind === "app" ? " flex flex-col" : " pb-40"
                      }`
                    : undefined
              }
            >
            {modules.tasks && tasksOpen ? (
              <TasksSurface
                list={tasksList}
                onSelectList={selectTasksList}
                onToast={showToast}
                refreshToken={taskSurfaceRevision}
                captureRequest={taskCaptureRequest}
                onCaptureHandled={taskCaptureHandled}
                pageTitleOf={pageTitleOf}
                pages={allPages}
                onDialogOpenChange={setTaskDialogOpen}
                onOpenPage={(pageId) => select(pageId)}
              />
            ) : modules.mail && mailOpen ? (
              <MailSurface
                onOpenSettings={(invoker, accountId) =>
                  openSettings("mail", { accountId })
                }
                onToast={showToast}
                onSheetOpenChange={setMailSheetOpen}
                refreshToken={mailSurfaceRevision}
              />
            ) : settingsActive ? (
              <SettingsSurface
                section={settingsSection}
                modules={modules}
                tree={tree}
                mailAccountId={mailSettingsAccountId}
                onSelectSection={selectSettingsSection}
                onBack={settingsBack}
                onOpenMail={openMail}
                onMailAccountStatusChange={updateMailConfiguredFromSettings}
                onUnshare={async (id) => {
                  await revokeShare(id);
                  showToast("Sharing is off");
                }}
                onCopyShareLink={(id) => copyVerifiedShareLink(id, id)}
                onToast={showToast}
              />
            ) : selectedId && currentNode?.kind === "app" ? (
              <AppCanvas
                node={currentNode}
                liveTree={liveTree}
                onOpenPage={select}
                onToast={showToast}
              />
            ) : selectedId ? (
              <NotesCanvasBody
                ready={!!page && page.id === selectedId}
                sortedIn={!!selectedId && sortedIn === selectedId}
                fallback={
                  pageLoadError?.id === selectedId ? (
                    <motion.div
                      key="load-error"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0, transition: { duration: DUR.exit } }}
                      transition={{ duration: DUR.base }}
                      className="brain-page-top mx-auto flex max-w-[720px] flex-col items-center px-5 md:px-6"
                    >
                      <Empty
                        icon="cloud-cross-linear"
                        title={"Couldn't load this page"}
                        hint={
                          pageLoadError.status === 404
                            ? "It may have been deleted or moved"
                            : "The server didn't respond. It may be restarting"
                        }
                      />
                      <Button
                        variant="ghost"
                        onClick={retryPageLoad}
                        className="mt-4 border border-line"
                      >
                        Try again
                      </Button>
                    </motion.div>
                  ) : (
                    <motion.div
                      key="skeleton"
                      initial={{ opacity: 0 }}
                      // anti-flash delay belongs to the enter only — the exit
                      // must not inherit it or the resolved page waits behind
                      // a stale skeleton. Absolute so the exiting skeleton
                      // never pushes the arriving body down.
                      animate={{
                        opacity: 1,
                        transition: { delay: DUR.fast, duration: DUR.base },
                      }}
                      exit={{ opacity: 0, transition: { duration: DUR.exit } }}
                      className="pointer-events-none absolute inset-x-0 top-0"
                    >
                      <div className="brain-page-top mx-auto max-w-[720px] px-5 md:px-6">
                        {/* skeleton mirrors the real layout: a cover plate (so
                            the title doesn't jump down when a covered page
                            resolves), then a title line + paragraph lines */}
                        {currentNode?.cover && (
                          <>
                            {/* The banner itself cannot mount until GET
                                /api/page resolves, but the tree already holds
                                the cover URL here. Preloading it starts the
                                download at navigation instead of one round
                                trip later. Gradient covers are CSS, so they
                                have nothing to fetch. */}
                            {!COVER_GRADIENTS[currentNode.cover] && (
                              <link
                                rel="preload"
                                as="image"
                                href={currentNode.cover}
                                fetchPriority="high"
                              />
                            )}
                            <Skeleton className="-mx-5 mb-6 h-[180px] rounded-none md:-mx-6 md:h-[220px]" />
                          </>
                        )}
                        <Skeleton className="h-9 w-1/2 md:h-10" />
                        <div className="mt-6 space-y-3">
                          <Skeleton className="h-4 w-full" />
                          <Skeleton className="h-4 w-5/6" />
                          <Skeleton className="h-4 w-2/3" />
                        </div>
                      </div>
                    </motion.div>
                  )
                }
              >
              {page && page.id === selectedId && (
              <>
                <PageCover
                  cover={page.cover}
                  reduceMotion={reduce}
                  onSetCover={setCover}
                  onUpload={uploadCover}
                />
                <article
                  data-page-font={currentNode?.font}
                  data-small-text={currentNode?.smallText ? "true" : undefined}
                  data-full-width={currentNode?.fullWidth ? "true" : undefined}
                  style={
                    {
                      "--brain-print-sticker-bottom": `${stickerPrintCanvasHeight(page.stickers)}px`,
                    } as CSSProperties
                  }
                  className={`relative px-5 md:px-6 ${
                    page.cover ? "-mt-9 pt-0" : "brain-page-top"
                  } ${
                    isBoard || isCollection
                      ? "w-full"
                      : currentNode?.fullWidth
                        ? "brain-page-article mx-auto w-full max-w-[1440px] md:px-10"
                        : "brain-page-article mx-auto max-w-[720px]"
                  }`}
                >
                {!isBoard && !isCollection && (
                  <StickersLayer stickers={page.stickers} onChange={setStickers} />
                )}
                <PageHead
                  page={page}
                  currentNode={currentNode}
                  save={save}
                  localRecoveryUnavailable={localRecoveryUnavailable}
                  isBoard={isBoard}
                  isCollection={isCollection}
                  parentCollection={parentCollection}
                  categorySuggestions={allCategories}
                  canAddTags={path.at(-2)?.view === "board"}
                  focusTitleId={focusTitleId}
                  smartSortLoading={smartLoading}
                  onSetIcon={setIcon}
                  onCommitTitle={commitTitle}
                  onTitleFocused={() => setFocusTitleId(null)}
                  onSetCategory={setCategory}
                  onSetTags={setTags}
                  onSetCover={setCover}
                  onUploadCover={uploadCover}
                  onSetView={setView}
                  onRunSmartSort={runSmartSort}
                  onSetStickers={setStickers}
                />

                <PageBody
                  page={page}
                  tasksEnabled={modules.tasks}
                  currentNode={currentNode}
                  isBoard={isBoard}
                  isCollection={isCollection}
                  onSelect={select}
                  onMoveCard={onMoveCard}
                  onAddCard={addCard}
                  onAddColumn={addColumn}
                  onRenameColumn={renameColumn}
                  onDeleteColumn={deleteColumn}
                  onSetTags={setTags}
                  contextMenu={editorContextMenu}
                  onEditorContextMenuCapture={onEditorContextMenuCapture}
                  editorEpoch={editorEpoch}
                  nestingEditor={nestingEditor}
                  pageRefRestorePending={pageRefRestorePending}
                  editorValue={editorValue}
                  onChange={onChange}
                  onEditorDirty={onEditorDirty}
                  onEditorSerialized={onEditorSerialized}
                  registerFlush={registerEditorFlush}
                  registerExternalWrite={registerEditorExternalWrite}
                  pages={allPages}
                  searchHighlight={searchHighlight}
                  onSearchHighlightStatus={onSearchHighlightStatus}
                  onReparentPageRef={onReparentPageRef}
                  onRequestRemovePageRef={requestEditorPageRefRemoval}
                  onCreatePageAtCursor={createPageFromSlash}
                />
                </article>
              </>
              )}
              </NotesCanvasBody>
            ) : (
              <Hub
                tree={tree}
                onSelect={select}
                onCreate={createFromHub}
                // The same token the sidebar count and the Tasks surface
                // subscribe with, so the three are one request and one
                // optimistic commit rather than three answers to one question.
                taskRefreshToken={taskSurfaceRevision}
                homeRefreshToken={homeRevision}
                onOpenTasks={modules.tasks ? openTasks : undefined}
                onOpenMail={modules.mail ? openMail : undefined}
                taskCaptureEnabled={modules.tasks}
                onToast={showToast}
                pageTitleOf={pageTitleOf}
              />
            )}
            </CanvasPresence>
          </AnimatePresence>
        </div>
      </main>

      <MobilePagesView
        open={mobilePagesOpen}
        tree={tree}
        selectedId={selectedId}
        footer={<MobileTabBar {...mobileTabBarProps} />}
        returnFocusRef={mobilePagesTabRef}
        fallbackFocusRef={mainRef}
        nestedModalOpen={paletteOpen}
        onClose={leaveMobileOverlay}
        onOpenSettings={() => openSettings()}
        onSelect={select}
      />

      {/* Pages and the phone's search bring their own copy of the bar, so it
          unmounts under them. A mail sheet does not: the bar stays and leaves
          on its own 200ms (`data-hidden`), the way it does under the
          keyboard, rather than vanishing in a frame while the shell recedes
          around it. */}
      {!(mobilePagesOpen || mobileSearchOpen) && (
        <MobileTabBar {...mobileTabBarProps} hidden={mobileTabBarHidden || mailSheetOpen} />
      )}
      {commandPalette}

      <ShellOverlays
        tree={tree}
        selectedId={selectedId}
        save={save}
        localRecoveryUnavailable={localRecoveryUnavailable}
        dialogReturnFocusRef={dialogReturnFocusRef}
        shortcutsOpen={shortcutsOpen}
        onShortcutsOpenChange={setShortcutsOpen}
        pageRefRemoveTarget={pageRefRemoveTarget}
        setPageRefRemoveTarget={setPageRefRemoveTarget}
        onRemoveConfirmedPageRef={removeConfirmedPageRef}
        renameTarget={renameTarget}
        setRenameTarget={setRenameTarget}
        onRenamePage={renamePage}
        moveTarget={moveTarget}
        setMoveTarget={setMoveTarget}
        onMoveDialogMove={async (id, parentId, beforeId) => {
          const oldParentId =
            findPath(treeRef.current, id).at(-1)?.parentId ?? null;
          if (
            blockConflictMutation([
              selectedIdRef.current,
              id,
              oldParentId,
              parentId,
            ])
          ) {
            throw new Error(MOVE_BLOCKED_MESSAGE);
          }
          if (!(await onMove(id, parentId, beforeId))) {
            throw new Error("move failed");
          }
        }}
        smartSort={smartSort}
        smartApplying={smartApplying}
        smartApplyError={smartApplyError}
        onApplySmartSort={applySmartSort}
        onCancelSmartSort={discardSmartSort}
        smartUndoOpen={smartUndoOpen}
        smartUndoPageId={smartUndoPageId}
        onPauseSmartUndo={pauseSmartUndo}
        onResumeSmartUndo={resumeSmartUndo}
        onUndoSmartSort={() => {
          setSmartUndoOpen(false);
          undoSmartSort();
        }}
        pageRefUndo={pageRefUndo}
        onRestoreRemovedPageRef={restoreRemovedPageRef}
        trashOpen={trashOpen}
        onTrashOpenChange={setTrashOpen}
        onTrashChanged={() => {
          refreshTree();
        }}
        historyDialog={historyDialog}
        setHistoryDialog={setHistoryDialog}
        historyBaseRevision={historyBaseRevision}
        onHistoryRestored={async () => {
          if (!selectedId) return;
          const restoredId = selectedId;
          const r = await apiFetch(`/api/page/${restoredId}`);
          if (r.ok) {
            const p = await r.json();
            const loaded: LoadedPage = {
              id: restoredId,
              title: p.meta.title,
              icon: p.meta.icon,
              cover: p.meta.cover,
              stickers: p.meta.stickers ?? [],
              markdown: p.markdown,
              rev: p.rev,
            };
            cachePut(loaded);
            if (pendingRef.current?.id !== restoredId) {
              revisionsRef.current.set(restoredId, p.rev);
              baseMarkdownRef.current.set(restoredId, p.markdown);
              if (selectedIdRef.current === restoredId) {
                setPage(loaded);
                setEditorEpoch((e) => e + 1);
              }
            }
          }
          void refreshTree().catch(() => {});
        }}
        pendingDelete={pendingDelete}
        recoveryMessage={recoveryMessage}
        recoveryCopyId={recoveryCopyId}
        conflictChoice={conflictChoice}
        onKeepMine={keepMine}
        onTakeTheirs={takeTheirs}
        onSaveConflictCopy={saveConflictCopy}
        toasts={toasts}
        urgentToast={urgentToast}
        onToastAction={runToastAction}
        onPauseToast={pauseToast}
        onResumeToast={resumeToast}
        countdown={countdown}
        onUndoDelete={undoDelete}
        onPauseDelete={pauseDelete}
        onResumeDelete={resumeDelete}
      />
    </motion.div>
  );
}
