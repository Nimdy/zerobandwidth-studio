"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, Field, PAGE_TITLE, PANEL_1, PILL, TextInput, Textarea } from "@/components/ui/primitives";
import {
  FRAME_CHOICES,
  LENGTH_BOUNDS,
  pieceShotsFor,
  PIECE_KINDS,
  pieceKind,
  outstandingSetupDecisions,
  toCreateProjectInput,
  validatePiece,
  type PieceDraft,
  type PieceKindId,
} from "@/lib/studio/kernel/piece";
import { CAST_POLICY_LIMIT, type CastPolicy } from "@/lib/projects/cast-policy";
import { listCharacters } from "@/lib/api-client";
import type { AspectId } from "@/lib/projects/types";
import { useMeasuredRenderTimes } from "@/components/production/render-cost-chip";
import { LTX_RENDER_BUDGETS } from "@/lib/projects/ltx-render-budget";
import { aboutTime } from "@/lib/projects/render-cost";
import { EDIT_ASPECTS } from "@/lib/projects/edit-export";
import type { StudioCapability } from "@/lib/studio/kernel/capability";
import { STYLE_CATALOG, styleCatalogEntry } from "@/lib/projects/style-catalog";
import { SetupConversation } from "@/components/studio/setup-conversation";
import { SetupChecklist } from "@/components/studio/setup-checklist";

/* The light a piece starts in, by what it is (static strings, so Tailwind sees every class). */
const KIND_GLOW: Readonly<Record<PieceKindId, readonly [string, string]>> = {
  film: ["from-accent/35", "from-brand-violet/30"],
  visual: ["from-brand-violet/40", "from-brand-magenta/30"],
  "music-video": ["from-brand-magenta/35", "from-accent/25"],
};

/**
 * THE FRONT DOOR — phase 01.
 *
 * Three decisions that change the work, and creative notes labelled as notes.
 * The resolution picker, the quality ladder and the mode selector are gone: each
 * one had exactly one real answer, and a control whose options cannot differ is a
 * quiz, not a choice.
 *
 * The runtime slider reports SHOTS as well as seconds, because seconds do not
 * communicate cost to someone new to this. Three minutes reads as short until you
 * see it is eighteen shots to write, cast, key and render.
 */
export function NewPiece({ capability, modelWeightsOffered = false }: {
  capability: StudioCapability;
  /** Whether this machine runs BF16 weights (the page asks `workflow-hosts.json`); the form asks only where it does. */
  modelWeightsOffered?: boolean;
}) {
  const router = useRouter();
  const [kindId, setKindId] = useState<PieceKindId>("film");
  const [name, setName] = useState("");
  const [aspect, setAspect] = useState<AspectId>("16:9");
  const [modelWeights, setModelWeights] = useState<"int8" | "bf16">("int8");
  // Defaults to "single" — most pieces have somebody in them, and the refusal
  // only bites when a producer says otherwise on purpose.
  const [castPolicy, setCastPolicy] = useState<CastPolicy>("single");
  /*
   * The character library, read once so the cast answer can be checked against
   * it. `null` means "not answered yet" and shows nothing -- a note that flickers
   * in after the producer has already read the section is worse than none.
   *
   * A failed read stays unknown and does not block creating the piece.
   */
  const [library, setLibrary] = useState<readonly { id: string; name: string }[] | null>(null);
  const [libraryError, setLibraryError] = useState(false);
  useEffect(() => {
    let live = true;
    void listCharacters()
      .then((characters) => { if (live) setLibrary(characters.map((c) => ({ id: c.id, name: c.name }))); })
      .catch(() => { if (live) setLibraryError(true); });
    return () => { live = false; };
  }, []);
  const [targetSeconds, setTargetSeconds] = useState(pieceKind("film").suggestedSeconds);
  // "" means decide in the board. A real answer, not an unfilled field.
  const [styleCatalogId, setStyleCatalogId] = useState("");
  const [filmLook, setFilmLook] = useState("");
  /* The producer's own sentence from Basic, kept verbatim as the brief. */
  const [brief, setBrief] = useState("");
  const [mood, setMood] = useState("");
  /*
   * TWO WAYS IN, ONE DRAFT.
   *
   * The owner: "everything we have now for configurations and panels are
   * solid and should be considered for Advance viewing, and the basic viewing
   * is mainly the AI Director chat helping setup the project."
   *
   * Basic writes the SAME state Advanced edits, and Create the piece is the
   * only thing that creates, on either tab. So switching keeps everything
   * either side put in, and there is no second create path to drift (8a).
   * Basic is the default because it is the one that explains itself.
   */
  const [mode, setMode] = useState<"basic" | "advanced">("basic");
  /*
   * WHICH DECISIONS SOMEBODY ACTUALLY MADE.
   *
   * Every field here has a default indistinguishable from a choice by its value
   * alone -- `film`, `single`, and a look of "" meaning decide-in-the-board are
   * all legitimate answers AND all the untouched initial state. So the draft
   * cannot tell you whether a producer decided anything, and a producer created
   * a piece having answered nothing but its name.
   *
   * Tracked in the surface rather than the draft because it is a fact about
   * this session, not about the piece: a project loaded later has no notion of
   * which of its fields were once clicked.
   */
  const [settled, setSettled] = useState<ReadonlySet<string>>(new Set());
  const settle = (field: string) =>
    setSettled((current) => (current.has(field) ? current : new Set(current).add(field)));
  const [creating, setCreating] = useState(false);
  // Both tabs and their Enter shortcuts share the same synchronous admission.
  const creationPending = useRef(false);
  const [error, setError] = useState<string | null>(null);

  const draft: PieceDraft = { name, kindId, aspect, targetSeconds, castPolicy, styleCatalogId, filmLook, mood, brief, ...(modelWeightsOffered ? { modelWeights } : {}) };
  const problems = useMemo(() => validatePiece(draft), [name, kindId, aspect, targetSeconds, castPolicy, styleCatalogId, filmLook, mood, brief]);
  const nameProblem = problems.find((p) => p.field === "name");
  /*
   * WHAT IS ACTUALLY LEFT. `validatePiece` refuses only what the STORE refuses;
   * this is what a piece cannot sensibly START without, which is a longer list
   * and the reason Basic used to let a producer through having chosen nothing.
   */
  const outstanding = outstandingSetupDecisions(draft, settled);
  /* What the finished film is, for the shape chosen: every clip renders at the one default size and the cut exports at this canvas. */
  const delivery = EDIT_ASPECTS.find((row) => row.id === aspect) ?? EDIT_ASPECTS[0];
  const kind = pieceKind(kindId);
  const shots = pieceShotsFor(kindId, targetSeconds);
  /* How long that size takes: this machine's own median for a shot's clip, or said to be unmeasured; nothing until it is read. */
  const measuredTimes = useMeasuredRenderTimes();
  const clipSeconds = measuredTimes?.clip?.seconds ?? null;
  const filmSeconds = clipSeconds === null ? 0 : clipSeconds * shots;
  const sizeTime = measuredTimes === undefined ? "" : clipSeconds === null
    ? "No shot has been rendered on this machine yet, so there is no time to go by."
    : `One shot's clip takes ${aboutTime(clipSeconds)} on this machine, so ${shots} shots is ${filmSeconds < 5_400 ? aboutTime(filmSeconds) : `about ${Math.round(filmSeconds / 3_600)} hours`} of rendering.`;

  function pickKind(id: PieceKindId) {
    setKindId(id);
    setTargetSeconds(pieceKind(id).suggestedSeconds);
    settle("kindId");
  }

  /* Basic mode hands back a whole draft; this is the one place it lands. */
  function applyDraft(next: PieceDraft, decided: readonly string[] = []) {
    /* A field the Director filled from the producer's own words is decided; one
     * it fell back on is not, which is exactly what `unfilled` reports. */
    if (decided.length > 0) {
      setSettled((current) => {
        const merged = new Set(current);
        for (const field of decided) merged.add(field);
        return merged;
      });
    }
    setName(next.name);
    setKindId(next.kindId);
    setAspect(next.aspect);
    setTargetSeconds(next.targetSeconds);
    setCastPolicy(next.castPolicy);
    setStyleCatalogId(next.styleCatalogId);
    setFilmLook(next.filmLook);
    setBrief(next.brief);
    setMood(next.mood);
  }

  /*
   * START WITH THE DIRECTOR (the owner, 2026-09-03): "when you click new
   * project there is a solid intake process so this can be confusing... new
   * project brings up the new layout." The Basic tab asks the two things a
   * piece cannot exist without -- its name and what it is -- and creates it
   * with the kind's own defaults; the Director walks everything else INSIDE
   * the piece (video type and length, the look, the brief, who is in it, the
   * places), each at its own gate. Nothing is asked twice. The full form is
   * the Advanced tab, unchanged.
   */
  async function startWithDirector() {
    if (nameProblem) return;
    await submitProject({ ...draft, targetSeconds: kind.suggestedSeconds });
  }

  async function create() {
    if (problems.length > 0) return;
    await submitProject(draft);
  }

  async function submitProject(input: PieceDraft) {
    if (creationPending.current) return;
    creationPending.current = true;
    setCreating(true);
    setError(null);
    try {
      const res = await fetch("/api/projects", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(toCreateProjectInput(input)),
      });
      const body = (await res.json().catch(() => null)) as { project?: { id: string }; error?: string } | null;
      if (!res.ok || !body?.project) {
        throw new Error(body?.error ?? `The piece could not be created (HTTP ${res.status}).`);
      }
      router.push(`/projects/${body.project.id}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The piece could not be created.");
      setCreating(false);
      creationPending.current = false;
    }
  }

  return (
    <div data-new-piece className="flex flex-col gap-8 max-sm:-mx-1">
      {/*
        THE PAGE'S HEADER, IN THE STUDIO HOME'S LANGUAGE (2026-11-16): the crumb back to Projects, the title at the size
        every page shares, the brand line, and beside them the one switch between the two ways in.
      */}
      <header className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
        <div className="min-w-0">
          <Link href="/projects" className="focusable text-meta font-semibold uppercase tracking-wider text-accent hover:underline">
            Projects <span aria-hidden className="text-muted/60">›</span>
          </Link>
          <h1 className={`${PAGE_TITLE} mt-1`}>
            Start a <span className="bg-linear-to-r from-accent via-brand-violet to-brand-magenta bg-clip-text text-transparent">piece</span>
          </h1>
          <p className="mt-1 max-w-3xl text-sm leading-snug text-muted">
            Pick what you are making, give it a name, and tell the Director what it is about. It walks you through the rest, one step at a time.
          </p>
        </div>
      <div
        role="tablist"
        aria-label="How to set the piece up"
        className={`${PILL} flex w-fit gap-1 p-1`}
      >
        {([
          ["basic", "Start with the Director", "Name it, say what it is, and the Director walks the rest inside the piece"],
          ["advanced", "Every control by hand", "The whole form, with the Director able to fill it from a description"],
        ] as const).map(([id, label, blurb]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={mode === id}
            data-setup-mode={id}
            title={blurb}
            onClick={() => setMode(id)}
            className={`focusable rounded-full px-4 py-1.5 text-xs font-semibold transition-colors ${
              mode === id ? "bg-accent text-bg shadow-[0_0_18px_-4px_var(--color-accent)]" : "text-muted hover:text-fg"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      </header>

      {mode === "basic" ? (
        /*
         * START WITH THE DIRECTOR, FOR SOMEONE NEW (owner, 2026-11-16: "the start with director needs UI UX
         * improvements... information for the new users because this is still leaving users guessing"). Three
         * questions in the order a person answers them, and beside them what happens after Start, so nothing is a
         * guess. The idea is the artist's own words, saved verbatim as the brief; the Director starts from it.
         */
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] xl:gap-8">
          <div className="flex min-w-0 flex-col gap-5">
            <section aria-labelledby="piece-step-kind">
              <StepTitle n={1} id="piece-step-kind">What are you making?</StepTitle>
              <div className="mt-3 grid gap-3 md:grid-cols-3">
                <KindCards kindId={kindId} onPick={pickKind} detailed />
              </div>
            </section>
            {/*
              THE IDEA IS THE HERO (owner, 2026-11-16: "it must feel like the start of something"). The name is set like
              a title and the idea like the first page under it, on a surface lit in the chosen kind's colours. Same two
              fields, same ids and the same Enter-to-start as before; only the stage they stand on changed.
            */}
            <section aria-label="Your piece" data-piece-canvas={kindId} className={`${PANEL_1} relative isolate overflow-hidden px-5 py-6 sm:px-8 sm:py-7`}>
              <div aria-hidden className="pointer-events-none absolute inset-0 -z-10">
                <div className={`zb-home-drift absolute -left-1/4 -top-1/2 h-[150%] w-[75%] rounded-full bg-radial to-transparent blur-3xl transition-colors duration-700 ${KIND_GLOW[kindId][0]}`} />
                <div className={`zb-home-drift absolute -bottom-1/2 -right-1/4 h-[150%] w-[70%] rounded-full bg-radial to-transparent blur-3xl transition-colors duration-700 [animation-delay:-9s] ${KIND_GLOW[kindId][1]}`} />
                <div className="absolute inset-0 bg-[linear-gradient(to_right,var(--color-line)_1px,transparent_1px),linear-gradient(to_bottom,var(--color-line)_1px,transparent_1px)] [background-size:48px_48px] opacity-20 [mask-image:radial-gradient(ellipse_at_30%_20%,black_10%,transparent_70%)]" />
              </div>
              <p className="flex items-center gap-2 text-meta font-semibold uppercase tracking-[0.3em] text-accent">
                <span aria-hidden className="zb-home-pulse size-1.5 rounded-full bg-accent" /> A new {kind.label.toLowerCase()}
              </p>
              <div className="mt-4">
                <StepTitle n={2} id="piece-step-name">What is it called?</StepTitle>
                <TextInput
                  value={name}
                  autoFocus
                  aria-labelledby="piece-step-name"
                  placeholder={kindId === "film" ? "The Long Way Down" : "Night Drive"}
                  onChange={(e) => setName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !nameProblem) void startWithDirector();
                  }}
                  className="mt-2 h-auto! rounded-none! border-0! border-b! border-line-strong/50! bg-transparent! px-0! py-2! text-3xl! font-semibold tracking-tight placeholder:text-muted/30! hover:border-line-strong! focus:border-accent! focus-visible:outline-none! focus:shadow-[0_10px_18px_-14px_var(--color-accent)]! sm:text-4xl!"
                />
                <p className="mt-2 text-meta text-muted">{name.length > 0 && nameProblem ? <span className="text-warm">{nameProblem.message}</span> : "You can rename it later. It also names the files it renders."}</p>
              </div>
              <div className="mt-5">
                <StepTitle n={3} id="piece-step-idea">What is it about? <span className="font-normal text-muted">· optional</span></StepTitle>
                <Textarea
                  rows={3}
                  aria-labelledby="piece-step-idea"
                  value={brief}
                  onChange={(e) => setBrief(e.target.value)}
                  placeholder={kindId === "music-video"
                    ? "A night drive through a neon city, cut to the beat…"
                    : kindId === "visual" ? "Slow ink blooms in deep blue water, looping…"
                      : "Bandwidth descends into the Matrix Underworld and finds something hidden deep inside…"}
                  className="mt-2.5 min-h-28 rounded-xl! border-line-strong/50! bg-bg/55! px-4! py-3.5! text-base! leading-relaxed backdrop-blur-sm placeholder:text-muted/40! focus:border-accent/70! sm:text-lg!"
                />
                <p className="mt-2 max-w-3xl text-meta leading-relaxed text-muted">One or two sentences: who it follows, where it happens, how it should feel. It is saved as your brief, exactly as written, and the Director starts from it. Leave it empty to tell the Director later.</p>
              </div>
              <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-3">
              <Button variant="primary" onClick={() => void startWithDirector()} disabled={!!nameProblem || creating} title="Creates the piece with this name, kind and idea and opens it with the Director beside it; length, look, cast, places and shots are decided there, one step at a time" className="h-12! rounded-full! px-7! text-base! font-semibold shadow-[0_10px_40px_-12px_var(--color-accent)]!">
                {creating ? "Starting…" : "Start with the Director →"}
              </Button>
              <span className="text-xs text-muted">
                {nameProblem && name.length === 0 ? "Give it a name to start." : nameProblem ? nameProblem.message : "Creates the piece and opens it. Nothing is generated until you press Run or Draft."}
              </span>
              </div>
              {/* THE SIZE, SAID WHERE THE PIECE STARTS (owner, 2026-12-16: "I didn't see a size"): stated, not asked, because films have one that is right. */}
              <p data-new-piece-size="" className="mt-4 max-w-3xl border-t border-line/60 pt-3 text-meta leading-relaxed text-muted">
                <span className="font-medium text-fg">Video size: Full HD.</span> Every shot renders at {capability.geometry.exampleLabel} and the finished film exports at {`${delivery.width} x ${delivery.height}`}. {sizeTime} Nothing to set here; a project can draft at {LTX_RENDER_BUDGETS.native.example} later, faster but softer, under Video size and weights in its Advanced view.
              </p>
            </section>
          </div>
          <WhatHappensNext kindId={kindId} capability={capability} />
        </div>
      ) : null}
      {mode === "advanced"
        ? <SetupConversation draft={draft} onApply={applyDraft} onNameChange={setName} onBriefChange={setBrief} />
        : null}

      {/*
        THE ADVANCED CONTROLS STAY MOUNTED AND ARE HIDDEN, NOT UNMOUNTED.
        Unmounting them would throw away nothing (the state lives above), but
        keeping them mounted means the Basic tab's proposal is applied to
        controls that are already there, so switching tabs shows the filled-in
        form rather than one rebuilding itself.
      */}
      {/*
        THREE COLUMNS, DESKTOP ONLY. This was one tall stack in a 768px column,
        so the Advanced tab ran off the bottom of a 1900px screen and had to be
        scrolled -- and a form you scroll is one where half the decisions are
        invisible while you make the other half. The columns are laid out so the
        two answers that REFUSE something later (kind, cast) sit side by side,
        with the look wide enough to show all eight at once.
      */}
      <div className={mode === "advanced" ? "grid gap-x-8 gap-y-6 lg:grid-cols-3" : "hidden"}>
      <div className="flex flex-col gap-5">
      <section>
        <h2 className="text-sm font-semibold text-fg">What are you making?</h2>
        <div className="mt-2.5 grid gap-2">
          {/*
            A DEFERRED KIND IS NOT SELECTABLE. Changed 2026-08-24.

            Music video was a full card that took the click, set the piece kind,
            and only THEN showed a warm note explaining that the song lane does
            not exist. That is the click-and-then-find-out shape: the producer
            has already told the app what they are making before it says it
            cannot make it.

            The kind still declares its own `deferred` reason -- the data was
            always right, the card just did not honour it. It now reads as
            unavailable before the click, and the reason sits on the card rather
            than below the row, so it explains the thing the producer is looking
            at.

            Film remains the default, so nothing can land on a deferred kind by
            accident, and `validatePiece` is untouched.
          */}
          <KindCards kindId={kindId} onPick={pickKind} />
        </div>
      </section>

      <Field
        label="Name"
        hint="Becomes the project's address and the prefix on every file it renders."
      >
        <TextInput
          value={name}
          autoFocus
          placeholder={kindId === "film" ? "The Long Way Down" : "Night Drive"}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && problems.length === 0) void create();
          }}
        />
        {name.length > 0 && nameProblem ? (
          <p className="mt-1.5 text-xs text-warm">{nameProblem.message}</p>
        ) : null}
      </Field>

      </div>

      <div className="flex flex-col gap-5">
      <section>
        <h2 className="text-sm font-semibold text-fg">Who&rsquo;s in it?</h2>
        <p className="mt-1 text-meta leading-snug text-muted">
          The one answer here that refuses something later. A piece with nobody in
          it will not let a character be cast into a shot.
        </p>
        <div className="mt-2.5 grid gap-2">
          {([
            {
              id: "single" as const,
              label: "One person",
              blurb: "A character can be cast on a shot. One per shot; a second is refused rather than silently dropped.",
            },
            {
              id: "ensemble" as const,
              label: "Two together",
              blurb: "Two characters can share a shot, each holding their own face from their own reference. Slower per keyframe, and two is the limit.",
            },
            {
              id: "none" as const,
              label: "Nobody",
              blurb: "Landscapes, objects, abstract motion. Describe any figure in the shot's own words instead of casting one.",
            },
          ]).map((option) => {
            const active = option.id === castPolicy;
            return (
              <button
                key={option.id}
                type="button"
                onClick={() => { setCastPolicy(option.id); settle("castPolicy"); }}
                aria-pressed={active}
                title={option.blurb}
                className={`focusable rounded-lg border px-3 py-2.5 text-left transition ${
                  active ? "border-accent bg-accent/10 ring-1 ring-accent" : "border-line bg-panel-2/50 hover:border-accent/60"
                }`}
              >
                <div className="text-sm font-medium text-fg">{option.label}</div>
                <p className="mt-1 line-clamp-2 text-meta leading-snug text-muted">{option.blurb}</p>
              </button>
            );
          })}
        </div>

        {/*
          THE ANSWER, CHECKED AGAINST THE LIBRARY IT DEPENDS ON.
          "Who's in it?" is a POLICY -- how many a shot may hold -- and it never
          looked at whether the producer had anyone to cast. So answering "One
          person" with an empty library was silent here and surfaced six panels
          later, once per panel, as "its keyframe will render a stranger".
          That is a decision made at step one reported at step twenty.

          It informs and never blocks. Both answers are legitimate: a locked
          character for a face that holds across shots, or no character at all
          and whatever the words produce each time.

          Deliberately NOT a character picker. A picker would write
          `project.character`, which `planStoryboardShots` never reads -- so it
          would look like casting and do nothing for every board-built shot,
          which is every shot in this flow.
        */}
        {CAST_POLICY_LIMIT[castPolicy] > 0 && libraryError && (
          <p className="mt-2.5 text-xs text-warm" role="status">
            Could not read the character library. You can still create this piece and check your cast in Canvas.
          </p>
        )}
        {CAST_POLICY_LIMIT[castPolicy] > 0 && library !== null && (
          <p className="mt-2.5 rounded-md border border-line bg-panel-2/50 px-3 py-2 text-meta leading-relaxed text-muted">
            {library.length === 0 ? (
              <>
                Your character library is empty. Nothing stops you making this piece, but a
                keyframe with nobody cast draws a <strong className="text-fg">different person
                every time</strong> from the words alone.{" "}
                <a className="text-accent underline" href="/canvas?tab=characters">
                  Make a character in Canvas
                </a>{" "}
                if you want one face to hold across shots.
              </>
            ) : (
              <>
                {library.length === 1
                  ? `1 character in your library (${library[0].name}).`
                  : `${library.length} characters in your library.`}{" "}
                A shot is cast by naming them in its words, or by setting the cast on a scene
                band once the board exists — not here.
              </>
            )}
          </p>
        )}
      </section>

      {/*
        THE FRAME IS ONLY A QUESTION WHEN THERE IS MORE THAN ONE ANSWER.
        This wizard's own rule, and the reason two controls were cut from it
        before: "a resolution picker with a single option" is a step that costs
        a decision and returns nothing. The product renders 16:9 today, so the
        frame is stated rather than asked.
        When another canvas ships, adding it to OFFERED_ASPECT_IDS brings this
        picker back with no change here.
      */}
      {FRAME_CHOICES.length > 1 ? (
      <section>
        <h2 className="text-sm font-semibold text-fg">Frame</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          {FRAME_CHOICES.map((f) => {
            const active = f.id === aspect;
            return (
              <button
                key={f.id}
                type="button"
                aria-pressed={active}
                data-frame={f.id}
                onClick={() => setAspect(f.id)}
                className={`focusable rounded-xl border p-3.5 text-left transition-colors ${
                  active ? "border-accent bg-accent/10 ring-1 ring-accent" : "border-line bg-panel-2/50 hover:border-line-strong"
                }`}
              >
                <div className="text-sm font-medium text-fg">
                  {f.label} <span className="font-mono text-meta text-muted">{f.id}</span>
                </div>
                <p className="mt-1 text-xs text-muted">{f.destination}</p>
              </button>
            );
          })}
        </div>
        <p className="mt-2.5 font-mono text-meta text-muted">
          Every shot renders at {capability.geometry.exampleLabel} in this shape.{" "}
          {capability.geometry.singleGeometry ? "There is one frame size, so there is nothing to tune." : null}
        </p>
      </section>
      ) : (
        <p className="font-mono text-meta text-muted">
          Every shot renders at {capability.geometry.exampleLabel}, {FRAME_CHOICES[0]?.label}.
          Other frames are a future feature.
        </p>
      )}

      <section>
        <h2 className="text-sm font-semibold text-fg">Roughly how long?</h2>
        <p className="mt-1 text-meta leading-snug text-muted">
          A planning target, not a commitment. You can change it whenever.
        </p>
        <div className="mt-2.5 flex items-center gap-4">
          <input
            type="range"
            aria-label="Target runtime in seconds"
            min={LENGTH_BOUNDS.minSeconds}
            max={LENGTH_BOUNDS.maxSeconds}
            step={15}
            value={targetSeconds}
            onChange={(e) => setTargetSeconds(Number(e.target.value))}
            className="flex-1"
          />
          <div className="w-28 shrink-0 text-right">
            <div className="font-mono text-lg font-medium tabular-nums text-fg">
              {Math.floor(targetSeconds / 60)}:{String(targetSeconds % 60).padStart(2, "0")}
            </div>
            <div className="text-meta text-muted">about {shots} shots</div>
          </div>
        </div>
        {targetSeconds >= LENGTH_BOUNDS.maxSeconds ? (
          <p className="mt-2 text-xs text-warm">
            {LENGTH_BOUNDS.maxSeconds / 60} minutes is the current hard ceiling on a single project.
          </p>
        ) : null}
      </section>
      {modelWeightsOffered ? (
      <section data-new-piece-weights={modelWeights}>
        <h2 className="text-sm font-semibold text-fg">Model weights</h2>
        <p className="mt-1 text-meta leading-snug text-muted">
          What its clips render with. Changeable later in the project's settings.
        </p>
        <div className="mt-2.5 grid grid-cols-2 gap-3">
          {([
            { id: "int8", label: "INT8", detail: "What every clip so far has rendered with." },
            { id: "bf16", label: "BF16", detail: "The full-precision weights this machine has. Each clip takes about 15% longer." },
          ] as const).map((option) => (
            <button key={option.id} type="button" aria-pressed={modelWeights === option.id} data-model-weights={option.id}
              onClick={() => setModelWeights(option.id)}
              className={`focusable rounded-xl border p-3 text-left transition-colors ${
                modelWeights === option.id ? "border-accent bg-accent/10 ring-1 ring-accent" : "border-line bg-panel-2/50 hover:border-line-strong"
              }`}>
              <div className="text-sm font-medium text-fg">{option.label}</div>
              <p className="mt-1 text-xs text-muted">{option.detail}</p>
            </button>
          ))}
        </div>
      </section>
      ) : null}
      </div>

      <div className="flex flex-col gap-5">
      <section>
        <h2 className="text-sm font-semibold text-fg">Colour and grade</h2>
        {/*
          THE ONE COLOUR BOX A PRODUCER SEES IS NOW THE ONE THAT RENDERS.
          This was "Palette and light", which wrote `project.colorWorld` -- a
          field that reaches no live lane and is hashed as evidence only. The
          live store showed the cost: a producer's real palette sat in the inert
          field while `filmLook`, which grades every keyframe, held the catalog
          default "the grade is decided later."
        */}
        <p className="mt-1 text-meta leading-snug text-muted">
          The film&rsquo;s colour, and the only colour that renders. It grades every
          keyframe, and every sketch on a board drawn in colour. Empty keeps the
          chosen look&rsquo;s own wording.
        </p>
        <div className="mt-2.5 grid gap-2.5">
          <Field
            label="The grade"
            hint={styleCatalogEntry(styleCatalogId)
              ? `${styleCatalogEntry(styleCatalogId)?.name} says: ${styleCatalogEntry(styleCatalogId)?.seed.filmLook}`
              : "Pick a look above, or write the grade yourself."}
          >
            <Textarea
              rows={3}
              value={filmLook}
              placeholder={styleCatalogEntry(styleCatalogId)?.seed.filmLook ?? "Cold blue-grey daylight against one warm sodium lamp, shadows crushed to black"}
              onChange={(e) => setFilmLook(e.target.value)}
            />
          </Field>
          <Field label="Mood">
            <Textarea
              rows={3}
              value={mood}
              placeholder="Patient, unhurried, a little cold"
              onChange={(e) => setMood(e.target.value)}
            />
          </Field>
        </div>
      </section>
      </div>

      {/*
        THE LOOK, AND IT IS A SETTING RATHER THAN A NOTE.
        The section below this one is explicitly "not sent to the model". This
        one is: the chosen entry resolves to a style contract that composes into
        every panel the board draws. Asking it here is the point -- the first
        board used to be drawn before anyone had said what the piece looks like,
        and five panels of one board came back in five different media.
      */}
      <section className="lg:col-span-3">
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
          <h2 className="text-sm font-semibold text-fg">The look</h2>
          <span className="text-meta text-muted">
            {styleCatalogId
              ? "Selected. Click it again to decide in the board instead."
              : "Nothing selected. The first board will ask you before it draws."}
          </span>
        </div>
        <p className="mt-1 text-meta leading-snug text-muted">
          Locked for the piece and carried into its first storyboard. This one reaches
          the model: it is the world, the staging and the light every panel is drawn
          in. You can refine it in the board later.
        </p>
        <div className="mt-2.5 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {STYLE_CATALOG.map((entry) => {
            const active = entry.id === styleCatalogId;
            return (
              <button
                key={entry.id}
                type="button"
                aria-pressed={active}
                data-look={entry.id}
                onClick={() => { setStyleCatalogId(active ? "" : entry.id); settle("styleCatalogId"); }}
                title={entry.note}
                className={`focusable overflow-hidden rounded-lg border text-left transition-colors ${
                  active ? "border-accent ring-1 ring-accent" : "border-line hover:border-line-strong"
                }`}
              >
                {/*
                  A RENDERED PROOF, NOT A PARAGRAPH ABOUT ONE.
                  The owner: "for artist style we should have high generate good
                  looking example based on those styles so the user know."
                  Eight images, one per look, rendered through the live plain
                  keyframe lane on ONE scene at ONE seed so the only thing that
                  differs between them is the look. Shipped as assets rather
                  than rendered on demand: a producer choosing between eight
                  looks must not wait eight times for the GPU, and these are
                  proofs of the CATALOG entry, which does not change.
                */}
                <span className="relative block aspect-video w-full overflow-hidden bg-panel">
                  <img
                    src={`/style-proofs/${entry.id}.jpg`}
                    alt={`${entry.name}: one scene rendered in this look`}
                    loading="lazy"
                    width={768}
                    height={432}
                    className={`h-full w-full object-cover transition ${active ? "" : "opacity-85"}`}
                  />
                  {active ? (
                    <span className="absolute inset-0 ring-2 ring-inset ring-accent" aria-hidden />
                  ) : null}
                </span>
                <span className="block px-3 py-2">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="text-sm font-medium text-fg">{entry.name}</span>
                    <span className="text-2xs uppercase tracking-[0.14em] text-muted">{entry.energy}</span>
                  </span>
                  <span className="mt-0.5 block line-clamp-2 text-meta leading-snug text-muted">{entry.note}</span>
                </span>
              </button>
            );
          })}
          {/*
            DEFERRING IS A DECISION, AND IT NEEDS ITS OWN CARD.
            Clicking the selected look used to toggle back to "", which is the
            same value as never having touched the picker -- so the surface
            could not tell "I will choose this in the board" from "I did not
            look at this". An explicit card makes those distinguishable, which
            is what lets the gate be honest instead of guessing.
          */}
          <button
            type="button"
            aria-pressed={settled.has("styleCatalogId") && !styleCatalogId}
            data-look="defer"
            onClick={() => { setStyleCatalogId(""); settle("styleCatalogId"); }}
            className={`focusable flex flex-col overflow-hidden rounded-lg border border-dashed text-left transition-colors ${
              settled.has("styleCatalogId") && !styleCatalogId
                ? "border-accent bg-accent/10 ring-1 ring-accent"
                : "border-line bg-panel-2/30 hover:border-line-strong"
            }`}
          >
            <span className="flex aspect-video w-full items-center justify-center bg-panel/60">
              <span className="text-2xl text-muted">?</span>
            </span>
            <span className="block px-3 py-2">
              <span className="block text-sm font-medium text-fg">Decide in the board</span>
              <span className="mt-0.5 block line-clamp-2 text-meta leading-snug text-muted">
                Start without a look. The first board asks before it draws anything.
              </span>
            </span>
          </button>
        </div>
      </section>


      </div>

      {/*
        ON BOTH TABS, reading the same state either one writes. It is the answer
        to "I created a piece having chosen nothing": the difference between a
        decision and a default is now on screen, rather than inferable only by
        knowing what the untouched state happens to be.
      */}
      {mode === "advanced" ? (
        <SetupChecklist
          draft={draft}
          settled={settled}
          outstanding={outstanding}
          onJump={() => setMode("advanced")}
        />
      ) : null}

      {error ? (
        <p className="rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">{error}</p>
      ) : null}

      <div className={mode === "advanced" ? "flex items-center gap-3 border-t border-line pt-4" : "hidden"}>
        <Button
          onClick={() => void create()}
          disabled={problems.length > 0 || outstanding.length > 0 || creating}
        >
          {creating ? "Creating…" : "Create the piece"}
        </Button>
        <span className="text-xs text-muted">
          {problems.length > 0
            ? problems[0].message
            : outstanding.length > 0
              ? `Still to decide: ${outstanding.map((entry) => entry.label).join(", ")}.`
              : "Opens in the workspace, ready for its first shot."}
        </span>
      </div>
    </div>
  );
}


/**
 * WHAT EACH KIND LOOKS LIKE, before a frame exists (2026-11-16: "the kind choice as a visual pick"). A strip of film
 * running for a Film, ink blooming for a Visual piece, a song's pulse for a Music video. Decorative; it moves while the
 * card is hovered or chosen, and holds still under reduced motion (app/globals.css, zb-home-*).
 */
function KindArt({ id }: { id: PieceKindId }) {
  const run = "[animation-play-state:paused] group-hover/kind:[animation-play-state:running] group-aria-pressed/kind:[animation-play-state:running]";
  if (id === "film") {
    return (
      <span aria-hidden className="zb-home-sprockets absolute inset-0 flex items-center overflow-hidden bg-bg/70">
        <span className={`zb-home-reel flex w-max gap-1.5 px-1.5 ${run}`}>
          {Array.from({ length: 16 }, (_, index) => (
            <span key={index} className="block aspect-video h-11 shrink-0 rounded-[3px] bg-linear-to-br from-accent/55 via-accent-soft/30 to-brand-violet/45 ring-1 ring-inset ring-white/10" style={{ opacity: 0.35 + ((index * 37) % 55) / 100 }} />
          ))}
        </span>
      </span>
    );
  }
  if (id === "music-video") {
    return (
      <span aria-hidden className="absolute inset-0 flex items-end justify-center gap-[3px] overflow-hidden bg-bg/70 px-4 pb-3 pt-5">
        {Array.from({ length: 30 }, (_, index) => (
          <span key={index} className={`zb-home-bar block w-1.5 rounded-full bg-linear-to-t from-brand-magenta via-brand-violet to-accent ${run}`}
            style={{ height: `${25 + ((index * 37) % 70)}%`, animationDelay: `${-((index * 173) % 1600)}ms`, opacity: 0.35 + ((index * 53) % 60) / 100 }} />
        ))}
      </span>
    );
  }
  return (
    <span aria-hidden className="absolute inset-0 overflow-hidden bg-bg/70">
      <span className={`zb-home-drift absolute -left-6 -top-10 block size-36 rounded-full bg-radial from-brand-violet/75 to-transparent blur-xl ${run}`} />
      <span className={`zb-home-drift absolute -bottom-14 right-2 block size-40 rounded-full bg-radial from-brand-magenta/65 to-transparent blur-xl [animation-delay:-6s] ${run}`} />
      <span className={`zb-home-drift absolute left-1/3 top-1 block size-24 rounded-full bg-radial from-accent/55 to-transparent blur-lg [animation-delay:-11s] ${run}`} />
    </span>
  );
}

/**
 * WHAT IT IS, as cards, ONE owner for both tabs (2026-09-03). The Basic tab
 * asks only this and the name; the Advanced tab asks it among everything
 * else; a deferred kind reads as unavailable before the click on both.
 */
function KindCards({ kindId, onPick, detailed = false }: { kindId: PieceKindId; onPick: (id: PieceKindId) => void; detailed?: boolean }) {
  return (
    <>
          {PIECE_KINDS.map((k) => {
            const active = k.id === kindId;
            const deferred = !!k.deferred;
            return (
              <button
                key={k.id}
                type="button"
                disabled={deferred}
                aria-pressed={active}
                aria-disabled={deferred}
                data-piece-kind={k.id}
                data-piece-kind-deferred={deferred ? "true" : undefined}
                title={deferred ? k.deferred?.reason : undefined}
                onClick={() => {
                  if (deferred) return;
                  onPick(k.id);
                }}
                className={`group/kind focusable relative overflow-hidden rounded-xl border text-left transition duration-300 ${detailed ? "flex flex-col justify-start" : "grid grid-cols-[5rem_minmax(0,1fr)]"} ${
                  deferred
                    ? "cursor-not-allowed border-line bg-panel-2/20 opacity-60"
                    : active
                      ? "border-accent/70 bg-accent/5 shadow-[0_24px_60px_-32px_var(--color-accent)] ring-1 ring-accent/60"
                      : "border-line bg-panel/60 hover:-translate-y-0.5 hover:border-line-strong motion-reduce:hover:translate-y-0"
                }`}
              >
                <span className={`relative block overflow-hidden ${detailed ? "h-16" : "h-full min-h-20"}`}>
                  <KindArt id={k.id} />
                  {active && (
                    <span className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-full bg-accent px-2 py-0.5 text-3xs font-semibold uppercase tracking-wider text-bg shadow-[0_0_16px_-2px_var(--color-accent)]">
                      ✓ Chosen
                    </span>
                  )}
                </span>
                <span className={`block ${detailed ? "px-4 py-3" : "px-3 py-2.5"}`}>
                <div className="flex items-center gap-2">
                  <span className={`${detailed ? "text-base" : "text-sm"} font-semibold tracking-tight ${deferred ? "text-muted" : "text-fg"}`}>
                    {k.label}
                  </span>
                  {deferred && (
                    <span className="rounded-full border border-warm/40 bg-warm/10 px-1.5 py-0.5 text-3xs font-semibold uppercase tracking-wide text-warm">
                      Coming soon
                    </span>
                  )}
                </div>
                <p className={`mt-1 text-meta leading-snug text-muted ${detailed ? "" : "line-clamp-2"}`}>{k.blurb}</p>
                {detailed && !deferred && <>
                  <p className="mt-2.5 text-meta leading-snug text-fg/85"><span className="font-semibold text-fg">Good for</span> · {k.goodFor}</p>
                  <p className="mt-1 text-meta leading-snug text-muted">Starts at <span className="font-mono tabular-nums text-fg">{Math.floor(k.suggestedSeconds / 60)}:{String(k.suggestedSeconds % 60).padStart(2, "0")}</span> · you can change it inside.</p>
                  {k.needs && <p className="mt-1 text-meta leading-snug text-warm">Needs · {k.needs}</p>}
                </>}
                {deferred && (
                  <p className="mt-1 line-clamp-2 text-meta leading-snug text-warm/90">
                    {k.deferred?.reason}
                  </p>
                )}
                </span>
              </button>
            );
          })}
    </>
  );
}

function StepTitle({ n, id, children }: { n: number; id: string; children: React.ReactNode }) {
  return <h2 id={id} className="flex items-center gap-2.5 text-sm font-semibold text-fg">
    <span aria-hidden className="flex size-6 shrink-0 items-center justify-center rounded-full bg-accent/10 font-mono text-2xs font-semibold text-accent ring-1 ring-inset ring-accent/50">{n}</span>
    {children}
  </h2>;
}

/** The seven steps a piece walks inside, in the words the stage tabs use, so a new user knows what Start leads to. */
const NEXT_STEPS: readonly (readonly [string, string])[] = [
  ["Brief", "What it is about, how long it runs, and any music or narration."],
  ["Look", "Visual directions side by side; you choose one."],
  ["References", "Who and where: your characters and places, from your library or new."],
  ["Board", "The shots, planned on a storyboard."],
  ["Still", "Each shot's opening frame, with your characters in it."],
  ["Motion", "Each frame brought to life as a clip."],
  ["Edit", "The clips cut together and exported as one video."],
];

function WhatHappensNext({ kindId, capability }: { kindId: PieceKindId; capability: StudioCapability }) {
  const kind = pieceKind(kindId);
  const shots = pieceShotsFor(kindId, kind.suggestedSeconds);
  const film = kind.storedKind === "visual";
  return <aside aria-labelledby="piece-next" className={`${PANEL_1} relative isolate h-fit space-y-5 overflow-hidden p-6`}>
    <div aria-hidden className="pointer-events-none absolute -right-24 -top-24 -z-10 h-72 w-72 rounded-full bg-radial from-brand-violet/25 to-transparent blur-2xl" />
    <div>
      <p className="text-meta font-semibold uppercase tracking-[0.3em] text-accent">The road ahead</p>
      <h2 id="piece-next" className="mt-2 text-xl font-semibold tracking-tight text-fg">What happens next</h2>
      <p className="mt-1 text-sm leading-snug text-muted">The piece opens with the Director beside it. It walks you through seven steps, one at a time.</p>
    </div>
    <ol className="relative">
      <span aria-hidden className="absolute bottom-3 left-3 top-3 w-px -translate-x-1/2 bg-linear-to-b from-accent via-brand-violet to-brand-magenta opacity-60" />
      {NEXT_STEPS.map(([step, words], index) => (
        <li key={step} data-next-step={step} className="relative grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 pb-3.5 last:pb-0">
          <span aria-hidden className={`relative grid size-6 place-items-center rounded-full font-mono text-2xs font-semibold ${index === 0 ? "zb-home-pulse bg-accent text-bg" : "bg-bg text-accent ring-1 ring-inset ring-accent/50"}`}>{index + 1}</span>
          <p className="pt-0.5 text-sm leading-snug"><span className="font-semibold text-fg">{step}</span> <span className="text-muted">· {kindId === "music-video" && step === "Brief" ? "The song it is cut to, and what it is about." : words}</span></p>
        </li>
      ))}
    </ol>
    <div className="space-y-2 border-t border-line pt-4 text-meta leading-relaxed text-muted">
      <p><span className="font-semibold text-fg">You stay in charge.</span> The Director proposes each step and explains it; nothing is accepted, rendered or spent without your press.</p>
      <p><span className="font-semibold text-fg">How long things are.</span> {film
        ? <>The Director writes each shot as one continuous take of 4 to 6 seconds, so a {Math.floor(kind.suggestedSeconds / 60)}:{String(kind.suggestedSeconds % 60).padStart(2, "0")} {kind.label.toLowerCase()} is about {shots} shots.</>
        : <>Each shot is one continuous take of up to {capability.take.measuredSafeSeconds.toFixed(0)} seconds ({capability.take.maxSeconds} at most), so a {Math.floor(kind.suggestedSeconds / 60)}:{String(kind.suggestedSeconds % 60).padStart(2, "0")} {kind.label.toLowerCase()} is about {shots} shots.</>}</p>
      <p>Want every setting up front instead? Use <span className="text-fg">Every control by hand</span> above.</p>
    </div>
  </aside>;
}
