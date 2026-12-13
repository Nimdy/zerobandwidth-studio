"""Narrow EXIF/XMP declaration disagreements, never an origin/authenticity test.

Keys are ExifTool 13.59 family-1 group names, with PrintConv disabled (-G1 -n).
Only explicitly equivalent properties within ONE parser record are paired.
Thumbnail IFDs, host file dates, editing events and physical-camera identity
must not be inferred from similarly named tags.
"""
import datetime
from fractions import Fraction
import re


PAIRS = (
    ('camera-make', 'IFD0:Make', 'XMP-tiff:Make', 'text'),
    ('camera-model', 'IFD0:Model', 'XMP-tiff:Model', 'text'),
    ('orientation', 'IFD0:Orientation', 'XMP-tiff:Orientation', 'orientation'),
    ('exif-pixel-width', 'ExifIFD:ExifImageWidth', 'XMP-exif:ExifImageWidth', 'dimension'),
    ('exif-pixel-height', 'ExifIFD:ExifImageHeight', 'XMP-exif:ExifImageHeight', 'dimension'),
    ('capture-time', 'ExifIFD:DateTimeOriginal', 'XMP-exif:DateTimeOriginal', 'timestamp'),
)
DATE = re.compile(r'^(\d{4})[:-](\d{2})[:-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})?$')
OFFSET = re.compile(r'^([+-])(\d{2}):(\d{2})$')
LIMITATIONS = (
    'Disagreements concern embedded declarations, not physical-camera identity, authenticity, synthesis, or whether an edit was legitimate.',
    'Only the listed EXIF/XMP property pairs within each parser record are compared; this is not an exhaustive metadata consistency check.',
    'Missing, ambiguous, invalid or unsupported values are not comparable and are not suspicious by themselves.',
    'No host file timestamps, capture-versus-edit dates, thumbnail dimensions, orientation-versus-display dimensions, or metadata chronology are compared.',
    'Timestamp comparison requires explicit numeric offsets and preserves up to nine fractional digits. Encoded precision is not clock accuracy or trusted acquisition time.',
)


def ratio(value):
    return {'numerator': str(value.numerator), 'denominator': str(value.denominator)}


def text_value(value):
    if not isinstance(value, str):
        raise ValueError('Declaration is not one text value')
    result = value.strip(' \t\r\n\x00')
    if not result:
        raise ValueError('Declaration is empty')
    return result


def integer_value(value, maximum):
    if isinstance(value, str) and re.fullmatch(r'[0-9]{1,10}', value):
        value = int(value)
    if type(value) is not int or not 1 <= value <= maximum:
        raise ValueError('Declaration is not a supported positive integer')
    return value


def offset_seconds(value):
    if value == 'Z':
        return 0
    if value == '-00:00':
        raise ValueError('Negative zero offset does not establish a known local offset')
    match = OFFSET.fullmatch(value) if isinstance(value, str) else None
    if not match or int(match[2]) > 23 or int(match[3]) > 59:
        raise ValueError('Timestamp lacks a supported explicit numeric UTC offset')
    return (1 if match[1] == '+' else -1) * (int(match[2]) * 3600 + int(match[3]) * 60)


def timestamp_value(value, supplemental):
    match = DATE.fullmatch(value) if isinstance(value, str) else None
    if not match:
        raise ValueError('Timestamp syntax or fractional precision is unsupported')
    year, month, day, hour, minute, second = (int(match[i]) for i in range(1, 7))
    # datetime validates calendar days and refuses leap seconds rather than guessing.
    date = datetime.datetime(year, month, day, hour, minute, second)
    fraction_text, inline_zone = match[7], match[8]
    zone = supplemental.get('offset')
    if inline_zone is not None:
        inline_offset = offset_seconds(inline_zone)
        if zone is not None and offset_seconds(zone) != inline_offset:
            raise ValueError('Timestamp has conflicting inline and supplemental offsets')
        offset = inline_offset
    else:
        offset = offset_seconds(zone)
    subsecond = supplemental.get('subsecond')
    if subsecond is not None:
        # ExifTool JSON emits bare integers for numeric-looking string tags;
        # leading-zero strings stay quoted, so no digit or precision is lost here.
        if type(subsecond) is int and 0 <= subsecond <= 999999999:
            subsecond = str(subsecond)
        if not isinstance(subsecond, str) or not re.fullmatch(r'\d{1,9}', subsecond):
            raise ValueError('Supplemental fractional seconds are unsupported')
        if fraction_text is not None and Fraction('0.' + fraction_text) != Fraction('0.' + subsecond):
            raise ValueError('Timestamp has conflicting inline and supplemental fractional seconds')
        # When both declare the same fraction, keep the less precise representation.
        if fraction_text is None or len(subsecond) < len(fraction_text):
            fraction_text = subsecond
    fraction = Fraction('0.' + fraction_text) if fraction_text else Fraction(0)
    precision = Fraction(1, 10 ** len(fraction_text)) if fraction_text else Fraction(1)
    seconds = Fraction((date.toordinal() - datetime.date(1970, 1, 1).toordinal()) * 86400 + hour * 3600 + minute * 60 + second - offset) + fraction
    return seconds, precision


def field(record, key):
    return {'field': key, 'present': key in record, 'value': record.get(key)}


def metadata_disagreements(normalized_records):
    """Return deterministic observations with exact field identities and coverage.

    ``agreement`` and ``disagreement`` describe these declarations only.
    ``not-comparable`` is an explicit unknown, never a clean-bill-of-health score.
    """
    if not isinstance(normalized_records, list) or any(not isinstance(r, dict) for r in normalized_records):
        raise ValueError('Expected the ExifTool array of metadata records')
    comparisons = []
    for index, record in enumerate(normalized_records):
        for property_name, left_key, right_key, kind in PAIRS:
            if left_key not in record and right_key not in record:
                continue
            item = {'recordIndex': index, 'property': property_name,
                    'left': field(record, left_key), 'right': field(record, right_key),
                    'state': 'not-comparable',
                    'meaning': 'Comparison of embedded declarations of the same property; no origin or truth verdict.'}
            comparisons.append(item)
            if left_key not in record or right_key not in record:
                item['reason'] = 'Missing corresponding declaration; missing metadata is not evidence of a contradiction.'
                continue
            try:
                if kind == 'timestamp':
                    supplement = {}
                    supplemental_fields = []
                    for role, key in (('offset', 'ExifIFD:OffsetTimeOriginal'), ('subsecond', 'ExifIFD:SubSecTimeOriginal')):
                        if key in record:
                            supplement[role] = record[key]
                            supplemental_fields.append(field(record, key))
                    item['left']['supplementalFields'] = supplemental_fields
                    left, left_precision = timestamp_value(record[left_key], supplement)
                    right, right_precision = timestamp_value(record[right_key], {})
                    difference = right - left
                    item['differenceSeconds'] = ratio(difference)
                    item['differenceDirection'] = 'right minus left'
                    item['left']['declaredPrecisionSeconds'] = ratio(left_precision)
                    item['right']['declaredPrecisionSeconds'] = ratio(right_precision)
                    item['normalization'] = 'Explicit offsets converted to UTC; exact rational fractional seconds.'
                    if difference == 0:
                        item['state'] = 'agreement'
                    elif abs(difference) < max(left_precision, right_precision):
                        item['reason'] = 'Declared difference is smaller than the coarser encoded precision; no contradiction is assigned.'
                    else:
                        item['state'] = 'disagreement'
                else:
                    if kind == 'text':
                        left, right = text_value(record[left_key]), text_value(record[right_key])
                        item['normalization'] = 'Remove ASCII padding only; preserve case and Unicode; no manufacturer or model aliases.'
                    else:
                        maximum = 8 if kind == 'orientation' else 4294967295
                        left, right = integer_value(record[left_key], maximum), integer_value(record[right_key], maximum)
                        item['normalization'] = 'Compare numeric EXIF/XMP declarations of this exact property; no display rotation or resizing.'
                    item['state'] = 'agreement' if left == right else 'disagreement'
            except (ValueError, OverflowError) as error:
                item['reason'] = str(error)
    return {'comparisons': comparisons, 'limitations': list(LIMITATIONS)}
