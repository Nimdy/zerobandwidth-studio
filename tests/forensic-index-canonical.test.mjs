import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { INDEX_CANONICAL_VERSION, canonicalIndexBytes, canonicalIndexSha256 } from '../lib/forensics/index-canonical.ts';

const repo = fileURLToPath(new URL('..', import.meta.url));
const corpus = JSON.parse(await readFile(new URL('./fixtures/forensic-index-canonical-v1.json', import.meta.url), 'utf8'));
const prefix = INDEX_CANONICAL_VERSION + '\n';
function decode(input) {
  if (input.kind === 'json') return JSON.parse(input.text);
  assert.equal(input.kind, 'binary64');
  return Buffer.from(input.bits, 'hex').readDoubleBE(0);
}
const python = String.raw`
import json,sys,struct,decimal,math
sys.path.insert(0,'forensics-server')
from index_canonical import canonical_index_bytes,canonical_index_sha256,INDEX_CANONICAL_VERSION
result=[]
for entry in json.load(sys.stdin):
    try:
        value=json.loads(entry['text']) if entry['kind']=='json' else struct.unpack('>d',bytes.fromhex(entry['bits']))[0]
        raw=canonical_index_bytes(value)
        row={'hex':raw.hex(),'sha256':canonical_index_sha256(value)}
        if type(value) is float and math.isfinite(value):
            exact=format(decimal.Decimal.from_float(value),'f')
            if '.' in exact:exact=exact.rstrip('0').rstrip('.')
            row['independentDecimal']=exact
        result.append(row)
    except (ValueError,TypeError) as exc:result.append({'rejected':type(exc).__name__})
print(json.dumps(result,separators=(',',':')))
`;
function runPython(source, input) {
  const result = spawnSync('python3', ['-B', '-c', source], {
    cwd: repo, encoding: 'utf8', input: JSON.stringify(input),
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' }, maxBuffer: 4 * 1024 * 1024,
  });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test('one fixed corpus has identical expected bytes and SHA-256 in Python and TypeScript', () => {
  assert.equal(corpus.canonicalizationVersion, INDEX_CANONICAL_VERSION);
  const outputs = runPython(python, corpus.cases.map(row => row.input));
  for (const [index, row] of corpus.cases.entries()) {
    const value = decode(row.input), bytes = Buffer.from(canonicalIndexBytes(value));
    assert.equal(bytes.toString('utf8'), row.expectedText, row.name);
    assert.equal(bytes.toString('hex'), row.expectedHex, row.name);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), row.expectedSha256, row.name);
    assert.equal(canonicalIndexSha256(value), row.expectedSha256, row.name);
    assert.equal(outputs[index].hex, row.expectedHex, row.name);
    assert.equal(outputs[index].sha256, row.expectedSha256, row.name);
    if (row.input.kind === 'binary64') assert.equal(prefix + outputs[index].independentDecimal, row.expectedText, row.name);
  }
});

test('bounded deterministic random finite bit patterns match exact independent decimals and both languages', () => {
  let state = 0x4f1bbcdc56789012n;
  const inputs = [];
  while (inputs.length < 256) {
    state ^= state << 13n; state ^= state >> 7n; state ^= state << 17n;
    state &= (1n << 64n) - 1n;
    if (((state >> 52n) & 0x7ffn) === 0x7ffn) continue;
    inputs.push({ kind: 'binary64', bits: state.toString(16).padStart(16, '0') });
  }
  const results = runPython(python, inputs);
  for (const [index, input] of inputs.entries()) {
    const raw = Buffer.from(canonicalIndexBytes(decode(input)));
    assert.equal(raw.toString('hex'), results[index].hex, input.bits);
    assert.equal(canonicalIndexSha256(decode(input)), results[index].sha256, input.bits);
    assert.equal(raw.toString('utf8'), prefix + results[index].independentDecimal, input.bits);
  }
});

test('nonfinite numbers and unpaired string or key surrogates reject in both languages', () => {
  const results = runPython(python, corpus.invalid.map(row => row.input));
  for (const [index, row] of corpus.invalid.entries()) {
    assert.ok(results[index].rejected, row.name);
    assert.throws(() => canonicalIndexBytes(decode(row.input)), undefined, row.name);
  }
});

test('native integer vs binary64 domain is explicit; no already-rounded unsafe integer recovery is claimed', () => {
  const result = runPython(python, [
    { kind: 'json', text: '100000000000000000000' },
    { kind: 'json', text: '9007199254740992' },
    { kind: 'json', text: '-9007199254740992' },
    { kind: 'binary64', bits: '4415af1d78b58c40' },
  ]);
  assert.ok(result.slice(0, 3).every(row => row.rejected));
  assert.equal(result[3].hex, Buffer.from(canonicalIndexBytes(1e20)).toString('hex'));
  assert.throws(() => canonicalIndexBytes(100000000000000000000n));
  assert.equal(Number('9007199254740993'), Number('9007199254740992'));
  // That lost lexical distinction must be refused/projected upstream, not guessed here.
});

test('type tags, signed zero, adjacent doubles, Unicode normalization and array order remain distinct', () => {
  const values = [null, 'null', false, 'false', true, 'true', 0, '0', -0, [], {}, [0], [0, 1], [1, 0], 'é', 'e\u0301'];
  assert.equal(new Set(values.map(canonicalIndexSha256)).size, values.length);
  assert.equal(canonicalIndexSha256(0), canonicalIndexSha256(0.0));
  assert.equal(canonicalIndexSha256(1), canonicalIndexSha256(1.0));
  const adjacent = ['3fefffffffffffff', '3ff0000000000000', '3ff0000000000001'].map(bits => decode({ kind: 'binary64', bits }));
  assert.equal(new Set(adjacent.map(canonicalIndexSha256)).size, 3);
  assert.equal(canonicalIndexSha256({ a: 1, z: 2 }), canonicalIndexSha256({ z: 2, a: 1 }));
  assert.equal(canonicalIndexSha256(Object.assign(Object.create(null), { a: 1 })), canonicalIndexSha256({ a: 1 }));
});

test('actual non-JSON containers, hidden/accessor/symbol properties and cycles refuse without invoking getters', () => {
  let invoked = 0;
  const accessor = Object.defineProperty({}, 'a', { enumerable: true, get() { invoked++; return 1; } });
  const hidden = Object.defineProperty({}, 'a', { value: 1 });
  const sparse = new Array(1), extra = [1]; extra.extra = 2;
  const arrayAccessor = [1]; Object.defineProperty(arrayAccessor, '0', { get() { invoked++; return 1; } });
  const symbol = { [Symbol('hidden')]: 1 }, cycle = {}; cycle.self = cycle;
  const proxy = new Proxy({}, { getPrototypeOf() { invoked++; return Object.prototype; } });
  class Other { constructor() { this.a = 1; } }
  class ArrayChild extends Array {}
  for (const value of [undefined, () => 1, Symbol(), BigInt(1), new Date(), new Map(), new Set(), /a/, new Number(1), new Other(), new ArrayChild(1), sparse, extra, accessor, hidden, arrayAccessor, symbol, cycle, proxy]) {
    assert.throws(() => canonicalIndexBytes(value));
  }
  assert.equal(invoked, 0);
  const shared = { a: 1 };
  assert.equal(canonicalIndexSha256([shared, shared]), canonicalIndexSha256([{ a: 1 }, { a: 1 }]));
});

test('both implementations enforce exact depth and reject Python non-JSON native types', () => {
  let value = null;
  for (let index = 0; index < 64; index++) value = [value];
  assert.doesNotThrow(() => canonicalIndexBytes(value));
  assert.throws(() => canonicalIndexBytes([value]));
  const result = runPython(String.raw`
import sys,json,decimal
sys.path.insert(0,'forensics-server')
from index_canonical import canonical_index_bytes
class IntChild(int):pass
class ListChild(list):pass
class DictChild(dict):pass
bad=[(1,),{1},b'a',decimal.Decimal('0.1'),IntChild(1),ListChild([1]),DictChild(a=1),{1:'a'},float('nan'),float('inf')]
cycle=[];cycle.append(cycle);bad.append(cycle)
value=None
for _ in range(64):value=[value]
canonical_index_bytes(value);bad.append([value])
result=[]
for item in bad:
    try:canonical_index_bytes(item);result.append(False)
    except (ValueError,TypeError):result.append(True)
print(json.dumps(result))
`, null);
  assert.equal(result.length, 12);
  assert.ok(result.every(Boolean));
});

test('causal mutations of signed-zero, exact-number and UTF-8 ordering rules break fixed corpus identities', async () => {
  const source = await readFile(new URL('../lib/forensics/index-canonical.ts', import.meta.url), 'utf8');
  const cases = [
    ['return Object.is(value, -0) ? "-0" : "0";', 'return "0";', 'negative-zero'],
    ['function exactNumber(value: number): string {', 'function exactNumber(value: number): string { return JSON.stringify(value);', 'tenth'],
    ['Buffer.compare(left.keyBytes, right.keyBytes)', 'left.quoted < right.quoted ? -1 : left.quoted > right.quoted ? 1 : 0', 'unicode-keys'],
  ];
  for (const [needle, replacement, caseName] of cases) {
    assert.equal(source.split(needle).length, 2, caseName);
    const output = ts.transpileModule(source.replace(needle, replacement), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } }).outputText;
    const changed = await import('data:text/javascript;base64,' + Buffer.from(output).toString('base64'));
    const row = corpus.cases.find(row => row.name === caseName);
    assert.notEqual(Buffer.from(changed.canonicalIndexBytes(decode(row.input))).toString('hex'), row.expectedHex, caseName);
  }
});

test('removing the Python unsafe-native-integer guard accepts the exact input that must refuse', () => {
  const result = runPython(String.raw`
import sys,json,pathlib
sys.path.insert(0,'forensics-server')
from index_canonical import canonical_index_bytes
value=json.loads('100000000000000000000')
try:canonical_index_bytes(value);original_rejected=False
except ValueError:original_rejected=True
source=pathlib.Path('forensics-server/index_canonical.py').read_text()
needle='if abs(value) > _MAX_SAFE_INTEGER:'
assert source.count(needle)==1
scope={};exec(compile(source.replace(needle,'if False:'),'<unsafe-integer-guard-mutant>','exec'),scope)
print(json.dumps({'originalRejected':original_rejected,'mutant':scope['canonical_index_bytes'](value).decode()}))
`, null);
  assert.equal(result.originalRejected, true);
  assert.equal(result.mutant, prefix + '100000000000000000000');
});
