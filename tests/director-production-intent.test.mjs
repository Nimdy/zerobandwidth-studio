import { test } from "node:test";
import assert from "node:assert/strict";

const { directorFactRequest, directorCreativeRequest } = await import("@/lib/director/project-facts");
const { isRunSettingsQuestion } = await import("@/lib/director/run-settings-evidence");

test("a request to create new people and places is not replaced by their current inventory", () => {
  assert.equal(directorFactRequest("For this new film, can you create two original characters and two original locations, then show their actual reference images? Do not reuse anything from an older film."), null);
});

test("inventing an original story is creative even before a brief exists", () => {
  assert.equal(directorCreativeRequest("Invent an original story for this new film."), true);
});

test("a story assignment mentioning the workflow and future rendering is not a Run-settings question", () => {
  assert.equal(isRunSettingsQuestion("Can you propose one original short-film story for this NEW project? Use the existing Director workflow. This is the first creative step, not acceptance or a render request."), false);
});

test("questions about actually executed settings retain the receipt-backed path", () => {
  assert.equal(isRunSettingsQuestion("What settings did this use?"), true);
  assert.equal(isRunSettingsQuestion("What sampler steps, CFG, and model did this Run use?"), true);
  assert.notEqual(directorFactRequest("Which locations are currently on this project's roster?"), null);
});
