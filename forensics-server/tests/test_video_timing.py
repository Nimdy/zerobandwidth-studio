"""Independent exact arithmetic, timestamp provenance and full-byte controls."""
import copy,hashlib,json,pathlib,sys,unittest
from fractions import Fraction
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]))
import video_timing as v
from protocol import parameters,resources,Refusal

class VideoTimingTests(unittest.TestCase):
 def metadata(self,pts,labels=None,fmt='gray',fallback=None):
  count=len(pts);labels=list(range(count)) if labels is None else labels;size=v.native_size(fmt,16,16)
  raws=[bytes([17+label])*size for label in labels]
  header={'streams':[{'index':0,'codec_type':'video','width':16,'height':16,'pix_fmt':fmt,'time_base':'1/25','codec_name':'ffv1','r_frame_rate':'25/1','avg_frame_rate':'25/1'}],'format':{'format_name':'matroska,webm'}}
  probe={'frames':[]};lines=['[Parsed_showinfo_0] config in time_base: 1/25, frame_rate: 25/1']
  for i,pts_value in enumerate(pts):
   best=pts_value if pts_value is not None else fallback[i] if fallback is not None else i
   row={'media_type':'video','stream_index':0,'key_frame':1,'pts':pts_value,'best_effort_timestamp':best,'pkt_dts':pts_value,'pix_fmt':fmt,'width':16,'height':16,'pict_type':'I'};probe['frames'].append(row)
   lines.append('[Parsed_showinfo_0] n: %d pts: %s pts_time:0 fmt:%s sar:1/1 s:16x16 i:P iskey:1 type:I checksum:1234'%(i,best,fmt))
  decoder={'ffmpegSha256':'1'*64,'ffprobeSha256':'2'*64,'order':'decoder-output-frame-order','decodeOrder':'UNKNOWN','conversionPath':list(v.CONVERSION)}
  retained={key:{'basename':key+'.json','sha256':'0'*64,'byteLength':1} for key in ('header','frameProbe','decoderLog')}
  hashes=[{'basename':'frame-%03d.raw'%i,'sha256':hashlib.sha256(raw).hexdigest(),'byteLength':len(raw)} for i,raw in enumerate(raws)]
  args=({'evidenceId':'00000000-0000-4000-8000-000000000001','sha256':'a'*64,'byteLength':20},{'version':v.METHOD,'streamIndex':0,'startOrdinal':0,'frameCount':count},header,probe,'\n'.join(lines),decoder,retained,hashes)
  return v.metadata_from_observations(*args),raws,args
 def report(self,pts,labels=None,fmt='gray',fallback=None):
  metadata,raws,_=self.metadata(pts,labels,fmt,fallback);return v.build_report(metadata,raws,'3'*64)
 def test_cfr_exact_summary(self):
  r=self.report(list(range(8)));s=r['cadenceSummary'];self.assertEqual(s['histogram'],[{'deltaSeconds':v.rational(Fraction(1,25)),'count':7}]);self.assertEqual(s['meanSeconds'],v.rational(Fraction(1,25)));self.assertEqual(s['populationVarianceSecondsSquared'],v.rational(Fraction(0)));self.assertEqual(s['status'],'COMPLETE')
 def test_vfr_independent_rational_oracle(self):
  s=self.report([0,1,3,4,6,7,9,10])['cadenceSummary'];self.assertEqual(s['histogram'],[{'deltaSeconds':v.rational(Fraction(1,25)),'count':4},{'deltaSeconds':v.rational(Fraction(2,25)),'count':3}]);self.assertEqual(s['meanSeconds'],{'numerator':'2','denominator':'35'});self.assertEqual(s['populationVarianceSecondsSquared'],{'numerator':'12','denominator':'30625'})
 def test_gap_same_mean_different_distribution_no_deleted_frame_inference(self):
  r=self.report([0,1,2,3,7,8,9,10]);s=r['cadenceSummary'];self.assertEqual(s['meanSeconds'],{'numerator':'2','denominator':'35'});self.assertEqual(s['populationVarianceSecondsSquared'],{'numerator':'54','denominator':'30625'});self.assertEqual([x['count'] for x in s['histogram']],[6,1]);self.assertEqual(r['inferences']['deletedFrames'],'UNKNOWN')
 def test_static_negative_control_keeps_unique_timing(self):
  r=self.report(list(range(8)),[0]*8);self.assertEqual(r['duplicateGroups'][0]['ordinals'],list(range(8)));self.assertTrue(all(x['sameNativeBytes'] and not x['samePrimaryPTS'] for x in r['adjacentIntervals']));self.assertEqual(r['inferences']['insertedFrames'],'UNKNOWN')
 def test_repeat_groups_and_adjacent_pairs(self):
  r=self.report(list(range(8)),[0,1,1,2,3,3,4,5]);self.assertEqual([g['ordinals']for g in r['duplicateGroups']],[[1,2],[4,5]]);self.assertEqual(sum(x['sameNativeBytes']for x in r['adjacentIntervals']),2)
 def test_missing_pts_never_substitutes_filter_fallback(self):
  r=self.report([None,None,None],fallback=[900,901,902]);self.assertTrue(all(x['rawPts'] is None and x['presentationTime']is None and x['timestampStatus']=='UNKNOWN' and x['timestampReason']==v.MISSING_PTS for x in r['frames']));self.assertEqual([x['filterPts']for x in r['frames']],['900','901','902']);self.assertEqual(r['cadenceSummary']['status'],'NOT_APPLICABLE');self.assertIsNone(r['cadenceSummary']['meanSeconds'])
 def test_missing_middle_never_bridges_unknown_pairs(self):
  r=self.report([0,None,2,3]);self.assertEqual([x['classification']for x in r['adjacentIntervals']],['UNKNOWN','UNKNOWN','POSITIVE']);self.assertEqual(r['cadenceSummary']['eligiblePairs'],1);self.assertEqual(r['cadenceSummary']['unavailablePairs'],2);self.assertEqual(r['cadenceSummary']['status'],'PARTIAL')
 def test_zero_and_decreasing_pts_preserved_without_sorting(self):
  r=self.report([3,3,1,4]);self.assertEqual([x['rawPts']for x in r['frames']],['3','3','1','4']);self.assertEqual([x['classification']for x in r['adjacentIntervals']],['ZERO','NEGATIVE','POSITIVE']);self.assertEqual(r['cadenceSummary']['repeatedPTSGroups'],[[0,1]]);self.assertEqual(r['cadenceSummary']['decreasingPairs'],[[1,2]]);self.assertEqual(r['decoder']['decodeOrder'],'UNKNOWN')
 def test_nonadjacent_repeated_pts_and_content_independent(self):
  r=self.report([1,2,1],[0,1,2]);self.assertEqual(r['cadenceSummary']['repeatedPTSGroups'],[[0,2]]);self.assertEqual(r['duplicateGroups'],[])
 def test_full_chroma_bytes_matter_not_only_y_component(self):
  metadata,raws,_=self.metadata([0,1],labels=[0,0],fmt='yuv420p');raws[1]=raws[1][:-1]+bytes([99]);metadata['frames'][1]['outputSha256']=hashlib.sha256(raws[1]).hexdigest();r=v.build_report(metadata,raws,'3'*64);self.assertEqual(r['duplicateGroups'],[]);self.assertFalse(r['adjacentIntervals'][0]['sameNativeBytes'])
 def test_raw_substitution_refused(self):
  metadata,raws,_=self.metadata([0,1]);raws[0]=b'X'+raws[0][1:]
  with self.assertRaisesRegex(v.TimingError,'SHA/length'):v.build_report(metadata,raws,'3'*64)
 def test_complete_interval_required(self):
  _,_,args=self.metadata([0,1]);changed=list(copy.deepcopy(args));changed[3]['frames'].pop()
  with self.assertRaises(v.TimingError) as caught:v.metadata_from_observations(*changed)
  self.assertEqual(caught.exception.code,'timing-incomplete-window')
 def test_exact_selected_stream_video_required(self):
  _,_,args=self.metadata([0,1]);changed=list(copy.deepcopy(args));changed[2]['streams'][0]['codec_type']='audio'
  with self.assertRaises(v.TimingError) as caught:v.metadata_from_observations(*changed)
  self.assertEqual(caught.exception.code,'timing-stream')
 def test_probe_filter_format_or_picture_join_refused(self):
  _,_,args=self.metadata([0,1]);changed=list(copy.deepcopy(args));changed[3]['frames'][1]['pict_type']='B'
  with self.assertRaises(v.TimingError) as caught:v.metadata_from_observations(*changed)
  self.assertEqual(caught.exception.code,'timing-frame-join')
 def test_best_effort_and_filter_observation_join_refused(self):
  _,_,args=self.metadata([0,1]);changed=list(copy.deepcopy(args));changed[3]['frames'][1]['best_effort_timestamp']=25
  with self.assertRaises(v.TimingError) as caught:v.metadata_from_observations(*changed)
  self.assertEqual(caught.exception.code,'timing-frame-join')
 def test_exact_rational_normalization_and_signed64_ticks(self):
  self.assertEqual(v.rational(Fraction(2,50)),{'numerator':'1','denominator':'25'});self.assertEqual(v.rational(Fraction(0,25)),{'numerator':'0','denominator':'1'});self.assertEqual(v.tick(str(-(2**63))),str(-(2**63)))
  for value in ('-0','01',str(2**63)):
   with self.assertRaises(v.TimingError):v.tick(value)
  with self.assertRaises(v.TimingError):v.parse_rational({'numerator':'2','denominator':'50'})
 def test_closed_policy_and_native_cpu_resource_contract(self):
  valid={'version':v.METHOD,'streamIndex':31,'startOrdinal':224,'frameCount':32};self.assertEqual(parameters('video-timing',valid),valid);self.assertFalse(resources('video-timing')['gpu']);self.assertEqual(resources('video-timing')['timeoutSeconds'],120)
  for patch in ({'frameCount':33},{'frameCount':1},{'startOrdinal':255},{'startOrdinal':250},{'streamIndex':True},{'newThreshold':1}):
   with self.assertRaises(Refusal):parameters('video-timing',{**valid,**patch})
 def test_owned_tool_preserves_only_existing_interpreter_and_stdlib_grants(self):
  template={'executable':{'path':'/python','sha256':'a'*64,'byteLength':1},'readDirs':['/stdlib'],'readFiles':[{'path':'/loader'},{'path':'/old.py'},{'path':'/old.so'}],'script':{'path':'/old.py'},'library':{'path':'/old.so'}};tool=v.derive_tool(template,v.source_record());self.assertEqual(tool['readDirs'],['/stdlib']);self.assertEqual(tool['readFiles'],[{'path':'/loader'}]);self.assertEqual(tool['script'],v.source_record());self.assertNotIn('library',tool)
 def test_encoded_report_is_bounded_and_stable(self):
  r=self.report([0,1]);self.assertEqual(v.encoded_report(r),v.encoded_report(copy.deepcopy(r)));self.assertLess(len(v.encoded_report(r)),v.MAX_REPORT)
 def test_only_new_timing_command_binds_actual_owned_script(self):
  from runtime import Runner
  runner=object.__new__(Runner);runner.directory=pathlib.Path('/outputs')
  tool={'executable':{'sha256':'e'*64},'script':v.source_record(),'versionOutput':v.METHOD}
  args=(tool,['/python',tool['script']['path'],'/input'], '/input',[],0,pathlib.Path('/outputs/stdout'),pathlib.Path('/outputs/stderr'),1024,0,None)
  command=runner.command_record('video_timing',*args);self.assertEqual(command['scriptSha256'],v.source_record()['sha256']);self.assertEqual(command['executableSha256'],'e'*64)
  old=runner.command_record('pixel_domain',*args);self.assertNotIn('scriptSha256',old);self.assertEqual({k:v for k,v in command.items() if k not in ('tool','scriptSha256','wallSeconds')},{k:v for k,v in old.items() if k not in ('tool','wallSeconds')})
 def test_fixed_fixture_manifest_and_declared_construction_lineage(self):
  root=pathlib.Path(__file__).resolve().parents[2]/'tests/fixtures/forensics/video-timing';manifest=json.loads((root/'manifest.json').read_text());truth=json.loads((root/'DECLARED_EXPECTATIONS.json').read_text());self.assertTrue(truth['declaredBeforeEncoding']);self.assertEqual(len(manifest['fixtures']),8)
  for row in manifest['fixtures']:
   raw=(root/row['basename']).read_bytes();self.assertEqual(hashlib.sha256(raw).hexdigest(),row['sha256']);self.assertEqual(len(raw),row['byteLength'])
  by={x['basename']:x for x in manifest['fixtures']}
  for name,parent in (('vfr.mkv','cfr.mkv'),('gap.mkv','cfr.mkv'),('repeated.mkv','cfr.mkv'),('no-pts.h264','b-frames.mp4')):self.assertEqual(manifest['lineage'][name]['parentSHA256'],by[parent]['sha256'])
  self.assertEqual(manifest['readback']['static.mkv']['nativeFrameSHA256'],[manifest['readback']['static.mkv']['nativeFrameSHA256'][0]]*8)
if __name__=='__main__':unittest.main()
