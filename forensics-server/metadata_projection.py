"""Prospective v2 host-context avoidance. Original embedded values stay evidence.

The command uses the already admitted exact source file, with a logical relative
argument. This module neither sanitizes embedded declarations nor rewrites v1.
"""
from protocol import Refusal
from metadata_comparisons import metadata_disagreements

SOURCE_INVOCATION = {'version':'source-relative/v1','argument':'{source}','workingDirectory':'{source-parent}'}
EXIFTOOL_ARGUMENTS = ['-config','','-json','-G1','-struct','-n','-a','--System:all']
PROBE_PREFIX = ['-v','error','-threads','1','-max_alloc','67108864','-max_pixels','16777216','-protocol_whitelist','file,pipe']
# Only FORMAT scalar fields need an allowlist: bare format would include the
# private host filename. Nested tags and ordinary stream/program/chapter
# observations are retained, including declarations that may themselves be private.
FORMAT_FIELDS = ['nb_streams','nb_programs','format_name','format_long_name','start_time','duration','size','bit_rate','probe_score']
HEADER_ENTRIES = 'format='+','.join(FORMAT_FIELDS)+':format_tags:stream:program:chapter'
PACKET_ENTRIES = 'packet'
NORMALIZATION = 'System filesystem pseudo-tags excluded at extraction; SourceFile is a logical locator; embedded declarations, File/ExifTool parser properties and Composite-derived facts are separate.'
COVERAGE = 'bounded initial packet sample; not an exhaustive structural validation'
METADATA_LIMITATIONS = [
    'Missing metadata alone is not suspicious.',
    'Embedded dates/GPS/software fields are untrusted declarations; no trust in acquisition time.',
    'Only six explicit EXIF/XMP property families are compared; missing or incomparable declarations are not contradictions.',
    'Host-context avoidance is not anonymization: embedded declarations can contain private names, paths, locations and dates.',
    'SourceFile is the content-addressed logical filename supplied to the parser, not an original filename, acquisition time or capture fact.',
    'File and ExifTool properties are parser observations; Composite values are derived facts, not independent embedded declarations.',
]
CONTAINER_LIMITATIONS = [
    'Encoder/muxer strings are reported metadata, not proof of origin.',
    'Trailing bytes and complete GOP behavior are not certified by this bounded sample.',
    'Format filename is excluded at extraction; retained embedded tags are untrusted declarations and are not anonymized.',
    'Reported stream counts, durations and frame counts are declarations or parser properties, not independently verified capture measurements.',
]

def input_identity(source):
    return {key:source[key] for key in ('evidenceId','sha256','byteLength')}

def header_arguments(path):
    return [*PROBE_PREFIX,'-show_format','-show_streams','-show_programs','-show_chapters','-show_entries',HEADER_ENTRIES,'-of','json',path]

def packet_arguments(path,max_packets):
    return [*PROBE_PREFIX,'-read_intervals','%+#'+str(max_packets),'-show_packets','-show_entries',PACKET_ENTRIES,'-of','json',path]

def metadata_report(raw,source,logical_name):
    if (not isinstance(raw,list) or len(raw)!=1 or not isinstance(raw[0],dict)
            or raw[0].get('SourceFile')!='./'+logical_name):
        raise Refusal('metadata-source-identity','Metadata source echo differs from the admitted logical source')
    embedded=[];parser=[];composite=[]
    for row in raw:
        e={};p={};c={}
        for key,value in row.items():
            if key=='SourceFile':continue
            group,separator,_=key.partition(':')
            if group=='System':raise Refusal('metadata-host-context','Parser emitted excluded filesystem pseudo-tags')
            if not separator:raise Refusal('metadata-group-missing','Metadata field lacks its frozen family-1 group')
            (p if group in ('File','ExifTool') else c if group=='Composite' else e)[key]=value
        embedded.append(e);parser.append(p);composite.append(c)
    return {'schema':'forensic-metadata/v2','method':'metadata/v2','input':input_identity(source),
            'logicalSource':{'kind':'content-addressed-basename-echo','value':logical_name},
            'raw':raw,'normalized':embedded,'parserProperties':parser,'compositeDerived':composite,
            'metadataComparisons':metadata_disagreements(embedded),'normalization':NORMALIZATION}

def container_report(header,packets,source,max_packets):
    if (not isinstance(header,dict) or not isinstance(packets,dict)
            or not isinstance(header.get('format',{}),dict)
            or set(header.get('format',{}))-set(FORMAT_FIELDS)-{'tags'}):
        raise Refusal('container-host-context','Container format differs from the frozen scalar/tag projection')
    return {'schema':'forensic-container/v2','method':'container/v2','input':input_identity(source),
            'container':header,'packetSample':packets,'packetSampleLimit':max_packets,'coverage':COVERAGE}
