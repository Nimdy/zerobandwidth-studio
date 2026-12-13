import { readReconstructionScene } from "@/lib/forensics/reconstruction-read-server";
import { forensicError, forensicId, forensicJson } from "@/lib/forensics/http";
export const dynamic = "force-dynamic";
/**
 * Returns the closed `forensic-reconstruction-scene/v1` descriptor of one sealed `gaussian-reconstruction` receipt:
 * its Gaussian PLY link, every camera (mapper poses for training photographs, estimated localized poses for held-back
 * ones; K and world-to-camera matrices row-major), registration failures apart, the registered config/criteria/
 * environment hashes, its parent receipts, and fixed labels (RESEARCH_RECONSTRUCTION, UNQUALIFIED, relative scale,
 * appearance at estimated poses — never camera accuracy).
 * Query: exactly one `caseId` and nothing else (400 otherwise). 409 when the receipt is not a same-case
 * reconstruction or its frozen inputs differ. Writes nothing and starts no analyzer.
 */
export async function GET(request: Request, { params }: { params: Promise<{ receiptId: string }> }) {
  try {
    const query=new URL(request.url).searchParams;
    if ([...query.keys()].some(k=>k!=="caseId") || query.getAll("caseId").length!==1) return forensicJson({error:"Choose exactly one case-bound reconstruction receipt."},400);
    return forensicJson(await readReconstructionScene(forensicId((await params).receiptId),forensicId(query.get("caseId"))));
  } catch(error){return forensicError(error);}
}
