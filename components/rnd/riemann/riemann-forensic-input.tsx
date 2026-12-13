"use client";
import * as React from "react";
import { Select, buttonClass } from "@/components/ui/primitives";
import { LoadingLine, Notice } from "@/components/ui/workbench";
import { MonoBlock, StatusChip } from "@/components/rnd/riemann/riemann-kit";
import { parseServerArtifact, type ServerArtifact } from "@/lib/riemann/ui/bench";
import { errorText, formatBytes, newIdempotencyKey } from "@/lib/riemann/ui/view-model";
import {
  buildResolveRequest, forensicExportsOf, forensicRestoreView, parseForensicCases,
  type ForensicCaseOption, type ForensicExportOption, type ForensicRestoreView,
} from "@/lib/riemann/ui/forensic-wrapper";

/**
 * FORENSICS EXPORT (FINALIZED) as an Exports input (P12). Reads the existing Forensics listing the Forensics UI uses —
 * GET /api/forensics/cases, then GET /api/forensics/cases/[id] and the exports its audit records — and, on the
 * operator's press, resolves one through POST /api/riemann/inputs/resolve with its export ID and recorded SHA-256 (the
 * exact request is shown first). The resolved reference becomes the chosen input; nothing is copied and nothing is
 * queued here. Every unavailable state says why.
 */

type Phase<T> = { phase: "idle" | "loading" } | { phase: "ready"; items: T[] } | { phase: "unreadable"; reason: string };

async function readJson(response: Response): Promise<{ ok: boolean; status: number; body: unknown }> {
  let body: unknown = null;
  try { body = await response.json(); } catch { body = null; }
  return { ok: response.ok, status: response.status, body };
}

/** A Forensics route's own error string, or the status. */
function forensicsError(body: unknown, status: number): string {
  const error = body && typeof body === "object" ? (body as { error?: unknown }).error : null;
  if (typeof error === "string" && error.trim()) return error;
  return status === 404 ? "The Forensics route is not installed on this server (HTTP 404)." : `The Forensics route answered HTTP ${status}.`;
}

export function ForensicExportSource({ selectedId, onResolved }: { selectedId: string | null; onResolved: (artifact: ServerArtifact) => void }) {
  const [cases, setCases] = React.useState<Phase<ForensicCaseOption>>({ phase: "loading" });
  const [caseId, setCaseId] = React.useState<string>("");
  const [exports, setExports] = React.useState<Phase<ForensicExportOption>>({ phase: "idle" });
  const [chosen, setChosen] = React.useState<ForensicExportOption | null>(null);
  const [key, setKey] = React.useState<string>(() => newIdempotencyKey());
  const [status, setStatus] = React.useState<{ phase: "idle" | "working" | "failed" | "done"; message: string | null }>({ phase: "idle", message: null });

  React.useEffect(() => {
    let live = true;
    (async () => {
      try {
        const result = await readJson(await fetch("/api/forensics/cases", { cache: "no-store" }));
        if (!live) return;
        setCases(result.ok ? { phase: "ready", items: parseForensicCases(result.body) } : { phase: "unreadable", reason: forensicsError(result.body, result.status) });
      } catch (error) {
        if (live) setCases({ phase: "unreadable", reason: `The Studio server could not be reached (${error instanceof Error ? error.message : "network error"}).` });
      }
    })();
    return () => { live = false; };
  }, []);

  const chooseCase = async (id: string) => {
    setCaseId(id); setChosen(null); setStatus({ phase: "idle", message: null });
    if (!id) { setExports({ phase: "idle" }); return; }
    setExports({ phase: "loading" });
    try {
      const result = await readJson(await fetch(`/api/forensics/cases/${encodeURIComponent(id)}`, { cache: "no-store" }));
      setExports(result.ok ? { phase: "ready", items: forensicExportsOf(result.body) } : { phase: "unreadable", reason: forensicsError(result.body, result.status) });
    } catch (error) {
      setExports({ phase: "unreadable", reason: `The Studio server could not be reached (${error instanceof Error ? error.message : "network error"}).` });
    }
  };
  const choose = (row: ForensicExportOption) => { setChosen(row); setKey(newIdempotencyKey()); setStatus({ phase: "idle", message: null }); };

  const resolve = async () => {
    if (!chosen) return;
    setStatus({ phase: "working", message: null });
    try {
      const result = await readJson(await fetch("/api/riemann/inputs/resolve", {
        method: "POST", headers: { "content-type": "application/json", "idempotency-key": key }, body: JSON.stringify(buildResolveRequest(chosen)),
      }));
      const artifact = result.ok ? parseServerArtifact(result.body) : null;
      if (!artifact) {
        const missing = result.status === 404 && !(result.body && typeof result.body === "object" && "error" in result.body);
        setStatus({ phase: "failed", message: missing ? "The resolve route is not installed on this server (HTTP 404)." : errorText(result.body, result.status) });
        return;
      }
      setStatus({ phase: "done", message: `Resolved as input ${artifact.artifactId.slice(0, 8)}: the sealed bytes stay with Forensics and were verified, not copied.` });
      onResolved({ ...artifact, label: `Forensics export ${chosen.exportId.slice(0, 8)}`, provenance: { kind: "forensics export reference", exportId: chosen.exportId } });
    } catch (error) {
      setStatus({ phase: "failed", message: `The Studio server could not be reached (${error instanceof Error ? error.message : "network error"}). Pressing again resends the same request under the same key.` });
    }
  };

  const caseItems = cases.phase === "ready" ? cases.items : [];
  const rows = exports.phase === "ready" ? exports.items : [];
  return (
    <div className="min-w-0 space-y-2 rounded-lg border border-line/70 bg-panel-2/20 p-2.5">
      <p className="text-meta text-muted">Only a finalized export resolves: its record is immutable and its bytes are verified against the recorded archive SHA-256 through Forensics. The wrapper is a storage/transport transformation of exactly those bytes, not a new forensic observation, and it adds no originals the export omitted.</p>
      {cases.phase === "loading" || cases.phase === "idle" ? <LoadingLine>Reading Forensics cases.</LoadingLine>
        : cases.phase === "unreadable" ? <Notice tone="warning" title="Forensics cases could not be read">{cases.reason}</Notice>
          : caseItems.length === 0 ? <p className="text-meta text-muted">Unavailable: there are no Forensics cases on this server, so there is no finalized export to wrap. Create and export one in the Forensics Lab first.</p>
            : (
              <label className="block min-w-0 space-y-1 text-meta">
                <span className="font-semibold text-fg">Forensics case</span>
                <Select size="sm" className="min-w-0" value={caseId} onChange={(event) => { void chooseCase(event.currentTarget.value); }}>
                  <option value="">Choose a case…</option>
                  {caseItems.map((item) => <option key={item.caseId} value={item.caseId}>{item.title}{item.status && item.status !== "open" ? ` (${item.status})` : ""}</option>)}
                </Select>
              </label>
            )}
      {exports.phase === "loading" && <LoadingLine>Reading the exports this case recorded.</LoadingLine>}
      {exports.phase === "unreadable" && <Notice tone="warning" title="The case could not be read">{exports.reason}</Notice>}
      {exports.phase === "ready" && rows.length === 0 && <p className="text-meta text-muted">Unavailable: this case has no finalized export yet. Export a sealed receipt in Forensics first.</p>}
      {rows.length > 0 && (
        <ul className="space-y-1.5" role="radiogroup" aria-label="Finalized Forensics export">
          {rows.map((row) => {
            const on = chosen?.exportId === row.exportId;
            return (
              <li key={row.exportId} className="min-w-0">
                <button type="button" role="radio" aria-checked={on} onClick={() => choose(row)} className={`focusable flex w-full min-w-0 flex-col items-start gap-0.5 rounded-md border px-2.5 py-1.5 text-left text-meta ${on ? "border-accent/60 bg-accent/5 text-fg" : "border-line text-muted hover:text-fg"}`}>
                  <span className="break-words font-semibold text-fg">{row.kind} · {row.byteLength ? formatBytes(row.byteLength) : "size not recorded"}{row.includeOriginals === null ? "" : row.includeOriginals ? " · originals included" : " · originals omitted"}</span>
                  <span className="break-all font-mono">Export {row.exportId}</span>
                  <span className="break-all font-mono">SHA-256 {row.sha256}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {chosen && (
        <div className="space-y-1.5">
          <MonoBlock label="Exactly what Use as input sends">{`POST /api/riemann/inputs/resolve\nIdempotency-Key: ${key}\n\n${JSON.stringify(buildResolveRequest(chosen), null, 2)}`}</MonoBlock>
          <button type="button" disabled={status.phase === "working"} onClick={() => { void resolve(); }} className={buttonClass("subtle", "sm")}>{status.phase === "working" ? "Verifying…" : selectedId && status.phase === "done" ? "Resolved" : "Use as input"}</button>
          {status.phase === "failed" && status.message && <Notice tone="error" title="Not resolved">{status.message}</Notice>}
          {status.phase === "done" && status.message && <Notice tone="good" announce="polite">{status.message}</Notice>}
        </div>
      )}
    </div>
  );
}

/** The three separate results of a wrapped-export restore, and its verdict; nothing for any other run. */
export function ForensicRestoreRows({ run }: { run: { forensicRestore?: unknown } | null }) {
  const view: ForensicRestoreView | null = forensicRestoreView(run);
  if (!view) return null;
  return (
    <div className="space-y-2" aria-label="Forensics bundle verification">
      <ul className="space-y-2">
        {view.rows.map((row) => (
          <li key={row.id} className="min-w-0 rounded-md border border-line/70 bg-panel-2/30 p-2">
            <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-meta font-semibold text-fg">{row.title}</span><StatusChip tone={row.tone}>{row.label}</StatusChip></div>
            <p className="mt-1 break-words text-meta text-muted">{row.detail}</p>
          </li>
        ))}
      </ul>
      <Notice tone={view.valid ? "good" : "warning"} announce="none" title={view.valid ? "Bundle valid" : "Bundle not valid"}>{view.verdict}</Notice>
      {view.verifierLimitations && <p className="break-words text-meta text-fg/90">Verifier&apos;s own limitation: {view.verifierLimitations}</p>}
    </div>
  );
}
