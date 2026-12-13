import { NextResponse, type NextRequest } from "next/server";
import { listLabChains } from "@/lib/lab/lab-chain-store";
import { labChainView } from "@/lib/lab/lab-chain-server";

export const dynamic = "force-dynamic";

/**
 * GET: the Lab's Upscale and Video → Video chains, newest first; `?running=1`
 * keeps only the ones still running. The queue drawer reads it for each
 * running chain's step and window count; `/api/queue` lists the running chain
 * itself (`resourceType: "lab-chain"`). A read.
 */
export async function GET(request: NextRequest) {
  const running = request.nextUrl.searchParams.get("running") === "1";
  const chains = listLabChains({ limit: 60 })
    .filter((chain) => !running || chain.status === "running")
    .map((chain) => labChainView(chain));
  return NextResponse.json({ chains }, { headers: { "cache-control": "no-store" } });
}
