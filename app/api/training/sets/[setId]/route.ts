import { NextResponse, type NextRequest } from "next/server";
import { patchTrainingSetFromRequest, readTrainingSetForView, trainingErrorBody } from "@/lib/training/training-set-server";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ setId: string }> };

/**
 * GET: one Training Set with its items, each with its caption lint (advice,
 * with the subject's cast form underlined where the trigger should stand),
 * why, tags and lineage, the set's digest, and its Brief. A read.
 */
export async function GET(_request: NextRequest, { params }: Context) {
  const { setId } = await params;
  const set = await readTrainingSetForView(setId);
  if (!set) return NextResponse.json({ error: "No such training set.", code: "training-set-missing" }, { status: 404 });
  return NextResponse.json({ set }, { headers: { "cache-control": "no-store" } });
}

/**
 * PATCH { brief: { judging, seeds, lookTargetRunIds, beforeReelRunIds } }:
 * the Brief (Training Studio B9), replaced whole. The judging words are
 * stored exactly as sent and nothing is added to them; the dataset digest
 * does not move.
 */
export async function PATCH(request: NextRequest, { params }: Context) {
  const { setId } = await params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "A set change must be JSON.", code: "invalid-request" }, { status: 400 });
  }
  try {
    return NextResponse.json({ set: patchTrainingSetFromRequest(setId, body) });
  } catch (error) {
    const refused = trainingErrorBody(error);
    return NextResponse.json(refused.body, { status: refused.status });
  }
}
