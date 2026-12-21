#!/usr/bin/env python3
"""Shaded relief picture of the game's ground heights: tools/terrain/cache/relief.png."""
import math, os, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFont
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build import DEPOT, KX, KZ, ROOT, CACHE
import re, json
meta = json.loads(re.search(r'TERRAIN = (\{.*\}) as const', open(os.path.join(ROOT, 'src/data/terrain.ts')).read()).group(1))
nx, nz, step = meta['nx'], meta['nz'], meta['step']
import base64
b = base64.b64decode(json.load(open(os.path.join(ROOT, 'public/terrain/amalsad.json')))['data'])
h = np.frombuffer(b[:nx * nz * 2], dtype='<i2').reshape(nz, nx) / 100
c = np.frombuffer(b[nx * nz * 2:], dtype=np.uint8).reshape(nz, nx)
gz, gx = np.gradient(h * 4, step)  # 4x for the shading only
L = np.array([-1, -1, 1.2]); L /= np.linalg.norm(L)
n = np.dstack([-gx, -gz, np.ones_like(h)]); n /= np.linalg.norm(n, axis=2, keepdims=True)
sh = np.clip(n @ L, 0, 1)
ramp = np.array([[40, 110, 60], [120, 170, 80], [210, 200, 120], [190, 140, 90], [150, 100, 80]]) / 255
def tint(v):
    t = np.clip(v / 18, 0, 1) * (len(ramp) - 1); i = np.floor(t).astype(int).clip(0, len(ramp) - 2); f = (t - i)[..., None]
    return ramp[i] * (1 - f) + ramp[i + 1] * f
col = tint(h) * (0.55 + 0.45 * sh[..., None])
col[np.isin(c, [80, 90, 95])] = [0.35, 0.55, 0.8]
S = 2
im = Image.fromarray((col * 255).astype(np.uint8)).resize((nx * S, nz * S), Image.BILINEAR)
g = ImageDraw.Draw(im)
F = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', 22)
f2 = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 16)
def P(lat, lon):
    return (((lon - DEPOT[1]) * KX - meta['x0']) / step * S, (-(lat - DEPOT[0]) * KZ - meta['z0']) / step * S)
for name, lat, lon in [('Depot', *DEPOT), ('Amalsad', 20.8135, 72.957), ('Bilimora', 20.7695, 72.9615)]:
    x, y = P(lat, lon); g.ellipse((x - 5, y - 5, x + 5, y + 5), fill='black'); g.text((x + 8, y - 12), name, fill='black', font=F)
W, H = im.size
out = Image.new('RGB', (W + 260, H), 'white'); out.paste(im, (0, 0)); g = ImageDraw.Draw(out)
g.text((W + 15, 15), 'Ground height', fill='black', font=F)
for k in range(10):
    v = 18 * (1 - k / 9)
    g.rectangle((W + 15, 50 + k * 30, W + 55, 80 + k * 30), fill=tuple((tint(np.array(v)) * 255).astype(int)))
    g.text((W + 65, 55 + k * 30), f'{v:.0f} m', fill='black', font=f2)
g.rectangle((W + 15, 360, W + 55, 390), fill=(89, 140, 204)); g.text((W + 65, 365), 'water', fill='black', font=f2)
for k, t in enumerate(['above sea level', f'{(nx - 1) * step / 1000:.1f} km x {(nz - 1) * step / 1000:.1f} km', 'north is up', 'shading 4x for', 'visibility only', '', 'Copernicus DEM,', 'ESA WorldCover']):
    g.text((W + 15, 410 + k * 22), t, fill='black', font=f2)
os.makedirs(CACHE, exist_ok=True)
out.save(os.path.join(CACHE, 'relief.png'))
print('wrote', os.path.join(CACHE, 'relief.png'))
