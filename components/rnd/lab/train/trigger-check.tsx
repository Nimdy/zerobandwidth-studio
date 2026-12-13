"use client";

import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { triggerAdvice, type TriggerFinding, type TriggerTokens } from "@/lib/training/trigger-check";

/**
 * THE TRIGGER, AS LTX READS IT (2026-11-15). Under a trigger the artist types, and beside an existing set's: the
 * pieces LTX's own tokenizer splits it into, a warning when a piece is a word the model knows ("hband" = h · band, the
 * headbands), and, for a new trigger, up to four made-up ones that split into nothing meaningful. Advice only: the
 * trigger is stored exactly as typed, and a pick only fills the box. GET /api/training/trigger-check, debounced.
 */

type Answer =
  | { readonly available: false; readonly reason: string }
  | { readonly available: true; readonly encoder: string; readonly finding: TriggerFinding; readonly tokens: TriggerTokens; readonly suggestions: readonly TriggerFinding[] };

export function TriggerCheck({ trigger, subjectName, onPick, compact = false }: {
  trigger: string;
  /** The character's name, to suggest triggers from; none for an existing set's trigger. */
  subjectName?: string;
  /** Fills the trigger box with a suggestion; absent where the trigger cannot change (an existing set). */
  onPick?: (trigger: string) => void;
  /** An existing set's line: shown only when the trigger has a word inside. */
  compact?: boolean;
}) {
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const word = trigger.trim();

  useEffect(() => {
    setAnswer(null);
    setError(null);
    if (!word || /\s/.test(word)) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const query = new URLSearchParams({ trigger: word, ...(subjectName && onPick ? { suggestFor: subjectName } : {}) });
      fetch(`/api/training/trigger-check?${query.toString()}`, { cache: "no-store", signal: controller.signal })
        .then(async (response) => {
          const body = (await response.json().catch(() => null)) as (Answer & { error?: string }) | null;
          if (!response.ok || !body) throw new Error(body?.error ?? `The check answered ${response.status}.`);
          setAnswer(body);
        })
        .catch((cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause)); });
    }, compact ? 0 : 450);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [word, subjectName, Boolean(onPick), compact]);

  if (!word) return null;
  if (/\s/.test(word)) return <p data-trigger-check="spaces" className="text-meta text-warm">A trigger is one word: no spaces.</p>;
  if (error) return compact ? null : <p data-trigger-check="error" className="text-meta text-muted">{`Could not check how LTX reads it: ${error}`}</p>;
  if (!answer) return compact ? null : <p data-trigger-check="reading" className="text-meta text-muted">Reading how LTX splits it…</p>;
  if (!answer.available) return compact ? null : <p data-trigger-check="unavailable" className="text-meta text-muted">{`How LTX splits it could not be read here: ${answer.reason}`}</p>;

  const { finding, tokens } = answer;
  if (compact && finding.verdict === "clean") return null;
  const flagged = new Set(finding.words);
  return (
    <div data-trigger-check={finding.verdict} className={cn("space-y-1 rounded border px-2 py-1.5 text-meta", finding.verdict === "clean" ? "border-good/30 bg-good/5" : "border-warm/40 bg-warm/5")}>
      <p className="flex flex-wrap items-center gap-1 text-fg/90">
        <span>{`LTX reads “${word}” as`}</span>
        {tokens.mid.map((piece, index) => (
          <code key={`${piece.piece}-${index}`} title={piece.word ? "a word the model knows on its own" : "a fragment with no meaning of its own"} className={cn("rounded px-1", flagged.has(piece.text) ? "bg-warm/20 text-warm" : "bg-panel-2 text-fg")}>{piece.text}</code>
        ))}
        {finding.verdict === "clean" && <span className="text-good">✓</span>}
      </p>
      <p className={finding.verdict === "clean" ? "text-muted" : "text-fg/90"}>{triggerAdvice(finding)}</p>
      {!compact && onPick && finding.verdict !== "clean" && answer.suggestions.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-muted">Made-up triggers that split into nothing:</span>
          {answer.suggestions.map((suggestion) => (
            <button key={suggestion.trigger} type="button" onClick={() => onPick(suggestion.trigger)} title={`LTX reads it as ${suggestion.split}`} className="focusable rounded border border-line px-1.5 py-0.5 font-mono text-meta text-fg hover:border-accent/60">{suggestion.trigger}</button>
          ))}
        </div>
      )}
      <p className="font-mono text-2xs text-muted" title="The tokenizer is read from LTX's own text encoder file; nothing is stored.">{`tokenizer: ${answer.encoder}`}</p>
    </div>
  );
}
