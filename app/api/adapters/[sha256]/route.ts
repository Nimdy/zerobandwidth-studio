import { NextResponse, type NextRequest } from "next/server";
import { isAdapterState } from "@/lib/adapters/adapter-registry";
import { AdapterStateError, readAdapter } from "@/lib/adapters/adapter-store";
import { changeAdapterState } from "@/lib/adapters/adapter-state-server";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ sha256: string }> };

/** GET: one adapter by its SHA-256. A read. */
export async function GET(_request: NextRequest, { params }: Context) {
  const { sha256 } = await params;
  const adapter = readAdapter(sha256);
  if (!adapter) return NextResponse.json({ error: "No such adapter." }, { status: 404 });
  return NextResponse.json({ adapter }, { headers: { "cache-control": "no-store" } });
}

/**
 * PATCH: the adapter's state and the reason, and nothing else. An adapter's
 * bytes, subject, trigger and evidence belong to it and never change here;
 * `revoked` is terminal. Allowed moves: candidate -> available | retired |
 * revoked; available -> retired | revoked; retired -> available | revoked.
 * Revoking is refused while a Run that names the adapter is still active
 * (lib/adapters/adapter-state-server.ts): retire it first.
 */
export async function PATCH(request: NextRequest, { params }: Context) {
  const { sha256 } = await params;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Send { state, reason }." }, { status: 400 });
  }
  const unexpected = Object.keys(body).filter((key) => key !== "state" && key !== "reason");
  if (unexpected.length > 0) {
    return NextResponse.json({ error: `Only an adapter's state and its reason change here; ${unexpected.join(", ")} cannot.` }, { status: 400 });
  }
  if (!isAdapterState(body.state)) return NextResponse.json({ error: "state must be candidate, available, retired or revoked." }, { status: 400 });
  if (typeof body.reason !== "string") return NextResponse.json({ error: "Say why the state changes (reason)." }, { status: 400 });
  try {
    return NextResponse.json({ adapter: changeAdapterState(sha256, body.state, body.reason) });
  } catch (error) {
    if (error instanceof AdapterStateError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
