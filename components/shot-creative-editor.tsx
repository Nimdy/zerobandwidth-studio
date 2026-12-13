"use client";
import { useEffect, useRef, useState } from "react";
import { Button, buttonClass, Field, Heading, Panel, PANEL_2, PanelTitle, Select, Spinner, StickyMedia, Textarea } from "@/components/ui/primitives";
import { EvidenceChip, LiveDot, ProductionScreen, ProductionStep, StillClipPair, shotProductionState } from "@/components/production/production-kit";
import { RenderCostChip } from "@/components/production/render-cost-chip";
import { ShotTakeStack } from "@/components/production/take-stack";
import { cn, randomSeed } from "@/lib/utils";
import { patchShot, uploadShotKeyframe, viewUrl, readStillIdentityLegibility, readStillProvenance } from "@/lib/api-client";
import { STILL_ENGINES, stillEngineLabel, type StillEngine } from "@/lib/projects/still-engine";
import type { StillIdentityLegibility } from "@/lib/projects/still-identity-legibility";
import type { StillProvenance } from "@/lib/projects/still-provenance";
import { artistAuthoredInstruction, composeStillDirectionDraftInstruction, parseStillDirectionDraft, MAX_STILL_DIRECTION_INPUTS, type StillDirection, type StillDirectionDraft, type StillReferenceView } from "@/lib/projects/artist-still-direction";
import { applyAdvisories, COMPOSITION_RULES } from "@/lib/projects/prompt-advisories";
import type { ComfyRef, Project, Shot } from "@/lib/projects/types";
import { shotNumber } from "@/lib/projects/shot-number";
import { shotKeyframeLabOriginLabel, shotKeyframeLabRecordIsLive } from "@/lib/projects/shot-keyframe-lab-origin";
import { stillLocationSummary, stillLocationViewLabel, type PlannedStillLocationView, type StillLocationViewId } from "@/lib/projects/still-location-view";
import { LOCATION_ANGLE, type LocationAngleKind } from "@/lib/projects/location-angles";

/**
 * A board place a still can start from: its wide, and the kept views the project froze beside it (2026-11-17): a slot
 * view by its slot, and a coverage view (2026-11-18) by its id with its kind and what it looks toward.
 */
type StillPlaceOption = { locationId: string; name: string; ref: ComfyRef; sha256: string; byteLength: number;
  views?: readonly { view: StillLocationViewId; ref: ComfyRef; sha256: string; byteLength: number; runId: string; kind?: LocationAngleKind; toward?: string }[] };

export interface StillDirectionProjection {
  project: Project; shot: Shot; accepted: StillDirection | null; status: "unreviewed" | "ready" | "stale"; reason: string | null; expected: string;
  options: {
    identities: readonly { characterId: string; name: string; description: string; views: readonly { view: StillReferenceView; ref: ComfyRef; sha256: string; byteLength: number }[] }[];
    drawing: { ref: ComfyRef; panelId: string; runId: string } | null;
    plate: { ref: ComfyRef; shotId: string; runId: string | null } | null;
    location?: StillPlaceOption | null;
    locations?: readonly StillPlaceOption[];
    /** The previous shot's still, which a landing edits (§8bw); absent where there is none. */
    landing?: { ref: ComfyRef; shotId: string; runId: string; label: string } | null;
    projectTreatment: string;
  };
  draft: StillDirectionDraft;
  /** The Director's locations plan for this shot: its place, the angle planned for its part, and the view the draft starts from. */
  plannedLocation?: PlannedStillLocationView;
  /** The still models this machine offers beyond the default (#165). */
  stillEngines?: readonly StillEngine[];
  /** What the ABSENT engine resolves to ON THIS MACHINE, named truthfully. The picker
   * used to print one frozen string naming Qwen even where Qwen is scoped off. */
  stillEngineDefault?: { label: string; hint: string; offered?: boolean };
}
type Preview = { expected: string; draft: StillDirectionDraft; direction: Omit<StillDirection, "acceptedAt">; previewSha256: string; engine: "z-image" | "qwen-image-edit" };

async function responseJson<T>(response: Response): Promise<T> {
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? `Request failed (${response.status}).`);
  return body as T;
}

export function ShotCreativeEditor({ project, shot, onProjectUpdated, onShotUpdated, onAskDirector }: { project: Project; shot: Shot; onProjectUpdated: (project: Project) => void; onShotUpdated: (shot: Shot) => void;
  /** "Revise with Director" (owner, 2026-12-01): puts the start of a request in the Director's message box, sent by the artist. */
  onAskDirector?: (text: string) => void }) {
  const [projection, setProjection] = useState<StillDirectionProjection | null>(null);
  const [draft, setDraft] = useState<StillDirectionDraft | null>(null);
  const [baseline, setBaseline] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  /** ADVISORY (never a gate): can this still's face carry the character into a clip? */
  const [legibility, setLegibility] = useState<StillIdentityLegibility | null>(null);
  /** What package DREW the still on screen, read from its Run — not the selector. */
  const [drawnBy, setDrawnBy] = useState<StillProvenance | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const pending = useRef(false);
  const [latestRunId, setLatestRunId] = useState<string | null>(null);
  const [needsInstructionReview, setNeedsInstructionReview] = useState(false);
  /* The actions beside the current still (owner, 2026-12-01): an armed variation, and the take stack's comparison. */
  const [armVariation, setArmVariation] = useState(false);
  const [compareSignal, setCompareSignal] = useState(0);
  const [stillTakes, setStillTakes] = useState<number | null>(null);
  const draftTouched = useRef(false);
  const sourceGeneration = useRef(0);
  const initialLoaded = useRef(false);
  const refreshing = useRef(true);
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [recovered, setRecovered] = useState(false);
  const storageKey = `zb-still-draft:${project.id}:${shot.id}`;
  const number = shotNumber(shot, project.shots);
  const sourceRevision = JSON.stringify([project.castDescriptors, project.locationDescriptors, project.storyboardBoard, shot.castMemberIds, shot.storyboardPanelId, shot.prompt, shot.seed, shot.width, shot.height, shot.keyframe, shot.keyframeRunId, shot.stillDirection?.revision]);
  const dirty = !!draft && JSON.stringify(draft) !== baseline;
  function change(next: StillDirectionDraft, instructionReviewed = false) {
    draftTouched.current = true;
    const nextNeedsReview = instructionReviewed ? false : needsInstructionReview || (!!draft && JSON.stringify({ ...next, exactInstruction: "" }) !== JSON.stringify({ ...draft, exactInstruction: "" }));
    setNeedsInstructionReview(nextNeedsReview);
    setDraft(next); setPreview(null); setError(null);
    try { sessionStorage.setItem(storageKey, JSON.stringify({ version: 1, draft: next, acceptedRevision: projection?.accepted?.revision ?? null, expected: projection?.expected, needsInstructionReview: nextNeedsReview })); } catch { /* Memory-only editing remains available. */ }
  }
  async function action(name: string, work: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true; setBusy(name); setError(null);
    try { await work(); }
    catch (e) { setError(e instanceof Error ? e.message : "The request failed."); }
    finally { pending.current = false; setBusy(null); }
  }
  async function previewDirection() {
    if (!projection || !draft || needsInstructionReview || refreshing.current || selectionIssue) return;
    await action("preview", async () => {
      const generation = sourceGeneration.current;
      const result = await responseJson<{ preview: Preview }>(await fetch(`/api/projects/${encodeURIComponent(project.id)}/shots/${encodeURIComponent(shot.id)}/still-direction`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expected: projection.expected, draft }),
      }));
      if (generation === sourceGeneration.current) setPreview(result.preview);
    });
  }
  async function acceptDirection() {
    if (!preview || !projection || !draft || needsInstructionReview || refreshing.current || selectionIssue || JSON.stringify(preview.draft) !== JSON.stringify(draft)) return;
    await action("accept", async () => {
      const generation = sourceGeneration.current;
      const result = await responseJson<{ project: Project; shot: Shot; accepted: StillDirection }>(await fetch(`/api/projects/${encodeURIComponent(project.id)}/shots/${encodeURIComponent(shot.id)}/still-direction`, {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expected: preview.expected, draft: preview.draft, previewSha256: preview.previewSha256 }),
      }));
      if (generation !== sourceGeneration.current) return;
      draftTouched.current = false;
      try { sessionStorage.removeItem(storageKey); } catch { /* The accepted direction is durable on the server. */ }
      setRecovered(false);
      setProjection({ ...projection, ...result, status: "ready", reason: null, draft });
      setBaseline(JSON.stringify(draft)); setPreview(null); onProjectUpdated(result.project);
    });
  }
  async function renderAccepted() {
    if (!projection?.accepted || projection.status !== "ready" || dirty || preview || needsInstructionReview || refreshing.current || selectionIssue || shot.status === "queued" || shot.status === "rendering") return;
    await action("render", async () => {
      const generation = sourceGeneration.current;
      const result = await responseJson<{ shot: Shot; runId: string | null }>(await fetch(`/api/projects/${encodeURIComponent(project.id)}/shots/${encodeURIComponent(shot.id)}/keyframe/render/artist`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expectedDirectionRevision: projection.accepted!.revision }),
      }));
      if (generation === sourceGeneration.current) { onShotUpdated(result.shot); setLatestRunId(result.runId); }
    });
  }
  /*
   * A NEW VARIATION OF THE SAVED STILL (owner, 2026-12-01: "Regenerate still as a new variation"). Rendering the accepted
   * direction again uses the shot's seed, so it draws the same picture; a variation is the same words and images with a
   * new seed. Two existing owners, in order: the shot's PATCH sets the seed (the one place a seed is honoured), then the
   * artist render admits the accepted direction exactly as "Render accepted still" does. The press on the armed panel,
   * which says what the new still does to the shot's media, is the consent; nothing here renders on its own.
   */
  async function drawVariation() {
    if (!projection?.accepted || projection.status !== "ready" || dirty || preview || needsInstructionReview || refreshing.current || selectionIssue || shot.status === "queued" || shot.status === "rendering") return;
    const revision = projection.accepted.revision;
    await action("variation", async () => {
      const seed = randomSeed();
      await patchShot(project.id, shot.id, { seed });
      let result: { shot: Shot; runId: string | null };
      try {
        result = await responseJson<{ shot: Shot; runId: string | null }>(await fetch(`/api/projects/${encodeURIComponent(project.id)}/shots/${encodeURIComponent(shot.id)}/keyframe/render/artist`, {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expectedDirectionRevision: revision }),
        }));
      } catch (cause) {
        throw new Error(`The shot's seed is now ${seed}, and nothing was drawn: ${cause instanceof Error ? cause.message : "the render was refused."}`);
      }
      onShotUpdated(result.shot); setLatestRunId(result.runId); setArmVariation(false);
    });
  }
  useEffect(() => {
    let cancelled = false;
    sourceGeneration.current++;
    refreshing.current = true; setLoading(true);
    setPreview(null);
    void fetch(`/api/projects/${encodeURIComponent(project.id)}/shots/${encodeURIComponent(shot.id)}/still-direction`)
      .then(responseJson<StillDirectionProjection>).then(next => {
        if (cancelled) return;
        setProjection(next);
        if (!draftTouched.current) {
          setDraft(next.draft); setBaseline(JSON.stringify(next.draft));
          if (!initialLoaded.current) {
            try {
              const raw = sessionStorage.getItem(storageKey);
              const saved = raw ? JSON.parse(raw) : null;
              const savedDraft = saved?.version === 1 ? parseStillDirectionDraft(saved.draft) : null;
              if (savedDraft && saved.acceptedRevision === (next.accepted?.revision ?? null)) {
                setDraft(savedDraft); draftTouched.current = true; setRecovered(true);
                setNeedsInstructionReview(saved.needsInstructionReview !== false || saved.expected !== next.expected);
              }
            } catch { /* Malformed or unavailable storage cannot replace the server's direction. */ }
          }
        }
        initialLoaded.current = true; refreshing.current = false; setLoading(false);
      }).catch(e => { if (!cancelled) { setError(e instanceof Error ? e.message : "Could not load still direction."); setLoading(false); } });
    return () => { cancelled = true; sourceGeneration.current++; };
  }, [project.id, shot.id, sourceRevision, reload, storageKey]);
  /*
   * The advisory is keyed on the KEYFRAME FILENAME, not on the panel's own
   * source revision: a new still is the only thing that can change the reading,
   * and re-probing on every unrelated draft edit would shell out to Python for
   * nothing. A failed or absent probe leaves this null and the panel silent.
   */
  const keyframeFilename = shot.keyframe?.filename ?? null;
  useEffect(() => {
    let cancelled = false;
    setLegibility(null);
    setDrawnBy(null);
    if (!keyframeFilename) return () => { cancelled = true; };
    void readStillIdentityLegibility(project.id, shot.id).then(result => {
      if (cancelled || result?.keyframeFilename !== keyframeFilename) return;
      setLegibility(result.legibility);
    });
    void readStillProvenance(project.id, shot.id).then(result => {
      if (!cancelled) setDrawnBy(result);
    });
    return () => { cancelled = true; };
  }, [project.id, shot.id, keyframeFilename]);
  const acceptedPlate = projection?.accepted?.inputs.find(input => input.origin.kind === "plate")?.ref;
  /* A Film still does not take its composition from the board's sketch: fed in, it lost the place picture 21 of 21 times
     (§8di, #255). So a Film shot is not offered its drawing, except where its saved direction or this draft already uses
     it. The composition source itself stays as it is, for every other shot and for the records that hold one. */
  const drawingUsed = draft?.composition.source === "drawing" || !!projection?.accepted?.inputs.some(input => input.origin.kind === "drawing");
  const drawingOffered = !shot.film || drawingUsed;
  /* The place a location composition uses, and the picture of it: a kept view it names, or its wide. Never the wide in place of a named view. */
  const chosenPlace = draft?.composition.source === "location" ? (draft.composition.locationId ? projection?.options.locations?.find(place => place.locationId === draft.composition.locationId) : projection?.options.location) ?? null : null;
  const chosenView = draft?.composition.source === "location" ? draft.composition.view ?? null : null;
  const compositionImage = draft?.composition.source === "drawing" ? projection?.options.drawing?.ref
    : draft?.composition.source === "plate" ? projection?.options.plate?.ref
    : draft?.composition.source === "accepted-plate" ? acceptedPlate
    : draft?.composition.source === "location" ? (chosenView ? chosenPlace?.views?.find(entry => entry.view === chosenView)?.ref : chosenPlace?.ref) ?? null
    : draft?.composition.source === "landing" ? projection?.options.landing?.ref ?? null
    : null;
  const planned = projection?.plannedLocation ?? null;
  const selectedImages = [
    ...(compositionImage ? [{ ref: compositionImage, label: chosenPlace ? stillLocationSummary(chosenPlace.name, chosenView, chosenPlace) : "Composition" }] : []),
    ...(draft?.identities ?? []).flatMap(identity => {
      const character = projection?.options.identities.find(c => c.characterId === identity.characterId);
      const view = character?.views.find(v => v.view === identity.view);
      return view ? [{ ref: view.ref, label: `${character?.name} · ${identity.view}` }] : [];
    }),
  ];
  /* A landing with no identity reference carries its cast in the still it edits; the server holds the opening to the same cast. */
  const inheritsCast = draft?.composition.source === "landing" && draft.identities.length === 0;
  const castMismatch = !!draft && !!projection && !inheritsCast && (draft.identities.length !== projection.options.identities.length || projection.options.identities.some(character => !draft.identities.some(identity => identity.characterId === character.characterId)));
  const selectionIssue = draft && projection ? castMismatch ? "This draft's identity list no longer matches the current cast. Reset the identity list, or change cast in References."
    : draft.identities.some(identity => !projection.options.identities.find(character => character.characterId === identity.characterId)?.views.some(view => view.view === identity.view))
    ? "Selected identity reference is unavailable. Choose an available view, or update the cast and its frozen references in References."
    /*
     * THE PLACE FITS BESIDE TWO PEOPLE, AND THIS SENTENCE SAID IT DID NOT.
     *
     * `MAX_STILL_DIRECTION_INPUTS` has been 3 since 2026-09-19, the authority
     * deliberately seeds a third input, and a three-reference edit graph is
     * shipped, hash-pinned and host-scoped for both klein engines. This clamp
     * read `> 2`, so a draft the SERVER generates -- a board location plus a
     * two-hander -- was refused by the editor with a sentence claiming a limit
     * the lane does not have. Read the shipped constant instead of a literal.
     */
    : draft.identities.length + (draft.composition.source === "words" ? 0 : 1) > MAX_STILL_DIRECTION_INPUTS
      ? `This still accepts ${MAX_STILL_DIRECTION_INPUTS} images. Choose composition from words, or change cast in References before adding a drawing, plate, or location.`
      : draft.composition.source === "location" && !compositionImage && !draft.composition.locationId && (projection.options.locations?.length ?? 0) > 1 ? "Choose which board place this still uses."
      : chosenPlace && chosenView && !compositionImage ? `${chosenPlace.name} has no ${stillLocationViewLabel(chosenView)} view kept for this project. Choose another view of the place.`
      : draft.composition.source !== "words" && !compositionImage ? "Selected composition image is unavailable. Choose another composition source."
        : draft.treatment.mode === "reference" && draft.treatment.referenceInputIndex >= selectedImages.length ? "Choose an available appearance reference or write a custom treatment." : null
    : null;
  /*
   * THE STILL ROOM (2026-11-16, the owner: "make this … thing cutting edge"). The current still leads, large on
   * its screen and held in view, with what is known about it as chips that open to their whole text; the direction
   * beside it is four numbered steps, what guides it, the exact instruction, review, then render, and the step to do
   * now is lit. Presentation only: every control, gate and request below is the one this panel always had.
   */
  const inFlight = shot.status === "queued" || shot.status === "rendering";
  const instructionReady = !!draft?.exactInstruction.trim() && !needsInstructionReview;
  const reviewed = projection?.status === "ready" && !dirty && !preview;
  const guideState = !draft || selectionIssue ? "current" : "done";
  const instructionState = guideState !== "done" ? "todo" : instructionReady ? "done" : "current";
  const reviewState = instructionState !== "done" ? "todo" : reviewed ? "done" : "current";
  const renderState = reviewState !== "done" ? "todo" : "current";
  const canDrawVariation = !!projection?.accepted && projection.status === "ready" && !dirty && !preview && !needsInstructionReview && !selectionIssue && !inFlight && !loading;
  const variationTitle = inFlight ? "This shot is rendering." : !projection?.accepted || projection.status !== "ready" ? "Save a still direction first, with the steps beside this screen."
    : dirty || preview || needsInstructionReview || selectionIssue ? "Finish or discard the edits beside this screen first: a variation draws the saved direction."
    : shot.clip ? "Draws the saved direction again with a new seed. Says first what happens to this shot's clip." : "Draws the saved direction again with a new seed.";
  const nextAction = !projection ? "Reading the saved direction…"
    : inFlight ? `Shot ${shot.status}. The project queue owns this work.`
    : guideState === "current" ? "Next: settle what guides this still (step 1)."
    : instructionState === "current" ? needsInstructionReview ? "Next: draft the instruction again, or keep your exact wording (step 2)." : "Next: write or draft the exact instruction (step 2)."
    : preview ? "Next: accept the direction you just reviewed (step 3)."
    : reviewState === "current" ? "Next: preview the exact inputs and instruction (step 3)."
    : shot.keyframe ? "Ready: render the accepted still again, or take this one to Motion." : "Next: render the accepted still (step 4).";
  /* A place reads as which picture of it the still starts from: "Circuit Vault · Closer view". */
  const compositionName = draft ? chosenPlace ? stillLocationSummary(chosenPlace.name, chosenView, chosenPlace)
    : { words: "Described in words", drawing: "This shot's drawing", "accepted-plate": "The accepted plate", plate: "The current still as a plate", location: "Board location", landing: "Edits the previous shot's still" }[draft.composition.source] ?? draft.composition.source : "";
  /* What the Director's locations plan gives this shot, said where the place is chosen; a kept coverage view says which (2026-11-18). */
  const plannedNote = planned?.summary ? planned.chosen === "planned" ? `The locations plan gives this shot ${planned.summary}.`
    : `This shot starts from ${planned.summary}: the shots of ${planned.name} take turns across its kept views, so consecutive shots do not start from one picture.`
    : planned?.kind ? planned.view
    ? `The locations plan gives this shot the ${stillLocationViewLabel(planned.view)} view of ${planned.name}.`
    : `The locations plan gives this shot a ${LOCATION_ANGLE[planned.kind].label} view of ${planned.name}, which is ${planned.reason ?? "not drawn yet"}: its still uses the wide. Draw and keep that view in References to use it.`
    : null;
  const guideOpen = !projection?.accepted || dirty || recovered || !!selectionIssue;
  const legibilityLabel = legibility ? legibility.level === "lost" ? `Face ${legibility.faceHeightPixels ?? "?"}px · identity at risk`
    : legibility.level === "unmeasured" ? `Face ${legibility.faceHeightPixels ?? "?"}px · unmeasured size`
    : legibility.level === "no-frontal-face" ? "No frontal face found" : "Face reading" : "";
  return <div data-still-room="" className="grid min-w-0 gap-6 xl:grid-cols-[minmax(0,1.35fr)_minmax(22rem,1fr)] xl:items-start">
    {/* The current still stays in view beside the direction (the Lab's take beside its recipe, 2026-09-26). */}
    <StickyMedia className="space-y-3">
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1"><Heading as="h2">{shot.keyframe && shot.clip && !inFlight ? "Current still and its clip" : "Current still"}</Heading><p className="text-xs text-muted">Existing media stays here while you decide the next image.</p></div>
      {shot.keyframe && shot.clip && !inFlight ? <StillClipPair shot={shot} number={number} aspect={shot.width > 0 && shot.height > 0 ? shot.width / shot.height : 16 / 9}
        still={{ src: viewUrl(shot.keyframe), runHref: shot.keyframeRunId ? `/runs/${encodeURIComponent(shot.keyframeRunId)}` : null }}
        clip={{ src: viewUrl(shot.clip), runHref: shot.clipRunId ? `/runs/${encodeURIComponent(shot.clipRunId)}` : null }} />
      : <ProductionScreen number={number} label={shot.label} state={shotProductionState(shot)} aspect={shot.width > 0 && shot.height > 0 ? shot.width / shot.height : 16 / 9}>
        {shot.keyframe ? <img src={viewUrl(shot.keyframe)} alt={`${shot.label} current still`} className="absolute inset-0 h-full w-full object-contain" />
          : <div className="absolute inset-0 grid place-items-center bg-radial from-panel-2 to-black text-center"><div><p className="text-lg font-semibold tracking-tight text-fg">No still yet</p><p className="mt-1 text-xs text-muted">Direct it with the steps beside this screen, then render.</p></div></div>}
        {inFlight && <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center gap-2 bg-linear-to-t from-black/80 to-transparent px-4 pb-3 pt-10 text-sm font-medium text-accent"><LiveDot /> {shot.status === "rendering" ? "Drawing the next still…" : "Queued for the card…"}</div>}
      </ProductionScreen>}
      {/* THE ACTIONS BESIDE THE STILL (owner, 2026-12-01): a new variation of the saved direction, a revision through the
          Director, and the takes side by side. Each goes through its existing owner; the variation renders only from its armed panel. */}
      <div data-still-media-actions="" className="flex min-w-0 flex-wrap items-center gap-2">
        <Button size="sm" variant={armVariation ? "primary" : "subtle"} aria-expanded={armVariation} disabled={!!busy || !canDrawVariation} title={variationTitle}
          onClick={() => setArmVariation(open => !open)}>{shot.keyframe ? "Draw a new variation" : "Draw this still"}</Button>
        {onAskDirector && <Button size="sm" variant="subtle" title="Start a request to the Director about this still. It reads your words and proposes revised words for you to review; nothing is saved or drawn until you press its cards."
          onClick={() => onAskDirector(`Shot ${shot.index}'s opening still: `)}>Revise with Director</Button>}
        <Button size="sm" variant="subtle" disabled={stillTakes !== null && stillTakes < 2}
          title={stillTakes !== null && stillTakes < 2 ? "This shot has only one still so far." : "Show an earlier still beside this one, the same size. Looking changes nothing."}
          onClick={() => setCompareSignal(value => value + 1)}>Compare takes</Button>
      </div>
      {armVariation && canDrawVariation && <div data-still-variation-confirm="" className={cn(PANEL_2, "space-y-2 p-3 text-xs leading-5")}>
        <p className="text-fg">{shot.keyframe ? "A new variation draws the saved instruction and images again with a new seed." : "This draws the saved instruction and images."} <RenderCostChip medium="still" /></p>
        {shot.keyframe && <p className="text-muted">When it lands it becomes this shot&apos;s still. The current still stays in Still takes, and you can put it back.</p>}
        {shot.clip && <p className="text-warm" data-still-variation-clip="">This shot&apos;s clip was animated from the current still: it moves to the shot&apos;s past clip takes, the cut keeps playing it until you update the cut in Edit, and Re-animate makes a clip from the new still.</p>}
        <p className="text-muted">The new seed is the still&apos;s own: the next clip keeps the seed it would have used.</p>
        <div className="flex flex-wrap items-center gap-2"><Button size="sm" variant="primary" disabled={!!busy} onClick={drawVariation}>{busy === "variation" ? <Spinner /> : null} Draw it</Button>
          <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => setArmVariation(false)}>Cancel</Button></div>
      </div>}
      <p data-next-action="" className={cn(PANEL_2, "flex items-center gap-2 px-3 py-2 text-sm", inFlight ? "text-accent" : "text-fg")}>{inFlight ? <LiveDot /> : <span aria-hidden className="text-accent">▸</span>}{nextAction}</p>
      <div className="flex min-w-0 flex-wrap items-start gap-2">
        {drawnBy && <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-line px-2.5 py-1 text-meta text-muted" data-testid="still-drawn-by">Drawn by <span className="truncate text-fg">{drawnBy.label}</span></span>}
        {shot.keyframeRunId && <a href={`/runs/${encodeURIComponent(shot.keyframeRunId)}`} className="focusable inline-flex items-center rounded-full border border-accent/40 px-2.5 py-1 text-meta text-accent hover:bg-accent/10">Inspect this still's Run</a>}
        {legibility?.warning && <EvidenceChip label={legibilityLabel} tone={legibility.level === "lost" ? "warm" : "muted"} testId="still-identity-legibility"><p role="status" className={legibility.level === "lost" ? "text-warm" : undefined}>{legibility.warning}</p></EvidenceChip>}
        {/* A still sent from the R&D Lab says so, from the shot's own still record, while that picture is still the shot's. */}
        {shotKeyframeLabRecordIsLive(shot) && shot.keyframeLabOrigin && <EvidenceChip label="From the R&D Lab"><p data-testid="still-from-lab">From the R&amp;D Lab: <span className="text-fg">{shotKeyframeLabOriginLabel(shot.keyframeLabOrigin)}</span> <span className="font-mono">· sha256 {shot.keyframeLabOrigin.sha256.slice(0, 12)}</span>{shot.keyframeLabOrigin.labRunId && <> · <a href={`/runs/${encodeURIComponent(shot.keyframeLabOrigin.labRunId)}`} className="text-accent">its Run</a></>}</p></EvidenceChip>}
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-3"><label className={buttonClass("subtle", "sm", "cursor-pointer")}>Upload opening image<input type="file" accept="image/png,image/jpeg,image/webp" aria-label="Upload opening image" className="sr-only" disabled={!!busy || shot.status === "queued" || shot.status === "rendering"} onChange={async event => {
        const file = event.target.files?.[0]; event.target.value = "";
        if (!file) return;
        await action("upload", async () => { const generation = sourceGeneration.current; const next = await uploadShotKeyframe(project.id, shot.id, file); if (generation === sourceGeneration.current) { onShotUpdated(next); setReload(value => value + 1); } });
      }} /></label><p className="min-w-0 flex-1 text-meta text-muted">Uploading replaces the current opening image without rendering. Select it as a plate explicitly if you want to edit it with Qwen.</p></div>
      {/* THE TAKE STACK (P4): every still this shot has had, read from its Runs; the one in flight can be stopped here. */}
      <ShotTakeStack project={project} shot={shot} lens="still" onShotUpdated={onShotUpdated} className="border-t border-line pt-3" compareSignal={compareSignal} onFinishedCount={setStillTakes} />
    </StickyMedia>
    <Panel as="section" aria-label="Next still direction" className="min-w-0 scroll-mt-48 overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line bg-linear-to-r from-accent/10 via-transparent to-transparent p-4 sm:p-5">
        <div className="min-w-0"><Heading as="h2">Next still</Heading><p className="mt-1 text-xs text-muted">Choose what each reference owns, then review the exact instruction.</p></div>
        <div className="flex flex-wrap items-center gap-1">
      {(error || projection) && <Button variant="ghost" disabled={!!busy || loading} onClick={() => { setError(null); setReload(value => value + 1); }}>Refresh saved inputs</Button>}
      {(dirty || recovered) && <Button variant="ghost" disabled={!!busy} onClick={() => {
        if (!projection) return;
        draftTouched.current = false; setDraft(projection.draft); setBaseline(JSON.stringify(projection.draft)); setNeedsInstructionReview(false); setPreview(null); setRecovered(false);
        try { sessionStorage.removeItem(storageKey); } catch { /* Local state still resets. */ }
      }}>Discard local draft</Button>}
        </div>
      </div>
      <div className="space-y-6 p-4 sm:p-5">
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      {recovered && <p className="rounded-lg border border-accent/40 p-3 text-sm">Recovered unsaved draft. Review it before accepting; nothing has been submitted.</p>}
      {!projection && !error && <p className="text-sm text-muted"><Spinner /> Reading saved direction…</p>}
      {projection?.reason && <p className="rounded-lg border border-warm/30 bg-warm/5 p-3 text-sm text-warm">{projection.reason}</p>}
      {projection && draft && <ProductionStep n={1} title="What guides it" state={guideState} hint="The pictures this still is made from, in order, and what each one owns."
        aside={selectedImages.length > 0 ? <span className="text-2xs uppercase tracking-wider text-muted">{selectedImages.length} image{selectedImages.length === 1 ? "" : "s"}</span> : <span className="text-2xs uppercase tracking-wider text-muted">from words alone</span>}>
        {selectedImages.length > 0 && <ol aria-label="What guides this still" className="flex min-w-0 gap-2 overflow-x-auto pb-1">{selectedImages.map((image, index) => <li key={index} className="w-24 shrink-0"><img src={viewUrl(image.ref)} alt="" className="aspect-square w-full rounded-lg bg-black object-cover ring-1 ring-line" /><p className="mt-1 truncate text-2xs text-muted"><span className="font-mono text-accent">{index + 1}</span> · {image.label}</p></li>)}</ol>}
        <details open={guideOpen} className={cn(PANEL_2, "group/guide px-3 py-2")}>
          <summary className="focusable flex cursor-pointer list-none items-center justify-between gap-2 text-xs font-medium [&::-webkit-details-marker]:hidden"><span className="min-w-0 truncate"><span className="text-muted">Composition · </span>{compositionName}</span><span aria-hidden className="text-muted transition-transform group-open/guide:rotate-180">▾</span></summary>
          <div className="mt-3 space-y-6 border-t border-line pt-3">
        <section className="space-y-3"><PanelTitle as="h3">Composition</PanelTitle>
          <Field label="Where the picture comes from"><Select aria-label="Composition source" disabled={!!busy} value={draft.composition.source} onChange={event => change({ ...draft, composition: { source: event.target.value as StillDirectionDraft["composition"]["source"], text: draft.composition.text } })}>
            <option value="words">Describe a new composition</option>{drawingOffered && <option value="drawing" disabled={!projection.options.drawing}>Use this shot's drawing{projection.options.drawing ? "" : " · unavailable"}</option>}{acceptedPlate && <option value="accepted-plate">Keep the accepted plate</option>}<option value="plate" disabled={!projection.options.plate}>Use the current still as a plate{projection.options.plate ? "" : " · unavailable"}</option><option value="location" disabled={!projection.options.locations?.length && !projection.options.location}>Use board location{(projection.options.locations?.length ?? 0) > 1 ? ` · ${projection.options.locations!.length} places` : projection.options.location ? ` · ${projection.options.location.name}` : " · unavailable"}</option><option value="landing" disabled={!projection.options.landing}>Edit the previous shot's still (a landing){projection.options.landing ? ` · ${projection.options.landing.label}` : " · unavailable"}</option>
          </Select></Field>
          {shot.film && (projection.options.drawing || drawingUsed) && <p data-film-drawing-note="" className={cn("text-xs", draft.composition.source === "drawing" ? "text-warm" : "text-muted")}>{draft.composition.source === "drawing"
            ? "This still starts from the shot's sketch. In testing, Film stills made that way lost their place every time. To keep the place, use the board location."
            : "The sketch is this shot's plan on the Board. It is not offered here because, in testing, Film stills made from a sketch lost their place every time."}</p>}
          {draft.composition.source === "location" && (projection.options.locations?.length ?? 0) > 1 && <Field label="Which place"><Select aria-label="Board place" disabled={!!busy} value={draft.composition.locationId ?? ""} onChange={event => change({ ...draft, composition: event.target.value ? { source: "location", text: draft.composition.text, locationId: event.target.value } : { source: "location", text: draft.composition.text } })}>
            <option value="">Choose a place</option>{projection.options.locations!.map(place => <option key={place.locationId} value={place.locationId}>{place.name}</option>)}
          </Select></Field>}
          {/* Which picture of the place: its wide, or a kept angle the project froze beside it. Only kept views are offered. */}
          {chosenPlace && ((chosenPlace.views?.length ?? 0) > 0 || chosenView) && <Field label="Which view of the place"><Select aria-label="View of the place" disabled={!!busy} value={chosenView ?? ""} onChange={event => change({ ...draft, composition: { source: "location", text: draft.composition.text, locationId: chosenPlace.locationId, ...(event.target.value ? { view: event.target.value as StillLocationViewId } : {}) } })}>
            <option value="">Wide</option>{chosenView && !chosenPlace.views?.some(entry => entry.view === chosenView) && <option value={chosenView} disabled>{stillLocationViewLabel(chosenView)} · not kept</option>}{(chosenPlace.views ?? []).map(entry => <option key={entry.view} value={entry.view}>{stillLocationViewLabel(entry.view, chosenPlace)}{planned?.locationId === chosenPlace.locationId && planned.view === entry.view ? " · planned" : ""}</option>)}
          </Select></Field>}
          {plannedNote && <p data-planned-location="" className="text-xs text-muted">{plannedNote}</p>}
          {compositionImage && <img src={viewUrl(compositionImage)} alt="Selected composition image" className="max-h-48 w-full rounded-lg bg-black object-contain" />}
          <Textarea aria-label="Composition words" value={draft.composition.text} disabled={!!busy} rows={3} onChange={event => change({ ...draft, composition: { ...draft.composition, text: event.target.value } })} placeholder="Place, pose, framing and what happens in this picture." />
        </section>
        <section className="space-y-3"><PanelTitle as="h3">Identity</PanelTitle><p className="text-xs text-muted">Choose the exact frozen view for each cast member. A drawing, plate, or board location uses one of the image slots.</p>
          <a href={`/projects/${encodeURIComponent(project.id)}?stage=references&shot=${encodeURIComponent(shot.id)}`} className="inline-block text-xs text-accent">Change cast in References</a>
          {castMismatch && <Button variant="ghost" disabled={!!busy} onClick={() => change({ ...draft, identities: projection.options.identities.map(character => draft.identities.find(identity => identity.characterId === character.characterId) ?? { characterId: character.characterId, view: character.views.find(view => view.view === "source")?.view ?? character.views[0]?.view ?? "source" }) })}>Reset identity list to current cast</Button>}
          {projection.options.identities.length === 0 && <p className="text-sm text-muted">No frozen character references. Add cast in References, or create an uncast image from words.</p>}
          {projection.options.identities.map(character => {
            const selected = draft.identities.find(i => i.characterId === character.characterId);
            const image = character.views.find(v => v.view === selected?.view);
            return <div key={character.characterId} className="rounded-lg border border-line p-3">
              <p className="text-sm font-medium">{character.name}</p>
              {selected && <div className="mt-3 flex items-start gap-3">{image && <img src={viewUrl(image.ref)} alt={`${character.name} selected ${selected.view} reference`} className="h-28 w-24 rounded bg-black object-contain" />}
                <Select aria-label={`View of ${character.name}`} disabled={!!busy} value={selected.view} onChange={event => change({ ...draft, identities: draft.identities.map(i => i.characterId === character.characterId ? { ...i, view: event.target.value as StillReferenceView } : i) })}>{!image && <option value={selected.view} disabled>Unavailable {selected.view}</option>}{character.views.map(view => <option key={view.view} value={view.view}>{view.view === "source" ? "Selected library source" : view.view === "body" ? "Full Body" : view.view === "side" ? "Side" : "Back"}</option>)}</Select>
              </div>}
            </div>;
          })}
          <Textarea aria-label="Subject words" disabled={!!busy} value={draft.subjectText} rows={2} onChange={event => change({ ...draft, subjectText: event.target.value })} placeholder="Optional subject details, in your words." />
        </section>
        <section className="space-y-3"><PanelTitle as="h3">Treatment</PanelTitle>
          <Select aria-label="Appearance source" disabled={!!busy} value={draft.treatment.mode} onChange={event => change({ ...draft, treatment: event.target.value === "reference" ? { mode: "reference", referenceInputIndex: 0, text: draft.treatment.text } : { mode: "custom", text: draft.treatment.text } })}>
            <option value="custom">Write the visual treatment</option><option value="reference" disabled={selectedImages.length === 0}>Keep a reference's appearance</option>
          </Select>
          {draft.treatment.mode === "reference" && <Select aria-label="Appearance reference" disabled={!!busy} value={draft.treatment.referenceInputIndex} onChange={event => change({ ...draft, treatment: { mode: "reference", referenceInputIndex: Number(event.target.value) as 0 | 1, text: draft.treatment.text } })}>{selectedImages.map((image, i) => <option key={i} value={i}>Image {i + 1} · {image.label}</option>)}</Select>}
          <Textarea aria-label="Treatment words" disabled={!!busy} value={draft.treatment.text} rows={3} onChange={event => change({ ...draft, treatment: { ...draft.treatment, text: event.target.value } })} placeholder="Photograph, cinema, paint, collage, illustration, or your own visual language." />
          <Button variant="subtle" disabled={!!busy || !projection.options.projectTreatment} onClick={() => change({ ...draft, treatment: { mode: "custom", text: projection.options.projectTreatment } })}>Copy project look into treatment</Button>
          <p className="text-xs text-muted">Copying is a visible draft edit. Later changes to the project look do not rewrite an accepted still instruction.</p>
        </section>
          </div>
        </details>
        {selectionIssue && <p role="alert" className="rounded-lg border border-warm/30 p-3 text-sm text-warm">{selectionIssue}</p>}
      </ProductionStep>}
      {projection && draft && <ProductionStep n={2} title="The exact instruction" state={instructionState} hint="These are the exact words submitted after review. The queue adds no style, anatomy or world instructions.">
          <Button variant="subtle" disabled={!!busy} onClick={() => change({ ...draft, exactInstruction: composeStillDirectionDraftInstruction(draft) }, true)}>Draft instruction from these choices</Button>
          <Textarea aria-label="Exact still instruction" disabled={!!busy} rows={8} value={draft.exactInstruction} onChange={event => change({ ...draft, exactInstruction: event.target.value })} />
          {/* WHILE THEY TYPE (owner's film, 2026-11-18): twelve of seventeen recorded Film instructions said "A figure", and the
              warning only appeared after Preview, one step past the box that fixes it. The preview below repeats it at review. */}
          {!preview && applyAdvisories(artistAuthoredInstruction(draft.exactInstruction), COMPOSITION_RULES).map((advisory) => (
            <p key={advisory.code} data-prompt-advisory={advisory.code} className="rounded-md border border-warm/40 bg-warm/5 px-2 py-1.5 text-xs leading-relaxed text-warm">
              <span className="font-semibold">&ldquo;{advisory.match}&rdquo;</span> — {advisory.message}
            </p>
          ))}
          {needsInstructionReview && <div className="space-y-2 rounded-lg border border-warm/40 p-3"><p className="text-sm text-warm">Your choices changed. Draft the instruction again, or deliberately keep your exact wording before previewing.</p><Button variant="subtle" disabled={!!busy} onClick={() => change(draft, true)}>Keep my exact wording</Button></div>}
      </ProductionStep>}
      {draft && <ProductionStep n={3} title="Review the inputs" state={reviewState} hint="See the exact images and words this still will use, then accept them. Accepting saves the direction; it renders nothing.">
      {draft && <Button variant="subtle" disabled={!!busy || loading || refreshing.current || !!selectionIssue || needsInstructionReview || !draft.exactInstruction.trim()} onClick={previewDirection}>{busy === "preview" ? <Spinner /> : null} Preview exact inputs and instruction</Button>}
      {preview && <section aria-label="Still direction preview" className="space-y-4 rounded-lg border border-accent/40 bg-accent/5 p-4">
        <PanelTitle as="h3">Review exactly what will be used</PanelTitle>
        <div className="grid grid-cols-2 gap-3">{preview.direction.inputs.map((input, index) => <figure key={index} className="min-w-0" title={`SHA-256: ${input.sha256}`}><img src={viewUrl(input.ref)} alt={`Image ${index + 1}: ${input.role}`} className="h-36 w-full rounded bg-black object-contain" /><figcaption className="mt-1 text-xs">Image {index + 1} · {input.role}{input.origin.kind === "character" ? ` · ${input.origin.view}` : input.origin.kind === "location" ? ` · ${stillLocationViewLabel(input.origin.view)} view` : ""}</figcaption></figure>)}</div>
        {preview.direction.inputs.length === 0 && <p className="text-xs text-muted">Text-only image. No reference images will be submitted.</p>}
        <pre className="whitespace-pre-wrap break-words text-sm leading-relaxed">{preview.direction.exactInstruction}</pre>
        {/*
         * Against the COMPOSED text, and this is the only place some of these
         * can be seen at all. The wardrobe-modifier leak is invisible in a
         * template because the character string is a variable there: a shot
         * asking for an extreme close-up of a hand composed to "...the man in
         * the black denim jacket over a black tee, dark jeans and black leather
         * boots hanging at his side" and returned a hand holding BOOTS
         * (MEASURED_REFERENCE 8ab). Nothing before this point had the sentence
         * to read.
         *
         * Advisory only. Accepting stays enabled -- the artist owns the words,
         * and the negation rule deliberately fires on innocent English, so each
         * finding quotes what it matched.
         */}
        {applyAdvisories(artistAuthoredInstruction(preview.direction.exactInstruction), COMPOSITION_RULES).map((advisory) => (
          <p key={advisory.code} className="rounded-md border border-warm/40 bg-warm/5 px-2 py-1.5 text-xs leading-relaxed text-warm">
            <span className="font-semibold">&ldquo;{advisory.match}&rdquo;</span> — {advisory.message}
          </p>
        ))}
        <p className="text-xs text-muted">{shot.stillEngine || projection?.stillEngineDefault?.offered !== false
          ? stillEngineLabel(shot.stillEngine, preview.direction.inputs.length > 0)
          /* No model on a machine whose default is not the 5090's: say what this machine's default is, never "Qwen Image Edit" (2026-09-28). */
          : projection?.stillEngineDefault?.label ?? stillEngineLabel(shot.stillEngine, preview.direction.inputs.length > 0)} · Accepting saves this direction. Rendering is a separate action.</p>
        <Button variant="primary" disabled={!!busy} onClick={acceptDirection}>{busy === "accept" ? <Spinner /> : null} Accept this still direction</Button>
      </section>}
      {projection?.accepted && <p className={cn("text-xs", dirty ? "text-warm" : "text-good")}>{dirty ? "Draft changes need a new preview and acceptance." : "Saved direction is ready for the next still."}</p>}
      </ProductionStep>}
      <ProductionStep n={4} title="Render" state={inFlight ? "current" : renderState} last hint="The accepted direction, drawn by the model below. You press it; nothing renders on its own."
        aside={inFlight ? <span className="inline-flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wider text-accent"><LiveDot /> {shot.status}</span> : undefined}>
      {projection && ((projection.stillEngines?.length ?? 0) > 0 || shot.stillEngine) && <Field label="Model that draws the still">
        <Select aria-label="Still model" disabled={!!busy || shot.status === "queued" || shot.status === "rendering"} value={shot.stillEngine ?? ""} onChange={event => {
          const next = (event.target.value || null) as StillEngine | null;
          void action("model", async () => { const generation = sourceGeneration.current; const result = await patchShot(project.id, shot.id, { stillEngine: next }); if (generation === sourceGeneration.current) onShotUpdated(result.shot); });
        }}>
          {/* Not offered where a shot is born with a model (klein on the DGX Spark, 2026-09-28); a shot with none still shows it. */}
          {(projection.stillEngineDefault?.offered !== false || !shot.stillEngine) && <option value="">{projection.stillEngineDefault?.label ?? "This machine's default still model"}</option>}
          {STILL_ENGINES.filter(entry => projection.stillEngines?.includes(entry.id) || entry.id === shot.stillEngine).map(entry => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
        </Select>
        <p className="mt-1 text-xs text-muted">{STILL_ENGINES.find(entry => entry.id === shot.stillEngine)?.hint ?? projection.stillEngineDefault?.hint ?? "The same accepted instruction and images, drawn by this machine's default model."} Changing the model does not change the accepted direction.</p>
      </Field>}
      <div className="flex flex-wrap items-center gap-3">
      <Button variant="primary" disabled={!!busy || loading || refreshing.current || !!selectionIssue || needsInstructionReview || projection?.status !== "ready" || dirty || !!preview || shot.status === "queued" || shot.status === "rendering"} onClick={renderAccepted}>{busy === "render" ? <Spinner /> : null} Render accepted still</Button>
      <RenderCostChip medium="still" />
      {latestRunId && <a href={`/runs/${encodeURIComponent(latestRunId)}`} className="block text-xs text-accent">Inspect the latest attempt</a>}
      </div>
      {(shot.status === "queued" || shot.status === "rendering") && <p className="text-sm text-accent">Shot {shot.status}. The project queue owns this work.</p>}
      </ProductionStep>
      </div>
    </Panel>
  </div>;
}
