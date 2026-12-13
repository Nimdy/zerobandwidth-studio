"""Fixed numerical/clock/refusal controls, without a decoder or native service."""
import copy
from fractions import Fraction
import hashlib
import json
import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import video_navigation as v
from protocol import parameters, resources, Refusal


def probe(pts=(2000, 2040, 2120), *, display=False, time_base=None, dts=None, width=32, height=16):
    tb = time_base or ('1/25' if display else '1/1000')
    frames = []
    for i, stamp in enumerate(pts):
        row = {'media_type': 'video', 'stream_index': 0, 'key_frame': int(i == 0), 'pts': stamp,
            'best_effort_timestamp': stamp, 'pkt_dts': stamp if dts is None else dts[i],
            'pix_fmt': 'yuv420p', 'width': width, 'height': height, 'pict_type': 'I' if i == 0 else 'B' if i == 1 else 'P'}
        if stamp is None:
            row.pop('pts')
        frames.append(row)
    value = {'streams': [{'index': 0, 'codec_type': 'video', 'codec_name': 'h264' if display else 'ffv1',
        'pix_fmt': 'yuv420p', 'width': width, 'height': height, 'time_base': tb,
        'r_frame_rate': '25/1', 'avg_frame_rate': '25/1', 'start_pts': pts[0],
        'duration_ts': 999999, 'nb_frames': '999999'}], 'frames': frames,
        'format': {'format_name': 'mov,mp4,m4a,3gp,3g2,mj2' if display else 'matroska,webm'}}
    return json.dumps(value, separators=(',', ':')).encode()


def config(source, display, encoder=b''):
    return {'schema': v.INPUT_SCHEMA,
        'input': {'evidenceId': '00000000-0000-4000-8000-000000000001', 'sha256': 'a' * 64, 'byteLength': 100},
        'policy': {'version': v.METHOD, 'streamIndex': 0}, 'decoder': dict(v.DECODER), 'methodSourceSha256': 'b' * 64,
        'retained': {k: v.record(v.NAMES[k], raw) for k, raw in (('sourceProbe', source), ('encoderLog', encoder), ('displayProbe', display))},
        'display': {'basename': v.NAMES['display'], 'sha256': 'c' * 64, 'byteLength': 1024}}


class VideoNavigationTests(unittest.TestCase):
    def report(self, source=None, display=None):
        source = source or probe()
        display = display or probe((0, 1, 3), display=True)
        c = config(source, display)
        return v.build_report(c, source, b'', display, c['display'])

    def test_vfr_exact_relative_clocks_and_provisional_ordinals(self):
        report, source_bytes, display_bytes = self.report()
        source, display = json.loads(source_bytes), json.loads(display_bytes)
        self.assertEqual([r['relativeTime'] for r in source['frames']], [
            {'numerator': '0', 'denominator': '1'}, {'numerator': '1', 'denominator': '25'}, {'numerator': '3', 'denominator': '25'}])
        self.assertEqual(source['frames'][0]['presentationTime'], {'numerator': '2', 'denominator': '1'})
        self.assertEqual(source['frames'][-1]['relativeTime'], display['frames'][-1]['relativeTime'])
        self.assertEqual(report['clockMapping']['status'], 'EXACT_RELATIVE_CLOCK_ONLY')
        self.assertEqual(report['clockMapping']['nativeFrameIdentity'], 'UNVERIFIED_PROVISIONAL_INDEX_ONLY')
        self.assertEqual(report['clockMapping']['htmlCurrentTime'], 'DISPLAY_ONLY')
        self.assertEqual(report['indexes']['source'], v.record('source-index.json', source_bytes))
        self.assertTrue(source_bytes.endswith(b'\n'))
        self.assertEqual(report['coverage']['nativeMeasurements'], 'NONE')
        self.assertTrue(all(x == 'UNKNOWN' for x in report['inferences'].values()))

    def test_cfr_zero_origin_and_nonzero_negative_source_origins(self):
        for origin in (0, 1000, -1000):
            source = probe(tuple(origin + 40 * i for i in range(3)))
            report, _, _ = self.report(source, probe((0, 1, 2), display=True))
            self.assertEqual(report['clockMapping']['sourceOriginPts'], str(origin))

    def test_source_bframe_dts_and_best_effort_are_not_primary_clock(self):
        raw = probe(dts=(-100, 3000, None))
        value = json.loads(raw)
        value['frames'][1]['best_effort_timestamp'] = 9000
        index = v.build_index(json.dumps(value).encode(), 'source', 0)
        self.assertEqual(index['frames'][1]['pictureType'], 'B')
        self.assertEqual(index['frames'][1]['rawPts'], '2040')
        self.assertEqual(index['frames'][1]['pktDts'], '3000')
        self.assertEqual(index['frames'][1]['bestEffortTimestamp'], '9000')

    def test_missing_repeated_decreasing_primary_timestamps_refuse(self):
        for pts in ((0, None, 80), (0, 0, 80), (40, 0, 80), (-9223372036854775808, 0, 80)):
            with self.subTest(pts=pts), self.assertRaises(v.NavigationError) as error:
                v.build_index(probe(pts), 'source', 0)
            self.assertEqual(error.exception.code, 'navigation-clock-unavailable')

    def test_reserved_optional_timestamp_is_unavailable_not_a_huge_clock(self):
        index = v.build_index(probe(dts=(-9223372036854775808, None, 300)), 'source', 0)
        self.assertIsNone(index['frames'][0]['pktDts'])

    def test_nominal_fps_and_duration_do_not_repair_changed_clock(self):
        source, display = probe(), probe((0, 1, 2), display=True)
        with self.assertRaises(v.NavigationError) as error:
            self.report(source, display)
        self.assertEqual(error.exception.code, 'navigation-clock-mismatch')

    def test_count_change_refuses_instead_of_partial_mapping(self):
        with self.assertRaises(v.NavigationError) as error:
            self.report(probe(), probe((0, 1), display=True))
        self.assertEqual(error.exception.code, 'navigation-clock-mismatch')

    def test_nonzero_display_origin_refuses(self):
        with self.assertRaises(v.NavigationError) as error:
            self.report(probe(), probe((1, 2, 4), display=True))
        self.assertEqual(error.exception.code, 'navigation-clock-mismatch')

    def test_unrepresentable_timebase_refuses_no_clock_rounding(self):
        with self.assertRaises(v.NavigationError) as error:
            v.build_index(probe(time_base='1/2147483648'), 'source', 0)
        self.assertEqual(error.exception.code, 'navigation-clock-unrepresentable')

    def test_span_bound_is_observed_last_minus_first_not_duration_declaration(self):
        allowed = v.build_index(probe((1000, 601000)), 'source', 0)
        self.assertEqual(allowed['observedPtsSpan'], {'numerator': '600', 'denominator': '1'})
        with self.assertRaises(v.NavigationError) as error:
            v.build_index(probe((1000, 601001)), 'source', 0)
        self.assertEqual(error.exception.code, 'navigation-span-limit')
        self.assertEqual(allowed['encoding']['durationTs'], '999999')

    def test_frame_geometry_stream_and_partial_json_refusals(self):
        raw = probe()
        for mutate in (lambda x: x['frames'][1].update(width=16), lambda x: x['frames'][1].update(stream_index=1),
                       lambda x: x['streams'].append(copy.deepcopy(x['streams'][0]))):
            value = json.loads(raw)
            mutate(value)
            with self.assertRaises(v.NavigationError):
                v.build_index(json.dumps(value).encode(), 'source', 0)
        with self.assertRaises(ValueError):
            v.build_index(raw[:-2], 'source', 0)

    def test_frame_and_json_byte_caps_are_independent(self):
        with self.assertRaises(v.NavigationError):
            v.json_value(b' ' * (v.LIMITS['maxProbeBytes'] + 1))
        value = json.loads(probe((0,)))
        value['frames'] = [dict(value['frames'][0], pts=i) for i in range(16385)]
        with self.assertRaises(v.NavigationError) as error:
            v.build_index(json.dumps(value).encode(), 'source', 0)
        self.assertEqual(error.exception.code, 'navigation-frame-limit')

    def test_display_even_floor_fit_no_upscale(self):
        self.assertEqual(v.display_dimensions(1920, 1080), (640, 360))
        self.assertEqual(v.display_dimensions(32, 16), (32, 16))
        self.assertEqual(v.display_dimensions(641, 361), (638, 360))
        with self.assertRaises(v.NavigationError):
            v.display_dimensions(16, 4096)

    def test_recipes_have_natural_eof_no_rate_seek_or_clip_and_no_host_properties(self):
        argv = v.probe_arguments('{source}', 0)
        for forbidden in ('-read_intervals', '-ss', '-t', '-frames:v', '-r'):
            self.assertNotIn(forbidden, argv)
        entries = argv[argv.index('-show_entries') + 1]
        self.assertNotIn('filename', entries)
        self.assertNotIn('creation_time', entries)
        index = v.build_index(probe(), 'source', 0)
        args = v.display_arguments('{source}', '{outputs}/navigation-display.mp4', {'version': v.METHOD, 'streamIndex': 0}, index)
        self.assertIn('setpts=PTS-STARTPTS,scale=32:16:flags=bilinear,setsar=1', args)
        self.assertEqual(args[args.index('-fps_mode') + 1], 'passthrough')
        self.assertEqual(args[args.index('-enc_time_base') + 1], '1/1000')
        self.assertEqual(args[args.index('-video_track_timescale') + 1], '1000')
        self.assertEqual(args[args.index('-c:v') + 1], 'libx264')
        self.assertNotIn('-r', args)
        self.assertNotIn('-movflags', args)  # faststart would read write-only output.
        self.assertIn('-noautorotate', args)

    def test_retained_probe_display_source_and_closed_config_substitution_refuse(self):
        source, display = probe(), probe((0, 1, 3), display=True)
        original = config(source, display)
        for mutate in (lambda c: c['retained']['sourceProbe'].update(sha256='f'*64),
                       lambda c: c['decoder'].update(ffmpegSha256='f'*64),
                       lambda c: c.update(extra='not permitted'), lambda c: c['input'].update(byteLength=134217729)):
            c = copy.deepcopy(original)
            mutate(c)
            with self.assertRaises(v.NavigationError):
                v.build_report(c, source, b'', display, original['display'])

    def test_protocol_is_closed_cpu_only_and_old_f7_bounds_unchanged(self):
        self.assertEqual(parameters('video-navigation', {'version': v.METHOD, 'streamIndex': 0}), {'version': v.METHOD, 'streamIndex': 0})
        for policy in ({'version': v.METHOD, 'streamIndex': 0, 'timeout': 300}, {'version': 'video-inspection/v1', 'streamIndex': 0}):
            with self.assertRaises(Refusal):
                parameters('video-navigation', policy)
        self.assertEqual(resources('video-navigation'), {'ramBytes': 2147483648, 'scratchBytes': 268435456, 'threads': 1, 'timeoutSeconds': 120, 'gpu': False})
        with self.assertRaises(Refusal):
            parameters('video-inspection', {'version': 'video-inspection/v1', 'streamIndex': 0, 'startOrdinal': 8191, 'frameCount': 2})


if __name__ == '__main__':
    unittest.main()
