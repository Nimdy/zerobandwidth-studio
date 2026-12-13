import { getForensicReceipt, getExperimentSpec } from "@/lib/forensics/store";
import { compareForensicReceipts } from "@/lib/forensics/compare";
import { forensicError, forensicId, forensicJson } from "@/lib/forensics/http";

export const dynamic = "force-dynamic";
/**
 * Compares two sealed forensic receipts: inputs, analyzer, environment, parameters, resource limits, actual
 * execution, completion, outputs, findings and limitations, each row marked `equal` or not.
 * Query: `a` and `b`, the two receipt ids. 404 when either receipt is missing; 409 when a frozen specification is
 * unavailable. Returns `{ a, b, sameInputs, sameSpecification, rows, limitations }`. Writes nothing.
 */
export async function GET(request: Request) {
  try {
    const query = new URL(request.url).searchParams;
    const a = getForensicReceipt(forensicId(query.get("a")));
    const b = getForensicReceipt(forensicId(query.get("b")));
    if (!a || !b) return forensicJson({ error: "Both sealed receipts are required." }, 404);
    const specA = getExperimentSpec(a.experimentId); const specB = getExperimentSpec(b.experimentId);
    if (!specA || !specB) return forensicJson({ error: "A receipt's frozen specification is unavailable." }, 409);
    return forensicJson(compareForensicReceipts(a, b, specA, specB));
  } catch (error) { return forensicError(error); }
}
