import { NextResponse, type NextRequest } from "next/server";
import {
  DIRECTOR_AUTHORITY,
  directorMutationDenied,
} from "@/lib/director/authority";

export const dynamic = "force-dynamic";

/**
 * Returns the Director's authority, which is always advisor mode.
 * Returns `{ mode: "advisor", authority }`: the Director may review, chat and recommend, and may not
 * mutate projects, queue renders, auto-fix or auto-train. Writes nothing.
 */
export async function GET() {
  return NextResponse.json({ mode: "advisor", authority: DIRECTOR_AUTHORITY });
}

/**
 * Compatibility route: autonomy is intentionally unavailable in advisor mode. Always 409 with the mutation denial and
 * `authority`; writes nothing.
 */
export async function POST(_request: NextRequest) {
  const denial = directorMutationDenied("autonomy change");
  return NextResponse.json({ ...denial, authority: DIRECTOR_AUTHORITY }, { status: 409 });
}
