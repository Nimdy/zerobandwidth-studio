#!/usr/bin/env python3
"""Generate one small owned JPEG corpus; no application or network operations."""
import datetime
import hashlib
import json
import os
from pathlib import Path
import sys

from PIL import Image, features
import PIL
import PIL._imaging

TASK = Path('/home/user/.local/share/zerobandwidth/forensics-f6-jpeg-inspection-20261026')
OUT = TASK / 'corpus'
LUMA = [16,11,10,16,24,40,51,61,12,12,14,19,26,58,60,55,14,13,16,24,40,57,69,56,14,17,22,29,51,87,80,62,18,22,37,56,68,109,103,77,24,35,55,64,81,104,113,92,49,64,78,87,103,121,120,101,72,92,95,98,112,100,103,99]
CHROMA = [17,18,24,47,99,99,99,99,18,21,26,66,99,99,99,99,24,26,56,99,99,99,99,99,47,66,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99]
Q90 = [[max(1, min(255, (value * 20 + 50) // 100)) for value in row] for row in [LUMA, CHROMA]]
COMMENT = b'Owned F6 metadata-only COM control; no pixel or entropy change.'

def sha(raw):
    return hashlib.sha256(raw).hexdigest()

def record(path):
    raw = path.read_bytes()
    return {'basename': path.name, 'sha256': sha(raw), 'byteLength': len(raw)}

def json_new(path, value):
    with path.open('x') as output:
        json.dump(value, output, sort_keys=True, indent=2)
        output.write('\n')
    path.chmod(0o600)

def save_new(image, name, **settings):
    with (OUT / name).open('xb') as output:
        image.save(output, **settings)

def main():
    assert os.environ.get('ZB_CPU_DEVICE_FENCE') == 'landlock-device-tools/v2'
    assert not OUT.exists()
    OUT.mkdir(mode=0o700)
    expectations = {
        'schema': 'forensics-jpeg-owned-fixture-truth/v1',
        'declaredBeforeEncoding': True,
        'claim': 'Descriptive JPEG structure only; no tampering or recompression inference.',
        'source': {'kind': 'owned deterministic RGB raster, not a camera capture', 'width': 64, 'height': 48,
                   'pixelFormula': 'R=(7*x+3*y)%256; G=(5*y+(x//8)*37)%256; B=((x^y)*11)%256'},
        'tablesNaturalOrder': {'annexKEquivalentQ50': [LUMA, CHROMA], 'scaledQ90': Q90},
        'tableOrigin': 'Explicit fixed IJG/ITU-T T.81 Annex K example table constants; q90=(base*20+50)//100 clipped to [1,255]. No table is estimated from parser output.',
        'encoding': {'componentCount': 3, 'samplePrecision': 8, 'subsampling': '4:2:0',
                     'componentSamplingFactors': [[2,2],[1,1],[1,1]], 'quantizationAssignments': [0,1,1]},
        'cases': {
            'original-q50.jpg': {'width':64,'height':48,'frameMarker':'SOF0','tables':'annexKEquivalentQ50','parent':'source-rgb.png','transform':'encode explicit tables, subsampling=2, progressive=False'},
            'quality90.jpg': {'width':64,'height':48,'frameMarker':'SOF0','tables':'scaledQ90','parent':'source-rgb.png','transform':'encode explicit q90 tables, subsampling=2, progressive=False'},
            'reencoded-q90.jpg': {'width':64,'height':48,'frameMarker':'SOF0','tables':'scaledQ90','parent':'original-q50.jpg','transform':'decode original, reencode explicit q90 tables; descriptive tables match direct quality90 despite different history'},
            'resized-32x24-q50.jpg': {'width':32,'height':24,'frameMarker':'SOF0','tables':'annexKEquivalentQ50','parent':'original-q50.jpg','transform':'decode, nearest-neighbor resize to32x24, encode same explicit tables'},
            'metadata-comment.jpg': {'width':64,'height':48,'frameMarker':'SOF0','tables':'annexKEquivalentQ50','parent':'original-q50.jpg','transform':'insert one COM immediately after SOI; all original bytes retained in order','pixelEntropyBytesUnchanged':True},
            'identical-copy.jpg': {'width':64,'height':48,'frameMarker':'SOF0','tables':'annexKEquivalentQ50','parent':'original-q50.jpg','transform':'exact byte copy; deterministic negative control'},
            'progressive-q50.jpg': {'width':64,'height':48,'frameMarker':'SOF2','tables':'annexKEquivalentQ50','parent':'source-rgb.png','transform':'encode explicit tables, subsampling=2, progressive=True','multipleScans':True},
            'source-rgb.png': {'width':64,'height':48,'format':'PNG','jpegResult':'NOT_APPLICABLE','transform':'lossless PNG of owned raster; unsupported JPEG input'},
            'truncated.jpg': {'parent':'original-q50.jpg','transform':'remove final16bytes including EOI','jpegResult':'refuse malformed/truncated input'},
        },
        'negativeControlRelationships': [
            'identical-copy.jpg is byte-identical to original-q50.jpg',
            'metadata-comment.jpg preserves all preexisting marker and entropy bytes',
            'quality90.jpg and reencoded-q90.jpg have the same declared tables and geometry despite differing compression history',
        ],
    }
    json_new(OUT / 'DECLARED_EXPECTATIONS.json', expectations)
    pixels = bytes(channel for y in range(48) for x in range(64) for channel in ((7*x+3*y)%256,(5*y+(x//8)*37)%256,((x^y)*11)%256))
    image = Image.frombytes('RGB', (64,48), pixels)
    save_new(image, 'source-rgb.png', format='PNG', optimize=False, compress_level=9)
    baseline = {'format':'JPEG','qtables':[LUMA,CHROMA],'subsampling':2,'optimize':False,'progressive':False}
    save_new(image, 'original-q50.jpg', **baseline)
    save_new(image, 'quality90.jpg', **{**baseline,'qtables':Q90})
    save_new(image, 'progressive-q50.jpg', **{**baseline,'progressive':True})
    with Image.open(OUT / 'original-q50.jpg') as decoded:
        decoded.load()
        save_new(decoded, 'reencoded-q90.jpg', **{**baseline,'qtables':Q90})
        save_new(decoded.resize((32,24),Image.Resampling.NEAREST), 'resized-32x24-q50.jpg', **baseline)
    raw = (OUT / 'original-q50.jpg').read_bytes()
    for name, content in [('identical-copy.jpg',raw),('metadata-comment.jpg',raw[:2]+b'\xff\xfe'+(len(COMMENT)+2).to_bytes(2,'big')+COMMENT+raw[2:]),('truncated.jpg',raw[:-16])]:
        with (OUT/name).open('xb') as output:
            output.write(content)
    checks = {}
    for name, expected in expectations['cases'].items():
        if not name.endswith('.jpg') or name=='truncated.jpg':
            continue
        with Image.open(OUT/name) as decoded:
            decoded.load()
            tables = [decoded.quantization[k] for k in sorted(decoded.quantization)]
            wanted = expectations['tablesNaturalOrder'][expected['tables']]
            assert decoded.size==(expected['width'],expected['height'])
            assert tables==wanted, (name,'independent libjpeg table readback differs')
            progressive = bool(decoded.info.get('progressive') or decoded.info.get('progression'))
            assert progressive==(expected['frameMarker']=='SOF2')
            checks[name]={'fullyDecoded':True,'dimensions':list(decoded.size),'tablesMatchDeclaredTruth':True,'progressiveMatchesDeclaredTruth':True,'samplingLayers':[list(row) for row in decoded.layer]}
    assert raw==(OUT/'identical-copy.jpg').read_bytes()
    assert raw[:2]+(OUT/'metadata-comment.jpg').read_bytes()[len(COMMENT)+6:]==raw
    manifest = {
        'schema':'forensics-jpeg-owned-corpus/v1',
        'createdAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),
        'generator':record(Path(__file__)),
        'truth':record(OUT/'DECLARED_EXPECTATIONS.json'),
        'ownedRGBSHA256':sha(pixels),
        'encoder':{'pythonVersion':sys.version,'pythonExecutable':record(Path(sys.executable).resolve()),'pillowVersion':PIL.__version__,'pillowImagingExtension':record(Path(PIL._imaging.__file__)),'libjpegVersion':features.version_codec('jpg')},
        'fixtures':[record(OUT/name) for name in expectations['cases']],
        'lineage':expectations['cases'],
        'independentLibraryReadback':checks,
        'newJPEGAnalyzerImported':False,'GPUJobs':0,'applicationEndpointsUsed':0,'productionWrites':False,
        'noPopulationDetectionRateClaimed':True,
    }
    json_new(OUT/'CORPUS_MANIFEST.json',manifest)
    print(json.dumps({'corpus':str(OUT),'mediaFiles':len(manifest['fixtures']),'manifest':record(OUT/'CORPUS_MANIFEST.json'),'truth':manifest['truth'],'pillowVersion':PIL.__version__,'libjpegVersion':features.version_codec('jpg'),'decodedJPEGs':len(checks)}))

if __name__=='__main__':
    main()
