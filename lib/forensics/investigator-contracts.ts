import { canonicalForensicJson, forensicHash } from "./canonical";
import { ForensicError, forensicId, forensicSha, forensicRecord, parseArtifactRef, parseForensicAudit, type ForensicAuditEvent } from "./contracts";
import { parseKnownLineageJson } from "./known-lineage-contracts";
import { INVESTIGATOR_SCHEMA, INVESTIGATOR_LIMITS as L, type InvestigatorSourceRef, type InvestigatorRevisionRef, type InvestigatorReceiptRef, type InvestigatorRational, type InvestigatorMediaAnchor, type InvestigatorCitation, type InvestigatorRecord, type InvestigatorMutation, type InvestigatorPayload, type InvestigatorRecordView } from "./investigator-types";
export function investigatorInvalid(message: string, status = 409): never {
    throw new ForensicError(`Investigator record: ${message}`, status, "investigator-integrity");
}
const same = (a: unknown, b: unknown) => canonicalForensicJson(a) === canonicalForensicJson(b);
function object(v: unknown, k: readonly string[]) {
    return forensicRecord(v, k, "Investigator data");
}
function text(v: unknown, max: number = L.maxText, empty = false): string {
    if (typeof v !== "string" || v.length > max || (!empty && !v.trim()) || v.includes("\0") || !v.isWellFormed())
        return investigatorInvalid("Invalid bounded analyst text.", 400);
    return v;
}
function integer(v: unknown, max: number, min = 0): number {
    if (!Number.isSafeInteger(v) || Object.is(v, -0) || (v as number) < min || (v as number) > max)
        return investigatorInvalid("Integer outside the supported anchor domain.", 400);
    return v as number;
}
function list(v: unknown, max: number): unknown[] {
    if (!Array.isArray(v) || v.length > max)
        return investigatorInvalid("List exceeds the fixed record bound.", 413);
    return v;
}
function unique(v: readonly string[]) {
    if (new Set(v).size !== v.length)
        investigatorInvalid("Duplicate identities are ambiguous.", 400);
}
export function parseInvestigatorSource(v: unknown): InvestigatorSourceRef {
    const r = object(v, ["evidenceId", "artifact"]);
    forensicId(r.evidenceId);
    const a = parseArtifactRef(r.artifact);
    if (a.storage !== "originals" || a.role !== "encoded-original")
        return investigatorInvalid("Source must be an acquired original.");
    return {
        evidenceId: r.evidenceId as string, artifact: a
    };
}
export function parseInvestigatorRevisionRef(v: unknown): InvestigatorRevisionRef {
    const r = object(v, ["entityId", "eventId", "eventSha256"]);
    forensicId(r.entityId);
    forensicId(r.eventId);
    forensicSha(r.eventSha256);
    return r as unknown as InvestigatorRevisionRef;
}
function receipt(v: unknown): InvestigatorReceiptRef {
    const r = object(v, ["receiptId", "receiptSha256"]);
    forensicId(r.receiptId);
    forensicSha(r.receiptSha256);
    return r as unknown as InvestigatorReceiptRef;
}
export function investigatorRational(n: bigint, d: bigint): InvestigatorRational {
    if (n < BigInt(0) || d <= BigInt(0))
        return investigatorInvalid("Negative time or nonpositive denominator.", 400);
    let a = n, b = d;
    while (b)
        [a, b] = [b, a % b];
    return {
        numerator: String(n / a), denominator: String(d / a)
    };
}
export function parseInvestigatorRational(v: unknown): InvestigatorRational {
    const r = object(v, ["numerator", "denominator"]);
    for (const x of Object.values(r))
        if (typeof x !== "string" || !/^(?:0|[1-9][0-9]{0,30})$/.test(x))
            return investigatorInvalid("Exact time requires canonical integer strings.", 400);
    const out = investigatorRational(BigInt(r.numerator as string), BigInt(r.denominator as string));
    if (!same(out, r))
        return investigatorInvalid("Exact time is not reduced.", 400);
    return out;
}
export function compareInvestigatorRational(a: InvestigatorRational, b: InvestigatorRational): number {
    const n = BigInt(a.numerator) * BigInt(b.denominator) - BigInt(b.numerator) * BigInt(a.denominator);
    return n < BigInt(0) ? -1 : n > BigInt(0) ? 1 : 0;
}
export function parseInvestigatorAnchor(v: unknown): InvestigatorMediaAnchor {
    if (!v || typeof v !== "object" || Array.isArray(v))
        return investigatorInvalid("A closed media anchor is required.", 400);
    const kind = (v as {
        kind: unknown;
    }).kind;
    if (kind === "image-region") {
        const r = object(v, [
            "kind", "receipt", "streamIndex", "nativeOrdinal", "nativeArtifact", "displayArtifact", "nativeWidth", "nativeHeight", "coordinate", "rectangle"
        ]);
        receipt(r.receipt);
        const native = parseArtifactRef(r.nativeArtifact), display = parseArtifactRef(r.displayArtifact);
        if (native.storage !== "derived"
            || native.role !== "native-decoded"
            || display.storage !== "derived"
            || display.role !== "display-proxy"
            || r.streamIndex !== 0
            || r.nativeOrdinal !== 0
            || r.coordinate !== "native-stored-raster-pixel-edges;half-open")
            return investigatorInvalid("Image anchor substituted its native/display domain.");
        const w = integer(r.nativeWidth, 16777216, 1), h = integer(r.nativeHeight, 16777216, 1);
        if (w * h > 16777216)
            return investigatorInvalid("Image exceeds the governed native raster domain.");
        const box = object(r.rectangle, ["x", "y", "width", "height"]), x = integer(box.x, w - 1), y = integer(box.y, h - 1), bw = integer(box.width, w, 1), bh = integer(box.height, h, 1);
        if (x + bw > w || y + bh > h)
            return investigatorInvalid("Region exceeds the native raster.", 400);
        return structuredClone(v) as InvestigatorMediaAnchor;
    }
    if (kind === "video-interval") {
        const r = object(v, [
            "kind", "receipt", "streamIndex", "displayArtifact", "sourceIndexSha256", "displayIndexSha256", "basis", "start", "endExclusive", "startIndexOrdinal", "endIndexOrdinal"
        ]);
        receipt(r.receipt);
        integer(r.streamIndex, 31);
        const a = parseArtifactRef(r.displayArtifact);
        if (a.storage !== "derived" || a.role !== "display-proxy" || r.basis !== "display-relative-only")
            return investigatorInvalid("Video anchor is not a display-relative annotation.");
        forensicSha(r.sourceIndexSha256);
        forensicSha(r.displayIndexSha256);
        const start = parseInvestigatorRational(r.start), end = parseInvestigatorRational(r.endExclusive);
        if (compareInvestigatorRational(start, end) >= 0 || compareInvestigatorRational(end, {
            numerator: "600", denominator: "1"
        }) > 0)
            return investigatorInvalid("Video interval is empty or outside the fixed display span.", 400);
        for (const key of ["startIndexOrdinal", "endIndexOrdinal"])
            if (r[key] !== null)
                integer(r[key], 16383);
        return structuredClone(v) as InvestigatorMediaAnchor;
    }
    if (kind === "audio-interval") {
        const r = object(v, [
            "kind", "receipt", "streamIndex", "waveArtifact", "basis", "sampleRate", "startSample", "sampleCount"
        ]);
        receipt(r.receipt);
        integer(r.streamIndex, 31);
        const a = parseArtifactRef(r.waveArtifact);
        if (a.storage !== "derived" || a.role !== "native-decoded" || r.basis !== "occupied-decoder-output-sample-frames")
            return investigatorInvalid("Audio anchor is not the retained occupied native sample domain.");
        const rate = integer(r.sampleRate, 192000, 1), start = integer(r.startSample, 57600000), count = integer(r.sampleCount, 57600000, 1);
        if (start + count > rate * 300)
            return investigatorInvalid("Audio interval exceeds the bounded occupied-sample domain.", 400);
        return structuredClone(v) as InvestigatorMediaAnchor;
    }
    return investigatorInvalid("Unsupported media anchor.", 400);
}
function citation(v: unknown): InvestigatorCitation {
    const r = object(v, ["receiptId", "receiptSha256", "findingIds", "relation", "coverage"]);
    receipt({
        receiptId: r.receiptId, receiptSha256: r.receiptSha256
    });
    const ids = list(r.findingIds, L.maxFindingIds).map(x => text(x, 200));
    if (!ids.length)
        return investigatorInvalid("A measurement citation must name exact recorded findings.", 400);
    unique(ids);
    if (!["supports", "contradicts", "context"].includes(String(r.relation)))
        return investigatorInvalid("Unknown citation relation.", 400);
    const c = r.coverage as Record<string, unknown>;
    if (c?.kind === "native-frames") {
        object(c, ["kind", "ordinals"]);
        const ord = list(c.ordinals, 16).map(x => integer(x, 65535)); // F7.2 to 8,191, F7.4 to 65,535; each receipt bounds its own
        if (!ord.length || ord.some((x, i) => i > 0 && x !== ord[i - 1] + 1))
            return investigatorInvalid("Claimed native frames must be one explicit adjacent ordered selection.", 400);
    }
    else {
        object(c, ["kind"]);
        if (!["recorded-scope", "anchor"].includes(String(c.kind)))
            return investigatorInvalid("Unknown citation coverage.", 400);
    }
    return structuredClone(v) as InvestigatorCitation;
}
export function parseInvestigatorRecord(v: unknown): InvestigatorRecord {
    if (!v || typeof v !== "object" || Array.isArray(v))
        return investigatorInvalid("An analyst record is required.", 400);
    const kind = (v as {
        kind: unknown;
    }).kind;
    if (kind === "question") {
        const r = object(v, [
            "kind", "entityId", "title", "description", "evidence", "status"
        ]);
        forensicId(r.entityId);
        text(r.title, L.maxTitle);
        text(r.description, L.maxText, true);
        const evidence = list(r.evidence, L.maxEvidence).map(parseInvestigatorSource);
        if (!evidence.length)
            return investigatorInvalid("Associate at least one acquired source.", 400);
        unique(evidence.map(x => x.evidenceId));
        if (!["open", "unresolved", "closed"].includes(String(r.status)))
            return investigatorInvalid("Unknown question status.", 400);
        return structuredClone(v) as InvestigatorRecord;
    }
    if (kind === "finding") {
        const r = object(v, [
            "kind", "entityId", "source", "question", "anchor", "observation", "interpretation", "hypothesis", "limitations", "review", "citations"
        ]);
        forensicId(r.entityId);
        parseInvestigatorSource(r.source);
        parseInvestigatorRevisionRef(r.question);
        if (r.anchor !== null)
            parseInvestigatorAnchor(r.anchor);
        text(r.observation);
        for (const key of ["interpretation", "hypothesis"])
            if (r[key] !== null)
                text(r[key]);
        list(r.limitations, L.maxLimitations).forEach(x => text(x, 500));
        const review = object(r.review, ["status", "note"]);
        if (!["draft", "reviewed"].includes(String(review.status)))
            return investigatorInvalid("Unknown analyst review state.", 400);
        text(review.note, 500, true);
        const citations = list(r.citations, L.maxCitations).map(citation);
        unique(citations.map(x => x.receiptId));
        return structuredClone(v) as InvestigatorRecord;
    }
    return investigatorInvalid("Only questions and analyst findings are supported.", 400);
}
export function parseInvestigatorMutation(v: unknown): InvestigatorMutation {
    const r = object(v, ["requestId", "previous", "record"]);
    forensicId(r.requestId);
    const record = parseInvestigatorRecord(r.record), previous = r.previous === null ? null : parseInvestigatorRevisionRef(r.previous);
    if (previous && previous.entityId !== record.entityId || !previous && record.entityId !== r.requestId)
        return investigatorInvalid("Stable entity and request/correction identities differ.", 400);
    return {
        requestId: r.requestId as string, previous, record
    };
}
export function investigatorRequestHash(caseId: string, input: InvestigatorMutation): string {
    forensicId(caseId);
    return forensicHash({
        caseId, ...input
    });
}
export function isInvestigatorNote(note: unknown): boolean {
    if (typeof note !== "string")
        return false;
    try {
        const v = JSON.parse(note);
        return !!v && typeof v === "object" && typeof v.schema === "string" && v.schema.startsWith("forensic-investigator-record/");
    }
    catch {
        return false;
    }
}
export function parseInvestigatorEvent(value: unknown): InvestigatorPayload | null {
    const event = parseForensicAudit(value);
    if (!["human-note", "supersession"].includes(event.kind) || !isInvestigatorNote(event.details.note))
        return null;
    const details = object(event.details, ["note", "supersedes"]);
    text(details.note, L.maxNoteCharacters);
    const p = object(parseKnownLineageJson(new TextEncoder().encode(details.note as string), L.maxNoteCharacters * 4), ["schema", "requestId", "requestSha256", "previous", "record"]);
    if (p.schema !== INVESTIGATOR_SCHEMA)
        return investigatorInvalid("Unsupported investigator record version.");
    const input = parseInvestigatorMutation({
        requestId: p.requestId, previous: p.previous, record: p.record
    });
    forensicSha(p.requestSha256);
    if (event.actor !== "local-analyst"
        || event.id !== input.requestId
        || p.requestSha256 !== investigatorRequestHash(event.caseId, input)
        || details.supersedes !== (input.previous?.eventId ?? null)
        || event.kind !== (input.previous ? "supersession" : "human-note")
        || event.subjectId !== (input.previous?.eventId ?? event.caseId)
        || canonicalForensicJson(p) !== details.note)
        return investigatorInvalid("Typed event identity, canonical request, actor or supersession differs.");
    return p as unknown as InvestigatorPayload;
}
export function investigatorRevisionRef(view: InvestigatorRecordView): InvestigatorRevisionRef {
    return {
        entityId: view.record.entityId, eventId: view.event.id, eventSha256: view.eventSha256
    };
}
/** Coverage claims consume recorded native facts, never the display clock alone. */
export function assertInvestigatorAudioCoverage(anchor: Extract<InvestigatorMediaAnchor, {
    kind: "audio-interval";
}>, actual: {
    streamIndex: number;
    sampleRate: number;
    startSample: number;
    sampleCount: number;
}): void {
    if (actual.streamIndex !== anchor.streamIndex
        || actual.sampleRate !== anchor.sampleRate
        || anchor.startSample < actual.startSample
        || anchor.startSample + anchor.sampleCount > actual.startSample + actual.sampleCount)
        return investigatorInvalid("The cited native audio window does not cover the anchored samples; full overview or other intervals do not substitute.");
}
/** What an exact native video report (F7.2, or F7.4 through nativeVideoCoverage) supplies to an anchor association. */
export interface NativeVideoCoverage {
    policy: { streamIndex: number }; selection: { sourceFirstRawPts: string | null }; sourceEncoding: { timeBase: { numerator: string; denominator: string } };
    frames: { outputOrdinal: number; rawPts: string | null; sourceRelativeTime: { numerator: string; denominator: string } | null }[];
}
/** The F7.4 report in the shape F7.2's anchor association reads; the same exact primary PTS, origin and time base. */
export function nativeVideoCoverage(r: import("./video-window-types").VideoWindowReport): NativeVideoCoverage {
    return { policy: { streamIndex: r.policy.streamIndex }, selection: { sourceFirstRawPts: r.timing.sourceFirstRawPts }, sourceEncoding: { timeBase: r.timing.streamTimeBase },
        frames: r.frames.map(f => ({ outputOrdinal: f.outputOrdinal, rawPts: f.rawPts, sourceRelativeTime: f.sourceRelativeTime })) };
}
export function assertInvestigatorVideoCoverage(anchor: Extract<InvestigatorMediaAnchor, {
    kind: "video-interval";
}>, inspection: NativeVideoCoverage, navigation: {
    report: import("./video-navigation-types").VideoNavigationReport;
    sourceIndex: import("./video-navigation-types").VideoNavigationIndex;
}, ordinals: number[], coverWhole: boolean): void {
    const { report, sourceIndex } = navigation;
    if (inspection.policy.streamIndex !== anchor.streamIndex
        || inspection.selection.sourceFirstRawPts !== report.clockMapping.sourceOriginPts
        || !same(inspection.sourceEncoding.timeBase, report.clockMapping.sourceTimeBase))
        return investigatorInvalid("Native and provisional clocks do not have an exact shared primary-PTS origin/timebase.");
    if (!ordinals.length || ordinals.some((n, i) => !Number.isSafeInteger(n) || n < 0 || i > 0 && n !== ordinals[i - 1] + 1))
        return investigatorInvalid("Native-frame coverage requires an explicit adjacent ordered selection.");
    const selected = ordinals.map(n => inspection.frames.find(f => f.outputOrdinal === n));
    if (selected.some(f => !f))
        return investigatorInvalid("Native-frame citation exceeds actual selected-frame coverage.");
    for (const f of selected) {
        if (!f || f.rawPts === null || !f.sourceRelativeTime || BigInt(f.sourceRelativeTime.numerator) < BigInt(0))
            return investigatorInvalid("Missing native primary PTS cannot establish an anchor association.");
        const rows = sourceIndex.frames.filter(x => x.rawPts === f.rawPts);
        if (rows.length !== 1 || !same(rows[0].relativeTime, f.sourceRelativeTime))
            return investigatorInvalid("Native-frame to provisional clock association is unavailable or ambiguous.");
        if (!coverWhole
            && (compareInvestigatorRational(f.sourceRelativeTime, anchor.start) < 0
            || compareInvestigatorRational(f.sourceRelativeTime, anchor.endExclusive) >= 0))
            return investigatorInvalid("Claimed native frames are outside the analyst's anchored interval.");
    }
    if (coverWhole) {
        const times = selected.map(f => f!.sourceRelativeTime!);
        if (compareInvestigatorRational(times[0], anchor.start) > 0
            || compareInvestigatorRational(times[times.length - 1], anchor.endExclusive) < 0)
            return investigatorInvalid("The cited native window does not cover the whole display interval; use explicit native-frame or recorded-scope context.");
    }
}
