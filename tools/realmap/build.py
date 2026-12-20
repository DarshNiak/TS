# Step 2 of the real map: turn the Overture extract (tools/realmap/cache, see extract.py) into
# the compact source file the world pipeline reads (src/data/real/navsari.json).
#
# The game map is a 1:4 recreation, with real-width roads. So this step keeps what reads well at
# that scale:
#  - roads: motorway, trunk, primary, secondary and tertiary everywhere, and residential lanes
#    in the town cores; links, tracks, service roads and unfinished roads are left out;
#  - one carriageway of each divided highway, and no road that would run on top of a bigger
#    one in the game (anything parallel and closer than their game widths, times four);
#  - a junction wherever two kept roads cross without one, and loose ends joined to the
#    nearest road;
#  - the railway (one line per double track), the sea (outside the land polygons), rivers and
#    lakes, woods and orchards, industrial and commercial land, and building density on a grid;
#  - an empty site for the RTE depot near Navsari, beside a real road.
#
# A second map, `amalsad`, is the Amalsad - Bilimora corridor at 1:1: every road and lane the
# data has (tracks and private service roads aside), cut only where the data draws one road twice,
# and every building footprint as one to four fitted rectangles with an estimated height.
#
# Needs: pip install pyarrow shapely numpy. Usage: python3 tools/realmap/build.py [navsari|amalsad]
import base64, collections, json, math, os, sys
import numpy as np
import pyarrow.parquet as pq
import shapely
from shapely import LineString, Point, STRtree, box
from shapely.ops import linemerge, unary_union

HERE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.path.join(HERE, 'cache')

MAPS = {
    # the region map: Navsari, Surat and NH 48 at 1:4
    'navsari': dict(
        bounds=(72.62, 20.735, 73.075, 21.215), scale=1 / 4, q=1e5,
        game_class={'motorway': 'nh', 'trunk': 'nh', 'primary': 'major', 'secondary': 'sh', 'tertiary': 'town'},
        # town cores where residential lanes are kept: centre (lat, lon), real radius m
        cores=[((20.946, 72.927), 2600), ((20.769, 72.961), 1300), ((20.814, 72.996), 900), ((20.931, 72.897), 800), ((20.758, 73.063), 800)],
        depot_near=(20.935, 72.95), depot_max_buildings=25, snap=70, stub=120, island=900, footprints=False),
    # the Amalsad - Bilimora corridor at 1:1. SH 179 and SH 704 are two-lane state highways (the
    # data tags them primary); the district road from Amalsad and the town roads are 'town'; all
    # village and residential roads are single-lane 'lane'.
    'amalsad': dict(
        bounds=(72.935, 20.745, 72.99, 20.88), scale=1, q=1e6,
        game_class={'motorway': 'nh', 'trunk': 'nh', 'primary': 'sh', 'secondary': 'town', 'tertiary': 'town'},
        cores=None, depot_near=(20.862, 72.968), depot_max_buildings=0, snap=6, stub=6, island=80, footprints=True),
}
MAP = sys.argv[1] if len(sys.argv) > 1 else 'navsari'
CFG = MAPS[MAP]
OUT = os.path.join(HERE, '..', '..', 'src', 'data', 'real', f'{MAP}.json')

# playable bounds (lat/lon) and the game scale
W, S, E, N = CFG['bounds']
SCALE = CFG['scale']
LAT0, LON0 = (S + N) / 2, (W + E) / 2
KX = 111320 * math.cos(math.radians(LAT0))
KY = 110574
Q = CFG['q']  # output: lat/lon in 1/Q degree integers (1e5: about a metre; 1e6: 11 cm)

RANK = {'motorway': 6, 'trunk': 5, 'primary': 4, 'secondary': 3, 'tertiary': 2, 'residential': 1, 'unclassified': 1, 'living_street': 1}
GAME_CLASS = CFG['game_class']
# half the paved width in the game, m (must match PROFILES in src/world/profiles.ts). Indian Road
# Congress widths: NH four lanes divided; SH two 3.5 m lanes and shoulders; district and town
# roads about 6 m; village roads single-lane, 3.75 m, with edges.
HALF = {'nh': 10, 'major': 6, 'sh': 4.75, 'town': 3.25, 'lane': 2.0}
CORES = CFG['cores']


def proj_coords(c):
    """lon/lat array -> real metres (x east, z south) around the map centre"""
    return np.column_stack(((c[:, 0] - LON0) * KX, (LAT0 - c[:, 1]) * KY))


def proj(g):
    return shapely.transform(g, proj_coords)


def unproj(x, z):
    return LAT0 - z / KY, LON0 + x / KX


BOX = box((W - LON0) * KX, (LAT0 - N) * KY, (E - LON0) * KX, (LAT0 - S) * KY)
BOUNDARY = BOX.exterior


def enc_line(coords):
    """real metres -> delta-coded lat/lon integers"""
    out, plat, plon = [], 0, 0
    for x, z in coords:
        lat, lon = unproj(x, z)
        a, b = round(lat * Q), round(lon * Q)
        out += [a - plat, b - plon]
        plat, plon = a, b
    return out


def flags_of(row, key):
    for f in row['road_flags'] or []:
        if key in (f.get('values') or []):
            return f.get('between') or [0, 1]
    return None


def ref_of(row):
    for r in row['routes'] or []:
        net, ref = r.get('network') or '', (r.get('ref') or '').replace(' ', '')
        if not ref:
            continue
        if net == 'IN:NH':
            return f'NH {ref}'
        if net.upper().startswith('IN:SH'):
            return f"SH {ref.upper().removeprefix('SH')}"
    return None


def in_core(x, z):
    if CORES is None:  # every lane everywhere
        return True
    for (lat, lon), r in CORES:
        cx, cz = (lon - LON0) * KX, (LAT0 - lat) * KY
        if (x - cx) ** 2 + (z - cz) ** 2 < r * r:
            return True
    return False


# ------------------------------------------------------------------ roads: edges between connectors
def load_edges():
    rows = pq.read_table(os.path.join(CACHE, 'roads.parquet')).to_pylist()
    edges, rails = [], []
    for row in rows:
        g = proj(shapely.from_wkb(row['geometry']))
        if g.geom_type != 'LineString' or g.length < 1:
            continue
        if row['subtype'] == 'rail':
            if row['class'] in ('standard_gauge', 'narrow_gauge', 'unknown', None) and not flags_of(row, 'is_under_construction') and not flags_of(row, 'is_abandoned'):
                rails.append(g)
            continue
        cls = row['class']
        if cls not in RANK or flags_of(row, 'is_link') or flags_of(row, 'is_under_construction') or flags_of(row, 'is_abandoned'):
            continue
        gcls = GAME_CLASS.get(cls, 'lane')
        oneway = any((a.get('access_type') == 'denied' and (a.get('when') or {}).get('heading') in ('forward', 'backward') and not (a.get('when') or {}).get('mode')) for a in row['access_restrictions'] or [])
        conns = sorted(((c['at'], c['connector_id']) for c in row['connectors'] or []), key=lambda t: t[0])
        if not conns or conns[0][0] > 1e-6:
            conns.insert(0, (0.0, f"{row['id']}:a"))
        if conns[-1][0] < 1 - 1e-6:
            conns.append((1.0, f"{row['id']}:b"))
        L = g.length
        for (a0, c0), (a1, c1) in zip(conns, conns[1:]):
            if a1 - a0 < 1e-9:
                continue
            piece = shapely.ops.substring(g, a0 * L, a1 * L)
            if piece.geom_type != 'LineString' or piece.length < 0.5:
                continue
            mid = piece.interpolate(0.5, normalized=True)
            if gcls == 'lane' and not in_core(mid.x, mid.y):
                continue
            edges.append(dict(a=c0, b=c1, g=piece, rank=RANK[cls], cls=gcls, ref=ref_of(row), name=(row['names'] or {}).get('primary'), oneway=oneway))
    return edges, rails


def clip_edges(edges):
    """keep the parts inside the bounds; ends cut by the boundary become map-edge nodes"""
    out, k = [], 0
    for e in edges:
        g = e['g']
        if BOX.contains(g):
            out.append(e)
            continue
        cut = g.intersection(BOX)
        for part in getattr(cut, 'geoms', [cut]):
            if part.geom_type != 'LineString' or part.length < 5:
                continue
            c = list(part.coords)
            def end(p, orig_id, orig_pt):
                nonlocal k
                if Point(p).distance(Point(orig_pt)) < 0.5:
                    return orig_id
                k += 1
                return f'edge:{k}'
            out.append({**e, 'g': part, 'a': end(c[0], e['a'], g.coords[0]), 'b': end(c[-1], e['b'], g.coords[-1])})
    return out


# ------------------------------------------------------------------ chains (roads between junctions)
def build_chains(edges, same_kind=True, through=False):
    """
    Merge edges into longer roads. Through a node with exactly two edges they join when of the
    same class and ref (`same_kind`). With `through`, a one-way carriageway also continues past
    junctions into the next one-way piece of the same road in the same direction; those
    junctions are remembered in 'inner' (distance along, node) so the road can be split there
    again later.
    """
    adj = collections.defaultdict(list)
    for i, e in enumerate(edges):
        adj[e['a']].append(i)
        adj[e['b']].append(i)
    used, chains = set(), []
    same = lambda a, b: a['cls'] == b['cls'] and a['ref'] == b['ref']

    def step(node, cur, forward):
        """the edge to continue with from `node` (leaving it if forward, else arriving), or None"""
        nxt = [j for j in adj[node] if j != cur and j not in used]
        if len(adj[node]) == 2 and len(nxt) == 1 and (not same_kind or same(edges[cur], edges[nxt[0]])):
            j = nxt[0]
            if not (edges[cur]['oneway'] and edges[j]['oneway']) or (edges[j]['a'] == node) == forward:
                return j, False
        if through and edges[cur]['oneway']:
            c = edges[cur]
            cand = [j for j in nxt if edges[j]['oneway'] and same(edges[j], c) and edges[j]['name'] == c['name'] and (edges[j]['a'] == node) == forward]
            if len(cand) == 1:
                return cand[0], True
        return None

    for start in range(len(edges)):
        if start in used:
            continue
        used.add(start)
        seq = [(start, True, False)]  # (edge, forward, joined through a junction)
        for forward in (True, False):
            cur = start
            node = edges[cur]['b'] if forward else edges[cur]['a']
            while True:
                r = step(node, cur, forward)
                if not r:
                    break
                j, junction = r
                used.add(j)
                fwd = (edges[j]['a'] == node) if forward else (edges[j]['b'] == node)
                if forward:
                    seq.append((j, fwd, junction))
                    node = edges[j]['b'] if fwd else edges[j]['a']
                else:
                    # arriving at `node`: j runs from its other end to node
                    seq.insert(0, (j, fwd, False))
                    seq[1] = (seq[1][0], seq[1][1], junction)
                    node = edges[j]['a'] if fwd else edges[j]['b']
                cur = j
        coords, inner, a_node, b_node = [], [], None, None
        for j, fwd, junction in seq:
            c = list(edges[j]['g'].coords)
            if not fwd:
                c.reverse()
            if coords and junction:
                inner.append((LineString(coords).length, edges[j]['a'] if fwd else edges[j]['b']))
            coords += c if not coords else c[1:]
            if a_node is None:
                a_node = edges[j]['a'] if fwd else edges[j]['b']
            b_node = edges[j]['b'] if fwd else edges[j]['a']
        for j, _, _ in seq:
            inner += edges[j].get('inner_abs', [])
        e0 = max((edges[j] for j, _, _ in seq), key=lambda e: e['g'].length)
        names = collections.Counter(edges[j]['name'] for j, _, _ in seq if edges[j]['name'])
        chains.append(dict(a=a_node, b=b_node, g=LineString(coords), inner=inner, rank=max(edges[j]['rank'] for j, _, _ in seq), cls=e0['cls'], ref=e0['ref'],
                           name=names.most_common(1)[0][0] if names else None, oneway=all(edges[j]['oneway'] for j, _, _ in seq)))
    return chains


def split_inner(chains):
    """split roads again at the junctions they were joined through, where another road still attaches"""
    deg = degree(chains)
    cuts = collections.defaultdict(list)
    for i, c in enumerate(chains):
        for d, n in c.get('inner', []):
            if deg[n] >= 1 and 0.5 < d < c['g'].length - 0.5:
                cuts[i].append((d, n))
        c['inner'] = []
    return split_at(chains, cuts)


def samples(g, step):
    n = max(2, int(g.length / step) + 1)
    d = np.linspace(0, g.length, n)
    pts = np.array([g.interpolate(x).coords[0] for x in d])
    dirs = np.gradient(pts, axis=0)
    dirs /= np.maximum(1e-9, np.linalg.norm(dirs, axis=1))[:, None]
    return pts, dirs


def room(ha, hb):
    """game metres to keep between two parallel roads' paving: a row of buildings each side of
    a town street, less between main roads (their frontage is set back on the far side)"""
    if SCALE >= 1:  # 1:1: real roads are where they are; only a road drawn twice goes
        return 0.5
    small = (ha <= HALF['town']) + (hb <= HALF['town'])
    return {0: 1.5, 1: 12.0, 2: 20.0}[small]


def prune_parallel(chains):
    """
    Trim roads where they would run on top of a kept one in the game (parallel and closer than
    their game widths): the overlapping stretch goes, the rest stays as separate pieces whose cut
    ends are joined up later (snap_loose_ends). Bigger and longer roads are kept first.
    """
    order = sorted(range(len(chains)), key=lambda i: (-chains[i]['rank'], -chains[i]['g'].length))
    cell = 40.0
    grid = collections.defaultdict(list)
    kept, cut_id = [], 0
    step = 8.0
    for i in order:
        c = chains[i]
        pts, dirs = samples(c['g'], step)
        hc = HALF[c['cls']]
        hit = np.zeros(len(pts), dtype=bool)
        ends = {c['a']: c['g'].coords[0], c['b']: c['g'].coords[-1]}
        for k, ((x, z), (dx, dz)) in enumerate(zip(pts, dirs)):
            gx, gz = int(x // cell), int(z // cell)
            for ix in range(gx - 3, gx + 4):
                for iz in range(gz - 3, gz + 4):
                    for (px, pz, pdx, pdz, ph, na, nb) in grid.get((ix, iz), ()):
                        T = (hc + ph + room(hc, ph)) / SCALE
                        if abs(dx * pdx + dz * pdz) < 0.75 or abs((x - px) * pdx + (z - pz) * pdz) > step:
                            continue  # not beside it: crossing, or the road carries on ahead
                        if abs((x - px) * pdz - (z - pz) * pdx) > T:
                            continue
                        # next to a road it joins at a shared junction: that is a continuation
                        if any(n in ends and (x - ends[n][0]) ** 2 + (z - ends[n][1]) ** 2 < T * T for n in (na, nb)):
                            continue
                        hit[k] = True
                        break
                    if hit[k]:
                        break
                if hit[k]:
                    break
        # runs of free samples
        runs, k = [], 0
        while k < len(pts):
            if hit[k]:
                k += 1
                continue
            k0 = k
            while k < len(pts) and not hit[k]:
                k += 1
            runs.append((k0, k - 1))
        L = c['g'].length
        d = np.linspace(0, L, len(pts))
        pieces = []
        for k0, k1 in runs:
            a = 0.0 if k0 == 0 else d[k0]
            b = L if k1 == len(pts) - 1 else d[k1]
            if b - a < 60 and not (k0 == 0 and k1 == len(pts) - 1):
                continue
            if k0 == 0 and k1 == len(pts) - 1:
                pieces.append(c)
                break
            g = shapely.ops.substring(c['g'], a, b)
            if g.geom_type != 'LineString':
                continue
            na = c['a'] if k0 == 0 else f'cut:{(cut_id := cut_id + 1)}'
            nb = c['b'] if k1 == len(pts) - 1 else f'cut:{(cut_id := cut_id + 1)}'
            inner = [(dd - a, n) for dd, n in c.get('inner', []) if a < dd < b]
            pieces.append({**c, 'g': g, 'a': na, 'b': nb, 'inner': inner})
        for pc in pieces:
            kept.append(pc)
            pp, pd = samples(pc['g'], step)
            for (x, z), (dx, dz) in zip(pp, pd):
                grid[(int(x // cell), int(z // cell))].append((x, z, dx, dz, hc, pc['a'], pc['b']))
    return kept


# ------------------------------------------------------------------ network repair
def to_edges(chains):
    return [dict(c) for c in chains]


def degree(chains):
    d = collections.Counter()
    for c in chains:
        d[c['a']] += 1
        d[c['b']] += 1
    return d


def split_at(chains, cuts):
    """cuts: chain index -> list of (distance along, node id); splits those chains. A cut that
    lands within half a metre of an end or of another cut is the same node: ids are merged."""
    out, alias = [], {}
    for i, c in enumerate(chains):
        if i not in cuts:
            out.append(c)
            continue
        g = c['g']
        L = g.length
        stops = [(0.0, c['a'])]
        for d, n in sorted(cuts[i]):
            if d - stops[-1][0] < 0.5:
                alias[n] = stops[-1][1]
            elif L - d < 0.5:
                alias[n] = c['b']
            else:
                stops.append((d, n))
        stops.append((L, c['b']))
        for (d0, n0), (d1, n1) in zip(stops, stops[1:]):
            piece = shapely.ops.substring(g, d0, d1)
            if piece.geom_type == 'LineString' and piece.length >= 0.5:
                out.append({**c, 'g': piece, 'a': n0, 'b': n1, 'inner': []})
    def root(n):
        while n in alias:
            n = alias[n]
        return n
    for c in out:
        c['a'], c['b'] = root(c['a']), root(c['b'])
    return out


def add_crossings(chains):
    """a junction wherever two roads cross without sharing a node"""
    tree = STRtree([c['g'] for c in chains])
    cuts, k = collections.defaultdict(list), 0
    for i, c in enumerate(chains):
        for j in tree.query(c['g']):
            if j <= i:
                continue
            o = chains[j]
            if not c['g'].intersects(o['g']):
                continue
            x = c['g'].intersection(o['g'])
            for p in getattr(x, 'geoms', [x]):
                if p.geom_type != 'Point':
                    continue
                shared = {c['a'], c['b']} & {o['a'], o['b']}
                ends = [Point(c['g'].coords[0]), Point(c['g'].coords[-1]), Point(o['g'].coords[0]), Point(o['g'].coords[-1])]
                if shared and min(p.distance(e) for e in ends) < 2:
                    continue
                k += 1
                nid = f'x:{k}'
                cuts[i].append((c['g'].project(p), nid))
                cuts[j].append((o['g'].project(p), nid))
    return split_at(chains, cuts), k


def snap_loose_ends(chains, reach=70):
    """join a dead end to the nearest other road close by (carriageway dropped, small gaps)"""
    deg = degree(chains)
    tree = STRtree([c['g'] for c in chains])
    cuts, k = collections.defaultdict(list), 0
    for i, c in enumerate(chains):
        for end in ('a', 'b'):
            nid = c[end]
            if deg[nid] != 1 or nid.startswith('edge:'):
                continue
            p = Point(c['g'].coords[0] if end == 'a' else c['g'].coords[-1])
            best, bd = None, reach
            for j in tree.query(p.buffer(reach)):
                if j == i:
                    continue
                d = chains[j]['g'].distance(p)
                if d < bd:
                    best, bd = j, d
            if best is None:
                continue
            o = chains[best]
            along = o['g'].project(p)
            q = o['g'].interpolate(along)
            # reuse an end of the target if the snap lands near it
            if along < 12:
                target = o['a']
                q = Point(o['g'].coords[0])
            elif along > o['g'].length - 12:
                target = o['b']
                q = Point(o['g'].coords[-1])
            else:
                k += 1
                target = f's:{k}'
                cuts[best].append((along, target))
            coords = list(c['g'].coords)
            if end == 'a':
                c['g'] = LineString([q.coords[0]] + coords)
                c['a'] = target
                grow = c['g'].length - LineString(coords).length
                c['inner'] = [(d + grow, n) for d, n in c.get('inner', [])]
            else:
                c['g'] = LineString(coords + [q.coords[0]])
                c['b'] = target
            deg[target] += 1
    return split_at(chains, cuts), k


def drop_stubs_and_islands(chains, stub=120, island=900):
    for _ in range(3):
        deg = degree(chains)
        chains = [c for c in chains if not (c['g'].length < stub and (deg[c['a']] == 1 or deg[c['b']] == 1) and not (c['a'].startswith('edge:') or c['b'].startswith('edge:')))]
    # connected components
    parent = {}
    def find(x):
        while parent.setdefault(x, x) != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x
    for c in chains:
        parent[find(c['a'])] = find(c['b'])
    size = collections.Counter()
    for c in chains:
        size[find(c['a'])] += c['g'].length
    biggest = max(size.values())
    return [c for c in chains if size[find(c['a'])] >= island or size[find(c['a'])] == biggest]


# ------------------------------------------------------------------ water, land, land use
def load_areas():
    land = []
    for row in pq.read_table(os.path.join(CACHE, 'land.parquet')).to_pylist():
        if row['subtype'] == 'land' and row['class'] in ('land', 'island', 'islet'):
            g = proj(shapely.from_wkb(row['geometry']))
            if g.area > 2000:
                land.append(g)
    land = unary_union(land).intersection(BOX.buffer(200))
    sea = BOX.difference(land).buffer(0)
    water = []
    for row in pq.read_table(os.path.join(CACHE, 'water.parquet')).to_pylist():
        g = proj(shapely.from_wkb(row['geometry']))
        st = row['subtype']
        if g.geom_type in ('Polygon', 'MultiPolygon'):
            if st in ('river', 'water', 'pond', 'lake', 'reservoir') and g.area > 1500:
                water.append(g)
        elif st == 'river':
            water.append(g.buffer(14))
    water = unary_union(water).intersection(BOX).difference(sea).buffer(0)
    lu = collections.defaultdict(list)
    LU = {'industrial': 'industry', 'works': 'industry', 'commercial': 'commerce', 'retail': 'commerce', 'park': 'park', 'grass': 'park', 'pitch': 'park', 'orchard': 'trees', 'cemetery': 'park'}
    for row in pq.read_table(os.path.join(CACHE, 'lu.parquet')).to_pylist():
        k = LU.get(row['class'])
        if k:
            g = proj(shapely.from_wkb(row['geometry']))
            if g.geom_type in ('Polygon', 'MultiPolygon') and g.area > 4000:
                lu[k].append(g)
    for row in pq.read_table(os.path.join(CACHE, 'land.parquet')).to_pylist():
        if row['subtype'] == 'forest':
            g = proj(shapely.from_wkb(row['geometry']))
            if g.geom_type in ('Polygon', 'MultiPolygon') and g.area > 4000:
                lu['trees'].append(g)
    lu = {k: unary_union(v).intersection(BOX).buffer(0) for k, v in lu.items()}
    return sea, water, lu


def enc_polys(g, tol):
    g = g.simplify(tol, preserve_topology=True)
    out = []
    for p in getattr(g, 'geoms', [g]):
        if p.geom_type != 'Polygon' or p.area < 400:
            continue
        out.append([enc_line(list(p.exterior.coords)[:-1])] + [enc_line(list(h.coords)[:-1]) for h in p.interiors if Polygon(h).area > 400])
    return out


from shapely.geometry import Polygon  # noqa: E402


def density_grid(cell=100):
    """building footprint coverage per cell (0..255), on a grid over the bounds"""
    x0, z0, x1, z1 = BOX.bounds
    nx, nz = int(math.ceil((x1 - x0) / cell)), int(math.ceil((z1 - z0) / cell))
    cov = np.zeros((nz, nx))
    floors = np.zeros((nz, nx))
    fcount = np.zeros((nz, nx))
    t = pq.read_table(os.path.join(CACHE, 'buildings.parquet'), columns=['geometry', 'num_floors', 'height'])
    geoms = proj(shapely.from_wkb(np.array(t.column('geometry').to_pylist(), dtype=object)))
    areas = shapely.area(geoms)
    cent = shapely.get_coordinates(shapely.centroid(geoms))
    nf = t.column('num_floors').to_pylist()
    hh = t.column('height').to_pylist()
    ix = ((cent[:, 0] - x0) // cell).astype(int)
    iz = ((cent[:, 1] - z0) // cell).astype(int)
    ok = (ix >= 0) & (ix < nx) & (iz >= 0) & (iz < nz)
    np.add.at(cov, (iz[ok], ix[ok]), areas[ok])
    for k in np.nonzero(ok)[0]:
        f = nf[k] or (round(hh[k] / 3.2) if hh[k] else None)
        if f:
            floors[iz[k], ix[k]] += f
            fcount[iz[k], ix[k]] += 1
    frac = np.clip(cov / (cell * cell), 0, 1)
    dens = np.round(np.sqrt(frac) * 255).astype(np.uint8)  # sqrt: more resolution at the low end
    fl = np.where(fcount > 0, np.clip(np.round(floors / np.maximum(1, fcount)), 0, 40), 0).astype(np.uint8)
    lat0, lon0 = unproj(x0, z0)
    return dict(cell=cell, nx=nx, nz=nz, north=round(lat0, 6), west=round(lon0, 6),
                cover=base64.b64encode(dens.tobytes()).decode(), floors=base64.b64encode(fl.tobytes()).decode())


# ------------------------------------------------------------------ the depot site
# yard footprint in game metres around the depot centre (src/data/yard.ts): pad, apron, gate
YARD = dict(x0=-90, x1=90, z0=-58, z1=72)


def find_depot(chains, water, sea, buildings_tree, buildings):
    """an empty spot near Navsari for the yard, with a real road just south of its gate"""
    cx, cz = (CFG['depot_near'][1] - LON0) * KX, (LAT0 - CFG['depot_near'][0]) * KY
    tree = STRtree([c['g'] for c in chains])
    best = None
    m = 1 / SCALE
    for r in range(0, 4000, 60):
        for a in np.linspace(0, 2 * math.pi, max(1, int(2 * math.pi * r / 60)), endpoint=False):
            ox, oz = cx + r * math.cos(a), cz + r * math.sin(a)
            yard = box(ox + YARD['x0'] * m - 40, oz + YARD['z0'] * m - 40, ox + YARD['x1'] * m + 40, oz + YARD['z1'] * m)
            hits = [chains[j] for j in tree.query(yard.buffer(60)) if chains[j]['g'].distance(yard) < HALF[chains[j]['cls']] * m + 30]
            if hits or yard.intersects(water) or yard.intersects(sea):
                continue
            if len(buildings_tree.query(yard.buffer(10 if SCALE >= 1 else 0))) > CFG['depot_max_buildings']:
                continue
            gate = Point(ox, oz + YARD['z1'] * m)
            # a road (tertiary or bigger) south of the gate, 40..200 game metres away
            cand = [(chains[j]['g'].distance(gate), j) for j in tree.query(gate.buffer(200 * m)) if chains[j]['cls'] != 'lane']
            cand = [(d, j) for d, j in cand if 40 * m < d < 200 * m]
            if not cand:
                continue
            d, j = min(cand)
            road = chains[j]['g']
            q = road.interpolate(road.project(gate))
            if q.y < gate.y + 20 * m:  # must be south of the gate
                continue
            lane = LineString([gate.coords[0], q.coords[0]])
            if any(chains[k]['g'].crosses(lane) for k in tree.query(lane) if k != j) or lane.intersects(water):
                continue
            score = r + d
            if best is None or score < best[0]:
                best = (score, ox, oz, q.x, q.y)
        if best and r > best[0]:
            break
    _, ox, oz, qx, qz = best
    return unproj(ox, oz), unproj(qx, qz)


# ------------------------------------------------------------------ building footprints (1:1 maps)
def largest_rect(m):
    """largest all-true axis-aligned rectangle in a boolean matrix: (area, r0, r1, c0, c1)"""
    best = (0, 0, 0, 0, 0)
    h = np.zeros(m.shape[1], dtype=int)
    for r in range(m.shape[0]):
        h = np.where(m[r], h + 1, 0)
        stack = []
        for c in range(len(h) + 1):
            cur = h[c] if c < len(h) else 0
            start = c
            while stack and stack[-1][1] >= cur:
                start, hh = stack.pop()
                a = hh * (c - start)
                if a > best[0]:
                    best = (a, r - hh + 1, r + 1, start, c)
            stack.append((start, cur))
    return best


def fit_rects(p):
    """a footprint as up to four rectangles (cx, cz, w, d, rot): its own rectangle when it is
    one, else the biggest rectangles inside it until nine tenths of it is covered"""
    mrr = shapely.minimum_rotated_rectangle(p)
    cs = list(mrr.exterior.coords)[:4]
    e1 = (cs[1][0] - cs[0][0], cs[1][1] - cs[0][1])
    e2 = (cs[2][0] - cs[1][0], cs[2][1] - cs[1][1])
    if math.hypot(*e2) > math.hypot(*e1):
        e1, e2 = e2, e1
    L1, L2 = math.hypot(*e1), math.hypot(*e2)
    ux, uz = e1[0] / L1, e1[1] / L1
    rot = math.atan2(-uz, ux)
    c = mrr.centroid
    if p.area >= 0.88 * mrr.area or p.area < 40:
        return [(c.x, c.y, L1, L2, rot)]
    # raster in the rectangle's frame, 0.5 m cells
    res = 0.5
    nu, nv = max(1, int(L1 / res)), max(1, int(L2 / res))
    us = (np.arange(nu) + 0.5) * res - L1 / 2
    vs = (np.arange(nv) + 0.5) * res - L2 / 2
    U, V = np.meshgrid(us, vs)  # rows: v, cols: u
    vx, vz = -uz, ux
    X = c.x + U * ux + V * vx
    Z = c.y + U * uz + V * vz
    m = shapely.contains_xy(p, X, Z)
    out, covered = [], 0.0
    for _ in range(4):
        a, r0, r1, c0, c1 = largest_rect(m)
        if a * res * res < 6:
            break
        u0, u1 = c0 * res - L1 / 2, c1 * res - L1 / 2
        v0, v1 = r0 * res - L2 / 2, r1 * res - L2 / 2
        cu, cv = (u0 + u1) / 2, (v0 + v1) / 2
        w, d = u1 - u0, v1 - v0
        out.append((c.x + cu * ux + cv * vx, c.y + cu * uz + cv * vz, w, d, rot) if w >= d else (c.x + cu * ux + cv * vx, c.y + cu * uz + cv * vz, d, w, rot + math.pi / 2))
        m[r0:r1, c0:c1] = False
        covered += a * res * res
        if covered >= 0.9 * p.area:
            break
    return out or [(c.x, c.y, L1, L2, rot)]


def footprints(chains, depot):
    """every building in the bounds as fitted rectangles with an estimated height and kind.
    The data has no heights here, so floors follow how built-up the place is: one or two in the
    villages, two to four in the town centres; big low floor plans are sheds; small buildings on
    the main roads in built-up places are shops (their long side to the road)."""
    t = pq.read_table(os.path.join(CACHE, 'buildings.parquet'), columns=['geometry', 'num_floors', 'height', 'bbox'])
    bb = t.column('bbox').to_pylist()
    keep = [i for i, b in enumerate(bb) if b['xmin'] < E and b['xmax'] > W and b['ymin'] < N and b['ymax'] > S]
    geoms = proj(shapely.from_wkb(np.array([t.column('geometry')[i].as_py() for i in keep], dtype=object)))
    nf = [t.column('num_floors')[i].as_py() for i in keep]
    hh = [t.column('height')[i].as_py() for i in keep]
    inside = shapely.within(shapely.centroid(geoms), BOX)
    # built-up share around each building: footprint cover on a 50 m grid, smoothed
    cell = 50
    x0, z0, x1, z1 = BOX.bounds
    nx, nz = int(math.ceil((x1 - x0) / cell)), int(math.ceil((z1 - z0) / cell))
    cov = np.zeros((nz, nx))
    cent = shapely.get_coordinates(shapely.centroid(geoms))
    ix = np.clip(((cent[:, 0] - x0) // cell).astype(int), 0, nx - 1)
    iz = np.clip(((cent[:, 1] - z0) // cell).astype(int), 0, nz - 1)
    np.add.at(cov, (iz, ix), shapely.area(geoms))
    sm = cov.copy()
    for dz, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)):
        sm += np.roll(np.roll(cov, dz, 0), dx, 1)
    built = np.clip(sm / (5 * cell * cell), 0, 1)
    main = [c for c in chains if c['cls'] in ('nh', 'major', 'sh', 'town')]
    mtree = STRtree([c['g'] for c in main])
    dx_, dz_ = (depot[1] - LON0) * KX, (LAT0 - depot[0]) * KY
    yard = box(dx_ + YARD['x0'] - 5, dz_ + YARD['z0'] - 5, dx_ + YARD['x1'] + 5, dz_ + YARD['z1'] + 5)
    out, plat, plon, n_b, kinds = [], 0, 0, 0, collections.Counter()
    for k, g in enumerate(geoms):
        if not inside[k] or g.is_empty:
            continue
        g = g if g.geom_type == 'Polygon' else max(g.geoms, key=lambda q: q.area)
        g = g.buffer(0)
        if g.geom_type != 'Polygon' or g.area < 8 or g.intersects(yard):
            continue
        area = g.area
        b = built[iz[k], ix[k]]
        h = (math.sin(k * 12.9898) * 43758.5453) % 1  # stable per building
        if nf[k]:
            floors = float(nf[k])
        elif hh[k]:
            floors = max(1.0, round(hh[k] / 3.1))
        elif area > 600:
            floors = 2.0
        elif b > 0.3:
            floors = [2, 3, 3, 4, 4, 5][int(h * 6)]
        elif b > 0.15:
            floors = [1, 2, 2, 3][int(h * 4)]
        else:
            floors = [1, 1, 2][int(h * 3)]
        if area < 25:
            floors = 1.0
        elif area < 50:
            floors = min(floors, 2.0)
        style = 2 if area > 600 and floors <= 2 else 0
        rects = fit_rects(g)
        if style == 0 and b > 0.12 and area < 500:
            cpt = g.centroid
            near = [(main[j]['g'].distance(cpt), j) for j in mtree.query(cpt.buffer(26))]
            if near:
                d, j = min(near)
                if d < 26:
                    style = 1
                    road = main[j]['g']
                    a = road.project(cpt)
                    p0, p1 = road.interpolate(max(0, a - 2)), road.interpolate(min(road.length, a + 2))
                    tx, tz = p1.x - p0.x, p1.y - p0.y
                    tl = math.hypot(tx, tz) or 1
                    fixed = []
                    for (cx, cz, w, dd, rot) in rects:
                        ux, uz = math.cos(rot), -math.sin(rot)
                        if abs(ux * tx + uz * tz) / tl < 0.7071:  # long side not along the road: turn
                            w, dd, rot = dd, w, rot + math.pi / 2
                        fixed.append((cx, cz, w, dd, rot))
                    rects = fixed
        kinds[style] += 1
        n_b += 1
        for (cx, cz, w, dd, rot) in rects:
            lat, lon = unproj(cx, cz)
            a, bq = round(lat * Q), round(lon * Q)
            rot = math.atan2(math.sin(rot), math.cos(rot))
            out += [a - plat, bq - plon, round(w * 10), round(dd * 10), round(rot * 1000), round(floors * 10), style]
            plat, plon = a, bq
    print('footprints', n_b, 'buildings as', len(out) // 7, 'rectangles; kinds', dict(kinds))
    return out


# ------------------------------------------------------------------ main
def main():
    edges, rails = load_edges()
    print('edges', len(edges), 'rail pieces', len(rails))
    edges = clip_edges(edges)
    chains = build_chains(edges, through=True)
    print('chains', len(chains), 'km', round(sum(c['g'].length for c in chains) / 1000))
    chains = prune_parallel(chains)
    print('after prune', len(chains), 'km', round(sum(c['g'].length for c in chains) / 1000))
    chains = split_inner(chains)
    chains, k = add_crossings(chains)
    print('crossings added', k)
    chains, k = snap_loose_ends(chains, CFG['snap'])
    print('loose ends snapped', k)
    chains = drop_stubs_and_islands(chains, CFG['stub'], CFG['island'])
    # final roads: merge through two-way nodes of the same kind again
    chains = build_chains([dict(c) for c in chains])
    deg = degree(chains)
    print('roads', len(chains), 'km', round(sum(c['g'].length for c in chains) / 1000), 'junctions', sum(1 for v in deg.values() if v >= 3))
    by = collections.Counter()
    for c in chains:
        by[c['cls']] += c['g'].length / 1000
    print({k: round(v) for k, v in by.items()})

    # rail: merge, one line per double track
    rail = linemerge(unary_union([g.intersection(BOX) for g in rails]))
    rail_lines = sorted([g for g in getattr(rail, 'geoms', [rail]) if g.length > 1500], key=lambda g: -g.length)
    keep_rail = []
    for g in rail_lines:
        if any(g.intersection(k.buffer(40)).length > 0.4 * g.length for k in keep_rail):
            continue
        keep_rail.append(g)
    print('rail lines', len(keep_rail), 'km', round(sum(g.length for g in keep_rail) / 1000))

    sea, water, lu = load_areas()
    print('sea km2', round(sea.area / 1e6), 'water km2', round(water.area / 1e6, 1), {k: round(v.area / 1e6, 1) for k, v in lu.items()})

    bt = pq.read_table(os.path.join(CACHE, 'buildings.parquet'), columns=['geometry'])
    bgeo = proj(shapely.centroid(shapely.from_wkb(np.array(bt.column('geometry').to_pylist(), dtype=object))))
    btree = STRtree(bgeo)
    depot, gate_road = find_depot(chains, water, sea, btree, bgeo)
    print('depot', depot, 'lane to', gate_road)

    # node ids -> short ids
    ids = {}
    def nid(n):
        if n not in ids:
            ids[n] = ('e' if n.startswith('edge:') else 'n') + str(len(ids))
        return ids[n]
    roads = []
    for c in chains:
        g = c['g'].simplify(1.5)
        roads.append(dict(cls=c['cls'], ref=c['ref'], name=c['name'], oneway=c['oneway'], a=nid(c['a']), b=nid(c['b']), p=enc_line(list(g.coords))))
    out = dict(
        source='Overture Maps Foundation, release 2026-12-16.0 (OpenStreetMap contributors, ODbL; and others)',
        bounds=dict(south=S, north=N, west=W, east=E), scale=SCALE, q=Q,
        depot=[round(depot[0], 6), round(depot[1], 6)], depotRoad=[round(gate_road[0], 6), round(gate_road[1], 6)],
        roads=roads,
        rail=[enc_line(list(g.simplify(3).coords)) for g in keep_rail],
        sea=enc_polys(sea, 12),
        water=enc_polys(water, 4),
        landuse={k: enc_polys(v, 10) for k, v in lu.items()},
        buildings=density_grid(),
    )
    if CFG['footprints']:
        out['footprints'] = footprints(chains, depot)
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, 'w') as f:
        json.dump(out, f, separators=(',', ':'))
    print('wrote', OUT, round(os.path.getsize(OUT) / 1e6, 2), 'MB')


if __name__ == '__main__':
    main()
