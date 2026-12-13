import test from "node:test";
import assert from "node:assert/strict";
import { canonicalForensicJson } from "@/lib/forensics/canonical";
import { buildCaseReport } from "@/lib/forensics/case-report-server";
import { renderCaseReport } from "@/lib/forensics/case-report-render";
import { caseReportFixture,FIXED_REPORT_ID,FIXED_REPORT_AT } from "./fixtures/case-report.mjs";

test("F14-B readable HTML is deterministic, ordered, printable and escapes hostile user text as inert data",async()=>{
  const hostile='</pre><script>alert("x")</script><img src="https://invalid.invalid/x" onerror="bad()">&\'text';
  const f=await caseReportFixture({title:hostile,note:hostile}),report=await buildCaseReport(f.caseRecord.id,f.selection,{id:FIXED_REPORT_ID,createdAt:FIXED_REPORT_AT});
  const html=renderCaseReport(report),again=renderCaseReport(report,canonicalForensicJson(report));assert.equal(html,again);
  assert.ok(html.includes('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;'));assert.ok(html.includes("&amp;&#39;text"));assert.doesNotMatch(html,/<script|<img|<iframe|<a\s|<form/i);
  assert.ok(html.includes('@media print'));assert.ok(html.includes('default-src \'none\''));
  assert.ok(html.indexOf('observation · Recorded exact-description')<html.indexOf('measurement · Recorded selected-count'));
  assert.ok(html.includes('Method: owned-report-contract-fixture/v1'));assert.ok(html.includes('Unit: count'));assert.ok(html.includes('1e-7'));assert.ok(html.includes('😀'));
  assert.ok(html.includes('Recorded scope / actual measurement coverage'));assert.ok(html.includes('Exact original requested specification'));assert.ok(html.includes('whole-source coverage: UNKNOWN'));
  for(const context of ['Capture time UNKNOWN','No physical reference cohort','Unqualified hypothetical cause'])assert.ok(html.includes(context));
  assert.ok(html.includes('Selected analyst notes — separate from measurements'));assert.ok(html.includes('Selected supplied lineage — separate from measurements'));
  assert.throws(()=>renderCaseReport(report,canonicalForensicJson(report)+" "),/exact canonical/);
});
test("F14-B failed receipt execution is visible and no absent measured values are fabricated",async()=>{
  const f=await caseReportFixture({completion:"failed"}),report=await buildCaseReport(f.caseRecord.id,f.selection,{id:FIXED_REPORT_ID,createdAt:FIXED_REPORT_AT}),html=renderCaseReport(report);
  assert.ok(html.includes('fixture-case-report · failed'));assert.ok(html.includes('No finding selected. A failed or partial receipt does not supply fabricated values.'));
  assert.ok(html.includes('<details open><summary>Exact sealed receipt, execution and failure state</summary>'));assert.ok(html.includes('owned-controlled-refusal'));assert.ok(html.includes('No measured values available'));
  assert.doesNotMatch(html,/Recorded selected-count/);
});
