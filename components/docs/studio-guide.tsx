"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Button, PAGE_TITLE, SECTION_LABEL, SectionLabel, TextInput } from "@/components/ui/primitives";
import { Icon } from "@/components/ui/icon";
import { GuideSectionView } from "@/components/docs/guide-section";
import { GUIDE_API_HREF, STUDIO_GUIDE, searchGuide } from "@/lib/docs/studio-guide";
import { cn } from "@/lib/utils";

/**
 * THE STUDIO GUIDE PAGE (owner, 2026-11-22: "we are missing a documentation page"). The user guide for an artist and
 * for someone new: what the studio is, the project's stages, Editor mode, the other rooms, where it runs, and the way
 * to the API reference. Its words are lib/docs/studio-guide.ts; this is the page around them.
 *
 * The header is the Tools pages' (the crumb as an eyebrow, the title with its gradient word, one sentence) with the API
 * reference on its glass. Beside the guide, the contents hold the search and pin under the app header from lg; below lg
 * they come first. Every section and entry is an anchor (`/docs#editor-mode`), and the contents light the section on
 * screen. The search filters the sections and entries in place; it reads and writes nothing else.
 */
export function StudioGuide() {
  const [query, setQuery] = useState("");
  const shown = useMemo(() => searchGuide(query), [query]);
  const [onScreen, setOnScreen] = useState<string | null>(null);
  /* An anchor followed while a search hides it: the search clears, and the page goes there once it is drawn again. */
  const pendingAnchor = useRef<string | null>(null);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.addEventListener !== "function") return;
    function followAnchor() {
      const id = decodeURIComponent(window.location.hash.slice(1));
      if (!id) return;
      setOnScreen(STUDIO_GUIDE.some((section) => section.id === id) ? id : STUDIO_GUIDE.find((section) => section.entries.some((entry) => entry.id === id))?.id ?? null);
      if (!document.getElementById(id)) { pendingAnchor.current = id; setQuery(""); }
    }
    followAnchor();
    window.addEventListener("hashchange", followAnchor);
    return () => window.removeEventListener("hashchange", followAnchor);
  }, []);

  useEffect(() => {
    const id = pendingAnchor.current;
    if (!id || typeof document === "undefined") return;
    const target = document.getElementById(id);
    if (target) { pendingAnchor.current = null; target.scrollIntoView({ block: "start" }); }
  }, [shown]);

  /* THE CONTENTS FOLLOW THE READER: the section crossing the upper third of the window is the one lit. */
  useEffect(() => {
    if (typeof window === "undefined" || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((seen) => {
      const crossing = seen.filter((row) => row.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (crossing) setOnScreen(crossing.target.id);
    }, { rootMargin: "-20% 0px -65% 0px" });
    for (const section of shown) {
      const element = document.getElementById(section.id);
      if (element) observer.observe(element);
    }
    return () => observer.disconnect();
  }, [shown]);

  const entryCount = STUDIO_GUIDE.reduce((sum, section) => sum + section.entries.length, 0);
  const shownCount = shown.reduce((sum, section) => sum + section.entries.length, 0);

  return (
    <div data-docs-page="" className="relative isolate min-w-0 space-y-8 max-sm:-mx-1 sm:space-y-10">
      <div aria-hidden className="pointer-events-none absolute -left-10 -top-16 -z-10 h-72 w-[min(48rem,90%)] overflow-hidden">
        <div className="zb-ws-glow absolute inset-0 rounded-full bg-radial from-accent/12 via-brand-violet/8 to-transparent blur-3xl" />
      </div>
      <header className="flex flex-wrap items-end justify-between gap-x-10 gap-y-5">
        <div className="min-w-0 flex-[1_1_24rem]">
          <p className="flex min-w-0 flex-wrap items-center gap-x-2 text-meta font-semibold uppercase tracking-[0.3em]">
            <Link href="/projects" className="focusable text-accent hover:underline">Projects</Link>
            <span aria-hidden className="text-muted/60">›</span>
            <span className="text-fg/70">Docs</span>
          </p>
          <h1 className={cn(PAGE_TITLE, "mt-2")}>
            The studio <span className="bg-linear-to-r from-accent via-brand-violet to-brand-magenta bg-clip-text text-transparent">guide</span>
          </h1>
          <p className="mt-1 max-w-3xl text-sm leading-relaxed text-muted">
            How a piece goes from an idea to an exported cut here, stage by stage, and what each room and tool is for. <span className="text-fg">The button names are the ones on screen.</span>
          </p>
        </div>
        <Link href={GUIDE_API_HREF} data-docs-api-card="" className="zb-hdr-chip focusable group flex w-full min-w-0 items-center gap-3.5 rounded-xl px-4 py-3 transition-colors hover:text-fg sm:w-auto sm:max-w-sm motion-reduce:transition-none">
          <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-lg bg-linear-to-br from-accent/25 via-brand-violet/20 to-brand-magenta/20 text-accent ring-1 ring-inset ring-accent/30">
            <Icon name="command" size={18} />
          </span>
          <span className="min-w-0">
            <span className="block text-2xs font-semibold uppercase tracking-[0.3em] text-accent">For developers</span>
            <span className="block text-sm font-semibold text-fg">API reference <span aria-hidden className="inline-block transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none">→</span></span>
            <span className="block text-meta leading-snug text-muted">The studio&apos;s HTTP routes, at /docs/api.</span>
          </span>
        </Link>
      </header>

      <div className="grid min-w-0 gap-8 lg:grid-cols-[15rem_minmax(0,1fr)] 2xl:grid-cols-[17rem_minmax(0,1fr)]">
        <aside aria-label="Find in the guide" className="min-w-0 space-y-4 lg:sticky lg:top-[calc(var(--header-h)_+_1rem)] lg:max-h-[calc(100dvh_-_var(--header-h)_-_var(--transport-h)_-_2rem)] lg:self-start lg:overflow-y-auto lg:pr-1">
          <div className="space-y-1.5">
            <label htmlFor="docs-search" className={cn(SECTION_LABEL, "flex items-center gap-1.5")}><Icon name="search" size={12} /> Search the guide</label>
            <div className="flex min-w-0 items-center gap-1.5">
              <TextInput id="docs-search" type="search" value={query} placeholder="A stage, a button, a key…" autoComplete="off" spellCheck={false} aria-describedby="docs-search-count" onChange={(event) => setQuery(event.target.value)} />
              {query && <Button variant="ghost" size="sm" onClick={() => setQuery("")}>Clear</Button>}
            </div>
            <p id="docs-search-count" role="status" className="text-meta text-muted">{query ? `${shownCount} of ${entryCount} entries` : `${STUDIO_GUIDE.length} sections, ${entryCount} entries`}</p>
          </div>
          <nav aria-label="Contents" className="min-w-0">
            <SectionLabel as="h2" className="mb-1.5">Contents</SectionLabel>
            <ol className="flex min-w-0 flex-wrap gap-1.5 lg:flex-col lg:flex-nowrap lg:gap-0.5">
              {shown.map((section) => {
                const lit = onScreen === section.id;
                return (
                  <li key={section.id} className="min-w-0">
                    <a href={`#${section.id}`} aria-current={lit ? "location" : undefined}
                      className={cn("focusable relative flex min-w-0 items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm transition-colors motion-reduce:transition-none max-lg:ring-1 max-lg:ring-inset max-lg:ring-line",
                        lit ? "bg-panel-2 text-fg" : "text-muted hover:bg-panel-2/60 hover:text-fg")}>
                      {lit && <span aria-hidden className="absolute inset-y-1.5 left-0 hidden w-0.5 rounded-full bg-linear-to-b from-accent to-brand-magenta lg:block" />}
                      <Icon name={section.icon} size={14} className={lit ? "text-accent" : "opacity-80"} />
                      <span className="min-w-0 truncate">{section.title}</span>
                      {query && <span className="ml-auto font-mono text-2xs text-muted">{section.entries.length}</span>}
                    </a>
                    {lit && (
                      <ol className="ml-6 mt-0.5 hidden space-y-0.5 border-l border-line pl-2.5 lg:block">
                        {section.entries.map((entry) => (
                          <li key={entry.id}><a href={`#${entry.id}`} className="focusable block truncate rounded px-1.5 py-0.5 text-meta text-muted hover:text-fg">{entry.title}</a></li>
                        ))}
                      </ol>
                    )}
                  </li>
                );
              })}
            </ol>
          </nav>
        </aside>

        <div className="min-w-0 space-y-12">
          {shown.length === 0 ? (
            <p role="status" className="py-10 text-center text-sm text-muted">Nothing in the guide matches “{query}”.</p>
          ) : shown.map((section) => {
            const full = STUDIO_GUIDE.find((row) => row.id === section.id)!;
            return <GuideSectionView key={section.id} section={section} number={STUDIO_GUIDE.indexOf(full) + 1} whole={section.entries.length === full.entries.length} />;
          })}
        </div>
      </div>
    </div>
  );
}
