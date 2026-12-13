"""Exact native fixture assertions through real registered analyzer + sandbox."""
import argparse,json,pathlib,sys,tempfile,threading,uuid
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]))
from runtime import Inventory,Runner,hash_file
from protocol import resources
from analyzers import analyze

def main():
    p=argparse.ArgumentParser();p.add_argument('--capsule',required=True);p.add_argument('--fixture-dir',required=True);a=p.parse_args()
    fixture=pathlib.Path(a.fixture_dir);expected=json.loads((fixture/'native-manifest.json').read_text());source=fixture/expected['filename']
    assert hash_file(source)==(expected['sha256'],expected['byteLength'])
    inv=Inventory(a.capsule)
    if inv.reason:raise RuntimeError(inv.reason)
    with tempfile.TemporaryDirectory(prefix='forensics-native-proof-') as root:
        req={'analyzer':{'id':'image-measurements'},'resources':resources('image-measurements'),'parameters':{'streamIndex':0,'frameOrdinals':[0,1,2,3,4]},'inputs':[{'evidenceId':str(uuid.uuid4())}]}
        r=Runner(inv,req,pathlib.Path(root)/'scratch'/str(uuid.uuid4())/'outputs',threading.Event(),lambda _:None)
        findings,limits=analyze(r,str(source));report=json.loads((r.directory/'report.json').read_text());frames=report['frames']
        assert [f['outputSha256'] for f in frames]==expected['nativeFrameSha256']
        assert [f['pts'] for f in frames]==expected['pts']
        assert all(f['nativePixelFormat']=='yuv420p10le' and f['bitDepth']==10 and f['timeBaseNumerator']=='1' and f['timeBaseDenominator']=='12288' for f in frames)
        assert [x['equal'] for x in report['nativeDuplicateComparisons']]==[True,True,False,False]
        assert report['selectedCadence'][0]['presentationDeltaSeconds']=={'numerator':'1','denominator':'24'}
        assert report['selectedCadence'][1]['presentationDeltaSeconds']=={'numerator':'1','denominator':'12'}
        assert report['sceneChangeCues'][0]['normalizedMeanAbsoluteDifference']==0
        assert report['sceneChangeCues'][2]['normalizedMeanAbsoluteDifference']>0
        assert all(sum(f['statistics']['histogram256'])==32*24 for f in frames)
        assert all(f['statistics']['maximum']>255 for f in frames)
        assert len(r.outputs())==17 # Six command diagnostics, ten frame artifacts, one report.
        assert all(c['maxResidentBytes']>0 and c['cpuUserSeconds']>=0 for c in r.commands)
        print(json.dumps({'passed':True,'implementationSha256':inv.implementation,'environmentSha256':inv.environment,'isolationProof':inv.isolation_proof,'report':report,'commands':r.commands,'outputs':r.outputs()},indent=2))
if __name__=='__main__':main()
