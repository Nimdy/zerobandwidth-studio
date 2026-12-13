import { readFileSync, rmSync } from "node:fs";
import { NextResponse, type NextRequest } from "next/server";
import { getVoice } from "@/lib/projects/voice-store";
import { exportVoicePack } from "@/lib/projects/voice-engineer";

export const dynamic = "force-dynamic";

/**
 * Suno-ready voice pack: the selected takes concatenated into one clean mono
 * 44.1k WAV (≤60s) — download and upload straight to Suno as the voice source.
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as { voiceIds?: string[] } | null;
  const ids = body?.voiceIds?.filter(Boolean) ?? [];
  if (!ids.length) return NextResponse.json({ error: "voiceIds required." }, { status: 400 });
  const voices = (await Promise.all(ids.map((id) => getVoice(id)))).filter(
    (v): v is NonNullable<typeof v> => !!v,
  );
  if (!voices.length) return NextResponse.json({ error: "No matching voices." }, { status: 404 });
  try {
    const pack = await exportVoicePack(voices.map((v) => v.audio));
    const bytes = readFileSync(pack.path);
    rmSync(pack.path, { force: true });
    return new NextResponse(bytes, {
      headers: {
        "content-type": "audio/wav",
        "content-disposition": `attachment; filename="voice-pack-${voices[0].label.replace(/[^a-z0-9_-]/gi, "_")}.wav"`,
        "x-pack-seconds": String(Math.round(pack.seconds)),
      },
    });
  } catch (e) {
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Exporting a voice pack failed", e);
    return NextResponse.json({ error: "Export failed." }, { status: 500 });
  }
}
