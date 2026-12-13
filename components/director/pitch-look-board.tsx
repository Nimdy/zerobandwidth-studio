"use client";

import { useEffect, useMemo, useState } from "react";
import { AlignedCard, AlignedCards, Badge, Button, CardRow, PanelTitle, SectionLabel, Segmented, Select, Spinner } from "@/components/ui/primitives";
import type { PitchProofDrawOutcome, usePlanningActions } from "@/components/director/use-planning-actions";
import { RunStatusChip, useRunLiveTelemetry, useSecondClock, type RunLiveTelemetry } from "@/components/run-live-status";
import { ConceptRunProgress, directionFrameInFlight, directionFrameRunView, useConceptRuns } from "@/components/storyboard/direction-status";
import {
  fetchGpuBusy,
  fetchPitchProofEngines,
  fetchPlanningStage,
  listStyles,
  styleAssetUrl,
  viewUrl,
  type StoryboardConceptPreviewProjection,
  type StyleLibraryEntry,
} from "@/lib/api-client";
import {
  parseLookV1,
  pitchColourScript,
  pitchProofBlocks,
  pitchProofConcept,
  type LookV1,
  type PitchLetter,
  type PitchV1,
} from "@/lib/projects/planning/look-types";
import { effectiveSongSections } from "@/lib/projects/song-reading";
import { planningFindingPitchIndex, planningFindingWords, planningPlainWords, planningSectionNumber } from "@/lib/projects/planning/planning-card-model";
import type { PlanningFinding } from "@/lib/projects/planning/planning-findings";
import { STORYBOARD_CONCEPT_ENGINES, type StoryboardConceptEngine, type StoryboardConceptV1 } from "@/lib/projects/storyboard-board-types";
import type { Character, Project } from "@/lib/projects/types";
import { formatClock } from "@/lib/utils";
import { worldConceptBlocks } from "@/lib/projects/world-concepts";

type Planning = ReturnType<typeof usePlanningActions>;

/** How often the look board asks whether heavy work holds the GPU (the Board copy's own interval). */
export const LOOK_GPU_POLL_MS = 5_000;

const list = <T,>(value: readonly T[] | undefined | null): readonly T[] => (Array.isArray(value) ? value : []);
const nameOf = (characters: readonly Character[], id: string) => characters.find((character) => character.id === id)?.name ?? id;
const engineLabel = (concept: StoryboardConceptV1) => STORYBOARD_CONCEPT_ENGINES.find((entry) => entry.id === (concept.engine ?? "z-image-turbo"))?.label ?? null;

/**
 * THE ROWS OF A PITCH CARD, in order (the owner's red lines, 2026-09-26). Every card renders every
 * row, empty or not, and the board's grid gives each row one height across the three cards (CSS
 * subgrid), so Palette, Colour across the song, Places, Cast and the actions start on one line. A
 * section added outside a CardRow, or a row one card lacks, breaks that; the look-board test reads
 * this list against each card's children.
 */
export const PITCH_CARD_ROWS = ["head", "logline", "frames", "progress", "frames-note", "palette", "colour", "set-pieces", "medium", "world", "law", "places", "cast", "details", "findings", "actions", "blocked"] as const;

const NO_REFERENCE = "No character reference is bound at the pitch stage";
/** Said once per card, under the frames, so no tile grows taller than its neighbours. */
function noReferenceNote(frames: readonly number[]): string {
  const which = frames.length === 1 ? `frame ${frames[0]} draws its figure` : `frames ${frames.slice(0, -1).join(", ")} and ${frames.at(-1)} draw their figures`;
  return `${NO_REFERENCE}: ${which} from the words alone. Identity is proved after casting.`;
}
/** An undrawn proof's ground: its place's colours, dimmed under the frame's words. A colour cue, never a picture claim. */
function placeFill(pitch: PitchV1, placeId: string): string {
  const group = list(pitch.places).find((place) => place.id === placeId)?.paletteGroup;
  const hexes = list(pitch.palette).filter((colour) => colour.group === group).map((colour) => colour.hex);
  if (hexes.length === 0) return "repeating-linear-gradient(135deg, transparent 0 4px, rgba(127,127,127,0.18) 4px 8px)";
  return hexes.length === 1 ? hexes[0] : `linear-gradient(135deg, ${hexes.join(", ")})`;
}

/**
 * THE THREE PITCHES AS LOOK BOARDS (design §4.8, S7; the owner, 2026-09-25):
 * each pitch side by side with four drawable key frames, its palette with
 * every colour's role in words, and its colour across the song. The pictures
 * are proofs: each key frame drawn on the concept lane from the pitch's own
 * words only (`pitchProofBlocks`: medium, capture, the colours of the
 * frame's place by name, the frame's words), one receipted Run at a time, on
 * the artist's labelled button. The exact words each picture reads are on
 * its tile, so the preview is the instruction. Proofs show whether the
 * MEDIUM lands; no character reference is bound, and nothing here is an
 * identity claim.
 */
export function PitchLookBoard({ project, look, artifactId, characters, draft, busy, blocked, onChoose, planning, findings = [] }: {
  project: Project;
  /** The shown version's content, as stored; parsed here as the stage parses it. */
  look: LookV1 | unknown;
  /** The version shown: its pitches' words are what the proofs are drawn from. */
  artifactId: string;
  characters: readonly Character[];
  draft: boolean;
  busy: string | null;
  /** Why this pitch cannot be chosen now (a cast block, an unacknowledged block), or null. */
  blocked: (index: number) => string | null;
  onChoose: (letter: string) => void;
  /** The workspace's planning actions; without them the proofs are shown but not drawn from here. */
  planning?: Planning;
  /** The shown version's findings: each one about a pitch is shown in that pitch's own row (2026-09-27). */
  findings?: readonly PlanningFinding[];
}) {
  const projectId = project.id;
  /*
   * THE VERSION AS THE STAGE PARSES IT. An artist's edit is stored as written
   * (a colour name in its own case, a place named rather than keyed), and the
   * prepare route composes the proofs from the parsed pitch; composing them
   * here from the raw words would look for pictures under other words.
   */
  const parsed = useMemo(() => parseLookV1(look), [look]);
  const pitches = parsed.ok ? parsed.value.pitches : [];
  const chosenLetter = parsed.ok ? parsed.value.chosen : null;
  /* ONE PITCH AT A TIME BELOW lg (2026-09-27): stacked at 390px the three cards ran 1,545, 1,103 and 1,253px tall, so
     B began 1,558px below A and C 2,673px below it (Love Has a Shape, measured). The switch picks which card shows;
     from lg all three sit side by side and the switch is gone. */
  const [shown, setShown] = useState<PitchLetter | null>(null);
  const shownLetter = shown ?? chosenLetter ?? pitches[0]?.letter ?? null;
  const concepts = useMemo(() => project.storyboardBoard?.concepts ?? [], [project.storyboardBoard?.concepts]);
  const drawing = planning?.drawing ?? [];
  const [engines, setEngines] = useState<readonly StoryboardConceptEngine[]>([]);
  const [engine, setEngine] = useState<StoryboardConceptEngine | null>(null);
  const [gpuBusy, setGpuBusy] = useState<string | null>(null);
  const [running, setRunning] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ readonly letter: string; readonly settled: number; readonly total: number } | null>(null);
  const [notes, setNotes] = useState<readonly string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [moods, setMoods] = useState<ReadonlyMap<number, string>>(new Map());
  const [styles, setStyles] = useState<ReadonlyMap<string, StyleLibraryEntry>>(new Map());
  const canDraw = Boolean(planning);
  /* A pitch committed to one of the artist's styles shows that entry's name and its Playground proof. */
  const styleIds = pitches.flatMap((pitch) => (pitch.styleId ? [pitch.styleId] : [])).join(",");
  useEffect(() => {
    if (!styleIds) return;
    let live = true;
    listStyles()
      .then((entries) => { if (live) setStyles(new Map(entries.map((entry) => [entry.id, entry]))); })
      .catch(() => undefined);
    return () => { live = false; };
  }, [styleIds]);

  useEffect(() => {
    if (!canDraw) return;
    let live = true;
    fetchPitchProofEngines(projectId)
      .then((answer) => { if (live) { setEngines(answer.engines); setEngine((current) => current ?? answer.defaultEngine); } })
      .catch(() => undefined);
    return () => { live = false; };
  }, [projectId, canDraw]);
  useEffect(() => {
    if (!canDraw) return;
    let live = true;
    const read = () => { void fetchGpuBusy().then((answer) => { if (live) setGpuBusy(answer); }).catch(() => { /* unknown reads as free; admission still guards */ }); };
    read();
    const timer = setInterval(read, LOOK_GPU_POLL_MS);
    return () => { live = false; clearInterval(timer); };
  }, [canDraw, running]);
  /* The accepted song notes' moods, so each section of the colour script says what the song does there. */
  useEffect(() => {
    let live = true;
    fetchPlanningStage(projectId, "song-notes", "")
      .then((answer) => {
        const accepted = answer.versions.find((version) => version.status === "accepted");
        const rows = (accepted?.content as { sectionMoods?: readonly { sectionIndex: number; mood: string }[] } | undefined)?.sectionMoods;
        if (live) setMoods(new Map(list(rows).map((row) => [row.sectionIndex, row.mood])));
      })
      .catch(() => undefined);
    return () => { live = false; };
  }, [projectId]);

  const proofs = pitches.map((pitch) => pitch.keyFrames.map((_, frameIndex) => pitchProofConcept(concepts, pitch, frameIndex)));
  const tracked = proofs.flat().filter((concept): concept is StoryboardConceptV1 => directionFrameInFlight(concept, drawing)).map((concept) => concept.id);
  const runs = useConceptRuns(projectId, tracked);
  const renderingProjection = tracked.map((id) => runs[id]).find((projection): projection is StoryboardConceptPreviewProjection => projection?.phase === "rendering") ?? null;
  const livePrompt = renderingProjection ? renderingProjection.run?.promptId ?? renderingProjection.run?.id ?? renderingProjection.runId : null;
  const live = useRunLiveTelemetry(livePrompt, livePrompt !== null);
  const now = useSecondClock(tracked.length > 0);
  const sections = useMemo(() => new Map(effectiveSongSections(project.song).map((section) => [section.index, section])), [project.song]);

  const inFlight = tracked.length > 0;
  const undrawnTotal = proofs.flat().filter((concept) => !concept?.art).length;
  const drawBlocked = !canDraw || running !== null || !!busy || !!gpuBusy || inFlight;

  async function draw(letters: readonly PitchLetter[], redraw: boolean) {
    if (!planning || running) return;
    setRunning(letters.join("")); setError(null); setNotes([]);
    const lines: string[] = [];
    try {
      for (const letter of letters) {
        const result: PitchProofDrawOutcome = await planning.actions.drawPitchProofs(artifactId, letter, { ...(engine ? { engine } : {}), redraw },
          (settled, total) => setProgress({ letter, settled, total }));
        lines.push(result.total === 0 ? `Pitch ${letter}'s proofs are already drawn.` : `Pitch ${letter}: ${result.drawn} of ${result.total} proofs drawn.`);
        if (result.stopped) {
          lines.push(`Stopped at ${result.stopped}. Nothing after it was started; draw again once the GPU is free.`);
          break;
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "The proofs could not be drawn.");
    } finally {
      setRunning(null); setProgress(null); setNotes(lines);
    }
  }

  return <div className="space-y-3">
    <div className="flex flex-wrap items-center gap-2">
      <p className="min-w-[16rem] flex-1 text-xs text-muted">
        Each key frame is drawn from the pitch&apos;s own words: its medium, its surface line, the colours of the frame&apos;s place and the frame&apos;s words, nothing else. The proofs show whether the medium lands; no character reference is bound yet.
      </p>
      {canDraw && engines.length > 1 && <label className="flex items-center gap-2 text-xs">
        <span className="whitespace-nowrap text-muted">Draw the proofs with</span>
        <Select aria-label="Proof model" value={engine ?? ""} disabled={running !== null} onChange={(event) => setEngine(event.target.value as StoryboardConceptEngine)} size="sm" inline className="max-w-full">
          {STORYBOARD_CONCEPT_ENGINES.filter((entry) => engines.includes(entry.id)).map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
        </Select>
      </label>}
      {canDraw && <Button size="sm" variant="warm" disabled={drawBlocked || undrawnTotal === 0}
        title={undrawnTotal === 0 ? "Every proof is drawn; draw one pitch again from its own button." : "Every proof not drawn yet, pitch by pitch, one Run each on the concept lane."}
        onClick={() => void draw(pitches.map((pitch) => pitch.letter), false)}>
        {running && running.length > 1 ? <Spinner /> : null} Draw all three looks · GPU
      </Button>}
    </div>
    {canDraw && gpuBusy && !running && <p className="text-xs text-warm">The GPU is busy: {gpuBusy}. Drawing waits until it is free.</p>}
    {progress && <p role="status" className="flex items-center gap-2 text-xs text-muted"><Spinner /> Pitch {progress.letter} · {progress.settled} of {progress.total} proofs settled. Keep this tab open while it draws.</p>}
    {notes.length > 0 && <div role="status" className="space-y-0.5 text-xs">{notes.map((line, index) => <p key={index} className={/^Stopped/.test(line) ? "text-warm" : "text-muted"}>{line}</p>)}</div>}
    {error && <p role="alert" className="text-xs text-danger">{error}</p>}
    {!parsed.ok && <p role="alert" className="text-xs text-danger">This version cannot be read as three pitches: {parsed.error}</p>}
    {pitches.length > 1 && shownLetter && <div className="flex min-w-0 items-center gap-2 lg:hidden">
      <Segmented semantics="tabs" size="sm" label="Pitch shown" value={shownLetter} onChange={setShown} options={pitches.map((pitch) => ({ id: pitch.letter, label: chosenLetter === pitch.letter ? `${pitch.letter} · chosen` : pitch.letter, title: pitch.title }))} />
      <span className="min-w-0 truncate text-xs text-muted">{pitches.find((pitch) => pitch.letter === shownLetter)?.title}</span>
    </div>}
    <AlignedCards rows={PITCH_CARD_ROWS.length} className="lg:grid-cols-3">
      {pitches.map((pitch, index) => <PitchCard key={pitch.letter} pitch={pitch} proofs={proofs[index]} chosen={chosenLetter === pitch.letter} shownBelowLg={pitch.letter === shownLetter}
        characters={characters} draft={draft} busy={busy} why={blocked(index)} canDraw={canDraw} drawBlocked={drawBlocked}
        drawing={drawing} runs={runs} live={live} now={now} sections={sections} moods={moods}
        style={pitch.styleId ? styles.get(pitch.styleId) ?? null : null}
        findings={findings.filter((finding) => planningFindingPitchIndex(finding) === index)} content={look}
        onDraw={(redraw) => void draw([pitch.letter], redraw)} onChoose={() => onChoose(pitch.letter)} />)}
    </AlignedCards>
  </div>;
}

function PitchCard({ pitch, proofs, chosen, shownBelowLg, characters, draft, busy, why, canDraw, drawBlocked, drawing, runs, live, now, sections, moods, style, findings, content, onDraw, onChoose }: {
  pitch: PitchV1;
  proofs: readonly (StoryboardConceptV1 | null)[];
  chosen: boolean;
  /** The card the A/B/C switch shows below lg; the others wait behind it. From lg every card shows. */
  shownBelowLg: boolean;
  characters: readonly Character[];
  draft: boolean;
  busy: string | null;
  why: string | null;
  canDraw: boolean;
  drawBlocked: boolean;
  drawing: readonly string[];
  runs: Readonly<Record<string, StoryboardConceptPreviewProjection>>;
  live: RunLiveTelemetry;
  now: number;
  sections: ReadonlyMap<number, { readonly start: number; readonly end: number }>;
  moods: ReadonlyMap<number, string>;
  /** The library entry of the style this pitch commits to, once read; null while unread or when it names none. */
  style: StyleLibraryEntry | null;
  /** This pitch's own findings, and the version they were raised on (for its names). */
  findings: readonly PlanningFinding[];
  content: unknown;
  onDraw: (redraw: boolean) => void;
  onChoose: () => void;
}) {
  const frames = pitch.keyFrames.map((frame, frameIndex) => ({ frame, frameIndex, blocks: pitchProofBlocks(pitch, frameIndex), concept: proofs[frameIndex] ?? null }));
  const undrawn = frames.filter(({ concept }) => !concept?.art).length;
  const groupHex = (group: string) => pitch.palette.find((entry) => entry.group === group)?.hex ?? null;
  const castFrames = frames.filter(({ frame }) => frame.presence === "cast").map(({ frameIndex }) => frameIndex + 1);
  /*
   * EVERY SECTION IS A ROW, EMPTY OR NOT (the owner's red lines, 2026-09-26): the board's grid
   * lines each CardRow up with the same row of the other two pitches, so Palette, Colour across
   * the song, Places, Cast and the actions start on one line across A, B and C. A row's content
   * is `cond ? <x/> : null`, never a bare string, so an empty row stays `:empty`.
   */
  return <AlignedCard aria-label={`Pitch ${pitch.letter}`} tone={chosen ? "chosen" : "default"} className={shownBelowLg ? "text-xs" : "text-xs max-lg:hidden"}>
    <CardRow name="head" className="flex items-start justify-between gap-2">
      <PanelTitle as="h4">{pitch.letter} · {pitch.title}</PanelTitle>
      {chosen ? <Badge tone="good">chosen</Badge> : null}
    </CardRow>
    <CardRow name="logline"><p className="text-sm italic leading-relaxed">{pitch.logline}</p></CardRow>
    <CardRow name="frames">
      <div role="group" aria-label={`Pitch ${pitch.letter} key frames`} className="grid grid-cols-2 gap-2">
        {frames.map(({ frame, frameIndex, blocks, concept }) => {
          const view = directionFrameRunView(concept, drawing, runs);
          return <figure key={frameIndex} aria-label={`Key frame ${frameIndex + 1}: ${frame.title}`} className="min-w-0">
            {/* The tile does not clip: the proof's link fills it, and the focus ring (.focusable, 1px outside the
                link) must show on all four sides. The picture and the undrawn ground round and clip themselves. */}
            <div className="@container relative aspect-video rounded-md bg-bg ring-1 ring-inset ring-line">
              {concept?.art
                ? <a href={viewUrl(concept.art.ref)} target="_blank" rel="noreferrer" title="Open the proof at full size" className="focusable block size-full rounded-md">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={viewUrl(concept.art.ref, { width: 640 })} alt={frame.words} loading="lazy" className="size-full rounded-md object-cover" />
                </a>
                : <div className={`absolute inset-0 overflow-hidden rounded-md p-2 ${view ? "opacity-40" : ""}`}>
                  <div aria-hidden className="absolute inset-0 opacity-50" style={{ background: placeFill(pitch, frame.placeId) }} />
                  <div aria-hidden className="absolute inset-0 bg-linear-to-t from-panel via-panel/80 to-panel/40" />
                  {/* As many lines as the tile holds at its width (a 16:9 tile 116px wide holds three); the whole words are in the disclosure below.
                      No padding on the clamped line box itself: a clamp clips at its padding edge, so the next line showed through its padding. */}
                  <p className="relative line-clamp-3 text-2xs leading-snug text-fg/85 @min-[8.75rem]:line-clamp-4 @min-[11rem]:line-clamp-5 @min-[13rem]:line-clamp-6">{frame.words}</p>
                </div>}
              {view && <RunStatusChip view={view} live={view.phase === "rendering" ? live : null} now={now} />}
            </div>
            {/* The chip sits on the caption, never over the tile (over an undrawn tile it hid the words' first line), and wraps under the title on a narrow tile. */}
            <figcaption className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-2xs" title={`${frameIndex + 1} · ${frame.title} · ${frame.size}${concept?.art ? ` · ${engineLabel(concept)}` : ""}`}>
              <span className="min-w-0 truncate"><span className="font-medium">{frameIndex + 1} · {frame.title}</span> · {frame.size}{concept?.art ? ` · ${engineLabel(concept)}` : ""}</span>
              {frame.presence === "cast" ? <span title={NO_REFERENCE} className="shrink-0 rounded bg-warm/10 px-1 py-px text-3xs font-semibold uppercase tracking-wider text-warm">no reference</span> : null}
            </figcaption>
            <details className="text-2xs text-muted">
              <summary className="cursor-pointer">Words the model reads</summary>
              <p className="mt-1 whitespace-pre-wrap font-mono leading-snug text-fg">{worldConceptBlocks(blocks)}</p>
            </details>
          </figure>;
        })}
      </div>
    </CardRow>
    <CardRow name="progress">
      <ConceptRunProgress label={`Pitch ${pitch.letter} drawing status`} heading="Drawing proofs" concepts={proofs.filter((concept): concept is StoryboardConceptV1 => concept !== null)}
        drawing={drawing} runs={runs} live={live} now={now} rows={frames.map(({ frame, concept }) => ({ title: frame.title, conceptId: concept?.id ?? null }))} />
    </CardRow>
    <CardRow name="frames-note">{castFrames.length > 0 ? <p className="text-2xs leading-snug text-warm">{noReferenceNote(castFrames)}</p> : null}</CardRow>
    <CardRow name="palette">
      <SectionLabel>Palette</SectionLabel>
      <ul aria-label={`Pitch ${pitch.letter} palette`} className="mt-1.5 grid grid-cols-[repeat(auto-fill,minmax(4.75rem,1fr))] gap-1.5">
        {/* Every role in full (design §4.8): the words say what the colour paints, so they are never clamped or left to a tooltip.
            The palette row is one height across the three cards through the subgrid; a long role makes that row taller, not shorter words. */}
        {list(pitch.palette).map((colour, index) => <li key={index} className="min-w-0 overflow-hidden rounded-md bg-panel-2/60">
          <span aria-hidden className="block h-8 shadow-[inset_0_0_0_1px_rgb(0_0_0/0.28)]" style={{ backgroundColor: colour.hex }} />
          <span className="block px-1.5 pt-1 text-meta font-medium leading-tight">{colour.name}</span>
          <span className="block break-words px-1.5 pb-1 text-2xs leading-snug text-muted">{colour.role}</span>
        </li>)}
      </ul>
    </CardRow>
    <CardRow name="colour"><ColourScript pitch={pitch} sections={sections} moods={moods} /></CardRow>
    <CardRow name="set-pieces"><SetPieces pitch={pitch} /></CardRow>
    <CardRow name="medium"><PitchMedium pitch={pitch} style={style} /></CardRow>
    <CardRow name="world"><p>{pitch.worldSentence}</p></CardRow>
    <CardRow name="law"><p><span className="text-muted">Visual law:</span> {pitch.visualLaw}</p></CardRow>
    <CardRow name="places">
      <SectionLabel>Places</SectionLabel>
      <ul className="mt-1.5 space-y-1">{list(pitch.places).map((place, index) => <li key={index} className="flex gap-1.5">
        <span aria-hidden className="mt-0.5 inline-block size-2.5 shrink-0 rounded-full border border-line" style={{ backgroundColor: groupHex(place.paletteGroup) ?? undefined }} />
        <span><span className="font-medium">{place.name}</span> ({place.kind}, {place.timeOfDay}{place.scale ? `, ${place.scale}` : ""}): {place.oneLine}</span>
      </li>)}</ul>
    </CardRow>
    <CardRow name="cast">
      <SectionLabel>Cast · {pitch.castForm}</SectionLabel>
      <ul className="mt-1.5 space-y-1">
        {list(pitch.cast).length === 0 && <li>Nobody is cast.</li>}
        {list(pitch.cast).map((entry, index) => <li key={index}>{"characterId" in entry
          ? <><span className="font-medium">{nameOf(characters, entry.characterId)}</span> as {entry.form}: {entry.why}</>
          : <><span className="font-medium text-warm">Needs {entry.needs}</span>: {entry.why}</>}</li>)}
      </ul>
    </CardRow>
    <CardRow name="details">
      <details className="text-muted">
        <summary className="cursor-pointer">The idea, each key frame&apos;s words and the risks</summary>
        <div className="mt-1 space-y-1 text-fg">
          <p>{pitch.idea}</p>
          <p><span className="text-muted">Structure:</span> {pitch.structure?.name}{pitch.structure?.meaning ? ` · ${pitch.structure.meaning}` : ""}</p>
          <ol className="space-y-0.5">{list(pitch.keyFrames).map((frame, index) => <li key={index}><span className="font-medium">{index + 1} · {frame.title}</span> · {frame.size}: {frame.words}</li>)}</ol>
          {list(pitch.risks).length > 0 && <p className="text-muted">Risk: {list(pitch.risks).map((risk) => risk.what).join(" ")}</p>}
        </div>
      </details>
    </CardRow>
    {/* Each finding about this pitch sits in its own card, beside what it is about, in words: no raw path (2026-09-27). */}
    <CardRow name="findings">{findings.length > 0 ? <>
      <SectionLabel>Findings · {findings.length}</SectionLabel>
      <PlanningFindingList findings={findings} content={content} withinPitch ruled className="mt-1.5" label={`Pitch ${pitch.letter} findings`} />
    </> : null}</CardRow>
    {/* The decision leads; drawing is the secondary action. The one gold button on the board is "Draw all three looks". */}
    <CardRow name="actions" className="flex flex-wrap items-center gap-2">
      {(draft || !chosen) && <Button size="sm" variant={draft ? "primary" : "subtle"} disabled={!!busy || !!why} onClick={onChoose}>
        {busy === `choose-${pitch.letter}` ? <Spinner /> : null} {draft ? `Choose ${pitch.letter}` : `Choose ${pitch.letter} instead`}
      </Button>}
      {canDraw && <Button size="sm" variant={undrawn > 0 ? "subtle" : "ghost"} disabled={drawBlocked}
        title={undrawn > 0 ? "The key frames not drawn yet, one Run each on the concept lane, from this pitch's own words." : "All four again on fresh seeds; the pictures here are replaced."}
        onClick={() => onDraw(undrawn === 0)}>
        {undrawn > 0 ? "Draw the look · GPU" : "Draw again · GPU"}
      </Button>}
    </CardRow>
    <CardRow name="blocked">{why && (draft || !chosen) ? <p className="text-warm">{why}</p> : null}</CardRow>
  </AlignedCard>;
}

/**
 * WHAT THE MUSIC DOES TO THE PICTURE (the wow lab, 2026-09-25): each set
 * piece as the thing it happens to and its ONE change, in the section it
 * happens in, listed as text under the four proofs (a picture proof of a set
 * piece needs an edit path the concept lane does not have yet); what
 * each layer and voice is on screen; and how the film escalates. A pitch
 * written before these existed has none, and shows nothing here.
 */
function SetPieces({ pitch }: { pitch: PitchV1 }) {
  const pieces = list(pitch.setPieces);
  const layers = list(pitch.layersVisible);
  const escalation = pitch.escalation ?? null;
  if (pieces.length === 0 && layers.length === 0 && !escalation) return null;
  return <div className="space-y-1.5">
    {pieces.length > 0 && <>
      <SectionLabel>Set pieces</SectionLabel>
      <ol aria-label={`Pitch ${pitch.letter} set pieces`} className="space-y-1.5">
        {pieces.map((piece, index) => <li key={index} className="border-l-2 border-line py-0.5 pl-2">
          <span className="font-medium">Section {planningSectionNumber(piece.sectionIndex)} · {piece.name}</span> <span className="text-muted">({piece.kind})</span>
          <p className="text-meta leading-snug text-muted">In {list(pitch.places).find((place) => place.id === piece.placeId)?.name ?? piece.placeId}, to {piece.substrate}</p>
          <p className="text-meta leading-snug">Then: {piece.change}</p>
        </li>)}
      </ol>
    </>}
    {layers.length > 0 && <p><span className="text-muted">The music on screen:</span> {layers.map((row) => `${planningPlainWords(row.layer)}: ${row.thing}`).join(" · ")}</p>}
    {escalation && <p><span className="text-muted">Escalation:</span> {[escalation.scale, escalation.colour, escalation.cutRate].filter(Boolean).join(" · ")}</p>}
  </div>;
}

/**
 * THE COMMITTED LOOK (2026-09-26): the medium, the surface line every still of
 * a made medium is finished with (a photograph has none: it is finished by its
 * light), and, when the pitch is one of the artist's Style Playground entries,
 * that entry's name and the proof the Playground rendered of it. Its words are
 * the entry's, byte for byte.
 */
export function PitchMedium({ pitch, style }: { pitch: PitchV1; style: StyleLibraryEntry | null }) {
  const photographic = pitch.medium?.family === "photographic";
  const name = pitch.styleName ?? style?.name ?? pitch.styleId ?? "";
  return <div className="space-y-1">
    <p><span className="text-muted">Medium:</span> {pitch.medium?.phrase} ({pitch.medium?.family})</p>
    <p><span className="text-muted">Surface:</span> {pitch.capture ?? (photographic ? "none; a photograph is finished by its light" : "none written")}</p>
    {pitch.styleId && <div className="flex items-start gap-2">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {style?.proof && <img src={styleAssetUrl(style.proof)} alt={`${name}: its Style Playground proof`} loading="lazy" className="h-16 w-24 shrink-0 rounded border border-line object-cover" />}
      <p>
        <span className="text-muted">Style:</span> <span className="font-medium">{name}</span>, from the Style Playground, its words carried as written
        {style && !style.proof ? " · no proof rendered yet" : ""}
      </p>
    </div>}
  </div>;
}

/**
 * THE PITCH'S COLOUR ACROSS THE SONG: one cell per section its palette arc
 * colours, as wide as the section runs when the song is read, filled with
 * that section's palette group and numbered where a key frame falls.
 */
function ColourScript({ pitch, sections, moods }: {
  pitch: PitchV1;
  sections: ReadonlyMap<number, { readonly start: number; readonly end: number }>;
  moods: ReadonlyMap<number, string>;
}) {
  const cells = pitchColourScript(pitch);
  if (cells.length === 0) return null;
  const timed = cells.map((cell) => sections.get(cell.sectionIndex) ?? null);
  const first = timed[0];
  const last = timed[timed.length - 1];
  return <figure aria-label={`Pitch ${pitch.letter} colour script`}>
    <SectionLabel>Colour across the song</SectionLabel>
    <ol className="mt-1.5 flex h-9 overflow-hidden rounded-md border border-line">
      {cells.map((cell, index) => {
        const section = timed[index];
        const width = section ? Math.max(0.5, section.end - section.start) : 1;
        const fill = cell.colours.length === 0
          ? "repeating-linear-gradient(135deg, transparent 0 4px, rgba(127,127,127,0.25) 4px 8px)"
          : cell.colours.length === 1 ? cell.colours[0].hex : `linear-gradient(to bottom, ${cell.colours.map((colour) => colour.hex).join(", ")})`;
        const describe = [
          `Section ${planningSectionNumber(cell.sectionIndex)}${section ? ` · ${formatClock(section.start)}–${formatClock(section.end)}` : ""}`,
          cell.group ? `${cell.group}: ${cell.colours.map((colour) => colour.name).join(", ")}` : "no colour set for this section",
          ...cell.keyFrames.map((frameIndex) => `key frame ${frameIndex + 1}, ${pitch.keyFrames[frameIndex].title}`),
          ...(moods.get(cell.sectionIndex) ? [`the song: ${moods.get(cell.sectionIndex)}`] : []),
        ].join(" · ");
        return <li key={cell.sectionIndex} title={describe} aria-label={describe} style={{ flexGrow: width, flexBasis: 0, background: fill }}
          className="relative flex min-w-0 items-center justify-center gap-0.5 border-l border-black/30 first:border-l-0">
          {cell.keyFrames.map((frameIndex) => <span key={frameIndex} className="inline-flex size-4 items-center justify-center rounded-full bg-black/70 text-3xs font-semibold text-white">{frameIndex + 1}</span>)}
        </li>;
      })}
    </ol>
    <p className="mt-0.5 flex justify-between text-2xs text-muted">
      <span>{first ? formatClock(first.start) : "Start of the song"}</span>
      <span>Numbers mark the key frames</span>
      <span>{last ? formatClock(last.end) : "End"}</span>
    </p>
  </figure>;
}

/**
 * FINDINGS, IN WORDS (2026-09-27): where each one is and what it asks, as
 * `planningFindingWords` says it, never the `name[n].field` path the checks
 * write. A gate or block is warm, a report muted. `ruled` inside a card (a left
 * rule, not a third box level), boxed on the planning card itself.
 */
export function PlanningFindingList({ findings, content, withinPitch = false, ruled = false, label = "Findings", className = "" }: {
  findings: readonly PlanningFinding[];
  content: unknown;
  withinPitch?: boolean;
  ruled?: boolean;
  label?: string;
  className?: string;
}) {
  return <ul aria-label={label} className={`space-y-1 ${className}`}>
    {findings.map((finding, index) => {
      const words = planningFindingWords(finding, content, { withinPitch });
      const tone = finding.severity === "report" ? "text-muted" : "text-warm";
      const frame = ruled
        ? `border-l-2 py-0.5 pl-2 ${finding.severity === "report" ? "border-line" : "border-warm/60"}`
        : `rounded border px-2 py-1 ${finding.severity === "report" ? "border-line" : "border-warm/40 bg-warm/5"}`;
      return <li key={index} className={`${frame} text-meta leading-relaxed ${tone}`}>
        <span className="font-medium">{words.severity}</span> <span className="font-mono text-2xs">{words.code}</span> · {words.where ? <>{words.where}: </> : null}{words.message}
        {words.match ? <> · “{words.match}”</> : null}{words.source ? <> · from {words.source}</> : null}
      </li>;
    })}
  </ul>;
}
