"use client";
import { projectFileSummary, type FileSummaryFact, type FileSummaryRecord } from "@/lib/forensics/file-summary-projection";
import type { AnalystWorkspace } from "./use-analyst-workspace";
import { ExactDetails } from "./analyst-primitives";
import { suggestedTools, toolGuidance } from "./analyst-tools";
import styles from "./file-summary.module.css";

function profileGroup(fact: FileSummaryFact): string {
  if (fact.basis === "credential") return "Recorded Content Credentials observations";
  if (fact.label.startsWith("Embedded")) return "Embedded metadata declarations";
  if (fact.label.startsWith("Stream ")) return "Recorded media streams";
  if (fact.basis === "declaration") return "Duration, rate and format declarations";
  return "Format and native properties";
}

/** Equivalent recorded values share references, never a latest-value winner.
 * Coverage stays grouped by receipt so different windows cannot be spliced. */
function fileProfile(records: FileSummaryRecord[]) {
  type Field = { label: string; basis: FileSummaryFact["basis"]; values: Map<string, FileSummaryRecord["receipt"][]> };
  const groups = new Map<string, Map<string, Field>>();
  for (const row of records) for (const fact of row.facts) {
    if (fact.basis === "coverage" || fact.basis === "unknown") continue;
    const category = profileGroup(fact), fields = groups.get(category) ?? new Map<string, Field>();
    const key = fact.basis + ":" + fact.label, field = fields.get(key) ?? { label: fact.label, basis: fact.basis, values: new Map<string, FileSummaryRecord["receipt"][]>() };
    const refs = field.values.get(fact.value) ?? [];
    if (!refs.some(r => r.id === row.receipt.id)) refs.push(row.receipt);
    field.values.set(fact.value, refs); fields.set(key, field); groups.set(category, fields);
  }
  return [...groups].map(([label, fields]) => ({ label, fields: [...fields.values()] }));
}

function coverageOverview(facts: FileSummaryFact[]): string {
  const preferred = ["Selected native frame count", "Recorded start decoded ordinal", "Retained native frame count; selected frames only", "Inspected sample frames", "Inspected start sample", "Selected native sample frames per channel", "Recorded start sample", "Provisional FFprobe frame observations; not native identities", "Native measurements", "Initial packet sample count; not a frame count"];
  const rows = preferred.flatMap(label => facts.filter(f => f.basis === "coverage" && f.label === label)).slice(0, 2);
  return rows.length ? rows.map(f => `${f.label}: ${f.value}`).join(" · ") : "Recorded selected scope";
}

export function FileSummary({ workspace: w }: { workspace: AnalystWorkspace }) {
  const summary = w.detail && projectFileSummary(w.detail, w.evidenceId);
  if (!summary) return null;
  const { evidence, records } = summary;
  const tools = suggestedTools(evidence, w.tools, w.detail);
  const profile = fileProfile(records);
  const title = (r: FileSummaryRecord["receipt"]) => w.tools.find(t => t.analyzerIds?.includes(r.analyzer.id))?.label ?? r.analyzer.id;
  const reference = (r: FileSummaryRecord["receipt"], field: string) => <button type="button" key={r.id} className={styles.profileReference} onClick={() => w.openReceipt(r.id)} aria-label={`View source receipt ${r.id} for ${field}`}>{title(r)} · {r.id.slice(0, 8)} ↗</button>;
  return <section className={styles.summary} aria-label="What is this file?">
    <div className={styles.heading}><div><span className={styles.eyebrow}>SELECTED SOURCE</span><h2>What is this file?</h2></div><span className={styles.readOnly}>Recorded findings only</span></div>
    <div className={styles.source}><h3>{evidence.originalFilename}</h3><dl><div><dt>Upload-declared MIME</dt><dd>{evidence.declaredMime ?? "Not supplied"}</dd></div><div><dt>Preserved source size</dt><dd>{evidence.original.byteLength.toLocaleString()} bytes</dd></div></dl><p>Filename and MIME are upload declarations. They do not establish encoded format or native support.</p><details><summary>Exact preserved source identity</summary><dl><div><dt>Case</dt><dd>{evidence.caseId}</dd></div><div><dt>Evidence</dt><dd>{evidence.id}</dd></div><div><dt>Original artifact</dt><dd>{evidence.original.id}</dd></div><div><dt>SHA-256</dt><dd>{evidence.original.sha256}</dd></div></dl></details></div>
    {!records.length && <p className={styles.notice}>No source-bound sealed inspection is recorded. Recorded format, streams and coverage are not available in this summary. Nothing has been run by opening it.</p>}
    <section className={styles.profile} aria-label="File overview"><h3>File overview</h3>
      {profile.map(group => <div key={group.label} className={styles.profileGroup}><h4>{group.label}</h4><dl className={styles.facts}>{group.fields.map(field => <div key={field.basis + field.label}><dt>{field.label}{field.basis === "declaration" && <span> · DECLARED / UNTRUSTED</span>}</dt><dd>{[...field.values].map(([value, refs]) => <div key={value} className={styles.profileValue}><span>{value}</span><span className={styles.profileRefs}>{refs.map(r => reference(r, field.label))}</span></div>)}{field.values.size > 1 && <small>Different recorded values are retained separately; inspect their scopes.</small>}</dd></div>)}</dl></div>)}
      <p className={styles.notice}><strong>Content Credentials: {summary.credentialStatus}.</strong> A missing examination or manifest is no evidence of AI generation, alteration or authenticity. Credential trust and capture time are separate questions.</p>
      {records.some(r => r.facts.some(f => f.basis === "coverage")) && <div className={styles.profileGroup}><h4>Recorded analysis coverage</h4>{records.filter(r => r.facts.some(f => f.basis === "coverage")).map(row => <details key={row.receipt.id} className={styles.coverage}><summary>{title(row.receipt)} · {coverageOverview(row.facts)} · {row.receipt.id.slice(0, 8)}</summary><dl className={styles.facts}>{row.facts.filter(f => f.basis === "coverage").map((f, i) => <div key={i}><dt>{f.label}</dt><dd>{f.value}</dd></div>)}</dl>{reference(row.receipt, "inspection coverage")}</details>)}</div>}
      {records.filter(row => row.receipt.completion !== "complete" || !row.supported).map(row => <p key={row.receipt.id} className={styles.notice}>Recorded inspection: {row.receipt.completion}{!row.supported ? " · unsupported summary revision" : ""}. No successful profile facts are inferred. {reference(row.receipt, "recorded inspection status")}</p>)}
      <p className={styles.notice}><strong>What remains uninspected or unavailable:</strong> whole-source verification, authenticity, cause, device attribution and independently verified capture time remain UNKNOWN. An overview is not bounded native inspection. Partial inspection never verifies the whole recording. Missing profile fields may exist in retained reports; open their receipts.</p>
    </section>
    <details className={styles.supporting} aria-label="Supporting inspection records"><summary>Supporting receipts, exact scopes & limitations · {records.length} recorded inspections</summary>
    <div className={styles.records}>{records.map(({ receipt: r, facts, supported }) => <article key={r.id} className={styles.record}>
      <div className={styles.recordHeading}><h3>{r.analyzer.id} v{r.analyzer.version}</h3><span>{r.completion}</span><button type="button" onClick={() => w.openReceipt(r.id)} aria-label={`Open receipt ${r.id}`}>Open receipt {r.id.slice(0, 8)} →</button></div>
      {r.completion !== "complete" ? <p className={styles.notice}>This recorded inspection is {r.completion}. Its retained evidence remains available; it supplies no successful file-summary facts.</p> : !supported ? <p className={styles.notice}>This receipt revision has no supported summary projection. Open its original recorded observations.</p> : facts.length ? <dl className={styles.facts}>{facts.filter(f => f.basis !== "unknown").map((f, i) => <div key={`${f.findingId}-${i}`}><dt>{f.label}{f.basis === "declaration" && <span> · DECLARED / UNTRUSTED</span>}{f.basis === "coverage" && <span> · COVERAGE</span>}</dt><dd>{f.value}</dd></div>)}</dl> : <p className={styles.notice}>Technical fields are not surfaced in this receipt's findings. Open the full receipt and retained reports; missing summary fields do not mean they were never measured.</p>}
      {facts.some(f => f.basis === "unknown") && <details className={styles.unknown}><summary>Recorded UNKNOWN · {facts.filter(f => f.basis === "unknown").length}</summary><ul>{facts.filter(f => f.basis === "unknown").map(f => <li key={f.findingId}>{f.label}: UNKNOWN</li>)}</ul></details>}
      <details className={styles.references}><summary>Receipt, recorded coverage & limitations</summary><dl><div><dt>Receipt</dt><dd>{r.id}</dd></div><div><dt>Seal SHA-256</dt><dd>{r.receiptSha256}</dd></div><div><dt>Source artifact SHA-256</dt><dd>{r.inputs[0].sha256}</dd></div></dl><p>Values stay with their exact receipt; another receipt may record a different observation. Whole-source verification is UNKNOWN.</p>{r.limitations.map((text, i) => <p key={i}>{text}</p>)}{facts.map((f, i) => f.limitations.length > 0 && <p key={i}>{f.findingId}: {f.limitations.join(" ")}</p>)}<ExactDetails label="Frozen specification reference and finding scopes" value={{ experimentId: r.experimentId, specSha256: r.specSha256, findingScopes: r.findings.filter(f => facts.some(row => row.findingId === f.id)).map(f => ({ findingId: f.id, method: f.method, scope: f.scope })) }} /></details>
    </article>)}</div></details>
    <p className={styles.notice}>This summary covers selected public findings, not every retained report field. Open the linked receipt for full recorded detail. Container duration/frame counts and embedded camera/time values are declarations. Native carrier depth differs from encoded depth; neither proves sensor precision. Authenticity, cause, device attribution and independently verified capture time remain UNKNOWN. Partial inspection never verifies the whole recording.</p>
    {tools.length > 0 && <div className={styles.tools} aria-label="Relevant source instruments"><h3>Relevant instruments · upload-declaration hints</h3>{tools.map(t => { const g = toolGuidance(t, evidence, w.analyzers, w.detail); return <div key={t.id}><button type="button" onClick={() => { w.chooseTool(t.id); w.setTab("analyze"); }}>Use {t.label}</button><p>{g.runtime}. {g.eligibility} {g.science}</p></div>; })}<p className={styles.notice}>A successful historical inspection does not grant future eligibility. Selecting a tool creates no experiment or job.</p></div>}
  </section>;
}
