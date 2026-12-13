"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { SuggestButton } from "@/components/brain-suggest";
import { Button, Heading, Panel, Select, Spinner, Textarea, WELL } from "@/components/ui/primitives";
import { directorConversationRequestId, useDirectorConversation } from "@/components/director/use-director-conversation";
import { acceptPlanningStage, carryFilmLibraryForward, drawLocationAngle, pickLocationAngle, renderLocation, runAllPlanningStage, runPlanningStage, savePlanningArtistEdit, stopPlanningJobs, viewUrl } from "@/lib/api-client";
import { filmAngleLocationIds, filmPlaceKeptViews, filmPlaceLocations, filmPlaceViewsDrawing, type FilmPlaceViewsRow } from "@/lib/director/film-angle-pictures";
import { LocationViewsStudio } from "@/components/locations/location-studio";
import { refreshLocationAngles, useLocationAngleReadings } from "@/components/director/use-location-angles";
import { directorFollowTarget, type DirectorProgram } from "@/lib/director/program";
import { FILM_PATH, filmCardPlaceViews, filmCardStep, filmChosenPitch, filmPlacePlainLines, filmLocationWorldNote, filmLookMeaning, filmNow, filmAnswerWords, filmSetFindingText, filmStepAsk, filmStepWords, type FilmLocationStepView, type FilmBoardVerb, type FilmNextAction, type FilmNextStepView, type FilmNow } from "@/lib/director/film-next-step";
import type { DirectorAssetVariantReading } from "@/lib/director/asset-development-types";
import { FilmCastGallery } from "@/components/director/film-cast-gallery";
import { DirectorAvatar } from "@/components/director/director-avatar";
import { DirectorLivePanel } from "@/components/director/director-live-panel";
import { directorAvatarForStep } from "@/lib/director/director-avatar-state";
import { AcceptingAlso, RevisionDiff } from "@/components/director/revision-diff";
import { planningRunAllWords } from "@/lib/projects/planning/planning-card-model";
import { filmLookPicture } from "@/lib/projects/planning/film-look-proofs";
import type { ArtistStage } from "@/lib/projects/artist-workspace-stage";
import type { PlanningTableReading } from "@/components/director/use-planning-table";
import type { Project } from "@/lib/projects/types";
import { cn } from "@/lib/utils";

/**
 * A FLAGGED PART IS EDITED WHOLE (owner, 2026-11-17: a place's 800-character paragraph sat in a one-line box that cut it
 * off mid-word). The box is as tall as its words at the card's width, about 150 characters a line, never less than three.
 */
const wordRows = (text: string) => Math.min(14, Math.max(3, Math.ceil(text.length / 150) + 1));
const elapsed = (since: string | null, now: number) => {
  const started = since ? Date.parse(since) : NaN;
  if (!Number.isFinite(started)) return null;
  const seconds = Math.max(0, Math.round((now - started) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

/** How many of a blocked draft's findings show before the rest fold under one line. */
const FINDINGS_SHOWN = 6;
/** The step's lines. A blocked draft's findings are all here (2026-12-04: the card cut them at six); past six they fold, one press away. */
function StepLines({ step }: { step: Pick<FilmNextStepView, "lines" | "phase"> }) {
  const item = (line: string, index: number) => <li key={index} className="min-w-0">{line}</li>;
  const shown = step.phase === "needs-change" && step.lines.length > FINDINGS_SHOWN + 1 ? FINDINGS_SHOWN : step.lines.length;
  const rest = step.lines.slice(shown);
  return <>
    {step.lines.slice(0, shown).map(item)}
    {rest.length > 0 && <li className="min-w-0"><details>
      <summary className="focusable cursor-pointer text-muted hover:text-fg">Show the other {rest.length}</summary>
      <ul className="mt-1.5 space-y-1">{rest.map(item)}</ul>
    </details></li>}
  </>;
}

/**
 * THE FILM'S NEXT STEP, ON THE STAGE (owner, 2026-11-16: "this is all confusing for new users.... its not UX at
 * all"). One card at the top of Brief, Look, References and Board says where the film is, what the Director is doing
 * or needs, and the one button that moves it on (`filmNextStep`). The button is the Director's own command, the same
 * one its card in the conversation sends, so the two can never disagree. Everything technical (every stage, version,
 * finding and JSON edit) is one press away under "Show the details", never in front.
 *
 * When the artist's own press finishes the step this tab holds, the workspace follows to the tab that holds the next
 * one (`directorFollowTarget`: only on a live change, never on first read, never away from an editor).
 */
export function FilmNextStep({ project, table, program, tab, onNavigate, details, onOpenDirector, onBoardAction, slim = false, slimWhenQuiet = false }: {
  project: Project;
  table: PlanningTableReading;
  program: DirectorProgram;
  tab: ArtistStage;
  onNavigate: (tab: ArtistStage) => void;
  /** The full planning card, opened by the artist. */
  details?: ReactNode;
  /** Below xl the Director follows the stage: the way to its conversation, which the card's words point to. */
  onOpenDirector?: () => void;
  /** The step's own work fills the stage below (Look's three boards): one line, the same buttons. */
  slim?: boolean;
  /** The board's Approve or Build, pressed through its build panel (which the workspace opens on Board). */
  onBoardAction?: (verb: FilmBoardVerb) => void;
  /**
   * Board's film timeline is the stage's work (2026-11-18, spec §6.1's one-line NEXT): a step that only asks for the
   * board's own press, or waits on nothing here, reads in two short lines with its button beside it, so the film starts
   * under it. A step with a question, a finding or a form keeps the whole card.
   */
  slimWhenQuiet?: boolean;
}) {
  const conversation = useDirectorConversation(project.id);
  const snapshot = conversation.snapshot;
  const question = snapshot?.question ?? null;
  /* The one reading of the step, shared with the Director's panel (`filmCardStep`), so the panel steps aside only for this. */
  /* Every place's location, planned views or not: the scene cards show each one's own picture and kept views. */
  const angleIds = [...new Set([...filmAngleLocationIds(snapshot?.state.artifacts), ...Object.values(filmPlaceLocations(snapshot?.state.artifacts))])];
  const angleReadings = useLocationAngleReadings(angleIds);
  const step: FilmNextStepView | null = filmCardStep({ project, snapshot, stages: table.stages, program, tab, angleReadings, build: table.build });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /* What an accept on this card also did that the artist should hear: a press kept for its picture, dropped (fix round 3, part 2 D). */
  const [notice, setNotice] = useState<string | null>(null);
  const [changing, setChanging] = useState(false);
  const [change, setChange] = useState("");
  const [acknowledging, setAcknowledging] = useState(false);
  const [reason, setReason] = useState("");
  const [rewording, setRewording] = useState(false);
  const [reworded, setReworded] = useState<Readonly<Record<string, string>>>({});
  const [open, setOpen] = useState(false);
  const [peekId, setPeekId] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (step?.phase !== "working") return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [step?.phase]);

  /* Follow the artist's own finish: compare programs read from a CURRENT table only. A refresh reads the program as
     "reading" for a moment, and remembering that would make the next read look like a step just finished. */
  const previous = useRef<DirectorProgram | null>(null);
  const tabRef = useRef(tab); tabRef.current = tab;
  const loaded = table.current && !!table.stages;
  useEffect(() => {
    if (!loaded) return;
    const target = directorFollowTarget(previous.current, program, tabRef.current);
    previous.current = program;
    if (target) onNavigate(target);
  }, [program, loaded, onNavigate]);

  if (!step) return null;

  async function primary() {
    if (step?.primary) await act(step.primary.action);
  }

  /** Every press on the card: the step's own button, a candidate's pick, or a press beside them. */
  async function act(action: FilmNextAction) {
    if (busy) return;
    if (action.kind === "open") { onNavigate(action.tab); return; }
    if (action.kind === "board") { if (onBoardAction) onBoardAction(action.verb); else onNavigate("board"); return; }
    setBusy(true); setError(null); setNotice(null);
    try {
      if (action.kind === "director-asset") {
        await conversation.send({ text: action.text, requestId: directorConversationRequestId(), command: action.command });
        await table.refresh();
      } else if (action.kind === "director-command") {
        await conversation.send({ text: action.text, requestId: directorConversationRequestId(), replyToMessageId: action.command.binding.messageId, command: action.command });
        await table.refresh();
      } else if (action.kind === "run") {
        await runPlanningStage(project.id, action.stage, action.key, { fresh: action.fresh, ...(action.note !== undefined ? { note: action.note } : {}), ...(action.revises !== undefined ? { baseArtifactId: action.revises } : {}) });
        await table.refresh();
      } else if (action.kind === "run-all") {
        setNotice(planningRunAllWords(action.stage, await runAllPlanningStage(project.id, action.stage)));
        await table.refresh();
      } else if (action.kind === "stop-passes") {
        const stopped = await stopPlanningJobs(action.jobIds);
        setNotice(`${stopped} pass${stopped === 1 ? "" : "es"} stopped. What was already written stays; run the rest again when you like.`);
        await table.refresh();
      } else if (action.kind === "director-fix" && question) {
        await conversation.send({ text: action.note, requestId: directorConversationRequestId(), replyToMessageId: question.binding.messageId,
          command: { kind: "request-correction", binding: question.binding, note: action.note, ...(action.revises !== undefined ? { baseArtifactId: action.revises } : {}) } });
        await table.refresh();
      } else if (action.kind === "carry-forward") {
        await carryFilmLibraryForward(project.id, action.stage);
        await table.refresh();
      } else if (action.kind === "draw-pictures") {
        /* Each place's own picture first, through the establishing route Canvas › Locations uses, with the exact words
           and size its studio there sends: one still each on the GPU, queued by the worker like any other. */
        for (const picture of action.pictures) await renderLocation(picture.locationId, { prompt: picture.prompt, width: picture.width, height: picture.height });
        await refreshLocationAngles(angleIds);
      } else if (action.kind === "draw-angles") {
        /* One admission per suggested view, in order: each drawing is one still on the GPU, queued by the worker like any other. */
        for (const draw of action.draws) await drawLocationAngle(draw.locationId, { kind: draw.kind, toward: draw.toward, from: draw.from, ...(draw.setting === "exterior" ? { setting: draw.setting } : {}), ...(draw.count && draw.count > 1 ? { count: draw.count } : {}) });
        await refreshLocationAngles(angleIds);
      } else if (action.kind === "pick-angles") {
        for (const { locationId, ...pick } of action.picks) await pickLocationAngle(locationId, { ...pick, picked: true });
        await refreshLocationAngles(angleIds);
      } else if (action.kind === "accept-carried") {
        const outcome = await acceptPlanningStage(project.id, action.stage, { artifactId: action.artifactId, ...(action.choice ? { choice: action.choice } : {}) });
        setNotice(outcome.droppedKept ?? null);
        await table.refresh();
      } else if (action.kind === "continue-from-look") {
        await conversation.send({ text: "Continue with this look.", requestId: directorConversationRequestId(), command: { kind: "continue-from-look" } });
        await table.refresh();
      } else if (question) {
        const notes = question.binding.stage === "film-notes";
        const drawAngles = action.kind === "director-accept" && action.drawAngles ? { drawAngles: true as const } : {};
        await conversation.send({ text: filmAnswerWords((step?.primary?.action.kind === "director-accept" ? step : step?.alsoReview)?.primary?.label), requestId: directorConversationRequestId(), replyToMessageId: question.binding.messageId,
          command: notes ? { kind: "accept-notes", binding: question.binding, continueTextPlanning: true } : { kind: "accept-planning", binding: question.binding, continueTextPlanning: true, ...drawAngles } });
        await table.refresh();
      }
    } catch (cause) { setError(cause instanceof Error ? cause.message : "That did not go through. Try again."); }
    finally { setBusy(false); }
  }

  async function sendChange() {
    const note = change.trim();
    if (!note || !question || busy) return;
    setBusy(true); setError(null);
    try {
      await conversation.send({ text: note, requestId: directorConversationRequestId(), replyToMessageId: question.binding.messageId,
        /* A CHANGE REVISES THE VERSION ON THE CARD (Four Seasons take 3, 2026-11-20: asked only to give each place an exit,
           a blocking rewrote from scratch and dropped every side set-up). Like Fix, it names that version as its base. */
        command: { kind: "request-correction", binding: question.binding, note, baseArtifactId: question.binding.artifactId } });
      setChange(""); setChanging(false);
      await table.refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "That did not go through. Try again."); }
    finally { setBusy(false); }
  }

  /** The planning accept with the artist's reason for the open blocks: the existing gate, which refuses a cast block. */
  async function acceptWithReason() {
    const note = reason.trim(), target = (step?.alsoReview ?? step)?.acceptAnyway;
    if (!note || !target || busy) return;
    setBusy(true); setError(null); setNotice(null);
    try {
      const outcome = await acceptPlanningStage(project.id, target.stage, { artifactId: target.artifactId, acknowledge: note });
      /* The accept's own words for a press it dropped, the same sentence the Director's reply carries. */
      setNotice(outcome.droppedKept ?? null);
      setReason(""); setAcknowledging(false);
      await table.refresh(); await conversation.refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "That did not go through. Try again."); }
    finally { setBusy(false); }
  }

  /** The artist's own words for the flagged parts, saved as the next draft and checked again; nothing is accepted. */
  async function saveReword() {
    const reword = (step?.alsoReview ?? step)?.reword;
    if (!reword || busy) return;
    let content: unknown = reword.content;
    for (const target of reword.targets) {
      const text = (reworded[target.path] ?? target.text).trim();
      if (text && text !== target.text) content = filmSetFindingText(content, target.path, text) ?? content;
    }
    if (content === reword.content) return;
    setBusy(true); setError(null);
    try {
      await savePlanningArtistEdit(project.id, reword.stage, { key: reword.key, content, baseArtifactId: reword.artifactId, mode: "draft" });
      setRewording(false); setReworded({});
      await table.refresh(); await conversation.refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "That did not go through. Try again."); }
    finally { setBusy(false); }
  }

  const waiting = busy || !!conversation.pending && !conversation.pending.failed;
  const clock = step.phase === "working" ? elapsed(step.since, now) : null;
  const here = FILM_PATH.findIndex(row => row.tab === step.tab);
  /* A draft the Director has to fix is its own work, not the artist's mistake: it reads like any other step (owner, 2026-12-04: "how did I break something"). */
  const warm = step.phase === "failed" || step.phase === "out-of-date", fixing = step.phase === "needs-change";
  /* One sentence and one button; everything else the step holds is one press away. */
  const folds = !!step.primary && (fixing || !!step.location);
  /* The Director's question the card holds: the step's own, or the review it holds beside the views (wave 2 PT3). Its forms read it. */
  const asking = step.alsoReview ?? step;
  const others = <>
      {step.batch && <Button variant="subtle" disabled={waiting} onClick={() => void act(step.batch!.action)}>{step.batch.label}</Button>}
      {step.reword && <Button variant="subtle" aria-expanded={rewording} disabled={waiting} onClick={() => { setRewording(value => !value); setChanging(false); }}>Change the words yourself</Button>}
      {step.acceptAnyway && <Button variant="ghost" aria-expanded={acknowledging} disabled={waiting} onClick={() => setAcknowledging(value => !value)}>Accept anyway…</Button>}
  </>;
  const changeButton = <>
      {step.canChange && <Button variant="subtle" aria-expanded={changing} disabled={waiting} onClick={() => { setChanging(value => !value); setRewording(false); }}>{step.reword ? "Tell the Director" : step.ask ? "No, change something" : "Change something"}</Button>}
  </>;
  const actions = <>
      {step.primary && <Button variant="primary" className="h-11 px-5" disabled={waiting} onClick={() => void primary()}>{waiting ? <Spinner /> : null} {step.primary.label}{step.primary.action.kind === "open" ? " →" : ""}</Button>}
      {!folds && others}
      {!(folds && fixing) && changeButton}
      {onOpenDirector && <Button variant="ghost" size="sm" className="xl:hidden" onClick={onOpenDirector}>Talk to the Director <span aria-hidden>↓</span></Button>}
      {details && <Button variant="ghost" size="sm" className="ml-auto" aria-expanded={open} onClick={() => setOpen(value => !value)}>{open ? "Hide the details" : "Show the details"}</Button>}
  </>;
  /* THE DIRECTOR ASKS, THE BUTTONS ANSWER (owner, 2026-12-04: "it should be looking as if the director is asking"). */
  const ask = filmStepAsk(step);
  const asks = ask && <p data-film-step-ask="" className="flex items-center gap-2.5 text-base font-semibold"><span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full bg-linear-to-br from-accent to-brand-violet text-sm">🎬</span>{ask}</p>;
  const correction = changing && asking.canChange && <div className="space-y-2">
      <Textarea aria-label="What should the Director change?" rows={3} value={change} onChange={event => setChange(event.target.value)}
        placeholder={step.changeHint ?? "Say it in your own words, for example: end on her looking back."} className="text-sm" />
      <div className="flex items-center gap-2">
        <Button size="sm" variant="primary" disabled={waiting || !change.trim()} onClick={() => void sendChange()}>{waiting ? <Spinner /> : null} Ask the Director</Button>
        <Button size="sm" variant="ghost" onClick={() => setChanging(false)}>Cancel</Button>
        <SuggestButton kind="film-change" className="ml-auto" getContext={() => ({ step: asking.title, plan: [asking.body, ...asking.lines].join("\n"), current: change })} onApply={(idea) => setChange(idea.description ?? "")} />
      </div>
    </div>;
  /* CHANGE THE WORDS YOURSELF (owner, 2026-11-17: "i keep trying to fix with director thrid try not working"): each
     flagged part in its own words, with why it was flagged; saved as the next version and checked again. */
  const rewordChanged = !!asking.reword?.targets.some(target => { const text = (reworded[target.path] ?? target.text).trim(); return !!text && text !== target.text; });
  const rewordForm = rewording && asking.reword && <div data-film-reword="" className="space-y-3 rounded-xl border border-line/70 p-3">
      <p className="text-xs leading-relaxed text-muted">Write each flagged part your way. It is saved as a new version and checked again; nothing is accepted until you press Accept.</p>
      {asking.reword.targets.map(target => <label key={target.path} className="block space-y-1">
        <span className="block text-xs leading-relaxed"><span className="font-semibold">{target.owner ?? "This part"}</span>{target.why ? <span className="text-muted"> · {target.why}</span> : null}</span>
        <Textarea aria-label={`Your words for ${target.owner ?? "this part"}: ${target.text}`} rows={wordRows(reworded[target.path] ?? target.text)} value={reworded[target.path] ?? target.text}
          onChange={event => { const value = event.target.value; setReworded(current => ({ ...current, [target.path]: value })); }} className="text-sm" />
      </label>)}
      <div className="flex items-center gap-2">
        <Button size="sm" variant="primary" disabled={waiting || !rewordChanged} onClick={() => void saveReword()}>{waiting ? <Spinner /> : null} Save my words · no GPU</Button>
        <Button size="sm" variant="ghost" onClick={() => { setRewording(false); setReworded({}); }}>Cancel</Button>
      </div>
    </div>;
  const acknowledge = acknowledging && asking.acceptAnyway && <div className="space-y-2">
      <p className="text-xs leading-relaxed text-muted">Accept this version as it is. Say in a few words why {asking.acceptAnyway.blocks === 1 ? "this finding stands" : "these findings stand"}; your reason is kept with the decision. A problem with the cast can never be accepted this way.</p>
      <Textarea aria-label="Why these findings can stand" rows={2} value={reason} onChange={event => setReason(event.target.value)}
        placeholder="For example: the glow everywhere is the point of this look." className="text-sm" />
      <div className="flex items-center gap-2">
        <Button size="sm" variant="primary" disabled={waiting || !reason.trim()} onClick={() => void acceptWithReason()}>{waiting ? <Spinner /> : null} Accept with this reason</Button>
        <Button size="sm" variant="ghost" onClick={() => setAcknowledging(false)}>Cancel</Button>
      </div>
    </div>;
  const problem = <>
    {(error || conversation.error) && <p role="alert" className="text-xs text-danger">{error ?? conversation.error}</p>}
    {notice && <p role="status" data-film-step-notice="" className="text-xs text-fg/85">{notice}</p>}
  </>;
  const changes = step.changes ? <RevisionDiff revision={step.changes} className="border-t border-line/70 pt-3" /> : null;
  /* What accepting also writes, before the press (wave 2 PT4): the board, the frozen picture and its earlier views, the cast. */
  const acceptAlso = <AcceptingAlso writes={step.acceptWrites} />;
  /* A LATER PASS THAT DID NOT FINISH, BESIDE THE VIEWS (take 5, 2026-11-20): its line and its own Try again; the views stay the step. */
  const alsoFailed = !!step.alsoFailed?.length && <ul aria-label="Also waiting on you" data-film-step-also-failed="" className="space-y-1.5 border-l-2 border-warm/40 pl-3 text-xs leading-relaxed text-fg/85">
    {step.alsoFailed.map(({ line, press }) => <li key={line} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
      <span className="min-w-0">{line}</span>
      {press && <Button size="xs" variant="subtle" disabled={waiting} onClick={() => void act(press.action)}>{press.label}</Button>}
    </li>)}
  </ul>;
  /* ADD THE INSIDE AS A PLACE (owner decision C, 2026-11-23): beside the Fix, which ends the scene at the door, with what it plans again said before the press. */
  const addInside = step.addInside && <div data-film-add-inside="" className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-l-2 border-warm/40 pl-3 text-xs leading-relaxed text-fg/85">
    <Button size="sm" variant="subtle" disabled={waiting} onClick={() => void act(step.addInside!.press.action)}>{step.addInside.press.label}</Button>
    <span className="min-w-0 flex-1">{step.addInside.cost}</span>
  </div>;
  /*
   * A LATER REVIEW HELD BESIDE THE VIEWS (wave 2 PT3; the evaluation's F11): the Director's question on the timing, the
   * blocking or the shot list, with its own presses, said as also ready. The views stay the step above it.
   */
  const held = step.alsoReview;
  const alsoReview = held && <section aria-label={`Also waiting for your review: ${held.title}`} data-film-step-also-review={held.stage ?? ""}
    className={cn("space-y-2 rounded-xl border p-3", held.phase === "needs-change" ? "border-warm/50" : "border-line/70")}>
    <p className="text-2xs font-semibold uppercase tracking-[0.2em] text-muted">Also waiting for your review</p>
    <p className="text-sm font-semibold">{held.title}</p>
    <p className="max-w-3xl text-xs leading-relaxed text-fg/80">{held.body}</p>
    {held.lines.length > 0 && <ul aria-label={held.linesLabel ?? "What changed"} className={cn("space-y-1 border-l-2 pl-3 text-xs leading-relaxed", held.phase === "needs-change" ? "border-warm/40" : "border-accent/40")}>
      <StepLines step={held} />
    </ul>}
    {held.changes && <RevisionDiff revision={held.changes} />}
    <AcceptingAlso writes={held.acceptWrites} />
    {filmStepAsk(held) && <p data-film-step-ask="" className="text-sm font-semibold">{filmStepAsk(held)}</p>}
    <div className="flex flex-wrap items-center gap-2">
      {held.primary && <Button size="sm" variant="subtle" disabled={waiting} onClick={() => void act(held.primary!.action)}>{held.primary.label}</Button>}
      {held.reword && <Button size="sm" variant="subtle" aria-expanded={rewording} disabled={waiting} onClick={() => { setRewording(value => !value); setChanging(false); }}>Change the words yourself</Button>}
      {held.canChange && <Button size="sm" variant="subtle" aria-expanded={changing} disabled={waiting} onClick={() => { setChanging(value => !value); setRewording(false); }}>{held.reword ? "Tell the Director" : held.ask ? "No, change something" : "Change something"}</Button>}
      {held.acceptAnyway && <Button size="sm" variant="ghost" aria-expanded={acknowledging} disabled={waiting} onClick={() => setAcknowledging(value => !value)}>Accept anyway…</Button>}
    </div>
    {held.addInside && <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 text-xs leading-relaxed text-fg/85">
      <Button size="sm" variant="subtle" disabled={waiting} onClick={() => void act(held.addInside!.press.action)}>{held.addInside.press.label}</Button>
      <span className="min-w-0 flex-1">{held.addInside.cost}</span>
    </div>}
  </section>;
  /* NOW, then what the look means, then the candidates (owner, 2026-11-17: "why am I waiting.. what rendering?"). */
  const running = filmNow(step, snapshot?.state.assets);
  const nowLine = running && <FilmNowLine now={running} />;
  const meaning = step.cast?.before && step.cast.variant ? <FilmLookMeaningRow variant={step.cast.variant} project={project} artifacts={snapshot?.state.artifacts} onNavigate={onNavigate} /> : null;
  const chooser = step.location && <FilmLocationChooser location={step.location} disabled={waiting} onAction={(action) => void act(action)} />;
  /* A plan of pictures is shown by its places' pictures, never as a list to read (owner, 2026-12-04: "this is horriable UX"). */
  const pitch = step.cards ? filmChosenPitch(snapshot?.state.artifacts)?.pitch ?? null : null;
  const cards = step.cards && <ul aria-label={step.linesLabel ?? "What the Director wrote"} data-film-step-cards="" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
    {step.cards.map((entry) => {
      /* The place's own picture and the views kept of it, the ones its shots start from (owner, 2026-12-06: "these are not
         what I am using it should also show the main one and then small thumbs below"); the look's picture only while it has none. */
      const place = entry.locationId ? angleReadings?.[entry.locationId] ?? null : null;
      const own = place?.wide ?? null;
      const picture = own ? viewUrl(own, { width: 640 }) : lookPicture(project, pitch, entry.placeId);
      const views = filmPlaceKeptViews(place);
      return <li key={entry.name} data-film-step-card={entry.locationId ?? ""} className="min-w-0 overflow-hidden rounded-xl bg-bg/50 ring-1 ring-line">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {picture ? <img data-zoom data-zoom-src={own ? viewUrl(own) : undefined} src={picture} alt={own ? `${entry.name}: ${place?.name ?? "its place"}` : `${entry.name}, as your look sees it`} className="aspect-video w-full cursor-zoom-in object-cover" /> : <span aria-hidden className="block aspect-video w-full bg-line/30" />}
      {views.length > 0 && <ul aria-label={`The views of ${place?.name ?? "this place"} in your film`} className="grid grid-cols-4 gap-1 px-1 pt-1">
        {views.slice(0, 4).map((view, index) => <li key={view.id} className="relative min-w-0">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img data-zoom data-zoom-src={viewUrl(view.ref)} src={viewUrl(view.ref, { width: 320 })} alt={`A view of ${place?.name ?? "this place"}`} className="aspect-video w-full cursor-zoom-in rounded object-cover" />
          {index === 3 && views.length > 4 && <span className="pointer-events-none absolute inset-0 grid place-items-center rounded bg-bg/70 text-xs font-semibold">+{views.length - 4}</span>}
        </li>)}
      </ul>}
      <div className="space-y-1.5 p-3">
        <p className="text-sm font-semibold leading-snug">{entry.name}</p>
        <p className="text-xs text-accent">{entry.note}</p>
        <ul className="space-y-1 text-xs leading-relaxed text-fg/80">{entry.shows.map((show) => <li key={show}>{show.charAt(0).toUpperCase() + show.slice(1)}</li>)}</ul>
      </div>
    </li>; })}
  </ul>;
  const lines = cards ? cards : step.lines.length > 0 && <ul aria-label={fixing ? "What the checks found" : step.linesLabel ?? (step.stage === "film-notes" ? "What the Director read" : "What changed")} data-film-step-lines className="space-y-1.5 border-l-2 border-accent/40 pl-4 text-sm leading-relaxed">
    <StepLines step={step} />
  </ul>;
  const more = folds && <details data-film-step-more="" className="text-sm">
    <summary className="focusable cursor-pointer text-xs text-muted hover:text-fg">{fixing ? "What needs fixing, and other ways to do it" : "Use a location you already have, or see what changed"}</summary>
    <div className="mt-3 space-y-3">
      {(slim || !step.location) && lines}
      {changes}
      {chooser}
      <div className="flex flex-wrap items-center gap-2">{others}{fixing && changeButton}</div>
    </div>
  </details>;
  /* A place is judged by its picture: its own once it has one, else the one its look drew of it. */
  const placePicture = !step.location ? null : step.location.selected?.image ? viewUrl(step.location.selected.image, { width: 640 })
    : lookPicture(project, filmChosenPitch(snapshot?.state.artifacts)?.pitch ?? null, step.location.placeId);
  /* EVERY PLACE OF THE FILM BESIDE THE ONE IN HAND (owner, 2026-12-04: "shouldnt there be 4 spring summer fall winter places"), in the story's order. */
  const filmPlaces = !step.location ? [] : ((filmChosenPitch(snapshot?.state.artifacts)?.pitch as { places?: readonly { id: string; name: string }[] } | undefined)?.places ?? []).map((entry) => {
    const key = table.stages?.find((row) => row.stage === "film-design-place")?.keys.find((row) => row.key === entry.id);
    const written = (snapshot?.state.artifacts ?? []).filter((row) => row.kind === "film.design.place" && row.key === entry.id && (row.status === "draft" || row.status === "accepted")).sort((a, b) => (b.version ?? 0) - (a.version ?? 0))[0]?.content ?? null;
    return { ...entry, written, here: entry.id === step.location!.placeId, done: key?.status === "accepted", ready: key?.status === "draft", writing: key?.status === "running" || key?.status === "queued",
      picture: lookPicture(project, filmChosenPitch(snapshot?.state.artifacts)?.pitch ?? null, entry.id) };
  });
  /* Any place can be read before this one is approved (owner, 2026-12-04: "I cannot select the other looks to see what its reads"); only the one in hand is approved. */
  const peek = filmPlaces.find((entry) => entry.id === peekId && !entry.here) ?? null, current = filmPlaces.find((entry) => entry.here);
  const peekThings = (peek?.written as { furniture?: unknown } | null)?.furniture, areas = peek ? (Array.isArray(peekThings) ? peekThings.filter((thing): thing is string => typeof thing === "string") : []) : step.location?.areas ?? [];
  const shownPicture = peek ? peek.picture : placePicture, shownName = peek?.name ?? step.location?.name ?? "";
  const place = step.location && (shownPicture || filmPlaces.length > 1) && <div className="grid gap-5 lg:grid-cols-[minmax(0,28rem)_minmax(0,1fr)]">
    {shownPicture && <figure data-film-place-picture="" className="space-y-1.5">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img data-zoom src={shownPicture} alt={`${shownName}${peek ? "" : step.location.selected?.image ? ", in your library" : ", as your look sees it"}`} className="aspect-video w-full cursor-zoom-in rounded-xl bg-line/30 object-cover" />
      {!peek && !step.location.selected?.image && <figcaption className="text-xs text-muted">From your look. Its own picture is drawn later.</figcaption>}
    </figure>}
    <div className="min-w-0 space-y-4">
      {filmPlaces.length > 1 && <section aria-label="Your film's places" className="space-y-2">
        <p className="text-sm font-semibold">Place {filmPlaces.findIndex((entry) => peek ? entry.id === peek.id : entry.here) + 1} of {filmPlaces.length}</p>
        <ol className="grid grid-cols-2 gap-2 xl:grid-cols-4">{filmPlaces.map((entry) => <li key={entry.id} data-film-place={entry.id} aria-current={entry.here ? "step" : undefined} className="min-w-0">
          <button type="button" aria-pressed={peek ? peek.id === entry.id : entry.here} onClick={() => setPeekId(entry.here ? null : entry.id)}
            className={cn("focusable block w-full overflow-hidden rounded-lg bg-bg/50 text-left", (peek ? peek.id === entry.id : entry.here) ? "ring-2 ring-accent" : "ring-1 ring-line hover:ring-accent/60")}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {entry.picture ? <img src={entry.picture} alt="" className="aspect-video w-full object-cover" /> : <span aria-hidden className="block aspect-video w-full bg-line/30" />}
            <span className="block px-2 pt-1.5 text-xs font-medium leading-snug">{entry.name}</span>
            <span className={cn("block px-2 pb-2 text-2xs", entry.done ? "text-good" : entry.here ? "text-accent" : "text-muted")}>{entry.done ? "✓ Approved" : entry.here ? "Approve this one now" : entry.writing ? "Being written" : entry.ready ? "Ready · press to read" : "To do"}</span>
          </button>
        </li>)}</ol>
      </section>}
      {areas.length > 0 && <section aria-label={`Areas of ${shownName}`} className="space-y-1.5">
        <p className="text-sm font-semibold">Areas in this place</p>
        <ul className="flex flex-wrap gap-1.5">{areas.map((area) => <li key={area} className="rounded-full bg-line/40 px-2.5 py-0.5 text-xs text-fg/90">{area}</li>)}</ul>
        <p className="max-w-xl text-xs leading-relaxed text-muted">After your places, the Director plans pictures of these areas and other angles. They are kept inside this place in Canvas, and your stills start from them.</p>
      </section>}
    </div>
  </div>;
  const gallery = step.cast && <FilmCastGallery cast={step.cast} disabled={waiting} onAction={(action) => void act(action)} source={!meaning} />;
  /* The places' studios are References' own; elsewhere the card says the step and opens References (owner, 2026-12-05: four studios on Look and Board). */
  const angleViews = tab !== "references" ? null : step.angles && !step.angles.rows.every((row) => row.early) ? <FilmPlaceStudios rows={step.angles.rows} />
    /* Once every place has a view the card goes on; the studios stay one press away on References, open while a drawing lands. */
    : <FilmPlaceViewsLater rows={filmCardPlaceViews(snapshot, angleReadings)} />;
  /* References keeps the artist on it once the step goes on (`directorFollowTarget`): the next step in one line, one press to
     go to it, and the places' studios open under it (owner, 2026-12-06: "why cant I go back to where all the images where"). */
  const after = FILM_PATH.findIndex((row) => row.tab === "references");
  if (tab === "references" && !step.angles && here > after) return <Panel as="section" tone="selected" aria-label="Your next step" data-film-next-step={step.phase} data-film-step-ahead={step.tab}
    className="space-y-4 px-4 py-3">
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
      <span aria-hidden className="zb-ws-breathe inline-block size-2 shrink-0 rounded-full bg-accent" />
      <p className="min-w-0 flex-1 text-sm"><span className="font-semibold">Your places are ready.</span> <span className="text-fg/80">{`Draw or pick more of them here whenever you like. Next, on ${FILM_PATH[here].name}: ${step.title.replace(/^Next:\s*/i, "")}.`}</span></p>
      <Button variant="primary" onClick={() => onNavigate(step.tab)}>Go to {FILM_PATH[here].name} →</Button>
    </div>
    {angleViews}
  </Panel>;
  /* ONE LINE ONCE THE WORK IS ON THE PAGE (owner, 2026-11-16, on Look: "too much scrolling"): where the step's own work
     fills the stage (the three looks), the card says the step and keeps its buttons on one line above it. */
  const quiet = slimWhenQuiet && !warm && !step.alsoReview && (step.phase === "planned" || step.primary?.action.kind === "board") && !step.lines.length;
  if (slim || quiet) return <Panel as="section" tone={warm ? "warm" : "selected"} aria-label="Your next step" data-film-next-step={step.phase} data-slim=""
    className="space-y-2 px-4 py-2.5">
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
      {step.phase === "working" ? <DirectorAvatar state={directorAvatarForStep(step.phase)} size={28} /> : <span aria-hidden className={cn("inline-block size-2 shrink-0 rounded-full", warm ? "bg-warm" : "zb-ws-breathe bg-accent")} />}
      <p className={cn("shrink-0 text-2xs font-semibold uppercase tracking-[0.25em]", warm ? "text-warm" : "text-accent")}>{filmStepWords(step)}</p>
      <p className="min-w-0 flex-1 truncate text-sm font-semibold" title={step.body}>{step.title}{clock ? <span className="font-normal tabular-nums text-muted"> · {clock}</span> : null}{clock && step.part ? <span data-film-step-part="" className="font-normal tabular-nums text-muted"> · {step.part}</span> : null}</p>
      <div className="flex flex-wrap items-center gap-2 [&>button]:h-8">{actions}</div>
    </div>
    {/* Always said, never only in a tooltip (owner, 2026-12-04: "the user is left guessing"). */}
    <p className="max-w-4xl text-sm leading-relaxed text-fg/80">{step.body}{ask ? <span data-film-step-ask="" className="font-semibold text-fg"> {ask}</span> : null}</p>
    {warm && !folds && step.lines.length > 0 && <ul aria-label="What the checks found" className="space-y-1 border-l-2 border-warm/40 pl-3 text-xs leading-relaxed text-fg/85">
      <StepLines step={step} />
    </ul>}
    {!folds && changes}
    {acceptAlso}
    {addInside}
    {alsoFailed}
    {alsoReview}
    {nowLine}
    {meaning}
    {more}
    {gallery}
    {angleViews}
    {rewordForm}
    {correction}
    {acknowledge}
    {problem}
  </Panel>;
  /* THE NEXT STEP, UNMISTAKABLE (owner, 2026-11-16: "make this … thing cutting edge"): the card leads its stage
     in the studio's own light, the film's seven steps drawn as frames with this one lit, the one button large. */
  return <Panel as="section" tone={warm ? "warm" : "selected"} aria-label="Your next step" data-film-next-step={step.phase}
    className={cn("relative isolate space-y-4 overflow-hidden p-5 sm:p-6", warm ? null : "shadow-[0_24px_60px_-34px_var(--color-accent)]")}>
    <div aria-hidden className={cn("zb-ws-glow pointer-events-none absolute -right-28 -top-28 -z-10 h-80 w-80 rounded-full bg-radial blur-2xl", warm ? "from-warm/25 to-transparent" : "from-accent/30 via-brand-violet/15 to-transparent")} />
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <p className={cn("text-2xs font-semibold uppercase tracking-[0.25em]", warm ? "text-warm" : "text-accent")}>Your next step</p>
        <span className="text-meta text-muted">{filmStepWords(step)}</span>
      </div>
      <ol aria-hidden className="flex gap-1">{FILM_PATH.map((row, index) => <li key={row.tab} title={row.name}
        className={cn("h-1.5 flex-1 rounded-full", index < here ? "bg-linear-to-r from-accent to-brand-violet" : index === here ? (warm ? "bg-warm" : "zb-ws-breathe bg-accent") : "bg-line")} />)}</ol>
    </div>
    <div className="flex items-start gap-3">
      {step.phase === "working" && <DirectorAvatar state={directorAvatarForStep(step.phase)} size={56} className="-my-1" />}
      <div className="min-w-0 flex-1 space-y-1.5">
        <Heading as="h2">{peek ? peek.name : step.title}</Heading>
        <p className="max-w-3xl text-sm leading-relaxed text-fg/80">{peek ? (peek.written ? `You're reading ${peek.name}. You approve it when its turn comes.` : "The Director hasn't written this one yet.") : step.body}{clock ? <span className="tabular-nums text-muted"> · {clock}</span> : null}{clock && step.part ? <span data-film-step-part="" className="tabular-nums text-muted"> · {step.part}</span> : null}</p>
      </div>
    </div>
    {/* The glass box, open while the Director writes (owner, 2026-12-06): the pass's live record on the card itself, read
        with the planning table the page already holds. It shows nothing when no planning pass is under way. */}
    {step.phase === "working" && !peek && <DirectorLivePanel project={project} planningTable={table} fixLoop={snapshot?.state.fixLoop ?? null} variant="block" />}
    {place}
    {/* A place reads the same whether it is the one in hand or another being read (owner, 2026-12-04: "why do all the images have details but the spring has no details"). */}
    {!peek && !folds && lines}
    {/* What this version changed from the one it revised (wave 2 corr-3), word by word, under what it says. */}
    {!folds && changes}
    {!peek && !step.location && acceptAlso}
    {/* What the look means for her, before the press that draws her: one compact row, so the button stays in view. */}
    {meaning}
    {/* The buttons before the candidates (owner, 2026-11-16: the press that draws them sat under three empty frames,
        below the fold): what to press is always in view, and the candidates fill in under it. */}
    {peek ? <>
      {peek.written ? <ul aria-label={`What the Director wrote for ${peek.name}`} className="space-y-1.5 border-l-2 border-accent/40 pl-4 text-sm leading-relaxed">{filmPlacePlainLines(peek.written).map((line) => <li key={line}>{line}</li>)}</ul> : null}
      <Button variant="primary" className="h-11 px-5" onClick={() => setPeekId(null)}>Back to {current?.name}</Button>
    </> : <div className="space-y-3">{asks}<div className="flex flex-wrap items-center gap-2">{actions}</div></div>}
    {/* A place is judged by its picture: the question stays in view above its words. */}
    {!peek && step.location && <>{folds && lines}{acceptAlso}</>}
    {!peek && more}
    {addInside}
    {alsoFailed}
    {alsoReview}
    {rewordForm}
    {correction}
    {acknowledge}
    {problem}
    {nowLine}
    {gallery}
    {angleViews}
    {details && open && <div className="border-t border-line pt-3">{details}</div>}
  </Panel>;
}

/**
 * NOW (owner, 2026-11-17: "I just selected a char... why am I waiting.. what rendering? am I being asked for more
 * information?"). What of this film is on the GPU or queued for it, in plain words, and whether anything waits on the
 * artist meanwhile. Read from the asset reading only (`filmNow`); nothing here runs or stops anything.
 */
function FilmNowLine({ now }: { now: FilmNow }) {
  return <section aria-label="Running now" role="status" data-film-now="" className={cn(WELL, "space-y-1.5 px-3 py-2 text-xs")}>
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
      <DirectorAvatar state="writing" size={24} />
      <span className="text-2xs font-semibold uppercase tracking-[0.2em] text-muted">Now</span>
      <ul className="flex min-w-0 flex-wrap gap-1.5">{now.lines.map((line) => <li key={line} className="min-w-0 rounded-full bg-line/40 px-2.5 py-0.5 text-fg/90">{line}</li>)}</ul>
    </div>
    {now.free && <p className="leading-relaxed text-fg/80">{now.free}</p>}
  </section>;
}

/** The look's own picture: its first key frame with a drawn preview, found the way the Look tab finds it; else none. */
function lookPicture(project: Project, pitch: unknown, placeId?: string): string | null {
  const ref = filmLookPicture(project.storyboardBoard?.concepts ?? undefined, pitch, placeId);
  return ref ? viewUrl(ref, { width: 640 }) : null;
}

/**
 * WHAT THE LOOK MEANS FOR HER, BEFORE ANYTHING IS DRAWN (owner, 2026-11-17: "I dont even know what … am I
 * doing"). Her own photo beside the chosen look's picture (its drawn preview, or its colours when none was drawn), the
 * plain reason she is redrawn, and, when the same set has a photographic look, the way back to the Look tab to choose
 * it. That is only a navigation: the look stays as accepted until the artist chooses otherwise there.
 */
function FilmLookMeaningRow({ variant, project, artifacts, onNavigate }: { variant: DirectorAssetVariantReading; project: Project;
  artifacts: Parameters<typeof filmChosenPitch>[0]; onNavigate: (tab: ArtistStage) => void }) {
  const chosen = filmChosenPitch(artifacts);
  const own = chosen?.letter === variant.letter ? chosen : null;
  const meaning = filmLookMeaning(variant, own?.photographic ?? null);
  const picture = own ? lookPicture(project, own.pitch) : null;
  const palette = ((own?.pitch as { palette?: unknown } | undefined)?.palette as { hex?: unknown }[] | undefined ?? [])
    .flatMap((colour) => typeof colour?.hex === "string" && /^#[0-9a-f]{3,8}$/i.test(colour.hex) ? [colour.hex] : []);
  const view = ({ body: "Full Body", front: "Front", headshot: "Headshot", side: "Side", back: "Back" } as Record<string, string>)[variant.source?.view ?? ""] ?? "approved";
  return <section aria-label={`What look ${variant.letter} means for ${variant.sourceName}`} data-film-look-meaning="" className="flex flex-wrap items-center gap-3 rounded-xl border border-line/70 p-3">
    {variant.source && <figure className="w-20 shrink-0 space-y-1">
      <img src={viewUrl(variant.source.ref, { width: 320 })} alt={`${variant.sourceName}'s ${view} photo`} className="aspect-[3/4] w-full rounded-lg bg-line/30 object-cover" />
      <figcaption className="text-2xs leading-tight text-muted">{variant.sourceName} · photo, never changed</figcaption>
    </figure>}
    {variant.source && <span aria-hidden className="text-lg text-muted">→</span>}
    <figure className="w-36 shrink-0 space-y-1">
      {picture ? <img src={picture} alt={`Look ${variant.letter}'s own picture`} className="aspect-video w-full rounded-lg bg-line/30 object-cover" />
        : <div role="img" aria-label={`Look ${variant.letter}'s colours`} className="aspect-video w-full rounded-lg bg-line/30"
          style={palette.length ? { backgroundImage: `linear-gradient(135deg, ${palette.slice(0, 5).join(", ")})` } : undefined} />}
      <figcaption className="text-2xs leading-tight text-muted">Look {variant.letter} · {variant.medium}{picture ? "" : " · its colours; no preview drawn yet"}</figcaption>
    </figure>
    <div className="min-w-[14rem] flex-1 space-y-1.5 text-sm leading-relaxed">
      <p>{meaning.said}</p>
      {meaning.instead && <p className="text-fg/80">{meaning.instead.words}{" "}
        <Button variant="ghost" size="xs" onClick={() => onNavigate("look")}>See look {meaning.instead.letter} on the Look tab →</Button></p>}
    </div>
  </section>;
}

/**
 * EACH PLANNED PLACE'S VIEWS STUDIO (owner, 2026-11-18: "keep this one? what if I want them all... and maybe more?"):
 * one per place, stacked, each headed by the place's name and the Director's advice for it, its suggested draws as
 * one-press chips. A place with no library picture says why in one line. Every press is the studio's own.
 */
function FilmPlaceStudios({ rows }: { rows: readonly FilmPlaceViewsRow[] }) {
  return <div data-film-place-views="" className="space-y-4">
    {rows.map((row, index) => row.locationId
      ? <LocationViewsStudio key={row.placeKey} locationId={row.locationId} explain={index === rows.findIndex((each) => each.locationId)}
        plan={{ placeName: row.placeName, recommended: row.recommended, suggested: row.suggested, suggestions: row.suggestions, setting: row.setting ?? null, since: row.forFilmSince ?? null }} />
      : <p key={row.placeKey} data-film-place-view-note={row.placeKey} className={cn(WELL, "px-3 py-2 text-xs text-muted")}><span className="font-semibold text-fg">{row.placeName}</span> · {row.note}</p>)}
  </div>;
}

/**
 * After the views step: the same studios under one line, open, since References is where they are drawn and picked (owner,
 * 2026-12-06: folded, "why cant I go back to where all the images where"); the artist can fold them, and a drawing landing opens them.
 */
function FilmPlaceViewsLater({ rows }: { rows: readonly FilmPlaceViewsRow[] | null }) {
  const placed = (rows ?? []).filter((row) => row.locationId && !row.early);
  const drawing = filmPlaceViewsDrawing(placed);
  const [open, setOpen] = useState(true);
  /* The readings arrive after the card: a drawing still landing opens it then, and the artist's own toggle is kept. */
  useEffect(() => { if (drawing > 0) setOpen(true); }, [drawing]);
  if (!placed.length) return null;
  return <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)} data-film-place-views-later="" className="group border-t border-line pt-3">
    <summary className="focusable flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      <span aria-hidden className="inline-block text-accent transition-transform group-open:rotate-90 motion-reduce:transition-none">▸</span>
      <span className="font-semibold">Your locations&apos; views</span>
      <span className="text-xs text-muted">{placed.map((row) => `${row.placeName} · ${row.inFilm} in the film`).join(" · ")}{drawing ? ` · ${drawing} drawing` : ""}</span>
      <span className="text-xs text-accent group-open:hidden">Draw or pick more →</span>
    </summary>
    <div className="mt-3"><FilmPlaceStudios rows={placed} /></div>
  </details>;
}

/**
 * WHERE A PLACE LIVES IN THE LIBRARY (owner, 2026-11-17: the card said "The places in your film" with only Change
 * something while the choice sat in the Director's panel). The question's own candidates, each a real library record
 * with its picture, the recommended one first; or a new location, optionally inside one of the library's worlds.
 * Each press is the Director's own command; it saves the next unaccepted draft and draws nothing.
 */
function FilmLocationChooser({ location, disabled, onAction }: { location: FilmLocationStepView; disabled: boolean; onAction: (action: FilmNextAction) => void }) {
  /* An inside starts in its building's world (owner decision C, 2026-11-23): the world a passage connects it to is first, and chosen. */
  const [worldId, setWorldId] = useState(() => location.worlds.find((entry) => entry.connected)?.id ?? "");
  const world = location.worlds.find((entry) => entry.id === worldId) ?? null;
  const [first, ...others] = location.candidates.filter((candidate) => candidate.id !== location.selected?.id);
  const option = (candidate: FilmLocationStepView["candidates"][number], chosen: boolean) => <li key={candidate.id} data-film-location={candidate.id}
    className={cn("flex min-w-0 gap-3 rounded-xl bg-bg/50 p-2.5", chosen ? "ring-2 ring-good/60" : "ring-1 ring-line")}>
    {candidate.image
      // eslint-disable-next-line @next/next/no-img-element
      ? <img src={viewUrl(candidate.image, { width: 320 })} alt={`${candidate.name} in your library`} className="aspect-video w-32 shrink-0 rounded-lg bg-black object-cover" />
      : <div className="grid aspect-video w-32 shrink-0 place-items-center rounded-lg bg-line/30 p-2 text-center text-2xs text-muted">No picture yet</div>}
    <div className="min-w-0 flex-1 space-y-1">
      <p className="text-sm font-semibold">{candidate.name}{chosen ? <span className="font-normal text-good"> · chosen</span> : null}</p>
      {candidate.description && <p className="line-clamp-2 text-2xs leading-snug text-muted" title={candidate.description}>{candidate.description}</p>}
      {!chosen && location.select && <Button size="sm" variant="subtle" disabled={disabled} onClick={() => onAction(location.select!(candidate))}>Use this location</Button>}
    </div>
  </li>;
  return <section aria-label={`Where ${location.name} lives in your library`} data-film-location-choice="" className="space-y-2.5">
    {location.selected && <ul>{option(location.selected, true)}</ul>}
    {!location.selected && first && <>
      <p className="text-2xs font-semibold uppercase tracking-[0.2em] text-muted">From your library</p>
      <ul className="space-y-2">{option(first, false)}</ul>
    </>}
    {!location.selected && others.length > 0 && <details className="text-sm">
      <summary className="focusable cursor-pointer text-xs text-muted hover:text-fg">Other locations in your library · {others.length}</summary>
      <ul className="mt-2 max-h-72 space-y-2 overflow-y-auto pr-1">{others.map((candidate) => option(candidate, false))}</ul>
    </details>}
    {!location.selected && location.create && <div className="flex flex-wrap items-center gap-2 border-t border-line/70 pt-2.5">
      <Button size="sm" variant={first ? "subtle" : "primary"} disabled={disabled} onClick={() => onAction(location.create!(world))}>Make it a new location · no GPU</Button>
      {location.worlds.length > 0 && <label className="flex items-center gap-2 text-xs text-muted">inside
        <Select size="xs" aria-label={`World for the new ${location.name} location`} value={worldId} disabled={disabled} onChange={(event) => setWorldId(event.target.value)}>
          <option value="">no world</option>
          {location.worlds.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}{entry.connected ? " · where its door leads" : ""}</option>)}
        </Select>
      </label>}
      <span data-film-location-world-note="" className="text-2xs text-muted">{filmLocationWorldNote(world)}</span>
    </div>}
  </section>;
}
