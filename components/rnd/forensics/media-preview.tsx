"use client";

import { useEffect, useState } from "react";
import type { EvidenceItem } from "@/lib/forensics/contracts";
import type { ForensicCaseView } from "@/lib/forensics/view-types";
import type { PhotoPreviewView } from "@/lib/forensics/photo-preview-types";
import { isPhotoPreviewSpec, PHOTO_PREVIEW_LIMITS } from "@/lib/forensics/photo-preview-types";
import type { VideoNavigationView } from "@/lib/forensics/video-navigation-view-types";
import type { AudioNavigationView } from "@/lib/forensics/audio-navigation-view-types";
import { parseAudioNavigationEnvelope, type AudioNavigationEnvelope } from "@/lib/forensics/audio-navigation-types";
import { mediaKind } from "@/lib/forensics/investigation-map";
import { photoPreviewUrl } from "./photo-preview";
import { videoNavigationDisplayUrl } from "./video-navigation-workbench";
import { ForensicIcon, kindIcon } from "./forensic-icons";
import styles from "./media-preview.module.css";

type Preview =
  | { kind: "image"; url: string; width: number; height: number; receiptId: string }
  | { kind: "video"; url: string; receiptId: string }
  | { kind: "audio"; envelope: AudioNavigationEnvelope; receiptId: string };

const latestComplete = (detail: ForensicCaseView, evidence: EvidenceItem, analyzerId: string, spec?: (id: string) => boolean) => detail.receipts
  .filter(r => r.caseId === detail.case.id && r.analyzer.id === analyzerId && r.completion === "complete" && r.inputs.some(i => i.id === evidence.original.id) && (!spec || spec(r.experimentId)))
  .sort((a, b) => b.sealedAt.localeCompare(a.sealedAt))[0];
/** Display copies are large; a thumbnail is fetched only from a display PNG of bounded size. */
const MAX_THUMBNAIL_PNG = 48 * 1024 * 1024;

/** A preview of one source, read only from what a sealed receipt already verified: the governed native-frames
 * PNG for a photo, the first frame of the video-navigation display proxy, the audio-navigation receipt's recorded
 * envelope. Nothing is decoded from the original here and nothing is synthesized; when no such record exists the
 * card says so. */
export function useGovernedPreview(detail: ForensicCaseView, evidence: EvidenceItem) {
  const kind = mediaKind(evidence.declaredMime);
  // The governed photo display exists for JPEG originals only (the photo viewer's own gate); other images show no request.
  const jpegHint = evidence.declaredMime?.toLowerCase() === "image/jpeg" || /\.jpe?g$/i.test(evidence.originalFilename);
  const photo = kind === "image" && jpegHint ? latestComplete(detail, evidence, "native-frames", id => isPhotoPreviewSpec(detail.experiments.find(s => s.id === id))) : undefined;
  const video = kind === "video" ? latestComplete(detail, evidence, "video-navigation") : undefined;
  const audio = kind === "audio" ? latestComplete(detail, evidence, "audio-navigation") : undefined;
  const receipt = photo ?? video ?? audio;
  const [state, setState] = useState<{ key: string; preview: Preview | null; error: string | null } | null>(null);
  const key = `${detail.case.id}:${evidence.id}:${receipt?.id ?? ""}`;
  useEffect(() => {
    if (!receipt) return;
    const controller = new AbortController(), caseId = detail.case.id;
    const read = async (): Promise<Preview> => {
      if (photo) {
        const display = photo.outputs.find(o => o.role === "display-proxy");
        if (display && display.byteLength > MAX_THUMBNAIL_PNG) throw Error("The retained display PNG is too large for a card preview.");
        const view = await (await fetch(`/api/forensics/photo/${photo.id}?caseId=${caseId}`, { cache: "no-store", signal: controller.signal })).json() as PhotoPreviewView;
        const url = view?.evidence?.id === evidence.id && view.receipt?.id === photo.id ? photoPreviewUrl(view) : null;
        if (!url || view.preview.width * view.preview.height > PHOTO_PREVIEW_LIMITS.maxPixels) throw Error("No verified governed photo display.");
        return { kind: "image", url, width: view.preview.width, height: view.preview.height, receiptId: photo.id };
      }
      if (video) {
        const view = await (await fetch(`/api/forensics/video-navigation/${video.id}?caseId=${caseId}`, { cache: "no-store", signal: controller.signal })).json() as VideoNavigationView;
        const url = view?.evidence?.id === evidence.id && view.receipt?.id === video.id ? videoNavigationDisplayUrl(view) : null;
        if (!url) throw Error("No verified governed video display.");
        return { kind: "video", url, receiptId: video.id };
      }
      const view = await (await fetch(`/api/forensics/audio-navigation/${audio!.id}?caseId=${caseId}`, { cache: "no-store", signal: controller.signal })).json() as AudioNavigationView;
      if (view?.evidence?.id !== evidence.id || view.receipt?.id !== audio!.id || !view.envelope) throw Error("No recorded audio envelope.");
      const envelope = parseAudioNavigationEnvelope(view.envelope);
      if (envelope.sourceSha256 !== evidence.original.sha256) throw Error("The recorded envelope names a different source.");
      return { kind: "audio", envelope, receiptId: audio!.id };
    };
    read().then(preview => { if (!controller.signal.aborted) setState({ key, preview, error: null }); })
      .catch(e => { if (!controller.signal.aborted) setState({ key, preview: null, error: e instanceof Error ? e.message : String(e) }); });
    return () => controller.abort();
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const current = state?.key === key ? state : null;
  return { kind, jpegHint, receipt, preview: current?.preview ?? null, error: current?.error ?? null, loading: !!receipt && !current };
}

/** Per-bin peak over all channels, normalized by the recorded scale. */
function EnvelopeGraph({ envelope }: { envelope: AudioNavigationEnvelope }) {
  const scale = Number(envelope.scaleDenominator) || 1, bins = envelope.bins, n = bins.length || 1;
  const peaks = bins.map(b => b.channels.reduce((m, c) => Math.max(m, Math.abs(Number(c.minQ)) / scale, Math.abs(Number(c.maxQ)) / scale), 0));
  const step = Math.max(1, Math.ceil(n / 240)), cols = Math.ceil(n / step), w = 1000 / cols;
  return <svg className={styles.envelope} viewBox="0 0 1000 200" preserveAspectRatio="none" role="img" aria-label={`Recorded per-bin peak envelope, ${n} bins over ${envelope.sampleFrames.toLocaleString()} sample frames`}>
    <line x1="0" y1="100" x2="1000" y2="100" className={styles.axis} />
    {Array.from({ length: cols }, (_, c) => { const peak = Math.min(1, Math.max(...peaks.slice(c * step, c * step + step))), h = Math.max(1.5, peak * 92);
      return <rect key={c} x={c * w + w * .18} y={100 - h} width={Math.max(.8, w * .64)} height={h * 2} rx={Math.min(2, w * .3)} />; })}
  </svg>;
}

export function MediaPreview({ detail, evidence, compact = false }: { detail: ForensicCaseView; evidence: EvidenceItem; compact?: boolean }) {
  const { kind, jpegHint, receipt, preview, error, loading } = useGovernedPreview(detail, evidence);
  const caption = preview ? `From sealed ${receipt?.analyzer.id} receipt ${preview.receiptId.slice(0, 8)} · display only` : null;
  return <figure className={styles.preview} data-kind={kind} data-compact={compact || undefined} title={caption ?? undefined}>
    {preview?.kind === "image" && <img src={preview.url} alt={`Governed display of ${evidence.originalFilename}`} loading="lazy" decoding="async" />}
    {preview?.kind === "video" && <><video src={preview.url} muted playsInline preload="metadata" aria-label={`Governed display of ${evidence.originalFilename}, opening frame`} /><span className={styles.play} aria-hidden="true"><ForensicIcon name="play" size={18} /></span></>}
    {preview?.kind === "audio" && <EnvelopeGraph envelope={preview.envelope} />}
    {!preview && <div className={styles.placeholder}><ForensicIcon name={kindIcon(kind)} size={compact ? 22 : 30} /><span>{loading ? "Verifying retained display…" : receipt && error ? "Display record unavailable" : kind === "image" ? jpegHint ? "No governed photo display recorded" : "Governed photo display covers JPEG originals only" : kind === "video" ? "No video navigation recorded" : kind === "audio" ? "No audio navigation recorded" : "No display for this kind of source"}</span></div>}
    {!compact && preview && <figcaption>{preview.kind === "audio" ? "Recorded envelope" : preview.kind === "video" ? "Display proxy" : "Display derivative"}</figcaption>}
  </figure>;
}
