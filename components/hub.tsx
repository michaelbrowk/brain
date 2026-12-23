"use client";

import { motion, useReducedMotion } from "framer-motion";
import { useEffect, useMemo, useRef, useState } from "react";
import { flattenPages } from "@/lib/home/pages";
import { dayPartOf } from "@/lib/home/rank";
import { headlineFor, overdueCount } from "@/lib/home/signals";
import type { TreeNode } from "@/lib/store/types";
import { DUR, EASE_OUT, SPRING_PANEL } from "@/lib/motion";
import { useHome } from "./home/home-client";
import { HomeWidgets } from "./home/home-widgets";
import { PageRow } from "./home/recent-widget";
import { HUB_CAPTURE_FLIGHT_ID } from "./hub-today";
import { TaskRequestError, createTask, localDay, mutateTasks, useTasks } from "./tasks-client";
import { countsFor, longDayLabel, openTodayCount } from "./tasks-lists";
import { Field } from "./ui/field";
import { Kbd, useShortcutTitle, type ToastOptions } from "./ui/primitives";
import { formatAgo } from "@/lib/format-ago";

const QUICK_CAPTURE_STORAGE_PREFIX = "brain-quick-capture-record-v3:";
const QUICK_CAPTURE_ACTIVE_KEY = "brain-quick-capture-active-record-v3";
const QUICK_CAPTURE_ID_RE = /^[A-Za-z0-9_-]{16,128}$/;
const QUICK_CAPTURE_TTL_MS = 30 * 24 * 60 * 60 * 1_000;
const QUICK_CAPTURE_MAX_LENGTH = 500;

interface StoredQuickCapture {
  draft: string;
  idempotencyKey: string;
  attempted: boolean;
  updatedAt: number;
  orphanedAt?: number;
}

function newOpaqueId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}_${Math.random().toString(36).slice(2)}`;
}

function quickCaptureStorageKey(recordId: string): string {
  return `${QUICK_CAPTURE_STORAGE_PREFIX}${recordId}`;
}

function decodeQuickCapture(
  raw: string,
  now: number,
): StoredQuickCapture | null {
  try {
    const value = JSON.parse(raw) as Partial<StoredQuickCapture>;
    return typeof value.draft === "string" &&
      value.draft.length > 0 &&
      value.draft.length <= QUICK_CAPTURE_MAX_LENGTH &&
      typeof value.idempotencyKey === "string" &&
      QUICK_CAPTURE_ID_RE.test(value.idempotencyKey) &&
      typeof value.attempted === "boolean" &&
      typeof value.updatedAt === "number" &&
      Number.isFinite(value.updatedAt) &&
      value.updatedAt >= 0 &&
      (value.orphanedAt === undefined ||
        (typeof value.orphanedAt === "number" &&
          Number.isFinite(value.orphanedAt) &&
          value.orphanedAt >= 0)) &&
      now - value.updatedAt <= QUICK_CAPTURE_TTL_MS
      ? {
          draft: value.draft,
          idempotencyKey: value.idempotencyKey,
          attempted: value.attempted,
          updatedAt: value.updatedAt,
          orphanedAt: value.orphanedAt,
        }
      : null;
  } catch {
    return null;
  }
}

function loadQuickCapture(): {
  capture: (StoredQuickCapture & { recordId: string }) | null;
  storageAvailable: boolean;
} {
  try {
    const now = Date.now();
    const activeRecordId = sessionStorage.getItem(QUICK_CAPTURE_ACTIVE_KEY);
    let activeCapture:
      | (StoredQuickCapture & { recordId: string })
      | null = null;
    if (activeRecordId && QUICK_CAPTURE_ID_RE.test(activeRecordId)) {
      const activeStorageKey = quickCaptureStorageKey(activeRecordId);
      const activeRaw = localStorage.getItem(activeStorageKey);
      const active = activeRaw
        ? decodeQuickCapture(activeRaw, now)
        : null;
      if (active) {
        activeCapture = { recordId: activeRecordId, ...active };
      } else {
        if (activeRaw !== null) localStorage.removeItem(activeStorageKey);
        sessionStorage.removeItem(QUICK_CAPTURE_ACTIVE_KEY);
      }
    } else if (activeRecordId) {
      sessionStorage.removeItem(QUICK_CAPTURE_ACTIVE_KEY);
    }

    // Scan only our own namespace on every mount. Expired/malformed records can
    // never be recovered safely; every valid record remains available to its
    // tab. Without a valid pointer, the freshest orphan wins this tab.
    const storageKeys: string[] = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key?.startsWith(QUICK_CAPTURE_STORAGE_PREFIX)) {
        storageKeys.push(key);
      }
    }
    let freshest: (StoredQuickCapture & { recordId: string }) | null = null;
    for (const storageKey of storageKeys) {
      const recordId = storageKey.slice(QUICK_CAPTURE_STORAGE_PREFIX.length);
      const raw = localStorage.getItem(storageKey);
      const capture =
        QUICK_CAPTURE_ID_RE.test(recordId) && raw !== null
          ? decodeQuickCapture(raw, now)
          : null;
      if (!capture) {
        localStorage.removeItem(storageKey);
        continue;
      }
      if (
        capture.orphanedAt !== undefined &&
        (!freshest ||
          (capture.updatedAt > freshest.updatedAt ||
            (capture.updatedAt === freshest.updatedAt &&
              recordId > freshest.recordId)))
      ) {
        freshest = { recordId, ...capture };
      }
    }
    return {
      capture: activeCapture ?? freshest,
      storageAvailable: true,
    };
  } catch {
    return { capture: null, storageAvailable: false };
  }
}

function persistQuickCapture(
  recordId: string,
  draft: string,
  idempotencyKey: string,
  attempted: boolean,
  orphanedAt?: number,
): boolean {
  try {
    localStorage.setItem(
      quickCaptureStorageKey(recordId),
      JSON.stringify({
        draft,
        idempotencyKey,
        attempted,
        updatedAt: Date.now(),
        ...(orphanedAt === undefined ? {} : { orphanedAt }),
      }),
    );
    sessionStorage.setItem(QUICK_CAPTURE_ACTIVE_KEY, recordId);
    return true;
  } catch {
    return false;
  }
}

function clearQuickCapture(recordId: string): void {
  try {
    localStorage.removeItem(quickCaptureStorageKey(recordId));
  } catch {}
  try {
    if (sessionStorage.getItem(QUICK_CAPTURE_ACTIVE_KEY) === recordId) {
      sessionStorage.removeItem(QUICK_CAPTURE_ACTIVE_KEY);
    }
  } catch {}
}

/** Away this long and coming back is a new arrival: Home may re-order. */
const AWAY_MS = 10 * 60 * 1000;

/** How long the captured words are in the air. `SPRING_PANEL` is 0.30, and
 *  the landing row is taken away only once the spring has had its time, so a
 *  fast route answer does not cut the flight in half. */
const FLIGHT_MS = 300;

/** The smart hub, the "/" landing: the day in a line, the capture field, and
 *  a grid of widgets that stand in the order the hour calls for
 *  (`lib/home/rank.ts`).
 *
 *  THREE SOURCES, NEVER ONE AGGREGATE REQUEST. The tree is already in the
 *  client, the tasks are a memory-index read this tab shares with the sidebar
 *  count, and mail is another process with its own latency and its own 503.
 *  One `/api/hub` would wait for the slowest of the three and fail whole. */
export function Hub({
  tree,
  onSelect,
  onCreate,
  taskRefreshToken = 0,
  homeRefreshToken = 0,
  onOpenTasks,
  onOpenMail,
  taskCaptureEnabled = true,
  onToast,
  pageTitleOf,
}: {
  tree: TreeNode[];
  onSelect: (id: string) => void;
  onCreate: (title: string, idempotencyKey: string) => Promise<string | null>;
  /** The shell's count of task events this tab did not write. Shared with the
   *  sidebar count and the Tasks surface, so the three are one request. */
  taskRefreshToken?: number;
  /** The same count for Home's own events: a widget written, a tile placed. */
  homeRefreshToken?: number;
  onOpenTasks?: () => void;
  onOpenMail?: () => void;
  /** The Tasks module, for the capture field's second destination. Off and
   *  the field makes pages only: no Task control and no ⌘⏎. */
  taskCaptureEnabled?: boolean;
  onToast?: (title: string, options?: ToastOptions) => void;
  /** A note's title by id. A detached task's row names the note its line left,
   *  and Home reads it from the same lookup the Tasks column does. */
  pageTitleOf?: (pageId: string) => string | undefined;
}) {
  const [draft, setDraft] = useState("");
  const [capturePending, setCapturePending] = useState(false);
  const [captureFailed, setCaptureFailed] = useState(false);
  const [localRecoveryAvailable, setLocalRecoveryAvailable] = useState(true);
  const [lastVisit, setLastVisit] = useState<number | null>(null);
  const [lastOpened, setLastOpened] = useState<string | null>(null);
  const [visit, setVisit] = useState(0);
  /** The words between the field and the Today block. `landed` flips one
   *  commit after the press, which is the commit that unmounts the element at
   *  the field and mounts it in the block: one `layoutId`, two positions, and
   *  framer carries it across on `SPRING_PANEL`. */
  const [flight, setFlight] = useState<{ text: string; landed: boolean } | null>(null);
  /** A task this page wrote a moment ago, so its row arrives rather than
   *  appears. */
  const [capturedId, setCapturedId] = useState<string | null>(null);
  // `now` is null until mount so the SSR HTML (which has no clock) matches the
  // first client render — the time-based feed + labels only render after mount
  const [now, setNow] = useState<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const newTaskTitle = useShortcutTitle("New task", "⌘⏎");
  const draftRef = useRef("");
  const captureRecordIdRef = useRef<string | null>(null);
  const captureKeyRef = useRef<string | null>(null);
  const captureAttemptedRef = useRef(false);
  const capturePendingRef = useRef(false);
  const reduce = useReducedMotion();

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      setNow(Date.now());
      try {
        const recovered = loadQuickCapture();
        setLocalRecoveryAvailable(recovered.storageAvailable);
        if (recovered.capture) {
          const ownedRecordId = newOpaqueId();
          captureRecordIdRef.current = ownedRecordId;
          captureKeyRef.current = recovered.capture.idempotencyKey;
          captureAttemptedRef.current = recovered.capture.attempted;
          draftRef.current = recovered.capture.draft;
          setDraft(recovered.capture.draft);
          setCaptureFailed(recovered.capture.attempted);
          const cloned = persistQuickCapture(
            ownedRecordId,
            recovered.capture.draft,
            recovered.capture.idempotencyKey,
            recovered.capture.attempted,
          );
          setLocalRecoveryAvailable(cloned);
          if (cloned && recovered.capture.orphanedAt !== undefined) {
            clearQuickCapture(recovered.capture.recordId);
          }
        }
        const v = localStorage.getItem("brain-hub-visit");
        setLastVisit(v ? Number(v) : null);
        setLastOpened(localStorage.getItem("brain-last-opened"));
        localStorage.setItem("brain-hub-visit", String(Date.now()));
      } catch {}
      // autofocus only where a pointer hovers: on a touch device a focused
      // field raises the keyboard on every arrival at Home, and the width
      // says nothing about the finger — an iPad at 1024 is as much a touch
      // device as a phone at 390.
      //
      // And never out of a dialog. This runs a frame after mount, and on a
      // slow machine ⌘K lands inside that frame: the palette opened, took
      // focus, and then this pulled it into the field behind the dialog, so
      // the search was typed into a thought and Enter would have filed it.
      if (
        window.matchMedia?.("(hover: hover)").matches &&
        !document.activeElement?.closest('[role="dialog"], [role="alertdialog"]')
      ) {
        inputRef.current?.focus();
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    let leftAt: number | null = null;
    const onVisibility = () => {
      if (document.visibilityState !== "visible") {
        leftAt = Date.now();
        return;
      }
      setNow(Date.now());
      if (leftAt !== null && Date.now() - leftAt >= AWAY_MS) setVisit((count) => count + 1);
      leftAt = null;
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  useEffect(() => {
    const markOwnedRecordOrphaned = () => {
      const recordId = captureRecordIdRef.current;
      const idempotencyKey = captureKeyRef.current;
      const exactDraft = draftRef.current;
      if (!recordId || !idempotencyKey || !exactDraft) return;
      persistQuickCapture(
        recordId,
        exactDraft,
        idempotencyKey,
        captureAttemptedRef.current,
        Date.now(),
      );
    };
    window.addEventListener("pagehide", markOwnedRecordOrphaned);
    return () => {
      window.removeEventListener("pagehide", markOwnedRecordOrphaned);
      markOwnedRecordOrphaned();
    };
  }, []);

  const updateDraft = (value: string) => {
    const previousDraft = draftRef.current;
    draftRef.current = value;
    setDraft(value);
    setCaptureFailed(false);
    if (!value) {
      const previousRecordId = captureRecordIdRef.current;
      captureRecordIdRef.current = null;
      captureKeyRef.current = null;
      captureAttemptedRef.current = false;
      if (previousRecordId) clearQuickCapture(previousRecordId);
      return;
    }
    const recordId = captureRecordIdRef.current ?? newOpaqueId();
    const key =
      previousDraft.length > 0 && value !== previousDraft
        ? newOpaqueId()
        : (captureKeyRef.current ?? newOpaqueId());
    captureRecordIdRef.current = recordId;
    captureKeyRef.current = key;
    captureAttemptedRef.current = false;
    setLocalRecoveryAvailable(
      persistQuickCapture(recordId, value, key, false),
    );
  };

  const submitCapture = async () => {
    const exactDraft = draftRef.current;
    const title = exactDraft.trim();
    if (!title || capturePendingRef.current) return;
    const recordId = captureRecordIdRef.current ?? newOpaqueId();
    const key = captureKeyRef.current ?? newOpaqueId();
    captureRecordIdRef.current = recordId;
    captureKeyRef.current = key;
    captureAttemptedRef.current = true;
    setLocalRecoveryAvailable(
      persistQuickCapture(recordId, exactDraft, key, true),
    );
    capturePendingRef.current = true;
    setCapturePending(true);
    setCaptureFailed(false);
    let confirmedId: string | null = null;
    try {
      confirmedId = await onCreate(title, key);
    } catch {}
    capturePendingRef.current = false;
    setCapturePending(false);
    if (confirmedId) {
      clearQuickCapture(recordId);
      captureRecordIdRef.current = null;
      captureKeyRef.current = null;
      captureAttemptedRef.current = false;
      draftRef.current = "";
      setDraft("");
      return;
    }
    setCaptureFailed(true);
  };

  /** THE SECOND CONTROL, AND IT IS EXPLICIT. `Enter` still makes a page and
   *  `Task` makes a task; one field with two named destinations, never one
   *  control that has to be guessed at.
   *
   *  The words leave the field at once, because the reader has already said
   *  where they are going. They land in Today, which is the list a thought
   *  captured now belongs to and the block directly under the field. */
  const submitTask = () => {
    const title = draftRef.current.trim();
    if (!title || capturePendingRef.current) return;
    updateDraft("");
    if (!reduce) setFlight({ text: title, landed: false });
    const startedAt = Date.now();
    void createTask({ title, when: localDay().today })
      .then((task) => {
        mutateTasks((tasks) => [task, ...tasks]);
        setCapturedId(task.id);
      })
      .catch((error: unknown) => {
        // The words come back to the field they left, because a refusal that
        // swallowed them would be a thought lost to a 400.
        updateDraft(title);
        inputRef.current?.focus();
        onToast?.(
          error instanceof TaskRequestError && error.message
            ? error.message
            : "That did not save",
          { urgent: true },
        );
      })
      .finally(() => {
        const left = Math.max(0, FLIGHT_MS - (Date.now() - startedAt));
        window.setTimeout(() => setFlight(null), reduce ? 0 : left);
      });
  };

  // One frame after the press the element moves from the field to the block.
  // Both renders carry the same `layoutId`, so what the reader sees is the
  // words travelling rather than one disappearing and another appearing.
  useEffect(() => {
    if (flight === null || flight.landed) return;
    const frame = window.requestAnimationFrame(() =>
      setFlight((current) =>
        current === null || current.landed ? current : { ...current, landed: true },
      ),
    );
    return () => window.cancelAnimationFrame(frame);
  }, [flight]);

  const pages = useMemo(() => flattenPages(tree), [tree]);
  const shared = pages.filter((page) => page.public);
  const { home, ready: homeReady, place } = useHome(homeRefreshToken);
  const taskState = useTasks(taskRefreshToken, onOpenTasks !== undefined);
  const day = now === null ? null : localDay(new Date(now));
  // Until the tasks and Home's own state have answered there is no line to
  // say, and saying "Nothing due" first would be a guess that is corrected a
  // moment later. An agent's line for the day stands in front of the count.
  const headline =
    home.headline !== null ? home.headline : !homeReady || day === null || taskState.day === null || taskState.loading || taskState.error
      ? null
      : headlineFor(
          openTodayCount(taskState.tasks, day.today),
          overdueCount(taskState.tasks, day.today),
          countsFor(taskState.tasks, day.today, day.offsetMinutes).doneToday,
        );
  const localRecoveryUnavailable =
    draft.length > 0 && !localRecoveryAvailable;

  const enter = (i: number) => ({
    initial: reduce ? { opacity: 0 } : { opacity: 0, y: 6 },
    animate: reduce ? { opacity: 1 } : { opacity: 1, y: 0 },
    transition: reduce
      ? { duration: DUR.base }
      : { duration: DUR.base, ease: EASE_OUT, delay: 0.03 * i },
  });

  return (
    <div className="brain-home">
      {now !== null && (
        <div aria-hidden className="brain-home-sky" data-part={dayPartOf(new Date(now).getHours())} />
      )}
      <div className="brain-home-column brain-page-top">
      <header className="brain-home-head">
        {day !== null && (
          <motion.div {...enter(0)}>
            {home.headline !== null || (onOpenTasks && !taskState.error) ? (
              <>
                <p>{longDayLabel(day.today)}</p>
                <h1>{headline ?? "\u00a0"}</h1>
              </>
            ) : (
              <h1>{longDayLabel(day.today)}</h1>
            )}
          </motion.div>
        )}
      </header>
      {/* NOTHING STANDS ABOVE THE CAPTURE FIELD, at any width. Home opened
          with up to three unread rows on a phone for one release, and the
          first thing on the page was the centre's list rather than the
          field. Push is the phone's signal, the mail block further down
          names the new letters, and the centre is a desktop object under the
          sidebar's bell. */}
      {/* quick capture — a thought needs no destination: a Field 32 on
          paper (hairline ring, blue on focus), and one trailing control for
          the one destination that is not a page */}
      <motion.div {...enter(0)} className="relative">
        <Field
          className="brain-home-capture"
          ref={inputRef}
          icon="pen-new-square"
          value={draft}
          readOnly={capturePending}
          maxLength={QUICK_CAPTURE_MAX_LENGTH}
          aria-busy={capturePending}
          onChange={(e) => updateDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || !draft.trim()) return;
            e.preventDefault();
            // ⌘⏎ is the keyboard form of the control beside the field. With
            // Tasks off the field makes pages only, so both gestures land in
            // the same place rather than one of them doing nothing.
            if (taskCaptureEnabled && (e.metaKey || e.ctrlKey)) submitTask();
            else void submitCapture();
          }}
          placeholder="New thought…"
          aria-label="New thought"
          trailing={
            taskCaptureEnabled ? (
              <button
                type="button"
                data-hub-capture-task
                disabled={!draft.trim() || capturePending}
                title={newTaskTitle}
                onClick={submitTask}
                className="rounded-xs px-1.5 py-0.5 text-[12px] text-ink-2 transition-colors hover:bg-fill-hover disabled:pointer-events-none disabled:text-ink-3"
              >
                Task
              </button>
            ) : undefined
          }
        />
        {flight !== null && !flight.landed && (
          /* The words at rest, exactly over the text they were typed as. They
             leave on the next commit; what the reader sees is one element
             moving, not two appearing. */
          <span className="brain-hub-flight-field" aria-hidden data-hub-flight>
            <motion.span
              layoutId={HUB_CAPTURE_FLIGHT_ID}
              className="brain-hub-flight-text"
              transition={SPRING_PANEL}
            >
              {flight.text}
            </motion.span>
          </span>
        )}
        {(capturePending || captureFailed || localRecoveryUnavailable) && (
          <div className="brain-home-status">
            <span
              role={
                captureFailed || localRecoveryUnavailable ? "alert" : "status"
              }
            >
              {localRecoveryUnavailable
                ? "Keep this tab open — local recovery is unavailable."
                : capturePending
                ? "Capturing…"
                : "Couldn't capture this note. Your draft is safe."}
            </span>
            {captureFailed && (
              <button
                type="button"
                aria-label="Retry quick capture"
                onClick={() => void submitCapture()}
                className="brain-home-retry"
              >
                Retry
              </button>
            )}
          </div>
        )}
      </motion.div>

      {day !== null && now !== null && (
        <HomeWidgets
          home={home}
          onPlace={place}
          pages={pages}
          now={now}
          visit={visit}
          lastVisit={lastVisit}
          lastOpened={lastOpened}
          today={day.today}
          taskRefreshToken={taskRefreshToken}
          flight={flight?.landed ? flight.text : null}
          capturedId={capturedId}
          onSelect={onSelect}
          onOpenTasks={onOpenTasks}
          onOpenMail={onOpenMail}
          onToast={onToast}
          pageTitleOf={pageTitleOf}
        />
      )}

      {/* a brand-new notebook teaches the interface instead of claiming a
          "quiet week" that never happened. It is the ONE onboarding message
          on screen: the blocks above report state and teach nothing. */}
      {pages.length === 0 ? (
        <motion.div {...enter(1)} className="brain-home-teach">
          <p className="text-[14px] text-ink-2">
            Your notebook is empty. Capture a thought above, or:
          </p>
          <ul className="mt-4 space-y-3 text-[13px] text-ink-2 [@media(hover:none)]:hidden">
            <li className="flex items-center gap-3">
              <Kbd>⌘K</Kbd>
              <span>jump to or search any page</span>
            </li>
            <li className="flex items-center gap-3">
              <Kbd>/</Kbd>
              <span>in the editor for headings, lists, callouts, tables…</span>
            </li>
            <li className="flex items-center gap-3">
              <Kbd>⌘⌥N</Kbd>
              <span>start a new page</span>
            </li>
          </ul>
          <p className="mt-4 text-[13px] text-ink-2">
            Journal opens a page for today. Tasks holds what you owe, and a checkbox in any note can become one. Mail is for a Gmail or IMAP account you connect in Settings.
          </p>
          {/* no keyboard on a phone — point at the tab bar instead */}
          <p className="mt-4 hidden text-[13px] text-ink-2 [@media(hover:none)]:block">
            tap Search below to find any page, or New to start one.
          </p>
        </motion.div>
      ) : (
        shared.length > 0 && (
          <motion.div {...enter(3)} className="brain-home-public">
            <h2 className="text-h3 pb-1.5 text-ink">Public</h2>
            {shared.map((page) => (
              <PageRow
                key={page.id}
                page={page}
                onSelect={onSelect}
                trailing={now === null ? undefined : formatAgo(page.updated, { compact: true })}
              />
            ))}
          </motion.div>
        )
      )}
      </div>
    </div>
  );
}
