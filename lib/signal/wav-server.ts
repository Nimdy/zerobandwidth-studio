import "server-only";
import type { StereoBuffer } from "@/lib/signal/dsp";

/**
 * Float32 stereo → 24-bit PCM RIFF/WAVE bytes (hand-rolled; WAVE is an open
 * IBM/Microsoft spec, LoC fdd000001). 24-bit puts quantization noise ~48dB
 * below the old 16-bit floor — reverb tails stay clean. librosa and ffmpeg
 * both read pcm_s24le natively.
 */
export function toWav(buf: StereoBuffer): Buffer {
  const frames = buf.left.length;
  const data = Buffer.alloc(frames * 6);
  const write24 = (offset: number, v: number) => {
    const clamped = Math.max(-1, Math.min(1, v));
    const int = Math.round(clamped * 8388607);
    data.writeUInt8(int & 0xff, offset);
    data.writeUInt8((int >> 8) & 0xff, offset + 1);
    data.writeUInt8((int >> 16) & 0xff, offset + 2);
  };
  for (let i = 0; i < frames; i += 1) {
    write24(i * 6, buf.left[i]);
    write24(i * 6 + 3, buf.right[i]);
  }
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(2, 22); // stereo
  header.writeUInt32LE(buf.sampleRate, 24);
  header.writeUInt32LE(buf.sampleRate * 6, 28); // byte rate
  header.writeUInt16LE(6, 32); // block align
  header.writeUInt16LE(24, 34); // bits
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}
