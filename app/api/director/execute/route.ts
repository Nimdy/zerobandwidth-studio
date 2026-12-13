import { NextResponse, type NextRequest } from "next/server.js";
import {
  DIRECTOR_AUTHORITY,
  directorMutationDenied,
} from "@/lib/director/authority";
import { DirectorProposalError, parseDirectorReorderDecision } from "@/lib/director/reorder-proposal";
import { decideDirectorReorder } from "@/lib/director/reorder-proposal-server";
import { DestructiveMaintenanceBusyError } from "@/lib/projects/destructive-admission";
import { ActiveRunOwnershipError } from "@/lib/projects/store";

export const dynamic = "force-dynamic";

/** Only an explicit decision on a server-issued reorder proposal can execute. Legacy findings stay advisory. */
export async function POST(request: NextRequest) {
  const input = parseDirectorReorderDecision(await request.json().catch(() => null));
  if (input) {
    try {
      return NextResponse.json(await decideDirectorReorder(input.proposalId, input.decision));
    } catch (error) {
      if (error instanceof DirectorProposalError) return NextResponse.json({ error: error.message }, { status: error.status });
      if (error instanceof DestructiveMaintenanceBusyError || error instanceof ActiveRunOwnershipError) {
        return NextResponse.json({ error: error.message, activeShotIds: error instanceof ActiveRunOwnershipError ? error.shotIds : error.activeShotIds }, { status: 409 });
      }
      throw error;
    }
  }
  const denial = directorMutationDenied("finding execution");
  return NextResponse.json({ ...denial, authority: DIRECTOR_AUTHORITY }, { status: 409 });
}
