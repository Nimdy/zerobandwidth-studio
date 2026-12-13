import type { IngredientsRender } from "@/lib/projects/ingredients-store";
import { INGREDIENTS_PENDING_HELD_MESSAGE } from "./authority";

/** Pure recovery projection: no ComfyUI query and no store/lock/residency write. */
export function projectIngredientsPoll(record: IngredientsRender | null) {
  if (!record) {
    return {
      phase: "unknown",
      video: null,
      error: "No stored Ingredients render has that prompt id.",
      recovery: { active: true as const, state: "read-only" as const },
    };
  }
  if (record.status !== "rendering") {
    return {
      phase: record.status,
      video: record.video,
      error: record.error,
      recovery: { active: true as const, state: "read-only" as const },
    };
  }
  return {
    phase: "recovery-held" as const,
    video: record.video,
    error: INGREDIENTS_PENDING_HELD_MESSAGE,
    recovery: { active: true as const, state: "held" as const },
  };
}

/**
 * Mark only legacy Canvas composes as held. Effect records may have a durable
 * server-side orchestrator; this read projection must neither settle nor claim
 * ownership of them.
 */
export function projectIngredientsList(renders: IngredientsRender[]) {
  return {
    renders: renders.map((record) =>
      record.status === "rendering" && !record.effectId
        ? {
            ...record,
            recovery: {
              active: true as const,
              state: "held" as const,
              message: INGREDIENTS_PENDING_HELD_MESSAGE,
            },
          }
        : record,
    ),
    recovery: {
      active: true as const,
      generation: "paused" as const,
      reconciliation: "read-only" as const,
    },
  };
}
