import type { Project, Shot } from "./types";
import { shotCastCharacterIds } from "./prompt";

/**
 * A CHARACTER'S NAME IN THE MOTION PROMPT GETS SUNG.
 *
 * LTX 2.5 generates audio and video together, so the clip prompt is not only a
 * description of what happens -- it is also, in part, a lyric sheet. Measured
 * 2026-08-26: a motion prompt reading "Bandwidth sings into the microphone"
 * produced joint audio of her singing the word *bandwidth*. The owner heard it
 * before any instrument did, and heard it again on 2026-08-27 from the matched
 * MSR renders, whose prompts still carried both names.
 *
 * ## Why the existing defences do nothing about it
 *
 * The project negative prompt lists "lyric text". At cfg 1 a negative is not
 * weak but NOT EVALUATED, so that line has never once suppressed anything. The
 * rule itself lives in AGENTS.md, which is written for whoever is editing this
 * repo and is never read by a producer typing into the panel. Between the two
 * there was no product surface that knew.
 *
 * ## The rule is ASYMMETRIC, and that is the whole design
 *
 * - the KEYFRAME prompt KEEPS the names. The conditioned Qwen lane binds
 *   `rawPrompt` verbatim and needs the text to put the person in frame -- which
 *   is exactly what `prompt-omits-person` in
 *   `project-keyframe-conditioned-policy.ts` exists to enforce. This module is
 *   its mirror, and the two must never be collapsed into one "names in prompts"
 *   check: one of them wants the name and the other cannot afford it.
 * - the MOTION prompt DROPS them. Identity is already carried by the start
 *   frame, so a name buys nothing there and costs a lyric.
 *
 * ## Advisory, never a blocker
 *
 * Same call the conditioned lane makes: the render is valid and the producer may
 * have meant it. This is a music video, and a song that says a performer's name
 * is an ordinary thing to want. What is not ordinary is finding out after the
 * render.
 */

/** One name found where it will be heard. */
export interface MotionPromptNameLeak {
  readonly code: "motion-prompt-names-character";
  readonly names: readonly string[];
  readonly message: string;
}

/**
 * The names this project knows about: everyone in the cast descriptor map plus
 * whoever this shot actually casts.
 *
 * Not just the shot's cast, deliberately. A name reaches the audio track whether
 * or not that character is bound to this shot -- an uncast shot whose prompt
 * says "Bandwidth steps into the light" sings it just the same, and that is the
 * case most likely to be written by accident.
 */
export function projectPersonNames(project: Project, shot: Shot): string[] {
  const names = new Set<string>();
  for (const descriptor of Object.values(project.castDescriptors ?? {})) {
    const name = descriptor?.name?.trim();
    if (name) names.add(name);
  }
  for (const id of shotCastCharacterIds(shot)) {
    const name = project.castDescriptors?.[id]?.name?.trim();
    if (name) names.add(name);
  }
  return [...names];
}

function escapeForPattern(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Which of these names appear in the text, in the order they first appear.
 *
 * Word-boundary and case-insensitive, matching the convention
 * `storyboardCastMatches` already set in `storyboard.ts`, including its
 * three-character floor and its documented cost: a character called "Core" also
 * matches "cores". That comment concluded "that is the better error", and it is
 * even more clearly the better error here, because this warns rather than
 * refuses. A false positive costs a producer one glance; a false negative costs
 * a rendered clip with a name sung into it.
 *
 * The known one on this project is Zero, whose name is also an ordinary English
 * word -- "zero gravity" in a motion prompt will raise this. The advisory names
 * what it matched so that is obvious at a glance rather than mysterious.
 */
export function motionPromptNameMatches(
  motionPrompt: string,
  names: readonly string[],
): string[] {
  const text = motionPrompt ?? "";
  if (!text.trim()) return [];
  const found: { name: string; at: number }[] = [];
  // Longest first, so "Zero Cool" is reported as itself rather than as "Zero".
  const ordered = [...names].sort((a, b) => b.length - a.length);
  const claimed: [number, number][] = [];
  for (const name of ordered) {
    if (name.trim().length < 3) continue;
    const pattern = new RegExp(`\\b${escapeForPattern(name.trim())}\\b`, "i");
    const match = pattern.exec(text);
    if (!match) continue;
    const start = match.index;
    const end = start + match[0].length;
    if (claimed.some(([from, to]) => start < to && end > from)) continue;
    claimed.push([start, end]);
    found.push({ name: name.trim(), at: start });
  }
  return found.sort((a, b) => a.at - b.at).map((entry) => entry.name);
}

/**
 * The advisory for one Shot's clip text, or null when there is nothing to say.
 *
 * `resolvedLtxMotionPrompt` is deliberately NOT used here. It falls back to the
 * keyframe prompt for legacy Shots that never had a motion prompt, and that
 * fallback is the one case where a name in the text is CORRECT -- the same
 * string is doing keyframe duty. Warning about it would tell a producer to
 * delete the name their keyframe needs. Only a real, separate `motionPrompt` is
 * read, which is also the only text a producer can fix without breaking the
 * other lane.
 */
export function motionPromptNameLeak(
  project: Project,
  shot: Shot,
): MotionPromptNameLeak | null {
  const motionPrompt = shot.motionPrompt?.trim();
  if (!motionPrompt) return null;
  const names = motionPromptNameMatches(motionPrompt, projectPersonNames(project, shot));
  if (names.length === 0) return null;

  const list = names.length === 1
    ? `"${names[0]}"`
    : `${names.slice(0, -1).map((name) => `"${name}"`).join(", ")} and "${names.at(-1)}"`;
  const subject = names.length === 1 ? "This name is" : "These names are";
  return {
    code: "motion-prompt-names-character",
    names,
    /*
     * The message names what was found, what it costs and what to write instead
     * -- the shape `assertLtxReferenceStartFrameShape` established and the one a
     * producer can act on without leaving the box. It does NOT say "remove the
     * name from your prompts", because the keyframe prompt needs it.
     */
    message:
      `${list} in the clip text. ${subject} likely to be SUNG: this model makes the audio and the `
      + "picture together, so words in this box can come out as lyrics. Identity already comes from "
      + "the still, so a name buys nothing here. Write the role instead, like \"the singer\" or "
      + "\"the DJ\". Keep the name in the keyframe text, which does need it.",
  };
}


/**
 * THE SECTION LABELS OF A COMPOSED IMAGE PROMPT, which must never reach a clip.
 *
 * `[Tags]: … [Target]: … [Design]: … [Style]: …` is the style library's
 * four-section format. It is measured, it works, and it is addressed to
 * z-image, which renders stills, sketches and keyframes. LTX must never see it:
 * it is not motion text, it names no action, and the joint-audio graph will
 * read whatever it is handed OUT LOUD.
 *
 * That is not hypothetical. This repo records nine shots rendered with the
 * keyframe prompt because `resolvedLtxMotionPrompt` falls back to
 * `Shot.prompt`, and the producer found it by LISTENING to the result. This
 * guard exists because that fallback is one empty field away at all times, and
 * a fix that only cleans up today's writers leaves the door open for tomorrow's.
 *
 * It matches the LABELS, not the content: a producer legitimately writing
 * "the tags flutter on the fence" is prose about tags and must pass.
 */
const COMPOSED_IMAGE_PROMPT_LABELS = /\[(Tags|Target|Design|Style)\]\s*:/i;

export function motionPromptIsComposedImagePrompt(text: string): boolean {
  return COMPOSED_IMAGE_PROMPT_LABELS.test(text);
}

/**
 * The refusal, in the words a producer can act on. Null when the text is fine.
 */
export function motionPromptRefusal(text: string): string | null {
  if (!motionPromptIsComposedImagePrompt(text)) return null;
  return (
    "This clip's motion text is a composed IMAGE prompt — it still carries "
    + "[Tags]/[Target]/[Design]/[Style] section labels. Those are addressed to the "
    + "still lane, name no action, and the clip's audio graph will read them aloud. "
    + "Write what MOVES instead."
  );
}
