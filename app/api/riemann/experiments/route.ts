import { EXPERIMENT_FIELDS, createExperiment, experimentsPage } from "@/lib/riemann/experiment-server";
import { customExperiment, customExperimentView } from "@/lib/riemann/custom-research-server";
import { optionalIdempotencyKey, pageLimit, readRiemannJson, riemannErrorResponse, riemannJson } from "@/lib/riemann/http-server";

export const dynamic = "force-dynamic";

/**
 * Freeze an experiment revision. A dataset-arms lane (H-CMP-1, H-CMP-2, H-CMP-3): JSON `{apiVersion, hypothesisId, datasetRevisionId,
 * arms: [armId], repetitions (1..20), seed, purpose: "development" | "qualification", budget: {profileId}}`. A
 * frozen-protocol lane (H-ARITH-1, H-PRIM-1, H-SPEC-1, H-NQR-1, H-GAP-1, H-APR-1): JSON `{apiVersion, hypothesisId, purpose, seed (1–128
 * characters), budget: {profileId}}` only — any other member is 400 UNKNOWN_FIELD; the grid, sample, bands, families
 * and verdict rule come from the research module's frozen protocol, which the configuration carries with its SHA-256.
 * A closed lane (H-CRYPTO-1) is 503 with its reason. Development never reads held-out data; qualification reads the
 * held-out split and each access is recorded on its ledger. 201 `{experimentRevision: {experimentRevisionId, kind,
 * hypothesisId, configSha256, ...frozen fields}}`; the same configuration replays its revision.
 *
 * CUSTOM RESEARCH: JSON `{apiVersion, custom: {hypothesis: {id: "U-…", title, statement, stoppingRule}, method:
 * "dataset-arms" | "operator", …, criteria, budget, parentExperimentRevisionId?}, preview?: boolean}` (members in
 * lib/riemann/custom-research-server.ts; every value an enumerated id or a bounded number). `preview: true` answers 200
 * `{preview: {method, hypothesisId, revisions: [{configSha256, config, existingRevisionId}]}}` and writes nothing;
 * otherwise 201 `{experimentRevision, experimentRevisions}` (one revision per sweep point, all in one transaction).
 */
export async function POST(request: Request) {
  try {
    const key = optionalIdempotencyKey(request);
    const body = await readRiemannJson(request, [...EXPERIMENT_FIELDS, "custom", "preview"]);
    if (body.custom !== undefined || body.preview !== undefined) {
      const result = customExperiment(body, key);
      if (result.preview) return riemannJson({ preview: result.preview }, 200);
      return riemannJson({ experimentRevision: result.experimentRevisions[0], experimentRevisions: result.experimentRevisions }, 201);
    }
    return riemannJson({ experimentRevision: createExperiment(body, key).experimentRevision }, 201);
  } catch (error) { return riemannErrorResponse(error); }
}

/** Experiment revisions of every kind newest first (custom ones with `kind: "custom"`), `?cursor=&limit=`, as `{items: [experimentRevision], nextCursor}`. Writes nothing. */
export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    return riemannJson(experimentsPage({ cursor: url.searchParams.get("cursor"), limit: pageLimit(url) }, customExperimentView));
  } catch (error) { return riemannErrorResponse(error); }
}
