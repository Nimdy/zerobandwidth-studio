"use client";
import { useEffect, useState } from "react";
import { Heading, PANEL_1, PANEL_2, Select, Textarea } from "@/components/ui/primitives";
import { Portal } from "@/components/ui/portal";
import { viewUrl, type StoryboardConceptPreviewProjection } from "@/lib/api-client";
import { RunLiveStatus, runStatusHeadline, type RunLiveTelemetry } from "@/components/run-live-status";
import { directionFrameRunView } from "@/components/storyboard/direction-status";
import { cn } from "@/lib/utils";
import {
  STORYBOARD_CONCEPT_ENGINES,
  type StoryboardConceptEngine,
  type StoryboardConceptV1,
  type StoryboardDirectionOptionV1,
} from "@/lib/projects/storyboard-board-types";

/**
 * ONE KEY FRAME, OPENED (owner, 2026-09-15: the Canvas character reference
 * window is "the good modal"). The same shape as CharacterReferenceDetail: the
 * picture large with the option's four frames a step apart, and beside it the
 * facts of how it was drawn, the words the model reads, editable, and the
 * actions: regenerate on a fresh seed, draw with changed words, close.
 */
export function DirectionFrameDetail({
  option,
  frameIndex,
  concepts,
  engines,
  engine,
  busy,
  drawing,
  runs,
  live,
  now,
  onEngine,
  onNavigate,
  onClose,
  onRegenerate,
  onDrawWords,
}: {
  option: StoryboardDirectionOptionV1;
  frameIndex: number;
  concepts: readonly StoryboardConceptV1[];
  engines: readonly StoryboardConceptEngine[];
  engine: StoryboardConceptEngine | null;
  busy: boolean;
  drawing: readonly string[];
  /** The concept lane's projection for each frame in flight, the live feed of the one drawing, and the clock. */
  runs: Readonly<Record<string, StoryboardConceptPreviewProjection>>;
  live: RunLiveTelemetry;
  now: number;
  onEngine: (engine: StoryboardConceptEngine) => void;
  onNavigate: (frameIndex: number) => void;
  onClose: () => void;
  onRegenerate: () => void;
  onDrawWords: (words: { subject: string; picture: string }) => void;
}) {
  const count = option.frames.length;
  const frame = option.frames[frameIndex];
  const concept = frame.conceptId ? concepts.find((candidate) => candidate.id === frame.conceptId) ?? null : null;
  const previous = (frameIndex - 1 + count) % count;
  const next = (frameIndex + 1) % count;
  const [subject, setSubject] = useState(frame.subject ?? frame.title);
  const [picture, setPicture] = useState(frame.picture);
  /* The words start from the frame shown: the caller keys this window by frame, so a step to another frame starts fresh. */
  const changed = subject.trim() !== (frame.subject ?? frame.title).trim() || picture.trim() !== frame.picture.trim();
  const tooLong = subject.length > 160 || picture.length > 900;
  const inFlight = Boolean(concept && (concept.artRunId !== null || drawing.includes(concept.id)));
  const view = directionFrameRunView(concept, drawing, runs);
  const frameLive = view?.phase === "rendering" ? live : null;
  const drawnWith = STORYBOARD_CONCEPT_ENGINES.find((entry) => entry.id === (concept?.engine ?? "z-image-turbo"))?.label ?? "Z-Image Turbo";

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
      const typing = event.target instanceof HTMLElement && ["TEXTAREA", "INPUT", "SELECT"].includes(event.target.tagName);
      if (typing || count < 2) return;
      if (event.key === "ArrowLeft") onNavigate(previous);
      if (event.key === "ArrowRight") onNavigate(next);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [count, next, onClose, onNavigate, previous]);

  /* At the page body, over everything: the Look card has backdrop-blur, and inside it a fixed overlay covered only the card (owner, 2026-09-15). */
  return (
    <Portal>
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/85 p-4 sm:p-6" onClick={onClose} role="presentation">
      <div role="dialog" aria-modal="true" aria-label={`Direction ${option.letter} frame ${frameIndex + 1}`}
        className={cn(PANEL_1, "grid max-h-full w-full max-w-6xl gap-4 overflow-auto p-4 lg:grid-cols-[minmax(0,1fr)_320px]")}
        onClick={(event) => event.stopPropagation()}>
        <div className="relative flex min-h-64 items-center justify-center">
          {concept?.art
            // eslint-disable-next-line @next/next/no-img-element
            ? <img src={viewUrl(concept.art.ref)} alt={frame.picture} className="max-h-[78vh] max-w-full rounded-lg border border-line bg-black/40 object-contain" />
            : <div className="grid aspect-video w-full place-items-center rounded-lg border border-line bg-black/40 p-6 text-center text-sm text-muted">{view && view.phase !== "failed" ? `${runStatusHeadline(view, frameLive)}…` : "Not drawn yet. Regenerate draws it."}</div>}
          {count > 1 && (
            <>
              <NavButton label={`Previous: ${option.frames[previous].title}`} side="left" onClick={() => onNavigate(previous)}>‹</NavButton>
              <NavButton label={`Next: ${option.frames[next].title}`} side="right" onClick={() => onNavigate(next)}>›</NavButton>
              <span className="absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full border border-line bg-black/80 px-2.5 py-0.5 font-mono text-2xs text-muted">
                {frameIndex + 1} / {count} · ← →
              </span>
            </>
          )}
        </div>

        <aside className="flex min-w-0 flex-col gap-3">
          <div>
            <div className="text-2xs uppercase tracking-[0.14em] text-muted">Direction {option.letter} · {option.title}</div>
            <Heading as="h3">{frame.title}</Heading>
          </div>

          {view && <RunLiveStatus title={`Frame ${frameIndex + 1}`} view={view} live={frameLive} now={now}
            note={view.phase === "failed" ? "Regenerate draws it again on a fresh seed." : "Safe to close. The Run continues; the card shows it too."} />}

          <dl className={cn(PANEL_2, "space-y-1.5 p-3 text-meta")}>
            <div className="mb-1 text-2xs font-semibold uppercase tracking-wider text-muted">How this frame is drawn</div>
            <Fact label="Status" value={view && view.phase !== "failed" ? runStatusHeadline(view, frameLive).toLowerCase() : concept?.art ? "drawn" : view?.phase === "failed" ? "failed" : "not drawn"} tone={concept?.art && !inFlight ? "good" : "warm"} />
            <Fact label="Model" value={concept?.art ? drawnWith : "—"} />
            <Fact label="Seed" value={concept ? String(concept.seed) : "—"} mono />
            <Fact label="Last Run" value={concept?.art ? concept.art.runId.slice(0, 8) : "none recorded"} mono />
            <Fact label="Drawn" value={concept?.art ? concept.art.settledAt.replace("T", " ").slice(0, 16) : "—"} />
            {concept?.renderError && <Fact label="Last error" value={concept.renderError} tone="warm" />}
          </dl>

          {engines.length > 1 && (
            <label className="flex items-center gap-2 text-xs">
              <span className="text-muted">Next draw with</span>
              <Select aria-label="Frame model" value={engine ?? ""} disabled={busy} onChange={(event) => onEngine(event.target.value as StoryboardConceptEngine)} size="sm" inline className="min-w-0 flex-1">
                {STORYBOARD_CONCEPT_ENGINES.filter((entry) => engines.includes(entry.id)).map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
              </Select>
            </label>
          )}

          <div className={cn(PANEL_2, "space-y-2 p-3 text-xs")}>
            <div className="text-2xs font-semibold uppercase tracking-wider text-muted">The words the model reads</div>
            <label className="block space-y-1"><span className="text-muted">Subject</span>
              <Textarea aria-label="Frame subject" rows={2} value={subject} disabled={busy || inFlight} onChange={(event) => setSubject(event.target.value)} className="text-xs" /></label>
            <label className="block space-y-1"><span className="text-muted">Picture</span>
              <Textarea aria-label="Frame picture" rows={7} value={picture} disabled={busy || inFlight} onChange={(event) => setPicture(event.target.value)} className="text-xs" /></label>
            <p className={`text-right tabular-nums ${tooLong ? "text-danger" : "text-muted"}`}>{picture.length}/900</p>
            <p className="text-2xs leading-relaxed text-muted">With this direction&apos;s tags, film look and colours by name. Changed words replace the frame&apos;s words on the option, and on the card once this direction is chosen.</p>
          </div>

          <div className="mt-auto grid gap-2">
            <button type="button" disabled={busy || inFlight} onClick={onRegenerate}
              className="focusable rounded-md border border-accent/50 bg-accent/10 px-3 py-2 text-xs text-accent hover:bg-accent/20 disabled:opacity-50">
              ↻ Regenerate · GPU
            </button>
            <button type="button" disabled={busy || inFlight || !changed || tooLong || !subject.trim() || !picture.trim()} onClick={() => onDrawWords({ subject, picture })}
              className="focusable rounded-md border border-line px-3 py-2 text-xs text-fg hover:border-accent disabled:opacity-50">
              ✎ Draw with these words · GPU
            </button>
            <button type="button" onClick={onClose} className="focusable rounded-md border border-line px-3 py-2 text-xs text-muted hover:border-accent hover:text-fg">
              Close
            </button>
          </div>
        </aside>
      </div>
    </div>
    </Portal>
  );
}

function Fact({ label, value, mono, tone }: { label: string; value: string; mono?: boolean; tone?: "good" | "warm" }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-muted">{label}</dt>
      <dd className={`min-w-0 truncate text-right ${mono ? "font-mono" : ""} ${tone === "good" ? "text-good" : tone === "warm" ? "text-warm" : "text-fg"}`}>{value}</dd>
    </div>
  );
}

function NavButton({ label, side, onClick, children }: { label: string; side: "left" | "right"; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick}
      className={`focusable absolute ${side}-2 grid h-10 w-10 place-items-center rounded-full border border-line bg-black/75 text-xl text-fg hover:border-accent hover:text-accent`}>
      {children}
    </button>
  );
}
