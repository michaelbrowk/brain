import { beforeEach, describe, expect, it, vi } from "vitest";
import { HomeWidgetError } from "@/lib/store/types";

const store = {
  homeState: vi.fn(),
  writeHomeWidget: vi.fn(),
  deleteHomeWidget: vi.fn(),
  setHomeHeadline: vi.fn(),
};
const appendMcpActivity = vi.fn();
vi.mock("@/lib/store", async () => ({
  ...(await vi.importActual<typeof import("@/lib/store/types")>("@/lib/store/types")),
  getStore: async () => store,
}));
vi.mock("@/lib/mcp/activity-log", () => ({ appendMcpActivity }));
vi.mock("@/lib/oauth/state", () => ({
  getOAuthStateStore: () => ({ getClient: async () => ({ name: "Codex" }) }),
}));
const { registerHomeTools } = await import("./home-tools");

type Handler = (...args: unknown[]) => Promise<{ content: { text: string }[]; isError?: boolean }>;
const tools = new Map<string, Handler>();
registerHomeTools({
  registerTool: (name: string, _config: unknown, handler: Handler) => tools.set(name, handler),
} as never);

const writer = { authInfo: { scopes: ["brain:read", "brain:write"], clientId: "c" } };
const reader = { authInfo: { scopes: ["brain:read"], clientId: "c" } };
async function call(name: string, input: unknown, extra: unknown = writer) {
  const answer = await tools.get(name)!(input, extra);
  return { ...JSON.parse(answer.content[0]!.text), isError: answer.isError };
}

beforeEach(() => {
  for (const mock of [...Object.values(store), appendMcpActivity]) mock.mockReset();
});

describe("the Home tools", () => {
  it("writes under the grant's own name and says when the owner has hidden the tile", async () => {
    store.writeHomeWidget.mockResolvedValue({ widget: { id: "trip", expires: "later" }, hidden: true });
    const input = { id: "trip" };
    expect(await call("write_home_widget", input)).toMatchObject({ id: "trip", hidden: true });
    expect(store.writeHomeWidget).toHaveBeenCalledWith(input, "Codex", "mcp");
    expect(appendMcpActivity.mock.calls[0]?.[0]).toMatchObject({
      client: "Codex",
      tool: "write_home_widget",
      outcome: "ok",
    });
  });

  it("refuses every write to a connection that may only read, before the store", async () => {
    for (const name of ["write_home_widget", "delete_home_widget", "set_home_headline"]) {
      expect(await call(name, { id: "trip", text: "x" }, reader)).toMatchObject({
        reason: "insufficient_scope",
        isError: true,
      });
    }
    for (const mock of Object.values(store)) expect(mock).not.toHaveBeenCalled();
  });

  it("answers the store's refusal in its own code, and a broken folder without its path", async () => {
    store.writeHomeWidget.mockRejectedValue(new HomeWidgetError("too_many", "Home holds 12 widgets"));
    expect(await call("write_home_widget", {})).toMatchObject({ reason: "too_many", isError: true });
    store.setHomeHeadline.mockRejectedValue(new Error("EACCES: /srv/notes/.home"));
    const answer = await call("set_home_headline", { text: "x" });
    expect(answer.reason).toBe("store_failed");
    expect(JSON.stringify(answer)).not.toContain("/srv/notes");
  });
});
