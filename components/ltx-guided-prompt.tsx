"use client";

import { useEffect, useMemo, useState } from "react";
import { Badge, Button, CONTROL_SURFACE, Field, PANEL_2, panelSurface, Select, Spinner, Textarea, WELL } from "@/components/ui/primitives";
import {
  acceptShotPromptCandidate,
  issueShotPromptCandidate,
  viewUrl,
} from "@/lib/api-client";
import {
  compileLtxI2vGuideV1,
  promptCandidateMatchesVisibleSource,
  type GuidedTextField,
  type LtxI2vGuideV1Fields,
  type LtxI2vPromptCandidate,
  type PromptGuideIssue,
} from "@/lib/projects/prompt-authorship";
import type { ComfyRef, Shot } from "@/lib/projects/types";
import { cn, shortenUuids } from "@/lib/utils";
import { HELD_FRAMING_PHRASE } from "@/lib/projects/presets";
import { applyAdvisories, COMPOSITION_RULES, MOTION_PROMPT_RULES, SUBJECT_MOTION_RULES, type PromptAdvisoryRule } from "@/lib/projects/prompt-advisories";
import { type storyboardGuidedMotionSeed } from "@/lib/projects/storyboard-board-types";
import {
  judgeCameraMoveFraming,
  CAMERA_MOVE_CHIP_SENTENCES,
  FRAMING_TIER_CHIP_SENTENCES,
  framingTierFromText as framingTierFromSentence,
  type CameraFramingTier,
} from "@/lib/projects/camera-move-evidence";

type MarkerMode = "source-owned" | "not-applicable" | "static" | "silence";
type GuidedEditorValue<M extends MarkerMode> = GuidedTextField | { readonly mode: M };

const INITIAL_FIELDS: LtxI2vGuideV1Fields = {
  initialFraming: { mode: "source-owned" },
  action: { mode: "text", text: "" },
  interaction: { mode: "not-applicable" },
  performance: { mode: "not-applicable" },
  camera: { mode: "static" },
  audio: { mode: "silence" },
  atmosphere: { mode: "source-owned" },
};

function reason(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

/**
 * THE MEASURED ADVISORIES, ON THE GUIDED FIELDS.
 *
 * Same argument as `prompt-advisories.ts` makes for existing: a rule in a file
 * protects nobody at the moment they are typing, and these boxes are where the
 * typing happens. Advisory only, never a blocker, each finding quoting the text
 * it matched — the artist owns the words.
 *
 * Which rule set a box gets depends on WHO OWNS THE CAMERA on that surface. The
 * guided form has a dedicated Camera field, so the Action box must not carry
 * camera language: §8ao measured that a camera sentence written beside the
 * picker's is not overridden by it. The Camera box itself gets the plain motion
 * rules, because camera language is exactly what belongs there.
 */
function FieldAdvisories({ value, rules }: {
  value: { readonly mode: string; readonly text?: string };
  rules: readonly PromptAdvisoryRule[];
}) {
  const found = value.mode === "text" ? applyAdvisories(value.text ?? "", rules) : [];
  if (found.length === 0) return null;
  return (
    <div className="mt-1 space-y-1">
      {found.map((advisory) => (
        <p key={advisory.code} className="rounded border border-warm/40 bg-warm/5 px-2.5 py-2 text-meta leading-relaxed text-warm">
          <span className="font-semibold">&ldquo;{advisory.match}&rdquo;</span> — {advisory.message}
        </p>
      ))}
    </div>
  );
}

function GuidedFieldEditor<M extends MarkerMode>({
  fieldId,
  label,
  hint,
  value,
  markers,
  placeholder,
  issue,
  rules,
  onChange,
}: {
  fieldId: string;
  label: string;
  hint: string;
  value: GuidedEditorValue<M>;
  markers: readonly { readonly mode: M; readonly label: string }[];
  placeholder: string;
  issue?: PromptGuideIssue;
  rules?: readonly PromptAdvisoryRule[];
  onChange: (value: GuidedEditorValue<M>) => void;
}) {
  const issueId = `${fieldId}-issue`;
  return (
    <Field label={label} hint={hint} htmlFor={`${fieldId}-mode`}>
      <Select
        id={`${fieldId}-mode`}
        value={value.mode}
        aria-invalid={issue ? true : undefined}
        aria-describedby={issue ? issueId : undefined}
        onChange={(event) => {
          if (event.target.value === "text") {
            onChange({ mode: "text", text: "" });
            return;
          }
          const marker = markers.find((option) => option.mode === event.target.value);
          if (marker) onChange({ mode: marker.mode });
        }}
      >
        {markers.map((marker) => (
          <option key={marker.mode} value={marker.mode}>{marker.label}</option>
        ))}
        <option value="text">Write exact text</option>
      </Select>
      {value.mode === "text" && "text" in value && (
        <Textarea
          id={`${fieldId}-text`}
          rows={3}
          value={value.text}
          aria-invalid={issue ? true : undefined}
          aria-describedby={issue ? issueId : undefined}
          onChange={(event) => onChange({ mode: "text", text: event.target.value })}
          placeholder={placeholder}
        />
      )}
      {issue && (
        <p id={issueId} role="alert" className="rounded border border-warm/40 bg-warm/10 px-2.5 py-2 text-meta leading-relaxed text-warm">
          {issue.message}
        </p>
      )}
      {rules && <FieldAdvisories value={value} rules={rules} />}
    </Field>
  );
}


/**
 * The camera vocabulary, as glyphs.
 *
 * Taken from the owner's storyboard sketches, where every panel carries a drawn
 * arrow and a caption of the form "action | camera move". The arrow GEOMETRY is
 * the grammar — outward from centre is a pull-back, inward is a push-in, curved
 * is an orbit — so the glyph here is the same sign the producer already draws.
 *
 * These write plain text into a field that already exists, is already compiled
 * into the exact prompt, and is already sha256-bound. No new contract.
 *
 * The phrasing is deliberately plain. Florid camera language ("crane shot booming
 * majestically upward") is exactly what this codebase has watched get burned into
 * a frame as an on-screen caption, and the negative prompt cannot reliably undo
 * it. Free text stays available, so a wrong preset is a string edit rather than a
 * vocabulary rollback.
 */
/*
 * `moveKey` joins a chip to what this rig has MEASURED about it, so the strip
 * can say whether the move survives the framing the producer has also chosen.
 * Two owner-judged failures on 2026-09-17 were both a good move at the wrong
 * framing, and this panel offered no way to know that.
 *
 * A chip is only keyed when its sentence is the one that was actually rendered.
 * "Drift" reads close to the tracked move and is NOT keyed to it: the measured
 * shot tracked a subject at her own speed, which is a different request from a
 * camera sliding sideways through a static scene, and claiming the verdict
 * covers both would be inventing evidence.
 */
const CAMERA_PRESETS: readonly { glyph: string; label: string; text: string; moveKey?: string }[] = [
  /*
   * WAS "The camera does not move." Two measured problems in five words.
   * At cfg 1 there is no negative channel, so "does not move" does not subtract
   * movement \u2014 it puts the word `move` in the prompt (\u00A78w, proven by render:
   * a bound negative changed the output by 0.0 pixels at every frame). And
   * asking for stillness does not work anyway: "the framing holds steady" held
   * 5 of 12 in one film and 2 of 5 under a full control, drifting 0.43x-1.62x
   * in both directions (\u00A78r, \u00A78r-ii), while this handheld phrasing measured
   * 0.97x with the framing preserved (\u00A78af). The honest instruction beats the
   * one that asks for something the model does not do.
   */
  { glyph: "\u25A1", label: "Static", text: HELD_FRAMING_PHRASE },
  /* Keyed sentences come from the evidence registry, which reads the two board
   * moves from the board itself \u2014 so panel, board and the compiler that blocks a
   * measured-broken pairing are all quoting one string. */
  { glyph: "\u2199\u2197", label: "Pull back", text: CAMERA_MOVE_CHIP_SENTENCES["pull-back"], moveKey: "pull-back" },
  { glyph: "\u2198\u2196", label: "Push in", text: CAMERA_MOVE_CHIP_SENTENCES["push-in"], moveKey: "push-in" },
  { glyph: "\u21BB", label: "Orbit", text: CAMERA_MOVE_CHIP_SENTENCES.orbit, moveKey: "orbit" },
  { glyph: "\u21C4", label: "Track", text: CAMERA_MOVE_CHIP_SENTENCES["lateral-tracking"], moveKey: "lateral-tracking" },
  { glyph: "\u2192", label: "Drift", text: "The camera drifts steadily sideways at a constant speed." },
  /*
   * WAS "The camera holds the framing with a slight handheld unsteadiness."
   * which opens with the exact stillness vocabulary measured at 5 of 12 (\u00A78r).
   * Writing "holds the framing" and hoping the "handheld" half rescues it is
   * the same bet the Static chip above already documents losing.
   *
   * So this chip and Static now carry the SAME sentence, because there is only
   * one sentence measured to hold a framing (0.97x, \u00A78af) and both chips are
   * asking for it. Two labels for one instruction is a menu question for the
   * owner, not something to settle by quietly giving one of them wording that
   * does not work \u2014 which is what it had.
   */
  { glyph: "\u2248", label: "Handheld", text: HELD_FRAMING_PHRASE },
];

/**
 * Framing, as chips. Previously chosen by `index % 6` in framing.ts and never
 * offered to the producer — despite deciding whether the face survives at all:
 * tight and medium shots lock identity, wide is approximate regardless of engine.
 */
const FRAMING_PRESETS: readonly {
  glyph: string;
  label: string;
  text: string;
  locks: boolean;
  /* Which rung of the measured framing ladder this chip is, so a camera chip can be judged against it. */
  tier: CameraFramingTier;
}[] = [
  { glyph: "\u25C9", label: "Close-up", text: FRAMING_TIER_CHIP_SENTENCES["close-up"], locks: true, tier: "close-up" },
  { glyph: "\u25CF", label: "Portrait", text: FRAMING_TIER_CHIP_SENTENCES.portrait, locks: true, tier: "portrait" },
  { glyph: "\u25D0", label: "Medium", text: FRAMING_TIER_CHIP_SENTENCES.medium, locks: true, tier: "medium" },
  { glyph: "\u25CB", label: "Full body", text: FRAMING_TIER_CHIP_SENTENCES["full-body"], locks: false, tier: "full-body" },
  { glyph: "\u25CC", label: "Wide", text: FRAMING_TIER_CHIP_SENTENCES.wide, locks: false, tier: "wide" },
];

/**
 * The framing tier the producer has actually chosen, or null.
 *
 * EXACT TEXT MATCH ON PURPOSE, and done by the same lib function the compiler
 * uses. A tier drives a REFUSAL now, not just a warning, so the panel must not
 * reach that conclusion by its own private route: a producer who wrote their own
 * framing sentence gets no camera verdict, on both surfaces, which is the honest
 * outcome and the one the compiler will agree with.
 */
function framingTierFromText(value: GuidedEditorValue<"source-owned">): CameraFramingTier | null {
  return "text" in value ? framingTierFromSentence(value.text) : null;
}

function PresetStrip({
  presets,
  onPick,
  note,
  framingTier,
  cast,
}: {
  /*
   * `locks` is optional and OPTIONAL ONLY because the camera strip has no such
   * property. It was previously absent from this type entirely, which silently
   * dropped it from every framing chip: FRAMING_PRESETS declared which framings
   * hold a face and the strip's prop type discarded the flag, so the producer
   * was never told.
   *
   * That is the single most consequential thing on the panel. Measured on this
   * rig: identity is a function of FACE SIZE far more than of engine — an
   * identity score is uninterpretable once medianFaceHeightFrac drops below
   * 0.15, and a 4-panel sheet cost 0.076 identity purely by pulling the framing
   * wider. Close-up and medium hold a face; wide does not, whatever else is set.
   *
   * `moveKey` is the camera strip's own version of the same duty, added
   * 2026-09-17 after two shots were lost to a good move at the wrong framing.
   * The two flags are deliberately NOT one field: `locks` is a property OF a
   * framing, while a camera verdict exists only for a move AND a framing
   * together, which is why it needs `framingTier` passed in beside it.
   */
  presets: readonly { glyph: string; label: string; text: string; locks?: boolean; moveKey?: string }[];
  onPick: (text: string) => void;
  note?: string;
  /*
   * The framing already chosen, when it is one of the chips. A camera move is
   * only judgeable against a framing, so with no tier the strip says nothing
   * rather than guessing.
   */
  framingTier?: CameraFramingTier | null;
  /** The shot's cast, so a verdict is not applied to a being it never measured. */
  cast?: readonly string[];
}) {
  return (
    <div className="mt-1.5">
      <div className="flex flex-wrap gap-1.5">
        {presets.map((preset) => {
          /*
           * A pairing this rig measured as broken is not offered. The compiler
           * refuses it too, so a producer who reaches it another way still
           * cannot accept the prompt; disabling the chip is what stops them
           * spending a click and a render to find that out.
           */
          const judged = preset.moveKey && framingTier
            ? judgeCameraMoveFraming(preset.moveKey, framingTier, cast)
            : null;
          const blocked = judged?.verdict === "refuted";
          return (
          <button
            key={preset.label}
            type="button"
            disabled={blocked || undefined}
            onClick={() => { if (!blocked) onPick(preset.text); }}
            title={blocked ? judged!.note : preset.text}
            className={cn(CONTROL_SURFACE, "focusable px-2 py-1 text-meta transition-colors", blocked ? "cursor-not-allowed text-muted opacity-60" : "text-fg hover:border-accent hover:bg-accent/10")}
          >
            <span className="mr-1 text-accent">{preset.glyph}</span>
            {preset.label}
            {preset.locks !== undefined && (
              <span
                className={`ml-1 text-3xs ${preset.locks ? "text-good" : "text-warm"}`}
                title={preset.locks
                  ? "This framing holds the face; identity survives it."
                  : "The face is small at this framing, so identity is approximate regardless of engine."}
              >
                {preset.locks ? "holds face" : "face small"}
              </span>
            )}
            {/*
              * The camera half of the same warning the framing chips carry.
              * An untested pairing shows nothing: a badge on every chip is noise
              * that teaches a producer to ignore the row.
              */}
            {judged && judged.verdict !== "unproven" && (
              <span
                data-testid={`camera-evidence-${preset.moveKey}`}
                className={`ml-1 text-3xs ${blocked ? "text-danger" : "text-good"}`}
                title={judged.note}
              >
                {blocked ? "broke here" : "holds here"}
              </span>
            )}
          </button>
          );
        })}
      </div>
      {note && <p className="mt-1 text-2xs leading-relaxed text-muted">{note}</p>}
    </div>
  );
}

export function LtxGuidedPromptPanel({
  projectId,
  shotId,
  exactPrompt,
  keyframe,
  hasUnsavedDraft,
  sourceRevisionKey,
  boardSeed,
  castNames,
  onAccepted,
}: {
  projectId: string;
  shotId: string;
  /**
   * Who is in the shot. A camera verdict was measured on a particular being and
   * governs nobody else -- `lateral-tracking` was refuted for growing LEGS on a
   * being that has none, and a human has legs. Without this the chips would warn
   * about a failure that cannot happen to this cast.
   */
  castNames?: readonly string[];
  exactPrompt: string;
  keyframe: ComfyRef | null;
  hasUnsavedDraft: boolean;
  sourceRevisionKey: string;
  /** The Shot's board panel, in the words Build wrote: action and camera start there instead of empty and static. */
  boardSeed?: ReturnType<typeof storyboardGuidedMotionSeed> | null;
  onAccepted: (shot: Shot) => void;
}) {
  const [fields, setFields] = useState<LtxI2vGuideV1Fields>(() => boardSeed
    ? { ...INITIAL_FIELDS, action: { mode: "text", text: boardSeed.action }, camera: boardSeed.camera }
    : INITIAL_FIELDS);
  const [candidate, setCandidate] = useState<LtxI2vPromptCandidate | null>(null);
  const [candidateSourceRevisionKey, setCandidateSourceRevisionKey] = useState<string | null>(null);
  const [busy, setBusy] = useState<"preview" | "accept" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const compilation = useMemo(() => compileLtxI2vGuideV1(fields), [fields]);
  const issuesByField = useMemo<Partial<Record<keyof LtxI2vGuideV1Fields, PromptGuideIssue>>>(() => {
    const result: Partial<Record<keyof LtxI2vGuideV1Fields, PromptGuideIssue>> = {};
    if (!compilation.ok) {
      for (const issue of compilation.issues) {
        if (issue.field !== "candidate") result[issue.field] = issue;
      }
    }
    return result;
  }, [compilation]);
  const candidateIssues = compilation.ok
    ? []
    : compilation.issues.filter((issue) => issue.field === "candidate");
  const candidateIsCurrent = candidate !== null
    && candidateSourceRevisionKey === sourceRevisionKey
    && promptCandidateMatchesVisibleSource(candidate, { prompt: exactPrompt, fields, keyframe });
  const visibleCandidate = candidateIsCurrent ? candidate : null;

  // A proof is only useful for the exact visible source. This effect performs
  // cleanup; candidateIsCurrent already disables adoption synchronously.
  useEffect(() => {
    if (candidate !== null && !candidateIsCurrent) {
      setCandidate(null);
      setCandidateSourceRevisionKey(null);
    }
  }, [candidate, candidateIsCurrent]);

  function clearCandidateProof(): void {
    setCandidate(null);
    setCandidateSourceRevisionKey(null);
    setError(null);
    setNotice(null);
  }

  function setGuideField<K extends keyof LtxI2vGuideV1Fields>(
    key: K,
    value: LtxI2vGuideV1Fields[K],
  ): void {
    clearCandidateProof();
    setFields((current) => ({ ...current, [key]: value }));
  }

  async function issuePreview(): Promise<void> {
    if (!compilation.ok || !keyframe || hasUnsavedDraft || busy !== null) return;
    setBusy("preview");
    setError(null);
    setNotice(null);
    try {
      const result = await issueShotPromptCandidate(projectId, shotId, { fields });
      if (result.outcome !== "issued") {
        setError(result.reason);
        return;
      }
      setCandidate(result.candidate);
      setCandidateSourceRevisionKey(sourceRevisionKey);
    } catch (caught) {
      setError(reason(caught, "The Guided candidate could not be previewed."));
    } finally {
      setBusy(null);
    }
  }

  async function acceptPreview(): Promise<void> {
    if (!visibleCandidate || hasUnsavedDraft || busy !== null) return;
    setBusy("accept");
    setError(null);
    setNotice(null);
    try {
      const result = await acceptShotPromptCandidate(projectId, shotId, visibleCandidate);
      if ("reason" in result) {
        setError(result.reason);
        return;
      }
      setCandidate(null);
      setCandidateSourceRevisionKey(null);
      setNotice("The previewed bytes are now the Shot's exact prompt.");
      onAccepted(result.shot);
    } catch (caught) {
      setError(reason(caught, "The exact prompt could not be adopted."));
    } finally {
      setBusy(null);
    }
  }

  return (
    <details className="rounded-md border border-accent/30 bg-accent/[0.035] px-3 py-3">
      <summary className="focusable cursor-pointer text-xs font-medium text-fg">
        Guided authorship
        <span className="ml-2 text-2xs font-normal text-accent">
          Preview first · never applied automatically
        </span>
      </summary>

      <div className="mt-3 space-y-4 border-t border-line pt-3">
        <div className={cn(PANEL_2, "grid gap-3 p-3 sm:grid-cols-[12rem_1fr]")}>
          <div>
            {keyframe ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={viewUrl(keyframe)}
                alt="Currently selected keyframe used as the Guided I2V source"
                className="aspect-video w-full rounded border border-line object-cover"
              />
            ) : (
              <div className="grid aspect-video w-full place-items-center rounded border border-danger/40 bg-danger/5 text-2xs text-danger">
                No selected keyframe
              </div>
            )}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-fg">Visible I2V source</span>
              <Badge tone={keyframe ? "good" : "danger"}>{keyframe ? "Bound" : "Required"}</Badge>
            </div>
            <p className="mt-1 text-meta leading-relaxed text-muted">
              Framing, appearance, pose, wardrobe, and visible setting may stay source-owned. The
              candidate is bound to these exact keyframe bytes and becomes stale if this source changes.
            </p>
            {keyframe && (
              <p className="mt-2 break-all font-mono text-2xs text-accent" title={`${keyframe.type}/${keyframe.subfolder}/${keyframe.filename}`}>
                {shortenUuids(`${keyframe.type}/${keyframe.subfolder}/${keyframe.filename}`)}
              </p>
            )}
          </div>
        </div>

        <div className="grid gap-3 lg:grid-cols-2">
          <GuidedFieldEditor
            fieldId="guided-initial-framing"
            label="Initial framing"
            hint="Use source framing unless the motion must end or reveal differently."
            value={fields.initialFraming}
            markers={[{ mode: "source-owned", label: "Use source framing" }]}
            placeholder="State only the framing information that motion must change or preserve."
            issue={issuesByField.initialFraming}
            rules={COMPOSITION_RULES}
            onChange={(value) => setGuideField("initialFraming", value)}
          />
          <PresetStrip
            presets={FRAMING_PRESETS}
            onPick={(text) => setGuideField("initialFraming", { mode: "text", text })}
            note="Framing decides whether identity survives: close-up, portrait and medium hold a face; full-body and wide are approximate regardless of engine."
          />
          <Field
            label="Action and temporal result"
            hint="Required: describe motion, path through space, and the intended result."
            htmlFor="guided-action"
          >
            <Textarea
              id="guided-action"
              rows={3}
              value={fields.action.text}
              aria-invalid={issuesByField.action ? true : undefined}
              aria-describedby={issuesByField.action ? "guided-action-issue" : undefined}
              onChange={(event) => setGuideField("action", { mode: "text", text: event.target.value })}
              placeholder="She crosses frame left to right and stops at the open doorway."
            />
            {issuesByField.action && (
              <p id="guided-action-issue" role="alert" className="rounded border border-warm/40 bg-warm/10 px-2.5 py-2 text-meta leading-relaxed text-warm">
                {issuesByField.action.message}
              </p>
            )}
            <FieldAdvisories value={fields.action} rules={SUBJECT_MOTION_RULES} />
          </Field>
          <GuidedFieldEditor
            fieldId="guided-interaction"
            label="Object or environment interaction"
            hint="Name contact and physical response only when the Shot needs it."
            value={fields.interaction}
            markers={[{ mode: "not-applicable", label: "Not applicable" }]}
            placeholder="Her hand pushes the curtain aside and the fabric swings behind her."
            issue={issuesByField.interaction}
            rules={SUBJECT_MOTION_RULES}
            onChange={(value) => setGuideField("interaction", value)}
          />
          <GuidedFieldEditor
            fieldId="guided-performance"
            label="Physical performance"
            hint="Use a visible physical cue, not an abstract emotion label."
            value={fields.performance}
            markers={[{ mode: "not-applicable", label: "Not applicable" }]}
            placeholder="Her shoulders tighten, then release as she reaches the doorway."
            issue={issuesByField.performance}
            rules={SUBJECT_MOTION_RULES}
            onChange={(value) => setGuideField("performance", value)}
          />
          <GuidedFieldEditor
            fieldId="guided-camera"
            label="Camera behavior"
            hint="Describe motion relative to the subject, timing, and end framing."
            value={fields.camera}
            markers={[{ mode: "static", label: "Static camera" }]}
            placeholder="The camera tracks backward with her and settles in a medium shot."
            issue={issuesByField.camera}
            rules={MOTION_PROMPT_RULES}
            onChange={(value) => setGuideField("camera", value)}
          />
          <PresetStrip
            presets={CAMERA_PRESETS}
            framingTier={framingTierFromText(fields.initialFraming)}
            cast={castNames}
            onPick={(text) => setGuideField("camera", { mode: "text", text })}
            note="The same six moves the storyboard arrows encode. Edit the text freely afterwards."
          />
          <GuidedFieldEditor
            fieldId="guided-audio"
            label="Audio intent"
            hint="Joint-audio intent must be explicit, including deliberate silence."
            value={fields.audio}
            markers={[{ mode: "silence", label: "Silence" }]}
            placeholder="Soft room ambience and distant traffic continue throughout."
            issue={issuesByField.audio}
            onChange={(value) => setGuideField("audio", value)}
          />
          <GuidedFieldEditor
            fieldId="guided-atmosphere"
            label="Atmosphere or scene change"
            hint="Leave visible context source-owned, mark it N/A, or state a temporal change."
            value={fields.atmosphere}
            markers={[
              { mode: "source-owned", label: "Use source atmosphere" },
              { mode: "not-applicable", label: "Not applicable" },
            ]}
            placeholder="Dust catches the window light as the room gradually darkens."
            issue={issuesByField.atmosphere}
            onChange={(value) => setGuideField("atmosphere", value)}
          />
        </div>

        {candidateIssues.length > 0 && (
          <div className="rounded border border-warm/40 bg-warm/10 px-3 py-2 text-meta text-warm">
            {candidateIssues.map((issue) => issue.message).join(" ")}
          </div>
        )}
        {hasUnsavedDraft && (
          <div className="rounded border border-warm/40 bg-warm/10 px-3 py-2 text-meta text-warm">
            Save the current Shot changes before previewing. The server binds a candidate to one exact Shot revision.
          </div>
        )}
        {error && (
          <div role="alert" className="rounded border border-danger/40 bg-danger/10 px-3 py-2 text-meta text-danger">
            {error}
          </div>
        )}
        {notice && (
          <div className="rounded border border-good/40 bg-good/10 px-3 py-2 text-meta text-good">
            {notice}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="subtle"
            size="sm"
            disabled={!compilation.ok || !keyframe || hasUnsavedDraft || busy !== null}
            onClick={issuePreview}
          >
            {busy === "preview" && <Spinner />}
            Preview exact candidate
          </Button>
          <span className="text-2xs text-muted">
            Deterministic profile · no AI wording and no Shot mutation
          </span>
        </div>

        {visibleCandidate && (
          <section className="space-y-3 rounded-md border border-good/40 bg-good/[0.035] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-medium text-fg">Complete candidate diff</div>
                <p className="mt-1 text-2xs text-muted">Nothing below has been applied.</p>
              </div>
              <Badge tone={visibleCandidate.diff.changed ? "warm" : "muted"}>
                {visibleCandidate.diff.changed ? "Prompt changes" : "Byte-identical"}
              </Badge>
            </div>
            <div className="grid gap-3 lg:grid-cols-2">
              <div className="min-w-0">
                <div className="mb-1 text-2xs font-medium uppercase tracking-wider text-muted">
                  Current Exact · before
                </div>
                <pre className={cn(WELL, "max-h-64 overflow-auto whitespace-pre-wrap break-words p-3 font-mono text-meta leading-relaxed text-muted")}>
                  {visibleCandidate.diff.before || "(empty exact prompt)"}
                </pre>
              </div>
              <div className="min-w-0">
                <div className="mb-1 text-2xs font-medium uppercase tracking-wider text-good">
                  Guided candidate · after
                </div>
                <pre className={cn(panelSurface(2, "good"), "max-h-64 overflow-auto whitespace-pre-wrap break-words p-3 font-mono text-meta leading-relaxed text-fg")}>
                  {visibleCandidate.diff.after}
                </pre>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
              <span className="font-mono text-3xs text-muted">
                candidate {visibleCandidate.candidateSha256.slice(0, 12)} · keyframe {visibleCandidate.keyframe.sha256.slice(0, 12)}
              </span>
              <div className="flex items-center gap-2">
                {busy === "accept" && <Spinner />}
                <Button
                  variant="primary"
                  size="sm"
                  disabled={busy !== null || hasUnsavedDraft || !candidateIsCurrent}
                  onClick={acceptPreview}
                >Use this exact prompt</Button>
              </div>
            </div>
          </section>
        )}
      </div>
    </details>
  );
}
