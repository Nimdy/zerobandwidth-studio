import { NextResponse, type NextRequest } from "next/server";

import { extractModels, parseWorkflow } from "@/lib/comfy/graph";
import {
  WorkflowCatalogReadError,
  getWorkflowCatalog,
  readWorkflowCatalogSource,
} from "@/lib/comfy/workflow-catalog";
import type { WorkflowCatalogDetailResponse } from "@/lib/comfy/workflow-catalog-types";
import { getWorkflowPublicationSnapshot } from "@/lib/comfy/workflow-publication";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/** Pure artifact detail. Visual workflows are never converted to API format. */
export async function GET(_request: NextRequest, { params }: Context) {
  const { id } = await params;
  const catalog = await getWorkflowCatalog();
  const artifact = catalog.artifacts.find((candidate) => candidate.id === id);
  if (!artifact) {
    return NextResponse.json({ error: "Workflow artifact not found." }, { status: 404 });
  }

  const issues = catalog.issues.filter((issue) => issue.artifactId === artifact.id);
  const publicationSnapshot = await getWorkflowPublicationSnapshot({ catalog });
  const publication =
    publicationSnapshot.items.find((candidate) => candidate.artifactId === artifact.id) ?? null;
  let sourceAvailable = false;
  let graph: WorkflowCatalogDetailResponse["graph"] = null;
  let models: WorkflowCatalogDetailResponse["models"] = [];

  if (artifact.registered && artifact.revisionVerified) {
    try {
      const source = await readWorkflowCatalogSource(artifact.id);
      sourceAvailable = true;
      if (source.format === "api") {
        graph = parseWorkflow(source.parsed);
        models = extractModels(source.parsed);
      }
    } catch (error) {
      if (error instanceof WorkflowCatalogReadError) {
        return NextResponse.json(
          {
            error: error.message,
            code: error.code,
            artifact,
            issues: [
              ...issues,
              {
                code: error.code,
                message: error.message,
                artifactId: artifact.id,
                relativePath: artifact.relativePath,
              },
            ],
            sourceAvailable: false,
            graph: null,
            models: [],
            publication,
          },
          { status: 409 },
        );
      }
      throw error;
    }
  }

  const body: WorkflowCatalogDetailResponse = {
    artifact,
    issues,
    sourceAvailable,
    graph,
    models,
    publication,
  };
  return NextResponse.json(body);
}
