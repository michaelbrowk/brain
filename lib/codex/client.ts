import http from "node:http";

/** THE CODEX SERVICE, SPOKEN TO OVER ITS SOCKET.
 *
 *  Codex runs in a process of its own (`codex-service/`) that holds the
 *  owner's ChatGPT sign-in and nothing of the notebook's. This side holds the
 *  notebook and never sees the sign-in. */

export type CodexState = "disconnected" | "installing" | "waiting" | "connected";

export interface CodexStatus {
  readonly version: string;
  readonly supported: boolean;
  readonly state: CodexState;
  readonly running: boolean;
  readonly progress: { readonly done: number; readonly total: number | null } | null;
  readonly login: { readonly url: string; readonly code: string; readonly expiresAt: number } | null;
  readonly problem: string | null;
}

export interface CodexClient {
  status(): Promise<CodexStatus>;
  connect(): Promise<CodexStatus>;
  cancel(): Promise<CodexStatus>;
  disconnect(): Promise<CodexStatus>;
  run(ask: { prompt: string; schema: object; input: string }): Promise<unknown>;
}

/** `code` is the service's own word, or `unavailable` when nothing answered:
 *  an install that has no Codex service, or one that is restarting. */
export class CodexServiceError extends Error {
  constructor(readonly code: string) {
    super(`codex: ${code}`);
  }
}

const ANSWER_MAX_BYTES = 1024 * 1024;
const QUICK_MS = 30_000;
/** Longer than the service's own limits together: it is the one that knows
 *  whether Codex is still thinking. */
const RUN_MS = 25 * 60_000;

export function codexSocketPath(): string {
  return process.env.BRAIN_CODEX_SOCKET_PATH || "/run/brain-codex/brain-codex.sock";
}

export function createCodexClient(socketPath = codexSocketPath()): CodexClient {
  const ask = (method: "GET" | "POST", path: string, timeout: number, body?: object) =>
    new Promise<unknown>((resolve, reject) => {
      const request = http.request({ socketPath, method, path, timeout }, (response) => {
        const chunks: Buffer[] = [];
        let size = 0;
        response.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > ANSWER_MAX_BYTES) request.destroy(new Error("too large"));
          else chunks.push(chunk);
        });
        response.on("error", () => reject(new CodexServiceError("unavailable")));
        response.on("end", () => {
          try {
            const value = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { error?: unknown };
            if (response.statusCode === 200) resolve(value);
            else reject(new CodexServiceError(typeof value.error === "string" ? value.error : "failed"));
          } catch {
            reject(new CodexServiceError("failed"));
          }
        });
      });
      request.on("timeout", () => request.destroy(new Error("timeout")));
      request.on("error", () => reject(new CodexServiceError("unavailable")));
      request.end(body && JSON.stringify(body));
    });
  const status = (method: "GET" | "POST", path: string) =>
    ask(method, path, QUICK_MS) as Promise<CodexStatus>;
  return {
    status: () => status("GET", "/v1/status"),
    connect: () => status("POST", "/v1/connect"),
    cancel: () => status("POST", "/v1/cancel"),
    disconnect: () => status("POST", "/v1/disconnect"),
    run: async (input) =>
      ((await ask("POST", "/v1/run", RUN_MS, input)) as { answer: unknown }).answer,
  };
}
