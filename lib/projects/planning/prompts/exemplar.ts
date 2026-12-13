import type { ExemplarPole } from "./common";

/**
 * THE SYNTHETIC EXEMPLARS: TWO example answers per Director pass, each written
 * for a FICTIONAL song (ARTIST_DIRECTOR_DESIGN §4.6: "a synthetic example
 * written for a fictional song"; the owner's bible is never read by product
 * code), shown to every pass as OPPOSITE POLES (`exemplarPolesBlock`).
 *
 * POLE 1, THE QUIET VIGIL. "Orchard Weather" does not exist. It is a made-up
 * 92 BPM song in E minor lifting to G major -- a cello, a brushed kit, a
 * whispered male voice -- about a keeper sitting out a hailstorm in a
 * cliff-top glasshouse of lemon trees.
 *
 * POLE 2, THE SPECTACLE (the wow lab's verdict, 2026-09-25). "Floodglass" does
 * not exist either: a made-up 128 BPM track in F minor lifting to A-flat
 * major -- a four-on-the-floor kick, low hits, a deep sub, a chopped female
 * vocal and a brass stab -- about a glassblower working on in a brick foundry
 * the sea has flooded to the knee. At every peak the world's matter changes
 * state, each change reaching farther out: its set pieces are each an opening
 * and ONE change, spread over four places at three scales -- the sea wall,
 * the hall, the furnace mouth, the harbour -- with its biggest event on the
 * whole sea, never only at the furnace (review of ae0fb4d7: an example that
 * put 83% of its song in one room taught the one-room default). Its light is
 * an ARC (a dull red glow, orange across the water, orange deep inside a glass
 * sea, blue morning on the key change), and its lanes are mixed. Its song,
 * places and object are unlike any real board on this install -- no clay, no
 * wheel, no city -- so a piece that copies it copies nothing of another piece.
 *
 * Why two: the vigil was the only film any pass ever saw, and Love Has a
 * Shape copied its restraint -- one light in every frame, a peak where nothing
 * breaks, an imageryForbidden entry verbatim (the wow lab). One example is a
 * house style; two opposite ones are a range the song chooses from.
 *
 * Each example is a VALID answer to its pass's schema (the tests parse every
 * one), so it shows the format and the depth exactly. Both are leak sources:
 * an answer that repeats five of their content words in a row is refused
 * (`leak-check.ts`), because an example that leaks becomes every piece's
 * house style.
 */

export const EXEMPLAR_SONG_TITLE = "Orchard Weather";

export const EXEMPLAR_SONG_NOTES = {
  version: 1,
  sectionMoods: [
    { sectionIndex: 0, mood: "held breath before weather: one bowed note, a hiss on glass", evidence: "cello alone, no drums, lowest energy" },
    { sectionIndex: 1, mood: "patient work in close quarters", evidence: "the brushed kit enters; the lyric counts blossoms" },
    { sectionIndex: 2, mood: "the storm arrives and nothing breaks", evidence: "the sub enters at peak energy" },
    { sectionIndex: 3, mood: "clearing, and the tune lifting upward", evidence: "drums leave; the tag marks the lift to G major" },
  ],
  imageryQuotes: [
    { quote: "I count the blossoms twice", source: "lyrics" },
    { quote: "hail like thrown rice on the roof panes", source: "treatment" },
  ],
  voiceRoles: [
    { voice: "whispered male lead", role: "the keeper, talking to the trees rather than to anyone listening" },
    { voice: "cello", role: "the weather itself, arriving and leaving" },
  ],
  harmonicTurns: [{ where: "section 3, the last chorus", turn: "E minor lifts to G major and stays there" }],
  /* Meanings, never picture bans: the storm itself stays available to the picture. */
  pieceIsNot: ["a story about loss", "a warning about the weather", "a nostalgic advertisement for country life"],
  contradictions: [{ about: "length", artistWords: "a six-minute slow build", measured: "the file is 3:48 long" }],
} as const;

const EXEMPLAR_KEY_FRAME_WORDS = [
  "The aisle of potted lemon trees at night, iron ribs curving overhead, the stove's open door a small square of orange at the far end, hail bouncing white on the panes.",
  "The keeper in three-quarter view at the left third of the frame, his eyes on the stove's open door, lemon leaves lit orange between him and the coals.",
  "A single lemon fills the entire frame from edge to edge at very close range, its skin pitted and lit amber from one side.",
  "Dawn over the cliff path, the glasshouse a pale lantern behind the gorse, the grey sea flattening to silver under a clearing sky.",
];

export const EXEMPLAR_PITCH = {
  letter: "A",
  title: "The Lemon Vigil",
  logline: "A keeper sits out one hailstorm among his lemon trees, and the storm is the song.",
  idea:
    "The whole film is one night inside a glasshouse on a cliff. The cello is the weather: it arrives as a slow amber curtain of hail, "
    + "thickens on the peak, and thins to dawn on the lift to G major. The keeper answers every gust with his whole body: he springs up "
    + "from his crate, wheels round to face the panes, paces the aisle. The fast brushed kit lives in the hail; the slow voice lives in him. "
    + "We open by travelling down the empty aisle with the storm far out over the water, find him only in the second verse, slow the "
    + "peak down to watch him turn on his heel while the panes shake, and leave him asleep on a crate as the path turns pale.",
  visualLaw: "The storm is always outside the glass, and everything inside moves against it.",
  structure: { name: "single night", meaning: "one continuous night, told in the order the storm moves" },
  voice: {
    family: "weather",
    phrase: "a slow curtain of hail lit amber by the stove",
    sizeAnchor: "as tall as the glasshouse",
    behaviour: "falls in slow amber sheets past the panes, thickens into a white wall on the peak, thins to single stones at dawn",
  },
  worldSentence: "A long iron-ribbed glasshouse of potted lemon trees on a cliff above the sea, whitewashed panes and a squat stove.",
  anchors: ["potted lemon trees", "squat iron stove", "gorse"],
  places: [
    { name: "The lemon glasshouse", oneLine: "Rows of potted lemon trees on slatted benches under white iron ribs, the stove at the far end.", kind: "built", timeOfDay: "night", paletteGroup: "stove", scale: "room" },
    { name: "The cliff path", oneLine: "A chalk path through wind-bent gorse, the glasshouse glowing behind, the sea below.", kind: "natural", timeOfDay: "dawn", paletteGroup: "storm", scale: "vast" },
    { name: "The seed loft", oneLine: "A low timber loft of seed trays and hanging onion strings above the potting room.", kind: "built", timeOfDay: "night", paletteGroup: "stove", scale: "close" },
  ],
  palette: [
    { name: "lemon", role: "the fruit, the one bright thing", group: "stove" },
    { name: "amber", role: "stove light", group: "stove" },
    { name: "burnt umber", role: "the dark inside", group: "stove" },
    { name: "slate", role: "the sea and the storm", group: "storm" },
    { name: "ash grey", role: "hail and cloud", group: "storm" },
  ],
  paletteArc: [
    { sectionIndex: 0, group: "storm" },
    { sectionIndex: 1, group: "stove" },
    { sectionIndex: 3, group: "storm" },
  ],
  medium: { family: "painted", phrase: "gouache" },
  /* A made medium's surface line (2026-09-26): three to five material properties, the finish every still carries. */
  capture: "flat opaque colour, visible brush edges, chalky matte surface",
  styleId: null,
  castForm: "drawn",
  cast: [{ needs: "a drawn version of the keeper", why: "the library holds him only as a photograph, and a painted film needs a painted man" }],
  keyFrames: [
    { title: "The aisle", sectionIndex: 0, placeId: "The lemon glasshouse", presence: "none", characterId: null, size: "wide", words: EXEMPLAR_KEY_FRAME_WORDS[0] },
    { title: "Keeping watch", sectionIndex: 1, placeId: "The lemon glasshouse", presence: "anonymous", characterId: null, size: "medium", words: EXEMPLAR_KEY_FRAME_WORDS[1] },
    { title: "One lemon", sectionIndex: 2, placeId: "The lemon glasshouse", presence: "none", characterId: null, size: "fill", words: EXEMPLAR_KEY_FRAME_WORDS[2] },
    { title: "Clearing", sectionIndex: 3, placeId: "The cliff path", presence: "none", characterId: null, size: "open", words: EXEMPLAR_KEY_FRAME_WORDS[3] },
  ],
  risks: [{ what: "Gouache may flatten the hail into a pattern, so the storm reads as wallpaper rather than weather.", axis: "medium" }],
  /*
   * Even the quiet pole's set pieces are events, each ONE change to a thing
   * already in its place: at its two peaks something that cannot happen
   * happens to the world's matter (the lemons light from inside, the hail
   * becomes a wall), and where it breathes a small one. A door swinging open
   * is a state, not an event (review of ae0fb4d7).
   */
  setPieces: [
    {
      sectionIndex: 1,
      name: "The lemons light",
      kind: "ignite",
      placeName: "The lemon glasshouse",
      substrate: "the lemons on the nearest trees",
      change: "Every lemon on the nearest potted lemon trees now glows orange from inside, lighting the leaves around it and the floor beneath the trees.",
    },
    {
      sectionIndex: 2,
      name: "The hail wall",
      kind: "gather",
      placeName: "The lemon glasshouse",
      substrate: "the hail beyond the panes",
      change: "The hail beyond the panes is now one solid white wall pressing on the glass, and every lemon leaf inside is lit white by it.",
    },
    {
      sectionIndex: 3,
      name: "The sea turns gold",
      kind: "rise",
      placeName: "The cliff path",
      substrate: "the grey sea below the path",
      change: "The sun now rises through a gap torn in the low cloud, a band of pale gold light lying across the sea to the horizon.",
    },
  ],
  layersVisible: [
    { layer: "drums", thing: "hail streaking white down the panes, each stone a bright point the size of a pea" },
    { layer: "sub", thing: "the whole glasshouse shuddering, loose leaves shaken down from the lemon trees onto the slatted benches" },
    { layer: "whispered male lead", thing: "the keeper's breath showing white in the cold air by the panes" },
    { layer: "cello", thing: "a slow amber curtain of hail as tall as the glasshouse" },
  ],
  escalation: {
    scale: "the whole glasshouse, then one lemon filling the frame at the peak, then the whole cliff at dawn",
    colour: "the stove's orange alone in the dark, hail-white on the peak, pale gold over the sea on the lift to G major",
    cutRate: "eight bars a cut at first, two or three in the storm, eight again at dawn",
  },
} as const;

export const EXEMPLAR_STYLE = {
  styleName: "Stove-light gouache",
  world: "A cliff-top glasshouse orchard in a hailstorm, iron ribs, whitewash and lemon leaves above the sea.",
  lightLaw: "Deep shadow, and light that falls hard where it lands.",
  lightArc: {
    start: "the small orange glow of the stove in a dark glasshouse",
    setPieces: [
      { name: "The lemons light", adds: "orange light from inside the lemons across the leaves and the floor" },
      { name: "The hail wall", adds: "hard white light thrown through the panes by the hail" },
      { name: "The sea turns gold", adds: "a band of pale gold across the sea" },
    ],
    turn: "On the lift to G major the stove light gives way to pale gold dawn over the water.",
  },
  grade: "muted and matte, soft in the highlights",
  /* The finish and the format words are code's, composed from the pitch (`pitchFinishSentence`); the style prompt shows neither. */
  formatTags: "gouache",
  treatment: "",
  paletteGroups: [
    {
      id: "stove",
      names: ["lemon", "amber", "burnt umber"],
      groupPhrase: "stove-warm lemon and amber against umber dark",
      finishSentence: "gouache, flat opaque colour, visible brush edges, chalky matte surface, in lemon, amber and burnt umber",
    },
    {
      id: "storm",
      names: ["slate", "ash grey", "lemon"],
      groupPhrase: "slate and ash grey with one note of lemon",
      finishSentence: "gouache, flat opaque colour, visible brush edges, chalky matte surface, in slate and ash grey",
    },
  ],
  /*
   * THIS MADE-UP SONG'S OWN LAW, deliberately unlike any real board's (D7: a
   * recipe is never a default). An example whose numbers matched the approved
   * board's Piece Law -- half the panels empty, waist up, profiles, gaze in
   * frame, two to four bars a cut -- would hand that one song's law to every
   * piece, because a model copies an example's numbers (review 2026-09-24).
   */
  pieceRules: {
    maxPeoplePerShot: 1,
    figurelessShare: { min: 0.2, max: 0.3 },
    castSizeFloor: "any",
    headAngles: [
      { turn: "to-camera", weight: 1 },
      { turn: "three-quarter-right", weight: 2 },
    ],
    toCameraShare: 0.25,
    placementMix: { left: 0.2, right: 0.2, centre: 0.6 },
    inFrameGazeShare: 0.3,
    actionsAllowed: ["springs up from the crate", "wheels round toward the panes", "paces the aisle"],
    actionsForbidden: ["prunes the trees", "sweeps up the hail"],
    moodsForbidden: ["grief"],
    /* Render hazards only (a reflection is drawn as a second person, §8ag); the storm, the hail and breaking stay available. */
    imageryForbidden: ["the keeper's reflection in the panes"],
    allowLettering: false,
    sizeMix: { wide: 0.15, medium: 0.25, close: 0.45, detail: 0.15 },
    hard: [],
    source: {
      figurelessShare: "brain", headAngles: "brain", placementMix: "brain", sizeMix: "brain", pacing: "brain",
    },
  },
  sketch: { medium: "colour-illustration", engine: "quick", fidelity: "drawn", figures: "people" },
  pacing: {
    byClass: {
      sparse: { barsPerCut: [8], weights: [1] },
      build: { barsPerCut: [1, 6], weights: [0.7, 0.3] },
      full: { barsPerCut: [2, 3, 4], weights: [0.5, 0.3, 0.2] },
      stop: { barsPerCut: [8], weights: [1] },
    },
    withinSection: "brain",
    crossBoundary: false,
  },
} as const;

export const EXEMPLAR_PRESENCE = {
  embodiment: "drawn",
  people: [
    { characterId: "example-keeper-id", pronoun: "he", form: "a man", wardrobe: null, relativeScale: "small beside the lemon trees" },
  ],
  nonPerson: [
    {
      name: "the cello",
      renderedAs: "a slow curtain of hail lit amber by the stove",
      phrases: ["hail falls past the panes in slow amber sheets", "single hailstones catch the stove light at dawn"],
    },
  ],
} as const;

export const EXEMPLAR_PLACE = {
  id: "the-lemon-glasshouse",
  name: "The lemon glasshouse",
  kind: "built",
  paragraph:
    "A long glasshouse at night, its iron ribs painted white, rows of potted lemon trees on slatted benches down both sides, "
    + "a squat iron stove glowing at the far end, two paraffin lamps hanging from the ridge beam, hail rattling on the whitewashed panes, "
    + "the black sea beyond the glass.",
  practicalLights: ["a squat iron stove", "two paraffin lamps"],
  furniture: ["slatted benches", "potted lemon trees", "ridge beam"],
  timeOfDay: "night",
  paletteGroupId: "stove",
  surfaces: ["dry"],
  allowedSections: [],
  facets: [
    {
      id: "stove-corner",
      subject: "the stove corner",
      /* Nothing in a paragraph that a set piece changes: it is composed into every picture of the facet, before and after (SETPIECE-SHOWN). */
      paragraph:
        "The far end of the glasshouse, a squat iron stove on a brick hearth, a stack of split logs, a copper kettle, "
        + "the nearest potted lemon trees hung with pale lemons.",
    },
  ],
} as const;

export const EXEMPLAR_PROPS = {
  props: [
    {
      id: "paraffin-lamp",
      phrase: "a paraffin lamp with a smoked glass chimney",
      sizeAnchor: "the size of a loaf",
      allowedPlaceIds: ["the-lemon-glasshouse", "the-seed-loft"],
      maxShare: 0.2,
      kind: "light",
      nearHead: "never",
    },
    {
      id: "seed-tray",
      phrase: "a shallow wooden seed tray of dark soil",
      sizeAnchor: "as long as a forearm",
      allowedPlaceIds: ["the-seed-loft", "the-lemon-glasshouse"],
      maxShare: 0.1,
      kind: "object",
      nearHead: "allowed",
    },
  ],
} as const;

/** The section plan's answer: what each section is for; code cuts the bars. */
export const EXEMPLAR_SECTION_PLAN = {
  storyObject: "seed-tray",
  sections: [
    {
      sectionIndex: 0,
      placeIds: ["the-cliff-path"],
      facetIds: [],
      energyRole: "sparse",
      lane: "i2v",
      setPiece: { name: "The far lantern", kind: "ignite", placeId: "the-cliff-path", facetId: null, scale: "small", idea: "A faint amber glow gathers in the glasshouse far along the path behind the gorse, the first sign of the night to come." },
      slotCount: 3,
      intent: "The weather arrives before anyone is seen: the path, the gorse bending, the glasshouse a lantern far off.",
      propStates: [],
    },
    {
      sectionIndex: 1,
      placeIds: ["the-lemon-glasshouse", "the-seed-loft"],
      facetIds: ["the-lemon-glasshouse.stove-corner"],
      energyRole: "build",
      lane: "i2v",
      setPiece: { name: "The lemons light", kind: "ignite", placeId: "the-lemon-glasshouse", facetId: "stove-corner", scale: "headline", idea: "Every lemon on the trees by the stove glows orange from inside, lighting the leaves and the floor around them." },
      slotCount: 4,
      intent: "Inside at last: the lemons by the stove light from within, then the keeper, woken by their light, as the hail thickens on the panes.",
      propStates: [{ propId: "seed-tray", state: "a shallow wooden seed tray of bare dark soil, freshly sown" }],
    },
    {
      sectionIndex: 2,
      placeIds: ["the-lemon-glasshouse", "the-seed-loft"],
      facetIds: [],
      energyRole: "full",
      lane: "slow-motion",
      setPiece: { name: "The hail wall", kind: "gather", placeId: "the-lemon-glasshouse", facetId: null, scale: "headline", idea: "The hail beyond the panes thickens into one white wall pressing on the glass, and its light turns every leaf inside white." },
      slotCount: 6,
      intent: "The storm at its height: the hail walls in the glasshouse, and at each gust the keeper springs up and wheels round, in the aisle and up in the seed loft, slowed so the whole turn is seen.",
      propStates: [{ propId: "seed-tray", state: "the seed tray pricked with pale green shoots bent toward the stove" }],
    },
    {
      sectionIndex: 3,
      placeIds: ["the-cliff-path", "the-lemon-glasshouse"],
      facetIds: [],
      energyRole: "sparse",
      lane: "i2v",
      setPiece: { name: "The sea turns gold", kind: "rise", placeId: "the-cliff-path", facetId: null, scale: "small", idea: "The sun rises through a gap in the cloud and lays a band of pale gold light across the sea." },
      slotCount: 3,
      intent: "Clearing: the path at dawn, the sea turning gold, and back inside the keeper asleep on his crate among the lemon trees.",
      propStates: [{ propId: "seed-tray", state: "the seed tray grown into a row of small lemon seedlings, their first leaves open" }],
    },
  ],
} as const;

/**
 * One section's shots: one Shot Spec per slot, in slot order. It shows the
 * set piece the way the plan and the lane rule keep it: slot 0 is the set
 * piece's OPENING with its event (the lemons by the stove lighting from
 * inside, the quiet song's first peak), and slot 1 its LANDING, answered with
 * the placeholder because code writes it from the event; slot 2 is a fast
 * whole-body action on slow motion, written at full speed.
 */
export const EXEMPLAR_SHOTS = {
  shots: [
    {
      sectionIndex: 1,
      slot: 0,
      beat: "The stove corner at night",
      placeId: "the-lemon-glasshouse",
      facetId: "stove-corner",
      presence: { kind: "none" },
      frame: { kind: "open", distance: "wide" },
      placement: "unset",
      head: null,
      gazeTarget: null,
      action: null,
      props: [],
      words: "the stove corner at night, the squat iron stove dark beside a stack of split logs, lemon leaves black against the panes, hail streaking white beyond them.",
      motion: { subject: null, envStems: ["hail streams down the glass in sheets"], move: "push-in", destination: "a squat iron stove" },
      lane: "bridge",
      event: {
        change: "Every lemon on the nearest potted lemon trees now glows orange from inside, lighting the leaves around it and the floor beneath the trees.",
        keeps: ["the squat iron stove", "the stack of split logs", "the copper kettle", "the panes"],
        motion: "A faint orange glow gathers deep inside the pale lemons on the nearest trees, brightens fruit by fruit until every lemon burns orange from within, and spreads a warm light across the leaves around it and onto the floor beneath the trees, while the hail keeps streaking white down the dark panes behind them.",
        after: "The lemons glow brighter and dimmer while the hail streams down the panes.",
      },
    },
    { slot: 1, landingOf: 0 },
    {
      sectionIndex: 1,
      slot: 2,
      beat: "He answers the gust",
      placeId: "the-lemon-glasshouse",
      facetId: "stove-corner",
      presence: { kind: "cast", characterId: "example-keeper-id", wardrobe: "upper" },
      frame: { kind: "size", size: "medium" },
      placement: "left",
      head: "three-quarter-right",
      gazeTarget: "a squat iron stove",
      action: "springs up from the crate and wheels round",
      props: [],
      words: "He sits on an upturned crate beside the stove, the lit lemons throwing a low orange glow across the floor.",
      motion: { subject: "he springs up from the crate and wheels round toward the potted lemon trees", envStems: ["the lemons flare brighter"], move: "push-in", destination: "a squat iron stove" },
      lane: "slow-motion",
    },
  ],
} as const;

/** A text revision's answer: the one Shot Spec, rewritten to clear its finding. */
export const EXEMPLAR_REVISION = { shot: EXEMPLAR_SHOTS.shots[2] } as const;

/* =========================================================================== *
 * POLE 2, THE SPECTACLE: "Floodglass", a made-up song. Every answer below is a
 * valid answer to its pass's schema, like the vigil's (the tests parse each).
 * =========================================================================== */

export const SPECTACLE_SONG_TITLE = "Floodglass";

export const SPECTACLE_SONG_NOTES = {
  version: 1,
  sectionMoods: [
    { sectionIndex: 0, mood: "the sea at the wall in the dark, the flood still coming in", evidence: "vocal fragments alone, none of the measured layers, lowest energy" },
    { sectionIndex: 1, mood: "pressure building under the water", evidence: "the kick enters with the sub beneath it" },
    { sectionIndex: 2, mood: "the furnace let loose", evidence: "the low hits and the brass stab join at the song's peak energy" },
    { sectionIndex: 3, mood: "heat on the face at the furnace mouth", evidence: "the drums leave; the sub and the vocal stay" },
    { sectionIndex: 4, mood: "the whole sea changing state", evidence: "everything returns at the second-highest energy" },
    { sectionIndex: 5, mood: "cold morning, the work done", evidence: "only the low hits; the tag marks the lift to A-flat major" },
  ],
  imageryQuotes: [
    { quote: "the river came in under the door", source: "lyrics" },
    { quote: "I pour the fire into the flood", source: "lyrics" },
  ],
  voiceRoles: [
    { voice: "chopped female vocal", role: "the glassblower, answering the furnace" },
    { voice: "brass stab", role: "the furnace door flung open" },
  ],
  harmonicTurns: [{ where: "section 5, the outro", turn: "F minor lifts to A-flat major and holds there" }],
  /* Meanings, never picture bans: fire, flood and breaking are this piece's imagery. */
  pieceIsNot: ["a story about a disaster", "a warning about hard work", "a lament for what the flood took"],
  contradictions: [],
} as const;

export const SPECTACLE_PITCH = {
  letter: "A",
  title: "Floodglass",
  logline: "A glassblower works on in a foundry the sea has flooded, and every peak of the song changes the state of its matter, from the furnace out to the sea.",
  idea:
    "The sea has come over the wall and flooded a brick glass foundry to the knee, and a glassblower works on alone: the song is the heat "
    + "getting out. We open on the black sea pouring over the stone wall, the foundry's windows red far along the shore. When the kick "
    + "arrives, the shut furnace glows white-hot across the flooded hall. At the first drop the furnace door bursts and molten glass is flung "
    + "into a spiral that hardens above the water, slowed so every spark is seen. In the breakdown the glass rods beside the furnace glow. At "
    + "the second drop the sea beyond the wall sets into clear glass with the fire deep inside it, and on the lift blue morning rises over "
    + "the harbour steps.",
  visualLaw: "At every peak the world's matter changes state, water, fire, glass or light, and each change reaches further out, from the furnace to the sea.",
  structure: { name: "the heat gets out", meaning: "the furnace, the hall, the sea and the morning each change once, farther out each time" },
  voice: {
    family: "molten glass",
    phrase: "threads of molten glass drawn up out of the furnace mouth",
    sizeAnchor: "as long as an oar",
    behaviour: "rises in long glowing threads that thin, harden and fall back into the furnace",
  },
  worldSentence: "A brick glass foundry the sea has flooded to the knee, a round furnace under an iron hood, racks of glass rods, and a stone sea wall with the black sea beyond.",
  anchors: ["round brick furnace", "stone sea wall", "molten glass"],
  places: [
    { name: "The sea wall", oneLine: "A long stone sea wall at night, the black sea pouring over it into the flooded streets, the foundry's tall windows far along the shore.", kind: "built", timeOfDay: "night", paletteGroup: "furnace", scale: "vast" },
    { name: "The flooded foundry", oneLine: "A long brick foundry hall standing in knee-deep water, two rows of brick pillars, a round furnace under an iron hood at the far end.", kind: "built", timeOfDay: "night", paletteGroup: "furnace", scale: "room" },
    { name: "The furnace mouth", oneLine: "The open iron door of the round brick furnace, a bed of molten orange glass inside, racks of glass rods along the brick beside it.", kind: "built", timeOfDay: "night", paletteGroup: "furnace", scale: "close" },
    { name: "The harbour steps", oneLine: "Wide stone steps running down from the harbour wall to the open sea, the last of the flood running down them.", kind: "built", timeOfDay: "dawn", paletteGroup: "morning", scale: "vast" },
  ],
  palette: [
    { name: "orange", role: "molten glass and the open furnace", group: "furnace" },
    { name: "brick red", role: "the hall", group: "furnace" },
    { name: "ink black", role: "the flood and the sea at night", group: "furnace" },
    { name: "steel blue", role: "the morning sky", group: "morning" },
    { name: "ice blue", role: "the glass sea at dawn", group: "morning" },
    { name: "pewter", role: "the stone steps", group: "morning" },
  ],
  paletteArc: [
    { sectionIndex: 0, group: "furnace" },
    { sectionIndex: 5, group: "morning" },
  ],
  medium: { family: "photographic", phrase: "photographic film still, deep blacks and hot highlights" },
  /* A photograph has no surface line; its finish is its medium phrase and its colours (`pitchFinishSentence`). */
  capture: null,
  styleId: null,
  castForm: "human",
  cast: [{ needs: "a woman who blows glass", why: "the library holds no glassblower, and the piece needs one person at the furnace" }],
  keyFrames: [
    { title: "Red windows", sectionIndex: 0, placeId: "The sea wall", presence: "none", characterId: null, size: "wide", words: "The stone sea wall at night, black water pouring over it, the foundry's tall windows a dull red glow far along the shore." },
    { title: "The spiral", sectionIndex: 2, placeId: "The flooded foundry", presence: "none", characterId: null, size: "open", words: "A spiral of hardened orange glass hanging above the dark water in front of the burst-open furnace door, sparks streaming off its edge, racks of glass rods glowing along the brick." },
    { title: "Glass sea", sectionIndex: 4, placeId: "The sea wall", presence: "anonymous", characterId: null, size: "wide", words: "The glassblower small on the stone sea wall at the left third of the frame, the sea beyond her set into one clear sheet of glass out to the horizon, orange light burning deep inside it." },
    { title: "Blue morning", sectionIndex: 5, placeId: "The harbour steps", presence: "none", characterId: null, size: "wide", words: "Blue morning light over the harbour steps, the last of the flood running down them onto a sea of clear glass." },
  ],
  risks: [{ what: "The glass sea may come back as ice or a mirror rather than clear glass with the furnace light inside it.", axis: "event" }],
  /*
   * Each set piece is ONE change to a thing already in its place; the sections
   * at the top two energy ranks (2 and 4) each host one, and they reach farther
   * out as the song climbs: the hall's furnace, then the whole sea.
   */
  setPieces: [
    {
      sectionIndex: 1,
      name: "The furnace wakes",
      kind: "ignite",
      placeName: "The flooded foundry",
      substrate: "the round brick furnace",
      change: "The round brick furnace now glows white-hot from its iron door to its hood, its orange light lying across the dark water to the brick pillars.",
    },
    {
      sectionIndex: 2,
      name: "The furnace bursts",
      kind: "burst",
      placeName: "The flooded foundry",
      substrate: "the iron furnace door",
      change: "The furnace door has burst open and a long ribbon of molten orange glass now arcs out of it into a spiral that hangs hardened above the water, sparks streaming off its edge.",
    },
    {
      sectionIndex: 4,
      name: "The sea turns to glass",
      kind: "transform",
      placeName: "The sea wall",
      substrate: "the black sea beyond the wall",
      change: "The black sea beyond the wall is now one clear sheet of glass out to the horizon, the furnace's orange light burning deep inside it.",
    },
    {
      sectionIndex: 5,
      name: "Blue morning",
      kind: "rise",
      placeName: "The harbour steps",
      substrate: "the sky over the harbour",
      change: "Blue morning light now rises over the sea below the harbour steps and lies in long bands across the stone.",
    },
  ],
  layersVisible: [
    { layer: "drums", thing: "flashes of orange light racing across the dark water from the furnace base to the brick pillars" },
    { layer: "lowHits", thing: "a flat wave of spray bursting outward from the pillars at knee height, its front edge lit orange" },
    { layer: "sub", thing: "the dark water standing up in slow ridges around the brick pillars" },
    { layer: "chopped female vocal", thing: "threads of molten glass drawn up out of the furnace mouth, each as long as an oar" },
    { layer: "brass stab", thing: "a spray of sparks thrown from the furnace door, as wide as the door" },
  ],
  escalation: {
    scale: "the whole sea at the wall, then the flooded hall, then one furnace door, then the whole sea set into glass, then the harbour in the morning",
    colour: "a dull red glow far off, white-hot across the water in the build, orange deep inside a sea of glass at the second drop, blue morning on the key change",
    cutRate: "eight bars a cut at the start, two bars in the build, one bar in the drops, four at the end",
  },
} as const;

export const SPECTACLE_STYLE = {
  styleName: "Furnace flood film",
  world: "A brick glass foundry the sea has flooded to the knee, a round furnace under an iron hood, racks of glass rods, and a stone sea wall with the black sea beyond.",
  lightLaw: "Hard light that falls where it lands and inky dark around it; the highlights burn clean white.",
  /* The ARC: where the light starts, what each set piece adds, and the light the harmonic turn brings. */
  lightArc: {
    start: "a dull red glow in the foundry's far windows across the black sea",
    setPieces: [
      { name: "The furnace wakes", adds: "white-hot light from the furnace lying across the water" },
      { name: "The furnace bursts", adds: "molten orange from the open door, sparks streaming" },
      { name: "The sea turns to glass", adds: "orange light deep inside a sea of clear glass" },
      { name: "Blue morning", adds: "cold blue daylight over the harbour steps" },
    ],
    turn: "On the lift to A-flat major the furnace light gives way to blue morning over the harbour.",
  },
  grade: "high contrast, saturated, crisp",
  /* A photograph's finish is its medium phrase and its colours, with no surface line; its format words are its medium phrase (`pitchFinishSentence`). */
  formatTags: "photographic film still, deep blacks and hot highlights",
  treatment: "",
  paletteGroups: [
    {
      id: "furnace",
      names: ["orange", "brick red", "ink black"],
      groupPhrase: "furnace orange and brick red against ink black",
      finishSentence: "photographic film still, deep blacks and hot highlights, in orange, brick red and ink black",
    },
    {
      id: "morning",
      names: ["steel blue", "ice blue", "pewter"],
      groupPhrase: "steel blue and ice blue over pewter",
      finishSentence: "photographic film still, deep blacks and hot highlights, in steel blue, ice blue and pewter",
    },
  ],
  /* This made-up song's own law: mostly world, the person turned away, fast cuts in the drops (D7: never a default). */
  pieceRules: {
    maxPeoplePerShot: 1,
    figurelessShare: { min: 0.6, max: 0.75 },
    castSizeFloor: "mid-thigh",
    headAngles: [
      { turn: "profile-left", weight: 1 },
      { turn: "three-quarter-left", weight: 2 },
      { turn: "from-behind", weight: 1 },
    ],
    toCameraShare: 0.1,
    placementMix: { left: 0.3, right: 0.4, centre: 0.3 },
    inFrameGazeShare: 0.5,
    actionsAllowed: ["turns sharply away from the furnace", "lifts her face into a band of light", "stands and steps back from the water's edge", "opens her eyes"],
    actionsForbidden: ["blows into the pipe", "gathers glass on the rod"],
    moodsForbidden: ["despair"],
    imageryForbidden: [],
    allowLettering: false,
    sizeMix: { wide: 0.35, medium: 0.25, close: 0.15, detail: 0.25 },
    hard: [],
    source: {
      figurelessShare: "brain", headAngles: "brain", placementMix: "brain", sizeMix: "brain", pacing: "brain",
    },
  },
  sketch: { medium: "charcoal-thumbnail", engine: "quick", fidelity: "rendered", figures: "people" },
  pacing: {
    byClass: {
      sparse: { barsPerCut: [4, 8], weights: [0.4, 0.6] },
      build: { barsPerCut: [2, 4], weights: [0.7, 0.3] },
      full: { barsPerCut: [1, 2], weights: [0.6, 0.4] },
      stop: { barsPerCut: [4], weights: [1] },
    },
    withinSection: "brain",
    crossBoundary: false,
  },
} as const;

export const SPECTACLE_PRESENCE = {
  embodiment: "human",
  people: [
    { characterId: "example-glassblower-id", pronoun: "she", form: "a woman", wardrobe: null, relativeScale: "small against the brick pillars" },
  ],
  nonPerson: [
    {
      name: "the chopped vocal",
      renderedAs: "threads of molten glass drawn up out of the furnace mouth",
      phrases: ["threads of molten glass rise out of the furnace mouth and harden in the air", "a thread of hardened glass snaps into bright pieces over the water"],
    },
    {
      name: "the brass stab",
      renderedAs: "a spray of sparks thrown from the furnace door",
      phrases: ["a spray of sparks bursts from the furnace door out over the water"],
    },
  ],
} as const;

export const SPECTACLE_PLACE = {
  id: "the-flooded-foundry",
  name: "The flooded foundry",
  kind: "built",
  paragraph:
    "A long brick foundry hall at night standing in knee-deep water, two rows of brick pillars running its length, a round brick furnace "
    + "under an iron hood at the far end, racks of glass rods along the walls, three caged work lamps hanging from the roof beams, "
    + "tall arched windows high in the far wall.",
  practicalLights: ["a round brick furnace", "three caged work lamps"],
  furniture: ["brick pillars", "racks of glass rods", "tall arched windows", "roof beams"],
  timeOfDay: "night",
  paletteGroupId: "furnace",
  surfaces: ["water"],
  allowedSections: [],
  facets: [
    {
      id: "window-wall",
      subject: "the far wall of arched windows",
      paragraph:
        "The far wall of the hall, tall arched windows in iron frames high above the dark water, brick pillars standing in a line "
        + "beneath them, a caged work lamp hanging from the nearest roof beam.",
    },
  ],
} as const;

export const SPECTACLE_PROPS = {
  props: [
    {
      id: "molten-glass",
      phrase: "a bed of molten orange glass",
      sizeAnchor: "the size of a bathtub",
      allowedPlaceIds: ["the-furnace-mouth", "the-flooded-foundry"],
      maxShare: 0.3,
      kind: "object",
      nearHead: "never",
    },
    {
      id: "work-lamp",
      phrase: "a caged work lamp hanging from a roof beam",
      sizeAnchor: "the size of a bucket",
      allowedPlaceIds: ["the-flooded-foundry"],
      maxShare: 0.2,
      kind: "light",
      nearHead: "never",
    },
    {
      id: "glass-rods",
      phrase: "a rack of long clear glass rods",
      sizeAnchor: "as tall as a door",
      allowedPlaceIds: ["the-furnace-mouth", "the-flooded-foundry"],
      maxShare: 0.15,
      kind: "object",
      nearHead: "allowed",
    },
  ],
} as const;

/**
 * The spectacle's section plan: an event in every section, headline at its
 * peaks (2 and 4), slow motion where she takes the blast. It lives in FOUR
 * places at three scales and no one of them holds more than a third of the
 * song (PLACE-SHARE), and its events reach farther out as the song climbs:
 * the far windows, the hall's furnace, the rods at its mouth, the whole sea,
 * the morning over the harbour. A film that stays in one room is the same
 * shot all night (review of ae0fb4d7).
 */
export const SPECTACLE_SECTION_PLAN = {
  storyObject: "molten-glass",
  sections: [
    {
      sectionIndex: 0,
      placeIds: ["the-sea-wall"],
      facetIds: [],
      energyRole: "sparse",
      lane: "i2v",
      setPiece: { name: "Embers", kind: "ignite", placeId: "the-sea-wall", facetId: null, scale: "small", idea: "A dull red glow gathers in the foundry's tall windows far along the shore, a thin line of it lying across the black water." },
      slotCount: 2,
      intent: "The sea pours over the wall in the dark, the foundry's windows far along the shore, and nobody is there yet.",
      propStates: [],
    },
    {
      sectionIndex: 1,
      placeIds: ["the-flooded-foundry"],
      facetIds: [],
      energyRole: "build",
      lane: "i2v",
      setPiece: { name: "The furnace wakes", kind: "ignite", placeId: "the-flooded-foundry", facetId: null, scale: "small", idea: "The shut furnace glows white-hot and its light runs out across the flood to the pillars." },
      slotCount: 4,
      intent: "Inside, the flood answers: the furnace wakes, and its light reaches the glassblower standing in the water.",
      propStates: [{ propId: "molten-glass", state: "a low bed of molten orange glass behind the shut furnace door" }],
    },
    {
      sectionIndex: 2,
      placeIds: ["the-flooded-foundry", "the-furnace-mouth"],
      facetIds: [],
      energyRole: "full",
      lane: "slow-motion",
      setPiece: { name: "The furnace bursts", kind: "burst", placeId: "the-flooded-foundry", facetId: null, scale: "headline", idea: "The furnace door bursts and a ribbon of molten glass is flung across the hall into a spiral that hardens above the water." },
      slotCount: 6,
      intent: "The furnace door bursts and the glass is flung into a spiral that hardens above the water; she turns sharply away from the blast, slowed so every spark is seen.",
      propStates: [{ propId: "molten-glass", state: "a spiral of hardened orange glass hanging above the water" }],
    },
    {
      sectionIndex: 3,
      placeIds: ["the-furnace-mouth"],
      facetIds: [],
      energyRole: "sparse",
      lane: "i2v",
      setPiece: { name: "The rods glow", kind: "gather", placeId: "the-furnace-mouth", facetId: null, scale: "small", idea: "Every glass rod in the racks beside the furnace mouth glows orange from end to end." },
      slotCount: 2,
      intent: "Heat and quiet: she stands at the furnace mouth while the racks of glass rods beside her glow.",
      propStates: [{ propId: "molten-glass", state: "a coil of molten glass cooling from orange to clear on the lip of the furnace mouth" }],
    },
    {
      sectionIndex: 4,
      placeIds: ["the-sea-wall"],
      facetIds: [],
      energyRole: "full",
      lane: "i2v",
      setPiece: { name: "The sea turns to glass", kind: "transform", placeId: "the-sea-wall", facetId: null, scale: "headline", idea: "The whole sea beyond the wall sets into one clear sheet of glass out to the horizon, the furnace light sinking deep inside it." },
      slotCount: 6,
      intent: "Out on the wall, the whole sea sets into one sheet of clear glass with the furnace light deep inside it, and she stands above it, small against it.",
      propStates: [],
    },
    {
      sectionIndex: 5,
      placeIds: ["the-harbour-steps"],
      facetIds: [],
      energyRole: "stop",
      lane: "i2v",
      setPiece: { name: "Blue morning", kind: "rise", placeId: "the-harbour-steps", facetId: null, scale: "small", idea: "Blue morning light rises over the glass sea below the harbour steps and lies in long bands across the stone." },
      slotCount: 3,
      intent: "Blue morning rises over the harbour steps, the last of the flood running down them onto the sea of glass.",
      propStates: [],
    },
  ],
} as const;

/**
 * The spectacle's shots for its first drop: slot 0 is the set piece's
 * OPENING, the flooded hall with nobody in it, and its event (the furnace
 * door bursting, the glass flung into a spiral); slot 1 is its LANDING, the
 * placeholder code writes from the event; slot 2 is her fast whole-body turn
 * on slow motion. No figure seen from behind, no rings: the Worlds' measured
 * template is one kind of event, not every one.
 */
export const SPECTACLE_SHOTS = {
  shots: [
    {
      sectionIndex: 2,
      slot: 0,
      beat: "The hall before the burst",
      placeId: "the-flooded-foundry",
      facetId: null,
      presence: { kind: "none" },
      frame: { kind: "open", distance: "wide" },
      placement: "unset",
      head: null,
      gazeTarget: null,
      action: null,
      props: [],
      words: "the flooded hall seen whole, dark water standing out to the walls between the brick pillars, the round brick furnace glowing white-hot at the far end under its iron hood.",
      motion: { subject: null, envStems: ["the dark water trembles around the brick pillars"], move: "push-in", destination: "a round brick furnace" },
      lane: "bridge",
      event: {
        change: "The furnace door has burst open and a long ribbon of molten orange glass now arcs out of it into a spiral that hangs hardened above the water, sparks streaming off its edge.",
        keeps: ["the brick pillars", "the racks of glass rods", "the tall arched windows", "the dark water"],
        motion: "The white-hot furnace door bursts open at the far end of the hall, a long ribbon of molten orange glass arcs out of it over the dark water, curls into a spiral and hardens where it hangs, sparks streaming off its edge while orange light races across the water to the brick pillars.",
        after: "Sparks drift down from the hardened spiral onto the dark water.",
      },
    },
    { slot: 1, landingOf: 0 },
    {
      sectionIndex: 2,
      slot: 2,
      beat: "She turns from the blast",
      placeId: "the-flooded-foundry",
      facetId: null,
      presence: { kind: "cast", characterId: "example-glassblower-id", wardrobe: "upper" },
      frame: { kind: "size", size: "medium" },
      placement: "right",
      head: "three-quarter-left",
      gazeTarget: "a round brick furnace",
      action: "turns sharply away from the furnace and steps back",
      props: [],
      words: "She stands knee-deep in the dark water beside the brick pillars, the furnace's orange light across one side of her face.",
      motion: { subject: "she turns sharply away from the round brick furnace and steps back", envStems: ["a flat wave of sparks sweeps outward past the brick pillars"], move: "pull-back", destination: "brick pillars" },
      lane: "slow-motion",
    },
  ],
} as const;

/** The spectacle's text revision: its cast slot, as the vigil's is. */
export const SPECTACLE_REVISION = { shot: SPECTACLE_SHOTS.shots[2] } as const;

/* ------------------------------------------------------------- the poles -- */

/** Each made-up song in one line: what the prompt says of each pole, so its answers read as that song's own choices. */
export const EXEMPLAR_POLE_SONGS = Object.freeze({
  quiet: `"${EXEMPLAR_SONG_TITLE}", a made-up 92 BPM song in E minor lifting to G major: a cello, a brushed kit and a whispered male voice, about a keeper sitting out a hailstorm in a cliff-top glasshouse of lemon trees.`,
  spectacle: `"${SPECTACLE_SONG_TITLE}", a made-up 128 BPM track in F minor lifting to A-flat major: a four-on-the-floor kick, low hits, a deep sub, a chopped female vocal and a brass stab, about a glassblower working on in a brick foundry the sea has flooded to the knee.`,
});

/** One pass's two examples, as `exemplarPolesBlock` shows them. */
export function exemplarPoles(quiet: unknown, spectacle: unknown): readonly [ExemplarPole, ExemplarPole] {
  return [
    { song: EXEMPLAR_POLE_SONGS.quiet, example: quiet },
    { song: EXEMPLAR_POLE_SONGS.spectacle, example: spectacle },
  ];
}

/**
 * AN EXAMPLE SHOWS ONLY THE LANES THIS MACHINE OFFERS. Every "lane" in it
 * that `offered` does not hold reads "i2v", so a machine without the bridge
 * or the speed graph is never shown a lane it would settle back to a cut.
 */
export function exemplarWithLanes<T>(example: T, offered: readonly string[]): T {
  const visit = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(visit);
    if (node && typeof node === "object") {
      return Object.fromEntries(Object.entries(node).map(([key, value]) => [
        key,
        key === "lane" && typeof value === "string" && !offered.includes(value) ? "i2v" : visit(value),
      ]));
    }
    return node;
  };
  return visit(example) as T;
}

/** Every string in every example, both poles: what the leak check holds an answer against. */
export function exemplarTexts(): string[] {
  const out: string[] = [];
  const visit = (node: unknown) => {
    if (typeof node === "string") out.push(node);
    else if (Array.isArray(node)) node.forEach(visit);
    else if (node && typeof node === "object") Object.values(node).forEach(visit);
  };
  [
    EXEMPLAR_SONG_NOTES, EXEMPLAR_PITCH, EXEMPLAR_STYLE, EXEMPLAR_PRESENCE, EXEMPLAR_PLACE, EXEMPLAR_PROPS,
    EXEMPLAR_SECTION_PLAN, EXEMPLAR_SHOTS,
    SPECTACLE_SONG_NOTES, SPECTACLE_PITCH, SPECTACLE_STYLE, SPECTACLE_PRESENCE, SPECTACLE_PLACE, SPECTACLE_PROPS,
    SPECTACLE_SECTION_PLAN, SPECTACLE_SHOTS,
  ].forEach(visit);
  return out;
}
