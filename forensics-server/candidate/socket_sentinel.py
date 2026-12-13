"""Pure ordinary-path sentinel naming; no sockets, I/O, policy or truncation."""
import pathlib
import re
MAX_PATHNAME_BYTES = 107
BASENAME = 'absent-control.socket'

def _absolute(value):
    if (not isinstance(value,str) or not value.isascii() or not value.startswith('/')
            or value.startswith('//') or '\x00' in value or '\n' in value
            or str(pathlib.PurePosixPath(value)) != value
            or any(part in ('.','..') for part in value.split('/'))):
        raise ValueError('sentinel requires canonical ASCII absolute roots')
    return pathlib.PurePosixPath(value)

def derive(config):
    cwd = _absolute(config['stdio']['expectedCwd']['path'])
    artifact = _absolute(config['artifactRoot'])
    try:relative = artifact.relative_to(cwd)
    except ValueError as exc:raise ValueError('sentinel artifact root is outside frozen cwd') from exc
    if not relative.parts or any(re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]*',p) is None for p in relative.parts):
        raise ValueError('sentinel needs a strict descendant artifact directory')
    address = str(relative / BASENAME)
    encoded = address.encode('ascii')
    if not 1 <= len(encoded) <= MAX_PATHNAME_BYTES:
        raise ValueError('ordinary sentinel exceeds107 encoded pathname bytes')
    # Absent-path denial sentinel only: no bind/listener, abstract name, unlink,
    # cwd change, filesystem permission or additional socket capability.
    return {'schema':'f5-connect-sentinel/v1','semantics':'pathname-unix',
            'address':address,'absolutePath':str(artifact/BASENAME),
            'artifactRoot':str(artifact),'cwd':str(cwd),'basename':BASENAME,
            'encodedLength':len(encoded),'maximumEncodedLength':MAX_PATHNAME_BYTES}
