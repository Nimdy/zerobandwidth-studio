import { filmAttributeSpans, filmLongestSharedPhrase, filmSpanTokens, findFilmPhrase, type FilmSpan, type FilmSpanSource } from "@/lib/film/thread-spans";

/**
 * THE THREAD: the pure half (Visualize v2, row 5). Client-safe.
 *
 * Press T on any frame of the film and follow it backwards, BY HASH: the clip
 * (its Run's receipt), for a bridge its landing edit, the still whose bytes
 * the clip consumed, that still's Run and the images it was given (the
 * drawing, an opening still an edit was made from), the instructions each Run
 * was bound with as spans, the shot's plan row, its section plan, the designs
 * and look they read, and the paragraph of the artist's stored words where
 * the idea first appears.
 *
 * Every hop says WHAT links it to the one below:
 *
 *   sha match       two recorded sha256 values are equal (a receipt's input is
 *                   another Run's output; a panel's composed sha is the sha of
 *                   its plan row's words; a plan names its input by content
 *                   sha), and where the bytes are on this host they re-hash to
 *                   it now
 *   sha differs     they are not: the hop is BROKEN, and says between what
 *   exact phrase    the words occur verbatim upstream (the phrase is shown);
 *                   "same words, other case" is weaker and says so
 *   not found       the evidence is not there (no receipt, no sha recorded, no
 *                   phrase of three words): said, never filled by likeness
 *   named by record the record names the next hop by id and nothing hashes it
 *                   (the film's cut list naming a shot)
 *
 * A missing or broken hop is drawn as one, never skipped. Nothing here says
 * why anything happened: a hash says two things are the same bytes, a phrase
 * says the words are the same words.
 *
 * The server (thread-view-server.ts) reads the records into a
 * `FilmThreadEvidence`; `composeFilmThread` turns it into the hops. The
 * selftest (`filmThreadSelftest`) runs a fixture chain intact and with one sha
 * tampered, and the tampered hop must come out broken.
 */

/* ---------------------------------------------------------------- links -- */

export type FilmThreadLinkKind = "sha" | "phrase" | "record";
export type FilmThreadLinkState = "verified" | "named" | "broken" | "missing";

/** One recorded (or freshly computed) sha256, and who wrote it. */
export interface FilmThreadWitness {
  readonly sha256: string | null;
  readonly from: string;
}

/**
 * One comparison. `link`: both sides must be there and equal, or the hop is
 * missing / broken. `bytes`: the bytes on this host re-hashed now against the
 * record; a file not on this host is said and does not break the hop, a file
 * that re-hashes to something else does. `note`: shown, never decides.
 */
export interface FilmThreadCheck {
  readonly role: "link" | "bytes" | "note";
  readonly what: string;
  readonly left: FilmThreadWitness;
  readonly right: FilmThreadWitness;
}

export type FilmThreadCheckState = "equal" | "differs" | "absent";

export interface FilmThreadCheckView extends FilmThreadCheck {
  readonly state: FilmThreadCheckState;
}

export interface FilmThreadLink {
  readonly kind: FilmThreadLinkKind;
  readonly state: FilmThreadLinkState;
  /** "sha match", "sha differs", "exact phrase", "same words, other case", "not found", "named by record". */
  readonly label: string;
  readonly claim: string;
  readonly checks: readonly FilmThreadCheckView[];
  readonly phrase: string | null;
}

const SHA256 = /^[0-9a-f]{64}$/;

export function filmCheckState(check: FilmThreadCheck): FilmThreadCheckState {
  const left = check.left.sha256;
  const right = check.right.sha256;
  if (!left || !right || !SHA256.test(left) || !SHA256.test(right)) return "absent";
  return left === right ? "equal" : "differs";
}

export function shortSha(sha: string | null | undefined): string {
  return typeof sha === "string" && sha.length >= 12 ? sha.slice(0, 12) : "none";
}

/**
 * The verdict of a hop's checks. Every `link` check equal (and at least one
 * of them) and no `bytes` check differing: sha match. A link check whose side
 * is not recorded: not found. Anything differing: sha differs.
 */
export function filmShaLink(checks: readonly FilmThreadCheck[], missingReason?: string): FilmThreadLink {
  const views = checks.map((check) => ({ ...check, state: filmCheckState(check) }));
  const links = views.filter((check) => check.role === "link");
  const bytes = views.filter((check) => check.role === "bytes");
  const brokenLink = links.find((check) => check.state === "differs");
  const brokenBytes = bytes.find((check) => check.state === "differs");
  const absent = links.find((check) => check.state === "absent");
  if (brokenLink || brokenBytes) {
    const at = (brokenLink ?? brokenBytes)!;
    return {
      kind: "sha", state: "broken", label: "sha differs", phrase: null, checks: views,
      claim: `Broken: ${at.what}: ${at.left.from} is ${shortSha(at.left.sha256)}, ${at.right.from} is ${shortSha(at.right.sha256)}.`,
    };
  }
  if (links.length === 0 || absent) {
    const reason = missingReason ?? (absent ? `${absent.left.sha256 ? absent.right.from : absent.left.from} records no sha` : "nothing records a sha for this hop");
    return { kind: "sha", state: "missing", label: "not found", phrase: null, checks: views, claim: `Not found: ${reason}.` };
  }
  const offHost = bytes.filter((check) => check.state === "absent");
  const rehashed = bytes.filter((check) => check.state === "equal");
  const tail = `${rehashed.length ? ` Re-hashed now and equal: ${rehashed.map((check) => check.what).join(", ")}.` : ""}${offHost.length ? ` Not on this host, so not re-hashed: ${offHost.map((check) => check.what).join(", ")}; the recorded shas are compared.` : ""}`;
  return {
    kind: "sha", state: "verified", label: "sha match", phrase: null, checks: views,
    claim: `${links.map((check) => `${check.what}: ${shortSha(check.left.sha256)}`).join("; ")}.${tail}`,
  };
}

export function filmRecordLink(claim: string): FilmThreadLink {
  return { kind: "record", state: "named", label: "named by record", claim, checks: [], phrase: null };
}

export function filmMissingLink(claim: string, kind: FilmThreadLinkKind = "sha"): FilmThreadLink {
  return { kind, state: "missing", label: "not found", claim: `Not found: ${claim}`, checks: [], phrase: null };
}

export function filmPhraseLink(phrase: string | null, how: "exact" | "caseless" | null, where: string, missing: string): FilmThreadLink {
  if (!phrase || !how) return { kind: "phrase", state: "missing", label: "not found", claim: `Not found: ${missing}`, checks: [], phrase: null };
  return {
    kind: "phrase", state: "verified",
    label: how === "exact" ? "exact phrase" : "same words, other case",
    claim: how === "exact" ? `The words occur verbatim in ${where}.` : `The same words occur in ${where} with only letter case changed.`,
    checks: [], phrase,
  };
}

/* ---------------------------------------------------------------- nodes -- */

export type FilmThreadNodeKind = "frame" | "clip" | "landing" | "still" | "input" | "instruction" | "plan-row" | "section" | "design" | "words" | "origin";
export type FilmThreadProvenance = "project" | "receipt" | "plan" | "code";

export interface FilmThreadMedia {
  readonly kind: "image" | "video";
  readonly url: string;
  readonly width: number | null;
  readonly height: number | null;
}

export interface FilmThreadFact {
  readonly label: string;
  readonly value: string;
}

export interface FilmThreadText {
  readonly text: string;
  readonly spans: readonly FilmSpan[];
  /** Every source a span names, for the legend. */
  readonly sources: readonly { readonly id: string; readonly label: string; readonly order: number; readonly fallback: boolean }[];
}

/**
 * A run of the thread's words held in a record and in no record upstream of
 * it, quoted in THAT RECORD'S OWN letters: "exact" when some text on the
 * thread holds it verbatim, "caseless" when the thread's words are the same
 * words with only letter case changed (a composer capitalising a sentence
 * start), which is weaker and is labelled so.
 */
export interface FilmThreadFirst {
  readonly text: string;
  readonly match: "exact" | "caseless";
}

export interface FilmThreadNode {
  readonly id: string;
  readonly parent: string | null;
  readonly depth: number;
  readonly kind: FilmThreadNodeKind;
  readonly title: string;
  readonly detail: string | null;
  readonly provenance: FilmThreadProvenance;
  /** How this hop links to the one it hangs from. */
  readonly link: FilmThreadLink;
  readonly media: FilmThreadMedia | null;
  readonly facts: readonly FilmThreadFact[];
  readonly text: FilmThreadText | null;
  /** Runs of this thread's words that first appear here (a planning record or the artist's words), in this record's letters. */
  readonly firsts: readonly FilmThreadFirst[];
}

export interface FilmThreadView {
  readonly projectId: string;
  readonly shotId: string;
  readonly index: number;
  readonly label: string;
  readonly t: number | null;
  readonly cut: { readonly start: number; readonly end: number; readonly placedBy: string } | null;
  readonly clip: { readonly url: string; readonly fps: number } | null;
  readonly nodes: readonly FilmThreadNode[];
  readonly counts: { readonly hops: number; readonly verified: number; readonly named: number; readonly broken: number; readonly missing: number };
  readonly notes: readonly string[];
}

/* ------------------------------------------------------------- evidence -- */

export interface FilmThreadBoundEvidence {
  /** The declared slot the words were bound to ("prompt"). */
  readonly slot: string;
  /** The words the executed graph carried at that slot's path. */
  readonly executed: string | null;
  readonly executedSha256: string | null;
  /** The declared binding's own text, hashed. */
  readonly declaredSha256: string | null;
  /** A sha the Run recorded for its words when it was admitted (the still's exactInstructionSha256, the clip's promptAuthorship). */
  readonly recorded: FilmThreadWitness | null;
  /** The shot record's field now, hashed (a note: the words may have been edited since). */
  readonly shotNow: FilmThreadWitness | null;
}

export interface FilmThreadRunEvidence {
  readonly runId: string;
  readonly available: boolean;
  readonly reason: string | null;
  readonly packageId: string | null;
  readonly finishedAt: string | null;
  readonly seed: number | null;
  readonly output: {
    readonly sha256: string | null;
    readonly url: string | null;
    readonly width: number | null;
    readonly height: number | null;
    /** The output file on this host, re-hashed now (null: not on this host). */
    readonly rehash: string | null;
  };
  /** The receipt's input artifacts, in ordinal order. */
  readonly inputs: readonly { readonly ordinal: number | null; readonly role: string | null; readonly sha256: string | null }[];
  readonly bound: FilmThreadBoundEvidence | null;
}

export interface FilmThreadPanelEvidence {
  readonly id: string;
  readonly order: number | null;
  readonly sketchPromptSha256: string | null;
  readonly composedSha256: string | null;
  readonly planArtifactId: string | null;
  readonly slot: number | null;
}

export interface FilmThreadStillEvidence {
  /** The Run the record names for this still (the shot's keyframeRunId, an input's origin runId). */
  readonly namedRunId: string | null;
  readonly run: FilmThreadRunEvidence | null;
  /** How the Run was reached: the record's id, or a search of the project's Runs for the sha. */
  readonly foundBy: "record" | "hash" | null;
  readonly shot: { readonly id: string; readonly index: number; readonly number?: number; readonly label: string } | null;
  /** Its images: the shot's accepted still direction's when this still is that shot's current still, else its own receipt's inputs. */
  readonly inputs: readonly FilmThreadInputEvidence[];
  /** Where `inputs` were read from: the accepted still direction, or (this is not the shot's current still) the Run's own receipt. */
  readonly inputsFrom: "direction" | "receipt";
  /** When read from the receipt: the still the shot's accepted direction belongs to now (the Run the shot names), if it has one. */
  readonly directionRun: { readonly runId: string; readonly finishedAt: string | null } | null;
  /** For a drawing: the panel whose art it is. */
  readonly panel: FilmThreadPanelEvidence | null;
}

export interface FilmThreadInputEvidence {
  readonly ordinal: number;
  readonly role: string | null;
  readonly originKind: string | null;
  readonly label: string;
  /** What the accepted still direction bound for this image (null when it records none, or `readFrom` is the receipt). */
  readonly directionSha256: string | null;
  /** "direction": the accepted still direction names this image; "receipt": no direction is this still's, so the image is its receipt input, by sha. */
  readonly readFrom: "direction" | "receipt";
  /** The producer of those bytes: a drawing's Run, the opening still an edit was made from. */
  readonly producer: FilmThreadStillEvidence | null;
  /** When the producer is a still already on this thread (the clip's own opening), its node id. */
  readonly sameAs: string | null;
}

export interface FilmThreadArtifactEvidence {
  /** `kind:key` as a pass records it ("plan.shots:8", "design.place:the-water-courtyard"). */
  readonly ref: string;
  readonly label: string;
  readonly artifactId: string | null;
  readonly version: number | null;
  readonly status: string | null;
  readonly contentSha256: string | null;
  /** The row's content re-hashed now (planningSha). */
  readonly contentShaNow: string | null;
  /** The sha the downstream record names it by, and who. */
  readonly namedBy: FilmThreadWitness | null;
  readonly passVersion: string | null;
  readonly roomPassId: string | null;
  readonly createdAt: string | null;
  readonly decidedBy: string | null;
  /** The span sources this record contributes (their ids). */
  readonly sourceIds: readonly string[];
}

export interface FilmThreadPlanEvidence {
  /** The shot's own storyboard panel (by the shot's record). */
  readonly panel: FilmThreadPanelEvidence | null;
  readonly row: FilmThreadArtifactEvidence | null;
  readonly slot: number | null;
  /** sha256 of the plan row's composed words for this slot. */
  readonly composed: { readonly still: string | null; readonly sketch: string | null; readonly motion: string | null } | null;
  /** The row's own words for this slot (what the shots pass wrote). */
  readonly rowTexts: readonly string[];
  readonly section: FilmThreadArtifactEvidence | null;
  readonly sectionName: string | null;
  readonly sectionTexts: readonly string[];
  readonly upstream: readonly FilmThreadArtifactEvidence[];
}

export interface FilmThreadWordsEvidence {
  /** The artist's words (treatment and brief) as a pass digests them, hashed now. */
  readonly shaNow: string | null;
  /** The source.words sha a pass recorded, and which. */
  readonly recorded: FilmThreadWitness | null;
  /** The `kind:key` of the planning record that recorded it (the words hang under it). */
  readonly recordedBy: string | null;
  readonly paragraphs: readonly { readonly id: string; readonly label: string; readonly text: string }[];
}

export interface FilmThreadEvidence {
  readonly projectId: string;
  readonly shot: { readonly id: string; readonly index: number; readonly number?: number; readonly label: string; readonly fps: number };
  readonly cut: { readonly start: number; readonly end: number; readonly placedBy: string } | null;
  readonly t: number | null;
  readonly clip: {
    readonly url: string | null;
    readonly namedRunId: string | null;
    /** The shot's clip file re-hashed now (null: not on this host). */
    readonly rehash: string | null;
    readonly run: FilmThreadRunEvidence | null;
    /** The receipt's input the executed graph loaded as its start frame. */
    readonly startSha256: FilmThreadWitness | null;
    readonly bridge: boolean;
  } | null;
  readonly bridge: {
    /** The end frame the executed graph loaded, hashed now or when the arrival map measured it. */
    readonly endFrame: FilmThreadWitness;
    readonly landing: FilmThreadStillEvidence | null;
  } | null;
  readonly still: FilmThreadStillEvidence | null;
  readonly plan: FilmThreadPlanEvidence;
  readonly sources: readonly FilmSpanSource[];
  readonly words: FilmThreadWordsEvidence;
}

/* ------------------------------------------------------------ composing -- */

function clock(seconds: number): string {
  const whole = Math.max(0, seconds);
  const minutes = Math.floor(whole / 60);
  return `${minutes}:${(whole - minutes * 60).toFixed(1).padStart(4, "0")}`;
}

interface Builder {
  readonly nodes: FilmThreadNode[];
  add(node: Omit<FilmThreadNode, "depth" | "firsts"> & { firsts?: readonly FilmThreadFirst[] }): string;
}

function builder(): Builder {
  const nodes: FilmThreadNode[] = [];
  const depth = new Map<string, number>();
  return {
    nodes,
    add(node) {
      const d = node.parent ? (depth.get(node.parent) ?? 0) + 1 : 0;
      depth.set(node.id, d);
      nodes.push({ ...node, depth: d, firsts: node.firsts ?? [] });
      return node.id;
    },
  };
}

function textView(text: string, sources: readonly FilmSpanSource[]): FilmThreadText {
  const spans = filmAttributeSpans(text, sources);
  const named = new Set(spans.flatMap((span) => span.sources));
  return {
    text,
    spans,
    sources: sources.filter((source) => named.has(source.id)).map((source) => ({ id: source.id, label: source.label, order: source.order, fallback: Boolean(source.fallback) })),
  };
}

function runFacts(run: FilmThreadRunEvidence | null): FilmThreadFact[] {
  if (!run) return [];
  const facts: FilmThreadFact[] = [{ label: "Run", value: run.runId }];
  if (run.packageId) facts.push({ label: "package (receipt)", value: run.packageId });
  if (run.seed !== null) facts.push({ label: "seed (executed graph)", value: String(run.seed) });
  if (run.output.sha256) facts.push({ label: "output sha256", value: run.output.sha256 });
  if (run.finishedAt) facts.push({ label: "finished", value: run.finishedAt });
  return facts;
}

function media(run: FilmThreadRunEvidence | null): FilmThreadMedia | null {
  return run?.output.url ? { kind: "image", url: run.output.url, width: run.output.width, height: run.output.height } : null;
}

function bytesCheck(run: FilmThreadRunEvidence, what: string): FilmThreadCheck {
  return { role: "bytes", what, left: { sha256: run.output.sha256, from: "the receipt's output" }, right: { sha256: run.output.rehash, from: "the file on this host, re-hashed now" } };
}

/** The records a text's spans are looked for in: every source strictly upstream of `below`. */
function upstreamOf(sources: readonly FilmSpanSource[], below: number, withFallback: boolean): FilmSpanSource[] {
  return sources.filter((source) => (source.fallback ? withFallback : source.order < below));
}

export const FILM_THREAD_ORDER = Object.freeze({
  words: 0,
  songNotes: 1,
  look: 2,
  style: 3,
  presence: 4,
  place: 5,
  props: 6,
  sections: 7,
  shots: 8,
  bound: 9,
  code: 99,
} as const);

/** The instruction a Run was bound with, as a node with its spans: linked to the Run by its own recorded shas. */
function instructionNode(b: Builder, parent: string, id: string, title: string, run: FilmThreadRunEvidence | null, sources: readonly FilmSpanSource[], field: string): string | null {
  if (!run) return null;
  const bound = run.bound;
  if (!bound || bound.executed === null) {
    b.add({ id, parent, kind: "instruction", title, detail: null, provenance: "receipt", media: null, facts: [], text: null, link: filmMissingLink(`the Run's receipt declares no "prompt" slot whose words the executed graph carried.`) });
    return id;
  }
  const checks: FilmThreadCheck[] = [
    { role: "link", what: "the words the executed graph carried are the declared binding's", left: { sha256: bound.executedSha256, from: "the executed graph's words" }, right: { sha256: bound.declaredSha256, from: "the declared binding" } },
  ];
  if (bound.recorded) checks.push({ role: "link", what: "and the sha the Run recorded for its words at admission", left: { sha256: bound.executedSha256, from: "the executed graph's words" }, right: bound.recorded });
  if (bound.shotNow) checks.push({ role: "note", what: `the shot's ${field} now`, left: { sha256: bound.executedSha256, from: "the bound words" }, right: bound.shotNow });
  b.add({
    id, parent, kind: "instruction", title, provenance: "receipt",
    detail: `Bound to the "${bound.slot}" slot. Each span is found word for word in the records upstream (or with only letter case changed, and labelled so); a span found nowhere says so.`,
    media: null, facts: [], text: textView(bound.executed, upstreamOf(sources, FILM_THREAD_ORDER.bound, true)), link: filmShaLink(checks),
  });
  return id;
}

/** The images a Run was given, each hung under `parent` with the Run that made its bytes, that Run's words and its own images. */
function inputNodes(b: Builder, parent: string, run: FilmThreadRunEvidence, inputs: readonly FilmThreadInputEvidence[], sources: readonly FilmSpanSource[], depthLeft: number): void {
  inputs.forEach((input) => {
    const inputId = `${parent}:in${input.ordinal}`;
    const receiptInput = run.inputs.find((entry) => entry.ordinal === input.ordinal) ?? (run.inputs.length === 1 ? run.inputs[0] : null);
    const producer = input.producer;
    /* A still that is not its shot's current one has no direction of its own: its image is its receipt input, linked to the Run that output those bytes. */
    const checks: FilmThreadCheck[] = input.readFrom === "receipt" ? [] : [
      { role: "link", what: `the Run's input ${input.ordinal} is the image its direction bound`, left: { sha256: receiptInput?.sha256 ?? null, from: "the Run's receipt input" }, right: { sha256: input.directionSha256, from: "the accepted still direction" } },
    ];
    if (producer?.run) {
      checks.push({ role: "link", what: `and the output of ${producer.shot ? `shot ${producer.shot.number ?? producer.shot.index + 1}'s ` : ""}Run ${producer.run.runId.slice(0, 8)}`, left: { sha256: receiptInput?.sha256 ?? null, from: "the Run's receipt input" }, right: { sha256: producer.run.output.sha256, from: "the producing Run's receipt output" } });
      if (!input.sameAs) checks.push(bytesCheck(producer.run, "the image on this host"));
    }
    const link = producer?.run
      ? filmShaLink(checks)
      : filmShaLink([], producer?.namedRunId ? `Run ${producer.namedRunId}, which the record names, has no readable receipt, so its output cannot be compared` : "no Run of this project output these bytes (its Runs were searched by sha)");
    const role = input.readFrom === "receipt"
      ? { label: "read from", value: `the Run's receipt input ${input.ordinal} (by sha); no accepted still direction is this still's` }
      : { label: "role", value: `${input.role ?? "image"} (${input.originKind ?? "origin unrecorded"})` };
    if (input.sameAs) {
      b.add({ id: inputId, parent, kind: "input", title: input.label, detail: "The same bytes as the still on this thread where its own making is followed.", provenance: "receipt", media: null, facts: [role], text: null, link });
      return;
    }
    const facts = [role, ...runFacts(producer?.run ?? null)];
    if (producer?.shot) facts.unshift({ label: "shot", value: `${producer.shot.number ?? producer.shot.index + 1} · ${producer.shot.label}` });
    if (producer?.foundBy === "hash" && producer.run) facts.unshift({ label: "found by hash", value: producer.namedRunId && producer.namedRunId !== producer.run.runId ? `the record names Run ${producer.namedRunId}; these bytes are Run ${producer.run.runId}'s output` : "the Run whose receipt output is these bytes" });
    if (producer?.panel) facts.push({ label: "storyboard panel", value: `${producer.panel.id}${producer.panel.order !== null ? ` (board order ${producer.panel.order + 1})` : ""}` });
    b.add({ id: inputId, parent, kind: "input", title: input.label, detail: producer?.run && !producer.run.available ? producer.run.reason : null, provenance: "receipt", media: media(producer?.run ?? null), facts, text: null, link });
    if (!producer?.run) return;
    instructionNode(b, inputId, `${inputId}:words`, producer.panel ? "The panel's words (bound to the drawing)" : "The words this image was bound with", producer.run, sources, producer.panel ? "panel words" : "still direction");
    if (depthLeft > 0 && producer.inputs.length) inputNodes(b, inputId, producer.run, producer.inputs, sources, depthLeft - 1);
  });
}

/** A still and everything it was made from, hung under `parent`. */
function stillNodes(b: Builder, parent: string, id: string, still: FilmThreadStillEvidence, link: FilmThreadLink, title: string, sources: readonly FilmSpanSource[], depthLeft: number): void {
  const run = still.run;
  const facts = runFacts(run);
  if (still.foundBy === "hash" && run) facts.unshift({ label: "found by hash", value: still.namedRunId && still.namedRunId !== run.runId ? `the shot names Run ${still.namedRunId}; the clip consumed Run ${run.runId}'s output` : "the Run whose receipt output is the clip's start frame" });
  if (still.shot) facts.unshift({ label: "shot", value: `${still.shot.number ?? still.shot.index + 1} · ${still.shot.label}` });
  if (run && still.inputsFrom === "receipt" && still.inputs.length) {
    const other = still.directionRun;
    const later = other?.finishedAt && run.finishedAt && Date.parse(other.finishedAt) > Date.parse(run.finishedAt);
    facts.push({
      label: "its images",
      value: other
        ? `read from this Run's receipt: the shot's accepted still direction belongs to Run ${other.runId}, the still the shot names now${later ? ` (finished ${other.finishedAt}, after this one)` : ""}, not to this one`
        : "read from this Run's receipt: no accepted still direction is this still's",
    });
  }
  b.add({ id, parent, kind: title === "The landing edit" ? "landing" : "still", title, detail: run && !run.available ? run.reason : null, provenance: "receipt", media: media(run), facts, text: null, link });
  if (!run) return;
  instructionNode(b, id, `${id}:words`, "The words this still was bound with", run, sources, "still direction");
  if (depthLeft > 0) inputNodes(b, id, run, still.inputs, sources, depthLeft - 1);
}

function artifactFacts(artifact: FilmThreadArtifactEvidence): FilmThreadFact[] {
  const facts: FilmThreadFact[] = [{ label: "record", value: `${artifact.ref} v${artifact.version ?? "?"} (${artifact.status ?? "status unknown"})` }];
  if (artifact.contentSha256) facts.push({ label: "content sha256", value: artifact.contentSha256 });
  if (artifact.passVersion) facts.push({ label: "pass", value: artifact.passVersion });
  if (artifact.roomPassId) facts.push({ label: "room pass", value: artifact.roomPassId });
  if (artifact.createdAt) facts.push({ label: "written", value: artifact.createdAt });
  if (artifact.decidedBy) facts.push({ label: "accepted via", value: `the ${artifact.decidedBy} route (a route, not a person)` });
  return facts;
}

function artifactLink(artifact: FilmThreadArtifactEvidence): FilmThreadLink {
  if (!artifact.artifactId) return filmMissingLink(`no planning record of ${artifact.ref} has the content sha the pass below recorded.`);
  return filmShaLink([
    { role: "link", what: `the pass below read ${artifact.ref} by content sha`, left: artifact.namedBy ?? { sha256: null, from: "the downstream record" }, right: { sha256: artifact.contentSha256, from: "this record's content_sha" } },
    { role: "bytes", what: "the row's content", left: { sha256: artifact.contentSha256, from: "the recorded content_sha" }, right: { sha256: artifact.contentShaNow, from: "the content, re-hashed now" } },
  ]);
}

/**
 * Where a record holds `phrase`, in the record's own letters: verbatim
 * ("exact"), else with only letter case changed ("caseless"), else nowhere.
 */
export function filmRecordWords(texts: readonly string[], phrase: string): FilmThreadFirst | null {
  for (const text of texts) if (findFilmPhrase(text, phrase, "exact") >= 0) return { text: phrase, match: "exact" };
  for (const text of texts) {
    const at = findFilmPhrase(text, phrase, "caseless");
    const own = at >= 0 ? text.slice(at, at + phrase.length) : "";
    if (at >= 0 && own.toLowerCase() === phrase.toLowerCase()) return { text: own, match: "caseless" };
  }
  return null;
}

/**
 * Every span's origin among the given node texts, grouped by source: what
 * first appears where, quoted as the ORIGIN RECORD holds it and labelled with
 * how the thread's words match it (exact wherever any text on the thread holds
 * the record's words verbatim).
 */
function firstsBySource(nodes: readonly FilmThreadNode[], sources: readonly FilmSpanSource[]): Map<string, FilmThreadFirst[]> {
  const texts = new Map(sources.map((source) => [source.id, source.texts]));
  const out = new Map<string, FilmThreadFirst[]>();
  for (const node of nodes) {
    for (const span of node.text?.spans ?? []) {
      if (!span.origin || span.match === "none") continue;
      const tokens = filmSpanTokens(span.text);
      if (tokens.length === 0) continue;
      /* The run that was matched: its first word to its last, without the characters between spans. */
      const held = filmRecordWords(texts.get(span.origin) ?? [], span.text.slice(tokens[0].start, tokens[tokens.length - 1].end));
      if (!held) continue;
      const list = out.get(span.origin) ?? [];
      const at = list.findIndex((entry) => entry.text === held.text);
      if (at < 0) list.push(held);
      else if (held.match === "exact") list[at] = held;
      out.set(span.origin, list);
    }
  }
  return out;
}

/** The storyboard panel whose drawing an input node (by id) carries, if any. */
function evidenceInputPanel(evidence: FilmThreadEvidence, nodeId: string): string | null {
  const walk = (prefix: string, still: FilmThreadStillEvidence | null): string | null => {
    for (const input of still?.inputs ?? []) {
      const id = `${prefix}:in${input.ordinal}`;
      if (id === nodeId) return input.producer?.panel?.id ?? null;
      const nested = walk(id, input.producer);
      if (nested) return nested;
    }
    return null;
  };
  return walk("still", evidence.still) ?? walk("landing", evidence.bridge?.landing ?? null);
}

export function composeFilmThread(evidence: FilmThreadEvidence): FilmThreadView {
  const b = builder();
  const { shot, sources } = evidence;
  const notes: string[] = [
    "Selection is per shot: the thread follows the whole shot the frame belongs to, not which words drew which region of the frame.",
    "A span's credit is where its words occur word for word: the nearest record upstream that holds them. It does not say which record a composer read them from (nothing records that), nor whoever had the idea.",
  ];

  /* The frame, placed by the film's cut list. */
  const frame = b.add({
    id: "frame", parent: null, kind: "frame",
    title: `Shot ${shot.number ?? shot.index + 1} · ${shot.label}`,
    detail: evidence.t !== null && evidence.cut ? `At ${clock(evidence.t)} of the film, ${(evidence.t - evidence.cut.start).toFixed(2)} s into the shot.` : null,
    provenance: "project",
    link: evidence.cut ? filmRecordLink(`The film's cut list places this shot at ${clock(evidence.cut.start)}-${clock(evidence.cut.end)} (by ${evidence.cut.placedBy}).`) : filmMissingLink("this shot is not on the film's cut list.", "record"),
    media: evidence.clip?.url ? { kind: "video", url: evidence.clip.url, width: null, height: null } : null,
    facts: [], text: null,
  });

  /* The clip and its Run. */
  const clip = evidence.clip;
  let clipId: string | null = null;
  if (!clip) {
    b.add({ id: "clip", parent: frame, kind: "clip", title: "The clip", detail: null, provenance: "receipt", media: null, facts: [], text: null, link: filmMissingLink("the shot has no clip.") });
  } else if (!clip.run) {
    clipId = b.add({ id: "clip", parent: frame, kind: "clip", title: "The clip", detail: null, provenance: "receipt", media: null, facts: clip.namedRunId ? [{ label: "Run (named by the shot)", value: clip.namedRunId }] : [], text: null, link: filmMissingLink(clip.namedRunId ? `Run ${clip.namedRunId} has no readable receipt on this host.` : "the shot names no Run for its clip, so there is no receipt to follow.") });
  } else {
    clipId = b.add({
      id: "clip", parent: frame, kind: "clip", title: clip.bridge ? "The clip (a bridge)" : "The clip", detail: clip.run.available ? null : clip.run.reason, provenance: "receipt", media: null, facts: runFacts(clip.run), text: null,
      link: clip.rehash
        ? filmShaLink([{ role: "link", what: "the shot's clip file is the bytes the Run's receipt names", left: { sha256: clip.run.output.sha256, from: "the receipt's output" }, right: { sha256: clip.rehash, from: "the shot's clip file, re-hashed now" } }])
        : filmRecordLink(`The shot names Run ${clip.run.runId} for its clip. The clip file is not on this host, so its bytes cannot be re-hashed against the receipt's output.`),
    });
    instructionNode(b, clipId, "clip:words", "The motion words the clip was bound with", clip.run, sources, "motion prompt");
  }

  /* A bridge's landing edit: the end frame its graph loaded, by sha, is the landing still's output. */
  if (clipId && clip?.bridge) {
    const landing = evidence.bridge?.landing ?? null;
    if (!evidence.bridge || !landing) {
      b.add({ id: "landing", parent: clipId, kind: "landing", title: "The landing edit", detail: null, provenance: "receipt", media: null, facts: [], text: null, link: filmMissingLink("the bridge's landing shot or its still could not be read.") });
    } else {
      const link = landing.run
        ? filmShaLink([
          { role: "link", what: "the end frame the executed graph loaded is the landing still's output", left: evidence.bridge.endFrame, right: { sha256: landing.run.output.sha256, from: "the landing still Run's receipt output" } },
          bytesCheck(landing.run, "the landing still on this host"),
        ], evidence.bridge.endFrame.sha256 ? undefined : `${evidence.bridge.endFrame.from}`)
        : filmMissingLink(landing.namedRunId ? `Run ${landing.namedRunId} has no readable receipt.` : "the landing shot names no still Run.");
      stillNodes(b, clipId, "landing", landing, link, "The landing edit", sources, 2);
    }
  }

  /* The still whose bytes the clip consumed. */
  if (clipId && clip) {
    const still = evidence.still;
    if (!still) {
      b.add({ id: "still", parent: clipId, kind: "still", title: "The still", detail: null, provenance: "receipt", media: null, facts: [], text: null, link: filmMissingLink("the shot names no still Run.") });
    } else {
      const link = still.run
        ? filmShaLink([
          { role: "link", what: "the clip's start frame is the still Run's output", left: clip.startSha256 ?? { sha256: null, from: "the clip's receipt input" }, right: { sha256: still.run.output.sha256, from: "the still Run's receipt output" } },
          bytesCheck(still.run, "the still on this host"),
        ])
        : filmMissingLink(still.namedRunId ? `Run ${still.namedRunId} has no readable receipt, and no Run of this project output the clip's start frame.` : "no Run of this project output the clip's start frame.");
      stillNodes(b, clipId, "still", still, link, "The still", sources, 4);
    }
  }

  /* The plan: the shot's panel names its plan row, and the row's words hash to the panel's. */
  const plan = evidence.plan;
  /* The plan hangs from the panel's own words where its drawing is on the thread (the panel names the plan row), else from the still's words. */
  const panelWords = plan.panel ? b.nodes.find((node) => node.kind === "instruction" && node.parent !== null && evidenceInputPanel(evidence, node.parent) === plan.panel!.id) ?? null : null;
  const stillWords = b.nodes.find((node) => node.id === "still:words") ?? null;
  const planParent = panelWords?.id ?? stillWords?.id ?? clipId ?? frame;
  let rowId: string | null = null;
  if (!plan.panel) {
    rowId = b.add({ id: "plan-row", parent: planParent, kind: "plan-row", title: "The shot plan row", detail: null, provenance: "plan", media: null, facts: [], text: null, link: filmMissingLink("the shot names no storyboard panel, so no plan row can be followed.") });
  } else if (!plan.row || !plan.row.artifactId) {
    rowId = b.add({ id: "plan-row", parent: planParent, kind: "plan-row", title: "The shot plan row", detail: null, provenance: "plan", media: null, facts: [{ label: "panel", value: plan.panel.id }], text: null, link: filmMissingLink(plan.panel.planArtifactId ? `planning record ${plan.panel.planArtifactId}, which the panel names, is not on this host.` : "the shot's panel was not planned by the Director (it names no plan row).") });
  } else {
    const row = plan.row;
    const checks: FilmThreadCheck[] = [
      { role: "link", what: `the panel's composed sha is the sha of the plan row's words for slot ${plan.slot}`, left: { sha256: plan.panel.composedSha256, from: "the panel's plan.composedSha256" }, right: { sha256: plan.composed?.sketch ?? null, from: "the plan row's composed words, hashed now" } },
      { role: "bytes", what: "the row's content", left: { sha256: row.contentSha256, from: "the recorded content_sha" }, right: { sha256: row.contentShaNow, from: "the content, re-hashed now" } },
      { role: "note", what: "the panel's words as they are now", left: { sha256: plan.panel.composedSha256, from: "the panel's plan.composedSha256" }, right: { sha256: plan.panel.sketchPromptSha256, from: "the panel's words, hashed now" } },
    ];
    const bound = evidence.still?.run?.bound?.executedSha256 ?? null;
    if (bound) checks.push({ role: "note", what: "the still was bound with the plan row's composed still words", left: { sha256: bound, from: "the still's bound words" }, right: { sha256: plan.composed?.still ?? null, from: "the plan row's composed still words" } });
    const motion = evidence.clip?.run?.bound?.executedSha256 ?? null;
    if (motion) checks.push({ role: "note", what: "the clip was bound with the plan row's composed motion words", left: { sha256: motion, from: "the clip's bound words" }, right: { sha256: plan.composed?.motion ?? null, from: "the plan row's composed motion words" } });
    const rowSources = upstreamOf(sources, FILM_THREAD_ORDER.shots, false);
    rowId = b.add({
      id: "plan-row", parent: planParent, kind: "plan-row", title: `The shot plan row · ${row.label}`,
      detail: "What the shots pass wrote for this slot. Its spans are found in the records the pass read.",
      provenance: "plan", media: null, facts: artifactFacts(row), link: filmShaLink(checks),
      text: plan.rowTexts.length ? textView(plan.rowTexts.join(" "), rowSources) : null,
    });
  }

  /* The section plan the row read, by content sha. */
  let sectionId: string | null = null;
  if (plan.section && rowId) {
    sectionId = b.add({
      id: "section", parent: rowId, kind: "section", title: `The section plan${plan.sectionName ? ` · ${plan.sectionName}` : ""}`, detail: null,
      provenance: "plan", media: null, facts: artifactFacts(plan.section), link: artifactLink(plan.section),
      text: plan.sectionTexts.length ? textView(plan.sectionTexts.join(" "), upstreamOf(sources, FILM_THREAD_ORDER.sections, false)) : null,
    });
  } else if (rowId && plan.row?.artifactId) {
    sectionId = b.add({ id: "section", parent: rowId, kind: "section", title: "The section plan", detail: null, provenance: "plan", media: null, facts: [], text: null, link: filmMissingLink("the plan row records no section plan it read.") });
  }

  /* The designs and the look the plans read, each by content sha. */
  const upstreamParent = sectionId ?? rowId ?? frame;
  for (const artifact of plan.upstream) {
    b.add({ id: `plan:${artifact.ref}`, parent: upstreamParent, kind: "design", title: artifact.label, detail: null, provenance: "plan", media: null, facts: artifactFacts(artifact), text: null, link: artifactLink(artifact) });
  }

  /* The artist's words: the digest a pass recorded is the one stored now, and where the idea first appears. */
  const words = evidence.words;
  const wordsParent = words.recordedBy ? `plan:${words.recordedBy}` : upstreamParent;
  const wordsId = b.add({
    id: "words", parent: b.nodes.some((node) => node.id === wordsParent) ? wordsParent : upstreamParent, kind: "words", title: "Your words (treatment and brief)", provenance: "project", media: null, text: null,
    detail: "The project's stored treatment and brief, as the planning passes digest them.",
    facts: [{ label: "paragraphs", value: String(words.paragraphs.length) }],
    link: filmShaLink([{ role: "link", what: "the words a pass read are the words stored now", left: words.recorded ?? { sha256: null, from: "a planning pass's source.words" }, right: { sha256: words.shaNow, from: "the stored treatment and brief, digested now" } }], words.recorded ? undefined : "no planning pass on this thread recorded the artist's words"),
  });
  const ideaTexts = b.nodes.filter((node) => node.kind === "instruction" || node.kind === "plan-row" || node.kind === "section").map((node) => node.text?.text ?? "").filter((text) => text.length > 0);
  let best: { paragraph: FilmThreadWordsEvidence["paragraphs"][number]; phrase: ReturnType<typeof filmLongestSharedPhrase> } | null = null;
  for (const paragraph of words.paragraphs) {
    const phrase = filmLongestSharedPhrase(ideaTexts, paragraph.text);
    if (phrase && (!best?.phrase || phrase.words > best.phrase.words || (phrase.how === "exact" && best.phrase.how === "caseless" && phrase.words === best.phrase.words))) best = { paragraph, phrase };
  }
  b.add({
    id: "origin", parent: wordsId, kind: "origin", title: best ? `Where the words first appear · ${best.paragraph.label}` : "Where the idea first appears in your words",
    detail: best ? null : "No run of three or more words from this shot's instructions or its plan occurs in your treatment or brief. The thread's words first appear in the planning records above; a reworded idea is not found by a phrase, and nothing here guesses at one.",
    provenance: "project", media: null, facts: [],
    text: best ? { text: best.paragraph.text, spans: [], sources: [] } : null,
    link: filmPhraseLink(best?.phrase?.phrase ?? null, best?.phrase?.how ?? null, best?.paragraph.label ?? "", "no phrase of this shot's thread occurs in your words."),
  });

  /* What first appears where: each planning record and the words carry the phrases that originate there. */
  const firsts = firstsBySource(b.nodes, sources);
  const nodes = b.nodes.map((node) => {
    if (node.kind !== "design" && node.kind !== "section" && node.kind !== "plan-row" && node.kind !== "words") return node;
    const artifact = [...plan.upstream, plan.section, plan.row].find((entry) => entry && `plan:${entry.ref}` === node.id)
      ?? (node.kind === "section" ? plan.section : node.kind === "plan-row" ? plan.row : null);
    const ids = node.kind === "words" ? words.paragraphs.map((paragraph) => paragraph.id) : artifact?.sourceIds ?? [];
    const phrases = ids.flatMap((id) => firsts.get(id) ?? []);
    return phrases.length ? { ...node, firsts: phrases } : node;
  });

  /*
   * Depth-first, each hop right under the one it hangs from, in the order it
   * was followed; among siblings, the one the plan hangs from goes last, so the
   * plan (which ends at the artist's words) never comes between a still and the
   * images it was given.
   */
  const children = new Map<string | null, FilmThreadNode[]>();
  for (const node of nodes) children.set(node.parent, [...(children.get(node.parent) ?? []), node]);
  const parentOf = new Map(nodes.map((node) => [node.id, node.parent]));
  const holdsPlan = new Set<string>();
  for (let at: string | null = rowId; at !== null; at = parentOf.get(at) ?? null) holdsPlan.add(at);
  const ordered: FilmThreadNode[] = [];
  const visit = (parent: string | null) => {
    const kids = children.get(parent) ?? [];
    for (const node of [...kids.filter((kid) => !holdsPlan.has(kid.id)), ...kids.filter((kid) => holdsPlan.has(kid.id))]) { ordered.push(node); visit(node.id); }
  };
  visit(null);
  const hops = ordered.length;
  const count = (state: FilmThreadLinkState) => ordered.filter((node) => node.link.state === state).length;
  return {
    projectId: evidence.projectId,
    shotId: shot.id,
    index: shot.index,
    label: shot.label,
    t: evidence.t,
    cut: evidence.cut,
    clip: evidence.clip?.url ? { url: evidence.clip.url, fps: shot.fps } : null,
    nodes: ordered,
    counts: { hops, verified: count("verified"), named: count("named"), broken: count("broken"), missing: count("missing") },
    notes,
  };
}

/* ------------------------------------------------------------- selftest -- */

const hex = (seed: string) => seed.repeat(64).slice(0, 64);

function fixtureRun(runId: string, output: string, inputs: string[], words: string, options: { rehash?: string | null; recorded?: string | null; url?: string } = {}): FilmThreadRunEvidence {
  return {
    runId, available: true, reason: null, packageId: "fixture", finishedAt: null, seed: 1,
    output: { sha256: output, url: options.url ?? `/fixture/${runId}.png`, width: 16, height: 9, rehash: options.rehash === undefined ? output : options.rehash },
    inputs: inputs.map((sha, ordinal) => ({ ordinal, role: "source", sha256: sha })),
    bound: { slot: "prompt", executed: words, executedSha256: hex("b"), declaredSha256: hex("b"), recorded: options.recorded === null ? null : { sha256: options.recorded ?? hex("b"), from: "the Run's admission" }, shotNow: null },
  };
}

/** A synthetic chain (clip -> still -> drawing -> plan row -> section -> place -> words) whose shas all agree, and the words it is built from. */
export function filmThreadFixture(): FilmThreadEvidence {
  const drawing: FilmThreadStillEvidence = {
    namedRunId: "sketch", run: fixtureRun("sketch", hex("d"), [], "A long glass nave at midday, its walls built of leaded stained glass panels."), foundBy: "record", shot: null, inputs: [], inputsFrom: "receipt", directionRun: null,
    panel: { id: "panel", order: 0, sketchPromptSha256: hex("5"), composedSha256: hex("5"), planArtifactId: "row", slot: 0 },
  };
  const still: FilmThreadStillEvidence = {
    namedRunId: "still", run: fixtureRun("still", hex("c"), [hex("d")], "A wide shot of the glass nave. A long glass nave at midday, its walls built of leaded stained glass panels. gouache on toned paper, flat opaque colour."),
    foundBy: "record", shot: { id: "shot", index: 0, label: "The nave" }, panel: null, inputsFrom: "direction", directionRun: null,
    inputs: [{ ordinal: 0, role: "composition", originKind: "drawing", label: "The drawing", directionSha256: hex("d"), readFrom: "direction", producer: drawing, sameAs: null }],
  };
  const artifact = (ref: string, label: string, sha: string, sourceIds: string[]): FilmThreadArtifactEvidence => ({
    ref, label, artifactId: ref, version: 1, status: "accepted", contentSha256: sha, contentShaNow: sha, namedBy: { sha256: sha, from: "the plan below's inputs" }, passVersion: "fixture@1", roomPassId: null, createdAt: null, decidedBy: null, sourceIds,
  });
  return {
    projectId: "project",
    shot: { id: "shot", index: 0, label: "The nave", fps: 24 },
    cut: { start: 0, end: 4, placedBy: "song position" },
    t: 1,
    clip: { url: "/fixture/clip.mp4", namedRunId: "clip", rehash: hex("a"), run: fixtureRun("clip", hex("a"), [hex("c")], "The light gathers slowly behind the glass panels."), startSha256: { sha256: hex("c"), from: "the clip's receipt input" }, bridge: false },
    bridge: null,
    still,
    plan: {
      panel: drawing.panel,
      row: artifact("plan.shots:0", "section 1, slot 1", hex("7"), ["plan.shots"]),
      slot: 0,
      composed: { still: hex("b"), sketch: hex("5"), motion: hex("b") },
      rowTexts: ["the glass nave seen whole, pale daylight gathering behind the glass panels"],
      section: artifact("plan.sections:", "the section plan", hex("8"), ["plan.sections"]),
      sectionName: "Intro",
      sectionTexts: ["Pale daylight gathers behind the stained glass panels."],
      upstream: [artifact("design.place:the-glass-nave", "The place · The glass nave", hex("9"), ["place"])],
    },
    sources: [
      { id: "words:p1", label: "your treatment, paragraph 1", order: FILM_THREAD_ORDER.words, texts: ["A conservatory of stained glass panels and still water."] },
      { id: "place", label: "the place", order: FILM_THREAD_ORDER.place, texts: ["A long glass nave at midday, its walls built of leaded stained glass panels."] },
      { id: "style", label: "the style", order: FILM_THREAD_ORDER.style, texts: ["gouache on toned paper, flat opaque colour"] },
      { id: "plan.sections", label: "the section plan", order: FILM_THREAD_ORDER.sections, texts: ["Pale daylight gathers behind the stained glass panels."] },
      { id: "plan.shots", label: "the shot plan row", order: FILM_THREAD_ORDER.shots, texts: ["the glass nave seen whole, pale daylight gathering behind the glass panels"] },
    ],
    words: { shaNow: hex("e"), recorded: { sha256: hex("e"), from: "the place's source.words" }, recordedBy: "design.place:the-glass-nave", paragraphs: [{ id: "words:p1", label: "your treatment, paragraph 1", text: "A conservatory of stained glass panels and still water." }] },
  };
}

export interface FilmThreadSelftestResult {
  readonly ok: boolean;
  readonly checks: readonly { readonly name: string; readonly ok: boolean; readonly detail: string }[];
}

/**
 * The instrument's own proof, run on a fixture: intact, every sha hop is a
 * sha match; with ONE sha tampered (the still Run's output), exactly the hops
 * that compare it break and nothing else does; a phrase changed by one letter
 * is not found (never matched by likeness); a file that re-hashes to other
 * bytes breaks its hop; a missing receipt is a missing hop, not a skipped one.
 */
export function filmThreadSelftest(): FilmThreadSelftestResult {
  const checks: { name: string; ok: boolean; detail: string }[] = [];
  const state = (view: FilmThreadView, id: string) => view.nodes.find((node) => node.id === id)?.link.state ?? "absent";
  const intact = composeFilmThread(filmThreadFixture());
  const shaHops = ["clip", "still", "still:in0", "plan-row", "section", "plan:design.place:the-glass-nave", "words"];
  checks.push({ name: "intact chain: every sha hop matches", ok: shaHops.every((id) => state(intact, id) === "verified"), detail: shaHops.map((id) => `${id}=${state(intact, id)}`).join(" ") });

  const tampered = filmThreadFixture();
  const run = tampered.still!.run!;
  const bad = { ...tampered, still: { ...tampered.still!, run: { ...run, output: { ...run.output, sha256: hex("f") } } } };
  const broken = composeFilmThread(bad);
  checks.push({ name: "one tampered sha: the still hop is broken", ok: state(broken, "still") === "broken", detail: `still=${state(broken, "still")}` });
  const untouched = ["clip", "still:in0", "plan-row", "section", "words"];
  checks.push({ name: "and only the hops that compare it", ok: untouched.every((id) => state(broken, id) === "verified"), detail: untouched.map((id) => `${id}=${state(broken, id)}`).join(" ") });

  const rehashed = filmThreadFixture();
  const moved = { ...rehashed, clip: { ...rehashed.clip!, rehash: hex("0") } };
  checks.push({ name: "a file that re-hashes to other bytes breaks its hop", ok: state(composeFilmThread(moved), "clip") === "broken", detail: `clip=${state(composeFilmThread(moved), "clip")}` });

  const onDisk = filmThreadFixture();
  const stillRun = onDisk.still!.run!;
  const changedStill = { ...onDisk, still: { ...onDisk.still!, run: { ...stillRun, output: { ...stillRun.output, rehash: hex("0") } } } };
  checks.push({ name: "a still whose file re-hashes to other bytes breaks its hop, though the recorded shas agree", ok: state(composeFilmThread(changedStill), "still") === "broken", detail: `still=${state(composeFilmThread(changedStill), "still")}` });

  const gone = filmThreadFixture();
  const noReceipt = { ...gone, still: { ...gone.still!, run: null } };
  checks.push({ name: "a missing receipt is a missing hop, drawn", ok: state(composeFilmThread(noReceipt), "still") === "missing", detail: `still=${state(composeFilmThread(noReceipt), "still")}` });

  const words = intact.nodes.find((node) => node.id === "still:words")?.text?.spans ?? [];
  const place = words.find((span) => span.from === "place");
  checks.push({ name: "an exact phrase is attributed to the record that holds it", ok: Boolean(place && place.match === "exact"), detail: place ? `${place.match} from ${place.from}` : "no span from the place" });
  const oneLetter = filmThreadFixture();
  const edited = { ...oneLetter, sources: oneLetter.sources.map((source) => (source.id === "place" ? { ...source, texts: ["A long glass nave at midday, its walls built of leaded stained glass panes."] } : source)) };
  const editedWords = composeFilmThread(edited).nodes.find((node) => node.id === "still:words")?.text ?? null;
  const at = editedWords ? editedWords.text.indexOf("panels") : -1;
  const covering = editedWords?.spans.find((span) => span.start <= at && at < span.end) ?? null;
  checks.push({ name: "a word changed by one letter is not found in that record", ok: Boolean(covering && !covering.sources.includes("place")), detail: covering ? `"panels" sits in a span ${covering.match} from ${covering.from ?? "nowhere"}` : "no span" });
  return { ok: checks.every((check) => check.ok), checks };
}
