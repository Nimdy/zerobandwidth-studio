import {
  acceptPromptCandidateHttpStatus,
  parseAcceptPromptCandidateInput,
  type AcceptPromptCandidateResult,
} from "@/lib/projects/prompt-authorship";
import { acceptPromptCandidate } from "@/lib/projects/prompt-candidate-server";
import {
  DestructiveMaintenanceBusyError,
  withShotSourceMutationMaintenance,
} from "@/lib/projects/destructive-admission";

export const dynamic = "force-dynamic";

type Ctx = {
  params: Promise<{ projectId: string; shotId: string; candidateId: string }>;
};

function resultResponse(result: AcceptPromptCandidateResult): Response {
  const status = acceptPromptCandidateHttpStatus(result.outcome);
  return "reason" in result
    ? Response.json({ ...result, error: result.reason }, { status })
    : Response.json(result, { status });
}

/** Adopt only the exact, still-current preview named by the producer's proof. */
export async function POST(request: Request, { params }: Ctx) {
  const { projectId, shotId, candidateId } = await params;
  const body = await request.json().catch(() => null);
  const proof = parseAcceptPromptCandidateInput(body);
  if (!proof) {
    return Response.json(
      { error: "Prompt Candidate acceptance proof is malformed or contains unknown keys." },
      { status: 400 },
    );
  }
  if (candidateId !== proof.candidateId) {
    return Response.json(
      { error: "The Prompt Candidate path does not match the acceptance proof." },
      { status: 400 },
    );
  }

  try {
    return await withShotSourceMutationMaintenance(
      projectId,
      shotId,
      "Accept exact Guided prompt candidate",
      async () => resultResponse(await acceptPromptCandidate(projectId, shotId, proof)),
    );
  } catch (error) {
    if (error instanceof DestructiveMaintenanceBusyError) {
      return Response.json(
        { error: error.message, activeShotIds: error.activeShotIds },
        { status: 409 },
      );
    }
    throw error;
  }
}
