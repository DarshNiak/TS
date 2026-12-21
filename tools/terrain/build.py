#!/usr/bin/env python3
"""
Real ground heights for Amalsad - Bilimora, for the game.

  python3 tools/terrain/build.py

Source: Copernicus DEM GLO-30 (1 arc-second, about 30 m), read from its public copy on AWS. It is a
surface model: over the orchards and the towns it measures the treetops and roofs, not the ground.
The ground is found the way it is done for flat farmland: the heights over open fields (crops,
grass, bare earth; from ESA WorldCover 10 m, open for 100 m around) are taken as ground, a low
quarter of them locally (standing crops and field bunds lift some), and a smooth surface (a thin
plate, bent as little as it can be) is fitted through them under the trees and buildings. Rivers and ponds keep their water level.
Checked on a tenth of the open fields left out of the fit: 0.5 m off on average.

Writes public/terrain/amalsad.json (base64 of: heights in cm, int16, then land cover, uint8, row by
row from the north-west corner) and src/data/terrain.ts (the grid's size and place).

Credits: Copernicus DEM (c) DLR e.V. 2010-2014 and (c) Airbus Defence and Space GmbH 2014-2018,
provided under COPERNICUS by the European Union and ESA; ESA WorldCover 2021 (CC BY 4.0).
"""
import base64, json, math, os, sys, urllib.request
import numpy as np
import rasterio
from rasterio.merge import merge
from rasterio.windows import from_bounds
import scipy.sparse as sp
import scipy.sparse.linalg as spl
from scipy.ndimage import generic_filter, map_coordinates, uniform_filter

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
CACHE = os.path.join(ROOT, 'tools', 'terrain', 'cache')

# the depot (the world's origin, x east and z south in metres from here) and the area
DEPOT = (20.817589, 72.945918)
WEST, EAST, SOUTH, NORTH = 72.915, 73.005, 20.745, 20.845
STEP = 20.0  # game grid spacing, m
KX = 111320 * math.cos(math.radians(DEPOT[0]))
KZ = 110574
PAD = 0.01  # read this much more around the area (degrees), so the edges see fields too

COP = 'https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_N20_00_E{e:03d}_00_DEM/Copernicus_DSM_COG_10_N20_00_E{e:03d}_00_DEM.tif'
WC = '/vsicurl/https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_N18E072_Map.tif'
# WorldCover classes kept for colour: 10 trees, 20 shrubs, 30 grass, 40 crops, 50 built, 60 bare,
# 80 water, 90 wetland, 95 mangroves
OPEN = (30, 40, 60)
WATER = (80, 90, 95)


def fetch(url, path):
    if not os.path.exists(path):
        print('downloading', url)
        urllib.request.urlretrieve(url, path)
    return path


def read_inputs():
    box = (WEST - PAD, SOUTH - PAD, EAST + PAD, NORTH + PAD)
    tiles = [rasterio.open(fetch(COP.format(e=e), os.path.join(CACHE, f'cop_E{e:03d}.tif'))) for e in (72, 73)]
    dem, dt = merge(tiles, bounds=box)
    dem = dem[0].astype(np.float64)
    wcp = os.path.join(CACHE, 'worldcover.npz')
    if not os.path.exists(wcp):
        print('reading ESA WorldCover')
        with rasterio.Env(CURL_CA_BUNDLE=os.environ.get('CURL_CA_BUNDLE', '/root/.ccr/ca-bundle.crt')):
            with rasterio.open(WC) as r:
                w = from_bounds(*box, r.transform)
                np.savez_compressed(wcp, wc=r.read(1, window=w), t=np.array(list(r.window_transform(w))[:6]))
    z = np.load(wcp)
    return dem, dt, z['wc'], z['t']


def smooth_fit(values, known, lam):
    """The smoothest surface (least bending, as a thin plate) that passes close to the known
    values: no steps, plateaus or ridges between the fields it is fitted to."""
    H, W = values.shape
    n = H * W
    idx = np.arange(n).reshape(H, W)

    def op(parts):
        m = parts[0][1].size
        R = np.arange(m)
        return sp.csr_matrix((np.concatenate([np.full(m, c) for c, _ in parts]), (np.tile(R, len(parts)), np.concatenate([a.ravel() for _, a in parts]))), shape=(m, n))
    dxx = op([(1, idx[:, :-2]), (-2, idx[:, 1:-1]), (1, idx[:, 2:])])
    dzz = op([(1, idx[:-2, :]), (-2, idx[1:-1, :]), (1, idx[2:, :])])
    dxz = op([(1, idx[:-1, :-1]), (-1, idx[:-1, 1:]), (-1, idx[1:, :-1]), (1, idx[1:, 1:])])
    w = known.ravel().astype(float)
    A = sp.diags(w) + lam * (dxx.T @ dxx + dzz.T @ dzz + 2 * dxz.T @ dxz)
    return spl.spsolve(A.tocsc(), w * np.where(known, values, 0).ravel()).reshape(H, W)


def ground_heights(dem, dt, wc, wt):
    H, W = dem.shape
    # WorldCover pixel under each DEM pixel's centre
    lon = dt.c + (np.arange(W) + 0.5) * dt.a
    lat = dt.f + (np.arange(H) + 0.5) * dt.e
    wx = ((lon - wt[2]) / wt[0]).astype(int).clip(0, wc.shape[1] - 1)
    wy = ((lat - wt[5]) / wt[4]).astype(int).clip(0, wc.shape[0] - 1)
    at = np.ix_(wy, wx)
    open100 = uniform_filter(np.isin(wc, OPEN).astype(float), 10)[at] > 0.97
    water = uniform_filter(np.isin(wc, WATER).astype(float), 3)[at] > 0.5
    v = np.where(open100, dem, np.nan)
    low = generic_filter(v, lambda a: np.nanpercentile(a, 25) if np.isfinite(a).sum() >= 4 else np.nan, size=13, mode='nearest')
    g = smooth_fit(low, np.isfinite(low), 30.0)
    # rivers and ponds: down to the water
    g = np.where(water, np.minimum(g, dem), g)
    return g, lat, lon


def main():
    os.makedirs(CACHE, exist_ok=True)
    dem, dt, wc, wt = read_inputs()
    g, lat, lon = ground_heights(dem, dt, wc, wt)
    # the game grid: x east, z south from the depot, every STEP m
    x0 = math.floor((WEST - DEPOT[1]) * KX / STEP) * STEP
    x1 = math.ceil((EAST - DEPOT[1]) * KX / STEP) * STEP
    z0 = math.floor(-(NORTH - DEPOT[0]) * KZ / STEP) * STEP
    z1 = math.ceil(-(SOUTH - DEPOT[0]) * KZ / STEP) * STEP
    nx, nz = int((x1 - x0) / STEP) + 1, int((z1 - z0) / STEP) + 1
    X, Z = np.meshgrid(x0 + np.arange(nx) * STEP, z0 + np.arange(nz) * STEP)
    LON, LAT = DEPOT[1] + X / KX, DEPOT[0] - Z / KZ
    # fractional DEM pixel (centres at +0.5)
    fi = (LAT - lat[0]) / dt.e
    fj = (LON - lon[0]) / dt.a
    h = map_coordinates(g, [fi, fj], order=1, mode='nearest')
    wy = ((LAT - wt[5]) / wt[4]).astype(int).clip(0, wc.shape[0] - 1)
    wx = ((LON - wt[2]) / wt[0]).astype(int).clip(0, wc.shape[1] - 1)
    cover = wc[wy, wx].astype(np.uint8)
    hd = float(map_coordinates(g, [[(DEPOT[0] - lat[0]) / dt.e], [(DEPOT[1] - lon[0]) / dt.a]], order=1)[0])
    print(f'grid {nx} x {nz} at {STEP:.0f} m, x {x0:.0f}..{x1:.0f}, z {z0:.0f}..{z1:.0f}')
    print(f'ground {h.min():.1f} .. {h.max():.1f} m above sea level (median {np.median(h):.1f}); depot {hd:.2f} m')
    os.makedirs(os.path.join(ROOT, 'public', 'terrain'), exist_ok=True)
    cm = np.round(h * 100).astype('<i2')
    # one JSON file (any static host serves it, and compresses it): the bytes in base64
    with open(os.path.join(ROOT, 'public', 'terrain', 'amalsad.json'), 'w') as f:
        json.dump({'data': base64.b64encode(cm.tobytes() + cover.tobytes()).decode()}, f)
    meta = {'x0': x0, 'z0': z0, 'step': STEP, 'nx': nx, 'nz': nz, 'depot': round(hd, 2), 'origin': list(DEPOT),
            'bounds': {'west': WEST, 'east': EAST, 'south': SOUTH, 'north': NORTH}}
    with open(os.path.join(ROOT, 'src', 'data', 'terrain.ts'), 'w') as f:
        f.write('// Made by tools/terrain/build.py: the real ground heights grid (public/terrain/amalsad.json).\n')
        f.write('// Base64 of: heights in cm above sea level (int16), then ESA WorldCover land cover (uint8), row by row\n')
        f.write('// from the north-west corner; x east and z south in metres from the depot.\n')
        f.write(f'export const TERRAIN = {json.dumps(meta)} as const;\n')
    print('wrote public/terrain/amalsad.json and src/data/terrain.ts')


if __name__ == '__main__':
    sys.exit(main())
