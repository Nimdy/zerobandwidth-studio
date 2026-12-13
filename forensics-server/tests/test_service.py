import copy,json,os,pathlib,socket,tempfile,threading,time,unittest,uuid,sys
from unittest.mock import patch
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]))
import protocol,runtime,server,analyzers

def execute_request():
    return {'version':1,'action':'execute','attemptId':str(uuid.uuid4()),'leaseToken':'test_lease_token_0123456789','specSha256':'a'*64,'analyzer':{'id':'container','version':'2','implementationSha256':'b'*64,'environmentSha256':'c'*64},'inputs':[{'evidenceId':str(uuid.uuid4()),'sha256':'d'*64,'byteLength':3,'role':'source','ordinal':0}],'parameters':{'maxPackets':16},'resources':protocol.resources('container')}
class Inventory:
    reason=None
    def __init__(self,*args):pass
    def unchanged(self):pass
    def registry(self):return {'analyzers':[{'id':id,'version':protocol.CURRENT_REVISIONS[id],'implementationSha256':'b'*64,'environmentSha256':'c'*64,'available':True} for id in protocol.ANALYZERS]}

class Tests(unittest.TestCase):
    def test_protocol_closed_no_paths_or_resource_rewrites(self):
        req=execute_request();self.assertEqual(protocol.request(req),req)
        for mutate in (lambda r:r.update(command='/bin/sh'),lambda r:r['inputs'][0].update(path='/etc/passwd'),lambda r:r['resources'].update(threads=4),lambda r:r['parameters'].update(maxPackets=True)):
            bad=copy.deepcopy(req);mutate(bad)
            with self.assertRaises(protocol.Refusal):protocol.request(bad)
        for action in ('status','cancel'):
            small={k:req[k] for k in ('version','attemptId','leaseToken')};small['action']=action
            self.assertEqual(protocol.request(small),small)
            with self.assertRaises(protocol.Refusal):protocol.request({**small,'specSha256':'a'*64})
    def test_native_parameter_boundaries(self):
        self.assertEqual(protocol.parameters('native-frames',{'streamIndex':31,'frameOrdinals':list(range(16))})['frameOrdinals'],list(range(16)))
        for frames in ([],[0,0],[1,0],[256],[-1],[True],list(range(17))):
            with self.assertRaises(protocol.Refusal):protocol.parameters('native-frames',{'streamIndex':0,'frameOrdinals':frames})
    def test_exact_large_pts_and_native_10bit(self):
        n=2**60
        frames=[{'decodedOrdinal':i,'pts':str(n+p),'timeBaseNumerator':'1','timeBaseDenominator':'12288'} for i,p in enumerate((0,512,1536))]
        cadence=analyzers.selected_cadence(frames)
        self.assertEqual(cadence[0]['presentationDeltaSeconds'],{'numerator':'1','denominator':'24'})
        self.assertEqual(cadence[1]['presentationDeltaSeconds'],{'numerator':'1','denominator':'12'})
        import array
        data=array.array('H',[0,256,512,1023]).tobytes()
        fmt='gray16le' if sys.byteorder=='little' else 'gray16be'
        result=analyzers.stats(data,fmt,2,2)
        self.assertEqual(result['maximum'],1023);self.assertEqual(sum(result['histogram256']),4)
        self.assertEqual(analyzers.scene_change(data,data,fmt,2,2)['normalizedMeanAbsoluteDifference'],0)
    def check_full_range_jpeg_native_layout(self,fmt,chroma_size):
        # Odd dimensions expose 4:2:2 chroma rounding; values must remain native.
        w,h=13,7;y=bytes((i*3)%256 for i in range(w*h));native=y+bytes([17])*chroma_size+bytes([239])*chroma_size
        with tempfile.TemporaryDirectory() as d:
            class R:
                request={'analyzer':{'id':'image-measurements'},'parameters':{'streamIndex':0,'frameOrdinals':[0]},'inputs':[{'evidenceId':'synthetic'}]}
                directory=pathlib.Path(d);output_roles={};inventory=type('I',(),{'tools':{'ffmpeg':{'executable':{'sha256':'a'*64}}}})()
                def remaining(self):return 268435456
                def check_budget(self):pass
                def json_report(self,name,value):self.report=value
                def run(self,name,args,path,outputs=(),max_file_bytes=0):
                    out=self.directory/(name+'-'+str(len(outputs))+'.stdout');err=self.directory/(name+'-'+str(len(outputs))+'.stderr');err.write_text('')
                    if name=='ffprobe':out.write_text(json.dumps({'streams':[{'index':0,'codec_type':'video','width':w,'height':h,'pix_fmt':fmt,'color_range':'pc','time_base':'1/25'}]}));return out,err,[]
                    files=[self.directory/x for x in outputs]
                    if outputs[0].endswith('.raw'):
                        assert args[args.index('-pix_fmt')+1]==fmt
                        err.write_text(f'config in time_base: 1/25\nn: 0 pts: 0 fmt:{fmt} s:{w}x{h}\n');files[0].write_bytes(native)
                    else:
                        assert args[args.index('-pix_fmt')+1]=='rgb24';files[0].write_bytes(b'proxy fixture')
                    return out,err,files
            r=R();facts,limits=analyzers.analyze(r,'fixture.jpg');frame=r.report['frames'][0]
            self.assertEqual(analyzers.native_size(fmt,w,h),len(native));self.assertEqual(frame['nativePixelFormat'],fmt)
            self.assertEqual(frame['streamColorDeclarations']['color_range'],'pc');self.assertEqual(frame['statistics']['component'],'Y')
            self.assertEqual(frame['statistics']['mean'],sum(y)/len(y));self.assertEqual(frame['statistics']['sampleCount'],w*h)
            self.assertEqual(sum(frame['statistics']['histogram256']),w*h);self.assertFalse(frame['displayProxy']['analysisSource'])
            self.assertEqual((r.directory/'frame-000.raw').read_bytes(),native)
    def test_full_range_jpeg_444_native_layout(self):self.check_full_range_jpeg_native_layout('yuvj444p',13*7)
    def test_full_range_jpeg_422_native_layout_rounds_chroma(self):self.check_full_range_jpeg_native_layout('yuvj422p',7*7)
    def test_hash_fifo_refuses_without_blocking(self):
        with tempfile.TemporaryDirectory() as d:
            p=pathlib.Path(d)/'fifo';os.mkfifo(p)
            with self.assertRaises(protocol.Refusal):runtime.hash_file(p)
    def test_source_identity_drift_refuses_before_launch(self):
        with tempfile.TemporaryDirectory() as d:
            p=pathlib.Path(d)/'sandbox.py';p.write_text('before');inv=object.__new__(runtime.Inventory);inv.checked=[(str(p),p.stat())]
            p.write_text('after changed')
            with self.assertRaisesRegex(protocol.Refusal,'runtime changed'):inv.unchanged()
    def test_scratch_symlink_refused(self):
        with tempfile.TemporaryDirectory() as d:
            root=pathlib.Path(d);(root/'target').mkdir();(root/'scratch').symlink_to(root/'target',target_is_directory=True)
            with self.assertRaises(protocol.Refusal):runtime.Runner(Inventory(),execute_request(),root/'scratch'/'attempt'/'outputs',threading.Event(),lambda _:None)
    def test_cancel_tombstone_prevents_late_execute_and_survives_restart(self):
        with tempfile.TemporaryDirectory() as d,patch.object(server,'Inventory',Inventory):
            s=server.Service(d,'unused');req=execute_request();small={k:req[k] for k in ('version','attemptId','leaseToken')}
            result=s.dispatch({**small,'action':'cancel'});self.assertEqual(result['status'],'cancelled')
            s=server.Service(d,'unused')
            with self.assertRaisesRegex(protocol.Refusal,'different immutable'):s.dispatch(req)
            self.assertEqual(s.dispatch({**small,'action':'status'})['status'],'cancelled')
    def test_launch_intent_is_durable_ack_replay_never_relaunches(self):
        started=[]
        with tempfile.TemporaryDirectory() as d,patch.object(server,'Inventory',Inventory),patch.object(threading.Thread,'start',lambda thread:started.append(thread)):
            s=server.Service(d,'unused');req=execute_request();first=s.dispatch(req)
            row=json.loads((pathlib.Path(d)/'service-state'/(req['attemptId']+'.json')).read_text())
            self.assertEqual(row['status'],'launching');self.assertEqual(row['request'],req)
            self.assertEqual(s.dispatch(req),first);self.assertEqual(len(started),1)
            altered=copy.deepcopy(req);altered['parameters']['maxPackets']=17
            with self.assertRaises(protocol.Refusal):s.dispatch(altered)
            restart=server.Service(d,'unused');self.assertEqual(restart.dispatch(req)['status'],'unknown');self.assertEqual(len(started),1)
    def test_foreign_lease_cannot_cancel(self):
        with tempfile.TemporaryDirectory() as d,patch.object(server,'Inventory',Inventory):
            s=server.Service(d,'unused');req=execute_request();small={k:req[k] for k in ('version','attemptId','leaseToken')};s.dispatch({**small,'action':'cancel'})
            with self.assertRaises(protocol.Refusal):s.dispatch({**small,'leaseToken':'different_token_12345','action':'cancel'})
    def test_repeated_restart_retains_unknown_live_process_hold(self):
        with tempfile.TemporaryDirectory() as d,patch.object(server,'Inventory',Inventory),patch.object(threading.Thread,'start',lambda _:None):
            s=server.Service(d,'unused');req=execute_request();s.dispatch(req)
            row=s.records[req['attemptId']];identity={'pid':123,'startTicks':456,'bootId':'test-boot'};row['process']=identity;s.save(row)
            with patch.object(server,'process_identity',lambda _:identity):
                first=server.Service(d,'unused');self.assertEqual(first.active,req['attemptId']);self.assertEqual(first.records[req['attemptId']]['status'],'unknown')
                second=server.Service(d,'unused');self.assertEqual(second.active,req['attemptId'])
                with self.assertRaisesRegex(protocol.Refusal,'Another attempt'):second.dispatch(execute_request())
    def test_uds_half_close_and_framing(self):
        with tempfile.TemporaryDirectory() as d,patch.object(server,'Inventory',Inventory):
            s=server.Service(d,'unused');path=str(pathlib.Path(d)/'service.sock')
            with server.Server(path,s) as transport:
                t=threading.Thread(target=transport.serve_forever,daemon=True);t.start()
                def call(raw):
                    with socket.socket(socket.AF_UNIX) as conn:
                        conn.connect(path);conn.sendall(raw);conn.shutdown(socket.SHUT_WR);chunks=[]
                        while True:
                            chunk=conn.recv(8192)
                            if not chunk:break
                            chunks.append(chunk)
                        return json.loads(b''.join(chunks))
                self.assertTrue(call(b'{"version":1,"action":"registry"}\n')['ok'])
                self.assertFalse(call(b'{"version":1,"action":"registry"}\n{}\n')['ok'])
                transport.shutdown();t.join()
    def test_c2pa_active_manifest_scope_not_ingredient_success(self):
        with tempfile.TemporaryDirectory() as d:
            class R:
                request={'analyzer':{'id':'c2pa'},'parameters':{}}
                def run(self,*_):return pathlib.Path(d)/'raw.json',None,None
                def json_report(self,name,value):self.report=value
            r=R();raw={'reader':{'manifests':{'active':{}},'validation_results':{'activeManifest':{'failure':[{'code':'assertion.dataHash.mismatch'}],'success':[{'code':'claimSignature.validated'}]},'ingredientDeltas':[{'success':[{'code':'assertion.dataHash.match'},{'code':'timeStamp.validated'}]}]}},'error':None}
            (pathlib.Path(d)/'raw.json').write_text(json.dumps(raw));analyzers.analyze(r,'source')
            self.assertEqual(r.report['assetBinding']['state'],'invalid');self.assertEqual(r.report['signature']['state'],'valid');self.assertEqual(r.report['timestamp']['state'],'unknown');self.assertEqual(r.report['signerTrust']['state'],'unknown')
    def test_actual_sdk_signed_fixture_projection(self):
        source=pathlib.Path(__file__).resolve().parents[2]/'tests/fixtures/forensics/c2pa/sdk-0.91.1-reader.json'
        class R:
            request={'analyzer':{'id':'c2pa'},'parameters':{}}
            def run(self,*_):return source,None,None
            def json_report(self,name,value):self.report=value
        r=R();analyzers.analyze(r,'source')
        self.assertEqual(r.report['manifestPresence'],'present')
        self.assertEqual(r.report['assetBinding']['state'],'valid');self.assertEqual(r.report['signature']['state'],'valid')
        self.assertEqual(r.report['timestamp']['state'],'valid');self.assertEqual(r.report['signerTrust']['state'],'unknown');self.assertEqual(r.report['revocation']['state'],'unknown')

if __name__=='__main__':unittest.main()
