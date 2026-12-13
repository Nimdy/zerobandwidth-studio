/**
 * Model prompt-contracts: curated lessons-learned + guardrails for the specific
 * models this cockpit drives (Z-Image Turbo keyframes, LTX 2.5 clips).
 * `lintPrompt` is observational: the cockpit can explain a known
 * failure mode and offer a candidate edit, but it never applies that candidate.
 *
 * `applyContract` below is separate legacy managed-lane composition. It appends
 * deterministic engine guidance and is intentionally excluded from the
 * sovereign Exact lane. The lessons here come
 * from real production runs (face-bleed from face-reveal cues, models fighting
 * impossible-physics language, a single clip not doing multi-step scene
 * changes).
 *
 * THE TWO WAN CONTRACTS WERE DELETED HERE (2026-08-30), with the "wan-motion"
 * and "wan-lipsync" arms of `Engine`. Both lanes are DELETED, not paused
 * (AGENTS.md section 10), so their guidance could only ever reach a producer as
 * craft advice for something that cannot render -- one lesson literally read
 * "Use the lip-sync method for performance shots". Nothing stored selects
 * either: 0 of 10 stored Shots carry `motionEngine: "wan"` or
 * `method: "lipsync"`, and 0 of 3,991 rows across `generation_receipt_events`,
 * `telemetry_render_attempts`, `telemetry_clip_metrics` and `cockpit_jobs`
 * mention one, so this is #57's clean cut rather than a migration.
 */
import { LYRIC_SUFFIX } from "@/lib/projects/lyrics";
import type { MotionEngine, ShotMethod } from "@/lib/projects/types";

/** Which model a prompt is bound for. */
export type Engine = "z-image" | "ltx-motion";

export type Severity = "block" | "warn";

export interface PromptRule {
  id: string;
  severity: Severity;
  pattern: RegExp;
  /** The lesson — why this instruction hurts this model. */
  reason: string;
  /** Optional read-only candidate. It is never applied by lintPrompt/applyContract. */
  candidate?: (prompt: string) => string;
  /** Human suggestion when there's no safe auto-fix. */
  suggestion?: string;
}

export interface ModelContract {
  engine: Engine;
  label: string;
  /** Short constraints folded in ahead of the user prompt (positive). */
  guidance: string[];
  /** Always appended to the negative prompt. */
  negative: string[];
  /** Human-readable lessons shown in the model-contract panel. */
  lessons: string[];
  rules: PromptRule[];
}

const replaceAllCandidate = (re: RegExp, sub: string) => (p: string) => p.replace(re, sub);

// ── Rules shared by every engine ─────────────────────────────────────────────
const COMMON_RULES: PromptRule[] = [
  {
    id: "impossible-physics",
    severity: "warn",
    pattern: /\b(impossible physics|physically impossible|defy(?:ing)? gravity|gravity[\s-]?defying|surreal physics|breaks? the laws of physics)\b/i,
    reason:
      "Models fight contradictory physics descriptions and produce mush. Describe the visual RESULT you want, not the physics state (e.g. water caught mid-arc, hair suspended).",
    suggestion: "Lead with the look, not the rule it breaks.",
  },
  {
    id: "extreme-slowmo",
    severity: "warn",
    pattern: /\b(extreme|ultra|super)\s+slow[\s-]?motion\b|\btime (?:is )?frozen\b|\btime stops\b/i,
    reason:
      "“Extreme slow-motion / frozen time” is read as a physics state and destabilises motion. Reframe as a visual quality.",
    candidate: replaceAllCandidate(
      /\b(extreme|ultra|super)\s+slow[\s-]?motion\b|\btime (?:is )?frozen\b|\btime stops\b/gi,
      "ultra-slow, imperceptible drift",
    ),
  },
  {
    id: "scene-discontinuity",
    severity: "warn",
    pattern: /\b(?:hard |smash )?cuts? to\b|\bscene changes?\b|\bnext scene\b|\btransitions? to (?:a |an |the )?(?:new|different) (?:scene|location)\b/i,
    reason:
      "This Recipe produces one continuous take. An explicit cut or location change belongs in another Shot.",
    suggestion: "Keep a chronological action sequence, but split editorial cuts into separate Shots.",
  },
  {
    id: "on-screen-text",
    severity: "warn",
    pattern: /\b(text overlay|on-?screen text|caption|subtitle|title card|lyrics on screen|words? appear)\b/i,
    reason:
      "These models render garbled glyphs when asked for text. Keep type out of the frame; add it in the edit.",
    suggestion: "Remove on-screen text; overlay it later in assembly.",
  },
  {
    id: "positive-screen-graphics-prohibition",
    severity: "warn",
    pattern: /\b(?:no|without)\s+(?:text|labels?|captions?|subtitles?|watermarks?|logos?|lettering|typography)(?:(?:\s*,\s*(?:(?:and|or)\s+)?|\s+(?:and|or)\s+)(?:text|labels?|captions?|subtitles?|watermarks?|logos?|lettering|typography))*/i,
    reason:
      "Naming text, captions, or watermark tokens in a positive prompt can summon those graphics even when phrased as a prohibition.",
    suggestion:
      "Delete the matched prohibition from the positive Prompt; do not replace it with another positive “no …” phrase. Rely only on the workflow’s declared negative conditioning, then verify the output visually.",
  },
  {
    id: "lyric-annotation",
    severity: "warn",
    pattern: /♪\s*sung:/iu,
    reason:
      "Quoted lyric annotations are for humans; the models typeset them as on-screen captions.",
    // Same span as LYRIC_SUFFIX (annotation only) — this runs on the fully
    // COMPOSED prompt, so an end-anchored strip would eat Setting/Style/camera.
    candidate: (prompt) => prompt.replace(new RegExp(LYRIC_SUFFIX.source, "giu"), "").trim(),
  },
];

// Only a contradiction: a back/away/no-face framing AND a face-reveal cue in the
// SAME prompt. (A plain "she turns to camera" front-facing shot is fine.) The
// captured group is the reveal phrase, shown to the user.
const NO_FACE_BLEED: PromptRule = {
  id: "face-reveal-cue",
  severity: "warn",
  pattern:
    /(?=[\s\S]*\b(?:back[\s-]?facing|from behind|rear view|facing away|back to (?:the )?camera|no face|face (?:hidden|obscured|not visible)|silhouette|overhead|bird'?s?[\s-]?eye)\b)[\s\S]*?\b(face (?:now )?(?:readable|visible|revealed)|reveal(?:s|ing)? (?:her|his|the|their)? ?face|turns? (?:to|toward) (?:the )?camera|wide eyes|forward[\s-]?facing)\b/i,
  reason:
    "This shot is framed away from camera but also has a face-reveal cue, so the model anticipates the turn early and the face bleeds/ghosts through the back of the head or hair. Describe only what's in frame right now.",
  suggestion:
    "Keep it rear-view only and block face-through-hair in the negative.",
};

/**
 * The vendor guide makes camera movement one of its six required elements:
 * "Specify how and when the camera moves. Describing how subjects appear
 * after the movement helps the model complete the motion accurately."
 * (ltx.io/blog/ltx-2-5-prompt-guide, 2026-08-10, and the same text at
 * docs.ltx.io/open-source-model/usage-guides/prompting-guide.)
 *
 * Shared because it was defined inline on the WAN contract only, so the LTX
 * lane — the sole clip lane we ship — was the one engine with no camera-move
 * check at all. We also ship no prompt enhancer, while the vendor templates
 * enable one by default, so their guidance binds HARDER here: our raw text is
 * the encoded text, with nothing expanding an underspecified move.
 */
const MOTION_NO_DIRECTION: PromptRule = {
  id: "motion-no-direction",
  severity: "warn",
  // Movement verbs with NO direction/camera cue anywhere in the prompt.
  pattern:
    /(?![\s\S]*\b(?:forward|ahead|toward|towards|away|past (?:the )?camera|down the (?:street|road|highway|hall|coast)|up the|to the (?:left|right)|leftward|rightward|push[\s-]?in|pull[\s-]?back|dolly|orbit|pan(?:s|ning)?|track(?:s|ing)?|drift(?:s|ing)?|zoom(?:s|ing)?|descend(?:s|ing)?|ascend(?:s|ing)?|rising|falling|approach(?:es|ing)?|receding)\b)[\s\S]*\b(driv(?:es?|ing)|walk(?:s|ing)?|run(?:s|ning)?|rid(?:es?|ing)|speed(?:s|ing)?|cruis(?:es?|ing)|glid(?:es?|ing)|march(?:es|ing)?|flee(?:s|ing)?)\b/i,
  reason:
    "Movement with no stated direction lets the model pick, and it often reverses mid-clip (the forward-then-backward car). Name the direction once.",
  suggestion:
    "Add one clear direction + camera move, e.g. “car drives forward past camera, slow tracking shot”.",
};

export const CONTRACTS: Record<Engine, ModelContract> = {
  "z-image": {
    engine: "z-image",
    label: "Z-Image Turbo (keyframe)",
    // Do not inject negative wording into Z-Image's positive channel. At cfg 1
    // its negative conditioning is inert, but our measured failure is that
    // mentioning words/captions can itself invite rendered glyphs.
    guidance: ["cinematic still, natural lighting, coherent anatomy"],
    negative: ["text", "watermark", "logo", "extra fingers", "deformed hands", "face through hair"],
    lessons: [
      "This is the identity-defining frame. Lock the character here; the clip inherits it.",
      "Describe a single moment, not a sequence.",
      "For no-face shots, avoid any face-reveal wording (it ghosts through hair).",
      "Turbo is few-step: keep prompts concrete and visual, not abstract.",
    ],
    rules: [...COMMON_RULES, NO_FACE_BLEED],
  },
  "ltx-motion": {
    engine: "ltx-motion",
    label: "LTX 2.5 22B (cinematic)",
    guidance: [
      "one flowing paragraph in present tense, roughly 4-8 sentences: what happens, where the camera goes, what can be heard",
      "one continuous take, a single deliberate camera move, one consistent direction of travel",
    ],
    negative: [
      "reversed motion",
      "boomerang loop",
      "jump cuts",
      "morphing",
      "warping",
      "text",
      "caption",
      "subtitle",
      "typography",
      "lettering",
      "watermark",
    ],
    /*
     * Rewritten 2026-08-18 against the vendor's own prompt guide, fetched live
     * (ltx.io/blog/ltx-2-5-prompt-guide, 2026-08-10; identical text at
     * docs.ltx.io/open-source-model/usage-guides/prompting-guide).
     *
     * Two entries here were deleted-2.3 residue asserting things that are FALSE
     * on 2.5, and they were load-bearing in the worst way: the label read
     * "LTX-2.3 22B" and a lesson read "One take only (~5s ceiling per render)".
     * Ten-second takes are routine on this rig and 20s is the declared cap, but
     * a reader who greps the source finds the 5s string and believes it. That is
     * how the 5-second myth kept coming back — not from a doc anyone skipped,
     * but from the codebase stating it. Do not restore either string.
     */
    lessons: [
      "LTX reads PROSE, not tags: one flowing paragraph, present tense, describing the shot in the order it happens.",
      "The guide asks for roughly 4-8 descriptive sentences and says to match length to complexity. Our corpus runs far shorter, and we ship NO prompt enhancer while the vendor templates enable one by default, so nothing expands an underspecified prompt here.",
      "Name the motion direction and the camera move explicitly; it commits hard to what you say. Saying how the subject looks AFTER the move helps it complete the motion.",
      "It generates joint audio, so describe what can be heard: ambience, music, speech. Export is video-only by default when a song carries the timeline.",
      "On a start frame, describe what should HAPPEN: the model already knows what the scene looks like from the image.",
      "Never left warm: each take loads/unloads the 22B (~26GB host RAM).",
    ],
    rules: [...COMMON_RULES, MOTION_NO_DIRECTION],
  },
};

/**
 * Map a shot's pipeline stage + method to the engine that will run it, or NULL
 * when nothing will: a stored `motionEngine: "wan"` pin, or a stored
 * `method: "lipsync"`, both of which admission refuses.
 *
 * The null is the point. Answering "ltx-motion" for a deleted pin would hand
 * the producer LTX prompt craft for a clip that never renders, which is the
 * same mistake `resolveMotionEngine`'s own comment records being tried and
 * reverted: a deleted lane must stay NAMED so it can be refused, never
 * collapsed into a live one. Callers show the refusal instead of lint.
 */
export function engineFor(
  stage: "keyframe" | "clip",
  method: ShotMethod,
  motionEngine?: MotionEngine | null,
): Engine | null {
  if (stage === "keyframe") return "z-image";
  if (method === "lipsync") return null;
  return motionEngine === "ltx" || motionEngine == null ? "ltx-motion" : null;
}

export interface Violation {
  ruleId: string;
  severity: Severity;
  reason: string;
  suggestion?: string;
  /** The matched text, for highlighting. */
  match: string;
  /** Full proposed prompt text. Read-only until the producer explicitly accepts it. */
  candidate?: string;
}

export interface LintResult {
  /** Null for a refused lane -- see `engineFor`. */
  engine: Engine | null;
  violations: Violation[];
  /** Whether any "block"-severity rule matched. */
  blocked: boolean;
}

/**
 * Lint a prompt against a model contract. This function is observational: it
 * reports warnings/blockers and optional candidates without changing `prompt`.
 */
export function lintPrompt(prompt: string, engine: Engine | null): LintResult {
  // A null engine is a refused lane (see `engineFor`). There is no craft advice
  // for a clip that cannot render, so lint stays silent and the panel's own
  // refusal is what the producer reads.
  if (!engine) return { engine: null, violations: [], blocked: false };
  const contract = CONTRACTS[engine];
  const violations: Violation[] = [];
  let blocked = false;

  for (const rule of contract.rules) {
    const m = prompt.match(rule.pattern);
    if (!m) continue;
    // Prefer the captured phrase (group 1) over the whole match — some rules use
    // co-occurrence lookaheads whose full match spans most of the prompt.
    const shown = (m[1] || m[0] || "").trim();
    if (rule.severity === "block") blocked = true;
    const candidate = rule.candidate?.(prompt);
    violations.push({
      ruleId: rule.id,
      severity: rule.severity,
      reason: rule.reason,
      suggestion: rule.suggestion,
      match: shown,
      candidate: candidate && candidate !== prompt ? candidate : undefined,
    });
  }

  return { engine, violations, blocked };
}

/**
 * Legacy managed-lane composition. It trims boundary whitespace/punctuation
 * and appends deterministic engine guidance; therefore it is not Exact
 * authorship and must never be used by the sovereign template lane. Lint
 * candidates are still never applied here.
 */
export function applyContract(prompt: string, engine: Engine): string {
  // A woven lighting look ("Lighting: …" from a location look) owns the light —
  // the contract's default "natural lighting" would argue with night-neon etc.
  const hasLightingLook = /\bLighting:/.test(prompt);
  const guidance = CONTRACTS[engine].guidance
    .map((g) => (hasLightingLook ? g.replace(/,?\s*natural lighting/, "") : g))
    .filter(Boolean)
    .join(", ");
  const base = prompt.trim().replace(/[.\s]+$/, "");
  return guidance ? `${base}. ${guidance}` : base;
}

/** Extra negative-prompt terms mandated by the engine's contract. */
export function contractNegative(engine: Engine): string {
  return CONTRACTS[engine].negative.join(", ");
}
