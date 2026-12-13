/**
 * RECORDED CELLS WHOSE PROMPT BYTES THE AWARENESS CONTRACT MUST NOT CHANGE (awareness v1, 2026-11-25).
 *
 * Each cell is one Director turn through `answerDirectorConversation`, on the live evaluation's own test Film
 * (`director-test-film-fixture.mjs`) with the probe set's own words, and the messages the model would have been sent are
 * captured from the Room Pass. Nothing here uses anything the awareness unit added, so the same file runs on main's
 * code: `director-awareness.test.mjs` pins the sha-256 of each cell's messages as main (ea4334b) produced them and checks
 * this branch produces the same bytes. `extra` is merged into the dependencies (a machine reading, for instance); main
 * ignores what it does not know.
 */
import { createHash } from "node:crypto";
import { testFilm, emptyTestFilm, TEST_FILM_PROBES } from "./director-test-film-fixture.mjs";
import { qwenPromptTokens } from "./qwen-token-estimate.mjs";
import { answerDirectorConversation } from "@/lib/director/conversation-server";
import { readDirectorFilmStep } from "@/lib/director/film-step-server";

const at = "2026-11-24T16:40:00.000Z";
/** An earlier exchange on the Film: the artist's turn and a general model reply, as the conversation stores them. */
function earlierExchange() {
  const reading = { mode: "creative", sources: [], timings: {}, modelInvoked: true, validation: [], status: "completed",
    provenance: { version: 1, path: "general", why: "fixture", model: null, operation: null, context: { stateSourceSha: null, records: [], counted: [], sections: null },
      latency: { answerMs: null, firstWordMs: null, inferenceMs: null }, tokens: null, delivery: { delivered: true, withheldBy: [], stoppedBy: null, truncated: null } } };
  return [
    { id: "cell-user-1", ts: at, role: "user", text: "The last scene should feel like the end of a long day.", shotId: null, shotLabel: null, conversation: { kind: "reply", source: "artist" } },
    { id: "cell-director-1", ts: at, role: "assistant", text: "Shot 40 could hold a warmer, lower light as she watches the water.", shotId: null, shotLabel: null,
      conversation: { kind: "reply", source: "advisor", reading } },
  ];
}

function capture(film, sent, answer, extra) {
  return {
    health: async () => true, contextTokens: async () => 16_384, countTokens: async (messages) => qwenPromptTokens(messages),
    listCharacters: async () => [], staleSketchPanelIds: async () => [], listLocations: async () => [],
    planningTable: async () => ({ body: { stages: film.production?.state.planningStages ?? [] } }), planningBuild: async () => ({ outcome: "missing" }),
    filmStep: (project, snapshot) => readDirectorFilmStep(project, snapshot, { listCharacters: async () => [], staleSketchPanelIds: async () => [],
      planningBuild: async () => ({ outcome: "missing" }), readAngles: async () => null }),
    selectModel: async () => null,
    brain: async () => { throw new Error("the Room Pass answers"); },
    startPass: ({ projectId }) => {
      const pass = { id: `cell-pass-${sent.length}`, pass: "director", projectId, calls: [], attempt() {}, finish(outcome) { pass.outcome = outcome; },
        chat: async (messages, options) => { sent.push({ messages, pass }); options?.onProgress?.({ pieces: 1, answerText: answer, model: "fixture-chat" }); return answer; } };
      return pass;
    },
    ...extra,
  };
}

/** One cell: the turn's input, and the model's fixed answer (its words never reach the prompt being compared). */
async function cell(id, build) {
  const { film, input, answer } = await build();
  return { id, film, input, answer };
}

export const DIRECTOR_PROMPT_CELL_IDS = Object.freeze(["general-greet", "general-warm-window", "general-continuity", "general-focus", "general-clips-views", "first-conversation"]);

async function cells() {
  return [
    await cell("general-greet", async () => { const film = await testFilm();
      return { film, answer: "I can help you shape the story and the Shots.", input: { project: film.project, production: film.production, productionSummary: film.production.summary,
        focusShot: null, text: TEST_FILM_PROBES["P1-T-greet"], fieldSummary: "", turns: [], history: [] } }; }),
    await cell("general-warm-window", async () => { const film = await testFilm(), history = earlierExchange();
      return { film, answer: "Warm the light on Shot 40 as she watches the water.", input: { project: film.project, production: film.production, productionSummary: film.production.summary,
        focusShot: null, text: TEST_FILM_PROBES["P1-C-warm"], fieldSummary: "", turns: history.map(row => ({ role: row.role, text: row.text })), history } }; }),
    await cell("general-continuity", async () => { const film = await testFilm();
      return { film, answer: "Shots 28 to 40 are labelled Lake Jetty.", input: { project: film.project, production: film.production, productionSummary: film.production.summary,
        focusShot: null, text: TEST_FILM_PROBES["P1-X-continuity"], fieldSummary: "", turns: [], history: [] } }; }),
    await cell("general-focus", async () => { const film = await testFilm(), focus = film.project.shots.find(shot => shot.index === 40);
      return { film, answer: "Hold the last frame a little longer.", input: { project: film.project, production: film.production, productionSummary: film.production.summary,
        focusShot: focus, text: TEST_FILM_PROBES["P1-C-warm"], fieldSummary: "", turns: [], history: [] } }; }),
    await cell("general-clips-views", async () => { const film = await testFilm({ clips: 12 });
      return { film, answer: "The views are drawn on the References step.", input: { project: film.project, production: film.production, productionSummary: film.production.summary,
        focusShot: null, text: TEST_FILM_PROBES["P1-O-views"], fieldSummary: "", turns: [], history: [] } }; }),
    await cell("first-conversation", async () => { const film = emptyTestFilm();
      return { film, answer: JSON.stringify({ answer: "", reflection: "A woman at a lake at dawn.", questions: [], actions: [] }),
        input: { project: film.project, text: "A woman walks down to a lake at dawn and waits for someone who never comes.", focusShot: null, turns: [], history: [], fieldSummary: "" } }; }),
  ];
}

/**
 * Every cell's turn, answered with `extra` merged into its dependencies: the messages the model was sent, their sha-256
 * over the JSON of the messages, the answer as returned, and the Room Pass outcome.
 */
export async function directorPromptCells(extra = {}) {
  const out = [];
  for (const row of await cells()) {
    const sent = [];
    const answer = await answerDirectorConversation(row.input, capture(row.film, sent, row.answer, typeof extra === "function" ? extra(row) : extra));
    const messages = sent.map(entry => entry.messages);
    out.push({ id: row.id, film: row.film, input: row.input, messages, answer, outcome: sent[0]?.pass.outcome ?? null,
      sha256: createHash("sha256").update(JSON.stringify(messages)).digest("hex") });
  }
  return out;
}
