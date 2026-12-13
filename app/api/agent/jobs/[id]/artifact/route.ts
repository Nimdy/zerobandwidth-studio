import { handleAgentRequest } from "@/lib/agent/http";
import { agentJobArtifact } from "@/lib/agent/jobs";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/**
 * Stream a receipt-bound generated artifact. Callers identify the job, not a
 * filesystem path. Filename/subfolder query parameters are ignored.
 */
export async function GET(request: Request, { params }: Context) {
  return handleAgentRequest(request, async () => {
    const { id } = await params;
    return agentJobArtifact(id, request);
  });
}
