"""Shared modelling kit for the game's own 3D models, built with Blender's Python package.

Axes match the game: x right, y up, -z forward, metres. Every surface carries what the game's one shared
material needs, so a whole vehicle draws in very few calls:
  COLOR_0  rgb = linear colour, a = baked ambient occlusion
  _FINISH  roughness, metalness, clearcoat, detail kind (KINDS)
  TEXCOORD_0  metres along the surface
"""
import json, math, struct
import bpy, bmesh
import numpy as np
from mathutils import Matrix, Vector
from shapely.geometry import Point, Polygon, LineString
from shapely.ops import unary_union

KINDS = {'smooth': 0, 'grain': 1, 'leather': 2, 'carbon': 3, 'rubber': 4, 'cast': 5, 'flake': 6, 'lamp': 7}
# name: (sRGB hex, roughness, metalness, clearcoat, kind)
MATS = {
    'paint': ('#1450c8', .34, .35, 1, 'flake'), 'paint_dark': ('#0d1a33', .34, .3, 1, 'flake'), 'white': ('#e4e6e6', .4, 0, 1, 'smooth'),
    'gloss': ('#0b0c0e', .3, 0, 1, 'smooth'), 'plastic': ('#17181a', .62, 0, 0, 'grain'), 'plastic_soft': ('#222326', .8, 0, 0, 'grain'),
    'rubber': ('#101112', .85, 0, 0, 'rubber'), 'black_alu': ('#1a1b1e', .4, .75, 0, 'cast'), 'satin_black': ('#131416', .45, .2, 0, 'smooth'),
    'alu': ('#b9bcc0', .3, 1, 0, 'smooth'), 'cast_alu': ('#8d9196', .5, 1, 0, 'cast'), 'steel': ('#a9abad', .24, 1, 0, 'smooth'), 'dark_steel': ('#4c4e52', .36, 1, 0, 'smooth'),
    'gold': ('#d8982b', .26, 1, 0, 'smooth'), 'gold_dark': ('#a8701a', .35, 1, 0, 'smooth'), 'blue_alu': ('#1f55b5', .3, 1, 0, 'smooth'),
    'red': ('#b5121b', .42, 0, 0, 'smooth'), 'carbon': ('#1b1c1e', .35, .1, 1, 'carbon'), 'amber_cup': ('#3a2208', .12, 0, 1, 'smooth'),
    'leather': ('#17171a', .55, 0, 0, 'leather'), 'suede': ('#1d1d20', .92, 0, 0, 'leather'), 'white_leather': ('#dcdcd8', .5, 0, 0, 'leather'),
    'titanium': ('#8f867c', .33, 1, 0, 'smooth'), 'print': ('#d9dcde', .6, 0, 0, 'smooth'),
}
def lin(hexa):
    c = np.array([int(hexa[i:i + 2], 16) / 255 for i in (1, 3, 5)])
    return np.where(c <= .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4)

GROUPS = {}  # name -> list of objects
def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    GROUPS.clear()

# ------------------------------------------------------------------ building blocks
def add(obj, mat, group='body', angle=35, uv=None):
    """Applies modifiers, stamps the surface attributes and files the object under a group."""
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(obj.evaluated_get(dg), depsgraph=dg)
    me.transform(obj.matrix_world)
    if obj.matrix_world.determinant() < 0: me.flip_normals()
    bpy.data.objects.remove(obj)
    o = bpy.data.objects.new(group, me)
    bpy.context.scene.collection.objects.link(o)
    me.shade_smooth()
    me.set_sharp_from_angle(angle=math.radians(angle))
    n = len(me.vertices)
    hexa, r, m, c, kind = MATS[mat]
    col = me.attributes.new('col', 'FLOAT_COLOR', 'POINT'); col.data.foreach_set('color', np.tile([*lin(hexa), 1.], n).astype('f4'))
    fin = me.attributes.new('fin', 'FLOAT_COLOR', 'POINT'); fin.data.foreach_set('color', np.tile([r, m, c, KINDS[kind] / 16], n).astype('f4'))
    if 'metres' not in me.uv_layers:
        box_uv(me)
    GROUPS.setdefault(group, []).append(o)
    return o
def box_uv(me):
    """Projects each face along its main direction, in metres."""
    layer = me.uv_layers.new(name='metres')
    nl = len(me.loops)
    co = np.empty(len(me.vertices) * 3, 'f4'); me.vertices.foreach_get('co', co); co = co.reshape(-1, 3)
    vi = np.empty(nl, 'i4'); me.loops.foreach_get('vertex_index', vi)
    nr = np.empty(len(me.polygons) * 3, 'f4'); me.polygons.foreach_get('normal', nr); nr = np.abs(nr.reshape(-1, 3))
    tot = np.empty(len(me.polygons), 'i4'); me.polygons.foreach_get('loop_total', tot)
    ax = np.repeat(nr.argmax(1), tot)
    p = co[vi]
    uv = np.where((ax == 0)[:, None], p[:, [2, 1]], np.where((ax == 1)[:, None], p[:, [0, 2]], p[:, [0, 1]]))
    layer.data.foreach_set('uv', uv.astype('f4').ravel())
def raw(verts, faces, name='m', uvs=None):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(map(float, v)) for v in verts], [], [tuple(map(int, f)) for f in faces])
    if uvs is not None:
        l = me.uv_layers.new(name='metres')
        for lp in me.loops: l.data[lp.index].uv = uvs[lp.vertex_index]
    me.validate(); me.update()
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    return o
def modify(o, kind, **kw):
    m = o.modifiers.new(kind, kind)
    for k, v in kw.items(): setattr(m, k, v)
    return o
def fix_normals(o):
    bm = bmesh.new(); bm.from_mesh(o.data); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.to_mesh(o.data); bm.free()
    return o

def frame(origin, up, right=(1, 0, 0)):
    """Matrix whose local z is `up` and local x is as close to `right` as possible."""
    z = Vector(up).normalized(); x = Vector(right)
    if abs(z.dot(x.normalized())) > .98: x = Vector((0, 0, 1))
    x = (x - z * x.dot(z)).normalized(); y = z.cross(x)
    m = Matrix((x, y, z)).transposed().to_4x4(); m.translation = Vector(origin)
    return m
def between(a, b, right=(1, 0, 0)):
    d = Vector(b) - Vector(a)
    if abs(d.normalized().dot(Vector(right))) > .95: right = (0, 0, 1)
    return frame(a, d, right), d.length

def lathe(profile, mat, m=None, group='body', seg=40, angle=32, round_=0.0):
    """Turns [radius, height] pairs about local z. `round_` softens every corner by that radius."""
    p = fillet_line(profile, round_) if round_ else [tuple(q) for q in profile]
    v, f, uv = [], [], []
    s = 0
    for i, (r, z) in enumerate(p):
        if i: s += math.dist(p[i - 1], p[i])
        for k in range(seg + 1):
            a = 2 * math.pi * k / seg
            v.append((r * math.cos(a), r * math.sin(a), z)); uv.append((a * max(r, .004), s))
    n = seg + 1
    for i in range(len(p) - 1):
        for k in range(seg):
            q = [i * n + k, i * n + k + 1, (i + 1) * n + k + 1, (i + 1) * n + k]
            f.append(q)
    o = raw(v, f, uvs=uv)
    bm = bmesh.new(); bm.from_mesh(o.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6); bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(o.data); bm.free()
    if m is not None: o.matrix_world = m
    bpy.context.view_layer.update()
    return add(o, mat, group, angle)
def fillet_line(pts, r, n=3):
    out = [tuple(pts[0])]
    for a, b, c in zip(pts, pts[1:], pts[2:]):
        a, b, c = map(np.array, (a, b, c))
        la, lc = np.linalg.norm(a - b), np.linalg.norm(c - b)
        if la < 1e-9 or lc < 1e-9: continue
        k = min(r, la * .45, lc * .45); p, q = b + (a - b) / la * k, b + (c - b) / lc * k
        out += [tuple((1 - t) ** 2 * p + 2 * t * (1 - t) * b + t * t * q) for t in np.linspace(0, 1, n + 1)]
    out.append(tuple(pts[-1]))
    return out
def cyl(a, b, r, mat, group='body', r1=None, seg=28, bevel=.001, cap=True):
    m, L = between(a, b); r1 = r if r1 is None else r1
    prof = [(0, 0)] * cap + [(r, 0), (r1, L)] + [(0, L)] * cap
    return lathe(prof, mat, m, group, seg, round_=bevel)

def curve(points, n=24, closed=False):
    """Smooth line through the points (centripetal Catmull-Rom)."""
    P = [np.array(p, float) for p in points]
    P = [P[-1]] + P + P[:2] if closed else [2 * P[0] - P[1]] + P + [2 * P[-1] - P[-2]]
    out = []
    for i in range(1, len(P) - 2):
        p0, p1, p2, p3 = P[i - 1:i + 3]
        t = np.cumsum([0] + [max(np.linalg.norm(b - a), 1e-9) ** .5 for a, b in ((p0, p1), (p1, p2), (p2, p3))])
        for u in np.linspace(t[1], t[2], n, endpoint=False):
            L = lambda a, b, ta, tb: a * (tb - u) / (tb - ta) + b * (u - ta) / (tb - ta)
            A, B, C = L(p0, p1, t[0], t[1]), L(p1, p2, t[1], t[2]), L(p2, p3, t[2], t[3])
            out.append(L(L(A, B, t[0], t[2]), L(B, C, t[1], t[3]), t[1], t[2]))
    if not closed: out.append(P[-2])
    return np.array(out)
def tube(points, r, mat, group='body', seg=12, smooth=10, flat=None, up=(0, 1, 0), round_end=True, angle=40):
    """Sweeps a circle along a smooth line. `r` may be a list; `flat` squashes the section along `up`."""
    P = curve(points, smooth) if smooth else np.array(points, float)
    n = len(P)
    R = np.interp(np.linspace(0, 1, n), np.linspace(0, 1, len(r)), r) if np.ndim(r) else np.full(n, r)
    F = np.ones(n) if flat is None else np.interp(np.linspace(0, 1, n), np.linspace(0, 1, np.size(flat)), np.atleast_1d(flat)) if np.size(flat) > 1 else np.full(n, float(np.atleast_1d(flat)[0]))
    T = np.gradient(P, axis=0); T /= np.linalg.norm(T, axis=1)[:, None]
    U = np.array(up, float); v, uv = [], []
    s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))])
    for i in range(n):
        U = U - T[i] * U.dot(T[i])
        if np.linalg.norm(U) < 1e-5: U = np.cross(T[i], [1, 0, 0.1])
        U /= np.linalg.norm(U); S = np.cross(T[i], U)
        for k in range(seg):
            a = 2 * math.pi * k / seg
            v.append(P[i] + R[i] * (math.cos(a) * S + math.sin(a) * F[i] * U)); uv.append((k / seg * 2 * math.pi * R[i], s[i]))
    f = [[i * seg + k, i * seg + (k + 1) % seg, (i + 1) * seg + (k + 1) % seg, (i + 1) * seg + k] for i in range(n - 1) for k in range(seg)]
    for i, d in ((0, -1), (n - 1, 1)):
        c = len(v); v.append(P[i] + T[i] * d * R[i] * (.45 if round_end else 0)); uv.append((0, s[i]))
        f += [[i * seg + k, i * seg + (k + 1) % seg, c] for k in range(seg)]
    return add(fix_normals(raw(v, f, uvs=uv)), mat, group, angle)

def soft(shape, inner=.004, outer=.004):
    """Rounds the inside and outside corners of a flat outline."""
    return shape.buffer(inner).buffer(-inner - outer).buffer(outer)
def disc(x, y, r, n=24): return Point(x, y).buffer(r, n)
def rect(x, y, w, h, r=0): return Polygon([(x - w / 2 + r, y - h / 2 + r), (x + w / 2 - r, y - h / 2 + r), (x + w / 2 - r, y + h / 2 - r), (x - w / 2 + r, y + h / 2 - r)]).buffer(r) if r else Polygon([(x - w / 2, y - h / 2), (x + w / 2, y - h / 2), (x + w / 2, y + h / 2), (x - w / 2, y + h / 2)])
def link(a, b, w): return LineString([a, b]).buffer(w)
def plate(shape, thick, mat, m=None, group='body', bevel=.0015, angle=32):
    """Cuts a shapely outline (holes included) from plate, with rounded edges. Local z runs from 0 to `thick`."""
    cu = bpy.data.curves.new('p', 'CURVE'); cu.dimensions = '2D'; cu.fill_mode = 'BOTH'
    cu.extrude = max(thick / 2 - bevel, 1e-5); cu.bevel_depth = bevel; cu.bevel_resolution = 2; cu.offset = -bevel
    for poly in getattr(shape, 'geoms', [shape]):
        poly = poly.simplify(.00008)
        for ring in [poly.exterior, *poly.interiors]:
            pts = list(ring.coords)[:-1]
            s = cu.splines.new('POLY'); s.points.add(len(pts) - 1); s.use_cyclic_u = True
            for p, q in zip(s.points, pts): p.co = (q[0], q[1], 0, 1)
    o = bpy.data.objects.new('p', cu); bpy.context.scene.collection.objects.link(o)
    o.matrix_world = (m if m is not None else Matrix()) @ Matrix.Translation((0, 0, thick / 2))
    bpy.context.view_layer.update()
    return add(o, mat, group, angle)
def block(size, mat, m=None, group='body', bevel=.002, seg=3, taper=None):
    """Box centred on the frame, with rounded edges. `taper` scales the +z end in x and y."""
    x, y, z = (s / 2 for s in size); tx, ty = taper or (1, 1)
    v = [(sx * x * (tx if sz > 0 else 1), sy * y * (ty if sz > 0 else 1), sz * z) for sz in (-1, 1) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    o = raw(v, [(3, 2, 1, 0), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)])
    modify(o, 'BEVEL', width=min(bevel, min(size) * .45), segments=seg, limit_method='NONE')
    if m is not None: o.matrix_world = m
    bpy.context.view_layer.update()
    return add(o, mat, group, 40)
def bolt(at, up, r=.004, mat='steel', group='body', head=None, drive=True):
    """Socket head screw seen from outside."""
    h = head or r * 1.1; m = frame(at, up)
    lathe([(r, -r), (r, h), (r * .58, h)], mat, m, group, 20, round_=r * .18)
    if drive:
        hexa = [(r * .58 * math.cos(math.pi / 3 * k), r * .58 * math.sin(math.pi / 3 * k)) for k in range(6)]
        v = [(*p, h) for p in hexa] + [(*p, h * .3) for p in hexa]
        o = raw(v, [[k, (k + 1) % 6, 6 + (k + 1) % 6, 6 + k][::-1] for k in range(6)] + [list(range(6, 12))]); o.matrix_world = m; bpy.context.view_layer.update()
        add(o, 'satin_black', group, 20)

def surface(rows, mat, group='body', sub=2, mirror=True, thick=0, crease=None, close=False, angle=60, cap_ends=False, under=None):
    """Smooth skin over rows of points. All rows need the same number of points; row = one cross-section, half of
    it when mirrored (first point on the centre line stays there if x = 0). `crease` = {column: 0..1} for body lines.
    `under` gives the inside another material when the skin has a thickness."""
    A = np.array(rows, float); R, C = A.shape[:2]
    f = [[i * C + j, i * C + j + 1, (i + 1) * C + j + 1, (i + 1) * C + j] for i in range(R - 1) for j in range(C - 1)]
    if close: f += [[i * C + C - 1, i * C, (i + 1) * C, (i + 1) * C + C - 1] for i in range(R - 1)]
    if cap_ends: f += [list(range(C)), [(R - 1) * C + j for j in range(C)][::-1]]
    o = raw(A.reshape(-1, 3), f)
    if mirror:
        md = o.modifiers.new('mirror', 'MIRROR'); md.use_axis = (True, False, False); md.use_clip = True; md.merge_threshold = 1e-4
    if crease:
        at = o.data.attributes.new('crease_edge', 'FLOAT', 'EDGE')
        for e in o.data.edges:
            a, b = e.vertices
            if a % C == b % C and a % C in crease: at.data[e.index].value = crease[a % C]
    if thick: modify(o, 'SOLIDIFY', thickness=thick, offset=-1, use_even_offset=False)
    if sub: modify(o, 'SUBSURF', levels=sub, render_levels=sub)
    # Outside is away from the middle of the shape.
    dg = bpy.context.evaluated_depsgraph_get(); me = bpy.data.meshes.new_from_object(o.evaluated_get(dg), depsgraph=dg)
    bpy.data.objects.remove(o); o = bpy.data.objects.new('s', me); bpy.context.scene.collection.objects.link(o)
    fix_normals(o)
    return add(o, mat, group, angle)

def mirrored(fn, *a, **k):
    """Calls fn(side) for both sides; side is -1 (left) or 1 (right)."""
    for d in (-1, 1): fn(d, *a, **k)

# ------------------------------------------------------------------ finishing
def recolour(o, fn):
    """fn(positions, normals, colours, finishes) edits the arrays in place."""
    me = o.data; n = len(me.vertices)
    g = lambda get, w: (lambda b: (get(b), b.reshape(-1, w))[1])(np.empty(n * w, 'f4'))
    p = g(lambda b: me.vertices.foreach_get('co', b), 3); nr = g(lambda b: me.vertices.foreach_get('normal', b), 3)
    c = g(lambda b: me.attributes['col'].data.foreach_get('color', b), 4); f = g(lambda b: me.attributes['fin'].data.foreach_get('color', b), 4)
    fn(p, nr, c, f)
    me.attributes['col'].data.foreach_set('color', c.ravel()); me.attributes['fin'].data.foreach_set('color', f.ravel())

def band(o, field, colour=None, finish=None, soft=.0004):
    """Paints where field(p, n) > 0. The mesh is cut along the edge, so the line is crisp however coarse the shape."""
    me = o.data
    def value():
        n = len(me.vertices); p, q = np.empty(n * 3, 'f4'), np.empty(n * 3, 'f4'); me.vertices.foreach_get('co', p); me.vertices.foreach_get('normal', q)
        return np.asarray(field(p.reshape(-1, 3).astype(float), q.reshape(-1, 3).astype(float)), float)
    val = list(value()); bm = bmesh.new(); bm.from_mesh(me); bm.verts.ensure_lookup_table()
    v = {x: val[x.index] for x in bm.verts}
    for iso in (-soft, soft):
        for x in v:
            if abs(v[x] - iso) < 1e-6: v[x] = iso + 1e-6
        fresh = set()
        for e in list(bm.edges):
            a, b = e.verts
            if (v[a] - iso) * (v[b] - iso) >= 0: continue
            _, x = bmesh.utils.edge_split(e, a, (iso - v[a]) / (v[b] - v[a])); v[x] = iso; fresh.add(x)
        for f in {f for x in fresh for f in x.link_faces}:
            on = [x for x in f.verts if x in fresh]
            if len(on) == 2 and not any(set(e.verts) == set(on) for e in f.edges): bmesh.utils.face_split(f, on[0], on[1])
    bm.verts.index_update(); inside = np.zeros(len(bm.verts), bool)
    for x in bm.verts: inside[x.index] = v[x] > 0
    bm.to_mesh(me); bm.free(); me.update()
    for name, new in (('col', colour), ('fin', finish)):
        if new is None: continue
        c = np.empty(len(me.vertices) * 4, 'f4'); me.attributes[name].data.foreach_get('color', c); c = c.reshape(-1, 4); c[inside, :len(new)] = new; me.attributes[name].data.foreach_set('color', c.ravel())
    return o
def join_groups():
    out = {}
    for name, objs in GROUPS.items():
        bpy.ops.object.select_all(action='DESELECT')
        for o in objs: o.select_set(True)
        bpy.context.view_layer.objects.active = objs[0]
        if len(objs) > 1: bpy.ops.object.join()
        out[name] = bpy.context.view_layer.objects.active; out[name].name = name
        GROUPS[name] = [out[name]]
    return out
def low_poly(name, sources, faces, cell=.018):
    """A coarse shell around whole groups, for casting shadows. Built from filled cells, so loose parts and gaps do not matter."""
    P = []
    for g in sources:
        for o in GROUPS[g]:
            me = o.data; me.calc_loop_triangles(); v = np.empty(len(me.vertices) * 3, 'f4'); me.vertices.foreach_get('co', v); v = v.reshape(-1, 3)
            t = np.empty(len(me.loop_triangles) * 3, 'i4'); me.loop_triangles.foreach_get('vertices', t); T = v[t.reshape(-1, 3)]; P.append(v)
            steps = np.ceil(np.linalg.norm(T - np.roll(T, 1, 1), axis=2).max(1) / (cell * .7)).astype(int)
            for k in np.unique(steps):
                if k < 2: continue
                i, j = np.meshgrid(np.arange(k + 1), np.arange(k + 1)); ok = i + j <= k; w = np.stack([i[ok], j[ok], k - i[ok] - j[ok]], 1) / k
                P.append(np.einsum('qk,tkc->tqc', w, T[steps == k]).reshape(-1, 3))
    P = np.concatenate(P); lo = P.min(0) - cell * 2; q = np.floor((P - lo) / cell).astype(int); full = np.zeros(q.max(0) + 3, bool); full[tuple(q.T)] = True
    verts, quads, index = [], [], {}
    def vert(c):
        if c not in index: index[c] = len(verts); verts.append(lo + np.array(c) * cell)
        return index[c]
    for ax in range(3):
        u, w = (ax + 1) % 3, (ax + 2) % 3
        for sg in (1, -1):
            for c in np.argwhere(full & ~np.roll(full, -sg, ax)):
                base = c.copy(); base[ax] += sg > 0; ring = []
                for du, dw in ((0, 0), (1, 0), (1, 1), (0, 1)): e = base.copy(); e[u] += du; e[w] += dw; ring.append(vert(tuple(int(x) for x in e)))
                quads.append(ring if sg > 0 else ring[::-1])
    o = raw(verts, quads); modify(o, 'SMOOTH', factor=.6, iterations=4); modify(o, 'DECIMATE', ratio=min(1, faces / (2 * len(quads))))
    o = add(o, 'plastic', name, 180); uv = o.data.uv_layers['metres'].data; uv.foreach_set('uv', np.zeros(len(uv) * 2, 'f4'))
def bake_ao(distance=.25, samples=48, skip=()):
    """Bakes how much sky each vertex sees into the colour's alpha."""
    sc = bpy.context.scene; sc.render.engine = 'CYCLES'; sc.cycles.samples = samples; sc.cycles.device = 'CPU'
    if not sc.world: sc.world = bpy.data.worlds.new('w')
    sc.world.light_settings.distance = distance
    for name, (o,) in GROUPS.items():
        if name in skip: continue
        me = o.data; a = me.color_attributes.new('ao', 'FLOAT_COLOR', 'POINT'); me.color_attributes.active_color = a
        if not me.materials: me.materials.append(bpy.data.materials.new('bake'))
        bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active = o
        bpy.ops.object.bake(type='AO', target='VERTEX_COLORS', margin=0)
        n = len(me.vertices); ao = np.empty(n * 4, 'f4'); a.data.foreach_get('color', ao); ao = ao.reshape(-1, 4)[:, 0]
        # One smoothing pass: samples are few and vertices many.
        e = np.empty(len(me.edges) * 2, 'i4'); me.edges.foreach_get('vertices', e); e = e.reshape(-1, 2)
        s, w = ao.copy(), np.ones(n)
        for x, y in ((0, 1), (1, 0)): np.add.at(s, e[:, x], ao[e[:, y]]); np.add.at(w, e[:, x], 1)
        c = np.empty(n * 4, 'f4'); me.attributes['col'].data.foreach_get('color', c); c = c.reshape(-1, 4); c[:, 3] = np.clip(s / w, 0, 1)
        me.attributes['col'].data.foreach_set('color', c.ravel()); me.color_attributes.remove(me.color_attributes['ao'])

def arrays(o, extra=()):
    me = o.data; me.calc_loop_triangles()
    nl = len(me.loops)
    def get(col, attr, w, n, t='f4'): b = np.empty(n * w, t); col.foreach_get(attr, b); return b.reshape(-1, w) if w > 1 else b
    vi = get(me.loops, 'vertex_index', 1, nl, 'i4')
    cn = get(me.corner_normals, 'vector', 3, nl)
    uv = get(me.uv_layers['metres'].data, 'uv', 2, nl)
    nv = len(me.vertices)
    P, C, F = get(me.vertices, 'co', 3, nv), get(me.attributes['col'].data, 'color', 4, nv), get(me.attributes['fin'].data, 'color', 4, nv)
    X = [get(me.attributes[e].data, 'vector', 3, nv) for e in extra]
    tri = get(me.loop_triangles, 'loops', 3, len(me.loop_triangles), 'i4')
    keyed = np.concatenate([vi[:, None], np.round(cn * 400), np.round(uv * 20000)], 1).astype('i8')
    key = np.zeros(nl, 'u8') # one mixed number per corner sorts far faster than nine columns
    for c in range(keyed.shape[1]): key = (key ^ (keyed[:, c].astype('u8') + np.uint64(0x9E3779B97F4A7C15))) * np.uint64(0xBF58476D1CE4E5B9); key ^= key >> np.uint64(29)
    _, first, inv = np.unique(key, return_index=True, return_inverse=True)
    v = vi[first]
    return dict(POSITION=P[v], NORMAL=cn[first], TEXCOORD_0=uv[first], COLOR_0=C[v], _FINISH=F[v], **{f'_{e.upper()}': x[v] for e, x in zip(extra, X)}), inv.reshape(-1)[tri]

def export(path, extras=None, extra_attrs=None):
    """Writes a plain GLB, one mesh node per group. tools/models.mjs compresses it. Colours are stored as square
    roots, which spends the few bits on the dark end where the eye needs them."""
    extras, extra_attrs = extras or {}, extra_attrs or {}
    blob, views, acc, meshes, nodes = bytearray(), [], [], [], []
    def put(a, kind, target, norm=False, bounds=False):
        while len(blob) % 4: blob.append(0)
        ct = {'f': 5126, 'B': 5121, 'I': 5125, 'H': 5123}[a.dtype.char if a.dtype.char != 'L' else 'I']
        views.append(dict(buffer=0, byteOffset=len(blob), byteLength=a.nbytes, target=target)); blob.extend(a.tobytes())
        d = dict(bufferView=len(views) - 1, componentType=ct, count=len(a) if kind != 'SCALAR' else a.size, type=kind)
        if norm: d['normalized'] = True
        if bounds: d['min'], d['max'] = a.min(0).tolist(), a.max(0).tolist()
        acc.append(d); return len(acc) - 1
    total = 0
    for name, (o,) in GROUPS.items():
        at, tri = arrays(o, extra_attrs.get(name, ()))
        total += len(tri)
        u8 = lambda x: np.round(np.clip(x, 0, 1) * 255).astype('u1')
        A = {'POSITION': put(at['POSITION'].astype('f4'), 'VEC3', 34962, bounds=True), 'NORMAL': put(at['NORMAL'].astype('f4'), 'VEC3', 34962), 'TEXCOORD_0': put(at['TEXCOORD_0'].astype('f4'), 'VEC2', 34962)}
        c = at['COLOR_0'].copy(); c[:, :3] = np.sqrt(np.clip(c[:, :3], 0, 1))
        A['COLOR_0'] = put(u8(c), 'VEC4', 34962, True); A['_FINISH'] = put(u8(at['_FINISH']), 'VEC4', 34962, True)
        for e in extra_attrs.get(name, ()): A[f'_{e.upper()}'] = put(at[f'_{e.upper()}'].astype('f4'), 'VEC3', 34962)
        meshes.append(dict(name=name, primitives=[dict(attributes=A, indices=put(tri.astype('u4').ravel(), 'SCALAR', 34963))]))
        nodes.append(dict(name=name, mesh=len(meshes) - 1, extras=extras.get(name, {})))
        print(f'  {name}: {len(at["POSITION"])} vertices, {len(tri)} triangles')
    doc = dict(asset=dict(version='2.0', generator='modulo-bikers'), scene=0, scenes=[dict(nodes=list(range(len(nodes))))], nodes=nodes, meshes=meshes, accessors=acc, bufferViews=views, buffers=[dict(byteLength=len(blob))])
    while len(blob) % 4: blob.append(0)
    j = json.dumps(doc).encode(); j += b' ' * (-len(j) % 4)
    with open(path, 'wb') as fh:
        fh.write(struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(j) + 8 + len(blob)) + struct.pack('<II', len(j), 0x4E4F534A) + j + struct.pack('<II', len(blob), 0x004E4942) + blob)
    print(f'{path}: {total} triangles, {len(blob) >> 10} KB before compression')

# ------------------------------------------------------------------ previews
def preview(path, eye, target, fov=50, size=(960, 540), samples=24, hdr=None, sun=(-.62, .3, -.5), up=(0, 1, 0), hide=()):
    """Quick look through Blender's path tracer, with roughly the game's evening light."""
    sc = bpy.context.scene; sc.render.engine = 'CYCLES'; sc.cycles.samples = samples; sc.cycles.use_denoising = True; sc.cycles.device = 'CPU'; sc.cycles.max_bounces = 5
    mt = bpy.data.materials.get('preview') or preview_material()
    for name, objs in GROUPS.items():
        for o in objs: o.data.materials.clear(); o.data.materials.append(mt); o.hide_render = name in hide
    if not sc.world: sc.world = bpy.data.worlds.new('w')
    w = sc.world; w.use_nodes = True; nt = w.node_tree; nt.nodes.clear()
    out, bg = nt.nodes.new('ShaderNodeOutputWorld'), nt.nodes.new('ShaderNodeBackground'); nt.links.new(bg.outputs[0], out.inputs[0])
    if hdr:
        env, mp, tc = nt.nodes.new('ShaderNodeTexEnvironment'), nt.nodes.new('ShaderNodeMapping'), nt.nodes.new('ShaderNodeTexCoord')
        env.image = bpy.data.images.load(hdr, check_existing=True); mp.inputs['Rotation'].default_value = (math.pi / 2, 0, 0)
        nt.links.new(tc.outputs['Generated'], mp.inputs[0]); nt.links.new(mp.outputs[0], env.inputs[0]); nt.links.new(env.outputs[0], bg.inputs[0]); bg.inputs[1].default_value = .7
    else: bg.inputs[0].default_value = (.45, .55, .7, 1); bg.inputs[1].default_value = .6
    lt = bpy.data.objects.get('sun') or bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
    if lt.name not in sc.collection.objects: sc.collection.objects.link(lt)
    lt.data.energy = 3.2; lt.data.color = (1, .8, .6); lt.data.angle = .02; lt.matrix_world = frame((0, 0, 0), sun)
    cam = bpy.data.objects.get('cam') or bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    if cam.name not in sc.collection.objects: sc.collection.objects.link(cam)
    z = (Vector(eye) - Vector(target)).normalized(); x = Vector(up).cross(z).normalized(); y = z.cross(x)
    m = Matrix((x, y, z)).transposed().to_4x4(); m.translation = Vector(eye); cam.matrix_world = m
    cam.data.sensor_fit = 'VERTICAL'; cam.data.angle = math.radians(fov); cam.data.clip_start = .01; sc.camera = cam
    sc.render.resolution_x, sc.render.resolution_y = size; sc.render.filepath = path; sc.view_settings.view_transform = 'AgX'
    bpy.ops.render.render(write_still=True)
def preview_material():
    mt = bpy.data.materials.new('preview'); mt.use_nodes = True; nt = mt.node_tree; b = nt.nodes['Principled BSDF']
    c, f, s = nt.nodes.new('ShaderNodeAttribute'), nt.nodes.new('ShaderNodeAttribute'), nt.nodes.new('ShaderNodeSeparateColor')
    c.attribute_name, f.attribute_name = 'col', 'fin'
    nt.links.new(c.outputs['Color'], b.inputs['Base Color']); nt.links.new(f.outputs['Color'], s.inputs[0])
    nt.links.new(s.outputs[0], b.inputs['Roughness']); nt.links.new(s.outputs[1], b.inputs['Metallic']); nt.links.new(s.outputs[2], b.inputs['Coat Weight']); b.inputs['Coat Roughness'].default_value = .05
    return mt
