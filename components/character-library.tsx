"use client";
import { CastFormChange, CastFormRow } from "@/components/cast-form-row";
import {
  CHARACTER_SOURCE_REQUIREMENT,
  CHARACTER_SOURCE_SUGGESTED_SHAPES,
  judgeCharacterSourceDimensions,
} from "@/lib/projects/character-source-spec";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { confirmDialog } from "@/components/confirm";
import {
  BrainBrainstorm,
  labeledFields,
  SuggestButton,
} from "@/components/brain-suggest";
import {
  Badge,
  Button,
  buttonClass,
  Field,
  Heading,
  Panel,
  PANEL_1,
  PANEL_2,
  panelSurface,
  PILL,
  SectionLabel,
  Segmented,
  Select,
  Spinner,
  STICKY_MEDIA_FROM,
  Textarea,
  TextInput,
} from "@/components/ui/primitives";
import { characterCastFormLine } from "@/lib/projects/character-reference-card";
import { CanvasLibraryHeader } from "@/components/canvas/library-header";
import {
  deleteLook,
  editCharacter,
  editLook,
  newCharacter,
  renderCharacterReference,
  newLook,
  pollCharacter,
  removeCharacter,
  getRegisteredCharacterManagedReferenceProjection,
  restoreCharacterReference,
  selectCharacterSource,
  uploadCharacterRef,
  viewUrl,
} from "@/lib/api-client";
import {
  CHARACTER_VIEWS,
  CONFIG_GROUPS,
  isCharacterUploadView,
  isCharacterView,
  LOOK_GROUPS,
  compileCharacter,
  descriptionAfterBuilderChange,
  descriptionIsBuilderOwned,
} from "@/lib/projects/character-config";
import { CharacterTurntable } from "@/components/character-turntable";
import { CHARACTER_DESCRIPTION_MAX_CHARS } from "@/lib/projects/character-text";
import { VoiceShelf } from "@/components/voice-shelf";
import { toast } from "@/components/toast";
import { CharacterPosePanel } from "@/components/pose-editor";
import { useMediaRenderPoll } from "@/components/use-media-render-poll";
import { invalidateCastLibraries } from "@/components/cast/use-cast-libraries";
import {
  CHARACTER_REFERENCE_VIEWS,
  CHARACTER_REFERENCE_LABEL,
  CharacterReferenceDetail,
  ReferencePack,
  type CharacterStudioMode,
} from "@/components/cast/reference-pack";
import {
  CharacterSideProfileWorkbench,
  RegisteredCharacterManagedReferenceWorkbench,
} from "@/components/cast/character-side-profile-workbench";
import { CharacterHeadshotWorkbench } from "@/components/cast/character-headshot-workbench";
import { CharacterLookWorkbench } from "@/components/cast/character-look-workbench";
import { Portal } from "@/components/ui/portal";
import { CHARACTER_STUDIO_CAPABILITIES } from "@/lib/recovery/authority";
import { cn } from "@/lib/utils";
import {
  characterBaselineReadiness,
  characterManagedReferenceFullFigureWait,
  characterManagedReferenceSourceReady,
  characterSourceCandidates,
  fullBodyRenderRefusal,
  resolveCharacterSource,
  sameComfyRef,
  type CharacterSourceCandidate,
} from "@/lib/projects/character-source";
import {
  CHARACTER_MANAGED_REFERENCE_ENGINE_LABELS,
  characterManagedReferenceEngine,
  characterManagedReferenceRecipeForTarget,
  type CharacterManagedReferenceEngine,
  isCharacterManagedReferenceTargetView,
  type CharacterManagedReferenceTargetView,
} from "@/lib/projects/character-managed-reference-recipe";
import type {
  Character,
  CharacterConfig,
  CharacterLook,
  CharacterReferenceView,
  CharacterReferenceVersion,
  CharacterSourceView,
  CharacterUploadView,
  CharacterView,
  ComfyRef,
} from "@/lib/projects/types";

/** Presets are structured configs (values match the builder dropdowns) so
 * clicking one fills every field, not just the description. */
const SUGGESTIONS: { label: string; config: CharacterConfig }[] = [
  {
    label: "Moody muse",
    config: {
      gender: "woman",
      age: "late 20s",
      build: "slim",
      skinTone: "warm golden",
      hairStyle: "wavy shoulder-length",
      hairColor: "dark brown",
      eyeColor: "brown",
      top: "terracotta linen set",
      vibe: "quiet intensity",
    },
  },
  {
    label: "Brooding lead",
    config: {
      gender: "man",
      age: "early 30s",
      build: "athletic",
      skinTone: "olive",
      hairStyle: "slicked back",
      hairColor: "black",
      eyeColor: "brown",
      top: "charcoal wool overcoat",
      vibe: "cinematic brooding",
    },
  },
  {
    label: "Pop androgyne",
    config: {
      gender: "androgynous person",
      age: "mid 20s",
      build: "slim",
      skinTone: "fair",
      hairStyle: "buzzcut",
      hairColor: "platinum",
      eyeColor: "grey",
      top: "oversized varsity jacket",
      accessories: "silver jewelry",
      vibe: "playful electric energy",
    },
  },
  {
    label: "Regal elder",
    config: {
      gender: "woman",
      age: "40s",
      build: "tall and lean",
      skinTone: "deep brown",
      hairStyle: "box braids",
      hairColor: "silver",
      eyeColor: "brown",
      top: "flowing indigo kaftan",
      accessories: "gold rings",
      vibe: "regal and serene",
    },
  },
  {
    label: "Neon dancer",
    config: {
      gender: "woman",
      age: "late 20s",
      build: "athletic",
      skinTone: "tan",
      hairStyle: "high ponytail",
      hairColor: "black",
      eyeColor: "hazel",
      top: "iridescent bodysuit",
      vibe: "sharp features, kinetic performer",
    },
  },
];

const VIEW_LABEL: Record<CharacterView, string> = {
  front: "Imported source",
  body: "Front Full-Body",
  side: "Side",
  back: "Back",
  headshot: "Front Headshot",
};

/** The hero picture's view switch, in words short enough to sit on the picture. */
const HERO_VIEW_SHORT: Record<CharacterView, string> = {
  front: "Source",
  body: "Body",
  side: "Side",
  back: "Back",
  headshot: "Face",
};

type CharacterStatusTone = "good" | "warm" | "accent";
const STATUS_DOT: Record<CharacterStatusTone, string> = {
  good: "bg-good shadow-[0_0_8px_var(--color-good)]",
  warm: "bg-warm",
  accent: "zb-home-pulse bg-accent",
};

/**
 * A CHARACTER'S STATUS IN PLAIN WORDS (2026-11-17, the Canvas Studio's branding pass): what a producer can do with
 * it, read from the one readiness rule casting uses (`characterBaselineReadiness`), never a second one. The roster
 * card and the hero say it with a small dot; the identity words stay in Advanced.
 */
function characterStatus(character: Character): { label: string; tone: CharacterStatusTone } {
  if (character.pending?.length) return { label: "Drawing its pictures…", tone: "accent" };
  const baseline = characterBaselineReadiness(character);
  if (baseline.ready) return { label: "Ready for films", tone: "good" };
  if (baseline.headshot) return { label: "Confirm its face picture", tone: "warm" };
  return { label: "Needs a face picture", tone: "warm" };
}

function StatusDot({ tone }: { tone: CharacterStatusTone }) {
  return <span aria-hidden className={cn("inline-block size-1.5 shrink-0 rounded-full", STATUS_DOT[tone])} />;
}

export function CharacterLibrary({
  initial,
  managedReferenceEngine = "qwen-image-edit",
  lookRefusal = null,
  onCount,
}: {
  initial: Character[];
  /** Told how many characters the library holds, as it creates and deletes (the Canvas tab's count). */
  onCount?: (count: number) => void;
  /**
   * The engine this machine draws managed views with, resolved by the server
   * that rendered the page (2026-09-28): Qwen on the RTX 5090, FLUX.2 klein on
   * the DGX Spark. Every Recipe this studio opens is that engine's.
   */
  managedReferenceEngine?: CharacterManagedReferenceEngine;
  /** Why this machine cannot draw a look, or null (2026-09-28); from the server that rendered the page. */
  lookRefusal?: string | null;
}) {
  const [characters, setCharacters] = useState<Character[]>(initial);
  useEffect(() => {
    onCount?.(characters.length);
  }, [characters.length, onCount]);
  const [selectedId, setSelectedId] = useState<string | null>(
    initial[0]?.id ?? null,
  );
  const [createOpen, setCreateOpen] = useState(initial.length === 0);
  const selected =
    characters.find((character) => character.id === selectedId) ??
    characters[0] ??
    null;
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [config, setConfig] = useState<CharacterConfig>({});
  const [builderOpen, setBuilderOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Optional import material. It can be a character sheet or a single source
  // image; the identity source itself is confirmed in the character card.
  const [photo, setPhoto] = useState<File | null>(null);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const photoRef = useRef<HTMLInputElement>(null);
  // Revoke the last object URL on unmount (leaks a blob otherwise if the user
  // navigates away with a staged photo). Ref keeps the effect dependency-free.
  const photoUrlRef = useRef<string | null>(null);
  photoUrlRef.current = photoUrl;
  useEffect(
    () => () => {
      if (photoUrlRef.current) URL.revokeObjectURL(photoUrlRef.current);
    },
    [],
  );

  // Views whose historical render terminally failed, per character — kept so
  // the inventory slot shows "✕ failed" instead of a misleading blank dash.
  const [failedViews, setFailedViews] = useState<
    Record<string, CharacterView[]>
  >({});

  const upsert = (c: Character) => {
    setCharacters((cs) => cs.map((x) => (x.id === c.id ? c : x)));
    // A failed mark clears once the view is re-rendering or has an image.
    setFailedViews((m) => {
      const cur = m[c.id];
      if (!cur?.length) return m;
      const pending = new Set((c.pending ?? []).map((p) => p.view));
      const kept = cur.filter((v) => !pending.has(v) && !c.views?.[v]);
      return kept.length === cur.length ? m : { ...m, [c.id]: kept };
    });
  };

  // Poll any character still rendering its views (shared media poller).
  const charsRef = useRef(characters);
  charsRef.current = characters;
  const { error: pollError, clearError } = useMediaRenderPoll<
    Character,
    Character
  >({
    inFlightKey: characters
      .filter((c) => c.pending?.length)
      .map((c) => c.id)
      .join("|"),
    getInFlight: () => charsRef.current.filter((x) => x.pending?.length),
    poll: async (c) => {
      const r = await pollCharacter(c.id);
      // A view that WAS pending, no longer is, and has no image = failed slot.
      if (r.failed && r.character) {
        const still = new Set((r.character.pending ?? []).map((p) => p.view));
        const lost = (c.pending ?? [])
          .map((p) => p.view)
          .filter((v) => !still.has(v) && !r.character!.views?.[v]);
        if (lost.length) {
          setFailedViews((m) => ({
            ...m,
            [c.id]: [...new Set([...(m[c.id] ?? []), ...lost])],
          }));
        }
      }
      // SETTLEMENT MOVED TO THE WORKER on 2026-08-18.
      //
      // This used to ask the server to persist once the poll saw terminal,
      // because the legacy route queued ComfyUI directly and nothing else could
      // write. The packaged lane's worker adopts through the resource adapter —
      // it writes the view, releases the claim and binds the identity source —
      // so the browser has nothing left to ask for.
      //
      // Keeping the old call would have been actively harmful, not merely
      // redundant: it looked up each pending promptId in ComfyUI history, and a
      // packaged Run's pending id is a RUN id that history has never seen. It
      // would have read "absent", resolved "lost", and released the claim of a
      // render that was still going.
      if (r.phase === "completed" || r.phase === "failed") {
        return {
          phase: r.phase,
          error: r.error,
          entity: r.character,
          failed: r.failed,
        };
      }
      return {
        phase: r.phase,
        error: r.error,
        entity: r.character,
        failed: r.failed,
      };
    },
    onUpdate: upsert,
    onFailed: (n) =>
      toast(
        `${n} historical view render(s) failed. Upload or restore inventory to replace them`,
        "warn",
      ),
  });

  /**
   * A FIELD EDIT MAY NEVER DESTROY AN AUTHORED DESCRIPTION.
   *
   * This live-compiled into the description on EVERY keystroke, unconditionally.
   * So a producer who typed their own description -- the only place a character
   * that is not a person can be described at all -- lost it the moment anyone
   * touched a dropdown, with no undo and nothing on screen to say so.
   *
   * Measured 2026-08-28 on a luminous wisp: `/measure` (removed 2026-12-06) returned skinTone "warm
   * brown", hairColor "blue", gender "woman", all labelled
   * `confidence: "measured"`, for a translucent figure with no skin and no hair.
   * Accepting those compiles to "late 30s woman, warm brown skin, blue hair,
   * green eyes" and the authored being is gone, along with every word its
   * reference lane needs.
   *
   * OWNERSHIP, not a prompt. The compiler keeps the description only while the
   * description is still exactly what the compiler last produced. The moment a
   * producer writes anything else it is theirs, and the dropdowns stop touching
   * it -- while still recording what they say, so `compileCharacter` remains
   * available deliberately (the Rebuild control below already calls it).
   *
   * The server writer takes the same care for the same reason: it recompiles
   * only on an explicit `overwrite` or when the description is empty
   * (`character-store.ts:202`). This closes the client half.
   */
  function setField(key: keyof CharacterConfig, value: string) {
    setConfig((c) => {
      const next = { ...c, [key]: value };
      setDescription((current) => descriptionAfterBuilderChange(current, c, next));
      return next;
    });
  }

  function clearPhoto() {
    setPhoto(null);
    setPhotoUrl((u) => {
      if (u) URL.revokeObjectURL(u);
      return null;
    });
  }

  // Stage optional import material (preview only; uploaded on Create).
  function onPhoto(file: File | null) {
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
      toast("Use a PNG, JPEG, or WebP image.", "error");
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      toast("Image too large (max 20MB).", "error");
      return;
    }
    setPhoto(file);
    setPhotoUrl((u) => {
      if (u) URL.revokeObjectURL(u);
      return URL.createObjectURL(file);
    });
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    // A photo-first record may begin with no description. Without a photo,
    // require enough metadata to make the otherwise-empty record useful.
    if (!photo && !description.trim()) return;
    setCreating(true);
    setError(null);
    // Capture the staged photo before we reset the form below.
    const photoFile = photo;
    try {
      const c = await newCharacter({
        name,
        description,
        config: Object.keys(config).length ? config : undefined,
      });
      // Show it + reset the form BEFORE the fallible upload, so a failure there
      // leaves a visible, retriable card instead of an invisible
      // orphan the user re-creates on every retry.
      setCharacters((cs) => [c, ...cs]);
      // Surface the new character in every mounted cast picker without a reload.
      invalidateCastLibraries();
      setName("");
      setDescription("");
      setConfig({});
      setBuilderOpen(false);
      clearPhoto();
      let started = c;
      if (photoFile) {
        /*
         * The photo lands in `headshot`, because that is the ONLY slot readiness
         * can accept.
         *
         * It used to go to `front`, described as a compatibility slot kept
         * "separate from the identity source". The effect was that a producer who
         * created a character from a photograph could never finish: readiness
         * requires `source.artifact.selectedFrom.view === "headshot"` AND
         * byte-equality with `views.headshot`
         * (`lib/projects/character-source.ts:160-164`), and a photo in `front`
         * satisfies neither, no matter what is confirmed afterwards. Observed
         * 2026-08-19 — the producer uploaded the same file a second time by hand
         * to get past it.
         *
         * Uploading still does NOT grant identity authority. The route refuses to
         * self-select on purpose, so the producer confirms it, which is what the
         * toast asks for. The change is only which slot the bytes reach.
         */
        const uploaded = await uploadCharacterRef(c.id, photoFile, "headshot");
        started = uploaded.character;
        toast(
          "Photo uploaded as the Front Headshot. Confirm it as the identity source next; that is the only thing required.",
          "info",
        );
        /*
         * AFTER the success line, and as a warning rather than an error: the
         * upload worked, and a producer who is told something failed re-uploads
         * the same file. This is the identity source every later render is
         * conditioned on, so a quiet upscale or centre-crop here is the most
         * expensive place in the app to say nothing.
         */
        if (uploaded.advisory) toast(uploaded.advisory, "warn");
      }
      // CREATE GENERATES AGAIN.
      //
      // At 664a7fa this button promised to create the character AND generate
      // its views, and did. On 2026-07-08 the LTX 2.3 push replaced it with a record
      // and moved generation behind a confirmed Source Artifact — which could
      // only come from generating. The button has produced an empty card ever
      // since.
      //
      // A photo-first record already HAS its image, so it needs no bootstrap.
      // A described record gets one: z-image-turbo from the description, through
      // the governed route (prepareEngine + lease + durable watcher). It is the
      // narrow admission, so nothing grounded, posed or trained runs here.
      if (!photoFile) {
        try {
          started = await renderCharacterReference(started.id, "headshot");
          toast("Generating a headshot from the description…", "info");
        } catch (err) {
          // Advisory: the record exists and is usable. Never strand the producer
          // on a failed bootstrap — they can upload or retry from the card.
          toast(
            err instanceof Error
              ? `Character created. Headshot generation did not start: ${err.message}`
              : "Character created. Headshot generation did not start.",
            "warn",
          );
        }
      }
      upsert(started);
      setSelectedId(started.id);
      setCreateOpen(false);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to create character.",
      );
    } finally {
      setCreating(false);
    }
  }

  const showCreate = createOpen || characters.length === 0;

  return (
    <div className={cn("space-y-6", characters.length > 0 && "lg:grid lg:grid-cols-[8rem_minmax(0,1fr)] lg:items-start lg:gap-6 lg:space-y-0")}>
      {/*
        THE CAST, AS PICTURES (2026-11-17, the Canvas Studio's branding pass). Each character is its own portrait with
        its name and a plain status over it, the one open lit; a character drawn for one film says whom it was drawn
        from. New character is the last card of the row. The same buttons, the same actions.
        From lg the cast is a column beside the open character (owner, 2026-11-17: "it feels off with all the spacing on
        top"): the character starts under the page's title, not under a second heading and a row of empty width.
      */}
      <section aria-labelledby="canvas-cast-heading" className="space-y-3 lg:sticky lg:top-[calc(var(--header-h)_+_1rem)]">
        <CanvasLibraryHeader id="canvas-cast-heading" title="Characters" count={characters.length} />
        <div className="-m-1 flex gap-3 overflow-x-auto p-1 pb-2 lg:max-h-[calc(100dvh_-_var(--header-h)_-_var(--transport-h)_-_3rem)] lg:flex-col lg:overflow-x-visible lg:overflow-y-auto">
          {characters.map((character) => {
            const active = !showCreate && character.id === selected?.id;
            const source = resolveCharacterSource(character);
            const status = characterStatus(character);
            const face =
              source.ref ??
              character.views?.headshot ??
              character.views?.front ??
              character.image;
            return (
              <button
                key={character.id}
                type="button"
                onClick={() => {
                  setSelectedId(character.id);
                  setCreateOpen(false);
                }}
                aria-current={active ? "true" : undefined}
                data-roster-card={character.id}
                title={character.name}
                className={cn(
                  "focusable group/cast relative block w-28 shrink-0 overflow-hidden rounded-xl bg-bg text-left transition duration-300 sm:w-32 lg:w-full",
                  active
                    ? "ring-2 ring-accent shadow-[0_18px_44px_-18px_var(--color-accent)]"
                    : "opacity-80 ring-1 ring-line hover:-translate-y-0.5 hover:opacity-100 hover:ring-accent/50 motion-reduce:hover:translate-y-0",
                )}
              >
                <span className="relative block aspect-[3/4]">
                  {face ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={viewUrl(face, { width: 480 })}
                      alt=""
                      className="absolute inset-0 h-full w-full object-cover transition-transform duration-700 group-hover/cast:scale-[1.04]"
                    />
                  ) : (
                    <span aria-hidden className="absolute inset-0 grid place-items-center bg-radial from-brand-violet/30 to-transparent text-5xl font-semibold text-fg/15">
                      {character.name.trim().charAt(0).toUpperCase() || "·"}
                    </span>
                  )}
                  <span aria-hidden className="absolute inset-x-0 bottom-0 h-3/5 bg-linear-to-t from-bg via-bg/70 to-transparent" />
                  <span className="absolute inset-x-0 bottom-0 space-y-0.5 p-2.5">
                    <span className="block truncate text-sm font-semibold text-fg">
                      {character.name}
                    </span>
                    <span className="flex min-w-0 items-center gap-1.5 text-2xs leading-snug text-fg/75">
                      <StatusDot tone={status.tone} />
                      <span className="line-clamp-2">{status.label}</span>
                    </span>
                    {character.derivedFrom && (
                      <span className="line-clamp-2 text-2xs leading-snug text-muted">
                        Drawn from {character.derivedFrom.name}
                      </span>
                    )}
                  </span>
                </span>
              </button>
            );
          })}

        {characters.length > 0 && (
          <button
            type="button"
            onClick={() => setCreateOpen((open) => !open)}
            aria-expanded={showCreate}
            className={cn(
              "focusable flex aspect-[3/4] w-28 shrink-0 flex-col items-center justify-center gap-2 rounded-xl border border-dashed text-xs font-medium transition-colors sm:w-32 sm:text-sm lg:w-full",
              showCreate
                ? "border-accent bg-accent/10 text-accent"
                : "border-line-strong text-muted hover:border-accent hover:text-accent",
            )}
          >
            <span aria-hidden className="grid size-9 place-items-center rounded-full text-xl leading-none ring-1 ring-current">
              {showCreate ? "×" : "+"}
            </span>
            <span className="whitespace-nowrap">
              {showCreate ? "Close" : "New character"}
            </span>
          </button>
        )}
        </div>
      </section>

      <div className="min-w-0 space-y-6">
      {/* New character */}
      {showCreate && (
        <Panel className="p-5">
          <form onSubmit={handleCreate} className="space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <Heading as="h3">New character</Heading>
              <p className="text-sm text-muted">Start from a picture of them, or describe them and a face is drawn.</p>
            </div>
            {/* Optional sheet/photo import; baselines are completed on the card. */}
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                onPhoto(e.dataTransfer.files?.[0] ?? null);
              }}
              className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed border-accent/40 bg-accent/[0.04] p-3"
            >
              {photoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={photoUrl}
                  alt="uploaded reference"
                  className="h-16 w-16 shrink-0 rounded-md border border-line object-cover"
                />
              ) : (
                <div className={cn(PANEL_2, "grid h-16 w-16 shrink-0 place-items-center text-2xl")}>
                  📷
                </div>
              )}
              <div className="min-w-48 flex-1">
                <div className="text-xs font-medium text-fg">
                  Start from a character sheet or source image{" "}
                  <span className="font-normal text-muted">
                    (optional)
                  </span>
                </div>
                <div className="mt-0.5 text-meta text-muted">
                  {photo
                    ? "This import can help create the two required baselines after the character is created."
                    : "You can also create from a description, then upload or generate the two baselines."}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="subtle"
                  onClick={() => photoRef.current?.click()}
                  disabled={creating}
                >
                  {photo ? "Replace" : "↑ Upload sheet / image"}
                </Button>
                {photo && (
                  <Button
                    type="button"
                    size="sm"
                    variant="subtle"
                    onClick={clearPhoto}
                    disabled={creating}
                    className="border-danger/30 text-danger hover:bg-danger/10"
                  >
                    ✕
                  </Button>
                )}
              </div>
              <input
                ref={photoRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  onPhoto(e.target.files?.[0] ?? null);
                  e.target.value = "";
                }}
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-[minmax(180px,260px)_1fr] sm:items-start">
              <Field label="Name">
                <TextInput
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Nova"
                />
              </Field>
              <Field
                label="Description"
                hint="Build it below, pick an idea, or write your own."
              >
                <TextInput
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="woman, late 20s, dark wavy hair, terracotta linen set, quiet intensity"
                />
              </Field>
            </div>

            {/*
              The ✨ Suggest button was removed here on 2026-08-23.

              Its tooltip said "uses every field you've set as context" and its
              system prompt says "never contradict a field". Measured four times
              against the real field set: black hair came back "white hair", dark
              brown eyes "cool gray eyes", black leather boots "barefoot" and then
              "neon red sneakers", a charcoal linen blazer "metallic trench coat".

              Its ONLY effect was to overwrite a correct description with a wrong
              one. `setField` above compiles the description from the fields
              through `compileCharacter` - deterministic, and structurally unable
              to contradict them. The button replaced that with a 4B model's
              guess.

              THAT COMPILE IS NOW CONDITIONAL, and this sentence used to say
              "already live-compiles ... on every keystroke", which was true and
              was a second way to lose a correct description. It holds only while
              the description is still exactly what the compiler last produced;
              once a producer writes their own words the fields stop touching it.
              A preset below still rebuilds it explicitly, which is the escape
              hatch back.

              This matters past the annoyance: `composeSheetPrompt` submits the
              description VERBATIM, so a description disagreeing with the reference
              panels is the measured 0.218 identity_anchor, below the 0.343
              stranger floor.

              What replaced it, 📐 Measure from photo on the EDIT panel, was
              itself removed on 2026-12-06 with InsightFace, the face model it ran
              on (§8dz). Measured 2026-08-28 on a luminous wisp with no skin and no
              hair, it had returned skinTone "warm brown" and hairColor "blue" at
              `confidence: "measured"`: it declined what it could not DETECT, not
              what was not there, which is why the guard above exists. The
              producer fills the fields. BrainBrainstorm below stays: it is
              explicit ideation the producer asks for and reads, not a claim to be
              field-aware.
            */}
            <div className="flex flex-wrap items-start gap-2">
              <div className="min-w-64 flex-1">
                <BrainBrainstorm
                  topic="character"
                  getFields={() => labeledFields(CONFIG_GROUPS, config)}
                  getCurrent={() => description}
                  onApply={setDescription}
                />
              </div>
            </div>

            {/* Idea chips */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="w-16 shrink-0 text-meta uppercase tracking-wider text-muted">
                Ideas
              </span>
              {SUGGESTIONS.map((s) => (
                <button
                  key={s.label}
                  type="button"
                  title={compileCharacter(s.config)}
                  onClick={() => {
                    setConfig(s.config);
                    setDescription(compileCharacter(s.config));
                    setBuilderOpen(true); // show the filled fields
                  }}
                  className={cn(PILL, "focusable px-2.5 py-1 text-meta text-muted hover:border-accent hover:text-fg")}
                >
                  {s.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setBuilderOpen((v) => !v)}
                className="focusable rounded-full border border-accent/40 bg-accent/10 px-2.5 py-1 text-meta text-accent hover:bg-accent/20"
              >
                🎛 {builderOpen ? "Hide builder" : "Character builder"}
              </button>
            </div>

            {/* Game-like builder */}
            {builderOpen && (
              <div className={cn(PANEL_2, "grid gap-4 p-3 sm:grid-cols-2 lg:grid-cols-4")}>
                {CONFIG_GROUPS.map((group) => (
                  <div key={group.title} className="space-y-2">
                    <div className="text-meta font-semibold uppercase tracking-wider text-accent">
                      {group.title}
                    </div>
                    {group.fields.map((f) =>
                      f.options ? (
                        <div key={f.key}>
                          <label className="text-2xs text-muted">
                            {f.label}
                          </label>
                          <Select
                            value={config[f.key] ?? ""}
                            onChange={(e) => setField(f.key, e.target.value)}
                            size="sm"
                          >
                            <option value="">—</option>
                            {f.options.map((o) => (
                              <option key={o} value={o}>
                                {o}
                              </option>
                            ))}
                          </Select>
                        </div>
                      ) : (
                        <div key={f.key}>
                          <label className="text-2xs text-muted">
                            {f.label}
                          </label>
                          <TextInput
                            value={config[f.key] ?? ""}
                            onChange={(e) => setField(f.key, e.target.value)}
                            placeholder={f.placeholder}
                            className="h-8 text-xs"
                          />
                        </div>
                      ),
                    )}
                  </div>
                ))}
              </div>
            )}

            {error && (
              <p className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">
                {error}
              </p>
            )}

            <div className="flex justify-end border-t border-line pt-3">
              <Button
                variant="primary"
                type="submit"
                disabled={creating || (!photo && !description.trim())}
              >
                {creating ? <Spinner /> : "+"}{" "}
                {photo
                  ? "Create character + import source"
                  : "Create & generate headshot"}
              </Button>
            </div>
          </form>
        </Panel>
      )}

      {pollError && (
        <div className="flex items-center gap-2 rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">
          <span className="flex-1">{pollError}</span>
          <button type="button" onClick={clearError} className="hover:text-fg">
            ✕
          </button>
        </div>
      )}

      {!showCreate && selected && (
        <CharacterCard
          key={selected.id}
          character={selected}
          managedReferenceEngine={managedReferenceEngine}
          lookRefusal={lookRefusal}
          failedViews={failedViews[selected.id]}
          onChange={upsert}
          onRemove={(id) => {
            setCharacters((current) =>
              current.filter((character) => character.id !== id),
            );
            setSelectedId(null);
          }}
        />
      )}
      </div>
    </div>
  );
}

function CharacterCard({
  character,
  managedReferenceEngine,
  lookRefusal,
  failedViews,
  onChange,
  onRemove,
}: {
  character: Character;
  managedReferenceEngine: CharacterManagedReferenceEngine;
  lookRefusal: string | null;
  failedViews?: CharacterView[];
  onChange: (c: Character) => void;
  onRemove: (id: string) => void;
}) {
  const [studioMode, setStudioMode] =
    useState<CharacterStudioMode>("easy");
  const [busy, setBusy] = useState<
    | null
    | "upload"
    | "save"
    | "delete"
    | "source"
    | "restore"
    | "generate"
    | "rename"
  >(null);
  const [editing, setEditing] = useState(false);
  const [showWire, setShowWire] = useState(false);
  const [showReferenceScrub, setShowReferenceScrub] = useState(false);
  const [managedReferenceWorkbench, setManagedReferenceWorkbench] = useState<
    CharacterManagedReferenceTargetView | null
  >(null);
  const [easyPackQueue, setEasyPackQueue] = useState<
    CharacterManagedReferenceTargetView[]
  >([]);
  const [name, setName] = useState(character.name);
  const [desc, setDesc] = useState(character.description);
  const [config, setConfig] = useState<CharacterConfig>(character.config ?? {});
  const [renaming, setRenaming] = useState(false);
  const [renameVal, setRenameVal] = useState(character.name);
  const [renameError, setRenameError] = useState<string | null>(null);
  const renamePending = useRef(false);
  const [heroView, setHeroView] = useState<CharacterView>("headshot");
  const [heroInspectView, setHeroInspectView] =
    useState<CharacterReferenceView | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // Which managed view the next file-picker result targets.
  const uploadViewRef = useRef<CharacterUploadView | null>(null);
  async function prepareFileFor(view: CharacterUploadView) {
    const current = character.views?.[view] ?? null;
    if (current && (view === "headshot" || view === "body")) {
      const label = CHARACTER_REFERENCE_LABEL[view];
      const confirmed = await confirmDialog({
        title: `Replace ${label}?`,
        body: "This baseline is replaceable. Existing generated positions may no longer match it; refresh the reference pack afterward when needed. If this is a different person, create a new character instead.",
      });
      if (!confirmed) return;
    }
    uploadViewRef.current = view;
    fileRef.current?.click();
  }
  function pickFileFor(view: CharacterUploadView) {
    void prepareFileFor(view);
  }

  async function saveRename() {
    if (renamePending.current) return;
    const next = renameVal.trim();
    setRenameError(null);
    if (!next || next === character.name) {
      setRenaming(false);
      return;
    }
    renamePending.current = true;
    setBusy("rename");
    try {
      const updated = await editCharacter(character.id, { name: next });
      onChange(updated);
      setName(updated.name);
      setRenameVal(updated.name);
      setRenaming(false);
      invalidateCastLibraries();
    } catch (error) {
      setRenameError(error instanceof Error ? error.message : "Could not rename character.");
    } finally {
      renamePending.current = false;
      setBusy(null);
    }
  }
  const rendering = !!character.pending?.length;
  const views = character.views ?? {};
  const baseline = characterBaselineReadiness(character);
  const sourceResolution = resolveCharacterSource(character);
  const sourceCandidates = characterSourceCandidates(character);
  const hero =
    views[heroView] ?? views.headshot ?? views.body ?? views.front ?? character.image ?? null;
  const displayedHeroView: CharacterReferenceView = views[heroView]
    ? heroView
    : (CHARACTER_REFERENCE_VIEWS.find(
        (view) => views[view]?.filename === hero?.filename,
      ) ?? "headshot");
  const pendingViews = new Set((character.pending ?? []).map((p) => p.view));
  const failedSet = new Set(failedViews ?? []);
  const hasAnchor = baseline.ready;
  /*
   * The reference-sheet panels, matching CHARACTER_REFERENCE_PACK_VIEWS. ¾
   * left/right were in this derived set and belong to no Ingredients role.
   *
   * `body` LEADS, and omitting it deadlocked the whole pack.
   *
   * HISTORY (corrected 2026-09-28): when this was written, Side and Back
   * declared `supportingSourceRules: [{ managedView: "body" }]`, so with `body`
   * missing from this set the button offered "Generate 0 missing positions".
   * Registry 13 removed those rules; the live Side v8 and Back v9 declare NONE,
   * and bind the reviewed Full Body as Image 1 through their source rule
   * (`characterManagedReferenceImageOne`) instead. The DGX Spark's klein set
   * binds the artist's uploaded Full Body the same way and turns nothing else.
   *
   * Order still matters: the Full Body leads so one pass settles body, then
   * side, then back.
   */
  const missingDerivedTargets = (
    ["body", "side", "back"] as const
  ).filter((target) => !views[target]);
  const easyGeneratableTargets = missingDerivedTargets.filter((target) => {
    const definition = characterManagedReferenceRecipeForTarget(target, managedReferenceEngine);
    if (!definition) return false;
    /*
     * The klein set (the DGX Spark, 2026-09-28) turns only a full-body
     * picture, so a position is offered only when its Recipe has its Image 1
     * NOW; the 5090's rule below is unchanged.
     */
    if (
      managedReferenceEngine !== "qwen-image-edit"
      && !characterManagedReferenceSourceReady(definition, character)
    ) {
      return false;
    }
    return (definition.supportingSourceRules ?? []).every(
      (rule) => !!views[rule.managedView],
    );
  });
  const easyBlockedTargets = missingDerivedTargets.filter(
    (target) => !easyGeneratableTargets.includes(target),
  );
  /** The DGX Spark's klein pack with nothing it can turn yet: it waits for a Front Full-Body upload (2026-09-28). */
  const kleinPackWaitsForUpload = managedReferenceEngine === "flux2-klein-base"
    && easyGeneratableTargets.length === 0
    && easyPackQueue.length === 0;

  function setField(key: keyof CharacterConfig, value: string) {
    setConfig((c) => {
      const next = { ...c, [key]: value };
      setDesc((current) => descriptionAfterBuilderChange(current, c, next));
      return next;
    });
  }

  async function upload(file: File, view: CharacterUploadView) {
    /*
     * PRE-CHECK IN THE BROWSER, so a doomed file costs nothing.
     *
     * The server still re-checks the decoded bytes and is still the guard --
     * this endpoint is reachable directly and a Source Artifact is permanent
     * evidence. What this buys is that a producer picking a 324x324 image finds
     * out instantly instead of after a 20 MB round trip, and the sentence they
     * read is byte-identical because both sides call the same pure function.
     *
     * A decode failure here is NOT treated as a refusal: the browser may lack a
     * codec the server has, and refusing on that would block a valid file. It
     * falls through and lets the real guard decide.
     */
    try {
      const bitmap = await createImageBitmap(file);
      const verdict = judgeCharacterSourceDimensions(bitmap.width, bitmap.height);
      bitmap.close();
      if (verdict.blocker) {
        toast(verdict.blocker, "error");
        return;
      }
    } catch {
      /* let the server decide */
    }
    setBusy("upload");
    try {
      const { character: updated, advisory } = await uploadCharacterRef(character.id, file, view);
      onChange(updated);
      invalidateCastLibraries();
      // Accepted, and still worth saying. See the note at the other call site.
      if (advisory) toast(advisory, "warn");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Upload failed.", "error");
    } finally {
      setBusy(null);
    }
  }
  async function chooseSource(view: CharacterSourceView, ref: ComfyRef) {
    const confirmed = await confirmDialog({
      title: `Select ${VIEW_LABEL[view]} as Source Artifact?`,
      body: "This hash-bound artifact becomes the identity authority for future work. It does not rewrite existing project snapshots or prior renders.",
    });
    if (!confirmed) return;
    setBusy("source");
    try {
      const { character: updated, warning } = await selectCharacterSource(
        character.id,
        view,
        ref,
        character.sourceArtifact?.artifactSha256 ?? null,
      );
      onChange(updated);
      invalidateCastLibraries();
      // The warning is the whole point of the probe, so it wins the toast — the
      // confirmation is visible in the card anyway.
      if (warning) toast(warning, "warn");
      else toast(`${VIEW_LABEL[view]} selected as Source Artifact.`, "info");
    } catch (err) {
      toast(
        err instanceof Error ? err.message : "Source selection failed.",
        "error",
      );
    } finally {
      setBusy(null);
    }
  }
  async function confirmCurrentBaselines() {
    // Only the headshot is confirmable — it is the image every managed
    // reference is generated from and the one the receipt hash-binds. This
    // used to refuse unless a Front Full-Body was also present, which gated
    // confirmation on an upload that identity never reads.
    if (!baseline.headshot) {
      toast("Add a Front Headshot to confirm as the identity source.", "warn");
      return;
    }
    await chooseSource("headshot", baseline.headshot);
  }

  /*
   * WHICH LANE GENERATES A DERIVED VIEW.
   *
   * Two lanes can write `character.views`, and they are not interchangeable:
   *
   *   z-image (`generateView`)  text-to-image. The Recipe declares NO LoadImage,
   *                             so it cannot see the character at all — it
   *                             renders whoever `character.description` describes.
   *   Qwen-Image-Edit (managed) image-conditioned. "Image 1 is the selected
   *                             character source authority. Preserve the exact
   *                             person's face, hair, skin tone…"
   *
   * On 2026-08-16 every tile was repointed to z-image, for two stated reasons:
   * the Qwen package is ~30 GB and minutes per view, and its candidate is bound
   * to `character.updatedAt` so an edit made it "stale and unrunnable".
   *
   * The second reason does not survive checking. Staleness is a projection STATE,
   * not a failure: `candidateMatchesObservation` returning false yields
   * `state: "stale"` with a reason, and the workbench treats "stale" exactly like
   * "ready" and re-issues. Only a change BETWEEN preview and accept is a hard 409.
   *
   * The first reason is real but does not make z-image a substitute, because a
   * cheap lane that returns a stranger is not a cheaper version of a lane that
   * returns the character. For a photo-first character — now the supported path —
   * z-image has no way to reach the face, and with no description it cannot run
   * at all.
   *
   * So: conditioned lane when there is a confirmed source to condition ON;
   * z-image only for the described character, where text is genuinely all there
   * is. Headshot stays on z-image either way — it IS the identity source, and the
   * managed headshot Recipe requires a `front` source that readiness forbids.
   */
  /**
   * Does this tile's button open the conditioned workbench, or queue a render?
   *
   * Extracted 2026-08-23 so the BUTTON can say which. It was inlined in
   * `generateDerivedView`, so the reference pack -- which only receives a
   * callback -- labelled every tile "Recipe Candidate" in Advanced mode and
   * described it as "the evidence-only … workbench". For `headshot`,
   * `3q-left` and `3q-right` that promise was false: those fall through to a
   * z-image render, and on `headshot` the render REPLACES the identity
   * photograph and returns the character to an unconfirmed state.
   */
  /*
   * WHICH POSITIONS HAVE A FINISHED RESULT NOBODY HAS REVIEWED YET.
   *
   * The owner, 2026-08-27: "I closed the side view and when I open it back up I
   * do not see the old vs new and I have to regenerate it".
   *
   * The result was never lost, and Regenerate never lost it either --
   * `generate()` in the workbench returns early on a succeeded, un-adopted Run
   * and reconnects to it instead of rendering. Confirmed by the owner: "when I
   * clicked regenerate the old generation did show up."
   *
   * So the defect was purely that the ONLY route back to an un-reviewed result
   * was a button reading "Regenerate", on a rig where a render is the expensive
   * thing. A careful producer does not press that, which means the safest user
   * is the one most likely to lose work they still have.
   *
   * This asks each managed position whether a Run finished without being
   * adopted, so the pack can SAY so and offer a button that admits it costs
   * nothing. It queues no render and reads no GPU -- three projection GETs.
   */
  const [awaitingReview, setAwaitingReview] = useState<
    Partial<Record<CharacterManagedReferenceTargetView, boolean>>
  >({});

  useEffect(() => {
    let current = true;
    const targets = ["body", "side", "back"] as const;
    void Promise.all(
      targets.map(async (target) => {
        const definition = characterManagedReferenceRecipeForTarget(target, managedReferenceEngine);
        if (!definition) return [target, false] as const;
        try {
          const projection = await getRegisteredCharacterManagedReferenceProjection(
            definition,
            character.id,
          );
          const provenance = character.viewProvenance?.[target];
          /*
           * THREE conditions, and the first one is the one I got wrong.
           *
           * `state === "accepted"` means the issued candidate still matches the
           * inputs it was issued against. The projection computes this itself
           * and returns "stale" the moment those inputs move -- which is what a
           * new upload does.
           *
           * Without it this badged the owner's Front Full-Body, which he had
           * just UPLOADED, because an old generated Run for that position had
           * succeeded months earlier and an upload writes no `viewProvenance`.
           * So "no provenance" read as "never reviewed" and the pack invited him
           * to review a result he had deliberately replaced with his own image.
           * His words: "I never generated a new one I uploaded a new front full
           * body and now that is acting like I generting a new one".
           *
           * A guard that cries on a position the producer has already settled is
           * worse than no guard, because it teaches them to ignore the badge
           * that matters.
           */
          const pending = projection.state === "accepted"
            && projection.run?.status === "succeeded"
            && provenance?.runId !== projection.run.id;
          return [target, pending] as const;
        } catch {
          // Advisory only. A projection that cannot be read must never block the
          // pack from rendering, and silence is the correct failure here.
          return [target, false] as const;
        }
      }),
    ).then((entries) => {
      if (current) setAwaitingReview(Object.fromEntries(entries));
    });
    return () => {
      current = false;
    };
  }, [character.id, character.updatedAt, character.viewProvenance, managedReferenceEngine]);

  /*
   * THE ROUTING PREDICATE ASKS THE RECIPE (2026-09-05). It used to ask
   * "is the headshot the selected source?", which refused a Side or Back turn
   * whenever the artist had selected the Full Body (registry 14's own
   * instruction) and never consulted the Recipe's source rule. Now each
   * target's Recipe answers whether it has an Image 1 it can run from
   * (`characterManagedReferenceSourceReady`: the resolved Image 1, allowed by
   * the rule, byte-current), the same answer the candidate server gives at
   * issue. headshot and the 3/4 views keep today's fallthrough (the GPU-budget
   * decision recorded in generateDerivedView).
   */
  function derivedViewOpensWorkbench(
    target: CharacterManagedReferenceTargetView,
  ): boolean {
    /* A Headshot opens the workbench when its recipe can run: a character sourced from its full-body front (#169). */
    if (target !== "body" && target !== "side" && target !== "back" && target !== "headshot") return false;
    const definition = characterManagedReferenceRecipeForTarget(target, managedReferenceEngine);
    return !!definition && characterManagedReferenceSourceReady(definition, character);
  }

  /*
   * A FULL-FIGURE TURN HAS ONLY ITS WORKBENCH (2026-09-28, review of the klein
   * swim lane). The DGX Spark's Full Body, Side and Back are klein turns of a
   * full-body picture (`fullBodyAuthority: "reviewed-or-upload"`). When one
   * could not run yet, `generateDerivedView` fell through to `generateView`,
   * the words-only lane: with an empty description (the owner's rule for every
   * character) it refused "reference views are generated from text", and with
   * one it drew a words-only stranger into the slot, around the turn's own
   * refusal. On the Spark a headshot-only character showed three Generate
   * buttons that could only do that. So a full-figure turn opens its workbench
   * or nothing, and where it cannot run the tile and the card show what it is
   * waiting for instead of a Generate. Every 5090 Qwen rule takes a headshot,
   * so both answers are false/null there and its positions are unchanged.
   */
  function managedReferenceFullFigureTurn(target: CharacterManagedReferenceTargetView): boolean {
    const definition = characterManagedReferenceRecipeForTarget(target, managedReferenceEngine);
    return definition?.sourceRule.fullBodyAuthority === "reviewed-or-upload";
  }

  function managedReferenceFullFigureBlock(target: CharacterManagedReferenceTargetView): string | null {
    const definition = characterManagedReferenceRecipeForTarget(target, managedReferenceEngine);
    const wait = definition ? characterManagedReferenceFullFigureWait(definition, character) : null;
    if (!definition || !wait) return null;
    const engine = CHARACTER_MANAGED_REFERENCE_ENGINE_LABELS[characterManagedReferenceEngine(definition)];
    if (wait === "select-source") {
      return `Confirm an identity source first; ${engine} turns the Front Full-Body under it.`;
    }
    return target === "body"
      ? `${engine} re-draws a full-body picture on this machine; from a headshot it would invent the body. Upload one.`
      : `${engine} turns a full-body picture on this machine; from a headshot it would invent the body. Upload a Front Full-Body first.`;
  }

  /*
   * Returns whether the action was ACCEPTED, so a caller that is closing its own
   * dialog to make way can decline to. Every refusal below is a toast followed
   * by a bare `return`, and the reference pack was closing the inspect dialog
   * BEFORE calling this -- so a refusal left the producer looking at nothing,
   * with a toast as the only clue. The owner read that as "it closed for some
   * reason", which is exactly what it was.
   */
  async function generateDerivedView(
    target: CharacterManagedReferenceTargetView,
  ): Promise<boolean> {
    // A full-figure turn never falls through to the words-only lane below; its
    // workbench refuses in its own words when it cannot run (2026-09-28).
    if (derivedViewOpensWorkbench(target) || managedReferenceFullFigureTurn(target)) {
      return await openManagedReferenceWorkbench(target);
    }
    if (target === "body") {
      // The text lane must never land over a reviewed Qwen body or the
      // selected source; the admission refuses too, this just says so first.
      const refusal = fullBodyRenderRefusal(character);
      if (refusal) {
        toast(refusal, "warn");
        return false;
      }
    }
    /*
     * A headshot render REPLACES the bound identity photograph.
     *
     * `adoptCharacterReferenceRender` writes `views.headshot` and mirrors it to
     * `character.image`, and `characterBaselineReadiness` treats a replaced
     * headshot as unconfirmed -- deliberately, because "every managed reference
     * is GENERATED FROM that image" and re-confirming is evidence discipline.
     * That is correct and stays.
     *
     * What was missing is that nothing said so before spending the render. The
     * producer clicked a control captioned as evidence-only and got a
     * text-generated stranger in place of their photograph, with casting and
     * every managed-reference lane refusing until they re-confirmed.
     */
    if (target === "headshot" && character.sourceArtifact) {
      const proceed = await confirmDialog({
        title: "Replace the confirmed identity photograph?",
        body:
          "This renders a NEW Front Headshot from the character's description and puts it in"
          + " place of the photograph currently bound as the identity source. Every managed"
          + " reference is generated from that image, so the character returns to an"
          + " unconfirmed state until you confirm the new one. The current photograph is"
          + " kept in version history.",
        confirmLabel: "Render a new headshot",
        cancelLabel: "Keep the current one",
      });
      if (!proceed) return false;
    }
    /*
     * Everything else goes to z-image, and for two different reasons.
     *
     * `headshot` because it IS the identity source: the managed headshot Recipe
     * conditions on a `front` view that readiness forbids, so there is nothing
     * to condition on yet.
     *
     * `3q-left` / `3q-right` because no path in this panel offers them to the
     * conditioned lane. Their managed Recipes exist and accept exactly the
     * Headshot this component confirms, but `missingDerivedTargets` is
     * ["body", "side", "back"], so the Easy pack never queues a 3/4 view and the
     * arm above never claims one. A photo-first character therefore gets a
     * stranger for both 3/4 positions. That is a real gap, left alone
     * deliberately: closing it means sending two more views through the ~30 GB
     * Qwen lane per character, which is a GPU-budget decision and not a
     * refactor. docs/CHARACTER_SHEET_STANDARD.md 5.1 also measures turnarounds
     * as not improving identity, so the cheap lane is not obviously the wrong
     * one here -- it is just not the one this function's rule describes.
     *
     * Written as one call, not two identical branches. The 3/4 arm used to be
     * spelled out separately and did exactly what the fallthrough does, which
     * reads as a policy that is enforced somewhere.
     */
    void generateView(target);
    return true;
  }

  async function openManagedReferenceWorkbench(
    target: CharacterManagedReferenceTargetView,
  ): Promise<boolean> {
    /*
     * ONE REFUSAL, THE RECIPE'S OWN (2026-09-05). A real dependency, not a
     * policy gate: every managed Recipe CONDITIONS ON an image, so it needs
     * an Image 1 it can run from. The question used to be "is the headshot
     * the selected source?" for every target, which refused a Side or Back
     * turn whenever the artist had selected the Full Body. And Easy mode used
     * to PUT /api/characters/[id]/source here, silently re-binding the
     * identity to its preferred view before opening the workbench: that flip
     * bumped the character's revision and staled every candidate on the
     * record, including the two good turns of the night of 2026-09-05. The
     * only source selection left is the artist's, through `chooseSource` and
     * its dialog.
     */
    const definition = characterManagedReferenceRecipeForTarget(target, managedReferenceEngine);
    if (!definition || !characterManagedReferenceSourceReady(definition, character)) {
      const allowedViews: readonly CharacterSourceView[] =
        definition?.sourceRule.allowedManagedViews ?? [];
      const allowed = allowedViews
        .map((view) => CHARACTER_REFERENCE_LABEL[view])
        .join(" or ");
      toast(
        definition && characterManagedReferenceFullFigureWait(definition, character) === "upload-full-body"
          ? `On this machine ${CHARACTER_REFERENCE_LABEL[target]} is drawn by FLUX.2 klein from a full-body picture of the character; from a headshot it would invent the body. Upload a Front Full-Body picture first.`
          : `${CHARACTER_REFERENCE_LABEL[target]} is drawn from ${allowed || "a selected Source Artifact"}; select one in the studio first.`,
        "warn",
      );
      return false;
    }
    if (studioMode === "easy") {
      const missingSupportingViews = (definition.supportingSourceRules ?? [])
        .map((rule) => rule.managedView)
        .filter((view) => !views[view]);
      if (missingSupportingViews.length > 0) {
        toast(
          `${CHARACTER_REFERENCE_LABEL[target]} needs ${missingSupportingViews.map((view) => CHARACTER_REFERENCE_LABEL[view]).join(" and ")} before its current tested Recipe can run. Upload the baseline directly if that reference is unavailable.`,
          "warn",
        );
        return false;
      }
    }
    setManagedReferenceWorkbench(target);
    return true;
  }

  function beginEasyReferencePack() {
    if (easyPackQueue.length > 0) {
      void openManagedReferenceWorkbench(easyPackQueue[0]);
      return;
    }
    if (easyGeneratableTargets.length === 0) return;
    setEasyPackQueue([...easyGeneratableTargets]);
    void openManagedReferenceWorkbench(easyGeneratableTargets[0]);
  }

  function managedReferenceAdopted(updated: Character) {
    onChange(updated);
    invalidateCastLibraries();
    if (studioMode !== "easy" || !managedReferenceWorkbench) return;
    setEasyPackQueue((current) => {
      const remaining = current.filter(
        (target) => target !== managedReferenceWorkbench,
      );
      const next = remaining[0];
      if (next) {
        window.setTimeout(() => setManagedReferenceWorkbench(next), 0);
      }
      return remaining;
    });
  }
  /**
   * Generate one reference view on z-image, through the governed route.
   *
   * This replaced `openManagedReferenceWorkbench`, which admitted a
   * Qwen-Image-Edit Workflow Package: ~30 GB of weights, minutes per view, and a
   * candidate hash-bound to the character revision — so a view generated after
   * ANY change to the record refused to run as "stale" and left a dead terminal
   * error in the panel.
   *
   * 2.5 takes identity from ONE image, so a generated turnaround is a reference
   * sheet panel rather than the identity, and the shared-seed z-image path this
   * route used before Qwen is the right cost for that job: seconds, warm model,
   * no candidate ceremony. The poll settles it and binds the identity source.
   */
  async function generateView(view: CharacterReferenceView) {
    if (!isCharacterView(view)) {
      toast(`${CHARACTER_REFERENCE_LABEL[view]} is not a generated view.`, "warn");
      return;
    }
    /*
     * This lane is TEXT-TO-IMAGE. `templates/z-image-turbo.json` declares no
     * LoadImage node, so `compileCharacterReferencePrompt` compiles the
     * character's DESCRIPTION and throws on a blank one
     * (`character-reference-recipe.ts:152`).
     *
     * A producer who created this character from a photograph has no
     * description, and what they saw was that throw surfaced verbatim as
     * "character description: Executable prompt text must contain a
     * non-whitespace character." — a compiler message for a field they were
     * never asked to fill. Say what is actually needed instead.
     *
     * Note what this lane can and cannot do for them: it renders from words, so
     * a turnaround generated here is a DIFFERENT person from the uploaded photo.
     * That is fine for its stated job — sheet panels supply costume and
     * silhouette while the confirmed image supplies identity — but only when the
     * description is theirs. With no description there is nothing to render.
     */
    if (!character.description?.trim()) {
      toast(
        "This character has no description, and reference views are generated from text. Add one in Edit, or use the confirmed photo on its own; a single confirmed headshot is all a Shot needs.",
        "warn",
      );
      return;
    }
    setBusy("generate");
    try {
      onChange(await renderCharacterReference(character.id, view));
      invalidateCastLibraries();
      toast(`Generating ${CHARACTER_REFERENCE_LABEL[view]}…`, "info");
    } catch (err) {
      toast(
        err instanceof Error ? err.message : "Could not start the render.",
        "error",
      );
    } finally {
      setBusy(null);
    }
  }
  async function restoreVersion(version: CharacterReferenceVersion) {
    if (!isCharacterUploadView(version.view)) return;
    const confirmed = await confirmDialog({
      title: `Restore archived ${CHARACTER_REFERENCE_LABEL[version.view]}?`,
      body: "The current slot is archived first, so this is reversible. The selected Source Artifact does not move.",
    });
    if (!confirmed) return;
    setBusy("restore");
    try {
      const updated = await restoreCharacterReference(
        character.id,
        version.view,
        version,
        character.views?.[version.view] ?? null,
      );
      onChange(updated);
      invalidateCastLibraries();
      toast(`${CHARACTER_REFERENCE_LABEL[version.view]} restored; Source Artifact unchanged.`, "info");
    } catch (err) {
      toast(
        err instanceof Error ? err.message : "Reference restore failed.",
        "error",
      );
    } finally {
      setBusy(null);
    }
  }
  async function save() {
    setBusy("save");
    try {
      const updated = await editCharacter(character.id, {
        name,
        description: desc,
        config: Object.keys(config).length ? config : undefined,
      });
      onChange(updated);
      invalidateCastLibraries();
      setEditing(false);
    } catch (err) {
      toast(
        err instanceof Error ? err.message : "Failed to save character.",
        "error",
      );
    } finally {
      setBusy(null);
    }
  }
  async function del() {
    if (
      !(await confirmDialog({
        title: `Delete "${character.name}" from Character Studio?`,
        body: "Deletes this character only when no project snapshot, voice, or retained managed-reference evidence depends on it. Stored history is not silently discarded. This can't be undone once eligible.",
        danger: true,
      }))
    )
      return;
    setBusy("delete");
    try {
      await removeCharacter(character.id);
      onRemove(character.id);
      // Drop the deleted character from every mounted cast picker (else it lingers in
      // the scene "Cast" list until a hard reload — the shared library cache was stale).
      invalidateCastLibraries();
      toast(`Deleted "${character.name}" from Character Studio.`, "info");
    } catch (err) {
      toast(
        err instanceof Error ? err.message : "Failed to delete character.",
        "error",
      );
      setBusy(null);
    }
  }
  /*
   * The literal Side and Headshot workbenches bind the 5090's Qwen definitions
   * by name; on a machine whose lane is not Qwen (the DGX Spark's klein set,
   * 2026-09-28) every view opens the registered workbench with that machine's
   * definition, the same path the Full Body and the Back always took.
   */
  const literalQwenWorkbench = managedReferenceEngine === "qwen-image-edit";
  const registeredManagedReferenceRecipe =
    managedReferenceWorkbench
    && (!literalQwenWorkbench
      || (managedReferenceWorkbench !== "side"
        && managedReferenceWorkbench !== "headshot"))
      ? characterManagedReferenceRecipeForTarget(managedReferenceWorkbench, managedReferenceEngine)
      : null;
  const status = characterStatus(character);
  const formLine = characterCastFormLine(character.castForm);
  return (
    /*
     * THE CHARACTER, AS THE HERO (2026-11-17, the Canvas Studio's branding pass; the studio home's Continue hero is
     * its model). The character's own picture is large on the left, lit from behind by itself; beside it the name in
     * display type, who they are in one line and a plain status, then the identity, the reference pack and the looks
     * as a gallery, with pose and voice in their own column. Every control is the one it was.
     */
    <article data-character-hero={character.id} aria-label={character.name} className={cn(PANEL_1, "zb-home-rise relative isolate")}>
      {/* The light clips itself (the card does not, so the picture's column can stay in view while the page scrolls). */}
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 overflow-hidden rounded-[inherit]">
        {hero && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={viewUrl(hero, { width: 320 })} alt="" className="absolute inset-0 h-full w-full scale-125 object-cover opacity-25 blur-3xl saturate-150" />
        )}
        <div className="zb-home-drift absolute -left-1/4 -top-1/2 h-[120%] w-[60%] rounded-full bg-radial from-accent/20 to-transparent blur-3xl" />
        <div className="zb-home-drift absolute -bottom-1/2 -right-1/4 h-[120%] w-[55%] rounded-full bg-radial from-brand-magenta/15 to-transparent blur-3xl [animation-delay:-9s]" />
        <div className="absolute inset-0 bg-linear-to-b from-bg/30 via-bg/65 to-bg/90" />
      </div>
      <div className="grid items-start gap-5 p-3 sm:p-5 lg:grid-cols-[minmax(0,19rem)_minmax(0,1fr)] lg:gap-7 2xl:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <div className={cn("relative min-w-0", STICKY_MEDIA_FROM.lg)}>
          <button
            type="button"
            onClick={() => hero && setHeroInspectView(displayedHeroView)}
            disabled={!hero}
            title={hero ? "Open full size" : "No reference yet"}
            className="focusable group/hero relative block aspect-[3/4] w-full overflow-hidden rounded-xl bg-[radial-gradient(ellipse_at_50%_30%,var(--color-panel-2),var(--color-bg)_75%)] shadow-[0_40px_90px_-40px_rgb(0_0_0/0.95)] ring-1 ring-white/10 disabled:cursor-default"
          >
            {hero ? (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={viewUrl(hero)}
                  alt={character.name}
                  className="h-full w-full object-contain transition-transform duration-700 group-hover/hero:scale-[1.02]"
                />
                {isCharacterView(displayedHeroView) && pendingViews.has(displayedHeroView) && (
                  <span className="absolute inset-0 grid place-items-center bg-bg/55 text-accent">
                    <Spinner />
                  </span>
                )}
                <span className="absolute bottom-3 left-3 inline-flex max-w-[calc(100%-1.5rem)] items-center gap-1.5 rounded-full bg-bg/70 px-2.5 py-1 text-2xs font-semibold text-fg ring-1 ring-inset ring-white/10 backdrop-blur-md">
                  <span className="truncate">{CHARACTER_REFERENCE_LABEL[displayedHeroView]}</span>
                  <span aria-hidden className="text-muted">· full size ↗</span>
                </span>
              </>
            ) : (
              <span className="grid h-full place-items-center text-meta text-muted">
                {rendering ? (
                  <span className="flex items-center gap-1 text-accent">
                    <Spinner /> drawing…
                  </span>
                ) : (
                  "No picture yet"
                )}
              </span>
            )}
          </button>
          {/* Which picture is on show: a glass switch over its top edge, beside (never inside) the picture's button. */}
          <div className="pointer-events-none absolute inset-x-0 top-0 flex justify-center p-2.5">
            <div className="pointer-events-auto flex max-w-full gap-0.5 overflow-x-auto rounded-full bg-bg/65 p-1 ring-1 ring-inset ring-white/10 backdrop-blur-md">
            {CHARACTER_VIEWS.filter((view) => views[view]).map((view) => (
              <button
                key={view}
                type="button"
                onClick={() => setHeroView(view)}
                aria-pressed={displayedHeroView === view}
                title={VIEW_LABEL[view]}
                className={cn(
                  "focusable shrink-0 rounded-full px-2.5 py-1 text-2xs font-semibold transition-colors",
                  displayedHeroView === view ? "bg-accent text-bg" : "text-fg/75 hover:text-fg",
                )}
              >
                {HERO_VIEW_SHORT[view]}
              </button>
            ))}
            </div>
          </div>
        </div>

        {/* The identity and reference pack take the room; the actor's assets (pose, voice, looks) are a narrow column
            beside them. Half and half left the assets column mostly empty (2026-09-26 audit, canvas-desk). */}
        <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
          <section className="flex min-w-0 flex-col">
            {editing ? (
              <div className="space-y-2">
                <label className="text-2xs uppercase tracking-wider text-muted">
                  Name
                </label>
                <TextInput
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="h-8 text-sm"
                />
                {/* Full builder — the drill-down control */}
                <div className="grid grid-cols-2 gap-2">
                  {CONFIG_GROUPS.flatMap((g) => g.fields).map((f) =>
                    f.options ? (
                      <div key={f.key}>
                        <label className="text-2xs text-muted">
                          {f.label}
                        </label>
                        <Select
                          value={config[f.key] ?? ""}
                          onChange={(e) => setField(f.key, e.target.value)}
                          size="sm"
                        >
                          <option value="">—</option>
                          {f.options.map((o) => (
                            <option key={o} value={o}>
                              {o}
                            </option>
                          ))}
                        </Select>
                      </div>
                    ) : (
                      <div key={f.key}>
                        <label className="text-2xs text-muted">
                          {f.label}
                        </label>
                        <TextInput
                          value={config[f.key] ?? ""}
                          onChange={(e) => setField(f.key, e.target.value)}
                          placeholder={f.placeholder}
                          className="h-8 text-xs"
                        />
                      </div>
                    ),
                  )}
                </div>
                <label className="text-2xs uppercase tracking-wider text-muted">
                  Description
                </label>
                {!descriptionIsBuilderOwned(desc, config) && (
                  <p className="text-2xs leading-relaxed text-muted">
                    Written by hand or by the casting room, and every render reads it. The fields
                    above don&apos;t rewrite it; clear it to build a new one from them.
                  </p>
                )}
                <Textarea
                  rows={3}
                  value={desc}
                  onChange={(e) => setDesc(e.target.value)}
                  className="text-xs"
                />
                <DescriptionCount text={desc} />
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={save}
                    disabled={busy === "save"}
                  >
                    {busy === "save" ? <Spinner /> : "Save"}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setEditing(false)}
                  >
                    Cancel
                  </Button>
                  <span className="ml-auto self-center text-2xs text-muted">
                    Saves planning metadata; no render starts.
                  </span>
                </div>
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
                <div className="min-w-0 flex-[1_1_20rem]">
                  <p className="flex items-center gap-2 text-meta font-semibold uppercase tracking-[0.3em] text-accent">
                    <span aria-hidden className="size-1.5 rounded-full bg-accent shadow-[0_0_8px_var(--color-accent)]" />
                    Character
                  </p>
                  {renaming ? (
                    <TextInput
                      autoFocus
                      disabled={busy === "rename"}
                      value={renameVal}
                      onChange={(e) => setRenameVal(e.target.value)}
                      onBlur={saveRename}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") saveRename();
                        if (e.key === "Escape") {
                          setRenameVal(character.name);
                          setRenameError(null);
                          setRenaming(false);
                        }
                      }}
                      className="mt-2 h-12 max-w-xl text-2xl font-semibold tracking-tight"
                      maxLength={80}
                    />
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setRenameVal(character.name);
                        setRenameError(null);
                        setRenaming(true);
                      }}
                      className="focusable group mt-1.5 flex min-w-0 max-w-full items-baseline gap-2 rounded-md text-left"
                      title="Click to rename"
                    >
                      <h2 className="truncate text-3xl font-semibold leading-[1.1] tracking-tight sm:text-4xl 2xl:text-5xl">
                        {character.name}
                      </h2>
                      <span className="shrink-0 text-sm text-muted opacity-0 transition-opacity group-hover:opacity-100">
                        ✎
                      </span>
                    </button>
                  )}
                  {(character.description || formLine) && (
                    <p className="mt-2 line-clamp-2 max-w-3xl text-base leading-relaxed text-fg/80">
                      {character.description || formLine}
                    </p>
                  )}
                  <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
                    <span data-character-status className="inline-flex items-center gap-2 text-sm font-medium text-fg">
                      <StatusDot tone={status.tone} />
                      {status.label}
                    </span>
                    {rendering && (
                      <Badge tone="accent">
                        <Spinner /> {character.pending!.length} left
                      </Badge>
                    )}
                    {studioMode === "advanced" && (
                      <Badge tone={baseline.ready ? "good" : "warm"}>
                        {baseline.ready ? "Ready" : "Needs an identity source"}
                      </Badge>
                    )}
                  </div>
                </div>
                  {/* The actor's own actions sit beside the name, so they cost no row at the page's foot (2026-09-29). */}
                  <div className="flex flex-col items-start gap-2 sm:items-end">
                  <div className="flex flex-wrap items-center gap-1.5 sm:justify-end">
                    {/*
                      "Use in a scene" was removed on 2026-08-21. It linked to
                      /canvas?compose=<id>, and CharacterLibrary only ever renders
                      INSIDE the Canvas characters tab, so it was a self-link: the
                      composer it asked for is fenced by INGREDIENTS_RENDERING_ENABLED,
                      and canvas-studio.tsx strips the ?compose= command and replaces
                      the URL straight back to ?tab=characters. Pressing it moved
                      nothing on screen.

                      Casting a character happens on a Shot, through the ＋Cast
                      control, which is where the cast policy and the lane decision
                      both live.
                    */}
                    {CHARACTER_STUDIO_CAPABILITIES.inventory
                      .uploadManagedReference && (
                      <Button
                        size="sm"
                        variant="subtle"
                        onClick={() => pickFileFor("front")}
                        disabled={!!busy || rendering}
                        title="Replace the optional imported source image"
                      >
                        {busy === "upload" ? <Spinner /> : "↑ Replace imported source"}
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="subtle"
                      onClick={() => setEditing(true)}
                      disabled={!!busy}
                    >
                      ✏️ Edit
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={del}
                      disabled={!!busy}
                    >
                      Delete
                    </Button>
                  </div>
                  <Segmented semantics="pressed" label="Studio mode" value={studioMode} onChange={setStudioMode}
                    options={[{ id: "easy", label: "Easy" }, { id: "advanced", label: "Advanced" }]} />
                  </div>
                </div>
                {renameError && (
                  <p role="alert" className="mt-2 text-xs text-danger">
                    {renameError} Your typed name is kept; press Enter or leave the field to retry.
                  </p>
                )}
                {/* A CAST VARIANT (2026-11-16) says whom it was drawn from; provenance only, never her identity. */}
                {character.derivedFrom && <p className="mt-2 text-meta text-muted">Drawn from <span className="text-fg">{character.derivedFrom.name}</span>&apos;s own {character.derivedFrom.reference.view === "body" ? "Full Body" : character.derivedFrom.reference.view} picture in {character.derivedFrom.medium}, for one film. {character.derivedFrom.name} is unchanged.</p>}
                {/* What the character IS, for casting and training (2026-11-12): recorded here where the character is made, with the Director's own row and owner. */}
                {character.castForm ? (
                  <div className="mt-1 space-y-1">
                    <p className="text-meta text-muted">Drawn as <span className="text-fg">{character.castForm.form}</span> ({character.castForm.pronoun}) · read by the Director&apos;s casting and the Training Studio</p>
                    <CastFormChange character={character} recorded={character.castForm} onSaved={async (form) => { onChange({ ...character, castForm: form }); invalidateCastLibraries(); }} />
                  </div>
                ) : (
                  <div className={cn("mt-2 space-y-1 p-2", PANEL_2)}>
                    <p className="text-meta text-muted">{`What ${character.name} is (a woman, a man, a being of light…) is not recorded yet. The Director's casting and the Training Studio read it; without it they say "they".`}</p>
                    <ul><CastFormRow character={character} recorded={null} onSaved={async (form) => { onChange({ ...character, castForm: form }); invalidateCastLibraries(); }} /></ul>
                  </div>
                )}

                <CharacterBaselineSetup
                  key={character.id}
                  character={character}
                  managedReferenceEngine={managedReferenceEngine}
                  baseline={baseline}
                  mode={studioMode}
                  busy={!!busy || rendering}
                  onUpload={pickFileFor}
                  onGenerate={(target) => generateDerivedView(target)}
                  bodyRenderRefusal={
                    derivedViewOpensWorkbench("body")
                      ? null
                      : managedReferenceFullFigureBlock("body") ?? fullBodyRenderRefusal(character)
                  }
                  onInspect={setHeroInspectView}
                  onConfirm={() => void confirmCurrentBaselines()}
                  sourceView={
                    sourceResolution.status === "selected"
                      ? sourceResolution.artifact.selectedFrom.view
                      : null
                  }
                  onChooseSource={(view, ref) => void chooseSource(view, ref)}
                  sourceCandidates={sourceCandidates}
                />

                {studioMode === "advanced" && (
                <div className={cn(PANEL_2, "mt-2 p-2.5")}>
                  <div className="flex items-center gap-2">
                    <span className="text-2xs font-semibold uppercase tracking-[0.14em] text-muted">
                      Source Artifact
                    </span>
                    {sourceResolution.status === "selected" ? (
                      <Badge tone="good">hash-bound</Badge>
                    ) : (
                      <Badge tone="warm">
                        {sourceResolution.status === "invalid-selection"
                          ? "invalid"
                          : "not selected"}
                      </Badge>
                    )}
                  </div>
                  {sourceResolution.status === "selected" ? (
                    <div className="mt-1 min-w-0 text-2xs text-muted">
                      <div className="truncate text-fg">
                        {
                          VIEW_LABEL[
                            sourceResolution.artifact.selectedFrom.view
                          ]
                        }{" "}
                        · {sourceResolution.artifact.provenance}
                      </div>
                      <div className="truncate font-mono text-3xs">
                        sha256:{sourceResolution.artifact.artifactSha256}
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setHeroInspectView(
                            sourceResolution.artifact.selectedFrom.view,
                          )
                        }
                        className="focusable mt-1 max-w-full truncate rounded border border-line px-1.5 py-0.5 font-mono text-3xs text-fg hover:border-accent"
                        title={sourceResolution.ref.filename}
                      >
                        Inspect · {sourceResolution.ref.filename}
                      </button>
                    </div>
                  ) : (
                    <p className="mt-1 text-2xs leading-relaxed text-warm">
                      {sourceResolution.reason} Existing views are preserved
                      inventory, not identity authority.
                    </p>
                  )}
                  {CHARACTER_STUDIO_CAPABILITIES.inventory
                    .selectSourceArtifact && sourceCandidates.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {sourceCandidates.map((candidate) => {
                        const selected =
                          sourceResolution.status === "selected" &&
                          sameComfyRef(sourceResolution.ref, candidate.ref);
                        return (
                          <Button
                            key={`${candidate.view}:${candidate.ref.subfolder}:${candidate.ref.filename}`}
                            size="sm"
                            variant={selected ? "subtle" : "warm"}
                            disabled={selected || !!busy || rendering}
                            onClick={() =>
                              void chooseSource(candidate.view, candidate.ref)
                            }
                            title={`${candidate.provenance}; selection hashes the exact current bytes`}
                          >
                            {busy === "source" && !selected ? (
                              <Spinner />
                            ) : selected ? (
                              `✓ ${VIEW_LABEL[candidate.view]} selected`
                            ) : (
                              `Use ${VIEW_LABEL[candidate.view]} as source`
                            )}
                          </Button>
                        );
                      })}
                    </div>
                  )}
                </div>
                )}

                {studioMode === "easy" && baseline.ready && missingDerivedTargets.length > 0 && (
                  <div data-next-step="reference-pack" className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-3 border-l-2 border-accent/70 py-1 pl-4">
                    <div className="min-w-48 flex-1">
                      <p className="text-2xs font-semibold uppercase tracking-[0.25em] text-accent">Next step</p>
                      <div className="mt-0.5 text-base font-semibold tracking-tight text-fg">Complete the reference pack</div>
                      {/* A klein pack with nothing it can turn does not describe generating; its upload sentence below is the step (2026-09-28). */}
                      {!kleinPackWaitsForUpload && (
                        <p className="mt-0.5 text-meta text-muted">
                          Generate each missing position in turn; you review every result before it is used.
                        </p>
                      )}
                      {/*
                        Shots freeze their panels. `castDescriptors[id].turnarounds`
                        is snapshotted at casting and the render path is forbidden
                        from reading the character store, so a view adopted now
                        does not reach a Shot that was cast earlier — re-casting is
                        the refresh command (store.ts, types.ts:1144). That was
                        documented in three places in the code and stated in none
                        to the producer, whose reasonable expectation is that
                        adding a full-body changes the next render. It does not.
                      */}
                      <p className="mt-1 text-3xs text-muted/80">
                        Shots already cast with this character keep the panels they
                        froze. Re-cast them to pick up positions you add now.
                      </p>
                      {managedReferenceEngine === "flux2-klein-base" && !kleinPackWaitsForUpload && (
                        <p className="mt-1 text-3xs text-warm">
                          Drawn on this machine by FLUX.2 klein from the Front Full-Body picture.
                          Each generated position is the model&rsquo;s guess at an angle your pictures
                          do not show: compare it with the character before you use it.
                        </p>
                      )}
                      {easyBlockedTargets.length > 0 && (
                        <p className="mt-1 text-3xs text-warm">
                          {managedReferenceEngine === "flux2-klein-base"
                            ? `${easyBlockedTargets.map((target) => CHARACTER_REFERENCE_LABEL[target]).join(", ")}: this machine turns a full-body picture of the character; from a headshot klein would invent the body. Upload a Front Full-Body picture first.`
                            : `${easyBlockedTargets.map((target) => CHARACTER_REFERENCE_LABEL[target]).join(", ")} needs a starting reference before its current correction Recipe can run.`}
                        </p>
                      )}
                    </div>
                    {/* On the DGX Spark's klein lane a pack with nothing it can turn offers no "Generate 0"; the sentence above says what to upload (2026-09-28). */}
                    {!kleinPackWaitsForUpload && (
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={!!busy || rendering || (easyGeneratableTargets.length === 0 && easyPackQueue.length === 0) || managedReferenceWorkbench !== null}
                        onClick={beginEasyReferencePack}
                      >
                        {easyPackQueue.length > 0
                          ? `Continue · ${easyPackQueue.length} remaining`
                          : `Generate ${easyGeneratableTargets.length} missing position${easyGeneratableTargets.length === 1 ? "" : "s"}`}
                      </Button>
                    )}
                  </div>
                )}
                {/* Four managed inventory slots plus preserved recovery evidence; the wireframe and scrub sit on its heading line. */}
                <div className="mt-6">
                  <ReferencePack
                    headerAction={
                      <div className="flex items-center gap-2 text-meta text-muted">
                        {character.pose?.views && (
                          <label className="flex cursor-pointer items-center gap-1.5">
                            <input
                              type="checkbox"
                              checked={showWire}
                              onChange={(e) => setShowWire(e.target.checked)}
                              className="focusable"
                            />
                            Pose lines
                          </label>
                        )}
                        <button
                          type="button"
                          onClick={() => setShowReferenceScrub(true)}
                          className={buttonClass("subtle", "xs")}
                          title="Review the four-stop front, side, back, and mirrored-side reference scrub"
                        >
                          ↻ Turn around
                        </button>
                      </div>
                    }
                    character={character}
                    managedReferenceEngine={managedReferenceEngine}
                    mode={studioMode}
                    baselineReady={baseline.ready}
                    pending={pendingViews}
                    failed={failedSet}
                    inventoryBusy={!!busy || rendering}
                    canUpload={
                      CHARACTER_STUDIO_CAPABILITIES.inventory
                        .uploadManagedReference
                    }
                    canRestore={
                      CHARACTER_STUDIO_CAPABILITIES.inventory
                        .restoreManagedReference
                    }
                    showWire={showWire}
                    onUpload={(view) => pickFileFor(view)}
                    onRestore={(version) => void restoreVersion(version)}
                    onOpenManagedReferenceWorkbench={{
                      side: () => generateDerivedView("side"),
                      headshot: () => generateDerivedView("headshot"),
                      "3q-left": () => generateDerivedView("3q-left"),
                      "3q-right": () => generateDerivedView("3q-right"),
                      body: () => generateDerivedView("body"),
                      back: () => generateDerivedView("back"),
                    }}
                    // So the button can name what it actually does. Without this
                    // the pack has only a callback and guessed from `mode`.
                    managedReferenceAwaitingReview={awaitingReview}
                    managedReferenceOpensWorkbench={{
                      side: derivedViewOpensWorkbench("side"),
                      headshot: derivedViewOpensWorkbench("headshot"),
                      "3q-left": derivedViewOpensWorkbench("3q-left"),
                      "3q-right": derivedViewOpensWorkbench("3q-right"),
                      body: derivedViewOpensWorkbench("body"),
                      back: derivedViewOpensWorkbench("back"),
                    }}
                    // The Full Body tile says why it offers no text render, when the
                    // route would be z-image over a reviewed body or the selected source.
                    // A full-figure turn that cannot run yet (the Spark's klein Full
                    // Body, Side and Back) says what it waits for (2026-09-28).
                    managedReferenceBlocked={{
                      body: derivedViewOpensWorkbench("body")
                        ? undefined
                        : managedReferenceFullFigureBlock("body") ?? fullBodyRenderRefusal(character) ?? undefined,
                      side: managedReferenceFullFigureBlock("side") ?? undefined,
                      back: managedReferenceFullFigureBlock("back") ?? undefined,
                    }}
                  />
                </div>

                {/*
                  * LOOK PLANS UNDER THE REFERENCE PACK (2026-09-29, the owner: the look plans "should be under the
                  * reference package" and "I shouldn't have to scroll"). A look is this character in another outfit,
                  * made from the pack's Headshot and Full Body just above it, so it reads beside them; the Actor
                  * assets column keeps the pose and the voice.
                  */}
                {baseline.ready && (
                  <LooksSection
                    character={character}
                    lookRefusal={lookRefusal}
                    mode={studioMode}
                    onChange={onChange}
                    disabled={
                      rendering || !CHARACTER_STUDIO_CAPABILITIES.planning.looks
                    }
                  />
                )}

                {literalQwenWorkbench && managedReferenceWorkbench === "side" && (
                  <CharacterSideProfileWorkbench
                    character={character}
                    mode={studioMode}
                    onClose={() => setManagedReferenceWorkbench(null)}
                    onCharacterAdopted={(updated) => {
                      managedReferenceAdopted(updated);
                    }}
                  />
                )}

                {literalQwenWorkbench && managedReferenceWorkbench === "headshot" && (
                  <CharacterHeadshotWorkbench
                    character={character}
                    mode={studioMode}
                    onClose={() => setManagedReferenceWorkbench(null)}
                    onCharacterAdopted={(updated) => {
                      managedReferenceAdopted(updated);
                    }}
                  />
                )}

                {registeredManagedReferenceRecipe && (
                  <RegisteredCharacterManagedReferenceWorkbench
                    definition={registeredManagedReferenceRecipe}
                    character={character}
                    mode={studioMode}
                    onClose={() => setManagedReferenceWorkbench(null)}
                    onCharacterAdopted={(updated) => {
                      managedReferenceAdopted(updated);
                    }}
                  />
                )}

                {showReferenceScrub && (
                  <CharacterTurntable
                    character={character}
                    onClose={() => setShowReferenceScrub(false)}
                  />
                )}

                {!hasAnchor && (
                  <p className="mt-auto flex items-center gap-2 pt-4 text-meta text-warm">
                    <StatusDot tone="warm" />
                    Confirm a Front Headshot as the identity source to cast this actor.
                  </p>
                )}
              </>
            )}
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                const target = uploadViewRef.current;
                if (f && target) void upload(f, target);
                uploadViewRef.current = null;
                e.target.value = "";
              }}
            />
          </section>

          <section className="zb-about-glass flex min-w-0 flex-col gap-3 self-start rounded-xl p-3 sm:p-4">
            <div>
              <SectionLabel as="h4">
                Actor assets
              </SectionLabel>
              <p className="mt-0.5 text-meta text-muted">
                Pose and voice travel with {character.name}; the looks sit
                under the reference pack.
              </p>
            </div>
            {baseline.ready ? (
              <>
                <CharacterPosePanel
                  character={character}
                  onChange={onChange}
                  disabled={
                    rendering || !CHARACTER_STUDIO_CAPABILITIES.planning.poses
                  }
                  generationEnabled={
                    CHARACTER_STUDIO_CAPABILITIES.generation.poseGuidance
                  }
                />
                <VoiceShelf character={character} />
              </>
            ) : (
              <Panel level={2} tone="warm" className="p-4 text-center">
                <div className="text-sm font-medium text-fg">Confirm an identity source</div>
                <p className="mt-1 text-meta leading-relaxed text-muted">
                  One confirmed Front Headshot opens poses, voice, looks and scene
                  use. A Front Full-Body is only needed when you render a Look,
                  which binds it as the wardrobe authority.
                </p>
              </Panel>
            )}
          </section>
        </div>
      </div>

      {heroInspectView && views[heroInspectView] && (
        <Portal>
          <CharacterReferenceDetail
            character={character}
            managedReferenceEngine={managedReferenceEngine}
            mode={studioMode}
            view={heroInspectView}
            image={views[heroInspectView]!}
            available={CHARACTER_REFERENCE_VIEWS.filter(
              (view) => views[view],
            )}
            provenance={character.viewProvenance?.[heroInspectView]}
            versions={(character.versions ?? []).filter(
              (version) => version.view === heroInspectView,
            )}
            onNavigate={setHeroInspectView}
            onClose={() => setHeroInspectView(null)}
            onUpload={
              isCharacterUploadView(heroInspectView) &&
              CHARACTER_STUDIO_CAPABILITIES.inventory.uploadManagedReference
                ? () => {
                    const view = heroInspectView;
                    setHeroInspectView(null);
                    pickFileFor(view);
                  }
                : undefined
            }
            onOpenGenerationWorkbench={
              isCharacterManagedReferenceTargetView(heroInspectView)
                ? () => {
                    const view = heroInspectView;
                    setHeroInspectView(null);
                    void openManagedReferenceWorkbench(view);
                  }
                : undefined
            }
            onRestore={
              isCharacterUploadView(heroInspectView) &&
              CHARACTER_STUDIO_CAPABILITIES.inventory
                .restoreManagedReference &&
              !busy &&
              !rendering
                ? (version) => void restoreVersion(version)
                : undefined
            }
          />
        </Portal>
      )}
    </article>
  );
}

function CharacterBaselineSetup({
  character,
  managedReferenceEngine,
  baseline,
  mode,
  busy,
  onUpload,
  onGenerate,
  bodyRenderRefusal,
  onInspect,
  onConfirm,
  sourceView,
  onChooseSource,
  sourceCandidates,
}: {
  character: Character;
  /** The machine's managed-view engine (2026-09-28): the turns' Image 1 differs, so the words do. */
  managedReferenceEngine: CharacterManagedReferenceEngine;
  baseline: ReturnType<typeof characterBaselineReadiness>;
  mode: CharacterStudioMode;
  busy: boolean;
  onUpload: (view: CharacterUploadView) => void;
  onGenerate: (target: "headshot" | "body") => void;
  /** Why the Full Body tile offers no text render, or null when it may (`fullBodyRenderRefusal`). */
  bodyRenderRefusal: string | null;
  onInspect: (view: CharacterReferenceView) => void;
  onConfirm: () => void;
  /**
   * The image identity is currently bound to, and how to rebind it.
   *
   * Easy mode had no way to answer "which picture IS this character?" — the
   * chooser lived behind `studioMode === "advanced"`. That is the single most
   * consequential decision in the whole flow (every managed reference is
   * GENERATED FROM this artifact), and a producer who confirmed the wrong image
   * had no path back short of discovering the mode toggle.
   *
   * Observed 2026-08-19: a character sheet — a typeset poster with a spec block,
   * a four-up turnaround and detail crops — sat in the `front` slot as the bound
   * identity source. Four Full Body renders, ~15 GPU minutes, every one
   * structurally valid and every one conditioned on the poster rather than on
   * the person. Nothing in Easy mode said which image was bound, let alone
   * offered to change it.
   */
  sourceView: CharacterSourceView | null;
  onChooseSource: (view: CharacterSourceView, ref: ComfyRef) => void;
  sourceCandidates: readonly CharacterSourceCandidate[];
}) {
  // ONE required image, one optional one. The old shape was a symmetric
  // two-slot "Required baselines" grid, which said — visually, before any copy
  // was read — that the actor needs two things. It needs one: every managed
  // reference is generated FROM the confirmed headshot, and casting verifies
  // exactly that artifact. The full-body is bound by ONE lane (Looks, as
  // wardrobe/silhouette authority) and is offered here for that, not demanded.
  const canConfirm = !!baseline.headshot && !baseline.identityConfirmed;
  const headshotToRebind =
    sourceView && sourceView !== "headshot"
      ? sourceCandidates.find((c) => c.view === "headshot") ?? null
      : null;
  /*
   * FOLDED ONCE THERE IS NOTHING LEFT TO DECIDE (2026-09-29, the owner on
   * Bandwidth's page: "I shouldn't have to scroll"). A confirmed identity bound
   * to the Front Headshot asks nothing of the producer, and open it was the
   * tallest block on the page. It folds to one line; one click opens Replace
   * and Regenerate again. Unconfirmed, or bound to another picture (which is
   * never confirmed: confirmation requires the headshot), it stays open,
   * because then it IS the next step.
   */
  const settled = baseline.identityConfirmed;
  const [open, setOpen] = useState(false);
  if (settled && !open) {
    return (
      <div className={cn(PANEL_2, "mt-5 flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2")}>
        {baseline.headshot && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={viewUrl(baseline.headshot, { width: 320 })} alt="" className="size-8 shrink-0 rounded-full object-cover ring-1 ring-good/60" />
        )}
        <span className="text-sm font-medium text-fg">
          Identity picture
        </span>
        <span className="min-w-0 flex-1 truncate text-meta text-muted max-sm:order-last max-sm:basis-full">
          the Front Headshot, checked on every render
        </span>
        <Badge tone="good"><StatusDot tone="good" /> Confirmed</Badge>
        <button
          type="button"
          aria-expanded={false}
          onClick={() => setOpen(true)}
          className={buttonClass("ghost", "xs")}
        >
          Replace or regenerate ▸
        </button>
      </div>
    );
  }
  return (
    <div
      className={cn(panelSurface(2, baseline.identityConfirmed ? "good" : "default"), "mt-5 p-3")}
    >
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium text-fg">
            Identity picture
          </div>
          <p className="mt-0.5 text-meta text-muted">
            One confirmed image is all this actor needs. Everything else is optional.
          </p>
        </div>
        <Badge tone={baseline.identityConfirmed ? "good" : "muted"}>
          {baseline.identityConfirmed ? "Confirmed" : "Not confirmed yet"}
        </Badge>
        {settled && (
          <button
            type="button"
            aria-expanded
            onClick={() => setOpen(false)}
            className={buttonClass("ghost", "xs")}
          >
            Fold ▴
          </button>
        )}
      </div>

      {/*
        WHICH image is bound, and how to change it — in Easy mode.

        Shown only when it is actionable: there is a bound source, it is NOT the
        Front Headshot, and a headshot exists to switch to. In the ordinary case
        (headshot bound, which is what readiness requires) this renders nothing,
        so the Easy card stays as quiet as it was.
      */}
      {(() => {
        if (!sourceView || sourceView === "headshot") return null;
        const headshot = headshotToRebind;
        if (!headshot) return null;
        return (
          <div className="mt-2 rounded-md border border-warm/40 bg-warm/5 p-2">
            <p className="text-2xs leading-relaxed text-warm">
              Identity is bound to the <strong>{VIEW_LABEL[sourceView]}</strong>, not
              the Front Headshot. Easy mode has one bound source. Side and Back
              are generated from that one picture, so a full-body bind keeps
              the dress and uses the body&rsquo;s face; a headshot bind keeps
              the face and invents the body.
            </p>
            <Button
              size="sm"
              variant="warm"
              className="mt-1.5"
              disabled={busy}
              onClick={() => onChooseSource("headshot", headshot.ref)}
            >
              Bind identity to the Front Headshot
            </Button>
          </div>
        );
      })()}

      <div className="mt-2 grid gap-2 sm:grid-cols-[1.15fr_1fr]">
        <div
          className={`flex items-center gap-2 rounded-md border p-2 ${
            baseline.identityConfirmed
              ? "border-good/30 bg-good/[0.03]"
              : "border-accent/30 bg-accent/[0.03]"
          }`}
        >
          <button
            type="button"
            onClick={() => baseline.headshot && onInspect("headshot")}
            disabled={!baseline.headshot}
            className="focusable h-16 w-12 shrink-0 overflow-hidden rounded border border-line bg-black/40 disabled:cursor-default"
            title={baseline.headshot ? "Inspect Front Headshot" : "No Front Headshot yet"}
          >
            {baseline.headshot ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={viewUrl(baseline.headshot)} alt="Front Headshot" className="h-full w-full object-cover" />
            ) : (
              <span className="grid h-full place-items-center text-lg text-muted">+</span>
            )}
          </button>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="text-meta font-medium text-fg">Front Headshot</span>
              <Badge tone={baseline.identityConfirmed ? "good" : baseline.headshot ? "warm" : "muted"}>
                {baseline.identityConfirmed ? "Identity source" : baseline.headshot ? "Confirm it" : "Needed"}
              </Badge>
            </div>
            <p className="mt-0.5 text-3xs leading-snug text-muted">
              {managedReferenceEngine === "flux2-klein-base"
                ? "Confirm this as identity if the face is the authority. On this machine Side and Back are turned from the Front Full-Body, never from this crop."
                : "Confirm this as identity if the face is the authority. Side and Back then invent anything this crop does not show."}
            </p>
            <div className="mt-1.5 flex flex-wrap gap-1">
              <Button size="sm" variant="subtle" disabled={busy} onClick={() => onUpload("headshot")}>
                {baseline.headshot ? "Replace" : "Upload"}
              </Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => onGenerate("headshot")}>
                {baseline.headshot ? "Regenerate" : "Generate"}
              </Button>
            </div>
          </div>
        </div>

        <div className={cn(PANEL_2, "flex items-center gap-2 p-2")}>
          <button
            type="button"
            onClick={() => baseline.body && onInspect("body")}
            disabled={!baseline.body}
            className="focusable h-16 w-12 shrink-0 overflow-hidden rounded border border-line bg-black/40 disabled:cursor-default"
            title={baseline.body ? "Inspect Front Full-Body" : "No Front Full-Body yet"}
          >
            {baseline.body ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={viewUrl(baseline.body)} alt="Front Full-Body" className="h-full w-full object-cover" />
            ) : (
              <span className="grid h-full place-items-center text-lg text-muted">+</span>
            )}
          </button>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="text-meta font-medium text-fg">Front Full-Body</span>
              <Badge tone={baseline.body ? "good" : "muted"}>
                {baseline.body ? "Added" : "Optional"}
              </Badge>
            </div>
            <p className="mt-0.5 text-3xs leading-snug text-muted">
              {managedReferenceEngine === "flux2-klein-base"
                ? "On this machine FLUX.2 klein turns this picture into the Side and the Back, including the dress, without binding it as identity. Looks use it as wardrobe."
                : "Optional until you bind it as identity. Looks use it as wardrobe. Binding it as identity makes Side and Back follow this figure, including the dress."}
            </p>
            <div className="mt-1.5 flex flex-wrap gap-1">
              <Button size="sm" variant="subtle" disabled={busy} onClick={() => onUpload("body")}>
                {baseline.body ? "Replace" : "Upload"}
              </Button>
              {bodyRenderRefusal ? null : (
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => onGenerate("body")}>
                  {baseline.body ? "Regenerate" : "Generate"}
                </Button>
              )}
            </div>
            {bodyRenderRefusal && (
              <p className="mt-1 text-3xs leading-snug text-muted">{bodyRenderRefusal}</p>
            )}
          </div>
        </div>
      </div>

      {/*
        THE REQUIREMENT, BEFORE THE FILE PICKER.
        A producer used to discover the rule by breaking it: the guard refused an
        upload and the refusal was the first mention of any of this. The text is
        built from the SAME constants the server enforces, so the promise here
        and the refusal there cannot drift apart.
        Applies to all four positions, because the reference lane sizes every one
        of them the same way -- one aspect-chosen ~1 MP bucket.
      */}
      <p className="mt-2 text-3xs leading-relaxed text-muted">
        Any image you upload here, for any of the four positions:{" "}
        <span className="text-fg">{CHARACTER_SOURCE_REQUIREMENT}</span>. Bigger is not
        better, so there is nothing to gain past about 1 MP; what helps is more of the
        frame being the subject. Nothing is cropped away at{" "}
        {CHARACTER_SOURCE_SUGGESTED_SHAPES.map((shape, index) => (
          <span key={shape.label}>
            {index > 0 ? " or " : ""}
            <span className="text-fg">{shape.width}x{shape.height}</span> ({shape.label})
          </span>
        ))}
        , or any whole multiple of those.
      </p>

      {canConfirm && (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-md border border-accent/35 bg-accent/5 p-2">
          <p className="min-w-48 flex-1 text-2xs text-muted">
            Confirm this Front Headshot as the identity source. It is hashed and
            re-verified on every render, so replacing it later asks again.
          </p>
          <Button size="sm" variant="primary" disabled={busy} onClick={onConfirm}>
            Use as identity source
          </Button>
        </div>
      )}

      {!baseline.headshot && character.views?.front && mode === "easy" && (
        <p className="mt-2 text-2xs text-muted">
          {/*
            This said "Generate a Front Headshot from it", which the Generate
            button cannot do: it routes to the z-image Recipe, which declares no
            LoadImage and compiles from `character.description` alone. "From it"
            named an input that lane structurally cannot read, so the result was a
            different person wearing the description. Same class as the corrected
            "the only text the lane submits" caption.
          */}
          Imported source available. Upload the exact crop you want as the Front
          Headshot. Generating one instead makes a new person from the
          description; it cannot see this image.
        </p>
      )}
    </div>
  );
}

/** Wardrobe/look planning stays render-free; generation is a separate guarded
 * Candidate workbench with explicit comparison and adoption. */
function LooksSection({
  character,
  lookRefusal,
  mode,
  onChange,
  disabled,
}: {
  character: Character;
  /** Why this machine cannot draw a look; when set, no Generate is offered and the reason says why (2026-09-28). */
  lookRefusal: string | null;
  /** The studio's Easy/Advanced: Advanced also says how a look is drawn and checked. */
  mode: CharacterStudioMode;
  onChange: (c: Character) => void;
  disabled?: boolean;
}) {
  const looks = character.looks ?? [];
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [config, setConfig] = useState<CharacterConfig>({});
  const [desc, setDesc] = useState("");
  const [busy, setBusy] = useState<string | null>(null); // "form" | lookId
  const [workbenchLookId, setWorkbenchLookId] = useState<string | null>(null);
  const workbenchLook = looks.find((look) => look.id === workbenchLookId) ?? null;

  function setField(key: keyof CharacterConfig, value: string) {
    setConfig((c) => {
      const next = { ...c, [key]: value };
      setDesc((current) => descriptionAfterBuilderChange(current, c, next));
      return next;
    });
  }
  function openAdd() {
    const base = character.config ?? {};
    setEditingId(null);
    setName("");
    setConfig(base);
    setDesc(compileCharacter(base));
    setFormOpen(true);
  }
  function openEdit(look: CharacterLook) {
    const cfg = look.config ?? character.config ?? {};
    setEditingId(look.id);
    setName(look.name);
    setConfig(cfg);
    setDesc(look.description || compileCharacter(cfg));
    setFormOpen(true);
  }
  async function submit() {
    if (!desc.trim()) return;
    setBusy("form");
    try {
      const payload = {
        name: name.trim() || "Look",
        description: desc,
        config: Object.keys(config).length ? config : undefined,
      };
      if (editingId) {
        const updated = await editLook(character.id, editingId, payload);
        onChange(updated);
        invalidateCastLibraries();
        setFormOpen(false);
      } else {
        const updated = await newLook(character.id, payload);
        onChange(updated);
        invalidateCastLibraries();
        setFormOpen(false);
      }
    } catch (err) {
      toast(
        err instanceof Error ? err.message : "Failed to save look.",
        "error",
      );
    } finally {
      setBusy(null);
    }
  }
  async function del(lookId: string) {
    setBusy(lookId);
    try {
      const updated = await deleteLook(character.id, lookId);
      onChange(updated);
      invalidateCastLibraries();
    } catch (err) {
      toast(
        err instanceof Error ? err.message : "Failed to delete look.",
        "error",
      );
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="mt-8">
      {/* The plain line rides the heading; how a look is drawn and checked is Advanced's (2026-11-17). */}
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <SectionLabel as="h4">
          Look plans{" "}
          {looks.length > 0 && (
            <span className="font-mono text-fg">· {looks.length}</span>
          )}
        </SectionLabel>
        <span className="min-w-0 flex-1 text-meta text-muted max-sm:order-last max-sm:basis-full">
          {mode === "advanced"
            ? `${character.name} in another outfit, so training learns ${character.name}, not one outfit · save a plan, then generate a receipt-bound option from the confirmed Headshot and Full Body`
            : `${character.name} in other outfits, so a film can dress ${character.name} for the scene.`}
        </span>
        <button
          type="button"
          onClick={() => (formOpen ? setFormOpen(false) : openAdd())}
          disabled={disabled}
          className={cn(buttonClass("subtle", "xs"), "ml-auto self-center")}
        >
          {formOpen ? "Cancel" : "+ Add plan"}
        </button>
      </div>
      {lookRefusal && (
        <p className="mt-1 text-meta leading-relaxed text-warm">{lookRefusal}</p>
      )}

      {/* Look tiles, the reference pack's size and shape, so the two read as one strip of this character's pictures. */}
      {looks.length > 0 && (
        <div className="mt-3 grid max-w-[46rem] grid-cols-2 gap-3 sm:grid-cols-4">
          {looks.map((l) => (
            <div key={l.id} className="group relative min-w-0">
              <div className="relative aspect-[3/4] overflow-hidden rounded-xl bg-bg shadow-[0_18px_40px_-24px_rgb(0_0_0/0.9)] ring-1 ring-line transition group-hover:ring-accent/50">
                {l.image ? (
                  <>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      data-zoom
                      src={viewUrl(l.image)}
                      alt={l.name}
                      className="h-full w-full object-cover"
                    />
                  </>
                ) : (
                  <div className="grid h-full place-items-center px-2 text-center text-meta text-muted">
                    No picture yet
                  </div>
                )}
                <span className="absolute bottom-2 left-2 inline-flex max-w-[calc(100%-1rem)] items-center gap-1.5 rounded-full bg-bg/75 px-2 py-0.5 text-2xs font-medium text-fg/85 ring-1 ring-inset ring-white/10 backdrop-blur-md">
                  <StatusDot tone={l.imageProvenance ? "good" : "warm"} />
                  <span className="truncate">{l.imageProvenance ? "Reviewed" : l.image ? "Uploaded" : "Planned"}</span>
                </span>
              </div>
              <div
                className="mt-1.5 truncate text-meta font-medium text-fg"
                title={l.description}
              >
                {l.name}
              </div>
              {!lookRefusal && (
                <button
                  type="button"
                  onClick={() => setWorkbenchLookId(l.id)}
                  disabled={disabled || busy === l.id}
                  className={cn(buttonClass("subtle", "xs"), "mt-1.5 w-full")}
                >
                  {l.image ? "Regenerate" : "Generate"}
                </button>
              )}
              <div className="absolute right-1.5 top-1.5 hidden gap-1 group-hover:flex group-focus-within:flex">
                  <button
                    type="button"
                    onClick={() => openEdit(l)}
                    disabled={busy === l.id}
                    title="Edit look"
                    className="focusable grid size-7 place-items-center rounded-full bg-bg/75 text-xs text-fg ring-1 ring-inset ring-white/10 backdrop-blur-md hover:bg-accent hover:text-bg"
                  >
                    ✎
                  </button>
                  <button
                    type="button"
                    onClick={() => del(l.id)}
                    disabled={busy === l.id}
                    title="Delete look"
                    className="focusable grid size-7 place-items-center rounded-full bg-bg/75 text-xs text-danger ring-1 ring-inset ring-white/10 backdrop-blur-md hover:bg-danger hover:text-bg"
                  >
                    ✕
                  </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Add / edit form */}
      {formOpen && (
        <div className={cn(PANEL_2, "mt-2 space-y-2 p-2")}>
          <div>
            <label className="text-2xs text-muted">Look name</label>
            <TextInput
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Neon streetwear"
              className="h-8 text-xs"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            {LOOK_GROUPS.flatMap((g) => g.fields).map((f) =>
              f.options ? (
                <div key={f.key}>
                  <label className="text-2xs text-muted">{f.label}</label>
                  <Select
                    value={config[f.key] ?? ""}
                    onChange={(e) => setField(f.key, e.target.value)}
                    size="sm"
                  >
                    <option value="">—</option>
                    {f.options.map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                  </Select>
                </div>
              ) : (
                <div key={f.key}>
                  <label className="text-2xs text-muted">{f.label}</label>
                  <TextInput
                    value={config[f.key] ?? ""}
                    onChange={(e) => setField(f.key, e.target.value)}
                    placeholder={f.placeholder}
                    className="h-8 text-xs"
                  />
                </div>
              ),
            )}
          </div>
          <div>
            <label className="text-2xs text-muted">Description</label>
            <Textarea
              rows={2}
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
              className="text-xs"
            />
            <DescriptionCount text={desc} />
          </div>
          <SuggestButton
            kind="look-description"
            getContext={() => ({
              lookName: name,
              fields: labeledFields(LOOK_GROUPS, config),
              current: desc,
            })}
            onApply={(r) => r.description && setDesc(r.description)}
          />
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="primary"
              onClick={submit}
              disabled={busy === "form" || !desc.trim()}
            >
              {busy === "form" ? (
                <Spinner />
              ) : editingId ? (
                "Save look plan"
              ) : (
                "Add look plan"
              )}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setFormOpen(false)}
            >
              Cancel
            </Button>
            <span className="ml-auto text-2xs text-muted">
              Saving never renders; Generate is a separate action
            </span>
          </div>
        </div>
      )}
      {workbenchLook && (
        <CharacterLookWorkbench
          character={character}
          look={workbenchLook}
          onClose={() => setWorkbenchLookId(null)}
          onCharacterChange={(updated) => {
            onChange(updated);
            invalidateCastLibraries();
          }}
        />
      )}
    </div>
  );
}

/**
 * THE DESCRIPTION'S COUNT AGAINST ITS LIMIT (#151). The route refuses a longer
 * description rather than saving its start, so the count says so before Save
 * is pressed. No `maxLength`: a browser cuts a longer paste to fit without a
 * word, which is the silent cut this replaces.
 */
function DescriptionCount({ text }: { text: string }) {
  const length = text.trim().length;
  const over = length > CHARACTER_DESCRIPTION_MAX_CHARS;
  return (
    <p className={`text-2xs tabular-nums ${over ? "text-danger" : "text-muted"}`}>
      {length.toLocaleString("en-US")}/{CHARACTER_DESCRIPTION_MAX_CHARS.toLocaleString("en-US")} characters
      {over ? ". Too long to save: shorten it; every reference view reads the description whole." : ""}
    </p>
  );
}
