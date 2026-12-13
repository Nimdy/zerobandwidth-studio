"use client";
import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/primitives";
import { DirectorAvatar } from "@/components/director/director-avatar";
import { directorAvatarForNow } from "@/lib/director/director-avatar-state";
import type { DirectorNowAction, DirectorNowStop, DirectorNowView } from "@/lib/director/director-now";
import { cn } from "@/lib/utils";

/** Elapsed time, said to the eye only: a screen reader hears the work change, never each second. */
function Elapsed({ since }: { since: string | number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  const start = typeof since === "number" ? since : Date.parse(since), seconds = Math.max(0, Math.floor((now - start) / 1000));
  return Number.isFinite(start) ? <span aria-hidden className="tabular-nums">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}</span> : null;
}

/** This viewer's choice, in this browser only: the live block shown in the chat's strip, or folded to one line. */
export const STRIP_LIVE_STORAGE = "zb-director-strip-live";

/**
 * THE LIVE BLOCK IN THE CHAT CAN BE CLOSED (owner, 2026-12-06: "the chat one should be closable"). The step card on the page
 * keeps the full block; here it folds to the strip's one line, so the conversation gets its room back. Open until closed;
 * the choice holds for every later pass.
 */
function useStripLiveOpen(): readonly [boolean, () => void] {
  const [open, setOpen] = useState(true);
  useEffect(() => { try { setOpen(window.localStorage.getItem(STRIP_LIVE_STORAGE) !== "closed"); } catch { /* open by default */ } }, []);
  const toggle = () => { const next = !open; setOpen(next); try { window.localStorage.setItem(STRIP_LIVE_STORAGE, next ? "open" : "closed"); } catch { /* this page only */ } };
  return [open, toggle] as const;
}

/**
 * ONE STRIP ABOVE THE MESSAGE BOX (owner, 2026-12-04: "so the user isnt left guessing"). It says what the Director is doing,
 * or the one thing it needs with the one button that does it, or that it is ready for a message (`directorNow`). Everything
 * else about this moment is behind two quiet buttons: other ways to answer, and the full records.
 */
export function DirectorNowStrip({ now, disabled, stopping, onPress, onStop, options, details, live }: {
  now: DirectorNowView;
  disabled: boolean;
  /** What was asked to stop, while it is stopping. */
  stopping: boolean;
  onPress: (action: DirectorNowAction) => void;
  onStop: (stop: DirectorNowStop) => void;
  /** Other ways to answer what the Director needs. */
  options?: ReactNode;
  /** The planner's work, its records and everything the panel used to lead with. */
  details: ReactNode;
  /**
   * The planning pass's live block (owner, 2026-12-06: the glass box wherever the artist waits on the Director): shown in
   * place of the title and "Nothing for you to do" while a written pass is what the Director is doing.
   */
  live?: ReactNode;
}) {
  const [open, setOpen] = useState<"options" | "details" | null>(null);
  const needs = now.state === "needs-you", working = now.state === "working", ready = now.state === "ready";
  const [liveOpen, toggleLive] = useStripLiveOpen();
  const canLive = working && !!live && now.stop?.what === "writing", showLive = canLive && liveOpen;
  const shown = open === "options" && !options ? null : open;
  const toggle = (which: "options" | "details") => setOpen(current => current === which ? null : which);
  const press = (action: DirectorNowAction) => action.kind === "options" ? setOpen("options") : onPress(action);
  const stop = (row: DirectorNowStop) => <Button size="sm" variant="ghost" className="-ml-3 h-7 shrink-0 underline decoration-line-strong underline-offset-4" disabled={stopping} onClick={() => onStop(row)}>{stopping ? "Stopping…" : row.label}</Button>;
  const detailsButton = <Button size="sm" variant="ghost" className="-mr-3 ml-auto h-7 shrink-0" aria-expanded={shown === "details"} onClick={() => toggle("details")}>{shown === "details" ? "Hide details" : "Details"}</Button>;
  return <section aria-label="Now" data-director-now={now.state}
    className={cn("mb-3 rounded-xl border px-3 py-2.5", needs ? now.problem ? "border-warm/60 bg-warm/[0.06]" : "border-accent/60 bg-accent/[0.07] shadow-[0_0_28px_-14px_var(--color-accent)]" : ready ? "border-line/70" : "border-line bg-panel-2/50")}>
    {showLive ? <div data-director-now-live="">{live}</div> : <div className={cn("flex gap-2.5", ready ? "items-center" : "items-start")}>
      <DirectorAvatar state={directorAvatarForNow(now)} size={working ? 36 : 28} className={working ? "-mt-1" : undefined} />
      <div className="min-w-0 flex-1 space-y-1">
        {needs && <p className={cn("text-xs font-semibold", now.problem ? "text-warm" : "text-accent")}>{now.problem ? "Needs your help" : "Your turn"}</p>}
        <p role="status" className={cn("text-sm leading-snug", ready ? "text-muted" : "font-semibold text-fg")}>{now.title}</p>
        {working && (now.progress || now.since !== null) && <p className="text-sm text-fg/85"><span role="status">{now.progress}</span>{now.progress && now.since !== null ? " · " : ""}{now.since !== null && <Elapsed since={now.since} />}</p>}
        {now.note && <p className="text-xs leading-relaxed text-muted">{now.note}</p>}
      </div>
      {ready && detailsButton}
    </div>}
    {now.primary && <Button variant="primary" className="mt-2.5 h-auto min-h-10 w-full whitespace-normal py-2 leading-snug" disabled={disabled} onClick={() => press(now.primary!.action)}>{now.primary.label}</Button>}
    {now.meanwhile && <div className="mt-2 flex items-center justify-between gap-5 text-xs text-muted"><span className="min-w-0">Also under way: {now.meanwhile.text}</span>{now.meanwhile.stop && stop(now.meanwhile.stop)}</div>}
    {!ready && <div className="mt-1.5 flex items-center gap-5">
      {working && now.stop && stop(now.stop)}
      {canLive && <Button size="sm" variant="ghost" className="-ml-3 h-7 shrink-0" aria-expanded={liveOpen} onClick={toggleLive}>{liveOpen ? "Hide live" : "Show live"}</Button>}
      {options && <Button size="sm" variant="ghost" className="-ml-3 h-7" aria-expanded={shown === "options"} onClick={() => toggle("options")}>{now.primary?.label.startsWith("Yes") ? "No, show me my options" : "Other options"}</Button>}
      {detailsButton}
    </div>}
    {/* Kept mounted, so the work they read is never interrupted by closing them. */}
    {options && <div hidden={shown !== "options"} data-director-options="" className="mt-2 max-h-[45dvh] space-y-3 overflow-y-auto border-t border-line pt-3">{options}</div>}
    <div hidden={shown !== "details"} data-director-details="" className="mt-2 max-h-[45dvh] space-y-3 overflow-y-auto border-t border-line pt-3">{details}</div>
  </section>;
}
