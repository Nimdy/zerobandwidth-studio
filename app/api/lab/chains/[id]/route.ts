import { NextResponse, type NextRequest } from "next/server";
import { readLabChain } from "@/lib/lab/lab-chain-store";
import { labChainView } from "@/lib/lab/lab-chain-server";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/** GET: one Upscale or Video → Video chain: its plan, its windows and their Runs, what it made. A read. */
export async function GET(_request: NextRequest, { params }: Context) {
  const { id } = await params;
  const chain = readLabChain(id);
  if (!chain) return NextResponse.json({ error: "No such Lab chain." }, { status: 404 });
  return NextResponse.json({ chain: labChainView(chain) }, { headers: { "cache-control": "no-store" } });
}
