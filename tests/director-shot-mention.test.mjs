/**
 * THE DIRECTOR SHOWS THE NUMBER IT READS, AND THE FILM'S BESIDE IT (2026-12-12). Every surface numbers a Shot by its
 * place in the film (`shot-number.ts`); the Director reads "@Shot N" / "Shot N" by the stored key, as its recorded
 * conversations, verdicts and hashed proposals do (`shot-mention.ts`). On The Last Relay (keys 0..24) the Director's chip
 * read "@Shot 0 · Climbing the Spiral" while the board said Shot 1. Showing "@Shot 1" there would invite a typed number
 * the Director resolves to the second Shot, so the chip keeps the mention it sends and adds "Shot 1 in the film"; the
 * picker finds a Shot by either number and inserts the mention that resolves to the Shot picked. A film keyed 1..n
 * shows exactly what it showed before. The proposal-hash half of this lives in `director-motion-admission.test.mjs`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { componentRuntime, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject, mkShot } from "./helpers.mjs";
import { directorShotFilmNumber, directorShotFilmWords, directorShotMention, directorShotPickerMatches } from "@/lib/director/shot-mention";
import { directorShotsNamedInRecords } from "@/lib/director/records-history";
import { parseShotRef } from "@/lib/projects/director-intent";

/** The Last Relay's shape: a film a pre-2026-12-12 reorder left keyed from 0. */
const legacy = () => [
  mkShot({ id: "spiral", index: 0, label: "Climbing the Spiral" }),
  mkShot({ id: "relay", index: 1, label: "The Relay Mast" }),
  mkShot({ id: "summit", index: 2, label: "Summit Signal" }),
];
const built = () => legacy().map((shot) => ({ ...shot, index: shot.index + 1 }));

test("the Director's mention is the stored key; the film's number is said only where it differs", () => {
  const shots = legacy();
  assert.equal(directorShotMention(shots[0]), "@Shot 0", "the mention the Director resolves");
  assert.deepEqual(shots.map((shot) => directorShotFilmWords(shot, shots)), ["Shot 1 in the film", "Shot 2 in the film", "Shot 3 in the film"]);
  const gapped = [1, 2, 5].map((index) => ({ id: `g${index}`, index }));
  assert.deepEqual(gapped.map((shot) => directorShotFilmNumber(shot, gapped)), [null, null, 3], "only the Shot after a delete's gap differs");
  const keyed = built();
  assert.deepEqual(keyed.map((shot) => directorShotFilmWords(shot, keyed)), [null, null, null], "a film keyed 1..n shows one number, as before");
  assert.equal(directorShotFilmWords({ id: "binned", index: 7 }, shots), null, "a Shot outside the film has no other number");
  assert.deepEqual(shots.filter((shot) => directorShotPickerMatches(shot, shots, "1")).map((shot) => shot.id), ["spiral", "relay"],
    "\"@1\" finds the film's Shot 1 and the Director's Shot 1, each labelled");
  assert.deepEqual(shots.filter((shot) => directorShotPickerMatches(shot, shots, "SPIR")).map((shot) => shot.id), ["spiral"], "by label");
});

test("a typed or inserted mention resolves to the Shot whose mention it is, by the stored key", () => {
  const shots = legacy();
  for (const shot of shots) {
    const text = `${directorShotMention(shot)} what does this opening need?`;
    assert.equal(parseShotRef(text), shot.index, "the legacy Director reader");
    assert.deepEqual(directorShotsNamedInRecords(text, shots).shots.map((row) => row.id), [shot.id], "the records reader");
  }
});

async function mountedChat(context, project, selectedShot) {
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const pathname = new URL(String(url), "http://sandbox").pathname;
    assert.equal(init.method ?? "GET", "GET", `reading the panel writes nothing: ${pathname}`);
    if (pathname.endsWith("/director/proposals")) return Response.json({ proposals: [] });
    if (pathname.endsWith("/director")) return Response.json({ messages: [], question: null, summary: "Ready.",
      state: { planningStages: [], artifacts: [], proofAuthorizations: [], proofs: [], error: null } });
    if (pathname === `/api/projects/${project.id}`) return Response.json({ project });
    return Response.json({});
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/director/use-director-conversation"] });
  context.after(() => runtime.dispose());
  const { DirectorChat } = await runtime.load("@/components/director-chat");
  const draw = () => runtime.render(DirectorChat, { project, selectedShot, onClearSelection() {}, onProjectUpdated() {} });
  const settle = async () => { for (let tick = 0; tick < 6; tick++) { draw(); await runtime.flushEffects(); await new Promise((resolve) => setImmediate(resolve)); } return draw(); };
  const composer = (tree) => renderedNodes(tree, (node) => node.type === "textarea")[0];
  const type = async (value) => { composer(draw()).props.onChange({ target: { value } }); return settle(); };
  const rows = (tree) => renderedNodes(tree, (node) => node.type === "button" && typeof node.props.onMouseEnter === "function");
  return { draw, settle, composer, type, rows };
}
const flat = (node) => renderedText(node).replace(/\s+/g, " ").replace(/# /g, "#").trim();

test("on a film keyed from 0 the chip says the mention it sends and the film's number beside it; a picked Shot inserts its own mention", async (context) => {
  const shots = legacy();
  const project = { ...mkProject(shots), id: "relay-legacy", kind: "visual", song: null };
  const chat = await mountedChat(context, project, shots[0]);
  let tree = await chat.settle();
  const chip = renderedNodes(tree, (node) => node.type === "div" && /\bclear\b/.test(flat(node)) && /Propose earlier/.test(flat(node))).at(-1);
  assert.ok(chip, "the selected-Shot chip renders");
  assert.match(flat(chip), /@Shot 0 · Climbing the Spiral/, "the chip shows the mention the Director resolves and the panel prepends");
  assert.doesNotMatch(flat(chip), /@Shot 1\b/, "never a mention that would name another Shot when typed");
  const film = renderedNodes(chip, (node) => node.props["data-director-film-number"] !== undefined);
  assert.equal(film.length, 1);
  assert.equal(flat(film[0]), "Shot 1 in the film", "the number every other surface shows, said as the film's");
  assert.match(film[0].props.title, /@Shot 0, its stored key.*number it 1, its place in the film/);

  tree = await chat.type("What about @1");
  const found = chat.rows(tree);
  assert.deepEqual(found.map(flat), ["#0 Climbing the Spiral Shot 1 in the film", "#1 The Relay Mast Shot 2 in the film"],
    "typing the film's number finds that Shot first, and every row says both numbers");
  await found[0].props.onClick();
  tree = await chat.settle();
  assert.equal(chat.composer(tree).props.value, "What about @Shot 0 ", "picking the film's Shot 1 inserts the mention that resolves to it");
  assert.deepEqual(directorShotsNamedInRecords(chat.composer(tree).props.value, shots).shots.map((row) => row.id), ["spiral"]);

  tree = await chat.type("@summit");
  await chat.rows(tree)[0].props.onClick();
  tree = await chat.settle();
  assert.equal(chat.composer(tree).props.value, "@Shot 2 ");
  assert.deepEqual(directorShotsNamedInRecords(chat.composer(tree).props.value, shots).shots.map((row) => row.id), ["summit"]);
});

test("on a film keyed 1..n the chip and the picker show exactly what they showed before", async (context) => {
  const shots = built();
  const project = { ...mkProject(shots), id: "relay-built", kind: "visual", song: null };
  const chat = await mountedChat(context, project, shots[0]);
  let tree = await chat.settle();
  assert.match(flat(tree), /@Shot 1 · Climbing the Spiral/);
  assert.equal(renderedNodes(tree, (node) => node.props["data-director-film-number"] !== undefined).length, 0, "no second number");
  tree = await chat.type("@2");
  assert.deepEqual(chat.rows(tree).map(flat), ["#2 The Relay Mast"]);
  await chat.rows(tree)[0].props.onClick();
  assert.equal(chat.composer(await chat.settle()).props.value, "@Shot 2 ");
});
