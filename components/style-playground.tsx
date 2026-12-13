"use client";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { AlignedCard, AlignedCards, Badge, Button, buttonClass, CardRow, CONTROL_SURFACE, Heading, MenuItem, optionTone, OverflowMenu, PAGE_TITLE, PANEL_1, PanelTitle, PILL, SECTION_LABEL, Segmented, Spinner, STICKY_MEDIA, Textarea, TextInput, WELL } from "@/components/ui/primitives";
import { HelpTip, Notice } from "@/components/ui/workbench";
import { Icon } from "@/components/ui/icon";
import { CANVAS_GLASS_CHIP, CanvasSearch } from "@/components/canvas/library-header";
import { toast } from "@/components/toast";
import { SuggestButton, type SuggestResult } from "@/components/brain-suggest";
import { RenderProgress } from "@/components/render-progress";
import { useMediaRenderPoll } from "@/components/use-media-render-poll";
import { StyleDetail } from "@/components/style-detail";
import { StyleDemoReviewPanel, StyleDemoRunStatus } from "@/components/style-demo-review";
import { STYLE_PREVIEW_REFERENCE_SEED } from "@/lib/projects/style-preview-seed";
import { startStyleLane, type StyleLane } from "@/lib/projects/style-lane-flight";
import type { ComfyRef } from "@/lib/projects/types";
import {
  adoptStyleProof,
  fetchGpuBusy,
  fetchStyleDemo,
  renderStyleDemo,
  settleStyleDemo,
  fetchStylePreview,
  forgetStylePreview,
  forgetStyleDemo,
  renderStylePreview,
  type StylePreviewProjection,
  type StyleDemoProjection,
} from "@/lib/api-client";
import {
  createStyle,
  deleteStyle,
  listStyles,
  updateStyle,
  styleAssetUrl,
  type StyleLibraryEntry,
} from "@/lib/api-client";
import {
  STYLE_REFERENCE_SUBJECT,
  STYLE_SHOWCASE_SUBJECTS,
  composeStylePrompt,
  parseStylePromptSections,
  styleBehaviourAdvisory,
  styleOwnSubject,
  styleRangeRenders,
  styleSubjectIsReference,
  styleSubjectName,
} from "@/lib/projects/style-input";
import type { StyleAsset, StyleKind, StylePreviewSubject } from "@/lib/projects/style-input";
import { styleDemoRunIsActive, type StyleDemoReview } from "@/lib/projects/style-demo-contract";
import { cn } from "@/lib/utils";

/**
 * THE STYLE PLAYGROUND.
 *
 * ## Why this is a workspace and not a Canvas tab
 *
 * Canvas Studio is the home for library RESOURCES, and its tab set is a
 * projection of `RESOURCE_KINDS` precisely so a fourth kind needs no shell edit.
 * A style is not one of those: it has no generated reference set, no identity
 * source whose bytes a Run binds, and -- since #57 -- it reaches a render as
 * WORDS rather than as an id that must resolve. Registering it there would mean
 * a descriptor claiming a shape it does not have, which is the one thing that
 * file says not to do.
 *
 * ## What a producer is actually doing here
 *
 * Authoring a prompt fragment and deciding whether it works. The decision is
 * made by looking, never by reasoning: measured across 43 renders,
 * "In the style of Arcane by Fortiche" alone produced a photograph
 * indistinguishable from no style at all, while reading as entirely
 * authoritative. So the surface is built around the picture, and an entry with
 * no picture says so loudly rather than sitting there looking finished.
 *
 * ## Five stages, the picture beside them, the library under them (2026-11-16)
 *
 * The owner: "it just feels off it was never really completed". Every field had
 * the same weight and its own paragraph of measured guidance, the Preview was a
 * small empty box beside a long form, and nothing said what Render or Save cost
 * or where a kept style goes. So the page now reads as the order the work is
 * done in, numbered as the Lab's Image tab is: 1 name it, 2 describe how it
 * looks, 3 try it on a scene, then, in the held column beside them, 4 see it and
 * 5 keep it. The precise guidance is all still here, one "?" away rather than
 * printed under every box; warnings (heavy work, a treatment that names a thing,
 * a changed scene) stay where the work is.
 *
 * NOTHING ABOUT WHAT IS SENT CHANGED. The draft, the subject, the one composer,
 * the save, render, delete and proof calls and their bodies are the ones this
 * page always made. The examples and the scene buttons only fill the visible
 * boxes, and the boxes are what is composed: a producer reads every word before
 * pressing Render, and Render adds none.
 *
 * ## A studio and a look book (2026-11-17)
 *
 * The owner: "put a agent on the styles page and overhaul this as well with our
 * new branding expectations and cutting edge look and feel". It read as a form.
 * It now speaks the Canvas Studio's language: the crumb as an eyebrow, a title
 * with its gradient word and one plain sentence, and the page's two places on
 * the header's glass. The five stages are a studio, lit by its own picture: the
 * words that shape a style on the left, a large stage on the right, and an empty
 * stage shows the scene being tried (its words, or how styles already kept drew
 * it) rather than a dashed box. The library is a look book of posters, each its
 * own picture with its name over it, its tags as chips and a calm line saying
 * whether it has been seen rendered. Every control, its call, its confirmation
 * and its disabled rule is the one above; only the layout and the words moved.
 */

/*
 * THE FIXED TEST SUBJECT MOVED to `lib/projects/style-input.ts` (2026-08-31).
 *
 * It was declared here and exported, which was fine while the browser was the
 * only thing composing a prompt. The preview lane made the SERVER compose one
 * too, and the composed prompt is that Run's hashed identity -- so two copies
 * of this string would not merely drift, they would make every render fail to
 * recover and every claim report a divergence. One string, one place.
 */
interface Draft {
  name: string;
  tags: string;
  styleTags: string;
  note: string;
  /** What the style does over TIME. Usually empty; see `StyleEntry.motionBias`. */
  motionBias: string;
  /** Which axis this entry is on. See `StyleKind`. */
  kind: StyleKind;
}

/**
 * The axis tabs, with "all" first because the common case is browsing
 * everything. Labels are what a producer would say, not the enum values --
 * "shot" and "artist" are the field, "How it is shot" is the question.
 */
/**
 * What each axis is for, in the producer's terms. The artist line carries the
 * warning the other two do not, and it is the founding measurement of this
 * library: "In the style of Makoto Shinkai" returned a real anime frame and
 * "In the style of Arcane by Fortiche" returned a photograph indistinguishable
 * from no style at all. Same sentence shape, opposite outcomes.
 */
const KIND_HINT: Record<StyleKind, string> = {
  style: "The medium. These words land in [Style], the slot that actually carries a look.",
  shot: "Framing, lens, camera height, movement. These land in [Target] instead — keep medium words out, or they fight whichever style you pair this with.",
  artist: "A movement, school or period. Describe its visual vocabulary too: a bare name is unreliable, and one measured as producing nothing at all.",
};

const KIND_TABS: readonly { id: StyleKind | "all"; label: string }[] = [
  { id: "all", label: "Everything" },
  { id: "style", label: "How it is rendered" },
  { id: "shot", label: "How it is shot" },
  { id: "artist", label: "What it is influenced by" },
];

/**
 * THE SAME CHOICE IN PLAIN WORDS, shown under the switch. `KIND_HINT` keeps the
 * precise version (which prompt slot the words land in, and the measured
 * warning) one "?" away; a new producer needs what the choice MEANS first.
 */
const KIND_PLAIN: Record<StyleKind, string> = {
  style: "The medium and its finish: paint, ink, film, 3D, and what that does to the picture.",
  shot: "Framing and viewpoint only, so it pairs with any look.",
  artist: "A movement, school or period, plus what it looks like. A name alone is unreliable.",
};

/** What a library card calls each axis, short enough for a badge. */
const KIND_SHORT: Record<StyleKind, string> = { style: "Rendering", shot: "Shot", artist: "Influence" };

/**
 * STARTING POINTS A NEW PRODUCER CAN CLICK, one per axis, because the axis is
 * the choice nobody understands from its label alone.
 *
 * They fill the visible boxes and nothing else: no render, no save, and the
 * words are read in the boxes before anything is sent. Neon Street is this
 * page's own placeholder text, verbatim. The other two follow measured rules
 * rather than taste. The influence names its movement AND its visual
 * vocabulary: the artist axis landed eight for eight with every entry carrying
 * words that would survive its name being deleted (MEASURED_REFERENCE: "a named
 * influence is reliable when it is not carrying the prompt alone"; Ukiyo-e
 * landed as flat colour with a keyline). The shot names no apparatus and no
 * substrate: "camera
 * close behind the figure" drew a man holding a DSLR, "Whip Pan" drew a frying
 * pan, and "a figure" is drawn as a thing (§8bz).
 */
const STARTING_POINTS: readonly (Omit<Draft, "motionBias"> & { readonly about: string })[] = [
  {
    name: "Neon Street",
    kind: "style",
    tags: "Cyberpunk, Neon Noir, Cinematic Photography",
    styleTags: "saturated magenta and cyan neon, anamorphic flare, deep blacks",
    note: "Night exteriors where the city should feel awake.",
    about: "How it is rendered: a medium and its finish.",
  },
  {
    name: "Ukiyo-e Woodblock",
    kind: "artist",
    tags: "Ukiyo-e",
    styleTags: "flat colour areas, crisp black keyline, limited muted palette",
    note: "Quiet, graphic scenes where shape matters more than texture.",
    about: "What it is influenced by: a school, with what it looks like spelled out.",
  },
  {
    name: "Far and Small",
    kind: "shot",
    tags: "Extreme Wide Shot",
    styleTags: "seen from far away, subject small in frame, open space all around",
    note: "When the place matters more than the person.",
    about: "How it is shot: framing and viewpoint, no medium.",
  },
];

/**
 * THE SCENES A STYLE CAN BE TRIED ON, as buttons: the control scene every
 * shipped proof was drawn on, then the showcase scenes the library already
 * rotates through. Each fills the Framing and Scene boxes with that scene's own
 * words, the same constants the server falls back to, so a button press is
 * exactly what typing them would have been.
 */
const TRY_SCENES: readonly { id: string; name: string; target: string; design: string }[] = [
  { id: "control", name: "The control scene", ...STYLE_REFERENCE_SUBJECT },
  ...STYLE_SHOWCASE_SUBJECTS.map((scene) => ({ id: scene.id, name: scene.name, target: scene.target, design: scene.design })),
];

/**
 * One numbered stage of making a style, as the Lab's Image tab reads (components/rnd/lab/image-tab.tsx), drawn as a
 * step on the studio home's path (components/projects/home-cards.tsx, StepPath): a lit dot once the stage has what it
 * needs, and a thread down to the next stage, lit when this one is done.
 */
function Stage({ n, title, done = false, help, actions, flush = false, last = false, children }: {
  n: number;
  title: string;
  /** Lit once the stage has what it needs, so a new producer can see how far along they are. */
  done?: boolean;
  help?: ReactNode;
  actions?: ReactNode;
  /** The stage's body runs the column's full width (the picture), rather than under its title. */
  flush?: boolean;
  /** The column's last stage draws no thread under it. */
  last?: boolean;
  children: ReactNode;
}) {
  return (
    <div data-stage={n} className="relative min-w-0 space-y-3">
      {!last && !flush && <span aria-hidden className={cn("absolute -bottom-7 left-3.5 top-9 w-px max-sm:hidden", done ? "bg-linear-to-b from-accent to-brand-violet/30" : "bg-line")} />}
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
        <span aria-hidden className={cn(
          "grid size-7 shrink-0 place-items-center rounded-full font-mono text-meta font-semibold",
          done ? "bg-accent text-bg shadow-[0_0_16px_-3px_var(--color-accent)]" : "bg-bg text-accent ring-1 ring-inset ring-accent/55",
        )}>
          {done ? "✓" : n}
        </span>
        <PanelTitle as="h3">{title}</PanelTitle>
        {help}
        {actions && <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      <div className={cn("min-w-0 space-y-3", flush ? null : "sm:pl-9.5")}>{children}</div>
    </div>
  );
}

/** The studio home's kicker: small caps in the accent, wide tracking (the Canvas crumb, the hero's "Continue"). */
const KICKER = "text-meta font-semibold uppercase tracking-[0.3em] text-accent";

/** The stage's frame: a picture on the page's own dark, a hairline of light, the hero poster's shadow. */
const STAGE_FRAME = "relative aspect-[1344/768] overflow-hidden rounded-xl bg-bg shadow-[0_40px_90px_-40px_rgb(0_0_0/0.95)] ring-1 ring-inset ring-white/10";

/** Two halves of a scene as one comparable key, as `styleRangeRenders` keys them: framing decides as much as content. */
const sceneKey = (scene: { target: string; design: string }) => `${scene.target.trim()}\u0000${scene.design.trim()}`;

/** A field's caps label with its "?" beside it: the measured detail, one press away. */
function FieldLabel({ htmlFor, help, children }: { htmlFor: string; help?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-center gap-1.5">
      <label htmlFor={htmlFor} className={SECTION_LABEL}>{children}</label>
      {help}
    </div>
  );
}

const EMPTY: Draft = { name: "", tags: "", styleTags: "", note: "", motionBias: "", kind: "style" };
const draftOf = (entry: StyleLibraryEntry): Draft => ({
  name: entry.name,
  tags: entry.tags.join(", "),
  styleTags: entry.styleTags.join(", "),
  note: entry.note,
  /* Carried so a save from the modal does not blank it. The modal spreads its
   * own words over this draft, and a field missing here would be sent as
   * undefined -- which the patch parser reads as "absent", but a round trip
   * through the authoring form would still drop it. */
  motionBias: entry.motionBias,
  kind: entry.kind,
});

/** Terminal phases. Anything else means the durable Run is still moving. */
const SETTLED = new Set(["completed", "failed", "held", "stopped", "idle"]);

/** A style card's rows, in order, the same on every card (subgrid): the actions are the last, on one line across a row. */
const STYLE_CARD_ROWS = ["media", "title", "tags", "style-tags", "note", "clip", "range", "actions"] as const;

export function StylePlayground() {
  const [styles, setStyles] = useState<StyleLibraryEntry[] | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /*
   * WHAT ELSE IS ON THE GPU, in the words the status route uses.
   *
   * The playground is a place to sit and iterate, and iterating against a box
   * that is midway through a clip render is a bad time: the render slows and
   * the preview waits behind it. The route already existed for exactly this --
   * "so a UI can warn before starting work that would contend with a heavy
   * render". Polled rather than read once, because the answer changes while a
   * producer is sitting here.
   */
  const [heavy, setHeavy] = useState<string | null>(null);
  const [preview, setPreview] = useState<StylePreviewProjection | null>(null);
  const [rendering, setRendering] = useState(false);
  const [shownRunId, setShownRunId] = useState<string | null>(null);
  /*
   * THREE SCENES FOR THIS STYLE, proposed at once.
   *
   * A style tested on one scene has been tested once. The board learned the
   * same thing at stage 3 and fans its three directions out concurrently for a
   * measured reason: the local llama-server holds four slots and batches across
   * them, so three requests cost about one request's latency. Each call rolls
   * its own world server-side, so three calls are three different worlds by
   * construction rather than by sampling luck.
   */
  const [concepts, setConcepts] = useState<{ target: string; design: string }[] | null>(null);
  const [conceptsBusy, setConceptsBusy] = useState(false);
  /*
   * WHICH CARD IS SHOWING ITS CLIP, and which is mid-animate.
   *
   * Per card rather than one global tab: a producer comparing two styles wants
   * one open on its video and the other on its stills, and a single shared tab
   * would make that impossible.
   */
  const [videoTab, setVideoTab] = useState<Record<string, boolean>>({});
  const [ranging, setRanging] = useState<Record<string, boolean>>({});
  /*
   * WHAT EACH CARD HAS IN FLIGHT, and which lane it is on.
   *
   * Card-level work has to be polled in the BACKGROUND -- a producer who presses
   * Render on three cards expects three spinners, not a modal wait -- so this is
   * the shared `useMediaRenderPoll` the character, location and item libraries
   * already use rather than a fourth hand-rolled loop. It also brings the rule
   * those three have and this surface did not: a terminal failure surfaces an
   * error instead of a spinner quietly disappearing.
   */
  const [inFlight, setInFlight] = useState<Record<string, "preview" | "demo">>({});
  /** Which style is open full size. Its id, so the modal follows a reload. */
  const [openId, setOpenId] = useState<string | null>(null);
  const [demoReviewId, setDemoReviewId] = useState<string | null>(null);
  const [demoStates, setDemoStates] = useState<Record<string, StyleDemoProjection>>({});
  const stylesRef = useRef(styles);
  stylesRef.current = styles;
  const { error: pollError, clearError } = useMediaRenderPoll<
    { id: string; lane: "preview" | "demo" }, StyleLibraryEntry
  >({
    inFlightKey: Object.entries(inFlight).map(([id, lane]) => `${id}:${lane}`).sort().join("|"),
    getInFlight: () => Object.entries(inFlight).map(([id, lane]) => ({ id, lane: lane as "preview" | "demo" })),
    poll: async ({ id, lane }) => {
      if (lane === "preview") {
        const state = await fetchStylePreview(id);
        if (SETTLED.has(state.phase)) {
          setInFlight((current) => { const next = { ...current }; delete next[id]; return next; });
        }
        return { phase: state.phase, error: state.error, entity: state.style };
      }
      const state = await fetchStyleDemo(id);
      setDemoStates((current) => ({ ...current, [id]: state }));
      if (!styleDemoRunIsActive(state.run)) {
        setInFlight((current) => { const next = { ...current }; delete next[id]; return next; });
      }
      return { phase: state.run?.phase ?? "idle", error: state.run?.error, entity: state.style };
    },
    onUpdate: (entry) => setStyles((all) => all?.map((s) => (s.id === entry.id ? { ...s, ...entry } : s)) ?? all),
  });
  /*
   * THE SCENE, and it is the producer's. Seeded from the reference subject so
   * a new style is comparable with the 19 shipped proofs by default, and
   * editable because exploring is the other half of what this page is for.
   */
  const [subject, setSubject] = useState({ ...STYLE_REFERENCE_SUBJECT });
  const [kindFilter, setKindFilter] = useState<StyleKind | "all">("all");
  /* Words to find a style by, across its name, note and both tag lists. A library
   * of thirty is a shelf you scan; a library of a hundred is one you search. */
  const [query, setQuery] = useState("");
  /* The shown render beside the one drawn before it, when there are two. */
  const [sideBySide, setSideBySide] = useState(false);
  /* Derived, never a second copy of the list: a filtered mirror held in state
   * goes stale the moment an entry is saved, rendered or judged. */
  const needle = query.trim().toLowerCase();
  const visibleStyles = kindFilter === "all" && !needle
    ? styles
    : styles?.filter((entry) =>
      (kindFilter === "all" || entry.kind === kindFilter)
      && (!needle || [entry.name, entry.note, ...entry.tags, ...entry.styleTags]
        .some((text) => text.toLowerCase().includes(needle))));

  /**
   * Take a whole pasted prompt and put each section where it belongs.
   *
   * Runs on either tag box, because a producer pasting a full prompt has no
   * reason to care which one they were clicked into. Returns false for ordinary
   * text so typing a comma list is completely unaffected.
   */
  function absorbPastedPrompt(raw: string): boolean {
    const parsed = parseStylePromptSections(raw);
    if (!parsed || (!parsed.tags && !parsed.styleTags && !parsed.target && !parsed.design)) return false;
    setDraft((current) => ({
      ...current,
      tags: parsed.tags || current.tags,
      styleTags: parsed.styleTags || current.styleTags,
    }));
    /*
     * THE SUBJECT HALVES ARE USED NOW, not discarded. They were dropped with an
     * explanation while the subject was fixed; that explanation stopped being
     * true the moment the scene became the producer's, and a paste that
     * silently threw away two of its four sections would be the worse bug.
     */
    if (parsed.target || parsed.design) {
      setSubject((current) => ({
        target: parsed.target || current.target,
        design: parsed.design || current.design,
      }));
    }
    toast(
      parsed.target || parsed.design
        ? "Prompt split into all four sections — subject included."
        : "Prompt split into Tags and Style.",
      "success",
    );
    return true;
  }

  useEffect(() => {
    let live = true;
    const read = () => { void fetchGpuBusy().then((busyWith) => { if (live) setHeavy(busyWith); }); };
    read();
    const timer = setInterval(read, 4000);
    return () => { live = false; clearInterval(timer); };
  }, []);

  const styleIds = styles?.map((entry) => entry.id).sort().join("|") ?? "";
  useEffect(() => {
    if (!styleIds) return;
    let live = true;
    // Recover server-owned Runs after refresh; reads never attach or requeue.
    void Promise.allSettled(styleIds.split("|").map(async (id) => {
      const state = await fetchStyleDemo(id);
      if (!live) return;
      setDemoStates((current) => ({ ...current, [id]: state }));
      if (styleDemoRunIsActive(state.run)) {
        setInFlight((current) => ({ ...current, [id]: "demo" }));
      }
    })).then((results) => {
      if (live && results.some((result) => result.status === "rejected")) {
        setError("Could not read every animation Run. Open the animation review to retry its status read.");
      }
    });
    return () => { live = false; };
  }, [styleIds]);

  useEffect(() => {
    let live = true;
    void listStyles()
      .then((next) => { if (live) setStyles(next); })
      .catch((cause) => { if (live) setError(cause instanceof Error ? cause.message : "Could not load styles."); });
    return () => { live = false; };
  }, []);

  /*
   * The composed prompt, live, from the SAME composer the store and any future
   * render lane use. Not a preview built here out of template literals -- that
   * would be a second composer, and a prompt shown that differs by one clause
   * from the prompt sent is exactly how a proof ends up being a picture of
   * something else.
   */
  const composed = useMemo(() => composeStylePrompt(
    {
      tags: draft.tags.split(",").map((t) => t.trim()).filter(Boolean),
      styleTags: draft.styleTags.split(",").map((t) => t.trim()).filter(Boolean),
      kind: draft.kind,
    },
    subject.target,
    subject.design,
  ), [draft.tags, draft.styleTags, draft.kind, subject.target, subject.design]);

  /*
   * Poll only while a Run is moving, and stop the moment it settles. The Run is
   * durable, so this loop is a convenience for the tab that started it and never
   * the thing that finishes the work -- closing the tab loses the polling and
   * never the picture.
   */
  useEffect(() => {
    if (!editing || !preview || SETTLED.has(preview.phase)) return;
    let live = true;
    const timer = setInterval(() => {
      void fetchStylePreview(editing)
        .then((next) => {
          if (!live) return;
          setPreview(next);
          if (next.phase === "completed") {
            setStyles((current) => current?.map((entry) =>
              entry.id === next.style.id ? { ...entry, ...next.style } : entry) ?? current);
          }
        })
        .catch(() => { /* a transient read must not kill the loop */ });
    }, 1500);
    return () => { live = false; clearInterval(timer); };
  }, [editing, preview]);

  /*
   * The style being edited, as the LIBRARY knows it -- the source of the
   * remembered renders. `draft` is what the producer is typing; this is what is
   * stored, and the two are deliberately different objects.
   */
  const current = editing ? styles?.find((entry) => entry.id === editing) ?? null : null;
  const remembered = current?.previews ?? [];
  /*
   * Which remembered render fills the frame. Defaults to the newest, and the
   * `?? null` matters: a producer who clicks a thumbnail and then renders again
   * should see the NEW picture rather than stay pinned to their old selection,
   * so the id is cleared whenever the style changes underneath.
   */
  const latestPreview = remembered.find((entry) => entry.runId === shownRunId) ?? remembered[0] ?? null;
  /*
   * WHICH REMEMBERED RENDER IS THE PROOF, by REF rather than by runId.
   *
   * The proof stores the PICTURE, not the Run that produced it, so a runId
   * comparison would match nothing on any stored entry -- a marker that never
   * appears and a delete guard that never fires. A Set because two Runs can
   * legitimately land on the same file when one re-attaches after a restart.
   */
  const currentProofRunIds = new Set(
    current?.proof && !("shipped" in current.proof)
      ? remembered
        .filter((entry) =>
          entry.ref.filename === (current.proof as ComfyRef).filename
          && (entry.ref.subfolder ?? "") === ((current.proof as ComfyRef).subfolder ?? ""))
        .map((entry) => entry.runId)
      : [],
  );

  const dirty = editing
    ? (() => {
      const original = styles?.find((s) => s.id === editing);
      return original ? JSON.stringify(draftOf(original)) !== JSON.stringify(draft) : true;
    })()
    : Boolean(draft.name.trim() || draft.tags.trim() || draft.styleTags.trim());

  async function reload() {
    setStyles(await listStyles());
  }

  /**
   * Fill the boxes from a starting point. Writes nothing and renders nothing.
   * Words the producer typed are not replaced without asking; switching between
   * two untouched examples is not asking anyone anything.
   */
  function startFrom(example: (typeof STARTING_POINTS)[number]) {
    const untouched = !dirty || STARTING_POINTS.some((point) =>
      point.name === draft.name && point.tags === draft.tags && point.styleTags === draft.styleTags && point.note === draft.note);
    if (!untouched && !globalThis.confirm?.(`Replace what you have written with "${example.name}"?`)) return;
    setDraft((current) => ({
      ...current,
      name: example.name,
      kind: example.kind,
      tags: example.tags,
      styleTags: example.styleTags,
      note: example.note,
    }));
  }

  /**
   * Load a stored style into the form and go to it. The form is at the top of
   * the page and the library is under it, so a card's Edit that changed the form
   * out of sight read as a button that did nothing.
   */
  function editStyle(entry: StyleLibraryEntry) {
    setEditing(entry.id);
    setDraft(draftOf(entry));
    setError(null);
    globalThis.scrollTo?.({ top: 0, behavior: "smooth" });
  }

  async function save() {
    setBusy(true);
    setError(null);
    try {
      if (editing) {
        await updateStyle(editing, draft);
        toast("Style updated.", "success");
      } else {
        await createStyle(draft);
        toast("Style saved.", "success");
      }
      await reload();
      setEditing(null);
      setDraft(EMPTY);
    } catch (cause) {
      /* Surfaced verbatim: the writer's refusals name what to fix. */
      setError(cause instanceof Error ? cause.message : "Could not save the style.");
    } finally {
      setBusy(false);
    }
  }

  /**
   * Render this style against the fixed subject.
   *
   * SAVES FIRST when there is nothing to render yet. A preview belongs to a
   * stored style -- that is what gives the Run a resource to claim and a place
   * to remember the picture -- so "render an unsaved draft" has nowhere to put
   * the result. Rather than disable the button and make the producer work out
   * why, the save happens and the render follows it.
   */
  async function render() {
    setRendering(true);
    setError(null);
    try {
      let id = editing;
      if (!id || dirty) {
        /*
         * A RENDER MUST NOT BE BLOCKED ON NAMING IT.
         *
         * The writer requires a name, correctly -- a library of untitled rows is
         * unusable. But that requirement was reaching the RENDER button, so
         * pressing it on a fresh experiment answered "Name is required." and did
         * nothing. Trying a style is how you find out whether it deserves a
         * name; being asked for one first is the wrong order, and it is the
         * second time this surface has refused the owner for having the right
         * information in the wrong shape.
         *
         * So an unnamed draft gets a working title from its own first tag, and
         * the producer renames it when it earns one.
         */
        const named = draft.name.trim()
          ? draft
          : {
            ...draft,
            name: (draft.tags.split(",")[0]?.trim() || "Untitled style").slice(0, 60),
          };
        if (!draft.name.trim()) setDraft(named);
        const saved = id ? await updateStyle(id, named) : await createStyle(named);
        id = saved.id;
        setEditing(saved.id);
        await reload();
      }
      /*
       * The seed is the one the 43 probes were rendered at, so a new style is
       * comparable with the shipped proofs rather than only with itself.
       * Passing null would roll a fresh one and quietly break that.
       */
      setShownRunId(null);
      setPreview(await renderStylePreview(id, STYLE_PREVIEW_REFERENCE_SEED, subject));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not start the preview.");
    } finally {
      setRendering(false);
    }
  }

  /** Ask for three scenes at once, and keep the ones that came back. */
  async function proposeConcepts() {
    setConceptsBusy(true);
    setError(null);
    try {
      const asked = await Promise.all([0, 1, 2].map(async () => {
        const res = await fetch("/api/brain/suggest", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            kind: "style-subject",
            context: {
              name: draft.name,
              tags: draft.tags,
              note: draft.note,
              current: subject.design,
            },
          }),
        });
        const body = await res.json() as { result?: { target?: string; design?: string } };
        return body.result?.design ? { target: body.result.target ?? subject.target, design: body.result.design } : null;
      }));
      /*
       * A failed one is DROPPED rather than failing the batch, which is the
       * rule the board's own fan-out records: two good directions beat a 500.
       */
      const kept = asked.filter((entry): entry is { target: string; design: string } => entry !== null);
      if (kept.length === 0) throw new Error("The brain returned nothing usable.");
      setConcepts(kept);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not propose concepts.");
    } finally {
      setConceptsBusy(false);
    }
  }

  /*
   * MARKED BUSY BEFORE THE ROUND TRIP. Both handlers used to write `inFlight`
   * after their admission call resolved, so the button stayed live for the
   * whole request and a second click queued a second clip -- two Cel Animation
   * renders from one card on 2026-09-01. `startStyleLane` marks first and
   * clears only on failure; the poller clears on completion as before.
   */
  const flight = {
    mark: (id: string, lane: StyleLane) =>
      setInFlight((current) => ({ ...current, [id]: lane })),
    clear: (id: string) =>
      setInFlight((current) => { const next = { ...current }; delete next[id]; return next; }),
  };

  /** Draw this style's still, from the card. */
  async function renderFromCard(entry: StyleLibraryEntry) {
    setError(null);
    try {
      await startStyleLane(flight, entry.id, "preview", () =>
        renderStylePreview(entry.id, STYLE_PREVIEW_REFERENCE_SEED));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not start the render.");
    }
  }

  /** Opening the review is read-only; it cannot admit a Run. */
  async function animate(entry: StyleLibraryEntry) {
    setError(null);
    try {
      const state = await fetchStyleDemo(entry.id);
      setDemoStates((current) => ({ ...current, [entry.id]: state }));
      if (styleDemoRunIsActive(state.run)) flight.mark(entry.id, "demo");
      setOpenId(null);
      setDemoReviewId(entry.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not read the animation inputs.");
    }
  }

  async function generateDemo(entry: StyleLibraryEntry, review: StyleDemoReview) {
    const state = await startStyleLane(flight, entry.id, "demo", () => renderStyleDemo(entry.id, review));
    setDemoStates((current) => ({ ...current, [entry.id]: state }));
    toast(`Animating ${entry.name} — Run ${state.run?.runId}.`, "success");
  }

  async function attachDemo(entry: StyleLibraryEntry) {
    const run = demoStates[entry.id]?.run;
    if (!run?.runId || run.phase !== "completed" || run.adopted) return;
    setBusy(true);
    setError(null);
    try {
      const style = await settleStyleDemo(entry.id, run.runId);
      setStyles((current) => current?.map((candidate) => candidate.id === entry.id ? style : candidate) ?? current);
      setDemoStates((current) => ({ ...current, [entry.id]: { ...current[entry.id], style, run: { ...run, adopted: true } } }));
      setVideoTab((current) => ({ ...current, [entry.id]: true }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not use the completed demo.");
    } finally {
      setBusy(false);
    }
  }

  /**
   * Render this style on two more subjects, so the card can show it as a
   * treatment rather than as one picture.
   *
   * Two, not three: one of the three panels is whatever the style already has,
   * so two more is what a full strip costs. Sequential because the heavy lane
   * serialises anyway, and doing it in order means a failure half way leaves
   * one good new subject rather than two half-written ones.
   */
  /** Forget one remembered render. The route protects the proof; surface its words. */
  async function forgetRender(runId: string) {
    if (!current) return;
    setError(null);
    try {
      const next = await forgetStylePreview(current.id, runId);
      setStyles((all) => all?.map((s) => (s.id === next.id ? next : s)) ?? all);
      if (shownRunId === runId) setShownRunId(null);
      toast("Render forgotten. The file is still on disk.", "success");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not forget that render.");
    }
  }

  /** Drop the demo clip, for a style whose video is of the wrong thing. */
  async function forgetDemo(entry: StyleLibraryEntry) {
    setError(null);
    try {
      const next = await forgetStyleDemo(entry.id);
      setStyles((all) => all?.map((s) => (s.id === next.id ? next : s)) ?? all);
      toast("Clip removed. The mp4 is still on disk.", "success");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not remove that clip.");
    }
  }

  async function showRange(entry: StyleLibraryEntry) {
    setRanging((current) => ({ ...current, [entry.id]: true }));
    setError(null);
    try {
      for (let n = 0; n < 2; n++) {
        const res = await fetch("/api/brain/suggest", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            kind: "style-subject",
            context: {
              name: entry.name,
              tags: entry.tags.join(", "),
              note: entry.note,
              current: entry.previews[0]?.subject.design ?? "",
            },
          }),
        });
        const body = await res.json() as { result?: { target?: string; design?: string } };
        if (!body.result?.design) continue;
        await renderStylePreview(entry.id, STYLE_PREVIEW_REFERENCE_SEED, {
          target: body.result.target ?? "",
          design: body.result.design,
        });
        /* Wait for this one before asking for the next: the lane takes one
         * heavy job at a time, and a second admission would just 409. */
        for (let tick = 0; tick < 120; tick++) {
          await new Promise((resolve) => setTimeout(resolve, 2500));
          const state = await fetchStylePreview(entry.id);
          if (SETTLED.has(state.phase)) break;
        }
      }
      await reload();
      toast(`${entry.name}: two more scenes drawn.`, "success");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not render the range.");
    } finally {
      setRanging((current) => ({ ...current, [entry.id]: false }));
    }
  }

  /** Make one remembered render the picture the library shows for this style. */
  async function promote(entry: StyleLibraryEntry, preview: { ref: ComfyRef; prompt: string; seed: number }) {
    setBusy(true);
    setError(null);
    try {
      await adoptStyleProof(entry.id, preview);
      await reload();
      toast("Proof updated.", "success");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not set the proof.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(entry: StyleLibraryEntry) {
    if (!globalThis.confirm(`Delete "${entry.name}"? Its proof stays on disk.`)) return;
    setBusy(true);
    try {
      await deleteStyle(entry.id);
      if (editing === entry.id) { setEditing(null); setDraft(EMPTY); }
      await reload();
      toast("Style deleted.", "success");
    } catch (cause) {
      toast(cause instanceof Error ? cause.message : "Could not delete.", "error");
    } finally {
      setBusy(false);
    }
  }

  /*
   * READ OFF THE LIVE BOX, as the detail modal does: the whole value of the
   * forecast is that it answers before the render, and an advisory that waited
   * for a save would arrive after the GPU was spent.
   */
  const advisory = styleBehaviourAdvisory(
    draft.styleTags.split(",").map((t) => t.trim()).filter(Boolean),
    draft.kind,
  );
  /* Both lists empty: the writer refuses it, so say so before the button is pressed. */
  const wordsMissing = !draft.tags.trim() && !draft.styleTags.trim();
  const drawing = Boolean(preview && !SETTLED.has(preview.phase));
  /* The render drawn just before the shown one, for Before / after. */
  const shownIndex = latestPreview ? remembered.indexOf(latestPreview) : -1;
  const before = sideBySide && shownIndex >= 0 ? remembered[shownIndex + 1] ?? null : null;
  /* A shipped example arrives with its picture and no remembered renders; show that picture rather than an empty frame. */
  const libraryPicture = current?.proof ?? null;
  const keepLine = editing
    ? dirty
      ? "Unsaved changes. Save changes keeps the new words and draws nothing; the pictures already drawn stay, and the library marks a proof that is older than its words."
      : "In your library. Use as the library proof chooses which render the library shows for it."
    : dirty
      ? "Save style puts it in your library without drawing anything. Render preview saves it too, then draws."
      : "Nothing to keep yet. Saved styles appear in your library below.";

  /*
   * THIS SCENE IN STYLES ALREADY KEPT: each style's newest render drawn on exactly the words in step 3, and a shipped
   * example's picture when its own scene is these words; four at most, never the style being edited. Read only, never
   * drawn: an empty stage shows them, so a new style has company to be judged beside before the GPU is spent.
   */
  const shownScene = sceneKey(subject);
  const sceneInLibrary = (styles ?? []).flatMap((entry): { entry: StyleLibraryEntry; asset: StyleAsset }[] => {
    if (entry.id === editing) return [];
    const drawn = entry.previews.find((preview) => sceneKey(preview.subject) === shownScene);
    if (drawn) return [{ entry, asset: drawn.ref }];
    const own = entry.proof ? styleOwnSubject(entry) : null;
    return entry.proof && own && sceneKey(own) === shownScene ? [{ entry, asset: entry.proof }] : [];
  }).slice(0, 4);
  /* The studio is lit by its own picture, as the studio home's hero is lit by its piece: the stage's, else this scene's. */
  const studioLight: StyleAsset | null = latestPreview?.ref ?? libraryPicture ?? sceneInLibrary[0]?.asset ?? null;
  /* The library's facts for the header: how many are kept, how many have been seen as a picture, how many move. */
  const seenCount = styles?.filter((entry) => entry.proof || entry.previews.length > 0).length ?? 0;
  const clipCount = styles?.filter((entry) => entry.demo).length ?? 0;

  return (
    <div className="space-y-8">
      {/*
        THE PAGE'S HEADER, in the Canvas Studio's language (components/canvas-studio.tsx): the crumb as an eyebrow, the
        title with its gradient word, one plain sentence, and the library's facts on the header's glass beside the jump
        to it.
      */}
      <header className="flex flex-wrap items-end justify-between gap-x-10 gap-y-5">
        <div className="min-w-0 flex-[1_1_22rem]">
          <p className="flex min-w-0 flex-wrap items-center gap-x-2 text-meta font-semibold uppercase tracking-[0.3em]">
            <Link href="/projects" className="focusable text-accent hover:underline">Projects</Link>
            <span aria-hidden className="text-muted/60">›</span>
            <span className="text-fg/70">Styles</span>
          </p>
          <h1 className={cn(PAGE_TITLE, "mt-2")}>
            Your <span className="bg-linear-to-r from-accent via-brand-violet to-brand-magenta bg-clip-text text-transparent">look</span> book
          </h1>
          <p className="mt-1 max-w-3xl text-sm leading-relaxed text-muted">
            A style is a look any film can reuse: a few words for what kind of picture it is, a few for how it is
            rendered. <span className="text-fg">Make one, see what it really does, and keep it if it earns its place.</span>
          </p>
        </div>
        <div className="zb-hdr-chip flex w-full min-w-0 flex-wrap items-center gap-x-5 gap-y-2 rounded-2xl py-1.5 pl-4 pr-1.5 sm:w-auto">
          {styles && styles.length > 0 && (
            <dl className="flex min-w-0 items-center gap-5">
              {([["Kept", styles.length], ["Seen rendered", seenCount], ["With a clip", clipCount]] as const).map(([label, value]) => (
                <div key={label} className="min-w-0">
                  <dt className="truncate text-3xs font-semibold uppercase tracking-[0.2em] text-muted">{label}</dt>
                  <dd className="font-mono text-sm tabular-nums text-fg">{value}</dd>
                </div>
              ))}
            </dl>
          )}
          <a href="#style-library" className="focusable ml-auto inline-flex shrink-0 items-center gap-2 rounded-xl bg-panel-2/70 px-3.5 py-2 text-sm font-semibold text-fg ring-1 ring-inset ring-line hover:text-accent hover:ring-accent/50">
            <Icon name="grid" size={15} className="shrink-0" />
            Your library{styles ? ` · ${styles.length}` : ""} <span aria-hidden>↓</span>
          </a>
        </div>
      </header>

      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-md border border-danger/40 bg-danger/5 px-3 py-2 text-meta leading-relaxed text-danger">
          {/* Surfaced verbatim: the writer's refusals name what to fix. */}
          <span className="min-w-0 flex-1 break-words">{error}</span>
          <button type="button" aria-label="Dismiss this message" className="focusable shrink-0 hover:text-fg" onClick={() => setError(null)}>✕</button>
        </div>
      )}

      {/*
        THE STUDIO. A DIV, NOT A SECTION: the Preview inside it is the section that is held in view, and a section
        around both would answer to "the section with the Preview heading" first and carry none of the held column's
        classes. Lit from behind by its own picture, drifting, on a layer that clips itself: overflow on the studio would
        make it the held column's scroll box, and the Preview would stop being held.
      */}
      <div id="style-studio" className={cn(PANEL_1, "relative isolate scroll-mt-(--sticky-top)")}>
        <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 overflow-hidden rounded-[inherit]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {studioLight && <img src={styleAssetUrl(studioLight)} alt="" className="zb-styles-drift absolute inset-0 h-full w-full object-cover opacity-30 blur-3xl saturate-150" />}
          <div className="zb-styles-glow absolute -left-1/4 -top-1/3 h-[110%] w-[60%] rounded-full bg-radial from-accent/20 to-transparent blur-3xl" />
          <div className="zb-styles-glow absolute -bottom-1/3 -right-1/4 h-[110%] w-[60%] rounded-full bg-radial from-brand-magenta/20 to-transparent blur-3xl [animation-delay:-9s]" />
          <div className="absolute inset-0 bg-linear-to-b from-bg/30 via-bg/55 to-bg/80 xl:bg-linear-to-r" />
        </div>

        <div className="grid items-start gap-8 p-4 sm:p-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] xl:gap-10">
          <section aria-labelledby="style-form-title" className="min-w-0 space-y-7">
            <div className="space-y-1.5">
              <p className={cn(KICKER, "flex items-center gap-2")}>
                <span aria-hidden className="zb-styles-pulse size-1.5 rounded-full bg-accent" />
                The studio
              </p>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <Heading as="h2" id="style-form-title">
                  {editing ? `Editing ${current?.name ?? "a style"}` : "New style"}
                </Heading>
                {dirty && <Badge tone={editing ? "warm" : "muted"}>{editing ? "unsaved changes" : "not saved yet"}</Badge>}
                {editing && (
                  <button
                    type="button"
                    className="focusable ml-auto text-meta text-muted underline hover:text-fg"
                    onClick={() => { setEditing(null); setDraft(EMPTY); setError(null); }}
                  >
                    start a new one instead
                  </button>
                )}
              </div>
              <p className="max-w-2xl text-sm leading-relaxed text-muted">
                The words on this side shape the picture on the stage. Nothing is drawn until you press Render preview.
              </p>
            </div>

            <Stage n={1} title="Name it" done={Boolean(draft.name.trim())}>
              {!editing && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-meta text-muted">Start from an example:</span>
                  {STARTING_POINTS.map((example) => (
                    <Button
                      key={example.name}
                      variant="chip"
                      size="xs"
                      selected={draft.name === example.name && draft.tags === example.tags && draft.styleTags === example.styleTags}
                      title={`${example.about} Fills the boxes below; nothing is saved or drawn.`}
                      onClick={() => startFrom(example)}
                    >
                      {example.name}
                    </Button>
                  ))}
                </div>
              )}
              <div className="grid gap-3 md:grid-cols-2">
                <div className="flex min-w-0 flex-col gap-1.5">
                  <FieldLabel
                    htmlFor="style-name"
                    help={(
                      <HelpTip label="the name">
                        What you will call this when you reach for it, up to 80 characters. Render does not
                        wait for one: an unnamed style is saved under its first tag, and you rename it when it
                        earns a name.
                      </HelpTip>
                    )}
                  >
                    Name
                  </FieldLabel>
                  <TextInput
                    id="style-name"
                    value={draft.name}
                    onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                    placeholder="Neon Street"
                  />
                </div>
                <div className="flex min-w-0 flex-col gap-1.5">
                  <FieldLabel
                    htmlFor="style-note"
                    help={<HelpTip label="the note">When is this the right choice? Your words, for later. A note is never put into a prompt.</HelpTip>}
                  >
                    Note
                  </FieldLabel>
                  <TextInput
                    id="style-note"
                    value={draft.note}
                    onChange={(e) => setDraft({ ...draft, note: e.target.value })}
                    placeholder="Night exteriors where the city should feel awake."
                  />
                </div>
              </div>
            </Stage>

            <Stage
              n={2}
              title="Describe how it looks"
              done={!wordsMissing}
              actions={(
                <>
                  {/*
                    THE BRAIN PROPOSES BOTH LISTS AT ONCE, because they are one
                    decision: the measurement says a FORMAT is what moves the picture
                    and a bare name is not, so a suggestion that filled only the
                    treatment would be proposing the unreliable half on its own.
                  */}
                  <SuggestButton
                    kind="style-tags"
                    getContext={() => ({
                      name: draft.name,
                      note: draft.note,
                      current: draft.tags,
                      currentStyle: draft.styleTags,
                      /*
                       * WHAT THE LIBRARY ALREADY HAS, so a proposal is not a duplicate.
                       * The library exists because a shared catalog makes every project
                       * rhyme; a suggester that re-proposes what is already in it would
                       * be building that catalog one accepted suggestion at a time.
                       */
                      avoid: (styles ?? []).map((entry) => entry.name).join(", "),
                    })}
                    onApply={(result: SuggestResult) => setDraft((current) => ({
                      ...current,
                      /* The name only when the producer has not chosen one. */
                      name: current.name.trim() ? current.name : (result.name ?? current.name),
                      tags: result.tags ?? current.tags,
                      styleTags: result.styleTags ?? current.styleTags,
                    }))}
                  />
                  <span className="text-2xs text-muted">Proposes both lists from the name and note.</span>
                </>
              )}
            >
              {/*
                THE AXIS, CHOSEN FIRST, because it changes where the words land. A shot
                entry composes into [Target] and a style entry into [Style], and the
                measured law of this library is that those two slots do completely
                different things -- the same word leading gives a vague stylisation and
                trailing gives the actual medium. Picking this after writing the words
                would mean writing them for the wrong slot.
              */}
              <div className="space-y-1.5">
                <div className="flex items-center gap-1.5">
                  <span className={SECTION_LABEL}>What kind of thing is this?</span>
                  <HelpTip label="what kind of thing this is">
                    <span className="block">{KIND_HINT[draft.kind]}</span>
                    <span className="mt-1.5 block text-muted">
                      Chosen first because it changes where the words land: a shot composes into the
                      framing line, [Target], and the other two into [Style]. The same word measurably
                      does different things in the two.
                    </span>
                  </HelpTip>
                </div>
                <Segmented
                  label="What kind of thing is this?"
                  size="sm"
                  value={draft.kind}
                  options={KIND_TABS.filter((tab) => tab.id !== "all").map((tab) => ({ id: tab.id as StyleKind, label: tab.label }))}
                  onChange={(kind) => setDraft({ ...draft, kind })}
                />
                <p className="text-meta leading-snug text-muted">{KIND_PLAIN[draft.kind]}</p>
              </div>

              <div className="grid gap-3 md:grid-cols-2">
                <div className="flex min-w-0 flex-col gap-1.5">
                  <FieldLabel
                    htmlFor="style-tags"
                    help={(
                      <HelpTip label="the tags">
                        Genre and medium, comma separated: Cyberpunk, Neon Noir, 3D Animated Feature. These
                        lead the prompt. Measured across 43 renders, format words like these are what reliably
                        move the picture, while a bare artist name alone came back as a plain photograph. Up to
                        24 items, each up to 60 characters. Paste a whole four-section prompt into either box
                        and it is split for you, subject included.
                      </HelpTip>
                    )}
                  >
                    Tags — what kind of picture
                  </FieldLabel>
                  <Textarea
                    id="style-tags"
                    rows={2}
                    value={draft.tags}
                    onChange={(e) => {
                      if (!absorbPastedPrompt(e.target.value)) {
                        setDraft({ ...draft, tags: e.target.value });
                      }
                    }}
                    placeholder="Cyberpunk, Neon Noir, Cinematic Photography"
                  />
                </div>
                <div className="flex min-w-0 flex-col gap-1.5">
                  <FieldLabel
                    htmlFor="style-treatment"
                    help={(
                      <HelpTip label="the style words">
                        Treatment, comma separated: what the light or the pigment does to the picture. These
                        close the prompt, the slot that carries the look. Each item up to 60 characters, and it
                        is per item rather than for the whole box. Paste a whole four-section prompt into either
                        box and it will be split for you. For a shot, both boxes go into the framing line instead.
                      </HelpTip>
                    )}
                  >
                    Style — how it is rendered
                  </FieldLabel>
                  <Textarea
                    id="style-treatment"
                    rows={2}
                    value={draft.styleTags}
                    onChange={(e) => {
                      if (!absorbPastedPrompt(e.target.value)) {
                        setDraft({ ...draft, styleTags: e.target.value });
                      }
                    }}
                    placeholder="saturated magenta and cyan neon, anamorphic flare, deep blacks"
                  />
                  {/*
                    THE FORECAST, LIVE, AND IT DOES NOT BLOCK ANYTHING. A treatment
                    naming a thing that could stand in the scene gets that thing built;
                    that is a real look, so this says which road the words are on and
                    leaves the choice. The detail modal has said it since 2026-09-01;
                    the form where the words are first written did not.
                  */}
                  {advisory && <Notice tone="warning" announce="polite">{advisory}</Notice>}
                </div>
              </div>
            </Stage>

            {/*
              THE SCENE. Its own stage after the style, because it is a different
              decision: the two tag lists are the STYLE and this is what the style
              is being tried on. Seeded from the reference subject every shipped
              proof used, so leaving it alone keeps a new style comparable with the
              library -- and editable, because the owner's first words on using this
              page were "I should be able to generate all types of worlds".
            */}
            <Stage
              n={3}
              title="Try it on a scene"
              done={Boolean(subject.design.trim())}
              last
              help={(
                <HelpTip label="the test scene">
                  The scene is not part of the style. It is what the style is tried on, sent with the render
                  and remembered beside the picture. The control scene is the rain-wet alley every shipped
                  proof was drawn on: keep it to compare two styles fairly. The others are the library&apos;s
                  showcase scenes. 3 concepts asks the local brain for three new worlds for this style, and ✦
                  Suggest for one; neither draws anything.
                </HelpTip>
              )}
              actions={(
                <>
                  <Button
                    size="sm"
                    variant="subtle"
                    disabled={conceptsBusy || busy}
                    onClick={() => void proposeConcepts()}
                  >
                    {conceptsBusy ? <Spinner /> : null} 3 concepts
                  </Button>
                  <SuggestButton
                    kind="style-subject"
                    getContext={() => ({
                      name: draft.name,
                      tags: draft.tags,
                      note: draft.note,
                      current: subject.design,
                    })}
                    onApply={(result: SuggestResult) => setSubject((current) => ({
                      target: result.target ?? current.target,
                      design: result.design ?? current.design,
                    }))}
                  />
                </>
              )}
            >
              <div role="group" aria-label="Scenes to try it on" className="flex flex-wrap items-center gap-1.5">
                {TRY_SCENES.map((scene) => (
                  <Button
                    key={scene.id}
                    variant="chip"
                    size="xs"
                    selected={subject.target.trim() === scene.target && subject.design.trim() === scene.design}
                    title={scene.design}
                    onClick={() => setSubject({ target: scene.target, design: scene.design })}
                  >
                    {scene.name}
                  </Button>
                ))}
              </div>
              <div className="grid gap-3 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
                <div className="flex min-w-0 flex-col gap-1.5">
                  <FieldLabel
                    htmlFor="style-framing"
                    help={<HelpTip label="the framing">How the camera sees it. Stated physically — &apos;waist-up, filling the frame&apos; is an instruction, &apos;close&apos; is not.</HelpTip>}
                  >
                    Framing
                  </FieldLabel>
                  <Textarea
                    id="style-framing"
                    rows={3}
                    value={subject.target}
                    onChange={(e) => setSubject({ ...subject, target: e.target.value })}
                  />
                </div>
                <div className="flex min-w-0 flex-col gap-1.5">
                  <FieldLabel
                    htmlFor="style-scene"
                    help={<HelpTip label="the scene">What is actually in frame, in prose. Change this to try a style on a different world.</HelpTip>}
                  >
                    Scene
                  </FieldLabel>
                  <Textarea
                    id="style-scene"
                    rows={3}
                    value={subject.design}
                    onChange={(e) => setSubject({ ...subject, design: e.target.value })}
                  />
                </div>
              </div>
              {concepts && (
                <div className="space-y-1.5">
                  <p className={SECTION_LABEL}>
                    Three worlds for this style — pick one to load it
                  </p>
                  <div className="grid gap-1.5 md:grid-cols-3">
                    {concepts.map((concept, index) => (
                      <button
                        key={concept.design}
                        type="button"
                        className={cn(CONTROL_SURFACE, "focusable space-y-1 p-2.5 text-left text-meta leading-relaxed text-muted hover:border-accent hover:text-fg")}
                        onClick={() => { setSubject(concept); setConcepts(null); }}
                      >
                        <span className="block text-2xs font-semibold uppercase tracking-[0.2em] text-accent">World {index + 1}</span>
                        <span className="block">{concept.design}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {!styleSubjectIsReference(subject) && (
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-2xs leading-relaxed text-warm">
                  <span>
                    Changing the scene also changes the comparison. Hold framing and scene
                    constant when comparing two styles.
                  </span>
                  <button
                    type="button"
                    className="focusable text-meta text-muted underline"
                    onClick={() => setSubject({ ...STYLE_REFERENCE_SUBJECT })}
                  >
                    back to the reference scene
                  </button>
                </div>
              )}
            </Stage>
          </section>

          {/*
            THE STAGE. Beside the words rather than under them, because the decision this page exists for is made by
            looking while editing: the 43 measured renders say a style that comes back photoreal did NOTHING, and that
            is only obvious with the picture and the tags in one view. The wider of the two columns, because the picture
            is the payoff. Held in view beside the words, and only as tall as what it holds: stretched to the words'
            height it was an empty box ~700px tall under the picture (2026-09-26 audit). Its section is named "Preview"
            for assistive tech; on screen the stage says what it is.
          */}
          <section aria-labelledby="style-preview-title" className={cn("min-w-0 space-y-6", STICKY_MEDIA)}>
            <Heading as="h2" id="style-preview-title" className="sr-only">Preview</Heading>

            <Stage
              n={4}
              title="See it"
              done={Boolean(latestPreview)}
              flush
              help={(
                <HelpTip label="rendering a preview">
                  Render preview draws one 1344 × 768 still of this style on the scene from step 3, through the
                  ordinary receipted style-preview lane, at the seed every shipped proof used, so a new style is
                  comparable with the library rather than only with itself. A style has to be stored to keep
                  its pictures, so Render saves first when it needs to. Every render is kept; none replaces
                  another.
                </HelpTip>
              )}
              actions={(current || drawing) ? (
                <>
                  {current && <span className="min-w-0 truncate text-meta text-muted">{current.name}</span>}
                  {drawing && <Badge tone="accent">{preview?.phase}</Badge>}
                </>
              ) : undefined}
            >
              {/*
                THE SAME PROGRESS PANEL THE SHOT CARDS USE, rather than a spinner and
                a sentence. It reads ComfyUI's own event stream: sampler progress, the
                node running, GPU and VRAM, elapsed. A render that shows nothing but
                "Drawing..." is indistinguishable from a render that is stuck, which
                is the whole reason that panel exists.

                CONDITIONALLY RENDERED, not `hidden`. A `display: grid` class beats the
                user-agent's `[hidden] { display: none }` on specificity, so the
                attribute would have left both the progress panel and the empty frame
                on screen at once -- a layout bug that looks like a rendering bug.

                AN EMPTY STAGE IS THE SCENE (2026-11-17), never a dashed box: how styles
                already kept drew these words, else the words themselves.
              */}
              {drawing
                ? <RenderProgress label={`Rendering ${current?.name ?? "preview"}`} aspect={1344 / 768} />
                : latestPreview && before
                  ? (
                    <div className="grid grid-cols-2 gap-3">
                      {[{ label: "Before", shot: before }, { label: "After", shot: latestPreview }].map(({ label, shot }) => (
                        <figure key={shot.runId} className="min-w-0 space-y-1.5">
                          <div className={STAGE_FRAME}>
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              data-zoom
                              src={styleAssetUrl(shot.ref)}
                              alt={`${current?.name ?? "Style"} · ${label.toLowerCase()} · seed ${shot.seed}`}
                              className="zb-styles-reveal absolute inset-0 h-full w-full cursor-zoom-in object-cover"
                            />
                          </div>
                          <figcaption className="truncate text-2xs text-muted">
                            <span className="font-semibold text-fg/80">{label}</span> · {styleSubjectName(shot.subject)} · seed {shot.seed}
                          </figcaption>
                        </figure>
                      ))}
                    </div>
                  )
                  : latestPreview
                    ? (
                      <figure className="relative">
                        <div className={STAGE_FRAME}>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            key={latestPreview.runId}
                            data-zoom
                            src={styleAssetUrl(latestPreview.ref)}
                            alt={`${current?.name ?? "Style"} · seed ${latestPreview.seed}`}
                            className="zb-styles-reveal absolute inset-0 h-full w-full cursor-zoom-in object-cover"
                          />
                          <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-1/3 bg-linear-to-t from-bg/85 to-transparent" />
                        </div>
                        <figcaption className="pointer-events-none absolute inset-x-3 bottom-3 flex flex-wrap items-center gap-1.5 sm:inset-x-4 sm:bottom-4">
                          <span className={CANVAS_GLASS_CHIP}>{styleSubjectName(latestPreview.subject)} · seed {latestPreview.seed} · {new Date(latestPreview.createdAt).toLocaleString()}</span>
                          {currentProofRunIds.has(latestPreview.runId) && (
                            <span className={cn(CANVAS_GLASS_CHIP, "text-good")}><span aria-hidden className="size-1.5 rounded-full bg-good" /> the library shows this one</span>
                          )}
                        </figcaption>
                      </figure>
                    )
                    : libraryPicture
                      ? (
                        <figure className="relative">
                          <div className={STAGE_FRAME}>
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              data-zoom
                              src={styleAssetUrl(libraryPicture)}
                              alt={`${current?.name ?? "Style"} · the library's picture`}
                              className="zb-styles-reveal absolute inset-0 h-full w-full cursor-zoom-in object-cover"
                            />
                            <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-1/3 bg-linear-to-t from-bg/85 to-transparent" />
                          </div>
                          <figcaption className="pointer-events-none absolute inset-x-3 bottom-3 flex flex-wrap gap-1.5 sm:inset-x-4 sm:bottom-4">
                            <span className={CANVAS_GLASS_CHIP}>The picture the library shows. Render preview draws a new one beside it.</span>
                          </figcaption>
                        </figure>
                      )
                      : <SceneStage subject={subject} pictures={sceneInLibrary} />}

              {preview?.error && <Notice tone="error">{preview.error}</Notice>}

              {/* THE ONE PRESS THAT SPENDS THE GPU, and it says so beside itself: one still, on the GPU, about eight seconds warm. */}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <Button
                  size="md"
                  variant="primary"
                  onClick={() => void render()}
                  disabled={rendering || busy || !composed.trim() || wordsMissing}
                >
                  {rendering ? <Spinner /> : null} Render preview
                </Button>
                <span className={cn(PILL, "inline-flex shrink-0 items-center gap-1.5 px-2.5 py-1 text-2xs font-semibold text-fg/85")}>
                  <span aria-hidden className="size-1.5 rounded-full bg-warm" /> GPU · one still
                </span>
                <span className="min-w-0 flex-1 basis-60 text-meta leading-snug text-muted">
                  {composed.trim()
                    ? wordsMissing
                      ? "Write a few words in step 2 first: a style with no tags is refused, because it would draw the plain photographic default."
                      : "About 8 s once the model is loaded. Saves the style first if it is new or changed."
                    : "Add a tag — an empty style composes to nothing and returns the photoreal default."}
                </span>
              </div>

              {heavy && (
                /*
                 * Shown, never enforced. The lane's own 409 is what actually protects
                 * the machine; this is so a producer knows BEFORE they press the button
                 * that they are about to queue behind a clip render, rather than
                 * wondering why a 7-second preview took four minutes.
                 */
                <Notice
                  tone="warning"
                  title={(
                    <span className="flex items-center gap-1.5">
                      Heavy work running
                      <HelpTip label="why a preview waits">
                        If that job is a CLIP the two use different models: 25.5 GiB against 14.5 on a 32 GiB
                        card, so they cannot both be resident and the box pays a full unload and reload each
                        way. Measured on this rig: 8s warm against minutes cold.
                      </HelpTip>
                    </span>
                  )}
                >
                  {heavy}. A preview queues behind it. Worth waiting.
                </Notice>
              )}

              <details className="group/prompt">
                <summary className="focusable inline-flex cursor-pointer list-none items-center gap-1.5 text-meta text-muted hover:text-fg [&::-webkit-details-marker]:hidden">
                  <span aria-hidden className="transition-transform group-open/prompt:rotate-90">▸</span>
                  Exactly what Render sends
                </summary>
                <div className="mt-2 space-y-2">
                  {/*
                    The composed prompt, verbatim, from the SAME composer the store and
                    any render lane use. Not a preview built here out of template
                    literals -- that would be a second composer, and a prompt shown that
                    differs by one clause from the prompt sent is exactly how a proof
                    ends up being a picture of something else. Folded because it is the
                    advanced reader's, never because it is secret: these are the
                    producer's own words in their four slots.
                  */}
                  <pre className={cn(WELL, "overflow-x-auto whitespace-pre-wrap px-3 py-2 text-meta leading-relaxed text-muted")}>
                    {composed}
                  </pre>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      className={buttonClass("subtle", "xs")}
                      onClick={() => {
                        void navigator.clipboard?.writeText(composed);
                        toast("Composed prompt copied.", "success");
                      }}
                    >
                      Copy prompt
                    </button>
                    <span className="text-2xs text-muted">Your words in the prompt&apos;s four slots; Render adds none.</span>
                  </div>
                </div>
              </details>
            </Stage>

            {/* Its two presses sit on its own title line, so the stage and everything under it fit the held column. */}
            <Stage
              n={5}
              title="Keep it"
              done={Boolean(editing) && !dirty}
              last
              actions={(
                <>
                  <Button size="sm" onClick={() => void save()} disabled={busy || !dirty}>
                    {busy ? <Spinner /> : null} {editing ? "Save changes" : "Save style"}
                  </Button>
                  {latestPreview && current && (
                    <Button
                      size="sm"
                      variant="subtle"
                      disabled={busy}
                      onClick={() => void promote(current, latestPreview)}
                    >
                      Use as the library proof
                    </Button>
                  )}
                </>
              )}
            >
              <p className="text-meta leading-snug text-muted">{keepLine}</p>
              {/*
                EVERY RENDER THIS STYLE HAS MADE, kept whether or not it was chosen.
                The owner asked for exactly this: the GPU time is the expensive part,
                and a variant passed over at 9pm is one you may want at 10. In Keep
                it rather than under the picture, because choosing among them is what
                Use as the library proof does. A strip of film since 2026-11-17: its
                frames run sideways and the strip carries its perforations.
              */}
              {remembered.length > 0 && (
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className={SECTION_LABEL}>
                      Every render of this style <span className="tabular-nums text-muted/70">({remembered.length})</span>
                    </p>
                    <HelpTip label="every render of this style">
                      Pick one to show it on the stage; Use as the library proof makes it the picture the library shows,
                      marked green. ✕ forgets a render and the file stays on disk.
                    </HelpTip>
                    {remembered.length > 1 && (
                      <Button
                        variant="chip"
                        size="xs"
                        className="ml-auto"
                        selected={sideBySide}
                        disabled={!sideBySide && shownIndex >= remembered.length - 1}
                        title="Show the render drawn before the shown one beside it. Nothing is drawn."
                        onClick={() => setSideBySide((on) => !on)}
                      >
                        Before / after
                      </Button>
                    )}
                  </div>
                  <div className="zb-home-sprockets overflow-hidden rounded-lg bg-bg/80 px-2 py-2.5">
                    <div className="scroll-fade-x flex gap-1.5">
                      {remembered.map((entry) => {
                        const isProof = currentProofRunIds.has(entry.runId);
                        return (
                        <div key={entry.runId} className="relative w-24 shrink-0">
                          <button
                            type="button"
                            title={
                              `seed ${entry.seed} · ${new Date(entry.createdAt).toLocaleString()}`
                              + `\n${styleSubjectName(entry.subject)}`
                              + (isProof ? "\nThis is the picture the library shows." : "")
                            }
                            className={`focusable block w-full overflow-hidden rounded-[3px] ring-inset ${
                              isProof
                                ? "ring-2 ring-good"
                                : entry.runId === latestPreview?.runId ? "ring-2 ring-accent" : "ring-1 ring-white/10"
                            }`}
                            onClick={() => setShownRunId(entry.runId)}
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              data-zoom
                              src={styleAssetUrl(entry.ref)}
                              alt={`${current?.name ?? "Style"} · seed ${entry.seed} · ${styleSubjectName(entry.subject)}`}
                              className="aspect-[1344/768] w-full object-cover"
                            />
                          </button>
                          {/*
                            WHICH ONE THE LIBRARY SHOWS, marked on the picture itself.
                            Four thumbnails with no marker is four candidates and no
                            answer, and the owner asked the right question of it: which
                            of these is the default? Compared by REF, because the proof
                            stores the picture rather than the Run that made it.
                          */}
                          {isProof && (
                            <span className="pointer-events-none absolute left-1 top-1 rounded bg-good/85 px-1 text-3xs font-semibold text-black">
                              shown
                            </span>
                          )}
                          {/*
                            Deleting the proof is refused by the route, so the button is
                            disabled here and says why -- a producer should not have to
                            press a thing to learn it is not allowed.
                          */}
                          <button
                            type="button"
                            aria-label={`Forget the render from ${new Date(entry.createdAt).toLocaleString()}`}
                            title={
                              isProof
                                ? "This is the picture the library shows. Choose another as the proof first."
                                : "Forget this render. The file stays on disk."
                            }
                            disabled={busy || isProof}
                            onClick={() => void forgetRender(entry.runId)}
                            className="focusable absolute right-1 top-1 rounded bg-black/70 px-1 text-2xs leading-4 text-fg disabled:opacity-30"
                          >
                            ✕
                          </button>
                        </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </Stage>
          </section>
        </div>
      </div>

      {(() => {
        const entry = styles?.find((candidate) => candidate.id === demoReviewId);
        const state = demoReviewId ? demoStates[demoReviewId] : null;
        return entry && state ? <StyleDemoReviewPanel key={entry.id} entry={entry} state={state} onClose={() => setDemoReviewId(null)} onGenerate={(review) => generateDemo(entry, review)} /> : null;
      })()}

      {(() => {
        const open = styles?.find((entry) => entry.id === openId) ?? null;
        if (!open) return null;
        return (
          <StyleDetail
            entry={open}
            /* The library in the order the grid SHOWS it, so ← → walk what the eye
               just saw: with a kind or a search applied that is the filtered list.
               All of it when the open style is not in that list, so the arrows
               never start from nowhere. */
            available={visibleStyles?.some((entry) => entry.id === open.id) ? visibleStyles : styles ?? []}
            busy={busy}
            inFlight={inFlight[open.id] ?? null}
            demoRun={demoStates[open.id]?.run ?? null}
            onUseDemo={() => void attachDemo(open)}
            onNavigate={(next) => setOpenId(next.id)}
            onClose={() => setOpenId(null)}
            onRender={(entry) => void renderFromCard(entry)}
            onAnimate={(entry) => void animate(entry)}
            onAdoptProof={(entry) => {
              const newest = entry.previews[0];
              if (newest) void promote(entry, newest);
            }}
            onSave={async (entry, next) => {
              /*
               * Saved through the SAME writer the authoring form uses, so the
               * per-tag limits and the tagless refusal apply identically. A
               * second write path for the same fields is how one surface ends
               * up accepting what the other rejects.
               */
              try {
                await updateStyle(entry.id, { ...draftOf(entry), ...next });
                await reload();
                toast("Style updated.", "success");
              } catch (cause) {
                setError(cause instanceof Error ? cause.message : "Could not save the style.");
              }
            }}
            onEdit={(entry) => {
              editStyle(entry);
              setOpenId(null);
            }}
          />
        );
      })()}

      {/*
        THE LOOK BOOK. Every style kept, as a poster: its own picture with its name over it, its tags as chips, and a
        calm line saying whether it has been seen rendered. The facts the cards always carried (the kind, a shipped
        example, a stale proof, an overlay or a device, how many renders, which scene) are all still here, said in that
        line or as a chip where they warn.
      */}
      <section id="style-library" aria-labelledby="style-library-title" className="scroll-mt-(--sticky-top) space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
          <div className="min-w-0 flex-[1_1_26rem]">
            <p className={KICKER}>The look book</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Heading as="h2" id="style-library-title">Your library</Heading>
              <Badge tone="muted">{styles?.length ?? 0}</Badge>
              {/*
                WHERE A STYLE IS USED, said rather than listed. A board stores the
                WORDS and resolves no id (#57), so there is no link back from a
                project to read cheaply, and a list built by reading every project
                would be a second, partial answer.
              */}
              <HelpTip label="how a style reaches a project">
                A project never links to a style: it copies the style&apos;s words. A project&apos;s style step
                shows this library as cards, and choosing one writes its tags into the board&apos;s look; a
                board&apos;s style editor offers “From your style library”; a Director pitch can name one of
                your styles; and the Lab&apos;s Image tab can start from one (Style × scene). Because the
                words are copied, editing or deleting a style here never changes what a board already
                renders, and this page cannot list where a style was used.
              </HelpTip>
            </div>
            <p className="mt-1 max-w-[90ch] text-sm leading-relaxed text-muted">
              Every style you keep, with the render that earned it. Open one to judge it large, render it again or
              animate it; Edit puts its words back in the studio above.
            </p>
          </div>
          {styles && styles.length > 0 && (
            <div className="flex w-full min-w-0 flex-wrap items-center gap-2 xl:w-auto xl:justify-end">
              {/*
                THE TWO AXES, as three tabs. #81: "users might want cartoon level if
                this was a 3d animated cartoon but with an artist style as influence".
                Format and influence are separate choices and a flat list cannot
                express them -- and a shot is a third thing again, composing into
                [Target] rather than [Style].

                Counts are shown because an empty axis is worth seeing: the point of
                the split is that a producer can tell how much of each they have. On
                the header's glass since 2026-11-17, lit as the Canvas Studio's tabs are.
              */}
              <div role="group" aria-label="Show one kind of style" className="zb-hdr-chip grid w-full min-w-0 grid-cols-2 gap-1 rounded-2xl p-1 sm:flex sm:w-auto">
                {KIND_TABS.map((tab) => {
                  const count = styles.filter((e) => (tab.id === "all" ? true : e.kind === tab.id)).length;
                  const on = kindFilter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setKindFilter(tab.id)}
                      className={cn(
                        "focusable flex min-w-0 items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold sm:whitespace-nowrap",
                        optionTone(on),
                        on && "shadow-[inset_0_0_0_1px_color-mix(in_oklab,var(--color-accent)_40%,transparent),0_0_24px_-8px_var(--color-accent)]",
                      )}
                    >
                      {tab.label} <span className={cn("shrink-0 font-mono text-2xs tabular-nums", on ? "text-accent/80" : "text-muted/70")}>{count}</span>
                    </button>
                  );
                })}
              </div>
              <CanvasSearch className="sm:w-72">
                <TextInput
                  type="search"
                  aria-label="Find a style"
                  placeholder="Find by name, tag or note"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  className="h-9 pl-9 text-sm"
                />
              </CanvasSearch>
            </div>
          )}
        </div>

        {pollError && (
          <p className="flex items-start gap-2 rounded border border-danger/40 bg-danger/5 px-2 py-1 text-meta text-danger">
            <span className="flex-1">{pollError}</span>
            <button type="button" className="focusable hover:text-fg" onClick={clearError}>✕</button>
          </p>
        )}
        {styles === null && (
          <div role="status" aria-label="Loading your library" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
            {[0, 1, 2, 3].map((at) => <div key={at} aria-hidden className="aspect-video animate-pulse rounded-lg bg-panel-2/60 motion-reduce:animate-none" />)}
            <span className="sr-only">Loading…</span>
          </div>
        )}
        {styles?.length === 0 && (
          <div className={cn(PANEL_1, "relative isolate overflow-hidden px-6 py-12 text-center sm:py-16")}>
            <div aria-hidden className="pointer-events-none absolute inset-0 -z-10">
              <div className="zb-styles-glow absolute -left-1/4 -top-1/2 h-[140%] w-[70%] rounded-full bg-radial from-accent/25 to-transparent blur-3xl" />
              <div className="zb-styles-glow absolute -bottom-1/2 -right-1/4 h-[140%] w-[60%] rounded-full bg-radial from-brand-magenta/20 to-transparent blur-3xl [animation-delay:-9s]" />
            </div>
            <p className={KICKER}>Nothing saved yet</p>
            <p className="mx-auto mt-3 max-w-2xl text-balance text-2xl font-semibold leading-tight tracking-tight text-fg sm:text-3xl">
              Your look book fills as you keep styles.
            </p>
            <p className="mx-auto mt-3 max-w-xl text-sm leading-relaxed text-muted">
              Make one above, or start from an example. A style with no picture beside it is a guess — the whole
              reason this library stores the render that earned an entry is that a confident-sounding name
              measured, alone, as producing nothing at all.
            </p>
          </div>
        )}
        {styles && styles.length > 0 && visibleStyles?.length === 0 && (
          <p className="text-sm text-muted">
            No style here matches{needle ? ` “${query.trim()}”` : " this kind"}.
          </p>
        )}

        <AlignedCards as="ul" wrap rows={STYLE_CARD_ROWS.length} from="sm" className="gap-x-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {visibleStyles?.map((entry, index) => {
            /*
             * THE PROOF, OR THE NEWEST RENDER IF THERE IS NO PROOF YET.
             *
             * This read `entry.proof` alone, so a style that HAD been rendered
             * still showed "Nothing has been rendered in this style" -- the
             * owner rendered one and watched the card keep saying it did not
             * exist. A proof is a CHOSEN render, and choosing is a separate
             * later act; until then the newest render is the honest thing to
             * show, labelled as what it is rather than posing as a proof.
             */
            const newest = entry.previews[0] ?? null;
            const shown = entry.proof ?? newest?.ref ?? null;
            /*
             * The same style on different scenes. Empty below two distinct
             * subjects, because a strip of one scene three times claims range
             * the style has not been shown to have.
             */
            const range = styleRangeRenders(entry);
            /* The poster's name sits over its picture; over a playing clip it steps below, clear of the controls. */
            const playing = Boolean(entry.demo && videoTab[entry.id]);
            const newestScene = newest ? styleSubjectName(newest.subject) : null;
            /* A showcase scene is named; the control scene goes unsaid, and a custom one warns below. */
            const showcaseScene = newest && !styleSubjectIsReference(newest.subject) && newestScene !== "a custom scene" ? newestScene : null;
            /*
             * SEEN RENDERED, said calmly, one dot and a few words. A proof taken before the tags were edited is a
             * picture of a DIFFERENT style; an UNCHOSEN render is not a proof and must not look like one (the
             * library's whole claim is that a picture beside an entry is evidence somebody looked and kept it).
             */
            const seen = inFlight[entry.id] === "preview"
              ? { dot: "zb-styles-pulse bg-accent", words: "being drawn now" }
              : entry.proofStale
                ? { dot: "bg-warm", words: "proof is older than these tags" }
                : entry.proof
                  ? { dot: "bg-good shadow-[0_0_8px_var(--color-good)]", words: "seen rendered" }
                  : newest
                    ? { dot: "bg-accent", words: "latest render, not chosen" }
                    : { dot: "ring-1 ring-inset ring-muted", words: "not seen rendered yet" };
            return (
            <AlignedCard
              key={entry.id}
              as="li"
              from="sm"
              flush
              level={2}
              style={{ animationDelay: `${Math.min(index, 8) * 60}ms` }}
              className="zb-styles-rise zb-styles-poster hover:border-accent/50 hover:shadow-[0_30px_60px_-36px_var(--color-accent)]"
            >
              {/*
                DESIGN / VIDEO. A still says what a style renders; only a clip
                says what it DOES over sixteen seconds -- whether grain crawls,
                whether linework boils, whether a flat graphic survives a camera
                move. Those decide whether a style holds up, and none of them
                are visible in one frame. The tab only appears once there is a
                clip, so it never offers an empty room.
              */}
              {/* Design or Video floats over the picture's corner, so a card with a clip keeps its picture on the same
                  line as a card without one. */}
              <CardRow from="sm" flush name="media" className="relative overflow-hidden rounded-t-lg bg-bg">
              {/* The row's height, in flow: every picture is laid over it, and a row holding only absolutely placed
                  children would give its track on the cards' shared grid no height of its own. */}
              <div aria-hidden className="aspect-video w-full" />
              {entry.demo ? (
                <div className="absolute left-2 top-2 z-10 rounded-lg bg-bg/70 ring-1 ring-inset ring-white/10 backdrop-blur-md">
                  <Segmented semantics="tabs" label={`${entry.name}: design or video`} value={videoTab[entry.id] === true ? "video" : "design"}
                    onChange={(id) => setVideoTab((current) => ({ ...current, [entry.id]: id === "video" }))}
                    options={[{ id: "design", label: "Design" }, { id: "video", label: "Video" }]} />
                </div>
              ) : null}
              {entry.demo && !playing && (
                <span className={cn(CANVAS_GLASS_CHIP, "pointer-events-none absolute right-2 top-2 z-10 text-good")}>
                  <span aria-hidden className="size-1.5 rounded-full bg-good" /> {entry.demo.seconds}s clip
                </span>
              )}
              {entry.demo && videoTab[entry.id]
                ? (
                  <video
                    src={styleAssetUrl(entry.demo.ref)}
                    className="absolute inset-0 h-full w-full bg-black"
                    controls
                    loop
                    playsInline
                    preload="metadata"
                  />
                )
                : shown
                ? (
                  <>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={styleAssetUrl(shown)}
                      onClick={() => setOpenId(entry.id)}
                      alt={`${entry.name} ${entry.proof ? "proof" : "latest render"}`}
                      loading="lazy"
                      className="zb-styles-zoom absolute inset-0 h-full w-full cursor-pointer bg-black object-cover"
                    />
                  </>
                )
                : (
                  <div className="absolute inset-0 overflow-hidden">
                    <div aria-hidden className="absolute -left-1/4 -top-1/3 h-[130%] w-[75%] rounded-full bg-radial from-accent/30 to-transparent blur-2xl" />
                    <div aria-hidden className="absolute -bottom-1/3 -right-1/4 h-[130%] w-[70%] rounded-full bg-radial from-brand-violet/30 to-transparent blur-2xl" />
                    <div className="relative space-y-1 p-3.5 pt-4">
                      <p className={KICKER}>Not drawn yet</p>
                      <p className="text-meta leading-relaxed text-fg/75">Nothing rendered yet. Press Render below to see what it does.</p>
                    </div>
                  </div>
                )}
              {!playing && <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-3/5 bg-linear-to-t from-bg via-bg/55 to-transparent" />}
              </CardRow>
              <CardRow from="sm" flush name="title" className={cn("relative space-y-1.5 px-3.5", playing ? "pt-3" : "-mt-12")}>
                  <p className="text-lg font-semibold leading-tight tracking-tight text-fg [text-shadow:0_2px_14px_rgb(0_0_0/0.85)]">{entry.name}</p>
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-meta text-fg/80">
                    <span className="inline-flex items-center gap-1.5">
                      <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", seen.dot)} />
                      {seen.words}
                    </span>
                    {entry.previews.length > 1 && <><span aria-hidden className="text-muted/60">·</span><span className="tabular-nums">{entry.previews.length} renders</span></>}
                    {showcaseScene && <><span aria-hidden className="text-muted/60">·</span><span>{showcaseScene}</span></>}
                  </p>
                  {/* Which axis, said only while every axis is shown: under a kind filter it would repeat the filter on every card.
                      "Shipped example", not "seed": on a page about renders, "seed" reads as the random seed. */}
                  <p className="flex flex-wrap items-center gap-1.5 text-2xs font-semibold uppercase tracking-[0.2em] text-muted">
                    {kindFilter === "all" && <span>{KIND_SHORT[entry.kind]}</span>}
                    {kindFilter === "all" && entry.builtin && <span aria-hidden className="text-muted/60">·</span>}
                    {entry.builtin && <span>example</span>}
                  </p>
                  {/*
                    WHAT IT ACTUALLY DOES, because "style" covers four different
                    things and only one of them is a treatment. An OVERLAY keeps
                    the photograph and draws conventions on it -- interface
                    panels, glitch bars, a burned-in timecode. Useful, and a
                    producer who expected gouache and got a photo with panels on
                    it was misled by the word, not by the render.
                  */}
                  {(entry.behaviour === "overlay" || entry.behaviour === "device" || newestScene === "a custom scene") && (
                    <div className="flex flex-wrap gap-1.5">
                      {entry.behaviour === "overlay" && (
                        <span title="Keeps the photograph and draws conventions on top of it">
                          <Badge tone="warm">overlay, not a treatment</Badge>
                        </span>
                      )}
                      {entry.behaviour === "device" && (
                        <span title="Puts the scene on a screen inside the frame">
                          <Badge tone="warm">puts a device in the shot</Badge>
                        </span>
                      )}
                      {newestScene === "a custom scene" && <Badge tone="warm">drawn on a custom scene</Badge>}
                    </div>
                  )}
              </CardRow>
              <CardRow from="sm" flush name="tags" className="flex flex-wrap content-start items-start gap-1 px-3.5 pt-2.5 empty:p-0">
                {entry.tags.map((tag, at) => (
                  <span key={`${at}:${tag}`} className={cn(PILL, "max-w-full truncate px-2 py-0.5 text-2xs font-medium text-fg/85")}>{tag}</span>
                ))}
              </CardRow>
              <CardRow from="sm" flush name="style-tags" className="px-3.5 pt-2 text-2xs leading-relaxed text-muted empty:p-0">{entry.styleTags.length > 0 ? entry.styleTags.join(" · ") : null}</CardRow>
              <CardRow from="sm" flush name="note" className="px-3.5 pt-2 text-meta leading-relaxed text-fg/80 empty:p-0">{entry.note ? entry.note : null}</CardRow>
              <CardRow from="sm" flush name="clip" className="px-3.5 empty:p-0 [&:not(:empty)]:pt-2"><StyleDemoRunStatus run={demoStates[entry.id]?.run ?? null} busy={busy} onAdopt={() => void attachDemo(entry)} /></CardRow>
              <CardRow from="sm" flush name="range" className="px-3.5 empty:p-0">
                {range.length >= 2 ? (
                  <div className="space-y-1 pt-2">
                    <p className="text-2xs text-muted">
                      The same style, {range.length} different subjects — this is a treatment,
                      not one picture.
                    </p>
                    <div className="flex gap-1">
                      {range.map((preview) => (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img
                          key={preview.runId}
                          data-zoom
                          src={styleAssetUrl(preview.ref)}
                          alt={`${entry.name} · ${styleSubjectName(preview.subject)}`}
                          loading="lazy"
                          className="aspect-video w-1/3 cursor-zoom-in rounded-[3px] bg-black object-cover ring-1 ring-inset ring-white/10"
                        />
                      ))}
                    </div>
                  </div>
                ) : null}
              </CardRow>
              {/* THE ACTIONS ROW, ONE LINE ON EVERY CARD (2026-09-27): it sat at a different height on each card of a row
                  (Open at y 44, 27 and 61) and carried seven equal buttons, Delete among them. It is the card's last
                  row on the grid now, so the three rows of a line share one baseline; Open and the render lead, and
                  the rest open from More. */}
              <CardRow from="sm" flush name="actions" className="mt-3 flex items-center gap-1.5 border-t border-line/50 px-3 py-2.5">
                  <Button
                    size="xs"
                    variant="subtle"
                    onClick={() => setOpenId(entry.id)}
                  >
                    Open
                  </Button>
                  {/*
                    RENDER LIVES ON THE CARD NOW. It used to require opening the
                    style in the editor above, which is three clicks to say
                    "draw this one" -- and the editor is for AUTHORING, while a
                    library is for working through a shelf. The label says which
                    of the two things it will do, because "Render" on a card that
                    already has a picture is ambiguous about whether it replaces
                    or adds.
                  */}
                  {/*
                    THE TITLE SAYS WHICH SCENE. It said "the reference scene", and a
                    card's render sends no scene at all: the lane draws the style on
                    the scene its proof was drawn on, else its newest render's, else
                    its own showcase scene (`styleOwnSubject`, then
                    `resolveStyleSubjectFor`). Only the form's Render sends the
                    form's scene.
                  */}
                  <Button
                    size="xs"
                    variant="subtle"
                    title={
                      entry.previews.length === 0
                        ? "GPU work: draws this style on its own scene (its library picture's, else its showcase scene). About eight seconds."
                        : "Draw it again at the same seed and scene. The earlier renders are kept."
                    }
                    disabled={busy || Boolean(inFlight[entry.id])}
                    onClick={() => void renderFromCard(entry)}
                  >
                    {inFlight[entry.id] === "preview"
                      ? "Drawing…"
                      : entry.previews.length === 0 ? "Render" : "Re-render"}
                  </Button>
                  {/*
                    EDIT IS ON THE CARD, beside Open: "openable, editable and
                    deletable" is what a library card is for, and Edit was behind
                    More. It loads the words into the studio at the top of the page
                    and goes there; Delete stays in More, away from a stray click.
                  */}
                  <Button
                    size="xs"
                    variant="ghost"
                    title="Put its words back in the studio above to change them. Writes nothing until you save."
                    onClick={() => editStyle(entry)}
                  >
                    Edit
                  </Button>
                  <OverflowMenu className="ml-auto">
                  {/*
                    ANIMATE IS A HEAVY GPU ACTION and says so. It queues a real
                    clip through the ordinary shot lane -- minutes, not the
                    eight seconds a still takes -- and the label carries that
                    rather than leaving a producer to discover it by waiting.
                  */}
                  <MenuItem
                    title={
                      entry.previews.length === 0 && !entry.proof
                        ? "Render a still first — a demo animates the style's own picture."
                        : "Review the opening image and exact motion before rendering a 16s I2V clip."
                    }
                    /* A shipped example animates from what it came with: the gate
                       is "has a start frame at all", not "has been re-rendered". */
                    disabled={
                      busy || Boolean(inFlight[entry.id])
                      || (entry.previews.length === 0 && !entry.proof)
                    }
                    onClick={() => void animate(entry)}
                  >
                    {inFlight[entry.id] === "demo"
                      ? "Animating…"
                      : entry.demo ? "Re-animate" : "Animate"}
                  </MenuItem>
                  <MenuItem
                    title={
                      "Renders this style on two more scenes, so the card shows it as a "
                      + "treatment rather than as one picture. Two stills, seconds each, "
                      + "and the newest one becomes what the card shows."
                    }
                    disabled={busy || ranging[entry.id] || entry.previews.length === 0}
                    onClick={() => void showRange(entry)}
                  >
                    {/*
                      THE LABEL NAMES THE SPEND. It read "Show its range", which
                      is a viewing verb for a control that queues TWO renders and
                      then changes the picture on the card. The owner pressed it
                      to find out what it was, got two renders they had not asked
                      for, and watched the image switch underneath them. A title
                      attribute explained all of that and a title attribute is
                      invisible until you hover and wait.
                    */}
                    {ranging[entry.id] ? "Drawing…" : "Draw 2 more scenes"}
                  </MenuItem>
                  {/*
                    A style whose clip is of the wrong thing should be able to
                    lose the clip without losing the style. Only offered when
                    there IS one, so the row does not carry a dead control.
                  */}
                  {entry.demo && (
                    <MenuItem
                      title="Remove this style's clip. The mp4 stays on disk."
                      onClick={() => void forgetDemo(entry)}
                      disabled={busy}
                    >
                      Remove clip
                    </MenuItem>
                  )}
                  <MenuItem
                    tone="danger"
                    onClick={() => void remove(entry)}
                    disabled={busy}
                  >
                    Delete
                  </MenuItem>
                  </OverflowMenu>
              </CardRow>
            </AlignedCard>
            );
          })}
        </AlignedCards>
      </section>
    </div>
  );
}

/**
 * AN EMPTY STAGE IS THE SCENE, never a dashed box (2026-11-17). Where styles already kept were drawn on exactly these
 * words, it shows how they drew it, each named, so a new style has company to be judged beside; where none were, it
 * shows the scene's own words large, on the studio's light. Nothing here draws or sends: Render preview is still the
 * only press that spends the GPU.
 */
function SceneStage({ subject, pictures }: {
  subject: StylePreviewSubject;
  pictures: readonly { entry: StyleLibraryEntry; asset: StyleAsset }[];
}) {
  const where = styleSubjectName(subject);
  if (pictures.length > 0) {
    return (
      <div data-scene-stage="library" className="space-y-2">
        <div className={STAGE_FRAME}>
          <div className={cn("absolute inset-0 grid gap-px", pictures.length === 1 ? "grid-cols-1" : "grid-cols-2", pictures.length > 2 && "grid-rows-2")}>
            {pictures.map(({ entry, asset }, at) => (
              <div key={entry.id} className={cn("relative min-h-0 overflow-hidden bg-bg", pictures.length === 3 && at === 0 && "row-span-2")}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img data-zoom src={styleAssetUrl(asset)} alt={`${entry.name} · ${where}`} loading="lazy" className="zb-styles-reveal absolute inset-0 h-full w-full cursor-zoom-in object-cover" />
                <span className={cn(CANVAS_GLASS_CHIP, "pointer-events-none absolute bottom-2.5 left-2.5")}>{entry.name}</span>
              </div>
            ))}
          </div>
          <span className={cn(CANVAS_GLASS_CHIP, "pointer-events-none absolute left-3 top-3 text-accent")}>
            <span aria-hidden className="size-1.5 rounded-full bg-accent" /> From your library · {where}
          </span>
        </div>
        <p className="text-meta leading-relaxed text-muted">
          Your style is not drawn yet. This is the same scene in {pictures.length === 1 ? "a style" : `${pictures.length} styles`} you
          kept; Render preview draws yours on it.
        </p>
      </div>
    );
  }
  return (
    <div data-scene-stage="words" className={cn(STAGE_FRAME, "isolate max-sm:aspect-auto max-sm:min-h-64")}>
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10">
        <div className="zb-styles-glow absolute -left-1/4 -top-1/3 h-[130%] w-[70%] rounded-full bg-radial from-accent/30 to-transparent blur-2xl" />
        <div className="zb-styles-glow absolute -bottom-1/3 -right-1/4 h-[130%] w-[65%] rounded-full bg-radial from-brand-magenta/25 to-transparent blur-2xl [animation-delay:-7s]" />
        <div className="absolute inset-0 bg-[linear-gradient(to_right,var(--color-line)_1px,transparent_1px),linear-gradient(to_bottom,var(--color-line)_1px,transparent_1px)] [background-size:40px_40px] opacity-25 [mask-image:radial-gradient(ellipse_at_center,black_15%,transparent_75%)]" />
      </div>
      <div className="relative flex h-full flex-col justify-end gap-3 p-5 sm:p-8">
        <p className={KICKER}>The scene · {where}</p>
        <p className="line-clamp-5 max-w-[48ch] text-balance text-lg font-semibold leading-snug tracking-tight text-fg sm:text-2xl 2xl:text-3xl">
          {subject.design.trim() || "No scene yet. Write one in step 3, or choose one there."}
        </p>
        {subject.target.trim() && (
          <p className="line-clamp-3 text-2xs font-medium uppercase tracking-[0.25em] text-fg/60" title={subject.target}>{subject.target}</p>
        )}
        <p className="text-meta text-muted">Your style is drawn on these words when you press Render preview: one still, on the GPU.</p>
      </div>
    </div>
  );
}
