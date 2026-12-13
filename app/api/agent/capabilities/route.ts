import { agentCapabilities } from "@/lib/agent/capabilities";
import { handleAgentRequest, jsonOk } from "@/lib/agent/http";

export const dynamic = "force-dynamic";

/** Side-effect free capability snapshot for trusted agent clients. */
export async function GET(request: Request) {
  return handleAgentRequest(request, async () => jsonOk(agentCapabilities()));
}
