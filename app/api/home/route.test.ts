import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HomeWidgetError } from "@/lib/store/types";

const store = { homeState: vi.fn(), placeHomeWidget: vi.fn() };
vi.mock("@/lib/store", async () => ({
  ...(await vi.importActual<typeof import("@/lib/store/types")>("@/lib/store/types")),
  getStore: async () => store,
}));
const { GET, PATCH } = await import("./route");

const patch = (body: string) =>
  PATCH(
    new NextRequest("http://brain.test/api/home", {
      method: "PATCH",
      body,
      headers: { "x-brain-client": "tab" },
    }),
  );

beforeEach(() => {
  store.homeState.mockReset().mockResolvedValue({ headline: null, widgets: [], pinned: [], hidden: [] });
  store.placeHomeWidget.mockReset();
});

describe("/api/home", () => {
  it("answers Home's state and is never cached", async () => {
    const response = await GET();
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await response.json()).toMatchObject({ widgets: [] });
  });

  it("places a tile for this tab, and takes nothing but the three places", async () => {
    expect((await patch(JSON.stringify({ id: "mail", place: "pinned" }))).status).toBe(200);
    expect(store.placeHomeWidget).toHaveBeenCalledWith("mail", "pinned", "tab");
    for (const body of ["", "null", "{}", '{"id":"mail","place":"top"}', '{"id":7,"place":"auto"}']) {
      expect((await patch(body)).status, body).toBe(400);
    }
    expect(store.placeHomeWidget).toHaveBeenCalledTimes(1);
  });

  it("answers a name that is no tile with a 400", async () => {
    store.placeHomeWidget.mockRejectedValue(new HomeWidgetError("bad_request", "not a widget"));
    expect((await patch('{"id":"../x","place":"auto"}')).status).toBe(400);
  });
});
