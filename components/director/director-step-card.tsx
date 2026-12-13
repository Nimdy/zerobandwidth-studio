"use client";

import { projectBibleSource, projectBibleView } from "@/lib/projects/project-bible";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, PANEL_2, Spinner, Textarea } from "@/components/ui/primitives";
import { DirectionsWritingProgress } from "@/components/storyboard/direction-status";
import { PLANNING_BOARD_SIZES, type usePlanningActions } from "@/components/director/use-planning-actions";
import { directorUsesFilmPlanning, type DirectorProgram, type DirectorStep } from "@/lib/director/program";
import type { ArtistStage } from "@/lib/projects/artist-workspace-stage";
import { guidedState } from "@/lib/projects/guided-script";
import { filmShotOrderDriftLines, filmShotsFollowPlanLines } from "@/lib/projects/film-shot-order";
import { storyboardConceptIsWorld } from "@/lib/projects/storyboard-board-types";
import type { Character, Project } from "@/lib/projects/types";
import type { CharacterManagedReferenceEngine } from "@/lib/projects/character-managed-reference-recipe";
import { readAtSentence } from "@/lib/projects/world-concepts";
import { cn } from "@/lib/utils";

type Planning = ReturnType<typeof usePlanningActions>;
export type DirectorAccept = { readonly label: string; readonly run: () => Promise<void> };

const STAGE_NAME: Record<ArtistStage, string> = {
  brief: "Brief", look: "Look", references: "References", board: "Board", still: "Still", motion: "Motion", edit: "Edit",
};
const SETUP_MESSAGE_MAX_CHARS = 4_000;
const AUTO_KEY = "zb-director-autodraft";
const skipKey = (projectId: string) => `zb-director-skips:${projectId}`;
const CAST_WORDS = { none: "Nobody appears", single: "One person", ensemble: "Two together" } as const;

function readStorage(key: string): string | null {
  try { return window.localStorage.getItem(key); } catch { return null; }
}
function writeStorage(key: string, value: string) {
  try { window.localStorage.setItem(key, value); } catch { /* memory only */ }
}

/** One legacy automatic planner draft the current step wants: what it is called, and how to run it. */
interface AutoDraft {
  readonly key: string;
  readonly label: string;
  readonly run: () => Promise<string[]>;
}

const WRITING_DIRECTIONS = "Writing Direction A, B and C";

/**
 * THE DIRECTOR'S NEXT STEP, AS A CARD (#156). When a planning step is current
 * the Director drafts it on its own on the configured local brain: the setup
 * from a treatment, the treatment card, three looks, the people and places.
 * Every draft is a proposal on screen; accepting it is the artist's action.
 * Drawing (GPU) is always a button that says so. A skipped step stays skipped.
 */
/** Film guidance only navigates to the existing planning controls. It never mounts the legacy auto-draft effects. */
export function DirectorStepCard(props: Parameters<typeof LegacyDirectorStepCard>[0]) {
  return directorUsesFilmPlanning(props.project) ? <FilmDirectorStepCard {...props} /> : <LegacyDirectorStepCard {...props} />;
}
function FilmDirectorStepCard({program,stage,onNavigate,onAcceptChange}: Parameters<typeof LegacyDirectorStepCard>[0]) {
  useEffect(() => { onAcceptChange(null); }, [onAcceptChange]);
  const step = program.current;
  if (!step) return <p className="text-sm">Every step is done. Review the cut or return to any Shot.</p>;
  return <div className="space-y-2">
    <p className="text-meta uppercase tracking-wider text-muted">Next · {step.label}</p>
    {step.say.map((line,index) => <p key={index} className="text-sm leading-relaxed">{line}</p>)}
    <p className="text-sm font-medium text-accent">Review the current question in this project conversation.</p>
    {stage !== step.stage && <Button size="sm" onClick={() => onNavigate(step.stage)}>Open {STAGE_NAME[step.stage]}</Button>}
    <p className="text-xs text-muted">Answer in the conversation to review or correct the exact proposal. The stage editors remain available for detailed work. Still images and speech keep their later review.</p>
  </div>;
}

function LegacyDirectorStepCard({
  project,
  program,
  characters,
  staleSketchPanelIds,
  managedReferenceEngine,
  stage,
  planning,
  onNavigate,
  onAcceptChange,
}: {
  project: Project;
  program: DirectorProgram;
  characters: readonly Character[];
  staleSketchPanelIds: readonly string[];
  /** This machine's managed-view engine: the turnaround chip is offered only where it can run (2026-09-28). */
  managedReferenceEngine: CharacterManagedReferenceEngine;
  stage: ArtistStage;
  planning: Planning;
  onNavigate: (stage: ArtistStage) => void;
  /** The one card action a typed "yes" may run, or null when there is not exactly one. */
  onAcceptChange: (accept: DirectorAccept | null) => void;
}) {
  const step = program.current;
  const { actions, setupRecovery, styleCards, drawing } = planning;
  const [running, setRunning] = useState<{ label: string; startedAt: number } | null>(null);
  /* Where a long draft is: sections read, frames drawn. */
  const [detail, setDetail] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [notes, setNotes] = useState<readonly string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [words, setWords] = useState("");
  const [autoDraft, setAutoDraft] = useState(true);
  const [skips, setSkips] = useState<readonly string[]>([]);
  const [brainOnline, setBrainOnline] = useState<boolean | null>(null);
  const attempted = useRef(new Set<string>());
  /* The automatic draft that failed, so the artist can ask for it again; never retried on its own. */
  const [failedDraft, setFailedDraft] = useState<string | null>(null);
  const busy = running !== null;

  useEffect(() => {
    if (readStorage(AUTO_KEY) === "off") setAutoDraft(false);
    try { const saved = JSON.parse(readStorage(skipKey(project.id)) ?? "[]"); if (Array.isArray(saved)) setSkips(saved.filter((entry): entry is string => typeof entry === "string")); } catch { /* none */ }
  }, [project.id]);
  useEffect(() => {
    let live = true;
    void fetch("/api/brain/status", { cache: "no-store" })
      .then(res => res.json() as Promise<{ online?: boolean }>)
      .then(body => { if (live) setBrainOnline(body.online === true); })
      .catch(() => { if (live) setBrainOnline(false); });
    return () => { live = false; };
  }, [project.id, step?.id]);
  useEffect(() => {
    if (!running) return;
    const tick = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(tick);
  }, [running]);

  async function run(label: string, work: () => Promise<string[] | void>, draftKey: string | null = null) {
    if (busy) return;
    setRunning({ label, startedAt: Date.now() }); setNow(Date.now()); setError(null); setFailedDraft(null); setDetail(null);
    try { const said = await work(); if (said) setNotes(said); }
    catch (e) {
      /* A dropped connection is a TypeError with the browser's own words; say it plainly. */
      setError(e instanceof TypeError ? "The studio did not answer. Check the connection, then try again." : e instanceof Error ? e.message : "That did not work.");
      if (draftKey) setFailedDraft(draftKey);
    }
    finally { setRunning(null); setDetail(null); }
  }

  const board = project.storyboardBoard ?? null;
  const treatment = project.treatment?.trim() ?? "";
  const brief = project.brief?.trim() ?? "";
  const worlds = (board?.concepts ?? []).filter(storyboardConceptIsWorld);
  const lookLocked = Boolean(board?.styleConfirmedCandidate);
  const casting = (board?.casting ?? []).filter(card => card.status !== "dropped");
  const bible = projectBibleView(projectBibleSource(project), project.bible);
  const guidedStages = step ? guidedState(project, characters, { staleSketchPanelIds, managedReferenceEngine }).stages : [];
  const guided = step ? guidedStages.find(entry => entry.id === step.id) ?? null : null;
  /* A ready character's missing views matter until the stills are made, not only while casting is the step. */
  const turnarounds = (guidedStages.find(entry => entry.id === "refs")?.options ?? []).filter(option => option.id.startsWith("turnaround:make:"));
  const pending = setupRecovery.pending?.proposal ?? null;

  /* What the current step drafts on its own, in order; the first not yet done runs. */
  const autoDrafts: AutoDraft[] = [];
  if (step?.id === "brief" && !brief && treatment && !pending) {
    autoDrafts.push({ key: "brief:setup", label: "Reading your treatment for the piece's setup", run: async () => {
      const reading = readAtSentence(treatment, SETUP_MESSAGE_MAX_CHARS);
      const outcome = await actions.proposeSetup(reading.words);
      return [
        ...(reading.read.readChars < reading.read.totalChars ? [`I read ${reading.read.readChars.toLocaleString("en-US")} of ${reading.read.totalChars.toLocaleString("en-US")} characters of the treatment for this.`] : []),
        ...(outcome.note ? [outcome.note] : []),
        ...(outcome.offered ? [] : ["The setup changed while I read it; draft again."]),
      ];
    } });
  }
  /*
   * DIRECTION A / B / C (#167): the Director reads the whole manifest, then
   * writes the three directions, on its own through the legacy planner. Drawing the frames
   * and choosing one are the artist's buttons.
   */
  if (step?.id === "style" && !lookLocked) {
    if (bible.total > 0 && !bible.complete) {
      autoDrafts.push({ key: "style:bible", label: "Reading your manifest, section by section", run: async () => {
        setDetail(`${bible.read} of ${bible.total} sections read`);
        const read = await actions.readBible((done, total) => setDetail(`${done} of ${total} sections read`));
        return [`I read ${read.read} of ${read.total} sections of your manifest.`];
      } });
    } else if (bible.complete && !board?.directions) {
      autoDrafts.push({ key: "style:directions", label: WRITING_DIRECTIONS, run: async () => {
        const written = await actions.writeDirections();
        return [`${written.directions.options.map(option => `${option.letter}: ${option.title}`).join(" · ")}. Draw their frames on Look, then choose one.`];
      } });
    }
  }
  if (step?.id === "refs" && project.castPolicy !== "none" && lookLocked && (treatment || brief) && casting.length === 0) {
    autoDrafts.push({ key: "refs:casting", label: "Reading who and where the piece needs", run: async () => {
      const result = await actions.proposeCasting();
      return [`${result.people === 1 ? "One person" : `${result.people} people`} and ${result.places === 1 ? "one place" : `${result.places} places`} proposed on References.`];
    } });
  }
  if (step?.id === "shots" && (board?.panels.length ?? 0) === 0 && treatment && !board?.treatmentCard) {
    autoDrafts.push({ key: "shots:card", label: "Reading the treatment back as a card", run: async () => {
      const card = await actions.writeTreatmentCard();
      return card ? [card.logline] : ["I could not read the treatment into a card just now."];
    } });
  }
  const stepSkipped = step ? skips.includes(step.id) : false;
  const nextDraft = autoDrafts[0] ?? null;

  useEffect(() => {
    if (!nextDraft || !autoDraft || stepSkipped || brainOnline !== true || busy) return;
    const key = `${project.id}:${nextDraft.key}`;
    if (attempted.current.has(key)) return;
    attempted.current.add(key);
    void run(nextDraft.label, nextDraft.run, key);
    // `run` and `nextDraft.run` are recreated every render; the key decides.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nextDraft?.key, autoDraft, stepSkipped, brainOnline, busy, project.id]);

  /* The single legacy planning accept a typed yes may run. */
  const singleWorld = step?.id === "style" && !lookLocked && worlds.length === 1 && !styleCards ? worlds[0] : null;
  const singlePick = step?.id === "style" && !lookLocked && styleCards?.picks.length === 1 ? styleCards.picks[0] : null;
  const accept: DirectorAccept | null = step?.id === "brief" && pending
    ? { label: "Use this setup", run: () => run("Writing the setup", async () => { await actions.useSetup(pending); return ["The setup is on the project."]; }) }
    : singleWorld
      ? { label: `Use ${singleWorld.title} as the look`, run: () => run("Locking the look", async () => { const locked = await actions.lockConcept(singleWorld); return [`${locked.title} is the project look.`]; }) }
      : singlePick
        ? { label: `Use ${singlePick.name} as the look`, run: () => run("Locking the look", async () => { await actions.lockStyle(singlePick); return [`${singlePick.name} is the project look.`]; }) }
        : null;
  const acceptLabel = accept?.label ?? null;
  const acceptRef = useRef(accept);
  acceptRef.current = accept;
  useEffect(() => {
    onAcceptChange(acceptLabel ? { label: acceptLabel, run: () => acceptRef.current?.run() ?? Promise.resolve() } : null);
  }, [acceptLabel, onAcceptChange]);

  function toggleAutoDraft() {
    const next = !autoDraft;
    setAutoDraft(next);
    writeStorage(AUTO_KEY, next ? "on" : "off");
  }
  function setSkipped(stepId: string, skipped: boolean) {
    const next = skipped ? [...new Set([...skips, stepId])] : skips.filter(entry => entry !== stepId);
    setSkips(next);
    writeStorage(skipKey(project.id), JSON.stringify(next));
  }

  if (!step) return <p className="text-sm">Every step is done. Watch the cut, or go back to any Shot.</p>;
  const open = (target: ArtistStage) => stage === target ? null : <Button size="sm" onClick={() => onNavigate(target)}>Open {STAGE_NAME[target]}</Button>;
  const elapsed = running ? Math.max(0, Math.round((now - running.startedAt) / 1000)) : 0;

  return <div className="space-y-2">
    <p className="text-meta uppercase tracking-wider text-muted">Next · {step.label}{step.of ? ` · ${step.of.done}/${step.of.total}` : ""}</p>
    {step.say.map((line, index) => <p key={index} className="text-sm leading-relaxed">{line}</p>)}
    <p className="text-sm font-medium text-accent">{step.ask}</p>

    {running && running.label !== WRITING_DIRECTIONS && <p role="status" className="flex items-center gap-2 text-xs text-muted"><Spinner /> {running.label}{detail ? ` · ${detail}` : ""} · {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, "0")}</p>}
    {step.id === "style" && <DirectionsWritingProgress projectId={project.id} asked={running?.label === WRITING_DIRECTIONS} watch={bible.complete && !lookLocked} onFinished={() => void actions.refreshBoard()} />}
    {notes.length > 0 && !running && <div className={cn(PANEL_2, "space-y-1 p-2 text-xs")}>{notes.map((line, index) => <p key={index}>{line}</p>)}</div>}
    {error && <p role="alert" className="text-xs text-danger">{error}</p>}
    {failedDraft && nextDraft && failedDraft === `${project.id}:${nextDraft.key}` && !busy && <Button size="sm" onClick={() => void run(nextDraft.label, nextDraft.run, failedDraft)}>Draft again</Button>}
    {brainOnline === false && autoDrafts.length > 0 && <p className="text-xs text-warm">The Director&apos;s brain is offline, so drafts wait. You can do this step by hand in {STAGE_NAME[step.stage]}.</p>}
    {stepSkipped && <p className="text-xs text-muted">You skipped the Director&apos;s drafts for this step. <button type="button" className="focusable text-accent underline" onClick={() => setSkipped(step.id, false)}>Draft anyway</button></p>}

    <StepActions step={step} project={project} planning={planning} guidedOptions={guided?.options ?? []} turnarounds={turnarounds} busy={busy} run={run} setDetail={setDetail}
      words={words} setWords={setWords} worlds={worlds.length} worldsUndrawn={worlds.filter(concept => !concept.art && concept.artRunId === null && !drawing.includes(concept.id)).length}
      lookLocked={lookLocked} proposals={casting.filter(card => !card.officialId).length} open={open} />

    <div className="flex flex-wrap items-center gap-3 pt-1 text-meta text-muted">
      {accept && <span>Type <span className="text-fg">yes</span> to {accept.label.charAt(0).toLowerCase() + accept.label.slice(1)}.</span>}
      {autoDrafts.length > 0 && !stepSkipped && <button type="button" className="focusable underline" onClick={() => setSkipped(step.id, true)}>Skip the Director&apos;s drafts here</button>}
      <button type="button" aria-pressed={autoDraft} className="focusable underline" onClick={toggleAutoDraft}>{autoDraft ? "Drafting automatically" : "Drafting only when asked"}</button>
    </div>
  </div>;
}

function StepActions({ step, project, planning, guidedOptions, turnarounds, busy, run, setDetail, words, setWords, worlds, worldsUndrawn, lookLocked, proposals, open }: {
  step: DirectorStep;
  project: Project;
  planning: Planning;
  guidedOptions: readonly { id: string; label: string; hint: string }[];
  turnarounds: readonly { id: string; label: string; hint: string }[];
  busy: boolean;
  run: (label: string, work: () => Promise<string[] | void>) => Promise<void>;
  setDetail: (detail: string | null) => void;
  words: string;
  setWords: (value: string) => void;
  worlds: number;
  worldsUndrawn: number;
  lookLocked: boolean;
  proposals: number;
  open: (stage: ArtistStage) => ReactNode;
}) {
  const { actions, setupRecovery } = planning;
  const pending = setupRecovery.pending?.proposal ?? null;
  const turnaroundButtons = turnarounds.map(option => <Button key={option.id} size="sm" variant="warm" disabled={busy} title={option.hint}
    onClick={() => void run("Starting the views", async () => {
      const result = await actions.makeTurnaround(option.id.slice("turnaround:make:".length));
      return [result.outcome === "complete" ? "Every view is already made." : result.queued.length > 0 ? `Queued: ${result.queued.map(entry => entry.view).join(", ")}. Review each in the character studio.` : "Nothing could be started yet.", ...result.waiting.slice(0, 3).map(entry => `${entry.view} waits: ${entry.reason}`)];
    })}>{option.label} · GPU</Button>);
  switch (step.id) {
    case "song":
      return <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={busy || project.kind !== "visual"} onClick={() => void run("Saving", async () => { await actions.setKind("music-video"); return ["A music video. Attach the song in Brief and its length is the piece's."]; })}>It is a music video</Button>
        <Button size="sm" disabled={busy || project.kind === "visual"} onClick={() => void run("Saving", async () => { await actions.setKind("visual"); return ["A visual piece. Set its length in Brief."]; })}>It is a visual piece</Button>
        {open("brief")}
      </div>;
    case "brief":
      return <div className="space-y-2">
        {pending ? <div className="space-y-1.5 rounded-lg border border-accent/40 p-2.5 text-xs" aria-label="Proposed setup">
          <p><span className="text-muted">Name</span> {pending.name}</p>
          <p><span className="text-muted">Who appears</span> {CAST_WORDS[pending.castPolicy]}</p>
          {pending.targetSeconds > 0 && <p><span className="text-muted">Length</span> {Math.round(pending.targetSeconds)}s</p>}
          <p className="max-h-32 overflow-y-auto whitespace-pre-wrap"><span className="text-muted">Brief</span> {pending.brief}</p>
          {pending.reading && <p className="text-muted">{pending.reading}</p>}
          {pending.question && <p className="text-accent">{pending.question}</p>}
          <div className="flex gap-2 pt-1">
            <Button size="sm" variant="primary" disabled={busy} onClick={() => void run("Writing the setup", async () => { await actions.useSetup(pending); return ["The setup is on the project."]; })}>Use this</Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setupRecovery.clearProposal(pending)}>Discard</Button>
          </div>
        </div> : null}
        <Textarea aria-label="Tell the Director the piece" rows={3} value={setupRecovery.reply} disabled={busy} onChange={event => setupRecovery.setReply(event.target.value)}
          placeholder={pending ? "Change something: say what is different." : "Tell me the piece: what it is, who is in it, where, how it moves."} className="text-xs" />
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={busy || !setupRecovery.reply.trim()} onClick={() => void run("Reading your words", async () => {
            const outcome = await actions.proposeSetup(setupRecovery.reply);
            if (outcome.offered) setupRecovery.setReply("");
            return [...(outcome.note ? [outcome.note] : []), ...(outcome.offered ? [] : ["The setup changed while I read it; draft again."])];
          })}>{pending ? "Draft again with this" : "Draft the setup"}</Button>
          {open("brief")}
        </div>
      </div>;
    case "style": {
      const directions = project.storyboardBoard?.directions ?? null;
      const byId = new Map((directions?.options ?? []).map(option => [option.id, option]));
      return <div className="space-y-2">
        {directions && <ul className="space-y-1 text-xs">{directions.options.map(option => <li key={option.id}>
          <span className="font-medium">{option.letter} · {option.title}</span> <span className="text-muted">({option.structure.name})</span> {option.logline}
        </li>)}</ul>}
        {guidedOptions.some(option => option.id === "directions:write") && <Textarea aria-label="A note for the directions" rows={2} value={words} disabled={busy} onChange={event => setWords(event.target.value)} placeholder="Optional: what to keep, what to change, or two to combine." className="text-xs" />}
        <div className="flex flex-wrap gap-2">
          {guidedOptions.map(option => {
            if (option.id === "bible:read") return <Button key={option.id} size="sm" disabled={busy} title={option.hint}
              onClick={() => void run("Reading your manifest", async () => { const read = await actions.readBible((done, total) => setDetail(`${done} of ${total} sections read`)); return [`I read ${read.read} of ${read.total} sections of your manifest.`]; })}>{option.label}</Button>;
            if (option.id === "directions:write") return <Button key={option.id} size="sm" disabled={busy} title={option.hint}
              onClick={() => void run(WRITING_DIRECTIONS, async () => { const written = await actions.writeDirections(words); setWords(""); return [`${written.directions.options.map(entry => `${entry.letter}: ${entry.title}`).join(" · ")}.`]; })}>{option.label}</Button>;
            if (option.id.startsWith("directions:draw:")) {
              const target = byId.get(option.id.slice("directions:draw:".length));
              return target ? <Button key={option.id} size="sm" variant="warm" disabled={busy} title={option.hint}
                onClick={() => void run(`Drawing ${target.letter}'s key frames`, async () => { const result = await actions.drawDirection(target.id, {}, (settled, total) => setDetail(`${settled} of ${total} frames settled`)); return [`${result.total - result.failures.length} of ${result.total} frames drawn on Look.`, ...result.failures]; })}>{option.label} · GPU</Button> : null;
            }
            if (option.id.startsWith("directions:choose:")) {
              const target = byId.get(option.id.slice("directions:choose:".length));
              return target ? <Button key={option.id} size="sm" variant="primary" disabled={busy} title={option.hint}
                onClick={() => void run(`Choosing ${target.letter}`, async () => { await actions.chooseDirection(target.id); return [`Direction ${target.letter}, ${target.title}, is the piece's direction.`]; })}>{option.label}</Button> : null;
            }
            return null;
          })}
          {open("look")}
        </div>
      </div>;
    }
    case "refs": {
      /* The first card still being designed (#169): the artist can talk it through and draw it from here too; the whole card is on References. */
      const designing = (project.storyboardBoard?.casting ?? []).find(card => card.status !== "dropped" && card.officialId === null) ?? null;
      return <div className="space-y-2">
        {proposals > 0 && <p className="text-xs text-muted">{proposals === 1 ? "One card is" : `${proposals} cards are`} being designed on References: tell me what each should be, draw three candidates (GPU), and use the one you like.</p>}
        {designing && <>
          <Textarea aria-label={`Tell the Director about ${designing.name}`} rows={2} value={words} disabled={busy} onChange={event => setWords(event.target.value)}
            placeholder={designing.kind === "character" ? `What should ${designing.name} look like? Human, cartoon, animal, creature, light… anything.` : `What should ${designing.name} be like?`} className="text-xs" />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={busy || !words.trim()} onClick={() => void run(`Rewriting ${designing.name}`, async () => {
              const result = await actions.talkToCard(designing.id, words);
              setWords("");
              return [result.reply, ...result.dropped.map(drop => `${drop.what}: ${drop.reason}`)];
            })}>Tell the Director about {designing.name}</Button>
            <Button size="sm" variant="warm" disabled={busy} title="Three candidates from the card's words in the direction's look, one Run each; they appear on References."
              onClick={() => void run(`Drawing ${designing.name}'s candidates`, async () => {
                const result = await actions.drawCandidates(designing.id, {}, (settled, total) => setDetail(`${settled} of ${total} candidates settled`));
                return [result.total === 0 ? "Every candidate is already drawn." : `${result.total - result.failures.length} of ${result.total} candidates drawn on References. Use the one you like there.`, ...result.failures];
              })}>Draw three of {designing.name} · GPU</Button>
          </div>
        </>}
        <div className="flex flex-wrap gap-2">
          {project.castPolicy === "none"
            ? <Button size="sm" disabled={busy} onClick={() => void run("Saving", async () => { await actions.setCastPolicy("single"); return ["Someone appears. Bring them in on References."]; })}>Someone does appear</Button>
            : <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run("Saving", async () => { await actions.setCastPolicy("none"); return ["Nobody appears; no people to reference."]; })}>Nobody appears</Button>}
          {lookLocked && <Button size="sm" disabled={busy} onClick={() => void run("Reading who and where the piece needs", async () => { const result = await actions.proposeCasting(); return [`${result.people} people and ${result.places} places proposed on References.`]; })}>Propose people and places</Button>}
          {turnaroundButtons}
          {open("references")}
        </div>
      </div>;
    }
    case "shots":
      return <div className="space-y-2">
        {(project.storyboardBoard?.panels.length ?? 0) === 0 ? <>
          <Textarea aria-label="Guidance for the board" rows={2} value={words} disabled={busy} onChange={event => setWords(event.target.value)} placeholder="Anything the board should know that the brief does not say (optional)." className="text-xs" />
          <div className="flex flex-wrap gap-2">
            {Object.entries(PLANNING_BOARD_SIZES).map(([id, size]) => <Button key={id} size="sm" disabled={busy} onClick={() => void run("Writing the board", async () => {
              const { result, reading } = await actions.writeBoard(size, words);
              setWords("");
              return [`${result.panels.length} panels written across ${size.sceneCount} scenes.`, ...(reading && reading.read.readChars < reading.read.totalChars ? [`The writers read ${reading.read.readChars.toLocaleString("en-US")} of ${reading.read.totalChars.toLocaleString("en-US")} characters of the treatment.`] : []), ...result.notes.slice(0, 2), "Draw them on Board, then read the sheet."];
            })}>Write {size.sceneCount} scenes × {size.panelsPerScene}</Button>)}
            {open("board")}
          </div>
        </> : <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={busy} title="The DP reads every scene and proposes motion and camera changes; nothing changes until you apply some on Board."
            onClick={() => void run("The DP is reading the shots", async () => {
              const result = await actions.previewDp();
              return [result.changes.length === 0 ? `The DP read ${result.read} panels and would change nothing.` : `The DP proposes changes to ${result.changes.length} of ${result.read} panels on Board. Tick the ones to keep and apply them.`, ...result.notes.slice(0, 2)];
            })}>Have the DP read the shots</Button>
          {guidedOptions.filter(option => option.id === "hues:revise").map(option => <Button key={option.id} size="sm" disabled={busy} title={option.hint}
            onClick={() => void run("The reviser is reading the panels", async () => {
              const result = await actions.previewHues();
              return [result.changes.length === 0 ? "No panel's words need a colour taken out." : `The reviser proposes words without a colour for ${result.changes.length} panels on Board. Tick the ones to keep and apply them.`, ...result.notes.slice(0, 2)];
            })}>{option.label}</Button>)}
          {guidedOptions.filter(option => option.id === "negations:revise").map(option => <Button key={option.id} size="sm" disabled={busy} title={option.hint}
            onClick={() => void run("The reviser is reading what the words say is missing", async () => {
              const result = await actions.previewNegations();
              const panels = result.changes.length;
              const look = result.styleChanges.length;
              if (panels === 0 && look === 0) return ["Nothing says what is not there."];
              const lines: string[] = [];
              if (panels > 0) lines.push(`The reviser proposes positive words for ${panels === 1 ? "one field" : `${panels} fields`} on Board. Tick the ones to keep and apply them.`);
              /* The look has no apply path on purpose, so it is READ OUT rather than ticked: one negation there reaches every shot, and the artist changes it in the style editor. */
              for (const change of result.styleChanges) {
                lines.push(`The board's ${change.fieldLabel} says ${change.negations.slice(0, 2).join(", ")}. It reaches every shot. Suggested: ${change.after}`);
              }
              return [...lines, ...result.notes.slice(0, 2)];
            })}>{option.label}</Button>)}
          {open("board")}
        </div>}
      </div>;
    case "stills":
    case "motion": {
      const refresh = guidedOptions.find(option => option.id === "shots:refresh");
      return <div className="flex flex-wrap gap-2">
        {step.id === "stills" && turnaroundButtons}
        {refresh && <Button size="sm" disabled={busy} title={refresh.hint} onClick={() => void run("Refreshing Shots from the board", async () => {
          const result = await actions.refreshShots();
          return [result.refreshed.length === 0 ? "Every Shot already follows its panel." : `${result.refreshed.length} Shots follow the board again.`, ...result.refused.map(entry => `${entry.label} ${entry.reason}.`), ...(result.follow ? filmShotsFollowPlanLines(result.follow, !!result.orderProposal) : filmShotOrderDriftLines(result.order))];
        })}>{refresh.label}</Button>}
        {open(step.stage)}
      </div>;
    }
    default:
      return <div className="flex flex-wrap gap-2">{open(step.stage)}</div>;
  }
}
