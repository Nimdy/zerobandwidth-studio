"""Versioned index identity bytes; not the generic forensic JSON protocol.

Finite binary64 values are rendered exactly, without rounding or quantization.
See docs/FORENSICS_INDEX_CANONICAL.md for the shared Python/TypeScript domain.
"""
import hashlib
import math

INDEX_CANONICAL_VERSION = 'forensic-index-canonical/v1'
_PREFIX = (INDEX_CANONICAL_VERSION + '\n').encode('ascii')
_MAX_SAFE_INTEGER = 9007199254740991


def _string(value):
    parts = ['"']
    for character in value:
        point = ord(character)
        if 0xD800 <= point <= 0xDFFF:
            raise ValueError('Index strings must contain Unicode scalar values')
        if character == '"':
            parts.append('\\"')
        elif character == '\\':
            parts.append('\\\\')
        elif point < 0x20:
            parts.append('\\u' + format(point, '04x'))
        else:
            parts.append(character)
    parts.append('"')
    return ''.join(parts)


def _number(value):
    if type(value) is int:
        if abs(value) > _MAX_SAFE_INTEGER:
            raise ValueError('Index native integers must be exactly interoperable safe integers')
        return str(value)
    if not math.isfinite(value):
        raise ValueError('Index numbers must be finite binary64 values')
    if value == 0:
        return '-0' if math.copysign(1.0, value) < 0 else '0'
    numerator, denominator = value.as_integer_ratio()
    sign = '-' if numerator < 0 else ''
    numerator = abs(numerator)
    scale = denominator.bit_length() - 1
    if scale == 0:
        return sign + str(numerator)
    # denominator = 2**scale, hence n / denominator = n*5**scale / 10**scale.
    digits = str(numerator * 5 ** scale).rjust(scale + 1, '0')
    fraction = digits[-scale:].rstrip('0')
    return sign + digits[:-scale] + ('.' + fraction if fraction else '')


def canonical_index_bytes(value):
    """Return version-prefix + canonical UTF-8 bytes for one in-memory index."""
    ancestors = set()

    def encode(item, depth):
        if depth > 64:
            raise ValueError('Index nesting exceeds 64')
        if item is None:
            return 'null'
        if type(item) is bool:
            return 'true' if item else 'false'
        if type(item) is str:
            return _string(item)
        if type(item) in (int, float):
            return _number(item)
        if type(item) not in (list, dict):
            raise ValueError('Index requires plain JSON-domain values')
        identity = id(item)
        if identity in ancestors:
            raise ValueError('Index values must be acyclic')
        ancestors.add(identity)
        try:
            if type(item) is list:
                return '[' + ','.join(encode(entry, depth + 1) for entry in item) + ']'
            keys = []
            for key in item:
                if type(key) is not str:
                    raise ValueError('Index object keys must be scalar strings')
                quoted = _string(key)  # Validate before sorting/UTF-8 encoding.
                keys.append((key.encode('utf-8'), key, quoted))
            keys.sort(key=lambda row: row[0])
            return '{' + ','.join(quoted + ':' + encode(item[key], depth + 1)
                                  for _, key, quoted in keys) + '}'
        finally:
            ancestors.remove(identity)

    return _PREFIX + encode(value, 0).encode('utf-8')


def canonical_index_sha256(value):
    return hashlib.sha256(canonical_index_bytes(value)).hexdigest()
