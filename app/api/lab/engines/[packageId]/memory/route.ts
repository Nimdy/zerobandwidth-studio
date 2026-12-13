import { canonicalReceiptJson, type JsonValue } from "@/lib/receipts/types";
import { PackageExecutionMemoryQueryError, readPackageExecutionMemory, validatePackageExecutionMemoryQuery, type PackageExecutionMemoryQuery } from "@/lib/receipts/execution-memory-observations-server";

export const dynamic = "force-dynamic";

/** Stored observations only; an unavailable database is not an empty or healthy machine. */
export async function GET(request: Request, { params }: { params: Promise<{ packageId: string }> }) {
  const { packageId } = await params;
  const search = new URL(request.url).searchParams;
  const input: PackageExecutionMemoryQuery = { packageId,
    ...(search.has("limit") ? { limit: Number(search.get("limit")) } : {}),
    ...(search.has("asOf") ? { asOfSequence: Number(search.get("asOf")) } : {}),
    ...(search.has("before") ? { beforeSequence: Number(search.get("before")) } : {}),
  };
  try { validatePackageExecutionMemoryQuery(input); }
  catch (error) {
    if (error instanceof PackageExecutionMemoryQueryError) return Response.json({ error: error.message }, { status: 400 });
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Validating a memory query failed", error);
    return Response.json({ error: "Invalid memory query." }, { status: 400 });
  }
  const report = readPackageExecutionMemory(input);
  return new Response(canonicalReceiptJson(report as unknown as JsonValue), { status: report.status === "available" ? 200 : 503,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
}
