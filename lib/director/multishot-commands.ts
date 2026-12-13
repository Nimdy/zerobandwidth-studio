import "server-only";
import { getProjectReadOnly } from "@/lib/projects/store";
import { PlanningError } from "@/lib/projects/planning/artifact-store";
import { FILM_MULTISHOT_RESULT_WORDS, filmMultishotStillLine, planFilmMultishot } from "@/lib/projects/film-multishot";
import { LTX25_LAB_MULTISHOT_PACKAGE_ID_LIST } from "@/lib/comfy/ltx25-lab-multishot-packages";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { workflowPackagesHostRefusal } from "@/lib/system/hardware/workflow-hosts";
import { directorConversationEntry } from "./production-intent";
import { DIRECTOR_SHOT_NUMBER_WORDS, directorShotNumbersNamed } from "./shot-reference";
import type { Project } from "@/lib/projects/types";
import type { DirectorMultishotCommand, DirectorMultishotTakeReview } from "./multishot-types";
export type { DirectorMultishotCommand, DirectorMultishotTakeReview } from "./multishot-types";

/**
 * SHOOT SHOTS N–M AS ONE TAKE, FROM THE CONVERSATION (owner, 2026-12-10: "wire it into the director chat").
 *
 * "Shoot shots 1 and 2 as one take", "Can you render shots 3 to 4 in one take?", "Shoot this shot and the next as one
 * take": a closed parser reads the shots, by the numbers the Editor shows (`filmShotNumber`: the first shot is 01, even
 * on a Film whose shots count from index 0), before any model is called. The command is a READ: its owner plans the
 * take exactly as the Editor's card does (`planFilmMultishot`) and answers with that card. The take is queued only by
 * the artist's press on it, through the one multi-shot route (`app/api/projects/[projectId]/film/multishot/route.ts`);
 * nothing here writes, queues or chooses. A plan that cannot be made is refused in the planner's own words, naming
 * the shot.
 */

const KIND = "shoot-shots-as-one-take";
const ONE_TAKE = /\b(?:as|in|into)\s+(?:a\s+single|one|(?:a|one)\s+multi[\s-]?shot)\s+(?:take|generation|clip)\b|\bmulti[\s-]?shot\s+take\b/i;
const VERB = /\b(?:shoot|shooting|film|render|draw|make|generate|animate|do|put)\b/i;
/* Wondering, refusing or conditioning is not asking (the cut parser's own guard, plus the asking-about forms). */
const NOT_ASKING = /\b(?:do not|don['’]t|never|without|instead of|rather than|should (?:I|we)|what if|if|unless|maybe|perhaps|later|why|how (?:does|do|would)|what (?:is|does)|what['’]s)\b/i;
const POLITE_QUESTION = /^\s*(?:(?:ok(?:ay)?|now|so|then)[,\s]+)?(?:please\s+)?(?:can|could|would|will)\s+you\b/i;
const NEXT = new RegExp(String.raw`\b(?:this|that|the\s+(?:selected|current))\s+shot\s+and\s+the\s+(?:next|following)(?:\s+(${Object.keys(DIRECTOR_SHOT_NUMBER_WORDS).join("|")}|\d))?(?:\s+(?:one|ones|shots?))?\b`, "i");
const ONE_NEXT = new RegExp(String.raw`\bshot\s+#?\s*(\d{1,4}|${Object.keys(DIRECTOR_SHOT_NUMBER_WORDS).join("|")})\s+and\s+the\s+(?:next|following)(?:\s+(${Object.keys(DIRECTOR_SHOT_NUMBER_WORDS).join("|")}|\d))?(?:\s+(?:one|ones|shots?))?\b`, "i");
const count = (word: string | undefined) => word === undefined ? 1 : /^\d+$/.test(word) ? Number(word) : DIRECTOR_SHOT_NUMBER_WORDS[word.toLowerCase()] ?? 1;
const fail = (message: string, status = 409): never => { throw new PlanningError(message, status); };

/** Whether the words ask for shots to be shot as one take (the parser's own recognition; it may still refuse). */
export function directorMultishotRequested(text: string): boolean {
  const clean = directorConversationEntry(text).text;
  if (!ONE_TAKE.test(clean) || !VERB.test(clean)) return false;
  if (clean.includes("?") && !POLITE_QUESTION.test(clean)) return false;
  return !NOT_ASKING.test(clean.replace(POLITE_QUESTION, ""));
}

/** The shots in the order the Editor numbers them (01 first). */
const ordered = (project: Pick<Project, "shots">) => [...project.shots].sort((a, b) => a.index - b.index);

/**
 * The command the words ask for, or null when they do not ask for one take of several shots. Throws (shown in the chat)
 * when they do but name no shots, or a shot this film does not have. `selectedShotId`: the shot the turn is about, for
 * "this shot and the next".
 */
export function typedDirectorMultishotCommand(text: string, project: Pick<Project, "shots" | "kind" | "song">, selectedShotId?: string | null): DirectorMultishotCommand | null {
  if (!directorMultishotRequested(text)) return null;
  const clean = directorConversationEntry(text).text;
  const shots = ordered(project);
  const last = String(shots.length).padStart(2, "0");
  const numbers: number[] = [];
  const next = NEXT.exec(clean), oneNext = ONE_NEXT.exec(clean);
  if (next) {
    const at = shots.findIndex(shot => shot.id === selectedShotId);
    if (at < 0) return fail("Select the shot first (or name the shots, for example “Shoot shots 1 and 2 as one take”). Nothing was started.", 400);
    for (let k = 0; k <= count(next[1]); k += 1) numbers.push(at + 1 + k);
  } else if (oneNext) {
    const first = /^\d+$/.test(oneNext[1]) ? Number(oneNext[1]) : DIRECTOR_SHOT_NUMBER_WORDS[oneNext[1].toLowerCase()];
    for (let k = 0; k <= count(oneNext[2]); k += 1) numbers.push(first + k);
  } else numbers.push(...directorShotNumbersNamed(clean));
  if (numbers.length === 0) {
    return fail("Name the shots to shoot as one take, by the numbers the Editor shows: for example “Shoot shots 1 and 2 as one take”. One take carries 2 to 4 consecutive shots of one scene. Nothing was started.", 400);
  }
  const missing = numbers.filter(n => !shots[n - 1]);
  if (missing.length) {
    return fail(shots.length
      ? `This film has no shot ${missing.map(n => String(n).padStart(2, "0")).join(" or ")}: its shots are numbered 01 to ${last}, as the Editor shows them. Nothing was started.`
      : "This film has no shots yet, so there is nothing to shoot as one take. Nothing was started.");
  }
  return { kind: "shoot-shots-as-one-take", shotIds: numbers.map(n => shots[n - 1].id) };
}

export function isDirectorMultishotCommand(value: { readonly kind: string }): value is DirectorMultishotCommand {
  return value.kind === KIND;
}

/** A command object as sent: exactly its kind and its shot ids (the planner counts them); anything else is refused. */
export function parseDirectorMultishotCommand(value: unknown): DirectorMultishotCommand | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (row.kind !== KIND) return null;
  if (Object.keys(row).sort().join() !== "kind,shotIds" || !Array.isArray(row.shotIds) || row.shotIds.length === 0 || row.shotIds.length > 16
    || !row.shotIds.every(id => typeof id === "string" && id.length > 0 && id.length <= 300 && id.trim() === id)) {
    return fail("One take names its shots by id.", 400);
  }
  return { kind: "shoot-shots-as-one-take", shotIds: [...row.shotIds as string[]] };
}

const OWNERS = { getProject: getProjectReadOnly, hardwareProfileId: () => currentRuntimePolicy().id };
export type DirectorMultishotDependencies = typeof OWNERS;

/**
 * The card for these shots: the plan the Editor's card makes, or the planner's refusal (thrown, shown in the chat). Reads
 * only; the take is queued by the card's own press.
 */
export async function executeDirectorMultishotCommand(input: { readonly projectId: string; readonly command: DirectorMultishotCommand },
  overrides: Partial<DirectorMultishotDependencies> = {}): Promise<{ readonly multishotTake: DirectorMultishotTakeReview; readonly text: string }> {
  const deps = { ...OWNERS, ...overrides };
  const command = parseDirectorMultishotCommand(input.command);
  if (!command) return fail("Shooting shots as one take needs the shots it names.", 400);
  const host = workflowPackagesHostRefusal("Shoot as one take", LTX25_LAB_MULTISHOT_PACKAGE_ID_LIST, deps.hardwareProfileId());
  if (host) return fail(`${host} Nothing was started.`);
  const project = await deps.getProject(input.projectId);
  if (!project) return fail("Project not found.", 404);
  const plan = planFilmMultishot(project.shots, command.shotIds);
  if ("refusal" in plan) return fail(`${plan.refusal} Nothing was started.`);
  const numbers = plan.pieces.map(piece => piece.number), span = `${numbers[0]}–${numbers[numbers.length - 1]}`;
  const multishotTake: DirectorMultishotTakeReview = {
    version: 1, projectId: project.id, shotIds: plan.pieces.map(piece => piece.shotId), numbers, paragraph: plan.paragraph,
    durationSeconds: plan.durationSeconds, frames: plan.frames, fps: plan.fps, stills: plan.pieces.map(piece => filmMultishotStillLine(piece, plan.fps)),
  };
  const text = [
    `Shots ${span} as one take: one ${plan.durationSeconds.toFixed(2)} s take (${plan.frames} frames at ${plan.fps} fps), each shot opening on its own still.`,
    "The card below shows its exact words (each shot's own clip words, joined by a cut sentence; you can edit them), each still and the frame it lands on, and its cost.",
    `Nothing runs until you press “Shoot shots ${span} as one take · GPU” on the card.`,
    FILM_MULTISHOT_RESULT_WORDS,
  ].join(" ");
  return { multishotTake, text };
}
