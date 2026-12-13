import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import type { ComfyRef } from "@/lib/projects/types";
import { refToPath } from "@/lib/comfy/ffmpeg";
import { createVoice } from "@/lib/projects/voice-store";
import { } from "@/lib/projects/voice-engineer";

export const dynamic = "force-dynamic";

const VOICE_URL = process.env.VOICE_SERVER_URL || "http://127.0.0.1:8095";

/** List the Designer's blendable base voices (proxied so the browser never
 * talks to the service directly). 503 with a setup hint when it's down. */
export async function GET() {
  try {
    const r = await fetch(`${VOICE_URL}/voices`, { cache: "no-store" });
    return NextResponse.json(await r.json(), { status: r.status });
  } catch {
    return NextResponse.json(
      { error: "Voice Designer service is down. Start it from the System page (or ./voice-server/voice-server.sh --start)." },
      { status: 503 },
    );
  }
}

/**
 * Design a voice: blend base voices + speak a line. Without `save` the WAV is
 * a preview; with `save` it joins the Voice Library.
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    text?: string;
    blend?: { voice: string; weight: number }[];
    speed?: number;
    save?: { characterId: string; label?: string };
  } | null;
  if (!body?.text?.trim()) return NextResponse.json({ error: "text required." }, { status: 400 });
  let r: Response;
  try {
    r = await fetch(`${VOICE_URL}/tts`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: body.text, blend: body.blend, speed: body.speed }),
    });
  } catch {
    return NextResponse.json(
      { error: "Voice Designer service is down. Start it from the System page (or ./voice-server/voice-server.sh --start)." },
      { status: 503 },
    );
  }
  if (!r.ok) {
    const err = await r.json().catch(() => ({ error: "TTS failed" }));
    return NextResponse.json(err, { status: r.status });
  }
  const bytes = Buffer.from(await r.arrayBuffer());
  const durationSec = Number(r.headers.get("x-seconds") ?? 0);
  const ref: ComfyRef = {
    filename: `designed_${randomUUID()}.wav`,
    subfolder: "audio/voices",
    type: "output",
  };
  const out = refToPath(ref);
  await fs.mkdir(path.dirname(out), { recursive: true });
  await fs.writeFile(out, bytes);
  if (!body.save) return NextResponse.json({ preview: ref, durationSec });
  const label = body.save.label?.trim() || "designed-voice";
  /*
   * The recipe is recorded as the server was asked to speak it (its own
   * defaults filled in: am_adam alone, speed clamped to 0.5-2), so the same
   * voice can speak another line later. Before 2026-09-29 the blend survived
   * only as the prose in `note`, which nothing can speak from.
   */
  const blend = (body.blend ?? []).filter((part) => typeof part?.voice === "string" && Number(part.weight) > 0)
    .map((part) => ({ voice: part.voice, weight: Number(part.weight) }));
  const voice = await createVoice({
    characterId: body.save.characterId,
    label,
    audio: ref,
    durationSec,
    note: `designed: ${(body.blend ?? []).map((b) => `${b.voice}×${b.weight}`).join(" + ")}`,
    text: body.text.trim(),
    recipe: {
      engine: "kokoro-82m",
      blend: blend.length ? blend : [{ voice: "am_adam", weight: 1 }],
      speed: Math.min(2, Math.max(0.5, Number(body.speed ?? 1) || 1)),
    },
  });
  return NextResponse.json({ voice });
}
