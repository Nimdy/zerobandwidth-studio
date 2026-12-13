import { COMPUTATION_FIELDS, admitComputation } from "@/lib/riemann/research-lanes-server";
import { readRiemannJson, requireIdempotencyKey, riemannErrorResponse, riemannJson } from "@/lib/riemann/http-server";

export const dynamic = "force-dynamic";

/**
 * Admit one computation (not a hypothesis) with an Idempotency-Key. JSON `{apiVersion, kind, ...}`, one of:
 *  - `{kind: "zeta-zeros", count: "1".."10000"}`: the first `count` zeros of ζ on the critical line with count checks
 *    against N(T) (progressUnit "zeros").
 *  - `{kind: "zeta-domain", sigma: [min, max] ⊂ [0, 4], t: [min, max] ⊂ [-1000, 1000], width, height}` (16..512 each,
 *    width × height ≤ 262,144): ζ(σ+it) with an error bound per grid cell (progressUnit "grid-rows").
 *  - `{kind: "hardy-z", t: [t0, t1] with 0 ≤ t0 < t1 ≤ 10000, samples: 64..20000}`: Z(t) samples, method per
 *    sample, refined sign-change brackets and the Riemann–von Mangoldt count for comparison (progressUnit "samples").
 *  - `{kind: "prime-counting", xMax: "100".."1000000000" (Count), samples: 32..2000}`: at log-spaced x, π(x) exact,
 *    ψ(x) enclosure, Schoenfeld band, li(x) and R(x) with stated error estimates (progressUnit "points").
 *  - `{kind: "key-space-certificate", setId}` (H-CRYPTO-2 / H-ZK-4): the exact injectivity certificate W(K) of one
 *    published CSIDH-family parameter set from the committed registry (422 "set_id" otherwise), by closed forms per
 *    block at every 2-adic level, with its margin log₂(p + 4) − log₂ W and its agreement with the recorded offline run
 *    qual-80e1f2d8 (progressUnit "levels").
 *  - `{kind: "key-space-toy", p, family}`: one toy set of the frozen panel T (p one of its 20 primes, 422 "toy_p";
 *    family box[-m,m], [0,m], S(m), {-1,+1}, ball r=…, wombat<=M or wombat==M, 422 "toy_family"; at most 20,000 keys,
 *    422 "toy_keys"): every key placed on its class by reduced forms of discriminant −4p, colliding pairs compared with
 *    p + 4 (Theorem T), and W (progressUnit "keys"). Exact integers; not a hardness or post-quantum security claim.
 *  - `{kind: "lean-export-check", target, checker?}`: one Lean export check of a target from the closed set (a
 *    published target names one checker; the fixture takes none and runs every checker), run by the Lean provider;
 *    503 PROVIDER_UNAVAILABLE when Lean is not installed on this host.
 * A member of another kind is 400 UNKNOWN_FIELD; a value out of bounds is 422 SPEC_INVALID with its reason. Each is
 * computed by its lane's provider (zeta or Lean) on the shared worker (operation "benchmark", the same scope and limits as every
 * Riemann run); the report is verified before it is published. 202 `{run}` with a Location; the same key and request
 * return the original run, a different request 409; an identical active computation is 409 RUN_ACTIVE. The latest
 * verified result of each kind is served by GET /api/riemann/atlas/computed and its layer by
 * GET /api/riemann/atlas/layers/[runId].
 */
export async function POST(request: Request) {
  try {
    const key = requireIdempotencyKey(request);
    const body = await readRiemannJson(request, COMPUTATION_FIELDS);
    const { run } = await admitComputation(body, key);
    return riemannJson({ run }, 202, { location: `/api/riemann/runs/${run.runId}` });
  } catch (error) { return riemannErrorResponse(error); }
}
