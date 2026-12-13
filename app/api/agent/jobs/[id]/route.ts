import { handleAgentRequest, jsonOk } from "@/lib/agent/http";
import { agentJobStatus } from "@/lib/agent/jobs";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/** Read-only job projection. Does not admit work or control services. */
export async function GET(request: Request, { params }: Context) {
  return handleAgentRequest(request, async () => {
    const { id } = await params;
    return jsonOk(agentJobStatus(id));
  });
}
