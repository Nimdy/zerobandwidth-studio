"use client";

import type { storyboardGuidedMotionSeed } from "@/lib/projects/storyboard-board-types";
import { Badge, Button, Field, PANEL_2, PanelTitle, Textarea, TextInput } from "@/components/ui/primitives";
import { LtxGuidedPromptPanel } from "@/components/ltx-guided-prompt";
import { LTX_PACKAGE_LABELS, ltxPackageRetirementReason, type LtxPackageId } from "@/lib/comfy/ltx-package-selection";
import type { Violation } from "@/lib/comfy/prompt-contracts";
import type { PromptAdvisory } from "@/lib/projects/prompt-advisories";
import type { LtxShotConfiguration } from "@/lib/projects/ltx-shot-configuration";
import { PUBLIC_ALPHA_LEGACY_MOTION_PAUSED_MESSAGE } from "@/lib/recovery/authority";
import type { ComfyRef, Shot } from "@/lib/projects/types";
import { cn, shortenUuids } from "@/lib/utils";

/**
 * WHERE EACH SLOT BINDS, BEHIND ONE DISCLOSURE (2026-09-27). Every slot printed its API Workflow path
 * (`["1007","inputs","text"]`) beside it and a system value its full ComfyUI path with three UUIDs; the
 * artist's Motion view carried twelve of those. The paths and the exact values are kept here, whole, in
 * mono, one click away; the slots show their value with each UUID cut to its short form.
 */
function SlotPaths({ slots }: { slots: Extract<LtxShotConfiguration, { state: "ready" }>["slots"] }) {
  return (
    <details className={cn(PANEL_2, "px-3 py-2")}>
      <summary className="focusable cursor-pointer text-xs font-medium text-fg">Graph paths<span className="ml-2 text-2xs font-normal text-muted">where each slot binds in the workflow, and its exact value</span></summary>
      <ul aria-label="Exact API Workflow paths" className="mt-2 space-y-1 font-mono text-2xs text-muted">
        {slots.map((slot) => {
          const value = slot.binding.mode === "system" ? String(slot.binding.value) : null;
          return <li key={slot.id} className="break-all"><span className="text-fg">{slot.label}</span> {JSON.stringify(slot.path)}{value !== null && shortenUuids(value) !== value ? <> · {value}</> : null}</li>;
        })}
      </ul>
    </details>
  );
}

function capabilityBadge(state: string): { label: string; tone: "good" | "accent" | "warm" | "muted" } {
  if (state === "declared-slot") return { label: "declared slot", tone: "good" };
  if (state === "workflow-owned") return { label: "workflow-owned", tone: "accent" };
  if (state === "app-planning") return { label: "app planning", tone: "accent" };
  if (state === "reference-only") return { label: "reference only", tone: "warm" };
  return { label: "not declared", tone: "muted" };
}

export function LtxShotConfigurationPanel({
  configuration,
  violations,
  showLint,
  onToggleLint,
  onPromptChange,
  onSeedChange,
  onRerollSeed,
  onNegativePromptChange,
  negativeIsProjectDefault,
  negativeFightsCast,
  onUseProjectNegativeChange,
  projectId,
  shotId,
  exactPrompt,
  keyframePrompt,
  separatedPromptStages,
  sceneBuilderAuthored,
  referenceSheetLane,
  keyframe,
  hasUnsavedDraft,
  sourceRevisionKey,
  onGuidedPromptAccepted,
  onKeyframePromptChange,
  motionPromptNameWarning,
  promptAdvisories,
  castNames,
  hideKeyframeAuthoring = false,
  referenceOnly = false,
  guidedBoardSeed = null,
  part = "all",
}: {
  /**
   * Which half to show (owner, 2026-12-07: the Motion room was one long form). "words" is what the clip says: the
   * motion words with their marks, the keyframe words and the guided writer. "run" is the exact run: the package,
   * negative, seed, every declared input and the fixed facts. "all" is both, as every other caller shows it.
   */
  part?: "all" | "words" | "run";
  /** The guided motion panel's starting words from the Shot's board panel, when it has one. */
  guidedBoardSeed?: ReturnType<typeof storyboardGuidedMotionSeed> | null;
  hideKeyframeAuthoring?: boolean;
  referenceOnly?: boolean;
  configuration: LtxShotConfiguration;
  violations: Violation[];
  showLint: boolean;
  onToggleLint: () => void;
  onPromptChange: (value: string) => void;
  /**
   * Set when the clip text names a character the project knows, because on this
   * model that name is likely to be SUNG -- audio and picture are generated
   * together. Advisory only; computed by the caller from the LIVE draft so it
   * appears as the producer types rather than after a save.
   */
  motionPromptNameWarning?: string | null;
  /**
   * The measured prompt advisories for this text (`lib/projects/prompt-advisories`).
   * Each one is a defect that reached a delivered cut -- a tripod drawn into an
   * empty room, a negation that injected the word it excluded, a wardrobe list
   * that stole its modifier. Computed by the caller from the LIVE draft, for the
   * same reason the name warning is: a rule in a file protects nobody at the
   * moment they are typing.
   */
  promptAdvisories?: readonly PromptAdvisory[];
  /** Who is in the shot, so camera evidence is not applied to a being it never measured. */
  castNames?: readonly string[];
  onSeedChange: (value: number) => void;
  onRerollSeed: () => void;
  onNegativePromptChange: (value: string) => void;
  /** True while the shot inherits the project negative rather than overriding it. */
  negativeIsProjectDefault: boolean;
  negativeFightsCast: boolean;
  onUseProjectNegativeChange: (useProjectNegative: boolean) => void;
  projectId: string;
  shotId: string;
  exactPrompt: string;
  keyframePrompt: string;
  separatedPromptStages: boolean;
  /**
   * Did SCENE BUILDER author both prompt stages, or did a producer type them?
   *
   * The attribution below was gated on `separatedPromptStages` alone, which says
   * only that the shot HAS two prompts. Since 2026-08-25 every cast shot does,
   * so the panel would have credited Scene Builder for text the producer wrote
   * themselves. Read from the stored `sceneBuilderProvenance`, never written
   * here.
   */
  sceneBuilderAuthored: boolean;
  referenceSheetLane: boolean;
  keyframe: ComfyRef | null;
  hasUnsavedDraft: boolean;
  sourceRevisionKey: string;
  onGuidedPromptAccepted: (shot: Shot) => void;
  onKeyframePromptChange: (value: string) => void;
}) {
  const words = part !== "run";
  const run = part !== "words";
  if (configuration.state !== "ready") {
    if (!words) return null;
    return (
      <div className="rounded-md border border-danger/40 bg-danger/10 px-3 py-3 text-xs text-danger">
        <div className="font-medium">Verified LTX configuration unavailable</div>
        <p className="mt-1 leading-relaxed">{configuration.message}</p>
        <p className="mt-1 text-meta text-muted">
          LTX submission is disabled. Keyframe preparation remains separate.{" "}
          {PUBLIC_ALPHA_LEGACY_MOTION_PAUSED_MESSAGE}
        </p>
      </div>
    );
  }

  const shortHash = configuration.package.rawSha256.slice(0, 12);
  /*
   * Follow the PIN, not the sovereign lane's fixed name. This read
   * LTX_PACKAGE_LABEL, so on an Ingredients-pinned Shot the badge said "LTX 2.5"
   * while the line directly beneath it printed the Ingredients package name and
   * hash — the panel contradicting itself about which Recipe would run.
   */
  const packageLabel = LTX_PACKAGE_LABELS[configuration.package.id as LtxPackageId]
    ?? configuration.package.displayName;
  const retirementReason = ltxPackageRetirementReason(configuration.package.id);
  return (
    <section className="space-y-3 rounded-lg border border-good/30 bg-good/[0.025] p-3">
      {run && <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <PanelTitle as="h4">Workflow configuration</PanelTitle>
            <Badge tone="good">Verified package</Badge>
            <Badge tone="accent">{packageLabel}</Badge>
          </div>
          <p className="mt-1 text-meta text-muted">
            {configuration.package.displayName} · revision <span className="font-mono">{shortHash}</span>
          </p>
        </div>
        <a href="/templates" className="focusable text-2xs text-accent hover:underline">
          Inspect package
        </a>
      </div>}

      {run && retirementReason && <p role="alert" className="text-xs text-warm">{retirementReason}</p>}

      {words && separatedPromptStages && !hideKeyframeAuthoring && (
        <details className={cn(PANEL_2, "px-3 py-2")} open>
          <summary className="focusable cursor-pointer text-xs font-medium text-fg">
            {referenceSheetLane ? "Keyframe prompt · the place" : "Keyframe visual prompt"}
            <span className="ml-2 text-2xs font-normal text-good">opening frame only</span>
            {referenceSheetLane && (
              <span className="ml-2 text-2xs font-normal text-warm">no people</span>
            )}
          </summary>
          {/*
            EDITABLE. This was a read-only <p>, and the only Textarea for the same
            field sat behind PUBLIC_ALPHA_LEGACY_MOTION_ENABLED, which is false —
            so every Scene-Builder-adopted shot rendered its opening frame from
            text no surface could change. Showing a value the producer cannot
            correct is worse than not showing it.
          */}
          <Textarea
            rows={4}
            className="mt-2"
            value={keyframePrompt}
            onChange={(event) => onKeyframePromptChange(event.target.value)}
            placeholder={referenceSheetLane
              /*
                A PLACEHOLDER MODELS THE TEXT, so it must model GOOD text. This
                ended "No person." — teaching the producer to write a negation
                into a prompt that gets bound, on a stack where a negation is
                read as the thing itself (§8w, §8ad, §8ar: the template's own
                negative node is dead by render). §8ax measured exactly this:
                a clean plate asked for with "no people" came back with a figure
                walking down the tunnel, and positive phrasing at the same seed
                came back empty.

                The badge and the explanation below still SAY the lane needs an
                empty place, which is guidance to the producer and correct. Only
                the modelled sentence changed.
              */
              ? "The place standing empty: architecture, surfaces, light, time of day, the ground bare and continuous."
              : "What the opening frame shows: subject, framing, light, place."}
          />
          <p className="mt-1.5 text-2xs leading-relaxed text-muted">
            Conditions the keyframe only. The motion prompt below is what the clip
            lane submits; editing one never rewrites the other.
            {referenceSheetLane && (
              <>
                {" "}This package carries the character on its reference sheet, so
                this prompt must describe an <strong className="text-warm">empty place</strong>.
                Naming a person here renders one into the plate, and the take spends
                itself fighting that face instead of using the sheet.
              </>
            )}
          </p>
        </details>
      )}

      <div className="space-y-3">
        {configuration.slots.map((slot) => {
          const isWords = slot.binding.mode === "editable" && slot.binding.control === "prompt";
          if (isWords ? !words : !run) return null;
          if (retirementReason && slot.binding.mode === "editable") {
            return <Field key={slot.id} label={slot.binding.control === "prompt" ? "Saved exact video instruction" : slot.label}>
              <p className="whitespace-pre-wrap break-words text-xs text-fg">{String(slot.binding.value)}</p>
            </Field>;
          }
          if (slot.binding.mode === "editable" && slot.binding.control === "prompt") {
            return (
              <Field
                key={slot.id}
                label={referenceOnly ? "Exact video instruction" : referenceSheetLane
                  ? "Clip prompt · the person and action"
                  : separatedPromptStages ? "LTX motion prompt" : slot.label}
                hint={referenceOnly ? "Describe each part of the reference sheet, the composition and treatment you want, then the action, camera and audio. This exact text is submitted without additions."
                  : referenceSheetLane
                  ? "Where the character is in that place, what she does, and how the light falls on her. One flowing paragraph, present tense, including the camera move and what can be heard. Say it here, not in the keyframe prompt. This package composes it with the frozen cast description before submitting."
                  : separatedPromptStages
                    ? "Exact continuous action, camera, end state, atmosphere, and audio. The source keyframe owns appearance and composition."
                    : "Exact text: the sovereign lane does not compose, translate, or enhance this value."}
              >
                <Textarea
                  rows={6}
                  /* The clip's words box: the Director's motion step brings "Change the words myself" here. */
                  data-motion-words=""
                  value={String(slot.binding.value)}
                  onChange={(event) => onPromptChange(event.target.value)}
                  placeholder="Describe one continuous shot, including camera direction and motion."
                />
                {motionPromptNameWarning && (
                  /*
                   * UNDER THE BOX THAT CAUSES IT, not in a summary elsewhere.
                   * The conditioned-keyframe advisory learned this the
                   * expensive way: it sat after the button it was meant to stop
                   * a producer pressing, and cost a render the day that was
                   * found. This one belongs against the text it is about, so
                   * the fix and the warning are in the same glance.
                   */
                  <p className="mt-1.5 rounded-md border border-warm/40 bg-warm/5 px-2 py-1.5 text-2xs leading-relaxed text-warm">
                    {motionPromptNameWarning}
                  </p>
                )}
                {/*
                 * Same place and same treatment as the name warning above, for
                 * the same reason: against the text it is about. Each advisory
                 * QUOTES what it matched, because the negation rule fires on
                 * innocent English too ("no more than an arm's length") and an
                 * artist must be able to dismiss a false positive at a glance
                 * rather than having to work out what the rule meant.
                 */}
                {(promptAdvisories ?? []).map((advisory) => (
                  <p
                    key={advisory.code}
                    className="mt-1.5 rounded-md border border-warm/40 bg-warm/5 px-2 py-1.5 text-2xs leading-relaxed text-warm"
                  >
                    <span className="font-semibold">&ldquo;{advisory.match}&rdquo;</span> — {advisory.message}
                  </p>
                ))}
                <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
                  {/*
                    On the sheet lane this caption used to read "Exact execution
                    text", which is false: `composeSheetPrompt` prepends the
                    frozen cast descriptor and appends a stability
                    sentence, so a 168-character authored prompt was submitted as
                    664 characters. Nothing rewrites the producer's WORDS — they
                    survive byte-for-byte, and the executed graph is hashed
                    against the submitted one — but the panel must not claim the
                    submitted string is only what is in this box.
                  */}
                  <span className="text-2xs text-muted">
                    {referenceSheetLane
                      ? "Your words verbatim · composed with the sheet descriptors · no enhancer"
                      : "Exact execution text · no enhancer or queue-time rewrite"}
                  </span>
                </div>
                <p className="mt-1 text-2xs leading-relaxed text-muted">{slot.description}</p>
                {violations.length > 0 && (
                  <div className="mt-1.5">
                    <button
                      type="button"
                      onClick={onToggleLint}
                      className="focusable rounded-full border border-warm/50 bg-warm/10 px-2 py-0.5 text-2xs font-medium text-warm"
                    >
                      ⚠ {violations.length} exact-prompt warning
                      {violations.length === 1 ? "" : "s"} {showLint ? "▴" : "▾"}
                    </button>
                    {showLint && (
                      <ul className="mt-1.5 space-y-2 rounded-md border border-warm/30 bg-warm/5 px-3 py-2 text-meta text-muted">
                        {violations.map((violation) => (
                          <li key={violation.ruleId} className="space-y-1">
                            <p>
                              <span className="font-medium text-warm">Found in Prompt:</span>{" "}
                              <span className="text-fg">“{violation.match}”</span>
                            </p>
                            <p><span className="font-medium text-warm">Why:</span> {violation.reason}</p>
                            {violation.suggestion && (
                              <p>
                                <span className="font-medium text-warm">Recommendation:</span>{" "}
                                {violation.suggestion}
                              </p>
                            )}
                            {violation.candidate && (
                              <p className="text-fg">
                                Candidate (not applied): {violation.candidate}
                              </p>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </Field>
            );
          }

          if (slot.binding.mode === "editable" && slot.binding.control === "negativePrompt") {
            return (
              <Field key={slot.id} label={slot.label} hint={slot.description}>
                {/* The inherit toggle comes FIRST: a producer needs to know
                    whether they are reading the project's negative or this
                    shot's before they judge the text below it. */}
                <label className="mb-1 flex items-center gap-2 text-meta text-muted">
                  <input
                    type="checkbox"
                    checked={negativeIsProjectDefault}
                    onChange={(event) => onUseProjectNegativeChange(event.target.checked)}
                  />
                  Use the project negative
                </label>
                <Textarea
                  rows={2}
                  value={String(slot.binding.value)}
                  disabled={negativeIsProjectDefault}
                  placeholder="Nothing excluded"
                  onChange={(event) => onNegativePromptChange(event.target.value)}
                />
                {/* Binding text is not evidence that the sampler uses it.
                    The same package metadata describes this control and the
                    admission response; do not replace it with a lane-wide claim. */}
                <p className="mt-1 text-meta leading-relaxed text-muted">
                  {negativeIsProjectDefault
                    ? "Inherited from the project. Untick to write a negative for this shot alone."
                    : "This shot's own negative."}
                  {" "}{configuration.negativePromptEffect.explanation}
                </p>
                {/* Restored 2026-08-23. Computed in shot-card.tsx and rendered
                    nowhere since f3161f1 deleted this block during an unrelated
                    audit, leaving the computation's own comment claiming "both
                    facts are surfaced below". Finish or revert; this finishes. */}
                {negativeFightsCast && (
                  <p className="mt-1 rounded-md border border-warm/40 bg-warm/10 px-2 py-1.5 text-2xs leading-relaxed text-warm">
                    {/*
                      The remedy has to name a control that EXISTS. This said
                      "consider a preset without the people terms for cast
                      shots", pointing at a project-level preset picker that is
                      nowhere in the UI -- only this shot's own override is.
                    */}
                    This negative forbids people, on a shot that casts a character. Inert while
                    guidance is 1, but it would fight your cast the moment a lane applies
                    negatives. Turn off &ldquo;use the project negative&rdquo; on this shot and write
                    one without the people terms.
                  </p>
                )}
              </Field>
            );
          }

          if (slot.binding.mode === "editable" && slot.binding.control === "seed") {
            return (
              <Field key={slot.id} label={slot.label} hint={slot.description}>
                <div className="flex gap-2">
                  <TextInput
                    type="number"
                    min={0}
                    max={2_147_483_647}
                    value={Number(slot.binding.value)}
                    onChange={(event) => onSeedChange(Number(event.target.value) || 0)}
                  />
                  <Button variant="subtle" onClick={onRerollSeed} title="Reroll seed" type="button">
                    🎲
                  </Button>
                </div>
              </Field>
            );
          }

          if (slot.binding.mode === "system") {
            return (
              <div key={slot.id} className={cn(PANEL_2, "px-3 py-2")}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-medium text-fg">{slot.label}</span>
                    <Badge tone={slot.binding.ready ? "muted" : "warm"}>System-bound</Badge>
                  </div>
                </div>
                <div className="mt-1 break-all font-mono text-2xs text-accent" title={String(slot.binding.value)}>
                  {shortenUuids(String(slot.binding.value))}
                </div>
                <p className="mt-1 text-2xs leading-relaxed text-muted">{slot.binding.note}</p>
              </div>
            );
          }

          /*
           * EDITABLE, BUT THIS PANEL OWNS NO INPUT FOR IT.
           *
           * The three branches above handle prompt, negative prompt and seed.
           * Every other editable control — the craft dials, and `speed` since
           * 2026-09-22 — is edited on the Shot card, and this panel used to
           * `return null` for them, so the slot VANISHED from the declared-slot
           * list instead of being described. That silently punished making a
           * slot editable: flipping `speed` from system-bound to editable
           * removed it from the producer's view entirely.
           *
           * Showing it read-only here is the honest answer: the declared-slot
           * list exists to say what the render will bind, and it must not go
           * quiet about a slot merely because its input lives on another screen.
           */
          return (
            <div key={slot.id} className={cn(PANEL_2, "px-3 py-2")}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-medium text-fg">{slot.label}</span>
                  <Badge tone={slot.binding.ready ? "muted" : "warm"}>Set on the Shot card</Badge>
                </div>
              </div>
              <div className="mt-1 break-all font-mono text-2xs text-accent">
                {String(slot.binding.value)}
              </div>
              {slot.binding.note && (
                <p className="mt-1 text-2xs leading-relaxed text-muted">{slot.binding.note}</p>
              )}
            </div>
          );
        })}
      </div>

      {words && separatedPromptStages && (
        <div className="rounded-md border border-good/30 bg-good/5 px-3 py-2 text-meta leading-relaxed text-muted">
          {retirementReason ? "The saved instruction and sheet remain inspectable. Each completed take's Run receipt preserves its exact execution inputs."
            : referenceOnly ? "This instruction and the saved sheet define the next video. Existing stills are not inputs to this method."
            : sceneBuilderAuthored
            ? "Scene Builder authored both stages before adoption. Editing this field changes only the LTX motion prompt; it does not rewrite the approved opening frame."
            : "Still and motion have separate instructions. Editing this field changes only what the clip lane submits."}
        </div>
      )}
      {/*
        Rendered UNCONDITIONALLY. It was hidden on separated-stage shots, because
        authorship was voided whenever a motion prompt existed — so the camera
        grammar was unavailable on precisely the shots a storyboard produced.
        Acceptance now writes back to whichever field the lane submits.
      */}
      {words && !referenceOnly && <LtxGuidedPromptPanel
          projectId={projectId}
          shotId={shotId}
          exactPrompt={exactPrompt}
          keyframe={keyframe}
          hasUnsavedDraft={hasUnsavedDraft}
          sourceRevisionKey={sourceRevisionKey}
          boardSeed={guidedBoardSeed}
          castNames={castNames}
          onAccepted={onGuidedPromptAccepted}
      />}

      {run && <>
      <div className="rounded-md border border-accent/30 bg-accent/5 px-3 py-2">
        <div className="text-2xs font-medium uppercase tracking-wider text-accent">
          Workflow-owned fixed facts
        </div>
        <p className="mt-1 text-meta leading-relaxed text-muted">
          {configuration.graphFacts.join(" · ")}. These are visible facts, not editable Shot
          controls.{retirementReason ? " The retired experiment's saved slots are read-only." : " Everything listed above as a declared slot is."}
        </p>
      </div>

      <SlotPaths slots={configuration.slots} />

      <details className={cn(PANEL_2, "px-3 py-2")}>
        <summary className="focusable cursor-pointer text-xs font-medium text-fg">
          {packageLabel} capability audit
          <span className="ml-2 text-2xs font-normal text-muted">
            declared here vs supported elsewhere
          </span>
        </summary>
        <div className="mt-2 grid gap-2 md:grid-cols-2">
          {configuration.capabilityAudit.map((item) => {
            const badge = capabilityBadge(item.state);
            return (
              <div key={item.id} className={cn(PANEL_2, "px-2.5 py-2")}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-meta font-medium text-fg">{item.label}</span>
                  <Badge tone={badge.tone}>{badge.label}</Badge>
                </div>
                <p className="mt-1 text-2xs leading-relaxed text-muted">{item.evidence}</p>
              </div>
            );
          })}
        </div>
      </details>
      </>}
    </section>
  );
}
