/**
 * A COPYABLE DIAGNOSTIC REPORT OF ONE TURN (Director Brain, 2026-11-30). Pure and client-safe. Built only from what the
 * page already read: the trace, its stored detail and the architecture sequence. Its privacy boundary is stated in the
 * report itself: without `withWords` it carries no artist or model words (labels are the server's own); with them it adds
 * the artist's message and the delivered reply, and only when the turn's words may be shown at all (a production turn in
 * a project). Nothing is uploaded: the page copies it to the clipboard.
 */
import { brainArchNode, type BrainArchTransition, type BrainArchVisit } from "./brain-architecture";
import type { DirectorTraceFinding, DirectorTurnTrace } from "./turn-trace";
import type { DirectorBrainDetail } from "./turn-trace-view";

export function brainDiagnosticReport(input: {
  readonly trace: DirectorTurnTrace;
  readonly detail: DirectorBrainDetail | null;
  readonly sequence: readonly BrainArchVisit[];
  readonly transitions: readonly BrainArchTransition[];
  readonly findings: readonly DirectorTraceFinding[];
  readonly withWords: boolean;
}): string {
  const { trace, detail } = input;
  const words = input.withWords && !!detail && !detail.messages.omitted;
  const semantic = detail?.semantic ?? null;
  const lines = [
    `Director Brain diagnostic report: turn ${trace.id}`,
    words ? "PRIVACY: includes the artist's message and the delivered reply (a production turn)." : "PRIVACY: no artist or model words; labels are the server's own.",
    `State ${trace.state} · origin ${trace.origin} · surface ${trace.surface} · capture ${trace.capture.source} (${trace.capture.events} events, ${trace.capture.dropped} dropped)`,
    `Started ${trace.startedAt}${trace.durationMs !== null ? ` · ${Math.round(trace.durationMs)} ms` : ""} · build ${trace.build?.servedRevision ?? "unknown"} (${trace.build?.slot ?? "no slot"})`,
    `Branch ${trace.summary.branch} · path ${trace.summary.path ?? "—"} · model ${trace.summary.model ?? "none"} (invoked ${trace.summary.modelInvoked ?? "unknown"}) · delivered ${trace.summary.delivered ?? "unknown"} · removed ${trace.summary.removed}`,
    "",
    "Sequence (a step is a run of consecutive events on one subsystem; repeated visits kept):",
    ...input.sequence.map(visit => `  ${visit.step}. ${brainArchNode(visit.node).title} — events #${visit.firstSeq + 1}${visit.lastSeq !== visit.firstSeq ? `–#${visit.lastSeq + 1}` : ""} (${visit.basis}${visit.t !== null ? `, ${Math.round(visit.t)} ms` : ""})`),
    "",
    "Transitions (observed = consecutive live events; derived = stored order; unmodelled = no static edge):",
    ...input.transitions.map(row => `  ${brainArchNode(row.from).title} → ${brainArchNode(row.to).title}: ${row.kind}${row.modelled ? "" : ", not in the static map"} at step${row.steps.length === 1 ? "" : "s"} ${row.steps.join(", ")}`),
    "",
    "Events:",
    ...trace.events.map(event => `  #${event.seq + 1} ${event.t !== null ? `${Math.round(event.t)} ms ` : ""}[${event.basis}] ${event.kind} ${event.status} — ${event.label}${event.rule ? ` (rule: ${event.rule})` : ""} · ${event.owner}`),
    "",
    "Findings:",
    ...(input.findings.length ? input.findings.map(row => `  [${row.severity}] ${row.title}: ${row.detail}`) : ["  none"]),
  ];
  if (semantic) {
    lines.push("", "Semantic record:",
      `  reading ${semantic.interpretedBy ?? "none"} by ${semantic.model ?? "—"}; operation ${semantic.operation ?? "—"}${semantic.studioKind ? ` / ${semantic.studioKind}` : ""}; decision ${semantic.decision ?? "—"}${semantic.withheld ? `; withheld ${semantic.withheld}` : ""}`,
      ...semantic.acts.map(act => `  act ${act.act}${act.about ? ` about ${act.about}` : ""}${words && act.words ? `: ${act.words}` : ""}`),
      /* The decision's checks quote the request's words, so they travel with the words, never in a no-words report. */
      ...(words ? (semantic.checks ?? []).map(check => `  check: ${check}`) : []),
      `  card ${semantic.card ? `${semantic.card.kind} ${semantic.card.commandSha} (${semantic.card.source})` : "none"}; press ${semantic.press ? `${semantic.press.at} ${semantic.press.commandSha}` : "none"}`);
  }
  if (words && detail) lines.push("", "Artist:", detail.messages.user?.text ?? "(none)", "", "Delivered reply:", detail.messages.assistant?.text ?? "(none)");
  return lines.join("\n");
}
