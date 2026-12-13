"use client";
import { studioArchiveHref } from "@/lib/riemann/integrations/studio-ref";
import { useRef, useState, type RefObject } from "react";
import { Badge, Button, Spinner } from "@/components/ui/primitives";
import { patchProject, viewUrl } from "@/lib/api-client";
import type { Project } from "@/lib/projects/types";

/**
 * The produced master's monitor. Sits to the RIGHT of the draft preview like a
 * program monitor in an NLE: watch it with sound, download it, and flip it from
 * draft to approved ("final release"). A fresh export always resets to draft —
 * sign-off belongs to the human. Timeline clicks seek this player too, via the
 * videoRef the timeline owns.
 */
export function FinalCutCard({
  project,
  onUpdated,
  videoRef,
  className = "",
}: {
  project: Project;
  onUpdated: (p: Project) => void;
  videoRef?: RefObject<HTMLVideoElement | null>;
  className?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submitting = useRef(false);
  const cut = project.finalCut;
  if (!cut) return null;

  const approved = project.finalCutApproved === true;
  const expectedFinalCut = { ref: cut.ref, createdAt: cut.createdAt };
  // Exports have unique refs. The timestamp also distinguishes older masters
  // that reused a locator, so the monitor follows the recorded master identity.
  const src = `${viewUrl(cut.ref)}&v=${encodeURIComponent(cut.createdAt)}`;

  async function toggleApproved() {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError(null);
    try {
      onUpdated(await patchProject(project.id, { finalCutApproved: !approved }, expectedFinalCut));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not change this master's approval.");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    /* THE MASTER ON ITS OWN SCREEN (2026-11-16): the same black stage as the draft, lit green once it is approved. */
    <div
      data-final-cut=""
      className={`flex flex-col overflow-hidden rounded-2xl bg-black ring-1 ${
        approved ? "ring-good/60 shadow-[0_0_40px_-18px_var(--color-good)]" : "ring-warm/40"
      } ${className}`}
    >
      <div
        className={`flex min-h-10 flex-wrap items-center gap-2 border-b border-white/10 px-3 py-1.5 ${
          approved ? "bg-good/10" : "bg-black/80"
        }`}
      >
        <span className="text-meta font-semibold tracking-widest text-accent">
          🎬 FINAL CUT
        </span>
        <Badge tone={approved ? "good" : "warm"}>
          {approved ? "✓ APPROVED" : "draft"}
        </Badge>
        <span
          className="hidden text-2xs text-muted xl:inline"
          title={`${cut.ref.filename} · ${new Date(cut.createdAt).toLocaleString()}`}
        >
          {/*
            The fps came from `cut.enhancedFps` as of 2026-08-23. This read
            " · smoothed 32fps" unconditionally -- 32 is only the DEFAULT, and
            the export panel offers 48 and 60, so a producer who chose either was
            shown the wrong number on their own master.

            Records written before that carry no fps. They say "smoothed" with no
            number rather than guessing, because guessing is what this was.
          */}
          {cut.clipCount} clips
          {cut.enhanced ? (cut.enhancedFps ? ` · smoothed ${cut.enhancedFps}fps` : " · smoothed") : ""}
        </span>
        <div className="ml-auto flex items-center gap-1.5">
          <a
            href={src}
            download={cut.ref.filename}
            title={`Download master · ${cut.ref.filename}`}
            className="focusable rounded-md border border-accent/50 bg-accent/10 px-2 py-1 text-meta font-medium text-accent hover:bg-accent/20"
          >
            ⬇ Master
          </a>
          {/* P11: an explicit, manual archive of the master's exact bytes into the Riemann store; never moves or changes it. */}
          <a
            href={studioArchiveHref({ kind: "project-master", projectId: project.id, shotId: null, runId: null })}
            data-zre-archive="project-master"
            title="Open the Riemann Exports workbench with this master chosen. Nothing is copied or queued until you press there; the master is never moved or changed."
            className="focusable rounded-md border border-line px-2 py-1 text-meta font-medium text-muted hover:text-fg"
          >
            Archive with ZRE…
          </a>
          <Button
            variant={approved ? "subtle" : "primary"}
            size="sm"
            onClick={toggleApproved}
            disabled={busy}
            title="Re-running Produce or Export replaces this cut and resets approval."
          >
            {busy ? <Spinner /> : approved ? "↺ Draft" : "✓ Approve release"}
          </Button>
        </div>
      </div>
      <div className="min-h-0 flex-1 bg-black">
        <video
          ref={videoRef}
          key={src}
          src={src}
          controls
          preload="metadata"
          className="h-full w-full object-contain"
        />
      </div>
      {error && <p role="alert" className="px-3 py-2 text-xs text-danger">{error}</p>}
    </div>
  );
}
