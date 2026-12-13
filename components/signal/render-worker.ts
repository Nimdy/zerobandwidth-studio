import { compileSpec } from "@/lib/signal/compile";
import { renderSong } from "@/lib/signal/dsp";
import { computeWaveData } from "@/lib/signal/peaks";
import type { SignalSpec } from "@/lib/signal/types";

/**
 * Preview renderer — the SAME isomorphic DSP core the server export uses,
 * running off the main thread. At ~230x realtime even a 5-minute track
 * compiles+renders in ~1.5s; buffers transfer back zero-copy.
 */

self.onmessage = (e: MessageEvent<{ spec: SignalSpec; jobId: number }>) => {
  const { spec, jobId } = e.data;
  try {
    const compiled = compileSpec(spec);
    const pcm = renderSong(compiled, {
      onProgress: (done, total) =>
        self.postMessage({ type: "progress", jobId, done, total }),
    });
    const wave = computeWaveData(pcm.left, pcm.right, pcm.sampleRate);
    self.postMessage(
      {
        type: "done",
        jobId,
        left: pcm.left,
        right: pcm.right,
        sampleRate: pcm.sampleRate,
        wave,
        warnings: compiled.warnings,
      },
      // Zero-copy transfer of the PCM buffers.
      { transfer: [pcm.left.buffer, pcm.right.buffer] },
    );
  } catch (err) {
    self.postMessage({
      type: "error",
      jobId,
      error: err instanceof Error ? err.message : "Render failed.",
    });
  }
};
