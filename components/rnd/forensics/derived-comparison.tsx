"use client";
import { useRef, useState } from "react";
import { Select } from "@/components/ui/primitives";
import { displayProxy, receiptDifferences, receiptsForEvidence } from "@/lib/forensics/investigation-map";
import type { AnalystWorkspace } from "./use-analyst-workspace";
import { useKnownLineages } from "./use-known-lineages";
import styles from "./investigation-map.module.css";

const bytes = (n: number) => `${n.toLocaleString()} bytes`;
const shown = (v: unknown) => v === undefined ? "absent" : typeof v === "string" ? (v.length > 90 ? v.slice(0, 89) + "…" : v) : JSON.stringify(v);

/** Two governed display proxies with one zoom and shared scrolling. Only recorded PNG proxies are shown. */
function SideBySide({ caseId, a, b, labels }: { caseId: string; a: { artifact: { id: string } }; b: { artifact: { id: string } }; labels: [string, string] }) {
  const [zoom, setZoom] = useState(1), left = useRef<HTMLDivElement>(null), right = useRef<HTMLDivElement>(null), syncing = useRef(false);
  const sync = (from: HTMLDivElement | null, to: HTMLDivElement | null) => { if (!from || !to || syncing.current) return; syncing.current = true; to.scrollLeft = from.scrollLeft; to.scrollTop = from.scrollTop; requestAnimationFrame(() => { syncing.current = false; }); };
  return <div className={styles.sideBySide}>
    <div className={styles.zoom} role="group" aria-label="Synchronized zoom">{[1, 2, 4].map(z => <button type="button" key={z} aria-pressed={zoom === z} onClick={() => setZoom(z)}>{z === 1 ? "Fit" : `${z}×`}</button>)}<span className={styles.muted}>Governed RGB display proxies from each source's own decode receipt; not the analysis bytes.</span></div>
    <div className={styles.pair}>{([[a, left, right, labels[0]], [b, right, left, labels[1]]] as const).map(([p, own, other, label]) => <figure key={label} className={styles.pane}>
      <figcaption>{label}</figcaption>
      <div ref={own} className={styles.paneScroll} onScroll={() => sync(own.current, other.current)}>
        <img src={`/api/forensics/artifacts/${p.artifact.id}?caseId=${caseId}&display=png`} alt={`${label}, governed display proxy`} style={{ width: `${zoom * 100}%` }} />
      </div></figure>)}</div>
  </div>;
}

export function DerivedComparison({ workspace: w }: { workspace: AnalystWorkspace }) {
  const d = w.detail!;
  const { lineages, error } = useKnownLineages(d.case.id, d.audit.length);
  const current = lineages.filter(l => l.status === "CURRENT");
  const [chosen, setChosen] = useState("");
  const selected = current.find(l => l.event.id === chosen) ?? current.find(l => l.declaration.target.evidenceId === w.evidenceId || l.declaration.source.evidenceId === w.evidenceId) ?? current[0];
  if (error) return <p role="alert" className={styles.note}>Known transformations could not be read: {error}</p>;
  if (!selected) return <section className={styles.comparison}><span className={styles.eyebrow}>ORIGINAL ↔ DERIVED</span><p className={styles.note}>No supplied transformation is recorded in this case. Declare one in Lineage to compare an original with media derived from it.</p></section>;
  const decl = selected.declaration, source = d.evidence.find(e => e.id === decl.source.evidenceId), target = d.evidence.find(e => e.id === decl.target.evidenceId);
  const name = (id: string) => d.evidence.find(e => e.id === id)?.originalFilename ?? id.slice(0, 8);
  const latest = (evidenceId: string) => new Map(receiptsForEvidence(d, evidenceId).filter(r => r.completion === "complete").sort((x, y) => x.sealedAt.localeCompare(y.sealedAt)).map(r => [r.analyzer.id, r]));
  const ra = latest(decl.source.evidenceId), rb = latest(decl.target.evidenceId);
  const shared = [...ra.keys()].filter(k => rb.has(k)).sort(), only = [...new Set([...ra.keys(), ...rb.keys()])].filter(k => !shared.includes(k)).sort();
  const pa = displayProxy(d, decl.source.evidenceId), pb = displayProxy(d, decl.target.evidenceId);
  return <section className={styles.comparison} aria-label="Original and derived comparison">
    <div className={styles.graphHeading}><div><span className={styles.eyebrow}>ORIGINAL ↔ DERIVED</span><h2>{name(decl.source.evidenceId)} → {name(decl.target.evidenceId)}</h2></div>
      <label className={styles.picker}>Supplied transformation<Select aria-label="Choose supplied transformation" size="sm" value={selected.event.id} onChange={e => setChosen(e.target.value)}>{current.map(l => <option key={l.event.id} value={l.event.id}>{name(l.declaration.source.evidenceId)} → {name(l.declaration.target.evidenceId)}{l.declaration.operation ? ` · ${l.declaration.operation.name}` : ""}</option>)}</Select></label></div>
    <dl className={styles.context}>
      <div><dt>Declared operation</dt><dd>{decl.operation ? `${decl.operation.name}${decl.operation.tool ? ` · ${decl.operation.tool}${decl.operation.toolVersion ? ` ${decl.operation.toolVersion}` : ""}` : ""}` : "None declared"}</dd></div>
      <div><dt>Support</dt><dd>{decl.support.replaceAll("_", " ").toLowerCase()}{decl.manifest ? " · supplied manifest bound to both byte identities" : ""}</dd></div>
      <div><dt>Byte relation</dt><dd>{decl.byteIdentity === "SAME_SHA256_AND_LENGTH" ? "Identical bytes" : "Different bytes"}</dd></div>
      <div><dt>Shared origin · executed · authenticity</dt><dd>UNKNOWN · UNKNOWN · UNKNOWN</dd></div>
    </dl>
    {decl.operation?.description && <p className={styles.note}>Supplied description: {decl.operation.description}</p>}
    <table className={styles.grid}><thead><tr><th scope="col"></th><th scope="col">Declared source</th><th scope="col">Declared target</th></tr></thead><tbody>
      <tr><th scope="row">File</th><td><button type="button" className={styles.link} onClick={() => w.chooseEvidence(decl.source.evidenceId)}>{source?.originalFilename}</button></td><td><button type="button" className={styles.link} onClick={() => w.chooseEvidence(decl.target.evidenceId)}>{target?.originalFilename}</button></td></tr>
      <tr><th scope="row">Declared type</th><td>{source?.declaredMime ?? "undeclared"}</td><td>{target?.declaredMime ?? "undeclared"}</td></tr>
      <tr><th scope="row">Size</th><td>{bytes(decl.source.artifact.byteLength)}</td><td>{bytes(decl.target.artifact.byteLength)}</td></tr>
      <tr><th scope="row">SHA-256</th><td><code>{decl.source.artifact.sha256}</code></td><td><code>{decl.target.artifact.sha256}</code></td></tr>
    </tbody></table>
    {pa && pb ? <SideBySide caseId={d.case.id} a={pa} b={pb} labels={[name(decl.source.evidenceId), name(decl.target.evidenceId)]} />
      : <p className={styles.note}>Side-by-side pixels need a recorded display proxy for both sources, from a completed Photo preview (native frames) decode. {pa ? "The target" : pb ? "The source" : "Neither source"} has one. No difference image is computed or shown.</p>}
    <h3 className={styles.subheading}>Recorded instrument results · {shared.length} instruments on both</h3>
    {shared.map(id => { const a = ra.get(id)!, b = rb.get(id)!, diff = receiptDifferences(a, b);
      return <details key={id} className={styles.diff} open={diff.differences.length > 0 && diff.differences.length < 40}>
        <summary><strong>{id}</strong> · {diff.differences.length ? `${diff.differences.length} recorded value${diff.differences.length === 1 ? "" : "s"} differ` : "recorded values identical"} · {diff.identical} findings identical{diff.bounded ? " · comparison bounded" : ""}
          <span className={styles.receiptLinks}><button type="button" className={styles.link} onClick={e => { e.preventDefault(); w.openReceipt(a.id); }}>source receipt {a.id.slice(0, 8)}</button><button type="button" className={styles.link} onClick={e => { e.preventDefault(); w.openReceipt(b.id); }}>target receipt {b.id.slice(0, 8)}</button></span></summary>
        {diff.differences.length > 0 && <table className={styles.grid}><thead><tr><th scope="col">Finding · path</th><th scope="col">Source</th><th scope="col">Target</th></tr></thead>
          <tbody>{diff.differences.slice(0, 60).map((x, i) => <tr key={i}><th scope="row"><code>{x.name}{x.path ? ` · ${x.path}` : ""}</code></th><td>{shown(x.a)}</td><td>{shown(x.b)}</td></tr>)}</tbody></table>}
        {diff.differences.length > 60 && <p className={styles.note}>{diff.differences.length - 60} further differences are in the two receipts.</p>}
      </details>; })}
    {only.length > 0 && <p className={styles.note}>Recorded for only one side: {only.join(", ")}. Run the same instrument on the other source to compare it.</p>}
    <p className={styles.note}>Differences are equality of recorded values only. They do not establish that the declared operation was performed, or anything about authenticity.</p>
  </section>;
}
