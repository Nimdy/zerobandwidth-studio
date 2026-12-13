"""Real JPEG/PNG native planes and separate display proxies in strict sandbox."""
import argparse,hashlib,json,pathlib,re,struct,sys,threading,uuid
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]))
from runtime import Inventory,Runner,hash_file
from protocol import resources
from analyzers import analyze

def main():
    p=argparse.ArgumentParser();p.add_argument('--capsule',required=True);p.add_argument('--source',required=True);p.add_argument('--png-source',required=True);p.add_argument('--scratch',required=True);a=p.parse_args()
    root=pathlib.Path(a.scratch);root.mkdir(mode=0o700,parents=True,exist_ok=True)
    inv=Inventory(a.capsule)
    if inv.reason:raise RuntimeError(inv.reason)
    def runner(name):
        req={'analyzer':{'id':name},'resources':resources(name),'parameters':{'streamIndex':0,'frameOrdinals':[0]},'inputs':[{'evidenceId':str(uuid.uuid4())}]}
        return Runner(inv,req,root/str(uuid.uuid4())/'outputs',threading.Event(),lambda _:None)
    original_identity=hash_file(a.source);png_identity=hash_file(a.png_source)
    # Deliberate fixture-generation conversion only. It produces a second JPEG
    # to qualify its declared native 4:2:2 decode; never relabels the first JPEG.
    generate=runner('native-frames')
    _,_,made=generate.run('ffmpeg',['-nostdin','-y','-v','error','-threads','1','-filter_threads','1','-noautorotate','-i',a.source,'-frames:v','1','-c:v','mjpeg','-threads:v','1','-pix_fmt','yuvj422p',str(generate.directory/'fixture-422.jpg')],a.source,['fixture-422.jpg'])
    results=[]
    for source,expected_fmt in ((pathlib.Path(a.source),'yuvj444p'),(made[0],'yuvj422p'),(pathlib.Path(a.png_source),'rgb24')):
        for name in ('native-frames','image-measurements'):
            r=runner(name);facts,limits=analyze(r,str(source));report=json.loads((r.directory/'report.json').read_text());frame=report['frames'][0]
            assert frame['nativePixelFormat']==expected_fmt
            if expected_fmt.startswith('yuvj'):assert frame['streamColorDeclarations']['color_range']=='pc'
            w,h=frame['width'],frame['height'];expected_bytes=w*h*3 if expected_fmt in ('yuvj444p','rgb24') else w*h+2*((w+1)//2)*h
            raw=r.directory/frame['basename'];assert raw.stat().st_size==expected_bytes
            # Independent rawvideo framehash output with no forced pixel format.
            oracle,_,_=r.run('ffmpeg',['-nostdin','-v','error','-threads','1','-noautorotate','-i',str(source),'-map','0:0','-frames:v','1','-c:v','rawvideo','-threads:v','1','-f','framehash','-hash','sha256','-'],str(source))
            lines=[line for line in oracle.read_text().splitlines() if line and not line.startswith('#')]
            assert len(lines)==1
            fields=[part.strip() for part in lines[0].split(',')]
            assert int(fields[-2])==expected_bytes and fields[-1]==frame['outputSha256']==hash_file(raw)[0]
            png=r.directory/frame['displayProxy']['basename'];data=png.read_bytes()
            assert data[:8]==b'\x89PNG\r\n\x1a\n' and data[12:16]==b'IHDR' and struct.unpack('>II',data[16:24])==(w,h)
            assert not frame['displayProxy']['analysisSource']
            if name=='image-measurements':
                y=raw.read_bytes()[::3] if expected_fmt=='rgb24' else raw.read_bytes()[:w*h];statistics=frame['statistics'];assert statistics['component']==('red' if expected_fmt=='rgb24' else 'Y') and statistics['sampleCount']==len(y)
                assert statistics['mean']==sum(y)/len(y) and sum(statistics['histogram256'])==w*h
            results.append({'analyzer':name,'format':expected_fmt,'passed':True,'sourceSha256':hash_file(source)[0],'nativeSha256':frame['outputSha256'],'nativeBytes':expected_bytes,'displayProxy':str(png),'report':report,'commands':r.commands})
    assert hash_file(a.source)==original_identity and hash_file(a.png_source)==png_identity
    print(json.dumps({'implementationSha256':inv.implementation,'environmentSha256':inv.environment,'isolationProof':inv.isolation_proof,'fixtureGeneration':generate.commands,'results':results},indent=2))
if __name__=='__main__':main()
