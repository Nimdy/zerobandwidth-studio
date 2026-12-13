"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Textarea } from "@/components/ui/primitives";
import { captionCarriesTrigger, lintTrainingCaption } from "@/lib/training/training-contract";
import { LintedCaption } from "@/components/rnd/lab/train/train-ui";

/**
 * THE CAPTION EDITOR (Training Studio §5.3). The editor itself composes
 * nothing: what is in the box was typed, or put there by a press the artist
 * sees (in the add sheets since 2026-11-12, the caption writer's sentence for
 * the picture, use-caption-writer.ts, which never writes over a box typed in).
 * "Start from this take's words" copies the take's bound
 * words into the box, visibly and editably. The lint underlines and explains
 * (each underline cites its rule) and never fixes anything on its own; the two
 * one-click changes (insert the trigger at the cursor; replace the cast form
 * with the trigger) are applied only when pressed, the second after showing
 * its diff. Under the box: the bytes, their SHA-256, and what the recipe's
 * caption dropout means.
 *
 * COMPACT (2026-11-12, the Add sheet, where the caption writer fills the box): two rows, and
 * neither the bytes line nor "Start from this take's words" (a take's words are its MOTION, not
 * what its picture shows); the lint, its explanations and Insert the trigger stay.
 */

async function sha256Hex(text: string): Promise<string | null> {
  try {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  } catch {
    return null;
  }
}

export function CaptionEditor({ id, value, onChange, trigger, castForm, takePrompt, captionDropout = 0.05, label = "Caption", autoFocus, compact = false, placeholder }: {
  id: string;
  value: string;
  onChange: (next: string) => void;
  trigger: string;
  castForm: string | null;
  takePrompt: string | null;
  captionDropout?: number;
  label?: string;
  autoFocus?: boolean;
  compact?: boolean;
  placeholder?: string;
}) {
  const box = useRef<HTMLTextAreaElement | null>(null);
  const cursor = useRef<number | null>(null);
  const [diff, setDiff] = useState<{ from: string; to: string } | null>(null);
  const [digest, setDigest] = useState<string | null>(null);
  const lint = useMemo(() => lintTrainingCaption(value, trigger, { castForm }), [value, trigger, castForm]);
  const bytes = useMemo(() => new TextEncoder().encode(value).length, [value]);
  useEffect(() => {
    let live = true;
    void sha256Hex(value).then((hex) => { if (live) setDigest(hex); });
    return () => { live = false; };
  }, [value]);
  useEffect(() => { if (autoFocus) box.current?.focus(); }, [autoFocus]);

  const insert = () => {
    const at = Math.max(0, Math.min(value.length, cursor.current ?? box.current?.selectionStart ?? value.length));
    const before = value.slice(0, at);
    const after = value.slice(at);
    const lead = before && !/\s$/.test(before) ? " " : "";
    const trail = after && !/^\s/.test(after) ? " " : "";
    onChange(`${before}${lead}${trigger}${trail}${after}`);
    cursor.current = at + lead.length + trigger.length;
  };
  const castFinding = lint.find((finding) => finding.kind === "castform-noun");
  const proposeReplace = () => {
    if (!castFinding) return;
    setDiff({ from: value, to: `${value.slice(0, castFinding.start)}${trigger}${value.slice(castFinding.end)}` });
  };
  const carries = captionCarriesTrigger(value, trigger);
  const underlines = lint.filter((finding) => finding.end > finding.start);
  const kinds = [...new Map(underlines.map((finding) => [finding.kind, finding])).values()];

  return (
    <div className="space-y-1.5">
      <Textarea
        ref={box}
        id={id}
        aria-label={label}
        rows={compact ? 2 : 3}
        value={value}
        placeholder={placeholder ?? `Your words, with ${trigger} where the subject is named: the world, the light, the framing, the action, what the subject wears. Never the face, hair or body.`}
        onChange={(event) => { onChange(event.target.value); cursor.current = event.target.selectionStart; }}
        onSelect={(event) => { cursor.current = event.currentTarget.selectionStart; }}
        className="min-h-0 text-xs"
      />
      {value && !compact && (
        <p className="text-meta leading-relaxed text-fg/90">
          <LintedCaption caption={value} lint={lint} />
        </p>
      )}
      {kinds.length > 0 && (
        <ul className="space-y-0.5">
          {kinds.map((finding) => (
            <li key={finding.kind} className="text-meta text-warm"><span className="font-semibold">{`"${finding.text}"`}</span>{` · ${finding.note}`}</li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        {!carries && <span className="text-meta text-warm">{`⚠ no ${trigger}`}</span>}
        {!carries && <Button size="xs" variant="subtle" onClick={insert}>{`Insert ${trigger} at cursor`}</Button>}
        {castFinding && <Button size="xs" variant="subtle" onClick={proposeReplace}>{`Replace "${castFinding.text}" with ${trigger}…`}</Button>}
        {takePrompt !== null && !compact && <Button size="xs" variant="ghost" onClick={() => onChange(takePrompt)} title="Copies the take's bound words into the box, where you can edit them; the trigger is not added">Start from this take&apos;s words</Button>}
      </div>
      {diff && (
        <div className="space-y-1 rounded-md border border-line bg-bg/60 p-1.5 text-meta">
          <p className="text-muted">The change, before you apply it:</p>
          <p className="break-words text-danger/90 line-through">{diff.from}</p>
          <p className="break-words text-good">{diff.to}</p>
          <div className="flex gap-1.5">
            <Button size="xs" variant="primary" onClick={() => { onChange(diff.to); setDiff(null); }}>Apply</Button>
            <Button size="xs" variant="ghost" onClick={() => setDiff(null)}>Cancel</Button>
          </div>
        </div>
      )}
      {!compact && <p className="text-meta tabular-nums text-muted">{`${bytes} B · sha ${digest ? `${digest.slice(0, 8)}…` : "…"} · ${Math.round(captionDropout * 100)}% of steps see no words (caption dropout ${captionDropout})`}</p>}
    </div>
  );
}
