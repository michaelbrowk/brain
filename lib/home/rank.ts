/** WHICH WIDGET COMES FIRST ON HOME.
 *
 *  Rules, not a model: the same inputs give the same order, and every number
 *  that decides it is in this file. Nothing here reads the clock, the
 *  filesystem or the network. The caller says what time it is and what is
 *  waiting, and gets back the order to draw.
 *
 *  Four things move a widget, in this order of strength:
 *
 *  1. a pin, which is the reader's own answer and beats everything;
 *  2. urgency: something is overdue, somebody is waiting for a letter;
 *  3. the part of the day: the plan in the morning, the review at night;
 *  4. for a widget an agent wrote, how much the agent says it matters. That
 *     is bounded below urgency, so an agent cannot talk its way over a task
 *     that is late.
 */

export type WidgetSize = "small" | "medium" | "large";
export type DayPart = "morning" | "day" | "evening" | "night";

/** The widgets Brain draws from what it already knows. */
export type BuiltInKind =
  | "today"
  | "calendar"
  | "mail"
  | "recent"
  | "week"
  | "stuck"
  | "sticker"
  | "photo";

export interface RankSignals {
  readonly part: DayPart;
  readonly overdue: number;
  readonly openToday: number;
  /** Unread letters from people, not the pile of notifications. */
  readonly unreadPeople: number;
}

export interface HomeWidget {
  readonly id: string;
  /** `custom` is one an agent wrote; every other kind is Brain's own. */
  readonly kind: BuiltInKind | "custom";
  readonly size: WidgetSize;
  /** The size this widget may be stretched to when the grid needs it. */
  readonly grows?: WidgetSize;
  readonly pinned?: boolean;
  /** 0 to 1, from the agent that wrote it. */
  readonly relevance?: number;
}

/** The part of the day an hour belongs to, on the reader's own clock. */
export function dayPartOf(hour: number): DayPart {
  if (hour >= 5 && hour < 11) return "morning";
  if (hour >= 11 && hour < 17) return "day";
  if (hour >= 17 && hour < 22) return "evening";
  return "night";
}

const BASE: Record<BuiltInKind, Record<DayPart, number>> = {
  today: { morning: 60, day: 60, evening: 46, night: 30 },
  calendar: { morning: 40, day: 32, evening: 22, night: 20 },
  photo: { morning: 38, day: 30, evening: 36, night: 40 },
  mail: { morning: 30, day: 34, evening: 20, night: 14 },
  recent: { morning: 24, day: 26, evening: 28, night: 34 },
  week: { morning: 16, day: 18, evening: 44, night: 36 },
  sticker: { morning: 22, day: 22, evening: 22, night: 22 },
  stuck: { morning: 12, day: 14, evening: 34, night: 26 },
};

const CUSTOM_BASE = 28;
const CUSTOM_RANGE = 28;
const PINNED = 1_000;

export function scoreOf(widget: HomeWidget, signals: RankSignals): number {
  const pin = widget.pinned ? PINNED : 0;
  if (widget.kind === "custom") {
    const relevance = Math.min(1, Math.max(0, widget.relevance ?? 0.5));
    return pin + CUSTOM_BASE + CUSTOM_RANGE * relevance;
  }
  let score = BASE[widget.kind][signals.part];
  if (widget.kind === "today") {
    // Late is late at any hour. Nothing left open is the one case where the
    // list has stopped being the answer to "what now".
    if (signals.overdue > 0) score += 40;
    else if (signals.openToday === 0) score -= 28;
  }
  if (widget.kind === "mail") {
    score += signals.unreadPeople > 0 ? 14 + Math.min(3, signals.unreadPeople) * 2 : -12;
  }
  return pin + score;
}

/** Highest first. A tie falls to the id, so two equal widgets never trade
 *  places between two visits. */
export function rankWidgets<T extends HomeWidget>(
  widgets: readonly T[],
  signals: RankSignals,
): T[] {
  return [...widgets].sort(
    (a, b) =>
      scoreOf(b, signals) - scoreOf(a, signals) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

/** Put the ranked widgets into an order the grid can lay without a hole.
 *
 *  Everything on the grid is two columns wide except a small one, so two
 *  small ones have to stand side by side: the first small pulls the next one
 *  up to its own place. An odd one out at the end is stretched if it can be.
 *  The result is right for two columns and for four, which is why the page
 *  does not have to know how wide it is. */
export function arrangeWidgets<T extends HomeWidget>(ranked: readonly T[]): T[] {
  const smalls = ranked.filter((widget) => widget.size === "small");
  let stretched: string | null = null;
  if (smalls.length % 2 === 1) {
    const candidate = [...smalls].reverse().find((widget) => widget.grows);
    stretched = candidate?.id ?? null;
  }
  const rest = ranked.map((widget) =>
    widget.id === stretched && widget.grows
      ? { ...widget, size: widget.grows }
      : widget,
  );
  const out: T[] = [];
  while (rest.length > 0) {
    const next = rest.shift() as T;
    out.push(next);
    if (next.size !== "small") continue;
    const partner = rest.findIndex((widget) => widget.size === "small");
    if (partner !== -1) out.push(rest.splice(partner, 1)[0] as T);
  }
  return out;
}

/** Keep an order the reader is already looking at. What has gone leaves, what
 *  is new joins at the end, and nothing else moves. */
export function holdOrder<T extends { readonly id: string }>(
  held: readonly string[],
  widgets: readonly T[],
): T[] {
  const byId = new Map(widgets.map((widget) => [widget.id, widget]));
  const kept = held.flatMap((id) => {
    const widget = byId.get(id);
    byId.delete(id);
    return widget ? [widget] : [];
  });
  return [...kept, ...byId.values()];
}
