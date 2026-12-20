# Step 1 of the real map: download the Overture Maps features (OpenStreetMap-based roads and
# rail, water, land, land use and building footprints) inside the map bounds from the public
# Overture bucket on S3. Only the Parquet row groups whose bbox statistics overlap the bounds
# are read, so each theme takes seconds. Needs: pip install pyarrow
# Usage: python3 tools/realmap/extract.py [theme ...]   (writes tools/realmap/cache/*.parquet,
# git-ignored; with no themes, all of them)
import os, sys, time
from concurrent.futures import ThreadPoolExecutor
import pyarrow as pa, pyarrow.compute as pc, pyarrow.fs as pafs, pyarrow.parquet as pq

# a little wider than the playable bounds in build.py
W, S, E, N = 72.60, 20.72, 73.09, 21.23
RELEASE = '2026-12-16.0'
THEMES = {
    'roads': ('transportation/type=segment', 'id,geometry,subtype,class,subclass,names,routes,road_flags,road_surface,width_rules,level_rules,connectors,access_restrictions'),
    'buildings': ('buildings/type=building', 'id,geometry,height,num_floors,class,subtype'),
    'lu': ('base/type=land_use', 'id,geometry,subtype,class,names'),
    'water': ('base/type=water', 'id,geometry,subtype,class,names'),
    'land': ('base/type=land', 'id,geometry,subtype,class'),
}
CACHE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'cache')

fs = pafs.S3FileSystem(anonymous=True, region='us-west-2', request_timeout=120, connect_timeout=30)
rel = f'overturemaps-us-west-2/release/{RELEASE}'


def files_of(theme):
    return [i.path for i in fs.get_file_info(pafs.FileSelector(f'{rel}/theme={theme}')) if i.type == pafs.FileType.File]


def stat(md, rg, name):
    r = md.row_group(rg)
    for c in range(r.num_columns):
        col = r.column(c)
        if col.path_in_schema == name:
            return col.statistics


def scan(path, cols):
    try:
        f = pq.ParquetFile(path, filesystem=fs)
        md = f.metadata
        hits = []
        for rg in range(md.num_row_groups):
            a, b, c, d = (stat(md, rg, f'bbox.{k}') for k in ('xmin', 'xmax', 'ymin', 'ymax'))
            if a is None or not a.has_min_max:
                continue
            if a.min <= E and b.max >= W and c.min <= N and d.max >= S:
                hits.append(rg)
        if not hits:
            return None
        t = f.read_row_groups(hits, columns=cols + ['bbox'])
        bb = t.column('bbox')
        f = lambda k: pc.struct_field(bb, k)
        m = pc.and_(pc.and_(pc.less_equal(f('xmin'), E), pc.greater_equal(f('xmax'), W)), pc.and_(pc.less_equal(f('ymin'), N), pc.greater_equal(f('ymax'), S)))
        t = t.filter(m)
        return t if t.num_rows else None
    except Exception as e:  # noqa: BLE001
        print('ERR', path, e, file=sys.stderr)
        return None


if __name__ == '__main__':
    os.makedirs(CACHE, exist_ok=True)
    want = sys.argv[1:] or list(THEMES)
    for name, (theme, cols) in THEMES.items():
        if name not in want:
            continue
        t0 = time.time()
        cl = cols.split(',')
        with ThreadPoolExecutor(16) as ex:
            parts = [p for p in ex.map(lambda path: scan(path, cl), files_of(theme)) if p is not None]
        tab = pa.concat_tables(parts) if parts else None
        print(name, 'rows', tab.num_rows if tab else 0, 'in', round(time.time() - t0), 's')
        if tab:
            pq.write_table(tab, os.path.join(CACHE, f'{name}.parquet'))
