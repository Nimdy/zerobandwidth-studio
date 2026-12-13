import { NextResponse, type NextRequest } from "next/server";
import { listLabChains } from "@/lib/lab/lab-chain-store";
import { labChainView } from "@/lib/lab/lab-chain-server";
import { LabToolError } from "@/lib/lab/lab-tools-server";
import { LabInputError } from "@/lib/lab/lab-inputs-server";
import { admitLabUpscale, parseLabUpscaleRequest } from "@/lib/lab/lab-upscale-server";

export const dynamic = "force-dynamic";

/** GET: the Upscale tool's chains, newest first. A read. */
export async function GET() {
  return NextResponse.json({ chains: listLabChains({ tool: "upscale", limit: 30 }).map((chain) => labChainView(chain)) }, { headers: { "cache-control": "no-store" } });
}

/**
 * POST: IMPROVE. Admits exactly the plan the page showed (`planSha256`, from
 * POST /api/lab/upscale/plan): the source is copied in by its bytes, the
 * chain is recorded as its own durable cursor, and its loop starts — a CPU
 * master, or LTX x2 windows through the one worker and then the master. No
 * prompt, no Director, no project write; the output is a new file beside the
 * source. 202 with the chain.
 */
export async function POST(request: NextRequest) {
  try {
    const body = parseLabUpscaleRequest(await request.json().catch(() => null), ["planSha256"]);
    if (typeof body.planSha256 !== "string" || !/^[a-f0-9]{64}$/.test(body.planSha256)) {
      return NextResponse.json({ error: "Send the planSha256 of the plan the page showed." }, { status: 400 });
    }
    const chain = await admitLabUpscale({ ...body, planSha256: body.planSha256 });
    return NextResponse.json({ chain: labChainView(chain) }, { status: 202 });
  } catch (error) {
    if (error instanceof LabToolError || error instanceof LabInputError) return NextResponse.json({ error: error.message }, { status: error.status });
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Starting a Lab upscale failed", error);
    return NextResponse.json({ error: "The upscale could not start." }, { status: 500 });
  }
}
