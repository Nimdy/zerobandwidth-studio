"""Semantic declaration comparisons; no missing-data or origin suspicion score."""
import copy
import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from metadata_comparisons import metadata_disagreements


def comparisons(record):
    return {c['property']: c for c in metadata_disagreements([record])['comparisons']}


class MetadataComparisons(unittest.TestCase):
    def test_known_camera_fields_disagree_without_origin_verdict(self):
        result = comparisons({'IFD0:Make': ' A  ', 'XMP-tiff:Make': 'A',
                              'IFD0:Model': 'Model A', 'XMP-tiff:Model': 'Model B'})
        self.assertEqual(result['camera-make']['state'], 'agreement')
        self.assertEqual(result['camera-model']['state'], 'disagreement')
        self.assertEqual(result['camera-model']['left']['field'], 'IFD0:Model')
        self.assertEqual(result['camera-model']['right']['value'], 'Model B')
        self.assertIn('declarations', result['camera-model']['meaning'])

    def test_missing_fields_are_not_suspicious(self):
        self.assertEqual(metadata_disagreements([{}])['comparisons'], [])
        result = comparisons({'IFD0:Model': 'A'})['camera-model']
        self.assertEqual(result['state'], 'not-comparable')
        self.assertIn('Missing', result['reason'])

    def test_thumbnail_and_separate_records_are_not_paired(self):
        result = metadata_disagreements([{'IFD0:Model': 'A', 'IFD1:Model': 'B'}, {'XMP-tiff:Model': 'B'}])
        self.assertTrue(all(c['state'] == 'not-comparable' for c in result['comparisons']))
        self.assertEqual([c['recordIndex'] for c in result['comparisons']], [0, 1])

    def test_dimensions_and_orientation_compare_same_property_only(self):
        result = comparisons({'IFD0:Orientation': 6, 'XMP-tiff:Orientation': 1,
                              'ExifIFD:ExifImageWidth': 4000, 'XMP-exif:ExifImageWidth': '4000',
                              'ExifIFD:ExifImageHeight': 3000, 'XMP-exif:ExifImageHeight': 4000,
                              'File:ImageWidth': 3000, 'File:ImageHeight': 4000})
        self.assertEqual(result['orientation']['state'], 'disagreement')
        self.assertEqual(result['exif-pixel-width']['state'], 'agreement')
        self.assertEqual(result['exif-pixel-height']['state'], 'disagreement')
        self.assertEqual(len(result), 3)

    def test_invalid_types_or_ranges_are_not_coerced(self):
        for value in (True, 0, 9, 'Rotate 90 CW', [6]):
            self.assertEqual(comparisons({'IFD0:Orientation': value, 'XMP-tiff:Orientation': 6})['orientation']['state'], 'not-comparable')
        self.assertEqual(comparisons({'IFD0:Make': {'value': 'A'}, 'XMP-tiff:Make': 'A'})['camera-make']['state'], 'not-comparable')

    def test_equivalent_offset_instants_across_day_boundary_agree(self):
        result = comparisons({'ExifIFD:DateTimeOriginal': '2026:10:01 01:00:00',
                              'ExifIFD:OffsetTimeOriginal': '+02:00',
                              'XMP-exif:DateTimeOriginal': '2026:09:30 23:00:00Z'})['capture-time']
        self.assertEqual(result['state'], 'agreement')
        self.assertEqual(result['differenceSeconds'], {'numerator': '0', 'denominator': '1'})
        self.assertEqual(result['left']['supplementalFields'][0]['field'], 'ExifIFD:OffsetTimeOriginal')

    def test_real_offset_timestamp_difference_is_reported_exactly(self):
        result = comparisons({'ExifIFD:DateTimeOriginal': '2026:09:30 23:00:00',
                              'ExifIFD:OffsetTimeOriginal': '+00:00',
                              'ExifIFD:SubSecTimeOriginal': '125',
                              'XMP-exif:DateTimeOriginal': '2026-09-30T23:00:02.625Z'})['capture-time']
        self.assertEqual(result['state'], 'disagreement')
        self.assertEqual(result['differenceSeconds'], {'numerator': '5', 'denominator': '2'})

    def test_exiftool_numeric_subsecond_and_leading_zero_text_remain_exact(self):
        for subseconds, expected in ((125, '125'), ('0125', '0125'), (0, '0')):
            result = comparisons({'ExifIFD:DateTimeOriginal': '2026:09:30 23:00:00',
                                  'ExifIFD:OffsetTimeOriginal': '+00:00',
                                  'ExifIFD:SubSecTimeOriginal': subseconds,
                                  'XMP-exif:DateTimeOriginal': '2026:09:30 23:00:00.' + expected + 'Z'})['capture-time']
            self.assertEqual(result['state'], 'agreement')

    def test_unknown_zone_is_not_guessed_from_host_or_other_field(self):
        for zone in (None, '-00:00', 'Europe/London', '+25:00'):
            record = {'ExifIFD:DateTimeOriginal': '2026:09:30 10:00:00', 'XMP-exif:DateTimeOriginal': '2026:09:30 17:00:00Z'}
            if zone is not None: record['ExifIFD:OffsetTimeOriginal'] = zone
            self.assertEqual(comparisons(record)['capture-time']['state'], 'not-comparable')

    def test_different_precision_does_not_invent_a_conflict(self):
        result = comparisons({'ExifIFD:DateTimeOriginal': '2026:09:30 10:00:00+00:00',
                              'XMP-exif:DateTimeOriginal': '2026:09:30 10:00:00.250Z'})['capture-time']
        self.assertEqual(result['state'], 'not-comparable')
        self.assertEqual(result['differenceSeconds'], {'numerator': '1', 'denominator': '4'})
        self.assertIn('precision', result['reason'])

    def test_conflicting_supplemental_timestamp_fields_are_not_silently_overridden(self):
        for extra in ({'ExifIFD:OffsetTimeOriginal': '+01:00'}, {'ExifIFD:SubSecTimeOriginal': '500'}):
            result = comparisons({'ExifIFD:DateTimeOriginal': '2026:09:30 10:00:00.250Z',
                                  'XMP-exif:DateTimeOriginal': '2026:09:30 10:00:00.250Z', **extra})['capture-time']
            self.assertEqual(result['state'], 'not-comparable')
            self.assertIn('conflicting', result['reason'])

    def test_invalid_dates_and_unsupported_precision_remain_unknown(self):
        for value in ('2026:02:30 10:00:00Z', '2026:09:30 10:00:60Z', '2026:09:30 10:00:00.1234567890123Z'):
            self.assertEqual(comparisons({'ExifIFD:DateTimeOriginal': value, 'XMP-exif:DateTimeOriginal': value})['capture-time']['state'], 'not-comparable')

    def test_capture_and_modification_times_are_different_events(self):
        result = comparisons({'ExifIFD:DateTimeOriginal': '2026:09:30 10:00:00Z',
                              'IFD0:ModifyDate': '2026:10:01 12:00:00Z',
                              'XMP-xmp:ModifyDate': '2026:10:01 12:01:00Z',
                              'File:FileModifyDate': '2026:10:02 00:00:00Z'})
        self.assertEqual(list(result), ['capture-time'])
        self.assertEqual(result['capture-time']['state'], 'not-comparable')

    def test_deterministic_and_does_not_mutate_parser_values(self):
        records = [{'IFD0:Make': ' A\x00 ', 'XMP-tiff:Make': 'A'}]
        saved = copy.deepcopy(records)
        self.assertEqual(metadata_disagreements(records), metadata_disagreements(records))
        self.assertEqual(records, saved)


if __name__ == '__main__':
    unittest.main()
