import "server-only";
import { forensicByteHash, forensicHash } from "./canonical";
import { investigatorReportEscape as e } from "./investigator-report-render";
import type { InvestigatorReportExport } from "./investigator-report-export";

/** Read-only presentation of an existing verified export. Never sealed in its place. */
export const INVESTIGATOR_PRINT_SCHEMA = "forensic-investigator-print/v1" as const;

export function renderInvestigatorPrintPresentation(parent: InvestigatorReportExport): string {
  const { report, record, html } = parent;
  if (report.schema !== "forensic-investigator-report/v1" || report.id !== record.id ||
      report.case.id !== record.caseId || forensicHash(report) !== parent.reportSha256 ||
      forensicByteHash(html) !== parent.htmlSha256 || !/^[a-f0-9]{64}$/.test(record.sha256)) {
    throw Error("Derived print requires the exact verified frozen report and export identities.");
  }
  const bodyAt = html.indexOf("<body>"), bodyEnd = html.lastIndexOf("</body>"), headEnd = html.indexOf("</head>");
  if (bodyAt < 0 || bodyEnd < bodyAt || headEnd < 0 || headEnd > bodyAt) {
    throw Error("Unsupported frozen report HTML presentation.");
  }
  // Every question revision the report represents, including those reached only
  // through a selected finding; distinct revisions of one question stay distinct.
  const questions = report.questions, selectedQuestions = new Set(report.selection.questions.map(q => q.eventId));
  const questionNumber = (eventId: string) => {
    const index = questions.findIndex(q => q.event.id === eventId);
    if (index < 0) throw Error("Derived print finding names a question revision absent from the frozen report.");
    return index + 1;
  };
  const short = (id: string) => id.slice(0, 8);
  const revisions = [...report.findings, ...report.context];
  const currentOf = (entityId: string) => revisions.find(v => v.record.entityId === entityId && v.status === "CURRENT");
  const questionStatus = (s: string) => s === "closed" ? "CLOSED" : s === "open" ? "OPEN · unresolved" : "UNRESOLVED";
  const relation = { supports: "SUPPORTS", contradicts: "CONTRADICTS", context: "CONTEXT" } as const;
  // An incomplete receipt establishes none of these: it is shown as what the analyst
  // cited it as, and the stored relation itself is left untouched.
  const unestablished = {
    supports: ["CITED AS SUPPORT", "not affirmative measurement support"],
    contradicts: ["CITED AS CONTRADICTION", "not established by an incomplete receipt"],
    context: ["CITED AS CONTEXT", "not established by an incomplete receipt"],
  } as const;
  const coverage = (c: (typeof report.findings)[number]["record"]["citations"][number]["coverage"]) =>
    c.kind === "recorded-scope" ? "recorded scope only" : c.kind === "anchor" ? "claims coverage of the anchored location"
      : `claims native frames ${c.ordinals[0]}–${c.ordinals[c.ordinals.length - 1]}`;
  const receiptOf = (id: string) => {
    const row = report.receipts.find(r => r.receipt.id === id);
    if (!row) throw Error("Derived print citation names a receipt absent from the frozen report.");
    return row.receipt;
  };
  // Adverse and incomplete evidence is derived from the frozen records themselves, so
  // it is shown even when no analyst typed it into a limitation.
  const adverse = { contradicting: 0, incomplete: 0, unavailable: report.figureUnavailable.length, historical: 0, unresolved: 0 };
  for (const f of report.findings) {
    if (f.status === "SUPERSEDED") adverse.historical++;
    for (const c of f.record.citations) {
      if (c.relation === "contradicts") adverse.contradicting++;
      if (receiptOf(c.receiptId).completion !== "complete") adverse.incomplete++;
    }
  }
  adverse.unresolved = questions.filter(q => q.record.status !== "closed").length;
  const glance = [[adverse.contradicting, "contradicting citation"], [adverse.incomplete, "incomplete or failed cited receipt"], [adverse.unavailable, "unavailable visual reference"],
    [adverse.historical, "historical (superseded) finding revision"], [adverse.unresolved, "unresolved question"]] as const;
  const citationLine = (c: (typeof report.findings)[number]["record"]["citations"][number]) => {
    const r = receiptOf(c.receiptId), complete = r.completion === "complete";
    const [claimed, caveat] = complete ? [relation[c.relation], ""] : unestablished[c.relation];
    return `<li class="${c.relation === "contradicts" || !complete ? "adverse" : ""}"><strong>${claimed}</strong> · ${e(r.analyzer.id)} v${e(r.analyzer.version)} · receipt ${e(r.completion.toUpperCase())} ${e(short(r.id))} · ${e(coverage(c.coverage))} · findings ${e(c.findingIds.join(", "))}${complete ? "" : ` · <strong>${caveat} (receipt ${e(r.completion)})</strong>`}</li>`;
  };
  const finding = (f: (typeof report.findings)[number], index: number) => {
    const historical = f.status === "SUPERSEDED", current = historical ? currentOf(f.record.entityId) : undefined;
    const label = (name: string) => historical ? `Historical ${name.toLowerCase()} (superseded)` : name;
    const evidence = [...f.record.citations.map(citationLine),
      ...(f.record.citations.length ? [] : [`<li>No instrument measurement cited · human observation only</li>`]),
      ...report.figureUnavailable.filter(x => x.findingEventId === f.event.id).map(x => `<li class="adverse">Visual reference unavailable: ${e(x.reason)}</li>`)];
    return `<article data-finding-event="${e(f.event.id)}"${historical ? ` class="historical"` : ""}><h3>Finding ${index + 1} · answers Q${questionNumber(f.record.question.eventId)} · ${e(report.sources.find(s => s.id === f.record.source.evidenceId)!.originalFilename)} <span>${e(f.record.review.status)} · ${e(f.status)} · revision ${e(short(f.event.id))}</span></h3>`
      + (historical ? `<p class="summary-historical"><strong>HISTORICAL REVISION — not the current conclusion.</strong> ${current?.record.kind === "finding"
        ? `Superseded by ${f.supersededBy.length === 1 && f.supersededBy[0] === current.event.id ? "current revision" : `revision ${e(f.supersededBy.map(short).join(", "))}; current revision`} ${e(short(current.event.id))} (${e(current.record.review.status)}) records: ${e(current.record.observation)}`
        : `Superseded by revision ${e(f.supersededBy.map(short).join(", ") || "unrecorded")}; its current revision is not in this frozen context.`}</p>` : "")
      + `<div class="summary-pair"><p><strong>${label("Observation")}:</strong> ${e(f.record.observation)}</p><p><strong>${label("Interpretation")}:</strong> ${e(f.record.interpretation ?? "UNKNOWN / no analyst interpretation recorded")}</p></div>`
      + `<ul class="summary-evidence">${evidence.join("")}</ul></article>`;
  };
  // Every recorded limitation is retained; exact duplicates share their finding labels.
  const limitations = new Map<string, number[]>();
  for (const value of report.limitations) limitations.set(value, []);
  report.findings.forEach((f, index) => {
    for (const value of f.record.limitations) {
      const owners = limitations.get(value) ?? [];
      owners.push(index + 1);
      limitations.set(value, owners);
    }
  });
  const summary = `<section class="investigator-print-summary" aria-label="Investigator summary">
<header><p class="eyebrow">ZeroBandwidth Forensics · investigator summary</p><h1>${e(report.selection.title)}</h1><p class="summary-case">${e(report.case.title)}</p><p class="summary-identity">Case ${e(report.case.id)}<br>Frozen report ${e(report.id)} · ${e(report.createdAt)} · statuses as frozen at report creation</p><p class="summary-contract">Derived print v1 of the existing sealed report; no new report, analysis or review. The complete frozen report and parent hashes follow.</p>
<p class="summary-glance" aria-label="Evidence status at a glance">${glance.map(([n, what]) => `<span class="${n ? "adverse" : ""}">${n} ${what}${n === 1 ? "" : "s"}</span>`).join(" · ")}</p></header>
<section class="summary-questions"><h2>Questions examined</h2><ul>${questions.map((q, i) => `<li>Q${i + 1} · ${e(q.record.title)} <strong><span class="${q.record.status === "closed" ? "" : "adverse"}">${e(questionStatus(q.record.status))}</span> · ${e(q.status)} revision ${e(short(q.event.id))}${selectedQuestions.has(q.event.id) ? "" : ` · included through ${report.findings.map((f, n) => f.record.question.eventId === q.event.id ? `Finding ${n + 1}` : "").filter(Boolean).join(", ")}`}</strong></li>`).join("")}</ul></section>
<section class="summary-findings"><h2>Analyst observations, interpretations, evidence and review</h2>${report.findings.map(finding).join("")}</section>
<section class="summary-limitations"><h2>Critical uncertainties, coverage and retained failures</h2><ul>${[...limitations].map(([value, owners]) => `<li>${e(value)}${owners.length ? ` <span>(Finding ${owners.join(", ")})</span>` : ""}</li>`).join("")}</ul></section>
<p class="summary-end">End of investigator summary · all questions retain their recorded status. Complete frozen report follows.</p></section>`;
  const binding = `<section class="investigator-print-binding"><h2>Derived presentation and frozen parent</h2><p>${INVESTIGATOR_PRINT_SCHEMA}. This presentation is generated on read and is not the immutable HTML inside the archive. It does not update the frozen report or its historical failures.</p><p>Frozen report JSON SHA-256 ${e(parent.reportSha256)}</p><p>Frozen report HTML SHA-256 ${e(parent.htmlSha256)}</p><p>Preserved archive SHA-256 ${e(record.sha256)} · ${record.byteLength} bytes</p><p>The complete original report body below is retained verbatim, including all findings, figures, limitations, review notes, correction references and technical identities. Independently verify the original archive using its existing trusted verifier.</p></section>`;
  const style = `<style data-presentation="${INVESTIGATOR_PRINT_SCHEMA}">
.investigator-print-summary{font-size:12px;line-height:1.3;color:#162b3a}
.investigator-print-summary h1{font-size:23px;line-height:1.15;margin:6px 0}
.investigator-print-summary h2{font-size:14px;line-height:1.2;margin:12px 0 5px;padding-bottom:3px}
.investigator-print-summary h3{font-size:12px;line-height:1.25;margin:0 0 3px}
.investigator-print-summary h3 span{font-size:11px;font-weight:normal}
.investigator-print-summary p{margin:3px 0}
.investigator-print-summary .eyebrow{margin:0;font-size:10px}
.investigator-print-summary .summary-case{font-weight:bold}
.investigator-print-summary .summary-identity,.investigator-print-summary .summary-contract{font-size:10px}
.investigator-print-summary .summary-questions ul{margin:4px 0;padding-left:0;list-style:none}
.investigator-print-summary .summary-questions li{margin:2px 0}
.investigator-print-summary .summary-questions strong{font-size:10px;font-weight:normal}
.investigator-print-summary .summary-glance{margin:6px 0 0;font-size:11px}
.investigator-print-summary .summary-glance span{white-space:nowrap}
.investigator-print-summary .adverse{color:#8a1c12;font-weight:600}
.investigator-print-summary .summary-question{font-size:11px;color:#3a5060}
.investigator-print-summary .summary-historical{border-left:3px solid #8a1c12;padding-left:6px;font-size:11px}
.investigator-print-summary article.historical{background:#fbf3f1}
.investigator-print-summary .summary-evidence{margin:3px 0 0;padding-left:15px;font-size:10px;line-height:1.25}
.investigator-print-summary .summary-evidence li{margin:1px 0}
.investigator-print-summary article{border-top:1px solid #d7dfe4;padding-top:6px;margin:7px 0;break-inside:avoid}
.summary-pair{display:grid;grid-template-columns:1fr 1fr;gap:14px}
.investigator-print-summary .summary-limitations ul{columns:2;column-gap:20px;margin:5px 0;padding-left:15px;font-size:10px;line-height:1.25}
.investigator-print-summary .summary-limitations li{margin:0 0 4px;break-inside:avoid}
.investigator-print-summary .summary-limitations span{font-size:9px}
.investigator-print-summary .summary-end{font-size:9px;border-top:1px solid #afbdc7;padding-top:5px;margin-top:7px}
.investigator-print-binding{border-top:2px solid #23495d;margin-top:30px;padding-top:12px;font-size:11px}
@media print{
 .investigator-print-summary{font-size:9pt;line-height:1.25}
 .investigator-print-summary h1{font-size:17pt}
 .investigator-print-summary h2{font-size:10.5pt;margin-top:6px}
 .investigator-print-summary article{margin:4px 0;padding-top:4px}
 .investigator-print-summary h3{font-size:9pt}
 .investigator-print-summary h3 span{font-size:8pt}
 .investigator-print-summary .eyebrow,.investigator-print-summary .summary-identity,.investigator-print-summary .summary-contract{font-size:7.5pt}
 .investigator-print-summary .summary-questions strong{font-size:7.5pt}
 .investigator-print-summary .summary-glance,.investigator-print-summary .summary-question,.investigator-print-summary .summary-historical{font-size:8pt}
 .investigator-print-summary .summary-evidence{font-size:7.5pt}
 .investigator-print-summary .summary-limitations ul{font-size:7.5pt;line-height:1.25}
 .investigator-print-summary .summary-limitations span,.investigator-print-summary .summary-end{font-size:7pt}
 .investigator-print-binding{break-before:page;font-size:8pt;margin-top:0}
 .investigator-print-original{break-before:page}
}
</style>`;
  // Preserve every byte of the old body, and leave its renderer/readback contract untouched.
  const head = html.slice(0, headEnd) + style + html.slice(headEnd, bodyAt + "<body>".length);
  return head + summary + binding + `<div class="investigator-print-original">` +
    html.slice(bodyAt + "<body>".length, bodyEnd) + "</div>" + html.slice(bodyEnd);
}
