"""Owned fixed-corpus truth and hostile syntax boundaries; CPU only.

The corpus declares tables/geometry/lineage before native encoding. Handcrafted
segments below are parser syntax probes, not claims of decoded image validity.
Real pipeline/sandbox execution is separately exercised by native qualification.
"""
import copy
import hashlib
import json
import pathlib
import sys
import tempfile
import unittest
from unittest.mock import patch
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]))
import jpeg_structure as jpeg
import protocol

CORPUS=pathlib.Path(__file__).resolve().parents[2]/'tests/fixtures/forensics/jpeg-structure'
EVIDENCE='11111111-1111-4111-8111-111111111111'
PARSER=jpeg.source_record()['sha256']
def parse(data):return jpeg.parse_jpeg(data,EVIDENCE,PARSER)
def fixture(name):return (CORPUS/name).read_bytes()
def segment(code,payload):return b'\xff'+bytes([code])+(len(payload)+2).to_bytes(2,'big')+payload
def syntax(entropy=b'\x3f',dri=None,table=bytes([1])*64,sof=0xc0):
 dqt=segment(0xdb,b'\x00'+table)
 dht=segment(0xc4,b'\x00'+bytes([1]+[0]*15)+b'\x00'+b'\x10'+bytes([1]+[0]*15)+b'\x00')
 frame=segment(sof,b'\x08\x00\x08\x00\x08\x01\x01\x11\x00')
 scan=segment(0xda,b'\x01\x01\x00\x00'+(b'\x00' if sof==0xc2 else b'\x3f')+b'\x00')
 return b'\xff\xd8'+dqt+frame+dht+(segment(0xdd,dri.to_bytes(2,'big')) if dri is not None else b'')+scan+entropy+b'\xff\xd9'
def entropy_bytes(data,report):return [data[s['entropy']['offset']:s['entropy']['offset']+s['entropy']['byteLength']] for s in report['scans']]

class JpegStructureTests(unittest.TestCase):
 def test_fixture_bytes_and_owned_generation_lineage_are_fixed(self):
  manifest=json.loads((CORPUS/'manifest.json').read_text());truth=json.loads((CORPUS/'DECLARED_EXPECTATIONS.json').read_text())
  self.assertTrue(truth['declaredBeforeEncoding']);self.assertEqual(manifest['GPUJobs'],0)
  for row in manifest['fixtures']:
   raw=fixture(row['basename']);self.assertEqual(len(raw),row['byteLength']);self.assertEqual(hashlib.sha256(raw).hexdigest(),row['sha256'])
  self.assertEqual(fixture('original-q50.jpg'),fixture('identical-copy.jpg'))
 def test_real_baseline_geometry_sampling_and_predeclared_tables(self):
  truth=json.loads((CORPUS/'DECLARED_EXPECTATIONS.json').read_text())
  for name in ('original-q50.jpg','quality90.jpg','reencoded-q90.jpg','resized-32x24-q50.jpg','metadata-comment.jpg','identical-copy.jpg','progressive-q50.jpg'):
   with self.subTest(name=name):
    row=parse(fixture(name));case=truth['cases'][name]
    self.assertEqual((row['frame']['width'],row['frame']['height']),(case['width'],case['height']))
    self.assertEqual(row['frame']['marker'],case['frameMarker']);self.assertEqual(row['frame']['precision'],8)
    self.assertEqual([[x['hSampling'],x['vSampling']] for x in row['frame']['components']],truth['encoding']['componentSamplingFactors'])
    self.assertEqual([x['quantizationTableId'] for x in row['frame']['components']],truth['encoding']['quantizationAssignments'])
    tables={x['id']:x['valuesNaturalOrder'] for x in row['quantizationTables']}
    self.assertEqual([tables[0],tables[1]],truth['tablesNaturalOrder'][case['tables']])
    self.assertTrue(row['parseComplete']);self.assertEqual(row['applicability'],'APPLICABLE');self.assertEqual(row['trailingBytes'],0)
    self.assertEqual(row['input'],{'evidenceId':EVIDENCE,'sha256':hashlib.sha256(fixture(name)).hexdigest(),'byteLength':len(fixture(name))})
    self.assertEqual(row['parserSourceSha256'],PARSER)
 def test_progressive_keeps_multiple_scans_and_effective_table_assignments(self):
  report=parse(fixture('progressive-q50.jpg'));self.assertEqual(report['encoding'],'PROGRESSIVE_DCT');self.assertGreater(len(report['scans']),1)
  for scan in report['scans']:
   for component in scan['components']:
    self.assertEqual(report['quantizationTables'][component['quantizationDefinitionIndex']]['id'],next(c['quantizationTableId'] for c in report['frame']['components'] if c['id']==component['id']))
    for key,kind in (('dcHuffmanDefinitionIndex','DC'),('acHuffmanDefinitionIndex','AC')):
     if component[key] is not None:self.assertEqual(report['huffmanTables'][component[key]]['tableClass'],kind)
 def test_identical_copy_report_is_deterministic(self):
  a=parse(fixture('original-q50.jpg'));b=parse(fixture('identical-copy.jpg'))
  self.assertEqual(jpeg.encoded_report(a),jpeg.encoded_report(b));self.assertEqual(a,parse(fixture('original-q50.jpg')))
 def test_metadata_only_preserves_entropy_and_quantization(self):
  a=fixture('original-q50.jpg');b=fixture('metadata-comment.jpg');left=parse(a);right=parse(b)
  self.assertEqual([x['valuesZigZag'] for x in left['quantizationTables']],[x['valuesZigZag'] for x in right['quantizationTables']])
  self.assertEqual(entropy_bytes(a,left),entropy_bytes(b,right));self.assertEqual([x['name'] for x in right['markers']].count('COM'),1)
 def test_same_tables_and_geometry_do_not_reveal_compression_history(self):
  direct=parse(fixture('quality90.jpg'));reencoded=parse(fixture('reencoded-q90.jpg'));original=parse(fixture('original-q50.jpg'))
  self.assertNotEqual(direct['input']['sha256'],reencoded['input']['sha256'])
  self.assertEqual(direct['frame'],reencoded['frame'])
  self.assertEqual([x['valuesZigZag'] for x in direct['quantizationTables']],[x['valuesZigZag'] for x in reencoded['quantizationTables']])
  self.assertNotEqual(original['quantizationTables'][0]['valuesZigZag'],direct['quantizationTables'][0]['valuesZigZag'])
  for report in (direct,reencoded,original):self.assertEqual(set(report['inference'].values()),{'UNKNOWN'})
 def test_non_jpeg_not_applicable_and_truncated_refuses(self):
  report=parse(fixture('source-rgb.png'));self.assertEqual(report['applicability'],'NOT_APPLICABLE');self.assertFalse(report['parseComplete']);self.assertIsNone(report['frame'])
  with self.assertRaises(jpeg.JpegError):parse(fixture('truncated.jpg'))
 def test_zigzag_wire_values_are_not_silently_mislabeled_row_major(self):
  values=bytes(range(1,65));report=parse(syntax(table=values));table=report['quantizationTables'][0]
  self.assertEqual(table['valuesZigZag'],list(values));self.assertEqual(table['valuesNaturalOrder'][:4],[1,2,6,7]);self.assertEqual(sorted(jpeg.ZIGZAG),list(range(64)))
 def test_entropy_stuffing_restart_samples_and_trailing_bytes(self):
  raw=syntax(entropy=b'\x01\xff\x00\x02\xff\xd0\x03\xff\xd1\x04',dri=1)+b'trailing'
  report=parse(raw);facts=report['scans'][0]['entropy']
  self.assertEqual(facts['stuffedBytePairs'],1);self.assertEqual(facts['restartCounts'],[1,1,0,0,0,0,0,0]);self.assertEqual(facts['restartSequenceDiscontinuities'],0)
  self.assertEqual(report['trailingBytes'],8);self.assertEqual(raw[report['endOfImageOffset']:report['endOfImageOffset']+2],b'\xff\xd9')
  self.assertEqual(report['inference']['entropyValidation'],'UNKNOWN')
 def test_restart_position_detail_is_capped_without_losing_counts(self):
  chunks=[]
  for i in range(80):chunks.append(b'\x01\xff'+bytes([0xd0+i%8]))
  report=parse(syntax(entropy=b''.join(chunks)+b'\x01',dri=1));facts=report['scans'][0]['entropy']
  self.assertEqual(sum(facts['restartCounts']),80);self.assertEqual(len(facts['restartPositionSample']),64);self.assertTrue(facts['restartPositionsTruncated'])
 def test_malformed_lengths_tables_and_scan_declarations_fail_closed(self):
  bad=[b'\xff\xd8',b'\xff\xd8\xff\xe0\x00\x01',b'\xff\xd8\xff\xe0\x00\x10x',b'\xff\xd8\xff\xd9',
       syntax(table=bytes(64)),syntax(entropy=b'\xff\xd0\x01'),syntax(entropy=b'\xff\xff\x00'),
       syntax().replace(b'\xff\xc4\x00',b'\xff\xc4\xff',1),syntax().replace(b'\x01\x11\x00',b'\x01\x01\x00',1)]
  for raw in bad:
   with self.subTest(raw=raw[:20]),self.assertRaises(jpeg.JpegError):parse(raw)
 def test_known_unsupported_process_has_no_conformance_claim(self):
  report=parse(syntax(sof=0xc3));self.assertEqual(report['applicability'],'NOT_APPLICABLE');self.assertFalse(report['parseComplete']);self.assertEqual(report['encoding'],'UNSUPPORTED');self.assertEqual(set(report['inference'].values()),{'UNKNOWN'})
 def test_table_redefinition_is_joined_at_the_actual_scan(self):
  raw=syntax();scan=raw.index(b'\xff\xda');second=segment(0xdb,b'\x00'+bytes([2])*64)
  report=parse(raw[:scan]+second+raw[scan:]);self.assertEqual(len(report['quantizationTables']),2)
  self.assertEqual(report['scans'][0]['components'][0]['quantizationDefinitionIndex'],1)
 def test_segment_scan_table_input_and_report_budgets_are_hard(self):
  with patch.object(jpeg,'MAX_SEGMENTS',2),self.assertRaises(jpeg.JpegError):parse(syntax())
  with patch.object(jpeg,'MAX_SCANS',0),self.assertRaises(jpeg.JpegError):parse(syntax())
  with patch.object(jpeg,'MAX_TABLES',1),self.assertRaises(jpeg.JpegError):parse(syntax())
  with patch.object(jpeg,'MAX_INPUT',4),self.assertRaises(jpeg.JpegError):parse(syntax())
  with patch.object(jpeg,'MAX_REPORT',4),self.assertRaises(jpeg.JpegError):jpeg.encoded_report(parse(syntax()))
 def test_budget_callback_interrupts_owned_parser(self):
  class Stop(Exception):pass
  with self.assertRaises(Stop):jpeg.parse_jpeg(syntax(),EVIDENCE,PARSER,lambda:(_ for _ in ()).throw(Stop()))
 def test_closed_protocol_and_cpu_budget_cannot_be_rewritten(self):
  self.assertEqual(protocol.parameters('jpeg-structure',{'version':jpeg.METHOD}),{'version':jpeg.METHOD})
  for params in ({},{'version':'other'},{'version':jpeg.METHOD,'path':'/etc/passwd'}):
   with self.assertRaises(protocol.Refusal):protocol.parameters('jpeg-structure',params)
  resources=protocol.resources('jpeg-structure');self.assertFalse(resources['gpu']);self.assertEqual(resources,protocol.resources('metadata'))
 def test_owned_tool_derivation_adds_no_directories_and_removes_c2pa_code(self):
  script=jpeg.source_record();template={'executable':{'path':'/usr/bin/python3.12','sha256':'b'*64,'byteLength':1},'script':{'path':'/owned/c2pa.py'},'library':{'path':'/owned/libc2pa.so'},'readDirs':['/usr/lib/python3.12'],'readFiles':[{'path':'/owned/libc2pa.so'},{'path':'/lib/ld.so'}],'directoryFiles':[{'path':'/owned/c2pa.py'},{'path':'/usr/lib/python3.12/json/__init__.py'}]}
  original=copy.deepcopy(template);tool=jpeg.derive_tool(template,script)
  self.assertEqual(template,original);self.assertEqual(tool['readDirs'],template['readDirs']);self.assertEqual(tool['executable'],template['executable']);self.assertNotIn('library',tool)
  self.assertEqual(tool['script'],script);self.assertEqual(tool['readFiles'],[{'path':'/lib/ld.so'}])
  with self.assertRaises(ValueError):jpeg.derive_tool(template,{**script,'sha256':'0'*64})

if __name__=='__main__':unittest.main()
