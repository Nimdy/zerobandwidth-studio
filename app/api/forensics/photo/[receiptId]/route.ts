import { readPhotoPreview } from "@/lib/forensics/photo-preview-read-server";
import { forensicError, forensicId, forensicJson } from "@/lib/forensics/http";
export const dynamic = "force-dynamic";
/**
 * Returns the photo preview of one complete `native-frames` receipt of an acquired JPEG: its single native frame
 * and display PNG, verified against the receipt's retained outputs and the original's bytes.
 * Query: exactly one `caseId` and nothing else (400 otherwise). 409 when the receipt is not a complete same-case
 * photo receipt or its outputs differ. Writes nothing and runs no decoder.
 */
export async function GET(request: Request, { params }: { params: Promise<{ receiptId: string }> }) {
  try {
    const query=new URL(request.url).searchParams;
    if ([...query.keys()].some(k=>k!=="caseId") || query.getAll("caseId").length!==1) return forensicJson({error:"Choose exactly one case-bound photo receipt."},400);
    return forensicJson(await readPhotoPreview(forensicId((await params).receiptId),forensicId(query.get("caseId"))));
  } catch(error){return forensicError(error);}
}
