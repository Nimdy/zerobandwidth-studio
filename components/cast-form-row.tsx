"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";
import { editCharacter } from "@/lib/api-client";
import { CHARACTER_CAST_EMBODIMENTS, CHARACTER_CAST_PRONOUNS, parseCharacterCastForm } from "@/lib/projects/character-cast-form";
import type { Character, CharacterCastFormV1 } from "@/lib/projects/types";
import { Button, CONTROL_SURFACE, Select, Spinner } from "@/components/ui/primitives";

/**
 * WHAT A CHARACTER IS, FOR CASTING AND TRAINING: { embodiment, form, pronoun }, recorded through the character's own
 * PATCH /api/characters/[id], which validates it (parseCharacterCastForm: no clothing words). Moved out of the
 * Director's planning card (2026-11-12) so the Training Studio records it with the same row and the same owner: a
 * character made in the Canvas had no other place to say what it is, and Train then called her "they".
 */
type RecordedCastForm = { readonly embodiment: string; readonly form: string; readonly pronoun: string };

export function CastFormRow({ character, recorded, onSaved }: {
  character: Pick<Character, "id" | "name">;
  /* What is recorded now, if anything: the row opens on it. Validated again on Record form. */
  recorded: RecordedCastForm | null;
  onSaved: (form: CharacterCastFormV1 | null) => Promise<void>;
}) {
  const [embodiment, setEmbodiment] = useState<string>(recorded?.embodiment ?? "");
  const [form, setForm] = useState(recorded?.form ?? "");
  /* Nothing is suggested: a pronoun defaulting to "he" read as a recorded answer for a woman (owner, 2026-11-12). */
  const [pronoun, setPronoun] = useState<string>(recorded?.pronoun ?? "");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "good" | "danger"; text: string } | null>(null);
  async function save(clear: boolean) {
    setMessage(null);
    const value = clear ? null : { embodiment, form, pronoun };
    const checked = parseCharacterCastForm(value);
    if (!checked.ok) { setMessage({ tone: "danger", text: checked.error }); return; }
    setBusy(true);
    try {
      await editCharacter(character.id, { castForm: checked.value });
      await onSaved(checked.value);
      setMessage({ tone: "good", text: checked.value ? "Recorded." : "Cleared: this character cannot be cast." });
    } catch (e) {
      setMessage({ tone: "danger", text: e instanceof Error ? e.message : "The form could not be saved." });
    } finally { setBusy(false); }
  }
  return <li className="flex flex-wrap items-center gap-2 text-xs">
    <span className="min-w-[8rem] font-medium">{character.name}</span>
    <Select aria-label={`${character.name} is`} value={embodiment} onChange={(event) => setEmbodiment(event.target.value)} size="sm" inline>
      <option value="">not recorded</option>
      {CHARACTER_CAST_EMBODIMENTS.map((value) => <option key={value} value={value}>{value}</option>)}
    </Select>
    <input aria-label={`${character.name}'s form`} value={form} onChange={(event) => setForm(event.target.value)} placeholder="a man" className={cn(CONTROL_SURFACE, "focusable h-8 w-48 px-2.5 hover:border-line-strong")} />
    <Select aria-label={`${character.name}'s pronoun`} value={pronoun} onChange={(event) => setPronoun(event.target.value)} size="sm" inline>
      <option value="">pronoun…</option>
      {CHARACTER_CAST_PRONOUNS.map((value) => <option key={value} value={value}>{value}</option>)}
    </Select>
    <Button size="sm" variant="subtle" disabled={busy || !embodiment || !form.trim() || !pronoun} onClick={() => void save(false)}>{busy ? <Spinner /> : null} Record form</Button>
    {recorded && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void save(true)}>Clear</Button>}
    {message && <span role={message.tone === "danger" ? "alert" : "status"} className={message.tone === "danger" ? "text-danger" : "text-good"}>{message.text}</span>}
  </li>;
}

/**
 * CHANGING A RECORDED FORM (owner, 2026-12-02): once recorded, every surface showed the form read-only, so a typo
 * typed into the first ask ("a women") could never be corrected. "Change…" opens the same row, prefilled, saving
 * through the same PATCH; it closes once the change is recorded.
 */
export function CastFormChange({ character, recorded, onSaved }: {
  character: Pick<Character, "id" | "name">;
  recorded: RecordedCastForm;
  onSaved: (form: CharacterCastFormV1 | null) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  return <div className="space-y-1">
    <Button size="xs" variant="ghost" aria-expanded={open} onClick={() => setOpen((value) => !value)}>{open ? "Cancel" : `Change what ${character.name} is…`}</Button>
    {open && <ul><CastFormRow character={character} recorded={recorded} onSaved={async (form) => { await onSaved(form); setOpen(false); }} /></ul>}
  </div>;
}
