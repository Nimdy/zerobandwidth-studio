/**
 * THE ATTENTION VIEWER'S READING OF ONE TAKE (pure, client-safe; 2026-11-23).
 *
 * The owner asked to SEE where the words land in the model. A take made on a
 * sparse attention lane (cockpit-attention, `ltx25-lab-prism-attention-*`)
 * records, per stage, the share of attention a few chosen picture points gave
 * to a few chosen prompt spans, at one block and one sampler callback. Two
 * reads carry it, both GETs that already exist:
 *
 *   - `GET /api/lab/runs/[id]/prism/attention`: the receipt's folded
 *     observations (lib/lab/lab-prism-attention-server.ts). Each holds the
 *     encoder's own token mapping (Gemma4UnifiedTokenizer ids with their UTF-16
 *     offsets, the chosen spans with their columns, the BOS and register
 *     columns), the executed query grid (t-y-x), and the capture's identity:
 *     its file, the mass tensor's shape and SHA-256.
 *   - `GET /api/lab/runs/[id]/pixels?kind=tap&path=…`: the capture file's bytes
 *     through THE private tap reader (readLabPrismTapBytes), served only when
 *     they re-hash to the receipt; 410 once retention pruned them.
 *
 * Nothing here re-tokenizes: every piece is the prompt's own characters between
 * a token's recorded offsets. Nothing infers: the values are the recorded
 * `selected_mass` tensor's float64s (heads x chosen points x [each span, BOS,
 * registers]), read from the safetensors bytes, checked against the recorded
 * shape and re-hashed against the recorded `massSha256` where the browser has
 * Web Crypto. A masked row stays unknown, never zero. "Other prompt rows" is
 * the one derived number, 1 minus the recorded shares, and is labelled so; it
 * is derived only where the spans share no column (attentionRestUnderivable).
 *
 * Types are written out here rather than imported from the receipt readers:
 * those hash with node:crypto and must not reach the browser.
 */

export class AttentionViewError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AttentionViewError";
  }
}

function need(value: unknown, message: string): asserts value {
  if (!value) throw new AttentionViewError(message);
}

const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const int = (value: unknown, min = 0): value is number => Number.isSafeInteger(value) && (value as number) >= min;
const ints = (value: unknown, min = 0): value is number[] => Array.isArray(value) && value.every((entry) => int(entry, min));
const text = (value: unknown): value is string => typeof value === "string";
const sha = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

export type AttentionStageId = "stage1" | "stage2";

export interface AttentionToken {
  readonly column: number;
  readonly id: number;
  readonly startUtf16: number;
  readonly endUtf16: number;
}

export interface AttentionSpan {
  readonly text: string;
  readonly startUtf16: number;
  readonly endUtf16: number;
  readonly columns: readonly number[];
}

export interface AttentionMapping {
  readonly tokenizerClass: string;
  readonly prompt: string;
  readonly executedTokenIds: readonly number[];
  readonly tokens: readonly AttentionToken[];
  readonly groups: readonly AttentionSpan[];
  readonly bosColumns: readonly number[];
  readonly registerColumns: readonly number[];
  readonly keyRows: number;
}

export interface AttentionCapture {
  readonly status: "pending" | "captured" | "unresolved" | "failed";
  readonly reason: string | null;
  readonly queryRows: readonly number[];
  readonly queryGrid: readonly [number, number, number];
  readonly callbackIndex: number;
  readonly evaluationIndex: number;
  /** The cockpit-taps pack the capture ran under (null on a historical record that names none). */
  readonly packSha256: string | null;
  readonly actual: {
    readonly heads: number;
    readonly headDim: number;
    readonly massShape: readonly number[];
    readonly massSha256: string;
    readonly allMaskedRows: number;
    readonly maskKind: string;
    readonly sourceDtype: string;
  } | null;
  readonly artifact: { readonly path: string; readonly sha256: string; readonly bytes: number } | null;
  readonly limits: { readonly approximation: string; readonly meaning: string; readonly qualification: string };
}

export type AttentionWitness =
  | {
    readonly status: "witnessed";
    readonly mapping: AttentionMapping;
    readonly grid: readonly [number, number, number];
    readonly modulePath: string;
    readonly callbackIndex: number;
    readonly evaluationIndex: number;
    readonly qualification: string;
    readonly connectorMeaning: string;
    readonly capture: AttentionCapture | null;
  }
  | { readonly status: "unresolved"; readonly reason: string };

export interface AttentionStage {
  readonly stage: AttentionStageId;
  readonly packageId: string;
  readonly revisionId: string;
  readonly runtime: { readonly name: string; readonly sha256: string; readonly parentPackSha256: string };
  readonly selection: {
    readonly blockIndex: number;
    readonly callbackIndex: number;
    readonly queryRows: readonly number[];
    readonly spans: readonly { readonly text: string; readonly startUtf16: number; readonly endUtf16: number }[];
  };
  readonly witness: AttentionWitness;
  readonly meaning: string;
}

export interface AttentionAnswer {
  readonly runId: string;
  readonly availability: "recorded" | "not-recorded";
  readonly limits: readonly string[];
  readonly stages: readonly AttentionStage[];
}

function readMapping(value: unknown): AttentionMapping {
  const m = record(value);
  need(m && m.status === "resolved" && text(m.tokenizerClass) && text(m.prompt) && ints(m.executedTokenIds) && int(m.keyRows, 1), "the token mapping is not a resolved mapping");
  need(Array.isArray(m.tokens) && Array.isArray(m.groups) && ints(m.bosColumns) && ints(m.registerColumns), "the token mapping lacks its tokens, spans, BOS or register columns");
  const prompt = m.prompt;
  const tokens = (m.tokens as unknown[]).map((entry) => {
    const token = record(entry);
    need(token && int(token.column, 0) && int(token.id) && int(token.startUtf16) && int(token.endUtf16, 1)
      && token.startUtf16 < token.endUtf16 && token.endUtf16 <= prompt.length, "a token's column, id or offsets are missing");
    return { column: token.column, id: token.id, startUtf16: token.startUtf16, endUtf16: token.endUtf16 } as AttentionToken;
  });
  const groups = (m.groups as unknown[]).map((entry) => {
    const group = record(entry);
    need(group && text(group.text) && int(group.startUtf16) && int(group.endUtf16, 1) && ints(group.columns) && group.columns.length > 0, "a chosen span lacks its words or columns");
    need(prompt.slice(group.startUtf16, group.endUtf16) === group.text, "a chosen span's words differ from the prompt at its offsets");
    return { text: group.text, startUtf16: group.startUtf16, endUtf16: group.endUtf16, columns: [...group.columns] } as AttentionSpan;
  });
  need(groups.length >= 1, "the mapping names no chosen span");
  return {
    tokenizerClass: m.tokenizerClass, prompt, executedTokenIds: [...m.executedTokenIds], tokens, groups,
    bosColumns: [...m.bosColumns], registerColumns: [...m.registerColumns], keyRows: m.keyRows,
  };
}

function grid(value: unknown, message: string): [number, number, number] {
  need(Array.isArray(value) && value.length === 3 && value.every((entry) => int(entry, 1)), message);
  return [value[0] as number, value[1] as number, value[2] as number];
}

function readCapture(value: unknown): AttentionCapture {
  const c = record(value), target = record(c?.target), pack = record(c?.pack), limits = record(c?.limits);
  need(c && ["pending", "captured", "unresolved", "failed"].includes(String(c.status)) && target && pack && sha(pack.sha256) && limits, "the capture's state, target or pack is missing");
  need(ints(target.queryRows) && int(target.callbackIndex) && int(target.evaluationIndex) && target.gridOrder === "t-y-x", "the capture's points or callback are missing");
  need(text(limits.approximation) && text(limits.meaning) && text(limits.qualification), "the capture's limits are missing");
  const parentPack = pack.parentPackSha256;
  need(parentPack === null || sha(parentPack), "the capture's parent pack is malformed");
  const a = record(c.actual), mask = record(a?.mask), artifact = record(c.artifact);
  let actual: AttentionCapture["actual"] = null;
  if (a) {
    need(int(a.heads, 1) && int(a.headDim, 1) && ints(a.massShape, 1) && sha(a.massSha256) && int(a.allMaskedRows) && mask && text(mask.kind) && text(a.sourceDtype), "the capture's heads, mass shape or hash are missing");
    actual = { heads: a.heads, headDim: a.headDim, massShape: [...a.massShape], massSha256: a.massSha256, allMaskedRows: a.allMaskedRows, maskKind: mask.kind, sourceDtype: a.sourceDtype };
  }
  need(!artifact || (text(artifact.path) && sha(artifact.sha256) && int(artifact.bytes, 1)), "the capture file's identity is malformed");
  return {
    status: c.status as AttentionCapture["status"],
    reason: text(c.reason) ? c.reason : null,
    queryRows: [...target.queryRows],
    queryGrid: grid(target.queryGrid, "the capture's query grid is not t-y-x"),
    callbackIndex: target.callbackIndex,
    evaluationIndex: target.evaluationIndex,
    packSha256: parentPack as string | null,
    actual,
    artifact: artifact ? { path: artifact.path as string, sha256: artifact.sha256 as string, bytes: artifact.bytes as number } : null,
    limits: { approximation: limits.approximation, meaning: limits.meaning, qualification: limits.qualification },
  };
}

function readWitness(value: unknown): AttentionWitness {
  const result = record(value);
  need(result, "an observation has no projection");
  if (result.status === "unresolved") {
    need(text(result.reason), "an unresolved projection gives no reason");
    return { status: "unresolved", reason: result.reason };
  }
  need(result.status === "witnessed", "an observation's projection is neither witnessed nor unresolved");
  const w = record(result.witness), g = record(w?.grid), callback = record(w?.callback), connector = record(w?.connector);
  need(w && g && callback && connector && text(w.modulePath) && text(w.qualification) && text(connector.meaning), "a witness lacks its grid, callback, block or meaning");
  need(g.order === "t-y-x", "a witness's grid is not t-y-x");
  need(int(callback.callbackIndex) && ints(callback.evaluationIndices) && callback.evaluationIndices.length === 1, "a witness's callback is not one evaluation");
  return {
    status: "witnessed",
    mapping: readMapping(w.mapping),
    grid: grid(g.shape, "a witness's grid is not three sizes"),
    modulePath: w.modulePath,
    callbackIndex: callback.callbackIndex,
    evaluationIndex: callback.evaluationIndices[0],
    qualification: w.qualification,
    connectorMeaning: connector.meaning,
    capture: w.capture === undefined || w.capture === null ? null : readCapture(w.capture),
  };
}

/**
 * The route's answer, as far as the viewer reads it. The route has already
 * folded every observation under the receipt's immutable authority; this checks
 * only the shape of what is drawn, and refuses anything else in words.
 */
export function readAttentionAnswer(value: unknown, runId: string): AttentionAnswer {
  const answer = record(value);
  need(answer && answer.version === 1 && answer.runId === runId, "the attention record is not this take's (version 1)");
  need(answer.availability === "recorded" || answer.availability === "not-recorded", "the attention record's availability is unknown");
  need(Array.isArray(answer.limits) && answer.limits.every(text) && Array.isArray(answer.observations), "the attention record lacks its limits or observations");
  const stages = (answer.observations as unknown[]).map((entry) => {
    const o = record(entry), a = record(o?.authority), selection = record(a?.selection), runtime = record(a?.runtime);
    need(o && a && (a.stage === "stage1" || a.stage === "stage2") && a.runId === runId && text(a.packageId) && text(a.revisionId) && text(o.meaning), "an observation lacks its stage, Run or package");
    need(selection && int(selection.blockIndex) && int(selection.callbackIndex) && ints(selection.queryRows) && Array.isArray(selection.spans), "an observation lacks its selection");
    need(runtime && text(runtime.name) && sha(runtime.sha256) && sha(runtime.parentPackSha256), "an observation lacks its instrument");
    const spans = (selection.spans as unknown[]).map((span) => {
      const s = record(span);
      need(s && text(s.text) && int(s.startUtf16) && int(s.endUtf16, 1), "a selected span is malformed");
      return { text: s.text, startUtf16: s.startUtf16, endUtf16: s.endUtf16 };
    });
    return {
      stage: a.stage,
      packageId: a.packageId,
      revisionId: a.revisionId,
      runtime: { name: runtime.name, sha256: runtime.sha256, parentPackSha256: runtime.parentPackSha256 },
      selection: { blockIndex: selection.blockIndex, callbackIndex: selection.callbackIndex, queryRows: [...selection.queryRows], spans },
      witness: readWitness(o.projection),
      meaning: o.meaning,
    } as AttentionStage;
  }).sort((x, y) => x.stage.localeCompare(y.stage));
  need(new Set(stages.map((stage) => stage.stage)).size === stages.length, "the attention record holds a stage twice");
  return { runId, availability: answer.availability, limits: [...answer.limits as string[]], stages };
}

// ---------------------------------------------------------------- the prompt, as the tokenizer split it

export interface AttentionPiece {
  readonly column: number;
  readonly id: number;
  readonly startUtf16: number;
  readonly endUtf16: number;
  /** The prompt's own characters between the token's recorded offsets. */
  readonly text: string;
  /** The same with each space written ▁ (the tokenizer's word start), a newline ⏎ and a tab ⇥. */
  readonly shown: string;
  /** Indexes of the chosen spans whose columns include this one. */
  readonly spans: readonly number[];
}

export interface AttentionWord {
  readonly pieces: readonly AttentionPiece[];
  /** Characters of the prompt before this word that no recorded token covers (normally none). */
  readonly uncoveredBefore: string;
}

const shownPiece = (value: string) => value.replace(/ /g, "▁").replace(/\n/g, "⏎").replace(/\t/g, "⇥");

/**
 * The prompt split into the encoder's pieces, grouped into words: a word starts
 * at a piece that begins with whitespace (where the tokenizer writes ▁), at the
 * first piece, or after uncovered text; any other piece joins the word before
 * it ("zb" + "acceptance", "▁surface" + ","). Pure arithmetic on the offsets.
 */
export function attentionWords(mapping: AttentionMapping): { readonly words: readonly AttentionWord[]; readonly uncoveredAfter: string } {
  const words: { pieces: AttentionPiece[]; uncoveredBefore: string }[] = [];
  let cursor = 0;
  for (const token of [...mapping.tokens].sort((a, b) => a.startUtf16 - b.startUtf16)) {
    const uncovered = token.startUtf16 > cursor ? mapping.prompt.slice(cursor, token.startUtf16) : "";
    const pieceText = mapping.prompt.slice(token.startUtf16, token.endUtf16);
    const piece: AttentionPiece = {
      column: token.column, id: token.id, startUtf16: token.startUtf16, endUtf16: token.endUtf16,
      text: pieceText, shown: shownPiece(pieceText),
      spans: mapping.groups.flatMap((group, index) => (group.columns.includes(token.column) ? [index] : [])),
    };
    if (words.length === 0 || uncovered !== "" || /^\s/.test(pieceText)) words.push({ pieces: [piece], uncoveredBefore: uncovered });
    else words[words.length - 1].pieces.push(piece);
    cursor = Math.max(cursor, token.endUtf16);
  }
  return { words, uncoveredAfter: mapping.prompt.slice(cursor) };
}

/** "23–1023" for a run of consecutive columns, else the count. */
export function attentionColumnRange(columns: readonly number[]): string {
  if (columns.length === 0) return "none";
  const sorted = [...columns].sort((a, b) => a - b);
  const consecutive = sorted.every((value, index) => index === 0 || value === sorted[index - 1] + 1);
  if (columns.length === 1) return String(sorted[0]);
  return consecutive ? `${sorted[0]}–${sorted[sorted.length - 1]}` : `${columns.length} columns`;
}

// ---------------------------------------------------------------- where a point sits

export interface AttentionPoint {
  /** The query row the take recorded (its index in the t-y-x grid). */
  readonly row: number;
  readonly t: number;
  readonly y: number;
  readonly x: number;
}

/** A query row's place in the executed t-y-x grid (patch size 1, so one latent cell). */
export function attentionPoint(row: number, queryGrid: readonly [number, number, number]): AttentionPoint {
  const [frames, height, width] = queryGrid;
  need(int(row) && row < frames * height * width, `row ${row} is outside the ${frames} x ${height} x ${width} grid`);
  return { row, t: Math.floor(row / (height * width)), y: Math.floor(row / width) % height, x: row % width };
}

/**
 * The video frames one latent frame holds: frame 0 alone, then eight a latent
 * frame (the grouping the pixels route states: "latent frame k is pixel frames
 * 8k-7..8k"), clamped to the take's frames; `shown` is the one the viewer
 * draws, the group's middle.
 */
export function attentionLatentFrames(t: number, frames: number | null): { readonly first: number; readonly last: number; readonly shown: number } {
  const first = t === 0 ? 0 : 8 * t - 7;
  const last = t === 0 ? 0 : 8 * t;
  const cap = frames !== null && frames > 0 ? frames - 1 : last;
  const clamp = (value: number) => Math.max(0, Math.min(cap, value));
  return { first: clamp(first), last: clamp(last), shown: clamp(t === 0 ? 0 : 8 * t - 4) };
}

/**
 * The atlas tile holding `frame`, as a CSS sprite: the box shows that tile and nothing else.
 * `atlas.frames` is the pixels route's count of TILES (one every `stride`-th video frame), not of
 * video frames: a take past 256 frames is tiled every second frame or more.
 */
export function attentionAtlasTile(
  atlas: { readonly tileWidth: number; readonly tileHeight: number; readonly columns: number; readonly width: number; readonly height: number; readonly stride: number; readonly frames: number },
  frame: number,
): { readonly backgroundSize: string; readonly backgroundPosition: string; readonly tileFrame: number } | null {
  if (!(atlas.tileWidth > 0 && atlas.tileHeight > 0 && atlas.columns > 0 && atlas.stride > 0 && atlas.width > 0 && atlas.height > 0)) return null;
  const stride = Math.max(1, Math.floor(atlas.stride));
  const tiles = Math.max(1, Math.floor(atlas.frames));
  const tile = Math.min(tiles - 1, Math.floor(Math.max(0, frame) / stride));
  const across = Math.round(atlas.width / atlas.tileWidth), down = Math.round(atlas.height / atlas.tileHeight);
  const column = tile % atlas.columns, row = Math.floor(tile / atlas.columns);
  if (column >= across || row >= down) return null;
  const at = (index: number, count: number) => (count > 1 ? (index / (count - 1)) * 100 : 0);
  return {
    backgroundSize: `${across * 100}% ${down * 100}%`,
    backgroundPosition: `${at(column, across)}% ${at(row, down)}%`,
    tileFrame: tile * stride,
  };
}

// ---------------------------------------------------------------- the recorded shares

export interface AttentionShare {
  /** Mean over the heads; null when the row is masked (no attention, not zero). */
  readonly mean: number | null;
  readonly min: number | null;
  readonly max: number | null;
  readonly heads: readonly number[];
}

export interface AttentionPointShares {
  readonly row: number;
  readonly masked: boolean;
  /** One per chosen span, in the mapping's order. */
  readonly spans: readonly AttentionShare[];
  readonly bos: AttentionShare;
  readonly registers: AttentionShare;
  /**
   * DERIVED: 1 minus every recorded share (the other prompt rows); null for a masked row, and null
   * for every row when the derivation does not hold for this mapping (see `AttentionMassRead.rest`).
   */
  readonly otherPromptRows: number | null;
}

export interface AttentionMassRead {
  readonly heads: number;
  readonly points: readonly AttentionPointShares[];
  /** Whether "1 minus the recorded shares" is the other prompt rows for this mapping, and if not, why. */
  readonly rest: { readonly derived: true } | { readonly derived: false; readonly reason: string };
  /** The mass tensor's own bytes, which the caller re-hashes against the recorded massSha256. */
  readonly massBytes: Uint8Array;
}

/**
 * Why "1 minus the recorded shares" is NOT the other prompt rows' share for this mapping, or null when
 * it is. The observer sums each chosen span's columns separately, with a denominator over ALL keys, so
 * the rest is that number only when BOS, the prompt's pieces and the registers are every key exactly
 * once and no two spans share a column. Spans may overlap (the selection refuses only an identical
 * span), and two spans inside one piece share its column; their shares then count it twice.
 */
export function attentionRestUnderivable(mapping: AttentionMapping): string | null {
  const keys = new Array<number>(mapping.keyRows).fill(0);
  const mark = (column: number) => { if (column >= 0 && column < keys.length) keys[column] += 1; else keys.push(2); };
  for (const column of mapping.bosColumns) mark(column);
  for (const token of mapping.tokens) mark(token.column);
  for (const column of mapping.registerColumns) mark(column);
  if (keys.some((count) => count !== 1)) {
    return `BOS, the ${mapping.tokens.length} pieces and the ${mapping.registerColumns.length} registers are not each of the ${mapping.keyRows} text rows exactly once`;
  }
  const pieces = new Set(mapping.tokens.map((token) => token.column));
  const owner = new Map<number, number>();
  for (const [index, group] of mapping.groups.entries()) {
    for (const column of group.columns) {
      if (!pieces.has(column)) return `the chosen span “${group.text}” names column ${column}, which is not one of the prompt's pieces`;
      const other = owner.get(column);
      if (other !== undefined && other !== index) {
        return `the chosen spans “${mapping.groups[other].text}” and “${group.text}” share column ${column}, so their recorded shares count it twice`;
      }
      owner.set(column, index);
    }
  }
  return null;
}

/**
 * Read the recorded `selected_mass` (float64, [1, heads, points, spans + 2])
 * from a capture file's safetensors bytes. Refuses, in words, a header that
 * names another stage, stream or pack, a tensor of another dtype or shape, or
 * offsets outside the file. The columns are the observer's order: each chosen
 * span, then BOS, then the registers (cockpit-attention observer.py).
 */
export function readAttentionMass(bytes: Uint8Array, capture: AttentionCapture, stage: AttentionStageId, mapping: AttentionMapping): AttentionMassRead {
  need(capture.status === "captured" && capture.actual && capture.artifact, "the record holds no captured tensor for this stage");
  const spanCount = mapping.groups.length;
  const underivable = attentionRestUnderivable(mapping);
  const actual = capture.actual;
  need(bytes.byteLength >= 8, "the capture file is too short to hold a tensor header");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerLength = Number(view.getBigUint64(0, true));
  need(Number.isSafeInteger(headerLength) && headerLength >= 2 && headerLength <= 1024 * 1024 && 8 + headerLength <= bytes.byteLength, "the capture's tensor header is outside its bound");
  let header: Record<string, unknown> | null = null;
  try {
    header = record(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(8, 8 + headerLength))));
  } catch {
    header = null;
  }
  need(header, "the capture's tensor header is not a JSON object");
  const metadata = record(header.__metadata__);
  need(metadata && metadata.schema === "cockpit-taps/v1" && metadata.label === stage && metadata.stream === "picture-text-v1" && metadata.pack === capture.packSha256,
    "the capture file's header names another stage, stream or pack");
  const tensor = record(header.selected_mass);
  const expected = [1, actual.heads, capture.queryRows.length, spanCount + 2];
  need(tensor && tensor.dtype === "F64" && Array.isArray(tensor.shape) && JSON.stringify(tensor.shape) === JSON.stringify(expected) && JSON.stringify(actual.massShape) === JSON.stringify(expected),
    `the mass tensor is not float64 [1, ${actual.heads}, ${capture.queryRows.length}, ${spanCount + 2}] as recorded`);
  const offsets = tensor.data_offsets;
  need(Array.isArray(offsets) && offsets.length === 2 && int(offsets[0]) && int(offsets[1]), "the mass tensor's offsets are missing");
  const [start, end] = offsets as [number, number];
  const data = 8 + headerLength;
  const count = expected.reduce((product, size) => product * size, 1);
  need(end - start === count * 8 && data + end <= bytes.byteLength, "the mass tensor's offsets do not fit its shape or the file");
  const massBytes = bytes.slice(data + start, data + end);
  const values = new DataView(massBytes.buffer, massBytes.byteOffset, massBytes.byteLength);
  const heads = actual.heads, rows = capture.queryRows.length, columns = spanCount + 2;
  const at = (head: number, point: number, column: number) => values.getFloat64(((head * rows + point) * columns + column) * 8, true);
  const share = (point: number, column: number): AttentionShare => {
    const perHead = Array.from({ length: heads }, (_, head) => at(head, point, column));
    if (perHead.some((value) => Number.isNaN(value))) return { mean: null, min: null, max: null, heads: perHead };
    need(perHead.every((value) => Number.isFinite(value) && value >= -1e-12 && value <= 1 + 1e-12), "a recorded share is outside 0 to 1");
    return { mean: perHead.reduce((sum, value) => sum + value, 0) / heads, min: Math.min(...perHead), max: Math.max(...perHead), heads: perHead };
  };
  const points = capture.queryRows.map((row, point) => {
    const spans = Array.from({ length: spanCount }, (_, index) => share(point, index));
    const bos = share(point, spanCount), registers = share(point, spanCount + 1);
    const recorded = [...spans, bos, registers];
    const masked = recorded.some((entry) => entry.mean === null);
    if (masked || underivable !== null) return { row, masked, spans, bos, registers, otherPromptRows: null };
    /* Disjoint groups over a denominator of every key cannot add past 1; a sum that does is not this record's arithmetic. */
    const rest = 1 - recorded.reduce((sum, entry) => sum + (entry.mean ?? 0), 0);
    need(rest >= -1e-9, `point ${point + 1}'s recorded shares add to ${1 - rest}, more than all of its attention`);
    return { row, masked, spans, bos, registers, otherPromptRows: Math.max(0, rest) };
  });
  return { heads, points, rest: underivable === null ? { derived: true } : { derived: false, reason: underivable }, massBytes };
}

/** Lowercase hex SHA-256 of bytes, or null where the browser has no Web Crypto (an insecure origin). */
export async function attentionSha256(bytes: Uint8Array): Promise<string | null> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await subtle.digest("SHA-256", copy.buffer);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export type AttentionCaptureCheck = "browser" | "server";

/**
 * The capture's bytes as served, checked against the record: the tap reader's
 * own re-hash (its X-Tap-Sha256) must name the recorded file, and the mass
 * tensor's bytes must re-hash to the recorded massSha256 here. `check` says
 * which of the two the values rest on.
 */
export async function verifyAttentionCapture(
  bytes: Uint8Array,
  servedSha256: string | null,
  capture: AttentionCapture,
  stage: AttentionStageId,
  mapping: AttentionMapping,
): Promise<AttentionMassRead & { readonly check: AttentionCaptureCheck }> {
  need(capture.artifact && capture.actual, "the record holds no captured tensor for this stage");
  need(servedSha256 === capture.artifact.sha256, "the tap reader did not serve the recorded capture file (its SHA-256 differs from the receipt's)");
  need(bytes.byteLength === capture.artifact.bytes, `the capture file served is ${bytes.byteLength} bytes; the receipt records ${capture.artifact.bytes}`);
  const read = readAttentionMass(bytes, capture, stage, mapping);
  const massSha = await attentionSha256(read.massBytes);
  if (massSha === null) return { ...read, check: "server" };
  need(massSha === capture.actual.massSha256, "the mass tensor's bytes do not re-hash to the recorded massSha256");
  return { ...read, check: "browser" };
}

// ---------------------------------------------------------------- numbers as words

/** A share of attention as a percentage, never in exponent form: 98.9%, 2.64%, 0.071%, <0.0001%. */
export function formatAttentionShare(value: number | null): string {
  if (value === null) return "unknown (masked)";
  const percent = value * 100;
  if (percent === 0) return "0%";
  if (percent >= 10) return `${percent.toFixed(1)}%`;
  if (percent >= 1) return `${percent.toFixed(2)}%`;
  if (percent >= 0.0001) return `${Number(percent.toPrecision(2)).toString()}%`;
  return "<0.0001%";
}

/** The smallest of 1, 2 and 5 x 10^k at or above `value`: the word bars' full width. */
export function attentionNiceCeiling(value: number): number {
  if (!(value > 0) || !Number.isFinite(value)) return 0;
  const power = 10 ** Math.floor(Math.log10(value));
  for (const step of [1, 2, 5, 10]) if (step * power >= value * (1 - 1e-12)) return step * power;
  return 10 * power;
}
