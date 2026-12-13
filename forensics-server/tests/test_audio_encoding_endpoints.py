"""One controlled PCM24 endpoint regression plus bounded failure/preservation.

Constructed scalar/log controls are not native decoder execution evidence. The
unchanged F10.1 builder provides its actual component bytes for composition.
"""
import copy
import hashlib
import json
from pathlib import Path
import struct
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import audio_encoding_endpoints as e
import audio_inspection as a
from test_audio_inspection import fixture


def material(bits=24, floating=False, raw_bits='default', sample_override=None):
    codes=[[-8388608,0],[-8388607,8388607],[0,8388606],[8388606,-8388608],[8388607,8388607],[-8388608,0],[0,0]]
    if floating:samples=[[-1.0,0.0],[0.0,1.0],[1.0,0.5],[-0.5,-1.0],[0.0,0.0],[0.25,0.5],[0.0,0.0]];fmt='flt'
    else:
        shift=8 if bits==24 else 0;maximum=2**(bits-1)-1;minimum=-2**(bits-1)
        codes=codes if bits==24 else [[minimum,0],[minimum+1,maximum],[0,maximum-1],[maximum-1,minimum],[maximum,maximum],[minimum,0],[0,0]]
        samples=[[q<<shift for q in row]for row in codes];fmt='s16'if bits==16 else's32'
    if sample_override is not None:samples=sample_override
    args=list(fixture(samples=samples,fmt=fmt,counts=(3,4)))
    args[0]['methodSourceSha256']=e.PARENT_SOURCE_SHA256
    header=json.loads(args[2]);stream=header['streams'][0]
    stream['codec_name']='pcm_f32le'if floating else'pcm_s%dle'%bits
    stream['bits_per_sample']=32 if floating else bits
    if raw_bits=='default':stream['bits_per_raw_sample']=str(32 if floating else bits)
    elif raw_bits is not None:stream['bits_per_raw_sample']=raw_bits
    args[2]=json.dumps(header,separators=(',',':')).encode()
    parent,selected,wav=a.build_report(*args)
    parent_raw=a.encoded(parent);return dict(parent=parent,parent_raw=parent_raw,header=header,header_raw=args[2],selected=selected,wav=wav,codes=codes,args=args)

class EncodedEndpoints(unittest.TestCase):
    def test_pcm24_positive_negative_endpoints_neighbors_and_channels_preserve_v1(self):
        f=material();before={key:f[key]for key in ('parent_raw','header_raw','selected','wav')}
        packed24=b''.join(int(q).to_bytes(3,'little',signed=True)for row in f['codes']for q in row)
        expected_native=b''.join(struct.pack('<i',int.from_bytes(packed24[i:i+3],'little',signed=True)<<8)for i in range(0,len(packed24),3))
        self.assertEqual(f['selected'],expected_native)
        r=e.build_report(f['parent_raw'],f['header_raw'],f['selected'])
        self.assertEqual(r['eligibility']['status'],'AVAILABLE');self.assertEqual(r['alignment'],dict(status='ALIGNED',requiredZeroLowBits=8,inspectedScalarCount=14,misalignedScalarCount=0))
        self.assertEqual(r['encodedDomain'],dict(encodedBits=24,carrierBits=32,leastSignificantZeroBits=8,encodedMinimumCode='-8388608',encodedMaximumCode='8388607',carrierMinimumQ='-2147483648',carrierMaximumQ='2147483392'))
        self.assertEqual([(c['negativeEncodedEndpointCount'],c['positiveEncodedEndpointCount'])for c in r['channels']],[(2,1),(1,2)])
        self.assertEqual([(c['nativeCarrierMinimumCodeCount'],c['nativeCarrierMaximumCodeCount'])for c in r['channels']],[(2,0),(1,0)])
        self.assertEqual([c['digitalLimits']['integerMaximumCodeCount']for c in f['parent']['channels']],[0,0])
        self.assertEqual(r['retained']['selectedRaw']['sha256'],hashlib.sha256(expected_native).hexdigest())
        self.assertEqual(r['parentComponent']['report']['sha256'],hashlib.sha256(f['parent_raw']).hexdigest());self.assertTrue(all(v=='UNKNOWN'for v in r['inferences'].values()))
        self.assertEqual(before,{key:f[key]for key in before});self.assertEqual(hashlib.sha256(Path(a.__file__).read_bytes()).hexdigest(),e.PARENT_SOURCE_SHA256)
    def test_pcm16_and_pcm32_domains_have_no_padding_and_distinct_carrier_facts(self):
        for bits in (16,32):
            f=material(bits);r=e.build_report(f['parent_raw'],f['header_raw'],f['selected'])
            self.assertEqual(r['eligibility']['status'],'AVAILABLE');self.assertEqual(r['encodedDomain']['encodedBits'],bits);self.assertEqual(r['alignment']['requiredZeroLowBits'],0)
            self.assertTrue(all(c['positiveEncodedEndpointCount']==c['nativeCarrierMaximumCodeCount']and c['negativeEncodedEndpointCount']==c['nativeCarrierMinimumCodeCount']for c in r['channels']))
    def test_nonzero_low_bits_yield_unavailable_not_rounding_or_false_positive(self):
        values=[[-2147483648,0],[-2147483392,2147483392],[0,2147483136],[2147483136,-2147483648],[2147483393,2147483392],[-2147483648,0],[0,0]]
        f=material(sample_override=values);r=e.build_report(f['parent_raw'],f['header_raw'],f['selected'])
        self.assertEqual(r['eligibility']['status'],'UNAVAILABLE');self.assertEqual(r['alignment']['status'],'NOT_ALIGNED');self.assertEqual(r['alignment']['misalignedScalarCount'],1)
        self.assertTrue(all(c['positiveEncodedEndpointCount']is None and c['negativeEncodedEndpointCount']is None for c in r['channels']))
        self.assertEqual(r['channels'][0]['nativeCarrierMinimumCodeCount'],2)
    def test_missing_conflicting_or_unsupported_depth_and_codec_are_explicit_unavailable(self):
        for bits,raw in ((24,None),(24,'16'),(24,'0'),(24,'n/a'),(16,'24'),(32,'24')):
            f=material(bits,raw_bits=raw);r=e.build_report(f['parent_raw'],f['header_raw'],f['selected']);self.assertEqual(r['eligibility']['status'],'UNAVAILABLE')
        f=material();f['header']['streams'][0]['codec_name']='flac';f['header_raw']=json.dumps(f['header']).encode();f['parent']['declarations']['audio']['codecName']='flac';f['parent']['retained']['header']=e.record(e.NAMES['header'],f['header_raw']);f['parent_raw']=a.encoded(f['parent'])
        r=e.build_report(f['parent_raw'],f['header_raw'],f['selected']);self.assertIsNone(r['encodedDomain']);self.assertTrue(all(c['positiveEncodedEndpointCount']is None for c in r['channels']))
    def test_float_is_unavailable_and_not_reinterpreted_as_integer_codes(self):
        f=material(floating=True);r=e.build_report(f['parent_raw'],f['header_raw'],f['selected'])
        self.assertEqual(r['eligibility']['status'],'UNAVAILABLE');self.assertIsNone(r['encodedDomain']);self.assertEqual(r['alignment']['status'],'UNAVAILABLE')
        self.assertTrue(all(c['nativeCarrierMaximumCodeCount']is None and c['positiveEncodedEndpointCount']is None for c in r['channels']))
    def test_parent_header_selected_source_and_carrier_substitutions_refuse(self):
        for mutate in (lambda f:f['parent'].__setitem__('methodSourceSha256','f'*64),lambda f:f['parent']['retained']['selectedRaw'].__setitem__('sha256','f'*64),lambda f:f['parent']['declarations']['audio'].__setitem__('bitsPerRawSample','16'),lambda f:f['parent']['channels'][0]['digitalLimits'].__setitem__('integerMinimumCodeCount',0),lambda f:f['parent']['coverage'].__setitem__('actualStartSample',1)):
            f=material();mutate(f);f['parent_raw']=a.encoded(f['parent'])
            with self.assertRaises(e.EndpointError):e.build_report(f['parent_raw'],f['header_raw'],f['selected'])
        f=material()
        with self.assertRaises(e.EndpointError):e.build_report(f['parent_raw'],f['header_raw']+b' ',f['selected'])
        with self.assertRaises(e.EndpointError):e.build_report(f['parent_raw'],f['header_raw'],f['selected'][:-1])
    def test_source_tool_and_exact_cli_recipe_are_closed(self):
        source=e.source_record();template=dict(executable=dict(path='/approved/python3',sha256=e.PYTHON_SHA256),readDirs=['/approved/stdlib'],readFiles=[dict(path='/old/script',sha256='a'*64)],script=dict(path='/old/script',sha256='a'*64))
        tool=e.derive_tool(template,source);self.assertEqual(tool['readDirs'],template['readDirs']);self.assertEqual(tool['readFiles'],[]);self.assertEqual(tool['script'],source);self.assertEqual(tool['versionOutput'],e.VERSION_OUTPUT)
        self.assertEqual(e.command_arguments('{source}','{source:0}','{source:1}'),['{source}','{source:0}','{source:1}'])
        with self.assertRaises(e.EndpointError):e.derive_tool(template,{**source,'sha256':'f'*64})
        with self.assertRaises(e.EndpointError):e.derive_tool({**template,'executable':dict(path='/unapproved',sha256='f'*64)},source)
    def test_bounded_reader_refuses_symlinks_hardlinks_and_oversize(self):
        with tempfile.TemporaryDirectory()as directory:
            root=Path(directory);leaf=root/'leaf';leaf.write_bytes(b'1234');link=root/'link';link.symlink_to(leaf)
            self.assertEqual(e.read_unchanged(leaf,4,lambda:None),b'1234')
            with self.assertRaises((e.EndpointError,OSError)):e.read_unchanged(link,4,lambda:None)
            with self.assertRaises(e.EndpointError):e.read_unchanged(leaf,3,lambda:None)
            (root/'hard').hardlink_to(leaf)
            with self.assertRaises(e.EndpointError):e.read_unchanged(leaf,4,lambda:None)
    def test_cancellation_check_and_duplicate_json_refuse(self):
        f=material()
        def stop():raise e.EndpointError('cancelled','bounded control cancellation')
        with self.assertRaisesRegex(e.EndpointError,'cancellation'):e.build_report(f['parent_raw'],f['header_raw'],f['selected'],stop)
        with self.assertRaises(e.EndpointError):e.json_value(b'{"a":1,"a":2}',100)

if __name__=='__main__':unittest.main(verbosity=2)
