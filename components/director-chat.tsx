"use client";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Badge, Button, CONTROL_SURFACE, OVERLAY, PANEL_2, PILL, PanelTitle, Select, Spinner, WELL } from "@/components/ui/primitives";
import { AcceptingAlso, RevisionDiff } from "@/components/director/revision-diff";
import { DirectorReorderProposalCard } from "@/components/director/reorder-proposal-card";
import { ThinkingSteps, ThinkingToggle, useThinkingOpen } from "@/components/director/director-thinking";
import { observedTimeline, type ThinkingObservation } from "@/lib/director/thinking-timeline";
import { DirectorStoryReview } from "@/components/director/story-review";
import { DirectorAssetReview, DirectorAssetsOnPage } from "@/components/director/asset-review";
import { DirectorCharacterReferenceReview } from "@/components/director/character-reference-review";
import { DirectorBoardProductionReviewCard, DirectorBoardPictureEditReviewCard } from "@/components/director/board-production-review";
import { DirectorStillDirectionReviewCard } from "@/components/director/still-direction-review";
import { DirectorCutReviewCard } from "@/components/director/cut-review";
import { FilmMultishotTake } from "@/components/editor/film-multishot-take";
import { DirectorQualityReviewCard } from "@/components/director/quality-review";
import type { DirectorQualityReviewReading } from "@/lib/director/quality-review-types";
import { useRouter } from "next/navigation";
import Link from "next/link";
import type { DirectorReorderProposalView } from "@/lib/director/reorder-proposal";
import {
  getDirectorRead,
  getDirectorReorderProposals,
  proposeDirectorReorder,
  decideDirectorReorderProposal,
  acceptShotPromptCandidate,
  runPlanningStage,
  stopPlanningJob,
} from "@/lib/api-client";
import { parseChatMarkdown, type ChatInline } from "@/lib/director/chat-markdown";
import { directorServerLeadParts } from "@/lib/director/server-lead";
import { fetchProject, viewUrl } from "@/lib/api-client";
import { directorConversationRequestId, directorProjectObservationIsNewer, useDirectorConversation } from "@/components/director/use-director-conversation";
import { FILM_STAGE_WORDS, filmAnswerWords, filmCardStep, filmCastHoldLine, filmCastNeeds, filmNotesPlainLines, filmNow, type FilmCardOnPage } from "@/lib/director/film-next-step";
import { filmStillStep } from "@/lib/director/film-still-step";
import { filmMotionStep } from "@/lib/director/film-motion-step";
import { PlanningFindingList } from "@/components/director/pitch-look-board";
import { useLocationAngleReadings } from "@/components/director/use-location-angles";
import { filmAngleLocationIds } from "@/lib/director/film-angle-pictures";
import { directorUsesFilmPlanning } from "@/lib/director/program";
import { DirectorNowStrip } from "@/components/director/director-now-strip";
import { directorNow, directorPassUnderWay, type DirectorNowAction, type DirectorNowStop } from "@/lib/director/director-now";
import { directorConversationRows, type DirectorConversationRow } from "@/lib/director/conversation-plain";
import type { ArtistStage } from "@/lib/projects/artist-workspace-stage";
import type { DirectorClipReviewBinding, DirectorConversationCommand, DirectorConversationExecution, DirectorConversationMessage, DirectorConversationReading, DirectorConversationSnapshot, DirectorLocationCandidate, DirectorPitchLetter } from "@/lib/director/conversation-types";
import type { PlanningFinding } from "@/lib/projects/planning/planning-findings";
import type { LtxI2vPromptCandidate } from "@/lib/projects/prompt-authorship";
import type { DirectorReadCall } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import { sameComfyRef } from "@/lib/projects/character-source";
import { directorConversationEntry } from "@/lib/director/production-intent";
import { DIRECTOR_DRAFT_BRIEF_TEXT, DIRECTOR_DRAFT_STORY_TEXT, DIRECTOR_STARTER_ACTIONS, DIRECTOR_STORY_NOTE_MAX_CHARS, directorComposerNote, directorFirstConversationApplies,
  directorStartingIdea, directorStartingIdeaRequestId, directorStarterActions, directorStarterRecord, directorTappedQuestion, type DirectorStarterAction,
  directorIdeaLengthLines, directorIdeaLengthMismatch, directorLengthClock, directorDraftRevisePress, directorDraftReviseClosing, directorDraftUnchangedLead } from "@/lib/director/first-conversation";
import { DIRECTOR_PROOF_CARD_MAX_NEW_RUNS, DIRECTOR_SOURCE_CHANGED_NOTE, type DirectorStarterReply } from "@/lib/director/conversation-types";
import { directorQualityReviewRequested } from "@/lib/director/quality-review-intent";
import { directorQualityFinishRequest } from "@/lib/director/quality-review-stop";
import { directorMotionCraftReading } from "@/lib/director/craft-guidance";
import { directorModelRouteWords } from "@/lib/director/model-routing-words";
import { directorTurnOutcomeLines, directorTurnTextWriter } from "@/lib/director/turn-outcome";
import { directorReadingEvidenceLines } from "@/lib/director/evidence-view";
import type { DirectorCurrentEditReview, DirectorEditSequenceContext, DirectorEditSequenceReview } from "@/lib/director/edit-sequence-types";
import { applyEditSequenceCommand, planEditSequence } from "@/lib/projects/edit-sequence";
import { currentEditSequence } from "@/lib/projects/edit-sequence-state";
import { filmCompletionReadingWords } from "@/lib/projects/project-cut-state";
import { directorShotFilmWords, directorShotMention, directorShotNumbersTitle, directorShotPickerMatches } from "@/lib/director/shot-mention";
import type {
  DirectorReport,
  DirectorRow,
  Energy,
  Project,
  RundownArc,
  Shot,
} from "@/lib/projects/types";

/** How many messages of each list the chat shows at once, and adds per "Show earlier" press. */
export const DIRECTOR_CHAT_WINDOW = 40;
/** "Finish this review" is the artist asking again, in the conversation: the review owner reads only what its last record left out. */
const finishQualityReview = (send: (text: string, operation: DirectorConversationCommand) => Promise<void>, reading: DirectorQualityReviewReading) =>
  send(directorQualityFinishRequest(reading.scope), { kind: "review-project-quality", scope: reading.scope });

/** Local-only optimistic fields; server messages never carry them. */
type ChatMessage = DirectorConversationMessage & {
  pending?: boolean;
  failed?: boolean;
  startedAt?: number;
};

/** View actions registered by the existing sequence Editor; mutations retain its CAS/history authority. */
/** The start of a request a page action hands to the Director's message box; the artist finishes and sends it. */
export interface DirectorCompose { readonly text: string; readonly at: number }

/** What a Film's page gives the panel: the step its card reads, on every tab, the planner's own panel, and the ways back to the page. */
export interface DirectorFilmPanel {
  readonly reading: FilmCardOnPage;
  readonly activity: React.ReactNode;
  /** The planning pass's live block, for the Now strip while it writes (2026-12-06). */
  readonly live?: React.ReactNode;
  /** Where the looks being written are, in a few words. */
  readonly progress: string | null;
  readonly refresh: () => unknown;
  readonly navigate: (tab: ArtistStage) => void;
  /** Leave the expanded conversation, so the page is in view. */
  readonly leave: () => void;
}

export interface DirectorCompanionActions {
  preview: () => void;
  undo: (entryId: string) => Promise<void>;
  entryId: string | null;
  canUndo: boolean;
  busy: boolean;
}

export function DirectorChat({
  project,
  selectedShot,
  onSelectShot,
  onClearSelection,
  onProjectUpdated,
  showHeader = true,
  onBeforeSend,
  editingSequence = false,
  getEditorContext,
  onReviewInEditor,
  companionActions,
  conversationVisible = true,
  filmCard = null,
  compose = null,
  filmPanel = null,
}: {
  project: Project;
  selectedShot: Shot | null;
  onSelectShot?: (shotId: string) => void;
  onClearSelection: () => void;
  onProjectUpdated: (project: Project) => void;
  /** The Director sidebar supplies its own heading. */
  showHeader?: boolean;
  /** Lets the sidebar take a typed "yes" as accepting its one card; true means handled, nothing is sent. */
  onBeforeSend?: (text: string) => Promise<boolean> | boolean;
  editingSequence?: boolean;
  getEditorContext?: () => DirectorEditSequenceContext | null;
  onReviewInEditor?: (context: DirectorEditSequenceContext | null) => void;
  companionActions?: DirectorCompanionActions | null;
  /** A collapsed Edit companion stays mounted, but hidden layout must not replace its reading position. */
  conversationVisible?: boolean;
  /** The film's next-step card is on the page with this reading (Director Film, a planning tab): the panel reads the same step. */
  filmCard?: FilmCardOnPage | null;
  /** Words a page action put in the message box ("Revise with Director", 2026-12-01); each new `at` places them once. Never sent. */
  compose?: DirectorCompose | null;
  filmPanel?: DirectorFilmPanel | null;
}) {
  const conversation = useDirectorConversation(project.id, !editingSequence || conversationVisible);
  /* The same angle readings the card reads, from the one shared reader, so the panel and the card name one step. */
  const angleReadings = useLocationAngleReadings(filmAngleLocationIds(conversation.snapshot?.state.artifacts));
  const router = useRouter();
  const messages = conversation.snapshot?.messages ?? [];
  /* A BOUNDED CHAT (owner, 2026-11-20: "only so much... dont want the browser crashing"). A long film's conversation
     carries hundreds of messages and their full cards (take 2: ~150, 34 of them 1.4 MB quality reviews). The page shows
     the newest DIRECTOR_CHAT_WINDOW of each list (the conversation, and the history under its disclosure) and adds that many
     more per press, so at most twice that many messages are on the page however long the film's conversation grows. */
  const [shownVisible, setShownVisible] = useState(DIRECTOR_CHAT_WINDOW);
  const [shownRecorded, setShownRecorded] = useState(DIRECTOR_CHAT_WINDOW);
  useEffect(() => { setShownVisible(DIRECTOR_CHAT_WINDOW); setShownRecorded(DIRECTOR_CHAT_WINDOW); }, [project.id]);
  const appliedEditReviews = new Set(messages.flatMap(message => message.conversation?.editSequenceApplied
    ? [`${message.conversation.editSequenceApplied.messageId}:${message.conversation.editSequenceApplied.sourceSha256}`] : []));
  const qualityMessageIds = new Map<string, string>();
  for (const message of messages) if (message.role === "assistant" && message.conversation?.qualityReview) {
    qualityMessageIds.set(message.conversation.qualityReview.requestId, message.id);
  }
  const film = directorUsesFilmPlanning(project);
  const storyReading = conversation.snapshot?.state.story;
  const storyPending = !!storyReading?.proposal && storyReading.adoption?.proposalMessageId !== storyReading.proposal.binding.messageId;
  // An empty Film's first conversation: plain replies with tap-to-answer options and one press to a story draft.
  // Decided only from a read conversation: a brief-only Film may already have planning work the read reveals.
  const firstConversation = film && !editingSequence && !!conversation.snapshot && directorFirstConversationApplies(project, conversation.snapshot.state);
  const storySourceSha = firstConversation ? storyReading?.sourceSha ?? null : null;
  // The same pure reading the tests use: the brief alone, then the brief and the artist's own turns.
  const startingIdea = firstConversation ? directorStartingIdea(project, messages, conversation.snapshot?.state) : null;
  const brief = firstConversation ? project.brief?.trim() ?? "" : "";
  /* A length the artist's words state that the film is not set to (story-identity U4): computed from the current project,
     so it goes once the Length changes. It records nothing; the Brief step's own Length > Save is the only writer. */
  const lengthMismatch = firstConversation && startingIdea ? directorIdeaLengthMismatch(project, directorIdeaLengthLines(project, messages)) : null;
  const planningReview = !storyPending && !!conversation.snapshot?.question && !["film-notes", "film-look"].includes(conversation.snapshot.question.binding.stage);
  const latestApplied = messages.findLast(message => !!message.conversation?.editSequenceApplied);
  const appliedBinding = latestApplied?.conversation?.editSequenceApplied;
  const appliedReview = appliedBinding ? messages.find(message => message.conversation?.editSequenceReview?.messageId === appliedBinding.messageId
    && message.conversation.editSequenceReview.sourceSha256 === appliedBinding.sourceSha256)?.conversation?.editSequenceReview : undefined;
  let currentAppliedReview: DirectorEditSequenceReview | undefined;
  if (editingSequence && appliedReview && appliedReview.proposedSequenceSha256 === appliedBinding?.sequenceSha256) {
    try {
      const appliedSequence = appliedReview.commands.reduce(applyEditSequenceCommand, appliedReview.sequence);
      if (JSON.stringify(currentEditSequence(project.editor)) === JSON.stringify(appliedSequence)) currentAppliedReview = appliedReview;
    } catch { /* A historical review cannot claim current undo authority. */ }
  }
  const latestUserIndex = messages.findLastIndex(message => message.role === "user");
  const latestAssistant = messages.findLast(message => message.role === "assistant");
  const latestAssistantId = latestAssistant?.id;
  // The newest Director reply offers the draft unless it already is a story draft (its card has Fresh take), or it was written while a
  // draft waited: then its own press revises that draft (wave 2 corr-8).
  const draftOnReplyId = firstConversation && storySourceSha && startingIdea && latestAssistant && !latestAssistant.conversation?.story
    && !directorStarterRecord(latestAssistant.conversation?.starter)?.draftRevision ? latestAssistant.id : null;
  const previouslyRecordedMessages = film || editingSequence ? messages.filter((message, index) => {
    if (message.conversation?.historical || message.conversation?.kind === "decision" || message.conversation?.kind === "proofs") return true;
    if (!editingSequence) return false;
    const review = message.conversation?.editSequenceReview;
    const applied = !!review && appliedEditReviews.has(`${review.messageId}:${review.sourceSha256}`);
    if (applied || message.conversation?.editSequenceApplied) return true;
    if (review) return JSON.stringify(currentEditSequence(project.editor)) !== JSON.stringify(review.sequence);
    if (message.conversation?.currentEditReview && (message.id !== latestAssistantId || message.conversation.currentEditReview.revision !== project.editor?.revision)) return true;
    if (message.conversation?.qualityReview && !["queued", "running"].includes(message.conversation.qualityReview.status)) return true;
    return latestUserIndex >= 0 && index < latestUserIndex;
  }) : [];
  const recordedIds = new Set(previouslyRecordedMessages.map(message => message.id));
  const recordedMessages = editingSequence ? messages.filter((message, index) => {
    if (recordedIds.has(message.id)) return true;
    if (message.role !== "user" || conversation.pending && conversation.submission?.userMessageId === message.id) return false;
    const answer = messages[index + 1];
    return answer?.role === "assistant" && recordedIds.has(answer.id)
      && !!(answer.conversation?.currentEditReview || answer.conversation?.editSequenceReview || answer.conversation?.editSequenceApplied);
  }) : previouslyRecordedMessages;
  /* A Film's conversation reads as one (2026-12-04): each event once, in plain words, its records under the bubble's Details. */
  const plain = film && !editingSequence;
  const currentMessages = film || editingSequence ? messages.filter(message => !recordedMessages.includes(message)) : messages;
  const currentRows = plain ? directorConversationRows(currentMessages, conversation.snapshot?.state) : null;
  const rows = new Map([...currentRows ?? [], ...plain ? directorConversationRows(recordedMessages, conversation.snapshot?.state) : []].map(row => [row.message.id, row]));
  const visibleMessages = currentRows ? currentRows.map(row => row.message) : currentMessages;
  const latestReplyId = plain ? visibleMessages.findLast(message => message.role === "assistant")?.id : latestAssistantId;
  const editResultAvailable = editingSequence && !!conversation.submission?.assistantMessageId && (visibleMessages.some(message => message.id === conversation.submission?.assistantMessageId
    && !!(message.conversation?.currentEditReview || message.conversation?.editSequenceReview))
    || !!currentAppliedReview && latestApplied?.id === conversation.submission.assistantMessageId);
  const [companionError, setCompanionError] = useState<string | null>(null);
  async function undoAppliedEdit() {
    const entryId = project.editor?.cursor;
    if (!currentAppliedReview || !entryId || !companionActions?.canUndo || companionActions.busy || appliedBinding?.entryId !== entryId || companionActions.entryId !== entryId) return;
    setCompanionError(null);
    try { await companionActions.undo(entryId); }
    catch (error) { setCompanionError(error instanceof Error ? error.message : "Could not undo this edit. Refresh the sequence before trying again."); }
  }
  const [input, setInput] = useState("");
  const composer = useRef<HTMLTextAreaElement | null>(null);
  /* A page action's words land in the box with the caret after them, focused; nothing is sent until the artist sends it. */
  useEffect(() => {
    if (!compose?.text) return;
    setInput(compose.text);
    const box = composer.current;
    if (box) { box.focus(); const end = compose.text.length; if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => box.setSelectionRange?.(end, end)); }
  }, [compose?.at, compose?.text]);
  const [legacyBusy, setBusy] = useState(false);
  const executionActive=!!conversation.execution && !["complete","failed"].includes(conversation.execution.phase);
  const busy = legacyBusy || !!conversation.pending && !conversation.pending.failed || executionActive;
  const savedPendingUser=!!conversation.pending && !!conversation.submission?.userMessageId && messages.some(row=>row.id===conversation.submission!.userMessageId);
  const assets = film ? conversation.snapshot?.state.assets : undefined;
  const activeAssetWork = !!assets?.authorizations.some(row => ["authorized", "ready", "admitting", "running", "stopping"].includes(row.status));
  const historicalAssets = editingSequence && !!(assets?.historicalSource || assets?.completedHandoff) && !activeAssetWork;
  const references = film ? conversation.snapshot?.state.characterReferences : undefined;
  const historicalReferences = editingSequence && !!references?.historicalSource
    && !references.characters.some(person => person.views.some(view => view.run && ["queued", "running", "stopping"].includes(view.run.status)));
  const quality = conversation.snapshot?.state.qualityReview;
  const historicalQuality = editingSequence && (!quality || !["queued", "running"].includes(quality.status));
  const assetReviewAvailable = !!(assets?.binding && assets.phaseId && !assets.error && !assets.completedHandoff && !assets.historicalSource);
  const pendingAssetRole = assetReviewAvailable ? assets!.cards.find(card => card.kind === "character" && card.officialId && !card.castLinked && card.reviewed
    && card.candidates.some(candidate => candidate.conceptId === card.selectedConceptId && candidate.status === "completed" && candidate.artSha256)) : undefined;
  /*
   * ONE PLACE TO ACT (owner, 2026-11-17: "i feel like we lose the user here"). While the film's next-step card holds the
   * cast's making, its candidates and presses are on the page only: the panel reads the very step the card shows
   * (`filmCardStep`) and, where that step says so (`panelNote`), says it in one line instead of a second copy.
   */
  /*
   * WORK FOR AN EARLIER LOOK IS KEPT, NOT ASKED ABOUT (owner, 2026-11-17: switched the film from look B to A and the
   * panel went on showing B's drawn candidates with "handoff is blocked"). An asset phase bound to a look or style that
   * is no longer the accepted one can do nothing until a new phase starts; it folds into a closed record.
   */
  const acceptedNow = (kind: string) => conversation.snapshot?.state.artifacts.find(row => row.kind === kind && (row.key ?? "") === "" && row.status === "accepted")?.id ?? null;
  const assetsEarlier = !!(film && assets?.error && assets.binding && (acceptedNow("film.look") && assets.binding.lookArtifactId !== acceptedNow("film.look")
    || acceptedNow("film.design.style") && assets.binding.styleArtifactId !== acceptedNow("film.design.style")));
  const cardStep = film && filmCard && !editingSequence ? filmCardStep({ project, snapshot: conversation.snapshot, ...filmCard, angleReadings }) : null;
  const castOnPage = cardStep?.panelNote ?? null;
  /* A cast draft the server cannot take while the look still needs someone waits quietly, without a question. */
  const castHold = film && conversation.snapshot?.question?.binding.stage === "film-design-presence"
    ? filmCastHoldLine(filmCastNeeds(conversation.snapshot.state.artifacts, conversation.snapshot.state.assets)) : null;
  const assetReviewTarget = castOnPage ? null : pendingAssetRole ? { role: pendingAssetRole.cardId, label: `Review ${pendingAssetRole.name}'s form and role` }
    : assetReviewAvailable && !assets!.carryForwardArtifactId && assets!.cards.length > 0 && assets!.cards.every(card => card.officialId && (card.kind !== "character" || card.castLinked))
      ? { role: null, label: "Review updated cast draft" } : null;
  const [showPicker, setShowPicker] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const visibleRef = useRef(conversationVisible); visibleRef.current = conversationVisible;
  const visibleScroll = useRef<{ projectId: string; top: number; width: number; height: number; anchor?: { selector: string; id: string; offset: number } } | null>(null);
  function rememberVisibleScroll() {
    const pane = scrollRef.current;
    if (!editingSequence || !visibleRef.current || !pane || pane.clientHeight <= 0) return;
    const top = pane.getBoundingClientRect?.().top;
    const candidates = ["[data-director-edit-result]", "[data-director-message-id]"].flatMap(selector =>
      Array.from(pane.querySelectorAll?.<HTMLElement>(selector) ?? []).map(node => ({ selector, node, bounds: node.getBoundingClientRect() })))
      .filter(row => top !== undefined && row.bounds.bottom > top && row.bounds.top < top + pane.clientHeight)
      .sort((a, b) => a.bounds.top - b.bounds.top);
    const first = candidates[0];
    visibleScroll.current = { projectId: project.id, top: pane.scrollTop, width: pane.clientWidth, height: pane.clientHeight,
      ...(first ? { anchor: { selector: first.selector, id: (first.node.dataset.directorEditResult ?? first.node.dataset.directorMessageId)!, offset: first.bounds.top - top! } } : {}) };
  }
  function restoreVisibleScroll() {
    const pane = scrollRef.current, saved = visibleScroll.current;
    if (!visibleRef.current || !pane || pane.clientHeight <= 0 || saved?.projectId !== project.id) return;
    const anchor = saved.anchor && Array.from(pane.querySelectorAll?.<HTMLElement>(saved.anchor.selector) ?? [])
      .find(node => (node.dataset.directorEditResult ?? node.dataset.directorMessageId) === saved.anchor!.id);
    const top = anchor ? pane.scrollTop + anchor.getBoundingClientRect().top - pane.getBoundingClientRect().top - saved.anchor!.offset : saved.top;
    pane.scrollTo({ top: Math.max(0, top) });
    rememberVisibleScroll();
  }
  useLayoutEffect(() => {
    if (visibleScroll.current?.projectId !== project.id) visibleScroll.current = null;
    if (!editingSequence || !conversationVisible || !scrollRef.current) return;
    restoreVisibleScroll();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(restoreVisibleScroll);
    observer?.observe(scrollRef.current);
    return () => observer?.disconnect();
  }, [editingSequence, conversationVisible, project.id]);
  const followMessages = useRef(true);
  /* The strip under a Film's conversation grows and shrinks; a reader at its end stays at its end. */
  useEffect(() => {
    const pane = scrollRef.current;
    if (!plain || !pane || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => { if (followMessages.current) pane.scrollTop = pane.scrollHeight; });
    observer.observe(pane);
    return () => observer.disconnect();
  }, [plain, project.id]);
  const scrollProject = useRef(project.id);
  const lastScrolledMessage = useRef<string | null>(null);
  const lastAnchoredSubmission = useRef<string | null>(null);
  const revealEditRequest = useRef<string | null>(null);
  const latestMessageId = messages.at(-1)?.id ?? null;
  const [proposals, setProposals] = useState<DirectorReorderProposalView[]>([]);
  const [proposalBusy, setProposalBusy] = useState(false);
  const [proposalError, setProposalError] = useState<string | null>(null);
  const proposing = useRef(false);
  const currentProjectId = useRef(project.id);
  currentProjectId.current = project.id;
  const updateProjectRef = useRef(onProjectUpdated); updateProjectRef.current = onProjectUpdated;
  const latestProject = useRef(project); latestProject.current = project;
  const appliedProject = useRef<Project | null>(null);
  useEffect(() => {
    if (conversation.project?.id === project.id && appliedProject.current !== conversation.project) {
      appliedProject.current = conversation.project;
      if (directorProjectObservationIsNewer(conversation.project, latestProject.current)) updateProjectRef.current(conversation.project);
    }
  }, [project.id, conversation.project]);

  const shots = useMemo(
    () => [...project.shots].sort((a, b) => a.index - b.index),
    [project.shots],
  );

  // What's typed after the trailing "@" (null → no fresh @ token in the input).
  const pickerToken = useMemo(() => {
    const m = /(^|\s)@(\w*)$/.exec(input);
    return m ? m[2] : null;
  }, [input]);

  const pickerShots = useMemo(() => {
    if (pickerToken === null) return [];
    // A Shot is found by the Director's number, the film's number or its label; picking it inserts the mention that
    // resolves to it (`shot-mention.ts`), whichever number was typed.
    return shots
      .filter((s) => directorShotPickerMatches(s, shots, pickerToken))
      .slice(0, 12);
  }, [shots, pickerToken]);

  useEffect(() => {
    let alive = true;
    setInput("");
    setProposals([]);
    setProposalError(null);
    getDirectorReorderProposals(project.id)
      .then(rows => {
        if (alive) setProposals(current => [...rows.filter(row => !current.some(saved => saved.proposal.id === row.proposal.id)), ...current]);
      })
      .catch(error => { if (alive) setProposalError(error instanceof Error ? error.message : "Could not read saved proposals."); });
    return () => {
      alive = false;
    };
  }, [project.id]);

  async function propose(direction: "earlier" | "later") {
    if (!selectedShot || proposing.current) return;
    proposing.current = true; setProposalBusy(true); setProposalError(null);
    try {
      const view = await proposeDirectorReorder(project.id, selectedShot.id, direction);
      if (currentProjectId.current !== view.proposal.projectId) return;
      setProposals(rows => [...rows.filter(row => row.proposal.id !== view.proposal.id), view]);
    } catch (error) { setProposalError(error instanceof Error ? error.message : "Could not issue a reorder preview."); }
    finally { proposing.current = false; setProposalBusy(false); }
  }

  async function decideProposal(proposalId: string, decision: "accept" | "refuse") {
    const result = await decideDirectorReorderProposal(proposalId, decision);
    if (currentProjectId.current !== result.project.id) return;
    setProposals(rows => rows.map(row => row.proposal.id === proposalId ? result : row));
    onProjectUpdated(result.project);
  }

  useEffect(() => {
    if (scrollProject.current !== project.id) {
      scrollProject.current = project.id; followMessages.current = true; lastScrolledMessage.current = null; lastAnchoredSubmission.current = null; revealEditRequest.current = null;
    }
    if (editingSequence && !conversationVisible) return;
    const submission = conversation.submission;
    const editAnswerId = editingSequence && submission?.requestId === revealEditRequest.current ? submission?.assistantMessageId : null;
    if (editAnswerId) {
      const pane = scrollRef.current;
      const result = pane && Array.from(pane.querySelectorAll?.<HTMLElement>("[data-director-edit-result]") ?? [])
        .find(row => row.dataset.directorEditResult === editAnswerId);
      if (pane && result) {
        pane.scrollTo({ top: Math.max(0, pane.scrollTop + result.getBoundingClientRect().top - pane.getBoundingClientRect().top - 8) });
        rememberVisibleScroll();
        result.focus({ preventScroll: true });
        revealEditRequest.current = null;
        lastAnchoredSubmission.current = submission?.userMessageId ?? null;
        lastScrolledMessage.current = latestMessageId;
        followMessages.current = false;
        return;
      }
    }
    if (editingSequence && lastScrolledMessage.current === null && !submission) {
      if (visibleScroll.current) { lastScrolledMessage.current = latestMessageId; return; }
      const currentResultId = currentAppliedReview ? latestApplied?.id : visibleMessages.findLast(message => !!(message.conversation?.currentEditReview || message.conversation?.editSequenceReview))?.id;
      const pane = scrollRef.current;
      const result = pane && currentResultId && Array.from(pane.querySelectorAll?.<HTMLElement>("[data-director-edit-result]") ?? [])
        .find(row => row.dataset.directorEditResult === currentResultId);
      if (pane && result) {
        pane.scrollTo({ top: Math.max(0, pane.scrollTop + result.getBoundingClientRect().top - pane.getBoundingClientRect().top - 8) });
        rememberVisibleScroll(); lastScrolledMessage.current = latestMessageId; followMessages.current = false;
        return;
      }
    }
    const anchorId = submission ? submission.userMessageId ?? `pending-${submission.requestId}`
      : lastScrolledMessage.current === null ? visibleMessages.findLast(message => message.role === "user")?.id : null;
    if (anchorId && anchorId !== lastAnchoredSubmission.current) {
      const pane = scrollRef.current;
      const bubble = pane && Array.from(pane.querySelectorAll?.<HTMLElement>("[data-director-message-id]") ?? [])
        .find(row => row.dataset.directorMessageId === anchorId);
      if (pane && bubble) {
        pane.scrollTo({ top: Math.max(0, pane.scrollTop + bubble.getBoundingClientRect().top - pane.getBoundingClientRect().top - 12) });
        rememberVisibleScroll();
        lastAnchoredSubmission.current = anchorId;
        lastScrolledMessage.current = latestMessageId;
        // Keep the artist's turn and acknowledgement in view as job results grow.
        // Scrolling back to the bottom explicitly resumes following new messages.
        followMessages.current = plain && pane.scrollHeight - pane.scrollTop - pane.clientHeight <= 80;
        return;
      }
    }
    if (latestMessageId === lastScrolledMessage.current) return;
    lastScrolledMessage.current = latestMessageId;
    if (followMessages.current) { scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight }); rememberVisibleScroll(); }
  }, [project.id, latestMessageId, conversation.submission?.requestId, conversation.submission?.userMessageId, conversation.submission?.assistantMessageId, editingSequence, editResultAvailable, conversationVisible]);

  // "@" autocomplete: show a shot picker while typing a fresh @ token.
  // Escape closes it; typing (token change) reopens.
  useEffect(() => {
    setShowPicker(pickerToken !== null);
    setHighlight(0);
  }, [pickerToken]);

  function pickShot(shot: Shot) {
    setInput((v) => v.replace(/(^|\s)@\w*$/, `$1${directorShotMention(shot)} `));
    setShowPicker(false);
  }

  function reviewAssetHandoff() {
    const pane = scrollRef.current;
    if (!pane || !assetReviewTarget) return;
    const target = Array.from(pane.querySelectorAll<HTMLElement>("[data-director-asset-role], [data-director-asset-action]"))
      .find(node => assetReviewTarget.role ? node.dataset.directorAssetRole === assetReviewTarget.role : node.dataset.directorAssetAction === "prepare-cast-draft");
    if (!target) return;
    followMessages.current = false;
    pane.scrollTo({top:Math.max(0,pane.scrollTop + target.getBoundingClientRect().top - pane.getBoundingClientRect().top - 24)});
    target.focus({preventScroll:true});
  }

  async function send() {
    const text = input.trim();
    if (!text || busy || !conversation.current) return;
    const wording=directorConversationEntry(text).text;
    const editorContext = getEditorContext?.() ?? null;
    const qualityReviewTurn = directorQualityReviewRequested(text);
    // Carry the exact preview the artist is answering, rather than resolving a
    // later candidate after reconnect. This context alone grants no authority.
    const motionPreviewTurn = /^(?:please\s+)?(?:prepare|show|propose)\b/i.test(wording)
      && /\b(?:bounded|one[- ]run|single[- ]run)\b/i.test(wording)
      && /\b(?:motion|animation|clip)\s+(?:test|pilot|proposal)\b/i.test(wording);
    const motionDraftTurn = /^(?:please\s+)?(?:prepare|draft|write|propose|preview|revise)\b[^.!?;\n]*?\b(?:motion|animation)\b/i.test(wording);
    const taskHeader = wording.split(/[“"]/, 1)[0].split(/[.!;\n]/, 1)[0];
    const namedTaskTurn = (motionPreviewTurn || motionDraftTurn || /^(?:please\s+)?(?:save|authorize)\b/i.test(wording))
      && !/\b(?:which|why|whether)\b|\?/i.test(taskHeader);
    // Quoted creative words never change task identity or turn an instruction into a question.
    const namedShot = namedTaskTurn ? /\bshot\s*#?\s*(\d+)\b/i.exec(taskHeader) : null;
    const namedShotId = namedShot ? shots.find(shot => shot.index === Number(namedShot[1]))?.id : undefined;
    const focusId = namedShotId ?? selectedShot?.id;
    const candidateMessage = visibleMessages.filter(message => message.role === "assistant" && message.conversation?.motionCandidate
      && !message.conversation.historical && (!focusId || message.shotId === focusId)).at(-1);
    const candidate = candidateMessage?.conversation?.motionCandidate;
    const motionCandidate = candidate && candidateMessage ? {messageId:candidateMessage.id,candidateId:candidate.id,candidateSha256:candidate.candidateSha256,shotId:candidate.shotId} : null;
    const testMessage = visibleMessages.filter(message => message.role === "assistant" && message.conversation?.motionTestProposal
      && !message.conversation.historical && (!focusId || message.shotId === focusId)).at(-1);
    const test = testMessage?.conversation?.motionTestProposal;
    const motionTest = test && testMessage ? {messageId:testMessage.id,proposalSha:test.proposalSha,shotId:test.shotId} : null;
    const managedPeople = conversation.snapshot?.state.characterReferences?.characters.filter(person=>new RegExp(`\\b${person.name.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")}\\b`,"i").test(wording)) ?? [];
    const managedView = /\bheadshot\b/i.test(wording) ? "headshot" : /\bfull[- ]body\b/i.test(wording) ? "body" : null;
    const managed = managedPeople.length === 1 ? managedPeople[0].views.find(view=>view.targetView===managedView) : null;
    const characterReference = managed?.preview ? {messageId:managed.preview.messageId,previewSha:managed.preview.previewSha,
      ...(managed.output ? {outputSha256:managed.output.outputReceipt.sha256,outputReceiptEventId:managed.output.outputReceipt.eventId} : {})} : null;
    const boardReview = visibleMessages.filter(message => message.role === "assistant" && !message.conversation?.historical
      && message.conversation?.boardProductionReview).at(-1)?.conversation?.boardProductionReview;
    const pictureReview = visibleMessages.filter(message => message.role === "assistant" && !message.conversation?.historical
      && message.conversation?.boardPictureEditReview).at(-1)?.conversation?.boardPictureEditReview;
    const displayedCut = visibleMessages.filter(message => message.role === "assistant" && !message.conversation?.historical
      && message.conversation?.cutReview).at(-1)?.conversation?.cutReview;
    const cutReview = displayedCut ? {messageId:displayedCut.messageId,sourceSha256:displayedCut.sourceSha256} : null;
    const latestActionable = visibleMessages.filter(message => message.role === "assistant" && !message.conversation?.historical
      && (message.conversation?.editSequenceReview || message.conversation?.motionCandidate || message.conversation?.motionTestProposal
        || message.conversation?.stillDirectionReview || message.conversation?.cutReview || message.conversation?.boardProductionReview || message.conversation?.boardPictureEditReview)).at(-1);
    const displayedEdit = latestActionable?.conversation?.editSequenceReview;
    const editApplied = displayedEdit && messages.some(message => message.conversation?.editSequenceApplied?.messageId === displayedEdit.messageId
      && message.conversation?.editSequenceApplied?.sourceSha256 === displayedEdit.sourceSha256);
    const editSequenceReview = displayedEdit && !editApplied ? {messageId:displayedEdit.messageId,sourceSha256:displayedEdit.sourceSha256} : null;
    const boardProduction = boardReview ? {messageId:boardReview.messageId,contentSha256:boardReview.contentSha256,findingsSha256:boardReview.findingsSha256} : null;
    const boardPictureEdit = pictureReview ? {messageId:pictureReview.messageId,previewSha256:pictureReview.previewSha256} : null;
    // Bind a verdict to the media in this displayed review, never a newer
    // server read or a motion proposal's opening image. This carries no consent.
    const reviewIndex = /\bshot\s*#?\s*(\d+)\b/i.exec(text);
    const stillReview = visibleMessages.filter(message => message.role === "assistant" && !message.conversation?.historical
      && message.conversation?.stillDirectionReview && (!reviewIndex || message.conversation.stillDirectionReview.shotNumber === Number(reviewIndex[1])))
      .at(-1)?.conversation?.stillDirectionReview;
    const stillDirection = stillReview ? {messageId:stillReview.messageId,shotId:stillReview.shotId,previewSha256:stillReview.preview.previewSha256} : null;
    // Freeze the exact displayed source and matching grant before Send. This
    // context alone never authorizes a render, and replay resends these bytes.
    const stillTarget = conversation.snapshot?.state.retrieval?.shots.find(shot => reviewIndex
      ? shot.index === Number(reviewIndex[1]) : shot.shotId === focusId);
    const stillSourceKey = stillTarget?.sourceSha && stillTarget.directionRevision
      ? `${stillTarget.shotId}:${stillTarget.sourceSha}:${stillTarget.directionRevision}` : null;
    const stillGrants = (conversation.snapshot?.state.retrieval?.budgets ?? []).filter(grant => grant.scope === "production-stills"
      && grant.authorizationSha && grant.remainingNewRuns > 0 && !grant.error && stillSourceKey && grant.targets.includes(stillSourceKey));
    const stillGrant = stillGrants.length === 1 ? stillGrants[0] : null;
    const stillRender = stillGrant?.authorizationSha && stillTarget?.sourceSha && stillTarget.directionRevision
      ? {authorizationId:stillGrant.authorizationId,authorizationSha:stillGrant.authorizationSha,shotId:stillTarget.shotId,
        sourceSha:stillTarget.sourceSha,directionRevision:stillTarget.directionRevision} : null;
    const displayed = !conversation.snapshot?.question ? conversation.snapshot?.state.production?.shots.find(shot => reviewIndex
      ? shot.index===Number(reviewIndex[1]) : shot.id===focusId) : null;
    const reviewedClip = conversation.snapshot?.state.retrieval?.shots.find(shot=>shot.shotId===displayed?.id)?.clip;
    const clipReview:DirectorClipReviewBinding|null = displayed?.clip && displayed.clipRunId && reviewedClip?.receiptBound
      && !reviewedClip.error && reviewedClip.runId===displayed.clipRunId && reviewedClip.sha256 && sameComfyRef(displayed.clip,reviewedClip.ref)
      ? {projectId:project.id,shotId:displayed.id,runId:displayed.clipRunId,output:{...displayed.clip},artifactSha256:reviewedClip.sha256,
        ...(reviewedClip.verdict?.eventId ? {verdictEventId:reviewedClip.verdict.eventId} : {})} : null;
    const clipReviewTurn = /\b(?:keep|approve|accept|reject)\b/i.test(text) && /\b(?:clip|take)\b/i.test(text);
    // This is only a routing hint: the server owns the exact approval grammar
    // and refuses missing proposal context. A legacy card cannot consume it.
    const motionApprovalTurn = /\bauthorize\b/i.test(text) && /\b(?:runs?|clips?)\b/i.test(text);
    const editorTurn = editingSequence && !motionPreviewTurn && !motionDraftTurn && !motionApprovalTurn && !clipReviewTurn && !qualityReviewTurn
      && !/^(?:please\s+)?(?:render|generate|animate)\b/i.test(wording);
    if (onBeforeSend && !editorTurn && !directorUsesFilmPlanning(project) && !editSequenceReview && !motionCandidate && !motionTest && !motionApprovalTurn && !motionPreviewTurn && !clipReviewTurn && !qualityReviewTurn) {
      setBusy(true);
      try {
        if (await onBeforeSend(text)) { setInput(""); return; }
      } finally {
        setBusy(false);
      }
    }
    // Prepend the selected shot as an explicit tag so it's recorded + resolvable.
    const tagged =
      selectedShot && !editorTurn && !directorUsesFilmPlanning(project) && !editSequenceReview && !motionCandidate && !motionTest && !motionApprovalTurn && !motionPreviewTurn && !clipReviewTurn && !qualityReviewTurn && !/@?\b(?:shot|scene)\s*#?\s*\d+/i.test(text)
        ? `${directorShotMention(selectedShot)} ${text}`
        : text;
    setInput("");
    const requestId = directorConversationRequestId();
    if (editingSequence) revealEditRequest.current = requestId;
    const result = await conversation.send({ text: tagged, shotId: editorTurn ? null : focusId ?? motionCandidate?.shotId ?? null, requestId,
      ...(editorContext ? {editorContext} : {}),
      ...(!editorTurn && motionCandidate ? {motionCandidate} : {}),
      ...(!editorTurn && motionTest ? {motionTest} : {}),
      ...(!editorTurn && clipReview ? {clipReview} : {}),
      ...(!editorTurn && characterReference ? {characterReference} : {}),
      ...(!editorTurn && boardProduction ? {boardProduction} : {}),
      ...(!editorTurn && boardPictureEdit ? {boardPictureEdit} : {}),
      ...(!editorTurn && cutReview ? {cutReview} : {}),
      ...(editSequenceReview ? {editSequenceReview} : {}),
      ...(!editorTurn && stillDirection ? {stillDirection} : {}),
      ...(!editorTurn && stillRender ? {stillRender} : {}),
      ...(storyPending && storyReading?.proposal ? {replyToMessageId:storyReading.proposal.binding.messageId}
        : conversation.snapshot?.question ? { replyToMessageId: conversation.snapshot.question.binding.messageId } : {}) });
    if (result && result.id !== project.id) router.push(`/projects/${result.id}?stage=brief`);
    else if (result && namedShotId && namedShotId !== selectedShot?.id && (motionPreviewTurn || motionDraftTurn)) {
      // A named request changes the visible focus too; a later "this" approval
      // must never describe one Shot while carrying another Shot's identities.
      if (onSelectShot) onSelectShot(namedShotId);
      else {
        // The standalone Glass Box has no workspace selection owner.
        const query = new URLSearchParams(window.location.search);
        query.set("shot",namedShotId);
        router.replace(`${window.location.pathname}?${query}`);
      }
    }
  }

  /* r11: the motion-test proposal's own Authorize button: the existing owner's sentence (DIRECTOR_MOTION_TEST_AUTHORIZE_TEXT in
     lib/director/motion-render-proposal.ts, a server module) with this exact proposal's binding. */
  async function authorizeMotionTest(message: ChatMessage) {
    const proposal = message.conversation?.motionTestProposal;
    if (busy || !conversation.current || !proposal || message.conversation?.historical) return;
    await conversation.send({ text: "Authorize one run for this proposed motion test.", shotId: proposal.shotId, requestId: directorConversationRequestId(),
      /* A re-presented proposal (r12, a go-ahead) is the newest proposal for its Shot and the one card the owner accepts;
         earlier cards for it are stale (review r12, HIGH 1). */
      motionTest: { messageId: message.id, proposalSha: proposal.proposalSha, shotId: proposal.shotId } });
  }
  /* r14: a semantic proposal card's own button: the card's exact command and the proposal it names. The server checks the
     card is its own, the newest of its kind, unpressed and still built the same from the records before the owner runs. */
  const semanticLatest = new Map<string, string>();
  for (const message of messages) if (message.role === "assistant" && message.conversation?.semanticProposal) semanticLatest.set(message.conversation.semanticProposal.kind, message.id);
  const semanticPressed = new Set(messages.flatMap(message => message.role === "user" && message.conversation?.semanticPress ? [message.conversation.semanticPress.proposalMessageId] : []));
  const semanticPressable = (message: ChatMessage) => {
    const card = message.conversation?.semanticProposal;
    return !!card && !message.conversation?.historical && semanticLatest.get(card.kind) === message.id && !semanticPressed.has(message.id);
  };
  async function pressSemantic(message: ChatMessage) {
    const card = message.conversation?.semanticProposal;
    if (busy || !conversation.current || !card || !semanticPressable(message)) return;
    const result = await conversation.send({ text: card.button, requestId: directorConversationRequestId(), command: card.command as DirectorConversationCommand,
      semanticPress: { proposalMessageId: message.id, commandSha: card.commandSha } });
    if (result && result.id !== project.id) router.push(`/projects/${result.id}?stage=brief`);
  }
  async function command(text: string, operation: DirectorConversationCommand) {
    if (busy || !conversation.current && operation.kind !== "cancel-proofs") return;
    const editorContext = getEditorContext?.() ?? null;
    const requestId = directorConversationRequestId();
    if (editingSequence) revealEditRequest.current = requestId;
    const result = await conversation.send({ text, requestId, command: operation,
      ...(editorContext ? {editorContext} : {}),
      ...("binding" in operation && operation.binding && "messageId" in operation.binding ? { replyToMessageId: operation.binding.messageId } : {}) });
    if (result && result.id !== project.id) router.push(`/projects/${result.id}?stage=brief`);
  }

  /** One press to the existing propose-story command: the artist's own words are the note, nothing is adopted. */
  async function draftStory(text: string, note: string) {
    if (!storySourceSha || !note.trim() || note.length > DIRECTOR_STORY_NOTE_MAX_CHARS) return;
    await command(text, { kind: "propose-story", sourceSha: storySourceSha, note });
  }
  /**
   * From the empty conversation. Typed words become the recorded artist turn, so they stay saved even if
   * drafting fails, and follow the brief in the note; with nothing typed the brief alone is the note.
   */
  async function draftFromComposer() {
    const text = input.trim(), note = composerNote;
    if (!note || busy || !conversation.current) return;
    if (text) setInput("");
    await draftStory(text || DIRECTOR_DRAFT_BRIEF_TEXT, note);
  }
  /** A tapped option is the artist's next ordinary turn: the same POST as typing it, with no command attached. */
  async function answerStarter(option: string) {
    if (busy || !conversation.current) return;
    await conversation.send({ text: option, shotId: null, requestId: directorConversationRequestId() });
  }
  const draftAction = draftOnReplyId && startingIdea ? { disabled: busy || !conversation.current,
    label: startingIdea.source === "brief" ? "✦ Draft the story from your brief" : "✦ Draft the story from this",
    onDraft: () => draftStory(startingIdea.source === "brief" ? DIRECTOR_DRAFT_BRIEF_TEXT : DIRECTOR_DRAFT_STORY_TEXT, startingIdea.text),
    hint: `Writes a first draft (title, story, people and places) from ${startingIdea.source === "brief" ? "your brief" : brief ? "your brief and what you said here" : "what you said here"}${startingIdea.omitted ? `; ${startingIdea.omitted} earlier message${startingIdea.omitted === 1 ? "" : "s"} did not fit the ${DIRECTOR_STORY_NOTE_MAX_CHARS.toLocaleString("en-US")}-character limit` : ""}. It takes about a minute; nothing is saved until you adopt it.`,
    length: lengthMismatch ? { text: `Your idea says about ${directorLengthClock(lengthMismatch.stated)}; the film is set to ${directorLengthClock(lengthMismatch.saved)}. Change the length on the Brief step, or keep ${directorLengthClock(lengthMismatch.saved)}.`,
      onOpenBrief: () => starterAction("open-brief") } : null } : null;
  const typedIdea = input.trim();
  const composerNote = firstConversation ? directorComposerNote(brief, typedIdea) : null;
  /**
   * A first reply's next steps, each through the request its own owner already sends: the Draft press, the
   * Brief stage card's Run for Film notes, or a stage tab. Nothing here accepts or adopts anything.
   */
  const [starterNote, setStarterNote] = useState<{ tone: "status" | "alert"; text: string } | null>(null);
  async function starterAction(action: DirectorStarterAction) {
    if (busy || !conversation.current || !directorStarterActions(project).includes(action)) return;
    setStarterNote(null);
    if (action === "draft-story") {
      if (startingIdea) await draftStory(startingIdea.source === "brief" ? DIRECTOR_DRAFT_BRIEF_TEXT : DIRECTOR_DRAFT_STORY_TEXT, startingIdea.text);
      return;
    }
    if (action === "run-film-notes") {
      setBusy(true);
      try {
        await runPlanningStage(project.id, "film-notes", "", {});
        setStarterNote({ tone: "status", text: "Film notes is queued from your brief. Its reading stays a draft for your review; nothing was accepted." });
        await conversation.refresh();
      } catch (error) { setStarterNote({ tone: "alert", text: error instanceof Error ? error.message : "Film notes could not be queued." }); }
      finally { setBusy(false); }
      return;
    }
    router.push(`/projects/${encodeURIComponent(project.id)}?stage=${action.slice("open-".length)}`);
  }
  // No typing twice: the idea typed on Start a piece opens an empty Film's conversation once, by its one stable
  // request (a reload replays it; the server refuses it once any turn exists).
  const openingSent = useRef<string | null>(null);
  const openingIdea = firstConversation && conversationVisible && messages.length === 0 && startingIdea?.source === "brief" ? startingIdea.text : null;
  const pendingOpening = !!conversation.pending?.input.startingIdea;
  useEffect(() => {
    if (!openingIdea || !conversation.current || conversation.pending || openingSent.current === project.id) return;
    openingSent.current = project.id;
    void conversation.send({ text: openingIdea, shotId: null, requestId: directorStartingIdeaRequestId(project.id), startingIdea: true });
  }, [openingIdea, conversation.current, !!conversation.pending, project.id]);

  async function motionSaved(shot: Shot) {
    if (currentProjectId.current !== project.id) return;
    onProjectUpdated({ ...project, shots: project.shots.map(current => current.id === shot.id ? shot : current) });
    await conversation.refresh();
    const current = await fetchProject(project.id);
    if (currentProjectId.current !== current.id) return;
    appliedProject.current = current;
    onProjectUpdated(current);
  }

  /*
   * WHAT IS HAPPENING, AND WHETHER THE ARTIST NEEDS TO DO ANYTHING (owner, 2026-12-04: "we are missing the feedback ... so the
   * user isnt left guessing"). One strip above the message box, read from the same step the page's card reads
   * (`directorNow`). Its button is the card's own press, or the way to the place on the page where the choice is.
   */
  const snapshot = conversation.snapshot;
  const filmReading = filmPanel?.reading ?? filmCard;
  const filmStep = plain && filmReading ? filmCardStep({ project, snapshot, ...filmReading, stages: filmReading.stages ?? snapshot?.state.planningStages ?? null, angleReadings }) : null;
  const passUnderWay = plain ? directorPassUnderWay(filmPanel?.reading.stages ?? snapshot?.state.planningStages) : null;
  const pictures = snapshot?.state.proofAuthorizations.find(row => ["waiting-planner", "authorized", "ready", "admitting", "running"].includes(row.status)) ?? null;
  const shotTab = filmCard?.tab === "still" || filmCard?.tab === "motion" ? filmCard.tab : null;
  const shotStep = plain && shotTab && project.shots.length > 0 ? (shotTab === "still" ? filmStillStep : filmMotionStep)(project, selectedShot?.id ?? null) : null;
  const panelAssets = plain && assets && !assetsEarlier && !castOnPage && (assets.binding || assets.phaseId) && !assets.completedHandoff && !assets.historicalSource;
  const unanswered = !!conversation.execution && conversation.execution.phase === "failed" && conversation.execution.retryable
    && messages.findLast(row => row.role === "user")?.id === conversation.execution.userMessageId;
  const pressWords = conversation.pending?.input.command?.kind;
  const now = directorNow({
    reply: !snapshot && !conversation.error ? { title: "Opening your film's conversation", since: null, note: "" }
      : conversation.pending && !conversation.pending.failed ? pressWords === "propose-story" || pressWords === "revise-story"
        ? { title: "Writing your story draft", since: conversation.pending.startedAt, note: "It takes about a minute. Nothing is saved until you choose to use it." }
        : { title: pressWords ? "On it" : conversation.execution?.phase === "generating" ? "Writing my answer" : "Reading your message", since: conversation.pending.startedAt } : null,
    failure: conversation.pending?.failed ? { title: "That didn't go through.", detail: conversation.error && !/fetch|network/i.test(conversation.error) ? conversation.error : "I couldn't reach the Studio. Your message is kept.", action: "retry" }
      : unanswered ? { title: conversation.execution!.withheld === "source-changed" ? "Your film changed while I was answering." : "I couldn't answer your last message.", detail: "Your message is saved.", action: "retry" }
      : conversation.error ? { title: "I can't read your film right now.", detail: conversation.error, action: "refresh" } : null,
    story: !storyReading?.proposal || filmStep && filmStep.phase !== "story" ? null : storyPending ? { title: storyReading.proposal.content.title, state: storyReading.stale ? "out-of-date" : "draft" }
      : storyReading.adoption && !storyReading.adoption.planningJobId ? { title: storyReading.proposal.content.title, state: "saved" } : null,
    step: filmStep, shot: shotStep ? { title: shotStep.title, working: shotStep.kind === "drawing" || shotStep.kind === "rendering", failed: !!shotStep.failed } : null,
    inPanel: assetReviewTarget ? { title: "Your pictures are saved. One thing is left to confirm.", label: assetReviewTarget.label } : panelAssets && filmStep?.stage === "film-design-presence" && !filmStep.primary ? { title: filmStep.title, label: "See the new people and places" } : null,
    question: snapshot?.question ?? null, hold: castHold, job: passUnderWay, progress: filmPanel?.progress ?? null, pictures,
    drawing: filmNow(filmStep, assets), drawingAuthorization: assets?.authorizations.find(row => ["authorized", "ready", "admitting", "running"].includes(row.status))?.authorizationId ?? null,
    invite: !firstConversation ? "Ask me for a change, or anything about your film." : messages.length === 0 ? "Tell me your idea to begin."
      : directorStarterRecord(latestAssistant?.conversation?.starter)?.questions?.length ? "Tap an answer above, or tell me more in your own words." : "Tell me more in your own words.",
  });
  const [stoppingJob, setStoppingJob] = useState<string | null>(null);
  async function stopNow(stop: DirectorNowStop) {
    if (stop.what !== "writing") { await command("Stop drawing.", { kind: stop.what.kind, authorizationId: stop.what.authorizationId }); return; }
    if (!passUnderWay || stoppingJob === passUnderWay.id) return;
    setStoppingJob(passUnderWay.id); setStarterNote(null);
    try { if (!(await stopPlanningJob(passUnderWay.id)).killed) setStoppingJob(null); }
    catch (error) { setStoppingJob(null); setStarterNote({ tone: "alert", text: error instanceof Error ? error.message : "That could not be stopped. Try again." }); }
    await Promise.all([conversation.refresh(), filmPanel?.refresh()]);
  }
  function openTab(tab: ArtistStage) {
    if (filmPanel) filmPanel.navigate(tab); else router.push(`/projects/${encodeURIComponent(project.id)}?stage=${tab}`);
  }
  /** Takes the artist to the choice, on the page or in this panel, with its first button ready to press. */
  function showNow(what: "looks" | "step" | "panel") {
    if (what === "panel") {
      if (assetReviewTarget) reviewAssetHandoff();
      else scrollRef.current?.querySelector("[aria-label='New character and location development']")?.scrollIntoView({ block: "start", behavior: "smooth" });
      return;
    }
    filmPanel?.leave();
    const card = "[data-film-still-step],[data-film-motion-step],[data-film-next-step]";
    const place = (what === "looks" ? document.querySelector<HTMLElement>("[data-look-studio]") : null) ?? document.querySelector<HTMLElement>(card);
    if (!place) { openTab(filmStep?.tab ?? (what === "looks" ? "look" : "brief")); return; }
    place.scrollIntoView({ block: "nearest", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    /* The press is answered where the choice is, even when it was already on the screen: its frame lights for a moment. */
    const choices = what === "looks" ? Array.from(place.querySelectorAll<HTMLElement>("[data-look-board]")) : [];
    for (const frame of choices.length ? choices : [place]) frame.animate?.([{ outline: "3px solid var(--color-accent)", outlineOffset: "3px" }, { outline: "3px solid var(--color-accent)", outlineOffset: "3px", offset: 0.6 }, { outline: "3px solid transparent", outlineOffset: "3px" }], { duration: 2200 });
    (place.querySelector<HTMLElement>("[data-look-board] button:not([disabled])") ?? place.querySelector<HTMLElement>("button:not([disabled])"))?.focus({ preventScroll: true });
  }
  async function pressNow(action: DirectorNowAction) {
    if (action.kind === "retry") { await conversation.retry(); return; }
    if (action.kind === "refresh") { await conversation.refresh(); return; }
    if (action.kind === "show") { showNow(action.what); return; }
    if (action.kind === "options") return;
    const binding = storyReading?.proposal?.binding, question = snapshot?.question;
    if (action.kind === "adopt-story") { if (binding) await command(`Adopt this exact story version ${binding.revision} and start Film Notes.`, { kind: "adopt-story", binding }); }
    else if (action.kind === "read-story") { if (storyReading) await command("Start Film Notes.", { kind: "start-film-planning", sourceSha: storyReading.sourceSha }); }
    else {
      const press = action.action;
      if (press.kind === "open") { openTab(press.tab); return; }
      if (press.kind === "run") {
        setBusy(true); setStarterNote(null);
        try { await runPlanningStage(project.id, press.stage, press.key, { fresh: press.fresh, ...(press.note !== undefined ? { note: press.note } : {}), ...(press.revises !== undefined ? { baseArtifactId: press.revises } : {}) }); }
        catch (error) { setStarterNote({ tone: "alert", text: error instanceof Error ? error.message : "That did not start. Try again." }); }
        finally { setBusy(false); }
        await conversation.refresh();
      } else if (press.kind === "director-asset" || press.kind === "director-command") await command(press.text, press.command);
      else if (press.kind === "continue-from-look") await command("Continue with this look.", { kind: "continue-from-look" });
      else if (press.kind === "director-fix" && question) await command(press.note, { kind: "request-correction", binding: question.binding, note: press.note, ...(press.revises !== undefined ? { baseArtifactId: press.revises } : {}) });
      else if (press.kind === "director-accept" && question) await (question.binding.stage === "film-notes"
        ? command(filmAnswerWords(now.primary?.label), { kind: "accept-notes", binding: question.binding, continueTextPlanning: true })
        : command(filmAnswerWords(now.primary?.label), { kind: "accept-planning", binding: question.binding, continueTextPlanning: true, ...(press.drawAngles ? { drawAngles: true as const } : {}) }));
    }
    await filmPanel?.refresh();
  }
  const acceptsHere = now.primary?.action.kind === "film" && now.primary.action.action.kind === "director-accept";
  const review = snapshot && !storyPending && <ConversationReview key={snapshot.question?.binding.messageId ?? project.id} snapshot={snapshot}
    disabled={busy || !conversation.current || !!snapshot.state.error} sending={busy} onCommand={command} targetDurationSeconds={project.targetDurationSeconds ?? null} plain={plain} acceptsHere={acceptsHere} />;
  /* Other ways to answer what is asked now; while the Director works they wait under Details. */
  const storyOptions = plain && storyReading && (storyPending || !!storyReading.adoption && !storyReading.adoption.planningJobId)
    ? <DirectorStoryReview reading={storyReading} disabled={busy || !conversation.current} onCommand={command} ideaNote={startingIdea?.text ?? null} replacesBrief={!!project.brief?.trim()} /> : null;
  const questionOptions = !plain || !snapshot?.question || storyPending ? null : castHold ? <p role="status" aria-label="Film cast on hold" data-film-cast-hold="" className="text-xs leading-relaxed text-muted">{castHold}</p>
    : planningReview ? <PlanningDecisionReview key={snapshot.question.binding.messageId} snapshot={snapshot} disabled={busy || !conversation.current || !!snapshot.state.error} onCommand={command} plain acceptsHere={acceptsHere} /> : review;
  const otherOptions = storyOptions || questionOptions ? <>{storyOptions}{questionOptions}</> : null;
  const optionsOpenly = now.state === "needs-you" && !castHold && !["retry", "refresh"].includes(now.primary?.action.kind ?? "");
  /* Nobody has to be made for this film: its places are made one by one on the page, so nothing is offered here (owner's film, 2026-12-04). */
  const assetsNeeded = !!assets && (!!assets.phaseId || assets.castNeeds.length > 0 || assets.cards.length > 0 || assets.authorizations.length > 0 || !!assets.error);
  const assetRecords = film && assets && assetsNeeded && !historicalAssets && (assetsEarlier
          ? <details data-assets-earlier="" className="mb-3 rounded-lg border border-line/70 px-2.5 py-2 text-xs text-muted">
            <summary className="focusable cursor-pointer">Earlier drawings, for a look or style you have since changed · kept</summary>
            <div className="mt-2"><DirectorAssetReview reading={assets} story={storyReading} disabled onCommand={command} /></div>
          </details>
          : castOnPage ? <DirectorAssetsOnPage note={castOnPage} reading={assets} story={storyReading} disabled={busy || !conversation.current} onCommand={command} />
          : <DirectorAssetReview reading={assets} story={storyReading} disabled={busy || !conversation.current} onCommand={command} />);
  const refreshConversation = <Button size="xs" variant="ghost" onClick={() => void conversation.refresh()}>Refresh conversation</Button>;
  const proofActivity = conversation.snapshot && <ProofActivity snapshot={conversation.snapshot} reconnecting={conversation.connection === "reconnecting"} sending={busy} onCommand={command} />;
  const history = (recordedMessages.length > 0 || conversation.snapshot?.summary) && <details className="rounded-lg border border-line/70 px-2.5 py-2">
          <summary className="focusable cursor-pointer text-xs text-muted">History and full records{recordedMessages.length > 0 ? ` · ${recordedMessages.length}` : ""}</summary>
          <div className="mt-3 space-y-3">
            {conversation.snapshot?.summary && <details><summary className="focusable cursor-pointer text-xs text-muted">Current project state</summary>
              <p className="mt-2 text-xs leading-relaxed" aria-label="Current production state">{conversation.snapshot.summary}</p>
            </details>}
            {recordedMessages.length > shownRecorded && <Button size="xs" variant="ghost" data-chat-earlier="history" onClick={() => setShownRecorded(count => count + DIRECTOR_CHAT_WINDOW)}>
              Show {Math.min(DIRECTOR_CHAT_WINDOW, recordedMessages.length - shownRecorded)} earlier of {recordedMessages.length - shownRecorded}</Button>}
            {recordedMessages.slice(-shownRecorded).map(message => <ChatBubble key={message.id} message={message} row={rows.get(message.id) ?? null} projectId={project.id} project={project} storyAdopted={storyReading?.adoption?.proposalMessageId === message.id} motionDisabled={busy || !conversation.current} onMotionSaved={motionSaved} onAuthorizeMotionTest={authorizeMotionTest} onSemanticPress={pressSemantic} semanticPressable={semanticPressable(message)} onCommand={command}
              onReviewInEditor={onReviewInEditor}
              editApplied={!!message.conversation?.editSequenceReview && appliedEditReviews.has(`${message.conversation.editSequenceReview.messageId}:${message.conversation.editSequenceReview.sourceSha256}`)} qualityReview={conversation.snapshot?.state.qualityReview}
              qualityReviewVisible={!message.conversation?.qualityReview || qualityMessageIds.get(message.conversation.qualityReview.requestId) === message.id} />)}
          </div>
        </details>;

  return (
    <div className="flex h-full min-h-0 flex-col">
      {showHeader && <div className="flex items-center gap-2 border-b border-line px-4 py-3">
        <span className="text-accent">🎬</span>
        <PanelTitle as="h2">Director</PanelTitle>
        <span className="ml-auto text-meta text-muted">
          one project conversation
        </span>
      </div>}

      <div ref={scrollRef} aria-label="Director conversation history" onScroll={event => {
        const pane = event.currentTarget, saved = visibleScroll.current;
        if (editingSequence && (!visibleRef.current || saved && (saved.width !== pane.clientWidth || saved.height !== pane.clientHeight))) return;
        followMessages.current = pane.scrollHeight - pane.scrollTop - pane.clientHeight <= 80;
        rememberVisibleScroll();
      }}
        className={cn("min-h-0 flex-1 space-y-3 overflow-y-auto px-3 pt-3", plain ? "pb-5" : "pb-3")}>
        {!plain && history}
        {!plain && !conversation.snapshot && <p className="text-xs text-muted">Reading the project conversation…</p>}
        {messages.length === 0 && (!plain || !!snapshot) && !(pendingOpening && !conversation.pending?.failed) && (
          <div className={cn(PANEL_2, "p-3 text-xs leading-relaxed text-muted")}>
            {editingSequence ? <>Ask about the current cut, or select a clip and describe an edit. Review the exact proposal before applying it.</> : firstConversation ? <section aria-label="Start your film" className="space-y-2">
              <p className="text-sm font-medium text-fg">{brief ? "Start your film from your brief" : "Start your film with an idea"}</p>
              {brief ? <>
                <p>Your brief: <span className="text-fg">“{brief.length > 280 ? `${brief.slice(0, 260).trimEnd()}…` : brief}”</span></p>
                <p>I can write a first draft of the story from it right away, or tell me more below and I’ll ask a few quick questions first.</p>
              </> : <p>Describe it below in a sentence or two: who it follows, where it happens, what happens. Send it and I’ll ask a few quick questions, or I can write a first draft of the story right away for you to review.</p>}
              <Button size="sm" variant="primary" disabled={busy || !conversation.current || !storySourceSha || !composerNote} onClick={() => void draftFromComposer()}>{brief && !typedIdea ? "✦ Draft the story from your brief" : "✦ Draft the story from this"}</Button>
              <p className="text-2xs">{!composerNote ? !typedIdea && !brief ? "Type your idea below first." : `Shorten it to ${DIRECTOR_STORY_NOTE_MAX_CHARS.toLocaleString("en-US")} characters to draft from it.`
                : `Writes a first draft from ${brief ? typedIdea ? "your brief and what you typed" : "your brief" : "what you typed"}. It takes about a minute; nothing is saved until you adopt it.`}</p>
            </section> : film ? <>Tell the Director about your story, or answer its current question. Review the proposed direction here; changes and proof work use your explicit choices.</> : <>
            Ask about the piece: “does this still direction fit the look?”, “what does the brief say
            about scene 2?”, “what should I do next?” Select a Shot (or type{" "}
            <span className="text-fg">@Shot 3</span>) to focus on it. The Director reads the project and carries out supported changes through the same validated handlers as Advanced. Explicit approval saves an exact proposal; generation needs a separate bounded authorization. Ask
            for a <span className="text-fg">“rundown”</span> for a factual snapshot of the Shots. To
            move a Shot, select it and use Propose earlier or Propose later.
            </>}
          </div>
        )}
        {editingSequence && currentAppliedReview && <section aria-label="Latest applied sequence edit" data-director-edit-result={latestApplied?.id} tabIndex={-1} className={cn(PANEL_2, "space-y-2 p-3 text-xs")}>
          <p className="font-medium text-fg">Edit applied</p>
          <p className="line-clamp-2 text-muted">{currentAppliedReview.changes.join(" ")}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="xs" disabled={!companionActions || companionActions.busy} onClick={() => companionActions?.preview()}>Preview</Button>
            <Button size="xs" disabled={!companionActions?.canUndo || companionActions.busy || !appliedBinding?.entryId || appliedBinding.entryId !== project.editor?.cursor || companionActions.entryId !== project.editor?.cursor}
              onClick={() => void undoAppliedEdit()}>Undo this edit</Button>
          </div>
          {companionError && <p role="alert" className="text-danger">{companionError}</p>}
          <p className="text-2xs text-muted">The exact proposal and saved response remain in History.</p>
        </section>}
        {visibleMessages.length > shownVisible && <Button size="xs" variant="ghost" data-chat-earlier="conversation" onClick={() => setShownVisible(count => count + DIRECTOR_CHAT_WINDOW)}>
          Show {Math.min(DIRECTOR_CHAT_WINDOW, visibleMessages.length - shownVisible)} earlier of {visibleMessages.length - shownVisible}</Button>}
        {visibleMessages.slice(-shownVisible).map((m, shownIndex, shown) => { const index = visibleMessages.length - shown.length + shownIndex; return (
          <ChatBubble key={m.id} message={m} row={rows.get(m.id) ?? null} projectId={project.id} project={project} storyAdopted={storyReading?.adoption?.proposalMessageId === m.id}
            answeredQuestion={m.role === "user" && visibleMessages[index - 1]?.role === "assistant" ? directorTappedQuestion(visibleMessages[index - 1].conversation?.starter, m.text) : null} motionDisabled={busy || !conversation.current} onMotionSaved={motionSaved} onAuthorizeMotionTest={authorizeMotionTest} onSemanticPress={pressSemantic} semanticPressable={semanticPressable(m)} onCommand={command}
            onReviewInEditor={onReviewInEditor} compactEditing={editingSequence} fullText={m.id === latestReplyId}
            starter={firstConversation && m.id === latestAssistantId ? { disabled: busy || !conversation.current, onAnswer: answerStarter,
              allowed: directorStarterActions(project), onAction: starterAction } : null}
            draftAction={m.id === draftOnReplyId ? draftAction : null}
            draftRevise={m.id === latestAssistantId && visibleMessages[index - 1]?.role === "user" && directorStarterRecord(m.conversation?.starter)?.draftRevision
              ? { disabled: busy || !conversation.current, words: visibleMessages[index - 1].text } : null}
            editApplied={!!m.conversation?.editSequenceReview && appliedEditReviews.has(`${m.conversation.editSequenceReview.messageId}:${m.conversation.editSequenceReview.sourceSha256}`)} qualityReview={conversation.snapshot?.state.qualityReview}
            qualityReviewVisible={!m.conversation?.qualityReview || qualityMessageIds.get(m.conversation.qualityReview.requestId) === m.id} />
        ); })}
        {conversation.pending && !savedPendingUser && <div data-director-message-id={`pending-${conversation.pending.input.requestId}`} role="status" className="flex justify-end">
          <div className={cn("min-w-0 max-w-[94%] rounded-2xl bg-accent/15 px-3 py-2 leading-relaxed text-fg", plain ? "text-sm" : "text-xs")}>
            {(!plain || pendingOpening) && <p className="mb-1 text-2xs text-accent">{pendingOpening ? "You · your idea from Start a piece" : "You"}</p>}
            <ConversationMessageText text={conversation.pending.input.text} full />
            {!plain && !conversation.pending.failed && <p className="mt-1.5 text-2xs text-muted"><ThinkingTicker startedAt={conversation.pending.startedAt} /></p>}
          </div>
        </div>}
        {starterNote && <p role={starterNote.tone} className={cn("text-xs", starterNote.tone === "alert" ? "text-danger" : "text-muted")}>{starterNote.text}</p>}
        {!plain && conversation.error && <p role="alert" className="text-xs text-danger">{conversation.error}</p>}
        {!historicalQuality && conversation.snapshot?.state.qualityReviewError && <p role="alert" className="text-xs text-danger">Quality review unavailable: {conversation.snapshot.state.qualityReviewError}</p>}
        {!historicalQuality && conversation.snapshot?.state.qualityReview && !messages.some(message => message.conversation?.qualityReview?.requestId === conversation.snapshot!.state.qualityReview!.requestId)
          && <DirectorQualityReviewCard reading={conversation.snapshot.state.qualityReview} disabled={busy || !conversation.current} onFinish={() => finishQualityReview(command, conversation.snapshot!.state.qualityReview!)} />}
        {!plain && refreshConversation}
        {!plain && review}
        {(!plain || panelAssets) && assetRecords}
        {film && !plain && references && !historicalReferences && <DirectorCharacterReferenceReview reading={references} />}
        {editingSequence && (historicalAssets || historicalReferences || historicalQuality && (quality || conversation.snapshot?.state.qualityReviewError) || film && conversation.snapshot?.state.production) && <details className="rounded border border-line p-2.5">
          <summary className="focusable cursor-pointer text-xs text-muted">Earlier production and technical records</summary>
          <div className="mt-3 space-y-3">
            {historicalAssets && assets && <DirectorAssetReview reading={assets} story={storyReading} disabled={busy || !conversation.current} onCommand={command} />}
            {historicalReferences && references && <DirectorCharacterReferenceReview reading={references} />}
            {historicalQuality && conversation.snapshot?.state.qualityReviewError && <p className="text-xs text-muted">Recorded quality metadata unavailable: {conversation.snapshot.state.qualityReviewError}. This does not block the saved cut.</p>}
            {historicalQuality && quality && <DirectorQualityReviewCard reading={quality} historical disabled={busy || !conversation.current} onFinish={() => finishQualityReview(command, quality)} />}
            {film && conversation.snapshot && !storyPending && <ProductionReview snapshot={conversation.snapshot} projectId={project.id} />}
          </div>
        </details>}
        {proposals.map(view => <DirectorReorderProposalCard key={view.proposal.id} view={view} onDecision={decideProposal} />)}
        {proposalError && <p role="alert" className="text-xs text-danger">{proposalError}</p>}
      </div>

      <div aria-label="Director message composer" className="relative shrink-0 border-t border-line bg-panel p-3">
        {plain ? <DirectorNowStrip now={now} live={filmPanel?.live} disabled={busy && now.primary?.action.kind !== "retry" && now.primary?.action.kind !== "show" || !conversation.current && !["retry", "refresh", "show"].includes(now.primary?.action.kind ?? "")}
          stopping={!!stoppingJob && stoppingJob === passUnderWay?.id} onPress={action => void pressNow(action)} onStop={stop => void stopNow(stop)} options={optionsOpenly ? otherOptions : null}
          details={<>
            {!optionsOpenly && otherOptions}
            {filmPanel?.activity}
            {conversation.execution && <ConversationExecutionStatus execution={conversation.execution} pending={conversation.pending}
              reading={messages.find(row=>row.id===conversation.execution?.assistantMessageId)?.conversation?.reading} />}
            {proofActivity}
            {planningReview && review}
            {assets?.nextStep && !assetsEarlier && <p aria-label="Next asset step" className="text-xs leading-relaxed text-muted">{assets.nextStep}</p>}
            {!panelAssets && assetRecords}
            {references && <DirectorCharacterReferenceReview reading={references} />}
            {snapshot && !storyPending && <ProductionReview snapshot={snapshot} projectId={project.id} />}
            {history}
            {refreshConversation}
          </>} /> : <>
          {conversationVisible && !conversation.current && !conversation.error && <p role="status" aria-label="Director conversation refresh" className="mb-2 text-xs text-muted">
            {editingSequence ? conversation.snapshot ? "Refreshing current edit…" : "Reading current edit…" : "Reading current project…"}
          </p>}
          {(conversation.pending || conversation.execution && (!editingSequence || !["complete"].includes(conversation.execution.phase))) && <ConversationExecutionStatus execution={conversation.execution} pending={conversation.pending}
            reading={messages.find(row=>row.id===conversation.execution?.assistantMessageId)?.conversation?.reading}
            storyDraft={!!conversation.pending && ["propose-story","revise-story"].includes(conversation.pending.input.command?.kind ?? "")} />}
          {conversation.canRetry && <Button size="xs" className="mb-2" disabled={busy} onClick={() => void conversation.retry()}>Retry this message</Button>}
          {film && !assetsEarlier && !(assets?.historicalSource || assets?.completedHandoff) && conversation.snapshot?.state.assets?.nextStep && <p aria-label="Next asset step" role="status" className="mb-2 text-xs leading-relaxed text-muted">{conversation.snapshot.state.assets.nextStep}</p>}
          {assetReviewTarget && <Button size="xs" variant="subtle" className="mb-2" disabled={busy || !conversation.current} onClick={reviewAssetHandoff}>{assetReviewTarget.label}</Button>}
          {film && storyReading && <DirectorStoryReview reading={storyReading} disabled={busy || !conversation.current} onCommand={command} ideaNote={startingIdea?.text ?? null} replacesBrief={!!project.brief?.trim()} />}
          {planningReview && conversation.snapshot && <PlanningDecisionReview key={conversation.snapshot.question!.binding.messageId} snapshot={conversation.snapshot}
            disabled={busy || !conversation.current || !!conversation.snapshot.state.error} onCommand={command} />}
          {proofActivity}
        </>}
        {selectedShot && !editingSequence && (
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <Badge tone="accent">
              {directorShotMention(selectedShot)} · {selectedShot.label}
            </Badge>
            {/* The Director reads "@Shot N" by the stored key; a film keyed from 0 numbers this Shot differently on the board,
                so that number is said beside the mention, never as one (`shot-mention.ts`). */}
            {directorShotFilmWords(selectedShot, shots) && <span data-director-film-number="" title={directorShotNumbersTitle(selectedShot, shots) ?? undefined}
              className="text-meta text-muted">{directorShotFilmWords(selectedShot, shots)}</span>}
            <button
              type="button"
              onClick={onClearSelection}
              className="text-meta text-muted hover:text-fg"
            >
              clear
            </button>
            <Button disabled={proposalBusy || shots[0]?.id === selectedShot.id} onClick={() => propose("earlier")}>Propose earlier</Button>
            <Button disabled={proposalBusy || shots.at(-1)?.id === selectedShot.id} onClick={() => propose("later")}>Propose later</Button>
          </div>
        )}

        {showPicker && pickerShots.length > 0 && (
          <div className={cn(OVERLAY, "absolute bottom-full left-3 right-3 mb-1 max-h-44 overflow-y-auto")}>
            {pickerShots.map((s, i) => (
              <button
                key={s.id}
                type="button"
                onClick={() => pickShot(s)}
                onMouseEnter={() => setHighlight(i)}
                className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs ${
                  i === highlight ? "bg-panel-2" : ""
                }`}
              >
                <span className="font-mono text-muted">#{s.index}</span>
                <span className="truncate">{s.label}</span>
                {directorShotFilmWords(s, shots) && <span data-director-film-number="" title={directorShotNumbersTitle(s, shots) ?? undefined}
                  className="ml-auto shrink-0 text-2xs text-muted">{directorShotFilmWords(s, shots)}</span>}
              </button>
            ))}
          </div>
        )}

        <div className="flex items-end gap-2">
          <textarea
            ref={composer}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (showPicker && pickerShots.length > 0) {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setHighlight((h) => Math.min(h + 1, pickerShots.length - 1));
                  return;
                }
                if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setHighlight((h) => Math.max(h - 1, 0));
                  return;
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  setShowPicker(false);
                  return;
                }
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  const s = pickerShots[Math.min(highlight, pickerShots.length - 1)];
                  if (s) pickShot(s);
                  return;
                }
              }
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void send();
              }
            }}
            rows={2}
            placeholder={
              editingSequence ? "Ask the Director about this sequence or the selected clip…" : selectedShot
                ? `Ask the Director about “${selectedShot.label}”…`
                : plain ? "Tell the Director what you want…" : "Tell the Director what you want, or answer the current question…"
            }
            className={cn(CONTROL_SURFACE, "focusable min-h-[2.5rem] w-full resize-none px-3 py-2 text-sm text-fg placeholder:text-muted/50")}
          />
          <Button variant="primary" onClick={send} disabled={busy || !conversation.current || !input.trim()}>
            {busy ? <Spinner /> : "Send"}
          </Button>
        </div>
      </div>
    </div>
  );
}

const ACTION_TONE: Record<string, "accent" | "warm" | "good" | "muted"> = {
  recommendation: "accent",
  redo_all: "warm",
  rerender_clip: "accent",
  rerender_keyframe: "accent",
  edit_prompt: "good",
  set_method: "accent",
  reply: "muted",
};

/** Shows the existing Shot outputs; this component cannot approve media or admit GPU work. */
function ProductionReview({ snapshot, projectId }: { snapshot: DirectorConversationSnapshot; projectId: string }) {
  const production = snapshot.state.production;
  if (snapshot.question || !production) return null;
  const readings = snapshot.state.retrieval?.shots ?? [];
  const approvedOpenings = readings.filter(shot => shot.still?.receiptBound && shot.still.verdict?.actor === "human" && shot.still.verdict.verdict === "approved").length;
  const acceptedClips = readings.filter(shot => shot.clip?.receiptBound && shot.clip.verdict?.actor === "human" && shot.clip.verdict.verdict === "approved"
    && !(shot.manualReview?.status === "current" && shot.manualReview.verdict === "reshoot")).length;
  /* The Director's number for a Shot is its stored key, which is what "keep Shot N's clip" resolves; where the film numbers
     it differently (a film keyed from 0), that number is said beside it (`shot-mention.ts`). */
  const film = (shot: { readonly id: string; readonly index: number }) => directorShotFilmWords(shot, production.shots);
  return <section aria-label="Current production review" className="space-y-2 rounded-xl border border-accent/40 p-3 text-xs">
    <PanelTitle>Review the opening images and footage</PanelTitle>
    <p>{production.stillCount}/{production.shots.length} opening images · {approvedOpenings} image approvals · {production.clipCount}/{production.shots.length} clips · {acceptedClips} clip approvals</p>
    <p className="leading-relaxed">{production.nextStep}</p>
    {approvedOpenings < production.stillCount && <p className="text-warm">Review the images here, then tell the Director which Shot openings you approve or want changed. Existing footage does not supply that decision.</p>}
    <div className="grid grid-cols-3 gap-2">{production.shots.map(shot => {
      const reading = readings.find(row => row.shotId === shot.id);
      const imageVerdict = reading?.still?.receiptBound && reading.still.verdict?.actor === "human" ? reading.still.verdict.verdict : null;
      const agentImageReview=reading?.still?.receiptBound && reading.still.verdict?.actor==="agent"
        ? `agent ${reading.still.verdict.verdict} · owner review pending` : null;
      const clipVerdict = reading?.manualReview?.status === "current" && reading.manualReview.verdict === "reshoot" ? "rejected"
        : reading?.clip?.receiptBound && reading.clip.verdict?.actor === "human" ? reading.clip.verdict.verdict : null;
      const agentReview=reading?.clip?.receiptBound && reading.clip.verdict?.actor==="agent"
        ? `agent ${reading.clip.verdict.verdict} · owner review pending` : null;
      /* A THUMBNAIL, AND ONLY WHEN SEEN (2026-11-23). This card stays mounted in a closed <details> and in the hidden
         Director on the Edit page, and Chromium fetches an eager <img> in both: a 40-shot film loaded 133 MB of full
         1920×1088 PNGs that nobody saw. A third of the sidebar needs no more than 320 px, `lazy` leaves a hidden one
         unfetched until it is shown, and the link still opens the full picture. */
      return <figure key={shot.id} className="min-w-0 space-y-1 rounded border border-line p-1" aria-label={`Review ${shot.label}`}>
        {shot.still ? <a href={viewUrl(shot.still)} target="_blank" rel="noreferrer" className="focusable block" aria-label={`Open ${shot.label} at full resolution`}>
          <img src={viewUrl(shot.still, { width: 320 })} loading="lazy" alt={`${shot.label} current opening`} className="aspect-video w-full rounded object-contain" />
        </a> : <span className="block aspect-video text-muted">No opening image</span>}
        <figcaption className="text-2xs" title={directorShotNumbersTitle(shot, production.shots) ?? undefined}>{shot.index} · {shot.label}{film(shot) ? ` · ${film(shot)}` : ""}</figcaption>
        <p className={cn("text-2xs",imageVerdict === "approved" ? "text-accent" : "text-warm")}>Opening: {agentImageReview ?? imageVerdict ?? "artist review pending"}</p>
        {shot.clip && <details><summary className="focusable cursor-pointer text-2xs">Play clip · {agentReview ?? clipVerdict ?? "artist review pending"}</summary>
          <video controls preload="metadata" playsInline src={viewUrl(shot.clip)} className="aspect-video w-full" aria-label={`${shot.label} current clip`} />
          <p className="text-2xs text-muted">After watching, tell the Director whether to keep or reject Shot {shot.index}'s clip{film(shot) ? ` (${film(shot)})` : ""}. Playback alone does not accept it.</p>
        </details>}
      </figure>;
    })}</div>
    <p className="text-2xs text-muted">These are current production outputs. Their presence does not accept them or authorize a render.</p>
  </section>;
}

const PROOF_STATUS_WORDS: Record<string, string> = {
  authorized: "Authorized", "waiting-planner": "Waiting for the Planner", ready: "Preparing the next proof",
  admitting: "Starting the next proof", running: "Rendering", completed: "Proofs ready for review",
  cancelled: "Cancelled", blocked: "Stopped at a review gate", failed: "Failed",
  "guardian-refused": "Stopped by the resource guardian", "budget-exhausted": "Approved image budget exhausted",
};

/** A compact view of the existing authorization owner, kept visible while reading. */
function ProofActivity({ snapshot, reconnecting, sending, onCommand }: { snapshot: DirectorConversationSnapshot; reconnecting: boolean; sending: boolean;
  onCommand: (text: string, command: DirectorConversationCommand) => Promise<void> }) {
  const active = (status: string) => ["authorized", "waiting-planner", "ready", "admitting", "running"].includes(status);
  const recorded = [...snapshot.state.proofAuthorizations].sort((a, b) => (b.updatedAt ?? b.createdAt ?? "").localeCompare(a.updatedAt ?? a.createdAt ?? ""));
  const authorization = recorded.find(row => active(row.status)) ?? recorded.find(row => row.artifactId === snapshot.question?.binding.artifactId) ?? recorded[0];
  const pastLook = snapshot.question ? !["film-notes", "film-look"].includes(snapshot.question.binding.stage)
    : snapshot.state.artifacts.some(row => row.kind === "film.look" && row.status === "accepted" && !row.stale);
  if (pastLook && !recorded.some(row => active(row.status))) return null;
  if (!authorization) return reconnecting ? <p role="status" className="mb-2 text-2xs text-muted">Reconnecting to project activity…</p> : null;
  const running = active(authorization.status);
  return <div aria-label="Director proof activity" aria-live="polite" className="mb-2 space-y-1 text-2xs">
    <div className="flex items-center justify-between gap-2">
      <p className="flex min-w-0 items-center gap-1.5 font-medium">{running && <Spinner />}{authorization.letters?.join("/")} {PROOF_STATUS_WORDS[authorization.status] ?? "Recorded proof work"}</p>
      {running && <Button size="xs" disabled={sending} onClick={() => void onCommand("Cancel this proof authorization.", { kind: "cancel-proofs", authorizationId: authorization.authorizationId })}>Stop proof work</Button>}
    </div>
    <p className="text-muted">{authorization.usedRuns} of {authorization.effectiveMaxNewRuns ?? authorization.maxNewRuns} new-image budget committed
      {typeof authorization.completedImages === "number" ? ` · ${authorization.completedImages} proofs completed` : ""}
      {typeof authorization.reusedImages === "number" ? ` · ${authorization.reusedImages} reused` : ""}</p>
    {reconnecting && <p className="text-warm">Reconnecting · showing the last recorded activity</p>}
    {authorization.error && <p className="line-clamp-2 text-warm">{authorization.error}</p>}
  </div>;
}

/** Current server-bound questions; buttons use the same canonical handler as a typed answer. */
function ConversationReview({ snapshot, disabled, sending, onCommand, targetDurationSeconds = null, plain = false, acceptsHere = false }: {
  /** Under the Now strip, whose own button may already be this question's accept. */
  plain?: boolean; acceptsHere?: boolean; snapshot: DirectorConversationSnapshot; disabled: boolean; sending: boolean;
  onCommand: (text: string, command: DirectorConversationCommand) => Promise<void>;
  /** The project's target length: a story with no stated scene lengths runs to it, and the reading says so. */
  targetDurationSeconds?: number | null }) {
  const question = snapshot.question;
  const [correction, setCorrection] = useState("");
  const [correctionOpen, setCorrectionOpen] = useState(false);
  const [budgetOpen, setBudgetOpen] = useState(false);
  const [budget, setBudget] = useState(DIRECTOR_PROOF_CARD_MAX_NEW_RUNS);
  const [proofLetters, setProofLetters] = useState<DirectorPitchLetter[]>(["A", "B", "C"]);
  const artifact = snapshot.state.artifacts.find(row => row.id === question?.binding.artifactId);
  const allowed = (kind: DirectorConversationCommand["kind"]) => !!question?.allowedCommands.includes(kind);
  const proofs = snapshot.state.proofs.filter(proof => !!proof.art);
  const currentProofs = proofs.filter(proof => proof.current === true).sort((a, b) => a.letter.localeCompare(b.letter) || a.frameIndex - b.frameIndex);
  const earlierProofs = proofs.filter(proof => proof.current !== true);
  const findings = (artifact?.findings ?? []).filter(row => !!row && typeof row === "object" && "severity" in row) as unknown as readonly PlanningFinding[];
  const castBlocked = question?.options.some(option => option.blockers.some(line => /cast|identity|character.*library/i.test(line)));
  const content = artifact?.content;
  const pitches = content && typeof content === "object" && !Array.isArray(content) && Array.isArray(content.pitches) ? content.pitches : [];
  const frameCounts = new Map(pitches.flatMap(row => row && typeof row === "object" && !Array.isArray(row)
    && ["A", "B", "C"].includes(String(row.letter)) && Array.isArray(row.keyFrames)
    ? [[row.letter as DirectorPitchLetter, row.keyFrames.length] as const] : []));
  const plannedFrames = proofLetters.length > 0 && proofLetters.every(letter => frameCounts.has(letter))
    ? proofLetters.reduce((total, letter) => total + frameCounts.get(letter)!, 0) : null;
  const reusableFrames = new Set(proofs.filter(proof => proof.current === true && proof.status === "completed" && proofLetters.includes(proof.letter))
    .map(proof => `${proof.letter}:${proof.frameIndex}`)).size;
  const missingFrames = plannedFrames === null ? null : Math.max(0, plannedFrames - reusableFrames);
  const proofNames = proofLetters.length < 2 ? proofLetters[0] ?? "" : `${proofLetters.slice(0, -1).join(", ")} and ${proofLetters.at(-1)}`;
  const textReview = question ? !["film-notes", "film-look"].includes(question.binding.stage)
    : snapshot.state.artifacts.some(row => row.kind === "film.look" && row.status === "accepted" && !row.stale);
  const proofMaterial = <>
    {snapshot.state.proofAuthorizations.map(authorization => <section key={authorization.authorizationId} className="space-y-1.5 rounded-lg border border-line p-2.5 text-xs" aria-label="Proof authorization">
      <div className="flex items-center justify-between gap-2"><p className="font-medium">{PROOF_STATUS_WORDS[authorization.status] ?? "Recorded proof work"}</p>
        {["authorized", "waiting-planner", "ready", "admitting", "running"].includes(authorization.status) && <Button size="xs" disabled={sending}
          onClick={() => void onCommand("Cancel this proof authorization.", { kind: "cancel-proofs", authorizationId: authorization.authorizationId })}>Cancel proof work</Button>}
      </div>
      {(typeof authorization.completedImages === "number" || typeof authorization.reusedImages === "number") && <p className="text-2xs text-muted">
        {typeof authorization.completedImages === "number" ? `${authorization.completedImages} proofs completed` : ""}
        {typeof authorization.completedImages === "number" && typeof authorization.reusedImages === "number" ? " · " : ""}
        {typeof authorization.reusedImages === "number" ? `${authorization.reusedImages} existing images reused` : ""}
      </p>}
      <p className="text-2xs text-muted">New-image budget committed: {authorization.usedRuns} of {authorization.effectiveMaxNewRuns ?? authorization.maxNewRuns}</p>
      {authorization.error && <details><summary className="focusable cursor-pointer text-2xs text-warm">Why this stopped</summary><p className="mt-1 text-xs leading-relaxed text-warm">{authorization.error}</p></details>}
    </section>)}
    {proofs.length > 0 && <section className="space-y-2" aria-label="Recorded concept proof images">
      <div className="flex items-center justify-between gap-2"><p className="text-xs font-medium">Current concept proofs</p><span className="text-2xs text-muted">{currentProofs.length} current · click to inspect</span></div>
      <div className="grid grid-cols-3 gap-1.5">{currentProofs.map(proof => <figure key={proof.conceptId} className="min-w-0 space-y-1">
        <a href={viewUrl(proof.art!.ref)} target="_blank" rel="noreferrer"><img data-zoom data-zoom-src={viewUrl(proof.art!.ref)} src={viewUrl(proof.art!.ref, { width: 320 })} alt={`Pitch ${proof.letter}, proof ${proof.frameIndex + 1}`} className="aspect-video w-full cursor-zoom-in rounded bg-black object-contain" /></a>
        <figcaption className="text-2xs text-muted">{proof.letter} · {proof.frameIndex + 1}{proof.current === false ? " · earlier proposal" : ""}</figcaption>
      </figure>)}</div>
      {earlierProofs.length > 0 && <details><summary className="focusable cursor-pointer text-2xs text-muted">Earlier concept proofs · {earlierProofs.length} preserved</summary>
        <div className="mt-2 grid grid-cols-3 gap-1.5">{earlierProofs.map(proof => <figure key={proof.conceptId} className="min-w-0 space-y-1">
          <a href={viewUrl(proof.art!.ref)} target="_blank" rel="noreferrer"><img data-zoom data-zoom-src={viewUrl(proof.art!.ref)} src={viewUrl(proof.art!.ref, { width: 320 })} alt={`Pitch ${proof.letter}, proof ${proof.frameIndex + 1}`} className="aspect-video w-full cursor-zoom-in rounded bg-black object-contain" /></a>
          <figcaption className="text-2xs text-muted">{proof.letter} · {proof.frameIndex + 1} · earlier proposal</figcaption>
        </figure>)}</div>
      </details>}
      <p className="text-2xs leading-relaxed text-muted">Review material; these images do not accept a pitch or qualify character identity.</p>
      <details><summary className="focusable cursor-pointer text-2xs text-muted">Proof source records</summary><div className="mt-2 space-y-2 text-2xs text-muted">{proofs.map(proof => <div key={proof.conceptId} className="break-all">
        <p>{proof.letter} · proof {proof.frameIndex + 1} · Run {proof.runId ?? "not recorded"}</p>
        <p>Recorded input-intent SHA-256: {proof.sourceSha256 ?? proof.art?.sourceSha256 ?? "not recorded"}</p>
      </div>)}</div></details>
    </section>}
  </>;
  return <div className="flex flex-col gap-3" aria-label="Director review material">
    {snapshot.state.error && <p role="alert" className="text-xs text-danger">{snapshot.state.error}</p>}
    {textReview || plain ? (proofs.length > 0 || snapshot.state.proofAuthorizations.length > 0) && <details className="order-last">
      <summary className="focusable cursor-pointer text-xs text-muted">Earlier concept proofs</summary>
      <div className="mt-2 space-y-3">{proofMaterial}</div>
    </details> : proofMaterial}
    {question && !textReview && <section className={cn("space-y-2.5", !plain && "rounded-xl border border-accent/30 bg-accent/[0.03] p-3")} aria-label="Current Director question">
      <div className="flex items-center justify-between gap-2">
        <PanelTitle>{question.binding.stage === "film-look" ? question.title ?? (question.blocked ? "These directions need a correction" : "Which look would you like?") : question.status === "accepted" ? "Ready to explore the look?" : FILM_STAGE_WORDS["film-notes"].reviewTitle}</PanelTitle>
        {!plain && <span className="shrink-0 text-2xs text-muted">v{question.binding.artifactVersion}</span>}
      </div>
      {question.binding.stage === "film-look" && question.reviewSummary && <div className="space-y-1.5 text-2xs leading-relaxed">
        {question.reviewSummary.map(row => <p key={row.label}>{row.value}</p>)}
        {question.nextStep && <p className="text-muted">{question.nextStep}</p>}
      </div>}
      {question.revision && <RevisionDiff revision={question.revision} />}
      {disabled && <p className="text-2xs text-muted">Waiting for current project state…</p>}
      {snapshot.state.preference && <p className="text-2xs leading-relaxed text-muted">Your expressed preference: {snapshot.state.preference.title}. This is a preference, not an accepted pitch.</p>}
      {question.blocked && <p className="rounded-lg bg-warm/10 px-2.5 py-2 text-xs leading-relaxed text-warm">
        {castBlocked ? "A character record needs correction before you can choose these directions." : "These proposals need a correction before you can choose."} The exact findings are available below.
      </p>}
      {/* THE READING IN PLAIN WORDS (2026-11-16): what the Director read, not an "Accept Film Notes" box that looked
          like a button and was not one. The exact version and its findings stay under Show the details. */}
      {question.binding.stage === "film-notes" && question.status === "draft" && <ul aria-label="What the Director read" className="space-y-1 text-xs leading-relaxed">
        {filmNotesPlainLines(artifact?.content, targetDurationSeconds).map((line, index) => <li key={index} className="flex gap-1.5"><span aria-hidden className="text-accent">•</span><span className="min-w-0">{line}</span></li>)}
      </ul>}
      {question.binding.stage !== "film-notes" && <div className="space-y-2">{question.options.map(option => <ConversationOption key={option.value} option={option}
        canChoose={allowed("choose-pitch")} disabled={disabled} onChoose={() => void onCommand(`Let's use ${option.value}.`,
          {kind:"choose-pitch",binding:question.binding,choice:option.value as DirectorPitchLetter,continueTextPlanning:true})} />)}</div>}
      <div className="flex flex-wrap items-center gap-2">
        {allowed("accept-notes") && !acceptsHere && <Button size="sm" variant="primary" disabled={disabled || question.blocked} onClick={() => void onCommand("Yes, show me three looks.", { kind: "accept-notes", binding: question.binding, continueTextPlanning:true })}>{FILM_STAGE_WORDS["film-notes"].accept}</Button>}
        {allowed("request-correction") && <Button size="xs" variant="subtle" aria-expanded={correctionOpen} onClick={() => setCorrectionOpen(open => !open)}>Change something</Button>}
        {allowed("authorize-proofs") && <Button size="xs" variant="subtle" aria-expanded={budgetOpen} disabled={disabled || question.blocked} onClick={() => setBudgetOpen(open => !open)}>Draw more pictures</Button>}
      </div>
      {correctionOpen && allowed("request-correction") && <div className="space-y-2 border-t border-line pt-2.5">
        <label className="block text-xs">What should the Director change?<textarea rows={3} value={correction} onChange={event => setCorrection(event.target.value)}
          className={cn(CONTROL_SURFACE, "mt-1 w-full resize-none rounded-lg p-2 text-sm")} placeholder="Say it in your own words…" /></label>
        <Button size="xs" disabled={disabled || !correction.trim()} onClick={() => void onCommand(correction.trim(), { kind: "request-correction", binding: question.binding, note: correction.trim() })}>Ask the Director</Button>
      </div>}
      {budgetOpen && allowed("authorize-proofs") && <div className="space-y-2 rounded-lg border border-line p-2.5 text-xs" aria-label="Concept proof budget">
        <fieldset><legend className="mb-1.5">Directions to develop</legend><div className="flex flex-wrap gap-3">{(["A", "B", "C"] as const).map(letter => <label key={letter} className="flex items-center gap-1.5">
          <input type="checkbox" aria-label={`Develop pitch ${letter}`} checked={proofLetters.includes(letter)} disabled={disabled}
            onChange={() => setProofLetters(current => (["A", "B", "C"] as const).filter(value => value === letter ? !current.includes(value) : current.includes(value)))} />
          {letter}{frameCounts.has(letter) ? ` · ${frameCounts.get(letter)} frames` : ""}
        </label>)}</div></fieldset>
        {plannedFrames !== null && <p aria-label="Planned concept proof frames">{plannedFrames} planned frames · {reusableFrames} matching existing images · {missingFrames} missing</p>}
        {plannedFrames === null && proofLetters.length > 0 && <p className="text-2xs text-muted">The Planner's proposal will establish the frame count before images begin.</p>}
        <p className="leading-relaxed">Concept proofs explore words and composition; approved character identity images are not bound.</p>
        <label className="flex items-center justify-between gap-2">Maximum new proof images<input aria-label="Maximum new proof images" type="number" min={1} max={DIRECTOR_PROOF_CARD_MAX_NEW_RUNS} value={budget}
          onChange={event => setBudget(Number(event.target.value))} className={cn(CONTROL_SURFACE, "w-16 rounded-lg p-1.5")} /></label>
        <p className="text-2xs leading-relaxed text-muted">Order: {proofLetters.join(" → ") || "choose a direction"}. Each direction's frames finish before the next begins. Matching existing images are reused. A budget below the missing frame count stops before the full set is complete; it does not produce one image per direction.</p>
        {missingFrames !== null && budget < missingFrames && <p className="text-2xs text-warm">This budget allows a partial set of the selected proofs.</p>}
        <Button size="xs" disabled={disabled || question.blocked || proofLetters.length === 0 || !Number.isSafeInteger(budget) || budget < 1 || budget > DIRECTOR_PROOF_CARD_MAX_NEW_RUNS}
          onClick={() => void onCommand(`Authorize ${proofNames} concept proofs, with at most ${budget} new images.`, { kind: "authorize-proofs", binding: question.binding, letters: proofLetters, maxNewRuns: budget })}>Authorize proofs · GPU</Button>
      </div>}
      <details><summary className="focusable cursor-pointer text-2xs text-muted">Show the details</summary><div className="mt-2 space-y-2 border-l border-line pl-2.5">
      {(findings.length > 0 || question.options.some(option => option.blockers.length > 0)) && <details>
        <summary className="focusable cursor-pointer text-2xs text-muted">Exact validation findings</summary>
        <div className="mt-2 space-y-2">{findings.length > 0 ? <PlanningFindingList findings={findings} content={artifact?.content} label="Current proposal findings" />
          : question.options.filter(option => option.blockers.length > 0).map(option => <div key={option.value}><p className="text-xs font-medium">{option.label}</p><ul className="space-y-1 text-xs text-warm">{option.blockers.map((line,index) => <li key={index}>{line}</li>)}</ul></div>)}</div>
      </details>}
      {artifact && <details><summary className="focusable cursor-pointer text-2xs text-muted">Exact proposal and evidence</summary>
        <p className="mt-2 break-all text-2xs text-muted">Artifact {artifact.id}</p>
        <pre className="mt-2 whitespace-pre-wrap break-words rounded bg-panel p-2 text-2xs">{JSON.stringify(artifact.content, null, 2)}</pre>
        {artifact.roomPassId && <DirectorReadDisclosure key={`${question.binding.projectId}:${artifact.roomPassId}`} projectId={question.binding.projectId} passId={artifact.roomPassId} label="Planner execution record" />}
      </details>}
      </div></details>
    </section>}
  </div>;
}

function locationReviewName(name: string) {
  return name.replace(/[-_]+/g, " ").replace(/^\w/, first => first.toUpperCase());
}

/** The current text-design decision stays beside the composer, not behind old proof work. */
function PlanningDecisionReview({ snapshot, disabled, onCommand, plain = false, acceptsHere = false }: {
  /** Under the Now strip, which already says what is asked and may hold its accept. */
  plain?: boolean; acceptsHere?: boolean; snapshot: DirectorConversationSnapshot; disabled: boolean;
  onCommand: (text: string, command: DirectorConversationCommand) => Promise<void> }) {
  const question = snapshot.question!;
  const [correctionOpen, setCorrectionOpen] = useState(plain);
  const [correction, setCorrection] = useState("");
  const artifact = snapshot.state.artifacts.find(row => row.id === question.binding.artifactId);
  const allowed = (kind: DirectorConversationCommand["kind"]) => question.allowedCommands.includes(kind);
  const findings = (artifact?.findings ?? []).filter(row => !!row && typeof row === "object" && "severity" in row) as unknown as readonly PlanningFinding[];
  const framing = question.reviewSummary?.find(row => row.label === "Framing rule to review");
  const location = question.locationChoice;
  const reviewTitle = location ? `${locationReviewName(location.name)} · version ${question.binding.artifactVersion}`
    : question.title ?? `Review proposal · version ${question.binding.artifactVersion}`;
  const acceptedLocations = snapshot.state.planningStages.filter(stage => stage.stage === "film-design-place")
    .flatMap(stage => stage.keys.filter(key => key.status === "accepted" && !key.stale && !key.orphaned && key.key !== question.binding.key)
      .map(key => locationReviewName(key.key)));
  const correctionBox = correctionOpen && allowed("request-correction") && <div className={cn("space-y-2", !plain && "border-t border-line pt-2")}>
      <label className="block text-xs">{plain ? "What should I change?" : "What should the Planner change?"}<textarea rows={2} value={correction} onChange={event => setCorrection(event.target.value)}
        className={cn(CONTROL_SURFACE, "mt-1 w-full resize-none rounded-lg p-2 text-xs")} placeholder={plain ? "Say it in your own words…" : "Your exact direction…"} /></label>
      <Button size="xs" disabled={disabled || !correction.trim()} onClick={() => void onCommand(correction.trim(),
        { kind: "request-correction", binding: question.binding, note: correction.trim() })}>{plain ? "Ask for this change" : "Request this correction"}</Button>
    </div>;
  const waitingWords = disabled && <p className="text-2xs text-muted">Waiting for current project state…</p>;
  const evidence = <>
    {/* Only a floor that restricts framing is said before acceptance; "any" restricts nothing (owner, 2026-11-16). */}
    {framing && !/^No minimum/.test(framing.value) && <p className="text-2xs leading-relaxed text-warm">{framing.value}</p>}
    {/* What accepting also writes, before the press (wave 2 PT4): the card's own sentences. */}
    <AcceptingAlso writes={question.acceptWrites} />
    {question.nextStep && <p className="text-2xs leading-relaxed text-muted">{question.nextStep}</p>}
    {/* What this version changed from the one it revised (wave 2 corr-3): the card's own reading, so the two agree. */}
    {question.revision && <RevisionDiff revision={question.revision} />}
    <details>
      <summary className="focusable cursor-pointer text-2xs text-muted">Review proposed design and rules</summary>
      <div className="mt-2 max-h-[28vh] space-y-2 overflow-y-auto pr-1">
        {question.reviewSummary?.map(row => <div key={row.label} className="text-2xs leading-relaxed"><p className="font-medium">{row.label}</p><p className="whitespace-pre-wrap break-words text-muted">{row.value}</p></div>)}
        {findings.length > 0 ? <PlanningFindingList findings={findings} content={artifact?.content} label="Current proposal findings" /> : <p className="text-2xs text-muted">No validation findings on this version.</p>}
        {question.options.flatMap(option => option.blockers).map((line, index) => <p key={index} className="text-2xs text-warm">{line}</p>)}
        {artifact && <details><summary className="focusable cursor-pointer text-2xs text-muted">Exact proposal and evidence</summary>
          <p className="mt-2 break-all text-2xs text-muted">Artifact {artifact.id}</p>
          <pre className="mt-2 whitespace-pre-wrap break-words text-2xs">{JSON.stringify(artifact.content, null, 2)}</pre>
          {artifact.roomPassId && <DirectorReadDisclosure projectId={question.binding.projectId} passId={artifact.roomPassId} label="Planner execution record" />}
        </details>}
      </div>
    </details>
  </>;
  const alreadyAccepted = location && acceptedLocations.length > 0 && <p className="text-2xs leading-relaxed text-muted">Already accepted: {acceptedLocations.slice(0, 2).join(", ")}{acceptedLocations.length > 2 ? ` and ${acceptedLocations.length - 2} other locations` : ""}.</p>;
  const accept = allowed("accept-planning") && !acceptsHere && <Button size="xs" variant="primary" disabled={disabled || question.blocked}
        onClick={() => void onCommand(`Accept this ${reviewTitle} proposal and continue text planning.`,
          { kind: "accept-planning", binding: question.binding, continueTextPlanning: true })}>Accept and continue</Button>;
  /* Under the Now strip, which already asks the question: a place's choice, then the artist's own words, then the record. */
  if (plain) return <section aria-label="Current Director question" className="space-y-3">
    {location && <PanelTitle>{locationReviewName(location.name)}</PanelTitle>}
    {alreadyAccepted}
    {location && <LocationDecisionReview question={question} disabled={disabled} onCommand={onCommand} />}
    {correctionBox}
    {accept}
    <details><summary className="focusable cursor-pointer text-xs text-muted">Show the details</summary><div className="mt-2 space-y-2 border-l border-line pl-2.5"><p className="text-xs">{reviewTitle}</p>{evidence}</div></details>
    {waitingWords}
  </section>;
  return <section aria-label="Current Director question" className="mb-3 space-y-2 rounded-lg border border-accent/30 bg-accent/[0.03] p-2.5">
    <PanelTitle>{reviewTitle}</PanelTitle>
    <p className="text-xs leading-relaxed">{question.blocked ? "This draft needs your guidance before acceptance. What should change?"
      : location ? location.selected ? "Review this location design, then accept to continue."
        : "Choose a location reference below, or create a new location record. Then review and accept this design."
      : "Does this proposal fit your film, or would you like changes?"}</p>
    {alreadyAccepted}
    {location && <LocationDecisionReview question={question} disabled={disabled} onCommand={onCommand} />}
    <div className="flex flex-wrap gap-2">
      {accept}
      {allowed("request-correction") && <Button size="xs" variant="subtle" disabled={disabled} aria-expanded={correctionOpen}
        onClick={() => setCorrectionOpen(open => !open)}>Request changes</Button>}
    </div>
    {evidence}
    {correctionBox}
    {waitingWords}
  </section>;
}

function LocationDecisionReview({ question, disabled, onCommand }: {
  question: NonNullable<DirectorConversationSnapshot["question"]>; disabled: boolean;
  onCommand: (text: string, command: DirectorConversationCommand) => Promise<void>;
}) {
  const choice = question.locationChoice!;
  const [parentId, setParentId] = useState("");
  const parent = choice.worlds.find(world => world.id === parentId);
  const primary = choice.selected ?? choice.candidates[0] ?? null;
  const alternatives = choice.candidates.filter(candidate => candidate.id !== primary?.id);
  const reuse = (candidate: DirectorLocationCandidate) => void onCommand(`Reuse ${candidate.name} for ${choice.name}; save a new unaccepted draft.`,
    { kind: "select-location", binding: question.binding, locationId: candidate.id, sourceSha: candidate.sourceSha });
  const reuseDisabled = disabled || !question.allowedCommands.includes("select-location");
  return <div aria-label="Film location choice" className="space-y-2 border-t border-line pt-2">
    {primary ? <>
      <p className="text-2xs font-medium">{choice.selected ? "Selected location" : "Recommended from the library"}</p>
      <LocationLibraryOption candidate={primary} selected={!!choice.selected} disabled={reuseDisabled} onSelect={reuse} />
    </> : <p className="text-xs text-muted">No matching location is recorded in the library. You can create one from this proposal.</p>}
    {choice.selected && !choice.selected.image && <p className="text-2xs leading-relaxed text-warm">No image yet. This location awaits image generation and artistic review.</p>}
    <p className="text-2xs leading-relaxed text-muted">Library metadata matches are suggestions; image geography is not qualified for this scene.</p>
    {alternatives.length > 0 && <details>
      <summary className="focusable cursor-pointer text-2xs text-muted">Other library matches · {alternatives.length}</summary>
      <div className="mt-2 max-h-40 space-y-3 overflow-y-auto pr-1">{alternatives.map(candidate => <LocationLibraryOption key={candidate.id}
        candidate={candidate} selected={false} disabled={reuseDisabled} onSelect={reuse} />)}</div>
    </details>}
    <details>
      <summary className="focusable cursor-pointer text-2xs text-muted">New location description and parent</summary>
      <div className="mt-2 space-y-2">
        <p className="whitespace-pre-wrap break-words text-2xs leading-relaxed">{choice.paragraph}</p>
        {choice.worlds.length > 0 && <label className="block space-y-1 text-2xs text-muted">Parent world (optional)
          <Select size="xs" aria-label="Parent world for new location" value={parentId}
            disabled={disabled || question.blocked || !question.allowedCommands.includes("create-location")}
            onChange={event => setParentId(event.target.value)}>
            <option value="">No parent world</option>
            {choice.worlds.map(world => <option key={world.id} value={world.id}>{world.name}</option>)}
          </Select>
        </label>}
      </div>
    </details>
    <Button size="xs" disabled={disabled || question.blocked || !question.allowedCommands.includes("create-location") || !!parentId && !parent}
      onClick={() => void onCommand(`Create a new location for ${choice.name}${parent ? ` in ${parent.name}` : ""}, without an image; save a new unaccepted draft.`,
        { kind: "create-location", binding: question.binding, ...(parent ? { parentId: parent.id, parentSourceSha: parent.sourceSha } : {}) })}>Create new location · no image</Button>
    <p className="text-2xs leading-relaxed text-muted">Choosing a location saves a new, unaccepted draft. Existing findings still need review. No image is generated by this choice.</p>
  </div>;
}

function LocationLibraryOption({ candidate, selected, disabled, onSelect }: {
  candidate: DirectorLocationCandidate; selected: boolean; disabled: boolean; onSelect: (candidate: DirectorLocationCandidate) => void;
}) {
  return <div className="flex items-start gap-2">
    {candidate.image && <a href={viewUrl(candidate.image)} target="_blank" rel="noreferrer" className="shrink-0">
      <img data-zoom data-zoom-src={viewUrl(candidate.image)} src={viewUrl(candidate.image, { width: 320 })} alt={`${candidate.name} · library image`}
        className="h-14 w-20 cursor-zoom-in rounded bg-black object-contain" />
    </a>}
    <div className="min-w-0 flex-1 space-y-1">
      <p className="break-words text-xs font-medium">{candidate.name}</p>
      <p className="line-clamp-2 text-2xs leading-relaxed text-muted">{candidate.reason}</p>
      {selected ? <Badge tone="muted">Selected · draft</Badge> : <Button size="xs" disabled={disabled} onClick={() => onSelect(candidate)}>Reuse {candidate.name}</Button>}
    </div>
  </div>;
}

function ConversationOption({ option, canChoose, disabled, onChoose }: {
  option: NonNullable<DirectorConversationSnapshot["question"]>["options"][number]; canChoose: boolean; disabled: boolean; onChoose: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const pitch = ["A","B","C"].includes(option.value);
  const firstParagraph = option.detail.split(/\n\s*\n/)[0];
  return <article className={cn(PANEL_2, "space-y-1.5 p-2.5")}>
    <div className="flex items-start gap-2">{pitch && <span className="flex size-5 shrink-0 items-center justify-center rounded bg-accent/10 text-2xs font-semibold text-accent">{option.value}</span>}
      <PanelTitle as="h4" className="leading-relaxed">{option.label}</PanelTitle></div>
    <p className={cn("whitespace-pre-wrap text-xs leading-relaxed text-muted", !expanded && "line-clamp-2")}>{expanded ? option.detail : firstParagraph}</p>
    <div className="flex items-center justify-between gap-2">
      {pitch && <Button size="xs" disabled={disabled || !canChoose || option.blockers.length > 0} onClick={onChoose}>Choose {option.value}</Button>}
      <button type="button" aria-expanded={expanded} onClick={() => setExpanded(open => !open)} className="focusable text-2xs text-muted hover:text-fg">{expanded ? "Less detail" : "Details"}</button>
    </div>
  </article>;
}

/** Operations opens the same persisted project conversation and shares its read subscription. */
export function ProjectDirectorConversation({ projectId }: { projectId: string }) {
  const [reading, setReading] = useState<{ projectId: string; project: Project | null; error: string | null } | null>(null);
  useEffect(() => {
    let alive = true;
    void fetchProject(projectId).then(project => { if (alive) setReading({ projectId, project, error: null }); })
      .catch(error => { if (alive) setReading({ projectId, project: null, error: error instanceof Error ? error.message : "The project could not be read." }); });
    return () => { alive = false; };
  }, [projectId]);
  const current = reading?.projectId === projectId ? reading : null;
  if (!current?.project) return <p className="p-3 text-xs text-muted">{current?.error ?? "Reading this project…"}</p>;
  return <DirectorChat key={projectId} project={current.project} selectedShot={null} onClearSelection={() => {}} showHeader={false}
    onProjectUpdated={project => { if (project.id === projectId) setReading({ projectId, project, error: null }); }} />;
}

/** Elapsed wait for the reply; this does not establish which server phase is active. */
function ThinkingTicker({ startedAt }: { startedAt: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);
  const s = Math.max(0, Math.round((now - startedAt) / 1000));
  return (
    <span>
      ◈ Waiting for the Director reply · {Math.floor(s / 60)}:{String(s % 60).padStart(2, "0")}
    </span>
  );
}

/**
 * Actual request observations share the existing transcript and never grant execution authority. The header is the
 * Director thinking out loud (`director-thinking.tsx`): "Thinking…" while the request works, its current step, and one
 * press away the steps this view has seen with their times. Progress only (S1 delivery): no word of the reply is shown
 * until its checks and settling pass, and then it is the conversation's message; a failed or withheld turn shows its
 * status and error, never a preview, whatever an older record carries. The chat brain (the 4B, Qwen3-4B-Instruct-2507)
 * has no thinking mode and streams no reasoning, so a reply here has steps and no thoughts.
 */
function ConversationExecutionStatus({execution,pending,reading,storyDraft=false}:{execution:DirectorConversationExecution|null;
  pending:{readonly startedAt:number;readonly failed:boolean}|null;reading?:DirectorConversationReading;
  /** A story command records no streamed phases; say what the open request is doing, with its real elapsed time. */
  storyDraft?:boolean}) {
  const [now,setNow]=useState(Date.now);
  const [open,toggleOpen]=useThinkingOpen();
  /* The execution reports only where it is now, so the steps are what this view saw, in order, per request attempt. */
  const seen=useRef<{identity:string|null;rows:ThinkingObservation[]}>({identity:null,rows:[]});
  useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),1000);return ()=>clearInterval(timer);},[]);
  const waitingForNewAttempt=!!pending && !pending.failed && !!execution && ["complete","failed"].includes(execution.phase);
  const phase=waitingForNewAttempt || !execution ? null : execution.phase;
  const labels:Record<DirectorConversationExecution["phase"],string>={"reading-context":"Reading project context","waiting-capacity":"Waiting for model capacity",
    "model-processing":"Model processing the prompt",generating:"Generating a reply",complete:reading?.mode === "records" ? "Project records ready" : "Reply complete",failed:"Model request failed"};
  const drafting=storyDraft && !phase && !!pending && !pending.failed;
  /* A model answer withheld because the records changed while it was written is not a failed request (PT1). */
  const label=phase ? phase === "failed" && execution?.withheld === "source-changed" ? "Answer withheld · the records changed"
    : phase === "failed" && /within|timed? out|timeout|stopped writing|still writing/i.test(execution?.error ?? "") ? "Model request timed out" : labels[phase]
    : pending?.failed ? "Connection interrupted; checking the saved request" : drafting ? "Writing your story draft" : "Sending message";
  const start=phase && execution ? Date.parse(execution.startedAt) : pending?.startedAt ?? now;
  const stop=phase && ["complete","failed"].includes(phase) && execution ? Date.parse(execution.updatedAt) : now;
  const seconds=Math.max(0,Math.floor((stop-start)/1000));
  const settled=phase === "complete" || phase === "failed";
  const identity=phase && execution ? `${execution.requestId}:${execution.attempt}` : null;
  const stepKey=phase ?? (pending?.failed ? "interrupted" : drafting ? "drafting" : "sending");
  const lastSeen=seen.current.rows.at(-1);
  /* A new request attempt, or a new message after a settled one, starts its own steps. */
  if ((identity && seen.current.identity && identity !== seen.current.identity) || (lastSeen && ["complete","failed"].includes(lastSeen.key) && stepKey !== lastSeen.key)) seen.current={identity:null,rows:[]};
  if (identity) seen.current.identity=identity;
  if (seen.current.rows.at(-1)?.key !== stepKey) {
    const stamp=phase && execution ? Date.parse(phase === "reading-context" || seen.current.rows.length === 0 ? execution.startedAt : execution.updatedAt) : pending?.startedAt ?? now;
    seen.current.rows.push({key:stepKey,label,at:Number.isFinite(stamp) ? stamp : now});
  } else seen.current.rows[seen.current.rows.length-1]={...seen.current.rows[seen.current.rows.length-1],label};
  const steps=observedTimeline(seen.current.rows,settled ? {at:stop,state:phase === "failed" ? "failed" : "done"} : null);
  const bodyId=`director-reply-thinking-${execution?.requestId ?? "pending"}`;
  return <section aria-label="Director conversation activity" aria-live="polite" className="mb-2 space-y-1 rounded border border-line p-2 text-2xs">
    <div className="flex items-center justify-between gap-2">
      <ThinkingToggle open={open} onToggle={toggleOpen} live={!settled && !pending?.failed} controls={bodyId} summary={label}><span className={phase === "failed" ? "text-danger" : "text-accent"}>{label}</span></ThinkingToggle>
      <span className="tabular-nums text-muted">{Math.floor(seconds/60)}:{String(seconds%60).padStart(2,"0")}</span></div>
    {open && <div id={bodyId} aria-live="off" className="space-y-2 pb-1 pt-1">
      <ThinkingSteps steps={steps} now={now} label="What the Director has done so far" />
    </div>}
    {drafting && <p className="text-muted">The Director is writing a whole draft: title, story, people and places. This usually takes about a minute. Nothing is saved until you adopt it.</p>}
    {phase === "model-processing" && <p className="text-muted">Request received. No answer tokens yet; prefill progress is not reported.</p>}
    {phase === "generating" && execution && <p className="text-muted">{execution.answerPieces} answer updates · {execution.answerChars} characters</p>}
    {phase === "failed" && execution?.error && <p className="text-danger">{execution.error}</p>}
    {phase === "failed" && execution?.retryable && <p className="text-muted">Ready for retry of this same conversation. No production action will be repeated.</p>}
  </section>;
}

/**
 * The newest reply shows whole. An older long message shows a preview that opens IN PLACE: the preview is
 * replaced by the complete recorded text (never shown twice), and Show less returns to the preview.
 */
function ConversationMessageText({ text, full = false }: { text: string; full?: boolean }) {
  const [open, setOpen] = useState(false);
  if (full || text.length <= 280) return <ChatMarkdown text={text} />;
  const opening = text.slice(0, 220), end = opening.lastIndexOf(" ");
  const preview = opening.slice(0, end > 140 ? end : opening.length).trimEnd();
  return <div className="space-y-1">
    <ChatMarkdown text={open ? text : `${preview}…`} />
    <button type="button" aria-expanded={open} className="focusable ml-1 text-xs text-accent hover:underline" onClick={() => setOpen(value => !value)}>{open ? "Show less" : "Read more"}</button>
  </div>;
}

/** Conversation text as safe light markdown (`chat-markdown.ts`): React elements only, links only to http(s). */
function ChatMarkdown({ text }: { text: string }) {
  return <div className="space-y-1.5 break-words">{parseChatMarkdown(text).map((block, index) => block.kind === "paragraph"
    ? <p key={index} className="whitespace-pre-wrap">{chatInlineNodes(block.children, `${index}`)}</p>
    : block.kind === "heading" ? <p key={index} role="heading" aria-level={block.level} className="font-semibold text-fg">{chatInlineNodes(block.children, `${index}`)}</p>
      : block.ordered ? <ol key={index} start={block.start} className="list-decimal space-y-0.5 pl-5">{block.items.map((item, at) => <li key={at} className="whitespace-pre-wrap">{chatInlineNodes(item, `${index}.${at}`)}</li>)}</ol>
        : <ul key={index} className="list-disc space-y-0.5 pl-5">{block.items.map((item, at) => <li key={at} className="whitespace-pre-wrap">{chatInlineNodes(item, `${index}.${at}`)}</li>)}</ul>)}</div>;
}
function chatInlineNodes(nodes: readonly ChatInline[], prefix: string): React.ReactNode[] {
  return nodes.map((node, index) => {
    const key = `${prefix}.${index}`;
    switch (node.kind) {
      case "text": return node.text;
      case "break": return <br key={key} />;
      case "strong": return <strong key={key} className="font-semibold text-fg">{chatInlineNodes(node.children, key)}</strong>;
      case "em": return <em key={key}>{chatInlineNodes(node.children, key)}</em>;
      case "code": return <code key={key} className="rounded bg-panel px-1 font-mono text-[0.95em] text-fg">{node.text}</code>;
      case "link": return <a key={key} href={node.href} target="_blank" rel="noopener noreferrer" className="focusable text-accent underline underline-offset-2">{chatInlineNodes(node.children, key)}</a>;
    }
  });
}

/**
 * The first reply's structure: the answer to a direct question, the idea said back, its questions, and its next steps. Only the newest reply's
 * options and steps can be pressed; a step offered earlier, or no longer possible, is not a button.
 */
function DirectorStarterView({ starter, controls, plain = false }: { starter: DirectorStarterReply;
  /** A Film's conversation: an earlier reply keeps its questions, never a list of buttons that are gone. */ plain?: boolean;
  controls: { readonly disabled: boolean; readonly onAnswer: (option: string) => Promise<void>;
    readonly allowed: readonly DirectorStarterAction[]; readonly onAction: (action: DirectorStarterAction) => Promise<void> } | null }) {
  // The Draft press is always the reply's own primary button, so it is not repeated among the next steps.
  const steps = (starter.actions ?? []).filter(action => action !== "draft-story" && (!controls || controls.allowed.includes(action)));
  return <div className="space-y-2.5">
    {/* A direct question's answer first: it is what the artist asked for. */}
    {starter.answer && <p className="whitespace-pre-wrap break-words text-fg">{starter.answer}</p>}
    {starter.reflection && <p className="whitespace-pre-wrap break-words text-fg">{starter.reflection}</p>}
    {starter.questions.map((row, index) => <div key={`${index}:${row.question}`} role="group" aria-label={row.question} className="space-y-1.5">
      <p className="font-medium text-fg">{row.question}</p>
      {controls ? <div className="flex flex-wrap gap-1.5">
        {row.options.map(option => <Button key={option} size="sm" variant="chip" className="h-auto min-h-7 whitespace-normal py-1 text-left" disabled={controls.disabled} onClick={() => void controls.onAnswer(option)}>{option}</Button>)}
      </div> : <p className="text-muted">{row.options.join(" · ")}</p>}
    </div>)}
    {steps.length > 0 && (controls ? <div role="group" aria-label="Next steps" className="flex flex-wrap gap-1.5">
      {steps.map(action => <Button key={action} size="xs" variant="subtle" disabled={controls.disabled} onClick={() => void controls.onAction(action)}>{DIRECTOR_STARTER_ACTIONS[action].label}</Button>)}
    </div> : !plain && <p className="text-muted">Next: {steps.map(action => DIRECTOR_STARTER_ACTIONS[action].label).join(" · ")}</p>)}
    {controls && <p className="text-2xs text-muted">{starter.questions.length ? "Tap an answer, or tell me more in your own words." : "Tell me more in your own words."}</p>}
  </div>;
}

export function DirectorEditSequenceReviewCard({ review, project, historical, applied, disabled, onCommand }: {
  review: DirectorEditSequenceReview; project?: Project; historical: boolean; applied?: boolean; disabled: boolean;
  onCommand?: (text: string, operation: DirectorConversationCommand) => Promise<void>;
}) {
  const current = !!project && project.id === review.projectId && JSON.stringify(currentEditSequence(project.editor)) === JSON.stringify(review.sequence);
  return <section aria-label="Proposed sequence edit" className={cn(PANEL_2, "mt-3 space-y-2 p-3")}>
    <PanelTitle>Proposed edit</PanelTitle>
    <p>{(review.before.frames / review.sequence.fps).toFixed(3)}s → {(review.after.frames / review.sequence.fps).toFixed(3)}s · {review.before.instances} → {review.after.instances} instances</p>
    <ul className="list-disc space-y-1 pl-4">{review.changes.map((change, index) => <li key={index}>{change}</li>)}</ul>
    {/* What else the result does, and what stays out of step, as the review says it (E3); part of what is confirmed. */}
    {!!review.consequences?.length && <ul aria-label="Also in this edit" className="list-disc space-y-1 pl-4 text-warm">{review.consequences.map((line, index) => <li key={index}>{line}</li>)}</ul>}
    {applied ? <p className="text-accent">This exact proposal is recorded as applied through sequence history.</p>
      : historical ? <p className="text-muted">Earlier edit proposal · preserved for inspection.</p>
        : <><p className="text-muted">Review these changes, then confirm this exact proposal. Applying it edits the sequence and preserves original takes.</p>
          {/* The card's action stays in view while any of the card is (editor2, 2026-11-27): in the docked Director at
              1920×1080 a long card put "Apply proposed edit" below the chat's fold. */}
          {(onCommand || !current) && <div role="group" aria-label="Confirm this proposal" className="sticky bottom-0 z-10 -mx-3 space-y-1 border-t border-line bg-panel-2 px-3 py-2">
            {onCommand && <Button size="xs" variant="primary" disabled={disabled || !current} onClick={() => void onCommand("Yes", {
              kind:"apply-edit-sequence-review",reviewMessageId:review.messageId,sourceSha256:review.sourceSha256,
            })}>Apply proposed edit</Button>}
            {!current && <p className="text-warm">The sequence has changed or is unavailable here. Ask for a proposal against its current version.</p>}
          </div>}
        </>}
    <details><summary className="focusable cursor-pointer text-2xs text-muted">Exact edit commands and source identity</summary>
      <p className="mt-2 break-all text-2xs">Proposal {review.messageId}<br />Source SHA-256 {review.sourceSha256}<br />Proposed sequence SHA-256 {review.proposedSequenceSha256}</p>
      <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words text-2xs">{JSON.stringify(review.commands,null,2)}</pre>
    </details>
  </section>;
}

export function DirectorCurrentEditReviewCard({ review, project, onReviewInEditor, compact = false }: {
  review: DirectorCurrentEditReview; project?: Project; compact?: boolean;
  onReviewInEditor?: (context: DirectorEditSequenceContext | null) => void;
}) {
  const sequence = review.sequence, plan = planEditSequence(sequence);
  const current = !!project && project.id === review.projectId && project.editor?.revision === review.revision && project.editor.cursor === review.entryId
    && JSON.stringify(currentEditSequence(project.editor)) === JSON.stringify(sequence);
  const exported = current && review.currentExport?.entryId === review.entryId && review.currentExport.sequenceSha256 === review.sequenceSha256 ? review.currentExport : null;
  const selected = sequence.instances.find(instance => instance.id === review.context?.selectedInstanceId);
  const selectedSource = sequence.sources.find(source => source.id === selected?.sourceId);
  const selectedTrack = sequence.tracks.find(track => track.id === selected?.trackId);
  const reviewAction = onReviewInEditor ? <Button size="xs" disabled={!current} onClick={() => onReviewInEditor(review.context)}>Review in Editor</Button>
    : <a className="focusable text-accent" href={`/projects/${encodeURIComponent(review.projectId)}?stage=edit`}>Review in Editor</a>;
  const title = <PanelTitle>{current ? "Current cut" : "Earlier cut read"}{!compact && ` · ${sequence.name}`}</PanelTitle>;
  /* The artist's verdict on this exact export, as the read recorded it (P0 #7); the Director reads it and never records one. */
  const judged = exported && (review.releaseApproval === "approved" || review.releaseApproval === "rejected") ? review.releaseApproval : null;
  /* The artist's film decision as the read recorded it (owner decision D); the Director reads it and never makes one. */
  const film = filmCompletionReadingWords(review.filmComplete, review.currentExport?.id);
  const exactReading = <>
    <p>Revision {review.revision} · {(plan.durationFrames / sequence.fps).toFixed(3)} seconds · {plan.durationFrames} frames at {sequence.fps} fps · {sequence.width}×{sequence.height}</p>
    <p>{sequence.tracks.length} tracks · {sequence.instances.length} instances · {sequence.sources.length} immutable sources. {judged ? `The artist ${judged} this exact export.` : "Artist review and release approval remain pending for this sequence."}</p>
    {film && <p data-film-complete-words="director-review">{film}</p>}
    {review.context && <p>Program frame {review.context.frame}{selected ? ` · Selected ${selectedSource?.label ?? selected.sourceId} on ${selectedTrack?.label ?? selected.trackId}, source frames ${selected.inFrame}–${selected.outFrame} (Out exclusive)` : " · No instance selected"}.</p>}
  </>;
  return <section aria-label="Current sequence cut review" className={cn(PANEL_2, compact ? "space-y-2 p-3" : "mt-3 space-y-2 p-3")}>
    {compact ? <div className="flex items-center justify-between gap-2">{title}<div className="shrink-0">{reviewAction}</div></div> : title}
    {compact ? <>
      <p className="font-medium text-fg">Revision {review.revision} · {(plan.durationFrames / sequence.fps).toFixed(3)} seconds</p>
      <p className="text-muted">{current ? exported ? judged ? `Export available · ${judged} by the artist.` : "Provisional export available · artist approval pending." : "No export for this revision · artist approval pending. Review Program before exporting." : "Earlier revision · preserved in History."}</p>
    </> : exactReading}
    {exported ? <div className="space-y-2">{!compact && <p>Provisional export of this exact entry · {new Date(exported.createdAt).toLocaleString()}. Exporting does not approve the movie.</p>}
      <a className="focusable text-accent" href={viewUrl(exported.ref)} target="_blank" rel="noreferrer">Open current provisional export</a>
    </div> : !compact && <p>{current ? "No provisional export is recorded for this exact sequence entry. Review Program in the Editor before exporting." : "This preserved read belongs to an earlier sequence version; its export is not presented as the current cut."}</p>}
    {!compact && reviewAction}
    <details><summary className="focusable cursor-pointer text-2xs text-muted">Exact cut, track and source records</summary>
      <div className="mt-2 space-y-2 text-2xs">{compact && <><p>{sequence.name}</p>{exactReading}{exported && <p>Provisional export created {new Date(exported.createdAt).toLocaleString()}. Exporting does not approve the movie.</p>}</>}
        {plan.tracks.map(({ track, entries }) => <div key={track.id}><p>{track.label} · {track.kind} · gain {track.gain}{track.muted ? " · muted" : ""}{track.solo ? " · solo" : ""}{track.locked ? " · locked" : ""}</p>
        {entries.map(entry => <p key={entry.instance.id}>{entry.source.label}: output {entry.startFrame}–{entry.endFrame}; native source {entry.instance.inFrame}–{entry.instance.outFrame}; hold {entry.instance.holdFrames}; fades {entry.instance.fadeInFrames}/{entry.instance.fadeOutFrames}; join {entry.instance.overlapFrames ?? 0}; gain {entry.instance.gain}; opacity {entry.instance.opacity}.</p>)}</div>)}
        <p className="break-all">Entry {review.entryId}<br />Sequence SHA-256 {review.sequenceSha256}{exported ? <><br />Export SHA-256 {exported.sha256}</> : null}</p>
      </div>
    </details>
  </section>;
}

/**
 * The badge of a story writer's reply, in plain words from its reading: a draft, adopted or not; a draft the owner's
 * check withheld, with that check's own words (its validation line without the line's key); or a draft that was not
 * written, with the reason the reply already gives. Never an id, a hash or a record key.
 */
function directorStoryReplyBadge(reading: DirectorConversationReading, draft: boolean, adopted: boolean): { readonly text: string; readonly withheld: boolean } {
  if (reading.status === "failed") return { text: `Story draft not written · ${reading.error ?? "the story writer did not answer"}`, withheld: true };
  const check = reading.validation?.[0]?.replace(/^[a-z][a-z-]*:\s*/, "");
  if (check || !draft) return { text: `Story draft withheld · ${check || "it did not pass the story checks"}`, withheld: true };
  return { text: adopted ? "Story draft · adopted" : "Story draft · not adopted", withheld: false };
}

function ChatBubble({ message, projectId, project, motionDisabled, onMotionSaved, onAuthorizeMotionTest, onSemanticPress, semanticPressable = false, onCommand, editApplied, qualityReview, qualityReviewVisible = true, onReviewInEditor, compactEditing = false,
  fullText = false, starter = null, draftAction = null, answeredQuestion = null, draftRevise = null, storyAdopted = false, row = null }: {
  message: ChatMessage; projectId: string; project?: Project; motionDisabled?: boolean; onMotionSaved?: (shot: Shot) => Promise<void>; onAuthorizeMotionTest?: (message: ChatMessage) => Promise<void>;
  /** r14: press a semantic proposal card (only the newest, unpressed card of its kind has a button). */
  onSemanticPress?: (message: ChatMessage) => Promise<void>; semanticPressable?: boolean; onCommand?: (text: string, operation: DirectorConversationCommand) => Promise<void>; editApplied?: boolean; qualityReview?: DirectorQualityReviewReading | null; qualityReviewVisible?: boolean;
  onReviewInEditor?: (context: DirectorEditSequenceContext | null) => void;
  compactEditing?: boolean;
  /** A Film conversation's bubble: its plain words and the records folded under its Details. Null elsewhere. */
  row?: DirectorConversationRow | null;
  /** The newest Director reply is shown whole. */
  fullText?: boolean;
  /** For a tapped answer, the question it answered, shown with it so the artist sees the Director got it (2026-11-16). */
  answeredQuestion?: string | null;
  /** Tap-to-answer controls for the newest first-conversation reply; older replies list their options as text. */
  starter?: { readonly disabled: boolean; readonly onAnswer: (option: string) => Promise<void>;
    readonly allowed: readonly DirectorStarterAction[]; readonly onAction: (action: DirectorStarterAction) => Promise<void> } | null;
  /** The first conversation's one press to a story draft, on the newest reply only. */
  draftAction?: { readonly disabled: boolean; readonly label: string; readonly hint: string; readonly onDraft: () => Promise<void>;
    /** The idea's stated length against the saved one (story-identity U4), shown above the Draft press with the Brief step's way to change it. */
    readonly length?: { readonly text: string; readonly onOpenBrief: () => Promise<void> } | null } | null;
  /**
   * The newest reply written while a story draft waited (wave 2 corr-8): the artist's own words just before it, which its
   * "Revise draft N with these words" sends as that draft's revision note.
   */
  draftRevise?: { readonly disabled: boolean; readonly words: string } | null;
  /** This reply is the story draft the film's current adoption names (`DirectorStoryReading.adoption`). */
  storyAdopted?: boolean;
}) {
  const isUser = message.role === "user";
  const reading = message.conversation?.reading;
  const outcomeLines = isUser ? null : directorTurnOutcomeLines(message.conversation?.outcome, directorTurnTextWriter(message.conversation), message.text);
  const serverLead = directorServerLeadParts(message);
  /*
   * A STORY WRITER'S REPLY (2026-11-24) shows its Sources and timing like every model answer, with its own badge: a draft,
   * adopted or not, or a draft withheld or not written with the owner's own words. Never the general answer's badges
   * ("Model request failed · saved guidance" is wrong for it), and nothing from its provenance record: no raw ids, no
   * hashes, no record keys (`storyBadge`, and the source rows below without their ids).
   */
  const storyWriter = reading?.provenance?.path === "story";
  const modelRoute = directorModelRouteWords(reading?.provenance);
  const storyBadge = storyWriter && reading ? directorStoryReplyBadge(reading, !!message.conversation?.story, storyAdopted) : null;
  const modelFailed=!storyWriter && reading?.status === "failed";
  const editReview = message.conversation?.editSequenceReview;
  const currentEditReview = message.conversation?.currentEditReview;
  const compactEditorCard = compactEditing && !isUser && !!(editReview || currentEditReview);
  const suggestionWithheld = !storyWriter && !modelFailed && !editReview && !currentEditReview && reading?.mode === "creative" && !!reading.validation?.length;
  const sourceChangedWithheld = suggestionWithheld && !!reading?.validation?.includes(DIRECTOR_SOURCE_CHANGED_NOTE);
  const starterReply = !isUser && !compactEditorCard ? directorStarterRecord(message.conversation?.starter) : null;
  const structuredStarter = !!starterReply && (!!starterReply.answer || !!starterReply.reflection || starterReply.questions.length > 0);
  // A first reply the model could not give is a pause, not an error wall: the idea stays and Retry is offered.
  const starterWaiting = !!starterReply && !structuredStarter && modelFailed;
  /*
   * A FILM'S BUBBLE IS A PLAIN SENTENCE (owner, 2026-12-04: "the chat box is suppose to be the chat box"). What labels it, how it
   * was checked and what it was read from stay one press away, under one Details. An answer that could not be given or was held
   * back still says so.
   */
  const held = modelFailed || suggestionWithheld;
  const badgeWords = isUser || !reading || storyWriter || compactEditorCard || structuredStarter && !held ? null
    : starterWaiting ? "Director offline · your idea is saved" : modelFailed ? "Model request failed · saved guidance" : currentEditReview ? "Saved cut · read only" : editReview ? editApplied ? "Edit applied" : "Edit proposal · review required" : reading.mode === "records" ? "Project records" : sourceChangedWithheld ? "Answer withheld · the records changed" : suggestionWithheld ? "Suggestion withheld · current records" : "Creative suggestion · not accepted";
  const badgeShown = !!badgeWords && (!row || held);
  /* The Studio's check of a reply (its reserved opening, fact-claims.ts) is evidence; anything else it wrote first answers the artist and stays. */
  const isCheck = (paragraph: string) => paragraph.startsWith("Studio check: ");
  const opening = row && !isUser ? (serverLead.lead ?? message.text.split("\n\n")[0]).split("\n\n").filter(isCheck).join("\n\n") : "";
  const lead = opening && serverLead.lead ? serverLead.lead.split("\n\n").filter(paragraph => !isCheck(paragraph)).join("\n\n") || null : serverLead.lead;
  const text = !row ? message.text : serverLead.lead ? serverLead.rest || (lead ? "" : opening) : opening ? message.text.slice(opening.length).trim() || opening : row.text;
  const recorded = !!row && (!!row.exact || row.folded.length > 0 || !!opening || !isUser && (!!outcomeLines || !!reading || !!message.roomPassId));
  const evidence = <>
        {/* What the turn did, said by the server from the records (S1), apart from the message text. Old messages have none. */}
        {!isUser && outcomeLines && <div data-director-turn-outcome={message.conversation?.outcome?.changed ? "changed" : "unchanged"} className="mt-2 space-y-0.5 text-2xs text-muted">
          <p>{outcomeLines.recorded}</p>
          {outcomeLines.unread && <p className="text-warm">{outcomeLines.unread}</p>}
        </div>}
        {!isUser && reading && <details className="mt-2 border-t border-line pt-1.5">
          <summary className="focusable cursor-pointer text-2xs text-accent">Sources and timing</summary>
          <div className="mt-1.5 space-y-2 text-2xs">
            {compactEditorCard && <p>{currentEditReview ? "Saved cut · read only" : editApplied ? "Edit applied" : "Edit proposal · review required"}</p>}
            <p>{reading.modelInvoked ? "Model call recorded" : "Model not invoked"}</p>
            {/* Which model wrote it, in plain words, while the model routing is on (wave 2 U6); nothing new on other rows. */}
            {modelRoute && <p data-director-model-route="">{modelRoute}</p>}
            {reading.sources.map(source => <div key={`${source.kind}:${source.id}`}>
              <p>{source.label}{source.version !== undefined ? ` · v${source.version}` : ""}</p>
              {!storyWriter && <p className="break-all font-mono text-muted">{source.id}</p>}
            </div>)}
            {/* The records each answered aspect cited (#290 P2): what each is, how it stands, who it is by. Old rows have none. */}
            {directorReadingEvidenceLines(reading.evidence).map(group => <div key={group.aspect} data-director-answer-evidence="">
              <p className="text-muted">{group.aspect}: records used</p>
              {group.lines.map((line, index) => <div key={index}>
                <p>{line.label}</p>
                <p className="break-all font-mono text-muted">{line.source}</p>
              </div>)}
              {group.note && <p className="text-warm">{group.note}</p>}
            </div>)}
            {/* A story's check is said in its badge, in its own words, not as a keyed validation line. */}
            {/* A held finding (S1 disclosure audit) is said by its kind; the answer's words stay in the turn's audit record. */}
            {!storyWriter && reading.validation?.map((issue, index) => <p key={index} className="text-warm">{heldFindingWords(issue)}</p>)}
            <dl className="space-y-0.5">
              {Object.entries(reading.timings).map(([phase, milliseconds]) => {
                const notInvoked = !reading.modelInvoked && ["healthReadMs", "contextBuildMs", "packTokenizeMs", "metadataReadMs", "tokenizeMs", "budgetWaitMs", "completionHeadersMs", "firstTokenMs", "generationMs", "inferenceMs"].includes(phase);
                const value = notInvoked ? "Not invoked" : milliseconds === null || !Number.isFinite(milliseconds) ? "Not observed" : `${Math.round(milliseconds)} ms`;
                return <div key={phase} className="flex justify-between gap-3">
                  <dt>{phase.replace(/Ms$/, "").replace(/([a-z])([A-Z])/g, "$1 $2")}</dt><dd className="shrink-0 tabular-nums">{value}</dd>
                </div>;
              })}
            </dl>
            {/* The same turn in the Director Brain: its path, timeline, checks and evidence (read-only). */}
            <Link href={`/director?project=${encodeURIComponent(projectId)}&turn=${encodeURIComponent(`msg:${message.id}`)}`} prefetch={false} className="focusable inline-block text-accent underline decoration-accent/40 underline-offset-2">Open in Director Brain</Link>
          </div>
        </details>}
        {!isUser && message.roomPassId && <DirectorReadDisclosure projectId={projectId} passId={message.roomPassId} answerWithheld={sourceChangedWithheld} />}
  </>;
  return (
    <div data-director-message-id={message.id} data-director-edit-result={compactEditorCard ? message.id : undefined} tabIndex={compactEditorCard ? -1 : undefined} className={isUser ? "flex justify-end" : "flex justify-start"}>
      <div
        className={`group/bubble relative min-w-0 max-w-[94%] rounded-2xl px-3 py-2 leading-relaxed ${row ? "text-sm" : "text-xs"} ${
          isUser
            ? "bg-accent/15 text-fg"
            : (message.failed || modelFailed) && !starterWaiting
              ? "border border-danger/40 bg-danger/10 text-danger"
              : cn("border border-line bg-panel-2", row ? "text-fg/90" : "text-muted")
        }`}
      >
        {isUser && (!row || message.conversation?.startingIdea || message.conversation?.source==="agent" || message.pending) && <p className="mb-1 text-2xs text-accent">{message.conversation?.source==="agent" || message.pending && directorConversationEntry(message.text).actor==="agent" ? "Simulated filmmaker" : "You"}{message.conversation?.startingIdea ? " · your idea from Start a piece" : ""}</p>}
        {isUser && answeredQuestion && <p className="mb-1 text-xs text-fg/70" data-answered-question="">Answer to “{answeredQuestion}”</p>}
        {!row && message.conversation?.historical && <p className="mb-1 text-2xs text-muted">History · earlier project state</p>}
        {!row && message.conversation?.source === "planner" && <p className="mb-1 text-2xs text-muted">Recorded Planner result</p>}
        {!isUser && storyBadge && (!row || storyBadge.withheld) && <Badge tone={storyBadge.withheld ? "warm" : "muted"} className="mb-1.5">{storyBadge.text}</Badge>}
        {badgeShown && <Badge tone={held ? "warm" : "muted"} className="mb-1.5">
          {row ? starterWaiting ? "Your idea is saved" : modelFailed ? "No answer yet" : sourceChangedWithheld ? "Held back: your film changed" : "Held back: I could not confirm it" : badgeWords}
        </Badge>}
        {!isUser && message.action && message.action !== "reply" && (
          <Badge tone={ACTION_TONE[message.action] ?? "muted"} className="mb-1.5">
            {message.action.replace(/_/g, " ")}
          </Badge>
        )}
        {isUser && message.shotLabel && (
          <span className="mb-1 mr-1 rounded bg-panel px-1.5 py-0.5 text-2xs text-accent">
            @{message.shotLabel}
          </span>
        )}
        {message.pending ? (
          <ThinkingTicker startedAt={message.startedAt ?? Date.now()} />
        ) : (
          compactEditorCard ? null : structuredStarter ? <DirectorStarterView starter={starterReply!} controls={starter} plain={!!row} />
            : !isUser && lead ? <>
              {/* The Studio's own words, from the message's server-written lead (review HIGH-4): set apart from the model's reply. */}
              <div data-director-studio-lead="" className={cn(WELL, "mb-1.5 px-2 py-1 text-muted")}>
                <p className={cn("font-medium text-fg", row ? "text-xs" : "text-2xs")}>{row ? "From your film's records" : "Studio · from the records"}</p>
                <ChatMarkdown text={lead} />
              </div>
              {(row ? text : serverLead.rest) && <ConversationMessageText text={row ? text : serverLead.rest} full={fullText} />}
            </>
            : <ConversationMessageText text={text} full={fullText} />
        )}
        {/* A reply while a story draft waited (wave 2 corr-8): the draft is unchanged, and one press revises it with these words. */}
        {!isUser && starterReply?.draftRevision && <div data-director-draft-revision={starterReply.draftRevision.binding.revision} className="mt-2.5 space-y-1.5 border-t border-line pt-2">
          {structuredStarter && <p className="text-fg">{directorDraftUnchangedLead(starterReply.draftRevision.binding.revision)} {directorDraftReviseClosing(starterReply.draftRevision.binding.revision)}</p>}
          {draftRevise && onCommand && <Button size="sm" variant="subtle" disabled={draftRevise.disabled} onClick={() => void onCommand(`${directorDraftRevisePress(starterReply.draftRevision!.binding.revision)}.`,
            { kind: "revise-story", binding: starterReply.draftRevision!.binding, note: draftRevise.words })}>{directorDraftRevisePress(starterReply.draftRevision.binding.revision)}</Button>}
        </div>}
        {!isUser && draftAction && <div className="mt-2.5 space-y-1 border-t border-line pt-2">
          {draftAction.length && <div role="status" data-director-length-mismatch="" className="flex flex-wrap items-center gap-2 pb-1 text-2xs text-warm">
            <span>{draftAction.length.text}</span>
            <Button size="xs" variant="ghost" disabled={draftAction.disabled} onClick={() => void draftAction.length!.onOpenBrief()}>Open Brief</Button>
          </div>}
          <Button size="sm" variant="primary" disabled={draftAction.disabled} onClick={() => void draftAction.onDraft()}>{draftAction.label}</Button>
          <p className="text-2xs text-muted">{draftAction.hint}</p>
        </div>}
        {!isUser && message.report && <DirectorReportBlock report={message.report} />}
        {!isUser && currentEditReview && <DirectorCurrentEditReviewCard review={currentEditReview} project={project} onReviewInEditor={onReviewInEditor} compact={compactEditorCard} />}
        {!isUser && message.conversation?.editSequenceReview && <DirectorEditSequenceReviewCard review={message.conversation.editSequenceReview}
          project={project} historical={!!message.conversation.historical} applied={editApplied} disabled={!!motionDisabled} onCommand={onCommand} />}
        {compactEditorCard && <details className="mt-2">
            <summary className="focusable cursor-pointer text-2xs text-muted">Full Director reply</summary>
            <p className="mt-2 whitespace-pre-wrap break-words">{message.text}</p>
        </details>}
        {!isUser && message.conversation?.boardProductionReview && <DirectorBoardProductionReviewCard
          review={message.conversation.boardProductionReview} historical={message.conversation.historical} />}
        {!isUser && message.conversation?.boardPictureEditReview && <DirectorBoardPictureEditReviewCard
          review={message.conversation.boardPictureEditReview} historical={message.conversation.historical} />}
        {!isUser && message.conversation?.stillDirectionReview && <DirectorStillDirectionReviewCard
          review={message.conversation.stillDirectionReview} historical={message.conversation.historical} />}
        {!isUser && (message.conversation?.cutReview || message.conversation?.cutExport) && <DirectorCutReviewCard
          review={message.conversation.cutReview} exported={message.conversation.cutExport} historical={message.conversation.historical} />}
        {/* "Shoot shots N and M as one take" (2026-12-10): the Editor's own card, opened on those shots; its press is the only way the take is queued. */}
        {!isUser && message.conversation?.multishotTake && project && !message.conversation.historical && message.conversation.multishotTake.projectId === project.id && (() => {
          const asked = message.conversation.multishotTake, first = project.shots.find(row => row.id === asked.shotIds[0]);
          return first ? <div data-director-multishot="" className="mt-2">
            <FilmMultishotTake projectId={project.id} shots={project.shots} shot={first} chosen={asked.shotIds} defaultOpen disabled={motionDisabled}
              onShotUpdated={shot => void onMotionSaved?.(shot)} />
          </div> : null;
        })()}
        {!isUser && qualityReviewVisible && message.conversation?.qualityReview && <DirectorQualityReviewCard
          reading={qualityReview?.requestId === message.conversation.qualityReview.requestId ? qualityReview : message.conversation.qualityReview}
          historical={message.conversation.historical || !!qualityReview && qualityReview.requestId !== message.conversation.qualityReview.requestId}
          disabled={motionDisabled} onFinish={onCommand && !message.conversation.historical && qualityReview?.requestId === message.conversation.qualityReview.requestId ? () => finishQualityReview(onCommand, qualityReview) : undefined} />}
        {!isUser && message.conversation?.motionCandidate && project && onMotionSaved && <DirectorMotionCandidateReview
          candidate={message.conversation.motionCandidate} project={project} disabled={!!motionDisabled || !!message.conversation.historical}
          onSaved={onMotionSaved} />}
        {!isUser && message.conversation?.motionTestProposal && !message.conversation.historical && onAuthorizeMotionTest && <div className="mt-2 flex items-center gap-2" data-director-motion-test={message.conversation.motionTestProposal.proposalSha}>
          <Button size="xs" variant="primary" disabled={!!motionDisabled} onClick={() => void onAuthorizeMotionTest(message)}>Authorize this one Run</Button>
          <span className="text-2xs text-muted">{message.conversation.motionTestProposal.source?.execution?.seed !== undefined ? `Seed ${message.conversation.motionTestProposal.source.execution.seed}; nothing renders until you press.` : "Nothing renders until you press."}</span>
        </div>}
        {!isUser && message.conversation?.semanticProposal && <div className="mt-2 rounded border border-line p-2 text-xs" data-director-semantic-card={message.conversation.semanticProposal.commandSha}>
          <p className="font-medium text-fg">{message.conversation.semanticProposal.title}</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted">{message.conversation.semanticProposal.lines.map((line, at) => <li key={at}>{line}</li>)}</ul>
          {semanticPressable && onSemanticPress
            ? <Button size="xs" variant="primary" className="mt-2" disabled={!!motionDisabled} onClick={() => void onSemanticPress(message)}>{message.conversation.semanticProposal.button}</Button>
            : <p className="mt-1 text-2xs text-muted">Earlier card: replaced by a newer one or already used. Nothing more happens from it.</p>}
        </div>}
        {!isUser && message.conversation?.motionProposalError && <p role="alert" className="mt-2 text-warm">
          {message.conversation.motionProposalError}
        </p>}
        {!row ? evidence : recorded && <details data-director-message-details="" className="group/details">
          <summary className={cn(PILL, "focusable absolute right-3 top-full z-10 -mt-1.5 cursor-pointer list-none px-2 text-xs leading-5 text-muted transition-opacity hover:text-fg focus-visible:opacity-100 group-hover/bubble:opacity-100 group-open/details:opacity-100 [@media(hover:none)]:opacity-100 [&::-webkit-details-marker]:hidden", !fullText && "opacity-0")}>Details</summary>
          <div className="mb-1.5 mt-2 space-y-2 border-t border-line pt-2 text-xs text-muted">
            {badgeWords && <p>{badgeWords}</p>}
            {storyBadge && !storyBadge.withheld && <p>{storyBadge.text}</p>}
            {opening && <p data-director-studio-check="" className="whitespace-pre-wrap break-words">{opening}</p>}
            {row.exact && <p className="whitespace-pre-wrap break-words">{row.exact}</p>}
            {row.folded.map(entry => <p key={entry.id} data-director-folded={entry.id} className="whitespace-pre-wrap break-words">{entry.text}</p>)}
            {evidence}
          </div>
        </details>}
      </div>
    </div>
  );
}

/** A conversation preview uses the same exact-candidate acceptance owner as Guided authorship. */
export function DirectorMotionCandidateReview({ candidate, project, disabled, onSaved }: {
  candidate: LtxI2vPromptCandidate; project: Project; disabled: boolean; onSaved: (shot: Shot) => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedHere, setSavedHere] = useState(false);
  const accepting = useRef(false);
  const shot = project.shots.find(current => current.id === candidate.shotId);
  const sameOpening = !!shot?.keyframe && shot.keyframe.filename === candidate.keyframe.ref.filename
    && shot.keyframe.subfolder === candidate.keyframe.ref.subfolder && shot.keyframe.type === candidate.keyframe.ref.type;
  const currentMotion = shot?.motionPrompt?.trim() || shot?.prompt.trim();
  const saved = project.id === candidate.projectId && sameOpening && shot?.promptAuthorship?.candidateId === candidate.id
    && shot.promptAuthorship.acceptedPromptSha256 === candidate.exactPromptSha256
    && currentMotion === (candidate.motionPrompt || candidate.exactPrompt);
  const sourceCurrent = project.id === candidate.projectId && !!shot && sameOpening
    && shot.updatedAt === candidate.shotRevision && currentMotion === candidate.sourcePrompt;
  const craft = directorMotionCraftReading(project, shot, candidate);

  async function save() {
    if (disabled || saving || accepting.current || saved || savedHere || !sourceCurrent) return;
    accepting.current = true; setSaving(true); setError(null);
    try {
      const result = await acceptShotPromptCandidate(project.id, candidate.shotId, candidate);
      if ("reason" in result) { setError(result.reason); return; }
      setSavedHere(true);
      try { await onSaved(result.shot); }
      catch { setError("The motion instruction was saved. Refresh the project to read its current state."); }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The motion instruction could not be saved.");
    } finally { accepting.current = false; setSaving(false); }
  }

  return <section aria-label="Proposed motion instruction" className="mt-3 space-y-2 rounded-lg border border-accent/40 p-3">
    <p className="font-medium text-fg" title={shot ? directorShotNumbersTitle(shot, project.shots) ?? undefined : undefined}>{shot
      ? `Shot ${shot.index} · ${shot.label}${directorShotFilmWords(shot, project.shots) ? ` · ${directorShotFilmWords(shot, project.shots)}` : ""}` : "Motion proposal"}</p>
    <p className="whitespace-pre-wrap break-words text-fg">{candidate.motionPrompt || candidate.exactPrompt}</p>
    {craft.advisories.map(advisory => <p key={`${advisory.code}:${advisory.match}`} data-prompt-advisory={advisory.code} className="rounded border border-warm/40 bg-warm/5 px-2.5 py-2 text-xs text-warm">
      <span className="font-semibold">&ldquo;{advisory.match}&rdquo;</span> — {advisory.message}
    </p>)}
    <p className="text-2xs text-muted">{craft.cameraGuidance}</p>
    {craft.cameraFramingEvidence.length > 0 && <details>
      <summary className="focusable cursor-pointer text-2xs text-accent">Measured camera and framing evidence for this cast</summary>
      <p className="mt-2 text-2xs text-muted">{craft.openingFraming} These recorded pairings do not classify this proposal.</p>
      {craft.cameraFramingEvidence.map(evidence => <p key={evidence.move} className="mt-1 text-2xs text-muted">
        {evidence.move} · measured on {evidence.measuredOnCast.join(", ")}{evidence.provenAt ? ` · approved at ${evidence.provenAt}` : ""}{evidence.refutedAt ? ` · rejected at ${evidence.refutedAt}` : ""}. {evidence.provenance}
      </p>)}
    </details>}
    {sourceCurrent && !saved && <p className="text-2xs text-accent">Review this exact motion instruction. Use Save below when you want it saved; typed words do not save it. Rendering needs separate authorization.</p>}
    <details>
      <summary className="focusable cursor-pointer text-2xs text-accent">Compare saved motion and preserved opening</summary>
      <p className="mt-2 text-2xs text-muted">Current motion when proposed</p>
      <p className="whitespace-pre-wrap break-words">{candidate.diff.before}</p>
      <img className="mt-2 max-h-40 rounded object-contain" src={viewUrl(candidate.keyframe.ref, { width: 320 })} alt="Preserved opening image for this motion proposal" />
      <p className="mt-1 text-2xs text-muted">The opening image and its still instruction stay unchanged. This saves motion text only; it generates and approves no image or clip.</p>
    </details>
    {saved || savedHere && sourceCurrent ? <p role="status" className="text-accent">Motion instruction saved. Animation still needs separate authorization; no clip was accepted.</p>
      : <>
        {!sourceCurrent && <p role="status" className="text-warm">The Shot or opening changed after this proposal. Ask for a fresh motion proposal before saving.</p>}
        <Button size="xs" disabled={disabled || saving || !sourceCurrent} onClick={() => void save()}>{saving ? "Saving…" : "Save motion instruction"}</Button>
      </>}
    {error && <p role="alert" className="text-warm">{error}</p>}
  </section>;
}

type SectionReport = { id: string; label: string; status: string; tokens: number; note: string | null };

function readSections(result: Record<string, unknown> | null): SectionReport[] {
  const sections = result?.sections;
  return Array.isArray(sections)
    ? sections.filter((entry): entry is SectionReport => !!entry && typeof entry === "object" && typeof (entry as SectionReport).label === "string")
    : [];
}

function messageLabel(role: string, index: number, count: number): string {
  if (role === "system") return "Project pack";
  if (index === count - 1) return "Your message";
  return role === "user" ? "Earlier, you" : "Earlier, the Director";
}

/* A check's finding on a withheld answer, as every read serves it ("kind: sha256 …, N chars"), said by its kind in words. */
function heldFindingWords(line: string): string {
  const held = /^([a-z][a-z-]+): sha256 [0-9a-f]{64}, \d+ chars$/.exec(line);
  return held ? `Withheld: ${held[1].replace(/-/g, " ")}. The answer's words are kept only in this turn's audit record.` : line;
}
/* A first reply's dropped item, as every read serves it ("question (sha256 …, N chars)"), said by its kind. */
function heldItemWords(what: string): string {
  const held = /^(next step|question|answer) \(sha256 [0-9a-f]{64}, \d+ chars\)$/.exec(what);
  return held ? `a ${held[1] === "answer" ? "direct answer" : held[1]} (its words are kept only in this turn's audit record)` : what;
}

/* Why a turn's answer is not read back (S1 delivery): only an answer the turn delivered as written is shown again here. */
const HELD_ANSWER: Record<NonNullable<DirectorReadCall["answerHeld"]>, string> = {
  withheld: "The answer was withheld by the turn's checks, so it is not shown.",
  replaced: "A later call replaced this answer, so it is not shown.",
  trimmed: "Part of the answer was left out before the rest was shown, so it is not shown as written.",
  failed: "The call failed, so no answer is shown.",
  undelivered: "No delivered reply carries this answer, so it is not shown." };

/**
 * WHAT THE DIRECTOR READ (#154): the turn's recorded room pass, read back on
 * request. The exact messages the Director was given, section by section with
 * every shortening stated, and the answer as it came back when the turn
 * delivered it as written; a withheld, replaced, trimmed or failed answer is
 * not read back (S1 delivery): the read says so and why, and the words stay
 * only in the Room Pass record. A read; nothing here changes the project.
 */
export function DirectorReadDisclosure({ projectId, passId, label = "What the Director read", answerWithheld = false }: { projectId: string; passId: string; label?: string;
  /** The reply withheld this answer after its Room Pass was recorded (the records changed while it was written, PT1). */
  answerWithheld?: boolean }) {
  const [open, setOpen] = useState(false);
  const [calls, setCalls] = useState<DirectorReadCall[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const loading = useRef(false);

  async function toggle() {
    const next = !open;
    setOpen(next);
    if (!next || calls || loading.current) return;
    loading.current = true;
    setError(null);
    try {
      setCalls(await getDirectorRead(projectId, passId));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not read what the Director read.");
    } finally {
      loading.current = false;
    }
  }

  return (
    <div className="mt-2 border-t border-line pt-1.5">
      <button type="button" aria-expanded={open} onClick={toggle} className="text-2xs text-accent hover:underline">
        {label}
      </button>
      {open && (
        <div className="mt-1.5 space-y-2 text-meta text-fg" aria-label={label}>
          {error && <p role="alert" className="text-danger">{error}</p>}
          {!error && !calls && <p className="text-muted">Reading the record…</p>}
          {calls && calls.length === 0 && <p className="text-muted">No record of this reading was found.</p>}
          {calls?.map((call) => {
            const sections = readSections(call.result);
            const tokens = call.result as { promptTokens?: unknown; budgetTokens?: unknown } | null;
            return (
              <div key={`${call.passId}-${call.ts}`} className="space-y-2">
                {call.model && <p className="text-muted">Model · {call.model}</p>}
                {typeof tokens?.promptTokens === "number" && typeof tokens?.budgetTokens === "number" && (
                  <p className="text-muted">Read {tokens.promptTokens} of a {tokens.budgetTokens}-token budget.</p>
                )}
                {sections.length > 0 && (
                  <ul className="space-y-0.5">
                    {sections.map((section) => (
                      <li key={section.id}>
                        <span className="text-fg">{section.label}</span>{" "}
                        <span className="text-muted">· {section.status}{section.note ? ` · ${section.note}` : ""}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {call.messages.map((entry, index) => (
                  <div key={index}>
                    <div className="text-2xs uppercase tracking-wider text-muted">{messageLabel(entry.role, index, call.messages.length)}</div>
                    <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded bg-panel p-2 font-mono text-2xs leading-snug">{entry.content}</pre>
                  </div>
                ))}
                <div>
                  <div className="text-2xs uppercase tracking-wider text-muted">
                    {call.answerHeld ? "Answer, not shown" : call.answer === null ? "No answer" : call.status === "thin" || answerWithheld ? "Answer, withheld" : "Answer"}
                  </div>
                  {call.answer !== null
                    ? <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded bg-panel p-2 font-mono text-2xs leading-snug">{call.answer}</pre>
                    : call.answerHeld
                      ? <p className="text-muted">{HELD_ANSWER[call.answerHeld]} Its words are kept only in this turn&apos;s audit record.</p>
                      : <p className="text-muted">{call.error ?? "The call returned nothing."}</p>}
                  {call.dropped.map((drop, index) => <p key={index} className="text-warm">Dropped {heldItemWords(drop.what)}: {heldFindingWords(drop.reason)}</p>)}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

const ENERGY_DOT: Record<Energy, string> = {
  low: "bg-muted",
  medium: "bg-accent/50",
  high: "bg-accent",
  peak: "bg-warm",
};
const ENERGY_BAR_H: Record<Energy, string> = {
  low: "h-1",
  medium: "h-2",
  high: "h-3",
  peak: "h-4",
};
const NOTE_BAR: Record<string, string> = {
  accent: "border-accent",
  warm: "border-warm",
  good: "border-good",
  danger: "border-danger",
  muted: "border-line-strong",
};

/** Rundown-only energy arc + coverage micro-viz (pure CSS, no chart dep). */
function ArcStrip({ arc, rows }: { arc: RundownArc; rows: DirectorRow[] }) {
  const pct = arc.coverage.total ? (arc.coverage.rendered / arc.coverage.total) * 100 : 0;
  return (
    <div className="space-y-1">
      <div className="flex items-end gap-px">
        {arc.energyArc.map((e, i) => (
          <span
            key={i}
            className={`w-1.5 rounded-sm ${ENERGY_BAR_H[e]} ${ENERGY_DOT[e]}`}
            title={`#${rows[i]?.index ?? i} ${rows[i]?.label ?? ""} · ${e}`}
          />
        ))}
      </div>
      <div className="text-2xs text-muted">
        energy arc · low → peak · {arc.coverage.rendered}/{arc.coverage.total} rendered
      </div>
      <div className="h-1 w-full overflow-hidden rounded bg-line">
        <div className="h-full bg-good" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/**
 * Renders a structured director report (unapplied recommendation, legacy
 * mutation receipt, or whole-video rundown)
 * beneath the chat text. Absent report → renders nothing (old messages
 * unchanged). Pure presentation of the persisted snapshot — no recompute.
 */
function DirectorReportBlock({ report }: { report: DirectorReport }) {
  const [showAllRows, setShowAllRows] = useState(false);
  const [showAllFlags, setShowAllFlags] = useState(false);
  const CAP = 8;
  const rows = showAllRows ? report.rows : report.rows.slice(0, CAP);
  const flags = report.flags ?? [];
  const shownFlags = showAllFlags ? flags : flags.slice(0, 4);

  return (
    <div className={cn(PANEL_2, "mt-2 space-y-2 p-2")}>
      <div className="text-[12px] font-medium leading-snug text-fg">{report.headline}</div>

      {report.stats.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {report.stats.map((s, i) => (
            <Badge key={i} tone={s.tone ?? "muted"}>
              <span className="opacity-70">{s.label}</span> {s.value}
            </Badge>
          ))}
        </div>
      )}

      {report.arc && <ArcStrip arc={report.arc} rows={report.rows} />}

      {report.rows.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-meta">
            <thead>
              <tr className="text-2xs uppercase tracking-wider text-muted">
                {report.columns.map((c) => (
                  <th key={c} className="px-1 py-0.5 text-left font-medium">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.shotId} className="even:bg-panel-2/40">
                  <td className="px-1 py-0.5 font-mono text-muted">#{r.index}</td>
                  <td className="max-w-[7rem] truncate px-1 py-0.5" title={r.label}>{r.label}</td>
                  <td className="max-w-[6rem] truncate px-1 py-0.5 text-muted" title={r.section}>{r.section}</td>
                  <td className="whitespace-nowrap px-1 py-0.5">
                    <span className="inline-flex items-center gap-1">
                      <span className={`inline-block size-1.5 rounded-full ${ENERGY_DOT[r.energy]}`} />
                      {r.energy}
                    </span>
                  </td>
                  <td className="px-1 py-0.5 font-mono text-2xs text-muted">
                    {r.method}
                  </td>
                  <td className="px-1 py-0.5">{r.change}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {report.rows.length > 0 && (
        <ul className="space-y-1">
          {rows.map((r) => (
            <li key={r.shotId} className={`border-l-2 pl-2 ${NOTE_BAR[r.tone ?? "muted"]}`}>
              <span className="text-fg">
                #{r.index} {r.label}
              </span>{" "}
              <span className="text-muted">{r.note}</span>
              {r.beatNote && <div className="text-2xs text-muted/80">♪ {r.beatNote}</div>}
            </li>
          ))}
        </ul>
      )}

      {report.rows.length > CAP && (
        <button
          type="button"
          className="text-2xs text-accent hover:underline"
          onClick={() => setShowAllRows((v) => !v)}
        >
          {showAllRows ? "show less" : `+${report.rows.length - CAP} more shots`}
        </button>
      )}

      {shownFlags.length > 0 && (
        <ul className="space-y-0.5 border-t border-line pt-1.5 text-meta text-warm">
          {shownFlags.map((f, i) => (
            <li key={i}>{f.startsWith("⚠") ? f : `⚠ ${f}`}</li>
          ))}
          {flags.length > 4 && (
            <button
              type="button"
              className="text-2xs text-accent hover:underline"
              onClick={() => setShowAllFlags((v) => !v)}
            >
              {showAllFlags ? "show less" : `+${flags.length - 4} more`}
            </button>
          )}
        </ul>
      )}
    </div>
  );
}
