"use client";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  telemetryAttemptOwnerLabel,
  type TelemetryAttemptScope,
} from "@/lib/qa/telemetry-attempt-scope";
import { readGpuMemoryTelemetry } from "@/lib/qa/gpu-memory-telemetry";
import { ACCENT_WASH, Segmented } from "@/components/ui/primitives";
import { EngineList, QualityChecks, RenderTimes, TakeMotion } from "@/components/telemetry/telemetry-charts";
import { Disclosure, MediaThumb, MediaUnavailable, SectionHead, TELEMETRY_SECTION } from "@/components/telemetry/telemetry-kit";
import { TelemetryHeadline, TelemetryHero, type TelemetryLive } from "@/components/telemetry/telemetry-overview";
import {
  agoWords,
  clockWords,
  dayGroups,
  formatDuration,
  mediaDeleted,
  plural,
  RENDER_WINDOW,
  shotNames,
  shotPictures,
  telemetryHeadline,
} from "@/lib/telemetry/telemetry-view";
import { cn } from "@/lib/utils";
import { wordDiff } from "@/lib/text/word-diff";

/**
 * Read-only anomaly projection over captured telemetry. Render timings per
 * stage, QA gate outcomes and retakes, VLM score distribution, and per-take
 * motion telemetry make patterns inspectable. The authoritative, Run-scoped
 * Generation Receipt is a separate projection.
 *
 * THE PAGE AS A STORY (owner, 2026-11-17: "a completely overhaul and redesign
 * of the telemetry page ... cutting edge look and feel and amazing UX"): the
 * header, a calm strip saying what the evidence can and cannot be trusted for,
 * a plain-words headline with its figures, the charts, the patterns, and the
 * case files as a timeline with each take's picture. Engineering detail sits
 * behind disclosures; nothing that was shown before is deleted, every control
 * keeps its action, and the recovery quarantine's paused actions stay paused.
 */

interface Render {
  id: string;
  kind: string;
  stage: string | null;
  status: string;
  shotId: string | null;
  projectId: string | null;
  shotLabel?: string | null;
  projectName?: string | null;
  engine?: string | null;
  method?: string | null;
  seconds: number | null;
  attempts: number;
  at: string;
  error: string | null;
}
type ForensicPriority = "critical" | "high" | "medium" | "info";
type ForensicTab = "evidence" | "history" | "workflow" | "prompt" | "metrics";

interface ForensicCase {
  id: string;
  kind: string;
  scope: TelemetryAttemptScope;
  run: {
    id: string;
    kind: string;
    projectId: string;
    shotId: string | null;
    resourceType: string | null;
    resourceId: string | null;
    receiptPath: string | null;
  } | null;
  priority: ForensicPriority;
  category: string;
  title: string;
  summary: string;
  projectId: string | null;
  projectName: string | null;
  shotId: string | null;
  shotLabel: string | null;
  stage: string | null;
  status: string;
  engine: string | null;
  method: string | null;
  templateId: string | null;
  at: string;
  seconds: number | null;
  queueSeconds: number | null;
  dimensions: string | null;
  seed: number | null;
  qualityTier: string | null;
  evidence: string[];
  recommendations: string[];
  prompt: string | null;
  negativePrompt: string | null;
  context: Record<string, unknown>;
  measurements: Record<string, unknown>;
  workflow: {
    hash: string | null;
    templateId: string | null;
    nodeCount: number;
    nodeTypes: Record<string, number>;
    graph: unknown | null;
  };
  knobs: SamplerKnobs;
  artifacts: {
    role: string;
    filename: string;
    subfolder: string | null;
    type: string | null;
    mediaKind: string | null;
    width: number | null;
    height: number | null;
    seconds: number | null;
    existsOnDisk: boolean | null;
  }[];
  keyframeRef: MediaRef | null;
  clipRef: MediaRef | null;
  retakes: {
    verdict: string;
    score: number;
    attempt: number | null;
    reasons: string[];
    keyframe: string | null;
    at: string;
  }[];
  recommendationStates: Record<string, { id: string; status: "open" | "tried" | "worked" | "failed" }>;
  siblings: {
    id: string;
    status: string;
    stage: string | null;
    engine: string | null;
    seconds: number | null;
    at: string;
    seed: number | null;
    workflowHash: string | null;
    qualityTier: string | null;
    gateScore: number | null;
    gateVerdict: string | null;
    diff: string[];
    prompt: string | null;
    knobs: SamplerKnobs;
    workflowDiff: string[];
    keyframeRef: MediaRef | null;
    adopted: boolean;
  }[];
}

interface MediaRef {
  filename: string;
  subfolder: string;
  type: string;
  /** False when the file has been deleted since the record was written (GET /api/telemetry marks it). */
  available?: false;
}

interface SamplerKnobs {
  steps: number | null;
  cfg: number | null;
  sampler: string | null;
  scheduler: string | null;
  denoise: number | null;
}
interface Telemetry {
  generatedAt: string;
  schemaVersion: string;
  recovery: {
    active: true;
    evidenceEpoch: string;
    legacyJsonlImport: "quarantined";
    generatedRecommendations: "quarantined";
    recommendationActions: "quarantined";
    nextAttemptAnalysis: "confounded-observation-only";
    quarantinedRecommendationRecords: number;
  };
  renders: Render[];
  gate: {
    total: number;
    pass: number;
    fail: number;
    retakes: number;
    savedByRetake: number;
    recent: Record<string, unknown>[];
  };
  vlm: { scores: number[]; recent: Record<string, unknown>[] };
  clips: Record<string, unknown>[];
  intelligence: {
    attempts: number;
    succeeded: number;
    failed: number;
    stopped: number;
    gpuSeconds: number;
    wastedSeconds: number;
    topFailures: { reason: string; count: number }[];
    byEngine: { engine: string; stage: string; count: number; avgSeconds: number | null; failRate: number }[];
    preferenceEvents: number;
    recentPreferences: Record<string, unknown>[];
  };
  forensics: {
    cases: ForensicCase[];
    watchCount: number;
    criticalCount: number;
  };
  insights: {
    clusters: {
      kind: string;
      key: string;
      count: number;
      shots: number;
      observation: string;
    }[];
    deadLetters: { site: string; count: number; lastError: string; lastAt: string }[];
    calibration: { metric: string; threshold: number; values: number[]; failShare: number | null }[];
    hotspots: { sceneNumber: number; projectName: string | null; attempts: number; gateFails: number; failRate: number }[];
    drift: { metric: string; recent: number; baseline: number; recentN: number; baselineN: number }[];
    observedNextAttemptOutcomes: {
      reason: string;
      laterLadderAttempts: number;
      laterLadderPasses: number;
      laterResetAttempts: number;
      laterResetPasses: number;
      provenance: "confounded";
    }[];
  };
}

const DATA_SURFACE = "border border-line/80 bg-bg/60";
const SUB_SURFACE = "border border-line/70 bg-panel-2/40";
const QUIET = "rounded-lg border border-dashed border-line-strong/60 px-4 py-3 text-sm text-muted";

// ── What the evidence can be trusted for ────────────────────────────────────

/**
 * THE EVIDENCE STRIP: the states that qualify everything below it, said calmly in plain words, each with its raw
 * detail behind a disclosure. The recovery quarantine is always there (the page reads, it never advises); a telemetry
 * write that failed says the evidence may be incomplete; failed render jobs point at Logs. Nothing here is a control
 * that changes anything.
 */
function EvidenceStrip({ recovery, deadLetters, failed }: {
  recovery: Telemetry["recovery"];
  deadLetters: Telemetry["insights"]["deadLetters"];
  failed: number;
}) {
  const writes = deadLetters.reduce((a, d) => a + d.count, 0);
  return (
    <section aria-label="What this evidence can be trusted for" className="zb-hdr-chip min-w-0 divide-y divide-line/60 rounded-2xl">
      <StripItem tone="warm" title="Read-only while the evidence is rebuilt."
        lead="Recipe advice, recommendation actions and the old log import are paused. Every case file stays open to read.">
        <Disclosure tone="warm" summary="What is paused, exactly">
          <div className="space-y-2 text-xs leading-relaxed text-warm/90">
            <p>
              <span className="font-semibold">Recovery quarantine · {recovery.evidenceEpoch}</span>
              {". "}This anomaly dashboard is read-only. Legacy JSONL import, generated recipe advice, and recommendation actions are paused. Captured telemetry evidence and case files remain visible; the Run-scoped Generation Receipt is separate.
              {recovery.quarantinedRecommendationRecords > 0 && (
                <span> {recovery.quarantinedRecommendationRecords} historical recommendation record{recovery.quarantinedRecommendationRecords === 1 ? " is" : "s are"} preserved but inactive.</span>
              )}
            </p>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-0.5 font-mono text-2xs text-muted">
              <dt>legacy JSONL import</dt><dd>{recovery.legacyJsonlImport}</dd>
              <dt>generated recommendations</dt><dd>{recovery.generatedRecommendations}</dd>
              <dt>recommendation actions</dt><dd>{recovery.recommendationActions}</dd>
              <dt>next-attempt analysis</dt><dd>{recovery.nextAttemptAnalysis}</dd>
            </dl>
          </div>
        </Disclosure>
      </StripItem>
      {writes > 0 && (
        <StripItem tone="danger" title={`${plural(writes, "telemetry write")} failed, so the evidence below may be incomplete.`}
          lead="A measurement that could not be saved is missing from these charts and case files.">
          <Disclosure tone="danger" summary={deadLetters.length === 1 ? "The failed write" : `The ${deadLetters.length} places writes failed`}>
            <div className="space-y-2">
              <p className="text-xs text-danger/90">
                Telemetry dead-letter: {writes} write failure{writes === 1 ? "" : "s"}. The captured evidence below may be incomplete.
              </p>
              <ul className="space-y-1.5">
                {deadLetters.slice(0, 5).map((d) => (
                  <li key={d.site} className="min-w-0 rounded-md border border-danger/25 bg-danger/5 px-3 py-2 font-mono text-2xs leading-relaxed text-danger/85">
                    <span className="break-all font-semibold">{d.site}</span> ×{d.count} · {formatStamp(d.lastAt)}
                    <span className="block break-all text-danger/75">last: {d.lastError}</span>
                  </li>
                ))}
              </ul>
            </div>
          </Disclosure>
        </StripItem>
      )}
      {failed > 0 && (
        <StripItem tone="danger" title={`${failed} failed render job${failed === 1 ? "" : "s"} in the recent window.`}
          lead={<>Check <Link href="/logs" className="focusable font-semibold text-fg underline decoration-line-strong underline-offset-2 hover:decoration-accent">Logs</Link> for what each one said.</>} />
      )}
    </section>
  );
}

function StripItem({ tone, title, lead, children }: { tone: "warm" | "danger"; title: string; lead: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-wrap items-start gap-x-4 gap-y-2 px-4 py-3 sm:px-5">
      <p className="flex min-w-0 flex-[1_1_28rem] items-start gap-3 text-sm leading-snug">
        <span aria-hidden className={cn("mt-1.5 size-2 shrink-0 rounded-full", tone === "warm" ? "bg-warm shadow-[0_0_10px_var(--color-warm)]" : "bg-danger shadow-[0_0_10px_var(--color-danger)]")} />
        <span className="min-w-0">
          <span className={cn("font-semibold", tone === "warm" ? "text-warm" : "text-danger")}><span className="sr-only">{tone === "warm" ? "Caution: " : "Warning: "}</span>{title}</span>{" "}
          <span className="text-muted">{lead}</span>
        </span>
      </p>
      {/* Closed, the disclosure sits at the row's end; opened, its detail takes the row below the words. */}
      {children && <div className="min-w-0 basis-full pl-5 sm:basis-auto sm:pl-0 sm:has-[details[open]]:basis-full sm:has-[details[open]]:pl-5">{children}</div>}
    </div>
  );
}

// ── Patterns: what keeps happening, and what is not measured yet ─────────────

function CalibrationChart({ cal }: { cal: Telemetry["insights"]["calibration"][number] }) {
  const values = cal.values;
  const max = Math.max(...values, cal.threshold * 1.5) || 1;
  const bins = new Array<number>(24).fill(0);
  values.forEach((v) => {
    bins[Math.min(23, Math.floor((v / max) * 24))] += 1;
  });
  const bmax = Math.max(...bins, 1);
  const floor = Math.min(100, (cal.threshold / max) * 100);
  return (
    <div className="min-w-0">
      <div className="mb-1.5 flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 text-xs">
        <span className="font-semibold text-fg">{cal.metric}</span>
        <span className="text-muted">
          {cal.values.length} samples · {cal.failShare == null ? "—" : `${Math.round(cal.failShare * 100)}% below floor`}
        </span>
      </div>
      <div className="relative h-20 border-b border-line">
        <div className="absolute inset-0 flex items-end gap-px">
          {bins.map((count, i) => {
            const from = (i / 24) * max;
            return (
              <span key={i} title={`${from.toFixed(2)} to ${(((i + 1) / 24) * max).toFixed(2)}: ${count}`}
                className={cn("zb-tel-grow-y block min-w-0 flex-1 rounded-t-sm", from < cal.threshold ? "bg-danger/60" : "bg-accent/70")}
                style={{ height: `${(count / bmax) * 100}%` }} />
            );
          })}
        </div>
        <span aria-hidden className="absolute inset-y-0 w-px bg-warm" style={{ left: `${floor}%` }} />
        <span className={cn("absolute top-0 whitespace-nowrap text-2xs font-semibold text-warm", floor > 70 ? "-translate-x-full pr-1" : "pl-1")} style={{ left: `${floor}%` }}>floor {cal.threshold}</span>
      </div>
      <div className="mt-1 flex justify-between text-2xs tabular-nums text-muted"><span>0</span><span>{max.toFixed(2)}</span></div>
    </div>
  );
}

function DriftRows({ drift }: { drift: Telemetry["insights"]["drift"] }) {
  return (
    <div className="space-y-1.5">
      {drift.map((d) => {
        const delta = d.recent - d.baseline;
        const pct = d.baseline !== 0 ? delta / Math.abs(d.baseline) : 0;
        const worse = d.metric === "gate pass rate" || d.metric === "VLM score" || d.metric === "motion mean" ? delta < 0 : delta > 0;
        const fmt = (v: number) => (d.metric === "gate pass rate" ? `${Math.round(v * 100)}%` : v.toFixed(2));
        const moved = Math.abs(pct) >= 0.05;
        return (
          <div key={d.metric} className={`${SUB_SURFACE} flex min-w-0 flex-wrap items-center justify-between gap-x-3 rounded-md px-3 py-1.5 text-xs`}>
            <span className="text-fg">{d.metric}</span>
            <span className="text-muted">
              {fmt(d.baseline)} → <span className={!moved ? "text-muted" : worse ? "font-semibold text-danger" : "font-semibold text-good"}>{moved && <span aria-hidden>{worse ? "▼ " : "▲ "}</span>}{fmt(d.recent)}</span>
              <span className="ml-2 text-muted/70">n={d.recentN}/{d.baselineN}</span>
            </span>
          </div>
        );
      })}
    </div>
  );
}

function HotspotTable({ hotspots }: { hotspots: Telemetry["insights"]["hotspots"] }) {
  return (
    <div className={`${DATA_SURFACE} overflow-hidden rounded-md`}>
      <div className="grid grid-cols-[.9fr_1.4fr_.6fr_.6fr_.7fr] border-b border-line bg-panel-2/45 px-2 py-1.5 text-2xs uppercase tracking-wider text-muted">
        <span>Scene</span>
        <span>Project</span>
        <span className="text-right">N</span>
        <span className="text-right">Fails</span>
        <span className="text-right">Rate</span>
      </div>
      {hotspots.map((h) => (
        <div key={`${h.projectName}-${h.sceneNumber}`} className="grid grid-cols-[.9fr_1.4fr_.6fr_.6fr_.7fr] border-b border-line/60 px-2 py-1.5 text-xs last:border-0">
          <span className="text-fg">Scene {h.sceneNumber}</span>
          <span className="truncate text-muted">{h.projectName ?? "—"}</span>
          <span className="text-right text-muted">{h.attempts}</span>
          <span className="text-right text-danger">{h.gateFails}</span>
          <span className={h.failRate > 0.5 ? "text-right text-danger" : "text-right text-warm"}>{Math.round(h.failRate * 100)}%</span>
        </div>
      ))}
    </div>
  );
}

function ObservedNextAttemptTable({ rows }: { rows: Telemetry["insights"]["observedNextAttemptOutcomes"] }) {
  const rate = (passes: number, attempts: number) => (attempts ? `${passes}/${attempts} (${Math.round((passes / attempts) * 100)}%)` : "—");
  return (
    <div className={`${DATA_SURFACE} overflow-hidden rounded-md`}>
      <p className="border-b border-warm/40 bg-warm/10 px-2 py-1.5 text-2xs text-warm">
        Confounded observation: the attempt counter does not prove which seed, prompt, graph, or input changed.
      </p>
      <div className="grid grid-cols-[1.6fr_.8fr_.8fr] border-b border-line bg-panel-2/45 px-2 py-1.5 text-2xs uppercase tracking-wider text-muted">
        <span>Recorded failure reason</span>
        <span className="text-right">Later ladder pass</span>
        <span className="text-right">Later reset pass</span>
      </div>
      {rows.map((e) => (
        <div key={e.reason} className="grid grid-cols-[1.6fr_.8fr_.8fr] border-b border-line/60 px-2 py-1.5 text-xs last:border-0">
          <span className="whitespace-pre-wrap break-words text-muted">{e.reason}</span>
          <span className="text-right text-accent">{rate(e.laterLadderPasses, e.laterLadderAttempts)}</span>
          <span className="text-right text-warm">{rate(e.laterResetPasses, e.laterResetAttempts)}</span>
        </div>
      ))}
    </div>
  );
}

function InsightClusters({ clusters }: { clusters: Telemetry["insights"]["clusters"] }) {
  return (
    <ul className="space-y-2">
      {clusters.map((cl) => (
        <li key={`${cl.kind}-${cl.key}`} className="min-w-0 rounded-lg border border-warm/25 bg-warm/5 px-3.5 py-2.5">
          <div className="mb-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
            <span className="rounded-full border border-warm/50 bg-warm/10 px-2 py-0.5 text-2xs font-semibold tabular-nums text-warm">
              ×{cl.count}
            </span>
            <span className="min-w-0 whitespace-pre-wrap break-words font-semibold text-fg">{cl.key}</span>
            <span className="ml-auto shrink-0 text-2xs text-muted/75">
              {cl.shots} shot{cl.shots === 1 ? "" : "s"}
            </span>
          </div>
          <p className="text-xs leading-snug text-muted">{cl.observation}</p>
        </li>
      ))}
    </ul>
  );
}

/** One finding in the Patterns section: its name, a hint, and what it found. */
function Finding({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <div className="min-w-0 space-y-2.5">
      <h3 className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-sm font-semibold text-fg">{title}<span className="text-xs font-normal text-muted">{hint}</span></h3>
      {children}
    </div>
  );
}

/**
 * WHAT KEEPS HAPPENING: recurring failures, the gate's calibration, drift, hotspot scenes and what followed a failure,
 * each shown only when it found something, then one quiet list of every analysis still waiting for data and what it
 * waits for. Telemetry associations only, never causal recipe advice.
 */
function Patterns({ data }: { data: Telemetry }) {
  const { insights } = data;
  const waiting: { name: string; when: string }[] = [];
  if (!data.gate.total) waiting.push({ name: "QA gate outcomes", when: "appear when the gate checks a shot's still after it renders." });
  if (!data.vlm.scores.length) waiting.push({ name: "Critic scores", when: "appear when the vision critic scores a still." });
  if (!data.clips.length) waiting.push({ name: "Clip motion", when: "appears when a finished clip is measured." });
  if (!insights.clusters.length) waiting.push({ name: "Observed recurrence", when: "appears when the same gate reason, critic problem, or slowdown shows up across attempts." });
  if (!insights.calibration.length) waiting.push({ name: "Gate calibration", when: "needs ~8+ gate reviews to draw a distribution." });
  if (!insights.drift.length) waiting.push({ name: "Quality drift", when: "needs enough history to compare the last 50 attempts with the 200 before." });
  if (!insights.hotspots.length) waiting.push({ name: "Scene hotspots", when: "no scene is failing disproportionately." });
  if (!insights.observedNextAttemptOutcomes.length) waiting.push({ name: "Observed next-attempt outcomes", when: "needs more consecutive telemetry history before it can show observed next-attempt outcomes." });
  const found = insights.clusters.length + insights.calibration.length + insights.drift.length + insights.hotspots.length + insights.observedNextAttemptOutcomes.length;
  return (
    <section aria-labelledby="telemetry-patterns" className={cn(TELEMETRY_SECTION, "@container")}>
      <SectionHead id="telemetry-patterns" eyebrow="Patterns" title="What keeps happening"
        blurb="Things that recur across renders. These are telemetry associations only, never causal recipe advice." />
      <div className={cn("mt-5 grid min-w-0 grid-cols-1 gap-8", found > 0 && waiting.length > 0 && "@5xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]")}>
        {found > 0 && (
          <div className="grid min-w-0 grid-cols-1 gap-7 @3xl:grid-cols-2">
            {insights.clusters.length > 0 && (
              <Finding title="Observed recurrence" hint="telemetry associations only · no causal recipe advice">
                <InsightClusters clusters={insights.clusters} />
              </Finding>
            )}
            {insights.calibration.length > 0 && (
              <Finding title="Gate calibration" hint="measured distributions vs the thresholds judging them">
                <div className="space-y-4">{insights.calibration.map((cal) => <CalibrationChart key={cal.metric} cal={cal} />)}</div>
              </Finding>
            )}
            {insights.drift.length > 0 && (
              <Finding title="Quality drift" hint="last 50 vs the 200 before">
                <DriftRows drift={insights.drift} />
              </Finding>
            )}
            {insights.hotspots.length > 0 && (
              <Finding title="Scene hotspots" hint="scenes eating disproportionate retakes">
                <HotspotTable hotspots={insights.hotspots} />
              </Finding>
            )}
            {insights.observedNextAttemptOutcomes.length > 0 && (
              <Finding title="Observed next-attempt outcomes" hint="confounded association · not knob efficacy">
                <ObservedNextAttemptTable rows={insights.observedNextAttemptOutcomes} />
              </Finding>
            )}
          </div>
        )}
        {waiting.length > 0 && (
          <div className="min-w-0">
            <p className="text-meta font-semibold uppercase tracking-[0.25em] text-muted">Not measured yet</p>
            <ul className="mt-2 divide-y divide-line/50">
              {waiting.map((item) => (
                <li key={item.name} className="flex min-w-0 items-start gap-3 py-2 text-xs leading-snug">
                  <span aria-hidden className="mt-1 size-1.5 shrink-0 rounded-full bg-line-strong" />
                  <span className="min-w-0"><span className="font-semibold text-fg/90">{item.name}</span> <span className="text-muted">{item.when}</span></span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}

// ── The case files ──────────────────────────────────────────────────────────

const PRIORITY_WORDS: Record<ForensicPriority, string> = { critical: "Critical", high: "High", medium: "Worth a look", info: "Normal" };

function priorityStyle(priority: ForensicPriority): string {
  if (priority === "critical") return "border-danger/70 bg-danger/15 text-danger";
  if (priority === "high") return "border-danger/50 bg-danger/10 text-danger";
  if (priority === "medium") return "border-warm/60 bg-warm/10 text-warm";
  return "border-line bg-panel-2/45 text-muted";
}

function priorityDot(priority: ForensicPriority): string {
  if (priority === "critical" || priority === "high") return "bg-danger shadow-[0_0_8px_var(--color-danger)]";
  if (priority === "medium") return "bg-warm shadow-[0_0_8px_var(--color-warm)]";
  return "bg-good/70";
}

function mediaUrl(ref: MediaRef | null): string | null {
  if (!ref?.filename || mediaDeleted(ref)) return null;
  const q = new URLSearchParams({ filename: ref.filename, subfolder: ref.subfolder, type: ref.type });
  return `/api/comfy/view?${q}`;
}

const isVideoRef = (ref: MediaRef | null) => /\.(mp4|webm|mov|mkv)$/i.test(ref?.filename ?? "");
/** Under "Case files", a title's "Case file · " prefix says nothing; an anomaly's own word ("Slow attempt") stays. */
const caseTitle = (title: string) => title.replace(/^Case file · /, "");

function knobChips(knobs: SamplerKnobs): string[] {
  const chips: string[] = [];
  if (knobs.steps != null) chips.push(`steps ${knobs.steps}`);
  if (knobs.cfg != null) chips.push(`cfg ${knobs.cfg}`);
  if (knobs.sampler) chips.push(knobs.sampler);
  if (knobs.scheduler) chips.push(knobs.scheduler);
  if (knobs.denoise != null && knobs.denoise !== 1) chips.push(`denoise ${knobs.denoise}`);
  return chips;
}

function formatStamp(value: string): string {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString();
}

function JsonBlock({ value }: { value: unknown }) {
  return (
    <pre className={`${DATA_SURFACE} max-h-[380px] overflow-auto rounded-md p-3 font-mono text-meta leading-relaxed text-muted`}>
      {JSON.stringify(value, null, 2)}
    </pre>
  );
}

function SubHeading({ children }: { children: ReactNode }) {
  return <h4 className="mb-2 text-meta font-semibold uppercase tracking-[0.2em] text-muted">{children}</h4>;
}

function EmptyForensics() {
  return (
    <div className={QUIET}>
      No render attempts have enough captured evidence yet. New renders will create case files with
      workflow snapshots, prompt context, QA results, and motion measurements.
    </div>
  );
}

/**
 * THE CASE FILES AS A TIMELINE: newest first, by day, each with its take's picture where the case already carries one,
 * what happened in plain words, and when. The same buttons open the same cases; the order is the clock's, not the
 * priority queue's, so an anomaly is flagged where it happened.
 */
function CaseQueue({
  cases,
  selectedId,
  onSelect,
  now,
}: {
  cases: ForensicCase[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  now: number;
}) {
  if (!cases.length) return <p className={QUIET}>No case file matches this filter or search.</p>;
  // The grid row's height is set by the case file on the right; the queue
  // stretches to match it and scrolls internally (absolute child inside a
  // relative wrapper keeps the queue's own content from growing the row).
  return (
    <div className="relative min-h-[460px] self-stretch">
      <ol aria-label="Case files, newest first" className={`${DATA_SURFACE} absolute inset-0 overflow-auto rounded-xl`}>
        {dayGroups(cases, now).map((group) => (
          <li key={group.key}>
            <p className="sticky top-0 z-10 border-b border-line/60 bg-panel/95 px-3 py-1.5 text-2xs font-semibold uppercase tracking-[0.25em] text-muted backdrop-blur">
              {group.label} <span className="font-normal normal-case tracking-normal text-muted/70">· {group.items.length}</span>
            </p>
            <ol>
              {group.items.map((c) => {
                const selected = c.id === selectedId;
                const flagged = c.priority !== "info";
                return (
                  <li key={c.id}>
                    <button
                      type="button"
                      onClick={() => onSelect(c.id)}
                      aria-current={selected ? "true" : undefined}
                      className={cn(
                        "focusable grid w-full min-w-0 grid-cols-[5rem_minmax(0,1fr)] items-start gap-3 border-b border-l-2 border-b-line/50 px-3 py-2.5 text-left transition-colors",
                        selected ? "border-l-accent bg-accent/10" : flagged ? "border-l-warm/70 hover:bg-panel-2/50" : "border-l-transparent hover:bg-panel-2/50",
                      )}
                      title={c.summary}
                    >
                      <MediaThumb picture={c.keyframeRef} label={c.shotLabel ?? c.title} />
                      <span className="min-w-0">
                        <span className="flex min-w-0 items-center gap-2">
                          <span aria-hidden className={cn("size-2 shrink-0 rounded-full", priorityDot(c.priority))} />
                          <span className="truncate text-sm font-semibold text-fg">{caseTitle(c.title)}</span>
                        </span>
                        {flagged && (
                          <span className="mt-0.5 block text-xs leading-snug text-warm">
                            <span className="font-semibold">{PRIORITY_WORDS[c.priority]}: </span>{c.summary}
                          </span>
                        )}
                        <span className="mt-1 flex min-w-0 flex-wrap gap-x-2.5 gap-y-0.5 text-2xs text-muted/80">
                          <span className="tabular-nums">{clockWords(c.at)}</span>
                          <span>{c.engine ?? "unknown engine"}</span>
                          <span>{c.seconds == null ? "open" : formatDuration(c.seconds)}</span>
                          <span className="truncate">{c.scope}</span>
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </li>
        ))}
      </ol>
    </div>
  );
}

function FactGrid({ c }: { c: ForensicCase }) {
  const facts = [
    ["status", c.status],
    ["stage", c.stage ?? "unknown"],
    ["engine", c.engine ?? "unknown"],
    ["template", c.templateId ?? "unknown"],
    ["workflow", c.workflow.hash ? c.workflow.hash.slice(0, 10) : "missing"],
    ["size", c.dimensions ?? "unknown"],
    ["seed", c.seed == null ? "unknown" : String(c.seed)],
    ["quality", c.qualityTier ?? "unknown"],
    ["render", c.seconds == null ? "open" : formatDuration(c.seconds)],
    ["queue", c.queueSeconds == null ? "n/a" : formatDuration(c.queueSeconds)],
    ["steps", c.knobs.steps == null ? "—" : String(c.knobs.steps)],
    ["cfg", c.knobs.cfg == null ? "—" : String(c.knobs.cfg)],
    ["sampler", c.knobs.sampler ?? "—"],
    ["scheduler", c.knobs.scheduler ?? "—"],
    ["denoise", c.knobs.denoise == null ? "—" : String(c.knobs.denoise)],
    ...(() => {
      const gpu = readGpuMemoryTelemetry(c.context);
      const gb = (mb: number | null) => (mb ? `${(mb / 1024).toFixed(1)}GB` : "—");
      /* On the Spark both peaks are the whole unified pool, helpers included:
       * labelled so, and followed by what this Run itself drew down. */
      const scope = gpu?.peaksAreBoxWide ? " (box)" : "";
      const rows: [string, string][] = [
        [`vram peak${scope}`, gb(gpu?.vramPeakMb ?? null)],
        [`host peak${scope}`, gb(gpu?.hostPeakMb ?? null)],
      ];
      if (gpu?.preSubmitMemAvailableMb != null) rows.push(["avail at submit", gb(gpu.preSubmitMemAvailableMb)]);
      if (gpu?.minMemAvailableMb != null) rows.push(["avail lowest", gb(gpu.minMemAvailableMb)]);
      if (gpu?.minSwapFreeMb != null) rows.push(["swap free lowest", `${(gpu.minSwapFreeMb / 1024).toFixed(1)}GB`]);
      return rows;
    })(),
  ];
  const resourceIdentity = c.run?.resourceType && c.run.resourceId
    ? `${c.run.resourceType}:${c.run.resourceId}`
    : "not indexed on a durable Run";
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 2xl:grid-cols-5">
      <div className={`${SUB_SURFACE} col-span-full grid min-w-0 grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 gap-y-1 rounded-lg px-3 py-2 text-xs`}>
        <span className="uppercase tracking-wider text-muted">Attempt</span>
        <code className="break-all text-fg">{c.id}</code>
        <span className="uppercase tracking-wider text-muted">Durable Run</span>
        <code className="break-all text-fg">
          {c.run?.id ?? "not linked: telemetry job_id did not join the durable job ledger"}
        </code>
        <span className="uppercase tracking-wider text-muted">Resource</span>
        <code className="break-all text-fg">{resourceIdentity}</code>
        {c.run && (
          <>
            <span className="uppercase tracking-wider text-muted">Run scope</span>
            <code className="break-all text-fg">
              project={c.run.projectId || "none"} · Shot={c.run.shotId ?? "none"}
            </code>
            <span className="uppercase tracking-wider text-muted">Receipt</span>
            <span className={c.run.receiptPath ? "text-good" : "text-muted"}>
              {c.run.receiptPath
                ? "immutable receipt event recorded"
                : "no immutable receipt event recorded for this durable Run"}
            </span>
          </>
        )}
      </div>
      {facts.map(([k, v]) => (
        <div key={k} className={`${SUB_SURFACE} min-w-0 rounded-md px-2.5 py-1.5`}>
          <div className="text-2xs uppercase tracking-wider text-muted">{k}</div>
          <div className="truncate text-xs font-semibold text-fg" title={v}>{v}</div>
        </div>
      ))}
    </div>
  );
}

function CaseMedia({ c }: { c: ForensicCase }) {
  const keyframeUrl = mediaUrl(c.keyframeRef);
  const clipUrl = mediaUrl(c.clipRef);
  // Retakes share the shot's output subfolder — reuse the adopted keyframe's ref.
  const ladder = mediaDeleted(c.keyframeRef) ? [] : c.retakes.filter((r) => r.keyframe);
  const gone = [c.keyframeRef, c.clipRef].filter((ref) => mediaDeleted(ref)) as MediaRef[];
  if (!keyframeUrl && !clipUrl && !ladder.length && !gone.length) return null;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-3">
        {gone.map((ref) => (
          <figure key={`${ref.subfolder}/${ref.filename}`} className="min-w-0 flex-[1_1_14rem]">
            <MediaUnavailable label={ref.filename} className="aspect-video w-full max-w-[420px] text-xs" />
            <figcaption className="mt-1 truncate text-2xs text-muted" title={ref.filename}>{ref === c.clipRef ? "clip" : "keyframe"} · {ref.filename} · deleted</figcaption>
          </figure>
        ))}
        {keyframeUrl && (
          <figure className="min-w-0 flex-[1_1_14rem]">
            {isVideoRef(c.keyframeRef) ? (
              <video src={keyframeUrl} controls muted loop preload="metadata" className="max-h-[340px] w-full rounded-lg bg-bg object-contain ring-1 ring-line" />
            ) : (
              <a href={keyframeUrl} target="_blank" rel="noreferrer">
                <img
                  src={keyframeUrl}
                  alt="keyframe"
                  onError={(e) => {
                    e.currentTarget.style.display = "none";
                  }}
                  className="max-h-[340px] w-full rounded-lg bg-bg object-contain ring-1 ring-line"
                />
              </a>
            )}
            <figcaption className="mt-1 truncate text-2xs text-muted" title={c.keyframeRef?.filename}>keyframe · {c.keyframeRef?.filename}</figcaption>
          </figure>
        )}
        {clipUrl && (
          <figure className="min-w-0 flex-[1_1_14rem]">
            <video src={clipUrl} controls muted loop preload="metadata" className="max-h-[340px] w-full rounded-lg bg-bg ring-1 ring-line" />
            <figcaption className="mt-1 truncate text-2xs text-muted" title={c.clipRef?.filename}>clip · {c.clipRef?.filename}</figcaption>
          </figure>
        )}
      </div>
      {ladder.length > 1 && (
        <div>
          <SubHeading>
            Retake ladder <span className="normal-case tracking-normal text-muted/70">· seed-luck vs systematic, at a glance</span>
          </SubHeading>
          <div className="flex flex-wrap gap-2">
            {ladder.map((r) => {
              const url = mediaUrl(
                r.keyframe
                  ? { filename: r.keyframe, subfolder: c.keyframeRef?.subfolder ?? "", type: c.keyframeRef?.type ?? "output" }
                  : null,
              );
              return (
                <figure key={`${r.attempt}-${r.keyframe}`} className="w-[150px]">
                  {url ? (
                    <a href={url} target="_blank" rel="noreferrer">
                      <img
                        src={url}
                        alt={`attempt ${r.attempt}`}
                        onError={(e) => {
                          e.currentTarget.style.visibility = "hidden";
                        }}
                        className="h-[90px] w-full rounded border border-line/80 object-cover"
                      />
                    </a>
                  ) : (
                    <div className="flex h-[90px] items-center justify-center rounded border border-line/60 text-2xs text-muted">no file</div>
                  )}
                  <figcaption className={`mt-0.5 text-2xs ${r.verdict === "pass" ? "text-accent" : "text-danger"}`}>
                    #{r.attempt ?? 0} · {r.verdict} {r.score.toFixed(2)}
                  </figcaption>
                </figure>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function EvidenceTab({ c, onSelectSibling }: { c: ForensicCase; onSelectSibling?: (id: string) => void }) {
  const [openDiff, setOpenDiff] = useState<string | null>(null);
  return (
    <div className="grid min-w-0 grid-cols-1 gap-5 lg:grid-cols-2">
      <div className="min-w-0">
        <SubHeading>Evidence</SubHeading>
        <ul className="space-y-2">
          {c.evidence.map((e) => (
            <li key={e} className="rounded-r-md border-l-2 border-accent bg-panel-2/35 px-3 py-2 text-sm text-fg">
              {e}
            </li>
          ))}
        </ul>
      </div>
      <div className="min-w-0">
        <SubHeading>
          Recommendation quarantine
        </SubHeading>
        <p className="rounded-md border border-warm/40 bg-warm/5 px-3 py-2 text-xs leading-snug text-warm">
          Advice and recipe actions are paused during baseline recovery. Opening this case shows its captured telemetry evidence but does not generate, save, or score a suggested fix.
        </p>
      </div>
      <div className="min-w-0 lg:col-span-2">
        <SubHeading>
          Sibling Attempts <span className="normal-case tracking-normal text-muted/70">· what changed vs this take</span>
        </SubHeading>
        {c.siblings.length ? (
          <div className={`${DATA_SURFACE} overflow-hidden rounded-md`}>
            {c.siblings.map((s) => (
              <div key={s.id} className="border-b border-line/60 last:border-0">
                <div className="flex items-start gap-2 px-2 py-1.5">
                  {mediaUrl(s.keyframeRef) ? (
                    <img
                      src={mediaUrl(s.keyframeRef)!}
                      alt=""
                      className="h-[54px] w-[86px] shrink-0 rounded border border-line/70 object-cover"
                    />
                  ) : mediaDeleted(s.keyframeRef) ? (
                    <MediaUnavailable label={s.keyframeRef?.filename} className="h-[54px] w-[86px] shrink-0" />
                  ) : (
                    <div className="flex h-[54px] w-[86px] shrink-0 items-center justify-center rounded border border-line/50 text-3xs text-muted/60">
                      no frame
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => onSelectSibling?.(s.id)}
                    className="focusable min-w-0 flex-1 text-left text-xs hover:bg-panel-2/50"
                    title={s.workflowHash ? `workflow ${s.workflowHash.slice(0, 10)}` : undefined}
                  >
                    <div className="grid grid-cols-2 items-center gap-1 sm:grid-cols-[1fr_.6fr_.7fr_.6fr_.5fr_.5fr]">
                      <span className="truncate text-muted">
                        {s.adopted ? "⭐ " : ""}
                        {formatStamp(s.at)}
                      </span>
                      <span className={s.status === "failed" ? "truncate text-danger" : "truncate text-fg"}>{s.status}</span>
                      <span className="truncate text-muted">{s.engine ?? s.stage ?? "unknown"}</span>
                      <span className="text-muted">{s.seed == null ? "no seed" : `seed ${s.seed}`}</span>
                      <span className="truncate text-muted">
                        {s.gateScore == null ? "no gate" : `gate ${s.gateScore.toFixed(2)}`}
                      </span>
                      <span className="text-right text-accent">{s.seconds == null ? "open" : formatDuration(s.seconds)}</span>
                    </div>
                    {(s.diff.length > 0 || knobChips(s.knobs).length > 0) && (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {s.diff.map((d) => (
                          <span
                            key={d}
                            className={[
                              "rounded border px-1 py-0.5 text-2xs",
                              d.startsWith("same")
                                ? "border-line/70 text-muted/80"
                                : d.startsWith("gate +")
                                  ? "border-accent/50 bg-accent/10 text-accent"
                                  : "border-warm/50 bg-warm/10 text-warm",
                            ].join(" ")}
                          >
                            {d}
                          </span>
                        ))}
                        {knobChips(s.knobs).map((k) => (
                          <span key={k} className="rounded border border-line/70 px-1 py-0.5 text-2xs text-muted/80">
                            {k}
                          </span>
                        ))}
                      </div>
                    )}
                    {s.workflowDiff.length > 0 && (
                      <div className="mt-1 space-y-0.5">
                        {s.workflowDiff.map((line) => (
                          <p key={line} className="whitespace-pre-wrap break-all font-mono text-2xs text-warm/90">
                            {line}
                          </p>
                        ))}
                      </div>
                    )}
                  </button>
                  {s.prompt && c.prompt && s.prompt !== c.prompt && (
                    <button
                      type="button"
                      onClick={() => setOpenDiff(openDiff === s.id ? null : s.id)}
                      className="focusable shrink-0 rounded border border-line px-1.5 py-0.5 text-2xs text-muted hover:text-fg"
                    >
                      {openDiff === s.id ? "hide diff" : "prompt diff"}
                    </button>
                  )}
                </div>
                {openDiff === s.id && s.prompt && c.prompt && (
                  <div className="mx-2 mb-2 rounded-md border border-line/70 bg-bg/70 p-2 text-xs leading-relaxed">
                    {wordDiff(c.prompt, s.prompt).map((seg, i) => (
                      <span
                        key={i}
                        className={
                          seg.op === "same"
                            ? "text-muted"
                            : seg.op === "add"
                              ? ACCENT_WASH
                              : "bg-danger/15 text-danger line-through"
                        }
                      >
                        {seg.text}{" "}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        ) : (
          <p className={QUIET}>No sibling attempts captured for this shot.</p>
        )}
      </div>
    </div>
  );
}

function HistoryTab({ c, onSelectSibling }: { c: ForensicCase; onSelectSibling?: (id: string) => void }) {
  // Chronological story of the shot: every attempt oldest→newest, the focal
  // one highlighted, the kept take starred. Convergence vs blind re-rolling.
  const entries = [
    ...c.siblings.map((s) => ({ ...s, focal: false })),
    {
      id: c.id,
      status: c.status,
      stage: c.stage,
      engine: c.engine,
      seconds: c.seconds,
      at: c.at,
      seed: c.seed,
      workflowHash: c.workflow.hash,
      qualityTier: c.qualityTier,
      gateScore: c.retakes.length ? c.retakes[c.retakes.length - 1].score : null,
      gateVerdict: c.retakes.length ? c.retakes[c.retakes.length - 1].verdict : null,
      diff: [] as string[],
      prompt: c.prompt,
      knobs: c.knobs,
      workflowDiff: [] as string[],
      keyframeRef: c.keyframeRef,
      adopted: false,
      focal: true,
    },
  ].sort((a, b) => a.at.localeCompare(b.at));
  if (entries.length <= 1) {
    return <p className={QUIET}>Only one attempt captured for this shot so far.</p>;
  }
  return (
    <div className={`${DATA_SURFACE} overflow-hidden rounded-md`}>
      {entries.map((e, i) => (
        <button
          key={e.id}
          type="button"
          onClick={() => !e.focal && onSelectSibling?.(e.id)}
          className={[
            "focusable flex w-full flex-wrap items-center gap-2 border-b border-line/60 px-2 py-1.5 text-left text-xs last:border-0 sm:flex-nowrap",
            e.focal ? "bg-accent/10" : "hover:bg-panel-2/50",
          ].join(" ")}
        >
          <span className="w-6 shrink-0 text-muted/70">#{i + 1}</span>
          {mediaUrl(e.keyframeRef) ? (
            <img
              src={mediaUrl(e.keyframeRef)!}
              alt=""
              onError={(ev) => {
                ev.currentTarget.style.visibility = "hidden";
              }}
              className="h-[44px] w-[70px] shrink-0 rounded border border-line/70 object-cover"
            />
          ) : mediaDeleted(e.keyframeRef) ? (
            <MediaUnavailable label={e.keyframeRef?.filename} className="h-[44px] w-[70px] shrink-0" />
          ) : (
            <span className="flex h-[44px] w-[70px] shrink-0 items-center justify-center rounded border border-line/50 text-3xs text-muted/60">—</span>
          )}
          <span className="w-32 shrink-0 truncate text-muted">{formatStamp(e.at)}</span>
          <span className={e.status === "failed" ? "w-20 shrink-0 text-danger" : "w-20 shrink-0 text-fg"}>{e.status}</span>
          <span className="w-32 shrink-0 text-muted">{e.seed == null ? "" : `seed ${e.seed}`}</span>
          <span className={`w-20 shrink-0 ${e.gateVerdict === "fail" ? "text-danger" : "text-muted"}`}>
            {e.gateScore == null ? "" : `gate ${e.gateScore.toFixed(2)}`}
          </span>
          <span className="min-w-0 flex-1 whitespace-pre-wrap break-words text-muted/80">{knobChips(e.knobs).join(" · ")}</span>
          {e.adopted && <span title="the take you kept">⭐</span>}
          {e.focal && <span className="rounded border border-accent/50 px-1 text-2xs text-accent">this case</span>}
        </button>
      ))}
    </div>
  );
}

function CaseActions({ c }: { c: ForensicCase }) {
  const [note, setNote] = useState<string | null>(null);
  const copyCase = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(c, null, 2));
      setNote("case file copied as JSON");
    } catch {
      setNote("clipboard unavailable");
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      {c.run?.receiptPath && (
        <Link
          href={c.run.receiptPath}
          prefetch={false}
          className="focusable rounded-md border border-accent/60 bg-accent/10 px-3 py-1.5 text-xs font-semibold text-accent shadow-[0_0_18px_-6px_var(--color-accent)] hover:bg-accent/20"
        >
          Open Generation Receipt
        </Link>
      )}
      {c.projectId && (
        <a
          href={`/projects/${c.projectId}`}
          className="focusable rounded-md border border-line bg-panel-2/45 px-3 py-1.5 text-xs font-semibold text-muted hover:text-fg"
        >
          Open in workspace
        </a>
      )}
      <button
        type="button"
        onClick={copyCase}
        className="focusable rounded-md border border-line bg-panel-2/45 px-3 py-1.5 text-xs font-semibold text-muted hover:text-fg"
      >
        Copy case JSON
      </button>
      {note && <span className="text-meta text-muted">{note}</span>}
    </div>
  );
}

function WorkflowTab({ c }: { c: ForensicCase }) {
  const nodeTypes = Object.entries(c.workflow.nodeTypes).sort((a, b) => b[1] - a[1]);
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <div className={`${SUB_SURFACE} min-w-0 rounded-md px-2.5 py-1.5`}>
          <div className="text-2xs uppercase tracking-wider text-muted">Template</div>
          <div className="truncate text-xs font-semibold text-fg">{c.workflow.templateId ?? "unknown"}</div>
        </div>
        <div className={`${SUB_SURFACE} min-w-0 rounded-md px-2.5 py-1.5`}>
          <div className="text-2xs uppercase tracking-wider text-muted">Hash</div>
          <div className="truncate font-mono text-xs text-accent">{c.workflow.hash ?? "missing"}</div>
        </div>
        <div className={`${SUB_SURFACE} min-w-0 rounded-md px-2.5 py-1.5`}>
          <div className="text-2xs uppercase tracking-wider text-muted">Nodes</div>
          <div className="text-xs font-semibold text-fg">{c.workflow.nodeCount}</div>
        </div>
        <div className={`${SUB_SURFACE} min-w-0 rounded-md px-2.5 py-1.5`}>
          <div className="text-2xs uppercase tracking-wider text-muted">Artifacts</div>
          <div className="text-xs font-semibold text-fg">{c.artifacts.length}</div>
        </div>
      </div>
      {nodeTypes.length ? (
        <div>
          <SubHeading>Node Types</SubHeading>
          <div className="grid grid-cols-1 gap-1 sm:grid-cols-2 xl:grid-cols-3">
            {nodeTypes.slice(0, 18).map(([name, count]) => (
              <div key={name} className="flex min-w-0 items-center justify-between gap-2 rounded border border-line/70 bg-panel-2/35 px-2 py-1 text-xs">
                <span className="truncate text-muted" title={name}>{name}</span>
                <span className="text-accent">{count}</span>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <p className="rounded-md border border-danger/40 bg-danger/10 p-3 text-xs text-danger">
          No workflow snapshot is attached to this attempt.
        </p>
      )}
      <div>
        <SubHeading>Full ComfyUI Workflow JSON</SubHeading>
        {c.workflow.graph ? <JsonBlock value={c.workflow.graph} /> : <JsonBlock value={{ missing: true, attemptId: c.id }} />}
      </div>
    </div>
  );
}

function PromptTab({ c }: { c: ForensicCase }) {
  return (
    <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2">
      <div className="min-w-0">
        <SubHeading>Compiled Prompt</SubHeading>
        <pre className={`${DATA_SURFACE} min-h-[180px] whitespace-pre-wrap break-words rounded-md p-3 text-xs leading-relaxed text-fg`}>
          {c.prompt ?? "No prompt captured."}
        </pre>
      </div>
      <div className="min-w-0">
        <SubHeading>Negative Prompt</SubHeading>
        <pre className={`${DATA_SURFACE} min-h-[180px] whitespace-pre-wrap break-words rounded-md p-3 text-xs leading-relaxed text-muted`}>
          {c.negativePrompt ?? "No negative prompt captured."}
        </pre>
      </div>
      <div className="min-w-0 lg:col-span-2">
        <SubHeading>Durable Context Snapshot</SubHeading>
        <JsonBlock value={c.context} />
      </div>
    </div>
  );
}

function MetricsTab({ c }: { c: ForensicCase }) {
  return (
    <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2">
      <div className="min-w-0">
        <SubHeading>Measurements</SubHeading>
        <JsonBlock value={c.measurements} />
      </div>
      <div className="min-w-0">
        <SubHeading>Artifacts</SubHeading>
        <JsonBlock value={c.artifacts} />
      </div>
    </div>
  );
}

function CaseFact({ label, value, tone }: { label: string; value: string; tone?: "good" | "danger" }) {
  return (
    <div className="min-w-0">
      <dt className="text-2xs uppercase tracking-[0.2em] text-muted">{label}</dt>
      <dd className={cn("truncate text-sm font-semibold", tone === "good" ? "text-good" : tone === "danger" ? "text-danger" : "text-fg")} title={value}>{value}</dd>
    </div>
  );
}

function CaseFile({
  selected,
  tab,
  onTab,
  onSelectSibling,
  now,
}: {
  selected: ForensicCase | null;
  tab: ForensicTab;
  onTab: (tab: ForensicTab) => void;
  onSelectSibling?: (id: string) => void;
  now: number;
}) {
  if (!selected) return <EmptyForensics />;
  const tabs: { id: ForensicTab; label: string }[] = [
    { id: "evidence", label: "Evidence" },
    { id: "history", label: `History (${selected.siblings.length + 1})` },
    { id: "workflow", label: "Workflow" },
    { id: "prompt", label: "Prompt" },
    { id: "metrics", label: "Metrics" },
  ];
  const troubled = selected.status === "failed" || selected.status === "stopped";
  return (
    <div className="min-w-0 space-y-5">
      <div className="min-w-0">
        <div className="mb-1.5 flex min-w-0 flex-wrap items-center gap-2">
          <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-2xs font-semibold uppercase tracking-wider ${priorityStyle(selected.priority)}`}>
            <span aria-hidden className={cn("size-1.5 rounded-full", priorityDot(selected.priority))} />
            {selected.priority}
          </span>
          <h3 className="min-w-0 break-words text-lg font-semibold tracking-tight text-fg">{caseTitle(selected.title)}</h3>
        </div>
        <p className="text-xs text-muted">
          {telemetryAttemptOwnerLabel(selected)}{" "}
          · {selected.shotLabel ?? selected.shotId ?? "unknown shot"} · {formatStamp(selected.at)}{" "}
          <span className="text-muted/70">({agoWords(selected.at, now)})</span>
        </p>
        <p className={cn("mt-2 text-sm", selected.priority === "info" ? "text-fg/85" : "text-warm")}>{selected.summary}</p>
      </div>
      <div className="flex min-w-0 flex-wrap items-start gap-x-8 gap-y-5">
        <div className="min-w-0 max-w-[44rem] flex-[1_1_20rem]"><CaseMedia c={selected} /></div>
        <dl className="grid min-w-0 flex-[1_1_16rem] grid-cols-2 content-start gap-x-6 gap-y-3 sm:grid-cols-3 2xl:max-w-[22rem] 2xl:grid-cols-2">
          <CaseFact label="Status" value={selected.status} tone={troubled ? "danger" : selected.status === "succeeded" ? "good" : undefined} />
          <CaseFact label="Render time" value={selected.seconds == null ? "open" : formatDuration(selected.seconds)} />
          <CaseFact label="Engine" value={selected.engine ?? "unknown"} />
          <CaseFact label="Stage" value={selected.stage ?? "unknown"} />
          <CaseFact label="Size" value={selected.dimensions ?? "unknown"} />
          <CaseFact label="Seed" value={selected.seed == null ? "unknown" : String(selected.seed)} />
        </dl>
      </div>
      <CaseActions c={selected} />
      <Disclosure summary="Run identity and every setting">
        <FactGrid c={selected} />
      </Disclosure>
      <Segmented semantics="tabs" size="sm" label="Case file" value={tab} onChange={onTab} options={tabs} />
      {tab === "evidence" && <EvidenceTab c={selected} onSelectSibling={onSelectSibling} />}
      {tab === "history" && <HistoryTab c={selected} onSelectSibling={onSelectSibling} />}
      {tab === "workflow" && <WorkflowTab c={selected} />}
      {tab === "prompt" && <PromptTab c={selected} />}
      {tab === "metrics" && <MetricsTab c={selected} />}
    </div>
  );
}

const QUEUE_FILTERS = [
  { id: "all", label: "Everything" },
  { id: "shots", label: "Shots" },
  { id: "library", label: "Library" },
  { id: "failures", label: "Problems" },
] as const;

/** The payload's own facts, for whoever needs to check the page against the route: never the story, always there. */
function EngineeringDetail({ data, caseCount }: { data: Telemetry; caseCount: number }) {
  return (
    <section aria-label="Engineering detail" className="min-w-0 rounded-2xl border border-line/60 px-4 py-3 sm:px-6">
      <Disclosure summary="Engineering detail: the route's answer, as recorded">
        <dl className="grid min-w-0 grid-cols-1 gap-x-8 gap-y-1.5 font-mono text-2xs text-muted sm:grid-cols-2 xl:grid-cols-3">
          {[
            ["route", "GET /api/telemetry (read-only)"],
            ["schema version", data.schemaVersion],
            ["generated at", formatStamp(data.generatedAt)],
            ["evidence epoch", data.recovery.evidenceEpoch],
            ["render window", `${data.renders.length} of the newest ${RENDER_WINDOW} attempts and jobs`],
            ["case window", `${caseCount} case files`],
            ["gate decisions shown", `${data.gate.recent.length} of ${data.gate.total}`],
            ["critic reviews shown", `${data.vlm.recent.length} of ${data.vlm.scores.length}`],
            ["clip metrics shown", String(data.clips.length)],
            ["durable attempts", `${data.intelligence.attempts} (${data.intelligence.succeeded} succeeded, ${data.intelligence.failed} failed, ${data.intelligence.stopped} stopped)`],
            ["GPU seconds", `${data.intelligence.gpuSeconds} measured, ${data.intelligence.wastedSeconds} on failed or stopped`],
            ["preference events", String(data.intelligence.preferenceEvents)],
            ["quarantined recommendation records", String(data.recovery.quarantinedRecommendationRecords)],
            ["telemetry write failures", String(data.insights.deadLetters.reduce((a, d) => a + d.count, 0))],
          ].map(([k, v]) => (
            <div key={k} className="flex min-w-0 flex-wrap gap-x-2">
              <dt className="text-muted/70">{k}</dt>
              <dd className="min-w-0 break-all text-fg/80">{v}</dd>
            </div>
          ))}
        </dl>
      </Disclosure>
    </section>
  );
}

export function TelemetryDashboard() {
  const [data, setData] = useState<Telemetry | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [selectedCaseId, setSelectedCaseIdRaw] = useState<string | null>(null);
  const [caseTab, setCaseTab] = useState<ForensicTab>("evidence");
  const [queueFilter, setQueueFilter] = useState<"all" | "shots" | "library" | "failures">("all");
  const [queueQuery, setQueueQuery] = useState("");
  const [showLegacy, setShowLegacy] = useState(false);
  const deepLinkShot = useRef<string | null>(null);
  /*
   * A ?shot= deep link that found no case must STAY unresolved.
   *
   * A plain `return` in the effect below is not enough: `deepLinkShot.current`
   * is nulled on the first pass, so the next 5-second poll skips the deep-link
   * branch entirely and the default auto-select at the bottom fires anyway. The
   * producer would see the correct note for five seconds and then be silently
   * moved onto a stranger's case file. This ref survives the polls.
   *
   * Cleared by any deliberate selection, so the dashboard is usable again the
   * moment the producer picks something themselves.
   */
  const deepLinkMissed = useRef(false);
  const forensicsRef = useRef<HTMLDivElement | null>(null);

  // Deep links: /telemetry?case=<attemptId> selects a case, ?shot=<shotId>
  // selects that shot's newest case. Selection writes back to the URL so a
  // case file is shareable/bookmarkable.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const caseId = params.get("case");
    if (caseId) setSelectedCaseIdRaw(caseId);
    deepLinkShot.current = params.get("shot");
  }, []);
  const [missingCaseNote, setMissingCaseNote] = useState<string | null>(null);
  /*
   * FIND A SHOT'S CASE, OR SAY SO. The one place that rule lives.
   *
   * There were three copies: this lookup in the ?shot= deep-link effect, the
   * same lookup in `selectByShot`, and the by-id guard in `setSelectedCaseId`.
   * Two refused to substitute a different case; the deep-link one fell through
   * to the head of the priority queue, which is deterministically a FAILED
   * render and on this database always a deleted project's. The tests covered
   * the good copies (AGENTS.md 8a).
   *
   * Returns the case or null, and owns the note either way, so a caller cannot
   * forget the note or invent its own wording.
   */
  const resolveShotCase = (
    cases: Telemetry["forensics"]["cases"],
    shotId: string,
  ): Telemetry["forensics"]["cases"][number] | null => {
    const match = cases.find((c) => c.shotId === shotId) ?? null;
    setMissingCaseNote(
      match
        ? null
        : "No case file for that shot in the current window. The window holds the newest attempts across the whole rig, not just this piece, so an older render falls out of it. Its telemetry records are still in the database.",
    );
    return match;
  };
  const setSelectedCaseId = (id: string) => {
    if (data && !data.forensics.cases.some((c) => c.id === id)) {
      // The attempt exists in the DB but is outside the case window —
      // selecting a random other case instead would silently lie.
      setMissingCaseNote("That attempt is outside the current case window (older than the newest ~30). Its telemetry records are still in the database.");
      return;
    }
    setMissingCaseNote(null);
    deepLinkMissed.current = false;
    setSelectedCaseIdRaw(id);
    const url = new URL(window.location.href);
    url.searchParams.set("case", id);
    url.searchParams.delete("shot");
    window.history.replaceState(null, "", url);
  };

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const requestedCase = new URLSearchParams(window.location.search).get("case");
        const endpoint = requestedCase
          ? `/api/telemetry?case=${encodeURIComponent(requestedCase)}`
          : "/api/telemetry";
        const res = await fetch(endpoint);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const j = (await res.json()) as Telemetry;
        if (alive) {
          setData(j);
          setErr(null);
        }
      } catch (e) {
        if (alive) setErr(e instanceof Error ? e.message : "fetch failed");
      }
    };
    tick();
    const id = setInterval(tick, 5000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  useEffect(() => {
    if (!data) return;
    if (!data.forensics.cases.length) {
      if (selectedCaseId || deepLinkShot.current) {
        deepLinkMissed.current = true;
        setMissingCaseNote("The requested case is not available in this response. Choose a case from the queue to inspect another Run.");
      }
      setSelectedCaseIdRaw(null);
      return;
    }
    if (deepLinkShot.current) {
      const wanted = deepLinkShot.current;
      deepLinkShot.current = null;
      const match = resolveShotCase(data.forensics.cases, wanted);
      if (match) {
        setSelectedCaseIdRaw(match.id);
        return;
      }
      /*
       * THE MISS MUST NOT FALL THROUGH. Found 2026-08-30.
       *
       * This set the note and then kept going, so control reached the default
       * auto-select below and landed on `cases[0]` -- the head of a RIG-WIDE
       * priority queue, sorted with `critical` above date, and critical is only
       * reachable through `status === "failed"`. So asking for one shot's case
       * file and missing put the producer, deterministically, on somebody
       * else's FAILED render, under a note saying their shot was not found.
       *
       * On the live database every terminal-failure attempt belongs to a
       * project the owner deleted, so the substitute was reliably a stranger:
       * of the newest 200 attempts, 29 are live and 163 are deleted projects.
       *
       * The other two resolution paths in this same file already refuse to do
       * this, and one of them says why in a comment -- "selecting a random other
       * case instead would silently lie". Three copies of one rule and the copy
       * with no test was the wrong one (AGENTS.md 8a). The rule is now written
       * once, in `resolveShotCase`, and all three go through it.
       */
      deepLinkMissed.current = true;
      return;
    }
    if (
      !deepLinkMissed.current
      && selectedCaseId && !data.forensics.cases.some((c) => c.id === selectedCaseId)
    ) {
      deepLinkMissed.current = true;
      setMissingCaseNote("The requested case is not available in this response. Choose a case from the queue to inspect another Run.");
      return;
    }
    if (
      !deepLinkMissed.current && !selectedCaseId
    ) {
      setSelectedCaseIdRaw(data.forensics.cases[0].id);
    }
  }, [data, selectedCaseId]);

  if (!data) {
    return (
      <div className="w-full min-w-0 space-y-6">
        <TelemetryHero live={{ state: "reading", running: 0, lastRenderAt: null, now: 0 }} />
        <p className="p-6 text-sm text-muted">{err ?? "loading telemetry…"}</p>
      </div>
    );
  }

  // Tile → drill-down. Every chart cell resolves to a forensic case file;
  // the captured observations remain inspectable instead of ending at a bar.
  const scrollToForensics = () => forensicsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  const selectByAttempt = (id: string) => {
    setSelectedCaseId(id);
    scrollToForensics();
  };
  const selectByShot = (shotId: string | null) => {
    if (!shotId) return;
    const match = resolveShotCase(data.forensics.cases, shotId);
    if (match) setSelectedCaseId(match.id);
    scrollToForensics();
  };

  const running = data.renders.filter((r) => r.status === "running").length;
  const failed = data.renders.filter((r) => r.status === "failed").length;
  const filteredCases = data.forensics.cases.filter((c) => {
    if (!showLegacy && c.kind.startsWith("legacy-")) return false;
    if (queueFilter === "shots" && (c.scope !== "project" || c.kind.startsWith("legacy-"))) return false;
    if (queueFilter === "library" && c.scope !== "library") return false;
    if (queueFilter === "failures" && c.status !== "failed" && c.category !== "qa" && c.category !== "failure") return false;
    if (queueQuery) {
      const q = queueQuery.toLowerCase();
      const hay = [
        c.id,
        c.kind,
        c.title,
        c.shotLabel,
        c.shotId,
        c.projectName,
        c.projectId,
        c.engine,
        c.run?.id,
        c.run?.resourceType,
        c.run?.resourceId,
      ].filter(Boolean).join(" ").toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  const selectedCase =
    deepLinkMissed.current ? null : data.forensics.cases.find((c) => c.id === selectedCaseId) ?? null;

  const now = Number.isFinite(Date.parse(data.generatedAt)) ? Date.parse(data.generatedAt) : Date.now();
  const headline = telemetryHeadline(data.renders, now);
  const live: TelemetryLive = {
    state: err ? "stale" : "live",
    running,
    lastRenderAt: data.renders.reduce<string | null>((newest, r) => (newest === null || r.at > newest ? r.at : newest), null),
    now,
  };
  const names = shotNames(data.renders, data.forensics.cases);
  const pictures = shotPictures(data.forensics.cases);
  const hasQuality = data.gate.total > 0 || data.vlm.scores.length > 0 || data.intelligence.topFailures.length > 0;
  const engines = <EngineList rows={data.intelligence.byEngine} attempts={data.intelligence.attempts} />;
  const noCases = data.forensics.cases.length === 0;

  return (
    <div className="w-full min-w-0 space-y-6 sm:space-y-8">
      <TelemetryHero live={live} />
      {err && <p role="alert" className="rounded-xl border border-warm/50 bg-warm/10 px-4 py-2.5 text-sm text-warm">Telemetry could not refresh. Showing the last captured evidence. {err}</p>}
      <EvidenceStrip recovery={data.recovery} deadLetters={data.insights.deadLetters} failed={failed} />
      <TelemetryHeadline
        headline={headline}
        intelligence={data.intelligence}
        gate={data.gate}
        topReason={data.intelligence.topFailures[0]?.reason ?? null}
      />
      <RenderTimes renders={data.renders} now={now} onAttempt={selectByAttempt} />
      {hasQuality && (
        <QualityChecks gate={data.gate} vlm={data.vlm} topFailures={data.intelligence.topFailures} onShot={selectByShot} />
      )}
      {data.clips.length > 0 ? (
        <div className="grid min-w-0 grid-cols-1 items-start gap-6 sm:gap-8 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
          <TakeMotion clips={data.clips} names={names} pictures={pictures} onShot={selectByShot} />
          <div className="grid min-w-0 grid-cols-1 content-start gap-6 sm:gap-8">
            {engines}
            <Patterns data={data} />
          </div>
        </div>
      ) : (
        <div className="grid min-w-0 grid-cols-1 items-start gap-6 sm:gap-8 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
          {engines}
          <Patterns data={data} />
        </div>
      )}
      <div ref={forensicsRef} className="scroll-mt-28">
        <section aria-labelledby="telemetry-cases" className={TELEMETRY_SECTION}>
          <SectionHead
            id="telemetry-cases"
            eyebrow="Forensic analysis"
            title="Case files"
            blurb="What happened, to which take, and when. Pick one to read its evidence: the picture, the settings, the workflow and the prompt."
            aside={<span className="tabular-nums">{plural(data.forensics.watchCount, "case")} to look at · {data.forensics.criticalCount} critical</span>}
          />
          <div className="mb-3 mt-5 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
            <Segmented semantics="pressed" label="Queue filter" value={queueFilter} onChange={setQueueFilter} options={QUEUE_FILTERS} />
            <label className="flex items-center gap-1.5 text-meta text-muted">
              <input type="checkbox" checked={showLegacy} onChange={(e) => setShowLegacy(e.target.checked)} />
              include legacy evidence
            </label>
            <input
              value={queueQuery}
              onChange={(e) => setQueueQuery(e.target.value)}
              placeholder="Find a case: shot, project, engine, id…"
              aria-label="Find a case"
              className="focusable w-full min-w-0 rounded-md border border-line bg-bg/70 px-3 py-1.5 text-xs text-fg placeholder:text-muted/60 sm:ml-auto sm:w-72"
            />
          </div>
          {missingCaseNote && (
            <p className="mb-3 rounded-md border border-warm/50 bg-warm/10 px-3 py-1.5 text-xs text-warm">{missingCaseNote}</p>
          )}
          {noCases ? <EmptyForensics /> : (
            <div className="grid min-w-0 grid-cols-1 gap-5 xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
              <CaseQueue cases={filteredCases} selectedId={selectedCase?.id ?? null} onSelect={setSelectedCaseId} now={now} />
              <CaseFile selected={selectedCase} tab={caseTab} onTab={setCaseTab} onSelectSibling={setSelectedCaseId} now={now} />
            </div>
          )}
        </section>
      </div>
      <EngineeringDetail data={data} caseCount={data.forensics.cases.length} />
    </div>
  );
}
