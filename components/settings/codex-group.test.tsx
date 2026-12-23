// @vitest-environment jsdom

// Every state of the Codex group, and the one promise the pane makes: a
// person reads what leaves for OpenAI before the button that lets it.

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CodexGroup } from "./codex-group";

vi.mock("framer-motion", () => import("@/test/framer-motion-mock"));

const OFF = {
  available: true,
  supported: true,
  state: "disconnected",
  progress: null,
  login: null,
  problem: null,
  enabled: false,
  mail: true,
  notes: true,
  mailModule: true,
  running: false,
  updated: null,
  runProblem: null,
  next: null,
};
const ON = { ...OFF, enabled: true, state: "connected", updated: Date.now() - 600_000, next: Date.now() };

let host: HTMLDivElement;
let root: Root;
let answers: object[];
let sent: { method: string; body: unknown }[];
const onToast = vi.fn();
const onCopy = vi.fn();

const text = () => host.textContent ?? "";
const button = (name: string) =>
  [...host.querySelectorAll("button")].find(
    (entry) => entry.textContent === name || entry.getAttribute("aria-label") === name,
  );
const press = (name: string) =>
  act(async () => {
    button(name)!.click();
    await vi.advanceTimersByTimeAsync(0);
  });
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
async function show(...states: object[]) {
  answers = states;
  await act(async () => root.render(<CodexGroup onToast={onToast} onCopy={onCopy} />));
  await wait(1);
}

beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  sent = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method) sent.push({ method: init.method, body: JSON.parse(String(init.body)) });
      const body = answers.length > 1 ? answers.shift() : answers[0];
      return { ok: !("fail" in body!), status: 200, json: async () => body } as Response;
    }),
  );
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("the Codex group", () => {
  it("says what is sent and offers both switches before anything is connected", async () => {
    await show(OFF);
    expect(text()).toContain("Sent to OpenAI on every run");
    expect(button("Disconnect")).toBeUndefined();
    await press("Off");
    expect(sent).toEqual([{ method: "PUT", body: { mail: false } }]);
  });

  it("goes from Connect to a code to Connected without a reload", async () => {
    await show(
      OFF,
      { ...OFF, enabled: true, state: "installing", progress: { done: 20_000_000, total: 90_000_000 } },
      { ...OFF, enabled: true, state: "waiting", login: { url: "https://auth.openai.com/codex/device", code: "AB12-CD34E" } },
      { ...ON, updated: null, running: true },
      ON,
    );
    await press("Connect");
    expect(sent[0]).toMatchObject({ method: "POST", body: { action: "connect", zone: expect.any(String) } });
    expect(text()).toContain("Downloading Codex, 20 of 90 MB");
    await wait(1_500);
    expect(text()).toContain("AB12-CD34E");
    expect(host.querySelector('a[href="https://auth.openai.com/codex/device"]')?.getAttribute("rel")).toBe("noreferrer");
    await press("Copy code");
    expect(onCopy).toHaveBeenCalledWith("AB12-CD34E", "Code copied");
    await wait(1_500);
    expect(text()).toContain("Updating Home");
    expect(button("Refresh now")!.disabled).toBe(true);
    await wait(1_500);
    expect(text()).toContain("Updated 10m ago");
    const calls = vi.mocked(fetch).mock.calls.length;
    await wait(10_000);
    expect(vi.mocked(fetch).mock.calls.length).toBe(calls);
  });

  it("keeps looking when one look fails during a sign-in", async () => {
    const waiting = { ...OFF, enabled: true, state: "waiting", login: { url: "https://auth.openai.com/x", code: "AB12-CD34E" } };
    await show(waiting, { fail: true }, ON);
    await wait(1_500);
    expect(text()).toContain("AB12-CD34E");
    await wait(1_500);
    expect(text()).toContain("Connected");
  });

  it("explains a refused sign-in and leaves the button to try again", async () => {
    for (const [problem, said] of [
      ["device_code_off", "security settings"],
      ["code_expired", "The code ran out"],
      ["anything else", "did not finish the sign-in"],
    ]) {
      await show({ ...OFF, problem });
      act(() => root.unmount());
      root = createRoot(host);
      await show({ ...OFF, problem });
      expect(text()).toContain(said);
      expect(button("Connect")).toBeDefined();
    }
  });

  it("refreshes, says why a run failed, and disconnects", async () => {
    await show({ ...ON, runProblem: "usage_limit" });
    expect(text()).toContain("no Codex use left");
    await press("Refresh now");
    expect(sent.at(-1)).toEqual({ method: "POST", body: { action: "refresh" } });
    answers = [OFF];
    await press("Disconnect");
    expect(sent.at(-1)).toEqual({ method: "POST", body: { action: "disconnect" } });
    expect(onToast).toHaveBeenCalledWith("Codex disconnected");
    expect(button("Connect")).toBeDefined();
  });

  it("points at the guide where there is no service, and lets a dead one be disconnected", async () => {
    await show({ ...OFF, available: false });
    expect(host.querySelector("a")?.href).toContain("docs/codex.md");
    expect(button("Connect")).toBeUndefined();
    act(() => root.unmount());
    root = createRoot(host);
    await show({ ...ON, state: "disconnected", available: false });
    expect(text()).toContain("does not answer");
    expect(button("Disconnect")).toBeDefined();
  });

  it("holds the Mail switch at off while the module is", async () => {
    await show({ ...OFF, mailModule: false });
    expect(text()).toContain("Mail is switched off in Modules");
    expect(button("Off")!.getAttribute("aria-checked")).toBe("true");
    expect(button("Off")!.disabled).toBe(true);
  });
});
