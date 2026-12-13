import { NextResponse, type NextRequest } from "next/server";
import { listLabChains } from "@/lib/lab/lab-chain-store";
import { labChainView } from "@/lib/lab/lab-chain-server";
import { LabToolError } from "@/lib/lab/lab-tools-server";
import { LabInputError } from "@/lib/lab/lab-inputs-server";
import { admitLabV2v, parseLabV2vRequest } from "@/lib/lab/lab-v2v-server";

export const dynamic = "force-dynamic";

/** GET: the Video → Video chains, newest first. A read. */
export async function GET() {
  return NextResponse.json({ chains: listLabChains({ tool: "v2v", limit: 30 }).map((chain) => labChainView(chain)) }, { headers: { "cache-control": "no-store" } });
}

/**
 * POST: RENDER. Admits exactly the plan the page showed (`planSha256`, from
 * POST /api/lab/v2v/plan): one IC-LoRA effect on the source, in windows when
 * it is longer than one pass, each window an ordinary lab-run Run through the
 * one worker. The instruction is bound as typed; the effect's trained word is
 * never inserted. 202 with the chain.
 */
export async function POST(request: NextRequest) {
  try {
    const body = parseLabV2vRequest(await request.json().catch(() => null), ["planSha256"]);
    if (typeof body.planSha256 !== "string" || !/^[a-f0-9]{64}$/.test(body.planSha256)) {
      return NextResponse.json({ error: "Send the planSha256 of the plan the page showed." }, { status: 400 });
    }
    const chain = await admitLabV2v({ ...body, planSha256: body.planSha256 });
    return NextResponse.json({ chain: labChainView(chain) }, { status: 202 });
  } catch (error) {
    if (error instanceof LabToolError || error instanceof LabInputError) return NextResponse.json({ error: error.message }, { status: error.status });
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Starting a Lab video-to-video effect failed", error);
    return NextResponse.json({ error: "The effect could not start." }, { status: 500 });
  }
}
