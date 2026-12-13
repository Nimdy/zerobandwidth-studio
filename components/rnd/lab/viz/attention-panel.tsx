"use client";

import { useEffect, useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import { isLabAttentionPackageId } from "@/lib/lab/lab-attention-slots";
import { labTab } from "@/lib/lab/lab-tabs";
import { LAB_VIDEO_LANES } from "@/lib/lab/lab-video-presets";
import type { LabBench, LabPixelsMeta } from "@/lib/lab/viz/bench-types";
import { fetchLabAttention, fetchLabAttentionCapture } from "@/lib/lab/viz/client";
import {
  attentionAtlasTile,
  attentionColumnRange,
  attentionLatentFrames,
  attentionNiceCeiling,
  attentionPoint,
  attentionWords,
  formatAttentionShare,
  readAttentionAnswer,
  verifyAttentionCapture,
  type AttentionAnswer,
  type AttentionCapture,
  type AttentionCaptureCheck,
  type AttentionMapping,
  type AttentionMassRead,
  type AttentionPoint,
  type AttentionPointShares,
  type AttentionShare,
  type AttentionStage,
  type AttentionStageId,
} from "@/lib/lab/viz/attention-view";
import { ProvenanceTag } from "@/components/rnd/lab/viz/provenance-tag";
import { Segmented } from "@/components/ui/primitives";

/**
 * WHERE THE WORDS LAND: THE ATTENTION SECTION OF VISUALIZE (2026-11-23).
 *
 * The owner's "brain view". For a take made on a sparse attention lane it shows
 * what the take recorded and nothing more: the prompt as the encoder's tokenizer
 * split it (from the recorded mapping, never re-tokenized here), the chosen
 * spans, the BOS and register columns; and for each stage's chosen points
 * (eight at most), where the point sits on the take's frame at its latent time
 * and the share of its attention each chosen span, BOS and the registers took,
 * read from the capture's recorded float64 mass through the private tap reader.
 * The limits are said on the panel: chosen points only, not a heat map, not
 * proof that a word was drawn. A take on any other lane gets one honest line
 * and how to capture one. Every request is a GET (lib/lab/viz/client.ts); it
 * runs nothing and writes nothing.
 */

type Load<T> = { readonly state: "reading" } | { readonly state: "ready"; readonly value: T } | { readonly state: "refused"; readonly error: string };

interface CaptureRead {
  readonly heads: number;
  readonly points: readonly AttentionPointShares[];
  readonly rest: AttentionMassRead["rest"];
  readonly check: AttentionCaptureCheck;
}

const ATTENTION_LANE = LAB_VIDEO_LANES.find((lane) => lane.id === "attention")?.label ?? "Sparse attention research";

/** The one line on how to capture an attention take. */
export const ATTENTION_CAPTURE_HINT = `To capture one: ${labTab("t2v").label}, lane "${ATTENTION_LANE}"; choose the words and up to eight points a stage before you render.`;

const STAGE_NAMES: Readonly<Record<AttentionStageId, string>> = { stage1: "Stage 1", stage2: "Stage 2" };

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

function sameMapping(a: AttentionMapping, b: AttentionMapping): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function captureOf(stage: AttentionStage): AttentionCapture | null {
  return stage.witness.status === "witnessed" ? stage.witness.capture : null;
}

export function LabAttentionSection({ runId, bench, meta, atlasUrl }: { runId: string; bench: LabBench; meta: LabPixelsMeta | null; atlasUrl: string | null }) {
  const attentionTake = isLabAttentionPackageId(bench.packageId);
  const [answer, setAnswer] = useState<Load<AttentionAnswer> | null>(null);
  const [captures, setCaptures] = useState<Readonly<Partial<Record<AttentionStageId, Load<CaptureRead>>>>>({});
  const [spanIndex, setSpanIndex] = useState(0);

  useEffect(() => {
    setAnswer(null);
    setCaptures({});
    setSpanIndex(0);
    if (!attentionTake) return;
    const controller = new AbortController();
    setAnswer({ state: "reading" });
    fetchLabAttention(runId, controller.signal).then(
      (value) => {
        if (controller.signal.aborted) return;
        try {
          setAnswer({ state: "ready", value: readAttentionAnswer(value, runId) });
        } catch (error) {
          setAnswer({ state: "refused", error: message(error) });
        }
      },
      (error: unknown) => { if (!controller.signal.aborted) setAnswer({ state: "refused", error: message(error) }); },
    );
    return () => controller.abort();
  }, [runId, attentionTake]);

  /* The capture files, one at a time, each checked against the record before a value is shown. */
  const recorded = answer?.state === "ready" ? answer.value : null;
  useEffect(() => {
    if (!recorded) return;
    const controller = new AbortController();
    void (async () => {
      for (const stage of recorded.stages) {
        const capture = captureOf(stage);
        if (stage.witness.status !== "witnessed" || !capture?.artifact || capture.status !== "captured") continue;
        const stageMapping = stage.witness.mapping;
        setCaptures((current) => ({ ...current, [stage.stage]: { state: "reading" } }));
        try {
          const served = await fetchLabAttentionCapture(runId, capture.artifact.path, controller.signal);
          const read = await verifyAttentionCapture(served.bytes, served.servedSha256, capture, stage.stage, stageMapping);
          if (controller.signal.aborted) return;
          setCaptures((current) => ({ ...current, [stage.stage]: { state: "ready", value: { heads: read.heads, points: read.points, rest: read.rest, check: read.check } } }));
        } catch (error) {
          if (controller.signal.aborted) return;
          setCaptures((current) => ({ ...current, [stage.stage]: { state: "refused", error: message(error) } }));
        }
      }
    })();
    return () => controller.abort();
  }, [runId, recorded]);

  const witnessed = useMemo(() => (recorded?.stages ?? []).filter((stage) => stage.witness.status === "witnessed"), [recorded]);
  const mapping = witnessed[0]?.witness.status === "witnessed" ? witnessed[0].witness.mapping : null;
  const mappingsAgree = witnessed.every((stage) => stage.witness.status !== "witnessed" || !mapping || sameMapping(stage.witness.mapping, mapping));
  const spans = mapping?.groups ?? [];
  const chosen = Math.min(spanIndex, Math.max(0, spans.length - 1));

  /* One scale for every word bar of the take, and one for every head cell: a size has a measure. */
  const ready = Object.values(captures).flatMap((load) => (load?.state === "ready" ? [load.value] : []));
  const wordMax = Math.max(0, ...ready.flatMap((read) => read.points.flatMap((point) => point.spans.map((share) => share.mean ?? 0))));
  const headMax = Math.max(0, ...ready.flatMap((read) => read.points.flatMap((point) => point.spans.flatMap((share) => share.heads.filter((value) => Number.isFinite(value))))));
  const wordScale = attentionNiceCeiling(wordMax);

  return (
    <section
      aria-label="Attention: what the chosen points attend to"
      data-attention-section={attentionTake ? (answer?.state ?? "idle") : "not-an-attention-take"}
      className="space-y-2.5 rounded-lg border border-line bg-panel/60 p-3 text-meta"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-2xs font-semibold uppercase tracking-[0.14em] text-muted">Attention · what the chosen points attend to</h3>
        {attentionTake && <ProvenanceTag kind="tap" detail="the shares are the capture file's recorded float64 mass, served by the private tap reader only when the file re-hashes to the receipt (GET /api/lab/runs/[id]/prism/attention, then /pixels?kind=tap)" />}
      </div>
      {!attentionTake ? (
        <div data-attention-empty className="space-y-1">
          <p className="text-2xs text-muted">This take recorded no attention: it was made on <span className="font-mono">{bench.packageId}</span>, which is not an attention lane, so no word&apos;s share of any point was measured.</p>
          <p className="text-2xs text-fg/85">{ATTENTION_CAPTURE_HINT}</p>
        </div>
      ) : !answer || answer.state === "reading" ? (
        <p className="text-2xs text-muted">Reading the take&apos;s recorded attention…</p>
      ) : answer.state === "refused" ? (
        <p data-attention-refused className="text-2xs text-warm">The attention record could not be read: {answer.error}</p>
      ) : answer.value.availability === "not-recorded" || answer.value.stages.length === 0 ? (
        <div data-attention-not-recorded className="space-y-1">
          <p className="text-2xs text-warm">This take ran on an attention lane, but its receipt holds no recorded attention observation, so there is nothing to draw. This read never re-runs the take or fills one in.</p>
          <p className="text-2xs text-fg/85">{ATTENTION_CAPTURE_HINT}</p>
        </div>
      ) : (
        <>
          <AttentionLimits answer={answer.value} />
          <AttentionIdentity runId={runId} bench={bench} answer={answer.value} />
          {mapping ? (
            <AttentionPrompt mapping={mapping} chosen={chosen} />
          ) : (
            <p className="text-2xs text-warm">No stage resolved the token mapping, so the words cannot be placed.</p>
          )}
          {!mappingsAgree && <p className="text-2xs text-warm">The two stages recorded different token mappings; the prompt above is stage 1&apos;s.</p>}
          {spans.length > 1 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-2xs text-muted">The span the frames show:</span>
              <Segmented
                label="The chosen span the frames show"
                value={String(chosen)}
                options={spans.map((span, index) => ({ id: String(index), label: `“${span.text}”`, title: `Mark each point with its share of “${span.text}”` }))}
                onChange={(id) => setSpanIndex(Number(id))}
              />
            </div>
          )}
          {ready.length > 0 && (
            <p data-attention-scale={wordScale} className="text-2xs text-muted">
              {`Word bars share one scale for the whole take: full width is ${formatAttentionShare(wordScale)} of a point's attention. The cells under each are its ${ready[0].heads} heads, the darkest at ${formatAttentionShare(headMax)}.`}
            </p>
          )}
          {answer.value.stages.map((stage) => (
            <AttentionStageBlock
              key={stage.stage}
              stage={stage}
              load={captures[stage.stage] ?? null}
              chosen={chosen}
              wordScale={wordScale}
              headMax={headMax}
              meta={meta}
              atlasUrl={atlasUrl}
            />
          ))}
          <AttentionRecordNotes answer={answer.value} />
        </>
      )}
    </section>
  );
}

function AttentionLimits({ answer }: { answer: AttentionAnswer }) {
  const counts = answer.stages.map((stage) => `${stage.selection.queryRows.length} in ${STAGE_NAMES[stage.stage].toLowerCase()}`).join(" and ");
  return (
    <div role="note" data-attention-limits className="space-y-1 rounded-md border border-warm/40 bg-warm/5 px-2.5 py-2 text-2xs leading-snug text-fg/90">
      <p><span className="font-semibold">Sparse: chosen points only.</span> {`The take recorded only the points chosen before the render (${counts}; eight at most a stage) and only the words chosen then.`}</p>
      <p><span className="font-semibold">Not a heat map.</span> Nothing between those points was measured, and nothing here fills it in.</p>
      <p><span className="font-semibold">Not proof that a word was drawn.</span> A share of attention is how one point weighed the text rows, at one block and one sampler callback. It does not say what the picture shows, or why.</p>
      <p data-attention-limit-rows><span className="font-semibold">Not the word alone.</span> A word&apos;s row is its position after the text encoder and the connector have run the whole prompt through it, and the registers have been through the same mixing: a word&apos;s share is not that word&apos;s alone, and the registers&apos; share is not attention to nothing. The shares are a float64 reconstruction on the CPU from the recorded queries and keys, not the GPU kernel&apos;s own weights, and that parity is not qualified.</p>
    </div>
  );
}

function AttentionIdentity({ runId, bench, answer }: { runId: string; bench: LabBench; answer: AttentionAnswer }) {
  const binding = (slot: string) => bench.model.bindings.find((entry) => entry.slot === slot)?.value;
  const adapter = binding("adapter");
  const strength = binding("adapterStrength");
  const adapterFile = bench.manifest.artifacts.find((artifact) => artifact.role === "subject-adapter") ?? null;
  const first = answer.stages[0];
  const revisions = [...new Set(answer.stages.map((stage) => stage.revisionId))];
  const seeds = bench.model.stages.map((stage) => (stage.seed ? `stage ${stage.index} ${stage.seed.value} (node ${stage.seed.nodeId})` : `stage ${stage.index} not recorded`));
  return (
    <div className="space-y-1">
      <dl data-attention-identity className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-0.5 text-2xs [overflow-wrap:anywhere]">
        <dt className="text-muted">Run</dt>
        <dd className="font-mono text-fg/90">{runId}</dd>
        <dt className="text-muted">Seed</dt>
        <dd className="font-mono text-fg/90">{`Run ${bench.runSeed} · ${seeds.join(" · ")}`}</dd>
        <dt className="text-muted">Package</dt>
        <dd className="font-mono text-fg/90">{revisions.join(" · ")}</dd>
        <dt className="text-muted">Instrument</dt>
        <dd className="font-mono text-fg/90">{first ? `${first.runtime.name} ${first.runtime.sha256.slice(0, 8)} on cockpit-taps ${first.runtime.parentPackSha256.slice(0, 8)}` : "not recorded"}</dd>
        <dt className="text-muted">Adapter</dt>
        <dd className="font-mono text-fg/90">{typeof adapter === "string" && adapter ? adapter : "none bound"}{adapterFile ? ` (sha256 ${adapterFile.sha256.slice(0, 12)})` : ""}</dd>
        <dt className="text-muted">Strength</dt>
        <dd data-attention-adapter-strength={typeof strength === "number" ? strength : "not-bound"} className={cn("font-mono", strength === 0 ? "font-semibold text-warm" : "text-fg/90")}>{typeof strength === "number" ? String(strength) : "not bound"}</dd>
      </dl>
      {strength === 0 && (
        <p data-attention-zero-strength className="text-2xs font-semibold text-warm">
          Adapter strength is 0: the adapter is in the graph at zero weight, so it changed nothing. This take is the base model&apos;s, and its attention says nothing about the adapter.
        </p>
      )}
      <p className="text-3xs text-muted">Run and seeds from the receipt&apos;s graph (bench); the package and instrument from each observation&apos;s authority; the adapter and its strength are the receipt&apos;s bindings.</p>
    </div>
  );
}

function AttentionPrompt({ mapping, chosen }: { mapping: AttentionMapping; chosen: number }) {
  const { words, uncoveredAfter } = attentionWords(mapping);
  const bosId = mapping.executedTokenIds[0];
  return (
    <div className="space-y-1.5">
      <p className="text-2xs text-muted">
        The prompt as the encoder&apos;s tokenizer ({mapping.tokenizerClass}) split it: {mapping.tokens.length} pieces, read from the recorded offsets, never re-tokenized here.
      </p>
      <div data-attention-prompt className="flex flex-wrap items-start gap-x-2.5 gap-y-1.5 font-mono text-2xs">
        <span data-attention-column="bos" title={`column ${attentionColumnRange(mapping.bosColumns)}: the BOS row (token id ${bosId}), before the prompt`} className="rounded border border-warm/50 px-1 text-warm">BOS<span className="block text-3xs text-muted">{attentionColumnRange(mapping.bosColumns)}</span></span>
        {words.map((word) => (
          <span key={word.pieces[0].column} data-attention-word className="inline-flex items-start">
            {word.uncoveredBefore && <span title="prompt text no recorded token covers" className="self-center px-0.5 text-danger">{word.uncoveredBefore}</span>}
            {word.pieces.map((piece, index) => (
              <span key={piece.column} className="inline-flex items-start">
                {index > 0 && <span aria-hidden="true" className="px-px text-muted">+</span>}
                <span
                  data-attention-piece={piece.column}
                  data-attention-span={piece.spans.length ? piece.spans.join(",") : undefined}
                  title={`column ${piece.column} · token id ${piece.id} · UTF-16 ${piece.startUtf16}–${piece.endUtf16}${piece.spans.length ? ` · chosen span ${piece.spans.map((span) => `“${mapping.groups[span].text}”`).join(", ")}` : ""}`}
                  className={cn(
                    "rounded px-0.5",
                    piece.spans.includes(chosen) ? "border border-accent bg-accent/20 text-fg" : piece.spans.length ? "border border-accent/50 text-fg" : "border border-transparent text-fg/85",
                  )}
                >
                  {piece.shown}
                  <span className="block text-3xs text-muted">{piece.column}</span>
                </span>
              </span>
            ))}
          </span>
        ))}
        {uncoveredAfter && <span title="prompt text no recorded token covers" className="text-danger">{uncoveredAfter}</span>}
        <span data-attention-column="registers" title={`columns ${attentionColumnRange(mapping.registerColumns)}: register rows the connector adds after the prompt; no prompt token sits there, but the connector has run the prompt through them`} className="rounded border border-line-strong px-1 text-muted">registers × {mapping.registerColumns.length.toLocaleString("en-US")}<span className="block text-3xs">{attentionColumnRange(mapping.registerColumns)}</span></span>
      </div>
      <p className="text-3xs leading-snug text-muted">
        Each piece is the prompt&apos;s own characters between its token&apos;s recorded offsets, with its column under it (its token id on hover). ▁ marks a piece that begins with a space, where the tokenizer starts a word; + joins the pieces of one word. {mapping.keyRows.toLocaleString("en-US")} text rows in all: BOS, the {mapping.tokens.length} pieces, {mapping.registerColumns.length.toLocaleString("en-US")} registers. Chosen spans: {mapping.groups.map((group) => `“${group.text}” (UTF-16 ${group.startUtf16}–${group.endUtf16}, column ${group.columns.join(", ")})`).join("; ")}.
      </p>
    </div>
  );
}

function AttentionStageBlock({ stage, load, chosen, wordScale, headMax, meta, atlasUrl }: {
  stage: AttentionStage;
  load: Load<CaptureRead> | null;
  chosen: number;
  wordScale: number;
  headMax: number;
  meta: LabPixelsMeta | null;
  atlasUrl: string | null;
}) {
  const name = STAGE_NAMES[stage.stage];
  if (stage.witness.status !== "witnessed") {
    return (
      <div data-attention-stage={stage.stage} className="space-y-1 border-t border-line pt-2">
        <p className="text-2xs font-semibold text-fg">{name}</p>
        <p className="text-2xs text-warm">The witness is unresolved: {stage.witness.reason}. Nothing was measured at this stage.</p>
      </div>
    );
  }
  const witness = stage.witness;
  const capture = witness.capture;
  const [frames, height, width] = capture?.queryGrid ?? witness.grid;
  const points = (capture?.queryRows ?? stage.selection.queryRows).map((row) => attentionPoint(row, [frames, height, width]));
  const times = [...new Set(points.map((point) => point.t))].sort((a, b) => a - b);
  const read = load?.state === "ready" ? load.value : null;
  const videoFrames = meta?.frames ?? null;
  const cellPixels = meta ? `${Math.round(meta.width / width)} × ${Math.round(meta.height / height)} px` : null;
  return (
    <div data-attention-stage={stage.stage} className="space-y-2 border-t border-line pt-2">
      <p className="text-2xs font-semibold text-fg">
        {name} <span className="font-mono font-normal text-muted">{`· ${witness.modulePath} · callback ${witness.callbackIndex} (evaluation ${witness.evaluationIndex}) · grid ${frames} × ${height} × ${width} (t × y × x)${capture?.actual ? ` · ${capture.actual.heads} heads` : ""}`}</span>
      </p>
      {!capture ? (
        <p className="text-2xs text-warm">The witness holds no capture, so nothing was measured at this stage.</p>
      ) : capture.status !== "captured" ? (
        <p className="text-2xs text-warm">The capture is {capture.status}{capture.reason ? `: ${capture.reason}` : ""}. Nothing was measured at this stage.</p>
      ) : !capture.artifact || !capture.actual ? (
        <p className="text-2xs text-warm">The record calls this capture taken but names no capture file or tensor, so no value can be read or checked.</p>
      ) : null}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {times.map((t) => {
          const range = attentionLatentFrames(t, videoFrames);
          const tile = meta && atlasUrl ? attentionAtlasTile(meta.atlas, range.shown) : null;
          return (
            <figure key={t} className="min-w-0 space-y-1">
              <div
                data-attention-frame={tile ? tile.tileFrame : "none"}
                className="relative rounded-md border border-line bg-bg"
                style={{
                  aspectRatio: `${width} / ${height}`,
                  backgroundImage: tile ? `url("${atlasUrl}")` : undefined,
                  backgroundSize: tile?.backgroundSize,
                  backgroundPosition: tile?.backgroundPosition,
                  backgroundRepeat: "no-repeat",
                }}
              >
                {points.map((point, index) => (point.t !== t ? null : (
                  <FramePoint key={point.row} point={point} number={index + 1} width={width} height={height} share={read?.points[index]?.spans[chosen] ?? null} />
                )))}
              </div>
              <figcaption className="text-3xs leading-snug text-muted">
                {`Latent frame ${t}: video frame${range.first === range.last ? ` ${range.first}` : `s ${range.first}–${range.last}`}${tile ? `, showing ${tile.tileFrame}` : "; the take's frames could not be read, so the cells sit on an empty frame"}.`}
              </figcaption>
            </figure>
          );
        })}
      </div>
      <p className="text-3xs leading-snug text-muted">
        {`Each box is one latent cell of this stage's grid${cellPixels ? `, ${cellPixels} of the ${meta!.width} × ${meta!.height} take` : ""}, drawn on the finished take's own frame. At callback ${witness.callbackIndex} the model's picture was still forming: the box says where the point is, not what the model saw there.`}
      </p>
      {load?.state === "reading" && <p className="text-2xs text-muted">Reading the capture file through the tap reader…</p>}
      {load?.state === "refused" && <p data-attention-capture-refused className="text-2xs text-warm">The capture&apos;s values cannot be shown: {load.error}</p>}
      <ol className="space-y-2">
        {points.map((point, index) => (
          <li key={point.row} data-attention-point-row={point.row} className="space-y-1">
            <p className="font-mono text-2xs text-fg/90">{`Point ${index + 1} · row ${point.row} · t ${point.t}, y ${point.y}, x ${point.x}`}</p>
            {read?.points[index] ? (
              <PointShares shares={read.points[index]} rest={read.rest} spans={witness.mapping.groups.map((group) => group.text)} chosen={chosen} wordScale={wordScale} headMax={headMax} />
            ) : null}
          </li>
        ))}
      </ol>
      {read && capture?.actual && (
        <p data-attention-check={read.check} className="text-3xs leading-snug text-muted [overflow-wrap:anywhere]">
          {read.check === "browser"
            ? `Values read from ${capture.artifact!.path}: the tap reader re-hashed the file to the receipt's sha256 ${capture.artifact!.sha256.slice(0, 12)}…, and its mass tensor re-hashed here to the recorded ${capture.actual.massSha256.slice(0, 12)}….`
            : `Values read from ${capture.artifact!.path}: the tap reader re-hashed the file to the receipt's sha256 ${capture.artifact!.sha256.slice(0, 12)}…. This browser has no Web Crypto, so the mass tensor was not re-hashed here.`}
        </p>
      )}
    </div>
  );
}

function FramePoint({ point, number, width, height, share }: { point: AttentionPoint; number: number; width: number; height: number; share: AttentionShare | null }) {
  const vertical = point.y >= height - 1 ? "bottom-full mb-px" : "top-full mt-px";
  const horizontal = point.x >= width / 2 ? "right-0" : "left-0";
  return (
    <span
      data-attention-point={point.row}
      title={`point ${number}: row ${point.row}, t ${point.t}, y ${point.y}, x ${point.x}`}
      className="absolute border-2 border-accent"
      style={{ left: `${(point.x / width) * 100}%`, top: `${(point.y / height) * 100}%`, width: `${100 / width}%`, height: `${100 / height}%` }}
    >
      <span className={cn("absolute whitespace-nowrap rounded bg-bg/85 px-0.5 font-mono text-3xs leading-4 text-fg", vertical, horizontal)}>
        {`${number}${share ? ` · ${formatAttentionShare(share.mean)}` : ""}`}
      </span>
    </span>
  );
}

function PointShares({ shares, rest, spans, chosen, wordScale, headMax }: { shares: AttentionPointShares; rest: AttentionMassRead["rest"]; spans: readonly string[]; chosen: number; wordScale: number; headMax: number }) {
  if (shares.masked) return <p className="text-2xs text-warm">Masked: at least one of this point&apos;s heads had every text row masked, so its shares are unknown, not zero.</p>;
  const segments: { key: string; label: string; value: number; tone: string }[] = [
    ...shares.spans.map((share, index) => ({ key: `span-${index}`, label: `“${spans[index]}”`, value: share.mean ?? 0, tone: "bg-accent" })),
    { key: "bos", label: "BOS", value: shares.bos.mean ?? 0, tone: "bg-warm" },
    { key: "other", label: "other prompt rows (derived)", value: shares.otherPromptRows ?? 0, tone: "bg-muted" },
    { key: "registers", label: "registers", value: shares.registers.mean ?? 0, tone: "bg-line-strong" },
  ];
  return (
    <div className="space-y-1">
      {shares.spans.map((share, index) => (
        <div key={index} data-attention-share={spans[index]} className="grid grid-cols-[minmax(0,6.5rem)_minmax(0,1fr)_auto] items-center gap-x-2">
          <span className={cn("truncate font-mono text-2xs", index === chosen ? "text-fg" : "text-fg/80")} title={spans[index]}>{`“${spans[index]}”`}</span>
          <span className="space-y-px">
            <span className="block h-2 rounded-sm bg-line/50">
              <span className={cn("block h-2 rounded-sm", index === chosen ? "bg-accent" : "bg-accent/60")} style={{ width: `${wordScale > 0 && share.mean !== null ? Math.min(100, (share.mean / wordScale) * 100) : 0}%` }} />
            </span>
            <span data-attention-heads={share.heads.length} className="flex h-1.5 gap-px" aria-hidden="true">
              {share.heads.map((value, head) => (
                <span key={head} title={`head ${head}: ${formatAttentionShare(value)}`} className="h-1.5 flex-1 bg-accent" style={{ opacity: headMax > 0 && Number.isFinite(value) ? Math.max(0.04, value / headMax) : 0.04 }} />
              ))}
            </span>
            <span className="block truncate font-mono text-3xs text-muted">{`heads ${formatAttentionShare(share.min)}–${formatAttentionShare(share.max)}`}</span>
          </span>
          <span className="whitespace-nowrap font-mono text-2xs text-fg/90">{formatAttentionShare(share.mean)}</span>
        </div>
      ))}
      {rest.derived ? (
        <>
          <div className="flex h-1.5 overflow-hidden rounded-sm bg-line/40" aria-hidden="true">
            {segments.map((segment) => <span key={segment.key} title={`${segment.label}: ${formatAttentionShare(segment.value)}`} className={cn("h-1.5", segment.tone)} style={{ width: `${segment.value * 100}%` }} />)}
          </div>
          <p data-attention-rest className="font-mono text-3xs text-muted">
            {`BOS ${formatAttentionShare(shares.bos.mean)} · registers ${formatAttentionShare(shares.registers.mean)} · other prompt rows ${formatAttentionShare(shares.otherPromptRows)} (derived: 1 minus the recorded shares) · the whole bar is 100%`}
          </p>
        </>
      ) : (
        <p data-attention-rest="not-derived" className="font-mono text-3xs text-muted">
          {`BOS ${formatAttentionShare(shares.bos.mean)} · registers ${formatAttentionShare(shares.registers.mean)} · other prompt rows not derived: ${rest.reason}`}
        </p>
      )}
    </div>
  );
}

function AttentionRecordNotes({ answer }: { answer: AttentionAnswer }) {
  const notes = answer.stages.flatMap((stage) => {
    if (stage.witness.status !== "witnessed") return [];
    const lines = [`${STAGE_NAMES[stage.stage]} witness: ${stage.witness.qualification}.`, `Text rows: ${stage.witness.connectorMeaning}.`];
    const capture = stage.witness.capture;
    if (capture) lines.push(`Capture: ${capture.limits.approximation}; ${capture.limits.meaning}; ${capture.limits.qualification}.`);
    return lines;
  });
  return (
    <details className="text-2xs text-muted [overflow-wrap:anywhere]">
      <summary className="focusable cursor-pointer select-none">What the record says about itself</summary>
      <ul data-attention-record-limits className="mt-1 list-disc space-y-0.5 pl-4">
        {[...answer.limits, ...new Set(notes)].map((line) => <li key={line}>{line}</li>)}
      </ul>
    </details>
  );
}
