#!/usr/bin/env python3
"""
Download the real roads and railways of Amalsad - Bilimora: Overture Maps transportation
segments (from OpenStreetMap, ODbL) inside the ground's area, from Overture's public S3 bucket.
Only the Parquet row groups whose bounding boxes overlap the area are read.

  python3 tools/map/extract.py        -> tools/map/cache/segments.parquet (git-ignored)
"""
import os, sys
from concurrent.futures import ThreadPoolExecutor
import pyarrow as pa, pyarrow.compute as pc, pyarrow.fs as pafs, pyarrow.parquet as pq

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'terrain'))
from build import WEST, EAST, SOUTH, NORTH  # noqa: E402  the ground's area

PAD = 0.005
W, E, S, N = WEST - PAD, EAST + PAD, SOUTH - PAD, NORTH + PAD
RELEASE = '2026-12-16.0'
COLS = ['id', 'geometry', 'subtype', 'class', 'subclass', 'names', 'road_flags', 'road_surface', 'width_rules', 'level_rules', 'connectors']
CACHE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'cache')
fs = pafs.S3FileSystem(anonymous=True, region='us-west-2', request_timeout=120, connect_timeout=30)
ROOT = f'overturemaps-us-west-2/release/{RELEASE}/theme=transportation/type=segment'


def stat(md, rg, name):
    r = md.row_group(rg)
    for c in range(r.num_columns):
        if r.column(c).path_in_schema == name:
            return r.column(c).statistics


def scan(path):
    f = pq.ParquetFile(path, filesystem=fs)
    md = f.metadata
    hits = []
    for rg in range(md.num_row_groups):
        a, b, c, d = (stat(md, rg, f'bbox.{k}') for k in ('xmin', 'xmax', 'ymin', 'ymax'))
        if a is not None and a.has_min_max and a.min <= E and b.max >= W and c.min <= N and d.max >= S:
            hits.append(rg)
    if not hits:
        return None
    t = f.read_row_groups(hits, columns=COLS + ['bbox'])
    bb = t.column('bbox')
    g = lambda k: pc.struct_field(bb, k)
    m = pc.and_(pc.and_(pc.less_equal(g('xmin'), E), pc.greater_equal(g('xmax'), W)), pc.and_(pc.less_equal(g('ymin'), N), pc.greater_equal(g('ymax'), S)))
    t = t.filter(m)
    return t if t.num_rows else None


def main():
    os.makedirs(CACHE, exist_ok=True)
    files = [i.path for i in fs.get_file_info(pafs.FileSelector(ROOT)) if i.type == pafs.FileType.File]
    print(len(files), 'files')
    with ThreadPoolExecutor(8) as ex:
        parts = [t for t in ex.map(scan, files) if t is not None]
    t = pa.concat_tables(parts)
    pq.write_table(t, os.path.join(CACHE, 'segments.parquet'))
    print(t.num_rows, 'segments ->', os.path.join(CACHE, 'segments.parquet'))


if __name__ == '__main__':
    main()
