"""Independent mathematical controls and closed native-byte boundary cases."""
import copy
import hashlib
import json
from pathlib import Path
import sys
import unittest
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import pixel_domain as p
import protocol

UUID='00000000-0000-4000-8000-000000000001'
SHA='a'*64

def metadata(raw,fmt='gray',w=16,h=16):
 bits=p.FORMATS[fmt][0]
 return {'schema':p.INPUT_SCHEMA,'input':{'evidenceId':UUID,'sha256':SHA,'byteLength':100},
  'sourceEncoding':{'formatName':'image2','codecName':'raw-test-control','codecLongName':None,'pixelFormatDeclaration':fmt,'bitsPerRawSampleDeclaration':str(bits)},
  'nativeFrame':{'sourceEvidenceId':UUID,'streamIndex':0,'decodedOrdinal':0,'pts':'0','timeBaseNumerator':'1','timeBaseDenominator':'25','presentationTime':{'numerator':'0','denominator':'25'},'nativePixelFormat':fmt,'bitDepth':bits,'width':w,'height':h,
   'streamColorDeclarations':{k:None for k in p.COLOR_KEYS},'orientation':{'autoRotation':False,'streamSideDataDeclarations':[],'perFrameOrientation':'unmeasured'},'decoderBuild':'b'*64,'conversionPath':['software decode','native '+fmt+' raw planes; no autorotation/no resize'],'outputSha256':hashlib.sha256(raw).hexdigest(),'rawByteLength':len(raw),'basename':'frame-000.raw'}}

class PixelDomain(unittest.TestCase):
 def test_checkerboard_has_closed_form_energy_and_finite_border_acf(self):
  w,h=20,18;raw=bytes(255*((x+y)%2) for y in range(h) for x in range(w));m=p.measurements(raw,w,h)
  self.assertEqual(m['summary'],{'minimum':0,'maximum':255,'mean':127.5,'variance':16256.25})
  for axis,pairs in [('horizontal',h*(w-1)),('vertical',(h-1)*w)]:
   self.assertEqual(m['energy'][axis],{'pairCount':pairs,'sumSquaredDifference':str(pairs*65025),'meanSquaredDifference':65025.0,'normalizedMeanSquaredDifference':1.0})
  for row in m['autocorrelation']['lags']:
   k=row['lag'];self.assertAlmostEqual(row['horizontal']['value'],(-1)**k*(w-k)/w,places=15);self.assertAlmostEqual(row['vertical']['value'],(-1)**k*(h-k)/h,places=15)
 def test_horizontal_ramp_has_analytical_variance_energy_and_acf(self):
  w,h=16,32;raw=bytes(x for _ in range(h) for x in range(w));m=p.measurements(raw,w,h)
  self.assertEqual(m['summary']['mean'],(w-1)/2);self.assertEqual(m['summary']['variance'],(w*w-1)/12)
  self.assertEqual(m['energy']['horizontal']['normalizedMeanSquaredDifference'],1/65025);self.assertEqual(m['energy']['vertical']['normalizedMeanSquaredDifference'],0)
  for row in m['autocorrelation']['lags']:
   k=row['lag'];expected=(w-k)*((w-k)**2-1-3*k*k)/(w*(w*w-1))
   self.assertAlmostEqual(row['horizontal']['value'],expected,places=15);self.assertEqual(row['vertical']['value'],(h-k)/h)
  self.assertNotEqual(m['autocorrelation']['lags'][0]['horizontal']['value'],1,'Full-plane finite-border normalization is not overlap Pearson correlation')
 def test_constant_plane_abstains_only_acf_without_zero_filling_unknowns(self):
  m=p.measurements(bytes([117])*256,16,16)
  self.assertEqual(m['summary'],{'minimum':117,'maximum':117,'mean':117.0,'variance':0.0})
  self.assertTrue(all(v['normalizedMeanSquaredDifference']==0 for v in m['energy'].values()))
  self.assertEqual(m['autocorrelation']['status'],'NOT_APPLICABLE');self.assertEqual(m['autocorrelation']['reason'],p.CONSTANT_REASON)
  self.assertTrue(all(row[axis]['value'] is None for row in m['autocorrelation']['lags'] for axis in ('horizontal','vertical')))
 def test_horizontal_stripes_preserve_direction_and_never_wrap_rows(self):
  w,h=16,16;m=p.measurements(bytes(255*(y%2) for y in range(h) for _ in range(w)),w,h)
  self.assertEqual(m['energy']['horizontal']['normalizedMeanSquaredDifference'],0);self.assertEqual(m['energy']['vertical']['normalizedMeanSquaredDifference'],1)
  for row in m['autocorrelation']['lags']:
   k=row['lag'];self.assertEqual(row['horizontal']['value'],(w-k)/w);self.assertEqual(row['vertical']['value'],(-1)**k*(h-k)/h)
 def test_one_pixel_perturbation_has_exact_four_interior_difference_pairs(self):
  w,h=16,16;data=bytearray(w*h);data[8*w+8]=1;m=p.measurements(bytes(data),w,h)
  self.assertEqual(m['energy']['horizontal']['sumSquaredDifference'],'2');self.assertEqual(m['energy']['vertical']['sumSquaredDifference'],'2')
  self.assertGreater(m['summary']['variance'],0);self.assertEqual(m['autocorrelation']['status'],'MEASUREMENT','No fitted low-variance exclusion')
 def test_gray_y_and_red_extraction_have_exact_byte_identity(self):
  w,h=17,19;plane=bytes((i*7)%256 for i in range(w*h))
  for fmt in p.SUPPORTED:
   if fmt in ('rgb24','rgba'):
    channels=3 if fmt=='rgb24' else 4;data=bytes(v for red in plane for v in ([red,33,240] if channels==3 else [red,33,240,0]));component='red'
   else:data=plane+bytes([254])*(p.native_size(fmt,w,h)-w*h);component='Y' if fmt.startswith('yuv') else 'gray'
   actual,selected=p.extract_plane(data,fmt,w,h);self.assertEqual(actual,plane);self.assertEqual(selected,component)
   report=p.build_report(metadata(data,fmt,w,h),data,SHA);self.assertEqual(report['analysisPlane']['sha256'],hashlib.sha256(plane).hexdigest());self.assertEqual(report['nativeFrame']['outputSha256'],hashlib.sha256(data).hexdigest())
 def test_non8bit_layouts_retain_native_identity_and_are_not_applicable(self):
  for fmt,row in p.FORMATS.items():
   if row[0]==8:continue
   data=bytes(p.native_size(fmt,16,16));meta=metadata(data,fmt);report=p.build_report(meta,data,SHA)
   self.assertEqual(report['applicability'],'NOT_APPLICABLE');self.assertIsNone(report['analysisPlane']);self.assertIsNone(report['metrics']);self.assertEqual(report['nativeFrame'],meta['nativeFrame']);self.assertIn(str(row[0]),report['reason'])
 def test_exact_native_byte_substitution_fails_closed(self):
  data=bytes(range(256));meta=metadata(data)
  with self.assertRaises(p.PixelError):p.build_report(meta,bytes([1])+data[1:],SHA)
  with self.assertRaises(p.PixelError):p.build_report(meta,data[:-1],SHA)
  self.assertEqual(meta['nativeFrame']['outputSha256'],hashlib.sha256(data).hexdigest())
 def test_native_layout_table_matches_the_existing_decoder(self):
  from analyzers import FORMATS
  self.assertEqual(p.FORMATS,FORMATS)
  for fmt in FORMATS:self.assertEqual(p.native_size(fmt,17,19),__import__('analyzers').native_size(fmt,17,19))
 def test_report_is_byte_deterministic_and_inference_stays_unknown(self):
  raw=bytes(range(256));meta=metadata(raw);first=p.encoded_report(p.build_report(meta,raw,SHA));second=p.encoded_report(p.build_report(copy.deepcopy(meta),raw,SHA));self.assertEqual(first,second)
  report=json.loads(first);self.assertEqual(report['inference'],{'resampling':'UNKNOWN','interpolationKernel':'UNKNOWN','manipulation':'UNKNOWN'});self.assertEqual(report['metrics']['autocorrelation']['normalization'],p.NORMALIZATION)
  self.assertEqual(report['nativeFrame'],meta['nativeFrame']);self.assertEqual(report['analysisPlane']['coordinates'],p.COORDINATES)
 def test_metadata_domain_and_identity_refusals(self):
  original=metadata(bytes(256))
  changes=[lambda m:m.update(extra=True),lambda m:m['input'].update(byteLength=p.MAX_INPUT+1),lambda m:m['nativeFrame'].update(width=15),lambda m:m['nativeFrame'].update(height=4097),lambda m:m['nativeFrame'].update(width=4096,height=2048),lambda m:m['nativeFrame'].update(nativePixelFormat='pal8'),lambda m:m['nativeFrame'].update(rawByteLength=257),lambda m:m['nativeFrame'].update(bitDepth=True),lambda m:m['nativeFrame'].update(decodedOrdinal=256),lambda m:m['nativeFrame'].update(sourceEvidenceId='bad'),lambda m:m['nativeFrame'].update(timeBaseDenominator='0'),lambda m:m['nativeFrame']['orientation'].update(autoRotation=True),lambda m:m['nativeFrame'].update(basename='../original'),lambda m:m['sourceEncoding'].update(unownedField='x')]
  for change in changes:
   value=copy.deepcopy(original);change(value)
   with self.assertRaises(p.PixelError):p.validate_metadata(value)
 def test_measurement_and_report_budgets_are_not_suppressed(self):
  class Cancelled(Exception):pass
  count=0
  def check():
   nonlocal count;count+=1
   if count==3:raise Cancelled()
  with self.assertRaises(Cancelled):p.measurements(bytes(range(256)),16,16,check)
  with self.assertRaises(p.PixelError):p.measurements(bytes(255),16,16)
  with self.assertRaises(p.PixelError):p.encoded_report({'oversize':'x'*p.MAX_REPORT})
 def test_owned_tool_recipe_reuses_only_the_pinned_stdlib_template(self):
  script=p.source_record();record=lambda path:{'path':path,'sha256':SHA,'byteLength':1}
  template={'executable':record('/usr/bin/python3.12'),'script':record('/old/c2pa.py'),'library':record('/old/libc2pa.so'),'readDirs':['/usr/lib/python3.12'],'readFiles':[record('/old/libc2pa.so'),record('/lib/ld-linux.so')],'directoryFiles':[record('/old/c2pa.py'),record('/usr/lib/python3.12/json/__init__.py')]}
  original=copy.deepcopy(template);tool=p.derive_tool(template,script)
  self.assertEqual(template,original);self.assertEqual(tool['executable'],template['executable']);self.assertEqual(tool['readDirs'],template['readDirs']);self.assertEqual(tool['script'],script);self.assertNotIn('library',tool)
  self.assertEqual([r['path'] for r in tool['readFiles']],['/lib/ld-linux.so']);self.assertEqual([r['path'] for r in tool['directoryFiles']],['/usr/lib/python3.12/json/__init__.py'])
  with self.assertRaises(p.PixelError):p.derive_tool(template,{**script,'sha256':'0'*64})
 def test_closed_policy_input_limit_and_existing_cpu_profile(self):
  policy={'version':p.METHOD,'streamIndex':0,'frameOrdinals':[0]};self.assertEqual(protocol.parameters('pixel-domain',policy),policy)
  for value in [{**policy,'frameOrdinals':[]},{**policy,'frameOrdinals':[0,1]},{**policy,'frameOrdinals':[256]},{**policy,'streamIndex':32},{**policy,'version':'later'},{**policy,'threshold':0.5}]:
   with self.assertRaises(protocol.Refusal):protocol.parameters('pixel-domain',value)
  self.assertEqual(protocol.resources('pixel-domain'),{'ramBytes':2147483648,'scratchBytes':268435456,'threads':1,'timeoutSeconds':120,'gpu':False})
  request={'version':1,'action':'execute','attemptId':UUID,'leaseToken':'0123456789abcdef','specSha256':SHA,'analyzer':{'id':'pixel-domain','version':'1','implementationSha256':SHA,'environmentSha256':SHA},'inputs':[{'evidenceId':UUID,'sha256':SHA,'byteLength':p.MAX_INPUT,'role':'source','ordinal':0}],'parameters':policy,'resources':protocol.resources('pixel-domain')}
  self.assertEqual(protocol.request(request),request);request['inputs'][0]['byteLength']+=1
  with self.assertRaises(protocol.Refusal):protocol.request(request)
 def test_owned_corpus_bytes_construction_truth_and_lineage_are_frozen(self):
  root=Path(__file__).resolve().parents[2]/'tests/fixtures/forensics/pixel-domain';manifest=json.loads((root/'manifest.json').read_text());truth=(root/'DECLARED_EXPECTATIONS.json').read_bytes()
  self.assertEqual(manifest['schema'],'forensics-pixel-corpus/v1');self.assertEqual(manifest['declarationsSha256'],hashlib.sha256(truth).hexdigest());self.assertTrue(json.loads(truth)['declaredBeforeEncoding']);self.assertFalse(manifest['measurementImplementationImported']);self.assertEqual(manifest['GPUJobs'],0)
  self.assertEqual(len(manifest['fixtures']),12)
  for row in manifest['fixtures']:
   raw=(root/row['basename']).read_bytes();self.assertEqual((hashlib.sha256(raw).hexdigest(),len(raw)),(row['sha256'],row['byteLength']))
   parent=manifest['lineage'][row['basename']]['parentBasename']
   if parent:self.assertEqual(manifest['lineage'][row['basename']]['parentSHA256'],hashlib.sha256((root/parent).read_bytes()).hexdigest())

if __name__=='__main__':unittest.main()
