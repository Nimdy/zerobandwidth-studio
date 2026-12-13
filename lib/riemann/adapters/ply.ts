/**
 * P13-T04 — the bounded point-record research adapter: binary little-endian PLY vertex records.
 *
 * Profile: an ASCII header that starts "ply\n", is at most 64 KiB, contains only printable ASCII and "\n", declares
 * "format binary_little_endian 1.0", and whose FIRST element is "vertex" with 1–64 scalar properties (char/uchar,
 * short/ushort, int/uint, float, double, or their int8…float64 aliases), ending at "end_header\n". The vertex block is
 * count × stride bytes, checked against the file before anything is sized from it. Later elements (faces, list
 * properties) and any trailing bytes are kept verbatim. ASCII and big-endian PLY, CRLF headers, list properties in the
 * vertex element, an oversized or unterminated header are typed refusals and the file is stored opaque.
 *
 * Record order is PRESERVED: no transform here sorts or reorders points, so no permutation needs to be stored (a
 * reordering arm would have to store its exact inverse permutation and count it; none is offered).
 * Transforms, in place within the vertex block (same length, the header untouched):
 *   fields       column split: every value of property 1, then property 2, … (record order kept within each column)
 *   fieldplanes  the column split, then each column's byte planes
 * Coordinates and attributes are moved as raw bytes; nothing is quantized or converted.
 */
import type { ResearchTransform } from "../benchmarks/basic-transforms.ts";
import { joinPlanes, splitPlanes, TransformStreamError } from "../benchmarks/words.ts";
import { ADAPTER_MAX_INPUT_BYTES, adapterTransform, refuse, type AdapterCapability, type Detection, type DomainAdapter } from "./contract.ts";

export const PLY_MAX_HEADER_BYTES = 64 * 1024;
export const PLY_MAX_PROPERTIES = 64;

const SCALAR_WIDTHS: Readonly<Record<string, number>> = {
  char: 1, uchar: 1, int8: 1, uint8: 1,
  short: 2, ushort: 2, int16: 2, uint16: 2,
  int: 4, uint: 4, int32: 4, uint32: 4, float: 4, float32: 4,
  double: 8, float64: 8,
};

export const PLY_CAPABILITY: AdapterCapability = {
  adapterId: "ply-binary-le",
  version: 1,
  domain: "point-record",
  accepts: ["PLY 1.0, format binary_little_endian, first element 'vertex' with scalar properties only"],
  dtypes: Object.keys(SCALAR_WIDTHS),
  maxInputBytes: ADAPTER_MAX_INPUT_BYTES,
  maxHeaderBytes: PLY_MAX_HEADER_BYTES,
  reconstructionBoundary: "whole-file",
  preserves: "The header text, record order, every property's raw bytes, every later element and all trailing bytes.",
  unsupported: "opaque-passthrough",
  lossy: false,
};

export interface PlyProperty {
  readonly name: string;
  readonly type: string;
  readonly width: number;
}

export interface PlyView {
  readonly headerBytes: number;
  readonly vertexCount: number;
  readonly stride: number;
  readonly properties: readonly PlyProperty[];
  readonly vertexStart: number;
  readonly vertexEnd: number;
  readonly suffixBytes: number;
}

/** end_header must be a whole line (a comment that merely ends with the word does not end the header). */
const END = "\nend_header\n";

export function parsePly(bytes: Uint8Array): Detection<PlyView> {
  if (bytes.length > ADAPTER_MAX_INPUT_BYTES) return refuse("limit", "The file exceeds the research input bound.");
  if (bytes.length < 4 || bytes[0] !== 0x70 || bytes[1] !== 0x6c || bytes[2] !== 0x79) return refuse("unsupported", "Not a PLY file.");
  if (bytes[3] !== 0x0a) return refuse("unsupported", "Only LF-terminated PLY headers are in the profile.");
  const limit = Math.min(bytes.length, PLY_MAX_HEADER_BYTES);
  let text = "";
  let headerEnd = -1;
  for (let i = 0; i < limit; i++) {
    const c = bytes[i];
    if (c !== 0x0a && (c < 0x20 || c > 0x7e)) return refuse("malformed", "The header contains a non-printable byte.");
    text += String.fromCharCode(c);
    if (c === 0x0a && text.endsWith(END)) { headerEnd = i + 1; break; }
  }
  if (headerEnd < 0) return bytes.length > PLY_MAX_HEADER_BYTES ? refuse("limit", "No end_header within 64 KiB.") : refuse("malformed", "The header is not terminated.");
  const lines = text.slice(0, -1).split("\n");
  if (lines[0] !== "ply") return refuse("unsupported", "Not a PLY file.");
  let format: string | null = null;
  const elements: { name: string; count: number; props: PlyProperty[]; hasList: boolean }[] = [];
  for (const line of lines.slice(1)) {
    const w = line.split(" ").filter((s) => s.length > 0);
    if (w.length === 0 || w[0] === "comment" || w[0] === "obj_info") continue;
    if (w[0] === "format") { if (format !== null) return refuse("malformed", "Duplicate format line."); format = w.slice(1).join(" "); continue; }
    if (w[0] === "element") {
      if (w.length !== 3 || !/^[0-9]{1,10}$/.test(w[2])) return refuse("malformed", "An element line is malformed.");
      elements.push({ name: w[1], count: Number(w[2]), props: [], hasList: false });
      continue;
    }
    if (w[0] === "property") {
      const el = elements[elements.length - 1];
      if (!el) return refuse("malformed", "A property precedes every element.");
      if (w[1] === "list") { el.hasList = true; continue; }
      if (w.length !== 3 || !Object.prototype.hasOwnProperty.call(SCALAR_WIDTHS, w[1])) return refuse("unsupported", "A property type is outside the profile.");
      el.props.push({ name: w[2], type: w[1], width: SCALAR_WIDTHS[w[1]] });
      continue;
    }
    if (w[0] === "end_header") continue;
    return refuse("malformed", "An unknown header keyword.");
  }
  if (format !== "binary_little_endian 1.0") return refuse("unsupported", `Format ${JSON.stringify(format)} is outside the profile.`);
  const vertex = elements[0];
  if (!vertex || vertex.name !== "vertex") return refuse("unsupported", "The first element is not 'vertex'.");
  if (vertex.hasList) return refuse("unsupported", "The vertex element has a list property.");
  if (vertex.props.length < 1 || vertex.props.length > PLY_MAX_PROPERTIES) return refuse("unsupported", "The vertex element needs 1–64 scalar properties.");
  const stride = vertex.props.reduce((s, p) => s + p.width, 0);
  const available = bytes.length - headerEnd;
  if (vertex.count > Math.floor(available / stride)) return refuse("malformed", "The vertex block is longer than the file.");
  const vertexEnd = headerEnd + vertex.count * stride;
  return {
    supported: true,
    view: { headerBytes: headerEnd, vertexCount: vertex.count, stride, properties: vertex.props, vertexStart: headerEnd, vertexEnd, suffixBytes: bytes.length - vertexEnd },
  };
}

export const plyAdapter: DomainAdapter<PlyView> = { capability: PLY_CAPABILITY, detect: parsePly };

/** Column split of the vertex block (and optional byte planes per column). Same length; exact inverse below. */
function splitFields(block: Uint8Array, view: PlyView, planes: boolean): Uint8Array {
  const n = view.vertexCount;
  const out = new Uint8Array(block.length);
  let o = 0;
  let field = 0;
  for (const p of view.properties) {
    const column = new Uint8Array(n * p.width);
    for (let i = 0; i < n; i++) column.set(block.subarray(i * view.stride + field, i * view.stride + field + p.width), i * p.width);
    if (planes) splitPlanes(column, n, p.width, out, o);
    else out.set(column, o);
    o += n * p.width;
    field += p.width;
  }
  return out;
}

function joinFields(stream: Uint8Array, view: PlyView, planes: boolean): Uint8Array {
  const n = view.vertexCount;
  const out = new Uint8Array(stream.length);
  let o = 0;
  let field = 0;
  for (const p of view.properties) {
    const column = new Uint8Array(n * p.width);
    if (planes) joinPlanes(stream, o, n, p.width, column);
    else column.set(stream.subarray(o, o + n * p.width));
    for (let i = 0; i < n; i++) out.set(column.subarray(i * p.width, (i + 1) * p.width), i * view.stride + field);
    o += n * p.width;
    field += p.width;
  }
  return out;
}

/** `research:ply.v1/identity`, `research:ply.v1/fields` or `research:ply.v1/fieldplanes`. */
export function plyTransform(mode: "identity" | "fields" | "fieldplanes"): ResearchTransform {
  return adapterTransform<PlyView>({
    transformId: `research:ply.v1/${mode}`,
    description: mode === "identity"
      ? "Binary PLY adapter with no record transform (measures the adapter's own side information)."
      : `Binary PLY adapter: vertex records ${mode === "fields" ? "split into property columns" : "split into property columns, then byte planes"}; record order kept; header and later elements verbatim; unsupported files opaque.`,
    adapter: plyAdapter,
    encode(view, bytes) {
      const out = new Uint8Array(bytes);
      if (mode !== "identity") out.set(splitFields(bytes.subarray(view.vertexStart, view.vertexEnd), view, mode === "fieldplanes"), view.vertexStart);
      return out;
    },
    decode(body) {
      const d = parsePly(body);
      if (!d.supported) throw new TransformStreamError("ply_body", "The stored PLY header no longer parses.");
      const out = new Uint8Array(body);
      if (mode !== "identity") out.set(joinFields(body.subarray(d.view.vertexStart, d.view.vertexEnd), d.view, mode === "fieldplanes"), d.view.vertexStart);
      return out;
    },
  });
}
