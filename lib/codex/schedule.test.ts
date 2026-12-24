import { describe, expect, it } from "vitest";
import { isDue, nextRun } from "./schedule";

const at = (iso: string) => Date.parse(iso);
const ran = (iso: string) => ({ updated: at(iso), tried: at(iso), problem: null, failures: 0 });

describe("when Codex runs", () => {
  it("is morning, midday and evening on the owner's clock", () => {
    // Dubai is four hours ahead of UTC all year.
    expect(nextRun(at("2026-12-23T03:59:00Z"), "Asia/Dubai")).toBe(at("2026-12-23T04:00:00Z"));
    expect(nextRun(at("2026-12-23T04:00:00Z"), "Asia/Dubai")).toBe(at("2026-12-23T09:00:00Z"));
    expect(nextRun(at("2026-12-23T14:00:00Z"), "Asia/Dubai")).toBe(at("2026-12-24T04:00:00Z"));
  });

  it("keeps the wall clock over a change of the hour", () => {
    // Lisbon leaves summer time in the night to 25 October 2026.
    expect(nextRun(at("2026-10-24T18:00:00Z"), "Europe/Lisbon")).toBe(at("2026-10-25T08:00:00Z"));
    expect(nextRun(at("2026-10-23T18:00:00Z"), "Europe/Lisbon")).toBe(at("2026-10-24T07:00:00Z"));
  });

  it("runs at once after connecting, then once for each time", () => {
    const now = at("2026-12-23T10:00:00Z");
    expect(isDue(now, "UTC", { updated: null, tried: null, problem: null, failures: 0 })).toBe(true);
    expect(isDue(now, "UTC", ran("2026-12-23T08:00:30Z"))).toBe(false);
    expect(isDue(at("2026-12-23T13:00:10Z"), "UTC", ran("2026-12-23T08:00:30Z"))).toBe(true);
  });

  it("makes up a night of being off with one run", () => {
    expect(isDue(at("2026-12-25T10:00:00Z"), "UTC", ran("2026-12-23T08:00:30Z"))).toBe(true);
    expect(isDue(at("2026-12-25T10:02:00Z"), "UTC", ran("2026-12-25T10:00:00Z"))).toBe(false);
  });

  it("tries a failed run again after half an hour, three times and no more", () => {
    const failed = (problem: string, failures: number) => ({
      updated: null,
      tried: at("2026-12-23T08:00:00Z"),
      problem,
      failures,
    });
    expect(isDue(at("2026-12-23T08:10:00Z"), "UTC", failed("timeout", 1))).toBe(false);
    expect(isDue(at("2026-12-23T08:30:00Z"), "UTC", failed("timeout", 1))).toBe(true);
    expect(isDue(at("2026-12-23T12:00:00Z"), "UTC", failed("timeout", 3))).toBe(false);
    expect(isDue(at("2026-12-23T12:00:00Z"), "UTC", failed("usage_limit", 1))).toBe(false);
    expect(isDue(at("2026-12-23T13:00:00Z"), "UTC", failed("usage_limit", 1))).toBe(true);
  });
});
