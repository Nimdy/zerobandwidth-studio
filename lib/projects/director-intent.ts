/**
 * Director Chat intent interpreter. Turns free-form scene feedback ("lip sync is
 * off but beautiful", "completely redo this", "make it darker and wider") into a
 * concrete plan the pipeline can execute. Pure + client-safe + local (no data
 * leaves the machine) — the UI can preview the plan before sending.
 *
 * Design note: matchers are deliberately TIGHT. A structural action (switch the
 * method, redo from scratch, re-animate, regenerate the image) only fires on an
 * explicit command. Declarative feedback remains an observation: it must never
 * become a prompt edit or render recommendation merely because a sentence names
 * a defect. This is the seam for a future measured planner — the DirectorPlan
 * shape stays identical.
 */
import type { Energy, Shot, ShotMethod } from "./types";

export type DirectorAction =
  | "redo_all" // regenerate from scratch: new seed → keyframe → clip
  | "rerender_clip" // keep keyframe, re-animate (fresh seed) — e.g. lip-sync drift
  | "rerender_keyframe" // new keyframe (fresh seed), keep prompt
  | "edit_prompt" // fold feedback into the prompt, then re-render
  | "set_method" // READER ONLY since 2026-08-21: no matcher produces this
  | "reply"; // no render — acknowledge / ask for detail

export interface DirectorPlan {
  action: DirectorAction;
  reason: string;
  newSeed: boolean;
  promptNote: string | null;
  method: ShotMethod | null;
  stage: "keyframe" | "clip" | null;
  chainClip: boolean;
  needsShot: boolean;
}

function reply(reason: string): DirectorPlan {
  return {
    action: "reply",
    reason,
    newSeed: false,
    promptNote: null,
    method: null,
    stage: null,
    chainClip: false,
    needsShot: false,
  };
}

/**
 * Strip shot targeting from feedback so only the descriptive note remains
 * (used as the prompt edit). Handles "@Shot 12", "shot 12", ranges ("shots
 * 1-3"), lists ("shots 3, 5, 9"), and groups ("all performance shots").
 */
export function stripShotTag(text: string): string {
  return text
    // groups: "all performance/lipsync/motion/peak … shots"
    .replace(
      /\b(?:all|every)\s+(?:performance|lip[\s-]?sync|singing|vocal|motion|peak|high|medium|low)\s+(?:shots?|scenes?)\b/gi,
      "",
    )
    .replace(/\b(?:all|every)\s+(?:shots?|scenes?)\b|\beverything\b/gi, "")
    // ranges + lists: "shots 1-3", "shots 3 to 7", "shots 3, 5 and 9"
    .replace(
      /@?\b(?:shots?|scenes?)\s*#?\s*\d+(?:\s*(?:-|–|—|to|through|thru|,|and|&)\s*#?\s*\d+)+/gi,
      "",
    )
    // single: "@Shot 12" / "shot 12"
    .replace(/@?\b(?:shots?|scenes?)\s*#?\s*\d+\b[:,.\-]?/gi, "")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s,.:-]+/, "")
    .trim();
}

/** Parse a shot number out of "@Shot 12" / "shot #12" / "scene 12". */
export function parseShotRef(text: string): number | null {
  const m = text.match(/@?\b(?:shot|scene)\s*#?\s*(\d+)\b/i);
  return m ? Number(m[1]) : null;
}

/** Is this an "undo the last thing" command? */
export function isUndo(text: string): boolean {
  return /^\s*undo\b|\b(undo|revert|roll back|take back)\b.*\b(that|last|it|change)\b|\bundo\b\s*$/i.test(
    text.trim(),
  );
}

// Analytical "read the video" phrases (rundown/overview/summary/pacing/coverage). Never a length question (wave 2, FR5):
// "How long is this film going to run?" got the stored-shot rundown ("40 shots · 3:20 · 40/40 rendered", or "No stored
// shots in this scope." on a planning Film) instead of the target; length is a records topic (`project-facts.ts`).
const RUNDOWN =
  /\b(?:rundown|overview|breakdown|storyboard summary|summary|energy arc|coverage)\b|\bhow(?:'?s| is| are)\b[^?]*\b(?:the video|it|things?|pacing|energy|the shots?|the storyboard|looking)\b|\bgive me (?:the|a) (?:rundown|overview|breakdown|summary)\b|\b(?:analy[sz]e|summari[sz]e|assess|review)\b[^.!?]*\b(?:video|storyboard|shots?|pacing|plan)\b|\bwhat'?s (?:left|missing|the plan)\b/i;
// Anything that would MUTATE — if present, it's a command, not a query. `make`
// followed by any word ("make coverage better", "make it warmer") counts, so a
// styling command is never mistaken for an analytical query.
const MUTATION_VERB =
  /\b(?:redo|re-?render|re-?generate|regen|re-?make|re-?roll|change|switch|convert|set|add|remove|darker|brighter|wider|tighter|warmer|cooler|fix|undo)\b|\bmake\s+\w+/i;

const EXACT_RENDER_OR_METHOD_COMMAND =
  /^\s*(?:please\s+)?(?:(?:(?:completely|totally|fully|entirely)\s+)?(?:redo|re-?render|re-?generate|regen|re-?make|re-?roll)\b|(?:try\s+again|another\s+(?:take|render|attempt)|one\s+more\s+(?:take|render|attempt)|start\s+(?:from\s+)?scratch)\b)/i;

function explicitPromptAppend(text: string): string | null {
  const note = stripShotTag(text);
  const match = note.match(
    /^\s*(?:please\s+)?(?:append|add)\s+(?:to\s+)?(?:the\s+)?prompt\s*[:=\-]\s*(.+)$/i,
  );
  return match?.[1]?.trim() || null;
}

/**
 * True only when the operator unmistakably asked for a change. Defect reports
 * such as "lip sync looks off" and "this looks like a cartoon" are evidence,
 * not implicit permission to invent a remedy or rewrite a prompt.
 */
export function isExplicitMutationCommand(text: string): boolean {
  return (
    EXACT_RENDER_OR_METHOD_COMMAND.test(stripShotTag(text)) ||
    explicitPromptAppend(text) != null
  );
}

/**
 * Is this a read-only analytical query (produce a rundown), not a mutation?
 * Tight on purpose: must match an analytical phrase AND contain NO mutation verb
 * — so "redo the overview shot" / "make the coverage tighter" are never
 * swallowed. Shot/scene targets are allowed here (e.g. "rundown of shots 3-7")
 * and the route scopes the rundown to that subset. Mutates nothing.
 */
export function isRundown(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  if (!RUNDOWN.test(t)) return false;
  if (MUTATION_VERB.test(t)) return false;
  return true;
}

const QUESTION =
  /\?\s*$|^\s*(?:tell me|explain|describe|what|why|whose|whom|who|when|where|which|how(?! about)|is|are|am|do|does|did)\b/i;

/**
 * An INFORMATION request, not an edit: "tell me about this scene", "why is it
 * dark?", "what method is this?". These must be ANSWERED (routed to the brain),
 * never folded into the shot's prompt and re-rendered. A message that carries a
 * mutation verb ("make it darker?") is treated as an edit, not a question.
 */
export function isQuestion(text: string): boolean {
  const t = stripShotTag(text).trim();
  if (!t) return false;
  if (MUTATION_VERB.test(t)) return false;
  return QUESTION.test(t);
}

export interface TargetShot {
  id: string;
  index: number;
  method: ShotMethod;
  energy: Energy;
}

const ENERGY_WORDS: Energy[] = ["peak", "high", "medium", "low"];

/**
 * Resolve a MULTI-shot target set from the message: groups ("all lipsync shots",
 * "all peak shots", "all shots"), ranges ("shots 3-7", "3 to 7"), and lists
 * ("shots 3, 5, 9"). Returns [] when the message targets a single/no shot, so
 * the caller falls back to the tagged/selected shot.
 */
export function resolveTargets(text: string, shots: TargetShot[]): string[] {
  const t = text.toLowerCase();

  /*
   * A GROUP IS NAMED AS ONE: "all shots", "every shot", "all the peak shots", "each of the lip-sync scenes", "all of
   * them". A bare "all", "every" or "everything" elsewhere in the words is not a target (owner's production turn,
   * 2026-12-01: "… regenerate it. Keep everything else the same." was read as all 40 Shots and recorded on Shot 1).
   * The method or energy word narrows the group only inside its own phrase ("keep all the motion" is no group).
   */
  const group = t.match(/\b(?:all|every|each)\s+(?:of\s+)?(?:the\s+|my\s+|our\s+|these\s+|those\s+|remaining\s+)?((?:[a-z0-9-]+\s+){0,2})(?:shots?|scenes?)\b/);
  if (group || /\ball of them\b/.test(t)) {
    const qualifier = group?.[1] ?? "";
    if (/\b(performance|lip[\s-]?sync|singing|vocal)\b/.test(qualifier))
      return shots.filter((s) => s.method === "lipsync").map((s) => s.id);
    if (/\bmotion\b/.test(qualifier))
      return shots.filter((s) => s.method === "motion").map((s) => s.id);
    for (const e of ENERGY_WORDS)
      if (new RegExp(`\\b${e}\\b`).test(qualifier))
        return shots.filter((s) => s.energy === e).map((s) => s.id);
    return shots.map((s) => s.id);
  }

  const range = t.match(
    /\b(?:shots?|scenes?)?\s*#?\s*(\d+)\s*(?:-|–|—|to|through|thru)\s*#?\s*(\d+)/,
  );
  if (range) {
    const a = Math.min(+range[1], +range[2]);
    const b = Math.max(+range[1], +range[2]);
    return shots.filter((s) => s.index >= a && s.index <= b).map((s) => s.id);
  }

  const nums = [...t.matchAll(/\b(\d+)\b/g)].map((m) => +m[1]);
  if (nums.length > 1 && /\b(shots?|scenes?)\b/.test(t)) {
    const set = new Set(nums);
    return shots.filter((s) => set.has(s.index)).map((s) => s.id);
  }
  return [];
}

// ── Tight matchers ───────────────────────────────────────────────────────────

/*
 * The method switch was removed on 2026-08-21.
 *
 * SWITCH_LIPSYNC and SWITCH_MOTION turned "switch this to lip-sync" into a
 * `set_method` plan. There are two methods in the union and only one of them can
 * render: lip-sync ran on WAN 2.2 S2V, whose template went in ab87ed5, and
 * admission refuses the method outright. So the Director was offering a producer
 * a choice between the lane that works and a lane that fails closed, and calling
 * it craft.
 *
 * The `set_method` ACTION and its arms in director-report and director/authority
 * stay. `DirectorReport` is persisted whole into `director_ledger.action_json`
 * and re-read with no field-level migration, so a ledger row recorded before
 * today must still project. Writers die; readers do not.
 */

// A full redo needs both a "from scratch" cue AND a redo/regenerate verb, or an
// unambiguous phrase. A lone adverb ("completely soaked") does NOT qualify.
const REDO_ALL =
  /\b(?:completely|totally|fully|entirely|from scratch)\b[^.!?]{0,40}\b(?:redo|re-?generate|re-?make|re-?create|re-?build|regen)\b|\b(?:redo|re-?generate|re-?make|re-?create|re-?build)\b[^.!?]{0,40}\b(?:completely|totally|fully|entirely|from scratch|all over)\b|\b(?:redo (?:this|the) (?:scene|shot)|start (?:from )?over|from scratch|scrap (?:it|this|the shot)|do it over|do this over)\b/i;

// Lip-sync drift: a lip/mouth/sync cue paired with a "something's wrong" cue.
const LIPSYNC_PROBLEM =
  /\b(?:off|out of sync|not (?:synced|in sync|matching|right)|desync\w*|drift\w*|misalign\w*|mismatch\w*|late|early|jitter\w*|glitch\w*|weird|wrong|tighten|isn'?t (?:right|synced)|better|fix)\b/i;
const MOUTH_PROBLEM =
  /\b(?:off|out of sync|not (?:synced|in sync)|desync\w*|drift\w*|misalign\w*|mismatch\w*|late|early|jitter\w*|moving wrong|don'?t match|doesn'?t match)\b/i;
function isLipsyncDrift(t: string): boolean {
  if (/\blip[\s-]?sync\b/i.test(t)) return LIPSYNC_PROBLEM.test(t);
  if (/\b(?:mouth|lips)\b/i.test(t)) return MOUTH_PROBLEM.test(t);
  if (/\bsync(?:ed|ing)?\b/i.test(t))
    return /\b(?:off|drift\w*|out of|not|desync\w*|late|early|misalign\w*)\b/i.test(t);
  return false;
}

// Regenerate the still — an explicit "new/regenerate the image/keyframe".
const KEYFRAME_REGEN =
  /\b(?:re-?generate|re-?do|re-?make|re-?roll|regen|new|different|change the)\b\s*(?:the\s+)?(?:keyframe|key frame|reference frame|start ?frame|first frame|still|image)\b|\b(?:keyframe|key frame|reference frame|start ?frame|first frame)\b\s*(?:again|re-?do|re-?generate|is (?:off|wrong|bad|soft))/i;

// Generic "do it again" with no other signal.
const GENERIC_RERENDER =
  /\b(?:re-?render|re-?generate|regen|another (?:attempt|try|take|version|one|render|pass)|try again|do (?:it )?again|redo|one more)\b/i;

const PRAISE =
  /\b(?:love|great|perfect|beautiful|gorgeous|nice|good|amazing|stunning|keep it|looks? (?:good|great|amazing))\b/i;
const PRAISE_BUT = /\b(?:but|however|just|needs?|except|though|although)\b/i;

// Duration/trim intent. The chat can't set a shot's LENGTH yet, and folding a
// sentence like "I only have the first 3 seconds" into the render prompt (the
// fallback below) would corrupt it. Catch it and point at the shot's duration
// field instead of silently mangling the prompt.
const DURATION_INTENT =
  /\b(?:trim|shorten|lengthen|shorter|longer|too (?:long|short)|(?:first|only|last)\s+[\d.]+\s*(?:s|sec|secs|second|seconds)\b|[\d.]+\s*(?:s|sec|secs|second|seconds)\s+(?:long|clip|version)|cut\s+(?:it|this|the shot)?\s*(?:down|to)\b)/i;

/**
 * Interpret feedback about a shot into an executable plan. `shot` is the tagged
 * target (null if none). Matchers run most-specific first; descriptive edits
 * beat bare regen so the user's words survive.
 */
export function interpretFeedback(rawText: string, shot: Shot | null): DirectorPlan {
  const note = stripShotTag(rawText);
  const t = note.toLowerCase();

  if (!note) return reply("Tell me what to change about this shot.");

  const hasKeyframe = !!shot?.keyframe;
  const needsShot = !shot;
  // A clip re-render needs a keyframe; if there isn't one, make the keyframe
  // first and chain into the clip so the action never dead-ends on a 400.
  const clipStage: "keyframe" | "clip" = hasKeyframe ? "clip" : "keyframe";
  const clipChains = !hasKeyframe;

  // 2. Complete redo — from scratch.
  if (REDO_ALL.test(t)) {
    return {
      action: "redo_all",
      reason: shot
        ? `Redoing “${shot.label}” from scratch: fresh keyframe, then a new clip.`
        : "Tag a shot to redo it completely.",
      newSeed: true,
      promptNote: null,
      method: null,
      stage: "keyframe",
      chainClip: true,
      needsShot,
    };
  }

  // 3. Lip-sync / mouth drift — re-animate (fresh seed), keyframe kept.
  if (isLipsyncDrift(t) && isExplicitMutationCommand(rawText)) {
    return {
      action: "rerender_clip",
      reason: shot
        ? hasKeyframe
          ? `Re-animating “${shot.label}” with a fresh seed as explicitly requested (keyframe kept).`
          : `Rendering “${shot.label}” from a new keyframe, then animating.`
        : "Tag a shot with a lip-sync issue.",
      newSeed: true,
      promptNote: null,
      method: null,
      stage: clipStage,
      chainClip: clipChains,
      needsShot,
    };
  }

  // 3.5 QUESTION → answer it, NEVER edit the prompt. Without this, "@Shot 7 tell
  // me about this scene" fell through to the edit_prompt fallback and literally
  // appended "tell me about this scene" to the render prompt and re-rendered.
  // The route routes reply-actions to the brain (grounded in the shot/project).
  if (isQuestion(rawText)) {
    return reply(
      shot
        ? `About “${shot.label}”…`
        : "Tag a shot to ask about it, e.g. @Shot 3 what method is this?",
    );
  }

  // 3.6 Duration/trim intent → refuse. Must run BEFORE the descriptive matcher,
  // or "make it shorter" folds into the render prompt and corrupts it. The chat
  // can't set a shot's length yet — point at the duration field instead.
  if (DURATION_INTENT.test(t)) {
    return reply(
      shot
        ? `I can’t change “${shot.label}”’s length from chat yet. Set its duration (or audio slice) in the shot panel. I didn’t fold that into the prompt.`
        : "I can’t change a shot’s length from chat yet. Set its duration in the shot panel.",
    );
  }

  // 4. Prompt content changes require an exact, visible syntax. Outcome-level
  // requests such as "make it warmer" stay observations because choosing a
  // prompt rewrite as the remedy would be an unmeasured inference.
  const promptAppend = explicitPromptAppend(rawText);
  if (promptAppend) {
    return {
      action: "edit_prompt",
      reason: shot
        ? `Recommendation: append this exact text to the prompt for “${shot.label}”: “${promptAppend}”.`
        : "Tag a shot to adjust its prompt.",
      newSeed: false,
      promptNote: promptAppend,
      method: null,
      stage: "keyframe",
      chainClip: true,
      needsShot,
    };
  }

  // 5. Explicit "regenerate the image / keyframe" (no descriptive change given).
  if (KEYFRAME_REGEN.test(t) && isExplicitMutationCommand(rawText)) {
    return {
      action: "rerender_keyframe",
      reason: shot
        ? `Regenerating the keyframe for “${shot.label}” with a fresh seed.`
        : "Tag a shot to regenerate its keyframe.",
      newSeed: true,
      promptNote: null,
      method: null,
      stage: "keyframe",
      chainClip: false,
      needsShot,
    };
  }

  // 6. Generic "re-render / another take".
  if (GENERIC_RERENDER.test(t) && isExplicitMutationCommand(rawText)) {
    return {
      action: hasKeyframe ? "rerender_clip" : "rerender_keyframe",
      reason: shot
        ? hasKeyframe
          ? `Re-animating “${shot.label}” with a fresh seed.`
          : `Rendering “${shot.label}” from its keyframe with a fresh seed.`
        : "Tag a shot to re-render it.",
      newSeed: true,
      promptNote: null,
      method: null,
      stage: clipStage,
      chainClip: false,
      needsShot,
    };
  }

  // 7. Praise with no actionable "but".
  if (PRAISE.test(t) && !PRAISE_BUT.test(t)) {
    return reply(
      shot
        ? `Glad “${shot.label}” works. Tell me what to change if you want a tweak.`
        : "Noted. Tag a shot if you want a change.",
    );
  }

  // 8. Fallback — an observation is not a mutation command. Keep the words as
  // evidence and ask for an explicit control change instead of leaking them
  // into a prompt or deriving a render recipe from an unmeasured symptom.
  return reply(
    shot
      ? `I recorded that as an observation about “${shot.label}”. No prompt or render setting was changed. Name the exact control you want changed if you want a recommendation.`
      : "I recorded that as an observation. Tag a shot and name the exact control you want changed if you want a recommendation.",
  );
}
