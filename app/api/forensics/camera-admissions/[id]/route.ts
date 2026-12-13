import { revalidateGeneratorCameraAdmission } from "@/lib/forensics/generator-camera-admission-server";
import { forensicError, forensicId, forensicJson } from "@/lib/forensics/http";

export const dynamic = "force-dynamic";
/**
 * Re-validates one generator camera admission and returns `{ admission, dataset }`.
 * A D2 admission is rebuilt from its reviewed generator qualification and the current source bytes and must match
 * what is stored; a Q2 admission must join its dataset exactly.
 * 404 for an unknown admission; 409 when its dataset or source lineage differs. Writes nothing.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try { return forensicJson(await revalidateGeneratorCameraAdmission(forensicId((await params).id))); }
  catch (error) { return forensicError(error); }
}
