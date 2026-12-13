"use client";
import { useRef, useState } from "react";
import { stopPlanningJob, viewUrl } from "@/lib/api-client";
import { Button, PanelTitle, Select, Textarea } from "@/components/ui/primitives";
import type { DirectorQualityFeedbackMeaning, DirectorQualityReviewReading } from "@/lib/director/quality-review-types";
import { DIRECTOR_QUALITY_CANNOT_FINISH, DIRECTOR_QUALITY_FINISH_NEXT, DIRECTOR_QUALITY_STOPPING, PICTURE_READER_SERVICE_PAGE, directorQualityFinishable, directorQualityIncompleteHeadline, directorQualityInspectedFrames, directorQualityNotReviewed, directorQualityStopHeadline, directorQualityUnfinished, directorQualityWorkId } from "@/lib/director/quality-review-stop";

const classification = {
  "rendering-defect": "Rendering defect",
  "authored-coverage-gap": "Authored coverage gap",
  inconclusive: "Inconclusive",
} as const;
const time = (seconds: number) => `${Math.floor(Math.max(0, seconds) / 60).toString().padStart(2, "0")}:${(Math.max(0, seconds) % 60).toFixed(3).padStart(6, "0")}`;
const meanings = {
  "incorrect-observation": "Incorrect observation",
  "correct-action": "Correct observation requiring action",
  expected: "Correct observation, expected / not applicable",
  "missing-observation": "Reported missing observation · unverified",
  "calibration-specimen": "Intentional calibration specimen",
} as const;
const detectionLabels = { unassessed: "Unassessed", disputed: "Disputed", confirmed: "Confirmed by feedback", "user-reported-unverified": "User-reported · unverified", "agent-reported-unverified": "Agent-reported · unverified", conflict: "Conflicting feedback" } as const;
const recommendationLabels = { "original-proposal": "Original proposal · unassessed", withheld: "Withheld pending evidence", "proposal-only": "Action proposal only", "no-action": "No action", "preserve-specimen": "Preserve as a calibration specimen", "needs-evidence": "Needs evidence", conflict: "Conflicting feedback · no action" } as const;

/** Annotation uses the existing feedback route; it cannot save, accept or render creative work. */
function QualityFeedbackForm({ reading, findingId, onRecorded }: {
  readonly reading: DirectorQualityReviewReading;
  readonly findingId: string | null;
  readonly onRecorded: (reading: DirectorQualityReviewReading) => void;
}) {
  const [meaning, setMeaning] = useState<DirectorQualityFeedbackMeaning | "">(findingId === null ? "missing-observation" : "");
  const [actor, setActor] = useState<"human" | "agent">("human");
  const [note, setNote] = useState("");
  const [sourceId, setSourceId] = useState("");
  const [frameId, setFrameId] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const replay = useRef<{ signature: string; requestId: string } | null>(null);
  const report = reading.report;
  if (!report) return null;
  const key = findingId ?? "missing-observation";
  const finding = report.findings.find(item => item.id === findingId);
  const assessment = reading.feedback?.assessments.find(item => item.findingId === findingId);
  const conflict = assessment?.disposition === "conflict";
  const valid = !!meaning && !!note.trim() && !conflict && (findingId !== null || !!sourceId);
  async function submit(event: { preventDefault(): void }) {
    event.preventDefault();
    if (!valid || busy || !report) return;
    const sourceIds = finding ? [...new Set(report.requirements.filter(item => finding.requirementIds.includes(item.id)).map(item => item.sourceId))] : [sourceId];
    const activeFeedbackId = finding && assessment?.feedbackIds.length === 1 ? assessment.feedbackIds[0] : null;
    const payload = { projectId: reading.projectId, sourceSha: reading.sourceSha, reportRequestId: report.requestId, findingId,
      meaning, note: note.trim(), frameIds: finding ? [...finding.evidenceFrameIds] : frameId ? [frameId] : [], sourceIds, actor,
      ...(activeFeedbackId ? { supersedesId: activeFeedbackId } : {}) };
    const signature = JSON.stringify(payload);
    if (replay.current?.signature !== signature) replay.current = { signature, requestId: crypto.randomUUID() };
    setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/director/feedback", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ quality: { requestId: replay.current.requestId, ...payload } }) });
      const result = await response.json();
      if (!response.ok) throw new Error(typeof result.error === "string" ? result.error : "Feedback was refused; no annotation was applied.");
      const updated = result.qualityReview as DirectorQualityReviewReading | undefined;
      if (!updated || updated.projectId !== reading.projectId || updated.sourceSha !== reading.sourceSha || updated.report?.requestId !== report.requestId) throw new Error("The feedback response does not match this exact report. Refresh before relying on it.");
      // Cached requests share one immutable report. Keep this displayed
      // request's identity while refreshing only its assessment and freshness.
      onRecorded({ ...reading, feedback: updated.feedback, stale: updated.stale, error: updated.error });
      setMessage("Feedback recorded against this exact evidence. No creative change or generation was performed.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Feedback could not be recorded."); }
    finally { setBusy(false); }
  }
  return <details className="rounded border border-line p-2">
    <summary className="focusable cursor-pointer text-accent">{findingId === null ? "Report a missed observation" : "Assess this observation and recommendation"}</summary>
    <form aria-label={findingId === null ? "Report a missed observation" : `Feedback for ${key}`} onSubmit={submit} className="mt-2 space-y-2">
      <p className="text-muted">Detection accuracy and recommendation usefulness are separate. Thumbs rate usefulness; they do not verify pixels or accept media.</p>
      {!!assessment?.feedbackIds.length && <p className="text-muted">This reassesses the exact finding; previous feedback remains history.</p>}
      {findingId !== null && <label className="block">Observation assessment
        <Select size="sm" aria-label={`Observation assessment for ${key}`} value={meaning} onChange={event => setMeaning(event.target.value as DirectorQualityFeedbackMeaning)} className="mt-1" required>
          <option value="">Choose what the feedback means…</option>
          {Object.entries(meanings).filter(([value]) => value !== "missing-observation").map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </Select>
      </label>}
      {findingId === null && <>
        <p className="text-muted">This records a reported, unverified omission; it does not add a model finding.</p>
        <label className="block">Exact source
          <Select size="sm" aria-label="Source for missing observation" value={sourceId} onChange={event => setSourceId(event.target.value)} className="mt-1" required>
            <option value="">Choose the relevant requirement or reference…</option>
            {report.sources.map(source => <option key={source.id} value={source.id}>{source.kind} · {source.sourcePath}</option>)}
          </Select>
        </label>
        {!!report.frames.length && <label className="block">Sampled frame, if visual evidence
          <Select size="sm" aria-label="Frame for missing observation" value={frameId} onChange={event => setFrameId(event.target.value)} className="mt-1">
            <option value="">No frame · authored coverage concern</option>
            {report.frames.map(frame => <option key={frame.id} value={frame.id}>Movie {time(frame.movieSeconds)} · Run {frame.runId}</option>)}
          </Select>
        </label>}
      </>}
      <label className="block">Feedback author
        <Select size="sm" aria-label={`Feedback author for ${key}`} value={actor} onChange={event => setActor(event.target.value as "human" | "agent")} className="mt-1">
          <option value="human">Owner / human</option><option value="agent">Simulated filmmaker / agent</option>
        </Select>
      </label>
      <label className="block">Reason and evidence
        <Textarea aria-label={`Feedback note for ${key}`} value={note} onChange={event => setNote(event.target.value)} className="mt-1" rows={3} maxLength={2000} required />
      </label>
      {conflict && <p role="alert" className="text-warm">Conflicting feedback is preserved. No prior assessment is selected automatically.</p>}
      {reading.stale && <p className="text-muted">Annotation applies to this historical evidence only; it cannot qualify the current movie.</p>}
      <button type="submit" disabled={!valid || busy} className="focusable rounded border border-line px-2 py-1 disabled:opacity-50">{busy ? "Recording feedback…" : "Record feedback"}</button>
      {message && <p role="status" className="text-muted">{message}</p>}
    </form>
  </details>;
}

/** One evidence projection shared by the project conversation and Operations Glass Box. */
/** A 40-Shot movie can have well over a hundred findings; each is a form and its frames. */
export const QUALITY_FINDINGS_SHOWN = 24;
export function DirectorQualityReviewCard({ reading: initialReading, historical = false, onFinish, disabled = false }: {
  readonly reading: DirectorQualityReviewReading;
  readonly historical?: boolean;
  /** Sends the artist's own request to finish this review. Absent where there is no conversation to send it in. */
  readonly onFinish?: () => void | Promise<void>;
  readonly disabled?: boolean;
}) {
  const [recorded, setRecorded] = useState<{ base: DirectorQualityReviewReading; reading: DirectorQualityReviewReading } | null>(null);
  const reading = recorded?.base === initialReading ? recorded.reading : initialReading;
  const onRecorded = (updated: DirectorQualityReviewReading) => setRecorded({ base: initialReading, reading: updated });
  const [findingsShown, setFindingsShown] = useState(QUALITY_FINDINGS_SHOWN);
  const [stop, setStop] = useState<{ requestId: string; message: string; failed: boolean } | null>(null);
  async function stopReview() {
    const say = (message: string, failed = false) => setStop({ requestId: reading.requestId, message, failed });
    say(`${DIRECTOR_QUALITY_STOPPING}.`);
    try { if (!(await stopPlanningJob(directorQualityWorkId(reading))).killed) say("This review has already ended. Refresh the conversation to see it."); }
    catch (error) { say(error instanceof Error ? error.message : "The review could not be stopped.", true); }
  }
  const report = reading.report;
  if (report && (report.projectId !== reading.projectId || report.sourceSha !== reading.sourceSha)) {
    return <section aria-label="Director quality review" role="alert" className="mt-3 rounded-xl border border-danger/40 p-3 text-xs">The quality report does not match its recorded project sources. No quality claim can be displayed.</section>;
  }
  const pending = reading.status === "queued" || reading.status === "running";
  // A review the picture reader stopped says so first, in words, with where to start it (Four Seasons take 6).
  const stopped = report?.stopped ?? null, stopHeadline = directorQualityStopHeadline(report);
  const incomplete = directorQualityIncompleteHeadline(report), inspected = report ? directorQualityInspectedFrames(report).length : 0;
  // Missing parts of the current movie's review: what to do about them is said with them, never left to be worked out.
  const unfinished = !reading.stale && (!historical || !!onFinish) && directorQualityUnfinished(reading), finishable = unfinished && (!report || directorQualityFinishable(report));
  const frames = new Map(report?.frames.map(frame => [frame.id, frame]) ?? []);
  const requirements = new Map(report?.requirements.map(requirement => [requirement.id, requirement]) ?? []);
  const sources = new Map(report?.sources.map(source => [source.id, source]) ?? []);
  const shotLabel = (id: string) => {
    const shot = report?.shots.find(row => row.shotId === id);
    if (!shot && id.startsWith("board-panel:")) return "A Board panel with no Shot yet";
    return shot ? `Shot ${shot.number} · ${shot.label}` : id;
  };
  return <section aria-label="Director quality review" data-quality-request-id={reading.requestId} className="mt-3 space-y-3 rounded-xl border border-accent/30 p-3 text-xs">
    <PanelTitle>Director quality review · {reading.scope === "movie" ? "Movie" : "Story coverage"}</PanelTitle>
    {stopped && stopHeadline ? <div role="alert" className="space-y-1">
      <p className="font-semibold text-warm">{stopHeadline}</p>
      {stopped.reason !== "cancelled" && <p>Start the VLM on <a href={PICTURE_READER_SERVICE_PAGE} className="focusable text-accent underline underline-offset-2">System</a>, then ask the Director to review the movie again.</p>}
      {stopped.reason !== "cancelled" && <p className="text-2xs text-muted">{stopped.reason === "reader-not-started" ? "Why it could not be started" : `Error at ${stopped.passId}`}: {stopped.error}</p>}
    </div> : <p role="status">{reading.status} · {reading.phase}</p>}
    {report && (incomplete || stopped && directorQualityNotReviewed(report).length > 0) && <div role={incomplete ? "alert" : undefined} className="space-y-1">
      {incomplete && <p className="font-semibold text-warm">{incomplete}</p>}
      <details><summary className="focusable cursor-pointer text-accent">What was not reviewed, and why</summary>
        <ul className="mt-1 list-disc space-y-1 pl-4 text-muted">{directorQualityNotReviewed(report).map((row, index) => <li key={index}>{row.area === "footage" ? "Footage" : "Story coverage"}: {row.what}. {row.reason}</li>)}</ul>
      </details>
    </div>}
    {unfinished && <div className="space-y-2">
      {finishable && onFinish && <Button size="sm" variant="primary" disabled={disabled} onClick={() => void onFinish()}>Finish this review</Button>}
      <p className="text-muted">{!finishable ? DIRECTOR_QUALITY_CANNOT_FINISH : onFinish ? DIRECTOR_QUALITY_FINISH_NEXT : "Ask the Director to review the movie again to finish it."}</p>
    </div>}
    {(historical || reading.stale) && <p className="text-warm">{reading.stale ? "Earlier sources · this review does not qualify the current movie." : "Recorded review · its original evidence is preserved."}</p>}
    {pending && <div className="space-y-2">
      <p className="text-muted">The existing governed reviewer is reading the sources. Progress updates here after refresh or reconnect; no creative changes or retakes are authorized.</p>
      {stop?.requestId === reading.requestId && !stop.failed ? <p role="status" className="text-muted">{stop.message}</p>
        : reading.phase !== DIRECTOR_QUALITY_STOPPING && <Button size="xs" onClick={() => void stopReview()}>Stop this review</Button>}
      {stop?.requestId === reading.requestId && stop.failed && <p role="alert" className="text-danger">{stop.message}</p>}
    </div>}
    {reading.error && <p role="alert" className="text-danger">{reading.error}</p>}
    {report && <>
      <p>{report.findings.length} findings · {report.requirements.length} recorded requirements · {inspected} sampled frames. Review completion is not artistic acceptance or quality qualification.</p>
      {reading.feedback?.usefulness && (reading.feedback.usefulness.reward !== null || reading.feedback.usefulness.note) && <p className="text-muted">Overall recommendation usefulness: {reading.feedback.usefulness.reward === 1 ? "Rated helpful" : reading.feedback.usefulness.reward === -1 ? "Rated unhelpful" : "Not rated"}{reading.feedback.usefulness.note ? ` · ${reading.feedback.usefulness.note}` : ""}. This does not assess detection accuracy or dismiss individual findings.</p>}
      {!inspected && !stopped && <p className="text-warm">Story coverage only · No visual inspection was performed. This report does not qualify the footage.</p>}
      {!report.findings.length && !stopped && <p className="text-muted">No grounded finding was recorded in the observed evidence. This does not prove that the movie is free of defects; inspect the limitations and omissions below.</p>}
      {stopped && <p className="text-muted">Feedback is not taken on a stopped review: it is not this movie&apos;s evidence. A new review of the movie can be assessed.</p>}
      <div className="space-y-3">{report.findings.slice(0, findingsShown).map((finding, index) => {
        const evidence = finding.evidenceFrameIds.flatMap(id => frames.has(id) ? [frames.get(id)!] : []);
        const cited = finding.requirementIds.flatMap(id => requirements.has(id) ? [requirements.get(id)!] : []);
        const assessment = reading.feedback?.assessments.find(item => item.findingId === finding.id);
        const feedback = reading.feedback?.events.filter(item => item.findingId === finding.id) ?? [];
        return <details key={finding.id} aria-label={`Quality finding ${index + 1}`} className="rounded-lg border border-line p-2">
          <summary className="focusable cursor-pointer text-fg">
            <span className="font-semibold">{classification[finding.classification]}</span>
            {evidence[0] && <span className="ml-2 text-2xs text-muted">Movie {time(evidence[0].movieSeconds)}</span>}
            <span className="mt-1 block truncate text-muted">{finding.observed}</span>
          </summary>
          <div className="mt-2 space-y-2">
          <p className="text-muted">{finding.confidence} confidence · {finding.shotIds.length ? finding.shotIds.map(shotLabel).join("; ") : "Sequence and story coverage"}</p>
          <p><strong>Observed:</strong> {finding.observed}</p>
          {cited.map(requirement => <div key={requirement.id}>
            <p><strong>Source requirement:</strong> {requirement.feature}</p>
            {requirement.quote && <blockquote className="mt-1 border-l border-accent/50 pl-2 whitespace-pre-wrap">{requirement.quote}</blockquote>}
            <p className="mt-1 text-2xs text-muted">Source: {sources.get(requirement.sourceId)?.sourcePath ?? requirement.sourceId}</p>
          </div>)}
          {!cited.length && <p className="text-warm">No exact requirement citation is available for this finding.</p>}
          {evidence.length ? <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">{evidence.map(frame => <figure key={frame.id} aria-label={`Evidence frame ${frame.id}`}>
            <a href={viewUrl(frame.ref)} target="_blank" rel="noreferrer" className="focusable block"><img src={viewUrl(frame.ref, { width: 640 })} alt={`${shotLabel(frame.shotId)}, source ${time(frame.sourceSeconds)}, movie ${time(frame.movieSeconds)}`} className="aspect-video w-full rounded bg-black object-contain" loading="lazy" /></a>
            <figcaption className="mt-1">Movie {time(frame.movieSeconds)} · Shot local {time(frame.sourceSeconds)} · source frame {frame.sourceFrame}</figcaption>
            <details className="mt-1"><summary className="focusable cursor-pointer text-2xs text-accent">Frame and Run identity</summary>
              <p className="mt-1 break-all text-2xs">Project: {frame.projectId}<br />Shot: {frame.shotId}<br />Run: {frame.runId}<br />Clip SHA-256: {frame.artifactSha256}<br />Frame SHA-256: {frame.sha256}</p>
            </details>
          </figure>)}</div> : <p className="text-muted">{finding.classification === "authored-coverage-gap" || !finding.runIds.length ? "This finding compares authored story coverage; it is not a claim about an unseen rendered action." : "No sampled-frame observation supports a stronger visual claim here."}</p>}
          <p className="text-muted"><strong>Detection accuracy:</strong> {detectionLabels[assessment?.detection ?? "unassessed"]}</p>
          <p className="text-accent"><strong>Original proposed {finding.correction.kind} correction:</strong> {finding.correction.text}</p>
          <p><strong>Current recommendation:</strong> {recommendationLabels[assessment?.recommendation ?? "original-proposal"]}{assessment?.reason ? ` · ${assessment.reason}` : ""}</p>
          <p className="text-muted">Recommendation usefulness is separate from observation accuracy. The original observation and proposal remain preserved.</p>
          <p className="text-muted">{!assessment || assessment.recommendation === "original-proposal" || assessment.recommendation === "proposal-only" ? "Proposal only · tell the Director which exact change to prepare. Nothing was saved or rendered." : "The original proposal is preserved as history. This assessment authorizes no creative correction or generation."}</p>
          {feedback.map(event => <p key={event.id} className="text-muted">{meanings[event.meaning]} · {event.actor === "agent" ? "Simulated filmmaker / agent" : "Owner / human"}: {event.note}{event.supersedesId ? " · Revises an earlier feedback annotation; history preserved." : ""}</p>)}
          {!stopped && <QualityFeedbackForm key={`${report.requestId}:${finding.id}`} reading={reading} findingId={finding.id} onRecorded={onRecorded} />}
          {!!finding.limitations.length && <ul className="list-disc space-y-1 pl-4 text-muted">{finding.limitations.map(limit => <li key={limit}>{limit}</li>)}</ul>}
          <details><summary className="focusable cursor-pointer text-2xs text-accent">Finding provenance</summary>
            <p className="mt-1 break-all text-2xs">Finding: {finding.id}<br />Project: {finding.projectId}<br />Runs: {finding.runIds.join(", ") || "No rendered Run evaluated"}<br />Requirements: {finding.requirementIds.join(", ") || "None recorded"}</p>
          </details>
          </div>
        </details>;
      })}</div>
      {report.findings.length > findingsShown && <Button size="xs" variant="ghost" onClick={() => setFindingsShown(count => count + QUALITY_FINDINGS_SHOWN)}>
        Show {Math.min(QUALITY_FINDINGS_SHOWN, report.findings.length - findingsShown)} more of {report.findings.length - findingsShown} findings</Button>}
      {(reading.feedback?.events.filter(event => event.findingId === null) ?? []).map(event => <p key={event.id} className="text-muted">{meanings[event.meaning]} · {event.actor === "agent" ? "Simulated filmmaker / agent" : "Owner / human"}: {event.note}</p>)}
      {!stopped && <QualityFeedbackForm key={`${report.requestId}:missing`} reading={reading} findingId={null} onRecorded={onRecorded} />}
      {report.authoredCoverage?.requirements.some(row => row.shotIds) && <details><summary className="focusable cursor-pointer text-accent">Where the plan shows what the story requires</summary>
        <p className="mt-1 text-muted">Read from the planned words of {report.authoredCoverage.sequence.length} Shots. It says nothing about what was rendered.</p>
        <ul className="mt-1 list-disc space-y-1 pl-4">{report.authoredCoverage.requirements.map(row => <li key={row.requirementId}>{requirements.get(row.requirementId)?.feature ?? row.requirementId}: {row.shotIds === null ? "not settled, a part was not read" : row.shotIds.length ? row.shotIds.map(shotLabel).join("; ") : "no Shot's words"}</li>)}</ul>
      </details>}
      <details><summary className="focusable cursor-pointer text-accent">Recorded sources and instrument limitations</summary>
        {!!report.limitations.length && <ul className="mt-2 list-disc space-y-1 pl-4">{report.limitations.map(limit => <li key={limit}>{limit}</li>)}</ul>}
        {!!report.omissions.length && <div className="mt-2"><p className="font-semibold text-warm">Evidence not observed</p><ul className="list-disc space-y-1 pl-4">{report.omissions.map(omission => <li key={omission}>{omission}</li>)}</ul></div>}
        {report.sources.map(source => <details key={source.id} className="mt-2 rounded border border-line p-2"><summary className="focusable cursor-pointer">{source.kind} · {source.sourcePath}</summary>
          {!!source.text && <p className="mt-1 whitespace-pre-wrap">{source.text}</p>}
          {source.ref && source.kind === "reference" && <a href={viewUrl(source.ref)} target="_blank" rel="noreferrer" className="focusable block"><img src={viewUrl(source.ref, { width: 640 })} alt={`Bound reference ${source.sourcePath}`} loading="lazy" className="mt-2 max-h-64 w-full object-contain" /></a>}
          <p className="mt-1 break-all text-2xs text-muted">Source: {source.id}<br />SHA-256: {source.sha256}<br />Shot: {source.shotId ?? "Project"}<br />Run: {source.runId ?? "No Run"}</p>
        </details>)}
      </details>
      <details><summary className="focusable cursor-pointer text-accent">How the review reached these findings</summary>
        {report.passes.map(pass => <details key={pass.id} className="mt-2 rounded border border-line p-2"><summary className="focusable cursor-pointer">{pass.kind} · {pass.status} · {(pass.durationMs / 1000).toFixed(1)}s</summary>
          <p className="mt-1 break-all text-2xs">Pass: {pass.id}<br />Model: {pass.model ?? "No model observation"}<br />Input SHA-256: {pass.inputSha256}</p>
          {pass.error && <p className="mt-1 text-danger">{pass.error}</p>}
          {!!pass.omissions.length && <ul className="mt-1 list-disc pl-4">{pass.omissions.map(omission => <li key={omission}>{omission}</li>)}</ul>}
          {pass.rawResponse && <pre className="mt-2 whitespace-pre-wrap break-words text-2xs">{pass.rawResponse}</pre>}
        </details>)}
      </details>
    </>}
    <details><summary className="focusable cursor-pointer text-2xs text-accent">Recorded quality review identity</summary>
      <p className="mt-1 break-all text-2xs text-muted">Project: {reading.projectId}<br />Request: {reading.requestId}<br />Source SHA-256: {reading.sourceSha}<br />Requested: {reading.requestedAt}<br />Completed: {reading.completedAt ?? "Not complete"}</p>
    </details>
  </section>;
}
