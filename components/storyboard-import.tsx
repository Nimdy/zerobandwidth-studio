"use client";
import { useState } from "react";
import { confirmDialog } from "@/components/confirm";
import { Badge, Button, Panel, PANEL_2, Spinner, Textarea, TextInput } from "@/components/ui/primitives";
import { useBrainOnline } from "@/components/brain-suggest";
import { fetchProject, importStoryboardPanels, previewStoryboard } from "@/lib/api-client";
import { cn, formatClock } from "@/lib/utils";
import type { Project } from "@/lib/projects/types";
import { storyboardImportTooLongLine, type ParsedStoryboard } from "@/lib/projects/storyboard";

/** The standard storyboard format, as a ready-to-run example users can learn from. */
const EXAMPLE_STORYBOARD = `# Core Concept
A late-night drive through a neon city. A story about chasing someone who's always one street ahead. Longing, momentum, and city light.

## Visual Style
Cinematic anamorphic, shallow depth of field, film grain, wet reflective streets, premium color grade.

## Color Arc
**0:00–0:45:** deep blue, cold neon, rain, isolation
**0:45–2:10:** magenta and cyan, rising energy, motion blur
**2:10–3:20:** warm sodium-orange, release, dawn creeping in

## 0:00–0:16 - Intro: headlights
A lone car idles at a red light on an empty rain-soaked street. Steam rises from a grate. Neon signs reflect in the puddles.
Camera: slow push-in from wide to medium
Mood: lonely, suspended, electric

## 0:16–0:40 - Verse 1
She drives, city lights streaking past the window. She sings softly, eyes on the road, reflections sliding across her face.
Camera: handheld intimate close-up from the passenger seat
Mood: intimate, searching

## 0:40–1:10 - Pre-Chorus build
Quick cuts: tires on wet asphalt, a hand tightening on the wheel, a distant figure crossing under a bridge. Tension rising.
Camera: rack focus, escalating cuts
Mood: anticipation, lift

## 1:10–1:55 - Chorus: catch me
She accelerates as the drop hits, neon smearing into light trails, the city a blur of magenta and cyan.
Camera: sweeping tracking shot alongside the car
Mood: euphoric, soaring, kinetic

# Recurring Motifs
- rain on glass
- neon reflections
- headlights and light trails
- a figure always one block ahead`;

const PLACEHOLDER = `Paste a storyboard, e.g.

# Core Concept
A story about distance and connection...

## Color Arc
**0:00–1:02:** deep blue, neon, cold
**1:02–2:00:** warm amber, gold

## Visual Style
Cinematic, shallow depth of field, film grain

## 0:00–0:25 - Intro: "You were here…"
Wide shot of a figure on an empty pier at dusk.
Camera: slow push-in
Mood: lonely, suspended

## 0:25–0:52 - Verse 1
She sings directly to camera in the rain.
Camera: handheld close-up
Mood: intimate

# Recurring Motifs
- water reflections
- neon signage`;

const ENERGY_TONE = {
  low: "muted",
  medium: "neutral",
  high: "warm",
  peak: "accent",
} as const;

export function StoryboardImport({
  project,
  onUpdated,
}: {
  project: Project;
  onUpdated: (project: Project) => void;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [parsed, setParsed] = useState<ParsedStoryboard | null>(null);
  const [busy, setBusy] = useState<"preview" | "build" | "draft" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [concept, setConcept] = useState("");
  const [draftElapsed, setDraftElapsed] = useState(0);
  const brainOnline = useBrainOnline();

  // The brain fills the whole board from one concept line: the server fixes
  // the timeline grid (target length / song sections), the brain writes every
  // Shot block, and the result lands here — editable — then auto-previews.
  async function handleDraft() {
    if (!concept.trim()) return;
    setBusy("draft");
    setError(null);
    setDraftElapsed(0);
    const ticker = setInterval(() => setDraftElapsed((v) => v + 1), 1000);
    try {
      const res = await fetch(`/api/projects/${project.id}/storyboard-draft`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ concept }),
      });
      const body = (await res.json()) as { draft?: string; error?: string };
      if (!res.ok || !body.draft) throw new Error(body.error ?? "Draft failed.");
      setText(body.draft);
      setParsed(await previewStoryboard(project.id, body.draft));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Draft failed.");
    } finally {
      clearInterval(ticker);
      setBusy(null);
    }
  }

  async function handlePreview() {
    setBusy("preview");
    setError(null);
    try {
      setParsed(await previewStoryboard(project.id, text));
    } catch (e) {
      setParsed(null);
      setError(e instanceof Error ? e.message : "Could not parse storyboard.");
    } finally {
      setBusy(null);
    }
  }

  async function handleBuild() {
    setBusy("build");
    setError(null);
    try {
      /*
       * THE QUESTION IS ABOUT PANELS NOW, not shots. This import fills the
       * board; the producer sketches, approves, and builds through the one
       * processor, so it can no longer replace a rendered shot by accident.
       */
      const existingPanels = project.storyboardBoard?.panels.length ?? 0;
      const replace =
        existingPanels > 0 &&
        (await confirmDialog({
          title: `Replace ${existingPanels} panel${existingPanels === 1 ? "" : "s"} on the board?`,
          body: "Replace them and their sketches, or cancel and clear the board yourself first.",
          confirmLabel: "Replace",
          cancelLabel: "Cancel",
        }));
      if (existingPanels > 0 && !replace) {
        setBusy(null);
        return;
      }
      const { count, warnings } = await importStoryboardPanels(project.id, text, replace);
      setText("");
      setParsed(null);
      setError(null);
      /*
       * SHOW THE PANELS THAT WERE JUST WRITTEN.
       *
       * The import succeeded, the activity log recorded it, and the board
       * directly above this panel went on saying "No panels yet. Add one to
       * start sketching." Nothing short of a full page reload fixed it:
       * switching tabs remounts `StoryboardBoard` from the same stale `project`
       * object, and the workspace's 4s poll only refetches when the shot ledger
       * disagrees, which it never does on a board-only project. A producer who
       * believed the board and pasted again met a 409 naming panels the board on
       * screen did not show.
       *
       * `onUpdated` was passed to this component and never called. The whole
       * project is refetched rather than the returned board being merged in, so
       * one code path owns what "current" means -- the route also touches the
       * activity log and the board's own timestamps.
       */
      onUpdated(await fetchProject(project.id));
      /*
       * A warning is not a failure and must not be shown as one, but it also
       * must not vanish. "Only the first of 11 tables was imported" is exactly
       * the fact a producer needs and would otherwise discover by counting
       * shots, so the panel stays OPEN carrying it; a clean import closes.
       */
      setNotice(warnings?.length ? warnings.join(" ") : null);
      setOpen(warnings?.length ? true : false);
      // A tiny confirmation via the parsed panel is gone; rely on the timeline.
      void count;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not import panels.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <Panel className="p-4">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="focusable flex w-full items-center justify-between gap-2"
      >
        <span className="flex items-center gap-2">
          <span className="text-accent">🎬</span>
          <span className="text-sm font-semibold tracking-wide">
            Text Storyboard Builder · paste or draft
          </span>
        </span>
        <span className="text-xs text-muted">{open ? "▲" : "▼"}</span>
      </button>

      {open && (
        <div className="mt-4 space-y-3">
          <p className="text-xs leading-relaxed text-muted">
            Paste your full storyboard (concept, color arc, per-timeframe Shot
            blocks with <span className="text-fg">Camera:</span> and{" "}
            <span className="text-fg">Mood:</span> lines). The director parses the
            timeline and fills the board with one or more Panels from each block.
            Approve the board, then Build to create Shots. Optional{" "}
            <span className="text-fg"># Scene N</span> headings group following
            Shots into scenes. Blocks longer than{" "}
            <span className="text-fg">10s</span> are auto-split into distinct
            on-style Panels.
          </p>

          {/* Standard format guide + example */}
          <div className={cn(PANEL_2, "p-3 text-meta leading-relaxed text-muted")}>
            <div className="mb-1 font-medium text-fg">Standard format</div>
            <ul className="ml-4 list-disc space-y-0.5">
              <li>
                <span className="text-fg">## M:SS–M:SS - Title</span> for each
                Shot block (keep blocks ≤ 10s)
              </li>
              <li>
                a <span className="text-fg">Camera:</span> line and a{" "}
                <span className="text-fg">Mood:</span> line inside each block
              </li>
              <li>
                optional <span className="text-fg"># Scene N - Title</span> headings
                to group following Shots into a scene
              </li>
              <li>
                optional <span className="text-fg"># Core Concept</span>,{" "}
                <span className="text-fg">## Visual Style</span>,{" "}
                <span className="text-fg">## Color Arc</span> (with{" "}
                <span className="text-fg">**M:SS–M:SS:**</span> phases),{" "}
                <span className="text-fg"># Recurring Motifs</span>
              </li>
            </ul>
            <button
              type="button"
              onClick={() => {
                setText(EXAMPLE_STORYBOARD);
                setParsed(null);
              }}
              className="mt-2 text-accent hover:underline"
            >
              📋 Insert a good example
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-accent/25 bg-accent/5 p-2">
            <span className="text-meta font-medium text-accent">✨ Or let the brain write it:</span>
            <TextInput
              value={concept}
              onChange={(e) => setConcept(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void handleDraft();
                }
              }}
              placeholder={`one line, e.g. "a macro journey through bioluminescent mushrooms, hypnotic and slow"`}
              className="min-w-64 flex-1 text-xs"
              disabled={busy === "draft"}
            />
            <Button
              variant="primary"
              size="sm"
              onClick={handleDraft}
              disabled={!concept.trim() || busy !== null || brainOnline === false}
              title={
                brainOnline === false
                  ? "Local brain offline. Start it with brain/brain-server.sh"
                  : `Drafts every Shot for the ${project.targetDurationSeconds ?? 60}s target, fully prompted`
              }
            >
              {busy === "draft" ? (
                <>
                  <Spinner /> drafting · {Math.floor(draftElapsed / 60)}:
                  {String(draftElapsed % 60).padStart(2, "0")}
                </>
              ) : (
                "✨ Draft storyboard"
              )}
            </Button>
          </div>
          <Textarea
            rows={8}
            value={text}
            placeholder={PLACEHOLDER}
            onChange={(e) => setText(e.target.value)}
            className="font-mono text-xs"
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="subtle"
              size="sm"
              onClick={handlePreview}
              disabled={!text.trim() || busy !== null}
            >
              {busy === "preview" ? <Spinner /> : "👁"} Preview Shots
            </Button>
            {parsed && parsed.shots.length > 0 && (
              <Button
                variant="warm"
                size="sm"
                onClick={handleBuild}
                disabled={busy !== null || parsed.tooLong.length > 0}
              >
                {busy === "build" ? <Spinner /> : "✨"} Import {parsed.shots.length}{" "}
                Panel{parsed.shots.length === 1 ? "" : "s"}
              </Button>
            )}
          </div>

          {error && (
            <p className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">
              {error}
            </p>
          )}

          {/*
            The import WORKED and there is still something to say. Warm, not
            danger: a producer who sees a red box assumes nothing was created and
            pastes again, which would double their shots.
          */}
          {notice && (
            <p className="rounded-md border border-warm/40 bg-warm/10 px-3 py-2 text-xs text-warm">
              {notice}
            </p>
          )}

          {parsed && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2">
                <Badge tone="accent">{parsed.shots.length} Shots</Badge>
                {parsed.colorArc.length > 0 && (
                  <Badge tone="neutral">{parsed.colorArc.length} color phases</Badge>
                )}
                {parsed.motifs.length > 0 && (
                  <Badge tone="muted">{parsed.motifs.length} motifs</Badge>
                )}
                {parsed.visualStyle && <Badge tone="muted">style locked</Badge>}
              </div>

              {/*
                THE PREVIEW SAYS WHAT THE IMPORT WILL SAY (#151). The parser's
                warnings -- a second table left out, a person nobody is cast
                as -- were shown only after importing, and a block too long for
                a panel was cut short without a word. Every block that is too
                long is listed here and the import waits until it is shorter.
              */}
              {parsed.tooLong.length > 0 && (
                <div role="alert" className="space-y-1 rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">
                  <p className="font-medium">
                    Nothing can be imported yet: {parsed.tooLong.length} block field{parsed.tooLong.length === 1 ? " is" : "s are"} longer
                    than a panel holds. Shorten these rows in the document, or split a long block in two, then preview again.
                  </p>
                  <ul className="ml-4 list-disc space-y-0.5">
                    {parsed.tooLong.map((entry, index) => (
                      <li key={`${index}-${entry.field}`}>{storyboardImportTooLongLine(entry)}</li>
                    ))}
                  </ul>
                </div>
              )}
              {parsed.warnings.length > 0 && (
                <ul className="space-y-1 rounded-md border border-warm/40 bg-warm/10 px-3 py-2 text-xs text-warm">
                  {parsed.warnings.map((warning, index) => <li key={index}>{warning}</li>)}
                </ul>
              )}

              {parsed.concept && (
                <p className={cn(PANEL_2, "whitespace-pre-wrap px-3 py-2 text-xs italic text-muted")}>
                  {parsed.concept}
                </p>
              )}

              <ul className="max-h-72 space-y-2 overflow-y-auto pr-1">
                {parsed.shots.map((s, i) => (
                  <li
                    key={i}
                    className={cn(PANEL_2, "p-2.5")}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-medium text-fg">
                        {s.label || `Shot ${i + 1}`}
                      </span>
                      <span className="font-mono text-2xs text-muted">
                        {formatClock(s.start)}–{formatClock(s.end)}
                      </span>
                      <Badge tone={ENERGY_TONE[s.energy]}>{s.energy}</Badge>
                      {s.sceneNumber !== undefined && (
                        <Badge tone="muted">Scene {s.sceneNumber}</Badge>
                      )}
                      {s.featuresCharacter && <Badge tone="muted">👤 lead</Badge>}
                    </div>
                    <p className="mt-1.5 line-clamp-2 text-meta leading-snug text-muted">
                      {s.prompt}
                    </p>
                    {(s.camera || s.mood) && (
                      <div className={cn(PANEL_2, "mt-2 px-2 py-1.5 text-2xs leading-relaxed text-muted")}>
                        <div className="font-medium uppercase tracking-wider text-accent">
                          Planning only · not submitted
                        </div>
                        {s.camera && (
                          <div><span className="text-fg">Camera:</span> {s.camera}</div>
                        )}
                        {s.mood && (
                          <div><span className="text-fg">Mood:</span> {s.mood}</div>
                        )}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
              {/* REWRITTEN 2026-08-29, when this stopped writing Shots.

                  It used to describe an Append/Replace choice over the SHOT
                  list, because the importer wrote shots directly and Replace
                  deleted every keyframe and clip ref with them. That writer is
                  deleted: an import now fills the BOARD, and the only thing
                  that creates shots is building an approved board. So the
                  destructive arm is gone, the remaining question is about
                  panels, and the copy has to say what this actually leaves the
                  producer holding rather than promise a timeline. */}
              <p className="text-meta text-muted/80">
                This fills the <span className="text-fg">storyboard board</span>, not
                the timeline. Panels arrive with no camera move and no shot size,
                because a pasted document states neither; set those, sketch them,
                then approve and build. Scene grouping is created only by explicit{" "}
                <span className="text-fg"># Scene N</span> headings.
              </p>
            </div>
          )}
        </div>
      )}
    </Panel>
  );
}
