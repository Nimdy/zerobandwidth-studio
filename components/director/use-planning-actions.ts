"use client";

import { useCallback, useRef, useState } from "react";
import type { GuidedSetupProposal } from "@/components/guided/guided-conversation";
import type { StyleCards } from "@/components/guided/guided-table";
import { guidedSetupProposalPatch, useGuidedSetupRecovery } from "@/components/guided/use-guided-setup-recovery";
import {
  createStoryboardCastingOfficial,
  createStyle,
  editStoryboardCastingCardWords,
  pickStoryboardCastingCandidate,
  prepareStoryboardCastingCandidates,
  redesignStoryboardCastingCard,
  selectCharacterSource,
  talkToStoryboardCastingCard,
  designTreatmentCard,
  drawStoryboardCastingProof,
  fetchProject,
  fetchStoryboardBoard,
  fetchStoryboardConceptPreview,
  generateStoryboardBoard,
  makeCharacterTurnaround,
  openStoryboardBoard,
  patchProject,
  previewStoryboardDpPass,
  previewStoryboardHueRevision,
  previewStoryboardNegationRevision,
  proposeStoryboardCasting,
  proposeStylePicks,
  proposeWorldConcepts,
  chooseStoryboardDirection,
  prepareStoryboardDirectionFrames,
  preparePitchProofs,
  redrawStoryboardDirectionFrame,
  readProjectBibleSection,
  writeStoryboardDirections,
  recordStyleAdoption,
  refreshStoryboardShots,
  renderStoryboardConceptPreview,
  saveStoryboardBoardStyleContract,
  type StoryboardDpPreview,
  type StoryboardHuePreview,
  type StoryboardNegationPreview,
} from "@/lib/api-client";
import { createSingleFlight } from "@/lib/projects/single-flight";
import {
  STORYBOARD_GENERATE_CONCEPT_MAX_CHARS,
  storyboardBoardSketchFidelity,
  storyboardBoardSketchMedium,
  storyboardBoardStyleContract,
  storyboardConceptIsWorld,
  type StoryboardBoardV1,
  type StoryboardConceptEngine,
  type StoryboardConceptV1,
  type StoryboardSourceReadV1,
} from "@/lib/projects/storyboard-board-types";
import { emptyStoryboardStyleContract } from "@/lib/projects/storyboard-style-contract";
import type { StylePick } from "@/lib/projects/style-picks";
import type { Character, Project } from "@/lib/projects/types";
import { readAtSentence, worldConceptBlocks, worldConceptStyleContract } from "@/lib/projects/world-concepts";

/**
 * THE PLANNING ACTIONS, ONE OWNER (#156). The Director sidebar and the
 * retired Guided face both plan through these: propose the setup, choose a
 * look, draw worlds and proofs, cast officially, write the board. Each action
 * calls the existing route and returns what happened; the surface decides
 * how to say it. A proposal changes nothing until an accept action runs.
 */

export const PLANNING_BOARD_SIZES: Readonly<Record<string, { readonly sceneCount: number; readonly panelsPerScene: number }>> = Object.freeze({
  "board:3x3": { sceneCount: 3, panelsPerScene: 3 },
  "board:3x4": { sceneCount: 3, panelsPerScene: 4 },
  "board:4x5": { sceneCount: 4, panelsPerScene: 5 },
});

const POLL_MS = 3_000;
const DRAW_DEADLINE_MS = 10 * 60_000;

export type SetupProposalOutcome = { readonly note: string | null; readonly offered: boolean };
export type LookProposalOutcome =
  | {
    readonly kind: "worlds";
    readonly concepts: readonly StoryboardConceptV1[];
    readonly read: StoryboardSourceReadV1 | null | undefined;
    /** The library was asked first and nothing in it suits the piece, so these were designed instead. */
    readonly libraryDeclined?: boolean;
  }
  | { readonly kind: "library"; readonly picks: readonly StylePick[]; readonly matched: boolean };
/** A DP or hue pass read the board and proposes panel changes; nothing is written until the artist applies some. */
export type PanelRevisionPreview =
  | { readonly kind: "dp"; readonly proposal: StoryboardDpPreview }
  | { readonly kind: "hues"; readonly proposal: StoryboardHuePreview }
  | { readonly kind: "negations"; readonly proposal: StoryboardNegationPreview };
/** A pitch's proofs drawn: how many were left to draw, how many landed, and why the loop stopped early (null when it ran to the end). */
export type PitchProofDrawOutcome = { readonly total: number; readonly drawn: number; readonly stopped: string | null };
export type CastingCardOutcome =
  | { readonly kind: "busy" }
  | { readonly kind: "already-drawing" }
  | { readonly kind: "drawn" }
  | { readonly kind: "created"; readonly outcome: "created" | "already-official"; readonly name: string; readonly cardKind: "character" | "place" }
  | { readonly kind: "failed"; readonly message: string };

export function usePlanningActions({ project, onProjectUpdated, onWorldsDesigning }: {
  project: Project;
  onProjectUpdated: (project: Project) => void;
  /** Said before the Director designs worlds because the library had nothing for the words. */
  onWorldsDesigning?: () => void;
}) {
  /* Read through a ref so a board refresh mid-pass never rewinds a field the artist changed meanwhile. */
  const projectRef = useRef(project);
  projectRef.current = project;
  const setBoard = useCallback(
    (board: StoryboardBoardV1) => onProjectUpdated({ ...projectRef.current, storyboardBoard: board }),
    [onProjectUpdated],
  );
  const setupRecovery = useGuidedSetupRecovery(project);
  /* Library cards for the look are this session's; the lock is on the board. */
  const [styleCards, setStyleCards] = useState<StyleCards | null>(null);
  const [drawing, setDrawing] = useState<readonly string[]>([]);
  /*
   * ONE CLICK, ONE REQUEST (2026-09-03): a casting card's flight holds the card
   * id from the click itself, so a second click before the admission answers
   * posts nothing.
   */
  const castingFlight = useRef(createSingleFlight<string>());
  const [castingPending, setCastingPending] = useState<readonly string[]>([]);
  const [revision, setRevision] = useState<PanelRevisionPreview | null>(null);

  async function boardOrOpen(): Promise<StoryboardBoardV1> {
    const current = projectRef.current;
    if (current.storyboardBoard) return current.storyboardBoard;
    const board = await openStoryboardBoard(current.id, current.songTitle?.trim() || current.name);
    setBoard(board);
    return board;
  }

  async function waitForConceptArt(conceptId: string, runId: string | null): Promise<void> {
    const deadline = Date.now() + DRAW_DEADLINE_MS;
    for (;;) {
      if (Date.now() > deadline) throw new Error("it took too long and was left");
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      const projection = await fetchStoryboardConceptPreview(projectRef.current.id, conceptId).catch(() => null);
      if (!projection) continue;
      if (projection.phase === "failed") throw new Error(projection.error ?? "the picture failed");
      if (projection.concept.art && (runId === null || projection.concept.art.runId === runId)) return;
    }
  }

  async function refreshBoard(): Promise<void> {
    const refreshed = await fetchStoryboardBoard(projectRef.current.id).catch(() => null);
    if (refreshed?.board) setBoard(refreshed.board);
  }

  /** The Director reads the artist's words and proposes the piece's fields as a card; nothing is written. */
  async function proposeSetup(message: string): Promise<SetupProposalOutcome> {
    const current = projectRef.current;
    const requestedSetup = setupRecovery.capture();
    const res = await fetch("/api/studio/setup-proposal", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        message,
        draft: {
          name: current.name,
          castPolicy: current.castPolicy ?? "single",
          targetSeconds: current.targetDurationSeconds ?? 0,
          brief: current.brief ?? "",
        },
      }),
    });
    const body = (await res.json().catch(() => null)) as {
      proposal?: { draft: { name?: string; brief?: string; castPolicy?: "none" | "single" | "ensemble"; targetSeconds?: number }; question?: string; reading?: string };
      note?: string;
      error?: string;
    } | null;
    if (!res.ok || !body?.proposal) {
      throw new Error(body?.error ?? body?.note ?? `The Director could not answer (HTTP ${res.status}).`);
    }
    const draft = body.proposal.draft;
    /*
     * A SHORT ANSWER IS NOT THE PIECE. "nobody", typed in answer to who is in
     * it, was written down as the brief and every picture after it was drawn
     * from the word "nobody". The brief on the card is the Director's own
     * reading, or the artist's message only when it is long enough to be one;
     * otherwise the brief that already stands.
     */
    const substantive = message.split(/\s+/).filter(Boolean).length >= 12;
    const offered = setupRecovery.offerProposal({
      name: draft.name?.trim() || current.name,
      brief: draft.brief?.trim() || (substantive ? message : (current.brief ?? "")),
      castPolicy: draft.castPolicy ?? current.castPolicy ?? "single",
      targetSeconds: typeof draft.targetSeconds === "number" ? draft.targetSeconds : current.targetDurationSeconds ?? 0,
      reading: body.proposal.reading ?? "",
      question: body.proposal.question ?? "",
    }, requestedSetup);
    return { note: body.note ?? null, offered };
  }

  /** Use this: the reviewed proposal's exact fields, written once; false when the card is no longer current. */
  async function useSetup(proposal: GuidedSetupProposal): Promise<boolean> {
    if (!setupRecovery.isCurrentProposal(proposal)) return false;
    const updated = await patchProject(projectRef.current.id, guidedSetupProposalPatch(proposal, projectRef.current.name));
    setupRecovery.clearProposal(proposal);
    onProjectUpdated(updated);
    return true;
  }

  async function setKind(kind: "music-video" | "visual"): Promise<void> {
    onProjectUpdated(await patchProject(projectRef.current.id, { kind }));
  }

  async function setCastPolicy(castPolicy: "none" | "single" | "ensemble"): Promise<void> {
    onProjectUpdated(await patchProject(projectRef.current.id, { castPolicy }));
  }

  /**
   * FROM THE BRIEF: a spread of library cards. FROM WORDS: those cards when the
   * library literally has what was typed; otherwise the Director designs three
   * worlds for this piece.
   */
  async function proposeStyles(concept: string, fromWords: boolean): Promise<LookProposalOutcome> {
    const current = projectRef.current;
    const result = await proposeStylePicks(current.id, { concept });
    /*
     * Saved looks are offered only when they fit: typed words the library
     * literally has, or a brief the chooser matched. When the chooser says
     * nothing fits (it may now answer none), the Director designs three looks
     * for this piece rather than showing the top of the library.
     */
    if (!result.matched || (fromWords && result.source !== "words")) {
      onWorldsDesigning?.();
      const designed = await proposeWorldConcepts(current.id, concept);
      setBoard(designed.board);
      setStyleCards(null);
      return { kind: "worlds", concepts: designed.concepts, read: designed.concepts[0]?.sourceRead, libraryDeclined: !result.matched };
    }
    setStyleCards(result);
    return { kind: "library", picks: result.picks, matched: result.matched };
  }

  async function showWholeLibrary(): Promise<number> {
    const result = await proposeStylePicks(projectRef.current.id, { all: true });
    setStyleCards(result);
    return result.picks.length;
  }

  /** The look from the treatment: empty words ask the route to read the treatment whole, with the card in front of it. */
  async function designWorldsFromTreatment(): Promise<LookProposalOutcome & { kind: "worlds" }> {
    const designed = await proposeWorldConcepts(projectRef.current.id, "");
    setBoard(designed.board);
    setStyleCards(null);
    return { kind: "worlds", concepts: designed.concepts, read: designed.concepts[0]?.sourceRead };
  }

  async function writeTreatmentCard() {
    const { board, card } = await designTreatmentCard(projectRef.current.id);
    setBoard(board);
    return card;
  }

  /** The card's words go into the board's look, and the adoption is recorded. */
  async function lockStyle(style: Pick<StylePick, "id" | "name" | "tags" | "styleTags">): Promise<string> {
    const board = await boardOrOpen();
    const base = storyboardBoardStyleContract(board) ?? emptyStoryboardStyleContract();
    const locked = await saveStoryboardBoardStyleContract(
      projectRef.current.id,
      { ...base, tags: style.tags.join(", "), styleTags: style.styleTags.join(", ") },
      storyboardBoardSketchFidelity(board),
      storyboardBoardSketchMedium(board),
      style.name,
    );
    setBoard(locked);
    const compared = styleCards ? styleCards.picks.map((card) => card.id) : [];
    await recordStyleAdoption(projectRef.current.id, style.id, compared, null).catch(() => { /* the ledger row is a record, not the lock */ });
    return style.name;
  }

  /** A designed world becomes the look, never a library entry. */
  async function lockConcept(concept: StoryboardConceptV1): Promise<{ readonly title: string; readonly redrawn: boolean }> {
    const board = await boardOrOpen();
    const base = storyboardBoardStyleContract(board) ?? emptyStoryboardStyleContract();
    const locked = await saveStoryboardBoardStyleContract(
      projectRef.current.id,
      worldConceptStyleContract(concept, base),
      storyboardBoardSketchFidelity(board),
      storyboardBoardSketchMedium(board),
      concept.title,
    );
    setBoard(locked);
    return { title: concept.title, redrawn: locked.panels.some((panel) => panel.art) };
  }

  /** Draw every world not drawn yet, one receipted Run each, serial. Null when there is nothing to draw. */
  async function drawConcepts(onStart?: (count: number) => void): Promise<{ readonly total: number; readonly failures: readonly string[] } | null> {
    /*
     * THE WORLDS ONLY. A direction's key frames (drawDirection), a pitch's
     * proofs (drawPitchProofs) and a casting card's proof or candidates are
     * drawn from their own buttons; "Draw the looks" never admits them.
     */
    const todo = (projectRef.current.storyboardBoard?.concepts ?? []).filter((concept) => storyboardConceptIsWorld(concept) && !concept.art && concept.artRunId === null);
    if (todo.length === 0) return null;
    setDrawing(todo.map((concept) => concept.id));
    onStart?.(todo.length);
    const failures: string[] = [];
    for (const concept of todo) {
      try {
        const admitted = await renderStoryboardConceptPreview(projectRef.current.id, concept.id);
        await waitForConceptArt(concept.id, admitted.runId);
      } catch (caught) {
        failures.push(`${concept.title}: ${caught instanceof Error ? caught.message : "not drawn"}`);
      } finally {
        setDrawing((current) => current.filter((id) => id !== concept.id));
        await refreshBoard();
      }
    }
    return { total: todo.length, failures };
  }

  /**
   * READ THE MANIFEST (#166): every unread section on the local brain, one
   * request each, in order; the project is re-read at the end so every surface
   * sees what the Director read.
   */
  async function readBible(onSection?: (read: number, total: number) => void): Promise<{ readonly read: number; readonly total: number }> {
    let result = await readProjectBibleSection(projectRef.current.id);
    onSection?.(result.bible.read, result.bible.total);
    while (result.readSection !== null && !result.bible.complete) {
      result = await readProjectBibleSection(projectRef.current.id);
      onSection?.(result.bible.read, result.bible.total);
    }
    onProjectUpdated(await fetchProject(projectRef.current.id));
    return { read: result.bible.read, total: result.bible.total };
  }

  /** Direction A / B / C (#167): three from the whole manifest, replacing the last set. Nothing is drawn. */
  async function writeDirections(note?: string) {
    const written = await writeStoryboardDirections(projectRef.current.id, note?.trim() || undefined);
    await refreshBoard();
    return written;
  }

  /** One option's four key frames: created as concepts, then drawn one receipted Run each, serial. */
  async function drawDirection(
    optionId: string,
    drawing: { readonly stage?: "look" | "film-look"; readonly engine?: StoryboardConceptEngine; readonly redraw?: boolean } = {},
    onFrame?: (settled: number, total: number) => void,
  ): Promise<{ readonly total: number; readonly failures: readonly string[] }> {
    const prepared = await prepareStoryboardDirectionFrames(projectRef.current.id, optionId, drawing);
    /* Read the refreshed board itself: the ref only follows the project on the next render. */
    const refreshed = await fetchStoryboardBoard(projectRef.current.id).catch(() => null);
    if (refreshed?.board) setBoard(refreshed.board);
    const concepts = refreshed?.board?.concepts ?? projectRef.current.storyboardBoard?.concepts ?? [];
    const todo = prepared.conceptIds
      .map((id) => concepts.find((concept) => concept.id === id))
      .filter((concept): concept is StoryboardConceptV1 => Boolean(concept) && !concept!.art && concept!.artRunId === null);
    setDrawing((current) => [...current, ...todo.map((concept) => concept.id)]);
    onFrame?.(0, todo.length);
    const failures: string[] = [];
    for (const [index, concept] of todo.entries()) {
      try {
        const admitted = await renderStoryboardConceptPreview(projectRef.current.id, concept.id);
        await waitForConceptArt(concept.id, admitted.runId);
      } catch (caught) {
        failures.push(`${concept.title}: ${caught instanceof Error ? caught.message : "not drawn"}`);
      } finally {
        setDrawing((current) => current.filter((id) => id !== concept.id));
        await refreshBoard();
        onFrame?.(index + 1, todo.length);
      }
    }
    return { total: todo.length, failures };
  }

  /** One key frame drawn again, with new words when given: prepared, admitted, and waited for. */
  async function redrawDirectionFrame(
    optionId: string,
    frameIndex: number,
    drawing: { readonly engine?: StoryboardConceptEngine; readonly subject?: string; readonly picture?: string } = {},
  ): Promise<void> {
    const prepared = await redrawStoryboardDirectionFrame(projectRef.current.id, { optionId, frameIndex, ...drawing });
    await refreshBoard();
    setDrawing((current) => [...current, prepared.conceptId]);
    try {
      const admitted = await renderStoryboardConceptPreview(projectRef.current.id, prepared.conceptId);
      await waitForConceptArt(prepared.conceptId, admitted.runId);
    } finally {
      setDrawing((current) => current.filter((id) => id !== prepared.conceptId));
      await refreshBoard();
    }
  }

  /**
   * A DIRECTOR PITCH'S FOUR PROOFS (design §4.8, S7): prepared on the board
   * from the pitch's own words, then drawn one receipted Run each, serial, the
   * next admitted only after the last one's picture landed. The first refusal
   * or failed Run STOPS the loop and is reported; nothing is admitted again,
   * and no other engine is tried (AGENTS: after a guardian refusal, stop).
   */
  async function drawPitchProofs(
    artifactId: string,
    letter: string,
    drawing: { readonly stage?: "look" | "film-look"; readonly engine?: StoryboardConceptEngine; readonly redraw?: boolean } = {},
    onFrame?: (settled: number, total: number) => void,
  ): Promise<PitchProofDrawOutcome> {
    const prepared = await preparePitchProofs(projectRef.current.id, { artifactId, letter, ...drawing });
    setBoard(prepared.board);
    const todo = prepared.conceptIds
      .map((id) => (prepared.board.concepts ?? []).find((concept) => concept.id === id))
      .filter((concept): concept is StoryboardConceptV1 => Boolean(concept) && !concept!.art && concept!.artRunId === null);
    setDrawing((current) => [...current, ...todo.map((concept) => concept.id)]);
    onFrame?.(0, todo.length);
    let drawn = 0;
    let stopped: string | null = null;
    for (const [index, concept] of todo.entries()) {
      try {
        const admitted = await renderStoryboardConceptPreview(projectRef.current.id, concept.id);
        await waitForConceptArt(concept.id, admitted.runId);
        drawn += 1;
      } catch (caught) {
        stopped = `${concept.title}: ${caught instanceof Error ? caught.message : "not drawn"}`;
      } finally {
        /* Stopped: the frames after this one are no longer next in line. */
        const settled = new Set((stopped ? todo.slice(index) : [concept]).map((entry) => entry.id));
        setDrawing((current) => current.filter((id) => !settled.has(id)));
        await refreshBoard();
        onFrame?.(index + 1, todo.length);
      }
      if (stopped) break;
    }
    return { total: todo.length, drawn, stopped };
  }

  /** The artist's choice: the option becomes the treatment card and the look. */
  async function chooseDirection(optionId: string) {
    const directions = projectRef.current.storyboardBoard?.directions;
    if (!directions) throw new Error("There are no directions to choose from.");
    const { board } = await chooseStoryboardDirection(projectRef.current.id, optionId, directions.createdAt);
    setBoard(board);
    return board;
  }

  /** Save a world to the style library: the artist's own act, never automatic. */
  async function saveConcept(concept: StoryboardConceptV1): Promise<{ readonly title: string; readonly pictureError: string | null; readonly withPicture: boolean }> {
    const entry = await createStyle({ name: concept.title, tags: concept.tags, styleTags: concept.style, note: concept.design.slice(0, 600) });
    if (concept.art) {
      const res = await fetch(`/api/styles/${encodeURIComponent(entry.id)}/proof`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          filename: concept.art.ref.filename,
          subfolder: concept.art.ref.subfolder ?? "",
          type: concept.art.ref.type ?? "output",
          prompt: worldConceptBlocks(concept),
          seed: concept.seed,
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        return { title: concept.title, pictureError: body?.error ?? String(res.status), withPicture: false };
      }
    }
    return { title: concept.title, pictureError: null, withPicture: Boolean(concept.art) };
  }

  async function onCastingCard(cardId: string, work: () => Promise<CastingCardOutcome>): Promise<CastingCardOutcome> {
    let outcome: CastingCardOutcome = { kind: "busy" };
    const flight = await castingFlight.current.run(cardId, async () => {
      setCastingPending((current) => [...current, cardId]);
      try {
        outcome = await work();
      } finally {
        setCastingPending((current) => current.filter((id) => id !== cardId));
      }
    });
    return flight.outcome === "busy" ? { kind: "busy" } : outcome;
  }

  /** A casting card's proof: one receipted Run under the locked look; asked again, a fresh seed. */
  async function drawProof(cardId: string): Promise<CastingCardOutcome> {
    return onCastingCard(cardId, async () => {
      let conceptId: string | null = null;
      try {
        const admitted = await drawStoryboardCastingProof(projectRef.current.id, cardId);
        conceptId = admitted.conceptId;
        setBoard(admitted.board);
        if (admitted.outcome === "drawing") return { kind: "already-drawing" };
        setDrawing((current) => [...current, admitted.conceptId]);
        await waitForConceptArt(admitted.conceptId, admitted.runId);
        return { kind: "drawn" };
      } catch (caught) {
        return { kind: "failed", message: caught instanceof Error ? caught.message : "The proof was not drawn." };
      } finally {
        if (conceptId) setDrawing((current) => current.filter((id) => id !== conceptId));
        await refreshBoard();
      }
    });
  }

  /** Official, on the artist's word: the card's proof becomes the record the piece casts. */
  async function createOfficial(cardId: string): Promise<CastingCardOutcome> {
    return onCastingCard(cardId, async () => {
      try {
        const result = await createStoryboardCastingOfficial(projectRef.current.id, cardId);
        setBoard(result.board);
        onProjectUpdated(await fetchProject(projectRef.current.id));
        return { kind: "created", outcome: result.outcome, name: result.name, cardKind: result.kind };
      } catch (caught) {
        return { kind: "failed", message: caught instanceof Error ? caught.message : "That did not save." };
      }
    });
  }

  /** The artist tells the Director what a card should be (#169); the card's words change, nothing is drawn. */
  async function talkToCard(cardId: string, message: string) {
    const result = await talkToStoryboardCastingCard(projectRef.current.id, cardId, message);
    setBoard(result.board);
    return result;
  }

  /** The artist's own words on a card (#169). */
  async function editCardWords(cardId: string, words: { readonly role?: string; readonly subject?: string; readonly description?: string; readonly picture?: string }) {
    const result = await editStoryboardCastingCardWords(projectRef.current.id, cardId, words);
    setBoard(result.board);
    return result.card;
  }

  /** A card's three candidates (#169): prepared once, then drawn one receipted Run each, serial. `index` draws that one again alone. */
  async function drawCandidates(
    cardId: string,
    drawing: { readonly engine?: StoryboardConceptEngine; readonly redraw?: boolean; readonly index?: number } = {},
    onFrame?: (settled: number, total: number) => void,
  ): Promise<{ readonly total: number; readonly failures: readonly string[] }> {
    const prepared = await prepareStoryboardCastingCandidates(projectRef.current.id, cardId, drawing);
    setBoard(prepared.board);
    const todo = [...prepared.toDraw];
    setDrawing((current) => [...current, ...todo]);
    onFrame?.(0, todo.length);
    const failures: string[] = [];
    for (const [index, conceptId] of todo.entries()) {
      try {
        const admitted = await renderStoryboardConceptPreview(projectRef.current.id, conceptId);
        await waitForConceptArt(conceptId, admitted.runId);
      } catch (caught) {
        failures.push(`Candidate ${prepared.conceptIds.indexOf(conceptId) + 1}: ${caught instanceof Error ? caught.message : "not drawn"}`);
      } finally {
        setDrawing((current) => current.filter((id) => id !== conceptId));
        await refreshBoard();
        onFrame?.(index + 1, todo.length);
      }
    }
    return { total: todo.length, failures };
  }

  /** The artist's pick becomes the official record, in one word (#169): picked, then created. */
  async function makeCandidateOfficial(cardId: string, conceptId: string): Promise<CastingCardOutcome> {
    return onCastingCard(cardId, async () => {
      try {
        const picked = await pickStoryboardCastingCandidate(projectRef.current.id, cardId, conceptId);
        setBoard(picked.board);
        const result = await createStoryboardCastingOfficial(projectRef.current.id, cardId);
        setBoard(result.board);
        onProjectUpdated(await fetchProject(projectRef.current.id));
        return { kind: "created", outcome: result.outcome, name: result.name, cardKind: result.kind };
      } catch (caught) {
        return { kind: "failed", message: caught instanceof Error ? caught.message : "That did not save." };
      }
    });
  }

  /** Not the library record: the card becomes a proposal to design (#169). */
  async function redesignCard(cardId: string) {
    const result = await redesignStoryboardCastingCard(projectRef.current.id, cardId);
    setBoard(result.board);
    return result.board;
  }

  /** The adopted Headshot becomes the identity source of a character made from a full-body pick (#169): the artist's word. */
  async function confirmHeadshot(character: Character) {
    const headshot = character.views?.headshot;
    if (!headshot) throw new Error("There is no adopted Headshot to confirm yet.");
    return selectCharacterSource(character.id, "headshot", headshot, character.sourceArtifact?.artifactSha256 ?? null);
  }

  async function proposeCasting() {
    const result = await proposeStoryboardCasting(projectRef.current.id);
    setBoard(result.board);
    return result;
  }

  async function makeTurnaround(characterId: string) {
    return makeCharacterTurnaround(characterId);
  }

  /**
   * THE BOARD, WRITTEN FROM THE TREATMENT WHOLE WHEN THERE IS ONE, cut at a
   * sentence at the concept cap less the artist's guidance, so their words
   * always ride whole; the result says how much the writers read (#151).
   */
  async function writeBoard(size: { readonly sceneCount: number; readonly panelsPerScene: number }, guidance: string) {
    const current = await boardOrOpen();
    const project = projectRef.current;
    const extra = guidance.trim();
    const room = Math.max(0, STORYBOARD_GENERATE_CONCEPT_MAX_CHARS - (extra ? extra.length + 2 : 0));
    const reading = project.treatment?.trim() ? readAtSentence(project.treatment, room) : null;
    const source = reading ? reading.words : (project.brief?.trim() ?? "");
    const concept = [source, extra].filter((part) => part.length > 0).join("\n\n");
    if (!concept) throw new Error("Tell me the piece first; the board is written from it.");
    /* After the story card, the board is APPENDED behind it (the writer refuses a non-empty board otherwise). */
    const result = await generateStoryboardBoard(project.id, { concept, ...size, append: current.panels.length > 0 });
    const { board } = await fetchStoryboardBoard(project.id);
    if (board) setBoard(board);
    return { result, reading };
  }

  /** The DP reads every scene and proposes motion, camera and arrow changes; the board is untouched. */
  async function previewDp(): Promise<StoryboardDpPreview> {
    const proposal = await previewStoryboardDpPass(projectRef.current.id);
    setRevision(proposal.changes.length > 0 ? { kind: "dp", proposal } : null);
    return proposal;
  }

  /** The reviser proposes picture words without colour on a monochrome board; the board is untouched. */
  async function previewHues(): Promise<StoryboardHuePreview> {
    const proposal = await previewStoryboardHueRevision(projectRef.current.id);
    setRevision(proposal.changes.length > 0 ? { kind: "hues", proposal } : null);
    return proposal;
  }

  /**
   * The reviser proposes words that say what IS there; the board is untouched.
   *
   * A proposal can carry board-level rewrites with no panel changes at all —
   * the style contract is the amplifier (one negation there reaches every shot)
   * and has no apply path, because the look is the artist's. So the review panel
   * opens on panel changes, and `styleChanges` is reported in the reply either
   * way rather than being silently dropped when there are no panels to tick.
   */
  async function previewNegations(): Promise<StoryboardNegationPreview> {
    const proposal = await previewStoryboardNegationRevision(projectRef.current.id);
    setRevision(proposal.changes.length > 0 ? { kind: "negations", proposal } : null);
    return proposal;
  }

  function clearRevision() {
    setRevision(null);
  }

  async function refreshShots() {
    const result = await refreshStoryboardShots(projectRef.current.id);
    onProjectUpdated(await fetchProject(projectRef.current.id));
    return result;
  }

  return {
    setupRecovery,
    styleCards,
    drawing,
    castingPending,
    revision,
    setBoard,
    boardOrOpen,
    actions: {
      proposeSetup,
      useSetup,
      readBible,
      writeDirections,
      refreshBoard,
      drawDirection,
      redrawDirectionFrame,
      drawPitchProofs,
      chooseDirection,
      setKind,
      setCastPolicy,
      proposeStyles,
      showWholeLibrary,
      designWorldsFromTreatment,
      writeTreatmentCard,
      lockStyle,
      lockConcept,
      drawConcepts,
      saveConcept,
      drawProof,
      createOfficial,
      talkToCard,
      editCardWords,
      drawCandidates,
      makeCandidateOfficial,
      redesignCard,
      confirmHeadshot,
      proposeCasting,
      makeTurnaround,
      writeBoard,
      refreshShots,
      previewDp,
      previewHues,
      previewNegations,
      clearRevision,
    },
  };
}
