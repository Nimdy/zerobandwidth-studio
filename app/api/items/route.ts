import { NextResponse, type NextRequest } from "next/server";
import { createItem, listItems } from "@/lib/projects/item-store";

export const dynamic = "force-dynamic";

/** GET — the global item library (props / wardrobe / style / motif). */
export async function GET() {
  return NextResponse.json({ items: await listItems() });
}

/**
 * POST — create a global item.
 * Body: { type, name, description }. `type` is a FREE string: the suggested
 * types are just UI chips, so any custom type the user invents is accepted.
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    type?: string;
    name?: string;
    description?: string;
  } | null;
  const type = typeof body?.type === "string" ? body.type.trim() : "";
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const description = typeof body?.description === "string" ? body.description.trim() : "";
  if (!type) {
    return NextResponse.json({ error: "Pick or name an item type first." }, { status: 400 });
  }
  if (!name) {
    return NextResponse.json({ error: "Name the item first." }, { status: 400 });
  }
  const item = await createItem({
    type: type.slice(0, 40),
    name: name.slice(0, 80),
    description: description.slice(0, 2000),
  });
  return NextResponse.json({ item }, { status: 201 });
}
