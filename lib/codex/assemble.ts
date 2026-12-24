import { z } from "zod";
import {
  homeWidgetInputSchema,
  overflowOf,
  type HomeAction,
  type HomeBlock,
  type HomeState,
  type HomeWidgetInput,
} from "@/lib/home/model";
import type { CodexFacts } from "./collect";

/** FROM AN ANSWER TO TILES.
 *
 *  Codex has read letters from strangers, so its answer is treated as one: it
 *  can name things only by the refs it was given, choose a press only from
 *  the few Home has, and say no more than a tile holds. Anything else is
 *  dropped, one line at a time, and what is left goes through the same
 *  schema and the same measure as a widget written over MCP. */

export const CODEX_WIDGET_PREFIX = "codex-";
export const CODEX_SUGGESTIONS = "codex-suggestions";
/** Past the next morning's run, so a skipped one leaves no hole. */
export const CODEX_TTL_HOURS = 25;
const MAX_WIDGETS = 2;

const PRESSES = ["open", "today", "tomorrow", "someday", "done"] as const;
type Press = (typeof PRESSES)[number];
const LABEL: Record<Press, string> = {
  open: "Open",
  today: "Today",
  tomorrow: "Tomorrow",
  someday: "Someday",
  done: "Done",
};

const words = z.string().nullish();
const press = z.enum(PRESSES).nullish().catch(null);
const blockSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), text: z.string(), strong: z.boolean().nullish() }),
  z.object({ type: z.literal("number"), value: z.string(), unit: words, note: words }),
  z.object({ type: z.literal("progress"), value: z.number(), note: words }),
  z.object({
    type: z.literal("bars"),
    items: z.array(z.object({ label: z.string(), value: z.number(), current: z.boolean().nullish() })),
  }),
  z.object({
    type: z.literal("list"),
    items: z.array(z.object({ text: z.string(), detail: words, ref: words, press })),
  }),
]);
const suggestionSchema = z.object({ ref: z.string(), press, text: z.string(), why: words });
const widgetSchema = z.object({
  id: z.string(),
  title: z.string(),
  size: z.enum(["small", "medium", "large"]),
  sticker: z.boolean().nullish(),
  relevance: z.number().nullish(),
  blocks: z.array(z.unknown()),
});
const answerSchema = z.object({
  headline: z.string(),
  suggestions: z.array(z.unknown()).catch([]),
  widgets: z.array(z.unknown()).catch([]),
});

function clip(text: string | null | undefined, max: number): string | undefined {
  const all = [...(text ?? "").replace(/\s+/g, " ").trim()];
  if (all.length === 0) return undefined;
  return all.length > max ? `${all.slice(0, max - 1).join("").trimEnd()}…` : all.join("");
}

/** What a press does. The ids come from the facts, so a ref nobody handed out,
 *  or a press that does not fit its thing, is no press at all. */
export function actionFor(
  press: Press | null | undefined,
  ref: string | null | undefined,
  facts: CodexFacts,
): HomeAction | undefined {
  const task = facts.tasks.find((entry) => entry.ref === ref);
  if (task) {
    if (press === "done") return { do: "complete_task", task: task.id };
    if (press === "open") return task.page ? { do: "open_page", page: task.page } : undefined;
    if (!press || task.when === press) return undefined;
    // Today's list already holds it, overdue ones included.
    if (press === "today" && [task.when, task.deadline].some((day) => day !== undefined && day <= facts.today)) {
      return undefined;
    }
    return { do: "move_task", task: task.id, to: press };
  }
  if (press !== "open") return undefined;
  const letter = facts.mail.find((entry) => entry.ref === ref);
  if (letter) return { do: "open_mail", account: letter.account, thread: letter.thread };
  const note = facts.notes.find((entry) => entry.ref === ref);
  return note ? { do: "open_page", page: note.page } : undefined;
}

function blockFrom(raw: unknown, facts: CodexFacts): HomeBlock | null {
  const parsed = blockSchema.safeParse(raw);
  if (!parsed.success) return null;
  const block = parsed.data;
  switch (block.type) {
    case "text": {
      const text = clip(block.text, 400);
      return text ? { type: "text", text, strong: block.strong || undefined } : null;
    }
    case "number": {
      const value = clip(block.value, 8);
      return value
        ? { type: "number", value, unit: clip(block.unit, 16), note: clip(block.note, 80) }
        : null;
    }
    case "progress":
      return Number.isFinite(block.value)
        ? { type: "progress", value: Math.min(1, Math.max(0, block.value)), note: clip(block.note, 80) }
        : null;
    case "bars": {
      const items = block.items.slice(0, 12).flatMap((item) => {
        const label = clip(item.label, 4);
        return label && Number.isFinite(item.value) && item.value >= 0
          ? [{ label, value: item.value, current: item.current || undefined }]
          : [];
      });
      return items.length > 1 ? { type: "bars", items } : null;
    }
    case "list": {
      const items = block.items.slice(0, 6).flatMap((item) => {
        const text = clip(item.text, 80);
        if (!text) return [];
        const action = actionFor(item.press, item.ref, facts);
        const label = action && item.press && item.press !== "open" ? LABEL[item.press] : undefined;
        return [{ text, detail: clip(item.detail, 80), action, label }];
      });
      return items.length > 0 ? { type: "list", items } : null;
    }
  }
}

/** The smallest size from the asked one up that loses no line, or null. */
function fitted(widget: HomeWidgetInput): HomeWidgetInput | null {
  const sizes = ["small", "medium", "large"] as const;
  for (const size of sizes.slice(sizes.indexOf(widget.size))) {
    // Through JSON, so an absent key is absent and not undefined.
    const parsed = homeWidgetInputSchema.safeParse(JSON.parse(JSON.stringify({ ...widget, size })));
    if (!parsed.success) return null;
    if (overflowOf(parsed.data) === 0) return parsed.data;
  }
  return null;
}

export interface CodexTiles {
  readonly headline: string | null;
  readonly widgets: readonly HomeWidgetInput[];
  readonly remove: readonly string[];
}

/** Null when the answer is not one at all. */
export function assemble(raw: unknown, facts: CodexFacts, home: HomeState): CodexTiles | null {
  const parsed = answerSchema.safeParse(raw);
  if (!parsed.success) return null;
  const answer = parsed.data;
  const widgets: HomeWidgetInput[] = [];

  const used = new Set<string>();
  const found = answer.suggestions.flatMap((entry) => {
    const suggestion = suggestionSchema.safeParse(entry);
    if (!suggestion.success) return [];
    const { ref, press, text: said, why } = suggestion.data;
    const text = clip(said, 80);
    const action = actionFor(press, ref, facts);
    if (!text || !press || !action || used.has(ref)) return [];
    used.add(ref);
    return [{ text, detail: clip(why, 80), label: LABEL[press], action }];
  });
  // Two fill a medium tile and four or five a large one. Three would leave a
  // third of a large tile empty, so the weakest waits.
  const items = found.slice(0, found.length > 3 ? 5 : 2);
  if (items.length > 0) {
    const tile = fitted({
      id: CODEX_SUGGESTIONS,
      title: "Suggestions",
      size: "medium",
      relevance: 0.9,
      ttlHours: CODEX_TTL_HOURS,
      blocks: [{ type: "list", items }],
    });
    if (tile) widgets.push(tile);
  }

  let sticker = false;
  for (const entry of answer.widgets.slice(0, MAX_WIDGETS)) {
    const widget = widgetSchema.safeParse(entry);
    if (!widget.success) continue;
    const slug = widget.data.id
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^(?:-*codex-)+|^-+/g, "")
      .slice(0, 40)
      .replace(/-+$/, "");
    const id = CODEX_WIDGET_PREFIX + slug;
    const title = clip(widget.data.title, 40);
    const blocks = widget.data.blocks.slice(0, 5).flatMap((block) => blockFrom(block, facts) ?? []);
    if (!slug || !title || blocks.length === 0 || widgets.some((other) => other.id === id)) continue;
    const yellow: boolean = widget.data.sticker === true && !sticker;
    const tile = fitted({
      id,
      title,
      size: widget.data.size,
      background: yellow ? "sticker" : "plain",
      relevance: Math.min(1, Math.max(0, widget.data.relevance ?? 0.5)),
      ttlHours: CODEX_TTL_HOURS,
      blocks,
    });
    if (!tile) continue;
    sticker ||= yellow;
    widgets.push(tile);
  }

  const kept = widgets.filter((widget) => !home.hidden.includes(widget.id));
  return {
    headline: clip(answer.headline, 80) ?? null,
    widgets: kept,
    // What was not written again has nothing new to say. A pinned one stays
    // until its own time runs out: the owner asked to see it.
    remove: home.widgets
      .map((widget) => widget.id)
      .filter(
        (id) =>
          id.startsWith(CODEX_WIDGET_PREFIX) &&
          !kept.some((widget) => widget.id === id) &&
          !home.pinned.includes(id),
      ),
  };
}
