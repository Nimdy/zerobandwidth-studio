"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { labMediaUrl } from "@/lib/lab/lab-view";
import type { LabChainView } from "@/lib/lab/lab-chain-contract";
import { LabTransportBar, useLabTransport } from "@/components/rnd/lab/lab-transport";
import { LabViewer } from "@/components/rnd/lab/lab-viewer";
import { LabDetails } from "@/components/rnd/lab/lab-details";

/**
 * ONE UPSCALE OR VIDEO → VIDEO JOB: where it is, every window and the Run that
 * holds it, the words it bound and where they came from, and what it made —
 * with a before/after wipe the artist judges by eye at full size.
 *
 *   Stop    POST /api/lab/chains/[id]/stop    no further window; the active Run and any encode stop
 *   Resume  POST /api/lab/chains/[id]/resume  carries a stalled chain on from its cursor
 *
 * Every refusal and failure is shown in its own words, and nothing retries.
 * The wipe is local: the source under the result, a divider on the picture
 * that drags, and the Lab's one transport (Play, a scrub bar and a clock)
 * driving both players from the result's clock. No request.
 */

const STATUS_TONE: Record<string, string> = {
  completed: "text-good",
  failed: "text-danger",
  stopped: "text-muted",
  running: "text-accent",
};

const STEP_LABEL: Record<string, string> = {
  prepare: "preparing the source",
  windows: "rendering windows",
  join: "joining the windows",
  master: "writing the result",
  finish: "checking the source",
  done: "done",
};

async function readError(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  return typeof body?.error === "string" ? body.error : `The request answered ${response.status}.`;
}

function bytes(value: number): string {
  if (value >= 1024 ** 3) return `${(value / 1024 ** 3).toFixed(2)} GB`;
  if (value >= 1024 ** 2) return `${(value / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(value / 1024))} KB`;
}

/**
 * The before/after wipe, in the Lab viewer (lab-viewer.tsx): the source under the result at the result's own size,
 * one divider between them, and the viewer's zoom, compare views, guides and full screen.
 *
 * The divider is drawn ON the frame, with SOURCE on its left and RESULT on its right, and drags with a pointer; the
 * range above the frame, between the same two words, is the same control for a keyboard (an arrow moves it a whole
 * percent, Shift and an arrow ten) or a screen reader. A clip plays from the Lab's transport under the frame, never from
 * a player's own controls: the result is clipped, and a clip-path clips the browser's controls with the picture (the
 * owner's report of 2026-09-26: no play button, and a source that read as a still). The result is the clock and the
 * source follows it within a frame, so both show the same moment; both loop and start muted, and Sound plays the
 * result's audio only. At every zoom the source is drawn at the result's size from the one view, so the wipe compares
 * what the tool made against a plain resize of the source, pixel on pixel.
 */
function LabWipe({ chain, fitHeight, stage = false }: { chain: LabChainView; fitHeight?: string; stage?: boolean }) {
  const playable = chain.result.playable!;
  const clip = playable.mediaKind === "video";
  const sourceClip = chain.source.mediaKind === "video";
  const result = useRef<HTMLVideoElement | null>(null);
  const before = useRef<HTMLVideoElement | null>(null);
  /* One frame back or on: the source's own frame count, read against the source's own length. */
  const transport = useLabTransport([result, before], { frameCount: chain.source.frames ? { player: 1, frames: chain.source.frames } : null });
  const width = chain.result.master?.width ?? chain.result.still?.width ?? chain.spec.model?.outputSize.width ?? chain.source.width;
  const height = chain.result.master?.height ?? chain.result.still?.height ?? chain.spec.model?.outputSize.height ?? chain.source.height;
  const silent = Boolean(chain.result.derivedSilent) || (chain.result.master ? !chain.result.master.audioSha256 : false);
  return (
    <LabViewer
      label="Source and result"
      width={width}
      height={height}
      fitHeight={fitHeight ?? "70vh"}
      stageMedia={stage}
      transport={clip ? transport : null}
      source={(layer) => sourceClip
        ? <video ref={before} aria-label="The source" src={labMediaUrl(chain.source.ref)} muted loop={transport.loop} playsInline preload="auto" className={layer.className} {...transport.events} />
        // eslint-disable-next-line @next/next/no-img-element
        : <img src={labMediaUrl(chain.source.ref)} alt="The source" draggable={false} className={layer.className} />}
      result={(layer) => clip
        ? <video ref={result} aria-label="The result" src={labMediaUrl(playable.ref)} muted={transport.muted} loop={transport.loop} playsInline preload="auto" className={layer.className} {...transport.events} />
        // eslint-disable-next-line @next/next/no-img-element
        : <img src={labMediaUrl(playable.ref)} alt="The result" draggable={false} className={layer.className} />}
      bar={clip ? (
        <LabTransportBar
          transport={transport}
          scrubLabel="Scrub the source and the result"
          frames={sourceClip}
          sound={silent ? "no sound" : true}
          speed
          loop
        />
      ) : null}
    />
  );
}

export function LabChainCard({ chain, onChanged, fitHeight }: {
  chain: LabChainView;
  onChanged?: (chain: LabChainView) => void;
  /**
   * A CSS height the wipe stays within (the workbench stage's media height). Given, the card is on a stage: the wipe
   * comes straight under the card's title and fills the stage (it never scrolls), and the windows, package, words and
   * files are in its ⓘ Details.
   */
  fitHeight?: string;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const act = (label: "stop" | "resume") => async () => {
    setBusy(label);
    setMessage(null);
    try {
      const response = await fetch(`/api/lab/chains/${chain.chainId}/${label}`, { method: "POST" });
      if (!response.ok) throw new Error(await readError(response));
      onChanged?.(((await response.json()) as { chain: LabChainView }).chain);
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(null);
    }
  };

  const spec = chain.spec;
  const model = spec.model;
  const result = chain.result;
  /* On a stage the error that needs attention stays in view; a finished job's note joins the details. */
  const errorNeedsAttention = Boolean(chain.error) && chain.status !== "completed";
  const errorLine = chain.error ? <p className={cn("text-meta leading-relaxed", chain.status === "completed" ? "text-warm" : "text-danger")}>{chain.error}</p> : null;
  const windows = chain.windows.length > 0 ? (
    <div data-chain-windows="" className="space-y-1">
      <p className="text-2xs text-muted">
        {chain.windowsDone} of {chain.windows.length} window{chain.windows.length === 1 ? "" : "s"}
        {model ? ` · ${model.outputSize.width}x${model.outputSize.height} · largest window ${model.largestWindowPositions.toLocaleString("en-US")} of ${model.ceiling.positions.toLocaleString("en-US")} positions (${model.ceiling.status})` : ""}
      </p>
      <ol className="flex flex-wrap gap-1">
        {chain.windows.map((window) => (
          <li key={window.index} className={cn(
            "rounded border px-1.5 py-0.5 font-mono text-2xs",
            window.status === "completed" ? "border-good/40 text-good" : window.status === "rendering" ? "border-accent/50 text-accent" : window.status === "failed" ? "border-danger/50 text-danger" : "border-line text-muted",
          )}>
            {window.runId ? <Link href={`/runs/${window.runId}`} className="hover:underline">w{window.index + 1}</Link> : `w${window.index + 1}`}
            <span className="text-muted"> {window.startFrame}+{window.frames}</span>
          </li>
        ))}
      </ol>
    </div>
  ) : null;
  const words = model ? (
    <div data-chain-package="" className="space-y-0.5 text-2xs leading-relaxed text-muted">
      <p className="break-all">package <span className="font-mono text-fg/80">{model.expectedRevision}</span> · seed {model.seed}</p>
      <p>words bound: {model.promptFrom}</p>
      <pre className="max-h-24 overflow-auto whitespace-pre-wrap break-words rounded border border-line/60 bg-bg/70 p-1.5 font-mono text-2xs text-fg/90">{model.prompt || "(empty)"}</pre>
    </div>
  ) : null;
  const geometry = spec.geometry ? <p className="text-2xs text-muted">{spec.geometry.note}</p> : null;
  const files = (result.master || result.proxy || result.output || result.still || result.derivedSilent || result.sourceCheck) ? (
    <ul data-chain-files="" className="space-y-0.5 text-2xs text-muted">
      {result.master && (
        <li className="break-all">
          master <a href={labMediaUrl(result.master.ref)} className="text-accent hover:underline" download>{result.master.ref.filename}</a> · {result.master.width}x{result.master.height} · {result.master.pixelFormat} · {result.master.encoder} · {bytes(result.master.byteLength)} · sha256 {result.master.sha256.slice(0, 12)}
          {result.master.audioSha256 ? " · audio packets identical to the source" : " · no audio"}
        </li>
      )}
      {result.proxy && <li className="break-all">proxy (8-bit, plays here) {result.proxy.ref.filename} · {bytes(result.proxy.byteLength)}</li>}
      {result.still && <li className="break-all">still <a href={labMediaUrl(result.still.ref)} className="text-accent hover:underline" download>{result.still.ref.filename}</a> · {result.still.width}x{result.still.height}</li>}
      {result.output && <li className="break-all">result <a href={labMediaUrl(result.output.ref)} className="text-accent hover:underline" download>{result.output.ref.filename}</a> · {bytes(result.output.byteLength)}</li>}
      {result.derivedSilent && <li className="break-all">the source had no audio: a silent track was derived for the graph ({result.derivedSilent.recipe}), sha256 {result.derivedSilent.sha256.slice(0, 12)}; the result stays silent</li>}
      {result.sourceCheck && (
        <li className={result.sourceCheck.unchanged ? "text-good" : "text-danger"}>
          {result.sourceCheck.unchanged ? "source re-hashed after the job: unchanged" : "the source changed while the job ran"}
        </li>
      )}
      {result.candidateId && <li className="text-accent">offered to the shot as a clip candidate: use it from the shot's clip effects</li>}
    </ul>
  ) : null;
  const actions = (chain.status === "running" || chain.stalled || message) ? (
    <div className="flex flex-wrap items-center gap-2">
      {chain.status === "running" && (
        <button type="button" onClick={() => void act("stop")()} disabled={busy !== null || chain.stopRequested} className="focusable rounded border border-line px-2 py-0.5 text-meta text-muted hover:text-danger disabled:opacity-50">
          {chain.stopRequested ? "Stopping…" : busy === "stop" ? "Stopping…" : "Stop"}
        </button>
      )}
      {chain.stalled && (
        <button type="button" onClick={() => void act("resume")()} disabled={busy !== null} className="focusable rounded border border-accent/50 px-2 py-0.5 text-meta text-accent hover:bg-accent/10 disabled:opacity-50">
          {busy === "resume" ? "Resuming…" : "Resume"}
        </button>
      )}
      {message && <span className="text-meta text-danger">{message}</span>}
    </div>
  ) : null;
  const stalled = chain.stalled ? (
    <p data-chain-stalled="" className="text-meta leading-relaxed text-warm">
      Nothing is working on this now, usually because the server restarted while it ran. Resume carries it on from the last finished step; Stop ends it here.
    </p>
  ) : null;
  const header = (
    <header className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
      <h4 className="text-xs font-semibold text-fg">{chain.label}</h4>
      <span className={cn("text-2xs uppercase tracking-wider", STATUS_TONE[chain.status] ?? "text-muted")}>
        {chain.status === "running" ? (chain.stalled ? "stalled" : STEP_LABEL[chain.step] ?? chain.step) : chain.status}
      </span>
      {fitHeight && chain.status === "running" && chain.windows.length > 1 && <span className="font-mono text-2xs text-muted">{`${chain.windowsDone}/${chain.windows.length} windows`}</span>}
      <span className="text-2xs text-muted">{chain.sourceLabel}</span>
      <span className="ml-auto flex items-center gap-2">
        <span className="font-mono text-2xs text-muted">{chain.chainId.slice(0, 8)}</span>
        {fitHeight && (
          <LabDetails id={`chain-${chain.chainId.slice(0, 8)}`} title={`${chain.label} · ${chain.sourceLabel}`}>
            <p className="font-mono text-2xs text-muted">job {chain.chainId}</p>
            {windows}
            {words}
            {geometry}
            {!errorNeedsAttention && errorLine}
            {files}
          </LabDetails>
        )}
      </span>
    </header>
  );

  /*
   * ON A STAGE (owner, 2026-12-11): the card is the take and what acts on it, filling the stage so it never scrolls:
   * the title with its ⓘ Details, a stall or an error that needs attention, the wipe, and Stop or Resume. Everything the
   * job says about itself is in Details. Off a stage (the shelf, the take browser) the card shows it all inline.
   */
  if (fitHeight) {
    return (
      <article data-chain-card="stage" className="flex flex-col gap-2 rounded-lg border border-line bg-panel/60 p-3 xl:min-h-0 xl:flex-1">
        {header}
        {stalled}
        {errorNeedsAttention && errorLine}
        {result.playable ? <LabWipe chain={chain} fitHeight={fitHeight} stage /> : windows}
        {actions}
      </article>
    );
  }
  return (
    <article className="space-y-2 rounded-lg border border-line bg-panel/60 p-3">
      {header}
      {stalled}
      {windows}
      {words}
      {geometry}
      {errorLine}
      {result.playable && <LabWipe chain={chain} />}
      {files}
      {actions}
    </article>
  );
}
