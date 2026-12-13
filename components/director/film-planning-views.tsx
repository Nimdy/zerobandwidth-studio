"use client";

import { PanelTitle } from "@/components/ui/primitives";
import type { FilmNotesReadingV1 } from "@/lib/projects/planning/film-notes";
import type { FilmScenePlanV1 } from "@/lib/projects/planning/film-plan";
import type { FilmShotProposalV1 } from "@/lib/projects/planning/film-shot-proposal";
import { blockingSceneOfSlot, continuityFindings, screenSide, type FilmBlocking, type FilmBlockingSetupV1, type FilmSceneBlockingV1, type FilmSceneBlockingV2, type FilmShotContinuityV1 } from "@/lib/projects/planning/film-continuity";
import { plannableLocationFromDescriptor, setupStillLocationView } from "@/lib/projects/still-location-view";
import type { Character, Project } from "@/lib/projects/types";

const list = <T,>(rows: readonly T[] | undefined): readonly T[] => Array.isArray(rows) ? rows : [];
const exact = "whitespace-pre-wrap break-words [overflow-wrap:anywhere]";
/** These are readable recorded values, not a new interpretation/parser or acceptance owner. */
export function FilmNotesView({ reading }: { reading: FilmNotesReadingV1 }) {
  const notes = reading.notes;
  if (!notes?.source) return <p role="alert">This version has no recorded Film source. Open its JSON history.</p>;
  return <div className="min-w-0 space-y-3 text-xs">
    <p>{list(reading.coverage?.pages).length} source pages read. Coverage preserves every page; review the scene and dialogue interpretation below.</p>
    {list(notes.scenes).map((scene) => <section key={scene.id} className="space-y-2 border-t border-line pt-2">
      <PanelTitle as="h4">Scene {scene.order + 1}{scene.heading ? ` · ${notes.source[scene.heading.field].slice(scene.heading.start,scene.heading.end)}` : " · heading unresolved"}</PanelTitle>
      <p>Duration: {scene.duration ? `${notes.source[scene.duration.value.field].slice(scene.duration.value.start,scene.duration.value.end)} seconds declared in the source` : "unresolved; no duration inferred"}.</p>
      {list(scene.dialogue).map((line) => <div key={line.id}>
        <p className="text-muted">{line.speakerText ?? "Speaker cue unresolved"} · unvoiced · recording needed</p>
        <blockquote className={exact}>{line.text}</blockquote>
      </div>)}
    </section>)}
    {list(notes.ambiguities).length > 0 && <section aria-label="Unresolved Film readings" className="space-y-2 text-warm">
      <PanelTitle as="h4">Unresolved readings</PanelTitle>
      {notes.ambiguities.map((row) => <div key={row.id}><p>{row.reason}</p>{row.spans.map((span,index) => <blockquote className={exact} key={index}>{notes.source[span.field].slice(span.start,span.end)}</blockquote>)}</div>)}
    </section>}
    <details><summary>Exact source pages</summary><div className="space-y-3 pt-2">{list(reading.coverage?.pages).map((page,index) => <section key={page.pageId}>
      <PanelTitle as="h4">Page {index + 1} · {page.field}{page.continuedBefore || page.continuedAfter ? " · continued line; interpretation needs review" : ""}</PanelTitle>
      <pre className={exact}>{page.text}</pre>
    </section>)}</div></details>
  </div>;
}

export function FilmScenePlanView({ plan }: { plan: FilmScenePlanV1 }) {
  if (!plan.clock) return <p role="alert">This version has no recorded Film clock.</p>;
  return <div className="min-w-0 space-y-3 text-xs">
    <p>{plan.clock.fps} fps · {plan.totalFrames ?? "unresolved"} total frames · target {plan.target ? `${plan.target.durationFrames} frames (${plan.target.decimalSeconds} seconds)` : "not set"} · {plan.status}</p>
    {list(plan.conflicts).map((conflict,index) => <p role="alert" className="text-warm" key={index}>{conflict}</p>)}
    {list(plan.scenes).map((scene) => <section className="space-y-1 border-t border-line pt-2" key={scene.sceneId}>
      <PanelTitle as="h4">Scene {scene.sceneNumber} · start {scene.startFrame ?? "unresolved"} · {scene.durationFrames ?? "unresolved"} frames</PanelTitle>
      <p className={exact}>{scene.intention}</p>
      <p className="text-muted">{scene.timing.origin === "declared" ? `Source duration ${scene.timing.conversion.decimalSeconds} seconds, rounded once to ${scene.timing.conversion.durationFrames} frames.` : `${scene.timing.origin}: ${scene.timing.reason}`}</p>
      <ol>{list(scene.slots).map((slot) => <li key={slot.slot}>Shot {slot.slot + 1}: {slot.durationFrames} frames, scene offset {slot.startFrame} · {slot.placeId} · <span className={exact}>{slot.intention}</span></li>)}</ol>
    </section>)}
    <p className="text-muted">Accepting this plan keeps these integer frames. No duration is scaled to fit the target, and no recorded speech is implied. Generated clips can differ in length; review actual clip timing on Edit.</p>
  </div>;
}

/* ------------------------------------------------------------------ the blocking, in plain words */

const the = (phrase: string) => /^(?:the|a|an)\s/i.test(phrase) ? phrase : `the ${phrase}`;
const ACROSS: Readonly<Record<string, string>> = { "-2": "against the left wall", "-1": "left of centre", "0": "in the centre", "1": "right of centre", "2": "against the right wall" };
const DEEP = ["at the front", "in the middle", "at the back"] as const;
function setupWords(setup: Pick<FilmBlockingSetupV1, "kind" | "from" | "toward">): string {
  if (setup.kind === "wide") return `Wide, toward ${the(setup.toward)}`;
  if (setup.kind === "side") return `Side, from beside the ${setup.from} wall toward ${the(setup.toward)}`;
  return `Closer, on ${the(setup.toward)}`;
}
const PURPOSE: Readonly<Record<FilmShotContinuityV1["purpose"], string>> = { establish: "Establishes the place", action: "Action", reaction: "Reaction", insert: "Insert", pov: "Point of view" };
const CUT: Readonly<Record<FilmShotContinuityV1["cut"], string>> = { "scene-start": "opens the scene", continuous: "continuous cut", "match-on-action": "match on action", eyeline: "eyeline cut",
  "cut-in": "cut in", "cut-out": "cut out", reaction: "reaction cut", "time-cut": "time cut" };
const SIDE: Readonly<Record<string, string>> = { left: "on the left of frame", right: "on the right of frame", centre: "in the centre of frame", off: "out of this view" };

/**
 * A SCENE'S BLOCKING, READ: the furniture where the wide sees it, the line and the side the camera keeps to, each view
 * with whether its picture is kept, and where each person enters, moves and leaves. Planning only: none of it is a word
 * a picture is drawn from.
 */
export function FilmBlockingView({ blocking, characters, project }: { blocking: FilmBlocking; characters: readonly Character[]; project: Pick<Project, "locationDescriptors"> }) {
  const scenes: readonly FilmSceneBlockingV1[] | null = Array.isArray(blocking?.scenes) ? blocking.scenes : null;
  if (!scenes) return <p role="alert">This version has no recorded blocking. Open its JSON history.</p>;
  const name = (id: string) => characters.find((row) => row.id === id)?.name ?? id;
  const end = (id: string) => characters.some((row) => row.id === id) ? name(id) : the(id);
  return <div className="min-w-0 space-y-3 text-xs" aria-label="Film blocking">
    <p>Where everyone stands and moves in each scene, and the views it is covered from. Planning only: the shot list keeps to it, and no word of it reaches a picture.</p>
    {scenes.map((scene, index) => {
      const descriptor = scene.locationId ? project.locationDescriptors?.[scene.locationId] : undefined;
      const location = scene.locationId ? plannableLocationFromDescriptor(scene.locationId, descriptor) : null;
      const kept = (setup: FilmBlockingSetupV1) => !!location && (setup.kind === "wide" || !!setupStillLocationView({ setup, location }).view);
      const shots = scene.slotCount === 1 ? `shot ${scene.firstSlot + 1}` : `shots ${scene.firstSlot + 1}–${scene.firstSlot + scene.slotCount}`;
      /* film-blocking@2: the zones were measured from the place's picture, and what it does not show has none. */
      const unseen = blocking.version === 2 && Array.isArray((scene as FilmSceneBlockingV2).unseen) ? (scene as FilmSceneBlockingV2).unseen : null;
      return <section key={`${scene.directorSceneId}:${scene.placeId}:${index}`} className="space-y-2 border-t border-line pt-2" aria-label={`Blocking of scene ${index + 1}`}>
        <PanelTitle as="h4">{`Scene ${index + 1} · ${descriptor?.name ?? scene.placeId} · ${shots} · ${scene.timeOfDay}`}</PanelTitle>
        <p><span className="text-muted">{unseen ? "The place, as its picture shows it:" : "The place:"}</span> {`${scene.zones.map((zone) => `${the(zone.furniture)} ${DEEP[zone.depth] ?? ""}, ${ACROSS[String(zone.x)] ?? ""}`).join("; ")}.`}</p>
        {unseen && unseen.length > 0 && <p className="text-warm">{`Not in its picture, so nobody stands there: ${unseen.map(the).join(", ")}.`}</p>}
        <p><span className="text-muted">The line</span> {`runs between ${end(scene.axis.a)} and ${end(scene.axis.b)}; the camera keeps to ${scene.cameraSide === "near" ? "the wide's side" : "the far side"} of it.`}</p>
        <ul className="space-y-0.5" aria-label="Views">{scene.setups.map((setup) => <li key={setup.id}>
          {`${setup.id} · ${setupWords(setup)}${setup.facetId ? ` (${setup.facetId})` : ""} · `}<span className={kept(setup) ? "text-good" : "text-warm"}>{kept(setup) ? "view kept" : "not drawn yet"}</span>
        </li>)}</ul>
        {scene.cast.length === 0 ? <p className="text-muted">Nobody is in this scene.</p>
          : <ul className="space-y-0.5" aria-label="Paths">{scene.cast.map((row) => <li key={row.characterId}>
            {`${name(row.characterId)}: enters by ${the(row.entry)}${row.path.map((step) => `; by the end of shot ${step.slot + 1}, at ${the(step.zone)}`).join("")}${row.exit ? `; leaves by ${the(row.exit)}` : "; stays to the end"}.`}
          </li>)}</ul>}
      </section>;
    })}
  </div>;
}

/** One shot's continuity, read: its purpose and cut, its view, where each person is on screen and moves, and what breaks. */
function ShotContinuity({ shot, blocking, findings, name }: {
  shot: FilmShotProposalV1["plan"]["shots"][number]; blocking: FilmBlocking;
  findings: readonly { readonly code: string; readonly message: string }[]; name: (id: string) => string;
}) {
  const continuity = shot.continuity!;
  const scene = blockingSceneOfSlot(blocking, shot.slot);
  const setup = scene?.setups.find((row) => row.id === continuity.setupId) ?? null;
  return <div className="space-y-1" aria-label={`Continuity of shot ${shot.slot + 1}`}>
    <p>{`${PURPOSE[continuity.purpose] ?? continuity.purpose} · ${CUT[continuity.cut] ?? continuity.cut} · view ${continuity.setupId}${setup ? ` (${setupWords(setup).toLowerCase()})` : ""}`}</p>
    {continuity.cast.length > 0 && <ul className="space-y-0.5">{continuity.cast.map((row) => {
      const side = scene && setup && row.inFrame ? SIDE[screenSide(row.start.zone, setup, scene)] : "not in frame";
      const move = row.start.zone === row.end.zone ? `at ${the(row.start.zone)}` : `${the(row.start.zone)} → ${the(row.end.zone)}`;
      return <li key={row.characterId}>{`${name(row.characterId)} ${side} · ${move}${row.end.holding ? ` · holding ${row.end.holding}` : ""}`}</li>;
    })}</ul>}
    {findings.length > 0 && <ul className="space-y-0.5 text-warm" aria-label={`Continuity findings for shot ${shot.slot + 1}`}>{findings.map((finding, index) => <li key={index}>{finding.message}</li>)}</ul>}
  </div>;
}

export function FilmShotProposalView({ proposal, characters }: { proposal: FilmShotProposalV1; characters: readonly Character[] }) {
  if (!proposal.plan || !proposal.preview) return <p role="alert">This historical Film plan has no recorded preview. Create and review a new proposal before projecting or building it.</p>;
  const name = (id: string) => characters.find((row) => row.id === id)?.name ?? id;
  const blocking = proposal.plan.version === 2 && proposal.plan.blocking && list(proposal.plan.shots).every((shot) => !!shot.continuity) ? proposal.plan.blocking : null;
  const findings = blocking ? continuityFindings({ shots: proposal.plan.shots.map((shot) => ({ slot: shot.slot, title: shot.title, visual: shot.visual, continuity: shot.continuity! })) }, blocking,
    { stills: Object.fromEntries(list(proposal.preview.shots).map((row) => [row.slot, row.stillInstruction])) }) : [];
  return <div className="min-w-0 space-y-3 text-xs">
    <p>{proposal.plan.durationFrames} frames at {proposal.plan.fps} fps. These are instruction drafts. Board approval and build preserve them; later Still review accepts the exact instruction and ordered images.</p>
    {blocking && <p className="text-muted">Planned from this scene&apos;s blocking: each person&apos;s side of frame is computed from where they stand and the view, and each shot starts where the one before left them.</p>}
    {list(proposal.plan.shots).map((shot) => {
      const preview = proposal.preview.shots.find((row) => row.shotId === shot.id);
      const presence = shot.visual.presence;
      const cast = presence.kind === "ensemble" ? presence.members.map((person) => person.characterId) : presence.kind === "cast" || presence.kind === "cast-distant" ? [presence.characterId] : [];
      return <section key={shot.id} className="space-y-2 border-t border-line pt-2">
        <PanelTitle as="h4">Shot {shot.slot + 1} · {shot.title}</PanelTitle>
        <p>Start {shot.startFrame} · {shot.durationFrames} frames · seed {preview?.seed ?? "unavailable"}</p>
        <p>Ordered cast: {cast.length ? cast.map(name).join(" → ") : "no bound identities"}.</p>
        {blocking && shot.continuity && <ShotContinuity shot={shot} blocking={blocking} name={name} findings={findings.filter((finding) => finding.path.startsWith(`shots[${shot.slot}]`))} />}
        {preview && <dl className="space-y-2">
          <div><dt className="text-muted">Sketch instruction</dt><dd className={exact}>{preview.sketchPrompt}</dd></div>
          <div><dt className="text-muted">Still instruction draft</dt><dd className={exact}>{preview.stillInstruction}</dd></div>
          <div><dt className="text-muted">Motion instruction draft</dt><dd className={exact}>{preview.motionInstruction === "" ? "Empty instruction (intentional)" : preview.motionInstruction}</dd></div>
        </dl>}
        {list(shot.dialogue).map((row) => <div key={row.line.id} className="space-y-1">
          <p className="text-warm">Unvoiced · recording needed · {row.line.speakerText ?? "speaker cue unresolved"}</p>
          <blockquote className={exact}>{row.line.text}</blockquote>
          <p className="text-muted">{row.speakerBinding.origin === "artist" ? `Speaker identity chosen by you: ${name(row.speakerBinding.characterId)}.` : "Speaker identity unresolved; the cue alone does not choose a character."} No audio or measured speaking interval is attached.</p>
        </div>)}
        {shot.coverageLineIds.length > 0 && <p className="text-muted">References {shot.coverageLineIds.length} script lines assigned to another shot; this adds no repeated utterance or audio.</p>}
      </section>;
    })}
  </div>;
}
