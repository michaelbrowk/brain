"use client";

// TODAY, ON HOME.
//
// Five rows at most, flat and ungrouped, because grouping is the section's
// job and a dashboard that reproduced the column would be the column. What it
// does reproduce exactly is the ROW: `components/tasks-row.tsx`, the same
// control with the same 1.3-second completion, the same swipe and the same
// checkbox. A second row shape for a task would be a second product.
//
// IT RENDERS, IT DOES NOT DERIVE. Which five are today's is `sectionsFor` in
// `components/tasks-lists`, flattened. It is the derive the column uses, so the two
// cannot disagree about what matters today. The records and the reader's own
// day are `components/tasks-client`, the one fetch the sidebar count reads
// from as well, and the writes are `components/tasks-actions`.

import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useMemo } from "react";

import { DUR, EASE_OUT, SPRING_PANEL } from "@/lib/motion";
import { useTaskActions } from "./tasks-actions";
import { useTasks } from "./tasks-client";
import { countsFor, sectionsFor, type TaskCounts } from "./tasks-lists";
import { TasksRow } from "./tasks-row";
import { Empty } from "./ui/empty";
import type { ToastOptions } from "./ui/primitives";

/** The one shared element the captured text travels on, from the field at the
 *  head of Home into the first row of this block. */
export const HUB_CAPTURE_FLIGHT_ID = "hub-capture-flight";

/** Five rows is what the large tile holds, and two what the medium one does.
 *  Open rows take them first, because what is still owed is what the block is
 *  for; the day's completions fill whatever is left. */
export const HOME_ROWS = 5;
export const HOME_ROWS_MEDIUM = 2;

/** The row the flight lands in, before the real one takes its place: the
 *  height a task capsule is in the tile (`--task-capsule` on Home). */
const FLIGHT_ROW_PX = 58;

const TODAY_VIEW = { kind: "list", list: "today" } as const;

export interface HubTodayProps {
  /** The shell's count of task events this tab did not write. Shared with the
   *  sidebar's count and the Tasks surface, so the three are one request. */
  refreshToken: number;
  onOpenTasks: () => void;
  onToast?: (title: string, options?: ToastOptions) => void;
  /** The text of a capture in flight from the field above. */
  flight?: string | null;
  /** A task this page wrote a moment ago: it arrives rather than appears. */
  capturedId?: string | null;
  /** The title of a note by id, from the tree this page already holds. A
   *  detached row says which note its line left, and without this it would
   *  say "a note" on Home and name the page in the column: one row, two
   *  sentences. */
  pageTitleOf?: (pageId: string) => string | undefined;
  /** The notebook has no pages, so the teaching screen is on the page below
   *  this block. With no tasks either, this block draws nothing: two empty
   *  states stacked read as two screens, and the teaching screen is the one
   *  that teaches. */
  notebookEmpty?: boolean;
  /** How many rows the tile has room for. */
  rows?: number;
}

export function HubToday({
  refreshToken,
  onOpenTasks,
  onToast,
  flight = null,
  capturedId = null,
  pageTitleOf,
  notebookEmpty = false,
  rows = HOME_ROWS,
}: HubTodayProps) {
  const reduce = useReducedMotion() ?? false;
  const state = useTasks(refreshToken);
  const today = state.day?.today ?? "";
  const offsetMinutes = state.day?.offsetMinutes ?? 0;
  const actions = useTaskActions({ today, offsetMinutes, onToast });
  const { held, inserted } = actions;

  const records = useMemo(
    () => state.tasks.map((task) => held.get(task.id) ?? task),
    [held, state.tasks],
  );
  const drawn = useMemo(
    () =>
      today
        ? sectionsFor(records, TODAY_VIEW, today, offsetMinutes).flatMap(
            (section) => section.rows,
          )
        : [],
    [offsetMinutes, records, today],
  );
  const counts = useMemo(
    () => countsFor(state.tasks, today, offsetMinutes),
    [offsetMinutes, state.tasks, today],
  );

  // What is still OPEN today. A completed row stays in the block, struck
  // through and at the foot of its group, so counting the rows would hold the
  // number at what the morning started with. A row still folding out on a
  // reschedule is already out of the count too, which is the one decrement at
  // 1300 with the row leaving at 1520.
  const open = drawn.filter(
    (row) => !row.task.done && !held.has(row.task.id),
  ).length;
  // ONE SET OF WORDS ON SCREEN AT ANY INSTANT. The flight slot is held for the
  // spring's own 300ms, and on localhost the POST lands in about 20, so the
  // captured title was drawn twice, 53px apart, for the rest of the flight.
  // The row waits for the flight it is the destination of, and arrives with
  // its insert entrance the moment the words land.
  const waiting = drawn.filter(
    (row) => flight === null || row.task.id !== capturedId,
  );
  // OPEN FIRST, THEN WHAT WAS FINISHED, in however many rows the tile has.
  const visible = [
    ...waiting.filter((row) => !row.task.done),
    ...waiting.filter((row) => row.task.done),
  ].slice(0, open === 0 ? rows - 1 : rows); // the last line is "Done for today"
  // The clock is read on mount, so the server's HTML and the first client
  // render both have no day. A block that guessed one would draw an empty
  // state over a list it has not seen.
  if (today === "") return null;
  // A brand-new notebook: nothing written and nothing owed. The teaching
  // screen below carries the whole message, and an empty state over an empty
  // list beside it is the second screen the spec asks not to draw. A capture
  // in flight is already something, so the block comes back for it.
  if (notebookEmpty && state.tasks.length === 0 && flight === null) return null;

  return (
    <section className="brain-widget-content" data-hub-today>
      {/* The way to what does not fit: the head opens the list, and its
          number is everything open today rather than the rows drawn. */}
      <button
        type="button"
        data-hub-today-open
        onClick={onOpenTasks}
        className="brain-today-title"
      >
        <span>Today</span>
        {open > 0 && (
          /* The number crossfades where the sidebar chip and the column's
             group header do, and for the same reason: a completion moves it
             while the reader is watching the row beside it. */
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span
              key={open}
              data-hub-count
              className="brain-today-count"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0, transition: { duration: reduce ? 0 : DUR.fast } }}
              transition={{ duration: reduce ? 0 : DUR.fast }}
            >
              {open}
            </motion.span>
          </AnimatePresence>
        )}
      </button>

      <ul className="brain-tasks-rows brain-hub-tasks">
        {flight !== null && (
          /* WHERE THE CAPTURED TEXT LANDS. The capsule opens under it, 0 to
             36, while the words travel here from the field on the shared
             `layoutId`. The real row is held out of the list until this slot
             goes, so the words are never on screen twice. */
          <motion.li
            aria-hidden
            className="brain-task-row-item"
            data-hub-flight-slot
            initial={reduce ? { opacity: 0 } : { height: 0, opacity: 0 }}
            animate={reduce ? { opacity: 1 } : { height: FLIGHT_ROW_PX, opacity: 1 }}
            exit={{ opacity: 0, transition: { duration: DUR.exit } }}
            transition={reduce ? { duration: 0 } : SPRING_PANEL}
          >
            <span className="brain-hub-flight-slot">
              <motion.span
                layoutId={reduce ? undefined : HUB_CAPTURE_FLIGHT_ID}
                className="brain-hub-flight-text"
                transition={SPRING_PANEL}
              >
                {flight}
              </motion.span>
            </span>
          </motion.li>
        )}
        <AnimatePresence initial={false}>
          {visible.map(({ key, task }) => (
            <TasksRow
              key={key}
              rowKey={key}
              task={task}
              today={today}
              offsetMinutes={offsetMinutes}
              reduce={reduce}
              selected={false}
              expanded={false}
              categories={EMPTY_CATEGORIES}
              // Home does not group, so the word in the tail is the only
              // thing that says which part of a life this is. The column
              // groups BY category and passes nothing.
              showCategory
              pageTitle={
                task.page === undefined ? undefined : pageTitleOf?.(task.page)
              }
              travelOn={`${flight !== null} ${visible.map((row) => row.key).join()}`}
              entrance={
                inserted.has(task.id) || task.id === capturedId ? "insert" : false
              }
              onSelect={NOOP}
              onSelectNext={NOOP}
              // A press is not an expansion here. The chips edit a record, and
              // editing a record is the section's work: "everything else is in
              // the section" is the rule this block is drawn to, so the press
              // takes the reader there rather than growing Home into a second
              // Tasks column.
              onExpand={onOpenTasks}
              onComplete={actions.completeTask}
              onReopen={(task, refusal) => void actions.reopenTask(task, refusal)}
              onReschedule={actions.rescheduleTask}
              onPatch={actions.patchField}
              onFoldEnd={actions.releaseFold}
            />
          ))}
        </AnimatePresence>
      </ul>

      {open === 0 && flight === null && (
        <motion.div
          className="brain-widget-empty"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: reduce ? 0 : DUR.base, ease: EASE_OUT }}
        >
          <Empty {...emptyForHome(counts)} className="brain-hub-empty" />
        </motion.div>
      )}
    </section>
  );
}

/** The two Today states, in Home's own words.
 *
 *  `Add one in Tasks` and not the column's `Add one above`: Home has no
 *  capture row for a task under this block, so the column's sentence would
 *  point a reader at a field that is not on the screen. The two hints differ
 *  on purpose, which is why they are written twice rather than shared. */
function emptyForHome(counts: TaskCounts): {
  icon: "checklist-linear";
  title: string;
  hint: string;
} {
  if (counts.doneToday > 0) {
    return {
      icon: "checklist-linear",
      title: "Done for today",
      hint: `${counts.doneToday} completed`,
    };
  }
  return {
    icon: "checklist-linear",
    title: "Nothing planned today",
    hint:
      counts.upcomingThisWeek > 0
        ? `Upcoming has ${counts.upcomingThisWeek} this week`
        : "Add one in Tasks",
  };
}

const EMPTY_CATEGORIES: readonly string[] = [];
const NOOP = () => {};
