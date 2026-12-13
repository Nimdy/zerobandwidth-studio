import { handleAgentRequest, jsonOk } from "@/lib/agent/http";
import { cancelAgentJob } from "@/lib/agent/jobs";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/** Request stop on an existing admitted job. Never starts services or switches DGX mode. */
export async function POST(request: Request, { params }: Context) {
  return handleAgentRequest(request, async () => {
    const { id } = await params;
    return jsonOk(cancelAgentJob(id));
  });
}
