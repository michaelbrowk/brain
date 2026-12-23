import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { homeWidgetInputSchema, overflowOf } from "@/lib/home/model";

const doc = readFileSync(path.join(process.cwd(), "docs/home-widgets.md"), "utf8");
const examples = [...doc.matchAll(/```json\n([\s\S]*?)```/g)].map((match) => JSON.parse(match[1]!));

describe("docs/home-widgets.md", () => {
  it("shows only widgets Brain would take", () => {
    expect(examples).toHaveLength(2);
    for (const example of examples) {
      const widget = homeWidgetInputSchema.parse(example);
      expect(overflowOf(widget), widget.id).toBe(0);
    }
  });
});
