"use client";

import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { PoseOverlay } from "@/components/pose-overlay";
import { Portal } from "@/components/ui/portal";
import { Modal } from "@/components/ui/overlay";
import { DETAIL_OVERLAY_COLUMNS_WIDE, DetailCounter, DetailNavButton } from "@/components/ui/detail-overlay";
import { Badge, Fact, Heading, PANEL_2, PanelTitle, SectionLabel, Segmented, Spinner, WELL, buttonClass } from "@/components/ui/primitives";
import { viewUrl } from "@/lib/api-client";
import {
  isCharacterUploadView,
  isCharacterView,
  VIEW_DIMS,
} from "@/lib/projects/character-config";
import {
  characterBaselineReadiness,
  characterReferenceVersionKey,
  isRestorableCharacterReferenceVersion,
} from "@/lib/projects/character-source";
import {
  CHARACTER_FINALIZED_ADAPTERS_URL,
  CHARACTER_TRAINING_RUNS_URL,
  characterCastFormLine,
  characterFinalizedAdapters,
  characterReferenceByteSize,
  characterReferenceHex,
  characterReferencePictureFormat,
  characterReferenceRecordedBytes,
  characterReferenceRunFacts,
  characterReferenceUploadedAt,
  characterReferenceUses,
  characterReferenceZoomPoint,
  type CharacterAdapterLine,
  type CharacterReferenceRunFacts,
} from "@/lib/projects/character-reference-card";
import { subjectWords } from "@/lib/training/training-subject";
import { poseForView } from "@/lib/projects/pose-presets";
import { cn } from "@/lib/utils";
import type {
  CharacterManagedReferenceEngine,
  CharacterManagedReferenceRecipe,
  CharacterManagedReferenceTargetView,
} from "@/lib/projects/character-managed-reference-recipe";
import {
  characterManagedReferenceRecipeForTarget,
  isCharacterManagedReferenceTargetView,
} from "@/lib/projects/character-managed-reference-recipe";
import type {
  Character,
  CharacterLook,
  CharacterManagedReferenceProvenance,
  CharacterReferenceVersion,
  CharacterReferenceView,
  CharacterUploadView,
  CharacterView,
  ComfyRef,
} from "@/lib/projects/types";

/**
 * Every view storage knows. Used for hero resolution and inspect-modal
 * navigation, which must be able to name a view the producer is not shown a tile
 * for — trimming this list made an imported-source hero resolve as "headshot".
 */
export const CHARACTER_REFERENCE_VIEWS: CharacterReferenceView[] = [
  "headshot",
  "body",
  "3q-left",
  "3q-right",
  "side",
  "back",
  "front",
];

/**
 * What the producer is offered, and why these four.
 *
 * They are the Ingredients reference-sheet panels: the card asks for "one clean
 * panel per distinct visual element, characters as close-ups plus turnarounds",
 * which is a close-up (headshot) plus front/side/back. That is the vendor's
 * documented identity mechanism, so these panels have a job.
 *
 * ¾ left/right appear in NO Ingredients role set, are consumed by no render
 * path, and rendered as non-uploadable "generated view" tiles — seven positions
 * where four carry meaning. `front` is the imported-source compatibility slot
 * and keeps its own "Replace imported source" control rather than a tile that
 * looks like a step.
 */
export const CHARACTER_REFERENCE_PACK_VIEWS: CharacterReferenceView[] = [
  "headshot",
  "body",
  "side",
  "back",
];

export const CHARACTER_REFERENCE_LABEL: Record<CharacterReferenceView, string> =
  {
    front: "Imported source",
    "3q-left": "¾ Left",
    "3q-right": "¾ Right",
    body: "Front Full-Body",
    side: "Side",
    back: "Back",
    headshot: "Front Headshot",
  };

/** A pack tile's caption in sentence case (2026-11-17); the record's own names stay in titles, toasts and dialogs. */
const PACK_TILE_LABEL: Partial<Record<CharacterReferenceView, string>> = {
  headshot: "Front headshot",
  body: "Full body",
  side: "Side",
  back: "Back",
};

export type CharacterStudioMode = "easy" | "advanced";

interface ReferencePackProps {
  character: Character;
  /** The engine this machine draws managed views with (2026-09-28); the 5090's Qwen when absent. */
  managedReferenceEngine?: CharacterManagedReferenceEngine;
  mode: CharacterStudioMode;
  baselineReady: boolean;
  pending: Set<CharacterView>;
  failed: Set<CharacterView>;
  inventoryBusy: boolean;
  canUpload: boolean;
  canRestore: boolean;
  showWire: boolean;
  onUpload: (view: CharacterUploadView) => void;
  onRestore: (version: CharacterReferenceVersion) => void;
  /*
   * Returns whether the action was ACCEPTED. The pack closes its own inspect
   * dialog to make way for the workbench, and every refusal path in the parent
   * is a toast plus a bare return -- so with a `void` contract a refusal left
   * the producer looking at nothing. Now the dialog stays put unless something
   * really did take over.
   */
  onOpenManagedReferenceWorkbench?: Partial<
    Record<CharacterManagedReferenceTargetView, () => boolean | Promise<boolean>>
  >;
  /*
   * Whether that callback opens the conditioned workbench or queues a render.
   * The pack receives a bare callback and cannot tell, so before 2026-08-23 it
   * guessed from `mode` and labelled every Advanced tile "Recipe Candidate" —
   * describing an evidence-only workbench over a control that, on headshot and
   * both 3/4 views, fires a z-image render instead. On headshot that render
   * replaces the bound identity photograph.
   */
  /**
   * Why a tile offers no render at all, per view (today: the Full Body over a
   * reviewed Qwen body or the selected source, where a text render would
   * overwrite what every turn reads). The reason renders in place of the
   * button; Upload/Replace and the lightbox stay.
   */
  managedReferenceBlocked?: Partial<
    Record<CharacterManagedReferenceTargetView, string>
  >;
  managedReferenceOpensWorkbench?: Partial<
    Record<CharacterManagedReferenceTargetView, boolean>
  >;
  /*
   * Positions whose Recipe Run finished and was never reviewed.
   *
   * The result is not lost and reopening the workbench reconnects to it without
   * rendering -- but the only control that does so was labelled "Regenerate",
   * so the producer least willing to spend a GPU was the one most likely to
   * think their work was gone. The pack says it plainly instead.
   */
  managedReferenceAwaitingReview?: Partial<
    Record<CharacterManagedReferenceTargetView, boolean>
  >;
  /** Controls on the pack's heading line (the studio's wireframe and scrub), so they cost no row of their own (2026-09-29). */
  headerAction?: React.ReactNode;
}

/**
 * Review the references this branch actually stores without manufacturing an
 * identity verdict. The previous overhaul mixed this browser with a separate
 * seven-view schema and an experimental score. The richer stored views are
 * visible here as read-only evidence. The public surface exposes inventory
 * upload, hash-bound restore, and the registered managed-reference workbenches.
 */
export function ReferencePack({
  character,
  managedReferenceEngine = "qwen-image-edit",
  mode,
  baselineReady,
  pending,
  failed,
  inventoryBusy,
  canUpload,
  canRestore,
  showWire,
  onUpload,
  onRestore,
  onOpenManagedReferenceWorkbench,
  managedReferenceBlocked,
  managedReferenceOpensWorkbench,
  managedReferenceAwaitingReview,
  headerAction,
}: ReferencePackProps) {
  const views = character.views ?? {};
  const [openView, setOpenView] = useState<CharacterReferenceView | null>(null);
  const available = CHARACTER_REFERENCE_VIEWS.filter((view) => views[view]);
  /*
   * ONE UNLOCK RULE (2026-09-05), for the tile and the lightbox alike. A
   * position is offered when its Recipe opens a workbench (the studio said so
   * through managedReferenceOpensWorkbench, from the Recipe's own source rule,
   * so a Side or Back turn is offered on a body-selected record too), or when
   * the confirmed headshot is bound, or for the two baselines that condition on
   * nothing yet. A blocked view is never offered a render.
   */
  const generationUnlockedFor = (view: CharacterReferenceView): boolean =>
    isCharacterManagedReferenceTargetView(view)
    && !managedReferenceBlocked?.[view]
    && (
      (managedReferenceOpensWorkbench?.[view] ?? false)
      || baselineReady
      || view === "headshot"
      || view === "body"
    );
  const openViewWorkbench =
    openView && isCharacterManagedReferenceTargetView(openView) && generationUnlockedFor(openView)
      ? onOpenManagedReferenceWorkbench?.[openView]
      : undefined;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <SectionLabel as="h4">
          Reference pack
        </SectionLabel>
        <span className="text-meta text-muted">
          {mode === "advanced"
            ? "upload + restore inventory · registered roles expose receipt-bound Recipe workbenches"
            : baselineReady
              // On the Spark a blocked position waits for a Front Full-Body upload, so "generate any" would be false there (2026-09-28).
              ? managedReferenceEngine === "flux2-klein-base"
                && CHARACTER_REFERENCE_PACK_VIEWS.some((view) => isCharacterManagedReferenceTargetView(view) && !!managedReferenceBlocked?.[view])
                ? "Face confirmed · upload a full-body picture to draw the other sides"
                : "Face confirmed · regenerate or replace any picture"
              // Says what is missing without implying a locked door. The Front
              // Full-Body is optional; only a confirmed headshot is needed,
              // because generation conditions on that exact image.
              : "Confirm a front headshot as the identity picture to draw the other sides"}
        </span>
        {headerAction && <div className="ml-auto self-center">{headerAction}</div>}
      </div>

      <div className="grid max-w-[46rem] grid-cols-2 gap-3 sm:grid-cols-4">
        {CHARACTER_REFERENCE_PACK_VIEWS.map((view) => {
          const image = views[view] ?? null;
          const managed = isCharacterView(view);
          const writable = isCharacterUploadView(view);
          const registeredRecipe = isCharacterManagedReferenceTargetView(view);
          const blockedReason = registeredRecipe ? managedReferenceBlocked?.[view] ?? null : null;
          const generationUnlocked = generationUnlockedFor(view);
          const tileAwaitingReview = !!managedReferenceAwaitingReview?.[
            view as CharacterManagedReferenceTargetView
          ];
          const openManagedReferenceWorkbench =
            registeredRecipe && generationUnlocked
              ? onOpenManagedReferenceWorkbench?.[view]
              : undefined;
          const opensWorkbench =
            registeredRecipe && (managedReferenceOpensWorkbench?.[view] ?? false);
          const replacesIdentitySource = view === "headshot" && !!image;
          const isPending = managed && pending.has(view);
          const isUpload = image?.filename.startsWith("upload-") ?? false;

          return (
            <div key={view} className="group relative min-w-0">
              <button
                type="button"
                onClick={() => {
                  if (image) setOpenView(view);
                  else if (writable && canUpload) onUpload(view);
                }}
                disabled={
                  !image && (!writable || !canUpload || inventoryBusy)
                }
                title={
                  image
                    ? `Open ${CHARACTER_REFERENCE_LABEL[view]} for review`
                    : writable && canUpload
                      ? `Upload ${CHARACTER_REFERENCE_LABEL[view]} inventory`
                      : writable
                        ? `${CHARACTER_REFERENCE_LABEL[view]} accepts uploaded inventory; upload is unavailable right now`
                      : `${CHARACTER_REFERENCE_LABEL[view]} is not present; recovery writes do not manage this slot`
                }
                className="focusable relative block aspect-[3/4] w-full overflow-hidden rounded-xl bg-bg shadow-[0_18px_40px_-24px_rgb(0_0_0/0.9)] ring-1 ring-line transition hover:ring-accent/50 disabled:cursor-default disabled:hover:ring-line"
              >
                {image ? (
                  <>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={viewUrl(image)}
                      alt={CHARACTER_REFERENCE_LABEL[view]}
                      className="h-full w-full object-cover transition-transform duration-700 group-hover:scale-[1.03]"
                    />
                    {showWire &&
                      character.pose?.views &&
                      managed &&
                      view !== "headshot" && (
                        <PoseOverlay
                          joints={poseForView(character.pose, view)}
                          sourceAspect={
                            VIEW_DIMS[view].width / VIEW_DIMS[view].height
                          }
                        />
                      )}
                  </>
                ) : (
                  <span className="grid h-full place-items-center bg-[radial-gradient(ellipse_at_50%_35%,var(--color-panel-2),var(--color-bg)_75%)] p-2 text-center text-meta text-muted">
                    {isPending ? (
                      <Spinner />
                    ) : managed && failed.has(view) ? (
                      <span className="text-danger">failed</span>
                    ) : !writable ? (
                      // "not preserved" is storage language. The producer is
                      // being told this view is generated rather than uploaded.
                      "generated view"
                    ) : canUpload ? (
                      <span className="flex flex-col items-center gap-2">
                        <span aria-hidden className="grid size-9 place-items-center rounded-full text-lg leading-none ring-1 ring-current">+</span>
                        upload
                      </span>
                    ) : (
                      "upload unavailable"
                    )}
                  </span>
                )}

                {isPending && image && (
                  <span className="absolute inset-0 grid place-items-center bg-bg/60 text-accent">
                    <Spinner />
                  </span>
                )}

                {image && !isPending && (
                  <span
                    className={`absolute left-2 top-2 inline-flex max-w-[calc(100%-1rem)] items-center gap-1.5 rounded-full px-2 py-0.5 text-2xs font-semibold ring-1 ring-inset ring-white/10 backdrop-blur-md ${
                      tileAwaitingReview
                        ? "bg-accent/90 text-black"
                        : isUpload || mode === "easy" || character.viewProvenance?.[view]
                          ? "bg-bg/75 text-good"
                          : "bg-bg/75 text-warm"
                    }`}
                  >
                    <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-current" />
                    {/*
                      A finished, un-reviewed Run outranks "Ready" on this tile.
                      "Ready" is what the pack said while a result sat waiting,
                      which is how a producer concluded it had been lost -- there
                      was nothing anywhere saying otherwise until they opened the
                      one control that reads like it spends a render.
                    */}
                    {tileAwaitingReview
                      ? "review waiting"
                      : mode === "easy"
                      ? "Ready"
                      : isUpload
                        ? "uploaded artifact"
                        : character.viewProvenance?.[view]
                          ? "reviewed · adopted"
                          : managed || registeredRecipe
                            ? "generated · review pending"
                            : "preserved · read-only"}
                  </span>
                )}
              </button>

              <div className="mt-1.5 truncate text-meta font-medium text-fg" title={CHARACTER_REFERENCE_LABEL[view]}>
                {PACK_TILE_LABEL[view] ?? CHARACTER_REFERENCE_LABEL[view]}
              </div>

              {openManagedReferenceWorkbench && (
                <button
                  type="button"
                  onClick={openManagedReferenceWorkbench}
                  className={buttonClass(replacesIdentitySource && mode === "advanced" ? "warm" : "subtle", "xs", "mt-1.5 w-full")}
                  title={opensWorkbench
                    ? `Open the evidence-only ${CHARACTER_REFERENCE_LABEL[view]} Recipe Candidate workbench`
                    : replacesIdentitySource
                      ? `Render a new ${CHARACTER_REFERENCE_LABEL[view]} and REPLACE the bound identity photograph`
                      : `Render ${CHARACTER_REFERENCE_LABEL[view]}`}
                >
                  {/* Easy says what the press makes; Advanced names the lane it opens (its title says so in both). */}
                  {opensWorkbench && mode === "advanced" ? (
                    <span>Recipe Candidate</span>
                  ) : replacesIdentitySource && mode === "advanced" ? (
                    <span>Replace identity</span>
                  ) : (
                    <span>{image ? "Regenerate" : "Generate"}</span>
                  )}
                </button>
              )}

              {/* "setup required" read as a locked step in a setup sequence.
                  These positions are creative tools, and the only thing they
                  wait on is the image they are GENERATED FROM. Say that. */}
              {registeredRecipe && blockedReason && (
                <div
                  className="mt-1.5 text-2xs leading-snug text-muted"
                  title={blockedReason}
                >
                  {blockedReason}
                </div>
              )}
              {registeredRecipe && !blockedReason && !generationUnlocked && (
                <div className="mt-1.5 flex items-center gap-1.5 text-2xs text-muted">
                  <span aria-hidden className="size-1.5 rounded-full bg-warm" />
                  needs identity source
                </div>
              )}

              {!inventoryBusy && image && writable && canUpload && (
                <div className="absolute right-2 top-2 hidden gap-1 group-hover:flex group-focus-within:flex">
                  <MiniAction
                    label={`Replace ${CHARACTER_REFERENCE_LABEL[view]} with an upload`}
                    onClick={() => onUpload(view)}
                  >
                    ↑
                  </MiniAction>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {openView && views[openView] && (
        <Portal>
          <CharacterReferenceDetail
            character={character}
            managedReferenceEngine={managedReferenceEngine}
            mode={mode}
            view={openView}
            image={views[openView]!}
            available={available}
            provenance={character.viewProvenance?.[openView]}
            versions={(character.versions ?? []).filter(
              (version) => version.view === openView,
            )}
            onNavigate={setOpenView}
            onClose={() => setOpenView(null)}
            onUpload={
              isCharacterUploadView(openView) && canUpload
                ? () => {
                    setOpenView(null);
                    onUpload(openView);
                  }
                : undefined
            }
            onOpenGenerationWorkbench={
              openViewWorkbench
                ? async () => {
                    // Close only once the workbench has actually taken over.
                    if (await openViewWorkbench()) setOpenView(null);
                  }
                : undefined
            }
            awaitingReview={
              managedReferenceAwaitingReview?.[
                openView as CharacterManagedReferenceTargetView
              ] ?? false
            }
            onRestore={
              isCharacterUploadView(openView) && canRestore && !inventoryBusy
                ? onRestore
                : undefined
            }
          />
        </Portal>
      )}
    </div>
  );
}

function MiniAction({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      className="focusable grid size-7 place-items-center rounded-full bg-bg/75 text-xs text-fg ring-1 ring-inset ring-white/10 backdrop-blur-md hover:bg-accent hover:text-bg"
    >
      {children}
    </button>
  );
}

/*
 * THE CHARACTER CARD (2026-11-16). The owner: "rework the character canvas modal ... it needs to have more data and
 * look cutting edge ... users will be here a lot and showing off their characters so we have to make it look good".
 *
 * The picture is the hero, Fit or 1:1 (a press on the picture opens 1:1 on that spot, to check the face, the hands
 * and the edges, where extra figures hide), with every picture of the character on a filmstrip under it: the
 * reference pack's views and the looks that have a picture. Beside it, the character (name, the cast form as
 * recorded, the studio's own Ready rule, and a trained adapter only when one is finalized), then what the record
 * keeps about this one picture, the plain answer first: the picture (its pixels, format, size and SHA-256, read from
 * the file and checked against the bytes the record wrote down), how it was made (the adopted Run's receipt: engine,
 * Recipe, seed, the picture it was drawn from and the exact words), what binds it, and every recorded id in one
 * disclosure. Where the record keeps nothing, it says "not recorded"; nothing is guessed, scored or described.
 *
 * It is the shared Modal (Esc, the backdrop, the focus trap and the scroll lock are its), on the detail overlay's
 * parts, so it reads as one family with the Lab's Quick look. ← → walk the filmstrip, F switches Fit and 1:1. Every
 * action is the one it was, with the same callbacks: Regenerate (or Review the waiting result), Replace with my
 * image, Restore and Close. A look is shown read-only; its own controls stay in Look plans.
 */
const CARD_TITLE_ID = "character-reference-card-name";
const CARD_PICTURE_ID = "character-reference-card-picture";

type CharacterCardItem =
  | { readonly kind: "view"; readonly key: string; readonly view: CharacterReferenceView; readonly ref: ComfyRef; readonly label: string }
  | { readonly kind: "look"; readonly key: string; readonly look: CharacterLook; readonly ref: ComfyRef; readonly label: string };

const refKey = (ref: ComfyRef) => `${ref.type}/${ref.subfolder}/${ref.filename}`;
const isCharacterReferenceViewName = (value: string): value is CharacterReferenceView =>
  (CHARACTER_REFERENCE_VIEWS as string[]).includes(value);

function when(iso: string | null | undefined): string {
  if (!iso) return "not recorded";
  const at = new Date(iso);
  return Number.isFinite(at.getTime()) ? at.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : iso;
}

/** One read the card makes, by key: its answer for the key on show, never a previous key's. */
function useCardRead<T>(key: string | null, read: (signal: AbortSignal) => Promise<T>): { readonly value: T | null; readonly error: string | null; readonly reading: boolean } {
  const [state, setState] = useState<{ readonly key: string; readonly value: T | null; readonly error: string | null } | null>(null);
  const reader = useRef(read);
  reader.current = read;
  useEffect(() => {
    if (key === null) return;
    const controller = new AbortController();
    reader.current(controller.signal)
      .then((value) => { if (!controller.signal.aborted) setState({ key, value, error: null }); })
      .catch((cause: unknown) => { if (!controller.signal.aborted) setState({ key, value: null, error: cause instanceof Error ? cause.message : String(cause) }); });
    return () => controller.abort();
  }, [key]);
  const shown = key !== null && state?.key === key ? state : null;
  return { value: shown?.value ?? null, error: shown?.error ?? null, reading: key !== null && shown === null };
}

interface CharacterCardFile {
  readonly byteLength: number;
  readonly format: string | null;
  /** Null where the browser offers no hashing (crypto.subtle needs a secure address). */
  readonly sha256: string | null;
  readonly modified: string | null;
}

/** The picture's own bytes, as the overlay's <img> loaded them (the view route answers 304 from the browser's copy). */
async function readCharacterCardFile(ref: ComfyRef, signal: AbortSignal): Promise<CharacterCardFile> {
  const response = await fetch(viewUrl(ref), { signal });
  if (!response.ok) throw new Error(`the file answered ${response.status}`);
  const buffer = await response.arrayBuffer();
  const subtle = globalThis.crypto?.subtle;
  return {
    byteLength: buffer.byteLength,
    format: characterReferencePictureFormat(new Uint8Array(buffer)),
    sha256: subtle ? characterReferenceHex(await subtle.digest("SHA-256", buffer)) : null,
    modified: response.headers.get("last-modified"),
  };
}

/** The adopted Run's receipt, read for how the picture was made (a pure Glass Box read). */
async function readCharacterCardRun(runId: string, signal: AbortSignal): Promise<CharacterReferenceRunFacts | null> {
  const response = await fetch(`/api/receipts/${encodeURIComponent(runId)}`, { cache: "no-store", signal });
  if (!response.ok) throw new Error(`the receipt answered ${response.status}`);
  return characterReferenceRunFacts(await response.json());
}

/** The finalized adapters of this character: the registry first, and the training runs only when it lists any. */
async function readCharacterCardAdapters(characterId: string, signal: AbortSignal): Promise<readonly CharacterAdapterLine[]> {
  const listed = await fetch(CHARACTER_FINALIZED_ADAPTERS_URL, { cache: "no-store", signal });
  if (!listed.ok) throw new Error(`the adapter registry answered ${listed.status}`);
  const adapters = (await listed.json()) as { adapters?: unknown };
  if (!Array.isArray(adapters.adapters) || adapters.adapters.length === 0) return [];
  const runs = await fetch(CHARACTER_TRAINING_RUNS_URL, { cache: "no-store", signal });
  if (!runs.ok) throw new Error(`the training runs answered ${runs.status}`);
  return characterFinalizedAdapters(adapters, await runs.json(), characterId);
}

/** A labelled stat in the picture's tiles. */
function CardStat({ label, value, title, tone }: { label: string; value: string; title?: string; tone?: "warm" | "muted" }) {
  return (
    <div className={cn(PANEL_2, "min-w-0 px-2.5 py-2")}>
      <dt className="text-3xs uppercase tracking-wider text-muted">{label}</dt>
      <dd title={title ?? value} className={cn("mt-0.5 truncate font-mono text-meta", tone === "warm" ? "text-warm" : tone === "muted" ? "text-muted" : "text-fg")}>
        {value}
      </dd>
    </div>
  );
}

/** One section of the card's column: a caps label and what is under it. */
function CardSection({ label, children, ...rest }: { label: string; children: React.ReactNode } & React.HTMLAttributes<HTMLElement>) {
  return (
    <section className="space-y-2" {...rest}>
      <SectionLabel as="h4">{label}</SectionLabel>
      {children}
    </section>
  );
}

export function CharacterReferenceDetail({
  character,
  managedReferenceEngine = "qwen-image-edit",
  mode = "advanced",
  view,
  image,
  available,
  provenance,
  versions,
  onNavigate,
  onClose,
  onUpload,
  onOpenGenerationWorkbench,
  awaitingReview,
  onRestore,
}: {
  character: Character;
  managedReferenceEngine?: CharacterManagedReferenceEngine;
  mode?: CharacterStudioMode;
  view: CharacterReferenceView;
  image: ComfyRef;
  available: CharacterReferenceView[];
  provenance?: CharacterManagedReferenceProvenance | null;
  versions: CharacterReferenceVersion[];
  onNavigate: (view: CharacterReferenceView) => void;
  onClose: () => void;
  onUpload?: () => void;
  onOpenGenerationWorkbench?: () => void | Promise<void>;
  /** A finished Run for this position that nobody has reviewed yet. */
  awaitingReview?: boolean;
  onRestore?: (version: CharacterReferenceVersion) => void;
}) {
  /* A look on show instead of the view (read-only here); null shows the view the parent holds. */
  const [lookId, setLookId] = useState<string | null>(null);
  const [oneToOne, setOneToOne] = useState(false);
  const [natural, setNatural] = useState<{ readonly key: string; readonly width: number; readonly height: number } | null>(null);
  const [copied, setCopied] = useState<{ readonly text: string; readonly ok: boolean } | null>(null);
  const stage = useRef<HTMLDivElement | null>(null);
  /* Where 1:1 opens, from 0 to 1 on each axis: the spot a press on the fitted picture landed on. */
  const zoomAt = useRef<{ x: number; y: number } | null>(null);

  const looks = (character.looks ?? []).filter((entry): entry is CharacterLook & { image: ComfyRef } => !!entry.image);
  const look = lookId ? looks.find((entry) => entry.id === lookId) ?? null : null;
  const strip: CharacterCardItem[] = [
    ...available.flatMap((entry): CharacterCardItem[] => {
      const ref = entry === view ? image : character.views?.[entry];
      return ref ? [{ kind: "view", key: `view:${entry}`, view: entry, ref, label: CHARACTER_REFERENCE_LABEL[entry] }] : [];
    }),
    ...looks.map((entry): CharacterCardItem => ({ kind: "look", key: `look:${entry.id}`, look: entry, ref: entry.image, label: entry.name })),
  ];
  const currentKey = look ? `look:${look.id}` : `view:${view}`;
  const index = Math.max(0, strip.findIndex((item) => item.key === currentKey));
  const hasMany = strip.length > 1;
  const previous = strip[(index - 1 + strip.length) % strip.length];
  const next = strip[(index + 1) % strip.length];
  const go = (item: CharacterCardItem | undefined) => {
    if (!item) return;
    if (item.kind === "look") {
      setLookId(item.look.id);
      return;
    }
    setLookId(null);
    if (item.view !== view) onNavigate(item.view);
  };

  const shown = look?.image ?? image;
  const shownKey = refKey(shown);
  const shownLabel = look ? look.name : CHARACTER_REFERENCE_LABEL[view];
  const uploaded = !look && image.filename.startsWith("upload-");
  const uploadedAt = uploaded ? characterReferenceUploadedAt(image.filename) : null;
  const recipe = characterManagedReferenceRecipeForTarget(view, managedReferenceEngine);
  const hasRestorableVersions = versions.some(
    isRestorableCharacterReferenceVersion,
  );
  const readiness = characterBaselineReadiness(character);
  const formLine = characterCastFormLine(character.castForm);
  const pronoun = subjectWords(character.castForm?.pronoun);

  const file = useCardRead(shownKey, (signal) => readCharacterCardFile(shown, signal));
  const runId = look ? null : provenance?.runId ?? null;
  const run = useCardRead(runId, (signal) => readCharacterCardRun(runId ?? "", signal));
  const adapters = useCardRead(character.id, (signal) => readCharacterCardAdapters(character.id, signal));

  const lookProvenance = look?.imageProvenance ?? null;
  const recorded = look
    ? lookProvenance
      ? [{ sha256: lookProvenance.artifactSha256, byteLength: lookProvenance.byteLength, where: "the look's reviewed adoption", at: lookProvenance.adoptedAt }]
      : []
    : characterReferenceRecordedBytes(character, view, image, provenance);
  const fileSha = file.value?.sha256 ?? null;
  const uses = look ? [] : characterReferenceUses(character, view, image, fileSha ?? recorded[0]?.sha256 ?? null);
  const size = natural?.key === shownKey ? natural : null;
  const sized = size !== null;
  const facts = run.value;
  const words = facts?.words ?? null;

  /* 1:1 opens on the spot that was pressed (the middle from the keyboard), and on each picture walked to while in it. */
  useEffect(() => {
    if (!oneToOne) return;
    const box = stage.current;
    const at = zoomAt.current ?? { x: 0.5, y: 0.5 };
    zoomAt.current = null;
    if (!box) return;
    box.scrollLeft = Math.max(0, at.x * box.scrollWidth - box.clientWidth / 2);
    box.scrollTop = Math.max(0, at.y * box.scrollHeight - box.clientHeight / 2);
  }, [oneToOne, shownKey, sized]);

  /* ← → walk the filmstrip and F switches Fit and 1:1; Esc is the Modal's. A key with a modifier is the browser's. */
  const key = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "ArrowLeft" && hasMany) {
      event.preventDefault();
      go(previous);
    } else if (event.key === "ArrowRight" && hasMany) {
      event.preventDefault();
      go(next);
    } else if (event.key === "f" || event.key === "F") {
      event.preventDefault();
      setOneToOne((value) => !value);
    }
  };
  const zoom = (event: React.MouseEvent<HTMLImageElement>) => {
    if (oneToOne) {
      setOneToOne(false);
      return;
    }
    const picture = event.currentTarget;
    const box = picture.getBoundingClientRect();
    zoomAt.current = characterReferenceZoomPoint(box, { width: picture.naturalWidth, height: picture.naturalHeight }, { x: event.clientX, y: event.clientY });
    setOneToOne(true);
  };
  const copyWords = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied({ text, ok: true });
    } catch {
      setCopied({ text, ok: false });
    }
  };

  const headline = look
    ? lookProvenance
      ? `A look's picture, adopted after review on ${when(lookProvenance.adoptedAt)}.`
      : "A look's picture. No reviewed adoption is recorded for it."
    : uploaded
      ? uploadedAt
        ? `Uploaded on ${when(uploadedAt)}.`
        : "Uploaded. Its file name keeps no upload time."
      : provenance
        ? `Generated, reviewed and adopted on ${when(provenance.adoptedAt)}.`
        : "Generated. No reviewed adoption is recorded for it, so its Run is not known here.";

  return (
    <Modal open onClose={onClose} labelledBy={`${CARD_TITLE_ID} ${CARD_PICTURE_ID}`} className="max-w-none! w-[min(96vw,1640px)] overflow-hidden">
      <div
        data-character-reference-card={look ? `look:${look.id}` : view}
        tabIndex={-1}
        data-autofocus
        onKeyDown={key}
        className={cn("grid outline-none lg:h-[86vh]", DETAIL_OVERLAY_COLUMNS_WIDE)}
      >
        <div className="flex min-h-0 min-w-0 flex-col gap-3 p-3 sm:p-4">
          <div className="relative h-[min(68vh,640px)] min-h-0 overflow-hidden rounded-lg bg-[radial-gradient(ellipse_at_50%_30%,var(--color-panel-2),var(--color-bg)_72%)] ring-1 ring-inset ring-line lg:h-auto lg:flex-1">
            <div
              ref={stage}
              data-character-reference-stage={oneToOne ? "1:1" : "fit"}
              className={cn("absolute inset-0", oneToOne ? "overflow-auto" : "overflow-hidden")}
            >
              <div className={cn("flex min-h-full min-w-full", oneToOne ? "" : "h-full w-full items-center justify-center p-4")}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={viewUrl(shown)}
                  alt={`${character.name} ${shownLabel}`}
                  onLoad={(event) => setNatural({ key: shownKey, width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })}
                  onClick={zoom}
                  className={oneToOne ? "m-auto block max-w-none cursor-zoom-out" : "h-full w-full cursor-zoom-in object-contain drop-shadow-2xl"}
                />
              </div>
            </div>
            <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-start justify-between gap-2 p-2.5">
              <span className="inline-flex min-w-0 items-center gap-2 rounded-full bg-black/65 px-2.5 py-1 text-2xs backdrop-blur-sm">
                <span className="truncate font-semibold uppercase tracking-wider text-fg">{shownLabel}</span>
                {size && <span className="shrink-0 font-mono text-muted">{`${size.width} × ${size.height}`}</span>}
              </span>
              <div className="pointer-events-auto shrink-0 rounded-md bg-black/65 backdrop-blur-sm">
                <Segmented
                  label="Picture size"
                  semantics="pressed"
                  value={oneToOne ? "1:1" : "fit"}
                  options={[
                    { id: "fit", label: "Fit", title: "The whole picture in the window (F)" },
                    { id: "1:1", label: "1:1", title: "Its own pixels: the face, the hands and the edges (F)" },
                  ]}
                  onChange={(value) => setOneToOne(value === "1:1")}
                />
              </div>
            </div>
            {hasMany && (
              <>
                <DetailNavButton label={`Previous: ${previous.label}`} side="left" onClick={() => go(previous)}>
                  ‹
                </DetailNavButton>
                <DetailNavButton label={`Next: ${next.label}`} side="right" onClick={() => go(next)}>
                  ›
                </DetailNavButton>
                <DetailCounter index={index} total={strip.length} />
              </>
            )}
          </div>

          <nav aria-label={`${character.name}'s pictures`} className="shrink-0">
            <div className="mb-1.5 flex items-baseline justify-between gap-3">
              <SectionLabel as="p">
                {`${available.length} view${available.length === 1 ? "" : "s"}${looks.length ? ` · ${looks.length} look${looks.length === 1 ? "" : "s"}` : ""}`}
              </SectionLabel>
              <p className="min-w-0 truncate text-2xs text-muted">
                Press the picture or F for 1:1: the face, the hands and the edges, where extra figures hide.
              </p>
            </div>
            <ol className="flex gap-2 overflow-x-auto pb-1">
              {strip.map((item) => {
                const active = item.key === currentKey;
                const adopted = item.kind === "view" ? !!character.viewProvenance?.[item.view] : !!item.look.imageProvenance;
                return (
                  <li key={item.key} className="shrink-0">
                    <button
                      type="button"
                      data-character-card-item={item.key}
                      aria-current={active ? "true" : undefined}
                      title={item.kind === "look" ? `Look · ${item.label}` : item.label}
                      onClick={() => go(item)}
                      className="focusable group block w-16 rounded-md text-left"
                    >
                      <span className={cn("relative block aspect-[3/4] overflow-hidden rounded-md bg-bg ring-inset transition", active ? "ring-2 ring-accent shadow-[0_0_18px_-4px_var(--color-accent)]" : "opacity-70 ring-1 ring-line group-hover:opacity-100 group-hover:ring-line-strong")}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={viewUrl(item.ref)} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />
                        {item.kind === "look" && (
                          <span className="absolute left-1 top-1 rounded bg-black/70 px-1 text-3xs uppercase tracking-wide text-warm">look</span>
                        )}
                        {adopted && <span aria-hidden className="absolute bottom-1 right-1 size-1.5 rounded-full bg-good" />}
                      </span>
                      <span className={cn("mt-1 block truncate text-3xs uppercase tracking-wider", active ? "text-fg" : "text-muted")}>
                        {item.label}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </nav>
        </div>

        <aside className="flex min-h-0 min-w-0 flex-col border-t border-line bg-panel-2/25 lg:border-l lg:border-t-0">
          <header className="shrink-0 space-y-2 border-b border-line px-4 pb-3 pt-4">
            <div className="min-w-0">
              <SectionLabel as="p">Character</SectionLabel>
              <Heading as="h2" id={CARD_TITLE_ID} className="truncate">
                {character.name}
              </Heading>
              <p
                className="truncate text-meta text-muted"
                title={formLine
                  ? "The cast form recorded for this character: pronoun, form and what it is"
                  : "No cast form is recorded. Record one in the studio: the Director's look pass casts only a character whose form is recorded."}
              >
                {formLine ?? "Form not recorded"}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone={readiness.ready ? "good" : "warm"}>
                {readiness.ready ? "Ready" : "Needs an identity source"}
              </Badge>
              {(adapters.value ?? []).map((adapter) => (
                <span
                  key={adapter.sha256}
                  data-character-adapter={adapter.sha256}
                  title={`Trained adapter ${adapter.sha256.slice(0, 12)}, finalized in Train → Use${adapter.reason ? ` (“${adapter.reason}”)` : ""}. Text → Video's Who's in it lists it, and “${adapter.trigger}” in your words calls ${pronoun.object} up.`}
                >
                  <Badge tone="accent">◆ {adapter.name}</Badge>
                </span>
              ))}
            </div>
          </header>

          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3">
            <div>
              <div className="flex items-baseline justify-between gap-2">
                <PanelTitle as="h3" id={CARD_PICTURE_ID} className="truncate">
                  {look ? `Look · ${look.name}` : CHARACTER_REFERENCE_LABEL[view]}
                </PanelTitle>
                <span className="shrink-0 font-mono text-2xs text-muted">{`${index + 1} / ${strip.length}`}</span>
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1">
                {look ? (
                  <Badge tone="muted">Look plan</Badge>
                ) : (
                  <Badge tone={uploaded ? "good" : "accent"}>{uploaded ? "Uploaded" : "Generated"}</Badge>
                )}
                {(look ? lookProvenance : provenance) && <Badge tone="good">Adopted after review</Badge>}
                {!look && !uploaded && !provenance && <Badge tone="warm">Adoption not recorded</Badge>}
                {uses.some((use) => use.label === "Identity source") && <Badge tone="good">Identity source</Badge>}
                {look && character.defaultLookId === look.id && <Badge tone="good">Default look</Badge>}
                {!look && awaitingReview && <Badge tone="accent">Review waiting</Badge>}
              </div>
              <p className="mt-1.5 text-meta leading-relaxed text-muted">{headline}</p>
            </div>

            <CardSection label="The picture" data-character-card-section="picture">
              <dl className="grid grid-cols-2 gap-1.5">
                <CardStat label="Pixels" value={size ? `${size.width} × ${size.height}` : "reading…"} tone={size ? undefined : "muted"} />
                <CardStat
                  label="Format"
                  value={file.value ? file.value.format ?? "not recognised" : file.error ? "not read" : "reading…"}
                  tone={file.value?.format ? undefined : "muted"}
                />
                <CardStat
                  label="File size"
                  value={file.value ? characterReferenceByteSize(file.value.byteLength) : file.error ? "not read" : "reading…"}
                  title={file.value ? `${new Intl.NumberFormat().format(file.value.byteLength)} bytes` : undefined}
                  tone={file.value ? undefined : "muted"}
                />
                <CardStat
                  label="SHA-256"
                  value={fileSha ? `${fileSha.slice(0, 12)}…` : file.value ? "not hashed here" : file.error ? "not read" : "reading…"}
                  title={fileSha ?? undefined}
                  tone={fileSha ? undefined : "muted"}
                />
              </dl>
              {file.error && <p className="text-2xs text-muted">The file could not be read ({file.error}), so its format, size and hash are not shown.</p>}
              {file.value && !fileSha && <p className="text-2xs text-muted">This browser address offers no hashing, so the file&rsquo;s SHA-256 is not read here.</p>}
              {fileSha && recorded.map((entry) => entry.sha256 === fileSha ? (
                <p key={entry.where} className="text-2xs text-good">{`✓ The same bytes recorded at ${entry.where} (${when(entry.at)}).`}</p>
              ) : (
                <p key={entry.where} className="text-2xs text-warm">{`These bytes differ from the ones recorded at ${entry.where} (${entry.sha256.slice(0, 12)}…, ${when(entry.at)}).`}</p>
              ))}
              {fileSha && recorded.length === 0 && (
                <p className="text-2xs text-muted">No bytes are recorded for this picture; its hash is read from the file now.</p>
              )}
            </CardSection>

            <CardSection label="How it was made" data-character-card-section="made">
              {look ? (
                lookProvenance ? (
                  <dl className="space-y-1.5 text-meta">
                    <Fact label="Adopted" value={when(lookProvenance.adoptedAt)} />
                    <Fact label="Adopted by" value={lookProvenance.adopterId} />
                    <Fact label="Run" value={lookProvenance.runId} mono />
                  </dl>
                ) : (
                  <p className="text-meta text-muted">Not recorded: no reviewed adoption names this look picture&rsquo;s Run.</p>
                )
              ) : uploaded ? (
                <p className="text-meta text-muted">An uploaded picture: no Run, Recipe, seed or words made it.</p>
              ) : !provenance ? (
                <p className="text-meta text-muted">
                  Not recorded: no reviewed adoption names this picture&rsquo;s Run, so its engine, seed and words are not known here.
                </p>
              ) : (
                <>
                  {run.reading && <p className="text-2xs text-muted">Reading the Run&rsquo;s receipt…</p>}
                  {run.error && <p className="text-2xs text-muted">{`The Run's receipt could not be read (${run.error}); the adoption below is the character's own record.`}</p>}
                  {!run.reading && !run.error && !facts && (
                    <p className="text-2xs text-muted">The Run&rsquo;s receipt keeps no candidate, so its engine, seed and words are not recorded here.</p>
                  )}
                  <dl className="space-y-1.5 text-meta">
                    <Fact label="Engine" value={facts?.engine ?? "not recorded"} tone={facts?.engine ? undefined : "muted"} />
                    <Fact label="Recipe" value={facts?.recipe ? `${facts.recipe.id}@${facts.recipe.version}` : "not recorded"} mono={!!facts?.recipe} tone={facts?.recipe ? undefined : "muted"} />
                    <Fact label="Seed" value={facts?.seed !== null && facts?.seed !== undefined ? String(facts.seed) : "not recorded"} mono={facts?.seed !== null && facts?.seed !== undefined} tone={facts?.seed !== null && facts?.seed !== undefined ? undefined : "muted"} />
                    <Fact
                      label="Drawn from"
                      value={facts?.drawnFrom
                        ? `${isCharacterReferenceViewName(facts.drawnFrom.view) ? CHARACTER_REFERENCE_LABEL[facts.drawnFrom.view] : facts.drawnFrom.view}${facts.drawnFrom.sha256 ? ` · ${facts.drawnFrom.sha256.slice(0, 12)}…` : ""}`
                        : "not recorded"}
                      tone={facts?.drawnFrom ? undefined : "muted"}
                    />
                    <Fact label="Made" value={when(facts?.finishedAt)} tone={facts?.finishedAt ? undefined : "muted"} />
                    <Fact label="Adopted" value={when(provenance.adoptedAt)} />
                    <Fact label="Adopted by" value={provenance.adopterId} />
                    <Fact label="Run" value={provenance.runId} mono />
                  </dl>
                  {words && (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <SectionLabel as="p">{`Words · ${words.origin}`}</SectionLabel>
                        <button type="button" onClick={() => void copyWords(words.text)} className={buttonClass("ghost", "xs")}>
                          {copied?.text === words.text ? (copied.ok ? "Copied" : "Not copied") : "Copy"}
                        </button>
                      </div>
                      <p data-character-card-words="" className={cn(WELL, "max-h-40 overflow-y-auto whitespace-pre-wrap break-words px-2.5 py-2 text-meta leading-relaxed text-fg/90")}>
                        {words.text}
                      </p>
                    </div>
                  )}
                </>
              )}
              {(look ? lookProvenance?.runId : provenance?.runId) && (
                <a
                  href={`/runs/${encodeURIComponent((look ? lookProvenance?.runId : provenance?.runId) ?? "")}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-block text-2xs text-accent hover:underline"
                >
                  The Run&rsquo;s full receipt ↗
                </a>
              )}
            </CardSection>

            <CardSection label="Where it is used" data-character-card-section="uses">
              {look ? (
                <p className="text-meta text-muted">
                  {character.defaultLookId === look.id
                    ? "This character's default look."
                    : "Nothing in this character's record binds this look's picture."}
                </p>
              ) : uses.length ? (
                <ul className="space-y-1.5">
                  {uses.map((use, at) => (
                    <li key={`${use.label}:${at}`} className="text-meta leading-relaxed">
                      <span className={use.tone === "good" ? "text-good" : use.tone === "warm" ? "text-warm" : "text-fg"}>{use.label}</span>
                      <span className="text-muted">{` · ${use.detail}`}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-meta text-muted">Nothing in this character&rsquo;s record binds this picture yet.</p>
              )}
              <p className="text-2xs leading-relaxed text-muted/80">
                Projects are not read here: a shot keeps the panels it froze when it was cast, and re-casting picks up a change.
              </p>
            </CardSection>

            <details open={mode === "advanced"} className="group border-t border-line pt-2">
              <summary className="focusable flex cursor-pointer list-none items-center justify-between gap-2 rounded py-1 text-2xs font-semibold uppercase tracking-wider text-muted hover:text-fg [&::-webkit-details-marker]:hidden">
                <span>Every recorded fact</span>
                <span aria-hidden className="transition-transform group-open:rotate-180">▾</span>
              </summary>
              <div className="mt-2 space-y-3">
                {!look && (
                  <CharacterReferenceFacts
                    source={uploaded ? "uploaded image" : "generated artifact"}
                    provenance={provenance}
                    recipe={recipe}
                    words={words?.sha256 ? `${words.origin} · sha256:${words.sha256.slice(0, 12)}…` : null}
                  />
                )}
                <dl className="space-y-1.5 text-meta">
                  <Fact label="File" value={shown.filename} mono />
                  <Fact label="Folder" value={shown.subfolder || "none"} mono />
                  <Fact label="Storage" value={shown.type} mono />
                  <Fact label="SHA-256 (read now)" value={fileSha ?? "not read"} mono={!!fileSha} tone={fileSha ? undefined : "muted"} />
                  {recorded.map((entry) => (
                    <Fact key={entry.where} label={`SHA-256 (${entry.where})`} value={entry.sha256} mono />
                  ))}
                  {file.value?.modified && <Fact label="File modified (disk)" value={file.value.modified} />}
                  {!look && provenance && (
                    <>
                      <Fact label="Adoption" value={provenance.adoptionId} mono />
                      <Fact label="Acceptance" value={provenance.acceptanceId} mono />
                      <Fact label="Output receipt event" value={provenance.outputReceiptEventId} mono />
                    </>
                  )}
                  {lookProvenance && (
                    <>
                      <Fact label="Look source" value={lookProvenance.sourceSha256} mono />
                      <Fact label="Human verdict" value={lookProvenance.humanVerdictEventId} mono />
                    </>
                  )}
                  {facts?.packageId && <Fact label="Package" value={facts.packageId} mono />}
                  {!look && !isCharacterManagedReferenceTargetView(view) && (
                    <Fact
                      label="Recovery"
                      value="preserved read-only slot"
                      tone="warm"
                    />
                  )}
                </dl>
                {mode === "advanced" && (
                  <p className="text-2xs leading-relaxed text-muted">
                    A present image is inventory, not proof of likeness. Managed slots accept uploaded inventory.
                    Registered roles expose receipt-bound Recipe workbenches; adoption changes only the exact reviewed slot.
                  </p>
                )}
              </div>
            </details>

            {!look && versions.length > 0 && (
              <div className={cn(PANEL_2, "p-2.5")}>
                <div className="text-2xs font-semibold uppercase tracking-wider text-muted">
                  Preserved history · {versions.length}
                </div>
                <div className="mt-1 max-h-24 space-y-1 overflow-y-auto">
                  {[...versions].reverse().map((version) => (
                    <div
                      key={characterReferenceVersionKey(version)}
                      className="flex items-center gap-1.5 text-3xs text-muted"
                    >
                      <span className="min-w-0 flex-1 truncate">
                        <span className="font-mono text-fg">
                          {version.ref.filename}
                        </span>
                        {version.uploaded ? " · upload" : " · generated"} ·{" "}
                        {version.at}
                      </span>
                      {onRestore &&
                        isRestorableCharacterReferenceVersion(version) && (
                        <button
                          type="button"
                          onClick={() => onRestore(version)}
                          className="focusable shrink-0 rounded border border-line px-1.5 py-0.5 text-3xs text-fg hover:border-accent"
                        >
                          Restore
                        </button>
                      )}
                    </div>
                  ))}
                </div>
                <p
                  className={`mt-1 text-3xs ${onRestore && hasRestorableVersions ? "text-muted" : "text-warm"}`}
                >
                  {onRestore && hasRestorableVersions
                    ? "Restore is reversible; Source Artifact stays unchanged. Only hash-bound archives can be restored."
                    : onRestore
                      ? "Legacy history has no verified archive hash and is review-only."
                      : "Read-only preserved history."}
                </p>
              </div>
            )}
          </div>

          <footer className="shrink-0 space-y-2 border-t border-line bg-panel px-4 py-3">
            {!look && onOpenGenerationWorkbench && awaitingReview && (
              /*
                SAY IT BEFORE THE BUTTON, and say what it costs.
                "Regenerate" was the only route back to an un-reviewed result,
                and it reads as spending a render on a rig where a render is the
                expensive thing. It never was one -- the workbench reconnects to
                a succeeded Run instead of queueing another.
              */
              <p className="rounded-md border border-accent/40 bg-accent/10 px-3 py-2 text-2xs leading-relaxed text-accent">
                A generated {CHARACTER_REFERENCE_LABEL[view].toLowerCase()} is finished and waiting for your
                review. It was never lost. Opening it reconnects to that result and renders
                nothing new.
              </p>
            )}
            {look ? (
              <p className="text-2xs text-muted">A look is changed in Look plans, under the reference pack.</p>
            ) : (onOpenGenerationWorkbench || onUpload) && (
              <div className={cn("grid gap-2", onOpenGenerationWorkbench && onUpload && "sm:grid-cols-2")}>
                {onOpenGenerationWorkbench && (
                  <button
                    type="button"
                    onClick={() => void onOpenGenerationWorkbench()}
                    className="focusable rounded-md border border-accent/50 bg-accent/10 px-3 py-2 text-xs text-accent hover:bg-accent/20"
                  >
                    {awaitingReview
                      ? "⇥ Review the waiting result"
                      : `↻ ${mode === "easy" ? "Regenerate" : "Open Recipe workbench"}`}
                  </button>
                )}
                {onUpload && (
                  <button
                    type="button"
                    onClick={onUpload}
                    className="focusable rounded-md border border-line px-3 py-2 text-xs text-fg hover:border-accent"
                  >
                    ↑ Replace with my image
                  </button>
                )}
              </div>
            )}
            <button
              type="button"
              onClick={onClose}
              className="focusable w-full rounded-md border border-line px-3 py-2 text-xs text-muted hover:text-fg"
            >
              Close
            </button>
          </footer>
        </aside>
      </div>
    </Modal>
  );
}

/**
 * One honest summary for the current reference, shared by full-size inspection
 * and Easy regeneration. Adoption provenance is historical fact; the Recipe
 * fields describe the currently registered settings for the next generation.
 */
export function CharacterReferenceFacts({
  source,
  provenance,
  recipe,
  words,
}: {
  source: "uploaded image" | "generated artifact";
  provenance?: CharacterManagedReferenceProvenance | null;
  recipe?: CharacterManagedReferenceRecipe | null;
  /** Whose words drew the adopted view ("Your words · sha256:…" / "Recipe default · …"), on a lane that takes the artist's (2026-09-28). */
  words?: string | null;
}) {
  return (
    <section className={cn(PANEL_2, "p-3 text-meta")}>
      <div className="flex items-center justify-between gap-2">
        <SectionLabel as="h4">
          Current reference facts
        </SectionLabel>
        <span className={provenance ? "text-good" : "text-warm"}>
          {provenance ? "Reviewed · adopted" : "No adopted Run"}
        </span>
      </div>
      <dl className="mt-2 space-y-1.5">
        <Fact label="Source" value={source} />
        <Fact
          label="Status"
          value={provenance
            ? "Current reviewed result"
            : source === "uploaded image"
              ? "Current upload"
              : "Current; adoption proof unavailable"}
        />
        <Fact
          label="Last adopted Run"
          value={provenance?.runId ?? "None recorded"}
          mono={!!provenance}
        />
        {provenance && (
          <>
            <Fact label="Candidate" value={provenance.candidateId} mono />
            <Fact label="Image SHA" value={provenance.artifactSha256} mono />
            <Fact
              label="Image bytes"
              value={new Intl.NumberFormat().format(provenance.byteLength)}
              mono
            />
            <Fact
              label="Adopted"
              value={new Date(provenance.adoptedAt).toLocaleString()}
            />
            <Fact
              label="Human Review"
              value={provenance.humanReviewEventId}
              mono
            />
            {words && <Fact label="Words" value={words} mono />}
          </>
        )}
        {recipe && (
          <>
            <Fact
              label="Regeneration Recipe"
              value={`${recipe.recipe.id}@${recipe.recipe.version}`}
              mono
            />
            <Fact label="Fixed seed" value={String(recipe.seed)} mono />
          </>
        )}
      </dl>
      {recipe && (
        <p className="mt-2 border-t border-line pt-2 text-3xs leading-relaxed text-muted">
          Last adopted IDs are stored provenance. Recipe and seed are the current settings for the next regeneration.
        </p>
      )}
    </section>
  );
}
