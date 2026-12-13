"use client";

import { editPeakBetween } from "@/lib/projects/edit-media";
import type { EditSourcePeaks } from "@/components/editor/use-edit-media";

/**
 * A WAVEFORM FROM THE SERVER'S PEAKS (P6, spec §4.5), drawn one way wherever a sound is shown: the Edit lens's clips and
 * the Film editor's A1 · Clip sound. The loudest sample of every hundredth of a second of the exact bytes, mirrored, on a
 * decibel scale from −48 dB to full scale so quiet production sound still reads (a take's room tone sits near −26 dB).
 */
export const WAVEFORM_FLOOR_DB = 48;
export function waveformHeight(peak: number): number { return peak > 0 ? Math.max(0, Math.min(1, (20 * Math.log10(peak) + WAVEFORM_FLOOR_DB) / WAVEFORM_FLOOR_DB)) : 0; }

/** Each column's height (0–1) over source seconds [from, to), at a gain. */
export function waveformLevels(peaks: EditSourcePeaks, fromSeconds: number, toSeconds: number, columns: number, gain = 1): number[] {
  return Array.from({ length: columns }, (_, at) => waveformHeight(editPeakBetween(peaks.bins, fromSeconds + (toSeconds - fromSeconds) * at / columns, fromSeconds + (toSeconds - fromSeconds) * (at + 1) / columns, peaks.perSecond) * gain));
}

/** The mirrored polygon of those columns, stretched to its box. `sha256` names the source it was drawn from. */
export function WaveformShape({ level, sha256, className = "h-7 w-full" }: { level: readonly number[]; sha256: string; className?: string }) {
  const top = level.map((value, at) => `${at * 10},${16 - 15 * value}`), bottom = level.map((value, at) => `${at * 10},${16 + 15 * value}`).reverse();
  return <svg aria-label="Waveform from the source's peaks, −48 dB to full scale" data-waveform={sha256.slice(0, 12)} viewBox={`0 0 ${(level.length - 1) * 10} 32`} preserveAspectRatio="none" className={className}>
    <polygon points={[...top, ...bottom].join(" ")} fill="currentColor" fillOpacity="0.55" stroke="currentColor" strokeWidth="1" vectorEffect="non-scaling-stroke" /></svg>;
}
