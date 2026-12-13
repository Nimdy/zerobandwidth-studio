import type { Finding } from "@/lib/forensics/contracts";
import type { KeyboardEvent, ReactNode } from "react";
import styles from "./analyst-workspace.module.css";

export const show = (value: unknown) => typeof value === "string" ? value : JSON.stringify(value, null, 2);
export function ExactDetails({ label, value }: { label: string; value: unknown }) {
  return <details className={styles.exact}><summary>{label}</summary><pre>{show(value)}</pre></details>;
}
export function StateBadge({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "good" | "unknown" | "danger" }) {
  return <span className={`${styles.badge} ${styles[tone]}`}>{children}</span>;
}
export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return <div className={styles.empty}><span className={styles.emptyMark} aria-hidden="true">◇</span><h2>{title}</h2>{children && <div>{children}</div>}</div>;
}
export function TabBar<T extends string>({ label, items, selected, onSelect }: { label: string; items: readonly (readonly [T, string])[]; selected: T; onSelect: (id: T) => void }) {
  function key(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const next = event.key === "ArrowRight" ? (index + 1) % items.length : event.key === "ArrowLeft" ? (index + items.length - 1) % items.length : event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : -1;
    if (next < 0) return;
    event.preventDefault(); onSelect(items[next][0]); event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  }
  return <div className={styles.tabs} role="tablist" aria-label={label}>{items.map(([id, text], i) => <button type="button" role="tab" id={`${label.replaceAll(" ", "-")}-${id}`} key={id} aria-selected={selected === id} tabIndex={selected === id ? 0 : -1} onKeyDown={e => key(e, i)} onClick={() => onSelect(id)}>{text}</button>)}</div>;
}
/** Presentation never substitutes an inferred verdict for a recorded value. */
export function ObservationValue({ value }: { value: unknown }) {
  if (value === null || typeof value !== "object") return <p className={styles.observationValue}>{String(value ?? "unavailable")}</p>;
  const entries = Object.entries(value).filter(([, v]) => v === null || typeof v !== "object");
  return <div>{entries.length > 0 && <dl className={styles.facts}>{entries.slice(0, 12).map(([key, v]) => <div key={key}><dt>{key.replace(/([a-z])([A-Z])/g, "$1 $2").replaceAll("_", " ")}</dt><dd>{String(v ?? "unavailable")}</dd></div>)}</dl>}<ExactDetails label={Array.isArray(value) ? `Recorded values · ${value.length} entries` : "Complete recorded value"} value={value} /></div>;
}
export function Observations({ findings }: { findings: readonly Finding[] }) {
  if (!findings.length) return <p className={styles.muted}>No observations recorded for this selection.</p>;
  return <div className={styles.observations}>{findings.map((f, i) => <article key={`${f.id}-${i}`} className={styles.observation}><div className={styles.observationHeading}><StateBadge tone={f.kind === "unknown" ? "unknown" : "neutral"}>{f.kind === "unknown" ? "UNKNOWN" : f.kind}</StateBadge><h3>{f.name}</h3></div><ObservationValue value={f.value} />{f.unit && <span className={styles.muted}>Unit: {f.unit}</span>}<details className={styles.exact}><summary>Method, scope & limitations</summary><p>{f.method}</p>{f.limitations.map((l, n) => <p key={n}>{l}</p>)}<ExactDetails label="Scope and supporting / contradicting evidence" value={{ scope: f.scope, supportingEvidence: f.supportingEvidence, contradictingEvidence: f.contradictingEvidence }} /></details></article>)}</div>;
}
