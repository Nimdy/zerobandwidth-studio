"""Write-only serialization adapter for the frozen F5 CPU entry point.

The capsule pins this script and the unchanged child/dependencies. Only the
child's three local module bindings are replaced; numerical operations and
library module objects remain untouched. Runner owns/precreates the files and
independently rehashes them after this process exits.
"""
import hashlib
import importlib.util
import io
import os
import pathlib
import resource
import stat
import sys


MAX_FILE_BYTES = 32 * 1024**2
FROZEN_SOURCES = {
    'spatial_child.py': 'aa78eda8517be43e390308eb82cef7a679617d96f29aa134794d383f3b28fd80',
    'spatial_io.py': '0f03b2e2c5b2e1dcfc0c9f015d52b685a878c1af8d4a90e8b11e28fcc7d222e2',
    'spatial_dataset.py': '9347674f51de060ae4763d93df164f5c2b7b7c9836ba4424eaf85f8260f3a87a',
    'spatial_math.py': '8dbc723d24eda9bf3487fb3c0497099d30f0f98544b7cc094e37de08c6b2944c',
}


def load_child():
    root = pathlib.Path(__file__).resolve().parents[1]
    sources = {}
    for name, expected in FROZEN_SOURCES.items():
        raw = (root / name).read_bytes()
        if len(raw) > 1024**2 or hashlib.sha256(raw).hexdigest() != expected:
            raise ValueError('Frozen spatial CPU source changed: ' + name)
        sources[name] = raw
    path = root / 'spatial_child.py'
    spec = importlib.util.spec_from_file_location('_frozen_spatial_output_child', path)
    child = importlib.util.module_from_spec(spec)
    exec(compile(sources['spatial_child.py'], str(path), 'exec'), child.__dict__)
    return child


def current_file_limit():
    soft, hard = resource.getrlimit(resource.RLIMIT_FSIZE)
    limits = [MAX_FILE_BYTES, *(n for n in (soft, hard) if n != resource.RLIM_INFINITY)]
    limit = min(limits)
    if limit <= 0:
        raise ValueError('No remaining CPU file-size allowance')
    return limit


class BoundedBuffer(io.BytesIO):
    """Seekable serialization, including ZIP header rewrites, without file I/O."""
    def __init__(self, maximum):
        super().__init__()
        self.maximum = maximum

    def write(self, data):
        if self.tell() + memoryview(data).nbytes > self.maximum:
            raise ValueError('Serialized spatial output exceeds existing file limit')
        return super().write(data)

    def seek(self, offset, whence=io.SEEK_SET):
        previous = self.tell()
        position = super().seek(offset, whence)
        if position > self.maximum:
            super().seek(previous)
            raise ValueError('Spatial serializer seek exceeds existing file limit')
        return position

    def truncate(self, size=None):
        if (self.tell() if size is None else size) > self.maximum:
            raise ValueError('Spatial serializer truncate exceeds existing file limit')
        return super().truncate(size)


def output_types(request, paths, frozen_io):
    action = request['action']
    if action == 'spatial-dataset':
        return {'dataset.json': 'application/json', 'training.json': 'application/json', 'coverage.json': 'application/json'}
    if action == 'scene-consistency':
        names = {'consistency.json': 'application/json', 'persistent-residuals.json': 'application/json'}
        if request['parameters']['policy'].get('version') == 'scene-consistency-policy/v2':
            names['instrument-finding.json'] = 'application/json'
        return names
    if action != 'spatial-evaluate':
        raise ValueError('Unsupported write-only CPU spatial action')
    render = frozen_io.read_json(paths[request['parameters']['renderSha256']])
    if not isinstance(render.get('views'), list) or not 1 <= len(render['views']) <= 6:
        raise ValueError('Spatial evaluation view count exceeds fixed output contract')
    result = {'evaluation.json': 'application/json'}
    for index in range(len(render['views'])):
        prefix = f'view-{index:03d}'
        result.update({prefix + '-residual.png': 'image/png', prefix + '-mask.png': 'image/png',
                       prefix + '-residual.npz': 'application/x-npz', prefix + '-localization.json': 'application/json'})
    return result


def file_identity(info):
    return info.st_dev, info.st_ino, info.st_uid, info.st_gid, info.st_mode, info.st_nlink


class OutputWriter:
    def __init__(self, destination, media_types, maximum=None):
        self.destination = pathlib.Path(destination)
        if not self.destination.is_absolute() or '..' in self.destination.parts:
            raise ValueError('Spatial output directory must be absolute and lexical')
        self.maximum = current_file_limit() if maximum is None else min(maximum, current_file_limit())
        if type(self.maximum) is not int or self.maximum <= 0:
            raise ValueError('Invalid spatial file allowance')
        self.media_types = dict(media_types)
        self.identities = {}
        self.committed = {}
        for name in self.media_types:
            if not isinstance(name, str) or not name or name.startswith('.') or '/' in name or '\\' in name:
                raise ValueError('Invalid exact spatial output basename')
            info = os.stat(self.destination / name, follow_symlinks=False)
            self._regular(info)
            if info.st_size != 0:
                raise ValueError('Spatial output was not precreated empty')
            self.identities[name] = file_identity(info)

    @staticmethod
    def _regular(info):
        if (not stat.S_ISREG(info.st_mode) or stat.S_IMODE(info.st_mode) != 0o600 or
                info.st_nlink != 1 or info.st_uid != os.getuid() or info.st_gid != os.getgid()):
            raise ValueError('Spatial output must be an exact private owned regular leaf')

    def _name(self, path, media_type):
        path = pathlib.Path(path)
        name = path.name
        if path != self.destination / name or self.media_types.get(name) != media_type:
            raise ValueError('Spatial output path or media type is not declared')
        return name

    def serialize(self, path, media_type, serializer):
        name = self._name(path, media_type)
        if name in self.committed:
            raise ValueError('Spatial output already committed')
        with BoundedBuffer(self.maximum) as buffer:
            serializer(buffer)
            with buffer.getbuffer() as data:
                digest = hashlib.sha256(data).hexdigest()
                self._write(name, data)
                record = {'basename': name, 'sha256': digest, 'byteLength': data.nbytes, 'mediaType': media_type}
            self.committed[name] = record

    def _write(self, name, data):
        path = self.destination / name
        before = os.stat(path, follow_symlinks=False)
        if file_identity(before) != self.identities[name] or before.st_size != 0:
            raise ValueError('Spatial output identity changed before write')
        # NONBLOCK makes a substituted FIFO harmless before the fstat check.
        fd = os.open(path, os.O_WRONLY | os.O_CLOEXEC | os.O_NOFOLLOW | os.O_NONBLOCK)
        primary = None
        try:
            opened = os.fstat(fd)
            self._regular(opened)
            if file_identity(opened) != self.identities[name] or opened.st_size != 0:
                raise ValueError('Spatial output opened identity differs')
            offset = 0
            while offset < data.nbytes:
                # Release the slice even when a traceback or observer retains
                # the write arguments; buffer cleanup must not mask that error.
                with data[offset:] as chunk:
                    written = os.write(fd, chunk)
                if written <= 0:
                    raise OSError('Spatial output write made no progress')
                offset += written
            os.fsync(fd)
            final = os.fstat(fd)
            if (file_identity(final) != self.identities[name] or final.st_size != data.nbytes or
                    file_identity(os.stat(path, follow_symlinks=False)) != self.identities[name]):
                raise ValueError('Spatial output identity or length changed during write')
        except BaseException as error:
            primary = error
            raise
        finally:
            try:
                os.close(fd)
            except OSError as error:
                if primary is None:
                    raise
                primary.add_note('Spatial output close also failed: ' + str(error))

    def blob(self, path, media_type):
        name = self._name(path, media_type)
        if name not in self.committed:
            raise ValueError('Spatial output metadata requested before committed write')
        return dict(self.committed[name])

    def finish(self):
        if self.committed.keys() != self.media_types.keys():
            raise ValueError('Frozen child did not write every declared spatial output')


class Delegate:
    def __init__(self, original):
        self.original = original

    def __getattr__(self, name):
        return getattr(self.original, name)


class ArrayFacade(Delegate):
    def __init__(self, original, writer):
        super().__init__(original)
        self.writer = writer

    def savez_compressed(self, path, *args, **arrays):
        self.writer.serialize(path, 'application/x-npz', lambda buffer: self.original.savez_compressed(buffer, *args, **arrays))


class ImageOutput:
    def __init__(self, original, writer):
        self.original, self.writer = original, writer

    def save(self, path, format=None, **options):
        if format not in (None, 'PNG') or options:
            raise ValueError('Unexpected frozen PNG serialization options')
        self.writer.serialize(path, 'image/png', lambda buffer: self.original.save(buffer, format='PNG'))


class ImageFacade(Delegate):
    def __init__(self, original, writer):
        super().__init__(original)
        self.writer = writer

    def fromarray(self, *args, **kwargs):
        return ImageOutput(self.original.fromarray(*args, **kwargs), self.writer)


class IoFacade(Delegate):
    def __init__(self, original, writer):
        super().__init__(original)
        self.writer = writer

    def write_json(self, path, value, maximum=MAX_FILE_BYTES):
        data = self.original.encoded(value)
        if len(data) > min(maximum, self.writer.maximum):
            raise ValueError('Spatial JSON output exceeds declared bound; no truncation')
        self.writer.serialize(path, 'application/json', lambda buffer: buffer.write(data))

    def blob(self, path, media_type):
        return self.writer.blob(path, media_type)


def run_child(child, argv):
    if len(argv) < 3 or (len(argv) - 3) % 2:
        raise ValueError('Invalid fixed spatial CPU argument list')
    original = child.io, child.np, child.Image
    request = original[0].read_json(argv[1], 4 * 1024**2)
    pairs = argv[3:]
    paths = dict(zip(pairs[::2], pairs[1::2]))
    if len(paths) * 2 != len(pairs):
        raise ValueError('Duplicate spatial CPU input mapping')
    writer = OutputWriter(argv[2], output_types(request, paths, original[0]))
    previous_argv = sys.argv
    try:
        child.io = IoFacade(original[0], writer)
        child.np = ArrayFacade(original[1], writer)
        child.Image = ImageFacade(original[2], writer)
        sys.argv = list(argv)
        child.main()
        writer.finish()
    finally:
        child.io, child.np, child.Image = original
        sys.argv = previous_argv
    return writer.committed


def main():
    run_child(load_child(), sys.argv)


if __name__ == '__main__':
    main()
