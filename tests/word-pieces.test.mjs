/**
 * HOW THE MODEL READS THESE WORDS (issue #276, part 1): the Word check's tokenizer view.
 *
 * The pieces below are what the Spark's real tokenizers answered on 2026-11-23 for "hband bandwidth Bandwidth bndwdth
 * stream" (lib/qa/trigger_tokens.py, read-only): LTX 2.5's Gemma tokenizer out of
 * gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors (tokenizer_json sha256 cc8d3a0c…, the BF16 file's is
 * byte-identical), and the FLUX.2 klein lanes' Qwen tokenizer as ComfyUI 0.45.0 builds it (transformers 5.17.0
 * Qwen2Tokenizer from comfy/text_encoders/qwen25_tokenizer). On the Spark the same day, the Word check's pieces for
 * hband, bandwidth, Bandwidth, bndwdth and stream equalled the trigger check's on the same encoder file (start and
 * mid-sentence forms, and inside one sentence), and its ids equalled ComfyUI's own `_Gemma4Tokenizer` and
 * `KleinTokenizer.tokenize_with_weights` on six texts, with no gap in any reading. Note what the real tokenizer says:
 * lower-case "bandwidth" is ONE piece in both; "Bandwidth" is Band + width.
 *
 * What is held here:
 *  - pieces become words, each with its pieces and the trigger check's own rule (`isMeaningfulPiece`), so the two tools
 *    agree on every word: Bandwidth = Band · width (word inside), hband = h · band, bndwdth = fragments, stream whole;
 *  - one exception, in the Word check only: a word that is one word-piece and a common ending ("hums", hum · s) is not
 *    flagged on prose, while the trigger check, unchanged, still flags it; an adapter's trigger keeps the trigger rule;
 *  - one read at a time, two more waiting, "busy" past that; a reading kept by kind, words and the tokenizer's files;
 *    a read that runs past its time is killed;
 *  - the pieces cover the words with no gap, offsets in UTF-16 (an emoji is two units), and a reading with a gap or a
 *    piece outside the words is refused, never shown;
 *  - library names (as W22 finds them) and adapter triggers (exact case, as the adapter refusal finds them) are marked;
 *  - the advice says what the trigger check says and no more;
 *  - the server reads clip words from the LTX encoder with the cockpit interpreter, and still words with ComfyUI's
 *    interpreter only: a still request NEVER touches the LTX encoder or returns its pieces, and says plainly when
 *    still words cannot be tokenized;
 *  - every refusal is a fixed sentence (a failure's own text, which can name host paths, never reaches the answer);
 *  - where ComfyUI changes the words before its tokenizer (a backslashed bracket, `embedding:`), the reading says so;
 *  - POST /api/word-check/tokens refuses what it cannot read and calls no service.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const {
  readWordPieces, wordPiecesGap, wordPiecesAdvice, wordPiecesSummary, wordPiecesVerdict, adapterTriggerMarks, parseWordPiecesRequest, comfyPreprocessNotes,
  WordPiecesCoverageError, WordPiecesRequestError, WORD_PIECES_MAX_CHARS, WORD_ENDINGS,
} = await import("@/lib/projects/word-pieces");
const { triggerFinding } = await import("@/lib/training/trigger-check");
const { WORD_CHECK_MAX_CHARS } = await import("@/lib/projects/word-risks");
const { readWordPiecesFor, kleinEncoderCarriesTokenizer, parseWordPiecesOutput, WORD_PIECES_REFUSALS } = await import("@/lib/training/word-pieces-server");
const route = await import("@/app/api/word-check/tokens/route");

const TEXT = "hband bandwidth Bandwidth bndwdth stream";
const p = (piece, text, word, id, start, end) => ({ piece, text, word, id, start, end });
/* As the Spark's tokenizers answered, 2026-11-23. */
const LTX = [
  p("h", "h", true, 236754, 0, 1), p("band", "band", true, 5163, 1, 5), p("▁bandwidth", "bandwidth", true, 29756, 5, 15),
  p("▁Band", "Band", true, 15570, 15, 20), p("width", "width", true, 2690, 20, 25), p("▁b", "b", true, 518, 25, 27),
  p("nd", "nd", true, 523, 27, 29), p("wd", "wd", true, 13651, 29, 31), p("th", "th", true, 594, 31, 33), p("▁stream", "stream", true, 6381, 33, 40),
];
const KLEIN = [
  p("h", "h", true, 71, 0, 1), p("band", "band", true, 7053, 1, 5), p("Ġbandwidth", "bandwidth", true, 33394, 5, 15),
  p("ĠBand", "Band", true, 16936, 15, 20), p("width", "width", true, 3098, 20, 25), p("Ġb", "b", true, 293, 25, 27),
  p("nd", "nd", true, 303, 27, 29), p("wd", "wd", true, 6377, 29, 31), p("th", "th", true, 339, 31, 33), p("Ġstream", "stream", true, 4269, 33, 40),
];
const LTX_TOKENIZER = { encoderFile: "gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors", carriesTokenizer: true, files: [{ name: "tokenizer_json", sha256: "cc8d3a0ce36466ccc1278bf987df5f71db1719b9ca6b4118264f45cb627bfe0f", bytes: 32169626 }], vocab: 262144, library: "tokenizers 0.23.3", template: null };
const KLEIN_TOKENIZER = {
  encoderFile: null, carriesTokenizer: false, vocab: 151669, library: "transformers 5.17.0 Qwen2Tokenizer",
  files: [{ name: "merges.txt", sha256: "8831e4f1a044471340f7c0a83d7bd71306a5b867e95fd870f74d0c5308a904d5", bytes: 1671853 }, { name: "tokenizer_config.json", sha256: "49292bd4a58a43382bf01311bc3ed7a151a7f16fe07d155e900ea1af281555db", bytes: 8018 }, { name: "vocab.json", sha256: "ca10d7e9fb3ed18575dd1e277a2579c16d108e32f27439684afa0e10b1440910", bytes: 2776833 }],
  template: "<|im_start|>user\n{}<|im_end|>\n<|im_start|>assistant\n<think>\n\n</think>\n\n", folder: "comfy/text_encoders/qwen25_tokenizer", comfyVersion: "0.45.0",
  source: { file: "comfy/text_encoders/flux.py", sha256: "523374ef6b9599ac5f3c74b60f2835394cececcabf7b7b1b2055659cf7a3355c" },
};
const answerLine = (tokenizer, pieces) => `${JSON.stringify({ ok: true, tokenizer, pieces })}\n`;
const verdicts = (words) => Object.fromEntries(words.map((word) => [word.text, [word.verdict, [...word.words]]]));

test("the pieces become words with the trigger check's own rule: Bandwidth is Band · width, hband is h · band, bndwdth means nothing", () => {
  for (const pieces of [LTX, KLEIN]) {
    const words = readWordPieces(TEXT, pieces);
    assert.deepEqual(verdicts(words), {
      hband: ["word-inside", ["band"]],
      bandwidth: ["whole", []],
      Bandwidth: ["word-inside", ["Band", "width"]],
      bndwdth: ["fragments", []],
      stream: ["whole", []],
    });
    assert.deepEqual(words.find((word) => word.text === "Bandwidth").pieces.map((piece) => piece.piece), pieces === LTX ? ["▁Band", "width"] : ["ĠBand", "width"], "the pieces exactly as the tokenizer wrote them, word-start marker included");
    /* Both tools agree: every split word's flagged pieces are the trigger check's finding on the same pieces. */
    for (const word of words.filter((entry) => entry.pieces.length > 1)) {
      assert.deepEqual([...word.words], [...triggerFinding({ trigger: word.text, start: word.pieces, mid: word.pieces }).words], word.text);
    }
    assert.deepEqual({ ...wordPiecesSummary(words) }, { words: 5, split: 3, wordInside: 2, wordAndEnding: 0 });
  }
});

/* "Bandwidth's coat hums; the streams glowed, humming quietly. She walked." as the Spark's tokenizers answered it, 2026-11-23. */
const PROSE = "Bandwidth's coat hums; the streams glowed, humming quietly. She walked.";
const PROSE_LTX = [
  p("Band", "Band", true, 50916, 0, 4), p("width", "width", true, 2690, 4, 9), p("'", "'", false, 236789, 9, 10), p("s", "s", true, 236751, 10, 11),
  p("▁coat", "coat", true, 15674, 11, 16), p("▁hum", "hum", true, 2346, 16, 20), p("s", "s", true, 236751, 20, 21), p(";", ";", false, 236793, 21, 22),
  p("▁the", "the", true, 506, 22, 26), p("▁streams", "streams", true, 25568, 26, 34), p("▁glow", "glow", true, 19462, 34, 39), p("ed", "ed", true, 524, 39, 41),
  p(",", ",", false, 236764, 41, 42), p("▁humming", "humming", true, 87456, 42, 50), p("▁quietly", "quietly", true, 36574, 50, 58), p(".", ".", false, 236761, 58, 59),
  p("▁She", "She", true, 2625, 59, 63), p("▁walked", "walked", true, 16393, 63, 70), p(".", ".", false, 236761, 70, 71),
];
const PROSE_KLEIN = [
  p("Band", "Band", true, 33744, 0, 4), p("width", "width", true, 3098, 4, 9), p("'s", "'s", false, 594, 9, 11), p("Ġcoat", "coat", true, 22875, 11, 16),
  p("Ġhum", "hum", true, 2784, 16, 20), p("s", "s", true, 82, 20, 21), p(";", ";", false, 26, 21, 22), p("Ġthe", "the", true, 279, 22, 26),
  p("Ġstreams", "streams", true, 23045, 26, 34), p("Ġgl", "gl", true, 2770, 34, 37), p("owed", "owed", true, 12817, 37, 41), p(",", ",", false, 11, 41, 42),
  p("Ġhumming", "humming", true, 86327, 42, 50), p("Ġquietly", "quietly", true, 29566, 50, 58), p(".", ".", false, 13, 58, 59), p("ĠShe", "She", true, 2932, 59, 63),
  p("Ġwalked", "walked", true, 14858, 63, 70), p(".", ".", false, 13, 70, 71),
];

test("on prose a word and its common ending is not flagged (hums is hum · s), Bandwidth and hband still are, and the trigger check is unchanged", () => {
  const ltx = verdicts(readWordPieces(PROSE, PROSE_LTX));
  assert.deepEqual(ltx.hums, ["word-and-ending", []], "hum · s: the word inside is the word itself");
  assert.deepEqual(ltx.glowed, ["word-and-ending", []], "glow · ed");
  assert.deepEqual(ltx.Bandwidth, ["word-inside", ["Band", "width"]]);
  assert.deepEqual(ltx.humming, ["whole", []]);
  const klein = verdicts(readWordPieces(PROSE, PROSE_KLEIN));
  assert.deepEqual(klein.hums, ["word-and-ending", []]);
  assert.deepEqual(klein.glowed, ["word-inside", ["owed"]], "narrow: gl · owed is no word and an ending, so it is still flagged");
  assert.deepEqual(klein.Bandwidth, ["word-inside", ["Band", "width"]]);
  assert.deepEqual({ ...wordPiecesSummary(readWordPieces(PROSE, PROSE_LTX)) }, { words: 11, split: 3, wordInside: 1, wordAndEnding: 2 });

  /* The other way: the same pieces in the trigger check still flag "hum", exactly as before. */
  const hums = readWordPieces(PROSE, PROSE_LTX).find((word) => word.text === "hums").pieces;
  const finding = triggerFinding({ trigger: "hums", start: hums, mid: hums });
  assert.deepEqual([finding.verdict, [...finding.words], finding.split], ["word-inside", ["hum"], "hum · s"]);
  /* And the names the owner asked about are untouched by the exception. */
  for (const pieces of [LTX, KLEIN]) {
    const words = verdicts(readWordPieces(TEXT, pieces));
    assert.deepEqual(words.Bandwidth, ["word-inside", ["Band", "width"]]);
    assert.deepEqual(words.hband, ["word-inside", ["band"]]);
  }
});

test("an ending only sets itself aside: a longer split is still read by the trigger rule, and an adapter's trigger keeps the rule whole", () => {
  const w = (text, word = true) => ({ text, word });
  assert.ok(["s", "es", "ed", "d", "ing", "er", "ers", "est", "ly", "'s", "’s"].every((ending) => WORD_ENDINGS.has(ending)));
  assert.deepEqual(wordPiecesVerdict([w("band"), w("s")]), { verdict: "word-and-ending", words: [] });
  assert.deepEqual(wordPiecesVerdict([w("h"), w("band"), w("s")]), { verdict: "word-inside", words: ["band"] }, "hbands is still flagged for band");
  assert.deepEqual(wordPiecesVerdict([w("Band"), w("width")]), { verdict: "word-inside", words: ["Band", "width"] }, "width is no ending");
  assert.deepEqual(wordPiecesVerdict([w("xq", false), w("s")]), { verdict: "fragments", words: [] }, "a stem that is no word is a fragment, as before");
  /* An ending the vocabulary holds as a word never flags a word by itself on prose; the trigger check still counts it. */
  const ing = [w("b"), w("nd"), w("wd"), w("th"), w("ing")];
  assert.deepEqual(wordPiecesVerdict(ing), { verdict: "fragments", words: [] });
  assert.deepEqual([...triggerFinding({ trigger: "bndwdthing", start: ing, mid: ing }).words], ["ing"]);
  /* An ending inside the word only: the part of the last piece that falls in the word is what is read. */
  assert.deepEqual(wordPiecesVerdict([w("hum"), w("s.", false)], { lastInWord: "s" }), { verdict: "word-and-ending", words: [] });
  /* An adapter's trigger in the words is read by the trigger check's rule alone. */
  assert.deepEqual(wordPiecesVerdict([w("band"), w("s")], { trigger: true }), { verdict: "word-inside", words: ["band"] });
  const zeros = readWordPieces("zeros waits", [p("zero", "zero", true, 1, 0, 4), p("s", "s", true, 2, 4, 5), p("▁waits", "waits", true, 3, 5, 11)], {
    adapters: [{ sha256: "a".repeat(64), subject: "Zero", state: "available", trigger: "zeros" }],
  });
  assert.deepEqual([zeros[0].verdict, [...zeros[0].words], zeros[0].trigger?.trigger], ["word-inside", ["zero"], "zeros"]);
});

test("every word's pieces cover the words with no gap, in UTF-16 offsets, and a reading with a gap is refused", () => {
  assert.equal(wordPiecesGap(TEXT, LTX), null);
  for (const word of readWordPieces(TEXT, LTX)) {
    assert.equal(word.pieces.map((piece) => TEXT.slice(piece.start, piece.end)).join("").trimStart(), word.text, `${word.text}'s pieces spell it`);
  }
  /* "… é 😀 x" as the Spark's Gemma tokenizer answered: the emoji is two UTF-16 units under one piece. */
  const emoji = "hband é 😀 x";
  const pieces = [p("h", "h", true, 236754, 0, 1), p("band", "band", true, 5163, 1, 5), p("▁é", "é", true, 1559, 5, 7), p("▁😀", "😀", false, 163543, 7, 10), p("▁x", "x", true, 1123, 10, 12)];
  assert.equal(wordPiecesGap(emoji, pieces), null);
  assert.equal(emoji.slice(7, 10), " 😀");
  assert.deepEqual(readWordPieces(emoji, pieces).map((word) => word.text), ["hband", "é", "x"], "a word is letters and digits; the emoji is covered but no word");

  const dropped = LTX.filter((piece) => piece.piece !== "width");
  assert.match(wordPiecesGap(TEXT, dropped), /no piece covers 20–25/);
  assert.throws(() => readWordPieces(TEXT, dropped), WordPiecesCoverageError);
  assert.throws(() => readWordPieces(TEXT, [...LTX.slice(0, -1), p("▁stream", "stream", true, 6381, 33, 41)]), WordPiecesCoverageError, "a piece past the end of the words");
  assert.throws(() => readWordPieces(TEXT, LTX.slice(0, -1)), WordPiecesCoverageError, "the words' end uncovered");
  assert.throws(() => readWordPieces(TEXT, [LTX[1], LTX[0], ...LTX.slice(2)]), WordPiecesCoverageError, "pieces out of order");
});

test("your library's names and your adapters' triggers are marked for what they are", () => {
  const adapters = [
    { sha256: "2dece4956020".padEnd(64, "0"), subject: "Bandwidth", state: "candidate", trigger: "bndwdth" },
    { sha256: "d263604efa87".padEnd(64, "0"), subject: "Bandwidth", state: "available", trigger: "bndwdth" },
    { sha256: "9ec26806fc09".padEnd(64, "0"), subject: "Bandwidth", state: "candidate", trigger: "hband" },
  ];
  const words = readWordPieces(TEXT, LTX, { names: ["Bandwidth"], adapters });
  const at = (text) => words.find((word) => word.text === text);
  assert.equal(at("Bandwidth").libraryName, "Bandwidth");
  assert.equal(at("bandwidth").libraryName, "Bandwidth", "a name in any case, as W22 finds it");
  assert.equal(at("bndwdth").trigger.trigger, "bndwdth");
  assert.deepEqual(at("bndwdth").trigger.adapters.map((adapter) => adapter.state), ["available", "candidate"], "the available adapter first");
  assert.equal(at("hband").trigger.trigger, "hband");
  assert.equal(at("stream").libraryName, null);
  assert.equal(at("stream").trigger, null);
  const wrongCase = readWordPieces("Bndwdth waits", [p("B", "B", true, 1, 0, 1), p("nd", "nd", true, 2, 1, 3), p("wd", "wd", true, 3, 3, 5), p("th", "th", true, 4, 5, 7), p("▁waits", "waits", true, 5, 7, 13)], { adapters });
  assert.equal(wrongCase[0].trigger, null, "a trigger is matched in its exact case, as the adapter refusal matches it");
  assert.deepEqual(adapterTriggerMarks(adapters).map((mark) => [mark.trigger, mark.adapters.length]), [["bndwdth", 2], ["hband", 1]]);
});

test("the advice says what the trigger check says, and claims nothing it did not measure", () => {
  const bandwidth = readWordPieces(TEXT, LTX).find((word) => word.text === "Bandwidth");
  const motion = wordPiecesAdvice(bandwidth, "motion");
  assert.match(motion, /^Read as Band · width: “Band” and “width” are pieces the vocabulary also holds as words on their own\./);
  assert.match(motion, /The trigger check flags such a piece because it may carry that word's meaning\./);
  assert.match(motion, /seen once, on LTX, for Bandwidth's trigger “hband” \(h · band\): one seed pair/);
  assert.match(motion, /looked at, not scored, and not rendered without the trigger/, "what LTX_2_5_REFERENCE records, and what it did not run");
  const still = wordPiecesAdvice(readWordPieces(TEXT, KLEIN).find((word) => word.text === "Bandwidth"), "still");
  assert.match(still, /seen only on LTX, for Bandwidth's trigger “hband”, in one seed pair; never on this still encoder/);
  for (const advice of [motion, still]) {
    assert.doesNotMatch(advice, /\bwill\b|draws? (?:it|the)|wrong/i, "never that a split word will be drawn wrongly");
    assert.doesNotMatch(advice, /\bcarries\b|\bmeasured\b/, "no unhedged rule, and no measurement that was not made");
  }
});

function places() {
  const modelsDir = mkdtempSync(path.join(os.tmpdir(), "zb-word-pieces-models-"));
  mkdirSync(path.join(modelsDir, "text_encoders"));
  writeFileSync(path.join(modelsDir, "text_encoders", "gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors"), "not read by the stub");
  const comfyDir = mkdtempSync(path.join(os.tmpdir(), "zb-word-pieces-comfy-"));
  mkdirSync(path.join(comfyDir, "comfy", "text_encoders"), { recursive: true });
  writeFileSync(path.join(comfyDir, "comfy", "text_encoders", "flux.py"), "# read by the script, not by this stub\n");
  return { modelsDir, comfyDir };
}

function recorder(answer) {
  const calls = [];
  const run = async (args, stdin) => { calls.push({ args: [...args], stdin }); return typeof answer === "function" ? answer(args, stdin) : { stdout: answer }; };
  return { calls, run };
}

test("clip words are read from LTX's encoder with the cockpit interpreter, still words with ComfyUI's, and a still request never touches LTX", async () => {
  const { modelsDir, comfyDir } = places();
  const cockpit = recorder(answerLine(LTX_TOKENIZER, LTX));
  const comfy = recorder(answerLine(KLEIN_TOKENIZER, KLEIN));
  const dependencies = { modelsDir, comfyDir, runCockpit: cockpit.run, runComfy: comfy.run };

  const clip = await readWordPiecesFor({ text: TEXT, kind: "motion" }, dependencies);
  assert.equal(clip.available, true);
  assert.equal(cockpit.calls.length, 1);
  assert.deepEqual(cockpit.calls[0].args.slice(1), ["--text", path.join(modelsDir, "text_encoders", "gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors")]);
  assert.match(cockpit.calls[0].args[0], /lib\/qa\/trigger_tokens\.py$/);
  assert.deepEqual(JSON.parse(cockpit.calls[0].stdin), { text: TEXT }, "only the words go to the script");
  assert.deepEqual(clip.pieces.map((piece) => piece.id), LTX.map((piece) => piece.id));
  assert.match(clip.tokenizer.model, /Gemma 4 12B, LTX 2\.5's text encoder/);
  assert.match(clip.tokenizer.readFrom, /tokenizer_json tensor inside gemma4-12b-with-proj-ltx-2\.5-comfy-int8-convrot\.safetensors/);
  assert.equal(clip.tokenizer.files[0].sha256, LTX_TOKENIZER.files[0].sha256);
  assert.equal(comfy.calls.length, 0);

  const still = await readWordPiecesFor({ text: TEXT, kind: "still" }, dependencies);
  assert.equal(still.available, true);
  assert.equal(cockpit.calls.length, 1, "a still request never runs the LTX read");
  assert.deepEqual(comfy.calls[0].args.slice(1), ["--text-klein", comfyDir]);
  assert.deepEqual(still.pieces.map((piece) => piece.id), KLEIN.map((piece) => piece.id));
  assert.ok(still.pieces.every((piece) => !piece.piece.includes("▁")), "no LTX piece in a still's reading");
  assert.match(still.tokenizer.model, /Qwen3-4B/);
  assert.equal(still.tokenizer.encoderFile, "qwen_3_4b.safetensors");
  assert.match(still.tokenizer.readFrom, /ComfyUI 0\.45\.0's own comfy\/text_encoders\/qwen25_tokenizer, the folder its KleinTokenizer names \(comfy\/text_encoders\/flux\.py, sha256 523374ef6b95\); qwen_3_4b\.safetensors is not on this machine/);
  assert.match(still.tokenizer.reads, /<\|im_start\|>user\\n\{your words\}<\|im_end\|>/);
  assert.deepEqual(still.tokenizer.files.map((file) => file.name), ["merges.txt", "tokenizer_config.json", "vocab.json"]);

  /* No ComfyUI interpreter here: still words are not tokenized, and LTX is never asked instead. */
  const bare = mkdtempSync(path.join(os.tmpdir(), "zb-word-pieces-bare-"));
  mkdirSync(path.join(bare, "comfy", "text_encoders"), { recursive: true });
  writeFileSync(path.join(bare, "comfy", "text_encoders", "flux.py"), "");
  const refused = await readWordPiecesFor({ text: TEXT, kind: "still" }, { modelsDir, comfyDir: bare, runCockpit: cockpit.run });
  assert.deepEqual(refused, { kind: "still", available: false, reason: WORD_PIECES_REFUSALS.still["no-interpreter"] });
  assert.equal(cockpit.calls.length, 1, "still LTX was not asked");
  const noSource = await readWordPiecesFor({ text: TEXT, kind: "still" }, { modelsDir, comfyDir: mkdtempSync(path.join(os.tmpdir(), "zb-word-pieces-empty-")), runComfy: comfy.run, runCockpit: cockpit.run });
  assert.deepEqual(noSource, { kind: "still", available: false, reason: WORD_PIECES_REFUSALS.still["no-comfy-source"] });
  assert.equal(cockpit.calls.length, 1);
  const noEncoder = await readWordPiecesFor({ text: TEXT, kind: "motion" }, { modelsDir: mkdtempSync(path.join(os.tmpdir(), "zb-word-pieces-none-")), runCockpit: cockpit.run });
  assert.deepEqual(noEncoder, { kind: "motion", available: false, reason: WORD_PIECES_REFUSALS.motion["no-encoder"] });
});

test("where ComfyUI changes the words before its tokenizer (a backslashed bracket, an embedding name), the reading says so", async () => {
  for (const kind of ["still", "motion"]) {
    assert.deepEqual(comfyPreprocessNotes(TEXT, kind), []);
    assert.deepEqual(comfyPreprocessNotes("(a bracket) is kept", kind), [], "a bare bracket reaches the tokenizer as typed: weights are off on both paths");
    assert.match(comfyPreprocessNotes("a \\(bracket\\)", kind).join(), /drops a backslash before a bracket/);
    assert.equal(comfyPreprocessNotes("look at embedding:thing", kind).length, 1);
    assert.deepEqual(comfyPreprocessNotes("noembedding:thing", kind), [], "only after whitespace, as ComfyUI splits");
  }
  /* ComfyUI's own classes on the Spark, 2026-11-23: a still's words follow "user\n" in KleinTokenizer's template, so
     "embedding:" at their start is split and, with no such embedding, dropped; a clip's words reach the split as typed,
     and LTX's Gemma4SDTokenizer passes no embedding folder, so the words are split there and nothing is dropped. */
  assert.match(comfyPreprocessNotes("embedding:thing at the start", "still").join(), /at the start of the words, or after a space or line break, as an embedding's name/);
  assert.deepEqual(comfyPreprocessNotes("embedding:thing at the start", "motion"), [], "nothing precedes a clip's words");
  assert.match(comfyPreprocessNotes("look at embedding:thing", "motion").join(), /splits the words before “embedding:” after a space or line break/);
  assert.doesNotMatch(comfyPreprocessNotes("look at embedding:thing", "motion").join(), /embedding's name/, "LTX's tokenizer reads no embedding");
  const { modelsDir } = places();
  const text = "hband \\(x";
  const pieces = [...LTX.slice(0, 2), p("▁\\", "\\", false, 1, 5, 7), p("(", "(", false, 2, 7, 8), p("x", "x", true, 3, 8, 9)];
  const answer = await readWordPiecesFor({ text, kind: "motion" }, { modelsDir, runCockpit: async () => ({ stdout: answerLine(LTX_TOKENIZER, pieces) }) });
  assert.equal(answer.available, true);
  assert.deepEqual([...answer.notes], comfyPreprocessNotes(text, "motion"));
});

test("a read that fails answers a fixed sentence: never the failure's own text, never a reading with a gap", async () => {
  const { modelsDir, comfyDir } = places();
  const SECRET = "ENOENT: /home/private-user/.zb-secret/venv/bin/python";
  const thrown = await readWordPiecesFor({ text: TEXT, kind: "still" }, { modelsDir, comfyDir, runComfy: async () => { throw Object.assign(new Error(SECRET), { stdout: "" }); } });
  assert.deepEqual(thrown, { kind: "still", available: false, reason: WORD_PIECES_REFUSALS.still.unreadable });
  assert.doesNotMatch(JSON.stringify(thrown), /private-user/);
  const refusedByScript = await readWordPiecesFor({ text: TEXT, kind: "still" }, { modelsDir, comfyDir, runComfy: async () => { throw Object.assign(new Error("exit 1"), { stdout: '{"ok": false, "code": "comfy-shape"}\n' }); } });
  assert.equal(refusedByScript.reason, WORD_PIECES_REFUSALS.still["comfy-shape"]);
  const garbage = await readWordPiecesFor({ text: TEXT, kind: "motion" }, { modelsDir, runCockpit: async () => ({ stdout: `Traceback ${SECRET}\n` }) });
  assert.deepEqual(garbage, { kind: "motion", available: false, reason: WORD_PIECES_REFUSALS.motion.unreadable });
  const gap = await readWordPiecesFor({ text: TEXT, kind: "motion" }, { modelsDir, runCockpit: async () => ({ stdout: answerLine(LTX_TOKENIZER, LTX.filter((piece) => piece.piece !== "width")) }) });
  assert.deepEqual(gap, { kind: "motion", available: false, reason: WORD_PIECES_REFUSALS.coverage });
  const tooLong = await readWordPiecesFor({ text: "x".repeat(6_001), kind: "motion" }, { modelsDir, runCockpit: async () => { throw new Error("not reached"); } });
  assert.equal(tooLong.reason, WORD_PIECES_REFUSALS["too-long"]);
  /* The script's answer is held to its shape. */
  assert.deepEqual(parseWordPiecesOutput(answerLine({ ...LTX_TOKENIZER, files: [{ name: "x", sha256: "nothex", bytes: 1 }] }, LTX)), { code: "unreadable" });
  assert.deepEqual(parseWordPiecesOutput(answerLine(LTX_TOKENIZER, [{ ...LTX[0], start: -1 }])), { code: "unreadable" });
  assert.deepEqual(parseWordPiecesOutput('{"ok": false, "code": "Some Raw Text"}'), { code: "unreadable" });
});

const settled = () => new Promise((resolve) => setImmediate(resolve));
/* A one-word reading for any one-word text, as the script would answer it. */
const oneWord = (stdin) => { const { text } = JSON.parse(stdin); return { stdout: answerLine(LTX_TOKENIZER, [p(text, text, true, 7, 0, text.length)]) }; };

test("one read at a time, two more wait their turn, and past that the answer is busy, never another interpreter", async () => {
  const { modelsDir } = places();
  let running = 0;
  let most = 0;
  let open = false;
  const asked = [];
  const gates = [];
  const runCockpit = async (args, stdin) => {
    asked.push(JSON.parse(stdin).text);
    running += 1;
    most = Math.max(most, running);
    if (!open) await new Promise((resolve) => gates.push(resolve));
    running -= 1;
    return oneWord(stdin);
  };
  const reads = ["queuea", "queueb", "queuec", "queued"].map((text) => readWordPiecesFor({ text, kind: "motion" }, { modelsDir, runCockpit }));
  try {
    /* Raced against a turn of the event loop, so a fourth read that queued instead fails here rather than hanging the file. */
    assert.deepEqual(await Promise.race([reads[3], settled().then(() => "still waiting")]), { kind: "motion", available: false, reason: WORD_PIECES_REFUSALS.busy }, "a fourth read is refused at once");
    for (let released = 0; released < 3; released += 1) {
      await settled();
      assert.equal(gates.length, 1, "exactly one read runs");
      gates.shift()();
    }
    const answers = await Promise.all(reads.slice(0, 3));
    assert.deepEqual(answers.map((answer) => answer.available), [true, true, true]);
    assert.deepEqual(asked, ["queuea", "queueb", "queuec"], "in the order asked; the refused one never ran");
    assert.equal(most, 1);
  } finally {
    /* Whatever failed above, the module's one queue is left empty for the tests after this one. */
    open = true;
    while (gates.length) gates.shift()();
    await Promise.all(reads);
  }
  /* The queue is free again. */
  open = false;
  const after = readWordPiecesFor({ text: "queuee", kind: "motion" }, { modelsDir, runCockpit });
  await settled();
  gates.shift()();
  assert.equal((await after).available, true);
});

test("a reading is kept by kind, words and the tokenizer's files, so asking again starts no interpreter; a failure is never kept", async () => {
  const { modelsDir, comfyDir } = places();
  const cockpit = recorder((args, stdin) => oneWord(stdin));
  const comfy = recorder((args, stdin) => { const { text } = JSON.parse(stdin); return { stdout: answerLine(KLEIN_TOKENIZER, [p(text, text, true, 9, 0, text.length)]) }; });
  const dependencies = { modelsDir, comfyDir, runCockpit: cockpit.run, runComfy: comfy.run };
  const first = await readWordPiecesFor({ text: "kept", kind: "motion" }, dependencies);
  const again = await readWordPiecesFor({ text: "kept", kind: "motion", libraryNames: ["Kept"] }, dependencies);
  assert.equal(cockpit.calls.length, 1, "the same words, the same encoder file: no second interpreter");
  assert.deepEqual(again.pieces, first.pieces);
  assert.equal(again.words[0].libraryName, "Kept", "the marks are read afresh from this request's library");
  await readWordPiecesFor({ text: "kept", kind: "still" }, dependencies);
  assert.equal(comfy.calls.length, 1, "a still read is its own key, on ComfyUI's interpreter");
  assert.equal(cockpit.calls.length, 1);
  await readWordPiecesFor({ text: "kept again", kind: "motion" }, dependencies);
  assert.equal(cockpit.calls.length, 2, "other words, another read");
  writeFileSync(path.join(modelsDir, "text_encoders", "gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors"), "another encoder file, another size");
  await readWordPiecesFor({ text: "kept", kind: "motion" }, dependencies);
  assert.equal(cockpit.calls.length, 3, "a changed encoder file is read again");

  let fail = true;
  const flaky = recorder((args, stdin) => { if (fail) { fail = false; throw Object.assign(new Error("exit 1"), { stdout: "" }); } return oneWord(stdin); });
  const refused = await readWordPiecesFor({ text: "flaky", kind: "motion" }, { modelsDir, runCockpit: flaky.run });
  assert.equal(refused.available, false);
  assert.equal((await readWordPiecesFor({ text: "flaky", kind: "motion" }, { modelsDir, runCockpit: flaky.run })).available, true);
  assert.equal(flaky.calls.length, 2, "a refusal is asked again, never kept");
});

test("a read that runs past its time is killed, and answers a fixed sentence", async () => {
  const { modelsDir } = places();
  const root = mkdtempSync(path.join(os.tmpdir(), "zb-word-pieces-slow-comfy-"));
  mkdirSync(path.join(root, "comfy", "text_encoders"), { recursive: true });
  writeFileSync(path.join(root, "comfy", "text_encoders", "flux.py"), "");
  mkdirSync(path.join(root, "venv", "bin"), { recursive: true });
  const pidFile = path.join(root, "pid");
  /* An "interpreter" that never answers: it records its pid and becomes a long sleep (the same process). */
  writeFileSync(path.join(root, "venv", "bin", "python"), `#!/bin/sh\necho $$ > '${pidFile}'\nexec sleep 60\n`, { mode: 0o755 });
  const started = Date.now();
  const answer = await readWordPiecesFor({ text: "words that are never read", kind: "still" }, { modelsDir, comfyDir: root, timeoutMs: 1_500 });
  assert.deepEqual(answer, { kind: "still", available: false, reason: WORD_PIECES_REFUSALS.still.unreadable });
  assert.ok(Date.now() - started < 15_000, "answered at its time, not when the interpreter chose to stop");
  const pid = Number(readFileSync(pidFile, "utf8").trim());
  assert.ok(Number.isInteger(pid) && pid > 0);
  assert.throws(() => process.kill(pid, 0), (error) => error.code === "ESRCH", "the interpreter is gone, not left running");
});

test("whether the klein encoder carries a tokenizer is read from its header: here, absent, or none", async () => {
  const header = (tensors) => {
    const json = Buffer.from(JSON.stringify(tensors));
    const prefix = Buffer.alloc(8);
    prefix.writeBigUInt64LE(BigInt(json.length));
    const size = Object.values(tensors).reduce((most, tensor) => Math.max(most, tensor.data_offsets[1]), 0);
    return Buffer.concat([prefix, json, Buffer.alloc(size)]);
  };
  const dir = mkdtempSync(path.join(os.tmpdir(), "zb-word-pieces-klein-"));
  mkdirSync(path.join(dir, "text_encoders"));
  assert.equal(await kleinEncoderCarriesTokenizer(dir), null, "not on this machine");
  writeFileSync(path.join(dir, "text_encoders", "qwen_3_4b.safetensors"), header({ "model.norm.weight": { dtype: "BF16", shape: [2], data_offsets: [0, 4] } }));
  assert.equal(await kleinEncoderCarriesTokenizer(dir), false);
  writeFileSync(path.join(dir, "text_encoders", "qwen_3_4b.safetensors"), header({ tokenizer_json: { dtype: "U8", shape: [2], data_offsets: [0, 2] } }));
  assert.equal(await kleinEncoderCarriesTokenizer(dir), true);

  const comfyDir = places().comfyDir;
  writeFileSync(path.join(dir, "text_encoders", "qwen_3_4b.safetensors"), header({ "model.norm.weight": { dtype: "BF16", shape: [2], data_offsets: [0, 4] } }));
  const still = await readWordPiecesFor({ text: TEXT, kind: "still" }, { modelsDir: dir, comfyDir, runComfy: async () => ({ stdout: answerLine(KLEIN_TOKENIZER, KLEIN) }) });
  assert.match(still.tokenizer.readFrom, /qwen_3_4b\.safetensors carries no tokenizer \(its header, read here\)$/);
});

test("a pieces request is the words and their kind, closed and bounded as the Word check's", () => {
  assert.equal(WORD_PIECES_MAX_CHARS, WORD_CHECK_MAX_CHARS, "the two halves of one check read the same words");
  assert.deepEqual(parseWordPiecesRequest({ text: TEXT, kind: "still" }), { text: TEXT, kind: "still" });
  for (const [bad, why] of [
    [null, /JSON object/],
    [{ text: TEXT, kind: "still", frame: "wide" }, /no field for frame/],
    [{ text: "  ", kind: "motion" }, /no words/],
    [{ text: "x".repeat(6_001), kind: "motion" }, /limited to 6000/],
    [{ text: TEXT, kind: "sound" }, /still or motion/],
  ]) {
    assert.throws(() => parseWordPiecesRequest(bad), (error) => error instanceof WordPiecesRequestError && why.test(error.message));
  }
});

let restoreFetch = null;
afterEach(() => { restoreFetch?.(); restoreFetch = null; });

test("POST /api/word-check/tokens is a read: it refuses what it cannot read, calls no service, and never answers LTX pieces for still words", async () => {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => { calls.push(String(url)); throw new Error(`unexpected ${url}`); };
  restoreFetch = () => { globalThis.fetch = original; };
  /* This test's machine: no encoder in the sandbox's models folder, and a ComfyUI folder with nothing in it. */
  process.env.COMFY_DIR = mkdtempSync(path.join(os.tmpdir(), "zb-word-pieces-route-comfy-"));
  const post = (body) => route.POST(new Request("http://localhost/api/word-check/tokens", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));

  const clip = await post({ text: TEXT, kind: "motion" });
  assert.equal(clip.status, 200);
  assert.deepEqual(await clip.json(), { kind: "motion", available: false, reason: WORD_PIECES_REFUSALS.motion["no-encoder"] });
  const still = await post({ text: TEXT, kind: "still" });
  assert.equal(still.status, 200);
  const body = await still.json();
  assert.deepEqual(body, { kind: "still", available: false, reason: WORD_PIECES_REFUSALS.still["no-interpreter"] });
  assert.equal("pieces" in body, false);
  assert.match(body.reason, /still words are not tokenized here/);

  for (const [bad, why] of [[{ text: TEXT, kind: "still", place: {} }, /no field for place/], [{ text: "", kind: "still" }, /no words/], [{ text: TEXT, kind: "image" }, /still or motion/]]) {
    const refused = await post(bad);
    assert.equal(refused.status, 400);
    assert.match((await refused.json()).error, why);
  }
  const broken = await route.POST(new Request("http://localhost/api/word-check/tokens", { method: "POST", body: "{" }));
  assert.equal(broken.status, 400);
  assert.deepEqual(calls, [], "no model, no service");
});

test("the script's whole-text modes, run as a program on a synthetic tokenizer: the trigger check's pieces, UTF-16 offsets, refusals by code", async () => {
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const { cockpitPythonBin } = await import("@/lib/server/cockpit-python");
  const { stderr } = await promisify(execFile)(cockpitPythonBin(), ["-B", path.join(process.cwd(), "tests", "qa", "test_trigger_tokens_text.py"), path.join(process.cwd(), "lib", "qa", "trigger_tokens.py")], {
    timeout: 120_000, maxBuffer: 1024 * 1024, env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", CUDA_VISIBLE_DEVICES: "" },
  });
  assert.match(stderr, /Ran 6 tests/);
  assert.match(stderr, /\nOK\n/);
  assert.doesNotMatch(stderr, /skipped=/);
});
