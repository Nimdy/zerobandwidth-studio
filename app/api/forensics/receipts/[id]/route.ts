import { getForensicReceipt } from "@/lib/forensics/store";
import { forensicError, forensicId, forensicJson } from "@/lib/forensics/http";

export const dynamic = "force-dynamic";
/**
 * Returns one sealed ForensicReceipt as stored, as `{ receipt }`. 404 for an unknown receipt. Writes nothing.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const receipt = getForensicReceipt(forensicId((await params).id));
    return receipt ? forensicJson({ receipt }) : forensicJson({ error: "Receipt not found." }, 404);
  } catch (error) { return forensicError(error); }
}
