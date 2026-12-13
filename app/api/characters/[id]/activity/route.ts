import { getCharacter } from "@/lib/projects/character-store";
import { characterRenderActivity } from "@/lib/projects/character-activity-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** Render telemetry only. Asset mutations need their own append-only ledger. */
export async function GET(request: Request, { params }: Ctx) {
  const { id } = await params;
  if (!(await getCharacter(id))) {
    return Response.json({ error: "Character not found." }, { status: 404 });
  }
  const requested = Number(new URL(request.url).searchParams.get("limit"));
  const limit = Number.isFinite(requested) && requested > 0 ? requested : 30;
  return Response.json({
    scope: "render-activity",
    characterId: id,
    items: characterRenderActivity(id, limit),
  });
}
