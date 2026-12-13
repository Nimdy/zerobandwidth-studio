import { NextResponse, type NextRequest } from "next/server";
import { BrainError, brainChat } from "@/lib/brain/client";
import {
  characterDescriptionMessages,
  effectPromptMessages,
  filmChangeMessages,
  placePictureMessages,
  placePictureWords,
  placeViews,
  placeViewsMessages,
  extractJson,
  ingredientsActionMessages,
  itemDescriptionMessages,
  lightingLookMessages,
  locationDescriptionMessages,
  lookDescriptionMessages,
  placeInWorldMessages,
  rollPlaceKinds,
  worldLookMessages,
  rollLookDirections,
  shotPromptMessages,
  STYLE_SUBJECT_FIGURES,
  STYLE_SUBJECT_WORLDS,
  pickStyleFormatFamily,
  styleSubjectMessages,
  styleTagsMessages,
  type ChatMsg,
} from "@/lib/brain/prompts";

export const dynamic = "force-dynamic";

type SuggestKind =
  | "character-description"
  | "look-description"
  | "location-description"
  | "place-in-world"
  | "world-look"
  | "lighting-look"
  | "item-description"
  | "ingredients-action"
  | "effect-prompt"
  | "shot-prompt"
  | "style-tags"
  | "style-subject"
  | "film-change"
  | "place-picture"
  | "place-views";

/**
 * One-shot, context-aware suggestions from the local brain. The caller sends
 * everything it knows (all set fields, current text, a note) and gets JSON
 * back in the cockpit's tag dialect — nothing is guessed without context.
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    kind?: SuggestKind;
    context?: Record<string, unknown>;
  } | null;
  // Normalize the untrusted context: strings pass, everything else drops.
  const raw = (body?.context ?? {}) as Record<string, unknown>;
  const str = (k: string) => (typeof raw[k] === "string" ? (raw[k] as string) : undefined);
  const fields = (
    raw.fields && typeof raw.fields === "object" ? raw.fields : {}
  ) as Record<string, string | undefined>;

  let messages: ChatMsg[];
  switch (body?.kind) {
    case "character-description":
      messages = characterDescriptionMessages({
        name: str("name"),
        fields,
        current: str("current"),
        note: str("note"),
      });
      break;
    case "look-description":
      /* What the look puts on the character, never who the character is; three rolled directions, three different outfits. */
      messages = lookDescriptionMessages({
        lookName: str("lookName"),
        fields,
        current: str("current"),
        directions: rollLookDirections(),
      });
      break;
    case "location-description":
      messages = locationDescriptionMessages({
        name: str("name"),
        fields,
        current: str("current"),
        note: str("note"),
        genre: str("genre"),
      });
      break;
    case "place-in-world": {
      /* Three places that belong inside a world, each a different rolled kind of space, in their own words (the world's look is added to every place). */
      const places = Array.isArray(raw.places)
        ? (raw.places as unknown[]).slice(0, 24).flatMap((entry) => {
          const place = entry as Record<string, unknown> | null;
          return place && typeof place.name === "string" && typeof place.description === "string" ? [{ name: place.name.slice(0, 80), description: place.description.slice(0, 600) }] : [];
        })
        : [];
      messages = placeInWorldMessages({ world: str("world"), worldDescription: str("worldDescription"), worldLook: str("worldLook"), places, kinds: rollPlaceKinds() });
      break;
    }
    case "place-picture":
      messages = placePictureMessages({ name: str("name")?.slice(0, 120), current: str("current")?.slice(0, 1500), note: str("note")?.slice(0, 400) });
      break;
    case "place-views":
      /* Four viewpoints inside the place, read from the words its main picture was drawn from (lib/brain/prompts.ts). */
      messages = placeViewsMessages({ name: str("name")?.slice(0, 120), words: str("words")?.slice(0, 2000), things: str("things")?.slice(0, 400) });
      break;
    case "film-change":
      messages = filmChangeMessages({ step: str("step")?.slice(0, 200), plan: str("plan")?.slice(0, 4000), current: str("current")?.slice(0, 600) });
      break;
    case "world-look":
      /* The material, light and mood every place inside a world carries, read from the world's own words; the artist saves it. */
      messages = worldLookMessages({ world: str("world"), worldDescription: str("worldDescription") });
      break;
    case "lighting-look":
      messages = lightingLookMessages({
        locationDescription: str("locationDescription") ?? "",
        label: str("label"),
        note: str("note"),
      });
      break;
    case "item-description":
      messages = itemDescriptionMessages({
        name: str("name"),
        type: str("type"),
        current: str("current"),
        note: str("note"),
      });
      break;
    case "ingredients-action":
      messages = ingredientsActionMessages({
        character: str("character"),
        items: str("items"),
        location: str("location"),
        current: str("current"),
      });
      break;
    case "effect-prompt":
      messages = effectPromptMessages({
        effectLabel: str("effectLabel") ?? "an effect",
        effectHow: str("effectHow") ?? "",
        sceneDesc: str("sceneDesc"),
        current: str("current"),
      });
      break;
    case "shot-prompt":
      messages = shotPromptMessages({
        genre: str("genre"),
        character: str("character"),
        location: str("location"),
        label: str("label"),
        method: str("method"),
        current: str("current"),
        note: str("note"),
      });
      break;
    /*
     * Optional family inspiration is sampled here. The message owner omits it
     * whenever the artist supplies a name, note, tags or treatment. Scene
     * suggestion has its own world and subject samples below.
     *
     * Same fix as `STORYBOARD_STYLE_DIRECTIONS`, for the same measured reason:
     * a model asked cold converges on one answer every time. Pressing Suggest
     * twice and getting the same beige tags is not a sampling problem that a
     * higher temperature fixes -- an open request benefits from a different question.
     * Rolling server-side rather than in the browser keeps the client from
     * having to know the vocabulary, and means a re-roll is a plain re-POST.
     */
    case "style-tags":
      messages = styleTagsMessages({
        name: str("name"),
        note: str("note"),
        current: str("current"),
        currentStyle: str("currentStyle"),
        avoid: str("avoid"),
        /* Preferring a format the library lacks; see `pickStyleFormatFamily`. */
        family: pickStyleFormatFamily(str("avoid")),
      });
      break;
    case "style-subject":
      messages = styleSubjectMessages({
        name: str("name"),
        tags: str("tags"),
        note: str("note"),
        current: str("current"),
        world: STYLE_SUBJECT_WORLDS[
          Math.floor(Math.random() * STYLE_SUBJECT_WORLDS.length)
        ],
        /* Rolled independently of the world, so the two axes cross rather than
         * pair up -- a child in a reactor and a machine in a kitchen are both
         * worth seeing, and a fixed pairing would never produce either. */
        figure: STYLE_SUBJECT_FIGURES[
          Math.floor(Math.random() * STYLE_SUBJECT_FIGURES.length)
        ],
      });
      break;
    default:
      return NextResponse.json({ error: "Unknown suggestion kind." }, { status: 400 });
  }

  try {
    // One retry with a stern JSON reminder — 4B models occasionally chat.
    /* A place picture is four paragraphs of parts (owner, 2026-12-05); 400 tokens cut it short. */
    const maxTokens = body?.kind === "place-picture" ? 900 : body?.kind === "place-views" ? 700 : 400;
    let text = await brainChat(messages, { json: true, maxTokens, temperature: 0.8 });
    let result: unknown;
    try {
      result = extractJson(text);
    } catch {
      text = await brainChat(
        [...messages, { role: "user", content: "Return ONLY the JSON object, nothing else." }],
        { json: true, maxTokens, temperature: 0.4 },
      );
      result = extractJson(text);
    }
    if (body?.kind === "place-picture") {
      /* The brain writes the parts; the words are put together here with the fixed finish (lib/brain/prompts.ts). */
      const words = placePictureWords(result, str("current"));
      if (!words) return NextResponse.json({ error: "The suggestion came back without a place, a ground and a light. Press Suggest again." }, { status: 502 });
      result = words;
    }
    if (body?.kind === "place-views") {
      const views = placeViews(result);
      if (views.length === 0) return NextResponse.json({ error: "No view came back with a place to see it from. Press again." }, { status: 502 });
      result = { views };
    }
    return NextResponse.json({ result });
  } catch (error) {
    if (error instanceof BrainError) return NextResponse.json({ error: error.message }, { status: error.status });
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("A brain suggestion failed", error);
    return NextResponse.json({ error: "Brain request failed." }, { status: 502 });
  }
}
