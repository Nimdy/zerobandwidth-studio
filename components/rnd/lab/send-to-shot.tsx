"use client";

import Link from "next/link";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { labMediaUrl } from "@/lib/lab/lab-view";
import { Select } from "@/components/ui/primitives";

/**
 * SEND TO SHOT (2026-09-27): a Lab still, edit or saved frame becomes a
 * project shot's opening still in one action.
 *
 *   list    GET  /api/lab/sources/shots          labels, sizes, stills; no words
 *   send    POST /api/projects/[p]/shots/[s]/keyframe/from-lab { source }
 *   back    POST /api/projects/[p]/shots/[s]/keyframe/from-lab { op: "revert" }
 *
 * The server takes the picture through the frame drawer's own upload path and
 * records the Lab Run and SHA-256 on the shot's still record. It refuses, in
 * its own words, while the project has a render in flight, and it never
 * touches the shot's words. What the shot held before its first Lab still is
 * kept, so "Put the previous still back" restores it; a clip made on the Lab
 * still since then moves to the shot's past takes, and this says so first.
 */

export type LabSendSource =
  | { readonly kind: "lab-run"; readonly runId: string }
  | { readonly kind: "lab-input"; readonly sha256: string };

interface ShotTarget {
  readonly shotId: string;
  readonly label: string;
  readonly width: number;
  readonly height: number;
  readonly keyframe: { readonly filename: string; readonly subfolder: string; readonly type: string } | null;
  readonly labStill: {
    readonly labRunId: string | null;
    readonly sha256: string;
    readonly sentAt: string;
    readonly canPutBack: boolean;
    /** A clip made since the send, which putting the previous still back moves to the shot's past takes. */
    readonly clipMovesToTakes?: boolean;
  } | null;
}

interface ShotTargetProject {
  readonly projectId: string;
  readonly name: string;
  readonly rendering: boolean;
  readonly shots: readonly ShotTarget[];
}

async function readError(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  return typeof body?.error === "string" ? body.error : `The request answered ${response.status}.`;
}

export function LabSendToShot({ source, what = "this picture" }: { source: LabSendSource; what?: string }) {
  const [open, setOpen] = useState(false);
  const [projects, setProjects] = useState<readonly ShotTargetProject[] | null>(null);
  const [projectId, setProjectId] = useState("");
  const [shotId, setShotId] = useState<string | null>(null);
  const [busy, setBusy] = useState<"send" | "back" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const load = async (keep?: { projectId: string }) => {
    try {
      const response = await fetch("/api/lab/sources/shots", { cache: "no-store" });
      if (!response.ok) throw new Error(await readError(response));
      const listed = ((await response.json()) as { projects: ShotTargetProject[] }).projects;
      setProjects(listed);
      if (!keep && listed[0]) setProjectId((current) => current || listed[0].projectId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const toggle = () => {
    const next = !open;
    setOpen(next);
    setError(null);
    if (next && projects === null) void load();
  };

  const project = projects?.find((entry) => entry.projectId === projectId) ?? null;
  const shot = project?.shots.find((entry) => entry.shotId === shotId) ?? null;

  const post = async (kind: "send" | "back") => {
    if (!project || !shot) return;
    const clipMoves = kind === "back" && !!shot.labStill?.clipMovesToTakes;
    setBusy(kind);
    setError(null);
    setDone(null);
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(project.projectId)}/shots/${encodeURIComponent(shot.shotId)}/keyframe/from-lab`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(kind === "send" ? { source } : { op: "revert" }),
      });
      if (!response.ok) throw new Error(await readError(response));
      setDone(kind === "send"
        ? `Sent. “${shot.label}” now opens on ${what}; its words are unchanged, and its previous still is kept.`
        : `Put back. “${shot.label}” opens on the still it had before the Lab, with the clip it had.${clipMoves ? " The clip made on the Lab still is in its past takes." : ""}`);
      await load({ projectId: project.projectId });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-2">
      <button type="button" aria-expanded={open} onClick={toggle} className={cn("focusable rounded-md border px-2.5 py-1 text-meta font-semibold", open ? "border-accent/60 text-accent" : "border-line bg-panel-2 text-fg hover:border-line-strong")}>
        Send to shot…
      </button>
      {open && (
        <div className="space-y-2 rounded-md border border-line/70 bg-bg/40 p-2">
          {projects === null && !error && <p className="text-2xs text-muted">Reading the projects…</p>}
          {projects !== null && projects.length === 0 && <p className="text-2xs text-muted">No project has a shot yet.</p>}
          {projects !== null && projects.length > 0 && (
            <>
              <Select aria-label="Project to send to" size="xs" value={projectId} onChange={(event) => { setProjectId(event.target.value); setShotId(null); setDone(null); }}>
                {projects.map((entry) => (
                  <option key={entry.projectId} value={entry.projectId}>{entry.name}{entry.rendering ? " · rendering" : ""}</option>
                ))}
              </Select>
              {project?.rendering && (
                <p className="text-2xs leading-relaxed text-warm">This project has a render in flight. A send is refused until it settles, so nothing changes under a running render.</p>
              )}
              <div className="grid max-h-64 grid-cols-2 gap-1.5 overflow-y-auto sm:grid-cols-3">
                {project?.shots.map((entry) => (
                  <button key={entry.shotId} type="button" aria-pressed={entry.shotId === shotId} onClick={() => { setShotId(entry.shotId); setDone(null); setError(null); }} className={cn("focusable overflow-hidden rounded border text-left", entry.shotId === shotId ? "border-accent" : "border-line hover:border-accent/60")}>
                    {entry.keyframe ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={labMediaUrl(entry.keyframe, 320)} alt={entry.label} className="aspect-video w-full bg-bg object-cover" />
                    ) : (
                      <span className="flex aspect-video w-full items-center justify-center bg-bg/70 text-3xs text-muted">no still yet</span>
                    )}
                    <span className="flex items-baseline justify-between gap-1 px-1 py-0.5 text-3xs text-muted">
                      <span className="truncate">{entry.label}</span>
                      {entry.labStill && <span className="shrink-0 text-accent">Lab</span>}
                    </span>
                  </button>
                ))}
              </div>
            </>
          )}
          {shot && (
            <div className="space-y-1.5">
              <p className="text-2xs leading-relaxed text-fg/85">
                {what[0].toUpperCase() + what.slice(1)} becomes the opening still of “{shot.label}” ({shot.width} × {shot.height}), through the shot&apos;s own upload check. Its words are not changed. Its current still and clip are kept and can be put back.
              </p>
              <div className="flex flex-wrap items-center gap-1.5">
                <button type="button" onClick={() => void post("send")} disabled={busy !== null} className="focusable rounded-md bg-accent px-2.5 py-1 text-meta font-semibold text-bg hover:brightness-125 disabled:opacity-50">
                  {busy === "send" ? "Sending…" : `Send to “${shot.label}”`}
                </button>
                {shot.labStill?.canPutBack && (
                  <button type="button" onClick={() => void post("back")} disabled={busy !== null} className="focusable rounded-md border border-line px-2.5 py-1 text-meta text-muted hover:text-fg disabled:opacity-50">
                    {busy === "back" ? "Putting back…" : "Put the previous still back"}
                  </button>
                )}
                {project && <Link href={`/projects/${encodeURIComponent(project.projectId)}`} className="ml-auto text-meta text-accent hover:underline">Open the project</Link>}
              </div>
              {shot.labStill?.canPutBack && shot.labStill.clipMovesToTakes && (
                <p className="text-2xs leading-relaxed text-warm">It has a clip made since the send. Putting the previous still back moves that clip to the shot&apos;s past takes, where the shot can restore it.</p>
              )}
              {shot.labStill && (
                <p className="font-mono text-3xs text-muted">
                  its still now: from the Lab{shot.labStill.labRunId ? ` · Run ${shot.labStill.labRunId.slice(0, 8)}` : ""} · sha256 {shot.labStill.sha256.slice(0, 12)}
                </p>
              )}
            </div>
          )}
          {done && <p className="text-2xs leading-relaxed text-good">{done}</p>}
          {error && <p className="text-2xs leading-relaxed text-danger">{error}</p>}
        </div>
      )}
    </div>
  );
}
