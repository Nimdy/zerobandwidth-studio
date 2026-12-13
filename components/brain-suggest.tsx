"use client";
import { useEffect, useRef, useState } from "react";
import { Button, CONTROL_SURFACE, PANEL_2 } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";

/**
 * Thin clients over the local brain (/api/brain/*): a context-aware ✨ Suggest
 * button and a "talk it out" brainstorm chat. Consumers hand over EVERYTHING
 * they know (all set fields + current text) at click time, so the brain never
 * guesses blind.
 */

let lastKnownOnline: boolean | null = null;
export function useBrainOnline(): boolean | null {
  const [online, setOnline] = useState<boolean | null>(lastKnownOnline);
  useEffect(() => {
    let alive = true;
    const probe = () =>
      fetch("/api/brain/status")
        .then((r) => r.json())
        .then((d: { online?: boolean }) => !!d.online)
        .catch(() => false)
        .then((v) => {
          lastKnownOnline = v;
          if (alive) setOnline(v);
        });
    void probe();
    // Re-probe while mounted so starting/stopping the brain doesn't need a reload.
    const t = setInterval(probe, 30_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);
  return online;
}

/** Map builder groups (CONFIG_GROUPS-style) to a label→value sheet. */
export function labeledFields<C>(
  groups: { fields: { key: keyof C; label: string }[] }[],
  config: C,
): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const g of groups) {
    for (const f of g.fields) {
      const v = config[f.key];
      out[f.label] = typeof v === "string" ? v : undefined;
    }
  }
  return out;
}

export interface SuggestResult {
  description?: string;
  name?: string;
  prompt?: string;
  alternates?: string[];
  /* The style playground's two shapes: a pair of tag lists, and a scene. */
  tags?: string;
  styleTags?: string;
  target?: string;
  design?: string;
}

export function SuggestButton({
  kind,
  getContext,
  onApply,
  className = "",
}: {
  kind:
    | "character-description"
    | "look-description"
    | "location-description"
    | "lighting-look"
    | "item-description"
    | "ingredients-action"
    | "effect-prompt"
    | "shot-prompt"
    | "style-tags"
    | "style-subject"
    | "film-change"
    | "place-picture";
  getContext: () => Record<string, unknown>;
  onApply: (result: SuggestResult) => void;
  className?: string;
}) {
  const online = useBrainOnline();
  const [busy, setBusy] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [alts, setAlts] = useState<string[]>([]);
  const [prior, setPrior] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!busy) return;
    setElapsed(0);
    const t = setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [busy]);

  async function suggest() {
    setBusy(true);
    setError(null);
    setAlts([]);
    try {
      const context = getContext();
      // Consumers pass their current text as `current` — snapshot it so an
      // instant overwrite is always undoable via the "previous" chip.
      const before =
        typeof context.current === "string" && context.current.trim() ? context.current : null;
      const res = await fetch("/api/brain/suggest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, context }),
      });
      const body = (await res.json()) as { result?: SuggestResult; error?: string };
      if (!res.ok || !body.result) throw new Error(body.error ?? "Suggestion failed.");
      onApply(body.result);
      if (before !== null) setPrior(before);
      if (Array.isArray(body.result.alternates)) {
        setAlts(body.result.alternates.filter((a) => typeof a === "string").slice(0, 2));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Suggestion failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={`flex flex-wrap items-center gap-1.5 ${className}`}>
      <Button
        variant="subtle"
        size="sm"
        onClick={suggest}
        disabled={busy || online === false}
        title={
          online === false
            ? "Local brain offline. Start it with brain/brain-server.sh"
            : "The AI writes this for you. You can change it before you use it."
        }
      >
        {busy
          ? `✨ ${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, "0")} · local CPU`
          : "✨ Suggest"}
      </Button>
      {prior !== null && (
        <button
          type="button"
          onClick={() => {
            onApply({ description: prior });
            setPrior(null);
          }}
          title={prior}
          className="focusable max-w-56 truncate rounded-full border border-line px-2 py-0.5 text-2xs text-muted hover:border-warm/50 hover:text-fg"
        >
          previous: {prior}
        </button>
      )}
      {alts.map((a) => (
        <button
          key={a}
          type="button"
          onClick={() => {
            onApply({ description: a });
            setAlts((prev) => prev.filter((x) => x !== a));
          }}
          title={a}
          className="focusable max-w-56 truncate rounded-full border border-line px-2 py-0.5 text-2xs text-muted hover:border-accent/50 hover:text-fg"
        >
          alt: {a}
        </button>
      ))}
      {error && <span className="text-2xs text-danger">{error}</span>}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Talk it out                                                         */
/* ------------------------------------------------------------------ */

interface BrainstormMsg {
  role: "user" | "assistant";
  content: string;
  suggestion?: string | null;
}

export function BrainBrainstorm({
  topic,
  getFields,
  getCurrent,
  onApply,
}: {
  topic: "character" | "location";
  getFields: () => Record<string, string | undefined>;
  getCurrent: () => string;
  onApply: (description: string) => void;
}) {
  const online = useBrainOnline();
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<BrainstormMsg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const logRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
  }, [msgs, busy]);

  async function send() {
    const text = input.trim();
    if (!text || busy) return;
    setInput("");
    setError(null);
    const next: BrainstormMsg[] = [...msgs, { role: "user", content: text }];
    setMsgs(next);
    setBusy(true);
    try {
      const res = await fetch("/api/brain/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          topic,
          fields: getFields(),
          current: getCurrent(),
          messages: next.map(({ role, content }) => ({ role, content })),
        }),
      });
      const body = (await res.json()) as {
        reply?: string;
        suggestion?: string | null;
        error?: string;
      };
      if (!res.ok || !body.reply) throw new Error(body.error ?? "Brain chat failed.");
      setMsgs((prev) => [
        ...prev,
        { role: "assistant", content: body.reply!, suggestion: body.suggestion },
      ]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Brain chat failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={cn(PANEL_2)}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="focusable flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-meta text-muted hover:text-fg"
        title={
          online === false
            ? "Local brain offline. Start it with brain/brain-server.sh"
            : "Not sure yet? Think out loud and the brain drafts the description with you."
        }
      >
        🧠 Not sure? Talk it out {open ? "▴" : "▾"}
      </button>
      {open && (
        <div className="border-t border-line p-2">
          <div ref={logRef} className="max-h-48 space-y-2 overflow-y-auto pr-1">
            {msgs.length === 0 && (
              <p className="text-meta text-muted">
                Type what you're imagining: vibes, references, half-ideas. Every reply
                ends with a ready-to-use description.
              </p>
            )}
            {msgs.map((m, i) => (
              <div key={i} className="text-[12px] leading-snug">
                <span className={m.role === "user" ? "text-accent" : "text-muted"}>
                  {m.role === "user" ? "you" : "brain"} ·
                </span>{" "}
                {m.content}
                {m.suggestion && (
                  <div className="mt-1 flex items-start gap-2 rounded-md border border-accent/30 bg-accent/5 px-2 py-1">
                    <span className="min-w-0 flex-1 text-meta">{m.suggestion}</span>
                    <Button variant="primary" size="sm" onClick={() => onApply(m.suggestion!)}>
                      Use this
                    </Button>
                  </div>
                )}
              </div>
            ))}
            {busy && <p className="text-meta text-muted">🧠 thinking…</p>}
            {error && <p className="text-meta text-danger">{error}</p>}
          </div>
          <div className="mt-2 flex gap-2">
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void send();
                }
              }}
              placeholder="e.g. desert-punk courier, kind eyes, road-worn…"
              className={cn(CONTROL_SURFACE, "focusable min-w-0 flex-1 px-2 py-1 text-[12px]")}
              disabled={busy || online === false}
            />
            <Button variant="subtle" size="sm" onClick={send} disabled={busy || online === false}>
              Send
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
