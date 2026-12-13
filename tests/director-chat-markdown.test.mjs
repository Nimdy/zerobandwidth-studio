/**
 * The conversation's small markdown reading (`lib/director/chat-markdown.ts`): what the owner asked to see
 * formatted, and everything else kept as the literal characters it was. Pure; no DOM, no HTML strings.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseChatMarkdown, chatInlines, chatMarkdownHref } from "@/lib/director/chat-markdown";

const text = value => ({ kind: "text", text: value });

test("paragraphs, line breaks, headings and both kinds of list", () => {
  assert.deepEqual(parseChatMarkdown("## Next steps\n\nFirst line\nsecond line\n\n- one\n- two\n  still two\n\n3. three\n4) four\nAfter."), [
    { kind: "heading", level: 2, children: [text("Next steps")] },
    { kind: "paragraph", children: [text("First line"), { kind: "break" }, text("second line")] },
    { kind: "list", ordered: false, start: 1, items: [[text("one")], [text("two"), { kind: "break" }, text("still two")]] },
    { kind: "list", ordered: true, start: 3, items: [[text("three")], [text("four")]] },
    { kind: "paragraph", children: [text("After.")] },
  ]);
});

test("bold, italic, inline code and nesting", () => {
  assert.deepEqual(chatInlines("**Proposed Action:** pick a *look* or __two__ with `**code**` and _this_"), [
    { kind: "strong", children: [text("Proposed Action:")] }, text(" pick a "), { kind: "em", children: [text("look")] }, text(" or "),
    { kind: "strong", children: [text("two")] }, text(" with "), { kind: "code", text: "**code**" }, text(" and "), { kind: "em", children: [text("this")] },
  ]);
  assert.deepEqual(chatInlines("**a *b* c**"), [{ kind: "strong", children: [text("a "), { kind: "em", children: [text("b")] }, text(" c")] }]);
});

test("links only to http(s), opened from exact URLs; every other scheme stays text", () => {
  assert.deepEqual(chatInlines("see [the guide](https://example.com/a?b=1) or https://example.org/x."), [
    text("see "), { kind: "link", href: "https://example.com/a?b=1", children: [text("the guide")] }, text(" or "),
    { kind: "link", href: "https://example.org/x", children: [text("https://example.org/x")] }, text("."),
  ]);
  for (const unsafe of ["[x](javascript:alert(1))", "[x](data:text/html,hi)", "[x](/relative)", "[x](ftp://example.com)"]) {
    assert.ok(chatInlines(unsafe).every(node => node.kind === "text"), unsafe);
    assert.equal(chatInlines(unsafe).map(node => node.text).join(""), unsafe, "kept literally");
  }
  assert.equal(chatMarkdownHref("javascript:alert(1)"), null);
  assert.equal(chatMarkdownHref("http://example.com"), "http://example.com/");
});

test("unknown or unfinished syntax stays literal, and words with underscores are not italic", () => {
  for (const literal of ["**open", "a * b * c", "film_design_style", "<b>raw</b> & <script>x</script>", "`unclosed", "2*3"]) {
    assert.equal(chatInlines(literal).map(node => node.text).join(""), literal, literal);
  }
  assert.deepEqual(parseChatMarkdown("> quoted\n---\n| a | b |"), [{ kind: "paragraph", children: [text("> quoted"), { kind: "break" }, text("---"), { kind: "break" }, text("| a | b |")] }]);
  assert.deepEqual(parseChatMarkdown("####### seven"), [{ kind: "paragraph", children: [text("####### seven")] }]);
});
