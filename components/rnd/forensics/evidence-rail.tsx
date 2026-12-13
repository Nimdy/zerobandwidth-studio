"use client";

import { useMemo, useState } from "react";
import { mediaKind } from "@/lib/forensics/investigation-map";
import { caseProgress, STATE_ORDER } from "@/lib/forensics/workspace-stages";
import { INSTRUMENT_STATE_LABELS } from "@/lib/forensics/investigation-map";
import type { AnalystWorkspace } from "./use-analyst-workspace";
import { formatBytes } from "./analyst-tools";
import { ForensicIcon, kindIcon } from "./forensic-icons";
import styles from "./evidence-rail.module.css";

const GROUPS = [["image", "Images"], ["video", "Video"], ["audio", "Audio"], ["other", "Other sources"]] as const;
const typeLabel = (mime: string | null | undefined, name: string) => (mime && mime !== "application/octet-stream" ? mime.split("/")[1]?.split(";")[0] : name.split(".").at(-1))?.toUpperCase() ?? "SOURCE";

/** The investigation's preserved sources, grouped by declared media kind. Selecting one changes the evidence in
 * focus everywhere; the recorded state bar is read from each source's receipts. Collapsing keeps every source
 * one press away. */
export function EvidenceRail({ workspace: w }: { workspace: AnalystWorkspace }) {
  const [query, setQuery] = useState("");
  const d = w.detail, collapsed = !w.railOpen;
  const progress = useMemo(() => d ? caseProgress(d) : null, [d]);
  const q = query.trim().toLowerCase();
  const indexed = (d?.evidence ?? []).map((e, i) => ({ e, i, kind: mediaKind(e.declaredMime) }));
  const visible = indexed.filter(({ e }) => !q || `${e.originalFilename} ${e.id} ${e.original.sha256} ${e.declaredMime ?? ""}`.toLowerCase().includes(q));
  return <aside id="forensics-investigation-rail" aria-label="Investigation navigation" className={styles.rail} data-collapsed={collapsed || undefined}>
    <div className={styles.head}>
      {!collapsed && <span className={styles.title}><ForensicIcon name="evidence" size={15} />Evidence<b>{d?.evidence.length ?? 0}</b></span>}
      <button type="button" className={styles.collapse} aria-controls="forensics-investigation-rail" aria-expanded={!collapsed} aria-label={collapsed ? "Expand evidence rail" : "Collapse evidence rail"} title={collapsed ? "Expand evidence rail" : "Collapse evidence rail"} onClick={() => w.setRailOpen(collapsed)}><ForensicIcon name="rail" size={17} /></button>
    </div>
    {!collapsed && (d?.evidence.length ?? 0) > 4 && <div className={styles.search}><ForensicIcon name="search" size={14} /><input aria-label="Find evidence" type="search" placeholder="Filter sources…" value={query} onChange={e => setQuery(e.target.value)} /></div>}
    <div className={styles.list}>
      {GROUPS.map(([kind, label]) => { const items = visible.filter(x => x.kind === kind); if (!items.length) return null;
        return <section key={kind} className={styles.group} aria-label={`${label} · ${items.length}`}>
          {!collapsed && <h3 className={styles.groupLabel}>{label}<span>{items.length}</span></h3>}
          <ul>{items.map(({ e, i }) => { const p = progress?.sources.find(s => s.evidenceId === e.id), selected = w.evidenceId === e.id;
            return <li key={e.id}><button type="button" aria-current={selected ? "true" : undefined} title={e.originalFilename} aria-label={collapsed ? `${e.originalFilename}, source ${i + 1}` : undefined} className={styles.item} onClick={() => w.chooseEvidence(e.id)}>
              <span className={styles.tile} data-kind={kind}><ForensicIcon name={kindIcon(kind)} size={collapsed ? 18 : 17} /><em>{String(i + 1).padStart(2, "0")}</em></span>
              {!collapsed && <span className={styles.body}>
                <strong>{e.originalFilename}</strong>
                <small>{formatBytes(e.original.byteLength)} · {typeLabel(e.declaredMime, e.originalFilename)}{p ? ` · ${p.counts.completed}/${p.total} recorded` : ""}</small>
                {p && p.total > 0 && <span className={styles.bar} aria-hidden="true">{STATE_ORDER.map(s => p.counts[s] ? <i key={s} data-state={s} style={{ flexGrow: p.counts[s] }} title={`${p.counts[s]} ${INSTRUMENT_STATE_LABELS[s]}`} /> : null)}</span>}
              </span>}
            </button></li>; })}</ul>
        </section>; })}
      {!visible.length && !collapsed && <p className={styles.empty}>{!w.caseId ? "Select an investigation." : !d ? "Loading sources…" : q ? "No source matches this filter." : "No evidence yet. Use Acquire to preserve an original."}</p>}
    </div>
    {!collapsed && <p className={styles.foot}><ForensicIcon name="lock" size={13} />Originals are preserved byte-for-byte before any inspection.</p>}
  </aside>;
}
