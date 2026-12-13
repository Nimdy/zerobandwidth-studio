"use client";
import { useEffect, useRef, useState } from "react";
import { Button, Heading, Panel, SectionLabel, Spinner, Textarea, WELL } from "@/components/ui/primitives";
import { patchShot, renderAllShots, viewUrl } from "@/lib/api-client";
import { journeyPreviousInScene, shotStartsFrom } from "@/lib/continuity/plan";
import { FILM_PATH } from "@/lib/director/film-next-step";
import { FILM_STILL_FRAMING_LINE, filmHasPlacedShots, filmShotOutfit, filmStillStep, filmStillWords, type FilmStillCast, type FilmStillWords } from "@/lib/director/film-still-step";
import { FilmPlaceOutfits } from "@/components/director/film-place-outfits";
import { shotKeyframeLane, shotRenderInFlight, stillQueueReady } from "@/lib/projects/render-queue-order";
import { shotProductionState } from "@/components/production/production-kit";
import { instructionParagraphs, parseStillDirection, type StillDirection, type StillDirectionDraft } from "@/lib/projects/artist-still-direction";
import { stillLocationViewLabel } from "@/lib/projects/still-location-view";
import type { ArtistStage } from "@/lib/projects/artist-workspace-stage";
import type { Character, ComfyRef, Project, Shot } from "@/lib/projects/types";
import { shotNumber, shotNumberLabel } from "@/lib/projects/shot-number";
import { cn } from "@/lib/utils";
import { listenZoomActions, zoomPictureProps, type ZoomPicture } from "@/lib/ui/zoom-picture";
import { currentFilmStillPeopleCheck, filmStillPeopleFrameMark, filmStillPeopleMismatch, type FilmStillPeopleCheck } from "@/lib/projects/film-still-people";
import { FilmStillPeopleNote } from "@/components/director/film-still-people-note";

type Preview = { expected: string; draft: StillDirectionDraft; direction: Omit<StillDirection, "acceptedAt">; previewSha256: string };
type Reading = { readonly shotId: string; readonly words: FilmStillWords; readonly preview: Preview } | { readonly shotId: string; readonly error: string };

async function responseJson<T>(response: Response): Promise<T> {
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? `Request failed (${response.status}).`);
  return body as T;
}

/** The outfit for the shot's one cast person: at the shot's place when one is set, else the film's (`filmShotOutfit`). */
function outfitOf(project: Project, shot: Shot): string | null {
  return filmShotOutfit(project, shot)?.text ?? null;
}

/** The size the board planned for this shot, which decides how much of the outfit its still names (`filmOutfitForSize`). */
function sizeOf(project: Project, shot: Shot): string | null {
  return project.storyboardBoard?.panels.find(panel => panel.id === shot.storyboardPanelId)?.shotSize ?? null;
}

/** The one cast person's form and pronoun, from the library, when the shot has exactly one and the library records it. */
function castOf(shot: Shot, characters: readonly Character[]): FilmStillCast | null {
  if ((shot.castMemberIds ?? []).length !== 1) return null;
  const form = characters.find(character => character.id === shot.castMemberIds![0])?.castForm;
  return form?.form && form.pronoun ? { form: form.form, pronoun: form.pronoun } : null;
}

/**
 * THE DIRECTOR'S STILL STEP, ON THE STAGE (owner, 2026-11-18: "the AI director is suppose to help users through
 * this"). One card above Still says which shot is next and what it needs (`filmStillStep`). For a shot whose words
 * are not reviewed yet it shows the exact pictures and words the still will use, previewed on the server, with every
 * phrase the Director changed and why (`filmStillWords`), and one press: accept those exact words and images through
 * the shot's own still direction, then draw one still. The same accept and render the shot's editor below sends;
 * nothing is accepted or drawn without the press, and the editor stays one scroll away for the artist's own words.
 */
export function FilmStillStep({ project, characters, selectedShotId, onSelectShot, onProjectUpdated, onOpenStage, stillPeople }: {
  /** What the picture reader counted in each shot's current still (`/api/projects/[id]/still-people`), when read. */
  stillPeople?: Readonly<Record<string, FilmStillPeopleCheck>>;
  project: Project;
  characters: readonly Character[];
  selectedShotId: string | null;
  onSelectShot: (shotId: string) => void;
  onProjectUpdated: (project: Project) => void;
  onOpenStage: (stage: ArtistStage, shotId?: string) => void;
}) {
  const step = filmStillStep(project, selectedShotId);
  const shot = step ? project.shots.find(row => row.id === step.shot.id) ?? null : null;
  const [reading, setReading] = useState<Reading | null>(null);
  const [busy, setBusy] = useState<"draw" | null>(null);
  /* The remaining shots as they were when Review all was pressed: they stay the batch while it draws them. */
  const [batch, setBatch] = useState<readonly Shot[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const generation = useRef(0);
  const castKey = shot ? JSON.stringify([shot.castMemberIds, project.castDescriptors?.[shot.castMemberIds?.[0] ?? ""]?.name]) : "";
  const outfit = shot ? outfitOf(project, shot) : null;
  const readKey = step?.kind === "direct" && shot ? `${shot.id}:${shot.prompt}:${shot.stillDirection ? "accepted" : "open"}:${castKey}:${outfit ?? ""}:${sizeOf(project, shot)}` : null;

  useEffect(() => {
    const mine = ++generation.current;
    setError(null);
    if (!readKey || !shot) { setReading(null); return; }
    setReading(null);
    const base = `/api/projects/${encodeURIComponent(project.id)}/shots/${encodeURIComponent(shot.id)}/still-direction`;
    void (async () => {
      try {
        const projection = await responseJson<{ draft: StillDirectionDraft | null; expected: string; reason?: string | null }>(await fetch(base, { cache: "no-store" }));
        if (!projection.draft) throw new Error(projection.reason ?? "This shot's picture could not be read. Open its Next still below.");
        const words = filmStillWords(projection.draft.exactInstruction, castOf(shot, characters), outfitOf(project, shot), sizeOf(project, shot));
        const { preview } = await responseJson<{ preview: Preview }>(await fetch(base, { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ expected: projection.expected, draft: { ...projection.draft, exactInstruction: words.text } }) }));
        if (mine === generation.current) setReading({ shotId: shot.id, words, preview });
      } catch (cause) {
        if (mine === generation.current) setReading({ shotId: shot.id, error: cause instanceof Error ? cause.message : "The request failed." });
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- readKey carries every input the reading depends on.
  }, [project.id, readKey]);
  /* A press in the picture viewer, on any of the film's stills (`stillZoom`). */
  const heard = useRef<(action: string, key: string) => void>(() => undefined);
  useEffect(() => { heard.current = zoomAction; });
  useEffect(() => listenZoomActions((action, key) => heard.current(action, key)), []);

  if (!step || !shot) return null;
  /* DRESS FIRST (`filmStillDressing`): the card is the outfits, side by side, and nothing else asks for a press. */
  if (step.kind === "dress" && step.dress) {
    const dress = step.dress;
    return <Panel as="section" tone="selected" aria-label="Your next step" data-film-still-step="dress"
      className="relative isolate space-y-4 overflow-hidden p-5 shadow-[0_24px_60px_-34px_var(--color-accent)] sm:p-6">
      <FilmStepHead tab="still" tally={`${dress.dressed} of ${dress.total} places dressed`} />
      <div className="space-y-1.5">
        <Heading as="h2">{step.title}</Heading>
        <p className="max-w-3xl text-sm leading-relaxed text-fg/80">{step.body}</p>
      </div>
      <FilmPlaceOutfits project={project} characterId={dress.characterId} onProjectUpdated={onProjectUpdated} lead>
        <FilmOutfitRow project={project} characterId={dress.characterId} characters={characters} onProjectUpdated={onProjectUpdated} />
      </FilmPlaceOutfits>
    </Panel>;
  }
  const remaining = [...project.shots].sort((a, b) => a.index - b.index).filter(row => !row.keyframe && !shotRenderInFlight(row) && !shotStartsFrom(project, row));
  const ready = reading && "preview" in reading && reading.shotId === shot.id ? reading : null;
  /* The still starts from the place's picture: the one the preview shows, or the one the accepted words bind. */
  const fromPlace = (ready ? ready.preview.direction.inputs : parseStillDirection(shot.stillDirection)?.inputs ?? [])
    .some(input => input.role === "composition" && input.origin.kind === "location");

  async function draw(acceptFirst: boolean, target: Shot | null = shot) {
    if (busy || !target) return;
    setBusy("draw"); setError(null);
    try {
      let current = project, revision = parseStillDirection(target.stillDirection)?.revision ?? null;
      if (acceptFirst) {
        if (!ready || !shot || target.id !== shot.id) return;
        const base = `/api/projects/${encodeURIComponent(project.id)}/shots/${encodeURIComponent(shot.id)}/still-direction`;
        const accepted = await responseJson<{ project: Project; accepted: StillDirection }>(await fetch(base, { method: "PUT", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ expected: ready.preview.expected, draft: ready.preview.draft, previewSha256: ready.preview.previewSha256 }) }));
        current = accepted.project; revision = accepted.accepted.revision;
        onProjectUpdated(current);
      }
      if (!revision) throw new Error("This shot has no accepted words to draw from. Read them first.");
      const result = await responseJson<{ shot: Shot }>(await fetch(`/api/projects/${encodeURIComponent(project.id)}/shots/${encodeURIComponent(target.id)}/keyframe/render/artist`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expectedDirectionRevision: revision }) }));
      onProjectUpdated({ ...current, shots: current.shots.map(row => row.id === result.shot.id ? result.shot : row) });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The request failed.");
    } finally {
      setBusy(null);
    }
  }
  function editWords() {
    /* The shot's own editor waits under the stage's closed "By hand" fold while the Director leads: open it first. */
    const fold = document.querySelector<HTMLDetailsElement>("details[data-still-hand-controls]");
    if (fold) fold.open = true;
    const box = document.querySelector<HTMLTextAreaElement>("textarea[aria-label='Exact still instruction']");
    (box ?? fold)?.scrollIntoView({ behavior: "smooth", block: box ? "center" : "start" });
    box?.focus({ preventScroll: true });
  }
  /* What the picture viewer's buttons do, for whichever still it was showing. */
  function zoomAction(action: string, key: string) {
    const target = project.shots.find(row => row.id === key);
    if (!target) return;
    if (action === "draw-again") { onSelectShot(key); void draw(false, target); }
    else if (action === "by-hand") { onSelectShot(key); window.setTimeout(editWords, 150); }
    else if (action === "motion") onOpenStage("motion", key);
  }

  const gpu = "1 still on the GPU";
  /* A still whose people the reader counted differently from the plan: drawing it again leads (owner, 2026-12-07). */
  const peopleCheck = shot.keyframe ? currentFilmStillPeopleCheck(stillPeople, shot) : null;
  const peopleOff = filmStillPeopleMismatch(peopleCheck);
  const fixable = !!ready && ready.words.open.length === 0;
  const actions = step.kind === "direct"
    ? <>
      <Button variant="primary" disabled={!!busy || !fixable} onClick={() => void draw(true)}>{busy ? <Spinner /> : null} Use these words and draw it · {gpu}</Button>
      <Button variant="subtle" disabled={!!busy} onClick={editWords}>Change the words myself</Button>
    </>
    : step.kind === "draw" ? <Button variant="primary" disabled={!!busy} onClick={() => void draw(false)}>{busy ? <Spinner /> : null} Draw shot {step.shot.number}&apos;s still · {gpu}</Button>
    : step.kind === "drawn" ? <>
      {peopleOff && shot.stillDirection ? <Button variant="primary" disabled={!!busy} onClick={() => void draw(false)}>{busy ? <Spinner /> : null} Draw it again · {gpu}</Button> : null}
      {step.next && <Button variant={peopleOff ? "subtle" : "primary"} onClick={() => onSelectShot(step.next!.id)}>Next: shot {step.next.number} · {step.next.label}</Button>}
      {!peopleOff && shot.stillDirection ? <Button variant="subtle" disabled={!!busy} onClick={() => void draw(false)}>{busy ? <Spinner /> : null} Draw it again · {gpu}</Button> : null}
      <Button variant="ghost" disabled={!!busy} onClick={editWords}>Change it by hand</Button>
    </>
    /* Every still drawn: the sheet above offers Motion; the open shot offers only its own redraw. */
    : step.kind === "done" ? <>
      {shot.stillDirection ? <Button variant={peopleOff ? "primary" : "subtle"} disabled={!!busy} onClick={() => void draw(false)}>{busy ? <Spinner /> : null} Draw it again · {gpu}</Button> : null}
      <Button variant="ghost" disabled={!!busy} onClick={editWords}>Change it by hand</Button>
    </>
    : step.kind === "continues" ? (step.next ? <Button variant="primary" onClick={() => onSelectShot(step.next!.id)}>Next: shot {step.next.number} · {step.next.label}</Button>
      : <Button variant="primary" onClick={() => onOpenStage("motion")}>Open Motion</Button>)
    : step.next ? <Button variant="subtle" onClick={() => onSelectShot(step.next!.id)}>Read shot {step.next.number} meanwhile</Button> : null;
  const own = step.kind !== "continues";

  /* THE FILM'S STILLS, IN ONE LINE (owner, 2026-12-06: "the UX is broke on this phase... this phase render needs
     completely reworked"): what the whole film's stills are doing now, said once above the sheet of frames. */
  const ownShots = [...project.shots].sort((a, b) => a.index - b.index).filter(row => !shotStartsFrom(project, row));
  const inFlight = ownShots.filter(row => shotRenderInFlight(row)).length;
  const sheet = inFlight > 0
    ? { title: `Drawing your stills · ${step.drawn} of ${step.total} done`, live: true,
      body: `${inFlight} on the GPU, one at a time. Each lands in its frame below as soon as it is drawn; click a frame to look at it.` }
    : remaining.length === 0
      ? { title: `All ${step.total} stills are drawn`, live: false,
        body: "Click each frame to look at it full size, and draw any again that is not right. Then Motion turns each still into its clip." }
      : { title: step.drawn === 0 ? `Draw your ${step.total} stills` : `${remaining.length} still${remaining.length === 1 ? "" : "s"} left to draw`, live: false,
        body: `Each is drawn from its place's picture with ${project.castDescriptors?.[shot.castMemberIds?.[0] ?? ""]?.name ?? "your cast"} in it. Review all to read every shot's words and draw them with one press, or click a frame to take one shot at a time.` };
  const pictureOf = (row: Shot) => row.keyframe ?? parseStillDirection(row.stillDirection)?.inputs.find(input => input.role === "composition")?.ref ?? null;
  const big = shot.keyframe ?? ready?.preview.direction.inputs.find(input => input.role === "composition")?.ref ?? pictureOf(shot);
  const state = shotProductionState(shot);

  return <div data-film-stills="" className="space-y-4">
    {/* THE SHEET LEADS: every frame of the film, its still as it lands; the line above says what is happening. */}
    <Panel as="section" tone="selected" aria-label="Your next step" data-film-still-step={step.kind}
      className="relative isolate space-y-4 overflow-hidden p-5 shadow-[0_24px_60px_-34px_var(--color-accent)] sm:p-6">
      <FilmStepHead tab={step.kind === "done" ? "motion" : "still"} tally={`${step.drawn} of ${step.total} drawn`} />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0 max-w-3xl space-y-1.5">
          <Heading as="h2" className="flex items-center gap-2">{sheet.live && <span className="text-accent"><Spinner /></span>}{sheet.title}</Heading>
          <p className="text-sm leading-relaxed text-fg/80">{sheet.body}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {remaining.length > 1 && !batch && <Button variant={inFlight ? "subtle" : "primary"} disabled={!!busy} onClick={() => { setNote(null); setBatch(remaining); }}>Review all {remaining.length} remaining stills</Button>}
          {remaining.length === 0 && !inFlight && <Button variant="primary" onClick={() => onOpenStage("motion")}>Open Motion</Button>}
        </div>
      </div>
      {note && <p role="status" className="text-sm text-fg/85">{note}</p>}
      {batch
        ? <FilmStillBatch project={project} characters={characters} shots={batch} onClose={() => setBatch(null)} onDone={summary => { setNote(summary); setBatch(null); }} onProjectUpdated={onProjectUpdated} />
        : <ol aria-label="Every still of the film" className="@container grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-6">
          {[...project.shots].sort((a, b) => a.index - b.index).map(row => <StillFrame key={row.id} shot={row} number={shotNumber(row, project.shots)} picture={pictureOf(row)} continues={!!shotStartsFrom(project, row)} people={filmStillPeopleFrameMark(stillPeople, row)}
            selected={row.id === shot.id} onChoose={() => onSelectShot(row.id)} />)}
        </ol>}
    </Panel>

    {/* THE OPEN SHOT, LARGE: its picture beside its words and the one press it needs. */}
    <Panel as="section" aria-label={`Shot ${step.shot.number}`} data-film-still-shot={shot.id} className="grid gap-5 p-5 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
      <figure className="relative min-w-0 overflow-hidden rounded-xl bg-black">
        {big ? <img {...zoomPictureProps(stillZoom(shot, step.shot.number, big))} src={viewUrl(big, { width: 1280 })} alt={shot.keyframe ? `Shot ${step.shot.number}'s still` : `Shot ${step.shot.number}'s place`}
            title="Open it large, with what you can do with it" className={cn("aspect-video w-full cursor-zoom-in object-cover", !shot.keyframe && "opacity-45 saturate-50")} />
          : <div className="grid aspect-video place-items-center text-sm text-muted">No picture yet</div>}
        {state.live && <span aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden"><span className="zb-prod-scan absolute inset-y-0 -left-1/2 w-1/2 bg-linear-to-r from-transparent via-accent/30 to-transparent" /></span>}
        {!shot.keyframe && <figcaption className="pointer-events-none absolute inset-0 grid place-items-center text-center text-sm font-medium text-fg drop-shadow">
          {state.live ? <span className="flex items-center gap-2"><Spinner /> {state.label === "Queued" ? "Queued: drawn after the ones before it" : "Drawing this still…"}</span> : step.kind === "continues" ? "Starts where the shot before ends" : "Not drawn yet"}</figcaption>}
      </figure>
      <div className="min-w-0 space-y-3">
        <div className="space-y-1.5">
          <Heading as="h3">{step.kind === "done" ? `Shot ${step.shot.number} · ${shot.label}` : step.title}</Heading>
          <p className="text-sm leading-relaxed text-fg/80">{step.kind === "done" ? "Open it full size: is it the right person, is it the place, are the hands right? Draw it again if not." : step.body}</p>
          {step.failed && <p className="text-sm text-warm">The last try did not finish: {step.failed}</p>}
        </div>
        <FilmStillPeopleNote check={peopleCheck} shotIndex={step.shot.number} />
        {step.kind !== "done" && <FilmStartsFromSwitch project={project} shot={shot} onProjectUpdated={onProjectUpdated} />}
        {step.kind === "direct" && !reading && <p role="status" className="flex items-center gap-2 text-sm text-muted"><Spinner /> Reading this shot&apos;s pictures and words…</p>}
        {reading && "error" in reading && <p role="alert" className="text-sm text-warm">{reading.error}</p>}
        {ready && <div className="space-y-2">
          <div className="flex gap-2" aria-label="The pictures it starts from">{ready.preview.direction.inputs.map((input, index) => <figure key={index} className="w-24 min-w-0" title={`SHA-256: ${input.sha256}`}>
            <img src={viewUrl(input.ref, { width: 320 })} alt={`Picture ${index + 1}: ${input.role}`} className="h-16 w-24 rounded-md bg-black object-cover" />
            <figcaption className="mt-1 truncate text-2xs text-muted">{input.origin.kind === "location" ? `The place · ${stillLocationViewLabel(input.origin.view)} view` : input.origin.kind === "character" ? `${project.castDescriptors?.[input.origin.characterId]?.name ?? "Cast"} · ${input.origin.view}` : input.role}</figcaption>
          </figure>)}</div>
          <div data-film-still-words="" className="max-h-40 space-y-2 overflow-y-auto rounded-lg border border-line/70 px-3 py-2 text-sm leading-relaxed text-fg/90"><ExactWords instruction={ready.preview.direction.exactInstruction} /></div>
        </div>}
        {ready?.words.added && <p data-film-still-outfit="" className="border-l-2 border-accent/40 pl-3 text-sm leading-relaxed"><span className="text-muted">The outfit you set, added last: </span>&ldquo;<span className="text-accent">{ready.words.added}</span>&rdquo;{ready.words.left && <span className="text-muted"> Left out of this closer shot: &ldquo;{ready.words.left}&rdquo;, because naming them draws the person head to toe.</span>}</p>}
        {ready && ready.words.changes.length > 0 && <ul aria-label="What the Director changed" className="space-y-1 border-l-2 border-accent/40 pl-3 text-sm leading-relaxed">
          {ready.words.changes.map((change, index) => <li key={index}>
            <span className="text-muted">The Director changed </span>&ldquo;{change.from}&rdquo;{change.to ? <> to &ldquo;<span className="text-accent">{change.to}</span>&rdquo;</> : <> to nothing</>}<span className="text-muted">: {change.why}.</span>
          </li>)}
        </ul>}
        {ready && ready.words.open.length > 0 && <ul aria-label="What needs your words" className="space-y-1 border-l-2 border-warm/40 pl-3 text-sm leading-relaxed text-warm">
          {ready.words.open.map((item, index) => <li key={index}>&ldquo;{item.match}&rdquo;: {item.why}</li>)}
        </ul>}
        <div className="flex flex-wrap items-center gap-2">
          {actions}
          {step.kind === "direct" && step.next && <Button variant="ghost" disabled={!!busy} onClick={() => onSelectShot(step.next!.id)}>Skip to shot {step.next.number}</Button>}
        </div>
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        {fromPlace && own && step.kind !== "done" && <p data-film-still-framing="" className="text-xs leading-relaxed text-muted">{FILM_STILL_FRAMING_LINE}</p>}
        {/* Once dressed, the outfits wait under one closed fold; the words above already end with this shot's. */}
        {(shot.castMemberIds ?? []).length === 1 && own && step.kind !== "done" && (filmHasPlacedShots(project)
          ? <details data-film-outfits-fold="" className="rounded-lg border border-line/70 px-3 py-2 text-sm">
            <summary className="focusable cursor-pointer text-muted hover:text-fg">{(name => name ? `${name}'s` : "The")(project.castDescriptors?.[shot.castMemberIds![0]]?.name)} outfits at each place · change one</summary>
            <div className="mt-3"><FilmPlaceOutfits project={project} characterId={shot.castMemberIds![0]} onProjectUpdated={onProjectUpdated}>
              <FilmOutfitRow project={project} characterId={shot.castMemberIds![0]} characters={characters} onProjectUpdated={onProjectUpdated} />
            </FilmPlaceOutfits></div>
          </details>
          : <FilmOutfitRow project={project} characterId={shot.castMemberIds![0]} characters={characters} onProjectUpdated={onProjectUpdated} />)}
      </div>
    </Panel>
  </div>;
}

/**
 * A FILM STILL IN THE PICTURE VIEWER: its shot, the exact words it was drawn from, its record, and what can be done with it
 * there (owner, 2026-12-07: "the modal is completely basic AF it should have options in it to do stuff as well"). The film's
 * stills walk together as one ring (`film-stills`), whichever of them is large.
 */
function stillZoom(shot: Shot, number: number, full: ComfyRef): ZoomPicture {
  const direction = parseStillDirection(shot.stillDirection);
  return { group: "film-stills", key: shot.id, title: `Shot ${number} · ${shot.label}`, full: viewUrl(full),
    note: direction?.exactInstruction, receipt: shot.keyframe && shot.keyframeRunId ? `/runs/${shot.keyframeRunId}` : null,
    actions: [
      ...(direction ? [{ id: "draw-again", label: shot.keyframe ? "Draw it again · 1 still on the GPU" : "Draw it · 1 still on the GPU", primary: !shot.keyframe }] : []),
      { id: "by-hand", label: "Change it by hand" },
      ...(shot.keyframe ? [{ id: "motion", label: "Open it in Motion", primary: true }] : []),
    ] };
}

/* One frame of the sheet: the still once drawn, else its place's picture held back, with what is happening to it. */
const SCENE_TONES = ["bg-accent", "bg-brand-violet", "bg-brand-magenta", "bg-warm"];
function StillFrame({ shot, number, picture, continues, selected, onChoose, people = null }: {
  /** `number`: the Shot's number as every surface shows it (`shotNumber`), never its stored order key. */
  shot: Shot; number: number; picture: ComfyRef | null; continues: boolean; selected: boolean; onChoose: () => void;
  /** The reader's mark when it counted a different number of people than the shot plans ("2 people?"). */
  people?: string | null;
}) {
  const state = shotProductionState(shot);
  const word = shot.keyframe ? null : continues ? "Carries on" : state.key === "failed" ? "Didn't finish" : state.live ? state.label : "Not drawn";
  return <li><button type="button" onClick={onChoose} aria-pressed={selected} data-still-frame={shot.id} data-still-frame-state={shot.keyframe ? "drawn" : state.key}
    title={`Shot ${number} · ${shot.label}${word ? ` · ${word}` : ""}`}
    className={cn("focusable group relative block w-full overflow-hidden rounded-lg bg-black text-left transition",
      selected ? "ring-2 ring-accent shadow-[0_0_22px_-6px_var(--color-accent)]" : "ring-1 ring-white/10 hover:ring-line-strong")}>
    <span aria-hidden className={cn("absolute inset-x-0 top-0 z-[1] h-0.5", SCENE_TONES[((shot.sceneNumber ?? 1) - 1) % SCENE_TONES.length])} />
    {picture ? <img {...(shot.keyframe ? zoomPictureProps(stillZoom(shot, number, shot.keyframe), { zoom: false }) : {})} src={viewUrl(picture, { width: 480 })} alt={shot.keyframe ? `Shot ${number}'s still` : ""} className={cn("aspect-video w-full object-cover transition", !shot.keyframe && "opacity-35 saturate-50", shot.keyframe && "group-hover:scale-[1.02]")} />
      : <span className="block aspect-video w-full bg-linear-to-br from-panel-2 to-bg" />}
    {state.live && <span aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden"><span className="zb-prod-scan absolute inset-y-0 -left-1/2 w-1/2 bg-linear-to-r from-transparent via-accent/35 to-transparent" /></span>}
    <span aria-hidden className="pointer-events-none absolute inset-0 bg-linear-to-b from-black/50 via-transparent to-black/80" />
    <span className="absolute left-1.5 top-1.5 rounded bg-black/70 px-1 font-mono text-2xs font-bold text-accent">{shotNumberLabel(number)}</span>
    {word && <span className={cn("absolute right-1.5 top-1.5 flex items-center gap-1 rounded-full bg-black/70 px-2 text-2xs font-medium leading-5",
      state.key === "failed" ? "text-danger" : state.live ? "text-accent" : "text-muted")}>{state.live && <Spinner />}{word}</span>}
    {!word && people && <span data-still-frame-people="" className="absolute right-1.5 top-1.5 rounded-full bg-warm/90 px-2 text-2xs font-semibold leading-5 text-bg">{people}</span>}
    <span className="absolute inset-x-1.5 bottom-1 truncate text-xs font-medium text-fg">{shot.label}</span>
  </button></li>;
}

/**
 * THE EXACT WORDS A PRESS ACCEPTS (Completion Matrix P0 gap 5, 2026-11-23). Every paragraph of the previewed
 * instruction, in order and byte for byte (`instructionParagraphs`), in the card's own type; a line the studio's composer
 * wrote, such as "Use Image 1 for the place: keep its layout, light, and surfaces.", is muted under a plain label. The
 * card and the batch showed `artistAuthoredInstruction` until then, which drops those lines, so one press accepted bound
 * words the artist was never shown. Display only: what is previewed and accepted is unchanged.
 */
function ExactWords({ instruction }: { instruction: string }) {
  return <>{instructionParagraphs(instruction).map((paragraph, index) => <p key={index} data-exact-paragraph={paragraph.system ? "studio" : "words"}
    className={cn("whitespace-pre-wrap break-words", paragraph.system && "text-xs text-muted")}>
    {paragraph.system && <SectionLabel as="span" className="mr-2">Added by the studio</SectionLabel>}
    <span data-exact-text="">{paragraph.text}</span>
  </p>)}</>;
}

/**
 * CARRY ON FROM THE SHOT BEFORE, OR NOT: the artist's own switch (owner, 2026-12-06: "we have the ability to extend shots
 * and continue from a shot... AI director or manual"). A shot set to continue opens on the last frame of the shot before
 * it in its scene, so the cut between them does not show and it needs no still of its own; the Director sets it where its
 * shot list keeps the same camera on a continuous action, and this switch is the artist's word either way. Shown on Still
 * and Motion for every shot that has a shot before it in its scene; hidden while the shot renders.
 */
export function FilmStartsFromSwitch({ project, shot, onProjectUpdated }: { project: Project; shot: Shot; onProjectUpdated: (project: Project) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const previous = journeyPreviousInScene(project, shot);
  if (!previous || shotRenderInFlight(shot)) return null;
  const previousNumber = shotNumber(previous, project.shots);
  const on = shotStartsFrom(project, shot) !== null;
  async function flip() {
    if (busy) return;
    setBusy(true); setError(null);
    try {
      const result = await patchShot(project.id, shot.id, { boundaryMode: on ? "hard-cut" : "continue-from-last-frame" });
      onProjectUpdated(result.project ?? { ...project, shots: project.shots.map(row => row.id === result.shot.id ? result.shot : row) });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The request failed.");
    } finally {
      setBusy(false);
    }
  }
  return <div data-film-starts-from={on ? "on" : "off"} className="flex flex-wrap items-center gap-2 text-sm">
    <span className="text-muted">{on
      ? `Opens on the last frame of Shot ${previousNumber}, with no cut you can see.`
      : `Cuts in from Shot ${previousNumber} on its own still.`}</span>
    <Button size="xs" variant="subtle" disabled={busy} onClick={() => void flip()}
      title={on ? "Draw a still for this shot and cut to it" : `This shot's clip opens on the last frame of Shot ${previousNumber}'s clip and needs no still of its own`}>
      {busy ? <Spinner /> : null} {on ? "Give it its own still instead" : `Start it where Shot ${previousNumber} ends`}
    </Button>
    {error && <span role="alert" className="text-danger">{error}</span>}
  </div>;
}

/**
 * WHERE THE FILM IS, AT THE TOP OF A STEP CARD (Still's and Motion's): the card's glow, "Your next step", this stage's
 * place on the film's path with its own count, and the path drawn as a bar. One drawing, so the two cards cannot drift.
 */
/**
 * The card's place in the seven steps. A card whose work is all done names the step the film is now on, as the Director's
 * header does (take 2, 2026-11-19: "Step 6 of 7 · Motion · 36 of 36 rendered" under a header saying "Step 7 of 7 · Edit").
 */
export function FilmStepHead({ tab, tally }: { tab: ArtistStage; tally: string }) {
  const here = Math.max(0, FILM_PATH.findIndex(row => row.tab === tab));
  return <>
    <div aria-hidden className="zb-ws-glow pointer-events-none absolute -right-28 -top-28 -z-10 h-80 w-80 rounded-full bg-radial from-accent/30 via-brand-violet/15 to-transparent blur-2xl" />
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <p className="text-2xs font-semibold uppercase tracking-[0.25em] text-accent">Your next step</p>
        <span className="text-meta text-muted">Step {here + 1} of {FILM_PATH.length} · {FILM_PATH[here].name} · {tally}</span>
      </div>
      <ol aria-hidden className="flex gap-1">{FILM_PATH.map((row, index) => <li key={row.tab} title={row.name}
        className={cn("h-1.5 flex-1 rounded-full", index < here ? "bg-linear-to-r from-accent to-brand-violet" : index === here ? "zb-ws-breathe bg-accent" : "bg-line")} />)}</ol>
    </div>
  </>;
}

/*
 * One row of the batch. `ready` holds a server preview to accept; `accepted` holds the shot's already accepted direction,
 * read back so it is shown before it is drawn; `landing` is a planned landing whose direction does not exist yet, so
 * nothing could be shown and it is left out of the press.
 */
type BatchRow = { readonly shot: Shot; readonly state: "reading" | "ready" | "accepted" | "landing" | "error"; readonly words?: FilmStillWords; readonly preview?: Preview;
  readonly accepted?: StillDirection; readonly error?: string };

/** The exact direction a row shows: what its press accepts (a preview) or what it draws (an accepted direction). */
function shownDirection(row: BatchRow): Omit<StillDirection, "acceptedAt"> | null {
  return row.preview?.direction ?? row.accepted ?? null;
}

/**
 * EVERY PRESS BINDS WHAT IT SHOWED (Completion Matrix P0 #5, 2026-11-27). Each row shows the whole instruction and every
 * picture with its SHA-256; a `ready` row accepts its own server preview (`previewSha256` covers the full instruction
 * and each picture's bytes) and an `accepted` row shows its accepted direction read back from the server. The draw then
 * names, per shot, the revision of exactly the direction the row showed (`expectedDirectionRevisions`), and the
 * server refuses any shot whose accepted direction has moved since, with its reason, while the others draw. A planned
 * landing with no direction yet shows nothing, so it is left out of the press rather than bound at queue time.
 *
 * EVERY REMAINING STILL, REVIEWED TOGETHER (owner, 2026-11-18, on shot 3 of 17: "where is the generate option... the AI
 * director should be able to do that... i also asked the AI Director to do it"). The Director's typed commands draw only
 * reviewed stills, so the batch reads, for each shot still without a still, its exact pictures and words previewed on the
 * server, with every phrase the Director fixed (`filmStillWords`), and shows them all before one press. The press accepts
 * each shown preview through the shot's own still direction, then hands the accepted shots to the stills verb
 * (`render-all`), which queues them in the ledger one at a time. A shot whose words still need the artist is shown and
 * left out, never drawn.
 */
function FilmStillBatch({ project, characters, shots, onClose, onDone, onProjectUpdated }: {
  project: Project; characters: readonly Character[]; shots: readonly Shot[];
  onClose: () => void;
  /** Stills were queued: the sheet says so and goes back to its frames, which then show them queued and drawing. */
  onDone: (summary: string) => void;
  onProjectUpdated: (project: Project) => void;
}) {
  /* Every row starts reading, an accepted one too: the press draws only what a row has shown. */
  const [rows, setRows] = useState<readonly BatchRow[]>(() => shots.map(shot => ({ shot, state: "reading" })));
  const [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState<string | null>(null);
  const key = shots.map(shot => `${shot.id}:${outfitOf(project, shot) ?? ""}:${sizeOf(project, shot)}`).join(",");
  useEffect(() => {
    let live = true;
    void (async () => {
      for (const shot of shots) {
        if (!live) return;
        const base = `/api/projects/${encodeURIComponent(project.id)}/shots/${encodeURIComponent(shot.id)}/still-direction`;
        let row: BatchRow;
        try {
          if (stillQueueReady(project, shot) && shotKeyframeLane(project, shot) !== "keyframe-artist") row = { shot, state: "landing" };
          else {
            const projection = await responseJson<{ draft: StillDirectionDraft | null; expected: string; reason?: string | null; accepted?: StillDirection | null; status?: string }>(await fetch(base, { cache: "no-store" }));
            if (stillQueueReady(project, shot)) {
              /* Already accepted: read back and shown, so the press draws exactly what is on screen. */
              if (!projection.accepted) throw new Error("Its accepted words could not be read. Open this shot to review them.");
              if (projection.status === "stale") throw new Error(`Its accepted words no longer match the shot: ${projection.reason ?? "review them again"} Open this shot to review them.`);
              row = { shot, state: "accepted", accepted: projection.accepted };
            } else {
              if (!projection.draft) throw new Error(projection.reason ?? "This shot's picture could not be read.");
              const words = filmStillWords(projection.draft.exactInstruction, castOf(shot, characters), outfitOf(project, shot), sizeOf(project, shot));
              const { preview } = await responseJson<{ preview: Preview }>(await fetch(base, { method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ expected: projection.expected, draft: { ...projection.draft, exactInstruction: words.text } }) }));
              row = { shot, state: "ready", words, preview };
            }
          }
        } catch (cause) {
          row = { shot, state: "error", error: cause instanceof Error ? cause.message : "The request failed." };
        }
        if (!live) return;
        setRows(current => current.map(entry => entry.shot.id === shot.id ? row : entry));
      }
    })();
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the shots' ids carry what the readings depend on.
  }, [project.id, key]);

  const reading = rows.some(row => row.state === "reading");
  const drawable = rows.filter(row => row.state === "accepted" && row.accepted || row.state === "ready" && row.words!.open.length === 0);
  const needWords = rows.filter(row => row.state === "ready" && row.words!.open.length > 0).length;
  /* Rows that could not be read, and landings with nothing to show yet: said, and never drawn by this press. */
  const leftOut = rows.length - drawable.length - needWords;
  async function acceptAndDraw() {
    if (busy || reading || !drawable.length) return;
    setBusy(true); setSummary(null);
    /* Each drawn shot with the revision of the direction its row showed: the server draws that one or refuses the shot. */
    const revisions: Record<string, string> = {};
    const accepted: string[] = [], refused: string[] = [];
    let latest = project;
    for (const row of drawable) {
      const shown = shownDirection(row)!;
      if (row.state === "accepted") { revisions[row.shot.id] = shown.revision; accepted.push(row.shot.id); continue; }
      try {
        /* The press sends the preview the row shows, whole: the full instruction and draft, never the collapsed display. */
        if (row.preview!.draft.exactInstruction !== shown.exactInstruction) throw new Error("The words shown differ from the words this press would accept. Read the shot again.");
        const result = await responseJson<{ project: Project; accepted: StillDirection }>(await fetch(`/api/projects/${encodeURIComponent(project.id)}/shots/${encodeURIComponent(row.shot.id)}/still-direction`, {
          method: "PUT", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ expected: row.preview!.expected, draft: row.preview!.draft, previewSha256: row.preview!.previewSha256 }) }));
        latest = result.project;
        if (result.accepted.revision !== shown.revision) throw new Error("What was accepted differs from what was shown. Nothing was drawn for it; read the shot again.");
        revisions[row.shot.id] = shown.revision; accepted.push(row.shot.id);
      } catch (cause) {
        refused.push(`Shot ${shotNumber(row.shot, project.shots)}: ${cause instanceof Error ? cause.message : "refused"}`);
      }
    }
    try {
      if (accepted.length) {
        const result = await renderAllShots(project.id, "keyframes", accepted, revisions);
        if (result.project) latest = result.project;
        refused.push(...result.refused.map(entry => `${entry.label}: ${entry.reason}`));
        const said = `${result.admitted.length} still${result.admitted.length === 1 ? "" : "s"} queued; they draw one at a time and land in their frames below.${refused.length ? ` Not drawn: ${refused.join(" · ")}` : ""}`;
        if (result.admitted.length) { onProjectUpdated(latest); onDone(said); return; }
        setSummary(said);
      } else setSummary(`Nothing was queued. ${refused.join(" · ")}`);
      onProjectUpdated(latest);
    } catch (cause) {
      setSummary(cause instanceof Error ? cause.message : "The request failed.");
      onProjectUpdated(latest);
    } finally {
      setBusy(false);
    }
  }

  return <section aria-label="Every remaining still" data-film-still-batch="" className="space-y-3">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <Heading as="h3">Read the {rows.length} remaining stills, then draw them</Heading>
      <p className="text-xs text-muted">{reading ? "Reading each shot's pictures and words…" : `${drawable.length} ready to draw${needWords ? ` · ${needWords} need${needWords === 1 ? "s" : ""} your words first` : ""}${leftOut ? ` · ${leftOut} not in this press` : ""}`}</p>
    </div>
    <ol className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">
      {rows.map(row => <li key={row.shot.id} data-batch-shot={row.shot.id} className={cn(WELL, "flex min-w-0 flex-col overflow-hidden p-0")}>
        {/* Every picture the press binds, each opening at full size, with the SHA-256 it is bound to: the place large, the rest beside it. */}
        <div className="relative flex gap-1.5 bg-black">{(shownDirection(row)?.inputs ?? []).map((input, index) =>
          <a key={index} href={viewUrl(input.ref)} target="_blank" rel="noreferrer" title={`Open at full size · SHA-256: ${input.sha256}`} data-batch-input-sha={input.sha256}
            className={index === 0 ? "block min-w-0 flex-1" : "absolute bottom-1.5 right-1.5 block w-14 overflow-hidden rounded ring-1 ring-white/40"} style={index > 1 ? { right: `${0.375 + (index - 1) * 3.75}rem` } : undefined}>
            <img src={viewUrl(input.ref, { width: index === 0 ? 480 : 320 })} alt={`Shot ${shotNumber(row.shot, project.shots)} picture ${index + 1}`} className={index === 0 ? "aspect-video w-full object-cover" : "aspect-square w-full object-cover"} /></a>)}
          {!(shownDirection(row)?.inputs.length) && <span className="block aspect-video w-full bg-linear-to-br from-panel-2 to-bg" />}</div>
        <div className="min-w-0 space-y-1 p-2.5 text-xs" data-batch-revision={shownDirection(row)?.revision}>
          <p className="font-medium text-fg">Shot {shotNumber(row.shot, project.shots)} · {row.shot.label}
            <span className="ml-2 text-muted">{row.state === "reading" ? "reading…" : row.state === "accepted" ? "words accepted" : row.state === "landing" ? "drawn from the still before it" : row.state === "error" ? "could not be read" : row.words!.open.length ? "needs your words" : "ready"}</span></p>
          {shownDirection(row) && <div data-film-still-words="" className="max-h-32 space-y-1 overflow-y-auto pr-1 leading-relaxed text-fg/85"><ExactWords instruction={shownDirection(row)!.exactInstruction} /></div>}
          {row.state === "landing" && <p className="text-muted">Its words are made from the still before it once that still exists, so there is nothing to read yet and it is not in this press. Read and draw it after that still is drawn.</p>}
          {row.words?.added && <p className="text-muted">Outfit, added last: &ldquo;<span className="text-accent">{row.words.added}</span>&rdquo;{row.words.left && <> Left out of this closer shot: &ldquo;{row.words.left}&rdquo;.</>}</p>}
          {row.words?.changes.map((change, index) => <p key={index} className="text-muted">The Director changed &ldquo;{change.from}&rdquo;{change.to ? <> to &ldquo;<span className="text-accent">{change.to}</span>&rdquo;</> : " to nothing"}.</p>)}
          {row.words?.open.map((item, index) => <p key={index} className="text-warm">&ldquo;{item.match}&rdquo;: {item.why} Open this shot to change its words.</p>)}
          {row.error && <p className="text-warm">{row.error}</p>}
        </div>
      </li>)}
    </ol>
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="primary" disabled={busy || reading || !drawable.length} onClick={() => void acceptAndDraw()}>{busy ? <Spinner /> : null} {`Accept these ${drawable.length} and draw them · ${drawable.length} still${drawable.length === 1 ? "" : "s"} on the GPU`}</Button>
      <Button variant="ghost" disabled={busy} onClick={onClose}>Close</Button>
    </div>
    {summary && <p role="status" className="text-sm text-fg/85">{summary}</p>}
  </section>;
}

/** The garments of a Canvas look, tidied of empty list items. */
const tidyGarments = (text: string) => text.replace(/(?:\s*,\s*)+/g, ", ").replace(/^[\s,;.]+|[\s,;.]+$/g, "");

/**
 * WHAT THIS PERSON WEARS IN THE FILM, WHERE THE STILLS ARE DRAWN (owner, 2026-11-19: "make sure its easy to add outfits
 * via prompt... an input box that shows its outfit... or if one is part of the official canvas of that char"). The film's
 * outfit for the person, or plainly that none is set. Change opens the person's Canvas looks as one-press choices and a
 * box for the artist's own words; Use this outfit saves it for the film (no GPU). The still step adds it as the last
 * sentence of each still's words where this person is the shot's one cast member, shown before any press.
 */
export function FilmOutfitRow({ project, characterId, characters, onProjectUpdated }: {
  project: Project; characterId: string; characters: readonly Character[]; onProjectUpdated: (project: Project) => void;
}) {
  const person = characters.find(row => row.id === characterId);
  const name = project.castDescriptors?.[characterId]?.name ?? person?.name ?? "This person";
  const pronoun = person?.castForm?.pronoun ?? "they";
  const subject = pronoun === "he" ? "he wears" : pronoun === "she" ? "she wears" : pronoun === "it" ? "it wears" : "they wear";
  const current = project.filmOutfits?.[characterId] ?? null;
  const looks = person?.looks ?? [];
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(current?.text ?? "");
  const [source, setSource] = useState<{ kind: "artist" } | { kind: "canvas-look"; lookId: string }>(current?.source ?? { kind: "artist" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function put(body: Record<string, unknown>) {
    setBusy(true); setError(null);
    try {
      const result = await responseJson<{ project: Project }>(await fetch(`/api/projects/${encodeURIComponent(project.id)}/film-outfits`, {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ characterId, ...body }) }));
      onProjectUpdated(result.project); setOpen(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The request failed.");
    } finally {
      setBusy(false);
    }
  }
  return <div data-film-outfit={characterId} className="space-y-2 rounded-lg border border-line/70 px-3 py-2 text-sm">
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span className="shrink-0 text-2xs font-semibold uppercase tracking-wider text-muted">{name}&apos;s outfit in this film</span>
      {current ? <span className="min-w-0 flex-1 text-fg/90">{current.text}</span>
        : <span className="min-w-0 flex-1 text-warm">Not set, so what {subject} changes from shot to shot.</span>}
      <Button size="sm" variant={current ? "ghost" : "subtle"} disabled={busy} onClick={() => { setOpen(!open); setText(current?.text ?? ""); setError(null); }}>{open ? "Close" : current ? "Change the outfit" : "Set the outfit"}</Button>
    </div>
    {open && <div className="space-y-2">
      {looks.length > 0 && <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-2xs text-muted">From {name}&apos;s Canvas:</span>
        {looks.map((look, index) => <Button key={look.id} size="xs" variant="chip" selected={source.kind === "canvas-look" && source.lookId === look.id} title={tidyGarments(look.description)}
          onClick={() => { setText(tidyGarments(look.description)); setSource({ kind: "canvas-look", lookId: look.id }); }}>{look.name && look.name !== "Look" ? look.name : `Look ${index + 1}`}</Button>)}
      </div>}
      <Textarea aria-label={`${name}'s outfit`} rows={2} value={text} disabled={busy} placeholder="The clothes only, for example: black cargo pants, a white sleeveless top, black boots"
        onChange={event => { setText(event.target.value); setSource({ kind: "artist" }); }} />
      <p className="text-2xs leading-relaxed text-muted">Added as the last sentence of each still&apos;s words where {name} is the one person in the shot, shown before you draw. Stills already drawn keep theirs; draw them again to change them.</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="primary" disabled={busy || !text.trim()} onClick={() => void put({ text: text.trim(), source })}>{busy ? <Spinner /> : null} Use this outfit · no GPU</Button>
        {current && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void put({ text: null })}>Remove the outfit</Button>}
      </div>
      {error && <p role="alert" className="text-xs text-danger">{error}</p>}
    </div>}
  </div>;
}
