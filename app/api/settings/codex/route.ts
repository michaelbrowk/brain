import { NextResponse } from "next/server";
import { CodexServiceError, createCodexClient, type CodexStatus } from "@/lib/codex/client";
import { clearCodexTiles, isCodexRunning, runCodex, tickCodex } from "@/lib/codex/run";
import { nextRun } from "@/lib/codex/schedule";
import { CODEX_OFF, readCodexSettings, updateCodexSettings } from "@/lib/codex/settings";
import { readBoundedText } from "@/lib/oauth/http";
import { captureTimeZone, readModules, readTimeZone } from "@/lib/owner-settings";

/** The Codex group in Settings. Reached only with the owner's session: the
 *  proxy walls every `/api/*` path it does not exempt, and no agent has a
 *  tool that leads here. The one-time code passes through this answer to the
 *  owner's screen; the sign-in it is traded for never leaves the service. */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const HEADERS = { "Cache-Control": "private, no-store" };
const MAX_BODY_BYTES = 256;
const ACTIONS = ["connect", "cancel", "disconnect", "refresh"] as const;

const refuse = (error: string, status: number) =>
  NextResponse.json({ error }, { status, headers: HEADERS });

async function answer(service: CodexStatus | null) {
  const [settings, zone, modules] = await Promise.all([
    readCodexSettings(),
    readTimeZone(),
    readModules(),
  ]);
  const connected = service?.state === "connected";
  return NextResponse.json(
    {
      available: service !== null,
      supported: service?.supported ?? false,
      state: service?.state ?? "disconnected",
      progress: service?.progress ?? null,
      login: service?.login ?? null,
      problem: service?.problem ?? null,
      enabled: settings.enabled,
      mail: settings.mail,
      notes: settings.notes,
      mailModule: modules.mail,
      running: isCodexRunning(),
      updated: settings.updated,
      runProblem: settings.problem,
      next: settings.enabled && connected ? nextRun(Date.now(), zone ?? "UTC") : null,
    },
    { headers: HEADERS },
  );
}

const statusOrNull = () =>
  createCodexClient()
    .status()
    .catch(() => null);

export async function GET() {
  const service = await statusOrNull();
  // The screen is what notices the sign-in, so the first tiles come at once
  // and not on the timer's next minute.
  if (service?.state === "connected") {
    const { updated, tried } = await readCodexSettings();
    if (updated === null && tried === null) void tickCodex().catch(() => undefined);
  }
  return answer(service);
}

async function body(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const value: unknown = JSON.parse(await readBoundedText(request, MAX_BODY_BYTES));
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  const input = await body(request);
  const action = ACTIONS.find((known) => known === input?.action);
  if (!input || !action) return refuse("bad_request", 400);
  const client = createCodexClient();
  try {
    if (action === "refresh") {
      if (!(await readCodexSettings()).enabled) return refuse("not_connected", 409);
      void runCodex({ force: true });
      return await answer(await statusOrNull());
    }
    if (action === "connect") {
      if (typeof input.zone === "string") await captureTimeZone(input.zone);
      const service = await client.connect();
      // A fresh start, whatever an earlier connection left behind. The two
      // switches are the owner's and stay.
      const { mail, notes } = await readCodexSettings();
      await updateCodexSettings({ ...CODEX_OFF, enabled: true, mail, notes });
      return await answer(service);
    }
    // Off first, so nothing is written to Home after it has been cleared.
    await updateCodexSettings({ enabled: false });
    if (action === "cancel") return await answer(await client.cancel());
    await clearCodexTiles();
    const service = await client.disconnect();
    await updateCodexSettings({ updated: null, tried: null, problem: null, failures: 0, digest: null, headline: null });
    return await answer(service);
  } catch (error) {
    if (error instanceof CodexServiceError) return refuse(error.code, 502);
    throw error;
  }
}

/** One switch or both, and nothing else. */
export async function PUT(request: Request) {
  const input = await body(request);
  const named = Object.entries(input ?? {});
  if (
    named.length === 0 ||
    named.some(([key, value]) => (key !== "mail" && key !== "notes") || typeof value !== "boolean")
  ) {
    return refuse("bad_request", 400);
  }
  await updateCodexSettings(Object.fromEntries(named));
  return answer(await statusOrNull());
}
