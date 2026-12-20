"""Draw the game's map as large sheets to mark the real buildings on.

Reads tools/realmap/cache/mapdump.json (see mapdump.ts) and writes to tools/realmap/cache/sheets/:
  overview.png   the whole map at 1 m per pixel, with the sheet grid (A1 is the north-west corner)
  <sheet>.png    1 km x 1 km sheets at 4 pixels per metre (0.25 m), with a 100 m grid numbered 0-9,
                 latitude/longitude at the corners and registration marks just outside the corners
  sheets.json    where every sheet is: world x/z of its north-west corner, pixels per metre, margins

Nothing on the sheets is red or pink: red is kept for the marks drawn on them, so the marks can be
found by colour and placed back in the world from the sheet's own geometry.
  python3 tools/realmap/sheets.py [sheet ...]     (no arguments: the overview and every sheet)
"""
import json, math, os, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
D = json.load(open(os.path.join(HERE, 'cache', 'mapdump.json')))
OUT = os.path.join(HERE, 'cache', 'sheets')
SHEET_M = 1000          # one sheet is 1 km square
SHEET_PPM = 4           # 4 px per metre on a sheet
MARGIN, HEADER, FOOTER = 200, 480, 300
FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'
FONT_B = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'
font = lambda size, bold=False: ImageFont.truetype(FONT_B if bold else FONT, size)

B = D['bounds']
GX, GZ = math.floor(B['x0'] / 100) * 100, math.floor(B['z0'] / 100) * 100  # grid origin (north-west)
COLS = math.ceil((B['x1'] - GX) / SHEET_M)
ROWS = math.ceil((B['z1'] - GZ) / SHEET_M)
O_LAT, O_LON = D['origin']
M_LON = 111320 * math.cos(math.radians(O_LAT))


def latlon(x, z):
    return O_LAT - z / 110574 / D['scale'], O_LON + x / M_LON / D['scale']


def sheet_id(c, r):
    return f'{chr(65 + c)}{r + 1}'


# colours: no reds, pinks or oranges anywhere
LAND, WATER, TREE = (240, 237, 226), (166, 203, 228), (204, 226, 188)
CASING, ROAD, SH, LANE = (128, 128, 132), (255, 255, 255), (250, 236, 150), (252, 252, 250)
BLD, BLD_EDGE = (178, 182, 196), (72, 76, 94)
GRID, GRID5, INK = (206, 206, 216), (150, 154, 178), (28, 38, 72)

roads = D['roads']
for r in roads:
    a = np.array(r['pts'], np.float64)
    r['a'] = a
    r['box'] = (a[:, 0].min() - 20, a[:, 1].min() - 20, a[:, 0].max() + 20, a[:, 1].max() + 20)
bld = np.array(D['buildings'], np.float64) if D['buildings'] else np.zeros((0, 8))
trees = np.array(D['trees'], np.float64)
RANK = {'lane': 0, 'town': 1, 'sh': 2, 'major': 3, 'nh': 4}


def draw_map(x0, z0, x1, z1, ppm, labels_every):
    """The map of world box (x0, z0)-(x1, z1) at ppm pixels per metre."""
    W, H = round((x1 - x0) * ppm), round((z1 - z0) * ppm)
    im = Image.new('RGB', (W, H), LAND)
    g = ImageDraw.Draw(im)
    P = lambda x, z: ((x - x0) * ppm, (z - z0) * ppm)
    for poly in D['water'] + D['sea']:
        if len(poly) > 2:
            g.polygon([P(*q) for q in poly], fill=WATER)
    # trees: light green crowns, under everything else
    m = (trees[:, 0] > x0 - 10) & (trees[:, 0] < x1 + 10) & (trees[:, 1] > z0 - 10) & (trees[:, 1] < z1 + 10)
    for x, z, rr in trees[m]:
        cx, cz = P(x, z); rp = max(1.0, rr * ppm)
        g.ellipse([cx - rp, cz - rp, cx + rp, cz + rp], fill=TREE)
    vis = [r for r in roads if r['box'][2] > x0 and r['box'][0] < x1 and r['box'][3] > z0 and r['box'][1] < z1]
    vis.sort(key=lambda r: RANK.get(r['cls'], 0))
    edge = max(1, round(0.6 * ppm))
    for r in vis:  # casings first, so junctions join cleanly
        g.line([P(*q) for q in r['pts']], fill=CASING, width=max(2, round(r['half'] * 2 * ppm)) + 2 * edge, joint='curve')
    for r in vis:
        col = SH if r['cls'] in ('sh', 'major', 'nh') else LANE if r['cls'] == 'lane' else ROAD
        g.line([P(*q) for q in r['pts']], fill=col, width=max(1, round(r['half'] * 2 * ppm)), joint='curve')
    for l in D['rail']:
        pts = [P(*q) for q in l]
        g.line(pts, fill=(70, 70, 76), width=max(2, round(3 * ppm)))
        g.line(pts, fill=(235, 235, 235), width=max(1, round(1 * ppm)))
    # buildings as placed in the game now: grey, with a dark edge
    m = (bld[:, 0] > x0 - 60) & (bld[:, 0] < x1 + 60) & (bld[:, 1] > z0 - 60) & (bld[:, 1] < z1 + 60)
    for x, z, _y0, w, d, _h, rot, _ci in bld[m]:
        c, s = math.cos(rot), math.sin(rot)
        pts = [P(x + u * w / 2 * c + v * d / 2 * s, z - u * w / 2 * s + v * d / 2 * c) for u, v in ((1, 1), (1, -1), (-1, -1), (-1, 1))]
        g.polygon(pts, fill=BLD, outline=BLD_EDGE, width=max(1, round(0.35 * ppm)))
    # beyond the game's map edge: grey
    OUTSIDE = (214, 214, 214)
    if B['x1'] < x1: g.rectangle([P(B['x1'], z0), P(x1, z1)], fill=OUTSIDE)
    if B['z1'] < z1: g.rectangle([P(x0, B['z1']), P(x1, z1)], fill=OUTSIDE)
    if B['x0'] > x0: g.rectangle([P(x0, z0), P(B['x0'], z1)], fill=OUTSIDE)
    if B['z0'] > z0: g.rectangle([P(x0, z0), P(x1, B['z0'])], fill=OUTSIDE)
    # 100 m grid (every 500 m darker)
    for k in range(math.ceil(x0 / 100), math.floor(x1 / 100) + 1):
        X = (k * 100 - x0) * ppm
        g.line([(X, 0), (X, H)], fill=GRID5 if k % 5 == 0 else GRID, width=2 if k % 5 == 0 else 1)
    for k in range(math.ceil(z0 / 100), math.floor(z1 / 100) + 1):
        Z = (k * 100 - z0) * ppm
        g.line([(0, Z), (W, Z)], fill=GRID5 if k % 5 == 0 else GRID, width=2 if k % 5 == 0 else 1)
    # road names along the roads, landmarks, places
    fs = max(14, round(9 * ppm)) if ppm > 1 else 22
    f = font(fs, True)
    for r in vis:
        name = r['name'] or r['ref']
        if not name:
            continue
        a = r['a']
        seg = np.hypot(*np.diff(a, axis=0).T)
        s = np.concatenate([[0], np.cumsum(seg)])
        if s[-1] < labels_every * 0.4:
            continue
        for at in np.arange(min(labels_every / 2, s[-1] / 2), s[-1], labels_every):
            i = min(len(seg) - 1, int(np.searchsorted(s, at)) - 1)
            i = max(0, i)
            x, z = a[i] + (a[i + 1] - a[i]) * ((at - s[i]) / max(seg[i], 1e-6))
            if not (x0 < x < x1 and z0 < z < z1):
                continue
            ang = math.degrees(math.atan2(-(a[i + 1][1] - a[i][1]), a[i + 1][0] - a[i][0]))
            if ang > 90: ang -= 180
            if ang < -90: ang += 180
            text_on(im, P(x, z), name, f, ang)
    lf = font(max(13, round(5 * ppm)) if ppm > 1 else 16, True)
    for l in D['landmarks']:
        if x0 < l['x'] < x1 and z0 < l['z'] < z1:
            cx, cz = P(l['x'], l['z']); rp = max(5, 2 * ppm)
            g.ellipse([cx - rp, cz - rp, cx + rp, cz + rp], fill=INK)
            label(g, (cx + rp + 4, cz - lf.size / 2), l['k'].capitalize(), lf)
    pf = font(max(40, round(28 * ppm)) if ppm > 1 else 90, True)
    for p in D['places']:
        if x0 < p['x'] < x1 and z0 < p['z'] < z1:
            cx, cz = P(p['x'], p['z'])
            tw = g.textlength(p['name'], font=pf)
            label(g, (cx - tw / 2, cz - pf.size / 2), p['name'], pf, halo=6)
    return im


def label(g, xy, text, f, halo=3):
    g.text(xy, text, font=f, fill=INK, stroke_width=halo, stroke_fill=(255, 255, 255))


def text_on(im, xy, text, f, ang):
    tmp = ImageDraw.Draw(Image.new('L', (1, 1)))
    tw, th = int(tmp.textlength(text, font=f)) + 12, f.size + 12
    t = Image.new('RGBA', (tw, th), (0, 0, 0, 0))
    ImageDraw.Draw(t).text((6, 4), text, font=f, fill=INK + (255,), stroke_width=3, stroke_fill=(255, 255, 255, 255))
    t = t.rotate(ang, expand=True, resample=Image.BICUBIC)
    im.paste(t, (int(xy[0] - t.width / 2), int(xy[1] - t.height / 2)), t)


def target(g, x, y, r=36):
    """registration mark: a black and white cross in a ring"""
    g.ellipse([x - r, y - r, x + r, y + r], outline=(0, 0, 0), width=5)
    g.line([(x - r - 14, y), (x + r + 14, y)], fill=(0, 0, 0), width=5)
    g.line([(x, y - r - 14), (x, y + r + 14)], fill=(0, 0, 0), width=5)
    g.ellipse([x - 7, y - 7, x + 7, y + 7], fill=(255, 255, 255), outline=(0, 0, 0), width=2)


def dms(v, pos, neg):
    return f'{abs(v):.5f}° {pos if v >= 0 else neg}'


def make_sheet(c, r):
    sid = sheet_id(c, r)
    x0, z0 = GX + c * SHEET_M, GZ + r * SHEET_M
    ppm = SHEET_PPM
    mp = draw_map(x0, z0, x0 + SHEET_M, z0 + SHEET_M, ppm, 320)
    W, H = mp.width + 2 * MARGIN, mp.height + HEADER + MARGIN + FOOTER
    im = Image.new('RGB', (W, H), (255, 255, 255))
    im.paste(mp, (MARGIN, HEADER))
    g = ImageDraw.Draw(im)
    mx0, my0, mx1, my1 = MARGIN, HEADER, MARGIN + mp.width, HEADER + mp.height
    g.rectangle([mx0 - 3, my0 - 3, mx1 + 2, my1 + 2], outline=(0, 0, 0), width=4)
    # header: title and how to mark
    g.text((MARGIN, 36), f'Sheet {sid}  ·  Amalsad – Bilimora  ·  1 km square, 100 m grid', font=font(76, True), fill=INK)
    g.text((MARGIN, 140), 'MARK EVERY REAL BUILDING IN RED: draw its outline as seen from above (filled is fine too).', font=font(50, True), fill=(0, 0, 0))
    g.text((MARGIN, 205), 'Grey shapes are the buildings in the game now: ignore them where they are wrong. Optional: write its floors (1, 2, 3…) in red inside.', font=font(38), fill=(60, 60, 60))
    g.text((MARGIN, 255), 'Send the whole sheet back, not cropped. Only red marks are read; nothing else on this sheet is red.', font=font(38), fill=(60, 60, 60))
    # grid numbers 0-9 along every edge; a spot is "sheet-column-row", e.g. ' + sid + '-3-7'
    gf = font(44, True)
    for k in range(10):
        cx = mx0 + (k + 0.5) * 100 * ppm
        cy = my0 + (k + 0.5) * 100 * ppm
        for (tx, ty) in ((cx - 13, my0 - 62), (cx - 13, my1 + 14)):
            g.text((tx, ty), str(k), font=gf, fill=INK)
        for (tx, ty) in ((mx0 - 58, cy - 24), (mx1 + 30, cy - 24)):
            g.text((tx, ty), str(k), font=gf, fill=INK)
    # corners: latitude/longitude; registration marks just outside
    cf = font(32)
    for (px, py, x, z, ax, ay) in ((mx0, my0, x0, z0, 0, -1), (mx1, my0, x0 + SHEET_M, z0, 1, -1), (mx0, my1, x0, z0 + SHEET_M, 0, 1), (mx1, my1, x0 + SHEET_M, z0 + SHEET_M, 1, 1)):
        la, lo = latlon(x, z)
        t = f'{dms(la, "N", "S")}  {dms(lo, "E", "W")}'
        tw = g.textlength(t, font=cf)
        g.text((px - tw if ax else px, py + 75 if ay > 0 else py - 115), t, font=cf, fill=(60, 60, 60))
        target(g, px + (95 if ax else -95), py + (95 if ay > 0 else -95))
    # neighbours
    nf = font(40, True)
    for dc, dr, x, y in ((0, -1, (mx0 + mx1) / 2, my0 - 125), (0, 1, (mx0 + mx1) / 2, my1 + 75), (-1, 0, 20, (my0 + my1) / 2 - 22), (1, 0, mx1 + 85, (my0 + my1) / 2 - 22)):
        if 0 <= c + dc < COLS and 0 <= r + dr < ROWS:
            arrow = {(0, -1): '▲ ', (0, 1): '▼ ', (-1, 0): '◀', (1, 0): '▶'}[(dc, dr)]
            g.text((x - (60 if dr else 0), y), f'{arrow}{sheet_id(c + dc, r + dr)}', font=nf, fill=GRID5)
    # footer: legend and scale bar
    fy = my1 + 165
    lx = MARGIN
    for col, name in ((BLD, 'building in the game now'), (ROAD, 'road'), (SH, 'state highway'), (TREE, 'trees'), (WATER, 'water'), ((70, 70, 76), 'railway'), ((214, 214, 214), 'outside the map')):
        g.rectangle([lx, fy, lx + 60, fy + 40], fill=col, outline=(90, 90, 90), width=2)
        g.text((lx + 75, fy), name, font=font(36), fill=(40, 40, 40))
        lx += 110 + g.textlength(name, font=font(36))
    sb = 50 * ppm
    sx = mx1 - sb
    g.rectangle([sx, fy + 10, sx + sb / 2, fy + 30], fill=(0, 0, 0)); g.rectangle([sx + sb / 2, fy + 10, sx + sb, fy + 30], outline=(0, 0, 0), width=3)
    g.text((sx - 10, fy + 40), '0', font=font(32), fill=(0, 0, 0)); g.text((sx + sb - 50, fy + 40), '50 m', font=font(32), fill=(0, 0, 0))
    g.text((sx - 420, fy + 4), '▲ north is up', font=font(36, True), fill=(0, 0, 0))
    g.text((MARGIN, fy + 66), 'Map data © OpenStreetMap contributors, Overture Maps; buildings: Google Open Buildings v3 and 2.5D; trees © Meta and WRI; RTE Truck Simulator', font=font(28), fill=(110, 110, 110))
    return sid, im, {'x0': x0, 'z0': z0, 'ppm': ppm, 'map_px': [mx0, my0, mx1, my1], 'size': [W, H]}


def make_overview():
    x0, z0, x1, z1 = GX, GZ, GX + COLS * SHEET_M, GZ + ROWS * SHEET_M
    mp = draw_map(x0, z0, x1, z1, 1, 900)
    g = ImageDraw.Draw(mp)
    sf = font(150, True)
    for c in range(COLS + 1):
        g.line([(c * SHEET_M, 0), (c * SHEET_M, mp.height)], fill=INK, width=6)
    for r in range(ROWS + 1):
        g.line([(0, r * SHEET_M), (mp.width, r * SHEET_M)], fill=INK, width=6)
    for c in range(COLS):
        for r in range(ROWS):
            label(g, (c * SHEET_M + 30, r * SHEET_M + 20), sheet_id(c, r), sf, halo=8)
    top = 260
    im = Image.new('RGB', (mp.width + 120, mp.height + top + 80), (255, 255, 255))
    im.paste(mp, (60, top))
    t = ImageDraw.Draw(im)
    t.text((60, 40), 'Amalsad – Bilimora: the game map (1 m per pixel)', font=font(110, True), fill=INK)
    t.text((60, 170), f'Sheets A1–{sheet_id(COLS - 1, ROWS - 1)}: each square is 1 km, drawn large on its own sheet to mark the buildings on. North is up.', font=font(56), fill=(60, 60, 60))
    return im


if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    want = sys.argv[1:]
    meta = {'grid_origin': [GX, GZ], 'sheet_m': SHEET_M, 'cols': COLS, 'rows': ROWS, 'origin': D['origin'], 'sheets': {}}
    mpath = os.path.join(OUT, 'sheets.json')
    if os.path.exists(mpath):
        meta['sheets'] = json.load(open(mpath)).get('sheets', {})
    if not want or 'overview' in want:
        make_overview().save(os.path.join(OUT, 'overview.png'), optimize=True)
        print('overview.png')
    for c in range(COLS):
        for r in range(ROWS):
            sid = sheet_id(c, r)
            if want and sid not in want:
                continue
            x0, z0 = GX + c * SHEET_M, GZ + r * SHEET_M
            # only sheets with something on them (a road or a building)
            has = any(rd['box'][2] > x0 and rd['box'][0] < x0 + SHEET_M and rd['box'][3] > z0 and rd['box'][1] < z0 + SHEET_M for rd in roads)
            if not has:
                continue
            sid, im, info = make_sheet(c, r)
            im.save(os.path.join(OUT, f'{sid}.png'), optimize=True)
            meta['sheets'][sid] = info
            print(sid, im.size)
    json.dump(meta, open(mpath, 'w'), indent=1)
