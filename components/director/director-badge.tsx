"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import { persistedHeaderChat } from "@/lib/director/chat-history";
import { ProjectDirectorConversation } from "@/components/director-chat";
import { DirectorQualityReviewCard } from "@/components/director/quality-review";
import type { DirectorQualityReviewReading } from "@/lib/director/quality-review-types";
import { CONTROL_SURFACE, PANEL_2 } from "@/components/ui/primitives";
import { useFilmCardStep, type PublishedFilmStep } from "@/components/director/use-film-card-step";
import { FILM_PATH } from "@/lib/director/film-next-step";
import { cn } from "@/lib/utils";

/**
 * The Operations Glass Box: the header ◈ → the flight check's quick popover →
 * the full glass box. It is the flight check, not the AI Director: the project
 * Director conversation is the AI Director, and the popover only embeds it
 * (wave 2, FR6: the button and its popover were both labelled "AI Director").
 * Design contract (the "Reddit post" spec): no black
 * boxes — every Director observation shows the full 5W: WHAT it found, WHY, WHEN,
 * WHERE in the workflow, and the EVIDENCE it used. A pipeline stepper and a
 * "next move" coach strip mean nobody is left guessing what to do next, and
 * every entry takes 👍/👎 so recommendations can improve while execution
 * remains an explicit operator decision in the normal guarded controls.
 *
 * VRAM note: the Director's checks are pure SQLite/CPU and its brain is a
 * CPU-only llama-server — safe to use mid-render; it never touches the GPU.
 */

type WorkflowStage = "audio" | "design" | "storyboard" | "keyframes" | "gate" | "animate" | "export" | "system";

interface LedgerRow {
  id: string;
  kind: string;
  severity: string | null;
  projectId: string | null;
  shotId: string | null;
  sceneNumber: number | null;
  title: string;
  thought: string | null;
  evidence: string[];
  recommendation: string | null;
  where: WorkflowStage | null;
  action?: { type: string } | null;
  status: string;
  reward: number | null;
  rewardNote: string | null;
  createdAt: string;
  updatedAt: string;
}

interface PipelineStage {
  id: WorkflowStage;
  label: string;
  state: "done" | "current" | "pending";
  findings: number;
  blocks: number;
  /** What "done" means at a stage that is done without being checked (lib/director/service.ts). */
  note?: string | null;
}

interface DirectorState {
  ledger: LedgerRow[];
  findings: LedgerRow[];
  pipeline: PipelineStage[];
  /** `film`: planned as a Film, so the Film's seven steps are shown, never the music-video pipeline (FR6). */
  project: { id: string; name: string; film?: boolean } | null;
  stats: { open: number; blocks: number; rewarded: number; corrected: number };
  evidenceEpoch: string;
  review: { state: "complete" | "not-run"; completedAt: string | null };
  qualityReview?: DirectorQualityReviewReading | null;
  authority?: { mode: "advisor" };
  heartbeat?: {
    intervalMs: number;
    lastRunAt: string | null;
    lastChangeAt: string | null;
    active: boolean;
    paused?: boolean;
    pausedReason?: "baseline";
  };
  brainOnline: boolean;
}

type ChatTurn = { role: "user" | "director"; text: string };

const STAGE_TINT: Record<WorkflowStage, string> = {
  audio: "#7b5cff",
  design: "#d85cff",
  storyboard: "#00d5ff",
  keyframes: "#2dd4ff",
  gate: "#e8c47f",
  animate: "#a855f7",
  export: "#2cefc7",
  system: "#8aa0c0",
};

const KIND_META: Record<string, { label: string; tint: string }> = {
  review: { label: "FLIGHT CHECK", tint: "#00d5ff" },
  observation: { label: "OBSERVED", tint: "#d85cff" },
  finding: { label: "FINDING", tint: "#e8c47f" },
  action: { label: "ACTION", tint: "#2cefc7" },
  "chat-user": { label: "YOU", tint: "#8aa0c0" },
  "chat-director": { label: "DIRECTOR", tint: "#00d5ff" },
  "project-chat-user": { label: "PROJECT CHAT", tint: "#8aa0c0" },
  "project-chat-director": { label: "PROJECT DIRECTOR", tint: "#00d5ff" },
};

function stamp(v: string): string {
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? v : d.toLocaleTimeString([], { hour12: false });
}

function ago(v: string): string {
  const ms = Date.now() - new Date(v).getTime();
  if (!Number.isFinite(ms) || ms < 0) return "";
  const m = Math.floor(ms / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h ago` : `${Math.floor(h / 24)}d ago`;
}

function StageChip({ where }: { where: WorkflowStage | null }) {
  if (!where) return null;
  const tint = STAGE_TINT[where];
  return (
    <span
      className="shrink-0 rounded-sm border px-1.5 py-0.5 font-mono text-3xs uppercase tracking-[0.12em]"
      style={{ borderColor: `${tint}55`, color: tint, background: `${tint}12` }}
    >
      {where}
    </span>
  );
}

function RewardButtons({ row, onFeedback }: { row: LedgerRow; onFeedback: (id: string, reward: number, note?: string) => void }) {
  const [noteFor, setNoteFor] = useState(false);
  const [note, setNote] = useState("");
  if (row.kind === "chat-user") return null;
  return (
    <span className="flex shrink-0 items-center gap-1">
      <button
        type="button"
        title="Useful observation or recommendation. Reinforce this"
        onClick={() => onFeedback(row.id, row.reward === 1 ? 0 : 1)}
        className={`focusable rounded border px-1.5 py-0.5 text-meta transition-colors ${row.reward === 1 ? "border-good bg-good/20 text-good" : "border-line/60 text-muted/60 hover:border-good/60 hover:text-good"}`}
      >
        👍
      </button>
      <button
        type="button"
        title="That's bad. Be more careful (add a note)"
        onClick={() => (row.reward === -1 ? onFeedback(row.id, 0) : setNoteFor(!noteFor))}
        className={`focusable rounded border px-1.5 py-0.5 text-meta transition-colors ${row.reward === -1 ? "border-danger bg-danger/20 text-danger" : "border-line/60 text-muted/60 hover:border-danger/60 hover:text-danger"}`}
      >
        👎
      </button>
      {noteFor && (
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              onFeedback(row.id, -1, note || undefined);
              setNoteFor(false);
              setNote("");
            }
          }}
          placeholder="what went wrong? ⏎"
          className="focusable w-44 rounded border border-danger/50 bg-bg/80 px-1.5 py-0.5 text-meta text-fg"
          autoFocus
        />
      )}
      {row.reward === -1 && row.rewardNote && (
        <span className="max-w-[160px] truncate text-2xs italic text-danger/80" title={row.rewardNote}>
          “{row.rewardNote}”
        </span>
      )}
    </span>
  );
}

/** The full 5W panel — the whole point of the glass box. */
function FiveW({ row }: { row: LedgerRow }) {
  const cells: { k: string; v: React.ReactNode }[] = [
    { k: "WHAT", v: <span className="text-fg [overflow-wrap:anywhere]">{row.title}</span> },
    {
      k: "WHY",
      v: row.thought ? <span className="text-muted [overflow-wrap:anywhere]">{row.thought}</span> : <span className="text-muted/50">—</span>,
    },
    {
      k: "WHEN",
      v: (
        <span className="font-mono text-muted">
          {new Date(row.createdAt).toLocaleString()} <span className="text-muted/60">· updated {ago(row.updatedAt)}</span>
        </span>
      ),
    },
    {
      k: "WHERE",
      v: (
        <span className="flex flex-wrap items-center gap-1.5">
          <StageChip where={row.where} />
          {row.sceneNumber != null && <span className="text-muted">scene {row.sceneNumber}</span>}
          {row.shotId && row.projectId && (
            <a href={`/telemetry?shot=${row.shotId}`} className="focusable text-accent underline decoration-accent/40 underline-offset-2 hover:decoration-accent">
              shot telemetry →
            </a>
          )}
        </span>
      ),
    },
    {
      k: "EVIDENCE",
      v: row.evidence.length ? (
        <ul className="space-y-0.5">
          {row.evidence.map((e) => (
            <li key={e} className="font-mono text-meta text-muted [overflow-wrap:anywhere]">
              <span className="mr-1 text-accent/60">▸</span>
              {/* The epoch marker is the checks' contract label, not a fact dated July: say what it is (2026-11-12 audit). */}
              {e.startsWith("director evidence epoch: ") ? `checks contract ${e.slice("director evidence epoch: ".length).replace(/:(\d{4}-\d{2}-\d{2})$/, " (in force since $1)")}` : e}
            </li>
          ))}
        </ul>
      ) : (
        <span className="text-muted/50">—</span>
      ),
    },
  ];
  return (
    <div className="mt-2 grid grid-cols-[76px_minmax(0,1fr)] gap-x-3 gap-y-1.5 border-t border-line/50 pt-2 text-xs">
      {cells.map(({ k, v }) => (
        <div key={k} className="contents">
          <span className="pt-px font-mono text-3xs uppercase tracking-[0.2em] text-accent/70">{k}</span>
          <div className="min-w-0">{v}</div>
        </div>
      ))}
      {row.recommendation && (
        <div className="contents">
          <span className="pt-px font-mono text-3xs uppercase tracking-[0.2em] text-warm/80">DO THIS</span>
          <div className="min-w-0 text-warm [overflow-wrap:anywhere]">{row.recommendation}</div>
        </div>
      )}
    </div>
  );
}

interface DeadLetterSite {
  site: string;
  count: number;
  lastAt: string;
}

/**
 * The dead-letter sites a finding offers as history. Only the RECOVERED form of the telemetry dead-letter finding
 * (severity info) carries them (lib/director/service.ts `checkDeadLetters`): a failure telemetry has not written past
 * may be current and is never offered as history, so a warn or block row offers nothing even if it carried the action.
 */
function deadLetterHistorySites(f: Pick<LedgerRow, "severity" | "action">): DeadLetterSite[] {
  if (f.severity !== "info") return [];
  const action = f.action as { type?: unknown; sites?: unknown } | null | undefined;
  if (action?.type !== "acknowledge-dead-letters" || !Array.isArray(action.sites)) return [];
  return action.sites.filter((s): s is DeadLetterSite =>
    Boolean(s) && typeof s.site === "string" && typeof s.count === "number" && typeof s.lastAt === "string");
}

/**
 * "Mark as history" for one recovered dead-letter site, behind a confirmation that names the site, its count and its
 * last failure. The route records an acknowledgement beside the counter and refuses (409, its words shown here) when
 * the counter no longer reads what this finding showed; after it records, the flight check runs again so the finding
 * leaves the list.
 */
function DeadLetterHistoryPress({ site, onAcknowledged }: { site: DeadLetterSite; onAcknowledged: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const markAsHistory = async () => {
    setSending(true);
    setRefusal(null);
    try {
      const res = await fetch("/api/system/telemetry-dead-letters", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "acknowledge", site: site.site, count: site.count, lastAt: site.lastAt }),
      });
      const answer = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        setRefusal(answer?.error ?? `Not marked: the route answered ${res.status}.`);
        return;
      }
      setConfirming(false);
      onAcknowledged();
    } catch {
      setRefusal("Not marked: the request did not reach the Studio.");
    } finally {
      setSending(false);
    }
  };
  if (!confirming) {
    return (
      <span className="flex min-w-0 flex-wrap items-center gap-2">
        <button
          type="button"
          aria-label={`Mark ${site.site} as history`}
          onClick={() => { setRefusal(null); setConfirming(true); }}
          className="focusable rounded-md border border-accent/60 bg-accent/10 px-2.5 py-1 text-meta font-semibold text-accent"
        >
          Mark as history
        </button>
        <span className="min-w-0 font-mono text-2xs text-muted [overflow-wrap:anywhere]">{site.site}</span>
      </span>
    );
  }
  return (
    <div role="group" aria-label={`Confirm marking ${site.site} as history`} className="w-full rounded-md border border-accent/40 bg-accent/5 px-3 py-2 text-xs">
      <p className="text-fg [overflow-wrap:anywhere]">
        Mark <span className="font-mono">{site.site}</span> as history? It failed {site.count} time(s), the last at{" "}
        <span className="font-mono">{site.lastAt}</span>.
      </p>
      <p className="mt-1 text-muted">
        The counter is not changed: its record of these failures is kept, and this acknowledgement is added to a kept
        history. A new failure at this site brings the finding back.
      </p>
      {refusal && <p className="mt-1 text-danger [overflow-wrap:anywhere]">{refusal}</p>}
      <div className="mt-2 flex gap-2">
        <button
          type="button"
          disabled={sending}
          onClick={() => void markAsHistory()}
          className="focusable rounded-md border border-accent/60 bg-accent/10 px-2.5 py-1 text-meta font-semibold text-accent disabled:opacity-50"
        >
          {sending ? "marking…" : "Mark as history"}
        </button>
        <button type="button" disabled={sending} onClick={() => setConfirming(false)} className="focusable rounded-md border border-line px-2.5 py-1 text-meta text-muted hover:text-fg disabled:opacity-50">
          Cancel
        </button>
      </div>
    </div>
  );
}

export function FindingCard({
  f,
  onFeedback,
  onAcknowledged = () => {},
}: {
  f: LedgerRow;
  onFeedback: (id: string, reward: number, note?: string) => void;
  /** After a dead letter is marked as history: the badge runs the flight check again. */
  onAcknowledged?: () => void;
}) {
  const [open, setOpen] = useState(true);
  const tint = f.severity === "block" ? "#ff4f8b" : f.severity === "warn" ? "#e8c47f" : "#8aa0c0";
  const historySites = deadLetterHistorySites(f);
  return (
    <div
      className={cn(PANEL_2, "min-w-0 shadow-[inset_0_1px_0_rgba(245,247,255,0.04)]")}
      style={{ borderLeft: `3px solid ${tint}` }}
    >
      <div className="flex min-w-0 items-center gap-2 px-3 py-2">
        <button type="button" onClick={() => setOpen(!open)} className="focusable flex min-w-0 flex-1 items-center gap-2 text-left">
          <span
            className="shrink-0 rounded-sm border px-1.5 py-0.5 font-mono text-3xs uppercase tracking-[0.15em]"
            style={{ borderColor: `${tint}66`, color: tint, background: `${tint}14` }}
          >
            {f.severity}
          </span>
          <StageChip where={f.where} />
          <span className="min-w-0 flex-1 text-sm font-semibold text-fg [overflow-wrap:anywhere]">{f.title}</span>
        </button>
        <RewardButtons row={f} onFeedback={onFeedback} />
      </div>
      {open && (
        <div className="px-3 pb-2.5">
          <FiveW row={f} />
          <div className="mt-2.5 flex flex-wrap gap-2">
            {historySites.map((site) => (
              <DeadLetterHistoryPress key={site.site} site={site} onAcknowledged={onAcknowledged} />
            ))}
            {f.action?.type && f.action.type !== "acknowledge-dead-letters" && (
              <span
                title="Advisor-only: use the normal guarded control surface when this action becomes available there."
                className="rounded-md border border-accent/40 bg-accent/10 px-2.5 py-1 text-meta font-semibold text-accent"
              >
                recommendation · {f.action.type}
              </span>
            )}
            <span className="text-2xs text-muted/70">
              This stays active until the current validator no longer emits it.
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

/** WHERE the project is: the pipeline stepper with findings pinned per stage. */
function PipelineStepper({ pipeline, compact }: { pipeline: PipelineStage[]; compact?: boolean }) {
  return (
    <div className="flex items-center gap-0 overflow-x-auto pb-1 pt-2.5">
      {pipeline.map((st, i) => {
        const tint = STAGE_TINT[st.id];
        const active = st.state === "current";
        return (
          <div key={st.id} className="flex shrink-0 items-center">
            {i > 0 && <div className={`h-px w-6 ${pipeline[i - 1].state === "done" ? "bg-accent/50" : "bg-line"} lg:w-9`} />}
            <div className="flex flex-col items-center gap-0.5 px-1" title={`${st.label}: ${st.state}${st.note ? ` (${st.note})` : ""}${st.findings ? ` · ${st.findings} finding(s)` : ""}`}>
              <div className="relative">
                <span
                  className={`block rounded-full border ${compact ? "h-2.5 w-2.5" : "h-3.5 w-3.5"}`}
                  style={{
                    borderColor: st.state === "pending" ? "rgba(120,140,170,0.4)" : tint,
                    background: st.state === "done" ? tint : active ? `${tint}33` : "transparent",
                    boxShadow: active ? `0 0 12px ${tint}88` : undefined,
                  }}
                />
                {st.findings > 0 && (
                  <span
                    className="absolute -right-2 -top-2 z-10 grid h-3.5 min-w-3.5 place-items-center rounded-full px-0.5 font-mono text-[8px] font-bold shadow-[0_0_0_2px_#060a12]"
                    style={{ background: st.blocks ? "#ff4f8b" : "#e8c47f", color: "#0a0a14" }}
                  >
                    {st.findings}
                  </span>
                )}
              </div>
              <span className={`font-mono text-[8px] uppercase tracking-[0.12em] ${active ? "text-fg" : st.state === "done" ? "text-muted" : "text-muted/50"}`}>
                {st.label}
              </span>
              {st.note && !compact && <span className="font-mono text-[8px] text-warm/80">{st.note}</span>}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/**
 * A FILM'S SEVEN STEPS (FR6): the workspace's own path (`FILM_PATH`), the current one the step the Director panel's header
 * published (`useFilmCardStep`). Never the music-video stages: a Film has no audio, gate or animate stage of its own.
 */
function FilmStepper({ step, compact }: { step: PublishedFilmStep | null; compact?: boolean }) {
  return (
    <div className="flex items-center gap-0 overflow-x-auto pb-1 pt-2.5" data-glass-box-film-steps="">
      {FILM_PATH.map((row, i) => {
        const number = i + 1, state = !step ? "pending" : number < step.number ? "done" : number === step.number ? "current" : "pending";
        return (
          <div key={row.tab} className="flex shrink-0 items-center">
            {i > 0 && <div className={`h-px w-6 ${state !== "pending" ? "bg-accent/50" : "bg-line"} lg:w-9`} />}
            <div className="flex flex-col items-center gap-0.5 px-1" title={`${row.name}: ${state}`}>
              <span className={`block rounded-full border ${compact ? "h-2.5 w-2.5" : "h-3.5 w-3.5"} ${state === "pending" ? "border-line" : "border-accent"} ${state === "done" ? "bg-accent" : state === "current" ? "bg-accent/30" : ""}`} />
              <span className={`font-mono text-[8px] uppercase tracking-[0.12em] ${state === "current" ? "text-fg" : state === "done" ? "text-muted" : "text-muted/50"}`}>{row.name}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** The stepper for this project: a Film's own seven steps, or the pipeline for every other project. */
function Stepper({ state, filmStep, compact }: { state: DirectorState; filmStep: PublishedFilmStep | null; compact?: boolean }) {
  return state.project?.film ? <FilmStepper step={filmStep} compact={compact} /> : <PipelineStepper pipeline={state.pipeline} compact={compact} />;
}

/** The neutral line for a Film when no Director panel has published its step (outside its workspace). */
export const GLASS_BOX_FILM_NO_STEP = "This film's next step is on its page and in the project Director conversation.";

/** The coach strip: exactly what to do next — nobody left guessing. */
function NextMove({ state, filmStep }: { state: DirectorState; filmStep: PublishedFilmStep | null }) {
  /*
   * A block always leads. A warn leads only when its stage is not already done (2026-11-12 audit): a "nothing to act
   * on unless…" advisory on a finished stage used to outrank the stage the project is actually on, sending the
   * producer back to a step the rail shows as done.
   */
  const doneStages = new Set(state.pipeline.filter((s) => s.state === "done").map((s) => s.id));
  const top =
    state.findings.find((f) => f.severity === "block") ??
    state.findings.find((f) => f.severity === "warn" && !doneStages.has(f.where as PipelineStage["id"])) ??
    null;
  const current = state.pipeline.find((s) => s.state === "current");
  const NEXT_STEP: Record<string, string> = {
    audio: "Load the song. Analysis drives scene timing and cuts.",
    design: "Declare the character and location sources the workflow should receive.",
    storyboard: "Build the board: scenes, shots, prompts, beat-sync.",
    /* Not "a batch goes through the quality gate": render batches are paused since 2026-11-23 (lib/recovery/authority.ts). */
    keyframes: "Render the keyframes: Generate all stills draws every shot whose still direction is accepted, or render one shot from its panel.",
    gate: "Look at each keyframe at full size. The gate's receipt, where there is one, is not your approval.",
    animate: "Animate the keyframes you are happy with.",
    export: "Assemble the final cut.",
  };
  return (
    <div className="flex min-w-0 items-center gap-3 rounded-lg border border-accent/25 bg-accent/5 px-3 py-2">
      <span className="shrink-0 font-mono text-3xs uppercase tracking-[0.25em] text-accent">next move</span>
      {state.review.state === "not-run" ? (
        <span className="min-w-0 text-sm text-warm">
          Current evidence check has not run. Use “re-check” before interpreting the finding count.
        </span>
      ) : top ? (
        <span className="min-w-0 text-sm text-fg [overflow-wrap:anywhere]">
          <StageChip where={top.where} /> <span className="font-semibold">{top.recommendation ?? top.title}</span>
        </span>
      ) : (
        <span className="min-w-0 text-sm text-fg">
          Nothing blocks the next step.{" "}
          <span className="text-muted">{state.project?.film
            /* A Film's next step is its card's (FR6), never the music-video coach line. */
            ? filmStep ? `${filmStep.words} — ${filmStep.title}${filmStep.press ? ` · “${filmStep.press}”` : ""}` : GLASS_BOX_FILM_NO_STEP
            : current ? NEXT_STEP[current.id] : "Project complete. Export or start the next one."}</span>
        </span>
      )}
    </div>
  );
}

/** Markdown-lite for Director replies: **bold**, `code`, - bullets, paragraphs. */
function FormattedReply({ text }: { text: string }) {
  const renderInline = (line: string, key: number) => {
    const parts = line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).filter(Boolean);
    return (
      <span key={key}>
        {parts.map((part, i) =>
          part.startsWith("**") && part.endsWith("**") ? (
            <strong key={i} className="font-semibold text-fg">{part.slice(2, -2)}</strong>
          ) : part.startsWith("`") && part.endsWith("`") ? (
            <code key={i} className="rounded bg-bg/80 px-1 font-mono text-meta text-accent">{part.slice(1, -1)}</code>
          ) : (
            <span key={i}>{part}</span>
          ),
        )}
      </span>
    );
  };
  const blocks: React.ReactNode[] = [];
  let bullets: string[] = [];
  const flush = (key: string) => {
    if (!bullets.length) return;
    blocks.push(
      <ul key={key} className="my-1 space-y-0.5 pl-1">
        {bullets.map((b, i) => (
          <li key={i} className="flex gap-1.5">
            <span className="shrink-0 text-accent/70">▸</span>
            <span className="min-w-0">{renderInline(b, i)}</span>
          </li>
        ))}
      </ul>,
    );
    bullets = [];
  };
  text.split("\n").forEach((line, i) => {
    const t = line.trim();
    if (t.startsWith("- ") || t.startsWith("* ")) {
      bullets.push(t.slice(2));
    } else {
      flush(`ul-${i}`);
      if (t) blocks.push(<p key={`p-${i}`} className="my-0.5">{renderInline(t, i)}</p>);
    }
  });
  flush("ul-end");
  return <div className="[overflow-wrap:anywhere]">{blocks}</div>;
}

function Chat({
  compact,
  history,
  setHistory,
  projectId,
}: {
  compact?: boolean;
  history: ChatTurn[];
  setHistory: React.Dispatch<React.SetStateAction<ChatTurn[]>>;
  projectId: string | null;
}) {
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [thinking, setThinking] = useState<string[]>([]);
  const [draft, setDraft] = useState("");
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [history, thinking, draft]);

  const send = async () => {
    const message = input.trim();
    if (!message || busy) return;
    setInput("");
    setBusy(true);
    setThinking([]);
    setDraft("");
    setHistory((h) => [...h, { role: "user", text: message }]);
    let reply = "";
    try {
      const res = await fetch("/api/director/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message, ...(projectId ? { projectId } : {}) }),
      });
      if (!res.body) throw new Error(`HTTP ${res.status}`);
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.trim()) continue;
          try {
            const event = JSON.parse(line) as { type: string; text?: string };
            if (event.type === "status" && event.text) setThinking((t) => [...t, event.text!]);
            else if (event.type === "token" && event.text) {
              reply += event.text;
              setDraft(reply);
            }
          } catch {
            /* partial frame */
          }
        }
      }
      setHistory((h) => [...h, { role: "director", text: reply || "no reply" }]);
    } catch (e) {
      setHistory((h) => [...h, { role: "director", text: reply || (e instanceof Error ? e.message : "request failed") }]);
    } finally {
      setBusy(false);
      setThinking([]);
      setDraft("");
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className={`min-h-0 flex-1 space-y-2 overflow-auto pr-1 ${compact ? "max-h-48" : ""}`}>
        {history.length === 0 && (
          <p className={cn(PANEL_2, "px-3 py-2 text-xs leading-relaxed text-muted")}>
            Ask about wiring, status, or a shot. The findings on the left come from the deterministic checks; answers here
            come from the Director&apos;s chat brain, reading the same project.
          </p>
        )}
        {history.map((m, i) => (
          <div
            key={i}
            className={`rounded-lg px-3 py-2 text-xs leading-relaxed ${m.role === "user" ? "ml-8 border border-line/70 bg-panel-2/40 text-fg" : "mr-8 border border-accent/25 bg-accent/5 text-fg"}`}
          >
            <span className="mb-0.5 block font-mono text-3xs uppercase tracking-[0.2em] text-muted/70">
              {m.role === "user" ? "you" : "◈ director"}
            </span>
            {m.role === "user" ? <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">{m.text}</span> : <FormattedReply text={m.text} />}
          </div>
        ))}
        {busy && (
          <div className="mr-8 space-y-1 rounded-lg border border-accent/25 bg-accent/5 px-3 py-2">
            <span className="block font-mono text-3xs uppercase tracking-[0.2em] text-muted/70">◈ director · working</span>
            {thinking.map((t, i) => (
              <p key={i} className={`font-mono text-2xs ${i === thinking.length - 1 && !draft ? "text-accent" : "text-muted/70"}`}>
                {i === thinking.length - 1 && !draft ? <span className="animate-pulse">▮ </span> : "· "}
                {t}
              </p>
            ))}
            {draft && (
              <div className="border-t border-line/40 pt-1 text-xs leading-relaxed">
                <FormattedReply text={draft} />
              </div>
            )}
          </div>
        )}
        <div ref={endRef} />
      </div>
      <div className="mt-2 flex gap-2">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && send()}
          placeholder="talk to the director…"
          className={cn(CONTROL_SURFACE, "focusable min-w-0 flex-1 px-2.5 py-1.5 text-xs text-fg")}
        />
        <button type="button" onClick={send} disabled={busy} className="focusable rounded-md border border-accent/60 bg-accent/10 px-3 py-1.5 text-xs font-semibold text-accent disabled:opacity-50">
          send
        </button>
      </div>
    </div>
  );
}

/** Ledger timeline: rail + node per entry, full 5W on expand. */
function LedgerTimeline({ rows, onFeedback }: { rows: LedgerRow[]; onFeedback: (id: string, reward: number, note?: string) => void }) {
  const [openId, setOpenId] = useState<string | null>(null);
  return (
    <div className="relative min-w-0">
      <div className="absolute bottom-1 left-[5px] top-1 w-px bg-gradient-to-b from-accent/40 via-line to-transparent" />
      <div className="space-y-1.5">
        {rows.map((row) => {
          const meta = KIND_META[row.kind] ?? { label: row.kind.toUpperCase(), tint: "#8aa0c0" };
          const open = openId === row.id;
          return (
            <div key={row.id} className="relative min-w-0 pl-5">
              <span
                className="absolute left-0 top-2.5 block h-[11px] w-[11px] rounded-full border-2 bg-[#060a12]"
                style={{ borderColor: meta.tint, boxShadow: open ? `0 0 8px ${meta.tint}88` : undefined }}
              />
              <div className={`min-w-0 rounded-lg border bg-panel-2/20 transition-colors ${open ? "border-accent/40" : "border-line/60 hover:border-line"}`}>
                <div className="flex min-w-0 items-center gap-2 px-2.5 py-1.5">
                  <button
                    type="button"
                    onClick={() => setOpenId(open ? null : row.id)}
                    className="focusable flex min-w-0 flex-1 items-center gap-2 text-left"
                  >
                    <span
                      className="shrink-0 rounded-sm border px-1.5 py-0.5 font-mono text-[8px] uppercase tracking-[0.15em]"
                      style={{ borderColor: `${meta.tint}55`, color: meta.tint, background: `${meta.tint}10` }}
                    >
                      {meta.label}
                    </span>
                    <StageChip where={row.where} />
                    <span className="min-w-0 flex-1 truncate text-xs text-fg" title={row.title}>
                      {row.title}
                    </span>
                    <span className="shrink-0 font-mono text-2xs text-muted/70">{stamp(row.updatedAt)}</span>
                    <span
                      className={`shrink-0 rounded-sm px-1 py-px font-mono text-[8px] uppercase tracking-wider ${row.status === "open" ? "bg-warm/15 text-warm" : row.status === "resolved" ? "bg-good/10 text-good" : "text-muted/60"}`}
                    >
                      {row.status}
                    </span>
                  </button>
                  <RewardButtons row={row} onFeedback={onFeedback} />
                </div>
                {open && (
                  <div className="px-2.5 pb-2">
                    <FiveW row={row} />
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function DirectorBadge() {
  const pathname = usePathname() ?? "";
  const [state, setState] = useState<DirectorState | null>(null);
  const [popover, setPopover] = useState(false);
  const [overlay, setOverlay] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [hasNew, setHasNew] = useState(false);
  const [chatHistory, setChatHistory] = useState<ChatTurn[]>([]);
  const hydratedChatScope = useRef<string | null>(null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);
  /*
   * `/projects/new` is not a project page, and this regex used to say it was:
   * it returned the literal string "new", which the API then failed to resolve.
   * That mattered because an unresolvable id used to fall through to a GLOBAL
   * ledger read -- 72% of it rows from projects the owner had deleted -- shown
   * in the glass box under a header reading "no project".
   *
   * The server no longer answers a bad id with everything (see directorOverview),
   * so this is the second half of the same fix rather than the whole of it: the
   * page that is not a project should not claim to be one in the first place.
   *
   * Only the wizard is excluded. A DELETED project's id still reaches the API,
   * which is correct -- the honest answer to a bookmarked dead piece is that it
   * is gone, and that is what the server now returns.
   */
  const pathProject = pathname.match(/\/projects\/([^/]+)/)?.[1] ?? null;
  const projectId = pathProject === "new" ? null : pathProject;
  /* The Film card's step its Director panel published (FR6); null away from that project's workspace. */
  const filmStep = useFilmCardStep(state?.project?.film ? state.project.id : null);
  const activeProjectScope = useRef<string | null>(projectId);
  activeProjectScope.current = projectId;
  const detail = popover || overlay ? "full" : "badge";
  const readScope = `${projectId ?? "__global__"}:${detail}`;
  const activeReadScope = useRef(readScope); activeReadScope.current = readScope;

  const refresh = useCallback(async () => {
    try {
      const query = new URLSearchParams();
      if (projectId) query.set("projectId", projectId);
      if (detail === "badge") query.set("view", "badge");
      const res = await fetch(`/api/director${query.size ? `?${query}` : ""}`);
      if (!res.ok) return;
      const next = (await res.json()) as DirectorState;
      // A request started on the previous route must not overwrite the state
      // after a client navigation changed the persistent layout's scope.
      if (activeProjectScope.current !== projectId || activeReadScope.current !== readScope) return;
      setState(next);
      const scope = projectId ?? "__global__";
      if (hydratedChatScope.current !== scope) {
        const persisted = persistedHeaderChat(next.ledger, projectId);
        setChatHistory(persisted);
        hydratedChatScope.current = scope;
      }
      const newest = next.ledger[0]?.updatedAt ?? "";
      const seen = localStorage.getItem("zb-director-seen") ?? "";
      setHasNew(Boolean(newest) && newest > seen && next.stats.open > 0);
    } catch {
      /* header widget stays quiet on fetch errors */
    }
  }, [projectId, detail, readScope]);

  useEffect(() => {
    hydratedChatScope.current = null;
    setChatHistory([]);
    setState(null);
  }, [projectId]);

  useEffect(() => {
    void refresh();
    const iv = setInterval(refresh, 10_000);
    return () => clearInterval(iv);
  }, [refresh]);

  const feedback = async (id: string, reward: number, note?: string) => {
    const body = { id, reward, note };
    await fetch("/api/director/feedback", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }).catch(() => null);
    void refresh();
  };

  const runReview = async () => {
    setReviewing(true);
    await fetch("/api/director", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(projectId ? { projectId } : {}),
    }).catch(() => null);
    setReviewing(false);
    void refresh();
  };

  const open = state?.stats.open ?? 0;
  const blocks = state?.stats.blocks ?? 0;
  const reviewed = state?.review.state === "complete";

  const markSeen = () => {
    localStorage.setItem("zb-director-seen", new Date().toISOString());
    setHasNew(false);
  };
  const cycle = () => {
    if (overlay) {
      setOverlay(false);
      setPopover(false);
    } else if (popover) {
      setPopover(false);
      setOverlay(true);
    } else {
      setPopover(true);
      markSeen();
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={cycle}
        title="Operations Glass Box: the flight check. Click for the quick check, again for the full glass box"
        aria-label="Operations Glass Box"
        className={cn(CONTROL_SURFACE, "focusable relative grid size-8 place-items-center text-accent")}
      >
        <span className="text-lg leading-none">◈</span>
        {hasNew && (
          <span className="absolute -right-1 -top-1 flex h-2.5 w-2.5">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-danger opacity-75" />
            <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-danger" />
          </span>
        )}
      </button>

      {mounted &&
        popover &&
        !overlay &&
        createPortal(
          <div className="fixed left-3 top-14 z-[90] w-[680px] max-w-[calc(100vw-24px)] rounded-xl border border-line bg-[#070b14] p-3.5 shadow-[0_24px_80px_rgba(0,0,0,0.6)]">
            <div className="mb-2 flex items-center justify-between">
              <span className="min-w-0 truncate font-mono text-3xs font-semibold uppercase tracking-[0.25em] text-accent">
                ◈ flight check · {state?.project?.name ?? "no project"}
              </span>
              <span className="flex shrink-0 items-center gap-1.5">
                <button type="button" onClick={runReview} disabled={reviewing} className="focusable rounded border border-line px-2 py-0.5 text-2xs text-muted hover:text-fg disabled:opacity-50">
                  {reviewing ? "checking…" : "re-check"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPopover(false);
                    setOverlay(true);
                  }}
                  title="Open the full operations glass box"
                  className="focusable rounded border border-accent/60 bg-accent/10 px-2 py-0.5 text-2xs font-semibold text-accent"
                >
                  ⤢ glass box
                </button>
                <button type="button" onClick={() => setPopover(false)} className="focusable px-1 text-muted hover:text-fg">
                  ✕
                </button>
              </span>
            </div>
            {state?.heartbeat?.paused && (
              <div
                className="mb-2 rounded-md border border-warm/40 bg-warm/10 px-2.5 py-1 text-2xs leading-snug text-warm"
                title="Use re-check to run the deterministic review. Automatic monitoring and free-form AI commentary are paused until the evidence contract is rebuilt."
              >
                ◐ Automatic monitoring and AI commentary paused. Use re-check for an explicit evidence review.
              </div>
            )}
            {state && <Stepper state={state} filmStep={filmStep} compact />}
            {state && (
              <div className="my-2">
                <NextMove state={state} filmStep={filmStep} />
              </div>
            )}
            <div className="mb-2 max-h-56 space-y-1.5 overflow-auto">
              {(state?.findings ?? []).slice(0, 4).map((f) => (
                <FindingCard key={f.id} f={f} onFeedback={feedback} onAcknowledged={() => void runReview()} />
              ))}
            </div>
            {projectId ? <div className="h-96"><ProjectDirectorConversation projectId={projectId} /></div> : <Chat compact history={chatHistory} setHistory={setChatHistory} projectId={null} />}
          </div>,
          document.body,
        )}

      {mounted &&
        overlay &&
        createPortal(
          <div className="fixed inset-0 z-[100]">
            <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={() => setOverlay(false)} />
            <div className="absolute inset-[4%] flex flex-col overflow-hidden rounded-2xl border border-accent/25 bg-[#060a12] shadow-[0_0_140px_rgba(0,213,255,0.12)] lg:inset-[8%]">
              {/* header */}
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-line/80 bg-panel/30 px-5 py-3">
                <div className="min-w-0">
                  <div className="font-mono text-2xs font-semibold uppercase tracking-[0.35em] text-accent">
                    ◈ Operations Glass Box · flight check
                  </div>
                  <div className="mt-0.5 text-meta text-muted">
                    {state?.project?.name ?? "no project"}
                    {!projectId && state?.project && <span title="Outside a project page the flight check watches the project changed most recently."> (latest project)</span>}
                    {" · "}
                    {state?.heartbeat?.active ? (
                      <span
                        className="text-good"
                        title={`Validators re-run every ${Math.round((state.heartbeat.intervalMs ?? 0) / 1000)}s, faster while a batch is rendering. The ledger only records a change when the findings set actually changes.`}
                      >
                        monitoring every{" "}
                        {(state.heartbeat.intervalMs ?? 0) >= 60_000
                          ? `${Math.round((state.heartbeat.intervalMs ?? 0) / 60_000)}m`
                          : `${Math.round((state.heartbeat.intervalMs ?? 0) / 1000)}s`}
                        {state.heartbeat.lastRunAt
                          ? ` · last ${ago(state.heartbeat.lastRunAt)}`
                          : ""}
                      </span>
                    ) : (
                      <span
                        className="text-warm"
                        title="The monitor starts with the server. If this persists, server instrumentation did not run."
                      >
                        monitor not started · explicit re-check only
                      </span>
                    )}{" "}
                    · advisor prose{" "}
                    {state?.brainOnline ? (
                      <span className="text-good">online (CPU, render-safe)</span>
                    ) : (
                      <span className="text-warm">offline · deterministic mode</span>
                    )}
                  </div>
                  <p className="mt-1 text-meta text-muted">This flight check advises. The project Director conversation handles your reviewed production actions.</p>
                </div>
                <div className="flex shrink-0 items-center gap-2 font-mono text-meta">
                  <span
                    className={`rounded-md border px-2 py-1 ${!reviewed ? "border-warm/50 bg-warm/10 text-warm" : blocks ? "border-danger/60 bg-danger/10 text-danger" : open ? "border-warm/50 bg-warm/10 text-warm" : "border-good/50 bg-good/10 text-good"}`}
                  >
                    {!reviewed ? "CHECK NOT RUN" : blocks ? `${blocks} BLOCK` : open ? `${open} OPEN` : "NO ACTIVE FINDINGS"}
                  </span>
                  <span className="rounded-md border border-line px-2 py-1 text-muted">👍 {state?.stats.rewarded ?? 0}</span>
                  <span className="rounded-md border border-line px-2 py-1 text-muted">👎 {state?.stats.corrected ?? 0}</span>
                  <span
                    title="The legacy flight-check advisor only inspects and recommends. The project Director conversation handles explicit reviewed production actions through the existing project controls."
                    className="rounded-md border border-accent/50 bg-accent/10 px-2 py-1 font-semibold text-accent"
                  >
                    FLIGHT CHECK · ADVISOR ONLY
                  </span>
                  <button
                    type="button"
                    onClick={runReview}
                    disabled={reviewing}
                    className="focusable rounded-md border border-accent/60 bg-accent/10 px-3 py-1 font-semibold text-accent disabled:opacity-50"
                  >
                    {reviewing ? "running…" : "▶ run flight check"}
                  </button>
                  <button type="button" onClick={() => setOverlay(false)} className="focusable rounded-md border border-line px-2 py-1 text-muted hover:text-fg">
                    ✕
                  </button>
                </div>
              </div>
              {/* pipeline + coach */}
              <div className="flex shrink-0 flex-wrap items-center gap-5 border-b border-line/60 bg-panel/10 px-5 py-2.5">
                <div className="shrink-0">{state && <Stepper state={state} filmStep={filmStep} />}</div>
                <div className="min-w-[320px] flex-1">{state && <NextMove state={state} filmStep={filmStep} />}</div>
              </div>
              {/* columns */}
              <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1.1fr)_minmax(0,1.35fr)_minmax(0,1fr)] gap-5 overflow-hidden p-5">
                <section className="flex min-h-0 min-w-0 flex-col">
                  <h3 className="mb-2 font-mono text-3xs font-semibold uppercase tracking-[0.25em] text-warm">
                    Flight check · open findings
                  </h3>
                  <div className="min-h-0 flex-1 space-y-2 overflow-auto pr-1">
                    {state?.qualityReview && <DirectorQualityReviewCard reading={state.qualityReview} />}
                    {(state?.findings ?? []).map((f) => (
                      <FindingCard key={f.id} f={f} onFeedback={feedback} onAcknowledged={() => void runReview()} />
                    ))}
                    {open === 0 && reviewed && (
                      <p className="rounded-lg border border-good/40 bg-good/5 px-3 py-2.5 text-sm text-good">
                        No finding from the deterministic checks. This is not a quality verdict; see “next move”
                        above for the stored workflow state.
                      </p>
                    )}
                    {open === 0 && !reviewed && (
                      <p className="rounded-lg border border-warm/40 bg-warm/5 px-3 py-2.5 text-sm text-warm">
                        No current-epoch review checkpoint exists. The finding count is unknown until a flight check completes.
                      </p>
                    )}
                  </div>
                </section>
                <section className="flex min-h-0 min-w-0 flex-col">
                  <h3 className="mb-2 font-mono text-3xs font-semibold uppercase tracking-[0.25em] text-accent">
                    Current advisor ledger · {state?.evidenceEpoch ?? "epoch unavailable"}
                  </h3>
                  <div className="min-h-0 flex-1 overflow-auto pr-1">
                    <LedgerTimeline rows={state?.ledger ?? []} onFeedback={feedback} />
                  </div>
                </section>
                <section className="flex min-h-0 min-w-0 flex-col">
                  <h3 className="mb-2 font-mono text-3xs font-semibold uppercase tracking-[0.25em] text-fg">{projectId ? "Project Director conversation" : "Operations questions · no project conversation"}</h3>
                  {projectId ? <ProjectDirectorConversation projectId={projectId} /> : <Chat history={chatHistory} setHistory={setChatHistory} projectId={null} />}
                </section>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
