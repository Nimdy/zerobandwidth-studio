"use client";
import { useEffect, useRef, useState } from "react";
import { Badge, Button, MEDIA_TILE, Panel, SectionLabel, Spinner, Textarea, WELL } from "@/components/ui/primitives";
import { viewUrl } from "@/lib/api-client";
import { tidyGarments } from "@/lib/projects/film-outfit-words";
import type { FilmPlaceOutfitCardV1, FilmPlaceOutfitPlaceV1 } from "@/lib/projects/planning/film-place-outfits-server";
import type { Project } from "@/lib/projects/types";
import { cn } from "@/lib/utils";

async function responseJson<T>(response: Response): Promise<T> {
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? `Request failed (${response.status}).`);
  return body as T;
}

type Suggestion = { readonly text: string; readonly reason: string } | { readonly asking: true; readonly tries: number } | { readonly error: string; readonly tries: number };
type Draft = { readonly text: string; readonly reason: string | null; readonly lookId: string | null; readonly mine: boolean };

/* A suggestion the Director's own check refused (it named her, the place, or listed the place's colours back) is the
   Director's to retry, never the artist's to fix: it asks again by itself, up to this many times in all. */
const SUGGEST_TRIES = 3;

/**
 * OUTFITS BY PLACE, ON THE STILL STEP (owner, 2026-12-06: "based on the location make a recommendation for the outfit to
 * be added and show the preview and also make sure if approved for use it saves to the chars canvas"). One tile per place
 * of the film where this person is a shot's one cast member, side by side: the place's picture (or the preview of her in
 * the outfit, once drawn) leads, then the Director's outfit for it and why (season, weather, light and the film's look;
 * the CPU brain, nothing written), and one press that answers it: Use this outfit (a Look on the person's Canvas named for
 * the place, with the preview as its picture, and the place's outfit naming it). Preview draws one still on the GPU of
 * exactly these words at this place first, if the artist wants to look. Change opens the words, the Canvas Looks and
 * another suggestion. The film-wide outfit (`children`) stays below as "one outfit everywhere".
 *
 * The owner, the same day, on the first version (rows of four buttons inside shot 1's card): "this whole process right now
 * is painful... still not knowing if I am supposed to do something". So the tiles lead the Still step's own "dress" card
 * (`lead`) until every place is dressed, and the Director retries its own refused suggestions instead of handing them over.
 */
export function FilmPlaceOutfits({ project, characterId, onProjectUpdated, lead = false, children }: {
  project: Project; characterId: string; onProjectUpdated: (project: Project) => void;
  /** On the dress step: the card already says what this is, so no heading of its own. */
  lead?: boolean; children?: React.ReactNode;
}) {
  const [card, setCard] = useState<FilmPlaceOutfitCardV1 | null>(null);
  const [suggestions, setSuggestions] = useState<Readonly<Record<string, Suggestion>>>({});
  const base = `/api/projects/${encodeURIComponent(project.id)}/film-outfits`;
  const outfitsKey = JSON.stringify([project.filmPlaceOutfits?.[characterId] ?? null, project.filmOutfitPreviews?.[characterId] ?? null]);
  const drawing = card?.places.some((place) => place.preview?.phase === "queued" || place.preview?.phase === "drawing") ?? false;

  useEffect(() => {
    let live = true;
    const read = async () => {
      try {
        const next = await responseJson<FilmPlaceOutfitCardV1>(await fetch(`${base}?characterId=${encodeURIComponent(characterId)}`, { cache: "no-store" }));
        if (live) setCard(next);
      } catch {
        /* No places to show (no chosen look yet, or the read failed): the film-wide outfit below still works. */
      }
    };
    void read();
    const timer = drawing ? setInterval(() => void read(), 4000) : null;
    return () => { live = false; if (timer) clearInterval(timer); };
  }, [base, characterId, outfitsKey, drawing]);

  async function suggest(placeId: string, avoid: string | null, tries: number) {
    setSuggestions((current) => ({ ...current, [placeId]: { asking: true, tries } }));
    try {
      const { suggestion } = await responseJson<{ suggestion: { text: string; reason: string } }>(await fetch(`${base}/suggest`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ characterId, placeId, ...(avoid ? { avoid } : {}) }) }));
      setSuggestions((current) => ({ ...current, [placeId]: suggestion }));
    } catch (cause) {
      setSuggestions((current) => ({ ...current, [placeId]: { error: cause instanceof Error ? cause.message : "The suggestion failed.", tries } }));
    }
  }

  /* The Director recommends for the places with no outfit yet, one place at a time so the brain answers each in turn,
     and asks again by itself when its own answer was refused. */
  const asking = Object.values(suggestions).some((entry) => "asking" in entry);
  const nextToAsk = card?.places.find((place) => {
    const entry = suggestions[place.placeId];
    return !place.outfit && (!entry || ("error" in entry && entry.tries < SUGGEST_TRIES));
  }) ?? null;
  /* Keyed by the try as well: a refusal that lands before any render saw the ask in flight still asks again. */
  const nextEntry = nextToAsk ? suggestions[nextToAsk.placeId] : undefined;
  const nextTry = nextEntry && "tries" in nextEntry ? nextEntry.tries + 1 : 1;
  useEffect(() => {
    if (!nextToAsk || asking) return;
    void suggest(nextToAsk.placeId, null, nextTry);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the place, the try and asking carry what the request depends on.
  }, [nextToAsk?.placeId, nextTry, asking]);

  if (!card || card.places.length === 0) return <>{children}</>;
  const tiles = <ol className="grid gap-3 @2xl:grid-cols-2 @6xl:grid-cols-4">
    {card.places.map((place) => <PlaceOutfitTile key={place.placeId} projectId={project.id} card={card} place={place} suggestion={suggestions[place.placeId] ?? null}
      onSuggest={(avoid) => void suggest(place.placeId, avoid, 1)} onCard={setCard} onProjectUpdated={onProjectUpdated} />)}
  </ol>;
  const rest = children && <div className="space-y-1 border-t border-line pt-3">
    <p className="text-2xs text-muted">Or one outfit for {card.name} everywhere in the film, and at a place with none of its own:</p>
    {children}
  </div>;
  if (lead) return <section aria-label={`${card.name}'s outfits by place`} data-film-place-outfits={characterId} className="@container space-y-3">{tiles}{rest}</section>;
  return <Panel as="section" level={2} aria-label={`${card.name}'s outfits by place`} data-film-place-outfits={characterId} className="@container space-y-3 p-3">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <SectionLabel as="h3">{card.name}&apos;s outfit at each place</SectionLabel>
      <span className="text-meta text-muted">Every still at a place wears its outfit. Approved outfits are saved to {card.name}&apos;s Canvas.</span>
    </div>
    {tiles}{rest}
  </Panel>;
}

function PlaceOutfitTile({ projectId, card, place, suggestion, onSuggest, onCard, onProjectUpdated }: {
  projectId: string; card: FilmPlaceOutfitCardV1; place: FilmPlaceOutfitPlaceV1; suggestion: Suggestion | null;
  onSuggest: (avoid: string | null) => void; onCard: (card: FilmPlaceOutfitCardV1) => void; onProjectUpdated: (project: Project) => void;
}) {
  const approved = place.outfit;
  const [draft, setDraft] = useState<Draft | null>(approved ? { text: approved.text, reason: null, lookId: approved.source.kind === "canvas-look" ? approved.source.lookId : null, mine: true } : null);
  const [changing, setChanging] = useState(false);
  const [busy, setBusy] = useState<"preview" | "approve" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const taken = useRef<Suggestion | null>(null);
  /* A new suggestion becomes the draft, unless the artist's own words or an approved outfit are on screen. */
  useEffect(() => {
    if (!suggestion || !("text" in suggestion) || taken.current === suggestion) return;
    taken.current = suggestion;
    setDraft((current) => current?.mine && !current.reason ? current : { text: suggestion.text, reason: suggestion.reason, lookId: null, mine: false });
  }, [suggestion]);

  const text = draft?.text.trim() ?? "";
  const preview = place.preview;
  const previewing = preview?.phase === "queued" || preview?.phase === "drawing";
  const isApproved = !!approved && approved.text === text;
  const previewOfThis = preview?.image && preview.text === tidyGarments(text) ? preview : null;
  const choosing = !!suggestion && "asking" in suggestion;
  /* The Director gave up after its own retries: said as its own, with the artist's two ways on. */
  const gaveUp = !draft && !!suggestion && "error" in suggestion && suggestion.tries >= SUGGEST_TRIES;
  const status = isApproved ? <Badge tone="good" className="shrink-0 whitespace-nowrap">✓ In every still here</Badge>
    : previewing ? <Badge tone="accent" className="shrink-0 whitespace-nowrap"><Spinner /> Drawing…</Badge>
    : choosing && !draft ? <Badge tone="muted" className="shrink-0 whitespace-nowrap"><Spinner /> Choosing…</Badge>
    : draft && !draft.mine ? <Badge tone="accent" className="shrink-0 whitespace-nowrap">Director&apos;s pick</Badge>
    : draft ? <Badge tone="muted" className="shrink-0 whitespace-nowrap">Your words</Badge> : null;

  async function post(kind: "preview" | "approve", body: Record<string, unknown>) {
    const init = { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ characterId: card.characterId, placeId: place.placeId, ...body }) };
    const response = kind === "preview"
      ? await fetch(`/api/projects/${encodeURIComponent(projectId)}/film-outfits/preview`, init)
      : await fetch(`/api/projects/${encodeURIComponent(projectId)}/film-outfits/approve`, init);
    return responseJson<{ card: FilmPlaceOutfitCardV1; project?: Project }>(response);
  }
  async function act(kind: "preview" | "approve") {
    if (busy || !text) return;
    setBusy(kind); setError(null);
    try {
      const look = draft?.lookId ? card.looks.find((row) => row.id === draft.lookId) : null;
      const usesLook = !!look && tidyGarments(look.description) === tidyGarments(text);
      const result = kind === "preview" ? await post("preview", { text }) : await post("approve", usesLook ? { lookId: look!.id } : { text });
      onCard(result.card);
      if (result.project) onProjectUpdated(result.project);
      if (kind === "approve") setChanging(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The request failed.");
    } finally {
      setBusy(null);
    }
  }

  /* The picture leads: her in this outfit once a preview of these words exists, else the place. */
  const shown = previewOfThis?.image ?? place.picture;
  return <li data-place-outfit={place.placeId} data-place-outfit-state={isApproved ? "approved" : draft ? "proposed" : "choosing"}
    className={cn(WELL, "flex min-w-0 flex-col overflow-hidden p-0", isApproved && "ring-1 ring-good/50")}>
    <div className="relative aspect-video bg-black">
      {shown ? <a href={viewUrl(shown)} target="_blank" rel="noreferrer" title={previewOfThis ? "Open the preview at full size" : "Open the place at full size"}>
        <img src={viewUrl(shown, { width: 640 })} alt={previewOfThis ? `${card.name} in this outfit at ${place.name}` : `The place: ${place.name}`} className={cn(MEDIA_TILE, "h-full w-full rounded-none object-cover")} /></a>
        : <div className="flex h-full items-center justify-center text-2xs text-muted">No picture yet</div>}
      {previewing && <div className="absolute inset-0 flex items-center justify-center gap-2 bg-black/55 text-sm text-fg"><Spinner /> Drawing {card.pronoun === "he" ? "him" : card.pronoun === "they" ? "them" : "her"} in it…</div>}
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-2 bg-linear-to-b from-black/75 to-transparent p-2">
        <p className="min-w-0 text-sm font-semibold leading-snug text-white drop-shadow">{place.label}</p>
        {status}
      </div>
      {previewOfThis && place.picture && <img src={viewUrl(place.picture, { width: 320 })} alt="" aria-hidden className="absolute bottom-2 right-2 h-10 w-16 rounded border border-white/40 object-cover" />}
    </div>
    <div className="flex flex-1 flex-col gap-2 p-3">
      <p className="text-meta text-muted">{[`${place.shotIds.length} shot${place.shotIds.length === 1 ? "" : "s"}`, place.setting === "interior" ? "indoors" : place.setting === "exterior" ? "outdoors" : null, place.timeOfDay].filter(Boolean).join(" · ")}</p>
      {changing
        ? <Textarea aria-label={`${card.name}'s outfit at ${place.name}`} rows={3} value={draft?.text ?? ""} disabled={!!busy}
          placeholder="The clothes only, head to toe, for example: a navy wool coat over a cream sweater, dark jeans, brown boots"
          onChange={(event) => setDraft({ text: event.target.value, reason: null, lookId: null, mine: true })} />
        : draft ? <p data-place-outfit-words="" className="text-sm leading-relaxed text-fg/90">{draft.text}</p>
        : gaveUp ? <p role="status" className="text-sm text-muted">I couldn&apos;t settle on an outfit for this place. Write your own under Change, or I can try again.</p>
        : <p className="flex items-center gap-2 text-sm text-muted"><Spinner /> The Director is choosing an outfit for this place…</p>}
      {draft?.reason && !changing && <p className="text-xs leading-relaxed text-muted">Why: {draft.reason}</p>}
      {preview?.phase === "failed" && preview.error && <p className="text-xs text-warm">The preview did not finish: {preview.error}</p>}
      {changing && card.looks.length > 0 && <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-2xs text-muted">From {card.name}&apos;s Canvas:</span>
        {card.looks.map((look, index) => <Button key={look.id} size="xs" variant="chip" selected={draft?.lookId === look.id} title={tidyGarments(look.description)}
          disabled={!!busy} onClick={() => setDraft({ text: tidyGarments(look.description), reason: null, lookId: look.id, mine: true })}>
          {look.name && look.name !== "Look" ? look.name : `Look ${index + 1}`}</Button>)}
      </div>}
      <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
        {!isApproved && <Button size="sm" variant="primary" disabled={!!busy || !text} onClick={() => void act("approve")}>{busy === "approve" ? <Spinner /> : null} Use this outfit · saves to {card.name}&apos;s Canvas</Button>}
        {!previewOfThis && <Button size="sm" variant="subtle" disabled={!!busy || !text || previewing} onClick={() => void act("preview")}>{busy === "preview" ? <Spinner /> : null} Preview · 1 still on the GPU</Button>}
        <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => setChanging(!changing)}>{changing ? "Done" : "Change"}</Button>
        {(changing || gaveUp) && <Button size="sm" variant="ghost" disabled={!!busy || choosing} onClick={() => { setDraft((current) => current ? { ...current, mine: false, reason: current.reason ?? "" } : current); setChanging(false); onSuggest(text || null); }}>
          {choosing ? <Spinner /> : null} Another suggestion</Button>}
      </div>
      {error && <p role="alert" className="text-xs text-danger">{error}</p>}
    </div>
  </li>;
}
