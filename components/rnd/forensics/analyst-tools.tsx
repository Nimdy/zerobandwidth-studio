import type { ForensicAnalyzerStatus } from "@/lib/forensics/analyzer-registry";
import type { EvidenceItem } from "@/lib/forensics/contracts";
import type { ForensicCaseView } from "@/lib/forensics/view-types";
import { JPEG_STRUCTURE_LIMITS } from "@/lib/forensics/jpeg-types";
import { PIXEL_DOMAIN_LIMITS } from "@/lib/forensics/pixel-types";
import { VIDEO_INSPECTION_LIMITS } from "@/lib/forensics/video-inspection-types";
import { VIDEO_TIMING_LIMITS } from "@/lib/forensics/video-timing-types";
import { VIDEO_NAVIGATION_LIMITS } from "@/lib/forensics/video-navigation-types";
import { AUDIO_INSPECTION_LIMITS } from "@/lib/forensics/audio-types";
import { AUDIO_NAVIGATION_LIMITS } from "@/lib/forensics/audio-navigation-types";
import { AUDIO_WINDOW_LIMITS } from "@/lib/forensics/audio-window-types";
import { VIDEO_WINDOW_LIMITS } from "@/lib/forensics/video-window-types";
import { VISUAL_CONTINUITY_PREREQUISITE } from "@/lib/forensics/visual-continuity-types";
import { C2PA_READER_FORMATS } from "@/lib/forensics/source-eligibility-types";
import { scopeRuntimeStatement, scopeStanding, type ExecutionScopePresentation, type ScopeStanding } from "@/lib/forensics/execution-scope";
import type { WorkspaceView } from "@/lib/forensics/workspace-stages";
import type { ResearchScenePresence } from "@/lib/forensics/research-scene-types";

/** The workspace views, grouped into Explore → Examine → Interpret → Report by lib/forensics/workspace-stages. */
export type WorkspaceTab = WorkspaceView;
export type InspectorTab = "guide" | "observations" | "provenance" | "receipt";
export type InstrumentSurface = "recorded" | "jpeg" | "pixel" | "videoTiming" | "videoInspection" | "videoWindow" | "videoNavigation" | "visualContinuity" | "captureResidual" | "audioInspection" | "audioWindow" | "audioNavigation" | "geometry" | "spatial" | "scene";
export interface AnalystTool {
  id: string; label: string; family: string; description: string;
  surface: InstrumentSurface; analyzerIds: readonly string[]; available: boolean;
  qualification: "research" | "descriptive"; reason: string | null;
  /** Standing under this instance's declared execution scope; presentation only, absent without a scope. */
  scope?: ScopeStanding;
}

const geometry = ["frame-selection", "scene-geometry", "arc-analysis", "scene-geometry-incremental"];
const spatial = ["spatial-dataset", "gaussian-train", "spatial-render", "spatial-evaluate", "scene-consistency"];
const presentation: Record<string, { label: string; family: string; surface?: InstrumentSurface }> = {
  "audio-inspection": { label: "Native audio inspection", family: "F10.1", surface: "audioInspection" },
  "audio-navigation": { label: "Audio overview & navigation", family: "M1-C", surface: "audioNavigation" },
  "audio-window-inspection": { label: "Exact late audio window", family: "F10.2", surface: "audioWindow" },
  "capture-residual": { label: "Capture residual comparison", family: "F8.1", surface: "captureResidual" },
  "video-window-inspection": { label: "Exact long-video window", family: "F7.4", surface: "videoWindow" },
  container: { label: "Container & streams", family: "F1–F3" },
  metadata: { label: "Metadata", family: "F1–F3" },
  c2pa: { label: "Content Credentials", family: "F1–F3" },
  "native-frames": { label: "Native frames", family: "F1–F3" },
  "image-measurements": { label: "Frame measurements", family: "F1–F3" },
  "video-inspection": { label: "Investigator video timeline", family: "F7.2", surface: "videoInspection" },
  "video-navigation": { label: "Video overview & navigation", family: "M1-B", surface: "videoNavigation" },
  "visual-continuity": { label: "Visual continuity measurements", family: "F7.3", surface: "visualContinuity" },
  "video-timing": { label: "Video Timing / Cadence", family: "F7.1", surface: "videoTiming" },
  "pixel-domain": { label: "Pixel structure", family: "F6.2", surface: "pixel" },
  "jpeg-structure": { label: "JPEG structure", family: "F6.1", surface: "jpeg" },
  "photo-normalization": { label: "Normalize photograph", family: "F3" },
};

/** Registry availability is runtime authority. Display metadata never grants
 * execution or changes a scientific qualification. Unknown future instruments
 * receive the existing recorded-observation surface without changing the shell. */
/** `legoScene`: whether the retained LEGO archive is on this host (null when nobody read it: then it is not offered as available). */
export function analystTools(analyzers: readonly ForensicAnalyzerStatus[], executionScope: ExecutionScopePresentation | null = null, legoScene: ResearchScenePresence | null = null): AnalystTool[] {
  return analystToolList(analyzers, legoScene).map(t => { const scope = scopeStanding(executionScope, t.analyzerIds); return scope ? { ...t, scope } : t; });
}
function analystToolList(analyzers: readonly ForensicAnalyzerStatus[], legoScene: ResearchScenePresence | null): AnalystTool[] {
  const ordinary = analyzers.filter(a => ![...geometry, ...spatial, "spatial-runtime-probe"].includes(a.id) && !a.id.startsWith("oracle-"));
  const tools: AnalystTool[] = ordinary.map(a => ({
    id: a.id, label: presentation[a.id]?.label ?? a.label, family: presentation[a.id]?.family ?? "INSPECTION",
    description: a.description, surface: presentation[a.id]?.surface ?? "recorded", analyzerIds: [a.id],
    available: a.available, qualification: "descriptive", reason: a.reason,
  }));
  const group = (id: string, label: string, family: string, surface: InstrumentSurface, ids: string[], description: string): AnalystTool => {
    const registered = analyzers.filter(a => ids.includes(a.id));
    return { id, label, family, surface, analyzerIds: ids, description,
      available: registered.some(a => a.available), qualification: surface === "spatial" ? "research" : "descriptive",
      reason: registered.some(a => a.available) ? null : registered.find(a => a.reason)?.reason ?? "Analyzer service unavailable; recorded results remain readable." };
  };
  tools.push(group("geometry", "Camera geometry", "F4", "geometry", geometry, "Frame selection, relative scene geometry and camera path diagnostics; the separately versioned incremental method reconstructs up to 64 normalized photographs."));
  tools.push({ id: "lego-scene", label: "LEGO Gaussian scene", family: "F5", surface: "scene", analyzerIds: [], available: legoScene?.available === true,
    qualification: "research", reason: legoScene?.available ? null : legoScene?.reason ?? "Whether the LEGO 30K research archive is on this host was not read.", description: "Enter the retained full-SH3 browser instrument. Opening the scene submits no GPU job." });
  tools.push(group("spatial", "Spatial analysis", "F5", "spatial", spatial, "Frozen datasets, recorded appearance reconstruction and scene-consistency observations."));
  return tools;
}

/** Navigation hints only. Neither upload declarations nor suffixes admit an
 * instrument, identify encoded content, or replace retained native reports. */
export function mediaHint(evidence?: EvidenceItem): "jpeg" | "image" | "video" | "audio" | "unknown" {
  if (!evidence) return "unknown";
  const mime = evidence.declaredMime?.split(";")[0].trim().toLowerCase();
  if (mime === "image/jpeg" || mime === "image/jpg") return "jpeg";
  if (mime?.startsWith("image/")) return "image";
  if (mime?.startsWith("video/")) return "video";
  if (mime?.startsWith("audio/")) return "audio";
  // A meaningful conflicting declaration wins as a hint; no suffix override.
  if (mime && mime !== "application/octet-stream") return "unknown";
  const suffix = evidence.originalFilename.split(".").at(-1)?.toLowerCase();
  if (["jpg", "jpeg", "jpe"].includes(suffix ?? "")) return "jpeg";
  if (["png", "tif", "tiff", "webp", "bmp", "gif", "heic", "avif"].includes(suffix ?? "")) return "image";
  if (["mp4", "mov", "mkv", "webm", "avi", "m4v", "mts"].includes(suffix ?? "")) return "video";
  if (["wav", "wave", "flac", "mp3", "aac", "m4a", "ogg", "opus", "aiff"].includes(suffix ?? "")) return "audio";
  return "unknown";
}

const hintedTools = {
  jpeg: ["jpeg-structure", "pixel-domain", "metadata", "c2pa", "container", "photo-normalization"],
  image: ["pixel-domain", "metadata", "c2pa", "container", "native-frames", "photo-normalization"],
  video: ["video-navigation", "video-inspection", "video-window-inspection", "container", "metadata", "video-timing", "visual-continuity", "audio-inspection", "native-frames"],
  audio: ["audio-navigation", "audio-inspection", "audio-window-inspection", "container", "metadata"],
  unknown: ["container", "metadata", "c2pa"],
} as const;
const inputLimits: Record<string, number> = {
  "jpeg-structure": JPEG_STRUCTURE_LIMITS.maxInputBytes,
  "pixel-domain": PIXEL_DOMAIN_LIMITS.maxInputBytes,
  "video-inspection": VIDEO_INSPECTION_LIMITS.maxInputBytes,
  "video-navigation": VIDEO_NAVIGATION_LIMITS.maxInputBytes,
  "video-timing": VIDEO_TIMING_LIMITS.maxInputBytes,
  "audio-inspection": AUDIO_INSPECTION_LIMITS.maxInputBytes,
  "audio-navigation": AUDIO_NAVIGATION_LIMITS.maxInputBytes,
  "audio-window-inspection": AUDIO_WINDOW_LIMITS.maxInputBytes,
  "video-window-inspection": VIDEO_WINDOW_LIMITS.maxInputBytes,
};
function waveHint(evidence: EvidenceItem | undefined): boolean {
  if (!evidence) return false;
  const mime = evidence.declaredMime?.split(";")[0].trim().toLowerCase();
  if (mime && mime !== "application/octet-stream") return ["audio/wav", "audio/x-wav", "audio/wave", "audio/vnd.wave"].includes(mime);
  return /\.(wav|wave)$/i.test(evidence.originalFilename);
}
export function toolInputLimit(id: string, analyzers: readonly ForensicAnalyzerStatus[]): number | undefined {
  return inputLimits[id] ?? analyzers.find(a => a.id === id)?.capabilities?.maxInputBytes;
}
export function hasVideoInspection(evidence: EvidenceItem | undefined, detail: ForensicCaseView | null): boolean {
  return !!evidence && !!detail?.receipts.some(r => r.analyzer.id === "video-inspection" && r.completion === "complete" && r.inputs.some(i => i.id === evidence.original.id));
}
export function suggestedTools(evidence: EvidenceItem | undefined, tools: readonly AnalystTool[], detail: ForensicCaseView | null): AnalystTool[] {
  return hintedTools[mediaHint(evidence)].flatMap(id => {
    const tool = tools.find(t => t.id === id);
    if ((id === "audio-navigation" || id === "audio-window-inspection") && !waveHint(evidence)) return [];
    return tool && (id !== "visual-continuity" || hasVideoInspection(evidence, detail)) ? [tool] : [];
  });
}
export function recommendedToolId(evidence: EvidenceItem | undefined, tools: readonly AnalystTool[], analyzers: readonly ForensicAnalyzerStatus[], detail: ForensicCaseView | null): string {
  const relevant = suggestedTools(evidence, tools, detail);
  const fits = (t: AnalystTool) => !evidence || evidence.original.byteLength <= (toolInputLimit(t.id, analyzers) ?? Infinity);
  return relevant.find(t => t.available && fits(t))?.id ?? relevant.find(fits)?.id ?? tools.find(t => t.id === "container")?.id ?? tools[0]?.id ?? "";
}

export function toolGuidance(tool: AnalystTool, evidence: EvidenceItem | undefined, analyzers: readonly ForensicAnalyzerStatus[], detail: ForensicCaseView | null) {
  const hint = mediaHint(evidence), limit = toolInputLimit(tool.id, analyzers);
  const relevant = (hintedTools[hint] as readonly string[]).includes(tool.id);
  const suitability = hint === "unknown" ? "Media type unknown; start with container or metadata inspection."
    : relevant ? `Suitable for declared ${hint === "jpeg" ? "JPEG image" : hint}; guidance only.` : `Not suggested for declared ${hint === "jpeg" ? "JPEG image" : hint}; still selectable.`;
  // Declared types are guidance only; admission decides from the verified bytes and states the actual reason.
  const sizeReason = evidence && limit !== undefined && evidence.original.byteLength > limit
    ? tool.id === "jpeg-structure" && hint !== "jpeg" ? `JPEG Structure requires JPEG-encoded evidence; this source is declared as ${hint === "unknown" ? "an unknown type" : hint}. Admission checks the actual bytes. The original remains preserved.` : `Over ${formatBytes(limit)} limit for ${tool.label}. The original remains preserved.`
    : null;
  const prerequisite = tool.id === "visual-continuity" && !hasVideoInspection(evidence, detail) ? VISUAL_CONTINUITY_PREREQUISITE : null;
  const formatNote = tool.id === "c2pa" ? `The installed C2PA reader opens ${C2PA_READER_FORMATS} only. Admission checks the actual bytes, and a refusal says nothing about whether credentials exist.`
    : tool.id === "pixel-domain" ? `Pixel Structure supports at most ${PIXEL_DOMAIN_LIMITS.maxPixels.toLocaleString("en-US")} pixels and ${PIXEL_DOMAIN_LIMITS.maxDimension.toLocaleString("en-US")} per side; admission reads the image header before any analysis starts. That is about ${(PIXEL_DOMAIN_LIMITS.maxPixels / 1e6).toFixed(1)} megapixels, so a typical 12-megapixel camera photo is outside this method and is refused whole: nothing is tiled, resized or measured from a display copy.` : null;
  return { suitability, sizeReason, prerequisite,
    eligibility: sizeReason ?? prerequisite ?? formatNote ?? "Eligibility UNKNOWN until native inspection; declared type and filename do not verify encoded format, streams or native support.",
    runtime: tool.scope && (!tool.scope.authorized || tool.available) ? scopeRuntimeStatement(tool.scope, tool.available) : tool.available ? "Analyzer available" : `Analyzer unavailable: ${tool.reason ?? "service or runtime prerequisites unavailable"}`,
    science: tool.qualification === "research" ? "EXPERIMENTAL / UNQUALIFIED" : tool.id === "capture-residual" ? "Physical sensor/device claims NOT_DEMONSTRATED" : "Descriptive observations; authenticity and cause remain UNKNOWN.",
  };
}

export function filterCases<T extends { id: string; title: string; status: string; createdAt: string }>(cases: readonly T[], query: string, scope: string, recent: readonly string[] = []): T[] {
  const q = query.trim().toLocaleLowerCase();
  const result = cases.filter(c => (!q || `${c.title} ${c.id} ${c.status}`.toLocaleLowerCase().includes(q)) && (!["open", "closed", "archived"].includes(scope) || c.status === scope));
  return [...result].sort((a, b) => {
    if (scope === "recent" && !q) {
      const ai = recent.indexOf(a.id), bi = recent.indexOf(b.id);
      if (ai !== bi && (ai >= 0 || bi >= 0)) return (ai < 0 ? Infinity : ai) - (bi < 0 ? Infinity : bi);
    }
    return b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id);
  });
}

export const formatBytes = (n: number) => n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(1)} KiB` : `${(n / 1024 ** 2).toFixed(1)} MiB`;
export const formatTime = (date: string) => new Date(date).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
export const activeStatus = (status: string) => status === "queued" || status === "running";
