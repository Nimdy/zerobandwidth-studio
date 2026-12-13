import { NextResponse, type NextRequest } from "next/server";
import { labChainView, stopLabChain } from "@/lib/lab/lab-chain-server";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/**
 * POST: stop a chain. No further window starts, the active window's Run is
 * asked to stop through the ordinary ledger, and a CPU step (the master, a
 * join) is aborted. Files already written stay; nothing is deleted.
 */
export async function POST(_request: NextRequest, { params }: Context) {
  const { id } = await params;
  const chain = stopLabChain(id);
  if (!chain) return NextResponse.json({ error: "No such Lab chain." }, { status: 404 });
  return NextResponse.json({ chain: labChainView(chain) });
}
