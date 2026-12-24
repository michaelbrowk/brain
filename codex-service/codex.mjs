// The Codex CLI, driven by hand: fetch it, sign it in, turn one text into one
// JSON answer, forget it. Nothing here knows what a note is.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream, existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { CODEX_VERSION, packageFor } from "./pinned.mjs";

const DOWNLOAD_TIMEOUT_MS = 15 * 60_000;
const RUN_TIMEOUT_MS = 5 * 60_000;
/** What OpenAI prints beside the code today. The CLI ends the wait itself;
 *  this is only what the screen counts down from. */
const CODE_LIFETIME_MS = 15 * 60_000;
const ERROR_TAIL = 2_000;

/** EVERY TOOL CODEX HAS IS OFF. The text it reads was written by strangers in
 *  part, and an instruction hidden in a letter must meet a model that has no
 *  hands: no shell, no browser, no search, no files. */
const TOOLS_OFF = [
  "shell_tool", "unified_exec", "apps", "plugins", "remote_plugin", "browser_use",
  "browser_use_external", "browser_use_full_cdp_access", "in_app_browser", "computer_use",
  "image_generation", "memories", "multi_agent", "view_image", "skill_search",
];

/** A failure with a word the settings screen has a sentence for. */
export class CodexProblem extends Error {
  constructor(code, detail = "") {
    super(detail ? `${code}: ${detail}` : code);
    this.code = code;
  }
}

const plain = (text) => text.replace(/\u001b\[[0-9;]*m/g, "");

/** The link and the one-time code, once the CLI has printed both. */
export function readLoginPrompt(output) {
  const text = plain(output);
  const url = /https:\/\/auth\.openai\.com\/[^\s]+/.exec(text)?.[0];
  const code = /^\s*([A-Z0-9]{4}-[A-Z0-9]{4,6})\s*$/m.exec(text)?.[1];
  return url && code ? { url, code } : null;
}

export function loginProblem(output) {
  const text = plain(output);
  if (/not enabled|disabled/i.test(text)) return "device_code_off";
  if (/expired|timed out/i.test(text)) return "code_expired";
  return "sign_in_failed";
}

export function runProblem(output) {
  const text = plain(output);
  if (/usage limit|rate limit|quota|\b429\b/i.test(text)) return "usage_limit";
  if (/\b401\b|unauthorized|sign in again|log ?in again|not logged in|refresh token/i.test(text)) {
    return "signed_out";
  }
  return "run_failed";
}

/** @param {{ stateDir: string, binary?: string, pkg?: ReturnType<typeof packageFor>, fetch?: typeof fetch, now?: () => number }} options */
export function createCodex({
  stateDir,
  binary,
  pkg = packageFor(),
  fetch: get = fetch,
  now = Date.now,
}) {
  const home = path.join(stateDir, "home");
  const installed = path.join(stateDir, `codex-${CODEX_VERSION}`);
  const bin = binary ?? path.join(installed, "codex");
  const auth = path.join(home, "auth.json");

  /** @type {"idle" | "installing" | "waiting"} */
  let phase = "idle";
  let progress = null;
  let login = null;
  let problem = null;
  let running = null;
  /** Counts connections, so a cancelled one cannot speak for the next. */
  let attempt = 0;
  let child = null;
  let abort = null;

  const signedIn = () => existsSync(auth);

  const status = () => ({
    version: CODEX_VERSION,
    supported: binary !== undefined || pkg !== null,
    state: phase !== "idle" ? phase : signedIn() ? "connected" : "disconnected",
    running: running !== null,
    progress,
    login,
    problem,
  });

  const start = (args, options = {}) =>
    spawn(bin, args, {
      // Its own small world: nothing of this process's environment is passed on.
      env: { PATH: "/usr/bin:/bin", HOME: home, CODEX_HOME: home, TMPDIR: os.tmpdir() },
      cwd: home,
      ...options,
    });

  async function install(signal) {
    if (existsSync(bin)) return;
    if (!pkg) throw new CodexProblem("unsupported");
    await mkdir(stateDir, { recursive: true, mode: 0o700 });
    const work = await mkdtemp(path.join(stateDir, ".download-"));
    try {
      const answer = await get(pkg.url, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)]),
      });
      if (!answer.ok || !answer.body) throw new CodexProblem("download_failed", `HTTP ${answer.status}`);
      const total = Number(answer.headers.get("content-length")) || null;
      const digest = createHash("sha512");
      let seen = 0;
      progress = { done: 0, total };
      const archive = path.join(work, "codex.tgz");
      await pipeline(
        answer.body,
        new Transform({
          transform(chunk, _encoding, next) {
            digest.update(chunk);
            seen += chunk.length;
            progress = { done: seen, total };
            next(null, chunk);
          },
        }),
        createWriteStream(archive, { mode: 0o600 }),
        { signal },
      );
      if (`sha512-${digest.digest("base64")}` !== pkg.integrity) throw new CodexProblem("bad_digest");
      // One file out of the archive, by name. The rest is a shell, a sandbox
      // and a search tool for work this Codex is not allowed to do.
      const member = `package/vendor/${pkg.triple}/bin/codex`;
      const code = await new Promise((resolve, reject) => {
        const tar = spawn("tar", ["-xzf", archive, "-C", work, member], { stdio: "ignore", signal });
        tar.on("error", reject);
        tar.on("close", resolve);
      });
      if (code !== 0) throw new CodexProblem("download_failed", "the archive did not open");
      await mkdir(path.join(work, "ready"), { mode: 0o700 });
      await rename(path.join(work, member), path.join(work, "ready", "codex"));
      await chmod(path.join(work, "ready", "codex"), 0o700);
      await rm(installed, { recursive: true, force: true });
      await rename(path.join(work, "ready"), installed);
    } catch (error) {
      if (error instanceof CodexProblem) throw error;
      throw new CodexProblem("download_failed", error?.message);
    } finally {
      progress = null;
      await rm(work, { recursive: true, force: true });
    }
  }

  function signIn(mine) {
    return new Promise((resolve, reject) => {
      const own = start(["login", "--device-auth", "-c", 'cli_auth_credentials_store="file"'], {
        stdio: ["ignore", "pipe", "pipe"],
      });
      child = own;
      let output = "";
      const read = (chunk) => {
        output = (output + chunk).slice(-8_000);
        if (login === null && mine === attempt) {
          const found = readLoginPrompt(output);
          if (found) {
            login = { ...found, expiresAt: now() + CODE_LIFETIME_MS };
            phase = "waiting";
          }
        }
      };
      own.stdout.on("data", read);
      own.stderr.on("data", read);
      own.on("error", (error) => reject(new CodexProblem("sign_in_failed", error.message)));
      own.on("close", (code) => {
        if (child === own) child = null;
        if (code === 0 && signedIn()) resolve();
        else reject(new CodexProblem(loginProblem(output)));
      });
    });
  }

  /** Starts, and answers at once: the screen follows by asking for status. */
  function connect() {
    if (phase !== "idle" || signedIn()) return status();
    const mine = ++attempt;
    phase = "installing";
    problem = null;
    login = null;
    abort = new AbortController();
    const { signal } = abort;
    void (async () => {
      try {
        await install(signal);
        if (mine !== attempt) return;
        await mkdir(home, { recursive: true, mode: 0o700 });
        await signIn(mine);
      } catch (error) {
        if (mine === attempt) {
          problem = error instanceof CodexProblem ? error.code : "sign_in_failed";
          console.error(`[brain/codex] ${error?.message ?? error}`);
        }
      } finally {
        if (mine === attempt) {
          phase = "idle";
          login = null;
        }
      }
    })();
    return status();
  }

  function cancel() {
    attempt += 1;
    abort?.abort();
    child?.kill("SIGTERM");
    phase = "idle";
    progress = null;
    login = null;
    problem = null;
    return status();
  }

  /** Leaves nothing: the sign-in, the program, what it wrote down. */
  async function disconnect() {
    cancel();
    running?.kill("SIGKILL");
    if (signedIn() && existsSync(bin)) {
      // Codex tells OpenAI the session is over. A machine that is offline
      // still gets its files removed.
      await new Promise((resolve) => {
        const out = start(["logout"], { stdio: "ignore", timeout: 15_000 });
        out.on("error", resolve);
        out.on("close", resolve);
      });
    }
    await rm(home, { recursive: true, force: true });
    if (binary === undefined) await rm(installed, { recursive: true, force: true });
    return status();
  }

  async function run({ prompt, schema, input }) {
    if (running) throw new CodexProblem("busy");
    if (phase !== "idle" || !signedIn()) throw new CodexProblem("signed_out");
    // An update of Brain may have moved the pinned version since the sign-in.
    // `running` is taken first, so two callers cannot both pass the line above.
    let killed = false;
    running = { kill: () => { killed = true; } };
    const dir = await mkdtemp(path.join(os.tmpdir(), "brain-codex-"));
    try {
      if (!existsSync(bin)) await install(new AbortController().signal);
      if (killed) throw new CodexProblem("signed_out");
      const out = path.join(dir, "answer.json");
      const shape = path.join(dir, "schema.json");
      await writeFile(shape, JSON.stringify(schema), { mode: 0o600 });
      const args = [
        "exec", "--ephemeral", "--skip-git-repo-check", "--ignore-user-config", "--ignore-rules",
        "-C", dir, "-s", "read-only",
        ...TOOLS_OFF.flatMap((name) => ["--disable", name]),
        "-c", 'web_search="disabled"',
        "-c", 'model_reasoning_effort="medium"',
        "-c", 'cli_auth_credentials_store="file"',
        "--output-schema", shape, "-o", out, prompt,
      ];
      const { code, tail } = await new Promise((resolve, reject) => {
        const own = start(args, { stdio: ["pipe", "ignore", "pipe"], timeout: RUN_TIMEOUT_MS, killSignal: "SIGKILL" });
        running = own;
        let tail = "";
        own.stderr.on("data", (chunk) => { tail = (tail + chunk).slice(-ERROR_TAIL); });
        own.on("error", (error) => reject(new CodexProblem("run_failed", error.message)));
        own.on("close", (code) => resolve({ code, tail }));
        own.stdin.on("error", () => {});
        own.stdin.end(input);
      });
      if (code !== 0) throw new CodexProblem(code === null ? "timeout" : runProblem(tail));
      return JSON.parse(await readFile(out, "utf8"));
    } catch (error) {
      throw error instanceof CodexProblem ? error : new CodexProblem("run_failed", error?.name);
    } finally {
      running = null;
      await rm(dir, { recursive: true, force: true });
    }
  }

  return { status, connect, cancel, disconnect, run, busy: () => running !== null || phase !== "idle" };
}
