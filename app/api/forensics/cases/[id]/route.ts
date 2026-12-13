import { getCaseDetail } from "@/lib/forensics/store";
import { forensicError, forensicId, forensicJson } from "@/lib/forensics/http";

export const dynamic = "force-dynamic";

/**
 * Returns one forensic case with everything recorded in it: evidence, acquisitions, experiments, attempts,
 * receipts, derivations and the audit log. 404 for an unknown case. Writes nothing.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const item = getCaseDetail(forensicId((await params).id));
    return item ? forensicJson(item) : forensicJson({ error: "Case not found." }, 404);
  } catch (error) { return forensicError(error); }
}
