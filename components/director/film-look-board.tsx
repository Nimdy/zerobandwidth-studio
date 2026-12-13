"use client";

import { useEffect, useState } from "react";
import { Badge, Button, PanelTitle, panelSurface, Select, Spinner } from "@/components/ui/primitives";
import type { usePlanningActions } from "@/components/director/use-planning-actions";
import { PlanningFindingList } from "@/components/director/pitch-look-board";
import { fetchPitchProofEngines, fetchGpuBusy, viewUrl } from "@/lib/api-client";
import { filmPitchProofConcept } from "@/lib/projects/planning/film-look-proofs";
import type { FilmLookV1, FilmPitchV1 } from "@/lib/projects/planning/film-look-types";
import { planningFindingPitchIndex } from "@/lib/projects/planning/planning-card-model";
import type { PlanningFinding } from "@/lib/projects/planning/planning-findings";
import { STORYBOARD_CONCEPT_ENGINES, type StoryboardConceptEngine } from "@/lib/projects/storyboard-board-types";
import type { Character, Project } from "@/lib/projects/types";
import { cn } from "@/lib/utils";

function FilmPalette({ pitch, label }: { pitch: FilmPitchV1; label: string }) {
  return <ul className="grid grid-cols-[repeat(auto-fit,minmax(7rem,1fr))] gap-2" aria-label={label}>
    {pitch.palette.map((colour, at) => <li key={at} className="min-w-0 overflow-hidden rounded-md ring-1 ring-line">
      <span className="block h-10" style={{ backgroundColor: colour.hex }} />
      <div className="space-y-0.5 p-2"><p className="font-medium">{colour.name}</p><p className="text-muted">{colour.role}</p></div>
    </li>)}
  </ul>;
}

/** A pitch's colours as one field of light, in its palette's order: the mood board's ground. A colour cue, never a picture claim. */
function moodField(pitch: FilmPitchV1): string {
  const hexes = pitch.palette.map((colour) => colour.hex).filter((hex) => /^#[0-9a-f]{3,8}$/i.test(hex));
  if (hexes.length === 0) return "linear-gradient(120deg, var(--color-accent), var(--color-brand-violet), var(--color-brand-magenta))";
  const stops = hexes.length === 1 ? [hexes[0], hexes[0]] : hexes;
  return `linear-gradient(120deg, ${stops.map((hex, at) => `${hex} ${Math.round((at / (stops.length - 1)) * 100)}%`).join(", ")})`;
}

/**
 * THE PITCH AS A MOOD BOARD (owner, 2026-11-16: "make this … thing cutting edge"): its colours as a field of light
 * with its letter over it, a drawn proof in its place once one exists, then its title, its line and what inspires it.
 * The words that decide it (medium and palette) stay open under it; the rest is one press away. Decoration only: the
 * field is the pitch's own palette and draws nothing.
 */
function MoodBand({ pitch, proof }: { pitch: FilmPitchV1; proof: string | null }) {
  return <div aria-hidden className="relative h-32 overflow-hidden" style={{ backgroundImage: moodField(pitch) }}>
    {/* eslint-disable-next-line @next/next/no-img-element */}
    {proof && <img src={proof} alt="" className="absolute inset-0 h-full w-full object-cover" />}
    <div className="absolute inset-0 bg-linear-to-t from-bg/85 via-bg/20 to-transparent" />
    <span className="absolute bottom-1 left-3 font-mono text-5xl font-semibold leading-none text-fg drop-shadow-[0_2px_12px_rgb(0_0_0/0.6)]">{pitch.letter}</span>
    <span className="absolute inset-x-0 bottom-0 flex h-1.5">{pitch.palette.map((colour, at) => <span key={at} className="flex-1" style={{ backgroundImage: `linear-gradient(${colour.hex}, ${colour.hex})` }} />)}</span>
  </div>;
}

function ChosenFilmOverview({ project, pitch }: { project: Project; pitch: FilmPitchV1 }) {
  const proofs = pitch.keyFrames.flatMap((frame, index) => {
    const proof = filmPitchProofConcept(project.storyboardBoard?.concepts ?? undefined, pitch, index);
    return proof?.art ? [{ frame, art: proof.art }] : [];
  });
  const recordedRequest = pitch.keyFrames.some((_, index) => {
    const proof = filmPitchProofConcept(project.storyboardBoard?.concepts ?? undefined, pitch, index);
    return !!proof?.artRunId || !!proof?.renderError;
  });
  return <section aria-label="Chosen Film direction overview" className={cn(panelSurface(2, "chosen"), "overflow-hidden text-xs")}>
    <MoodBand pitch={pitch} proof={null} />
    <div className="space-y-3 p-4">
    <header className="flex flex-wrap items-center gap-2"><PanelTitle as="h3">{pitch.letter} · {pitch.title}</PanelTitle><Badge tone="good">Chosen direction</Badge></header>
    <p className="whitespace-pre-wrap text-sm leading-relaxed text-fg/90">{pitch.logline}</p>
    <FilmPalette pitch={pitch} label="Chosen direction palette" />
    <dl className="grid gap-3 md:grid-cols-2">
      <div><dt className="font-medium">Inspiration and framing</dt><dd className="mt-1 whitespace-pre-wrap text-muted">{pitch.medium.phrase}{pitch.capture !== null ? ` · ${pitch.capture}` : ""}</dd></div>
      <div><dt className="font-medium">World</dt><dd className="mt-1 whitespace-pre-wrap text-muted">{pitch.worldSentence}</dd></div>
    </dl>
    <div><p className="font-medium">Visual inspiration</p><ul className="mt-1 flex flex-wrap gap-2">{pitch.anchors.map((anchor, index) => <li key={index} className="rounded bg-panel-2 px-2 py-1">{anchor}</li>)}</ul></div>
    <details><summary className="focusable cursor-pointer text-muted">Direction idea and visual law</summary><div className="mt-2 space-y-2 whitespace-pre-wrap"><p>{pitch.idea}</p><p>{pitch.visualLaw}</p></div></details>
    {proofs.length > 0 ? <div className="space-y-2"><p className="font-medium">Recorded concept proofs</p><div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">{proofs.map(({ frame, art }, index) => <figure key={index} className="space-y-1">
      <a href={viewUrl(art.ref)} target="_blank" rel="noreferrer" aria-label={`Inspect concept proof: ${frame.title}`}><img src={viewUrl(art.ref, { width: 640 })} alt={`${pitch.letter}: ${frame.title}`} className="aspect-video w-full rounded object-contain" /></a><figcaption className="text-muted">{frame.title}</figcaption>
    </figure>)}</div><p className="text-muted">Proofs explore medium and composition; no character reference is bound at the pitch stage.</p></div>
      : <p className="text-muted">{recordedRequest ? "No concept proof images are available. Recorded requests and findings remain in the comparison below." : "Concept proof images have not been generated. Your written direction and palette are preserved; images require a separate GPU action."}</p>}
    </div>
  </section>;
}

/** Distinct Film proposals; existing concept admission/serial drawing owner remains authoritative. */
export function FilmLookBoard({ project, look, artifactId, characters, draft, locked = false, busy, blocked, onChoose, planning, findings = [], historical = false }: {
  project: Project; look: FilmLookV1; artifactId: string; characters: readonly Character[];
  draft: boolean; locked?: boolean; busy: string | null; blocked: (index:number) => string | null; onChoose: (letter:string) => void;
  planning?: ReturnType<typeof usePlanningActions>;
  findings?: readonly PlanningFinding[];
  historical?: boolean;
}) {
  const [choices,setChoices] = useState<readonly StoryboardConceptEngine[]>([]);
  const [engine,setEngine] = useState<StoryboardConceptEngine | null>(null);
  const [drawing,setDrawing] = useState<string | null>(null);
  const [progress,setProgress] = useState<string | null>(null);
  const [error,setError] = useState<string | null>(null);
  const [gpu,setGpu] = useState<string | null>(null);
  useEffect(() => { let live = true;
    void fetchPitchProofEngines(project.id,"film-look").then((value) => { if(live){setChoices(value.engines);setEngine(value.defaultEngine);} }).catch((e) => {if(live)setError(e instanceof Error?e.message:"Proof models could not be read.");});
    const read = () => { void fetchGpuBusy().then((value) => {if(live)setGpu(value);}).catch(() => {}); };
    read(); const timer = setInterval(read,5000); return () => {live=false;clearInterval(timer);};
  },[project.id]);
  async function draw(letter:string,redraw:boolean) {
    if(!planning || drawing) return; setDrawing(letter);setError(null);setProgress(null);
    try { const result = await planning.actions.drawPitchProofs(artifactId,letter,{stage:"film-look",...(engine?{engine}:{}),...(redraw?{redraw:true}:{})},(done,total) => setProgress(`${done} of ${total} drawn`));
      setProgress(`${result.drawn} drawn${result.stopped?` · stopped: ${result.stopped}`:""}`);
    } catch(e) {setError(e instanceof Error?e.message:"Proof drawing failed.");} finally {setDrawing(null);}
  }
  const name = (id:string) => characters.find((row) => row.id===id)?.name ?? id;
  if(!Array.isArray(look.pitches) || look.pitches.length!==3) return <p role="alert">This version does not contain three Film choices. Read its JSON history.</p>;
  const chosen = !draft && !historical ? look.pitches.find(pitch => pitch.letter === look.chosen) : null;
  /* Three mood boards side by side wherever the stage holds them (a container query: beside the Director the column is narrower than the window). */
  const comparison = <div className="@container min-w-0"><div className="grid min-w-0 gap-4 @3xl:grid-cols-3">
      {(look.pitches as readonly FilmPitchV1[]).map((pitch,index) => { const refusal = blocked(index); const proofs = pitch.keyFrames.map((_,at) => filmPitchProofConcept(project.storyboardBoard?.concepts ?? undefined,pitch,at));
        const firstProof = proofs.find(proof => !!proof?.art)?.art?.ref ?? null;
        const available = proofs.filter(proof => !!proof?.art).length;
        const requested = proofs.filter(proof => !proof?.art && !!proof?.artRunId && !proof.renderError).length;
        const failed = proofs.filter(proof => !proof?.art && !!proof?.renderError).length;
        const proofStatus = [available ? `${available} of ${pitch.keyFrames.length} available` : null,
          failed ? `${failed} failed request${failed===1?"":"s"}` : null, requested ? `${requested} requested; results unavailable` : null].filter(Boolean).join(" · ") || "not generated";
        const pitchFindings = findings.filter(finding => planningFindingPitchIndex(finding) === index);
        return <article key={pitch.letter} aria-label={`Film pitch ${pitch.letter}`}
          className={cn(panelSurface(2, look.chosen === pitch.letter && !historical ? "chosen" : "default"), "flex min-w-0 flex-col overflow-hidden text-xs [overflow-wrap:anywhere] transition duration-200 hover:border-accent/50 hover:shadow-[0_24px_60px_-34px_var(--color-accent)]")}>
          <MoodBand pitch={pitch} proof={firstProof ? viewUrl(firstProof, { width: 640 }) : null} />
          <div className="flex min-w-0 flex-1 flex-col gap-3 p-3.5">
          <header className="space-y-2">
            <div className="flex flex-wrap items-center gap-2"><PanelTitle as="h4">{pitch.letter} · {pitch.title}</PanelTitle>{look.chosen===pitch.letter&&<Badge tone="good">chosen</Badge>}</div>
            <div className="flex flex-wrap gap-2">
              {(draft || look.chosen!==pitch.letter)&&<Button size="sm" variant="primary" disabled={locked||!!busy||!!drawing||!!refusal} onClick={() => onChoose(pitch.letter)}>Choose {pitch.letter}{draft ? "" : " instead"}</Button>}
              {planning&&<Button size="sm" disabled={!!busy||!!drawing||!!gpu||choices.length===0} onClick={() => void draw(pitch.letter,false)}>{drawing===pitch.letter?<Spinner/>:null} Generate {pitch.letter} proofs · GPU</Button>}
              {planning&&available>0&&<Button size="sm" variant="ghost" disabled={!!busy||!!drawing||!!gpu||choices.length===0} onClick={() => void draw(pitch.letter,true)}>Redraw {pitch.letter} proofs · GPU</Button>}
            </div>
            <p className="text-muted">{pitch.keyFrames.length} proposed proof frames · {available} images available{failed ? ` · ${failed} failed request${failed===1?"":"s"}` : ""}{requested ? ` · ${requested} requested, results unavailable` : ""}</p>
          </header>
          <p className="whitespace-pre-wrap text-sm leading-relaxed text-fg/90">{pitch.logline}</p>
          {pitch.anchors.length > 0 && <ul aria-label={`Pitch ${pitch.letter} inspiration`} className="flex flex-wrap gap-1.5">
            {pitch.anchors.map((anchor, at) => <li key={at} className="rounded-full bg-panel-2 px-2.5 py-0.5 text-muted">{anchor}</li>)}
          </ul>}
          {refusal&&<p className="text-warm">{refusal}</p>}
          <div className="mt-auto space-y-2 border-t border-line pt-3 [&_summary]:cursor-pointer [&_summary]:text-muted [&_summary:hover]:text-fg">
          {pitchFindings.length > 0 && <details><summary>{historical ? "Historical findings · not current blockers" : "Review notes"} · {pitchFindings.length}</summary>
          <section aria-label={`Pitch ${pitch.letter} review findings`} className="space-y-1 pt-2">
            <p className="font-medium">{historical ? "Historical findings · not current blockers" : "Review findings"}</p>
            <PlanningFindingList findings={pitchFindings} content={look} withinPitch ruled label={`Pitch ${pitch.letter} findings`} />
          </section></details>}
          <details open><summary>Medium and palette</summary><div className="space-y-2 pt-2">
          <p><span className="text-muted">Medium:</span> <span className="whitespace-pre-wrap">{pitch.medium.phrase}</span>{pitch.capture!==null&&<> · <span className="whitespace-pre-wrap">{pitch.capture}</span></>}</p>
          <FilmPalette pitch={pitch} label={`Pitch ${pitch.letter} palette`} />
          </div></details>
          <details><summary>Optional proof images · {proofStatus}</summary>
          <div className="space-y-3 pt-2">{pitch.keyFrames.map((frame,at) => <figure key={at} className="space-y-1">
            {proofs[at]?.art ? <img src={viewUrl(proofs[at]!.art!.ref, { width: 640 })} alt={`${pitch.letter}: ${frame.title}`} className="aspect-video w-full rounded object-contain" /> : <p className="text-muted">{proofs[at]?.renderError ? `Proof request failed: ${proofs[at]!.renderError}` : proofs[at]?.artRunId ? "Proof requested; result unavailable" : "Optional proof not generated"}</p>}
            <figcaption>{frame.title} · {frame.size}{frame.presence==="ensemble"?` · ${(frame.characterIds??[]).map(name).join(" + ")}`:""}</figcaption><p className="whitespace-pre-wrap">{frame.words}</p>
          </figure>)}</div></details>
          <details><summary>Direction details</summary><div className="space-y-2 pt-2">
            <p className="whitespace-pre-wrap">{pitch.idea}</p><p className="whitespace-pre-wrap">{pitch.worldSentence}</p><p className="whitespace-pre-wrap">{pitch.visualLaw}</p>
            <p><span className="text-muted">Visual inspiration:</span> {pitch.anchors.join(" · ")}</p>
            <ul>{pitch.places.map((place) => <li key={place.id}>{place.name}: {place.oneLine}</li>)}</ul>
            <ol>{pitch.story.map((scene,at) => <li key={scene.sceneId}>Scene {at+1}: <span className="whitespace-pre-wrap">{scene.intention}</span></li>)}</ol>
            <ul>{pitch.cast.map((cast,at) => <li key={at}>{"characterId" in cast?name(cast.characterId):`Needed: ${cast.needs}`} · {cast.why}</li>)}</ul>
            <ul>{pitch.risks.map((risk,at) => <li key={at}>{risk.what} · {risk.axis}</li>)}</ul>
          </div></details>
          <details><summary>Recorded proposal</summary><p className="mt-2 text-muted">Artifact {artifactId}</p><pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap break-words font-mono text-meta">{JSON.stringify(pitch,null,2)}</pre></details>
          </div>
          {locked&&<p className="text-muted">Unlock this version to choose another pitch.</p>}
          </div>
        </article>;
      })}
    </div></div>;
  return <div className="min-w-0 space-y-3">
    <p className="text-xs font-medium">{historical ? "Recorded written proposals · history" : draft ? "Written proposals complete · pending your review" : "Recorded pitch selection"}</p>
    <p className="text-xs text-muted">{historical ? `${look.chosen ? `Recorded direction choice: ${look.chosen}.` : "Recorded proposals with no chosen direction."} Proposal details and proof records are preserved.`
      : chosen ? `Your chosen direction ${chosen.letter} is retained. Comparison and GPU proof actions are optional below.`
      : `${look.chosen ? `Proposed direction: ${look.chosen}.` : "Next stage: awaiting your direction choice."} Choose A, B or C explicitly. Proof images are optional and use a separate GPU action.`}</p>
    <p className="text-xs text-muted">Proofs test the medium and composition from words; no character reference is bound at the pitch stage.</p>
    {chosen && <ChosenFilmOverview project={project} pitch={chosen} />}
    {choices.length > 1 && <label className="flex flex-wrap items-center gap-2 text-xs">Proof model <Select value={engine??""} disabled={!!drawing} onChange={(event) => setEngine(event.target.value as StoryboardConceptEngine)} size="sm" inline>
      {choices.map((id) => <option key={id} value={id}>{STORYBOARD_CONCEPT_ENGINES.find((row) => row.id===id)?.label??id}</option>)}
    </Select></label>}
    {gpu && <p className="text-xs text-warm">GPU busy: {gpu}</p>}
    {progress && <p role="status" className="text-xs">{progress}</p>}{error && <p role="alert" className="text-xs text-danger">{error}</p>}
    {chosen ? <details aria-label="Compare Film directions"><summary className="focusable cursor-pointer text-xs font-medium">Compare A, B and C · details and proof actions</summary><div className="mt-3">{comparison}</div></details> : comparison}
  </div>;
}
