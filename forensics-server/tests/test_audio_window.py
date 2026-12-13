"""F10.2 exact late audio windows: the census/extraction join, its refusals and the exact measurements, on synthetic
observations of a known control (audio_window_synthetic.py). Real decodes are qualified separately on the DGX."""
import json
import struct
import sys
import unittest
from fractions import Fraction
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import audio_window_synthetic as syn  # noqa: E402
aw = syn.aw


def policy(start, count):
    return {'version': aw.METHOD, 'streamIndex': 0, 'startSample': start, 'sampleCount': count}


def build(p, o=None, **options):
    o = o or syn.observations(p, **options)
    return aw.build_report(syn.config(p), o['header'], o['census'], o['hash'], o['extract'], o['covering'])


class AudioWindowTest(unittest.TestCase):
    def assertRefused(self, code, call, message=None):
        with self.assertRaises(aw.AudioWindowError) as caught:
            call()
        self.assertEqual(caught.exception.code, code)
        if message:
            self.assertIn(message, str(caught.exception))

    def test_late_windows_equal_the_known_control_at_exact_ordinals(self):
        rate, total = 8000, 8000 * 75 + 333
        for start, count in ((8000 * 61 + 13, 4097), (8000 * 70, 1024), (total - 2, 2), (1024 * 500, 1024 * 3), (8000 * 64 + 1000, 7)):
            p = policy(start, count); report, selected, wav = build(p)
            self.assertEqual(selected, syn.pcm(start, count, 2, 16), (start, count))
            c = report['coverage']
            self.assertEqual((c['actualStartSample'], c['actualSampleCount'], c['requestedStartSample'], c['requestedSampleCount']), (start, count, start, count))
            self.assertEqual(c['coveringFirstSample'], c['coveringFirstFrame'] * 1024)
            self.assertEqual(c['offsetInCovering'], start - c['coveringFirstSample'])
            self.assertEqual(report['census']['decodedSampleFrames'], total)
            self.assertEqual(sum(part['sampleCount'] for part in report['selectionMap']), count)
            self.assertEqual(wav[80:], selected); self.assertEqual(wav[:4], b'RIFF')
            self.assertEqual(report['timing']['occupiedStartSeconds'], {'numerator': str(Fraction(start, rate).numerator), 'denominator': str(Fraction(start, rate).denominator)})

    def test_depths_and_channel_counts(self):
        for bits, channels in ((24, 1), (32, 2), (16, 3)):
            p = policy(8000 * 62, 3000); report, selected, _ = build(p, bits=bits, channels=channels)
            self.assertEqual(selected, syn.pcm(8000 * 62, 3000, channels, bits))
            self.assertEqual((report['native']['scalarBits'], report['native']['channelCount']), (16 if bits == 16 else 32, channels))
            self.assertEqual(report['native']['sourcePcmCodec'], syn.FORMATS[bits][0])

    def test_measurements_recompute_exactly(self):
        p = policy(8000 * 66 + 5, 5000); report, selected, _ = build(p)
        values = struct.unpack('<%dh' % (5000 * 2), selected)
        for channel in (0, 1):
            q = values[channel::2]; m = report['channels'][channel]; d = 32768
            self.assertEqual((m['minimumQ'], m['maximumQ'], m['sumQ'], m['sumSquaresQ']), (str(min(q)), str(max(q)), str(sum(q)), str(sum(v * v for v in q))))
            self.assertEqual(m['zeroCount'], q.count(0))
            self.assertEqual(Fraction(int(m['meanSquareExact']['numerator']), int(m['meanSquareExact']['denominator'])), Fraction(sum(v * v for v in q), 5000 * d * d))
            step = max(abs(b - a) for a, b in zip(q, q[1:]))
            self.assertEqual(m['maximumStep']['maximumQ'], str(step))
            self.assertTrue(all(abs(q[x['toSampleOrdinal'] - p['startSample']] - q[x['fromSampleOrdinal'] - p['startSample']]) == step for x in m['maximumStep']['firstLocations']))

    def test_unsupported_codecs_and_containers_are_refused_with_their_reason(self):
        p = policy(8000 * 61, 1024)
        for codec, container in (('flac', 'flac'), ('mp3', 'mp3'), ('pcm_f32le', 'wav'), ('opus', 'ogg'), ('pcm_s16le', 'mov,mp4,m4a,3gp,3g2,mj2')):
            raw = json.loads(syn.header())
            raw['streams'][0]['codec_name'] = codec; raw['format']['format_name'] = container
            self.assertRefused('audio-window-unsupported-codec', lambda: aw.header_plan(raw, p), 'decoder delay, priming or padding are not established')
        self.assertRefused('unsupported-audio-stream', lambda: aw.header_plan(json.loads(syn.header()), {**p, 'streamIndex': 1}))

    def test_window_past_the_decoded_stream_is_refused(self):
        total = 8000 * 75 + 333
        self.assertRefused('audio-window-incomplete-coverage', lambda: build(policy(total - 1, 2)), 'decodes to %d sample frames' % total)

    def test_tampered_covering_frames_or_extraction_are_refused(self):
        p = policy(8000 * 61 + 13, 4097); o = syn.observations(p)
        flipped = bytearray(o['covering']); flipped[len(flipped) // 2] ^= 1
        self.assertRefused('audio-window-native-identity', lambda: build(p, {**o, 'covering': bytes(flipped)}), 'checksum')
        self.assertRefused('audio-window-native-identity', lambda: build(p, {**o, 'covering': o['covering'][:-4]}))
        shifted = syn.observations(policy(8000 * 61 + 13 + 1024, 4097))
        self.assertRefused('audio-window-native-identity', lambda: build(p, {**o, 'extract': shifted['extract']}), 'not census frames')
        census = o['census'].decode().replace('n:5 ', 'n:6 ', 1).encode()
        self.assertRefused('audio-window-native-identity', lambda: build(p, {**o, 'census': census}), 'not consecutive')
        twice = o['census'] + o['census'].splitlines(True)[0]
        self.assertRefused('audio-window-native-identity', lambda: build(p, {**o, 'census': twice}), 'buffer source')
        self.assertRefused('audio-window-native-identity', lambda: build(p, {**o, 'hash': b'SHA256=zz\n'}))

    def test_policy_bounds_and_owned_source_pin(self):
        for bad in ({**policy(0, 1)}, {**policy(0, 262145)}, {**policy(0, 2), 'version': 'audio-inspection/v1'}, {**policy(-1, 2)}, {**policy(0, 2), 'videoStreamIndex': None},
                    policy(aw.LIMITS['maxDecodedSampleFrames'] - 1, 2)):
            self.assertRaises(aw.AudioWindowError, aw.validate_policy, bad)
        self.assertEqual(aw.validate_policy(policy(10 ** 8, 262144))['startSample'], 10 ** 8)
        template = {'executable': {'path': '/usr/bin/python3', 'sha256': 'b' * 64, 'byteLength': 1}, 'readFiles': [], 'readDirs': []}
        self.assertEqual(aw.derive_tool(template, aw.source_record())['versionOutput'], aw.VERSION_OUTPUT)
        self.assertRaises(aw.AudioWindowError, aw.derive_tool, template, {**aw.source_record(), 'sha256': 'c' * 64})

    def test_census_never_retains_samples_and_report_is_closed(self):
        p = policy(8000 * 61, 1024); report, _, _ = build(p)
        self.assertEqual(set(report), {'schema', 'method', 'methodSourceSha256', 'applicability', 'scientificStatus', 'input', 'policy', 'decoder', 'declarations', 'native',
                                       'strategy', 'census', 'coverage', 'frames', 'selectionMap', 'channels', 'timing', 'retained', 'preview', 'inferences', 'limits', 'limitations'})
        self.assertEqual(report['strategy']['seek'], 'none'); self.assertTrue(all(v == 'UNKNOWN' for v in report['inferences'].values()))
        self.assertLessEqual(report['retained']['coveringRaw']['byteLength'], (1024 * 2) * 2 * 2)
        self.assertNotIn('prefixRaw', report['retained'])


if __name__ == '__main__':
    unittest.main()
