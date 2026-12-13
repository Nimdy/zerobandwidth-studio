"use client";
import { useEffect, useState } from "react";
import { Panel, PanelTitle } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";
import { activityWords } from "@/lib/director/activity-words";

interface ActivityEvent {
  ts: string;
  kind: string;
  message: string;
  level: "info" | "good" | "warn" | "error";
  /** Provenance — click the row to jump to this shot's card. */
  shotId?: string;
}

const DOT: Record<ActivityEvent["level"], string> = {
  info: "bg-muted",
  good: "bg-good",
  warn: "bg-warm",
  error: "bg-danger",
};

function ago(ts: string): string {
  const s = Math.max(0, (Date.now() - new Date(ts).getTime()) / 1000);
  if (s < 60) return `${Math.floor(s)}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

export function ActivityLog({ projectId }: { projectId: string }) {
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [open, setOpen] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const poll = async () => {
      try {
        const r = await fetch(`/api/projects/${projectId}/activity`, {
          cache: "no-store",
        });
        const d = (await r.json()) as { events: ActivityEvent[] };
        if (!cancelled) setEvents(d.events ?? []);
      } catch {
        /* ignore */
      }
    };
    poll();
    const t = setInterval(poll, 3000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, [projectId]);

  return (
    <Panel className="p-4">
      <button
        onClick={() => setOpen((v) => !v)}
        className="focusable mb-2 flex w-full items-center gap-2 text-left"
      >
        
        <PanelTitle as="h2" className="flex-1">Activity</PanelTitle>
        {events.length > 0 && (
          <span className="text-meta text-muted">{events.length}</span>
        )}
        <span className={cn("text-muted transition-transform", !open && "-rotate-90")}>
          ▾
        </span>
      </button>
      {open && (
        <div className="max-h-72 space-y-1.5 overflow-y-auto overflow-x-hidden pr-1">
          {events.length === 0 ? (
            <p className="text-xs text-muted">
              Nothing yet. What the Director writes and what you draw show here.
            </p>
          ) : (
            events.map((e, i) => (
              <div key={i} className="flex items-start gap-2 text-xs">
                <span className={cn("mt-1 size-1.5 shrink-0 rounded-full", DOT[e.level])} />
                {e.shotId ? (
                  <a
                    href={`/projects/${projectId}?shot=${e.shotId}`}
                    title="Jump to this shot"
                    className={cn(
                      "focusable min-w-0 flex-1 leading-snug [overflow-wrap:anywhere] hover:underline",
                      e.level === "error" ? "text-danger" : "text-fg/90",
                    )}
                  >
                    {activityWords(e.message)}
                  </a>
                ) : (
                  <span title={e.message}
                    className={cn(
                      "min-w-0 flex-1 leading-snug [overflow-wrap:anywhere]",
                      e.level === "error" ? "text-danger" : "text-fg/90",
                    )}
                  >
                    {activityWords(e.message)}
                  </span>
                )}
                <span className="shrink-0 font-mono text-2xs text-muted">
                  {ago(e.ts)}
                </span>
              </div>
            ))
          )}
        </div>
      )}
    </Panel>
  );
}
