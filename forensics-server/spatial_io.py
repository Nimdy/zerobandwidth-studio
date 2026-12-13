"""Small closed scientific artifact I/O shared by isolated spatial children."""
import hashlib
import json
import math
import pathlib
import zipfile
import numpy as np
from PIL import Image


def clean(value):
    if isinstance(value,np.ndarray):return clean(value.tolist())
    if isinstance(value,np.generic):return clean(value.item())
    if isinstance(value,dict):return {str(k):clean(v) for k,v in value.items()}
    if isinstance(value,(tuple,list)):return [clean(v) for v in value]
    if isinstance(value,float):
        if not math.isfinite(value):raise ValueError('Non-finite spatial report value')
        return 0 if value==0 else value
    if value is None or isinstance(value,(str,bool,int)):return value
    raise ValueError('Unsupported spatial report value type')


def encoded(value):return json.dumps(clean(value),sort_keys=True,separators=(',',':'),ensure_ascii=False,allow_nan=False).encode()


def read_json(path,maximum=32*1024**2):
    path=pathlib.Path(path)
    if path.stat().st_size>maximum:raise ValueError('Spatial JSON exceeds declared bound')
    return json.loads(path.read_bytes(),parse_constant=lambda x:(_ for _ in ()).throw(ValueError('Non-finite JSON')))


def write_json(path,value,maximum=32*1024**2):
    data=encoded(value)
    if len(data)>maximum:raise ValueError('Spatial JSON output exceeds declared bound; no truncation')
    pathlib.Path(path).write_bytes(data)


def blob(path,media_type):
    path=pathlib.Path(path)
    return {'basename':path.name,'sha256':hashlib.sha256(path.read_bytes()).hexdigest(),'byteLength':path.stat().st_size,'mediaType':media_type}


def image_rgb(path,width,height):
    with Image.open(path) as image:
        if image.format!='PNG' or image.size!=(width,height) or image.mode!='RGB' or max(width,height)>1024:
            raise ValueError('Prediction/source must be exact same-size RGB PNG without implicit conversion')
        return np.asarray(image).copy()


def load_arrays(path,maximum=128*1024**2):
    # No pickle, object arrays, arbitrary ZIP paths or decompression bombs.
    with zipfile.ZipFile(path) as archive:
        rows=archive.infolist()
        if not rows or len(rows)>64 or sum(x.file_size for x in rows)>maximum or len({x.filename for x in rows})!=len(rows):raise ValueError('Tensor archive exceeds bounded unique entries')
        if any('/' in x.filename or '\\' in x.filename or '..' in x.filename or not x.filename.endswith('.npy') or x.flag_bits&1 for x in rows):raise ValueError('Unsafe tensor archive entry')
    with np.load(path,allow_pickle=False,max_header_size=4096) as archive:
        result={key:archive[key] for key in archive.files}
    if any(a.dtype.kind not in 'fiu' or not np.isfinite(a).all() or a.ndim>4 for a in result.values()):raise ValueError('Unsupported non-finite tensor array')
    return result
