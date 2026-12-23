"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { inHours, type HomeAction, type HomePlace, type HomeState } from "@/lib/home/model";
import { photoPage, stickerPage, type FlatPage } from "@/lib/home/pages";
import {
  arrangeWidgets,
  dayPartOf,
  holdOrder,
  rankWidgets,
  type BuiltInKind,
  type HomeWidget,
  type WidgetSize,
} from "@/lib/home/rank";
import { overdueCount, stuckTask, weekSummary } from "@/lib/home/signals";
import { dayFor, isSpent, isStale, type HomeWorld } from "@/lib/home/stale";
import { HubMailView, unreadPeopleOf, useHubMail } from "../hub-mail";
import { HOME_ROWS, HOME_ROWS_MEDIUM, HubToday } from "../hub-today";
import { requestOpenThread } from "../mail-surface-client";
import { useTaskActions } from "../tasks-actions";
import { useTasks } from "../tasks-client";
import { countsFor, openTodayCount } from "../tasks-lists";
import type { ToastOptions } from "../ui/primitives";
import { Icon } from "../ui/icon";
import { BlockWidget } from "./block-widget";
import { RecentWidget, recentRoom, recentSpan } from "./recent-widget";
import { CalendarWidget, PhotoWidget, StickerWidget, StuckWidget, WeekWidget } from "./small-widgets";
import { Widget } from "./widget";

/** How long the sources get to answer before the order is fixed. Tasks come
 *  from memory and mail from another process, so a few hundred milliseconds
 *  separate them; after this nothing on Home changes place under a hand. */
const SETTLE_MS = 1_200;

const WEEK_MS = 7 * 24 * 3600 * 1000;

/** What the menu, the hidden list and a screen reader call Brain's own. */
const NAMES: Record<BuiltInKind, string> = {
  today: "Today",
  calendar: "Calendar",
  mail: "Mail",
  recent: "Recent",
  week: "Closed this week",
  stuck: "Untouched",
  sticker: "Sticker",
  photo: "Photo",
};

const MOVED = { today: "Today", tomorrow: "Tomorrow", someday: "Someday" } as const;

interface Tile extends HomeWidget {
  readonly name?: string;
  readonly source?: string;
  readonly tone?: "card" | "sticker" | "photo";
  readonly rows?: number;
  readonly draw: (size: WidgetSize) => ReactNode;
}

export function HomeWidgets({
  home,
  onPlace,
  pages,
  now,
  visit,
  lastVisit,
  lastOpened,
  today,
  taskRefreshToken,
  flight,
  capturedId,
  onSelect,
  onOpenTasks,
  onOpenMail,
  onToast,
  pageTitleOf,
}: {
  home: HomeState;
  onPlace: (id: string, place: HomePlace) => Promise<boolean>;
  pages: readonly FlatPage[];
  now: number;
  /** Counts arrivals: a new one is the only thing that may re-order Home. */
  visit: number;
  lastVisit: number | null;
  lastOpened: string | null;
  /** The reader's own day, `YYYY-MM-DD`. */
  today: string;
  taskRefreshToken: number;
  flight: string | null;
  capturedId: string | null;
  onSelect: (id: string) => void;
  onOpenTasks?: () => void;
  onOpenMail?: () => void;
  onToast?: (title: string, options?: ToastOptions) => void;
  pageTitleOf?: (pageId: string) => string | undefined;
}) {
  const [expanded, setExpanded] = useState(false);
  const [listHidden, setListHidden] = useState(false);
  const taskState = useTasks(taskRefreshToken, onOpenTasks !== undefined);
  const mail = useHubMail(onOpenMail !== undefined);
  const { tasks } = taskState;
  const offsetMinutes = taskState.day?.offsetMinutes ?? 0;
  const actions = useTaskActions({ today, offsetMinutes, onToast });

  const facts = useMemo(
    () => ({
      open: openTodayCount(tasks, today),
      done: countsFor(tasks, today, offsetMinutes).doneToday,
      overdue: overdueCount(tasks, today),
      week: weekSummary(tasks, today, offsetMinutes),
      stuck: stuckTask(tasks, today, offsetMinutes),
    }),
    [offsetMinutes, tasks, today],
  );

  const notebookEmpty = pages.length === 0;
  const tiles: Tile[] = [];

  if (onOpenTasks && taskState.day && (!notebookEmpty || tasks.length > 0 || flight !== null)) {
    tiles.push({
      id: "today",
      kind: "today",
      size: facts.open > 0 && facts.open + facts.done > HOME_ROWS_MEDIUM ? "large" : "medium",
      draw: (size) => (
        <HubToday
          refreshToken={taskRefreshToken}
          onOpenTasks={onOpenTasks}
          onToast={onToast}
          flight={flight}
          capturedId={capturedId}
          pageTitleOf={pageTitleOf}
          notebookEmpty={notebookEmpty}
          rows={size === "large" ? HOME_ROWS : HOME_ROWS_MEDIUM}
        />
      ),
    });
  }
  if (onOpenMail && mail.kind !== "unknown" && mail.kind !== "absent") {
    tiles.push({
      id: "mail",
      kind: "mail",
      size: "medium",
      draw: () => <HubMailView state={mail} onOpenMail={onOpenMail} />,
    });
  }
  // A notebook with nothing in it has the teaching screen below, and tiles
  // about nothing beside it would be a second screen.
  if (!notebookEmpty) {
    tiles.push({
      id: "calendar",
      kind: "calendar",
      size: "small",
      draw: () => <CalendarWidget today={today} />,
    });

    const continuePage = pages.find((page) => page.id === lastOpened) ?? null;
    const activity = pages
      .filter((page) => page.id !== lastOpened && now - new Date(page.updated).getTime() < WEEK_MS)
      .sort((a, b) => (a.updated < b.updated ? 1 : -1));
    const lines = activity.length + (continuePage ? 1 : 0);
    tiles.push({
      id: "recent",
      kind: "recent",
      size: lines > 3 ? "large" : "medium",
      rows: expanded && activity.length > recentRoom(continuePage !== null) ? recentSpan(lines) : undefined,
      draw: () => (
        <RecentWidget
          continuePage={continuePage}
          activity={activity}
          latestChange={pages.reduce<FlatPage | null>(
            (latest, page) => (!latest || page.updated > latest.updated ? page : latest),
            null,
          )}
          lastVisit={lastVisit}
          expanded={expanded}
          onToggle={() => setExpanded((open) => !open)}
          onSelect={onSelect}
        />
      ),
    });

    const photo = photoPage(pages, today);
    if (photo?.cover) {
      const cover = photo.cover;
      tiles.push({
        id: "photo",
        kind: "photo",
        size: "small",
        grows: "medium",
        tone: "photo",
        draw: () => <PhotoWidget cover={cover} title={photo.title} onOpen={() => onSelect(photo.id)} />,
      });
    }
    const note = stickerPage(pages);
    if (note?.sticker) {
      const text = note.sticker;
      tiles.push({
        id: "sticker",
        kind: "sticker",
        size: "small",
        grows: "medium",
        tone: "sticker",
        draw: () => <StickerWidget text={text} title={note.title} onOpen={() => onSelect(note.id)} />,
      });
    }
  }
  if (onOpenTasks && facts.week.total > 0) {
    tiles.push({
      id: "week",
      kind: "week",
      size: "medium",
      draw: () => <WeekWidget week={facts.week} onOpen={onOpenTasks} />,
    });
  }
  if (onOpenTasks && facts.stuck) {
    const stuck = facts.stuck;
    tiles.push({
      id: "stuck",
      kind: "stuck",
      size: "small",
      grows: "medium",
      draw: () => <StuckWidget stuck={stuck} onOpen={onOpenTasks} />,
    });
  }

  const pageIds = useMemo(() => new Set(pages.map((page) => page.id)), [pages]);
  const world: HomeWorld = {
    tasks: taskState.day && !taskState.loading && !taskState.error ? tasks : null,
    tasksOn: onOpenTasks !== undefined,
    mailOn: onOpenMail !== undefined,
    today,
    hasPage: (id) => pageIds.has(id),
  };
  const act = async (action: HomeAction) => {
    if (action.do === "open_page") return onSelect(action.page);
    if (action.do === "open_mail") {
      requestOpenThread(action.account, action.thread);
      return onOpenMail?.();
    }
    const task = tasks.find((entry) => entry.id === action.task);
    if (!task) return;
    if (action.do === "complete_task") return actions.completeTask(task);
    const when = dayFor(action.to, today);
    // A clock and an evening are statements about a day, so they go with it
    // to another day and off the record in Someday.
    const kept = action.to !== "someday";
    await actions.rescheduleTask(
      task,
      { when, time: kept ? (task.time ?? null) : null, evening: kept && task.evening === true },
      MOVED[action.to],
    );
  };

  // THE ORDER IS FIXED A MOMENT AFTER ARRIVAL and stays until the next one.
  // The sizes are held with it: finishing the last task of the day must not
  // fold the list away from under the press that finished it. A tile may still
  // grow, because a captured task has to have somewhere to land. A pin or a
  // hide is the owner moving the tiles themselves, so it counts as an arrival.
  const arrival = `${visit}|${home.pinned.join()}|${home.hidden.join()}`;
  const [held, setHeld] = useState<{ arrival: string; sizes: Map<string, WidgetSize> } | null>(null);
  const holding = held !== null && held.arrival === arrival;

  const hour = new Date(now).getHours();
  for (const widget of home.widgets) {
    // Out of its hours, or every suggestion on it answered. Never while it is
    // being looked at: the answer is shown on the tile until the next visit.
    const seen = holding && held.sizes.has(widget.id);
    const pinned = home.pinned.includes(widget.id);
    if (!seen && ((!pinned && !inHours(widget, hour)) || isSpent(widget, world))) continue;
    tiles.push({
      id: widget.id,
      kind: "custom",
      name: widget.title,
      source: `From ${widget.by}`,
      size: widget.size,
      grows: widget.size === "small" ? "medium" : undefined,
      relevance: widget.relevance,
      tone: widget.background === "picture" ? "photo" : widget.background === "sticker" ? "sticker" : "card",
      draw: () => (
        <BlockWidget widget={widget} stale={(action) => isStale(action, widget, world)} onAct={act} />
      ),
    });
  }

  const nameOf = (tile: Tile) => tile.name ?? NAMES[tile.kind as BuiltInKind];
  const hidden = tiles.filter((tile) => home.hidden.includes(tile.id));
  const visible = tiles
    .filter((tile) => !home.hidden.includes(tile.id))
    .map((tile) => (home.pinned.includes(tile.id) ? { ...tile, pinned: true } : tile));
  const putBack = (id: string, place: HomePlace) =>
    void onPlace(id, place).then((saved) => {
      if (!saved) onToast?.("That did not save", { urgent: true });
    });

  const ranked = arrangeWidgets(
    rankWidgets(visible, {
      part: dayPartOf(hour),
      overdue: facts.overdue,
      openToday: facts.open,
      unreadPeople: unreadPeopleOf(mail),
    }),
  );

  const live = useRef(ranked);
  useEffect(() => {
    live.current = ranked;
  });
  useEffect(() => {
    const timer = window.setTimeout(
      () =>
        setHeld({
          arrival,
          sizes: new Map(live.current.map((tile) => [tile.id, tile.size])),
        }),
      SETTLE_MS,
    );
    return () => window.clearTimeout(timer);
  }, [arrival]);

  const shown =
    holding
      ? holdOrder([...held.sizes.keys()], ranked).map((tile) => ({
          ...tile,
          size: larger(tile.size, held.sizes.get(tile.id)),
        }))
      : ranked;

  if (shown.length === 0 && hidden.length === 0) return null;
  return (
    <>
      <div className="brain-home-grid" data-home-widgets>
        {shown.map((tile, index) => (
          <Widget
            key={tile.id}
            id={tile.id}
            name={nameOf(tile)}
            size={tile.size}
            tone={tile.tone}
            index={index}
            rows={tile.rows}
            pinned={tile.pinned}
            source={tile.source}
            onPlace={(place) => putBack(tile.id, place)}
          >
            {tile.draw(tile.size)}
          </Widget>
        ))}
      </div>
      {hidden.length > 0 && (
        <div className="brain-home-hidden">
          <button
            type="button"
            aria-expanded={listHidden}
            onClick={() => setListHidden((open) => !open)}
          >
            Hidden<span>{hidden.length}</span>
          </button>
          {listHidden &&
            hidden.map((tile) => (
              <button
                key={tile.id}
                type="button"
                aria-label={`Show ${nameOf(tile)}`}
                onClick={() => putBack(tile.id, "auto")}
              >
                <Icon name="eye-linear" size={16} />
                {nameOf(tile)}
              </button>
            ))}
        </div>
      )}
    </>
  );
}

const AREA: Record<WidgetSize, number> = { small: 1, medium: 2, large: 4 };

function larger(size: WidgetSize, before: WidgetSize | undefined): WidgetSize {
  return before !== undefined && AREA[before] > AREA[size] ? before : size;
}
