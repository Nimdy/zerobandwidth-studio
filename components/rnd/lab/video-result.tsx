"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { isLabTerminal, labMediaUrl, labRunPlayableUrl } from "@/lib/lab/lab-view";
import type { LabReproduction, LabRunListing } from "@/lib/lab/lab-store";
import type { LabModeOffer, LabOfferedSlot } from "@/lib/lab/lab-package-bindings";
import { LabChangeOneThing, type LabRunIntent } from "@/components/rnd/lab/change-one-thing";
import { LabTakeFrames } from "@/components/rnd/lab/take-frames";
import { LabViewer } from "@/components/rnd/lab/lab-viewer";
import { LabSendToShot } from "@/components/rnd/lab/send-to-shot";
import { SCREEN_FIT_MEDIA, buttonClass } from "@/components/ui/primitives";
import { Modal } from "@/components/ui/overlay";
import { LabDetails } from "@/components/rnd/lab/lab-details";
import { LoadingLine, Notice, RunState, WorkbenchPanel } from "@/components/ui/workbench";
import { RunLiveStatus, useRunLiveTelemetry } from "@/components/run-live-status";
import { useLabRecipe } from "@/components/rnd/lab/recipe-card";
import { LabPrismLivePreview } from "@/components/rnd/lab/prism-live-preview";
import { hasLabPrismPreview } from "@/lib/lab/lab-prism-preview";
import { labRunSourceChoice, type LabSourceChoice } from "@/components/rnd/lab/use-lab-source";
import { useLabRunActions } from "@/components/rnd/lab/use-lab-run-actions";

/**
 * THE SELECTED RUN: the take plays here when it is done.
 *
 * Reads the Run from `GET /api/lab/runs/[id]` (its ledger state, its lineage,
 * its closed intent, and for a reproduction the measured difference from the
 * Run it reproduces), polling while it is queued or rendering. A failure is
 * shown in the Run's own words, which is where a guardian refusal lands (the
 * worker fails the Run with the reason and nothing re-admits it). Its executed
 * recipe is read from its receipt by the inspector beside it (run-inspector.tsx),
 * never from the form: this pane says so, so a historical Run is never taken for
 * what the Current Draft would make (2026-11-11).
 *
 *   Load into Draft    hands the Run's closed intent to the form (onLoadRecipe); no request, no render
 *   Details (ⓘ)        the take's lineage, file and hashes, reproduction check, admission and what the buttons do; no request
 *
 *   Reproduce          POST /api/lab/runs/[id]/reproduce   same recipe, retry-of
 *   Change one thing   POST /api/lab/runs                  one knob, variant-of
 *   Star               PATCH /api/lab/runs/[id]            curation only
 *   New seed           POST /api/lab/runs                  the recipe again with only the seed changed
 *   Stop               POST /api/queue { kill }            a rendering LTX take (the actions a take's card carried before the rail)
 *   Compare with …     opens Compare on this Run and the one it varies
 *   Ladder from this   opens Ladders with this finished take as the base
 *   Save frame N       POST /api/lab/inputs { fromTakeFrame }  one frame of the take, by index (take-frames.tsx)
 *   Send to shot       POST .../keyframe/from-lab               a still or saved frame opens a shot (send-to-shot.tsx)
 *   Use as the clip    hands this finished clip to a Video → Video tool as its source (the same choice a pick of the
 *                      take makes); no request: the tool resolves it by its bytes when it plans
 */

interface RunDetail {
  readonly run: LabRunListing;
  readonly intent: LabRunIntent | null;
  readonly parent: LabRunListing | null;
  readonly children: readonly LabRunListing[];
  readonly reproduction: LabReproduction | null;
}

async function readError(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  return typeof body?.error === "string" ? body.error : `The request answered ${response.status}.`;
}

/** The artist-settable slots an offer carries for one exact package, wherever it is offered. */
export function offeredSlotsFor(offers: readonly LabModeOffer[], packageId: string): readonly LabOfferedSlot[] {
  for (const offer of offers) {
    for (const engine of offer.engines) {
      const found = engine.packages.find((entry) => entry?.packageId === packageId);
      if (found) return found.slots ?? [];
    }
  }
  return [];
}

/** When a Run was admitted, as a reader says it (local time). */
function admittedAt(iso: string): string {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? iso : at.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

function elapsed(from: string | null, now: number): string | null {
  if (!from) return null;
  const seconds = Math.max(0, Math.round((now - Date.parse(from)) / 1000));
  return seconds < 90 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}

export function LabVideoResult({
  runId,
  offers,
  onAdmitted,
  onCompare,
  onOpenRun,
  onLadder,
  onLoadRecipe,
  onDetail,
  onUseAsClip,
  useAsClipLabel = "Use as the clip",
}: {
  runId: string;
  offers: readonly LabModeOffer[];
  onAdmitted: (runIds: readonly string[]) => void;
  onCompare?: (a: string, b: string) => void;
  onOpenRun?: (runId: string) => void;
  onLadder?: (runId: string) => void;
  /** Puts this Run's recipe in the Current Draft for the artist to edit (the form decides, and asks before replacing a draft). Never renders. */
  onLoadRecipe?: (runId: string, intent: LabRunIntent) => void;
  /** Each fresh read of the Run (its state moves while it renders), for the inspector beside it. */
  onDetail?: (run: LabRunListing) => void;
  /** A finished clip handed to a Video → Video tool as its source (this pane's own, or Video → Video from Image → Video). */
  onUseAsClip?: (choice: LabSourceChoice) => void;
  useAsClipLabel?: string;
}) {
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  /* A still take's own size, read from the picture as it loads: the viewer's 1:1 is the file's own pixels. */
  const [pictureSize, setPictureSize] = useState({ width: 1920, height: 1080 });
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [changing, setChanging] = useState(false);

  const load = async () => {
    try {
      const response = await fetch(`/api/lab/runs/${runId}`, { cache: "no-store" });
      if (!response.ok) throw new Error(await readError(response));
      const next = (await response.json()) as RunDetail;
      setDetail(next);
      onDetail?.(next.run);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  useEffect(() => {
    setDetail(null);
    setChanging(false);
    setMessage(null);
    void load();
  }, [runId]);

  /* New seed and Stop, which a take's card offered in the grid of takes under the stage before the rail (2026-12-10). */
  const runActions = useLabRunActions(detail?.run ?? { runId, starred: false }, { onAdmitted, onChanged: () => void load() });

  const status = detail?.run.status ?? null;
  const pending = !isLabTerminal(status);
  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(() => void load(), 4_000);
    return () => clearInterval(timer);
  }, [runId, pending]);

  /*
   * THE RUN, LIVE (owner, 2026-11-12: "advanced live status feeding into this ... so the user can see traces as it's
   * happening without pivoting to telemetry ... compact but informative"). While the Run is queued or rendering, the
   * shared live hook follows ComfyUI's events for this Run's own prompt (its Run id): sampler step, the node running
   * (named from the Run's compiled graph), GPU and a clock. The ledger stays the authority for its state.
   */
  const liveEnabled = detail !== null && pending;
  const live = useRunLiveTelemetry(liveEnabled ? runId : null, liveEnabled);
  const { recipe: liveGraph } = useLabRecipe(runId, liveEnabled ? "live" : "settled");
  const nodeClasses = new Map((liveGraph ? [...liveGraph.weights, ...liveGraph.sampling, ...liveGraph.conditioning, ...liveGraph.output, ...liveGraph.other] : []).map((fact) => [fact.nodeId, fact.classType]));

  const act = async (label: string, work: () => Promise<void>) => {
    setBusy(label);
    setMessage(null);
    try {
      await work();
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(null);
    }
  };

  const reproduce = () => act("reproduce", async () => {
    const response = await fetch(`/api/lab/runs/${runId}/reproduce`, { method: "POST" });
    if (!response.ok) throw new Error(await readError(response));
    const body = (await response.json()) as { runs: { runId: string }[] };
    onAdmitted(body.runs.map((entry) => entry.runId));
  });

  const star = () => act("star", async () => {
    if (!detail) return;
    const response = await fetch(`/api/lab/runs/${runId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ starred: !detail.run.starred }),
    });
    if (!response.ok) throw new Error(await readError(response));
    await load();
  });

  if (error && !detail) return <Notice tone="error" announce="none" title="This Run could not be read">{error}</Notice>;
  if (!detail) return <LoadingLine className="rounded-lg border border-line bg-panel/60 px-3 py-6 text-center">Reading the Run…</LoadingLine>;

  const { run } = detail;
  /* The file itself for Download; what the player plays is the 8-bit view of it (a 10-bit take plays through its proxy). */
  const video = run.status === "succeeded" && run.output?.mediaKind === "video" ? labMediaUrl(run.output.ref) : null;
  const playable = video ? labRunPlayableUrl(run.runId) : null;
  /* A still is shown from its own file, so 1:1 in the viewer is its own pixels, never a resized view. */
  const picture = run.status === "succeeded" && run.output?.mediaKind === "image" ? labMediaUrl(run.output.ref) : null;
  /*
   * The take this one varies or reproduces, when it was read with this Run and finished as the same kind: the viewer
   * compares the two (wipe, side by side, flip). Nothing more is read for it.
   */
  const parent = detail.parent;
  const parentTake = parent && parent.status === "succeeded" && parent.output && parent.output.mediaKind === run.output?.mediaKind && (video || picture)
    ? {
        src: parent.output.mediaKind === "video" ? labRunPlayableUrl(parent.runId) : labMediaUrl(parent.output.ref),
        kind: parent.output.mediaKind === "video" ? ("video" as const) : ("image" as const),
        name: run.relation === "retry-of" ? "Original" : "Parent",
      }
    : null;
  const now = Date.now();
  const wall = run.startedAt && run.finishedAt ? elapsed(run.startedAt, Date.parse(run.finishedAt)) : null;
  const slots = offeredSlotsFor(offers, run.packageId);

  const terminal = isLabTerminal(run.status);
  const button = "focusable rounded-md border border-line bg-panel-2 px-2.5 py-1 text-meta font-semibold text-fg hover:border-line-strong disabled:opacity-50";
  /*
   * THE DETAILS (owner, 2026-12-11): everything the take says about itself, behind the ⓘ beside receipt, so the stage
   * holds only the take, its transport and what acts on it, and never scrolls. Nothing here is dropped from the stage:
   * it moved.
   */
  const details = (
    <LabDetails id={`run-${run.runId.slice(0, 8)}`} title={`Run ${run.runId.slice(0, 8)}`}>
      <p className="break-all font-mono text-2xs text-muted">Run {run.runId} · {run.packageId} · seed {run.seed}{wall ? ` · ${wall}` : ""}</p>
      {detail.reproduction && (
        <Notice tone={detail.reproduction.maxChannelDifference === 0 ? "good" : "warning"}>
          Reproduction of {detail.reproduction.of.slice(0, 8)}: {detail.reproduction.note}
        </Notice>
      )}
      {detail.parent && (
        <p data-lab-lineage="" className="text-meta text-muted">
          {run.relation === "retry-of" ? "Reproduces" : `Varies ${run.variedKnob ?? "one knob"} of`}{" "}
          <button type="button" onClick={() => onOpenRun?.(detail.parent!.runId)} disabled={!onOpenRun} className="focusable font-mono text-accent hover:underline disabled:no-underline">
            {detail.parent.runId.slice(0, 8)}
          </button>
          {detail.children.length > 0 && <span> · {detail.children.length} later take{detail.children.length === 1 ? "" : "s"} vary or reproduce it</span>}
        </p>
      )}
      {!detail.parent && detail.children.length > 0 && (
        <p data-lab-lineage="" className="text-meta text-muted">{detail.children.length} later take{detail.children.length === 1 ? "" : "s"} vary or reproduce this Run.</p>
      )}
      {video && (
        <div data-lab-take-file="" className="flex flex-wrap gap-3 text-meta">
          <a href={video} target="_blank" rel="noreferrer" className="text-accent hover:underline">Open the file</a>
          <a href={video} download className="text-accent hover:underline">Download</a>
          {run.output && <span className="font-mono text-2xs text-muted">sha256 {run.output.sha256.slice(0, 16)} · {(run.output.byteLength / 1_048_576).toFixed(1)} MB</span>}
        </div>
      )}
      <p className="text-2xs leading-relaxed text-muted">
        Admitted {admittedAt(run.createdAt)}. What it shows is read from this Run&apos;s own ledger row and receipt, not from your Current Draft.
      </p>
      <section aria-labelledby={`lab-next-words-${run.runId}`} className="space-y-1">
        <h3 id={`lab-next-words-${run.runId}`} className="text-2xs font-semibold uppercase tracking-wider text-muted">What these do</h3>
        <ul className="space-y-0.5 text-2xs leading-relaxed text-muted">
          <li><span className="text-fg/85">Reproduce</span> renders this exact recipe again, to see that it holds.</li>
          {terminal && <li><span className="text-fg/85">New seed</span> renders it again with only the seed changed: the same words, a different take.</li>}
          <li><span className="text-fg/85">Change one thing</span> moves one setting and keeps the rest, so any difference comes from it.</li>
          {onLadder && run.status === "succeeded" && <li><span className="text-fg/85">Ladder from this take</span> tries several values of one setting side by side.</li>}
          {onLoadRecipe && <li><span className="text-fg/85">Load into Draft</span> puts this recipe in the form on the left to edit; nothing renders until you press Render.</li>}
          {onUseAsClip && video && <li><span className="text-fg/85">{useAsClipLabel}</span> makes this clip the one the next effect, retake or extension starts from.</li>}
          {video && <li><span className="text-fg/85">Save frame</span> stores the frame on screen as a lossless PNG, decoded by ffmpeg from the take&apos;s own file by its index, at full size, in the Lab&apos;s inputs with this Run and frame beside it (its button&apos;s title says how to stop on a frame).</li>}
          {video && <li><span className="text-fg/85">Send to shot</span>: stop the player on a frame, press Save frame under it, then Send to shot… beside the saved frame.</li>}
        </ul>
      </section>
    </LabDetails>
  );

  return (
    <WorkbenchPanel
      id="lab-selected-run"
      title="Selected Run"
      className="xl:min-h-0"
      bodyClassName="flex flex-col gap-2 xl:min-h-0"
      meta={(
        <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-2xs text-muted">
          <RunState status={run.status} live />
          <span className="font-mono text-fg/90">Run {run.runId.slice(0, 8)}</span>
          <span className="min-w-0 truncate font-mono">{run.packageId}</span>
          <span>seed {run.seed}</span>
          {wall && <span>{wall}</span>}
        </p>
      )}
      actions={<>{details}<Link href={`/runs/${run.runId}`} className="focusable text-meta text-accent hover:underline">receipt</Link></>}
    >
      {/*
        THE TAKE FIRST (2026-12-10), AND ONLY WHAT ACTS ON IT (2026-12-11): the picture with its transport, Use this frame
        and What next's buttons fill the stage; what the take says about itself is in Details (ⓘ, beside receipt).
      */}
      {video ? (
        <LabTakeFrames runId={run.runId} src={playable ?? video} autoPlay compare={parentTake} stage />
      ) : picture ? (
        <>
          <LabViewer
            label={`Lab result ${run.runId.slice(0, 8)}`}
            width={pictureSize.width}
            height={pictureSize.height}
            stageMedia
            viewportClassName={SCREEN_FIT_MEDIA}
            resultName="This take"
            sourceName={parentTake?.name ?? "Source"}
            defaultCompare="result"
            // eslint-disable-next-line @next/next/no-img-element
            result={(layer) => <img src={picture} alt={`Lab result ${run.runId.slice(0, 8)}`} draggable={false} onLoad={(event) => { const image = event.currentTarget; if (image.naturalWidth > 0 && image.naturalHeight > 0) setPictureSize({ width: image.naturalWidth, height: image.naturalHeight }); }} className={layer.className} />}
            // eslint-disable-next-line @next/next/no-img-element
            source={parentTake?.kind === "image" ? (layer) => <img src={parentTake.src} alt={`The ${parentTake.name.toLowerCase()}`} draggable={false} className={layer.className} /> : null}
          />
          <LabSendToShot source={{ kind: "lab-run", runId: run.runId }} />
        </>
      ) : run.status === "failed" || run.status === "stopped" ? (
        <Notice tone="error" announce="none" title={run.status === "failed" ? "This Run did not render" : "This Run was stopped"}>
          {run.lastError && <span className="block text-fg/90">{run.lastError}</span>}
          <span className="mt-1 block text-2xs text-muted">Nothing was retried or switched to another engine. Fix what the message names, then render again.</span>
        </Notice>
      ) : terminal ? (
        /* Settled without a take to show (no output recorded): said plainly, never shown as still in progress. */
        <Notice tone="warning" announce="none">{`This Run ended (${run.status}) without a take to show. Its receipt and recipe still say what ran.`}</Notice>
      ) : (
        /* The live status takes the take's place, and scrolls inside itself if it ever needs more room than the stage. */
        <div className="space-y-2 xl:min-h-0 xl:flex-1 xl:overflow-y-auto">
          <RunLiveStatus
            title={`Run ${run.runId.slice(0, 8)}`}
            view={{ phase: run.status === "running" || run.status === "claimed" ? "rendering" : "queued", runId: run.runId, since: run.status === "running" || run.status === "claimed" ? run.startedAt : run.createdAt, waiting: null }}
            live={live}
            now={live?.now ?? now}
            nodeLabel={(nodeId) => nodeClasses.get(nodeId) ?? null}
            note={run.status === "running" || run.status === "claimed" ? "The take plays here when it is done; its executed recipe fills in beside it." : "Queued behind any production work; the Queue chip above shows what the card is doing."}
          />
          {(run.status === "running" || run.status === "stopping") && hasLabPrismPreview(run.packageId) && (
            <LabPrismLivePreview key={run.runId} runId={run.runId} observationRevision={run.earlyFaceObservation?.revision} />
          )}
        </div>
      )}

      {/*
        WHAT NEXT, ONE ROW (2026-12-11): every action on the take, in one row under it; what each does is in its title and
        in Details. The routes and their bodies are unchanged.
      */}
      <section aria-labelledby={`lab-next-${run.runId}`} data-lab-what-next="" className="shrink-0 rounded-md border border-line/70 bg-bg/30 px-2 py-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <p id={`lab-next-${run.runId}`} className="mr-1 text-2xs font-semibold uppercase tracking-wider text-muted">{terminal ? "What next" : "When it is done"}</p>
          <button type="button" onClick={() => void reproduce()} disabled={busy !== null || !terminal} title="The identical recipe again (same words, pictures, settings and seed), as a new take beside this one." className={button}>
            {busy === "reproduce" ? "Reproducing…" : "Reproduce"}
          </button>
          {terminal && (
            <button type="button" onClick={() => void runActions.newSeed()} disabled={busy !== null || runActions.busy !== null} title="Render this recipe again with only the seed changed: the same words, a different take." className={button}>
              {runActions.busy === "seed" ? "Admitting…" : "New seed"}
            </button>
          )}
          {!terminal && hasLabPrismPreview(run.packageId) && (
            <button type="button" onClick={() => void runActions.stop()} disabled={runActions.busy !== null || runActions.stopRequested || run.status === "stopping"} className="focusable rounded-md border border-danger/50 px-2.5 py-1 text-meta font-semibold text-danger hover:bg-danger/10 disabled:opacity-50">
              {runActions.stopRequested ? "Stop requested" : runActions.busy === "stop" || run.status === "stopping" ? "Stopping…" : "Stop"}
            </button>
          )}
          <button type="button" aria-expanded={changing} aria-haspopup="dialog" onClick={() => setChanging((open) => !open)} disabled={!detail.intent || !terminal} title="Make it again with exactly one thing moved (the seed, the words or one setting); everything else stays as this take had it." className={cn("focusable rounded-md border px-2.5 py-1 text-meta font-semibold disabled:opacity-50", changing ? "border-accent/60 text-accent" : "border-line bg-panel-2 text-fg hover:border-line-strong")}>
            Change one thing
          </button>
          {onLadder && run.status === "succeeded" && (
            <button type="button" onClick={() => onLadder(run.runId)} title="Open Ladders with this take: try one setting at several values, each a take beside this one." className={button}>
              Ladder from this take
            </button>
          )}
          {onLoadRecipe && (
            <button type="button" onClick={() => detail.intent && onLoadRecipe(run.runId, detail.intent)} disabled={!detail.intent} title="Puts this Run's words, pictures, engine, levers and seed in your Current Draft to edit. Nothing renders." className="focusable rounded-md border border-line px-2.5 py-1 text-meta font-semibold text-fg hover:border-accent/60 hover:text-accent disabled:opacity-50">
              Load into Draft
            </button>
          )}
          {onUseAsClip && video && (
            <button type="button" data-lab-use-as-clip="" onClick={() => onUseAsClip(labRunSourceChoice(run))} title="Make this finished clip the clip of the next effect, retake or extension. Nothing renders." className="focusable rounded-md border border-accent/50 px-2.5 py-1 text-meta font-semibold text-accent hover:bg-accent/10">
              {useAsClipLabel}
            </button>
          )}
          <span className="ml-auto flex flex-wrap items-center gap-1.5">
            <button type="button" aria-pressed={run.starred} onClick={() => void star()} disabled={busy !== null} className={cn("focusable rounded-md border border-line px-2 py-1 text-meta", run.starred ? "text-warm" : "text-muted hover:text-fg")}>
              {run.starred ? "★ starred" : "☆ star"}
            </button>
            {detail.parent && onCompare && (
              <button type="button" onClick={() => onCompare(detail.parent!.runId, run.runId)} className="focusable rounded-md border border-line px-2 py-1 text-meta text-muted hover:text-fg">
                Compare with {run.relation === "retry-of" ? "the original" : "the parent"}
              </button>
            )}
            {onOpenRun && (
              <button type="button" onClick={() => onOpenRun(run.runId)} className="focusable rounded-md px-1.5 py-1 text-meta text-muted hover:text-fg">
                Open in Runs
              </button>
            )}
          </span>
        </div>
      </section>
      {message && <Notice tone="error">{message}</Notice>}
      {runActions.message && <Notice tone="error">{runActions.message}</Notice>}
      {/* Change one thing is a form: it opens over the stage, so the stage never grows under it. */}
      <Modal open={changing && Boolean(detail.intent)} onClose={() => setChanging(false)} labelledBy={`lab-change-${run.runId}`} className="max-w-2xl!">
        <div className="max-h-[80vh] space-y-3 overflow-y-auto p-4">
          <div className="flex items-baseline justify-between gap-2">
            <h2 id={`lab-change-${run.runId}`} className="text-sm font-semibold text-fg">{`Change one thing · Run ${run.runId.slice(0, 8)}`}</h2>
            <button type="button" onClick={() => setChanging(false)} className={buttonClass("ghost", "xs")}>Close (Esc)</button>
          </div>
          {changing && detail.intent && (
            <LabChangeOneThing
              runId={run.runId}
              intent={detail.intent}
              slots={slots}
              onAdmitted={(ids) => { setChanging(false); onAdmitted(ids); }}
            />
          )}
        </div>
      </Modal>
    </WorkbenchPanel>
  );
}
