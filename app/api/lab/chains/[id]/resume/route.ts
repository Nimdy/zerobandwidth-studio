import { NextResponse, type NextRequest } from "next/server";
import { labChainView, resumeLabChain } from "@/lib/lab/lab-chain-server";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/**
 * POST: carry on a running chain that nothing is driving (a restart between
 * windows or during the master). It continues from its durable cursor and
 * starts nothing the cursor does not call for; a failed or stopped chain is
 * not resumed.
 */
export async function POST(_request: NextRequest, { params }: Context) {
  const { id } = await params;
  const chain = resumeLabChain(id);
  if (!chain) return NextResponse.json({ error: "No such Lab chain." }, { status: 404 });
  if (chain.status !== "running") return NextResponse.json({ error: `That chain is ${chain.status}; only a running chain resumes.` }, { status: 409 });
  return NextResponse.json({ chain: labChainView(chain) });
}
