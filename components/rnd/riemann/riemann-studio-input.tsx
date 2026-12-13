"use client";
import * as React from "react";
import { Select, buttonClass } from "@/components/ui/primitives";
import { LoadingLine, Notice } from "@/components/ui/workbench";
import { FactList, MonoBlock } from "@/components/rnd/riemann/riemann-kit";
import { parseServerArtifact, type ServerArtifact } from "@/lib/riemann/ui/bench";
import { errorText, formatBytes, newIdempotencyKey } from "@/lib/riemann/ui/view-model";
import { STUDIO_ARCHIVE_POLICY, parseStudioSource } from "@/lib/riemann/integrations/studio-ref";
import {
  buildStudioResolveRequest, parseStudioDetail, parseStudioExcluded, parseStudioProjects, parseStudioSources, studioCopyView,
  type StudioExcludedKind, type StudioProjectOption, type StudioSourceDetail, type StudioSourceOption,
} from "@/lib/riemann/ui/studio-input";

/**
 * STUDIO ARTIFACT as an Exports input (P11-T02). Reads only — GET /api/riemann/inputs/studio lists projects, then the
 * artifacts a project records, then describes the chosen one (its bytes read through the Studio owner and hashed) —
 * until the operator presses "Use as input", which sends exactly the previewed POST /api/riemann/inputs/resolve: the
 * exact bytes are copied into the Riemann store with their Studio source and SHA-256. The original is never moved or
 * changed, nothing is queued here, and a deep link (`?view=exports&source=studio:…`) only preselects and describes.
 */

type Phase<T> = { phase: "idle" | "loading" } | { phase: "ready"; value: T } | { phase: "unreadable"; reason: string };

async function readJson(response: Response): Promise<{ ok: boolean; status: number; body: unknown }> {
  let body: unknown = null;
  try { body = await response.json(); } catch { body = null; }
  return { ok: response.ok, status: response.status, body };
}

const network = (error: unknown) => `The Studio server could not be reached (${error instanceof Error ? error.message : "network error"}).`;
const missingRoute = (result: { status: number; body: unknown }) => result.status === 404 && !(result.body && typeof result.body === "object" && "error" in result.body);

export function StudioArtifactSource({ preselect, selectedId, onResolved }: { preselect: string | null; selectedId: string | null; onResolved: (artifact: ServerArtifact) => void }) {
  const preset = parseStudioSource(preselect);
  const [projects, setProjects] = React.useState<Phase<StudioProjectOption[]>>({ phase: "loading" });
  const [excluded, setExcluded] = React.useState<StudioExcludedKind[]>([]);
  const [projectId, setProjectId] = React.useState<string>(preset?.projectId ?? "");
  const [sources, setSources] = React.useState<Phase<StudioSourceOption[]>>({ phase: "idle" });
  const [detail, setDetail] = React.useState<Phase<StudioSourceDetail>>({ phase: "idle" });
  const [key, setKey] = React.useState<string>(() => newIdempotencyKey());
  const [status, setStatus] = React.useState<{ phase: "idle" | "working" | "failed" | "done"; message: string | null }>({ phase: "idle", message: null });

  const loadSources = React.useCallback(async (id: string) => {
    if (!id) { setSources({ phase: "idle" }); return; }
    setSources({ phase: "loading" });
    try {
      const result = await readJson(await fetch(`/api/riemann/inputs/studio?projectId=${encodeURIComponent(id)}`, { cache: "no-store" }));
      setSources(result.ok ? { phase: "ready", value: parseStudioSources(result.body) } : { phase: "unreadable", reason: missingRoute(result) ? "The Studio picker route is not installed on this server (HTTP 404)." : errorText(result.body, result.status) });
    } catch (error) { setSources({ phase: "unreadable", reason: network(error) }); }
  }, []);

  const describe = React.useCallback(async (source: string) => {
    setDetail({ phase: "loading" }); setKey(newIdempotencyKey()); setStatus({ phase: "idle", message: null });
    try {
      const result = await readJson(await fetch(`/api/riemann/inputs/studio?source=${encodeURIComponent(source)}`, { cache: "no-store" }));
      const parsed = result.ok ? parseStudioDetail(result.body) : null;
      setDetail(parsed ? { phase: "ready", value: parsed } : { phase: "unreadable", reason: result.ok ? "The picker answered without a description." : errorText(result.body, result.status) });
    } catch (error) { setDetail({ phase: "unreadable", reason: network(error) }); }
  }, []);

  /* Mount: read the projects; a deep link also reads its project's artifacts and describes the preselected one. */
  const presetSource = preset ? preselect : null;
  React.useEffect(() => {
    let live = true;
    (async () => {
      try {
        const result = await readJson(await fetch("/api/riemann/inputs/studio", { cache: "no-store" }));
        if (!live) return;
        setProjects(result.ok ? { phase: "ready", value: parseStudioProjects(result.body) } : { phase: "unreadable", reason: missingRoute(result) ? "The Studio picker route is not installed on this server (HTTP 404)." : errorText(result.body, result.status) });
        if (result.ok) setExcluded(parseStudioExcluded(result.body));
      } catch (error) { if (live) setProjects({ phase: "unreadable", reason: network(error) }); }
    })();
    return () => { live = false; };
  }, []);
  React.useEffect(() => {
    if (!presetSource) return;
    const ref = parseStudioSource(presetSource);
    if (ref?.projectId) void loadSources(ref.projectId);
    void describe(presetSource);
  }, [presetSource, loadSources, describe]);

  const chooseProject = (id: string) => { setProjectId(id); setDetail({ phase: "idle" }); setStatus({ phase: "idle", message: null }); void loadSources(id); };

  const chosen = detail.phase === "ready" ? detail.value : null;
  const resolve = async () => {
    if (!chosen) return;
    setStatus({ phase: "working", message: null });
    try {
      const result = await readJson(await fetch("/api/riemann/inputs/resolve", {
        method: "POST", headers: { "content-type": "application/json", "idempotency-key": key }, body: JSON.stringify(buildStudioResolveRequest(chosen)),
      }));
      const artifact = result.ok ? parseServerArtifact(result.body) : null;
      if (!artifact) {
        setStatus({ phase: "failed", message: missingRoute(result) ? "The resolve route is not installed on this server (HTTP 404)." : errorText(result.body, result.status) });
        return;
      }
      setStatus({ phase: "done", message: `Copied as input ${artifact.artifactId.slice(0, 8)}: the exact ${formatBytes(artifact.byteLength)} are in the Riemann store with their Studio source; the original is unchanged.` });
      onResolved({ ...artifact, label: chosen.label, provenance: { kind: "studio artifact copy", schema: "riemann-studio-artifact-copy/v1", source: chosen.source, projectId: chosen.projectId, sourceSha256: chosen.sha256, fileName: chosen.fileName } });
    } catch (error) {
      setStatus({ phase: "failed", message: `${network(error)} Pressing again resends the same request under the same key.` });
    }
  };

  const projectItems = projects.phase === "ready" ? projects.value : [];
  const rows = sources.phase === "ready" ? sources.value : [];
  return (
    <div className="min-w-0 space-y-2 rounded-lg border border-line/70 bg-panel-2/20 p-2.5" data-riemann-studio-source>
      <p className="text-meta text-muted">{STUDIO_ARCHIVE_POLICY}</p>
      {projects.phase === "loading" || projects.phase === "idle" ? <LoadingLine>Reading Studio projects.</LoadingLine>
        : projects.phase === "unreadable" ? <Notice tone="warning" title="Studio projects could not be read">{projects.reason}</Notice>
          : projectItems.length === 0 ? <p className="text-meta text-muted">Unavailable: there are no Studio projects on this server, so there is no Studio artifact to archive. A fresh installation has none.</p>
            : (
              <label className="block min-w-0 space-y-1 text-meta">
                <span className="font-semibold text-fg">Studio project</span>
                <Select size="sm" className="min-w-0" value={projectId} onChange={(event) => chooseProject(event.currentTarget.value)}>
                  <option value="">Choose a project…</option>
                  {projectItems.map((item) => <option key={item.projectId} value={item.projectId}>{item.name} · {item.shotCount} {item.shotCount === 1 ? "shot" : "shots"}</option>)}
                </Select>
              </label>
            )}
      {sources.phase === "loading" && <LoadingLine>Reading the artifacts this project records.</LoadingLine>}
      {sources.phase === "unreadable" && <Notice tone="warning" title="The project could not be read">{sources.reason}</Notice>}
      {sources.phase === "ready" && rows.length === 0 && <p className="text-meta text-muted">Unavailable: this project records no still, clip, take, master, song or Run receipt yet.</p>}
      {rows.length > 0 && (
        <ul className="grid max-h-72 min-w-0 gap-1.5 overflow-y-auto" role="radiogroup" aria-label="Studio artifact">
          {rows.map((row) => {
            const on = chosen?.source === row.source;
            return (
              <li key={row.source} className="min-w-0">
                <button type="button" role="radio" aria-checked={on} disabled={!row.available} title={row.reason ?? undefined} onClick={() => { void describe(row.source); }}
                  className={`focusable flex w-full min-w-0 flex-col items-start gap-0.5 rounded-md border px-2.5 py-1.5 text-left text-meta disabled:cursor-not-allowed disabled:opacity-50 ${on ? "border-accent/60 bg-accent/5 text-fg" : "border-line text-muted hover:text-fg"}`}>
                  <span className="break-words font-semibold text-fg">{row.label}</span>
                  <span className="break-all">{row.fileName}{row.byteLength ? ` · ${formatBytes(row.byteLength)}` : ""}{row.available ? "" : ` · unavailable: ${row.reason ?? "not readable"}`}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {detail.phase === "loading" && <LoadingLine>Reading the artifact through its Studio owner and hashing its bytes.</LoadingLine>}
      {detail.phase === "unreadable" && <Notice tone="warning" title="The artifact could not be read">{detail.reason}</Notice>}
      {chosen && (
        <div className="space-y-1.5">
          <FactList rows={[
            { label: "Studio artifact", value: chosen.label },
            { label: "Owner record", value: chosen.owner },
            { label: "File", value: `${chosen.fileName} · ${chosen.mediaType}`, mono: true },
            { label: "Bytes", value: formatBytes(chosen.byteLength) },
            { label: "SHA-256 (read now)", value: chosen.sha256, mono: true },
          ]} />
          {chosen.resolvedArtifactId && <p className="text-meta text-muted">These exact bytes were archived before as input {chosen.resolvedArtifactId.slice(0, 8)}; using them again reuses that copy.</p>}
          <MonoBlock label="Exactly what Use as input sends">{`POST /api/riemann/inputs/resolve\nIdempotency-Key: ${key}\n\n${JSON.stringify(buildStudioResolveRequest(chosen), null, 2)}`}</MonoBlock>
          <button type="button" disabled={status.phase === "working"} onClick={() => { void resolve(); }} className={buttonClass("subtle", "sm")}>{status.phase === "working" ? "Copying…" : selectedId && status.phase === "done" ? "Resolved" : "Use as input"}</button>
          {status.phase === "failed" && status.message && <Notice tone="error" title="Not resolved">{status.message}</Notice>}
          {status.phase === "done" && status.message && <Notice tone="good" announce="polite">{status.message}</Notice>}
        </div>
      )}
      {excluded.length > 0 && (
        <ul className="space-y-0.5 text-meta text-muted" aria-label="Studio data not offered here">
          {excluded.map((item) => <li key={item.kind} className="break-words"><span className="font-semibold text-fg/80">Not offered: {item.kind.replace(/-/g, " ")}.</span> {item.reason}</li>)}
        </ul>
      )}
    </div>
  );
}

/**
 * A finished pack or restore whose bytes came from a Studio artifact links back to that exact source: a pack names the
 * Studio copy it read; a restore names it only when the restored bytes EQUAL the copy's recorded source SHA-256.
 */
export function StudioSourceNote({ restore, inputId, outputSha256, library }: { restore: boolean; inputId: string | null; outputSha256: string | null; library: readonly ServerArtifact[] }) {
  const origin = restore
    ? library.find((item) => outputSha256 !== null && studioCopyView(item.provenance)?.sourceSha256 === outputSha256) ?? null
    : library.find((item) => item.artifactId === inputId) ?? null;
  const copy = origin ? studioCopyView(origin.provenance) : null;
  if (!origin || !copy) return null;
  return (
    <p className="break-words text-meta text-fg/90" data-riemann-studio-origin>
      {restore ? "Restored bytes equal, byte for byte, the Studio source " : "Archived from the Studio source "}
      <span className="font-semibold">{origin.label ?? copy.fileName ?? copy.source}</span> (SHA-256 <span className="break-all font-mono">{copy.sourceSha256}</span>).
      {restore ? " This is a new file; nothing in the project was replaced." : " The original stays in the project, unchanged."}
      {copy.projectId && <> <a href={`/projects/${encodeURIComponent(copy.projectId)}`} className="focusable rounded text-accent hover:underline">Open its project</a></>}
    </p>
  );
}
