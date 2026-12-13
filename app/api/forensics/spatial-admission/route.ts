import { admitSpatialExecution } from "@/lib/forensics/spatial-admission-server";
import { assertForensicKeys, forensicError, forensicId, forensicJson, forensicText, readForensicJson } from "@/lib/forensics/http";

export const dynamic = "force-dynamic";
/**
 * Records forensic scene-execution eligibility from one retained historical gsplat runtime receipt and its
 * appended reconciliation note.
 * Body: `{ receiptId, resultManifestSha256, reconciliationEventId, reconciliationSha256 }`.
 * Same-origin JSON only (403, 415; 413 past 32 KiB).
 * Checks the receipt, the note, the service's matching successful runtime and every retained artifact, then asks
 * the forensic service to qualify it; 409 when anything differs. Returns the service's admission reply.
 * The admission is recorded by the forensic service; this launches no job, asserts no scientific qualification and
 * rewrites no receipt.
 */
export async function POST(request: Request) {
  try {
    const body = await readForensicJson(request);
    assertForensicKeys(body, ["receiptId", "resultManifestSha256", "reconciliationEventId", "reconciliationSha256"]);
    return forensicJson(await admitSpatialExecution({
      receiptId: forensicId(body.receiptId), reconciliationEventId: forensicId(body.reconciliationEventId),
      resultManifestSha256: forensicText(body.resultManifestSha256, "Result identity", 64),
      reconciliationSha256: forensicText(body.reconciliationSha256, "Reconciliation identity", 64),
    }));
  } catch (error) { return forensicError(error); }
}
