# Step 1 of the real map: download the Overture Maps features (OpenStreetMap-based roads and
# rail, water, land, land use, building footprints, towns and villages, points of interest) inside the map bounds from the public
# Overture bucket on S3. Only the Parquet row groups whose bbox statistics overlap the bounds
# are read, so each theme takes seconds. Needs: pip install pyarrow
# Usage: python3 tools/realmap/extract.py [theme ...]   (writes tools/realmap/cache/*.parquet,
# git-ignored; with no themes, all of them)
import os, sys, time
from concurrent.futures import ThreadPoolExecutor
import pyarrow as pa, pyarrow.compute as pc, pyarrow.fs as pafs, pyarrow.parquet as pq

# a little wider than the playable bounds in build.py (Amalsad - Bilimora)
W, S, E, N = 72.90, 20.73, 73.03, 20.86
RELEASE = '2026-12-16.0'
THEMES = {
    'roads': ('transportation/type=segment', 'id,geometry,subtype,class,subclass,names,routes,road_flags,road_surface,width_rules,level_rules,connectors,access_restrictions'),
    'buildings': ('buildings/type=building', 'id,geometry,height,num_floors,class,subtype'),
    'lu': ('base/type=land_use', 'id,geometry,subtype,class,names'),
    'water': ('base/type=water', 'id,geometry,subtype,class,names'),
    'land': ('base/type=land', 'id,geometry,subtype,class'),
    'divisions': ('divisions/type=division', 'id,geometry,subtype,class,names,population'),
    'pois': ('places/type=place', 'id,geometry,confidence,names,basic_category,taxonomy'),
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


# rasters over the same box, on one lat/lon grid each, saved to cache/rasters.npz:
#  - ESA WorldCover 2021 v200, 10 m land cover (trees, crops, built-up, water, ...);
#  - a cloud-free Sentinel-2 true-colour image (Copernicus Sentinel data, January 2025), 10 m;
#  - Copernicus DEM GLO-30 heights (a surface model: tree tops and roofs included).
# Needs: pip install rasterio
WC_URL = 'https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_N18E072_Map.tif'
S2_URL = 'https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/43/Q/BD/2025/1/S2A_43QBD_20250111_0_L2A/TCI.tif'
DEM_URL = 'https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_N20_00_E072_00_DEM/Copernicus_DSM_COG_10_N20_00_E072_00_DEM.tif'
RES = 1 / 12000  # degrees: WorldCover's own grid, about 9.3 m


def rasters():
    import numpy as np
    import rasterio
    from rasterio.transform import from_origin
    from rasterio.warp import Resampling, reproject
    nx, ny = round((E - W) / RES), round((N - S) / RES)
    dst = from_origin(W, N, RES, RES)
    def warp(url, bands, dtype, how):
        out = np.zeros((len(bands), ny, nx), dtype)
        with rasterio.open(url) as src:
            for k, b in enumerate(bands):
                reproject(rasterio.band(src, b), out[k], dst_transform=dst, dst_crs='EPSG:4326', resampling=how)
        return out
    wc = warp(WC_URL, [1], np.uint8, Resampling.nearest)[0]
    sat = warp(S2_URL, [1, 2, 3], np.uint8, Resampling.bilinear)
    dem = warp(DEM_URL, [1], np.float32, Resampling.bilinear)[0]
    np.savez_compressed(os.path.join(CACHE, 'rasters.npz'), wc=wc, sat=np.moveaxis(sat, 0, -1), dem=dem, west=W, north=N, res=RES)
    print('rasters', wc.shape, 'land cover classes', sorted(set(np.unique(wc).tolist())))


# 1 m canopy height (Meta and World Resources Institute, from Maxar imagery 2018-2020; CC BY 4.0),
# one zoom-9 quadkey tile covers the whole box
CHM_URL = 'https://dataforgood-fb-data.s3.amazonaws.com/forests/v1/alsgedi_global_v6_float/chm/123300113.tif'
# Google Open Buildings 2.5D Temporal (CC BY 4.0): building presence and height at 0.5 m, mid-2023,
# UTM 43N tiles of 12.5 km
OB_URLS = {
    'ob_n.tif': 'https://storage.googleapis.com/open-buildings-temporal-data/v1/geotiffs/3be0c_2023_06_30/tile_htemiR_glpU.tif',
    'ob_s.tif': 'https://storage.googleapis.com/open-buildings-temporal-data/v1/geotiffs/3be0c_2023_06_30/tile__iG-dyZ4H88.tif',
}


def hires():
    """download the canopy height and building height rasters (about 750 MB) into the cache"""
    import urllib.request
    for name, url in [('chm.tif', CHM_URL), *OB_URLS.items()]:
        path = os.path.join(CACHE, name)
        if os.path.exists(path):
            continue
        t0 = time.time()
        urllib.request.urlretrieve(url, path + '.part')
        os.replace(path + '.part', path)
        print(name, round(os.path.getsize(path) / 1e6), 'MB in', round(time.time() - t0), 's')


# Google Open Buildings v3 (CC BY 4.0): building outlines Google traced from its satellite images,
# with a confidence each. One S2 level-4 cell (3bf, about 900 MB gzipped) covers the box; it is
# streamed and only the buildings in the box (a little past it) are kept.
OB_POLY_URL = 'https://storage.googleapis.com/open-buildings-data/v3/polygons_s2_level_4_gzip/3bf_buildings.csv.gz'


def obpoly():
    """stream the Google Open Buildings outlines and keep the box's (ob_polygons.csv, about 10 MB)"""
    import csv, gzip, io, urllib.request
    path = os.path.join(CACHE, 'ob_polygons.csv')
    if os.path.exists(path):
        return
    csv.field_size_limit(10**9)
    t0, n, k = time.time(), 0, 0
    with urllib.request.urlopen(OB_POLY_URL) as resp, open(path + '.part', 'w', newline='') as out:
        rows = csv.reader(io.TextIOWrapper(gzip.GzipFile(fileobj=resp), encoding='utf-8'))
        w = csv.writer(out)
        w.writerow(next(rows))
        for row in rows:
            n += 1
            la, lo = float(row[0]), float(row[1])
            if S - 0.005 <= la <= N + 0.005 and W - 0.005 <= lo <= E + 0.005:
                w.writerow(row)
                k += 1
    os.replace(path + '.part', path)
    print('ob_polygons', k, 'of', n, 'buildings in', round(time.time() - t0), 's')


if __name__ == '__main__':
    os.makedirs(CACHE, exist_ok=True)
    want = sys.argv[1:] or list(THEMES) + ['rasters', 'hires', 'obpoly']
    if 'obpoly' in want:
        obpoly()
    if 'rasters' in want:
        rasters()
    if 'hires' in want:
        hires()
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
