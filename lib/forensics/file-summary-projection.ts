import type { ArtifactRef, EvidenceItem, Finding, ForensicReceipt } from "./contracts";
import type { ForensicCaseView } from "./view-types";

export interface FileSummaryFact { label: string; value: string; findingId: string; basis: "parser" | "declaration" | "coverage" | "credential" | "unknown"; limitations: readonly string[] }
export interface FileSummaryRecord { receipt: ForensicReceipt; facts: FileSummaryFact[]; supported: boolean }
export interface FileSummary { evidence: EvidenceItem; records: FileSummaryRecord[]; credentialStatus: string }
type ObjectValue = Record<string, unknown>;
const object = (v: unknown): ObjectValue => v !== null && typeof v === "object" && !Array.isArray(v) ? v as ObjectValue : {};
const scalar = (v: unknown): string | null => typeof v === "string" || typeof v === "number" && Number.isFinite(v) || typeof v === "boolean" ? String(v) : null;
const sameArtifact = (a: ArtifactRef, b: ArtifactRef) => ["id", "sha256", "byteLength", "role", "storage", "objectKey"].every(k => a[k as keyof ArtifactRef] === b[k as keyof ArtifactRef]);
const sameRevision = (a: ForensicReceipt["analyzer"], b: ForensicReceipt["analyzer"]) => ["id", "version", "implementationSha256", "environmentSha256"].every(k => a[k as keyof typeof a] === b[k as keyof typeof b]);
const versions: Record<string, readonly string[]> = { metadata: ["1", "2"], container: ["1", "2"], c2pa: ["1"], "native-frames": ["1"], "jpeg-structure": ["1"], "pixel-domain": ["1"], "video-timing": ["1"], "video-inspection": ["1"], "video-navigation": ["1"], "audio-inspection": ["1", "2"], "audio-navigation": ["1"], "audio-window-inspection": ["1"] , "video-window-inspection": ["1"] };
const legacyMethod = "forensics-cpu-reference/v1";
function methodMatches(receipt: ForensicReceipt, f: Finding): boolean {
  const { id, version } = receipt.analyzer;
  if (["metadata", "container"].includes(id)) return f.method === (version === "1" ? legacyMethod : `${id}/v2`);
  if (["c2pa", "native-frames"].includes(id)) return f.method === legacyMethod;
  return f.method === `${id}/v1` || id === "audio-inspection" && version === "2" && f.id === "audio-encoding-endpoints" && f.method === "audio-encoding-endpoints/v1";
}
function scopeMatches(receipt: ForensicReceipt, f: Finding, e: EvidenceItem): boolean {
  const s = f.scope;
  if ((receipt.analyzer.id === "metadata" || receipt.analyzer.id === "container") && receipt.analyzer.version === "2") return s.evidenceId === e.id && s.sha256 === e.original.sha256 && s.byteLength === e.original.byteLength;
  if (f.method === legacyMethod) return Object.keys(s).length === 0;
  return s.sourceSha256 === e.original.sha256;
}
function project(receipt: ForensicReceipt, evidence: EvidenceItem): FileSummaryFact[] {
  const rows: FileSummaryFact[] = [];
  const add = (f: Finding, label: string, value: unknown, basis: FileSummaryFact["basis"] = "parser") => { const text = scalar(value); if (text !== null && (basis === "unknown" || f.kind === "observation" || f.kind === "measurement")) rows.push({ label, value: text, basis, findingId: f.id, limitations: f.limitations }); };
  const fields = (f: Finding, value: unknown, keys: readonly (readonly [string, string])[], basis: FileSummaryFact["basis"] = "parser", prefix = "") => { const v = object(value); for (const [key, label] of keys) add(f, prefix + label, v[key], basis); };
  for (const f of receipt.findings) {
    if (!methodMatches(receipt, f) || !scopeMatches(receipt, f, evidence)) continue;
    const a = receipt.analyzer.id, v = object(f.value);
    if (a === "metadata" && f.id === "metadata-parser-properties" && Array.isArray(f.value)) for (const r of f.value) fields(f, r, [["File:FileType", "Parser-observed file type"], ["File:MIMEType", "Parser-observed MIME"], ["File:ImageWidth", "Parser image width"], ["File:ImageHeight", "Parser image height"], ["File:BitsPerSample", "Parser bits per sample"], ["File:ColorComponents", "Parser color components"]]);
    if (a === "metadata" && f.id === "embedded-metadata" && Array.isArray(f.value)) for (const r of f.value) fields(f, r, [["IFD0:Make", "Embedded camera make"], ["IFD0:Model", "Embedded camera model"], ["IFD0:Orientation", "Embedded EXIF orientation"], ["XMP-tiff:Orientation", "Embedded XMP orientation"], ["ExifIFD:DateTimeOriginal", "Embedded DateTimeOriginal"], ["XMP-exif:DateTimeOriginal", "Embedded XMP DateTimeOriginal"], ["ExifIFD:OffsetTimeOriginal", "Embedded time offset"], ["ExifIFD:SubSecTimeOriginal", "Embedded fractional seconds"], ["IFD0:Software", "Embedded software"]], "declaration");
    if (a === "container" && f.id === "container-reported") {
      fields(f, v.format, [["format_name", "Parser container format"], ["format_long_name", "Parser container description"]]);
      fields(f, v.format, [["nb_streams", "Declared stream count"], ["duration", "Container duration (seconds)"], ["start_time", "Container start time (seconds)"]], "declaration");
      if (Array.isArray(v.streams)) for (const stream of v.streams) {
        const r = object(stream), prefix = `Stream ${scalar(r.index) ?? "unknown"} · `;
        fields(f, r, [["codec_type", "type"], ["codec_name", "codec"], ["width", "width"], ["height", "height"], ["pix_fmt", "pixel format"], ["sample_fmt", "decoder sample format"]], "parser", prefix);
        fields(f, r, [["sample_rate", "sample rate (Hz)"], ["channels", "channels"], ["bits_per_sample", "encoded bits per sample"], ["bits_per_raw_sample", "encoded raw bits per sample"], ["duration", "duration (seconds)"], ["nb_frames", "frame count"], ["avg_frame_rate", "average frame rate"], ["r_frame_rate", "nominal frame rate"], ["time_base", "time base"]], "declaration", prefix);
      }
    }
    if (a === "container" && f.id === "packet-count") add(f, "Initial packet sample count; not a frame count", f.value, "coverage");
    if (a === "native-frames" && f.id === "native-frame-count") add(f, "Retained native frame count; selected frames only", f.value, "coverage");
    if (a === "jpeg-structure" && ["jpeg-applicability", "jpeg-encoding"].includes(f.id)) add(f, f.id === "jpeg-applicability" ? "JPEG structure applicability" : "JPEG encoding", f.value);
    if (a === "pixel-domain" && f.id === "pixel-applicability") add(f, "Pixel structure applicability", f.value);
    if (["video-timing", "video-inspection"].includes(a) && ["timing-selected-frame-count", "timing-eligible-adjacent-pairs", "timing-cadence-status"].includes(f.id)) add(f, ({ "timing-selected-frame-count": "Selected native frame count", "timing-eligible-adjacent-pairs": "Eligible adjacent native pairs", "timing-cadence-status": "Recorded cadence coverage status" })[f.id]!, f.value, "coverage");
    if (a === "video-window-inspection" && ["video-window-selected-frame-count", "video-window-eligible-adjacent-pairs", "video-window-cadence-status"].includes(f.id)) add(f, ({ "video-window-selected-frame-count": "Selected native frame count", "video-window-eligible-adjacent-pairs": "Eligible adjacent native pairs", "video-window-cadence-status": "Recorded cadence coverage status" })[f.id]!, f.value, "coverage");
    if (a === "video-window-inspection" && f.id === "video-window-decoded-prefix-frames") add(f, "Decoder-output frames decoded from source start to the window end (census)", f.value, "coverage");
    if (a === "video-navigation" && f.id === "navigation-source-index-frame-count") add(f, "Provisional FFprobe frame observations; not native identities", f.value, "coverage");
    if (a === "video-navigation" && f.id === "navigation-coverage") fields(f, v, [["sourceIndexComplete", "Source index complete"], ["selectedStreamOnly", "Selected stream only"], ["sourceEndOfStream", "Source tool completion"], ["nativeMeasurements", "Native measurements"]], "coverage");
    if (a === "video-navigation" && f.id === "navigation-clock-correspondence") fields(f, v, [["status", "Source/display clock correspondence"], ["nativeFrameIdentity", "Native frame identity"], ["htmlCurrentTime", "HTML clock meaning"]], "coverage");
    if ((a === "audio-inspection" || a === "audio-window-inspection") && ["audio-selected-sample-frames", "audio-channel-count"].includes(f.id)) add(f, f.id === "audio-channel-count" ? "Selected native channel count" : "Selected native sample frames per channel", f.value, "coverage");
    if (a === "audio-window-inspection" && f.id === "audio-window-decoded-sample-frames") add(f, "Decoded sample frames of the whole selected stream (census)", f.value, "coverage");
    if (a === "audio-window-inspection" && f.id === "audio-window-decoded-pcm-sha256") add(f, "SHA-256 of all decoded PCM of the selected stream", f.value, "coverage");
    if (a === "audio-navigation" && f.id === "audio-navigation-coverage") {
      fields(f, v, [["decodedSampleFrames", "Decoded occupied sample frames"], ["actualStartSample", "Inspected start sample"], ["actualSampleCount", "Inspected sample frames"], ["outsideSelection", "Outside selected interval"], ["sourceEndOfStream", "Source tool completion"]], "coverage");
      const duration = object(v.occupiedDurationSeconds); if (typeof duration.numerator === "string" && typeof duration.denominator === "string") add(f, "Decoded occupied sample duration (seconds); not capture duration", `${duration.numerator}/${duration.denominator}`, "coverage");
    }
    if (a === "audio-inspection" && f.id === "audio-encoding-endpoints" && object(v.input).evidenceId === evidence.id && object(v.input).sha256 === evidence.original.sha256 && object(v.input).byteLength === evidence.original.byteLength && ["streamIndex", "startSample", "sampleCount"].every(key => object(v.policy)[key] === f.scope[key])) {
      fields(f, v.declarations, [["codecName", "Source-declared audio codec"], ["bitsPerSample", "Source-declared encoded bits per sample"], ["bitsPerRawSample", "Source-declared encoded raw bits per sample"]], "declaration");
      fields(f, v.native, [["sampleRate", "Native decoded sample rate (Hz)"], ["channelCount", "Native decoded channels"], ["storedSampleFormat", "Native carrier format"], ["scalarBits", "Native carrier bits"]]);
      fields(f, v.eligibility, [["status", "Encoded endpoint mapping eligibility"], ["reason", "Endpoint mapping unavailable reason"]]);
      if (object(v.eligibility).status === "AVAILABLE") fields(f, v.encodedDomain, [["encodedBits", "Eligible encoded integer domain bits"]]);
    }
    if (a === "c2pa" && f.id === "c2pa-offline-report") {
      add(f, "Content Credentials manifest presence", v.manifestPresence, "credential");
      for (const [key, label] of [["assetBinding", "Asset binding"], ["signature", "Signature"], ["timestamp", "Timestamp"], ["signerTrust", "Signer trust"], ["timestampTrust", "Timestamp trust"], ["revocation", "Revocation"]]) add(f, `${label} · offline credential report`, object(v[key]).state, "credential");
      // Reader statuses the categories above do not carry (an assertion hash mismatch, an expired signing
      // credential) would otherwise be invisible beside "valid" categories. They are listed as recorded.
      const categorised = new Set(["assetBinding", "signature", "timestamp", "signerTrust", "timestampTrust", "revocation"].flatMap(key => (Array.isArray(object(v[key]).statuses) ? object(v[key]).statuses as unknown[] : []).map(x => object(x).code)));
      // Only the reader's own validation lists, and only strings in C2PA status-code form: manifest content is never read.
      const reader = object(object(v.raw).reader), lists: unknown[] = [reader.validation_status];
      for (const group of Object.values(object(reader.validation_results))) for (const key of ["success", "informational", "failure"]) lists.push(object(group)[key]);
      const recorded = new Set(lists.flatMap(list => Array.isArray(list) ? list.map(x => object(x).code) : []).filter((code): code is string => typeof code === "string" && /^[A-Za-z][A-Za-z0-9]*(\.[A-Za-z0-9]+){1,4}$/.test(code)));
      const outside = [...recorded].filter(code => !categorised.has(code)).sort();
      if (outside.length) add(f, "Reader statuses outside these categories · offline credential report", outside.join(", "), "credential");
    }
    // Unknown future predicates never become inferred file characteristics.
    const unknownPrefix: Record<string, string> = { "jpeg-structure": "jpeg-", "pixel-domain": "pixel-", "video-timing": "timing-", "video-inspection": "timing-", "video-navigation": "navigation-", "audio-inspection": "audio-", "audio-navigation": "audio-navigation-", "audio-window-inspection": "audio-", "video-window-inspection": "video-window-" };
    if (unknownPrefix[a] && f.id.startsWith(unknownPrefix[a]) && f.kind === "unknown" && f.value === "UNKNOWN" && /^(jpeg-(tampering|double-compression)|pixel-(resampling|interpolation-kernel|manipulation)|timing-(deleted-frames|inserted-frames|tampering|capture-time|decode-order)|navigation-(captureTime|authenticity|deletedFrames|insertedFrames)|video-window-(deletedFrames|insertedFrames|editing|manipulation|aiGeneration|authenticity|provenance|captureTime|cameraIdentity|decodeOrder|physicalReconstruction)|audio-(?:navigation-)?(?:authenticity|captureAvSynchronization|captureTime|editedAudio|missingAudioCause|physicalClipping|speakerIdentity|voiceCloning|wholeRecordingVerification))$/.test(f.id)) add(f, f.id, "UNKNOWN", "unknown");
  }
  const scoped = receipt.findings.find(f => rows.some(row => row.findingId === f.id && row.basis !== "unknown"));
  if (scoped) fields(scoped, scoped.scope, [["streamIndex", "Recorded stream index"], ["startOrdinal", "Recorded start decoded ordinal"], ["frameCount", "Recorded window frame count"], ["startSample", "Recorded start sample"], ["sampleCount", "Recorded window sample frames"], ["decodedOrdinal", "Recorded decoded ordinal"]], "coverage");
  return rows;
}

/** Presentation of retained public findings, never a parser, receipt validator,
 * new observation or execution-eligibility grant. No report fetch or parsing. */
export function projectFileSummary(detail: ForensicCaseView, evidenceId: string): FileSummary | null {
  const evidence = detail.evidence.find(e => e.id === evidenceId && e.caseId === detail.case.id);
  if (!evidence || evidence.original.role !== "encoded-original" || evidence.original.storage !== "originals") return null;
  const records: FileSummaryRecord[] = [];
  for (const receipt of detail.receipts) {
    if (receipt.caseId !== detail.case.id || receipt.inputs.length !== 1 || !sameArtifact(receipt.inputs[0], evidence.original)) continue;
    const specifications = detail.experiments.filter(s => s.id === receipt.experimentId);
    if (specifications.length !== 1) continue;
    const s = specifications[0];
    if (s.caseId !== detail.case.id || s.specSha256 !== receipt.specSha256 || !sameRevision(s.analyzer, receipt.analyzer) || s.inputs.length !== 1 || s.inputs[0].evidenceId !== evidence.id || !sameArtifact(s.inputs[0].artifact, evidence.original)) continue;
    const supported = !!versions[receipt.analyzer.id]?.includes(receipt.analyzer.version);
    records.push({ receipt, supported, facts: supported && receipt.completion === "complete" ? project(receipt, evidence) : [] });
  }
  records.sort((a, b) => b.receipt.sealedAt.localeCompare(a.receipt.sealedAt) || a.receipt.id.localeCompare(b.receipt.id));
  const credentials = records.filter(r => r.receipt.analyzer.id === "c2pa");
  const credentialStatus = !credentials.length ? "NOT EXAMINED" : credentials.some(r => r.facts.some(f => f.findingId === "c2pa-offline-report")) ? "recorded offline observations below" : credentials.some(r => r.receipt.completion === "complete") ? "not surfaced by this summary; open recorded receipt" : `recorded ${credentials.map(r => r.receipt.completion).join(" / ")} examination; open retained receipt`;
  return { evidence, records, credentialStatus };
}
