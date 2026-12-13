import { NextResponse, type NextRequest } from "next/server";
import { readLabLadderView } from "@/lib/lab/lab-ladder-view";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/**
 * GET: one ladder, its frozen spec and cursor, and every cell with the Run
 * each attempt admitted (status and output). A read: looking at a ladder
 * never starts or resumes its runner.
 */
export async function GET(_request: NextRequest, { params }: Context) {
  const { id } = await params;
  const view = readLabLadderView(id);
  if (!view) return NextResponse.json({ error: "No such ladder." }, { status: 404 });
  return NextResponse.json(view, { headers: { "cache-control": "no-store" } });
}
