# Step 2 of the real map: turn the Overture extract and the rasters (tools/realmap/cache, see
# extract.py) into the compact source file the world pipeline reads (src/data/real/amalsad.json).
#
# The map is Amalsad to Bilimora in South Gujarat at true size (1:1):
#  - every road and lane the data has (tracks and private service roads aside), cut only where
#    the data draws one road twice; SH 179 and SH 704 (tagged primary) are two-lane state
#    highways, secondary and tertiary roads are district / town roads, the rest single-lane;
#  - a junction wherever two roads cross without one, loose ends joined up;
#  - the railway lines, rivers and ponds;
#  - every building footprint as one to four fitted rectangles, with an estimated height and
#    roof (the data has no heights here);
#  - the towns from the data (Amalsad, Bilimora) and landmarks (stations, petrol pumps, temples,
#    schools, hospitals) by kind only;
#  - land cover (ESA WorldCover 10 m), the colour of the ground (Sentinel-2, January 2025) and the
#    lie of the land (Copernicus DEM, smoothed);
#  - an empty site for the RTE depot at Amalsad, beside a real road.
#
# Needs: pip install pyarrow shapely numpy. Usage: python3 tools/realmap/build.py
import base64, collections, json, math, os, zlib
import numpy as np
import pyarrow.parquet as pq
import shapely
import shapely.geometry
from shapely import LineString, Point, STRtree, box
from shapely.ops import linemerge, unary_union

HERE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.path.join(HERE, 'cache')
OUT = os.path.join(HERE, '..', '..', 'src', 'data', 'real', 'amalsad.json')

# playable bounds (lat/lon): Amalsad in the north, Bilimora and the Ambika in the south
W, S, E, N = 72.935, 20.750, 72.995, 20.835
SCALE = 1
LAT0, LON0 = (S + N) / 2, (W + E) / 2
KX = 111320 * math.cos(math.radians(LAT0))
KY = 110574
Q = 1e6  # output: lat/lon in 1/Q degree integers (11 cm)
DEPOT_NEAR = (20.8157, 72.9561)  # Amalsad (the locality point in the data)
CFG = dict(snap=6, stub=6, island=300)

RANK = {'motorway': 6, 'trunk': 5, 'primary': 4, 'secondary': 3, 'tertiary': 2, 'residential': 1, 'unclassified': 1, 'living_street': 1}
GAME_CLASS = {'motorway': 'nh', 'trunk': 'nh', 'primary': 'sh', 'secondary': 'town', 'tertiary': 'town'}
# half the paved width in the game, m (must match PROFILES in src/world/profiles.ts). Indian Road
# Congress widths: NH four lanes divided; SH two 3.5 m lanes and shoulders; district and town
# roads about 6 m; village roads single-lane, 3.75 m, with edges.
HALF = {'nh': 10, 'major': 6, 'sh': 4.75, 'town': 3.25, 'lane': 2.0}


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
    """metres to keep between two parallel roads' paving: real roads are where they are, only a
    road drawn twice goes"""
    return 0.5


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
                    for (px, pz, pdx, pdz, ph, na, nb, ea, eb) in grid.get((ix, iz), ()):
                        T = (hc + ph + room(hc, ph)) / SCALE
                        if abs(dx * pdx + dz * pdz) < 0.75 or abs((x - px) * pdx + (z - pz) * pdz) > step:
                            continue  # not beside it: crossing, or the road carries on ahead
                        if abs((x - px) * pdz - (z - pz) * pdx) > T:
                            continue
                        # next to a road it joins at a shared junction: that is a continuation
                        if any(n in ends and (x - ends[n][0]) ** 2 + (z - ends[n][1]) ** 2 < T * T for n in (na, nb)):
                            continue
                        # or ends near the end of one (the two meet end to end, perhaps through a
                        # short piece): the road carries on, it is not drawn twice
                        if any(math.dist((x, z), e) < T + step and min(math.dist(e, o) for o in ends.values()) < 15 for e in (ea, eb)):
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
            ea, eb = pc['g'].coords[0], pc['g'].coords[-1]
            for (x, z), (dx, dz) in zip(pp, pd):
                grid[(int(x // cell), int(z // cell))].append((x, z, dx, dz, hc, pc['a'], pc['b'], ea, eb))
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


def snap_loose_ends(chains, reach=70, cut_reach=30):
    """join a dead end to the nearest other road close by (carriageway dropped, small gaps); an
    end left where prune_parallel took out a stretch beside a kept road reaches further, back to
    that road"""
    deg = degree(chains)
    tree = STRtree([c['g'] for c in chains])
    cuts, k = collections.defaultdict(list), 0
    for i, c in enumerate(chains):
        for end in ('a', 'b'):
            nid = c[end]
            if deg[nid] != 1 or nid.startswith('edge:'):
                continue
            p = Point(c['g'].coords[0] if end == 'a' else c['g'].coords[-1])
            r = cut_reach if nid.startswith('cut:') else reach
            best, bd = None, r
            for j in tree.query(p.buffer(r)):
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
    """an empty spot near Amalsad for the yard (no building on it), with a real road just south of its gate"""
    cx, cz = (DEPOT_NEAR[1] - LON0) * KX, (LAT0 - DEPOT_NEAR[0]) * KY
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
            if len(buildings_tree.query(yard.buffer(10))):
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
    """a footprint as up to six rectangles (cx, cz, w, d, rot): its own rectangle when it is
    one, else the biggest rectangles inside it until 95% of it is covered"""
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
    if p.area >= 0.93 * mrr.area or p.area < 25:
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
    for _ in range(6):
        a, r0, r1, c0, c1 = largest_rect(m)
        if a * res * res < 4:
            break
        u0, u1 = c0 * res - L1 / 2, c1 * res - L1 / 2
        v0, v1 = r0 * res - L2 / 2, r1 * res - L2 / 2
        cu, cv = (u0 + u1) / 2, (v0 + v1) / 2
        w, d = u1 - u0, v1 - v0
        out.append((c.x + cu * ux + cv * vx, c.y + cu * uz + cv * vz, w, d, rot) if w >= d else (c.x + cu * ux + cv * vx, c.y + cu * uz + cv * vz, d, w, rot + math.pi / 2))
        m[r0:r1, c0:c1] = False
        covered += a * res * res
        if covered >= 0.95 * p.area:
            break
    return out or [(c.x, c.y, L1, L2, rot)]


def footprints(chains, depot):
    """
    Every building in the bounds as fitted rectangles with its height and kind. The outlines are
    Google Open Buildings v3 (traced by Google from its satellite images; ob_polygons.csv, see
    extract.py): every one Google is sure of (confidence 0.7 and up), and the less sure ones
    (0.65-0.7) where the 2023 height map also sees a building; then the Overture outlines Google
    does not have (hand-mapped OpenStreetMap ones and others). Heights are
    measured (Google Open Buildings 2.5D, 2023) where that map sees the building, else estimated
    from how built-up the place is. Buildings that map sees and the footprints miss (new since the
    footprints were traced) are added from its outlines. A single-storey house whose roof looks
    terracotta on the satellite image has a clay-tile roof. Big low floor plans are sheds; small
    buildings on the main roads in built-up places are shops (their long side to the road).
    Styles: 0 flat-roofed house, 1 shop, 2 shed, 4 house with a tiled roof.
    """
    gob, conf = google_buildings()
    t = pq.read_table(os.path.join(CACHE, 'buildings.parquet'), columns=['geometry', 'num_floors', 'height', 'bbox'])
    bb = t.column('bbox').to_pylist()
    keep = [i for i, b in enumerate(bb) if b['xmin'] < E and b['xmax'] > W and b['ymin'] < N and b['ymax'] > S]
    ov = shapely.from_wkb(np.array([t.column('geometry')[i].as_py() for i in keep], dtype=object))
    # an Overture outline counts as Google's own when Google covers most of it
    gtree = STRtree(gob)
    ov_keep = []
    for k, g in enumerate(ov):
        g = g.buffer(0)
        if g.is_empty:
            continue
        cover = sum(g.intersection(gob[j]).area for j in gtree.query(g))
        if cover < 0.3 * g.area:
            ov_keep.append(k)
    ll = list(gob) + [ov[k] for k in ov_keep]
    nf = [None] * len(gob) + [t.column('num_floors')[keep[k]].as_py() for k in ov_keep]
    hh = [None] * len(gob) + [t.column('height')[keep[k]].as_py() for k in ov_keep]
    measured, extra = building_heights(ll)
    # the less sure of Google's outlines only where the 2023 height map sees a building too
    sure = [conf[k] >= 0.7 or np.isfinite(measured[k]) for k in range(len(gob))] + [True] * len(ov_keep)
    print('outlines: google', len(gob), f'({sum(sure[:len(gob)])} kept),', 'overture not in google', len(ov_keep), 'of', len(ov))
    ll = [g for g, k in zip(ll, sure) if k]
    nf = [v for v, k in zip(nf, sure) if k]
    hh = [v for v, k in zip(hh, sure) if k]
    measured = measured[np.array(sure)]
    # the buildings the footprints miss, kept where they are building-sized and off the roads
    roads = STRtree([c['g'] for c in chains])
    add = []
    for poly, hgt in extra:
        g = proj(poly)
        if g.area < 30 or not np.isfinite(hgt) or hgt < 2.2:
            continue
        g = g.simplify(0.8)
        if any(chains[j]['g'].distance(g) < HALF[chains[j]['cls']] + 0.5 for j in roads.query(g.buffer(12))):
            continue
        add.append((g, hgt))
    geoms = list(proj(ll)) + [g for g, _ in add]
    nf += [None] * len(add)
    hh += [None] * len(add)
    measured = np.concatenate([measured, [h for _, h in add]])
    inside = shapely.within(shapely.centroid(np.array(geoms, dtype=object)), BOX)
    built, cell, x0, z0, ix, iz = built_share(geoms)
    # roof colour from the satellite image (about 9 m a pixel): red-brown over a small house
    r = np.load(os.path.join(CACHE, 'rasters.npz'))
    sat, sres, swest, snorth = r['sat'].astype(np.float32), float(r['res']), float(r['west']), float(r['north'])
    def redness(g):
        lat, lon = unproj(g.centroid.x, g.centroid.y)
        j, i = int((snorth - lat) / sres), int((lon - swest) / sres)
        if not (0 <= j < sat.shape[0] and 0 <= i < sat.shape[1]):
            return 0.0
        c = sat[j, i]
        ring = sat[max(0, j - 3):j + 4, max(0, i - 3):i + 4].reshape(-1, 3)
        rr = np.median(ring[:, 0] / np.maximum(1.0, ring[:, 1]))
        # redder than the ground around it, and red in itself
        return float(c[0] / max(1.0, c[1]) - rr) if c[0] / max(1.0, c[1]) > 1.12 else -1.0
    main = [c for c in chains if c['cls'] in ('nh', 'major', 'sh', 'town')]
    mtree = STRtree([c['g'] for c in main])
    dx_, dz_ = (depot[1] - LON0) * KX, (LAT0 - depot[0]) * KY
    yard = box(dx_ + YARD['x0'] - 5, dz_ + YARD['z0'] - 5, dx_ + YARD['x1'] + 5, dz_ + YARD['z1'] + 5)
    out, plat, plon, n_b, kinds, fl, n_meas = [], 0, 0, 0, collections.Counter(), collections.Counter(), 0
    reds = []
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
        H = float(measured[k])
        if np.isfinite(H) and H >= 2.2:
            height = min(H, 45.0)
            n_meas += 1
        else:
            if nf[k]:
                floors = float(nf[k])
            elif hh[k]:
                floors = max(1.0, round(hh[k] / 3.1))
            elif area > 600:
                floors = 2.0
            elif b > 0.35:
                floors = [1, 2, 2, 3, 3, 4][int(h * 6)]
            elif b > 0.18:
                floors = [1, 2, 2, 3][int(h * 4)]
            else:
                floors = [1, 1, 1, 2][int(h * 4)]
            if area < 30:
                floors = 1.0
            elif area < 60:
                floors = min(floors, 2.0)
            height = floors * 3.1 + 0.7
        storeys = max(1, round((height - 0.7) / 3.1))
        rects = fit_rects(g)
        style = 2 if area > 600 and height < 9 else 0
        red = redness(g)
        if style == 0 and storeys == 1 and area < 260:
            reds.append(red)
            if red > TILE_RED:
                style = 4
        if style == 4:
            # the measured height is the ridge: walls below a roof rising about half the half-width
            half = min(min(w, dd) for (_, _, w, dd, _) in rects) / 2
            height = max(2.6, height - min(2.4, (half + 0.5) * 0.47))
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
        fl[storeys] += 1
        n_b += 1
        floors = max(0.6, (height - 0.7) / 3.1)  # the game's height is floors x 3.1 m + 0.7 m
        for (cx, cz, w, dd, rot) in rects:
            lat, lon = unproj(cx, cz)
            a, bq = round(lat * Q), round(lon * Q)
            rot = math.atan2(math.sin(rot), math.cos(rot))
            out += [a - plat, bq - plon, round(w * 10), round(dd * 10), round(rot * 1000), round(floors * 10), style]
            plat, plon = a, bq
    print('footprints', n_b, f'buildings ({len(add)} added from the 2023 map, {n_meas} with measured heights) as', len(out) // 7, 'rectangles; kinds', dict(kinds), 'storeys', dict(sorted(fl.items())),
          'roof redness over ground p25/50/75/90', np.round(np.percentile(reds, [25, 50, 75, 90]), 3) if reds else None)
    return out


# a single-storey roof this much redder (red over green) than the ground around it on the
# satellite image is clay tile
TILE_RED = 0.03


def built_share(geoms, cell=50):
    """share of the ground built on around each building: footprint cover on a 50 m grid,
    smoothed over the neighbouring cells"""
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
    return np.clip(sm / (5 * cell * cell), 0, 1), cell, x0, z0, ix, iz


# ------------------------------------------------------------------ towns and landmarks
GU = {'Amalsad': 'અમલસાડ', 'Bilimora': 'બીલીમોરા'}
HI = {'Amalsad': 'अमलसाड', 'Bilimora': 'बिलिमोरा'}
LANDMARK = {'train_station': 'station', 'gas_station': 'fuel', 'hindu_place_of_worship': 'temple', 'place_of_worship': 'temple',
            'elementary_school': 'school', 'high_school': 'school', 'place_of_learning': 'school', 'college_university': 'college', 'hospital': 'hospital'}


def towns_and_landmarks():
    """the towns in the bounds (locality points in the data), each with the radius of its built-up
    area; and landmarks by kind (no names: they are real businesses)"""
    bt = pq.read_table(os.path.join(CACHE, 'buildings.parquet'), columns=['geometry'])
    geoms = proj(shapely.from_wkb(np.array(bt.column('geometry').to_pylist(), dtype=object)))
    built, cell, x0, z0, _, _ = built_share(geoms)
    towns = []
    for r in pq.read_table(os.path.join(CACHE, 'divisions.parquet')).to_pylist():
        if r['subtype'] != 'locality':
            continue
        g = proj(shapely.from_wkb(r['geometry']).centroid)
        if not BOX.contains(g):
            continue
        # the built-up area round the point: connected cells over 12 % built
        i0, j0 = int((g.x - x0) // cell), int((g.y - z0) // cell)
        seen, todo = set(), [(j0, i0)]
        while todo:
            j, i = todo.pop()
            if (j, i) in seen or not (0 <= j < built.shape[0] and 0 <= i < built.shape[1]) or built[j, i] < 0.12:
                continue
            seen.add((j, i))
            todo += [(j + 1, i), (j - 1, i), (j, i + 1), (j, i - 1)]
        radius = round(math.sqrt(len(seen) * cell * cell / math.pi))
        name = r['names']['primary']
        lat, lon = unproj(g.x, g.y)
        towns.append(dict(id=name.lower(), en=name, gu=GU.get(name, name), hi=HI.get(name, name), at=[round(lat, 6), round(lon, 6)],
                          kind='town' if radius > 900 else 'village', radius=max(radius, 250)))
    marks, seen = [], []
    for r in pq.read_table(os.path.join(CACHE, 'pois.parquet')).to_pylist():
        k = LANDMARK.get(r['basic_category'])
        if not k or (r['confidence'] or 0) < 0.5:
            continue
        g = proj(shapely.from_wkb(r['geometry']))
        if not BOX.contains(g) or any(kk == k and g.distance(p) < 120 for kk, p in seen):
            continue
        seen.append((k, g))
        lat, lon = unproj(g.x, g.y)
        marks.append(dict(k=k, at=[round(lat, 6), round(lon, 6)]))
    print('towns', [(t['en'], t['radius']) for t in towns], 'landmarks', dict(collections.Counter(m['k'] for m in marks)))
    return towns, marks


# ------------------------------------------------------------------ land cover, ground colour, terrain
def rasters_out():
    """land cover and ground colour on a lat/lon grid over the bounds (zlib, base64), and the
    land's height on a coarse grid: the surface model with trees and roofs averaged away"""
    r = np.load(os.path.join(CACHE, 'rasters.npz'))
    res, west, north = float(r['res']), float(r['west']), float(r['north'])
    i0, i1 = round((W - west) / res), round((E - west) / res)
    j0, j1 = round((north - N) / res), round((north - S) / res)
    wc = r['wc'][j0:j1, i0:i1]
    sat = r['sat'][j0:j1, i0:i1]
    # the colour at 2 cells (about 19 m): enough for fields and orchards seen from the road
    sat2 = sat[: sat.shape[0] // 2 * 2, : sat.shape[1] // 2 * 2].reshape(sat.shape[0] // 2, 2, sat.shape[1] // 2, 2, 3).mean(axis=(1, 3)).astype(np.uint8)
    # heights: 12-cell blocks (about 110 m), the lowest fifth of each (ground between the trees),
    # then smoothed
    dem = r['dem'][j0:j1, i0:i1]
    B = 12
    hb = dem[: dem.shape[0] // B * B, : dem.shape[1] // B * B].reshape(dem.shape[0] // B, B, dem.shape[1] // B, B)
    low = np.percentile(hb.transpose(0, 2, 1, 3).reshape(hb.shape[0], hb.shape[2], -1), 20, axis=2)
    for _ in range(3):
        p = np.pad(low, 1, mode='edge')
        low = (p[1:-1, 1:-1] * 4 + p[:-2, 1:-1] + p[2:, 1:-1] + p[1:-1, :-2] + p[1:-1, 2:]) / 8
    enc = lambda a: base64.b64encode(zlib.compress(np.ascontiguousarray(a).tobytes(), 9)).decode()
    print('land cover', wc.shape, {int(k): round(float(v) / wc.size, 3) for k, v in zip(*np.unique(wc, return_counts=True)) if v / wc.size > 0.001},
          'ground height', round(float(low.min()), 1), '..', round(float(low.max()), 1), 'm')
    return dict(
        cover=dict(west=W, north=N, res=res, nx=wc.shape[1], nz=wc.shape[0], wc=enc(wc)),
        colour=dict(west=W, north=N, res=res * 2, nx=sat2.shape[1], nz=sat2.shape[0], rgb=enc(sat2)),
        height=dict(west=W, north=N, res=res * B, nx=low.shape[1], nz=low.shape[0], dm=enc(np.round(low * 10).astype(np.int16))),
    )



# ------------------------------------------------------------------ hi-res: every tree, every building's height
HRES = 1e-5  # degrees: about 1.04 m east-west and 1.1 m north-south here


def hires_grid(names, band, nodata=None, resampling='bilinear'):
    """a raster from the cache warped onto a lat/lon grid over the bounds at HRES (NaN where none)"""
    import rasterio
    from rasterio.transform import from_origin
    from rasterio.warp import Resampling, reproject
    nx, ny = round((E - W) / HRES), round((N - S) / HRES)
    out = np.full((ny, nx), np.nan, np.float32)
    for name in names:
        tmp = np.full((ny, nx), np.nan, np.float32)
        with rasterio.open(os.path.join(CACHE, name)) as r:
            reproject(rasterio.band(r, band), tmp, src_nodata=nodata, dst_transform=from_origin(W, N, HRES, HRES),
                      dst_crs='EPSG:4326', dst_nodata=np.nan, resampling=getattr(Resampling, resampling))
        out = np.where(np.isnan(out), tmp, out)
    return out


def hires_shape():
    return round((N - S) / HRES), round((E - W) / HRES)


def trees_out():
    """
    Every tree from the 1 m canopy height map: crowns found as the local tops of the canopy and
    the ground each top drains (watershed). A crown up to 6 m across its radius is one tree, its
    height the top of the canopy there; bigger closed canopies (the orchards and groves) are
    planted on a 7 m grid inside their real outline, each tree as tall as the canopy above it.
    """
    from scipy import ndimage as ndi
    from skimage.feature import peak_local_max
    from skimage.segmentation import watershed
    chm = np.nan_to_num(hires_grid(['chm.tif'], 1, resampling='bilinear'), nan=0.0)
    mx = KX * HRES
    mz = KY * HRES
    cs = ndi.gaussian_filter(chm, 0.8)
    mask = cs >= 2.0
    lab, _ = ndi.label(mask)
    peaks = peak_local_max(cs, min_distance=3, threshold_abs=2.5, labels=lab)
    markers = np.zeros(cs.shape, np.int32)
    markers[tuple(peaks.T)] = np.arange(1, len(peaks) + 1)
    seg = watershed(-cs, markers, mask=mask)
    ids = np.arange(1, len(peaks) + 1)
    area = ndi.sum(np.ones_like(cs), seg, ids) * mx * mz
    top = ndi.maximum(chm, seg, ids)
    rad = np.sqrt(area / math.pi)
    single = rad <= 6
    J, I = list(peaks[single, 0]), list(peaks[single, 1])
    H, R = list(top[single]), list(rad[single])
    # closed canopy: a 7 m lattice inside the big crowns
    big = np.zeros(len(ids) + 1, bool)
    big[1:] = ~single
    sj, si = round(7 / mz), round(7 / mx)
    lj, li = np.mgrid[sj // 2:cs.shape[0]:sj, si // 2:cs.shape[1]:si]
    lj, li = lj.ravel(), li.ravel()
    on = big[seg[lj, li]] & (cs[lj, li] > 2.5)
    hmax = ndi.maximum_filter(chm, size=5)
    J += list(lj[on])
    I += list(li[on])
    H += list(hmax[lj[on], li[on]])
    R += [3.8] * int(on.sum())
    J, I, H, R = (np.array(a) for a in (J, I, H, R))
    o = np.lexsort((I, J))
    J, I, H, R = J[o], I[o], H[o], R[o]
    dj = np.diff(J, prepend=0).astype(np.uint16)
    enc = lambda a: base64.b64encode(zlib.compress(np.ascontiguousarray(a).tobytes(), 9)).decode()
    print('trees', len(J), f'({int(single.sum())} single crowns, {int(on.sum())} in closed canopy)',
          'height p10/50/90', np.round(np.percentile(H, [10, 50, 90]), 1), 'canopy share', round(float(mask.mean()), 3))
    return dict(west=W, north=N, res=HRES, n=int(len(J)), dj=enc(dj), i=enc(I.astype(np.uint16)),
                h=enc(np.clip(np.round(H * 4), 0, 255).astype(np.uint8)), r=enc(np.clip(np.round(R * 10), 5, 255).astype(np.uint8)))


def google_buildings():
    """Google Open Buildings v3 outlines in the bounds (lon/lat polygons) and their confidence."""
    import csv
    csv.field_size_limit(10**9)
    gs, cs = [], []
    for row in csv.DictReader(open(os.path.join(CACHE, 'ob_polygons.csv'))):
        la, lo = float(row['latitude']), float(row['longitude'])
        if not (S - 0.002 <= la <= N + 0.002 and W - 0.002 <= lo <= E + 0.002):
            continue
        g = shapely.from_wkt(row['geometry'])
        if g.geom_type == 'MultiPolygon':
            g = max(g.geoms, key=lambda q: q.area)
        gs.append(g)
        cs.append(float(row['confidence']))
    return gs, cs


def building_heights(ll_geoms):
    """
    Measured heights (Google Open Buildings 2.5D, mid-2023) for footprints given in lon/lat: the
    70th percentile of the height where the map sees a building, inside the footprint grown by
    1.5 m (the two surveys can be a few metres apart). NaN where it sees none. Also returns the
    buildings it sees that no footprint has, as lon/lat polygons with their heights.
    """
    import rasterio.features as rf
    from rasterio.transform import from_origin
    from scipy import ndimage as ndi
    tr = from_origin(W, N, HRES, HRES)
    shape = hires_shape()
    obp = hires_grid(['ob_n.tif', 'ob_s.tif'], 3, nodata=-99.0)
    obh = hires_grid(['ob_n.tif', 'ob_s.tif'], 2, nodata=-99.0)
    seen = np.nan_to_num(obp, nan=0) > 0.5
    pad = 1.5 / KY
    lab = rf.rasterize(((g.buffer(pad), k + 1) for k, g in enumerate(ll_geoms) if g is not None and not g.is_empty),
                       out_shape=shape, transform=tr, dtype='int32')
    sel = seen & (lab > 0)
    labs, hs = lab[sel], obh[sel]
    o = np.argsort(labs, kind='stable')
    labs, hs = labs[o], hs[o]
    heights = np.full(len(ll_geoms), np.nan)
    if len(labs):
        cut = np.flatnonzero(np.diff(labs)) + 1
        for grp_l, grp_h in zip(np.split(labs, cut), np.split(hs, cut)):
            grp_h = grp_h[~np.isnan(grp_h)]
            if len(grp_h) >= 4:
                heights[grp_l[0] - 1] = float(np.percentile(grp_h, 70))
    # buildings seen in 2023 well away from every footprint
    near = rf.rasterize(((g.buffer(4 / KY), 1) for g in ll_geoms if g is not None and not g.is_empty), out_shape=shape, transform=tr, dtype='uint8') == 1
    new = ndi.binary_opening(seen & ~near, iterations=2)
    extra = []
    blobs, nb = ndi.label(new)
    if nb:
        hmed = ndi.labeled_comprehension(obh, blobs, np.arange(1, nb + 1), lambda v: np.nanpercentile(v, 70) if np.isfinite(v).any() else np.nan, float, np.nan)
        for geom, val in rf.shapes(blobs.astype(np.int32), mask=new, transform=tr):
            poly = shapely.geometry.shape(geom)
            extra.append((poly, float(hmed[int(val) - 1])))
    return heights, extra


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
    out['footprints'] = footprints(chains, depot)
    out['trees'] = trees_out()
    towns, marks = towns_and_landmarks()
    out['towns'], out['landmarks'] = towns, marks
    out.update(rasters_out())
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, 'w') as f:
        json.dump(out, f, separators=(',', ':'))
    print('wrote', OUT, round(os.path.getsize(OUT) / 1e6, 2), 'MB')


if __name__ == '__main__':
    main()
