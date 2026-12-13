"use client";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Button, Spinner, TextInput, optionTone, PanelTitle } from "@/components/ui/primitives";
import { BRAIN_DIVIDE, BRAIN_LABEL, BRAIN_MONO, BrainBar, BrainDisclosure, BrainFacts, BrainNote, BrainSection, BrainStat, BrainStatus, BrainVoiceBlock } from "@/components/director-brain/brain-ui";
import { BrainPaneScroll, BrainWorkspace } from "@/components/director-brain/brain-workspace";
import { BrainCopy } from "@/components/director-brain/brain-copy";
import {
  BRAIN_ROUTING_CONFIRM, BRAIN_ROUTING_FLAGS, BRAIN_ROUTING_MARKS, BRAIN_ROUTING_NOW, BRAIN_ROUTING_PATH, BRAIN_ROUTING_PREREQUISITE_NOTE, BRAIN_ROUTING_READING_WORDS,
  BRAIN_ROUTING_TYPED_OUTCOME_VERB, BRAIN_ROUTING_TYPED_WORDS, BRAIN_ROUTING_WORKFLOWS, brainRoutingAdmission, brainRoutingAvailabilityWords, brainRoutingConfirm, brainRoutingConfirmation,
  brainRoutingEntryPaths, brainRoutingMatches, brainRoutingNow, brainRoutingPath, brainRoutingPlainText, brainRoutingSpends, brainRoutingTypedGaps, brainRoutingTypedSentence,
  brainRoutingUnsupportedIn, brainRoutingUnsupportedPlainText, brainRoutingWorkflowLabel, brainRoutingWorkflowOf,
  type BrainRoutingFlag, type BrainRoutingOperation, type BrainRoutingOwner, type BrainRoutingStatusWords, type BrainRoutingUnsupported, type BrainRoutingWorkflowId,
  type DirectorBrainRoutingResponse,
} from "@/lib/director/brain-routing";

/**
 * THE ROUTING EXPLORER (Director Brain; redesigned 2026-12-01). Every operation the Director can start, grouped by the
 * artist's workflow (left), listed with three statuses that read as words (centre: in this project now, how a request
 * reaches it, whether something must confirm it), and one operation's owner, validation, authority, entry paths and
 * admission in full (right). The known authority exceptions stay in view above the workspace, unchanged.
 *
 * Every fact comes from `GET /api/director/brain/routing`, derived from the Director's own sources; the grouping table,
 * the status vocabulary and every sentence come from `lib/director/brain-routing.ts`, the same text "Copy details" copies.
 * READ-ONLY: one GET per project and per "Read again"; nothing here presses or runs anything. Nothing is shortened.
 */

type Scope = BrainRoutingWorkflowId | "all" | "unplaced" | "exceptions" | "unsupported" | "owners";
type Detail = { readonly type: "op" | "unsupported" | "owner"; readonly id: string } | null;
type Pane = "left" | "center" | "right";

async function readJson<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => null) as (T & { error?: string }) | null;
  if (!response.ok || !body) throw new Error(body && typeof body.error === "string" ? body.error : `The read failed (HTTP ${response.status}).`);
  return body;
}

export function BrainRouting({ projectId, projectPicker }: { projectId: string | null; projectPicker?: ReactNode }) {
  const [data, setData] = useState<DirectorBrainRoutingResponse | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const search = projectId ? new URLSearchParams({ projectId }).toString() : "";
    setState("loading"); setError(null);
    (async () => {
      try {
        const body = await readJson<DirectorBrainRoutingResponse>(await fetch(`/api/director/brain/routing?${search}`, { cache: "no-store", signal: controller.signal }));
        if (controller.signal.aborted) return;
        setData(body); setState("ready");
      } catch (caught) {
        if (controller.signal.aborted) return;
        setError(caught instanceof Error ? caught.message : "The routing could not be read."); setState("error");
      }
    })();
    return () => controller.abort();
  }, [projectId, nonce]);

  if (!data) return (
    <section aria-labelledby="brain-routing-heading" className="min-w-0 space-y-3" data-brain-routing="">
      <RoutingHead projectPicker={projectPicker} data={null} refreshing={state === "loading"} onRefresh={() => setNonce(n => n + 1)} />
      {state === "error"
        ? <BrainNote tone="danger" role="alert" className="space-y-2">
            <p className="break-words">The routing could not be read: {error}</p>
            <Button size="sm" variant="subtle" onClick={() => setNonce(n => n + 1)}>Try again</Button>
          </BrainNote>
        : <p role="status" className="flex items-center gap-2 text-sm text-muted"><Spinner /> Reading the Director&apos;s routing</p>}
    </section>
  );
  return <BrainRoutingExplorer data={data} projectPicker={projectPicker} refreshing={state === "loading"} refreshError={state === "error" ? error : null} onRefresh={() => setNonce(n => n + 1)} />;
}

/** The explorer for one response (the GET above, or a test's). */
export function BrainRoutingExplorer({ data, projectPicker, refreshing = false, refreshError = null, onRefresh }: {
  data: DirectorBrainRoutingResponse; projectPicker?: ReactNode; refreshing?: boolean; refreshError?: string | null; onRefresh?: () => void;
}) {
  const [scope, setScope] = useState<Scope>("story");
  const [chosen, setChosen] = useState<Detail>(null);
  const [query, setQuery] = useState("");
  const [flags, setFlags] = useState<BrainRoutingFlag[]>([]);
  const [pane, setPane] = useState<Pane>("center");

  const filtering = !!query.trim() || flags.length > 0;
  const matched = useMemo(() => data.operations.filter(op => brainRoutingMatches(op, data, { query, flags })), [data, query, flags]);
  const unplaced = data.operations.filter(op => brainRoutingWorkflowOf(op) === null);
  const inScope = (op: BrainRoutingOperation) => scope === "all" ? true : scope === "unplaced" ? brainRoutingWorkflowOf(op) === null : brainRoutingWorkflowOf(op) === scope;
  const listed = matched.filter(inScope);
  const operationScope = scope !== "exceptions" && scope !== "unsupported" && scope !== "owners";

  /* The detail shown: the one chosen when it still exists, else the first row of the list in view. */
  const op = (kind: string) => data.operations.find(row => row.kind === kind) ?? null;
  const detail: Detail = (() => {
    if (chosen?.type === "op" && op(chosen.id)) return chosen;
    if (chosen?.type === "unsupported" && data.unsupported.some(row => row.id === chosen.id)) return chosen;
    if (chosen?.type === "owner" && data.owners.some(row => row.id === chosen.id)) return chosen;
    if (operationScope && listed[0]) return { type: "op", id: listed[0].kind };
    if (scope === "unsupported" && data.unsupported[0]) return { type: "unsupported", id: data.unsupported[0].id };
    if (scope === "owners" && data.owners[0]) return { type: "owner", id: data.owners[0].id };
    if (scope === "exceptions" && data.typedBound[0]) return { type: "op", id: data.typedBound[0].kind };
    return null;
  })();

  const choose = (next: Scope) => { setScope(next); setChosen(null); setPane("center"); };
  const show = (next: Detail) => { setChosen(next); setPane("right"); };
  /* From a link to an operation elsewhere (an owner's kinds, an unsupported request's closest): its workflow and its detail. */
  const goTo = (kind: string) => {
    const target = op(kind);
    if (!target) return;
    setScope(brainRoutingWorkflowOf(target) ?? "unplaced"); setQuery(""); setFlags([]); show({ type: "op", id: kind });
  };

  const workflow = BRAIN_ROUTING_WORKFLOWS.find(row => row.id === scope) ?? null;
  const centerTitle = workflow?.label ?? (scope === "all" ? "All operations" : scope === "unplaced" ? "In no workflow" : scope === "exceptions" ? "Known authority exceptions"
    : scope === "unsupported" ? "Unsupported requests" : "Execution owners");

  const left = (
    <div className="flex h-full min-h-0 flex-col">
      <BrainBar as="h3" title="Workflows" sub={filtering ? `${matched.length} of ${data.operations.length} operations match the search and filters.` : `${data.operations.length} operations, grouped by the artist's workflow.`} />
      <BrainPaneScroll>
        <nav aria-label="Routing workflows" className="space-y-0.5 p-2" data-brain-routing-workflows="">
          <NavItem on={scope === "all"} onClick={() => choose("all")} title="All operations" note={countsNote(data, data.operations, matched, filtering)} id="all" />
          {BRAIN_ROUTING_WORKFLOWS.map(row => {
            const all = data.operations.filter(item => brainRoutingWorkflowOf(item) === row.id);
            return <NavItem key={row.id} id={row.id} on={scope === row.id} onClick={() => choose(row.id)} title={row.label}
              note={countsNote(data, all, matched.filter(item => brainRoutingWorkflowOf(item) === row.id), filtering, brainRoutingUnsupportedIn(data, row.id).length)} />;
          })}
          {unplaced.length > 0 && <NavItem id="unplaced" on={scope === "unplaced"} onClick={() => choose("unplaced")} title="In no workflow"
            note={`${unplaced.length} operation${unplaced.length === 1 ? "" : "s"} whose family no workflow names`} />}
        </nav>
        <div className={cn(BRAIN_DIVIDE, "mx-4")} />
        <nav aria-label="Routing references" className="space-y-0.5 p-2">
          <NavItem id="exceptions" on={scope === "exceptions"} onClick={() => choose("exceptions")} title="Known authority exceptions"
            note={`${data.typedBound.length + brainRoutingTypedGaps(data).length} kinds, shown unchanged`} />
          <NavItem id="unsupported" on={scope === "unsupported"} onClick={() => choose("unsupported")} title="Unsupported requests"
            note={`${data.unsupported.length} answered with a fixed reply, without a model`} />
          <NavItem id="owners" on={scope === "owners"} onClick={() => choose("owners")} title="Execution owners" note={`${data.owners.length} owners, in the route's dispatch order`} />
        </nav>
      </BrainPaneScroll>
    </div>
  );

  const center = (
    <div className="flex h-full min-h-0 flex-col" data-brain-routing-scope={scope}>
      <BrainBar as="h3" title={centerTitle} sub={workflow?.about ?? scopeAbout(scope)}>
        {operationScope && <Filters query={query} onQuery={setQuery} flags={flags} onFlags={setFlags} projectRead={!!data.project && !data.project.error} />}
      </BrainBar>
      <BrainPaneScroll>
        <div className="@container min-w-0 space-y-6 px-4 py-4">
          {operationScope && <>
            <ScopeStats data={data} ops={data.operations.filter(inScope)} unsupported={workflow ? brainRoutingUnsupportedIn(data, workflow.id).length : null} />
            <Legend />
            {filtering && <p role="status" className="text-sm text-muted">{listed.length} of {data.operations.filter(inScope).length} shown here match the search and filters{matched.length > listed.length ? `; ${matched.length - listed.length} more match in other workflows` : ""}.
              {matched.length > listed.length && scope !== "all" && <> <button type="button" className="focusable rounded text-accent underline underline-offset-2 hover:text-fg" onClick={() => choose("all")}>Show every workflow&apos;s matches</button></>}
            </p>}
            {scope === "all"
              ? BRAIN_ROUTING_WORKFLOWS.map(row => {
                  const rows = listed.filter(item => brainRoutingWorkflowOf(item) === row.id);
                  return rows.length ? <BrainSection key={row.id} title={row.label} sub={row.about}><OperationTable data={data} ops={rows} selected={detail?.type === "op" ? detail.id : null} onSelect={kind => show({ type: "op", id: kind })} /></BrainSection> : null;
                })
              : <OperationTable data={data} ops={listed} selected={detail?.type === "op" ? detail.id : null} onSelect={kind => show({ type: "op", id: kind })} />}
            {scope === "all" && unplaced.some(item => listed.includes(item)) && <BrainSection title="In no workflow" sub="Their family is named by no workflow, so they are listed here rather than hidden.">
              <OperationTable data={data} ops={listed.filter(item => brainRoutingWorkflowOf(item) === null)} selected={detail?.type === "op" ? detail.id : null} onSelect={kind => show({ type: "op", id: kind })} />
            </BrainSection>}
            {!listed.length && <BrainNote>{filtering ? "No operation here matches the search and filters." : "No operation belongs here."}</BrainNote>}
            {workflow && brainRoutingUnsupportedIn(data, workflow.id).length > 0 && (
              <BrainSection title="Unsupported requests near this workflow" sub="The conversation answers these with a fixed reply that names one of this workflow's operations as the closest.">
                <UnsupportedList data={data} rows={brainRoutingUnsupportedIn(data, workflow.id)} selected={detail?.type === "unsupported" ? detail.id : null} onSelect={id => show({ type: "unsupported", id })} />
              </BrainSection>
            )}
          </>}
          {scope === "exceptions" && <ExceptionsView data={data} selected={detail?.type === "op" ? detail.id : null} onSelect={kind => show({ type: "op", id: kind })} />}
          {scope === "unsupported" && <UnsupportedList data={data} rows={data.unsupported} selected={detail?.type === "unsupported" ? detail.id : null} onSelect={id => show({ type: "unsupported", id })} />}
          {scope === "owners" && <OwnerList data={data} selected={detail?.type === "owner" ? detail.id : null} onSelect={id => show({ type: "owner", id })} />}
        </div>
      </BrainPaneScroll>
    </div>
  );

  const shown = detail?.type === "op" ? op(detail.id) : null;
  const right = (
    <div className="flex h-full min-h-0 flex-col" data-brain-routing-detail={detail ? `${detail.type}:${detail.id}` : ""}>
      {shown ? <OperationDetail op={shown} data={data} />
        : detail?.type === "unsupported" ? <UnsupportedDetail row={data.unsupported.find(row => row.id === detail.id)!} data={data} onGo={goTo} />
        : detail?.type === "owner" ? <OwnerDetail owner={data.owners.find(row => row.id === detail.id)!} data={data} onGo={goTo} />
        : <>
            <BrainBar as="h3" title="Detail" />
            <BrainPaneScroll className="px-4 py-4"><BrainNote>Choose an operation to see its owner, validation, authority, entry paths and admission.</BrainNote></BrainPaneScroll>
          </>}
    </div>
  );

  return (
    <section aria-labelledby="brain-routing-heading" className="min-w-0 space-y-3" data-brain-routing="">
      <RoutingHead projectPicker={projectPicker} data={data} refreshing={refreshing} onRefresh={onRefresh} />
      {refreshError && <BrainNote tone="warm" role="alert">The last refresh failed ({refreshError}); this is the earlier reading.</BrainNote>}
      <ProjectReading data={data} />
      <ExceptionsNotice data={data} onOpen={() => choose("exceptions")} />
      <BrainWorkspace storageKey="routing" ariaLabel="Routing explorer" centerLabel="Operations" narrow={pane} onNarrow={setPane}
        left={{ label: "Workflows", initial: 300, min: 240, max: 420, content: left, railNote: workflow?.label }}
        center={center}
        right={{ label: "Detail", initial: 460, min: 340, max: 760, content: right }} />
    </section>
  );
}

function scopeAbout(scope: Scope): string {
  switch (scope) {
    case "all": return "Every operation in the catalogue, under its workflow.";
    case "unplaced": return "Operations whose family no workflow names, listed rather than hidden.";
    case "exceptions": return "Inconsistencies in the Director's authority, recorded as they are and shown unchanged.";
    case "unsupported": return "Requests the conversation recognises by name and answers with a fixed reply, without a model; no operation does them.";
    case "owners": return "The modules the route dispatches each operation to, in the route's order, with their validators and typed parsers.";
    default: return "";
  }
}

function countsNote(data: DirectorBrainRoutingResponse, all: readonly BrainRoutingOperation[], matched: readonly BrainRoutingOperation[], filtering: boolean, unsupported?: number): string {
  const parts = [filtering ? `${matched.length} of ${all.length} match` : `${all.length} operation${all.length === 1 ? "" : "s"}`];
  if (data.project && !data.project.error) parts.push(`${all.filter(op => op.availability?.available).length} available now`);
  parts.push(`${all.filter(op => op.semantic.reachable).length} semantic`);
  if (unsupported) parts.push(`${unsupported} unsupported nearby`);
  return parts.join(" · ");
}

/* ── the head: title, project, switch, the reading, the exceptions ──────────────────────────────────────────────── */

function RoutingHead({ projectPicker, data, refreshing, onRefresh }: { projectPicker?: ReactNode; data: DirectorBrainRoutingResponse | null; refreshing: boolean; onRefresh?: () => void }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
      <div className="min-w-0 flex-[1_1_28rem]">
        <PanelTitle as="h2" id="brain-routing-heading" className="text-base text-fg">Routing</PanelTitle>
        <p className="mt-0.5 max-w-[75ch] text-sm leading-6 text-muted">
          Every operation the Director can start, by the artist&apos;s workflow: whether it can run in the selected project now, how a request reaches it, who runs it and what must confirm it. Read from the Director&apos;s own catalogue, adapters and owners; nothing here runs anything.
        </p>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {projectPicker}
        {data && <BrainStatus tone={data.switches.semantic === "on" ? "good" : "warm"} glyph={data.switches.semantic === "on" ? "check" : "slash"} data-brain-routing-switch={data.switches.semantic}>
          Semantic switch {data.switches.semantic}
        </BrainStatus>}
        {refreshing && data && <span role="status" className="inline-flex items-center gap-1.5 text-xs text-muted"><Spinner /> Reading again</span>}
        {onRefresh && <Button size="sm" variant="subtle" onClick={onRefresh} disabled={refreshing}>Read again</Button>}
      </div>
    </div>
  );
}

function ProjectReading({ data }: { data: DirectorBrainRoutingResponse }) {
  if (!data.project) return <BrainNote>No project selected: this is the catalogue only. Choose a project to see what its current state allows.</BrainNote>;
  const project = data.project;
  return (
    <div className="min-w-0 space-y-1 text-sm" data-brain-routing-reading={project.reading}>
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="break-words font-semibold text-fg">{project.name}</span>
        <BrainStatus tone={project.reading === "planning" ? "accent" : project.reading === "general" ? "good" : "muted"} glyph={project.reading === "off" || project.reading === "none" ? "slash" : "dot"}>
          {BRAIN_ROUTING_READING_WORDS[project.reading]}
        </BrainStatus>
      </p>
      <p className="max-w-[90ch] break-words leading-6 text-muted">{project.readingWhy}</p>
      {project.question && <p className="break-words leading-6 text-muted">Planning question waiting: <span className="text-fg">{project.question}</span></p>}
      {project.error && <BrainNote tone="warm" role="alert">The conversation could not be read ({project.error}); availability is unknown.</BrainNote>}
    </div>
  );
}

/** The known authority exceptions, always in view: counts and what they do, each read from the response. */
function ExceptionsNotice({ data, onOpen }: { data: DirectorBrainRoutingResponse; onOpen: () => void }) {
  const byKind = new Map(data.operations.map(op => [op.kind, op]));
  const boundOps = data.typedBound.map(row => ({ row, op: byKind.get(row.kind) ?? null }));
  const board = boundOps.filter(({ op }) => op?.outcomeFamily === "board" && (op.deciding || brainRoutingSpends(op)));
  const spending = boundOps.filter(({ op }) => op && brainRoutingSpends(op));
  const gaps = brainRoutingTypedGaps(data);
  const name = (kind: string) => byKind.get(kind)?.name ?? kind;
  return (
    <BrainNote tone="warm" className="space-y-1" data-brain-routing-exceptions-notice="">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="min-w-0 flex-[1_1_30rem] text-sm leading-6 text-fg"><span className="font-semibold">Known authority exceptions, shown unchanged: </span>
          {[`${data.typedBound.length} typed confirmations run directly`, ...(gaps.length ? [`${gaps.length} kinds are never read from typed words`] : [])].join(" · ")}.</p>
        <Button size="sm" variant="subtle" onClick={onOpen}>Show the exceptions</Button>
      </div>
      <BrainDisclosure summary="What each exception does">
      <ul className="space-y-1 text-sm leading-6 text-fg">
        <li data-brain-routing-exception-class="bound">
          <span className="font-semibold">{data.typedBound.length} typed confirmations run directly</span>, with no card, while the review they are bound to is on screen
          {data.switches.semantic === "on" ? "" : " (the switch is off on this server, so every typed command runs directly, with no card)"}.
          {board.length > 0 && <> On the Board: {board.map(({ row }) => row.effect).join("; ")}.</>}
          {spending.length > 0 && <> {spending.length} of them start GPU work or an export.</>}
        </li>
        {gaps.length > 0 && <li data-brain-routing-exception-class="gaps">
          <span className="font-semibold">{gaps.length} kinds are never read from typed words</span> although their owner has a typed parser: {[...new Set(gaps.map(gap => gap.parser.name))].map(parser => (
            `${gaps.filter(gap => gap.parser.name === parser).map(gap => name(gap.kind)).join(", ")} (${parser})`)).join("; ")}.
        </li>}
      </ul>
      </BrainDisclosure>
    </BrainNote>
  );
}

/* ── the left pane ─────────────────────────────────────────────────────────────────────────────────────────────── */

function NavItem({ id, on, onClick, title, note }: { id: string; on: boolean; onClick: () => void; title: string; note: string }) {
  return (
    <button type="button" onClick={onClick} aria-current={on ? "true" : undefined} data-brain-routing-nav={id}
      className={cn("focusable block w-full rounded-lg px-3 py-2.5 text-left", optionTone(on))}>
      <span className={cn("block text-sm font-semibold", on ? "" : "text-fg")}>{title}</span>
      <span className="mt-0.5 block break-words text-xs leading-5 text-muted">{note}</span>
    </button>
  );
}

/* ── the centre ────────────────────────────────────────────────────────────────────────────────────────────────── */

function Filters({ query, onQuery, flags, onFlags, projectRead }: {
  query: string; onQuery: (value: string) => void; flags: readonly BrainRoutingFlag[]; onFlags: (next: BrainRoutingFlag[]) => void; projectRead: boolean;
}) {
  const toggle = (flag: BrainRoutingFlag) => onFlags(flags.includes(flag) ? flags.filter(row => row !== flag) : [...flags, flag]);
  return (
    <div role="search" className="mt-3 space-y-2.5">
      <TextInput type="search" value={query} onChange={event => onQuery(event.target.value)} placeholder="Search every workflow: an operation, an owner, an effect or a reason"
        aria-label="Search operations in every workflow" className="h-9 py-1.5 text-sm" />
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Show only operations with these statuses">
        <span className={cn(BRAIN_LABEL, "mr-1")}>Show only</span>
        {BRAIN_ROUTING_FLAGS.map(flag => (
          <Button key={flag.id} size="sm" variant="chip" selected={flags.includes(flag.id)} onClick={() => toggle(flag.id)}
            disabled={(flag.id === "available" || flag.id === "not-now") && !projectRead}>{flag.label}</Button>
        ))}
        {(query.trim() || flags.length > 0) && <Button size="sm" variant="ghost" onClick={() => { onQuery(""); onFlags([]); }}>Clear</Button>}
      </div>
    </div>
  );
}

function ScopeStats({ data, ops, unsupported }: { data: DirectorBrainRoutingResponse; ops: readonly BrainRoutingOperation[]; unsupported: number | null }) {
  const read = ops.filter(op => op.availability !== null);
  const projectRead = !!data.project && !data.project.error;
  return (
    <div className="grid grid-cols-2 gap-x-6 gap-y-4 @xl:grid-cols-3 @3xl:grid-cols-5" data-brain-routing-stats="">
      <BrainStat label="operations" value={ops.length} />
      <BrainStat label={projectRead ? `available now, of ${read.length} read for this project` : "available now: no project read"} value={projectRead ? ops.filter(op => op.availability?.available).length : "–"}
        tone={projectRead ? "good" : undefined} />
      <BrainStat label={`model-driven semantic, of ${ops.length}`} value={ops.filter(op => op.semantic.reachable).length} />
      <BrainStat label={`require confirmation, of ${ops.length}`} value={ops.filter(op => brainRoutingConfirm(op) === "confirm").length} />
      {unsupported !== null ? <BrainStat label="unsupported requests nearby" value={unsupported} /> : <BrainStat label={`start GPU work or spend, of ${ops.length}`} value={ops.filter(brainRoutingSpends).length} />}
    </div>
  );
}

function StatusWords({ words, size }: { words: BrainRoutingStatusWords; size?: "sm" | "md" }) {
  return <BrainStatus tone={words.tone} glyph={words.glyph} size={size}>{words.label}</BrainStatus>;
}

function Legend() {
  const rows: { group: string; items: BrainRoutingStatusWords[] }[] = [
    { group: "In this project", items: Object.values(BRAIN_ROUTING_NOW) },
    { group: "How it is reached", items: Object.values(BRAIN_ROUTING_PATH) },
    { group: "Confirmation", items: Object.values(BRAIN_ROUTING_CONFIRM) },
    { group: "Markers", items: Object.values(BRAIN_ROUTING_MARKS) },
  ];
  return (
    <BrainDisclosure summary="What each status means, in one sentence each." data-brain-routing-legend="">
      <div className="space-y-4 pt-1">
        {rows.map(row => (
          <div key={row.group} className="space-y-2">
            <p className={BRAIN_LABEL}>{row.group}</p>
            <dl className="grid gap-x-4 gap-y-2 @xl:grid-cols-[minmax(11rem,max-content)_minmax(0,1fr)]">
              {row.items.map(item => (
                <div key={item.label} className="contents">
                  <dt><StatusWords words={item} /></dt>
                  <dd className="text-sm leading-6 text-muted">{item.meaning}</dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
        <BrainNote>{BRAIN_ROUTING_PREREQUISITE_NOTE}</BrainNote>
      </div>
    </BrainDisclosure>
  );
}

const TABLE_COLUMNS = "@3xl:grid-cols-[minmax(0,1.5fr)_minmax(9.5rem,0.75fr)_minmax(9.5rem,0.75fr)_minmax(10.5rem,0.75fr)]";

function OperationTable({ data, ops, selected, onSelect }: { data: DirectorBrainRoutingResponse; ops: readonly BrainRoutingOperation[]; selected: string | null; onSelect: (kind: string) => void }) {
  if (!ops.length) return null;
  return (
    <div className="min-w-0">
      <div aria-hidden className={cn("hidden gap-x-4 border-b border-line/60 px-3 pb-2 @3xl:grid", TABLE_COLUMNS)}>
        <span className={BRAIN_LABEL}>Operation</span><span className={BRAIN_LABEL}>In this project</span><span className={BRAIN_LABEL}>How it is reached</span><span className={BRAIN_LABEL}>Confirmation</span>
      </div>
      <div className="divide-y divide-line/50" role="list" aria-label="Operations">
        {ops.map(op => <OperationRow key={op.kind} op={op} data={data} on={selected === op.kind} onSelect={() => onSelect(op.kind)} />)}
      </div>
    </div>
  );
}

function Marks({ op }: { op: BrainRoutingOperation }) {
  const spends = brainRoutingSpends(op), exception = op.typed.bound !== null;
  if (!spends && !exception) return null;
  return (
    <span className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs">
      {spends && <span className="text-warm"><span aria-hidden>● </span>{BRAIN_ROUTING_MARKS.spends.label}</span>}
      {exception && <span className="text-[color-mix(in_srgb,var(--color-brand-violet)_55%,var(--color-fg))]"><span aria-hidden>↷ </span>{BRAIN_ROUTING_MARKS.exception.label}</span>}
    </span>
  );
}

function OperationRow({ op, data, on, onSelect }: { op: BrainRoutingOperation; data: DirectorBrainRoutingResponse; on: boolean; onSelect: () => void }) {
  const now = brainRoutingNow(op, data);
  return (
    <div role="listitem" className="min-w-0">
      <button type="button" onClick={onSelect} aria-current={on ? "true" : undefined} data-brain-routing-op={op.kind} data-brain-routing-now={now}
        data-brain-routing-path={brainRoutingPath(op)} data-brain-routing-confirm={brainRoutingConfirm(op)}
        className={cn("focusable grid w-full min-w-0 items-center gap-x-4 gap-y-2 rounded-md px-3 py-3 text-left", TABLE_COLUMNS,
          on ? "bg-panel-2/80 shadow-[inset_3px_0_0_var(--color-accent)]" : "hover:bg-panel-2/50")}>
        <span className="min-w-0">
          <span className="block break-words text-sm font-medium first-letter:uppercase text-fg">{op.name}</span>
          <span className={cn(BRAIN_MONO, "block text-muted")}>{op.kind}</span>
          <Marks op={op} />
        </span>
        <span className="flex flex-wrap gap-1.5 @3xl:contents">
          <span className="min-w-0"><StatusWords words={BRAIN_ROUTING_NOW[now]} /></span>
          <span className="min-w-0"><StatusWords words={BRAIN_ROUTING_PATH[brainRoutingPath(op)]} /></span>
          <span className="min-w-0"><StatusWords words={BRAIN_ROUTING_CONFIRM[brainRoutingConfirm(op)]} /></span>
        </span>
      </button>
    </div>
  );
}

function UnsupportedList({ data, rows, selected, onSelect }: { data: DirectorBrainRoutingResponse; rows: readonly BrainRoutingUnsupported[]; selected: string | null; onSelect: (id: string) => void }) {
  if (!rows.length) return <BrainNote>No unsupported request is recorded.</BrainNote>;
  return (
    <ul className="divide-y divide-line/50">
      {rows.map(row => {
        const near = BRAIN_ROUTING_WORKFLOWS.filter(flow => brainRoutingUnsupportedIn(data, flow.id).includes(row));
        return (
          <li key={row.id} className="min-w-0">
            <button type="button" onClick={() => onSelect(row.id)} aria-current={selected === row.id ? "true" : undefined} data-brain-routing-unsupported={row.id}
              className={cn("focusable flex w-full min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2 rounded-md px-3 py-3 text-left",
                selected === row.id ? "bg-panel-2/80 shadow-[inset_3px_0_0_var(--color-accent)]" : "hover:bg-panel-2/50")}>
              <span className="min-w-0 flex-[1_1_16rem]">
                <span className="block break-words text-sm font-medium text-fg">{row.label}</span>
                <span className={cn(BRAIN_MONO, "block text-muted")}>{row.id}</span>
                <span className="mt-1 block break-words text-xs leading-5 text-muted">{near.length ? `Near ${near.map(flow => flow.label).join(", ")}` : "Its reply names no operation as closest."}</span>
              </span>
              <span className="flex flex-wrap gap-1.5">
                <StatusWords words={BRAIN_ROUTING_MARKS.unsupported} />
                <BrainStatus tone="muted" glyph={row.elsewhere ? "arrow" : "slash"}>{row.elsewhere ? "Elsewhere in the Studio" : "Nowhere in the Studio"}</BrainStatus>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function OwnerList({ data, selected, onSelect }: { data: DirectorBrainRoutingResponse; selected: string | null; onSelect: (id: string) => void }) {
  return (
    <ol className="divide-y divide-line/50">
      {data.owners.map((owner, index) => {
        const kinds = data.operations.filter(op => op.owner === owner.id);
        return (
          <li key={owner.id} className="min-w-0">
            <button type="button" onClick={() => onSelect(owner.id)} aria-current={selected === owner.id ? "true" : undefined} data-brain-routing-owner={owner.id}
              className={cn("focusable flex w-full min-w-0 items-start gap-3 rounded-md px-3 py-3 text-left", selected === owner.id ? "bg-panel-2/80 shadow-[inset_3px_0_0_var(--color-accent)]" : "hover:bg-panel-2/50")}>
              <span className="w-6 shrink-0 pt-0.5 text-right text-xs tabular-nums text-muted">{index + 1}</span>
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-baseline gap-x-2"><span className="font-mono text-sm font-medium text-fg">{owner.id}</span><span className="text-xs text-muted">{kinds.length} operation{kinds.length === 1 ? "" : "s"}</span></span>
                <span className={cn(BRAIN_MONO, "block text-muted")}>{owner.executor.name}</span>
                <span className="mt-0.5 block break-words text-xs leading-5 text-muted">Chosen by {owner.dispatch}</span>
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

function ExceptionRow({ data, kind, on, onSelect, children }: { data: DirectorBrainRoutingResponse; kind: string; on: boolean; onSelect: () => void; children: ReactNode }) {
  const op = data.operations.find(row => row.kind === kind) ?? null;
  return (
    <li className="min-w-0">
      <button type="button" onClick={onSelect} aria-current={on ? "true" : undefined} data-brain-routing-exception={kind}
        className={cn("focusable block w-full min-w-0 rounded-md px-3 py-3 text-left", on ? "bg-panel-2/80 shadow-[inset_3px_0_0_var(--color-accent)]" : "hover:bg-panel-2/50")}>
        <span className="flex flex-wrap items-baseline gap-x-2">
          <span className="break-words text-sm font-medium first-letter:uppercase text-fg">{op?.name ?? kind}</span>
          <span className={cn(BRAIN_MONO, "text-muted")}>{kind}</span>
          {op && <span className="text-xs text-muted">{brainRoutingWorkflowLabel(brainRoutingWorkflowOf(op))}</span>}
        </span>
        <span className="mt-1 block text-sm leading-6 text-fg">{children}</span>
        {op && <Marks op={op} />}
      </button>
    </li>
  );
}

function ExceptionsView({ data, selected, onSelect }: { data: DirectorBrainRoutingResponse; selected: string | null; onSelect: (kind: string) => void }) {
  const gaps = brainRoutingTypedGaps(data);
  const parsers = [...new Set(gaps.map(gap => gap.parser.name))];
  return (
    <div className="space-y-8" data-brain-routing-exceptions="">
      <BrainNote tone={data.switches.semantic === "on" ? "accent" : "warm"}>
        These hold only with <span className="font-mono text-xs">ZB_DIRECTOR_SEMANTIC=on</span>. On this server it is <span className="font-semibold">{data.switches.semantic}</span>
        {data.switches.semantic === "on" ? "." : ": there are no cards, and every typed command runs directly."}
      </BrainNote>
      <BrainSection title={`Typed words that still run directly (${data.typedBound.length})`} data-brain-routing-typed-bound=""
        sub="With the switch on, a write read from typed words is offered as its card and runs only on the artist's press, except these: they run straight from the typed words while the review they are bound to is on screen.">
        <ul className="divide-y divide-line/50">
          {data.typedBound.map(row => (
            <ExceptionRow key={row.kind} data={data} kind={row.kind} on={selected === row.kind} onSelect={() => onSelect(row.kind)}>
              It {row.effect}. <span className="text-muted">Bound to {row.boundTo}.</span>
            </ExceptionRow>
          ))}
        </ul>
      </BrainSection>
      {data.typedPointed.length > 0 && (
        <BrainSection title={`Typed words pointed at a button (${data.typedPointed.length})`} data-brain-routing-typed-pointed=""
          sub="Not an exception: typed words naming these run nothing, on screen or not; the reply points at the proposal's own button, which is the confirmation.">
          <ul className="divide-y divide-line/50">
            {data.typedPointed.map(row => {
              const op = data.operations.find(item => item.kind === row.kind);
              return (
                <ExceptionRow key={row.kind} data={data} kind={row.kind} on={selected === row.kind} onSelect={() => onSelect(row.kind)}>
                  {op ? brainRoutingTypedSentence(op) : `Without ${row.needsBinding}: pointed at its own card; nothing runs. Reply: ${row.reply}`}
                </ExceptionRow>
              );
            })}
          </ul>
        </BrainSection>
      )}
      {gaps.length > 0 && (
        <BrainSection title={`Typed reach gaps (${gaps.length})`} data-brain-routing-typed-gaps=""
          sub="Their owner has a typed parser, but it never returns these kinds, so typed words naming them are not read as them; only a displayed control or a card press sends them.">
          {parsers.map(parser => (
            <div key={parser} className="space-y-1">
              <p className={cn(BRAIN_MONO, "text-muted")}>{parser} ({gaps.find(gap => gap.parser.name === parser)!.parser.module})</p>
              <ul className="divide-y divide-line/50">
                {gaps.filter(gap => gap.parser.name === parser).map(gap => (
                  <ExceptionRow key={gap.kind} data={data} kind={gap.kind} on={selected === gap.kind} onSelect={() => onSelect(gap.kind)}>
                    {BRAIN_ROUTING_TYPED_WORDS.none}.
                  </ExceptionRow>
                ))}
              </ul>
            </div>
          ))}
        </BrainSection>
      )}
    </div>
  );
}

/* ── the right pane ────────────────────────────────────────────────────────────────────────────────────────────── */

function OperationDetail({ op, data }: { op: BrainRoutingOperation; data: DirectorBrainRoutingResponse }) {
  const owner = data.owners.find(row => row.id === op.owner) ?? null;
  const now = brainRoutingNow(op, data);
  const paths = brainRoutingEntryPaths(op, data);
  const proposal = !op.semantic.reachable ? "No semantic proposal: the reading cannot name it."
    : op.semantic.mode === "direct" ? "Direct: no card; it runs on the reading."
    : op.semantic.hasCard ? "Card: the server writes the exact command with its sha; the press rebuilds it from the records and compares the shas."
    : "Card kind without a card adapter: nothing is offered for it.";
  return (
    <>
      <BrainBar as="h3" title={<span className="inline-block first-letter:uppercase">{op.name}</span>}
        sub={<><span className={BRAIN_MONO}>{op.kind}</span> · {brainRoutingWorkflowLabel(brainRoutingWorkflowOf(op))}</>}
        actions={<BrainCopy text={brainRoutingPlainText(op, data)} label="Copy details" size="sm" />} />
      <BrainPaneScroll>
        <div className="min-w-0 space-y-7 px-4 py-4" data-brain-routing-op-detail={op.kind}>
          <div className="flex flex-wrap gap-1.5">
            <StatusWords words={BRAIN_ROUTING_NOW[now]} size="md" />
            <StatusWords words={BRAIN_ROUTING_PATH[brainRoutingPath(op)]} size="md" />
            <StatusWords words={BRAIN_ROUTING_CONFIRM[brainRoutingConfirm(op)]} size="md" />
            {brainRoutingSpends(op) && <StatusWords words={BRAIN_ROUTING_MARKS.spends} size="md" />}
            {op.typed.bound && <StatusWords words={BRAIN_ROUTING_MARKS.exception} size="md" />}
          </div>

          <BrainSection title={data.project ? `In ${data.project.name}, now` : "In a project"}>
            <BrainNote tone={now === "available" ? "good" : now === "unknown" ? "warm" : "muted"} data-brain-routing-availability={now}>{brainRoutingAvailabilityWords(op, data)}</BrainNote>
            <BrainFacts rows={[
              { k: "Prerequisite", v: op.needs ? `The catalogue records that ${op.needs} must be current or shown first.` : "None recorded in the catalogue." },
              data.project && { k: "Reading now", v: BRAIN_ROUTING_READING_WORDS[data.project.reading] },
            ]} />
          </BrainSection>

          <BrainSection title="Execution owner">
            {owner ? <BrainFacts rows={[
              { k: "Owner", v: owner.id, mono: true },
              { k: "Executor", v: owner.executor.name, mono: true },
              { k: "Module", v: owner.executor.module, mono: true },
              { k: "Chosen by", v: owner.dispatch },
              { k: "Family", v: `${op.family}${op.outcomeFamily ? `; outcome family ${op.outcomeFamily}` : ""}` },
            ]} /> : <BrainNote>{op.owner}</BrainNote>}
          </BrainSection>

          <BrainSection title="Arguments and target validation">
            {owner && <ol className="space-y-2">
              {owner.validators.map((row, index) => (
                <li key={`${row.module}:${row.name}`} className="flex min-w-0 gap-2.5">
                  <span className="w-4 shrink-0 text-right text-xs tabular-nums text-muted">{index + 1}</span>
                  <span className="min-w-0"><span className={cn(BRAIN_MONO, "block text-fg")}>{row.name}</span><span className={cn(BRAIN_MONO, "block text-muted")}>{row.module}</span></span>
                </li>
              ))}
            </ol>}
            <p className="text-sm leading-6 text-muted">{owner ? `Its arguments are the fields ${owner.validators[0].name} reads from the command; the catalogue keeps no other argument schema.` : "Its family's parser reads its arguments."}</p>
            {op.semantic.reachable && <p className="text-sm leading-6 text-muted">On a reading, the adapter resolves every target from the records and builds the command through the family&apos;s parser; quoted words must occur in the artist&apos;s own message.</p>}
            {op.semantic.hasCard && <p className="text-sm leading-6 text-muted">On a press, the command is rebuilt from the records now and its sha compared with the card&apos;s.</p>}
            <BrainFacts rows={[{ k: "Example wording", v: op.example ? `“${op.example}”` : "None recorded: a displayed control sends it, or its words need state." }]} />
          </BrainSection>

          <BrainSection title="Execution authority">
            <BrainFacts rows={[
              { k: "Proposal", v: proposal },
              { k: "Typed words", v: brainRoutingTypedSentence(op) },
              op.typed.parsers.length > 0 && { k: "Typed parser", v: op.typed.parsers.map(row => `${row.name} (${row.module})`).join("; "), mono: true },
            ]} />
            <ul className="space-y-1.5 text-sm leading-6 text-fg">
              {brainRoutingConfirmation(op).map(line => <li key={line} className="flex gap-2"><span aria-hidden className="text-muted">·</span><span className="min-w-0">{line}</span></li>)}
            </ul>
            {op.typed.bound && <BrainNote tone="violet">Legacy exception: typed words run it directly, with no card, while bound to {op.typed.bound.boundTo}; it {op.typed.bound.effect}.</BrainNote>}
            <p className="text-xs leading-5 text-muted">The cards and the typed-words rule hold only with <span className="font-mono">ZB_DIRECTOR_SEMANTIC=on</span>; on this server it is {data.switches.semantic}.</p>
          </BrainSection>

          <BrainSection title="Entry paths">
            <ul className="space-y-4">
              {paths.map(path => (
                <li key={path.id} className="min-w-0 space-y-1" data-brain-routing-path-entry={path.id} data-reaches={path.reaches ? "yes" : "no"}>
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-fg">{path.label}</span>
                    <BrainStatus tone={path.reaches ? "good" : "muted"} glyph={path.reaches ? "check" : "slash"}>{path.reaches ? "Reaches it" : "Does not reach it"}</BrainStatus>
                  </p>
                  <p className="break-words text-sm leading-6 text-muted">{path.detail}</p>
                </li>
              ))}
            </ul>
          </BrainSection>

          <BrainSection title="Resource admission">
            <ul className="space-y-1.5 text-sm leading-6 text-fg">
              {brainRoutingAdmission(op).map(line => <li key={line} className="flex gap-2"><span aria-hidden className="text-muted">·</span><span className="min-w-0">{line}</span></li>)}
            </ul>
          </BrainSection>

          {op.semantic.says && <BrainVoiceBlock voice="server" who="What the semantic reading is told" meta="its adapter's line">{op.semantic.says}</BrainVoiceBlock>}
        </div>
      </BrainPaneScroll>
    </>
  );
}

function UnsupportedDetail({ row, data, onGo }: { row: BrainRoutingUnsupported; data: DirectorBrainRoutingResponse; onGo: (kind: string) => void }) {
  return (
    <>
      <BrainBar as="h3" title={row.label} sub={<span className={BRAIN_MONO}>{row.id}</span>} actions={<BrainCopy text={brainRoutingUnsupportedPlainText(row)} label="Copy details" size="sm" />} />
      <BrainPaneScroll>
        <div className="min-w-0 space-y-7 px-4 py-4" data-brain-routing-unsupported-detail={row.id}>
          <div className="flex flex-wrap gap-1.5">
            <StatusWords words={BRAIN_ROUTING_MARKS.unsupported} size="md" />
            <BrainStatus size="md" tone="muted" glyph={row.elsewhere ? "arrow" : "slash"}>{row.elsewhere ? "Elsewhere in the Studio" : "Nowhere in the Studio"}</BrainStatus>
          </div>
          <BrainVoiceBlock voice="server" who="The fixed reply" meta="sent by the route without a model">{row.reply}</BrainVoiceBlock>
          <BrainSection title="Closest operations" sub="The supported operations that reply names.">
            {row.closest.length ? <ul className="space-y-1">
              {row.closest.map(kind => {
                const op = data.operations.find(item => item.kind === kind);
                return (
                  <li key={kind}>
                    <button type="button" onClick={() => onGo(kind)} className="focusable rounded text-left text-sm text-accent underline-offset-2 hover:text-fg hover:underline" data-brain-routing-go={kind}>
                      <span className="inline-block first-letter:uppercase">{op?.name ?? kind}</span>{op ? <span className="text-muted"> · {brainRoutingWorkflowLabel(brainRoutingWorkflowOf(op))}</span> : null}
                    </button>
                  </li>
                );
              })}
            </ul> : <BrainNote>Its reply names no operation.</BrainNote>}
          </BrainSection>
        </div>
      </BrainPaneScroll>
    </>
  );
}

function OwnerDetail({ owner, data, onGo }: { owner: BrainRoutingOwner; data: DirectorBrainRoutingResponse; onGo: (kind: string) => void }) {
  const kinds = data.operations.filter(op => op.owner === owner.id);
  return (
    <>
      <BrainBar as="h3" title={<span className="font-mono">{owner.id}</span>} sub={`${kinds.length} operation${kinds.length === 1 ? "" : "s"}; chosen by ${owner.dispatch}`} />
      <BrainPaneScroll>
        <div className="min-w-0 space-y-7 px-4 py-4" data-brain-routing-owner-detail={owner.id}>
          <BrainFacts rows={[
            { k: "Executor", v: owner.executor.name, mono: true },
            { k: "Module", v: owner.executor.module, mono: true },
            { k: "Validated by", v: owner.validators.map(row => `${row.name} (${row.module})`).join(", then "), mono: true },
            { k: "Typed parser", v: owner.typedParser ? `${owner.typedParser.name} (${owner.typedParser.module})${owner.typedParser.path ? `, ${owner.typedParser.path}` : ""}` : "None", mono: !!owner.typedParser },
          ]} />
          <BrainSection title="Operations it runs">
            <ul className="space-y-1">
              {kinds.map(op => (
                <li key={op.kind}>
                  <button type="button" onClick={() => onGo(op.kind)} className="focusable rounded text-left text-sm text-accent underline-offset-2 hover:text-fg hover:underline" data-brain-routing-owner-op={op.kind}>
                    <span className="inline-block first-letter:uppercase">{op.name}</span><span className="text-muted"> · {brainRoutingWorkflowLabel(brainRoutingWorkflowOf(op))}</span>
                  </button>
                </li>
              ))}
            </ul>
          </BrainSection>
        </div>
      </BrainPaneScroll>
    </>
  );
}
