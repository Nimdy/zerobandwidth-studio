"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { LabSlotRule, LabSlotValue } from "@/lib/lab/lab-modes";
import { Select } from "@/components/ui/primitives";

/**
 * ONE DECLARED SLOT, AS A CONTROL. Built only from the rule the offer carries
 * for the chosen package, so a knob the package does not declare cannot
 * appear: the Advanced drawer and "Change one thing" both draw from here.
 *
 * A number is a number field on the rule's own bounds; a named value (a
 * stage-2 ladder, a sampler, a bit depth) is a select of the rule's options,
 * whose `value` is the literal the slot binds. `house` marks the package's own
 * template literal, so the artist can always see where production stands.
 * The rule's plain label leads; the slot's own id follows in muted mono
 * (2026-11-15), so an advanced user can match it to a receipt's bindings.
 */

/**
 * THE ADVANCED AREA (owner, 2026-11-15: "brand new users are able to easily do everything ... and the advanced users
 * ... can get laser focus and drill down and tweak stuff as they want"). A video tool's technical controls (engine,
 * levers, exact size and frame rate, seeds, the negative, the exact request) sit in one labelled area under the few
 * choices a new user needs. The tool owns whether it is open and remembers that in this browser; this only draws it.
 * Its children stay mounted while it is closed (`hidden`), so a value set in it is still what Render sends, and
 * `summary` says what it holds while it is closed.
 */
export function LabAdvancedArea({ id, open, onToggle, summary, children }: {
  id: string;
  open: boolean;
  onToggle: () => void;
  summary?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={`${id}-toggle`} data-lab-advanced={open ? "open" : "closed"} className="min-w-0 rounded-md border border-line/70 bg-bg/30">
      <button id={`${id}-toggle`} type="button" aria-expanded={open} aria-controls={id} onClick={onToggle} className="focusable flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left hover:bg-panel-2/40">
        <span aria-hidden className="w-3 shrink-0 text-meta text-muted">{open ? "▾" : "▸"}</span>
        <span className="text-meta font-semibold text-fg">Advanced settings</span>
        <span className="ml-auto shrink-0 text-2xs text-muted">{open ? "hide" : "show"}</span>
      </button>
      {!open && summary && <div className="px-2.5 pb-2 pl-7 text-2xs leading-relaxed text-muted">{summary}</div>}
      <div id={id} hidden={!open} className="min-w-0 space-y-3 border-t border-line/60 px-2.5 py-2.5">{children}</div>
    </section>
  );
}

export function labSlotValueLabel(rule: LabSlotRule, value: LabSlotValue): string {
  if (rule.valueKind === "enum") {
    return rule.options.find((option) => option.value === value)?.label ?? String(value);
  }
  if (rule.valueKind === "adapter") {
    const sha = /^cockpit\/([a-f0-9]{64})\.safetensors$/.exec(String(value))?.[1];
    return sha ? `adapter ${sha.slice(0, 12)}` : "no adapter";
  }
  if (rule.valueKind === "attention-spans" || rule.valueKind === "attention-rows") return String(value);
  return `${value}${rule.unit ? ` ${rule.unit}` : ""}`;
}

export function LabSlotControl({
  rule,
  value,
  house,
  idPrefix,
  onChange,
}: {
  rule: LabSlotRule;
  value: LabSlotValue;
  house: LabSlotValue;
  idPrefix: string;
  onChange: (value: LabSlotValue) => void;
}) {
  const id = `${idPrefix}-${rule.id}`;
  const explicit = "requiresExplicitValue" in rule && rule.requiresExplicitValue;
  const moved = value !== house;
  return (
    <div className="min-w-0 space-y-0.5">
      <label htmlFor={id} className="flex items-baseline justify-between gap-2 text-meta text-fg/90">
        <span className="min-w-0">{rule.label} <span className="font-mono text-3xs text-muted/70">{rule.id}</span></span>
        <span className={cn("shrink-0 text-2xs", moved ? "text-accent" : "text-muted")}>
          {explicit ? "Required · no default" : moved ? `House ${labSlotValueLabel(rule, house)}` : "House"}
        </span>
      </label>
      {rule.valueKind === "adapter" ? (
        /* An adapter is chosen by "Who's in it" beside the words, where its trigger is checked; here it is only named. */
        <p id={id} className="font-mono text-xs text-fg/90">{labSlotValueLabel(rule, value)}</p>
      ) : rule.valueKind === "attention-spans" || rule.valueKind === "attention-rows" ? (
        <textarea id={id} value={String(value ?? "")} rows={rule.valueKind === "attention-spans" ? 4 : 2}
          maxLength={rule.valueKind === "attention-spans" ? 16384 : 4096}
          onChange={(event) => onChange(event.target.value)} spellCheck={false}
          className="focusable w-full min-w-0 rounded-md border border-line bg-panel-2 px-2 py-1 font-mono text-xs text-fg" />
      ) : rule.valueKind === "enum" ? (
        <Select
          id={id}
          value={String(rule.options.findIndex((option) => option.value === value))}
          onChange={(event) => { const option = rule.options[Number(event.target.value)]; if (option) onChange(option.value); }}
          size="sm"
        >
          {rule.options.map((option, index) => (
            <option key={option.id} value={String(index)}>{option.label}</option>
          ))}
        </Select>
      ) : (
        <input
          id={id}
          type="number"
          min={rule.min}
          max={rule.max}
          step={rule.step ?? (rule.valueKind === "integer" ? rule.multipleOf ?? 1 : 0.01)}
          value={Number.isFinite(value as number) ? String(value) : ""}
          onChange={(event) => onChange(explicit && event.target.value === "" ? "" : Number(event.target.value))}
          className="focusable w-full rounded-md border border-line bg-panel-2 px-2 py-1 font-mono text-xs text-fg"
        />
      )}
      {rule.note && <p className="text-2xs leading-snug text-muted/90">{rule.note}</p>}
    </div>
  );
}
