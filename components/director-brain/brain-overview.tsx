"use client";
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { Button, Spinner, PanelTitle, PANEL_1 } from "@/components/ui/primitives";
import { BrainCopy } from "@/components/director-brain/brain-copy";
import { BRAIN_LABEL, BrainFacts, BrainNote, BrainSection, BrainStat, BrainStatus, type BrainKitTone } from "@/components/director-brain/brain-ui";
import type { DirectorBrainOverview } from "@/lib/director/brain-overview-server";

/**
 * THE DIRECTOR BRAIN'S OVERVIEW (2026-11-30): the Director as it runs right now, read from the server at request time
 * (`/api/director/brain/overview`). It is RUNTIME HEALTH: an online model, a recent good turn or a healthy capture say
 * nothing about whether the Director is qualified; development maturity is the Maturity view's, from the versioned
 * evidence. Nothing here is a score.
 */

type Go = (view: "architecture" | "live" | "routing" | "maturity") => void;
/** Counts by category as labelled bars: every bar is a real count of the recent turns, its label and number beside it. */
function Bars({ rows, total, tone = "accent", label }: { rows: readonly (readonly [string, number])[]; total: number; tone?: BrainKitTone; label: string }) {
  if (!rows.length) return <p className="text-sm text-muted">None.</p>;
  const max = Math.max(1, total);
  return (
    <ul aria-label={label} className="space-y-1.5">
      {rows.map(([key, n]) => (
        <li key={key} className="grid grid-cols-[minmax(7rem,15rem)_minmax(3rem,1fr)_auto] items-center gap-3 text-sm">
          <span className="text-fg [overflow-wrap:anywhere]">{key}</span>
          <span aria-hidden className="h-2 rounded-full bg-line/40"><span className={cn("block h-2 rounded-full", tone === "good" ? "bg-good/80" : tone === "warm" ? "bg-warm/80" : tone === "violet" ? "bg-brand-violet/80" : "bg-accent/80")} style={{ width: `${(n / max) * 100}%` }} /></span>
          <span className="whitespace-nowrap text-right tabular-nums text-muted">{`${n} of ${total}`}</span>
        </li>
      ))}
    </ul>
  );
}
const ORIGIN_WORDS: Readonly<Record<string, string>> = { production: "Artist (production)", evaluation: "Evaluation", experiment: "Experiment", unknown: "Origin not recorded" };
const entries = (record: Readonly<Record<string, number>>) => Object.entries(record).sort((a, b) => b[1] - a[1]);

export function overviewText(o: DirectorBrainOverview): string {
  return [
    `Director Brain overview, read ${o.readAt}`,
    `Serving: ${o.build.servedRevision ?? "unknown revision"} (${o.build.slot ?? "no slot"}, build ${o.build.buildId ?? "unknown"})`,
    `Semantic reading: switch ${o.config.semantic}, planning ${o.config.semanticPlanning}; available now: ${o.semanticAvailable.now ? "yes" : "no"} (${o.semanticAvailable.why})`,
    `Models: ${o.models.map(m => `${m.name} ${m.running ? "running" : m.installed ? "installed, not running" : "not installed"}`).join("; ")}`,
    `Activity: ${o.activity.queueItems} queued item(s); ${o.activity.runningTurns} running turn(s)`,
    `Recent ${o.recent.turns} turns: ${entries(o.recent.byState).map(([k, v]) => `${k} ${v}`).join(", ")}; model invoked ${o.recent.modelInvoked}; withheld ${o.recent.withheld}; sentences removed ${o.recent.sentencesRemoved}`,
    `Capture: ${o.capture.enabled ? "on" : "off"}, ${o.capture.rows} stored turns, ${o.capture.retentionDays} days / ${o.capture.retentionRows} rows, ${o.capture.maxEvents} events max; dropped in recent: ${o.capture.recentDropped}`,
    `Coverage: ${o.coverage.operations} operations, ${o.coverage.semanticReachable} reachable by the semantic reading, ${o.coverage.unsupported} unsupported topics, ${o.coverage.typedExceptions} typed exceptions; ${o.coverage.subsystems} subsystems (${o.coverage.instrumented} instrumented)`,
    "Runtime health only: this is not a qualification statement.",
  ].join("\n");
}

export function BrainOverview({ onGo }: { onGo: Go }) {
  const [data, setData] = useState<DirectorBrainOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    let alive = true;
    setError(null);
    void (async () => {
      try {
        const response = await fetch("/api/director/brain/overview", { cache: "no-store" });
        const body = await response.json().catch(() => null) as DirectorBrainOverview | { error?: string } | null;
        if (!alive) return;
        if (!response.ok || !body || !("schema" in body)) throw new Error(body && "error" in body && body.error ? body.error : `The overview could not be read (HTTP ${response.status}).`);
        setData(body);
      } catch (cause) { if (alive) setError(cause instanceof Error ? cause.message : "The overview could not be read."); }
    })();
    return () => { alive = false; };
  }, [nonce]);
  if (error) return <div className={cn(PANEL_1, "space-y-2 px-5 py-4")}><p role="alert" className="text-sm text-warm">{error}</p><Button size="xs" variant="subtle" onClick={() => setNonce(n => n + 1)}>Try again</Button></div>;
  if (!data) return <p className="flex items-center gap-2 px-2 py-8 text-sm text-muted" role="status"><Spinner /> Reading the Director&apos;s current state…</p>;
  const o = data;
  const sinceWords = o.recent.since ? new Date(o.recent.since).toLocaleString() : null;
  return (
    <div className="space-y-5" data-brain-overview="">
      <BrainNote tone="warm" className="flex flex-wrap items-start justify-between gap-3">
        <span className="min-w-0 flex-[1_1_30rem]">
          <strong className="text-fg">Runtime health is not development evidence.</strong> This page reads what runs now. A model answering its health check, a good recent turn or a healthy capture does not mean the Director is qualified. Its qualification, evaluations and known limits are in <button type="button" className="focusable text-accent underline underline-offset-2" onClick={() => onGo("maturity")}>Development evidence</button>, from the versioned records.
        </span>
        <span className="flex flex-wrap gap-1"><BrainCopy text={overviewText(o)} label="Copy overview" /><Button size="xs" variant="subtle" onClick={() => setNonce(n => n + 1)}>Read again</Button></span>
      </BrainNote>

      <section aria-label="Running now" className="grid gap-px overflow-hidden rounded-xl border border-line bg-line/60 lg:grid-cols-3">
        <div className="space-y-3 bg-panel px-5 py-4">
          <p className={BRAIN_LABEL}>Semantic reading</p>
          <BrainStatus size="md" tone={o.semanticAvailable.now ? "good" : "warm"} glyph={o.semanticAvailable.now ? "check" : "slash"}>{o.semanticAvailable.now ? "Available now" : "Not available now"}</BrainStatus>
          <p className="text-sm leading-6 text-fg">{o.semanticAvailable.why}</p>
          <BrainFacts rows={[
            { k: "Semantic switch", v: `${o.config.semantic} (ZB_DIRECTOR_SEMANTIC)` },
            { k: "Planning phase", v: o.config.semanticPlanning },
            { k: "Typed writes", v: o.config.typedWordsAsCards ? "offered as cards" : "run directly (switch off)" },
            { k: "Hardware", v: o.config.hardwareProfile },
          ]} />
        </div>
        <div className="space-y-3 bg-panel px-5 py-4">
          <p className={BRAIN_LABEL}>Models</p>
          <ul className="space-y-3">
            {o.models.map(model => (
              <li key={model.id} className="space-y-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-fg">{model.name}</span>
                  <BrainStatus tone={model.running ? "good" : model.installed ? "warm" : "muted"} glyph={model.running ? "dot" : "ring"}>{model.running ? "running" : model.installed ? "installed, not running" : "not installed"}</BrainStatus>
                </span>
                <span className="block break-words text-xs leading-5 text-muted">{model.role}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="space-y-4 bg-panel px-5 py-4">
          <p className={BRAIN_LABEL}>Serving and activity</p>
          <BrainFacts rows={[
            { k: "Revision", v: o.build.servedRevision ?? "not recorded (a development server)", mono: !!o.build.servedRevision },
            { k: "Slot", v: o.build.slot ?? "no slot" },
            { k: "Build", v: o.build.buildId ?? "unknown build", mono: !!o.build.buildId },
            { k: "Read at", v: new Date(o.readAt).toLocaleString() },
          ]} />
          <div className="grid grid-cols-2 gap-4">
            <BrainStat value={o.activity.queueReadable ? o.activity.queueItems : "?"} label={!o.activity.queueReadable ? "the queue could not be read" : o.activity.comfyReadable ? "items in the work queue" : "items on the ledger (ComfyUI's own queue could not be read)"} />
            <BrainStat value={o.activity.runningTurns} label="Director turns running" />
          </div>
          {entries(o.activity.kinds).length > 0 && <p className="text-xs text-muted">{entries(o.activity.kinds).map(([k, v]) => `${v} ${k}`).join(" · ")}</p>}
        </div>
      </section>

      <section aria-labelledby="brain-overview-recent" className={cn(PANEL_1, "space-y-4 px-5 py-4")}>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <PanelTitle as="h2" id="brain-overview-recent" className="text-base text-fg">{`The last ${o.recent.turns} captured turns`}</PanelTitle>
            <p className="text-xs text-muted">{`Every origin, from the trace store${sinceWords ? `, since ${sinceWords}` : ""}. Counts only: none of this is a quality score.`}</p>
          </div>
          <Button size="sm" variant="subtle" onClick={() => onGo("live")}>Open the Trace inspector</Button>
        </div>
        <div className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
          <BrainStat value={o.recent.modelInvoked} label={`of ${o.recent.turns} used a conversation model`} />
          <BrainStat value={o.recent.withheld} label="had an answer withheld" tone={o.recent.withheld ? "warm" : undefined} />
          <BrainStat value={o.recent.sentencesRemoved} label="sentences removed by claim checks" tone={o.recent.sentencesRemoved ? "warm" : undefined} />
          <BrainStat value={o.recent.notDelivered} label="not delivered" tone={o.recent.notDelivered ? "danger" : undefined} />
        </div>
        <div className="grid gap-6 xl:grid-cols-3">
          <BrainSection title="How they ended"><Bars label="Turns by state" rows={entries(o.recent.byState)} total={o.recent.turns} tone="good" /></BrainSection>
          <BrainSection title="Who made them"><Bars label="Turns by origin" rows={entries(o.recent.byOrigin).map(([key, n]) => [ORIGIN_WORDS[key] ?? key, n] as const)} total={o.recent.turns} tone="violet" /></BrainSection>
          <BrainSection title="The branch that answered"><Bars label="Turns by answering branch" rows={entries(o.recent.byBranch)} total={o.recent.turns} /></BrainSection>
        </div>
      </section>

      <div className="grid gap-px overflow-hidden rounded-xl border border-line bg-line/60 lg:grid-cols-3">
        <section aria-label="Capability coverage" className="space-y-3 bg-panel px-5 py-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2"><PanelTitle as="h2" className="text-base text-fg">Capability coverage</PanelTitle><Button size="xs" variant="ghost" onClick={() => onGo("routing")}>Open Capabilities and routing</Button></div>
          <div className="grid grid-cols-2 gap-4">
            <BrainStat value={o.coverage.operations} label="operations the Director can start (the catalogue)" />
            <BrainStat value={`${o.coverage.semanticReachable} of ${o.coverage.operations}`} label="reachable by the semantic reading" />
            <BrainStat value={o.coverage.unsupported} label="unsupported topics answered as such" />
            <BrainStat value={o.coverage.typedExceptions} label="typed confirmations that still run directly" tone="warm" />
          </div>
          <p className="text-xs leading-5 text-muted">Implemented is not available now: availability depends on the project&apos;s state, which Routing shows for a chosen project.</p>
        </section>
        <section aria-label="Architecture" className="space-y-3 bg-panel px-5 py-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2"><PanelTitle as="h2" className="text-base text-fg">Architecture</PanelTitle><Button size="xs" variant="ghost" onClick={() => onGo("architecture")}>Open the Architecture map</Button></div>
          <div className="grid grid-cols-2 gap-4">
            <BrainStat value={o.coverage.subsystems} label={`subsystems in ${o.coverage.groups} groups`} />
            <BrainStat value={`${o.coverage.instrumented} of ${o.coverage.subsystems}`} label="record trace events (the trace cannot see the rest)" />
          </div>
        </section>
        <section aria-label="Trace capture" className="space-y-3 bg-panel px-5 py-4">
          <PanelTitle as="h2" className="text-base text-fg">Trace capture</PanelTitle>
          <div className="flex flex-wrap items-center gap-2"><BrainStatus tone={o.capture.enabled ? "good" : "warm"} glyph={o.capture.enabled ? "dot" : "slash"}>{o.capture.enabled ? "Live capture on" : "Live capture off"}</BrainStatus></div>
          <div className="grid grid-cols-2 gap-4">
            <BrainStat value={o.capture.rows} label={`stored turn traces (${Math.round(o.capture.bytes / 1024)} KiB)`} />
            <BrainStat value={`${o.capture.recentLive} of ${o.capture.recentLive + o.capture.recentRecordedOnly}`} label="recent turns captured live" />
          </div>
          <ul className="space-y-1 text-xs leading-5 text-muted">
            <li>{`Kept ${o.capture.retentionDays} days, at most ${o.capture.retentionRows} turns, at most ${o.capture.maxEvents} events each.`}</li>
            <li className={o.capture.recentDropped ? "text-warm" : undefined}>{`${o.capture.recentDropped} events dropped at the bound in recent turns.`}</li>
            <li>{`Recorder time per turn: ${o.capture.recentOverheadMs === null ? "not recorded" : `${o.capture.recentOverheadMs} ms on average (recent live turns)`}.`}</li>
          </ul>
        </section>
      </div>
    </div>
  );
}
