#!/usr/bin/env python3
"""
The real roads and railways for the game: public/map/roads.json, from the segments that
extract.py downloaded (Overture Maps, from OpenStreetMap). Positions are real; widths follow the
Indian Roads Congress standards for each class (the data has no measured widths here). The
game shapes the ground around them (src/world/lines.ts).

  python3 tools/map/extract.py && python3 tools/map/roads.py

Each line: k kind, p [x, z, x, z, ...] in decimetres from the depot (x east, z south),
b bridge spans and u raised spans (level 1 and up: over another road or the railway), both as
[from, to] in metres along the line.
"""
import json, math, os, sys
import pyarrow.parquet as pq
import shapely

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, os.path.join(os.path.dirname(HERE), 'terrain'))
from build import DEPOT, KX, KZ, WEST, EAST, SOUTH, NORTH  # noqa: E402

# Overture class -> the game's kind (see KINDS in src/world/lines.ts for widths and shapes)
KIND = {
    'motorway': 'major', 'trunk': 'major', 'primary': 'major', 'secondary': 'major',
    'tertiary': 'district',
    'unclassified': 'village', 'residential': 'village', 'living_street': 'village', 'unknown': 'village',
    'service': 'service', 'track': 'track',
}


def xz(lon, lat):
    return ((lon - DEPOT[1]) * KX, -(lat - DEPOT[0]) * KZ)


def spans(rules, length, want):
    out = []
    for r in rules or []:
        if want(r):
            a, b = r.get('between') or (0.0, 1.0)
            out.append([round(a * length, 1), round(b * length, 1)])
    return out


def main():
    t = pq.read_table(os.path.join(HERE, 'cache', 'segments.parquet')).to_pylist()
    box = shapely.box(*xz(WEST, SOUTH), *xz(EAST, NORTH))
    box = shapely.box(min(box.bounds[0], box.bounds[2]), min(box.bounds[1], box.bounds[3]), max(box.bounds[0], box.bounds[2]), max(box.bounds[1], box.bounds[3]))
    lines, skipped = [], 0
    for r in t:
        kind = 'rail' if r['subtype'] == 'rail' else KIND.get(r['class'])
        if not kind:
            skipped += 1
            continue
        g = shapely.from_wkb(r['geometry'])
        pts = [xz(x, y) for x, y in g.coords]
        line = shapely.LineString(pts)
        length = line.length
        if length < 1:
            continue
        # unpaved by the data: an earth road whatever its class
        surf = r['road_surface'] or []
        if kind != 'rail' and surf and all(s['value'] == 'unpaved' for s in surf) and kind in ('village', 'service'):
            kind = 'track'
        bridges = spans(r['road_flags'], length, lambda f: 'is_bridge' in (f.get('values') or []))
        raised = spans(r['level_rules'], length, lambda f: (f.get('value') or 0) >= 1)
        # keep what is inside the ground's area (and a little beyond it): some segments run on
        # for hundreds of kilometres
        if not line.intersects(box):
            continue
        near = box.buffer(200)
        inside = [k for k, q in enumerate(pts) if near.contains(shapely.Point(q))]
        if not inside:
            continue
        k0, k1 = max(0, inside[0] - 1), min(len(pts) - 1, inside[-1] + 1)
        s0 = shapely.LineString(pts[: k0 + 1]).length if k0 > 0 else 0.0
        pts = pts[k0 : k1 + 1]
        cut = shapely.LineString(pts).length
        bridges = [[round(max(0, a - s0), 1), round(min(cut, b - s0), 1)] for a, b in bridges if b > s0 and a < s0 + cut]
        raised = [[round(max(0, a - s0), 1), round(min(cut, b - s0), 1)] for a, b in raised if b > s0 and a < s0 + cut]
        out = {'k': kind, 'p': [round(v * 10) for q in pts for v in q]}
        if bridges:
            out['b'] = bridges
        if raised:
            out['u'] = raised
        lines.append(out)
    lines.sort(key=lambda l: ['major', 'district', 'village', 'service', 'track', 'rail'].index(l['k']))
    os.makedirs(os.path.join(ROOT, 'public', 'map'), exist_ok=True)
    path = os.path.join(ROOT, 'public', 'map', 'roads.json')
    with open(path, 'w') as f:
        json.dump({'source': 'Overture Maps (OpenStreetMap contributors, ODbL)', 'lines': lines}, f, separators=(',', ':'))
    from collections import Counter
    print(Counter(l['k'] for l in lines), 'skipped', skipped, '->', path, os.path.getsize(path) // 1024, 'KB')
    print('bridges', sum(1 for l in lines if 'b' in l), 'raised', sum(1 for l in lines if 'u' in l))


if __name__ == '__main__':
    main()
