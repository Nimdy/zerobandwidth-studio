import assert from "node:assert/strict";
import { test } from "node:test";
import { register } from "node:module";
import {
  castingProposalMessages,
  castingCritiqueMessages,
  styleTagsMessages,
  storyboardPanelsMessages,
  worldConceptMessages,
  worldConceptCritiqueMessages,
  dpPassMessages,
  storyboardStyleContractMessages,
  characterDescriptionMessages,
  treatmentCardMessages,
  styleSubjectMessages,
  storyboardOutlineMessages,
  storyboardDraftMessages,
  itemDescriptionMessages,
  locationDescriptionMessages,
  brainstormMessages,
} from "@/lib/brain/prompts";
import { parseCastingProposal, designCastingConcepts } from "@/lib/projects/casting-concepts";
import { parseWorldConcept, designWorldConcepts } from "@/lib/projects/world-concepts";
import { designTreatmentCard, treatmentCardContext, parseTreatmentCard } from "@/lib/projects/treatment-card";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);
const { POST: suggest } = await import("../app/api/brain/suggest/route.ts");
const { POST: chat } = await import("../app/api/brain/chat/route.ts");

const systemOf = (messages) => messages.find(message => message.role === "system").content;
const userOf = (messages) => messages.find(message => message.role === "user").content;

const castingContext = {
  piece: { name: "An artist's piece" }, card: "", castLimit: 1,
  look: "The artist's selected look", existingCharacters: [], existingLocations: [],
};

test("casting designer and critic preserve human and nonhuman descriptions without prescribing anatomy", () => {
  for (const fixture of [
    { name: "Mara", description: "A photoreal woman with broad shoulders, a square jaw and a silver wool coat." },
    { name: "Thread", description: "A single amber filament folded into a loop, with a frayed trailing strand. Its surface is plain." },
    { name: "Paper", description: "A flat gouache figure, a blue oval above a red rectangle, with visible brush marks." },
  ]) {
    const words = `Keep this description exactly: ${fixture.description}`;
    const proposal = {
      thinking: "Use the artist's own construction.",
      people: [{ ...fixture, role: "The subject", picture: fixture.description }], places: [],
    };
    for (const messages of [
      castingProposalMessages({ ...castingContext, words }),
      castingCritiqueMessages({ castLimit: 1, proposal, words, look: castingContext.look, card: "" }),
    ]) {
      assert.ok(userOf(messages).includes(words), "the literal artist description reaches both roles");
      assert.match(systemOf(messages), /Preserve the artist's explicit description verbatim/);
      assert.match(systemOf(messages), /An unspecified feature stays unspecified/);
      assert.doesNotMatch(systemOf(messages), /FIRST SENTENCE.*sex|a man's broad shoulders|a woman's narrow shoulders/i,
        "gender stereotypes must not replace an artist's human or nonhuman construction");
      assert.doesNotMatch(systemOf(messages), /core emblem|tail of ribbons|secondary glyphs|facing the viewer/,
        "every subject must not inherit one earlier character's body or pose");
    }
  }
});

test("character suggestions preserve a supplied nonhuman description without a human exemplar or automatic parts", () => {
  const current = "One amber loop, frayed at one end.";
  const note = "Keep this description; vary only the amber brightness.";
  const messages = characterDescriptionMessages({ name: "Thread", fields: { Material: "filament" }, current, note });
  assert.ok(userOf(messages).includes(current));
  assert.ok(userOf(messages).includes(note));
  assert.match(systemOf(messages), /Do not fill unspecified features unless the artist asks/);
  assert.match(systemOf(messages), /Preserve the current description except for the requested changes/);
  assert.doesNotMatch(systemOf(messages), /athletic woman|high ponytail|Single person only|Fill tasteful gaps/);
});

test("item and location suggestions retain authored context without a studio or cinematic scenery template", () => {
  const current = "A flat black room containing two red paper figures. The word HOME floats above them.";
  const note = "Keep the figures, lettering and empty flat space; no furniture or weather.";
  for (const messages of [
    itemDescriptionMessages({ name: "Home", type: "motif", current, note }),
    locationDescriptionMessages({ name: "Home", fields: { Material: "ink on paper" }, current, note }),
  ]) {
    assert.ok(userOf(messages).includes(current));
    assert.ok(userOf(messages).includes(note));
    assert.match(systemOf(messages), /Preserve the current description except for the requested changes/);
    assert.match(systemOf(messages), /Do not add unrequested scenery, lighting, weather or people/);
    assert.doesNotMatch(systemOf(messages), /clean, studio-style reference|No people in locations|2-3 texture details|coastal road|Under 40 words/);
  }
  assert.doesNotMatch(userOf(locationDescriptionMessages({})), /propose a cinematic location/);
});

test("brainstorming retains agreed descriptions above forty words and does not force compression", () => {
  const current = Array.from({ length: 60 }, (_, i) => `authored-${i}`).join(" ");
  const note = "Preserve all sixty labels exactly; change only their order if requested.";
  for (const topic of ["character", "location"]) {
    const messages = brainstormMessages({ topic, fields: { Material: "flat ink" }, current, history: [{ role: "user", content: note }] });
    assert.ok(systemOf(messages).includes(current));
    assert.ok(messages.some(message => message.role === "user" && message.content === note));
    assert.match(systemOf(messages), /Preserve agreed wording and details; do not compress them to a word quota/);
    assert.match(systemOf(messages), /SUGGESTION:/);
    assert.doesNotMatch(systemOf(messages), /under 40 words|push the idea somewhere visual/);
  }
});

test("mounted library suggestion and chat route owners carry literal authored material through the brain boundary", async t => {
  assert.ok(process.env.ZB_TEST_PROJECT_DATA_DIR && process.env.ZB_TEST_INGREDIENTS_DATA_DIR);
  const current = Array.from({ length: 60 }, (_, i) => `authored-${i}`).join(" ");
  const note = "Keep every detail and the people in the place; make no other changes.";
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const pathname = new URL(url).pathname;
    if (pathname === "/props") return Response.json({ default_generation_settings: { n_ctx: 16384 } });
    if (pathname === "/tokenize") return Response.json({ tokens: [1, 2, 3] });
    assert.equal(pathname, "/v1/chat/completions");
    const body = JSON.parse(init.body);
    calls.push(body.messages);
    const content = body.messages[0].content.includes("SUGGESTION:") ? `Retained.\nSUGGESTION: ${current}` : JSON.stringify({ description: current, alternates: [] });
    return Response.json({ choices: [{ message: { content } }] });
  });
  for (const kind of ["item-description", "location-description"]) {
    const response = await suggest(new Request("http://sandbox/api/brain/suggest", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind, context: { current, note } }) }));
    assert.equal(response.status, 200);
    assert.equal((await response.json()).result.description, current);
  }
  const response = await chat(new Request("http://sandbox/api/brain/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ topic: "location", current, fields: {}, messages: [{ role: "user", content: note }] }) }));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).suggestion, current);
  assert.equal(calls.length, 3);
  for (const messages of calls) {
    assert.ok(messages.some(message => message.content.includes(current)));
    assert.ok(messages.some(message => message.content.includes(note)));
  }
  for (const messages of calls.slice(0, 2)) assert.match(systemOf(messages), /Preserve the current description except for the requested changes/);
  assert.match(systemOf(calls[2]), /Preserve agreed wording and details; do not compress them to a word quota/);
});

test("the treatment card and both writers preserve a concise single-colour static treatment", async () => {
  const words = "Stillness. A red square, flat on black; two red lamps. The painted word REST stays visible. No change in mood.";
  const look = "Red ink on black paper.";
  const raw = {
    logline: "Stillness.", frames: ["Opening", "Held", "Held again", "End"].map(title => ({ title, picture: "Red square. REST." })),
    arc: [{ movement: "Held", emotion: "Calm", seconds: 0 }], palette: [{ hex: "#ff0000", role: "square, lettering and lamps" }],
  };
  let calls = 0;
  const card = await designTreatmentCard({ words, look, piece: { name: "Rest", castPolicy: "none" }, chat: async messages => {
    calls++;
    assert.ok(userOf(messages).includes(words));
    assert.ok(userOf(messages).includes(look));
    assert.match(systemOf(messages), /Static, looping and abstract treatments are valid/);
    assert.match(systemOf(messages), /Preserve explicitly authored colours, lettering, lighting and construction/);
    assert.doesNotMatch(systemOf(messages), /one light source|no colour words|state their clothing and hair|3-6 colours|Not a mood/);
    return JSON.stringify(raw);
  } });
  assert.equal(calls, 1);
  assert.ok(card);
  assert.equal(card.logline, raw.logline);
  assert.deepEqual(card.frames, raw.frames);
  assert.deepEqual(card.arc, raw.arc);
  assert.deepEqual(card.palette, raw.palette);
  for (const audience of ["outline", "panels"]) {
    const context = treatmentCardContext(card, audience);
    assert.ok(context.includes("#ff0000 -- square, lettering and lamps"));
    assert.ok(context.includes("Red square. REST."));
    assert.doesNotMatch(context, /never name one|What the light is for/);
  }
});

test("concise treatment cards still require typed nonempty fields and retain format and size bounds", () => {
  const raw = { logline: "Stillness", frames: Array.from({ length: 4 }, (_, i) => ({ title: String(i), picture: "Red" })), arc: [{ movement: "Held", emotion: "Calm", seconds: 0 }], palette: [{ hex: "#ff0000", role: "square" }] };
  assert.ok(parseTreatmentCard(raw, "a".repeat(64)));
  for (const bad of [undefined, null, {}, [], 12, "", " \n "]) {
    assert.equal(parseTreatmentCard({ ...raw, logline: bad }, "a".repeat(64)), null);
    for (const key of ["title", "picture"]) assert.equal(parseTreatmentCard({ ...raw, frames: raw.frames.map(frame => ({ ...frame, [key]: bad })) }, "a".repeat(64)), null);
    for (const key of ["movement", "emotion"]) assert.equal(parseTreatmentCard({ ...raw, arc: [{ ...raw.arc[0], [key]: bad }] }, "a".repeat(64)), null);
    for (const key of ["hex", "role"]) assert.equal(parseTreatmentCard({ ...raw, palette: [{ ...raw.palette[0], [key]: bad }] }, "a".repeat(64)), null);
  }
  assert.equal(parseTreatmentCard({ ...raw, frames: raw.frames.slice(0, 3) }, "a".repeat(64)), null);
  assert.equal(parseTreatmentCard({ ...raw, arc: [] }, "a".repeat(64)), null);
  assert.equal(parseTreatmentCard({ ...raw, palette: [] }, "a".repeat(64)), null);
  const bounded = parseTreatmentCard({ ...raw, logline: "x".repeat(300), frames: Array.from({ length: 5 }, () => ({ title: "t".repeat(100), picture: "p".repeat(800) })), arc: Array.from({ length: 15 }, () => ({ movement: "m".repeat(100), emotion: "e".repeat(150), seconds: 40 })), palette: Array.from({ length: 9 }, (_, i) => ({ hex: `#00000${i}`, role: "r".repeat(150) })) }, "a".repeat(64), { targetSeconds: 20 });
  assert.deepEqual([bounded.logline.length, bounded.frames.length, bounded.frames[0].title.length, bounded.frames[0].picture.length, bounded.arc.length, bounded.arc[0].movement.length, bounded.arc[0].emotion.length, bounded.palette.length, bounded.palette[0].role.length], [240, 4, 60, 700, 12, 80, 120, 6, 100]);
  assert.equal(bounded.arc[0].seconds, null);
});

test("test-scene suggestions keep artist scenes and notes ahead of sampled inspiration", () => {
  const current = "A figure stands motionless in a rain-wet alley under three lamps.";
  const note = "Keep this scene and its figure. Test the red paper style; preserve the lettering.";
  for (const authored of [{ current }, { note }, { current, note }]) {
    const messages = styleSubjectMessages({ name: "Red paper", tags: "flat, red", world: "SAMPLED WORLD", figure: "SAMPLED FIGURE", ...authored });
    if (authored.current) assert.ok(userOf(messages).includes(current));
    if (authored.note) assert.ok(userOf(messages).includes(note));
    assert.doesNotMatch(userOf(messages), /SAMPLED WORLD|SAMPLED FIGURE/);
    assert.match(systemOf(messages), /Preserve the current scene except for the changes the artist requests/);
    assert.doesNotMatch(systemOf(messages), /must contain FOUR|CHANGE WHO IS THERE|Give the figure something to be DOING|Avoid: rain/);
  }
  const blank = styleSubjectMessages({ world: "SAMPLED WORLD", figure: "SAMPLED FIGURE" });
  assert.match(userOf(blank), /Optional inspiration.*SAMPLED WORLD/s);
  assert.ok(userOf(blank).includes("SAMPLED FIGURE"));
});

test("outline and draft writers retain an intentionally static looping piece without an imposed dramatic arc", () => {
  const concept = "Repeat the same still red square for the whole piece. No peak, no new location, no camera motion.";
  const card = "Emotional arc: calm throughout. Palette: red square on black.";
  for (const messages of [
    storyboardOutlineMessages({ concept, sceneCount: 4 }),
    storyboardOutlineMessages({ concept, sceneCount: 4, card }),
    storyboardDraftMessages({ concept, kind: "visual", targetSeconds: 40, blocks: Array.from({ length: 4 }, (_, i) => ({ start: String(i * 10), end: String((i + 1) * 10), energy: "steady" })) }),
  ]) {
    assert.ok(userOf(messages).includes(concept));
    assert.match(systemOf(messages), /Preserve deliberate repetition, stillness and loops/);
    assert.doesNotMatch(systemOf(messages), /SCENES MUST DIFFER|Open low, build, peak|Escalate with the energy arc|ONE continuous camera move/);
    assert.match(systemOf(messages), /EXACTLY 4 scenes/);
  }
  assert.ok(userOf(storyboardOutlineMessages({ concept, sceneCount: 4, card })).includes(card));
});

test("look proposals keep requested colour and spatial treatment instead of imposing a graphite split", () => {
  const concept = "A red paper world, flat and tilted, with two coloured lights; retain the painted caption.";
  const messages = storyboardStyleContractMessages({ concept, direction: "faithful" });
  assert.ok(userOf(messages).includes(concept));
  assert.match(systemOf(messages), /Keep colours attached to the things the artist assigns them to/);
  assert.match(systemOf(messages), /The artist's explicit choices take precedence over the proposed direction/);
  assert.doesNotMatch(systemOf(messages), /must never name a colour|here and only here|most boards are drawn in graphite/);
  for (const field of ["world", "staging", "light", "filmLook"]) assert.ok(systemOf(messages).includes(`"${field}": string`));
});

test("concise proposal parsers retain required text, type checks, caps and casting limits", () => {
  const subject = { name: "Loop", role: "Signal", description: "Amber", picture: "Black" };
  for (const key of Object.keys(subject)) {
    for (const bad of [undefined, null, 12, {}, [], "", " \n "]) {
      const result = parseCastingProposal({ people: [{ ...subject, [key]: bad }] }, { castLimit: 1 });
      assert.deepEqual(result.people, [], `${key}=${JSON.stringify(bad)} is not a required string`);
      assert.match(result.dropped[0].reason, /nonempty text/);
    }
  }
  const capped = parseCastingProposal({ people: [{ name: "n".repeat(100), role: "r".repeat(300), description: "d".repeat(1300), picture: "p".repeat(800) }] }, { castLimit: 1 }).people[0];
  assert.deepEqual([capped.name.length, capped.role.length, capped.description.length, capped.picture.length], [60, 200, 1200, 700]);
  assert.deepEqual(parseCastingProposal({ people: [subject] }, { castLimit: 0 }).people, []);
  const world = { title: "Space", tags: ["abstract"], target: [], design: "Black", style: ["flat"] };
  for (const key of ["title", "design"]) for (const bad of [undefined, null, 12, {}, [], "", " \n "]) {
    assert.equal(parseWorldConcept({ ...world, [key]: bad }, "faithful"), null, `${key} must be nonempty text`);
  }
  for (const key of ["tags", "style"]) for (const bad of [[], {}, [false, null, 12], "", " \n "]) {
    assert.equal(parseWorldConcept({ ...world, [key]: bad }, "faithful"), null, `${key} must contain a phrase`);
  }
  const longWorld = parseWorldConcept({ ...world, title: "t".repeat(90), design: "d".repeat(1300), tags: Array.from({ length: 9 }, () => "p".repeat(90)), style: Array.from({ length: 15 }, () => "s".repeat(90)) }, "faithful");
  assert.equal(longWorld.title.length, 60);
  assert.equal(longWorld.design.length, 1000);
  assert.equal(longWorld.tags.length, 6);
  assert.equal(longWorld.style.length, 12);
  assert.equal(longWorld.tags[0].length, 80);
});

test("actual casting and world planning callers carry literal intent through both roles and retain concise answers", async () => {
  const description = "A plain amber loop.";
  const words = `Use this exact design: ${description}`;
  const roles = [];
  const cards = await designCastingConcepts({
    ...castingContext, words, castPolicy: "single",
    chat: async (messages, role) => {
      roles.push(role);
      assert.ok(userOf(messages).includes(words));
      assert.match(systemOf(messages), /Preserve the artist's explicit description verbatim/);
      return JSON.stringify({ people: [{ name: "Loop", role: "A signal", description, picture: "Loop on black." }], places: [] });
    },
  });
  assert.deepEqual(roles, ["designer", "critic"]);
  assert.equal(cards.people[0].description, description);
  assert.deepEqual(cards.dropped, []);
  const worldRoles = [];
  const worlds = await designWorldConcepts({
    words: "Unbroken black space.", piece: { name: "Void", castPolicy: "none" }, angles: ["faithful"],
    chat: async (messages, role) => {
      worldRoles.push(role);
      assert.ok(userOf(messages).includes("Unbroken black space."));
      assert.match(systemOf(messages), /Abstract, flat and empty worlds are valid/);
      return JSON.stringify({ title: "Void", design: "Unbroken black space.", tags: ["abstract"], style: ["flat black"] });
    },
  });
  assert.deepEqual(worldRoles, ["designer", "critic"]);
  assert.equal(worlds[0].design, "Unbroken black space.");
});

test("the actual style suggestion route submits artist-directed text without random family competition", async t => {
  assert.ok(process.env.ZB_TEST_PROJECT_DATA_DIR && process.env.ZB_TEST_INGREDIENTS_DATA_DIR);
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const pathname = new URL(url).pathname;
    if (pathname === "/props") return Response.json({ default_generation_settings: { n_ctx: 16384 } });
    if (pathname === "/tokenize") return Response.json({ tokens: [1, 2, 3] });
    assert.equal(pathname, "/v1/chat/completions", "no render or other network route is permitted");
    calls.push(JSON.parse(init.body).messages);
    return Response.json({ choices: [{ message: { content: JSON.stringify({ name: "Daylight", tags: "photorealistic", styleTags: "soft daylight" }) } }] });
  });
  const note = "Keep cinematic photography and film grain.";
  const response = await suggest(new Request("http://sandbox/api/brain/suggest", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: "style-tags", context: { note, current: "photorealistic", currentStyle: "soft daylight" } }) }));
  assert.equal(response.status, 200);
  assert.equal(calls.length, 1);
  assert.ok(userOf(calls[0]).includes(note));
  assert.match(systemOf(calls[0]), /Photorealistic and cinematic treatments are valid choices/);
  assert.doesNotMatch(userOf(calls[0]), /ASSIGNED FORMAT|Optional inspiration/);
  assert.deepEqual(await response.json(), { result: { name: "Daylight", tags: "photorealistic", styleTags: "soft daylight" } });
});

test("actual character and test-scene suggestion routes bind literal authored context without sampled replacements", async t => {
  assert.ok(process.env.ZB_TEST_PROJECT_DATA_DIR && process.env.ZB_TEST_INGREDIENTS_DATA_DIR);
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const pathname = new URL(url).pathname;
    if (pathname === "/props") return Response.json({ default_generation_settings: { n_ctx: 16384 } });
    if (pathname === "/tokenize") return Response.json({ tokens: [1, 2, 3] });
    assert.equal(pathname, "/v1/chat/completions");
    calls.push(JSON.parse(init.body).messages);
    return Response.json({ choices: [{ message: { content: JSON.stringify({ description: "Retained", target: "Unchanged", design: "Retained" }) } }] });
  });
  const current = "An amber loop in a motionless paper world.";
  const note = "Keep the loop and the setting; change only the light to red.";
  for (const kind of ["character-description", "style-subject"]) {
    const response = await suggest(new Request("http://sandbox/api/brain/suggest", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind, context: { current, note, fields: { Material: "amber filament" }, tags: "flat paper" } }) }));
    assert.equal(response.status, 200);
  }
  assert.equal(calls.length, 2);
  for (const messages of calls) {
    assert.ok(userOf(messages).includes(current));
    assert.ok(userOf(messages).includes(note));
    assert.doesNotMatch(userOf(messages), /Optional inspiration|THE SUBJECT, and it is not negotiable/);
  }
  assert.match(systemOf(calls[0]), /Do not fill unspecified features unless the artist asks/);
  assert.match(systemOf(calls[1]), /Preserve the current scene except for the changes the artist requests/);
});

test("concise casting and world designs survive the actual proposal parsers", () => {
  const subject = { name: "Loop", role: "A signal", description: "One amber loop.", picture: "The loop on black." };
  const place = { name: "Space", role: "The whole piece", description: "An empty black field.", picture: "Unbroken black." };
  const parsed = parseCastingProposal({ people: [subject], places: [place] }, { castLimit: 1 });
  assert.deepEqual(parsed.people.map(({ kind, ...rest }) => rest), [subject]);
  assert.deepEqual(parsed.places.map(({ kind, ...rest }) => rest), [place]);
  assert.deepEqual(parsed.dropped, []);
  const world = { title: "Space", tags: ["abstract"], target: [], design: place.description, style: ["flat black"] };
  assert.equal(parseWorldConcept(world, "faithful")?.design, place.description);
});

test("the DP keeps intentionally repeated static cameras and authored motion available", () => {
  const picture = "A flat painted blue oval in an otherwise empty white frame.";
  const motion = "The blue remains still throughout the hold.";
  const messages = dpPassMessages({
    sceneNumber: 1, sceneCount: 1, sceneSetting: "An empty painted field", look: "flat gouache",
    panels: [1, 2].map(index => ({ index, beat: "Held", sketchPrompt: picture, motion, camera: "static", shotSize: "wide", holdSeconds: 12 })),
    cameraMoveIds: ["static", "push-in"], castNames: [],
  });
  assert.match(systemOf(messages), /Preserve intentional stillness and repeated camera moves/);
  assert.doesNotMatch(systemOf(messages), /Never the same move|slideshow|No colour words|has no verb, is weak/);
  assert.match(systemOf(messages), /never rewrite them/);
  assert.match(systemOf(messages), /Exact ids: static, push-in/);
  assert.match(systemOf(messages), /0 to 3 arrows/);
  assert.match(systemOf(messages), /EXACTLY 2 entries/);
  assert.ok(userOf(messages).includes(picture));
  assert.ok(userOf(messages).includes(motion));
});

test("world designer and critic preserve an abstract void or deliberately tilted painted world", () => {
  for (const words of [
    "An abstract indigo cloud without ground, horizon or any figure. Empty intervals matter.",
    "A deliberately tilted flat gouache city with a red sky and sparse unpainted shapes.",
  ]) {
    const concept = { title: "The artist's world", design: words, tags: ["abstract"], target: ["cloud"], style: ["flat paint"], thinking: "", angle: "faithful" };
    for (const messages of [
      worldConceptMessages({ words, piece: { name: "New piece", castPolicy: "none" }, angle: "faithful" }),
      worldConceptCritiqueMessages({ words, concept, castPolicy: "none" }),
    ]) {
      assert.ok(userOf(messages).includes(words));
      assert.match(systemOf(messages), /The artist's spatial design and chosen treatment are the authority/);
      assert.doesNotMatch(systemOf(messages), /level horizon, no camera tilt|name things that can be photographed|state everything positively/i);
      assert.match(systemOf(messages), /Abstract, flat and empty worlds are valid/);
    }
  }
});

test("panel planning preserves abstract space, sparse paint and distant cast without mandatory decoration or camera changes", () => {
  for (const fixture of [
    { concept: "An abstract indigo field without ground or horizon; hold the camera still for twelve seconds.", castNames: [] },
    { concept: "A sparse gouache figure in flat red space with two opposing lights, held still.", castNames: ["Paper"] },
    { concept: "Mara is a tiny distant figure on a vast beach. Repeat the same locked camera throughout.", castNames: ["Mara"] },
  ]) {
    const messages = storyboardPanelsMessages({
      ...fixture, sharedStyle: "The artist's chosen treatment", sceneNumber: 1, sceneCount: 1, panelCount: 2,
      outline: [], cameraMoveIds: ["static", "push-in"], shotSizeIds: ["wide", "full", "close"],
      minHoldSeconds: 1, maxHoldSeconds: 16,
    });
    assert.ok(userOf(messages).includes(fixture.concept));
    const system = systemOf(messages);
    assert.match(system, /The artist's explicit composition, detail, light and motion choices take precedence/);
    assert.match(system, /Static and repeated camera choices are valid/);
    if (fixture.castNames.length) assert.match(system, /Distant named subjects are allowed/);
    else assert.match(system, /There are NO characters.*Do not invent a person/);
    assert.doesNotMatch(system, /three planes|secondary glyphs|DEPTH AND FILL|single source|hatching direction|MOST PANELS ARE NOT|IS NOT WIDE|names NOBODY|should be the minority|NO COLOUR WORDS/);
    assert.match(system, /from: static, push-in/);
    assert.match(system, /from: wide, full, close/);
    assert.match(system, /hard range is 1 to 16/);
    assert.match(system, /EXACTLY 2 panels/);
  }
});

test("style proposals keep explicit photoreal and restyle requests ahead of optional inspiration", () => {
  for (const fixture of [
    { note: "Photorealistic cinematic photography with film grain", current: "photorealistic", currentStyle: "soft daylight" },
    { note: "Restyle the existing photographic scene as flat gouache, keeping its subject and composition", current: "photographic", currentStyle: "film grain" },
    { note: "Keep the uploaded plate's photoreal look", current: "cinematic photography", currentStyle: "warm practical light" },
  ]) {
    const messages = styleTagsMessages({ ...fixture, family: "Woodcut, Risograph, spot black" });
    for (const exact of Object.values(fixture)) assert.ok(userOf(messages).includes(exact));
    assert.match(systemOf(messages), /The artist's requested style takes precedence/);
    assert.match(systemOf(messages), /Photorealistic and cinematic treatments are valid choices/);
    assert.doesNotMatch(systemOf(messages), /BANNED|MUST BEGIN WITH THE ASSIGNED FORMAT/);
    assert.doesNotMatch(userOf(messages), /begin your tags with these words|replace them unless they already fit the family/);
    assert.ok(!userOf(messages).includes("Woodcut, Risograph"), "a random family cannot compete with supplied intent");
  }
  const open = styleTagsMessages({ family: "Woodcut, Risograph, spot black" });
  assert.match(userOf(open), /Optional inspiration.*Woodcut, Risograph, spot black/);
});
