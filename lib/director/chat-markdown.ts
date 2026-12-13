/**
 * A SMALL, SAFE MARKDOWN READING FOR CONVERSATION TEXT (owner live test, 2026-11-16: replies arrived with
 * literal "**Proposed Action:**" and "- " lines). The model and the artist write the same light markdown a chat
 * does, so the conversation renders it, and nothing more:
 *
 *   blocks:  paragraphs (a blank line separates them; a single newline is a line break), headings (# to
 *            ######), bullet lists (-, *, +) and numbered lists (1. or 1)), with indented continuation lines;
 *   inline:  **bold** or __bold__, *italic* or _italic_, `inline code`, [text](http(s) URL) and bare
 *            http(s) URLs.
 *
 * Anything else, including raw HTML, quotes, tables, rules, images and other link schemes, stays literal text.
 * The result is a tree of plain values that the conversation turns into React elements; there is no HTML
 * string anywhere, so nothing here can inject markup. Pure and client-safe; no dependency.
 */

export type ChatInline =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "break" }
  | { readonly kind: "strong"; readonly children: readonly ChatInline[] }
  | { readonly kind: "em"; readonly children: readonly ChatInline[] }
  | { readonly kind: "code"; readonly text: string }
  | { readonly kind: "link"; readonly href: string; readonly children: readonly ChatInline[] };
export type ChatBlock =
  | { readonly kind: "paragraph"; readonly children: readonly ChatInline[] }
  | { readonly kind: "heading"; readonly level: 1 | 2 | 3 | 4 | 5 | 6; readonly children: readonly ChatInline[] }
  | { readonly kind: "list"; readonly ordered: boolean; readonly start: number; readonly items: readonly (readonly ChatInline[])[] };

/** Only an absolute http(s) URL becomes a link; every other scheme stays text. */
export function chatMarkdownHref(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch { return null; }
}

const HEADING = /^(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/;
const BULLET = /^[ \t]{0,3}[-*+][ \t]+(.*)$/;
const ORDERED = /^[ \t]{0,3}(\d{1,9})[.)][ \t]+(.*)$/;
const CONTINUATION = /^[ \t]{2,}\S/;

export function parseChatMarkdown(text: string): ChatBlock[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const blocks: ChatBlock[] = [];
  let paragraph: string[] = [];
  let list: { ordered: boolean; start: number; items: string[][] } | null = null;
  const flushParagraph = () => { if (paragraph.length) blocks.push({ kind: "paragraph", children: joinLines(paragraph) }); paragraph = []; };
  const flushList = () => { if (list) blocks.push({ kind: "list", ordered: list.ordered, start: list.start, items: list.items.map(joinLines) }); list = null; };
  for (const raw of lines) {
    if (!raw.trim()) { flushParagraph(); flushList(); continue; }
    const heading = HEADING.exec(raw);
    if (heading) { flushParagraph(); flushList(); blocks.push({ kind: "heading", level: heading[1].length as 1 | 2 | 3 | 4 | 5 | 6, children: chatInlines(heading[2]) }); continue; }
    const bullet = BULLET.exec(raw), ordered = bullet ? null : ORDERED.exec(raw);
    if (bullet || ordered) {
      flushParagraph();
      const isOrdered = !!ordered;
      if (!list || list.ordered !== isOrdered) { flushList(); list = { ordered: isOrdered, start: ordered ? Number(ordered[1]) : 1, items: [] }; }
      list.items.push([(bullet ? bullet[1] : ordered![2]).trim()]);
      continue;
    }
    if (list && CONTINUATION.test(raw)) { list.items[list.items.length - 1].push(raw.trim()); continue; }
    flushList();
    paragraph.push(raw.trimEnd());
  }
  flushParagraph(); flushList();
  return blocks;
}

function joinLines(rows: readonly string[]): ChatInline[] {
  return rows.flatMap((row, index) => index ? [{ kind: "break" } as const, ...chatInlines(row)] : chatInlines(row));
}

// Built from a string: the project's compile target predates regular-expression property escapes in literals.
const WORD = new RegExp("[\\p{L}\\p{N}]", "u");
const BARE_URL = /^https?:\/\/[^\s<>"'`]+/;
const LINK = /^\[([^\]\n]+)\]\(([^)\s]+)\)/;

/** One line of inline markdown. An unmatched or unsafe marker is kept as the literal characters it was. */
export function chatInlines(text: string): ChatInline[] {
  const out: ChatInline[] = [];
  let plain = "";
  const flush = () => { if (plain) out.push({ kind: "text", text: plain }); plain = ""; };
  for (let at = 0; at < text.length;) {
    const rest = text.slice(at), char = text[at], before = at ? text[at - 1] : "";
    if (char === "`") {
      const end = text.indexOf("`", at + 1);
      if (end > at + 1) { flush(); out.push({ kind: "code", text: text.slice(at + 1, end) }); at = end + 1; continue; }
    }
    if (char === "[") {
      const link = LINK.exec(rest), href = link ? chatMarkdownHref(link[2]) : null;
      if (link && href) { flush(); out.push({ kind: "link", href, children: chatInlines(link[1]) }); at += link[0].length; continue; }
    }
    if ((char === "h" || char === "H") && !WORD.test(before)) {
      const bare = BARE_URL.exec(rest);
      if (bare) {
        const trimmed = bare[0].replace(/[.,;:!?)\]]+$/, ""), href = chatMarkdownHref(trimmed);
        if (href) { flush(); out.push({ kind: "link", href, children: [{ kind: "text", text: trimmed }] }); at += trimmed.length; continue; }
      }
    }
    if ((char === "*" || char === "_") && text[at + 1] === char) {
      const marker = char + char, end = text.indexOf(marker, at + 2);
      if (end > at + 2 && !/\s/.test(text[at + 2]) && !/\s/.test(text[end - 1]) && (char === "*" || !WORD.test(before) && !WORD.test(text[end + 2] ?? ""))) {
        flush(); out.push({ kind: "strong", children: chatInlines(text.slice(at + 2, end)) }); at = end + 2; continue;
      }
      plain += marker; at += 2; continue;
    }
    if (char === "*" || char === "_") {
      let end = at + 1;
      while ((end = text.indexOf(char, end)) !== -1 && text[end + 1] === char) end += 2;
      if (end > at + 1 && !/\s/.test(text[at + 1]) && !/\s/.test(text[end - 1]) && (char === "*" || !WORD.test(before) && !WORD.test(text[end + 1] ?? ""))) {
        flush(); out.push({ kind: "em", children: chatInlines(text.slice(at + 1, end)) }); at = end + 1; continue;
      }
    }
    plain += char; at += 1;
  }
  flush();
  return out;
}
