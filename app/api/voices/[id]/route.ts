import { NextResponse, type NextRequest } from "next/server";
import { deleteVoice, updateVoice } from "@/lib/projects/voice-store";
import { listProjectsReadOnly } from "@/lib/projects/store";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** PATCH { label?, note? } — rename / annotate a voice sample. */
export async function PATCH(request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  const body = (await request.json().catch(() => null)) as { label?: string; note?: string | null } | null;
  const voice = await updateVoice(id, { label: body?.label, note: body?.note });
  if (!voice) return NextResponse.json({ error: "Voice not found." }, { status: 404 });
  return NextResponse.json({ voice });
}

/**
 * DELETE — remove the sample + its audio file. Refused while a shot speaks it
 * (§8ck): the shot's next render would find no line, and its receipt names
 * the sample by digest. Take the line off the shot first.
 */
export async function DELETE(_request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  const speaking = (await listProjectsReadOnly()).flatMap((project) =>
    project.shots.filter((shot) => shot.voiceLine?.voiceId === id).map((shot) => `“${shot.label}” in ${project.name}`));
  if (speaking.length > 0) {
    return NextResponse.json(
      { error: `This line is spoken by ${speaking.slice(0, 3).join(", ")}${speaking.length > 3 ? ` and ${speaking.length - 3} more` : ""}. Take it off those shots first.` },
      { status: 409 },
    );
  }
  const ok = await deleteVoice(id);
  if (!ok) return NextResponse.json({ error: "Voice not found." }, { status: 404 });
  return NextResponse.json({ ok: true });
}
