// deploy-puller.sh seals a release at mode 0440, so a script inside
// /opt/brain/current runs only when a command names its interpreter.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

describe("commands that run a script from the live release", () => {
  it("name bash, because an update takes the execute permission away", () => {
    expect(read("ops/deploy-puller.sh")).toContain('find "$stage" -xdev -type f -exec chmod 0440 {} +');
    const files = execFileSync("git", ["ls-files", "-z", "--", "*.md", "ops/*.sh"], { cwd: root, encoding: "utf8" })
      .split("\0")
      .filter(Boolean);
    const commands = files.flatMap((file) =>
      [...read(file).matchAll(/sudo [^\n`]*\/opt\/brain\/current\/ops\/bin\/[\w-]+\.sh/g)].map(([command]) => `${file}: ${command}`),
    );
    expect(commands.length).toBeGreaterThan(0);
    expect(commands.filter((command) => !command.includes("sudo bash "))).toEqual([]);
  });
});
