"""Independent later-ordinal, source-clock, prefix and display-derivative checks."""
import copy,hashlib,pathlib,struct,sys,unittest,zlib
from fractions import Fraction
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]))
import video_inspection as v
from protocol import parameters,resources,Refusal

def png(w,h,value=17):
 def chunk(kind,data):return len(data).to_bytes(4,'big')+kind+data+(zlib.crc32(kind+data)&0xffffffff).to_bytes(4,'big')
 return b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',w,h,8,2,0,0,0))+chunk(b'IDAT',zlib.compress((b'\0'+bytes([value,value,value])*w)*h))+chunk(b'IEND',b'')

class VideoInspectionTests(unittest.TestCase):
 def metadata(self,start=269,count=8,offset=0,missing=(),overrides=None):
  total=start+count;overrides={} if overrides is None else overrides
  header={'streams':[{'index':0,'codec_type':'video','width':16,'height':16,'pix_fmt':'gray','time_base':'1/1000','codec_name':'ffv1','r_frame_rate':'25/1','avg_frame_rate':'25/1'}],'format':{'format_name':'matroska,webm'}}
  probe={'frames':[]};lines=['[Parsed_showinfo_0] config in time_base: 1/1000, frame_rate: 25/1']
  for i in range(total):
   pts=overrides.get(i,offset+40*i);pts=None if i in missing else pts;best=offset+40*i if pts is None else pts
   probe['frames'].append({'media_type':'video','stream_index':0,'key_frame':1,'pts':pts,'best_effort_timestamp':best,'pkt_dts':pts,'pix_fmt':'gray','width':16,'height':16,'pict_type':'I'})
   lines.append('[Parsed_showinfo_0] n: %d pts: %s pts_time:0 fmt:gray sar:1/1 s:16x16 i:P iskey:1 type:I checksum:1234'%(i,best))
  raws=[n.to_bytes(4,'big')*64 for n in range(start,total)]
  raw_hashes=[{'basename':'frame-%03d.raw'%i,'sha256':hashlib.sha256(raw).hexdigest(),'byteLength':len(raw)}for i,raw in enumerate(raws)]
  pngs=[png(16,16,(start+i)%256)for i in range(count)]
  previews=[{**v.retained_record('preview-%03d.png'%i,raw),**v.inspect_png(raw)}for i,raw in enumerate(pngs)]
  decoder={'ffmpegSha256':'1'*64,'ffprobeSha256':'2'*64,'order':'decoder-output-frame-order','decodeOrder':'UNKNOWN','conversionPath':list(v.CONVERSION)}
  retained={k:{'basename':k+'.json','sha256':'0'*64,'byteLength':1}for k in ('header','frameProbe','decoderLog')}
  args=({'evidenceId':'00000000-0000-4000-8000-000000000001','sha256':'a'*64,'byteLength':100},{'version':v.METHOD,'streamIndex':0,'startOrdinal':start,'frameCount':count},header,probe,'\n'.join(lines),decoder,retained,raw_hashes,previews)
  return v.metadata_from_observations(*args),raws,pngs,args
 def report(self,**kwargs):
  metadata,raws,_,_=self.metadata(**kwargs);return v.build_report(metadata,raws,'3'*64)
 def test_later_than256_is_exact_absolute_identity_not_wrapped(self):
  r=self.report();self.assertEqual([x['outputOrdinal']for x in r['frames']],list(range(269,277)));self.assertEqual(r['frames'][0]['outputSha256'],hashlib.sha256((269).to_bytes(4,'big')*64).hexdigest());self.assertNotEqual(r['frames'][0]['outputSha256'],hashlib.sha256((13).to_bytes(4,'big')*64).hexdigest());self.assertEqual(r['selection']['actualFirstOrdinal'],269);self.assertEqual(r['coverage']['decodedPrefixLastOrdinal'],276)
 def test_requested_and_actual_complete_coverage(self):
  r=self.report();s=r['selection'];self.assertEqual(s['coordinate'],'absolute-decoder-output-ordinal');self.assertEqual(s['strategy'],'sequential-from-source-start-no-seek');self.assertEqual(s['decodedPrefixFirstOrdinal'],0);self.assertEqual(s['requestedStartOrdinal'],s['actualFirstOrdinal']);self.assertEqual(s['actualLastOrdinal']-s['actualFirstOrdinal']+1,s['requestedFrameCount']);self.assertEqual(r['coverage']['outsideInterval'],'uninspected');self.assertEqual(r['coverage']['sourceEndOfStream'],'UNKNOWN')
 def test_nonzero_origin_subtracts_only_source_frame_zero(self):
  r=self.report(offset=2000);self.assertEqual(r['selection']['sourceFirstRawPts'],'2000');self.assertEqual(r['frames'][0]['presentationTime'],v.rational(Fraction(12760,1000)));self.assertEqual(r['frames'][0]['sourceRelativeTime'],v.rational(Fraction(269,25)));self.assertEqual(r['frames'][1]['sourceRelativeTime'],v.rational(Fraction(270,25)))
 def test_missing_source_zero_never_uses_first_selected_or_filter_clock(self):
  r=self.report(offset=2000,missing=(0,));self.assertIsNone(r['selection']['sourceFirstRawPts']);self.assertTrue(all(f['sourceRelativeTime']is None and f['timestampStatus']=='AVAILABLE' for f in r['frames']));self.assertEqual(r['cadenceSummary']['status'],'COMPLETE')
 def test_missing_selected_pts_keep_previews_but_no_synthetic_time(self):
  r=self.report(missing=tuple(range(277)));self.assertEqual(r['cadenceSummary']['status'],'NOT_APPLICABLE');self.assertTrue(all(f['rawPts']is None and f['sourceRelativeTime']is None and f['presentationTime']is None for f in r['frames']));self.assertTrue(all(f['filterPts']is not None for f in r['frames']));self.assertEqual(len(r['previews']),8)
 def test_repeated_pts_do_not_select_first_matching_time(self):
  r=self.report(overrides={270:40*269});self.assertEqual(r['frames'][0]['outputOrdinal'],269);self.assertEqual(r['frames'][1]['outputOrdinal'],270);self.assertNotEqual(r['frames'][0]['outputSha256'],r['frames'][1]['outputSha256']);self.assertEqual(r['adjacentIntervals'][0]['classification'],'ZERO');self.assertEqual(r['cadenceSummary']['repeatedPTSGroups'],[[269,270]])
 def test_negative_intervals_not_sorted_or_repaired(self):
  r=self.report(overrides={270:40*268});self.assertEqual(r['adjacentIntervals'][0]['classification'],'NEGATIVE');self.assertEqual(r['cadenceSummary']['decreasingPairs'],[[269,270]]);self.assertEqual(r['selection']['timestampOrder'],'preserved-not-sorted')
 def test_unselected_prefix_picture_mismatch_refused(self):
  _,_,_,args=self.metadata();changed=list(copy.deepcopy(args));changed[3]['frames'][10]['pict_type']='B'
  with self.assertRaises(v.TimingError) as error:v.metadata_from_observations(*changed)
  self.assertEqual(error.exception.code,'inspection-prefix-join')
 def test_unselected_prefix_best_effort_mismatch_refused(self):
  _,_,_,args=self.metadata();changed=list(copy.deepcopy(args));changed[3]['frames'][10]['best_effort_timestamp']=99999
  with self.assertRaises(v.TimingError) as error:v.metadata_from_observations(*changed)
  self.assertEqual(error.exception.code,'inspection-prefix-join')
 def test_unselected_prefix_geometry_mismatch_refused(self):
  _,_,_,args=self.metadata();changed=list(copy.deepcopy(args));changed[3]['frames'][10]['width']=32
  with self.assertRaises(v.TimingError) as error:v.metadata_from_observations(*changed)
  self.assertEqual(error.exception.code,'inspection-prefix-join')
 def test_matching_probe_filter_prior_geometry_still_must_be_fixed(self):
  _,_,_,args=self.metadata();changed=list(copy.deepcopy(args));changed[3]['frames'][10]['width']=32
  changed[4]='\n'.join(x.replace('s:16x16','s:32x16') if 'n: 10 ' in x else x for x in changed[4].splitlines())
  with self.assertRaises(v.TimingError) as error:v.metadata_from_observations(*changed)
  self.assertEqual(error.exception.code,'inspection-prefix-layout')
 def test_decoding_prefix_missing_ordinal_refused(self):
  _,_,_,args=self.metadata();changed=list(copy.deepcopy(args));changed[4]='\n'.join(x for x in changed[4].splitlines() if 'n: 10 ' not in x)
  with self.assertRaises(v.TimingError):v.metadata_from_observations(*changed)
 def test_extra_aligned_post_end_frame_is_not_accepted_as_prefix_coverage(self):
  _,_,_,args=self.metadata();changed=list(copy.deepcopy(args));row=copy.deepcopy(changed[3]['frames'][-1]);row.update(pts=11080,best_effort_timestamp=11080,pkt_dts=11080);changed[3]['frames'].append(row)
  changed[4]+='\n[Parsed_showinfo_0] n: 277 pts: 11080 pts_time:0 fmt:gray sar:1/1 s:16x16 i:P iskey:1 type:I checksum:1234'
  with self.assertRaises(v.TimingError) as error:v.metadata_from_observations(*changed)
  self.assertEqual(error.exception.code,'inspection-prefix-bound')
 def test_mismatched_post_end_tail_is_refused_rather_than_ignored(self):
  _,_,_,args=self.metadata();changed=list(copy.deepcopy(args))
  for n,picture in ((277,'I'),(278,'B')):
   row=copy.deepcopy(changed[3]['frames'][-1]);row.update(pts=40*n,best_effort_timestamp=40*n,pkt_dts=40*n,pict_type=picture);changed[3]['frames'].append(row)
   changed[4]+='\n[Parsed_showinfo_0] n: %d pts: %d pts_time:0 fmt:gray sar:1/1 s:16x16 i:P iskey:1 type:I checksum:1234'%(n,40*n)
  with self.assertRaises(v.TimingError) as error:v.metadata_from_observations(*changed)
  self.assertEqual(error.exception.code,'inspection-prefix-bound')
 def test_short_end_never_becomes_a_successful_partial_window(self):
  _,_,_,args=self.metadata();changed=list(copy.deepcopy(args));changed[3]['frames'].pop()
  with self.assertRaises(v.TimingError):v.metadata_from_observations(*changed)
 def test_preview_joins_native_hash_and_absolute_ordinal(self):
  r=self.report()
  for f,p in zip(r['frames'],r['previews']):self.assertEqual((p['outputOrdinal'],p['selectedIndex'],p['nativeSha256']),(f['outputOrdinal'],f['selectedIndex'],f['outputSha256']));self.assertEqual(p['basename'],'preview-%03d.png'%f['selectedIndex']);self.assertEqual(p['conversion'],'ffmpeg-native-to-rgb24-png/v1');self.assertTrue(p['displayOnly']);self.assertEqual(p['ffmpegSha256'],r['decoder']['ffmpegSha256'])
 def test_preview_png_actual_signature_dimensions_and_bound(self):
  data=png(16,16);self.assertEqual(v.inspect_png(data),{'width':16,'height':16})
  for bad in (b'notpng',b'X'+data[1:],data[:-12],png(513,16)):
   with self.assertRaises(v.TimingError):v.inspect_png(bad)
 def test_preview_dimensions_floor_fit_never_upscale(self):
  self.assertEqual(v.preview_dimensions(1920,1080),(512,288));self.assertEqual(v.preview_dimensions(64,48),(64,48));self.assertEqual(v.preview_dimensions(4095,16),(512,2));self.assertEqual(v.preview_dimensions(16,4096),(2,512))
 def test_missing_or_substituted_preview_index_dimensions_refused(self):
  _,_,_,args=self.metadata()
  for patch in ('missing','index','dimensions'):
   changed=list(copy.deepcopy(args))
   if patch=='missing':changed[8].pop()
   elif patch=='index':changed[8][0]['basename']='preview-001.png'
   else:changed[8][0]['width']=32
   with self.assertRaises(v.TimingError):v.metadata_from_observations(*changed)
 def test_native_raw_substitution_refused(self):
  metadata,raws,_,_=self.metadata();raws[0]=b'X'+raws[0][1:]
  with self.assertRaises(v.TimingError):v.build_report(metadata,raws,'3'*64)
 def test_closed_policy_large_bound_and_old_policy_distinct(self):
  valid={'version':v.METHOD,'streamIndex':31,'startOrdinal':8190,'frameCount':2};self.assertEqual(parameters('video-inspection',valid),valid);self.assertEqual(resources('video-inspection'),{'ramBytes':2147483648,'scratchBytes':268435456,'threads':1,'timeoutSeconds':120,'gpu':False})
  for patch in ({'startOrdinal':8191},{'frameCount':1},{'frameCount':17},{'startOrdinal':8180,'frameCount':16},{'version':'video-timing/v1'},{'seek':True}):
   with self.assertRaises(Refusal):parameters('video-inspection',{**valid,**patch})
  with self.assertRaises(Refusal):parameters('video-timing',{'version':'video-timing/v1','streamIndex':0,'startOrdinal':269,'frameCount':8})
 def test_new_owned_tool_preserves_existing_grants(self):
  template={'executable':{'path':'/python','sha256':'1'*64,'byteLength':1},'readDirs':['/stdlib'],'readFiles':[{'path':'/loader'},{'path':'/c2pa.py'},{'path':'/c2pa.so'}],'script':{'path':'/c2pa.py'},'library':{'path':'/c2pa.so'}};tool=v.derive_tool(template,v.source_record());self.assertEqual(tool['readDirs'],['/stdlib']);self.assertEqual(tool['readFiles'],[{'path':'/loader'}]);self.assertNotIn('library',tool);self.assertEqual(tool['script'],v.source_record())
 def test_report_deterministic_exact_method_and_unknown_inferences(self):
  r=self.report();self.assertEqual(r['schema'],'forensic-video-inspection/v1');self.assertEqual(r['method'],'video-inspection/v1');self.assertEqual(v.encoded_report(r),v.encoded_report(copy.deepcopy(r)));self.assertTrue(all(x=='UNKNOWN'for x in r['inferences'].values()));self.assertLess(len(v.encoded_report(r)),v.MAX_REPORT)
if __name__=='__main__':unittest.main()
