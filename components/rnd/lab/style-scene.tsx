"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";
import { listStyles, styleAssetUrl, type StyleLibraryEntry } from "@/lib/api-client";
import {
  STYLE_REFERENCE_SUBJECT,
  STYLE_SHOWCASE_SUBJECTS,
  composeStylePrompt,
  parseStylePromptSections,
  resolveStyleSubjectFor,
  styleBehaviourAdvisory,
  styleEntryIsLook,
  styleOwnSubject,
  styleSubjectName,
  type StyleEntry,
  type StylePreviewSubject,
} from "@/lib/projects/style-input";
import { STYLE_PREVIEW_REFERENCE_SEED } from "@/lib/projects/style-preview-seed";
import { SectionLabel, Select } from "@/components/ui/primitives";

/**
 * STYLE × SCENE: the Style Playground's wiring, reused in the browser only.
 *
 * The Playground composes a four-line prompt: [Tags] and [Style] are the look,
 * [Target] and [Design] are the scene. This panel uses the Playground's own
 * composer (`composeStylePrompt`) to write those lines INTO THE IMAGE TAB'S
 * BOX, where the artist reads and edits them; Render then sends the box's bytes
 * and nothing else. The Lab's server never sees a style: `lib/lab/**` and
 * `app/api/lab/**` are forbidden to import the style library
 * (tests/lab-purity.test.mjs), so every reuse here ends as visible words.
 *
 *   Start from a style   what the Playground's own Render submits for that
 *                        style: its proof's scene, its composer, seed 77001,
 *                        Z-Image Turbo at 1344 × 768. Render redraws the proof
 *                        as a receipted Lab Run.
 *   Keep the scene, change the style
 *                        another look on the scene already in the box.
 *   Keep the style, change the scene
 *                        the box's look on a showcase scene, or on a world the
 *                        brain proposes.
 *
 * A recomposition replaces only the half it names. Words the artist typed
 * ahead of the first label are carried through verbatim, and the note under
 * the box says so; a box carrying a label twice is refused rather than
 * recomposed, because the Playground's parser keeps only the last copy and the
 * earlier one would vanish without a word.
 *
 * The brain helpers only fill the box; nothing here renders or writes.
 */

/**
 * THE PLAYGROUND'S STILL RECIPE. The style preview contract pins the
 * `z-image-turbo` package at 1344 × 768 (style-preview-workflow-package-contract.ts,
 * which is server-only, so the numbers are restated here and held equal to it
 * by tests/lab-style-scene.test.mjs). The seed is the shared client-safe one.
 */
export const LAB_PLAYGROUND_RECIPE = Object.freeze({
  engineId: "z-image-turbo",
  width: 1344,
  height: 768,
});

export interface LabStyleLines {
  readonly tags: string;
  readonly styleTags: string;
}

export interface LabBoxParts {
  /** The look: the box's [Tags] and [Style] lines, or null when it has neither. */
  readonly style: LabStyleLines | null;
  /** The scene: the box's [Target] and [Design] lines; plain words without labels are all scene. */
  readonly scene: StylePreviewSubject | null;
}

/** Split the box into its look and its scene, with the Playground's own section parser. */
export function labBoxParts(prompt: string): LabBoxParts {
  const parsed = parseStylePromptSections(prompt);
  if (!parsed) return { style: null, scene: prompt.trim() ? { target: "", design: prompt.trim() } : null };
  return {
    style: parsed.tags || parsed.styleTags ? { tags: parsed.tags, styleTags: parsed.styleTags } : null,
    scene: parsed.target || parsed.design ? { target: parsed.target, design: parsed.design } : null,
  };
}

/** A look and a scene, by the Playground's composer. A kept line keeps its bytes. */
export function labComposeStyleScene(style: LabStyleLines, scene: StylePreviewSubject): string {
  return composeStylePrompt(
    {
      tags: style.tags.trim() ? [style.tags.trim()] : [],
      styleTags: style.styleTags.trim() ? [style.styleTags.trim()] : [],
    },
    scene.target,
    scene.design,
  );
}

export interface LabStyleStart {
  readonly prompt: string;
  readonly subject: StylePreviewSubject;
  readonly seed: number;
  /** The composed bytes are the stored proof's own prompt, so this seed and raster redraw that picture. */
  readonly matchesProof: boolean;
}

/**
 * What the Playground's own Render would submit for this style: the proof's
 * scene first, else its showcase scene (the server's `resolveStyleSubjectFor`
 * over `styleOwnSubject`), its composer, and the proof's seed when the prompt
 * is the proof's prompt, else the Playground's reference seed.
 */
export function labStyleStart(
  style: Pick<StyleEntry, "name" | "tags" | "styleTags" | "kind" | "previews" | "proofPrompt" | "proofSeed">,
): LabStyleStart {
  const subject = resolveStyleSubjectFor(style.name, styleOwnSubject(style) ?? undefined);
  const prompt = composeStylePrompt(style, subject.target, subject.design);
  const matchesProof = style.proofPrompt !== null && style.proofPrompt === prompt;
  return {
    prompt,
    subject,
    seed: matchesProof && style.proofSeed !== null ? style.proofSeed : STYLE_PREVIEW_REFERENCE_SEED,
    matchesProof,
  };
}

const LINE_LABELS = [
  ["tags", "[Tags]"],
  ["target", "[Target]"],
  ["design", "[Design]"],
  ["styleTags", "[Style]"],
] as const;

/*
 * The Playground's section marks, read the way parseStylePromptSections reads
 * them (style-input.ts keeps its own pattern private). tests/lab-style-scene
 * holds the two readings equal on case, spacing and repeats.
 */
const SECTION_MARK = /\[(Tags|Target|Design|Style)\]\s*:/gi;

export interface LabBoxOutside {
  /** The box's bytes ahead of its first label, verbatim: the parser reads none of them. "" when it opens on a label or has none. */
  readonly prefix: string;
  /** Labels written more than once: the parser keeps only the last copy of each. */
  readonly repeated: readonly string[];
}

/** What of the box the four-line parser does not carry: its words before the first label, and any label written twice. */
export function labBoxOutside(prompt: string): LabBoxOutside {
  const marks = [...prompt.matchAll(SECTION_MARK)];
  if (marks.length === 0) return { prefix: "", repeated: [] };
  const counts = new Map<string, number>();
  for (const mark of marks) counts.set(mark[1].toLowerCase(), (counts.get(mark[1].toLowerCase()) ?? 0) + 1);
  return {
    prefix: prompt.slice(0, marks[0].index ?? 0),
    repeated: LINE_LABELS.filter(([, label]) => (counts.get(label.slice(1, -1).toLowerCase()) ?? 0) > 1).map(([, label]) => label),
  };
}

/**
 * What differs between two prompts: the four lines by label, then the words
 * before the first label, then any other text the parser does not read (a
 * label's spelling, an earlier copy of a repeated line). Empty only when the
 * difference is whitespace; null when either is not in four-line form.
 */
export function labChangedStyleLines(before: string, after: string): readonly string[] | null {
  const was = parseStylePromptSections(before);
  const now = parseStylePromptSections(after);
  if (!was || !now) return null;
  const changed: string[] = LINE_LABELS.filter(([key]) => was[key] !== now[key]).map(([, label]) => label);
  if (labBoxOutside(before).prefix.trim() !== labBoxOutside(after).prefix.trim()) changed.push("the words before the first label");
  if (changed.length === 0 && before.replace(/\s+/g, "") !== after.replace(/\s+/g, "")) changed.push("text outside the four lines");
  return changed;
}

/** The scenes a kept look can be moved to: the nine showcase scenes, then the Playground's control alley. */
export const LAB_STYLE_SCENES: readonly { readonly id: string; readonly name: string; readonly subject: StylePreviewSubject }[] = Object.freeze([
  ...STYLE_SHOWCASE_SUBJECTS.map((scene) => ({ id: scene.id, name: scene.name, subject: scene })),
  { id: "control", name: "the control alley", subject: STYLE_REFERENCE_SUBJECT },
]);

export interface LabStyleComposition {
  /** start: a library look in its own scene (a fresh Run); restyle and rescene keep one half of the box. */
  readonly kind: "start" | "restyle" | "rescene";
  readonly prompt: string;
  /** What was done, in words, for the line under the box. */
  readonly origin: string;
  /** The Playground's recipe, for "start" only: the image tab applies it when the engine is Z-Image Turbo. */
  readonly recipe: {
    readonly engineId: string;
    readonly seed: number;
    readonly width: number;
    readonly height: number;
    /** The start's own words. The recipe redraws the proof only while the box still holds exactly these. */
    readonly prompt: string;
    /** Those words are the stored proof's prompt, byte for byte. */
    readonly matchesProof: boolean;
  } | null;
}

function suggestionText(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value)) return value.filter((entry) => typeof entry === "string").join(", ").trim();
  return "";
}

export function LabStyleScene({
  prompt,
  onCompose,
}: {
  /** The image tab's box, read to find the look and the scene it already holds. */
  prompt: string;
  onCompose: (composition: LabStyleComposition) => void;
}) {
  const [open, setOpen] = useState(false);
  const [styles, setStyles] = useState<StyleLibraryEntry[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [landing, setLanding] = useState<"own" | "keep">("own");
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [asking, setAsking] = useState<"look" | "world" | null>(null);

  const parts = labBoxParts(prompt);
  const outside = labBoxOutside(prompt);
  /* A repeated label would lose its earlier copy to the parser's last-one-wins, so nothing recomposes until it is gone. */
  const recomposeRefusal = outside.repeated.length > 0
    ? `The box carries ${outside.repeated.join(" and ")} more than once, and the Playground reads only the last copy, so recomposing would drop the earlier one. Delete one copy, then choose again.`
    : null;
  /* The artist's words ahead of the first label are neither look nor scene to the parser: they ride along verbatim, and the note says so. */
  const carried = outside.prefix.trim() ? " Your words before the first label are kept verbatim, ahead of the four lines." : "";
  const recompose = (kind: "restyle" | "rescene", lines: string, origin: string) => {
    onCompose({ kind, prompt: `${outside.prefix}${lines}`, origin: `${origin}${carried}`, recipe: null });
  };
  const looks = (styles ?? []).filter(styleEntryIsLook);
  const keepsScene = landing === "keep" && parts.scene !== null;
  const advisory = parts.style
    ? styleBehaviourAdvisory(parts.style.styleTags.split(",").map((phrase) => phrase.trim()).filter(Boolean))
    : null;

  /* Every open reads the library again: it is small, and a style saved in /styles a minute ago should be here. */
  const toggle = async () => {
    const next = !open;
    setOpen(next);
    if (!next) return;
    setLoading(true);
    setError(null);
    try {
      setStyles(await listStyles());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  };

  const pickLook = (style: StyleLibraryEntry) => {
    if (keepsScene && recomposeRefusal) return;
    setPickedId(style.id);
    setError(null);
    if (keepsScene && parts.scene) {
      recompose("restyle", composeStylePrompt(style, parts.scene.target, parts.scene.design), `${style.name}, on the scene that was in the box.`);
      return;
    }
    /* A start replaces the whole box with the Playground's own prompt, and says so: that is what "starts from it" means. */
    const start = labStyleStart(style);
    onCompose({
      kind: "start",
      prompt: start.prompt,
      origin: start.matchesProof
        ? `${style.name}, in its proof's own scene: the proof's prompt, byte for byte.`
        : `${style.name}, in ${styleSubjectName(start.subject)}.${style.proofPrompt ? " Its tags changed since its proof, so this is not the proof's prompt." : ""}`,
      recipe: { ...LAB_PLAYGROUND_RECIPE, seed: start.seed, prompt: start.prompt, matchesProof: start.matchesProof },
    });
  };

  /* An action, not a setting: the select always shows its placeholder, so choosing the scene just used fires again. */
  const moveScene = (id: string) => {
    const scene = LAB_STYLE_SCENES.find((entry) => entry.id === id);
    if (!scene || !parts.style || recomposeRefusal) return;
    recompose("rescene", labComposeStyleScene(parts.style, scene.subject), `The box's look, moved to ${scene.name}.`);
  };

  /* The brain proposes; the box receives it for the artist to read. Nothing renders from here. */
  const suggest = async (what: "look" | "world") => {
    if (recomposeRefusal) return;
    setAsking(what);
    setError(null);
    try {
      const context = what === "look"
        ? { avoid: looks.map((style) => style.name).join(", ") }
        : { tags: parts.style ? [parts.style.tags, parts.style.styleTags].filter(Boolean).join(", ") : "" };
      const response = await fetch("/api/brain/suggest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: what === "look" ? "style-tags" : "style-subject", context }),
      });
      const body = (await response.json().catch(() => null)) as { result?: Record<string, unknown>; error?: unknown } | null;
      if (!response.ok || !body?.result) {
        throw new Error(typeof body?.error === "string" ? body.error : `The brain answered ${response.status}.`);
      }
      if (what === "look") {
        const look = { tags: suggestionText(body.result.tags), styleTags: suggestionText(body.result.styleTags) };
        if (!parts.scene || (!look.tags && !look.styleTags)) throw new Error("The brain returned no look.");
        const name = suggestionText(body.result.name);
        recompose("restyle", labComposeStyleScene(look, parts.scene), `A look the brain proposed${name ? ` ("${name}")` : ""}, on the scene that was in the box. Read it before you render.`);
      } else {
        const design = suggestionText(body.result.design);
        if (!parts.style || !design) throw new Error("The brain returned no scene.");
        const target = suggestionText(body.result.target) || parts.scene?.target || "";
        recompose("rescene", labComposeStyleScene(parts.style, { target, design }), "The box's look, on a world the brain proposed. Read it before you render.");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setAsking(null);
    }
  };

  return (
    <div className="space-y-2 rounded-md border border-line/70 bg-bg/40 p-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SectionLabel>Style × scene</SectionLabel>
        <button type="button" onClick={() => void toggle()} aria-expanded={open} className="focusable rounded border border-line px-2 py-0.5 text-meta text-muted hover:text-fg">
          {open ? "Hide styles" : "Start from a style"}
        </button>
      </div>
      {!open && (
        <p className="text-2xs leading-relaxed text-muted">
          The Style Playground&apos;s looks, written into the box as its four lines. The box stays yours; Render sends only its bytes.
        </p>
      )}
      {open && (
        <div className="space-y-2">
          <div className="space-y-1">
            <label htmlFor="lab-style-landing" className="text-2xs text-muted">A look you pick</label>
            <Select id="lab-style-landing" value={keepsScene ? "keep" : "own"} onChange={(event) => setLanding(event.target.value === "keep" ? "keep" : "own")} size="xs">
              <option value="own">starts from it, in its own scene (a fresh Run)</option>
              <option value="keep" disabled={!parts.scene}>keeps the scene in the box and changes the style</option>
            </Select>
          </div>
          {loading && <p className="text-meta text-muted">Reading the style library…</p>}
          {styles && looks.length === 0 && !loading && (
            <p className="text-meta text-muted">The library has no looks yet. Make one in the Style Playground.</p>
          )}
          {looks.length > 0 && (
            <div className="grid max-h-72 grid-cols-3 gap-1.5 overflow-y-auto pr-0.5 sm:grid-cols-4">
              {looks.map((style) => (
                <button key={style.id} type="button" onClick={() => pickLook(style)} title={[...style.tags, ...style.styleTags].join(", ")} className={cn("focusable min-w-0 overflow-hidden rounded border text-left", pickedId === style.id ? "border-accent/70" : "border-line hover:border-line-strong")}>
                  {style.proof ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={styleAssetUrl(style.proof)} alt={`${style.name} proof`} loading="lazy" className="aspect-video w-full bg-bg/70 object-cover" />
                  ) : (
                    <span className="flex aspect-video w-full items-center justify-center bg-bg/70 text-3xs text-muted">no proof yet</span>
                  )}
                  <span className="block truncate px-1 py-0.5 text-2xs text-fg/90">{style.name}</span>
                </button>
              ))}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => void suggest("look")} disabled={asking !== null || !parts.scene} className="focusable rounded border border-line px-2 py-0.5 text-meta text-muted hover:text-fg disabled:cursor-not-allowed disabled:opacity-50">
              {asking === "look" ? "Asking…" : "Suggest a look"}
            </button>
            <span className="text-2xs text-muted">keeps the scene in the box</span>
          </div>
          <div className="space-y-1">
            <label htmlFor="lab-style-scene" className="text-2xs text-muted">Keep the style, change the scene</label>
            <div className="flex flex-wrap items-center gap-2">
              <Select id="lab-style-scene" value="" onChange={(event) => moveScene(event.target.value)} disabled={!parts.style} size="xs" inline className="min-w-0 flex-1">
                <option value="">Choose a scene…</option>
                {LAB_STYLE_SCENES.map((scene) => (
                  <option key={scene.id} value={scene.id}>{scene.name}</option>
                ))}
              </Select>
              <button type="button" onClick={() => void suggest("world")} disabled={asking !== null || !parts.style} className="focusable shrink-0 rounded border border-line px-2 py-0.5 text-meta text-muted hover:text-fg disabled:cursor-not-allowed disabled:opacity-50">
                {asking === "world" ? "Asking…" : "Suggest a world"}
              </button>
            </div>
            {!parts.style && <p className="text-2xs text-muted/80">The box has no [Tags] or [Style] line to keep yet: pick a look first.</p>}
          </div>
          {recomposeRefusal && <p className="text-2xs leading-relaxed text-warm">{recomposeRefusal}</p>}
        </div>
      )}
      {advisory && <p className="text-2xs leading-relaxed text-warm">{advisory}</p>}
      {error && <p className="text-meta text-danger">{error}</p>}
    </div>
  );
}
