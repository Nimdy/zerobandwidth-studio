import { agentCallerFromRequest } from "@/lib/agent/auth";
import { generateAgentImage, parseAgentGenerateImageBody } from "@/lib/agent/generate-image";
import { handleAgentRequest, jsonOk, readAgentJson } from "@/lib/agent/http";

export const dynamic = "force-dynamic";

/**
 * Intent-only still generation. Reuses the sovereign artist still path:
 * words → Z-Image package → Guardian/admission → durable job → receipt.
 * Callers cannot supply graphs, checkpoints, or output paths.
 */
export async function POST(request: Request) {
  return handleAgentRequest(request, async () => {
    const input = parseAgentGenerateImageBody(await readAgentJson(request));
    const result = await generateAgentImage(input, agentCallerFromRequest(request));
    return jsonOk(result);
  });
}
