"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Badge, Button, CONTROL_SURFACE, PANEL_2, Spinner } from "@/components/ui/primitives";
import {
  buildProjectFromStoryboard,
  previewStoryboardBuild,
  setStoryboardBoardApproval,
  StoryboardApprovalBlockedError,
  type StoryboardBoardReview,
} from "@/lib/api-client";
import {
  STORYBOARD_ACKNOWLEDGEMENT_NOTE_MAX_CHARS,
  storyboardAcknowledgementKey,
  storyboardFindingKey,
  type StoryboardBoardFinding,
} from "@/lib/projects/board-lint";
import type { StoryboardBoardV1 } from "@/lib/projects/storyboard-board-types";
import type { StoryboardShotPlanV1 } from "@/lib/projects/storyboard-shot-plan";
import { cn } from "@/lib/utils";

/* Which box a finding's words came from, in the producer's terms. */
const SEGMENT_LABELS: Readonly<Record<string, string>> = {
  "panel.words": "the panel's words",
  "scene.setting": "the scene's setting",
  "contract.world": "the contract's world",
  "contract.staging": "the contract's staging",
  "contract.light": "the contract's light",
  "contract.filmLook": "the film look",
  "contract.tags": "the contract's tags",
  "contract.styleTags": "the style treatment",
  "picture.shotSize": "the panel's size",
  "picture.placement": "the panel's placement",
  "picture.posture": "the panel's posture",
  figure: "the board's figures",
  "place.paragraph": "the place",
  "place.facet": "the place's facet",
};

function findingSegmentLabel(segment: string): string {
  return `from ${SEGMENT_LABELS[segment] ?? segment}`;
}

/* Report-severity findings, one entry per rule, in the order each rule first appears. */
function groupReports(findings: readonly StoryboardBoardFinding[]) {
  const groups = new Map<string, { code: string; count: number; first: StoryboardBoardFinding }>();
  for (const finding of findings) {
    if (finding.severity !== "report") continue;
    const group = groups.get(finding.code);
    if (group) group.count += 1;
    else groups.set(finding.code, { code: finding.code, count: 1, first: finding });
  }
  return [...groups.values()];
}

/**
 * APPROVE, THEN BUILD -- two steps, deliberately.
 *
 * The producer's own description: "once the storyboard is good then when it's
 * time to move, approve it. Then you build the project with the newly generated
 * keyframe." Approval is recorded so the processor can run later without
 * re-asking, and it is revocable because a board is planning state, not a
 * receipt-bound settlement.
 *
 * THE PREVIEW IS THE POINT. It runs the same planner the build runs, so what a
 * producer reads here is exactly what they get -- including the casting, which
 * is matched from panel text and can over-match a common word. A visible
 * mis-cast is a review step; a silent one would be the real defect.
 */
export function StoryboardBuildPanel({
  projectId,
  board,
  disabled,
  onBoardChanged,
  onBuilt,
  request = null,
}: {
  projectId: string;
  board: StoryboardBoardV1;
  disabled: boolean;
  onBoardChanged: (board: StoryboardBoardV1) => void;
  /** Fired after Shots exist, so the workspace can send the producer to them. */
  onBuilt: (shotCount: number) => void | Promise<void>;
  /**
   * THE FILM'S NEXT-STEP CARD PRESSED APPROVE OR BUILD (2026-11-18). Each new request (a new `id`) opens this panel,
   * brings it into view and presses its own button: the same approval, refused here over open findings for the artist
   * to answer, and the same build. A request this panel's own button would refuse (Build before approval) only opens it.
   */
  request?: { readonly id: number; readonly verb: "approve" | "build" } | null;
}) {
  const [plan, setPlan] = useState<StoryboardShotPlanV1 | null>(null);
  /*
   * Panels that already became Shots. The preview used to list every panel with
   * the board's CURRENT text and badge the full count, which reads as a promise
   * -- and on a fully built board pressing Build returned a 409. The text shown
   * was also the panel's EDITED wording, which never reaches the built shot by
   * any route, so the surface whose whole purpose is "what you read is what you
   * get" was showing text that would never be rendered.
   */
  const [builtPanelIds, setBuiltPanelIds] = useState<readonly string[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<"approve" | "build" | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [asked, setAsked] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [built, setBuilt] = useState<number | null>(null);
  /*
   * APPROVAL AS THE SERVER JUDGES IT (#175), not the raw timestamp: an approval
   * is bound to the board's content and can be stale (a song swapped under it).
   * The timestamp stands in only until the first preview answers.
   */
  const [serverApproved, setServerApproved] = useState<boolean | null>(null);
  /* Approved before approvals carried a content sha (A7): its text-rule BLOCKs are reported, not refused. */
  const [legacyApproval, setLegacyApproval] = useState(false);
  const [findings, setFindings] = useState<readonly StoryboardBoardFinding[]>([]);
  const [buildRefusals, setBuildRefusals] = useState<readonly StoryboardBoardFinding[]>([]);
  /* BLOCK findings an approval was refused over, and the artist's note for each. */
  const [openBlocks, setOpenBlocks] = useState<readonly StoryboardBoardFinding[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  /*
   * THE REVIEW THIS PANEL SHOWS (Completion Matrix P0 #5, 2026-11-27): the content and findings hashes of the
   * preview whose shots and findings are on screen, read in the same call. Approve sends exactly these, and the
   * server refuses the press when the board has moved since, so an approval binds what the artist read. Null until
   * a preview answers, and then Approve waits for it.
   */
  const [review, setReview] = useState<StoryboardBoardReview | null>(null);
  /*
   * The card asked to approve while no review was on screen. NOT a deferred press (review 2026-11-27, HIGH): a press
   * held until "some" preview answered approved a later board the artist never saw, because the preview is re-read
   * on every board change. The panel only says so; the artist presses Approve once the review is visible.
   */
  const [askedBeforeReview, setAskedBeforeReview] = useState(false);

  /*
   * The prop can only take approval AWAY: a board with neither field is not
   * approved whatever an earlier preview said (the store clears both on a
   * content edit, sometimes in a write that does not touch `board.updatedAt`).
   */
  const approved = Boolean(board.approvedAt || board.approval) && (serverApproved ?? true);
  const acknowledgedKeys = new Set(
    (board.approval?.acknowledged ?? []).map(storyboardAcknowledgementKey),
  );
  const everyBlockAnswered = openBlocks.every((finding) => (notes[storyboardFindingKey(finding)] ?? "").trim());
  /*
   * What building would ACTUALLY write. The processor is panel-scoped -- it adds
   * only panels it has not built -- so this is the honest subject of every count
   * and every promise on this surface.
   */
  const builtSet = new Set(builtPanelIds);
  const unbuilt = (plan?.shots ?? []).filter((shot) => !builtSet.has(shot.panelId));

  const refreshPlan = useCallback(async () => {
    try {
      const result = await previewStoryboardBuild(projectId);
      setPlan(result.plan);
      setBuiltPanelIds(result.builtPanelIds ?? []);
      setServerApproved(result.approved);
      setLegacyApproval(result.approval?.legacy === true);
      setFindings(result.findings ?? []);
      setBuildRefusals(result.buildRefusals ?? []);
      setReview(result.review ?? null);
    } catch {
      /* Failing to fetch the preview must not break the board; with no review shown, Approve waits for one. */
      setReview(null);
    }
  }, [projectId]);

  /* Fetched while closed too: the badge in the header states the approval, and only the server can judge it. */
  useEffect(() => {
    void refreshPlan();
  }, [refreshPlan, board.updatedAt, board.approvedAt, board.approval?.contentSha256]);

  /* The card's press, once per request: open, into view, lit for a moment, then this panel's own button. */
  const answerRef = useRef<(verb: "approve" | "build") => void>(() => {});
  answerRef.current = (verb) => {
    setOpen(true);
    if (busy !== null || disabled) return;
    if (verb === "approve" && !approved) {
      if (review) void toggleApproval();
      else setAskedBeforeReview(true);
    }
    if (verb === "build" && approved && buildRefusals.length === 0 && (plan === null || unbuilt.length > 0)) void build();
  };
  const handled = useRef<number | null>(null);
  useEffect(() => {
    if (!request || handled.current === request.id) return;
    handled.current = request.id;
    setAsked(request.id);
    rootRef.current?.scrollIntoView?.({ block: "center", behavior: "smooth" });
    answerRef.current(request.verb);
    const timer = setTimeout(() => setAsked(null), 2400);
    return () => clearTimeout(timer);
  }, [request]);

  async function toggleApproval(acknowledge: { code: string; panelId: string | null; note: string }[] = []) {
    if (!approved && !review) {
      setError("This board's review has not been read yet, so it cannot be approved. Wait for the preview, then approve.");
      return;
    }
    setBusy("approve");
    setError(null);
    setAskedBeforeReview(false);
    try {
      const next = await setStoryboardBoardApproval(projectId, !approved, acknowledge, approved ? null : review);
      setOpenBlocks([]);
      setNotes({});
      setServerApproved(Boolean(next.approvedAt));
      onBoardChanged(next);
    } catch (cause) {
      if (cause instanceof StoryboardApprovalBlockedError) {
        /* Refused over open BLOCKs: show each, so the artist can fix it or say why it is meant. */
        setOpenBlocks(cause.openBlocks);
        setOpen(true);
      } else {
        setError(cause instanceof Error ? cause.message : "Could not change approval.");
        /* A refusal over a moved board names it; read the current preview so the next press binds what is on screen. */
        if (!approved) await refreshPlan();
      }
    } finally {
      setBusy(null);
    }
  }

  function acknowledgements() {
    /* The finding's own scope id (a panel, `contract.<field>`, `scene.<n>`, or null): what the server matches an answer to. */
    return openBlocks.map((finding) => ({
      code: finding.code,
      panelId: finding.scope.id,
      note: (notes[storyboardFindingKey(finding)] ?? "").trim(),
    }));
  }

  async function build() {
    setBusy("build");
    setError(null);
    try {
      const result = await buildProjectFromStoryboard(projectId);
      setBuilt(result.shots.length);
      /*
       * RE-READ THE PLAN HERE. A build changes the project's shots, not the
       * board, so `board.updatedAt` does not move and the effect above never
       * re-runs; the button stayed live after a successful build and read as a
       * job still queued (the owner, 2026-09-03: "not sure if it's in queue
       * because the button is still active").
       */
      await refreshPlan();
      await onBuilt(result.shots.length);
    } catch (cause) {
      /*
       * The route's refusals name what to do next -- approve first, empty the
       * project, change the cast policy -- so they are surfaced verbatim.
       */
      setError(cause instanceof Error ? cause.message : "Could not build the project.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div ref={rootRef} data-build-panel="" data-asked={asked !== null || undefined} className={cn(PANEL_2, asked !== null && "zb-ft-flash")}>
      <button
        type="button"
        className="focusable flex w-full items-center gap-2 px-3 py-2 text-left"
        onClick={() => setOpen((value) => !value)}
      >
        <span className="text-2xs font-semibold uppercase tracking-wider text-muted">
          Build the project
        </span>
        {approved
          ? <Badge tone="good">{board.approval?.by === "autopilot" ? "approved by a one-shot run" : "approved"}</Badge>
          : <Badge tone="neutral">planning</Badge>}
        <span className="ml-auto text-2xs text-muted">{open ? "Hide" : "Open"}</span>
      </button>

      {open && (
        <div className="space-y-3 border-t border-line px-3 py-3">
          <p className="text-meta leading-relaxed text-muted">
            Building turns every panel into a shot, carrying its scene, its words and its
            cast. Sketches stay on the board: a shot gets a real keyframe of its own before
            it can animate.
          </p>

          {plan && (
            <div className="space-y-2">
              {/*
                THE COUNT THAT MATTERS IS WHAT WOULD BE ADDED, not the panel
                count. On a fully built board those differ by everything: the
                panel badged "6 shots" beside an enabled Build that returned a
                409 saying the project already had six.
              */}
              <div className="flex flex-wrap items-center gap-2">
                {unbuilt.length === plan.shots.length
                  ? <Badge tone="muted">{plan.shots.length} shots</Badge>
                  : unbuilt.length === 0
                    ? <Badge tone="good">all {plan.shots.length} panels already built</Badge>
                    : <Badge tone="accent">
                        {unbuilt.length} to add · {plan.shots.length - unbuilt.length} already built
                      </Badge>}
                <Badge tone="muted">
                  {new Set(plan.shots.map((shot) => shot.sceneNumber)).size} scenes
                </Badge>
                {plan.shots.some((shot) => shot.castMemberIds.length > 0) && (
                  <Badge tone="accent">
                    {plan.shots.filter((shot) => shot.castMemberIds.length > 0).length} cast
                  </Badge>
                )}
              </div>

              {/*
                WHAT WILL ACTUALLY BE WRITTEN, per shot, not three counts.
                The producer's own step is "if everything looks good, build" --
                and three badges cannot be looked at. This surface exists to
                make a mis-cast visible before it costs a 186s keyframe, and it
                could not show which characters matched: a "Zero" over-matching
                on "zero visibility" was invisible in the panel designed to make
                it visible.
                Collapsed by default because a nine-panel board is a lot of
                prose, and the counts above are the right summary.
              */}
              <details className={cn(PANEL_2)}>
                <summary className="cursor-pointer px-2.5 py-1.5 text-2xs font-semibold uppercase tracking-wider text-muted">
                  What each shot will be
                </summary>
                <ul className="space-y-1.5 px-2.5 pb-2">
                  {plan.shots.map((shot) => (
                    <li
                      key={shot.panelId}
                      className={`rounded border px-2 py-1.5 ${
                        builtSet.has(shot.panelId) ? "border-line/30 opacity-60" : "border-line/60"
                      }`}
                    >
                      <div className="flex flex-wrap items-baseline gap-1.5">
                        <span className="text-2xs font-semibold text-fg">
                          #{shot.order + 1} {shot.beat || "a panel"}
                        </span>
                        {/*
                          A built panel is shown, dimmed, rather than hidden: the
                          producer needs to see that it is on the board and why
                          Build will skip it. Its words below are the PANEL's, and
                          on a built panel they are no longer what the shot holds
                          -- nothing re-syncs a Shot from its panel, so an edit
                          here never reaches it.
                        */}
                        {builtSet.has(shot.panelId) && (
                          <Badge tone="muted">already a shot · edits here do not reach it</Badge>
                        )}
                        <span className="text-2xs tabular-nums text-muted">
                          scene {shot.sceneNumber} · {shot.durationSeconds}s · seed {shot.seed}
                        </span>
                        {shot.castMemberIds.length > 0
                          ? <Badge tone="accent">{shot.castMemberIds.length} cast</Badge>
                          : <Badge tone="muted">nobody</Badge>}
                      </div>
                      {/*
                        The KEYFRAME text, which keeps names, and the CLIP text,
                        which drops them. Shown together because that asymmetry
                        is the least obvious thing this processor does, and a
                        name left in clip text gets SUNG.
                      */}
                      <p className="mt-1 text-2xs leading-relaxed text-muted">
                        <span className="text-muted/60">keyframe: </span>{shot.prompt}
                      </p>
                      {shot.motionPrompt && (
                        <p className="mt-0.5 text-2xs leading-relaxed text-muted">
                          <span className="text-muted/60">clip: </span>{shot.motionPrompt}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              </details>

              {plan.warnings.length > 0 && (
                <ul className="space-y-1.5">
                  {plan.warnings.map((warning, index) => (
                    <li
                      key={`${warning.panelId ?? "board"}-${warning.code}-${index}`}
                      className="rounded-md border border-warm/40 bg-warm/5 px-2.5 py-1.5 text-2xs leading-relaxed text-warm"
                    >
                      {warning.message}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {built !== null && (
            <p className="rounded-md border border-good/40 bg-good/5 px-2.5 py-1.5 text-2xs leading-relaxed text-good">
              Built {built} shot{built === 1 ? "" : "s"}. Each waits for its still direction in Still.{" "}
              <a href={`/projects/${encodeURIComponent(projectId)}?stage=still`} className="font-medium underline">Open Still</a>
            </p>
          )}

          {/*
            WHAT THE CHECKS FOUND (#175; design §8.1). A BLOCK stops approval and
            the build until it is fixed or a person acknowledges it; a check is
            advice here (a Director run must clear it); a note is shown and stops
            nothing. Each says which field its words came from. Notes of one rule
            are grouped, because a rule that fires on twenty panels is one thing
            to read. Shown whenever there is something to say, approved or not.
          */}
          {findings.length > 0 && openBlocks.length === 0 && (
            <ul className="space-y-1.5">
              {findings.filter((finding) => finding.severity !== "report").map((finding) => (
                <li
                  key={storyboardFindingKey(finding)}
                  className={`rounded-md border px-2.5 py-1.5 text-2xs leading-relaxed ${
                    finding.severity === "block" ? "border-danger/40 bg-danger/5 text-danger" : "border-warm/40 text-fg"
                  }`}
                >
                  <Badge tone={finding.severity === "block" ? "danger" : "warm"}>
                    {finding.severity === "gate"
                      ? "check"
                      : acknowledgedKeys.has(storyboardFindingKey(finding))
                        ? "acknowledged"
                        /* A legacy approval builds over a text rule such as P2: shown, not stopping. */
                        : approved && legacyApproval && !buildRefusals.some((refusal) => storyboardFindingKey(refusal) === storyboardFindingKey(finding))
                          ? "reported (approved before checks)"
                          : "blocks"} · {finding.code}
                  </Badge>{" "}
                  {finding.message}
                  {finding.segment && <span className="text-muted"> ({findingSegmentLabel(finding.segment)})</span>}
                  {buildRefusals.some((refusal) => storyboardFindingKey(refusal) === storyboardFindingKey(finding)) && (
                    <span className="font-medium"> This stops the build.</span>
                  )}
                </li>
              ))}
              {groupReports(findings).map((group) => (
                <li key={`report:${group.code}`} className="rounded-md border border-line/60 px-2.5 py-1.5 text-2xs leading-relaxed text-muted">
                  <Badge tone="muted">note · {group.code}{group.count > 1 ? ` × ${group.count}` : ""}</Badge>{" "}
                  {group.first.message}
                  {group.first.segment && <span> ({findingSegmentLabel(group.first.segment)})</span>}
                  {group.count > 1 && <span> The same on {group.count - 1} more.</span>}
                </li>
              ))}
            </ul>
          )}

          {openBlocks.length > 0 && (
            <div className="space-y-2 rounded-md border border-danger/40 bg-danger/5 px-2.5 py-2">
              <p className="text-meta leading-snug text-danger">
                Approval was refused. Fix each problem on the board, or acknowledge it with a note
                saying why it is meant. A one-shot run can never acknowledge these for you.
              </p>
              <ul className="space-y-2">
                {openBlocks.map((finding) => {
                  const key = storyboardFindingKey(finding);
                  return (
                    <li key={key} className="space-y-1">
                      <p className="text-2xs leading-relaxed text-fg">
                        <Badge tone="danger">{finding.code}</Badge> {finding.message}
                      </p>
                      <textarea
                        className={cn(CONTROL_SURFACE, "focusable w-full px-2 py-1 text-meta text-fg")}
                        rows={2}
                        maxLength={STORYBOARD_ACKNOWLEDGEMENT_NOTE_MAX_CHARS}
                        placeholder="Why this is meant (required to acknowledge)"
                        value={notes[key] ?? ""}
                        onChange={(event) => setNotes((current) => ({ ...current, [key]: event.target.value }))}
                      />
                    </li>
                  );
                })}
              </ul>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  disabled={busy !== null || disabled || !everyBlockAnswered || !review}
                  onClick={() => void toggleApproval(acknowledgements())}
                >
                  {busy === "approve" ? <Spinner /> : null} Acknowledge and approve
                </Button>
                <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => setOpenBlocks([])}>
                  Cancel
                </Button>
              </div>
            </div>
          )}

          {error && <p className="text-meta leading-snug text-danger">{error}</p>}

          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              disabled={busy !== null || disabled || (!approved && !review)}
              onClick={() => void toggleApproval()}
            >
              {busy === "approve" ? <Spinner /> : null}
              {approved ? " Withdraw approval" : " Approve this board"}
            </Button>
            {/*
              NOTHING TO ADD IS A DISABLED BUTTON, not a 409.
              The button stayed enabled on a fully built board and the server
              answered with a refusal whose remedy -- "delete the existing shots
              first" -- would have destroyed rendered keyframes and clips. The
              refusal is still there and still correct, but a producer should not
              have to press a live-looking button to discover there is nothing to
              press it for. Gated on `plan` so it stays enabled while the advisory
              preview is still loading or failed to fetch; the server remains the
              authority either way.
            */}
            <Button
              size="sm"
              variant="primary"
              disabled={busy !== null || disabled || !approved || buildRefusals.length > 0 || (plan !== null && unbuilt.length === 0)}
              onClick={() => void build()}
            >
              {busy === "build" ? <Spinner /> : null}{" "}
              {plan && unbuilt.length > 0 && unbuilt.length < plan.shots.length
                ? `Build the ${unbuilt.length} new shot(s)`
                : "Build the shots"}
            </Button>
            {!approved && askedBeforeReview && (
              <span className="text-2xs text-fg">
                Nothing was approved. Review the preview, then press Approve this board.
              </span>
            )}
            {!approved && !review && (
              <span className="text-2xs text-muted">
                Reading this board&apos;s review; Approve binds to the preview above once it shows.
              </span>
            )}
            {!approved && review && (
              <span className="text-2xs text-muted">
                {board.approval || board.approvedAt
                  ? "What was approved has changed: the board, its song, or how this version of the app composes sketches. Approve it again."
                  : "Approve the board first."}
              </span>
            )}
            {approved && buildRefusals.length > 0 && (
              <span className="text-2xs text-muted">
                Fix the problems marked above before building, or withdraw approval and approve again to
                acknowledge them with a note.
              </span>
            )}
            {approved && plan && unbuilt.length === 0 && (
              <span className="text-2xs text-muted">
                Every panel already has a shot. Editing a panel does not change its shot: edit
                the shot itself, or delete just that one shot and build again.
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
