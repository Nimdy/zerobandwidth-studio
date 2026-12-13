"use client";

import { useRef, useState } from "react";
import type { LabDeleteManifest, LabPurgeFileOutcome, LabPurgeReport } from "@/lib/lab/lab-delete-server";
import { LAB_DELETE_CHUNK, labDeleteSummary, type LabDeleteSummary } from "@/lib/lab/lab-delete-view";
import { readLabError } from "@/components/rnd/lab/use-lab-run-actions";

/**
 * DELETE, RESTORE AND EMPTY TRASH, AS THE TAKE BROWSER ASKS FOR THEM.
 *
 * `open` reads what would happen first (`GET /api/lab/runs/delete-manifest`,
 * a pure read, 100 takes a request since the ids ride in the URL); a take
 * that cannot take the action now is set aside and said, and the rest are
 * read again on their own so every digest the dialog holds is of exactly the
 * takes it will act on. `confirm` then acts on exactly those:
 *
 *   trash   POST /api/lab/runs/trash {ids, op:"trash"}   one call, all or nothing
 *   purge   POST /api/lab/runs/purge {ids, manifestSha256, confirmEvidence}
 *           per request of 100, each with the digest the dialog showed for it
 *           and the cited takes among them, stopping at the first refusal,
 *           which is said word for word with how many went before it. Each
 *           answer's report is read: a file that could not be removed keeps
 *           the dialog open on it, with its path and reason and "Try again",
 *           never "N deleted permanently." over a file still on disk.
 *
 * `restore` is one call and needs no dialog: nothing is removed by a Trash.
 */

export type LabDeleteAction = "trash" | "purge";

export interface LabDeleteDialogState {
  readonly action: LabDeleteAction;
  /** Empty Trash: every take in the Trash, not a selection. */
  readonly emptyTrash: boolean;
  /** "done": a purge finished and some file stayed; the dialog says which, and why. */
  readonly phase: "reading" | "ready" | "working" | "done";
  readonly summary: LabDeleteSummary | null;
  /** The takes a confirm acts on, in requests of at most 100, each with its manifest's digest. */
  readonly chunks: readonly { readonly ids: readonly string[]; readonly manifestSha256: string; readonly cited: readonly string[] }[];
  /** A refusal of the whole action, a failed read, or a batch stopped part way, in words. */
  readonly error: string | null;
  readonly progress: string | null;
  /** After a purge: how many takes went, and every file that did not (its path, and the reason in the server's words). */
  readonly result?: { readonly purged: number; readonly kept: readonly LabPurgeFileOutcome[] } | null;
}

export interface LabDeleteOutcome {
  readonly action: LabDeleteAction | "restore";
  readonly ids: readonly string[];
  /** A purge: how many files of those takes could not be removed (the dialog lists them). */
  readonly kept?: number;
}

async function readManifest(query: string): Promise<LabDeleteManifest> {
  const response = await fetch(`/api/lab/runs/delete-manifest?${query}`, { cache: "no-store" });
  if (!response.ok) throw new Error(await readLabError(response));
  return (await response.json()) as LabDeleteManifest;
}

async function readChunks(ids: readonly string[], action: LabDeleteAction): Promise<LabDeleteManifest[]> {
  const manifests: LabDeleteManifest[] = [];
  for (let at = 0; at < ids.length; at += LAB_DELETE_CHUNK) {
    const chunk = ids.slice(at, at + LAB_DELETE_CHUNK);
    manifests.push(await readManifest(new URLSearchParams({ ids: chunk.join(","), for: action }).toString()));
  }
  return manifests;
}

/** The fence's refusal (anything rendering), a refusal of the batch, or a drift, in the page's words. */
function purgeRefusalText(body: Record<string, unknown>, fallback: string): string {
  if (body.code === "DESTRUCTIVE_MAINTENANCE_BUSY") {
    const jobs = Array.isArray(body.activeJobs) ? (body.activeJobs as { kind?: string; status?: string }[]) : [];
    if (jobs.length) {
      const what = `${jobs.slice(0, 3).map((job) => `${job.kind ?? "a job"} ${job.status ?? ""}`.trim()).join(", ")}${jobs.length > 3 ? ", …" : ""}`;
      return `Deleting permanently waits until nothing renders (${what}): it removes files a render could be reading. The takes stay in the Trash; try again when the queue is idle.`;
    }
    /* No job named: the fence refused for its own reason (ComfyUI's queue unreadable, a watcher to reconcile). Say that one. */
    return `Deleting permanently is refused by the maintenance check, in its words: “${typeof body.error === "string" ? body.error : "busy"}” The takes stay in the Trash.`;
  }
  if (body.code === "manifest-drift") return "What these takes hold changed since this dialog read it. Nothing was deleted; open it again to read what it holds now.";
  return typeof body.error === "string" ? body.error : fallback;
}

export function useTakeDelete(onDone: (outcome: LabDeleteOutcome) => void) {
  const [state, setState] = useState<LabDeleteDialogState | null>(null);
  const generation = useRef(0);

  const open = async (action: LabDeleteAction, ids: readonly string[] | "trash") => {
    const mine = ++generation.current;
    const emptyTrash = ids === "trash";
    setState({ action, emptyTrash, phase: "reading", summary: null, chunks: [], error: null, progress: null });
    try {
      const wanted = emptyTrash ? (await readManifest("trash=1")).takes.map((take) => take.runId) : [...ids];
      let manifests = await readChunks(wanted, action);
      const refused = manifests.flatMap((manifest) => manifest.takes.filter((take) => take.refusal).map((take) => ({ runId: take.runId, message: take.refusal!.message })));
      if (refused.length) {
        /* Read the others again on their own: each digest the dialog holds is of exactly what a confirm acts on. */
        const refusedIds = new Set(refused.map((entry) => entry.runId));
        manifests = await readChunks(wanted.filter((id) => !refusedIds.has(id)), action);
      }
      if (mine !== generation.current) return;
      const summary = labDeleteSummary(manifests, refused);
      setState({
        action, emptyTrash, phase: "ready", summary, error: null, progress: null,
        chunks: manifests.map((manifest) => ({
          ids: manifest.takes.filter((take) => !take.refusal).map((take) => take.runId),
          manifestSha256: manifest.manifestSha256,
          cited: manifest.totals.cited,
        })).filter((chunk) => chunk.ids.length > 0),
      });
    } catch (cause) {
      if (mine !== generation.current) return;
      setState({ action, emptyTrash, phase: "ready", summary: null, chunks: [], error: cause instanceof Error ? cause.message : String(cause), progress: null });
    }
  };

  const confirm = async () => {
    const current = state;
    if (!current || current.phase !== "ready" || !current.chunks.length) return;
    const mine = generation.current;
    const ids = current.chunks.flatMap((chunk) => chunk.ids);
    setState({ ...current, phase: "working", error: null, progress: current.action === "trash" ? "Moving to the Trash…" : `Deleting 0 of ${ids.length}…` });
    if (current.action === "trash") {
      const response = await fetch("/api/lab/runs/trash", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids, op: "trash" }) }).catch(() => null);
      if (mine !== generation.current) return;
      if (!response?.ok) {
        setState({ ...current, phase: "ready", progress: null, error: response ? await readLabError(response) : "The Trash could not be reached." });
        return;
      }
      setState(null);
      onDone({ action: "trash", ids });
      return;
    }
    const gone: string[] = [];
    const kept: LabPurgeFileOutcome[] = [];
    for (const chunk of current.chunks) {
      const response = await fetch("/api/lab/runs/purge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: chunk.ids, manifestSha256: chunk.manifestSha256, confirmEvidence: chunk.cited }),
      }).catch(() => null);
      if (mine !== generation.current) return;
      if (!response?.ok) {
        const body = response ? ((await response.json().catch(() => ({}))) as Record<string, unknown>) : {};
        const why = purgeRefusalText(body, response ? `The delete was refused (${response.status}).` : "The server could not be reached.");
        setState({ ...current, phase: "ready", progress: null, chunks: current.chunks.filter((entry) => !entry.ids.every((id) => gone.includes(id))), error: gone.length ? `${gone.length} of ${ids.length} were deleted; the rest were not. ${why}` : why, result: kept.length ? { purged: gone.length, kept } : null });
        if (gone.length) onDone({ action: "purge", ids: gone, kept: kept.length });
        return;
      }
      const report = (await response.json().catch(() => null)) as LabPurgeReport | null;
      kept.push(...(report?.files ?? []).filter((file) => file.outcome === "kept"));
      gone.push(...chunk.ids);
      setState((now) => (now ? { ...now, progress: `Deleting ${gone.length} of ${ids.length}…` } : now));
    }
    if (mine !== generation.current) return;
    if (kept.length) {
      /* Said, not swallowed: the take is deleted, and these files of it are still on disk. "Try again" sweeps them. */
      setState({ ...current, phase: "done", progress: null, error: null, result: { purged: gone.length, kept } });
    } else {
      setState(null);
    }
    onDone({ action: "purge", ids: gone, kept: kept.length });
  };

  /** Bring takes back from the Trash (no dialog: nothing was removed). Resolves to the refusal's words, or null. */
  const restore = async (ids: readonly string[]): Promise<string | null> => {
    const response = await fetch("/api/lab/runs/trash", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids, op: "restore" }) }).catch(() => null);
    if (!response?.ok) return response ? readLabError(response) : "The Trash could not be reached.";
    onDone({ action: "restore", ids });
    return null;
  };

  const close = () => {
    generation.current += 1;
    setState(null);
  };

  return { state, open, confirm, restore, close };
}
