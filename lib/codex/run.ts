import { createHash } from "node:crypto";
import { readModules, readTimeZone } from "@/lib/owner-settings";
import { getStore } from "@/lib/store";
import { assemble, CODEX_SUGGESTIONS, CODEX_TTL_HOURS, CODEX_WIDGET_PREFIX } from "./assemble";
import { CodexServiceError, createCodexClient, type CodexClient } from "./client";
import { collectFacts, factsToSend, type CollectPort } from "./collect";
import { CODEX_PROMPT } from "./prompt";
import { isDue } from "./schedule";
import { CODEX_ANSWER_SCHEMA } from "./schema";
import { readCodexSettings, updateCodexSettings } from "./settings";

/** ONE RUN: gather, ask, check, draw.
 *
 *  Codex takes a minute or so, and the owner may do anything in it, so what
 *  was true before the question is asked again after it. */

const TICK_MS = 60_000;
const FIRST_TICK_MS = 45_000;
const BY = "Codex";

async function collectPort(): Promise<CollectPort> {
  const store = await getStore();
  // Built when it is asked for, never before: the constructor refuses a
  // malformed socket path, and an owner without Mail has no use for one.
  const mail = async () =>
    (await import("@/lib/mail/brain-mail-client")).createBrainMailClient();
  return {
    tasks: () => store.allTaskViews(),
    tree: () => store.getTree(),
    markdown: async (id) => (await store.readPage(id)).markdown,
    accounts: async () => (await (await mail()).listAccounts()).accounts,
    letters: async (accountId) =>
      (await (await mail()).listMailboxThreads(accountId, "inbox", { view: "people", limit: 15 })).items,
  };
}

export interface RunOptions {
  /** The owner pressed Refresh: ask even if nothing has changed. */
  readonly force?: boolean;
  readonly client?: CodexClient;
  readonly port?: CollectPort;
  readonly now?: () => number;
}

/** On `globalThis`, because Next gives the timer and the settings route a
 *  copy of this module each, and one run at a time means one. */
const held = globalThis as unknown as { __brainCodexRun?: Promise<void> | null };

export function isCodexRunning(): boolean {
  return Boolean(held.__brainCodexRun);
}

/** Never rejects: how it went is in the settings. */
export function runCodex(options: RunOptions = {}): Promise<void> {
  held.__brainCodexRun ??= work(options).finally(() => {
    held.__brainCodexRun = null;
  });
  return held.__brainCodexRun;
}

async function work({ force = false, client = createCodexClient(), port, now = Date.now }: RunOptions) {
  const started = now();
  const settings = await readCodexSettings();
  if (!settings.enabled) return;
  try {
    const zone = (await readTimeZone()) ?? "UTC";
    const store = await getStore();
    const facts = await collectFacts(
      port ?? (await collectPort()),
      { mail: settings.mail, notes: settings.notes, modules: await readModules() },
      started,
      zone,
    );
    const sent = factsToSend(facts);
    const digest = createHash("sha256").update(JSON.stringify(sent)).digest("hex");
    const done = { updated: started, tried: started, problem: null, failures: 0, digest };
    if (!force && digest === settings.digest) {
      await updateCodexSettings(done);
      return;
    }

    const before = await store.homeState(started);
    const clock = (options: Intl.DateTimeFormatOptions) =>
      new Intl.DateTimeFormat("en-GB", { timeZone: zone, ...options }).format(started);
    const answer = await client.run({
      prompt: CODEX_PROMPT,
      schema: CODEX_ANSWER_SCHEMA,
      input: JSON.stringify({
        ...sent,
        weekday: clock({ weekday: "long" }),
        time: clock({ hour: "2-digit", minute: "2-digit" }),
        widgets: before.widgets
          .filter((widget) => widget.id.startsWith(CODEX_WIDGET_PREFIX) && widget.id !== CODEX_SUGGESTIONS)
          .map((widget) => ({ id: widget.id, title: widget.title, pinned: before.pinned.includes(widget.id) })),
        hidden: before.hidden.filter((id) => id.startsWith(CODEX_WIDGET_PREFIX)),
      }),
    });

    // Disconnected while Codex was thinking: its answer has nowhere to go.
    if (!(await readCodexSettings()).enabled) return;
    const tiles = assemble(answer, facts, await store.homeState(now()));
    if (!tiles) throw new CodexServiceError("bad_answer");
    for (const id of tiles.remove) await store.deleteHomeWidget(id, "codex").catch(() => undefined);
    for (const widget of tiles.widgets) {
      // A task finished in that minute takes its tile with it, not the run.
      await store.writeHomeWidget(widget, BY, "codex").catch((error: unknown) => {
        console.warn(`[brain/codex] ${widget.id} was not drawn: ${reason(error)}`);
      });
    }
    if (tiles.headline) await store.setHomeHeadline(tiles.headline, BY, CODEX_TTL_HOURS, "codex");
    await updateCodexSettings({ ...done, headline: tiles.headline ?? settings.headline });
  } catch (error) {
    const problem = error instanceof CodexServiceError ? error.code : "failed";
    console.warn(`[brain/codex] the run did not finish: ${reason(error)}`);
    await updateCodexSettings({ tried: started, problem, failures: settings.failures + 1 }).catch(
      (cause: unknown) => console.warn(`[brain/codex] the settings could not be written: ${reason(cause)}`),
    );
  }
}

/** Takes Codex off Home: its tiles, and its line if it still stands there. */
export async function clearCodexTiles(): Promise<void> {
  const store = await getStore();
  const [home, { headline }] = await Promise.all([store.homeState(), readCodexSettings()]);
  for (const { id } of home.widgets) {
    if (id.startsWith(CODEX_WIDGET_PREFIX)) await store.deleteHomeWidget(id, "codex").catch(() => undefined);
  }
  if (headline !== null && home.headline === headline) await store.setHomeHeadline(null, BY, undefined, "codex");
}

function reason(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

/** Runs when a time has passed and Codex is signed in. */
export async function tickCodex(options: RunOptions = {}): Promise<void> {
  const now = (options.now ?? Date.now)();
  const settings = await readCodexSettings();
  if (!settings.enabled || isCodexRunning()) return;
  if (!isDue(now, (await readTimeZone()) ?? "UTC", settings)) return;
  const status = await (options.client ?? createCodexClient()).status().catch(() => null);
  // Not there or not signed in yet is not a run that failed: ask again in a
  // minute. The settings pane shows the same answer for itself.
  if (status?.state !== "connected" || status.running) return;
  await runCodex(options);
}

/** Boot-time timer. Returns a disposer. Costs one small file read a minute
 *  until an owner connects Codex. */
export function scheduleCodex(): () => void {
  if (process.env.NODE_ENV === "test") return () => {};
  const tick = () =>
    void tickCodex().catch((error: unknown) => console.warn(`[brain/codex] ${reason(error)}`));
  let interval: NodeJS.Timeout | null = null;
  const first = setTimeout(() => {
    tick();
    interval = setInterval(tick, TICK_MS);
    interval.unref();
  }, FIRST_TICK_MS);
  first.unref();
  return () => {
    clearTimeout(first);
    if (interval) clearInterval(interval);
  };
}
