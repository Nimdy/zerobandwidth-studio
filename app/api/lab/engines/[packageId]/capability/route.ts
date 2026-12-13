import { readSelectedRunCapability, SelectedRunCapabilityQueryError, validateSelectedRunCapabilityQuery } from "@/lib/system/hardware/capability-server";
export const dynamic = "force-dynamic";
/** Explicit advisory inspection of one selected Run. No generation or installation. */
export async function GET(request: Request, { params }: { params: Promise<{ packageId: string }> }) {
  const { packageId } = await params;
  const runId = new URL(request.url).searchParams.get("runId") ?? "";
  try { validateSelectedRunCapabilityQuery(packageId, runId); }
  catch (error) {
    if (error instanceof SelectedRunCapabilityQueryError) return Response.json({ error: error.message }, { status: 400 });
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Validating a capability query failed", error);
    return Response.json({ error: "Invalid capability query." }, { status: 400 });
  }
  const report = await readSelectedRunCapability(packageId, runId);
  return Response.json(report, { status: report.status === "available" ? 200 : 503, headers: { "cache-control": "no-store" } });
}
