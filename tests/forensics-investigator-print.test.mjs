import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import { forensicByteHash } from "@/lib/forensics/canonical";
import { listCaseAudit, getCaseDetail, createForensicCase } from "@/lib/forensics/store";
import { forensicRoots } from "@/lib/forensics/storage";
import { createInvestigatorReportExport, readInvestigatorReportExport } from "@/lib/forensics/investigator-report-export";
import { readCaseReportExport } from "@/lib/forensics/case-report-export";
import { renderInvestigatorPrintPresentation, INVESTIGATOR_PRINT_SCHEMA } from "@/lib/forensics/investigator-report-print";
import { investigatorReportEscape } from "@/lib/forensics/investigator-report-render";
import * as route from "@/app/api/forensics/cases/[id]/investigator-reports/route";
import { investigatorReportFixture, investigatorAdverseReportFixture } from "./fixtures/investigator-report.mjs";

const context = id => ({ params: Promise.resolve({ id }) });
const archive = id => path.join(forensicRoots().exports, id + ".tar");

test("derived print GET preserves the exact parent and historical archive/readers, reproduces full summary statements, and writes nothing", async () => {
  const f = await investigatorReportFixture(), parent = await createInvestigatorReportExport(f.c.id, f.selection);
  const before = getCaseDetail(f.c.id), audit = listCaseAudit(f.c.id), frozen = structuredClone(parent);
  const oldBytes = await fs.readFile(archive(f.legacy.record.id)), parentBytes = await fs.readFile(archive(parent.record.id));
  const derived = renderInvestigatorPrintPresentation(parent), marker = '<div class="investigator-print-original">';
  const summary = derived.slice(derived.indexOf('<section class="investigator-print-summary"'), derived.indexOf('<section class="investigator-print-binding"'));
  for (const value of [parent.report.case.id, parent.report.id, ...parent.report.questions.map(q => q.record.title),
    ...parent.report.findings.flatMap(finding => [finding.record.observation, finding.record.interpretation, finding.record.review.status, ...finding.record.limitations]), ...parent.report.limitations]) {
    assert.ok(summary.includes(investigatorReportEscape(value)), `Missing complete summary content: ${value}`);
  }
  assert.ok(summary.includes("Human observation &lt;script&gt;unsafe&lt;/script&gt;"));
  assert.equal(summary.includes("<script>"), false);
  const oldBody = parent.html.slice(parent.html.indexOf("<body>") + 6, parent.html.lastIndexOf("</body>"));
  assert.equal(derived.slice(derived.indexOf(marker) + marker.length, derived.lastIndexOf("</div></body>")), oldBody);
  const base = `http://localhost/reports?exportId=${parent.record.id}`;
  const response = await route.GET(new Request(base + "&format=print-v1"), context(f.c.id));
  assert.equal(response.status, 200);
  assert.equal(await response.text(), derived);
  assert.equal(response.headers.get("x-forensics-presentation"), INVESTIGATOR_PRINT_SCHEMA);
  assert.equal(response.headers.get("x-forensics-parent-report-sha256"), parent.reportSha256);
  assert.equal(response.headers.get("x-forensics-parent-html-sha256"), parent.htmlSha256);
  assert.equal(response.headers.get("x-forensics-parent-archive-sha256"), parent.record.sha256);
  assert.equal(response.headers.get("x-content-sha256"), forensicByteHash(derived));
  assert.match(response.headers.get("content-security-policy"), /default-src 'none'.*sandbox/);
  assert.match(response.headers.get("content-disposition"), /-derived-print-v1\.html/);
  const original = await route.GET(new Request(base + "&format=html"), context(f.c.id));
  assert.equal(await original.text(), parent.html);
  assert.equal(original.headers.has("x-forensics-presentation"), false);
  assert.deepEqual(parent, frozen);
  assert.deepEqual(getCaseDetail(f.c.id), before);
  assert.deepEqual(listCaseAudit(f.c.id), audit);
  assert.deepEqual(await fs.readFile(archive(parent.record.id)), parentBytes);
  assert.deepEqual(await fs.readFile(archive(f.legacy.record.id)), oldBytes);
  assert.deepEqual(await readInvestigatorReportExport(parent.record.id, f.c.id), parent);
  assert.equal((await readCaseReportExport(f.legacy.record.id, f.c.id)).html, f.legacy.html);
});

test("derived print rejects substituted frozen identities and wrong-case/query routes rather than creating or resealing a report", async () => {
  const f = await investigatorReportFixture(), parent = await createInvestigatorReportExport(f.c.id, f.selection);
  for (const mutate of [x => x.report.findings[0].record.observation = "Substituted", x => x.reportSha256 = "f".repeat(64),
    x => x.html += "unrecorded", x => x.htmlSha256 = "f".repeat(64), x => x.record.caseId = crypto.randomUUID(),
    x => x.record.id = crypto.randomUUID(), x => x.record.sha256 = "not-an-archive-hash"]) {
    const changed = structuredClone(parent); mutate(changed);
    assert.throws(() => renderInvestigatorPrintPresentation(changed), /exact verified frozen/);
  }
  const other = createForensicCase({ title: "Wrong derived print case" }), audit = listCaseAudit(f.c.id);
  const base = `http://localhost/reports?exportId=${parent.record.id}&format=print-v1`;
  assert.equal((await route.GET(new Request(base), context(other.id))).status, 404);
  for (const url of [base + "&format=html", base + "&path=/tmp/evidence", "http://localhost/reports?format=print-v1"]) {
    assert.ok((await route.GET(new Request(url), context(f.c.id))).status >= 400);
  }
  assert.deepEqual(listCaseAudit(f.c.id), audit);
});

const summaryOf = html => html.slice(html.indexOf('<section class="investigator-print-summary"'), html.indexOf('<section class="investigator-print-binding"'));
const flat = text => text.replace(/<[^>]+>/g, "").replace(/\s+/g, " ");

test("page one derives contradicting, incomplete, missing-visual, indirect-question and historical facts the analyst never typed", async () => {
  const f = await investigatorAdverseReportFixture(), parent = await createInvestigatorReportExport(f.c.id, f.selection);
  assert.deepEqual(parent.report.findings.flatMap(x => x.record.limitations), [], "no analyst-typed limitation names these facts");
  const derived = renderInvestigatorPrintPresentation(parent), summary = summaryOf(derived), text = flat(summary);
  // At a glance, from the frozen records themselves.
  for (const fact of ["1 contradicting citation", "1 incomplete or failed cited receipt", "1 unavailable visual reference", "1 historical (superseded) finding revision", "2 unresolved questions"])
    assert.ok(text.includes(fact), `glance: ${fact}`);
  // Both question revisions, including the one reached only through Finding 2, and each finding names its question.
  assert.match(text, /Q1 · Selected question: what does the boxed region show\? UNRESOLVED · CURRENT revision/);
  assert.match(text, /Q2 · Indirect question reached only through Finding 2 UNRESOLVED · CURRENT revision [0-9a-f]{8} · included through Finding 2/);
  assert.match(text, /Finding 1 · answers Q1 · owned-photo\.jpg/);
  assert.match(text, /Finding 2 · answers Q2 · owned-photo\.jpg/);
  assert.equal((summary.match(/<span class="adverse">UNRESOLVED<\/span>/g) ?? []).length, 2, "each unresolved question is flagged where it is listed");
  // A contradicting citation is labelled as such with its analyzer, completion and coverage claim.
  assert.match(text, /CONTRADICTS · container v1 · receipt COMPLETE [0-9a-f]{8} · recorded scope only · findings container-contrary-declaration/);
  // A partial receipt cited as support never reads as affirmative measurement support.
  assert.match(text, /CITED AS SUPPORT · container v1 · receipt PARTIAL [0-9a-f]{8} · recorded scope only · findings container-partial-sample · not affirmative measurement support \(receipt partial\)/);
  assert.equal(/SUPPORTS · container v1 · receipt PARTIAL/.test(text), false);
  // The unavailable visual reason is shown even though no limitation mentions it.
  const unavailable = parent.report.figureUnavailable.find(x => x.findingEventId === f.f2.event.id);
  assert.ok(unavailable && summary.includes(investigatorReportEscape(unavailable.reason)));
  // The selected superseded revision is historical, never the current conclusion, and shows its correction.
  assert.match(text, /HISTORICAL REVISION — not the current conclusion\. Superseded by current revision [0-9a-f]{8} \(reviewed\) records: Corrected current wording of Finding 1\.(?!\.)/);
  assert.ok(text.includes("Historical observation (superseded): Original wording later corrected by the analyst."));
  assert.equal(text.includes("Observation: Original wording"), false, "superseded wording is not labelled as the current observation");
  // The frozen parent and its archive are unchanged and still verify.
  const marker = '<div class="investigator-print-original">', body = parent.html.slice(parent.html.indexOf("<body>") + 6, parent.html.lastIndexOf("</body>"));
  assert.equal(derived.slice(derived.indexOf(marker) + marker.length, derived.lastIndexOf("</div></body>")), body);
  assert.deepEqual(await readInvestigatorReportExport(parent.record.id, f.c.id), parent);
});

test("an incomplete receipt cited as contradiction or context is shown as cited, never as an established relation, and its stored relation is unchanged", async () => {
  for (const [completion, relation, cited, established] of [["failed", "contradicts", "CITED AS CONTRADICTION", "CONTRADICTS"],
    ["partial", "contradicts", "CITED AS CONTRADICTION", "CONTRADICTS"], ["failed", "context", "CITED AS CONTEXT", "CONTEXT"]]) {
    const f = await investigatorAdverseReportFixture({ incompleteCompletion: completion, incompleteRelation: relation });
    const parent = await createInvestigatorReportExport(f.c.id, f.selection), text = flat(summaryOf(renderInvestigatorPrintPresentation(parent)));
    assert.match(text, new RegExp(`${cited} · container v1 · receipt ${completion.toUpperCase()} [0-9a-f]{8} · recorded scope only · findings container-${completion}-sample · not established by an incomplete receipt \\(receipt ${completion}\\)`));
    assert.equal(new RegExp(`(?<!CITED AS )${established} · container v1 · receipt ${completion.toUpperCase()}`).test(text), false, `${completion} ${relation} reads as established`);
    assert.equal(text.includes("not affirmative measurement support"), false, "the support caveat is not borrowed for another relation");
    // The stored relation and the sealed report's own wording are untouched.
    assert.equal(parent.report.findings.find(x => x.event.id === f.f2.event.id).record.citations[0].relation, relation);
    assert.ok(parent.html.includes(`${relation} · container v1 · ${completion}`));
    assert.deepEqual(await readInvestigatorReportExport(parent.record.id, f.c.id), parent);
  }
});
