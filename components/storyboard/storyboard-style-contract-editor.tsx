"use client";

import { useEffect, useRef, useState } from "react";
import { Badge, Button, Field, PANEL_2, Select, Spinner, Textarea, WELL } from "@/components/ui/primitives";
import {
  fetchStoryboardPanelHistory,
  listStyles,
  proposeStoryboardStyleContracts,
  recordStyleAdoption,
  saveStoryboardBoardStyleCandidates,
  saveStoryboardBoardStyleContract,
  viewUrl,
} from "@/lib/api-client";
import {
  storyboardComparisonArms,
  storyboardComparisonPrompt,
  storyboardRecoveredComparisonArt,
} from "@/lib/projects/storyboard-style-comparison";
import type { StyleLibraryEntry } from "@/lib/api-client";
import { styleEntryIsLook } from "@/lib/projects/style-input";
import type { ComfyRef } from "@/lib/projects/types";
import { cn } from "@/lib/utils";
import {
  STORYBOARD_STYLE_CONTRACT_AUTHORED_FIELDS,
  STORYBOARD_STYLE_CONTRACT_MAX_FIELD_CHARS,
  STORYBOARD_STILL_FINISHES,
  parseStoryboardStyleCandidates,
  parseStoryboardStyleContract,
  storyboardStyleContractIsEmpty,
  storyboardStyleContractAdvisories,
  storyboardStyleContractSketchLanguage,
  type StoryboardStyleCandidate,
  type StoryboardStyleContractV1,
} from "@/lib/projects/storyboard-style-contract";
import {
  STORYBOARD_MONOCHROME_MEDIA,
  STORYBOARD_SKETCH_FIDELITIES,
  STORYBOARD_SKETCH_MEDIA,
  storyboardBoardStoredStyle,
  storyboardStoredStyleSignature,
  type StoryboardBoardV1,
  type StoryboardSketchFidelity,
  type StoryboardSketchMedium,
} from "@/lib/projects/storyboard-board-types";

/**
 * The board's shared style, in the two layers that must not be confused.
 *
 * The UI's whole job here is to make the split obvious BEFORE a producer types,
 * because the failure it prevents is invisible after the fact: five panels came
 * back in five different media on 2026-08-27 and nothing on screen explained
 * why. So the three sketch fields sit together under one heading that says they
 * reach every panel, the film's look sits apart under a heading that says it
 * does not, and the composed result is shown verbatim.
 *
 * Advisories are shown, never enforced. A producer is allowed to write a
 * contract this lane will handle badly; they are not allowed to be surprised by
 * it.
 */
export function StoryboardStyleContractEditor({
  projectId,
  board,
  disabled,
  onSaved,
}: {
  projectId: string;
  board: StoryboardBoardV1;
  /** True while the board is doing something else, so two writes cannot race. */
  disabled: boolean;
  onSaved: (board: StoryboardBoardV1) => void;
}) {
  // One reader for all three pieces of stored style -- see
  // `storyboardBoardStoredStyle`. Three separate reads is how Revert came to
  // cover two of the three fields and the resync none of them.
  const storedStyle = storyboardBoardStoredStyle(board);
  const stored = storedStyle.contract;
  const [draft, setDraft] = useState<StoryboardStyleContractV1>(stored);
  /*
   * THE PRODUCER'S OWN STYLE LIBRARY, offered here as WORDS to copy.
   *
   * Loaded lazily and failing to an empty list on purpose: the library is a
   * convenience on this surface, and a style service that is down must not stop
   * a producer authoring a contract by hand. An empty list simply renders
   * nothing, which is also what a producer with no saved styles sees.
   */
  const [library, setLibrary] = useState<readonly StyleLibraryEntry[]>([]);
  /*
   * WHICH LIBRARY STYLE THE DRAFT'S TAGS CAME FROM, held until the save lands.
   *
   * Not recorded on the click. Picking a style only fills the draft, and a
   * producer who picks one, looks at the composed text and then Reverts has
   * chosen nothing -- a ledger row written on the click would be a preference
   * they did not express. Recorded after the contract is stored, which is also
   * the order the style bake-off uses and for the same reason: a lost
   * observation costs a row in the Glass Box, a failed save costs the choice.
   */
  const [pickedStyle, setPickedStyle] = useState<string | null>(null);
  /*
   * OPEN WHEN THERE IS NOTHING TO SHOW YET, closed once a look is settled.
   *
   * The board renders style -> compare -> sketch, which is the right order, but
   * this section starts collapsed -- so on a new board the first thing a
   * producer actually sees is Compare looks, and the step that decides what
   * every sketch looks like is a closed strip above it. The order was right and
   * did not read that way.
   *
   * Once the board HAS a contract the collapsed state is correct: the look is
   * decided, and the panels below are the work. So this opens itself exactly
   * once, on the boards that have not chosen yet.
   */
  const [open, setOpen] = useState(() => storyboardStyleContractIsEmpty(
    parseStoryboardStyleContract(board.styleContract),
  ));
  const [fidelity, setFidelity] = useState(storedStyle.fidelity);
  const [medium, setMedium] = useState(storedStyle.medium);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [concept, setConcept] = useState("");
  const [proposing, setProposing] = useState(false);
  const [brainWarning, setBrainWarning] = useState<string | null>(null);
  /*
   * PROPOSED DIRECTIONS LIVE ON THE BOARD, NOT IN THIS COMPONENT.
   *
   * They were `useState` and nothing else could read them: closing this strip
   * threw away three brain calls, and the comparison below went on drawing the
   * eight house looks because it had no way to know what had been proposed for
   * this piece. Seeded from the board and re-read whenever the board's stored
   * candidates move, so a proposal made here reaches every other surface.
   */
  /*
   * RE-PARSED, not read raw -- and that is what keeps this list aligned with
   * `boardArms` below, which is the only thing linking a rendered card to its
   * drawn picture. Parsing drops an entry it cannot use, so the raw list and
   * the parsed arms can differ in length, and an index taken across the two
   * would show one direction's card under another direction's name.
   */
  const candidates: readonly StoryboardStyleCandidate[] = board.styleCandidates
    ? parseStoryboardStyleCandidates(board.styleCandidates) ?? []
    : [];
  /*
   * THE LEAD PANEL, which is what a story card draws.
   *
   * The first panel by order rather than a picked one: this strip is a
   * decision about the whole board, and the comparison below -- which draws
   * these -- defaults to the same panel, so the two agree about which picture
   * is being shown without either telling the other.
   */
  const leadPanel = [...board.panels].sort((a, b) => a.order - b.order)[0] ?? null;
  const [storyCards, setStoryCards] = useState<ReadonlyMap<string, ComfyRef>>(new Map());
  /*
   * WHICH DIRECTION THIS DRAFT CAME FROM, so saving can record that stage 4
   * happened. Null when the producer wrote their own words, and saving then
   * records no confirmation at all -- an untouched default must not read as a
   * decision, which is the same rule the setup wizard's checklist follows.
   */
  const [usedCandidate, setUsedCandidate] = useState<string | null>(null);
  /*
   * Whether the three looks were chosen FOR this concept or fell back to the
   * authored trio. Reported separately from `brainWarning` because a producer
   * acts on them differently: a warning means the contracts fell back to their
   * seeds, this means the looks were never matched at all, and both can be
   * true at once.
   */
  const [looksMatched, setLooksMatched] = useState<boolean | null>(null);

  /*
   * RESYNC WHEN THE BOARD'S STORED STYLE CHANGES UNDERNEATH THIS EDITOR.
   *
   * `draft`, `fidelity` and `medium` are useState INITIALISERS. They read the
   * board once, on mount, and this component is mounted keyless inside a branch
   * that never flips -- so it never remounts. When the style bake-off adopted a
   * look, it PATCHed the contract and pushed a fresh board down, and this editor
   * went on showing the pre-adoption values. "Save board style" then wrote those
   * stale values back, silently reverting the adoption the producer had just
   * made, and marking every panel stale into the bargain.
   *
   * Keyed on the STORED signature, not on the board object, so this fires only
   * when the stored style actually moves. An in-progress edit survives every
   * unrelated board change -- a panel render settling, a reorder, an approval --
   * because none of those touch this signature.
   *
   * A remote change does discard an unsaved local edit, and that is the right
   * way round: the alternative is what shipped, where the local copy silently
   * won and undid a deliberate adoption.
   */
  const storedSignature = storyboardStoredStyleSignature(board);
  const lastSignature = useRef(storedSignature);
  useEffect(() => {
    if (lastSignature.current === storedSignature) return;
    lastSignature.current = storedSignature;
    const next = storyboardBoardStoredStyle(board);
    setDraft(next.contract);
    setFidelity(next.fidelity);
    setMedium(next.medium);
  }, [storedSignature, board]);

  /*
   * WHAT THE LEAD PANEL HAS ALREADY BEEN DRAWN AS, one picture per direction.
   *
   * Stage 3 asks for a generated preview per option, and this is it: the
   * producer's OWN panel in their own three directions, not eight house looks
   * and not a shipped reference scene. Recovered from the ledger rather than
   * rendered here -- the comparison below already owns the draw loop, with the
   * restyle-and-restore dance a render needs, and a second copy of that is
   * exactly the duplication that goes unnoticed until the two disagree.
   *
   * So this surface shows the cards once they exist and says plainly when they
   * do not. Both surfaces recover through the same shared rule, keyed on the
   * exact composed prompt, so a picture drawn below appears here.
   */
  /*
   * Loaded once on mount. The library is global rather than per-project, so
   * nothing about this board invalidates it, and a producer who saves a new
   * style mid-session gets it on the next visit rather than never -- the same
   * trade every other global list on this surface makes.
   */
  useEffect(() => {
    let live = true;
    void listStyles()
      .then((entries) => { if (live) setLibrary(entries.filter(styleEntryIsLook)); })
      .catch(() => { if (live) setLibrary([]); });
    return () => { live = false; };
  }, []);

  const boardArms = storyboardComparisonArms(board);
  const armSignature = boardArms.map((arm) => arm.id).join("\u0000");
  useEffect(() => {
    let live = true;
    if (!leadPanel || boardArms.length === 0) { setStoryCards(new Map()); return; }
    void fetchStoryboardPanelHistory(projectId, leadPanel.id)
      .then((entries) => {
        if (!live) return;
        const found = storyboardRecoveredComparisonArt(
          boardArms.map((arm) => ({
            id: arm.id, prompt: storyboardComparisonPrompt(board, leadPanel, arm),
          })),
          entries,
        );
        const cards = new Map<string, ComfyRef>();
        for (const [id, hit] of found) cards.set(id, hit.ref);
        setStoryCards(cards);
      })
      .catch(() => { if (live) setStoryCards(new Map()); });
    return () => { live = false; };
    /*
     * Deliberately keyed on the ARM IDS and the panel, not on the whole board.
     * The board object is replaced on every panel render settling, and
     * refetching this history each time would put a request behind every
     * sketch on a nine-panel pass for a strip nobody is looking at.
     */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, leadPanel?.id, armSignature]);

  /* WITH THE MEDIUM the producer has chosen in this very editor, so the colour
   * advisory does not tell someone on a colour board that hue "cannot render". */
  const advisories = storyboardStyleContractAdvisories(draft, medium);
  /*
   * WHAT IS ACTUALLY ADDED TO EVERY PANEL, which on a colour board is four
   * fields and not three.
   *
   * This called the THREE-FIELD helper, so the "Added to every panel"
   * disclosure below showed `world`/`staging`/`light` while the composer was
   * also adding `filmLook` on every medium except graphite. That is the same
   * defect as the panel editor's, one component over -- and the guard added
   * with that fix cannot see it, because that guard counts the arguments of
   * `composeStoryboardSketchPrompt` and this calls the helper instead.
   */
  const shared = [
    storyboardStyleContractSketchLanguage(draft),
    STORYBOARD_MONOCHROME_MEDIA.has(medium) ? "" : draft.filmLook.trim().replace(/[.\s]+$/, ""),
  ].filter((part) => part.length > 0).join(". ");
  /*
   * THE MEDIUM COUNTS AS A CHANGE. It was omitted, so picking a different
   * medium left Save disabled and Revert unable to undo it -- and since the
   * advisory above now reads from this same local `medium`, the producer was
   * told "this board's sketches are in colour" about a board that was still
   * graphite and could not be saved from here. `fidelity` joined this list when
   * it was added; `medium` never did.
   */
  /*
   * OFF THE SHARED FIELD LIST. This was a literal four-key array and is the
   * reason that list exists: `fidelity` was added to it and `medium` was not,
   * which left Save disabled on a change the producer had just made. A style
   * adopted from the library writes only the two tag fields, so on the old array
   * an adoption would have been invisible to Save -- the same bug, third time.
   */
  const dirty = STORYBOARD_STYLE_CONTRACT_AUTHORED_FIELDS
      .some((key) => String(draft[key] ?? "").trim() !== String(stored[key] ?? "").trim())
    || fidelity !== storedStyle.fidelity
    || medium !== storedStyle.medium;

  const set = (key: keyof Omit<StoryboardStyleContractV1, "version">, value: string) => {
    setDraft((current) => ({ ...current, [key]: value }));
  };

  async function save() {
    setBusy(true);
    setError(null);
    try {
      onSaved(await saveStoryboardBoardStyleContract(
        projectId, draft, fidelity, medium,
        /*
         * null WITHDRAWS, undefined LEAVES ALONE, and the difference matters.
         * Picking a library style restyles the board away from every offered
         * direction, so a stored confirmation has to be withdrawn rather than
         * merely not-rewritten -- `undefined` here left the old title standing
         * on a board that no longer matched it.
         */
        pickedStyle ? null : (usedCandidate ?? undefined),
      ));
      /*
       * AFTER the contract is stored, and its failure ignored -- see
       * `pickedStyle`. The rejected half is what makes the row informative:
       * "adopted Techwear over Gouache and Datamosh" is a preference and
       * "adopted Techwear" is not, so everything else that was on offer goes
       * with it and the route drops the adopted one from that list.
       */
      if (pickedStyle) {
        void recordStyleAdoption(
          projectId, pickedStyle, library.map((entry) => entry.id), null,
        ).catch(() => {});
        setPickedStyle(null);
      }
    } catch (cause) {
      /*
       * The route refuses a save while any panel is sketching, and its message
       * names how many to wait for. Surfacing it verbatim is the point: a bare
       * "could not save" would leave the producer with no action.
       */
      setError(cause instanceof Error ? cause.message : "Could not save the board style.");
    } finally {
      setBusy(false);
    }
  }

  async function propose() {
    setProposing(true);
    setError(null);
    try {
      const proposed = await proposeStoryboardStyleContracts(projectId, concept);
      /*
       * PERSISTED BEFORE THEY ARE SHOWN, and the saved board is what renders.
       * A proposal held only in this component was invisible to the comparison
       * below, so a producer read three directions written for their piece and
       * then compared eight house looks -- the two surfaces disagreed about
       * what the options even were. The route re-parses and re-checks them, so
       * what comes back is what any other surface will read.
       */
      onSaved(await saveStoryboardBoardStyleCandidates(projectId, {
        candidates: proposed.candidates,
      }));
      /*
       * The brain being down is now a warning beside three usable looks rather
       * than a 502 that discards them: every catalog entry falls back to its own
       * authored contract. Shown, never swallowed -- a producer who does not
       * know the brain is down cannot tell an authored look from an adapted one.
       */
      setBrainWarning(proposed.brainWarning);
      setLooksMatched(proposed.looksMatchedToConcept ?? null);
      setUsedCandidate(null);
    } catch (cause) {
      setBrainWarning(null);
      setError(cause instanceof Error ? cause.message : "Could not reach the local brain.");
    } finally {
      setProposing(false);
    }
  }

  const authored = [stored.world, stored.staging, stored.light, stored.filmLook]
    .filter((value) => value.trim().length > 0).length;

  return (
    <div className={cn(PANEL_2)}>
      <button
        type="button"
        className="focusable flex w-full items-center gap-2 px-3 py-2 text-left"
        onClick={() => setOpen((value) => !value)}
      >
        <span className="text-2xs font-semibold uppercase tracking-wider text-muted">
          Board style
        </span>
        {authored > 0 ? (
          <Badge tone="muted">{authored} of 4 set</Badge>
        ) : !storyboardStyleContractIsEmpty(stored) ? (
          <Badge tone="muted">{board.styleConfirmedCandidate?.trim() || "Style tags set"}</Badge>
        ) : (
          <Badge tone="neutral">not set</Badge>
        )}
        <span className="ml-auto text-2xs text-muted">{open ? "Hide" : "Edit"}</span>
      </button>

      {open && (
        <div className="space-y-3 border-t border-line px-3 py-3">
          <p className="text-meta leading-relaxed text-muted">
            These first three go into every panel on the board, so all of them read as one
            film.{STORYBOARD_MONOCHROME_MEDIA.has(medium)
              ? " Write them tonally: a monochrome sketch cannot show a colour."
              : " This board's sketches are in colour, so keep the palette in Film look and"
                + " describe these three in shape, light and contrast."}
          </p>

          {/*
            THE PICKER SITS ABOVE THE FIELDS on purpose. A producer who has not
            decided yet describes the piece and takes a direction; one who has
            simply types. Choosing a candidate FILLS the boxes rather than
            saving, so the words are still theirs to edit and nothing is written
            until they say so.
          */}
          <div className={cn(PANEL_2, "space-y-2 px-2.5 py-2")}>
            <p className="text-2xs font-semibold uppercase tracking-wider text-muted">
              Not sure yet? Describe the piece
            </p>
            <Textarea
              id="storyboard-style-concept"
              rows={2}
              value={concept}
              maxLength={2_000}
              placeholder="a lone synth player on a rainy rooftop at dawn, patient and cold"
              onChange={(event) => setConcept(event.target.value)}
            />
            <Button
              size="sm"
              disabled={proposing || concept.trim().length === 0}
              onClick={() => void propose()}
            >
              {proposing ? <Spinner /> : null}
              {candidates.length > 0 ? " Try three more" : " Suggest three directions"}
            </Button>

            {brainWarning && (
              /*
               * Not an error, and deliberately not styled as one: three usable
               * looks are on screen underneath it. It says WHY they are the
               * authored versions, which is the difference between "the brain
               * is down" and "these do not mention your concept".
               */
              <p className="rounded border border-warm/40 bg-warm/5 px-2 py-1 text-2xs leading-relaxed text-warm">
                {brainWarning}
              </p>
            )}

            {looksMatched === false && (
              <p className={cn(PANEL_2, "px-2 py-1 text-2xs leading-relaxed text-muted")}>
                These three are the house spread, not looks chosen for this piece
                -- the brain could not pick a complete set. The words in each are
                still written for your concept.
              </p>
            )}

            {candidates.length > 0 && (
              <ul className="space-y-1.5">
                {candidates.map((candidate, index) => (
                  <li key={candidate.title} className={cn(PANEL_2, "px-2.5 py-2")}>
                    {/*
                      SHOW THE LOOK, DO NOT ONLY DESCRIBE IT.
                      Three candidates arrived as three paragraphs about world,
                      staging and light, and a producer could not see any of
                      them -- while the JPEG for each one's base look was already
                      on disk, shipped and unused. The wizard's picker has shown
                      these since it was built; the board never did.

                      Labelled as the base look's own reference scene rather than
                      this concept, because that is what it is: one scene, one
                      seed, the look as the sole variable. Drawing this panel in
                      each look is what shows YOUR concept, and that is the
                      bake-off below.

                      `catalogId` is null only for a candidate generated along a
                      bare prose direction, which predates the catalog -- those
                      keep the text-only shape they always had.
                    */}
                    {/*
                      THE PRODUCER'S OWN PANEL WHEN IT HAS BEEN DRAWN THIS WAY,
                      and the base look's shipped reference scene until then.

                      A real card always wins, and the caption says which is
                      which -- the shipped proof is a different scene entirely,
                      so showing one unlabelled beside a real one would be worse
                      than showing nothing.
                    */}
                    {storyCards.has(boardArms[index]?.id ?? "") ? (
                      <>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          data-zoom
                          src={viewUrl(storyCards.get(boardArms[index]!.id)!)}
                          alt={`${leadPanel?.beat || "The first panel"} in ${candidate.title}`}
                          loading="lazy"
                          className="mb-1 aspect-video w-full cursor-zoom-in rounded border border-line object-cover"
                        />
                        <p className="mb-2 text-2xs text-muted">
                          Your first panel, drawn this way.
                        </p>
                      </>
                    ) : candidate.catalogId ? (
                      <>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={`/style-proofs/${candidate.catalogId}.jpg`}
                          alt={`${candidate.catalogName ?? candidate.title} reference scene`}
                          loading="lazy"
                          className="mb-1 aspect-video w-full rounded border border-line/60 object-cover opacity-80"
                        />
                        <p className="mb-2 text-2xs text-muted">
                          The base look's own reference scene, not your piece.
                          Compare looks below draws your panel in each of these.
                        </p>
                      </>
                    ) : null}
                    <div className="flex items-baseline gap-2">
                      <span className="text-meta font-semibold text-fg">{candidate.title}</span>
                      {candidate.catalogName && (
                        <span className="text-2xs text-muted">{candidate.catalogName}</span>
                      )}
                      {/*
                        The catalog NAME rather than a title the model reinvents
                        on every roll. That stability is the whole feature: a
                        producer can ask for Signal Noir again next week.
                      */}
                      {candidate.fromSeed && <Badge tone="muted">as authored</Badge>}
                      {board.styleConfirmedCandidate === candidate.title && (
                        <Badge tone="good">confirmed</Badge>
                      )}
                      {usedCandidate === candidate.title
                        && board.styleConfirmedCandidate !== candidate.title && (
                        <Badge tone="warm">unsaved</Badge>
                      )}
                      {candidate.advisories.length > 0 && (
                        <Badge tone="warm">{candidate.advisories.length} advisory</Badge>
                      )}
                      <button
                        type="button"
                        className="focusable ml-auto rounded border border-line px-2 py-0.5 text-2xs text-fg"
                        onClick={() => {
                          setDraft(candidate.contract);
                          setUsedCandidate(candidate.title);
                        }}
                      >
                        Use this
                      </button>
                    </div>
                    <p className="mt-1 text-2xs leading-relaxed text-muted">
                      {storyboardStyleContractSketchLanguage(candidate.contract)}
                    </p>
                    <p className="mt-1 text-2xs leading-relaxed text-muted/70">
                      Film look: {candidate.contract.filmLook || "not proposed"}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <Field
            label="World"
            hint="What the piece is made of and where it happens. Shared by every panel."
            htmlFor="storyboard-style-world"
          >
            <Textarea
              id="storyboard-style-world"
              rows={2}
              value={draft.world}
              maxLength={STORYBOARD_STYLE_CONTRACT_MAX_FIELD_CHARS}
              placeholder="post-industrial rail infrastructure, wet and empty, pre-dawn"
              onChange={(event) => set("world", event.target.value)}
            />
          </Field>

          <Field
            label="Staging"
            hint="How the frame is built. State it physically: waist-up and filling the frame is an instruction, close is not."
            htmlFor="storyboard-style-staging"
          >
            <Textarea
              id="storyboard-style-staging"
              rows={2}
              value={draft.staging}
              maxLength={STORYBOARD_STYLE_CONTRACT_MAX_FIELD_CHARS}
              placeholder="wide and static, architecture carries the frame, horizon low"
              onChange={(event) => set("staging", event.target.value)}
            />
          </Field>

          <Field
            label="Light"
            hint="Tonal, not coloured. Graphite draws contrast and shadow perfectly well."
            htmlFor="storyboard-style-light"
          >
            <Textarea
              id="storyboard-style-light"
              rows={2}
              value={draft.light}
              maxLength={STORYBOARD_STYLE_CONTRACT_MAX_FIELD_CHARS}
              placeholder="one hard source, deep shadow, high contrast"
              onChange={(event) => set("light", event.target.value)}
            />
          </Field>

          <Field
            label="Film look"
            /*
             * "This never goes into a sketch, so changing it costs no
             * re-render" was true only on graphite and is the most expensive
             * kind of wrong: it promises a free edit that on a colour board
             * moves every panel's source SHA and is refused at 409 while a
             * panel is rendering.
             */
            hint={STORYBOARD_MONOCHROME_MEDIA.has(medium)
              ? "The colour world of the finished video. It stays out of a monochrome sketch, so changing it costs no re-render."
              : "The colour world of the finished video. This board's sketches are in colour, so it goes into them too and changing it re-renders every panel."}
            htmlFor="storyboard-style-film-look"
          >
            <Textarea
              id="storyboard-style-film-look"
              rows={2}
              value={draft.filmLook}
              maxLength={STORYBOARD_STYLE_CONTRACT_MAX_FIELD_CHARS}
              placeholder="cold blue-grey daylight against one warm sodium source"
              onChange={(event) => set("filmLook", event.target.value)}
            />
          </Field>

          <Field
            label="Still finish"
            hint="How the still from a sketch is finished. Does not reach a sketch. Unset means as the film look reads."
            htmlFor="storyboard-style-finish"
          >
            <Select
              id="storyboard-style-finish"
              value={draft.finish}
              onChange={(event) => set("finish", event.target.value)}
            >
              {STORYBOARD_STILL_FINISHES.map((entry) => (
                <option key={entry.id} value={entry.id}>{entry.label}</option>
              ))}
            </Select>
          </Field>

          {/*
            THE FILM'S RENDERING TREATMENT, in the two slots the style library
            was measured in.

            43 renders on one subject and one seed, 2026-08-31: with no style
            language at all the model returns a PHOTOGRAPH, so a style that comes
            back photoreal did nothing -- it failed silently by handing back the
            default. Format tags move it reliably; a bare artist name does not
            ("Arcane by Fortiche" alone was indistinguishable from the control,
            the same name after a format's tags changed the treatment
            decisively). Hence two lists rather than one prose box.

            THE TREATMENT IS ALSO THE SKETCH IDIOM. It replaces the engine's
            medium clause rather than joining it, so a prompt states how it is
            drawn exactly once -- two statements is the five-media failure. That
            is what makes three directions look like three directions instead of
            three lighting variations of one, which is what #81 was filed about.
            The taxonomy stays out of a sketch; genre is not a rendering.

            So editing the treatment DOES re-render every panel on a board that
            has one, and the hint below says so.
          */}
          {library.length > 0 && (
            <Field
              label="From your style library"
              hint={
                "Copies the style's words into the two boxes below. Nothing is bound by id "
                + "-- the board stores the words, so deleting a style later cannot change "
                + "what this board renders."
              }
              htmlFor="storyboard-style-library"
            >
              <div id="storyboard-style-library" className="flex flex-wrap gap-1.5">
                {library.map((entry) => {
                  const taken = draft.tags === entry.tags.join(", ")
                    && draft.styleTags === entry.styleTags.join(", ");
                  return (
                    <Button
                      key={entry.id}
                      size="sm"
                      variant={taken ? "primary" : "subtle"}
                      disabled={disabled || busy}
                      title={entry.note || entry.name}
                      onClick={() => {
                        /*
                         * The WORDS, joined the way the library stores them.
                         * Never the id: #57 settled that a style reaches a
                         * render as prompt text and resolves nothing, and the
                         * board's contract has carried words since it existed.
                         */
                        setDraft((current) => ({
                          ...current,
                          tags: entry.tags.join(", "),
                          styleTags: entry.styleTags.join(", "),
                        }));
                        setPickedStyle(entry.id);
                        /*
                         * AND THE CONFIRMATION GOES WITH THEM. The board is now
                         * styled by a library entry, which is not one of the
                         * three offered directions -- so a standing
                         * confirmation would name a direction the board is not
                         * in. Same rule the bake-off applies through
                         * `storyboardArmConfirmation`: library adopts to null.
                         */
                        setUsedCandidate(null);
                      }}
                    >
                      {entry.name}
                      {entry.proof ? "" : " (no proof)"}
                    </Button>
                  );
                })}
              </div>
            </Field>
          )}

          <Field
            label="Genre tags"
            hint="Taxonomy, comma separated: Tech Noir, Glitch Art. Reaches the keyframe, never a sketch, so editing it costs no re-render."
            htmlFor="storyboard-style-tags"
          >
            <Textarea
              id="storyboard-style-tags"
              rows={2}
              value={draft.tags ?? ""}
              maxLength={STORYBOARD_STYLE_CONTRACT_MAX_FIELD_CHARS}
              placeholder="Tech Noir, Experimental Film, Glitch Art"
              onChange={(event) => set("tags", event.target.value)}
            />
          </Field>

          <Field
            label="Rendering treatment"
            hint={
              (draft.styleTags ?? "").trim()
                ? "How the frame is RENDERED, comma separated: heavy film grain, lens flare. "
                  + "This states the idiom for the sketches too, in place of the engine's own — "
                  + "so changing it re-renders every panel."
                : "How the finished frame is RENDERED, comma separated: heavy film grain, lens "
                  + "flare. The slot that does the heavy lifting. Fill it and the panels are "
                  + "drawn in it too, rather than in the engine's default."
            }
            htmlFor="storyboard-style-style-tags"
          >
            <Textarea
              id="storyboard-style-style-tags"
              rows={2}
              value={draft.styleTags ?? ""}
              maxLength={STORYBOARD_STYLE_CONTRACT_MAX_FIELD_CHARS}
              placeholder="machine vision style, heavy film grain, digital noise overlay"
              onChange={(event) => set("styleTags", event.target.value)}
            />
          </Field>

          {/*
            THE FINISH AND MEDIUM PICKERS WERE DELETED HERE (2026-08-31).

            They offered four media and three finishes -- twelve combinations of
            "how is this drawn" -- stacked on top of the look, which is already
            the art style and the colour. The owner: "we only need one style of
            sketching that encompasses the art style and color scheme approved
            ... there is no reason for 8 different sketch styles, that was a
            misunderstanding."

            Worse, the DEFAULT of that menu was `graphite`, the one medium that
            deliberately excludes `filmLook`. A producer picked Signal Noir and
            the composed sketch prompt then read "every colour described above
            drawn instead as a shade of grey". The two pickers did not merely
            add choices; the choice they defaulted to threw the approved look
            away.

            The board now draws in one style, `luminous-line`, taken from the
            owner's own reference boards, which carries the palette into every
            panel. Both values remain in the type as stored-value parsers, so a
            board written before today loads and composes exactly as it did.

            What is added to every panel is disclosed below, so the producer can
            still SEE what the sketch will say -- the transparency the pickers
            were carrying is kept without the twelve-way decision.
          */}

          {advisories.length > 0 && (
            <ul className="space-y-1.5">
              {advisories.map((advisory) => (
                <li
                  key={`${advisory.field}-${advisory.code}`}
                  className="rounded-md border border-warm/40 bg-warm/5 px-2.5 py-1.5 text-2xs leading-relaxed text-warm"
                >
                  <span className="font-semibold uppercase tracking-wider">
                    {advisory.field}
                  </span>{" "}
                  {advisory.message}
                </li>
              ))}
            </ul>
          )}

          {shared && (
            <div className="space-y-1">
              <p className="text-2xs font-semibold uppercase tracking-wider text-muted">
                Added to every panel
              </p>
              <p className={cn(WELL, "px-2.5 py-2 font-mono text-meta leading-relaxed text-muted")}>
                {shared}
              </p>
            </div>
          )}

          {error && <p className="text-meta leading-snug text-danger">{error}</p>}

          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="primary"
              disabled={busy || disabled || !dirty}
              onClick={() => void save()}
            >
              {busy ? <Spinner /> : null} Save board style
            </Button>
            <Button
              size="sm"
              disabled={busy || !dirty}
              /*
               * REVERT EVERYTHING `dirty` COUNTS. It reset only the four text
               * fields, so after changing Finish or Medium -- just to see the
               * options -- Revert was ENABLED and did nothing at all, twice, and
               * stayed enabled. The select kept the new value, and "Save board
               * style" beside it was live and captioned "Saving restyles every
               * panel": recomputing the panel digests over the real board shows
               * that switching medium alone marks 4 of 4 panels for redrawing.
               * Only a page reload put the true value back.
               *
               * The file's own comment above `dirty` already named this failure
               * -- "picking a different medium left Save disabled and Revert
               * unable to undo it" -- and only the Save half had been fixed.
               */
              onClick={() => {
                setDraft(storedStyle.contract);
                setFidelity(storedStyle.fidelity);
                setMedium(storedStyle.medium);
                /*
                 * INCLUDING WHICH DIRECTION WAS TAKEN. Left set, a producer who
                 * pressed Use this, changed their mind, reverted and then saved
                 * an unrelated edit would have the board record a direction they
                 * had just backed out of -- a confirmation nobody made.
                 */
                setUsedCandidate(null);
              }}
            >
              Revert
            </Button>
            {dirty && (
              <span className="text-2xs text-muted">
                Saving restyles every panel, so sketches will need redrawing.
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
