"""Deterministic PCM/RIFF/clock controls; constructed logs are not native proof."""
import copy
from fractions import Fraction
import hashlib
import json
from pathlib import Path
import struct
import sys
import unittest
import zlib

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import audio_navigation as a
from protocol import parameters, resources, Refusal


def chunk(name, data):
    return name + struct.pack('<I', len(data)) + data + (b'\0' if len(data) & 1 else b'')


def wave_file(payload, bits, channels, rate, *, junk=b'oddly', valid_bits=None):
    block = channels * (bits // 8)
    fmt = struct.pack('<HHIIHH', 1, channels, rate, rate * block, block, bits)
    if valid_bits is not None:
        fmt = struct.pack('<HHIIHHHHI', 65534, channels, rate, rate * block, block, bits, 22, valid_bits, 0) + bytes.fromhex('0100000000001000800000aa00389b71')
    body = b'WAVE' + chunk(b'fmt ', fmt) + chunk(b'JUNK', junk) + chunk(b'data', payload)
    return b'RIFF' + struct.pack('<I', len(body)) + body


def png_file():
    def section(kind, payload):
        return struct.pack('>I', len(payload)) + kind + payload + struct.pack('>I', zlib.crc32(kind + payload) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + section(b'IHDR', struct.pack('>IIBBBBB', 1280, 512, 8, 2, 0, 0, 0)) + section(b'IDAT', zlib.compress(b'\0' * (512 * (1280 * 3 + 1)))) + section(b'IEND', b'')


def fixture(samples=None, source_bits=16, counts=(4, 4), pts=None, rate=32000, start=1, selected=6, valid_bits=None):
    if samples is None:
        samples = [[-256, 11], [0, 12], [256, 13], [0, 14], [-128, 15], [0, 16], [128, 17], [0, 18]]
    channels = len(samples[0]); bits = 16 if source_bits == 16 else 32
    fmt = 's16' if bits == 16 else 's32'; packing = 'h' if bits == 16 else 'i'
    payload = b''.join(struct.pack('<' + packing * channels, *row) for row in samples)
    assert sum(counts) == len(samples)
    wave = wave_file(payload, bits, channels, rate, valid_bits=valid_bits)
    png = png_file(); layout = 'mono' if channels == 1 else 'stereo'
    stream = {'index': 0, 'codec_type': 'audio', 'codec_name': 'pcm_s%dle' % source_bits,
        'sample_fmt': fmt, 'sample_rate': str(rate), 'channels': channels, 'channel_layout': layout,
        'bits_per_sample': source_bits, 'bits_per_raw_sample': str(source_bits), 'time_base': '1/%d' % rate}
    stamps = [sum(counts[:i]) for i in range(len(counts))] if pts is None else list(pts)
    frames = []; logs = ['[graph_0_in_0_0 @ 0x1] tb:1/%d samplefmt:%s samplerate:%d chlayout:%s' % (rate, fmt, rate, layout)]
    start_sample = 0
    for i, count in enumerate(counts):
        frames.append({'media_type': 'audio', 'stream_index': 0, 'nb_samples': count, 'pts': stamps[i],
            'best_effort_timestamp': stamps[i], 'pkt_dts': stamps[i], 'sample_fmt': fmt,
            'sample_rate': str(rate), 'channels': channels, 'channel_layout': layout})
        raw = payload[start_sample * channels * (bits // 8):(start_sample + count) * channels * (bits // 8)]
        checksum = zlib.adler32(raw, 0) & 0xffffffff
        for label in ('native', 'packed'):
            logs.append('[ashowinfo@%s @ 0x2] n:%d pts:%s pts_time:0 pos:-1 fmt:%s channels:%d chlayout:%s rate:%d nb_samples:%d checksum:%08X plane_checksums: [ %08X ]' %
                (label, i, 'NOPTS' if stamps[i] is None else stamps[i], fmt, channels, layout, rate, count, checksum, checksum))
        start_sample += count
    probe = json.dumps({'format': {'format_name': 'wav'}, 'streams': [stream], 'frames': frames}, separators=(',', ':')).encode()
    log = '\n'.join(logs).encode()
    config = {'schema': a.INPUT_SCHEMA, 'input': {'evidenceId': '00000000-0000-4000-8000-000000000001', 'sha256': 'a' * 64, 'byteLength': 128},
        'policy': {'version': a.METHOD, 'streamIndex': 0, 'startSample': start, 'sampleCount': selected},
        'decoder': dict(a.DECODER), 'methodSourceSha256': 'b' * 64,
        'retained': {'probe': a.record(a.NAMES['probe'], probe), 'decoderLog': a.record(a.NAMES['decoderLog'], log)},
        'wave': a.record(a.NAMES['wave'], wave), 'spectrogram': a.record(a.NAMES['spectrogram'], png)}
    return config, probe, log, wave, png


class AudioNavigationTests(unittest.TestCase):
    def run_fixture(self, *args, **kwargs):
        return a.build_report(*fixture(*args, **kwargs))

    def test_native16_24_32_channel_stats_and_unassumed_header(self):
        for bits in (16, 24, 32):
            report, selected, index, envelope = self.run_fixture(source_bits=bits)
            self.assertEqual(report['native']['sourceBitsPerSample'], bits)
            self.assertEqual(report['native']['scalarBits'], 16 if bits == 16 else 32)
            self.assertNotEqual(report['artifacts']['wave']['dataOffset'], 80)
            self.assertEqual(report['selectedChannels'][0]['sumQ'], '256')
            self.assertEqual(report['selectedChannels'][0]['sumSquaresQ'], str(256**2 + 128**2 + 128**2))
            self.assertEqual(report['selectedChannels'][0]['zeroCount'], 3)
            self.assertEqual(report['selectedChannels'][1]['sumQ'], str(sum(range(12, 18))))
            descriptor = a.inspect_wave(selected, a.NAMES['selectedWave'])
            self.assertEqual(descriptor['dataOffset'], 68)
            original = fixture(source_bits=bits)[3]; wave = report['artifacts']['wave']
            stride = wave['blockAlign']; start = wave['dataOffset'] + stride
            self.assertEqual(selected[68:], original[start:start + 6 * stride])
            self.assertEqual(report['artifacts']['selectedWave'], descriptor)
            self.assertEqual(report['artifacts']['frameIndex'], a.record(a.NAMES['frameIndex'], index))
            self.assertEqual(report['artifacts']['envelope'], a.record(a.NAMES['envelope'], envelope))
            self.assertTrue(all(value == 'UNKNOWN' for value in report['inferences'].values()))
            self.assertNotIn('digitalLimits', report['selectedChannels'][0])

    def test_exact_whole_envelope_and_selected_coverage_differ(self):
        report, _, index_raw, env_raw = self.run_fixture()
        envelope, index = json.loads(env_raw), json.loads(index_raw)
        self.assertEqual(envelope['binCount'], 8)
        self.assertEqual([(b['startSample'], b['endSampleExclusive']) for b in envelope['bins']], [(i, i + 1) for i in range(8)])
        self.assertEqual(report['wholeChannels'][0]['sumQ'], '0')
        self.assertEqual(report['wholeChannels'][0]['zeroCount'], 4)
        self.assertEqual(report['coverage']['actualStartSample'], 1)
        self.assertEqual(report['coverage']['actualSampleCount'], 6)
        self.assertEqual(report['coverage']['decodedSampleFrames'], 8)
        self.assertEqual(report['coverage']['sourceEndOfStream'], 'OBSERVED_TOOL_COMPLETION')
        self.assertEqual(index['probeTimeBase'], {'numerator': '1', 'denominator': '32000'})
        self.assertIsNone(index['packedFilterTimeBase'])
        self.assertEqual(index['frames'][1]['firstSampleOrdinal'], 4)
        self.assertEqual(report['timing']['selected']['occupiedStartSeconds'], {'numerator': '1', 'denominator': '32000'})

    def test_more_than2048_samples_bins_partition_all_samples_exactly(self):
        samples = [[i - 1500] for i in range(3000)]
        report, _, _, raw = self.run_fixture(samples=samples, counts=(1000, 1000, 1000), selected=8)
        bins = json.loads(raw)['bins']
        self.assertEqual(len(bins), 2048)
        self.assertEqual(bins[0]['startSample'], 0); self.assertEqual(bins[-1]['endSampleExclusive'], 3000)
        self.assertEqual(sum(b['sampleCount'] for b in bins), 3000)
        self.assertTrue(all(a_['endSampleExclusive'] == b['startSample'] for a_, b in zip(bins, bins[1:])))
        self.assertEqual(report['wholeChannels'][0]['sumQ'], str(sum(i - 1500 for i in range(3000))))

    def test_missing_gapped_repeated_pts_are_observations_no_fallback(self):
        for pts, kind in (((None, None), 'UNKNOWN'), ((10, 18), 'GAP'), ((10, 10), 'OVERLAP')):
            report, _, raw, _ = self.run_fixture(pts=pts)
            self.assertEqual(report['timing']['intervalCounts']['probe'][kind], 1)
            self.assertEqual(report['timing']['playback'], 'occupied-sample-time;timestamp-gaps-not-filled')
            if pts[0] is None:
                self.assertIsNone(report['timing']['selected']['probeStart'])
                self.assertIsNone(report['timing']['sourceProbeOrigin'])
        self.assertIsNone(a.tick(-9223372036854775808))

    def test_best_effort_and_dts_remain_distinct_and_do_not_repair_pts(self):
        args = list(fixture(pts=(None, None)))
        probe = json.loads(args[1]); probe['frames'][0].update(best_effort_timestamp=999, pkt_dts=-30)
        args[1] = json.dumps(probe).encode(); args[0]['retained']['probe'] = a.record(a.NAMES['probe'], args[1])
        report, _, raw, _ = a.build_report(*args)
        row = json.loads(raw)['frames'][0]
        self.assertIsNone(row['rawPts']); self.assertEqual(row['bestEffortTimestamp'], '999'); self.assertEqual(row['packetDts'], '-30')
        self.assertIsNone(report['timing']['selected']['probeStart'])

    def test_valid_bits_and_unknown_channel_mask_are_explicit(self):
        report, selected, _, _ = self.run_fixture(source_bits=24, valid_bits=24)
        self.assertEqual(report['artifacts']['wave']['validBits'], 24)
        self.assertEqual(report['artifacts']['selectedWave']['validBits'], 24)
        self.assertEqual(report['artifacts']['selectedWave']['scalarBits'], 32)

    def test_complete_frame_checksum_and_selected_source_identity_refuse_substitution(self):
        for mutate in ('wave', 'log', 'source', 'probe'):
            args = list(fixture())
            if mutate == 'wave':
                raw = bytearray(args[3]); raw[-2] ^= 1; args[3] = bytes(raw); args[0]['wave'] = a.record(a.NAMES['wave'], args[3])
            elif mutate == 'log':
                args[2] = args[2].replace(b'checksum:', b'checksum:FFFFFFFF '); args[0]['retained']['decoderLog'] = a.record(a.NAMES['decoderLog'], args[2])
            elif mutate == 'source':
                args[0]['input']['byteLength'] = a.LIMITS['maxInputBytes'] + 1
            else:
                probe = json.loads(args[1]); probe['frames'][1]['nb_samples'] += 1
                args[1] = json.dumps(probe).encode(); args[0]['retained']['probe'] = a.record(a.NAMES['probe'], args[1])
            with self.subTest(mutate=mutate), self.assertRaises(a.AudioNavigationError):
                a.build_report(*args)

    def test_malformed_duplicate_and_truncated_riff_fail_without_fixed_header_assumption(self):
        valid = fixture()[3]
        duplicate_body = valid[8:] + chunk(b'data', b'\0\0\0\0')
        duplicate = b'RIFF' + struct.pack('<I', len(duplicate_body)) + duplicate_body
        for raw in (valid[:-1], valid + b'trailing', b'RF64' + valid[4:], duplicate):
            with self.assertRaises(a.AudioNavigationError):
                a.inspect_wave(raw, 'control.wav')

    def test_clock_mismatch_and_unsupported_domain_refuse(self):
        for change in ('rate', 'float', 'channels', 'partial', 'clock'):
            args = list(fixture()); probe = json.loads(args[1])
            if change == 'rate':probe['streams'][0]['sample_rate'] = '192001'
            elif change == 'float':probe['streams'][0]['codec_name'] = 'pcm_f32le'
            elif change == 'channels':probe['streams'][0]['channels'] = 3
            elif change == 'partial':probe['frames'].pop()
            else:probe['frames'][1]['pts'] += 1
            args[1] = json.dumps(probe).encode(); args[0]['retained']['probe'] = a.record(a.NAMES['probe'], args[1])
            with self.subTest(change=change), self.assertRaises(a.AudioNavigationError):
                a.build_report(*args)

    def test_source_and_command_contract_has_no_seek_resampling_trim_or_clock_repair(self):
        args = fixture(); policy = args[0]['policy']; plan = a.source_plan(json.loads(args[1]), policy)
        probe = a.probe_arguments('{source}', policy)
        decode = a.decode_arguments('{source}', '{outputs}/audio-navigation.wav', policy, plan)
        for forbidden in ('-ss', '-t', '-read_intervals', '-frames:a', '-ar', '-ac', '-start_at_zero'):
            self.assertNotIn(forbidden, probe + decode)
        self.assertEqual(decode[decode.index('-af') + 1], 'ashowinfo@native,ashowinfo@packed')
        self.assertNotIn('filename', a.PROBE_ENTRIES)
        self.assertEqual(a.spectrogram_arguments('{source}', '{outputs}/audio-spectrogram.png')[a.spectrogram_arguments('{source}', '{outputs}/audio-spectrogram.png').index('-filter_complex') + 1], a.SPECTROGRAM['filter'])
        self.assertEqual(a.SPECTROGRAM['fftLength'], 'UNSPECIFIED_FILTER_IMPLEMENTATION')
        self.assertIn('aresample=osf=fltp:async=0:dither_method=0,showspectrumpic=', a.SPECTROGRAM['filter'])
        self.assertIn('display FFT only', a.SPECTROGRAM['inputConversion'])
        self.assertEqual(a.COMMAND_RECIPE['sampleConversion'], 'native-and-WAVE: none; packed-native-s16-or-s32')

    def test_cpu_resources_closed_policy_and_historical_source_unchanged(self):
        self.assertEqual(parameters('audio-navigation', fixture()[0]['policy']), fixture()[0]['policy'])
        with self.assertRaises(Refusal):
            parameters('audio-navigation', {**fixture()[0]['policy'], 'videoStreamIndex': 1})
        self.assertEqual(resources('audio-navigation'), {'ramBytes': 2147483648, 'scratchBytes': 268435456, 'threads': 1, 'timeoutSeconds': 120, 'gpu': False})
        old = Path(__file__).resolve().parents[1] / 'audio_inspection.py'
        self.assertEqual(hashlib.sha256(old.read_bytes()).hexdigest(), '4c83d2f64538d121fa82d862434d61a15bfb1800b3cd30aa366543ab5825ec56')


if __name__ == '__main__':
    unittest.main()
