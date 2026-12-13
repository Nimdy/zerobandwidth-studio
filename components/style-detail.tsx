"use client";
import { useEffect, useState } from "react";
import { Badge, Button, Fact, Heading, optionTone, PANEL_1, PANEL_2, Spinner, Textarea, WELL } from "@/components/ui/primitives";
import { styleAssetUrl, type StyleLibraryEntry } from "@/lib/api-client";
import {
  STYLE_REFERENCE_SUBJECT,
  composeStylePrompt,
  styleBehaviourAdvisory,
  styleSubjectName,
} from "@/lib/projects/style-input";
import type { StyleBehaviour } from "@/lib/projects/style-input";
import type { StyleDemoRunProjection } from "@/lib/projects/style-demo-contract";
import { StyleDemoRunStatus } from "@/components/style-demo-review";
import { cn } from "@/lib/utils";

/**
 * ONE STYLE, FULL SIZE, WITH THE FACTS THAT DECIDE WHETHER IT IS ANY GOOD.
 *
 * Modelled on `CharacterReferenceDetail`, deliberately: the character studio
 * already answers this exact question -- show me the artefact large, tell me
 * what made it, and let me act on it without leaving. A second answer to the
 * same question is how two surfaces in one product start feeling like two
 * products.
 *
 * WHAT A STYLE NEEDS THAT A REFERENCE DOES NOT is a second medium. A still says
 * what a style renders and only a clip says what it DOES over sixteen seconds,
 * so the media area is tabbed rather than single -- and the Video tab appears
 * only when a clip exists, because a tab that opens an empty room is worse than
 * no tab.
 *
 * THE PROMPT IS SHOWN IN FULL. It is the one field that makes a style
 * reproducible, and the measured law of this library is that a picture whose
 * prompt is unknown cannot be re-judged.
 */
export function StyleDetail({
  entry,
  available,
  busy,
  inFlight,
  demoRun = null,
  onUseDemo = () => {},
  onNavigate,
  onClose,
  onRender,
  onAnimate,
  onAdoptProof,
  onEdit,
  onSave,
}: {
  entry: StyleLibraryEntry;
  /** The library, in the order the grid shows it, so ← → walk what the eye sees. */
  available: StyleLibraryEntry[];
  busy: boolean;
  inFlight: "preview" | "demo" | null;
  demoRun?: StyleDemoRunProjection | null;
  onUseDemo?: () => void;
  onNavigate: (next: StyleLibraryEntry) => void;
  onClose: () => void;
  onRender: (entry: StyleLibraryEntry) => void;
  onAnimate: (entry: StyleLibraryEntry) => void;
  onAdoptProof: (entry: StyleLibraryEntry) => void;
  onEdit: (entry: StyleLibraryEntry) => void;
  onSave: (
    entry: StyleLibraryEntry,
    words: {
      tags: string;
      styleTags: string;
      motionBias: string;
      behaviour?: StyleBehaviour | null;
    },
  ) => Promise<void>;
}) {
  const [tab, setTab] = useState<"design" | "video">("design");
  /*
   * THE WORDS ARE EDITABLE HERE, and that is the point of the panel below the
   * picture rather than a nicety. Judging a style and fixing it are the same
   * motion -- you look, you see the treatment is half a word off, you change it
   * and draw again. Sending someone to a form at the top of the page to do that
   * turns one motion into three and loses the picture they were judging against.
   */
  const [words, setWords] = useState({
    tags: entry.tags.join(", "),
    styleTags: entry.styleTags.join(", "),
    motionBias: entry.motionBias,
  });
  const [saving, setSaving] = useState(false);
  /* Re-seeded when the modal steps to another style, or the arrows would carry
   * one style's edits onto the next one's words. */
  useEffect(() => {
    setWords({
      tags: entry.tags.join(", "),
      styleTags: entry.styleTags.join(", "),
      motionBias: entry.motionBias,
    });
  }, [entry.id, entry.tags, entry.styleTags, entry.motionBias]);
  const dirty =
    words.tags.trim() !== entry.tags.join(", ")
    || words.styleTags.trim() !== entry.styleTags.join(", ")
    || words.motionBias.trim() !== entry.motionBias;
  /*
   * Read off the LIVE textarea, not the saved entry: the whole value of a
   * forecast is that it answers before the render, and an advisory that waits
   * for a save arrives after the producer has already spent the GPU.
   */
  const advisory = styleBehaviourAdvisory(
    words.styleTags.split(",").map((t) => t.trim()).filter(Boolean),
    entry.kind,
  );
  const index = available.findIndex((candidate) => candidate.id === entry.id);
  const hasMany = available.length > 1;
  const previous = available[(index - 1 + available.length) % available.length];
  const next = available[(index + 1) % available.length];

  const newest = entry.previews[0] ?? null;
  const still = entry.proof ?? newest?.ref ?? null;
  /*
   * The tab falls back rather than sticking. Stepping from a style with a clip
   * to one without would otherwise land on an empty Video tab, which reads as
   * the render having failed.
   */
  const showVideo = tab === "video" && Boolean(entry.demo);
  /* The scene this style was last drawn in, so the preview shows the prompt it
   * would actually submit rather than one against a subject nobody chose. */
  const subject = newest?.subject ?? STYLE_REFERENCE_SUBJECT;
  const composed = composeStylePrompt(
    {
      tags: words.tags.split(",").map((t) => t.trim()).filter(Boolean),
      styleTags: words.styleTags.split(",").map((t) => t.trim()).filter(Boolean),
      kind: entry.kind,
    },
    subject.target,
    subject.design,
  );

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") { onClose(); return; }
      if (!hasMany) return;
      if (event.key === "ArrowLeft") onNavigate(previous);
      if (event.key === "ArrowRight") onNavigate(next);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [hasMany, next, onClose, onNavigate, previous]);

  /* ONE writer for the judgement. Three call sites -- a segment, the same
   * segment pressed again to undo it, and the clear link -- and three copies of
   * this would be three chances for one of them to save something different. */
  function judge(behaviour: StyleBehaviour | null) {
    setSaving(true);
    void onSave(entry, { ...words, behaviour }).finally(() => setSaving(false));
  }

  const BEHAVIOUR: Record<string, string> = {
    treatment: "changes the whole picture",
    overlay: "keeps the photograph, draws on it",
    device: "arrives as an object in the frame",
  };

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/85 p-4 sm:p-6"
      onClick={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${entry.name} style`}
        className={cn(PANEL_1, "grid max-h-full w-full max-w-6xl gap-4 overflow-auto p-4 lg:grid-cols-[minmax(0,1fr)_320px]")}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex min-w-0 flex-col gap-2">
          {entry.demo && (
            <div className="flex gap-1">
              {(["design", "video"] as const).map((id) => (
                <button
                  key={id}
                  type="button"
                  className={`focusable rounded px-2.5 py-1 text-meta ${
                    (id === "video") === showVideo
                      ? "bg-panel-2 font-semibold text-fg"
                      : "text-muted hover:text-fg"
                  }`}
                  onClick={() => setTab(id)}
                >
                  {id === "design" ? "Design" : "Video"}
                </button>
              ))}
            </div>
          )}

          {/*
            The media keeps its size and sits at the TOP. It was vertically
            centred in a full-height column, which on a 16:9 picture in a tall
            dialog put a band of dead space above and below it and pushed the
            words that explain it off the bottom.
          */}
          <div className="relative">
            {showVideo && entry.demo ? (
              <video
                src={styleAssetUrl(entry.demo.ref)}
                className="max-h-[62vh] w-full rounded-lg border border-line bg-black object-contain"
                controls
                loop
                playsInline
              />
            ) : still ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={styleAssetUrl(still)}
                alt={entry.name}
                className="max-h-[62vh] w-full rounded-lg border border-line bg-black/40 object-contain"
              />
            ) : (
              <div className={cn(PANEL_2, "grid aspect-video w-full place-items-center text-meta text-muted")}>
                Nothing rendered yet.
              </div>
            )}
            {hasMany && (
              <>
                <NavButton label={`Previous: ${previous.name}`} side="left" onClick={() => onNavigate(previous)}>‹</NavButton>
                <NavButton label={`Next: ${next.name}`} side="right" onClick={() => onNavigate(next)}>›</NavButton>
              </>
            )}
          </div>

          {/*
            THE WORDS, DIRECTLY UNDER THE PICTURE THEY MADE, and editable.
            Judging a style and fixing it are one motion: you look, you see the
            treatment is half a word off, you change it and draw again. Sending
            someone to a form at the top of the page for that turns one motion
            into three and takes away the picture they were judging against.
          */}
          <div className={cn(PANEL_2, "grid gap-2 p-3 sm:grid-cols-2")}>
            <label className="flex min-w-0 flex-col gap-1">
              <span className="text-2xs font-semibold uppercase tracking-wider text-muted">
                Format — what kind of picture
              </span>
              <Textarea
                rows={2}
                value={words.tags}
                onChange={(event) => setWords({ ...words, tags: event.target.value })}
              />
            </label>
            <label className="flex min-w-0 flex-col gap-1">
              <span className="text-2xs font-semibold uppercase tracking-wider text-muted">
                Treatment — how it is rendered
              </span>
              <Textarea
                rows={2}
                value={words.styleTags}
                onChange={(event) => setWords({ ...words, styleTags: event.target.value })}
              />
              {/*
                THE FORECAST, LIVE, AND IT DOES NOT BLOCK THE SAVE.
                Measured 2026-09-01: a treatment naming a thing that could stand
                in the scene gets that thing built, every time, and rewriting the
                noun as a sentence changes nothing. That is a real look -- z-image
                invented a coherent set of glass fixtures nobody asked for -- so
                this says which road the words are on and leaves the choice.
              */}
              {advisory && (
                <p className="rounded border border-warm/40 bg-warm/10 p-2 text-meta leading-relaxed text-warm">
                  {advisory}
                </p>
              )}
            </label>
            {/* Saved author text is visible in animation review; queue time adds none. */}
            <label className="sm:col-span-2 flex min-w-0 flex-col gap-1">
              <span className="text-2xs font-semibold uppercase tracking-wider text-muted">
                Motion — what this style does over time{" "}
                <span className="font-normal normal-case tracking-normal text-muted/60">
                  (optional)
                </span>
              </span>
              <Textarea
                rows={2}
                placeholder="Leave empty unless the treatment itself moves. Datamosh: “let edges bleed and smear between frames.”"
                value={words.motionBias}
                onChange={(event) => setWords({ ...words, motionBias: event.target.value })}
              />
            </label>
            <div className="sm:col-span-2 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-2xs font-semibold uppercase tracking-wider text-muted">
                  What this submits
                </span>
                <Button
                  size="sm"
                  disabled={!dirty || saving || busy}
                  onClick={() => {
                    setSaving(true);
                    void onSave(entry, words).finally(() => setSaving(false));
                  }}
                >
                  {saving ? <Spinner /> : null} {dirty ? "Save changes" : "Saved"}
                </Button>
              </div>
              {/*
                Composed from the SAME composer the store and the render lane
                use, and live against what is being typed -- a preview built
                here out of template literals would be a second composer, and a
                prompt shown that differs by one clause from the prompt sent is
                exactly how a proof becomes a picture of something else.
              */}
              <pre className={cn(WELL, "max-h-32 overflow-auto whitespace-pre-wrap px-2.5 py-2 text-2xs leading-relaxed text-muted")}>
                {composed}
              </pre>
            </div>
          </div>
        </div>

        <div className="flex min-w-0 flex-col gap-3">
          <div>
            <p className="text-2xs font-semibold uppercase tracking-[0.16em] text-muted">
              {entry.builtin ? "Shipped example" : "Your style"}
            </p>
            <Heading as="h2">{entry.name}</Heading>
          </div>

          <dl className={cn(PANEL_2, "space-y-2 p-3 text-meta")}>
            <div className="mb-1 flex items-center justify-between gap-2">
              <span className="text-2xs font-semibold uppercase tracking-wider text-muted">
                Current style facts
              </span>
              {!entry.proof && newest && <Badge tone="muted">not chosen</Badge>}
              {entry.proofStale && <Badge tone="warm">proof predates the tags</Badge>}
            </div>
            <Fact label="Format" value={entry.tags.join(", ") || "—"} wrap />
            <Fact label="Treatment" value={entry.styleTags.join(", ") || "—"} wrap />
            <Fact label="Renders" value={String(entry.previews.length)} />
            <Fact
              label="Seed"
              value={newest ? String(newest.seed) : entry.proofSeed != null ? String(entry.proofSeed) : "—"}
              mono
            />
            <Fact
              label="Subject"
              /* NAMED, not "custom". A producer comparing two styles needs to
                 know whether they are looking at the same picture drawn twice or
                 two different pictures, and "a custom scene" answers neither. */
              value={newest ? styleSubjectName(newest.subject) : "—"}
              /* Warn only for a scene nobody can name. A showcase scene is the
                 default now, so warning on it would warn on everything. */
              tone={newest && styleSubjectName(newest.subject) === "a custom scene"
                ? "warm"
                : undefined}
            />
            <Fact label="Demo" value={entry.demo ? `${entry.demo.seconds}s clip` : "none"} />
          </dl>

          {/*
            THE ONE FACT THAT IS AN INPUT, given its own block rather than a slot
            in the fact list.
            It was a <Select> in the "Does" row and that was wrong twice over: the
            row clipped it, and a dropdown hides the options until you open it --
            which is backwards when the three values are jargon and the whole
            point is to teach a producer the difference between them. Laid out
            flat, all three are readable at a glance and choosing one is a single
            click. The meaning of the current choice sits underneath, because
            "overlay" means nothing on its own.
          */}
          <div className={cn(PANEL_2, "space-y-1.5 p-3")}>
            <div className="flex items-center justify-between gap-2">
              <span className="text-2xs font-semibold uppercase tracking-wider text-muted">
                What it does to a picture
              </span>
              {entry.behaviour && (
                <button
                  type="button"
                  className="focusable text-2xs text-muted underline hover:text-fg"
                  disabled={saving || busy}
                  onClick={() => judge(null)}
                >
                  clear
                </button>
              )}
            </div>
            <div className="flex overflow-hidden rounded-md border border-line">
              {(Object.keys(BEHAVIOUR) as StyleBehaviour[]).map((id) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={entry.behaviour === id}
                  disabled={saving || busy}
                  onClick={() => judge(entry.behaviour === id ? null : id)}
                  className={`focusable flex-1 px-2 py-1.5 text-meta capitalize transition-colors ${optionTone(entry.behaviour === id)}`}
                >
                  {id}
                </button>
              ))}
            </div>
            <p className="text-2xs leading-relaxed text-muted">
              {entry.behaviour
                ? BEHAVIOUR[entry.behaviour]
                : "Not judged yet — set this after looking at a render, not from the words."}
            </p>
          </div>

          {entry.note && <p className="text-meta leading-relaxed text-fg/80">{entry.note}</p>}

          {entry.demo && (
            <div className="space-y-1">
              <p className="text-2xs font-semibold uppercase tracking-wider text-muted">
                How it moves
              </p>
              <p className="text-2xs leading-relaxed text-muted">{entry.demo.motionPrompt}</p>
            </div>
          )}

          <div className="mt-auto flex flex-col gap-2 pt-2">
            <StyleDemoRunStatus run={demoRun} busy={busy} onAdopt={onUseDemo} />
            <Button size="sm" onClick={() => onRender(entry)} disabled={busy || Boolean(inFlight)}>
              {inFlight === "preview" ? <Spinner /> : null}{" "}
              {entry.previews.length === 0 ? "Render" : "Re-render"}
            </Button>
            <Button
              size="sm"
              variant="subtle"
              onClick={() => onAnimate(entry)}
              /* A shipped example animates from the picture it came with, so
                 the gate is "has a start frame at all", not "has a render". */
              disabled={busy || Boolean(inFlight) || (entry.previews.length === 0 && !entry.proof)}
              title={
                entry.previews.length === 0 && !entry.proof
                  ? "Render a still first — a clip animates the style's own picture."
                  : "Review the opening image and exact motion before rendering a 16s I2V clip."
              }
            >
              {inFlight === "demo" ? <Spinner /> : null}{" "}
              {entry.demo ? "Re-animate" : "Animate"}
            </Button>
            {newest && (
              <Button size="sm" variant="subtle" onClick={() => onAdoptProof(entry)} disabled={busy}>
                Use as the library proof
              </Button>
            )}
            <Button size="sm" variant="subtle" onClick={() => onEdit(entry)}>Edit its words</Button>
            <Button size="sm" variant="ghost" onClick={onClose}>Close</Button>
            {hasMany && (
              <p className="text-center text-2xs text-muted">
                ← → to step · esc to close
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function NavButton({
  label, side, onClick, children,
}: {
  label: string; side: "left" | "right"; onClick: () => void; children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={`focusable absolute ${side}-2 top-1/2 grid h-10 w-10 -translate-y-1/2 place-items-center rounded-full border border-line bg-black/75 text-xl text-fg hover:border-accent hover:text-accent`}
    >
      {children}
    </button>
  );
}
