"""scene-geometry-incremental/v1 child invocation through the existing bounded Runner owner.

The service side reads only sealed, scoped inputs: display PNGs by SHA-256, normalization records and an
acquired calibration claim. It refuses before any solver runs when no frame is usable, so a run that could
not register anything never looks like a run that tried.
"""
import copy
import hashlib
import math
import pathlib
from protocol import Refusal
from runtime import read_json
from incremental_policy import METHOD, SCHEMA

OUTPUTS = ('incremental-geometry.json', 'solver-details.json', 'matches.npz')
MAX_REPORT = 32 * 1024 ** 2
HERE = pathlib.Path(__file__).resolve().parent


def file_record(path):
    raw = path.read_bytes()
    return {'path': str(path), 'sha256': hashlib.sha256(raw).hexdigest(), 'byteLength': len(raw)}


def source_record(): return file_record(HERE / 'geometry_incremental.py')


def derive_tool(template, script_record):
    """The pinned F4 geometry interpreter recipe (pycolmap/numpy/Pillow, same directory grants) running the
    owned incremental script. No new library, package or capsule pin; the child additionally reads exactly
    geometry_child.py beside it for the shared matcher. Requests cannot supply this recipe or any path."""
    if script_record != source_record(): raise ValueError('Incremental geometry script differs from the owned source')
    if not isinstance(template, dict) or not all(k in template for k in ('executable', 'readFiles', 'readDirs')): raise ValueError('Missing pinned geometry template')
    tool = {key: copy.deepcopy(template[key]) for key in ('executable', 'readDirs')}
    helper = file_record(HERE / 'geometry_child.py')
    tool['readFiles'] = [copy.deepcopy(row) for row in template['readFiles'] if row['path'] != helper['path']] + [helper]
    if 'directoryFiles' in template: tool['directoryFiles'] = copy.deepcopy(template['directoryFiles'])
    tool['script'] = dict(script_record)
    tool['versionOutput'] = str(template.get('versionOutput', '')) + '; ' + METHOD + ' owned incremental mapping script'
    return tool


def validate_calibration(value):
    """The F4 calibration claim shape, with the new method's declared 2048 px bound (F4's validator is unchanged)."""
    if not isinstance(value, dict) or set(value) != {'schema', 'cameraModel', 'width', 'height', 'params', 'source', 'uncertaintyPixels'} or value['schema'] != 'camera-calibration/v1' or value['cameraModel'] != 'PINHOLE':
        raise Refusal('calibration-refused', 'Unsupported explicit calibration artifact')
    if any(type(value[k]) is not int or not 32 <= value[k] <= 2048 for k in ('width', 'height')):
        raise Refusal('calibration-refused', 'Calibration dimensions must be integers 32..2048')
    params = value['params']
    if not isinstance(params, list) or len(params) != 4 or any(type(x) not in (int, float) or not math.isfinite(x) or abs(x) > 1e6 for x in params) or any(x <= 0 for x in params[:2]):
        raise Refusal('calibration-refused', 'Calibration PINHOLE parameters invalid')
    if not isinstance(value['source'], str) or not value['source'].strip() or len(value['source']) > 2048:
        raise Refusal('calibration-refused', 'Calibration source must be a nonempty bounded claim')
    uncertainty = value['uncertaintyPixels']
    if type(uncertainty) not in (int, float) or not math.isfinite(uncertainty) or not 0 <= uncertainty <= 1e6:
        raise Refusal('calibration-refused', 'Calibration uncertainty must be finite nonnegative pixels')
    return value


def frame_usability(frame, policy, prior, calibration):
    """Reasons a frame cannot enter the solver; empty means usable. Nothing is resized here."""
    s = frame['sourceIdentity'];reasons = []
    w, h = s['width'], s['height']
    if w < 32 or h < 32 or max(w, h) > policy['maxImageSize']:
        reasons.append('unsupported dimensions: this run declares 32-%d pixels per axis without resizing (%dx%d); normalize the photograph to the declared bound first' % (policy['maxImageSize'], w, h))
    if policy['intrinsicsMode'] == 'metadata-prior' and (prior is None or prior.get('status') != 'declared-metadata-prior'):
        reasons.append('metadata prior unknown: the normalization record has no declared 35 mm focal length; no focal length is invented')
    if policy['intrinsicsMode'] == 'analyst-calibration' and calibration is not None and (calibration['width'], calibration['height']) != (w, h):
        reasons.append('calibration dimensions %dx%d differ from the frame %dx%d' % (calibration['width'], calibration['height'], w, h))
    return reasons


def prepare(params, paths_by_sha):
    """Child request plus per-frame usability. Pure apart from reading scoped files."""
    policy = params['policy']
    calibration = validate_calibration(read_json(paths_by_sha[params['calibrationSha256']], 65536)) if params.get('calibrationSha256') else None
    frames = [];usable = 0
    for frame in params['frames']:
        s = frame['sourceIdentity']
        if s['displaySha256'] not in paths_by_sha: raise Refusal('geometry-source', 'A display frame is not scoped to this attempt')
        prior = None
        if frame['recordSha256'] is not None:
            if frame['recordSha256'] not in paths_by_sha: raise Refusal('geometry-source', 'A normalization record is not scoped to this attempt')
            record = read_json(paths_by_sha[frame['recordSha256']], 4 * 1024 ** 2)
            if record.get('schema') != 'forensic-photo-normalization/v1' or record.get('outputs', {}).get('png', {}).get('sha256') != s['displaySha256'] or record.get('frame', {}).get('outputSha256') != s['nativeSha256']:
                raise Refusal('geometry-source', 'The normalization record does not describe this frame')
            prior = record.get('intrinsicsPrior')
        reasons = frame_usability(frame, policy, prior, calibration)
        usable += not reasons
        frames.append({'id': frame['id'], 'sourceKind': frame['sourceKind'], 'sourceIdentity': s, 'masks': frame['masks'], 'prior': prior, 'rejectionReasons': reasons})
    return {'action': 'incremental', 'policy': policy, 'frames': frames, 'calibration': calibration}, usable


def no_usable_frames(request):
    lines = ['%s: %s' % (f['id'], '; '.join(f['rejectionReasons'])) for f in request['frames'] if f['rejectionReasons']]
    return 'No registration was attempted: fewer than two frames are usable (%d of %d). %s' % (
        sum(not f['rejectionReasons'] for f in request['frames']), len(request['frames']), ' | '.join(lines)[:3000])


def analyze_incremental(runner, paths_by_sha):
    params = runner.request['parameters']
    request, usable = prepare(params, paths_by_sha)
    if usable < 2:
        raise Refusal('geometry-no-usable-frames', no_usable_frames(request))
    input_file = runner.json_report('incremental-request.json', request)
    args = [str(input_file), str(runner.directory)]
    for sha, path in sorted(paths_by_sha.items()): args += [sha, str(path)]
    runner.run('geometry_incremental', args, str(input_file), OUTPUTS, max_file_bytes=MAX_REPORT, additional_inputs=[str(p) for p in paths_by_sha.values()])
    for name in OUTPUTS: runner.output_roles[name] = 'analysis-report'
    result = read_json(runner.directory / OUTPUTS[0], MAX_REPORT)
    if result.get('schema') != SCHEMA or result.get('method') != METHOD: raise Refusal('geometry-output', 'Incremental child wrote an unexpected schema')
    primary = result['models'][result['primaryModelIndex']] if result['primaryModelIndex'] is not None else None
    scope = {'geometryArtifact': OUTPUTS[0]}

    def fact(name, label, value, kind='measurement', unit='count'):
        return {'id': name, 'kind': kind, 'name': label, 'value': value, 'unit': unit if kind == 'measurement' else None, 'method': METHOD, 'scope': dict(scope),
                'supportingEvidence': [], 'contradictingEvidence': [], 'limitations': list(result['limitations'])}
    findings = [fact('incremental-model-count', 'Reconstructed models (components kept apart)', len(result['models'])),
                fact('incremental-registered-primary', 'Frames registered in the largest model', primary['registeredCount'] if primary else 0),
                fact('incremental-registered-any', 'Frames registered in any model', result['summary']['registeredInAnyModel']),
                fact('incremental-guard-flags', 'Registrations flagged by the wide-baseline guard', result['summary']['guardFlaggedCount'])]
    if primary is None:
        findings.append(fact('incremental-no-model', 'No model', 'No model with a registered pair was reconstructed; every attempt is in the registration log.', 'unknown'))
    return findings, result['limitations']
