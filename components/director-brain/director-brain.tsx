"use client";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { cn } from "@/lib/utils";
import { Button, Heading, PageHeader, Segmented, Select, Spinner } from "@/components/ui/primitives";
import { BrainArchMap } from "@/components/director-brain/brain-arch-map";
import { BrainArchitectureView } from "@/components/director-brain/brain-architecture-view";
import { BrainOverview } from "@/components/director-brain/brain-overview";
import { BrainRouting } from "@/components/director-brain/brain-routing";
import { BrainMaturity } from "@/components/director-brain/brain-maturity";
import { BrainCopy } from "@/components/director-brain/brain-copy";
import { BrainConversation } from "@/components/director-brain/brain-conversation";
import { BrainReplayBar, BrainSequence } from "@/components/director-brain/brain-sequence";
import { BRAIN_LABEL, BrainBar, BrainDisclosure, BrainNote, BrainSection, BrainStatus } from "@/components/director-brain/brain-ui";
import { BrainPaneScroll, BrainWorkspace, useBrainWide } from "@/components/director-brain/brain-workspace";
import { BrainRing } from "@/components/director-brain/brain-ring";
import { BrainStepStrip } from "@/components/director-brain/brain-step-strip";
import { BrainPanelBack, BrainPartDetail, BrainRegionDetail, BrainRestGuide, BrainStory } from "@/components/director-brain/brain-director-panel";
import { brainTurnStory, BRAIN_WITHHELD_WORDS } from "@/lib/director/brain-story";
import { BRAIN_REGION_COLOR } from "@/lib/director/brain-ring";
import { brainArchGroupOf } from "@/lib/director/brain-arch-layout";
import { BRAIN_ARCH_GROUPS, brainArchNode, brainArchNodeOf, brainArchNodeStates, brainArchSequence, brainArchTransitions, type BrainArchGroupId, type BrainArchNodeId } from "@/lib/director/brain-architecture";
import { brainExecutionSteps, brainPassedBy, brainPhaseCoverage } from "@/lib/director/brain-execution";
import { brainDiagnosticReport } from "@/lib/director/brain-report";
import { BrainInspector, type BrainInspectorTab } from "@/components/director-brain/brain-inspector";
import { BrainCompare } from "@/components/director-brain/brain-compare";
import { BRAIN_ORIGIN_WORDS, BRAIN_STATE_GLYPH, BrainTurnList, type BrainRunningTurn } from "@/components/director-brain/brain-turn-list";
import { useDirectorTurnStream, type DirectorBrainConnection } from "@/components/director-brain/use-director-turn-stream";
import {
  DIRECTOR_TRACE_MAX_EVENTS, directorTraceFindings, directorTraceNodeStates, type DirectorTraceNodeId, type DirectorTurnTrace,
} from "@/lib/director/turn-trace";
import {
  BRAIN_DEV_TOOLS, BRAIN_STATE_WORDS, BRAIN_SURFACE_WORDS, brainHref, brainLiveTrace, brainMergeEvents, brainMs, brainReplayDelay, brainReplayStep, brainTurnsQuery,
  type BrainDevTool, type BrainScope, type BrainView, type DirectorBrainCurrent, type DirectorBrainDetail, type DirectorBrainRow, type DirectorBrainTraceMessage, type DirectorBrainTurnMessage, type DirectorBrainTurnsPage,
} from "@/lib/director/turn-trace-view";

/**
 * THE DIRECTOR BRAIN (`/director`, the Director's Glass Box; redesigned 2026-12-01 as an inspection workstation): how the
 * Director is built (Architecture), what it can do and how a request is routed (Routing), how each turn actually ran (Live
 * Execution: turn history, the execution sequence, the inspector, in resizable panes), how it is running now (Overview)
 * and how mature it is (Maturity), from the records. It is not the Operations Glass Box (the flight check behind the
 * Director badge) and not the pipeline map on /logs.
 *
 * READ-ONLY. Every request is a GET: the projects (for the pickers), a scope's turns, one turn's stored record, and, only
 * on an explicit press, the project's current records for comparison. The live view is one EventSource the server pushes
 * to; there is no polling loop. Replay walks the stored events; nothing re-runs a turn, a model or a check. A turn
 * recorded before live capture is drawn as what it is: its stored messages only, its origin unknown, with the parts only a
 * live capture could see marked "not captured", never filled in.
 */

type Origin = "production" | "any" | "evaluation" | "experiment" | "unknown";
const ORIGINS: readonly { readonly id: Origin; readonly label: string }[] = [
  { id: "production", label: "Artist" }, { id: "unknown", label: "Not recorded" }, { id: "evaluation", label: "Evaluation" }, { id: "experiment", label: "Experiment" }, { id: "any", label: "Any" },
];
interface ProjectOption { readonly id: string; readonly name: string; readonly updatedAt: string }
type Load = "idle" | "loading" | "ready" | "error";
type CenterMode = "sequence" | "graph" | "compare";
const MACHINE = "__machine__", ALL = "__all__";
const scopeValue = (scope: BrainScope | null) => !scope ? "" : scope.kind === "project" ? scope.projectId : scope.kind === "machine" ? MACHINE : ALL;
const scopeProject = (scope: BrainScope | null) => scope?.kind === "project" ? scope.projectId : null;
const CONNECTION: Readonly<Record<DirectorBrainConnection, { readonly label: string; readonly tone: "good" | "accent" | "warm" | "danger" | "muted"; readonly glyph: "dot" | "clock" | "slash" | "ring" }>> = {
  off: { label: "Live paused", tone: "muted", glyph: "ring" },
  connecting: { label: "Connecting", tone: "accent", glyph: "clock" },
  connected: { label: "Live", tone: "good", glyph: "dot" },
  reconnecting: { label: "Reconnecting", tone: "warm", glyph: "clock" },
  disconnected: { label: "Disconnected", tone: "danger", glyph: "slash" },
};

async function readJson<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => null) as (T & { error?: string }) | null;
  if (!response.ok || !body) throw new Error(body && typeof body.error === "string" ? body.error : `The read failed (HTTP ${response.status}).`);
  return body;
}

export function DirectorBrain({ initialProject = null, initialScope = null, initialTurn = null, initialCompare = null, initialView = null, initialTool = null }: {
  initialProject?: string | null; initialScope?: "machine" | "all" | null; initialTurn?: string | null; initialCompare?: string | null; initialView?: BrainView | null; initialTool?: BrainDevTool | null;
}) {
  const [view, setView] = useState<BrainView>(initialView ?? "director");
  const [tool, setTool] = useState<BrainDevTool>(initialTool ?? "trace");
  /* The Director view: the selected region or part, and how many of the turn's steps are shown (null: the whole turn). */
  const [region, setRegion] = useState<BrainArchGroupId | null>(null);
  const [part, setPart] = useState<BrainArchNodeId | null>(null);
  const [shownSteps, setShownSteps] = useState<number | null>(null);
  const [stepPlaying, setStepPlaying] = useState(false);
  const [directorNarrow, setDirectorNarrow] = useState<"left" | "center" | "right">(initialTurn ? "center" : "center");
  const [archSelected, setArchSelected] = useState<BrainArchNodeId | null>(null);
  const [collapsed, setCollapsed] = useState<ReadonlySet<BrainArchGroupId>>(new Set());
  const [projects, setProjects] = useState<readonly ProjectOption[] | null>(null);
  const [projectsError, setProjectsError] = useState<string | null>(null);
  const [scope, setScope] = useState<BrainScope | null>(initialProject ? { kind: "project", projectId: initialProject } : initialScope === "machine" ? { kind: "machine" } : initialScope === "all" ? { kind: "all" } : null);
  const [origin, setOrigin] = useState<Origin>("production");
  const [page, setPage] = useState<DirectorBrainTurnsPage | null>(null);
  const [listState, setListState] = useState<Load>("idle");
  const [listError, setListError] = useState<string | null>(null);
  const [listNonce, setListNonce] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [others, setOthers] = useState<{ readonly count: number; readonly more: boolean } | null>(null);
  const [turnId, setTurnId] = useState<string | null>(initialTurn);
  const [loaded, setLoaded] = useState<{ readonly id: string; readonly body: DirectorBrainDetail } | null>(null);
  const [detailState, setDetailState] = useState<Load>("idle");
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailNonce, setDetailNonce] = useState(0);
  const [compareId, setCompareId] = useState<string | null>(initialCompare);
  const [compareLoaded, setCompareLoaded] = useState<{ readonly id: string; readonly body: DirectorBrainDetail } | null>(null);
  const [compareState, setCompareState] = useState<Load>("idle");
  const [current, setCurrent] = useState<DirectorBrainCurrent | null>(null);
  const [currentState, setCurrentState] = useState<"idle" | "loading" | "error">("idle");
  const [selection, setSelection] = useState<{ readonly seq: number | null; readonly node: DirectorTraceNodeId | null }>({ seq: null, node: null });
  const [untilSeq, setUntilSeq] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [tab, setTab] = useState<BrainInspectorTab>("inspect");
  const [mode, setMode] = useState<CenterMode>(initialCompare ? "compare" : "sequence");
  const [narrow, setNarrow] = useState<"left" | "center" | "right">(initialTurn ? "center" : "left");
  const [live, setLive] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [liveTurns, setLiveTurns] = useState<Readonly<Record<string, BrainRunningTurn>>>({});
  /* The trace id on screen: a `msg:` link can open a turn whose captured trace has its own id. */
  const shownRef = useRef<string | null>(turnId);
  const followRef = useRef(true);
  followRef.current = untilSeq === null;

  /* The pickers' projects, newest first. With no scope in the address, the most recently updated project is the scope. */
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const body = await readJson<{ projects: { id: string; name: string; updatedAt?: string }[] }>(await fetch("/api/projects", { cache: "no-store" }));
        if (!alive) return;
        const options = body.projects.map(project => ({ id: project.id, name: project.name, updatedAt: project.updatedAt ?? "" })).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        setProjects(options);
        setScope(now => now ?? (options[0] ? { kind: "project", projectId: options[0].id } : { kind: "all" }));
      } catch (error) {
        if (!alive) return;
        setProjectsError(error instanceof Error ? error.message : "The projects could not be read.");
        setProjects([]);
        setScope(now => now ?? { kind: "all" });
      }
    })();
    return () => { alive = false; };
  }, []);

  /* The scope's turns: one read per scope, origin or explicit retry. */
  useEffect(() => {
    if (!scope) return;
    let alive = true;
    setListState("loading");
    setListError(null);
    void (async () => {
      try {
        const body = await readJson<DirectorBrainTurnsPage>(await fetch(`/api/director/turns?${brainTurnsQuery(scope, origin, null)}`, { cache: "no-store" }));
        if (!alive) return;
        setPage(body);
        setListState("ready");
      } catch (error) {
        if (!alive) return;
        setListState("error");
        setListError(error instanceof Error ? error.message : "The turns could not be read.");
      }
    })();
    return () => { alive = false; };
  }, [scope, origin, listNonce]);

  /* An empty artist list is not an empty scope: one read says how many turns of another or unrecorded origin it holds. */
  useEffect(() => {
    if (!scope || listState !== "ready" || origin !== "production" || !page || page.rows.length) { setOthers(null); return; }
    let alive = true;
    void (async () => {
      try {
        const body = await readJson<DirectorBrainTurnsPage>(await fetch(`/api/director/turns?${brainTurnsQuery(scope, "any", null, 100)}`, { cache: "no-store" }));
        if (alive) setOthers({ count: body.rows.filter(row => row.origin !== "production").length, more: !!body.next });
      } catch { if (alive) setOthers(null); }
    })();
    return () => { alive = false; };
  }, [scope, origin, page, listState]);

  const loadMore = async () => {
    if (!scope || !page?.next) return;
    setLoadingMore(true);
    try {
      const body = await readJson<DirectorBrainTurnsPage>(await fetch(`/api/director/turns?${brainTurnsQuery(scope, origin, page.next)}`, { cache: "no-store" }));
      setPage(now => now ? { ...body, rows: [...now.rows, ...body.rows.filter(row => !now.rows.some(have => have.id === row.id))] } : body);
    } catch (error) {
      setListError(error instanceof Error ? error.message : "Older turns could not be read.");
    } finally { setLoadingMore(false); }
  };

  /* One turn's stored record. Selecting, finishing (the stream's `turn`) or retrying reads it again; nothing else does. */
  const projectId = scopeProject(scope);
  useEffect(() => {
    setSelection({ seq: null, node: null });
    setUntilSeq(null);
    setPlaying(false);
    setShownSteps(null);
    setStepPlaying(false);
    setCurrent(null);
    setCurrentState("idle");
  }, [turnId]);
  useEffect(() => {
    if (!turnId) { setDetailState("idle"); return; }
    let alive = true;
    setDetailState("loading");
    setDetailError(null);
    const query = new URLSearchParams(projectId ? { projectId } : {});
    void (async () => {
      try {
        const response = await fetch(`/api/director/turns/${encodeURIComponent(turnId)}?${query.toString()}`, { cache: "no-store" });
        if (response.status === 404) { if (alive) { setDetailState("ready"); setDetailError("missing"); } return; }
        const body = await readJson<DirectorBrainDetail>(response);
        if (!alive) return;
        setLoaded({ id: turnId, body });
        setDetailState("ready");
      } catch (error) {
        if (!alive) return;
        setDetailState("error");
        setDetailError(error instanceof Error ? error.message : "The turn could not be read.");
      }
    })();
    return () => { alive = false; };
  }, [turnId, projectId, detailNonce]);

  useEffect(() => {
    if (!compareId) { setCompareState("idle"); return; }
    let alive = true;
    setCompareState("loading");
    const query = new URLSearchParams(projectId ? { projectId } : {});
    void (async () => {
      try {
        const body = await readJson<DirectorBrainDetail>(await fetch(`/api/director/turns/${encodeURIComponent(compareId)}?${query.toString()}`, { cache: "no-store" }));
        if (alive) { setCompareLoaded({ id: compareId, body }); setCompareState("ready"); }
      } catch { if (alive) setCompareState("error"); }
    })();
    return () => { alive = false; };
  }, [compareId, projectId]);

  /* The address says what is on screen, so a link opens the same view. */
  useEffect(() => {
    if (typeof window === "undefined" || !window.history?.replaceState) return;
    const href = brainHref({ scope, turn: turnId, compare: compareId, view, tool });
    if (`${window.location.pathname}${window.location.search}` !== href) window.history.replaceState(window.history.state, "", href);
  }, [scope, turnId, compareId, view, tool]);

  /* Live: the server pushes each observed event and each finished row. */
  const stream = useDirectorTurnStream({
    /* No live turn is of unrecorded origin (the recorder always records one), so that list has nothing to follow. */
    enabled: live && !!scope && origin !== "unknown", projectId, origin: origin === "unknown" ? "production" : origin, attempt,
    onTrace: (message: DirectorBrainTraceMessage) => {
      if (scope?.kind === "machine" && message.projectId !== null) return;
      setLiveTurns(now => {
        const turn = now[message.traceId] ?? { traceId: message.traceId, projectId: message.projectId, origin: message.origin, events: [] };
        if (turn.events.some(event => event.seq === message.event.seq)) return now;
        return { ...now, [message.traceId]: { ...turn, events: [...turn.events, message.event] } };
      });
    },
    onTurn: (message: DirectorBrainTurnMessage) => {
      if (scope?.kind === "machine" && message.projectId !== null) return;
      setPage(now => {
        if (!now) return now;
        const at = now.rows.findIndex(row => row.id === message.row.id);
        const row: DirectorBrainRow = { ...message.row, preview: at >= 0 ? now.rows[at].preview : null };
        return { ...now, rows: at >= 0 ? now.rows.map((have, index) => index === at ? row : have) : [row, ...now.rows] };
      });
      /* A project's list carries the artist's words, the stream's row does not: read the list once so the new row has them. */
      if (scope?.kind === "project" && message.row.userMessageId) setListNonce(n => n + 1);
      setLiveTurns(now => { if (!(message.traceId in now)) return now; const { [message.traceId]: _done, ...rest } = now; return rest; });
      if (shownRef.current === message.traceId) setDetailNonce(n => n + 1);
    },
    onHello: (hello) => { if (hello.gap) setListNonce(n => n + 1); },
  });

  /* A deep link to a turn of another origin shows it in a list of its own origin, not beside an empty artist one. */
  useEffect(() => {
    const opened = loaded?.body.trace.origin;
    if (opened && origin !== "any" && opened !== origin) setOrigin(opened);
  }, [loaded]);
  const detail = loaded && loaded.id === turnId ? loaded.body : null;
  const shownId = detail?.trace.id ?? turnId;
  shownRef.current = shownId;
  const trace: DirectorTurnTrace | null = useMemo(() => {
    const running = shownId ? liveTurns[shownId] : undefined;
    if (detail) return running ? { ...detail.trace, events: brainMergeEvents(detail.trace.events, running.events) } : detail.trace;
    return running ? brainLiveTrace(running) : null;
  }, [detail, shownId, liveTurns]);
  const until = untilSeq ?? Infinity;
  const states = useMemo(() => trace ? directorTraceNodeStates(trace, until) : null, [trace, until]);
  const findings = useMemo(() => trace ? directorTraceFindings(trace) : [], [trace]);
  const archStates = useMemo(() => trace ? brainArchNodeStates(trace, until) : null, [trace, until]);
  const sequence = useMemo(() => trace ? brainArchSequence(trace, until) : [], [trace, until]);
  const transitions = useMemo(() => brainArchTransitions(sequence), [sequence]);
  const steps = useMemo(() => trace ? brainExecutionSteps(trace, until) : [], [trace, until]);
  const coverage = useMemo(() => trace ? brainPhaseCoverage(trace, steps, until) : [], [trace, steps, until]);
  const passedBy = useMemo(() => trace ? brainPassedBy(trace, until) : [], [trace, until]);
  /* The Director view reads the whole turn's steps and shows the first `shownSteps` of them. */
  const allSteps = useMemo(() => trace ? brainExecutionSteps(trace) : [], [trace]);
  const story = useMemo(() => trace ? brainTurnStory(trace, detail) : [], [trace, detail]);
  const followingLive = trace?.state === "running" && stream.status === "connected";
  const lastCount = useRef(0);
  useEffect(() => {
    /* A live turn moves as its events arrive: when a step is added and the view was at the newest, it follows it. */
    const n = allSteps.length, before = lastCount.current;
    lastCount.current = n;
    if (followingLive && n > before && (shownSteps === null || shownSteps >= before)) setShownSteps(n);
  }, [allSteps.length, followingLive]);
  useEffect(() => {
    if (!stepPlaying) return;
    const at = shownSteps ?? 0;
    if (at >= allSteps.length) { setStepPlaying(false); return; }
    const from = allSteps[at - 1], to = allSteps[at];
    const gap = from && to && from.endMs !== null && to.endMs !== null ? to.endMs - from.endMs : 700;
    const timer = setTimeout(() => setShownSteps(at + 1), Math.round(Math.min(2200, Math.max(450, gap)) / Math.max(0.25, speed)));
    return () => clearTimeout(timer);
  }, [stepPlaying, shownSteps, allSteps, speed]);
  const jumpToSeq = (seq: number) => {
    const index = allSteps.findIndex(step => seq >= step.firstSeq && seq <= step.lastSeq);
    setStepPlaying(false);
    if (index >= 0) setShownSteps(index + 1);
    setSelection({ seq, node: trace?.events.find(event => event.seq === seq)?.node ?? null });
  };
  const runningList = useMemo(() => Object.values(liveTurns).filter(turn => !page?.rows.some(row => row.id === turn.traceId)), [liveTurns, page]);
  const runningCount = runningList.length + (page?.rows.filter(row => row.state === "running").length ?? 0);
  const projectNames = useMemo(() => new Map((projects ?? []).map(project => [project.id, project.name])), [projects]);

  /* Replay: one step per beat through the stored events, at the chosen speed. */
  useEffect(() => {
    if (!playing || !trace) return;
    const at = untilSeq ?? null;
    const last = trace.events.reduce((max, event) => Math.max(max, event.seq), -1);
    if (at !== null && at >= last) { setPlaying(false); return; }
    const from = at ?? -1;
    const timer = setTimeout(() => {
      const next = at === null ? trace.events.reduce((min, event) => Math.min(min, event.seq), Infinity) : brainReplayStep(trace, at, 1);
      if (next === null || !Number.isFinite(next)) { setPlaying(false); return; }
      const event = trace.events.find(row => row.seq === next);
      setUntilSeq(next);
      if (event) setSelection({ seq: event.seq, node: event.node });
    }, at === null ? 200 : brainReplayDelay(trace, from, speed));
    return () => clearTimeout(timer);
  }, [playing, untilSeq, speed, trace]);

  const selectEvent = (seq: number, inspect = false) => {
    const event = trace?.events.find(row => row.seq === seq);
    if (!event) return;
    setSelection({ seq, node: event.node });
    setArchSelected(brainArchNodeOf(event));
    setTab("inspect");
    if (inspect) setNarrow("right");
  };
  const replay = (seq: number | null) => {
    setUntilSeq(seq);
    if (seq === null) return;
    const event = trace?.events.find(row => row.seq === seq);
    if (event) setSelection({ seq, node: event.node });
  };
  const chooseTurn = (id: string) => { setTurnId(id); setArchSelected(null); setNarrow("center"); setDirectorNarrow("center"); setRegion(null); setPart(null); if (compareId === id) { setCompareId(null); setMode("sequence"); } };
  const chooseCompare = (id: string | null) => { setCompareId(id); setMode(id ? "compare" : "sequence"); if (id) setNarrow("center"); };
  const checkCurrent = async () => {
    const turnProject = detail?.trace.projectId ?? projectId;
    if (!turnId || !turnProject) return;
    setCurrentState("loading");
    try {
      const body = await readJson<DirectorBrainDetail>(await fetch(`/api/director/turns/${encodeURIComponent(turnId)}?${new URLSearchParams({ projectId: turnProject, current: "1" }).toString()}`, { cache: "no-store" }));
      setCurrent(body.current);
      setCurrentState("idle");
    } catch { setCurrentState("error"); }
  };
  const changeScope = (value: string) => {
    const next: BrainScope = value === MACHINE ? { kind: "machine" } : value === ALL ? { kind: "all" } : { kind: "project", projectId: value };
    setScope(next);
    setPage(null);
    setTurnId(null);
    setCompareId(null);
    setMode("sequence");
    setLiveTurns({});
  };

  const connection = CONNECTION[stream.status];
  const projectName = projectId ? projectNames.get(projectId) ?? detail?.project?.name ?? projectId : null;
  const compareTrace = compareLoaded && compareLoaded.id === compareId ? compareLoaded.body.trace : null;
  const missing = detailState === "ready" && detailError === "missing" && !trace;
  const report = (withWords: boolean) => trace ? brainDiagnosticReport({ trace, detail, sequence, transitions, findings, withWords }) : "";
  const wordsPermitted = !!detail && !detail.messages.omitted;
  const totalMs = trace ? trace.durationMs : null;

  const scopePicker = (label: string, includeOthers: boolean) => (
    <label className="flex min-w-0 flex-col gap-1">
      <span className={BRAIN_LABEL}>{label}</span>
      <Select size="sm" value={scopeValue(scope)} onChange={(event) => changeScope(event.target.value)} data-brain-scope="">
        {!scope && <option value="">Reading projects…</option>}
        {scope?.kind === "project" && !projects?.some(project => project.id === scope.projectId) && <option value={scope.projectId}>{projectName}</option>}
        {(projects ?? []).map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
        {includeOthers && <option value={MACHINE}>Header chat, no project</option>}
        {includeOthers && <option value={ALL}>Every captured turn</option>}
      </Select>
      {/* A native picker cannot wrap a long name: the whole name is said beneath it (no hidden text). */}
      <span className="break-words text-xs leading-5 text-muted" data-brain-scope-name="">{scope?.kind === "machine" ? "Header chat, no project" : scope?.kind === "all" ? "Every captured turn" : projectName ?? ""}</span>
    </label>
  );

  /* ── Live Execution: the three panes ──────────────────────────────────────────────────────────────────────────── */

  const turnsPaneFor = (technical: boolean) => (
    <BrainTurnList technical={technical} key={`${scopeValue(scope)}|${origin}`} rows={page?.rows ?? []} running={runningList} selectedId={shownId} compareId={compareId} state={listState} error={listError}
      next={page?.next ?? null} windowCut={page?.window?.cut ? page.window : null} loadingMore={loadingMore}
      onSelect={chooseTurn} onCompare={chooseCompare} onMore={() => void loadMore()} onRetry={() => setListNonce(n => n + 1)}
      otherOrigins={others} onShowOthers={() => setOrigin("any")} projectNames={projectNames} showProject={scope?.kind === "all"}
      header={
        <div className="space-y-3">
          {scopePicker("Scope", true)}
          <div className="space-y-1">
            <span className={BRAIN_LABEL}>Who made the turn</span>
            <Segmented label="Origin" size="xs" value={origin} options={ORIGINS} onChange={(value) => setOrigin(value)} className="flex-wrap" />
            <p className="text-xs leading-5 text-muted">{origin === "production" ? "Turns the artist made, captured live." : origin === "unknown" ? "Recorded before live capture: origin never recorded, words withheld."
              : origin === "any" ? "Every origin, badged. Only the artist's words are shown; evaluation, experiment and not-recorded words never are."
              : "Evaluation and experiment words are never shown."}</p>
          </div>
          {projectsError && <p role="alert" className="text-xs text-warm">The project list could not be read ({projectsError}); the header chat and every captured turn are still listed.</p>}
        </div>
      }
      footer={technical && page?.storage ? <p className="text-xs leading-5 text-muted" data-brain-storage="">{`Live capture is ${page.storage.enabled ? "on" : "off"}: ${page.storage.rows} stored turn${page.storage.rows === 1 ? "" : "s"}, kept ${page.storage.retentionDays} days (at most ${page.storage.retentionRows}), up to ${page.storage.maxEvents} events each.`}</p> : null} />
  );

  const turnBar = trace ? (
    <BrainBar title={<span className="flex flex-wrap items-baseline gap-x-2"><span>Turn</span><time dateTime={trace.startedAt} className="text-sm font-normal text-muted">{new Date(trace.startedAt).toLocaleString()}</time></span>}
      id="brain-turn-heading"
      sub={<span className="flex flex-wrap items-center gap-x-3 gap-y-1.5" data-brain-turn={trace.id} data-brain-state={trace.state}>
        <BrainStatus tone={BRAIN_STATE_WORDS[trace.state].tone === "violet" ? "accent" : BRAIN_STATE_WORDS[trace.state].tone} glyph={BRAIN_STATE_GLYPH[trace.state]}>{BRAIN_STATE_WORDS[trace.state].label}</BrainStatus>
        <BrainStatus tone={BRAIN_ORIGIN_WORDS[trace.origin].tone}>{BRAIN_ORIGIN_WORDS[trace.origin].label}</BrainStatus>
        {[BRAIN_SURFACE_WORDS[trace.surface], trace.durationMs !== null ? brainMs(trace.durationMs) : null, `${steps.length} step${steps.length === 1 ? "" : "s"}`,
          trace.capture.source === "live" ? "captured live" : "read off its stored messages", detail?.project?.name ?? projectName].filter(Boolean).map((part, index) => (
          <span key={index} className="text-xs text-muted">{part}</span>
        ))}
      </span>}
      actions={<>
        <Segmented label="Execution view" size="sm" value={mode} onChange={setMode}
          options={[{ id: "sequence", label: "Sequence" }, { id: "graph", label: "Graph" }, ...(compareId ? [{ id: "compare" as const, label: "Compare" }] : [])]} />
      </>} />
  ) : <BrainBar title="Execution" id="brain-turn-heading" sub={runningCount ? "A turn is running: pick it in the turn list to follow it." : "Pick a turn to see how it ran."} />;

  const centerPane = (
    <div className="flex h-full min-h-0 flex-col">
      {turnBar}
      <BrainPaneScroll className="px-4 py-4">
        <div className="mx-auto max-w-[72rem] space-y-6">
          {stream.gap && <BrainNote tone="warm" role="status" data-brain-gap="">The live stream missed some events while it was away. The list was read again; open a turn to read its stored record.</BrainNote>}
          {stream.status === "disconnected" && <BrainNote tone="danger" role="status">The live stream is disconnected. Stored turns still read normally; press Reconnect to follow new ones.</BrainNote>}
          {detailState === "loading" && !trace && <p className="flex items-center gap-2 py-8 text-sm text-muted" role="status"><Spinner /> Reading the turn…</p>}
          {detailState === "error" && <div role="alert" className="space-y-2"><p className="text-sm text-warm">{detailError}</p><Button size="xs" variant="subtle" onClick={() => setDetailNonce(n => n + 1)}>Try again</Button></div>}
          {missing && <BrainNote tone="warm" role="status">That turn is not in this scope, or it is past the retention window.</BrainNote>}
          {!turnId && !trace && (
            <div className="space-y-4 py-4" data-brain-idle="">
              <Heading as="h3" className="text-fg">One interaction, step by step</Heading>
              <p className="max-w-[60ch] text-sm leading-6 text-muted">Pick a turn in the list. Its execution reads top to bottom: the artist&apos;s request, how it was interpreted, the target, the route and capability chosen, what was read, any model work, validation, the card, the artist&apos;s consent, the execution, its outcome, the checks and the reply delivered. Only stages the turn actually went through are shown.</p>
              <p className="max-w-[60ch] text-sm leading-6 text-muted">A trace shows what ran. It is not evidence that the Director is qualified: that is Development evidence&apos;s.</p>
            </div>
          )}
          {trace && (
            <>
              {trace.capture.source !== "live" && <BrainNote tone="warm" data-brain-partial="recorded-only">Recorded before live capture: only what the turn&apos;s stored messages record is shown. Its origin was not recorded. The readers and the semantic reading were not captured, the order is the stored one, event times are unknown, and nothing is filled in.</BrainNote>}
              {trace.capture.dropped > 0 && <BrainNote tone="warm" data-brain-partial="dropped">{`${trace.capture.dropped} events past the ${DIRECTOR_TRACE_MAX_EVENTS}-event bound were counted and not stored: the sequence is incomplete.`}</BrainNote>}
              {trace.state === "abandoned" && <BrainNote tone="danger" data-brain-partial="abandoned">This turn was opened and never closed: the server stopped or the request died. What is shown is what was recorded before that.</BrainNote>}

              <BrainSection title="Conversation" id="brain-conversation-section"
                actions={<div className="flex flex-wrap gap-1"><BrainCopy text={report(false)} label="Copy report (no words)" />{wordsPermitted && <BrainCopy text={report(true)} label="Copy report with the words" />}</div>}>
                <BrainDisclosure defaultOpen summary="The artist's words and the reply, by who wrote each part" data-brain-conversation-disclosure="">
                  <BrainConversation detail={detail} model={trace.summary.model} />
                </BrainDisclosure>
              </BrainSection>

              <BrainSection title={mode === "graph" ? "Graph" : mode === "compare" ? "Comparison" : "Execution sequence"} id="brain-execution-section">
                {mode !== "compare" && <BrainReplayBar trace={trace} untilSeq={untilSeq} playing={playing} speed={speed} onReplay={replay} onPlay={setPlaying} onSpeed={setSpeed}
                  live={trace.state === "running" && stream.status === "connected"} />}
                {mode === "sequence" && <BrainSequence trace={trace} steps={steps} coverage={coverage} passedBy={passedBy} selectedSeq={selection.seq} totalMs={totalMs}
                  onSelectEvent={(seq) => selectEvent(seq, true)} />}
                {mode === "graph" && (
                  <div className="space-y-2">
                    <p className="text-xs leading-5 text-muted">The optional graph: every subsystem with the turn&apos;s recorded sequence drawn over the static dependencies. The sequence view says the same in order, without lines to follow.</p>
                    <BrainArchMap states={archStates} sequence={sequence} transitions={transitions} selected={archSelected}
                      onSelect={(id) => { setArchSelected(id); const first = trace.events.find(event => event.seq <= until && brainArchNodeOf(event) === id); if (first) selectEvent(first.seq); }}
                      collapsed={collapsed} onToggleGroup={(group) => setCollapsed(now => { const next = new Set(now); if (next.has(group)) next.delete(group); else next.add(group); return next; })}
                      ariaLabel="The Director's subsystems; the selected turn's recorded sequence is drawn over the static edges" />
                  </div>
                )}
                {mode === "compare" && (
                  <div>
                    {compareState === "loading" && <p className="flex items-center gap-2 text-sm text-muted" role="status"><Spinner /> Reading the second turn…</p>}
                    {compareState === "error" && <p role="alert" className="text-sm text-warm">The second turn could not be read. <Button size="xs" variant="ghost" onClick={() => chooseCompare(null)}>Close comparison</Button></p>}
                    {compareTrace && <BrainCompare a={trace} b={compareTrace} onClose={() => chooseCompare(null)} onSwap={() => { const was = turnId; setTurnId(compareId); setCompareId(was); }} />}
                    {!compareId && <p className="text-sm text-muted">Press Compare on another turn in the list.</p>}
                  </div>
                )}
              </BrainSection>
            </>
          )}
        </div>
      </BrainPaneScroll>
    </div>
  );

  const inspectorPane = (
    <div className="flex h-full min-h-0 flex-col" aria-label="Inspector">
      <BrainBar title="Inspector" as="h2" sub={trace ? (selection.seq !== null ? `Event #${selection.seq + 1} of this turn` : "The whole turn; select a step's event to inspect it") : "Nothing selected"} />
      {trace && states ? (
        <BrainInspector trace={trace} detail={detail} findings={findings} states={states}
          selectedSeq={selection.seq} selectedNode={selection.node} untilSeq={untilSeq} tab={tab} onTab={setTab} onSelectEvent={(seq) => selectEvent(seq)}
          current={current} currentState={currentState} onCheckCurrent={() => void checkCurrent()} />
      ) : (
        <BrainPaneScroll className="space-y-3 px-4 py-4 text-sm leading-6 text-muted">
          <p>Pick a turn. Then select a step&apos;s event to read what happened, which owner did it and by which rule, what it used and what came next. The Semantic tab shows what the semantic Director recorded; Evidence, what the turn read; Checks, what was checked; Conversation, the words by who wrote them.</p>
        </BrainPaneScroll>
      )}
    </div>
  );

  /* ── the Director view ──────────────────────────────────────────────────────────────────────────────────────── */

  const wide = useBrainWide();
  const currentStep = shownSteps !== null ? allSteps[shownSteps - 1] ?? null : null;
  const selectRegion = (next: BrainArchGroupId | null) => { setRegion(next); setPart(null); if (next) setDirectorNarrow("right"); };
  const selectPart = (next: BrainArchNodeId) => { setPart(next); setRegion(brainArchGroupOf(next)); setDirectorNarrow("right"); };
  const groupTitle = (id: BrainArchGroupId) => BRAIN_ARCH_GROUPS.find(row => row.id === id)!.title;
  const asked = detail?.messages.user?.text ?? null;
  const core = !trace ? (
    <div className="space-y-2" data-brain-core="rest">
      <p className="text-base font-semibold tracking-tight text-fg">Your request</p>
      <p className="text-xs leading-5 text-muted">{page && page.rows.length === 0 && !runningList.length ? "enters here. Waiting for the first conversation in this project." : "enters here. Select a turn to watch it move round the Director, or a region to explore it."}</p>
    </div>
  ) : currentStep ? (
    <div className="space-y-1" data-brain-core="step">
      <p className="text-xs font-semibold leading-4 [overflow-wrap:normal]" style={{ color: BRAIN_REGION_COLOR[brainArchGroupOf(currentStep.node)] }}>{groupTitle(brainArchGroupOf(currentStep.node))}</p>
      <p className="text-sm font-semibold leading-5 text-fg [overflow-wrap:normal]">{brainArchNode(currentStep.node).title}</p>
      <p className="text-xs leading-4 text-muted">{`step ${shownSteps} of ${allSteps.length}`}</p>
    </div>
  ) : (
    <div className="space-y-1.5" data-brain-core="turn">
      <p className="text-xs font-semibold uppercase tracking-[0.08em] text-muted">You asked</p>
      {asked ? <p className="whitespace-pre-wrap break-words text-sm leading-6 text-fg">{asked}</p>
        : <p className="text-xs leading-5 text-muted">{detail?.messages.omitted ? BRAIN_WITHHELD_WORDS[detail.messages.omitted] : detailState === "loading" ? "Reading the turn…" : "No words recorded for this turn."}</p>}
    </div>
  );

  const ringLegend = (
    <ul aria-label="How to read the ring" className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
          <li className="flex items-center gap-1.5"><svg aria-hidden width="26" height="8"><path d="M1 4 H25" stroke="var(--color-accent)" strokeWidth="2" /></svg>the turn&apos;s path, observed live</li>
          <li className="flex items-center gap-1.5"><svg aria-hidden width="26" height="8"><path d="M1 4 H25" stroke="var(--color-accent)" strokeWidth="2" strokeDasharray="5 4" /></svg>stored order</li>
          <li className="flex items-center gap-1.5"><svg aria-hidden width="26" height="8"><path d="M2 4 H24" stroke="var(--color-muted)" strokeWidth="2.5" strokeDasharray="1 5" strokeLinecap="round" /></svg>architecture</li>
        </ul>
  );
  const directorCenter = (
    <div className="flex h-full min-h-0 flex-col" data-brain-director="">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 pt-3">
        <p className="text-sm text-muted">{trace
          ? `${trace.state === "running" ? "Running now" : new Date(trace.startedAt).toLocaleString()} · ${BRAIN_SURFACE_WORDS[trace.surface]}${trace.capture.source !== "live" ? " · recorded before live capture" : ""}`
          : "The Director at rest"}</p>
        {!trace && ringLegend}
      </div>
      <div className="min-h-[22rem] flex-1 px-2 py-2 sm:px-6">
        <BrainRing steps={trace ? allSteps : null} active={shownSteps} moving={shownSteps !== null} selectedRegion={region} selectedNode={part}
          onSelectRegion={selectRegion} onSelectNode={selectPart} core={core} compact={!wide} />
      </div>
      {!wide && (
        <ul aria-label="The Director's regions" className="grid grid-cols-2 gap-1 px-3 pb-2">
          {BRAIN_ARCH_GROUPS.filter(row => row.id !== "request").map(row => (
            <li key={row.id}><button type="button" onClick={() => selectRegion(row.id)} aria-pressed={region === row.id} data-brain-region-chip={row.id}
              className="focusable flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs font-semibold text-fg hover:bg-panel-2/50">
              <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ background: BRAIN_REGION_COLOR[row.id] }} />{row.title}</button></li>
          ))}
        </ul>
      )}
      {trace && (
        <div className="border-t border-line/60 px-4 py-2.5">
          <BrainStepStrip steps={allSteps} active={shownSteps} playing={stepPlaying} speed={speed} live={followingLive}
            onActive={(count) => { setShownSteps(count); if (count !== null) { const step = allSteps[count - 1]; if (step) setSelection({ seq: step.firstSeq, node: step.stepEvents[0]?.node ?? null }); } }}
            onPlay={setStepPlaying} onSpeed={setSpeed} legend={ringLegend} />
        </div>
      )}
    </div>
  );

  const backToStory = trace ? "Back to what happened" : "Back to how the Director works";
  const directorPanel = (
    <div className="flex h-full min-h-0 flex-col">
      <BrainPaneScroll className="px-5 py-5">
        {part ? (
          <div className="space-y-4">
            <BrainPanelBack onBack={() => setPart(null)} label={`Back to ${groupTitle(brainArchGroupOf(part))}`} />
            <BrainPartDetail node={part} trace={trace} steps={trace ? allSteps : null} selectedSeq={selection.seq} onSelectNode={selectPart} onSelectRegion={selectRegion}
              onInspect={(seq) => { jumpToSeq(seq); setView("developer"); setTool("trace"); selectEvent(seq, true); }} />
          </div>
        ) : region ? (
          <div className="space-y-4">
            <BrainPanelBack onBack={() => setRegion(null)} label={backToStory} />
            <BrainRegionDetail region={region} steps={trace ? allSteps : null} onSelectNode={selectPart} onSelectRegion={selectRegion} onJump={jumpToSeq} />
          </div>
        ) : trace ? (
          <div className="space-y-5">
            <div className="space-y-1">
              <Heading as="h2">What happened, and why</Heading>
              <p className="text-sm leading-6 text-muted">Read from the records of this turn. Each line says who wrote it; select one to see that moment on the ring.</p>
            </div>
            {detailState === "loading" && !detail && <p className="flex items-center gap-2 text-sm text-muted" role="status"><Spinner /> Reading the turn…</p>}
            <BrainStory chapters={story} onJump={jumpToSeq} onSelectRegion={selectRegion} />
          </div>
        ) : <BrainRestGuide onSelectRegion={selectRegion} hasTurns={!!page?.rows.length || runningList.length > 0} />}
      </BrainPaneScroll>
    </div>
  );

  /* ── Developer tools: the trace inspector (the previous workspace) and the technical views ─────────────────── */

  const traceInspector = (
    <BrainWorkspace storageKey="live" ariaLabel="Trace inspector" centerLabel="Execution" center={centerPane}
      left={{ label: "Turns", initial: 360, min: 280, max: 560, content: turnsPaneFor(true), railNote: page ? `${page.rows.length}` : undefined }}
      right={{ label: "Inspector", initial: 480, min: 340, max: 820, content: inspectorPane }}
      narrow={narrow} onNarrow={setNarrow} />
  );

  return (
    <div className="space-y-4">
      <PageHeader title="Director Brain"
        blurb={view === "director" ? <span data-brain-maturity-note="">See how the Director understands a request, what it reads, which capability and models it uses, what it is allowed to do, and what reached you. Everything shown is recorded; nothing here runs anything. The Director is an evolving AI system, still being developed and evaluated, and it can be wrong.</span>
          : "Developer tools: the technical records behind Director Brain. Nothing here is needed to understand the Director."}
        actions={<>
          <span role="status" data-brain-connection={live && origin === "unknown" ? "not-followed" : stream.status}>{live && origin === "unknown"
            ? <BrainStatus tone="muted" glyph="ring">Live: nothing to follow</BrainStatus>
            : <BrainStatus tone={connection.tone} glyph={connection.glyph}>{`${connection.label}${stream.status !== "connected" ? "" : runningCount ? ` · ${runningCount} running` : ""}`}</BrainStatus>}</span>
          {stream.status === "disconnected" && <Button size="sm" variant="subtle" onClick={() => setAttempt(n => n + 1)}>Reconnect</Button>}
          <Button size="sm" variant="ghost" aria-pressed={!live} onClick={() => setLive(on => !on)}>{live ? "Pause live" : "Resume live"}</Button>
          {view === "director" && <Button size="sm" variant="ghost" onClick={() => { setView("developer"); setTool("evidence"); }} data-brain-limits-link="">Capabilities and limits</Button>}
          <Button size="sm" variant={view === "developer" ? "primary" : "subtle"} aria-pressed={view === "developer"} onClick={() => setView(view === "developer" ? "director" : "developer")} data-brain-developer-toggle="">
            {view === "developer" ? "Back to the Director" : "Developer tools"}
          </Button>
        </>} />


      {view === "director" ? (
        <BrainWorkspace storageKey="director" ariaLabel="The Director" centerLabel="Director" center={directorCenter}
          left={{ label: "Conversations", initial: 320, min: 250, max: 520, content: turnsPaneFor(false), railNote: page ? `${page.rows.length}` : undefined }}
          right={{ label: trace ? "What happened" : "Guide", initial: 440, min: 320, max: 760, content: directorPanel }}
          narrow={directorNarrow} onNarrow={setDirectorNarrow} />
      ) : (
        <div className="space-y-4" data-brain-developer="">
          <div className="flex flex-wrap items-center gap-3">
            <Segmented label="Developer tool" size="sm" semantics="tabs" value={tool} onChange={setTool} className="flex-wrap" options={BRAIN_DEV_TOOLS.map(row => ({ id: row.id, label: row.label }))} />
            <p className="text-sm text-muted">{BRAIN_DEV_TOOLS.find(row => row.id === tool)?.about}</p>
          </div>
          {tool === "trace" && traceInspector}
          {tool === "architecture" && <BrainArchitectureView />}
          {tool === "routing" && <BrainRouting projectId={projectId} projectPicker={scopePicker("Project", false)} />}
          {tool === "runtime" && <BrainOverview onGo={(go) => setTool(go === "live" ? "trace" : go === "maturity" ? "evidence" : go === "architecture" ? "architecture" : "routing")} />}
          {tool === "evidence" && <BrainMaturity />}
        </div>
      )}
    </div>
  );
}
