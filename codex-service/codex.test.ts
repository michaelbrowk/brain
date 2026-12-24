// The service against a stand-in for the CLI: a shell script that prints what
// the real `codex login --device-auth` prints and answers `exec` from a file.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCodex, loginProblem, readLoginPrompt, runProblem } from "./codex.mjs";
import { createCodexServer } from "./main.mjs";
import { CODEX_VERSION, packageFor } from "./pinned.mjs";

const PROMPT = `
Welcome to Codex [v\u001b[90m0.163.0\u001b[0m]

1. Open this link in your browser and sign in to your account
   \u001b[94mhttps://auth.openai.com/codex/device\u001b[0m

2. Enter this one-time code \u001b[90m(expires in 15 minutes)\u001b[0m
   \u001b[94mAB12-CD34E\u001b[0m
`;

/** `HOME` is the service's own state, so the stand-in is steered from there. */
const FAKE = `#!/bin/sh
echo "$@" >> "$HOME/../calls"
env > "$HOME/../env"
case "$1" in
  login)
    cat "$HOME/../prompt"
    while [ ! -s "$HOME/../go" ]; do sleep 0.02; done
    case "$(cat "$HOME/../go")" in
      ok) echo secret > "$HOME/auth.json"; exit 0 ;;
      *) cat "$HOME/../go" >&2; exit 1 ;;
    esac ;;
  logout) exit 0 ;;
  exec)
    cat > "$HOME/../input"
    while [ -f "$HOME/../hold" ]; do sleep 0.02; done
    if [ -f "$HOME/../fail" ]; then cat "$HOME/../fail" >&2; exit 1; fi
    out=""; while [ $# -gt 0 ]; do [ "$1" = "-o" ] && out="$2"; shift; done
    echo '{"headline":"Two things left"}' > "$out" ;;
esac
`;

let dir: string;
const at = (name: string) => path.join(dir, name);

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "brain-codex-test-"));
  await writeFile(at("fake"), FAKE);
  await chmod(at("fake"), 0o755);
  await writeFile(at("prompt"), PROMPT);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

const signIn = async () => {
  await mkdir(at("home"), { recursive: true });
  await writeFile(at("home/auth.json"), "secret");
};
const make = () => createCodex({ stateDir: dir, binary: at("fake") });
const ASK = { prompt: "Say what matters", schema: { type: "object" }, input: '{"tasks":[]}' };

describe("signing in", () => {
  it("shows the link and the code, and is connected once the owner has entered it", async () => {
    const codex = make();
    expect(codex.status()).toMatchObject({ state: "disconnected", supported: true });
    codex.connect();
    await vi.waitFor(() => expect(codex.status().state).toBe("waiting"));
    expect(codex.status().login).toMatchObject({
      url: "https://auth.openai.com/codex/device",
      code: "AB12-CD34E",
    });
    await writeFile(at("go"), "ok");
    await vi.waitFor(() => expect(codex.status().state).toBe("connected"));
    expect(codex.status()).toMatchObject({ login: null, problem: null });
  });

  it("asks once however often it is told to connect", async () => {
    const codex = make();
    codex.connect();
    codex.connect();
    await vi.waitFor(() => expect(codex.status().state).toBe("waiting"));
    codex.connect();
    expect((await readFile(at("calls"), "utf8")).trim().split("\n")).toHaveLength(1);
    codex.cancel();
  });

  it("says why it stopped, in a word the screen knows", async () => {
    for (const [said, problem] of [
      ["device code login is not enabled for this account", "device_code_off"],
      ["device auth timed out after 15 minutes", "code_expired"],
      ["something else", "sign_in_failed"],
    ]) {
      const codex = make();
      codex.connect();
      await vi.waitFor(() => expect(codex.status().state).toBe("waiting"));
      await writeFile(at("go"), said);
      await vi.waitFor(() => expect(codex.status().state).toBe("disconnected"));
      expect(codex.status().problem).toBe(problem);
      await rm(at("go"));
    }
  });

  it("forgets a cancelled attempt, and the next one starts clean", async () => {
    const codex = make();
    codex.connect();
    await vi.waitFor(() => expect(codex.status().state).toBe("waiting"));
    expect(codex.cancel()).toMatchObject({ state: "disconnected", login: null, problem: null });
    codex.connect();
    await vi.waitFor(() => expect(codex.status().state).toBe("waiting"));
    codex.cancel();
  });

  it("removes the sign-in when the owner disconnects", async () => {
    await signIn();
    const codex = make();
    expect(codex.status().state).toBe("connected");
    expect(await codex.disconnect()).toMatchObject({ state: "disconnected" });
    expect(existsSync(at("home"))).toBe(false);
    expect(await readFile(at("calls"), "utf8")).toContain("logout");
  });
});

describe("a run", () => {
  it("hands over the text and gives back the JSON, with every tool off", async () => {
    await signIn();
    vi.stubEnv("AUTH_SECRET", "the web app's own");
    expect(await make().run(ASK)).toEqual({ headline: "Two things left" });
    expect(await readFile(at("input"), "utf8")).toBe(ASK.input);
    const call = await readFile(at("calls"), "utf8");
    for (const flag of ["--disable shell_tool", "--disable unified_exec", "--disable browser_use",
      'web_search="disabled"', "-s read-only", "--ephemeral", "--ignore-user-config"]) {
      expect(call).toContain(flag);
    }
    expect(await readFile(at("env"), "utf8")).not.toContain("the web app's own");
    vi.unstubAllEnvs();
  });

  it("takes one at a time", async () => {
    await signIn();
    await writeFile(at("hold"), "");
    const codex = make();
    const first = codex.run(ASK);
    await expect(codex.run(ASK)).rejects.toMatchObject({ code: "busy" });
    await rm(at("hold"));
    await first;
    await expect(codex.run(ASK)).resolves.toBeTruthy();
  });

  it("refuses before a sign-in, and tells a spent one from a spent allowance", async () => {
    await expect(make().run(ASK)).rejects.toMatchObject({ code: "signed_out" });
    await signIn();
    await writeFile(at("fail"), "401 Unauthorized");
    await expect(make().run(ASK)).rejects.toMatchObject({ code: "signed_out" });
    await writeFile(at("fail"), "You've hit your usage limit");
    await expect(make().run(ASK)).rejects.toMatchObject({ code: "usage_limit" });
  });
});

describe("the download", () => {
  const TRIPLE = "x86_64-unknown-linux-musl";
  const packed = async () => {
    await mkdir(at(`package/vendor/${TRIPLE}/bin`), { recursive: true });
    await writeFile(at(`package/vendor/${TRIPLE}/bin/codex`), FAKE);
    execFileSync("tar", ["-czf", at("codex.tgz"), "-C", dir, "package"]);
    return readFile(at("codex.tgz"));
  };
  const from = (bytes: Buffer, integrity: string) =>
    createCodex({
      stateDir: at("state"),
      pkg: { triple: TRIPLE, integrity, url: "https://registry.npmjs.org/codex.tgz" },
      fetch: (async () => new Response(new Uint8Array(bytes))) as typeof fetch,
    });
  const sri = (bytes: Buffer) => `sha512-${createHash("sha512").update(bytes).digest("base64")}`;

  it("runs what matches the digest", async () => {
    const bytes = await packed();
    const codex = from(bytes, sri(bytes));
    await mkdir(at("state"));
    await writeFile(at("state/prompt"), PROMPT);
    codex.connect();
    await vi.waitFor(() => expect(codex.status().state).toBe("waiting"));
    expect(existsSync(at(`state/codex-${CODEX_VERSION}/codex`))).toBe(true);
    codex.cancel();
  });

  it("keeps nothing of what does not", async () => {
    const bytes = await packed();
    const codex = from(bytes, sri(Buffer.from("another")));
    codex.connect();
    await vi.waitFor(() => expect(codex.status().problem).toBe("bad_digest"));
    expect(await readdir(at("state"))).toEqual([]);
  });

  it("is pinned for the two machines Brain ships to, and for no other", () => {
    for (const arch of ["x64", "arm64"] as const) {
      expect(packageFor("linux", arch)).toMatchObject({
        url: `https://registry.npmjs.org/@openai/codex/-/codex-${CODEX_VERSION}-linux-${arch}.tgz`,
        integrity: expect.stringMatching(/^sha512-[A-Za-z0-9+/]{86}==$/),
      });
    }
    expect(packageFor("darwin", "arm64")).toBeNull();
  });
});

it("reads the CLI's own words", () => {
  expect(readLoginPrompt("Welcome to Codex")).toBeNull();
  expect(readLoginPrompt(PROMPT)?.code).toBe("AB12-CD34E");
  expect(loginProblem("")).toBe("sign_in_failed");
  expect(runProblem("stream error")).toBe("run_failed");
});

describe("the socket", () => {
  const ask = (method: string, url: string, body?: string) =>
    new Promise<{ status: number; body: unknown }>((resolve, reject) => {
      const request = http.request({ socketPath: at("s"), method, path: url }, (answer) => {
        let text = "";
        answer.on("data", (chunk) => (text += chunk));
        answer.on("end", () => resolve({ status: answer.statusCode ?? 0, body: JSON.parse(text) }));
      });
      request.on("error", reject);
      request.end(body);
    });

  it("answers five questions and no sixth, and never says the sign-in", async () => {
    await signIn();
    const server = createCodexServer(make());
    await new Promise<void>((resolve) => server.listen(at("s"), resolve));
    try {
      const status = await ask("GET", "/v1/status");
      expect(status).toMatchObject({ status: 200, body: { state: "connected" } });
      expect(JSON.stringify(status.body)).not.toContain("secret");
      expect(await ask("POST", "/v1/run", JSON.stringify(ASK))).toEqual({
        status: 200,
        body: { answer: { headline: "Two things left" } },
      });
      expect(await ask("POST", "/v1/run", "{}")).toMatchObject({ status: 400 });
      expect(await ask("POST", "/v1/run", "not json")).toMatchObject({ status: 400 });
      expect(await ask("GET", "/v1/auth")).toMatchObject({ status: 404 });
    } finally {
      server.close();
    }
  });
});
