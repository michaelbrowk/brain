import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CodexServiceError } from "@/lib/codex/client";

const mocks = vi.hoisted(() => ({
  service: { status: vi.fn(), connect: vi.fn(), cancel: vi.fn(), disconnect: vi.fn() },
  runCodex: vi.fn(async () => undefined),
  tickCodex: vi.fn(async () => undefined),
  clearCodexTiles: vi.fn(async () => undefined),
}));
vi.mock("@/lib/codex/client", async () => ({
  ...(await vi.importActual<typeof import("@/lib/codex/client")>("@/lib/codex/client")),
  createCodexClient: () => mocks.service,
}));
vi.mock("@/lib/codex/run", () => ({
  isCodexRunning: () => false,
  runCodex: mocks.runCodex,
  tickCodex: mocks.tickCodex,
  clearCodexTiles: mocks.clearCodexTiles,
}));
const { GET, POST, PUT } = await import("./route");
const { readCodexSettings } = await import("@/lib/codex/settings");

const status = (state: string) => ({ state, supported: true, login: null, progress: null, problem: null });
const send = (handler: typeof POST, body: unknown) =>
  handler(new Request("http://brain.test/api/settings/codex", { method: "POST", body: JSON.stringify(body) }));

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "brain-codex-route-"));
  vi.stubEnv("BRAIN_SETTINGS_STATE_DIR", dir);
  vi.clearAllMocks();
  mocks.service.status.mockResolvedValue(status("connected"));
  mocks.service.connect.mockResolvedValue(status("installing"));
  mocks.service.cancel.mockResolvedValue(status("disconnected"));
  mocks.service.disconnect.mockResolvedValue(status("disconnected"));
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await fs.rm(dir, { recursive: true, force: true });
});

describe("/api/settings/codex", () => {
  it("is off until the owner connects, and says so when there is no service", async () => {
    mocks.service.status.mockRejectedValue(new CodexServiceError("unavailable"));
    const response = await GET();
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await response.json()).toMatchObject({ available: false, enabled: false, state: "disconnected" });
    expect((await send(POST, { action: "refresh" })).status).toBe(409);
    expect(mocks.runCodex).not.toHaveBeenCalled();
  });

  it("connects, runs, and disconnects without a trace", async () => {
    expect(await (await send(POST, { action: "connect", zone: "Europe/Lisbon" })).json()).toMatchObject({
      enabled: true,
      state: "installing",
    });
    expect(await (await GET()).json()).toMatchObject({ enabled: true, state: "connected", next: expect.any(Number) });
    expect(mocks.tickCodex).toHaveBeenCalledOnce();
    await send(POST, { action: "refresh" });
    expect(mocks.runCodex).toHaveBeenCalledWith({ force: true });

    mocks.clearCodexTiles.mockImplementation(async () => {
      expect((await readCodexSettings()).enabled).toBe(false);
    });
    expect(await (await send(POST, { action: "disconnect" })).json()).toMatchObject({ enabled: false });
    expect(mocks.clearCodexTiles).toHaveBeenCalledOnce();
    expect(mocks.service.disconnect).toHaveBeenCalledOnce();
  });

  it("stays off when the service does not answer", async () => {
    mocks.service.connect.mockRejectedValue(new CodexServiceError("unavailable"));
    const response = await send(POST, { action: "connect" });
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: "unavailable" });
    expect((await readCodexSettings()).enabled).toBe(false);
  });

  it("flips the two switches and nothing else, and keeps them over a new connection", async () => {
    expect(await (await send(PUT, { mail: false })).json()).toMatchObject({ mail: false, notes: true });
    await send(POST, { action: "connect" });
    expect(await readCodexSettings()).toMatchObject({ enabled: true, mail: false });
    for (const body of [{}, { enabled: true }, { mail: "no" }, { mail: true, headline: "x" }, null, []]) {
      expect((await send(PUT, body)).status, JSON.stringify(body)).toBe(400);
    }
    expect((await send(POST, { action: "run" })).status).toBe(400);
  });
});
