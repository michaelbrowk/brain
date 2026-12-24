import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { CodexProblem, type createCodex } from "../../codex-service/codex.mjs";
import { createCodexServer } from "../../codex-service/main.mjs";
import { CodexServiceError, createCodexClient } from "./client";

// Both ends of the socket are ours, so they are tested against each other.
it("speaks to the service, passes on its word for a failure, and has one for silence", async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "brain-codex-client-"));
  const socket = path.join(dir, "s");
  const run = vi.fn(async (ask: { input: string }) => {
    if (ask.input === "fail") throw new CodexProblem("usage_limit");
    return { headline: "Hi" };
  });
  const server = createCodexServer({
    status: () => ({ state: "connected" }),
    run,
  } as unknown as ReturnType<typeof createCodex>);
  await new Promise<void>((resolve) => server.listen(socket, resolve));
  const client = createCodexClient(socket);
  try {
    expect(await client.status()).toEqual({ state: "connected" });
    const ask = { prompt: "p", schema: {}, input: "ok" };
    expect(await client.run(ask)).toEqual({ headline: "Hi" });
    expect(run).toHaveBeenCalledWith(ask);
    await expect(client.run({ ...ask, input: "fail" })).rejects.toEqual(new CodexServiceError("usage_limit"));
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(dir, { recursive: true, force: true });
    vi.restoreAllMocks();
  }
  await expect(client.status()).rejects.toMatchObject({ code: "unavailable" });
});
