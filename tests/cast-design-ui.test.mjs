/**
 * THE CAST, DESIGNED ON REFERENCES (#169), mounted with the actual planning
 * actions and api-client. The casting, card, candidates, pick, redesign,
 * directions, board, project and characters routes run as the actual routes
 * against the sandboxed store; only the local brain's HTTP, the concept lane's
 * GPU admission and the proof's bytes are answered here.
 */
import { register } from "node:module";
import { randomUUID } from "node:crypto";
/* Mounted as the DGX Spark, where the candidates can be drawn with klein or Z-Image. */
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject, ref } from "./helpers.mjs";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

const store = await import("@/lib/projects/store");
const characters = await import("@/lib/projects/character-store");
const conceptContract = await import("@/lib/projects/storyboard-concept-contract");
const official = await import("@/lib/projects/casting-official-server");
const D = await import("@/lib/projects/directions");
const B = await import("@/lib/projects/project-bible");
const castingRoute = await import("../app/api/projects/[projectId]/storyboard-board/casting/route.ts");
const cardRoute = await import("../app/api/projects/[projectId]/storyboard-board/casting/[cardId]/route.ts");
const talkRoute = await import("../app/api/projects/[projectId]/storyboard-board/casting/[cardId]/talk/route.ts");
const candidatesRoute = await import("../app/api/projects/[projectId]/storyboard-board/casting/[cardId]/candidates/route.ts");
const pickRoute = await import("../app/api/projects/[projectId]/storyboard-board/casting/[cardId]/pick/route.ts");
const redesignRoute = await import("../app/api/projects/[projectId]/storyboard-board/casting/[cardId]/redesign/route.ts");
const directionsRoute = await import("../app/api/projects/[projectId]/storyboard-board/directions/route.ts");
const boardRoute = await import("../app/api/projects/[projectId]/storyboard-board/route.ts");
const projectRoute = await import("../app/api/projects/[projectId]/route.ts");
const charactersRoute = await import("../app/api/characters/route.ts");
const sourceRoute = await import("../app/api/characters/[id]/source/route.ts");
const { saveOutputFile } = await import("@/lib/comfy/comfy-io");

const flat = (tree) => renderedText(tree).replace(/\s+/g, " ");
const MANIFEST = "# The piece\n\nZero's human form stands in the fracture. Bandwidth is a violet-cyan flow. The grid is an endless lattice of light.\n\n# Scene one\n\nZero waits.\n";
const DIGEST = {
  summary: "",
  characters: [{ name: "Zero", form: "human", quote: "Zero's human form stands in the fracture." }, { name: "Bandwidth", form: "violet-cyan flow", quote: "Bandwidth is a violet-cyan flow." }],
  places: [{ name: "The Grid", quote: "The grid is an endless lattice of light." }],
  rules: [], look: [], timing: [], music: [],
};
const STRUCTURES = { directions: ["Episodic discovery arc", "Parallel convergence", "Pure visual montage"].map((name, i) => ({ title: `Title ${"ABC"[i]}`, logline: `Logline ${"ABC"[i]}.`, structure: { name, meaning: "How it unfolds." } })), thinking: "" };
const OPTION = {
  cast: [{ name: "Zero", form: "human" }, { name: "Bandwidth", form: "violet-cyan flow" }],
  world: { world: "A pressure field of black indigo.", staging: "One figure.", light: "A crack of white light.", filmLook: "Digital pressure film, high contrast.", tags: "fracture, pressure" },
  palette: [{ hex: "#000022", role: "world pressure" }, { hex: "#8a2be2", role: "Bandwidth flow" }],
  arc: [{ movement: "Crack", emotion: "dread", seconds: 0, intensity: 5 }],
  frames: [1, 2, 3, 4].map((i) => ({ title: `Frame ${i}`, picture: `A crack of light, moment ${i}.` })),
  thinking: "",
};
const PROPOSAL = {
  thinking: "Zero and Bandwidth, and the grid.",
  people: [
    { name: "Zero", role: "The one who waits.", subject: "a lean young man in grey", description: "A lean young man in a grey coat.", picture: "Zero stands full length in the fracture, the whole figure." },
    { name: "Bandwidth", role: "The flow.", subject: "a violet-cyan flow", description: "A flow of violet light.", picture: "The whole flow." },
  ],
  places: [{ name: "The Grid", role: "Where it opens.", subject: "an endless lattice", description: "An endless lattice of light.", picture: "The lattice seen wide, empty." }],
};
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

function serve(context, projectId, seen, prompts) {
  const params = (extra = {}) => ({ params: Promise.resolve({ projectId, ...extra }) });
  const request = (url, init) => new Request(`http://sandbox${url}`, { method: init.method ?? "GET", headers: { "content-type": "application/json" }, body: init.body });
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const path = String(url);
    const method = init.method ?? "GET";
    seen.push(`${method} ${path.replace(`/api/projects/${projectId}`, "")}`);
    const base = `/api/projects/${projectId}/storyboard-board`;
    if (path === `/api/projects/${projectId}`) return projectRoute.GET(request(path, init), params());
    if (path === base) return boardRoute.GET(request(path, init), params());
    if (path === `${base}/directions`) return directionsRoute.GET(request(path, init), params());
    if (path === `${base}/casting` && method === "POST") return castingRoute.POST(request(path, init), params());
    if (path === "/api/characters") return charactersRoute.GET();
    const source = path.match(/^\/api\/characters\/([^/]+)\/source$/);
    if (source) return sourceRoute.PUT(request(path, init), { params: Promise.resolve({ id: source[1] }) });
    /* The turnaround's lifecycle is held in character-turnaround.test.mjs; here its answer is given. */
    if (/^\/api\/characters\/[^/]+\/turnaround$/.test(path)) return Response.json({ outcome: "advanced", present: [], queued: [{ view: "body", runId: "run-body", candidateId: "cand-body" }], waiting: [{ view: "headshot", reason: "the Full Body comes first; review and adopt it in the studio, then say the word again" }] });
    const card = path.match(new RegExp(`^${base}/casting/([^/]+)(/[a-z]+)?$`));
    if (card) {
      const [, cardId, action] = card;
      if (!action && method === "PATCH") return cardRoute.PATCH(request(path, init), params({ cardId }));
      if (action === "/talk") return talkRoute.POST(request(path, init), params({ cardId }));
      if (action === "/candidates") return candidatesRoute.POST(request(path, init), params({ cardId }));
      if (action === "/pick") return pickRoute.POST(request(path, init), params({ cardId }));
      if (action === "/redesign") return redesignRoute.POST(request(path, init), params({ cardId }));
      if (action === "/official") {
        /* The official orchestration is the actual server function; only the proof's bytes are given, since nothing was rendered. */
        const result = await official.createStoryboardCastingOfficial({ projectId, cardId }, { readBytes: async () => new Uint8Array(PNG) });
        return Response.json({ ...result, board: (await store.getProject(projectId)).storyboardBoard });
      }
    }
    const preview = path.match(/\/storyboard-board\/concepts\/([^/]+)\/preview$/);
    if (preview) {
      /* The concept lane's own admission is proven elsewhere; here each candidate is claimed and adopted through the store at once. */
      const concept = (await store.getProject(projectId)).storyboardBoard.concepts.find((c) => c.id === preview[1]);
      if (method === "POST") {
        const runId = randomUUID();
        const snapshot = conceptContract.storyboardConceptSourceSnapshot(projectId, concept);
        const sha = conceptContract.storyboardConceptSourceSha256(snapshot);
        assert.equal((await store.claimStoryboardConceptRender(projectId, concept.id, runId, sha)).outcome, "claimed");
        assert.equal((await store.adoptStoryboardConceptRender(projectId, concept.id, runId, sha, { ref: { filename: `${concept.id}-${runId}.png`, subfolder: "x", type: "output" }, width: snapshot.width, height: snapshot.height })).outcome, "adopted");
        return Response.json({ phase: "queued", concept, runId, error: null });
      }
      return Response.json({ phase: "completed", concept, runId: concept.art?.runId ?? null, error: null, run: null, waiting: null });
    }
    const pathname = new URL(path).pathname;
    if (pathname === "/props") return Response.json({ default_generation_settings: { n_ctx: 16384 } });
    if (pathname === "/tokenize") return Response.json({ tokens: [1, 2, 3] });
    assert.equal(pathname, "/v1/chat/completions", `unexpected ${path}`);
    const messages = JSON.parse(init.body).messages;
    prompts.push(messages);
    const system = messages[0].content;
    const answer = /DESIGNING ONE CHARACTER/.test(system)
      ? { reply: "Zero is a small cartoon robot now; the manifest's human is set aside, as you asked.", subject: "a small cartoon robot", description: "A small cartoon robot with a round head and a red scarf.", picture: "Zero, the whole small robot from head to feet, on a plain ground." }
      : /already made/.test(system)
        ? { fit: "This Bandwidth is a woman in white; Direction A casts Bandwidth as a violet-cyan flow." }
        : /CRITIC/.test(system) ? { ...PROPOSAL, thinking: "Kept all three." } : PROPOSAL;
    return Response.json({ choices: [{ message: { content: JSON.stringify(answer) } }] });
  });
}

async function until(draw, pattern) {
  for (let tick = 0; tick < 400 && !pattern.test(flat(draw())); tick += 1) await new Promise((resolve) => setTimeout(resolve, 50));
  assert.match(flat(draw()), pattern);
}

test("a kept official place on References displays its exact frozen project image without changing character, proof or missing-image behavior", async (context) => {
  const frozen = ref("accepted-vault.png", "location-library/vault"), body = ref("zero-body.png"), head = ref("zero-head.png"), proof = ref("earlier-proof.png");
  const card = (id, name, kind, officialId, extra = {}) => ({ id, name, kind, officialId, role: "From the library", description: "", picture: "",
    status: "kept", proofConceptId: null, createdAt: "t", updatedAt: "t", ...extra });
  const project = mkProject([], { id: "references-frozen-place", kind: "visual", song: null,
    storyboardBoard: { styleContract: { filmLook: "Photographic industrial world." }, panels: [],
      casting: [card("vault-card", "Vault", "place", "vault"), card("blank-card", "Unpictured place", "place", "blank"),
        card("proof-card", "Earlier place", "place", "earlier", { proofConceptId: "legacy-proof" }), card("zero-card", "Zero", "character", "zero")],
      concepts: [{ id: "legacy-proof", art: { ref: proof } }] },
    locationDescriptors: { vault: { name: "Vault", description: "The selected project place.", image: frozen, artifactSha256: "a".repeat(64), byteLength: 972113 },
      blank: { name: "Unpictured place", description: "Designed without an image." } } });
  const before = structuredClone(project), seen = [];
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    seen.push({ url: String(url), method: init.method ?? "GET" });
    assert.equal(init.method ?? "GET", "GET", "displaying accepted References cannot change a record or admit work");
    if (String(url) === `/api/projects/${project.id}/storyboard-board/directions`) return Response.json({ engines: [], defaultEngine: null });
    assert.equal(String(url), "/api/characters", "the frozen location picture requires no additional library or render request");
    return Response.json({ characters: [{ id: "zero", name: "Zero", image: head, views: { body, headshot: head } }] });
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/storyboard/cast-design", "@/components/storyboard/direction-status", "@/components/run-live-status"] });
  context.after(() => runtime.dispose());
  const { CastDesign } = await runtime.load("@/components/storyboard/cast-design");
  const draw = () => runtime.render(CastDesign, { project, planning: { actions: {}, drawing: [] }, allowProposals: false });
  for (let at = 0; at < 4; at++) { draw(); await runtime.flushEffects(); }
  const cardOf = name => renderedNodes(draw(), node => node.props["aria-label"] === `${name} card`)[0];
  const picture = name => renderedNodes(cardOf(name), node => node.type === "img")[0];
  assert.ok(picture("Vault"), "the exact accepted location is pictured on its kept official References card");
  const shown = new URL(picture("Vault").props.src, "http://sandbox");
  assert.equal(shown.pathname, "/api/comfy/view");
  for (const [key, value] of Object.entries(frozen)) assert.equal(shown.searchParams.get(key), value, `the frozen ${key} is retained`);
  assert.doesNotMatch(flat(cardOf("Vault")), /No picture yet\. Give it one in Canvas\./);
  assert.match(flat(cardOf("Unpictured place")), /No picture yet\. Give it one in Canvas\./);
  assert.equal(picture("Unpictured place"), undefined);
  /* A place not yet copied into the film shows its library picture, not "no picture" (owner, 2026-12-05). */
  const library = ref("library-blank.png", "location-library/blank");
  const withLibrary = () => runtime.render(CastDesign, { project, planning: { actions: {}, drawing: [] }, allowProposals: false, locations: [{ id: "blank", name: "Unpictured place", image: library }] });
  const libraryCard = renderedNodes(withLibrary(), node => node.props["aria-label"] === "Unpictured place card")[0];
  assert.equal(new URL(renderedNodes(libraryCard, node => node.type === "img")[0].props.src, "http://sandbox").searchParams.get("filename"), library.filename);
  assert.doesNotMatch(flat(libraryCard), /No picture yet/);
  assert.equal(new URL(picture("Earlier place").props.src, "http://sandbox").searchParams.get("filename"), proof.filename, "historical proof fallback remains intact");
  assert.equal(new URL(picture("Zero").props.src, "http://sandbox").searchParams.get("filename"), body.filename, "the character's existing Full Body selection is unchanged");
  assert.deepEqual(project, before, "display does not rewrite any frozen record or creative approval");
  assert.ok(seen.length > 0 && seen.every(row => row.method === "GET"));
});

test("on References the Director proposes the cast inside the direction, a library record comes with its fit note, the artist talks a new one through, draws three and uses one", async (context) => {
  const created = await store.createProject({ name: "Cast on References", castPolicy: "ensemble" });
  await store.updateProject(created.id, { treatment: MANIFEST, targetDurationSeconds: 60 });
  for (const section of B.projectBibleSections(MANIFEST)) {
    await store.setProjectBibleEntry(created.id, { sectionSha256: section.sha256, title: section.title, digest: section.index === 1 ? DIGEST : B.PROJECT_BIBLE_EMPTY_DIGEST, dropped: [], passId: "p" });
  }
  await store.createStoryboardBoard(created.id, "Board");
  const known = B.projectBibleCharacters((await store.getProject(created.id)).bible);
  const options = D.parseDirectionStructures(STRUCTURES).structures.map((structure) => D.parseDirectionOption(OPTION, { ...structure, id: randomUUID() }, { targetSeconds: 60, characters: known }).option);
  const set = await store.setStoryboardDirections(created.id, { options, note: "", bibleSha256: "b".repeat(64) });
  await store.chooseStoryboardDirection(created.id, options[0].id, set.directions.createdAt);
  for (const character of await characters.listCharacters()) await characters.deleteCharacter(character.id);
  await characters.createCharacter({ name: "Bandwidth", description: "A woman in a white dress." });

  const seen = [];
  const prompts = [];
  serve(context, created.id, seen, prompts);
  globalThis.window = { addEventListener() {}, removeEventListener() {}, setInterval, clearInterval, setTimeout, clearTimeout, sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} } };
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/storyboard/cast-design", "@/components/storyboard/direction-status", "@/components/run-live-status", "@/components/director/use-planning-actions", "@/components/guided/use-guided-setup-recovery"] });
  context.after(() => { runtime.dispose(); delete globalThis.window; });
  const { CastDesign } = await runtime.load("@/components/storyboard/cast-design");
  const { usePlanningActions } = await runtime.load("@/components/director/use-planning-actions");
  let project = await store.getProject(created.id);
  function Harness() {
    const planning = usePlanningActions({ project, onProjectUpdated: (next) => { project = next; } });
    return { type: CastDesign, props: { project, planning }, key: null };
  }
  const draw = () => runtime.render(Harness, {});
  draw();
  await runtime.flushEffects();
  const cardOf = (name) => renderedNodes(draw(), (n) => n.props["aria-label"] === `${name} card`)[0];

  assert.match(flat(draw()), /inside Direction A · Title A/);
  await clickRendered(renderedButton(draw(), "Propose the cast and places"));
  await until(draw, /One person and one place proposed\./);
  assert.match(prompts[0][1].content, /THE CHOSEN DIRECTION: A · Title A/, "the cast is read inside the chosen direction");
  assert.match(flat(cardOf("Zero")), /Zero designing as human The one who waits\. The manifest: “ ?Zero's human form stands in the fracture\. ?”/);
  assert.match(flat(cardOf("Bandwidth")), /from your library/, "the library's Bandwidth is cast, not designed again");
  assert.match(flat(cardOf("Bandwidth")), /The Director: This Bandwidth is a woman in white; Direction A casts Bandwidth as a violet-cyan flow\./, "with the Director's read of whether she fits");
  assert.ok(cardOf("The Grid"), "the place has its card");
  assert.equal(seen.filter((entry) => /preview|candidates/.test(entry)).length, 0, "proposing draws nothing");

  renderedNodes(cardOf("Zero"), (n) => n.type === "textarea" && n.props["aria-label"] === "Tell the Director about Zero")[0].props.onChange({ target: { value: "make him a small cartoon robot with a red scarf" } });
  await clickRendered(renderedButton(cardOf("Zero"), "Tell the Director"));
  await until(draw, /Director ?: Zero is a small cartoon robot now/);
  assert.match(flat(cardOf("Zero")), /You ?: make him a small cartoon robot with a red scarf/);
  assert.match(flat(cardOf("Zero")), /Subject a small cartoon robot Description A small cartoon robot with a round head and a red scarf\./);
  assert.match(flat(cardOf("Zero")), /Picture The small cartoon robot, the whole small robot/, "the name never stays in the picture words; it is said as the design now is");
  assert.equal(seen.filter((entry) => /preview|candidates/.test(entry)).length, 0, "talking draws nothing");

  const picker = renderedNodes(draw(), (n) => n.type === "select" && n.props["aria-label"] === "Candidate model")[0];
  assert.equal(picker.props.value, "flux2-klein-card", "klein base at high quality by default on the Spark");
  await clickRendered(renderedButton(cardOf("Zero"), "Draw three · GPU"));
  await until(draw, /3 of 3 candidates drawn\./);
  assert.equal(seen.filter((entry) => /^POST .*\/preview$/.test(entry)).length, 3, "one admission per candidate");
  const zero = (await store.getProject(created.id)).storyboardBoard.casting.find((c) => c.name === "Zero");
  const drawn = (await store.getProject(created.id)).storyboardBoard.concepts.filter((c) => zero.candidateConceptIds.includes(c.id));
  assert.ok(drawn.every((c) => c.raster === "portrait" && c.engine === "flux2-klein-card"), "three portrait candidates at high quality");
  const tiles = renderedNodes(cardOf("Zero"), (n) => n.type === "img");
  assert.equal(tiles.length, 3);
  assert.ok(tiles.every((img) => /&w=480$/.test(img.props.src)), "thumbnails on the card");

  await clickRendered(renderedNodes(cardOf("Zero"), (n) => n.type === "button" && n.props["aria-label"] === "Open Zero candidate 2")[0]);
  const dialog = () => renderedNodes(draw(), (n) => n.props.role === "dialog")[0];
  assert.equal(dialog().props["aria-label"], "Zero candidate 2");
  const portal = renderedNodes(draw(), (n) => n.props.component === "@/components/ui/portal:Portal")[0];
  assert.ok(portal && renderedNodes(portal, (n) => n.props.role === "dialog").length === 1, "the window is at the page body");
  assert.match(flat(dialog()), /Size 768 × 1344/);
  assert.match(flat(dialog()), /\[Target\]: a small cartoon robot/);
  assert.doesNotMatch(flat(renderedNodes(dialog(), (n) => n.type === "pre")[0]), /Zero/, "the words the model read carry no name");
  await clickRendered(renderedNodes(dialog(), (n) => n.type === "button" && n.props["aria-label"] === "Next: candidate 3")[0]);
  assert.equal(dialog().props["aria-label"], "Zero candidate 3", "the arrows step through the three");
  await clickRendered(renderedNodes(dialog(), (n) => n.type === "button" && n.props["aria-label"] === "Previous: candidate 2")[0]);
  await clickRendered(renderedNodes(dialog(), (n) => n.type === "button" && n.props["aria-label"] === "Next: candidate 3")[0]);
  const seedBefore = (await store.getProject(created.id)).storyboardBoard.concepts.find((c) => c.id === zero.candidateConceptIds[2]).seed;
  await clickRendered(renderedButton(dialog(), "↻ Draw this one again · GPU"));
  await until(draw, /Candidate 3 is drawn again\./);
  assert.equal(seen.filter((entry) => /^POST .*\/preview$/.test(entry)).length, 4, "one more admission, for that candidate alone");
  assert.notEqual((await store.getProject(created.id)).storyboardBoard.concepts.find((c) => c.id === zero.candidateConceptIds[2]).seed, seedBefore, "on a fresh seed");
  await clickRendered(renderedButton(dialog(), "Close"));

  const useButtons = renderedNodes(cardOf("Zero"), (n) => n.type === "button" && renderedText(n).trim() === "Use this one");
  /* The three candidates line up (subgrid): each is exactly its picture row over its caption row. */
  const candidateFigures = renderedNodes(cardOf("Zero"), (n) => n.type === "figure");
  assert.equal(candidateFigures.length, 3);
  for (const figure of candidateFigures) assert.deepEqual([figure.props.children].flat(Infinity).filter((child) => child && typeof child === "object").map((child) => child.props["data-row"]), ["picture", "caption"]);
  await clickRendered(useButtons[1]);
  await until(draw, /Zero is a character in the library now, made from this full-body picture\./);
  const record = (await characters.listCharacters()).find((c) => c.name === "Zero");
  assert.equal(record.sourceArtifact.selectedFrom.view, "front", "the pick is the character's front source");
  assert.equal((await store.getProject(created.id)).storyboardBoard.casting.find((c) => c.name === "Zero").proofConceptId, zero.candidateConceptIds[1], "the second candidate, the one used");
  await until(draw, /Identity: the full-body pick/);
  assert.match(flat(cardOf("Zero")), /official/);
  await clickRendered(renderedButton(cardOf("Zero"), "Make the next view · GPU"));
  await until(draw, /Drawing: body\. Review it in the character studio/);
  assert.match(flat(cardOf("Zero")), /headshot waits: the Full Body comes first/);

  /* The Headshot, adopted in the studio, is confirmed here as the identity. */
  const headshot = await saveOutputFile(`character-library/${record.id}`, "headshot-adopted.png", new Uint8Array(PNG));
  await characters.replaceManagedCharacterReference(record.id, { view: "headshot", ref: headshot, expectedCurrent: null });
  await clickRendered(renderedButton(cardOf("Zero"), "Check again"));
  await until(draw, /Confirm the Headshot as the identity/);
  await clickRendered(renderedButton(cardOf("Zero"), "Confirm the Headshot as the identity"));
  await until(draw, /Zero's Headshot is the identity source now\./);
  assert.equal((await characters.getCharacter(record.id)).sourceArtifact.selectedFrom.view, "headshot", "the artist's word selected the Headshot");

  await clickRendered(renderedButton(cardOf("Bandwidth"), "Design a new one instead"));
  await until(draw, /The library's Bandwidth stays in the library\./);
  assert.match(flat(cardOf("Bandwidth")), /designing/);
  assert.ok((await characters.listCharacters()).some((c) => c.name === "Bandwidth"), "the library record is untouched");
});

test("the artist's own words on a card save through the card route, and candidates drawn from the earlier words say so", async (context) => {
  const created = await store.createProject({ name: "Words on a card", castPolicy: "single" });
  await store.updateProject(created.id, { treatment: MANIFEST, targetDurationSeconds: 60 });
  await store.createStoryboardBoard(created.id, "Board");
  const known = [];
  const options = D.parseDirectionStructures(STRUCTURES).structures.map((structure) => D.parseDirectionOption({ ...OPTION, cast: [] }, { ...structure, id: randomUUID() }, { targetSeconds: 60, characters: known }).option);
  const set = await store.setStoryboardDirections(created.id, { options, note: "", bibleSha256: "b".repeat(64) });
  await store.chooseStoryboardDirection(created.id, options[0].id, set.directions.createdAt);
  const board = await store.setStoryboardCasting(created.id, [{ kind: "character", name: "Zero", role: "The one.", description: "A lean young man.", picture: "The whole figure.", subject: "a lean young man" }], "");
  const cardId = board.casting[0].id;
  const seen = [];
  serve(context, created.id, seen, []);
  globalThis.window = { addEventListener() {}, removeEventListener() {}, setInterval, clearInterval, setTimeout, clearTimeout, sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} } };
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/storyboard/cast-design", "@/components/storyboard/direction-status", "@/components/run-live-status", "@/components/director/use-planning-actions", "@/components/guided/use-guided-setup-recovery"] });
  context.after(() => { runtime.dispose(); delete globalThis.window; });
  const { CastDesign } = await runtime.load("@/components/storyboard/cast-design");
  const { usePlanningActions } = await runtime.load("@/components/director/use-planning-actions");
  let project = await store.getProject(created.id);
  function Harness() {
    const planning = usePlanningActions({ project, onProjectUpdated: (next) => { project = next; } });
    return { type: CastDesign, props: { project, planning }, key: null };
  }
  const draw = () => runtime.render(Harness, {});
  draw();
  await runtime.flushEffects();
  const card = () => renderedNodes(draw(), (n) => n.props["aria-label"] === "Zero card")[0];

  await clickRendered(renderedButton(card(), "Draw three · GPU"));
  await until(draw, /3 of 3 candidates drawn\./);
  await clickRendered(renderedButton(card(), "Edit the words"));
  renderedNodes(card(), (n) => n.type === "textarea" && n.props["aria-label"] === "Zero picture")[0].props.onChange({ target: { value: "The whole figure in a long red coat." } });
  await clickRendered(renderedButton(card(), "Save the words"));
  await until(draw, /Saved\. Candidates drawn from the earlier words say so\./);
  assert.equal(seen.filter((entry) => entry.startsWith(`PATCH /storyboard-board/casting/${cardId}`)).length, 1);
  assert.equal((await store.getProject(created.id)).storyboardBoard.casting[0].picture, "The whole figure in a long red coat.");
  assert.equal(renderedNodes(card(), (n) => renderedText(n) === "earlier words").length, 3, "each candidate says it was drawn from the earlier words");
  assert.ok(renderedButton(card(), "Draw again with the new words · GPU"));
});

test("a candidate is used from its own window, and a card with an earlier single proof is still made official from it", async (context) => {
  const created = await store.createProject({ name: "Window and earlier proof", castPolicy: "single" });
  await store.updateProject(created.id, { treatment: MANIFEST, targetDurationSeconds: 60 });
  await store.createStoryboardBoard(created.id, "Board");
  const options = D.parseDirectionStructures(STRUCTURES).structures.map((structure) => D.parseDirectionOption({ ...OPTION, cast: [] }, { ...structure, id: randomUUID() }, { targetSeconds: 60, characters: [] }).option);
  const set = await store.setStoryboardDirections(created.id, { options, note: "", bibleSha256: "b".repeat(64) });
  await store.chooseStoryboardDirection(created.id, options[0].id, set.directions.createdAt);
  const board = await store.setStoryboardCasting(created.id, [
    { kind: "character", name: "Zero", role: "The one.", description: "A lean young man.", picture: "A portrait." },
    { kind: "place", name: "The Grid", role: "Where it opens.", description: "An endless lattice.", picture: "The lattice, empty.", subject: "an endless lattice" },
  ], "");
  const zeroId = board.casting.find((c) => c.name === "Zero").id;
  const proof = await store.ensureStoryboardCastingProof(created.id, zeroId, { filmLook: "film", tags: "a", world: "w" });
  const concept = proof.board.concepts.find((c) => c.id === proof.conceptId);
  const sha = conceptContract.storyboardConceptSourceSha256(conceptContract.storyboardConceptSourceSnapshot(created.id, concept));
  const runId = randomUUID();
  await store.claimStoryboardConceptRender(created.id, concept.id, runId, sha);
  await store.adoptStoryboardConceptRender(created.id, concept.id, runId, sha, { ref: { filename: "proof.png", subfolder: "x", type: "output" }, width: 1344, height: 768 });

  const seen = [];
  serve(context, created.id, seen, []);
  globalThis.window = { addEventListener() {}, removeEventListener() {}, setInterval, clearInterval, setTimeout, clearTimeout, sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} } };
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/storyboard/cast-design", "@/components/storyboard/direction-status", "@/components/run-live-status", "@/components/director/use-planning-actions", "@/components/guided/use-guided-setup-recovery"] });
  context.after(() => { runtime.dispose(); delete globalThis.window; });
  const { CastDesign } = await runtime.load("@/components/storyboard/cast-design");
  const { usePlanningActions } = await runtime.load("@/components/director/use-planning-actions");
  let project = await store.getProject(created.id);
  function Harness() {
    const planning = usePlanningActions({ project, onProjectUpdated: (next) => { project = next; } });
    return { type: CastDesign, props: { project, planning }, key: null };
  }
  const draw = () => runtime.render(Harness, {});
  draw();
  await runtime.flushEffects();
  const cardOf = (name) => renderedNodes(draw(), (n) => n.props["aria-label"] === `${name} card`)[0];

  await clickRendered(renderedButton(cardOf("The Grid"), "Draw three · GPU"));
  await until(draw, /3 of 3 candidates drawn\./);
  const gridConcepts = (await store.getProject(created.id)).storyboardBoard.concepts.filter((c) => c.castingCardId && c.role === "place");
  assert.ok(gridConcepts.every((c) => c.raster === undefined), "a place is drawn landscape");
  await clickRendered(renderedNodes(cardOf("The Grid"), (n) => n.type === "button" && n.props["aria-label"] === "Open The Grid candidate 1")[0]);
  const dialog = renderedNodes(draw(), (n) => n.props.role === "dialog")[0];
  assert.match(flat(dialog), /Size 1344 × 768/);
  await clickRendered(renderedButton(dialog, "Use this one"));
  await until(draw, /The Grid is a location in the library now, with this picture as its establishing view\./);
  assert.equal(renderedNodes(draw(), (n) => n.props.role === "dialog").length, 0, "the window closes on the artist's word");

  await clickRendered(renderedButton(cardOf("Zero"), "Create it officially from the earlier proof"));
  await until(draw, /Zero is official now\./);
  const zero = (await store.getProject(created.id)).storyboardBoard.casting.find((c) => c.name === "Zero");
  assert.equal((await characters.getCharacter(zero.officialId)).sourceArtifact.selectedFrom.view, "headshot", "an earlier landscape proof is still made the headshot");
});

test("a card the Director's Presence cast says that Presence decides who its panels cast, before and after the artist designs a new one (review 2026-09-25)", async (context) => {
  const { DIRECTOR_PRESENCE_CAST_ROLE } = await import("@/lib/projects/storyboard-board-types");
  const created = await store.createProject({ name: "Cast by Presence", castPolicy: "ensemble" });
  await store.updateProject(created.id, { treatment: MANIFEST, targetDurationSeconds: 60 });
  await store.createStoryboardBoard(created.id, "Board");
  const options = D.parseDirectionStructures(STRUCTURES).structures.map((structure) => D.parseDirectionOption({ ...OPTION, cast: [] }, { ...structure, id: randomUUID() }, { targetSeconds: 60, characters: [] }).option);
  const set = await store.setStoryboardDirections(created.id, { options, note: "", bibleSha256: "b".repeat(64) });
  await store.chooseStoryboardDirection(created.id, options[0].id, set.directions.createdAt);
  const moss = await characters.createCharacter({ name: "Moss", description: "A small being of moss." });
  const fern = await characters.createCharacter({ name: "Fern", description: "A frond of light." });
  assert.equal((await official.placeLibraryRecordOnStoryboardCasting({ projectId: created.id, characterId: moss.id, role: DIRECTOR_PRESENCE_CAST_ROLE, sameNameStands: true })).outcome, "added");
  assert.equal((await official.placeLibraryRecordOnStoryboardCasting({ projectId: created.id, characterId: fern.id })).outcome, "added");

  const seen = [];
  serve(context, created.id, seen, []);
  globalThis.window = { addEventListener() {}, removeEventListener() {}, setInterval, clearInterval, setTimeout, clearTimeout, sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} } };
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/storyboard/cast-design", "@/components/storyboard/direction-status", "@/components/run-live-status", "@/components/director/use-planning-actions", "@/components/guided/use-guided-setup-recovery"] });
  context.after(() => { runtime.dispose(); delete globalThis.window; });
  const { CastDesign } = await runtime.load("@/components/storyboard/cast-design");
  const { usePlanningActions } = await runtime.load("@/components/director/use-planning-actions");
  let project = await store.getProject(created.id);
  function Harness() {
    const planning = usePlanningActions({ project, onProjectUpdated: (next) => { project = next; } });
    return { type: CastDesign, props: { project, planning }, key: null };
  }
  const draw = () => runtime.render(Harness, {});
  draw();
  await runtime.flushEffects();
  const cardOf = (name) => renderedNodes(draw(), (n) => n.props["aria-label"] === `${name} card`)[0];
  const PRESENCE = /The Director's panels cast whom Presence names, so they keep the library's record until Presence casts the new one\./;

  assert.match(flat(cardOf("Moss")), /from your library/);
  assert.match(flat(cardOf("Moss")), /Cast by the Director in Presence\./);
  assert.match(flat(cardOf("Moss")), PRESENCE, "beside Design a new one instead, on the card Presence cast");
  assert.doesNotMatch(flat(cardOf("Fern")), /Presence/, "a card the artist added from the library says nothing of Presence");

  await clickRendered(renderedButton(cardOf("Moss"), "Design a new one instead"));
  await until(draw, /The library's Moss stays in the library\./);
  assert.match(flat(cardOf("Moss")), /designing/);
  assert.match(flat(cardOf("Moss")), PRESENCE, "and said again once the new design has begun");
  assert.doesNotMatch(flat(cardOf("Moss")), /Cast by the Director in Presence\./, "the new design is not the Director's cast");
  assert.equal((await store.getProject(created.id)).storyboardBoard.casting.find((card) => card.name === "Moss").role, "");
});
