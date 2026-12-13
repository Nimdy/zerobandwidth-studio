"use client";
import type { ReactNode } from "react";
import { PanelTitle, SectionLabel } from "@/components/ui/primitives";
import { viewUrl } from "@/lib/api-client";
import { filmPlanClock, filmPlanSeconds, type FilmPlanPreview, type FilmPlanScenePreview, type FilmPlanShotPlaceholder, type FilmShotPlan, type FilmShotTravel } from "@/lib/director/film-plan-preview";
import type { Character, ComfyRef, Location } from "@/lib/projects/types";
import { cn } from "@/lib/utils";

/**
 * THE DIRECTOR'S PLAN, AS PLACEHOLDERS ON THE BOARD (owner, 2026-11-17: "they should see stuff the AI Director should
 * have generated placeholders for scenes/shots"). Each scene and its shots as frames, each framed by the picture of the
 * place it happens in, with how long it holds and what happens; a planned shot drawn as a storyboard frame (who stands
 * where, the camera's move, what moves). Since 2026-11-18 these are the Cards of the Board's film timeline
 * (`components/timeline/film-timeline.tsx`): the selected scene's shots under the strip, the strip itself reading the
 * same plan (`filmPlanPreview`). Nothing here accepts, draws or writes.
 */

type StoryPlaces = { readonly locations?: readonly { readonly name: string; readonly libraryId?: string | null }[] } | null | undefined;
export type FilmPlanPictures = { readonly picture: (shot: FilmPlanShotPlaceholder) => ComfyRef | null; readonly face: (libraryId: string | null) => ComfyRef | null };

/** Each shot's place as the library keeps it (the accepted place's location, else the story's), and each person's face. */
export function filmPlanPictures({ story, locations, characters }: { story: StoryPlaces; locations: readonly Location[]; characters: readonly Character[] }): FilmPlanPictures {
  const libraryOf = new Map((story?.locations ?? []).map((place) => [place.name, place.libraryId ?? null] as const));
  return {
    picture: (shot) => locations.find((entry) => entry.id === (shot.locationId ?? libraryOf.get(shot.placeName) ?? ""))?.image ?? null,
    face: (libraryId) => {
      const person = libraryId ? characters.find((entry) => entry.id === libraryId) : undefined;
      return person ? person.views?.headshot ?? person.views?.front ?? person.image ?? null : null;
    },
  };
}

/**
 * WHAT THE PLAN STILL NEEDS, IN WORDS: a draft timed as one run with no scenes set up, a draft that misses the film's
 * target (the Director's lengths, or the story's own), and a timing whose shots have no shot list yet. The next-step
 * card above holds the press for each.
 */
export function FilmPlanNotes({ preview }: { preview: FilmPlanPreview }) {
  const total = preview.totalSeconds, target = preview.targetSeconds;
  const off = preview.fit === "short" || preview.fit === "long";
  const notes: ReactNode[] = [];
  if (preview.status === "draft" && !preview.scened && preview.shotCount > 3) notes.push(<p key="unscened" role="note" data-film-plan-unscened="" className="text-xs leading-relaxed text-warm">
    The Director timed this as one run of {preview.shotCount} shots, with no scenes set up. The card above asks it to set up the scenes first, then the shots in each.
  </p>);
  if (off && preview.status === "draft" && total !== null && target !== null) notes.push(<p key="fit" role="note" data-film-plan-fit="" className="text-xs leading-relaxed text-warm">
    {preview.fit === "short" ? `${filmPlanClock(target - total)} of your film has no shots yet.` : `The plan runs ${filmPlanClock(total - target)} past your target.`}
    {preview.directorTimed ? " The card above asks the Director to time it to the target." : " Those lengths come from your story; change them there, or the target."}
  </p>);
  if (preview.scenes.some((scene) => !scene.planned && scene.shots.length > 0)) notes.push(<p key="awaits" data-film-plan-awaits="" className="max-w-4xl text-xs leading-relaxed text-muted">
    These are the timing&apos;s shots. The framing, where everyone stands, the camera move and what moves in each come with the shot list, the Director&apos;s
    next step once you accept the timing; then each frame is drawn here in that framing.
  </p>);
  return notes.length ? <div className="space-y-1.5">{notes}</div> : null;
}

/** A card's own picture once one exists (its sketch, still or clip poster): it takes the place of the place and the marks. */
export interface ShotPlaceholderArt { readonly ref: ComfyRef; readonly kind: "sketch" | "still" | "clip"; readonly note?: string | null }
/** What the timeline adds to a card: the film-wide number, its own picture, selection, and a line under it. */
export interface ShotPlaceholderExtras {
  readonly number?: number;
  /** The shot's name where the plan has none yet (its board panel's beat). */
  readonly title?: string | null;
  readonly art?: ShotPlaceholderArt | null;
  readonly selected?: boolean;
  readonly onSelect?: () => void;
  readonly footer?: ReactNode;
}

export function SceneRow({ scene, picture, face, as: Tag = "li", aside, shotProps, grid = "sm:grid-cols-2 xl:grid-cols-3" }: { scene: FilmPlanScenePreview } & FilmPlanPictures & {
  as?: "li" | "div";
  /** Beside the scene's title: the timeline's scene cast and setting. */
  aside?: ReactNode;
  shotProps?: (shot: FilmPlanShotPlaceholder) => ShotPlaceholderExtras;
  grid?: string;
}) {
  const origin = scene.timing === "declared" ? "length from your story" : scene.timing === "proposed" ? "length chosen by the Director" : "no length yet";
  return <Tag data-film-plan-scene={scene.number} className="min-w-0 space-y-3">
    <div className="min-w-0 space-y-1">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <SectionLabel>Scene {scene.number}</SectionLabel>
        {scene.title && <PanelTitle as="h4">{scene.title}</PanelTitle>}
        <span className="text-sm font-semibold tabular-nums">{scene.seconds === null ? "—" : filmPlanClock(scene.seconds)} · {scene.shots.length} shot{scene.shots.length === 1 ? "" : "s"}</span>
        {scene.places.length > 0 && <span className="text-xs text-fg/75">{scene.places.join(" → ")}</span>}
        <span className="text-2xs text-muted">{origin}</span>
        {aside}
      </div>
      {scene.what && <p className="max-w-4xl text-sm leading-relaxed text-fg/80">{scene.what}</p>}
      {scene.timing === "unresolved" && scene.reason && <p className="text-xs text-warm">{scene.reason}</p>}
    </div>
    {scene.shots.length > 0 && <ol aria-label={`Scene ${scene.number}'s shots`} className={cn("grid gap-x-4 gap-y-5", grid)}>
      {scene.shots.map((shot) => <ShotPlaceholder key={shot.number} shot={shot} picture={picture(shot)} face={face} {...shotProps?.(shot)} />)}
    </ol>}
  </Tag>;
}

/* The crop each framing takes of the place, toward where the cast stands. */
const ZOOM: Readonly<Record<FilmShotPlan["scale"], number>> = { wide: 1, medium: 1.5, close: 2.2, detail: 3 };
const ORIGIN: Readonly<Record<string, string>> = { left: "28% 55%", right: "72% 55%", centre: "50% 50%" };
const CAMERA = "rgba(34,204,255,0.92)", SUBJECT = "rgba(255,79,139,0.94)";

export function ShotPlaceholder({ shot, picture: place, face, number = shot.number, title = null, art = null, selected = false, onSelect, footer }: { shot: FilmPlanShotPlaceholder; picture: ComfyRef | null; face: FilmPlanPictures["face"] } & ShotPlaceholderExtras) {
  const plan = shot.plan;
  const where = [shot.placeName, plan?.part].filter(Boolean).join(" · ");
  const name = shot.title ?? (title || `Shot ${number}`);
  const frame = <>
      {art
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={viewUrl(art.ref, { width: 640 })} alt="" data-film-card-art={art.kind} className="absolute inset-0 h-full w-full object-cover" />
        : <PlaceholderArt plan={plan} place={place} face={face} />}
      <span className="absolute left-2 top-2 rounded bg-bg/85 px-1.5 py-0.5 font-mono text-2xs text-fg">{String(number).padStart(2, "0")}</span>
      <span className="absolute right-2 top-2 rounded bg-bg/85 px-1.5 py-0.5 text-2xs tabular-nums text-fg">{filmPlanSeconds(shot.seconds)}</span>
      {art && <span className={cn("absolute bottom-7 right-2 rounded bg-bg/85 px-1.5 py-0.5 text-3xs font-semibold uppercase tracking-wider", art.kind === "clip" ? "text-brand-magenta" : art.kind === "still" ? "text-warm" : "text-fg")}>
        {art.kind === "clip" ? "▶ clip" : art.kind}{art.note ? ` · ${art.note}` : ""}</span>}
      <span className="absolute inset-x-0 bottom-0 bg-linear-to-t from-bg/90 to-transparent px-2 pb-1.5 pt-4 text-left text-2xs leading-snug text-fg/85">{where}</span>
  </>;
  const box = cn("relative block aspect-video w-full overflow-hidden rounded-lg", art ? "ring-1 ring-line" : "border border-dashed border-accent/40 bg-radial from-brand-violet/15 via-bg to-bg");
  return <li data-film-plan-shot={shot.number} data-selected={selected || undefined} className="min-w-0 space-y-2">
    {onSelect
      ? <button type="button" aria-pressed={selected} aria-label={`Shot ${number}, ${name}`} onClick={onSelect}
        className={cn("focusable", box, selected ? "ring-2 ring-accent shadow-[0_0_28px_-10px_var(--color-accent)]" : "transition hover:ring-1 hover:ring-line-strong")}>{frame}</button>
      : <div className={box}>{frame}</div>}
    <p className="text-sm font-medium leading-snug">{name}</p>
    {plan ? <dl className="space-y-1 text-xs leading-relaxed">
      <div><dt className="sr-only">Framing</dt><dd className="text-fg/90">{framingLine(plan)}</dd></div>
      {plan.action && <div><dt className="sr-only">Action</dt><dd className="text-fg/80">{plan.action}</dd></div>}
      {plan.camera && <div className="flex gap-1.5"><dt><span aria-hidden className="mt-1.5 inline-block size-1.5 rounded-full" style={{ background: CAMERA }} /><span className="sr-only">Camera</span></dt>
        <dd className="text-fg/80">{`The camera ${plan.camera.words}${plan.camera.destination ? `, ending on ${plan.camera.destination}` : ""}`}</dd></div>}
      {plan.moves && <div className="flex gap-1.5"><dt><span aria-hidden className="mt-1.5 inline-block size-1.5 rounded-full" style={{ background: SUBJECT }} /><span className="sr-only">What moves</span></dt>
        <dd className="text-fg/80">{plan.moves}</dd></div>}
      {plan.cast.flatMap((person, index) => person.travel ? [<div key={`travel-${index}`} data-film-plan-travel={person.travel.depth ?? "across"} className="flex gap-1.5">
        <dt><span aria-hidden className="mt-1.5 inline-block size-1.5 rounded-full" style={{ background: SUBJECT }} /><span className="sr-only">Where {person.name} moves</span></dt>
        <dd className="text-fg/80">{travelWords(person.name, person.travel)}</dd></div>] : [])}
      {plan.props.length > 0 && <div><dt className="inline text-muted">Props: </dt><dd className="inline text-fg/80">{plan.props.join(", ")}</dd></div>}
      {plan.words && <div><dt className="sr-only">The picture</dt><dd className="text-muted">{plan.words}</dd></div>}
      {!plan.cast.length && !plan.someone && <div><dt className="sr-only">Who</dt><dd className="text-muted">No one in frame</dd></div>}
    </dl> : shot.what && <p className="text-xs leading-relaxed text-muted">{shot.what}</p>}
    {footer}
  </li>;
}

/**
 * THE PLACE AND THE MARKS, before anything is drawn: the place's picture cropped to the framing toward where the cast
 * stands, the figures and arrows over it. The strip's slots and the cards both stand on it until a sketch exists.
 */
export function PlaceholderArt({ plan, place, face }: { plan: FilmShotPlan | null; place: ComfyRef | null; face: FilmPlanPictures["face"] }) {
  return <>
    {place
      // eslint-disable-next-line @next/next/no-img-element
      ? <img src={viewUrl(place, { width: 640 })} alt="" className="absolute inset-0 h-full w-full object-cover opacity-40 contrast-125 grayscale"
        style={plan ? { transform: `scale(${ZOOM[plan.scale]})`, transformOrigin: ORIGIN[plan.placement ?? "centre"] } : undefined} />
      : null}
    {plan && <StoryboardMarks plan={plan} face={face} />}
  </>;
}

/** "Close-up · Bandwidth on the left, turned three-quarters right, looking at the artifact". */
function framingLine(plan: FilmShotPlan): string {
  const where = plan.placement ? ` ${plan.placement === "centre" ? "in the centre" : `on the ${plan.placement}`}` : "";
  const who = plan.cast.length ? ` · ${plan.cast.map((person) => person.name).join(", ")}${where}` : plan.someone ? ` · ${plan.someone}${where}` : "";
  return `${plan.frame}${who}${plan.look ? `, ${plan.look}` : ""}`;
}

/** "Bandwidth: heavy wooden door → stone path, toward the camera"; "…, from the centre to the right". */
function travelWords(name: string, travel: FilmShotTravel): string {
  const how = travel.depth === "toward" ? "toward the camera" : travel.depth === "away" ? "away from the camera" : `from the ${travel.from} to the ${travel.to}`;
  return `${name}: ${travel.start} → ${travel.end}, ${how}`;
}

/**
 * The storyboard's marks over the place: each person as a line figure with their headshot for a head, as big as the
 * framing holds them and where the plan stands them; the camera's push-in or pull-back as cyan corner arrows; and
 * what moves as pink motion lines beside the figure (the board's own arrow key). Where the blocking moves a person in
 * the shot, a pink arrow from where they start to where they end takes the motion lines' place: across the frame, or
 * a wedge toward or away from the camera (`FilmShotTravel`). A detail shot draws no figure.
 */
export function StoryboardMarks({ plan, face }: { plan: FilmShotPlan; face: FilmPlanPictures["face"] }) {
  const people: FilmShotPlan["cast"] = plan.cast.length ? plan.cast : plan.someone ? [{ name: plan.someone, libraryId: null, distant: false }] : [];
  const xs = people.length <= 1 ? [plan.placement === "left" ? 52 : plan.placement === "right" ? 108 : 80]
    : people.map((_, index) => 40 + (80 / (people.length - 1)) * index);
  const inward = plan.camera?.move === "push-in", outward = plan.camera?.move === "pull-back";
  return <svg aria-hidden viewBox="0 0 160 90" className="absolute inset-0 h-full w-full" data-film-plan-marks={plan.scale}>
    <defs>{people.map((person, index) => <clipPath key={index} id={`head-${index}-${person.libraryId ?? "x"}`}><circle cx="0" cy="0" r="1" /></clipPath>)}</defs>
    {plan.scale !== "detail" && people.map((person, index) => <Figure key={index} x={xs[index]} scale={person.distant ? "far" : plan.scale}
      head={face(person.libraryId)} clip={`head-${index}-${person.libraryId ?? "x"}`} moves={index === 0 && !!plan.moves} travel={person.travel} />)}
    {(inward || outward) && [[14, 12, 1, 1], [146, 12, -1, 1], [14, 78, 1, -1], [146, 78, -1, -1]].map(([x, y, dx, dy], index) => {
      const [x1, y1, x2, y2] = inward ? [x, y, x + dx * 12, y + dy * 7] : [x + dx * 12, y + dy * 7, x, y];
      const angle = Math.atan2(y2 - y1, x2 - x1), tip = 3.2;
      return <g key={index} data-camera-arrow={inward ? "in" : "out"}>
        <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={CAMERA} strokeWidth="1.4" strokeLinecap="round" />
        <polygon fill={CAMERA} points={`${x2},${y2} ${x2 - tip * Math.cos(angle - 0.5)},${y2 - tip * Math.sin(angle - 0.5)} ${x2 - tip * Math.cos(angle + 0.5)},${y2 - tip * Math.sin(angle + 0.5)}`} />
      </g>;
    })}
  </svg>;
}

/* A storyboard figure: head (the headshot, else an empty circle), shoulders and body, sized by the framing. */
function Figure({ x, scale, head, clip, moves, travel }: { x: number; scale: FilmShotPlan["scale"] | "far"; head: ComfyRef | null; clip: string; moves: boolean; travel?: FilmShotTravel }) {
  const size = { far: { r: 2.6, y: 52, body: 1 }, wide: { r: 4.2, y: 40, body: 1 }, medium: { r: 9, y: 30, body: 0.62 }, close: { r: 17, y: 40, body: 0.4 }, detail: { r: 0, y: 0, body: 0 } }[scale];
  const { r, y } = size, stroke = "rgba(255,255,255,0.82)";
  const shoulders = y + r * 1.25, width = r * 2.4;
  const body = size.body === 1
    ? `M ${x - width / 2} ${shoulders + r * 0.4} Q ${x} ${shoulders - r * 0.3} ${x + width / 2} ${shoulders + r * 0.4} M ${x - width * 0.32} ${shoulders + r * 0.2} L ${x - width * 0.26} ${shoulders + r * 4.2} M ${x + width * 0.32} ${shoulders + r * 0.2} L ${x + width * 0.26} ${shoulders + r * 4.2} M ${x - width * 0.22} ${shoulders + r * 4.2} L ${x - width * 0.24} ${shoulders + r * 7.4} M ${x + width * 0.22} ${shoulders + r * 4.2} L ${x + width * 0.24} ${shoulders + r * 7.4}`
    : `M ${x - width} 90 Q ${x - width} ${shoulders} ${x} ${shoulders - r * 0.15} Q ${x + width} ${shoulders} ${x + width} 90`;
  return <g data-figure={scale}>
    <path d={body} fill="none" stroke={stroke} strokeWidth={scale === "close" ? 1.6 : 1.2} strokeLinecap="round" strokeLinejoin="round" />
    {head
      ? <g transform={`translate(${x} ${y}) scale(${r})`}><image href={viewUrl(head, { width: 320 })} x="-1" y="-1" width="2" height="2" preserveAspectRatio="xMidYMid slice" clipPath={`url(#${clip})`} /></g>
      : null}
    <circle cx={x} cy={y} r={r} fill="none" stroke={stroke} strokeWidth={scale === "close" ? 1.6 : 1.2} />
    {travel ? <TravelMark x={x} r={r} scale={scale} travel={travel} />
      : moves && [0, 1, 2].map((index) => <path key={index} data-subject-motion="" fill="none" stroke={SUBJECT} strokeWidth="1.3" strokeLinecap="round"
      d={`M ${x + r * 1.9 + index * 3} ${y - r * 0.6} q 2.4 ${r * 0.9} 0 ${r * 1.9}`} />)}
  </g>;
}

/* Each third's x across the 160-wide frame: where one person is drawn when the plan stands them there. */
const THIRD_X: Readonly<Record<FilmShotTravel["from"], number>> = { left: 52, centre: 80, right: 108 };
/* How high a move is drawn: across the legs of a whole figure, the chest of a nearer one, under a close-up's chin. */
const ACROSS_Y: Readonly<Record<FilmShotPlan["scale"] | "far", number>> = { far: 70, wide: 68, medium: 62, close: 74, detail: 0 };
const DEPTH_Y: Readonly<Record<FilmShotPlan["scale"] | "far", number>> = { far: 62, wide: 58, medium: 50, close: 66, detail: 0 };

/**
 * A PERSON'S MOVE IN THE SHOT, as the blocking has it. Across the frame: a dot where they start, an arrow to the third
 * they end in, as far from the figure as the thirds lie apart. In depth: a wedge beside the figure that widens toward
 * the viewer (coming toward the camera) or narrows up into the frame (going away from it).
 */
function TravelMark({ x, r, scale, travel }: { x: number; r: number; scale: FilmShotPlan["scale"] | "far"; travel: FilmShotTravel }) {
  if (travel.depth === null) {
    const y = ACROSS_Y[scale], end = x + THIRD_X[travel.to] - THIRD_X[travel.from], way = Math.sign(end - x), tip = 3.2;
    return <g data-subject-travel="across" data-travel-from={travel.from} data-travel-to={travel.to}>
      <circle cx={x} cy={y} r="1.7" fill={SUBJECT} />
      <line x1={x} y1={y} x2={end - way * tip} y2={y} stroke={SUBJECT} strokeWidth="1.6" strokeLinecap="round" />
      <polygon fill={SUBJECT} points={`${end},${y} ${end - way * tip * 1.7},${y - tip} ${end - way * tip * 1.7},${y + tip}`} />
    </g>;
  }
  const ax = Math.min(152, x + r * 1.9 + 4), y = DEPTH_Y[scale];
  /* Toward: a thin tail high in the frame, a broad head low (nearer the viewer). Away: the reverse, pointing up. */
  const shape = travel.depth === "toward"
    ? [[-0.6, -9], [0.6, -9], [2.2, 3], [4.8, 3], [0, 10], [-4.8, 3], [-2.2, 3]]
    : [[-2.4, 9], [2.4, 9], [0.8, -3], [2.6, -3], [0, -9], [-2.6, -3], [-0.8, -3]];
  return <g data-subject-travel={travel.depth}>
    <polygon fill={SUBJECT} points={shape.map(([dx, dy]) => `${ax + dx},${y + dy}`).join(" ")} />
  </g>;
}
