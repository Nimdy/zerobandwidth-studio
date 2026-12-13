/**
 * THE RECIPE ROUND TRIP (ARTIST_DIRECTOR_DESIGN §7.4 acceptance). A local
 * script, never a gate and never an npm test: it reads the owner's approved
 * board, whose words derive from his private bible, so they stay on the
 * machine that holds them.
 *
 * It GETs a board (read-only) from a running Cockpit, expresses every panel as
 * a Shot Spec, composes it with THIS checkout's composer, and reports the byte
 * difference against the stored sketch prompt. Two passes:
 *
 *   A  words carry the FULL recorded text (no place paragraph, no wardrobe).
 *      Concatenation must reproduce every stored prompt; anything else is a
 *      composer that adds or drops bytes it was not asked to.
 *   B  the recipe's STRUCTURE, recovered from the text: the shot's own words,
 *      then the place paragraph (from "The place is"), then the wardrobe's
 *      terminal sentences. Places and wardrobe views are de-duplicated across
 *      the board, so this checks that the composer's concatenation of the
 *      structured parts is the recipe's.
 *
 * Both passes compose in ARTIST mode with no forbidden names, because the
 * approved board names its lead in 23 prompts and types phrasings the bank
 * records as failing; those are reported, not refused. Field differences
 * (hold, size, placement, nobody) are listed per panel. Last, the board's own
 * contract is put through the contract derivation against palette groups read
 * off its place paragraphs, and what the derivation would refuse is printed.
 *
 *   node --experimental-strip-types --conditions react-server \
 *     --import ./scripts/register-path-aliases.mjs scripts/director-recipe-roundtrip.mjs \
 *     decdcc9d-439c-4a22-bcf7-818cca47db56
 *
 * COCKPIT_URL overrides the default http://127.0.0.1:3001. SNAPSHOT_DIR reads
 * a saved `board.json` (the storyboard-board GET) and `project.json` (the
 * project GET) from a directory instead, so the round trip still runs once the
 * project is gone from the Cockpit (decdcc9d was deleted after its first run).
 * BAR_SECONDS overrides the bar length when the project's song has no reading
 * (default: the recipe's typed 175.0207 BPM grid).
 *
 * THE NAME GUARD IS OFF IN PASSES A AND B, and the output says so: the
 * approved board names its lead, so with it on those passes measure the guard,
 * not the concatenation. A third pass runs pass A with the official cast's
 * names forbidden and counts what the composer would refuse.
 */

const compose = await import("@/lib/projects/planning/compose-panel");
const derivation = await import("@/lib/projects/planning/contract-derivation");
const { storyboardHueWordsIn } = await import("@/lib/projects/storyboard-style-contract");

const base = (process.env.COCKPIT_URL || "http://127.0.0.1:3001").replace(/\/$/, "");
const projectId = process.argv[2] || "decdcc9d-439c-4a22-bcf7-818cca47db56";
const snapshotDir = process.env.SNAPSHOT_DIR || null;

async function get(path) {
  const response = await fetch(`${base}${path}`);
  if (!response.ok) throw new Error(`GET ${path} answered ${response.status}`);
  return response.json();
}

async function readSnapshot(name) {
  const { readFile } = await import("node:fs/promises");
  return JSON.parse(await readFile(`${snapshotDir.replace(/\/$/, "")}/${name}`, "utf8"));
}

const { board } = snapshotDir
  ? await readSnapshot("board.json")
  : await get(`/api/projects/${encodeURIComponent(projectId)}/storyboard-board`);
const payload = snapshotDir ? await readSnapshot("project.json") : await get(`/api/projects/${encodeURIComponent(projectId)}`);
console.log(`Read ${snapshotDir ? `the snapshot in ${snapshotDir}` : `${base}`}. Passes A and B run with the name guard OFF (castNames []).`);
const project = payload.project ?? payload;
const barSeconds = Number(process.env.BAR_SECONDS) || project.song?.reading?.barSeconds || (4 * 60) / 175.0207;
const panels = [...board.panels].sort((a, b) => a.order - b.order);

const WARDROBE_START = /(?:^|\s)((?:\p{Lu}\p{L}* is a (?:man|woman)\.|The hand belongs to )[\s\S]*)$/u;

function split(text) {
  const at = text.indexOf("The place is");
  if (at < 0) return { words: text, paragraph: "", wardrobe: "" };
  const words = text.slice(0, at).trim();
  const rest = text.slice(at);
  const worn = WARDROBE_START.exec(rest);
  const paragraph = worn ? rest.slice(0, worn.index).trim() : rest.trim();
  return { words, paragraph, wardrobe: worn ? worn[1].trim() : "" };
}

function firstDifference(a, b) {
  let index = 0;
  while (index < a.length && index < b.length && a[index] === b[index]) index += 1;
  return index;
}

const FRAME_SIZES = new Set(["wide", "medium", "close", "detail"]);

function specFor(panel, index, words, placeId, cast) {
  return {
    sectionIndex: panel.sceneNumber - 1,
    slot: index,
    beat: panel.beat || `panel ${panel.order + 1}`,
    placeId,
    facetId: null,
    presence: cast ? { kind: "cast", characterId: "lead", wardrobe: cast } : { kind: "none" },
    frame: { kind: "size", size: FRAME_SIZES.has(panel.shotSize) ? panel.shotSize : "medium" },
    /* The recorded words carry the placement and head; the structured field is compared, not composed. */
    placement: "unset",
    head: null,
    gazeTarget: null,
    action: null,
    props: [],
    words,
    motion: { subject: null, envStems: [], move: "", destination: null },
    lane: "i2v",
  };
}

function report(label, results) {
  const identical = results.filter((entry) => entry.identical).length;
  console.log(`\n${label}: ${identical}/${results.length} byte-identical`);
  for (const entry of results) {
    if (entry.error) {
      console.log(`  panel index ${entry.index}: REFUSED ${entry.error}`);
      continue;
    }
    if (!entry.identical) {
      const at = firstDifference(entry.stored, entry.composed);
      console.log(`  panel index ${entry.index}: differs at byte ${at}`);
      console.log(`    stored   …${JSON.stringify(entry.stored.slice(Math.max(0, at - 40), at + 60))}`);
      console.log(`    composed …${JSON.stringify(entry.composed.slice(Math.max(0, at - 40), at + 60))}`);
    }
    if (entry.fields.length > 0) console.log(`  panel index ${entry.index}: fields ${entry.fields.join("; ")}`);
  }
  const notes = results.flatMap((entry) => entry.notes ?? []);
  const byCode = {};
  for (const note of notes) byCode[note.code] = (byCode[note.code] ?? 0) + 1;
  if (notes.length > 0) console.log(`  notes: ${Object.entries(byCode).map(([code, count]) => `${code} x${count}`).join(", ")}`);
}

function compare(panel, index, result) {
  if (!result.ok) return { index, error: result.errors.map((error) => `${error.code}: ${error.message}`).join(" | "), fields: [] };
  const composed = result.panel;
  const fields = [];
  const holdMs = Math.abs(composed.holdSeconds - (panel.holdSeconds ?? 0)) * 1000;
  if (holdMs > 0.5) fields.push(`hold ${panel.holdSeconds} -> ${composed.holdSeconds.toFixed(6)} (${holdMs.toFixed(2)} ms)`);
  if ((panel.shotSize ?? "unset") !== composed.shotSize) fields.push(`shotSize ${panel.shotSize ?? "unset"} -> ${composed.shotSize}`);
  if ((panel.castExcluded === true) !== composed.castExcluded) fields.push(`castExcluded ${panel.castExcluded === true} -> ${composed.castExcluded}`);
  if ((panel.subjectPlacement ?? "unset") !== composed.subjectPlacement) fields.push(`subjectPlacement ${panel.subjectPlacement ?? "unset"} -> ${composed.subjectPlacement} (carried by the words)`);
  return { index, identical: composed.sketchPrompt === panel.sketchPrompt, stored: panel.sketchPrompt, composed: composed.sketchPrompt, fields, notes: result.notes };
}

const person = (wardrobe) => ({
  embodiment: "human",
  people: [{ characterId: "lead", pronoun: "he", form: "a man", wardrobe }],
  nonPerson: [],
});

/* ---------------------------------------------------------------- pass A */
const passA = panels.map((panel, index) => {
  const place = { id: `a${index}`, name: "recorded", kind: "abstract", paragraph: "", practicalLights: [], furniture: [], timeOfDay: "unset", paletteGroupId: null, surfaces: ["dry"], allowedSections: [], facets: [] };
  const result = compose.composeDirectorPanel({
    spec: specFor(panel, index, panel.sketchPrompt, place.id, panel.castExcluded ? null : "upper"),
    design: { places: [place], props: [], presence: person(null) },
    timing: { sceneNumber: panel.sceneNumber, bars: (panel.holdSeconds ?? 2) / barSeconds, barSeconds, bridgesBoundary: false },
    artifactId: "roundtrip",
    runSeed: 0,
    mode: "artist",
    castNames: [],
  });
  return compare(panel, panel.order, result);
});
report("Pass A (words carry the full recorded text)", passA);

/* ------------------------------------------------- pass A, names forbidden */
const officialNames = (board.casting ?? [])
  .filter((card) => card.kind === "character" && card.status !== "dropped" && card.officialId)
  .map((card) => card.name);
const named = panels.map((panel, index) => {
  const place = { id: `a${index}`, name: "recorded", kind: "abstract", paragraph: "", practicalLights: [], furniture: [], timeOfDay: "unset", paletteGroupId: null, surfaces: ["dry"], allowedSections: [], facets: [] };
  return compose.composeDirectorPanel({
    spec: specFor(panel, index, panel.sketchPrompt, place.id, panel.castExcluded ? null : "upper"),
    design: { places: [place], props: [], presence: person(null) },
    timing: { sceneNumber: panel.sceneNumber, bars: (panel.holdSeconds ?? 2) / barSeconds, barSeconds, bridgesBoundary: false },
    artifactId: "roundtrip",
    runSeed: 0,
    mode: "artist",
    castNames: officialNames,
  });
});
const refusedCodes = named.flatMap((result) => (result.ok ? [] : result.errors.map((error) => error.code)));
console.log(`\nPass A with the official cast's names forbidden (${officialNames.join(", ") || "none"}): `
  + `${named.filter((result) => result.ok).length}/${named.length} compose; refusals by code: `
  + `${JSON.stringify(Object.fromEntries([...new Set(refusedCodes)].map((code) => [code, refusedCodes.filter((entry) => entry === code).length])))}`);

/* ---------------------------------------------------------------- pass B */
const parts = panels.map((panel) => split(panel.sketchPrompt));
const paragraphs = [...new Set(parts.map((part) => part.paragraph).filter(Boolean))];
const places = paragraphs.map((paragraph, index) => ({
  id: `place-${index}`,
  name: paragraph.slice(13, 60),
  kind: "abstract",
  paragraph,
  practicalLights: [],
  furniture: [],
  timeOfDay: /\bnight\b/i.test(paragraph) ? "night" : /\b(?:dawn|sunrise)\b/i.test(paragraph) ? "dawn" : "unset",
  paletteGroupId: `group-${index}`,
  surfaces: ["dry", "wet", "water"],
  allowedSections: [],
  facets: [],
}));
const tails = [...new Set(parts.map((part) => part.wardrobe).filter(Boolean))].sort((a, b) => a.length - b.length);
const views = {};
const handTail = tails.find((tail) => /\bhand\b/i.test(tail));
if (handTail) views.hand = handTail;
const bodyTails = tails.filter((tail) => tail !== handTail);
if (bodyTails.length > 0) views.full = bodyTails[bodyTails.length - 1];
if (bodyTails.length > 1) views.upper = bodyTails[0];
if (bodyTails.length > 2) views.back = bodyTails[1];
if (tails.length > 4) console.log(`\n${tails.length} distinct wardrobe tails; only four views exist, the rest will differ.`);
const viewOf = (tail) => Object.entries(views).find(([, text]) => text === tail)?.[0] ?? null;
const wardrobe = { text: { upper: views.upper ?? "", full: views.full ?? "", hand: views.hand ?? "", back: views.back ?? "" }, origin: "artist" };
const passB = panels.map((panel, index) => {
  const part = parts[index];
  const placeIndex = paragraphs.indexOf(part.paragraph);
  const view = part.wardrobe ? viewOf(part.wardrobe) : null;
  const castView = panel.castExcluded ? null : (view ?? "upper");
  const placeId = placeIndex >= 0 ? places[placeIndex].id : "none";
  const designPlaces = placeIndex >= 0 ? places : [...places, { ...places[0] ?? {}, id: "none", paragraph: "" }];
  const result = compose.composeDirectorPanel({
    spec: specFor(panel, index, part.words, placeId, castView),
    design: { places: designPlaces, props: [], presence: person(wardrobe) },
    timing: { sceneNumber: panel.sceneNumber, bars: (panel.holdSeconds ?? 2) / barSeconds, barSeconds, bridgesBoundary: false },
    artifactId: "roundtrip",
    runSeed: 0,
    mode: "artist",
    castNames: [],
  });
  return compare(panel, panel.order, result);
});
console.log(`\nPass B recovered ${places.length} place paragraphs and ${tails.length} wardrobe tails (${Object.keys(views).join(", ")}).`);
report("Pass B (words + place paragraph + wardrobe, recovered from the text)", passB);

/* ---------------------------------------------------------------- the contract */
const contract = board.styleContract ?? {};
const derived = derivation.deriveStoryboardStyleContract({
  style: {
    world: contract.world ?? "",
    lightLaw: contract.light ?? "",
    grade: contract.filmLook ?? "",
    formatTags: contract.tags ?? "",
    treatment: contract.styleTags ?? "",
    paletteGroups: places.map((place) => ({ id: place.paletteGroupId, names: [...new Set(storyboardHueWordsIn(place.paragraph))] })),
    pieceRules: null,
  },
  places,
  casting: board.casting ?? [],
});
console.log("\nThe board's contract through the derivation (palette groups read off its place paragraphs):");
console.log(`  staging would be ${JSON.stringify(derived.contract.staging)} (stored: ${JSON.stringify(contract.staging ?? "")})`);
if (derived.refusals.length === 0) console.log("  no refusals");
for (const finding of derived.findings) {
  console.log(`  ${finding.code.padEnd(4)} ${finding.severity.padEnd(6)} ${finding.scope.id} | ${(finding.match ?? finding.observed ?? "").slice(0, 100)}${finding.code.startsWith("S") ? "  (refuses)" : ""}`);
}
