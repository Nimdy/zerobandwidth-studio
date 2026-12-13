"use client";

import { useRef } from "react";
import { cn } from "@/lib/utils";
import {
  prismArmStanding,
  prismArmStep,
  prismAudioScale,
  prismLane,
  prismLaneScale,
  prismMatchingArms,
  prismStageName,
  prismStepSigmaText,
  prismVerdictChip,
  type PrismIndex,
  type PrismLane,
  type PrismSelection,
  type PrismStepRef,
} from "@/lib/lab/viz/prism-view";
import { ProvenanceTag } from "@/components/rnd/lab/viz/provenance-tag";
import { useChartWidth } from "@/components/rnd/lab/viz/use-chart-width";

/**
 * THE PRISM'S LANES, VERDICT AND WORDS (beside the stage).
 *
 * The verdict card reads the lane's recorded parity verdict as data (its
 * state, scope, Runs, digests and file) and prints this take's standing as
 * the route gave it: "observational" appears only where the standing says
 * it. One lane per arm the take recorded: the arm's relative L2 at every
 * real step as a bar, and beside it the real guess's own change over one
 * step (the ruler), on one scale shared by every lane, so a size has a
 * measure; the audio stream's change under it, on its own scale, with the
 * audio standing's words. A lane is pressed to choose its arm; a step
 * column to choose the step.
 */

const HEIGHT = 92;
const TOP = 8;
const BASE = 64;
const AUDIO_TOP = 70;
const AUDIO_BASE = 84;
const LEFT = 34;
const FONT = 10;

const TONES = { good: "text-good border-good/40 bg-good/5", warm: "text-warm border-warm/40 bg-warm/5", danger: "text-danger border-danger/40 bg-danger/5", muted: "text-muted border-line bg-panel/40" } as const;

export function PrismVerdictCard({ index }: { index: PrismIndex }) {
  const chip = prismVerdictChip(index);
  const verdict = index.verdict;
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <span data-prism-verdict={chip.state} className={cn("rounded-full border px-2 py-px font-mono text-2xs font-semibold", TONES[chip.state === "pass" ? "good" : chip.state === "pending" ? "warm" : chip.state === "none" ? "muted" : "danger"])}>{chip.text}</span>
        <span data-prism-standing={chip.standing.standing} className={cn("rounded-full border px-2 py-px font-mono text-2xs", TONES[chip.tone])}>this take&apos;s video: {chip.standing.label}</span>
      </div>
      <p className="text-2xs leading-snug text-muted [overflow-wrap:anywhere]">{chip.standing.reason}</p>
      {verdict?.exercisedArms && verdict.state === "pass" && (
        <p data-prism-exercised={verdict.exercisedArms.join(",")} className="text-2xs leading-snug text-muted [overflow-wrap:anywhere]">
          The gate ran {verdict.exercisedArms.length > 0 ? verdict.exercisedArms.map((arm) => arm.toUpperCase()).join(", ") : "no arm"}{verdict.memoryPolicy ? ` under the ${verdict.memoryPolicy} memory policy` : ""}: an arm it never ran is an unverified observation here, whatever this take&apos;s real pass stands on.
        </p>
      )}
      <p className={cn("text-2xs leading-snug [overflow-wrap:anywhere]", index.standing.audio.standing === "observational" ? "text-muted" : "text-warm")}>
        <span className="font-semibold">Audio stream: {index.standing.audio.label}.</span> {index.standing.audio.reason}
      </p>
      {verdict && verdict.runs.length > 0 && (
        <details className="text-2xs text-muted [overflow-wrap:anywhere]">
          <summary className="focusable cursor-pointer select-none">The verdict as recorded: {verdict.runs.length} Runs, {chip.detail}</summary>
          <table className="mt-1 w-full table-fixed border-collapse font-mono text-3xs">
            <thead>
              <tr className="text-left text-muted">
                <th className="w-[4.5rem] font-normal">role</th>
                <th className="w-[4.5rem] font-normal">Run</th>
                <th className="font-normal">video planes sha256</th>
                <th className="w-[6.5rem] font-normal">seeds</th>
              </tr>
            </thead>
            <tbody>
              {verdict.runs.map((run) => (
                <tr key={run.role} className={run.runId === index.runId ? "text-fg" : "text-fg/75"}>
                  <td>{run.role}{run.runId === index.runId ? " ◂" : ""}</td>
                  <td>{run.runId.slice(0, 8)}</td>
                  <td className="truncate">{run.video ? run.video.slice(0, 16) : "none"}</td>
                  <td>{run.seeds.join("/") || "?"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {verdict.audio && <p className="mt-1">The verdict&apos;s own audio sentence: “{verdict.audio}”</p>}
        </details>
      )}
    </div>
  );
}

function LaneChart({ lane, steps, scale, audioScale, selection, audioCertified, onStep }: {
  lane: PrismLane;
  steps: readonly PrismStepRef[];
  scale: number;
  audioScale: number;
  selection: PrismSelection;
  audioCertified: boolean;
  onStep: (step: PrismStepRef) => void;
}) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const width = useChartWidth(boxRef, 420, 220, 640);
  const stageCount = new Set(steps.map((step) => step.stage)).size;
  const gap = stageCount > 1 ? 12 : 0;
  const unit = steps.length > 0 ? (width - LEFT - 4 - gap * (stageCount - 1)) / steps.length : 0;
  const xOf = (step: PrismStepRef) => LEFT + step.index * unit + (step.stageNumber - 1) * gap;
  const yOf = (value: number) => BASE - (value / scale) * (BASE - TOP);
  const bar = Math.max(2, Math.min(10, unit * 0.3));
  return (
    <div ref={boxRef} className="w-full">
      <svg width={width} height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`} role="img" aria-label={`${lane.arm}: relative change per step beside one real step, and the audio stream's change`} className="block max-w-full">
        {[0, scale / 2, scale].map((value) => (
          <g key={value}>
            <line x1={LEFT - 3} x2={width - 2} y1={yOf(value)} y2={yOf(value)} stroke="var(--color-line)" strokeOpacity={0.55} />
            <text x={LEFT - 5} y={yOf(value) + 3.5} textAnchor="end" fill="var(--color-muted)" fontSize={FONT} fontFamily="var(--font-mono)">{value.toFixed(2)}</text>
          </g>
        ))}
        <text x={LEFT - 5} y={AUDIO_BASE} textAnchor="end" fill="var(--color-muted)" fontSize={FONT - 1} fontFamily="var(--font-mono)">aud</text>
        {lane.points.map((point) => {
          const x = xOf(point.step);
          const chosen = point.step.stage === selection.stage && point.step.step === selection.step && lane.arm === selection.arm;
          const armHeight = point.relL2 !== null ? Math.max(1, BASE - yOf(point.relL2)) : 0;
          const rulerHeight = point.ruler !== null ? Math.max(1, BASE - yOf(point.ruler)) : 0;
          const audioHeight = point.audioRel !== null ? Math.max(1, (point.audioRel / audioScale) * (AUDIO_BASE - AUDIO_TOP)) : 0;
          const centre = x + unit / 2;
          return (
            <g key={`${point.step.stage}:${point.step.step}`} onClick={() => onStep(point.step)} className="cursor-pointer">
              <title>{`${prismStageName(point.step.stage)} step ${point.step.step + 1}, ${prismStepSigmaText(point.step)}: ‖${lane.arm} − real‖/‖real‖ ${point.relL2?.toFixed(4) ?? "not recorded"}; one real step ${point.ruler?.toFixed(4) ?? "not recorded"} (${point.rulerSide ?? "none"})${point.ofRealStep !== null ? `, ${point.ofRealStep.toFixed(2)} of it` : ""}; audio ${point.audioRel?.toFixed(4) ?? "not recorded"}`}</title>
              <rect x={x} y={TOP - 4} width={unit} height={AUDIO_BASE - TOP + 6} fill={chosen ? "var(--color-accent)" : "transparent"} fillOpacity={chosen ? 0.12 : 0} />
              {armHeight > 0 && <rect x={centre - bar - 1} y={BASE - armHeight} width={bar} height={armHeight} rx={Math.min(2, bar / 2)} fill="var(--color-accent)" />}
              {rulerHeight > 0 && <rect x={centre + 1} y={BASE - rulerHeight} width={bar} height={rulerHeight} rx={Math.min(2, bar / 2)} fill="none" stroke="var(--color-fg)" strokeOpacity={0.55} strokeWidth={1} />}
              {audioHeight > 0 && <rect x={centre - bar / 2} y={AUDIO_BASE - audioHeight} width={bar} height={audioHeight} fill="var(--color-muted)" fillOpacity={audioCertified ? 0.9 : 0.4} />}
            </g>
          );
        })}
        <line x1={LEFT - 3} x2={width - 2} y1={BASE} y2={BASE} stroke="var(--color-line-strong)" />
        <line x1={LEFT - 3} x2={width - 2} y1={AUDIO_BASE} y2={AUDIO_BASE} stroke="var(--color-line)" />
        {[...new Set(steps.map((step) => step.stage))].map((stage) => {
          const first = steps.find((step) => step.stage === stage)!;
          return <text key={stage} x={xOf(first)} y={HEIGHT - 1} fill="var(--color-muted)" fontSize={FONT - 1} fontFamily="var(--font-mono)">{prismStageName(stage)}</text>;
        })}
      </svg>
    </div>
  );
}

export function PrismPanel({ index, selection, onSelect }: { index: PrismIndex; selection: PrismSelection; onSelect: (next: Partial<PrismSelection> & { step?: number; stage?: string }) => void }) {
  const lanes = index.arms.map((arm) => prismLane(index, arm.arm));
  const scale = prismLaneScale(lanes);
  const audioScale = prismAudioScale(lanes);
  const steps = lanes[0]?.points.map((point) => point.step) ?? [];
  const matching = prismMatchingArms(index);
  const chosen = prismArmStep(index, selection);
  const chosenPoint = lanes.find((lane) => lane.arm === selection.arm)?.points.find((point) => point.step.stage === selection.stage && point.step.step === selection.step) ?? null;
  const audioCertified = index.standing.audio.standing === "observational";
  const song = index.labels.song;
  return (
    <section aria-label="Counterfactual Prism" className="min-w-0 space-y-3 rounded-lg border border-line bg-panel/60 p-3 text-meta [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-2xs font-semibold uppercase tracking-[0.14em] text-muted">Counterfactual Prism · {index.lane ?? "no"} lane</h3>
        <span className="flex flex-wrap gap-1">
          <ProvenanceTag kind="tap" detail="every number and picture here is derived from the take's own tap tensors, each re-hashed against the receipt before it is read (GET /api/lab/runs/[id]/prism)" />
          <ProvenanceTag kind="depiction" detail={index.labels.depiction} />
        </span>
      </div>
      <PrismVerdictCard index={index} />

      <div className="space-y-2">
        <p className="text-2xs text-muted">
          <span className="font-semibold text-fg/90">One lane per arm.</span> Every lane is a {index.labels.oneStep}. <span className="inline-block h-2 w-2 rounded-sm bg-accent align-middle" /> ‖arm − real‖/‖real‖ over the whole video latent;{" "}
          <span className="inline-block h-2 w-2 rounded-sm border border-fg/60 align-middle" /> one real step, the real guess&apos;s own change (the ruler); aud: the audio stream&apos;s change, on its own scale ({index.standing.audio.label}).
        </p>
        {lanes.map((lane, number) => {
          const label = index.arms.find((arm) => arm.arm === lane.arm)!;
          const active = lane.arm === selection.arm;
          const armStanding = prismArmStanding(index, lane.arm);
          return (
            <div key={lane.arm} data-prism-lane={lane.arm} className={cn("space-y-1 rounded-md border p-2", active ? "border-accent/60 bg-accent/5" : "border-line")}>
              <button
                type="button"
                aria-pressed={active}
                onClick={() => onSelect({ arm: lane.arm })}
                className="focusable flex w-full min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 text-left"
              >
                <span className="font-mono text-2xs text-muted">{number + 1}</span>
                <span className="font-mono text-meta font-semibold text-fg">{lane.arm.toUpperCase()}</span>
                <span data-prism-tag={label.tag} className={cn("rounded-full border px-1.5 py-px font-mono text-3xs", label.kind === "intervention" ? "border-brand-violet/50 text-brand-violet" : "border-warm/50 text-warm")}>{label.tag}</span>
                <span className="min-w-0 text-2xs text-muted">{label.meaning}</span>
              </button>
              <LaneChart lane={lane} steps={steps} scale={scale} audioScale={audioScale} selection={selection} audioCertified={audioCertified} onStep={(step) => onSelect({ arm: lane.arm, stage: step.stage, step: step.step })} />
              <p data-prism-arm-standing={armStanding.standing} title={armStanding.reason} className={cn("text-3xs [overflow-wrap:anywhere]", armStanding.standing === "observational" ? "text-good" : armStanding.standing === "never-observational" ? "text-danger" : "text-warm")}>{armStanding.label}</p>
              <p className="text-3xs text-muted">{label.oneStep}{label.textArm ? "; its words never leave the take and never reach an export" : ""}</p>
            </div>
          );
        })}
        {matching.map(([a, b]) => (
          <p key={`${a}=${b}`} className="text-2xs text-warm">{a.toUpperCase()} and {b.toUpperCase()} print the same numbers at every step (every value the route rounds to six decimals): one result under two names. Their tap files differ by SHA-256, so equal numbers are what is shown, not equal tensors.</p>
        ))}
      </div>

      {chosen && chosenPoint && (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-0.5 text-2xs">
          <dt className="text-muted">{selection.arm.toUpperCase()} here</dt>
          <dd className="font-mono text-fg/90">{prismStageName(selection.stage)} step {selection.step + 1} · {prismStepSigmaText(chosenPoint.step)}</dd>
          <dt className="text-muted">size</dt>
          <dd className="font-mono text-fg/90">{chosen.relL2?.toFixed(4) ?? "not recorded"} against one real step {chosenPoint.ruler?.toFixed(4) ?? "not recorded"} ({chosenPoint.rulerSide ?? "none"}){chosenPoint.ofRealStep !== null ? `: ${chosenPoint.ofRealStep.toFixed(2)} of it` : ""}</dd>
          <dt className="text-muted">direction</dt>
          <dd className="font-mono text-fg/90">into the step {chosen.direction.intoStep?.toFixed(3) ?? "none (a stage's first step)"} · out of it {chosen.direction.outOfStep?.toFixed(3) ?? "none (a stage's last step)"}</dd>
          <dt className="text-muted">a global grade</dt>
          <dd className="font-mono text-fg/90">{chosen.channelConstant?.normShare !== null && chosen.channelConstant?.normShare !== undefined ? `${(chosen.channelConstant.normShare * 100).toFixed(1)}% of the delta's norm is one constant per channel (${((chosen.channelConstant.energyShare ?? 0) * 100).toFixed(1)}% of its energy); the rest is structure` : "not recorded"}</dd>
          <dt className="text-muted">map</dt>
          <dd className="font-mono text-fg/90">median {chosen.map.median?.toFixed(3) ?? "?"} · p99.5 {chosen.map.p995?.toFixed(3) ?? "?"} · max {chosen.map.max?.toFixed(3) ?? "?"} · the top tenth of tokens holds {((chosen.map.top10EnergyShare ?? 0) * 100).toFixed(0)}% of the change&apos;s energy</dd>
          <dt className="text-muted">audio</dt>
          <dd className={cn("font-mono", audioCertified ? "text-fg/90" : "text-warm")}>{chosen.audioRel?.toFixed(4) ?? "not recorded"} · {chosen.audioStanding}</dd>
        </dl>
      )}

      <p className={cn("text-2xs", song.drawn ? "text-fg/85" : "text-muted")} data-prism-song={song.drawn ? "a2v" : "none"}>
        {song.drawn
          ? `${song.reason.charAt(0).toUpperCase()}${song.reason.slice(1)}. Drawing them under the audio lane is not built yet: no song is drawn here.`
          : `No song is drawn: ${song.reason.replace(/^no song is drawn: /, "")}.${index.lane === "i2v" ? " DEAF here is deaf to the sound the model is inventing." : ""}`}
      </p>

      <ul className="space-y-0.5 text-3xs leading-snug text-muted">
        <li>{index.labels.latentSpace}.</li>
        <li>Map: {index.labels.map}.</li>
        <li>Ruler: {index.labels.ruler}.</li>
        <li>Direction: {index.labels.direction}.</li>
        <li>Global grade: {index.labels.channelConstant}.</li>
        <li>Pictures: {index.labels.depiction}; {index.labels.depictionFrameZero}.</li>
        <li>{index.latentFrames}.</li>
        <li className="text-warm">{index.labels.seed}.</li>
        <li>{index.labels.words}.</li>
      </ul>
      {index.problems.length > 0 && <p className="text-2xs text-warm">The receipt's taps are not whole: {index.problems.join("; ")}.</p>}
    </section>
  );
}
