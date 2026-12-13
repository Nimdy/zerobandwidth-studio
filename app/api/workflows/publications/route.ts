import { NextResponse } from "next/server";

import { getWorkflowPublicationSnapshot } from "@/lib/comfy/workflow-publication";

export const dynamic = "force-dynamic";

/** Pure publication status. It never creates or repairs library files. */
export async function GET() {
  return NextResponse.json(await getWorkflowPublicationSnapshot());
}
