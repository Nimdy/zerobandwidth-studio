import { telemetryDashboardData } from "@/lib/qa/intelligence";
import { redactPublicDiagnosticValue } from "@/lib/server/public-diagnostic-redaction";
import { markUnavailableTelemetryMedia } from "@/lib/telemetry/media-availability-server";

export const dynamic = "force-dynamic";

/**
 * Read-only render-intelligence dashboard payload. SQLite is canonical. Legacy
 * JSONL migration is deliberately not a side effect of inspecting telemetry.
 */
export async function GET(request: Request) {
  const searchParams = new URL(request.url).searchParams;
  const projectId = searchParams.get("projectId");
  const caseId = searchParams.get("case");
  const limit = Math.min(500, Math.max(20, Number(searchParams.get("limit")) || 200));
  return Response.json(
    redactPublicDiagnosticValue(
      markUnavailableTelemetryMedia(telemetryDashboardData({ projectId, caseId, limit })),
    ),
  );
}
