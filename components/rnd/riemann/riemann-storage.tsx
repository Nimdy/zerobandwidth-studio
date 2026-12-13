"use client";
import * as React from "react";
import { buttonClass } from "@/components/ui/primitives";
import { Notice } from "@/components/ui/workbench";
import { FactList } from "@/components/rnd/riemann/riemann-kit";
import { RIEMANN_API_VERSION } from "@/lib/riemann/contracts";
import { errorText, formatBytes, formatBytesShort, formatWhen } from "@/lib/riemann/ui/view-model";
import { keptReasonWords, parseCleanup, parseStorageReport, type CleanupView, type StorageRetainedRun, type StorageView } from "@/lib/riemann/ui/storage";

/**
 * STORAGE ON THIS SERVER (P15-T06), a small closed section of the Data view's library. Nothing is read until the
 * reader asks ("Measure storage"), and nothing is removed except by the one explicit action per settled run, which
 * first lists exactly the files it will remove and asks again. The result lists every removed file with its size and
 * SHA-256, and every file it kept with the reason. Artifacts, inputs and originals are never candidates.
 */

type Load = { phase: "idle" } | { phase: "loading" } | { phase: "ready"; view: StorageView } | { phase: "unreadable"; reason: string };
type Removal = { phase: "idle" } | { phase: "confirm"; runId: string } | { phase: "working"; runId: string } | { phase: "done"; result: CleanupView } | { phase: "failed"; runId: string; message: string };

const FILE_WORDS: Readonly<Record<string, string>> = { "partial-output": "partial output", staging: "staging" };

async function readJson(response: Response): Promise<unknown> {
  try { return await response.json(); } catch { return null; }
}

function RetainedRun({ run, removal, onAsk, onConfirm, onKeep }: { run: StorageRetainedRun; removal: Removal; onAsk: () => void; onConfirm: () => void; onKeep: () => void }) {
  const asking = removal.phase === "confirm" && removal.runId === run.runId;
  const working = removal.phase === "working" && removal.runId === run.runId;
  const files = `${run.files.length} ${run.files.length === 1 ? "file" : "files"}`;
  return (
    <li className="min-w-0 border-t border-line/50 py-2 first:border-t-0">
      <p className="break-words text-meta text-fg">{run.operation} · {run.state}{run.reasonCode ? ` (${run.reasonCode})` : ""} · run <span className="select-all font-mono">{run.runId.slice(0, 8)}</span></p>
      <p className="text-meta text-muted">{run.settledAt ? `Settled ${formatWhen(run.settledAt)} · ` : ""}{files}, {formatBytesShort(run.byteLength)}{run.cleanups ? ` · cleaned ${run.cleanups}×` : ""}</p>
      <ul className="mt-1 space-y-0.5" aria-label={`Retained files of run ${run.runId.slice(0, 8)}`}>
        {run.files.map((file) => (
          <li key={file.path} className="min-w-0 text-meta"><span className="break-all font-mono text-fg/90">{file.path}</span> <span className="text-muted">· {FILE_WORDS[file.kind] ?? file.kind} · {formatBytes(file.byteLength)}</span></li>
        ))}
      </ul>
      {asking ? (
        <div className="mt-1.5 space-y-1.5" role="group" aria-label={`Confirm removal for run ${run.runId.slice(0, 8)}`}>
          <p className="text-meta text-fg/90">Remove exactly the {files} listed above from this run&apos;s attempt directory? Artifacts, inputs and originals are not touched.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={onConfirm} className={buttonClass("danger", "xs")}>Confirm removal</button>
            <button type="button" onClick={onKeep} className={buttonClass("ghost", "xs")}>Keep them</button>
          </div>
        </div>
      ) : (
        <button type="button" disabled={working || removal.phase === "working"} onClick={onAsk} className={buttonClass("subtle", "xs", "mt-1.5")}>{working ? "Removing…" : `Remove ${files} (${formatBytesShort(run.byteLength)})`}</button>
      )}
    </li>
  );
}

export function RiemannStorage() {
  const [load, setLoad] = React.useState<Load>({ phase: "idle" });
  const [removal, setRemoval] = React.useState<Removal>({ phase: "idle" });

  const measure = React.useCallback(async () => {
    setLoad({ phase: "loading" });
    try {
      const response = await fetch("/api/riemann/storage", { cache: "no-store" });
      const body = await readJson(response);
      const view = response.ok ? parseStorageReport(body) : null;
      setLoad(view ? { phase: "ready", view } : { phase: "unreadable", reason: response.ok ? "The storage route answered with something that is not a storage report." : errorText(body, response.status) });
    } catch (error) {
      setLoad({ phase: "unreadable", reason: `The Studio server could not be reached (${error instanceof Error ? error.message : "network error"}).` });
    }
  }, []);

  const remove = async (runId: string) => {
    setRemoval({ phase: "working", runId });
    try {
      const response = await fetch(`/api/riemann/runs/${runId}/cleanup`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ apiVersion: RIEMANN_API_VERSION }) });
      const body = await readJson(response);
      const result = response.ok ? parseCleanup(body) : null;
      setRemoval(result ? { phase: "done", result } : { phase: "failed", runId, message: response.ok ? "The cleanup answer could not be read; measure again to see what is left." : errorText(body, response.status) });
    } catch (error) {
      setRemoval({ phase: "failed", runId, message: `The Studio server could not be reached (${error instanceof Error ? error.message : "network error"}); measure again to see what is left.` });
    }
    await measure();
  };

  const view = load.phase === "ready" ? load.view : null;
  return (
    <details className="min-w-0 rounded-xl border border-line/70 bg-panel/40 px-3 py-2" data-riemann-storage>
      <summary className="focusable cursor-pointer rounded text-meta font-semibold text-fg">Storage on this server</summary>
      <p className="mt-1 text-meta text-muted">What the Riemann store holds, and the partial or staging files a cancelled or failed run left in its own attempt directory. Nothing is removed automatically.</p>
      <button type="button" onClick={() => void measure()} disabled={load.phase === "loading"} className={buttonClass("subtle", "xs", "mt-1.5")}>{view ? "Measure again" : "Measure storage"}</button>
      <div className="mt-2 space-y-2" aria-busy={load.phase === "loading"}>
        {load.phase === "loading" && <p role="status" className="text-meta text-muted">Measuring the store.</p>}
        {load.phase === "unreadable" && <Notice tone="warning" title="Storage could not be read">{load.reason}</Notice>}
        {removal.phase === "done" && (
          <Notice tone="good" announce="polite" title={`Removed ${removal.result.removed.length} ${removal.result.removed.length === 1 ? "file" : "files"} (${formatBytes(removal.result.removedBytes)})`}>
            {removal.result.removed.length === 0 ? "Nothing was left to remove; nothing was recorded." : null}
            {removal.result.removed.map((e) => <span key={e.path} className="block break-all font-mono">{e.path} · {e.byteLength} bytes · sha-256 {e.sha256}</span>)}
            {removal.result.kept.map((e) => <span key={e.path} className="block break-all"><span className="font-mono">{e.path}</span> · {keptReasonWords(e.reason)}</span>)}
            {removal.result.recordId ? <span className="block text-muted">Recorded as cleanup {removal.result.recordId} beside the run&apos;s receipt (the receipt is unchanged).</span> : null}
          </Notice>
        )}
        {removal.phase === "failed" && <Notice tone="error" title="Nothing was confirmed removed">{removal.message}</Notice>}
        {view && (
          <>
            <FactList rows={[
              { key: "free", label: "Free space", value: view.filesystem ? `${formatBytesShort(view.filesystem.availableBytes)} of ${formatBytesShort(view.filesystem.totalBytes)}` : "Not reported" },
              { key: "objects", label: "Stored objects", value: view.onDisk ? `${view.onDisk.objects} · ${formatBytesShort(view.onDisk.byteLength)}` : "Not reported" },
              { key: "unrecorded", label: "Without a record", value: view.unrecorded ? `${view.unrecorded.objects} · ${formatBytesShort(view.unrecorded.byteLength)} (kept; never removed here)` : "Not reported" },
              { key: "uploads", label: "Upload staging", value: view.uploads ? `${view.uploads.stagingFiles} · ${formatBytesShort(view.uploads.byteLength)}` : "Not reported" },
              { key: "attempts", label: "Attempt folders", value: view.attempts ? `${view.attempts.directories} · ${formatBytesShort(view.attempts.byteLength)}${view.attempts.activeRuns ? ` · ${view.attempts.activeRuns} active` : ""}` : "Not reported" },
            ]} />
            <div>
              <p className="text-meta font-semibold text-fg">Artifacts by kind</p>
              {view.byKind.length === 0 ? <p className="text-meta text-muted">No artifact is recorded yet.</p> : (
                <ul className="mt-0.5 space-y-0.5">
                  {view.byKind.map((row) => <li key={`${row.kind}/${row.owner}`} className="text-meta text-fg/90">{row.kind}{row.owner !== "riemann" ? ` (${row.owner} reference)` : ""} · {row.records} {row.records === 1 ? "record" : "records"} · {formatBytesShort(row.byteLength)}</li>)}
                </ul>
              )}
            </div>
            <div>
              <p className="text-meta font-semibold text-fg">Retained by settled runs{view.retainedFiles ? ` · ${view.retainedFiles} ${view.retainedFiles === 1 ? "file" : "files"}, ${formatBytesShort(view.retainedBytes)}` : ""}</p>
              {view.retained.length === 0 ? <p className="text-meta text-muted">No settled run left partial or staging files.</p> : (
                <ul className="mt-0.5">
                  {view.retained.map((run) => (
                    <RetainedRun key={run.runId} run={run} removal={removal}
                      onAsk={() => setRemoval({ phase: "confirm", runId: run.runId })} onKeep={() => setRemoval({ phase: "idle" })} onConfirm={() => void remove(run.runId)} />
                  ))}
                </ul>
              )}
              {view.truncated && <p className="text-meta text-muted">Showing the first {view.retained.length} of {view.retainedRuns} runs.</p>}
            </div>
            {view.policy && <p className="text-meta text-muted">{view.policy}</p>}
          </>
        )}
      </div>
    </details>
  );
}
