"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AlignedCard, AlignedCards, Badge, Button, CardRow, Heading, MEDIA_TILE, OVERLAY, PANEL_1, PANEL_2, PanelTitle, SectionLabel, Select, Spinner, Textarea } from "@/components/ui/primitives";
import { Portal } from "@/components/ui/portal";
import type { usePlanningActions } from "@/components/director/use-planning-actions";
import { RunLiveStatus, RunStatusChip, runStatusHeadline, useRunLiveTelemetry, useSecondClock, type RunLiveTelemetry } from "@/components/run-live-status";
import { ConceptRunProgress, directionFrameInFlight, directionFrameRunView, useConceptRuns } from "@/components/storyboard/direction-status";
import { fetchStoryboardDirectionsState, listCharacters, viewUrl, type StoryboardConceptPreviewProjection } from "@/lib/api-client";
import { castingCandidateFromEarlierWords, castingCandidates, composeCastingCandidateDirection } from "@/lib/projects/casting-design";
import { castingCardDisplayRef } from "@/lib/projects/casting-card-display";
import { storyboardChosenDirection } from "@/lib/projects/directions";
import {
  DIRECTOR_PRESENCE_CAST_ROLE,
  STORYBOARD_CASTING_CANDIDATES,
  STORYBOARD_CONCEPT_ENGINES,
  storyboardBoardStyleContract,
  type StoryboardCastingCardV1,
  type StoryboardConceptEngine,
  type StoryboardConceptV1,
} from "@/lib/projects/storyboard-board-types";
import type { Character, ComfyRef, Location, Project } from "@/lib/projects/types";
import { worldConceptBlocks } from "@/lib/projects/world-concepts";
import { cn, formatClock } from "@/lib/utils";

type Planning = ReturnType<typeof usePlanningActions>;
type Runs = Readonly<Record<string, StoryboardConceptPreviewProjection>>;
type Busy = { readonly key: string; readonly label: string; readonly since: number } | null;

const PROPOSING = "proposing";
/** Said on a card the Director's Presence cast: its panels are cast from Presence, never from this card. */
const PRESENCE_DECIDES = "The Director's panels cast whom Presence names, so they keep the library's record until Presence casts the new one.";
const VIEWS = [
  { view: "body", label: "Full Body" },
  { view: "headshot", label: "Headshot" },
  { view: "side", label: "Side" },
  { view: "back", label: "Back" },
] as const;

/**
 * THE CAST AND THE PLACES, DESIGNED INSIDE THE CHOSEN DIRECTION (#169). The
 * owner, 2026-09-15: "the user can tell the AI Director what should the chars
 * look like... cartoon, human, animals... whatever people can artistically
 * think of... then once those are approved". Each card says what the manifest
 * says; a library record comes with the Director's read of whether it fits;
 * a new one is talked through, drawn as three candidates in the chosen look,
 * and the artist's pick becomes the official record. Every block says where
 * its work is.
 */
export function CastDesign({ project, planning, allowProposals = true, locations = [] }: { project: Project; planning: Planning; allowProposals?: boolean; /** The library, for a place not yet copied into the film. */ locations?: readonly Location[] }) {
  const { actions, drawing } = planning;
  const board = project.storyboardBoard ?? null;
  const contract = board ? storyboardBoardStyleContract(board) : null;
  const chosen = storyboardChosenDirection(board);
  const cards = useMemo(() => (board?.casting ?? []).filter((card) => card.status !== "dropped"), [board?.casting]);
  const concepts = useMemo(() => board?.concepts ?? [], [board?.concepts]);
  const [busy, setBusy] = useState<Busy>(null);
  const [notes, setNotes] = useState<Readonly<Record<string, readonly string[]>>>({});
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  const [engines, setEngines] = useState<readonly StoryboardConceptEngine[]>([]);
  const [engine, setEngine] = useState<StoryboardConceptEngine | null>(null);
  const [characters, setCharacters] = useState<readonly Character[]>([]);
  const [opened, setOpened] = useState<{ readonly cardId: string; readonly index: number } | null>(null);

  useEffect(() => {
    let live = true;
    fetchStoryboardDirectionsState(project.id)
      .then((answer) => { if (live) { setEngines(answer.engines); setEngine((current) => current ?? answer.defaultEngine); } })
      .catch(() => undefined);
    return () => { live = false; };
  }, [project.id]);
  const officialKey = cards.filter((card) => card.kind === "character" && card.officialId).map((card) => card.officialId).join(",");
  const refreshCharacters = useCallback(async () => {
    const all = await listCharacters().catch(() => null);
    if (all) setCharacters(all);
  }, []);
  useEffect(() => { if (officialKey) void refreshCharacters(); }, [officialKey, refreshCharacters]);

  const candidateIds = cards.flatMap((card) => card.candidateConceptIds ?? []);
  const tracked = candidateIds.filter((id) => directionFrameInFlight(concepts.find((concept) => concept.id === id) ?? null, drawing));
  const runs = useConceptRuns(project.id, tracked);
  const rendering = tracked.map((id) => runs[id]).find((projection): projection is StoryboardConceptPreviewProjection => projection?.phase === "rendering") ?? null;
  const livePrompt = rendering ? rendering.run?.promptId ?? rendering.run?.id ?? rendering.runId : null;
  const live = useRunLiveTelemetry(livePrompt, livePrompt !== null);
  const now = useSecondClock(tracked.length > 0 || busy !== null);

  async function run(key: string, label: string, work: () => Promise<readonly string[]>) {
    if (busy) return;
    setBusy({ key, label, since: Date.now() });
    setErrors((current) => { const { [key]: _gone, ...rest } = current; return rest; });
    setNotes((current) => { const { [key]: _gone, ...rest } = current; return rest; });
    try {
      const said = await work();
      setNotes((current) => ({ ...current, [key]: said }));
    } catch (error) {
      setErrors((current) => ({ ...current, [key]: error instanceof TypeError ? "The studio did not answer. Check the connection, then try again." : error instanceof Error ? error.message : "That did not work." }));
    } finally {
      setBusy(null);
    }
  }

  if (!board || !contract) {
    return <p className="text-sm text-muted">Choose a direction on Look first: the people and places are designed inside it.</p>;
  }
  const people = cards.filter((card) => card.kind === "character");
  const places = cards.filter((card) => card.kind === "place");
  const look = { filmLook: contract.filmLook, tags: contract.tags };
  const openedCard = opened ? cards.find((card) => card.id === opened.cardId) ?? null : null;

  const cardProps = (card: StoryboardCastingCardV1) => ({
    card, concepts, board, look, drawing, runs, live, now, busy,
    note: notes[card.id] ?? [], error: errors[card.id] ?? null,
    character: card.kind === "character" && card.officialId ? characters.find((entry) => entry.id === card.officialId) ?? null : null,
    locationImage: card.kind === "place" && card.officialId ? project.locationDescriptors?.[card.officialId]?.image ?? locations.find((location) => location.id === card.officialId)?.image ?? null : null,
    onOpen: (index: number) => setOpened({ cardId: card.id, index }),
    onTalk: (message: string) => run(card.id, `The Director is rewriting ${card.name}`, async () => {
      const result = await actions.talkToCard(card.id, message);
      return result.dropped.map((drop) => `${drop.what}: ${drop.reason}`);
    }),
    onEdit: (words: { subject: string; description: string; picture: string }) => run(card.id, `Saving ${card.name}'s words`, async () => {
      await actions.editCardWords(card.id, words);
      return ["Saved. Candidates drawn from the earlier words say so."];
    }),
    onDraw: (redraw: boolean) => run(card.id, `Drawing ${card.name}'s candidates`, async () => {
      const result = await actions.drawCandidates(card.id, { ...(engine ? { engine } : {}), redraw });
      return [result.total === 0 ? "Every candidate is already drawn from these words." : `${result.total - result.failures.length} of ${result.total} candidates drawn.`, ...result.failures];
    }),
    onUse: (conceptId: string) => run(card.id, `Making ${card.name} official`, async () => {
      const outcome = await actions.makeCandidateOfficial(card.id, conceptId);
      if (outcome.kind === "failed") throw new Error(outcome.message);
      if (outcome.kind !== "created") return ["That card is already on its way."];
      await refreshCharacters();
      return [outcome.cardKind === "character"
        ? `${outcome.name} is a character in the library now, made from this full-body picture. Make the views next: the Full Body, then the Headshot you confirm, then the Side and the Back.`
        : `${outcome.name} is a location in the library now, with this picture as its establishing view.`];
    }),
    onOfficialFromProof: () => run(card.id, `Making ${card.name} official`, async () => {
      const outcome = await actions.createOfficial(card.id);
      if (outcome.kind === "failed") throw new Error(outcome.message);
      await refreshCharacters();
      return outcome.kind === "created" ? [`${outcome.name} is official now.`] : ["That card is already on its way."];
    }),
    onRedesign: () => run(card.id, `Starting a new ${card.name}`, async () => {
      const castByPresence = card.role === DIRECTOR_PRESENCE_CAST_ROLE;
      await actions.redesignCard(card.id);
      return [
        `The library's ${card.name} stays in the library. Tell the Director what this piece's ${card.name} should be.`,
        ...(castByPresence ? [PRESENCE_DECIDES] : []),
      ];
    }),
    onViews: (characterId: string) => run(card.id, `Starting ${card.name}'s next view`, async () => {
      const result = await actions.makeTurnaround(characterId);
      await refreshCharacters();
      return [
        result.outcome === "complete" ? "Every view is made." : result.queued.length > 0 ? `Drawing: ${result.queued.map((entry) => entry.view).join(", ")}. Review it in the character studio, then come back for the next.` : "Nothing could be started yet.",
        ...result.waiting.slice(0, 3).map((entry) => `${entry.view} waits: ${entry.reason}`),
      ];
    }),
    onConfirmHeadshot: (character: Character) => run(card.id, `Confirming ${card.name}'s Headshot`, async () => {
      const result = await actions.confirmHeadshot(character);
      await refreshCharacters();
      return [`${card.name}'s Headshot is the identity source now. The Side and the Back come next.`, ...(result.warning ? [result.warning] : [])];
    }),
    onRefreshViews: () => void refreshCharacters(),
  });

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <Heading as="h3">The cast and the places</Heading>
          <Badge tone="accent">{chosen ? `inside Direction ${chosen.letter} · ${chosen.title}` : "under the locked look"}</Badge>
        </div>
        <p className="text-sm text-muted">
          {allowProposals ? <>The Director reads who and where the piece needs. Use what your library has, or tell the Director what each new one should be:
          human, cartoon, animal, creature, light, anything. Three candidates are drawn in this direction&apos;s look; the one you pick becomes the record.</>
            : "Review Film cast and place proposals in Director planning. These cards keep their pictures, proof choices and library records."}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {allowProposals && <Button size="sm" variant={cards.length === 0 ? "primary" : "ghost"} disabled={busy !== null}
          title="The designer and then the critic read the manifest and the direction on the local brain; official cards are kept."
          onClick={() => void run(PROPOSING, "Reading who and where the piece needs", async () => {
            const result = await actions.proposeCasting();
            return [`${result.people === 1 ? "One person" : `${result.people} people`} and ${result.places === 1 ? "one place" : `${result.places} places`} proposed.`];
          })}>{cards.length === 0 ? "Propose the cast and places" : "Propose again (official cards stay)"}</Button>}
        {engines.length > 1 && (
          <label className="flex items-center gap-2 text-xs">
            <span className="text-muted">Draw candidates with</span>
            <Select aria-label="Candidate model" value={engine ?? ""} disabled={busy !== null} onChange={(event) => setEngine(event.target.value as StoryboardConceptEngine)} size="sm" inline className="max-w-full">
              {STORYBOARD_CONCEPT_ENGINES.filter((entry) => engines.includes(entry.id)).map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
            </Select>
          </label>
        )}
      </div>
      <BusyLine busy={busy} only={PROPOSING} now={now} hint="two calls on the local brain: the designer, then the critic" />
      {errors[PROPOSING] && <p role="alert" className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">{errors[PROPOSING]}</p>}
      {(notes[PROPOSING] ?? []).map((line, index) => <p key={index} className="text-xs">{line}</p>)}
      {board.castingThinking && <p className="text-meta italic leading-snug text-muted">{board.castingThinking}</p>}
      {people.length > 0 && <Group label="People" cards={people} cardProps={cardProps} />}
      {places.length > 0 && <Group label="Places" cards={places} cardProps={cardProps} />}
      {openedCard && opened && (
        <CandidateWindow key={`${openedCard.id}:${opened.index}`} card={openedCard} index={opened.index} concepts={concepts} drawing={drawing} runs={runs} live={live} now={now}
          busy={busy !== null} onNavigate={(index) => setOpened({ cardId: openedCard.id, index })} onClose={() => setOpened(null)}
          onRedrawOne={(index) => void run(openedCard.id, `Drawing ${openedCard.name}'s candidate ${index + 1} again`, async () => {
            const result = await actions.drawCandidates(openedCard.id, { ...(engine ? { engine } : {}), index });
            return [result.failures.length > 0 ? result.failures[0] : `Candidate ${index + 1} is drawn again.`];
          })}
          onUse={(conceptId) => { setOpened(null); void cardProps(openedCard).onUse(conceptId); }} />
      )}
    </div>
  );
}

function Group({ label, cards, cardProps }: { label: string; cards: readonly StoryboardCastingCardV1[]; cardProps: (card: StoryboardCastingCardV1) => React.ComponentProps<typeof CastCard> }) {
  return (
    <section className="space-y-2">
      <SectionLabel as="h4">{label}</SectionLabel>
      <AlignedCards rows={5} from="xl" wrap className="xl:grid-cols-2">
        {cards.map(card => <CastCard key={card.id} {...cardProps(card)} />)}
      </AlignedCards>
    </section>
  );
}

function BusyLine({ busy, only, now, hint }: { busy: Busy; only: string; now: number; hint?: string }) {
  if (!busy || busy.key !== only) return null;
  return (
    <p role="status" className="flex flex-wrap items-center gap-2 text-xs text-muted">
      <Spinner /> {busy.label} · {formatClock(Math.max(0, Math.floor((now - busy.since) / 1_000)))}{hint ? ` · ${hint}` : ""}
    </p>
  );
}

/** A casting candidate's rows: its picture, then its model and the button that makes it the record. */
const CANDIDATE_ROWS = ["picture", "caption"] as const;

function CastCard({ card, concepts, board, look, drawing, runs, live, now, busy, note, error, character, locationImage, onOpen, onTalk, onEdit, onDraw, onUse, onOfficialFromProof, onRedesign, onViews, onConfirmHeadshot, onRefreshViews }: {
  card: StoryboardCastingCardV1;
  concepts: readonly StoryboardConceptV1[];
  board: NonNullable<Project["storyboardBoard"]>;
  look: { readonly filmLook: string; readonly tags: string };
  drawing: readonly string[];
  runs: Runs;
  live: RunLiveTelemetry;
  now: number;
  busy: Busy;
  note: readonly string[];
  error: string | null;
  character: Character | null;
  locationImage: ComfyRef | null;
  onOpen: (index: number) => void;
  onTalk: (message: string) => Promise<void>;
  onEdit: (words: { subject: string; description: string; picture: string }) => Promise<void>;
  onDraw: (redraw: boolean) => Promise<void>;
  onUse: (conceptId: string) => Promise<void>;
  onOfficialFromProof: () => Promise<void>;
  onRedesign: () => Promise<void>;
  onViews: (characterId: string) => Promise<void>;
  onConfirmHeadshot: (character: Character) => Promise<void>;
  onRefreshViews: () => void;
}) {
  const [message, setMessage] = useState("");
  const [editing, setEditing] = useState<{ subject: string; description: string; picture: string } | null>(null);
  const candidates = castingCandidates(card, concepts);
  const composed = composeCastingCandidateDirection(card, board, look);
  const inFlight = candidates.some((concept) => directionFrameInFlight(concept, drawing));
  const fromLibrary = card.officialId !== null && card.proofConceptId === null && (card.candidateConceptIds?.length ?? 0) === 0;
  const legacyProof = card.officialId === null && (card.candidateConceptIds?.length ?? 0) === 0 && card.proofConceptId
    ? concepts.find((concept) => concept.id === card.proofConceptId) ?? null
    : null;
  const display = card.officialId !== null ? locationImage ?? castingCardDisplayRef(card, { concepts, characters: character ? [character] : [] }) : null;
  const drawnFromEarlier = candidates.some((concept) => concept.art && castingCandidateFromEarlierWords(concept, composed));
  const allDrawn = candidates.length === STORYBOARD_CASTING_CANDIDATES && candidates.every((concept) => concept.art);
  const cardBusy = busy?.key === card.id;
  const person = card.kind === "character";
  const drawLabel = candidates.length === 0 || candidates.every((concept) => !concept.art)
    ? "Draw three · GPU"
    : drawnFromEarlier ? "Draw again with the new words · GPU" : allDrawn ? "Draw three again · GPU" : "Draw the rest · GPU";
  return (
    <AlignedCard as="article" from="xl" level={2} tone={card.officialId ? "good" : "default"} aria-label={`${card.name} card`} className="p-4">
      <CardRow from="xl" name="header">
        <header className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <PanelTitle as="h5">{card.name}</PanelTitle>
            {fromLibrary ? <Badge tone="good">from your library</Badge> : card.officialId ? <Badge tone="good">official</Badge> : <Badge tone="neutral">designing</Badge>}
            {card.form && <span className="text-xs text-muted">as {card.form}</span>}
          </div>
          {card.role && <p className="text-xs">{card.role}</p>}
          {card.bibleQuote && <p className="text-xs italic text-muted">The manifest: &ldquo;{card.bibleQuote}&rdquo;</p>}
        </header>
      </CardRow>

      {/* Shared rows keep replies and candidates aligned across different text lengths. */}
      <CardRow from="xl" name="design" className="space-y-3">{card.officialId === null && <>
          <section aria-label={`${card.name} words`} className="space-y-1.5 border-l-2 border-line pl-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <SectionLabel as="span">The design</SectionLabel>
              {!editing && <button type="button" className="focusable text-meta text-accent underline disabled:opacity-50" disabled={busy !== null}
                onClick={() => setEditing({ subject: card.subject ?? "", description: card.description, picture: card.picture })}>Edit the words</button>}
            </div>
            {editing ? (
              <div className="space-y-1.5">
                <label className="block space-y-0.5"><span className="text-muted">Subject (what the picture is of, no name)</span>
                  <Textarea aria-label={`${card.name} subject`} rows={1} value={editing.subject} onChange={(event) => setEditing({ ...editing, subject: event.target.value })} className="text-xs" /></label>
                <label className="block space-y-0.5"><span className="text-muted">Description</span>
                  <Textarea aria-label={`${card.name} description`} rows={4} value={editing.description} onChange={(event) => setEditing({ ...editing, description: event.target.value })} className="text-xs" /></label>
                <label className="block space-y-0.5"><span className="text-muted">Picture</span>
                  <Textarea aria-label={`${card.name} picture`} rows={3} value={editing.picture} onChange={(event) => setEditing({ ...editing, picture: event.target.value })} className="text-xs" /></label>
                <div className="flex gap-2">
                  <Button size="sm" variant="primary" disabled={busy !== null || !editing.description.trim() || !editing.picture.trim()} onClick={() => { void onEdit(editing).then(() => setEditing(null)); }}>Save the words</Button>
                  <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
                </div>
              </div>
            ) : (
              <>
                {card.subject && <p><span className="text-muted">Subject</span> {card.subject}</p>}
                <p><span className="text-muted">Description</span> {card.description}</p>
                <p><span className="text-muted">Picture</span> {card.picture}</p>
              </>
            )}
          </section>

          {(card.conversation ?? []).length > 0 && (
            <ol aria-label={`${card.name} conversation`} className="space-y-1 text-xs">
              {(card.conversation ?? []).map((turn, index) => (
                <li key={index} className={turn.from === "artist" ? "text-fg" : "text-muted"}><span className="font-medium">{turn.from === "artist" ? "You" : "Director"}:</span> {turn.text}</li>
              ))}
            </ol>
          )}
      </>}</CardRow>
      <CardRow from="xl" name="reply">{card.officialId === null && (
          <div className="space-y-1.5">
            <Textarea aria-label={`Tell the Director about ${card.name}`} rows={2} value={message} disabled={busy !== null} onChange={(event) => setMessage(event.target.value)}
              placeholder={person ? `What should ${card.name} look like? Human, cartoon, animal, creature, light… anything.` : `What should ${card.name} be like? Materials, scale, light…`} className="text-xs" />
            <Button size="sm" disabled={busy !== null || !message.trim()} onClick={() => { const words = message; void onTalk(words).then(() => setMessage("")); }}>Tell the Director</Button>
          </div>
      )}</CardRow>
      <CardRow from="xl" name="candidates">{card.officialId ? (
        <div className="space-y-2">
          <div className={`overflow-hidden ${MEDIA_TILE} ${person ? "mx-auto max-w-56" : ""}`}>
            {display
              // eslint-disable-next-line @next/next/no-img-element
              ? <img src={viewUrl(display, { width: 640 })} alt={card.name} className="w-full object-contain" />
              : <p className="p-4 text-center text-xs text-muted">No picture yet. Give it one in Canvas.</p>}
          </div>
          {card.fitNote && <p className="border-l-2 border-line pl-3 text-xs"><span className="font-medium">The Director:</span> {card.fitNote}</p>}
          {fromLibrary && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted">Keep it, or</span>
              <Button size="sm" variant="ghost" disabled={busy !== null} title="The library record stays in the library; this piece gets a new one, talked through and drawn in this direction."
                onClick={() => void onRedesign()}>Design a new one instead</Button>
              {card.role === DIRECTOR_PRESENCE_CAST_ROLE && <span className="basis-full text-xs text-muted">{PRESENCE_DECIDES}</span>}
            </div>
          )}
          {person && card.officialId && <ViewsPanel character={character} characterId={card.officialId} busy={busy !== null} onViews={onViews} onConfirmHeadshot={onConfirmHeadshot} onRefresh={onRefreshViews} />}
        </div>
      ) : (
          <section aria-label={`${card.name} candidates`} className="space-y-2">
            {/* THREE CANDIDATES THAT LINE UP (2026-09-27): each is a picture over its caption, and the grid gives the
                picture row and the caption row one height across the three (CSS subgrid), so a longer model name or a
                wrapped button never pushes one "Use this one" below its neighbours'. A person's three are portraits,
                three across even on a phone; a place's are landscapes, stacked there. */}
            <AlignedCards rows={CANDIDATE_ROWS.length} from="sm" className={`gap-x-2 ${person ? "grid-cols-3" : "sm:grid-cols-3"}`}>
              {Array.from({ length: STORYBOARD_CASTING_CANDIDATES }, (_, index) => {
                const id = card.candidateConceptIds?.[index] ?? null;
                const concept = id ? concepts.find((entry) => entry.id === id) ?? null : null;
                const view = directionFrameRunView(concept, drawing, runs);
                const picked = concept !== null && card.proofConceptId === concept.id;
                const earlier = Boolean(concept?.art) && castingCandidateFromEarlierWords(concept!, composed);
                return (
                  <AlignedCard key={index} as="figure" from="sm" flush tone={picked ? "selected" : "default"} className="overflow-hidden">
                    <CardRow from="sm" flush name="picture">
                      <button type="button" aria-label={`Open ${card.name} candidate ${index + 1}`} disabled={!concept} onClick={() => onOpen(index)}
                        className={`focusable relative block w-full text-left ${concept ? "cursor-zoom-in" : "cursor-default"}`}>
                        {concept?.art
                          // eslint-disable-next-line @next/next/no-img-element
                          ? <img src={viewUrl(concept.art.ref, { width: 480 })} alt={`${card.name} candidate ${index + 1}`} loading="lazy" className={`${person ? "aspect-[4/7]" : "aspect-video"} w-full object-cover`} />
                          : <div className={`${person ? "aspect-[4/7]" : "aspect-video"} grid place-items-center bg-bg p-2 text-center text-2xs text-muted`}>Candidate {index + 1}</div>}
                        {view && <RunStatusChip view={view} live={view.phase === "rendering" ? live : null} now={now} />}
                        {earlier && !view && <span className="absolute left-1 top-1 rounded bg-black/80 px-1.5 py-0.5 text-3xs text-warm">earlier words</span>}
                      </button>
                    </CardRow>
                    <CardRow from="sm" flush name="caption" className="flex flex-wrap items-center justify-between gap-1 p-1.5">
                      <span className="min-w-0 truncate text-2xs text-muted">{concept?.art ? STORYBOARD_CONCEPT_ENGINES.find((entry) => entry.id === (concept.engine ?? "z-image-turbo"))?.label : `${index + 1}`}</span>
                      <Button size="sm" variant={picked ? "primary" : "ghost"} disabled={busy !== null || !concept?.art || view !== null}
                        title={person ? `Makes ${card.name} a character in the library from this picture: the full-body front and its identity source. Your word.` : `Makes ${card.name} a location in the library with this picture as its establishing view. Your word.`}
                        onClick={() => concept && void onUse(concept.id)}>Use this one</Button>
                    </CardRow>
                  </AlignedCard>
                );
              })}
            </AlignedCards>
            <ConceptRunProgress label={`${card.name} candidates status`} heading="Drawing candidates" concepts={concepts} drawing={drawing} runs={runs} live={live} now={now}
              rows={Array.from({ length: STORYBOARD_CASTING_CANDIDATES }, (_, index) => ({ title: `Candidate ${index + 1}`, conceptId: card.candidateConceptIds?.[index] ?? null }))} />
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="warm" disabled={busy !== null || inFlight} title={person ? "Three portrait pictures of the whole figure from the card's words, in the direction's look, one Run each." : "Three establishing pictures from the card's words, in the direction's look, one Run each."}
                onClick={() => void onDraw(allDrawn && !drawnFromEarlier)}>{drawLabel}</Button>
              {legacyProof?.art && <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => void onOfficialFromProof()}>Create it officially from the earlier proof</Button>}
            </div>
          </section>
      )}</CardRow>
      <CardRow from="xl" name="feedback" className="space-y-2">
        {cardBusy && <BusyLine busy={busy} only={card.id} now={now} />}
        {error && <p role="alert" className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">{error}</p>}
        {!cardBusy && note.map((line, index) => <p key={index} className="text-xs text-muted">{line}</p>)}
      </CardRow>
    </AlignedCard>
  );
}

/** A character made official: which views exist, and the next step toward a confirmed identity. */
function ViewsPanel({ character, characterId, busy, onViews, onConfirmHeadshot, onRefresh }: {
  character: Character | null;
  characterId: string;
  busy: boolean;
  onViews: (characterId: string) => Promise<void>;
  onConfirmHeadshot: (character: Character) => Promise<void>;
  onRefresh: () => void;
}) {
  const source = character?.sourceArtifact?.selectedFrom?.view ?? null;
  const has = (view: string) => Boolean(character?.views?.[view as keyof NonNullable<Character["views"]>]);
  const fromFront = source === "front";
  const complete = VIEWS.every(({ view }) => has(view) || (view === "headshot" && !fromFront && source !== null));
  return (
    <section aria-label="Views" className="space-y-1.5 border-l-2 border-line pl-3 text-xs">
      <div className="flex flex-wrap items-center gap-1.5">
        {VIEWS.map(({ view, label }) => <Badge key={view} tone={has(view) ? "good" : "neutral"}>{has(view) ? "✓" : "○"} {label}</Badge>)}
      </div>
      <p className="text-muted">
        Identity: {source === "front" ? "the full-body pick (confirm a Headshot before the Side and the Back)" : source === "headshot" ? "the confirmed Headshot" : source ? `the ${source}` : character ? "not selected" : "loading…"}
      </p>
      <div className="flex flex-wrap gap-2">
        {!complete && <Button size="sm" variant="warm" disabled={busy} title="The next view through the studio's own lifecycle, one per press; you review and adopt each in the character studio." onClick={() => void onViews(characterId)}>Make the next view · GPU</Button>}
        {fromFront && has("headshot") && character && <Button size="sm" variant="primary" disabled={busy} title="The adopted Headshot becomes the identity source. Your word." onClick={() => void onConfirmHeadshot(character)}>Confirm the Headshot as the identity</Button>}
        <a href="/canvas?tab=characters" className="focusable self-center text-accent underline">Review in the character studio</a>
        <button type="button" className="focusable text-muted underline" onClick={onRefresh}>Check again</button>
      </div>
    </section>
  );
}

/** One candidate opened: the picture large, how it was drawn, the words the model read, its status, and the two acts. */
function CandidateWindow({ card, index, concepts, drawing, runs, live, now, busy, onNavigate, onClose, onRedrawOne, onUse }: {
  card: StoryboardCastingCardV1;
  index: number;
  concepts: readonly StoryboardConceptV1[];
  drawing: readonly string[];
  runs: Runs;
  live: RunLiveTelemetry;
  now: number;
  busy: boolean;
  onNavigate: (index: number) => void;
  onClose: () => void;
  onRedrawOne: (index: number) => void;
  onUse: (conceptId: string) => void;
}) {
  const ids = card.candidateConceptIds ?? [];
  const count = ids.length;
  const concept = concepts.find((entry) => entry.id === ids[index]) ?? null;
  const view = directionFrameRunView(concept, drawing, runs);
  const frameLive = view?.phase === "rendering" ? live : null;
  const previous = (index - 1 + count) % Math.max(1, count);
  const next = (index + 1) % Math.max(1, count);
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
      if (count < 2) return;
      if (event.key === "ArrowLeft") onNavigate(previous);
      if (event.key === "ArrowRight") onNavigate(next);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [count, next, onClose, onNavigate, previous]);
  const drawnWith = STORYBOARD_CONCEPT_ENGINES.find((entry) => entry.id === (concept?.engine ?? "z-image-turbo"))?.label ?? "Z-Image Turbo";
  return (
    <Portal>
      <div className="fixed inset-0 z-50 grid place-items-center bg-black/85 p-4 sm:p-6" onClick={onClose} role="presentation">
        <div role="dialog" aria-modal="true" aria-label={`${card.name} candidate ${index + 1}`}
          className={cn(PANEL_1, "grid max-h-full w-full max-w-5xl gap-4 overflow-auto p-4 lg:grid-cols-[minmax(0,1fr)_320px]")}
          onClick={(event) => event.stopPropagation()}>
          <div className="relative flex min-h-64 items-center justify-center">
            {concept?.art
              // eslint-disable-next-line @next/next/no-img-element
              ? <img src={viewUrl(concept.art.ref)} alt={`${card.name} candidate ${index + 1}`} className="max-h-[78vh] max-w-full rounded-lg border border-line bg-black/40 object-contain" />
              : <div className="grid aspect-[4/7] h-[60vh] place-items-center rounded-lg border border-line bg-black/40 p-6 text-center text-sm text-muted">{view && view.phase !== "failed" ? `${runStatusHeadline(view, frameLive)}…` : "Not drawn yet."}</div>}
            {count > 1 && (
              <>
                <button type="button" aria-label={`Previous: candidate ${previous + 1}`} onClick={() => onNavigate(previous)} className="focusable absolute left-2 grid h-10 w-10 place-items-center rounded-full border border-line bg-black/75 text-xl hover:border-accent">‹</button>
                <button type="button" aria-label={`Next: candidate ${next + 1}`} onClick={() => onNavigate(next)} className="focusable absolute right-2 grid h-10 w-10 place-items-center rounded-full border border-line bg-black/75 text-xl hover:border-accent">›</button>
                <span className="absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full border border-line bg-black/80 px-2.5 py-0.5 font-mono text-2xs text-muted">{index + 1} / {count} · ← →</span>
              </>
            )}
          </div>
          <aside className="flex min-w-0 flex-col gap-3">
            <div>
              <div className="text-2xs uppercase tracking-[0.14em] text-muted">{card.kind === "character" ? "Character" : "Place"} · candidate {index + 1}</div>
              <Heading as="h3">{card.name}</Heading>
            </div>
            {view && <RunLiveStatus title={`Candidate ${index + 1}`} view={view} live={frameLive} now={now} note="Safe to close. The Run continues; the card shows it too." />}
            <dl className={cn(PANEL_2, "space-y-1.5 p-3 text-meta")}>
              <Fact label="Status" value={view && view.phase !== "failed" ? runStatusHeadline(view, frameLive).toLowerCase() : concept?.art ? (card.proofConceptId === concept.id ? "drawn · picked" : "drawn") : "not drawn"} />
              <Fact label="Model" value={concept?.art ? drawnWith : "—"} />
              <Fact label="Seed" value={concept ? String(concept.seed) : "—"} />
              <Fact label="Size" value={concept?.raster === "portrait" ? "768 × 1344" : "1344 × 768"} />
              <Fact label="Last Run" value={concept?.art ? concept.art.runId.slice(0, 8) : "none recorded"} />
            </dl>
            {concept && (
              <div className={cn(PANEL_2, "space-y-1 p-3 text-xs")}>
                <div className="text-2xs font-semibold uppercase tracking-wider text-muted">The words the model read</div>
                <pre className="max-h-56 overflow-auto whitespace-pre-wrap font-sans text-meta leading-relaxed">{worldConceptBlocks(concept)}</pre>
                <p className="text-2xs text-muted">Change them on the card, or tell the Director; then draw again.</p>
              </div>
            )}
            <div className="mt-auto grid gap-2">
              <button type="button" disabled={busy || view !== null || !concept} onClick={() => onRedrawOne(index)}
                className="focusable rounded-md border border-accent/50 bg-accent/10 px-3 py-2 text-xs text-accent hover:bg-accent/20 disabled:opacity-50">↻ Draw this one again · GPU</button>
              <button type="button" disabled={busy || view !== null || !concept?.art} onClick={() => concept && onUse(concept.id)}
                className="focusable rounded-md border border-line px-3 py-2 text-xs text-fg hover:border-accent disabled:opacity-50">Use this one</button>
              <button type="button" onClick={onClose} className="focusable rounded-md border border-line px-3 py-2 text-xs text-muted hover:border-accent hover:text-fg">Close</button>
            </div>
          </aside>
        </div>
      </div>
    </Portal>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 truncate text-right text-fg">{value}</dd>
    </div>
  );
}
