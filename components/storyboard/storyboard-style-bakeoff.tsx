"use client";

import {
  restoreComparisonLook,
  runStoryboardComparison,
  sketchPanelOnce,
} from "@/components/storyboard/storyboard-comparison-run";
import { useCallback, useEffect, useRef, useState } from "react";
import { Badge, Button, PANEL_2, Select, Spinner } from "@/components/ui/primitives";
import { viewUrl } from "@/lib/api-client";
import {
  fetchStoryboardBoard,
  fetchStoryboardPanelHistory,
  listStyles,
  fetchStoryboardPanelSketch,
  recordStyleAdoption,
  saveStoryboardBoardStyleContract,
} from "@/lib/api-client";
import type { StoryboardStyleContractV1 } from "@/lib/projects/storyboard-style-contract";
import {
  storyboardBoardSketchFidelity,
  storyboardBoardSketchMedium,
  storyboardBoardStyleContract,
  type StoryboardBoardV1,
} from "@/lib/projects/storyboard-board-types";
import { emptyStoryboardStyleContract } from "@/lib/projects/storyboard-style-contract";
import {
  storyboardArmAdoptionId,
  storyboardArmConfirmation,
  storyboardComparisonArms,
  storyboardComparisonPrompt,
  storyboardRecoveredComparisonArt,
} from "@/lib/projects/storyboard-style-comparison";
import type { StyleLibraryEntry } from "@/lib/api-client";
import type { ComfyRef } from "@/lib/projects/types";
import { cn } from "@/lib/utils";

/**
 * ONE PANEL, SEVERAL NAMED LOOKS, SIDE BY SIDE.
 *
 * ## Why this is worth a surface of its own
 *
 * Measured on this rig: a panel sketch is ~7s warm and a conditioned keyframe is
 * 186s. Discovering the wrong look after boarding a nine-shot piece costs
 * 9 x (186s + 292s) = 72 minutes. Discovering it here costs one panel per look.
 * Everything about this component exists to move that decision down a tier.
 *
 * ## The thing that makes it non-trivial: the board is the composition
 *
 * A panel's prompt is composed from the BOARD's style contract, deliberately --
 * that is what makes the CAS token mean anything. There is no way to render a
 * panel "as if" the board had a different look without the board actually
 * having it. So a comparison RESTYLES THE BOARD, once per look, and every other
 * panel on it goes stale each time.
 *
 * That is stated on screen rather than hidden, and the original look is put
 * back if the producer stops or walks away without adopting. Only an explicit
 * adoption leaves the board changed.
 *
 * ## What a producer sees after adopting, honestly
 *
 * The compared panel's art is whatever rendered LAST, not what they picked --
 * `StoryboardPanelV1.art` is singular, and `adoptStoryboardPanelRender` needs
 * the live CAS claim, so a previous Run cannot be re-pointed at. Rather than
 * add a store mutator for it, adoption re-renders that one panel under the
 * adopted look. It costs about seven seconds and the panel is then correct
 * rather than merely marked stale.
 *
 * Nothing is lost either way: every arm stays in the ledger and the panel's
 * history route serves all of them with the prompt bytes that produced each.
 *
 * SERIAL, and the pattern is lifted from `storyboard-sketch-pass.tsx` including
 * the part that matters -- settlement is `art.runId === thisRunId`, never mere
 * presence, because an older sketch otherwise reads as this one's success. The
 * GPU guardian admits one heavy job at a time regardless, so serial is what the
 * hardware already does, made legible.
 */


/**
 * WHAT A COMPARISON VARIES.
 *
 * `look` walks the named style catalog; `medium` walks what the panels are
 * drawn IN, holding the look fixed. Both are one variable at a time, and both
 * compose into the same prompt, so an arm is really a (look, medium) pair with
 * one side held.
 *
 * THE MEDIUM AXIS IS GONE (2026-08-31, second pass). It existed because a board
 * drawn three ways had all three in the ledger and only the last on screen, and
 * it outlived its picker as a constant `"look"` -- kept, said the comment below
 * it, so the medium arm "remains reachable for a board that already stores a
 * non-default medium".
 *
 * IT WAS NOT REACHABLE. `axis` was a `const` with no setter, so every
 * `axis === "medium"` branch in this file was unenterable: a recovery path that
 * could not run, described by a comment that said it could. That is the failure
 * shape AGENTS.md section 2 opens with, and it survived a pass that was looking
 * for it.
 *
 * And the axis stopped meaning anything besides: the sketch idiom is derived
 * from the chosen style now, so "compare media" would compare an input the
 * style already decides.
 */

interface Arm {
  readonly catalogId: string;
  readonly name: string;
  readonly ref: ComfyRef | null;
  readonly error: string | null;
  /**
   * Whether this arm was just drawn, or recovered from the ledger.
   *
   * Recovered arms are the answer to the one failure no client code can fix:
   * closing the tab mid-comparison means the finally never runs. The pictures
   * are not lost -- every settled Run is in `cockpit_jobs` with the prompt bytes
   * that produced it -- so the comparison can be picked back up rather than
   * paid for twice.
   */
  readonly source: "drawn" | "recovered";
  readonly settledAt: string | null;
}

export function StoryboardStyleBakeoff({
  projectId,
  board,
  disabled,
  onBoardChanged,
}: {
  projectId: string;
  board: StoryboardBoardV1;
  disabled: boolean;
  onBoardChanged: (board: StoryboardBoardV1) => void;
}) {
  const panels = [...board.panels].sort((a, b) => a.order - b.order);
  /*
   * THE PRODUCER'S OWN STYLES, so a comparison can be between the looks they
   * have already proven rather than only between three directions a 4B model
   * wrote this morning. Failing to an empty list on purpose: the arms this
   * surface has always offered must survive a style service that is down.
   */
  const [library, setLibrary] = useState<readonly StyleLibraryEntry[]>([]);
  useEffect(() => {
    let live = true;
    void listStyles()
      .then((entries) => { if (live) setLibrary(entries); })
      .catch(() => { if (live) setLibrary([]); });
    return () => { live = false; };
  }, []);
  const [panelId, setPanelId] = useState(panels[0]?.id ?? "");
  /*
   * WHAT THIS BOARD COMPARES: the three directions written for this piece once
   * stage 3 has proposed them, and the catalog spread before that. Shared with
   * the style editor's story cards so both compose the same bytes -- see
   * `storyboard-style-comparison.ts` for why that is one module.
   */
  const lookArms = storyboardComparisonArms(board, library);
  const comparingCandidates = lookArms.some((arm) => arm.source === "candidate");
  /*
   * NOTHING IS PRESELECTED FROM THE CATALOG (#165). Directions written for this
   * piece are preselected; saved looks and house seeds are not, because the
   * first three of a catalog are not a recommendation. The owner, shown three
   * that did not fit: "none of these styles fit this".
   */
  const [chosen, setChosen] = useState<readonly string[]>(
    () => (comparingCandidates ? lookArms.map((arm) => arm.id).slice(0, 3) : []),
  );
  /*
   * AND IT FOLLOWS THE BOARD WHEN THE ARMS THEMSELVES CHANGE.
   *
   * Proposing directions in the editor above replaces every arm id, so a
   * `chosen` seeded at mount holds ids that no longer exist -- `Draw this panel
   * in each` then finds no entry for any of them and draws NOTHING, with the
   * button enabled and no error. Keyed on the id list rather than the board so
   * an unrelated board change does not discard a producer's selection.
   */
  const armSignature = lookArms.map((arm) => arm.id).join("\u0000");
  const lastArmSignature = useRef(armSignature);
  useEffect(() => {
    if (lastArmSignature.current === armSignature) return;
    lastArmSignature.current = armSignature;
    setChosen(armSignature && comparingCandidates ? armSignature.split("\u0000").slice(0, 3) : []);
  }, [armSignature, comparingCandidates]);
  const [arms, setArms] = useState<readonly Arm[]>([]);
  const [running, setRunning] = useState(false);
  const [current, setCurrent] = useState<string | null>(null);
  const [adopted, setAdopted] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /*
   * The board is on a comparison arm and putting it back did not go through.
   * A silently wrong board is strictly worse than a loud one.
   */
  const [restoreFailure, setRestoreFailure] = useState<string | null>(null);
  const stopRef = useRef(false);
  /*
   * THE ORIGINAL LOOK, SNAPSHOTTED AT ENTRY rather than read from the `board`
   * prop when restoring. The prop can be replaced mid-pass by any sibling
   * calling `setBoard`, and restoring from a replaced prop would put back a
   * look the producer never had.
   */
  const originalRef = useRef<{
    contract: StoryboardStyleContractV1;
    fidelity: ReturnType<typeof storyboardBoardSketchFidelity>;
    medium: ReturnType<typeof storyboardBoardSketchMedium>;
  } | null>(null);

  const panel = panels.find((entry) => entry.id === panelId) ?? null;

  /*
   * What this board compares. Written once rather than branched at each use --
   * the compare loop, the recovery and the pills all read this.
   */
  const candidates: readonly {
    readonly id: string;
    readonly name: string;
    readonly note: string;
    readonly catalogId?: string | null;
  }[] = lookArms;

  /*
   * Chosen looks with no arm for this panel, so the shipped proof can stand in.
   * A real arm always wins -- this is only ever the gap.
   */
  /*
   * A CANDIDATE'S PROOF IS ITS CATALOG ENTRY'S, and the arm id is no longer it.
   * An arm is `candidate:0` now, so `/style-proofs/${entry.id}.jpg` would 404
   * on every board that has proposed directions -- silently, since a broken
   * <img> renders as empty space rather than an error. The proof is a stand-in
   * for the SEED this direction was adapted from, which is what `catalogId`
   * names, and a candidate written along a bare prose direction has none.
   */
  const referenceOnly = lookArms.filter((entry) =>
    chosen.includes(entry.id)
    && entry.catalogId
    && !arms.some((arm) => arm.catalogId === entry.id));

  /** What this panel would submit for one candidate. */
  const composeFor = useCallback((id: string): string | null => {
    if (!panel) return null;
    const arm = lookArms.find((entry) => entry.id === id);
    if (!arm) return null;
    return storyboardComparisonPrompt(board, panel, arm);
  }, [panel, board, lookArms]);

  /*
   * WHAT THIS PANEL HAS ALREADY BEEN DRAWN AS.
   *
   * Matched by EXACT composed prompt: for each catalog look, compose what this
   * panel WOULD submit under that look and compare it byte-for-byte to what the
   * ledger recorded. No fuzzy matching and no stored association -- if the
   * bytes are equal then that image is what that look produces for this panel,
   * which is the same identity the CAS itself uses.
   *
   * Only the newest per look, because a look re-run twice produced the same
   * prompt and the producer is choosing a look, not a run.
   */
  useEffect(() => {
    let live = true;
    if (!panel) { setArms([]); return; }
    void fetchStoryboardPanelHistory(projectId, panel.id)
      .then((entries) => {
        if (!live) return;
        /*
         * Recovered through the shared rule, which the style editor's story
         * cards also use -- so a picture that shows in one surface shows in the
         * other, rather than the two disagreeing by a clause.
         */
        const found = storyboardRecoveredComparisonArt(
          candidates.map((candidate) => ({ id: candidate.id, prompt: composeFor(candidate.id) })),
          entries,
        );
        setArms(candidates.flatMap((candidate) => {
          const hit = found.get(candidate.id);
          return hit
            ? [{
              catalogId: candidate.id,
              name: candidate.name,
              ref: hit.ref,
              error: null,
              source: "recovered" as const,
              settledAt: hit.settledAt,
            }]
            : [];
        }));

      })
      .catch(() => { if (live) setArms([]); });
    return () => { live = false; };
    /*
     * Deliberately NOT re-run on every board change. The board's contract moves
     * on every arm of a comparison, and refetching mid-pass would replace the
     * arms being collected with whatever the ledger had a moment ago.
     */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, panelId]);

  /*
   * ONE implementation with the guided face (#118): the admit, the settle rule
   * (`art.runId === thisRunId`) and the restore live in
   * components/storyboard/storyboard-comparison-run.ts.
   */
  const sketchOnce = useCallback(
    (id: string): Promise<ComfyRef | null> => sketchPanelOnce(projectId, id, () => stopRef.current),
    [projectId],
  );

  /**
   * Put the board back the way it was.
   *
   * IT WAITS FOR THE SLOT FIRST, and that is the whole defect this function had.
   * Stop does not cancel a Run -- nothing can, from the client -- so while the
   * abandoned sketch is still in flight `panel.artRunId` is non-null and the
   * board-wide guard REFUSES this save as busy. Swallowing that refusal left the
   * board silently restyled to whichever arm was mid-flight, with every other
   * panel stale: exactly the outcome this component's own comment promises
   * cannot happen.
   *
   * So stopping means "stop starting new arms", which is the only honest meaning
   * it can have, and the restore waits out the one already running.
   */
  const restore = useCallback(async (): Promise<boolean> => {
    const original = originalRef.current;
    if (!original) return true;
    return restoreComparisonLook(projectId, panelId || null, original);
  }, [projectId, panelId]);

  async function compare() {
    if (!panel) return;
    stopRef.current = false;
    setRunning(true);
    setError(null);
    setRestoreFailure(null);
    setAdopted(null);
    setArms([]);
    /*
     * Captured BEFORE the first PATCH, so what goes back is what was here when
     * the producer pressed the button.
     */
    originalRef.current = {
      contract: storyboardBoardStyleContract(board) ?? emptyStoryboardStyleContract(),
      fidelity: storyboardBoardSketchFidelity(board),
      medium: storyboardBoardSketchMedium(board),
    };
    const looks = chosen.flatMap((candidateId) => {
      const entry = candidates.find((candidate) => candidate.id === candidateId);
      if (!entry) return [];
      /*
       * ONE VARIABLE MOVES: the contract. Everything else about the board is
       * held at what it already has, or the arms would not be comparable.
       */
      const arm = lookArms.find((look) => look.id === candidateId);
      return [{
        id: candidateId,
        name: entry.name,
        contract: arm ? arm.contract : storyboardBoardStyleContract(board) ?? emptyStoryboardStyleContract(),
      }];
    });
    const toArms = (results: readonly { id: string; name: string; ref: ComfyRef | null; error: string | null }[]): Arm[] =>
      results.map((result) => ({
        catalogId: result.id, name: result.name, ref: result.ref, error: result.error, source: "drawn", settledAt: null,
      }));
    try {
      /*
       * The loop, the serial order the PATCH needs (it refuses while a panel
       * renders), the settle rule and the ALWAYS-restore live in the shared
       * run, one implementation with the guided face (#118).
       */
      const { results, restored } = await runStoryboardComparison({
        projectId,
        panelId: panel.id,
        looks,
        original: originalRef.current,
        shouldStop: () => stopRef.current,
        onProgress: (name, partial) => { setCurrent(name); setArms(toArms(partial)); },
      });
      setArms(toArms(results));
      if (!restored) {
        setRestoreFailure(
          "Your board is still on one of the looks that was being compared, and putting "
          + "your own look back did not go through.",
        );
      }
    } finally {
      const refreshed = await fetchStoryboardBoard(projectId).catch(() => null);
      if (refreshed?.board) onBoardChanged(refreshed.board);
      setCurrent(null);
      setRunning(false);
    }
  }

  async function adopt(catalogId: string) {
    const entry = candidates.find((candidate) => candidate.id === catalogId);
    const arm = lookArms.find((candidate) => candidate.id === catalogId);
    if (!entry || !panel) return;
    setRunning(true);
    setError(null);
    try {
      await saveStoryboardBoardStyleContract(
        projectId,
        arm ? arm.contract
          : storyboardBoardStyleContract(board) ?? emptyStoryboardStyleContract(),
        storyboardBoardSketchFidelity(board),
        storyboardBoardSketchMedium(board),
        /*
         * STAGE 4's RECORD, on the same PATCH as the contract it belongs to.
         * This argument was missing, so adopting here styled the board and left
         * any standing confirmation naming a different direction. The rule is
         * shared with the editor's path rather than restated -- see
         * `storyboardArmConfirmation`.
         */
        arm ? storyboardArmConfirmation(arm) : null,
      );
      /*
       * And re-draw the compared panel, so the board shows what was chosen
       * rather than whichever arm happened to run last. Seven seconds against a
       * store mutator that could re-point art at a settled Run -- the mutator
       * is not worth its own hashed-adjacent path for that.
       *
       * ITS FAILURE IS REPORTED, NEVER SWALLOWED. This was `.catch(() => null)`
       * for one revision, which is the worst possible handling: the board has
       * already taken the new look, so a failed re-draw leaves the panel
       * showing a DIFFERENT arm with nothing but a stale badge to say so -- and
       * that badge can only say "this differs from the board", never "this is
       * the look you rejected". A producer would read the wrong picture as the
       * one they chose.
       */
      setAdopted(catalogId);
      /*
       * Recorded AFTER the contract is stored and its failure ignored on
       * purpose: a lost observation costs a row in the Glass Box, while a
       * telemetry failure on the save path would cost the producer their
       * choice. The rejected looks go with it, because "adopted Signal Noir
       * over Living Colour" is a preference and "adopted Signal Noir" is not.
       */
      /*
       * THE ARM'S ADOPTABLE IDENTITY, not its arm id -- see
       * `storyboardArmAdoptionId`. This passed `catalogId`, which is the arm id,
       * so on any board with proposed directions it posted "candidate:0", the
       * route refused it and the catch below hid that. Skipped entirely when an
       * arm has no durable identity, because a row naming an invented id is
       * worse than no row.
       */
      const adoptedId = arm ? storyboardArmAdoptionId(arm) : null;
      if (adoptedId) {
        void recordStyleAdoption(
          projectId,
          adoptedId,
          lookArms
            .filter((candidate) => arms.some((drawn) => drawn.catalogId === candidate.id))
            .map((candidate) => storyboardArmAdoptionId(candidate))
            .filter((id): id is string => id !== null),
          panel.beat || null,
        ).catch(() => {});
      }
      try {
        await sketchOnce(panel.id);
      } catch (cause) {
        setError(
          `The board took ${entry.name}, but redrawing this panel failed: `
          + `${cause instanceof Error ? cause.message : "unknown"}. `
          + "The panel below still shows a different look until it is sketched again.",
        );
      }
      const refreshed = await fetchStoryboardBoard(projectId).catch(() => null);
      if (refreshed?.board) onBoardChanged(refreshed.board);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not adopt that look.");
    } finally {
      setRunning(false);
    }
  }

  function toggle(catalogId: string) {
    setChosen((ids) => (ids.includes(catalogId)
      ? ids.filter((id) => id !== catalogId)
      : [...ids, catalogId]));
  }

  if (panels.length === 0) return null;

  return (
    <div className={cn(PANEL_2, "space-y-2 px-3 py-2")}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-2xs font-semibold uppercase tracking-wider text-muted">
          Compare looks
        </span>
        <Badge tone="muted">{chosen.length} selected</Badge>
        <Button
          size="sm"
          variant="primary"
          className="ml-auto"
          disabled={disabled || running || !panel || chosen.length < 2}
          onClick={() => void compare()}
        >
          {running ? <Spinner /> : null} Draw this panel in each
        </Button>
        {running && (
          <Button size="sm" onClick={() => { stopRef.current = true; }}>Stop</Button>
        )}
      </div>

      <p className="text-2xs leading-relaxed text-muted">
        One panel, drawn once per look, about seven seconds each.
        Anything already drawn is shown from the ledger without redrawing it. Comparing restyles
        the whole board while it runs, so the other panels will read as needing a redraw; your
        current settings are put back unless you adopt one.
      </p>

      <div className="flex flex-wrap items-center gap-2">
        {/*
          THE AXIS PICKER WAS DELETED HERE (2026-08-31), with the sketch-medium
          menu it switched to, and the axis itself followed the same day. A
          control that compares choices nobody makes is a decision that returns
          nothing -- and once the sketch idiom is derived from the chosen style,
          the medium is not a choice at all.
        */}
        <Select
          id="storyboard-bakeoff-panel"
          inline className="min-w-44 max-w-72"
          value={panelId}
          onChange={(event) => setPanelId(event.target.value)}
        >
          {panels.map((entry) => (
            <option key={entry.id} value={entry.id}>
              #{entry.order + 1} {entry.beat || "a panel"}
            </option>
          ))}
        </Select>
        {candidates.map((entry) => (
          <button
            key={entry.id}
            type="button"
            title={entry.note}
            disabled={running}
            onClick={() => toggle(entry.id)}
            className={`focusable rounded-full border px-2 py-0.5 text-2xs transition-colors disabled:opacity-50 ${
              chosen.includes(entry.id)
                ? "border-accent bg-accent/15 text-fg"
                : "border-line text-muted hover:border-line-strong"
            }`}
          >
            {entry.name}
          </button>
        ))}
      </div>

      {!comparingCandidates && (
        <p className="text-2xs leading-relaxed text-muted">
          These are your saved looks and the house catalog, not looks chosen for this piece, so none is selected.
          Pick two or more to compare them, or have the Director design looks for this piece on Look.
        </p>
      )}

      {current && (
        <p className="text-2xs text-muted">Drawing {current}. Keep this tab open.</p>
      )}
      {error && <p className="text-2xs text-danger">{error}</p>}

      {restoreFailure && (
        /*
         * DANGER, not advisory, and it names the state rather than the failure.
         * A producer whose board has silently taken a look they were only
         * trying out has no way to know it: the other panels merely read as
         * needing a redraw, which is what they always read after any style
         * change.
         */
        <div className="flex flex-wrap items-center gap-2 rounded border border-danger/40 bg-danger/5 px-2 py-1.5">
          <p className="text-2xs leading-relaxed text-danger">{restoreFailure}</p>
          <Button
            size="sm"
            className="ml-auto"
            disabled={running}
            onClick={() => void (async () => {
              setRunning(true);
              const ok = await restore();
              if (ok) setRestoreFailure(null);
              const refreshed = await fetchStoryboardBoard(projectId).catch(() => null);
              if (refreshed?.board) onBoardChanged(refreshed.board);
              setRunning(false);
            })()}
          >
            Put my look back
          </Button>
        </div>
      )}

      {/*
        THE SHIPPED PROOFS, FOR ANY LOOK NOT YET DRAWN ON THIS PANEL.

        This surface said "Nothing drawn yet" while eight rendered
        JPEGs sat in `public/style-proofs/` -- shipped with the app, shown in the
        new-piece wizard since it was built, and never here. A producer had to
        spend about seven seconds of GPU per look to see something the repo
        already contained.

        They are REFERENCE tiles and are labelled as such: one scene, one seed,
        the look as the sole variable, and NOT this panel. Drawing this panel in
        each look is what shows the producer's own concept, which is what the
        button above does -- so these fill the empty state rather than replacing
        it, and a real arm always wins.

      */}
      {referenceOnly.length > 0 && (
        <div className="space-y-1">
          <p className="text-2xs leading-relaxed text-muted">
            {arms.length === 0
              ? "Not drawn on this panel yet. These are each look's own reference scene, shipped with the app "
                + "-- one scene, one seed, the look as the only variable. Press Draw this panel in each to see YOUR panel."
              : "Also selected, not yet drawn on this panel. Reference scenes, not your panel."}
          </p>
          <ul className="flex flex-wrap gap-2">
            {referenceOnly.map((entry) => (
              <li key={entry.id} className={cn(PANEL_2, "w-44 p-1.5")}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  data-zoom
                  src={`/style-proofs/${entry.catalogId}.jpg`}
                  alt={`${entry.name} reference scene`}
                  loading="lazy"
                  className="h-auto w-full cursor-zoom-in rounded border border-line bg-black opacity-80"
                />
                <div className="mt-1 flex items-center gap-1">
                  <span className="truncate text-2xs font-semibold text-muted">{entry.name}</span>
                  <Badge tone="muted">reference</Badge>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {arms.length === 0 && !running && (
        /*
         * SAYS SOMETHING, always. Silence here reads as "this feature does
         * nothing", and it is the state a producer hits first.
         */
        <p className="text-2xs leading-relaxed text-muted">
          Nothing drawn for this panel yet. Pick two or more above and press
          Draw this panel in each; anything already drawn comes back without redrawing.
        </p>
      )}

      {arms.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {arms.map((arm) => (
            <li key={arm.catalogId} className={cn(PANEL_2, "w-44 p-1.5")}>
              {arm.ref ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  data-zoom
                  src={viewUrl(arm.ref)}
                  alt={arm.name}
                  className="h-auto w-full cursor-zoom-in rounded border border-line bg-black"
                />
              ) : (
                <p className="px-1 py-4 text-center text-2xs leading-relaxed text-warm">
                  {arm.error}
                </p>
              )}
              <div className="mt-1 flex items-center gap-1">
                <span className="truncate text-2xs font-semibold text-fg">{arm.name}</span>
                {arm.source === "recovered" && adopted !== arm.catalogId && (
                  <Badge tone="muted">earlier</Badge>
                )}
                {adopted === arm.catalogId && <Badge tone="good">adopted</Badge>}
                {arm.ref && adopted !== arm.catalogId && (
                  <button
                    type="button"
                    disabled={running}
                    className="focusable ml-auto rounded border border-line px-1.5 py-0.5 text-2xs text-fg disabled:opacity-50"
                    onClick={() => void adopt(arm.catalogId)}
                  >
                    Adopt
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
