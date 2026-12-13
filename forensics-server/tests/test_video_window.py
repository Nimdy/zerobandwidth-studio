"""F7.4 exact long-video windows: the census/probe/extraction join, its refusals and the timing arithmetic, on synthetic
observations of a known control (video_window_synthetic.py). Real decodes are qualified separately on the DGX."""
import json
import re
import sys
import unittest
from fractions import Fraction
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import video_window_synthetic as syn  # noqa: E402
vw = syn.vw


def policy(start, count, stream=0):
    return {'version': vw.METHOD, 'streamIndex': stream, 'startOrdinal': start, 'frameCount': count}


def build(p, o=None, **options):
    o = o or syn.observations(p, **options)
    return vw.build_report(syn.config(p), o['header'], o['probe'], o['census'], o['extract'], o['raws'], o['pngs'])


class VideoWindowTest(unittest.TestCase):
    def assertRefused(self, code, call, message=None):
        with self.assertRaises(vw.VideoWindowError) as caught:
            call()
        self.assertEqual(caught.exception.code, code)
        if message:
            self.assertIn(message, str(caught.exception))

    def test_late_windows_bind_the_known_frames_to_exact_ordinals(self):
        for start, count in ((12000, 16), (8185, 16), (8191, 2), (0, 1), (14999, 1)):
            p = policy(start, count); report = build(p)
            self.assertEqual([f['outputOrdinal'] for f in report['frames']], list(range(start, start + count)))
            for f in report['frames']:
                expected = syn.frame(f['outputOrdinal'], syn.W, syn.H)
                self.assertEqual(f['sha256'], vw.hashlib.sha256(expected).hexdigest())
                self.assertEqual(f['adler32'], vw.adler(expected))
            c = report['coverage']
            self.assertEqual((c['actualFirstOrdinal'], c['actualLastOrdinal'], c['actualFrameCount']), (start, start + count - 1, count))
            self.assertEqual(c['decodedPrefixNotInspected'], [0, start - 1] if start else None)
            self.assertEqual(report['census']['decodedPrefixFrames'], start + count)
            self.assertTrue(report['census']['extractionReproducedCensus'])
            self.assertEqual(report['probe']['joinedFrames'], start + count)
            self.assertEqual(report['inferences'], {k: 'UNKNOWN' for k in vw.INFERENCES})

    def test_a_retained_frame_from_another_ordinal_is_refused(self):
        p = policy(12000, 4); o = syn.observations(p)
        o['raws'][1], o['raws'][2] = o['raws'][2], o['raws'][1]
        self.assertRefused('video-window-native-identity', lambda: build(p, o), 'is not census decoder-output ordinal 12001')
        o = syn.observations(p); o['raws'][3] = o['raws'][3][:-1] + bytes([o['raws'][3][-1] ^ 1])
        self.assertRefused('video-window-native-identity', lambda: build(p, o), 'ordinal 12003')

    def test_the_extraction_must_reproduce_every_census_row(self):
        p = policy(9000, 4)
        def alter(text):  # one prefix frame's checksum differs in the second decode
            return re.sub(r'(n:4000 .*? checksum:)[0-9A-F]{8}', r'\g<1>00000000', text, count=1)
        self.assertRefused('video-window-native-identity', lambda: build(p, mutate_extract=alter), 'did not reproduce census')

    def test_an_absent_window_reports_the_decoded_extent(self):
        p = policy(14000, 16)
        self.assertRefused('video-window-incomplete', lambda: build(p, total=14010), 'decoded to 14010 frames (ordinals 0-14009)')

    def test_the_probe_must_enumerate_and_agree_with_every_prefix_ordinal(self):
        p = policy(500, 4)
        self.assertRefused('video-window-probe-join', lambda: build(p, probe_records=503), 'enumerated 503 frames')
        o = syn.observations(p); records = json.loads(o['probe'])
        records['frames'][200]['pict_type'] = 'I' if records['frames'][200]['pict_type'] != 'I' else 'P'
        o['probe'] = json.dumps(records).encode()
        self.assertRefused('video-window-probe-join', lambda: build(p, o), 'record 200')
        o = syn.observations(p); records = json.loads(o['probe']); records['frames'][7]['stream_index'] = 1; o['probe'] = json.dumps(records).encode()
        self.assertRefused('video-window-probe-join', lambda: build(p, o), 'another stream')

    def test_a_native_geometry_change_before_the_window_end_is_refused(self):
        p = policy(9100, 4)
        self.assertRefused('video-window-native-format-change', lambda: build(p, change_at=9000), 'ordinal 9000')
        self.assertRefused('video-window-native-format-change', lambda: build(p, reconfigure_at=9000), 'after decoder-output ordinal 8999')

    def test_unsupported_streams_codecs_containers_layouts_and_bounds_are_refused_with_their_reason(self):
        p = policy(12000, 2)
        cases = [(dict(codec='av1'), 'video-window-unsupported-codec', 'av1'), (dict(container='mpegts'), 'video-window-unsupported-container', 'mpegts'),
                 (dict(fmt='nv12'), 'video-window-unsupported-format', 'nv12'), (dict(attached=1), 'unsupported-video-stream', 'attached picture'),
                 (dict(width=4096, height=2048), 'video-window-pixel-limit', None), (dict(width=2048, height=2048), 'video-window-prefix-limit', 'decoded-prefix bound')]
        for options, code, text in cases:
            o = syn.observations(p); o['header'] = syn.header(**options)
            self.assertRefused(code, lambda: build(p, o), text)
        o = syn.observations(p); o['header'] = syn.header(stream=1)
        self.assertRefused('unsupported-video-stream', lambda: build(p, o), 'stream 0 is not exactly one video stream')
        for bad in (policy(65535, 2), policy(0, 17), policy(0, 0), {**policy(0, 2), 'extra': 1}, policy(-1, 2)):
            self.assertRaises(vw.VideoWindowError, vw.validate_policy, bad)
        self.assertEqual(vw.validate_policy(policy(65535, 1))['startOrdinal'], 65535)

    def test_timing_ambiguity_is_recorded_and_never_repaired(self):
        p = policy(30, 6)
        pts = lambda n: None if n in (3, 31) else (n - 1 if n in (10, 33) else n)
        report = build(p, pts=pts)
        prefix = report['timing']['prefix']
        self.assertEqual(prefix['missingPrimaryPts']['firstOrdinals'], [3, 31])
        self.assertEqual(prefix['missingBestEffortTimestamp']['firstOrdinals'], [3, 31])
        self.assertEqual(prefix['repeatedPrimaryPts']['firstOrdinals'], [10, 33])
        self.assertEqual(prefix['decreasingPrimaryPts']['count'], 0)
        by = {f['outputOrdinal']: f for f in report['frames']}
        self.assertEqual((by[31]['rawPts'], by[31]['timestampStatus'], by[31]['presentationTime']), (None, 'UNKNOWN', None))
        self.assertEqual(by[31]['timestampReason'], vw.MISSING_PTS)
        self.assertEqual(by[33]['sourceRelativeTime'], vw.rational(Fraction(32, 25)))
        cadence = report['timing']['cadenceSummary']
        self.assertEqual((cadence['status'], cadence['eligiblePairs'], cadence['unavailablePairs']), ('PARTIAL', 3, 2))
        self.assertEqual(cadence['missingPrimaryPtsOrdinals'], [31]); self.assertEqual(cadence['repeatedPrimaryPtsGroups'], [[32, 33]])
        self.assertEqual([i['classification'] for i in report['timing']['adjacentIntervals']], ['UNKNOWN', 'UNKNOWN', 'ZERO', 'POSITIVE', 'POSITIVE'])
        decreasing = build(policy(20, 4), pts=lambda n: 100 - n)['timing']
        self.assertEqual(decreasing['prefix']['decreasingPrimaryPts']['count'], 23)
        self.assertEqual(decreasing['cadenceSummary']['decreasingPairs'], [[20, 21], [21, 22], [22, 23]])

    def test_equal_native_frames_are_grouped_by_full_bytes(self):
        p = policy(100, 4); still = syn.frame(7, syn.W, syn.H)
        report = build(p, frames=lambda n: still if n in (101, 102) else syn.frame(n, syn.W, syn.H))
        self.assertEqual([g['ordinals'] for g in report['duplicateGroups']], [[101, 102]])
        self.assertEqual(report['timing']['adjacentIntervals'][1]['sameNativeBytes'], True)

    def test_stills_and_configuration_are_bound(self):
        p = policy(12000, 2); o = syn.observations(p); o['pngs'][1] = syn.png(32, 24)
        self.assertRefused('video-window-preview', lambda: build(p, o), 'geometry')
        o = syn.observations(p); bad = syn.config(p); bad['decoder'] = {**bad['decoder'], 'threads': 2}
        self.assertRefused('video-window-refused', lambda: vw.build_report(bad, o['header'], o['probe'], o['census'], o['extract'], o['raws'], o['pngs']), 'configuration differs')

    def test_recipes_never_seek_and_bound_every_decode(self):
        p = policy(12000, 16)
        census, extract = vw.census_arguments('/src', p), vw.extract_arguments('/src', '/out', p, 'yuv420p')
        for argv in (census, extract):
            self.assertNotIn('-ss', argv); self.assertIn('-noautorotate', argv); self.assertEqual(argv[argv.index('-threads') + 1], '1')
            self.assertEqual(argv[argv.index('-i') - 1], 'file,pipe')
        self.assertIn('trim=end_frame=12016,showinfo@census', census)
        self.assertIn('trim=end_frame=12016,showinfo@extract,select=between(n\\,12000\\,12015)', extract)
        probe = vw.probe_arguments('/src', p)
        self.assertEqual(probe[probe.index('-read_intervals') + 1], '%+#12080')


if __name__ == '__main__':
    unittest.main()
