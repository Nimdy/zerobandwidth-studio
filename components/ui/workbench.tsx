"use client";
import * as React from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { OVERLAY, PANEL_1, PINNED_1, SECTION_LABEL, optionTone } from "@/components/ui/primitives";

/**
 * THE WORKBENCH VOCABULARY (owner, 2026-11-11: the R&D Lab as "a polished, coherent, professional creative
 * engineering workstation"). One way to say where you are (Breadcrumbs), which tool is open (ToolNav), what a
 * sentence of explanation is for (HelpTip), what state a Run is in (RunState), what went wrong or was refused
 * (Notice), that there is nothing yet (EmptyState) or that something is being read (LoadingLine), a region of the
 * workbench (WorkbenchPanel) and a technical inspector's sections (SectionTabs).
 *
 * Built on the primitives' surfaces and the accent wash (optionTone), so a workbench reads as the rest of the app:
 * the same panels, the same caps label, the same cyan for "this one". Nothing here fetches or decides anything; each
 * is presentation over what its caller passes in.
 */

// ── Breadcrumbs ──────────────────────────────────────────────────────────────

export interface Crumb {
  readonly label: string;
  /** A crumb that goes somewhere. Without one it is a place name (the header's Tools menu is not a page). */
  readonly href?: string;
  /** Drawn in place of the label: a crumb that is a choice between siblings (Generation Lab | Forensics Lab). */
  readonly node?: React.ReactNode;
}

/**
 * WHERE YOU ARE, one short line: "Tools / R&D / Generation Lab / Text → Video". The last crumb is the page's own
 * heading (an <h1>) and the current page (aria-current). `children` follow it on the same line (its contextual help).
 */
export function Breadcrumbs({ items, className, children }: { items: readonly Crumb[]; className?: string; children?: React.ReactNode }) {
  return (
    <nav aria-label="Breadcrumb" className={cn("min-w-0", className)}>
      <ol className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-meta">
        {items.map((item, index) => {
          const last = index === items.length - 1;
          return (
            <li key={`${index}:${item.label}`} className="flex min-w-0 items-center gap-x-1.5">
              {index > 0 && <span aria-hidden className="select-none text-muted/50">/</span>}
              {last ? (
                <h1 className="truncate text-base font-semibold tracking-tight text-fg"><span aria-current="page">{item.label}</span></h1>
              ) : item.node ? (
                item.node
              ) : item.href ? (
                <Link href={item.href} className="focusable rounded font-medium text-muted hover:text-accent">{item.label}</Link>
              ) : (
                <span className="font-medium text-muted">{item.label}</span>
              )}
            </li>
          );
        })}
        {children && <li className="flex items-center">{children}</li>}
      </ol>
    </nav>
  );
}

// ── Tool navigation ──────────────────────────────────────────────────────────

export interface ToolNavItem<T extends string> {
  readonly id: T;
  readonly label: React.ReactNode;
  /** The tool's own address: a real link, so it opens in a new tab and copies like any link. */
  readonly href: string;
  readonly title?: string;
  /**
   * What the tool is for, in plain words: shown under the row while the link is hovered or has keyboard focus, and
   * read with the link by assistive tech (aria-describedby). Given, it replaces `title`, so no second tooltip opens.
   */
  readonly description?: string;
}

export interface ToolNavGroup<T extends string> {
  readonly id: string;
  readonly label: string;
  readonly items: readonly ToolNavItem<T>[];
}

/** A plain primary click stays in the page; a modified one (new tab, new window, download) is the browser's. */
function plainClick(event: { button?: number; metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean; altKey?: boolean; defaultPrevented?: boolean } | undefined): boolean {
  return !event?.defaultPrevented && (event?.button ?? 0) === 0 && !event?.metaKey && !event?.ctrlKey && !event?.shiftKey && !event?.altKey;
}

/**
 * THE TOOLS, IN NAMED GROUPS, on one row. Each tool is a link to its own address (aria-current on the open one); a
 * plain click is handed to `onChange`, so the caller keeps its own history policy and hand-offs. A group of one is
 * drawn unlabelled (its tool says what it is); every group is still a named group for assistive tech.
 *
 * WHAT EACH TOOL IS FOR, ON HOVER OR FOCUS (2026-11-15, for a first visit). An item's `description` is drawn as one
 * line under the row while its link is hovered or has keyboard focus (never on a mouse click's focus, which would
 * leave it standing under the tool just opened). It is anchored to the row, not to the link (at the row's left end for
 * the first half of the groups, its right end for the rest), and never wider than the row, so a tool at either end
 * cannot push it past the window's edge; it is display: none until shown, so it scrolls nothing and takes no room,
 * and it opens over the page like the queue's rows.
 */
export function ToolNav<T extends string>({ label, groups, value, onChange, className }: {
  label: string;
  groups: readonly ToolNavGroup<T>[];
  value: T;
  onChange: (id: T) => void;
  className?: string;
}) {
  const idPrefix = `tool-${label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;
  return (
    <nav aria-label={label} className={cn("relative flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1 rounded-lg border border-line bg-bg/50 p-1", className)}>
      {groups.map((group, index) => (
        <div key={group.id} role="group" aria-label={group.label} className={cn("flex min-w-0 flex-wrap items-center gap-0.5", index > 0 && "border-l border-line/70 pl-1.5")}>
          {group.items.length > 1 && <span aria-hidden className={cn(SECTION_LABEL, "select-none px-1.5 text-3xs text-muted/70")}>{group.label}</span>}
          {group.items.map((item) => {
            const about = item.description ? `${idPrefix}-${item.id}-about` : undefined;
            return (
              <span key={item.id} className="inline-flex shrink-0">
                <a
                  href={item.href}
                  title={item.description ? undefined : item.title}
                  aria-current={item.id === value ? "page" : undefined}
                  aria-describedby={about}
                  onClick={(event) => { if (!plainClick(event)) return; event.preventDefault(); onChange(item.id); }}
                  className={cn("peer/tool focusable shrink-0 whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-semibold transition-colors", optionTone(item.id === value))}
                >
                  {item.label}
                </a>
                {item.description && (
                  <span id={about} role="tooltip" data-tool-about={item.id} className={cn(OVERLAY, "pointer-events-none absolute top-full z-40 mt-1 hidden w-max max-w-full px-3 py-1.5 text-meta leading-snug text-fg/90 peer-hover/tool:block peer-focus-visible/tool:block", index >= groups.length / 2 ? "right-0" : "left-0")}>
                    {item.description}
                  </span>
                )}
              </span>
            );
          })}
        </div>
      ))}
    </nav>
  );
}

// ── Contextual help ──────────────────────────────────────────────────────────

/**
 * A SENTENCE OF EXPLANATION, ONE PRESS AWAY. What a tool is for is read once and then is noise on every visit, so it
 * lives behind a small "?" beside the thing it explains. Esc or a press outside closes it. Warnings, limitations and
 * refusals are never put here: they stay where the work is (Notice).
 */
export function HelpTip({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  const [open, setOpen] = React.useState(false);
  const box = React.useRef<HTMLSpanElement | null>(null);
  React.useEffect(() => {
    if (!open) return;
    const view = globalThis.window;
    if (!view?.addEventListener) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    const onPointer = (event: PointerEvent) => {
      if (box.current && event.target && box.current.contains(event.target as Node)) return;
      setOpen(false);
    };
    view.addEventListener("keydown", onKey);
    view.addEventListener("pointerdown", onPointer);
    return () => {
      view.removeEventListener("keydown", onKey);
      view.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);
  const id = `help-${label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;
  return (
    <span ref={box} className={cn("relative inline-flex", className)}>
      <button type="button" aria-expanded={open} aria-controls={id} aria-label={`About ${label}`} onClick={() => setOpen((current) => !current)} className={cn("focusable inline-flex size-5 items-center justify-center rounded-full border text-3xs font-bold transition-colors", open ? "border-accent/60 text-accent" : "border-line text-muted hover:border-line-strong hover:text-fg")}>?</button>
      {open && (
        <span id={id} role="note" className={cn(OVERLAY, "absolute left-0 top-full z-40 mt-1.5 block w-[min(30rem,80vw)] p-3 text-left text-meta font-normal normal-case leading-relaxed tracking-normal text-fg/90")}>
          {children}
        </span>
      )}
    </span>
  );
}

// ── Run state ────────────────────────────────────────────────────────────────

/** A Run's state, one tone each, wherever a Run is shown: waiting is warm, on the card is cyan, done is green. */
export const RUN_STATE_TONE: Readonly<Record<string, string>> = Object.freeze({
  admitting: "text-warm",
  queued: "text-warm",
  claimed: "text-accent",
  running: "text-accent",
  stopping: "text-warm",
  succeeded: "text-good",
  failed: "text-danger",
  refused: "text-danger",
  stopped: "text-muted",
  cancelled: "text-muted",
});

/** In flight: admitted and not yet settled. */
export function runStateActive(status: string | null | undefined): boolean {
  return status === "admitting" || status === "queued" || status === "claimed" || status === "running" || status === "stopping";
}

/** A Run's state as a dot and its word (the word is the ledger's own). A state change is announced with `live`. */
export function RunState({ status, live = false, className }: { status: string; live?: boolean; className?: string }) {
  return (
    <span role={live ? "status" : undefined} className={cn("inline-flex shrink-0 items-center gap-1.5 text-2xs font-semibold uppercase tracking-wider", RUN_STATE_TONE[status] ?? "text-muted", className)}>
      <span aria-hidden className={cn("size-1.5 rounded-full bg-current", runStateActive(status) && "animate-pulse")} />
      {status}
    </span>
  );
}

// ── Notices, empty and loading states ────────────────────────────────────────

type NoticeTone = "refusal" | "error" | "warning" | "info" | "good";
const NOTICE_TONE: Record<NoticeTone, string> = {
  refusal: "border-warm/50 bg-warm/5 text-warm",
  warning: "border-warm/40 bg-bg/40 text-warm",
  error: "border-danger/40 bg-danger/10 text-danger",
  info: "border-line bg-panel-2/40 text-muted",
  good: "border-good/40 bg-good/5 text-good",
};

/**
 * WHAT WENT WRONG, WAS REFUSED OR MUST BE KNOWN, in the server's or the guard's own words. A fresh error is announced
 * at once (role=alert, the default for `error`); a refusal that follows the draft is announced politely when it
 * changes ("polite"); a record being read back (a historical Run's failure) is not announced at all ("none").
 */
export function Notice({ tone, title, announce = tone === "error" ? "alert" : "none", className, children }: { tone: NoticeTone; title?: React.ReactNode; announce?: "alert" | "polite" | "none"; className?: string; children?: React.ReactNode }) {
  return (
    <div role={announce === "alert" ? "alert" : announce === "polite" ? "status" : undefined} className={cn("min-w-0 rounded-md border px-2.5 py-2 text-meta leading-relaxed", NOTICE_TONE[tone], className)}>
      {title && <p className="font-semibold">{title}</p>}
      {children && <div className={cn("whitespace-pre-wrap break-words", Boolean(title) && "mt-0.5 text-fg/90")}>{children}</div>}
    </div>
  );
}

/** NOTHING HERE YET, and what puts something here. `media` keeps a picture's shape where a take will play. */
export function EmptyState({ title, children, action, media = false, className }: { title: React.ReactNode; children?: React.ReactNode; action?: React.ReactNode; media?: boolean; className?: string }) {
  return (
    <div className={cn("flex min-w-0 flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-line bg-panel/40 px-4 py-8 text-center", media && "aspect-video", className)}>
      <p className="text-sm font-semibold text-fg">{title}</p>
      {children && <div className="max-w-md text-meta leading-relaxed text-muted">{children}</div>}
      {action}
    </div>
  );
}

/** Something is being read; said once, politely. */
export function LoadingLine({ children, className }: { children: React.ReactNode; className?: string }) {
  return <p role="status" className={cn("text-meta text-muted", className)}>{children}</p>;
}

// ── Workbench panels ─────────────────────────────────────────────────────────

/*
 * A REGION HELD IN VIEW while the page beside it scrolls: under the measured header, above the radio bar, its own
 * body scrolling inside it and its footer (a Render bar) always on screen. Opaque, because the page scrolls past it
 * (tests/sticky-reads-header-vars.test.mjs). From xl only: narrower, the regions stack and the page scrolls.
 *
 * Its height is the window's, less the header, the radio bar and `--held-lead`: how far below the sticky top the
 * region starts before the page is scrolled (the rows above it on its page). Without that lead a region held from its
 * first paint reached under the radio bar until the page was scrolled, hiding its Render bar on arrival (1920x1080,
 * 2026-11-11: the draft ran 105 px under it). The page that holds a region sets the lead for its own header.
 */
const HELD_PANEL = `${PINNED_1} xl:sticky xl:top-(--sticky-top) xl:z-10 xl:self-start xl:max-h-[calc(100dvh_-_var(--sticky-top)_-_var(--transport-h)_-_0.75rem_-_var(--held-lead,0rem))]`;
/* The same from 2xl only: for a region that sits under another one in the same column below 2xl, where holding it would slide it over the region after it. */
const HELD_PANEL_2XL = `${PINNED_1} 2xl:sticky 2xl:top-(--sticky-top) 2xl:z-10 2xl:self-start 2xl:max-h-[calc(100dvh_-_var(--sticky-top)_-_var(--transport-h)_-_0.75rem_-_var(--held-lead,0rem))]`;

/*
 * A FOOTER HELD ON SCREEN while its region grows with the page (owner, 2026-11-14: the Current Draft "needs to be
 * extended ... scrolling on that is bad UI UX"). The region is as tall as what it holds and the page scrolls; its footer
 * (a Render bar) sticks above the radio bar until the region's own end scrolls into view. Opaque, with a shadow, because
 * the region's words pass under it.
 */
const STICKY_FOOTER = "sticky bottom-[calc(var(--transport-h)_+_0.5rem)] z-10 rounded-b-xl bg-panel shadow-[0_-10px_18px_-12px_rgb(0_0_0/0.7)]";

/**
 * ONE REGION OF A WORKBENCH: a named header (its caps title, facts beside it, actions at the right), a body and an
 * optional footer. `held` keeps it in view (HELD_PANEL) with the body scrolling inside; `stickyFooter` instead lets the
 * region grow with the page and keeps only its footer on screen. The region is labelled by its title for assistive tech.
 */
export function WorkbenchPanel({ as = "section", id, title, meta, actions, footer, held = false, stickyFooter = false, className, bodyClassName, children }: {
  as?: "section" | "aside" | "div";
  id: string;
  title: React.ReactNode;
  meta?: React.ReactNode;
  actions?: React.ReactNode;
  footer?: React.ReactNode;
  /** Held in view from xl (true) or from 2xl only ("2xl"). */
  held?: boolean | "2xl";
  /** The region grows with the page and only its footer is held above the radio bar (STICKY_FOOTER). */
  stickyFooter?: boolean;
  className?: string;
  bodyClassName?: string;
  children?: React.ReactNode;
}) {
  const Tag = as as React.ElementType;
  const surface = held === "2xl" ? HELD_PANEL_2XL : held ? HELD_PANEL : PANEL_1;
  return (
    <Tag aria-labelledby={`${id}-title`} data-workbench-panel={id} className={cn("flex min-w-0 flex-col", surface, className)}>
      <header className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-line/70 px-3 py-2">
        <h2 id={`${id}-title`} className={cn(SECTION_LABEL, "shrink-0 text-fg/90")}>{title}</h2>
        {meta}
        {actions && <div className="ml-auto flex flex-wrap items-center gap-1.5">{actions}</div>}
      </header>
      <div className={cn("min-h-0 min-w-0 flex-1 p-3", held === "2xl" ? "2xl:overflow-y-auto 2xl:overscroll-contain" : held && "xl:overflow-y-auto xl:overscroll-contain", bodyClassName)}>{children}</div>
      {footer && <footer className={cn("min-w-0 border-t border-line/70 px-3 py-2.5", stickyFooter && STICKY_FOOTER)}>{footer}</footer>}
    </Tag>
  );
}

// ── Section tabs (a technical inspector) ─────────────────────────────────────

/**
 * A FEW SECTIONS OF ONE THING, one shown at a time (an inspector's Overview / Recipe / Execution / Evidence). The
 * WAI-ARIA tabs pattern: arrow keys, Home and End move between them, only the chosen one is in the tab order, and the
 * panel is labelled by its tab.
 */
export function SectionTabs<T extends string>({ label, idPrefix, tabs, value, onChange, className, children }: {
  label: string;
  idPrefix: string;
  tabs: readonly { readonly id: T; readonly label: React.ReactNode }[];
  value: T;
  onChange: (id: T) => void;
  className?: string;
  children?: React.ReactNode;
}) {
  const index = Math.max(0, tabs.findIndex((tab) => tab.id === value));
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : step !== undefined ? (index + step + tabs.length) % tabs.length : -1;
    if (next < 0) return;
    event.preventDefault();
    onChange(tabs[next].id);
    (event.currentTarget.querySelectorAll<HTMLElement>("[role=tab]")[next])?.focus();
  };
  return (
    <div className={cn("min-w-0", className)}>
      <div role="tablist" aria-label={label} onKeyDown={onKeyDown} className="flex min-w-0 gap-0.5 overflow-x-auto rounded-md border border-line bg-bg/50 p-0.5">
        {tabs.map((tab) => (
          <button key={tab.id} type="button" role="tab" id={`${idPrefix}-tab-${tab.id}`} aria-selected={tab.id === value} aria-controls={`${idPrefix}-panel`} tabIndex={tab.id === value ? 0 : -1} onClick={() => onChange(tab.id)} className={cn("focusable flex-1 shrink-0 whitespace-nowrap rounded px-2 py-1 text-meta font-semibold transition-colors", optionTone(tab.id === value))}>
            {tab.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`${idPrefix}-panel`} aria-labelledby={`${idPrefix}-tab-${value}`} tabIndex={0} className="focusable mt-3 min-w-0 rounded-sm">
        {children}
      </div>
    </div>
  );
}
