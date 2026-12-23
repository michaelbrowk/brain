import { EventEmitter } from "node:events";

import type { BrainMailEvent } from "@/lib/mail/mail-events";

export interface StoreEvent {
  /** `task` carries a task record's id, not a page id. Nothing in the page
   *  tree changes on one, so a client that refreshes its tree on every event
   *  has to skip it or it refetches the tree on every tick.
   *
   *  `notification` carries a notification's id and comes from the reminder
   *  scan and the mail poll rather than from a write to the notes. It reaches
   *  the same emitter for the same reason the task event does: there is one
   *  live stream to an open tab (app/api/events/route.ts) and a second one
   *  would be a second reconnect, a second replay cursor and a second
   *  heartbeat for one bell. A client has to skip it the way it skips `task`,
   *  or the bell refetches the page tree.
   *
   *  `modules` carries the owner's module switches after a change. It reaches
   *  the same emitter the task and notification events do, for the same
   *  reason: there is one live stream to an open tab
   *  (app/api/events/route.ts), and a second one would be a second reconnect,
   *  a second replay cursor and a second heartbeat for one pair of booleans.
   *  A client reads the booleans off the event rather than asking, and
   *  returns without refreshing the tree, which nothing here touched.
   *
   *  `home` says a widget, the headline or the layout of Home changed. It
   *  touches no page, so a client asks for Home again and leaves the tree. */
  type:
    | "write"
    | "create"
    | "move"
    | "delete"
    | "meta"
    | "task"
    | "notification"
    | "modules"
    | "home";
  id: string;
  /** rev of the content after a write — lets clients skip a GET when they
   *  already hold this rev */
  rev?: string;
  /** originating client's id (x-brain-client header). A client ignores its own
   *  echo instead of round-tripping a reload + rev-conflict toast at itself. */
  src?: string;
  /** Only on a `modules` event: what stands after the change. It is emitted
   *  with no `src`, so the shell's own-echo guard passes it to every tab, the
   *  one that flipped the switch included. */
  modules?: { mail: boolean; tasks: boolean };
}

export interface SequencedStoreEvent extends StoreEvent {
  sequence: number;
}

export interface StoreEventReplay {
  events: SequencedStoreEvent[];
  reconcile: boolean;
  latestSequence: number;
}

/** Bounded in-memory replay for short SSE disconnects. A cursor outside the
 * retained window requires a full client reconcile instead of pretending no
 * mutations happened. */
export class StoreEventJournal {
  private sequence = 0;
  private readonly events: SequencedStoreEvent[] = [];

  constructor(private readonly capacity = 256) {}

  append(event: StoreEvent): SequencedStoreEvent {
    const sequenced = { ...event, sequence: ++this.sequence };
    this.events.push(sequenced);
    if (this.events.length > this.capacity) this.events.shift();
    return sequenced;
  }

  latestSequence(): number {
    return this.sequence;
  }

  after(cursor: number): StoreEventReplay {
    const latestSequence = this.latestSequence();
    const earliestSequence = this.events[0]?.sequence ?? latestSequence + 1;
    const reconcile =
      !Number.isSafeInteger(cursor) ||
      cursor < 0 ||
      cursor > latestSequence ||
      cursor < earliestSequence - 1;

    return {
      events: reconcile ? [] : this.events.filter((event) => event.sequence > cursor),
      reconcile,
      latestSequence,
    };
  }
}

// One emitter shared across Next's separate module layers (route handlers vs
// RSC), same globalThis trick as the store singleton — otherwise an MCP write in
// one layer wouldn't reach the SSE stream in another.
const g = globalThis as unknown as {
  __brainEvents?: EventEmitter;
  __brainEventJournal?: StoreEventJournal;
};
export const brainEvents = g.__brainEvents ?? (g.__brainEvents = new EventEmitter());
const brainEventJournal =
  g.__brainEventJournal ?? (g.__brainEventJournal = new StoreEventJournal());
brainEvents.setMaxListeners(50);

export function latestStoreEventSequence(): number {
  return brainEventJournal.latestSequence();
}

export function replayStoreEvents(cursor: number): StoreEventReplay {
  return brainEventJournal.after(cursor);
}

export function emitStore(ev: StoreEvent): void {
  brainEvents.emit("change", brainEventJournal.append(ev));
}

/** The emitter's name for a mail event, beside `change`. */
export const MAIL_EVENT = "mail";

/** A change the mail service reported (`lib/mail/change-feed.ts`). On the
 *  same emitter as the store's events and deliberately OUTSIDE the journal:
 *  a background body cohort can report hundreds of ready bodies in a minute,
 *  and each would push a note event a reconnecting tab needs out of the 256
 *  it can replay. A tab that reconnects reads its mail again instead. */
export function emitMail(event: BrainMailEvent): void {
  brainEvents.emit(MAIL_EVENT, event);
}
