"""scene-geometry-localize/v1 child invocation through the existing bounded Runner owner.

The service side reads only the sealed, scoped inputs: one frozen incremental model record, its registered display
PNGs and the held-back query PNGs. It proves the input closure (reconstruction_policy.localize_closure: a query that
was any mapper input is refused 'heldout-in-training') before the child runs, and after the child it proves the model
bytes unchanged and the record well formed. Registration is never reported as camera accuracy.
"""
import copy
import hashlib
import pathlib
from protocol import Refusal
from runtime import read_json, hash_file
import reconstruction_policy as rp

OUTPUTS = rp.LOCALIZE_OUTPUTS
MAX_MODEL = 32 * 1024 ** 2
MAX_REPORT = 8 * 1024 ** 2
HERE = pathlib.Path(__file__).resolve().parent
# The child loads exactly these owned sources beside it by their pinned paths: the mapper's extraction and the shared matcher.
HELPERS = ('geometry_child.py', 'geometry_incremental.py')
REFUSAL_SCHEMA = 'forensic-localization-refusal/v1'
CHILD_REFUSALS = ('model-features-differ', 'model-unusable')


def file_record(path):
    raw = path.read_bytes()
    return {'path': str(path), 'sha256': hashlib.sha256(raw).hexdigest(), 'byteLength': len(raw)}


def source_record(): return file_record(HERE / 'geometry_localize.py')


def derive_tool(template, script_record):
    """The pinned F4 geometry interpreter recipe (pycolmap/numpy/Pillow, same directory grants) running the owned
    localization script, which additionally reads exactly geometry_child.py and geometry_incremental.py beside it.
    No new library, package or capsule pin. Requests cannot supply this recipe or any path."""
    if script_record != source_record(): raise ValueError('Localization script differs from the owned source')
    if not isinstance(template, dict) or not all(k in template for k in ('executable', 'readFiles', 'readDirs')): raise ValueError('Missing pinned geometry template')
    tool = {key: copy.deepcopy(template[key]) for key in ('executable', 'readDirs')}
    helpers = [file_record(HERE / name) for name in HELPERS];owned = {row['path'] for row in helpers}
    tool['readFiles'] = [copy.deepcopy(row) for row in template['readFiles'] if row['path'] not in owned] + helpers
    if 'directoryFiles' in template: tool['directoryFiles'] = copy.deepcopy(template['directoryFiles'])
    tool['script'] = dict(script_record)
    tool['versionOutput'] = str(template.get('versionOutput', '')) + '; ' + rp.LOCALIZE_METHOD + ' owned localization script'
    return tool


MAX_ARRAYS = 1024 ** 3


def prepare_learned(inputs, paths_by_sha):
    """scene-geometry-localize-da3/v1: the DA3 run's record, manifest and arrays, each at its sealed identity; the model
    photographs exactly its input photographs; no query any of them (reconstruction_policy.learned_localize_closure)."""
    shas = [row['sha256'] for row in inputs[:3]]
    for sha, maximum in zip(shas, (MAX_MODEL, MAX_MODEL, MAX_ARRAYS)):
        before, _ = hash_file(paths_by_sha[sha], maximum)
        if before != sha: raise Refusal('localize-model', 'The learned artifact bytes differ from their sealed identity')
    document, manifest = read_json(paths_by_sha[shas[0]], MAX_MODEL), read_json(paths_by_sha[shas[1]], MAX_MODEL)
    closure = rp.learned_localize_closure(document, shas[0], manifest, shas[1], inputs)
    child = {'action': 'localize', 'method': rp.LOCALIZE_METHOD_DA3, 'modelSha256': shas[0], 'manifestSha256': shas[1], 'arraysSha256': shas[2],
             'policy': dict(rp.DA3_LOCALIZE_POLICY),
             'modelFrames': [{'frameId': f['id'], 'displaySha256': f['displaySha256']} for f, _ in closure['train']],
             'queries': list(closure['queries']), 'labels': {'registration': rp.LABELS_DA3['registration']}}
    return child, paths_by_sha[shas[0]]


def prepare(request, paths_by_sha):
    """Closure and child request. Pure apart from reading the scoped model file. Refuses before any child runs."""
    method = rp.localize_parameters(request['parameters'])['version']
    inputs = rp.input_roles(rp.LOCALIZE, request['inputs'])
    rp.bind_variant(method, inputs)
    if set(paths_by_sha) != {row['sha256'] for row in inputs}: raise Refusal('localize-input-grant', 'Child inputs must exactly equal the frozen inputs')
    if rp.learned_variant(inputs): return prepare_learned(inputs, paths_by_sha)
    model_sha = inputs[0]['sha256'];model_path = paths_by_sha[model_sha]
    before, _ = hash_file(model_path, MAX_MODEL)
    if before != model_sha: raise Refusal('localize-model', 'The model bytes differ from their sealed identity')
    geometry = read_json(model_path, MAX_MODEL)
    closure = rp.localize_closure(geometry, model_sha, inputs)
    child = {'action': 'localize', 'method': rp.LOCALIZE_METHOD, 'modelSha256': model_sha,
             'modelFrames': [{'frameId': f['id'], 'displaySha256': f['displaySha256']} for f, _ in closure['train']],
             'queries': list(closure['queries']), 'labels': {'registration': rp.LABELS['registration']}}
    return child, model_path


def check_result(result, child, model_path, paths_by_sha=None):
    """The child's record, bound to this request and to an unchanged model, or a typed refusal."""
    if result.get('schema') == REFUSAL_SCHEMA:
        if result.get('code') not in CHILD_REFUSALS or not isinstance(result.get('reason'), str) or not result['reason']:
            raise Refusal('localize-output', 'Localization child wrote an unknown refusal')
        raise Refusal(result['code'], result['reason'])
    after, _ = hash_file(model_path, MAX_MODEL)
    if after != child['modelSha256']: raise Refusal('localize-model-mutated', 'The frozen model bytes changed during localization')
    method = child['method']
    rp.validate_localization(result, child['modelSha256'], method)
    if method == rp.LOCALIZE_METHOD_DA3:
        for key, maximum in (('manifestSha256', MAX_MODEL), ('arraysSha256', MAX_ARRAYS)):
            now, _ = hash_file(paths_by_sha[child[key]], maximum)
            if now != child[key] or result['model'].get(key) != child[key] or result['model'].get(key + 'After') != child[key]:
                raise Refusal('localize-model-mutated', 'The frozen learned artifacts changed during localization')
    if [f['displaySha256'] for f in result['frames']] != child['queries']: raise Refusal('localize-output', 'Localization does not report exactly its queries, in order')
    registered = sum(f['status'] == 'registered' for f in result['frames'])
    if result.get('summary') != {'queried': len(child['queries']), 'registered': registered, 'failed': len(child['queries']) - registered}:
        raise Refusal('localize-output', 'Localization summary differs from its frames')
    if result.get('labels') != {'registration': rp.labels(method)['registration']}: raise Refusal('localize-output', 'Localization must carry the registration label')
    return result


def analyze_localize(runner, paths_by_sha):
    child, model_path = prepare(runner.request, paths_by_sha)
    input_file = runner.json_report('localize-request.json', child)
    args = [str(input_file), str(runner.directory)]
    for sha, path in sorted(paths_by_sha.items()): args += [sha, str(path)]
    runner.run('geometry_localize', args, str(input_file), OUTPUTS, max_file_bytes=MAX_REPORT, additional_inputs=[str(p) for p in paths_by_sha.values()])
    for name in OUTPUTS: runner.output_roles[name] = 'analysis-report'
    result = check_result(read_json(runner.directory / OUTPUTS[0], MAX_REPORT), child, model_path, paths_by_sha)
    scope = {'localizationArtifact': OUTPUTS[0]}
    limitations = list(result['limitations'])
    method = child['method']

    def fact(name, label, value, kind='measurement', unit='count'):
        return {'id': name, 'kind': kind, 'name': label, 'value': value, 'unit': unit if kind == 'measurement' else None, 'method': method, 'scope': dict(scope),
                'supportingEvidence': [], 'contradictingEvidence': [], 'limitations': list(limitations)}
    s = result['summary']
    findings = [fact('localize-queried', 'Held-back photographs queried against the frozen model', s['queried']),
                fact('localize-registered', 'Held-back photographs registered (%s)' % rp.labels(method)['registration'], s['registered']),
                fact('localize-failed', 'Held-back photographs that failed registration, each with its reason', s['failed'])]
    if s['registered'] == 0:
        findings.append(fact('localize-none-registered', 'No registration', 'No held-back photograph registered against the frozen model; every reason is in the localization record.', 'unknown'))
    return findings, limitations
