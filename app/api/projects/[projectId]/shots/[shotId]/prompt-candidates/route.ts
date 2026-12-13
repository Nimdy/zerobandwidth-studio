import {
  issueLtxI2vPromptCandidateRefusal,
  issuePromptCandidateHttpStatus,
  parseIssueLtxI2vPromptCandidateInput,
  ISSUE_CANDIDATE_MALFORMED,
  type IssueLtxI2vPromptCandidateResult,
} from "@/lib/projects/prompt-authorship";
import { issueLtxI2vPromptCandidate } from "@/lib/projects/prompt-candidate-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string; shotId: string }> };

function resultResponse(result: IssueLtxI2vPromptCandidateResult): Response {
  const status = issuePromptCandidateHttpStatus(result.outcome);
  return result.outcome === "issued"
    ? Response.json(result, { status })
    : Response.json({ ...result, error: result.reason }, { status });
}

/** Issue immutable preview evidence. This command cannot edit the Shot. */
export async function POST(request: Request, { params }: Ctx) {
  const { projectId, shotId } = await params;
  const body = await request.json().catch(() => null);
  /*
   * A refusal has to say what it refused. The parser returns one `null` for
   * "not shaped like a request" and for "well-formed but does not compile", and
   * reporting both as a shape complaint sent producers hunting for a typo when
   * the compiler had a real, specific objection — a camera move paired with a
   * framing this rig measured as broken, for instance.
   */
  const refusal = issueLtxI2vPromptCandidateRefusal(body);
  if (refusal) return Response.json(refusal, { status: 400 });
  const input = parseIssueLtxI2vPromptCandidateInput(body);
  if (!input) return Response.json({ error: ISSUE_CANDIDATE_MALFORMED, issues: [] }, { status: 400 });
  return resultResponse(await issueLtxI2vPromptCandidate(projectId, shotId, input));
}
