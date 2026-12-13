import { NextResponse, type NextRequest } from "next/server";

import {
  LocationEstablishingWorkflowPackageContractError,
  parseLocationEstablishingWorkflowPackageRequest,
} from "@/lib/projects/location-workflow-package-contract";
import {
  admitLocationEstablishingWorkflowPackage,
  LocationEstablishingWorkflowPackageAdmissionError,
  projectLocationEstablishingWorkflowPackage,
} from "@/lib/projects/location-workflow-package-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** POST — admit one exact, receipted location-establishing Run (Z-Image, or klein base on the DGX Spark). */
export async function POST(request: NextRequest, { params }: Ctx) {
  try {
    const { id } = await params;
    const intent = parseLocationEstablishingWorkflowPackageRequest(
      await request.text(),
    );
    const projection = await admitLocationEstablishingWorkflowPackage({
      locationId: id,
      intent,
    });
    return NextResponse.json(
      {
        ...projection,
        // Compatibility cursor for existing location clients. The durable Run
        // id is also the requested ComfyUI prompt id once the worker submits.
        promptId: projection.location.promptId,
      },
      { status: 202 },
    );
  } catch (error) {
    if (error instanceof LocationEstablishingWorkflowPackageContractError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    if (error instanceof LocationEstablishingWorkflowPackageAdmissionError) {
      return NextResponse.json(
        {
          ...(error.projection ?? {}),
          error: error.message,
        },
        { status: error.status },
      );
    }
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Location establishing Run admission failed", error);
    return NextResponse.json(
      { error: "Failed to admit location establishing Run." },
      { status: 500 },
    );
  }
}

/** GET — pure location/Run projection; workers alone reconcile and settle. */
export async function GET(_request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  const projection = await projectLocationEstablishingWorkflowPackage(id);
  if (!projection) {
    return NextResponse.json({ error: "Location not found." }, { status: 404 });
  }
  return NextResponse.json(projection);
}
