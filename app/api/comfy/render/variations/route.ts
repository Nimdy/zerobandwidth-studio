import { NextResponse, type NextRequest } from "next/server";
import { cancelPrompt, ComfyError, queuePrompt } from "@/lib/comfy/client";
import { prepareEngine } from "@/lib/projects/model-residency";
import { getTemplate } from "@/lib/comfy/templates";
import { buildKeyframe } from "@/lib/comfy/pipeline-builder";
import { composeShotPrompt } from "@/lib/projects/prompt";
import { applyContract } from "@/lib/comfy/prompt-contracts";
import { getProject } from "@/lib/projects/store";
import { randomSeed, slugify } from "@/lib/utils";
import { appendPreference } from "@/lib/qa/preferences";
import { recordLibraryRenderAttempt } from "@/lib/qa/intelligence";
import {
  MULTI_PROMPT_RENDERING_ENABLED,
  MULTI_PROMPT_RENDERING_PAUSED_MESSAGE,
} from "@/lib/recovery/authority";

export const dynamic = "force-dynamic";

/**
 * Paused: answers 409 `{ error, recovery: { state: "read-only" } }` while
 * `MULTI_PROMPT_RENDERING_ENABLED` is false (lib/recovery/authority.ts).
 * Enabled, it queues N keyframe variations (distinct seeds) for one shot so the
 * director can pick the winner. Body: { projectId, shotId, count? }. Ephemeral —
 * nothing is written to the shot until the client picks one (via a normal shot patch).
 */
export async function POST(request: NextRequest) {
  if (!MULTI_PROMPT_RENDERING_ENABLED) {
    return NextResponse.json(
      {
        error: MULTI_PROMPT_RENDERING_PAUSED_MESSAGE,
        recovery: { active: true, state: "read-only" },
      },
      { status: 409 },
    );
  }
  const body = (await request.json().catch(() => null)) as {
    projectId?: string;
    shotId?: string;
    count?: number;
  } | null;
  if (!body?.projectId || !body?.shotId) {
    return NextResponse.json({ error: "projectId and shotId are required." }, { status: 400 });
  }
  const count = Math.min(6, Math.max(2, Math.round(body.count ?? 4)));

  const project = await getProject(body.projectId);
  const shot = project?.shots.find((s) => s.id === body.shotId);
  if (!project || !shot) {
    return NextResponse.json({ error: "Shot not found." }, { status: 404 });
  }
  if (!shot.prompt.trim()) {
    return NextResponse.json({ error: "Add a prompt first." }, { status: 400 });
  }

  try {
    const template = await getTemplate("z-image-turbo");
    if (!template) {
      return NextResponse.json({ error: "The 'z-image-turbo' template is missing." }, { status: 400 });
    }
    const prompt = applyContract(composeShotPrompt(project, shot), "z-image");
    const slug = slugify(shot.label);
    await prepareEngine("z-image");

    const variations: { promptId: string; seed: number }[] = [];
    for (let i = 0; i < count; i++) {
      const seed = randomSeed();
      const graph = buildKeyframe(template.workflow, {
        prompt,
        seed,
        width: shot.width,
        height: shot.height,
        outputPrefix: `keyframe/${project.slug}/${slug}/var-${seed}`,
      });
      const { promptId } = await queuePrompt(graph);
      recordLibraryRenderAttempt({
        kind: "keyframe-variation",
        promptId,
        projectId: project.id,
        entityId: shot.id,
        entityName: shot.label,
        subEntityName: `seed ${seed}`,
        prompt,
        seed,
        width: shot.width,
        height: shot.height,
        workflow: graph,
      });
      variations.push({ promptId, seed });
    }
    await appendPreference({
      kind: "variations-offered",
      projectId: project.id,
      shotId: shot.id,
      prompt,
      seeds: variations.map((v) => v.seed),
    });
    return NextResponse.json({ variations });
  } catch (error) {
    if (error instanceof ComfyError) return NextResponse.json({ error: error.message }, { status: error.status });
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Queueing keyframe variations failed", error);
    return NextResponse.json({ error: "Failed to queue variations." }, { status: 500 });
  }
}

/**
 * Cancel queued/running variation prompts (user backed out of the modal).
 * Best-effort per prompt: pending entries dequeue, the executing one is
 * interrupted; already-finished renders are untouched.
 */
export async function DELETE(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as { promptIds?: unknown } | null;
  const ids = Array.isArray(body?.promptIds)
    ? body.promptIds.filter((x): x is string => typeof x === "string").slice(0, 8)
    : [];
  if (ids.length === 0) {
    return NextResponse.json({ error: "promptIds required." }, { status: 400 });
  }
  for (const id of ids) await cancelPrompt(id);
  return NextResponse.json({ cancelled: ids.length });
}
