/**
 * NOW, IN ONE STRIP ABOVE THE MESSAGE BOX (owner, 2026-12-04: "we are missing the feedback ... so the user isnt left guessing
 * ... am I suppose to click it or not"). A Film's Director panel is always in exactly one state: it is WORKING and asks for
 * nothing, it NEEDS YOU with one sentence and one button, or it is READY for a message. The step is the page card's own
 * (`filmCardStep`), so the strip can never name a different next step than the card. Pure: it decides and runs nothing.
 */
import type { PlanningJobView, PlanningStageRow } from "@/lib/api-client";
import type { DirectorDecisionQuestion, DirectorProofAuthorizationReading } from "./conversation-types";
import { FILM_STAGE_WORDS, FILM_YES, filmStepAsk, type FilmNextAction, type FilmNextStepView, type FilmNow } from "./film-next-step";

/** What a strip button does. `film` is the card's own press; `show` takes the artist to where the choice is. */
export type DirectorNowAction =
  | { readonly kind: "retry" } | { readonly kind: "refresh" } | { readonly kind: "adopt-story" } | { readonly kind: "read-story" } | { readonly kind: "options" }
  | { readonly kind: "show"; readonly what: "looks" | "step" | "panel" }
  | { readonly kind: "film"; readonly action: FilmNextAction };
/** What Stop stops, said on its own label. */
export interface DirectorNowStop { readonly label: string; readonly what: "writing" | { readonly kind: "cancel-proofs" | "cancel-asset-candidates"; readonly authorizationId: string } }
export interface DirectorNowView {
  readonly state: "working" | "needs-you" | "ready";
  readonly title: string;
  /** Real progress, where the records have it ("2 of 3 written"). */
  readonly progress: string | null;
  /** When this work started, for its clock. */
  readonly since: string | number | null;
  readonly note: string | null;
  readonly primary: { readonly label: string; readonly action: DirectorNowAction } | null;
  readonly stop: DirectorNowStop | null;
  readonly problem: boolean;
  /** Work that goes on while something needs the artist. It never competes with the button. */
  readonly meanwhile: { readonly text: string; readonly stop: DirectorNowStop | null } | null;
}
export interface DirectorNowInput {
  /** A message on its way to an answer. */
  readonly reply: { readonly title: string; readonly since: string | number | null; readonly note?: string } | null;
  /** The newest message got no answer, or the Studio could not be read. */
  readonly failure: { readonly title: string; readonly detail: string | null; readonly action: "retry" | "refresh" } | null;
  readonly story: { readonly title: string; readonly state: "draft" | "out-of-date" | "saved" } | null;
  /** The card's own step, read with the page (`filmCardStep`); null where no film page is open. */
  readonly step: FilmNextStepView | null;
  /** On Stills and Motion the shot's own step leads the page. */
  readonly shot: { readonly title: string; readonly working: boolean; readonly failed: boolean } | null;
  /** The panel itself holds the step's work (new people and places drawn here). */
  readonly inPanel?: { readonly title: string; readonly label: string } | null;
  readonly question: DirectorDecisionQuestion | null;
  readonly hold?: string | null;
  readonly job: PlanningJobView | null;
  /** Where the looks being written are, in a few words; null when the pass does not say. */
  readonly progress: string | null;
  readonly pictures: DirectorProofAuthorizationReading | null;
  /** People, places and clips being drawn for the film, and the authorization that is drawing them. */
  readonly drawing: FilmNow | null;
  readonly drawingAuthorization?: string | null;
  readonly invite: string;
}

const NOTHING = "Nothing for you to do right now.";
/** Presses that only send the Director a command or start one written pass: they run from the strip as they do from the card. */
const HERE: ReadonlySet<FilmNextAction["kind"]> = new Set(["director-accept", "director-fix", "director-asset", "director-command", "continue-from-look", "run", "open"]);
const plain = (title: string) => title.replace(/…$/, "");

/** The planning pass that is running, or else the newest one queued; a newer queued pass never hides the one at work. */
export function directorPassUnderWay(stages: readonly PlanningStageRow[] | null | undefined): PlanningJobView | null {
  const jobs = (stages ?? []).flatMap(row => row.keys.flatMap(key => key.jobs ?? []));
  const newest = (status: string) => jobs.filter(job => job.status === status).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0] ?? null;
  return newest("running") ?? newest("queued");
}

function writing(input: DirectorNowInput): { title: string; progress: string | null; note: string; stop: DirectorNowStop } | null {
  const { job } = input;
  if (!job || job.status !== "queued" && job.status !== "running") return null;
  const looks = job.stage === "film-look", pictures = looks && input.pictures?.framesPerLook !== undefined;
  return { title: FILM_STAGE_WORDS[job.stage]?.working ?? "Working on your film",
    progress: job.status === "queued" ? "Starting soon" : looks && input.progress ? input.progress : job.pages ? `Part ${job.pages.page + 1} of ${job.pages.pageCount}` : null,
    note: pictures ? `Then I'll draw their pictures. ${NOTHING}` : NOTHING, stop: { label: "Stop writing", what: "writing" } };
}
function drawn(input: DirectorNowInput): { title: string; progress: string | null; stop: DirectorNowStop | null } | null {
  const row = input.pictures;
  if (row && row.status !== "waiting-planner") return { title: row.framesPerLook !== undefined ? "Drawing the pictures" : "Drawing the pictures you asked for",
    progress: `${row.completedImages ?? 0} of ${row.plannedImages ?? row.effectiveMaxNewRuns ?? row.maxNewRuns} done`, stop: { label: "Stop drawing", what: { kind: "cancel-proofs", authorizationId: row.authorizationId } } };
  return input.drawing ? { title: input.drawing.lines[0], progress: null, stop: input.drawingAuthorization ? { label: "Stop drawing", what: { kind: "cancel-asset-candidates", authorizationId: input.drawingAuthorization } } : null } : null;
}

export function directorNow(input: DirectorNowInput): DirectorNowView {
  const view = (state: DirectorNowView["state"], title: string, rest: Partial<DirectorNowView> = {}): DirectorNowView =>
    ({ state, title, progress: null, since: null, note: null, primary: null, stop: null, problem: false, meanwhile: null, ...rest });
  if (input.reply) return view("working", input.reply.title, { since: input.reply.since, note: input.reply.note === undefined ? NOTHING : input.reply.note || null });
  const text = writing(input), art = drawn(input), { step, question } = input;
  const going = text ?? art, meanwhile = going ? { text: [going.title, going.progress].filter(Boolean).join(" · "), stop: going.stop } : null;
  const needs = (title: string, label: string, action: DirectorNowAction, rest: Partial<DirectorNowView> = {}) => view("needs-you", title, { primary: { label, action }, meanwhile, ...rest });
  const working = () => text ? view("working", text.title, { progress: text.progress, since: input.job!.createdAt, note: text.note, stop: text.stop })
    : art ? view("working", art.title, { progress: art.progress, note: NOTHING, stop: art.stop }) : null;

  if (input.failure) return needs(input.failure.title, "Try again", { kind: input.failure.action }, { note: input.failure.detail, problem: true, meanwhile: null });
  if (input.story) return input.story.state === "draft" ? needs("Your story draft is ready. Read it above.", "Use this story", { kind: "adopt-story" })
    : input.story.state === "saved" ? needs("Your story is saved. I haven't read it yet.", "Read my story", { kind: "read-story" })
    : needs("Your idea changed since this story draft was written.", "See your options", { kind: "options" }, { problem: true });
  /* Still and Motion work on one shot at a time, on the page: its step is the one to take there. */
  if (input.shot) return input.shot.working ? view("working", plain(input.shot.title), { note: NOTHING }) : needs(input.shot.title, "Show me", { kind: "show", what: "step" }, { problem: input.shot.failed });

  if (step && step.phase !== "story") {
    /* The looks are written and their pictures are still being drawn: the one decision can wait for them, or not. */
    if (step.stage === "film-look" && step.phase === "choose" && !text && input.pictures?.framesPerLook !== undefined && art)
      return view("working", art.title, { progress: art.progress, stop: art.stop, note: "You can choose a look now or wait to see them." });
    if (step.phase === "working") return working() ?? view("working", plain(step.title), { since: step.since, progress: step.part ?? null, note: NOTHING });
    const problem = step.phase === "failed";
    /* The card has nothing to press here while a question of the Director's waits off it: the question is then what is needed. */
    if (question && !step.primary && !step.holdsQuestion && !step.alsoReview && step.phase !== "choose" && question.binding.stage !== step.stage) return ask(question);
    if (input.inPanel && !step.primary && step.phase !== "choose") return needs(input.inPanel.title, input.inPanel.label, { kind: "show", what: "panel" });
    if (step.phase === "waiting" && step.cast === undefined) return working() ?? view("ready", `${step.title}. ${step.body}`);
    if (step.stage === "film-look" && step.phase === "choose") return needs(step.title, "Choose a look", step.primary ? { kind: "film", action: step.primary.action } : { kind: "show", what: "looks" });
    /* The Director asks, and the button answers: the card's own question. */
    const asks = filmStepAsk(step), read = step.phase === "review" && step.lines.length ? "Read it on the page first." : null;
    if (step.primary && HERE.has(step.primary.action.kind)) return needs(step.ask ?? step.title, step.primary.label, { kind: "film", action: step.primary.action }, { problem, note: [read, step.ask ? null : asks].filter(Boolean).join(" ") || null });
    return needs(step.title, "Show me", { kind: "show", what: "step" }, { problem });
  }
  if (input.inPanel) return needs(input.inPanel.title, input.inPanel.label, { kind: "show", what: "panel" });
  if (input.hold) return view("ready", input.hold);
  const busy = working();
  if (busy) return busy;
  return question ? ask(question) : view("ready", input.invite);

  /** No card on a page to follow: the Director's own question, in the same words the card would use. */
  function ask(asked: DirectorDecisionQuestion): DirectorNowView {
    const words = FILM_STAGE_WORDS[asked.binding.stage], changed = asked.binding.stage === "film-design-style";
    const title = changed ? "The change to your visual style is ready" : words?.reviewTitle ?? "I need your decision";
    if (asked.binding.stage === "film-look") return needs(title, "Choose a look", { kind: "show", what: "looks" });
    if (asked.blocked || !asked.allowedCommands.some(kind => kind === "accept-notes" || kind === "accept-planning")) return needs(asked.blocked ? `${words?.name ?? "This"} needs a small fix` : title, "See your options", { kind: "options" });
    return needs(changed ? title : words?.ask ?? title, changed ? "Use this style" : words?.accept ?? FILM_YES, { kind: "film", action: { kind: "director-accept" } });
  }
}
