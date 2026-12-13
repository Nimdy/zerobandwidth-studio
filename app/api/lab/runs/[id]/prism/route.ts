import { NextResponse, type NextRequest } from "next/server";
import { labPrismDeriveKind, labPrismDeriveResponse } from "@/lib/lab/lab-prism-derive-server";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/**
 * GET: the Counterfactual Prism of one Prism take, derived from the tap
 * tensors its receipt hashes (lib/lab/lab-prism-derive-server.ts). With no
 * `kind` it is the index (every stage, step and arm, the real ruler, the
 * labels and the take's standing under its lane's parity verdict); `kind=step`
 * (stage, step, arm) is one arm at one step, `kind=map` that step's token map
 * as Float32, `kind=depiction` (stage, step, of=real|<arm>) a latent2rgb
 * depiction as RGB bytes, and `kind=selftest` the derivation's own selftest.
 * A read: no tensor is used whose bytes do not re-hash to the receipt, and
 * nothing is written.
 */
export async function GET(request: NextRequest, { params }: Context) {
  const { id } = await params;
  const search = request.nextUrl.searchParams;
  const raw = search.get("kind");
  const kind = labPrismDeriveKind(raw === null && search.has("stage") ? "step" : raw);
  if (!kind) return NextResponse.json({ error: "kind is index, step, map, depiction or selftest." }, { status: 400 });
  return labPrismDeriveResponse(id, {
    kind,
    stage: search.get("stage"),
    step: search.get("step"),
    arm: search.get("arm"),
    of: search.get("of"),
  }, request.headers.get("if-none-match"));
}
