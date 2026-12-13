"use client";

import { useEffect, useState } from "react";

import { Portal } from "@/components/ui/portal";
import {
  Badge,
  Button,
  Heading,
  OVERLAY,
  PANEL_2,
  PanelTitle,
  Select,
  Spinner,
  Textarea,
  TextInput,
} from "@/components/ui/primitives";
import {
  adoptProjectKeyframeConditionedRun,
  getProjectKeyframeConditionedQualification,
  getProjectKeyframeConditionedRunOutput,
  getRenderStatusRaw,
  qualifyProjectKeyframeConditionedRun,
  reviewProjectKeyframeConditionedRun,
  viewUrl,
} from "@/lib/api-client";
import type {
  ProjectKeyframeConditionedQualificationProjection,
} from "@/lib/projects/project-keyframe-conditioned-qualification-contract";
import {
  PROJECT_KEYFRAME_CONDITIONED_REVIEW_QUESTIONS,
  type ProjectKeyframeConditionedReviewAnswers,
  type ProjectKeyframeConditionedReviewQuestionId,
  type ProjectKeyframeConditionedReviewResponse,
} from "@/lib/projects/project-keyframe-conditioned-review-contract";
import type { ProjectKeyframeConditionedRunOutputProjection } from "@/lib/projects/project-keyframe-conditioned-run-output";
import { resolveProjectKeyframeConditionedReference } from "@/lib/projects/project-keyframe-conditioned-source";
import type { Project, Shot } from "@/lib/projects/types";
import { cn } from "@/lib/utils";

/** The explicit character action chooses its image without changing the drawing lane. */
export function ProjectKeyframeConditionedSourcePicker({
  project, shot, disabled, onChange,
}: {
  project: Project;
  shot: Shot;
  disabled: boolean;
  onChange: (view: "source" | "body") => void;
}) {
  const current = resolveProjectKeyframeConditionedReference(project, shot);
  const body = resolveProjectKeyframeConditionedReference(project, { ...shot, conditionedReferenceView: "body" });
  const label = current.view === "body" ? "Full Body" : "Selected source";
  return (
    <div className={cn(PANEL_2, "flex w-full items-start gap-3 p-3")}>
      {current.artifact && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={viewUrl(current.artifact.ref)}
          alt={`Character still reference · ${label}`}
          className="h-24 w-20 shrink-0 rounded border border-line bg-black/50 object-contain"
        />
      )}
      <div className="min-w-0 space-y-1.5">
        <label className="block text-xs font-medium text-fg">
          Character still reference
          <Select
            aria-label="Character still reference"
            className="mt-1"
            value={current.view}
            disabled={disabled}
            onChange={(event) => onChange(event.target.value as "source" | "body")}
          >
            <option value="source">Selected source</option>
            <option value="body" disabled={!body.eligible}>Full Body</option>
          </Select>
        </label>
        <p className="text-meta leading-relaxed text-muted">
          Used by Generate keyframe with this character. Saved when you save or generate.
        </p>
        {!body.eligible && <p className="text-meta leading-relaxed text-warm">{body.reason}</p>}
        {!current.eligible && current.reason !== body.reason && (
          <p className="text-meta leading-relaxed text-warm">{current.reason}</p>
        )}
      </div>
    </div>
  );
}

interface ProjectKeyframeConditionedWorkbenchProps {
  projectId: string;
  shotId: string;
  runId: string;
  /**
   * Is this Run's image ALREADY the Shot's keyframe?
   *
   * Since 2026-08-25 a conditioned Run adopts directly once its output verifies
   * against the receipt, so by the time a producer opens this workbench the
   * answer is normally yes. The panel knows it from the Shot; the run-output
   * projection does not, because it is a pure evidence projection over the
   * ledger and deliberately never reads current project state.
   *
   * It matters because the copy and the adoption section below were written for
   * a lane where nothing reached the Shot without a ceremony. Left unchanged
   * they would tell a producer their keyframe is untouched while looking at it.
   */
  keyframeIsCurrent: boolean;
  onClose: () => void;
  onAdopted: (shot: Shot) => void;
}

type ReviewAnswerDraft = Record<
  ProjectKeyframeConditionedReviewQuestionId,
  ProjectKeyframeConditionedReviewResponse | ""
>;

function emptyReviewAnswers(): ReviewAnswerDraft {
  return Object.fromEntries(
    PROJECT_KEYFRAME_CONDITIONED_REVIEW_QUESTIONS.map(({ id }) => [id, ""]),
  ) as ReviewAnswerDraft;
}

function exactReviewAnswers(
  value: ReviewAnswerDraft,
): ProjectKeyframeConditionedReviewAnswers | null {
  if (PROJECT_KEYFRAME_CONDITIONED_REVIEW_QUESTIONS.some(({ id }) => !value[id])) {
    return null;
  }
  return Object.freeze({ ...value }) as ProjectKeyframeConditionedReviewAnswers;
}

function EvidenceRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-line/70 bg-[#060916] px-3 py-2">
      <dt className="text-3xs uppercase tracking-wider text-muted">{label}</dt>
      <dd className="mt-1 break-all font-mono text-2xs text-fg">{value}</dd>
    </div>
  );
}

/**
 * Explicit review/qualification/adoption cockpit for one conditioned
 * project-keyframe Run. Mounting and polling are read-only. All three producer
 * actions remain separate, and none can queue another render.
 */
export function ProjectKeyframeConditionedWorkbench({
  projectId,
  shotId,
  runId,
  onClose,
  keyframeIsCurrent,
  onAdopted,
}: ProjectKeyframeConditionedWorkbenchProps) {
  const [output, setOutput] =
    useState<ProjectKeyframeConditionedRunOutputProjection | null>(null);
  const [qualification, setQualification] =
    useState<ProjectKeyframeConditionedQualificationProjection | null>(null);
  const [qualificationError, setQualificationError] = useState<string | null>(null);
  const [phase, setPhase] = useState<string>("reading");
  /*
   * LIVE ELAPSED, same pattern as shot-card.
   *
   * This lane loads Qwen-Image-Edit (~29 GB) before it samples anything, so a
   * producer watches a bare spinner for minutes. Without a clock that reads as
   * hung, and the honest report is "it never finished" for a run that was
   * loading normally. The number is the whole fix: a moving counter is the
   * difference between waiting and not knowing.
   */
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"review" | "qualify" | "adopt" | null>(null);
  const [reviewerId, setReviewerId] = useState("");
  const [reviewNote, setReviewNote] = useState("");
  const [reviewAnswers, setReviewAnswers] = useState<ReviewAnswerDraft>(() =>
    emptyReviewAnswers()
  );
  const [adopterId, setAdopterId] = useState("");
  const [adoptionConfirmed, setAdoptionConfirmed] = useState(false);
  const [issuerId, setIssuerId] = useState("");
  const [qualificationConfirmed, setQualificationConfirmed] = useState(false);
  const readingSavedRun = keyframeIsCurrent || phase === "reading"
    || phase === "completed" || phase === "candidate-ready";

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  useEffect(() => {
    if (output || error) return;
    const start = Date.now();
    const tick = setInterval(
      () => setElapsed(Math.round((Date.now() - start) / 1000)),
      1000,
    );
    return () => clearInterval(tick);
  }, [output, error]);

  useEffect(() => {
    let current = true;
    let timer: number | null = null;

    async function read(): Promise<void> {
      try {
        const status = await getRenderStatusRaw(runId);
        if (!current) return;
        setPhase(status.phase);
        if (status.phase === "candidate-ready" || status.phase === "completed") {
          const next = await getProjectKeyframeConditionedRunOutput(
            projectId,
            shotId,
            runId,
          );
          if (current) {
            setOutput(next);
            setPhase(next.status);
            if (next.review?.reviewerId) {
              setAdopterId(next.review.reviewerId);
              setIssuerId(next.review.reviewerId);
            }
          }
          try {
            const nextQualification =
              await getProjectKeyframeConditionedQualification(
                projectId,
                shotId,
                runId,
              );
            if (current) {
              setQualification(nextQualification);
              setQualificationError(null);
            }
          } catch (caught) {
            if (current) {
              setQualificationError(
                caught instanceof Error
                  ? caught.message
                  : "Could not read exact-scope qualification state.",
              );
            }
          }
          return;
        }
        if (status.phase === "failed" || status.phase === "unknown") {
          setError(status.error ?? "The conditioned keyframe Run did not complete.");
          return;
        }
        timer = window.setTimeout(() => void read(), 2_500);
      } catch (caught) {
        if (current) {
          setError(
            caught instanceof Error
              ? caught.message
              : "Could not read the conditioned keyframe Run.",
          );
        }
      }
    }

    void read();
    return () => {
      current = false;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [projectId, runId, shotId]);

  const completeAnswers = exactReviewAnswers(reviewAnswers);
  const canReview =
    !!output
    && !output.review
    && !!completeAnswers
    && !!reviewerId.trim()
    && !busy;
  const canAdopt =
    !!output?.review
    && output.review.verdict === "pass"
    && output.review.disposition === "approved"
    && !output.adoption
    && adoptionConfirmed
    && !!adopterId.trim()
    && !busy;
  const canQualify =
    !!output?.review
    && output.review.verdict === "pass"
    && output.review.disposition === "approved"
    && qualification?.resolution.kind === "candidate"
    && qualificationConfirmed
    && !!issuerId.trim()
    && !busy;

  async function recordReview(): Promise<void> {
    if (!canReview || !output || !completeAnswers) return;
    setBusy("review");
    setError(null);
    try {
      const next = await reviewProjectKeyframeConditionedRun({
        output,
        reviewerId: reviewerId.trim(),
        answers: completeAnswers,
        note: reviewNote.trim() || null,
      });
      setOutput(next);
      setPhase(next.status);
      if (next.review?.reviewerId) setAdopterId(next.review.reviewerId);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Could not record the conditioned keyframe Human Review.",
      );
    } finally {
      setBusy(null);
    }
  }

  async function adoptReviewedOutput(): Promise<void> {
    if (!canAdopt || !output) return;
    setBusy("adopt");
    setError(null);
    try {
      const result = await adoptProjectKeyframeConditionedRun({
        output,
        adopterId: adopterId.trim(),
      });
      onAdopted(result.shot);
      onClose();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Could not adopt the reviewed conditioned keyframe output.",
      );
    } finally {
      setBusy(null);
    }
  }

  async function qualifyReviewedOutput(): Promise<void> {
    if (!canQualify || !output) return;
    setBusy("qualify");
    setError(null);
    try {
      const result = await qualifyProjectKeyframeConditionedRun({
        output,
        issuerId: issuerId.trim(),
        humanQualificationAttestation: true,
      });
      setQualification(result);
      setQualificationConfirmed(false);
      setQualificationError(null);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Could not qualify the reviewed conditioned keyframe output.",
      );
    } finally {
      setBusy(null);
    }
  }

  return (
    <Portal>
      <div
        className="fixed inset-0 z-50 grid place-items-center bg-black/85 p-3 sm:p-5"
        onClick={onClose}
        role="presentation"
      >
        <section
          role="dialog"
          aria-modal="true"
          aria-labelledby="conditioned-keyframe-workbench-title"
          className={cn(OVERLAY, "flex max-h-[calc(100vh-2rem)] w-full max-w-6xl flex-col overflow-hidden")}
          onClick={(event) => event.stopPropagation()}
        >
          <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="warm">Recipe Candidate</Badge>
                <Badge tone="accent">Experiment</Badge>
                <Badge tone={output?.adoption || keyframeIsCurrent ? "good" : "muted"}>
                  {keyframeIsCurrent && !output?.adoption
                    ? "current keyframe"
                    : output?.status ?? phase}
                </Badge>
              </div>
              <Heading
                id="conditioned-keyframe-workbench-title"
                as="h2" className="mt-2"
              >
                Conditioned Qwen keyframe review
              </Heading>
              {/*
                * The three-actions paragraph now waits for something to act on.
                *
                * It was rendered before the image existed, so the first thing a
                * producer read was governance for buttons that were not on
                * screen yet. The rule it states is real and stays visible the
                * moment there IS a Candidate -- it is the answer to "did this
                * replace my keyframe?", which is only a question once one exists.
                */}
              {/*
                * The copy forks on whether the image is already the Shot's.
                *
                * Both of the old sentences said the Shot was untouched, which
                * was true only while review gated adoption. A Run now delivers
                * its keyframe on success, so saying "nothing here has touched
                * your Shot" to someone looking at their adopted keyframe would
                * be the app stating something it knows to be false.
                */}
              <p className="mt-1 max-w-4xl text-meta leading-relaxed text-muted">
                {keyframeIsCurrent
                  ? "This image is already this Shot's keyframe. It was adopted when the run"
                    + " finished, after its bytes were verified against the run receipt."
                    + " Reviewing and qualifying are optional notes and change nothing."
                  : output
                    ? "Compare this against the character's bound source image. Nothing here has"
                      + " touched your Shot: reviewing, qualifying and adopting are three separate"
                      + " actions, and only adopting replaces the Shot's keyframe."
                    : "Reading this Run's character-conditioned keyframe and saved evidence."}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="focusable rounded-md border border-line px-2.5 py-1 text-xs text-muted hover:text-fg"
              aria-label="Close conditioned keyframe workbench"
            >
              Close
            </button>
          </header>

          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4 sm:p-5">
            {!output && !error && (
              // Reading a historical Run is not GPU activity. Wait for actual
              // status before describing a queued or active render.
              <div className={cn(PANEL_2, "p-3")}>
                <div className="flex items-center gap-2 text-xs text-fg">
                  <Spinner />
                  <span>
                    {readingSavedRun ? "Loading saved Run"
                      : phase === "queued" ? "Waiting for the GPU" : "Generating the keyframe"}
                    {" · "}
                    {Math.floor(elapsed / 60)}m {String(elapsed % 60).padStart(2, "0")}s
                  </span>
                </div>
                <p className="mt-1.5 text-meta leading-relaxed text-muted">
                  {readingSavedRun ? "Reading the Run status and its saved output."
                    : phase === "queued" ? "The studio waits for the GPU guardian before loading the image model."
                      : "The Run is active. Its recorded progress is available in the generation receipt."}
                </p>
              </div>
            )}
            {error && (
              <p className="rounded-lg border border-danger/40 bg-danger/10 p-3 text-xs text-danger">
                {error}
              </p>
            )}

            {output && (
              <>
                <div className="grid gap-4 lg:grid-cols-2">
                  <section className={cn(PANEL_2, "p-3")}>
                    <PanelTitle as="h3">
                      Frozen Source Artifact · {output.source.characterName ?? output.source.characterId}
                    </PanelTitle>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={output.source.href}
                      alt="Frozen character Source Artifact"
                      className="mt-3 aspect-video max-h-[420px] w-full rounded-md border border-line bg-black/50 object-contain"
                    />
                    <dl className="mt-3 grid gap-2 sm:grid-cols-2">
                      <EvidenceRow label="Artifact SHA-256" value={output.source.artifactSha256} />
                      <EvidenceRow label="Bytes" value={output.source.byteLength.toLocaleString()} />
                    </dl>
                  </section>

                  <section className="rounded-lg border border-accent/40 bg-accent/5 p-3">
                    <PanelTitle as="h3">
                      Receipt-bound output Candidate
                    </PanelTitle>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={output.output.href}
                      alt="Conditioned project keyframe output Candidate"
                      className="mt-3 aspect-video max-h-[420px] w-full rounded-md border border-line bg-black/50 object-contain"
                    />
                    <dl className="mt-3 grid gap-2 sm:grid-cols-2">
                      <EvidenceRow label="Output SHA-256" value={output.outputReceipt.sha256} />
                      <EvidenceRow label="Candidate SHA-256" value={output.outputCandidateSha256} />
                      <EvidenceRow label="Receipt event" value={output.outputReceipt.eventId} />
                      <EvidenceRow label="Bytes" value={output.outputReceipt.byteLength.toLocaleString()} />
                    </dl>
                  </section>
                </div>

                <section className={cn(PANEL_2, "p-3")}>
                  <div className="grid gap-2 text-2xs md:grid-cols-2">
                    <EvidenceRow label="Run" value={output.runId} />
                    <EvidenceRow label="Source snapshot SHA-256" value={output.sourceSha256} />
                  </div>
                  <a
                    href={output.receiptHref}
                    className="mt-3 inline-block text-xs font-medium text-accent hover:underline"
                  >
                    Open complete generation receipt ↗
                  </a>
                  <p className="mt-2 text-2xs leading-relaxed text-warm">
                    Output existence and hashes are technical evidence, not a quality verdict.
                    Judge the actual pixels at useful scale before recording an answer.
                  </p>
                </section>

                {!output.review && (
                  <section className={cn(PANEL_2, "p-4")}>
                    <PanelTitle as="h3">
                      Human Review · six exact questions
                    </PanelTitle>
                    <p className="mt-2 text-2xs leading-relaxed text-muted">
                      All Yes approves; any No rejects; Unable keeps the result inconclusive.
                      Recording this verdict never adopts the image.
                    </p>
                    <div className="mt-3 space-y-3">
                      {PROJECT_KEYFRAME_CONDITIONED_REVIEW_QUESTIONS.map((question) => (
                        <label
                          key={question.id}
                          className="grid gap-2 rounded-md border border-line/70 bg-[#060916] p-3 lg:grid-cols-[1fr_170px] lg:items-center"
                        >
                          <span className="text-meta leading-relaxed text-fg">
                            {question.question}
                          </span>
                          <Select
                            aria-label={`Response to: ${question.question}`}
                            value={reviewAnswers[question.id]}
                            onChange={(event) =>
                              setReviewAnswers((current) => ({
                                ...current,
                                [question.id]: event.target.value as
                                  | ProjectKeyframeConditionedReviewResponse
                                  | "",
                              }))
                            }
                          >
                            <option value="">Choose…</option>
                            <option value="yes">Yes</option>
                            <option value="no">No</option>
                            <option value="unable">Unable</option>
                          </Select>
                        </label>
                      ))}
                    </div>
                    <div className="mt-3 grid gap-3 lg:grid-cols-2">
                      <label className="text-2xs text-muted">
                        Reviewer identity
                        <TextInput
                          className="mt-1"
                          value={reviewerId}
                          maxLength={200}
                          placeholder="Your name or local producer id"
                          onChange={(event) => setReviewerId(event.target.value)}
                        />
                      </label>
                      <label className="text-2xs text-muted">
                        Review note · optional
                        <Textarea
                          className="mt-1"
                          rows={2}
                          value={reviewNote}
                          maxLength={4_000}
                          onChange={(event) => setReviewNote(event.target.value)}
                        />
                      </label>
                    </div>
                    <Button
                      className="mt-3"
                      variant="primary"
                      size="sm"
                      disabled={!canReview}
                      onClick={() => void recordReview()}
                    >
                      {busy === "review" ? <Spinner /> : null}
                      Record immutable Human Review
                    </Button>
                  </section>
                )}

                {output.review && (
                  <section className={`rounded-lg border p-4 ${
                    output.review.verdict === "pass"
                      ? "border-good/40 bg-good/5"
                      : output.review.verdict === "fail"
                        ? "border-danger/40 bg-danger/5"
                        : "border-warm/40 bg-warm/5"
                  }`}>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={
                        output.review.verdict === "pass"
                          ? "good"
                          : output.review.verdict === "fail"
                            ? "danger"
                            : "warm"
                      }>
                        Human Review · {output.review.verdict}
                      </Badge>
                      <span className="text-2xs text-muted">
                        {output.review.reviewerId} · {output.review.recordedAt}
                      </span>
                    </div>
                    {output.review.note && (
                      <p className="mt-2 text-xs leading-relaxed text-fg">
                        {output.review.note}
                      </p>
                    )}
                    <div className="mt-2 break-all font-mono text-3xs text-muted">
                      review event {output.review.eventId} · payload sha256:
                      {output.review.payloadSha256}
                    </div>
                  </section>
                )}

                {output.review?.verdict === "pass" && (
                  <section className="rounded-lg border border-accent/40 bg-accent/5 p-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <PanelTitle as="h3">
                        Separate exact-scope qualification
                      </PanelTitle>
                      {qualification?.resolution.kind === "proven" && (
                        <Badge tone="good">Proven · exact scope only</Badge>
                      )}
                    </div>
                    <p className="mt-2 text-2xs leading-relaxed text-muted">
                      Qualification appends a receipt-authoritative promotion fact for
                      only this exact Source Artifact, prompt, seed, raster, package,
                      graph, model manifest, and reviewed output. It never adopts an
                      image, edits the Shot, or queues GPU work.
                    </p>

                    {!qualification && !qualificationError && (
                      <div className="mt-3 flex items-center gap-2 text-2xs text-muted">
                        <Spinner /> Reading fail-closed qualification state…
                      </div>
                    )}
                    {qualificationError && (
                      <p className="mt-3 rounded-md border border-danger/40 bg-danger/10 p-2 text-2xs text-danger">
                        Qualification unavailable: {qualificationError}
                      </p>
                    )}
                    {qualification?.resolution.kind === "unqualified" && (
                      <p className="mt-3 rounded-md border border-danger/40 bg-danger/10 p-2 text-2xs text-danger">
                        This Run cannot be promoted: {qualification.resolution.reason}
                      </p>
                    )}
                    {qualification?.resolution.kind === "candidate" && (
                      <>
                        <label className="mt-3 block text-2xs text-muted">
                          Qualification issuer identity
                          <TextInput
                            className="mt-1"
                            value={issuerId}
                            maxLength={200}
                            placeholder="Your name or local producer id"
                            onChange={(event) => setIssuerId(event.target.value)}
                          />
                        </label>
                        <label className="mt-3 flex items-start gap-2 text-2xs leading-relaxed text-fg">
                          <input
                            type="checkbox"
                            checked={qualificationConfirmed}
                            onChange={(event) =>
                              setQualificationConfirmed(event.target.checked)}
                            className="mt-0.5"
                          />
                          I explicitly promote only these exact reviewed bytes under
                          the exact source, prompt, seed, raster, package, graph, and
                          model scope shown by this Run&apos;s receipt.
                        </label>
                        <Button
                          className="mt-3"
                          variant="primary"
                          size="sm"
                          disabled={!canQualify}
                          onClick={() => void qualifyReviewedOutput()}
                        >
                          {busy === "qualify" ? <Spinner /> : null}
                          Qualify exact reviewed output
                        </Button>
                      </>
                    )}
                    {qualification?.resolution.kind === "proven" && (
                      <div className="mt-3 space-y-2">
                        <EvidenceRow
                          label="Qualification"
                          value={qualification.resolution.qualificationId}
                        />
                        <EvidenceRow
                          label="Exact scope"
                          value={qualification.resolution.scopeId}
                        />
                      </div>
                    )}
                  </section>
                )}

                {/*
                  * The adoption ceremony is offered only for a Run whose image
                  * is NOT already the Shot's keyframe, which after 2026-08-25
                  * means a legacy Run that settled as a Candidate under the old
                  * gate and was never adopted. Offering it for a Run already
                  * adopted would present "the only destructive transition" for
                  * work that is finished; the store would answer
                  * `already-adopted` and change nothing, but the producer would
                  * have been asked to attest to something that is not happening.
                  */}
                {output.review?.verdict === "pass" && !output.adoption && !keyframeIsCurrent && (
                  <section className="rounded-lg border border-warm/40 bg-warm/5 p-4">
                    <PanelTitle as="h3">
                      Separate final adoption
                    </PanelTitle>
                    <p className="mt-2 text-2xs leading-relaxed text-muted">
                      This is the only destructive transition. It replaces the current Shot
                      keyframe and invalidates clips, takes, and QA derived from the prior image.
                    </p>
                    <label className="mt-3 block text-2xs text-muted">
                      Adopter identity
                      <TextInput
                        className="mt-1"
                        value={adopterId}
                        maxLength={200}
                        placeholder="Your name or local producer id"
                        onChange={(event) => setAdopterId(event.target.value)}
                      />
                    </label>
                    <label className="mt-3 flex items-start gap-2 text-2xs leading-relaxed text-fg">
                      <input
                        type="checkbox"
                        checked={adoptionConfirmed}
                        onChange={(event) => setAdoptionConfirmed(event.target.checked)}
                        className="mt-0.5"
                      />
                      I explicitly adopt these exact reviewed bytes as this Shot&apos;s keyframe
                      and accept invalidation of media derived from the prior keyframe.
                    </label>
                    <Button
                      className="mt-3"
                      variant="warm"
                      size="sm"
                      disabled={!canAdopt}
                      onClick={() => void adoptReviewedOutput()}
                    >
                      {busy === "adopt" ? <Spinner /> : null}
                      Adopt reviewed output as Shot keyframe
                    </Button>
                  </section>
                )}

                {output.adoption && (
                  <section className="rounded-lg border border-good/40 bg-good/5 p-4">
                    <Badge tone="good">Adopted</Badge>
                    <p className="mt-2 text-xs text-fg">
                      These reviewed bytes were explicitly adopted by {output.adoption.adopterId}.
                    </p>
                    <div className="mt-2 break-all font-mono text-3xs text-muted">
                      command {output.adoption.commandId} · record sha256:
                      {output.adoption.recordSha256}
                    </div>
                  </section>
                )}
              </>
            )}
          </div>
        </section>
      </div>
    </Portal>
  );
}
