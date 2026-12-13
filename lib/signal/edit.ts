import { degreeToMidi } from "@/lib/signal/theory";
import type { SectionSpec, SignalEnergy, SignalSpec, StepEvent } from "@/lib/signal/types";

/**
 * Manual-creation operations — the producer tier. The generated path and the
 * from-scratch path share one truth (SignalSpec); these pure functions are
 * the section/pattern editing verbs the UI speaks. Every mutation returns a
 * fresh spec; the route compile-checks before anything persists.
 */

const DRUM_HITS = new Set(["kick", "snare", "clap", "hatC", "hatO"]);

/** Sanitize a user/UI-supplied pattern for one lane+section. */
export function sanitizePattern(
  events: unknown,
  laneKind: string,
  sectionSteps: number,
): StepEvent[] | { error: string } {
  if (!Array.isArray(events)) return { error: "events must be an array." };
  if (events.length > 512) return { error: "Too many events for one section (max 512)." };
  const out: StepEvent[] = [];
  for (const raw of events) {
    if (!raw || typeof raw !== "object") return { error: "Invalid event." };
    const ev = raw as Record<string, unknown>;
    const step = typeof ev.step === "number" ? Math.floor(ev.step) : -1;
    if (step < 0 || step >= sectionSteps) return { error: `Step ${step} outside the section.` };
    const vel = typeof ev.vel === "number" ? Math.min(1, Math.max(0.05, ev.vel)) : 0.8;
    if (laneKind === "drums") {
      if (typeof ev.hit !== "string" || !DRUM_HITS.has(ev.hit)) {
        return { error: "Drum events need a valid hit." };
      }
      out.push({ step, vel, hit: ev.hit as StepEvent["hit"] });
    } else {
      const note = typeof ev.note === "number" ? Math.round(ev.note) : NaN;
      if (!Number.isFinite(note) || note < 21 || note > 108) {
        return { error: "Notes must be midi 21-108." };
      }
      const len = typeof ev.len === "number" ? Math.min(64, Math.max(1, Math.round(ev.len))) : 2;
      out.push({ step, vel, note, len });
    }
  }
  return out;
}

/** Write a lane+section pattern; the edited lane auto-locks (edits survive rerolls). */
export function setPattern(
  spec: SignalSpec,
  laneId: string,
  sectionId: string,
  events: StepEvent[],
): SignalSpec {
  return {
    ...spec,
    lanes: spec.lanes.map((lane) =>
      lane.id === laneId
        ? { ...lane, locked: true, patterns: { ...lane.patterns, [sectionId]: events } }
        : lane,
    ),
  };
}

function renumber(sections: SectionSpec[]): SectionSpec[] {
  let cursor = 0;
  return sections.map((s) => {
    const next = { ...s, startBar: cursor };
    cursor += s.bars;
    return next;
  });
}

/** Default chord plan for a hand-added section: the tonic 7th every bar. */
function tonicChords(spec: SignalSpec, bars: number): number[][] {
  return Array.from({ length: bars }, () =>
    [0, 2, 4, 6].map((d) => degreeToMidi(spec.root, spec.mode, d)),
  );
}

export function addSection(
  spec: SignalSpec,
  afterSectionId: string | null,
  bars: number,
  energy: SignalEnergy,
): SignalSpec {
  const clampedBars = Math.min(32, Math.max(1, Math.round(bars)));
  const id = `sec-m${spec.sections.reduce((m, s) => Math.max(m, Number(/\d+$/.exec(s.id)?.[0] ?? 0)), 0) + 1}`;
  const fresh: SectionSpec = {
    id,
    role: "groove",
    label: "section",
    energy,
    startBar: 0,
    bars: clampedBars,
    chords: tonicChords(spec, clampedBars),
    visualHint: "hand-built section",
  };
  const at = afterSectionId ? spec.sections.findIndex((s) => s.id === afterSectionId) : spec.sections.length - 1;
  const sections = [...spec.sections];
  sections.splice(at + 1, 0, fresh);
  return {
    ...spec,
    sections: renumber(sections),
    lanes: spec.lanes.map((lane) => ({ ...lane, patterns: { ...lane.patterns, [id]: [] } })),
  };
}

export function duplicateSection(spec: SignalSpec, sectionId: string): SignalSpec {
  const src = spec.sections.find((s) => s.id === sectionId);
  if (!src) return spec;
  const id = `sec-m${spec.sections.reduce((m, s) => Math.max(m, Number(/\d+$/.exec(s.id)?.[0] ??  0)), 0) + 1}`;
  const copy: SectionSpec = { ...src, id, label: `${src.label} copy`, chords: src.chords.map((c) => [...c]) };
  const at = spec.sections.findIndex((s) => s.id === sectionId);
  const sections = [...spec.sections];
  sections.splice(at + 1, 0, copy);
  return {
    ...spec,
    sections: renumber(sections),
    lanes: spec.lanes.map((lane) => ({
      ...lane,
      patterns: { ...lane.patterns, [id]: (lane.patterns[sectionId] ?? []).map((e) => ({ ...e })) },
    })),
  };
}

/**
 * Verse by subtraction as one gesture: duplicate the section, then switch
 * off the hook layers (lead/texture/fx by default) in the COPY. The copy
 * shares the original's DNA — same drums, same bass, same chords — which is
 * exactly why pro verses derive from the drop instead of being generated
 * separately.
 */
export function subtractSection(
  spec: SignalSpec,
  sectionId: string,
  muteLanes: string[] = ["lead", "texture", "fx"],
): SignalSpec {
  const before = new Set(spec.sections.map((s) => s.id));
  const dup = duplicateSection(spec, sectionId);
  const copy = dup.sections.find((s) => !before.has(s.id));
  if (!copy) return dup;
  return {
    ...dup,
    sections: dup.sections.map((s) => (s.id === copy.id ? { ...s, label: `${dup.sections.find((x) => x.id === sectionId)?.label ?? "section"} − sub`, energy: "medium" } : s)),
    lanes: dup.lanes.map((lane) =>
      muteLanes.includes(lane.id)
        ? { ...lane, mutedSections: [...new Set([...(lane.mutedSections ?? []), copy.id])] }
        : lane,
    ),
  };
}

/** Swap a section with its neighbor (arrangement reordering). */
export function moveSection(spec: SignalSpec, sectionId: string, dir: -1 | 1): SignalSpec {
  const at = spec.sections.findIndex((s) => s.id === sectionId);
  const to = at + dir;
  if (at === -1 || to < 0 || to >= spec.sections.length) return spec;
  const sections = [...spec.sections];
  [sections[at], sections[to]] = [sections[to], sections[at]];
  return { ...spec, sections: renumber(sections) };
}

export function removeSection(spec: SignalSpec, sectionId: string): SignalSpec {
  if (spec.sections.length <= 1) return spec; // never delete the last section
  const sections = renumber(spec.sections.filter((s) => s.id !== sectionId));
  return {
    ...spec,
    sections,
    lanes: spec.lanes.map((lane) => {
      const patterns = { ...lane.patterns };
      delete patterns[sectionId];
      return { ...lane, patterns };
    }),
  };
}

export function updateSection(
  spec: SignalSpec,
  sectionId: string,
  patch: { bars?: number; energy?: SignalEnergy; label?: string },
): SignalSpec {
  const sections = spec.sections.map((s) => {
    if (s.id !== sectionId) return s;
    const bars = patch.bars != null ? Math.min(32, Math.max(1, Math.round(patch.bars))) : s.bars;
    // Chord plan follows the new length (repeat/truncate).
    const chords = Array.from({ length: bars }, (_, i) => s.chords[i % s.chords.length] ?? s.chords[0]);
    return {
      ...s,
      bars,
      chords,
      energy: patch.energy ?? s.energy,
      label: typeof patch.label === "string" ? patch.label.slice(0, 40) || s.label : s.label,
    };
  });
  const target = sections.find((s) => s.id === sectionId)!;
  const maxStep = target.bars * spec.stepsPerBar;
  return {
    ...spec,
    sections: renumber(sections),
    // Clip lane events that fell off a shortened section.
    lanes: spec.lanes.map((lane) => ({
      ...lane,
      patterns: {
        ...lane.patterns,
        [sectionId]: (lane.patterns[sectionId] ?? []).filter((e) => e.step < maxStep),
      },
    })),
  };
}

/** A from-scratch spec: one 8-bar loop, tonic harmony, every lane empty. */
export function blankSpec(base: SignalSpec): SignalSpec {
  const section: SectionSpec = {
    id: "sec-0",
    role: "groove",
    label: "loop",
    energy: "medium",
    startBar: 0,
    bars: 8,
    chords: tonicChords(base, 8),
    visualHint: "hand-built from scratch",
  };
  return {
    ...base,
    sections: [section],
    lanes: base.lanes.map((lane) => ({ ...lane, locked: false, patterns: { [section.id]: [] } })),
  };
}
