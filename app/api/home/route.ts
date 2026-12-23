import { NextRequest, NextResponse } from "next/server";
import { getStore, isHomeWidgetError } from "@/lib/store";

/** Home's own state: the widgets agents wrote, the headline, and the tiles
 *  the owner pinned or hid. The session is checked by proxy.ts, like every
 *  route under /api. Widgets are written over MCP and only placed here. */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const HEADERS = { "Cache-Control": "private, no-store" };
const PLACES = ["pinned", "hidden", "auto"] as const;

export async function GET() {
  const store = await getStore();
  return NextResponse.json(await store.homeState(), { headers: HEADERS });
}

export async function PATCH(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as { id?: unknown; place?: unknown } | null;
  const place = PLACES.find((candidate) => candidate === body?.place);
  if (typeof body?.id !== "string" || place === undefined) {
    return NextResponse.json({ error: "bad_request" }, { status: 400, headers: HEADERS });
  }
  const store = await getStore();
  try {
    await store.placeHomeWidget(body.id, place, req.headers.get("x-brain-client") ?? undefined);
  } catch (error) {
    if (!isHomeWidgetError(error)) throw error;
    return NextResponse.json({ error: error.code }, { status: 400, headers: HEADERS });
  }
  return NextResponse.json(await store.homeState(), { headers: HEADERS });
}
