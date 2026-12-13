"use client";

import Link from "next/link";
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "@/components/toast";
import { Icon } from "@/components/ui/icon";
import { Button, Heading, PAGE_TITLE, PILL, PINNED_1, Panel, PanelTitle, SECTION_LABEL, Select, TextInput, WELL, buttonClass, chipClass, optionTone } from "@/components/ui/primitives";
import {
  API_METHODS,
  areaAnchor,
  areaFamily,
  codeParts,
  commentParagraphs,
  commentSaysMore,
  filterApiReference,
  highlightParts,
  methodCounts,
  pathSegments,
  searchWords,
  type ApiAreaView,
  type ApiFilter,
  type ApiHandler,
  type ApiMethod,
  type ApiReference,
  type ApiRoute,
} from "@/lib/docs/api-reference";
import { cn } from "@/lib/utils";

/**
 * THE API REFERENCE (/docs/api, 2026-11-22; owner: "we have a [huge amount] of APIs we have built ... we need to complete
 * these"). Every route the studio serves, read from the route files by scripts/generate-api-reference.mjs, so the page
 * is the tree's own account of itself and cannot drift from it.
 *
 * The Tools pages' header (the crumb as an eyebrow, the title with its gradient word, one sentence, the counts on the
 * header's glass), then the routes by area. From 1280 px the search, the filters and the area index are a held column
 * beside the list, so finding a route never means scrolling back up; narrower, the filters lead and the area dropdown
 * stands in for the index. Each handler says what its own comment says, or that its description came from its file's
 * comment, or plainly that it has none yet. READ-ONLY: nothing here requests anything; every control filters, opens or
 * copies what the page already holds.
 */

const METHOD_TONE: Record<ApiMethod, string> = {
  GET: "border-accent/40 bg-accent/10 text-accent",
  HEAD: "border-line-strong text-muted",
  POST: "border-good/40 bg-good/10 text-good",
  PUT: "border-warm/40 bg-warm/10 text-warm",
  PATCH: "border-brand-violet/50 bg-brand-violet/10 text-brand-violet",
  DELETE: "border-danger/40 bg-danger/10 text-danger",
  OPTIONS: "border-line-strong text-muted",
};
const METHOD_DOT: Record<ApiMethod, string> = {
  GET: "bg-accent",
  HEAD: "bg-muted",
  POST: "bg-good",
  PUT: "bg-warm",
  PATCH: "bg-brand-violet",
  DELETE: "bg-danger",
  OPTIONS: "bg-muted",
};

const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

function MethodBadge({ method }: { method: ApiMethod }) {
  return (
    <span className={cn("inline-flex h-6 w-16 shrink-0 items-center justify-center rounded-md border font-mono text-2xs font-semibold tracking-wide", METHOD_TONE[method])}>
      {method}
    </span>
  );
}

/** Prose with its backtick spans as code and the search words marked. */
function Prose({ text, words }: { text: string; words: readonly string[] }) {
  return (
    <>
      {codeParts(text).map((part, index) => {
        const marked = highlightParts(part.text, words).map((piece, at) =>
          piece.hit ? <mark key={at} className="rounded-sm bg-warm/25 text-fg">{piece.text}</mark> : piece.text);
        return part.code
          ? <code key={index} className="rounded bg-panel-2 px-1 font-mono text-fg">{marked}</code>
          : <span key={index}>{marked}</span>;
      })}
    </>
  );
}

/** A route's URL with its params in their own ink and the search words marked. */
function RoutePath({ path, words }: { path: string; words: readonly string[] }) {
  return (
    <>
      {pathSegments(path).map((segment, index) => (
        <span key={index}>
          <span className="text-muted/60">/</span>
          <span className={segment.param ? "text-accent" : "text-fg"}>
            {highlightParts(segment.text, words).map((piece, at) =>
              piece.hit ? <mark key={at} className="rounded-sm bg-warm/25 text-fg">{piece.text}</mark> : piece.text)}
          </span>
          <wbr />
        </span>
      ))}
    </>
  );
}

/** The whole comment, as its writer laid it out: paragraphs, list lines kept, code spans as code. */
function CommentText({ comment }: { comment: string }) {
  return (
    <div className={cn(WELL, "mt-2 max-w-[110ch] space-y-2.5 p-3 text-meta leading-relaxed text-fg/90")}>
      {commentParagraphs(comment).map((paragraph, index) => (
        <p key={index}>
          {paragraph.map((line, at) => (
            <span key={at} className="block whitespace-pre-wrap break-words"><Prose text={line} words={[]} /></span>
          ))}
        </p>
      ))}
    </div>
  );
}

function HandlerRow({ route, handler, words }: { route: ApiRoute; handler: ApiHandler; words: readonly string[] }) {
  const [open, setOpen] = useState(false);
  const more = commentSaysMore(handler);
  const fileName = route.file.split("/").at(-1);
  return (
    <li data-api-handler={`${handler.method} ${route.path}`} data-doc-source={handler.docSource} className="grid min-w-0 grid-cols-[4rem_minmax(0,1fr)] items-start gap-x-3">
      <MethodBadge method={handler.method} />
      <div className="min-w-0 pt-0.5">
        {handler.summary ? (
          <p className="max-w-[110ch] text-sm leading-snug text-fg"><Prose text={handler.summary} words={words} /></p>
        ) : (
          <p className="text-sm leading-snug text-muted">No description yet.</p>
        )}
        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-2xs text-muted">
          <span className="font-mono" title={`${route.file}:${handler.line}`}>{fileName}:{handler.line}</span>
          {handler.docSource === "file" && (
            <><span aria-hidden>·</span><span>described by the file&apos;s comment (line {handler.docLine}), not one of its own</span></>
          )}
          {handler.docSource === "none" && (
            <><span aria-hidden>·</span><span className="text-warm/90">no <code className="font-mono">/** … */</code> above its export yet</span></>
          )}
          {more && (
            <button type="button" aria-expanded={open} onClick={() => setOpen((value) => !value)} className="focusable inline-flex items-center gap-1 rounded text-accent hover:underline">
              <span aria-hidden className={cn("transition-transform", open && "rotate-90")}>›</span>
              {open ? "Hide the full comment" : "The full comment"}
            </button>
          )}
        </p>
        {open && handler.comment && <CommentText comment={handler.comment} />}
      </div>
    </li>
  );
}

const RouteBlock = memo(function RouteBlock({ route, handlers, words }: { route: ApiRoute; handlers: readonly ApiHandler[]; words: readonly string[] }) {
  const [copied, setCopied] = useState(false);
  async function copyPath() {
    try {
      await navigator.clipboard.writeText(route.path);
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {
      toast(`The clipboard is not available here. The path is ${route.path}.`);
    }
  }
  const facts = [route.dynamic, route.runtime, route.maxDuration === null ? null : `maxDuration ${route.maxDuration}s`].filter(Boolean);
  const hidden = route.handlers.length - handlers.length;
  return (
    <li data-api-route={route.path} className="min-w-0 px-4 py-3.5 sm:px-5">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
        <PanelTitle as="h3" className="min-w-0 break-words font-mono"><RoutePath path={route.path} words={words} /></PanelTitle>
        {route.params.length > 0 && (
          <ul aria-label="Params" className="flex flex-wrap gap-1">
            {route.params.map((param) => <li key={param} className={cn(PILL, "px-2 py-px font-mono text-2xs text-accent/90")}>{param}</li>)}
          </ul>
        )}
        <button type="button" onClick={() => void copyPath()} aria-label={`Copy ${route.path}`} className={buttonClass("ghost", "xs", "ml-auto")}>
          {copied ? <span className="text-good">Copied</span> : "Copy path"}
        </button>
      </div>
      <p className="mt-0.5 break-all font-mono text-2xs text-muted/80">
        {route.file}{facts.length > 0 && <span className="text-muted/60"> · {facts.join(" · ")}</span>}
      </p>
      <ul className="mt-2.5 space-y-2.5">
        {handlers.map((handler) => <HandlerRow key={handler.method} route={route} handler={handler} words={words} />)}
      </ul>
      {hidden > 0 && <p className="mt-2 pl-[4.75rem] text-2xs text-muted">{`${count(hidden, "other method")} on this route ${hidden === 1 ? "is" : "are"} outside the filters.`}</p>}
    </li>
  );
});

function AreaSection({ view, words }: { view: ApiAreaView; words: readonly string[] }) {
  const anchor = areaAnchor(view.area.id);
  const undescribed = view.routes.reduce((sum, entry) => sum + entry.handlers.filter((handler) => handler.docSource === "none").length, 0);
  return (
    <section id={anchor} data-api-area={view.area.id} aria-labelledby={`${anchor}-heading`} className="min-w-0 scroll-mt-(--sticky-top)">
      <div className="mb-2.5 flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1 px-1">
        <Heading id={`${anchor}-heading`} className="font-mono">{view.area.id}</Heading>
        <span className="min-w-0 break-all font-mono text-meta text-muted">{view.area.prefix}</span>
        <span className="ml-auto text-meta tabular-nums text-muted">
          {count(view.routes.length, "route")} · {count(view.handlers, "handler")}
          {undescribed > 0 && <span className="text-warm"> · {undescribed} not described</span>}
        </span>
      </div>
      <Panel className="min-w-0 overflow-hidden">
        <ol className="divide-y divide-line/60">
          {view.routes.map((entry) => <RouteBlock key={entry.route.path} route={entry.route} handlers={entry.handlers} words={words} />)}
        </ol>
      </Panel>
    </section>
  );
}

function ReferenceStat({ label, value, note, tone = "neutral", children }: { label: string; value: string; note: string; tone?: "neutral" | "good" | "warm"; children?: ReactNode }) {
  return (
    <div className="zb-hdr-chip min-w-0 rounded-xl px-3 py-2 sm:min-w-[8rem]">
      <dt className={SECTION_LABEL}>{label}</dt>
      <dd className={cn("mt-0.5 font-mono text-lg font-semibold tabular-nums", tone === "good" ? "text-good" : tone === "warm" ? "text-warm" : "text-fg")}>{value}</dd>
      <dd className="text-2xs leading-snug text-muted">{note}</dd>
      {children}
    </div>
  );
}

/** The area dropdown's choices: every area, and a family (projects and its sub-areas) before its first member. */
function areaOptions(reference: ApiReference) {
  const members = new Map<string, number>();
  for (const area of reference.areas) {
    const top = area.id.split("/")[0];
    members.set(top, (members.get(top) ?? 0) + 1);
  }
  const options: { value: string; label: string }[] = [];
  const offered = new Set<string>();
  for (const area of reference.areas) {
    const [top, sub] = area.id.split("/");
    if ((members.get(top) ?? 0) > 1 && !offered.has(top)) {
      offered.add(top);
      const routes = reference.areas.filter((entry) => entry.id === top || entry.id.startsWith(`${top}/`)).reduce((sum, entry) => sum + entry.routes, 0);
      options.push({ value: areaFamily(top), label: `${top}, all ${members.get(top)} areas · ${routes}` });
    }
    options.push({ value: area.id, label: `${sub ? `${top} › ${sub}` : top} · ${area.routes}` });
  }
  return options;
}

export function ApiReferenceBrowser({ reference }: { reference: ApiReference }) {
  const [query, setQuery] = useState("");
  const [method, setMethod] = useState<ApiMethod | "all">("all");
  const [area, setArea] = useState("all");
  const [undescribedOnly, setUndescribedOnly] = useState(false);
  const [active, setActive] = useState<string | null>(null);
  const indexRef = useRef<HTMLElement>(null);
  const words = useMemo(() => searchWords(query), [query]);

  const filter: ApiFilter = useMemo(() => ({ query, method, area, undescribedOnly }), [query, method, area, undescribedOnly]);
  const view = useMemo(() => filterApiReference(reference, filter), [reference, filter]);
  const byMethod = useMemo(() => methodCounts(reference, { ...filter, method: "all" }), [reference, filter]);
  const undescribedHere = useMemo(() => filterApiReference(reference, { ...filter, undescribedOnly: true }).handlers, [reference, filter]);
  const options = useMemo(() => areaOptions(reference), [reference]);
  const methods = API_METHODS.filter((entry) => (reference.counts.byMethod[entry] ?? 0) > 0);
  const filtered = query.trim() !== "" || method !== "all" || area !== "all" || undescribedOnly;
  const clear = () => { setQuery(""); setMethod("all"); setArea("all"); setUndescribedOnly(false); };

  const { counts } = reference;
  const described = counts.documented.handler + counts.documented.file;
  const percent = (n: number) => (counts.handlers ? (n / counts.handlers) * 100 : 0);

  /* The index lights the area being read: the first section crossing a band near the top of the window. */
  const shownAreas = view.areas.map((entry) => entry.area.id).join("|");
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const sections = Array.from(document.querySelectorAll<HTMLElement>("[data-api-area]"));
    const crossing = new Set<string>();
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const id = (entry.target as HTMLElement).dataset.apiArea ?? "";
        if (entry.isIntersecting) crossing.add(id);
        else crossing.delete(id);
      }
      const first = sections.find((section) => crossing.has(section.dataset.apiArea ?? ""));
      if (first) setActive(first.dataset.apiArea ?? null);
    }, { rootMargin: "-18% 0px -70% 0px" });
    for (const section of sections) observer.observe(section);
    return () => observer.disconnect();
  }, [shownAreas]);

  /* Keep the lit area in view inside the index's own scroll, without moving the page. */
  useEffect(() => {
    const scroller = indexRef.current;
    const item = scroller?.querySelector<HTMLElement>("[aria-current='location']");
    if (!scroller || !item) return;
    const box = scroller.getBoundingClientRect();
    const rect = item.getBoundingClientRect();
    if (rect.top < box.top) scroller.scrollTop -= box.top - rect.top + 8;
    else if (rect.bottom > box.bottom) scroller.scrollTop += rect.bottom - box.bottom + 8;
  }, [active]);

  return (
    <div data-api-reference="" className="min-w-0 space-y-6 max-sm:-mx-1">
      {/*
        THE PAGE'S HEADER, in the Tools pages' language (Templates, Models, System): the crumb as an eyebrow, the title
        with its gradient word, one plain sentence, and the counts on the header's glass.
      */}
      <header className="flex flex-wrap items-end justify-between gap-x-10 gap-y-5">
        <div className="min-w-0 flex-[1_1_24rem]">
          <p className="flex min-w-0 flex-wrap items-center gap-x-2 text-meta font-semibold uppercase tracking-[0.3em]">
            <Link href="/projects" className="focusable text-accent hover:underline">Projects</Link>
            <span aria-hidden className="text-muted/60">›</span>
            <Link href="/docs" className="focusable text-accent hover:underline">Docs</Link>
            <span aria-hidden className="text-muted/60">›</span>
            <span className="text-fg/70">API</span>
          </p>
          <h1 className={cn(PAGE_TITLE, "mt-2")}>
            Every <span className="bg-linear-to-r from-accent via-brand-violet to-brand-magenta bg-clip-text text-transparent">route</span>, by what it does
          </h1>
          <p className="mt-1 max-w-3xl text-sm leading-relaxed text-muted">
            The HTTP API behind every screen, read from the route files themselves, so it is never out of date.{" "}
            <span className="text-fg">{described.toLocaleString("en-US")} of {counts.handlers.toLocaleString("en-US")} handlers say what they do.</span>{" "}
            The same reference is <code className="font-mono text-fg/80">docs/API.md</code> in the repository.
          </p>
        </div>
        <dl aria-label="The API" className="grid w-full min-w-0 grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap">
          <ReferenceStat label="Areas" value={counts.areas.toLocaleString("en-US")} note="parts of the URL" />
          <ReferenceStat label="Routes" value={counts.routes.toLocaleString("en-US")} note="one route file each" />
          <ReferenceStat label="Handlers" value={counts.handlers.toLocaleString("en-US")} note={methods.slice(0, 2).map((entry) => `${reference.counts.byMethod[entry]} ${entry}`).join(" · ")} />
          <ReferenceStat label="Not described" value={counts.documented.none.toLocaleString("en-US")} note={`of ${counts.handlers.toLocaleString("en-US")} have no comment yet`} tone={counts.documented.none ? "warm" : "good"}>
            <dd className="mt-1.5 flex h-1 w-full overflow-hidden rounded-full bg-line/70" title={`${counts.documented.handler} by their own comment, ${counts.documented.file} by their file's, ${counts.documented.none} not yet`}>
              <span className="h-full bg-good" style={{ width: `${percent(counts.documented.handler)}%` }} />
              <span className="h-full bg-good/45" style={{ width: `${percent(counts.documented.file)}%` }} />
            </dd>
          </ReferenceStat>
        </dl>
      </header>

      <div className="grid min-w-0 gap-6 xl:grid-cols-[20rem_minmax(0,1fr)] 2xl:grid-cols-[22rem_minmax(0,1fr)]">
        {/*
          THE HELD COLUMN, from 1280 px: search and filters over the area index, beside the list. A grid track of its
          own, so the list never scrolls under it. Narrower it is the block above the list, and the area dropdown
          stands in for the index.
        */}
        <aside aria-label="Find a route" className="min-w-0 space-y-3 xl:sticky xl:top-(--sticky-top) xl:flex xl:max-h-[calc(100dvh_-_var(--sticky-top)_-_var(--transport-h)_-_1rem)] xl:flex-col xl:self-start xl:space-y-0 xl:gap-3">
          <section aria-label="Filter the API" className="zb-about-glass flex min-w-0 shrink-0 flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl p-3 sm:p-4 xl:flex-col xl:items-stretch">
            <div className="relative min-w-0 flex-[1_1_18rem] xl:flex-none">
              <span aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted"><Icon name="search" size={14} /></span>
              <TextInput
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search paths and descriptions…"
                aria-label="Search paths and descriptions"
                className="pl-9"
              />
            </div>
            <div role="group" aria-label="Method" className="flex min-w-0 flex-wrap items-center gap-1.5">
              <span className={cn(SECTION_LABEL, "mr-0.5")}>Method</span>
              {(["all", ...methods] as const).map((option) => (
                <button key={option} type="button" data-method-filter={option} aria-pressed={method === option} onClick={() => setMethod(option)} className={chipClass(method === option, "xs")}>
                  {option !== "all" && <span aria-hidden className={cn("size-1.5 rounded-full", METHOD_DOT[option])} />}
                  {option === "all" ? "Any" : option}
                  <span className="font-mono text-3xs opacity-70">{byMethod.get(option) ?? 0}</span>
                </button>
              ))}
            </div>
            <div className="flex min-w-0 flex-wrap items-center gap-2 xl:flex-nowrap">
              <span className={SECTION_LABEL}>Area</span>
              <Select aria-label="Area" size="sm" inline value={area} onChange={(event) => setArea(event.target.value)} className="min-w-0 max-w-full flex-1 xl:w-full">
                <option value="all">Every area · {counts.routes}</option>
                {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </Select>
            </div>
            <button type="button" data-undescribed-filter="" aria-pressed={undescribedOnly} onClick={() => setUndescribedOnly((value) => !value)} className={chipClass(undescribedOnly, "xs", "self-start")}>
              <span aria-hidden className={cn("size-1.5 rounded-full", undescribedOnly ? "bg-accent" : "bg-warm")} />
              Not described yet
              <span className="font-mono text-3xs opacity-70">{undescribedHere}</span>
            </button>
            <p className="flex min-w-0 flex-wrap items-center gap-x-2 text-meta text-muted xl:border-t xl:border-line/60 xl:pt-3" aria-live="polite">
              {filtered
                ? <span><span className="font-mono text-fg">{view.handlers}</span> of {counts.handlers} handlers match, in {count(view.routes, "route")}</span>
                : <span>Showing all <span className="font-mono text-fg">{counts.handlers}</span> handlers in {count(counts.routes, "route")}</span>}
              {filtered && <Button variant="ghost" size="xs" onClick={clear}>Clear</Button>}
            </p>
          </section>

          {/* THE AREA INDEX: a link to each area the filters leave, the one being read lit. */}
          <nav ref={indexRef} aria-label="Areas" className={cn(PINNED_1, "hidden min-h-0 overflow-y-auto p-2 xl:block xl:flex-1")}>
            <p className={cn(SECTION_LABEL, "px-2 pb-1.5 pt-1")}>Areas · {view.areas.length}</p>
            <ol className="space-y-px">
              {view.areas.map((entry) => {
                const [top, sub] = entry.area.id.split("/");
                const lit = active === entry.area.id;
                return (
                  <li key={entry.area.id}>
                    <a href={`#${areaAnchor(entry.area.id)}`} aria-current={lit ? "location" : undefined} className={cn("focusable flex min-w-0 items-center justify-between gap-2 rounded-md px-2 py-1 font-mono text-meta transition-colors", optionTone(lit), sub && "pl-5")}>
                      <span className="truncate">{sub ? <><span aria-hidden className="text-muted/60">› </span>{sub}</> : top}</span>
                      <span className="shrink-0 tabular-nums opacity-70">{entry.handlers}</span>
                    </a>
                  </li>
                );
              })}
            </ol>
          </nav>
        </aside>

        <div className="min-w-0 space-y-8">
          {view.areas.map((entry) => <AreaSection key={entry.area.id} view={entry} words={words} />)}
          {view.areas.length === 0 && (
            <Panel tone="dashed" className="flex flex-wrap items-center gap-3 p-6 text-sm text-muted">
              No handler matches these filters.
              <Button variant="subtle" size="sm" onClick={clear}>Clear the filters</Button>
            </Panel>
          )}
        </div>
      </div>
    </div>
  );
}
