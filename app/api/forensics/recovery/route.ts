import { recoverAcquisitions } from "@/lib/forensics/store";
import { assertForensicKeys, forensicError, forensicJson, readForensicJson } from "@/lib/forensics/http";

export const dynamic = "force-dynamic";
/** Explicit maintenance command; reads never repair or initialize evidence. */
export async function POST(request: Request) {
  try {
    const body = await readForensicJson(request); assertForensicKeys(body, []);
    return forensicJson({ acquisitions: await recoverAcquisitions() });
  } catch (error) { return forensicError(error); }
}
