"use client";

import { COMFY_EVENTS_URL } from "@/lib/comfy/events-url";

import { useEffect, useMemo, useRef, useState } from "react";
import { Portal } from "@/components/ui/portal";
import {
  CharacterReferenceFacts,
  type CharacterStudioMode,
} from "@/components/cast/reference-pack";
import {
  Badge,
  Button,
  Heading,
  OVERLAY,
  overlaySurface,
  PANEL_2,
  panelSurface,
  PanelTitle,
  Select,
  Spinner,
  Textarea,
  TextInput,
} from "@/components/ui/primitives";
import {
  acceptCharacterSideProfileCandidate,
  acceptRegisteredCharacterManagedReferenceCandidate,
  adoptCharacterSideProfileRun,
  adoptRegisteredCharacterManagedReferenceRun,
  characterSideProfileCandidateMediaUrl,
  getRegisteredCharacterManagedReferenceProjection,
  getRegisteredCharacterManagedReferenceRunOutput,
  getCharacterSideProfileProjection,
  getCharacterSideProfileRunOutput,
  getRenderStatusRaw,
  issueRegisteredCharacterManagedReferenceCandidate,
  issueCharacterSideProfileCandidate,
  registeredCharacterManagedReferenceCandidateMediaUrl,
  reviewRegisteredCharacterManagedReferenceRun,
  reviewCharacterSideProfileRun,
  runRegisteredCharacterManagedReferenceCandidate,
  runCharacterSideProfileCandidate,
  viewUrl,
} from "@/lib/api-client";
import {
  type CharacterManagedReferenceCandidate,
  type CharacterManagedReferenceCandidateAcceptance,
  type CharacterManagedReferenceProjection,
  type CharacterManagedReferenceRunStatus,
  type CharacterManagedReferenceRunSummary,
} from "@/lib/projects/character-managed-reference-candidate";
import {
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
  characterManagedReferenceAllowedSourceLabel,
  characterManagedReferenceRecipeForIdentity,
  characterManagedReferenceEngine,
  characterManagedReferenceSourceIsAllowed,
  characterManagedReferenceTargetLabel,
  composeCharacterManagedReferencePrompt,
  type CharacterManagedReferenceRecipe,
} from "@/lib/projects/character-managed-reference-recipe";
import {
  CHARACTER_MANAGED_REFERENCE_WORDS_MAX_LENGTH,
  characterManagedReferenceWordsAdvisories,
  characterManagedReferenceWordsEditable,
  characterManagedReferenceWordsEvidence,
  characterManagedReferenceWordsLabel,
  characterManagedReferenceWordsProblem,
  type CharacterManagedReferenceWordsEvidence,
} from "@/lib/projects/character-managed-reference-words";
import type {
  CharacterManagedReferenceReviewAnswers,
  CharacterManagedReferenceReviewQuestionId,
  CharacterManagedReferenceReviewResponse,
} from "@/lib/projects/character-managed-reference-review-contract";
import type {
  CharacterManagedReferenceRunOutputProjection,
} from "@/lib/projects/character-managed-reference-run-output";
import {
  characterManagedReferenceFirstIssueRequest,
  characterManagedReferenceImageOne,
  characterManagedReferenceImageOnePreview,
  isValidCharacterSourceArtifact,
  resolveCharacterSource,
  sameComfyRef,
} from "@/lib/projects/character-source";
import type {
  Character,
  CharacterSourceArtifact,
  ComfyRef,
  RenderPhase,
} from "@/lib/projects/types";
import { cn, formatClock } from "@/lib/utils";

/**
 * The model a workbench names (2026-09-28). The 5090's words stay exactly
 * "Qwen"; a klein definition (the DGX Spark's lane) says FLUX.2 klein.
 */
function workbenchModelName(definition: CharacterManagedReferenceRecipe): string {
  return characterManagedReferenceEngine(definition) === "flux2-klein-base" ? "FLUX.2 klein" : "Qwen";
}

/**
 * What the artist is told about a klein view before anything is generated
 * (2026-09-28, the owner's DGX dialog). A turn is the model's guess at an
 * angle no picture shows: measured on the Spark it can draw legs a being of
 * light does not have. Null on the 5090's lane, whose words are unchanged.
 */
function managedReferenceGuessNote(definition: CharacterManagedReferenceRecipe): string | null {
  if (characterManagedReferenceEngine(definition) !== "flux2-klein-base") return null;
  const label = characterManagedReferenceTargetLabel(definition);
  const from = definition.sourceRule.fullBodyAuthority === "reviewed-or-upload"
    ? "your Front Full-Body picture"
    : "the character's confirmed headshot";
  return `Drawn on this machine by FLUX.2 klein from ${from}. A generated ${label} is the model's guess at what your pictures do not show, in klein's own look: compare it with the character before you use it, and upload your own art for this position whenever you have it.`;
}

/**
 * WHICH PICTURE IMAGE 1 IS, IN WORDS (2026-09-28). The producer sees the
 * picture and its name beside the words before Generate; a klein turn binds
 * the uploaded Full Body where the identity source is a headshot, and that is
 * exactly the kind of fact that is invisible unless it is said.
 */
function imageOneLabel(view: string, provenance: string): string {
  if (view === "body") {
    return provenance === "source-upload" ? "your uploaded Full Body" : "the reviewed Full Body";
  }
  if (view === "front") return "your Front picture";
  return "the Headshot";
}

interface ManagedReferenceImageOneShown {
  readonly ref: ComfyRef;
  readonly src: string;
  readonly label: string;
  /** The candidate's hash-verified bytes; false for the file as it is now, hashed at Generate. */
  readonly verifiedSha256: string | null;
}

/** "Your words · sha256:…" or "Recipe default · sha256:…", for the facts beside a result. */
function wordsFact(evidence: Pick<CharacterManagedReferenceWordsEvidence, "promptOrigin" | "exactPromptSha256">): string {
  return `${characterManagedReferenceWordsLabel(evidence)} · sha256:${evidence.exactPromptSha256.slice(0, 12)}…`;
}

/**
 * THE WORDS AND THE PICTURE, BEFORE GENERATE (2026-09-28). The owner's klein
 * Back drew a human body with legs, because the Recipe's words asked for "the
 * whole lower body ... in a neutral upright posture" and the picture cannot
 * show a back. He asked: "then I should be able to see the prompt that is
 * default and change before I regenerate right?" This is where he does. The
 * text shown is the text bound, byte for byte: nothing trims it, nothing is
 * appended at queue time, and the server records the edit as his, beside the
 * default it replaced. The notes under the box are advice and never block.
 */
function ManagedReferenceWordsPanel({
  targetLabel,
  recipeDefault,
  recipeDefaultSha256,
  words,
  onWordsChange,
  editing,
  onEditingChange,
  disabled,
  imageOne,
  purpose,
  recipeDefaultChanged = false,
  title = "Words and picture",
}: {
  title?: string;
  targetLabel: string;
  recipeDefault: string;
  recipeDefaultSha256: string | null;
  words: string;
  onWordsChange: (words: string) => void;
  editing: boolean;
  onEditingChange: (editing: boolean) => void;
  disabled: boolean;
  imageOne?: ManagedReferenceImageOneShown | null;
  purpose: string;
  /**
   * The words shown are the artist's from an earlier candidate, written
   * against another Recipe default than today's (the description or the
   * Recipe moved since). Said, never acted on: his words stay his.
   */
  recipeDefaultChanged?: boolean;
}) {
  const edited = words !== recipeDefault;
  const problem = characterManagedReferenceWordsProblem(words);
  const advisories = characterManagedReferenceWordsAdvisories(recipeDefault, words);
  const [showingNewDefault, setShowingNewDefault] = useState(false);
  return (
    <section
      aria-label={`${title} for the ${targetLabel}`}
      className={cn(PANEL_2, "space-y-3 p-3")}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PanelTitle as="h3">{title}</PanelTitle>
        <Badge tone={edited ? "warm" : "muted"}>
          {edited ? "Edited · differs from the Recipe default" : "Recipe default"}
        </Badge>
      </div>
      {imageOne !== undefined && (
        imageOne ? (
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={imageOne.src}
              alt={`Image 1: ${imageOne.label}`}
              className="h-20 w-16 shrink-0 rounded border border-line bg-black/40 object-contain"
            />
            <div className="min-w-0">
              <div className="text-meta text-fg">Image 1 · {imageOne.label}</div>
              <div className="truncate font-mono text-3xs text-muted" title={imageOne.ref.filename}>
                {imageOne.ref.filename}
              </div>
              <div className="text-3xs text-muted">
                {imageOne.verifiedSha256
                  ? `Bound by its bytes · sha256:${imageOne.verifiedSha256.slice(0, 12)}…`
                  : "The file as it is now; Generate hashes its bytes and binds exactly those."}
              </div>
            </div>
          </div>
        ) : (
          <p className="text-meta text-muted">Image 1 is not ready: the reason is shown below.</p>
        )
      )}
      {editing ? (
        <>
          <Textarea aria-label={`Words bound to the ${targetLabel}`}
            rows={9}
            spellCheck={false}
            disabled={disabled}
            value={words}
            onChange={(event) => onWordsChange(event.target.value)}
            className="font-mono text-meta"
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="ghost" disabled={disabled || !edited} onClick={() => onWordsChange(recipeDefault)}>
              Reset to Recipe default
            </Button>
            <span className="text-3xs text-muted">
              {words.length.toLocaleString("en-US")} / {CHARACTER_MANAGED_REFERENCE_WORDS_MAX_LENGTH.toLocaleString("en-US")} characters
            </span>
            <Button size="sm" variant="subtle" className="ml-auto" onClick={() => onEditingChange(false)}>
              Done editing
            </Button>
          </div>
        </>
      ) : (
        <div className="space-y-2">
          <div
            role="document"
            aria-label={`Words bound to the ${targetLabel}`}
            className="max-h-44 overflow-y-auto whitespace-pre-wrap break-words rounded-md border border-line bg-black/25 p-2.5 font-mono text-meta leading-relaxed text-fg/90"
          >
            {words}
          </div>
          <Button size="sm" variant="subtle" disabled={disabled} onClick={() => onEditingChange(true)}>
            Edit words
          </Button>
        </div>
      )}
      {recipeDefaultChanged && edited && (
        <div className="space-y-2 rounded-md border border-warm/40 bg-warm/10 px-2.5 py-1.5 text-2xs leading-relaxed text-warm">
          <p>
            The Recipe default changed since you wrote these words (the character&rsquo;s
            description or the Recipe moved). Your words are kept exactly as you wrote them;
            Edit words, then Reset to Recipe default, takes the new one.
          </p>
          <Button size="sm" variant="ghost" onClick={() => setShowingNewDefault((shown) => !shown)}>
            {showingNewDefault ? "Hide the new Recipe default" : "Show the new Recipe default"}
          </Button>
          {showingNewDefault && (
            <div
              role="document"
              aria-label={`The new Recipe default for the ${targetLabel}`}
              className="max-h-44 overflow-y-auto whitespace-pre-wrap break-words rounded-md border border-line bg-black/25 p-2.5 font-mono text-meta leading-relaxed text-fg/90"
            >
              {recipeDefault}
            </div>
          )}
        </div>
      )}
      {problem && (
        <p role="alert" className="rounded-md border border-danger/40 bg-danger/10 px-2.5 py-1.5 text-2xs text-danger">
          {problem}
        </p>
      )}
      {advisories.length > 0 && (
        <ul className="space-y-1.5">
          {advisories.map((advisory) => (
            <li key={advisory.id} className="rounded-md border border-warm/40 bg-warm/10 px-2.5 py-1.5 text-2xs leading-relaxed text-warm">
              <span className="font-mono">{advisory.words.join(", ")}</span>: {advisory.note}
            </li>
          ))}
        </ul>
      )}
      <p className="text-3xs leading-relaxed text-muted">
        {purpose} Nothing is added to these words when the Run is queued.
        {edited && recipeDefaultSha256
          ? ` The Recipe default (sha256:${recipeDefaultSha256.slice(0, 12)}…) is recorded beside your words.`
          : ""}
      </p>
    </section>
  );
}

/**
 * The words the panel opens on: the latest candidate's own when they are the
 * artist's (even a stale one: they are still his), else the Recipe default.
 */
function managedReferenceWordsPrefill(
  candidate: { readonly recipe: { readonly promptOrigin: string }; readonly intent: { readonly exactPrompt: string } } | null,
  recipeDefault: string,
): string {
  return candidate?.recipe.promptOrigin === "artist-edited" ? candidate.intent.exactPrompt : recipeDefault;
}

/**
 * Whether the artist's words on the latest candidate were written against
 * another Recipe default than the one the server composes today (review
 * 2026-09-28): he edited the description, say, and the new sentence is not in
 * the words Generate would bind. Both digests are on record; comparing them
 * is enough, and the answer is only ever a note.
 */
function managedReferenceWordsDefaultMoved(
  candidate: { readonly recipe: { readonly promptOrigin: string }; readonly intent: { readonly recipeDefaultPromptSha256?: string } } | null,
  recipeDefaultSha256: string | null | undefined,
): boolean {
  const written = candidate?.recipe.promptOrigin === "artist-edited"
    ? candidate.intent.recipeDefaultPromptSha256 ?? null
    : null;
  return !!written && !!recipeDefaultSha256 && written !== recipeDefaultSha256;
}

/**
 * THE WORDS SURVIVE A STRAY KEY (review 2026-09-28). An edit lives only on
 * this screen until Generate (Easy) or Prepare (Advanced) sends it, and one
 * Escape, one click on the backdrop or the close button used to throw away a
 * careful edit of a prompt thousands of characters long, silently: on reopen
 * the words were the Recipe default again. While the words on screen differ
 * from the ones the panel opened on, every close asks first.
 */
function UnsentWordsCloseConfirm({
  targetLabel,
  sentBy,
  onKeepEditing,
  onDiscard,
}: {
  targetLabel: string;
  sentBy: string;
  onKeepEditing: () => void;
  onDiscard: () => void;
}) {
  return (
    <div
      role="alertdialog"
      aria-label={`Discard your edited words for the ${targetLabel}?`}
      className="sticky top-0 z-30 flex flex-wrap items-center gap-2 border-b border-warm/50 bg-panel px-4 py-3 text-meta text-warm shadow-[0_8px_24px_rgba(0,0,0,0.45)]"
    >
      <p className="min-w-52 flex-1 leading-relaxed">
        Discard your edited words? They exist only on this screen until {sentBy} sends them;
        closing now throws them away.
      </p>
      <Button size="sm" variant="primary" autoFocus onClick={onKeepEditing}>
        Keep editing
      </Button>
      <Button size="sm" variant="danger" onClick={onDiscard}>
        Discard words and close
      </Button>
    </div>
  );
}

interface CharacterSideProfileWorkbenchProps {
  character: Character;
  mode?: CharacterStudioMode;
  onClose: () => void;
  onCharacterAdopted: (character: Character) => void;
}

interface CharacterManagedReferenceRunAdmissionResponse {
  readonly runId: string;
  readonly status: "admitting" | "queued" | "claimed" | "running";
  readonly receiptPath: string;
}

export interface CharacterManagedReferenceWorkbenchAdapter<
  TDefinition extends CharacterManagedReferenceRecipe,
> {
  readonly definition: TDefinition;
  readonly getProjection: (
    characterId: string,
  ) => Promise<CharacterManagedReferenceProjection<TDefinition>>;
  readonly issueCandidate: (
    characterId: string,
    // `exactPrompt` only on a lane that takes the artist's words, and only when he edited them.
    request?: { readonly seed?: "another" | number; readonly exactPrompt?: string },
  ) => Promise<CharacterManagedReferenceProjection<TDefinition>>;
  readonly acceptCandidate: (
    characterId: string,
    candidate: CharacterManagedReferenceCandidate<TDefinition>,
  ) => Promise<CharacterManagedReferenceProjection<TDefinition>>;
  readonly runCandidate: (
    characterId: string,
    candidate: CharacterManagedReferenceCandidate<TDefinition>,
    acceptance: CharacterManagedReferenceCandidateAcceptance<TDefinition>,
  ) => Promise<CharacterManagedReferenceRunAdmissionResponse>;
  readonly getRunOutput: (
    characterId: string,
    candidateId: string,
    runId: string,
  ) => Promise<CharacterManagedReferenceRunOutputProjection<TDefinition>>;
  readonly candidateMediaUrl: (
    characterId: string,
    candidateId: string,
    role: "source" | "supporting" | "target",
    supportingIndex?: number,
  ) => string;
  readonly reviewRun?: (input: {
    readonly output: CharacterManagedReferenceRunOutputProjection<TDefinition>;
    readonly reviewerId: string;
    readonly answers: CharacterManagedReferenceReviewAnswers<TDefinition>;
    readonly note: string | null;
  }) => Promise<Readonly<{
    projection: CharacterManagedReferenceRunOutputProjection<TDefinition>;
  }>>;
  readonly adoptRun?: (input: {
    readonly candidate: CharacterManagedReferenceCandidate<TDefinition>;
    readonly output: CharacterManagedReferenceRunOutputProjection<TDefinition>;
    readonly adopterId: string;
  }) => Promise<Readonly<{ character: Character }>>;
}

const SIDE_MANAGED_REFERENCE_WORKBENCH_ADAPTER = {
  definition: CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
  getProjection: getCharacterSideProfileProjection,
  issueCandidate: issueCharacterSideProfileCandidate,
  acceptCandidate: acceptCharacterSideProfileCandidate,
  runCandidate: runCharacterSideProfileCandidate,
  getRunOutput: getCharacterSideProfileRunOutput,
  candidateMediaUrl: characterSideProfileCandidateMediaUrl,
  reviewRun: reviewCharacterSideProfileRun,
  adoptRun: adoptCharacterSideProfileRun,
} satisfies CharacterManagedReferenceWorkbenchAdapter<
  typeof CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE
>;

/**
 * Guarded lifecycle for one bounded Side-profile Recipe Candidate.
 * Candidate issue, acceptance, Run, Human Review, and adoption are explicit,
 * separate producer actions. Mounting and polling never queue GPU work.
 */
export function CharacterSideProfileWorkbench({
  character,
  mode = "advanced",
  onClose,
  onCharacterAdopted,
}: CharacterSideProfileWorkbenchProps) {
  return (
    <CharacterManagedReferenceWorkbench
      adapter={SIDE_MANAGED_REFERENCE_WORKBENCH_ADAPTER}
      character={character}
      mode={mode}
      onClose={onClose}
      onCharacterAdopted={onCharacterAdopted}
    />
  );
}

/**
 * Registered turnaround/reference targets share one client lifecycle. The
 * immutable Recipe remains the only per-target input; URLs, proof builders,
 * review, and adoption stay generic and receipt-bound.
 */
export function RegisteredCharacterManagedReferenceWorkbench<
  TDefinition extends CharacterManagedReferenceRecipe,
>({
  definition,
  character,
  mode = "advanced",
  onClose,
  onCharacterAdopted,
}: CharacterSideProfileWorkbenchProps & { definition: TDefinition }) {
  const adapter = useMemo<CharacterManagedReferenceWorkbenchAdapter<TDefinition>>(
    () => ({
      definition,
      getProjection: (characterId) =>
        getRegisteredCharacterManagedReferenceProjection(
          definition,
          characterId,
        ),
      issueCandidate: (characterId, request) =>
        issueRegisteredCharacterManagedReferenceCandidate(
          definition,
          characterId,
          request,
        ),
      acceptCandidate: (characterId, candidate) =>
        acceptRegisteredCharacterManagedReferenceCandidate(
          definition,
          characterId,
          candidate,
        ),
      runCandidate: (characterId, candidate, acceptance) =>
        runRegisteredCharacterManagedReferenceCandidate(
          definition,
          characterId,
          candidate,
          acceptance,
        ),
      getRunOutput: (characterId, candidateId, runId) =>
        getRegisteredCharacterManagedReferenceRunOutput(
          definition,
          characterId,
          candidateId,
          runId,
        ),
      candidateMediaUrl: (characterId, candidateId, role, supportingIndex) =>
        registeredCharacterManagedReferenceCandidateMediaUrl(
          definition,
          characterId,
          candidateId,
          role,
          supportingIndex,
        ),
      reviewRun: (input) =>
        reviewRegisteredCharacterManagedReferenceRun(definition, input),
      adoptRun: (input) =>
        adoptRegisteredCharacterManagedReferenceRun(definition, input),
    }),
    [definition],
  );

  return (
    <CharacterManagedReferenceWorkbench
      adapter={adapter}
      character={character}
      mode={mode}
      onClose={onClose}
      onCharacterAdopted={onCharacterAdopted}
    />
  );
}

/**
 * One closed-Recipe managed-reference workbench. Each target provides a
 * typed adapters; lifecycle orchestration and producer safeguards live here.
 */
export function CharacterManagedReferenceWorkbench<
  TDefinition extends CharacterManagedReferenceRecipe,
>(props: CharacterSideProfileWorkbenchProps & {
  adapter: CharacterManagedReferenceWorkbenchAdapter<TDefinition>;
}) {
  return props.mode === "easy"
    ? <EasyCharacterManagedReferenceWorkbench {...props} />
    : <AdvancedCharacterManagedReferenceWorkbench {...props} />;
}

/**
 * Easy mode compresses candidate issue, exact-input acceptance, and guarded Run
 * admission into one explicit Generate action. The output still waits for the
 * producer to click Use new; that click records the existing immutable Human
 * Review and adoption commands rather than creating a second lifecycle.
 */
/**
 * What a RESTORED Run is already known to be doing, before the first poll.
 *
 * On reopen the projection already carries the durable Run's status, and the
 * workbench threw it away: `runPhase` stayed null until the first poll returned,
 * and the progress label's fallback branch is "Waiting for GPU...". So a Run
 * that finished hours ago announced itself as queued for a GPU, under a header
 * reading "Regenerate", beside a Generate button.
 *
 * A producer who closed the dialog without reviewing reopened it, read that, and
 * concluded their un-reviewed result was gone and had to be generated again --
 * which is the one thing the durable Run exists to make unnecessary, and the
 * header two lines up promises: "This durable Run continues if you close the
 * window. Reopen Regenerate to reconnect."
 *
 * Nothing was ever lost: the candidate, the succeeded Run and both comparison
 * images all resolve. Only the label was wrong, and it was wrong in the exact
 * direction that costs a GPU render.
 */
function restoredRunPhase(
  status: CharacterManagedReferenceRunStatus | null | undefined,
): RenderPhase | null {
  switch (status) {
    case "succeeded":
      return "completed";
    case "running":
      return "rendering";
    case "admitting":
    case "queued":
    case "claimed":
      return "queued";
    case "failed":
    case "stopped":
      return "failed";
    default:
      return null;
  }
}

function EasyCharacterManagedReferenceWorkbench<
  TDefinition extends CharacterManagedReferenceRecipe,
>({
  adapter,
  character,
  onClose,
  onCharacterAdopted,
}: CharacterSideProfileWorkbenchProps & {
  adapter: CharacterManagedReferenceWorkbenchAdapter<TDefinition>;
}) {
  const [projection, setProjection] =
    useState<CharacterManagedReferenceProjection<TDefinition> | null>(null);
  const [runId, setRunId] = useState<string | null>(null);
  const [runPhase, setRunPhase] = useState<RenderPhase | null>(null);
  const [output, setOutput] =
    useState<CharacterManagedReferenceRunOutputProjection<TDefinition> | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<"generate" | "use" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [connectionNotice, setConnectionNotice] = useState<string | null>(null);
  // Bumped to ask the status poll again for the same Run (a click that finds the Run still live).
  const [pollNonce, setPollNonce] = useState(0);
  const definition = adapter.definition;
  const targetLabel = characterManagedReferenceTargetLabel(definition);
  const candidate = projection?.candidate ?? null;
  const currentReference = character.views?.[definition.targetView] ?? null;
  const currentLiveSrc = currentReference ? viewUrl(currentReference) : null;
  /*
   * THE WORDS (2026-09-28), on a lane that takes the artist's (the klein set).
   * Prefilled from the latest candidate when it carries his edit, even a stale
   * one (they are still his words), else from the default the server composes.
   * Unedited, every request below is byte for byte what it was before.
   */
  const wordsEditable = characterManagedReferenceWordsEditable(definition);
  const [wordsDraft, setWordsDraft] = useState<string | null>(null);
  const [wordsEditing, setWordsEditing] = useState(false);
  const [confirmingClose, setConfirmingClose] = useState(false);
  const recipeDefault = projection?.words?.recipeDefault.exactPrompt
    ?? composeCharacterManagedReferencePrompt(definition, character.description ?? null);
  const wordsPrefill = managedReferenceWordsPrefill(candidate, recipeDefault);
  const words = wordsDraft ?? wordsPrefill;
  const wordsEdited = wordsEditable && words !== recipeDefault;
  const wordsProblem = wordsEditable ? characterManagedReferenceWordsProblem(words) : null;
  // An edit nothing has sent yet: every close asks before it is thrown away.
  const wordsUnsent = wordsEditable && wordsDraft !== null && wordsDraft !== wordsPrefill;
  // In the comparison: the words on screen are not the ones that drew the result on show.
  const wordsDifferFromDrawn = wordsEditable && !!candidate && words !== candidate.intent.exactPrompt;
  const recipeDefaultMoved = wordsEditable
    && managedReferenceWordsDefaultMoved(candidate, projection?.words?.recipeDefault.exactPromptSha256);
  function requestClose(): void {
    if (busy) return;
    if (wordsUnsent) {
      setConfirmingClose(true);
      return;
    }
    onClose();
  }
  const imageOnePreview = wordsEditable
    ? characterManagedReferenceImageOnePreview(definition, character)
    : null;
  // The picture the next issue binds: the current candidate's own verified bytes, else the file the resolver names.
  const imageOneShown: ManagedReferenceImageOneShown | null = !wordsEditable
    ? null
    : candidate && projection?.state !== "stale"
      ? {
          ref: candidate.sourceArtifact.ref,
          src: adapter.candidateMediaUrl(character.id, candidate.id, "source"),
          label: imageOneLabel(candidate.sourceArtifact.selectedFrom.view, candidate.sourceArtifact.provenance),
          verifiedSha256: candidate.sourceArtifact.artifactSha256,
        }
      : imageOnePreview
        ? {
            ref: imageOnePreview.ref,
            src: viewUrl(imageOnePreview.ref),
            label: imageOneLabel(imageOnePreview.view, imageOnePreview.provenance),
            verifiedSha256: null,
          }
        : null;
  const adoptedWords = projection?.words?.adopted
    && projection.words.adopted.candidateId === character.viewProvenance?.[definition.targetView]?.candidateId
    ? projection.words.adopted
    : null;
  const currentReferenceFacts = currentReference ? (
    <CharacterReferenceFacts
      source={currentReference.filename.startsWith("upload-")
        ? "uploaded image"
        : "generated artifact"}
      provenance={character.viewProvenance?.[definition.targetView]}
      recipe={definition}
      words={adoptedWords ? wordsFact(adoptedWords) : null}
    />
  ) : null;
  const wordsPanel = (purpose: string) => wordsEditable ? (
    <ManagedReferenceWordsPanel
      targetLabel={targetLabel}
      recipeDefault={recipeDefault}
      recipeDefaultSha256={projection?.words?.recipeDefault.exactPromptSha256 ?? null}
      words={words}
      onWordsChange={setWordsDraft}
      editing={wordsEditing}
      onEditingChange={setWordsEditing}
      disabled={!!busy}
      imageOne={imageOneShown}
      purpose={purpose}
      recipeDefaultChanged={recipeDefaultMoved}
    />
  ) : null;
  const currentComparisonSrc = candidate?.targetSlot.state === "present"
    ? adapter.candidateMediaUrl(
        character.id,
        candidate.id,
        "target",
      )
    : currentLiveSrc;
  const baselineTarget =
    definition.targetView === "headshot" || definition.targetView === "body";
  // A lane this machine cannot run offers no Generate: the reason stands in its place (2026-09-28).
  const unavailableHere = !!projection && !projection.execution.available && !projection.run;
  const runSummary = projection?.run?.id === runId ? projection.run : null;
  const running = !!runId && !output && !error;
  const live = useEasyRunTelemetry(runId, running);

  useEffect(() => {
    let current = true;
    let retryTimer: number | null = null;
    setLoading(true);
    setError(null);
    setConnectionNotice(null);
    async function reconnect(): Promise<void> {
      try {
        const next = await adapter.getProjection(character.id);
        if (!current) return;
        setProjection(next);
        const provenance = character.viewProvenance?.[definition.targetView];
        const alreadyCurrent = !!next.run
          && provenance?.runId === next.run.id
          && provenance.candidateId === next.candidate?.id;
        setRunId(alreadyCurrent ? null : next.run?.id ?? null);
        // Seed the phase from what the projection already knows, so a restored
        // Run never claims to be waiting for a GPU it finished with.
        setRunPhase(alreadyCurrent ? null : restoredRunPhase(next.run?.status));
        setConnectionNotice(null);
        setLoading(false);
      } catch (caught) {
        if (!current) return;
        if (isTransientFetchFailure(caught)) {
          setConnectionNotice("Connection interrupted. Reconnecting to the durable Run…");
          retryTimer = window.setTimeout(() => void reconnect(), 2_500);
          return;
        }
        setError(caught instanceof Error ? caught.message : `Could not prepare ${targetLabel}.`);
        setLoading(false);
      }
    }
    void reconnect();
    return () => {
      current = false;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
    };
  }, [adapter, character.id, character.updatedAt, definition.targetView, targetLabel]);

  const candidateId = candidate?.id ?? null;
  useEffect(() => {
    if (!runId || !candidateId) return;
    let current = true;
    let timer: number | null = null;
    async function poll(): Promise<void> {
      try {
        const status = await getRenderStatusRaw(runId!);
        if (!current) return;
        setRunPhase(status.phase);
        setConnectionNotice(null);
        if (status.phase === "completed") {
          try {
            setOutput(await adapter.getRunOutput(character.id, candidateId!, runId!));
            setConnectionNotice(null);
            return;
          } catch (caught) {
            if (!current) return;
            if (!isTransientFetchFailure(caught)) throw caught;
            setConnectionNotice(
              "Generation completed. Reconnecting to load the receipted result…",
            );
            timer = window.setTimeout(() => void poll(), 2_500);
            return;
          }
        }
        if (status.phase === "failed" || status.phase === "unknown") {
          setError(status.error ?? `${targetLabel} generation failed.`);
          return;
        }
        timer = window.setTimeout(() => void poll(), 2_500);
      } catch (caught) {
        if (!current) return;
        if (isTransientFetchFailure(caught)) {
          setConnectionNotice("Connection interrupted. The Run is still durable; reconnecting…");
          timer = window.setTimeout(() => void poll(), 2_500);
          return;
        }
        setError(caught instanceof Error ? caught.message : `Could not read ${targetLabel} generation.`);
      }
    }
    void poll();
    return () => {
      current = false;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [adapter, candidateId, character.id, pollNonce, runId, targetLabel]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape" || busy) return;
      // With the question on screen, Escape answers it the safe way: keep the words.
      if (confirmingClose) setConfirmingClose(false);
      else if (wordsUnsent) setConfirmingClose(true);
      else onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [busy, confirmingClose, onClose, wordsUnsent]);

  /**
   * `forceNew` discards a waiting result and issues a fresh candidate.
   *
   * Two problems, one root. Reconnecting to a succeeded, un-adopted Run is
   * right -- it is what stops a producer re-rendering work they already have --
   * but it was UNCONDITIONAL, and its branch sits above the staleness branch, so
   * the staleness branch was unreachable. A producer who changed the inputs
   * (rebound the identity source, replaced the Full Body) got the old result
   * back every single time, from a candidate issued against images that no
   * longer exist. The owner: "i am trying to generate a new side image for
   * Bandwidth and the old one that isnt good that was regenerate keeps popping
   * up. I should have anbother button here for try again".
   *
   * So the reconnect now yields when the projection reports `stale`, which is
   * the projection's own answer to "were these inputs replaced" -- and there is
   * an explicit control, because the automatic behaviour being right is not the
   * same as the producer being able to say what they want.
   *
   * This is NOT a retry. The Recipe is a fixed prompt on a fixed seed, so a new
   * candidate over UNCHANGED inputs reproduces the same bytes; the panel says so
   * and that stays true. What makes a new candidate meaningful is changed
   * inputs, which is exactly the case that was unreachable.
   */
  async function generate(forceNew = false): Promise<void> {
    setBusy("generate");
    setError(null);
    setConnectionNotice(null);
    // What is on screen when the producer clicks: these words and this Image 1 are the ones accepted, or nothing is.
    const shownWords = words;
    const shownImageOne = imageOneShown?.ref ?? null;
    const withWords = <T extends { readonly seed?: "another" | number } | undefined>(request: T) =>
      wordsEdited ? { ...(request ?? {}), exactPrompt: shownWords } : request;
    setWordsEditing(false);
    setConfirmingClose(false);
    try {
      if (wordsProblem) throw new Error(wordsProblem);
      /*
       * READ THE LEDGER AT THE CLICK (owner, 2026-09-28: "I have to refresh the
       * browser for the button to work and then I have to reedit the words").
       * This used the projection the dialog already held, and the dialog last
       * read it when the previous draw was admitted, when its Run said
       * "queued". Once that draw had finished and was on screen, the next click
       * still saw "queued", took the reconnect branch below and did nothing; a
       * browser refresh read the ledger again and threw the edit away. What to
       * do is decided on the ledger's answer now, never on a remembered one.
       */
      let next = await adapter.getProjection(character.id);
      /*
       * ASK BEFORE ANYTHING IS WRITTEN (2026-09-28). This used to issue and
       * accept a candidate and only then read `execution.available`, so on the
       * DGX Spark the owner's "Generate the 2 missing" left an accepted Qwen
       * candidate the machine would never run. A lane this machine cannot run
       * is said here, with its reason, and nothing is issued.
       */
      if (!next.execution.available && !next.run) {
        setProjection(next);
        throw new Error(next.execution.reason);
      }
      const provenance = character.viewProvenance?.[definition.targetView];
      const runAlreadyCurrent = !!next.run
        && provenance?.runId === next.run.id
        && provenance.candidateId === next.candidate?.id;
      if (next.run && ["admitting", "queued", "claimed", "running"].includes(next.run.status)) {
        setProjection(next);
        // The result on screen is this Run's own and its row is not closed yet: say so, never a silent click.
        if (output?.runId === next.run.id) {
          throw new Error(`The last ${targetLabel} draw is still being recorded, so nothing new was issued. Click again in a moment; your words are kept.`);
        }
        /*
         * Watch it again, explicitly (review 2026-09-28): after a Run the poll
         * had already given up on (a held Run reports "unknown"), setting the
         * same id changed nothing, the poll never restarted, and the dialog sat
         * on a spinner with no Generate until it was closed.
         */
        setRunId(next.run.id);
        setRunPhase(restoredRunPhase(next.run.status));
        setPollNonce((value) => value + 1);
        return;
      }
      // A candidate carrying other words than the ones on screen is not the one the producer is asking for.
      const candidateWordsMatch = !wordsEditable || next.candidate?.intent.exactPrompt === shownWords;
      if (runAlreadyCurrent || forceNew) {
        /*
         * ANOTHER SEED (2026-09-05). Over unchanged inputs the fixed seed
         * returns the same bytes, and "Discard · generate a new one" was a
         * dead end: the owner, on a Side that turned only the head, "there is
         * no way to reject this and try again". A discard over unchanged
         * inputs now asks the lane for another recorded seed; over changed
         * inputs the Recipe's own seed already gives a new picture. The
         * artist's words ride along (2026-09-28): another draw of HIS words.
         */
        next = await adapter.issueCandidate(
          character.id,
          withWords(forceNew && next.state !== "stale"
            ? { seed: "another" }
            : characterManagedReferenceFirstIssueRequest(definition, character)),
        );
        setProjection(next);
        setOutput(null);
        setRunId(null);
      } else if (
        next.run?.status === "succeeded"
        && !runAlreadyCurrent
        // A stale candidate was issued against inputs that have since been
        // replaced, so its result is a comparison against an image the producer
        // no longer has. Reconnecting to it is how the old one "keeps popping
        // up"; falling through re-issues against what is actually bound now.
        && next.state !== "stale"
        && candidateWordsMatch
      ) {
        setProjection(next);
        setRunId(next.run.id);
        return;
      } else if (
        next.state === "ready"
        || next.state === "stale"
        || ((next.state === "candidate" || next.state === "accepted") && !candidateWordsMatch)
      ) {
        // A turn drawn from the body draws its seed (the fixed seed copied the
        // pose); everything else keeps the Recipe's seed.
        next = await adapter.issueCandidate(
          character.id,
          withWords(characterManagedReferenceFirstIssueRequest(definition, character)),
        );
        setProjection(next);
        setOutput(null);
        setRunId(null);
      }
      if (next.state === "candidate" && next.candidate && !next.acceptance) {
        /*
         * ACCEPT ONLY WHAT WAS SHOWN (2026-09-28). The words and the Image 1
         * on screen are what the producer is saying yes to. A candidate that
         * carries anything else (a description edited in another tab, a body
         * replaced since the panel was drawn) is left unaccepted, with the
         * new facts now on screen for a second look.
         */
        if (wordsEditable && next.candidate.intent.exactPrompt !== shownWords) {
          throw new Error(`The ${targetLabel} candidate carries words other than the ones shown here, so nothing was accepted. Read the words above and Generate again.`);
        }
        if (wordsEditable && shownImageOne && !sameComfyRef(next.candidate.sourceArtifact.ref, shownImageOne)) {
          throw new Error(`The ${targetLabel} candidate binds another Image 1 than the one shown here (${next.candidate.sourceArtifact.ref.filename}), so nothing was accepted. Check the picture above and Generate again.`);
        }
        next = await adapter.acceptCandidate(character.id, next.candidate);
        setProjection(next);
      }
      if (next.state !== "accepted" || !next.candidate || !next.acceptance) {
        throw new Error(next.reason ?? `${targetLabel} is not ready to generate.`);
      }
      if (!next.execution.available || next.execution.operationalStatus !== "sovereign") {
        throw new Error(next.execution.reason);
      }
      const admitted = await adapter.runCandidate(
        character.id,
        next.candidate,
        next.acceptance,
      );
      setOutput(null);
      setProjection(next);
      setRunId(admitted.runId);
      setRunPhase(admitted.status === "running" ? "rendering" : "queued");
      try {
        const refreshed = await adapter.getProjection(character.id);
        setProjection(refreshed);
      } catch (caught) {
        if (isTransientFetchFailure(caught)) {
          setConnectionNotice("Run admitted. Reconnecting to its durable status…");
        } else {
          throw caught;
        }
      }
    } catch (caught) {
      if (isTransientFetchFailure(caught)) {
        setConnectionNotice("Connection interrupted. Checking whether the Run was admitted…");
        try {
          const recovered = await adapter.getProjection(character.id);
          setProjection(recovered);
          setOutput(null);
          setError(null);
          setRunId(recovered.run?.id ?? null);
          setConnectionNotice(
            recovered.run
              ? "Reconnected to the durable Run. It was not lost or submitted twice."
              : "No Run is confirmed yet. The prepared candidate is preserved; use Resume generation when ready.",
          );
        } catch {
          setError(null);
          setConnectionNotice(
            "Connection is still unavailable. Close this window and reopen Regenerate to reconnect; do not submit a duplicate Run.",
          );
        }
      } else {
        setError(caught instanceof Error ? caught.message : `Could not generate ${targetLabel}.`);
      }
    } finally {
      setBusy(null);
    }
  }

  async function useOutput(): Promise<void> {
    if (!candidate || !output || !adapter.reviewRun || !adapter.adoptRun) return;
    setBusy("use");
    setError(null);
    try {
      let reviewed = output;
      if (!reviewed.review) {
        const answers = Object.fromEntries(
          definition.review.questions.map((question) => [question.id, "yes"]),
        ) as CharacterManagedReferenceReviewAnswers<TDefinition>;
        reviewed = (await adapter.reviewRun({
          output: reviewed,
          reviewerId: "character-studio-easy-mode",
          answers,
          note: "Producer approved this output with the Easy mode comparison and Use new action.",
        })).projection;
      }
      if (
        reviewed.review?.verdict !== "pass" ||
        reviewed.review.disposition !== "approved"
      ) {
        throw new Error(`${targetLabel} is not approved for use.`);
      }
      const adopted = await adapter.adoptRun({
        candidate,
        output: reviewed,
        adopterId: "character-studio-easy-mode",
      });
      onCharacterAdopted(adopted.character);
      onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : `Could not adopt the new ${targetLabel}.`);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Portal>
      <div
        className="fixed inset-0 z-50 grid place-items-center bg-black/85 p-3 sm:p-5"
        onClick={requestClose}
        role="presentation"
      >
        <section
          role="dialog"
          aria-modal="true"
          aria-labelledby="easy-managed-reference-title"
          className={cn(OVERLAY, "max-h-[calc(100vh-1.5rem)] w-full max-w-4xl overflow-y-auto")}
          onClick={(event) => event.stopPropagation()}
        >
          {confirmingClose && wordsUnsent && (
            <UnsentWordsCloseConfirm
              targetLabel={targetLabel}
              sentBy="Generate"
              onKeepEditing={() => setConfirmingClose(false)}
              onDiscard={() => {
                setConfirmingClose(false);
                setWordsDraft(null);
                setWordsEditing(false);
                onClose();
              }}
            />
          )}
          <header className="flex items-start justify-between gap-3 border-b border-line px-4 py-3">
            <div>
              <Badge tone="accent">Easy</Badge>
              <Heading id="easy-managed-reference-title" as="h2" className="mt-1">
                {output
                  ? `Compare ${targetLabel}`
                  : runPhase === "completed"
                    ? `Reopening your ${targetLabel} result`
                    : currentLiveSrc
                      ? `Regenerate ${targetLabel}`
                      : `Generate ${targetLabel}`}
              </Heading>
              <p className="mt-1 text-meta text-muted">
                {output
                  ? "The current reference is unchanged until you explicitly use the new result."
                  : runPhase === "completed"
                    ? "You closed this without reviewing it. Nothing was lost and nothing was rendered again — loading the result back."
                  : running
                    ? "This durable Run continues if you close the window. Reopen Regenerate to reconnect."
                  : currentLiveSrc
                    ? "Review the current reference, then generate one new option."
                    : "Uses the confirmed baselines and the tested Recipe defaults."}
              </p>
              {!output && managedReferenceGuessNote(definition) && (
                <p className="mt-1 max-w-xl text-2xs leading-relaxed text-warm">
                  {managedReferenceGuessNote(definition)}
                </p>
              )}
            </div>
            <button type="button" onClick={requestClose} disabled={!!busy} className="focusable rounded px-2 py-1 text-muted hover:text-fg disabled:opacity-50">✕</button>
          </header>

          <div className="p-4">
            {(loading || running) && (
              currentLiveSrc ? (
                <div className="space-y-3">
                  <EasyCurrentReferencePreview
                    src={currentLiveSrc}
                    targetLabel={targetLabel}
                    /*
                      The last branch used to be an unconditional "Waiting for
                      GPU...", which is a claim this component cannot support
                      when it has not polled yet. It is only true for a phase
                      that is actually queued.
                    */
                    progressLabel={loading
                      ? "Preparing…"
                      : runPhase === "rendering"
                        ? "Generating replacement…"
                        : runPhase === "completed"
                          ? "Loading your earlier result…"
                          : runPhase === "queued"
                            ? "Waiting for GPU…"
                        : "Reconnecting to the Run…"}
                    progressDetails={running ? (
                      <EasyRunTelemetry
                        live={live}
                        runId={runId!}
                        runPhase={runPhase}
                        runSummary={runSummary}
                        seed={candidate?.intent.seed ?? definition.seed}
                      />
                    ) : null}
                  />
                  {currentReferenceFacts}
                </div>
              ) : (
                <div className="grid min-h-72 place-items-center rounded-lg border border-line bg-black/30 p-6 text-sm text-accent">
                  {running ? (
                    <EasyRunTelemetry
                      live={live}
                      runId={runId!}
                      runPhase={runPhase}
                      runSummary={runSummary}
                      seed={candidate?.intent.seed ?? definition.seed}
                    />
                  ) : (
                    <span className="flex items-center gap-2"><Spinner /> Preparing…</span>
                  )}
                </div>
              )
            )}
            {!loading && !running && output && (
              <div className="space-y-3">
                {currentComparisonSrc ? (
                  <EasyCharacterReferenceComparison
                    currentSrc={currentComparisonSrc}
                    newSrc={output.output.href}
                    targetLabel={targetLabel}
                  />
                ) : (
                  <div className="relative h-[min(62vh,640px)] min-h-72 overflow-hidden rounded-lg border border-line bg-black/40">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={output.output.href} alt={`Generated ${targetLabel}`} className="h-full w-full object-contain" />
                    <Badge tone="accent" className="absolute left-3 top-3">New</Badge>
                  </div>
                )}
                {currentReferenceFacts}
                <EasyGenerationEvidence
                  candidateId={candidate?.id ?? null}
                  candidateSha256={candidate?.candidateSha256 ?? null}
                  currentSha256={candidate?.targetSlot.state === "present"
                    ? candidate.targetSlot.artifactSha256
                    : null}
                  issuedAt={candidate?.issuedAt ?? null}
                  outputSha256={output.output.contentSha256}
                  recipe={`${definition.recipe.id}@${candidate?.recipe.version ?? definition.recipe.version}`}
                  runId={output.runId}
                  seed={candidate?.intent.seed ?? definition.seed}
                  recipeSeed={definition.seed}
                  canvas={(candidate ? characterManagedReferenceRecipeForIdentity(candidate.recipe)?.canvas : definition.canvas) ?? null}
                  words={wordsEditable && candidate ? characterManagedReferenceWordsEvidence(candidate) : null}
                />
                {wordsPanel(wordsDifferFromDrawn
                  ? "Generate with these words binds exactly these words and this picture, on another recorded seed."
                  : "Discard · generate a new one binds exactly these words and this picture.")}
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="ghost" disabled={!!busy} onClick={requestClose}>
                    {currentComparisonSrc ? "Keep current" : "Not yet"}
                  </Button>
                  {/*
                    THE THIRD ANSWER. "Keep current" and "Use new" both assume
                    this result is the one being decided about, and a producer
                    who has since replaced the identity source or the Full Body
                    wants neither -- they want this one gone and a new one made.
                    Without it, a waiting result could only be adopted or left to
                    reappear on the next open.

                    THE EDIT DECIDES WHICH ANSWER LEADS (review 2026-09-28). With
                    the words on screen changed from the ones that drew this
                    result, "Use new" would adopt a picture those words never
                    made, and the edit would vanish with the dialog. So the draw
                    that binds the edit becomes the primary action and says so,
                    and "Use new" says what it would adopt.
                  */}
                  <Button
                    variant={wordsDifferFromDrawn ? "primary" : "subtle"}
                    disabled={!!busy || !!wordsProblem}
                    onClick={() => void generate(true)}
                    title={wordsDifferFromDrawn
                      ? "A new candidate with the words on screen, on another recorded seed. This result is left unadopted."
                      : projection?.state === "stale"
                        ? "The inputs changed since this was made, so a new one will differ."
                        : "Same inputs, another recorded seed: a different draw of the same Recipe, replayable by its candidate."}
                  >
                    {busy === "generate" ? <Spinner /> : null} {wordsDifferFromDrawn ? "↻ Generate with these words (new draw)" : "↻ Discard · generate a new one"}
                  </Button>
                  {wordsDifferFromDrawn && (
                    <span className="ml-auto max-w-xs text-right text-2xs leading-relaxed text-warm">
                      {`Use new adopts the image drawn with ${candidate?.recipe.promptOrigin === "artist-edited" ? "your earlier words" : "the Recipe default words"}; your edit is not applied.`}
                    </span>
                  )}
                  <Button className={wordsDifferFromDrawn ? undefined : "ml-auto"} variant={wordsDifferFromDrawn ? "subtle" : "primary"} disabled={!!busy} onClick={() => void useOutput()}>
                    {busy === "use" ? <Spinner /> : null} {baselineTarget ? "Use new baseline" : "Use new"}
                  </Button>
                </div>
                {projection?.state === "stale" && (
                  /*
                    Say WHY a new one is worth spending, since the notice below
                    otherwise tells the producer there is no point regenerating.
                    Both are true; which one applies depends on this flag, and
                    only the app can see it.
                  */
                  <p className="rounded-md border border-accent/40 bg-accent/10 px-3 py-2 text-2xs leading-relaxed text-accent">
                    This result was made before you changed this character&rsquo;s references, so it
                    was built from images that are no longer bound. Generating a new one will look
                    different, and will use what is bound now.
                  </p>
                )}
                <p className="text-2xs leading-relaxed text-muted">
                  {currentComparisonSrc
                    ? "Keep current makes no change. Use new archives the current reference before adopting the new image."
                    : "Nothing is added to the reference pack until you use this image."}
                </p>
                {/*
                  This used to stop at "will not spend GPU time repeating it with
                  unchanged inputs" — true, and a dead end. The Recipe is a fixed
                  prompt on a fixed seed, so re-running unchanged reproduces the
                  same bytes; there is nothing a Retry button could do. Observed
                  2026-08-19: a producer ran the same Recipe three times looking
                  for a different result and got the identical wrong image each
                  time, because the input that was wrong was never named here.
                  So the message now says which inputs exist to change.
                */}
                <p className={cn(panelSurface(2, projection?.state === "stale" ? "default" : "warm"), "px-3 py-2 text-2xs leading-relaxed", projection?.state === "stale" ? "text-muted" : "text-warm")}>
                  This Recipe is a fixed prompt on a fixed seed, so running it again
                  with the same inputs and the same seed returns this same image.{" "}
                  {wordsDifferFromDrawn ? "Generate with these words" : "Discard"} above asks for
                  another recorded seed, a different draw that replays exactly. Or change an
                  input: rebind the identity source
                  {definition.supportingSourceRules?.length
                    ? ", replace the Full Body this view copies wardrobe from,"
                    : ""}
                  {wordsEditable ? ", edit the words above," : ""}{" "}
                  or upload this position directly instead of generating it.
                </p>
              </div>
            )}
            {/*
              A candidate issued under a RETIRED version of this Recipe stays on
              the table (2026-09-05): Side went v4 -> v5 eight minutes after the
              owner's candidate rendered, the tile blanked, and this dialog asked
              for a new one as if nothing existed. Since registry 15 (2026-09-05
              evening) a FINISHED result is promoted onto the table and reviewed
              and adopted under its own version, so this block shows only a
              retired candidate that is NOT the one on the table (never run, a
              failed Run, no render, a two-input version), with the reason.
            */}
            {!loading && !running && !output && projection?.retired
              && projection.retired.candidateId !== projection.candidate?.id && (
              <div className="mb-3 space-y-2 rounded-lg border border-warm/40 bg-warm/5 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="warm">Retired Recipe</Badge>
                  <span className="text-meta text-fg">
                    Your last {targetLabel} candidate, {definition.recipe.id}@{projection.retired.recipeVersion}
                  </span>
                </div>
                {projection.retired.outputHref ? (
                  <div className="relative h-[min(50vh,520px)] min-h-56 overflow-hidden rounded-lg border border-line bg-black/40">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={projection.retired.outputHref}
                      alt={`${targetLabel} rendered under ${definition.recipe.id}@${projection.retired.recipeVersion}`}
                      className="h-full w-full object-contain"
                    />
                  </div>
                ) : (
                  <p className="text-meta text-muted">
                    {projection.retired.run
                      ? `Its Run ${projection.retired.run.id.slice(0, 8)} is ${projection.retired.run.status}; there is no render to show.`
                      : "It was never run, so there is no render to show."}
                  </p>
                )}
                <p className="text-2xs leading-relaxed text-muted">{projection.retired.reason}</p>
              </div>
            )}
            {!loading && !running && !output && (
              currentLiveSrc ? (
                <div className="space-y-3">
                  <EasyCurrentReferencePreview
                    src={currentLiveSrc}
                    targetLabel={targetLabel}
                  />
                  {currentReferenceFacts}
                  {wordsPanel("Generate binds exactly these words and this picture.")}
                  <div className="flex flex-wrap items-center gap-3 rounded-lg border border-accent/30 bg-accent/5 p-3">
                    <p className="min-w-52 flex-1 text-meta leading-relaxed text-muted">
                      {projection?.state === "blocked"
                        ? projection.reason ?? `${targetLabel} is missing a required reference.`
                        : unavailableHere
                          ? projection?.execution.reason
                          : `Generate one receipted option with fixed Recipe seed ${definition.seed}. The current reference remains active until you compare and accept the result.`}
                    </p>
                    <Button variant="primary" disabled={!!busy || projection?.state === "blocked" || unavailableHere || !!wordsProblem} onClick={() => void generate()}>
                      {busy === "generate" ? <Spinner /> : null} {projection?.state === "accepted" && (!wordsEditable || candidate?.intent.exactPrompt === words) ? "Resume generation" : "Generate replacement"}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                {wordsPanel("Generate binds exactly these words and this picture.")}
                <div className="grid min-h-64 place-items-center rounded-lg border border-dashed border-accent/40 bg-accent/5 p-6 text-center">
                  <div>
                    <div className="text-sm font-medium text-fg">Ready to generate {targetLabel}</div>
                    <p className="mt-1 max-w-md text-meta leading-relaxed text-muted">
                      {projection?.state === "blocked"
                        ? projection.reason ?? `${targetLabel} is missing a required reference.`
                        : unavailableHere
                          ? projection?.execution.reason
                          : "One click prepares the exact inputs and queues one guarded Run. Nothing is used until you review the result."}
                    </p>
                    <Button className="mt-3" variant="primary" disabled={!!busy || projection?.state === "blocked" || unavailableHere || !!wordsProblem} onClick={() => void generate()}>
                      {busy === "generate" ? <Spinner /> : null} Generate
                    </Button>
                  </div>
                </div>
                </div>
              )
            )}
            {error && (
              <p className="mt-3 rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">{error}</p>
            )}
            {connectionNotice && (
              <p className="mt-3 rounded-md border border-warm/40 bg-warm/10 px-3 py-2 text-xs text-warm">
                {connectionNotice}
              </p>
            )}
          </div>
        </section>
      </div>
    </Portal>
  );
}

function EasyCurrentReferencePreview({
  src,
  targetLabel,
  progressLabel,
  progressDetails,
}: {
  src: string;
  targetLabel: string;
  progressLabel?: string;
  progressDetails?: React.ReactNode;
}) {
  return (
    <div className="relative h-[min(62vh,640px)] min-h-72 overflow-hidden rounded-lg border border-line bg-black/40">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt={`Current ${targetLabel}`}
        className="h-full w-full object-contain"
      />
      <Badge tone="good" className="absolute left-3 top-3">
        Current {targetLabel}
      </Badge>
      {progressLabel && (
        <div className="absolute inset-0 grid place-items-center bg-black/65 p-6 text-center">
          <div>
            <span className="inline-flex items-center gap-2 text-sm text-accent">
              <Spinner /> {progressLabel}
            </span>
            <p className="mt-2 text-meta text-muted">
              Current remains active while the guarded Run completes.
            </p>
            {progressDetails}
          </div>
        </div>
      )}
    </div>
  );
}

interface EasyLiveRunTelemetry {
  readonly connected: boolean;
  readonly value: number | null;
  readonly max: number | null;
  readonly node: string | null;
  readonly updatedAt: number;
  readonly now: number;
  readonly gpu: {
    readonly available: boolean;
    readonly utilGpu?: number | null;
    readonly memUsedMB?: number | null;
    readonly memTotalMB?: number | null;
    readonly tempC?: number | null;
  } | null;
}

function isTransientFetchFailure(caught: unknown): boolean {
  return caught instanceof TypeError
    && /fetch|network|load failed/i.test(caught.message);
}

/**
 * Live ComfyUI telemetry is deliberately ephemeral: the durable Run remains
 * authoritative, while SSE supplies the same sampler facts visible in the
 * terminal whenever this window is open. Events are filtered to the exact Run
 * id so unrelated global GPU work can never masquerade as this generation.
 */
function useEasyRunTelemetry(
  runId: string | null,
  enabled: boolean,
): EasyLiveRunTelemetry {
  const [connected, setConnected] = useState(false);
  const [value, setValue] = useState<number | null>(null);
  const [max, setMax] = useState<number | null>(null);
  const [node, setNode] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [gpu, setGpu] = useState<EasyLiveRunTelemetry["gpu"]>(null);

  useEffect(() => {
    setConnected(false);
    setValue(null);
    setMax(null);
    setNode(null);
    setUpdatedAt(0);
    if (!runId || !enabled) return;

    const es = new EventSource(COMFY_EVENTS_URL);
    es.onopen = () => setConnected(true);
    es.onerror = () => setConnected(false);
    es.onmessage = (event) => {
      try {
        const message = JSON.parse(event.data) as {
          type?: string;
          data?: Record<string, unknown>;
        };
        const data = message.data ?? {};
        const promptId = data.prompt_id ?? data.promptId;
        if (promptId !== runId) return;
        const timestamp = Date.now();
        if (message.type === "execution_start") {
          setValue(null);
          setMax(null);
          setNode(null);
          setUpdatedAt(timestamp);
        } else if (message.type === "progress") {
          if (typeof data.value === "number") setValue(data.value);
          if (typeof data.max === "number" && data.max > 0) setMax(data.max);
          setUpdatedAt(timestamp);
        } else if (message.type === "executing") {
          setNode(typeof data.node === "string" ? data.node : null);
          setUpdatedAt(timestamp);
        } else if (
          message.type === "execution_success"
          || message.type === "execution_error"
          || message.type === "execution_interrupted"
        ) {
          setNode(null);
          setUpdatedAt(timestamp);
        }
      } catch {
        // Ignore malformed or binary-adjacent relay messages.
      }
    };

    return () => es.close();
  }, [enabled, runId]);

  useEffect(() => {
    if (!runId || !enabled) return;
    let current = true;
    const pollGpu = () => {
      void fetch("/api/gpu", { cache: "no-store" })
        .then((response) => response.json())
        .then((next: EasyLiveRunTelemetry["gpu"]) => {
          if (current) setGpu(next);
        })
        .catch(() => undefined);
    };
    pollGpu();
    const gpuTimer = window.setInterval(pollGpu, 3_000);
    const clockTimer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => {
      current = false;
      window.clearInterval(gpuTimer);
      window.clearInterval(clockTimer);
    };
  }, [enabled, runId]);

  return { connected, value, max, node, updatedAt, now, gpu };
}

function EasyRunTelemetry({
  live,
  runId,
  runPhase,
  runSummary,
  seed,
}: {
  live: EasyLiveRunTelemetry;
  runId: string;
  runPhase: RenderPhase | null;
  runSummary: CharacterManagedReferenceRunSummary | null;
  seed: number;
}) {
  const percent = live.value !== null && live.max
    ? Math.min(100, Math.round((live.value / live.max) * 100))
    : null;
  const startedAt = runSummary?.startedAt ?? runSummary?.createdAt ?? null;
  const elapsedSeconds = startedAt
    ? Math.max(0, Math.floor((live.now - Date.parse(startedAt)) / 1_000))
    : null;
  const phaseLabel = runPhase === "rendering"
    ? "GPU rendering"
    : runPhase === "completed"
      ? "Run complete · loading result"
      : "Waiting for guarded GPU admission";

  return (
    <div className={cn(overlaySurface("selected"), "mx-auto mt-4 w-full max-w-xl p-3 text-left")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-xs font-medium text-accent">
          <span className="size-2 animate-pulse rounded-full bg-accent" />
          {phaseLabel}
        </span>
        <span className="font-mono text-meta text-muted">
          {elapsedSeconds === null ? "tracking…" : formatClock(elapsedSeconds)}
        </span>
      </div>
      <div className="mt-3 flex items-baseline justify-between gap-3 font-mono">
        <span className="text-2xl text-fg">{percent === null ? "…" : `${percent}%`}</span>
        <span className="text-2xs text-muted">
          {live.value !== null && live.max
            ? `sampler step ${live.value}/${live.max}`
            : runPhase === "rendering"
              ? "model loading or waiting for sampler"
              : "queued"}
        </span>
      </div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-panel-2">
        <div
          className="h-full rounded-full bg-accent transition-[width] duration-300"
          style={{ width: `${percent ?? (runPhase === "rendering" ? 3 : 1)}%` }}
        />
      </div>
      <dl className="mt-3 grid gap-x-4 gap-y-1 border-t border-line pt-2 font-mono text-2xs sm:grid-cols-2">
        <div className="flex min-w-0 justify-between gap-2">
          <dt className="text-muted">Run</dt>
          <dd className="truncate text-fg" title={runId}>{runId}</dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-muted">Seed</dt>
          <dd className="text-fg">{seed} · fixed</dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-muted">Live feed</dt>
          <dd className={live.connected ? "text-good" : "text-warm"}>
            {live.connected ? "connected" : "reconnecting"}
          </dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-muted">Ledger</dt>
          <dd className="text-fg">{runSummary?.status ?? runPhase ?? "admitting"}</dd>
        </div>
        <div className="flex min-w-0 justify-between gap-2">
          <dt className="text-muted">Node</dt>
          <dd className="truncate text-fg" title={live.node ?? undefined}>
            {live.node ?? "—"}
          </dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-muted">GPU</dt>
          <dd className="text-fg">
            {live.gpu?.available ? `${live.gpu.utilGpu ?? "–"}%` : "unavailable"}
          </dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-muted">VRAM</dt>
          <dd className="text-fg">
            {live.gpu?.available && live.gpu.memUsedMB != null
              ? `${Math.round(live.gpu.memUsedMB)} / ${Math.round(live.gpu.memTotalMB ?? 0)} MB`
              : "—"}
          </dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-muted">GPU temp</dt>
          <dd className="text-fg">
            {live.gpu?.available && live.gpu.tempC != null ? `${live.gpu.tempC}°C` : "—"}
          </dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-muted">Last event</dt>
          <dd className="text-fg">
            {live.updatedAt > 0
              ? `${Math.max(0, Math.floor((live.now - live.updatedAt) / 1_000))}s ago`
              : "waiting"}
          </dd>
        </div>
      </dl>
      <p className="mt-2 text-center text-2xs leading-relaxed text-muted">
        Safe to close. This Run continues in the background; reopen Regenerate to reconnect.
      </p>
    </div>
  );
}

function EasyGenerationEvidence({
  candidateId,
  candidateSha256,
  currentSha256,
  issuedAt,
  outputSha256,
  recipe,
  runId,
  seed,
  recipeSeed,
  canvas,
  words,
}: {
  candidateId: string | null;
  candidateSha256: string | null;
  currentSha256: string | null;
  issuedAt: string | null;
  outputSha256: string;
  recipe: string;
  runId: string;
  seed: number;
  /** The Recipe's own seed; a candidate carrying another one is a recorded variant. */
  recipeSeed?: number;
  /** The output canvas the Recipe declares (registry 15); null on a retired version, which took Image 1's ~1 MP bucket. */
  canvas?: { readonly width: number; readonly height: number } | null;
  /** Whose words this result was drawn with, on a lane that takes the artist's (2026-09-28). */
  words?: CharacterManagedReferenceWordsEvidence | null;
}) {
  const sameFileBytes = currentSha256 !== null && currentSha256 === outputSha256;
  return (
    <div className="rounded-lg border border-line bg-black/25 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-2xs font-medium uppercase tracking-wider text-muted">
          Generation proof
        </span>
        {currentSha256 && (
          <Badge tone={sameFileBytes ? "warm" : "good"}>
            {sameFileBytes ? "Identical file bytes" : "Different file bytes · pixels may match"}
          </Badge>
        )}
      </div>
      <dl className="mt-2 grid gap-x-5 gap-y-1.5 font-mono text-2xs sm:grid-cols-2">
        <EvidenceFact label="Recipe" value={recipe} />
        <EvidenceFact label="Seed" value={`${seed} · ${recipeSeed !== undefined && seed !== recipeSeed ? "another, recorded" : "recipe"}`} />
        <EvidenceFact label="Canvas" value={canvas ? `${canvas.width}x${canvas.height} · declared` : "Image 1's bucket, about 1 MP"} />
        {words && <EvidenceFact label="Words" value={wordsFact(words)} />}
        {words?.recipeDefaultPromptSha256 && (
          <EvidenceFact label="Recipe default" value={`not used · sha256:${words.recipeDefaultPromptSha256.slice(0, 12)}…`} />
        )}
        <EvidenceFact label="Candidate" value={candidateId ?? "—"} />
        <EvidenceFact label="Run" value={runId} />
        <EvidenceFact label="Candidate SHA" value={candidateSha256 ?? "—"} />
        <EvidenceFact label="New image SHA" value={outputSha256} />
        {currentSha256 && <EvidenceFact label="Current image SHA" value={currentSha256} />}
        <EvidenceFact
          label="Issued"
          value={issuedAt ? new Date(issuedAt).toLocaleString() : "—"}
        />
      </dl>
      {currentSha256 && (
        <p className="mt-2 text-2xs leading-relaxed text-muted">
          File SHA includes container metadata. A different SHA does not prove the visible pixels changed.
        </p>
      )}
    </div>
  );
}

function EvidenceFact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 justify-between gap-2">
      <dt className="shrink-0 text-muted">{label}</dt>
      <dd className="truncate text-fg" title={value}>{value}</dd>
    </div>
  );
}

export function EasyCharacterReferenceComparison({
  currentSrc,
  newSrc,
  targetLabel,
}: {
  currentSrc: string;
  newSrc: string;
  targetLabel: string;
}) {
  const [position, setPosition] = useState(50);
  const frameRef = useRef<HTMLDivElement>(null);
  useEffect(() => setPosition(50), [newSrc]);

  function moveDivider(event: React.PointerEvent<HTMLDivElement>) {
    const frame = frameRef.current;
    if (!frame) return;
    const bounds = frame.getBoundingClientRect();
    const next = ((event.clientX - bounds.left) / bounds.width) * 100;
    setPosition(Math.max(0, Math.min(100, next)));
  }

  return (
    <div>
      <div
        ref={frameRef}
        className="relative h-[min(62vh,640px)] min-h-72 touch-none cursor-ew-resize select-none overflow-hidden rounded-lg border border-line bg-black/50"
        onDragStart={(event) => event.preventDefault()}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          moveDivider(event);
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            moveDivider(event);
          }
        }}
        onPointerUp={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
          }
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={newSrc}
          alt={`New ${targetLabel} candidate`}
          draggable={false}
          className="pointer-events-none select-none absolute inset-0 h-full w-full object-contain"
        />
        <div
          className="absolute inset-0 overflow-hidden"
          style={{ clipPath: `inset(0 ${100 - position}% 0 0)` }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={currentSrc}
            alt={`Current ${targetLabel}`}
            draggable={false}
            className="pointer-events-none select-none absolute inset-0 h-full w-full object-contain"
          />
        </div>

        <div
          className="pointer-events-none absolute inset-y-0 z-20 w-0.5 bg-accent shadow-[0_0_12px_rgba(34,211,238,0.9)]"
          style={{ left: `${position}%` }}
          aria-hidden="true"
        >
          <span className="absolute left-1/2 top-1/2 grid h-9 w-9 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-accent bg-panel text-sm text-accent shadow-lg">
            ↔
          </span>
        </div>

        <Badge tone="good" className="pointer-events-none absolute left-3 top-3 z-30">
          Current
        </Badge>
        <Badge tone="accent" className="pointer-events-none absolute right-3 top-3 z-30">
          New
        </Badge>
      </div>
      <div className="mt-2 flex items-center gap-2 text-2xs text-muted">
        <span>Current</span>
        <input
          type="range"
          min={0}
          max={100}
          value={position}
          onChange={(event) => setPosition(Number(event.target.value))}
          aria-label={`Compare current and new ${targetLabel}`}
          className="focusable min-w-0 flex-1 cursor-ew-resize accent-cyan-400"
        />
        <span>New</span>
      </div>
      <p className="mt-1 text-center text-2xs text-muted">
        Drag the divider on the image or move the slider to compare the same frame.
      </p>
    </div>
  );
}

function AdvancedCharacterManagedReferenceWorkbench<
  TDefinition extends CharacterManagedReferenceRecipe,
>({
  adapter,
  character,
  onClose,
  onCharacterAdopted,
}: CharacterSideProfileWorkbenchProps & {
  adapter: CharacterManagedReferenceWorkbenchAdapter<TDefinition>;
}) {
  const [projectionSnapshot, setProjection] =
    useState<CharacterManagedReferenceProjection<TDefinition> | null>(null);
  const [projectionRevisionKey, setProjectionRevisionKey] =
    useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<
    "issue" | "accept" | "run" | "review" | "adopt" | null
  >(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [localRunId, setLocalRunId] = useState<string | null>(null);
  const [runPhase, setRunPhase] = useState<string | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [runOutput, setRunOutput] =
    useState<CharacterManagedReferenceRunOutputProjection<TDefinition> | null>(
      null,
    );
  const [reviewerId, setReviewerId] = useState("");
  const [reviewNote, setReviewNote] = useState("");
  const [reviewAnswers, setReviewAnswers] = useState<
    ReviewAnswerDraft<TDefinition>
  >(() => emptyReviewAnswers(adapter.definition));
  const [adopterId, setAdopterId] = useState("");
  const [adoptionConfirmed, setAdoptionConfirmed] = useState(false);
  const [wordsDraft, setWordsDraft] = useState<string | null>(null);
  const [wordsEditing, setWordsEditing] = useState(false);
  // A status read that failed and is being asked again: said, never a reason to grey a button.
  const [pollNotice, setPollNotice] = useState<string | null>(null);
  const definition = adapter.definition;
  const targetView = definition.targetView;
  const targetLabel = characterManagedReferenceTargetLabel(definition);
  const workbenchLabel = targetView === "side" ? "Side-profile" : targetLabel;
  const sourceLabel = characterManagedReferenceAllowedSourceLabel(definition);
  const runSubject = `Character ${targetLabel}`;
  const reviewAvailable = adapter.reviewRun !== undefined;
  const adoptionAvailable = adapter.adoptRun !== undefined;
  const reviewQuestions = definition.review.questions as readonly Readonly<{
    id: CharacterManagedReferenceReviewQuestionId<TDefinition>;
    question: string;
  }>[];
  const evidenceRevisionKey = [
    character.id,
    character.updatedAt,
    character.sourceArtifact?.artifactSha256 ?? "",
    character.sourceArtifact?.ref.type ?? "",
    character.sourceArtifact?.ref.subfolder ?? "",
    character.sourceArtifact?.ref.filename ?? "",
    character.views?.[targetView]?.type ?? "",
    character.views?.[targetView]?.subfolder ?? "",
    character.views?.[targetView]?.filename ?? "",
    ...(definition.supportingSourceRules ?? []).flatMap((rule) => [
      character.views?.[rule.managedView]?.type ?? "",
      character.views?.[rule.managedView]?.subfolder ?? "",
      character.views?.[rule.managedView]?.filename ?? "",
    ]),
  ].join("\u0000");
  const projectionRequestKey = `${evidenceRevisionKey}\u0000${refreshNonce}`;
  const projection = projectionRevisionKey === projectionRequestKey
    ? projectionSnapshot
    : null;

  useEffect(() => {
    let current = true;
    setLoading(true);
    setError(null);
    setProjection(null);
    setProjectionRevisionKey(null);
    void adapter.getProjection(character.id)
      .then((next) => {
        if (current) {
          setProjection(next);
          setProjectionRevisionKey(projectionRequestKey);
          setLocalRunId(next.run?.id ?? null);
        }
      })
      .catch((caught: unknown) => {
        if (current) {
          setError(
            caught instanceof Error
              ? caught.message
              : `Could not read the ${workbenchLabel} projection.`,
          );
        }
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [adapter, character.id, projectionRequestKey, workbenchLabel]);

  const candidate = projection?.candidate ?? null;
  const activeRunId = localRunId ?? projection?.run?.id ?? null;
  /*
   * THE WORDS (2026-09-28), on a lane that takes the artist's (the klein set):
   * editable while the next action is Prepare, read only once a current
   * candidate has bound them. The 5090's lane shows its fixed words as before.
   */
  const wordsEditable = characterManagedReferenceWordsEditable(definition);
  const recipeDefault = projection?.words?.recipeDefault.exactPrompt
    ?? composeCharacterManagedReferencePrompt(definition, character.description ?? null);
  const wordsPrefill = managedReferenceWordsPrefill(candidate, recipeDefault);
  const words = wordsDraft ?? wordsPrefill;
  const wordsEdited = wordsEditable && words !== recipeDefault;
  const wordsProblem = wordsEditable ? characterManagedReferenceWordsProblem(words) : null;
  const wordsOpen = wordsEditable
    && (projection?.state === "ready" || projection?.state === "stale");
  const candidateWords = wordsEditable && candidate ? characterManagedReferenceWordsEvidence(candidate) : null;
  const wordsUnsent = wordsEditable && wordsDraft !== null && wordsDraft !== wordsPrefill;
  const recipeDefaultMoved = wordsEditable
    && managedReferenceWordsDefaultMoved(candidate, projection?.words?.recipeDefault.exactPromptSha256);
  const [confirmingClose, setConfirmingClose] = useState(false);
  function requestClose(): void {
    if (wordsUnsent) {
      setConfirmingClose(true);
      return;
    }
    onClose();
  }

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (confirmingClose) setConfirmingClose(false);
      else if (wordsUnsent) setConfirmingClose(true);
      else onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [confirmingClose, onClose, wordsUnsent]);

  const candidateId = candidate?.id ?? null;
  useEffect(() => {
    const runId = activeRunId;
    if (!runId || !candidateId) {
      setRunPhase(null);
      setRunError(null);
      setRunOutput(null);
      setPollNotice(null);
      return;
    }
    const exactRunId = runId;
    const exactCandidateId = candidateId;
    const exactRequestKey = projectionRequestKey;
    let current = true;
    let timer: number | null = null;
    /*
     * THE LEDGER IS READ AGAIN WHEN THE RUN ENDS (owner, 2026-09-28: "I have
     * to refresh the browser for the button to work"). The gates below trust
     * the ledger row over this poll, on purpose (a dead worker's row still
     * says "running"), but the row was only read when the Run was admitted,
     * so it said "queued" for as long as the dialog stayed open and New
     * experiment never came back. It is read again once this poll sees the
     * end, and again every few seconds while it still claims the Run.
     */
    async function rereadLedger(): Promise<void> {
      try {
        const next = await adapter.getProjection(character.id);
        if (!current) return;
        setProjection(next);
        setProjectionRevisionKey(exactRequestKey);
        if (next.run?.id === exactRunId && ["admitting", "queued", "claimed", "running"].includes(next.run.status)) {
          timer = window.setTimeout(() => void rereadLedger(), 2_500);
        }
      } catch {
        if (current) timer = window.setTimeout(() => void rereadLedger(), 2_500);
      }
    }
    async function poll(): Promise<void> {
      try {
        const status = await getRenderStatusRaw(exactRunId);
        if (!current) return;
        setPollNotice(null);
        setRunPhase(status.phase);
        setRunError(status.error);
        if (status.phase === "completed") {
          const output = await adapter.getRunOutput(
            character.id,
            exactCandidateId,
            exactRunId,
          );
          if (!current) return;
          setRunOutput(output);
          await rereadLedger();
          return;
        }
        if (status.phase === "failed" || status.phase === "unknown") {
          setRunError(status.error ?? `The ${runSubject} Run could not complete.`);
          await rereadLedger();
          return;
        }
        timer = window.setTimeout(() => void poll(), 2_500);
      } catch (caught) {
        if (!current) return;
        /*
         * A FAILED READ IS NOT A FAILED RUN (review 2026-09-28). This wrote
         * the dialog's error and stopped asking, so one blip (Next restarting
         * on a deploy, a 503 from the ledger read) left "Generating" spinning
         * over a Run that had finished. The Run is durable: say so, and ask
         * again, as Easy always has.
         */
        setPollNotice(isTransientFetchFailure(caught)
          ? `Connection interrupted. The ${runSubject} Run is durable; reconnecting…`
          : `Could not read the ${runSubject} Run (${caught instanceof Error ? caught.message : "no answer"}). Asking again…`);
        timer = window.setTimeout(() => void poll(), 2_500);
      }
    }
    void poll();
    return () => {
      current = false;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [activeRunId, adapter, candidateId, character.id, projectionRequestKey, runSubject]);

  const sourceResolution = resolveCharacterSource(character);
  const selectedSource = exactAllowedSource(
    definition,
    candidate,
    character,
  );
  // Before issue, a klein turn's Image 1 may be the UPLOADED Full Body, whose bytes only the server hashes (2026-09-28).
  const imageOnePreview = !candidate && !selectedSource && wordsEditable
    ? characterManagedReferenceImageOnePreview(definition, character)
    : null;
  const target = exactTarget(
    candidate,
    character.views?.[targetView] ?? null,
    targetLabel,
  );
  const supportingAuthorities = (definition.supportingSourceRules ?? []).map(
    (rule, index) => {
      const imageNumber = index + 2;
      const artifact = candidate?.supportingArtifacts?.[index] ?? null;
      const exactMediaUrl = candidate && artifact
        ? adapter.candidateMediaUrl(
            character.id,
            candidate.id,
            "supporting",
            index,
          )
        : null;
      const viewLabel = rule.managedView === "back" ? "Back" : "Full Body";
      const rearViewAuthority = rule.role === "rear-view-image";
      return {
        rule,
        index,
        imageNumber,
        artifact,
        ref: artifact?.ref ?? character.views?.[rule.managedView] ?? null,
        mediaSrc: exactMediaUrl
          ? `${exactMediaUrl}${exactMediaUrl.includes("?") ? "&" : "?"}evidence=${refreshNonce}`
          : null,
        viewLabel,
        authorityLabel: rearViewAuthority
          ? "rear-view pose/orientation authority"
          : rule.purpose.includes("footwear")
            ? "wardrobe/footwear/body authority"
            : "wardrobe/body authority",
        description: rearViewAuthority
          ? `Image ${imageNumber} controls the rear-facing pose, anatomy, and orientation. It does not replace the selected identity Source or the separate wardrobe authority.`
          : `Image ${imageNumber} controls the exact clothing, footwear, body silhouette, proportions, and hair length. It does not replace the selected identity Source.`,
      };
    },
  );
  const packageRevision =
    candidate?.package.revisionId ??
    projection?.execution.packageRevision ??
    null;
  const packageStatus =
    candidate?.package.operationalStatusAtIssue ??
    projection?.execution.operationalStatus ??
    null;
  const modelManifestSha256 =
    candidate?.package.modelManifestSha256 ??
    projection?.execution.modelManifestSha256 ??
    null;
  const exactPrompt =
    candidate?.intent.exactPrompt ?? definition.exactPrompt;
  const exactPromptSha256 =
    candidate?.intent.exactPromptSha256 ??
    projection?.execution.exactPromptSha256 ??
    definition.exactPromptSha256;
  const fixedSeed =
    candidate?.intent.seed ?? definition.seed;
  const currentTargetProvenance = character.viewProvenance?.[targetView];
  const currentLineageAdopted =
    !!candidate &&
    !!activeRunId &&
    currentTargetProvenance?.runId === activeRunId &&
    currentTargetProvenance?.candidateId === candidate.id &&
    currentTargetProvenance?.acceptanceId === projection?.acceptance?.id &&
    (runOutput === null ||
      currentTargetProvenance?.outputCandidateSha256 ===
        runOutput.outputCandidateSha256);
  const durableRunStatus = projection?.run?.status ?? null;
  const runIsActive =
    runPhase === "queued" ||
    runPhase === "rendering" ||
    durableRunStatus === "admitting" ||
    durableRunStatus === "queued" ||
    durableRunStatus === "claimed" ||
    durableRunStatus === "running";
  /*
   * THE LAST FAILURE IS SAID, NOT HELD (owner, 2026-09-28: "I have to refresh
   * the browser for the button to work and then I have to reedit the words").
   * These gates read `!error`, and the only things that cleared it were a new
   * projection or the handlers these same gates disabled, so one failed issue
   * greyed Prepare, Accept and New experiment for the life of the dialog while
   * his words sat on screen; a refresh cleared it and threw the words away.
   * The server refuses anything invalid on every request, so a click after a
   * failure simply asks again. Never while a Run owns the GPU: a projection
   * gone `stale` under a live Run made Prepare offer a candidate whose Run
   * could only be refused.
   */
  const canIssue =
    !!projection &&
    (projection.state === "ready" || projection.state === "stale") &&
    !currentLineageAdopted &&
    !runIsActive &&
    !loading &&
    !busy &&
    !wordsProblem;
  const canStartAnotherExperiment =
    !!projection &&
    (projection.state === "ready" || projection.state === "stale") &&
    currentLineageAdopted &&
    !runIsActive &&
    !loading &&
    !busy &&
    !wordsProblem;
  const canAccept =
    !!candidate &&
    projection?.state === "candidate" &&
    projection.acceptance === null &&
    !loading &&
    !busy;
  const runSucceeded =
    runPhase === "completed" || durableRunStatus === "succeeded";
  const workbenchRunState: Readonly<{
    label: string;
    tone: "muted" | "accent" | "good" | "danger";
    active: boolean;
    finalizing: boolean;
  }> = currentLineageAdopted
    ? {
        label: "adopted",
        tone: "good",
        active: false,
        finalizing: false,
      }
    : runOutput
      ? {
          label: runOutput.review ? "review recorded" : "ready for review",
          tone: "good",
          active: false,
          finalizing: false,
        }
      : runError || runPhase === "failed" || runPhase === "unknown"
        ? {
            label: "Run failed",
            tone: "danger",
            active: false,
            finalizing: false,
          }
        : runIsActive
          ? {
              label: runPhase === "rendering" || durableRunStatus === "running"
                ? "generating"
                : "queued for GPU",
              tone: "accent",
              active: true,
              finalizing: false,
            }
          : runSucceeded
            ? {
                label: "finalizing output",
                tone: "accent",
                active: true,
                finalizing: true,
              }
            : {
                label: projection?.state ?? "loading",
                tone: "muted",
                active: false,
                finalizing: false,
              };
  const canRun =
    !!candidate &&
    !!projection?.acceptance &&
    projection.state === "accepted" &&
    projection.execution.available &&
    projection.execution.operationalStatus === "sovereign" &&
    !runIsActive &&
    !runSucceeded &&
    !loading &&
    !busy;
  /*
   * ANOTHER DRAW WITH OTHER WORDS, IN ADVANCED (review 2026-09-28). Once a
   * candidate was current the words were read only and Prepare was disabled,
   * so the owner's real Back -- a Run with legs, awaiting review -- opened in
   * Advanced offered no way to draw again with changed words. A new
   * experiment issues a new candidate over the current one (the server takes
   * that, as Easy's Discard shows), on another recorded seed, with the words
   * on screen. It is offered where nothing would be abandoned unrecorded:
   * before any Run, after a failed one, or once the output's Human Review is
   * on record. Never while a Run owns the GPU.
   */
  const runFailed =
    !!runError ||
    runPhase === "failed" ||
    runPhase === "unknown" ||
    durableRunStatus === "failed" ||
    durableRunStatus === "stopped";
  const candidateCurrent =
    wordsEditable &&
    !!projection &&
    (projection.state === "candidate" || projection.state === "accepted") &&
    !currentLineageAdopted &&
    !runIsActive;
  const redrawOffered =
    candidateCurrent && (!activeRunId || runFailed || !!runOutput?.review);
  const redrawWaitsForReview =
    candidateCurrent && !redrawOffered && runSucceeded;
  const canRedrawWithWords =
    redrawOffered && !loading && !busy && !wordsProblem;
  const completeReviewAnswers = exactReviewAnswers(
    definition,
    reviewAnswers,
  );
  const canReview =
    reviewAvailable &&
    !!runOutput &&
    !runOutput.review &&
    !!completeReviewAnswers &&
    !!reviewerId.trim() &&
    !busy;
  const canAdopt =
    adoptionAvailable &&
    !!candidate &&
    !!runOutput?.review &&
    runOutput.review.verdict === "pass" &&
    runOutput.review.disposition === "approved" &&
    !currentLineageAdopted &&
    adoptionConfirmed &&
    !!adopterId.trim() &&
    !busy;

  async function prepareExactPreview(): Promise<void> {
    // Both are false while the words cannot be bound; the panel says why.
    if (!canIssue && !canStartAnotherExperiment) return;
    setBusy("issue");
    setError(null);
    setWordsEditing(false);
    setConfirmingClose(false);
    try {
      // The artist's words only when he edited them; unedited, the request is what it always was.
      const next = await adapter.issueCandidate(
        character.id,
        wordsEdited ? { exactPrompt: words } : undefined,
      );
      setProjection(next);
      setProjectionRevisionKey(projectionRequestKey);
      setLocalRunId(next.run?.id ?? null);
      setRunPhase(null);
      setRunError(null);
      setRunOutput(null);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : `Could not prepare the exact ${workbenchLabel} preview.`,
      );
    } finally {
      setBusy(null);
    }
  }

  async function startWordsExperiment(): Promise<void> {
    if (!canRedrawWithWords) return;
    setBusy("issue");
    setError(null);
    setWordsEditing(false);
    setConfirmingClose(false);
    try {
      // Another recorded seed; the artist's words only when they differ from the default, as everywhere else.
      const next = await adapter.issueCandidate(
        character.id,
        wordsEdited ? { seed: "another", exactPrompt: words } : { seed: "another" },
      );
      setProjection(next);
      setProjectionRevisionKey(projectionRequestKey);
      setLocalRunId(next.run?.id ?? null);
      setRunPhase(null);
      setRunError(null);
      setRunOutput(null);
      setReviewAnswers(emptyReviewAnswers(definition));
      setReviewNote("");
      setAdoptionConfirmed(false);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : `Could not start a new ${workbenchLabel} experiment.`,
      );
    } finally {
      setBusy(null);
    }
  }

  async function acceptExactCandidateInputs(): Promise<void> {
    if (!canAccept || !candidate) return;
    setBusy("accept");
    setError(null);
    try {
      const next = await adapter.acceptCandidate(
        character.id,
        candidate,
      );
      setProjection(next);
      setProjectionRevisionKey(projectionRequestKey);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Could not accept these exact candidate inputs.",
      );
    } finally {
      setBusy(null);
    }
  }

  async function runAcceptedCandidate(): Promise<void> {
    if (!canRun || !candidate || !projection?.acceptance) return;
    setBusy("run");
    setError(null);
    setRunError(null);
    setRunOutput(null);
    try {
      const admitted = await adapter.runCandidate(
        character.id,
        candidate,
        projection.acceptance,
      );
      setLocalRunId(admitted.runId);
      setRunPhase(admitted.status === "running" ? "rendering" : "queued");
      setRefreshNonce((value) => value + 1);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : `Could not admit the exact ${runSubject} Run.`,
      );
    } finally {
      setBusy(null);
    }
  }

  async function recordHumanReview(): Promise<void> {
    if (
      !canReview ||
      !runOutput ||
      !completeReviewAnswers ||
      !adapter.reviewRun
    ) return;
    setBusy("review");
    setError(null);
    try {
      const result = await adapter.reviewRun({
        output: runOutput,
        reviewerId: reviewerId.trim(),
        answers: completeReviewAnswers,
        note: reviewNote.trim() || null,
      });
      setRunOutput(result.projection);
      if (result.projection.review?.reviewerId) {
        setAdopterId(result.projection.review.reviewerId);
      }
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : `Could not record the ${runSubject} Human Review.`,
      );
    } finally {
      setBusy(null);
    }
  }

  async function adoptReviewedOutput(): Promise<void> {
    if (!canAdopt || !candidate || !runOutput || !adapter.adoptRun) return;
    setBusy("adopt");
    setError(null);
    try {
      const result = await adapter.adoptRun({
        candidate,
        output: runOutput,
        adopterId: adopterId.trim(),
      });
      onCharacterAdopted(result.character);
      setAdoptionConfirmed(false);
      onClose();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : `Could not adopt the reviewed output as managed ${targetLabel}.`,
      );
    } finally {
      setBusy(null);
    }
  }

  return (
    <Portal>
      <div
        className="fixed inset-0 z-50 grid place-items-center bg-black/85 p-3 sm:p-5"
        onClick={requestClose}
        role="presentation"
      >
        <section
          role="dialog"
          aria-modal="true"
          aria-labelledby="managed-reference-workbench-title"
          className={cn(OVERLAY, "flex max-h-[calc(100vh-2rem)] w-full max-w-7xl flex-col overflow-hidden")}
          onClick={(event) => event.stopPropagation()}
        >
          {confirmingClose && wordsUnsent && (
            <UnsentWordsCloseConfirm
              targetLabel={targetLabel}
              sentBy={redrawOffered ? "New experiment with these words" : "Prepare exact preview"}
              onKeepEditing={() => setConfirmingClose(false)}
              onDiscard={() => {
                setConfirmingClose(false);
                setWordsDraft(null);
                setWordsEditing(false);
                onClose();
              }}
            />
          )}
          <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="warm">Recipe Candidate</Badge>
                <Badge tone="accent">Experiment</Badge>
                {projection && (
                  <Badge tone={workbenchRunState.tone}>
                    {workbenchRunState.active ? <Spinner /> : null}
                    {workbenchRunState.label}
                  </Badge>
                )}
              </div>
              <Heading
                id="managed-reference-workbench-title"
                as="h2" className="mt-2"
              >
                {workbenchLabel} input workbench · {character.name}
              </Heading>
              <p className="mt-1 max-w-3xl text-meta leading-relaxed text-muted">
                Review one exact selected {sourceLabel} Source
                {supportingAuthorities.length > 0
                  ? `, ${supportingAuthorities.map((authority) =>
                      `one exact managed ${authority.viewLabel} ${authority.authorityLabel}`
                    ).join(", ")},`
                  : ","}
                {" "}target snapshot, prompt, seed, package revision, and model manifest.
                Preparing or accepting this preview queues no GPU work and changes
                neither Source nor {targetLabel}.
              </p>
              {managedReferenceGuessNote(definition) && (
                <p className="mt-1 max-w-3xl text-meta leading-relaxed text-warm">
                  {managedReferenceGuessNote(definition)}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={requestClose}
              className="focusable rounded-md border border-line px-2.5 py-1 text-xs text-muted hover:text-fg"
              aria-label={`Close ${workbenchLabel} workbench`}
            >
              Close
            </button>
          </header>

          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4 sm:p-5">
            {loading && (
              <div className={cn(PANEL_2, "flex items-center gap-2 p-3 text-xs text-muted")}>
                <Spinner /> Reading the evidence-only projection…
              </div>
            )}

            {workbenchRunState.active && (
              <section
                role="status"
                aria-live="polite"
                className="rounded-lg border border-accent/50 bg-accent/10 p-4 shadow-[0_0_24px_rgba(0,200,255,0.12)]"
              >
                <div className="flex items-start gap-3">
                  <Spinner className="mt-0.5 size-5 shrink-0 text-accent" />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <PanelTitle as="h3" className="text-accent">
                        {workbenchRunState.finalizing
                          ? "Finalizing receipt-bound output"
                          : `Generating ${targetLabel}`}
                      </PanelTitle>
                      <Badge tone="accent">{workbenchRunState.label}</Badge>
                    </div>
                    <p className="mt-1 text-meta leading-relaxed text-fg/80">
                      {workbenchRunState.finalizing
                        ? "The GPU work has completed. The workbench is verifying the exact receipt and output bytes before showing the review candidate."
                        : `The guarded ${workbenchModelName(definition)} Run owns the GPU for this ${targetLabel} candidate. You may keep this workbench open; it updates automatically and will not submit another Run.`}
                    </p>
                    {activeRunId && (
                      <p className="mt-2 break-all font-mono text-3xs text-muted">
                        run {activeRunId}
                      </p>
                    )}
                  </div>
                </div>
              </section>
            )}

            {projection?.reason && !currentLineageAdopted && (
              <p
                className={`rounded-lg border p-3 text-xs leading-relaxed ${
                  projection.state === "blocked"
                    ? "border-danger/40 bg-danger/10 text-danger"
                    : "border-warm/40 bg-warm/10 text-warm"
                }`}
              >
                {projection.reason}
              </p>
            )}

            <div className={`grid gap-4 ${supportingAuthorities.length > 0 ? "md:grid-cols-2 xl:grid-cols-3" : "lg:grid-cols-2"}`}>
              <ArtifactPanel
                title={
                  candidate
                    ? `Exact preview ${sourceLabel} Source`
                    : `Selected ${sourceLabel} Source record`
                }
                refValue={selectedSource?.ref ?? imageOnePreview?.ref ?? null}
                mediaSrc={
                  candidate
                    ? `${adapter.candidateMediaUrl(
                        character.id,
                        candidate.id,
                        "source",
                      )}?evidence=${refreshNonce}`
                    : null
                }
                previewRetryKey={refreshNonce}
                digestGated={!!candidate}
                previewUnavailableMessage="Preview withheld until Prepare exact preview re-hashes and binds the current bytes."
                emptyMessage={
                  sourceResolution.status === "selected"
                    ? `The selected Source is not eligible. This Recipe Candidate requires the explicit ${sourceLabel} Source Artifact.`
                    : sourceResolution.reason
                }
              >
                {imageOnePreview && (
                  <dl className="mt-3 space-y-2 text-2xs">
                    <EvidenceRow
                      label="Image 1"
                      value={imageOneLabel(imageOnePreview.view, imageOnePreview.provenance)}
                    />
                    <EvidenceRow
                      label="Selected from"
                      value={`managed ${imageOnePreview.view}`}
                    />
                    <EvidenceRow
                      label="Binding"
                      value="Stored record only. Prepare the exact preview to re-observe and bind its current bytes."
                    />
                  </dl>
                )}
                {selectedSource && (
                  <dl className="mt-3 space-y-2 text-2xs">
                    <EvidenceRow
                      label="Artifact hash"
                      value={`sha256:${selectedSource.artifactSha256}`}
                      mono
                    />
                    <EvidenceRow
                      label="Provenance"
                      value={selectedSource.provenance}
                    />
                    <EvidenceRow
                      label="Selected from"
                      value={`managed ${selectedSource.selectedFrom.view}`}
                    />
                    <EvidenceRow
                      label="Bytes"
                      value={selectedSource.byteLength.toLocaleString()}
                      mono
                    />
                    {candidate ? (
                      <EvidenceRow
                        label="Source snapshot"
                        value={`sha256:${candidate.sourceSnapshotSha256}`}
                        mono
                      />
                    ) : (
                      <EvidenceRow
                        label="Binding"
                        value="Stored record only. Prepare the exact preview to re-observe and bind its current bytes."
                      />
                    )}
                  </dl>
                )}
              </ArtifactPanel>

              {supportingAuthorities.map((authority) => (
                <ArtifactPanel
                  key={`${authority.rule.role}:${authority.rule.managedView}`}
                  title={candidate
                    ? `Exact Image ${authority.imageNumber} ${authority.authorityLabel}`
                    : `Required Image ${authority.imageNumber} ${authority.authorityLabel} record`}
                  refValue={authority.ref}
                  mediaSrc={authority.mediaSrc
                    ? authority.mediaSrc
                    : authority.ref
                      ? viewUrl(authority.ref)
                      : null}
                  previewRetryKey={refreshNonce}
                  digestGated={!!candidate && !!authority.artifact}
                  previewUnavailableMessage={`Preview withheld until Prepare exact preview re-hashes and binds the managed ${authority.viewLabel} bytes.`}
                  emptyMessage={`A managed ${authority.viewLabel} reference is required before ${targetLabel} can prepare exact identity + ${authority.authorityLabel} evidence.`}
                >
                  <p className="mt-3 rounded-md border border-accent/35 bg-accent/10 p-2.5 text-2xs leading-relaxed text-fg/80">
                    {authority.description}
                  </p>
                  {authority.artifact && (
                    <dl className="mt-3 space-y-2 text-2xs">
                      <EvidenceRow
                        label="Managed view"
                        value={authority.artifact.managedView}
                      />
                      <EvidenceRow
                        label="Artifact hash"
                        value={`sha256:${authority.artifact.artifactSha256}`}
                        mono
                      />
                      <EvidenceRow
                        label="Bytes"
                        value={authority.artifact.byteLength.toLocaleString()}
                        mono
                      />
                      <EvidenceRow
                        label="Purpose"
                        value={authority.artifact.purpose.replaceAll("-", " ")}
                      />
                    </dl>
                  )}
                </ArtifactPanel>
              ))}

              <ArtifactPanel
                title={
                  candidate
                    ? `Candidate ${targetLabel} replacement target`
                    : `Current ${targetLabel} replacement target`
                }
                refValue={target.ref}
                mediaSrc={
                  candidate?.targetSlot.state === "present"
                    ? `${adapter.candidateMediaUrl(
                        character.id,
                        candidate.id,
                        "target",
                      )}?evidence=${refreshNonce}`
                    : target.ref
                      ? viewUrl(target.ref)
                      : null
                }
                previewRetryKey={refreshNonce}
                digestGated={candidate?.targetSlot.state === "present"}
                emptyMessage={`The ${targetLabel} managed-reference slot is empty. The exact preview will bind that empty target; acceptance creates no image.`}
              >
                <p className="mt-3 rounded-md border border-warm/40 bg-warm/10 p-2.5 text-2xs leading-relaxed text-warm">
                  {target.warning}
                </p>
                {candidate?.targetSlot.state === "present" && (
                  <dl className="mt-3 space-y-2 text-2xs">
                    <EvidenceRow
                      label="Artifact hash"
                      value={`sha256:${candidate.targetSlot.artifactSha256}`}
                      mono
                    />
                    <EvidenceRow
                      label="Bytes"
                      value={candidate.targetSlot.byteLength.toLocaleString()}
                      mono
                    />
                    <EvidenceRow
                      label="Target snapshot"
                      value={`sha256:${candidate.targetSlotSnapshotSha256}`}
                      mono
                    />
                  </dl>
                )}
              </ArtifactPanel>
            </div>

            <section className={cn(PANEL_2, "p-4")}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <PanelTitle as="h3">
                  Exact {workbenchModelName(definition)} package evidence
                </PanelTitle>
                {packageStatus && <Badge tone="warm">{packageStatus}</Badge>}
              </div>
              <dl className="mt-3 grid gap-2 text-2xs lg:grid-cols-2">
                <EvidenceRow
                  label="Package revision"
                  value={packageRevision ?? "Projection unavailable"}
                  mono
                />
                <EvidenceRow
                  label="Operational status"
                  value={packageStatus ?? "Projection unavailable"}
                  mono
                />
                <EvidenceRow
                  label="Model manifest"
                  value={
                    modelManifestSha256
                      ? `sha256:${modelManifestSha256}`
                      : "Projection unavailable"
                  }
                  mono
                />
                <EvidenceRow
                  label="Recipe"
                  value={
                    candidate
                      ? `${candidate.recipe.id}@${candidate.recipe.version}`
                      : `${definition.recipe.id}@${definition.recipe.version}`
                  }
                  mono
                />
                <EvidenceRow
                  label="Fixed seed"
                  value={String(fixedSeed)}
                  mono
                />
              </dl>
            </section>

            {wordsOpen ? (
              <ManagedReferenceWordsPanel
                targetLabel={targetLabel}
                recipeDefault={recipeDefault}
                recipeDefaultSha256={projection?.words?.recipeDefault.exactPromptSha256 ?? null}
                words={words}
                onWordsChange={setWordsDraft}
                editing={wordsEditing}
                onEditingChange={setWordsEditing}
                disabled={!!busy}
                purpose="Prepare exact preview binds exactly these words to the candidate, beside the Image 1 above."
                recipeDefaultChanged={recipeDefaultMoved}
              />
            ) : (
            <>
            <section className={cn(PANEL_2, "p-4")}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <PanelTitle as="h3">
                  Full exact prompt · read only
                </PanelTitle>
                <div className="flex flex-wrap items-center gap-2">
                  {candidateWords && (
                    <Badge tone={candidateWords.promptOrigin === "artist-edited" ? "warm" : "muted"}>
                      {characterManagedReferenceWordsLabel(candidateWords)}
                    </Badge>
                  )}
                  <Badge tone="muted">no enhancer</Badge>
                </div>
              </div>
              <Textarea
                aria-label={`Full exact ${workbenchLabel} prompt`}
                readOnly
                rows={4}
                value={exactPrompt}
                className="mt-3 resize-none font-mono text-meta"
              />
              <div className="mt-2 break-all font-mono text-3xs text-muted">
                prompt sha256:{exactPromptSha256}
              </div>
              {candidateWords?.recipeDefaultPromptSha256 && (
                <div className="mt-1 break-all font-mono text-3xs text-muted">
                  your words replace the Recipe default sha256:{candidateWords.recipeDefaultPromptSha256}
                </div>
              )}
              {candidate && (
                <div className="mt-1 break-all font-mono text-3xs text-muted">
                  candidate sha256:{candidate.candidateSha256} · intent sha256:
                  {candidate.intentSha256}
                </div>
              )}
            </section>
            {redrawOffered && (
              <ManagedReferenceWordsPanel
                title="Words for a new experiment"
                targetLabel={targetLabel}
                recipeDefault={recipeDefault}
                recipeDefaultSha256={projection?.words?.recipeDefault.exactPromptSha256 ?? null}
                words={words}
                onWordsChange={setWordsDraft}
                editing={wordsEditing}
                onEditingChange={setWordsEditing}
                disabled={!!busy}
                purpose="New experiment with these words issues a new candidate with exactly these words, on another recorded seed; the candidate above stays on record as it is."
                recipeDefaultChanged={recipeDefaultMoved}
              />
            )}
            {redrawWaitsForReview && (
              <p className={cn(PANEL_2, "p-3 text-2xs leading-relaxed text-muted")}>
                To draw again with other words, record the Human Review below first (a No records
                the rejection); New experiment with these words then appears here. In Easy,
                Discard · generate a new one draws again straight away.
              </p>
            )}
            </>
            )}

            {projection?.acceptance && (
              <section className="rounded-lg border border-good/40 bg-good/5 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="good">Exact candidate inputs accepted</Badge>
                  <span className="text-2xs text-muted">
                    {projection.acceptance.acceptedAt}
                  </span>
                </div>
                <div className="mt-2 break-all font-mono text-3xs text-muted">
                  acceptance sha256:{projection.acceptance.acceptanceSha256}
                </div>
                <p className="mt-2 text-2xs leading-relaxed text-muted">
                  This records producer acceptance of these exact candidate
                  inputs only. It is not proof that pixels were viewed, creates
                  no output, and records no evaluation.
                </p>
              </section>
            )}

            {projection?.acceptance && (
              <section className={cn(PANEL_2, "p-4")}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <PanelTitle as="h3">
                    Guarded {workbenchModelName(definition)} Run
                  </PanelTitle>
                  <Badge
                    tone={workbenchRunState.tone}
                  >
                    {workbenchRunState.active ? <Spinner /> : null}
                    {workbenchRunState.label}
                  </Badge>
                </div>
                <p className="mt-2 text-2xs leading-relaxed text-muted">
                  This submits the accepted {candidateWords?.promptOrigin === "artist-edited" ? "words (yours)" : "fixed prompt"}, seed, package, model
                  manifest, and frozen {sourceLabel} bytes through the shared VRAM
                  guardian. Completion creates an output candidate only; it does
                  not replace managed {targetLabel}.
                </p>
                {activeRunId && (
                  <dl className="mt-3 grid gap-2 text-2xs lg:grid-cols-2">
                    <EvidenceRow label="Run" value={activeRunId} mono />
                    <EvidenceRow
                      label="Receipt"
                      value={projection.run?.receiptPath ?? `/runs/${activeRunId}`}
                      mono
                    />
                  </dl>
                )}
                {projection.runProjectionError && (
                  <p className="mt-3 rounded-md border border-danger/40 bg-danger/10 p-2.5 text-2xs text-danger">
                    {projection.runProjectionError}
                  </p>
                )}
                {runError && (
                  <p className="mt-3 rounded-md border border-danger/40 bg-danger/10 p-2.5 text-2xs text-danger">
                    {runError}
                  </p>
                )}
              </section>
            )}

            {runOutput && (
              <section className="rounded-lg border border-accent/40 bg-accent/5 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <PanelTitle as="h3">
                    Receipt-bound {targetLabel} output candidate
                  </PanelTitle>
                  <Badge tone={currentLineageAdopted ? "good" : "accent"}>
                    {currentLineageAdopted
                      ? `Adopted as managed ${targetLabel}`
                      : "Not adopted"}
                  </Badge>
                </div>
                <div className="mt-3 grid gap-4 md:grid-cols-[220px_1fr]">
                  <ReceiptBoundOutputPreview
                    alt={`Exact ${runSubject} output candidate`}
                    href={runOutput.output.href}
                    retryKey={refreshNonce}
                  />
                  <dl className="space-y-2 text-2xs">
                    <EvidenceRow
                      label="Output hash"
                      value={`sha256:${runOutput.outputReceipt.sha256}`}
                      mono
                    />
                    <EvidenceRow
                      label="Candidate hash"
                      value={`sha256:${runOutput.outputCandidateSha256}`}
                      mono
                    />
                    <EvidenceRow
                      label="Receipt event"
                      value={runOutput.outputReceipt.eventId}
                      mono
                    />
                    <EvidenceRow
                      label="Bytes"
                      value={runOutput.outputReceipt.byteLength.toLocaleString()}
                      mono
                    />
                    {candidateWords && (
                      <EvidenceRow label="Words" value={wordsFact(candidateWords)} mono />
                    )}
                    <p className="rounded-md border border-warm/40 bg-warm/10 p-2.5 leading-relaxed text-warm">
                      Existence and hashes are technical evidence, not a quality
                      verdict. Review the actual pixels before adoption.
                    </p>
                  </dl>
                </div>
              </section>
            )}

            {runOutput && !runOutput.review && reviewAvailable && (
              <section className={cn(PANEL_2, "p-4")}>
                <PanelTitle as="h3">
                  Human Review · six explicit questions
                </PanelTitle>
                <p className="mt-2 text-2xs leading-relaxed text-muted">
                  Answer against the selected {sourceLabel} Source and this exact output.
                  All Yes is approved; any No is rejected; Unable keeps the
                  result inconclusive. Review never adopts automatically.
                </p>
                {candidateWords && (
                  <p className="mt-2 text-2xs leading-relaxed text-fg/80">
                    Drawn with {candidateWords.promptOrigin === "artist-edited"
                      ? "your words, not the Recipe default"
                      : "the Recipe default words"} ({wordsFact(candidateWords)}).
                  </p>
                )}
                <div className="mt-3 space-y-3">
                  {reviewQuestions.map((question) => (
                    <label
                      key={question.id}
                      className="grid gap-2 rounded-md border border-line/70 bg-[#060916] p-3 lg:grid-cols-[1fr_170px] lg:items-center"
                    >
                      <span className="text-meta leading-relaxed text-fg">
                        {question.question}
                      </span>
                      <Select
                        aria-label={`Response to: ${question.question}`}
                        value={reviewAnswers[question.id]}
                        onChange={(event) =>
                          setReviewAnswers((current) => ({
                            ...current,
                            [question.id]: event.target.value as
                              | CharacterManagedReferenceReviewResponse
                              | "",
                          }))
                        }
                      >
                        <option value="">Choose…</option>
                        <option value="yes">Yes</option>
                        <option value="no">No</option>
                        <option value="unable">Unable</option>
                      </Select>
                    </label>
                  ))}
                </div>
                <div className="mt-3 grid gap-3 lg:grid-cols-2">
                  <label className="text-2xs text-muted">
                    Reviewer identity
                    <TextInput
                      className="mt-1"
                      value={reviewerId}
                      maxLength={200}
                      placeholder="Your name or local producer id"
                      onChange={(event) => setReviewerId(event.target.value)}
                    />
                  </label>
                  <label className="text-2xs text-muted">
                    Review note · optional
                    <Textarea
                      className="mt-1"
                      rows={2}
                      value={reviewNote}
                      maxLength={4_000}
                      onChange={(event) => setReviewNote(event.target.value)}
                    />
                  </label>
                </div>
                <Button
                  className="mt-3"
                  variant="primary"
                  disabled={!canReview}
                  onClick={() => void recordHumanReview()}
                >
                  {busy === "review" ? <Spinner /> : null}
                  Record Human Review
                </Button>
              </section>
            )}

            {runOutput && !runOutput.review && !reviewAvailable && (
              <section className="rounded-lg border border-warm/40 bg-warm/5 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <PanelTitle as="h3">
                    Human Review · six explicit questions
                  </PanelTitle>
                  <Badge tone="warm">read only</Badge>
                </div>
                <p className="mt-2 text-2xs leading-relaxed text-muted">
                  The closed {targetLabel} Recipe defines this exact review
                  protocol, but the application does not expose an exact Human
                  Review endpoint for this lane yet. The questions are visible
                  as evidence only; no review is inferred or recorded.
                </p>
                <ol className="mt-3 space-y-2">
                  {reviewQuestions.map((question, index) => (
                    <li
                      key={question.id}
                      className="rounded-md border border-line/70 bg-[#060916] p-3 text-meta leading-relaxed text-fg"
                    >
                      <span className="mr-2 font-mono text-3xs text-muted">
                        {index + 1}.
                      </span>
                      {question.question}
                    </li>
                  ))}
                </ol>
                <p className="mt-3 rounded-md border border-line bg-black/15 p-2.5 text-2xs leading-relaxed text-muted">
                  Human Review recording unavailable. Adoption also remains
                  unavailable; managed {targetLabel} and Source Artifact authority
                  are unchanged.
                </p>
              </section>
            )}

            {runOutput?.review && (
              <section
                className={`rounded-lg border p-4 ${
                  runOutput.review.verdict === "pass"
                    ? "border-good/40 bg-good/5"
                    : runOutput.review.verdict === "fail"
                      ? "border-danger/40 bg-danger/5"
                      : "border-warm/40 bg-warm/5"
                }`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Badge
                    tone={
                      runOutput.review.verdict === "pass"
                        ? "good"
                        : runOutput.review.verdict === "fail"
                          ? "danger"
                          : "warm"
                    }
                  >
                    {runOutput.review.actor === "agent" ? "Simulated filmmaker review · agent" : "Human Review"} · {runOutput.review.verdict}
                  </Badge>
                  <span className="text-2xs text-muted">
                    {runOutput.review.reviewerId} · {runOutput.review.recordedAt}
                  </span>
                </div>
                <p className="mt-2 text-2xs leading-relaxed text-muted">
                  Disposition: {runOutput.review.disposition}. {currentLineageAdopted
                    ? `These exact bytes are now the current managed ${targetLabel}. No further action is required.`
                    : `This immutable review is output eligibility only; managed ${targetLabel} remains unchanged until a separate explicit adoption.`}
                </p>
                {runOutput.review.note && (
                  <p className="mt-2 text-2xs leading-relaxed text-fg">
                    {runOutput.review.note}
                  </p>
                )}

                {runOutput.review.verdict === "pass" && (
                  <div className="mt-4 rounded-md border border-good/30 bg-black/15 p-3">
                    {currentLineageAdopted ? (
                      <div className="space-y-2">
                        <Badge tone="good">
                          Adopted as managed {targetLabel}
                        </Badge>
                        <p className="text-2xs leading-relaxed text-muted">
                          This Run is complete. Its exact output is current; the
                          prior {targetLabel} is archived and Source Artifact authority
                          did not move.
                        </p>
                      </div>
                    ) : adoptionAvailable ? (
                      <>
                        <label className="text-2xs text-muted">
                          Adopter identity
                          <TextInput
                            className="mt-1"
                            value={adopterId}
                            maxLength={200}
                            placeholder="Your name or local producer id"
                            onChange={(event) => setAdopterId(event.target.value)}
                          />
                        </label>
                        <label className="mt-3 flex items-start gap-2 text-2xs leading-relaxed text-fg">
                          <input
                            type="checkbox"
                            className="mt-0.5"
                            checked={adoptionConfirmed}
                            onChange={(event) =>
                              setAdoptionConfirmed(event.target.checked)
                            }
                          />
                          I explicitly adopt these exact reviewed bytes as the
                          managed {targetLabel} reference. The prior {targetLabel} will be archived;
                          Source Artifact authority will not move.
                        </label>
                        <Button
                          className="mt-3"
                          variant="primary"
                          disabled={!canAdopt}
                          onClick={() => void adoptReviewedOutput()}
                        >
                          {busy === "adopt" ? <Spinner /> : null}
                          Adopt reviewed output as {targetLabel}
                        </Button>
                      </>
                    ) : (
                      <div className="space-y-2">
                        <Badge tone="warm">Adoption unavailable</Badge>
                        <p className="text-2xs leading-relaxed text-muted">
                          This Human Review is evidence only until an exact
                          {" "}{targetLabel} adoption endpoint is exposed. No
                          Character mutation will be attempted.
                        </p>
                      </div>
                    )}
                  </div>
                )}
              </section>
            )}
          </div>

          <footer className="border-t border-line bg-panel-2/35 px-4 py-3 sm:px-5">
            {/* Beside the buttons: in the scrolling body it sat above three panels, out of sight of the words he was editing. */}
            {error && (
              <p role="alert" className="mb-2 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">
                {error}
              </p>
            )}
            {pollNotice && (
              <p className="mb-2 rounded-lg border border-warm/40 bg-warm/10 px-3 py-2 text-xs text-warm">
                {pollNotice}
              </p>
            )}
            {currentLineageAdopted ? (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="primary" onClick={requestClose}>
                    Done · {targetLabel} is current
                  </Button>
                  <Button
                    variant="warm"
                    disabled={!canStartAnotherExperiment}
                    onClick={() => void prepareExactPreview()}
                  >
                    {busy === "issue" ? <Spinner /> : null}
                    Start another {targetLabel} experiment
                  </Button>
                </div>
                <p className="mt-2 text-2xs leading-relaxed text-muted">
                  No further action is required. Starting another experiment
                  creates a new candidate and, only after separate acceptance,
                  a new GPU Run; it is not a continuation of this completed Run.
                </p>
              </>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="warm"
                    disabled={!canIssue}
                    onClick={() => void prepareExactPreview()}
                  >
                    {busy === "issue" ? <Spinner /> : null}
                    Prepare exact preview
                  </Button>
                  <Button
                    variant="primary"
                    disabled={!canAccept}
                    onClick={() => void acceptExactCandidateInputs()}
                  >
                    {busy === "accept" ? <Spinner /> : null}
                    Accept exact candidate inputs
                  </Button>
                  {redrawOffered && (
                    <Button
                      variant="warm"
                      disabled={!canRedrawWithWords}
                      onClick={() => void startWordsExperiment()}
                    >
                      {busy === "issue" ? <Spinner /> : null}
                      New experiment with these words
                    </Button>
                  )}
                  <Button
                    variant="subtle"
                    disabled={!!busy || loading}
                    onClick={() => setRefreshNonce((value) => value + 1)}
                  >
                    Refresh evidence
                  </Button>
                  <Button
                    variant="primary"
                    disabled={!canRun}
                    title={projection?.execution.reason}
                    onClick={() => void runAcceptedCandidate()}
                  >
                    {busy === "run" || workbenchRunState.active ? <Spinner /> : null}
                    {workbenchRunState.active
                      ? workbenchRunState.finalizing
                        ? "Finalizing output"
                        : `Generating with ${workbenchModelName(definition)}`
                      : runOutput
                        ? "Output ready for review"
                        : "Run accepted candidate"}
                  </Button>
                </div>
                <p className="mt-2 text-2xs leading-relaxed text-muted">
                  {projection?.execution.reason ?? "Execution evidence unavailable."} Input acceptance,
                  Run, Human Review, and {targetLabel} adoption remain separate
                  producer actions. Unavailable stages remain read only.
                </p>
              </>
            )}
          </footer>
        </section>
      </div>
    </Portal>
  );
}

type ReviewAnswerDraft<TDefinition extends CharacterManagedReferenceRecipe> =
  Readonly<Record<
    CharacterManagedReferenceReviewQuestionId<TDefinition>,
    CharacterManagedReferenceReviewResponse | ""
  >>;

function reviewQuestionIds<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
): readonly CharacterManagedReferenceReviewQuestionId<TDefinition>[] {
  return definition.review.questions.map(({ id }) => id) as readonly
    CharacterManagedReferenceReviewQuestionId<TDefinition>[];
}

function emptyReviewAnswers<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
): ReviewAnswerDraft<TDefinition> {
  return Object.freeze(Object.fromEntries(
    reviewQuestionIds(definition).map((id) => [id, ""]),
  )) as ReviewAnswerDraft<TDefinition>;
}

function exactReviewAnswers<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  draft: ReviewAnswerDraft<TDefinition>,
): CharacterManagedReferenceReviewAnswers<TDefinition> | null {
  const entries = reviewQuestionIds(definition).map((id) => [
    id,
    draft[id],
  ] as const);
  if (entries.some(([, response]) => response === "")) return null;
  return Object.freeze(Object.fromEntries(entries)) as
    CharacterManagedReferenceReviewAnswers<TDefinition>;
}

type SourceResolution = ReturnType<typeof resolveCharacterSource>;

function exactAllowedSource<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
  candidate: CharacterManagedReferenceCandidate<TDefinition> | null,
  character: Character,
): CharacterSourceArtifact | null {
  if (candidate) return candidate.sourceArtifact;
  // Before issue the panel shows what issue WILL bind: the resolver's answer,
  // so a turn on a record with a reviewed Full Body reads "managed body" here.
  const imageOne = characterManagedReferenceImageOne(definition, character);
  if (
    isValidCharacterSourceArtifact(imageOne) &&
    characterManagedReferenceSourceIsAllowed(
      definition,
      imageOne.selectedFrom.view,
    )
  ) {
    return imageOne;
  }
  return null;
}

function exactTarget<TDefinition extends CharacterManagedReferenceRecipe>(
  candidate: CharacterManagedReferenceCandidate<TDefinition> | null,
  currentTarget: ComfyRef | null,
  targetLabel: string,
): { ref: ComfyRef | null; warning: string } {
  if (candidate?.targetSlot.state === "present") {
    return {
      ref: candidate.targetSlot.ref,
      warning: `This exact hashed ${targetLabel} artifact is the replacement target. Acceptance preserves it and queues no replacement.`,
    };
  }
  if (candidate?.targetSlot.state === "empty") {
    return {
      ref: null,
      warning: `The issued preview binds an empty ${targetLabel} slot. Acceptance records that empty target and creates nothing.`,
    };
  }
  if (currentTarget) {
    return {
      ref: currentTarget,
      warning: `A current ${targetLabel} reference is present. Prepare the exact preview to hash its replacement target; opening this workbench changes nothing.`,
    };
  }
  return {
    ref: null,
    warning: `The ${targetLabel} slot is currently empty. Prepare the exact preview to bind that empty target; opening this workbench creates nothing.`,
  };
}

function ReceiptBoundOutputPreview({
  href,
  alt,
  retryKey,
}: {
  href: string;
  alt: string;
  retryKey: number;
}) {
  const [previewFailed, setPreviewFailed] = useState(false);
  useEffect(() => setPreviewFailed(false), [href, retryKey]);

  if (previewFailed) {
    return (
      <div className="flex aspect-[3/4] w-full flex-col items-center justify-center rounded-md border border-warm/40 bg-warm/10 p-4 text-center">
        <p className="text-meta font-medium text-warm">
          Exact output preview could not be loaded
        </p>
        <p className="mt-2 text-2xs leading-relaxed text-muted">
          The receipt remains recorded, but no substitute pixels will be shown.
          Use Refresh evidence to retry the exact receipt-bound media.
        </p>
      </div>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      key={`${href}:${retryKey}`}
      src={`${href}?evidence=${retryKey}`}
      alt={alt}
      onError={() => setPreviewFailed(true)}
      className="aspect-[3/4] w-full rounded-md border border-line bg-black/40 object-contain"
    />
  );
}

function ArtifactPanel({
  title,
  refValue,
  mediaSrc,
  previewRetryKey,
  digestGated,
  previewUnavailableMessage,
  emptyMessage,
  children,
}: {
  title: string;
  refValue: ComfyRef | null;
  mediaSrc: string | null;
  previewRetryKey: number;
  digestGated: boolean;
  previewUnavailableMessage?: string;
  emptyMessage: string;
  children?: React.ReactNode;
}) {
  const [previewFailed, setPreviewFailed] = useState(false);
  useEffect(() => setPreviewFailed(false), [mediaSrc, previewRetryKey]);

  return (
    <section className={cn(PANEL_2, "min-w-0 p-4")}>
      <PanelTitle as="h3">{title}</PanelTitle>
      {refValue ? (
        <div className="mt-3 grid min-w-0 gap-3 sm:grid-cols-[132px_minmax(0,1fr)]">
          {mediaSrc && !previewFailed ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={`${mediaSrc}:${previewRetryKey}`}
              src={mediaSrc}
              alt={title}
              onError={() => setPreviewFailed(true)}
              className="aspect-[3/4] w-full rounded-md border border-line bg-black/40 object-contain"
            />
          ) : (
            <p className="rounded-md border border-warm/40 bg-warm/10 p-3 text-2xs leading-relaxed text-warm">
              {digestGated
                ? "The exact recorded bytes are unavailable. No live replacement pixels are substituted."
                : previewUnavailableMessage ?? "The current preview could not be loaded."}
            </p>
          )}
          <div className="min-w-0">
                <div
                  className="truncate font-mono text-2xs text-fg"
                  title={refValue.filename}
                >
                  {refValue.filename}
                </div>
                <div
                  className="mt-1 truncate font-mono text-3xs text-muted"
                  title={`${refValue.type}/${refValue.subfolder || "(root)"}`}
                >
                  {refValue.type}/{refValue.subfolder || "(root)"}
                </div>
            {children}
          </div>
        </div>
      ) : (
        <p className="mt-3 rounded-md border border-warm/40 bg-warm/10 p-3 text-2xs leading-relaxed text-warm">
          {emptyMessage}
        </p>
      )}
    </section>
  );
}

function EvidenceRow({
  label,
  value,
  mono,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div className="grid min-w-0 gap-x-3 gap-y-1 sm:grid-cols-[minmax(76px,96px)_minmax(0,1fr)]">
      <dt className="text-muted">{label}</dt>
      <dd
        className={`min-w-0 text-fg ${mono ? "truncate font-mono text-3xs" : "break-words [overflow-wrap:anywhere]"}`}
        title={value}
      >
        {value}
      </dd>
    </div>
  );
}
