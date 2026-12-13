/**
 * THE LAB'S WORDS TAB (issue #241, Tier 1), mounted with HTTP intercepted.
 *
 * Driven through the real component and its real callbacks. The Word check route is answered by the REAL
 * parseWordCheckRequest and labWordRisks on the posted body, so what the page marks is what the checks flag. Held:
 *  - Check the words posts exactly the words and their kind, and only what the artist said about the shot;
 *  - each flagged word is marked in place, and listed with its code, the Director's severity, the check's reason and
 *    where it was measured; nothing is marked that the checks did not flag;
 *  - Open a take's words reads the take's own words and kind (a still for the Image tab's takes, a clip otherwise);
 *  - the words in the box are never changed by a check, and a changed box says the marks are for the old words;
 *  - the same click asks how the tokenizer reads the words (issue #276), sending only the words and their kind: each
 *    word shows its pieces as the tokenizer wrote them, a word with a word inside is listed in the trigger check's
 *    terms, the library's names and adapter triggers are marked, the encoder and the tokenizer's hashes are named, and
 *    still words that cannot be tokenized say so with no piece drawn. A failed reading never holds up the marks.
 * The route and the checks themselves: tests/word-risks.test.mjs; the tokenizer view's route and reading:
 * tests/word-pieces.test.mjs.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

const { labWordRisks, parseWordCheckRequest } = await import("@/lib/projects/word-risks");
const { readWordPieces, parseWordPiecesRequest, wordPiecesAdvice } = await import("@/lib/projects/word-pieces");
const { WORD_PIECES_REFUSALS } = await import("@/lib/training/word-pieces-server");

const TAKE = "11111111-2222-4333-8444-555555555555";
const TAKE_WORDS = "The camera pushes in as she kneels by the frozen stream, her reflection in the ice.";

let restoreFetch = null;
afterEach(() => { restoreFetch?.(); restoreFetch = null; });

/* No tokenizer in these tests unless one is given: still words say so, clip words say the encoder is not here. */
const notRead = ({ kind }) => Response.json({ kind, available: false, reason: kind === "still" ? WORD_PIECES_REFUSALS.still["no-interpreter"] : WORD_PIECES_REFUSALS.motion["no-encoder"] });

function intercept(pieces = notRead) {
  const requests = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const target = String(url);
    const body = typeof init.body === "string" ? JSON.parse(init.body) : null;
    requests.push({ url: target, method: init.method ?? "GET", body });
    if (target === "/api/word-check" && init.method === "POST") {
      const { text, options } = parseWordCheckRequest(body);
      return Response.json(labWordRisks(text, options));
    }
    if (target === "/api/word-check/tokens" && init.method === "POST") return pieces(parseWordPiecesRequest(body));
    if (target === `/api/lab/runs/${TAKE}`) return Response.json({ run: { runId: TAKE }, intent: { mode: "i2v", prompt: TAKE_WORDS } });
    throw new Error(`unexpected ${init.method ?? "GET"} ${target}`);
  };
  restoreFetch = () => { globalThis.fetch = original; };
  return requests;
}

async function mount(pieces) {
  const requests = intercept(pieces);
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/words-tab", "@/components/rnd/lab/word-pieces-panel"] });
  const { LabWordsTab } = await runtime.load("@/components/rnd/lab/words-tab");
  const draw = () => runtime.render(LabWordsTab, {});
  draw();
  await runtime.flushEffects();
  const settle = async () => { draw(); await runtime.flushEffects(); return draw(); };
  return { runtime, draw, settle, requests };
}

const byLabel = (tree, label) => {
  const [found] = renderedNodes(tree, (candidate) => candidate.props?.["aria-label"] === label || candidate.props?.label === label);
  assert.ok(found, `no ${label}`);
  return found;
};
const box = (tree) => {
  const [found] = renderedNodes(tree, (candidate) => candidate.type === "textarea" && candidate.props.id === "lab-words-text");
  assert.ok(found, "the words box");
  return found;
};
const marks = (tree) => renderedNodes(tree, (candidate) => candidate.type === "mark").map((mark) => [renderedText(mark), mark.props["data-word-risk"]]);
const groups = (tree) => renderedNodes(tree, (candidate) => candidate.props?.["data-word-risk-group"] !== undefined);
const posts = (client, url = "/api/word-check") => client.requests.filter((request) => request.method === "POST" && request.url === url).map((request) => request.body);

test("Check the words marks each flagged word in place and lists its code, severity, reason and measured reference", async () => {
  const client = await mount();
  try {
    let tree = client.draw();
    assert.equal(renderedButton(tree, "Check the words").props.disabled, true, "nothing to check before there are words");
    const words = "A tripod stands in the snow beside her reflection.";
    box(tree).props.onChange({ target: { value: words } });
    tree = await client.settle();
    await clickRendered(renderedButton(tree, "Check the words"));
    tree = await client.settle();
    assert.deepEqual(posts(client), [{ text: words, kind: "still" }], "the words and their kind, nothing else");
    assert.equal(box(tree).props.value, words, "a check never changes the words");

    const expected = labWordRisks(words, { kind: "still" });
    const marked = marks(tree);
    for (const span of expected.spans) {
      assert.ok(marked.some(([text, codes]) => span.text.includes(text) && codes.split(" ").includes(span.code)), `${span.code} on "${span.text}" is marked`);
    }
    for (const [text, codes] of marked) {
      for (const code of codes.split(" ")) assert.ok(expected.spans.some((span) => span.code === code && span.text.includes(text)), `"${text}" is marked ${code} only because the checks flag it`);
    }
    const unmarked = renderedNodes(tree, (candidate) => candidate.props?.["data-word-check-text"] !== undefined)[0];
    assert.equal(renderedText(unmarked).replace(/\s+/g, ""), words.replace(/\s+/g, ""), "the checked words read in full, marks and all");

    const reflection = groups(tree).find((group) => group.props["data-word-risk-group"] === "her reflection");
    assert.ok(reflection, "her reflection is listed");
    const said = renderedText(reflection).replace(/\s+/g, " ");
    const copy = expected.spans.find((span) => span.code === "COPY");
    assert.ok(said.includes("COPY") && said.includes(copy.reason) && said.includes(`Measured: ${copy.measuredRef}`), said);
    assert.match(said, /the Director holds it/, "the Director's severity, in words");
    const coverage = renderedText(renderedNodes(tree, (candidate) => candidate.props?.["data-word-check-coverage"] !== undefined)[0]);
    assert.match(coverage, /CONT-FRAME-BODY/, "a check that did not run says so");

    box(client.draw()).props.onChange({ target: { value: `${words} More.` } });
    tree = await client.settle();
    assert.match(renderedText(tree), /changed since this check/, "marks for the old words are labelled as such");
  } finally {
    client.runtime.dispose();
  }
});

test("Open a take's words reads the take's own words and kind, and the shot's facts go only when said", async () => {
  const client = await mount();
  try {
    let tree = client.draw();
    const [picker] = renderedNodes(tree, (candidate) => candidate.type === "opaque-component" && candidate.props.component === "@/components/rnd/lab/take-browser/take-picker:LabTakePicker");
    assert.ok(picker, "the take picker");
    assert.equal(picker.props.lock, "is:take");
    await clickRendered(renderedButton(tree, "Open a take's words…"));
    picker.props.onPick([{ runId: TAKE, mode: "i2v" }]);
    for (let tick = 0; tick < 8; tick += 1) await new Promise((resolve) => setImmediate(resolve));
    tree = await client.settle();
    assert.equal(box(tree).props.value, TAKE_WORDS, "the take's words, exactly");
    const chosen = renderedNodes(byLabel(tree, "Whose words"), (candidate) => candidate.type === "button" && candidate.props["aria-checked"] === true);
    assert.deepEqual(chosen.map((button) => renderedText(button).trim()), ["A clip's words"], "an Image → Video take's words are a clip's");
    assert.match(renderedText(tree), /from take 11111111 \(i2v\)/);

    await clickRendered(renderedButton(tree, "Check the words"));
    tree = await client.settle();
    assert.deepEqual(posts(client).at(-1), { text: TAKE_WORDS, kind: "motion" });
    assert.ok(marks(tree).some(([text, codes]) => text === "camera" && codes.split(" ").includes("MOTION-WORD")), "clip words are read by the motion rules");

    await clickRendered(renderedButton(tree, "A still's words"));
    tree = await client.settle();
    byLabel(tree, "The still's planned frame").props.onChange({ target: { value: "medium" } });
    byLabel(client.draw(), "What the place's picture shows").props.onChange({ target: { value: "frozen stream, ice" } });
    byLabel(client.draw(), "What the place's picture lacks").props.onChange({ target: { value: "mossy boulders" } });
    const [someone] = renderedNodes(client.draw(), (candidate) => candidate.type === "input" && candidate.props.type === "checkbox");
    someone.props.onChange({ target: { checked: true } });
    tree = await client.settle();
    await clickRendered(renderedButton(tree, "Check the words"));
    assert.deepEqual(posts(client).at(-1), { text: TAKE_WORDS, kind: "still", frame: "medium", place: { shows: ["frozen stream", "ice"], lacks: ["mossy boulders"], someoneInFrame: true } });
    assert.deepEqual(posts(client, "/api/word-check/tokens").at(-1), { text: TAKE_WORDS, kind: "still" }, "the tokenizer is asked about the words and their kind, never the shot's facts");
  } finally {
    client.runtime.dispose();
  }
});

/* As the Spark's LTX tokenizer answered for these words, 2026-11-23 (tests/word-pieces.test.mjs holds the reading). */
const SPLIT = "hband bandwidth Bandwidth bndwdth stream";
const q = (piece, text, id, start, end) => ({ piece, text, word: true, id, start, end });
const LTX_PIECES = [q("h", "h", 236754, 0, 1), q("band", "band", 5163, 1, 5), q("▁bandwidth", "bandwidth", 29756, 5, 15), q("▁Band", "Band", 15570, 15, 20), q("width", "width", 2690, 20, 25),
  q("▁b", "b", 518, 25, 27), q("nd", "nd", 523, 27, 29), q("wd", "wd", 13651, 29, 31), q("th", "th", 594, 31, 33), q("▁stream", "stream", 6381, 33, 40)];
const LTX_SHA = "cc8d3a0ce36466ccc1278bf987df5f71db1719b9ca6b4118264f45cb627bfe0f";
const ADAPTERS = [
  { sha256: "d263604efa87".padEnd(64, "a"), subject: "Bandwidth", state: "available", trigger: "bndwdth" },
  { sha256: "2dece4956020".padEnd(64, "b"), subject: "Bandwidth", state: "candidate", trigger: "bndwdth" },
];
const readLtx = ({ text, kind }) => Response.json({
  kind,
  available: true,
  tokenizer: {
    model: "Gemma 4 12B, LTX 2.5's text encoder", lanes: "the LTX 2.5 clip lanes", encoderFile: "gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors",
    readFrom: "the tokenizer_json tensor inside gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors", files: [{ name: "tokenizer_json", sha256: LTX_SHA, bytes: 32169626 }],
    vocab: 262144, library: "tokenizers 0.23.3", reads: "as typed: CLIPTextEncode leaves the LTX tokenizer's template off",
  },
  pieces: LTX_PIECES,
  words: readWordPieces(text, LTX_PIECES, { names: ["Bandwidth"], adapters: ADAPTERS }),
  notes: [],
});
const panel = (tree) => renderedNodes(tree, (candidate) => candidate.props?.["data-word-pieces"] !== undefined)[0];
const flat = (node) => renderedText(node).replace(/\s+/g, " ");

test("Check the words also shows how the tokenizer reads them: each word's pieces, a word inside in the trigger check's terms, names and triggers marked, the tokenizer named and hashed", async () => {
  const client = await mount(readLtx);
  try {
    let tree = client.draw();
    await clickRendered(renderedButton(tree, "A clip's words"));
    box(client.draw()).props.onChange({ target: { value: SPLIT } });
    tree = await client.settle();
    await clickRendered(renderedButton(tree, "Check the words"));
    tree = await client.settle();
    assert.deepEqual(posts(client, "/api/word-check/tokens"), [{ text: SPLIT, kind: "motion" }], "only the words and their kind");
    assert.equal(panel(tree).props["data-word-pieces"], "read");

    const [identity] = renderedNodes(tree, (candidate) => candidate.props?.["data-word-pieces-tokenizer"] === "motion");
    const named = flat(identity);
    assert.match(named, /A clip's words: Gemma 4 12B, LTX 2\.5's text encoder/);
    assert.ok(named.includes(`tokenizer_json · 32,169,626 bytes · sha256 ${LTX_SHA}`), "the tokenizer's bytes, hashed as read");
    assert.match(named, /tokenizers 0\.23\.3; 262,144 pieces/);
    assert.match(flat(panel(tree)), /5 words: 3 split into more than one piece, 2 with a piece that is a word of its own\./);

    const flags = renderedNodes(tree, (candidate) => candidate.props?.["data-word-pieces-flag"] !== undefined);
    assert.deepEqual(flags.map((node) => node.props["data-word-pieces-flag"]), ["hband", "Bandwidth"], "lower-case bandwidth is one piece in LTX's tokenizer, so it is not flagged");
    const bandwidth = flags[1];
    assert.deepEqual(renderedNodes(bandwidth, (candidate) => candidate.props?.["data-word-piece"] !== undefined).map((chip) => renderedText(chip)), ["▁Band", "width"], "the pieces as the tokenizer wrote them");
    const reading = readWordPieces(SPLIT, LTX_PIECES).find((word) => word.text === "Bandwidth");
    assert.ok(flat(bandwidth).includes(wordPiecesAdvice(reading, "motion")), "the trigger check's terms");

    const marked = renderedNodes(tree, (candidate) => candidate.props?.["data-word-pieces-mark"] !== undefined);
    const bndwdth = marked.find((node) => node.props["data-word-pieces-mark"] === "bndwdth");
    assert.match(flat(bndwdth), /the trigger of 2 adapters for Bandwidth: d263604efa87 available, 2dece4956020 candidate/);
    assert.deepEqual(renderedNodes(bndwdth, (candidate) => candidate.props?.["data-word-piece"] !== undefined).map((chip) => renderedText(chip)), ["▁b", "nd", "wd", "th"]);
    assert.ok(marked.some((node) => node.props["data-word-pieces-mark"] === "Bandwidth" && /a character's name in your library/.test(flat(node))));
    const [every] = renderedNodes(tree, (candidate) => candidate.props?.["data-word-pieces-every"] !== undefined);
    assert.equal(renderedNodes(every, (candidate) => candidate.type === "li").length, 5, "every word, with its pieces");

    box(client.draw()).props.onChange({ target: { value: `${SPLIT} again` } });
    tree = await client.settle();
    assert.match(flat(panel(tree)), /changed since these pieces were read/);
    await clickRendered(renderedButton(tree, "A still's words"));
    tree = await client.settle();
    assert.equal(panel(tree).props["data-word-pieces"], "empty", "a clip's pieces are not left standing under a still's words");
  } finally {
    client.runtime.dispose();
  }
});

/* One word, one piece: what the tokenizer answers for a single word typed alone. */
const readOne = ({ text, kind }) => {
  const pieces = [q(text, text, 7, 0, text.length)];
  return Response.json({
    kind, available: true,
    tokenizer: { model: "Gemma 4 12B, LTX 2.5's text encoder", lanes: "the LTX 2.5 clip lanes", encoderFile: "e.safetensors", readFrom: "its tokenizer_json", files: [{ name: "tokenizer_json", sha256: LTX_SHA, bytes: 1 }], vocab: 1, library: "tokenizers", reads: "as typed" },
    pieces, words: readWordPieces(text, pieces), notes: [],
  });
};

test("only the latest ask draws its pieces: an older read that lands late, or one asked before the kind changed, is dropped", async () => {
  let release = null;
  const client = await mount((asked) => (asked.text === "slower" ? new Promise((resolve) => { release = () => resolve(readOne(asked)); }) : readOne(asked)));
  try {
    let tree = client.draw();
    await clickRendered(renderedButton(tree, "A clip's words"));
    box(client.draw()).props.onChange({ target: { value: "slower" } });
    tree = await client.settle();
    await clickRendered(renderedButton(tree, "Check the words"));
    tree = await client.settle();
    assert.equal(panel(tree).props["data-word-pieces"], "reading");
    box(tree).props.onChange({ target: { value: "faster" } });
    tree = await client.settle();
    await clickRendered(renderedButton(tree, "Check the words"));
    tree = await client.settle();
    assert.equal(panel(tree).props["data-word-pieces"], "read");
    release();
    tree = await client.settle();
    assert.equal(panel(tree).props["data-word-pieces"], "read");
    assert.doesNotMatch(flat(panel(tree)), /changed since these pieces were read/, "the reading on screen is the latest words'");
    const [every] = renderedNodes(tree, (candidate) => candidate.props?.["data-word-pieces-every"] !== undefined);
    assert.match(flat(every), /faster/);
    assert.doesNotMatch(flat(every), /slower/);

    box(tree).props.onChange({ target: { value: "slower" } });
    tree = await client.settle();
    await clickRendered(renderedButton(tree, "Check the words"));
    tree = await client.settle();
    await clickRendered(renderedButton(tree, "A still's words"));
    tree = await client.settle();
    assert.equal(panel(tree).props["data-word-pieces"], "empty");
    release();
    tree = await client.settle();
    assert.equal(panel(tree).props["data-word-pieces"], "empty", "a clip's reading never lands under a still's words");
  } finally {
    client.runtime.dispose();
  }
});

test("still words that cannot be tokenized say so plainly with no piece drawn, and a failed reading never holds up the marks", async () => {
  let client = await mount();
  try {
    let tree = client.draw();
    box(tree).props.onChange({ target: { value: "A tripod stands by the Bandwidth bridge." } });
    tree = await client.settle();
    await clickRendered(renderedButton(tree, "Check the words"));
    tree = await client.settle();
    const [unavailable] = renderedNodes(tree, (candidate) => candidate.props?.["data-word-pieces-unavailable"] === "still");
    assert.ok(unavailable);
    assert.equal(flat(unavailable), WORD_PIECES_REFUSALS.still["no-interpreter"], "the reason as written, once");
    assert.match(flat(unavailable), /still words are not tokenized here/);
    assert.equal(renderedNodes(tree, (candidate) => candidate.props?.["data-word-piece"] !== undefined).length, 0, "no piece is drawn for still words");
    assert.ok(marks(tree).some(([text]) => text === "tripod"), "the checks' marks stand");
  } finally {
    client.runtime.dispose();
  }
  client = await mount(() => Response.json({ error: "The words could not be split into the tokenizer's pieces." }, { status: 500 }));
  try {
    let tree = client.draw();
    box(tree).props.onChange({ target: { value: "A tripod stands." } });
    tree = await client.settle();
    await clickRendered(renderedButton(tree, "Check the words"));
    tree = await client.settle();
    assert.equal(panel(tree).props["data-word-pieces"], "error");
    assert.match(flat(panel(tree)), /The pieces could not be read: The words could not be split into the tokenizer's pieces\./);
    assert.ok(marks(tree).some(([text]) => text === "tripod"), "the marks are drawn all the same");
  } finally {
    client.runtime.dispose();
  }
});
