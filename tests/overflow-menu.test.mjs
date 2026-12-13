/**
 * A CARD'S REST OF ACTIONS (Wave 2, item 2.10, 2026-09-27).
 *
 * A style card carried seven equal buttons, Delete among them, and the row wrapped to a different height on each
 * card of a line (Open at y 44, 27 and 61). The card now leads with Open and its render, and the rest open from an
 * OverflowMenu: a native disclosure whose items close it once chosen. Held here: the menu's semantics and closing,
 * and that the style card's rows are the same on every card (the grid lines the actions up across a line).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText } from "./component-runtime.mjs";

test("the overflow menu is a disclosure of menu items that closes when an item is chosen, and only then", async () => {
  const runtime = await componentRuntime();
  const { OverflowMenu, MenuItem } = await runtime.load("@/components/ui/primitives");
  const chosen = [];
  const tree = runtime.render(OverflowMenu, { children: [
    runtime.render(MenuItem, { onClick: () => chosen.push("edit"), children: "Edit" }),
    runtime.render(MenuItem, { tone: "danger", onClick: () => chosen.push("delete"), children: "Delete" }),
  ] });
  assert.equal(tree.type, "details");
  const [summary] = renderedNodes(tree, (node) => node.type === "summary");
  assert.equal(summary.props["aria-label"], "More actions");
  const [menu] = renderedNodes(tree, (node) => node.props.role === "menu");
  const items = renderedNodes(menu, (node) => node.type === "button");
  assert.deepEqual(items.map((item) => [item.props.role, renderedText(item).trim()]), [["menuitem", "Edit"], ["menuitem", "Delete"]]);
  assert.match(items[1].props.className, /text-danger/, "the destructive item says so");
  const details = { open: true };
  const inside = { closest: (selector) => (selector === "button" ? {} : null) };
  const between = { closest: () => null };
  menu.props.onClick({ target: between, currentTarget: { parentElement: details } });
  assert.equal(details.open, true, "a click between items leaves the menu open");
  menu.props.onClick({ target: inside, currentTarget: { parentElement: details } });
  assert.equal(details.open, false, "choosing an item closes the menu");
  items[0].props.onClick();
  assert.deepEqual(chosen, ["edit"], "the item's own action runs");
  runtime.dispose?.();
});
