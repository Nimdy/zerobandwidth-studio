import { NextResponse, type NextRequest } from "next/server";
import { readTrainingReport } from "@/lib/training/training-report-server";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ runId: string }> };
/** GET only: current recorded facts, without inference, file scanning, evaluation or admission. */
export async function GET(request: NextRequest, { params }: Context) {
  const { runId } = await params;
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(runId)) return NextResponse.json({ error: "Invalid training Run ID." }, { status: 400 });
  const report = readTrainingReport(runId);
  if (!report) return NextResponse.json({ error: "No such training Run." }, { status: 404 });
  return NextResponse.json(report, { headers: { "cache-control": "no-store", ...(request.nextUrl?.searchParams.get("download") === "1" ? { "content-disposition": `attachment; filename="training-${runId}.json"` } : {}) } });
}
