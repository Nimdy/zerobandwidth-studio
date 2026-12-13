"use client";

import type { HTMLAttributes, ReactNode } from "react";
import { Button, PanelTitle, PILL, Spinner, WELL } from "@/components/ui/primitives";
import { Notice } from "@/components/ui/workbench";
import { cn } from "@/lib/utils";
import { serviceDescription, serviceRequired, serviceState, type ComfyCondition, type SystemService } from "@/lib/system/system-health";

/**
 * ONE SERVICE, AS A ROW OF THE STACK (System page, 2026-11-16; a stack since the overhaul of 2026-11-17): what it is,
 * what it is for in one line, whether it is installed and running, and its switches. A lit rule down the row's left
 * edge carries its state beside the words that say it. The switches only REPORT a choice to the page, which asks before
 * a stop or restart and sends the one request it always sent (POST /api/system/service {id, action}); the row shows the
 * command while it runs and its output after. The registry's operating notes and the port stay one press away for an
 * expert. The studio app and the GPU worker sit in the same stack as rows with no switches (BuiltInRow).
 */

/** `recover` is the Spark's ComfyUI only: the guardian's start of a unit that runs and does not answer (POSTed as start). */
export type ServiceAction = "start" | "stop" | "restart" | "recover";

/** The last command run from this page, kept until the next one. */
export interface ServiceCommand {
  readonly id: string;
  readonly action: ServiceAction;
  readonly ok: boolean;
  /** The CLI form and the script's last lines, as the route returned them. */
  readonly text: string;
}

/** A row's state, as its rule and its word wear it. */
export type StackTone = "good" | "warm" | "muted" | "accent";

const RULE: Record<StackTone, string> = {
  good: "bg-good shadow-[0_0_14px_var(--color-good)]",
  warm: "bg-warm shadow-[0_0_14px_var(--color-warm)]",
  muted: "bg-line-strong",
  accent: "bg-accent shadow-[0_0_14px_var(--color-accent)]",
};
const INK: Record<StackTone, string> = { good: "text-good", warm: "text-warm", muted: "text-muted", accent: "text-accent" };

/** The stack's one row: the glass, and the lit rule down its left edge. */
function StackRow({ tone, className, children, ...rest }: HTMLAttributes<HTMLElement> & { tone: StackTone }) {
  return (
    <article className={cn("zb-sys-glass relative min-w-0 scroll-mt-24 overflow-hidden rounded-2xl py-4 pl-5 pr-4", className)} {...rest}>
      <span aria-hidden className={cn("absolute inset-y-3 left-0 w-1 rounded-r-full", RULE[tone])} />
      {children}
    </article>
  );
}

const RUNNING_WORD: Record<ServiceAction, string> = { start: "Starting…", stop: "Stopping…", restart: "Restarting…", recover: "Recovering…" };

/**
 * A SERVICE THAT RUNS ONLY WHEN IT IS NEEDED (owner, 2026-11-19: "why isnt this started? ... so are those broken?"). The
 * planner brain is started by the next planning pass while nothing is rendering, and the guardian stops it before a
 * still or a clip loads; stopped is its normal state between passes. Its row says "Resting" and why, not "Stopped".
 */
const ON_DEMAND: Readonly<Record<string, string>> = {
  planner: "It starts by itself for the next planning pass while nothing is rendering, and stills and clips stop it to keep its memory free. Nothing to do here.",
};
const resting = (service: SystemService) => serviceState(service) === "stopped" && ON_DEMAND[service.id] !== undefined;

function rowTone(service: SystemService, acting: ServiceAction | null, condition: ComfyCondition | null = null): StackTone {
  if (acting) return "accent";
  if (condition) return condition.tone;
  const state = serviceState(service);
  return state === "running" ? "good" : state === "stopped" && serviceRequired(service.id) ? "warm" : "muted";
}

function StateWord({ service, acting, condition }: { service: SystemService; acting: ServiceAction | null; condition: ComfyCondition | null }) {
  const state = serviceState(service);
  const tone = rowTone(service, acting, condition);
  const word = acting ? RUNNING_WORD[acting]
    : condition ? condition.word
      : state === "running" ? "Running" : resting(service) ? "Resting" : state === "stopped" ? "Stopped" : "Not installed";
  const busy = acting !== null || (condition?.transitional ?? false);
  return (
    <span data-service-state={acting ? `${acting}ing` : condition ? condition.kind : state} className={cn("inline-flex shrink-0 items-center gap-1.5 text-2xs font-semibold uppercase tracking-wider", INK[tone])}>
      {busy ? <Spinner /> : <span aria-hidden className={cn("size-2 rounded-full", state === "missing" ? "border border-current" : "bg-current")} />}
      {word}
    </span>
  );
}

export function ServiceCard({ service, acting, disabled, lastCommand, heldReason, onAction, condition = null, plannerHold = null, onCheckAgain }: {
  service: SystemService;
  /** This card's command in flight, if any. */
  acting: ServiceAction | null;
  /** Any command in flight: one runs at a time, as it always has. */
  disabled: boolean;
  lastCommand: ServiceCommand | null;
  /** Why the route will refuse a start or restart right now (the planner's ledger rule), in its own words. */
  heldReason: string | null;
  onAction: (action: ServiceAction) => void;
  /**
   * THE SPARK'S COMFYUI (2026-11-23): what its unit and the guardian say it is doing, the switches that condition
   * offers (Start, Recover, Restart, Stop) and the guardian's refusal of them right now. Absent for every other
   * service, and for ComfyUI on any other machine, whose card reads as it always did.
   */
  condition?: ComfyCondition | null;
  /**
   * THE PLANNER'S HELD START (2026-11-24, the guard's active mode): the
   * guardian's reason and the hold's end, shown with "Check again now" while
   * its one early check is left. The guardian decides; the button only asks.
   */
  plannerHold?: { readonly reason: string; readonly until: string; readonly earlyCheck: boolean } | null;
  onCheckAgain?: () => void;
}) {
  const state = serviceState(service);
  const { purpose, notes } = serviceDescription(service.description);
  const titleId = `service-${service.id}-name`;
  const actions: readonly ServiceAction[] = state === "missing" ? [] : condition ? condition.actions : state === "stopped" ? ["start"] : ["restart", "stop"];
  /*
   * In the guard's active mode GET /api/system's refusal carries the held start
   * too, because `planner-server.sh --start` run by hand reads only that field
   * (review, 2026-11-24). The card says the hold once, as the hold, with its
   * Check again now; any other refusal (the GPU ledger's) is said as before.
   */
  const refusal = condition ? condition.heldReason : heldReason;
  const held = plannerHold && refusal?.startsWith(plannerHold.reason) ? null : refusal;
  return (
    <StackRow tone={rowTone(service, acting, condition)} id={`service-${service.id}`} aria-labelledby={titleId} data-service-card={service.id}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0 flex-[1_1_15rem]">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <PanelTitle as="h3" id={titleId} className="break-words">{service.name}</PanelTitle>
            <StateWord service={service} acting={acting} condition={condition} />
          </div>
          <p className="mt-0.5 text-meta leading-snug text-muted">{purpose}</p>
          {resting(service) && !acting && !heldReason && <p data-service-on-demand="" className="mt-1 text-meta leading-snug text-fg/80">{ON_DEMAND[service.id]}</p>}
          {condition && !acting && <p data-comfy-condition={condition.kind} className="mt-1 text-meta leading-snug text-fg/80">{condition.detail}</p>}
        </div>
        {actions.length > 0 && (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {actions.includes("start") && (
              <Button size="sm" variant="primary" data-service-action="start" aria-label={`Start ${service.name}`} disabled={disabled} onClick={() => onAction("start")}>▶ Start</Button>
            )}
            {actions.includes("recover") && (
              <Button size="sm" variant="primary" data-service-action="recover" aria-label={`Recover ${service.name}`} disabled={disabled} onClick={() => onAction("recover")}>⟲ Recover</Button>
            )}
            {actions.includes("restart") && (
                <Button size="sm" variant="subtle" data-service-action="restart" aria-label={`Restart ${service.name}`} disabled={disabled} onClick={() => onAction("restart")}>↻ Restart</Button>
            )}
            {actions.includes("stop") && (
                <Button size="sm" variant="danger" data-service-action="stop" aria-label={`Stop ${service.name}`} disabled={disabled} onClick={() => onAction("stop")}>■ Stop</Button>
            )}
          </div>
        )}
      </div>

      <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-2xs text-muted">
        <span className={cn(PILL, "px-2 py-0.5", serviceRequired(service.id) ? "text-fg" : null)}>{serviceRequired(service.id) ? "Required" : "Optional"}</span>
        <span className={cn(PILL, "px-2 py-0.5 font-mono")}>{service.port === null ? "local socket" : `port ${service.port}`}</span>
      </div>

      {acting && (condition
        ? <p className="mt-2.5 text-meta text-accent">The guardian is at work; a start or a restart can take up to four minutes.</p>
        : <p className="mt-2.5 text-meta text-accent">Running its control script; this can take a minute or two.</p>)}

      {plannerHold && !held && state !== "missing" && (
        <div className="mt-3 min-w-0" data-planner-hold="">
          <Notice tone="warning" title="Start held by the guardian">{`${plannerHold.reason} Held until ${plannerHold.until}.`}</Notice>
          {plannerHold.earlyCheck && onCheckAgain && (
            <div className="mt-2">
              <Button size="sm" variant="subtle" data-service-action="check" aria-label={`Check again now whether ${service.name} may start`} disabled={disabled} onClick={onCheckAgain}>⟳ Check again now</Button>
            </div>
          )}
        </div>
      )}

      {held && state !== "missing" && (
        <div className="mt-3 min-w-0">
          <Notice tone="warning" title={condition?.heldTitle ?? (state === "running" ? "A restart waits for the GPU" : "Start waits for the GPU")}>{held}</Notice>
        </div>
      )}

      {state === "missing" && (
        <div className="mt-3 min-w-0 space-y-1.5">
          <p className="text-meta text-fg/85">Not installed yet. To set it up, run this from the studio folder in a terminal:</p>
          <code className={cn(WELL, "block select-all whitespace-pre-wrap break-all px-2.5 py-2 font-mono text-2xs text-fg")}>{service.setupHint}</code>
        </div>
      )}

      {notes && (
        <details className="group mt-2.5 min-w-0 text-meta">
          <summary className="focusable cursor-pointer list-none text-muted hover:text-fg [&::-webkit-details-marker]:hidden">
            <span aria-hidden className="mr-1 inline-block transition-transform group-open:rotate-90 motion-reduce:transition-none">›</span>How it runs
          </summary>
          <p className="mt-1.5 leading-relaxed text-muted">{notes}</p>
        </details>
      )}

      {lastCommand && (
        <div data-service-output={lastCommand.ok ? "ok" : "failed"} className="mt-3 min-w-0">
          <p className={cn("text-2xs font-semibold uppercase tracking-wider", lastCommand.ok ? "text-good" : "text-danger")}>
            {lastCommand.ok ? "Last command finished" : "Last command failed"}
          </p>
          <pre className={cn(WELL, "mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words p-2.5 font-mono text-2xs leading-snug text-muted")}>{lastCommand.text}</pre>
        </div>
      )}
    </StackRow>
  );
}

/**
 * A ROW OF THE STACK WITH NO SWITCHES: the studio app (which cannot stop or restart itself from its own page) and the
 * GPU worker (which supersedes itself on a code change). Its state word, what it does, and any facts beneath.
 */
export function BuiltInRow({ id, name, state, purpose, note, children }: {
  id: string;
  name: string;
  state: { readonly word: string; readonly tone: StackTone; readonly title?: string };
  purpose: string;
  note?: string;
  children?: ReactNode;
}) {
  const titleId = `builtin-${id}-name`;
  return (
    <StackRow tone={state.tone} id={`builtin-${id}`} aria-labelledby={titleId} data-system-builtin={id}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-[1_1_15rem]">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <PanelTitle as="h3" id={titleId} className="break-words">{name}</PanelTitle>
            <span title={state.title} className={cn("inline-flex shrink-0 items-center gap-1.5 text-2xs font-semibold uppercase tracking-wider", INK[state.tone])}>
              <span aria-hidden className={cn("size-2 rounded-full", state.tone === "muted" ? "border border-current" : "bg-current")} />
              {state.word}
            </span>
          </div>
          <p className="mt-0.5 text-meta leading-snug text-muted">{purpose}</p>
        </div>
        <span className={cn(PILL, "shrink-0 px-2 py-0.5 text-2xs text-muted")}>Built in · no switch</span>
      </div>
      {children && <div className="mt-2.5 min-w-0">{children}</div>}
      {note && <p className="mt-2 text-meta text-muted/90">{note}</p>}
    </StackRow>
  );
}
