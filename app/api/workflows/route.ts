import { NextResponse } from "next/server";

import { getWorkflowCatalog } from "@/lib/comfy/workflow-catalog";
import type { WorkflowCatalogListResponse } from "@/lib/comfy/workflow-catalog-types";
import { getWorkflowPublicationSnapshot } from "@/lib/comfy/workflow-publication";

export const dynamic = "force-dynamic";

/** Pure catalog projection. It performs no conversion, publication, or repair. */
export async function GET() {
  const catalog = await getWorkflowCatalog();
  const publications = await getWorkflowPublicationSnapshot({ catalog });
  const body: WorkflowCatalogListResponse = {
    artifacts: catalog.artifacts,
    issues: catalog.issues,
    summary: catalog.summary,
    publications,
  };
  return NextResponse.json(body);
}
