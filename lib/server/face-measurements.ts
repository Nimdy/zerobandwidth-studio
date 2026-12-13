/** CPU instrument facts only. No identity, frontal classification, Stop or training verdict. */
export const FACE_MODELS = Object.freeze({
  "det_10g.onnx": "5838f7fe053675b1c7a08b633df49e7af5495cee0493c7dcf6697200b85b5b91",
  "1k3d68.onnx": "df5c06b8a0c12e422b2ed8947b8869faa4105387f199c477af038aa01f9a45cc",
});
export type FaceJson = null | boolean | number | string | readonly FaceJson[] | { readonly [key: string]: FaceJson };
export interface FaceMeasurementRequest {
  version: 1; kind: "bounded-cpu-face-input"; codeSha256: string;
  source: { readonly [key: string]: FaceJson };
  frames: readonly { frame: 0 | 60 | 120; sha256: string; png: string }[];
}
export interface FaceDetection {
  box: readonly [number, number, number, number]; widthPx: number; heightPx: number;
  confidence: number; poseDeg: { pitch: number; yaw: number; roll: number } | null;
}
export interface FaceMeasurements {
  version: 1; kind: "cpu-face-measurements"; source: FaceMeasurementRequest["source"]; codeSha256: string;
  instrument: {
    status: "available" | "unavailable"; name: "buffalo_l"; codeSha256: string;
    models: Readonly<Record<string, string>>; reason: string | null;
    runtime?: { insightfaceVersion: string; onnxruntimeVersion: string; opencvVersion: string; opencvThreads: 2;
      intraOpThreads: 2; interOpThreads: 1; providers: readonly ["CPUExecutionProvider"] };
  };
  settings: { detectorInputSize: readonly [640, 640]; detectorThreshold: 0.5; maxNum: 0; poseModel: "landmark_3d_68" };
  runtime: { python: string; machine: string; pillow: string; cudaVisibleDevices: ""; requestedNiceness: 10; observedNiceness: number | null };
  seconds: number;
  frames: readonly { frame: 0 | 60 | 120; pngSha256: string; rgbSha256: string; width: 960; height: 544;
    status: "measured" | "unavailable"; reason: string | null; faces: readonly FaceDetection[] }[];
}
const object = (x: unknown): Record<string, unknown> | null => x !== null && typeof x === "object" && !Array.isArray(x) ? x as Record<string, unknown> : null;
const hash = (x: unknown): x is string => typeof x === "string" && /^[a-f0-9]{64}$/.test(x);
const finite = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const text = (x: unknown): x is string => typeof x === "string" && x.length > 0 && x.length <= 1000;
function bad(): never { throw new Error("Face measurement response has invalid source, code, model, runtime or frame facts."); }
function canonical(x: unknown): string {
  if (x === null || typeof x === "string" || typeof x === "boolean" || finite(x)) return JSON.stringify(x);
  if (Array.isArray(x)) return `[${Array.from(x).map(canonical).join(",")}]`;
  const row = object(x); if (!row || ![Object.prototype, null].includes(Object.getPrototypeOf(row))) return bad();
  return `{${Object.keys(row).sort().map(k => `${JSON.stringify(k)}:${canonical(row[k])}`).join(",")}}`;
}
/** Caller must first establish source authority. This parser only binds child facts to that exact request. */
export function parseFaceMeasurements(value: unknown, expected: FaceMeasurementRequest): FaceMeasurements {
  const row = object(value), instrument = object(row?.instrument), settings = object(row?.settings), runtime = object(row?.runtime);
  if (!row || !instrument || !settings || !runtime || row.version !== 1 || row.kind !== "cpu-face-measurements"
    || !hash(expected.codeSha256) || row.codeSha256 !== expected.codeSha256 || instrument.codeSha256 !== expected.codeSha256
    || !object(row.source) || !object(expected.source) || canonical(row.source) !== canonical(expected.source) || new TextEncoder().encode(canonical(expected.source)).byteLength > 16 * 1024
    || instrument.name !== "buffalo_l" || !["available", "unavailable"].includes(String(instrument.status))
    || !finite(row.seconds) || row.seconds < 0 || !Array.isArray(row.frames) || row.frames.length !== 3 || expected.frames.length !== 3
    || canonical(settings) !== canonical({ detectorInputSize: [640, 640], detectorThreshold: 0.5, maxNum: 0, poseModel: "landmark_3d_68" })
    || ![runtime.python, runtime.machine, runtime.pillow].every(text) || runtime.cudaVisibleDevices !== "" || runtime.requestedNiceness !== 10
    || (runtime.observedNiceness !== null && !Number.isSafeInteger(runtime.observedNiceness))) return bad();
  const models = object(instrument.models); if (!models) return bad();
  if (Object.entries(models).some(([key, value]) => !Object.hasOwn(FACE_MODELS, key) || !hash(value))) return bad();
  if (instrument.status === "available") {
    const session = object(instrument.runtime);
    if (!session || instrument.reason !== null || canonical(models) !== canonical(FACE_MODELS)
      || ![session.insightfaceVersion, session.onnxruntimeVersion, session.opencvVersion].every(text)
      || session.opencvThreads !== 2 || session.intraOpThreads !== 2 || session.interOpThreads !== 1
      || canonical(session.providers) !== '["CPUExecutionProvider"]') return bad();
  } else if (!text(instrument.reason)) return bad();
  for (const [i, value] of Array.from(row.frames).entries()) {
    const frame = object(value), expectedFrame = expected.frames[i];
    if (!frame || !expectedFrame || expectedFrame.frame !== [0,60,120][i] || frame.frame !== expectedFrame.frame
      || !hash(expectedFrame.sha256) || frame.pngSha256 !== expectedFrame.sha256 || !hash(frame.rgbSha256)
      || frame.width !== 960 || frame.height !== 544 || !["measured", "unavailable"].includes(String(frame.status))
      || !Array.isArray(frame.faces) || frame.faces.length > 256) return bad();
    if (frame.status === "unavailable") {
      if (frame.faces.length || !text(frame.reason)) return bad();
    } else if (instrument.status !== "available" || frame.reason !== null) return bad();
    for (const value of Array.from(frame.faces)) {
      const face = object(value), pose = object(face?.poseDeg);
      if (!face || !Array.isArray(face.box) || face.box.length !== 4 || !Array.from(face.box).every(finite)
        || !finite(face.widthPx) || !finite(face.heightPx) || face.widthPx <= 0 || face.heightPx <= 0
        || face.box[2] - face.box[0] !== face.widthPx || face.box[3] - face.box[1] !== face.heightPx
        || !finite(face.confidence) || face.confidence < 0 || face.confidence > 1
        || (face.poseDeg !== null && (!pose || ![pose.pitch, pose.yaw, pose.roll].every(finite)))) return bad();
    }
  }
  return structuredClone(row) as unknown as FaceMeasurements;
}
