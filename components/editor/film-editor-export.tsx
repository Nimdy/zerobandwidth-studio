"use client";

import { useEffect, useRef, useState } from "react";
import { Button, PanelTitle, Spinner, overlaySurface } from "@/components/ui/primitives";
import { CutExportPanel } from "@/components/export-panel";
import { FE_ICON } from "@/components/editor/film-editor-parts";
import { directorConversationRequestId } from "@/components/director/use-director-conversation";
import type { EditSequenceExportVerdictInput, EditSequenceFilmCompletionInput, EditSequenceReading } from "@/lib/projects/edit-sequence-state";
import type { FilmEditorModel } from "@/lib/projects/film-editor-model";
import type { AspectId, Project } from "@/lib/projects/types";
import { cn } from "@/lib/utils";

/**
 * EXPORT, FROM EDITOR MODE'S HEADER. With a cut, it opens P8's own panel (`CutExportPanel`, the cut's five outputs),
 * reading the cut as the cut editor reads it; its master, aspect, master-verdict and film-decision presses send exactly
 * the cut editor's request (`export`, `aspect-version`, `export-verdict` and `film-completion`, with the reading's
 * precondition), so nothing here is a second way to write the cut.
 * With no cut, it says why there is nothing to export yet and where the cut is started.
 */
export function FilmEditorExport({ project, hasCut, model, onProjectUpdated, onOpenCut }: {
  project: Project;
  hasCut: boolean;
  model: FilmEditorModel;
  onProjectUpdated: (project: Project) => void;
  onOpenCut: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [reading, setReading] = useState<EditSequenceReading | null>(null);
  const [busy, setBusy] = useState<"export" | "aspect-version" | "export-verdict" | "film-completion" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const endpoint = `/api/projects/${encodeURIComponent(project.id)}/edit-sequence`;
  const box = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open || !hasCut) return;
    let live = true;
    setError(null);
    void fetch(endpoint, { cache: "no-store" }).then(async (response) => {
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "The cut could not be read.");
      if (live) setReading(body as EditSequenceReading);
    }).catch((failure) => { if (live) setError(failure instanceof Error ? failure.message : "The cut could not be read."); });
    return () => { live = false; };
  }, [open, hasCut, endpoint]);
  async function post(action: { readonly action: "export" } | { readonly action: "aspect-version"; readonly aspect: AspectId; readonly name: string }
    | Omit<EditSequenceExportVerdictInput, "expected" | "requestId"> | Omit<EditSequenceFilmCompletionInput, "expected" | "requestId">) {
    if (!reading || busy) return null;
    setBusy(action.action); setError(null);
    try {
      const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...action, expected: reading.expected, requestId: directorConversationRequestId() }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "The cut refused the export.");
      setReading(body as EditSequenceReading);
      if (body.project) onProjectUpdated(body.project as Project);
      return body;
    } catch (failure) { setError(failure instanceof Error ? failure.message : "The export did not finish."); return null; }
    finally { setBusy(null); }
  }
  const clips = model.shots.filter((shot) => shot.shot?.clip).length;
  return <div ref={box} className="relative shrink-0" data-film-export="">
    <Button size="sm" variant="primary" aria-expanded={open} aria-controls="film-editor-export" className="gap-2" onClick={() => setOpen((value) => !value)}>{FE_ICON.export}Export</Button>
    {open && <section id="film-editor-export" role="dialog" aria-label="Export the film" data-film-editor=""
      onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); setOpen(false); } }}
      className={cn(overlaySurface(), "zb-fe-pop absolute right-0 top-[calc(100%+8px)] z-[85] max-h-[80vh] space-y-3 overflow-y-auto p-4 text-xs", hasCut ? "w-[min(64rem,94vw)]" : "w-[min(26rem,90vw)]")}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0"><PanelTitle as="h3">{hasCut ? "Export the cut" : "Nothing to export yet"}</PanelTitle>
          <p className="mt-1 text-2xs text-muted">{hasCut ? "Every output is read from the cut as it is now. Nothing here renders on the GPU or changes a take." : "Export writes the cut: your edit of the film, its takes frozen to their exact bytes."}</p></div>
        <Button size="xs" variant="ghost" aria-label="Close Export" onClick={() => setOpen(false)}>✕</Button>
      </div>
      {!hasCut ? <div data-film-export-why="" className="space-y-2 text-xs leading-relaxed text-fg/85">
        <p>{`This film has no cut yet. ${clips} of ${model.shots.length} shot${model.shots.length === 1 ? " has" : "s have"} a clip; the cut starts from the plan's shots once each has one (or empty), and its takes are frozen when it starts.`}</p>
        <p className="text-muted">Start the cut from this bar (Start the cut ▾). Then Export here gives its draft preview, the master, the interchange files and other aspects.</p>
      </div>
        : !reading ? <p className="flex items-center gap-2 text-muted">{error ? <span className="text-danger">{error}</span> : <><Spinner /> Reading the cut…</>}</p>
        : !reading.editor || !reading.sequence || !reading.plan ? <p className="text-muted">The cut could not be read whole. <button type="button" className="text-accent underline-offset-2 hover:underline" onClick={() => { setOpen(false); onOpenCut(); }}>Open the cut</button></p>
        : <>
          <CutExportPanel projectId={project.id} sequence={reading.sequence} durationFrames={reading.plan.durationFrames} editor={reading.editor} busy={busy !== null} masterBusy={busy === "export"}
            onMaster={() => post({ action: "export" })} onAspectVersion={(aspect, name) => post({ action: "aspect-version", aspect, name })}
            onVerdict={(record, verdict, note) => post({ action: "export-verdict", exportId: record.id, sha256: record.sha256, sequenceSha256: record.sequenceSha256, verdict, ...(note ? { note } : {}) })}
            onFilmCompletion={(record, decision, note) => post({ action: "film-completion", exportId: record.id, sha256: record.sha256, sequenceSha256: record.sequenceSha256, decision, ...(note ? { note } : {}) })} />
          {error && <p role="alert" className="text-danger">{error}</p>}
        </>}
    </section>}
  </div>;
}
