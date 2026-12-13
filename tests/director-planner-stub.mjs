/**
 * THE PLANNER, STUBBED, FOR THE DIRECTOR'S PASSES (hermetic; no brain runs).
 *
 * `installPlannerStub()` answers the planner endpoint the way llama.cpp does
 * -- /props, /tokenize, a streamed /v1/chat/completions -- and routes each
 * completion by the task heading its prompt carries to a queue of canned
 * answers for that stage. An empty queue answers with a default VALID answer
 * built from the prompt itself, so a test scripts only the answers it is
 * about: an invalid one, a truncated one, one that slips.
 *
 * Every request is recorded, so a test can read exactly what each prompt
 * carried. Imported by the director stage tests; not a test file itself.
 */

const encoder = new TextEncoder();

export const PLANNER_URL = "http://planner.test";

const TASKS = [
  ["song-notes", "=== YOUR TASK: THE SONG NOTES ==="],
  ["look", "=== YOUR TASK: THREE PITCHES ==="],
  ["design-style", "=== YOUR TASK: THE STYLE LOCK ==="],
  ["design-presence", "=== YOUR TASK: WHO IS IN THIS PIECE ==="],
  ["design-place", "=== YOUR TASK: ONE PLACE, DESIGNED ==="],
  ["design-props", "=== YOUR TASK: THE PROPS ==="],
  ["section-plan", "=== YOUR TASK: THE SECTION PLAN ==="],
  ["shots", "=== YOUR TASK: ONE SECTION'S SHOTS ==="],
  ["revise-panel", "=== YOUR TASK: REVISE ONE SHOT ==="],
];

export function stageOf(messages) {
  const user = messages.find((message) => message.role === "user")?.content ?? "";
  return TASKS.find(([, heading]) => user.startsWith(heading))?.[0] ?? null;
}

function sse(content, finish) {
  const chunks = [
    { choices: [{ delta: { reasoning_content: "thinking about it" }, finish_reason: null }] },
    { choices: [{ delta: { content }, finish_reason: null }] },
    { choices: [{ delta: {}, finish_reason: finish }] },
  ];
  const whole = chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("") + "data: [DONE]\n\n";
  return new Response(new ReadableStream({
    start(controller) {
      for (let i = 0; i < whole.length; i += 64) controller.enqueue(encoder.encode(whole.slice(i, i + 64)));
      controller.close();
    },
  }), { headers: { "content-type": "text/event-stream" } });
}

/**
 * Install the stub. `defaults[stage](messages)` builds the valid answer an
 * empty queue returns. Returns the control object: `queue(stage, ...answers)`
 * where an answer is an object (sent as JSON), a string (sent as is) or
 * `{ truncated: <object|string> }` (sent with finish_reason "length").
 */
export function installPlannerStub(defaults) {
  process.env.BRAIN_PLANNER_URL = PLANNER_URL;
  const state = { requests: [], queues: new Map(), completions: [] };
  const previous = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(String(url));
    if (u.origin !== PLANNER_URL) return previous(url, init);
    const body = init.body ? JSON.parse(init.body) : null;
    state.requests.push({ path: u.pathname, body });
    if (u.pathname === "/props") {
      return Response.json({ default_generation_settings: { n_ctx: 65536 }, total_slots: 1, model_path: "/models/Qwen3.6-35B-A3B-UD-Q4_K_M.gguf" });
    }
    if (u.pathname === "/tokenize") return Response.json({ tokens: new Array(Math.ceil(body.content.length / 4)).fill(1) });
    if (u.pathname === "/v1/chat/completions") {
      const stage = stageOf(body.messages);
      state.completions.push({ stage, body });
      const queue = state.queues.get(stage) ?? [];
      const next = queue.length ? queue.shift() : defaults[stage]?.(body.messages);
      if (next === undefined) throw new Error(`the planner stub has no answer for ${stage}`);
      if (next && typeof next === "object" && "truncated" in next) {
        const content = typeof next.truncated === "string" ? next.truncated : JSON.stringify(next.truncated);
        return sse(content, "length");
      }
      return sse(typeof next === "string" ? next : JSON.stringify(next), "stop");
    }
    throw new Error(`unexpected planner request ${u}`);
  };
  return {
    state,
    queue(stage, ...answers) {
      state.queues.set(stage, [...(state.queues.get(stage) ?? []), ...answers]);
    },
    completionsFor(stage) {
      return state.completions.filter((entry) => entry.stage === stage);
    },
    restore() {
      globalThis.fetch = previous;
    },
  };
}

/* ------------------------------------------------------------ answers -- */

/** The section indexes a song-notes page asks for, read off its prompt. */
export function sectionsAsked(messages) {
  const user = messages.find((message) => message.role === "user").content;
  const line = user.split("\n").find((text) => text.startsWith("YOUR SECTIONS"));
  const match = /in this order\): ([\d, ]+)\./.exec(line ?? "");
  return match ? match[1].split(",").map((part) => Number(part.trim())) : [];
}

export function notesAnswer(messages, extra = {}) {
  return {
    version: 1,
    sectionMoods: sectionsAsked(messages).map((sectionIndex) => ({
      sectionIndex,
      mood: `mood of part ${sectionIndex}, patient and bright`,
      evidence: `the measured layers in part ${sectionIndex}`,
    })),
    imageryQuotes: [{ quote: "Love is not an empty sky", source: "lyrics" }],
    voiceRoles: [{ voice: "lead voice", role: "the one who waits" }],
    harmonicTurns: [],
    pieceIsNot: ["a sad film"],
    contradictions: [],
    ...extra,
  };
}

/** Ids the look casts: filled in by the test once its library exists. */
export const CAST_IDS = { human: "human-id", wisp: "wisp-id" };

function keyFrame(title, sectionIndex, placeId, presence, characterId, size, words) {
  return { title, sectionIndex, placeId, presence, characterId, size, words };
}

export function pitchA() {
  return {
    letter: "A",
    title: "Frost Observatory",
    logline: "A watcher keeps a brass observatory open through one freezing night.",
    idea: "The film stays inside an observatory of riveted brass above a frozen reservoir. Each chorus opens the dome shutter wider and the cold pours in.",
    visualLaw: "The cold always comes in through the open shutter.",
    structure: { name: "vigil", meaning: "one night, watched to its end" },
    voice: { family: "starlight", phrase: "a thin beam of starlight crossing the dome", sizeAnchor: "as long as the telescope", behaviour: "brightens on each chorus" },
    worldSentence: "An observatory of riveted brass and iron instruments above a frozen reservoir.",
    anchors: ["riveted brass dome", "telescopes"],
    places: [
      { name: "The brass dome", oneLine: "A round observatory dome of riveted brass plates, its shutter open on a cold sky.", kind: "built", timeOfDay: "night", paletteGroup: "frost", scale: "room" },
      { name: "The frozen reservoir", oneLine: "A flat reservoir of grey ice ringed by pylons, one hut at its edge.", kind: "natural", timeOfDay: "dawn", paletteGroup: "ember", scale: "vast" },
      { name: "The instrument hall", oneLine: "A long hall of telescopes on iron stands under hanging bulbs.", kind: "built", timeOfDay: "night", paletteGroup: "frost", scale: "room" },
    ],
    palette: [
      { name: "steel blue", role: "the cold", group: "frost" },
      { name: "brass", role: "the dome", group: "frost" },
      { name: "amber", role: "the bulbs", group: "ember" },
      { name: "ash grey", role: "the ice", group: "ember" },
    ],
    paletteArc: [{ sectionIndex: 0, group: "frost" }],
    medium: { family: "photographic", phrase: "photographic film still, crisp and cold" },
    capture: null,
    castForm: "human",
    cast: [{ characterId: CAST_IDS.human, form: "a woman", why: "she is the only watcher" }],
    keyFrames: [
      keyFrame("Watching", 1, "The brass dome", "cast", CAST_IDS.human, "medium", "The woman in three-quarter view at the left third of the frame, her eyes on the open shutter, cold starlight across one cheek."),
      keyFrame("The hall", 0, "The instrument hall", "none", null, "wide", "The instrument hall at night, rows of telescopes on iron stands, bulbs hanging in a line toward the far door."),
      keyFrame("Eyepiece", 2, "The instrument hall", "none", null, "fill", "A single brass eyepiece fills the entire frame from edge to edge at very close range."),
      keyFrame("First light", 3, "The frozen reservoir", "none", null, "open", "Dawn over the frozen reservoir, pylons in a long curve, the observatory dome small on the far ridge."),
    ],
    risks: [{ what: "Brass and ice may read as a museum rather than a night.", axis: "world" }],
    ...spectacleOf("A"),
  };
}

/*
 * WHAT THE MUSIC DOES TO EACH STUB PITCH (the wow lab, 2026-09-25): set pieces
 * in the fixture song's two highest energy ranks (sections 0 and 1: its ranks
 * are index + 1), every measured layer and the notes' "lead voice" as a thing,
 * and an escalation. A pitch without them is asked again once.
 */
const STUB_SPECTACLE = {
  A: {
    setPieces: [
      { sectionIndex: 0, name: "The shutter opens", kind: "ignite", placeName: "The brass dome", substrate: "the dome shutter", change: "The dome shutter is now wide open and cold starlight falls in a hard white band across the brass floor." },
      { sectionIndex: 1, name: "Frost climbs", kind: "gather", placeName: "The instrument hall", substrate: "the iron stands", change: "White frost now climbs the iron stands and the telescope barrels in feathered sheets, the bulbs rimmed with ice." },
      { sectionIndex: 3, name: "The ice breaks", kind: "burst", placeName: "The frozen reservoir", substrate: "the reservoir ice", change: "The ice of the reservoir has now broken into great plates, pale gold light lying in the open water between them." },
    ],
    layersVisible: [
      { layer: "drums", thing: "hard white starlight flickering across the brass plates of the dome" },
      { layer: "lowHits", thing: "frost splitting outward across the reservoir ice in long white lines" },
      { layer: "sub", thing: "the whole dome trembling, dust falling from its riveted seams" },
      { layer: "lead voice", thing: "a thin beam of starlight crossing the dome from the open shutter" },
    ],
    escalation: { scale: "one eyepiece, then the hall, then the whole reservoir", colour: "brass in the dark, then hard white starlight, then pale gold at dawn", cutRate: "slow in the hall, quick under the open shutter" },
  },
  B: {
    setPieces: [
      { sectionIndex: 0, name: "The kiln wakes", kind: "ignite", placeName: "The kiln yard", substrate: "the beehive kiln", change: "The beehive kiln now glows orange from its brick dome to the ground, sparks rising from its chimney into the violet evening." },
      { sectionIndex: 1, name: "Lanterns rise", kind: "rise", placeName: "The drying loft", substrate: "the paper lanterns", change: "Every lantern in the loft is now lit orange and drifting up off its string toward the open roof." },
      { sectionIndex: 3, name: "The pond fills", kind: "gather", placeName: "The reed marsh", substrate: "the still pond", change: "A hundred lit lanterns now drift low over the pond, their orange spread across the dark water between the reeds." },
    ],
    layersVisible: [
      { layer: "drums", thing: "sparks thrown up from the kiln chimney in bright bursts" },
      { layer: "lowHits", thing: "clay dust shaken off the stacked pots in low clouds" },
      { layer: "sub", thing: "the pond surface standing up in slow ripples around the reeds" },
      { layer: "lead voice", thing: "a paper lantern rising from the kiln, the size of a pot" },
    ],
    escalation: { scale: "one pot, then the yard, then the whole marsh", colour: "cold terracotta, then kiln orange, then lantern orange over violet", cutRate: "held in the yard, quicker as the lanterns rise" },
  },
  C: {
    setPieces: [
      { sectionIndex: 0, name: "Current rises", kind: "ignite", placeName: "The pylon orchard", substrate: "the lattice pylons", change: "Cyan current now climbs every pylon from the ground to its top, and the slack cables between them glow cyan along their length." },
      { sectionIndex: 1, name: "The orchard lights", kind: "gather", placeName: "The pylon orchard", substrate: "the top arms of the pylons", change: "Every pylon now carries a cluster of small cyan lamps along its top arms, the whole orchard lit row after row." },
      { sectionIndex: 2, name: "The river runs", kind: "rise", placeName: "The cable river", substrate: "the bundled cable", change: "Cyan current now races along the whole length of the cable river, lighting the hills on both banks." },
    ],
    layersVisible: [
      { layer: "drums", thing: "cyan current flashing up the lattice pylons from the ground" },
      { layer: "lowHits", thing: "red lamps flaring on the relay tower" },
      { layer: "sub", thing: "the black plain shuddering, cable swinging between the pylons" },
      { layer: "lead voice", thing: "a thread of cyan current climbing a pylon" },
    ],
    escalation: { scale: "one pylon, then the orchard, then the river and the tower", colour: "ultramarine dark, then cyan current, then red at the tower", cutRate: "slow in the orchard, quick along the river" },
  },
};

function spectacleOf(letter) {
  return structuredClone(STUB_SPECTACLE[letter]);
}

export function pitchB() {
  return {
    letter: "B",
    title: "Paper Kiln",
    logline: "A potter's yard fires its lanterns one by one as the song rises.",
    idea: "A watercolour yard of beehive kilns beside a reed marsh. The lanterns dry in a loft and are lit at the peak, drifting over the pond.",
    visualLaw: "Something is always being fired or lit.",
    structure: { name: "firing", meaning: "cold clay to lit lantern" },
    voice: { family: "ember", phrase: "a paper lantern rising from the kiln", sizeAnchor: "the size of a pot", behaviour: "rises on the long notes" },
    worldSentence: "A potter's yard of beehive kilns, clay pots and paper lanterns beside a reed marsh.",
    anchors: ["beehive kiln", "paper lanterns", "reeds"],
    places: [
      { name: "The kiln yard", oneLine: "A yard of stacked clay pots around a beehive kiln glowing orange.", kind: "built", timeOfDay: "dusk", paletteGroup: "kiln", scale: "room" },
      { name: "The reed marsh", oneLine: "Tall reeds bending over a still pond under a violet evening.", kind: "natural", timeOfDay: "dusk", paletteGroup: "dusk", scale: "vast" },
      { name: "The drying loft", oneLine: "A timber loft of paper lanterns hung to dry on strings.", kind: "built", timeOfDay: "night", paletteGroup: "kiln", scale: "close" },
    ],
    palette: [
      { name: "terracotta", role: "the clay", group: "kiln" },
      { name: "orange", role: "the kiln mouth", group: "kiln" },
      { name: "violet", role: "the evening", group: "dusk" },
      { name: "sage", role: "the reeds", group: "dusk" },
    ],
    paletteArc: [{ sectionIndex: 3, group: "kiln" }],
    medium: { family: "painted", phrase: "watercolour" },
    capture: "soft bleeding edges, granulated pigment, rough paper tooth",
    castForm: "drawn",
    cast: [{ needs: "a drawn version of Wren", why: "the library holds her only as a photograph" }],
    keyFrames: [
      keyFrame("The yard", 0, "The kiln yard", "none", null, "wide", "The kiln yard at dusk, stacked clay pots leading toward the glowing mouth of the beehive kiln."),
      keyFrame("Lanterns", 1, "The drying loft", "none", null, "medium", "Paper lanterns hung in rows across the drying loft, each one glowing faintly orange."),
      keyFrame("One pot", 2, "The kiln yard", "none", null, "fill", "A cracked clay pot fills the entire frame from edge to edge at very close range."),
      keyFrame("Release", 3, "The reed marsh", "none", null, "open", "The reed marsh at dusk, reeds bending in a slow wave, a single lantern drifting above the pond."),
    ],
    risks: [{ what: "Watercolour may soften the peak into mush.", axis: "medium" }],
    ...spectacleOf("B"),
  };
}

export function pitchC() {
  return {
    letter: "C",
    title: "Signal Orchard",
    logline: "Current grows through a field of pylons like sap through an orchard.",
    idea: "An abstract plain of lattice pylons planted in rows. Current rises through them with the beat, and a small being of light tends the rows.",
    visualLaw: "Every line in the frame carries current.",
    structure: { name: "growth", meaning: "dark field to a lit orchard" },
    voice: { family: "current", phrase: "a thread of cyan current running up the pylons", sizeAnchor: "as tall as a pylon", behaviour: "runs faster on the peak" },
    worldSentence: "A plain of lattice pylons and bundled cable where current climbs through the steel.",
    anchors: ["lattice pylons", "bundled cable"],
    places: [
      { name: "The pylon orchard", oneLine: "Rows of lattice pylons planted in long lines on a black plain.", kind: "built", timeOfDay: "night", paletteGroup: "signal", scale: "vast" },
      { name: "The cable river", oneLine: "A river of bundled cable winding between dark hills.", kind: "abstract", timeOfDay: "night", paletteGroup: "signal", scale: "vast" },
      { name: "The relay tower", oneLine: "One tall relay tower with red lamps near its top.", kind: "built", timeOfDay: "night", paletteGroup: "pulse", scale: "close" },
    ],
    palette: [
      { name: "cyan", role: "the current", group: "signal" },
      { name: "ultramarine", role: "the field", group: "signal" },
      { name: "red", role: "the lamps", group: "pulse" },
      { name: "ink black", role: "the plain", group: "pulse" },
    ],
    paletteArc: [{ sectionIndex: 2, group: "pulse" }],
    medium: { family: "abstract", phrase: "luminous vector lines on a deep field" },
    capture: "glowing strokes, clean hard edges, a soft halo around each line",
    castForm: "light-being",
    cast: [{ characterId: CAST_IDS.wisp, form: "a small being of light", why: "the orchard's keeper is made of the same current" }],
    keyFrames: [
      keyFrame("Keeper", 1, "The pylon orchard", "cast", CAST_IDS.wisp, "medium", "The being of light at the right third of the frame, drifting between the pylons, cyan current running up the lattice beside it."),
      keyFrame("Rows", 0, "The pylon orchard", "none", null, "wide", "Rows of lattice pylons across the black plain, their tops catching a faint cyan glow."),
      keyFrame("River", 2, "The cable river", "none", null, "open", "The cable river winding between dark hills, current racing along its length."),
      keyFrame("Tower", 3, "The relay tower", "none", null, "medium", "The relay tower against the night, its red lamps blinking near the top."),
    ],
    risks: [{ what: "Vector lines may read as a screensaver.", axis: "medium" }],
    ...spectacleOf("C"),
  };
}

export function lookAnswer(overrides = {}) {
  return { pitches: [pitchA(), pitchB(), pitchC()], chosen: null, ...overrides };
}

export function styleAnswerForC(overrides = {}) {
  return {
    styleName: "Current field",
    world: "A plain of lattice pylons and bundled cable where current climbs through the steel.",
    lightLaw: "Deep dark with thin bright lines; the dark stays open.",
    lightArc: {
      start: "ultramarine dark over the plain, the pylons unlit",
      setPieces: [
        { name: "Current rises", adds: "cyan current along every pylon and cable" },
        { name: "The orchard lights", adds: "small cyan lamps along the top arms of the pylons" },
        { name: "The river runs", adds: "cyan light racing along the cable river" },
      ],
      turn: "",
    },
    grade: "high contrast, glowing, clean",
    formatTags: "vector illustration, glowing lines",
    treatment: "",
    paletteGroups: [
      {
        id: "signal",
        names: ["cyan", "ultramarine"],
        groupPhrase: "cyan current over ultramarine",
        finishSentence: "Luminous vector lines on a deep field, glowing strokes of cyan current over ultramarine, high contrast and clean, the dark open and even between the lines.",
      },
      {
        id: "pulse",
        names: ["red", "ink black"],
        groupPhrase: "red lamps on ink black",
        finishSentence: "Luminous vector lines on a deep field, glowing strokes of red lamp light on ink black, high contrast and clean, one warm glow against the cold dark.",
      },
    ],
    pieceRules: {
      maxPeoplePerShot: 1,
      figurelessShare: { min: 0.5, max: 0.7 },
      castSizeFloor: "any",
      headAngles: [{ turn: "three-quarter-right", weight: 1 }],
      toCameraShare: 0,
      placementMix: { left: 0.4, right: 0.4, centre: 0.2 },
      inFrameGazeShare: 0.7,
      actionsAllowed: ["drifts"],
      actionsForbidden: ["runs"],
      moodsForbidden: [],
      imageryForbidden: ["lightning"],
      allowLettering: false,
      sizeMix: { wide: 0.4, medium: 0.3, detail: 0.3 },
      hard: [],
      source: { figurelessShare: "artist" },
    },
    sketch: { medium: "colour-illustration", engine: "quick", fidelity: "drawn", figures: "wisps" },
    pacing: {
      byClass: {
        sparse: { barsPerCut: [4], weights: [1] },
        build: { barsPerCut: [2, 4], weights: [0.5, 0.5] },
        full: { barsPerCut: [2], weights: [1] },
        stop: { barsPerCut: [2], weights: [1] },
      },
      withinSection: "brain",
      crossBoundary: false,
    },
    ...overrides,
  };
}

export function presenceAnswerForC(overrides = {}) {
  return {
    embodiment: "light-being",
    people: [{ characterId: CAST_IDS.wisp, pronoun: "it", form: "a small being of light", wardrobe: null, relativeScale: "small against the pylons" }],
    nonPerson: [{ name: "the lead voice", renderedAs: "a thread of cyan current climbing a pylon", phrases: ["current climbing the lattice"] }],
    ...overrides,
  };
}

/** A valid place for whichever place the prompt names. */
export function placeAnswer(messages, extra = {}) {
  const user = messages.find((message) => message.role === "user").content;
  const json = /=== THE PLACE ===\n(\{[\s\S]*?\n\})/.exec(user)[1];
  const place = JSON.parse(json);
  return {
    name: place.name,
    kind: place.kind,
    paragraph:
      `${place.name} at night, a broad black plain crossed by a gravel track, a steel fence and a low concrete hut, `
      + "red lamps glowing along the far ridge, lattice towers standing in long rows toward dark hills.",
    practicalLights: ["red lamps"],
    furniture: ["gravel track", "steel fence", "concrete hut"],
    timeOfDay: "night",
    paletteGroupId: place.paletteGroup,
    surfaces: ["dry"],
    allowedSections: [],
    facets: [{ id: "hut", subject: "the concrete hut", paragraph: "The low concrete hut beside the steel fence, a red lamp glowing above its door, gravel scattered at its step, cable running from its roof toward the nearest tower." }],
    ...extra,
  };
}

export function propsAnswer(placeIds) {
  return {
    props: [
      { id: "red-lamp", phrase: "a red lamp blinking on a pylon", sizeAnchor: "the size of a fist", allowedPlaceIds: placeIds.slice(0, 2), maxShare: 0.2, kind: "light", nearHead: "never" },
      { id: "cable-coil", phrase: "a coil of bundled cable", sizeAnchor: "as wide as a cart wheel", allowedPlaceIds: placeIds, maxShare: 0.15, kind: "object", nearHead: "allowed" },
      { id: "insulator", phrase: "a glass insulator on a steel arm", sizeAnchor: "the size of a cup", allowedPlaceIds: [placeIds[0]], maxShare: 0.1, kind: "object", nearHead: "allowed" },
    ],
  };
}

const userOf = (messages) => messages.find((message) => message.role === "user").content;

/** The stub's story object, section by section: a loose heap that ends strung up the pylon. */
export const CABLE_STATES = Object.freeze([
  "a loose heap of bundled cable",
  "a coil wound halfway round its drum",
  "a tight coil full on its drum",
  "the cable strung taut up the pylon",
]);

/* The stub's set pieces, one per section: a headline at the fixture song's peaks (sections 0 and 1), small after. */
const STUB_SECTION_SET_PIECES = [
  { name: "Current climbs", kind: "ignite", scale: "headline", idea: "Cyan current climbs every pylon from the ground to its top." },
  { name: "Lamps gather", kind: "gather", scale: "headline", idea: "Small cyan lamps gather along the top arms of the pylons, row after row." },
  { name: "A spark", kind: "burst", scale: "small", idea: "One spark bursts from a cable joint." },
  { name: "The hut lights", kind: "rise", scale: "small", idea: "A red glow rises inside the concrete hut and spills out of its door across the gravel." },
];

/** The section indexes the song map lists, and the place ids the section-plan prompt offers. */
export function sectionPlanAnswer(messages, perSection = () => ({})) {
  const user = userOf(messages);
  const sections = [...user.matchAll(/^- Section (\d+) ·/gm)].map((match) => Number(match[1]));
  /* The song's two highest energy ranks, read off the song map: those sections get a headline set piece. */
  const ranks = new Map([...user.matchAll(/^- Section (\d+) ·[^\n]*\(rank (\d+)\)/gm)].map((match) => [Number(match[1]), Number(match[2])]));
  const topRanks = [...new Set(ranks.values())].sort((a, b) => a - b).slice(0, 2);
  const block = user.split("=== THIS PIECE'S PLACES (by id) ===")[1]?.split("===")[0] ?? "";
  const places = [...block.matchAll(/^- ([a-z0-9-]+) ·/gm)].map((match) => match[1]);
  return {
    storyObject: "cable-coil",
    sections: sections.map((sectionIndex) => {
      const placeId = places[sectionIndex % places.length];
      const piece = STUB_SECTION_SET_PIECES[sectionIndex % STUB_SECTION_SET_PIECES.length];
      return {
        sectionIndex,
        /* The long last section spreads over every place, so none holds most of the song (PLACE-SHARE). */
        placeIds: sectionIndex === sections.length - 1 && places.length > 1 ? [placeId, ...places.filter((id) => id !== placeId)] : [placeId],
        facetIds: [],
        energyRole: "build",
        lane: "i2v",
        setPiece: { ...piece, scale: topRanks.includes(ranks.get(sectionIndex)) ? "headline" : "small", placeId, facetId: null },
        slotCount: 2,
        intent: `Part ${sectionIndex} of the night: the current climbs and the rows answer it.`,
        propStates: [{ propId: "cable-coil", state: CABLE_STATES[Math.min(sectionIndex, CABLE_STATES.length - 1)] }],
        ...perSection(sectionIndex),
      };
    }),
  };
}

/** What a shots prompt offers: its section, slots, places (with furniture and lights) and cast. */
export function shotsPromptFacts(messages) {
  const user = userOf(messages);
  const sectionIndex = Number(/^SECTION INDEX: (\d+)$/m.exec(user)?.[1] ?? 0);
  const slotsLine = /^THE SLOTS \(one shot each, in this order\): (.*)\.$/m.exec(user)?.[1] ?? "";
  const slots = [...slotsLine.matchAll(/(\d+) \(/g)].map((match) => Number(match[1]));
  const places = [...user.matchAll(/^- PLACE ([^ ]+) \| [^|]+ \| [^|]+ \| furniture: ([^|]*) \| lights: ([^|]*) \|/gm)].map((match) => ({
    id: match[1],
    furniture: match[2].trim() === "none" ? [] : match[2].split(";").map((entry) => entry.trim()),
    lights: match[3].trim() === "none" ? [] : match[3].split(";").map((entry) => entry.trim()),
  }));
  const cast = [...user.matchAll(/^- CAST ([^:]+): /gm)].map((match) => match[1]);
  const retakeLine = /holding ONLY slots ([\d, ]+), each/.exec(user)?.[1];
  const retakeSlots = retakeLine ? retakeLine.split(",").map((entry) => Number(entry.trim())) : null;
  const storyObject = /^STORY OBJECT: (\S+)$/m.exec(user)?.[1] ?? null;
  const storyChanges = /In THIS section (?:it becomes|its set piece makes it):/.test(user);
  /* The set piece's two slots, as the section block names them: the opening the writer writes, the landing code writes. */
  const opening = /^Slot (\d+) is the set piece's OPENING, in [^(]*\(placeId "([^"]+)"(?:, facetId "([^"]+)")?/m.exec(user);
  const setPiece = opening ? { slot: Number(opening[1]), placeId: opening[2], facetId: opening[3] ?? null } : null;
  return { sectionIndex, slots, places, cast, retakeSlots, storyObject, storyChanges, setPiece };
}

/**
 * The stub's event for a set piece's opening: a glow arriving in the place's
 * third piece of furniture, every other thing kept, written the Worlds' way.
 * It names no colour, so it is in every place's palette (P16).
 */
export function stubEvent(place) {
  return {
    change: `A bright glow now burns inside the ${place.furniture[2] ?? place.furniture[0]} and shines out of its door across the ${place.furniture[0]}.`,
    keeps: [`the ${place.furniture[1]}`, `the ${place.furniture[0]}`],
    motion: `A faint glow gathers behind the door of the ${place.furniture[2] ?? place.furniture[0]}, grows until the door frame burns bright, then light spills out across the ${place.furniture[0]} and climbs the ${place.furniture[1]}, and the cable strung overhead catches the glow along its whole length.`,
    after: `Light flickers along the ${place.furniture[1]}.`,
  };
}

/** One valid Shot Spec for a slot: an empty open view, or the cast member turned toward a piece of the place. */
export function shotSpec(facts, slot, extra = {}) {
  const place = facts.places[slot % facts.places.length];
  const base = {
    sectionIndex: facts.sectionIndex,
    slot,
    beat: `Beat ${facts.sectionIndex}.${slot}`,
    placeId: place.id,
    facetId: null,
    /* A section that changes the story object shows it in its first slot (STORY-UNSEEN). */
    props: slot === 0 && facts.storyObject && facts.storyChanges ? [facts.storyObject] : [],
    action: null,
    lane: "i2v",
  };
  if (slot % 2 === 1 && facts.cast.length) {
    return {
      ...base,
      presence: { kind: "cast", characterId: facts.cast[0], wardrobe: "upper" },
      frame: { kind: "size", size: "medium" },
      placement: "right",
      head: "three-quarter-left",
      gazeTarget: place.furniture[1],
      words: `It drifts slowly along the ${place.furniture[1]}, current climbing the lattice beside it in section ${facts.sectionIndex}.`,
      motion: { subject: "it drifts a little closer", envStems: ["current climbs the lattice"], move: "push-in", destination: place.furniture[1] },
      ...extra,
    };
  }
  return {
    ...base,
    presence: { kind: "none" },
    frame: { kind: "open", distance: "wide" },
    placement: "unset",
    head: null,
    gazeTarget: null,
    words: `the ${place.furniture[0]} running between rows of lattice towers, cable strung low overhead, slot ${slot} of section ${facts.sectionIndex}.`,
    motion: { subject: null, envStems: ["current climbs the lattice"], move: "pull-back", destination: place.furniture[0] },
    ...extra,
  };
}

export function shotsAnswer(messages, extraBySlot = () => ({})) {
  const facts = shotsPromptFacts(messages);
  const slots = facts.retakeSlots ?? facts.slots;
  const piece = facts.setPiece;
  return {
    shots: slots.map((slot) => {
      /* A set piece: its opening in its own place, with the event; its landing, the placeholder code answers. */
      if (piece && slot === piece.slot + 1) return { slot, landingOf: piece.slot, ...extraBySlot(slot) };
      if (piece && slot === piece.slot) {
        const place = facts.places.find((candidate) => candidate.id === piece.placeId) ?? facts.places[0];
        return shotSpec({ ...facts, places: [place] }, 0, {
          slot,
          facetId: piece.facetId,
          presence: { kind: "none" },
          frame: { kind: "open", distance: "wide" },
          placement: "unset",
          head: null,
          gazeTarget: null,
          event: stubEvent(place),
          ...extraBySlot(slot),
        });
      }
      return shotSpec(facts, slot, extraBySlot(slot));
    }),
  };
}

/** A revision: the spec the prompt shows, with its words rewritten plainly. */
export function reviseAnswer(messages, change = (spec) => spec) {
  const user = userOf(messages);
  const json = /=== THE SHOT AS PLANNED ===\n(\{[\s\S]*?\n\})/.exec(user)[1];
  return { shot: change(JSON.parse(json)) };
}

export const DEFAULT_ANSWERS = {
  "song-notes": (messages) => notesAnswer(messages),
  look: () => lookAnswer(),
  "design-style": () => styleAnswerForC(),
  "design-presence": () => presenceAnswerForC(),
  "design-place": (messages) => placeAnswer(messages),
  "section-plan": (messages) => sectionPlanAnswer(messages),
  shots: (messages) => shotsAnswer(messages),
  "revise-panel": (messages) => reviseAnswer(messages, (spec) => ({ ...spec, words: spec.words.replace(/,? ?holding[^,.]*/i, "") })),
};
