import { NOTE_NAMES } from "@/lib/signal/theory";
import type { LaneSpec, SignalSpec } from "@/lib/signal/types";

/**
 * Emit human-readable pattern code from the spec — a DISPLAY/EXPORT artifact,
 * never evaluated (the spec is the source of truth; the DSP renders from the
 * compiled spec directly). This is deliberately our own step-grid notation,
 * not Tidal/Strudel mini-notation: the Tidal project treats ports referencing
 * their source as derivative works, so the surface syntax is original too.
 */

const HIT_CODE: Record<string, string> = { kick: "K", snare: "S", clap: "C", hatC: "h", hatO: "O" };

function midiName(midi: number): string {
  return `${NOTE_NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
}

function laneCode(spec: SignalSpec, lane: LaneSpec): string {
  const lines: string[] = [`lane ${lane.id} · voice=${lane.voice} gain=${lane.gain} pan=${lane.pan}`];
  for (const section of spec.sections) {
    const events = lane.patterns[section.id] ?? [];
    if (events.length === 0) {
      lines.push(`  [${section.label}]`);
      continue;
    }
    if (lane.kind === "drums") {
      // One 16-step grid row per bar, condensed to unique rows with ×count.
      const rows: string[] = [];
      for (let bar = 0; bar < section.bars; bar += 1) {
        const grid = Array.from({ length: spec.stepsPerBar }, () => ".");
        for (const ev of events) {
          if (Math.floor(ev.step / spec.stepsPerBar) === bar && ev.hit) {
            const s = ev.step % spec.stepsPerBar;
            grid[s] = grid[s] === "." ? HIT_CODE[ev.hit] : "*";
          }
        }
        rows.push(grid.join(""));
      }
      const condensed: { row: string; count: number }[] = [];
      for (const row of rows) {
        const last = condensed[condensed.length - 1];
        if (last && last.row === row) last.count += 1;
        else condensed.push({ row, count: 1 });
      }
      lines.push(`  [${section.label}]`);
      for (const { row, count } of condensed) {
        lines.push(`    ${row}${count > 1 ? `  x${count}` : ""}`);
      }
    } else {
      const notes = events
        .slice(0, 24)
        .map((ev) => `${ev.note != null ? midiName(ev.note) : "fx"}@${ev.step}${ev.len ? `~${ev.len}` : ""}`)
        .join(" ");
      lines.push(`  [${section.label}] ${notes}${events.length > 24 ? ` … +${events.length - 24}` : ""}`);
    }
  }
  return lines.join("\n");
}

export function emitCode(spec: SignalSpec): Record<string, string> {
  const out: Record<string, string> = {};
  for (const lane of spec.lanes) out[lane.id] = laneCode(spec, lane);
  return out;
}
