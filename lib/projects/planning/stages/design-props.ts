import { musicPlanningApplies } from "./shared";
import "server-only";
import type { JsonValue } from "@/lib/receipts/types";
import { parseDesignPropsV1, parseDesignStyleV1, parsePlaceV1, parsePresenceV1, type PlaceV1, type PropV1 } from "../director-types";
import { lintPlanningProse, type PlanningFinding } from "../planning-findings";
import { designPropsMessages, type DesignPropsPromptMaterial } from "../prompts/design-props";
import { PLANNING_SOURCE_REFS } from "../sources";
import { planningInputShas } from "../sources-server";
import { registerPlannerStage, requireInputContent, type PlannerParse } from "../stage-kit";
import {
  DIRECTOR_KINDS,
  DIRECTOR_STAGE_ORDER,
  LOOK_REF,
  PRESENCE_REF,
  STYLE_REF,
  acceptedChosenPitch,
  placeRef,
  recordedCast,
  recordedChosenPitch,
} from "./shared";

/**
 * S13, THE PROPS (design §3.4, §6.2 PropV1): the piece's recurring objects and
 * light phenomena, each with the one phrase every panel uses for it.
 *
 * Reads the chosen pitch, the style, the presence and EVERY place the pitch
 * names, accepted: a prop is allowed only in places that exist, so the props
 * wait for the places. Checked in code: each allowed place is one of them, no
 * prop is a person (A5) or carries writing (W1), a bright or round thing is
 * kept away from heads (W5), and the board checks' word rules.
 */

interface Material extends DesignPropsPromptMaterial {
  readonly names: readonly string[];
}

type Props = { readonly props: readonly PropV1[] };

function parseAnswer(answer: unknown, places: readonly PlaceV1[]): PlannerParse<Props> {
  const parsed = parseDesignPropsV1(answer);
  if (!parsed.ok) return parsed;
  const ids = new Set(places.map((place) => place.id));
  for (const [index, prop] of parsed.value.props.entries()) {
    const unknown = prop.allowedPlaceIds.filter((id) => !ids.has(id));
    if (unknown.length) return { ok: false, error: `The props: props[${index}].allowedPlaceIds names ${unknown.join(", ")}, not a place of this piece (${[...ids].join(", ")}).` };
    if (prop.allowedPlaceIds.length === 0) return { ok: false, error: `The props: props[${index}] is allowed in no place.` };
  }
  return parsed;
}

function checkProps(value: Props, names: readonly string[]): PlanningFinding[] {
  const findings: PlanningFinding[] = [];
  if (value.props.length < 3 || value.props.length > 8) {
    findings.push({ code: "PROP-COUNT", severity: "report", path: "props", message: `${value.props.length} props; the target is three to eight.` });
  }
  value.props.forEach((prop, index) => {
    if (prop.kind === "light" && prop.nearHead === "allowed") {
      findings.push({
        code: "W5", severity: "gate", path: `props[${index}].nearHead`, match: prop.phrase,
        message: `"${prop.phrase}" is a light allowed near a head. A bright shape above or around a head is drawn as a halo; set nearHead to "never".`,
        measuredRef: "design §8.1 W5; decdcc9d revision 2 panel 22 drew a halo",
      });
    }
    if (prop.maxShare > 0.35) {
      findings.push({
        code: "PROP-SHARE", severity: "report", path: `props[${index}].maxShare`,
        message: `"${prop.phrase}" may be in ${Math.round(prop.maxShare * 100)}% of panels; a motif in more than a third of them stops being noticed.`,
      });
    }
  });
  findings.push(...lintPlanningProse(
    value.props.flatMap((prop, index) => [
      { path: `props[${index}].phrase`, text: prop.phrase, renderBound: true },
      { path: `props[${index}].sizeAnchor`, text: prop.sizeAnchor, renderBound: false },
    ]),
    { names, noPeople: true },
  ));
  return findings;
}

registerPlannerStage<Material, null, Props>({
  stage: "design-props",
  appliesTo: musicPlanningApplies,
  kind: DIRECTOR_KINDS.props,
  passVersion: "design-props@2",
  order: DIRECTOR_STAGE_ORDER["design-props"],
  roomPass: "design-props",
  brain: { thinking: true, maxTokens: 5_000, temperature: 0.7 },
  inputs: (project) => {
    const places = acceptedChosenPitch(project)?.places.map((place) => placeRef(place.id)) ?? [];
    return planningInputShas(project, [LOOK_REF, STYLE_REF, PRESENCE_REF, PLANNING_SOURCE_REFS.cast, ...places]);
  },
  gather: async (context) => {
    const pitch = recordedChosenPitch(context);
    const style = parseDesignStyleV1(requireInputContent(context, STYLE_REF));
    if (!style.ok) throw new Error(style.error);
    const presence = parsePresenceV1(requireInputContent(context, PRESENCE_REF));
    if (!presence.ok) throw new Error(presence.error);
    const places = pitch.places.map((entry) => {
      const place = parsePlaceV1(requireInputContent(context, placeRef(entry.id)));
      if (!place.ok) throw new Error(place.error);
      return place.value;
    });
    return {
      pitch,
      style: style.value,
      presence: presence.value,
      places,
      names: (await recordedCast(context)).characters.map((character) => character.name),
    };
  },
  messages: (material, _page, retake) => designPropsMessages(material, retake),
  parse: (answer, material) => parseAnswer(answer, material.places),
  check: (value, material) => ({ value, findings: checkProps(value, material.names) }),
  leakFields: (value) => value.props.map((prop, index) => ({ path: `props[${index}].phrase`, text: prop.phrase })),
  validate: (content: JsonValue) => {
    const parsed = parseDesignPropsV1(content);
    return parsed.ok ? null : parsed.error;
  },
  summary: (value) => `${value.props.length} props`,
});
