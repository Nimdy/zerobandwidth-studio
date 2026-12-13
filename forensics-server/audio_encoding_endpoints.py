"""Prospective declared-PCM endpoint supplement to the frozen F10.1 component.

Only retained report/header/selected scalar bytes are read. This child never
opens the encoded original, decodes media or changes an existing v1 count.
"""
import copy
import hashlib
import json
import math
import os
from pathlib import Path
import re
import stat
import struct
import sys
import time

METHOD = 'audio-encoding-endpoints/v1'
SCHEMA = 'forensic-audio-encoding-endpoints/v1'
VERSION_OUTPUT = METHOD + '; owned stdlib-only declared-PCM endpoint counts'
PARENT_METHOD = 'audio-inspection/v1'
PARENT_SCHEMA = 'forensic-audio-inspection/v1'
PARENT_SOURCE_SHA256 = '4c83d2f64538d121fa82d862434d61a15bfb1800b3cd30aa366543ab5825ec56'
PYTHON_SHA256 = 'c86f21d0da9290ece2d7d49a3f7ed52aed59cb029abdf0ea25c79634f6cbe960'
NAMES = {'report': 'audio-encoding-endpoints.json', 'parentReport': 'report.json',
         'header': 'command-01.stdout', 'selectedRaw': 'audio-02-selected.raw'}
LIMITS = {'maxParentReportBytes': 4194304, 'maxHeaderBytes': 1048576,
          'maxSelectedBytes': 8388608, 'maxReportBytes': 1048576,
          'maxInputBytes': 134217728, 'maxSelectedSampleFrames': 262144,
          'maxDecodedSampleFrames': 2880000, 'maxChannels': 8,
          'maxSampleRate': 192000, 'maxRamBytes': 2147483648,
          'maxScratchBytes': 268435456, 'threads': 1, 'timeoutSeconds': 120, 'gpu': False}
PCM = {'pcm_s16le': (16, 16), 'pcm_s16be': (16, 16),
       'pcm_s24le': (24, 32), 'pcm_s24be': (24, 32),
       'pcm_s32le': (32, 32), 'pcm_s32be': (32, 32)}
BASIS = 'Pinned decoder component, retained source codec/depth declarations and exact selected scalar alignment; not physical sensor precision.'
LIMITATIONS = [
    'Counts concern only the exact selected decoder-output samples bound to the unchanged audio-inspection/v1 component, not the whole recording.',
    'Source codec and bit-depth fields are declarations. Compatible carrier alignment is observed separately and does not prove physical acquisition precision.',
    'Declared-encoding endpoints and native carrier extrema are separate quantities. Historical v1 carrier counts are preserved, not relabeled or corrected in place.',
    'Endpoint values do not establish physical microphone or analog clipping, editing, speaker identity, voice cloning or authenticity.',
    'Unsupported, missing or conflicting codec/depth information and unmatched scalar alignment yield UNAVAILABLE endpoint counts; no rounding, truncation or inference repairs the domain.',
]
INFERENCES = {key: 'UNKNOWN' for key in ('physicalClipping', 'physicalSensorPrecision', 'editedAudio', 'speakerIdentity', 'voiceCloning', 'authenticity', 'captureTime', 'wholeRecordingVerification')}

class EndpointError(ValueError):
    def __init__(self, code, message):
        super().__init__(message); self.code = code

def require(value, message, code='audio-endpoints-integrity'):
    if not value:raise EndpointError(code, message)

def closed(value, keys, label):
    require(type(value) is dict and set(value) == set(keys), label + ' fields differ'); return value

def integer(value, low, high):
    require(type(value) is int and low <= value <= high, 'Integer exceeds endpoint component bounds'); return value

def sha(value):
    require(type(value) is str and re.fullmatch('[a-f0-9]{64}', value), 'Missing exact SHA-256'); return value

def record(name, raw):
    return {'basename': name, 'sha256': hashlib.sha256(raw).hexdigest(), 'byteLength': len(raw)}

def encoded(value):
    raw = json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False, allow_nan=False).encode()
    require(len(raw) <= LIMITS['maxReportBytes'], 'Endpoint output exceeds its fixed bound'); return raw

def json_value(raw, maximum):
    require(type(raw) is bytes and 0 < len(raw) <= maximum, 'Retained JSON exceeds component byte bound')
    def pairs(rows):
        result = {}
        for key, value in rows:
            require(key not in result, 'Duplicate retained JSON key'); result[key] = value
        return result
    def integral(text):
        require(text != '-0' and len(text) <= 256, 'Unsupported retained integer')
        value = int(text); return value if abs(value) <= 9007199254740991 else text
    def floating(text):
        value = float(text); require(math.isfinite(value) and not(value == 0 and text.startswith('-')), 'Nonfinite/negative-zero retained number'); return value
    value = json.loads(raw.decode('utf8', 'strict'), object_pairs_hook=pairs, parse_int=integral,
                       parse_float=floating, parse_constant=lambda _: require(False, 'Nonfinite retained JSON'))
    def walk(item, depth):
        require(depth <= 64, 'Retained JSON nesting exceeds component bound')
        if type(item) is dict:
            for k, v in item.items():k.encode('utf8', 'strict'); walk(v, depth + 1)
        elif type(item) is list:
            for v in item:walk(v, depth + 1)
        elif type(item) is str:item.encode('utf8', 'strict')
    walk(value, 0); return value

def source_record():
    path = Path(__file__).resolve(); raw = path.read_bytes()
    return {'path': str(path), 'sha256': hashlib.sha256(raw).hexdigest(), 'byteLength': len(raw)}

def derive_tool(template, source):
    require(source == source_record(), 'Owned endpoint source pin differs')
    require(type(template) is dict and all(key in template for key in ('executable', 'readFiles', 'readDirs'))
            and template['executable'].get('sha256') == PYTHON_SHA256, 'Existing admitted stdlib Python recipe required')
    excluded = {template[key]['path'] for key in ('script', 'library') if isinstance(template.get(key), dict)}
    result = {key: copy.deepcopy(template[key]) for key in ('executable', 'readDirs')}
    for key in ('readFiles', 'directoryFiles'):
        if key in template:result[key] = [copy.deepcopy(row) for row in template[key] if row['path'] not in excluded]
    result.update(script=dict(source), versionOutput=VERSION_OUTPUT); return result

def command_arguments(parent_report, header, selected):
    return [str(parent_report), str(header), str(selected)]

def declaration(value):
    if value is None:return None
    require(type(value) in (str, int) and len(str(value)) <= 4096, 'Unsupported source declaration'); return str(value)

def depth(value):
    if type(value) is int:return value
    if type(value) is str and re.fullmatch('[0-9]{1,3}', value):return int(value)
    return None

def build_report(parent_raw, header_raw, selected, check=lambda: None):
    parent = json_value(parent_raw, LIMITS['maxParentReportBytes']); header = json_value(header_raw, LIMITS['maxHeaderBytes'])
    require(type(parent) is dict and parent.get('schema') == PARENT_SCHEMA and parent.get('method') == PARENT_METHOD
            and parent.get('methodSourceSha256') == PARENT_SOURCE_SHA256 and parent.get('applicability') == 'APPLICABLE', 'Frozen actual v1 component differs')
    source = closed(parent.get('input'), ('evidenceId', 'sha256', 'byteLength'), 'Original identity')
    require(type(source['evidenceId']) is str and re.fullmatch('[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}', source['evidenceId']), 'Original evidence identity differs')
    sha(source['sha256']); integer(source['byteLength'], 1, LIMITS['maxInputBytes'])
    policy = closed(parent.get('policy'), ('version', 'streamIndex', 'startSample', 'sampleCount', 'videoStreamIndex'), 'Frozen sample policy')
    require(policy['version'] == PARENT_METHOD, 'Existing v1 policy must remain unchanged')
    stream = integer(policy['streamIndex'], 0, 31); start = integer(policy['startSample'], 0, 2879998); count = integer(policy['sampleCount'], 2, LIMITS['maxSelectedSampleFrames'])
    require(start + count <= LIMITS['maxDecodedSampleFrames'], 'Selection escapes old prefix bounds')
    require(policy['videoStreamIndex'] is None or type(policy['videoStreamIndex']) is int and 0 <= policy['videoStreamIndex'] <= 31 and policy['videoStreamIndex'] != stream, 'Optional video stream differs')
    coverage = parent.get('coverage', {})
    require(coverage.get('selectionComplete') is True and type(coverage.get('actualStartSample')) is int and coverage['actualStartSample'] == start and type(coverage.get('actualSampleCount')) is int and coverage['actualSampleCount'] == count, 'Actual parent selected coverage differs')
    require(type(selected) is bytes and 0 < len(selected) <= LIMITS['maxSelectedBytes'], 'Selected scalar payload exceeds fixed bound')
    retained = parent.get('retained', {})
    require(retained.get('header') == record(NAMES['header'], header_raw) and retained.get('selectedRaw') == record(NAMES['selectedRaw'], selected), 'Retained parent/header/selected byte identities differ')
    native = parent.get('native'); require(type(native) is dict, 'Native component domain unavailable')
    fmt = native.get('nativeSampleFormat'); require(fmt in ('s16', 's16p', 's32', 's32p', 'flt', 'fltp'), 'Unsupported old component scalar domain')
    carrier = 16 if fmt.startswith('s16') else 32; floating = fmt.startswith('flt'); channels = integer(native.get('channelCount'), 1, 8); rate = integer(native.get('sampleRate'), 1, LIMITS['maxSampleRate'])
    stored = 'f32le' if floating else 's16le' if carrier == 16 else 's32le'; scale = 2 ** 149 if floating else 2 ** (carrier - 1)
    require(native.get('scalarBits') == carrier and native.get('storedSampleFormat') == stored and native.get('scalarScaleDenominator') == str(scale)
            and native.get('byteOrder') == 'little-endian' and native.get('channelOrder') == 'native-decoder-order', 'Native carrier/packing domain differs')
    stride = channels * carrier // 8; require(len(selected) == count * stride, 'Selected byte coverage differs from exact sample/channel domain')
    require(type(header) is dict and type(header.get('streams')) is list, 'Retained native header unavailable')
    streams = [s for s in header['streams'] if type(s) is dict and s.get('index') == stream and s.get('codec_type') == 'audio']
    require(len(streams) == 1, 'Retained selected source stream is ambiguous'); observed = streams[0]
    require(observed.get('sample_fmt') == fmt and observed.get('channels') == channels and str(observed.get('sample_rate')) == str(rate), 'Retained stream/native scalar identity differs')
    declared = {'codecName': declaration(observed.get('codec_name')), 'bitsPerSample': observed.get('bits_per_sample'), 'bitsPerRawSample': declaration(observed.get('bits_per_raw_sample'))}
    old_decl = parent.get('declarations', {}).get('audio', {})
    require(all(old_decl.get(key) == value for key, value in declared.items()), 'Parent declared source domain differs from retained header')
    codec_domain = PCM.get(declared['codecName']); encoded_bits = codec_domain[0] if codec_domain else None
    reason = None
    if codec_domain is None:reason = 'Source codec is outside explicitly supported signed PCM16/24/32 declarations.'
    elif floating or carrier != codec_domain[1]:reason = 'Declared PCM codec and actual native integer carrier domain do not agree.'
    elif depth(declared['bitsPerSample']) != encoded_bits or declared['bitsPerRawSample'] is not None and depth(declared['bitsPerRawSample']) not in (0, encoded_bits):reason = 'Source PCM bit-depth declarations are missing, conflicting or unsupported.'
    # PCM24 requires its separately retained raw-depth declaration as well.
    elif encoded_bits == 24 and depth(declared['bitsPerRawSample']) != 24:reason = 'PCM24 raw-depth declaration is unavailable; alignment alone does not establish source precision.'
    padding = carrier - encoded_bits if reason is None else None
    rows = []; misaligned = 0; unpack = '<h' if carrier == 16 else '<i'; native_min = -(2 ** (carrier - 1)); native_max = 2 ** (carrier - 1) - 1
    domain = None if reason else {'encodedBits': encoded_bits, 'carrierBits': carrier, 'leastSignificantZeroBits': padding,
        'encodedMinimumCode': str(-(2 ** (encoded_bits - 1))), 'encodedMaximumCode': str(2 ** (encoded_bits - 1) - 1),
        'carrierMinimumQ': str(native_min), 'carrierMaximumQ': str((2 ** (encoded_bits - 1) - 1) * 2 ** padding)}
    parent_channels = parent.get('channels'); require(type(parent_channels) is list and len(parent_channels) == channels, 'Parent channel coverage differs')
    for c in range(channels):
        low_count = high_count = negative = positive = aligned_failures = 0
        for i in range(count):
            if i % 8192 == 0:check()
            if floating:continue
            q = struct.unpack_from(unpack, selected, i * stride + c * (carrier // 8))[0]
            low_count += q == native_min; high_count += q == native_max
            if domain:
                aligned_failures += q % (2 ** padding) != 0
                negative += q == int(domain['carrierMinimumQ']); positive += q == int(domain['carrierMaximumQ'])
        p = parent_channels[c]; require(type(p.get('channelIndex')) is int and p['channelIndex'] == c and type(p.get('sampleCount')) is int and p['sampleCount'] == count, 'Parent channel identity differs')
        limits = p.get('digitalLimits', {}); require((floating or type(limits.get('integerMinimumCodeCount')) is int and type(limits.get('integerMaximumCodeCount')) is int) and limits.get('integerMinimumCodeCount') == (None if floating else low_count)
            and limits.get('integerMaximumCodeCount') == (None if floating else high_count), 'Frozen native-carrier endpoint quantities differ from actual selected bytes')
        rows.append({'channelIndex': c, 'sampleCount': count,
            'nativeCarrierMinimumCodeCount': None if floating else low_count, 'nativeCarrierMaximumCodeCount': None if floating else high_count,
            'misalignedScalarCount': aligned_failures if domain else None,
            'negativeEncodedEndpointCount': negative if domain else None, 'positiveEncodedEndpointCount': positive if domain else None})
        misaligned += aligned_failures
    if domain and misaligned:
        reason = 'Selected native scalars do not match the declared PCM left-alignment; no rounding or truncation is permitted.'
        for row in rows:row['negativeEncodedEndpointCount'] = row['positiveEncodedEndpointCount'] = None
    alignment = {'status': 'UNAVAILABLE' if domain is None else 'NOT_ALIGNED' if misaligned else 'ALIGNED',
        'requiredZeroLowBits': padding, 'inspectedScalarCount': count * channels if domain else 0,
        'misalignedScalarCount': misaligned if domain else None}
    result = {'schema': SCHEMA, 'method': METHOD, 'methodSourceSha256': source_record()['sha256'],
        'input': copy.deepcopy(source), 'policy': copy.deepcopy(policy),
        'parentComponent': {'schema': PARENT_SCHEMA, 'method': PARENT_METHOD, 'methodSourceSha256': PARENT_SOURCE_SHA256, 'report': record(NAMES['parentReport'], parent_raw)},
        'retained': {'header': record(NAMES['header'], header_raw), 'selectedRaw': record(NAMES['selectedRaw'], selected)},
        'declarations': {**declared, 'interpretation': 'source-codec/depth-declarations;not-physical-sensor-precision'},
        'native': {key: native[key] for key in ('nativeSampleFormat', 'storedSampleFormat', 'scalarBits', 'scalarScaleDenominator', 'sampleRate', 'channelCount', 'byteOrder', 'channelOrder')},
        'eligibility': {'status': 'AVAILABLE' if reason is None else 'UNAVAILABLE', 'reason': reason, 'basis': BASIS},
        'encodedDomain': domain, 'alignment': alignment, 'channels': rows,
        'coverage': {'streamIndex': stream, 'startSample': start, 'sampleCount': count, 'selectionComplete': True, 'outsideSelection': 'uninspected'},
        'inferences': dict(INFERENCES), 'limits': dict(LIMITS), 'limitations': list(LIMITATIONS)}
    encoded(result); check(); return result

def read_unchanged(path, maximum, check):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    try:
        before = os.fstat(fd); require(stat.S_ISREG(before.st_mode) and before.st_nlink == 1 and 0 < before.st_size <= maximum, 'Retained input is not an independent bounded regular leaf')
        chunks = []; total = 0
        while True:
            check(); chunk = os.read(fd, 1048576)
            if not chunk:break
            chunks.append(chunk); total += len(chunk); require(total <= maximum, 'Retained input grew beyond bound')
        after = os.fstat(fd); current = os.stat(path, follow_symlinks=False)
        identity = lambda row: (row.st_dev, row.st_ino, row.st_size, row.st_mtime_ns, row.st_ctime_ns)
        require(identity(before) == identity(after) == identity(current) and total == before.st_size, 'Retained input changed during read')
        return b''.join(chunks)
    finally:os.close(fd)

def main():
    if sys.argv[1:] == ['--version']:
        print(VERSION_OUTPUT); return
    try:
        require(len(sys.argv) == 4, 'Expected actual parent report,retained header,selected scalar bytes')
        deadline = time.monotonic() + LIMITS['timeoutSeconds']
        def check():require(time.monotonic() <= deadline, 'Endpoint component deadline exhausted', 'audio-endpoints-timeout')
        values = [read_unchanged(path, maximum, check) for path, maximum in zip(sys.argv[1:], (LIMITS['maxParentReportBytes'], LIMITS['maxHeaderBytes'], LIMITS['maxSelectedBytes']))]
        result = build_report(*values, check); check(); sys.stdout.buffer.write(encoded(result))
    except (EndpointError, OSError, ValueError, KeyError, TypeError, OverflowError, RecursionError) as error:
        print(json.dumps({'code': getattr(error, 'code', 'audio-endpoints-child-failed'), 'message': str(error)[:1000]}, sort_keys=True), file=sys.stderr)
        raise SystemExit(2)

if __name__ == '__main__':main()
