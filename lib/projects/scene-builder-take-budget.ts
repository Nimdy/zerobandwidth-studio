import {
  LTX25_MAX_SECONDS,
  LTX25_MEASURED_SAFE_SECONDS,
} from "@/lib/comfy/ltx-timing";

/**
 * How long a single sovereign take may be, per LTX package.
 *
 * There was a second row here, capping the dead 2.3 lane. That length was never an
 * editorial preference — it was the 2.3 graph's FIXED take, and every
 * scene got cut to fit it. That package is deleted, `isLtxPackageId` never
 * returned true for it, and the row survived only because a lookup miss falls
 * through to the default. It is gone so no future reader can mistake it for a
 * constraint LTX 2.5 has.
 *
 * `target` is the longest slot the planner will emit ON ITS OWN, and `max` is the
 * longest a slot may legally BE. They are different questions and that is why
 * there are two numbers: `max` is the model's horizon and bounds what a producer
 * may set by hand; `target` bounds what the machine chooses for them.
 *
 * `target` was 8s, and that was 2.3 debt wearing an editorial label (#61). Its
 * stated job was to leave headroom for snapping a cut onto a beat from the
 * analysis grid -- and that grid has been empty since the project song lane was
 * deleted on 2026-08-18, so the headroom bought nothing and the number did just
 * one thing: chop every scene longer than 8 seconds into pieces. That is the
 * exact shape AGENTS.md's design rule says to cut ("anything that exists to work
 * around a FIXED take length"), and the panel was already contradicting it, badging
 * the step with the 20s legality bound while the planner cut at 8.
 *
 * It is now the MEASURED-safe take, so a scene becomes one take unless the model
 * horizon forces a split -- #61's "one scene = one take, cut for an editorial
 * reason or the ceiling". Measured, not `max`: a producer may take a shot into
 * the 16.04-20s band themselves and get the warn that band exists for, but the
 * planner must not put them there silently, because nothing has rendered a take
 * that long on this rig.
 *
 * This lives in its own module, apart from `scene-builder-studio`, because the
 * Scene Builder panel is a Client Component and the studio module imports
 * `node:crypto`. The number a producer is shown ("<= 10s each") has to be the
 * same number the planner cuts with; splitting the module is what lets both read
 * one definition instead of keeping two in sync by hand.
 */
export const SCENE_BUILDER_TAKE_BUDGETS = Object.freeze({
  "ltx25-i2v": Object.freeze({
    max: LTX25_MAX_SECONDS,
    target: LTX25_MEASURED_SAFE_SECONDS,
  }),
});

export type SceneBuilderTakeBudget = { max: number; target: number };

export function sceneBuilderTakeBudget(
  packageId: string | null | undefined,
): SceneBuilderTakeBudget {
  return (
    SCENE_BUILDER_TAKE_BUDGETS[packageId as keyof typeof SCENE_BUILDER_TAKE_BUDGETS] ??
    SCENE_BUILDER_TAKE_BUDGETS["ltx25-i2v"]
  );
}
