import { NextResponse, type NextRequest } from "next/server";

import {
  publishWorkflowArtifact,
  WorkflowPublicationError,
} from "@/lib/comfy/workflow-publication";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/** Publish one exact, revision-pinned Visual Workflow without overwriting drift. */
export async function POST(request: NextRequest, { params }: Context) {
  const { id } = await params;
  const body = (await request.json().catch(() => null)) as {
    action?: unknown;
    expectedRevisionId?: unknown;
  } | null;
  if (body?.action !== "publish" || typeof body.expectedRevisionId !== "string") {
    return NextResponse.json(
      { error: 'Expected { "action": "publish", "expectedRevisionId": string }.' },
      { status: 400 },
    );
  }

  try {
    return NextResponse.json(await publishWorkflowArtifact(id, body.expectedRevisionId));
  } catch (error) {
    if (error instanceof WorkflowPublicationError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    throw error;
  }
}
