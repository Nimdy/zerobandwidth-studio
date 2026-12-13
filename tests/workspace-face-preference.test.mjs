import { test } from "node:test";
import assert from "node:assert/strict";
import { renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject, mkShot } from "./helpers.mjs";
import { mountedArtistWorkspace } from "./artist-workspace-harness.mjs";

function stage(tree) { return renderedNodes(tree, node => node.props["data-stage"])[0].props["data-stage"]; }

test("server and first browser render agree before restoring an explicit project stage", async context => {
  const client = await mountedArtistWorkspace(context, { search: "?stage=look" });
  const project = mkProject([]);
  assert.equal(stage(client.draw(project)), "brief");
  assert.deepEqual(client.requests, []);
  await client.runtime.flushEffects();
  assert.equal(stage(client.draw(project)), "look");
  assert.deepEqual(client.writes, [], "hydration never rewrites the URL or accepts a creative choice");
});

test("switching projects resets local selection and never carries another project's editor", async context => {
  const client = await mountedArtistWorkspace(context);
  const first = mkProject([mkShot({ id: "first-shot" })], { id: "first", name: "First project" });
  const second = mkProject([], { id: "second", name: "Second project" });
  client.draw(first); await client.runtime.flushEffects();
  await renderedButton(client.draw(first), "Look").props.onClick();
  client.location.search = "";
  const switched = client.draw(second);
  assert.match(renderedText(switched), /Second project/);
  assert.doesNotMatch(renderedText(switched), /First project/);
  assert.equal(stage(switched), "brief");
  await client.runtime.flushEffects();
  assert.equal(stage(client.draw(second)), "brief");
  assert.equal(client.requests.filter(r => r.url.endsWith("/active-work")).length, 2);
});

test("same-project data refresh preserves the chosen stage", async context => {
  const client = await mountedArtistWorkspace(context);
  const project = mkProject([], { name: "Original" });
  client.draw(project); await client.runtime.flushEffects();
  const brief = renderedNodes(client.draw(project), node => node.props.component === "@/components/project-brief:ProjectBrief")[0];
  await renderedButton(client.draw(project), "Look").props.onClick();
  brief.props.onUpdated({ ...project, name: "Refreshed" });
  const tree = client.draw(project);
  assert.equal(stage(tree), "look");
  assert.match(renderedText(tree), /Refreshed/);
  assert.deepEqual(client.writes[0].state, { preserved: true }, "stage navigation retains the router's history state");
});

test("unknown stage URLs and obsolete face preferences cannot hide the artist workspace", async context => {
  const client = await mountedArtistWorkspace(context, { search: "?stage=retired" });
  const project = mkProject([]);
  client.draw(project); await client.runtime.flushEffects();
  assert.equal(stage(client.draw(project)), "brief");
  await renderedButton(client.draw(project), "Look").props.onClick();
  assert.equal(stage(client.draw(project)), "look");
  assert.match(client.writes[0].url, /stage=look/);
  assert.equal(renderedNodes(client.draw(project), node => node.props["aria-label"] === "Which face of the project").length, 0);
});
