import { vi } from "vitest";

/** Tasks and their completions are ordered by the millisecond they were
 *  written in, and a fast disk finishes two writes inside one. A test whose
 *  subject is that order waits here between them. */
export async function nextMillisecond(): Promise<void> {
  const now = Date.now();
  await vi.waitUntil(() => Date.now() > now, { interval: 1, timeout: 5_000 });
}
