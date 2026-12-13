import { NextResponse, type NextRequest } from "next/server";
import { createVoice, getVoice } from "@/lib/projects/voice-store";
import { engineerVoice, type VoiceRackParams } from "@/lib/projects/voice-engineer";

export const dynamic = "force-dynamic";

/**
 * Voice Studio — run the DSP rack over a library take. Without `save` the
 * result is a PREVIEW (playable via the view route, not in the library);
 * with `save` it becomes a first-class Voice in the library. It used to also land
 * in the Live Code Room's `voices` sample bank; that room was deleted 2026-08-19
 * and the library is now the only destination.
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    voiceId?: string;
    params?: VoiceRackParams;
    save?: { label?: string; characterId?: string; note?: string | null };
  } | null;
  if (!body?.voiceId) return NextResponse.json({ error: "voiceId required." }, { status: 400 });
  const source = await getVoice(body.voiceId);
  if (!source) return NextResponse.json({ error: "Voice not found." }, { status: 404 });
  try {
    const { ref, durationSec } = await engineerVoice(source.audio, body.params ?? {});
    if (!body.save) return NextResponse.json({ preview: ref, durationSec });
    const label = body.save.label?.trim() || `${source.label}-engineered`;
    const voice = await createVoice({
      characterId: body.save.characterId ?? source.characterId,
      label,
      audio: ref,
      durationSec,
      note: body.save.note ?? `engineered from "${source.label}"`,
    });
    return NextResponse.json({ voice });
  } catch (e) {
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Voice engineering failed", e);
    return NextResponse.json({ error: "Voice engineering failed." }, { status: 500 });
  }
}
