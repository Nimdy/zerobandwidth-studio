import { NextResponse, type NextRequest } from "next/server";

import {
  ItemWorkflowPackageContractError,
  parseItemWorkflowPackageRequest,
} from "@/lib/projects/item-workflow-package-contract";
import {
  admitItemWorkflowPackage,
  ItemWorkflowPackageAdmissionError,
  projectItemWorkflowPackage,
} from "@/lib/projects/item-workflow-package-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** POST — admit one exact, receipted item-reference Workflow Package Run (Z-Image, or klein base on the DGX Spark). */
export async function POST(request: NextRequest, { params }: Ctx) {
  try {
    const { id } = await params;
    const intent = parseItemWorkflowPackageRequest(await request.text());
    const projection = await admitItemWorkflowPackage({ itemId: id, intent });
    return NextResponse.json(
      {
        ...projection,
        // Compatibility cursor for existing item clients. The deterministic
        // Run id is also the requested ComfyUI prompt id.
        promptId: projection.item.promptId,
      },
      { status: 202 },
    );
  } catch (error) {
    if (error instanceof ItemWorkflowPackageContractError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    if (error instanceof ItemWorkflowPackageAdmissionError) {
      return NextResponse.json(
        {
          ...(error.projection ?? {}),
          error: error.message,
        },
        { status: error.status },
      );
    }
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Item reference Run admission failed", error);
    return NextResponse.json(
      { error: "Failed to admit item reference Run." },
      { status: 500 },
    );
  }
}

/** GET — pure item/Run projection; workers alone reconcile and settle. */
export async function GET(_request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  const projection = await projectItemWorkflowPackage(id);
  if (!projection) {
    return NextResponse.json({ error: "Item not found." }, { status: 404 });
  }
  return NextResponse.json(projection);
}
