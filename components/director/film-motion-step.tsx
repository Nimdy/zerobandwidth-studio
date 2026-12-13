"use client";
import { useEffect, useRef, useState } from "react";
import { Button, Heading, Panel, Spinner, WELL } from "@/components/ui/primitives";
import { FilmStartsFromSwitch, FilmStepHead } from "@/components/director/film-still-step";
import { useFilmWaitingClips } from "@/components/director/use-film-waiting-clips";
import { listenZoomActions, zoomPictureProps, type ZoomPicture } from "@/lib/ui/zoom-picture";
import { currentFilmStillPeopleCheck, filmStillPeopleFrameMark, type FilmStillPeopleCheck } from "@/lib/projects/film-still-people";
import { FilmStillPeopleNote } from "@/components/director/film-still-people-note";
import { shotProductionState } from "@/components/production/production-kit";
import { ShotExtendTake } from "@/components/shot-extend-take";
import { ShotRetakeTake } from "@/components/shot-retake-take";
import { TakeWeightsBadge } from "@/components/take-weights-badge";
import { shotStartsFrom } from "@/lib/continuity/plan";
import { fetchProject, renderAllShots, renderStage, viewUrl } from "@/lib/api-client";
import { filmMotionStep, filmMotionWords, type FilmMotionWords } from "@/lib/director/film-motion-step";
import { renderQueueClipLane, shotHasClipInput, shotRenderInFlight } from "@/lib/projects/render-queue-order";
import { directorOwnedShotFields } from "@/lib/projects/planning/director-motion";
import { filmShotAdapterLine } from "@/lib/projects/film-adapter-lane";
import { filmClipRenderLine, filmClipsRenderLine } from "@/lib/projects/film-render-time";
import type { ArtistStage } from "@/lib/projects/artist-workspace-stage";
import type { ComfyRef, Project, Shot } from "@/lib/projects/types";
import { shotNumberLabel, shotNumbers } from "@/lib/projects/shot-number";
import { cn } from "@/lib/utils";

const failure = (cause: unknown) => cause instanceof Error ? cause.message : "The request failed.";
const GPU = "1 clip on the GPU";

/** The exact words a clip binds, then each measured mark on them with its reason, or what the clip route refuses. */
function MotionWords({ words }: { words: FilmMotionWords }) {
  return <div className="min-w-0 space-y-2">
    <p className="text-2xs font-semibold uppercase tracking-wider text-muted">The words it moves from</p>
    <p data-film-motion-words="" className={cn(WELL, "max-h-40 overflow-y-auto whitespace-pre-wrap px-3 py-2 text-sm leading-relaxed text-fg/90")}>{words.text.trim() || "No words yet."}</p>
    {/* The trained adapter this clip renders with (#181 Phase 9): named beside the words whose subject is its trigger. */}
    {words.adapter && <p data-film-motion-adapter={words.adapter.sha256} className="text-xs leading-relaxed text-fg/80">
      Renders with {filmShotAdapterLine(words.adapter)}. &ldquo;{words.adapter.trigger}&rdquo; is the subject of these words.
    </p>}
    {words.refused && <p role="alert" className="text-sm text-warm">{words.refused}</p>}
    {words.warnings.length > 0 && <ul aria-label="What to read in these words" className="space-y-1 border-l-2 border-warm/40 pl-3 text-sm leading-relaxed text-warm">
      {words.warnings.map(warning => <li key={warning.code} data-motion-warning={warning.code}>&ldquo;{warning.match}&rdquo;: {warning.why}</li>)}
    </ul>}
  </div>;
}

/**
 * THE DIRECTOR'S MOTION STEP, ON THE STAGE (owner, 2026-11-18, on a 17-shot film: a new user was lost on Still until the
 * Director led it, and Motion still opened on a form). Reworked as Still was (owner, 2026-12-07, of Motion, paraphrased: a new user
 * who knows nothing yet scrolls through options for ages, unsure what to do): one line for what the
 * film's clips are doing, a sheet of every shot (its still, its clip once it lands, what is happening to it), then the open
 * shot large, its clip playing or its still, beside the exact words its clip binds (`filmMotionWords`) and the one press it
 * needs (`filmMotionStep`), which renders one clip through the clip route the shot's own Animate sends. Motion has no accept
 * of its own, so nothing is accepted: the clip binds the shot's saved words. The shot's own Motion room (method, length,
 * words, every dial) waits under the stage's closed "By hand" fold, opened by "Change it by hand".
 */
export function FilmMotionStep({ project, selectedShotId, onSelectShot, onProjectUpdated, onOpenStage, stillPeople }: {
  /** What the picture reader counted in each shot's current still, when read: a clip animates what the still shows. */
  stillPeople?: Readonly<Record<string, FilmStillPeopleCheck>>;
  project: Project;
  selectedShotId: string | null;
  onSelectShot: (shotId: string) => void;
  onProjectUpdated: (project: Project) => void;
  onOpenStage: (stage: ArtistStage, shotId?: string) => void;
}) {
  const step = filmMotionStep(project, selectedShotId);
  const shot = step ? project.shots.find(row => row.id === step.shot.id) ?? null : null;
  /* Every Shot's number as every surface shows it (`shotNumber`), never its stored order key. */
  const numbers = shotNumbers(project.shots);
  const [busy, setBusy] = useState(false);
  /* The remaining shots as they were when Review all was pressed: they stay the batch while it queues them. */
  const [batch, setBatch] = useState<readonly Shot[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<{ readonly shotId: string; readonly message: string } | null>(null);
  const waits = useFilmWaitingClips(project, onProjectUpdated);
  /* A press in the picture viewer, on any of the film's stills here (`motionZoom`). */
  const heard = useRef<(action: string, key: string) => void>(() => undefined);
  useEffect(() => { heard.current = zoomAction; });
  useEffect(() => listenZoomActions((action, key) => heard.current(action, key)), []);
  if (!step || !shot) return null;
  const words = filmMotionWords(project, shot);
  /*
   * A FILM SHOT'S MOTION WORDS ARE ITS BOARD PANEL'S (the shot route refuses a direct edit with 409, "planned by the
   * Director from its board panel"), so its words are changed on the panel, on Board, and come back with the shots'
   * refresh. The words-hash half of "a person edited this panel" needs node:crypto and is not read here: a panel edited
   * by hand without the store's mark still keeps its words on Board, so Board is still where they change.
   */
  const fromBoard = directorOwnedShotFields({ shot, panels: project.storyboardBoard?.panels ?? [], patch: { motionPrompt: "" }, artistEdited: () => false }).length > 0;
  const ordered = [...project.shots].sort((a, b) => a.index - b.index);
  const remaining = ordered.filter(row => !row.clip && !shotRenderInFlight(row));
  const inFlight = ordered.filter(row => shotRenderInFlight(row) && row.stage === "clip").length;

  async function render(target: Shot | null = shot) {
    if (busy || !target) return;
    setBusy(true); setError(null);
    try {
      const queued = await renderStage(project.id, target.id, "clip", false, renderQueueClipLane(target));
      let latest: Project;
      try {
        latest = await fetchProject(project.id);
      } catch {
        /* The clip is queued either way; the deck's watch reads the project again while anything renders. */
        latest = { ...project, shots: project.shots.map((row): Shot => row.id === target.id ? { ...row, stage: "clip", status: "queued", promptId: queued.promptId, error: null } : row) };
      }
      onProjectUpdated(latest);
    } catch (cause) {
      setError({ shotId: target.id, message: failure(cause) });
    } finally {
      setBusy(false);
    }
  }
  /* The shot's own motion words box, in its Motion room under the stage's "By hand" fold: open it first. */
  function editWords() {
    if (fromBoard) { onOpenStage("board"); return; }
    const fold = document.querySelector<HTMLDetailsElement>("details[data-motion-hand-controls]");
    if (fold) fold.open = true;
    /* The room keeps its words on its first tab: choose it, and reach the box once it shows. */
    document.querySelector<HTMLButtonElement>('button[data-motion-tab="words"]')?.click();
    setTimeout(() => {
      const box = document.querySelector<HTMLTextAreaElement>("textarea[data-motion-words]");
      (box ?? fold)?.scrollIntoView({ behavior: "smooth", block: box ? "center" : "start" });
      box?.focus({ preventScroll: true });
    }, 0);
  }
  /* The whole Motion room (method, length, every dial), for any shot: open the fold and bring it into view. */
  function byHand() {
    const fold = document.querySelector<HTMLDetailsElement>("details[data-motion-hand-controls]");
    if (fold) { fold.open = true; fold.scrollIntoView({ behavior: "smooth", block: "start" }); }
  }
  /* What the picture viewer's buttons do, for whichever shot it was showing. */
  function zoomAction(action: string, key: string) {
    const target = project.shots.find(row => row.id === key);
    if (!target) return;
    if (action === "render") { onSelectShot(key); void render(target); }
    else if (action === "by-hand") { onSelectShot(key); window.setTimeout(byHand, 150); }
    else if (action === "still") onOpenStage("still", key);
  }

  const reading = step.kind === "words" || step.kind === "render";
  const actions = reading ? <>
      <Button variant="primary" disabled={busy || !!words.refused} onClick={() => void render()}>{busy ? <Spinner /> : null} Use these words and render it · {GPU}</Button>
      <Button variant="subtle" disabled={busy} onClick={editWords}
        title={fromBoard ? "These words come from the shot's board panel: change them there, then refresh the shots from the board." : undefined}>{fromBoard ? "Change the words on its board panel" : "Change the words myself"}</Button>
    </>
    : step.kind === "waits" && step.startsFrom ? <>
      {waits.waiting.has(shot.id)
        ? <span role="status" data-film-motion-waiting="" className="text-sm text-accent">{`Renders as soon as Shot ${step.startsFrom.number}'s clip lands.`}</span>
        : <Button variant="primary" onClick={() => waits.add([shot.id])}>{`Render it as soon as Shot ${step.startsFrom.number}'s clip lands · ${GPU}`}</Button>}
      <Button variant="subtle" onClick={() => onSelectShot(step.startsFrom!.id)}>Go to Shot {step.startsFrom.number}</Button>
    </>
    : step.kind === "still" ? <Button variant="primary" onClick={() => onOpenStage("still")}>Open Still</Button>
    : step.kind === "rendered" ? <>
      {step.next && <Button variant="primary" onClick={() => onSelectShot(step.next!.id)}>Next: shot {step.next.number} · {step.next.label}</Button>}
      <Button variant="subtle" disabled={busy || !!words.refused} onClick={() => void render()}>{busy ? <Spinner /> : null} Render it again · {GPU}</Button>
    </>
    /* Every clip rendered: the sheet above offers Edit; the open shot offers its own render again. */
    : step.kind === "done" ? <Button variant="subtle" disabled={busy || !!words.refused} onClick={() => void render()}>{busy ? <Spinner /> : null} Render it again · {GPU}</Button>
    : step.next ? <Button variant="subtle" onClick={() => onSelectShot(step.next!.id)}>Read shot {step.next.number} meanwhile</Button> : null;

  /* THE FILM'S CLIPS, IN ONE LINE: what the whole film's motion is doing now, said once above the sheet of shots. */
  const sheet = inFlight > 0
    ? { title: `Rendering your clips · ${step.rendered} of ${step.total} done`, live: true,
      body: `${inFlight} on the GPU, one at a time. Each lands in its frame below as soon as it is rendered; click a frame to watch it.` }
    : remaining.length === 0
      ? { title: `All ${step.total} clips are rendered`, live: false,
        body: "Click each frame to watch its clip, and render any again that is not right. Then Edit puts them in order as the film." }
      : { title: step.rendered === 0 ? `Turn your ${step.total} stills into clips` : `${remaining.length} clip${remaining.length === 1 ? "" : "s"} left to render`, live: false,
        body: "Each clip moves its still the way the Director wrote. Review all to read every shot's words and render them with one press, or click a frame to take one shot at a time." };
  const from = step.startsFrom ? project.shots.find(row => row.id === step.startsFrom!.id) ?? null : null;
  const still = step.startsFrom ? null : shot.keyframe;
  const state = shotProductionState(shot);
  const title = step.kind === "done" || step.kind === "rendered" ? `Shot ${step.shot.number} · ${shot.label}` : step.title;

  return <div data-film-motion="" className="space-y-4">
    {/* THE SHEET LEADS: every shot of the film, its clip as it lands; the line above says what is happening. */}
    <Panel as="section" tone="selected" aria-label="Your next step" data-film-motion-step={step.kind}
      className="relative isolate space-y-4 overflow-hidden p-5 shadow-[0_24px_60px_-34px_var(--color-accent)] sm:p-6">
      <FilmStepHead tab={step.kind === "done" ? "edit" : "motion"} tally={`${step.rendered} of ${step.total} rendered`} />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0 max-w-3xl space-y-1.5">
          <Heading as="h2" className="flex items-center gap-2">{sheet.live && <span className="text-accent"><Spinner /></span>}{sheet.title}</Heading>
          <p className="text-sm leading-relaxed text-fg/80">{sheet.body}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {remaining.length > 1 && !batch && <Button variant={inFlight ? "subtle" : "primary"} disabled={busy} onClick={() => { setNote(null); setBatch(remaining); }}>Review all {remaining.length} remaining clips</Button>}
          {remaining.length === 0 && !inFlight && <Button variant="primary" onClick={() => onOpenStage("edit")}>Open Edit</Button>}
        </div>
      </div>
      {note && <p role="status" className="text-sm text-fg/85">{note}</p>}
      {waits.note && <p role="status" className="text-sm text-fg/85">{waits.note}</p>}
      {batch
        ? <FilmMotionBatch project={project} shots={batch} onClose={() => setBatch(null)} onDone={summary => { setNote(summary); setBatch(null); }} onProjectUpdated={onProjectUpdated} onWait={waits.add} />
        : <ol aria-label="Every shot of the film" className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-6">
          {ordered.map(row => <MotionFrame key={row.id} shot={row} numbers={numbers} from={shotStartsFrom(project, row)} waiting={waits.waiting?.has(row.id) ?? false} people={row.clip ? null : filmStillPeopleFrameMark(stillPeople, row)}
            selected={row.id === shot.id} onChoose={() => onSelectShot(row.id)} />)}
        </ol>}
    </Panel>

    {/* THE OPEN SHOT, LARGE: its clip playing (or its still) beside the words it moves from and the one press it needs. */}
    <Panel as="section" aria-label={`Shot ${step.shot.number}`} data-film-motion-shot={shot.id} className="grid gap-5 p-5 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
      <figure className="relative min-w-0 overflow-hidden rounded-xl bg-black">
        {shot.clip
          ? <video key={viewUrl(shot.clip)} data-film-motion-clip="" src={viewUrl(shot.clip)} poster={still ? viewUrl(still, { width: 1280 }) : undefined} controls loop playsInline preload="metadata" className="aspect-video w-full bg-black object-contain" />
          : still ? <img {...zoomPictureProps(motionZoom(shot, step.shot.number, still, words))} src={viewUrl(still, { width: 1280 })} alt={`Shot ${step.shot.number}'s still`}
            title="Open it large, with what you can do with it" className="aspect-video w-full cursor-zoom-in object-cover" />
          : from?.keyframe ? <img src={viewUrl(from.keyframe, { width: 1280 })} alt="" className="aspect-video w-full object-cover opacity-40 saturate-50" />
          : <div className="aspect-video w-full bg-linear-to-br from-panel-2 to-bg" />}
        {state.live && <span aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden"><span className="zb-prod-scan absolute inset-y-0 -left-1/2 w-1/2 bg-linear-to-r from-transparent via-accent/30 to-transparent" /></span>}
        {!shot.clip && (state.live || !still) && <figcaption className="pointer-events-none absolute inset-0 grid place-items-center p-4 text-center text-sm font-medium text-fg drop-shadow">
          {state.live ? <span className="flex items-center gap-2"><Spinner /> {state.label === "Queued" ? "Queued: rendered after the ones before it" : step.kind === "still" ? "Drawing its still…" : "Rendering this clip…"}</span>
            : step.startsFrom ? `Opens on the last frame of Shot ${step.startsFrom.number}` : "No still yet"}</figcaption>}
      </figure>
      <div className="min-w-0 space-y-3">
        <div className="space-y-1.5">
          <Heading as="h3" className="flex items-center gap-2">{step.kind === "rendering" && <span className="text-accent"><Spinner /></span>}{title}</Heading>
          <p className="text-sm leading-relaxed text-fg/80">{step.kind === "done" ? "Watch it through: is it the right person all the way, does the move stay on what it was moving toward, do the hands hold their shape? Render it again if not." : step.body}</p>
          {step.failed && <p className="text-sm text-warm">The last try did not finish: {step.failed}</p>}
          {shot.clip && <TakeWeightsBadge runId={shot.clipRunId} />}
          {!shot.clip && <FilmStillPeopleNote check={shot.keyframe ? currentFilmStillPeopleCheck(stillPeople, shot) : null} shotIndex={step.shot.number} />}
          {/* What a clip of this length costs in time, before it is pressed (owner, 2026-12-06: "this is to be expected"). */}
          {step.kind !== "done" && shot.film && <p data-film-render-time="" className="text-xs leading-relaxed text-muted">{filmClipRenderLine(shot)}</p>}
        </div>
        {step.kind !== "done" && step.kind !== "rendering" && <FilmStartsFromSwitch project={project} shot={shot} onProjectUpdated={onProjectUpdated} />}
        {step.kind !== "still" && <MotionWords words={words} />}
        <div className="flex flex-wrap items-center gap-2">
          {actions}
          {(reading || step.kind === "still") && step.next && <Button variant="ghost" disabled={busy} onClick={() => onSelectShot(step.next!.id)}>Skip to shot {step.next.number}</Button>}
          <Button variant="ghost" disabled={busy} onClick={byHand} title="The shot's own Motion room: how it moves, its length, its words and every setting, without the Director">Change it by hand</Button>
        </div>
        {error && error.shotId === shot.id && <p role="alert" className="text-sm text-danger">{error.message}</p>}
        {shot.clip && <ShotRetakeTake projectId={project.id} shot={shot} number={step.shot.number} disabled={busy}
          onShotUpdated={(next) => onProjectUpdated({ ...project, shots: project.shots.map((row) => row.id === next.id ? next : row) })} />}
        {shot.clip && <ShotExtendTake projectId={project.id} shot={shot} disabled={busy}
          onShotUpdated={(next) => onProjectUpdated({ ...project, shots: project.shots.map((row) => row.id === next.id ? next : row) })} />}
      </div>
    </Panel>
  </div>;
}

/**
 * A FILM SHOT'S STILL IN THE PICTURE VIEWER, ON MOTION: its shot, the words its clip moves from, its still's record, and
 * what can be done with it there. The film's stills walk together as one ring (`film-motion`), whichever is large.
 */
function motionZoom(shot: Shot, number: number, still: ComfyRef, words: FilmMotionWords | null): ZoomPicture {
  const canRender = !!words && !words.refused && !shotRenderInFlight(shot);
  return { group: "film-motion", key: shot.id, title: `Shot ${number} · ${shot.label}`, full: viewUrl(still),
    note: words?.text.trim() || undefined, receipt: shot.keyframeRunId ? `/runs/${shot.keyframeRunId}` : null,
    actions: [
      ...(canRender ? [{ id: "render", label: `${shot.clip ? "Render its clip again" : "Render its clip"} · ${GPU}`, primary: !shot.clip }] : []),
      { id: "by-hand", label: "Change it by hand" },
      { id: "still", label: "Back to its still" },
    ] };
}

/* One frame of the sheet: the shot's still, its clip playing under the pointer once it lands, and what is happening to it. */
const SCENE_TONES = ["bg-accent", "bg-brand-violet", "bg-brand-magenta", "bg-warm"];
function MotionFrame({ shot, numbers, from, waiting, selected, onChoose, people = null }: {
  /** `numbers`: every Shot's number as every surface shows it (`shotNumbers`), never its stored order key. */
  shot: Shot; numbers: ReadonlyMap<string, number>; from: Shot | null; waiting: boolean; selected: boolean; onChoose: () => void;
  /** The reader's mark when its still shows a different number of people than the shot plans ("2 people?"). */
  people?: string | null;
}) {
  const state = shotProductionState(shot);
  const live = state.live;
  const picture = from ? from.keyframe : shot.keyframe;
  const number = numbers.get(shot.id) ?? shot.index, fromNumber = from ? numbers.get(from.id) ?? from.index : null;
  const word = shot.clip && !live ? (state.key === "kept" ? "Kept" : "Clip") : live ? (shot.stage === "clip" ? state.label : "Drawing its still")
    : state.key === "failed" ? "Didn't finish" : waiting ? `After shot ${fromNumber ?? ""}`.trim() : from ? `Carries on from ${fromNumber}` : !shot.keyframe ? "No still" : "No clip yet";
  const frameState = shot.clip && !live ? "clip" : live ? state.key : state.key === "failed" ? "failed" : from ? "carries-on" : !shot.keyframe ? "no-still" : "ready";
  return <li><button type="button" onClick={onChoose} aria-pressed={selected} data-motion-frame={shot.id} data-motion-frame-state={frameState}
    title={`Shot ${number} · ${shot.label} · ${word}`}
    onMouseEnter={event => { void event.currentTarget.querySelector("video")?.play().catch(() => undefined); }}
    onMouseLeave={event => { const video = event.currentTarget.querySelector("video"); if (video) { video.pause(); video.currentTime = 0; } }}
    className={cn("focusable group relative block w-full overflow-hidden rounded-lg bg-black text-left transition",
      selected ? "ring-2 ring-accent shadow-[0_0_22px_-6px_var(--color-accent)]" : "ring-1 ring-white/10 hover:ring-line-strong")}>
    <span aria-hidden className={cn("absolute inset-x-0 top-0 z-[2] h-0.5", SCENE_TONES[((shot.sceneNumber ?? 1) - 1) % SCENE_TONES.length])} />
    {picture ? <img {...(shot.keyframe && !from ? zoomPictureProps(motionZoom(shot, number, shot.keyframe, null), { zoom: false }) : {})} src={viewUrl(picture, { width: 480 })} alt=""
      className={cn("aspect-video w-full object-cover transition", (!shot.clip || from) && "opacity-55 saturate-75", shot.clip && "group-hover:opacity-0")} />
      : <span className="block aspect-video w-full bg-linear-to-br from-panel-2 to-bg" />}
    {shot.clip && <video src={viewUrl(shot.clip)} muted loop playsInline preload="none" aria-hidden className="absolute inset-0 h-full w-full object-cover opacity-0 transition group-hover:opacity-100" />}
    {live && <span aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden"><span className="zb-prod-scan absolute inset-y-0 -left-1/2 w-1/2 bg-linear-to-r from-transparent via-accent/35 to-transparent" /></span>}
    <span aria-hidden className="pointer-events-none absolute inset-0 bg-linear-to-b from-black/50 via-transparent to-black/80" />
    <span className="absolute left-1.5 top-1.5 rounded bg-black/70 px-1 font-mono text-2xs font-bold text-accent">{shotNumberLabel(number)}</span>
    <span className={cn("absolute right-1.5 top-1.5 flex items-center gap-1 rounded-full bg-black/70 px-2 text-2xs font-medium leading-5",
      state.key === "failed" ? "text-danger" : live ? "text-accent" : shot.clip ? "text-good" : "text-muted")}>{live ? <Spinner /> : shot.clip ? <span aria-hidden>▶</span> : null}{word}</span>
    {people && <span data-motion-frame-people="" className="absolute bottom-6 right-1.5 rounded-full bg-warm/90 px-2 text-2xs font-semibold leading-5 text-bg">{people}</span>}
    <span className="absolute inset-x-1.5 bottom-1 truncate text-xs font-medium text-fg">{shot.label}</span>
  </button></li>;
}

type BatchRow = { readonly shot: Shot; readonly words: FilmMotionWords; readonly state: "ready" | "waits" | "look" | "still"; readonly from: Shot | null };

/**
 * EVERY REMAINING CLIP, REVIEWED TOGETHER, as the still step reviews every remaining still. For each shot still without a
 * clip: its still and the exact words its clip binds, with every measured mark. One press hands the shots whose words
 * carry no mark to the motion verb (`render-all`, clips) in one request, which admits each through the clip route and
 * queues them in the ledger one at a time. A shot whose words carry a mark is shown and left for the artist; a shot
 * without a still is shown with the reason and left out. Motion has no accept, so the press accepts nothing on the way.
 * A shot that starts where the one before ends ("waits") is part of the press too: it is rendered as soon as the clip
 * before it lands (`useFilmWaitingClips`), because its clip opens on that clip's last frame. Once queued it closes back
 * to the sheet, where each clip lands in its frame, and says what it queued there.
 */
function FilmMotionBatch({ project, shots, onClose, onDone, onProjectUpdated, onWait }: {
  project: Project; shots: readonly Shot[]; onClose: () => void; onDone: (summary: string) => void; onProjectUpdated: (project: Project) => void;
  onWait: (shotIds: readonly string[]) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState<string | null>(null);
  const numbers = shotNumbers(project.shots), no = (shot: Shot) => numbers.get(shot.id) ?? shot.index;
  const rows: readonly BatchRow[] = shots.map(shot => {
    const words = filmMotionWords(project, shot), from = shotStartsFrom(project, shot);
    const marked = !!(words.refused || words.warnings.length);
    return { shot, words, from, state: from && !shotHasClipInput(project, shot) ? (marked ? "look" : "waits") : !shotHasClipInput(project, shot) ? "still" : marked ? "look" : "ready" };
  });
  const ready = rows.filter(row => row.state === "ready"), waiting = rows.filter(row => row.state === "waits");
  const look = rows.filter(row => row.state === "look").length, still = rows.filter(row => row.state === "still").length;
  const plural = (count: number) => `${count} clip${count === 1 ? "" : "s"}`;
  const pressed = ready.length + waiting.length;
  const expected = filmClipsRenderLine([...ready, ...waiting].map(row => row.shot));

  async function acceptAndRender() {
    if (busy || !pressed) return;
    setBusy(true); setSummary(null);
    const left = rows.filter(row => row.state !== "ready" && row.state !== "waits").map(row => `shot ${no(row.shot)}`);
    try {
      const result = ready.length ? await renderAllShots(project.id, "clips", ready.map(row => row.shot.id)) : null;
      if (result?.project) onProjectUpdated(result.project);
      if (waiting.length) onWait(waiting.map(row => row.shot.id));
      const refused = (result?.refused ?? []).map(entry => `${entry.label}: ${entry.reason}`);
      const after = waiting.length ? ` ${plural(waiting.length)} more render${waiting.length === 1 ? "s" : ""} as soon as the clip before each lands (${waiting.map(row => `shot ${no(row.shot)}`).join(", ")}).` : "";
      const said = `${plural(result?.admitted.length ?? 0)} queued; they render one at a time and land in their frames below.${after}${refused.length ? ` Not rendered: ${refused.join(" · ")}.` : ""}${left.length ? ` Left for you: ${left.join(", ")}.` : ""}`;
      if ((result?.admitted.length ?? 0) > 0 || waiting.length) { onDone(said); return; }
      setSummary(said);
    } catch (cause) {
      setSummary(failure(cause));
    } finally {
      setBusy(false);
    }
  }

  return <section aria-label="Every remaining clip" data-film-motion-batch="" className="space-y-3 border-t border-line pt-4">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <Heading as="h3">Read the {shots.length} remaining clips, then render them</Heading>
      <p className="text-xs text-muted">{`${ready.length} ready to render`}{waiting.length ? ` · ${waiting.length} after the clip before` : ""}{look ? ` · ${look} need${look === 1 ? "s" : ""} your look first` : ""}{still ? ` · ${still} without a still` : ""}</p>
    </div>
    {expected && <p data-film-render-time="" className="text-xs leading-relaxed text-muted">{expected}</p>}
    <ol className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">
      {rows.map(row => <li key={row.shot.id} data-batch-shot={row.shot.id} data-batch-state={row.state} className={cn(WELL, "space-y-2 overflow-hidden p-2.5")}>
        {row.shot.keyframe && !row.from ? <img src={viewUrl(row.shot.keyframe, { width: 480 })} alt={`Shot ${no(row.shot)}'s still`} className="aspect-video w-full rounded bg-black object-cover" />
          : <span className="grid aspect-video w-full place-items-center rounded bg-black px-1 text-center text-xs text-muted">{row.from ? `from shot ${no(row.from)}` : "no still"}</span>}
        <div className="min-w-0 space-y-1 text-xs">
          <p className="font-medium text-fg">Shot {no(row.shot)} · {row.shot.label}
            <span className={cn("ml-2", row.state === "ready" ? "text-good" : row.state === "waits" ? "text-muted" : "text-warm")}>{row.state === "ready" ? "ready" : row.state === "waits" ? `after shot ${no(row.from!)}` : row.state === "look" ? "needs your look" : "needs its still first"}</span></p>
          {row.state === "still"
            ? <p className="text-warm">Left out: a clip moves the shot&apos;s still, and this shot has none yet. Draw it on Still first.</p>
            : <p className="max-h-24 overflow-y-auto leading-relaxed text-fg/85">{row.words.text.trim()}</p>}
          {row.state === "waits" && <p className="text-muted">Starts where shot {no(row.from!)} ends: it renders as soon as that clip lands.</p>}
          {row.state !== "still" && row.words.adapter && <p data-film-motion-adapter={row.words.adapter.sha256} className="text-muted">With {filmShotAdapterLine(row.words.adapter)}</p>}
          {row.state === "look" && <>
            {row.words.refused && <p className="text-warm">{row.words.refused}</p>}
            {row.words.warnings.map(warning => <p key={warning.code} className="text-warm">&ldquo;{warning.match}&rdquo;: {warning.why}</p>)}
            <p className="text-muted">Left out of this batch: open this shot to read its words, then render it there.</p>
          </>}
        </div>
      </li>)}
    </ol>
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="primary" disabled={busy || !pressed} onClick={() => void acceptAndRender()}>{busy ? <Spinner /> : null} {`Render these ${pressed} · ${plural(pressed)} on the GPU`}</Button>
      <Button variant="ghost" disabled={busy} onClick={onClose}>Close</Button>
    </div>
    {summary && <p role="status" className="text-sm text-fg/85">{summary}</p>}
  </section>;
}
