import { NextResponse, type NextRequest } from "next/server";
import { reloadComfyNodePacksWhenIdle } from "@/lib/projects/model-residency";

export const dynamic = "force-dynamic";

const PACK = /^[a-z0-9][a-z0-9-]{0,63}$/;
const SHA256 = /^[a-f0-9]{64}$/;

/**
 * RESTART THE SPARK'S COMFYUI FOR THE NODE PACKS JUST INSTALLED.
 *
 * `scripts/spark/studio-ensure.sh` installs the tree's `comfy-nodes/<pack>`
 * into ComfyUI's custom_nodes and, when the running ComfyUI loaded an older
 * copy, asks here. The guardian decides and restarts
 * (`reloadComfyNodePacksWhenIdle`): only with an idle ledger, inside the heavy
 * slot, written ahead in the switch journal, under the unit's own policy and
 * owner, verified, and with the residency marker cleared. The installer never
 * restarts ComfyUI itself.
 *
 *   body  { "packs": [{ "pack": "cockpit-taps", "sha256": "<64 hex>" }] }
 *   200   { ok: true, outcome: "restarted", record }
 *   409   { ok: false, outcome: "refused", reason }   nothing ran; the packs load at ComfyUI's next start
 *   500   { ok: false, outcome: "failed", reason, record }   written ahead and not verified; restarts hold for 15 minutes
 *
 * The hashes name what the installer put in place; they are the journal's and
 * the trace's words for what the restart was for, and ComfyUI's own
 * /object_info says afterwards what it loaded.
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as { packs?: unknown } | null;
  const packs = Array.isArray(body?.packs) ? body.packs : null;
  const valid = packs !== null && packs.length > 0 && packs.length <= 8 && packs.every((entry) => {
    const candidate = entry as { pack?: unknown; sha256?: unknown } | null;
    return typeof candidate?.pack === "string" && PACK.test(candidate.pack) && typeof candidate.sha256 === "string" && SHA256.test(candidate.sha256);
  });
  if (!valid) {
    return NextResponse.json({ ok: false, error: "packs must be 1-8 entries of { pack, sha256 } (a lowercase pack name and a 64-hex SHA-256)." }, { status: 400 });
  }
  const purpose = (packs as { pack: string; sha256: string }[]).map((entry) => `${entry.pack} ${entry.sha256.slice(0, 12)}`).join(", ");
  const outcome = await reloadComfyNodePacksWhenIdle(purpose);
  if (outcome.kind === "restarted") return NextResponse.json({ ok: true, outcome: outcome.kind, record: outcome.record });
  if (outcome.kind === "refused") return NextResponse.json({ ok: false, outcome: outcome.kind, reason: outcome.reason }, { status: 409 });
  return NextResponse.json({ ok: false, outcome: outcome.kind, reason: outcome.reason, record: outcome.record }, { status: 500 });
}
