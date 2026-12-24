"""Riding gloves: an open-licensed hand (WebXR Input Profiles, MIT) shaped into a race glove and closed around a grip.

The rest pose is an open right hand: fingers along -y, back of the hand towards +x, thumb side -z. Pads and
seams are defined there, so the same functions shape the mesh and paint the texture.
"""
import json, math, struct
import numpy as np
from kit import *

SRC = 'tools/models/hand-right.glb'
MCP = np.array([[.032, -.033, -.014], [.037, -.036, .007], [.033, -.029, .027], [.025, -.018, .044]])
PIP = np.array([[.029, -.078, -.013], [.032, -.082, .012], [.028, -.071, .036], [.021, -.052, .052]])
DIP = np.array([[.026, -.102, -.012], [.029, -.110, .015], [.025, -.096, .042], [.018, -.071, .058]])
TIP = np.array([[.027, -.124, -.009], [.030, -.133, .017], [.024, -.119, .047], [.017, -.092, .064]])
THUMB = np.array([[.02, .02, -.019], [.005, -.003, -.036], [-.005, -.027, -.058], [-.014, -.044, -.077]])
BACK = np.array([1., 0, 0])

def load():
    b = open(SRC, 'rb').read(); n = struct.unpack('<I', b[12:16])[0]; j = json.loads(b[20:20 + n]); B = b[28 + n:]
    def acc(i):
        a = j['accessors'][i]; v = j['bufferViews'][a['bufferView']]; t = np.dtype({5126: 'f4', 5123: 'u2', 5121: 'u1', 5125: 'u4'}[a['componentType']]); k = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}[a['type']]
        o = v.get('byteOffset', 0) + a.get('byteOffset', 0); st = v.get('byteStride') or t.itemsize * k
        return np.array([np.frombuffer(B, t, k, o + q * st) for q in range(a['count'])])
    p = j['meshes'][0]['primitives'][0]; a = p['attributes']
    return acc(a['POSITION']).astype(float), acc(a['NORMAL']).astype(float), acc(a['TEXCOORD_0']).astype(float), acc(p['indices']).reshape(-1, 3).astype(int), acc(a['JOINTS_0']).astype(int), acc(a['WEIGHTS_0']).astype(float)

ss = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))
def noise3(p, scale, seed=0):
    """Smooth value noise, about -1..1."""
    q = p / scale; i = np.floor(q).astype(int); f = q - i; f = f * f * (3 - 2 * f); out = 0
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                h = np.sin((i[:, 0] + dx) * 127.1 + (i[:, 1] + dy) * 311.7 + (i[:, 2] + dz) * 74.7 + seed * 19.3) * 43758.5453
                out = out + (h - np.floor(h)) * abs(1 - dx - f[:, 0]) * abs(1 - dy - f[:, 1]) * abs(1 - dz - f[:, 2])
    return out * 2 - 1

def finger_coords(p, n):
    """For every point: which finger (4 = thumb, -1 = hand), position along it (0 knuckle, 1, 2, 3 tip), and the angle round it (0 = back)."""
    chains = [np.array([MCP[i], PIP[i], DIP[i], TIP[i]]) for i in range(4)] + [THUMB]
    best = np.full(len(p), 9.); who = np.full(len(p), -1); along = np.zeros(len(p)); round_ = np.zeros(len(p))
    for k, c in enumerate(chains):
        for s in range(3):
            a, d = c[s], c[s + 1] - c[s]; L = np.linalg.norm(d); d = d / L
            t = (p - a) @ d / L; lo = -1.2 if s == 0 and k < 4 else 0
            tc = np.clip(t, lo if s == 0 else 0, 1); dist = np.linalg.norm(p - a - np.outer(tc * L, d), axis=1)
            back = BACK if k < 4 else np.array([.55, .0, -.83]); back = back - d * back.dot(d); back /= np.linalg.norm(back); side = np.cross(d, back)
            m = dist < best
            best[m], who[m], along[m], round_[m] = dist[m], k, (s + tc)[m], np.arctan2(n[m] @ side, n[m] @ back)
    return who, along, round_

def knuckle(p, n):
    """Distance-like field of the knuckle guard: below 0 inside."""
    z = (p[:, 2] - .0145) / .0355; line = -.0335 - .006 * (1 - z * z) + .009 * np.maximum(z - .2, 0) # follows the knuckles
    y = (p[:, 1] - line) / .0135
    r = (np.abs(z) ** 3.2 + np.abs(y) ** 2.6) ** (1 / 2.8) - 1
    return np.where(n[:, 0] > .15, r, 2.)

def shape(p, n):
    """Pads and padding in metres above the bare hand."""
    who, t, a = finger_coords(p, n); f = (who >= 0) & (who < 4)
    h = np.full(len(p), .0016)
    top = ss(1.15, .75, np.abs(a))
    h += .0048 * ss(.12, -.22, knuckle(p, n)) * ss(.15, .5, n[:, 0])
    for lo, hi, up in ((.28, .82, .0021), (1.22, 1.8, .0013)): h += np.where(f, up * top * ss(lo - .06, lo + .06, t) * ss(hi + .06, hi - .06, t), 0)
    h += np.where(f, .0007 * top * np.sin((t - 1) * 34) * ss(.2, .1, np.abs(t - 1)), 0) # stretch ribs over the middle joint
    h += np.where(who == 4, .0013 * ss(1., .6, np.abs(a)) * ss(1.1, 1.3, t) * ss(1.95, 1.75, t), 0)
    h += .0011 * ss(.03, .055, p[:, 1]) # thicker towards the wrist
    h += .0005 * noise3(p, .014, 1) + .00035 * noise3(p * [1, 1.8, 1], .006, 2)
    return h

def rot(axis, deg):
    a = np.array(axis, float); a /= np.linalg.norm(a); t = math.radians(deg); K = np.array([[0, -a[2], a[1]], [a[2], 0, -a[0]], [-a[1], a[0], 0]])
    return np.eye(3) + math.sin(t) * K + (1 - math.cos(t)) * K @ K
# Bend at each joint, in degrees: knuckle, middle, end, sideways spread.
CLOSED = [(52, 78, 48, 0), (54, 80, 50, 0), (56, 80, 50, -2), (58, 80, 48, -5)]
RESTING = [(17, 46, 30, -3), (18, 47, 30, 0), (56, 80, 50, -2), (58, 80, 48, -5)]
PULLED = [(27, 72, 42, -3), (28, 73, 42, 0), (56, 80, 50, -2), (58, 80, 48, -5)]
THUMB_BEND = dict(swing=(21, -11), base=26, tip=53)

def bones(fingers, thumb=THUMB_BEND):
    """4x4 matrix per joint of the source skeleton."""
    M = [np.eye(4) for _ in range(25)]
    def about(parent, pivot, R): T = np.eye(4); T[:3, :3] = R; T[:3, 3] = pivot - R @ pivot; return parent @ T
    for i, (k, m, e, sp) in enumerate(fingers):
        d = PIP[i] - MCP[i]; ax = np.cross(BACK, d); base = 6 + i * 5 # bends towards the palm
        a = about(np.eye(4), MCP[i], rot(BACK, sp) @ rot(ax, k)); b = about(a, PIP[i], rot(ax, m)); c = about(b, DIP[i], rot(ax, e))
        M[base], M[base + 1], M[base + 2], M[base + 3] = a, b, c, c
    sw = thumb['swing']; d = THUMB[1] - THUMB[0]; ax = np.cross([.35, 0, -.94], THUMB[2] - THUMB[1])
    a = about(np.eye(4), THUMB[0], rot([0, 1, 0], sw[0]) @ rot([0, 0, 1], sw[1])); b = about(a, THUMB[1], rot(ax, thumb['base'])); c = about(b, THUMB[2], rot(ax, thumb['tip']))
    M[1], M[2], M[3], M[4] = a, b, c, c
    return np.array(M)

def skin(p, w, M):
    q = np.concatenate([p, np.ones((len(p), 1))], 1); return np.einsum('vb,bij,vj->vi', w, M, q)[:, :3]

HOLD = np.array([.0005, -.029, .0145]) # where the middle of the grip lies in the open hand
def place(grip_mid, grip_dir, forearm):
    """Rotation and offset taking the open hand to the grip. `forearm` points from wrist to elbow."""
    g = np.array(grip_dir, float); g /= np.linalg.norm(g); f = -np.array(forearm, float); f /= np.linalg.norm(f)
    across = f - g * f.dot(g); across /= np.linalg.norm(across)
    F = f * .5 + across * .5; F /= np.linalg.norm(F); A = g - F * g.dot(F); A /= np.linalg.norm(A); D = np.cross(A, F)
    R = np.array([A, F, D]).T @ np.array([[0, 0, 1], [0, -1, 0], [1, 0, 0]])
    return R, np.array(grip_mid) - R @ HOLD

def rest_mesh(levels=2):
    P, N, U, F, J, W = load()
    _, first, inv = np.unique(np.round(P, 6), axis=0, return_index=True, return_inverse=True); inv = inv.reshape(-1)
    faces = inv[F]; keep = [i for i, f in enumerate(faces) if len(set(f)) == 3 and not (P[F[i]][:, 1] > .0775).all()] # leave the wrist open
    me = bpy.data.meshes.new('hand'); me.from_pydata(P[first].tolist(), [], faces[keep].tolist())
    uv = me.uv_layers.new(name='metres'); uv.data.foreach_set('uv', U[F[keep]].astype('f4').ravel())
    o = bpy.data.objects.new('hand', me); bpy.context.scene.collection.objects.link(o)
    for b in range(25): o.vertex_groups.new(name=str(b))
    for v, i in enumerate(first):
        for b, w in zip(J[i], W[i]):
            if w > 0: o.vertex_groups[int(b)].add([v], float(w), 'ADD')
    # The source is all triangles; quads subdivide more smoothly.
    bm = bmesh.new(); bm.from_mesh(me); bmesh.ops.join_triangles(bm, faces=bm.faces, angle_face_threshold=.7, angle_shape_threshold=.9, cmp_uvs=True, cmp_seam=False, cmp_sharp=False, cmp_materials=False); bm.to_mesh(me); bm.free()
    m = o.modifiers.new('s', 'SUBSURF'); m.levels = m.render_levels = levels; m.uv_smooth = 'PRESERVE_BOUNDARIES'
    dg = bpy.context.evaluated_depsgraph_get(); out = bpy.data.meshes.new_from_object(o.evaluated_get(dg), depsgraph=dg)
    n = len(out.vertices); w = np.zeros((n, 25))
    for v in out.vertices:
        for g in v.groups: w[v.index, g.group] = g.weight
    bpy.data.objects.remove(o); w /= w.sum(1, keepdims=True)
    return out, w

def build(side, group, grip_mid, grip_dir, forearm, levels=2, fingers=RESTING, pulled=PULLED):
    """Adds one glove. side 1 = right, -1 = left (mirrored). Points are given for the right side."""
    me, w = rest_mesh(levels); n = len(me.vertices)
    p = np.empty(n * 3, 'f4'); me.vertices.foreach_get('co', p); p = p.reshape(-1, 3).astype(float)
    nr = np.empty(n * 3, 'f4'); me.vertices.foreach_get('normal', nr); nr = nr.reshape(-1, 3).astype(float)
    out = p + nr * shape(p, nr)[:, None]
    R, T = place(grip_mid, grip_dir, forearm)
    q, q2 = (skin(out, w, bones(f)) @ R.T + T for f in (fingers, pulled)); d = q2 - q
    if side < 0: q[:, 0] *= -1; d[:, 0] *= -1
    me.vertices.foreach_set('co', q.astype('f4').ravel()); me.update()
    if side < 0: me.flip_normals()
    at = me.attributes.new('squeeze', 'FLOAT_VECTOR', 'POINT'); at.data.foreach_set('vector', d.astype('f4').ravel())
    o = bpy.data.objects.new('g', me); bpy.context.scene.collection.objects.link(o)
    o = add(o, 'white_leather', group, 180)
    colour, rough = paint(p, nr)
    def tint(_p, _n, c, f): c[:, :3] = colour; f[:, 0] = rough
    recolour(o, tint)
    wrist = R @ np.array([.0385, .066, .0065]) + T
    return o, wrist * [side, 1, 1]

def arm(side, group, wrist, elbow, shoulder, hand_dir):
    """Gauntlet cuff, wrist strap and leather sleeve. Points are for the right side; `hand_dir` runs from the wrist into the hand."""
    W, E, Sh = (np.array(x, float) for x in (wrist, elbow, shoulder)); H = np.array(hand_dir, float); H /= np.linalg.norm(H)
    f = E - W; L = np.linalg.norm(f); f /= L
    flip = np.array([side, 1, 1.])
    def ring_tube(path, radii, mat, rough=0, seg=34, folds=None, thick=.0022, seed=0):
        """Round section with separate width and height, following `path`."""
        P = curve(path, 9); n = len(P); T = np.gradient(P, axis=0); T /= np.linalg.norm(T, axis=1)[:, None]; k = np.linspace(0, 1, n)
        Rw, Rh = (np.interp(k, np.linspace(0, 1, len(radii)), [r[i] for r in radii]) for i in (0, 1)); Rw, Rh = (np.convolve(np.pad(r, 6, 'edge'), np.ones(13) / 13, 'valid') for r in (Rw, Rh))
        up = np.array([0, 1., 0]); s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))]); v, uv = [], []
        for i in range(n):
            up = up - T[i] * up.dot(T[i]); up /= np.linalg.norm(up); sd = np.cross(T[i], up)
            for j in range(seg):
                a = 2 * math.pi * j / seg; v.append(P[i] + Rw[i] * math.cos(a) * sd + Rh[i] * math.sin(a) * up); uv.append((a * Rw[i], s[i]))
        v = np.array(v); nrm = v - np.repeat(P, seg, 0); nrm /= np.linalg.norm(nrm, axis=1)[:, None]
        if folds is not None: v = v + nrm * folds(v, np.repeat(s, seg), np.tile(np.linspace(0, 2 * np.pi, seg, False), n))[:, None]
        fc = [[i * seg + j, i * seg + (j + 1) % seg, (i + 1) * seg + (j + 1) % seg, (i + 1) * seg + j] for i in range(n - 1) for j in range(seg)]
        o = fix_normals(raw(v * flip, fc, uvs=uv))
        if thick: modify(o, 'SOLIDIFY', thickness=thick, offset=-1)
        return add(o, mat, group, 60)
    def leather(v, s, a, amp=1, seed=0): return amp * (.0016 * noise3(v, .03, 20 + seed) + .0008 * noise3(v, .012, 21 + seed))
    # Cuff: closes over the wrist, then flares over the sleeve.
    cuff = [W + H * .012, W + f * .012, W + f * .05, W + f * .085, W + f * .118]
    c = ring_tube(cuff, [(.033, .0255), (.0345, .027), (.040, .034), (.046, .040), (.049, .043)], 'white_leather', folds=lambda v, s, a: leather(v, s, a, .8))
    at = lambda p: (p * flip - W) @ f
    band(c, lambda p, n: .0055 - np.abs(at(p) - .098), BLUE); band(c, lambda p, n: .0018 - np.abs(at(p) - .078), BLACK); band(c, lambda p, n: at(p) - .112, BLACK); band(c, lambda p, n: (-.35 - n[:, 1]) * .03, BLACK)
    # Strap with its pull tab.
    ring_tube([W + f * .018, W + f * .030, W + f * .043], [(.0375, .0305), (.0385, .0318), (.0395, .033)], 'leather', thick=.0026)
    # Sleeve: disappears into the cuff; folds gather towards the elbow.
    g = Sh - E; M = np.linalg.norm(g); g /= M
    def folds(v, s, a):
        near = np.exp(-((s - (L - .05)) / .055) ** 2)
        return leather(v, s, a, 1.4, 3) + near * .0042 * np.sin(s * 210 + 2.2 * np.sin(a) + 1.3 * noise3(v, .05, 7)) * ss(-.4, .7, np.cos(a + .6)) + .0028 * (1 - near) * np.sin(s * 95 + 3 * noise3(v, .07, 8)) * (.5 + .5 * np.cos(a * 2 + s * 20))
    sl = ring_tube([W + f * .07, W + f * .15, E - f * .03, E + (g - f) * .012, E + g * .06, E + g * M * .6, Sh], [(.040, .034), (.045, .041), (.052, .048), (.056, .053), (.056, .054), (.064, .062), (.075, .075)], 'leather', folds=folds, thick=0, seg=36)
    top = np.array([0, 1., 0]) - f * f[1]; top /= np.linalg.norm(top); out = np.cross(f, top)
    def stripe(p, n):
        q = p * flip - W; s = q @ f; return np.minimum(np.minimum(.007 - np.abs(np.abs(q @ out) - .02), q @ top), np.minimum(s - .1, L - .06 - s))
    band(sl, stripe, WHITE * .8)

# ------------------------------------------------------------------ surface pattern
WHITE, BLACK, GREY, BLUE = (lin(h) for h in ('#d6d6d1', '#131315', '#6f7276', '#1450c8'))
def paint(p, n, fine=False):
    """Colour and roughness; with `fine`, also the height in metres of seams, stitches and holes."""
    who, t, a = finger_coords(p, n); f = (who >= 0) & (who < 4); k = knuckle(p, n)
    finger = f & (t > .1)
    dirt = noise3(p, .03, 5) * .5 + noise3(p, .009, 6) * .5
    c = np.tile(WHITE, (len(p), 1)) * (1 + .05 * dirt)[:, None]; r = np.full(len(p), .52) + .06 * dirt; h = np.zeros(len(p))
    mix = lambda m, col, rough: (c.__setitem__(slice(None), c * (1 - m)[:, None] + col * m[:, None]), r.__setitem__(slice(None), r * (1 - m) + rough * m))
    E = .0004 if fine else .0012
    wall = np.where(finger, np.abs(a) - 1.0, -1.) * .008   # metres past the seam that runs along each finger
    palm = np.where(finger, -1., .016 - n[:, 0] * .03 - ss(.03, .055, p[:, 1]) * .02); palm = np.where(who == 4, (np.abs(a) - 1.25) * .009, palm)
    dark = np.maximum(wall, np.where(finger, -1, palm)); mix(ss(-E, E, dark), BLACK, .8)
    ribs = np.where(f, ss(.17, .13, np.abs(t - 1)) * ss(.95, .85, np.abs(a)), 0); mix(ribs, BLACK, .7)
    mix(ss(.05, 0, k), GREY * .16, .38)                       # hard guard: dark carbon-like shell
    mix(ss(.03, 0, np.abs(k + .14)) * .9, WHITE, .45)         # with a pale edge line
    if not fine: return c, np.clip(r, .2, 1)
    seam = lambda d, w=.0005, deep=.0006: -deep * np.exp(-(d / w) ** 2)
    along = np.where(f, t * .036, p[:, 1])
    dash = ss(-.2, .5, np.sin(along / .0026 * 2 * np.pi))
    for d, on in ((wall, finger), (dark, who == 4), (k * .0135 - .0022, ~finger)):
        h += np.where(on, seam(d) + .00035 * dash * np.exp(-((d + .0016) / .00035) ** 2), 0)
        thread = np.where(on, dash * np.exp(-((d + .0016) / .0003) ** 2), 0); mix(thread * .8, GREY * 1.6, .7)
    for at in (.24, .86, 1.18, 1.84): h += np.where(finger & (np.abs(a) < 1.), seam((t - at) * .036), 0)
    # Ventilation holes on the back of the hand.
    y, z = p[:, 1] / .0034, p[:, 2] / .0034; row = np.floor(y); dd = np.hypot(y - row - .5, (z + row % 2 * .5) % 1 - .5)
    vent = (n[:, 0] > .55) & (k > .35) & (p[:, 1] > -.018) & (p[:, 1] < .03) & (p[:, 2] > -.012) & (p[:, 2] < .034) & ~finger
    hole = np.where(vent, ss(.24, .16, dd), 0); h -= .0007 * hole; mix(hole, BLACK * .3, .9)
    # Soft creases where the leather gives, mostly across the hand.
    fold = noise3(p * [1, 1.5, .5], .011, 9) + .6 * noise3(p, .0045, 10); h += .0005 * fold * (1 - ss(.05, -.02, k))
    return c, np.clip(r, .2, 1), h

def textures(out, size=1024):
    """Rasterises the pattern over the hand's own texture layout. Writes colour+roughness and normal images."""
    from PIL import Image
    from scipy import ndimage as nd
    P, N, U, F, *_ = load(); big = size * 2
    pos = np.zeros((big, big, 3)); nor = np.zeros((big, big, 3)); hit = np.zeros((big, big), bool)
    for f in F:
        u = U[f] * big; lo = np.floor(u.min(0)).astype(int); hi = np.ceil(u.max(0)).astype(int) + 1
        x, y = np.meshgrid(np.arange(max(lo[0], 0), min(hi[0], big)), np.arange(max(lo[1], 0), min(hi[1], big))); q = np.stack([x + .5, y + .5], -1)
        a, b, c = u; den = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
        if abs(den) < 1e-9: continue
        l0 = ((b[1] - c[1]) * (q[..., 0] - c[0]) + (c[0] - b[0]) * (q[..., 1] - c[1])) / den; l1 = ((c[1] - a[1]) * (q[..., 0] - c[0]) + (a[0] - c[0]) * (q[..., 1] - c[1])) / den; l2 = 1 - l0 - l1
        m = (l0 >= -.01) & (l1 >= -.01) & (l2 >= -.01); L = np.stack([l0, l1, l2], -1)[m]
        pos[y[m], x[m]] = L @ P[f]; nor[y[m], x[m]] = L @ N[f]; hit[y[m], x[m]] = True
    # Grow the islands so filtering never picks up empty texels.
    ix = nd.distance_transform_edt(~hit, return_distances=False, return_indices=True); pos, nor = pos[tuple(ix)], nor[tuple(ix)]
    nor /= np.linalg.norm(nor, axis=2, keepdims=True) + 1e-9
    c, r, h = paint(pos.reshape(-1, 3), nor.reshape(-1, 3), True)
    h = h.reshape(big, big); texel = .5 * (np.linalg.norm(np.gradient(pos, axis=1), axis=2) + np.linalg.norm(np.gradient(pos, axis=0), axis=2)); texel = float(np.median(texel[hit]))
    h = nd.gaussian_filter(h, 1.2); gy, gx = np.gradient(h, texel); nm = np.stack([-gx, gy, np.ones_like(h)], -1); nm /= np.linalg.norm(nm, axis=2, keepdims=True)
    srgb = lambda x: np.where(x <= .0031308, x * 12.92, 1.055 * np.maximum(x, 1e-9) ** (1 / 2.4) - .055)
    img = np.concatenate([srgb(np.clip(c, 0, 1)), r[:, None]], 1).reshape(big, big, 4)
    Image.fromarray((np.clip(img[..., :3], 0, 1) * 255).astype('u1')).resize((size, size), Image.BOX).save(f'{out}/glove_color.png')
    Image.fromarray((np.clip(nm * .5 + .5, 0, 1) * 255).astype('u1')).resize((size, size), Image.BOX).save(f'{out}/glove_normal.png')
    print(f'glove textures: {texel * 2000:.2f} mm per texel')
