import { NextResponse, type NextRequest } from "next/server";
import {
  deleteProject,
  ProjectEditSourceChangedError,
} from "@/lib/projects/store";
import { reconcileSceneBuilderShotPlanning } from "@/lib/projects/scene-builder-shot-plan-reconcile";
import { ProjectRenderStateUnavailableError, readProjectRenderState } from "@/lib/projects/project-render-state";
import { pickProjectEdit } from "@/lib/projects/contracts";
import { applyProjectEdit } from "@/lib/projects/project-edit-server";
import { FilmLibraryPickError } from "@/lib/projects/planning/film-library-server";
import { deleteProjectFiles } from "@/lib/comfy/storage";
import { validateProjectPatch } from "@/lib/projects/validate";
import { ltxModelWeightsHostRefusal } from "@/lib/projects/ltx-run-package";
import { FinalCutApprovalChangedError, isFinalCutApprovalIdentity } from "@/lib/projects/final-cut-approval";
import {
  DestructiveMaintenanceBusyError,
  withProjectDestructiveMaintenance,
} from "@/lib/projects/destructive-admission";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * Returns one project, with each queued or rendering shot's phase overlaid from the GPU job ledger.
 * Its one write: a Scene Builder Shot planning Run still marked "planning" with no durable job after
 * 30 s is settled as failed (an orphan left by a restart), and logged.
 * Returns `{ project }`; 404 when missing; 503 when the job ledger cannot be read.
 */
export async function GET(_request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const project = await reconcileSceneBuilderShotPlanning(projectId);
  if (!project) {
    return NextResponse.json({ error: "Project not found." }, { status: 404 });
  }
  try {
    return NextResponse.json({ project: readProjectRenderState(project) });
  } catch (error) {
    if (error instanceof ProjectRenderStateUnavailableError) return NextResponse.json({ error: error.message }, { status: 503 });
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Reading the project's render state failed", error);
    return NextResponse.json({ error: "Could not read the project's render state." }, { status: 503 });
  }
}

/**
 * Edits a project's configuration or planning words.
 * Body: any of `name`, `songTitle`, `genre`, `negativePreset`, `customNegative`, `aspect`, `fps`,
 * `defaultDurationSeconds`, `defaultMode`, `promptEnhance`, `renderQuality`, `keyframeEngine`,
 * `continuity`, `brief`, `treatment`, `kind`, `targetDurationSeconds`,
 * `finalCutApproved`, `ltxRenderBudgetId`, `ltxModelWeights` ("int8", "bf16" or null), `castPolicy`,
 * `directorCastsLibrary` and `filmLibrary`;
 * other keys are ignored, except the retired video-only switch `ltxAudioDefault`, which is refused (400)
 * whatever its value: every clip keeps its sound, and the cut chooses what the film carries. `expectedFinalCut` (the exact master ref and createdAt), when sent, guards a
 * `finalCutApproved` change and is refused (400) without one.
 * A patch of planning words only (name, songTitle, genre, brief, treatment, targetDurationSeconds,
 * directorCastsLibrary, filmLibrary) is written directly. Anything else goes through the project
 * source-mutation fence: refused (409, with `activeShotIds` and `activeJobs`) while this project has
 * active generation work, the shared heavy-work slot is held, or ComfyUI's queue is not empty.
 * Returns `{ project }`. 400 on invalid input or a `filmLibrary` pick naming no library record;
 * 404 when missing; 409 when the final cut changed since `expectedFinalCut`, or for BF16 weights on a machine that
 * does not run them.
 */
export async function PATCH(request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const body = (await request.json().catch(() => null)) as unknown;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Invalid body." }, { status: 400 });
  }
  const patch = pickProjectEdit(body as Record<string, unknown>);
  const expectedFinalCut = (body as Record<string, unknown>).expectedFinalCut;
  if (expectedFinalCut !== undefined && (!isFinalCutApprovalIdentity(expectedFinalCut) || patch.finalCutApproved === undefined)) {
    return NextResponse.json({ error: "expectedFinalCut requires an exact master ref, createdAt and finalCutApproved change." }, { status: 400 });
  }
  const invalid = validateProjectPatch(patch);
  if (invalid) {
    return NextResponse.json({ error: invalid }, { status: 400 });
  }
  /* BF16 weights on a machine that has none: refused before the fence, in words (owner, 2026-12-09). */
  const weightsRefusal = ltxModelWeightsHostRefusal(patch.ltxModelWeights);
  if (weightsRefusal) return NextResponse.json({ error: weightsRefusal }, { status: 409 });
  const apply = async () => {
    const project = await applyProjectEdit(projectId, patch, { expectedFinalCut });
    if (!project) {
      return NextResponse.json({ error: "Project not found." }, { status: 404 });
    }
    return NextResponse.json({ project });
  };
  try {
    return await apply();
  } catch (error) {
    if (error instanceof FinalCutApprovalChangedError || error instanceof ProjectEditSourceChangedError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    if (error instanceof FilmLibraryPickError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof DestructiveMaintenanceBusyError) {
      return NextResponse.json(
        {
          error: error.message,
          activeShotIds: error.activeShotIds,
          activeJobs: error.activeJobs,
        },
        { status: 409 },
      );
    }
    throw error;
  }
}

/**
 * Deletes a project and its media: under ComfyUI's output, the slug-keyed keyframe, video, character,
 * export and design folders and the id-keyed keyframe, storyboard and song folders; under its input,
 * each shot's audio slice.
 * Runs under the project destructive-maintenance fence: refused (409, with `activeShotIds` and
 * `activeJobs`) while the project has active generation work or effect renders, the shared heavy-work
 * slot is held, ComfyUI's queue is not empty, or any shot still shows an active render.
 * Returns `{ ok: true }`; 404 when missing.
 */
export async function DELETE(_request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  try {
    return await withProjectDestructiveMaintenance(
      projectId,
      "Delete project",
      async () => {
        const deletion = await deleteProject(projectId);
        if (deletion.outcome === "busy") {
          return NextResponse.json(
            {
              error: "Stop the project's active renders before deleting it.",
              activeShotIds: deletion.activeShotIds,
            },
            { status: 409 },
          );
        }
        if (deletion.outcome === "not-found" || !deletion.project) {
          return NextResponse.json({ error: "Project not found." }, { status: 404 });
        }
        // Keep maintenance ownership through disk cleanup: a direct route that
        // read this project just before deletion cannot enter GPU prep while
        // its source files are being reclaimed.
        await deleteProjectFiles(deletion.project.slug, deletion.project.shots, deletion.project.id).catch(() => {});
        return NextResponse.json({ ok: true });
      },
    );
  } catch (error) {
    if (error instanceof DestructiveMaintenanceBusyError) {
      return NextResponse.json(
        {
          error: error.message,
          activeShotIds: error.activeShotIds,
          activeJobs: error.activeJobs,
        },
        { status: 409 },
      );
    }
    throw error;
  }
}
