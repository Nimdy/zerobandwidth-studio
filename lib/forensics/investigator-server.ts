import "server-only";
import { canonicalForensicJson, forensicHash } from "./canonical";
import { forensicId, parseForensicReceipt, parseExperimentSpec, type ArtifactRef, type ForensicAuditEvent, type ForensicJsonObject } from "./contracts";
import { appendIdempotentForensicAudit, getAttempt, getEvidence, getExperimentSpec, getForensicCase, getForensicReceipt, listCaseAudit } from "./store";
import { verifyArtifact } from "./storage";
import { readPhotoPreview } from "./photo-preview-read-server";
import { readVideoNavigation } from "./video-navigation-read-server";
import { readVideoInspection } from "./video-inspection-read-server";
import { readVisualContinuity } from "./visual-continuity-read-server";
import { readAudioNavigation } from "./audio-navigation-read-server";
import { readAudioInspection } from "./audio-read-server";
import { readAudioWindowInspection } from "./audio-window-read-server";
import { readVideoWindowInspection } from "./video-window-read-server";
import { readJpegInspection } from "./jpeg-read-server";
import { readPixelInspection } from "./pixel-read-server";
import { validateMetadataContextReceipt } from "./metadata-context-read-server";
import { investigatorInvalid as invalid, parseInvestigatorEvent, parseInvestigatorMutation, investigatorRequestHash, investigatorRevisionRef, isInvestigatorNote, compareInvestigatorRational as cmp, assertInvestigatorAudioCoverage, assertInvestigatorVideoCoverage, nativeVideoCoverage, type NativeVideoCoverage } from "./investigator-contracts";
import { INVESTIGATOR_SCHEMA, INVESTIGATOR_LIMITATIONS, INVESTIGATOR_LIMITS as L, type CaseInvestigation, type InvestigatorSourceRef, type InvestigatorRevisionRef, type InvestigatorRecord, type InvestigatorRecordView, type InvestigatorFinding, type InvestigatorCitation, type InvestigatorMediaAnchor, type InvestigatorVideoAnchor, type InvestigatorRational } from "./investigator-types";
import type { VideoInspectionReport } from "./video-inspection-types";
const same = (a: unknown, b: unknown) => canonicalForensicJson(a) === canonicalForensicJson(b);
function requireCase(caseId: string) {
    forensicId(caseId);
    const c = getForensicCase(caseId);
    if (!c)
        return invalid("Case not found.", 404);
    return c;
}
function source(caseId: string, s: InvestigatorSourceRef) {
    const e = getEvidence(s.evidenceId);
    if (!e || e.caseId !== caseId || !same(e.original, s.artifact))
        return invalid("Source is not this case's exact available acquired original.");
    return e;
}
function receiptBinding(caseId: string, s: InvestigatorSourceRef, c: {
    receiptId: string;
    receiptSha256: string;
}) {
    const r = getForensicReceipt(c.receiptId);
    if (!r || r.caseId !== caseId || r.receiptSha256 !== c.receiptSha256)
        return invalid("Citation/provenance receipt is missing, substituted or from another case.");
    const receipt = parseForensicReceipt(r), saved = getExperimentSpec(r.experimentId);
    if (!saved)
        return invalid("Citation has no exact frozen specification.");
    const spec = parseExperimentSpec(saved), attempt = getAttempt(receipt.attemptId);
    if (spec.caseId !== caseId
        || receipt.specSha256 !== spec.specSha256
        || !same(receipt.analyzer, spec.analyzer)
        || receipt.environmentSha256 !== spec.analyzer.environmentSha256
        || !same(receipt.inputs, spec.inputs.map(x => x.artifact))
        || !attempt
        || attempt.caseId !== caseId
        || attempt.experimentId !== spec.id
        || ["queued", "running"].includes(attempt.status))
        return invalid("Citation specification, source, method or terminal execution differs.");
    if (spec.analyzer.id === "visual-continuity") {
        const p = spec.parameters.parent as ForensicJsonObject | undefined;
        const parent = p && getForensicReceipt(String(p.receiptId)), ps = parent && getExperimentSpec(parent.experimentId);
        if (!p
            || !parent
            || !ps
            || p.evidenceId !== s.evidenceId
            || parent.caseId !== caseId
            || p.receiptSha256 !== parent.receiptSha256
            || parent.specSha256 !== ps.specSha256
            || ps.inputs.length !== 1
            || ps.inputs[0].evidenceId !== s.evidenceId
            || !same(ps.inputs[0].artifact, s.artifact))
            return invalid("Continuity citation does not have this exact source-bound native parent.");
    }
    else if (spec.inputs.length !== 1
        || spec.inputs[0].evidenceId !== s.evidenceId
        || spec.inputs[0].ordinal !== 0
        || !same(spec.inputs[0].artifact, s.artifact))
        return invalid("Cross-source or derived-input citations are unsupported in this bounded investigator slice.");
    return {
        receipt, spec
    };
}
function metadataRecord(caseId: string, r: InvestigatorRecord, views: readonly InvestigatorRecordView[]) {
    if (r.kind === "question") {
        for (const s of r.evidence)
            source(caseId, s);
        return;
    }
    source(caseId, r.source);
    const q = views.find(x => x.event.id === r.question.eventId);
    if (!q
        || q.record.kind !== "question"
        || q.record.entityId !== r.question.entityId
        || q.eventSha256 !== r.question.eventSha256
        || !q.record.evidence.some(x => same(x, r.source)))
        return invalid("Finding question/source revision is missing, substituted or unrelated.");
    if (r.anchor)
        receiptBinding(caseId, r.source, r.anchor.receipt);
    for (const c of r.citations) {
        const { receipt } = receiptBinding(caseId, r.source, c);
        if (new Set(receipt.findings.map(f => f.id)).size !== receipt.findings.length
            || c.findingIds.some(id => !receipt.findings.some(f => f.id === id)))
            return invalid("Citation finding identifiers are absent or ambiguous in the exact receipt.");
        if (c.coverage.kind !== "recorded-scope" && !r.anchor)
            return invalid("Coverage claims require an explicit media anchor.");
    }
}
function project(caseId: string, audit: readonly ForensicAuditEvent[]): CaseInvestigation {
    const views: InvestigatorRecordView[] = [];
    for (const event of audit) {
        const payload = parseInvestigatorEvent(event);
        if (!payload)
            continue;
        if (event.caseId !== caseId)
            return invalid("Record case differs.");
        views.push({
            event, eventSha256: forensicHash(event), payload, record: payload.record, status: "CURRENT", supersededBy: []
        });
    }
    if (views.length > L.maxRevisions || new Set(views.map(v => v.record.entityId)).size > L.maxEntities)
        return invalid("Case investigator history exceeds its fixed bound.", 413);
    const byId = new Map(views.map(v => [v.event.id, v]));
    for (const v of views) {
        const p = v.payload.previous;
        if (p) {
            const parent = byId.get(p.eventId);
            if (!parent
                || parent.eventSha256 !== p.eventSha256
                || parent.record.entityId !== p.entityId
                || parent.record.kind !== v.record.kind
                || parent.record.entityId !== v.record.entityId
                || Date.parse(parent.event.at) > Date.parse(v.event.at))
                return invalid("Correction lacks its exact earlier same-entity revision.");
            if (v.record.kind === "finding" && parent.record.kind === "finding" && !same(v.record.source, parent.record.source))
                return invalid("Correction cannot substitute the finding's source.");
            parent.supersededBy.push(v.event.id);
            parent.status = "SUPERSEDED";
        }
        else if (views.some(other => other !== v && other.record.entityId === v.record.entityId && other.payload.previous === null))
            return invalid("Duplicate initial entity records.");
    }
    for (const v of views) {
        if (v.supersededBy.length > 1)
            return invalid("Conflicting correction branches are not a single current revision.");
        const seen = new Set<string>();
        let cursor: InvestigatorRecordView | undefined = v;
        while (cursor) {
            if (seen.has(cursor.event.id))
                return invalid("Correction cycle refused.");
            seen.add(cursor.event.id);
            cursor = cursor.payload.previous ? byId.get(cursor.payload.previous.eventId) : undefined;
        }
    }
    for (const event of audit)
        if (event.kind === "supersession"
            && typeof event.details.supersedes === "string"
            && byId.has(event.details.supersedes)
            && !byId.has(event.id))
            return invalid("An ordinary note cannot replace a governed investigator revision.");
    for (const v of views)
        metadataRecord(caseId, v.record, views);
    return {
        schema: "forensic-case-investigation-view/v1", caseId, questions: views.filter((v): v is InvestigatorRecordView<Extract<InvestigatorRecord, {
            kind: "question";
        }>> => v.record.kind === "question"), findings: views.filter((v): v is InvestigatorRecordView<InvestigatorFinding> => v.record.kind === "finding"), limitations: INVESTIGATOR_LIMITATIONS
    };
}
export function readCaseInvestigation(caseId: string): CaseInvestigation {
    requireCase(caseId);
    return project(caseId, listCaseAudit(caseId));
}
const all = (v: CaseInvestigation): InvestigatorRecordView[] => [...v.questions, ...v.findings];
function exactView(caseId: string, ref: InvestigatorRevisionRef, view = readCaseInvestigation(caseId)) {
    const v = all(view).find(x => x.event.id === ref.eventId);
    if (!v || v.eventSha256 !== ref.eventSha256 || v.record.entityId !== ref.entityId)
        return invalid("Selected immutable revision hash/identity differs.");
    return v;
}
/** Bounded metadata-only ancestors and direct superseders; no media hashing. */
export function investigatorRevisionContext(caseId: string, eventId: string): InvestigatorRecordView[] {
    forensicId(eventId);
    const view = readCaseInvestigation(caseId), vs = all(view), byId = new Map(vs.map(v => [v.event.id, v])), root = byId.get(eventId);
    if (!root)
        return invalid("Selected record not found.", 404);
    const ids = new Set<string>();
    let cursor: InvestigatorRecordView | undefined = root;
    while (cursor) {
        ids.add(cursor.event.id);
        cursor = cursor.payload.previous ? byId.get(cursor.payload.previous.eventId) : undefined;
    }
    for (const id of [...ids])
        for (const child of byId.get(id)!.supersededBy)
            ids.add(child);
    if (ids.size > 64)
        return invalid("Selected correction context exceeds 64 events.", 413);
    return vs.filter(v => ids.has(v.event.id));
}
async function validatedAnchor(caseId: string, f: InvestigatorFinding): Promise<void> {
    const a = f.anchor;
    if (!a)
        return;
    receiptBinding(caseId, f.source, a.receipt);
    if (a.kind === "image-region") {
        const v = await readPhotoPreview(a.receipt.receiptId, caseId);
        if (!same(v.evidence.original, f.source.artifact)
            || v.evidence.id !== f.source.evidenceId
            || !same(v.nativeArtifact, a.nativeArtifact)
            || !same(v.preview.artifact, a.displayArtifact)
            || v.frame.width !== a.nativeWidth
            || v.frame.height !== a.nativeHeight
            || v.frame.streamIndex !== a.streamIndex
            || v.frame.decodedOrdinal !== a.nativeOrdinal)
            return invalid("Image anchor native/display geometry or retained source identity differs.");
        return;
    }
    if (a.kind === "video-interval") {
        const v = await readVideoNavigation(a.receipt.receiptId, caseId);
        if (!v.report
            || !v.sourceIndex
            || !v.displayIndex
            || !v.display
            || v.report.policy.streamIndex !== a.streamIndex
            || !same(v.display.artifact, a.displayArtifact)
            || v.report.indexes.source.sha256 !== a.sourceIndexSha256
            || v.report.indexes.display.sha256 !== a.displayIndexSha256)
            return invalid("Video anchor substituted its display/index/stream provenance.");
        const last = v.sourceIndex.frames.at(-1);
        if (!last || cmp(a.endExclusive, last.relativeTime) > 0)
            return invalid("Video anchor extends beyond the observed retained PTS span; declared duration is not used.");
        for (const [ordinal, t] of [[a.startIndexOrdinal, a.start], [a.endIndexOrdinal, a.endExclusive]] as const)
            if (ordinal !== null && (!v.sourceIndex.frames[ordinal] || cmp(v.sourceIndex.frames[ordinal].relativeTime, t) !== 0))
                return invalid("Provisional source-index row does not match the exact selected relative time.");
        return;
    }
    const v = await readAudioNavigation(a.receipt.receiptId, caseId);
    if (!v.report
        || !v.whole
        || !same(v.whole.artifact, a.waveArtifact)
        || v.report.policy.streamIndex !== a.streamIndex
        || v.report.native.sampleRate !== a.sampleRate
        || a.startSample + a.sampleCount > v.report.coverage.decodedSampleFrames)
        return invalid("Audio anchor differs from the exact occupied decoder-output sample domain.");
}
async function nativeVideoAssociation(caseId: string, a: InvestigatorVideoAnchor, r: VideoInspectionReport | NativeVideoCoverage, ordinals: number[], coverWhole: boolean) {
    const nav = await readVideoNavigation(a.receipt.receiptId, caseId);
    if (!nav.report || !nav.sourceIndex)
        return invalid("Native video association lacks its complete navigation report/index.");
    assertInvestigatorVideoCoverage(a, r, {
        report: nav.report, sourceIndex: nav.sourceIndex
    }, ordinals, coverWhole);
}
async function validatedCitation(caseId: string, f: InvestigatorFinding, c: InvestigatorCitation) {
    const { receipt, spec } = receiptBinding(caseId, f.source, c), a = f.anchor;
    const id = receipt.analyzer.id;
    if (c.coverage.kind !== "recorded-scope" && receipt.completion !== "complete")
        return invalid("Incomplete/failed receipts cannot establish native anchor coverage.");
    if (id === "video-inspection" || id === "visual-continuity") {
        const v = id === "video-inspection" ? await readVideoInspection(receipt.id, caseId) : await readVisualContinuity(receipt.id, caseId);
        const r = id === "video-inspection" ? (v as Awaited<ReturnType<typeof readVideoInspection>>).report : (v as Awaited<ReturnType<typeof readVisualContinuity>>).report?.inspection;
        if (c.coverage.kind === "recorded-scope")
            return;
        if (!r || !a || a.kind !== "video-interval")
            return invalid("Native video coverage requires its explicit video interval and complete report.");
        const ordinals = c.coverage.kind === "native-frames" ? c.coverage.ordinals : r.frames.map(x => x.outputOrdinal);
        if (id === "visual-continuity") {
            const report = (v as Awaited<ReturnType<typeof readVisualContinuity>>).report;
            if (!report
                || report.applicability !== "APPLICABLE"
                || ordinals.length < 2
                || ordinals.slice(1).some((n, i) => !report.pairs.some(p => p.fromOrdinal === ordinals[i]
                && p.toOrdinal === n)))
                return invalid("Continuity citation lacks actual measured adjacent native pairs.");
        }
        await nativeVideoAssociation(caseId, a, r, ordinals, c.coverage.kind === "anchor");
        return;
    }
    if (id === "video-window-inspection") {
        const v = await readVideoWindowInspection(receipt.id, caseId);
        if (c.coverage.kind === "recorded-scope")
            return;
        if (!v.report || !a || a.kind !== "video-interval")
            return invalid("Native video coverage requires its explicit video interval and complete report.");
        const ordinals = c.coverage.kind === "native-frames" ? c.coverage.ordinals : v.report.frames.map(x => x.outputOrdinal);
        await nativeVideoAssociation(caseId, a, nativeVideoCoverage(v.report), ordinals, c.coverage.kind === "anchor");
        return;
    }
    if (c.coverage.kind === "native-frames")
        return invalid("Only retained video inspection/continuity can support an explicit native-frame claim.");
    if (id === "audio-inspection" || id === "audio-navigation" || id === "audio-window-inspection") {
        const v = id === "audio-inspection" ? await readAudioInspection(receipt.id, caseId) : id === "audio-window-inspection" ? await readAudioWindowInspection(receipt.id, caseId) : await readAudioNavigation(receipt.id, caseId);
        if (c.coverage.kind === "recorded-scope")
            return;
        if (!a || a.kind !== "audio-interval" || !v.report)
            return invalid("Native audio coverage requires its exact sample anchor/report.");
        const r = v.report, coverage = r.coverage;
        assertInvestigatorAudioCoverage(a, {
            streamIndex: r.policy.streamIndex, sampleRate: r.native.sampleRate, startSample: coverage.actualStartSample, sampleCount: coverage.actualSampleCount
        });
        return;
    }
    if (id === "native-frames") {
        const v = await readPhotoPreview(receipt.id, caseId);
        if (c.coverage.kind === "anchor"
            && (!a
            || a.kind !== "image-region"
            || v.frame.width !== a.nativeWidth
            || v.frame.height !== a.nativeHeight
            || v.frame.streamIndex !== a.streamIndex
            || v.frame.decodedOrdinal !== a.nativeOrdinal))
            return invalid("Photo citation does not cover this native raster anchor.");
        return;
    }
    if (c.coverage.kind !== "recorded-scope")
        return invalid("This instrument has no supported media-anchor coverage contract; cite only its recorded scope.");
    if (id === "metadata" || id === "container") {
        if (spec.analyzer.version === "2")
            await validateMetadataContextReceipt(receipt, spec);
        else {
            await verifyArtifact(f.source.artifact);
            for (const a of receipt.outputs)
                await verifyArtifact(a);
        }
        return;
    }
    if (id === "jpeg-structure") {
        await readJpegInspection(receipt.id, caseId);
        return;
    }
    if (id === "pixel-domain") {
        await readPixelInspection(receipt.id, caseId);
        return;
    }
    // A bounded historical result may be cited as recorded context. It gains no
    // spatial/timing coverage or artifact permission from an analyst annotation.
    await verifyArtifact(f.source.artifact);
    for (const output of receipt.outputs)
        await verifyArtifact(output);
}
async function validateSelected(caseId: string, r: InvestigatorRecord) {
    if (r.kind === "question") {
        for (const s of r.evidence)
            await verifyArtifact(s.artifact);
        return;
    }
    await verifyArtifact(r.source.artifact);
    await validatedAnchor(caseId, r);
    for (const c of r.citations)
        await validatedCitation(caseId, r, c);
}
export async function readInvestigatorRevision(caseId: string, eventId: string, eventSha256: string): Promise<InvestigatorRecordView> {
    const before = all(readCaseInvestigation(caseId)).find(x => x.event.id === eventId);
    if (!before || before.eventSha256 !== eventSha256)
        return invalid("Selected investigator revision is absent or substituted.", 404);
    await validateSelected(caseId, before.record);
    const after = exactView(caseId, investigatorRevisionRef(before));
    if (!same(after.event, before.event))
        return invalid("Selected revision changed during verification.");
    return after;
}
export async function appendCaseInvestigation(caseId: string, value: unknown): Promise<InvestigatorRecordView> {
    requireCase(caseId);
    const input = parseInvestigatorMutation(value), requestSha256 = investigatorRequestHash(caseId, input);
    const replay = (event: ForensicAuditEvent) => {
        const old = parseInvestigatorEvent(event);
        if (!old || old.requestSha256 !== requestSha256 || !same({
            requestId: old.requestId, previous: old.previous, record: old.record
        }, input))
            return invalid("Request identity already names different content.");
    };
    const before = readCaseInvestigation(caseId), old = all(before).find(x => x.event.id === input.requestId);
    if (old) {
        replay(old.event);
        return old;
    }
    metadataRecord(caseId, input.record, all(before));
    await validateSelected(caseId, input.record);
    const payload = {
        schema: INVESTIGATOR_SCHEMA, ...input, requestSha256
    }, note = canonicalForensicJson(payload);
    if (note.length > L.maxNoteCharacters)
        return invalid("Canonical investigator record exceeds the existing 8,000-character note bound.", 413);
    const event = appendIdempotentForensicAudit(caseId, input.requestId, replay, (audit, at) => {
        const current = project(caseId, audit), vs = all(current);
        metadataRecord(caseId, input.record, vs);
        if (vs.length >= L.maxRevisions)
            return invalid("Case revision bound reached.", 413);
        if (input.previous) {
            const parent = exactView(caseId, input.previous, current);
            if (parent.status !== "CURRENT" || parent.record.kind !== input.record.kind)
                return invalid("Correction/review requires the exact current revision.");
            if (parent.record.kind === "finding" && input.record.kind === "finding" && !same(parent.record.source, input.record.source))
                return invalid("A correction cannot replace its source original.");
        }
        else if (vs.some(x => x.record.entityId === input.record.entityId) || new Set(vs.map(x => x.record.entityId)).size >= L.maxEntities)
            return invalid("Initial entity already exists or case entity bound reached.");
        if (input.record.kind === "finding") {
            const q = exactView(caseId, input.record.question, current), prior = input.previous ? exactView(caseId, input.previous, current) : null;
            const preservesFrozenQuestion = prior?.record.kind === "finding" && same(prior.record.question, input.record.question);
            if (q.status !== "CURRENT" && !preservesFrozenQuestion)
                return invalid("Question was revised; explicitly select its current revision.");
        }
        const result: ForensicAuditEvent = {
            id: input.requestId, caseId, kind: input.previous ? "supersession" : "human-note", actor: "local-analyst", at, subjectId: input.previous?.eventId ?? caseId, details: {
                note, supersedes: input.previous?.eventId ?? null
            }
        };
        parseInvestigatorEvent(result);
        return result;
    });
    return exactView(caseId, {
        entityId: input.record.entityId, eventId: event.id, eventSha256: forensicHash(event)
    });
}
/** Reserve this typed schema and its correction parents from the ordinary-note writer. */
export function assertOrdinaryInvestigatorNote(caseId: string, note: string, supersedes: string | null): void {
    if (isInvestigatorNote(note))
        return invalid("Use the investigator workflow to publish a structured question/finding.", 400);
    if (supersedes) {
        const event = listCaseAudit(caseId).find(e => e.id === supersedes);
        if (event && isInvestigatorNote(event.details.note))
            return invalid("Use the investigator workflow to correct/review its governed record.", 409);
    }
}
