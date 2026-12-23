import { z } from "zod";

/** A WIDGET AN AGENT WROTE, AS DATA.
 *
 *  The agent says what is on the tile and Brain draws it. There is no markup,
 *  no colour and no icon in here on purpose: that is what makes a tile nobody
 *  has seen before look like the ones beside it, follow the dark theme and
 *  hold on a phone, and it is what keeps a widget from being code. Something
 *  that needs to be a small program is an app page (`docs/apps.md`), and a
 *  widget can open one.
 *
 *  `docs/home-widgets.md` says the same to the agent, with examples.
 */

export const HOME_WIDGET_MAX = 12;
export const HOME_WIDGET_MAX_BYTES = 8 * 1024;
export const HOME_WIDGET_TTL_HOURS = 36;
export const HOME_WIDGET_TTL_MAX_HOURS = 14 * 24;

/** Brain's own tiles. An agent cannot write one, and the owner can pin or
 *  hide one, so the names are known on both sides. */
export const BUILT_IN_WIDGETS = [
  "today",
  "calendar",
  "mail",
  "recent",
  "week",
  "stuck",
  "sticker",
  "photo",
] as const;

export const HOME_WIDGET_ID_RE = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/;

export function isBuiltInWidget(id: string): boolean {
  return (BUILT_IN_WIDGETS as readonly string[]).includes(id);
}

/** One line of text: collapsed and trimmed, so a newline cannot push a tile's
 *  layout around and a string of spaces is an empty one. */
const line = (max: number) =>
  z
    .string()
    .transform((value) => value.replace(/\s+/g, " ").trim())
    .pipe(z.string().min(1).max(max));

const id = z.string().min(1).max(200);

/** What a press may do. Opening something, or one of the four task changes a
 *  row on Home can already make. Nothing here sends, deletes or writes a
 *  page, so the worst a wrong suggestion costs is an Undo. */
export const homeActionSchema = z.discriminatedUnion("do", [
  z.object({ do: z.literal("open_page"), page: id }).strict(),
  z.object({ do: z.literal("open_mail"), account: id, thread: id }).strict(),
  z.object({ do: z.literal("complete_task"), task: id }).strict(),
  z
    .object({
      do: z.literal("move_task"),
      task: id,
      to: z.enum(["today", "tomorrow", "someday"]),
    })
    .strict(),
]);
export type HomeAction = z.infer<typeof homeActionSchema>;

/** A picture already in this notebook. Never another site's: a remote image
 *  would tell its host every time the owner opens Home. */
export const homeImageSchema = z
  .string()
  .max(300)
  .regex(/^\/_attachments(?:-v2)?\/[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/)
  .refine((value) => !value.split("/").includes(".."), "not an attachment");

const blockSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), text: line(400), strong: z.boolean().optional() }).strict(),
  z
    .object({
      type: z.literal("number"),
      value: line(8),
      unit: line(16).optional(),
      note: line(80).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("list"),
      items: z
        .array(
          z
            .object({
              text: line(140),
              detail: line(140).optional(),
              /** With a label the action is a button at the end of the row;
               *  without one the row itself is the press. */
              label: line(16).optional(),
              action: homeActionSchema.optional(),
            })
            .strict()
            .refine((item) => !item.label || item.action, "a label needs an action"),
        )
        .min(1)
        .max(7),
    })
    .strict(),
  z
    .object({
      type: z.literal("bars"),
      items: z
        .array(
          z
            .object({
              label: line(4),
              value: z.number().finite().min(0),
              current: z.boolean().optional(),
            })
            .strict(),
        )
        .min(2)
        .max(12),
    })
    .strict(),
  z
    .object({
      type: z.literal("progress"),
      value: z.number().min(0).max(1),
      note: line(80).optional(),
    })
    .strict(),
  z.object({ type: z.literal("image"), src: homeImageSchema, alt: line(140) }).strict(),
  z
    .object({
      type: z.literal("actions"),
      items: z.array(z.object({ label: line(24), action: homeActionSchema }).strict()).min(1).max(3),
    })
    .strict(),
]);
export type HomeBlock = z.infer<typeof blockSchema>;

const hour = z.number().int().min(0).max(23);

const shape = {
  id: z
    .string()
    .regex(HOME_WIDGET_ID_RE)
    .refine((value) => !isBuiltInWidget(value) && value !== "layout", "that name is Brain's own"),
  title: line(40),
  size: z.enum(["small", "medium", "large"]),
  background: z.enum(["plain", "sticker", "picture"]).default("plain"),
  /** The picture a `picture` background stands on. */
  picture: homeImageSchema.optional(),
  relevance: z.number().min(0).max(1).default(0.5),
  /** The hours it is worth seeing, on the owner's clock. `from` 22 and `to` 6
   *  runs over midnight; `to` is the hour it stops. */
  hours: z.object({ from: hour, to: hour }).strict().optional(),
  blocks: z.array(blockSchema).min(1).max(5),
};

/** What an agent sends. */
export const homeWidgetInputSchema = z
  .object({ ...shape, ttlHours: z.number().min(1).max(HOME_WIDGET_TTL_MAX_HOURS).optional() })
  .strict();
export type HomeWidgetInput = z.input<typeof homeWidgetInputSchema>;
export const homeWidgetShape = shape;

/** What a widget's file holds. */
export const homeWidgetSchema = z
  .object({
    schema: z.literal(1),
    ...shape,
    by: z.string().max(200),
    updated: z.string().datetime(),
    expires: z.string().datetime(),
  })
  .strict();
export type HomeWidgetRecord = z.infer<typeof homeWidgetSchema>;

export const homeLayoutSchema = z
  .object({
    schema: z.literal(1),
    pinned: z.array(z.string().regex(HOME_WIDGET_ID_RE)).max(40).default([]),
    hidden: z.array(z.string().regex(HOME_WIDGET_ID_RE)).max(40).default([]),
    headline: z
      .object({ text: line(80), by: z.string().max(200), expires: z.string().datetime() })
      .strict()
      .optional(),
  })
  .strict();
export type HomeLayout = z.infer<typeof homeLayoutSchema>;
export type HomePlace = "pinned" | "hidden" | "auto";

export interface HomeState {
  readonly headline: string | null;
  readonly widgets: readonly HomeWidgetRecord[];
  readonly pinned: readonly string[];
  readonly hidden: readonly string[];
}

export function actionsOf(widget: Pick<HomeWidgetRecord, "blocks">): HomeAction[] {
  return widget.blocks.flatMap((block) => {
    if (block.type === "actions") return block.items.map((item) => item.action);
    if (block.type === "list") return block.items.flatMap((item) => item.action ?? []);
    return [];
  });
}

/** Whether a widget is worth seeing at this hour. */
export function inHours(widget: Pick<HomeWidgetRecord, "hours">, now: number): boolean {
  if (!widget.hours) return true;
  const { from, to } = widget.hours;
  if (from === to) return true;
  return from < to ? now >= from && now < to : now >= from || now < to;
}

// ── Does it fit ──────────────────────────────────────────────────────────
//
// A tile does not scroll and does not grow, so a widget with a line too many
// would lose it under the edge with nobody told. The heights below are the
// ones `.brain-block-*` draws in app/globals.css, and the widths are the
// narrowest phone's, which is where text wraps soonest.

const ROOM = { small: 132, medium: 132, large: 310 } as const;
const COLUMNS = { small: 15, medium: 34, large: 34 } as const;
const TITLE = 22;
const GAP = 8;

function heightOf(block: HomeBlock, size: keyof typeof ROOM): number {
  const lines = (text: string, wide: number) => Math.ceil([...text].length / wide);
  switch (block.type) {
    case "text":
      return lines(block.text, COLUMNS[size]) * 20;
    case "number":
      return 48 + (block.note ? 18 * lines(block.note, COLUMNS[size] + 2) : 0);
    case "list":
      return block.items.reduce((sum, item) => sum + (item.detail ? 42 : 30), 0);
    case "bars":
      return 72;
    case "progress":
      return 12 + (block.note ? 20 : 0);
    case "image":
      return 64;
    case "actions":
      return size === "small" ? 32 * block.items.length : 32;
  }
}

/** Pixels past the tile's edge, or 0 when it fits. */
export function overflowOf(widget: Pick<HomeWidgetRecord, "blocks" | "size">): number {
  const tall =
    TITLE +
    widget.blocks.reduce((sum, block) => sum + heightOf(block, widget.size), 0) +
    GAP * (widget.blocks.length - 1);
  return Math.max(0, tall - ROOM[widget.size]);
}
