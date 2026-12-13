"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  GuidedConversation,
  type GuidedSetupProposal,
  type GuidedTurn,
} from "@/components/guided/guided-conversation";
import { GuidedPlanningResults, GuidedTable, type StyleCards, type WorkshopView } from "@/components/guided/guided-table";
import { PLANNING_BOARD_SIZES, usePlanningActions } from "@/components/director/use-planning-actions";
import { SKETCH_SECONDS_PER_PANEL, type SketchPassOutcome } from "@/components/storyboard/storyboard-sketch-run";
import { useStoryboardSketchPass } from "@/components/storyboard/use-storyboard-sketch-pass";
import { useRenderVerbs } from "@/components/use-render-verbs";
import { Badge, PANEL_2, PanelTitle, PINNED_2 } from "@/components/ui/primitives";
import { PanelRevisionReview, type PanelRevisionSummary } from "@/components/director/panel-revision-review";
import {
  fetchStoryboardBoard,
  saveStoryboardBoardStyleContract,
  uploadStoryboardSketchAnchor,
  clearStoryboardSketchAnchor,
} from "@/lib/api-client";
import { guidedSketchRequest, guidedState, type GuidedOption, type GuidedStage, type GuidedStageId } from "@/lib/projects/guided-script";
import { filmShotOrderDriftLines, filmShotsFollowPlanLines } from "@/lib/projects/film-shot-order";
import {
  STORYBOARD_MONOCHROME_MEDIA,
  STORYBOARD_SKETCH_MEDIA,
  storyboardSourceReadNote,
  type StoryboardSketchEngine,
  storyboardBoardSketchFidelity,
  storyboardBoardSketchMedium,
  storyboardBoardStyleContract,
  type StoryboardConceptV1,
} from "@/lib/projects/storyboard-board-types";
import { emptyStoryboardStyleContract } from "@/lib/projects/storyboard-style-contract";
import type { StylePick } from "@/lib/projects/style-picks";

import type { Character, Location, Project } from "@/lib/projects/types";
import type { CharacterManagedReferenceEngine } from "@/lib/projects/character-managed-reference-recipe";
import { cn } from "@/lib/utils";

/**
 * THE GUIDED FACE (#118): the default view of a project.
 *
 * The spine on top, the Director's conversation on the left, one thing to
 * look at on the right. The stage is derived from the project every render
 * by `guidedState`; the conversation is the script plus this session's
 * exchange; every write goes through the same routes the workshop calls.
 *
 * WHAT A REPLY DOES is the stage's `replyAction`, and it is the only place
 * the brain is asked anything from this face: it proposes the piece's
 * fields from the artist's words, proposes three directions from a concept,
 * or writes the board from the brief. A proposal is a card until the artist
 * says "use this" or "lock it"; the click writes, never the proposal.
 *
 * "Open in the workshop" is the one door to the tabs; the face never grows a
 * second copy of a control (#108).
 */
const COST_WORD: Record<GuidedStage["cost"], string | null> = {
  none: null,
  seconds: "seconds",
  minutes: "a few minutes",
  long: "minutes per shot",
};


export type PlanningStage = "brief" | "look" | "references" | "board";

/** Optional planning in the artist workspace; the existing controller owns every action. */
export function PlanningAssistant({ stage, ...props }: {
  stage: PlanningStage;
  project: Project;
  characters: readonly Character[];
  locations: readonly Location[];
  onProjectUpdated: (project: Project) => void;
  managedReferenceEngine: CharacterManagedReferenceEngine;
}) {
  return <GuidedFace {...props} planningStage={stage} />;
}

export function GuidedFace({
  project,
  characters,
  locations,
  onProjectUpdated,
  onOpenWorkshop,
  planningStage,
  managedReferenceEngine,
}: {
  project: Project;
  /** The library as of the page load, loaded with the project so the first paint is the face, not a blank. */
  characters: readonly Character[];
  locations: readonly Location[];
  onProjectUpdated: (project: Project) => void;
  onOpenWorkshop?: (view: WorkshopView, shotId?: string) => void;
  planningStage?: PlanningStage;
  /** This machine's managed-view engine: the turnaround chip is offered only where it can run (2026-09-28). */
  managedReferenceEngine: CharacterManagedReferenceEngine;
}) {
  /*
   * WHICH SKETCHES NO LONGER MATCH THEIR PANEL: the server's set, re-read
   * whenever the board moves. The spine counts a stale sketch as not drawn,
   * and the pass redraws it -- a sketch made before the look was locked is
   * not the piece's.
   */
  const [staleIds, setStaleIds] = useState<readonly string[]>([]);
  const boardUpdatedAt = project.storyboardBoard?.updatedAt ?? null;
  useEffect(() => {
    if (!boardUpdatedAt) { setStaleIds([]); return; }
    let live = true;
    void fetchStoryboardBoard(project.id)
      .then(({ staleSketchPanelIds }) => { if (live) setStaleIds(staleSketchPanelIds); })
      .catch(() => { /* the pass then draws only what has no sketch */ });
    return () => { live = false; };
  }, [project.id, boardUpdatedAt]);
  const state = useMemo(() => guidedState(project, characters, { staleSketchPanelIds: staleIds, managedReferenceEngine }), [project, characters, staleIds, managedReferenceEngine]);
  const [lookingAt, setLookingAt] = useState<GuidedStageId | null>(null);
  /* Snap back to the current stage whenever the project moves on. */
  useEffect(() => { setLookingAt(null); }, [state.current]);
  const planningId: GuidedStageId | undefined = planningStage
    ? ({ brief: "brief", look: "style", references: "refs", board: "shots" } as const)[planningStage]
    : undefined;
  const originalStage = state.stages.find((stage) => stage.id === (planningId ?? lookingAt ?? state.current))
    ?? state.stages[state.stages.length - 1];
  // Reuse the script's eligibility, but this surface cannot author or run a still/clip.
  const planningOptions = originalStage.options.filter(option =>
    /^(setup:|style:|card:|casting:|board:|dp:|hues:|bible:|directions:(write|choose:))/.test(option.id));
  if (planningStage === "board") {
    const refresh = state.stages.flatMap(stage => stage.options).find(option => option.id === "shots:refresh");
    if (refresh) planningOptions.push(refresh);
  }
  const viewing: GuidedStage = planningStage ? {
    ...originalStage, done: false, options: planningOptions,
    say: [planningStage === "look"
      ? "Describe a look, compare proposals, then choose one for the project. Each still keeps its own reviewed direction."
      : planningStage === "references"
        ? "Propose the people and places from the brief and project look. Draw a proof, then create an official reference only when you choose. Select references explicitly in Still."
        : planningStage === "board"
          ? "Plan the scenes, review the treatment reading, or ask for a camera and motion pass. Edit, draw, approve and build the board in its editor."
          : "Describe the piece. Review the proposed fields before choosing Use this to save them."],
    ask: planningStage === "board" ? "Add guidance for the next board proposal." : originalStage.ask,
    replyAction: planningStage === "board" ? "board" : originalStage.replyAction,
    replyPlaceholder: planningStage === "board" ? "Guidance for writing the board; use the board editor to draw and approve panels." : originalStage.replyPlaceholder,
  } : originalStage;
  const [turns, setTurns] = useState<readonly GuidedTurn[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const say = useCallback((turn: GuidedTurn) => setTurns((current) => [...current, turn]), []);
  /* The planning actions have one owner (#156): this face and the Director sidebar both call them. */
  const planning = usePlanningActions({
    project,
    onProjectUpdated,
    onWorldsDesigning: () => say({ kind: "director", lines: ["Nothing in your library is that. Let me think about it and design it for this piece, three ways."] }),
  });
  const { setupRecovery, styleCards, drawing, castingPending, setBoard, boardOrOpen, actions } = planning;

  /**
   * THE SKETCH PASS, held here so "sketch them" in the conversation and the
   * box on the table are one pass: same pending set, same loop, one progress.
   * Every panel refreshes the board so the artist watches the sheet fill in.
   */
  const sketchFinished = useCallback((outcome: SketchPassOutcome & { total: number }) => {
    const drawn = outcome.completed - outcome.failures.length;
    say({
      kind: "director",
      lines: [
        outcome.stopped
          ? `Stopped: ${drawn} drawn, the rest left for later.`
          : `Drawn: ${drawn} of ${outcome.total}.`,
        ...outcome.failures.slice(0, 5),
        outcome.failures.length === 0 && !outcome.stopped
          ? "Read the sheet. If the cut works, approve it; that locks the shot list."
          : "Say sketch them again and I retry what was left.",
      ],
    });
  }, [say]);
  /**
   * THE TWO DURABLE VERBS (#111), held here so the Director's chips and the
   * table's buttons are one verb with one watch.
   */
  const renderVerbs = useRenderVerbs({ project, onProjectUpdated });
  const sketchPass = useStoryboardSketchPass({
    projectId: project.id,
    board: project.storyboardBoard ?? null,
    staleIds,
    onBoardChanged: setBoard,
    onStaleIdsChanged: setStaleIds,
    refreshEachPanel: true,
    onFinished: sketchFinished,
  });

  async function withBusy(work: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "That did not work.";
      setError(message);
      say({ kind: "director", lines: [message] });
    } finally {
      setBusy(false);
    }
  }

  async function proposeSetup(message: string) {
    const outcome = await actions.proposeSetup(message);
    if (outcome.note) say({ kind: "director", lines: [outcome.note] });
    if (!outcome.offered) say({ kind: "director", lines: ["The saved setup changed while I was reading it. Send your reply again to review it against the current project."] });
  }

  async function proposeStyles(concept: string, fromWords: boolean) {
    const result = await actions.proposeStyles(concept, fromWords);
    if (result.kind === "worlds") {
      say({
        kind: "director",
        lines: [
          ...(result.libraryDeclined ? ["None of your saved looks suits this piece, so I designed new worlds for it."] : []),
          `${result.concepts.length === 1 ? "One world" : `${result.concepts.length} worlds`} on the table: ${result.concepts.map((entry) => entry.title).join(", ")}. Read them; argue with them; describe again and I design again.`,
          ...readLine(result.read, "your words"),
          "Say the word, or press Draw the three, and I draw each world from its own blocks, one picture each. Use the one that is this piece; save it to your library only if you want to keep it.",
        ],
      });
      return;
    }
    say({
      kind: "director",
      lines: result.picks.length === 0
        ? ["Your library has no style with a picture yet; describe what you want and I design one."]
        : [
          `${result.picks.length === 1 ? "One card" : `${result.picks.length} cards`} on the table: ${result.picks.map((pick) => pick.name).join(", ")}.`,
          result.matched
            ? "Lock the one that is the kind of picture this piece is, or describe another and I look again."
            : "I could not match those to the piece just now, so these are from the top of your library; describe what you want and I design it.",
        ],
    });
  }

  async function showWholeLibrary() {
    const count = await actions.showWholeLibrary();
    say({ kind: "director", lines: [`The whole library, ${count} cards, small. Lock one, or describe what you want and I narrow it or design it.`] });
  }

  async function drawProof(cardId: string) {
    setError(null);
    const outcome = await actions.drawProof(cardId);
    if (outcome.kind === "busy") say({ kind: "director", lines: ["One at a time; that card is already on its way."] });
    else if (outcome.kind === "already-drawing") say({ kind: "director", lines: ["That proof is already being drawn."] });
    else if (outcome.kind === "drawn") say({ kind: "director", lines: ["The proof is on its card. Draw it again for another, or say \"create it\" when it is right."] });
    else if (outcome.kind === "failed") {
      setError(outcome.message);
      say({ kind: "director", lines: [`The proof did not come back: ${outcome.message}`] });
    }
  }

  /** OFFICIAL, ON THE ARTIST'S WORD (#130): the card's proof becomes the record the piece casts. */
  async function createOfficial(cardId: string) {
    setError(null);
    const outcome = await actions.createOfficial(cardId);
    if (outcome.kind === "busy") say({ kind: "director", lines: ["One at a time; that card is already on its way."] });
    else if (outcome.kind === "failed") {
      setError(outcome.message);
      say({ kind: "director", lines: [`Not created: ${outcome.message}`] });
    } else if (outcome.kind === "created") {
      say({
        kind: "director",
        lines: [
          outcome.outcome === "already-official"
            ? `${outcome.name} is already official.`
            : outcome.cardKind === "character"
              ? `${outcome.name} is a character in the canvas now, with the proof you approved as its source. Select the reference explicitly in Still.`
              : `${outcome.name} is a location now, with the proof as its establishing view.`,
        ],
      });
    }
  }

  async function drawConcepts() {
    setError(null);
    const result = await actions.drawConcepts((count) => say({ kind: "director", lines: [`Drawing ${count === 1 ? "the world" : `${count} worlds`}, one at a time. The first pays the load; the rest take seconds.`] }));
    if (!result) return;
    say({
      kind: "director",
      lines: [
        result.failures.length < result.total ? "Drawn. They are on the table." : "None of the worlds came back.",
        ...result.failures,
        "Use the one that is this piece. Describe again and I design three others.",
      ],
    });
  }

  /**
   * SAVE TO LIBRARY: the artist's own act, never automatic. The world becomes
   * a style entry through the styles route the playground uses.
   */
  async function saveConcept(concept: StoryboardConceptV1) {
    await withBusy(async () => {
      const saved = await actions.saveConcept(concept);
      if (saved.pictureError) {
        say({ kind: "director", lines: [`${saved.title} is in your library, but its picture did not attach: ${saved.pictureError}.`] });
        return;
      }
      say({ kind: "director", lines: [`${saved.title} is in your library${saved.withPicture ? ", with its picture as the proof" : ""}. It stays yours for the next piece.`] });
    });
  }

  async function lockConcept(concept: StoryboardConceptV1) {
    await withBusy(async () => {
      const locked = await actions.lockConcept(concept);
      say({
        kind: "director",
        lines: [
          `${locked.title} is the project look for planning. Review each still's treatment and exact instruction in Still.`,
          locked.redrawn ? "The sketches already drawn were drawn before this look; they are redrawn with the rest." : "",
        ].filter((line) => line.length > 0),
      });
    });
  }

  /**
   * SKETCH THEM: the words, or the chip, run the same pass the table's box
   * runs. The Director says what each sketch is made from before it starts,
   * so the artist can check the look reached the drawing without opening
   * anything. Not awaited: the conversation stays open for notes while the
   * pass runs, and the box on the table carries the progress.
   */
  async function sketchPanels() {
    const board = await boardOrOpen();
    if (sketchPass.running) {
      say({ kind: "director", lines: ["Already drawing; the progress is on the table."] });
      return;
    }
    /* The server's set, read now: what the page showed may predate a lock made in another tab, or a moment ago. */
    const pending = await sketchPass.refreshPending();
    if (pending.length === 0) {
      say({
        kind: "director",
        lines: [board.panels.length === 0
          ? "There is no shot list to draw yet. Pick a size and I write it."
          : "Every panel is drawn in the look that stands. Read the sheet."],
      });
      return;
    }
    const look = board.styleConfirmedCandidate?.trim() || null;
    const medium = storyboardBoardSketchMedium(board);
    const mediumLabel = STORYBOARD_SKETCH_MEDIA.find((entry) => entry.id === medium)?.label ?? medium;
    const redrawn = pending.filter((panel) => panel.art).length;
    say({
      kind: "director",
      lines: [
        `Drawing ${pending.length === board.panels.length ? `all ${pending.length}` : pending.length} panels${look ? ` in ${look}` : ""}, as ${mediumLabel}: each is its own beat first, then the world's design and staging${STORYBOARD_MONOCHROME_MEDIA.has(medium) ? "" : " and palette"}.`,
        ...(redrawn > 0 ? [`${redrawn} of them ${redrawn === 1 ? "was" : "were"} drawn before the look changed and ${redrawn === 1 ? "is" : "are"} redrawn.`] : []),
        `About ${Math.max(1, Math.round((pending.length * SKETCH_SECONDS_PER_PANEL) / 60))} min; the first pays the load. Keep this tab open; Stop on the table leaves the rest for later.`,
      ],
    });
    void sketchPass.start();
  }

  async function lockStyle(pick: StylePick) {
    await withBusy(async () => {
      const name = await actions.lockStyle(pick);
      say({ kind: "director", lines: [`${name} is the project look. Review each still's instruction and reference treatment in Still.`] });
    });
  }

  /*
   * HOW THE PANELS ARE DRAWN (2026-09-04): the engine rides on the contract's
   * own PATCH under its in-flight guard; the anchor is one multipart upload,
   * hash-bound into every reference sketch. Each refreshes the board and the
   * Director says what changed, in craft words.
   */
  async function setSketchEngine(engine: StoryboardSketchEngine) {
    await withBusy(async () => {
      const board = await boardOrOpen();
      const base = storyboardBoardStyleContract(board) ?? emptyStoryboardStyleContract();
      const saved = await saveStoryboardBoardStyleContract(project.id, base, storyboardBoardSketchFidelity(board), storyboardBoardSketchMedium(board), undefined, engine);
      setBoard(saved);
      say({ kind: "director", lines: [engine === "reference"
        ? "The panels are drawn from your reference sheet now: one panel of it is Image 1 and the whole style, the official character is Image 2. Minutes a panel; every drawn sketch is redrawn."
        : "The panels are drawn as quick sketches now: half a minute each, the medium clause carrying the style. Every drawn sketch is redrawn."] });
    });
  }

  async function uploadSketchAnchor(file: File) {
    await withBusy(async () => {
      await boardOrOpen();
      const saved = await uploadStoryboardSketchAnchor(project.id, file);
      setBoard(saved);
      say({ kind: "director", lines: [`${file.name} is the anchor: every sketch from the reference sheet is drawn in its hand.`] });
    });
  }

  async function clearSketchAnchor() {
    await withBusy(async () => {
      const saved = await clearStoryboardSketchAnchor(project.id);
      setBoard(saved);
      say({ kind: "director", lines: ["The anchor is cleared; the reference engine waits for another sheet panel."] });
    });
  }

  async function writeBoard(size: { sceneCount: number; panelsPerScene: number }, guidance: string) {
    const { result, reading } = await actions.writeBoard(size, guidance);
    say({
      kind: "director",
      lines: [
        `${result.panels.length} panels written across ${size.sceneCount} scenes, each with a camera move and a motion line.`,
        ...(reading ? [`The writers ${storyboardSourceReadNote(reading.read)} of the treatment${reading.read.readChars < reading.read.totalChars ? ", cut at a sentence; the rest did not reach them" : ""}.`] : []),
        ...result.notes.slice(0, 3),
        "Draw them all on the table; then read the sheet.",
      ],
    });
  }

  async function reply(text: string) {
    say({ kind: "artist", text });
    await withBusy(async () => {
      switch (viewing.replyAction) {
        case "setup":
          await proposeSetup(text);
          return;
        case "style":
          await proposeStyles(text, true);
          return;
        case "board":
          setPendingGuidance(text);
          say({ kind: "director", lines: ["Noted. Pick a size and I write the board with that in mind."] });
          return;
        case "sketch":
          if (guidedSketchRequest(text)) {
            await sketchPanels();
            return;
          }
          say({ kind: "director", lines: ["Noted.", viewing.ask] });
          return;
        case "note":
          say({ kind: "director", lines: ["Noted.", viewing.ask] });
          return;
      }
    });
  }

  /* Words typed at the board stage before a size is picked ride into the concept. */
  const [pendingGuidance, setPendingGuidance] = useState("");

  async function pick(option: GuidedOption) {
    await withBusy(async () => {
      if (option.id.startsWith("kind:")) {
        const kind = option.id.slice("kind:".length) as "music-video" | "visual";
        await actions.setKind(kind);
        say({ kind: "director", lines: [kind === "visual" ? "A silent piece. Set its length on the table; music can go under the cut later." : "A music video. Attach the song and its length is the piece's."] });
        return;
      }
      if (option.id.startsWith("turnaround:make:")) {
        const characterId = option.id.slice("turnaround:make:".length);
        const result = await actions.makeTurnaround(characterId);
        const label = (view: string) => ({ body: "Full Body", side: "Side", back: "Back" })[view] ?? view;
        say({
          kind: "director",
          lines: [
            result.outcome === "complete"
              ? "Every view is already made."
              : result.queued.length > 0
                ? `Queued: ${result.queued.map((entry) => label(entry.view)).join(", ")}. When it lands, review it in the studio; then say the word again for the rest.`
                : "Nothing could be started yet.",
            ...result.waiting.slice(0, 3).map((entry) => `${label(entry.view)} waits: ${entry.reason}`),
          ],
        });
        return;
      }
      if (option.id.startsWith("cast:")) {
        const castPolicy = option.id.slice("cast:".length) as "none" | "single" | "ensemble";
        await actions.setCastPolicy(castPolicy);
        say({ kind: "director", lines: [castPolicy === "none" ? "Nobody appears; no people to reference." : "Noted who is in it. They are made in the character studio, on the table at the references."] });
        return;
      }
      if (option.id === "setup:propose") {
        await proposeSetup(project.brief ?? "");
        return;
      }
      /* Direction A / B / C (#166, #167): read the whole manifest, write three directions, draw one's frames, choose one. */
      if (option.id === "bible:read") {
        const read = await actions.readBible();
        say({ kind: "director", lines: [`I read ${read.read} of ${read.total} sections of your manifest.`] });
        return;
      }
      if (option.id === "directions:write") {
        const written = await actions.writeDirections();
        say({ kind: "director", lines: [...written.directions.options.map((entry) => `${entry.letter}: ${entry.title}. ${entry.logline}`), "Draw their frames to see them, then choose one."] });
        return;
      }
      if (option.id.startsWith("directions:draw:")) {
        const result = await actions.drawDirection(option.id.slice("directions:draw:".length));
        say({ kind: "director", lines: [`${result.total - result.failures.length} of ${result.total} frames drawn.`, ...result.failures] });
        return;
      }
      if (option.id.startsWith("directions:choose:")) {
        const board = await actions.chooseDirection(option.id.slice("directions:choose:".length));
        say({ kind: "director", lines: [`${board.styleConfirmedCandidate ?? "The direction"} is chosen. Its world is the look and its card is on the table.`] });
        return;
      }
      if (option.id === "style:propose") {
        await proposeStyles(project.brief?.trim() || `${project.name}${project.songTitle ? `, ${project.songTitle}` : ""}, a music video`, false);
        return;
      }
      if (option.id === "style:all") {
        await showWholeLibrary();
        return;
      }
      if (option.id === "style:design") {
        /* THE LOOK FROM THE TREATMENT (#130 step 1): empty words ask the route to read the treatment whole, with the card in front of it. */
        const designed = await actions.designWorldsFromTreatment();
        say({
          kind: "director",
          lines: [
            `${designed.concepts.length === 1 ? "One world" : `${designed.concepts.length} worlds`} read from the treatment: ${designed.concepts.map((entry) => entry.title).join(", ")}.`,
            ...readLine(designed.read, "the treatment"),
            "Draw them, then choose the project look. Review each still's treatment and exact instruction in Still.",
          ],
        });
        return;
      }
      if (option.id === "card:write") {
        const card = await actions.writeTreatmentCard();
        say({
          kind: "director",
          lines: card
            ? [
              card.logline,
              ...readLine(card.sourceRead, "the treatment"),
              `Four frames: ${card.frames.map((frame) => frame.title).join("; ")}.`,
              `The arc: ${card.arc.map((beat) => beat.movement).join(" → ")}.`,
              "It is on the table. Pick a size and I write the scenes from it.",
            ]
            : ["I could not read that into a card just now. Try again."],
        });
        return;
      }
      if (option.id === "casting:propose") {
        const result = await actions.proposeCasting();
        const cards = (result.board.casting ?? []).filter((card) => card.status !== "dropped");
        say({
          kind: "director",
          lines: [
            `${result.people === 0 ? "No people, as the piece has none" : `${result.people === 1 ? "One person" : `${result.people} people`}`}; ${result.places === 1 ? "one place" : `${result.places} places`}. The cards are on the table.`,
            ...readLine(result.board.castingRead, "the treatment"),
            ...cards.slice(0, 6).map((card) => `${card.kind === "character" ? "Person" : "Place"}: ${card.name}. ${card.role}`),
            "Say which to draw a proof of; nothing is created until you say so.",
          ],
        });
        return;
      }
      if (option.id === "dp:read") {
        /* A PREVIEW (#156): the DP proposes; the panels change only for the ones the artist ticks and applies. */
        const result = await actions.previewDp();
        say({
          kind: "director",
          lines: [
            result.changes.length === 0
              ? `The DP read all ${result.read} panels and would change nothing: every motion line acts and no camera repeats.`
              : `The DP read ${result.read} panels and proposes changes to ${result.changes.length}: ${result.changes.filter((c) => c.motion !== undefined).length} motion lines, ${result.changes.filter((c) => c.camera !== undefined).length} cameras. Tick the ones to keep and apply them; nothing is changed until you do.`,
            ...result.notes.slice(0, 2),
          ],
        });
        return;
      }
      if (option.id === "hues:revise") {
        const result = await actions.previewHues();
        say({
          kind: "director",
          lines: [
            result.outcome === "not-monochrome"
              ? "This board's sketches are in colour, so a colour word in the words renders there; nothing to take out."
              : result.outcome === "clean"
                ? `All ${result.read} panels are free of colour words already.`
                : `The reviser read ${result.read} panels and proposes words without a colour word for ${result.changes.length}${result.refused.length > 0 ? `; ${result.refused.length} could not be revised (${result.refused[0].reason})` : ""}. Tick the ones to keep and apply them.`,
            ...result.notes.slice(0, 2),
          ],
        });
        return;
      }
      if (option.id === "sketch:all") {
        await sketchPanels();
        return;
      }
      if (option.id === "shots:refresh") {
        const result = await actions.refreshShots();
        say({
          kind: "director",
          lines: [
            result.refreshed.length === 0
              ? "Every shot already follows its panel."
              : result.refreshed.some((shot) => shot.film)
                ? "The Film shots follow the board again: recorded instructions, frame timing, ordered cast and seed restored. Existing media stays; review still instructions and ordered images before accepting them."
                : `${result.refreshed.length === 1 ? "1 shot follows" : `${result.refreshed.length} shots follow`} the board again: the words and the camera are the panel's, in the look that stands. Seeds and pictures already made are untouched.`,
            ...result.refused.map((entry) => `${entry.label} ${entry.reason}.`),
            ...(result.follow ? filmShotsFollowPlanLines(result.follow, !!result.orderProposal) : filmShotOrderDriftLines(result.order)),
          ],
        });
        return;
      }
      if (option.id === "stills:all" || option.id === "motion:all") {
        const phase = option.id === "stills:all" ? "keyframes" : "clips";
        const result = await renderVerbs.run(phase);
        if (!result) return;
        say({
          kind: "director",
          lines: [
            result.admitted === 0
              ? "Nothing was queued."
              : `${result.admitted} ${phase === "keyframes" ? (result.admitted === 1 ? "still" : "stills") : (result.admitted === 1 ? "clip" : "clips")} queued in the ledger. They land one at a time on the table; this tab can close.`,
            ...result.refused,
          ],
        });
        return;
      }
      const size = PLANNING_BOARD_SIZES[option.id];
      if (size) {
        await writeBoard(size, pendingGuidance);
        setPendingGuidance("");
      }
    });
  }

  function revisionDone(summary: PanelRevisionSummary) {
    actions.clearRevision();
    say({ kind: "director", lines: [summary.discarded
      ? "Discarded; the panels keep their words."
      : `${summary.applied === 1 ? "1 panel" : `${summary.applied} panels`} changed${summary.refused > 0 ? `; ${summary.refused} kept their words` : ""}.`] });
  }
  const revisionReview = planning.revision
    ? <PanelRevisionReview projectId={project.id} {...planning.revision} onBoardChanged={setBoard} onDone={revisionDone} />
    : null;

  async function useSetup(proposal: GuidedSetupProposal) {
    if (!setupRecovery.isCurrentProposal(proposal)) return;
    await withBusy(async () => {
      if (await actions.useSetup(proposal)) say({ kind: "director", lines: ["Written on the project. Next, the references."] });
    });
  }

  if (planningStage) return <div className="space-y-3" aria-label={`${planningStage} planning assistant`}>
    <p className="text-xs text-muted">Proposals are optional. Saving a setup, choosing a look, drawing a proof and creating a reference each require their own action.</p>
    <div className={cn(PANEL_2, "flex min-h-72 flex-col p-3")}>
      <GuidedConversation
        state={{ ...state, stages: [viewing], current: viewing.id, complete: false }}
        viewing={viewing} turns={turns} pendingSetup={planningStage === "brief" ? setupRecovery.pending : null}
        draft={setupRecovery.reply} onDraftChange={setupRecovery.setReply} busy={busy}
        onReply={reply} onPick={pick} onUseSetup={useSetup} />
      {error && <p role="alert" className="mt-2 text-xs text-danger">{error}</p>}
    </div>
    {revisionReview}
    <GuidedPlanningResults stage={viewing} project={project} characters={characters} locations={locations}
      busy={busy} styleCards={styleCards} drawing={drawing} castingPending={castingPending}
      onLockStyle={lockStyle} onLockConcept={lockConcept} onDrawConcepts={drawConcepts}
      onDrawProof={drawProof} onCreateOfficial={createOfficial} onSaveConcept={saveConcept} />
  </div>;
  if (!onOpenWorkshop) throw new Error("The legacy guided face requires its workspace navigation.");

  const cost = COST_WORD[viewing.cost];

  return (
    <div className="space-y-4">
      {/* THE SPINE */}
      <ol className="flex flex-wrap items-center gap-1.5" aria-label="Where this piece stands">
        {state.stages.map((stage, index) => {
          const isViewing = stage.id === viewing.id;
          const isCurrent = stage.id === state.current;
          return (
            <li key={stage.id} className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setLookingAt(stage.id === state.current ? null : stage.id)}
                title={stage.done ? stage.did : stage.ask}
                className={`focusable flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-meta transition-colors ${
                  isViewing
                    ? "border-accent bg-accent/10 text-fg"
                    : stage.done
                      ? "border-line text-muted hover:text-fg"
                      : isCurrent
                        ? "border-accent/50 text-fg"
                        : "border-line/60 text-muted/60 hover:text-muted"
                }`}
              >
                <span className={`inline-block h-1.5 w-1.5 rounded-full ${stage.done ? "bg-good" : isCurrent ? "bg-accent animate-pulse" : "bg-line"}`} aria-hidden />
                {stage.label}
                {stage.of && !stage.done && (
                  <span className="font-mono text-3xs text-muted">{stage.of.done}/{stage.of.total}</span>
                )}
              </button>
              {index < state.stages.length - 1 && <span className="text-2xs text-line" aria-hidden>›</span>}
            </li>
          );
        })}
        <li className="ml-auto flex items-center gap-2">
          {state.complete
            ? <Badge tone="good">kept</Badge>
            : <Badge tone="accent">{state.done} of {state.total}</Badge>}
        </li>
      </ol>

      <div className="grid gap-4 lg:grid-cols-[minmax(320px,420px)_minmax(0,1fr)]">
        {/* THE CONVERSATION */}
        <div className={cn(PINNED_2, "flex h-[70vh] min-h-[480px] flex-col p-3 lg:sticky lg:top-(--sticky-top)")}>
          <GuidedConversation
            state={state}
            viewing={viewing}
            turns={turns}
            pendingSetup={setupRecovery.pending}
            draft={setupRecovery.reply}
            onDraftChange={setupRecovery.setReply}
            busy={busy}
            onReply={reply}
            onPick={pick}
            onUseSetup={useSetup}
          />
          {error && <p className="mt-2 text-meta text-danger">{error}</p>}
        </div>

        {/* THE TABLE */}
        <div className="min-w-0 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <PanelTitle as="h2">{viewing.label}</PanelTitle>
            <span className="text-meta text-muted">{viewing.ask}</span>
            {cost && !viewing.done && (
              <Badge tone={viewing.cost === "long" ? "warm" : "neutral"}>{cost}</Badge>
            )}
          </div>
          <GuidedTable
            key={viewing.id}
            stage={viewing}
            project={project}
            characters={characters}
            locations={locations}
            busy={busy}
            styleCards={styleCards}
            drawing={drawing}
            castingPending={castingPending}
            onProjectUpdated={onProjectUpdated}
            onOpenWorkshop={onOpenWorkshop}
            onLockStyle={lockStyle}
            onLockConcept={lockConcept}
            onDrawConcepts={drawConcepts}
            onDrawProof={drawProof}
            onCreateOfficial={createOfficial}
            onSaveConcept={saveConcept}
            onSetSketchEngine={setSketchEngine}
            onUploadSketchAnchor={uploadSketchAnchor}
            onClearSketchAnchor={clearSketchAnchor}
            sketchPass={sketchPass}
            renderVerbs={renderVerbs}
          />
        </div>
      </div>
    </div>
  );
}

/** The Director's sentence saying how much a planning pass read (#151); nothing when the pass did not record it. */
function readLine(read: Parameters<typeof storyboardSourceReadNote>[0], what: string): string[] {
  const note = storyboardSourceReadNote(read);
  if (!note || !read) return [];
  return read.readChars < read.totalChars
    ? [`I ${note} of ${what}, cut at a sentence; the rest did not reach me. Shorten it or put what matters first, and ask again.`]
    : [`I ${note} of ${what}.`];
}
