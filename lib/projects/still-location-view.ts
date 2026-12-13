/**
 * WHICH PICTURE OF A PLACE A STILL STARTS FROM (2026-11-17, the owner: every library location had one picture, and
 * every shot of a place started its still from it, so a film's shots of one place looked alike).
 *
 * A library location keeps angles beside its wide (`lib/projects/location-angles.ts`): side, closer and reverse. Up to
 * 2026-11-17 it kept one of each, in the view slots medium, detail and alternate; since 2026-11-18 it keeps any number
 * of each, as its `coverage` (lib/projects/location-coverage.ts). A project freezes the kept ones with its descriptor
 * (`Project.locationDescriptors[id].views` and `.coverage`), and a still's location input names one by its `view`: a
 * slot for a view kept in a slot, or a coverage view's id (the Lab Run that drew it). No view is the wide, exactly as
 * every direction before this read.
 *
 * Pure and client-safe: the still panel reads the labels, and the server reads the plan helpers with the Director's
 * accepted locations plan (`still-location-plan-server.ts`).
 */
import { LOCATION_ANGLE, LOCATION_ANGLE_KINDS, type LocationAngleKind } from "./location-angles";
import { isLocationCoverageId, locationCoverageLabel, locationTargetPhrase } from "./location-coverage";
import type { LocationAngleView } from "./types";

/** What a still's location input names as its `view`: a kept slot (medium, detail, alternate) or a coverage view's id. */
export type StillLocationViewId = LocationAngleView | (string & {});

/** The slots a still may name, in the angles' own order (side, closer, reverse). */
export const STILL_LOCATION_VIEWS: readonly LocationAngleView[] = Object.freeze(LOCATION_ANGLE_KINDS.map((kind) => LOCATION_ANGLE[kind].view));

export function isStillLocationView(value: unknown): value is LocationAngleView {
  return typeof value === "string" && (STILL_LOCATION_VIEWS as readonly string[]).includes(value);
}

/** Whether a still may name this as its location view: a kept slot, or a coverage view's id. Never "wide" or "establishing". */
export function isStillLocationViewId(value: unknown): value is StillLocationViewId {
  return isStillLocationView(value) || isLocationCoverageId(value);
}

/** The angle a slot holds. */
export function stillLocationViewKind(view: LocationAngleView): LocationAngleKind {
  return LOCATION_ANGLE_KINDS.find((kind) => LOCATION_ANGLE[kind].view === view)!;
}

/**
 * Where a coverage view's kind and target can be read: a still's place option (its `views`, coverage entries carrying
 * `kind` and `toward`) or a project's frozen descriptor (its `coverage`).
 */
export interface StillLocationViewsHolder {
  readonly views?: readonly { readonly view: string; readonly kind?: LocationAngleKind; readonly toward?: string | null }[] | Readonly<Partial<Record<string, unknown>>>;
  readonly coverage?: readonly { readonly id: string; readonly kind: LocationAngleKind; readonly toward: string | null }[];
}

function coverageEntry(place: StillLocationViewsHolder | null | undefined, view: string): { kind: LocationAngleKind; toward: string | null } | null {
  const frozen = place?.coverage?.find((entry) => entry.id === view);
  if (frozen) return { kind: frozen.kind, toward: frozen.toward };
  const views = Array.isArray(place?.views) ? place!.views as readonly { view: string; kind?: LocationAngleKind; toward?: string | null }[] : [];
  const option = views.find((entry) => entry.view === view && entry.kind);
  return option?.kind ? { kind: option.kind, toward: option.toward ?? null } : null;
}

/**
 * The artist's word for a view: Wide for none, the angle's own label for a slot (Side, Closer, Reverse), and for a
 * coverage view its angle and target ("Side, toward the mirrored walls") when the place says which it is, else "Kept".
 */
export function stillLocationViewLabel(view: string | null | undefined, place?: StillLocationViewsHolder | null): string {
  if (!view) return "Wide";
  if (isStillLocationView(view)) return LOCATION_ANGLE[stillLocationViewKind(view)].label;
  const entry = coverageEntry(place, view);
  return entry ? locationCoverageLabel(entry) : "Kept";
}

/**
 * How a still's place reads in a summary: "Circuit Vault · Closer view" for the wide or a slot, exactly as before, and
 * "Circuit Vault · Side, toward the mirrored walls" for a coverage view the place names.
 */
export function stillLocationSummary(name: string, view: string | null | undefined, place?: StillLocationViewsHolder | null): string {
  if (view && !isStillLocationView(view)) {
    const entry = coverageEntry(place, view);
    return entry ? `${name} · ${locationCoverageLabel(entry)}` : `${name} · Kept view`;
  }
  return `${name} · ${stillLocationViewLabel(view)} view`;
}

/** A view as a phrase after "its" or "the": "Closer view", "Side view toward the mirrored walls", "Wide view". */
export function stillLocationViewPhrase(view: string | null | undefined, place?: StillLocationViewsHolder | null): string {
  if (view && !isStillLocationView(view)) {
    const entry = coverageEntry(place, view);
    if (!entry) return "kept view";
    return entry.toward?.trim() ? `${LOCATION_ANGLE[entry.kind].label} view toward ${locationTargetPhrase(entry.toward)}` : `${LOCATION_ANGLE[entry.kind].label} view`;
  }
  return `${stillLocationViewLabel(view)} view`;
}

/**
 * The planned picture of the place for one shot: the place's library location, the angle the Director's locations
 * plan gives the shot's part of it, and the view the still binds.
 */
export interface PlannedStillLocationView {
  readonly locationId: string;
  /** The place as the project froze it. */
  readonly name: string;
  /** The planned angle for the shot's part of the place; null when the plan gives that part none. */
  readonly kind: LocationAngleKind | null;
  /** The view the still binds: a kept slot or coverage view this project holds; null is the wide. */
  readonly view: StillLocationViewId | null;
  /** Why the wide is bound although an angle is planned; null when nothing needs saying. */
  readonly reason: "not drawn yet" | null;
  /**
   * Only for a COVERAGE view (2026-11-18): how it was chosen — the plan's angle for the shot's part of the place
   * ("planned"), or the place's shots taking turns across its kept views ("spread") — and the artist-visible summary
   * ("Circuit Vault · Side, toward the mirrored walls"). Absent for the wide and for a slot view, which read as before.
   */
  readonly chosen?: "planned" | "spread";
  readonly summary?: string;
}

/** One kept view a plan can bind: a slot (`view` is the slot, no `kind`) or a coverage view (`view` is its id, with `kind`). */
export interface PlannableLocationView {
  readonly view: StillLocationViewId;
  readonly kind?: LocationAngleKind;
  readonly toward?: string | null;
}

export interface PlannableLocation {
  readonly locationId: string;
  readonly name: string;
  readonly views?: readonly PlannableLocationView[];
}

export interface PlannedLocationAngle {
  readonly kind: LocationAngleKind;
  readonly facetId: string | null;
  /** The thing the planned angle looks toward; a kept coverage view looking at the same thing is preferred. */
  readonly toward?: string;
}

const bareTarget = (toward: string | null | undefined) => (toward ?? "").trim().toLowerCase().replace(/^(?:the|a|an|its)\s+/, "").replace(/[.,;:]+$/, "");

function coverageViews(location: PlannableLocation): PlannableLocationView[] {
  return (location.views ?? []).filter((entry) => !isStillLocationView(entry.view) && !!entry.kind);
}

function coveragePick(location: PlannableLocation, base: Omit<PlannedStillLocationView, "view" | "reason">, entry: PlannableLocationView, chosen: "planned" | "spread"): PlannedStillLocationView {
  return { ...base, view: entry.view, reason: null, chosen, summary: stillLocationSummary(location.name, entry.view, { views: location.views }) };
}

/**
 * THE PLANNED VIEW FOR A SHOT'S PART OF A PLACE. An angle is the shot's when its `facetId` is the shot's own facet; an
 * angle that shows no part in particular (`facetId` null) is no shot's, and a shot of the place's main view (no facet)
 * stays on the wide. Of the angles for that part, the first in the plan's order that the project holds kept is bound:
 * a coverage view of its kind looking at the same thing, else the slot view of its kind, else the newest coverage view
 * of its kind. When none is kept, the first is named and the wide is bound, saying it is not drawn yet.
 */
export function plannedStillLocationView(input: {
  /** The plan's angles for the shot's place, in its order. */
  readonly angles: readonly PlannedLocationAngle[];
  /** The shot's facet of the place, or null for its main view. */
  readonly facetId: string | null;
  /** The place as the still sees it: its frozen name and the views the project holds kept. */
  readonly location: PlannableLocation;
}): PlannedStillLocationView {
  const base = { locationId: input.location.locationId, name: input.location.name };
  const mine = input.facetId === null ? [] : input.angles.filter((angle) => angle.facetId !== null && angle.facetId === input.facetId);
  if (mine.length === 0) return { ...base, kind: null, view: null, reason: null };
  const slots = new Set((input.location.views ?? []).map((entry) => entry.view));
  const coverage = coverageViews(input.location);
  for (const angle of mine) {
    const ofKind = coverage.filter((entry) => entry.kind === angle.kind);
    const aimed = angle.toward ? ofKind.filter((entry) => bareTarget(entry.toward) === bareTarget(angle.toward)) : [];
    if (aimed.length) return coveragePick(input.location, { ...base, kind: angle.kind }, aimed[aimed.length - 1], "planned");
    if (slots.has(LOCATION_ANGLE[angle.kind].view)) return { ...base, kind: angle.kind, view: LOCATION_ANGLE[angle.kind].view, reason: null };
    if (ofKind.length) return coveragePick(input.location, { ...base, kind: angle.kind }, ofKind[ofKind.length - 1], "planned");
  }
  return { ...base, kind: mine[0].kind, view: null, reason: "not drawn yet" };
}

/**
 * THE VIEW A BLOCKED SHOT'S SET-UP STARTS FROM (2026-11-19, P1). A shot planned from its scene's blocking names its
 * set-up, so its still takes that set-up's kept view as its ONE angle: the wide for the wide, else the newest kept view
 * of the set-up's kind looking at the set-up's own thing. Nothing else stands in for it -- not a slot view, whose target
 * is unrecorded, nor a view of the kind looking at something else, which would put the person beside the wrong thing --
 * so when none is kept the wide is bound, saying the set-up is not drawn yet. No spread: the blocking chose the view,
 * and two shots from one set-up start from one picture on purpose.
 */
export function setupStillLocationView(input: {
  readonly setup: { readonly kind: "wide" | "side" | "closer"; readonly toward: string };
  readonly location: PlannableLocation;
}): PlannedStillLocationView {
  const base = { locationId: input.location.locationId, name: input.location.name };
  if (input.setup.kind === "wide") return { ...base, kind: null, view: null, reason: null };
  const aimed = coverageViews(input.location).filter((entry) => entry.kind === input.setup.kind && bareTarget(entry.toward) === bareTarget(input.setup.toward));
  return aimed.length ? coveragePick(input.location, { ...base, kind: input.setup.kind }, aimed[aimed.length - 1], "planned")
    : { ...base, kind: input.setup.kind, view: null, reason: "not drawn yet" };
}

/**
 * A project's frozen descriptor as a plannable location, for a page that has the project but not the server's checked
 * options (the planning card's "view kept" marks). Only views with a picture and, for coverage, a kind are listed.
 */
export function plannableLocationFromDescriptor(locationId: string, descriptor: {
  readonly name: string; readonly image?: unknown;
  readonly views?: Readonly<Partial<Record<string, { readonly ref?: unknown } | undefined>>>;
  readonly coverage?: readonly { readonly id: string; readonly kind: LocationAngleKind; readonly toward: string | null; readonly ref?: unknown }[];
} | null | undefined): PlannableLocation | null {
  if (!descriptor?.image) return null;
  const views: PlannableLocationView[] = [
    ...STILL_LOCATION_VIEWS.filter((view) => !!descriptor.views?.[view]?.ref).map((view) => ({ view })),
    ...(descriptor.coverage ?? []).filter((entry) => !!entry?.ref && isLocationCoverageId(entry.id) && LOCATION_ANGLE_KINDS.includes(entry.kind)).map((entry) => ({ view: entry.id, kind: entry.kind, toward: entry.toward })),
  ];
  return { locationId, name: descriptor.name, views };
}

/**
 * THE PLACE'S SHOTS SPREAD ACROSS ITS KEPT VIEWS (2026-11-18), in shot order. Each shot first takes its planned view
 * (`plannedStillLocationView`). A shot the plan binds to no kept view takes the next picture in turn from the place's
 * wide and then its coverage views in the order they were kept (the wide counts as one of them), skipping a picture the
 * shot just before it in this place starts from, so consecutive shots of a place do not start from the same picture.
 * With no coverage view every such shot stays on the wide, exactly as before. Slot views kept before a location held
 * many are bound only where the plan names their angle.
 */
export function spreadStillLocationViews(input: {
  readonly location: PlannableLocation;
  /** The place's shots in shot order, each with its facet and its place's planned angles. */
  readonly shots: readonly { readonly shotId: string; readonly facetId: string | null; readonly angles: readonly PlannedLocationAngle[] }[];
}): ReadonlyMap<string, PlannedStillLocationView> {
  const out = new Map<string, PlannedStillLocationView>();
  const pool: (PlannableLocationView | null)[] = [null, ...coverageViews(input.location)];
  let turn = 0;
  /* Undefined before the place's first shot, so the first shot may start from the wide (null). */
  let previous: string | null | undefined = undefined;
  for (const shot of input.shots) {
    const planned = plannedStillLocationView({ angles: shot.angles, facetId: shot.facetId, location: input.location });
    if (planned.view || pool.length === 1) {
      out.set(shot.shotId, planned);
      previous = planned.view;
      continue;
    }
    let pick = pool[turn % pool.length];
    if ((pick?.view ?? null) === previous) {
      turn += 1;
      pick = pool[turn % pool.length];
    }
    turn += 1;
    const chosen = pick ? coveragePick(input.location, { locationId: planned.locationId, name: planned.name, kind: planned.kind }, pick, "spread") : planned;
    out.set(shot.shotId, chosen);
    previous = chosen.view;
  }
  return out;
}
