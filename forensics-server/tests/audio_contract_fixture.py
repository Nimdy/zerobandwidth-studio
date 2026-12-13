"""Synthetic contract-fixture bytes for focused Node guards, not native evidence."""
import base64
import hashlib
import json
import pathlib
import struct
import sys
sys.dont_write_bytecode = True
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parent))
import test_audio_inspection as controls
import audio_inspection as audio
request=json.loads(sys.stdin.read())
options=request.get('options',{})
if 'floatBits' in options:
    options['samples']=[[struct.unpack('<f',struct.pack('<I',value))[0] for value in row] for row in options.pop('floatBits')]
config,prefix,header,frames,packets,log=controls.fixture(**options)
config['input']=request['input']
config['methodSourceSha256']=hashlib.sha256(pathlib.Path(audio.__file__).read_bytes()).hexdigest()
if request.get('withoutPos'):
    log=log.replace(b' pos:-1',b'')
report,selected,wav=audio.build_report(config,prefix,header,frames,packets,log)
encoded=lambda value:json.dumps(value,separators=(',',':'),allow_nan=False).encode()
blobs={audio.NAMES['prefixRaw']:prefix,audio.NAMES['selectedRaw']:selected,audio.NAMES['preview']:wav,
       'audio-input.json':encoded(config),'report.json':encoded(report),'command-01.stdout':header,'command-02.stdout':frames,
       'command-03.stdout':packets,'command-04.stderr':log,'command-05.stdout':encoded(report)}
for i in range(1,6):
    for extension in ('stdout','stderr'):blobs.setdefault('command-%02d.%s'%(i,extension),b'')
print(json.dumps({'report':report,'config':config,'blobs':{name:base64.b64encode(value).decode() for name,value in blobs.items()}},separators=(',',':'),allow_nan=False))
