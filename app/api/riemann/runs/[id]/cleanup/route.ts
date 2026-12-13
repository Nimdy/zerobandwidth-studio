import { readRiemannJson, riemannErrorResponse, riemannJson } from "@/lib/riemann/http-server";
import { cleanupSettledAttempt } from "@/lib/riemann/storage-report-server";

export const dynamic = "force-dynamic";

/**
 * EXPLICIT CLEANUP of one SETTLED run's retained files (P15-T06): JSON `{apiVersion}` and nothing else. Removes only
 * the run's own attempt directory's partial declared output (`output.zre`, `restored.bin`) and staging names, never an
 * artifact, an input, a Forensics or Studio original, or anything outside that directory. 200
 * `{cleanup: {runId, attemptId, removed: [{path, kind, byteLength, sha256}], kept: [{..., reason}], removedBytes,
 * record}}`; `record` is the append-only cleanup record (null when nothing was removed, and then nothing is recorded).
 * A run that is not settled (or whose ledger job is still active) is 409 RUN_ACTIVE and nothing is removed. Inherently
 * idempotent: a second call finds nothing left. This is the app's own scratch, not an admission decision, so the
 * Lab's same-origin button may call it; the browser-origin rule (proxy.ts) still refuses a cross-site request.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await readRiemannJson(request, []);
    const result = await cleanupSettledAttempt((await params).id);
    return riemannJson({ cleanup: result });
  } catch (error) { return riemannErrorResponse(error); }
}
