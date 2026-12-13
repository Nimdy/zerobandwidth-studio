"use client";
import { useEffect, useMemo, useState } from "react";
import { AlignedCard, AlignedCards, Badge, Button, CardRow, Heading, PanelTitle, SectionLabel, Select, Spinner, Textarea } from "@/components/ui/primitives";
import type { usePlanningActions } from "@/components/director/use-planning-actions";
import { fetchStoryboardDirectionsState, viewUrl, type StoryboardConceptPreviewProjection } from "@/lib/api-client";
import { DirectionFrameDetail } from "@/components/storyboard/direction-frame-detail";
import { RunStatusChip, useRunLiveTelemetry, useSecondClock, type RunLiveTelemetry } from "@/components/run-live-status";
import { DirectionDrawProgress, DirectionsWritingProgress, directionFrameInFlight, directionFrameRunView, useConceptRuns } from "@/components/storyboard/direction-status";
import { formatClock } from "@/lib/utils";
import { projectBibleSource, projectBibleView } from "@/lib/projects/project-bible";
import { STORYBOARD_CONCEPT_ENGINES, type StoryboardConceptEngine, type StoryboardConceptV1, type StoryboardDirectionOptionV1 } from "@/lib/projects/storyboard-board-types";
import type { Project } from "@/lib/projects/types";

type Planning = ReturnType<typeof usePlanningActions>;

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, "0")}`;
const WRITING = "Writing Direction A, B and C";

/**
 * DIRECTION A / B / C ON THE LOOK STAGE (#167): the three whole designs side
 * by side, the way the owner's option cards read: title and logline, the
 * structure, the cast in their forms, four key frames, the emotion arc timed
 * to the piece, and the palette with roles. Writing the set is the local
 * brain; drawing an option's frames is the GPU, from its own button; choosing
 * one writes the look and the card.
 */
export function DirectionOptions({ project, planning }: { project: Project; planning: Planning }) {
  const { actions, drawing } = planning;
  const [busy, setBusy] = useState<string | null>(null);
  const [notes, setNotes] = useState<readonly string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState("");
  /* The models this machine draws frames with: klein and Z-Image on the DGX Spark, Z-Image alone elsewhere (owner, 2026-09-15). */
  const [engines, setEngines] = useState<readonly StoryboardConceptEngine[]>([]);
  const [engine, setEngine] = useState<StoryboardConceptEngine | null>(null);
  /* The frame opened in the reference window, the Canvas's own shape. */
  const [opened, setOpened] = useState<{ readonly optionId: string; readonly frameIndex: number } | null>(null);
  /* Reading the manifest: sections read, of how many, and when the section now being read began. */
  const [reading, setReading] = useState<{ readonly read: number; readonly total: number; readonly since: number } | null>(null);
  useEffect(() => {
    let live = true;
    fetchStoryboardDirectionsState(project.id)
      .then((answer) => { if (live) { setEngines(answer.engines); setEngine((current) => current ?? answer.defaultEngine); } })
      .catch(() => undefined);
    return () => { live = false; };
  }, [project.id]);
  const board = project.storyboardBoard ?? null;
  const directions = board?.directions ?? null;
  const bible = projectBibleView(projectBibleSource(project), project.bible);
  const concepts = useMemo(() => board?.concepts ?? [], [board?.concepts]);

  /* Every direction frame in flight, on this page or in the ledger, is followed; one draws at a time, and the live feed follows it. */
  const frameConcepts = useMemo(() => (directions?.options ?? []).flatMap((option) => option.frames.map((frame) => (frame.conceptId ? concepts.find((concept) => concept.id === frame.conceptId) ?? null : null))), [directions, concepts]);
  const tracked = frameConcepts.filter((concept): concept is StoryboardConceptV1 => directionFrameInFlight(concept, drawing)).map((concept) => concept.id);
  const runs = useConceptRuns(project.id, tracked);
  const renderingProjection = tracked.map((id) => runs[id]).find((projection): projection is StoryboardConceptPreviewProjection => projection?.phase === "rendering") ?? null;
  const livePrompt = renderingProjection ? renderingProjection.run?.promptId ?? renderingProjection.run?.id ?? renderingProjection.runId : null;
  const live = useRunLiveTelemetry(livePrompt, livePrompt !== null);
  const now = useSecondClock(tracked.length > 0 || reading !== null);

  async function run(label: string, work: () => Promise<readonly string[]>) {
    setBusy(label);
    setError(null);
    setNotes([]);
    try {
      setNotes(await work());
    } catch (e) {
      setError(e instanceof Error ? e.message : "That did not work.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <Heading as="h3">Direction A, B or C</Heading>
        <p className="mt-1 text-sm text-muted">
          Three whole designs written from everything you gave the Director. Choose one before anything else is generated: its world
          becomes the look, and its palette, arc and key frames become the card every later step reads.
        </p>
      </div>
      {bible.total === 0 ? (
        <p className="text-sm text-muted">Write the brief or paste the treatment first.</p>
      ) : !bible.complete ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-warm">The Director has read {bible.read} of {bible.total} sections of the manifest; the directions are written from all of it.</p>
          <Button size="sm" disabled={busy !== null} onClick={() => void run("Reading the manifest", async () => {
            setReading({ read: bible.read, total: bible.total, since: Date.now() });
            try {
              const read = await actions.readBible((done, total) => setReading({ read: done, total, since: Date.now() }));
              return [`Read ${read.read} of ${read.total} sections.`];
            } finally {
              setReading(null);
            }
          })}>{bible.read === 0 ? "Read the manifest" : "Read the rest"}</Button>
        </div>
      ) : (
        <div className="space-y-2">
          <Textarea aria-label="A note for the directions" rows={2} value={note} disabled={busy !== null} onChange={(event) => setNote(event.target.value)}
            placeholder="Optional: what to keep, what to change, or two to combine (A's world with C's structure)." className="text-xs" />
          <Button size="sm" variant={directions ? "ghost" : "primary"} disabled={busy !== null} onClick={() => void run(WRITING, async () => {
            const written = await actions.writeDirections(note);
            setNote("");
            return [`${written.directions.options.map((option) => `${option.letter}: ${option.title}`).join(" · ")}.`];
          })}>{directions ? "Write three new directions" : "Write the three directions"}</Button>
        </div>
      )}
      {reading ? (
        <p role="status" className="flex flex-wrap items-center gap-2 text-xs text-muted">
          <Spinner /> Reading section {Math.min(reading.read + 1, reading.total)} of {reading.total} on the local brain · {formatClock(Math.max(0, Math.floor((now - reading.since) / 1_000)))} on this section · {reading.read} read
        </p>
      ) : busy && busy !== WRITING && <p role="status" className="flex items-center gap-2 text-xs text-muted"><Spinner /> {busy}…</p>}
      <DirectionsWritingProgress projectId={project.id} asked={busy === WRITING} watch={bible.complete} onFinished={() => void actions.refreshBoard()} />
      {error && <p role="alert" className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">{error}</p>}
      {notes.length > 0 && !busy && <div className="space-y-1 text-xs">{notes.map((line, index) => <p key={index}>{line}</p>)}</div>}
      {directions && engines.length > 1 && (
        <label className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-muted">Draw the key frames with</span>
          <Select aria-label="Key frame model" value={engine ?? ""} disabled={busy !== null} onChange={(event) => setEngine(event.target.value as StoryboardConceptEngine)} size="sm" inline className="max-w-full">
            {STORYBOARD_CONCEPT_ENGINES.filter((entry) => engines.includes(entry.id)).map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
          </Select>
        </label>
      )}
      {directions && opened && (() => {
        const option = directions.options.find((candidate) => candidate.id === opened.optionId);
        if (!option) return null;
        const redraw = (words?: { subject: string; picture: string }) => void run(`Drawing ${option.letter}'s frame ${opened.frameIndex + 1} again`, async () => {
          await actions.redrawDirectionFrame(option.id, opened.frameIndex, { ...(engine ? { engine } : {}), ...(words ?? {}) });
          return [`${option.letter}'s frame ${opened.frameIndex + 1} is drawn again${words ? " with your words" : ""}.`];
        });
        return <DirectionFrameDetail key={`${option.id}:${opened.frameIndex}`} option={option} frameIndex={opened.frameIndex} concepts={concepts} engines={engines} engine={engine} busy={busy !== null} drawing={drawing}
          runs={runs} live={live} now={now}
          onEngine={setEngine} onNavigate={(frameIndex) => setOpened({ optionId: option.id, frameIndex })} onClose={() => setOpened(null)}
          onRegenerate={() => redraw()} onDrawWords={(words) => redraw(words)} />;
      })()}
      {directions && (
        <AlignedCards rows={DIRECTION_CARD_ROWS.length} from="xl" className="xl:grid-cols-3">
          {directions.options.map((option) => (
            <DirectionCard key={option.id} option={option} concepts={concepts} chosen={directions.chosenOptionId === option.id}
              anyChosen={directions.chosenOptionId !== null} busy={busy !== null} drawing={drawing} runs={runs} live={live} now={now}
              onDraw={(redraw) => void run(`Drawing ${option.letter}'s key frames`, async () => {
                const result = await actions.drawDirection(option.id, { ...(engine ? { engine } : {}), redraw });
                return [result.total === 0 ? `${option.letter}'s frames are already drawn.` : `${result.total - result.failures.length} of ${result.total} frames drawn.`, ...result.failures];
              })}
              onOpenFrame={(frameIndex) => setOpened({ optionId: option.id, frameIndex })}
              onChoose={() => void run(`Choosing ${option.letter}`, async () => {
                await actions.chooseDirection(option.id);
                return [`Direction ${option.letter}, ${option.title}, is the piece's direction.`];
              })} />
          ))}
        </AlignedCards>
      )}
    </div>
  );
}

/**
 * THE ROWS OF A DIRECTION CARD, in order: the same board as the three pitches, built twice (the audit's
 * finding, 2026-09-26), so it lines up the same way. Every card renders every row, empty or not, and the
 * grid gives each row one height across A, B and C from xl (CSS subgrid): the frames, the arc and the
 * actions start on one line.
 */
export const DIRECTION_CARD_ROWS = ["head", "logline", "structure", "cast", "frames", "progress", "arc", "world", "actions"] as const;

function DirectionCard({ option, concepts, chosen, anyChosen, busy, drawing, runs, live, now, onDraw, onOpenFrame, onChoose }: {
  option: StoryboardDirectionOptionV1;
  concepts: readonly StoryboardConceptV1[];
  chosen: boolean;
  anyChosen: boolean;
  busy: boolean;
  drawing: readonly string[];
  runs: Readonly<Record<string, StoryboardConceptPreviewProjection>>;
  live: RunLiveTelemetry;
  now: number;
  onDraw: (redraw: boolean) => void;
  onOpenFrame: (frameIndex: number) => void;
  onChoose: () => void;
}) {
  const frames = option.frames.map((frame) => ({ frame, concept: frame.conceptId ? concepts.find((concept) => concept.id === frame.conceptId) ?? null : null }));
  const undrawn = frames.filter(({ concept }) => !concept?.art).length;
  const inFlight = frames.some(({ concept }) => directionFrameInFlight(concept, drawing));
  /* A row's content is `cond ? <x/> : null`, never a bare string, so an empty row stays `:empty`. */
  return (
    <AlignedCard from="xl" aria-label={`Direction ${option.letter}`} tone={chosen ? "chosen" : "default"} className="text-xs">
      <CardRow from="xl" name="head" className="flex items-start justify-between gap-2">
        <PanelTitle as="h4">Direction {option.letter} · {option.title}</PanelTitle>
        {chosen ? <Badge tone="good">chosen</Badge> : null}
      </CardRow>
      <CardRow from="xl" name="logline"><p className="text-sm italic leading-relaxed">{option.logline}</p></CardRow>
      <CardRow from="xl" name="structure"><p className="text-muted"><span className="font-medium uppercase tracking-wider">{option.structure.name}</span>{option.structure.meaning ? ` · ${option.structure.meaning}` : ""}</p></CardRow>
      <CardRow from="xl" name="cast">{option.cast.length > 0 ? <p>{option.cast.map((member) => `${member.name}${member.form ? ` (${member.form})` : ""}`).join(" · ")}</p> : null}</CardRow>
      <CardRow from="xl" name="frames">
        <div className="grid grid-cols-2 gap-2">
          {frames.map(({ frame, concept }, index) => {
            const view = directionFrameRunView(concept, drawing, runs);
            return (
            <figure key={index} className="min-w-0">
              <button type="button" aria-label={`Open ${option.letter} frame ${index + 1}: ${frame.title}`} title="Open this frame: full size, how it was drawn, its words, regenerate"
                onClick={() => onOpenFrame(index)} className="focusable relative block aspect-video w-full cursor-zoom-in rounded-md bg-bg text-left ring-1 ring-inset ring-line">
                {concept?.art
                  // eslint-disable-next-line @next/next/no-img-element
                  ? <img src={viewUrl(concept.art.ref, { width: 640 })} alt={frame.picture} loading="lazy" className="size-full rounded-md object-cover" />
                  : <div className={`absolute inset-0 overflow-hidden rounded-md p-2 text-2xs leading-snug text-muted ${view ? "opacity-40" : ""}`}><p className="line-clamp-4">{frame.picture}</p></div>}
                {view && <RunStatusChip view={view} live={view.phase === "rendering" ? live : null} now={now} />}
              </button>
              <figcaption className="mt-1 flex flex-wrap items-center justify-between gap-x-2 text-2xs"><span className="min-w-0 truncate font-medium">{index + 1} · {frame.title}</span>{concept?.art ? <span className="text-muted">{STORYBOARD_CONCEPT_ENGINES.find((entry) => entry.id === (concept.engine ?? "z-image-turbo"))?.label}</span> : null}</figcaption>
            </figure>
            );
          })}
        </div>
      </CardRow>
      <CardRow from="xl" name="progress"><DirectionDrawProgress option={option} concepts={concepts} drawing={drawing} runs={runs} live={live} now={now} /></CardRow>
      <CardRow from="xl" name="arc"><DirectionArcPanel option={option} /></CardRow>
      <CardRow from="xl" name="world">
        <details className="text-muted"><summary className="cursor-pointer">The world it would lock</summary>
          <div className="mt-1 space-y-1">
            <p><b>World</b> {option.world.world}</p>
            {option.world.staging && <p><b>Staging</b> {option.world.staging}</p>}
            {option.world.light && <p><b>Light</b> {option.world.light}</p>}
            <p><b>Film look</b> {option.world.filmLook}</p>
            {option.world.tags && <p><b>Tags</b> {option.world.tags}</p>}
            {option.thinking && <p className="italic">{option.thinking}</p>}
          </div>
        </details>
      </CardRow>
      {/* The decision leads, as on the pitch board; drawing spends the GPU and stays gold. */}
      <CardRow from="xl" name="actions" className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant={chosen ? "ghost" : "primary"} disabled={busy || chosen} onClick={onChoose}>
          {chosen ? "Chosen" : anyChosen ? `Choose ${option.letter} instead` : `Choose ${option.letter}`}
        </Button>
        {undrawn > 0
          ? <Button size="sm" variant="warm" disabled={busy || inFlight} title="Four pictures on the concept lane from this option's own words, one Run each."
            onClick={() => onDraw(false)}>Draw {undrawn === 4 ? "the four frames" : `${undrawn} frames`} · GPU</Button>
          : <Button size="sm" variant="ghost" disabled={busy || inFlight} title="All four frames again on fresh seeds, with the model chosen above; the pictures on the card are replaced."
            onClick={() => onDraw(true)}>Draw again · GPU</Button>}
      </CardRow>
    </AlignedCard>
  );
}

/**
 * THE ARC AND ITS COLOURS (owner, 2026-09-15: "an overall arc story colouring
 * panel for option A B C", the Emotion Arc and Colour Palette of the sample
 * option cards). Intensity over the piece's time, the area under the curve
 * coloured by the palette colour that carries each movement, the peak starred,
 * each movement numbered on the curve and named below with its time; then the
 * palette as a ring with each colour's role. A set written before movements
 * had an intensity draws a level line.
 */
export function DirectionArcPanel({ option }: { option: StoryboardDirectionOptionV1 }) {
  const width = 600;
  const height = 170;
  const top = 18;
  const bottom = 138;
  const beats = option.arc;
  const timed = beats.map((beat) => beat.seconds).filter((seconds): seconds is number => seconds !== null);
  const last = timed.length > 0 ? Math.max(...timed) : 0;
  const span = last > 0 ? last * 1.08 + 4 : Math.max(1, beats.length);
  const points = beats.map((beat, index) => {
    const at = beat.seconds !== null ? beat.seconds : last > 0 ? (last * index) / Math.max(1, beats.length - 1) : index;
    const x = 24 + ((width - 48) * at) / span;
    const intensity = beat.intensity ?? 5;
    const y = bottom - ((bottom - top) * intensity) / 10;
    const hex = beat.hex ?? option.palette[index % Math.max(1, option.palette.length)]?.hex ?? "#6b7280";
    return { x, y, hex, beat, index };
  });
  const peak = beats.some((beat) => typeof beat.intensity === "number")
    ? points.reduce((best, point) => ((point.beat.intensity ?? -1) > (best.beat.intensity ?? -1) ? point : best), points[0])
    : null;
  /* A smooth curve through the movements (Catmull-Rom as cubic Béziers). */
  const curve = points.map((point, i) => {
    if (i === 0) return `M ${point.x} ${point.y}`;
    const p0 = points[i - 2] ?? points[i - 1];
    const p1 = points[i - 1];
    const p2 = point;
    const p3 = points[i + 1] ?? point;
    return `C ${p1.x + (p2.x - p0.x) / 6} ${p1.y + (p2.y - p0.y) / 6}, ${p2.x - (p3.x - p1.x) / 6} ${p2.y - (p3.y - p1.y) / 6}, ${p2.x} ${p2.y}`;
  }).join(" ");
  const gradientId = `arc-${option.id}`;
  const total = option.palette.length;
  const radius = 34;
  const circumference = 2 * Math.PI * radius;
  return (
    <section aria-label={`Direction ${option.letter} emotion arc and palette`} className="space-y-2">
      <SectionLabel as="h5">Emotion arc</SectionLabel>
      {points.length > 0 && (
        <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Intensity over time for ${beats.length} movements${peak ? `, peaking at ${peak.beat.movement}` : ""}`} className="h-auto w-full">
          <defs>
            <linearGradient id={gradientId} x1="0" x2={width} y1="0" y2="0" gradientUnits="userSpaceOnUse">
              {points.map((point) => <stop key={point.index} offset={point.x / width} stopColor={point.hex} />)}
            </linearGradient>
          </defs>
          <line x1="24" x2={width - 24} y1={bottom} y2={bottom} stroke="currentColor" strokeOpacity="0.25" />
          {points.map((point) => <line key={`v${point.index}`} x1={point.x} x2={point.x} y1={top} y2={bottom} stroke="currentColor" strokeOpacity="0.15" strokeDasharray="3 4" />)}
          {points.length > 1 && <path d={`${curve} L ${points[points.length - 1].x} ${bottom} L ${points[0].x} ${bottom} Z`} fill={`url(#${gradientId})`} fillOpacity="0.45" />}
          {points.length > 1 && <path d={curve} fill="none" stroke={`url(#${gradientId})`} strokeWidth="2.5" />}
          {points.map((point) => (
            <g key={`p${point.index}`}>
              <circle cx={point.x} cy={point.y} r="7" fill={point.hex} stroke="currentColor" strokeOpacity="0.5" />
              <text x={point.x} y={point.y + 3} textAnchor="middle" fontSize="8" fontWeight="700" fill="#0b0b10">{point.index + 1}</text>
            </g>
          ))}
          {peak && <text x={peak.x} y={Math.max(12, peak.y - 11)} textAnchor="middle" fontSize="13" fill="currentColor" aria-label="the peak">★</text>}
          {points.map((point) => point.beat.seconds !== null && (
            <text key={`t${point.index}`} x={point.x} y={bottom + 14} textAnchor="middle" fontSize="9" fill="currentColor" fillOpacity="0.6">{clock(point.beat.seconds)}</text>
          ))}
        </svg>
      )}
      <ol className="space-y-0.5 text-xs">
        {beats.map((beat, index) => (
          <li key={index} className="flex gap-1.5">
            <span aria-hidden className="mt-0.5 inline-block size-3 shrink-0 rounded-full" style={{ backgroundColor: points[index]?.hex }} />
            <span><span className="tabular-nums text-muted">{index + 1} · {beat.seconds !== null ? clock(beat.seconds) : "–:––"}</span> <span className="font-medium">{beat.movement}</span> · {beat.emotion}{typeof beat.intensity === "number" ? <span className="text-muted"> · {beat.intensity}/10</span> : null}{peak?.index === index ? <span className="text-accent"> · peak</span> : null}</span>
          </li>
        ))}
      </ol>
      <SectionLabel as="h5" className="pt-1">Colour palette</SectionLabel>
      <div className="flex items-center gap-3">
        <svg viewBox="0 0 90 90" role="img" aria-label={`${total} colours`} className="size-20 shrink-0">
          {option.palette.map((colour, index) => (
            <circle key={colour.hex} cx="45" cy="45" r={radius} fill="none" stroke={colour.hex} strokeWidth="14"
              strokeDasharray={`${circumference / Math.max(1, total) - 1.5} ${circumference}`}
              strokeDashoffset={-(circumference * index) / Math.max(1, total)} transform="rotate(-90 45 45)" />
          ))}
        </svg>
        <ul className="grid gap-1 text-2xs sm:grid-cols-2">
          {option.palette.map((colour) => (
            <li key={colour.hex} className="flex items-center gap-1.5">
              <span aria-hidden className="inline-block size-3 shrink-0 rounded-full border border-line" style={{ backgroundColor: colour.hex }} />
              <span><span className="font-medium">{colour.role}</span> <span className="text-muted">{colour.hex}</span></span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
