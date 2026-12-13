import { NextResponse, type NextRequest } from "next/server";
import { getTrack } from "@/lib/signal/store-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ trackId: string }> };

const GM_DRUMS: Record<string, number> = { kick: 36, snare: 38, clap: 39, hatC: 42, hatO: 46 };
const PPQ = 480; // ticks per quarter → a 16th step = 120 ticks

function vlq(n: number): number[] {
  const bytes = [n & 0x7f];
  let rest = n >> 7;
  while (rest > 0) {
    bytes.unshift((rest & 0x7f) | 0x80);
    rest >>= 7;
  }
  return bytes;
}

interface MidiEv {
  tick: number;
  bytes: number[];
}

function trackChunk(events: MidiEv[], name: string): Buffer {
  const sorted = [...events].sort((a, b) => a.tick - b.tick);
  const out: number[] = [
    ...vlq(0), 0xff, 0x03, name.length, ...[...name].map((c) => c.charCodeAt(0) & 0x7f),
  ];
  let cursor = 0;
  for (const ev of sorted) {
    out.push(...vlq(Math.max(0, ev.tick - cursor)), ...ev.bytes);
    cursor = ev.tick;
  }
  out.push(...vlq(0), 0xff, 0x2f, 0x00); // end of track
  const header = Buffer.alloc(8);
  header.write("MTrk", 0);
  header.writeUInt32BE(out.length, 4);
  return Buffer.concat([header, Buffer.from(out)]);
}

/**
 * Exports the Signal track's composition as a Standard MIDI File (type 1) — the escape hatch
 * into real DAWs. Hand-rolled SMF bytes (open spec): one tempo track + one
 * track per lane; drums land on GM channel 10 with the standard note map.
 * Answers `audio/midi` as an attachment named after the track; 404 when the track is missing.
 * Writes nothing.
 */
export async function GET(_req: NextRequest, { params }: Ctx) {
  const { trackId } = await params;
  const track = await getTrack(trackId);
  if (!track) return NextResponse.json({ error: "Track not found." }, { status: 404 });
  const spec = track.spec;
  const stepTicks = PPQ / 4;

  // Tempo/meta track.
  const usPerQuarter = Math.round(60_000_000 / spec.bpm);
  const tempoTrack = trackChunk(
    [{ tick: 0, bytes: [0xff, 0x51, 0x03, (usPerQuarter >> 16) & 0xff, (usPerQuarter >> 8) & 0xff, usPerQuarter & 0xff] }],
    track.name.slice(0, 60),
  );

  const laneTracks = spec.lanes
    .filter((lane) => Object.values(lane.patterns).some((p) => p.length > 0))
    .map((lane, idx) => {
      const isDrums = lane.kind === "drums";
      const channel = isDrums ? 9 : idx % 8 === 9 ? 8 : idx % 8; // ch10 = drums
      const events: MidiEv[] = [];
      for (const section of spec.sections) {
        const base = section.startBar * spec.stepsPerBar * stepTicks;
        for (const ev of lane.patterns[section.id] ?? []) {
          const tick = base + ev.step * stepTicks;
          const note = isDrums ? GM_DRUMS[ev.hit ?? "kick"] : ev.note;
          if (note == null) continue;
          const vel = Math.max(1, Math.min(127, Math.round(ev.vel * 127)));
          const lenTicks = Math.max(stepTicks / 2, (ev.len ?? 1) * stepTicks - 10);
          events.push({ tick, bytes: [0x90 | channel, note, vel] });
          events.push({ tick: tick + lenTicks, bytes: [0x80 | channel, note, 0] });
        }
      }
      return trackChunk(events, lane.name);
    });

  const header = Buffer.alloc(14);
  header.write("MThd", 0);
  header.writeUInt32BE(6, 4);
  header.writeUInt16BE(1, 8); // format 1
  header.writeUInt16BE(1 + laneTracks.length, 10);
  header.writeUInt16BE(PPQ, 12);
  const smf = Buffer.concat([header, tempoTrack, ...laneTracks]);
  return new NextResponse(new Uint8Array(smf), {
    headers: {
      "Content-Type": "audio/midi",
      "Content-Disposition": `attachment; filename="${track.name.replace(/[^a-z0-9 _-]/gi, "").slice(0, 60) || "signal"}.mid"`,
    },
  });
}
