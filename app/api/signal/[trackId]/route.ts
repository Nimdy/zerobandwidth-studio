import { NextResponse, type NextRequest } from "next/server";
import { compileSpec, CompileError } from "@/lib/signal/compile";
import { emitCode } from "@/lib/signal/emit";
import { generateSpec, regenerateLane } from "@/lib/signal/generator";
import { deleteTrack, getTrack, updateTrack } from "@/lib/signal/store-server";
import { validateControls } from "@/lib/signal/validate";
import { resolveSamplePath } from "@/lib/signal/sample-server";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import { addSection, duplicateSection, moveSection, removeSection, sanitizePattern, setPattern, subtractSection, updateSection } from "@/lib/signal/edit";
import { LANE_VOICES, type SignalControls, type SignalSpec, type VoiceId } from "@/lib/signal/types";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ trackId: string }> };

/**
 * Returns one Signal track: its controls, spec, emitted pattern code and render state.
 * Returns `{ track }`; 404 when missing. Writes nothing.
 */
export async function GET(_req: NextRequest, { params }: Ctx) {
  const { trackId } = await params;
  const track = await getTrack(trackId);
  if (!track) return NextResponse.json({ error: "Track not found." }, { status: 404 });
  return NextResponse.json({ track });
}

/**
 * Mutate a track. Supported ops:
 * - { name }                          rename
 * - { controls }                      re-validate + regenerate whole spec (locked lanes preserved)
 * - { regenerateLaneId, variation? }  reroll one lane (locks respected)
 * - { lane: {id, ...mix} }            lane mix state (mute/gain/pan/locked/voice)
 * - { pattern: {laneId, sectionId, events} }  write a hand-edited pattern (auto-locks the lane)
 * - { section: {op, ...} }            add/duplicate/subtract/move/remove/update sections
 * - { fades: {inSec?, outSec?} }      track fade-in/out
 * - { laneSection: {laneId, sectionId, muted} }  arrangement-matrix cell toggle
 * - { sweep: {laneId, sectionId, param?, fromHz?, toHz?, clear?} }  filter sweep on one cell
 * - { cellFade: {laneId, sectionId, fade, bars?} }  fade on one cell
 * - { soloLane: {laneId} | {clear: true} }  solo one lane, or clear the solo
 * - { sample: {op: "add" | "update" | "remove", ...} }  audio sample layers
 * - { controls: {...}, restore: true }  restore the ORIGINAL arrangement (locked lanes kept)
 */
export async function PATCH(request: NextRequest, { params }: Ctx) {
  const { trackId } = await params;
  const track = await getTrack(trackId);
  if (!track) return NextResponse.json({ error: "Track not found." }, { status: 404 });
  const body = (await request.json().catch(() => null)) as {
    name?: string;
    controls?: Partial<SignalControls>;
    regenerateLaneId?: string;
    variation?: number;
    lane?: { id: string; muted?: boolean; locked?: boolean; gain?: number; pan?: number; voice?: string };
    pattern?: { laneId: string; sectionId: string; events: unknown };
    section?:
      | { op: "add"; afterSectionId?: string; bars?: number; energy?: "low" | "medium" | "high" | "peak" }
      | { op: "duplicate"; sectionId: string }
      | { op: "subtract"; sectionId: string; muteLanes?: string[] }
      | { op: "move"; sectionId: string; dir: -1 | 1 }
      | { op: "remove"; sectionId: string }
      | { op: "update"; sectionId: string; bars?: number; energy?: "low" | "medium" | "high" | "peak"; label?: string };
    fades?: { inSec?: number; outSec?: number };
    sweep?: { laneId: string; sectionId: string; param?: "lowpass" | "highpass"; fromHz?: number; toHz?: number; clear?: boolean };
    laneSection?: { laneId: string; sectionId: string; muted: boolean };
    cellFade?: { laneId: string; sectionId: string; fade: "in" | "out" | null; bars?: number };
    soloLane?: { laneId: string } | { clear: true };
    sample?:
      | { op: "add"; name?: string; source: { kind: "public"; path: string } | { kind: "input"; filename: string }; gain?: number; pan?: number; duck?: boolean; offsetSec?: number }
      | { op: "update"; id: string; gain?: number; pan?: number; muted?: boolean; duck?: boolean; offsetSec?: number }
      | { op: "remove"; id: string };
    restore?: boolean;
  } | null;
  if (!body) return NextResponse.json({ error: "Invalid body." }, { status: 400 });

  let spec: SignalSpec = track.spec;
  let controls = track.controls;

  // Tempo/swing are COMPILE-TIME properties — patterns are grid-based, so a
  // bpm change must not regenerate a single note. If the controls patch only
  // touches bpm/swing, apply it in place (and allow the full 60-200 range,
  // not the genre's compose-time band).
  const controlKeys = body.controls ? Object.keys(body.controls) : [];
  const inPlaceOnly =
    body.controls &&
    !body.restore &&
    controlKeys.length > 0 &&
    controlKeys.every((k) => k === "bpm" || k === "swing");
  if (inPlaceOnly) {
    const bpm =
      typeof body.controls!.bpm === "number" && Number.isFinite(body.controls!.bpm)
        ? Math.round(Math.min(200, Math.max(60, body.controls!.bpm)))
        : controls.bpm;
    const swing =
      typeof body.controls!.swing === "number" && Number.isFinite(body.controls!.swing)
        ? Math.min(1, Math.max(0, body.controls!.swing))
        : controls.swing;
    controls = { ...controls, bpm, swing };
    spec = { ...spec, bpm, swing };
    body.controls = undefined; // handled — skip the regeneration path
  }

  if (body.controls) {
    const validated = validateControls({ ...track.controls, ...body.controls });
    if ("error" in validated) return NextResponse.json({ error: validated.error }, { status: 400 });
    controls = validated.controls;
    const fresh = generateSpec(controls);
    if (body.restore) {
      // Restore to the original arrangement: everything regenerates fresh
      // except lanes the user explicitly locked (their edits are sacred).
      spec = {
        ...fresh,
        lanes: fresh.lanes.map((lane) => {
          const prev = track.spec.lanes.find((l) => l.id === lane.id);
          return prev?.locked
            ? { ...lane, patterns: prev.patterns, locked: true, automation: prev.automation, gain: prev.gain, pan: prev.pan, voice: prev.voice }
            : lane;
        }),
      };
    } else {
      // Preserve locked lanes and lane mix state across a full regeneration.
      spec = {
        ...fresh,
        lanes: fresh.lanes.map((lane) => {
          const prev = track.spec.lanes.find((l) => l.id === lane.id);
          if (!prev) return lane;
          const kept = prev.locked ? prev.patterns : lane.patterns;
          return {
            ...lane,
            patterns: kept,
            locked: prev.locked,
            muted: prev.muted,
            gain: prev.gain,
            pan: prev.pan,
            voice: prev.voice,
            automation: prev.locked ? prev.automation : lane.automation,
            mutedSections: prev.mutedSections,
            cellFades: prev.cellFades,
          };
        }),
      };
    }
  }

  if (body.regenerateLaneId) {
    spec = regenerateLane(controls, spec, body.regenerateLaneId, body.variation ?? Math.floor(Math.random() * 1e6));
  }

  if (body.lane) {
    spec = {
      ...spec,
      lanes: spec.lanes.map((lane) => {
        if (lane.id !== body.lane!.id) return lane;
        const voice =
          typeof body.lane!.voice === "string" &&
          LANE_VOICES[lane.kind].includes(body.lane!.voice as VoiceId)
            ? (body.lane!.voice as VoiceId)
            : lane.voice;
        return {
          ...lane,
          voice,
          muted: body.lane!.muted ?? lane.muted,
          locked: body.lane!.locked ?? lane.locked,
          gain: typeof body.lane!.gain === "number" ? Math.min(1.5, Math.max(0, body.lane!.gain)) : lane.gain,
          pan: typeof body.lane!.pan === "number" ? Math.min(1, Math.max(-1, body.lane!.pan)) : lane.pan,
        };
      }),
    };
  }

  if (body.pattern) {
    const lane = spec.lanes.find((l) => l.id === body.pattern!.laneId);
    const section = spec.sections.find((sec) => sec.id === body.pattern!.sectionId);
    if (!lane || !section) {
      return NextResponse.json({ error: "Unknown lane or section." }, { status: 400 });
    }
    const events = sanitizePattern(body.pattern.events, lane.kind, section.bars * spec.stepsPerBar);
    if ("error" in events) return NextResponse.json({ error: events.error }, { status: 400 });
    spec = setPattern(spec, lane.id, section.id, events);
  }

  if (body.section) {
    const op = body.section;
    if (op.op === "add") spec = addSection(spec, op.afterSectionId ?? null, op.bars ?? 8, op.energy ?? "medium");
    else if (op.op === "duplicate") spec = duplicateSection(spec, op.sectionId);
    else if (op.op === "subtract")
      spec = subtractSection(
        spec,
        op.sectionId,
        Array.isArray(op.muteLanes)
          ? op.muteLanes.filter((l): l is string => typeof l === "string").slice(0, 6)
          : undefined,
      );
    else if (op.op === "remove") spec = removeSection(spec, op.sectionId);
    else if (op.op === "move") spec = moveSection(spec, op.sectionId, op.dir === -1 ? -1 : 1);
    else if (op.op === "update") spec = updateSection(spec, op.sectionId, op);
  }

  if (body.sweep) {
    const lane = spec.lanes.find((l) => l.id === body.sweep!.laneId);
    const section = spec.sections.find((sec) => sec.id === body.sweep!.sectionId);
    if (!lane || !section) return NextResponse.json({ error: "Unknown lane or section." }, { status: 400 });
    const automation = { ...(lane.automation ?? {}) };
    if (body.sweep.clear) {
      delete automation[section.id];
    } else {
      const clampHz = (v: unknown, fb: number) =>
        typeof v === "number" && Number.isFinite(v) ? Math.min(16000, Math.max(20, v)) : fb;
      automation[section.id] = {
        param: body.sweep.param === "highpass" ? "highpass" : "lowpass",
        fromHz: clampHz(body.sweep.fromHz, 200),
        toHz: clampHz(body.sweep.toHz, 2000),
      };
    }
    spec = {
      ...spec,
      lanes: spec.lanes.map((l) => (l.id === lane.id ? { ...l, automation } : l)),
    };
  }

  if (body.laneSection) {
    const { laneId, sectionId, muted } = body.laneSection;
    if (!spec.lanes.some((l) => l.id === laneId) || !spec.sections.some((sec) => sec.id === sectionId)) {
      return NextResponse.json({ error: "Unknown lane or section." }, { status: 400 });
    }
    spec = {
      ...spec,
      lanes: spec.lanes.map((l) => {
        if (l.id !== laneId) return l;
        const set = new Set(l.mutedSections ?? []);
        if (muted) set.add(sectionId);
        else set.delete(sectionId);
        return { ...l, mutedSections: [...set] };
      }),
    };
  }

  if (body.sample) {
    const op = body.sample;
    const clamp = (v: unknown, lo: number, hi: number, fb: number) =>
      typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fb;
    const samples = [...(spec.samples ?? [])];
    if (op.op === "add") {
      if (samples.length >= 8) return NextResponse.json({ error: "Max 8 audio layers." }, { status: 400 });
      const abs = op.source ? resolveSamplePath(op.source) : null;
      if (!abs) return NextResponse.json({ error: "Invalid audio source." }, { status: 400 });
      try {
        await fs.access(abs);
      } catch {
        return NextResponse.json({ error: "Audio file not found." }, { status: 404 });
      }
      samples.push({
        id: randomUUID().slice(0, 8),
        name: (op.name ?? (op.source.kind === "public" ? op.source.path.split("/").pop() : op.source.filename) ?? "layer").slice(0, 60),
        source: op.source,
        gain: clamp(op.gain, 0, 1.5, 0.9),
        pan: clamp(op.pan, -1, 1, 0),
        muted: false,
        duck: op.duck === true,
        offsetSec: clamp(op.offsetSec, 0, 600, 0),
      });
    } else if (op.op === "update") {
      const at = samples.findIndex((c) => c.id === op.id);
      if (at === -1) return NextResponse.json({ error: "Unknown audio layer." }, { status: 400 });
      samples[at] = {
        ...samples[at],
        gain: clamp(op.gain, 0, 1.5, samples[at].gain),
        pan: clamp(op.pan, -1, 1, samples[at].pan),
        muted: typeof op.muted === "boolean" ? op.muted : samples[at].muted,
        duck: typeof op.duck === "boolean" ? op.duck : samples[at].duck,
        offsetSec: clamp(op.offsetSec, 0, 600, samples[at].offsetSec),
      };
    } else if (op.op === "remove") {
      const at = samples.findIndex((c) => c.id === op.id);
      if (at !== -1) samples.splice(at, 1);
    }
    spec = { ...spec, samples };
  }

  if (body.cellFade) {
    const { laneId, sectionId, fade } = body.cellFade;
    if (!spec.lanes.some((l) => l.id === laneId) || !spec.sections.some((sec) => sec.id === sectionId)) {
      return NextResponse.json({ error: "Unknown lane or section." }, { status: 400 });
    }
    spec = {
      ...spec,
      lanes: spec.lanes.map((l) => {
        if (l.id !== laneId) return l;
        const cellFades = { ...(l.cellFades ?? {}) };
        if (fade === "in" || fade === "out") {
          const bars =
            typeof body.cellFade!.bars === "number" && Number.isFinite(body.cellFade!.bars)
              ? Math.max(1, Math.min(32, Math.round(body.cellFade!.bars)))
              : undefined;
          cellFades[sectionId] = bars ? { dir: fade, bars } : { dir: fade };
        } else delete cellFades[sectionId];
        return { ...l, cellFades };
      }),
    };
  }

  if (body.soloLane) {
    const solo = body.soloLane;
    spec = {
      ...spec,
      lanes: spec.lanes.map((l) => ({
        ...l,
        muted: "clear" in solo ? false : l.id !== solo.laneId,
      })),
    };
  }

  if (body.fades) {
    spec = {
      ...spec,
      fadeInSec: typeof body.fades.inSec === "number" ? Math.min(15, Math.max(0, body.fades.inSec)) : spec.fadeInSec,
      fadeOutSec: typeof body.fades.outSec === "number" ? Math.min(15, Math.max(0, body.fades.outSec)) : spec.fadeOutSec,
    };
  }

  try {
    compileSpec(spec);
  } catch (e) {
    const msg = e instanceof CompileError ? e.message : "Spec failed to compile.";
    return NextResponse.json({ error: msg }, { status: 422 });
  }

  const updated = await updateTrack(trackId, {
    ...(typeof body.name === "string" ? { name: body.name.trim().slice(0, 120) } : {}),
    controls,
    spec,
    code: emitCode(spec),
    // A structural change makes the previous render STALE (not gone): the
    // old audio keeps playing/streaming, the UI shows "changes detected".
    ...(body.controls || inPlaceOnly || body.regenerateLaneId || body.pattern || body.section || body.fades || body.sweep || body.laneSection || body.sample || body.cellFade || body.soloLane
      ? { render: track.render ? { ...track.render, stale: true } : null }
      : {}),
  });
  return NextResponse.json({ track: updated });
}

/**
 * Deletes a Signal track from the Signal store. Its rendered WAV stays in ComfyUI's input folder.
 * Returns `{ ok: true }`; 404 when missing.
 */
export async function DELETE(_req: NextRequest, { params }: Ctx) {
  const { trackId } = await params;
  const ok = await deleteTrack(trackId);
  if (!ok) return NextResponse.json({ error: "Track not found." }, { status: 404 });
  return NextResponse.json({ ok: true });
}
