"use client";

import { useState } from "react";
import { Button, TextInput } from "@/components/ui/primitives";
import { captionCarriesTrigger, trainingTriggerRefusal, type TrainingSetView } from "@/lib/training/training-contract";
import { TriggerCheck } from "@/components/rnd/lab/train/trigger-check";

/**
 * CHANGE TRIGGER… (2026-11-15, owner: "users are going to get confused because we set the trigger word in the plan...
 * and we can't change it... we need something"). The trigger lives in the set's captions, so changing it swaps that
 * word in every caption and in the judging words; it never adds it where it was not. Before anything is sent the page
 * says how many captions change and which way it goes:
 *  - nothing trained on the set yet: the set itself changes (POST .../trigger mode "rename");
 *  - a run trained on it: its adapters answer to the old word, so a NEW set is made with the same pictures and the new
 *    word (mode "copy"), and this set, its runs and their adapters stay as they were.
 * The server decides again (it refuses a rename once a run exists). The new word gets the tokenizer check.
 */
export function ChangeTrigger({ set, runsOnSet, subjectName, onChanged }: {
  set: TrainingSetView;
  /** How many training runs used this set (each one's adapters answer to its trigger). */
  runsOnSet: number;
  subjectName: string;
  /** The set to show next, as the server returned it: this one renamed, or the new copy. */
  onChanged: (next: TrainingSetView) => void | Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [next, setNext] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const word = next.trim();
  const refusal = word ? trainingTriggerRefusal(next) ?? (/\s/.test(next) ? "A trigger is one word: no spaces." : word === set.trigger ? `This set's trigger is already “${set.trigger}”.` : null) : null;
  const carrying = set.items.filter((item) => captionCarriesTrigger(item.caption, set.trigger)).length;
  const copy = runsOnSet > 0;

  const send = async () => {
    if (!word || refusal || pending) return;
    setPending(true);
    setError(null);
    try {
      const response = await fetch(`/api/training/sets/${set.setId}/trigger`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ trigger: word, mode: copy ? "copy" : "rename" }) });
      const body = (await response.json().catch(() => null)) as { set?: TrainingSetView; error?: string } | null;
      if (!response.ok || !body?.set) throw new Error(body?.error ?? `The change answered ${response.status}.`);
      setOpen(false);
      setNext("");
      await onChanged(body.set);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setPending(false);
    }
  };

  if (!open) {
    return <Button size="sm" variant="ghost" onClick={() => setOpen(true)} title="Swap the trigger in this set's captions, or copy the set with a new one">Change trigger…</Button>;
  }
  return (
    <div data-change-trigger="" className="w-full max-w-3xl space-y-1.5 rounded border border-line bg-bg/40 px-2.5 py-2 text-meta">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-muted">{`From “${set.trigger}” to`}</span>
        <TextInput aria-label="New trigger" value={next} onChange={(event) => setNext(event.target.value)} placeholder="a made-up word" className="h-8 w-44 py-1 text-xs" />
        <Button size="sm" variant="primary" disabled={!word || refusal !== null || pending} onClick={() => void send()}>
          {pending ? "Changing…" : copy ? `Copy to a new set with “${word || "…"}”` : `Change to “${word || "…"}”`}
        </Button>
        <Button size="sm" variant="ghost" disabled={pending} onClick={() => { setOpen(false); setNext(""); setError(null); }}>Cancel</Button>
      </div>
      {word && !refusal && <TriggerCheck trigger={word} subjectName={subjectName} onPick={setNext} />}
      {refusal && <p className="text-warm">{refusal}</p>}
      <p data-change-trigger-plan="" className="text-fg/90">
        {copy
          ? `${runsOnSet === 1 ? "A training run has" : `${runsOnSet} training runs have`} used this set, and ${runsOnSet === 1 ? "its adapters answer" : "their adapters answer"} to “${set.trigger}”. So this makes a new set with the same ${set.items.length} pictures, roles and tags, and the new word in place of “${set.trigger}” in ${carrying} caption${carrying === 1 ? "" : "s"}; this set and its runs stay as they are.`
          : `Nothing has trained on this set yet, so it changes in place: “${set.trigger}” becomes the new word in ${carrying} of ${set.items.length} caption${set.items.length === 1 ? "" : "s"} and in the judging words. Nothing is added to a caption that did not carry it.`}
      </p>
      {error && <p role="alert" className="text-danger">{error}</p>}
    </div>
  );
}
