import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { ownerSettingsDirectory } from "@/lib/owner-settings";
import { atomicWrite } from "@/lib/store/atomic";

/** WHAT THE OWNER ALLOWED CODEX, AND WHEN IT LAST RAN.
 *
 *  Beside `owner.json` and out of the notes tree for the reason given there:
 *  a restore on another machine must not bring a connection with it. */
const codexSettingsSchema = z.object({
  schema: z.literal(1),
  /** The owner pressed Connect and has not pressed Disconnect. */
  enabled: z.boolean(),
  mail: z.boolean(),
  notes: z.boolean(),
  /** The last run that worked. */
  updated: z.number().nullable(),
  /** The last run that was tried, how it ended, and how many times in a row
   *  it has ended badly. */
  tried: z.number().nullable(),
  problem: z.string().max(40).nullable(),
  failures: z.number().int().min(0),
  /** What Codex was last told, as a digest: the same facts are not sent twice. */
  digest: z.string().max(64).nullable(),
  /** The line Codex put over Home, so that Disconnect takes back that one and
   *  never another agent's. */
  headline: z.string().max(200).nullable(),
});
export type CodexSettings = z.infer<typeof codexSettingsSchema>;

export const CODEX_SETTINGS_FILE = "codex.json";

export const CODEX_OFF: CodexSettings = {
  schema: 1,
  enabled: false,
  mail: true,
  notes: true,
  updated: null,
  tried: null,
  problem: null,
  failures: 0,
  digest: null,
  headline: null,
};

/** A file that is missing or broken reads as off: nothing leaves this machine
 *  on the strength of a file nobody can read. */
export async function readCodexSettings(dir = ownerSettingsDirectory()): Promise<CodexSettings> {
  try {
    const file = path.join(/* turbopackIgnore: true */ dir, CODEX_SETTINGS_FILE);
    return codexSettingsSchema.parse(JSON.parse(await fs.readFile(file, "utf8")));
  } catch {
    return CODEX_OFF;
  }
}

// One writer at a time, across Next's bundles: a switch flipped while a run
// is finishing must not be written over by it.
const held = globalThis as unknown as { __brainCodexQueue?: Promise<unknown> };

export function updateCodexSettings(
  change: Partial<CodexSettings>,
  dir = ownerSettingsDirectory(),
): Promise<CodexSettings> {
  const work = async () => {
    const next = { ...(await readCodexSettings(dir)), ...change };
    await fs.mkdir(/* turbopackIgnore: true */ dir, { recursive: true, mode: 0o700 });
    const file = path.join(/* turbopackIgnore: true */ dir, CODEX_SETTINGS_FILE);
    await atomicWrite(file, `${JSON.stringify(next)}\n`);
    await fs.chmod(/* turbopackIgnore: true */ file, 0o600);
    return next;
  };
  const run = (held.__brainCodexQueue ?? Promise.resolve()).then(work, work);
  held.__brainCodexQueue = run.catch(() => undefined);
  return run;
}
