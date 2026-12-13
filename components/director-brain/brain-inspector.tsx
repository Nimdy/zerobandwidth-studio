"use client";
import { useRef } from "react";
import { cn } from "@/lib/utils";
import { Badge, Button, PANEL_2, PanelTitle, Panel, SectionLabel, WELL } from "@/components/ui/primitives";
import { BrainConversation } from "@/components/director-brain/brain-conversation";
import { BrainStateMark } from "@/components/director-brain/brain-map";
import { BrainSemanticView } from "@/components/director-brain/brain-semantic-view";
import {
  DIRECTOR_TRACE_LABEL_MAX, DIRECTOR_TRACE_MAX_KEYS, DIRECTOR_TRACE_MAX_REFS, DIRECTOR_TRACE_MAX_STRING, DIRECTOR_TRACE_RULE_MAX, directorTraceNode,
  type DirectorTraceEvent, type DirectorTraceFinding, type DirectorTraceNodeId, type DirectorTraceNodeState, type DirectorTraceRef, type DirectorTurnTrace,
} from "@/lib/director/turn-trace";
import {
  BRAIN_BASIS_WORDS, BRAIN_NODE_STATES, BRAIN_STATUS_WORDS, BRAIN_TONE_TEXT, brainChecks, brainGroupTitle, brainLedger, brainMs, brainNeighbours, brainPortions,
  brainErrorKind, brainModelRoles, brainReadAccount, brainRefsByOrigin, brainRouteWords, brainStatusState, brainValue,
  type BrainOrigin, type DirectorBrainCurrent, type DirectorBrainDetail,
} from "@/lib/director/turn-trace-view";

/**
 * THE INSPECTOR: four views of the selected turn, all from its stored events.
 *   - Inspect: the selected event in plain words first (what happened, who is responsible and by which rule, what it
 *     used, what it produced, what came next), then its technical record behind a disclosure: owner module, rule,
 *     refs with ids, versions and shas, every data key, its basis and count. With no event, the selected node; with
 *     neither, the turn.
 *   - Evidence: requested vs proposed vs approved vs executed; historical vs current (the current read only on an
 *     explicit press); who stands behind each piece of evidence; what was read and what was not; which part of the
 *     reply the server wrote and which the model wrote; and that a trace shows what ran, never that it is qualified.
 *   - Checks: the checks that ran and their outcomes, and the findings the trace establishes, as symptoms.
 *   - Conversation: the artist's words and the reply as the chat shows them, and the Room Pass behind its own click.
 */

export type BrainInspectorTab = "inspect" | "semantic" | "evidence" | "checks" | "conversation";
const TABS: readonly { readonly id: BrainInspectorTab; readonly label: string }[] = [
  { id: "inspect", label: "Inspect" }, { id: "semantic", label: "Semantic" }, { id: "evidence", label: "Evidence" }, { id: "checks", label: "Checks" }, { id: "conversation", label: "Conversation" },
];
/* No hidden text (Director Brain, 2026-11-30): a value the trace cut at its capture bound says so; the full value, where it
   was kept, is in the turn's stored record (Semantic and Conversation tabs), never implied by the shortened one. */
const CAPTURE_CUT = (value: unknown) => typeof value === "string" && value.length >= DIRECTOR_TRACE_MAX_STRING && value.endsWith("…");
const REF_CUT = (value: string | undefined, bound: number) => typeof value === "string" && value.length >= bound && value.endsWith("…");
/** What KIND of fact an awareness field holds (`DirectorAwarenessStanding`), fixed per field. Never freshness. */
const BRAIN_AWARENESS_KIND_WORDS: Readonly<Record<string, string>> = {
  intent: "intent (the artist's request)", proposal: "proposal", decision: "decision", history: "history", state: "recorded state",
  live: "live state", declared: "declared", unverified: "unverified",
};
const ORIGIN_WORDS: Readonly<Record<BrainOrigin, { readonly title: string; readonly about: string }>> = {
  human: { title: "The artist's", about: "Decisions and words the artist made." },
  system: { title: "The studio's", about: "Recorded state and execution the studio's owners wrote." },
  model: { title: "A model's", about: "Suggestions a model wrote. They support no acceptance or execution claim." },
  other: { title: "Other origins", about: "Synthetic or shadow records." },
};

function RefLine({ item: row }: { item: DirectorTraceRef }) {
  return (
    <li className="min-w-0 text-sm">
      <span className="text-fg">{row.label ?? row.kind}</span>
      {row.standing && <Badge tone={row.standing === "current" ? "good" : row.standing === "unread" || row.standing === "missing" || row.standing === "conflicting" ? "warm" : "muted"} className="ml-1.5">{row.standing}</Badge>}
      {row.origin && <Badge tone={row.origin === "human" ? "accent" : row.origin === "model" ? "warm" : "muted"} className="ml-1">{row.origin}</Badge>}
      <span className="block break-all font-mono text-xs text-muted">{row.kind}:{row.id}{row.version != null ? ` v${row.version}` : ""}{row.sha ? ` · sha ${row.sha}` : ""}</span>
      {(REF_CUT(row.id, 160) || REF_CUT(row.label, 120)) && <span className="block text-xs text-warm">(this record&apos;s {REF_CUT(row.id, 160) ? "id" : "label"} was cut at the trace&apos;s capture bound; the record itself is unchanged)</span>}
    </li>
  );
}
function SeqButton({ seq, onSelect }: { seq: number; onSelect: (seq: number) => void }) {
  return <Button size="xs" variant="chip" onClick={() => onSelect(seq)} aria-label={`Select event ${seq + 1}`}>{`#${seq + 1}`}</Button>;
}
function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return <><dt className="text-muted">{label}</dt><dd className="min-w-0 break-words text-fg">{children}</dd></>;
}

/**
 * WHY A CLAIM WAS KEPT OR REMOVED (r8): a `claims.verdict` event's own recorded fields, in the order the checker decided them:
 * the rule and reason that produced the verdict, the standing the words asserted and the version they named, the record it
 * resolved to, what the claim ledger the check was given holds for that record (and whether it was read), the result, and
 * what happened to the words. All of it is what the checker recorded; nothing here is inferred, and no words of the reply are
 * shown (the sentence is a key and a length).
 */
export function ClaimVerdict({ event, compact = false }: { event: DirectorTraceEvent; compact?: boolean }) {
  const d = event.data ?? {};
  const text = (value: unknown) => value === null || value === undefined || value === "" ? "—" : Array.isArray(value) ? value.join(", ") : String(value);
  const result = d.result === "supported" || d.result === "unresolved" ? d.result : "unsupported";
  /* r9: every subject the verdict compared, each with the owner read and how it was had; an r8 trace carries only the first. */
  const at = (list: unknown, index: number) => Array.isArray(list) ? list[index] : undefined;
  const entries: { readonly owner: unknown; readonly ref: unknown; readonly read: unknown; readonly holds: unknown }[] = Array.isArray(d.evidenceRefs)
    ? d.evidenceRefs.map((ref, index) => ({ ref, owner: at(d.evidenceOwners, index), read: at(d.evidenceReads, index), holds: at(d.evidenceHoldsAll, index) }))
    : [{ owner: null, ref: d.resolvedTo, read: d.evidenceRead, holds: d.evidenceHolds }];
  const omitted = typeof d.evidenceOmitted === "number" ? d.evidenceOmitted : 0;
  return (
    <dl className={cn("grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm", compact && "mt-1 text-xs")} data-brain-verdict={result}>
      <Row label="Result"><Badge tone={result === "supported" ? "good" : result === "unresolved" ? "muted" : "warm"}>{result === "unresolved" ? "unresolved: an interpretation the records cannot settle" : result}</Badge> <span className="text-muted">{text(d.claimKind)} claim · {text(d.treatment)}</span></Row>
      <Row label="Rule"><span className="break-words font-mono text-xs">{text(d.rule)}</span> <span className="text-muted">({text(d.reason)})</span></Row>
      <Row label="Asserted">{d.asserted ? `${text(d.asserted)}${d.version !== null && d.version !== undefined ? `, version ${text(d.version)}` : ""}` : <span className="text-muted">No standing read by this rule.</span>}</Row>
      <Row label={entries.length + omitted > 1 ? "Compared with" : "Resolved to"}>
        <ul className="space-y-0.5" data-brain-verdict-evidence={entries.length + omitted}>
          {entries.map((row, index) => (
            <li key={index} className="min-w-0">
              <span className="font-mono text-xs">{text(row.ref)}</span>
              {typeof row.owner === "string" && <span className="text-muted"> · {row.owner}</span>}{" "}
              <Badge tone={row.read === "read" || row.read === "none" ? "muted" : "warm"}>{row.read === "none" ? "rule only" : text(row.read)}</Badge>
              <span className="block break-words">{text(row.holds)}</span>
            </li>
          ))}
          {omitted > 0 && <li className="text-muted">{`${omitted} more subject${omitted === 1 ? "" : "s"} compared, not detailed (the trace's limit)`}</li>}
        </ul>
      </Row>
      {!compact && <Row label="Sentence"><span className="text-muted">key <span className="font-mono text-xs">{text(d.sentenceKey)}</span>, {text(d.sentenceChars)} characters (the words stay in the Room Pass)</span></Row>}
    </dl>
  );
}
/** How many of a check's verdicts the trace details: the check records them all, the trace details at most twelve. */
function VerdictCount({ event }: { event: DirectorTraceEvent }) {
  const d = event.data ?? {};
  if (typeof d.verdicts !== "number" || d.verdicts === 0) return null;
  const detailed = typeof d.verdictsDetailed === "number" ? d.verdictsDetailed : d.verdicts, omitted = typeof d.verdictsOmitted === "number" ? d.verdictsOmitted : 0;
  return <p className="pl-8 text-xs text-muted" data-brain-verdict-count={`${detailed}/${d.verdicts}`}>{`${detailed} of ${d.verdicts} verdict${d.verdicts === 1 ? "" : "s"} detailed below${omitted ? `; ${omitted} not detailed (the trace's limit), so this list is not every verdict` : ""}.`}</p>;
}

function EventView({ trace, event, onSelectEvent }: { trace: DirectorTurnTrace; event: DirectorTraceEvent; onSelectEvent: (seq: number) => void }) {
  const node = directorTraceNode(event.node), state = brainStatusState(event.status), meta = BRAIN_NODE_STATES[state];
  const { previous, next } = brainNeighbours(trace, event.seq);
  const data = Object.entries(event.data ?? {});
  return (
    <div className="space-y-3" data-brain-inspect="event">
      <div className="flex items-start gap-2">
        <BrainStateMark state={event.status === "info" ? "idle" : state} size={26} />
        <div className="min-w-0">
          <SectionLabel>{brainGroupTitle(node.group)} · {node.title} · event {event.seq + 1} of {trace.events.length}</SectionLabel>
          <p className="mt-0.5 text-sm leading-snug text-fg">{event.label}</p>
          <p className={cn("mt-0.5 text-sm", event.status === "info" ? "text-muted" : BRAIN_TONE_TEXT[meta.tone])}>{event.status === "info" ? "A note: read or noted, no verdict." : `It ${BRAIN_STATUS_WORDS[event.status]}.`}</p>
        </div>
      </div>
      <dl className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-sm">
        <Row label="Responsible"><span className="break-all font-mono text-xs">{event.owner}</span></Row>
        <Row label="Rule">{event.rule ? event.rule : <span className="text-muted">No rule recorded.</span>}</Row>
        <Row label="Used">{event.refs?.length ? <ul className="space-y-1">{event.refs.map((ref, index) => <RefLine key={index} item={ref} />)}</ul> : <span className="text-muted">No records cited by this event.</span>}</Row>
        <Row label="Produced">{data.length ? (
          <ul className="grid gap-0.5">{data.map(([key, value]) => (
            <li key={key} className="whitespace-pre-wrap break-words"><span className="text-muted">{key}:</span> {brainValue(value)}
              {(CAPTURE_CUT(value) || (Array.isArray(value) && value.some(CAPTURE_CUT))) && <span className="ml-1 text-xs text-warm">(cut at the trace&apos;s {DIRECTOR_TRACE_MAX_STRING}-character capture bound; the stored record keeps the full value where one was stored)</span>}
            </li>))}
          </ul>) : <span className="text-muted">No data recorded.</span>}</Row>
        {event.uncaptured && <Row label="Not captured"><span className="text-warm" data-brain-uncaptured="">{[
          event.uncaptured.keys ? `${event.uncaptured.keys} more data value${event.uncaptured.keys === 1 ? "" : "s"} (past the ${DIRECTOR_TRACE_MAX_KEYS}-key bound, or not a plain value)` : null,
          event.uncaptured.refs ? `${event.uncaptured.refs} more cited record${event.uncaptured.refs === 1 ? "" : "s"} (past the ${DIRECTOR_TRACE_MAX_REFS}-record bound)` : null,
          event.uncaptured.label ? `the end of the label (past ${DIRECTOR_TRACE_LABEL_MAX} characters)` : null,
          event.uncaptured.rule ? `the end of the rule (past ${DIRECTOR_TRACE_RULE_MAX} characters)` : null,
        ].filter(Boolean).join("; ")}. The capture never stored these; nothing here stands in for them.</span></Row>}
        <Row label="When">{event.t === null ? <span className="text-muted">No live time: {event.basis === "recorded" ? "read off the stored message" : "not captured"}.</span> : `${brainMs(event.t)} into the turn${event.durationMs != null ? `, taking ${brainMs(event.durationMs)}` : ""}`}</Row>
        <Row label="Basis"><Badge tone={event.basis === "observed" ? "good" : event.basis === "recorded" ? "accent" : "muted"}>{event.basis}</Badge> <span className="text-muted">{BRAIN_BASIS_WORDS[event.basis]}</span></Row>
        <Row label="Next">{next ? <button type="button" onClick={() => onSelectEvent(next.seq)} className="focusable text-left text-accent underline decoration-accent/40 underline-offset-2">#{next.seq + 1} {directorTraceNode(next.node).title}: {next.label}</button> : <span className="text-muted">The last event of the turn.</span>}</Row>
        {previous && <Row label="Before"><button type="button" onClick={() => onSelectEvent(previous.seq)} className="focusable text-left text-muted underline underline-offset-2 hover:text-fg">#{previous.seq + 1} {directorTraceNode(previous.node).title}</button></Row>}
      </dl>
      {event.kind === "claims.verdict" && (
        <section aria-label="Why this claim was kept or removed" className={cn(PANEL_2, "px-3 py-2")}>
          <SectionLabel as="h3">The checker's verdict</SectionLabel>
          <div className="mt-1.5"><ClaimVerdict event={event} /></div>
        </section>
      )}
      <details className={cn(PANEL_2, "group")}>
        <summary className="focusable flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-sm font-semibold text-fg [&::-webkit-details-marker]:hidden">
          Technical record <span aria-hidden className="text-muted transition-transform group-open:rotate-180 motion-reduce:transition-none">▾</span>
        </summary>
        <div className="space-y-2 border-t border-line px-3 py-2 text-sm">
          <dl className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 gap-y-1">
            <Row label="Kind"><span className="font-mono text-xs">{event.kind}</span></Row>
            <Row label="Status"><span className="font-mono text-xs">{event.status}</span></Row>
            <Row label="Sequence"><span className="font-mono text-xs">{event.seq}</span></Row>
            <Row label="At"><span className="font-mono text-xs">{event.at}</span></Row>
            <Row label="t / duration"><span className="font-mono text-xs">{event.t ?? "null"} / {event.durationMs ?? "—"}</span></Row>
            <Row label="Owner"><span className="break-all font-mono text-xs">{event.owner}</span></Row>
            <Row label="Node owners"><span className="break-all font-mono text-xs">{node.owners.join(", ")}</span></Row>
            {event.count && event.count > 1 ? <Row label="Count">Noted {event.count} times in this turn</Row> : null}
            <Row label="Rule"><span className="break-words font-mono text-xs">{event.rule ?? "null"}</span></Row>
          </dl>
          {event.refs?.length ? (
            <div>
              <SectionLabel>Refs</SectionLabel>
              <ul className="mt-1 space-y-0.5">
                {event.refs.map((ref, index) => <li key={index} className="break-all font-mono text-xs text-fg/90">{ref.kind} · {ref.id}{ref.version != null ? ` · v${ref.version}` : ""}{ref.sha ? ` · ${ref.sha}` : ""}{ref.standing ? ` · ${ref.standing}` : ""}{ref.origin ? ` · ${ref.origin}` : ""}{ref.label ? ` · ${ref.label}` : ""}</li>)}
              </ul>
            </div>
          ) : null}
          {data.length ? (
            <div>
              <SectionLabel>Data</SectionLabel>
              <dl className={cn(WELL, "mt-1 grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)] gap-x-3 gap-y-0.5 p-2 font-mono text-xs")}>
                {data.map(([key, value]) => <Row key={key} label={key}>{brainValue(value)}</Row>)}
              </dl>
            </div>
          ) : null}
        </div>
      </details>
    </div>
  );
}

function NodeView({ trace, node, state, untilSeq, onSelectEvent }: { trace: DirectorTurnTrace; node: DirectorTraceNodeId; state: DirectorTraceNodeState; untilSeq: number | null; onSelectEvent: (seq: number) => void }) {
  const spec = directorTraceNode(node), meta = BRAIN_NODE_STATES[state];
  const events = trace.events.filter(event => event.node === node).sort((a, b) => a.seq - b.seq);
  return (
    <div className="space-y-3" data-brain-inspect="node">
      <div className="flex items-start gap-2">
        <BrainStateMark state={state} size={26} />
        <div className="min-w-0">
          <SectionLabel>{brainGroupTitle(spec.group)}</SectionLabel>
          <PanelTitle as="h3">{spec.title}</PanelTitle>
          <p className="mt-0.5 text-sm text-muted">{spec.about}</p>
          <p className={cn("mt-1 text-sm", BRAIN_TONE_TEXT[meta.tone])}>{meta.label}: {meta.words}</p>
        </div>
      </div>
      <p className="break-all font-mono text-xs text-muted">{spec.owners.join(" · ")}</p>
      {events.length ? (
        <ol className="space-y-1">
          {events.map(event => (
            <li key={event.seq}>
              <button type="button" onClick={() => onSelectEvent(event.seq)} className={cn("focusable flex w-full items-start gap-2 rounded-md px-2 py-1 text-left text-sm hover:bg-panel-2/60", untilSeq !== null && event.seq > untilSeq && "opacity-40")}>
                <span className="shrink-0 font-mono text-xs text-muted">#{event.seq + 1}</span>
                <span className="min-w-0 text-fg">{event.label}</span>
              </button>
            </li>
          ))}
        </ol>
      ) : <p className="text-sm text-muted">{state === "not-captured" ? "Only a live capture could have seen this part, and this turn has none. Nothing is filled in." : "No event reached this part in this turn."}</p>}
    </div>
  );
}

function TurnView({ trace }: { trace: DirectorTurnTrace }) {
  const s = trace.summary;
  return (
    <div className="space-y-2" data-brain-inspect="turn">
      <p className="text-sm text-muted">Select an event in a step of the sequence (Inspect) to read what it did. The turn as a whole:</p>
      <dl className="grid grid-cols-[7rem_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
        <Row label="Branch">{s.branch}{s.path ? ` · path ${s.path}` : ""}</Row>
        <Row label="Route">{brainRouteWords(trace)}</Row>
        <Row label="Answered from">{s.answeredFrom ?? (s.modelInvoked ? "model (no records answer)" : "not recorded")}</Row>
        <Row label="Models">{(() => { const roles = brainModelRoles(trace);
          return roles.length ? <ul className="space-y-0.5" data-brain-model-roles="">{roles.map(row => <li key={row.role}>{row.role}: {row.model ?? "model not recorded"} · {row.outcome}</li>)}</ul>
            : s.model ? `${s.model}${s.modelInvoked === null ? "" : s.modelInvoked ? " · invoked" : " · not invoked"}` : "none: a records or command path"; })()}</Row>
        <Row label="Delivered">{s.delivered === null ? "unknown" : s.delivered ? "yes" : "no"}{s.withheldBy.length ? ` · withheld by ${s.withheldBy.join(", ")}` : ""}{s.removed ? ` · ${s.removed} sentences removed` : ""}</Row>
        <Row label="Changed records">{s.changed === null ? "not recorded" : s.changed ? "yes" : "no"}</Row>
        {s.httpStatus !== null && <Row label="HTTP">{s.httpStatus}</Row>}
        {s.error && (brainErrorKind(trace) === "refusal"
          ? <Row label="Refusal"><span className="text-warm" data-brain-error="refusal">{s.error}</span></Row>
          : <Row label="Error"><span className="text-danger" data-brain-error="error">{s.error}</span></Row>)}
        <Row label="Duration">{brainMs(trace.durationMs)}</Row>
        <Row label="Build">{trace.build ? `${trace.build.servedRevision ?? "?"}${trace.build.slot ? ` · ${trace.build.slot}` : ""}` : "not recorded"}</Row>
        <Row label="Capture">{trace.capture.source === "live" ? `live · ${trace.capture.events} events${trace.capture.dropped ? ` · ${trace.capture.dropped} dropped` : ""}${trace.capture.deduped ? ` · ${trace.capture.deduped} repeats folded` : ""}${trace.capture.overheadMs != null ? ` · recorder ${brainMs(trace.capture.overheadMs)}` : ""}` : "from the stored messages only"}</Row>
        <Row label="Trace id"><span className="break-all font-mono text-xs">{trace.id}</span></Row>
      </dl>
    </div>
  );
}

function EvidenceView({ trace, detail, states, current, currentState, onCheckCurrent, onSelectEvent }: {
  trace: DirectorTurnTrace; detail: DirectorBrainDetail | null; states: Readonly<Record<DirectorTraceNodeId, DirectorTraceNodeState>>;
  current: DirectorBrainCurrent | null; currentState: "idle" | "loading" | "error"; onCheckCurrent: () => void; onSelectEvent: (seq: number) => void;
}) {
  const ledger = brainLedger(trace), origins = brainRefsByOrigin(trace), read = brainReadAccount(trace, states), portions = brainPortions(trace);
  const awareness = detail?.awareness ?? null;
  return (
    <div className="space-y-4" data-brain-evidence="">
      <Panel level={2} tone="warm" className="px-3 py-2 text-sm text-fg/90" data-brain-qualification="">
        A trace shows what ran in this turn. It is not evidence that the Director is qualified or that its answer was right.
      </Panel>

      <section aria-label="Requested, proposed, approved, executed">
        <SectionLabel as="h3">Requested → proposed → approved → executed</SectionLabel>
        <ol className="mt-1.5 space-y-1.5">
          {ledger.map(step => (
            <li key={step.id} className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 text-sm" data-brain-ledger={step.id} data-count={step.events.length}>
              <span className={step.events.length ? "text-fg" : "text-muted"}>{step.title}</span>
              <span className="min-w-0">{step.events.length ? step.events.map(event => (
                <button key={event.seq} type="button" onClick={() => onSelectEvent(event.seq)} className="focusable block text-left text-fg/90 underline decoration-line-strong underline-offset-2 hover:text-fg">#{event.seq + 1} {event.label}</button>
              )) : <span className="text-muted">{step.none}</span>}</span>
            </li>
          ))}
        </ol>
      </section>

      <section aria-label="Historical and current">
        <SectionLabel as="h3">Then and now</SectionLabel>
        {awareness ? (
          <div className="mt-1.5 space-y-1 text-sm">
            <p>At the turn: records <span className="break-all font-mono text-xs">{awareness.stateSourceSha ?? "not recorded"}</span>{awareness.observedAt ? `, observed ${awareness.observedAt}` : ""}.</p>
            {awareness.changedSince.length ? <p className="text-warm">{`Changed since, by the owners that hold them: ${awareness.changedSince.join(", ")}.`}</p> : <p className="text-muted">No input recorded by reference has changed at its owner.</p>}
            <details className="group" data-brain-awareness-fields={awareness.fields.length}>
              <summary className="focusable cursor-pointer list-none text-accent [&::-webkit-details-marker]:hidden">{`What the snapshot read: ${awareness.fields.length} fields, each with its kind and sources`} <span aria-hidden className="inline-block transition-transform group-open:rotate-180 motion-reduce:transition-none">▾</span></summary>
              {/* A field's kind (intent, proposal, decision, history, state, live, declared, unverified) is WHAT it holds, fixed
                  per field; it says nothing about freshness. What changed since is only changedSince and the current read. */}
              <ul className="mt-1.5 space-y-1.5 border-l border-line pl-2">
                {awareness.fields.map(field => (
                  <li key={field.name} data-brain-awareness-field={field.name}>
                    <span className="text-fg">{field.name}</span> <span className="text-muted">{`· kind: ${BRAIN_AWARENESS_KIND_WORDS[field.standing] ?? field.standing}`}</span>
                    {field.sources.length ? (
                      <ul className="mt-0.5 space-y-0.5">
                        {field.sources.map((source, index) => <li key={index} className="break-all font-mono text-xs text-muted">{`${source.owner}${source.version !== null ? ` · v${source.version}` : ""}${source.sha ? ` · sha ${source.sha}` : ""}`}</li>)}
                      </ul>
                    ) : <span className="block text-xs text-muted">no sources recorded</span>}
                  </li>
                ))}
              </ul>
            </details>
          </div>
        ) : <p className="mt-1.5 text-sm text-muted">{trace.capture.source === "live" || trace.events.some(event => event.kind === "awareness.bound") ? "No stored awareness snapshot is readable for this turn." : "This turn bound no awareness snapshot."}</p>}
        {trace.projectId && detail && (
          <div className="mt-2 space-y-1">
            <Button size="xs" variant="subtle" onClick={onCheckCurrent} disabled={currentState === "loading"}>{currentState === "loading" ? "Reading the current records…" : current ? "Read the current records again" : "Compare with the current records"}</Button>
            <p className="text-xs text-muted">A read of the project's current conversation; it changes nothing and runs nothing.</p>
            {currentState === "error" && <p role="alert" className="text-sm text-warm">The current records could not be read.</p>}
            {current && (
              <dl className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-sm" data-brain-current={current.changed === null ? "unknown" : current.changed ? "changed" : "same"}>
                <Row label="At the turn"><span className="break-all font-mono text-xs">{current.turnStateSourceSha ?? "not recorded"}</span></Row>
                <Row label={`Now`}><span className="break-all font-mono text-xs">{current.stateSourceSha ?? "could not be read"}</span> <span className="text-muted">read {current.readAt}</span></Row>
                <Row label="Verdict">{current.changed === null ? <span className="text-muted">Cannot tell: one side recorded no identity.</span> : current.changed ? <span className="text-warm">The records have changed since this turn.</span> : <span className="text-good">The records are as this turn read them.</span>}</Row>
              </dl>
            )}
          </div>
        )}
      </section>

      <section aria-label="Whose evidence">
        <SectionLabel as="h3">Artist decisions and suggestions</SectionLabel>
        {(["human", "system", "model", "other"] as const).every(origin => !origins[origin].length)
          ? <p className="mt-1.5 text-sm text-muted">No cited evidence in this turn carries an origin.</p>
          : (["human", "system", "model", "other"] as const).filter(origin => origins[origin].length).map(origin => (
            <div key={origin} className="mt-1.5" data-brain-origin={origin}>
              <p className="text-sm text-fg">{ORIGIN_WORDS[origin].title} <span className="text-muted">— {ORIGIN_WORDS[origin].about}</span></p>
              <ul className="mt-1 space-y-1 border-l border-line pl-2">{origins[origin].map((row, index) => <RefLine key={index} item={row.ref} />)}</ul>
            </div>
          ))}
      </section>

      <section aria-label="What was read and what was not">
        <SectionLabel as="h3">Read, and not read</SectionLabel>
        <dl className="mt-1.5 grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
          <Row label="Asked">{read.asked.join(", ") || <span className="text-muted">no records question recorded</span>}</Row>
          <Row label="Answered">{read.answered.join(", ") || <span className="text-muted">—</span>}</Row>
          {read.unread.length > 0 && <Row label="Not read"><span className="text-warm">{read.unread.join(", ")}</span></Row>}
          {read.declined && <Row label="Declined">{read.declined}</Row>}
          {read.unreadAspects.length > 0 && <Row label="Evidence unread"><span className="text-warm">{read.unreadAspects.join(", ")}</span></Row>}
          {read.awarenessUnread.length > 0 && <Row label="Awareness unread"><span className="text-warm">{read.awarenessUnread.join(", ")}</span></Row>}
          <Row label="Context left out">{read.sectionsOmitted ? <span className="text-warm">{read.sectionsOmitted} section{read.sectionsOmitted === 1 ? "" : "s"} cut or left out{read.omittedIds ? `: ${read.omittedIds}` : ""}</span> : <span className="text-muted">none recorded</span>}</Row>
          {read.sections.length > 0 && <Row label="Sections"><span className="font-mono text-xs">{read.sections.join(" · ")}</span></Row>}
          <Row label="Not captured">{read.notCaptured.length ? <span className="text-warm">{read.notCaptured.map(id => directorTraceNode(id).title).join(", ")}</span> : <span className="text-muted">nothing</span>}</Row>
        </dl>
      </section>

      <section aria-label="Who wrote the reply">
        <SectionLabel as="h3">Server-written and model-written</SectionLabel>
        {portions.seq === null ? <p className="mt-1.5 text-sm text-muted">No delivery was recorded for this turn.</p> : (
          <dl className="mt-1.5 grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm" data-brain-portions={portions.portions.join("|")}>
            <Row label="Delivered">{portions.delivered === null ? "unknown" : portions.delivered ? "yes" : <span className="text-warm">no</span>}</Row>
            <Row label="Portions">{portions.portions.length ? portions.portions.join(" + ") : "not recorded"}</Row>
            <Row label="Lead written by">{portions.leadWriter ?? <span className="text-muted">no server lead</span>}</Row>
            <Row label="Removed">{portions.removed ? `${portions.removed} model sentence${portions.removed === 1 ? "" : "s"}` : "none"}</Row>
          </dl>
        )}
      </section>
    </div>
  );
}

function ChecksView({ trace, findings, onSelectEvent }: { trace: DirectorTurnTrace; findings: readonly DirectorTraceFinding[]; onSelectEvent: (seq: number) => void }) {
  const checks = brainChecks(trace);
  return (
    <div className="space-y-4" data-brain-checks="">
      <section aria-label="Checks that ran">
        <SectionLabel as="h3">Checks that ran</SectionLabel>
        {checks.length ? (
          <ol className="mt-1.5 space-y-0.5">
            {checks.map(event => {
              const state = brainStatusState(event.status);
              return (
                <li key={event.seq}>
                  <button type="button" onClick={() => onSelectEvent(event.seq)} className="focusable flex w-full items-start gap-2 rounded-md px-1.5 py-1 text-left hover:bg-panel-2/60" data-brain-check={event.kind}>
                    <BrainStateMark state={event.status === "info" ? "idle" : state} size={18} />
                    <span className="min-w-0 text-sm">
                      <span className="font-mono text-xs text-muted">{event.kind}</span>{" "}
                      <span className={event.status === "info" ? "text-muted" : BRAIN_TONE_TEXT[BRAIN_NODE_STATES[state].tone]}>{BRAIN_STATUS_WORDS[event.status]}</span>
                      <span className="block text-fg/90">{event.label}</span>
                    </span>
                  </button>
                  {event.kind === "claims.verdict" && <div className="pl-8"><ClaimVerdict event={event} compact /></div>}
                  {event.kind === "claims.checked" && <VerdictCount event={event} />}
                </li>
              );
            })}
          </ol>
        ) : <p className="mt-1.5 text-sm text-muted">No claim, freshness, binding, route, model or outcome check was recorded in this turn.</p>}
      </section>
      <section aria-label="Findings">
        <SectionLabel as="h3">Findings</SectionLabel>
        <p className="mt-0.5 text-xs text-muted">Symptoms the recorded events establish, each with the events it rests on. They are not causes.</p>
        {findings.length ? (
          <ul className="mt-1.5 space-y-2">
            {findings.map((finding, index) => (
              <li key={`${finding.kind}-${index}`}>
                <Panel level={2} tone={finding.severity === "error" ? "danger" : finding.severity === "warn" ? "warm" : "default"} className="px-3 py-2" data-brain-finding={finding.kind}>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={finding.severity === "error" ? "danger" : finding.severity === "warn" ? "warm" : "muted"}>{finding.severity}</Badge>
                    <span className="text-sm font-semibold text-fg">{finding.title}</span>
                  </div>
                  <p className="mt-1 text-sm text-fg/90">{finding.detail}</p>
                  {finding.seqs.length > 0 && <div className="mt-1.5 flex flex-wrap items-center gap-1"><span className="text-xs text-muted">Rests on</span>{finding.seqs.map(seq => <SeqButton key={seq} seq={seq} onSelect={onSelectEvent} />)}</div>}
                </Panel>
              </li>
            ))}
          </ul>
        ) : <p className="mt-1.5 text-sm text-muted">The recorded events establish no finding.</p>}
      </section>
    </div>
  );
}

function ConversationView({ detail }: { detail: DirectorBrainDetail | null }) {
  const roomPass = detail?.roomPass ?? null;
  return (
    <div className="space-y-5">
      <BrainConversation detail={detail} model={detail?.trace.summary.model ?? null} />
      <div className="space-y-1">
        <SectionLabel>Model calls</SectionLabel>
        {roomPass ? (
          <>
            <a href={roomPass.href} target="_blank" rel="noopener noreferrer" className="focusable text-sm text-accent underline decoration-accent/40 underline-offset-2">Model calls (Room Pass)</a>
            <p className="text-xs text-muted">Opens the Room Pass reader, with its own disclosure. Nothing here fetches the raw calls.</p>
          </>
        ) : <p className="text-sm text-muted">No Room Pass is recorded for this turn.</p>}
      </div>
    </div>
  );
}

export function BrainInspector({ trace, detail, findings, states, selectedSeq, selectedNode, untilSeq, tab, onTab, onSelectEvent, current, currentState, onCheckCurrent }: {
  trace: DirectorTurnTrace;
  detail: DirectorBrainDetail | null;
  findings: readonly DirectorTraceFinding[];
  states: Readonly<Record<DirectorTraceNodeId, DirectorTraceNodeState>>;
  selectedSeq: number | null;
  selectedNode: DirectorTraceNodeId | null;
  untilSeq: number | null;
  tab: BrainInspectorTab;
  onTab: (tab: BrainInspectorTab) => void;
  onSelectEvent: (seq: number) => void;
  current: DirectorBrainCurrent | null;
  currentState: "idle" | "loading" | "error";
  onCheckCurrent: () => void;
}) {
  const refs = useRef(new Map<BrainInspectorTab, HTMLButtonElement>());
  const event = selectedSeq === null ? null : trace.events.find(row => row.seq === selectedSeq) ?? null;
  const onKey = (id: BrainInspectorTab, keyEvent: React.KeyboardEvent) => {
    const index = TABS.findIndex(row => row.id === id);
    const next = keyEvent.key === "ArrowRight" ? TABS[(index + 1) % TABS.length] : keyEvent.key === "ArrowLeft" ? TABS[(index + TABS.length - 1) % TABS.length]
      : keyEvent.key === "Home" ? TABS[0] : keyEvent.key === "End" ? TABS[TABS.length - 1] : null;
    if (!next) return;
    keyEvent.preventDefault();
    onTab(next.id);
    refs.current.get(next.id)?.focus();
  };
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div role="tablist" aria-label="Inspector views" className="flex flex-wrap border-b border-line/70 px-2">
        {TABS.map(row => (
          <button key={row.id} type="button" role="tab" id={`brain-tab-${row.id}`} aria-selected={tab === row.id} aria-controls={`brain-panel-${row.id}`} tabIndex={tab === row.id ? 0 : -1}
            ref={(element) => { if (element) refs.current.set(row.id, element); else refs.current.delete(row.id); }}
            onClick={() => onTab(row.id)} onKeyDown={(keyEvent) => onKey(row.id, keyEvent)}
            className={cn("focusable -mb-px shrink-0 border-b-2 px-2 py-2 text-sm font-semibold transition-colors", tab === row.id ? "border-accent text-fg" : "border-transparent text-muted hover:text-fg")}>
            {row.label}{row.id === "checks" && findings.length ? <span className="ml-1 tabular-nums text-muted">{findings.length}</span> : null}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`brain-panel-${tab}`} aria-labelledby={`brain-tab-${tab}`} className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 [scrollbar-gutter:stable]">
        {tab === "inspect" && (event ? <EventView trace={trace} event={event} onSelectEvent={onSelectEvent} />
          : selectedNode ? <NodeView trace={trace} node={selectedNode} state={states[selectedNode]} untilSeq={untilSeq} onSelectEvent={onSelectEvent} />
          : <TurnView trace={trace} />)}
        {tab === "semantic" && <BrainSemanticView detail={detail} />}
        {tab === "evidence" && <EvidenceView trace={trace} detail={detail} states={states} current={current} currentState={currentState} onCheckCurrent={onCheckCurrent} onSelectEvent={onSelectEvent} />}
        {tab === "checks" && <ChecksView trace={trace} findings={findings} onSelectEvent={onSelectEvent} />}
        {tab === "conversation" && <ConversationView detail={detail} />}
      </div>
    </div>
  );
}
