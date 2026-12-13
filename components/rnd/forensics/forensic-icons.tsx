import type { ReactNode } from "react";

/** The Forensics workspace icon set: inline 24×24 stroked SVG with currentColor, no dependency. Icons are
 * decorative; every control that carries one also carries a text label or an accessible name. */
export type ForensicIconName =
  | "overview" | "evidence" | "analyze" | "coverage" | "compare" | "findings" | "lineage" | "reports" | "history"
  | "image" | "video" | "audio" | "file" | "plus" | "search" | "chevronDown" | "chevronLeft" | "chevronRight"
  | "inspector" | "rail" | "flag" | "receipt" | "check" | "alert" | "x" | "play" | "arrowRight" | "external"
  | "hash" | "shield" | "upload" | "clock" | "spark" | "cases" | "dot" | "lock" | "stop";

const PATHS: Record<ForensicIconName, ReactNode> = {
  overview: <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="4.5" /><path d="M12 3v3M21 12h-3M12 21v-3M3 12h3" /></>,
  evidence: <><path d="m12 3 9 4.5-9 4.5-9-4.5z" /><path d="m3 12 9 4.5 9-4.5" /><path d="m3 16.5 9 4.5 9-4.5" /></>,
  analyze: <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m15.5 15.5 5 5" /><path d="M7.5 10.5h6M10.5 7.5v6" /></>,
  coverage: <><path d="M3 6h18M3 12h18M3 18h18" /><path d="M6 4v4M14 10v4M9 16v4M18 16v4" strokeWidth="2.6" /></>,
  compare: <><rect x="3" y="4" width="7.5" height="16" rx="1.5" /><rect x="13.5" y="4" width="7.5" height="16" rx="1.5" /><path d="M6.5 9h1M17 9h1M6.5 13h1M17 13h1" /></>,
  findings: <><path d="M5 21V4" /><path d="M5 4h11l-2 4 2 4H5" /></>,
  lineage: <><circle cx="5" cy="6" r="2.2" /><circle cx="19" cy="6" r="2.2" /><circle cx="12" cy="18" r="2.2" /><path d="M7 7.2 10.6 16M17 7.2 13.4 16M7.2 6h9.6" /></>,
  reports: <><path d="M6 3h8l5 5v13H6z" /><path d="M14 3v5h5" /><path d="m9 14 2 2 4-4" /></>,
  history: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  image: <><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="2" /><path d="m3.5 18 5.5-5.5 4 4 2.5-2.5 5 5" /></>,
  video: <><rect x="3" y="5" width="13" height="14" rx="2" /><path d="m16 10 5-3v10l-5-3" /></>,
  audio: <><path d="M3 12h2M7 8v8M11 4v16M15 7v10M19 10v4M21 12h0" /></>,
  file: <><path d="M6 3h8l5 5v13H6z" /><path d="M14 3v5h5" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  search: <><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></>,
  chevronDown: <path d="m6 9 6 6 6-6" />,
  chevronLeft: <path d="m15 6-6 6 6 6" />,
  chevronRight: <path d="m9 6 6 6-6 6" />,
  inspector: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M15 4v16M17.5 8h1M17.5 11h1" /></>,
  rail: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16M5.5 8h1M5.5 11h1" /></>,
  flag: <><path d="M5 21V4" /><path d="M5 4h11l-2 4 2 4H5" /></>,
  receipt: <><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" /><path d="M9 8h6M9 12h6M9 16h3" /></>,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  alert: <><path d="M12 3 2.5 20h19z" /><path d="M12 10v4.5M12 17.5h0" /></>,
  x: <path d="M6 6l12 12M18 6 6 18" />,
  play: <path d="M8 5.5v13l10.5-6.5z" />,
  arrowRight: <path d="M5 12h14M13 6l6 6-6 6" />,
  external: <><path d="M14 4h6v6" /><path d="M20 4 11 13" /><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" /></>,
  hash: <path d="M9 4 7 20M17 4l-2 16M4 9h16M3.5 15h16" />,
  shield: <><path d="M12 3 4.5 6v6c0 4.5 3.2 7.7 7.5 9 4.3-1.3 7.5-4.5 7.5-9V6z" /><path d="m8.8 12 2.2 2.2 4.4-4.4" /></>,
  upload: <><path d="M12 16V4M7 9l5-5 5 5" /><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" /></>,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  spark: <path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6" />,
  cases: <><rect x="3" y="7" width="18" height="13" rx="2" /><path d="M8 7V5a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" /><path d="M3 12h18" /></>,
  dot: <circle cx="12" cy="12" r="3.5" fill="currentColor" stroke="none" />,
  lock: <><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>,
  stop: <rect x="6" y="6" width="12" height="12" rx="1.5" />,
};

export function ForensicIcon({ name, size = 16, className, strokeWidth = 1.7 }: { name: ForensicIconName; size?: number; className?: string; strokeWidth?: number }) {
  return <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{PATHS[name]}</svg>;
}

/** The icon for a media kind; "other" sources keep a generic file glyph. */
export const kindIcon = (kind: string): ForensicIconName => kind === "image" ? "image" : kind === "video" ? "video" : kind === "audio" ? "audio" : "file";
