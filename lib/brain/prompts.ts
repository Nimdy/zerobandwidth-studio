import { projectTargetDurationSeconds } from "@/lib/projects/project-song";
import type { Project, Shot } from "@/lib/projects/types";
import { capabilityVocabularyText } from "@/lib/director/capabilities";
import {
  LTX25_MEASURED_SAFE_SECONDS,
  LTX25_UNMEASURED_WARN_SECONDS,
  resolveMotionEngine,
} from "@/lib/comfy/ltx-timing";
import { shotCastCharacterIds } from "@/lib/projects/prompt";
import { LTX_OFFERED_PACKAGE_IDS, resolveLtxPackageId } from "@/lib/comfy/ltx-package-selection";
import {
  LTX_DEFAULT_RENDER_BUDGET_ID,
  LTX_OFFERED_RENDER_BUDGET_IDS,
  LTX_RENDER_BUDGETS,
} from "@/lib/projects/ltx-render-budget";
import { storyboardSceneCast } from "@/lib/projects/storyboard-board-types";

/**
 * Prompt + context-pack builders for the local brain (Qwen3-4B-Instruct via
 * llama-server). Pure and client-safe: no transport, no secrets — the routes
 * glue these to lib/brain/client. Suggestions are asked for in the cockpit's
 * native "comma-separated visual tags" dialect so they drop straight into the
 * existing compile/prompt pipeline.
 */

export interface ChatMsg {
  role: "system" | "user" | "assistant";
  content: string;
}

export const VOICE =
  "You are the ZeroBandwidth Cockpit brain, the creative director inside a " +
  "fully LOCAL music-video studio (ComfyUI renders on the user's own GPU; " +
  "nothing leaves the machine). You speak like a seasoned director: concrete, " +
  "visual, economical. Never mention being an AI model. Write plain prose: use commas, semicolons, colons or full stops, NEVER an em dash or an en dash.";

/** Strip think-tags/code fences and parse the outermost JSON object. */
export function extractJson<T>(text: string): T {
  let t = text.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) t = fence[1].trim();
  const start = t.indexOf("{");
  const end = t.lastIndexOf("}");
  if (start === -1 || end <= start) throw new Error("No JSON object in brain reply.");
  return JSON.parse(t.slice(start, end + 1)) as T;
}

/** Render provided fields as a labeled sheet, skipping blanks. */
function fieldSheet(fields: Record<string, string | undefined | null>): string {
  return Object.entries(fields)
    .filter(([, v]) => v && String(v).trim())
    .map(([k, v]) => `- ${k}: ${String(v).trim()}`)
    .join("\n");
}

const TAG_STYLE =
  "Use concise, concrete visual language. Comma-separated tags are useful, " +
  "but preserve the artist's supplied wording and style instead of rewriting it to fit a tag dialect.";

export function characterDescriptionMessages(ctx: {
  name?: string;
  fields: Record<string, string | undefined>;
  current?: string;
  note?: string;
}): ChatMsg[] {
  const sheet = fieldSheet(ctx.fields);
  return [
    {
      role: "system",
      content:
        `${VOICE}\nYou write CHARACTER descriptions used verbatim as image-generation prompts. ${TAG_STYLE} ` +
        "Weave EVERY provided field in, exactly as given (never contradict a field; never invent replacements for filled fields). " +
        "Preserve the current description except for the requested changes. " +
        "Do not fill unspecified features unless the artist asks for new design ideas. " +
        "A subject may be human, a creature, a machine or an abstract form; use only its authored construction. " +
        'Return ONLY JSON: {"description": string, "alternates": [string, string]}. ' +
        "Alternates preserve the supplied facts and vary only the requested choices.",
    },
    {
      role: "user",
      content:
        `Character${ctx.name ? ` "${ctx.name}"` : ""}:\n${sheet || "(no fields supplied)"}` +
        (ctx.current ? `\nCurrent description: ${ctx.current}` : "") +
        (ctx.note ? `\nDirector's note: ${ctx.note}` : ""),
    },
  ];
}

/**
 * WARDROBE DIRECTIONS a look suggestion is rolled from (2026-11-12, owner: "it should be outfits and other costumes ...
 * not the same thing over and over"). Each press rolls three different ones, so the description and its two
 * alternates are three different outfits; the artist's own look name and fields still win.
 */
export const LOOK_DIRECTIONS: readonly string[] = Object.freeze([
  "sharp streetwear", "formal evening wear", "relaxed weekend casual", "athletic and sporty", "1970s vintage",
  "1990s grunge", "futuristic techwear", "rugged outdoor and workwear", "bohemian summer", "business tailoring",
  "stage performance costume", "fantasy costume", "Victorian period costume", "winter layers", "beach and resort",
  "punk and leather", "uniform or workwear of a trade", "festival and rave",
]);

/** Three different directions, rolled with `random` (Math.random in the route; fixed in tests). */
export function rollLookDirections(random: () => number = Math.random): readonly [string, string, string] {
  const pool = [...LOOK_DIRECTIONS];
  const pick = () => pool.splice(Math.floor(random() * pool.length), 1)[0];
  return [pick(), pick(), pick()];
}

/**
 * A LOOK IS WHAT A CHARACTER WEARS, never who the character is (2026-11-12). The previous prompt sent the base
 * character's identity description and asked to "keep the subject's identity and construction", so with the outfit
 * fields empty the 4B restated the body ("olive-skinned woman in her mid 30s with black hair") three times over. The
 * reference pictures carry identity (AGENTS: "NO DESCRIPTION BEATS A WRONG DESCRIPTION"); a look describes garments,
 * colours, fabrics, footwear, accessories and presence, plus hair or eyes only when the look's own fields set them.
 */
export function lookDescriptionMessages(ctx: {
  lookName?: string;
  fields: Record<string, string | undefined>;
  current?: string;
  directions: readonly [string, string, string];
}): ChatMsg[] {
  const fixed = fieldSheet(ctx.fields);
  const [first, second, third] = ctx.directions;
  return [
    {
      role: "system",
      content:
        `${VOICE}\nYou design a WARDROBE LOOK for an existing character whose reference pictures already show who they are. ` +
        "Describe only what this look puts on them: garments, colours, fabrics, footwear, accessories, styling and presence. " +
        "Never describe their body, skin, face, age, ethnicity or build, and never their hair or eyes unless the artist's fixed fields set them. " +
        `${TAG_STYLE} Each answer is one complete outfit on one line, from head to toe. ` +
        "The description and the two alternates are three clearly DIFFERENT outfits (different garments and colours), never rewordings of one another. " +
        'Return ONLY JSON: {"description": string, "alternates": [string, string]}.',
    },
    {
      role: "user",
      content:
        (ctx.lookName ? `Look name: "${ctx.lookName}" (the description fits this name).\n` : "") +
        (fixed ? `Fixed by the artist, keep exactly:\n${fixed}\n` : "Nothing is fixed: design whole outfits.\n") +
        `Directions: ${ctx.lookName ? "the description follows the look name" : `the description is ${first}`}; the first alternate is ${second}; the second alternate is ${third}.` +
        (ctx.current ? `\nCurrent description (offer something different from it): ${ctx.current}` : ""),
    },
  ];
}

/**
 * WHAT AN OUTFIT AT ONE PLACE OF A FILM LEANS TOWARD, rolled per press so "Another suggestion" is a different outfit
 * rather than a rewording (owner, 2026-12-06: "the flex on creating outfits based on the location").
 */
export const PLACE_OUTFIT_DIRECTIONS: readonly string[] = Object.freeze([
  "practical for the weather and the ground here", "layered for the temperature and the light", "simple and understated, one colour family",
  "one strong colour accent against quiet garments", "textured natural fabrics", "lightly dressed up for the occasion",
  "worn-in work clothes of someone who belongs here", "loose and easy to move in",
]);
export function rollPlaceOutfitDirection(random: () => number = Math.random): string {
  return PLACE_OUTFIT_DIRECTIONS[Math.floor(random() * PLACE_OUTFIT_DIRECTIONS.length)];
}

export interface FilmPlaceOutfitContext {
  /** What the person is ("a woman"): never a name, never a face; the reference pictures carry who she is. */
  readonly form: string;
  readonly place: string;
  readonly season: string | null;
  readonly setting: "interior" | "exterior" | null;
  readonly timeOfDay: string | null;
  /** The place's one line from the chosen pitch: its weather and mood. */
  readonly placeLine: string | null;
  /** The light the place's design names (its practical lights), joined. */
  readonly light: string | null;
  /** The film's look: its medium phrase and world sentence. */
  readonly medium: string | null;
  readonly world: string | null;
  /** The colour names of the place's palette group, offered as a mood, never to be listed back. */
  readonly palette: readonly string[];
  readonly direction: string;
  /** The outfit shown now, to offer something different from. */
  readonly avoid: string | null;
}

/**
 * AN OUTFIT FOR ONE PLACE OF THE FILM (owner, 2026-12-06). The person's form, the place's season, setting, time, weather
 * and light, and the film's look go in; one line of garments head to toe and one short reason come out. No name goes in,
 * so none can come out; the place, the weather and the palette are reasons, never words of the outfit (§8de, §8cx: a
 * place's picture already shows its colours, and a shared colour list bound over it repaints the place).
 */
export function filmPlaceOutfitMessages(ctx: FilmPlaceOutfitContext): ChatMsg[] {
  const facts = fieldSheet({
    "The person": ctx.form, "The place": ctx.place, Season: ctx.season, Setting: ctx.setting === "interior" ? "indoors" : ctx.setting === "exterior" ? "outdoors" : null,
    "Time of day": ctx.timeOfDay, "The place in one line": ctx.placeLine, "Its light": ctx.light, "The film's medium": ctx.medium, "The film's world": ctx.world,
    "The place's colours (mood only)": ctx.palette.length ? ctx.palette.join(", ") : null,
  });
  return [
    {
      role: "system",
      content:
        `${VOICE}\nYou are the film's costume designer. You dress ONE person of the film for ONE place of it; their reference pictures already show who they are. ` +
        "Choose clothes this person would really wear here: right for the season, the weather, the ground, the light and the film's look. " +
        "Write the outfit as ONE line from head to toe: garments, fabrics, their colours, footwear and at most one accessory. " +
        "Clothes only: never a name, never the place, the weather or the light, never an action or a pose, never their body, skin, face, age, hair or eyes. " +
        "Give each garment its own colour; do not list the place's colours back. " +
        "Name only what they wear, never what they do not: a word like \"no hat\" or \"without a scarf\" draws the very thing it names. " +
        "The reason is one short sentence on why this outfit suits this place. " +
        'Return ONLY JSON: {"outfit": string, "reason": string}.',
    },
    {
      role: "user",
      content: `${facts}\nLean toward: ${ctx.direction}.` + (ctx.avoid ? `\nThe outfit shown now (offer a clearly different one): ${ctx.avoid}` : ""),
    },
  ];
}

/**
 * The brain's answer as an outfit the studio can use, or why not. Refused, never repaired: a name, the place's name, a
 * second line, the place's colour list copied back (three or more of its names) or an outfit past 400 characters.
 */
export function filmPlaceOutfitSuggestion(value: unknown, guard: { readonly name: string | null; readonly place: string; readonly palette: readonly string[] }):
  { readonly ok: true; readonly text: string; readonly reason: string } | { readonly ok: false; readonly error: string } {
  const row = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const text = typeof row.outfit === "string" ? row.outfit.trim().replace(/^[\s,;.]+|[\s,;.]+$/g, "") : "";
  const reason = typeof row.reason === "string" ? row.reason.trim().replace(/\s+/g, " ") : "";
  const whole = (word: string) => new RegExp(`(?<![\\p{L}\\p{N}])${word.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "iu");
  if (!text || text.length > 400 || /[\r\n]/.test(text)) return { ok: false, error: "The suggestion did not come back as one line of clothes. Ask for another." };
  if (guard.name?.trim() && whole(guard.name).test(text)) return { ok: false, error: "The suggestion named the person. Ask for another." };
  if (guard.place.trim() && whole(guard.place).test(text)) return { ok: false, error: "The suggestion described the place, not the clothes. Ask for another." };
  /* A negation draws what it names (AGENTS section 7: "No hands" draws hands): "no accessory" would put one on her. */
  if (/(?<![\p{L}\p{N}])(?:no|without|not|never|none)(?![\p{L}\p{N}])/iu.test(text)) return { ok: false, error: "The suggestion said what not to wear, which draws it. Ask for another." };
  if (guard.palette.filter((colour) => colour.trim() && whole(colour).test(text)).length >= 3) return { ok: false, error: "The suggestion listed the place's colours back. Ask for another." };
  return { ok: true, text, reason: reason.slice(0, 300) };
}

const LIBRARY_DESCRIPTION_AUTHORITY =
  "Preserve the current description except for the requested changes. " +
  "Keep explicitly authored subjects, scenery, lettering, materials and rendering treatment. " +
  "Do not add unrequested scenery, lighting, weather or people; do not remove people the artist explicitly places there. " +
  "Unspecified visual features stay unspecified unless the artist asks for design ideas. ";

export function itemDescriptionMessages(ctx: {
  name?: string;
  /** prop / wardrobe / style / motif / custom — shapes the framing. */
  type?: string;
  current?: string;
  note?: string;
}): ChatMsg[] {
  return [
    {
      role: "system",
      content:
        `${VOICE}\nYou write CANVAS ITEM descriptions used verbatim as image-generation prompts: a reusable prop, wardrobe piece, style, or motif. ${TAG_STYLE} ` +
        LIBRARY_DESCRIPTION_AUTHORITY +
        "Describe the requested item or motif in its authored context. A studio reference is appropriate only when requested. " +
        'Return ONLY JSON: {"description": string, "alternates": [string, string]}.',
    },
    {
      role: "user",
      content:
        `Item${ctx.name ? ` "${ctx.name}"` : ""}${ctx.type ? ` (type: ${ctx.type})` : ""}:` +
        (ctx.current
          ? `\nCurrent description: ${ctx.current}`
          : "\n(no description yet: invent a striking, specific one)") +
        (ctx.note ? `\nDirector's note: ${ctx.note}` : ""),
    },
  ];
}

export function ingredientsActionMessages(ctx: {
  character?: string; // "name — description"
  items?: string; // comma list of prop names
  location?: string; // "name — description"
  current?: string;
}): ChatMsg[] {
  return [
    {
      role: "system",
      content:
        `${VOICE}\nYou write the ACTION half of an LTX Ingredients video prompt: what HAPPENS in ONE continuous shot, given a fixed cast, props and location that are already locked by a reference sheet. ` +
        "Drive the ACTION only: the character's movement + a micro-performance beat, ONE camera move, and the mood. Present tense, one flowing shot, no cuts, no scene changes, no location hops. " +
        "Do NOT re-describe how things look (the sheet fixes that). No wardrobe/face/set description. Keep it to 2-4 sentences. " +
        'Return ONLY JSON: {"prompt": string, "alternates": [string, string]}.',
    },
    {
      role: "user",
      content:
        `Cast: ${ctx.character || "(none)"}\nProps: ${ctx.items || "(none)"}\nLocation: ${ctx.location || "(none)"}` +
        (ctx.current
          ? `\nCurrent action (improve on it): ${ctx.current}`
          : "\n(no action yet: invent one compelling shot that fits this cast and place)"),
    },
  ];
}

export function effectPromptMessages(ctx: {
  effectLabel: string; // "Add Water"
  effectHow: string; // what the effect does
  sceneDesc?: string; // the clip's existing description
  current?: string;
}): ChatMsg[] {
  return [
    {
      role: "system",
      content:
        `${VOICE}\nYou write the short creative direction for an LTX video EFFECT applied to an EXISTING clip. Effect: ${ctx.effectLabel}, ${ctx.effectHow}. ` +
        "Describe ONLY what the effect should do in this clip: concrete and vivid, one or two phrases (e.g. for water: 'a shallow clear stream braiding around their legs with white foam crests'). " +
        "Do NOT restate the whole scene or the subject's look; the clip already exists and its identity/framing are preserved. " +
        'Return ONLY JSON: {"prompt": string, "alternates": [string, string]}.',
    },
    {
      role: "user",
      content:
        `Clip/scene: ${ctx.sceneDesc || "(a rendered shot)"}` +
        (ctx.current
          ? `\nCurrent direction (improve on it): ${ctx.current}`
          : "\n(no direction yet: invent a fitting, specific one for this effect)"),
    },
  ];
}

export function locationDescriptionMessages(ctx: {
  name?: string;
  fields?: Record<string, string | undefined>;
  current?: string;
  note?: string;
  genre?: string;
}): ChatMsg[] {
  return [
    {
      role: "system",
      content:
        `${VOICE}\nYou write LOCATION descriptions used verbatim as image-generation prompts. ` +
        TAG_STYLE + " " + LIBRARY_DESCRIPTION_AUTHORITY +
        "Weave every provided field in exactly. A place may be realistic, painted, abstract, flat or empty. " +
        'Return ONLY JSON: {"description": string, "alternates": [string, string]}.',
    },
    {
      role: "user",
      content:
        `Location${ctx.name ? ` "${ctx.name}"` : ""}${ctx.genre ? ` for a ${ctx.genre} music video` : ""}:\n${fieldSheet(ctx.fields ?? {}) || "(no fields supplied)"}` +
        (ctx.current ? `\nCurrent description: ${ctx.current}` : "") +
        (ctx.note ? `\nDirector's note: ${ctx.note}` : ""),
    },
  ];
}

/*
 * PLACES INSIDE A WORLD (owner, 2026-11-12: "add a place ... should have ai suggestion based on what is generated so it
 * follows the same style and look"). A place's prompt is its OWN words followed by its world's LOOK
 * (compilePlaceEstablishingPrompt; MEASURED_REFERENCE §8cl: the world's description is a room, and carrying it made nine
 * of ten places the world's own corridor). So a suggested place says what that one space is and where it sits in the
 * world, and leaves the style to the look: no light, palette, mood or rendering words, no people, no camera equipment.
 */
/** Kinds of space a world can hold; three are rolled per press so the suggestions differ from each other and from the world. */
export const PLACE_KINDS = Object.freeze([
  "an interior room",
  "a narrow passage",
  "an open square or plaza",
  "a high vantage point",
  "an underground space",
  "an entrance or threshold",
  "a crossing: a platform, bridge or stairway",
  "a workshop or machine room",
  "a hidden corner",
] as const);

export function rollPlaceKinds(count = 3, random: () => number = Math.random): readonly string[] {
  const pool = [...PLACE_KINDS];
  const out: string[] = [];
  while (out.length < count && pool.length) out.push(pool.splice(Math.floor(random() * pool.length), 1)[0]);
  return Object.freeze(out);
}

export function placeInWorldMessages(ctx: {
  world?: string;
  worldDescription?: string;
  worldLook?: string;
  places?: readonly { readonly name: string; readonly description: string }[];
  kinds: readonly string[];
}): ChatMsg[] {
  const taken = (ctx.places ?? []).map((place) => `- ${place.name}: ${place.description}`).join("\n");
  return [
    {
      role: "system",
      content:
        `${VOICE}\nYou propose PLACES INSIDE ONE WORLD. For each kind of space you are given, invent one place of that kind ` +
        "that belongs in this world, and describe ITS OWN architecture and main objects in 4 to 8 concrete comma-separated " +
        "tags. Never reuse the world's own words or its look: they are added to every place automatically, and a place " +
        "written in the world's words is drawn as the world again. No light, colour, weather, mood, camera or rendering " +
        "words. No people or figures, no readable text or signs. Do not repeat a place that already exists.\n" +
        "Example. World: a sunken cathedral. Kinds: a narrow passage; a high vantage point; an interior room. " +
        '{"places": [{"name": "Flooded Cloister", "description": "narrow stone cloister, arched colonnade, ankle-deep water, fallen statue, iron grates"}, ' +
        '{"name": "Bell Tower Ledge", "description": "broken bell tower ledge, cracked bronze bell, rope coils, crumbling parapet, view over drowned rooftops"}, ' +
        '{"name": "Reliquary Vault", "description": "small vaulted chamber, stone shelves of sealed caskets, kneeling bench, carved altar"}]}\n' +
        'Return ONLY JSON in that shape: {"places": [{"name": string, "description": string}, ...]}, one place per kind, in order. ' +
        "Each name is 2-4 words; each description is under 160 characters.",
    },
    {
      role: "user",
      content:
        `World: ${ctx.world ?? "(unnamed)"}\nThe world's own words (do not reuse): ${ctx.worldDescription || "(none)"}` +
        (ctx.worldLook ? `\nThe world's look (do not reuse): ${ctx.worldLook}` : "") +
        `\nKinds: ${ctx.kinds.join("; ")}` +
        `\nPlaces it already has:\n${taken || "(none yet)"}`,
    },
  ];
}



/**
 * WORDS FOR A PLACE'S MAIN PICTURE, for an artist redrawing it (owner, 2026-12-05: a fjord drawn as an ocean beach; then "I had
 * to expand the prompt to be better than what the AI is suggesting"). Their picture that worked (Lab run 0d035951) was four parts:
 * the place seen from the ground, open walkable ground in front, the light and the air, one photographic finish line, and the place
 * left empty. The 4B brain writes only the parts that change (asked for three whole versions at once it repeated paragraphs
 * and shrank two to one line, measured 2026-12-05); `placePictureWords` puts them together with the fixed finish.
 */
export function placePictureMessages(ctx: { name?: string; current?: string; note?: string }): ChatMsg[] {
  return [
    { role: "system", content: `${VOICE}\nWrite the words a photograph of one place is drawn from. A person will later stand and walk in this place, so it needs open ground in front. ` +
      "Keep everything the artist already wrote (the place, the season, the weather, the things in it) and make it richer, never different. " +
      "Name things as they really look: no metaphors, no feelings, no sounds. Name the time of day in words, never a clock time. " +
      "No people, animals or figures, no buildings unless the artist named them, no lettering, no camera words.\n" +
      "Return ONLY JSON with these fields, each two or three full sentences:\n" +
      '"place": what the place is and where we stand, seen from a wide spot on the ground: the landforms, any water, the scale, the season.\n' +
      '"ground": the ground in front of us: wide, open and walkable, what it is made of, scattered stones or plants, a natural path through it that leads into the distance.\n' +
      '"light": the time of day, where the light falls and what it lights, mist or haze between far features that gives depth, trees or plants at the edges.\n' +
      '"light2" and "light3": "light" again at two other times of day, written the same way.\n' +
      '"medium": the medium the artist\'s words name (for example "soft lens photography"), or "" when they name none.\n' +
      'Example: {"place": "...", "ground": "...", "light": "...", "light2": "...", "light3": "...", "medium": ""}' },
    { role: "user", content: `Place: ${ctx.name || "(unnamed)"}\nThe artist's words: ${ctx.current || "(none yet)"}${ctx.note ? `\nWhat the artist wants: ${ctx.note}` : ""}` },
  ];
}

/** The finish every place picture ends with: the artist's own line from the picture that worked, the medium theirs. */
export function placePictureFinish(medium: string | null): string {
  return `Ground-level view, natural human scale, realistic terrain, physically accurate light, subtle atmosphere, rich detail, deep composition, ${medium ?? "photorealistic"}, 35mm lens, open foreground.\n\nThe place is unoccupied and still.`;
}

/**
 * The brain's parts as the words the picture is drawn from: place, ground, light and the finish, one paragraph each, and the same
 * place under each other light as the alternates. A medium is kept only when the artist's own words contain it (the brain named one
 * for words that had none). Null when the parts are missing, so the caller can say the suggestion did not come back.
 */
export function placePictureWords(raw: unknown, artistWords: string | undefined): { description: string; alternates: string[] } | null {
  const parts = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const sentence = (value: unknown) => {
    const text = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
    return text ? `${text[0].toUpperCase()}${text.slice(1)}${/[.!?]$/.test(text) ? "" : "."}` : "";
  };
  const place = sentence(parts.place), ground = sentence(parts.ground), light = sentence(parts.light);
  if (!place || !ground || !light) return null;
  const named = typeof parts.medium === "string" ? parts.medium.trim().replace(/[.]$/, "") : "";
  const medium = named && artistWords?.toLowerCase().includes(named.toLowerCase()) ? named : null;
  const words = (lit: string) => [place, ground, lit, placePictureFinish(medium)].join("\n\n");
  /* Two flat fields, not a list: asked for a list, the 4B split it into two arrays and the JSON broke (2026-12-05). */
  const others = [parts.light2, parts.light3].map(sentence).filter(Boolean);
  return { description: words(light), alternates: others.map(words) };
}

/**
 * FOUR VIEWS OF ONE PLACE WITH ROOM FOR SOMEONE (owner, 2026-12-05: "I would want one walking on the lake shore ... walking down
 * to the lake ... sitting on a bench at the lake and look from the pov"). Each is a viewpoint inside the same place, and its words
 * are an edit of the place's main picture: "Show the same place from a different position: <viewpoint>." drew a new view of the
 * same lake on two seeds, and the picture's own long words on that edit drew the picture again (MEASURED_REFERENCE §8dv).
 * Flat fields, not a list: the 4B breaks JSON lists (2026-12-05).
 */
export const PLACE_VIEWS_MAX = 4;
export function placeViewsMessages(ctx: { name?: string; words?: string; things?: string }): ChatMsg[] {
  const fields = Array.from({ length: PLACE_VIEWS_MAX }, (_, at) => `"name${at + 1}", "view${at + 1}", "thing${at + 1}"`).join(", ");
  return [
    { role: "system", content: `${VOICE}\nA film will put a person in this place. Suggest ${PLACE_VIEWS_MAX} new viewpoints inside the SAME place, each a spot where a person could walk, stand or sit for a shot. ` +
      "Use only things the place's words name: its paths, edges, water, trees, rocks, slopes. One of them may add one simple thing to sit on, such as a wooden bench, on ground the words name. " +
      "Make them really different: one along an edge or a path, one from higher up looking down, one close to the water or a landmark, one looking out across the place.\n" +
      'Write each viewpoint as one sentence that starts with "seen from" and says where it is seen from, what it looks toward and what is close in front, for example "seen from the water\'s edge, looking along the shoreline toward the birch trees, the gravel path close in front". ' +
      "A viewpoint that looks the same way from about the same spot as the picture draws the picture again, so each one is somewhere else with something else close in front. " +
      'The one with a bench starts with the bench instead, for example "a wooden bench on the grass at the water\'s edge, the lake and the mountains behind it". ' +
      'No people, animals or figures, and never the words "standing", "walking" or "sitting": they draw a person. No camera words, no lettering.\n' +
      `Return ONLY JSON with these fields: ${fields}.\n` +
      '"name": two to four plain words naming the shot, for example "Along the shore". "view": the viewpoint sentence. "thing": the one thing it looks toward, two or three words the place\'s words use.\n' +
      'Example: {"name1": "...", "view1": "seen from ...", "thing1": "...", "name2": "..."}' },
    { role: "user", content: `Place: ${ctx.name || "(unnamed)"}\nIts words: ${ctx.words || "(none)"}${ctx.things ? `\nThings its picture shows: ${ctx.things}` : ""}` },
  ];
}

/** The words an edit of a place's main picture is drawn from for one viewpoint (MEASURED_REFERENCE §8dv). */
export function placeViewInstruction(view: string): string {
  const text = view.replace(/\s+/g, " ").trim().replace(/[.]+$/, "");
  const bench = !/^seen from\b/i.test(text);
  return `Show the same place from a different position${bench ? ", closer to the water" : ""}: ${text[0].toLowerCase()}${text.slice(1)}.`;
}

/* A person's word draws a person (§8ct), camera equipment is drawn as a thing (AGENTS.md). */
const PLACE_VIEW_REFUSED = /\b(?:person|people|man|men|woman|women|someone|somebody|figure|figures|hiker|walker|child|children|standing|walking|sitting|sits|stands|walks|camera|tripod|lens|drone)\b/i;

export interface PlaceViewIdea { readonly name: string; readonly thing: string; readonly words: string }

/** The brain's fields as up to four viewpoints, each with the exact words it binds; a viewpoint that would draw a person or equipment is dropped. */
export function placeViews(raw: unknown): PlaceViewIdea[] {
  const parts = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const plain = (value: unknown, max: number) => {
    const text = typeof value === "string" ? value.replace(/\s+/g, " ").trim().replace(/[.]+$/, "") : "";
    return text && text.length <= max ? text : "";
  };
  const seen = new Set<string>();
  return Array.from({ length: PLACE_VIEWS_MAX }, (_, at) => at + 1).flatMap((n) => {
    const name = plain(parts[`name${n}`], 40), view = plain(parts[`view${n}`], 240), thing = plain(parts[`thing${n}`], 60);
    if (!name || !view || !thing || PLACE_VIEW_REFUSED.test(view) || PLACE_VIEW_REFUSED.test(thing) || seen.has(view.toLowerCase())) return [];
    seen.add(view.toLowerCase());
    return [{ name: `${name[0].toUpperCase()}${name.slice(1)}`, thing, words: placeViewInstruction(view) }];
  });
}

/**
 * A CHANGE TO ONE STEP OF A FILM'S PLAN, for an artist who does not know what to ask (owner, 2026-12-04: "AI assist generation on
 * the input areas"). Only words for the artist's own box: nothing is sent to the planner until they press Ask.
 */
export function filmChangeMessages(ctx: { step?: string; plan?: string; current?: string }): ChatMsg[] {
  return [
    { role: "system", content: `${VOICE}\nThe artist is looking at one step of their film's plan and may want a change. Offer three different changes they could ask for. ` +
      "Each is one plain sentence under 16 words, about something this step really says, written as the artist would say it, with no film jargon. " +
      "Example: \"Make winter happen at night, with the moon on the snow.\" " +
      'Return ONLY JSON: {"description": string, "alternates": [string, string]}.' },
    { role: "user", content: `The step: ${ctx.step || "(unnamed)"}\nWhat it says now:\n${ctx.plan || "(nothing yet)"}${ctx.current ? `\nThe artist started to write: ${ctx.current}` : ""}` },
  ];
}
/*
 * A WORLD'S LOOK from its own words: the material, light, palette and mood every place inside it carries, never its
 * rooms, objects or layout (that is what made every place the world's corridor, §8cl). The artist reads it and saves it.
 */
export function worldLookMessages(ctx: { world?: string; worldDescription?: string }): ChatMsg[] {
  return [
    {
      role: "system",
      content:
        `${VOICE}\nYou write a WORLD'S LOOK: one line that every place inside the world carries, so they all match. ` +
        "Keep only the surface materials, the light and its colour, the palette, the weather and the mood that the world's " +
        "words already state. Leave out every room, building, street, object and layout, every camera angle or view, and add " +
        "nothing the words do not say. No people. Comma-separated, under 200 characters. " +
        'Example. World words: "abandoned subway, flooded tunnels, rusted trains, green emergency light, low-angle view". ' +
        'Look: {"look": "rust and wet concrete, green emergency light, still black water, damp cold air"}. ' +
        'Return ONLY JSON: {"look": string}.',
    },
    {
      role: "user",
      content: `World: ${ctx.world ?? "(unnamed)"}\nThe world's own words: ${ctx.worldDescription || "(none)"}`,
    },
  ];
}

export function lightingLookMessages(ctx: {
  locationDescription: string;
  label?: string;
  note?: string;
}): ChatMsg[] {
  return [
    {
      role: "system",
      content:
        `${VOICE}\nYou write LIGHTING LOOKS: the place stays identical, ONLY the light changes. ` +
        "Describe light sources, direction, color temperature, falloff, and mood in one comma-separated line under 30 words. " +
        'Example: "warm candlelight and practical lamps, flickering amber pools of light, soft falloff into darkness". ' +
        'Return ONLY JSON: {"name": string, "description": string}. Name: 1-3 words (e.g. "Dusk ember").',
    },
    {
      role: "user",
      content:
        `Location: ${ctx.locationDescription}\n` +
        (ctx.label ? `Light name (keep it): ${ctx.label}\n` : "") +
        (ctx.note ? `Director's note: ${ctx.note}` : "Propose the lighting look."),
    },
  ];
}

/**
 * Optional inspiration for blank style requests. The original 43-probe study
 * compared visible transformations of one photographic scene; photography
 * remaining unchanged was that control, not a ban on an artist choosing it.
 * A supplied name, note or existing treatment takes priority over this pool.
 */
export const STYLE_FORMAT_FAMILIES: readonly string[] = Object.freeze([
  "Cel Animation, Classic 2D, Limited Animation, thick outlines, flat fills, held frames",
  "Gouache Painting, Oil On Board, Watercolour, visible brushwork, paper tooth, pigment bleed",
  "Brush Ink, Woodcut, Risograph, Halftone, screen print misregistration, spot black",
  "Stylised CG, 3D Animated Feature, subsurface skin, toy-like materials, soft key light",
  "Stop Motion, Felt And Clay, armature seams, macro depth of field, practical miniature light",
  "Flat Graphic, Vector Poster, bold shape blocking, limited palette, hard edges, no gradient",
  "Graphic Novel Ink, heavy black spotting, hatching, ben-day dots, painted colour over line",
  "Copperplate Engraving, Stipple, Gold Leaf, dense radial linework, parchment tooth",
  /*
   * THESE THREE REPLACED PROCESS NAMES that measured as doing nothing.
   *
   * `Tintype, Cross-Process, Infrared Film` returned a photograph. So did
   * `Datamosh, VHS Tracking, CRT Phosphor` and `Security Camera, Thermal
   * Imaging`. Naming the physical ARTEFACT instead fixed the first two outright
   * -- see `docs/STYLE_DEMO_REPRODUCTION.md` for the controlled test.
   */
  "Wet Plate Collodion Photograph, Blackened Metal Plate, Silver Emulsion, pour marks",
  "Screen Print, Riso Duotone, Fluorescent Ink, paper tooth, deliberate misregistration",
]);

/**
 * FORMATS THAT KEEP THE PHOTOGRAPH AND DRAW ON TOP OF IT.
 *
 * Found by looking at the owner's original 43 probes, which had been shipped
 * for weeks without anyone judging what they actually did. `Glitch Art,
 * Datamosh, Corrupted Signal` returns a photoreal alley with horizontal colour
 * bars across it. `Hacker Aesthetic, Retro Terminal, Phosphor CRT` returns a
 * photoreal alley with green terminal text over it. Neither changes the medium;
 * both add conventions to the frame.
 *
 * THE LEADING TAG IS WHY, and the owner's phrasing beats the one shipped here
 * on 2026-08-31. `Datamosh, VHS Tracking, CRT Phosphor` -- process first --
 * measured as returning NOTHING. `Glitch Art, Datamosh, Corrupted Signal` --
 * a recognisable visual GENRE first, with drawable conventions -- returns the
 * conventions. A genre the model can picture beats a process it cannot.
 */
export const STYLE_OVERLAY_FORMATS: readonly string[] = Object.freeze([
  "Glitch Art, Datamosh, Corrupted Signal, horizontal colour tearing, block displacement",
  "Hacker Aesthetic, Retro Terminal, Phosphor CRT, green monospace overlay, scanlines",
  "Holographic Interface, Volumetric Display, HUD Elements, glowing panel edges",
  "Surveillance Footage, Security Camera, burned-in timecode, corner label, grain",
]);

/**
 * FORMATS THAT PUT A DEVICE IN THE SHOT, kept separate because they are not
 * treatments and offering them as if they were is a lie about what they do.
 *
 * `Photograph Of A CRT Television` works -- it returns a real photograph of a
 * CRT set, curved glass and bezel and shadow mask. `Photograph Of A Thermal
 * Camera Screen` works too, and returns a hand holding the camera. Both LAND.
 * Neither is a treatment of the producer's scene: the scene ends up on a screen
 * INSIDE the frame, which changes the composition rather than the surface.
 *
 * A producer may want exactly that. They should be told, not surprised.
 */
export const STYLE_DEVICE_FORMATS: readonly string[] = Object.freeze([
  "Off-Screen Photograph, Photograph Of A CRT Television, Shadow Mask, curved glass",
  "Photograph Of A Thermal Camera Screen, Handheld Monitor, Rubber Housing, readout text",
]);

/**
 * Choose optional inspiration, preferring a format the library does not already have.
 *
 * LIVES HERE RATHER THAN IN THE ROUTE, for the reason
 * `lib/projects/style-adoption.ts` records: a route module cannot be imported
 * by the test harness, so a rule written inline there is a rule that cannot be
 * tested -- which on this project is the same as one that does not hold.
 *
 * Falls back to the whole set once every family is represented, because at that
 * point a variation on a known format is the honest next suggestion rather than
 * a refusal.
 */
export function pickStyleFormatFamily(
  avoid: string | undefined,
  roll: () => number = Math.random,
): string {
  const taken = (avoid ?? "").toLowerCase();
  const fresh = STYLE_FORMAT_FAMILIES.filter((entry) => {
    const lead = entry.split(",")[0].trim().toLowerCase();
    return lead.length > 0 && !taken.includes(lead);
  });
  const pool = fresh.length > 0 ? fresh : STYLE_FORMAT_FAMILIES;
  return pool[Math.min(pool.length - 1, Math.floor(roll() * pool.length))];
}

/**
 * Suggestions may explore a sampled family only when the artist supplied no
 * style direction. The earlier 43-probe comparison tested visible changes to
 * one photographic control; it did not make photography an invalid choice for
 * every artist. Names, notes and current fields remain literal user context.
 */
export function styleTagsMessages(ctx: {
  name?: string;
  note?: string;
  current?: string;
  currentStyle?: string;
  /** Names already in the producer's library, so a proposal is not a duplicate. */
  avoid?: string;
  /** Optional inspiration for a blank request, never an artistic requirement. */
  family?: string;
}): ChatMsg[] {
  const directed = [ctx.name, ctx.note, ctx.current, ctx.currentStyle].some(value => value?.trim());
  return [
    {
      role: "system",
      content:
        `${VOICE}\nYou propose STYLE TAGS in two comma-separated lists.\n\n`
        + "TAGS names the image's format and genre. STYLE describes its rendering treatment, palette and light.\n"
        + "The artist's requested style takes precedence over optional inspiration. Preserve their explicit choices and wording; "
        + "refine only what they ask to change. Current tags and treatment remain the starting point unless the artist requests a restyle. "
        + "Photorealistic and cinematic treatments are valid choices, as are painted, graphic, abstract and other treatments. "
        + "Do not substitute a different medium to make a suggestion seem more distinctive.\n\n"
        + "A blank request may explore the optional inspiration. It is an idea, not a required prefix or a constraint. "
        + "Use concrete visual details where they help explain the requested treatment, without inventing texture, objects or decoration "
        + "that the artist did not ask for. Keep a simple style simple.\n\n"
        + "Return actual tags, not category headings. Keep a shot's movement and framing separate from a reusable style. "
        + "Return 3-6 concise items per list, each under 60 characters.\n"
        + 'Return ONLY JSON: {"name": string, "tags": string, "styleTags": string}. '
        + '"name" is 1-3 words for this look.',
    },
    {
      role: "user",
      content:
        (!directed && ctx.family ? `Optional inspiration for this blank request: ${ctx.family}\n` : "")
        + (ctx.avoid ? `Existing style names; choose a distinct name for a new proposal: ${ctx.avoid}\n` : "")
        + (ctx.name ? `Style name: ${ctx.name}\n` : "")
        + (ctx.note ? `The artist's request: ${ctx.note}\n` : "")
        + (ctx.current ? `Current tags: ${ctx.current}\n` : "")
        + (ctx.currentStyle ? `Current treatment: ${ctx.currentStyle}\n` : "")
        + "Propose the two lists for review.",
    },
  ];
}

/**
 * THE WORLDS, one picked per call, for exactly the reason above.
 *
 * Asked cold for a test scene the model returns the reference scene with the
 * nouns swapped -- observed twice in a row on 2026-08-31: "A man in a torn
 * black coat stands on..." then "A woman in a frayed red dress stands on...".
 * One figure, one lamp, wet ground, night, every time.
 */
export const STYLE_SUBJECT_WORLDS: readonly string[] = Object.freeze([
  "a bright interior in full daylight — a workshop, kitchen or laboratory, no night, no rain",
  "a vast natural landscape with a small figure — desert, tundra, canyon, ocean cliff",
  "a crowded public place — market, platform, canteen, procession; many figures at varied depth",
  "an enclosed machine space — engine room, server hall, cockpit, reactor floor",
  "a domestic room, ordinary and lived-in — clutter, soft daylight, one person doing something",
  "somewhere high and open — rooftop, gantry, bridge deck, mountain path, under a big sky",
  "underground or underwater — cave, flooded tunnel, submarine, mine",
  "a ritual or performance — stage, arena, ceremony, sports ground, under artificial light",
  "an agricultural or industrial exterior in weather that is NOT rain — dust, snow, heat haze",
  "a vehicle interior in motion — train carriage, truck cab, transit pod, seen through glass",
]);

/**
 * WHO IS IN IT, rolled like the world for exactly the same reason.
 *
 * Ten worlds were assigned and ten scenes came back, every one of them "a woman
 * in a <garment>". The world axis worked and the FIGURE axis did not exist, so
 * the model defaulted it ten times out of ten -- the same convergence one level
 * down. A style has to survive being asked to render a crowd, a machine, an
 * animal and nobody at all; a library tested only on one adult human standing
 * in shot knows one thing about itself.
 *
 * Deliberately not all human, and deliberately including "no figure": a format
 * that cannot hold an empty room is a fact worth finding out early.
 */
export const STYLE_SUBJECT_FIGURES: readonly string[] = Object.freeze([
  "a child, absorbed in something and not looking at the camera",
  "a very old person, hands and face doing most of the work",
  "a working animal — a dog, a horse, an ox — with its handler out of frame or partly cut",
  "a crowd, no single hero; faces at several depths, some turned away",
  "a machine as the subject — a robot, a rig, an armature; no human in shot",
  "two people mid-exchange, neither centred, caught between actions",
  "NO figure at all — the space itself, with evidence someone just left",
  "a performer in costume, mid-movement, half-obscured by their own equipment",
  "someone in heavy protective gear, face hidden by a mask, visor or helmet",
  "a very large creature or structure with a person small enough to read as scale",
]);

/** A scene suggestion: supplied scene and notes own the composition; blank requests may use inspiration. */
export function styleSubjectMessages(ctx: {
  name?: string;
  tags?: string;
  note?: string;
  current?: string;
  /** Optional inspiration, sampled by the caller for an otherwise blank request. */
  world?: string;
  figure?: string;
}): ChatMsg[] {
  const directed = [ctx.note, ctx.current].some(value => value?.trim());
  const world = ctx.world ?? STYLE_SUBJECT_WORLDS[0];
  const figure = ctx.figure ?? STYLE_SUBJECT_FIGURES[0];
  return [
    {
      role: "system",
      content:
        `${VOICE}\nYou write a TEST SCENE for trying out the artist's visual style.\n\n` +
        "Preserve the current scene except for the changes the artist requests. " +
        "The artist's notes and chosen style take precedence over optional inspiration. " +
        "Do not replace a supplied figure, setting, lighting, pose or lettering just to create variety. " +
        "Empty, abstract, static and moving subjects are all valid; describe the requested picture without inventing mandatory ingredients. " +
        "For a blank request you may use the optional inspiration, adapting it to the selected style.\n" +
        'Return ONLY JSON: {"target": string, "design": string}. ' +
        '"target" describes the composition concisely; "design" describes what is in the frame.',
    },
    {
      role: "user",
      content:
        (!directed ? `Optional inspiration, not an assigned scene: ${world}\nPossible subject: ${figure}\n` : "") +
        (ctx.name ? `Style being tested: ${ctx.name}\n` : "") +
        (ctx.tags ? `Its tags: ${ctx.tags}\n` : "") +
        (ctx.note ? `Artist's note: ${ctx.note}\n` : "") +
        (ctx.current ? `Current scene: ${ctx.current}\n` : "") +
        "Propose the scene.",
    },
  ];
}

export function shotPromptMessages(ctx: {
  genre?: string;
  character?: string;
  location?: string;
  label?: string;
  method?: string;
  current?: string;
  note?: string;
}): ChatMsg[] {
  return [
    {
      role: "system",
      content:
        `${VOICE}\nYou write SHOT prompts for image/video generation: one line, comma-separated, concrete visual language: framing, subject action, light, palette, mood; under 45 words. ` +
        (ctx.method === "lipsync"
          ? "This is a LIP-SYNC shot: the character must face camera, tight or medium framing, mouth clearly visible. "
          : "") +
        'Return ONLY JSON: {"prompt": string, "alternates": [string, string]}.',
    },
    {
      role: "user",
      content:
        [
          ctx.genre && `Video genre: ${ctx.genre}`,
          ctx.character && `Character: ${ctx.character}`,
          ctx.location && `Location: ${ctx.location}`,
          ctx.label && `Shot: ${ctx.label}`,
          ctx.current && `Current prompt (improve on it): ${ctx.current}`,
          ctx.note && `Director's note: ${ctx.note}`,
        ]
          .filter(Boolean)
          .join("\n") || "Propose a striking opening shot.",
    },
  ];
}

/**
 * Full storyboard draft: the server fixes the scene GRID (count, timestamps,
 * energy arc) so durations always fit the target; the brain does pure creative
 * fill and returns JSON the route renders into the parser's markdown dialect.
 */
export function storyboardDraftMessages(ctx: {
  concept: string;
  kind: "music-video" | "visual";
  genre?: string;
  mood?: string;
  colorWorld?: string;
  visualRule?: string;
  character?: string;
  location?: string;
  songInfo?: string;
  targetSeconds: number;
  blocks: { start: string; end: string; energy: string }[];
}): ChatMsg[] {
  const sheet = fieldSheet({
    Kind: ctx.kind === "visual" ? "silent visual piece (no song)" : "music video",
    Genre: ctx.genre,
    Mood: ctx.mood,
    "Color world": ctx.colorWorld,
    "Visual rule": ctx.visualRule,
    Character: ctx.character,
    Location: ctx.location,
    Song: ctx.songInfo,
  });
  const grid = ctx.blocks
    .map((b, i) => `${i + 1}. ${b.start}–${b.end} (${b.energy} energy)`)
    .join("\n");
  return [
    {
      role: "system",
      content:
        `${VOICE}\nYou are drafting a COMPLETE storyboard for a ${ctx.targetSeconds}s piece. ` +
        `The scene grid is FIXED: exactly ${ctx.blocks.length} scenes at the given timestamps; you write the creative content for each. ` +
        "Scene prompts describe the artist's intended picture and motion, including an unchanged frame when requested. " +
        "Honor every field in the brief exactly (mood/color/rule/character/location are LOCKED). " +
        "Preserve deliberate repetition, stillness and loops; do not impose escalation, recurring motifs or a camera move. " +
        "The supplied energy grid is context, subordinate to explicit artist intent. The four colorArc phase labels are reporting fields, not a requirement to change the palette. " +
        'Return ONLY JSON: {"concept": string (1-2 sentences), "visualStyle": string (one line), "motifs": [string] (empty when none are requested), ' +
        '"colorArc": [{"phase": "open"|"build"|"peak"|"resolve", "text": string}] (all 4 phases), ' +
        `"scenes": [{"title": string (2-4 words), "camera": string, "mood": string, "prompt": string}] with EXACTLY ${ctx.blocks.length} scenes, in grid order.`,
    },
    {
      role: "user",
      content: `Brief:\n${sheet}\n\nConcept: ${ctx.concept}\n\nScene grid:\n${grid}`,
    },
  ];
}

/* ------------------------------------------------------------------ */
/* Storyboard board style contracts                                    */
/* ------------------------------------------------------------------ */

/**
 * ONE style contract candidate, from a concept and a direction.
 *
 * THE PROMPT ENFORCES THE LAYER SPLIT, because the model is the thing most
 * likely to break it: asked for a "visual style" it writes colour, and colour
 * in a sketch field is exactly what produced five different media from one
 * style sentence on 2026-08-27. So the three sketch fields are described
 * TONALLY and the colour is given its own field to go to, which is both the
 * honest place for it and the way to keep it out of the other three.
 *
 * ONE candidate per call, deliberately. Measured on this rig 2026-08-27: three
 * concurrent requests to the local llama-server took 11.0s against 8.0s for a
 * single one, because it batches across its four slots. So three separate calls
 * cost roughly one call's latency AND give each candidate its own re-roll, its
 * own failure isolation and its own direction -- where one call returning an
 * array gives none of those and is slower.
 */
/**
 * WHICH THREE OF THE CATALOG THIS CONCEPT ACTUALLY CALLS FOR (#80).
 *
 * The pipeline asks for "three options, each with a MATCHED visual style from a
 * style catalog". Until this existed the contract TEXT was matched to the
 * concept and the look SELECTION was not: the route fell back to a hardcoded
 * trio, so a data-centre piece and a beach piece were offered the same three
 * looks -- one of them a monochrome documentary look, reachable from neither.
 *
 * One cheap call before the three generation calls, which then still fan out.
 * It chooses from the catalog's OWN vocabulary -- each entry's `name`, `energy`
 * and `note` -- rather than from adjectives invented here, so a look added to
 * the catalog becomes selectable the day it is added.
 *
 * IT RETURNS IDS AND NOTHING ELSE. The brain does not write a contract here and
 * does not rank; it picks. Every id is validated against the catalog by the
 * caller and anything unrecognised is dropped, because a 4B model at
 * temperature will invent an id that reads plausibly.
 */
export function storyboardStyleSelectionMessages(ctx: {
  concept: string;
  catalog: readonly { id: string; name: string; energy: string; note: string }[];
  count: number;
}): ChatMsg[] {
  const rules = [
    `Pick up to ${ctx.count} that genuinely suit THIS piece, as a spread rather than ${ctx.count} of the same thing:`,
    "the producer is choosing between them, so near-identical looks return nothing.",
    "One should be the most obvious reading of the concept; the others genuinely",
    "different ways to shoot it.",
    /*
     * NONE IS AN ANSWER (#165, owner 2026-09-14: "none of these styles fit this
     * so the AI director should notice that and recommend generating 3 different
     * styles not saved ones"). A chooser that must return three always returns
     * the nearest three, and saved looks for another piece were offered as a fit.
     */
    'If nothing in the catalog suits the piece, return {"ids": []}: a near miss is not a fit, and the Director then designs new looks for this piece instead.',
    "Choose only from the ids listed. Invent nothing.",
    'Return ONLY JSON: {"ids": [string, ...]}',
  ].join(" ");
  return [
    { role: "system", content: `${VOICE}\nYou are choosing which visual looks suit a piece, from a fixed catalog.\n\n${rules}` },
    {
      role: "user",
      content: [
        `THE PIECE: ${ctx.concept}`,
        "",
        "THE CATALOG:",
        ...ctx.catalog.map((e) => `- ${e.id} (${e.energy}) -- ${e.name}: ${e.note}`),
      ].join("\n"),
    },
  ];
}

/**
 * THREE FRESH CREATIVE DIRECTIONS FROM THE CONVERSATION (#118), each matched
 * to a look from the catalog. The reference system's stage 3: "Option A --
 * Sacred Cosmic Realism ... paired with a Tarkovsky-inspired style". The
 * owner's correction on 2026-09-02: proposing the catalog's own looks as the
 * directions "generated ones we already had". A direction is a way to see
 * THIS piece; the look is the lighting it borrows.
 */
/**
 * SAY WHAT IS THERE. NEVER WHAT IS NOT.
 *
 * Every word the Director writes into a direction, a style contract or a panel
 * ends up composed into a BOUND prompt, and on this stack a negation in a
 * positive prompt is simply the word, present: at cfg 1 there is no negative
 * channel at all, and `templates/ltx25-i2v-two-stage.json` node 1008 was proven
 * DEAD BY RENDER — output pixel-identical filled or empty (MEASURED_REFERENCE
 * §8w, §8ad, §8ar). "no people" put a figure in a clean plate; "no hands"
 * puts hands in the shot.
 *
 * Measured on the Director itself, 2026-09-21: driving one real brief end to
 * end produced SIX bound shot prompts and ALL SIX tripped this repo's own
 * advisories — 18 hits, with "no shadow" reaching four of them from a single
 * `staging` clause, and motion prompts reading "No movement", "not pulse",
 * "No change". Nothing in this file told the brain otherwise; the one existing
 * "never write a negative" line governed hue words alone.
 *
 * STILLNESS is the trap, because it is the commonest intent and the one the
 * model cannot be asked for by subtraction — §8v measured that asking for
 * stillness does not work and that naming the move does. So the rule carries
 * its own vocabulary rather than only a prohibition.
 */
const SAY_WHAT_IS_THERE =
  "SAY WHAT IS THERE, NEVER WHAT IS NOT. A negative is read as the thing itself: "
  + "\"no shadow\" draws a shadow, \"no people\" draws a person, \"no movement\" moves. "
  + "Never write no, not, without, empty of, free of, nor a word like absent or missing. "
  + "Write the positive fact instead: for bare ground say \"clean, unbroken concrete\"; "
  + "for solitude say \"the street runs away deserted\"; for quiet say \"the air hangs "
  + "still\"; for stillness say what the SUBJECT does: \"he stays where he stands\", "
  + "\"the water lies flat\", \"the dust settles\". Never reach for the camera or the framing to say "
  + "it \u2014 the camera is a separate control and naming it here fights that control. "
  + "Never write breathe, breathing or breaths: it renders heavy, distracting breaths. "
  + "If you cannot say it positively, leave it out. ";

export function storyboardDirectionsMessages(ctx: {
  concept: string;
  catalog: readonly { id: string; name: string; energy: string; note: string }[];
}): ChatMsg[] {
  return [
    {
      role: "system",
      content:
        `${VOICE}\nYou are developing THREE creative directions for one music video, from what the artist said.\n\n`
        + "Each direction is a distinct way to SEE this piece: its world, its scale, what carries the "
        + "feeling. The three must genuinely differ -- one the most faithful reading of the artist's "
        + "words, one that pushes scale and contrast, one that goes close and tactile or turns the "
        + "piece into something else entirely. Two that could swap places are one direction.\n\n"
        + "For each, choose the ONE look from the catalog that would light it best, by id. Choose "
        + "only from the ids listed. Invent no ids.\n\n"
        + "RULES:\n"
        + "- title: 2 to 4 words, a name an artist would say out loud.\n"
        + "- premise: one or two sentences, the piece seen this way. Concrete: places, scale, weather, what the light does.\n"
        + "- why: one sentence on what this reading gives the piece that the others do not.\n"
        + "- Keep camera language, proper nouns and lettering out of frame entirely.\n"
        + `- ${SAY_WHAT_IS_THERE}\n\n`
        + 'Return ONLY JSON: {"directions":[{"title": string, "premise": string, "why": string, "catalogId": string}]} with EXACTLY 3 directions.',
    },
    {
      role: "user",
      content: [
        `THE PIECE, in the artist's words: ${ctx.concept}`,
        "",
        "THE CATALOG OF LOOKS:",
        ...ctx.catalog.map((e) => `- ${e.id} (${e.energy}) -- ${e.name}: ${e.note}`),
      ].join("\n"),
    },
  ];
}

export function storyboardStyleContractMessages(ctx: {
  concept: string;
  /** A one-line steer, so N candidates differ by design rather than by luck. */
  direction: string;
}): ChatMsg[] {
  return [
    {
      role: "system",
      content:
        `${VOICE}\nYou are proposing ONE visual direction for a music video, as a style contract.\n\n`
        + "The artist's explicit choices take precedence over the proposed direction. Preserve their chosen medium, "
        + "spatial design, palette and exclusions. Keep colours attached to the things the artist assigns them to; "
        + "do not turn material colours into lighting or impose a monochrome drawing treatment.\n\n"
        + "world describes the place or abstract space; staging describes the intended composition; light describes its lighting; "
        + "filmLook describes the rendering treatment and overall palette. Describe each only as far as the artist's request "
        + "and this proposed direction support it. Flat space, plain surfaces, multiple lights and monochrome or photographic "
        + "looks are valid choices.\n\n"
        + "Do not invent lettering, objects, camera motion or decoration. Preserve them when explicitly requested. "
        + "Each panel can carry its own action and camera move; this proposal defines the shared visual direction.\n"
        + "- Each field is one phrase or short sentence, under 200 characters.\n"
        /* THE AMPLIFIER: these four fields are board-level, so one negative here
           composes into EVERY shot the board builds. Measured 2026-09-21: a single
           `staging` clause reading "with no shadow" reached four of six prompts. */
        + `- ${SAY_WHAT_IS_THERE}\n\n`
        + 'Return ONLY JSON: {"title": string (2-4 words), "world": string, '
        + '"staging": string, "light": string, "filmLook": string}',
    },
    {
      role: "user",
      content: `Concept: ${ctx.concept}\n\nTake this direction: ${ctx.direction}`,
    },
  ];
}

/**
 * The directions N candidates are generated along.
 *
 * Fixed rather than model-chosen, so three candidates are reliably DIFFERENT
 * from one another instead of three restatements of the safest reading. Each
 * names an axis of visual language, never a genre or a mood word.
 */
/**
 * A WORLD CONCEPT, DESIGNED (#118). The owner's correction, 2026-09-02: the
 * Director's job at this step is CREATIVE THINKING -- take in everything
 * about the piece and the artist's words and come up with a design concept
 * worth looking at -- and the output is a concept in four blocks, the shape
 * the image lane composes: Tags, Target, Design, Style. The owner's own
 * example is the exemplar below. Three calls, three angles, three worlds.
 *
 * It is NOT a style-library operation: nothing here names a library entry
 * or a format family. A concept chooses its own medium because the concept
 * asks for it.
 */
const WORLD_DESIGN_AUTHORITY =
  "The artist's spatial design and chosen treatment are the authority. Preserve explicit composition, orientation, colour, "
  + "materials, emptiness and exclusions. Abstract, flat and empty worlds are valid, alongside realistic or densely layered worlds. "
  + "Do not add a horizon, scenery, figures, texture or decoration just to make the proposal look finished. "
  + "The supplied angle may explore unspecified choices; it cannot contradict the artist's request. ";

export function worldConceptMessages(ctx: {
  words: string;
  piece: {
    name: string;
    songTitle?: string;
    genre?: string;
    mood?: string;
    brief?: string;
    castPolicy?: string;
    targetSeconds?: number | null;
  };
  /** One of STORYBOARD_STYLE_DIRECTIONS: the angle this concept takes. */
  angle: string;
  /** The treatment card as `treatmentCardContext(card, "outline")` renders it (#130 step 1): its palette with roles IS the palette. */
  card?: string;
}): ChatMsg[] {
  const pieceLines = [
    `Name: ${ctx.piece.name}`,
    ctx.piece.songTitle ? `Song: ${ctx.piece.songTitle}${ctx.piece.genre ? ` (${ctx.piece.genre})` : ""}` : "",
    ctx.piece.mood ? `Mood: ${ctx.piece.mood}` : "",
    ctx.piece.castPolicy === "none" ? "Who is in it: nobody appears; the world is the subject."
      : ctx.piece.castPolicy === "ensemble" ? "Who is in it: two people, seen together."
        : ctx.piece.castPolicy === "single" ? "Who is in it: one person, carried through the piece." : "",
    ctx.piece.targetSeconds ? `Runs: about ${Math.round(ctx.piece.targetSeconds / 60)} minutes.` : "",
    /*
     * THE BRIEF STAYS OUT, measured 2026-09-02: given even 400 characters of
     * the piece's story as "context only", the local brain painted the story
     * (a cyan point in a void) and not the world the artist asked for (a city
     * designed by AI and robots), twice in a row. The words are the world;
     * the piece lends its mood and who is in it, nothing more.
     */
  ].filter(Boolean);
  return [
    {
      role: "system",
      content:
        `${VOICE}\nYou are the ART DIRECTOR of one music video. The artist has told you, in their own words, the world they want. `
        + "DESIGN THAT WORLD: their words are the subject, and the concept must be recognisably the thing they asked for. The piece "
        + "-- its song, mood, who is in it -- is context that colours the design; it is never the subject in its place. Take it all in "
        + "and design one visual concept so striking that they stop scrolling. Think first; then commit.\n\n"
        + WORLD_DESIGN_AUTHORITY
        + "THINKING: briefly explain how this design follows the artist's words and which open choices you propose. "
        + "Then return FOUR BLOCKS:\n"
        + "- tags: short phrases for the chosen format and content.\n"
        + "- target: the things or forms the artist wants in the frame. An empty or abstract world need not acquire physical objects.\n"
        + "- design: describe that world in present tense, preserving the artist's defining details.\n"
        + "- style: the requested rendering treatment, orientation, light and palette. Retain plain surfaces or flat space when chosen.\n"
        + "- title: a short name for this world.\n\n"
        + "Do not invent lettering, logos, brands or camera moves. Retain explicit artist requests rather than treating a "
        + "subject or medium as forbidden. If nobody appears, the world is the subject and no person is in frame.\n\n"
        + 'Return ONLY JSON: {"thinking": string, "title": string, "tags": [string], "target": [string], "design": string, "style": [string]}',
    },
    {
      role: "user",
      content: [
        `THE ARTIST'S WORDS: ${ctx.words}`,
        "",
        "THE PIECE:",
        ...pieceLines.map((line) => `  ${line}`),
        "",
        ...(ctx.card
          ? [ctx.card, "", "The card's palette with roles IS this piece's palette: read the world's colours out of it, and name what each is for in the style block, rather than inventing a second palette.", ""]
          : []),
        `YOUR ANGLE for this concept: ${ctx.angle}`,
        "TITLE this world in two to five words of its own, for what it IS; the piece's name is not a title, and three worlds must not share one.",
      ].join("\n"),
    },
  ];
}

export const STORYBOARD_STYLE_DIRECTIONS: readonly string[] = Object.freeze([
  "the most faithful, restrained reading of the concept. Architecture and weather carry it; hold everything still.",
  "push the contrast and the scale. Hard single-source light, deep shadow, bold silhouettes, the subject small against something large.",
  "get close and tactile. Surfaces, texture and material detail fill the frame; shallow depth, intimate framing.",
]);

/**
 * THE OUTLINE PASS: what each scene IS, before any panel is written.
 *
 * ADDED after the first real generation returned scene 1 as "dawn breathes on
 * steel" and scene 4 as "dawn persists" -- near-duplicates, because scenes were
 * fanned out independently and each one, knowing only the concept, converged on
 * the same strongest image.
 *
 * That was the cost of the parallel design, and this is the fix rather than a
 * retreat from it: ONE cheap call establishes what each scene is for, then the
 * per-scene calls still run concurrently, each carrying the whole outline. The
 * fan-out keeps its speed and its failure isolation; the scenes stop repeating.
 *
 * It is also the step the producer asked for by name -- "a very manageable
 * outline and story with how many shots within how many scenes" -- and it is
 * reviewable on its own, before a single panel exists.
 */
/**
 * THE TREATMENT CARD (2026-09-02): the treatment read back as a logline, four
 * key frames, the emotional arc by movement and the palette with roles. One
 * call, parsed by `parseTreatmentCard`, which refuses a thin answer.
 *
 * The palette is asked WITH the locked look in front of it so the card's
 * colours are the look's and not a second palette; the frames are asked as
 * pictures, in the same terms the panel writer uses (what is in the frame,
 * the light, the materials), so a frame can become a panel without being
 * rewritten.
 */
export function treatmentCardMessages(ctx: {
  words: string;
  piece: {
    name: string;
    songTitle?: string;
    genre?: string;
    mood?: string;
    castPolicy?: string;
    targetSeconds?: number | null;
  };
  /** The locked look's world sentence, or empty when no look is locked yet. */
  look: string;
}): ChatMsg[] {
  const seconds = ctx.piece.targetSeconds ?? null;
  return [
    {
      role: "system",
      content:
        `${VOICE}\nYou are reading a treatment back to the artist as ONE CARD before a single scene is written.\n\n`
        + "THE CARD HAS FOUR PARTS, and every part is concrete:\n"
        + "1. LOGLINE: say what the piece is, using the treatment's own intent. "
        + "Static, looping and abstract treatments are valid; do not invent a dramatic change.\n"
        + "2. FOUR KEY FRAMES: four reference pictures spanning the piece, each with a TITLE and a PICTURE. "
        + "A deliberately unchanging treatment can repeat a picture. Describe what is in the frame at the level of detail the artist supplied. "
        + "Preserve explicitly authored colours, lettering, lighting and construction. "
        + "Do not invent anatomy, wardrobe, scenery or lighting to fill a word quota.\n"
        + "3. THE EMOTIONAL ARC: the treatment's movements in order, "
        + (seconds ? `timed across ${Math.round(seconds)} seconds, ` : "")
        + "each as MOVEMENT (2-6 words), EMOTION (what the viewer feels, as a physical cue: a held breath, "
        + "a loosening) and SECONDS (where it starts in the song, as a NUMBER OF SECONDS taken from the treatment's own timings, "
        + "1:08 being 68; never invented; the first movement starts at 0"
        + (seconds ? `; every start is before the file ends at ${Math.round(seconds)} seconds` : "")
        + "; null only when the treatment gives no time). "
        + "Use the treatment's own movement names when it has them.\n"
        + "4. THE PALETTE WITH ROLES: 1-6 colours as six-digit hex, each with the subject, surface, space or light it belongs to. "
        + "A single-colour treatment is valid; do not add colours for variety. "
        + (ctx.look ? "The look below is locked: its palette IS the palette, so read the colours out of it rather than inventing a second one.\n" : "")
        + "\nAlso return THINKING: two or three sentences on the reading you chose and what you left out.\n\n"
        + `${SAY_WHAT_IS_THERE}\n\n`
        + 'Return ONLY JSON: {"logline": string, "frames": [{"title": string, "picture": string}] (EXACTLY 4), '
        + '"arc": [{"movement": string, "emotion": string, "seconds": number | null}], '
        + '"palette": [{"hex": string, "role": string}], "thinking": string}',
    },
    {
      role: "user",
      content:
        `Piece: ${ctx.piece.name}${ctx.piece.songTitle ? ` -- "${ctx.piece.songTitle}"` : ""}`
        + `${ctx.piece.genre ? ` | ${ctx.piece.genre}` : ""}${ctx.piece.mood ? ` | ${ctx.piece.mood}` : ""}`
        + `${seconds ? ` | ${Math.round(seconds)} seconds` : ""}`
        + `${ctx.piece.castPolicy === "none" ? " | nobody appears" : ctx.piece.castPolicy ? ` | cast: ${ctx.piece.castPolicy}` : ""}\n\n`
        + (ctx.look ? `The locked look: ${ctx.look}\n\n` : "")
        + `The treatment:\n${ctx.words}`,
    },
  ];
}

/**
 * THE DP PASS (2026-09-02): one scene, read by the director of photography,
 * who may change the MOTION line and the CAMERA of a panel and nothing else.
 * Parsed by `parseDpPass`, which refuses a motion outside the word window or
 * carrying a camera word, and an unknown camera id.
 */
/**
 * THE REVISER, first job (#128 step 4, 2026-09-04): one panel's picture words
 * rewritten so they name no hue, everything else kept.
 *
 * Why a role and not a rule in the writer's brief: the brief already says NO
 * COLOUR WORDS, twice, and a real board on 2026-09-04 came back with a hue in
 * five of five panels anyway, copied off the treatment's own colour names. A
 * 4B writer holding a 6,000-character treatment does not hold a rule against
 * it. A second, narrow call with ONE panel and the hues named does, and what
 * it returns is verified by code (`storyboardHueWordsIn`), never trusted.
 *
 * Measured why it matters: on the pencil medium, hue words out of the text was
 * the largest single step from a neon poster to the owner's sheets' hand
 * (_00010_ to _00011_).
 */
/**
 * THE NEGATION RETAKE (2026-09-21). One field, rewritten to say what IS there.
 *
 * The sibling of `hueRevisionMessages`, and it exists because the same thing
 * happened: the brief forbids the fault, the 4B writer commits it anyway, and
 * §8bb measured that adding the rule to all seven prompts only took the Director
 * from 18 advisory hits to 12 across six bound prompts — still every shot.
 *
 * The retake is per FIELD rather than per panel, because `motion` and the
 * picture words go to different lanes and have very different lengths, and
 * because the motion field was the worse offender ("No movement", "not pulse",
 * "No change") on the lane that actually runs at cfg 1.
 *
 * Its answer is verified by `storyboardNegationWordsIn`, the same finder that
 * raised the note — never trusted.
 */
export function negationRevisionMessages(ctx: {
  beat: string;
  /** "picture words" or "motion", in the words the producer sees. */
  field: string;
  text: string;
  negations: readonly string[];
  maxChars: number;
}): ChatMsg[] {
  return [
    {
      role: "system",
      content:
        `${VOICE}\nYou are retaking ONE field of one storyboard panel, because it says what is NOT there.\n\n`
        + `The ${ctx.field} currently contain: ${ctx.negations.join(", ")}.\n\n`
        + "REWRITE THEM SO THEY STATE ONLY WHAT IS PRESENT. This text is bound into a render, and on "
        + "this model a negative is read as the thing itself: \"no shadow\" draws a shadow, \"no people\" "
        + "draws a person, \"no movement\" moves. Keep everything else exactly: the subjects, where they "
        + "sit, the depth, the light, the action, the order, the length within a fifth.\n\n"
        + "Turn each absence into the positive fact that replaces it. Bare ground is \"clean, unbroken "
        + "concrete\". An empty street is \"the street runs away deserted\". Silence is \"the air hangs "
        + "still\". Stillness is what the SUBJECT does \u2014 \"he stays where he stands\", \"the "
        + "water lies flat\" \u2014 never the camera or the framing, which are a separate control. A dark "
        + "sky is \"a deep unbroken black\". If an absence cannot be stated positively, drop it: a thing "
        + "unmentioned is far safer than a thing negated.\n\n"
        + "Never write no, not, without, never, neither, nor, lacking, devoid, free of, empty of, absent "
        + "or missing. No camera words. Do not comment; return the rewritten text only.\n\n"
        + `Return ONLY JSON: {"text": string (at most ${ctx.maxChars} characters)}.`,
    },
    {
      role: "user",
      content: `Panel: ${ctx.beat}\n\nIts ${ctx.field}:\n${ctx.text}`,
    },
  ];
}

export function hueRevisionMessages(ctx: {
  beat: string;
  sketchPrompt: string;
  /** The hue words found, so the reviser is told exactly what to take out. */
  hues: readonly string[];
  maxChars: number;
}): ChatMsg[] {
  return [
    {
      role: "system",
      content:
        `${VOICE}\nYou are the reviser in a writers' room. One storyboard panel's picture words `
        + "name colours, and this board's sketches are drawn without colour: the colour lives "
        + "in the film's look and reaches the finished still, never the sketch.\n\n"
        + "REWRITE THE PICTURE WORDS SO THEY NAME NO COLOUR. Keep everything else exactly: "
        + "the subjects, where they sit, the near, middle and far depth, the single light "
        + "source, the action, the shot's content and its order. Say brightness, tone and "
        + "contrast instead of a hue: bright, pale, dim, dark, glowing, warm, cold, silvered "
        + "light, a deep void. Never write a colour name, a metal (gold, silver, copper), "
        + "or a word like neon, pastel or saturated. Never write a negative (\"no colour\", "
        + "\"not blue\"); say what IS there. No camera words. Same length, within a fifth.\n\n"
        + `Return ONLY JSON: {"sketchPrompt": string (at most ${ctx.maxChars} characters)}.`,
    },
    {
      role: "user",
      content:
        `Panel: ${ctx.beat}\n`
        + `Colour words to take out: ${ctx.hues.join(", ")}\n\n`
        + `Picture words:\n${ctx.sketchPrompt}`,
    },
  ];
}

export function dpPassMessages(ctx: {
  sceneNumber: number;
  sceneCount: number;
  sceneSetting: string;
  look: string;
  panels: readonly {
    index: number;
    beat: string;
    sketchPrompt: string;
    motion: string;
    camera: string;
    /** How many red arrows the panel already carries, so the DP knows what stands. */
    arrows?: number;
    shotSize: string;
    holdSeconds: number | null;
  }[];
  cameraMoveIds: readonly string[];
  castNames: readonly string[];
  /** The treatment card as the panel writer reads it, when the board has one. */
  card?: string;
}): ChatMsg[] {
  return [
    {
      role: "system",
      content:
        `${VOICE}\nYou are the DIRECTOR OF PHOTOGRAPHY reading scene ${ctx.sceneNumber} of ${ctx.sceneCount} of a music-video storyboard before it is drawn.\n\n`
        + "YOU MAY CHANGE THREE THINGS PER PANEL AND NOTHING ELSE: the MOTION line, the CAMERA move, and WHAT THE CAMERA ENDS ON. "
        + "The picture words are the writer's and the artist's; never rewrite them, never comment on them.\n\n"
        + "Preserve intentional stillness and repeated camera moves, the artist's chosen pacing, and any explicit motion. "
        + "Propose a change only where it serves that intent; movement variety is not a requirement.\n\n"
        + "THE MOTION LINE describes what changes during the hold, or the intended stillness. For movement, a SEQUENCE of verbs "
        + "with a beginning and end can make timing clear. Keep the artist's colour and subject details. "
        + "NO camera words in the motion field: the camera field carries camera movement.\n\n"
        + "THE CAMERA serves the intended beat. Choose from the exact ids below and nothing else.\n"
        + `Exact ids: ${ctx.cameraMoveIds.join(", ")}.\n\n`
        + "WHAT THE CAMERA ENDS ON (`cameraDestination`), and this is the one place your knowledge of the scene is irreplaceable. "
        + "A move that takes the frame OFF the subject \u2014 a tilt, a track, a drift \u2014 needs to know what it lands on, and the "
        + "move list is generic: it has one sentence for every location and cannot name THIS room. You can. Write ONE SHORT NOUN "
        + "PHRASE naming something that is actually in this scene, as the scene text describes it: \"the concrete ceiling and the "
        + "lamps burning above\", \"the pillars and the chain-link fence beyond them\".\n"
        + "NEVER write a RELATION instead of a thing. \"what stands above the opening frame\", \"what lies beyond the edge\", "
        + "\"where he was looking\" are all refused, and for a measured reason: asked to end on \"what stands above\", the model "
        + "cut a hole in the ceiling and DREW A MAN STANDING IN IT, twice. It does not skip a relation, it renders one. "
        + "Never name the camera, the frame or the shot; never name a reflection or a silhouette. "
        + "Leave it \"\" for a push-in or a pull-back, which end on the subject and need nothing.\n\n"
        + (ctx.castNames.length ? `Characters that may be named, and only these: ${ctx.castNames.join(", ")}.\n\n` : "")
        + "THE RED ARROWS: for each panel, 0 to 3 arrows showing where the SUBJECT or an OBJECT moves during the hold, "
        + "as start and end points in the panel's own frame (x 0 at the left edge to 1 at the right, y 0 at the top to 1 at "
        + "the bottom), each with a note of two to five words naming what moves (a hand rises, the ribbon uncoils). "
        + "Blue is the camera and comes from the camera field; red is what moves IN the frame. None when nothing in "
        + "frame moves.\n\n"
        + 'Return ONLY JSON: {"panels":[{"index": number, "motion": string, "camera": string, "cameraDestination": string, '
        + '"arrows": [{"fromX": number, "fromY": number, "toX": number, "toY": number, "note": string}], "note": string}]} '
        + `with EXACTLY ${ctx.panels.length} entries, in order. When a panel is right, return its motion, camera and destination `
        + 'unchanged and note "". When you change one, the note says why in under fifteen words.',
    },
    {
      role: "user",
      content:
        (ctx.look ? `The world: ${ctx.look}\n\n` : "")
        + (ctx.sceneSetting ? `This scene: ${ctx.sceneSetting}\n\n` : "")
        + (ctx.card ? `${ctx.card}\n\n` : "")
        + `Scene ${ctx.sceneNumber}, ${ctx.panels.length} panels:\n`
        + ctx.panels.map((panel) =>
          `${panel.index}. ${panel.beat} | ${panel.holdSeconds === null ? "hold unset" : `${panel.holdSeconds}s`} | ${panel.shotSize} | camera ${panel.camera}\n`
          + `   picture: ${panel.sketchPrompt}\n`
          + `   motion: ${panel.motion || "(none)"}`
          + (panel.arrows ? ` | red arrows: ${panel.arrows}` : "")).join("\n"),
    },
  ];
}

/**
 * THE CASTING ROOM (#130): the people the piece names and the places it
 * needs, proposed under the LOCKED look. Parsed by `parseCastingProposal`,
 * which bounds people by the cast policy, drops library names, and refuses
 * malformed or empty required fields. Concise designs remain valid.
 */
// Both casting roles follow the same subject authority. Earlier instructions
// generalised one wisp's failed proof into mandatory sex/build, core, tail and
// glyph language for every person and creature. Those are artist decisions.
const CASTING_SUBJECT_AUTHORITY =
  "Preserve the artist's explicit description verbatim, including identity, anatomy, materials, colours and exclusions. "
  + "An unspecified feature stays unspecified; do not infer anatomy, gender, clothing, decoration or a visual style from a name or pronoun. "
  + "A human, creature, machine or abstract subject uses its own described construction. "
  + "The locked look supplies the treatment, without replacing that construction. "
  + "If the artist asks for new design ideas, label them as proposals in THINKING; keep their existing explicit details intact. ";

/**
 * THE BIBLE'S READER (#166): one section of the artist's manifest, indexed in
 * the artist's own words. Every quote is checked against the section by
 * `parseProjectBibleDigest`, so a paraphrase is dropped, never kept.
 */
export function projectBibleReadMessages(ctx: {
  piece: { name: string; songTitle?: string; genre?: string };
  section: { index: number; total: number; path: readonly string[]; text: string; tableColumns: readonly string[] | null; tableRows: number };
}): ChatMsg[] {
  const table = ctx.section.tableRows > 0
    ? `This section holds a table of ${ctx.section.tableRows} rows${ctx.section.tableColumns ? ` (columns: ${ctx.section.tableColumns.join(", ")})` : ""}. Its rows are kept verbatim separately, so do NOT list each row's time as timing; do index any character, place, rule or look the cells state.\n`
    : "";
  return [
    {
      role: "system",
      content:
        `${VOICE}\nYou are the READER of the writers' room. You read ONE section of the artist's production manifest and index what it STATES, so every later step can cite it.\n\n`
        + "QUOTE EXACTLY. Every quote is the artist's words copied character for character from this section: never paraphrase inside a quote, never join words from different places, never add what the section does not say. A quote that is not in the section is thrown away.\n"
        + "INDEX: characters (the name as written; the form ONLY when the quote itself names it, such as wisp or human, else null; the quote that describes or places them), "
        + "places (a location where action happens, such as a city, an archive or an ocean, never an event or a beat; the name and the quote), "
        + "rules (a standing instruction for the whole piece, such as what must always or never happen, never a story event; quoted), look (colour, light, medium, texture, palette, quoted), "
        + "timing (runtime, durations and timecodes, with a short label and the time), music (key, tempo, arrangement, sound, quoted). "
        + "Leave a list empty when the section says nothing of it.\n"
        + "SUMMARY: one or two plain sentences on what this section is for in the piece.\n\n"
        + 'Return ONLY JSON: {"summary": string, "characters":[{"name": string, "form": string|null, "quote": string}], "places":[{"name": string, "quote": string}], '
        + '"rules":[{"quote": string}], "look":[{"quote": string}], "timing":[{"label": string, "time": string|null, "quote": string}], "music":[{"quote": string}]}',
    },
    {
      role: "user",
      content:
        `THE PIECE: ${ctx.piece.name}${ctx.piece.songTitle ? `, song "${ctx.piece.songTitle}"` : ""}${ctx.piece.genre ? `, ${ctx.piece.genre}` : ""}.\n`
        + `SECTION ${ctx.section.index} of ${ctx.section.total}: ${ctx.section.path.join(" > ")}\n`
        + table
        + `---\n${ctx.section.text.trim()}\n---`,
    },
  ];
}

/**
 * DIRECTION A / B / C, STEP ONE (#167): three structures for the piece from
 * the Project Bible, before any option is designed. Three options that tell
 * the piece the same way are one option, so the call is asked for the ways of
 * telling first; `parseDirectionStructures` refuses repeated structures.
 */
export function directionStructuresMessages(ctx: {
  piece: { name: string; songTitle?: string; genre?: string; targetSeconds?: number | null; castPolicy?: string };
  bible: string;
  note: string;
}): ChatMsg[] {
  return [
    {
      role: "system",
      content:
        `${VOICE}\nYou are proposing THREE DIRECTIONS for one piece, before anything is designed or drawn. The artist will choose one, and everything is made inside it.\n\n`
        + "A direction is a way of TELLING the piece over its length. The three must differ in STRUCTURE, for example an episodic discovery arc, two stories converging in parallel, or a pure visual montage without story; choose the three that fit THIS material, not those examples.\n"
        + "Every direction obeys every rule the Bible quotes and uses the characters the Bible names. Never add a character, never contradict a quote, never change what the artist fixed.\n"
        + "For each: TITLE (a few words), LOGLINE (one sentence: what the piece is, in this telling), STRUCTURE NAME (2-5 words) and MEANING (one sentence on how it unfolds over time).\n"
        + "Also THINKING: two or three sentences on why these three and what separates them.\n\n"
        + `${SAY_WHAT_IS_THERE}\n\n`
        + 'Return ONLY JSON: {"directions":[{"title": string, "logline": string, "structure": {"name": string, "meaning": string}}] (EXACTLY 3), "thinking": string}',
    },
    {
      role: "user",
      content:
        `THE PIECE: ${ctx.piece.name}${ctx.piece.songTitle ? `, song "${ctx.piece.songTitle}"` : ""}${ctx.piece.genre ? `, ${ctx.piece.genre}` : ""}`
        + `${ctx.piece.targetSeconds ? `, ${Math.round(ctx.piece.targetSeconds)} seconds` : ", length not set"}.\n`
        + (ctx.note ? `THE ARTIST'S NOTE FOR THIS SET: ${ctx.note}\n` : "")
        + `\n${ctx.bible}`,
    },
  ];
}

/**
 * DIRECTION A / B / C, STEP TWO (#167): one structure expanded into a whole
 * option, the parts of the owner's option cards: the cast in the forms this
 * direction uses, the world as a look contract, a palette with roles, an
 * emotion arc timed to the piece, and four key frames as pictures.
 */
export function directionOptionMessages(ctx: {
  piece: { name: string; songTitle?: string; genre?: string; targetSeconds?: number | null; castPolicy?: string };
  bible: string;
  note: string;
  direction: { letter: string; title: string; logline: string; structure: { name: string; meaning: string } };
  others: readonly { letter: string; title: string; structure: { name: string } }[];
}): ChatMsg[] {
  const seconds = ctx.piece.targetSeconds ?? null;
  return [
    {
      role: "system",
      content:
        `${VOICE}\nYou are designing DIRECTION ${ctx.direction.letter} of three for one piece, as a whole option the artist can choose. It must stay distinct from the other two.\n\n`
        + "Obey every rule the Bible quotes. Use only characters the Bible names, and only forms the Bible gives them. Where the Bible fixes a colour, a medium, a light or a construction, use it as written.\n"
        + "THE OPTION HAS FIVE PARTS:\n"
        + "1. CAST: the Bible's characters this direction uses, each with the FORM it uses (null when the Bible gives none).\n"
        + "2. WORLD, the look this direction would lock: WORLD (the place and its materials, scale and space), STAGING (how figures sit in frame), LIGHT (where light comes from), FILM LOOK (the medium, colour grade, texture and lens of a still picture; no frame rates, no motion), TAGS (4-8 short style words, comma separated).\n"
        + "3. PALETTE: 3-6 colours as six-digit hex, each with the ROLE it plays (a character, a surface, the light, a climax). Use the Bible's colours when it names them.\n"
        + "4. EMOTION ARC: the movements in order, each MOVEMENT (2-6 words), EMOTION (what the viewer feels), SECONDS where it starts"
        + (seconds ? `, within ${Math.round(seconds)} seconds` : "")
        + " (take times from the Bible when it gives them, null when nothing fixes one), INTENSITY from 0 to 10 (how strongly it is felt; the peak is the highest) and COLOUR (the palette hex that carries this movement).\n"
        + "5. FOUR KEY FRAMES spanning the piece in this telling, each a TITLE, a SUBJECT (what the frame is of, 3-10 words) and a PICTURE written as a brief for a key-art painter: "
        + "what the subject is made of and how large it is in the frame; what is near it, in the middle distance and far away; where the light comes from and what it touches; the atmosphere; the colours by name. "
        + "Never a character's name in SUBJECT or PICTURE: describe each being by its form and material, the way the Bible describes it. No camera jargon, no text in frame.\n"
        + "Also THINKING: two or three sentences on what makes this direction itself.\n\n"
        + `${SAY_WHAT_IS_THERE}\n\n`
        + 'Return ONLY JSON: {"cast":[{"name": string, "form": string|null}], "world": {"world": string, "staging": string, "light": string, "filmLook": string, "tags": string}, '
        + '"palette":[{"hex": string, "role": string}], "arc":[{"movement": string, "emotion": string, "seconds": number|null, "intensity": number, "colour": string}], "frames":[{"title": string, "subject": string, "picture": string}] (EXACTLY 4), "thinking": string}',
    },
    {
      role: "user",
      content:
        `THE PIECE: ${ctx.piece.name}${ctx.piece.songTitle ? `, song "${ctx.piece.songTitle}"` : ""}${ctx.piece.genre ? `, ${ctx.piece.genre}` : ""}`
        + `${seconds ? `, ${Math.round(seconds)} seconds` : ", length not set"}.\n`
        + `DIRECTION ${ctx.direction.letter}: ${ctx.direction.title}. ${ctx.direction.logline}\nSTRUCTURE: ${ctx.direction.structure.name}: ${ctx.direction.structure.meaning}\n`
        + `THE OTHER TWO, to stay distinct from: ${ctx.others.map((o) => `${o.letter} ${o.title} (${o.structure.name})`).join("; ")}.\n`
        + (ctx.note ? `THE ARTIST'S NOTE: ${ctx.note}\n` : "")
        + `\n${ctx.bible}`,
    },
  ];
}

export function castingProposalMessages(ctx: {
  words: string;
  card: string;
  piece: { name: string; songTitle?: string; genre?: string; mood?: string; castPolicy?: string; targetSeconds?: number | null };
  castLimit: number;
  look: string;
  existingCharacters: readonly string[];
  existingLocations: readonly string[];
  /**
   * DESIGNED INSIDE THE CHOSEN DIRECTION (#169). When the Bible is read and a
   * direction chosen, `words` is the Bible's brief and this names the
   * direction's cast forms and palette; each card then also carries a SUBJECT
   * and a full-length picture.
   */
  direction?: string;
}): ChatMsg[] {
  const people = ctx.castLimit === 0
    ? "NOBODY APPEARS in this piece: propose NO people at all -- \"people\" is an empty list. Do not invent a substitute figure."
    : `Propose AT MOST ${ctx.castLimit} ${ctx.castLimit === 1 ? "person" : "people"}: the ${ctx.castLimit === 1 ? "one the piece is about" : "two the piece holds together"}. Use the treatment's own name when it gives one.`;
  return [
    {
      role: "system",
      content:
        `${VOICE}\nYou are CASTING and LOCATION-SCOUTING a music video before its storyboard is written. The look is LOCKED; every card is designed inside it.\n\n`
        + `PEOPLE. ${people}\n`
        + CASTING_SUBJECT_AUTHORITY
        + "For each subject: NAME; ROLE (one sentence about their place in the piece); DESCRIPTION (the artist's description, "
        + "with proposed details only where requested). For a human, age, build, hair, clothing, distinguishing features may be useful "
        + "when the artist specifies them; they are not a checklist for other subjects. PICTURE describes a proof that shows the "
        + "subject's defining features in the chosen look, using the artist's requested pose and framing when given. Keep it concise; "
        + "a simple design needs no invented detail to reach a word count.\n\n"
        + `PLACES. Propose 1-${4} places the piece needs, in the order the piece reaches them. For each: NAME; ROLE (one sentence: `
        + "which movements happen here); DESCRIPTION (preserve the artist's spatial design, materials, light and level of detail); "
        + "PICTURE (show that place in the chosen look, empty of people). Flat space, empty space and dense depth are all legitimate "
        + "when the piece calls for them. Do not add scenery or motifs simply to fill the frame.\n\n"
        + (ctx.existingCharacters.length ? `The library already holds these people; do not propose them again, the piece casts them: ${ctx.existingCharacters.join(", ")}.\n` : "")
        + (ctx.existingLocations.length ? `The library already holds these places; do not propose them again: ${ctx.existingLocations.join(", ")}.\n` : "")
        + (ctx.direction ? CASTING_DIRECTION_CARD_RULES : "")
        + "\nAlso return THINKING: two or three sentences on who and where you chose and what you left out.\n\n"
        + (ctx.direction
          ? 'Return ONLY JSON: {"people":[{"name": string, "role": string, "subject": string, "description": string, "picture": string}], '
            + '"places":[{"name": string, "role": string, "subject": string, "description": string, "picture": string}], "thinking": string}'
          : 'Return ONLY JSON: {"people":[{"name": string, "role": string, "description": string, "picture": string}], '
            + '"places":[{"name": string, "role": string, "description": string, "picture": string}], "thinking": string}'),
    },
    {
      role: "user",
      content:
        `Piece: ${ctx.piece.name}${ctx.piece.songTitle ? ` -- "${ctx.piece.songTitle}"` : ""}`
        + `${ctx.piece.genre ? ` | ${ctx.piece.genre}` : ""}${ctx.piece.mood ? ` | ${ctx.piece.mood}` : ""}\n\n`
        + (ctx.look ? `The locked look: ${ctx.look}\n\n` : "")
        + (ctx.direction ? `${ctx.direction}\n\n` : "")
        + (ctx.card ? `${ctx.card}\n\n` : "")
        + (ctx.direction ? `The manifest, as the Director read it:\n${ctx.words}` : `The treatment:\n${ctx.words}`),
    },
  ];
}

/*
 * THE CARD'S WORDS WHEN A DIRECTION IS CHOSEN (#169). The picture of a person
 * is the whole subject, because the pick becomes the record every later view
 * is turned from; a place is its establishing view. The name is never in the
 * subject or the picture: the picture model draws a name as lettering.
 */
const CASTING_DIRECTION_CARD_RULES =
  "\nTHE CHOSEN DIRECTION is given: design every card inside its world and palette, and cast each person in the form the direction gives them. "
  + "Keep what the manifest says about each subject.\n"
  + "SUBJECT: a short phrase saying what the picture is of, in the manifest's own terms, WITHOUT the name (\"a masculine wisp of cyan light\", \"an endless grid of light\").\n"
  + "PICTURE, for a person: one full-length view of the whole subject from the top to its lowest point, nothing cut off, alone on a plain ground in the direction's look. "
  + "For a place: its establishing view, empty of people. Never write a name in SUBJECT or PICTURE; write what the subject is.\n";

/**
 * ONE CARD, IN CONVERSATION (#169): the artist says what a character or place
 * should be, and the Director rewrites that card's words and says what changed.
 * The artist's words decide the design; the manifest's are kept where the
 * artist did not change them, and a departure from the manifest is said aloud.
 */
export function castingCardTalkMessages(ctx: {
  card: { kind: "character" | "place"; name: string; role: string; form: string | null; subject: string; description: string; picture: string; bibleQuote: string | null };
  look: string;
  direction: string;
  conversation: readonly { from: "artist" | "director"; text: string }[];
  message: string;
}): ChatMsg[] {
  const person = ctx.card.kind === "character";
  return [
    {
      role: "system",
      content:
        `${VOICE}\nYou are the Director DESIGNING ONE ${person ? "CHARACTER" : "PLACE"} with the artist for a music video, inside the chosen direction. `
        + "The artist tells you what it should be, in any terms: human, cartoon, animal, creature, machine, abstract light, anything. Their words decide the design.\n\n"
        + "Rewrite the card so it says what the artist asked for, and keep everything the artist did not change: the manifest's wording, the direction's palette and world. "
        + "If the artist's words depart from what the manifest says, do it and say so plainly in REPLY.\n"
        + CASTING_SUBJECT_AUTHORITY
        + "REPLY: one to three sentences to the artist saying what you changed, and one short question if something they did not say would change the picture.\n"
        + "SUBJECT: what the picture is of, a short phrase WITHOUT the name.\n"
        + "DESCRIPTION: the design itself, the way the artist and the manifest describe it" + (person ? " (construction, anatomy or form, materials, colours)" : " (materials, scale, light)") + ".\n"
        + (person
          ? "PICTURE: one full-length view of the whole subject from the top to its lowest point, nothing cut off, alone on a plain ground in the direction's look. "
          : "PICTURE: the place's establishing view, empty of people, in the direction's look. ")
        + "Never write a name in SUBJECT or PICTURE.\n\n"
        + 'Return ONLY JSON: {"reply": string, "role": string, "subject": string, "description": string, "picture": string}',
    },
    {
      role: "user",
      content:
        (ctx.look ? `The locked look: ${ctx.look}\n\n` : "")
        + (ctx.direction ? `${ctx.direction}\n\n` : "")
        + `THE CARD: ${JSON.stringify({ kind: ctx.card.kind, name: ctx.card.name, role: ctx.card.role, ...(ctx.card.form ? { form: ctx.card.form } : {}), subject: ctx.card.subject, description: ctx.card.description, picture: ctx.card.picture })}\n\n`
        + (ctx.card.bibleQuote ? `What the manifest says: "${ctx.card.bibleQuote}"\n\n` : "")
        + (ctx.conversation.length > 0 ? `The talk so far:\n${ctx.conversation.map((turn) => `${turn.from === "artist" ? "ARTIST" : "DIRECTOR"}: ${turn.text}`).join("\n")}\n\n` : "")
        + `THE ARTIST NOW: ${ctx.message}`,
    },
  ];
}

/**
 * A LIBRARY RECORD IN THE CHOSEN WORLD (#169): the piece casts a character or
 * place the artist already made. The Director says whether it belongs in the
 * chosen direction's world; keeping it or designing a new one is the artist's.
 */
export function castingFitMessages(ctx: {
  record: { kind: "character" | "place"; name: string; description: string };
  bibleQuote: string | null;
  look: string;
  direction: string;
}): ChatMsg[] {
  return [
    {
      role: "system",
      content:
        `${VOICE}\nThe piece casts a ${ctx.record.kind === "character" ? "character" : "place"} the artist already made. Read its record against the chosen direction and what the manifest says. `
        + "In FIT, one or two sentences to the artist: does it belong in this world as it is, and if not, what differs (form, palette, finish). Do not decide for them.\n\n"
        + 'Return ONLY JSON: {"fit": string}',
    },
    {
      role: "user",
      content:
        (ctx.look ? `The locked look: ${ctx.look}\n\n` : "")
        + (ctx.direction ? `${ctx.direction}\n\n` : "")
        + (ctx.bibleQuote ? `What the manifest says: "${ctx.bibleQuote}"\n\n` : "")
        + `THE LIBRARY RECORD: ${ctx.record.name}: ${ctx.record.description || "(no description)"}`,
    },
  ];
}

export function storyboardOutlineMessages(ctx: {
  concept: string;
  sceneCount: number;
  /** The treatment card as `treatmentCardContext(card, "outline")` renders it, when the board has one. */
  card?: string;
}): ChatMsg[] {
  return [
    {
      role: "system",
      content:
        `${VOICE}\nYou are outlining a music video as ${ctx.sceneCount} scenes.\n\n`
        + "Each scene gets a TITLE and one line saying what it is FOR: a change, a held state or a repeated moment. "
        + "Not a shot list; the shots come later.\n\n"
        + "Preserve deliberate repetition, stillness and loops. Change location, time, scale or intensity only when the artist's intent calls for it.\n\n"
        + (ctx.card
          ? "A TREATMENT CARD IS GIVEN. The scenes follow its emotional arc IN ORDER: when the "
            + "arc has as many movements as there are scenes, each scene is one movement; when it "
            + "has more, group neighbouring movements; when fewer, split the longest. Each of the "
            + "four key frames is owned by exactly one scene, and that scene's intent names it.\n\n"
          : "Follow the concept's own progression; do not invent a rise, peak or resolution.\n\n")
        + 'Return ONLY JSON: {"scenes":[{"title": string (2-5 words), "intent": string (one sentence)}]} '
        + `with EXACTLY ${ctx.sceneCount} scenes, in order.`,
    },
    { role: "user", content: `Concept: ${ctx.concept}` + (ctx.card ? `\n\n${ctx.card}` : "") },
  ];
}

/**
 * ONE SCENE of panels, from a concept and the board's own style contract.
 *
 * PER SCENE, not per board, for the reason the style-candidate route is per
 * candidate: the local llama-server batches across its four slots, so N scenes
 * requested concurrently cost roughly one scene's latency. It also means a
 * scene that comes back unparseable costs that scene and not the board.
 *
 * The panel fields separate pictured content, camera, shot size and motion.
 * They are not a house style: earlier advice about one graphite board's light,
 * identity framing and decorative density became requirements for every piece.
 * Keep the artist's explicit choices, including colour, flat space, sparse
 * detail, distant subjects and repeated static shots. The selected render
 * Recipe owns technical translation; this planning prompt proposes content.
 */
export function storyboardPanelsMessages(ctx: {
  concept: string;
  /** The board's shared language, so panels describe subject rather than style. */
  sharedStyle: string;
  sceneNumber: number;
  sceneCount: number;
  panelCount: number;
  /** The whole outline, so scenes stop converging on the same strongest image. */
  outline: readonly { title: string; intent: string }[];
  /** Library characters that may be named, or empty for a board with no cast. */
  castNames: readonly string[];
  /** The exact move ids a panel may carry. Anything else is coerced to static. */
  cameraMoveIds: readonly string[];
  /** The shot-size vocabulary, so the prompt cannot offer an id the parser drops. */
  shotSizeIds: readonly string[];
  minHoldSeconds: number;
  maxHoldSeconds: number;
  /** The treatment card as `treatmentCardContext(card, "panels")` renders it, when the board has one. */
  card?: string;
  /** The official places (#130), name and description each, when the casting room has made any. */
  places?: string;
}): ChatMsg[] {
  const cast = ctx.castNames.length
    ? `Characters you may name, and ONLY these: ${ctx.castNames.join(", ")}. `
      + "Name the subjects that actually appear, at the scale and frequency the artist intends. "
      + "Distant named subjects are allowed; their identity may not be visually judgeable at that scale. "
      + "Do not replace a named distant subject with a different figure or force the cast into extra panels."
    : "There are NO characters. Follow the artist's choice of abstract forms, places, objects or other uncast content. Do not invent a person.";

  return [
    {
      role: "system",
      content:
        `${VOICE}\nYou are writing scene ${ctx.sceneNumber} of ${ctx.sceneCount} for a music video `
        + `storyboard, as ${ctx.panelCount} panels.\n\n`
        + "EACH PANEL IS ONE STILL FRAME. Describe the pictured content in present tense.\n\n"
        + "The artist's explicit composition, detail, light and motion choices take precedence over general advice. "
        + "Keep their subject construction, palette, spatial design and requested exclusions. Preserve the chosen look; "
        + "a sparse, flat or abstract picture does not need invented depth, decoration, texture or a physical setting. "
        + "Use the amount of detail the artist's treatment needs. Multiple light sources and intentionally empty areas are valid.\n\n"
        + "Put camera movement in the separate camera field and framing in shotSize. Keep pictured content in sketchPrompt "
        + "and changes over time in motion. Positive descriptions can help communicate a picture, but do not erase an explicit "
        + "exclusion or replace the artist's design with a different one. Do not invent text, logos or captions; retain them when "
        + "they are part of the artist's request.\n\n"
        + `${cast}\n\n`
        + "CAMERA. Choose a move that serves the artist's intended beat. Static and repeated camera choices are valid. "
        + "Movement variety is an option, not a quota.\n"
        + `Use the exact id, from: ${ctx.cameraMoveIds.join(", ")}.\n\n`
        + "HOLD. Choose the duration that serves the scene and the artist's timing. "
        + `The hard range is ${ctx.minHoldSeconds} to ${ctx.maxHoldSeconds} seconds.\n\n`
        + "SHOT SIZE. Choose the intended amount of the subject or place in frame; a wide view is available with or without cast. "
        + "Closer framing can make a face easier to read when that is the artist's aim.\n"
        + `Use the exact id, from: ${ctx.shotSizeIds.join(", ")}.\n\n`
        + "MOTION. Describe the requested changes during the hold, with a beginning and end when movement is intended. "
        + "Stillness is also a valid choice — WRITE IT POSITIVELY. This field is bound into a lane whose "
        + "negative channel is proven dead, so \"no movement\" and \"nothing moves\" ask for movement. Say what "
        + "holds instead: \"he stays where he stands\", \"the dust settles and stays down\", "
        + "\"the air hangs still over the water\". Do NOT say it with the camera or the framing \u2014 the "
        + "move is a separate field and words like \"the framing holds\" fight it.\n\n"
        + `${SAY_WHAT_IS_THERE}\n\n`
        + 'Return ONLY JSON: {"panels":[{"beat": string (2-5 words), '
        + '"sketchPrompt": string (40-80 words), "motion": string (8-30 words), '
        + '"camera": string, "shotSize": string, '
        + '"holdSeconds": number}]} '
        + `with EXACTLY ${ctx.panelCount} panels, in order.`,
    },
    {
      role: "user",
      content:
        `Concept: ${ctx.concept}\n\n`
        + (ctx.sharedStyle ? `The board's shared look, already applied to every panel — do NOT repeat it: ${ctx.sharedStyle}\n\n` : "")
        + (ctx.card
          ? `${ctx.card}\n\nWhen this scene owns one of the key frames, its first or strongest panel IS that frame, in the frame's own words. The arc's emotion for this scene's movement is what the motion lines carry, as physical cues.\n\n`
          : "")
        + (ctx.places ? `${ctx.places}\n\n` : "")
        + (ctx.outline.length
          ? "The whole piece, so this scene does not repeat another:\n"
            + ctx.outline.map((scene, index) =>
              `  ${index + 1}. ${scene.title} — ${scene.intent}`).join("\n")
            + "\n\n"
          : "")
        + `Write scene ${ctx.sceneNumber} of ${ctx.sceneCount}`
        + (ctx.outline[ctx.sceneNumber - 1]
          ? `: ${ctx.outline[ctx.sceneNumber - 1].title}. ${ctx.outline[ctx.sceneNumber - 1].intent}`
          : "."),
    },
  ];
}

/* ------------------------------------------------------------------ */
/* Brainstorm chat ("talk it out")                                     */
/* ------------------------------------------------------------------ */

export const SUGGESTION_MARKER = "SUGGESTION:";

export function brainstormMessages(ctx: {
  topic: "character" | "location";
  fields: Record<string, string | undefined>;
  current?: string;
  history: ChatMsg[];
}): ChatMsg[] {
  const noun = ctx.topic === "character" ? "character" : "location";
  return [
    {
      role: "system",
      content:
        `${VOICE}\nThe user is talking out a ${noun} idea. Respond concisely to what they ask, distinguishing proposed changes from their agreed choices. ` +
        "Preserve agreed wording and details; do not compress them to a word quota. " +
        `Then end with a single line starting exactly "${SUGGESTION_MARKER} " followed by the ${noun} description with only the requested changes applied. ` +
        `Respect these locked fields exactly:\n${fieldSheet(ctx.fields) || "(none set)"}` +
        (ctx.current ? `\nCurrent description: ${ctx.current}` : ""),
    },
    ...ctx.history.slice(-10),
  ];
}

/** Pull the reply text + the trailing SUGGESTION line apart. */
export function splitSuggestion(text: string): { reply: string; suggestion: string | null } {
  const cleaned = text.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  const m = cleaned.match(new RegExp(`${SUGGESTION_MARKER}\\s*(.+)`, "i"));
  if (!m) return { reply: cleaned, suggestion: null };
  const reply = cleaned.slice(0, m.index).trim();
  return { reply: reply || "Here's where I'd land it:", suggestion: m[1].trim() };
}

/* ------------------------------------------------------------------ */
/* Director chat                                                       */
/* ------------------------------------------------------------------ */

/** Compact, token-bounded snapshot of the whole project for the brain. */
/*
 * WHAT THE COCKPIT CAN ACTUALLY DO, in the brain's own context.
 *
 * Added 2026-08-30 after asking the live Director "what motion engines and clip
 * lanes can this project render on?" and getting "cannot be determined" -- while
 * every one of these constants sat in the tree. The pack described the PROJECT
 * and never the APP, so the only honest answer available to a model that is
 * told to ground every claim in its pack was that it did not know.
 *
 * Derived, never transcribed. Every line reads the same constant the render path
 * reads, so a lane that is de-offered or a budget that moves cannot leave a
 * stale sentence here -- which is the failure mode this file would otherwise
 * have, and the one AGENTS.md 8a describes.
 */
function capabilityLines(): string[] {
  const budget = (id: string) => {
    const spec = LTX_RENDER_BUDGETS[id as keyof typeof LTX_RENDER_BUDGETS];
    return spec ? `${id} (${spec.example}, ${spec.targetPixels.toLocaleString()}px)` : id;
  };
  return [
    "WHAT THIS APP CAN RENDER (derived from the code, not remembered):",
    `- clip lanes offered: ${LTX_OFFERED_PACKAGE_IDS.join(", ")}; an unpinned shot uses ${resolveLtxPackageId({})}`,
    `- render budgets offered: ${LTX_OFFERED_RENDER_BUDGET_IDS.map(budget).join(", ")}; default ${LTX_DEFAULT_RENDER_BUDGET_ID}`,
    "- keyframe lanes: a plain z-image Workflow Package, or the conditioned Qwen lane for a shot carrying cast (the only recipe family that declares a character)",
    `- take length: ${LTX25_MEASURED_SAFE_SECONDS}s is the longest measured on this rig; past ${LTX25_UNMEASURED_WARN_SECONDS}s is unmeasured rather than known to fail`,
    "- one character per shot, or two under an ensemble cast policy",
    "- there is ONE clip engine. WAN motion, WAN S2V lip-sync, LoRA training, pose transfer, effects and inpainting are DELETED, not paused: they have no template and no weights, and a stored shot pinned to one is refused rather than rendered as something else. Never suggest them.",
  ];
}

/*
 * A short stable handle for a character id.
 *
 * A COUNT is not enough and the real data proves it: one board's shots read
 * "cast 1", "cast 1", "cast 1" while the third was a DIFFERENT character. The
 * brain cannot notice a cast change it cannot see. Ids are uuids and spending
 * 36 characters each on a 9000-character budget is not worth it, so the tail is
 * used -- enough to tell two cast members apart, which is the whole question.
 * The NAMES are already visible in the keyframe prompts.
 */
const handle = (id: string): string => `~${id.slice(-6)}`;

/** One line per panel, so the board is answerable rather than merely mentioned. */
function boardLines(project: Project): string[] {
  const board = project.storyboardBoard;
  if (!board) return [];
  const lines = [
    `STORYBOARD "${board.title}": ${board.panels.length} panel(s)${board.approvedAt ? ", approved" : ", not approved"}`,
  ];
  const contract = board.styleContract;
  if (contract)
    lines.push(
      `  style contract - world: ${contract.world}; staging: ${contract.staging}; light: ${contract.light}` +
        (contract.filmLook ? `; film look (keyframes only): ${contract.filmLook}` : ""),
    );
  for (const panel of [...board.panels].sort((a, b) => a.order - b.order)) {
    /*
     * Cast is per SCENE on a board and a panel can only opt OUT of it -- so an
     * empty `sceneCast` means the board RECORDS no cast, which is not the same
     * as a decision that the shot has none. The first version printed "no cast"
     * on every panel of a real board whose built shots all carry cast, because
     * that project assigned cast on the Shots afterwards. A pack that
     * contradicts itself is worse than one that stays quiet, so the cast note
     * appears only when the board actually has something to say.
     */
    const sceneCast = storyboardSceneCast(board, panel.sceneNumber);
    const cast = panel.castExcluded
      ? " | cast excluded"
      : sceneCast.length
        ? ` | cast ${sceneCast.map(handle).join(", ")}`
        : "";
    lines.push(
      `  p${panel.order} scene ${panel.sceneNumber} | ${panel.shotSize ?? "size unset"} | camera ${panel.camera}${cast}` +
        `${panel.art ? " | sketched" : " | not sketched"} | ${(panel.beat || "(no beat)").slice(0, 80)}`,
    );
  }
  return lines;
}

/** The lane a shot will actually take, named so it can be discussed. */
function shotLane(project: Project, shot: Shot): string {
  // A stored lipsync pin is REFUSED, not a lane. Saying "lipsync" here invited
  // the brain to discuss it as a live choice, which is how a deleted engine gets
  // recommended back to a producer.
  if (shot.method === "lipsync") return "REFUSED (stored lip-sync pin, lane deleted)";
  if (resolveMotionEngine(shot.motionEngine, shot.durationSeconds) !== "ltx")
    return "REFUSED (stored WAN pin, lane deleted)";
  return shot.ltxPackageId
    ?? `${resolveLtxPackageId({ projectPackageId: project.ltxPackageId })} (unpinned)`;
}

/** Characters of context the pack may spend. The brain reads ~16.6 tok/s. */
const PACK_BUDGET = 9000;

export function buildProjectPack(project: Project): string {
  const target = projectTargetDurationSeconds(project);
  const head: string[] = [
    `PROJECT "${project.name}": ${project.kind === "visual" ? "silent visual piece" : "music video"}, ${project.aspect} @ ${project.fps}fps` +
      (target ? `, target ${Math.round(target)}s` : ""),
  ];
  // A `SONG:` line stood here, summarising the analysed track's duration, BPM
  // and section count for the brain. The project song lane was deleted on
  // 2026-08-18, so there is nothing to summarise.
  //
  // `genre` was on the line above until 2026-08-30 and is gone for the same
  // reason in a weaker form: AGENTS.md section 9 traced it, with mood and
  // colorWorld, to no live render. Telling the brain a project HAS a genre
  // invites advice about changing it, and changing it changes nothing.
  /* Cast has one owner (#58): the descriptors frozen for the shots' cast. */
  const castDescriptions = Object.values(project.castDescriptors ?? {})
    .map((descriptor) => descriptor.description?.trim())
    .filter((text): text is string => Boolean(text));
  if (castDescriptions.length) head.push(`CAST: ${castDescriptions.join(" | ")}`);
  // No project location since #57 — a place is prompt words on the Shot.
  if (project.finalCut) {
    head.push(
      `FINAL CUT: exported (${project.finalCut.clipCount} clips${project.finalCutApproved ? ", APPROVED" : ", draft"})`,
    );
  }
  head.push(...boardLines(project));
  head.push("SHOTS:");
  const lines: string[] = [];
  for (const s of [...project.shots].sort((x, y) => x.index - y.index)) {
    const range =
      s.audioStart != null && s.audioEnd != null
        ? ` ${s.audioStart.toFixed(0)}-${s.audioEnd.toFixed(0)}s`
        : "";
    const cast = shotCastCharacterIds(s);
    lines.push(
      `#${s.index} "${s.label}"${s.sceneNumber != null ? ` scene ${s.sceneNumber}` : ""} | ${shotLane(project, s)} | ${s.status}/${s.stage ?? "-"} | ${s.durationSeconds}s${range}` +
        `${cast.length ? ` | cast ${cast.map(handle).join(", ")}` : ""}`,
    );
    lines.push(`   keyframe prompt: ${(s.prompt || "(none)").slice(0, 110)}`);
    // The clip text is a SEPARATE field and the two say different things -- the
    // keyframe keeps character names, the motion prompt must not (LTX 2.5
    // generates joint audio, so a name in the clip text gets SUNG). Showing only
    // `prompt` made every answer about motion actually about the keyframe.
    if (s.motionPrompt) lines.push(`   clip prompt: ${s.motionPrompt.slice(0, 110)}`);
  }
  /*
   * TRUNCATE THE SHOT LIST, NEVER THE CAPABILITIES.
   *
   * The old cap sliced the joined string at a fixed length. With the capability
   * block appended last that would have deleted it on any project long enough to
   * hit the cap -- so the grounding vanished exactly when the pack was densest,
   * and the brain would have gone back to answering "cannot be determined" with
   * no sign anything had changed. Caught by the existing runaway-pack test, over
   * 300 shots, before this shipped.
   *
   * So the head and the capability block are always kept whole, and only shots
   * are dropped -- counted out loud, because a silently short list reads as a
   * complete one.
   */
  const capabilities = capabilityLines();
  const reserved = ["", ...capabilities].join("\n").length + 64;
  const kept: string[] = [];
  let used = head.join("\n").length;
  let dropped = 0;
  for (const line of lines) {
    if (used + line.length + 1 > PACK_BUDGET - reserved) {
      dropped += 1;
      continue;
    }
    used += line.length + 1;
    kept.push(line);
  }
  if (dropped)
    kept.push(`…(${dropped} more shot line(s) omitted; ask about a shot by number to see it)`);
  return [...head, ...kept, "", ...capabilities].join("\n");
}

/**
 * THE HEADER CHAT'S RULES, as its builder emits them (review of d1104688): the instruction text of `directorMessages`, and
 * the only text a copied run counts from when its answer is read. The capability menu and the project pack that follow it
 * (the artist's prompts and cast descriptions among them) are facts.
 */
export function directorChatInstructions(): string {
  return `${VOICE}\nYou are in the project's Director Chat. Below is the live project state. Ground every answer in it, referencing shots as #N by name. ` +
        /*
         * NO COMMANDS TO TYPE (#154). This used to say renders and edits run
         * when a shot is tagged with a command, and listed `@Shot N redo`,
         * `re-render keyframe`, `re-render clip` and a prompt-note append as
         * commands to suggest. Nothing executes any of them: the chat is
         * advisor-only, so the brain was teaching the artist to type words
         * that change nothing.
         */
        "You are ADVISORY here: typed messages change nothing and start no render. The artist makes every change with the app's own controls, so never suggest a command to type. " +
        "Answer pacing/coverage/look questions concretely (name shots, name what to look at). 2-6 sentences unless asked for a rundown.\n\n" +
        // HARD RULE: only real levers. The 4B model will otherwise invent knobs
        // ("face-anchors: true") that don't exist — see the Director guardrail.
        "NEVER invent a setting, flag, or config key (no `face-anchors: true`, no `eye-orientation: strict`; no such knobs exist). " +
        "For quality/identity/look complaints, recommend only from these REAL actions:\n";
}

export function directorMessages(
  pack: string,
  history: ChatMsg[],
  text: string,
): ChatMsg[] {
  return [
    {
      role: "system",
      content: directorChatInstructions() + capabilityVocabularyText() + "\n\n" + pack,
    },
    ...history.slice(-8),
    { role: "user", content: text },
  ];
}

/**
 * THE CRITIC OF THE CASTING ROOM (#128 step 4, 2026-09-03). The owner's
 * verdict on the first proof of a being of light was that it was nothing like
 * the sample sheet, and the card behind it was the reason: one shot from the
 * brain, a body described by what it lacked. A second role now reads every
 * card the way the picture model will and returns the proposal revised, with
 * its own critique first, so the artist can follow what changed and why.
 * Same JSON shape as the proposal; the same parser reads it.
 */
export function castingCritiqueMessages(ctx: {
  proposal: { people: readonly unknown[]; places: readonly unknown[]; thinking: string };
  castLimit: number;
  look: string;
  card: string;
  /** The treatment's own words, cut for the room, so the critic can hold each card to them. */
  words: string;
  /** The chosen direction, when the cards are designed inside one (#169). */
  direction?: string;
}): ChatMsg[] {
  const people = ctx.castLimit === 0
    ? "NOBODY APPEARS in this piece: \"people\" stays an empty list."
    : `AT MOST ${ctx.castLimit} ${ctx.castLimit === 1 ? "person" : "people"}; do not add anyone the designer did not propose.`;
  return [
    {
      role: "system",
      content:
        `${VOICE}\nYou are the CRITIC of the casting room. A designer has proposed the people and the places for one music video under a LOCKED look. `
        + "Read every card against the artist's words and locked look. Then return the "
        + "proposal REVISED, every card rewritten where it falls short and kept where it is right, in the same JSON shape.\n\n"
        + "THINKING comes first: four to six sentences of your own critique, card by card, saying what was weak, what you changed and why, "
        + "so the artist can follow your reasoning.\n\n"
        + `PEOPLE. ${people}\n`
        + CASTING_SUBJECT_AUTHORITY
        + "For each subject check that the description keeps their own defining features and that the picture shows those features "
        + "in the chosen look and requested pose or framing. Correct a contradiction with the artist's words; do not fill an "
        + "intentional omission or expand a simple design to meet a word count. The role explains their place in the piece.\n\n"
        + "PLACES. For each place check: it names NO person (a place is the place alone; a figure in its words puts a figure in its proof); "
        + "its materials, scale, light and level of detail agree with the artist's spatial design, including flat or empty space when "
        + "requested. The picture shows that place empty of people; the role names which movement of the arc happens here; two places that are "
        + "the same space become one. Keep 1 to 4.\n\n"
        + "KEEP the names as the treatment gives them, the count, and the look's palette. Never shorten a card that is already right.\n\n"
        + (ctx.direction ? CASTING_DIRECTION_CARD_RULES : "")
        + (ctx.direction
          ? 'Return ONLY JSON: {"thinking": string, "people":[{"name": string, "role": string, "subject": string, "description": string, "picture": string}], '
            + '"places":[{"name": string, "role": string, "subject": string, "description": string, "picture": string}]}'
          : 'Return ONLY JSON: {"thinking": string, "people":[{"name": string, "role": string, "description": string, "picture": string}], '
            + '"places":[{"name": string, "role": string, "description": string, "picture": string}]}'),
    },
    {
      role: "user",
      content:
        (ctx.look ? `The locked look: ${ctx.look}\n\n` : "")
        + (ctx.direction ? `${ctx.direction}\n\n` : "")
        + (ctx.card ? `${ctx.card}\n\n` : "")
        + (ctx.direction ? `The manifest, as the Director read it:\n${ctx.words}\n\n` : `The treatment:\n${ctx.words}\n\n`)
        + `THE DESIGNER'S PROPOSAL (their thinking: ${ctx.proposal.thinking || "none given"}):\n`
        + JSON.stringify({ people: ctx.proposal.people, places: ctx.proposal.places }),
    },
  ];
}

/**
 * THE CRITIC OF THE ART DEPARTMENT (#128 step 4, 2026-09-03): one world,
 * read against the artist's words and the image lane's four blocks, returned
 * revised with the critique first. Same shape as the designer's answer.
 */
export function worldConceptCritiqueMessages(ctx: {
  concept: { title: string; tags: readonly string[]; target: readonly string[]; design: string; style: readonly string[]; thinking: string; angle: string };
  words: string;
  castPolicy?: string;
  card?: string;
}): ChatMsg[] {
  const staging = ctx.castPolicy === "none" ? "nobody appears: no person in frame, the world is the subject"
    : ctx.castPolicy === "ensemble" ? "two people at most, appearing as the artist requests"
      : ctx.castPolicy === "single" ? "ONE figure at most, appearing as the artist requests" : "as the piece stages it";
  return [
    {
      role: "system",
      content:
        `${VOICE}\nYou are the CRITIC of the art department. A designer has proposed one world for a music video from the artist's own words. `
        + "Read it the way the image lane will: four blocks, drawn literally. Return the concept REVISED in the same JSON shape, "
        + "rewritten where it falls short and kept where it is right.\n\n"
        + "THINKING comes first: three to five sentences on what the draft got right, what was generic or off the artist's words, "
        + "and what you changed and why.\n\n"
        + WORLD_DESIGN_AUTHORITY
        + "CHECK the four blocks against the request: the design describes that world, the target lists its intended content, "
        + "and the style carries the chosen treatment and colours (from the card's palette when one is given, each colour with "
        + "what it is for). Correct contradictions; do not expand a sparse design into a detailed one or impose a physical setting "
        + "on abstraction. Keep the artist's explicit wording and distinguish proposed additions in THINKING. "
        + `STAGING: ${staging}. `
        + "Do not invent lettering, logos, brands or camera moves; retain them when explicitly requested. "
        + "Use a short title for what this world is.\n\n"
        + 'Return ONLY JSON: {"thinking": string, "title": string, "tags": [string], "target": [string], "design": string, "style": [string]}',
    },
    {
      role: "user",
      content: [
        `THE ARTIST'S WORDS: ${ctx.words}`,
        "",
        ...(ctx.card ? [ctx.card, ""] : []),
        `THE DESIGNER'S DRAFT, angle "${ctx.concept.angle}" (their thinking: ${ctx.concept.thinking || "none given"}):`,
        JSON.stringify({ title: ctx.concept.title, tags: ctx.concept.tags, target: ctx.concept.target, design: ctx.concept.design, style: ctx.concept.style }),
      ].join("\n"),
    },
  ];
}
