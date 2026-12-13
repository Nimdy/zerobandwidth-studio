"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/utils";
import { HelpTip } from "@/components/ui/workbench";
import { RiemannDiscover } from "@/components/rnd/riemann/riemann-discover";
import { RiemannOverview } from "@/components/rnd/riemann/riemann-overview";
import { RiemannData } from "@/components/rnd/riemann/riemann-data";
import { RiemannExperiments } from "@/components/rnd/riemann/riemann-experiments";
import { RiemannCompare } from "@/components/rnd/riemann/riemann-compare";
import { RiemannExports } from "@/components/rnd/riemann/riemann-exports";
import { RiemannEvidence } from "@/components/rnd/riemann/riemann-evidence";
import { useRiemannLab, type RiemannLabState } from "@/components/rnd/riemann/use-riemann-lab";
import { RIEMANN_VIEWS, RIEMANN_VIEW_COPY, linkNumber, parseRiemannLink, riemannHref, viewGroup, type RiemannLink, type RiemannView } from "@/lib/riemann/ui/links";
import { guideOf } from "@/lib/riemann/ui/discover";
import { describeRun, type CapabilitiesView, type StatusTone } from "@/lib/riemann/ui/view-model";
import type { ServerArtifact } from "@/lib/riemann/ui/bench";

/**
 * RIEMANN LAB (/rnd/riemann): the third R&D workspace beside the Generation and Forensics Labs. Three ways in (owner,
 * 2026-12-02): DISCOVER, the default, guided questions for anyone; ADVANCED, the research workstation (Atlas, Data,
 * Experiments, Compare, Exports, unchanged); and EVIDENCE, reachable from everywhere. One compact bar: the title, the
 * seven views as one icon mode switch grouped that way (a tablist with roving focus: ←/→, Home, End), the kernel chip (the host that executes and whether its CPU lane is busy), the arithmetic mode, and a
 * read-only "In:" line stating, notebook-style, what the open view is evaluating. Each view is deep-linked
 * (lib/riemann/ui/links.ts: ?view=, &run=, the Atlas's &t0=&t1=&s1=&sel=, Evidence's &evidence=&node=), with Back and
 * Forward landing on the view the address names.
 */

const ICON_PATHS: Readonly<Record<RiemannView, React.ReactNode>> = {
  discover: <><circle cx="8" cy="8" r="6" /><path d="m10.6 5.4-1.7 3.5-3.5 1.7 1.7-3.5z" fill="currentColor" fillOpacity=".35" /></>,
  overview: <><circle cx="8" cy="8" r="6" /><path d="M8 2v12M2 8h12" opacity=".5" /><circle cx="8" cy="5" r="1.2" fill="currentColor" /><circle cx="8" cy="10.5" r="1.2" fill="currentColor" /></>,
  data: <path d="M1.5 8h2l1.5-4 2 8 2-10 2 9 1.5-3h2" />,
  experiments: <><circle cx="3" cy="3" r="1.8" /><circle cx="13" cy="8" r="1.8" /><circle cx="3" cy="13" r="1.8" /><path d="M4.6 3.8 11.3 7.2M4.6 12.2l6.7-3.4" /></>,
  compare: <><path d="M2 14V2M2 14h12" /><circle cx="6" cy="9" r="1.3" fill="currentColor" /><circle cx="9" cy="6" r="1.3" fill="currentColor" /><circle cx="12.5" cy="4" r="1.3" fill="currentColor" /></>,
  exports: <><rect x="1.5" y="5" width="4" height="6" rx="1" /><rect x="10.5" y="4" width="4" height="8" rx="1" /><path d="M5.5 8h5M8.5 6l2 2-2 2" /></>,
  evidence: <><circle cx="8" cy="8" r="6" /><circle cx="8" cy="8" r="2.3" /><path d="M8 2v3.7M13.2 11l-3.2-1.8M2.8 11 6 9.2" /></>,
};

function connectionChip(capabilities: CapabilitiesView): { tone: StatusTone; label: string } {
  switch (capabilities.connection) {
    case "loading": return { tone: "waiting", label: "Reading capabilities" };
    case "disconnected": return { tone: "bad", label: "Disconnected" };
    case "refused": return { tone: "bad", label: "Refused by request policy" };
    case "unavailable": return { tone: "waiting", label: "Capabilities unavailable" };
    default: return capabilities.enabled === false ? { tone: "waiting", label: "Disabled on this installation" } : { tone: "good", label: "Connected" };
  }
}

/** The kernel chip: the executing host and its CPU lane, from capabilities and the run list (never guessed). */
export function kernelText(capabilities: CapabilitiesView, lab: Pick<RiemannLabState, "runs">): { tone: StatusTone; host: string | null; lane: string } {
  const chip = connectionChip(capabilities);
  if (capabilities.connection !== "ready" || capabilities.enabled === false) return { tone: chip.tone, host: null, lane: chip.label };
  const active = lab.runs.phase === "ready" ? lab.runs.runs.filter((run) => describeRun(run).active).length : null;
  return {
    tone: active ? "active" : "good",
    host: capabilities.host.label ?? capabilities.host.id ?? "host not reported",
    lane: active === null ? "CPU lane not read" : active ? `CPU lane busy · ${active} run${active === 1 ? "" : "s"}` : "CPU lane idle",
  };
}

/** The read-only "In:" line: what the open view evaluates, in notebook notation (state from the address, never invented). */
export function contextLine(link: RiemannLink, lab: Pick<RiemannLabState, "computed">): string {
  switch (link.view) {
    case "discover": return `Discover[ ${guideOf(link.guide).short} ]`;
    case "overview": {
      const zeros = lab.computed.phase === "ready" ? lab.computed.zeros?.count ?? null : null;
      const window = link.t0 !== null && link.t1 !== null ? `t ∈ [${linkNumber(link.t0)}, ${linkNumber(link.t1)}]` : "t ∈ default window";
      return `Z(t), ${window}${link.s1 !== null ? `, σ ≤ ${linkNumber(link.s1, 3)}` : ""}  ·  ${zeros ? `ρₙ for n ≤ ${zeros.toLocaleString("en-US")}` : "no zeros computed"}${link.sel !== null ? `  ·  ρ${link.sel}` : ""}`;
    }
    case "evidence": return link.evidence === "lineage" ? `Lineage[ ${link.node ?? "every hypothesis, theorem and computation"} ]` : link.evidence === "proofs" ? "Catalog[ theorems, sources ]" : `Trace[ ${link.run ?? "choose a run"} ]`;
    case "data": return "Inspect[ source bytes ]";
    case "experiments": return `Hypothesis[ ${link.hypothesis} ]`;
    case "compare": return `Result[ ${link.run ?? "latest results"} ]`;
    case "exports": return `Pack[ source → .zre${link.run ? `, run ${link.run.slice(0, 8)}` : ""} ]`;
  }
}

function ModeSwitch({ value, onChange }: { value: RiemannView; onChange: (view: RiemannView) => void }) {
  const index = Math.max(0, RIEMANN_VIEWS.indexOf(value));
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const step = ({ ArrowRight: 1, ArrowLeft: -1 } as Record<string, number | undefined>)[event.key];
    const next = event.key === "Home" ? 0 : event.key === "End" ? RIEMANN_VIEWS.length - 1 : step !== undefined ? (index + step + RIEMANN_VIEWS.length) % RIEMANN_VIEWS.length : -1;
    if (next < 0) return;
    event.preventDefault();
    onChange(RIEMANN_VIEWS[next]);
    (event.currentTarget.querySelectorAll<HTMLElement>("[role=tab]")[next])?.focus();
  };
  return (
    <div role="tablist" aria-label="Riemann Lab views" onKeyDown={onKeyDown} className="flex min-w-0 max-w-full gap-0.5 overflow-x-auto rounded-xl border border-line bg-bg/60 p-[3px]">
      {RIEMANN_VIEWS.map((id, i) => {
        const on = id === value;
        /* The group marks between Discover, the Advanced workstation and Evidence (words for sight; each tab names itself). */
        const opensGroup = i > 0 && viewGroup(id) !== viewGroup(RIEMANN_VIEWS[i - 1]);
        return (
          <React.Fragment key={id}>
          {opensGroup && <span aria-hidden className="mx-1 flex shrink-0 items-center gap-1.5 self-center text-2xs font-bold uppercase tracking-[0.14em] text-muted/80"><span className="h-4 w-px bg-line" />{viewGroup(id) === "advanced" ? <span className="max-sm:hidden">Advanced</span> : null}</span>}
          <button type="button" role="tab" id={`riemann-view-tab-${id}`} aria-selected={on} aria-controls="riemann-view-panel" tabIndex={on ? 0 : -1} onClick={() => onChange(id)}
            className={cn("focusable flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-meta font-semibold transition-colors",
              on ? "bg-gradient-to-b from-accent/15 to-brand-violet/15 text-fg shadow-[inset_0_0_0_1px_rgba(34,204,255,0.45)]" : "text-muted hover:text-fg")}>
            <svg aria-hidden viewBox="0 0 16 16" className="size-[15px]" fill="none" stroke="currentColor" strokeWidth={1.4}>{ICON_PATHS[id]}</svg>
            <span className={cn(!on && "max-sm:sr-only")}>{RIEMANN_VIEW_COPY[id].label}</span>
          </button>
          </React.Fragment>
        );
      })}
    </div>
  );
}

export function RiemannLab({ initial }: { initial: RiemannLink }) {
  const router = useRouter();
  const [link, setLink] = React.useState<RiemannLink>(initial);
  const linkRef = React.useRef(link);
  linkRef.current = link;
  const [chosenArtifact, setChosenArtifact] = React.useState<ServerArtifact | null>(null);

  const onRunChosen = React.useCallback((runId: string | null) => {
    const next = { ...linkRef.current, run: runId };
    linkRef.current = next;
    setLink(next);
    router.replace(riemannHref(next), { scroll: false });
  }, [router]);
  const lab = useRiemannLab({ initialRun: initial.run, onRunChosen });

  /** Move to a view or subview: a new history entry for a view change, a replacement for a subview tweak. */
  const go = (next: Partial<RiemannLink>, mode: "push" | "replace" = "push") => {
    const merged = { ...linkRef.current, ...next };
    linkRef.current = merged;
    setLink(merged);
    if ("run" in next) lab.follow(merged.run);
    router[mode](riemannHref(merged), { scroll: false });
  };

  /* BACK AND FORWARD SHOW THE VIEW THE ADDRESS NAMES, and the run it names. */
  const follow = lab.follow;
  React.useEffect(() => {
    const view = globalThis.window;
    if (!view?.addEventListener) return;
    const back = () => {
      const parsed = parseRiemannLink(new URLSearchParams(view.location.search));
      linkRef.current = parsed;
      setLink(parsed);
      follow(parsed.run);
    };
    view.addEventListener("popstate", back);
    return () => view.removeEventListener("popstate", back);
  }, [follow]);

  const capabilities = lab.capabilities;
  const kernel = kernelText(capabilities, lab);
  const uploadedId = lab.upload.phase === "done" ? lab.upload.artifact?.artifactId ?? null : null;
  const selectedArtifact = (chosenArtifact && lab.inputs.find((item) => item.artifactId === chosenArtifact.artifactId)) ?? chosenArtifact
    ?? (uploadedId ? lab.inputs.find((item) => item.artifactId === uploadedId) ?? null : null) ?? lab.inputs[0] ?? null;
  const copy = RIEMANN_VIEW_COPY[link.view];
  const context = contextLine(link, lab);
  const dot: Record<StatusTone, string> = { good: "bg-good shadow-[0_0_0_3px_rgba(44,239,199,0.15)]", active: "bg-accent shadow-[0_0_0_3px_rgba(34,204,255,0.18)]", waiting: "bg-warm", stopping: "bg-warm", bad: "bg-danger", neutral: "bg-muted" };

  return (
    /* THE RADIO BAR IS FIXED OVER THE PAGE'S LAST 2.5rem (--transport-h). The layout's --page-end clears it at the
       scroll end; on top of that the lab keeps its own room below the last panel, and every control scrolled into view
       (keyboard focus, a link to a run) stops above the bar rather than under it: a finished run's Download button sat
       under ZB RADIO in the 2026-12-01 journey. */
    <section aria-label="Riemann Lab" data-workspace="riemann" data-view={link.view}
      className="w-full min-w-0 space-y-3.5 pb-[calc(var(--transport-h)_+_2rem)] [&_a]:scroll-mb-[calc(var(--transport-h)_+_1.5rem)] [&_button]:scroll-mb-[calc(var(--transport-h)_+_1.5rem)] [&_input]:scroll-mb-[calc(var(--transport-h)_+_1.5rem)] [&_select]:scroll-mb-[calc(var(--transport-h)_+_1.5rem)]">
      <header className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2.5">
        <div className="flex min-w-0 items-baseline gap-3">
          <h1 className="flex items-baseline gap-1.5 text-xl font-semibold tracking-tight text-fg">
            <span aria-hidden className="font-normal italic text-accent" style={{ fontFamily: "'STIX Two Math', 'Cambria Math', C059, Georgia, serif" }}>ζ</span>Riemann Lab
          </h1>
          <span className="text-meta text-muted max-sm:hidden">mathematics · algorithms · evidence</span>
          <HelpTip label="Riemann Lab">
            <span className="block text-fg">Explore the mathematics. Test a finite hypothesis. Preserve the evidence.</span>
            <span className="mt-1.5 block text-muted">ZeroBandwidth Riemann Engine (ZRE): governed computations of ζ, Z(t) and the primes on this host; whole-file packing with exact restoration; frozen research methods; and the formal sources behind them — each with its own evidence. Nothing here proves the Riemann Hypothesis.</span>
          </HelpTip>
        </div>
        <ModeSwitch value={link.view} onChange={(view) => go({ view }, "replace")} />
        <div className="flex min-w-0 flex-wrap items-center gap-2 2xl:ml-auto">
          <span role="status" className="inline-flex h-7 max-w-full items-center gap-2 rounded-full border border-line bg-panel/60 px-2.5 text-meta text-muted">
            <span aria-hidden className={cn("size-[7px] shrink-0 rounded-full", dot[kernel.tone])} />
            {kernel.host ? <>Kernel <b className="font-semibold text-fg">{kernel.host}</b> · {kernel.lane}</> : <>{kernel.lane}</>}
          </span>
          {/* The arithmetic and the notebook line are workstation detail: Discover leaves them out (they stay on every Advanced view and Evidence). */}
          {link.view !== "discover" && <>
          <span className="inline-flex h-7 items-center gap-1 rounded-full border border-line bg-panel/60 px-2.5 text-meta text-muted" title="ζ, Z(t), li and R are evaluated in IEEE binary64 with stated error bounds or estimates; ψ(x) and the Schoenfeld band are enclosed in 64-bit-precision dyadic interval arithmetic.">
            binary64 · <b className="font-semibold text-fg">64-bit</b> intervals
            <span className="sr-only"> (ζ, Z(t), li and R are evaluated in IEEE binary64 with stated error bounds or estimates; ψ(x) and the Schoenfeld band are enclosed in 64-bit-precision dyadic interval arithmetic.)</span>
          </span>
          <p aria-label={`Current expression: ${context}`} className="flex h-[30px] min-w-0 max-w-full items-center gap-2 overflow-hidden rounded-lg border border-line-strong/70 bg-bg/80 px-3 font-mono text-meta text-muted max-sm:w-full sm:w-[22rem] 2xl:w-[26rem]">
            <span className="shrink-0 text-accent">In:</span><span className="min-w-0 truncate" title={context}>{context}</span>
          </p>
          </>}
        </div>
      </header>
      <div role="tabpanel" id="riemann-view-panel" aria-labelledby={`riemann-view-tab-${link.view}`} tabIndex={-1} className="min-w-0 rounded-sm">
        <h2 className="sr-only">{copy.label}: {copy.question}</h2>
        {link.view === "discover" && <RiemannDiscover link={link} capabilities={capabilities} lab={lab} go={go} />}
        {link.view === "overview" && <RiemannOverview link={link} capabilities={capabilities} lab={lab} go={go} />}
        {link.view === "data" && <RiemannData capabilities={capabilities} lab={lab} selected={selectedArtifact}
          onUpload={(file) => { setChosenArtifact(null); void lab.uploadFile(file); }} onSelect={setChosenArtifact} onExport={(artifact) => { setChosenArtifact(artifact); go({ view: "exports" }); }}
          onExperiment={(hypothesis) => go({ view: "experiments", hypothesis })} onStudio={() => go({ view: "exports", source: "studio" })} />}
        {link.view === "experiments" && <RiemannExperiments hypothesisId={link.hypothesis} capabilities={capabilities} lab={lab} onHypothesis={(hypothesis) => go({ hypothesis }, "replace")}
          onData={() => go({ view: "data" })} onReport={(runId) => go({ view: "compare", run: runId })} onEvidence={(runId) => go({ view: "evidence", evidence: "execution", run: runId })} />}
        {link.view === "compare" && <RiemannCompare runs={lab.runs} lab={lab} runId={link.run} onRun={(runId) => go({ run: runId }, "replace")} onOpen={(runId) => go({ view: "exports", run: runId })} onDesign={() => go({ view: "experiments", hypothesis: "H-CMP-1" })} />}
        {link.view === "exports" && <RiemannExports capabilities={capabilities} selected={selectedArtifact} lab={lab} runs={lab.runs} onSelect={setChosenArtifact} onData={() => go({ view: "data" })} onReport={(runId) => go({ view: "compare", run: runId })} initialSource={link.source} />}
        {link.view === "evidence" && <RiemannEvidence view={link.evidence} onView={(evidence) => go({ evidence }, "replace")} node={link.node} onNode={(node) => go({ node }, "replace")}
          runs={lab.runs} lab={lab} onOpenResult={(runId) => go({ view: "compare", run: runId })} />}
      </div>
    </section>
  );
}
