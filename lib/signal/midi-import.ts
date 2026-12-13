import type { StepEvent } from "@/lib/signal/types";

/**
 * Minimal SMF reader for importing compositions INTO lanes — the reverse of
 * the MIDI export. Handles format 0/1, running status, and note-on/off
 * pairing; quantizes to the 16th grid. Drum channel (10) maps GM notes back
 * to our hits; tonal notes carry pitch + length.
 */

const GM_TO_HIT: Record<number, StepEvent["hit"]> = {
  35: "kick", 36: "kick",
  38: "snare", 40: "snare",
  39: "clap",
  42: "hatC", 44: "hatC",
  46: "hatO",
};

interface RawNote {
  tick: number;
  note: number;
  vel: number;
  lenTicks: number;
  channel: number;
}

export interface ParsedMidi {
  ppq: number;
  notes: RawNote[];
}

export function parseMidi(data: Uint8Array): ParsedMidi | { error: string } {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (data.length < 14 || String.fromCharCode(...data.slice(0, 4)) !== "MThd") {
    return { error: "Not a MIDI file (missing MThd)." };
  }
  const ppq = view.getUint16(12);
  if (ppq & 0x8000) return { error: "SMPTE-time MIDI files aren't supported." };
  const tracks = view.getUint16(10);
  const notes: RawNote[] = [];
  let at = 8 + view.getUint32(4);

  for (let t = 0; t < tracks && at + 8 <= data.length; t += 1) {
    if (String.fromCharCode(...data.slice(at, at + 4)) !== "MTrk") break;
    const len = view.getUint32(at + 4);
    let pos = at + 8;
    const end = Math.min(pos + len, data.length);
    let tick = 0;
    let running = 0;
    const open = new Map<string, { tick: number; vel: number }>();

    const vlq = () => {
      let v = 0;
      while (pos < end) {
        const b = data[pos];
        pos += 1;
        v = (v << 7) | (b & 0x7f);
        if (!(b & 0x80)) break;
      }
      return v;
    };

    while (pos < end) {
      tick += vlq();
      if (pos >= end) break;
      let status = data[pos];
      if (status & 0x80) {
        pos += 1;
        if (status < 0xf0) running = status;
      } else {
        status = running; // running status: reuse the previous channel status
      }
      if (status === 0xff) {
        pos += 1; // meta type
        const mlen = vlq();
        pos += mlen;
        continue;
      }
      if (status === 0xf0 || status === 0xf7) {
        const slen = vlq();
        pos += slen;
        continue;
      }
      const kind = status & 0xf0;
      const channel = status & 0x0f;
      if (kind === 0x90 || kind === 0x80) {
        const note = data[pos];
        const vel = data[pos + 1];
        pos += 2;
        const key = `${channel}:${note}`;
        if (kind === 0x90 && vel > 0) {
          open.set(key, { tick, vel });
        } else {
          const started = open.get(key);
          if (started) {
            open.delete(key);
            notes.push({
              tick: started.tick,
              note,
              vel: started.vel,
              lenTicks: Math.max(1, tick - started.tick),
              channel,
            });
          }
        }
      } else if (kind === 0xc0 || kind === 0xd0) {
        pos += 1;
      } else {
        pos += 2; // other channel messages carry 2 data bytes
      }
    }
    at += 8 + len;
  }
  if (notes.length === 0) return { error: "No notes found in the MIDI file." };
  if (notes.length > 20_000) return { error: "MIDI file too dense (>20k notes)." };
  return { ppq, notes };
}

/**
 * Quantize parsed notes onto the 16th grid as absolute steps from bar 0.
 * Drum-channel notes map through the GM table; tonal notes keep pitch.
 */
export function midiToStepEvents(
  parsed: ParsedMidi,
  laneKind: string,
): { step: number; ev: StepEvent }[] {
  const stepTicks = parsed.ppq / 4;
  const out: { step: number; ev: StepEvent }[] = [];
  for (const n of parsed.notes) {
    const isDrumChannel = n.channel === 9;
    if (laneKind === "drums") {
      const hit = GM_TO_HIT[n.note] ?? (isDrumChannel ? undefined : undefined);
      if (!hit) continue;
      out.push({
        step: Math.round(n.tick / stepTicks),
        ev: { step: 0, vel: Math.min(1, Math.max(0.1, n.vel / 127)), hit },
      });
    } else {
      if (isDrumChannel) continue;
      if (n.note < 21 || n.note > 108) continue;
      out.push({
        step: Math.round(n.tick / stepTicks),
        ev: {
          step: 0,
          vel: Math.min(1, Math.max(0.1, n.vel / 127)),
          note: n.note,
          len: Math.max(1, Math.min(64, Math.round(n.lenTicks / stepTicks))),
        },
      });
    }
  }
  return out;
}
