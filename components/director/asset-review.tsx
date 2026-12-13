"use client";
import { useState } from "react";
import { Button, TextInput, Select, PanelTitle } from "@/components/ui/primitives";
import { viewUrl } from "@/lib/api-client";
import type { CharacterCastFormV1 } from "@/lib/projects/types";
import { CHARACTER_CAST_EMBODIMENTS, CHARACTER_CAST_PRONOUNS, parseCharacterCastForm } from "@/lib/projects/character-cast-form";
import type { DirectorAssetCommand, DirectorAssetReading, DirectorAssetCardReading } from "@/lib/director/asset-development-types";
import type { DirectorStoryReading } from "@/lib/director/story-development-types";
import { filmCastStep, type FilmNextAction } from "@/lib/director/film-next-step";
import { FilmCastGallery } from "@/components/director/film-cast-gallery";

const active = (status: string) => ["authorized", "ready", "admitting", "running", "stopping"].includes(status);
const listed = (items: readonly string[]) => items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;

/**
 * ONE PLACE TO ACT (owner, 2026-11-17, on a second copy of the candidates and a place card with a budget dropdown in
 * the panel: "do I click that... do I need to?"). While the film's next-step card holds the cast's making (its step's
 * `panelNote`), the panel says where it is in that one line and repeats none of the card's candidates or presses. A
 * drawing still running keeps its Stop here; the places the Director prepared and the drawing records stay one
 * disclosure away.
 */
export function DirectorAssetsOnPage({ note, reading, story, disabled, onCommand }: {
  note: string; reading: DirectorAssetReading; story?: DirectorStoryReading; disabled: boolean;
  onCommand: (text: string, command: DirectorAssetCommand) => Promise<void>;
}) {
  const running = reading.authorizations.filter(row => active(row.status));
  const kept = reading.cards.length > 0 || reading.authorizations.some(row => !active(row.status));
  return <section aria-label="New people and places, on the page" data-director-assets-on-page="" className="space-y-1.5 rounded-lg border border-line/70 px-2.5 py-2 text-xs">
    <p className="leading-relaxed text-fg/85">{note}</p>
    {running.length > 0 && <AssetAuthorizations authorizations={running} cards={reading.cards} disabled={disabled} onCommand={onCommand} />}
    {kept && <details><summary className="focusable cursor-pointer text-2xs text-muted">{reading.cards.length ? `Also prepared: ${listed(reading.cards.map(card => card.name))}` : "What has been drawn so far"}</summary>
      <div className="mt-2"><DirectorAssetReview reading={reading} story={story} disabled={disabled} onCommand={onCommand} onPage /></div>
    </details>}
  </section>;
}

export function DirectorAssetReview({ reading, story, disabled, onCommand, onPage = false }: {
  reading: DirectorAssetReading; story?: DirectorStoryReading; disabled: boolean;
  onCommand: (text: string, command: DirectorAssetCommand) => Promise<void>;
  /** The film's next-step card holds the cast's making: no prepare, candidates, carry or running drawings here (`DirectorAssetsOnPage`). */
  onPage?: boolean;
}) {
  const [count, setCount] = useState(1);
  if (!reading.binding && !reading.phaseId) return null;
  if (reading.completedHandoff || reading.historicalSource) return <section aria-label={reading.completedHandoff ? "Completed asset handoff" : "Earlier asset phase"} className="space-y-2 rounded-xl border border-line p-3 text-xs">
    <PanelTitle>{reading.completedHandoff ? "Selected references saved" : "Earlier people and places"}</PanelTitle>
    {reading.completedHandoff ? <p>The reviewed identity links are accepted in Film Pitches version {reading.completedHandoff.version}. Current planning progress and proposals appear separately.</p>
      : <p>This phase belongs to an earlier project source. Its selected images and records remain available in history.</p>}
    <AssetAuthorizations authorizations={reading.authorizations.filter(row => active(row.status))} cards={reading.cards} disabled={disabled} onCommand={onCommand} />
    <details><summary className="focusable cursor-pointer text-muted">Asset phase history</summary><div className="mt-2 space-y-3">
      {reading.error && <p className="text-muted">Original phase note: {reading.error}</p>}
      {reading.cards.map(card => <AssetCard key={`${card.cardId}:${card.cardSha}`} card={card} reading={reading} disabled historical onCommand={onCommand} />)}
      {reading.authorizations.filter(row => !active(row.status)).map(row => <p key={row.authorizationId} className="text-muted">{row.status} · {row.completedImages} images complete · {row.reusedImages} reused · {row.usedRuns}/{row.effectiveMaxNewRuns ?? row.maxNewRuns} new-Run budget committed{row.error ? ` · ${row.error}` : ""}</p>)}
    </div></details>
  </section>;
  const binding = reading.binding, unmade = reading.cards.filter(card => !card.officialId);
  const needsCastReview = reading.cards.some(card => card.kind === "character" && !card.castLinked);
  const variants = reading.variants ?? [];
  /* A look that needs only drawn variants carries its cast once every need has its official character. */
  const variantsLinked = variants.length > 0 && reading.castNeeds.length > 0 && reading.castNeeds.every(need => need.linkedTo);
  const running = reading.authorizations.some(row => active(row.status));
  const refused = reading.authorizations.some(row => row.status === "guardian-refused");
  const budget = unmade.length * count;
  return <section aria-label="New character and location development" className="space-y-3 rounded-xl border border-accent/30 p-3 text-xs">
    <PanelTitle>New people and places</PanelTitle>
    {reading.error && <p role="alert" className="text-warm">{reading.error}</p>}
    {!onPage && !reading.phaseId && binding && <>
      <p>Prepare new asset designs from your adopted story and accepted direction. This creates proposal cards, not pictures.</p>
      <Button size="xs" disabled={disabled} onClick={() => void onCommand("Prepare the new characters and locations from this exact story and direction.", {kind:"prepare-assets",binding})}>Prepare new assets · no GPU</Button>
    </>}
    {!onPage && variants.map(variant => <AssetVariant key={variant.variantId} reading={reading} variantId={variant.variantId} disabled={disabled} onCommand={onCommand} />)}
    {reading.cards.map(card => <AssetCard key={`${card.cardId}:${card.cardSha}`} card={card} reading={reading} disabled={disabled || running}
      recommendation={story?.adoptedProposal?.content.characters.find(row => row.name === card.name)?.castForm} onCommand={onCommand} />)}
    <AssetAuthorizations authorizations={onPage ? reading.authorizations.filter(row => !active(row.status)) : reading.authorizations} cards={reading.cards} disabled={disabled} onCommand={onCommand} />
    {!!unmade.length && binding && reading.phaseId && <div className="space-y-2 border-t border-line pt-2">
      {/* Plain words first (owner, 2026-11-17: "if this is a crud function cool just need to not be scary"); the budget's
          arithmetic stays one press away, and the button still carries its GPU budget. */}
      <p>{`Draw options for ${listed(unmade.map(card => card.name))}: you pick one of each, and nothing becomes official until you say so.`}</p>
      <label className="flex items-center justify-between gap-2">Options for each<Select aria-label="Candidates per new asset" value={count} disabled={disabled || running} onChange={event => setCount(Number(event.target.value))}>
        {[1,2,3].map(value => <option key={value} value={value}>{value}</option>)}
      </Select></label>
      <details><summary className="focusable cursor-pointer text-2xs text-muted">How the budget works</summary>
        <p className="mt-1 text-2xs text-muted">{unmade.length} assets × {count} candidate{count === 1 ? "" : "s"} · at most {budget} new images. Current matching images are reused. Generation is serial through the existing GPU worker.</p>
      </details>
      <Button size="xs" disabled={disabled || running || refused || !!reading.error || budget > 12} onClick={() => void onCommand(`Authorize these ${unmade.length} new assets, ${count} candidate each, with at most ${budget} new images.`,
        {kind:"authorize-asset-batch",binding,cards:unmade.map(card => ({cardId:card.cardId,cardSha:card.cardSha,candidateCount:count})),maxNewRuns:budget})}>Draw {budget} option{budget === 1 ? "" : "s"} · {budget} image{budget === 1 ? "" : "s"} · GPU</Button>
      {refused && <p className="text-warm">The guardian refused this phase. Generation is stopped; review the recorded refusal.</p>}
    </div>}
    {!onPage && (variants.length ? variantsLinked && !needsCastReview : !!reading.cards.length && !unmade.length) && binding && !reading.carryForwardArtifactId && <>
      <p>{needsCastReview ? "Your selected images are saved. Confirm each character's reference words and exact story role before preparing the updated cast draft."
        : "All selected references and character roles are reviewed. Carry their exact identities into a new, unaccepted Film Pitch draft for review."}</p>
      <Button size="xs" data-director-asset-action="prepare-cast-draft" disabled={disabled || running || !!reading.error || needsCastReview} onClick={() => void onCommand("Link the reviewed new identities in a new unaccepted Film Pitch version. Preserve the creative words and all history.", {kind:"carry-forward-asset-cast",binding})}>Prepare updated cast draft</Button>
    </>}
    {!onPage && reading.carryForwardArtifactId && <p>A new cast-linked pitch draft is ready for review. No direction was automatically accepted.</p>}
  </section>;
}

/**
 * A LIBRARY CHARACTER THE LOOK NEEDS DRAWN (2026-11-16), in the panel: the same step, words, candidates and clips as
 * the Film next-step card (`filmCastStep`), so the two can never disagree. A press here is the same Director command.
 */
function AssetVariant({ reading, variantId, disabled, onCommand }: {
  reading: DirectorAssetReading; variantId: string; disabled: boolean;
  onCommand: (text: string, command: DirectorAssetCommand) => Promise<void>;
}) {
  const variant = (reading.variants ?? []).find(row => row.variantId === variantId)!;
  const need = reading.castNeeds.find(row => row.index === variant.needIndex) ?? { index: variant.needIndex, needs: variant.needs, why: variant.why };
  const step = filmCastStep({ letter: variant.letter, needs: [need], assets: reading }, "references");
  const act = (action: FilmNextAction) => { if (action.kind === "director-asset") void onCommand(action.text, action.command); };
  const own = !!reading.phaseId && !variant.officialId && step.cast?.variant?.variantId === variantId;
  const cast = own ? step.cast! : { binding: reading.binding, variant, pick: false, more: [] };
  const primary = own && step.primary?.action.kind === "director-asset" ? step.primary : null;
  return <div className="space-y-2 rounded-lg border border-line p-2" data-director-asset-variant={variantId}>
    <div className="flex items-center justify-between gap-2"><PanelTitle as="h4">{variant.name}</PanelTitle><span className="text-muted">{variant.officialId ? "Official character" : `Drawn from ${variant.sourceName}`}</span></div>
    {own ? <><p className="font-semibold">{step.title}</p><p className="leading-relaxed text-fg/80">{step.body}</p></>
      : <p className="leading-relaxed text-fg/80">{variant.officialId ? `${variant.name} is an official Canvas character, drawn from ${variant.sourceName}'s own picture for look ${variant.letter}.`
        : `Look ${variant.letter} needs ${variant.sourceName} drawn in its medium. Prepare the new assets to draw ${variant.name} from ${variant.sourceName}'s own picture.`}</p>}
    <FilmCastGallery cast={cast} disabled={disabled} onAction={act} />
    {primary && <Button size="xs" disabled={disabled} onClick={() => act(primary.action)}>{primary.label}</Button>}
  </div>;
}

/** A drawing grant's state as the artist reads it; the exact status and budget stay under its disclosure. */
const GRANT_WORDS: Readonly<Record<string, string>> = { authorized: "Waiting to start", ready: "Starting", admitting: "Starting", running: "Under way", stopping: "Stopping",
  completed: "Done", "guardian-refused": "Stopped by the GPU guard", failed: "Didn't finish", cancelled: "Stopped" };
const CANDIDATE_WORDS: Readonly<Record<string, string>> = { idle: "not drawn", queued: "waiting its turn", rendering: "drawing…", completed: "drawn", failed: "didn't finish" };

function AssetAuthorizations({ authorizations, cards, disabled, onCommand }: {
  authorizations: DirectorAssetReading["authorizations"]; cards: DirectorAssetReading["cards"]; disabled: boolean;
  onCommand: (text: string, command: DirectorAssetCommand) => Promise<void>;
}) {
  return <>{authorizations.map(row => {
    const names = (row.cards?.length ? row.cards.map(entry => entry.cardId) : [row.cardId]).flatMap(id => cards.find(card => card.cardId === id)?.name ?? []);
    return <div key={row.authorizationId} className="space-y-1 rounded-lg border border-line p-2" role="status">
      <p>{GRANT_WORDS[row.status] ?? "Recorded"}{names.length ? ` · ${listed(names)}` : ""} · {row.completedImages} picture{row.completedImages === 1 ? "" : "s"} drawn{active(row.status) ? " so far" : ""}</p>
      <details><summary className="focusable cursor-pointer text-2xs text-muted">The budget record</summary>
        <p className="mt-1 text-2xs text-muted">{row.status} · {row.completedImages} images complete · {row.reusedImages} reused · {row.usedRuns}/{row.effectiveMaxNewRuns ?? row.maxNewRuns} new-Run budget committed</p>
      </details>
      {row.error && <p className="text-warm">{row.error}</p>}
      {active(row.status) && <Button size="xs" variant="subtle" disabled={disabled} onClick={() => void onCommand("Stop this exact asset image authorization.", {kind:"cancel-asset-candidates",authorizationId:row.authorizationId})}>Stop asset images</Button>}
    </div>;
  })}</>;
}

function AssetCard({ card, reading, disabled, recommendation, historical = false, onCommand }: {
  card: DirectorAssetCardReading; reading: DirectorAssetReading; disabled: boolean; recommendation?: CharacterCastFormV1; historical?: boolean;
  onCommand: (text: string, command: DirectorAssetCommand) => Promise<void>;
}) {
  const [needIndex, setNeedIndex] = useState("");
  const [form, setForm] = useState(recommendation?.form ?? "");
  const [pronoun, setPronoun] = useState(recommendation?.pronoun ?? "");
  const [embodiment, setEmbodiment] = useState(recommendation?.embodiment ?? "");
  const parsed = parseCharacterCastForm({form,pronoun,embodiment});
  const selected = card.candidates.find(row => row.conceptId === card.selectedConceptId);
  const binding = reading.binding;
  return <div className="space-y-2 rounded-lg border border-line p-2">
    <div className="flex items-center justify-between gap-2"><PanelTitle as="h4">{card.name}</PanelTitle><span className="text-muted">{card.officialId ? "Official reference" : card.kind === "character" ? "A new character the story needs" : "A new place the story needs"}</span></div>
    <details><summary className="focusable cursor-pointer text-muted">Exact design and picture instructions</summary><p className="mt-1 whitespace-pre-wrap leading-relaxed">{card.description}</p><p className="mt-1 whitespace-pre-wrap leading-relaxed">{card.picture}</p></details>
    <div className="grid grid-cols-3 gap-2">{card.candidates.map(candidate => <div key={candidate.conceptId} className="min-w-0 space-y-1">
      {candidate.ref && <a href={viewUrl(candidate.ref)} target="_blank" rel="noreferrer" aria-label={`Inspect ${card.name} candidate ${candidate.index + 1}`}><img src={viewUrl(candidate.ref, { width: 320 })} alt={`${card.name} candidate ${candidate.index + 1}`} className="h-28 w-full rounded object-contain" /></a>}
      <p className="text-2xs text-muted">Option {candidate.index + 1} · {CANDIDATE_WORDS[candidate.status] ?? candidate.status}</p>
      {card.officialId && card.selectedConceptId === candidate.conceptId && <p className="text-2xs text-accent">Selected reference</p>}
      {candidate.error && <p className="text-2xs text-warm">{candidate.error}</p>}
      {!historical && binding && candidate.status === "completed" && candidate.artSha256 && !card.officialId && <Button size="xs" variant="subtle" disabled={disabled} onClick={() => void onCommand(`I reviewed ${card.name} candidate ${candidate.index + 1}; select this exact image.`,
        {kind:"pick-asset-candidate",binding,cardId:card.cardId,cardSha:card.cardSha,conceptId:candidate.conceptId,artSha256:candidate.artSha256!})}>{selected?.conceptId === candidate.conceptId ? "Selected" : "Select"}</Button>}
    </div>)}</div>
    {!historical && selected?.artSha256 && card.reviewed && (!card.officialId || card.kind === "character" && !card.castLinked) && binding && <>
      {card.kind === "character" && <div className="space-y-1.5">
        {card.officialId && <p>The image is already official. Review its words and assign its story role; this preserves the existing identity.</p>}
        <Select aria-label={`Story role for ${card.name}`} data-director-asset-role={card.cardId} value={needIndex} onChange={event => setNeedIndex(event.target.value)}><option value="">Choose its exact pitch role…</option>
          {reading.castNeeds.map(need => <option key={need.index} value={need.index}>{need.needs} · {need.why}</option>)}
        </Select>
        <details><summary className="focusable cursor-pointer text-muted">Reference words · {form || "required"} · {pronoun || "choose pronoun"}</summary>
          <div className="mt-2 space-y-1"><TextInput aria-label={`Reference noun for ${card.name}`} placeholder="An indefinite noun, such as a woman" value={form} onChange={event => setForm(event.target.value)} />
            <Select aria-label={`Embodiment for ${card.name}`} value={embodiment} onChange={event => setEmbodiment(event.target.value)}><option value="">Choose embodiment…</option>{CHARACTER_CAST_EMBODIMENTS.map(value => <option key={value} value={value}>{value}</option>)}</Select>
            <Select aria-label={`Pronoun for ${card.name}`} value={pronoun} onChange={event => setPronoun(event.target.value)}><option value="">Choose pronoun…</option>{CHARACTER_CAST_PRONOUNS.map(value => <option key={value} value={value}>{value}</option>)}</Select>
          </div>
        </details>
      </div>}
      <Button size="xs" disabled={disabled || !!reading.error || card.kind === "character" && (needIndex === "" || !parsed.ok || !parsed.value)} onClick={() => void onCommand(card.officialId ? `Confirm ${card.name}'s reviewed reference words and exact story role while preserving its selected image and existing identity.`
        : `Adopt the reviewed ${card.name} image as a new official ${card.kind === "character" ? "character identity" : "location reference"}.`,
        {kind:"make-asset-official",binding,cardId:card.cardId,cardSha:card.cardSha,conceptId:selected.conceptId,artSha256:selected.artSha256!,
          ...(card.kind === "character" && parsed.ok && parsed.value ? {castForm:parsed.value,pitchNeedIndex:Number(needIndex)} : {})})}>{card.officialId ? "Confirm form and story role" : "Make this reference official"}</Button>
    </>}
    {card.officialId && <details><summary className="focusable cursor-pointer text-muted">Recorded identity</summary><p className="break-all text-2xs">{card.officialId}<br />{card.sourceArtifactSha256}</p></details>}
  </div>;
}
