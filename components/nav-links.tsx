"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { Icon, type IconName } from "@/components/ui/icon";
import { OVERLAY } from "@/components/ui/primitives";

type NavLink = { href: string; label: string; icon: IconName };

const CREATIVE_LINKS: NavLink[] = [
  { href: "/projects", label: "Projects", icon: "film" },
  { href: "/signal", label: "Signal", icon: "music" },
  // Canvas Studio — the single home for every reusable asset (characters, items,
  // locations). Replaces the old separate Characters + Locations nav entries.
  { href: "/canvas", label: "Canvas", icon: "layers" },
  // Styles — the playground and library for visual identity. NOT a Canvas tab:
  // Canvas projects RESOURCE_KINDS, and a style has no generated reference set,
  // no identity source a Run binds, and reaches a render as words rather than an
  // id. It is authored by looking at renders, which makes it a workspace.
  { href: "/styles", label: "Styles", icon: "grid" },
];

const TOOL_LINKS: NavLink[] = [
  { href: "/templates", label: "Templates", icon: "grid" },
  { href: "/models", label: "Models", icon: "box" },
  // R&D — the Lab (2026-09-26): pure text/image/video experiments with a recipe
  // read back from each receipt, plus the notebook of what this rig has
  // learned. A Tool rather than a workspace: nothing here is a deliverable,
  // and the Lab owns no project of its own.
  { href: "/rnd", label: "R&D", icon: "award" },
  // Not "Runs" (owner, 2026-11-12: "runs is confusing because we already have
  // runs"): the Lab's own Runs tool lists its takes, so the every-Run receipt
  // list at /runs is reached from each receipt link, the Ladders tab's "All
  // receipts" and the command palette's "Generation receipts" instead.
  { href: "/telemetry", label: "Telemetry", icon: "activity" },
  { href: "/logs", label: "Logs", icon: "list" },
  // The Director Brain (2026-11-29): how the Director handled each turn, from its recorded turn traces. Read-only.
  { href: "/director", label: "Director", icon: "search" },
  // System — hardware stats + service control (start/stop/restart from the UI).
  { href: "/system", label: "System", icon: "refresh" },
  // Docs (owner, 2026-11-22: "we are missing a documentation page"): the studio guide, and its sibling the API
  // reference. /docs/api sits under /docs, so the lit link is the most specific one (activeNavHref), never both.
  { href: "/docs", label: "Docs", icon: "clapperboard" },
  { href: "/docs/api", label: "API", icon: "command" },
  // About (owner, 2026-11-16): the thank-you, why the studio exists, and credit to what it is built on.
  { href: "/about", label: "About", icon: "user" },
];

/**
 * THE ONE LIT LINK: the most specific href the path is, or is under. A plain prefix test lit two at once where one
 * page sits under another (/docs and /docs/api), and a shared string prefix is not a child route (/models-extra).
 */
export function activeNavHref(path: string, hrefs: readonly string[] = [...CREATIVE_LINKS, ...TOOL_LINKS].map((link) => link.href)): string | null {
  return hrefs.filter((href) => path === href || path.startsWith(`${href}/`)).sort((a, b) => b.length - a.length)[0] ?? null;
}

/**
 * THE MAIN NAV (the header overhaul, 2026-11-16): the four creative rooms as calm words, the one you are in lit (its
 * icon in the accent, a soft ground and the studio's signal line under its word) and the inspection pages behind
 * Tools, whose door is lit the same way while you are on one of them. Inside the Tools menu the page you are on
 * carries the line down its side instead.
 */
export function NavLinks() {
  const path = usePathname() ?? "";
  const lit = activeNavHref(path);
  const isActive = (href: string) => href === lit;
  const toolsActive = TOOL_LINKS.some((link) => isActive(link.href));
  const linkClass = (active: boolean) => cn(
    "focusable relative flex items-center gap-1.5 rounded-full px-2 py-2 font-medium transition-colors duration-200 motion-reduce:transition-none sm:px-3 sm:py-1.5",
    active ? "bg-panel-2 text-fg ring-1 ring-inset ring-accent/20" : "text-muted hover:bg-panel-2/60 hover:text-fg",
  );
  /* The lit room's signal line, under its word. Decoration: aria-current says which page it is. */
  const signal = <span aria-hidden="true" className="pointer-events-none absolute inset-x-3 -bottom-px h-0.5 rounded-full bg-linear-to-r from-accent via-brand-violet to-brand-magenta shadow-[0_0_10px_-1px_var(--color-accent)]" />;
  return (
    <nav aria-label="Main" className="flex shrink-0 items-center gap-0.5 whitespace-nowrap text-xs md:gap-1 md:text-sm">
      {CREATIVE_LINKS.map((l) => {
        const active = isActive(l.href);
        return (
          <Link
            key={l.href}
            href={l.href}
            aria-current={active ? "page" : undefined}
            className={linkClass(active)}
          >
            <Icon name={l.icon} size={14} className={cn("hidden sm:block", active ? "text-accent" : "opacity-80")} />
            {l.label}
            {active && signal}
          </Link>
        );
      })}
      {/* Native disclosure keeps Enter, Space and Tab behavior without an ARIA
          menu's separate keyboard model. Only the links are page destinations. */}
      <details
        className="group/tools relative"
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.currentTarget.open = false;
          event.currentTarget.querySelector("summary")?.focus();
          event.preventDefault();
          event.stopPropagation();
        }}
      >
        <summary className={cn(linkClass(toolsActive), "cursor-pointer list-none [&::-webkit-details-marker]:hidden")}>
          Tools
          <svg aria-hidden="true" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" className="size-3 opacity-70 transition-transform duration-200 group-open/tools:rotate-180 motion-reduce:transition-none">
            <path d="M3 4.5 6 7.5 9 4.5" />
          </svg>
          {toolsActive && signal}
        </summary>
        <div className={cn(OVERLAY, "zb-hdr-pop absolute right-0 top-full z-50 mt-2.5 w-56 max-w-[calc(100vw-2rem)] p-2")}>
          <p className="px-2.5 pb-1.5 pt-1 text-2xs font-semibold uppercase tracking-[0.3em] text-accent">Studio tools</p>
          <div className="space-y-0.5">
            {TOOL_LINKS.map((l) => {
              const active = isActive(l.href);
              return (
                <Link
                  key={l.href}
                  href={l.href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "focusable relative flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm transition-colors duration-150 motion-reduce:transition-none",
                    active ? "bg-panel-2 text-fg" : "text-muted hover:bg-panel-2/60 hover:text-fg",
                  )}
                  onClick={(event) => {
                    const details = event.currentTarget.closest("details");
                    if (details) details.open = false;
                  }}
                >
                  {active && <span aria-hidden="true" className="absolute inset-y-2 left-0 w-0.5 rounded-full bg-linear-to-b from-accent to-brand-magenta" />}
                  <span aria-hidden="true" className={cn("grid size-7 shrink-0 place-items-center rounded-md ring-1 ring-inset", active ? "text-accent ring-accent/40" : "ring-line")}>
                    <Icon name={l.icon} size={14} />
                  </span>
                  {l.label}
                </Link>
              );
            })}
          </div>
        </div>
      </details>
    </nav>
  );
}
