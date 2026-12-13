"use client";

import { COMFY_EVENTS_URL } from "@/lib/comfy/events-url";

import { useEffect, useRef, useState } from "react";

import { EasyCharacterReferenceComparison } from "@/components/cast/character-side-profile-workbench";
import { Badge, Button, Heading, OVERLAY, overlaySurface, Spinner } from "@/components/ui/primitives";
import { Portal } from "@/components/ui/portal";
import {
  decideCharacterLookWorkflow,
  generateCharacterLookWorkflow,
  getCharacterLookWorkflow,
  viewUrl,
  type CharacterLookWorkflowProjection,
} from "@/lib/api-client";
import type { Character, CharacterLook } from "@/lib/projects/types";
import { cn, formatClock } from "@/lib/utils";

interface CharacterLookWorkbenchProps {
  character: Character;
  look: CharacterLook;
  onClose(): void;
  onCharacterChange(character: Character): void;
}

function activePhase(phase: CharacterLookWorkflowProjection["phase"] | null): boolean {
  return phase === "admitting"
    || phase === "queued"
    || phase === "rendering"
    || phase === "finalizing";
}

function transientFetchFailure(caught: unknown): boolean {
  return caught instanceof TypeError && /fetch|network|load failed/i.test(caught.message);
}

interface LookLiveTelemetry {
  connected: boolean;
  value: number | null;
  max: number | null;
  node: string | null;
  updatedAt: number;
  now: number;
  gpu: {
    available: boolean;
    utilGpu?: number | null;
    memUsedMB?: number | null;
    memTotalMB?: number | null;
    tempC?: number | null;
  } | null;
}

/** Ephemeral terminal-like facts; the durable Run remains authoritative. */
function useLookLiveTelemetry(runId: string | null, enabled: boolean): LookLiveTelemetry {
  const [connected, setConnected] = useState(false);
  const [value, setValue] = useState<number | null>(null);
  const [max, setMax] = useState<number | null>(null);
  const [node, setNode] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [gpu, setGpu] = useState<LookLiveTelemetry["gpu"]>(null);

  useEffect(() => {
    setConnected(false);
    setValue(null);
    setMax(null);
    setNode(null);
    setUpdatedAt(0);
    if (!runId || !enabled) return;
    const events = new EventSource(COMFY_EVENTS_URL);
    events.onopen = () => setConnected(true);
    events.onerror = () => setConnected(false);
    events.onmessage = (event) => {
      try {
        const message = JSON.parse(event.data) as {
          type?: string;
          data?: Record<string, unknown>;
        };
        const data = message.data ?? {};
        const promptId = data.prompt_id ?? data.promptId;
        if (promptId !== runId) return;
        const timestamp = Date.now();
        if (message.type === "progress") {
          if (typeof data.value === "number") setValue(data.value);
          if (typeof data.max === "number" && data.max > 0) setMax(data.max);
        } else if (message.type === "executing") {
          setNode(typeof data.node === "string" ? data.node : null);
        } else if (message.type === "execution_start") {
          setValue(null);
          setMax(null);
          setNode(null);
        } else if (
          message.type === "execution_success"
          || message.type === "execution_error"
          || message.type === "execution_interrupted"
        ) {
          setNode(null);
        } else {
          return;
        }
        setUpdatedAt(timestamp);
      } catch {
        // Malformed relay events are ignored; polling still owns lifecycle state.
      }
    };
    return () => events.close();
  }, [enabled, runId]);

  useEffect(() => {
    if (!runId || !enabled) return;
    let current = true;
    const pollGpu = () => {
      void fetch("/api/gpu", { cache: "no-store" })
        .then((response) => response.json())
        .then((next: LookLiveTelemetry["gpu"]) => {
          if (current) setGpu(next);
        })
        .catch(() => undefined);
    };
    pollGpu();
    const gpuTimer = window.setInterval(pollGpu, 3_000);
    const clockTimer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => {
      current = false;
      window.clearInterval(gpuTimer);
      window.clearInterval(clockTimer);
    };
  }, [enabled, runId]);

  return { connected, value, max, node, updatedAt, now, gpu };
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 justify-between gap-2">
      <dt className="shrink-0 text-muted">{label}</dt>
      <dd className="truncate text-fg" title={value}>{value}</dd>
    </div>
  );
}

function LookRunTelemetry({
  projection,
  live,
}: {
  projection: CharacterLookWorkflowProjection;
  live: LookLiveTelemetry;
}) {
  const run = projection.run;
  if (!run) return null;
  const percent = live.value !== null && live.max
    ? Math.min(100, Math.round((live.value / live.max) * 100))
    : null;
  const startedAt = run.startedAt ?? run.createdAt;
  const elapsed = Math.max(0, Math.floor((live.now - Date.parse(startedAt)) / 1_000));
  return (
    <div className={cn(overlaySurface("selected"), "mx-auto mt-4 w-full max-w-xl p-3 text-left")}>
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-xs font-medium text-accent">
          <span className="size-2 animate-pulse rounded-full bg-accent" />
          {projection.phase === "rendering" ? "GPU rendering" : "Waiting for guarded GPU"}
        </span>
        <span className="font-mono text-meta text-muted">{formatClock(elapsed)}</span>
      </div>
      <div className="mt-3 flex items-baseline justify-between gap-3 font-mono">
        <span className="text-2xl text-fg">{percent === null ? "…" : `${percent}%`}</span>
        <span className="text-2xs text-muted">
          {live.value !== null && live.max
            ? `sampler step ${live.value}/${live.max}`
            : projection.phase === "rendering"
              ? "model loading or waiting for sampler"
              : projection.phase}
        </span>
      </div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-panel-2">
        <div
          className="h-full rounded-full bg-accent transition-[width] duration-300"
          style={{ width: `${percent ?? (projection.phase === "rendering" ? 3 : 1)}%` }}
        />
      </div>
      <dl className="mt-3 grid gap-x-4 gap-y-1 border-t border-line pt-2 font-mono text-2xs sm:grid-cols-2">
        <Fact label="Run" value={run.id} />
        <Fact label="Seed" value={`${run.seed} · recorded`} />
        <Fact label="Ledger" value={`${projection.phase} · ${run.status}`} />
        <Fact label="Live feed" value={live.connected ? "connected" : "reconnecting"} />
        <Fact label="Node" value={live.node ?? "—"} />
        <Fact label="GPU" value={live.gpu?.available ? `${live.gpu.utilGpu ?? "–"}%` : "unavailable"} />
        <Fact
          label="VRAM"
          value={live.gpu?.available && live.gpu.memUsedMB != null
            ? `${Math.round(live.gpu.memUsedMB)} / ${Math.round(live.gpu.memTotalMB ?? 0)} MB`
            : "—"}
        />
        <Fact label="GPU temp" value={live.gpu?.available && live.gpu.tempC != null ? `${live.gpu.tempC}°C` : "—"} />
        <Fact
          label="Last event"
          value={live.updatedAt > 0
            ? `${Math.max(0, Math.floor((live.now - live.updatedAt) / 1_000))}s ago`
            : "waiting"}
        />
      </dl>
      <p className="mt-2 text-center text-2xs text-muted">
        Safe to close. This Run continues in the background; reopen Generate to reconnect.
      </p>
    </div>
  );
}

function GenerationProof({ projection }: { projection: CharacterLookWorkflowProjection }) {
  const run = projection.run;
  const candidate = projection.candidate;
  if (!run || !candidate) return null;
  const currentSha = run.currentImageSha256 ?? run.fullBodySha256;
  const sameBytes = currentSha === candidate.sha256;
  return (
    <div className="rounded-lg border border-line bg-black/25 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-2xs font-medium uppercase tracking-wider text-muted">Generation proof</span>
        <Badge tone={sameBytes ? "warm" : "good"}>
          {sameBytes ? "Identical file bytes" : "Different file bytes · pixels may match"}
        </Badge>
      </div>
      <dl className="mt-2 grid gap-x-5 gap-y-1.5 font-mono text-2xs sm:grid-cols-2">
        <Fact label="Drawn by" value={run.recipeId === "character-look-klein" ? "FLUX.2 klein base (two references)" : "Qwen-Image-Edit 2511 (two references)"} />
        <Fact label="Recipe" value={`${run.recipeId}@${run.recipeVersion}`} />
        <Fact label="Seed" value={`${run.seed} · recorded`} />
        <Fact label="Run" value={run.id} />
        <Fact label="Plan SHA" value={run.planSha256} />
        <Fact label="Headshot SHA" value={run.headshotSha256} />
        <Fact label="Full Body SHA" value={run.fullBodySha256} />
        <Fact label="Current image SHA" value={currentSha} />
        <Fact label="New image SHA" value={candidate.sha256} />
        <Fact label="Output receipt" value={candidate.outputReceiptEventId} />
        <Fact label="Bytes" value={candidate.byteLength.toLocaleString()} />
      </dl>
      {typeof boundWords(run) === "string" && (
        <div className="mt-2">
          <p className="text-2xs font-medium uppercase tracking-wider text-muted">The words this Run bound</p>
          <p className="mt-1 whitespace-pre-wrap break-words rounded-md border border-line bg-black/30 p-2 font-mono text-2xs text-fg/90">{boundWords(run)}</p>
        </div>
      )}
      <p className="mt-2 text-2xs text-muted">
        File SHA includes container metadata. A different SHA does not prove visible pixels changed.
      </p>
    </div>
  );
}

function boundWords(run: NonNullable<CharacterLookWorkflowProjection["run"]>): string | null {
  const prompt = run.bindings?.find((binding) => binding.slotId === "prompt")?.value;
  return typeof prompt === "string" ? prompt : null;
}

/**
 * WHAT GENERATE SENDS, BEFORE IT IS SENT (2026-09-29, owner: "lets make sure the look plans is cutting
 * edge too"). The lane this machine draws with (klein on the DGX Spark, Qwen on the 5090), the two
 * pictures in the order the lane binds them, and the exact words, read from the server's own projection
 * so the page never guesses them. Nothing here is sent: Generate is the only request.
 */
function LookLanePanel({ character, projection }: { character: Character; projection: CharacterLookWorkflowProjection }) {
  const lane = projection.lane;
  if (!lane) return null;
  const pictures = lane.pictures.map((which) => ({
    which,
    ref: which === "full body" ? character.views?.body ?? null : character.views?.headshot ?? null,
  }));
  return (
    <section aria-label="What Generate sends" className="space-y-2 rounded-lg border border-line bg-black/25 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-2xs font-medium uppercase tracking-wider text-muted">What Generate sends</span>
        <Badge tone={lane.engine === "flux2-klein-base" ? "accent" : "muted"}>{`Drawn here by ${lane.label}`}</Badge>
      </div>
      <div className="flex flex-wrap gap-3">
        {pictures.map((picture, index) => (
          <div key={picture.which} className="flex items-center gap-2">
            {picture.ref && (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img src={viewUrl(picture.ref)} alt={`Image ${index + 1}: ${picture.which}`} className="h-20 w-16 rounded border border-line bg-black/40 object-contain" />
            )}
            <div className="text-2xs">
              <p className="text-fg">{`Image ${index + 1} · ${character.name}'s ${picture.which}`}</p>
              <p className="text-muted">{picture.which === "full body" ? "re-dressed: body, pose and framing kept" : "the face"}</p>
            </div>
          </div>
        ))}
        {lane.canvas && <p className="self-center text-2xs text-muted">{`${lane.canvas.width}×${lane.canvas.height}`}</p>}
      </div>
      {lane.words ? (
        <p className="whitespace-pre-wrap break-words rounded-md border border-line bg-black/30 p-2 font-mono text-2xs text-fg/90">{lane.words}</p>
      ) : (
        <p className="text-2xs text-warm">Save a description in the Look Plan first: it is the wardrobe these words carry.</p>
      )}
      <p className="text-3xs text-muted">
        {lane.engine === "flux2-klein-base"
          ? "Your description is bound verbatim inside these words, which name both pictures and say only what should be there. A new lane: its first looks are its qualification, so judge each one before you use it."
          : "Your description is bound verbatim inside the Recipe's words."}
      </p>
    </section>
  );
}

export function CharacterLookWorkbench({
  character,
  look,
  onClose,
  onCharacterChange,
}: CharacterLookWorkbenchProps) {
  const [projection, setProjection] = useState<CharacterLookWorkflowProjection | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<"generate" | "discard" | "use" | null>(null);
  const actionPending = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [connectionNotice, setConnectionNotice] = useState<string | null>(null);
  const running = activePhase(projection?.phase ?? null);
  const runId = projection?.run?.id ?? null;
  const live = useLookLiveTelemetry(runId, running);
  const currentRef = projection?.look.image
    ?? look.image
    ?? projection?.character.views?.body
    ?? character.views?.body
    ?? null;
  const currentSrc = currentRef ? viewUrl(currentRef) : null;

  useEffect(() => {
    let current = true;
    let timer: number | undefined;
    const refresh = async () => {
      try {
        const next = await getCharacterLookWorkflow(character.id, look.id);
        if (!current) return;
        setProjection(next);
        setLoading(false);
        setConnectionNotice(null);
        if (activePhase(next.phase)) {
          timer = window.setTimeout(refresh, 2_000);
        }
      } catch (caught) {
        if (!current) return;
        setLoading(false);
        if (transientFetchFailure(caught)) {
          setConnectionNotice("Connection interrupted. The Run is still durable; reconnecting…");
          timer = window.setTimeout(refresh, 2_000);
        } else {
          setError(caught instanceof Error ? caught.message : "Could not load Character Look Run.");
        }
      }
    };
    void refresh();
    return () => {
      current = false;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [character.id, look.id, runId]);

  async function generate() {
    if (actionPending.current) return;
    actionPending.current = true;
    setBusy("generate");
    setError(null);
    try {
      const next = await generateCharacterLookWorkflow(character.id, look.id);
      setProjection(next);
      onCharacterChange(next.character);
    } catch (caught) {
      if (transientFetchFailure(caught)) {
        setConnectionNotice("Connection interrupted. Checking whether the Run was admitted…");
        try {
          const observed = await getCharacterLookWorkflow(character.id, look.id);
          setProjection(observed);
          onCharacterChange(observed.character);
        } catch {
          setError("The Run may still be durable. Close and reopen Generate to reconnect without submitting twice.");
        }
      } else {
        setError(caught instanceof Error ? caught.message : "Could not generate Character Look.");
      }
    } finally {
      actionPending.current = false;
      setBusy(null);
    }
  }

  async function decide(decision: "discard" | "use-new") {
    if (!projection?.run || actionPending.current) return;
    actionPending.current = true;
    setBusy(decision === "discard" ? "discard" : "use");
    setError(null);
    try {
      const next = await decideCharacterLookWorkflow({
        characterId: character.id,
        lookId: look.id,
        runId: projection.run.id,
        decision,
      });
      setProjection(next);
      onCharacterChange(next.character);
      if (decision === "use-new") onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not record Character Look decision.");
    } finally {
      actionPending.current = false;
      setBusy(null);
    }
  }

  const candidateReady = projection?.phase === "completed" && !!projection.candidate;
  const canGenerate = !!projection
    && !running
    && projection.phase !== "completed";

  return (
    <Portal>
      <div className="fixed inset-0 z-50 grid place-items-center bg-black/85 p-3 sm:p-5" role="presentation">
        <section
          role="dialog"
          aria-modal="true"
          aria-labelledby="character-look-workbench-title"
          className={cn(OVERLAY, "max-h-[calc(100vh-1.5rem)] w-full max-w-5xl overflow-y-auto")}
        >
          <header className="flex items-start justify-between gap-3 border-b border-line px-4 py-3">
            <div>
              <Badge tone="accent">Easy</Badge>
              <Heading id="character-look-workbench-title" as="h2" className="mt-1">
                {candidateReady ? `Compare ${look.name}` : `Generate ${look.name}`}
              </Heading>
              <p className="mt-1 text-meta text-muted">
                {candidateReady
                  ? "The current image stays active until you explicitly Use New."
                  : running
                    ? "This durable Run continues if you close the window. Reopen Generate to reconnect."
                    : `Uses the confirmed Front Headshot, Front Full-Body, and exact saved Look Plan${projection?.lane ? `, drawn here by ${projection.lane.label}` : ""}.`}
              </p>
            </div>
            <button type="button" onClick={onClose} className="focusable rounded px-2 py-1 text-muted hover:text-fg">✕</button>
          </header>

          <div className="space-y-3 p-4">
            {(loading || running) && currentSrc && (
              <div className="relative h-[min(62vh,640px)] min-h-72 overflow-hidden rounded-lg border border-line bg-black/40">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={currentSrc} alt={`Current ${look.name}`} draggable={false} className="h-full w-full select-none object-contain" />
                <Badge tone="good" className="absolute left-3 top-3">Current</Badge>
                <div className="absolute inset-0 grid place-items-center bg-black/65 p-6">
                  {loading && !projection ? (
                    <span className="flex items-center gap-2 text-sm text-accent"><Spinner /> Preparing…</span>
                  ) : projection ? (
                    <LookRunTelemetry projection={projection} live={live} />
                  ) : null}
                </div>
              </div>
            )}

            {candidateReady && projection.candidate && currentSrc && (
              <>
                <EasyCharacterReferenceComparison
                  currentSrc={currentSrc}
                  newSrc={projection.candidate.href}
                  targetLabel={look.name}
                />
                <GenerationProof projection={projection} />
                {!projection.sourceCurrent && (
                  <p className="rounded-md border border-warm/40 bg-warm/10 px-3 py-2 text-xs text-warm">
                    The Look Plan or baseline selection changed after this Run. Discard it and generate from the current state.
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="ghost" disabled={!!busy} onClick={() => void decide("discard")}>
                    {busy === "discard" ? <Spinner /> : null} Discard
                  </Button>
                  <Button
                    className="ml-auto"
                    variant="primary"
                    disabled={!!busy || !projection.sourceCurrent}
                    onClick={() => void decide("use-new")}
                  >
                    {busy === "use" ? <Spinner /> : null} Use New
                  </Button>
                </div>
                <p className="text-2xs text-muted">
                  Discard records the rejected result and changes nothing. Use New archives the prior Look image, then adopts these exact receipt-bound bytes.
                </p>
              </>
            )}

            {!loading && !running && !candidateReady && currentSrc && (
              <>
                <div className="relative h-[min(62vh,640px)] min-h-72 overflow-hidden rounded-lg border border-line bg-black/40">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={currentSrc} alt={`Current ${look.name}`} draggable={false} className="h-full w-full select-none object-contain" />
                  <Badge tone="good" className="absolute left-3 top-3">Current</Badge>
                </div>
                {projection?.phase === "adopted" && projection.candidate && (
                  <GenerationProof projection={projection} />
                )}
                {projection && <LookLanePanel character={projection.character} projection={projection} />}
                <div className="flex flex-wrap items-center gap-3 rounded-lg border border-accent/30 bg-accent/5 p-3">
                  <p className="min-w-52 flex-1 text-meta text-muted">
                    {projection?.phase === "discarded"
                      ? "The prior option was discarded. Generate another option with a new recorded seed."
                      : projection?.phase === "adopted"
                        ? "This is the adopted Look image. Generate another option with a new recorded seed when you want to compare again."
                      : "Generate one new option. The current image remains active until you compare and Use New."}
                  </p>
                  <Button variant="primary" disabled={!!busy || !canGenerate} onClick={() => void generate()}>
                    {busy === "generate" ? <Spinner /> : null} {projection?.phase === "discarded" || projection?.phase === "adopted" ? "Generate another" : "Generate option"}
                  </Button>
                </div>
              </>
            )}

            {!loading && !currentSrc && (
              <div className="grid min-h-64 place-items-center rounded-lg border border-dashed border-warm/40 bg-warm/5 p-6 text-center text-sm text-warm">
                Front Full-Body baseline unavailable. Complete the mandatory baselines first.
              </div>
            )}
            {(error || projection?.error) && (
              <p className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">
                {error ?? projection?.error}
              </p>
            )}
            {connectionNotice && (
              <p className="rounded-md border border-warm/40 bg-warm/10 px-3 py-2 text-xs text-warm">{connectionNotice}</p>
            )}
          </div>
        </section>
      </div>
    </Portal>
  );
}
