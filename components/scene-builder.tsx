"use client";


import { sceneBuilderTakeBudget } from "@/lib/projects/scene-builder-take-budget";
import { LTX_PACKAGE_ID } from "@/lib/comfy/ltx-package-selection";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "@/components/toast";
import { confirmDialog } from "@/components/confirm";
import { Portal } from "@/components/ui/portal";
import { useRunLiveTelemetry, type RunLiveTelemetry } from "@/components/run-live-status";
import { Badge, Button, Heading, Panel, PANEL_1, PANEL_2, panelSurface, PanelTitle, SectionLabel, Select, Spinner, WELL } from "@/components/ui/primitives";
import {
  adoptSceneBuilderShotPlan,
  analyzeSceneBuilderReferencePack,
  cancelSceneBuilderAnalysis,
  cancelSceneBuilderShotPlanning,
  decideSceneBuilderStyleProof,
  fetchProject,
  generateSceneBuilderStyleProof,
  getSceneBuilderAnalysisReadiness,
  getSceneBuilderAnalysisProgress,
  getSceneBuilderStyleProof,
  planSceneBuilderShots,
  selectSceneBuilderStyleAnchor,
} from "@/lib/api-client";
import type {
  SceneBuilderReferenceRole,
  SceneBuilderAnalysisProgressV1,
  SceneBuilderShotPlanningV1,
  SceneBuilderStyleConceptV1,
} from "@/lib/projects/scene-builder-studio-types";
import type {
  SceneBuilderStyleProofProjection,
  SceneBuilderStyleProofSetProjection,
} from "@/lib/projects/scene-builder-style-proof-types";
import type { Project } from "@/lib/projects/types";
import { PUBLIC_ALPHA_RENDER_BATCH_PAUSED_MESSAGE } from "@/lib/recovery/authority";
import { cn, formatBytes, formatClock } from "@/lib/utils";

const REFERENCE_ROLES: Array<{ value: SceneBuilderReferenceRole; label: string }> = [
  { value: "project-storyboard", label: "Project storyboard / timing board" },
  { value: "scene-board", label: "Single-Scene board" },
  { value: "series-style-bible", label: "Series style bible" },
  { value: "visual-style-reference", label: "Visual style reference" },
  { value: "other-planning-evidence", label: "Other planning evidence" },
];

type SourceDraft = { id: string; file: File; role: SceneBuilderReferenceRole | "" };
type BusyAction = "analyze" | "anchor" | "proof" | "decision" | "plan" | "cancel-plan" | "adopt" | null;
type AnalysisMode = "extend" | "new";
type ShotPlanningMode = "all" | "batch" | "scene";
type StyleProofDetailItem = {
  concept: SceneBuilderStyleConceptV1;
  proof: SceneBuilderStyleProofProjection & {
    candidate: NonNullable<SceneBuilderStyleProofProjection["candidate"]>;
  };
};
type ProofLiveTelemetry = RunLiveTelemetry;

const PLANNING_STALE_MS = 10 * 60 * 1_000;

function planningAgeMs(progress: SceneBuilderShotPlanningV1, now: number): number {
  const startedAt = Date.parse(progress.startedAt);
  const finishedAt = progress.status === "planning"
    ? now
    : Date.parse(progress.completedAt ?? progress.updatedAt);
  return Number.isFinite(startedAt) && Number.isFinite(finishedAt)
    ? Math.max(0, finishedAt - startedAt)
    : 0;
}

function planningCheckpointAgeMs(progress: SceneBuilderShotPlanningV1, now: number): number {
  const updatedAt = Date.parse(progress.updatedAt);
  return Number.isFinite(updatedAt) ? Math.max(0, now - updatedAt) : Number.POSITIVE_INFINITY;
}

function formatShotDuration(start: number, end: number): string {
  const duration = Math.round((end - start) * 100) / 100;
  return `${duration.toFixed(2).replace(/\.?0+$/, "")}s`;
}

function formatShotClock(totalSeconds: number): string {
  const rounded = Math.round(totalSeconds * 100) / 100;
  const minutes = Math.floor(rounded / 60);
  const seconds = rounded - minutes * 60;
  const [whole, fraction = ""] = seconds.toFixed(2).split(".");
  const suffix = fraction.replace(/0+$/, "");
  return `${minutes}:${whole.padStart(2, "0")}${suffix ? `.${suffix}` : ""}`;
}

function hostMemoryLabel(memory: NonNullable<Awaited<ReturnType<typeof getSceneBuilderAnalysisReadiness>>["service"]["hostMemory"]>): string {
  const available = memory.availableGb == null ? "unknown" : `${memory.availableGb.toFixed(1)} GiB`;
  return `Host RAM ${available} / ${memory.minAvailableGb.toFixed(1)} GiB min`;
}

function sourceHref(projectId: string, sessionId: string, artifactId: string): string {
  return `/api/projects/${encodeURIComponent(projectId)}/scene-builder/studio/${encodeURIComponent(sessionId)}/sources/${encodeURIComponent(artifactId)}`;
}

function isProofActive(proof: SceneBuilderStyleProofProjection | null): boolean {
  return Boolean(proof && ["admitting", "queued", "rendering", "finalizing"].includes(proof.phase));
}

function isProofSetActive(proofSet: SceneBuilderStyleProofSetProjection | null): boolean {
  return Boolean(proofSet && ["admitting", "queued", "rendering", "finalizing"].includes(proofSet.phase));
}

function proofTone(phase: SceneBuilderStyleProofProjection["phase"]): "neutral" | "accent" | "warm" | "good" | "danger" | "muted" {
  if (phase === "adopted") return "good";
  if (phase === "completed") return "accent";
  if (phase === "failed" || phase === "held") return "danger";
  if (phase === "discarded") return "muted";
  return "warm";
}

function proofSetTone(phase: SceneBuilderStyleProofSetProjection["phase"]): "neutral" | "accent" | "warm" | "good" | "danger" | "muted" {
  if (phase === "adopted") return "good";
  if (phase === "completed") return "accent";
  if (phase === "failed" || phase === "held") return "danger";
  if (phase === "partial") return "warm";
  return phase === "idle" ? "muted" : "warm";
}

const ANALYSIS_PHASE_LABELS = {
  "source-art": "Inspect visual evidence",
  timing: "Read storyboard timing and scene structure",
  "style-synthesis": "Synthesize art direction and style concepts",
  commit: "Verify and save the reviewed analysis session",
} as const;

function AnalysisProgressPanel({
  progress,
  batchId,
  startedAt,
  now,
  advanced,
  cancelling,
  onCancel,
}: {
  progress: SceneBuilderAnalysisProgressV1 | null;
  batchId: string;
  startedAt: number;
  now: number;
  advanced: boolean;
  cancelling: boolean;
  onCancel: () => void;
}) {
  const sourceRows = (progress?.sources ?? []).map((source) => ({
    key: `source-${source.sourceIndex}`,
    label: `${ANALYSIS_PHASE_LABELS["source-art"]} · ${source.originalName} · ${source.declaredRole}`,
    phase: progress?.phases.find((candidate) => candidate.name === "source-art" && candidate.sourceIndex === source.sourceIndex),
  }));
  const rows = [
    ...sourceRows,
    ...(["timing", "style-synthesis", "commit"] as const).map((name) => ({
      key: name,
      label: ANALYSIS_PHASE_LABELS[name],
      phase: progress?.phases.find((candidate) => candidate.name === name),
    })),
  ];
  const completed = rows.filter((row) => row.phase?.status === "completed").length;
  const running = rows.some((row) => row.phase?.status === "running");
  const percent = rows.length
    ? Math.min(100, Math.round(((completed + (running ? 0.35 : 0)) / rows.length) * 100))
    : 2;
  const origin = progress ? Date.parse(progress.createdAt) : startedAt;
  const terminal = progress?.status === "completed" || progress?.status === "failed" || progress?.status === "stopped";
  const end = terminal ? Date.parse(progress.updatedAt) : now;
  const elapsed = Math.max(0, Math.round((end - origin) / 1_000));
  const tone = progress?.status === "failed"
    ? "danger"
    : progress?.status === "completed"
      ? "good"
      : progress?.status === "stopped"
        ? "warm"
        : "accent";
  return (
    <div className={`rounded-md border p-3 ${tone === "danger" ? "border-danger/40 bg-danger/5" : tone === "good" ? "border-good/35 bg-good/5" : tone === "warm" ? "border-warm/40 bg-warm/5" : "border-accent/35 bg-accent/5"}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={tone}>{progress?.status ?? "starting"}</Badge>
          <span className="text-xs font-semibold">
            {progress?.status === "completed"
              ? "Production Bible analysis completed"
              : progress?.status === "failed"
                ? `Analysis stopped during ${progress.currentPhase}`
                : progress?.status === "stopped"
                  ? "Analysis cancelled · reviewed project state unchanged"
                : progress
                  ? `Model worker active · ${progress.currentPhase}`
                  : "Preparing uploads and opening the analysis ledger"}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span className="font-mono text-2xs text-muted">elapsed {formatClock(elapsed)}</span>
          {!terminal && (
            <Button variant="danger" size="sm" disabled={cancelling} onClick={onCancel}>
              {cancelling ? <><Spinner /> Cancelling…</> : "Cancel analysis"}
            </Button>
          )}
        </div>
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-panel-2">
        <div className={`h-full rounded-full transition-[width] duration-500 ${tone === "danger" ? "bg-danger" : tone === "good" ? "bg-good" : tone === "warm" ? "bg-warm" : "bg-accent"}`} style={{ width: `${progress?.status === "completed" ? 100 : percent}%` }} />
      </div>
      <div className="mt-3 grid gap-1.5 md:grid-cols-2">
        {rows.length ? rows.map((row) => {
          const status = row.phase?.status ?? "pending";
          return (
            <div key={row.key} className={cn(PANEL_2, "flex min-w-0 items-start gap-2 px-2 py-1.5 text-2xs")}>
              <span className={status === "completed" ? "text-good" : status === "failed" ? "text-danger" : status === "stopped" ? "text-warm" : status === "running" ? "animate-pulse text-accent" : "text-muted"}>
                {status === "completed" ? "✓" : status === "failed" ? "×" : status === "stopped" ? "■" : status === "running" ? "●" : "○"}
              </span>
              <span className={status === "pending" ? "text-muted" : "text-fg"}>{row.label}</span>
            </div>
          );
        }) : <p className="text-2xs text-muted">The first server checkpoint has not arrived yet.</p>}
      </div>
      {advanced && (
        <div className="mt-3 space-y-1 border-t border-line pt-2 font-mono text-2xs text-muted">
          <p>batch {batchId}</p>
          <p>last checkpoint {progress ? new Date(progress.updatedAt).toLocaleTimeString() : "waiting"}</p>
          {progress?.phases.map((phase, index) => (
            <p key={`${phase.name}-${phase.sourceIndex ?? index}`}>
              [{phase.status}] {phase.name}{phase.sourceIndex ? ` source ${phase.sourceIndex}` : ""} · {new Date(phase.startedAt).toLocaleTimeString()}
              {phase.completedAt ? ` → ${new Date(phase.completedAt).toLocaleTimeString()}` : " · model request active"}
              {phase.responseSha256 ? ` · response ${phase.responseSha256.slice(0, 12)}…` : ""}
              {phase.error ? ` · ${phase.error}` : ""}
            </p>
          ))}
        </div>
      )}
      {!terminal && <p className="mt-2 text-2xs text-muted">Safe to close this panel. The orchestrated analysis ledger keeps real checkpoints; reopen Scene Builder to reconnect or cancel. If the app/WSL restarts, this batch is reconciled instead of left as a fake live run.</p>}
    </div>
  );
}

function StyleProofRunTelemetry({ proof, live }: { proof: SceneBuilderStyleProofProjection; live: ProofLiveTelemetry }) {
  if (!proof.run) return null;
  const percent = live.value !== null && live.max ? Math.min(100, Math.round((live.value / live.max) * 100)) : null;
  const startedAt = proof.run.startedAt ?? proof.run.createdAt;
  const elapsed = Math.max(0, Math.floor((live.now - Date.parse(startedAt)) / 1_000));
  return (
    <div className={cn(panelSurface(2, "selected"), "p-3")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-xs font-medium text-accent"><span className="size-2 animate-pulse rounded-full bg-accent" />{proof.phase === "rendering" ? "GPU rendering" : "Waiting for guarded GPU"}</span>
        <span className="font-mono text-meta text-muted">{formatClock(elapsed)}</span>
      </div>
      <div className="mt-2 flex items-baseline justify-between gap-3 font-mono"><span className="text-2xl">{percent === null ? "…" : `${percent}%`}</span><span className="text-2xs text-muted">{live.value !== null && live.max ? `sampler step ${live.value}/${live.max}` : proof.phase === "rendering" ? "model loading or waiting for sampler" : proof.phase}</span></div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-panel-2"><div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${percent ?? (proof.phase === "rendering" ? 3 : 1)}%` }} /></div>
      <dl className="mt-3 grid gap-x-4 gap-y-1 border-t border-line pt-2 font-mono text-2xs sm:grid-cols-2">
        <div className="flex min-w-0 justify-between gap-2"><dt className="text-muted">Run</dt><dd className="truncate" title={proof.run.id}>{proof.run.id}</dd></div>
        <div className="flex justify-between gap-2"><dt className="text-muted">Seed</dt><dd>{proof.run.seed} · recorded</dd></div>
        <div className="flex justify-between gap-2"><dt className="text-muted">Ledger</dt><dd>{proof.phase} · {proof.run.status}</dd></div>
        <div className="flex justify-between gap-2"><dt className="text-muted">Live feed</dt><dd className={live.connected ? "text-good" : "text-warm"}>{live.connected ? "connected" : "reconnecting"}</dd></div>
        <div className="flex justify-between gap-2"><dt className="text-muted">Node</dt><dd>{live.node ?? "—"}</dd></div>
        <div className="flex justify-between gap-2"><dt className="text-muted">GPU</dt><dd>{live.gpu?.available ? `${live.gpu.utilGpu ?? "–"}% · ${live.gpu.tempC ?? "–"}°C` : "unavailable"}</dd></div>
        <div className="flex justify-between gap-2 sm:col-span-2"><dt className="text-muted">VRAM</dt><dd>{live.gpu?.available && live.gpu.memUsedMB != null ? `${Math.round(live.gpu.memUsedMB)} / ${Math.round(live.gpu.memTotalMB ?? 0)} MB` : "—"}</dd></div>
      </dl>
      <p className="mt-2 text-center text-2xs text-muted">Safe to close. The durable Run continues; reopen Scene Builder to reconnect.</p>
    </div>
  );
}

export function SceneBuilder({
  project,
  onUpdated,
}: {
  project: Project;
  onUpdated: (project: Project) => void;
}) {
  const [open, setOpen] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [scope, setScope] = useState<"project" | "scene">("project");
  const sceneNumbers = useMemo(
    () => [...new Set(project.shots.map((shot) => shot.sceneNumber).filter((value): value is number => Boolean(value)))].sort((a, b) => a - b),
    [project.shots],
  );
  const [sceneNumber, setSceneNumber] = useState(sceneNumbers[0] ?? 1);
  const [sources, setSources] = useState<SourceDraft[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);
  const sessions = project.sceneBuilderStudio?.sessions ?? [];
  const [sessionId, setSessionId] = useState(project.sceneBuilderStudio?.activeSessionId ?? sessions.at(-1)?.id ?? "");
  const activeSession = sessions.find((session) => session.id === sessionId) ?? sessions.at(-1) ?? null;
  const [analysisMode, setAnalysisMode] = useState<AnalysisMode>(activeSession ? "extend" : "new");
  const [analysisBatchId, setAnalysisBatchId] = useState(activeSession?.analyzer.batchId ?? "");
  const [analysisProgress, setAnalysisProgress] = useState<SceneBuilderAnalysisProgressV1 | null>(null);
  const [analysisStartedAt, setAnalysisStartedAt] = useState(() => Date.now());
  const [analysisNow, setAnalysisNow] = useState(() => Date.now());
  const [analysisCancelling, setAnalysisCancelling] = useState(false);
  const [vlmReadiness, setVlmReadiness] = useState<Awaited<ReturnType<typeof getSceneBuilderAnalysisReadiness>>["service"] | null>(null);
  const [vlmReadinessChecking, setVlmReadinessChecking] = useState(true);
  const [vlmReadinessError, setVlmReadinessError] = useState<string | null>(null);
  const cancelledAnalysisBatch = useRef<string | null>(null);
  const [proofSet, setProofSet] = useState<SceneBuilderStyleProofSetProjection | null>(null);
  const [openProofConceptId, setOpenProofConceptId] = useState<string | null>(null);
  const [replaceExisting, setReplaceExisting] = useState(false);
  const [busy, setBusy] = useState<BusyAction>(null);
  const [error, setError] = useState<string | null>(null);
  const [proofError, setProofError] = useState<string | null>(null);
  const [planningNow, setPlanningNow] = useState(() => Date.now());
  const [shotPlanningMode, setShotPlanningMode] = useState<ShotPlanningMode>("scene");
  const [shotPlanningBatchSize, setShotPlanningBatchSize] = useState(2);
  const [shotPlanningSceneId, setShotPlanningSceneId] = useState("");
  const activeProof = proofSet?.options.find((option) => option.phase === "rendering")
    ?? proofSet?.options.find((option) => option.phase === "queued" || option.phase === "admitting" || option.phase === "finalizing")
    ?? null;
  const proofDetailItems = activeSession?.styleConcepts.flatMap<StyleProofDetailItem>((concept) => {
    const proof = proofSet?.options.find((option) => option.conceptSha256 === concept.sha256);
    return proof?.candidate ? [{ concept, proof: { ...proof, candidate: proof.candidate } }] : [];
  }) ?? [];
  const openProofDetail = proofDetailItems.find((item) => item.concept.id === openProofConceptId) ?? null;
  const proofLive = useRunLiveTelemetry(activeProof?.run?.promptId ?? activeProof?.run?.id ?? null, open && isProofActive(activeProof));
  const vlmMemory = vlmReadiness?.hostMemory ?? null;
  const vlmReady = Boolean(vlmReadiness?.running && (vlmMemory?.ok ?? true));

  useEffect(() => {
    if (!sceneNumbers.includes(sceneNumber) && sceneNumbers[0]) setSceneNumber(sceneNumbers[0]);
  }, [sceneNumber, sceneNumbers]);

  useEffect(() => {
    if (!activeSession?.scenes.length) return;
    if (!shotPlanningSceneId || !activeSession.scenes.some((scene) => scene.id === shotPlanningSceneId)) {
      setShotPlanningSceneId(activeSession.scenes[0].id);
    }
    setShotPlanningBatchSize((value) => Math.min(Math.max(1, value), Math.max(1, activeSession.scenes.length)));
  }, [activeSession?.id, activeSession?.scenes, shotPlanningSceneId]);

  async function refreshVlmReadiness() {
    setVlmReadinessChecking(true);
    try {
      const result = await getSceneBuilderAnalysisReadiness(project.id);
      setVlmReadiness(result.service);
      setVlmReadinessError(null);
    } catch (cause) {
      setVlmReadiness(null);
      setVlmReadinessError(cause instanceof Error ? cause.message : "VLM readiness could not be checked.");
    } finally {
      setVlmReadinessChecking(false);
    }
  }

  useEffect(() => {
    if (open) void refreshVlmReadiness();
  }, [open, project.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (activeSession) {
      setSessionId(activeSession.id);
      if (busy !== "analyze" && activeSession.analyzer.batchId) {
        setAnalysisBatchId(activeSession.analyzer.batchId);
      }
    }
  }, [activeSession?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!analysisBatchId || !open) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const refresh = async () => {
      try {
        const progress = await getSceneBuilderAnalysisProgress(project.id, analysisBatchId);
        if (cancelled) return;
        setAnalysisProgress(progress);
        if (progress.status === "running") {
          timer = setTimeout(refresh, 1_000);
        } else if (progress.status === "completed") {
          const nextProject = await fetchProject(project.id);
          if (cancelled) return;
          onUpdated(nextProject);
          const nextSession = progress.sessionId
            ? nextProject.sceneBuilderStudio?.sessions.find((value) => value.id === progress.sessionId)
            : nextProject.sceneBuilderStudio?.sessions.find((value) => value.analyzer.batchId === progress.batchId);
          if (nextSession) {
            setSessionId(nextSession.id);
            setAnalysisMode("extend");
          }
          setBusy(null);
        } else {
          setBusy(null);
        }
      } catch {
        if (!cancelled && busy === "analyze") timer = setTimeout(refresh, 750);
      }
    };
    void refresh();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [analysisBatchId, busy, open, project.id]);

  useEffect(() => {
    if (busy !== "analyze" && analysisProgress?.status !== "running") return;
    setAnalysisNow(Date.now());
    const timer = setInterval(() => setAnalysisNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [analysisProgress?.status, busy]);

  useEffect(() => {
    if (!open || !activeSession) {
      setProofSet(null);
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const refresh = async () => {
      try {
        const next = await getSceneBuilderStyleProof(project.id, activeSession.id);
        if (cancelled) return;
        setProofSet(next);
        setProofError(null);
        if (isProofSetActive(next)) timer = setTimeout(refresh, 2_500);
      } catch (cause) {
        if (!cancelled) setProofError(cause instanceof Error ? cause.message : "Style Proof status is unavailable.");
      }
    };
    void refresh();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [activeSession?.id, open, project.id, proofSet?.proofSetId]);

  useEffect(() => {
    if (activeSession?.shotPlanning?.status !== "planning") return;
    setPlanningNow(Date.now());
    const timer = setInterval(() => setPlanningNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [activeSession?.shotPlanning?.id, activeSession?.shotPlanning?.status]);

  useEffect(() => {
    if (!open || !activeSession || (busy !== "plan" && activeSession.shotPlanning?.status !== "planning")) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const refresh = async () => {
      try {
        const nextProject = await fetchProject(project.id);
        if (cancelled) return;
        onUpdated(nextProject);
        const nextSession = nextProject.sceneBuilderStudio?.sessions.find((value) => value.id === activeSession.id);
        if (nextSession?.shotPlanning?.status === "planning") timer = setTimeout(refresh, 2_000);
      } catch {
        if (!cancelled) timer = setTimeout(refresh, 2_500);
      }
    };
    timer = setTimeout(refresh, 750);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [activeSession?.id, activeSession?.shotPlanning?.status, busy, open, project.id]); // eslint-disable-line react-hooks/exhaustive-deps

  function chooseSources(files: FileList | null) {
    const preservedCount = analysisMode === "extend" ? activeSession?.sources.length ?? 0 : 0;
    const incoming = [...(files ?? [])];
    setSources((current) => {
      const remainingSlots = Math.max(0, 6 - preservedCount - current.length);
      if (remainingSlots <= 0) return current;
      const seen = new Set(current.map((source) => `${source.file.name}:${source.file.size}:${source.file.lastModified}`));
      const additions = incoming.flatMap((file) => {
        const key = `${file.name}:${file.size}:${file.lastModified}`;
        if (seen.has(key)) return [];
        seen.add(key);
        return [{
          id: `${file.name}-${file.size}-${file.lastModified}-${seen.size}`,
          file,
          role: "",
        } satisfies SourceDraft];
      }).slice(0, remainingSlots);
      return [...current, ...additions];
    });
    if (fileInput.current) fileInput.current.value = "";
  }

  function removeSource(id: string) {
    setSources((current) => current.filter((source) => source.id !== id));
    if (fileInput.current) fileInput.current.value = "";
  }

  async function analyze() {
    const assignedSources = sources.filter((source): source is SourceDraft & { role: SceneBuilderReferenceRole } => source.role !== "");
    if (!sources.length || assignedSources.length !== sources.length) {
      setError("Choose a role for every Production Bible source before analysis.");
      return;
    }
    const baseSession = analysisMode === "extend" ? activeSession : null;
    const analysisScopeKind = baseSession?.scope.kind ?? scope;
    const analysisRoles = [
      ...(baseSession?.sources.map((source) => source.declaredRole) ?? []),
      ...assignedSources.map((source) => source.role),
    ];
    if (analysisScopeKind === "project" && !analysisRoles.includes("series-style-bible")) {
      setError("Whole-project Production Bible analysis requires one Series style bible source before analysis.");
      return;
    }
    setBusy("analyze");
    setError(null);
    setAnalysisCancelling(false);
    cancelledAnalysisBatch.current = null;
    const batchId = crypto.randomUUID();
    setAnalysisBatchId(batchId);
    setAnalysisProgress(null);
    setAnalysisStartedAt(Date.now());
    setAnalysisNow(Date.now());
    try {
      const analysisScope = baseSession?.scope.kind === "scene"
        ? { kind: "scene" as const, sceneNumber: baseSession.scope.sceneNumber }
        : baseSession?.scope.kind === "project"
          ? { kind: "project" as const }
          : scope === "scene"
            ? { kind: "scene" as const, sceneNumber }
            : { kind: "project" as const };
      await analyzeSceneBuilderReferencePack(
        project.id,
        assignedSources.map(({ file, role }) => ({ file, role })),
        analysisScope,
        { batchId, ...(baseSession ? { baseSessionId: baseSession.id } : {}) },
      );
      setProofSet(null);
      setOpenProofConceptId(null);
      setProofError(null);
      setSources([]);
      setAnalysisProgress(await getSceneBuilderAnalysisProgress(project.id, batchId).catch(() => null));
      if (fileInput.current) fileInput.current.value = "";
    } catch (cause) {
      if (cancelledAnalysisBatch.current === batchId) {
        setAnalysisProgress(await getSceneBuilderAnalysisProgress(project.id, batchId).catch(() => null));
      } else {
        setError(cause instanceof Error ? cause.message : "Production Bible analysis failed.");
        void refreshVlmReadiness();
      }
    } finally {
      setBusy(null);
      setAnalysisCancelling(false);
    }
  }

  async function cancelAnalysis() {
    if (!analysisBatchId || analysisCancelling) return;
    cancelledAnalysisBatch.current = analysisBatchId;
    setAnalysisCancelling(true);
    setError(null);
    try {
      setAnalysisProgress(await cancelSceneBuilderAnalysis(project.id, analysisBatchId));
    } catch (cause) {
      cancelledAnalysisBatch.current = null;
      setError(cause instanceof Error ? cause.message : "Scene Builder analysis could not be cancelled.");
    } finally {
      setAnalysisCancelling(false);
    }
  }

  async function generateProof() {
    if (!activeSession?.styleAnchor) return;
    setBusy("proof");
    setOpenProofConceptId(null);
    setProofError(null);
    try {
      setProofSet(await generateSceneBuilderStyleProof(project.id, activeSession.id));
    } catch (cause) {
      setProofError(cause instanceof Error ? cause.message : "Style Proof could not be queued.");
    } finally {
      setBusy(null);
    }
  }

  async function selectStyleAnchor(sourceArtifactId: string) {
    if (!activeSession) return;
    const changing = Boolean(
      activeSession.styleAnchor
      && activeSession.styleAnchor.sourceArtifactId !== sourceArtifactId,
    );
    if (changing && !(await confirmDialog({
      title: "Change the visual style anchor?",
      body: "This exact uploaded image becomes the visual authority for future Qwen Style Proofs. Any approved proof and unadopted Shot plan in this analysis session will be cleared. Existing project Shots stay unchanged.",
      confirmLabel: "Change anchor",
    }))) return;
    setBusy("anchor");
    setProofError(null);
    try {
      const result = await selectSceneBuilderStyleAnchor(
        project.id,
        activeSession.id,
        {
          sourceArtifactId,
          sourceSetSha256: activeSession.sourceSetSha256,
          conceptSetSha256: activeSession.conceptSetSha256,
        },
      );
      onUpdated(result.project);
      setProofSet(null);
      setOpenProofConceptId(null);
    } catch (cause) {
      setProofError(cause instanceof Error ? cause.message : "Style anchor could not be selected.");
    } finally {
      setBusy(null);
    }
  }

  async function decideProof(proof: SceneBuilderStyleProofProjection, decision: "use-new" | "discard") {
    if (!activeSession || !proof.run || !proof.candidate) return;
    const replacingApprovedProof = Boolean(
      activeSession.adoptedStyleProof
      && activeSession.adoptedStyleProof.runId !== proof.run.id,
    );
    if (decision === "use-new" && !(await confirmDialog({
      title: "Lock this visual direction?",
      body: replacingApprovedProof
        ? "This exact image replaces the current approved art direction and clears this session's unadopted Shot plan. Existing project Shots stay unchanged. It does not generate keyframes or videos."
        : "This exact receipt-bound image and its analyzed concept become the approved art direction for Shot planning. It does not generate keyframes or videos.",
      confirmLabel: "Use this style",
    }))) return;
    setBusy("decision");
    setProofError(null);
    try {
      const result = await decideSceneBuilderStyleProof(project.id, activeSession.id, proof.run.id, decision);
      if (result.project) onUpdated(result.project);
      setProofSet(result.projection);
    } catch (cause) {
      setProofError(cause instanceof Error ? cause.message : "Style Proof decision failed.");
    } finally {
      setBusy(null);
    }
  }

  async function planShots() {
    if (!activeSession?.adoptedStyleProof) return;
    setBusy("plan");
    setError(null);
    try {
      const scope = shotPlanningMode === "scene"
        ? { kind: "scene" as const, sceneId: shotPlanningSceneId || activeSession.scenes[0]?.id || "" }
        : shotPlanningMode === "batch"
          ? { kind: "batch" as const, count: shotPlanningBatchSize }
          : { kind: "all" as const };
      const result = await planSceneBuilderShots(project.id, activeSession.id, scope);
      onUpdated(result.project);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Shot planning failed.");
    } finally {
      try {
        onUpdated(await fetchProject(project.id));
      } catch {
        // The persisted planning state remains recoverable by the live poll or a page refresh.
      }
      setBusy(null);
    }
  }

  async function cancelShotPlanning() {
    if (!activeSession?.shotPlanning || activeSession.shotPlanning.status !== "planning") return;
    if (!(await confirmDialog({
      title: "Cancel Shot planning?",
      body: "This requests a real stop for the durable planning Run. Any completed reviewed Shot plan remains unchanged; this creates no keyframes or videos.",
      confirmLabel: "Cancel planning",
      danger: true,
    }))) return;
    setBusy("cancel-plan");
    setError(null);
    try {
      const result = await cancelSceneBuilderShotPlanning(project.id, activeSession.id);
      if (result.project) onUpdated(result.project);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Shot planning cancellation failed.");
    } finally {
      try {
        onUpdated(await fetchProject(project.id));
      } catch {
        // The persisted planning state remains recoverable by a page refresh.
      }
      setBusy(null);
    }
  }

  async function adoptPlan() {
    if (!activeSession?.shotPlan) return;
    const replacement = activeSession.scope.kind === "scene" || replaceExisting;
    const panelCount = project.storyboardBoard?.panels.length ?? 0;
    const description = activeSession.scope.kind === "scene"
      ? `Replace Scene ${activeSession.scope.sceneNumber}'s panels on the board with ${activeSession.shotPlan.items.length} reviewed panel${activeSession.shotPlan.items.length === 1 ? "" : "s"}? No shot is written and no media is generated -- Build does that when you approve the board.`
      : replacement
        ? `Replace the board's ${panelCount} panel${panelCount === 1 ? "" : "s"} with this exact ${activeSession.shotPlan.items.length}-panel plan? No shot is written and no media is generated.`
        : `Adopt this exact ${activeSession.shotPlan.items.length}-panel plan onto the board? No shot is written and no media is generated.`;
    if (!(await confirmDialog({ title: "Adopt reviewed plan onto the board?", body: description, confirmLabel: "Adopt as panels" }))) return;
    setBusy("adopt");
    setError(null);
    try {
      const result = await adoptSceneBuilderShotPlan(project.id, activeSession.id, activeSession.shotPlan.id, replacement);
      /*
       * The board directly above is locally owned and paints from the project it
       * was given, so the whole project is refetched the way the importer does it
       * (its own comment records why): one code path owns what "current" means.
       */
      onUpdated(await fetchProject(project.id));
      toast(result.notes[0] ?? `${result.count} panels adopted onto the board.`, "success");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Shot plan adoption failed.");
    } finally {
      setBusy(null);
    }
  }

  const comparisonReady = Boolean(
    proofSet
    && !isProofSetActive(proofSet)
    && proofSet.completedCount > 0
    && ["completed", "partial", "adopted"].includes(proofSet.phase),
  );
  const analysisRunning = analysisProgress?.status === "running" || busy === "analyze";
  const revisionBase = analysisMode === "extend" ? activeSession : null;
  const preservedSources = revisionBase?.sources ?? [];
  const ledgerSourceRoles = analysisRunning
    ? analysisProgress?.sources.map((source) => source.declaredRole) ?? []
    : [];
  const combinedSourceRoles = [
    ...preservedSources.map((source) => source.declaredRole),
    ...(ledgerSourceRoles.length ? ledgerSourceRoles : sources.map((source) => source.role)),
  ];
  const unassignedSources = sources.some((source) => !source.role);
  const projectBoardCount = combinedSourceRoles.filter((role) => role === "project-storyboard").length;
  const sceneBoardCount = combinedSourceRoles.filter((role) => role === "scene-board").length;
  const effectiveScope = revisionBase?.scope.kind ?? scope;
  const validTimingAuthority = effectiveScope === "project"
    ? projectBoardCount === 1 && sceneBoardCount === 0
    : projectBoardCount + sceneBoardCount === 1;
  const hasSeriesStyleBible = combinedSourceRoles.includes("series-style-bible");
  const hasRequiredProductionBible = effectiveScope === "scene" || hasSeriesStyleBible;
  const canAnalyzeSources = sources.length > 0
    && !unassignedSources
    && validTimingAuthority
    && hasRequiredProductionBible;
  const analyzeBlocker = analysisRunning
    ? "Analysis running…"
    : sources.length === 0
    ? "Add a Project storyboard and Series style bible."
    : unassignedSources
      ? "Choose a role for every source."
      : !validTimingAuthority
        ? effectiveScope === "project"
          ? "Add exactly one Project storyboard / timing board."
          : "Add exactly one Scene board or Project storyboard."
        : !hasRequiredProductionBible
          ? "Add one Series style bible."
          : vlmReadinessChecking
            ? "Checking VLM readiness…"
            : null;
  const availableSourceSlots = Math.max(0, 6 - preservedSources.length);
  const shotPlanning = activeSession?.shotPlanning;
  const planningStalled = Boolean(
    shotPlanning?.status === "planning"
    && planningCheckpointAgeMs(shotPlanning, planningNow) >= PLANNING_STALE_MS,
  );
  const planningActive = Boolean(shotPlanning?.status === "planning");
  const planningPercent = shotPlanning?.totalScenes
    ? Math.round((shotPlanning.completedScenes / shotPlanning.totalScenes) * 100)
    : 0;

  return (
    <Panel className="p-4">
      <button type="button" onClick={() => setOpen((value) => !value)} className="focusable flex w-full items-center justify-between gap-2">
        <span className="flex flex-wrap items-center gap-2 text-left">
          <span className="text-accent">🧭</span>
          <span className="text-sm font-semibold tracking-wide">AI Scene Builder · Production Bible to reviewed Shots</span>
          <Badge tone="good">step by step</Badge>
        </span>
        <span className="text-xs text-muted">{open ? "▲" : "▼"}</span>
      </button>

      {open && (
        <div className="mt-4 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-good/30 bg-good/5 px-3 py-2">
            <p className="max-w-4xl text-xs leading-relaxed text-muted">
              Analyze producer evidence, lock one visual direction, approve the exact winning proof, then plan LTX-sized Shots. Style proofs are calibration images, not storyboard renders. Nothing generates until you explicitly request the visual comparison or use per-Shot render controls.
            </p>
            <div className={cn(PANEL_2, "inline-flex p-0.5 text-meta")}>
              <button type="button" className={`focusable rounded px-2 py-1 ${!advanced ? "bg-accent text-bg" : "text-muted"}`} onClick={() => setAdvanced(false)}>Easy</button>
              <button type="button" className={`focusable rounded px-2 py-1 ${advanced ? "bg-accent text-bg" : "text-muted"}`} onClick={() => setAdvanced(true)}>Advanced</button>
            </div>
          </div>

          <section className={cn(PANEL_2, "space-y-3 p-3")}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="accent">1</Badge>
                <PanelTitle as="h3">Upload the Production Bible</PanelTitle>
                <span className="text-meta text-muted">1–6 declared sources · storyboard + style authority required</span>
              </div>
              <div className="flex items-center gap-2">
                <Badge tone={vlmReady ? "good" : vlmReadinessChecking ? "muted" : "danger"}>
                  {vlmReadinessChecking ? "VLM · checking" : vlmReady ? "VLM · ready" : vlmReadiness?.running ? "VLM · RAM held" : "VLM · offline"}
                </Badge>
                {vlmMemory && <Badge tone={vlmMemory.ok ? "good" : "danger"}>{hostMemoryLabel(vlmMemory)}</Badge>}
                <Button size="sm" variant="ghost" disabled={vlmReadinessChecking || busy === "analyze"} onClick={() => void refreshVlmReadiness()}>
                  Check again
                </Button>
              </div>
            </div>
            {!vlmReadinessChecking && !vlmReadiness?.running && (
              <p className="rounded-md border border-danger/35 bg-danger/5 px-3 py-2 text-meta text-danger">
                Production Bible analysis needs the managed VLM service on port 8091. Click Analyze and Scene Builder will prepare it through the System service manager before opening the analysis batch. No analysis batch has been opened yet.
                {vlmReadinessError ? ` Readiness check: ${vlmReadinessError}` : ""}
              </p>
            )}
            {!vlmReadinessChecking && vlmReadiness?.running && vlmMemory && !vlmMemory.ok && (
              <p className="rounded-md border border-danger/35 bg-danger/5 px-3 py-2 text-meta text-danger">
                {vlmMemory.message ?? "Production Bible analysis is blocked because host RAM is below the configured VLM safety floor."} No analysis batch will be opened until this passes.
              </p>
            )}
            {preservedSources.length > 0 && (
              <div className={cn(PANEL_2, "px-3 py-2")}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-meta font-medium">Current Production Bible · {preservedSources.length} source{preservedSources.length === 1 ? "" : "s"}</span>
                  <span className="text-2xs text-muted">Adding sources creates a new analysis revision; this history remains unchanged.</span>
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {preservedSources.map((source) => <Badge key={source.artifactId} tone="muted">{source.originalName} · {REFERENCE_ROLES.find((role) => role.value === source.declaredRole)?.label ?? source.declaredRole}</Badge>)}
                </div>
              </div>
            )}
            {!analysisRunning && !hasSeriesStyleBible && (
              <p className="rounded-md border border-warm/35 bg-warm/5 px-3 py-2 text-meta text-warm">
                Master styling authority is missing. Add the style-bible image below and assign <strong>Series style bible</strong> before whole-project analysis.
              </p>
            )}
            <div className="grid gap-3 xl:grid-cols-[210px_180px_180px_1fr_auto]">
              {activeSession ? (
                <Select value={analysisMode} disabled={busy !== null} onChange={(event) => {
                  const next = event.target.value as AnalysisMode;
                  setAnalysisMode(next);
                  setSources([]);
                  if (fileInput.current) fileInput.current.value = "";
                }}>
                  <option value="extend">＋ Add to current pack</option>
                  <option value="new">Start a separate new pack</option>
                </Select>
              ) : <div className={cn(PANEL_2, "flex min-h-10 items-center px-3 text-xs text-muted")}>New Production Bible</div>}
              <Select value={revisionBase?.scope.kind ?? scope} onChange={(event) => {
                const next = event.target.value as "project" | "scene";
                setScope(next);
              }} disabled={busy !== null || Boolean(revisionBase)}>
                <option value="project">Whole storyboard</option>
                <option value="scene" disabled={!sceneNumbers.length}>Replace one Scene</option>
              </Select>
              {(revisionBase?.scope.kind ?? scope) === "scene" ? (
                <Select value={revisionBase?.scope.kind === "scene" ? revisionBase.scope.sceneNumber : sceneNumber} onChange={(event) => setSceneNumber(Number(event.target.value))} disabled={busy !== null || Boolean(revisionBase)}>
                  {sceneNumbers.map((number) => <option key={number} value={number}>Scene {number}</option>)}
                </Select>
              ) : <div className="hidden lg:block" />}
              <label className="focusable flex min-h-10 cursor-pointer items-center rounded-md border border-dashed border-accent/50 bg-accent/5 px-3 text-xs text-fg hover:border-accent">
                <input ref={fileInput} type="file" multiple accept="image/png,image/jpeg,image/webp" className="sr-only" disabled={busy !== null || availableSourceSlots === 0} onChange={(event) => chooseSources(event.target.files)} />
                {sources.length
                  ? `Add more source images · ${preservedSources.length + sources.length}/6 total`
                  : revisionBase
                    ? `Add source images · ${availableSourceSlots} slot${availableSourceSlots === 1 ? "" : "s"} available`
                    : "Choose PNG, JPEG, or WebP · max 6"}
              </label>
              <Button
                variant="primary"
                onClick={analyze}
                disabled={analysisRunning || !canAnalyzeSources || busy !== null || vlmReadinessChecking}
                title={analyzeBlocker ?? undefined}
              >
                {analysisRunning
                  ? <><Spinner /> Analyzing…</>
                  : vlmReadinessChecking
                    ? "Checking VLM…"
                    : analyzeBlocker
                      ? analyzeBlocker
                    : !vlmReady
                      ? revisionBase ? "Prepare VLM + analyze expanded Bible" : "Prepare VLM + analyze Production Bible"
                      : revisionBase ? "Analyze expanded Bible" : "Analyze Production Bible"}
              </Button>
            </div>
            {sources.length > 0 && (
              <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
                {sources.map((source, index) => (
                  <div key={source.id} className={cn(PANEL_2, "p-2")}>
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-meta font-medium">{index + 1}. {source.file.name}</p>
                      <button
                        type="button"
                        className="focusable rounded px-1 text-2xs text-muted hover:text-danger"
                        disabled={busy !== null}
                        onClick={() => removeSource(source.id)}
                        title="Remove this source"
                      >
                        remove
                      </button>
                    </div>
                    <Select size="sm" className="mt-2" value={source.role} disabled={busy !== null} onChange={(event) => setSources((current) => current.map((item) => item.id === source.id ? { ...item, role: event.target.value as SceneBuilderReferenceRole } : item))}>
                      <option value="">Choose source role…</option>
                      {REFERENCE_ROLES.map((role) => <option key={role.value} value={role.value}>{role.label}</option>)}
                    </Select>
                  </div>
                ))}
              </div>
            )}
            {!analysisRunning && sources.length > 0 && !unassignedSources && !validTimingAuthority && (
              <p className="text-meta text-warm">{effectiveScope === "project" ? "Choose exactly one Project storyboard / timing board. Style bibles and visual references cannot silently own timing." : "Choose exactly one Scene board or Project storyboard as the timing authority."}</p>
            )}
            {!analysisRunning && sources.length > 0 && !unassignedSources && validTimingAuthority && !hasRequiredProductionBible && (
              <p className="text-meta text-warm">Whole-project Production Bible analysis also requires one Series style bible source so visual style is not inferred from a timing board.</p>
            )}
            {analysisBatchId && (busy === "analyze" || analysisProgress) && (
              <AnalysisProgressPanel
                progress={analysisProgress}
                batchId={analysisBatchId}
                startedAt={analysisStartedAt}
                now={analysisNow}
                advanced={advanced}
                cancelling={analysisCancelling}
                onCancel={() => void cancelAnalysis()}
              />
            )}
          </section>

          {error && <p className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">{error}</p>}

          {sessions.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-meta font-medium uppercase tracking-wider text-muted">Analysis history</span>
              <Select size="sm" className="max-w-2xl" value={activeSession?.id ?? ""} onChange={(event) => {
                const nextId = event.target.value;
                const nextSession = sessions.find((session) => session.id === nextId);
                setSessionId(nextId);
                setAnalysisMode("extend");
                setAnalysisBatchId(nextSession?.analyzer.batchId ?? "");
                setAnalysisProgress(null);
                setProofSet(null);
                setOpenProofConceptId(null);
                setProofError(null);
              }}>
                {[...sessions].reverse().map((session) => (
                  <option key={session.id} value={session.id}>{session.scope.kind === "scene" ? `Scene ${session.scope.sceneNumber}` : "Whole project"} · {session.sources.length} sources · {session.styleConcepts.length} concepts · {new Date(session.createdAt).toLocaleString()}</option>
                ))}
              </Select>
              {activeSession?.shotPlan?.appliedAt && <Badge tone="good">adopted onto the board</Badge>}
            </div>
          )}

          {activeSession && (
            <>
              <section className={cn(PANEL_2, "space-y-4 p-3")}>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="accent">2</Badge>
                  <PanelTitle as="h3">Review the art direction and choose one concept</PanelTitle>
                  <Badge tone="muted">{activeSession.styleConcepts.length} Candidates</Badge>
                  {proofSet?.proofSetId ? <Badge tone={proofSetTone(proofSet.phase)}>{proofSet.phase}</Badge> : <Badge tone="good">no render queued</Badge>}
                </div>

                <div className="grid gap-4 xl:grid-cols-[minmax(260px,0.8fr)_minmax(0,2fr)]">
                  <div className="grid grid-cols-2 gap-2 content-start">
                    {activeSession.sources.map((source) => {
                      const href = sourceHref(project.id, activeSession.id, source.artifactId);
                      const isAnchor = activeSession.styleAnchor?.sourceArtifactId === source.artifactId;
                      return (
                        <article key={source.artifactId} className={`overflow-hidden rounded-md border ${isAnchor ? "border-accent bg-accent/5" : "border-line bg-black/30"}`}>
                          <a href={href} target="_blank" rel="noreferrer" className="focusable block bg-black/30" title={`Open ${source.originalName}`}>
                            <img src={href} alt={source.summary || source.originalName} draggable={false} className="aspect-video w-full object-contain" />
                          </a>
                          <div className="space-y-2 border-t border-line p-2 text-2xs">
                            <div>
                              <p className="truncate font-medium text-fg">{source.originalName}</p>
                              <p className="text-muted">{REFERENCE_ROLES.find((role) => role.value === source.declaredRole)?.label}</p>
                            </div>
                            <Button size="sm" variant={isAnchor ? "primary" : "subtle"} disabled={busy !== null || isAnchor} onClick={() => selectStyleAnchor(source.artifactId)}>
                              {busy === "anchor" && !isAnchor ? <><Spinner /> Selecting…</> : isAnchor ? "Visual anchor selected" : "Use as visual anchor"}
                            </Button>
                          </div>
                        </article>
                      );
                    })}
                    <p className="col-span-2 text-2xs leading-relaxed text-muted">Choose the cleanest representative artwork. Qwen will bind these exact bytes as visual authority; a clean visual reference is stronger than a text-heavy storyboard sheet.</p>
                  </div>
                  <div className="space-y-3">
                    <p className="text-sm leading-relaxed text-fg">{activeSession.concept}</p>
                    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                      <div className={cn(PANEL_2, "p-2")}><span className="text-2xs uppercase text-muted">Medium</span><p className="mt-1 text-xs">{activeSession.artDirection.renderingMedium}</p></div>
                      <div className={cn(PANEL_2, "p-2")}><span className="text-2xs uppercase text-muted">Lighting</span><p className="mt-1 text-xs">{activeSession.artDirection.lighting}</p></div>
                      <div className={cn(PANEL_2, "p-2")}><span className="text-2xs uppercase text-muted">Composition</span><p className="mt-1 text-xs">{activeSession.artDirection.composition}</p></div>
                    </div>
                    <div className="flex flex-wrap gap-1.5">{activeSession.artDirection.palette.map((color) => <Badge key={color} tone="neutral">{color}</Badge>)}</div>
                    {advanced && (
                      <details className={cn(PANEL_2, "p-3")}>
                        <summary className="cursor-pointer text-xs font-medium">Evidence and exclusions</summary>
                        {activeSession.analyzer.batchId && <p className="mt-2 break-all font-mono text-3xs text-muted">analysis batch {activeSession.analyzer.batchId} · {activeSession.analyzer.phases?.length ?? 0} completed phase receipts</p>}
                        <ul className="mt-2 space-y-1 text-meta text-muted">
                          {activeSession.artDirection.evidence.map((item, index) => <li key={`${item.sourceArtifactId}-${index}`}>• {item.observation} <span className="opacity-70">({item.region}, {Math.round(item.confidence * 100)}%)</span></li>)}
                          {activeSession.artDirection.exclusions.map((item) => <li key={item} className="text-warm">Exclude: {item}</li>)}
                        </ul>
                      </details>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 rounded-md border border-accent/30 bg-accent/5 p-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold">Generate comparable visual examples before choosing</p>
                    <p className="mt-1 text-meta leading-relaxed text-muted">The fixed Qwen Recipe conditions every concept on the exact reviewed visual anchor, at the same project raster and shared seed. Jobs stay in the guarded queue and run one at a time; no concept is selected automatically.</p>
                  </div>
                  {proofSet && <Badge tone={proofSetTone(proofSet.phase)}>{proofSet.completedCount}/{proofSet.totalCount} · {proofSet.phase}</Badge>}
                  {/* A machine that cannot draw proofs offers no Generate; the reason stands below instead (2026-09-28). */}
                  {!proofSet?.hostRefusal && (
                    <Button variant="primary" onClick={generateProof} disabled={!activeSession.styleAnchor || busy !== null || isProofSetActive(proofSet)}>
                      {busy === "proof" || isProofSetActive(proofSet) ? <><Spinner /> Building comparison…</> : proofSet?.proofSetId ? "Generate new comparison" : `Generate ${activeSession.styleConcepts.length} visual proofs`}
                    </Button>
                  )}
                </div>
                {proofSet?.hostRefusal && <p className="rounded-md border border-warm/35 bg-warm/5 px-3 py-2 text-xs text-warm">{proofSet.hostRefusal}</p>}
                {!activeSession.styleAnchor && <p className="rounded-md border border-warm/35 bg-warm/5 px-3 py-2 text-xs text-warm">Select one uploaded source as the visual style anchor before any GPU proof can be queued.</p>}
                {proofError && <p className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">{proofError}</p>}
                {proofSet?.error && <p className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">{proofSet.error}</p>}
                {activeProof && isProofActive(activeProof) && <StyleProofRunTelemetry proof={activeProof} live={proofLive} />}
                {proofSet?.proofSetId && (
                  <div className="flex flex-wrap items-center gap-2 text-2xs text-muted">
                    <Badge tone="neutral">shared seed {proofSet.sharedSeed ?? "held"}</Badge>
                    <span>Compare palette, medium, lighting, scale, composition, materials, and motif language. Open any image for full-size review.</span>
                  </div>
                )}

                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  {activeSession.styleConcepts.map((concept) => {
                    const option = proofSet?.options.find((value) => value.conceptSha256 === concept.sha256) ?? null;
                    const selected = activeSession.selectedStyle?.conceptId === concept.id;
                    const adopted = Boolean(
                      selected
                      && option?.phase === "adopted"
                      && activeSession.adoptedStyleProof?.runId === option.run?.id,
                    );
                    return (
                      <article key={concept.id} className={cn(panelSurface(2, adopted ? "good" : selected ? "selected" : "default"), "min-w-0 overflow-hidden")}>
                        <div className="relative flex aspect-video items-center justify-center border-b border-line bg-black/35">
                          {option?.candidate ? (
                            <button type="button" onClick={() => setOpenProofConceptId(concept.id)} className="focusable group/image relative block size-full" title={`Inspect ${concept.title} proof`}>
                              <img src={option.candidate.href} alt={`Visual Style Proof for ${concept.title}`} draggable={false} className="size-full object-contain" />
                              <span className="pointer-events-none absolute inset-x-0 bottom-0 bg-black/75 px-2 py-1 text-center text-3xs uppercase tracking-wide text-muted opacity-0 transition-opacity group-hover/image:opacity-100 group-focus-visible/image:opacity-100">Click to inspect</span>
                            </button>
                          ) : option && isProofActive(option) ? (
                            <div className="flex flex-col items-center gap-2 text-xs text-accent"><Spinner /><span>{option.phase === "rendering" ? "Rendering visual proof…" : "Waiting in guarded queue…"}</span></div>
                          ) : option?.phase === "failed" || option?.phase === "held" ? (
                            <p className="max-w-sm px-4 text-center text-xs text-danger">{option.error ?? "Visual proof unavailable."}</p>
                          ) : (
                            <p className="px-4 text-center text-xs text-muted">Generate the comparison to preview this direction.</p>
                          )}
                          {option && option.phase !== "idle" && <span className="absolute left-2 top-2"><Badge tone={proofTone(option.phase)}>{option.phase}</Badge></span>}
                          {adopted && <span className="absolute right-2 top-2"><Badge tone="good">approved proof</Badge></span>}
                        </div>
                        <div className="p-2.5">
                          <div className="flex min-w-0 items-start justify-between gap-2">
                            <div className="min-w-0"><PanelTitle as="h4" className="truncate" title={concept.title}>{concept.title}</PanelTitle><p className="mt-1 line-clamp-2 min-h-[2.25rem] text-2xs leading-snug text-muted" title={concept.description}>{concept.description}</p></div>
                            {selected && !adopted && <Badge tone="accent">selected</Badge>}
                          </div>
                          {option?.candidate && !option.decision && (
                            <div className="mt-2.5 grid grid-cols-2 gap-1.5">
                              <Button size="sm" variant="danger" disabled={busy !== null || !comparisonReady} onClick={() => decideProof(option, "discard")}>Discard</Button>
                              <Button size="sm" variant="primary" disabled={busy !== null || !comparisonReady || !option.sourceCurrent} onClick={() => decideProof(option, "use-new")}>Use this visual direction</Button>
                            </div>
                          )}
                          {option?.decision && <div className="mt-2.5"><Badge tone={option.decision.decision === "use-new" ? "good" : "muted"}>{option.decision.decision === "use-new" ? "Human approved · style locked" : "Human discarded"}</Badge></div>}
                        </div>
                      </article>
                    );
                  })}
                </div>
                {!comparisonReady && proofSet?.proofSetId && isProofSetActive(proofSet) && <p className="text-center text-meta text-muted">Selection unlocks after the comparison finishes, so the decision is based on the complete proof set.</p>}
              </section>

              <section className={cn(PANEL_2, "space-y-3 p-3")}>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="accent">3</Badge>
                  <PanelTitle as="h3">Plan semantic LTX Shots</PanelTitle>
                  {/*
                    The PLANNING length, not the legality bound. This badged
                    `.max` (20s) while the planner cut at 8, so the step
                    promised takes four times longer than it produced.
                  */}
                  <Badge tone="muted">one take per scene, up to {sceneBuilderTakeBudget(LTX_PACKAGE_ID).target}s</Badge>
                  <Badge tone="good">planning only</Badge>
                </div>
                {!activeSession.adoptedStyleProof ? (
                  <p className="text-xs text-muted">Approve a Style Proof to lock art direction before timing is decomposed into Shots.</p>
                ) : (
                  <div className="flex flex-wrap items-end gap-3">
                    <div className="min-w-[220px] flex-1">
                      <p className="text-xs text-muted">Scene timing remains source-owned. Choose a planning scope, then the durable worker checkpoints one Scene at a time. No keyframes or videos are generated here.</p>
                      <div className="mt-2 grid gap-2 sm:grid-cols-[180px_180px_1fr]">
                        <Select size="sm" value={shotPlanningMode} disabled={busy !== null || planningActive} onChange={(event) => setShotPlanningMode(event.target.value as ShotPlanningMode)}>
                          <option value="scene">Plan one Scene</option>
                          <option value="batch">Plan first batch</option>
                          <option value="all">Plan all Scenes</option>
                        </Select>
                        {shotPlanningMode === "batch" ? (
                          <Select size="sm" value={shotPlanningBatchSize} disabled={busy !== null || planningActive} onChange={(event) => setShotPlanningBatchSize(Number(event.target.value))}>
                            {[1, 2, 3, 4, 5, 6].filter((count) => count <= activeSession.scenes.length).map((count) => <option key={count} value={count}>{count} Scene{count === 1 ? "" : "s"}</option>)}
                          </Select>
                        ) : shotPlanningMode === "scene" ? (
                          <Select size="sm" value={shotPlanningSceneId} disabled={busy !== null || planningActive} onChange={(event) => setShotPlanningSceneId(event.target.value)}>
                            {activeSession.scenes.map((scene) => <option key={scene.id} value={scene.id}>Scene {scene.sceneNumber} · {scene.title}</option>)}
                          </Select>
                        ) : <div className="hidden sm:block" />}
                        <div className={cn(PANEL_2, "px-2 py-1.5 text-2xs text-muted")}>
                          {shotPlanningMode === "all"
                            ? `Will plan ${activeSession.scenes.length} Scene${activeSession.scenes.length === 1 ? "" : "s"} in one durable Run.`
                            : shotPlanningMode === "batch"
                              ? `Will plan the first ${Math.min(shotPlanningBatchSize, activeSession.scenes.length)} Scene${Math.min(shotPlanningBatchSize, activeSession.scenes.length) === 1 ? "" : "s"} only.`
                              : `Will plan exactly one selected Scene.`}
                        </div>
                      </div>
                    </div>
                    <Button variant="primary" disabled={busy !== null || planningActive} onClick={planShots}>
                      {busy === "plan" || planningActive
                        ? <><Spinner /> {shotPlanning?.phase === "queued"
                          ? "Queued…"
                          : shotPlanning?.phase === "preparing-model"
                            ? "Preparing VLM…"
                            : `Planning Scene ${shotPlanning?.currentSceneNumber ?? Math.min((shotPlanning?.completedScenes ?? 0) + 1, shotPlanning?.totalScenes ?? 1)} of ${shotPlanning?.totalScenes ?? activeSession.scenes.length}…`}</>
                        : shotPlanning?.status === "failed"
                            ? "Retry Shot planning"
                            : activeSession.shotPlan ? "Re-plan Shots" : "Plan Shots"}
                    </Button>
                    {planningActive && (
                      <Button variant="danger" disabled={busy !== null} onClick={cancelShotPlanning}>
                        {busy === "cancel-plan" ? <><Spinner /> Cancelling…</> : "Cancel planning"}
                      </Button>
                    )}
                  </div>
                )}
                {shotPlanning && (
                  <div className={`rounded-md border p-3 ${shotPlanning.status === "failed" || planningStalled ? "border-danger/40 bg-danger/5" : shotPlanning.status === "completed" ? "border-good/35 bg-good/5" : "border-accent/35 bg-accent/5"}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={shotPlanning.status === "failed" || planningStalled ? "danger" : shotPlanning.status === "completed" ? "good" : "accent"}>
                          {planningStalled ? "attention needed" : shotPlanning.status}
                        </Badge>
                        <span className="text-xs font-semibold">
                          {shotPlanning.status === "planning" && !planningStalled
                            ? shotPlanning.phase === "queued"
                              ? "Queued in the durable model worker"
                              : shotPlanning.phase === "preparing-model"
                                ? "Preparing managed VLM resources"
                                : shotPlanning.phase === "assembling-plan"
                              ? "Validating and assembling the final Shot plan"
                              : `Planning Scene ${shotPlanning.currentSceneNumber ?? shotPlanning.completedScenes + 1} of ${shotPlanning.totalScenes}${shotPlanning.currentSceneTitle ? ` · ${shotPlanning.currentSceneTitle}` : ""}`
                            : planningStalled
                              ? "The planner stopped reporting progress"
                              : shotPlanning.status === "completed"
                                ? `Shot plan ready · ${shotPlanning.plannedShots} Shots`
                                : `Shot planning stopped after Scene ${shotPlanning.completedScenes} of ${shotPlanning.totalScenes}`}
                        </span>
                      </div>
                      <span className="font-mono text-2xs text-muted">elapsed {formatClock(Math.round(planningAgeMs(shotPlanning, planningNow) / 1_000))}</span>
                    </div>
                    <div className="mt-2 h-2 overflow-hidden rounded-full bg-panel-2">
                      <div className={`h-full rounded-full transition-[width] duration-500 ${shotPlanning.status === "failed" || planningStalled ? "bg-danger" : shotPlanning.status === "completed" ? "bg-good" : "bg-accent"}`} style={{ width: `${shotPlanning.status === "completed" ? 100 : planningPercent}%` }} />
                    </div>
                    <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-2xs text-muted">
                      <span>{shotPlanning.status === "completed" ? 100 : planningPercent}% checkpoint progress</span>
                      <span>{shotPlanning.completedScenes}/{shotPlanning.totalScenes} Scenes checkpointed</span>
                      <span>{shotPlanning.plannedShots} Shot descriptions drafted</span>
                      {shotPlanning.status === "planning" && !planningStalled && <span>Durable worker owns this Run · stop is available</span>}
                    </div>
                    {shotPlanning.sceneCheckpoints?.length ? (
                      <div className="mt-3 grid gap-1.5 md:grid-cols-2">
                        {shotPlanning.sceneCheckpoints.map((checkpoint) => (
                          <div key={checkpoint.sceneId} className={cn(PANEL_2, "flex min-w-0 items-center justify-between gap-2 px-2 py-1.5 text-2xs")}>
                            <span className="flex min-w-0 items-center gap-2">
                              <span className={checkpoint.status === "completed" ? "text-good" : checkpoint.status === "planning" ? "animate-pulse text-accent" : "text-muted"}>
                                {checkpoint.status === "completed" ? "✓" : checkpoint.status === "planning" ? "●" : "○"}
                              </span>
                              <span className="truncate">Scene {checkpoint.sceneNumber} · {checkpoint.title}</span>
                            </span>
                            <span className="shrink-0 text-muted">{checkpoint.shotSlots} slots</span>
                          </div>
                        ))}
                      </div>
                    ) : null}
                    {shotPlanning.status === "planning" && !planningStalled && <p className="mt-2 text-2xs text-muted">Safe to close this panel or work elsewhere. The durable worker keeps the Run, refresh reconciles from the ledger, and Cancel requests a real stop for the active VLM request.</p>}
                    {planningStalled && <p className="mt-2 text-meta text-danger">No checkpoint has arrived for ten minutes. Cancel requests a real stop through the job ledger; retry stays blocked until this attempt completes, fails, or stops.</p>}
                    {shotPlanning.status === "failed" && (
                      <p className="mt-2 text-meta text-danger">
                        {shotPlanning.error ?? "Shot planning failed."} No Shots, keyframes, or videos were created; it is safe to retry after the VLM is idle.
                      </p>
                    )}
                  </div>
                )}
                {activeSession.shotPlan && (
                  <div className="space-y-3">
                    {activeSession.shotPlan.warnings.map((warning) => <p key={warning} className="rounded-md border border-warm/35 bg-warm/5 px-3 py-2 text-meta text-warm">{warning}</p>)}
                    <div className="max-h-[560px] space-y-2 overflow-y-auto pr-1">
                      {activeSession.scenes.map((scene) => {
                        const items = activeSession.shotPlan?.items.filter((item) => item.sceneId === scene.id) ?? [];
                        return (
                          <details key={scene.id} open={items[0]?.order === 0} className={cn(PANEL_2, "p-3")}>
                            <summary className="cursor-pointer text-xs font-semibold">Scene {scene.sceneNumber} · {scene.title} · {formatClock(scene.start)}–{formatClock(scene.end)} · {items.length} Shots</summary>
                            <div className="mt-3 space-y-2">
                              {items.map((item) => (
                                <div key={item.id} className={cn(WELL, "p-3")}>
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-xs font-medium">{item.label}</span>
                                    <Badge tone="neutral">{formatShotDuration(item.start, item.end)}</Badge>
                                    <Badge tone="muted">{formatShotClock(item.start)}–{formatShotClock(item.end)}</Badge>
                                    <Badge tone={item.transitionIntent === "direct-continuation" ? "good" : item.transitionIntent === "hard-cut" ? "warm" : "muted"}>
                                      {(item.transitionIntent ?? "plan-owned").replace(/-/g, " ")}
                                    </Badge>
                                    <Badge tone="muted">{item.framing}</Badge>
                                  </div>
                                  <p className="mt-2 text-meta text-muted">{item.purpose} · {item.action}</p>
                                  {(item.continuityIn || item.openingState || item.endState || item.continuityOut) && (
                                    <div className="mt-2 grid gap-2 lg:grid-cols-4">
                                      <div className={cn(PANEL_2, "p-2")}>
                                        <div className="text-3xs font-medium uppercase tracking-wider text-muted">Continuity in</div>
                                        <p className="mt-1 text-meta leading-relaxed text-fg">{item.continuityIn || "not declared"}</p>
                                      </div>
                                      <div className="rounded border border-good/30 bg-good/5 p-2">
                                        <div className="text-3xs font-medium uppercase tracking-wider text-good">Opening keyframe state</div>
                                        <p className="mt-1 text-meta leading-relaxed text-fg">{item.openingState || "not declared"}</p>
                                      </div>
                                      <div className="rounded border border-accent/30 bg-accent/5 p-2">
                                        <div className="text-3xs font-medium uppercase tracking-wider text-accent">End state</div>
                                        <p className="mt-1 text-meta leading-relaxed text-fg">{item.endState || "not declared"}</p>
                                      </div>
                                      <div className="rounded border border-warm/30 bg-warm/5 p-2">
                                        <div className="text-3xs font-medium uppercase tracking-wider text-warm">Continuity out</div>
                                        <p className="mt-1 text-meta leading-relaxed text-fg">{item.continuityOut || "not declared"}</p>
                                      </div>
                                    </div>
                                  )}
                                  <div className="mt-2 grid gap-2 lg:grid-cols-2">
                                    <div className={cn(PANEL_2, "p-2")}>
                                      <div className="text-3xs font-medium uppercase tracking-wider text-good">Keyframe visual prompt</div>
                                      <p className="mt-1 text-meta leading-relaxed text-fg">{item.keyframePrompt ?? item.prompt}</p>
                                    </div>
                                    <div className="rounded border border-accent/30 bg-accent/5 p-2">
                                      <div className="text-3xs font-medium uppercase tracking-wider text-accent">Exact LTX motion prompt</div>
                                      <p className="mt-1 text-meta leading-relaxed text-fg">{item.motionPrompt ?? item.prompt}</p>
                                    </div>
                                  </div>
                                  {advanced && (
                                    <div className="mt-2 space-y-1 text-2xs text-muted">
                                      {(item.motionBeats ?? [item.action]).map((beat, index) => <p key={`${item.id}-beat-${index}`}>Beat {index + 1}: {beat}</p>)}
                                      <p>Camera: {item.camera || "not declared"} · Audio: {item.audio || "not declared"}</p>
                                      <p>Mood: {item.mood || "not declared"} · Energy {item.energy}</p>
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          </details>
                        );
                      })}
                    </div>
                    <div className="flex flex-wrap items-center gap-3 rounded-md border border-accent/30 bg-accent/5 p-3">
                      {activeSession.scope.kind === "project" && project.shots.length > 0 && (
                        <Select size="sm" className="max-w-xs" value={replaceExisting ? "replace" : "append"} onChange={(event) => setReplaceExisting(event.target.value === "replace")}>
                          <option value="append">Append after current Shots</option>
                          <option value="replace">Replace current timeline</option>
                        </Select>
                      )}
                      <Button variant="warm" onClick={adoptPlan} disabled={busy !== null}>{busy === "adopt" ? <Spinner /> : "✓"} Adopt {activeSession.shotPlan.items.length} draft Shots</Button>
                      <span className="text-meta text-muted">Configuration only · zero keyframes · zero videos</span>
                    </div>
                  </div>
                )}
              </section>
            </>
          )}

          <div className={cn(PANEL_2, "flex flex-wrap items-center gap-2 p-3")}>
            <span className="mr-auto text-meta text-muted">Generation stops at reviewed draft Shot configuration.</span>
            <Button size="sm" disabled title={PUBLIC_ALPHA_RENDER_BATCH_PAUSED_MESSAGE}>Build all keyframes</Button>
            <Button size="sm" disabled title={PUBLIC_ALPHA_RENDER_BATCH_PAUSED_MESSAGE}>Build all animations</Button>
            <Button size="sm" disabled title={PUBLIC_ALPHA_RENDER_BATCH_PAUSED_MESSAGE}>Do it all</Button>
            <span className="w-full text-right text-2xs text-warm">Bulk generation remains visible but paused; manual per-Shot sovereign LTX is the admitted path.</span>
          </div>

          {(project.sceneBuilder?.plans.length ?? 0) > 0 && (
            <details className={cn(PANEL_2, "p-3")}>
              <summary className="cursor-pointer text-xs font-medium">Earlier single-image analyses ({project.sceneBuilder?.plans.length})</summary>
              <p className="mt-2 text-meta text-muted">Legacy planning evidence is preserved read-only. New work uses the staged Production Bible flow above.</p>
            </details>
          )}
        </div>
      )}
      {openProofDetail && (
        <StyleProofDetail
          projectName={project.name}
          items={proofDetailItems}
          activeConceptId={openProofDetail.concept.id}
          comparisonReady={comparisonReady}
          busy={busy !== null}
          onNavigate={setOpenProofConceptId}
          onClose={() => setOpenProofConceptId(null)}
          onDecision={decideProof}
        />
      )}
    </Panel>
  );
}

function StyleProofDetail({
  projectName,
  items,
  activeConceptId,
  comparisonReady,
  busy,
  onNavigate,
  onClose,
  onDecision,
}: {
  projectName: string;
  items: StyleProofDetailItem[];
  activeConceptId: string;
  comparisonReady: boolean;
  busy: boolean;
  onNavigate: (conceptId: string) => void;
  onClose: () => void;
  onDecision: (proof: SceneBuilderStyleProofProjection, decision: "use-new" | "discard") => void | Promise<void>;
}) {
  const activeIndex = Math.max(0, items.findIndex((item) => item.concept.id === activeConceptId));
  const active = items[activeIndex];
  const hasMany = items.length > 1;
  const previous = items[(activeIndex - 1 + items.length) % items.length];
  const next = items[(activeIndex + 1) % items.length];

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
      if (!hasMany) return;
      if (event.key === "ArrowLeft") onNavigate(previous.concept.id);
      if (event.key === "ArrowRight") onNavigate(next.concept.id);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [hasMany, next, onClose, onNavigate, previous]);

  if (!active) return null;
  const { concept, proof } = active;
  const adopted = proof.phase === "adopted" || proof.decision?.decision === "use-new";
  const discarded = proof.phase === "discarded" || proof.decision?.decision === "discard";

  return (
    <Portal>
      <div
        className="fixed inset-0 z-50 grid place-items-center bg-black/85 p-4 sm:p-6"
        onClick={onClose}
        role="presentation"
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${concept.title} Style Proof`}
          className={cn(PANEL_1, "grid max-h-full w-full max-w-5xl gap-4 overflow-auto p-4 lg:grid-cols-[minmax(0,1fr)_260px]")}
          onClick={(event) => event.stopPropagation()}
        >
          <div className="relative flex min-h-0 items-center justify-center">
            <img
              src={proof.candidate.href}
              alt={`Visual Style Proof for ${concept.title}`}
              draggable={false}
              className="max-h-[78vh] max-w-full rounded-lg border border-line bg-black/40 object-contain"
            />
            {hasMany && (
              <>
                <StyleProofNavButton label={`Previous: ${previous.concept.title}`} side="left" onClick={() => onNavigate(previous.concept.id)}>‹</StyleProofNavButton>
                <StyleProofNavButton label={`Next: ${next.concept.title}`} side="right" onClick={() => onNavigate(next.concept.id)}>›</StyleProofNavButton>
                <span className="absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full border border-line bg-black/80 px-2.5 py-0.5 font-mono text-2xs text-muted">
                  {activeIndex + 1} / {items.length} · ← →
                </span>
              </>
            )}
          </div>

          <aside className="flex min-w-0 flex-col gap-3">
            <div>
              <div className="text-2xs uppercase tracking-[0.14em] text-muted">{projectName}</div>
              <Heading as="h3">{concept.title}</Heading>
            </div>

            <section className={cn(PANEL_2, "p-3 text-meta")}>
              <div className="flex items-center justify-between gap-2">
                <SectionLabel as="h4">Current proof facts</SectionLabel>
                <span className={adopted ? "text-good" : discarded ? "text-muted" : "text-warm"}>
                  {adopted ? "Human approved" : discarded ? "Human discarded" : "Ready for visual review"}
                </span>
              </div>
              <dl className="mt-2 space-y-1.5">
                <StyleProofFact label="Source" value="generated Style Proof" />
                <StyleProofFact label="Run" value={proof.run?.id ?? proof.candidate.runId} mono />
                <StyleProofFact label="Seed" value={String(proof.run?.seed ?? "unknown")} mono />
                <StyleProofFact label="Recipe" value={proof.run ? `${proof.run.recipeId}@${proof.run.recipeVersion}` : "unavailable"} mono />
                <StyleProofFact label="Image SHA" value={proof.candidate.sha256} mono />
                <StyleProofFact label="Image bytes" value={formatBytes(proof.candidate.byteLength)} mono />
                <StyleProofFact label="Analysis" value={proof.sourceCurrent ? "Current source" : "Source changed"} tone={proof.sourceCurrent ? undefined : "warm"} />
              </dl>
            </section>

            <div className={cn(PANEL_2, "p-3")}>
              <p className="text-meta leading-relaxed text-fg">{concept.styleContract}</p>
              {concept.variationFromFaithful && <p className="mt-2 border-t border-line pt-2 text-3xs leading-relaxed text-muted">{concept.variationFromFaithful}</p>}
              <div className="mt-2 flex flex-wrap gap-1">{concept.palette.map((color) => <Badge key={color} tone="neutral">{color}</Badge>)}</div>
            </div>

            <p className="text-meta leading-relaxed text-muted">Review palette, medium, lighting, composition, materials, and artifacts at full size. Arrow keys move between all completed proofs.</p>

            <div className="mt-auto grid gap-2">
              {!proof.decision && (
                <div className="grid grid-cols-2 gap-2">
                  <Button variant="danger" disabled={busy || !comparisonReady} onClick={() => onDecision(proof, "discard")}>Discard</Button>
                  <Button variant="primary" disabled={busy || !comparisonReady || !proof.sourceCurrent} onClick={() => onDecision(proof, "use-new")}>Use this style</Button>
                </div>
              )}
              <button type="button" onClick={onClose} className="focusable rounded-md border border-line px-3 py-2 text-xs text-muted hover:text-fg">Close</button>
            </div>
          </aside>
        </div>
      </div>
    </Portal>
  );
}

function StyleProofFact({
  label,
  value,
  mono = false,
  tone,
}: {
  label: string;
  value: string;
  mono?: boolean;
  tone?: "warm";
}) {
  return (
    <div className="flex min-w-0 items-start justify-between gap-3">
      <dt className="shrink-0 text-muted">{label}</dt>
      <dd className={`min-w-0 truncate text-right ${mono ? "font-mono text-2xs" : ""} ${tone === "warm" ? "text-warm" : "text-fg"}`} title={value}>{value}</dd>
    </div>
  );
}

function StyleProofNavButton({
  label,
  side,
  onClick,
  children,
}: {
  label: string;
  side: "left" | "right";
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} className={`focusable absolute ${side}-2 grid h-10 w-10 place-items-center rounded-full border border-line bg-black/75 text-xl text-fg hover:border-accent hover:text-accent`}>
      {children}
    </button>
  );
}
