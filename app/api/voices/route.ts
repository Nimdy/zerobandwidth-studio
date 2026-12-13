import { NextResponse, type NextRequest } from "next/server";
import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { OUTPUT_DIR } from "@/lib/comfy/comfy-io";
import { probeAudioSeconds } from "@/lib/comfy/ffmpeg";
import { getCharacter } from "@/lib/projects/character-store";
import { createVoice, listVoices } from "@/lib/projects/voice-store";
import type { ComfyRef } from "@/lib/projects/types";
import { refuseBrowserRequest } from "@/lib/server/browser-origin";

export const dynamic = "force-dynamic";

const MAX_BYTES = 100 * 1024 * 1024;
const VOICES_SUBFOLDER = "audio/voices";

/** GET ?characterId= — list voice samples (all, or one character's). */
export async function GET(request: NextRequest) {
  const refused = refuseBrowserRequest(request, { everyRequest: true });
  if (refused) return refused;
  const characterId = request.nextUrl.searchParams.get("characterId") ?? undefined;
  return NextResponse.json({ voices: await listVoices(characterId) });
}

/**
 * POST multipart — upload a voice sample for a character.
 * The file lands in ComfyUI's OUTPUT dir (played back via the existing view
 * route; future lipsync/training phases read it from the same place).
 */
export async function POST(request: NextRequest) {
  /* Not behind proxy.ts (a sample is up to 100 MB), so the browser-origin rule runs here first. */
  const refused = refuseBrowserRequest(request, { bodyTypes: ["multipart/form-data"] });
  if (refused) return refused;
  const form = await request.formData().catch(() => null);
  const file = form?.get("audio");
  const characterId = typeof form?.get("characterId") === "string" ? String(form.get("characterId")) : "";
  const label = typeof form?.get("label") === "string" ? String(form.get("label")).slice(0, 120) : "";
  const note = typeof form?.get("note") === "string" ? String(form.get("note")).slice(0, 500) : "";

  if (!(file instanceof File)) return NextResponse.json({ error: "No audio uploaded." }, { status: 400 });
  // Some browsers send WAVs with an empty type — trust the extension as fallback.
  const name = (file.name || "").toLowerCase();
  const looksAudio = file.type.startsWith("audio/") || /\.(wav|mp3|flac|ogg|m4a)$/.test(name);
  if (!looksAudio || file.size > MAX_BYTES) {
    return NextResponse.json({ error: "Voice sample must be an audio file (wav/mp3/flac/ogg/m4a) under 100MB." }, { status: 400 });
  }
  const character = await getCharacter(characterId).catch(() => null);
  if (!character) return NextResponse.json({ error: "Character not found." }, { status: 404 });

  const ext = name.match(/\.(wav|mp3|flac|ogg|m4a)$/)?.[1] ?? "wav";
  const filename = `voice_${randomUUID()}.${ext}`;
  const dir = path.join(OUTPUT_DIR, VOICES_SUBFOLDER);
  const dest = path.join(dir, filename);
  const ref: ComfyRef = { filename, subfolder: VOICES_SUBFOLDER, type: "output" };
  try {
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(dest, new Uint8Array(await file.arrayBuffer()));
    const durationSec = await probeAudioSeconds(dest).catch(() => 0);
    if (!(durationSec > 0.3)) {
      await fs.rm(dest, { force: true }).catch(() => undefined);
      return NextResponse.json({ error: "Could not decode any audio from that file." }, { status: 400 });
    }
    const voice = await createVoice({
      characterId,
      label: label || file.name.replace(/\.[^.]+$/, "").slice(0, 120),
      audio: ref,
      durationSec,
      note: note || null,
    });
    return NextResponse.json({ voice }, { status: 201 });
  } catch (error) {
    await fs.rm(dest, { force: true }).catch(() => undefined);
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Saving a voice sample failed", error);
    return NextResponse.json({ error: "Failed to save the voice sample." }, { status: 500 });
  }
}
