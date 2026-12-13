import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText, renderedButton, clickRendered } from "./component-runtime.mjs";

/*
 * THE STUDIO'S 404 AND ITS PAGE-ERROR BOUNDARY (UI review 2026-12-12). Without app/not-found.tsx a deleted project's
 * link opened Next's default white page under the dark header; without app/error.tsx a page that threw replaced the
 * whole studio with the bare "Application error" screen. Both now say what happened and the way back.
 */
const MODULES = ["@/app/not-found", "@/app/error", "@/components/ui/primitives"];

test("a missing page says so in the studio's panel and links back to the projects", async () => {
  const runtime = await componentRuntime({ clientModules: MODULES });
  try {
    const { default: NotFound } = await runtime.load("@/app/not-found");
    const tree = runtime.render(NotFound, {});
    assert.equal(renderedNodes(tree, (node) => node.props?.["data-not-found"] !== undefined).length, 1);
    assert.match(renderedText(tree), /404.*This page could not be found/s);
    assert.ok(renderedNodes(tree, (node) => node.props?.href === "/projects").length === 1, "the one way back");
  } finally { runtime.dispose(); }
});

test("a page that throws keeps the studio around it, says the error, and Try again resets the boundary", async () => {
  const runtime = await componentRuntime({ clientModules: MODULES });
  try {
    const { default: PageError } = await runtime.load("@/app/error");
    let resets = 0;
    let tree = runtime.render(PageError, { error: new Error("The board could not be read."), reset: () => { resets += 1; } });
    assert.match(renderedText(tree), /This page could not be drawn.*The board could not be read\./s);
    await clickRendered(renderedButton(tree, "Try again"));
    assert.equal(resets, 1);
    assert.ok(renderedNodes(tree, (node) => node.props?.href === "/projects").length === 1);
    const digest = Object.assign(new Error("hidden in production"), { digest: "123abc" });
    tree = runtime.render(PageError, { error: digest, reset: () => {} });
    assert.match(renderedText(tree), /reference 123abc/);
    assert.doesNotMatch(renderedText(tree), /hidden in production/, "a server error's digest stands for its text");
  } finally { runtime.dispose(); }
});
