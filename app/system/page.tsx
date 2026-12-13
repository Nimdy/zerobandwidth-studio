"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { Fact, Heading, PAGE_TITLE, Panel, PILL, SECTION_LABEL, SectionLabel, Spinner } from "@/components/ui/primitives";
import { toast } from "@/components/toast";
import { confirmDialog } from "@/components/confirm";
import { SystemCapabilities } from "@/components/system-capabilities";
import { HardwareTiles, readingSample, type ReadingSample } from "@/components/system/hardware-tiles";
import { BuiltInRow, ServiceCard, type ServiceAction, type ServiceCommand } from "@/components/system/service-card";
import {
  formatNumber,
  gpuWorkingPct,
  isSystemSnapshot,
  MACHINE_VERDICT_WORDS,
  machineFacts,
  machineName,
  machineVerdict,
  NOT_REPORTED,
  orderedServices,
  reported,
  serviceActionConfirmation,
  serviceRequired,
  serviceState,
  systemHealth,
  type ComfyCondition,
  type MachineVerdict,
  type SystemHealth,
  type SystemService,
  type SystemSnapshot,
} from "@/lib/system/system-health";
import { cn } from "@/lib/utils";

/**
 * SYSTEM — the platform's cockpit-within-the-cockpit: live hardware stats, every service with health + install state,
 * and start/stop/restart buttons that drive the SAME control scripts the command line uses. No terminal required to
 * run the stack.
 *
 * Redrawn 2026-11-16 for a first visit (owner: "the system page needs a UI UX overhaul"), and overhauled 2026-11-17
 * (owner: "the Systems Page as well overhaul and redesign ... cutting edge look and feel and amazing UX"). The page now
 * answers one question first, in the studio's language: a hero that names the machine and says whether it is ready,
 * working or needs you, with what is running on it right now and each thing to act on. Below it the hardware are live
 * instruments, and beside them (from 1536 px) the services are one stack: the studio app and the GPU worker, which have
 * no switches here, then each service with its switches. What this machine can make and every raw reading stay one
 * press away. The requests are the ones the page always sent: GET /api/system every 5 s, and POST
 * /api/system/service {id, action}; a stop or restart asks first and says what it interrupts.
 *
 * ON THE DGX SPARK COMFYUI'S SWITCHES ARE THE GUARDIAN'S (2026-11-23), not the command line's scripts: the route starts,
 * stops and restarts the zb-comfy unit through the orchestrator, and GET /api/system's `comfy` block says what the unit
 * and the guardian are doing. Its card reads that block (`comfyCondition`): stopped, crashed, at its crash limit,
 * starting, restarting, hung, held or in CODING mode, each in words, with the switches that condition offers (Start,
 * Recover, Restart, Stop) and the guardian's refusal of them right now. Recover sends the route's start.
 */

const POLL_MS = 5000;
/** Readings kept for the sparklines: two minutes at one poll every five seconds. */
const HISTORY = 24;
const DONE: Record<ServiceAction, string> = { start: "started", stop: "stopped", restart: "restarted", recover: "recovered" };
/* What each switch sends: Recover is the route's start, which restarts a Spark ComfyUI unit that runs and does not answer. */
const REQUEST: Record<ServiceAction, "start" | "stop" | "restart"> = { start: "start", stop: "stop", restart: "restart", recover: "start" };

export default function SystemPage() {
  const [snap, setSnap] = useState<SystemSnapshot | null>(null);
  const [readAt, setReadAt] = useState<number | null>(null);
  const [history, setHistory] = useState<ReadingSample[]>([]);
  const [busyAction, setBusyAction] = useState<string | null>(null); // "id:action"
  const [lastCommand, setLastCommand] = useState<ServiceCommand | null>(null);
  const [error, setError] = useState<string | null>(null);
  /*
   * Readings in a row the Spark's ComfyUI went unanswered while its unit ran (2026-11-23): one slow reply is not a
   * hang, so the page says "not answering" and offers Recover only from the second.
   */
  const [comfyMisses, setComfyMisses] = useState(0);

  const refresh = useCallback(async () => {
    try {
      const r = await fetch("/api/system", { cache: "no-store" });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const next: unknown = await r.json();
      if (!isSystemSnapshot(next)) throw new Error("Invalid system status response.");
      const at = Date.now();
      setSnap(next);
      setReadAt(at);
      setHistory((prev) => [...prev, readingSample(next, at)].slice(-HISTORY));
      setComfyMisses((prev) => (next.comfy && !next.comfy.answering && next.comfy.unit.activeState === "active" ? prev + 1 : 0));
      setError(null);
    } catch (cause) {
      setError(`System status could not refresh. ${cause instanceof Error ? cause.message : "Connection failed."}`);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const iv = setInterval(() => {
      // don't fight a running action's refresh
      if (!busyAction) void refresh();
    }, POLL_MS);
    return () => clearInterval(iv);
  }, [refresh, busyAction]);

  async function act(service: SystemService, action: ServiceAction) {
    /* A stop or restart interrupts work: say what, and run nothing unless the producer says yes. */
    const ask = serviceActionConfirmation(service, action, snap?.busy ?? null, snap?.platform?.profileId ?? null);
    if (ask && (await confirmDialog(ask)) !== true) return;
    const id = service.id;
    setBusyAction(`${id}:${action}`);
    setLastCommand(null);
    try {
      const r = await fetch("/api/system/service", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id, action: REQUEST[action] }),
      });
      const j = await r.json();
      setLastCommand({ id, action, ok: r.ok, text: `${id} --${REQUEST[action]}\n${j.output ?? j.error ?? ""}` });
      if (!r.ok) toast(j.error ?? j.output ?? `${action} failed`, "error");
      else toast(`${service.name} ${DONE[action]}.`, "success");
    } catch (e) {
      toast(e instanceof Error ? e.message : `${action} failed`, "error");
    } finally {
      setBusyAction(null);
      void refresh();
    }
  }

  /* "Check again now" on a held planner start: the guardian re-checks and decides; this only asks (2026-11-24). */
  async function checkAgain(service: SystemService) {
    setBusyAction(`${service.id}:start`);
    setLastCommand(null);
    try {
      const r = await fetch("/api/system/service", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: service.id, action: "check" }),
      });
      const j = await r.json();
      setLastCommand({ id: service.id, action: "start", ok: r.ok, text: `${service.id} --check\n${j.output ?? j.error ?? ""}` });
      if (!r.ok) toast(j.error ?? j.output ?? "check failed", "error");
      else toast(`${service.name} started.`, "success");
    } catch (e) {
      toast(e instanceof Error ? e.message : "check failed", "error");
    } finally {
      setBusyAction(null);
      void refresh();
    }
  }

  const health = systemHealth(snap, error, { comfyUnansweredPolls: comfyMisses });
  const services = snap ? orderedServices(snap.services) : [];
  const core = services.filter((s) => serviceRequired(s.id));
  const helpers = services.filter((s) => !serviceRequired(s.id));
  /* The Spark's ComfyUI switches are the guardian's (2026-11-23); everywhere else they run the command line's scripts. */
  const guarded = snap?.comfy != null;
  const card = (s: SystemService) => (
    <ServiceCard key={s.id} service={s}
      acting={busyAction?.startsWith(`${s.id}:`) ? (busyAction.slice(s.id.length + 1) as ServiceAction) : null}
      disabled={!!busyAction}
      lastCommand={lastCommand?.id === s.id ? lastCommand : null}
      heldReason={s.id === "planner" ? snap?.plannerStartRefusal ?? null : null}
      condition={s.id === "comfyui" ? health.comfy ?? null : null}
      plannerHold={s.id === "planner" ? snap?.plannerStartHold ?? null : null}
      onCheckAgain={s.id === "planner" ? () => void checkAgain(s) : undefined}
      onAction={(action) => void act(s, action)} />
  );

  return (
    <div data-system-page="" className="min-w-0 space-y-8 max-sm:-mx-1 sm:space-y-10">
      {/*
        THE PAGE'S HEADER, in the studio home's and the Canvas Studio's language: the crumb as an eyebrow, the title with
        its gradient word, one plain sentence of what the page is for, and the page's live state as a chip on the
        header's glass.
      */}
      <header className="flex flex-wrap items-end justify-between gap-x-10 gap-y-4">
        <div className="min-w-0 flex-[1_1_22rem]">
          <p className="flex min-w-0 flex-wrap items-center gap-x-2 text-meta font-semibold uppercase tracking-[0.3em]">
            <Link href="/projects" className="focusable text-accent hover:underline">Projects</Link>
            <span aria-hidden className="text-muted/60">›</span>
            <span className="text-fg/70">System</span>
          </p>
          <h1 className={cn(PAGE_TITLE, "mt-2")}>
            Your <span className="bg-linear-to-r from-accent via-brand-violet to-brand-magenta bg-clip-text text-transparent">machine</span>
          </h1>
          <p className="mt-1 max-w-3xl text-sm leading-relaxed text-muted">
            Is it ready, and what needs you? <span className="text-fg">{guarded
              ? "Live readings of the hardware, and the services the studio runs on with their switches (ComfyUI's through the guardian, the rest the command line's scripts)."
              : "Live readings of the hardware, and the services the studio runs on with their switches (the same scripts as the command line)."}</span>
          </p>
        </div>
        <LiveState reading={!snap && !error} paused={busyAction !== null} failing={error !== null} readAt={readAt} />
      </header>

      {error && <p role="alert" className="text-sm text-warm">{error} {snap ? "Showing the last successful status." : "Waiting for system status."}</p>}

      <MachineHero health={health} snap={snap} services={services} />

      {/*
        THE INSTRUMENTS AND THE STACK. From 1536 px the services are a rail beside the instruments, what this machine
        can make and every reading below the instruments; narrower, everything is one column in reading order.
      */}
      <div className="grid min-w-0 gap-x-8 gap-y-10 2xl:grid-cols-[minmax(0,1fr)_minmax(0,38rem)] 2xl:grid-rows-[auto_auto_1fr]">
        <section aria-labelledby="system-hardware" className="@container min-w-0 space-y-4 2xl:col-start-1 2xl:row-start-1">
          <SectionHead id="system-hardware" eyebrow="Live instruments" title="Hardware"
            blurb="This machine's readings, every 5 seconds, with the last two minutes beside each one." />
          <HardwareTiles snapshot={snap} history={history} />
        </section>

        <section aria-labelledby="system-services" className="@container min-w-0 space-y-4 2xl:col-start-2 2xl:row-span-3 2xl:row-start-1">
          <SectionHead id="system-services" eyebrow="The stack" title="Services"
            blurb={guarded
              ? "The programs the studio runs on, one switch at a time. ComfyUI's go through the guardian, which refuses while anything renders and says why; the others run the command line's control scripts."
              : "The programs the studio runs on. Start, stop and restart run the same control scripts as the command line, one at a time."} />
          {snap ? (
            <div className="min-w-0 space-y-5">
              <div className="min-w-0" data-system-stack="core">
                <SectionLabel>The core · nothing renders without these</SectionLabel>
                <div className="mt-2.5 grid min-w-0 gap-2.5 @4xl:grid-cols-2 @6xl:grid-cols-3">
                  <BuiltInRow id="studio" name="Studio app" state={error ? { word: "Last read failed", tone: "muted" } : { word: "Running", tone: "good" }}
                    purpose="The Next.js server behind this page and every route the studio calls."
                    note="Managed outside this page: it cannot stop or restart itself from here." />
                  {core.map(card)}
                  <WorkerRow snap={snap} />
                </div>
              </div>
              {helpers.length > 0 && (
                <div className="min-w-0" data-system-stack="helpers">
                  <SectionLabel>Helpers · optional, each adds one thing</SectionLabel>
                  <div className="mt-2.5 grid min-w-0 gap-2.5 @4xl:grid-cols-2 @6xl:grid-cols-3">{helpers.map(card)}</div>
                </div>
              )}
            </div>
          ) : (
            <p className="text-meta text-muted">{error ? "The services show here once the status can be read." : "Reading the services…"}</p>
          )}
        </section>

        <div className="min-w-0 2xl:col-start-1 2xl:row-start-2">
          <SystemCapabilities />
        </div>

        <EveryReading snap={snap} readAt={readAt} className="self-start 2xl:col-start-1 2xl:row-start-3" />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ header and sections */

/** The page's own state as a chip: reading, live, paused while a command runs, or retrying after a failed read. */
function LiveState({ reading, paused, failing, readAt }: { reading: boolean; paused: boolean; failing: boolean; readAt: number | null }) {
  if (reading) return <span className="zb-hdr-chip inline-flex items-center gap-2 rounded-full px-3.5 py-2 text-meta text-muted"><Spinner /> Reading…</span>;
  const live = !paused && !failing;
  return (
    <span className="zb-hdr-chip inline-flex min-w-0 max-w-full flex-wrap items-center gap-x-2 gap-y-0.5 rounded-full px-3.5 py-2 text-meta text-muted">
      <span aria-hidden className="relative flex size-2 shrink-0">
        {live && <span className="zb-hdr-halo absolute inset-0 rounded-full bg-good" />}
        <span className={cn("relative size-2 rounded-full", live ? "bg-good" : "bg-warm")} />
      </span>
      <span className="font-semibold text-fg/90">{paused ? "Paused while a command runs" : failing ? "Last read failed, retrying every 5 s" : "Live, every 5 s"}</span>
      {readAt !== null && <span className="font-mono text-2xs text-muted/90">{`read ${new Date(readAt).toLocaleTimeString()}`}</span>}
    </span>
  );
}

function SectionHead({ id, eyebrow, title, blurb }: { id: string; eyebrow: string; title: string; blurb: string }) {
  return (
    <div className="min-w-0">
      <p className="text-2xs font-semibold uppercase tracking-[0.3em] text-accent">{eyebrow}</p>
      <Heading as="h2" id={id} className="mt-1">{title}</Heading>
      <p className="mt-0.5 text-sm text-muted">{blurb}</p>
    </div>
  );
}

/* ------------------------------------------------------------------ the hero: is this machine ready */

/* The verdict's ink and the light behind it: calm cyan when ready, the brand's violet while working, warm when it
   needs you, the danger pink when it cannot be read. */
const VERDICT_INK: Record<MachineVerdict, string> = {
  reading: "from-fg to-muted",
  unread: "from-danger to-brand-magenta",
  ready: "from-good via-accent to-accent",
  working: "from-accent via-brand-violet to-brand-magenta",
  attention: "from-warm via-warm to-brand-magenta",
};
const VERDICT_LIGHT: Record<MachineVerdict, readonly [string, string]> = {
  reading: ["from-accent/15", "from-brand-violet/15"],
  unread: ["from-danger/25", "from-brand-magenta/20"],
  ready: ["from-good/20", "from-accent/20"],
  working: ["from-accent/25", "from-brand-magenta/25"],
  attention: ["from-warm/25", "from-brand-magenta/20"],
};
const VERDICT_DOT: Record<MachineVerdict, string> = {
  reading: "bg-muted",
  unread: "bg-danger",
  ready: "bg-good",
  working: "bg-accent",
  attention: "bg-warm",
};
const VERDICT_TONE: Record<MachineVerdict, "warm" | "danger" | undefined> = { reading: undefined, unread: "danger", ready: undefined, working: undefined, attention: "warm" };

function serviceDot(service: SystemService): string {
  const state = serviceState(service);
  return state === "running" ? "bg-good" : state === "stopped" ? (serviceRequired(service.id) ? "bg-warm" : "bg-muted") : "border border-muted";
}

/**
 * THE ONE ANSWER. The machine's name and its verdict as one sentence in display type ("DGX Spark is ready."), the
 * summary's headline beneath it, the machine in a few facts, and each thing to act on as a card under them, linked to
 * the service it concerns; beside it, what is running on the machine right now.
 */
function MachineHero({ health, snap, services }: { health: SystemHealth; snap: SystemSnapshot | null; services: readonly SystemService[] }) {
  const verdict = machineVerdict(health, snap);
  const name = machineName(snap);
  const [lightA, lightB] = VERDICT_LIGHT[verdict];
  const counts = health.services;
  const facts = !snap
    ? health.tone === "problem" ? "Trying again every 5 seconds." : "The first reading takes a few seconds."
    : [`${counts.running} of ${counts.total} services running`, counts.missing ? `${counts.missing} not installed` : null].filter(Boolean).join(" · ");
  return (
    <section aria-labelledby="system-summary" data-system-health={health.tone} data-system-verdict={verdict} data-tone={VERDICT_TONE[verdict]}
      className="zb-sys-glass relative isolate min-w-0 overflow-hidden rounded-3xl">
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
        <div className={cn("zb-home-drift absolute -left-1/4 -top-1/2 h-[170%] w-[65%] rounded-full bg-radial to-transparent blur-3xl", lightA)} />
        <div className={cn("zb-home-drift absolute -bottom-1/2 -right-1/4 h-[170%] w-[60%] rounded-full bg-radial to-transparent blur-3xl [animation-delay:-9s]", lightB)} />
        <div className="absolute inset-0 bg-[linear-gradient(to_right,var(--color-line)_1px,transparent_1px),linear-gradient(to_bottom,var(--color-line)_1px,transparent_1px)] [background-size:48px_48px] opacity-20 [mask-image:radial-gradient(ellipse_at_30%_40%,black_5%,transparent_70%)]" />
      </div>

      <div className="grid min-w-0 gap-8 p-5 sm:p-8 xl:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] xl:items-center xl:gap-12 2xl:px-10 2xl:py-9">
        <div className="min-w-0">
          <p className="flex items-center gap-2.5 text-meta font-semibold uppercase tracking-[0.3em] text-accent">
            <span aria-hidden className="relative flex size-2.5 shrink-0">
              {verdict !== "reading" && <span className={cn("zb-hdr-halo absolute inset-0 rounded-full", VERDICT_DOT[verdict])} />}
              <span className={cn("relative size-2.5 rounded-full", VERDICT_DOT[verdict])} />
            </span>
            This machine
          </p>
          {snap && (
            <p data-system-verdict-line="" className="mt-3 text-balance break-words text-4xl font-semibold leading-[1.02] tracking-tighter text-fg sm:text-6xl 2xl:text-7xl">
              {name}{" "}
              <span className={cn("bg-linear-to-r bg-clip-text pb-[0.06em] text-transparent", VERDICT_INK[verdict])}>{MACHINE_VERDICT_WORDS[verdict]}</span>.
            </p>
          )}
          {/* The summary's headline: the deck under the answer, or the answer itself before a first reading. Display
              type above the ramp, as the About page and the studio home set their heroes. */}
          <div role="status">
            <h2 id="system-summary"
              className={cn("break-words font-semibold", snap ? "mt-4 text-xl tracking-tight text-fg/90 sm:text-2xl" : "mt-3 text-3xl leading-tight tracking-tighter text-fg sm:text-5xl")}>
              {health.headline}
            </h2>
          </div>
          {snap ? (
            <ul aria-label="This machine" className="mt-4 flex min-w-0 flex-wrap gap-1.5">
              {machineFacts(snap).map((fact) => (
                <li key={fact} className={cn(PILL, "min-w-0 max-w-full truncate px-2.5 py-1 text-meta text-fg/85")}>{fact}</li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-sm text-muted">{facts}</p>
          )}

          {health.attention.length > 0 && (
            <div className="mt-6 min-w-0" data-system-attention="">
              <p className="text-2xs font-semibold uppercase tracking-wider text-warm">What needs you</p>
              <ul className="mt-2.5 grid min-w-0 gap-3 md:grid-cols-2">
                {health.attention.map((item) => {
                  const service = item.serviceId ? services.find((s) => s.id === item.serviceId) : undefined;
                  return (
                    <Panel as="li" level={2} tone="warm" key={item.id} data-attention={item.id} className="flex min-w-0 gap-3 p-3.5">
                      <span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-full bg-warm/15 text-sm text-warm">⚠</span>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-fg">{item.title}</p>
                        <p className="mt-0.5 break-words text-meta leading-snug text-muted">{item.detail}</p>
                        {service && (
                          <a href={`#service-${service.id}`} className="focusable mt-1.5 inline-flex items-center gap-1 text-meta font-semibold text-accent hover:underline">
                            Go to {service.name} <span aria-hidden>↓</span>
                          </a>
                        )}
                      </div>
                    </Panel>
                  );
                })}
              </ul>
            </div>
          )}
        </div>

        <RightNow snap={snap} services={services} facts={facts} comfy={health.comfy ?? null} />
      </div>
    </section>
  );
}

/** What is on the machine now: the GPU's work in the route's own words, the services at a glance, and the worker. */
function RightNow({ snap, services, facts, comfy }: { snap: SystemSnapshot | null; services: readonly SystemService[]; facts: string; comfy: ComfyCondition | null }) {
  if (!snap) return null;
  const worker = snap.workers?.gpu;
  const gpuBusyPct = gpuWorkingPct(snap);
  return (
    <Panel level={2} className="min-w-0 p-4 sm:p-5">
      <SectionLabel>Right now</SectionLabel>
      <ul className="mt-3 min-w-0 space-y-4">
        {/* The Spark's ComfyUI being restarted, started or stopped (2026-11-23): work in hand, nothing to press. */}
        {comfy?.transitional && (
          <li className="flex min-w-0 gap-3" data-system-comfy-now={comfy.kind}>
            <span aria-hidden className="zb-prod-pulse mt-1 size-2.5 shrink-0 rounded-full bg-accent" />
            <div className="min-w-0 text-meta leading-snug">
              <p className="text-sm font-semibold text-fg">{`ComfyUI · ${comfy.word}`}</p>
              <p className="mt-0.5 text-muted">{comfy.detail}</p>
            </div>
          </li>
        )}
        {snap.busy ? (
          <li className="relative flex min-w-0 gap-3 overflow-hidden" data-system-busy="">
            <span aria-hidden className="zb-prod-pulse mt-1 size-2.5 shrink-0 rounded-full bg-accent shadow-[0_0_10px_var(--color-accent)]" />
            <div className="min-w-0 text-meta leading-snug">
              <p className="text-sm font-semibold text-fg">Working now</p>
              <p className="mt-0.5 text-fg/85">{snap.busy} Expect slower audio and UI while it runs.</p>
              <span aria-hidden className="mt-2 block h-0.5 w-full overflow-hidden rounded-full bg-line/60">
                <span className="zb-prod-scan block h-full w-1/3 rounded-full bg-linear-to-r from-transparent via-accent to-transparent" />
              </span>
            </div>
          </li>
        ) : gpuBusyPct !== null ? (
          /* The ledger is clear but the GPU reads busy: say both, and claim no more than that. */
          <li className="flex min-w-0 gap-3" data-system-gpu-busy="">
            <span aria-hidden className="zb-prod-pulse mt-1 size-2.5 shrink-0 rounded-full bg-accent" />
            <div className="min-w-0 text-meta leading-snug">
              <p className="text-sm font-semibold text-fg">{`The GPU reads ${formatNumber(gpuBusyPct)}% busy`}</p>
              <p className="mt-0.5 text-muted">No render, training or other heavy job is queued or running, so something the queue does not track is using it.</p>
            </div>
          </li>
        ) : (
          <li className="flex min-w-0 gap-3">
            <span aria-hidden className="mt-1 size-2.5 shrink-0 rounded-full bg-good/80" />
            <div className="min-w-0 text-meta leading-snug">
              <p className="text-sm font-semibold text-fg">The queue is clear</p>
              <p className="mt-0.5 text-muted">No render, training or other heavy GPU job is queued or running.</p>
            </div>
          </li>
        )}

        <li className="flex min-w-0 gap-3">
          <span aria-hidden className="mt-1 size-2.5 shrink-0 rounded-full border border-line-strong" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-fg">Services</p>
            <p className="mt-0.5 text-meta text-muted">{facts}</p>
            {services.length > 0 && (
              <ul aria-label="Services at a glance" className="mt-2 flex min-w-0 flex-wrap gap-1.5">
                {services.map((service) => (
                  <li key={service.id} className="min-w-0 max-w-full">
                    <a href={`#service-${service.id}`} className={cn(PILL, "focusable inline-flex max-w-full items-center gap-1.5 px-2.5 py-1 text-meta text-fg/90 hover:border-line-strong")}>
                      <span aria-hidden className={cn("size-2 shrink-0 rounded-full", serviceDot(service))} />
                      <span className="truncate">{service.name}</span>
                      <span className="sr-only">{`: ${serviceState(service) === "running" ? "running" : serviceState(service) === "stopped" ? "stopped" : "not installed"}`}</span>
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </li>

        {worker && (
          <li className="flex min-w-0 gap-3">
            <span aria-hidden className={cn("mt-1 size-2.5 shrink-0 rounded-full", worker.running ? "bg-good" : "border border-muted")} />
            <div className="min-w-0 text-meta leading-snug">
              <p className="text-sm font-semibold text-fg">GPU worker <span className="font-normal text-muted">{worker.running ? "· loop running" : "· loop not running"}</span></p>
              <p className="mt-0.5 text-muted">{worker.running ? "It takes queued stills and clips one at a time." : "The queue is idle or its work has stalled: the work queue tells which."}</p>
            </div>
          </li>
        )}
      </ul>
    </Panel>
  );
}

/* ------------------------------------------------------------------ the durable worker, in the stack */

/*
 * THE DURABLE GPU WORKER (#83). "Did my change take effect" used to be answered by restarting the dev server and
 * hoping. The worker supersedes itself on a hot reload now, and this is where that is visible: the generation the
 * queue is owned by, when it last took code, and whether a loop is running. A loop that is not running is either an
 * idle queue or stalled work; this page cannot tell which, so it does not say.
 */
function WorkerRow({ snap }: { snap: SystemSnapshot }) {
  const worker = snap.workers?.gpu;
  return (
    <BuiltInRow id="worker" name="GPU worker"
      state={worker ? { word: worker.running ? "running" : "not running", tone: worker.running ? "good" : "muted", title: worker.running ? "loop running" : "Loop not running. Check the work queue to distinguish idle from stalled work." } : { word: NOT_REPORTED, tone: "muted" }}
      purpose={`Takes queued stills, clips and other GPU work one job at a time.${worker && !worker.running ? " Not running means the queue is idle or its work has stalled: check the work queue to tell which." : ""}`}>
      {worker ? (
        <dl className="flex flex-wrap gap-x-6 gap-y-1 text-meta">
          <WorkerFact label="Generation" value={formatNumber(worker.authoritative?.generation ?? worker.generation)} />
          <WorkerFact label="Took code" value={worker.authoritative?.updatedAt ? new Date(worker.authoritative.updatedAt).toLocaleTimeString() : NOT_REPORTED} />
          {worker.supersedes > 0 && <WorkerFact label="Superseded" value={`${worker.supersedes}× this process`} />}
        </dl>
      ) : (
        <p className="text-meta text-muted">This server did not report its worker.</p>
      )}
    </BuiltInRow>
  );
}

function WorkerFact({ label, value }: { label: string; value: string }) {
  return <div className="flex gap-1.5"><dt className="text-muted">{label}</dt><dd className="font-mono text-fg">{value}</dd></div>;
}

/* ------------------------------------------------------------------ every reading */

const yesNo = (value: boolean | null | undefined) => value === true ? "yes" : value === false ? "no" : NOT_REPORTED;
const text = (value: string | null | undefined) => value?.trim() ? value : NOT_REPORTED;
const unit = (value: number | null | undefined, suffix: string, places = 0) => reported(value) === null ? NOT_REPORTED : `${formatNumber(value, places)} ${suffix}`;
const when = (value: string | null | undefined) => value ? new Date(value).toLocaleString() : NOT_REPORTED;
const HOSTS: Record<string, string> = { wsl2: "WSL 2", "native-linux": "Linux", other: "other" };

function ReadingGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <p className={SECTION_LABEL}>{title}</p>
      <dl className="mt-1.5 space-y-1 text-meta">{children}</dl>
    </div>
  );
}

/** Every number the route returned, unrounded where it can be, for an expert checking the page against nvidia-smi or free. */
function EveryReading({ snap, readAt, className }: { snap: SystemSnapshot | null; readAt: number | null; className?: string }) {
  const gpu = snap?.gpu;
  const hw = snap?.hardware;
  const platform = snap?.platform;
  const worker = snap?.workers?.gpu;
  return (
    <details className={cn("zb-sys-glass group min-w-0 rounded-2xl", className)} data-system-readings="">
      <summary className="focusable flex cursor-pointer list-none items-center gap-3 rounded-2xl px-5 py-4 [&::-webkit-details-marker]:hidden">
        <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-lg border border-line font-mono text-meta text-accent">{"{ }"}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-fg">Every reading</span>
          <span className="block text-meta text-muted">The raw values behind this page, for checking against nvidia-smi or free</span>
        </span>
        <span aria-hidden className="shrink-0 text-lg text-muted transition-transform group-open:rotate-90 motion-reduce:transition-none">›</span>
      </summary>
      {!snap ? <p className="px-5 pb-5 text-meta text-muted">No reading yet.</p> : (
        <div className="grid min-w-0 grid-cols-1 gap-x-8 gap-y-5 border-t border-line/70 px-5 pb-5 pt-4 md:grid-cols-2 xl:grid-cols-4">
          <ReadingGroup title="This machine">
            <Fact label="Hardware profile" value={text(platform?.profileId)} mono />
            <Fact label="Profile qualified" value={yesNo(platform?.generationQualified)} />
            <Fact label="Architecture" value={text(platform?.arch)} />
            <Fact label="Host" value={platform?.topology ? HOSTS[platform.topology] ?? platform.topology : NOT_REPORTED} />
            <Fact label="Memory model" value={text(platform?.memoryModel)} />
            <Fact label="Compute capability" value={text(platform?.computeCapability)} />
            <Fact label="SM" value={text(platform?.sm)} mono />
            <Fact label="Usable pool" value={reported(platform?.physicalCapacityBytes) === null ? NOT_REPORTED : `${formatNumber((platform?.physicalCapacityBytes ?? 0) / 2 ** 30, 1)} GiB`} />
          </ReadingGroup>
          <ReadingGroup title="GPU (nvidia-smi)">
            <Fact label="Answering" value={yesNo(gpu?.available)} />
            <Fact label="Name" value={text(gpu?.name)} />
            <Fact label="Utilisation" value={unit(gpu?.utilGpu, "%")} />
            <Fact label="Memory controller" value={unit(gpu?.utilMem, "%")} />
            <Fact label="Memory used" value={unit(gpu?.memUsedMB, "MiB")} />
            <Fact label="Memory total" value={unit(gpu?.memTotalMB, "MiB")} />
            <Fact label="Memory used share" value={unit(gpu?.memUsedPct, "%")} />
            <Fact label="Memory kind" value={gpu?.memoryKind === "unified" ? "unified (from /proc/meminfo)" : text(gpu?.memoryKind)} />
            <Fact label="Temperature" value={unit(gpu?.tempC, "°C")} />
            <Fact label="Power draw" value={unit(gpu?.powerW, "W", 1)} />
            <Fact label="Power limit" value={unit(gpu?.powerLimitW, "W", 1)} />
            <Fact label="Fan" value={unit(gpu?.fanPct, "%")} />
            {gpu?.detail && <Fact label="Detail" value={gpu.detail} wrap />}
          </ReadingGroup>
          <ReadingGroup title="CPU, memory and disk">
            <Fact label="CPU" value={text(hw?.cpu.model)} />
            <Fact label="Cores" value={formatNumber(hw?.cpu.cores)} />
            <Fact label="Load, 1 minute" value={formatNumber(hw?.cpu.load1, 2)} />
            <Fact label="Load share" value={unit(hw?.cpu.loadPct, "%")} />
            <Fact label="RAM total" value={unit(hw?.ram.totalGB, "GB")} />
            <Fact label="RAM available" value={unit(hw?.ram.availableGB, "GB")} />
            <Fact label="RAM used, cache included" value={hw ? `${formatNumber(hw.ram.usedGB)} GB (${formatNumber(hw.ram.usedPct)}%)` : NOT_REPORTED} />
            <Fact label="Swap in use" value={unit(hw?.ram.swapUsedGB, "GB")} />
            <Fact label="Disk" value={hw?.disk ? `${hw.disk.usedGB} of ${hw.disk.totalGB} GB (${hw.disk.usedPct}%)` : NOT_REPORTED} />
            <Fact label="Disk mount" value={text(hw?.disk?.mount)} mono />
          </ReadingGroup>
          <ReadingGroup title="Worker and this page">
            <Fact label="Worker loop" value={worker ? (worker.running ? "running" : "not running") : NOT_REPORTED} />
            <Fact label="Generation" value={formatNumber(worker?.generation)} />
            <Fact label="Running generation" value={formatNumber(worker?.runningGeneration)} />
            <Fact label="Authoritative generation" value={formatNumber(worker?.authoritative?.generation)} />
            <Fact label="Supersedes" value={formatNumber(worker?.supersedes)} />
            <Fact label="Last superseded" value={when(worker?.lastSupersedeAt)} />
            <Fact label="Last retired" value={when(worker?.lastRetiredAt)} />
            <Fact label="Planner start" value={snap.plannerStartRefusal ? "held" : snap.plannerStartRefusal === null ? "allowed" : NOT_REPORTED} />
            <Fact label="Read from" value="GET /api/system every 5 s" mono />
            <Fact label="Last read" value={readAt === null ? NOT_REPORTED : new Date(readAt).toLocaleTimeString()} />
          </ReadingGroup>
        </div>
      )}
    </details>
  );
}
