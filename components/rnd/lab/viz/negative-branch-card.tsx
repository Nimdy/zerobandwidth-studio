"use client";

import type { LabBench, LabPixelsMeta } from "@/lib/lab/viz/bench-types";
import { negativeBranchAccounting, type NegativeBranchFlight } from "@/lib/lab/viz/negative-branch";
import { ProvenanceTag } from "@/components/rnd/lab/viz/provenance-tag";

/**
 * THE BRANCH THAT NEVER RAN (Visualize v2, Prism beat 1), in the Spec card.
 *
 * Split in two. Left, labelled "negative branch", an empty panel with its
 * accounting: how many negative passes each stage made (cfg read from the
 * receipt's executed graph by link; the count is this build's reading of
 * ComfyUI 0.34.0's cfg-1 rule, so it is tagged "this build"), the text
 * encoder the negative came from and how long the flight record says it ran.
 * Right, the take: one of its own frames from the display atlas. The negative
 * text is never shown, only its length: it is the artist's preset.
 */

function seconds(ms: number | null): string {
  return ms === null ? "not recorded" : `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;
}

function TakeFrame({ atlasUrl, atlas }: { atlasUrl: string; atlas: LabPixelsMeta["atlas"] }) {
  const tiles = Math.max(1, Math.min(atlas.frames, atlas.columns * atlas.rows));
  const tile = Math.floor(tiles / 2);
  const column = tile % atlas.columns;
  const row = Math.floor(tile / atlas.columns);
  const x = atlas.columns > 1 ? (column / (atlas.columns - 1)) * 100 : 0;
  const y = atlas.rows > 1 ? (row / (atlas.rows - 1)) * 100 : 0;
  return (
    <div
      role="img"
      aria-label={`The take, frame ${tile * atlas.stride}`}
      className="w-full rounded border border-line bg-bg"
      style={{
        aspectRatio: `${atlas.tileWidth} / ${atlas.tileHeight}`,
        backgroundImage: `url("${atlasUrl}")`,
        backgroundSize: `${atlas.columns * 100}% ${atlas.rows * 100}%`,
        backgroundPosition: `${x}% ${y}%`,
      }}
    />
  );
}

export function NegativeBranchCard({
  bench,
  flight,
  take,
}: {
  bench: LabBench;
  flight: (NegativeBranchFlight & { readonly record?: string }) | null;
  take: { readonly atlasUrl: string; readonly atlas: LabPixelsMeta["atlas"] } | null;
}) {
  if (bench.model.stages.length === 0) return null;
  const branch = negativeBranchAccounting(bench.model, flight);
  const encode = branch.encode;
  const version = bench.telemetry.engine?.comfyuiVersion ?? null;
  const ruleVersionNote = version && version !== "0.34.0"
    ? ` The Run's telemetry names ComfyUI ${version}; the rule was read in 0.34.0.`
    : version ? "" : " The Run's telemetry names no ComfyUI version.";
  const encodeTag = flight?.record === "provisional" ? "trace" : "flight";
  /* One sentence when every stage runs under the same rule, said once. */
  const rules = [...new Set(branch.stages.map((stage) => stage.rule))];
  const sharedRule = rules.length === 1 ? rules[0] : null;
  const chars = encode ? branch.stages.find((stage) => stage.negative?.encoderNodeId === encode.nodeId)?.negative?.textChars ?? null : null;
  return (
    <div aria-label="The branch that never ran" className="space-y-1.5 rounded-md border border-line/70 bg-bg/40 p-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-2xs font-semibold uppercase tracking-[0.14em] text-muted">The branch that never ran</h4>
        <ProvenanceTag kind="code" detail={`This build's reading of ComfyUI's cfg-1 rule applied to ${branch.source}.${ruleVersionNote}`} />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div className="flex min-h-[7rem] flex-col justify-between rounded border border-dashed border-line-strong/60 p-2">
          <p className="text-3xs font-semibold uppercase tracking-[0.14em] text-muted">negative branch</p>
          <p className="text-center font-mono text-2xl font-semibold text-fg/85">
            {branch.totalNegativePasses === null ? "?" : branch.totalNegativePasses}
            <span className="block text-2xs font-normal text-muted">
              {branch.totalNegativePasses === null
                ? "passes: not countable from this graph"
                : `negative passes across ${branch.totalSteps ?? "?"} steps`}
            </span>
          </p>
          <span />
        </div>
        <div className="space-y-1">
          <p className="text-3xs font-semibold uppercase tracking-[0.14em] text-muted">the take</p>
          {take ? <TakeFrame atlasUrl={take.atlasUrl} atlas={take.atlas} /> : <p className="text-2xs italic text-muted">the take&apos;s frames are not read yet</p>}
          {take && <ProvenanceTag kind="measurement" detail="one frame of the take's own decode, from the display atlas; nothing on this card is computed from it" />}
        </div>
      </div>
      <ul className="space-y-1 text-2xs leading-snug text-fg/85">
        {branch.stages.map((stage) => (
          <li key={stage.samplerNodeId} className="flex items-start gap-1.5">
            <span className="min-w-0 flex-1">
              <span className="font-mono">S{stage.index}</span>{" "}
              {stage.guider ? `${stage.guider.classType} ${stage.guider.nodeId} · cfg ${stage.guider.cfg ?? "not evaluable"}` : "no guider"} · {stage.steps ?? "?"} steps ·{" "}
              <span className="font-semibold">{stage.negativePasses ?? "?"} negative passes</span>
              {!sharedRule && <span className="block text-muted">{stage.rule}</span>}
            </span>
            <ProvenanceTag kind="receipt" detail={`sampler ${stage.samplerNodeId} → guider by its guider link; model path ${stage.modelPath.join(" ← ") || "not linked"}`} />
          </li>
        ))}
      </ul>
      {sharedRule && <p className="text-2xs leading-snug text-muted">{branch.stages.length > 1 ? "Both stages: " : ""}{sharedRule}</p>}
      {encode ? (
        <p className="flex items-start gap-1.5 text-2xs leading-snug text-fg/85">
          <span className="min-w-0 flex-1">
            Yet its text encoder ran: node {encode.nodeId} ({encode.classType}){branch.sharedEncoder ? ", the one negative both stages read," : ""} spent{" "}
            <span className="font-mono font-semibold">{encode.cached ? "0 s (from ComfyUI's cache)" : seconds(encode.durationMs)}</span>{" "}
            {chars === 0 ? "encoding an EMPTY negative (this graph binds no negative text)" : chars === null ? "encoding a negative that is not a literal in the graph" : `encoding the bound negative (${chars.toLocaleString("en-US")} characters)`}.
            {" "}
            <span className="text-muted">
              {encode.load.kind === "held"
                ? `The span holds a model load ("${encode.load.line}" in ComfyUI's log ring), so not all of it is the encode.`
                : encode.load.kind === "none-in-log"
                  ? "The sealed log ring shows no model load inside the span."
                  : "Whether the span holds a model load is not recorded (no sealed log ring for this Run)."}
              {" "}Span from {encode.source}.
            </span>
          </span>
          <ProvenanceTag kind={encodeTag} detail="the text encoder's node span: from its executing message to the next node's" />
        </p>
      ) : (
        <p className="text-2xs italic text-muted">No text encoder feeds a guider&apos;s negative input in this graph.</p>
      )}
    </div>
  );
}
