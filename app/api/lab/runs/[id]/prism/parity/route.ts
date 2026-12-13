import { ingestPrismParityVerdict, PRISM_PARITY_MAX_BYTES, PrismParityIntakeError } from "@/lib/lab/prism-parity-intake-server";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

/** Explicit private CPU evidence intake. Body is the original UTF-8 harness verdict, never a rewritten summary. */
export async function POST(request: Request, { params }: Context) {
  const { id } = await params;
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = request.body?.getReader();
  if (!reader) return Response.json({ error: "Send the original verdict bytes" }, { status: 400 });
  try {
    for (;;) {
      const next = await reader.read(); if (next.done) break;
      size += next.value.byteLength;
      if (size > PRISM_PARITY_MAX_BYTES) { await reader.cancel(); return Response.json({ error: "Verdict exceeds 262144 bytes" }, { status: 413 }); }
      chunks.push(next.value);
    }
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    return Response.json(await ingestPrismParityVerdict(id, bytes), { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof PrismParityIntakeError) return Response.json({ error: error.message }, { status: error.status });
    // Do not echo malformed/private instruction content in an error response.
    return Response.json({ error: "Verdict intake failed; retry only the same original source after checking its receipt" }, { status: 400 });
  } finally { reader.releaseLock(); }
}
