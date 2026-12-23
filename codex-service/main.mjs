#!/usr/bin/env node
// Codex beside Brain, behind a Unix socket and in a process of its own.
//
// It holds one secret, the owner's ChatGPT sign-in, and is given nothing else:
// no notes folder, no mail, no Brain password, no Brain address. Brain sends
// it a text and gets JSON back. `docs/codex.md` has the whole of it.
import { chmodSync, mkdirSync, realpathSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CodexProblem, createCodex } from "./codex.mjs";

const MAX_BODY_BYTES = 1024 * 1024;
/** Under systemd the socket starts this process again on the next question,
 *  so an idle one gives its memory back, and an updated Brain is answered by
 *  the updated service. */
const IDLE_EXIT_MS = 5 * 60_000;

const STATUS = { busy: 409, signed_out: 409, too_large: 413, bad_request: 400, timeout: 504 };

async function readBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new CodexProblem("too_large");
    chunks.push(chunk);
  }
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new CodexProblem("bad_request");
  }
  if (
    typeof body?.prompt !== "string" || body.prompt === "" || typeof body.input !== "string" ||
    typeof body.schema !== "object" || body.schema === null
  ) {
    throw new CodexProblem("bad_request");
  }
  return body;
}

/** @param {ReturnType<typeof createCodex>} codex */
export function createCodexServer(codex) {
  const routes = {
    "GET /v1/status": () => codex.status(),
    "POST /v1/connect": () => codex.connect(),
    "POST /v1/cancel": () => codex.cancel(),
    "POST /v1/disconnect": () => codex.disconnect(),
    "POST /v1/run": async (request) => ({ answer: await codex.run(await readBody(request)) }),
  };
  return createServer((request, response) => {
    const name = `${request.method} ${request.url}`;
    const send = (status, value) => {
      if (response.destroyed) return;
      response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
      response.end(JSON.stringify(value));
    };
    if (!Object.hasOwn(routes, name)) return send(404, { error: "not_found" });
    Promise.resolve()
      .then(() => routes[name](request))
      .then(
        (value) => send(200, value),
        (error) => {
          const code = error instanceof CodexProblem ? error.code : "failed";
          console.error(`[brain/codex] ${name}: ${error?.message ?? error}`);
          send(STATUS[code] ?? 502, { error: code });
        },
      );
  });
}

function main() {
  const stateDir = process.env.STATE_DIRECTORY ?? "/var/lib/brain-codex";
  const codex = createCodex({ stateDir, binary: process.env.BRAIN_CODEX_BIN || undefined });
  const server = createCodexServer(codex);
  const activated = process.env.LISTEN_FDS === "1" && process.env.LISTEN_PID === String(process.pid);

  if (activated) {
    server.listen({ fd: 3 });
    let idle;
    const rest = () => {
      clearTimeout(idle);
      idle = setTimeout(() => (codex.busy() ? rest() : server.close(() => process.exit(0))), IDLE_EXIT_MS);
    };
    server.on("request", rest);
    rest();
  } else {
    const socket = process.env.BRAIN_CODEX_SOCKET_PATH ?? "/run/brain-codex/brain-codex.sock";
    mkdirSync(path.dirname(socket), { recursive: true, mode: 0o710 });
    rmSync(socket, { force: true });
    server.listen(socket, () => chmodSync(socket, 0o660));
  }

  for (const signal of ["SIGTERM", "SIGINT"]) {
    process.on(signal, () => {
      codex.cancel();
      process.exit(0);
    });
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main();
