import { NextResponse } from "next/server";
import { buildTraceSnapshot } from "@/lib/trace/snapshot";

export const dynamic = "force-dynamic";

/** Unified local pipeline trace: topology, live pulses, and recent receipts. */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  return NextResponse.json(await buildTraceSnapshot({
    projectId: params.get("projectId") || undefined,
    jobId: params.get("jobId") || undefined,
  }));
}
