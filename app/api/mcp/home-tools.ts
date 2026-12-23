import type { createMcpHandler } from "mcp-handler";
import { z } from "zod";
import { getStore, isHomeWidgetError } from "@/lib/store";
import {
  HOME_WIDGET_MAX,
  HOME_WIDGET_TTL_HOURS,
  HOME_WIDGET_TTL_MAX_HOURS,
  homeWidgetShape,
  type HomeWidgetInput,
} from "@/lib/home/model";
import { appendMcpActivity } from "@/lib/mcp/activity-log";
import {
  clientNameOf,
  hasScope,
  hints,
  insufficientScope,
  refusal,
  STORE_FAILED,
  storeFailed,
  text,
} from "./tool-kit";

/** THE FOUR HOME TOOLS. An agent describes a tile and Brain draws it
 *  (`lib/home/model.ts`), so there is nothing to lint and nothing to run.
 *
 *  They log an activity line like every other write, and `agent-producer.ts`
 *  does not list them, so a widget refreshed three times a day does not ring
 *  the bell three times a day. */

type McpToolServer = Parameters<Parameters<typeof createMcpHandler>[0]>[0];
type ToolExtra = { authInfo?: { scopes: string[]; clientId?: string } };
type Answer = ReturnType<typeof text> & { isError?: boolean };

function homeRefusal(error: unknown): { answer: Answer; outcome: string } {
  if (isHomeWidgetError(error)) {
    return { answer: refusal(error.message, error.code), outcome: error.code };
  }
  return { answer: storeFailed("Home could not be saved"), outcome: STORE_FAILED };
}

async function homeWrite(extra: ToolExtra, tool: string, work: (by: string) => Promise<unknown>) {
  if (!hasScope(extra, "brain:write")) return insufficientScope("brain:write");
  // The grant's name is a nicety: a state store that cannot be read costs the
  // name on the tile rather than the tile.
  const client = await clientNameOf(extra).catch(() => "Unknown app");
  let result: { answer: Answer; outcome: string };
  try {
    result = { answer: text(await work(client)), outcome: "ok" };
  } catch (error) {
    result = homeRefusal(error);
  }
  try {
    await appendMcpActivity({ at: new Date().toISOString(), client, tool, outcome: result.outcome });
  } catch {
    // The write already landed, and a missing line must not make the agent
    // send it again.
  }
  return result.answer;
}

export function registerHomeTools(server: McpToolServer): void {
  server.registerTool(
    "list_home_widgets",
    {
      title: "List Home's widgets",
      description:
        "The widgets agents have put on the owner's Home, the headline, and which tiles the owner pinned or hid. " +
        "Read it before writing: replace a widget under its own id instead of adding a second one about the same thing, " +
        "and leave alone what the owner hid.",
      inputSchema: {},
      annotations: hints("read keeps idempotent local"),
    },
    async () => {
      try {
        const store = await getStore();
        return text({ ...(await store.homeState()), limit: HOME_WIDGET_MAX });
      } catch {
        return storeFailed();
      }
    },
  );

  server.registerTool(
    "write_home_widget",
    {
      title: "Put a widget on Home",
      description:
        "Create or replace one tile on the owner's Home. You describe it and Brain draws it: a title, a size and one to five blocks " +
        "(text, number, list, bars, progress, image, actions). There is no HTML, colour or icon to choose. " +
        "Write one only when it says something the owner can use today; an empty Home is better than a filled one. " +
        "A press can open a page or a letter, complete a task, or move it to today, tomorrow or Someday. " +
        "It is refused when it would not fit its size or points at something that is not there. " +
        "Read docs/home-widgets.md for the blocks and examples.",
      inputSchema: {
        ...homeWidgetShape,
        id: homeWidgetShape.id.describe("a stable name in lowercase and hyphens; the same id replaces the tile"),
        relevance: homeWidgetShape.relevance.describe(
          "0 to 1: how much it matters today. It never outranks an overdue task or a tile the owner pinned",
        ),
        hours: homeWidgetShape.hours.describe("only show it between these hours on the owner's clock"),
        ttlHours: z
          .number()
          .min(1)
          .max(HOME_WIDGET_TTL_MAX_HOURS)
          .optional()
          .describe(`how long it stays, ${HOME_WIDGET_TTL_HOURS} hours unless you say`),
      },
      annotations: hints("write keeps idempotent local"),
    },
    async (input: HomeWidgetInput, extra: ToolExtra) =>
      homeWrite(extra, "write_home_widget", async (by) => {
        const store = await getStore();
        const { widget, hidden } = await store.writeHomeWidget(input, by, "mcp");
        return { id: widget.id, expires: widget.expires, hidden };
      }),
  );

  server.registerTool(
    "delete_home_widget",
    {
      title: "Take a widget off Home",
      description: "Remove one agent-written tile by id. Brain's own tiles are the owner's to hide.",
      inputSchema: { id: z.string() },
      annotations: hints("write keeps idempotent local"),
    },
    async ({ id }: { id: string }, extra: ToolExtra) =>
      homeWrite(extra, "delete_home_widget", async () => {
        await (await getStore()).deleteHomeWidget(id, "mcp");
        return { ok: true };
      }),
  );

  server.registerTool(
    "set_home_headline",
    {
      title: "Write Home's headline",
      description:
        "The one line in large type over Home, in the owner's language, up to 80 characters and best under 40. " +
        "Say the one thing about this day, not a greeting. Pass null to give the line back to Brain's own count.",
      inputSchema: {
        text: z.string().max(200).nullable(),
        ttlHours: z.number().min(1).max(36).optional().describe("how long it stands, 12 hours unless you say"),
      },
      annotations: hints("write keeps idempotent local"),
    },
    async (
      { text: line, ttlHours }: { text: string | null; ttlHours?: number },
      extra: ToolExtra,
    ) =>
      homeWrite(extra, "set_home_headline", async (by) => {
        await (await getStore()).setHomeHeadline(line, by, ttlHours, "mcp");
        return { ok: true };
      }),
  );
}
