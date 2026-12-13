"""Pinned C2PA0.91.1 read-only C-API adapter; executed ONLY inside sandbox."""
import ctypes,json,os,sys
MAX_JSON=4*1024**2

def main():
    lib=ctypes.CDLL(sys.argv[1]);path=sys.argv[2]
    pointer=ctypes.c_void_p
    for name,args,ret in (
      ('c2pa_load_settings',[ctypes.c_char_p,ctypes.c_char_p],ctypes.c_int),
      ('c2pa_reader_from_stream',[ctypes.c_char_p,pointer],pointer),
      ('c2pa_reader_json',[pointer],pointer),('c2pa_error',[],pointer),
      ('c2pa_release_stream',[pointer],None),('c2pa_free',[pointer],ctypes.c_int)):
        fn=getattr(lib,name);fn.argtypes=args;fn.restype=ret
    # Explicitly offline; syscall sandbox separately denies every socket family.
    settings={'verify':{'verify_after_reading':True,'ocsp_fetch':False,'remote_manifest_fetch':False}}
    if lib.c2pa_load_settings(json.dumps(settings).encode(),b'json')!=0:raise RuntimeError('Pinned offline C2PA settings rejected')
    reader_type=ctypes.CFUNCTYPE(ctypes.c_ssize_t,pointer,pointer,ctypes.c_ssize_t)
    seeker_type=ctypes.CFUNCTYPE(ctypes.c_ssize_t,pointer,ctypes.c_ssize_t,ctypes.c_int)
    writer_type=reader_type;flusher_type=ctypes.CFUNCTYPE(ctypes.c_int,pointer)
    lib.c2pa_create_stream.argtypes=[pointer,reader_type,seeker_type,writer_type,flusher_type];lib.c2pa_create_stream.restype=pointer
    def string(ptr):
        if not ptr:return None
        try:
            # Bound scanning/copy; library allocations are also RLIMIT_AS bounded.
            length=0
            while length<MAX_JSON and ctypes.c_ubyte.from_address(ptr+length).value:length+=1
            if length==MAX_JSON:raise RuntimeError('C2PA JSON exceeds4MiB')
            return ctypes.string_at(ptr,length).decode('utf-8',errors='strict')
        finally:lib.c2pa_free(ptr)
    with open(path,'rb',buffering=0) as f:
        magic=f.read(64);f.seek(0)
        mp4=magic[4:8]==b'ftyp' and magic[8:12] in (b'isom',b'iso2',b'mp41',b'mp42',b'qt  ',b'M4V ')
        mime=b'image/jpeg' if magic.startswith(b'\xff\xd8\xff') else b'image/png' if magic.startswith(b'\x89PNG\r\n\x1a\n') else b'image/webp' if magic.startswith(b'RIFF') and magic[8:12]==b'WEBP' else b'video/mp4' if mp4 else None
        if mime is None:raise RuntimeError('Unsupported C2PA input signature; no extension-based assumption')
        @reader_type
        def read(_ctx,destination,length):
            try:
                if length<0 or length>16*1024**2:return -1
                data=f.read(length);ctypes.memmove(destination,data,len(data));return len(data)
            except OSError:return -1
        @seeker_type
        def seek(_ctx,offset,mode):
            try:
                if mode not in (0,1,2):return -1
                return f.seek(offset,mode)
            except OSError:return -1
        @writer_type
        def write(_ctx,_source,_length):return -1
        @flusher_type
        def flush(_ctx):return 0
        stream=lib.c2pa_create_stream(None,read,seek,write,flush)
        if not stream:raise RuntimeError('C2PA stream allocation failed')
        try:
            reader=lib.c2pa_reader_from_stream(mime,stream)
            if reader:
                try:raw=string(lib.c2pa_reader_json(reader));result={'reader':json.loads(raw),'error':None}
                finally:lib.c2pa_free(reader)
            else:result={'reader':None,'error':string(lib.c2pa_error())}
        finally:lib.c2pa_release_stream(stream)
    print(json.dumps({'schema':'c2pa-offline-read/v1','referenceVersion':'0.91.1','formatObserved':mime.decode(),'network':'denied','trustAnchors':'not-configured',**result},separators=(',',':'),allow_nan=False))
if __name__=='__main__':main()
