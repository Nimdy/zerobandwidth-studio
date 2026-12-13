"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Select } from "@/components/ui/primitives";
import { WORKSPACE_STAGES, WORKSPACE_VIEWS, stageOf, type WorkspaceView } from "@/lib/forensics/workspace-stages";
import { mediaKind } from "@/lib/forensics/investigation-map";
import type { AnalystWorkspace } from "./use-analyst-workspace";
import { filterCases, formatBytes, formatTime } from "./analyst-tools";
import { ForensicIcon, kindIcon, type ForensicIconName } from "./forensic-icons";
import styles from "./workspace-chrome.module.css";

type Props = { workspace: AnalystWorkspace };
const quiet = (promise: Promise<unknown>) => promise.catch(() => undefined);
const VIEW_ICONS: Record<WorkspaceView, ForensicIconName> = { overview: "overview", evidence: "evidence", analyze: "analyze", coverage: "coverage", compare: "compare", findings: "findings", lineage: "lineage", reports: "reports", history: "history" };

/** The investigation header: which investigation, its state, what it holds, and the actions that start work.
 * Opening the case browser, the evidence rail or the inspector is navigation and never writes. */
export function InvestigationHeader({ workspace: w, browserOpen, onToggleBrowser }: Props & { browserOpen: boolean; onToggleBrowser: () => void }) {
  const d = w.detail, v = w.investigation?.caseId === w.caseId ? w.investigation : null;
  const findings = v ? v.findings.filter(f => f.status === "CURRENT").length : null;
  const status = d?.case.status;
  return <header className={styles.header}>
    <div className={styles.identity}>
      <span className={styles.mark} aria-hidden="true"><svg viewBox="0 0 32 32" width="30" height="30"><defs><linearGradient id="zb-fx-mark" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#9cecf5" /><stop offset="1" stopColor="#3aa9c4" /></linearGradient></defs><path d="M16 2.5 29.5 16 16 29.5 2.5 16z" fill="none" stroke="url(#zb-fx-mark)" strokeWidth="2" /><path d="M16 9.5 22.5 16 16 22.5 9.5 16z" fill="url(#zb-fx-mark)" opacity=".85" /></svg></span>
      <div className={styles.caseBlock}>
        <div className={styles.caseLine}><span className={styles.caseEyebrow}>Investigation</span>
          {status && <span className={styles.status} data-status={status}>{status === "open" ? "Open" : status === "closed" ? "Closed" : "Archived"}</span>}
          {d && <ul className={styles.counts} aria-label="Investigation contents">
            <li><strong>{d.evidence.length}</strong> {d.evidence.length === 1 ? "source" : "sources"}</li>
            <li><strong>{d.receipts.length}</strong> sealed {d.receipts.length === 1 ? "receipt" : "receipts"}</li>
            <li>{findings === null ? <span title={w.investigationError || "Investigation records are loading"}>findings {w.investigationError ? "unavailable" : "loading…"}</span> : <><strong>{findings}</strong> {findings === 1 ? "finding" : "findings"}</>}</li>
          </ul>}</div>
        <button type="button" className={styles.caseSwitch} aria-expanded={browserOpen} aria-controls="forensics-case-browser" aria-haspopup="dialog" title="Switch investigation" onClick={onToggleBrowser}>
          <strong>{d?.case.title ?? (w.caseId ? "Loading investigation…" : w.loading ? "Loading investigations…" : "No case selected")}</strong><ForensicIcon name="chevronDown" size={16} />
        </button>
      </div>
    </div>
    <div className={styles.actions}>
      {w.serviceReason && <span className={styles.service} title={`Analyzer service: ${w.serviceReason}. Historical records remain accessible.`}><ForensicIcon name="alert" size={14} /><span className={styles.serviceText}>Analyzer service: {w.serviceReason}. Historical records remain accessible.</span><button type="button" onClick={() => w.loadAnalyzers().catch(e => w.setError(String(e.message)))}>Check availability</button></span>}
      {w.activeAttempts.length > 0 && <button type="button" className={styles.running} onClick={() => w.setTab("history")}><i aria-hidden="true" />{w.activeAttempts.length} active · run controls</button>}
      <label className={styles.acquire} title="Preserve an original file in this investigation before any inspection"><ForensicIcon name="upload" size={15} />Acquire<input aria-label="Acquire source file" type="file" disabled={!!w.busy || !d || d.case.status !== "open"} onChange={e => { const file = e.target.files?.[0]; if (file) void quiet(w.acquire(file)); e.target.value = ""; }} /></label>
      <button type="button" className={styles.finding} disabled={!w.evidence || d?.case.status !== "open"} onClick={() => w.beginSourceFinding()} title="Record an analyst finding about the evidence in focus. Nothing runs."><ForensicIcon name="flag" size={15} />Record finding</button>
      <button type="button" className={styles.toggle} aria-controls="forensics-context-inspector" aria-expanded={w.inspectorOpen} onClick={() => w.setInspectorOpen(!w.inspectorOpen)}><ForensicIcon name="inspector" size={16} />Inspector</button>
    </div>
  </header>;
}

/** Explore → Examine → Interpret → Report. One tablist: every view is one press away and the stage names the task. */
export function StageNavigation({ workspace: w }: Props) {
  const v = w.investigation?.caseId === w.caseId ? w.investigation : null;
  const counts: Partial<Record<WorkspaceView, string>> = {
    evidence: w.detail ? String(w.detail.evidence.length) : undefined,
    findings: v ? String(v.findings.filter(f => f.status === "CURRENT").length) : undefined,
    history: w.activeAttempts.length ? `${w.activeAttempts.length} active` : undefined,
  };
  const active = stageOf(w.tab as WorkspaceView).id;
  function key(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const n = WORKSPACE_VIEWS.length;
    const next = event.key === "ArrowRight" ? (index + 1) % n : event.key === "ArrowLeft" ? (index + n - 1) % n : event.key === "Home" ? 0 : event.key === "End" ? n - 1 : -1;
    if (next < 0) return;
    event.preventDefault(); w.setTab(WORKSPACE_VIEWS[next][0]);
    const list = (event.currentTarget as HTMLElement & { closest?: (s: string) => Element | null }).closest?.('[role="tablist"]') ?? event.currentTarget.parentElement;
    list?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  }
  let index = -1;
  return <nav className={styles.stageBar} aria-label="Investigation stages">
    <div className={styles.stages} role="tablist" aria-label="Investigation workspace">
      {WORKSPACE_STAGES.map((stage, s) => <div role="none" key={stage.id} className={styles.stage} data-active={stage.id === active || undefined} title={stage.purpose}>
        {s > 0 && <span className={styles.stageArrow} aria-hidden="true"><ForensicIcon name="chevronRight" size={14} /></span>}
        <span className={styles.stageLabel} aria-hidden="true"><b>{String(s + 1).padStart(2, "0")}</b>{stage.label}</span>
        {stage.views.map(([id, text]) => { const i = ++index; return <button type="button" role="tab" key={id} id={`Investigation-workspace-${id}`} aria-selected={w.tab === id} tabIndex={w.tab === id ? 0 : -1}
          data-count={counts[id]} className={styles.stageTab} onKeyDown={e => key(e, i)} onClick={() => w.setTab(id)}><ForensicIcon name={VIEW_ICONS[id]} size={15} />{text}</button>; })}
      </div>)}
    </div>
    <div className={styles.focus} aria-live="polite">{w.evidence ? <><span className={styles.focusKind} data-kind={mediaKind(w.evidence.declaredMime)}><ForensicIcon name={kindIcon(mediaKind(w.evidence.declaredMime))} size={14} /></span><span className={styles.focusLabel}>In focus</span><strong title={w.evidence.originalFilename}>{w.evidence.originalFilename}</strong><small>{formatBytes(w.evidence.original.byteLength)}</small></> : <span className={styles.focusLabel}>Select source evidence</span>}</div>
  </nav>;
}

/** The investigation browser. It stays mounted while hidden so a search, a filter or an unsaved title survives
 * closing it; selecting a case only changes the selection. */
export function CaseBrowser({ workspace: w, open, onClose }: Props & { open: boolean; onClose: (restoreFocus: boolean) => void }) {
  const [query, setQuery] = useState(""), [scope, setScope] = useState("recent"), [limit, setLimit] = useState(12);
  const [creating, setCreating] = useState(false), [title, setTitle] = useState("");
  const search = useRef<HTMLInputElement>(null), panel = useRef<HTMLDivElement>(null);
  const matched = filterCases(w.cases, query, scope, w.recent), shown = matched.slice(0, query ? Math.max(40, limit) : limit);
  useEffect(() => { if (open) search.current?.focus?.(); }, [open]);
  useEffect(() => {
    if (!open || typeof document === "undefined") return;
    const away = (event: MouseEvent) => { const target = event.target as Node | null; if (target && panel.current && !panel.current.contains(target) && !(target as Element).closest?.('[aria-controls="forensics-case-browser"]')) onClose(false); };
    document.addEventListener("mousedown", away); return () => document.removeEventListener("mousedown", away);
  }, [open, onClose]);
  return <div ref={panel} id="forensics-case-browser" role="dialog" aria-label="Investigation browser" hidden={!open} className={styles.browser} onKeyDown={e => { if (e.key === "Escape") { e.stopPropagation(); onClose(true); } }}>
    <div className={styles.browserHead}><div><span className={styles.browserEyebrow}>Investigations</span><strong>{w.cases.length} {w.cases.length === 1 ? "case" : "cases"}</strong></div>
      <button type="button" className={styles.newCase} aria-expanded={creating} onClick={() => setCreating(!creating)}><ForensicIcon name="plus" size={14} />New case</button></div>
    {creating && <form className={styles.createForm} onSubmit={e => { e.preventDefault(); void w.createCase(title).then(() => { setTitle(""); setCreating(false); onClose(false); }).catch(() => {}); }}><label htmlFor="forensic-case-title">New case title</label><input id="forensic-case-title" autoFocus value={title} maxLength={200} onChange={e => setTitle(e.target.value)} /><button className={styles.createButton} disabled={!!w.busy || !title.trim()}>Create case</button></form>}
    <div className={styles.browserSearch}><span className={styles.searchIcon} aria-hidden="true"><ForensicIcon name="search" size={15} /></span><input ref={search} aria-label="Search cases" type="search" placeholder="Search by title, status or case ID…" value={query} onChange={e => { setQuery(e.target.value); setLimit(12); }} />
      <Select aria-label="Case ordering and filter" size="xs" value={scope} onChange={e => { setScope(e.target.value); setLimit(e.target.value === "recent" ? 12 : 40); }}><option value="recent">Recently opened</option><option value="all">All · newest first</option><option value="open">Open</option><option value="closed">Closed</option><option value="archived">Archived</option></Select></div>
    <div className={styles.caseList} aria-label="Case results"><ul>{shown.map(c => <li key={c.id}><button type="button" aria-current={w.caseId === c.id ? "true" : undefined} disabled={!!w.busy} className={styles.caseRow} title={`${c.title}\n${c.id}`} onClick={() => { w.chooseCase(c.id); onClose(false); }}>
      <i className={styles.caseDot} data-status={c.status} aria-hidden="true" /><span><strong>{c.title}</strong><small>{formatTime(c.createdAt)} · {c.status}{w.recent.includes(c.id) && scope === "recent" && !query ? " · recent" : ""}</small></span>{w.caseId === c.id && <em>Current</em>}</button></li>)}</ul>
      {!matched.length && <p className={styles.browserEmpty}>{w.loading ? "Loading investigations…" : query ? "No cases match this search." : "No cases in this view."}</p>}
      {shown.length < matched.length && <button className={styles.more} type="button" onClick={() => setLimit(n => n + 40)}>Show more · {matched.length - shown.length} remaining</button>}</div>
    <p className={styles.browserFoot}>Switching investigations changes only what is shown. Nothing is admitted or written.</p>
  </div>;
}
