/**
 * THE ONE PLACE PLANNING STAGES ARE LOADED (design §3.3-3.4).
 *
 * Each real stage registers itself with `registerPlanningPass` when its module
 * is evaluated, and Next evaluates route modules lazily. A stage imported only
 * by the route that happens to name it would therefore not exist yet when the
 * runner drains at boot, and a pass the last process died in would sit waiting
 * for someone to open that route. `runner.ts` imports this module, and the
 * runner is started from `instrumentation-node.ts` and reached from every
 * planning route, so every stage imported here is registered before the first
 * drain, whichever door was used first.
 *
 * Add each stage module here as a side-effect import, in the Director's order
 * (`stages/shared.ts` DIRECTOR_STAGE_ORDER). Every stage follows the
 * conventions in `stage-kit.ts`. The runner does not depend on this list for
 * safety -- a job whose stage is not registered stays queued and the registry
 * wakes the runner when it arrives -- this list is what makes it arrive at boot.
 */
import "@/lib/projects/planning/stages/song-notes";
import "@/lib/projects/planning/stages/look";
import "@/lib/projects/planning/stages/design-style";
import "@/lib/projects/planning/stages/design-presence";
import "@/lib/projects/planning/stages/design-place";
import "@/lib/projects/planning/stages/design-props";
import "@/lib/projects/planning/stages/section-plan";
import "@/lib/projects/planning/stages/shots";
import "@/lib/projects/planning/stages/revise-panel";

// The full Film path now has source reading, choices/design, timing/shot proposals,
// exact edited previews, current-source projection, board approval/build and UI readers.
import { registerFilmNotesStage } from "@/lib/projects/planning/stages/film-notes";
import { registerFilmLookStage } from "@/lib/projects/planning/stages/film-look";
import { registerFilmDesignStages } from "@/lib/projects/planning/stages/film-design";
import { registerFilmPlanStages } from "@/lib/projects/planning/stages/film-plan";
import { registerDirectorMotionPlanningPass } from "@/lib/director/motion-planning-server";
registerFilmNotesStage();
registerFilmLookStage();
registerFilmDesignStages();
registerFilmPlanStages();
registerDirectorMotionPlanningPass();

export {};
