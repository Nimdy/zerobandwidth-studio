import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  JcsError,
  assertCanonical,
  canonicalizeJcs,
  isCanonical,
  parseJcs,
  parseJcsText,
  serializeJcs,
  serializeJcsNumber,
} from "../lib/riemann/jcs.ts";

const casesDoc = JSON.parse(readFileSync(new URL("./fixtures/riemann/zre-v1/jcs-cases.json", import.meta.url), "utf8"));
const inputBytes = (c) => (c.input_hex !== undefined ? Buffer.from(c.input_hex, "hex") : Buffer.from(c.input, "utf8"));

test("shared JCS cases: valid inputs canonicalize exactly, invalid inputs refuse with the documented reason", () => {
  assert.ok(casesDoc.cases.length >= 30);
  for (const c of casesDoc.cases) {
    const bytes = inputBytes(c);
    const options = c.max_depth ? { maxDepth: c.max_depth } : {};
    if (c.expect === "valid") {
      const value = parseJcs(bytes, options);
      const canonical = Buffer.from(canonicalizeJcs(value));
      assert.equal(canonical.toString("utf8"), c.canonical, c.name);
      assert.equal(isCanonical(bytes, options), canonical.equals(bytes), `${c.name}: isCanonical`);
      assert.equal(isCanonical(canonical, options), true, `${c.name}: canonical output is canonical`);
    } else {
      assert.throws(() => parseJcs(bytes, options), (e) => e instanceof JcsError && e.reason === c.reason, c.name);
      assert.equal(isCanonical(bytes, options), false, c.name);
    }
  }
});

test("noncanonical but valid JSON is refused by assertCanonical with reason noncanonical", () => {
  for (const text of ['{"b":1,"a":2}', '{"a":1 }', "1.0", "1e2", '"\\u0041"', '"\\/"', '{"a":"\\u00e9"}']) {
    assert.throws(() => assertCanonical(Buffer.from(text)), (e) => e instanceof JcsError && e.reason === "noncanonical", text);
  }
  assert.deepEqual({ ...assertCanonical(Buffer.from('{"a":"é","b":[1,true,null]}')) }, { a: "é", b: [1, true, null] });
});

test("signed zero serializes as 0 and nonfinite numbers never serialize", () => {
  assert.equal(serializeJcsNumber(-0), "0");
  assert.equal(serializeJcs([-0, 0]), "[0,0]");
  for (const bad of [NaN, Infinity, -Infinity]) {
    assert.throws(() => serializeJcsNumber(bad), (e) => e instanceof JcsError && e.reason === "nonfinite");
    assert.throws(() => serializeJcs({ x: bad }), (e) => e instanceof JcsError && e.reason === "nonfinite");
  }
});

test("serializer refuses lone surrogates, undefined and non-JSON values", () => {
  assert.throws(() => serializeJcs("\ud800"), (e) => e instanceof JcsError && e.reason === "lone_surrogate");
  assert.throws(() => serializeJcs({ "\udc00": 1 }), (e) => e instanceof JcsError && e.reason === "lone_surrogate");
  assert.throws(() => serializeJcs({ a: undefined }), (e) => e instanceof JcsError && e.reason === "unsupported_value");
  assert.throws(() => serializeJcs(() => 1), (e) => e instanceof JcsError && e.reason === "unsupported_value");
});

test("a __proto__ member is an ordinary member and pollutes nothing", () => {
  const value = parseJcsText('{"__proto__":{"polluted":true},"a":1}');
  assert.equal(Object.getPrototypeOf(value), null);
  assert.deepEqual(Object.keys(value), ["__proto__", "a"]);
  assert.equal({}.polluted, undefined);
  assert.equal(serializeJcs(value), '{"__proto__":{"polluted":true},"a":1}');
});

test("deep nesting refuses at the depth limit instead of exhausting the stack", () => {
  const deep = "[".repeat(200_000) + "]".repeat(200_000);
  assert.throws(() => parseJcsText(deep), (e) => e instanceof JcsError && e.reason === "depth");
  assert.doesNotThrow(() => parseJcsText("[".repeat(64) + "]".repeat(64)));
  assert.throws(() => parseJcsText("[".repeat(65) + "]".repeat(65)), (e) => e instanceof JcsError && e.reason === "depth");
});

test("text is never normalized: NFC and NFD forms stay distinct keys", () => {
  const nfc = "é";
  const nfd = "é";
  const value = parseJcsText(`{"${nfd}":2,"${nfc}":1}`);
  assert.deepEqual(Object.keys(value).sort(), [nfc, nfd].sort());
  assert.equal(serializeJcs(value), `{"${nfd}":2,"${nfc}":1}`);
});
