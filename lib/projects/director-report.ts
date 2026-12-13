/**
 * Deterministic, LOCAL "director's read" generator. Turns shot attributes +
 * song analysis into a structured DirectorReport — an unapplied per-shot
 * RECOMMENDATION, a legacy MUTATION receipt, or a whole-video RUNDOWN (energy
 * arc, coverage, runtime, advisories). No LLM, no network, no fs.
 *
 * Determinism is a hard requirement: the report is persisted as a snapshot on
 * the assistant message, so a reload must re-render it identically. All note
 * variation comes from an FNV hash of `shot.id` — never Math.random / Date
 * (which would make a reloaded report drift from what the user saw). This module
 * stays pure + client-safe (no "server-only") so the UI could even preview it.
 */
import type {
  DirectorReport,
  DirectorRow,
  Energy,
  Project,
  RundownArc,
  Shot,
} from "./types";
import { resolveMotionEngine } from "@/lib/comfy/ltx-timing";
import type { DirectorAction, DirectorPlan } from "./director-intent";
import { directorRecommendationSummary } from "@/lib/director/authority";
import { CAMERA_MOVES } from "./presets";

// ── Pure helpers ──────────────────────────────────────────────────────────────

/** 32-bit FNV-1a hash — a stable, spread-out integer for a string. */
function fnv(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Pick a stable-but-varied option from a bank, seeded by a key. */
function pick<T>(bank: readonly T[], seedKey: string): T {
  return bank[fnv(seedKey) % bank.length];
}

/** Seconds → m:ss. */
export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

const ENERGY_RANK: Record<Energy, number> = { low: 1, medium: 2, high: 3, peak: 4 };

/** The most common energy in a set (ties broken toward the higher rank). */
function dominantEnergy(energies: Energy[]): Energy {
  const counts: Record<Energy, number> = { low: 0, medium: 0, high: 0, peak: 0 };
  for (const e of energies) counts[e]++;
  return (Object.keys(counts) as Energy[]).reduce((best, e) =>
    counts[e] > counts[best] || (counts[e] === counts[best] && ENERGY_RANK[e] > ENERGY_RANK[best])
      ? e
      : best,
  "low");
}

// ── Per-shot reasoning ──────────────────────────────────────────────────────

const PACING_BANK: Record<Energy, readonly string[]> = {
  low: ["holds still with longer takes", "lets the frame breathe, minimal movement", "sparse and quiet, a slow hold"],
  medium: ["keeps steady momentum", "flowing, textured cadence", "a moderate cut rhythm"],
  high: ["driving, cut-ready energy", "building kinetic intensity", "rising to a faster cadence"],
  peak: ["the money moment, maximal impact", "euphoric and saturated, quick cadence", "goes big with the fastest cuts"],
};

/**
 * Narrative role of a shot. Keyword-match the section string FIRST (it's often a
 * timecode like "0:12–0:30 · high", not a musical name), then fall back to
 * energy + POSITION. `position` is the shot's 0-based slot in the sorted
 * project (NOT shot.index, which develops gaps after deletions) and `total` is
 * the project shot count, so first/last detection stays correct. Never throws.
 */
export function roleFor(shot: Shot, position: number, total: number): string {
  const s = (shot.section || "").toLowerCase();
  if (/\b(pre[\s-]?chorus|build[\s-]?up|build)\b/.test(s)) return "tension climbing into the hook";
  if (/\b(chorus|drop|hook)\b/.test(s)) return "the hook / payoff";
  if (/\b(intro|open|opening)\b/.test(s)) return "opening statement, sets the world";
  if (/\b(verse)\b/.test(s)) return "narrative verse beat, carries the story";
  if (/\b(bridge|breakdown)\b/.test(s)) return "the turn, a change of texture";
  if (/\b(outro|end|ending|coda)\b/.test(s)) return "the resolve / come-down";
  // Fallback by position + energy.
  if (position === 0) return "cold open, sets the world";
  if (position === total - 1) return "final image, the resolve";
  if (shot.energy === "peak") return "a peak beat";
  return "connective beat";
}

/** The craft/method intent clause. */
function craftFor(shot: Shot): string {
  /*
   * A STORED legacy shot can still carry method "lipsync", so this arm is a
   * reader and stays. What changed on 2026-08-21 is the tense: it used to read
   * as a craft choice available to the producer, and the lane it names was
   * deleted in ab87ed5.
   */
  if (shot.method === "lipsync")
    return "an audio-driven performer take, recorded before that lane was removed; it cannot re-render";
  return resolveMotionEngine(shot.motionEngine, shot.durationSeconds) === "ltx"
    ? "cinematic hero take; strong directed motion, joint audio-video model (LTX 2.5)"
    : "atmospheric motion; sync in the edit, no lip constraint (paused legacy lane)";
}

/** The camera tail, e.g. "; camera: slow push-in", plus a peak-on-static nudge. */
function cameraTail(shot: Shot): string {
  if (!shot.cameraMove) return "";
  const move = CAMERA_MOVES.find((m) => m.id === shot.cameraMove);
  if (!move || !move.id) return "";
  const base = `; camera: ${move.label.toLowerCase()}`;
  if (shot.energy === "peak" && shot.cameraMove === "static")
    return `${base}. A peak on a locked-off frame; consider a crane/orbit for lift`;
  return base;
}

/** The audio-lock read for a shot with an audio range + song analysis. */

/**
 * Compose the per-shot director's note from a precomputed role (stable across
 * reloads, varied by shot id via the FNV pick — never Math.random/Date).
 */
export function noteFor(shot: Shot, role: string): string {
  const pacing = pick(PACING_BANK[shot.energy], `${shot.id}:pacing`);
  const craft = craftFor(shot);
  return `${role}; ${pacing}. ${craft}${cameraTail(shot)}.`;
}

/** Map every project shot id → its 0-based slot in the sorted project. */
function positionMap(project: Project): { posOf: Map<string, number>; total: number } {
  const sorted = [...project.shots].sort((a, b) => a.index - b.index);
  return { posOf: new Map(sorted.map((s, i) => [s.id, i])), total: sorted.length };
}

// ── Mutation report ─────────────────────────────────────────────────────────

function changeFor(
  plan: DirectorPlan,
  shot: Shot,
): { change: string; tone: DirectorRow["tone"] } {
  let change: string;
  let tone: DirectorRow["tone"] = "accent";
  switch (plan.action) {
    case "redo_all":
      change = "fresh seed → keyframe → clip";
      break;
    case "rerender_clip":
      change = "re-animate (fresh seed), keyframe kept";
      break;
    case "rerender_keyframe":
      change = "new keyframe (fresh seed)";
      break;
    case "edit_prompt":
      change = plan.promptNote ? `prompt +"${plan.promptNote}"` : "prompt updated";
      tone = "good";
      break;
    case "set_method":
      change = `method → ${plan.method ?? "?"}`;
      break;
    default:
      change = "—";
      tone = "muted";
  }
  if (shot.energy === "peak") tone = "warm";
  return { change, tone };
}

const ACTION_HEADLINE: Record<DirectorAction, (n: number, energy: Energy) => string> = {
  redo_all: (n, e) => `Full reset on ${n} shot${n === 1 ? "" : "s"}. Re-rolling from scratch${e === "peak" ? ", punching up the peaks" : ""}.`,
  rerender_clip: (n) => `Re-animating ${n} shot${n === 1 ? "" : "s"} with a fresh seed; keyframes kept.`,
  rerender_keyframe: (n) => `New keyframe${n === 1 ? "" : "s"} for ${n} shot${n === 1 ? "" : "s"} (fresh seed).`,
  edit_prompt: (n) => `Folded your note into ${n} shot${n === 1 ? "" : "s"} and re-rendering; seed kept for a close match.`,
  set_method: (n) => `Switched the method on ${n} shot${n === 1 ? "" : "s"}, then re-animating.`,
  reply: (n) => `${n} shot${n === 1 ? "" : "s"} noted.`,
};

/**
 * Build the per-shot MUTATION report. `updatedShots` are only the shots whose
 * patch actually applied (so a note never claims a change that was skipped).
 */
export function buildMutationReport(
  plan: DirectorPlan,
  updatedShots: Shot[],
  project: Project,
  contractWarning?: string | null,
): DirectorReport {
  const { posOf, total } = positionMap(project);
  const energies = updatedShots.map((s) => s.energy);
  const rows: DirectorRow[] = updatedShots.map((shot) => {
    const { change, tone } = changeFor(plan, shot);
    const role = roleFor(shot, posOf.get(shot.id) ?? 0, total);
    return {
      shotId: shot.id,
      index: shot.index,
      label: shot.label,
      section: shot.section,
      energy: shot.energy,
      method: shot.method,
      status: shot.status,
      durationSeconds: shot.durationSeconds,
      change,
      role,
      note: noteFor(shot, role),
      // `beatNoteFor` derived a beat/section note from the analysed track.
      beatNote: null,
      tone,
    };
  });

  const lipsync = updatedShots.filter((s) => s.method === "lipsync").length;
  const peaks = updatedShots.filter((s) => s.energy === "peak").length;
  const runtime = updatedShots.reduce((sum, s) => sum + s.durationSeconds, 0);
  const stats: DirectorReport["stats"] = [
    { label: "shots", value: String(updatedShots.length) },
  ];
  if (lipsync > 0) stats.push({ label: "lip-sync", value: String(lipsync) });
  if (peaks > 0) stats.push({ label: "peak", value: String(peaks), tone: "warm" });
  if (runtime > 0) stats.push({ label: "runtime", value: formatClock(runtime) });
  stats.push({ label: "seed", value: plan.newSeed ? "refreshed" : "kept" });

  const flags: string[] = [];
  if (contractWarning) flags.push(contractWarning);
  if (plan.action === "edit_prompt") flags.push("Seed kept. Say “completely redo” for a full reset.");

  return {
    kind: "mutation",
    headline: (ACTION_HEADLINE[plan.action] ?? ACTION_HEADLINE.reply)(
      updatedShots.length,
      energies.length ? dominantEnergy(energies) : "medium",
    ),
    stats,
    columns: ["#", "Shot", "Section", "Energy", "Method", "Change"],
    rows,
    flags: flags.length ? flags.slice(0, 6) : undefined,
  };
}

/**
 * Build the same deterministic per-shot read as a mutation report, but in
 * proposal tense. Nothing represented here has been persisted or rendered.
 */
export function buildRecommendationReport(
  plan: DirectorPlan,
  targetShots: Shot[],
  project: Project,
  contractWarning?: string | null,
): DirectorReport {
  const proposedShots = targetShots.map((shot) =>
    plan.action === "set_method" && plan.method ? { ...shot, method: plan.method } : shot,
  );
  const report = buildMutationReport(plan, proposedShots, project, contractWarning);
  const scope = targetShots.length === 1 ? "this shot" : `${targetShots.length} shots`;
  return {
    ...report,
    kind: "recommendation",
    headline: `Unapplied recommendation for ${scope}: ${directorRecommendationSummary(plan)}`,
    stats: report.stats.map((stat) =>
      stat.label === "seed"
        ? { ...stat, value: stat.value === "refreshed" ? "would refresh" : "would keep" }
        : stat,
    ),
    rows: report.rows.map((row) => ({
      ...row,
      change: row.change === "—" ? row.change : `would ${row.change}`,
      role: "Unapplied operator-requested proposal",
      note: `Stored method=${targetShots.find((shot) => shot.id === row.shotId)?.method ?? row.method}; proposed change=${row.change === "—" ? "none" : `would ${row.change}`}.`,
    })),
    flags: [
      "ADVISOR ONLY. No settings changed and no render queued.",
      ...(report.flags ?? []).map((flag) =>
        flag.startsWith("Seed kept")
          ? flag.replace("Seed kept", "Would keep seed")
          : flag,
      ),
    ].slice(0, 6),
  };
}

// ── Rundown report ───────────────────────────────────────────────────────────

/** Build the whole-video RUNDOWN report (or a subset of shots). */
export function buildRundownReport(project: Project, subset?: Shot[]): DirectorReport {
  const shots = (subset ?? project.shots).slice().sort((a, b) => a.index - b.index);
  const total = shots.length;
  /*
   * No track analysis. `songSeconds`, `bpm` and `keyLabel` below therefore stay
   * null — the project song lane was deleted on 2026-08-18.
   *
   * The FIELDS stay on `RundownArc`. `DirectorReport` is persisted whole into
   * `director_ledger.action_json` and re-read with no field-level migration, so
   * removing them would make an existing ledger row unparseable.
   */

  const rows: DirectorRow[] = shots.map((shot) => ({
      shotId: shot.id,
      index: shot.index,
      label: shot.label,
      section: shot.section,
      energy: shot.energy,
      method: shot.method,
      status: shot.status,
      durationSeconds: shot.durationSeconds,
      change: shot.status,
      role: "Stored shot configuration",
      note: `scene ${shot.sceneNumber ?? "unassigned"}; keyframe ${shot.keyframe ? "present" : "absent"}; clip ${shot.clip ? "present" : "absent"}.`,
      // `beatNoteFor` derived a beat/section note from the analysed track.
      beatNote: null,
      tone:
        shot.status === "failed"
          ? "danger"
          : shot.status === "approved"
            ? "good"
            : shot.energy === "peak"
              ? "warm"
              : "muted",
    }));

  const runtimeSeconds = shots.reduce((sum, s) => sum + s.durationSeconds, 0);
  const songSeconds: number | null = null;
  const rendered = shots.filter((s) => s.status === "completed" || s.status === "approved").length;
  const approved = shots.filter((s) => s.status === "approved").length;
  const failed = shots.filter((s) => s.status === "failed").length;
  const draft = shots.filter((s) => s.status === "draft").length;
  const energyMix: Record<Energy, number> = { low: 0, medium: 0, high: 0, peak: 0 };
  for (const s of shots) energyMix[s.energy]++;
  const peaks = shots.filter((s) => s.energy === "peak").map((s) => s.index);
  const arc: RundownArc = {
    shotCount: total,
    runtimeSeconds,
    songSeconds,
    runtimeDeltaSeconds: songSeconds != null ? Math.round(runtimeSeconds - songSeconds) : null,
    coverage: { rendered, approved, failed, draft, total },
    methodMix: {
      motion: shots.filter((s) => s.method === "motion").length,
      lipsync: shots.filter((s) => s.method === "lipsync").length,
    },
    energyMix,
    energyArc: shots.map((s) => s.energy),
    peaks,
    bpm: null,
    keyLabel: null,
  };

  const flags = rundownFacts(shots, arc);
  const deltaChip =
    arc.runtimeDeltaSeconds != null
      ? {
          label: arc.runtimeDeltaSeconds === 0 ? "on song" : arc.runtimeDeltaSeconds < 0 ? "under" : "over",
          value: `${arc.runtimeDeltaSeconds > 0 ? "+" : ""}${arc.runtimeDeltaSeconds}s`,
          tone: (Math.abs(arc.runtimeDeltaSeconds) >= 4 ? "warm" : "good") as "warm" | "good",
        }
      : null;
  const stats: DirectorReport["stats"] = [
    { label: "runtime", value: formatClock(runtimeSeconds) },
    ...(songSeconds != null ? [{ label: "song", value: formatClock(songSeconds) }] : []),
    ...(deltaChip ? [deltaChip] : []),
    { label: "rendered", value: `${rendered}/${total}`, tone: rendered === total && total > 0 ? "good" : "muted" },
    ...(failed > 0 ? [{ label: "failed", value: String(failed), tone: "danger" as const }] : []),
    ...(arc.bpm ? [{ label: "BPM", value: String(arc.bpm) }] : []),
  ];

  const headline =
    total === 0
      ? "No stored shots in this scope."
      : `${total} shot${total === 1 ? "" : "s"} · ${formatClock(runtimeSeconds)}${
          arc.runtimeDeltaSeconds != null ? ` (${arc.runtimeDeltaSeconds > 0 ? "+" : ""}${arc.runtimeDeltaSeconds}s vs song)` : ""
        } · ${rendered}/${total} rendered${flags.length ? ` · ${flags.length} recorded state${flags.length === 1 ? "" : "s"}` : ""}`;

  return {
    kind: "rundown",
    headline,
    stats,
    columns: ["#", "Shot", "Section", "Energy", "Method", "Status"],
    rows,
    arc,
    flags: flags.length ? flags : undefined,
  };
}

/** Stored-state facts only. No inferred quality diagnosis or creative remedy. */
function rundownFacts(shots: Shot[], arc: RundownArc): string[] {
  const flags: string[] = [];
  if (shots.length === 0) return flags;

  if (arc.coverage.failed > 0)
    flags.push(`${arc.coverage.failed} shot${arc.coverage.failed === 1 ? " has" : "s have"} stored status=failed.`);
  if (arc.coverage.draft > 0)
    flags.push(`${arc.coverage.draft} shot${arc.coverage.draft === 1 ? " has" : "s have"} stored status=draft.`);

  if (arc.runtimeDeltaSeconds != null && Math.abs(arc.runtimeDeltaSeconds) >= 4)
    flags.push(
      arc.runtimeDeltaSeconds < 0
        ? `Declared shot runtime is ${Math.abs(arc.runtimeDeltaSeconds)}s shorter than the analyzed song duration.`
        : `Declared shot runtime is ${arc.runtimeDeltaSeconds}s longer than the analyzed song duration.`,
    );

  return flags.slice(0, 6);
}
