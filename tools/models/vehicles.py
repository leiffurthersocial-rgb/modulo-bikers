"""Traffic vehicles: sedan, SUV, van, articulated truck and motorbike, each at three levels of detail.

Usage: /opt/blend/v/bin/python tools/models/vehicles.py [kind ...]   then   node tools/models.mjs vehicles
Kinds that are not named are taken from the last run. All designs, plates and lettering are made up.

A car body is one mathematical skin (Skin): a stack of loops that run around the car, from the sill up to the middle of
the roof. Windows, lamps, shut lines and wheel arches are cut out of that skin exactly (Mesh.cut), so the light flows
over the panels as it does on pressed steel, and every level of detail lies on the same surface.

Nodes are <kind>_<part>_lod<n>:
  paint  painted panels, white; the game multiplies in the vehicle's colour
  rest   everything else. _FINISH.w = (8 + axle) / 16 marks wheels; extras.axles gives their [y, z]
  lamps  all lenses. COLOR_0 = unlit colour, _FINISH = roughness, glow strength, unused, channel / 16 (CHANNELS)
"""
import json, math, os, struct, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy
import numpy as np
import shapely, shapely.affinity
from mathutils import Matrix
from scipy.interpolate import BSpline, CubicSpline, PchipInterpolator
from shapely.geometry import LineString, Polygon
import kit as K

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '../..'))
STORE = f'{ROOT}/.assets-src/models'
CHANNELS = {'dead': 0, 'tail': 1, 'brake': 2, 'left': 3, 'right': 4, 'head': 5, 'marker': 6}
K.KINDS.update({k: v for k, v in CHANNELS.items()})
K.MATS.update({
    'body': ('#ffffff', .36, .3, 1, 'flake'), 'body_matte': ('#ffffff', .5, .1, .5, 'flake'),
    'glass': ('#0b1012', .05, 0, 1, 'smooth'), 'seal': ('#0c0d0e', .55, 0, 0, 'smooth'), 'trim': ('#17181a', .6, 0, 0, 'smooth'),
    'glass_thru': ('#7f888c', .05, 0, 1, 'smooth'), 'piano': ('#08090a', .15, 0, 1, 'smooth'), 'gap': ('#030303', .9, 0, 0, 'smooth'), 'void': ('#040404', .95, 0, 0, 'smooth'),
    'tyre': ('#17181a', .82, 0, 0, 'rubber'), 'alloy': ('#a6aaae', .32, .9, .4, 'smooth'), 'alloy_dark': ('#2c2e31', .4, .7, .4, 'smooth'), 'disc': ('#6d6f72', .4, 1, 0, 'smooth'),
    'chrome': ('#c9ccd0', .12, 1, 0, 'smooth'), 'mirror': ('#9aa3ab', .06, 1, 0, 'smooth'), 'plate': ('#d8dad6', .45, 0, .3, 'smooth'), 'ink': ('#14233f', .5, 0, 0, 'smooth'), 'plate_band': ('#2f6a8c', .5, 0, 0, 'smooth'),
    'steel_white': ('#d6d6d0', .45, 0, .4, 'smooth'), 'zinc': ('#9a9da0', .45, .8, 0, 'smooth'), 'tape_red': ('#a3121a', .4, 0, .5, 'smooth'), 'tape_white': ('#e4e4e0', .4, 0, .5, 'smooth'),
    'cloth': ('#343940', .9, 0, 0, 'smooth'), 'denim': ('#2a3444', .92, 0, 0, 'smooth'), 'skin': ('#a5745a', .7, 0, 0, 'smooth'),
    # Lenses: colour, roughness, glow strength, -, channel
    'lens': ('#3a0406', .1, 0, 0, 'dead'), 'lens_smoke': ('#160304', .1, 0, 0, 'dead'), 'lens_clear': ('#6f7478', .08, 0, 0, 'dead'), 'lens_dark': ('#15171a', .08, 0, 0, 'dead'), 'reflector': ('#5a0a0c', .2, .12, 0, 'tail'),
    'tail': ('#7a0d0c', .12, 1, 0, 'tail'), 'tail_dim': ('#520709', .12, .3, 0, 'tail'), 'brake': ('#6a0b0c', .12, 1, 0, 'brake'), 'turn': ('#7a3a10', .12, 1, 0, 'right'), 'turn_front': ('#8a5a2a', .12, 1, 0, 'right'),
    'head': ('#dfe4e8', .1, 1, 0, 'head'), 'head_dim': ('#aeb4ba', .1, .5, 0, 'head'), 'marker': ('#8a4a10', .15, 1, 0, 'marker'),
})

# ------------------------------------------------------------------ the skin
def loop(zf, zr, w, y, df=.5, nf=2.6, dr=.4, nr=3., tf=.06, tr=.06, zc=0.):
    """One half loop seen from above. zf/zr: front and rear on the centre line, w: half width, df/dr: how deep the front
    and rear faces curve back into the sides, nf/nr: how square those corners are, tf/tr: how much the side narrows to
    each end. y: one height, or three (front, middle, rear), or seven (at u = 0 .6 1 1.5 2 2.4 3)."""
    def quarter(d, n):
        a = np.linspace(0, math.pi / 2, 1200); x, z = w * np.sin(a) ** (2 / n), d * (1 - np.cos(a) ** (2 / n))
        s = np.concatenate([[0], np.cumsum(np.hypot(np.diff(x), np.diff(z)))]); return lambda t: (np.interp(t * s[-1], s, x), np.interp(t * s[-1], s, z))
    u = np.linspace(0, 3, 181); f, r = quarter(df, nf), quarter(dr, nr)
    xf, dzf = f(np.clip(u, 0, 1)); xr, dzr = r(np.clip(3 - u, 0, 1))
    m = np.clip(u - 1, 0, 1)
    x = np.where(u <= 1, xf, np.where(u >= 2, xr, w)); z = np.where(u <= 1, zf + dzf, np.where(u >= 2, zr - dzr, (zf + df) * (1 - m) + (zr - dr) * m))
    s = np.where(z < zc, (zc - z) / max(zc - zf, .01), (z - zc) / max(zr - zc, .01))
    x = x * (1 - np.where(z < zc, tf, tr) * np.abs(s) ** 2.4)
    y = np.atleast_1d(np.array(y, float)); y = np.repeat(y, 2) if len(y) == 1 else y
    at = {2: [0, 3], 3: [0, 1.5, 3], 7: [0, .6, 1, 1.5, 2, 2.4, 3]}[len(y)]
    return u, np.stack([x, PchipInterpolator(at, y)(u), z], 1)

class Skin:
    def __init__(self, loops, detail=None):
        self.loops = [CubicSpline(u, p) for u, p in loops]; self.J = J = len(loops); self.detail = detail
        self.knots = np.concatenate([[0] * 3, np.linspace(0, 1, J - 2), [1] * 3])
        self.greville = np.array([self.knots[j + 1:j + 4].mean() for j in range(J)])
        self.shape = (3, J - 1)
        n = self.normal(np.array([[1.5, J * .3]]), 1.); self.sign = 1 if n[0, 0] > 0 else -1
    def __call__(self, q):
        u, v = np.clip(q[:, 0], 0, 3), np.interp(q[:, 1], np.arange(self.J), self.greville)
        B = BSpline.design_matrix(np.clip(v, 0, 1 - 1e-12), self.knots, 3).toarray()
        P = np.einsum('ij,jik->ik', B, np.stack([c(u) for c in self.loops]))
        return self.detail(P, q) if self.detail else P
    def normal(self, q, sign=None):
        d = []
        for ax, h in ((0, .004), (1, .02)):
            a, b = q.copy(), q.copy(); a[:, ax] = np.maximum(q[:, ax] - h, 0); b[:, ax] = np.minimum(q[:, ax] + h, self.shape[ax]); d.append(self(b) - self(a))
        n = np.cross(d[0], d[1]) * (sign or self.sign)
        return n / np.maximum(np.linalg.norm(n, axis=1), 1e-12)[:, None]
    def find(self, axes, at, where=None):
        """Point on the skin whose coordinates `axes` (e.g. 'yz') are `at`; `where` limits the search."""
        g = np.stack(np.meshgrid(np.linspace(0, 3, 301), np.linspace(0, self.J - 1, 201), indexing='ij'), -1).reshape(-1, 2)
        ax = ['xyz'.index(c) for c in axes]; span = np.array([.02, .1])
        for _ in range(5):
            P = self(g); e = np.abs(P[:, ax] - at).sum(1)
            if where is not None: e = e + 9 * ~where(P, g)
            best = g[e.argmin()]
            g = best + np.stack(np.meshgrid(*[np.linspace(-s, s, 21) for s in span], indexing='ij'), -1).reshape(-1, 2); g = np.clip(g, 0, self.shape); span = span / 8
        return self(best[None])[0], self.normal(best[None])[0]
class Flat:
    """A surface given by fn(u, v) -> points."""
    def __init__(self, fn, shape, sign=1): self.fn, self.shape, self.sign = fn, shape, sign
    def __call__(self, q): return self.fn(q[:, 0], q[:, 1])
    normal = Skin.normal

# ------------------------------------------------------------------ fields: negative inside
def outline(points, r=0, r2=None):
    p = Polygon(points)
    return p.buffer(-r, 12).buffer(r + (r2 or 0), 12).buffer(-(r2 or 0), 12) if r else p
def sd(shape, x, y):
    """Signed distance to a flat shape."""
    rings = [r for p in getattr(shape, 'geoms', [shape]) for r in (p.exterior, *p.interiors)]
    best = np.full(len(x), 1e9); p = np.stack([x, y], 1)
    for ring in rings:
        c = np.array(ring.coords); a, d = c[:-1], np.diff(c, axis=0); L = np.maximum((d * d).sum(1), 1e-18)
        for i in range(0, len(p), 4000):
            r = p[i:i + 4000, None] - a[None]; t = np.clip((r * d).sum(2) / L, 0, 1)
            best[i:i + 4000] = np.minimum(best[i:i + 4000], np.linalg.norm(r - t[..., None] * d, axis=2).min(1))
    return np.where(shapely.contains_xy(shape, x, y), -best, best)
def field(shape, axes, *limits):
    """Prism through `shape` along the axis that is not in `axes`, cut off by further fields."""
    a, b = ('xyz'.index(c) for c in axes)
    return lambda P, q: np.maximum.reduce([sd(shape, P[:, a], P[:, b])] + [f(P, q) for f in limits])
over = lambda ax, k: lambda P, q: k - P[:, 'xyz'.index(ax)]
under = lambda ax, k: lambda P, q: P[:, 'xyz'.index(ax)] - k
grow = lambda f, d: lambda P, q: f(P, q) - d
def wrap(shape, z, d, *limits):
    """Shape drawn on paper wrapped round a corner: across = x plus how far the skin has turned away from `z`
    (d = 1: rear, -1: front)."""
    return lambda P, q: np.maximum.reduce([sd(shape, P[:, 0] + np.maximum(0, (z - P[:, 2]) * d), P[:, 1])] + [f(P, q) for f in limits])

class Mesh:
    def __init__(self, skin, us, vs, label='body'):
        self.S = skin; us, vs = np.asarray(us, float), np.asarray(vs, float); n = len(vs)
        self.q = np.stack(np.meshgrid(us, vs, indexing='ij'), -1).reshape(-1, 2); P = skin(self.q); tri = []
        for i in range(len(us) - 1):
            for j in range(n - 1):
                a, b, c, d = i * n + j, (i + 1) * n + j, (i + 1) * n + j + 1, i * n + j + 1
                tri += [(a, b, c), (a, c, d)] if np.linalg.norm(P[a] - P[c]) < np.linalg.norm(P[b] - P[d]) else [(a, b, d), (b, c, d)]
        self.tri = np.array(tri); self.names = [label]; self.lab = np.zeros(len(tri), int); self.lock = np.zeros(len(self.q), bool)
    def id(self, name):
        if name not in self.names: self.names.append(name)
        return self.names.index(name)
    def edges(self):
        e = np.sort(self.tri[:, [[0, 1], [1, 2], [2, 0]]].reshape(-1, 2), 1)
        E, inv = np.unique(e, axis=0, return_inverse=True); return E, inv.reshape(-1, 3)
    def refine(self, f, band, h, times=4):
        """Smaller triangles where |f| < band, until edges are shorter than h."""
        for _ in range(times):
            P = self.S(self.q); g = f(P, self.q); E, te = self.edges(); L = np.linalg.norm(P[E[:, 0]] - P[E[:, 1]], axis=1)
            t = g[self.tri]; near = (np.abs(t).min(1) < band) | ((t.min(1) < 0) & (t.max(1) > 0))
            mark = np.zeros(len(E), bool); mark[te[near].ravel()] = True; mark &= L > h
            if not mark.any(): return
            long = te[np.arange(len(te)), L[te].argmax(1)]
            while True:
                more = mark[te].any(1) & ~mark[long]
                if not more.any(): break
                mark[long[more]] = True
            new = np.full(len(E), -1); new[mark] = len(self.q) + np.arange(mark.sum())
            self.q = np.concatenate([self.q, self.q[E[mark]].mean(1)]); self.lock = np.concatenate([self.lock, self.lock[E[mark]].all(1) & False])
            tri, lab = [], []
            for T, e, l, lo in zip(self.tri, te, self.lab, long):
                m = [new[x] for x in e]; k = sum(x >= 0 for x in m)
                if not k: out = [T]
                else:
                    r = list(e).index(lo); a, b, c = T[r], T[(r + 1) % 3], T[(r + 2) % 3]; x, y, z = m[r], m[(r + 1) % 3], m[(r + 2) % 3]
                    out = ([(x, b, y), (x, y, c)] if y >= 0 else [(x, b, c)]) + ([(x, c, z), (x, z, a)] if z >= 0 else [(x, c, a)])
                tri += out; lab += [l] * len(out)
            self.tri, self.lab = np.array(tri), np.array(lab)
    def cut(self, f, snap=.22):
        """Splits triangles along f = 0, exactly on the skin. Returns the side of each triangle."""
        val = lambda q: f(self.S(q), q)
        def roots(g):
            E, te = self.edges(); x = np.flatnonzero(g[E[:, 0]] * g[E[:, 1]] < 0)
            a, b = self.q[E[x, 0]], self.q[E[x, 1]]; s = np.sign(g[E[x, 0]]); lo, hi = np.zeros(len(x)), np.ones(len(x))
            for _ in range(13 if len(x) else 0):
                mid = (lo + hi) / 2; same = np.sign(val(a + (b - a) * mid[:, None])) == s; lo, hi = np.where(same, mid, lo), np.where(same, hi, mid)
            return E, te, x, (lo + hi) / 2
        g = val(self.q); g[np.abs(g) < 2e-5] = 0
        E, te, x, t = roots(g)
        # Corners almost on the line move onto it, which avoids sliver triangles.
        best = {}
        for e, k in zip(E[x], t):
            for v, o, d in ((e[0], e[1], k), (e[1], e[0], 1 - k)):
                if d > snap or self.lock[v]: continue
                q, p = self.q[v], self.q[o]; edge = [(q[c] in (0, self.S.shape[c])) for c in (0, 1)]
                if any(on and p[c] != q[c] for c, on in enumerate(edge)): continue
                if d < best.get(v, (9,))[0]: best[v] = (d, q + (p - q) * d)
        for v, (_, q) in best.items(): self.q[v] = q; g[v] = 0
        E, te, x, t = roots(g)
        new = np.full(len(E), -1); new[x] = len(self.q) + np.arange(len(x))
        a, b = self.q[E[x, 0]], self.q[E[x, 1]]; self.q = np.concatenate([self.q, a + (b - a) * t[:, None]]); g = np.concatenate([g, np.zeros(len(x))])
        self.lock = np.concatenate([self.lock, np.ones(len(x), bool)]) | (g == 0)
        P = self.S(self.q); tri, lab, side = [], [], []
        for T, e, l in zip(self.tri, te, self.lab):
            m = [new[k] for k in e]; k = sum(c >= 0 for c in m)
            if k == 0: out = [T]
            elif k == 1:
                r = next(i for i in range(3) if m[i] >= 0); a, b, c = T[r], T[(r + 1) % 3], T[(r + 2) % 3]; out = [(a, m[r], c), (m[r], b, c)]
            else:
                r = next(i for i in range(3) if m[i] < 0); a, b, c = T[r], T[(r + 1) % 3], T[(r + 2) % 3]; y, z = m[(r + 1) % 3], m[(r + 2) % 3]
                out = [(z, y, c)] + ([(a, b, y), (a, y, z)] if np.linalg.norm(P[a] - P[y]) < np.linalg.norm(P[b] - P[z]) else [(a, b, z), (b, y, z)])
            for o in out:
                s = g[list(o)]; tri.append(o); lab.append(l); side.append(-1 if s.min() < 0 and -s.min() >= s.max() else 1 if s.max() > 0 else 0)
        self.tri, self.lab, side = np.array(tri), np.array(lab), np.array(side)
        flat = np.flatnonzero(side == 0) # all three corners on the line
        if len(flat): side[flat] = np.where(val(self.q[self.tri[flat]].mean(1)) < 0, -1, 1)
        return side
    def mark(self, f, name, only=None):
        """Cuts out a region and names it. `only`: names it may replace."""
        s = self.cut(f) < 0
        if only: s &= np.isin(self.lab, [self.id(n) for n in only])
        self.lab[s] = self.id(name)
    def line(self, f, w=.0035, name='gap', only=('body',)):
        """A shut line along f = 0."""
        self.cut(f); self.mark(lambda P, q: np.abs(f(P, q)) - w, name, only)
    def drop(self, name):
        k = self.lab != self.id(name); self.tri, self.lab = self.tri[k], self.lab[k]
    def rim(self, name):
        """Boundary edges of a region, leaving out the middle of the car."""
        T = self.tri[self.lab == self.id(name)]; e = T[:, [[0, 1], [1, 2], [2, 0]]].reshape(-1, 2)
        _, i, n = np.unique(np.sort(e, 1), axis=0, return_index=True, return_counts=True); e = e[i[n == 1]]
        return e[~((np.abs(self.S(self.q[e[:, 0]])[:, 0]) < 1e-6) & (np.abs(self.S(self.q[e[:, 1]])[:, 0]) < 1e-6))]
    def simplify(self, tol=.0008, bend=1.6, far=.34):
        """Removes corners the shape does not need: the surface moves less than `tol` metres, the light on it turns less
        than `bend` degrees, and the edges between regions stay where they are."""
        import heapq
        P, N = self.S(self.q), self.S.normal(self.q); N[np.abs(P[:, 0]) < 1e-6, 0] = 0; N /= np.linalg.norm(N, axis=1)[:, None]
        P, N = [tuple(p) for p in P.tolist()], [tuple(n) for n in N.tolist()]; bend = math.radians(bend)
        sub = lambda a, b: (a[0] - b[0], a[1] - b[1], a[2] - b[2]); dot = lambda a, b: a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
        cross = lambda a, b: (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])
        tris = {i: tuple(t) for i, t in enumerate(self.tri.tolist())}; lab = self.lab.tolist(); at = [set() for _ in P]
        for i, t in tris.items():
            for v in t: at[v].add(i)
        sense = 1 if sum(dot(cross(sub(P[t[1]], P[t[0]]), sub(P[t[2]], P[t[0]])), N[t[0]]) for t in list(tris.values())[:200]) > 0 else -1
        used, stamp = [0.] * len(P), [0] * len(P)
        def fan(v):
            """Neighbours of v and the edges that must stay: {neighbour: labels on both sides}."""
            e = {}
            for i in at[v]:
                for w in tris[i]:
                    if w != v: e.setdefault(w, []).append(lab[i])
            return e, [w for w, l in e.items() if len(l) == 1 or l[0] != l[1]]
        def off(v, n, d): c = dot(n, N[v]) / max(math.sqrt(dot(n, n)), 1e-9); return max(d / tol, math.acos(min(1, max(-1, c))) / bend)
        def cost(v, w, hard):
            if hard and (len(hard) != 2 or w not in hard): return None
            if len({x for i in at[v] for x in tris[i]} & {x for i in at[w] for x in tris[i]}) != len(at[v] & at[w]) + 2: return None
            c = 9e9
            if hard:
                o = hard[0] if hard[1] == w else hard[1]; a, d = P[w], sub(P[o], P[w]); L = dot(d, d)
                if L < 1e-14: return None
                r = sub(P[v], a); t = dot(r, d) / L; x = sub(r, (d[0] * t, d[1] * t, d[2] * t))
                if not 0 < t < 1: return None
                c = off(v, tuple(N[w][k] * (1 - t) + N[o][k] * t for k in range(3)), math.sqrt(dot(x, x)))
            for i in at[v] - at[w]:
                t = tris[i]; k = t.index(v); b, d = t[(k + 1) % 3], t[(k + 2) % 3]; B, D = sub(P[b], P[w]), sub(P[d], P[w])
                n = cross(B, D); A = math.sqrt(dot(n, n)); l = max(dot(B, B), dot(D, D))
                if A < 1e-9 or l > far * far or A / l < .012: return None
                m = tuple(N[w][j] + N[b][j] + N[d][j] for j in range(3))
                if dot(n, m) * sense < .8 * A * math.sqrt(dot(m, m)): return None
                if hard: continue
                r = sub(P[v], P[w]); s = dot(cross(r, D), n) / A / A; u = dot(cross(B, r), n) / A / A
                if s > -.02 and u > -.02 and s + u < 1.02: c = min(c, off(v, tuple(N[w][j] * (1 - s - u) + N[b][j] * s + N[d][j] * u for j in range(3)), abs(dot(r, n)) / A))
            return c + used[v] if c < 9e8 else None
        heap = []
        def queue(v):
            e, hard = fan(v); best = None
            for w in e:
                c = cost(v, w, hard)
                if c is not None and c < 1:
                    r = sub(P[v], P[w]); k = c + 2 * math.sqrt(dot(r, r))
                    if best is None or k < best[0]: best = (k, c, w)
            if best: heapq.heappush(heap, (best[0], v, best[2], stamp[v], best[1]))
        for v in range(len(P)):
            if at[v]: queue(v)
        while heap:
            _, v, w, s, c = heapq.heappop(heap)
            if s != stamp[v] or not at[v]: continue
            round_ = {x for i in at[v] for x in tris[i]}
            for i in list(at[v]):
                if i in at[w]:
                    for x in tris[i]: at[x].discard(i)
                    del tris[i]
                else: tris[i] = tuple(w if x == v else x for x in tris[i]); at[w].add(i)
            at[v].clear(); round_.discard(v)
            for x in round_: used[x] = max(used[x], c * .5); stamp[x] += 1
            for x in round_: queue(x)
        k = sorted(tris); self.lab = np.array([lab[i] for i in k]); self.tri = np.array([tris[i] for i in k])
    def region(self, name, mat, push=None, wall=None, tint=None):
        """Turns a region into geometry. push(P, N) -> offsets sinks (or raises) it, with walls round the edge."""
        T = self.tri[self.lab == self.id(name)]
        if not len(T): return
        v, inv = np.unique(T, return_inverse=True); P, N = self.S(self.q[v]), self.S.normal(self.q[v]); N[np.abs(P[:, 0]) < 1e-6, 0] = 0
        N /= np.linalg.norm(N, axis=1)[:, None]
        T = inv.reshape(-1, 3)
        if push is None: return put(P, N, T, mat)
        D = push(P, N); put(P + D, N, T, mat)
        if wall: self.wall(name, wall, push)
    def wall(self, name, mat, push, out=1):
        """Walls round a region. out = 1: seen from inside the region, -1: from outside it."""
        e = self.rim(name); q = self.q; e = e[~np.any([(q[e[:, 0], c] == k) & (q[e[:, 1], c] == k) for c in (0, 1) for k in (0, self.S.shape[c])], axis=0)] if out < 0 else e
        T = self.tri[self.lab == self.id(name)]; mid = {tuple(sorted((t[i], t[(i + 1) % 3]))): t[(i + 2) % 3] for t in T for i in range(3)}
        a, b = self.S(self.q[e[:, 0]]), self.S(self.q[e[:, 1]]); c = self.S(self.q[[mid[tuple(sorted(x))] for x in e]])
        A, B = push(a, self.S.normal(self.q[e[:, 0]])), push(b, self.S.normal(self.q[e[:, 1]]))
        n = np.cross(b - a, A + B); n /= np.maximum(np.linalg.norm(n, axis=1), 1e-12)[:, None]; n *= np.where(((c - a) * n).sum(1) * out < 0, -1, 1)[:, None]
        k = len(e); i = np.arange(k); P = np.concatenate([a, b, b + B, a + A])
        # Neighbouring pieces share a smooth normal.
        key = np.round(np.concatenate([a, b]) * 1e4).astype(int); _, inv = np.unique(key, axis=0, return_inverse=True); s = np.zeros((inv.max() + 1, 3)); np.add.at(s, inv.ravel(), np.concatenate([n, n]))
        m = s[inv.ravel()]; m /= np.maximum(np.linalg.norm(m, axis=1), 1e-9)[:, None]; own = np.concatenate([n, n]); m = np.where(((m * own).sum(1) > .8)[:, None], m, own)
        put(P, np.concatenate([m, m[k:], m[:k]]), np.concatenate([np.stack([i, i + k, i + 2 * k], 1), np.stack([i, i + 2 * k, i + 3 * k], 1)]), mat)

# ------------------------------------------------------------------ collecting geometry
PARTS = []  # dict(P, N, T, C, F, group)
def put(P, N, T, mat, group=None, mirror=None):
    P, N, T = np.asarray(P, float), np.asarray(N, float), np.asarray(T, int)
    if not len(T): return
    g = np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]]); keep = np.linalg.norm(g, axis=1) > 1e-10; T, g = T[keep], g[keep]
    f = (g * N[T].sum(1)).sum(1) < 0; T[f] = T[f][:, ::-1]
    mat = mat.split(':')[0]; hexa, r, m, c, kind = K.MATS[mat]
    group = group or ('lamps' if kind in CHANNELS else 'paint' if mat.startswith('body') else 'rest')
    PARTS.append(dict(P=P, N=N, T=T, C=np.tile([*K.lin(hexa), 1.], (len(P), 1)), F=np.tile([r, m, c, K.KINDS[kind] / 16], (len(P), 1)), group=group))
def take(axle=None):
    """Collects what the kit's building blocks made since the last call."""
    for objs in K.GROUPS.values():
        for o in objs:
            at, T = K.arrays(o); F, C = at['_FINISH'].astype(float), at['COLOR_0'].astype(float)
            mat = o.get('mat'); me = o.data; bpy.data.objects.remove(o); bpy.data.meshes.remove(me)
            PARTS.append(dict(P=at['POSITION'].astype(float), N=at['NORMAL'].astype(float), T=T.astype(int), C=C, F=F, group=mat))
    K.GROUPS.clear()
_add = K.add
def add(obj, mat, group='body', angle=35, uv=None):
    o = _add(obj, mat, group, angle, uv); kind = K.MATS[mat][4]
    o['mat'] = 'lamps' if kind in CHANNELS else 'paint' if mat.startswith('body') else 'rest'; return o
K.add = add
def since(n, fn):
    """Changes the parts added after index n."""
    for p in PARTS[n:]: fn(p)
def mirror_from(n=0, both=True):
    """Copies the parts from n on to the other side. Right indicators become left ones."""
    for p in PARTS[n:]:
        o = {**p, 'P': p['P'] * [-1, 1, 1], 'N': p['N'] * [-1, 1, 1], 'T': p['T'][:, ::-1], 'C': p['C'].copy(), 'F': p['F'].copy()}
        if o['group'] == 'lamps': r = np.round(o['F'][:, 3] * 16) == CHANNELS['right']; o['F'][r, 3] = CHANNELS['left'] / 16
        PARTS.append(o)
def place(n, m=None, at=(0, 0, 0), copy=False):
    m = np.eye(3) if m is None else np.array(m)[:3, :3]; at = np.array(at, float); new = []
    for p in PARTS[n:]:
        o = {**p, 'P': p['P'] @ m.T + at, 'N': p['N'] @ m.T}
        if np.linalg.det(m) < 0: o['T'] = p['T'][:, ::-1]
        new.append(o)
    if not copy: del PARTS[n:]
    PARTS.extend(new)

def disc(r, x, mat, seg=24, hole=0):
    a = np.linspace(0, 2 * math.pi, seg, endpoint=False); ring = lambda q: np.stack([np.full(seg, x), q * np.cos(a), q * np.sin(a)], 1)
    i = np.arange(seg); j = (i + 1) % seg
    if hole: P = np.concatenate([ring(hole), ring(r)]); T = np.concatenate([np.stack([i, i + seg, j + seg], 1), np.stack([i, j + seg, j], 1)])
    else: P = np.concatenate([[[x, 0, 0]], ring(r)]); T = np.stack([0 * i, i + 1, j + 1], 1)
    put(P, np.tile([1., 0, 0], (len(P), 1)), T, mat)
def turn(profile, mat, seg=32, sharp=32):
    """Lathe about the x axis: [radius, x] pairs, outside to the left of the direction of travel."""
    K.lathe(profile, mat, K.frame((0, 0, 0), (1, 0, 0), (0, 0, 1)), 'k', seg, angle=sharp); take()

def wheel(r, w, rim, lod, spokes=5, mat='alloy', style='twin', dish=0., face=.40):
    """Wheel on the x axis, outside towards +x."""
    seg = [30, 14, 8][lod]; h = r - rim; X = w / 2
    if lod < 2:
        prof = [(rim - .004, X * .80), (rim + .004, X * .93), (rim + h * .45, X * 1.0), (r - .020, X * .90), (r - .004, X * .74), (r, X * .5), (r, -X * .74), (r - .02, -X * .95), (rim, -X * .9)] if lod == 0 else [(rim, X * .86), (rim + h * .5, X), (r - .010, X * .84), (r, X * .5), (r - .006, -X * .85), (rim, -X * .9)]
        turn(prof, 'tyre', seg, 50)
    else: turn([(rim, X * .9), (r, X * .85), (r, -X * .9)], 'tyre', seg, 50)
    if lod == 0:
        turn([(rim - .002, X * .80), (rim - .003, X * .87), (rim - .012, X * .86), (rim - .022, X * .70)], mat, seg, 40)
        turn([(rim - .022, X * .70), (rim - .03, -X * .3)], 'alloy_dark', seg, 40)
        disc(rim - .02, -X * .28, 'void', 20); disc(min(rim - .05, .165), X * .02, 'disc', 24, hole=.07); disc(.075, X * .1, 'alloy_dark', 12)
        n0 = len(PARTS); half = math.pi / spokes; R = rim - .018; r0 = .03
        prof = PchipInterpolator([0, .05, .09, R * .8, R], [X * face - dish, X * face - dish, X * face - dish + .004, X * .66, X * .74])
        S = Flat(lambda u, v: np.stack([prof(r0 + v * (R - r0)), (r0 + v * (R - r0)) * np.cos((u - 1) * half), (r0 + v * (R - r0)) * np.sin((u - 1) * half)], 1), (2, 1))
        S.sign = 1 if S.normal(np.array([[1., .5]]))[0, 0] > 0 else -1
        m = Mesh(S, np.linspace(0, 2, 9), [0, .12, .3, .5, .7, .86, 1], 'rim')
        far = R - .012; wd = .017 if style == 'twin' else .026
        ang = lambda P: np.arctan2(P[:, 2], P[:, 1]); rad = lambda P: np.hypot(P[:, 1], P[:, 2])
        if style == 'twin': gap = lambda P, q: np.maximum.reduce([wd - np.abs(np.abs(P[:, 2]) - rad(P) * .27 * 5 / spokes - .004), .085 - rad(P) + .02 * np.cos(ang(P) * spokes), rad(P) - far])
        else: gap = lambda P, q: np.maximum.reduce([wd * (1 - .25 * rad(P) / R) - np.abs(P[:, 2]), .075 - rad(P), rad(P) - far])
        m.refine(gap, .01, .035, 2); m.mark(gap, 'hole'); m.drop('hole'); m.simplify(.002, 12, .2); m.wall('rim', mat, lambda P, N: np.tile([-.03, 0, 0], (len(P), 1)), -1); m.region('rim', mat)
        one = PARTS[n0:]; del PARTS[n0:]
        for k in range(spokes):
            a = 2 * math.pi * k / spokes; c, s = math.cos(a), math.sin(a); M = np.array([[1, 0, 0], [0, c, -s], [0, s, c]])
            for p in one: PARTS.append({**p, 'P': p['P'] @ M.T, 'N': p['N'] @ M.T})
        disc(.03, X * face - dish + .001, 'alloy_dark', 12)
    elif lod == 1:
        turn([(rim, X * .86), (rim - .015, X * .74)], mat, seg, 40); disc(rim - .015, X * .55, 'void', seg)
        a = np.arange(spokes) * 2 * math.pi / spokes; P, T = [], []
        for t in a:
            c, s = math.cos(t), math.sin(t); b = len(P); wd = .034 if style == 'twin' else .03
            for q, z, x in ((.0, .05, face), (.0, -.05, face), (rim - .012, wd, .72), (rim - .012, -wd, .72)): P.append((X * x, q * c - z * s, q * s + z * c))
            T += [(b, b + 1, b + 2), (b + 1, b + 3, b + 2)]
        put(P, np.tile([1., 0, 0], (len(P), 1)), T, mat)
    else: disc(rim, X * .88, 'alloy_dark', seg)
def wheels(x, axles, r, w, rim, lod, first=0, **kw):
    """x: outside face. Marks the parts with their axle so the game can spin them."""
    for i, z in enumerate(axles):
        n = len(PARTS); wheel(r, w, rim, lod, **kw); place(n, at=(x - w / 2, r, z))
        def tag(p): p['F'][:, 3] = (8 + first + i) / 16
        since(n, tag)

GLYPH = {'A': '02 14 34 42 40|01 41', 'B': '00 04 34 33 32 02|32 41 30 00', 'C': '43 34 14 03 01 10 30 41', 'D': '00 04 24 42 41 20 00', 'E': '44 04 00 40|02 32', 'F': '44 04 00|02 32', 'H': '00 04|40 44|02 42', 'J': '44 41 30 10 01', 'K': '00 04|44 02 40', 'L': '04 00 40', 'M': '00 04 22 44 40', 'N': '00 04 40 44', 'P': '00 04 34 43 32 02', 'R': '00 04 34 43 32 02|22 40', 'T': '04 44|24 20', 'V': '04 20 44', 'W': '04 10 23 30 44', 'X': '04 40|00 44', 'Y': '04 22 44|22 20', 'Z': '04 44 00 40',
         '0': '10 01 03 14 34 43 41 30 10', '1': '03 24 20', '2': '03 14 34 43 00 40', '3': '04 44 22 41 30 10 01', '4': '30 34 01 41', '5': '44 04 02 32 41 30 00', '6': '34 03 01 10 30 41 32 02', '7': '04 44 10', '8': '12 03 14 34 43 32 12 01 10 30 41 32', '9': '10 41 43 34 14 03 12 42', ' ': ''}
def text(s, h, mat, m, w=None, bold=.12, space=.28, group='k'):
    """Flat lettering in a made-up plain typeface, lying in the frame's xy plane, centred."""
    from shapely.ops import unary_union, triangulate
    w = w or h * .5; step = w * (1 + space) + h * bold; x0 = -step * (len(s) - 1) / 2; P, T = [], []
    for i, ch in enumerate(s):
        strokes = [LineString([(x0 + i * step + (int(a[0]) / 4 - .5) * w, (int(a[1]) / 4 - .5) * h) for a in st.split()]) for st in GLYPH[ch].split('|') if st]
        if not strokes: continue
        g = unary_union([q.buffer(h * bold / 2, cap_style='square', join_style='mitre') for q in strokes])
        for t in shapely.constrained_delaunay_triangles(g).geoms: b = len(P); P += [(*c, 0) for c in t.exterior.coords[:3]]; T.append((b, b + 1, b + 2))
    P = np.array(P); M = np.array(m); put(P @ M[:3, :3].T + M[:3, 3], np.tile(M[:3, 2], (len(P), 1)), T, mat)
def quad(m, w, h, mat, dz=0.):
    M = np.array(m); P = np.array([(-w / 2, -h / 2, dz), (w / 2, -h / 2, dz), (w / 2, h / 2, dz), (-w / 2, h / 2, dz)])
    put(P @ M[:3, :3].T + M[:3, 3], np.tile(M[:3, 2], (4, 1)), [(0, 1, 2), (0, 2, 3)], mat)
def number_plate(m, lod, word='7KVX 318'):
    """US-size plate in the frame's xy plane, facing +z. The coarser skins need it further out to stay clear of them."""
    m = m @ Matrix.Translation((0, 0, [0, .012, .05][lod]))
    if lod < 2:
        if lod == 0: K.block((.318, .165, .006), 'piano', m @ Matrix.Translation((0, 0, .003)), 'k', bevel=.004, seg=1); take()
        quad(m, .305, .152, 'plate', .0075)
        if lod == 0: quad(m, .30, .026, 'plate_band', .0085); 
        if lod == 0: PARTS[-1]['P'] += np.array(m)[:3, 1] * .058
        text(word, .066 if lod == 0 else .07, 'ink', m @ Matrix.Translation((0, -.012, .009)), w=.0225, bold=.13) if lod == 0 else quad(m @ Matrix.Translation((0, -.012, 0)), .22, .045, 'zinc', .010)
    else: quad(m, .305, .152, 'plate', .0075)

# ------------------------------------------------------------------ finishing one vehicle
def collect():
    """Joins the parts of each group, sharing equal corners."""
    out = {}
    for g in ('paint', 'rest', 'lamps'):
        ps = [p for p in PARTS if p['group'] == g]
        if not ps: continue
        base = np.cumsum([0] + [len(p['P']) for p in ps[:-1]]); T = np.concatenate([p['T'] + b for p, b in zip(ps, base)])
        P, N, C, F = (np.concatenate([p[k] for p in ps]) for k in 'PNCF')
        key = np.round(np.concatenate([P * 2e4, N * 200, C * 1000, F * 1000], 1)).astype('i8'); _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
        T = inv.ravel()[T]; T = T[(T[:, 0] != T[:, 1]) & (T[:, 1] != T[:, 2]) & (T[:, 2] != T[:, 0])]
        out[g] = dict(P=P[first], N=N[first], T=T, C=C[first], F=F[first])
    return out
def to_blender(parts):
    for name, a in parts.items():
        o = K.raw(a['P'], [], name); me = o.data; me.clear_geometry(); me.from_pydata(a['P'].tolist(), [], a['T'].tolist()); me.update()
        me.shade_smooth(); me.normals_split_custom_set_from_vertices(a['N'].tolist())
        for n, v in (('col', a['C']), ('fin', a['F'])): me.attributes.new(n, 'FLOAT_COLOR', 'POINT').data.foreach_set('color', v.astype('f4').ravel())
        K.GROUPS[name] = [o]
def ground(size=60, name='road'):
    o = K.raw([(-size, 0, -size), (size, 0, -size), (size, 0, size), (-size, 0, size)], [(3, 2, 1, 0)], name); return o
def bake(parts, distance=1.1, samples=48):
    K.reset(); sc = bpy.context.scene; sc.render.threads_mode = 'FIXED'; sc.render.threads = 2
    to_blender(parts); ground(); K.bake_ao(distance, samples)
    for name, a in parts.items():
        me = K.GROUPS[name][0].data; c = np.empty(len(a['P']) * 4, 'f4'); me.attributes['col'].data.foreach_get('color', c); a['C'][:, 3] = c.reshape(-1, 4)[:, 3]
    return parts
EMIT = {1: (.9, .03, .015), 2: (0, 0, 0), 3: (0, 0, 0), 4: (0, 0, 0), 5: (1, .93, .82), 6: (1, .4, .05)}
def look(parts, path, eye, target, fov=45, paint='#8f959c', size=(960, 540), samples=24, brake=False, sky='lowsun', night=False):
    """Preview in Blender with paint colour and lit lamps."""
    K.reset(); sc = bpy.context.scene; sc.render.threads_mode = 'FIXED'; sc.render.threads = 2
    show = {k: {**a, 'C': a['C'].copy()} for k, a in parts.items()}; show['paint']['C'][:, :3] *= K.lin(paint)
    for a in show.values(): a['C'][:, :3] *= (a['C'][:, 3:] * .45 + .55)
    to_blender(show); mt = K.preview_material(); mt.name = 'preview'; nt = mt.node_tree; b = nt.nodes['Principled BSDF']
    for name in show:
        me = K.GROUPS[name][0].data; e = np.zeros((len(me.vertices), 4), 'f4'); e[:, 3] = 1
        if name == 'lamps':
            F = show[name]['F']; ch = np.round(F[:, 3] * 16)
            for k, c in EMIT.items(): c = (1.6, .06, .03) if brake and k == 2 else c; e[ch == k, :3] = np.array(c) * F[ch == k, 1:2]
            F = F.copy(); F[:, 1] = 0; F[:, 2] = 1; me.attributes['fin'].data.foreach_set('color', F.astype('f4').ravel())
        me.attributes.new('emi', 'FLOAT_COLOR', 'POINT').data.foreach_set('color', e.ravel())
    at = nt.nodes.new('ShaderNodeAttribute'); at.attribute_name = 'emi'; nt.links.new(at.outputs['Color'], b.inputs['Emission Color']); b.inputs['Emission Strength'].default_value = 2.2
    road = ground(); rm = bpy.data.materials.new('road'); rm.use_nodes = True; rb = rm.node_tree.nodes['Principled BSDF']; rb.inputs['Base Color'].default_value = (.06, .058, .055, 1); rb.inputs['Roughness'].default_value = .75; road.data.materials.append(rm)
    K.preview(path, eye, target, fov, size, samples, hdr=f'{ROOT}/public/assets/sky_{sky}.hdr', sun=(-.76, .16, -.64))
def triangles(parts): return sum(len(a['T']) for a in parts.values())

def export(path, store):
    blob, views, acc, meshes, nodes = bytearray(), [], [], [], []
    def push(a, kind, target, norm=False, bounds=False):
        while len(blob) % 4: blob.append(0)
        ct = {'f': 5126, 'B': 5121, 'I': 5125}[a.dtype.char]; views.append(dict(buffer=0, byteOffset=len(blob), byteLength=a.nbytes, target=target)); blob.extend(a.tobytes())
        d = dict(bufferView=len(views) - 1, componentType=ct, count=a.size if kind == 'SCALAR' else len(a), type=kind)
        if norm: d['normalized'] = True
        if bounds: d['min'], d['max'] = a.min(0).tolist(), a.max(0).tolist()
        acc.append(d); return len(acc) - 1
    u8 = lambda x: np.round(np.clip(x, 0, 1) * 255).astype('u1')
    for kind, (lods, extras) in store.items():
        for n, parts in enumerate(lods):
            print(f'  {kind} lod{n}: {triangles(parts)} triangles ({", ".join(f"{k} {len(a["T"])}" for k, a in parts.items())})')
            for part, a in parts.items():
                c = a['C'].copy(); c[:, :3] = np.sqrt(np.clip(c[:, :3], 0, 1)); name = f'{kind}_{part}_lod{n}'
                A = {'POSITION': push(a['P'].astype('f4'), 'VEC3', 34962, bounds=True), 'NORMAL': push(a['N'].astype('f4'), 'VEC3', 34962), 'COLOR_0': push(u8(c), 'VEC4', 34962, True), '_FINISH': push(u8(a['F']), 'VEC4', 34962, True)}
                meshes.append(dict(name=name, primitives=[dict(attributes=A, indices=push(a['T'].astype('<u4').ravel(), 'SCALAR', 34963))])); nodes.append(dict(name=name, mesh=len(meshes) - 1, extras=extras))
    while len(blob) % 4: blob.append(0)
    doc = dict(asset=dict(version='2.0', generator='modulo-bikers'), scene=0, scenes=[dict(nodes=list(range(len(nodes))))], nodes=nodes, meshes=meshes, accessors=acc, bufferViews=views, buffers=[dict(byteLength=len(blob))])
    j = json.dumps(doc).encode(); j += b' ' * (-len(j) % 4)
    with open(path, 'wb') as fh: fh.write(struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(j) + 8 + len(blob)) + struct.pack('<II', len(j), 0x4E4F534A) + j + struct.pack('<II', len(blob), 0x004E4942) + blob)
    print(path, len(blob) >> 10, 'KB before compression')

# ------------------------------------------------------------------ cars
def bump(d, w): return np.exp(-(d / w) ** 2)
def ramp(x, a, b): t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)
class Car:
    """Everything a car body shares: arches, glass, seams, lamps. The kinds differ in numbers."""
    def __init__(self, lod, skin, us, vs, axles, r, arch):
        self.lod, self.S, self.axles, self.r, self.arch = lod, skin, axles, r, arch
        self.m = Mesh(skin, us, vs); self.n0 = len(PARTS)
    def arches(self, inside=.58):
        m = self.m
        for z in self.axles:
            f = field(shapely.Point(z, self.r).buffer(self.arch, 16 if self.lod < 2 else 4), 'zy', over('x', .5))
            if self.lod < 2: m.refine(f, .02, [.06, .15][self.lod], 2)
            m.mark(f, 'arch')
            if self.lod == 0:
                for d in (.02, .05): m.cut(field(shapely.Point(z, self.r).buffer(self.arch + d, 16), 'zy', over('x', .6)))
        m.wall('arch', 'void', lambda P, N: np.stack([np.minimum(inside - P[:, 0], 0), 0 * P[:, 0], 0 * P[:, 0]], 1)); m.drop('arch')
        for z in self.axles: n = len(PARTS); disc(self.arch + .02, 0, 'void', [16, 12, 6][self.lod]); place(n, at=(inside, self.r, z))
    def glass(self, f, seal=.012, name='glass', h=.09, only=('body',)):
        """A pane with its black edge."""
        m = self.m
        if self.lod == 0: m.refine(f, .015, h, 2)
        if seal and self.lod < 2: m.mark(f, 'seal', only); m.mark(grow(f, -seal), name, ('seal',))
        else: m.mark(f, name, only)
    def lamp(self, shape, z, d, pieces, h=(.05, .09, .3), lens='lens', limits=(), only=('body', 'gap', 'trim', 'seal')):
        """Lamp housing cut into a corner of the body. `pieces` = [(shape, material)] are laid on top of each other."""
        m, l = self.m, self.lod; f = wrap(shape, z, d, *limits)
        if l == 2: lens = 'tail_dim' if d > 0 else 'head_dim'; pieces = [p for p in pieces if p[1] in ('brake', 'turn')] # far away the whole lamp glows
        mine = [lens]
        m.refine(f, [.10, .12, .16][l], [.12, .2, .4][l], 2); m.refine(f, .01, h[l], 3)
        if l == 0: m.mark(grow(f, .004), 'gap', only)
        m.mark(f, lens, only)
        for s, mat in pieces: m.mark(wrap(s, z, d, *limits), mat, mine); mine.append(mat)
    def relief(self, f, w=.018, h=.09):
        """Lays mesh lines along both sides of an embossed edge, so the light breaks cleanly there."""
        if self.lod: return
        self.m.refine(f, w, h, 2); self.m.cut(grow(f, w)); self.m.cut(grow(f, -w))
    def finish(self, sunk={}, floor=True):
        """Turns the regions into geometry, closes the underside and adds the other half."""
        m = self.m; m.simplify(*[(.0008, 1.6, .34), (.004, 8, .9), (.013, 20, 2.2)][self.lod])
        for n in list(m.names):
            if n in ('arch', 'hole'): continue
            mat = n.split(':')[0]
            if n in sunk and self.lod < 2: d, wall = sunk[n]; m.region(n, mat, lambda P, N: N * -d, wall)
            else: m.region(n, mat)
        if floor:
            e = m.edges()[0]; e = e[(m.q[e] [:, :, 1] == 0).all(1)]; a, b = m.S(m.q[e[:, 0]]), m.S(m.q[e[:, 1]]); k = len(e); i = np.arange(k)
            put(np.concatenate([a, b, b * [0, 1, 1], a * [0, 1, 1]]), np.tile([0, -1., 0], (4 * k, 1)), np.concatenate([np.stack([i, i + k, i + 2 * k], 1), np.stack([i, i + 2 * k, i + 3 * k], 1)]), 'void')
def spread(a, b, n): return list(np.linspace(a, b, n))
def rows(J, lod, marks=()):
    v = spread(0, J - 1, [2 * J + 1, J, 9][lod]); return np.unique(np.round(v + list(marks), 4))
def mirror_pod(at, size, lod, mat='body', group='k'):
    """Door mirror: housing, glass and foot."""
    x, y, z = at; w, h, d = size
    if lod == 2: K.block((w, h, d), 'trim', Matrix.Translation(at), group, bevel=0.0001, seg=1); take(); return
    K.block((w, h, d), mat, K.frame(at, (0, 0, -1), (1, 0, 0)), group, bevel=[.034, .02][lod], seg=[3, 1][lod], taper=(.72, .62)); take()
    quad(K.frame((x, y, z + d / 2 + .001), (0, 0, 1)), w - .035, h - .035, 'mirror')
    K.block((.12, .03, .05), 'trim', K.frame((x - w / 2 - .02, y - h / 2 + .01, z), (0, 0, 1)), group, bevel=.008, seg=1); take()
def handle(S, z, y, lod, w=.2, mat='body'):
    if lod: return
    p, n = S.find('zy', np.array([z, y]), lambda P, q: P[:, 0] > .5)
    K.block((w, .028, .03), mat, K.frame(p + n * .012, n, (0, 0, 1)), 'k', bevel=.009, seg=2, taper=(.94, .8)); take()

def fin(at, h=.062, l=.17, w=.045, mat='body'):
    """Roof aerial."""
    P = []
    for k in np.linspace(0, 1, 9):
        z0, z1 = -l * .62 * (1 - k) ** .8 + l * .30 * k, l * .38
        P += [(math.cos(b) * w / 2 * (1 - .8 * k), h * k ** .9, (z0 + z1) / 2 + (z1 - z0) / 2 * math.sin(b)) for b in np.linspace(0, 2 * math.pi, 12, endpoint=False)]
    f = [[i * 12 + j, i * 12 + (j + 1) % 12, i * 12 + 12 + (j + 1) % 12, i * 12 + 12 + j] for i in range(8) for j in range(12)] + [list(range(96, 108))]
    o = K.fix_normals(K.raw(P, f)); o.matrix_world = Matrix.Translation(at); bpy.context.view_layer.update(); K.add(o, mat, 'k', 50); take()

def sedan(lod):
    axles, r, arch = (-1.42, 1.40), .342, .382
    y = lambda *a: a
    loops = [
        loop(-2.02, 2.05, .74, .17, .45, 2.8, .4, 3),
        loop(-2.22, 2.22, .885, y(.175, .175, .18, .18, .18, .21, .225), .56, 2.7, .42, 3.4),
        loop(-2.31, 2.325, .908, y(.24, .24, .22, .21, .22, .28, .30), .60, 2.6, .44, 3.4),
        loop(-2.35, 2.35, .916, y(.40, .40, .37, .37, .37, .43, .45), .62, 2.6, .44, 3.4),
        loop(-2.36, 2.345, .92, y(.54, .54, .53, .54, .56, .57, .58), .63, 2.6, .43, 3.4),
        loop(-2.345, 2.315, .922, y(.65, .66, .67, .69, .71, .70, .70), .64, 2.6, .43, 3.4),
        loop(-2.30, 2.295, .920, y(.735, .75, .79, .81, .835, .825, .82), .65, 2.6, .43, 3.4),
        loop(-2.26, 2.300, .910, y(.775, .79, .845, .872, .905, .915, .92), .65, 2.6, .43, 3.4),
        loop(-2.21, 2.310, .892, y(.80, .82, .875, .902, .940, .965, .975), .65, 2.6, .43, 3.4),
        loop(-2.10, 2.300, .872, y(.835, .85, .892, .918, .960, .995, 1.01), .62, 2.6, .43, 3.2),
        loop(-1.75, 2.20, .835, y(.89, .895, .908, .932, .975, 1.012, 1.028), .55, 2.6, .43, 3.),
        loop(-1.24, 1.88, .80, y(.965, .955, .938, .948, .99, 1.03, 1.045), .30, 2.5, .36, 2.8, .05, .12),
        loop(-1.16, 1.80, .785, y(.995, .985, .965, .973, 1.015, 1.055, 1.065), .27, 2.5, .34, 2.8, .05, .12),
        loop(-.80, 1.48, .737, y(1.165, 1.16, 1.145, 1.15, 1.175, 1.20, 1.21), .28, 2.5, .33, 2.8, .05, .12),
        loop(-.46, 1.18, .672, y(1.33, 1.325, 1.315, 1.32, 1.32, 1.335, 1.34), .28, 2.5, .33, 2.8, .05, .12),
        loop(-.27, 1.02, .62, y(1.412, 1.407, 1.40, 1.405, 1.395, 1.397, 1.402), .28, 2.5, .33, 2.8, .05, .12),
        loop(-.10, .86, .54, y(1.448, 1.445, 1.438, 1.443, 1.430, 1.429, 1.434), .28, 2.5, .33, 2.8, .05, .12),
        loop(.10, .66, .30, y(1.464, 1.464, 1.46, 1.46, 1.448, 1.446, 1.449), .2, 2.5, .2, 2.8),
        loop(.30, .52, 0, y(1.467, 1.467, 1.464, 1.462, 1.454, 1.452, 1.454), .1, 2.5, .1, 2.8),
    ]
    def detail(P, q):
        P = P.copy(); x, yy, z = P.T; side = ramp(x, .62, .80)
        for a in axles: d = np.hypot(z - a, yy - r); P[:, 0] += side * (.012 * bump(d - arch - .010, .022) + .010 * bump(d - arch, .16)) * ramp(yy, .2, .4)
        # Shoulder crease from the front arch to the lamps, and a hollow above the sill.
        c = .775 + .055 * (z + 1.1) / 3.2; k = side * ramp(z, -1.5, -.7) * (yy < 1)
        P[:, 0] += k * .012 * np.where(yy > c, bump(yy - c, .055), bump(yy - c, .034))
        c2 = .40 + .07 * (z + .9) / 2; P[:, 0] -= side * ramp(z, -1.05, -.7) * (1 - ramp(z, .85, 1.15)) * .016 * bump(yy - c2, .075)
        # Lid edge that kicks up slightly, plate recess, bonnet creases.
        back = ramp(z, 2.0, 2.2)
        P[:, 1] += .010 * bump(z - 2.285, .05) * (1 - ramp(x, .55, .8)) * (yy > .9)
        lip = ramp(yy, .612, .588) * ramp(yy, .2, .45); P[:, 2] += lip * .016 * ramp(z, 2.0, 2.28); P[:, 0] += lip * .010 * side * ramp(z, 1.75, 2.0) # bumper stands proud of the lid
        dip = back * ramp(-np.maximum(np.abs(x) - .205, np.abs(yy - .70) - .10), -.014, .010); P[:, 2] += dip * (2.272 + .10 * (.70 - yy) - P[:, 2])
        top = (z < -1.2) * (yy > .7); P[:, 1] += top * .008 * bump(x - .42 - .1 * (z + 2) , .06)
        return P
    S = Skin(loops, detail); J = len(loops)
    us = [spread(0, 1, 15)[:-1] + spread(1, 2, 23)[:-1] + spread(2, 3, 16), spread(0, 1, 7)[:-1] + spread(1, 2, 9)[:-1] + spread(2, 3, 7), [0, .45, 1, 1.35, 1.7, 2, 2.5, 3]][lod]
    c = Car(lod, S, us, rows(J, lod), axles, r, arch); m = c.m
    c.arches(); c.relief(field(K.rect(0, .70, .41, .20), 'xy', over('z', 1.9)), .012, .07)
    # Glass.
    dlo = outline([(-.93, .985), (-.30, 1.335), (.0, 1.372), (.45, 1.375), (.86, 1.335), (1.16, 1.20), (1.40, 1.045), (1.30, 1.025), (.3, .997)], .02)
    side = over('x', .4)
    dl = field(dlo, 'zy', side)
    c.glass(dl, .013, 'trim:pillar')
    for a, b, k in ((-.98, .235, .012), (.335, 1.06, .012), (1.09, 1.6, .012)):
        pane = dlo.buffer(-.013).intersection(Polygon([(a, .8), (b + .02, .8), (b - .03, 1.5), (a - .05, 1.5)]))
        if pane.is_empty: continue
        if lod == 2 and a > 1: continue
        m.mark(field(pane, 'zy', side), 'glass', ('trim:pillar',))
    ws = outline([(-.8, 1.0), (.725, 1.0), (.70, 1.02), (.535, 1.375), (.45, 1.39), (0, 1.405), (-.8, 1.405)], 0); wf = field(ws, 'xy', under('z', .2)); c.glass(wf, .03)
    rg = outline([(-.8, 1.075), (.60, 1.068), (.635, 1.085), (.50, 1.335), (.42, 1.352), (0, 1.36), (-.8, 1.36)], 0); rf = field(rg, 'xy', over('z', .7)); c.glass(rf, .028)
    # Lamps: a slim housing that wraps from the lid into the flank.
    tl = outline([(.36, .800), (.38, .885), (.70, .915), (1.14, .925), (1.17, .895), (1.02, .815), (.72, .775)], .012)
    inner = tl.buffer(-.010)
    band = lambda s, x0, x1: s.intersection(shapely.box(x0, 0, x1, 2))
    zr = 2.27
    if lod == 0: pieces = [(inner, 'tail'), (tl.buffer(-.026), 'lens_smoke:in'), (band(tl.buffer(-.034), .40, .74), 'brake'), (band(tl.buffer(-.034), .752, 1.2), 'turn')]
    else: pieces = [(band(inner, .3, .56), 'tail'), (band(inner, .56, .80), 'brake'), (band(inner, .80, 1.3), 'turn')]
    c.lamp(tl, zr, 1, pieces, lens='lens_smoke', limits=(over('z', 1.5),))
    hl = outline([(.46, .640), (.43, .700), (.80, .755), (1.12, .800), (1.22, .800), (1.05, .720), (.78, .650)], .012)
    hi = hl.buffer(-.012)
    c.lamp(hl, -2.12, -1, [(hi, 'head'), (shapely.affinity.translate(hl.buffer(-.004), .004, -.022), 'lens_dark:in'), (outline([(.56, .652), (.565, .690), (.66, .700), (.66, .652)], .008), 'head:low'), (outline([(.72, .660), (.72, .708), (.82, .720), (.82, .668)], .008), 'head:high'), (band(hl.buffer(-.02), .98, 1.3), 'turn_front')] if lod == 0 else [(band(hi, .4, .95), 'head'), (band(hi, .95, 1.3), 'turn_front')], lens='lens_dark', limits=(under('z', -1.5),))
    # Mouth, lower trim.
    mouth = outline([(-.6, .27), (.54, .27), (.64, .33), (.56, .47), (-.6, .47)], .02); g = field(mouth, 'xy', under('z', -1.9)); m.refine(g, .01, [.06, .2, 9][lod], 1); m.mark(g, 'void', ('body',))
    slot = outline([(-.6, .565), (.36, .565), (.40, .60), (.36, .635), (-.6, .635)], .01); m.mark(field(slot, 'xy', under('z', -1.9)), 'trim', ('body',))
    diff = outline([(-.9, .1), (.62, .1), (.72, .33), (.60, .375), (-.9, .375)], .03); m.mark(field(diff, 'xy', over('z', 1.95)), 'trim', ('body',))
    if lod < 2: m.mark(lambda P, q: np.maximum(P[:, 1] - .212, .6 - P[:, 0]), 'trim', ('body',))
    if lod == 0:
        rl = field(outline([(.60, .405), (.60, .428), (.79, .448), (.80, .425)], .004), 'xy', over('z', 1.9)); m.cut(lambda P, q: np.where(P[:, 2] > 1.8, P[:, 1] - .427 - .1 * (P[:, 0] - .7), 1.)); m.mark(rl, 'reflector', ('body',))
        crease = lambda P, q: np.where((P[:, 0] > .5) & (P[:, 1] < 1.05), P[:, 1] - .775 - .055 * (P[:, 2] + 1.1) / 3.2, 1.); m.cut(crease); m.cut(grow(crease, -.045))
        for k in (.612, .588): m.cut(lambda P, q: np.where(P[:, 2] > 1.8, P[:, 1] - k, 1.))
        for k in (.315, .355, .395, .435): m.line(lambda P, q: np.where(P[:, 2] < -1.9, P[:, 1] - k, 1.), .005, 'trim:slat', ('void',))
        # Seen through the car: the bright windscreen behind dark seats.
        seats = shapely.union_all([K.rect(x, 1.10, .27, .30, .06) for x in (-.37, .37)] + [K.rect(0, 1.33, .22, .05, .02)])
        thru = field(outline([(-.8, 1.13), (.545, 1.13), (.455, 1.325), (-.8, 1.325)], .01).difference(seats), 'xy', over('z', .7)); m.mark(thru, 'glass_thru', ('glass',))
        # Shut lines.
        lid = outline([(-.8, .605), (.55, .605), (.585, .66), (.615, .80), (.645, 1.2), (-.8, 1.2)], .02)
        m.line(field(lid, 'xy', over('z', 1.80)), only=('body', 'lens_smoke', 'tail', 'lens_smoke:in', 'brake'))
        fr = outline([(-.88, 0), (-.93, .45), (-.97, .75), (-.965, .975), (-.30, 1.362), (0, 1.392), (.265, 1.395), (.29, 1.0), (.29, 0)], .05)
        re = outline([(.29, 0), (.29, 1.0), (.265, 1.395), (.45, 1.395), (.88, 1.352), (1.18, 1.215), (1.32, 1.05), (1.30, .90), (1.10, .76), (.985, .55), (.95, .30), (.94, 0)], .05)
        m.line(field(fr, 'zy', side), only=('body',)); m.line(field(re, 'zy', side), only=('body',))
        bon = outline([(-.9, -1.03), (.745, -.99), (.735, -1.5), (.70, -1.9), (.58, -2.12), (.40, -2.19), (-.9, -2.235)], .02); m.line(field(bon, 'xz', over('y', .72)), only=('body', 'trim'))
        rb = outline([(1.5, .0), (1.62, .640), (2.0, .690), (2.10, .80), (2.20, .82), (2.6, .82), (2.6, 0)], .035); m.line(field(rb, 'zy', over('x', .60)), only=('body',))
        fb = outline([(-1.5, .0), (-1.62, .640), (-1.80, .70), (-2.0, .70), (-2.6, .70), (-2.6, 0)], .01); m.line(field(fb, 'zy', over('x', .60)), only=('body',))
        cowl = field(outline([(-.9, -1.02), (.74, -.98), (.75, -.8), (-.9, -.8)], 0), 'xz', over('y', .9), under('y', .998)); m.mark(cowl, 'trim', ('body',))
    c.finish({'void': (.05, 'trim'), 'glass': (.003, None), 'glass_thru': (.003, None)} if lod == 0 else {})
    # Loose parts of the right side.
    mirror_pod((.955, 1.005, -.70), (.21, .135, .11), lod)
    for z in (.12, .98): handle(S, z, .865 + .02 * (z > .5), lod)
    n = len(PARTS); wheels(.905, axles, r, .23, .245, lod); mirror_from(c.n0)
    # Middle.
    p, nn = S.find('xy', np.array([0., .70]), lambda P, q: P[:, 2] > 1)
    number_plate(K.frame(p + nn * .002, nn), lod)
    if lod == 0:
        fin((0, S.find('xz', np.array([0., .70]), lambda P, q: P[:, 1] > 1.3)[0][1] - .004, .70))
        for d in (-1, 1): K.lathe([(.034, -.10), (.040, 0), (.036, .004), (.032, 0), (.030, -.10)], 'chrome', Matrix.Translation((d * .56, .268, 2.315)), 'k', 20); take(); n = len(PARTS); disc(.031, 0, 'void', 12); place(n, [[0, 0, -1], [0, 1, 0], [1, 0, 0]], (d * .56, .268, 2.26))
    return axles, r

def suv(lod):
    axles, r, arch = (-1.45, 1.44), .372, .418
    y = lambda *a: a
    loops = [
        loop(-2.02, 2.05, .78, .22, .45, 2.8, .4, 3),
        loop(-2.26, 2.26, .925, y(.24, .235, .225, .225, .225, .27, .29), .54, 2.8, .36, 3.6),
        loop(-2.36, 2.375, .958, y(.32, .31, .27, .26, .27, .35, .37), .58, 2.8, .38, 3.6),
        loop(-2.40, 2.40, .966, y(.49, .48, .43, .43, .43, .50, .52), .58, 2.8, .38, 3.6),
        loop(-2.405, 2.395, .97, y(.66, .66, .63, .63, .64, .66, .67), .58, 2.8, .38, 3.6),
        loop(-2.39, 2.365, .972, y(.80, .80, .80, .81, .83, .82, .81), .58, 2.8, .38, 3.6),
        loop(-2.36, 2.355, .970, y(.90, .905, .92, .93, .95, .95, .94), .58, 2.8, .38, 3.6),
        loop(-2.32, 2.345, .958, y(.955, .965, .985, 1.00, 1.025, 1.04, 1.035), .58, 2.8, .37, 3.6),
        loop(-2.24, 2.33, .938, y(.995, 1.005, 1.02, 1.04, 1.065, 1.085, 1.085), .56, 2.8, .36, 3.6),
        loop(-1.85, 2.30, .895, y(1.045, 1.05, 1.055, 1.07, 1.095, 1.12, 1.125), .5, 2.7, .34, 3.6),
        loop(-1.30, 2.27, .865, y(1.115, 1.11, 1.085, 1.095, 1.12, 1.15, 1.16), .32, 2.6, .32, 3.6, .05, .07),
        loop(-1.22, 2.25, .853, y(1.145, 1.14, 1.115, 1.12, 1.145, 1.18, 1.19), .30, 2.6, .32, 3.6, .05, .07),
        loop(-.92, 2.17, .815, y(1.32, 1.315, 1.30, 1.305, 1.32, 1.34, 1.35), .30, 2.6, .31, 3.6, .05, .07),
        loop(-.60, 2.08, .765, y(1.51, 1.505, 1.495, 1.50, 1.50, 1.51, 1.52), .30, 2.6, .30, 3.6, .05, .07),
        loop(-.43, 2.05, .728, y(1.615, 1.61, 1.60, 1.605, 1.60, 1.60, 1.605), .30, 2.6, .30, 3.6, .05, .07),
        loop(-.33, 2.16, .69, y(1.655, 1.65, 1.64, 1.648, 1.637, 1.628, 1.628), .30, 2.6, .34, 3.4, .05, .07),
        loop(-.24, 2.22, .655, y(1.684, 1.68, 1.672, 1.68, 1.667, 1.660, 1.660), .30, 2.6, .36, 3.4, .05, .07),
        loop(-.16, 2.10, .60, y(1.695, 1.69, 1.683, 1.692, 1.679, 1.674, 1.675), .30, 2.6, .36, 3.4, .05, .07),
        loop(-.02, 1.75, .42, y(1.712, 1.710, 1.705, 1.715, 1.700, 1.692, 1.690), .25, 2.5, .25, 3),
        loop(.30, 1.10, 0, y(1.722, 1.722, 1.722, 1.725, 1.718, 1.715, 1.714), .1, 2.5, .1, 2.8),
    ]
    def detail(P, q):
        P = P.copy(); x, yy, z = P.T; side = ramp(x, .66, .84)
        for a in axles: d = np.hypot(z - a, yy - r); P[:, 0] += side * (.016 * ramp(d, arch + .062, arch + .050) + .010 * bump(d - arch, .2)) * ramp(yy, .24, .4)
        c = .93 + .05 * (z + 1.1) / 3.2; k = side * ramp(z, -1.5, -.9) * (yy < 1.2)
        P[:, 0] += k * .011 * np.where(yy > c, bump(yy - c, .055), bump(yy - c, .036))
        P[:, 0] -= side * ramp(z, -.98, -.7) * (1 - ramp(z, .80, 1.05)) * .020 * bump(yy - .47 - .05 * z, .085)
        lip = ramp(yy, .665, .64) * ramp(yy, .28, .5); P[:, 2] += lip * .022 * ramp(z, 2.0, 2.3); P[:, 0] += lip * .012 * side * ramp(z, 1.8, 2.05)
        dip = ramp(z, 2.05, 2.25) * ramp(-np.maximum(np.abs(x) - .25, np.abs(yy - .80) - .10), -.014, .010); P[:, 2] += dip * (2.328 + .06 * (.80 - yy) - P[:, 2])
        P[:, 1] += (z < -1.3) * (yy > .95) * .012 * bump(x - .50 - .1 * (z + 2), .06)
        return P
    S = Skin(loops, detail); J = len(loops)
    us = [spread(0, 1, 15)[:-1] + spread(1, 2, 23)[:-1] + spread(2, 3, 16), spread(0, 1, 7)[:-1] + spread(1, 2, 9)[:-1] + spread(2, 3, 7), [0, .45, 1, 1.35, 1.7, 2, 2.5, 3]][lod]
    c = Car(lod, S, us, rows(J, lod), axles, r, arch); m = c.m; side = over('x', .5)
    c.arches(.62); c.relief(field(K.rect(0, .80, .50, .20), 'xy', over('z', 1.9)), .012, .07)
    dlo = outline([(-1.02, 1.145), (-.46, 1.50), (-.30, 1.555), (.4, 1.572), (1.2, 1.555), (1.72, 1.515), (1.94, 1.27), (1.90, 1.20), (.5, 1.155)], .025)
    c.glass(field(dlo, 'zy', side), .014, 'trim:pillar')
    for a, b in ((-1.1, .24), (.35, 1.22), (1.31, 2.1)):
        pane = dlo.buffer(-.014).intersection(Polygon([(a, .8), (b + .02, .8), (b - .03, 1.7), (a - .05, 1.7)])); m.mark(field(pane, 'zy', side), 'glass', ('trim:pillar', 'seal'))
    ws = outline([(-.8, 1.155), (.79, 1.15), (.765, 1.18), (.625, 1.56), (.54, 1.585), (0, 1.60), (-.8, 1.60)], 0); c.glass(field(ws, 'xy', under('z', .2)), .035)
    rg = outline([(-.8, 1.15), (.66, 1.15), (.70, 1.18), (.62, 1.52), (.56, 1.55), (0, 1.56), (-.8, 1.56)], .01); c.glass(field(rg, 'xy', over('z', 1.6)), .03)
    band = lambda s, x0, x1: s.intersection(shapely.box(x0, 0, x1, 2))
    tl = outline([(.42, .965), (.45, 1.035), (.72, 1.055), (1.12, 1.085), (1.23, 1.075), (1.12, .96), (.95, .90), (.90, .80), (.76, .80), (.74, .955)], .012); zr = 2.33
    inner = tl.buffer(-.011)
    if lod == 0: pieces = [(inner, 'tail'), (tl.buffer(-.028), 'lens_smoke:in'), (band(tl.buffer(-.036), .4, .70), 'tail:low'), (band(tl.buffer(-.036), .775, 1.3).intersection(shapely.box(0, .955, 2, 2)), 'brake'), (band(tl.buffer(-.036), .7, 1.3).intersection(shapely.box(0, 0, 2, .945)), 'turn')]
    else: pieces = [(inner, 'tail'), (band(inner, .74, 1.3), 'brake'), (inner.intersection(shapely.box(0, 0, 2, .945)), 'turn')]
    c.lamp(tl, zr, 1, pieces, lens='lens_smoke', limits=(over('z', 1.6),))
    hl = outline([(.48, .82), (.45, .905), (.80, .935), (1.10, .965), (1.20, .955), (1.08, .88), (.80, .83)], .014); hi = hl.buffer(-.012)
    c.lamp(hl, -2.18, -1, [(hi, 'head'), (shapely.affinity.translate(hl.buffer(-.004), .004, -.024), 'lens_dark:in'), (outline([(.56, .835), (.565, .875), (.67, .880), (.67, .835)], .008), 'head:low'), (outline([(.73, .84), (.73, .882), (.84, .890), (.84, .845)], .008), 'head:high'), (band(hl.buffer(-.02), .96, 1.3), 'turn_front')] if lod == 0 else [(band(hi, .4, .93), 'head'), (band(hi, .93, 1.3), 'turn_front')], lens='lens_dark', limits=(under('z', -1.5),))
    grille = field(outline([(-.6, .62), (.34, .62), (.40, .70), (.42, .90), (-.6, .90)], .02), 'xy', under('z', -1.9)); m.refine(grille, .01, [.07, .2, 9][lod], 1); m.mark(grille, 'void', ('body',))
    mouth = field(outline([(-.6, .36), (.50, .36), (.60, .42), (.52, .53), (-.6, .53)], .02), 'xy', under('z', -1.9)); m.mark(mouth, 'void:low', ('body',))
    # Dark cladding: arches, sills and the lower part of both bumpers.
    def clad(P, q):
        x, yy, z = P.T; low = np.interp(z, [-2.4, -1.9, -1.2, 1.2, 1.9, 2.4], [.34, .36, .335, .345, .45, .50]); d = np.min([np.hypot(z - a, yy - r) for a in axles], 0)
        return np.where(x > .6, np.minimum(yy - low, d - arch - .055), yy - low)
    if lod < 2: m.refine(clad, .01, [.09, .25][lod], 1)
    m.mark(clad, 'trim', ('body',))
    if lod == 0:
        rl = field(outline([(.62, .455), (.62, .482), (.86, .488), (.86, .461)], .004), 'xy', over('z', 1.9)); m.cut(lambda P, q: np.where(P[:, 2] > 1.8, P[:, 1] - .471 - .025 * (P[:, 0] - .74), 1.)); m.mark(rl, 'reflector', ('body', 'trim'))
        crease = lambda P, q: np.where((P[:, 0] > .5) & (P[:, 1] < 1.15), P[:, 1] - .93 - .05 * (P[:, 2] + 1.1) / 3.2, 1.); m.cut(crease); m.cut(grow(crease, -.045))
        for k in (.665, .64): m.cut(lambda P, q: np.where(P[:, 2] > 1.85, P[:, 1] - k, 1.))
        for k in (.655, .695, .735, .775, .815, .855, .40, .45, .49): m.line(lambda P, q: np.where(P[:, 2] < -1.9, P[:, 1] - k, 1.), .006, 'trim:slat', ('void', 'void:low'))
        seats = shapely.union_all([K.rect(x, 1.24, .27, .30, .06) for x in (-.40, .40)] + [K.rect(0, 1.52, .22, .05, .02)])
        thru = field(outline([(-.8, 1.24), (.58, 1.24), (.52, 1.505), (-.8, 1.505)], .01).difference(seats), 'xy', over('z', .7)); m.mark(thru, 'glass_thru', ('glass',))
        gate = outline([(-.9, .655), (.70, .655), (.735, .75), (.745, 1.05), (.755, 1.12), (.70, 1.60), (.6, 1.632), (-.9, 1.64)], .03)
        m.line(field(gate, 'xy', over('z', 1.7)), only=('body', 'lens_smoke', 'tail', 'lens_smoke:in'))
        fr = outline([(-.96, 0), (-.99, .5), (-1.03, .85), (-1.04, 1.13), (-.46, 1.525), (-.25, 1.585), (.265, 1.592), (.295, 1.15), (.295, 0)], .05)
        re = outline([(.295, 0), (.295, 1.15), (.265, 1.592), (.7, 1.59), (1.18, 1.575), (1.27, 1.45), (1.33, 1.17), (1.32, 1.02), (1.10, .84), (.97, .62), (.93, .30), (.92, 0)], .05)
        m.line(field(fr, 'zy', side), only=('body', 'trim')); m.line(field(re, 'zy', side), only=('body', 'trim'))
        bon = outline([(-.9, -1.09), (.80, -1.05), (.80, -1.5), (.76, -2.0), (.62, -2.22), (.40, -2.30), (-.9, -2.33)], .02); m.line(field(bon, 'xz', over('y', .92)), only=('body', 'trim'))
        for z, top in ((1, ((1.4, 0), (1.62, .70), (2.05, .75), (2.15, .80), (2.24, .80), (2.24, .655), (2.6, .655), (2.6, 0))), (-1, ((-1.4, 0), (-1.62, .72), (-1.85, .80), (-2.1, .82), (-2.6, .82), (-2.6, 0)))): m.line(field(outline(top, .03), 'zy', over('x', .62)), only=('body',))
        m.mark(field(outline([(-.9, -1.08), (.79, -1.04), (.8, -.9), (-.9, -.9)], 0), 'xz', over('y', 1.05), under('y', 1.153)), 'trim', ('body',))
        fuel = outline([(1.50, .985), (1.50, 1.125), (1.66, 1.125), (1.66, .985)], .03)
    c.finish({'void': (.05, 'trim'), 'void:low': (.05, 'trim'), 'glass': (.003, None), 'glass_thru': (.003, None)} if lod == 0 else {})
    mirror_pod((1.02, 1.17, -.78), (.21, .165, .12), lod)
    for z in (.12, 1.12): handle(S, z, .99 + .02 * (z > .5), lod)
    if lod < 2: # roof rail
        t = [S.find('zy', np.array([z, 1.655]), lambda P, q: P[:, 0] > .3)[0] for z in (-.05, .35, .8, 1.25, 1.68)]; a = np.array(t); up = np.array([-.01, .040, 0]); a[1:-1] += up; a[[0, -1]] += up * .1
        K.tube(a, .013, 'trim', 'k', seg=[7, 4][lod], smooth=[5, 2][lod], round_end=False); take()
    wheels(.952, axles, r, .24, .262, lod, spokes=5, style='solid'); mirror_from(c.n0)
    p, nn = S.find('xy', np.array([0., .80]), lambda P, q: P[:, 2] > 1); number_plate(K.frame(p + nn * .002, nn), lod, '4TRM 962')
    if lod == 0:
        p, nn = S.find('xy', np.array([0., 1.575]), lambda P, q: P[:, 2] > 1); quad(K.frame(p + nn * .004, nn), .28, .013, 'brake')
        fin((0, S.find('xz', np.array([0., 1.35]), lambda P, q: P[:, 1] > 1.3)[0][1] - .004, 1.35))
        a, an = S.find('xy', np.array([0., 1.17]), lambda P, q: P[:, 2] > 1); b, bn = S.find('xy', np.array([.30, 1.205]), lambda P, q: P[:, 2] > 1); K.tube([a + an * .02, (a + b) / 2 + an * .024, b + bn * .012], .007, 'trim', 'k', seg=5, smooth=3); K.cyl(a, a + an * .03, .018, 'trim', 'k', seg=10); take()
        for d in (-1, 1): K.lathe([(.036, -.10), (.042, 0), (.038, .004), (.034, 0), (.032, -.10)], 'chrome', Matrix.Translation((d * .55, .315, 2.335)), 'k', 20); take(); n = len(PARTS); disc(.033, 0, 'void', 12); place(n, [[0, 0, -1], [0, 1, 0], [1, 0, 0]], (d * .55, .315, 2.28))
    return axles, r

def van(lod):
    axles, r, arch = (-2.0, 1.74), .352, .405
    y = lambda *a: a
    loops = [
        loop(-2.55, 2.62, .84, .22, .5, 3, .2, 3.4),
        loop(-2.80, 2.86, .975, y(.25, .245, .235, .23, .23, .28, .29), .52, 2.8, .17, 3.4, .06, .02),
        loop(-2.90, 2.925, 1.003, y(.34, .33, .28, .28, .28, .37, .38), .54, 2.8, .17, 3.4, .06, .02),
        loop(-2.945, 2.945, 1.012, y(.52, .52, .46, .46, .46, .53, .54), .55, 2.8, .17, 3.4, .06, .02),
        loop(-2.95, 2.935, 1.015, y(.74, .74, .70, .70, .70, .72, .72), .55, 2.8, .16, 3.4, .06, .02),
        loop(-2.925, 2.915, 1.015, y(.93, .93, .95, .95, .95, .95, .95), .55, 2.8, .16, 3.4, .06, .02),
        loop(-2.88, 2.91, 1.012, y(1.05, 1.06, 1.12, 1.13, 1.15, 1.15, 1.15), .55, 2.8, .16, 3.4, .06, .02),
        loop(-2.78, 2.905, 1.00, y(1.13, 1.15, 1.23, 1.25, 1.30, 1.30, 1.30), .55, 2.8, .16, 3.4, .07, .02),
        loop(-2.56, 2.90, .988, y(1.20, 1.22, 1.30, 1.33, 1.42, 1.42, 1.42), .50, 2.8, .16, 3.4, .08, .02),
        loop(-2.30, 2.895, .978, y(1.275, 1.285, 1.36, 1.42, 1.55, 1.55, 1.55), .42, 2.7, .16, 3.4, .09, .02),
        loop(-2.18, 2.89, .968, y(1.375, 1.38, 1.44, 1.53, 1.68, 1.68, 1.68), .38, 2.7, .16, 3.4, .09, .02),
        loop(-1.93, 2.88, .950, y(1.65, 1.655, 1.68, 1.78, 1.90, 1.90, 1.90), .36, 2.7, .16, 3.4, .09, .02),
        loop(-1.68, 2.87, .925, y(1.93, 1.93, 1.94, 2.04, 2.12, 2.12, 2.12), .36, 2.7, .16, 3.4, .09, .02),
        loop(-1.48, 2.855, .895, y(2.14, 2.14, 2.14, 2.23, 2.27, 2.27, 2.27), .36, 2.7, .16, 3.4, .09, .02),
        loop(-1.28, 2.84, .855, y(2.30, 2.30, 2.30, 2.36, 2.375, 2.37, 2.37), .36, 2.7, .16, 3.4, .09, .02),
        loop(-.98, 2.80, .79, y(2.42, 2.42, 2.42, 2.45, 2.455, 2.445, 2.44), .36, 2.7, .16, 3.4, .06, .02),
        loop(-.6, 2.55, .58, y(2.475, 2.475, 2.475, 2.49, 2.49, 2.485, 2.48), .3, 2.7, .2, 3),
        loop(.1, 1.8, 0, 2.505, .1, 2.5, .1, 2.8),
    ]
    panels = [K.rect(z, 1.66, 1.12, .76, .10) for z in (.02,)] + [K.rect(1.70, 1.66, 1.62, .76, .10)]
    doors = [outline([(.09, 1.42), (.75, 1.42), (.71, 2.05), (.09, 2.05)], .06), outline([(.09, .66), (.76, .66), (.76, 1.22), (.09, 1.22)], .06)]
    def detail(P, q):
        P = P.copy(); x, yy, z = P.T; side = ramp(x, .70, .88)
        for a in axles: d = np.hypot(z - a, yy - r); P[:, 0] += side * (.014 * bump(d - arch - .012, .026) + .008 * bump(d - arch, .18)) * ramp(yy, .24, .4)
        for s in panels: P[:, 0] -= side * .012 * ramp(-sd(s, z, yy), -.020, .020)
        P[:, 0] += side * .010 * (bump(yy - 1.20, .03) + bump(yy - .62, .03)) * ramp(z, -1.4, -1.2) # swage lines
        back = ramp(z, 2.7, 2.85); step = ramp(yy, .535, .52) * ramp(yy, .26, .36); P[:, 2] += back * step * .055 * (z > 0); P[:, 0] += step * .008 * ramp(z, 2.3, 2.6)
        for s in doors: P[:, 2] -= back * .010 * ramp(-sd(s, x, yy), -.018, .018)
        P[:, 1] += (z > -.9) * (z < 2.7) * (yy > 2.4) * .010 * np.clip(np.sin((z + .9) * 2 * math.pi / .30), 0, 1) ** .5 * ramp(x, .80, .70) if lod == 0 else 0
        return P
    S = Skin(loops, detail); J = len(loops)
    us = [spread(0, 1, 15)[:-1] + spread(1, 2, 30)[:-1] + spread(2, 3, 14), spread(0, 1, 7)[:-1] + spread(1, 2, 11)[:-1] + spread(2, 3, 6), [0, .45, 1, 1.28, 1.5, 1.8, 2, 2.6, 3]][lod]
    c = Car(lod, S, us, rows(J, lod), axles, r, arch); m = c.m; side = over('x', .5)
    c.arches(.66)
    for s in panels: c.relief(field(s, 'zy', side), .020)
    for s in doors: c.relief(field(s, 'xy', over('z', 2)))
    dlo = outline([(-2.02, 1.455), (-1.55, 1.985), (-1.42, 2.045), (-.80, 2.045), (-.78, 1.42), (-1.95, 1.40)], .035)
    c.glass(field(dlo, 'zy', side), .016, 'trim:pillar')
    m.mark(field(dlo.buffer(-.016).intersection(shapely.box(-1.72, 0, 0, 3)), 'zy', side), 'glass', ('trim:pillar',))
    ws = outline([(-.8, 1.40), (.84, 1.40), (.835, 1.45), (.72, 2.06), (.64, 2.10), (0, 2.125), (-.8, 2.125)], 0); c.glass(field(ws, 'xy', under('z', -.9)), .045)
    rg = outline([(.12, 1.45), (.71, 1.45), (.68, 2.01), (.12, 2.01)], .05); c.glass(field(rg, 'xy', over('z', 2)), .02)
    band = lambda s, y0, y1: s.intersection(shapely.box(0, y0, 3, y1))
    tl = outline([(.90, .93), (.895, 1.62), (1.00, 1.62), (1.13, 1.58), (1.13, .97), (1.02, .93)], .015); inner = tl.buffer(-.012); zr = 2.90
    pieces = [(band(inner, 1.40, 1.7), 'turn'), (band(inner, 1.15, 1.385), 'brake'), (band(inner, 1.02, 1.135), 'tail'), (band(inner, .9, 1.005), 'lens_clear')]
    if lod == 2: pieces = pieces[:3]
    c.lamp(tl, zr, 1, pieces, limits=(over('z', 2.4),))
    hl = outline([(.60, .92), (.60, 1.05), (.95, 1.13), (1.32, 1.20), (1.36, 1.17), (1.22, 1.0), (.98, .93)], .02); hi = hl.buffer(-.014)
    c.lamp(hl, -2.70, -1, [(hi, 'lens_clear'), (outline([(.66, .95), (.66, 1.04), (.92, 1.09), (.92, .955)], .02), 'head'), (hi.intersection(shapely.box(1.04, 0, 2, 2)), 'turn_front')], lens='lens_dark', limits=(under('z', -1.9),))
    grille = field(outline([(-.6, .62), (.44, .62), (.50, .70), (.52, .98), (-.6, .98)], .03), 'xy', under('z', -2.5)); m.refine(grille, .01, [.07, .2, 9][lod], 1); m.mark(grille, 'void', ('body',))
    low = lambda P, q: P[:, 1] - np.interp(P[:, 2], [-2.95, -2.5, -2.3, 2.1, 2.3, 2.95], [.55, .55, .30, .30, .53, .53]); m.mark(low, 'trim', ('body',))
    if lod < 2:
        rub = field(outline([(-1.55, .60), (-1.55, .68), (1.28, .68), (1.28, .60)], .02), 'zy', side); m.cut(lambda P, q: np.where(P[:, 0] > .5, P[:, 1] - .64, 1.)); m.mark(rub, 'trim:rub', ('body',))
    if lod == 0:
        for k in (.67, .73, .79, .85, .91): m.line(lambda P, q: np.where(P[:, 2] < -2.4, P[:, 1] - k, 1.), .009, 'trim:slat', ('void',))
        thru = field(outline([(.13, 1.55), (.60, 1.55), (.58, 1.98), (.13, 1.98)], .03).difference(K.rect(.42, 1.50, .28, .5, .07)), 'xy', over('z', .7)); m.mark(thru, 'glass_thru', ('glass',))
        rl = field(outline([(.64, .445), (.64, .475), (.86, .475), (.86, .445)], .004), 'xy', over('z', 1.9)); m.cut(lambda P, q: np.where(P[:, 2] > 2, P[:, 1] - .46, 1.)); m.mark(rl, 'reflector', ('trim',))
        door = outline([(-.8, .545), (.865, .545), (.865, 2.27), (.80, 2.32), (-.8, 2.33)], .03); m.line(field(door, 'xy', over('z', 2.3)), only=('body',)); m.mark(lambda P, q: np.maximum(P[:, 0] - .004, np.maximum(2.5 - P[:, 2], np.abs(P[:, 1] - 1.435) - .89)), 'gap', ('body',))
        fr = outline([(-1.56, 0), (-1.60, .55), (-1.72, .78), (-2.12, 1.05), (-2.13, 1.38), (-1.60, 2.03), (-1.40, 2.10), (-.735, 2.10), (-.70, 1.4), (-.70, 0)], .05); m.line(field(fr, 'zy', side), only=('body', 'trim', 'trim:rub'))
        sl = outline([(-.60, 0), (-.60, 2.16), (.64, 2.16), (.64, 0)], .04); m.line(field(sl, 'zy', side), only=('body', 'trim', 'trim:rub'))
        rail = field(K.rect(1.70, 1.262, 2.0, .022), 'zy', side); m.cut(lambda P, q: np.where(P[:, 0] > .5, P[:, 1] - 1.262, 1.)); m.mark(rail, 'gap', ('body',))
        bon = outline([(-.9, -2.20), (.86, -2.10), (.90, -2.3), (.80, -2.62), (.60, -2.80), (-.9, -2.84)], .03); m.line(field(bon, 'xz', over('y', 1.10)), only=('body', 'trim'))
        for z in (1, -1): m.line(field(outline([(z * 1.5, 0), (z * 1.60, .72), (z * 2.62, .745), (z * 3.2, .745), (z * 3.2, 0)] if z < 0 else [(2.0, 0), (2.13, .535), (3.2, .535), (3.2, 0)], .02), 'zy', over('x', .70)), only=('body',))
        m.mark(field(outline([(-.9, -2.19), (.86, -2.08), (.86, -1.9), (-.9, -1.9)], 0), 'xz', over('y', 1.2), under('y', 1.405)), 'trim', ('body',))
    c.finish({'void': (.05, 'trim'), 'glass': (.003, None), 'glass_thru': (.003, None)} if lod == 0 else {})
    mirror_pod((1.12, 1.52, -1.86), (.20, .34, .11), lod, 'trim')
    handle(S, -.92, 1.28, lod, .17, 'trim'); handle(S, -.44, 1.28, lod, .17, 'trim')
    wheels(1.0, axles, r, .23, .215, lod, spokes=6, style='solid')
    if lod == 0:
        for yy in (.74, 1.75, 2.14): p, nn = S.find('xy', np.array([.885, yy]), lambda P, q: P[:, 2] > 1); K.block((.05, .09, .024), 'body', K.frame(p + nn * .006, nn), 'k', bevel=.006, seg=1); take()
    mirror_from(c.n0)
    p, nn = S.find('xy', np.array([.43, .92]), lambda P, q: P[:, 2] > 1); number_plate(K.frame(np.array(p) * [-1, 1, 1] + np.array(nn) * [-1, 1, 1] * .003, np.array(nn) * [-1, 1, 1]), lod, '9KDL 405')
    if lod == 0:
        K.block((.05, .20, .03), 'trim', Matrix.Translation((.07, 1.10, 2.93)), 'k', bevel=.008, seg=1); take()
        p, nn = S.find('xy', np.array([0., 2.375]), lambda P, q: P[:, 2] > 1); K.block((.34, .035, .03), 'trim', K.frame(p + nn * .008, nn), 'k', bevel=.008, seg=1); take(); quad(K.frame(p + nn * .025, nn), .28, .018, 'brake')
        fin((0, 2.49, -.75), .05, .05, .05, 'trim')
    return axles, r

def panel(o, a, b, na, nb, mat, n=None):
    """Flat panel from corner o along a and b, with enough corners to hold shading."""
    o, a, b = (np.array(v, float) for v in (o, a, b)); i, j = np.meshgrid(np.arange(na + 1), np.arange(nb + 1), indexing='ij'); P = o + (i.ravel() / na)[:, None] * a + (j.ravel() / nb)[:, None] * b
    N = np.cross(a, b) if n is None else np.array(n, float); N /= np.linalg.norm(N); w = nb + 1
    T = [t for x in range(na) for z in range(nb) for t in ((x * w + z, (x + 1) * w + z, (x + 1) * w + z + 1), (x * w + z, (x + 1) * w + z + 1, x * w + z + 1))]; put(P, np.tile(N, (len(P), 1)), T, mat)
def box(x0, x1, y0, y1, z0, z1, mat, bevel=.01, lod=0, cells=.0):
    """Box between two corners. Bevelled up close, plain further away."""
    if lod == 0 and bevel and not cells: K.block((x1 - x0, y1 - y0, z1 - z0), mat, Matrix.Translation(((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2)), 'k', bevel=bevel, seg=1); return take()
    X, Y, Z = x1 - x0, y1 - y0, z1 - z0; k = lambda L: max(1, round(L / cells)) if cells else 1
    for x, nx in ((x0, -1), (x1, 1)): panel((x, y0, z0), (0, Y, 0), (0, 0, Z), k(Y), k(Z), mat, (nx, 0, 0))
    for yy, ny in ((y0, -1), (y1, 1)): panel((x0, yy, z0), (X, 0, 0), (0, 0, Z), k(X), k(Z), mat, (0, ny, 0))
    for z, nz in ((z0, -1), (z1, 1)): panel((x0, y0, z), (X, 0, 0), (0, Y, 0), k(X), k(Y), mat, (0, 0, nz))
def round_lamp(x, yy, z, r, mat, lod, lens='lens'):
    n = len(PARTS); seg = [16, 8, 4][lod]
    if lod == 0: K.lathe([(r + .012, -.01), (r + .012, .006), (r, .010)], 'trim', Matrix.Translation((x, yy, z)), 'k', seg); take(); n = len(PARTS)
    disc(r, 0, mat, seg); place(n, [[0, 0, -1], [0, 1, 0], [1, 0, 0]], (x, yy, z + .008))
def truck(lod):
    axles, r = (-6.45, -3.55, 4.72, 6.02), .50; fine = lod == 0
    y = lambda *a: a
    # Cab: one tall shell that leans back a little, with a roof fairing.
    k = dict(df=.36, nf=4.4, dr=.12, nr=5, tf=.06, tr=.01, zc=-6.6)
    loops = [
        loop(-7.45, -5.05, 1.05, .42, **k), loop(-7.64, -5.02, 1.21, y(.46, .46, .62), **k), loop(-7.71, -5.0, 1.235, y(.62, .62, .74), **k), loop(-7.73, -5.0, 1.24, y(.95, .95, .98), **k),
        loop(-7.72, -5.0, 1.24, y(1.35, 1.35, 1.35), **k), loop(-7.70, -5.0, 1.24, y(1.72, 1.74, 1.74), **k), loop(-7.66, -5.0, 1.235, y(1.92, 1.98, 1.98), **k), loop(-7.58, -5.0, 1.22, y(2.12, 2.18, 2.18), **k),
        loop(-7.42, -5.0, 1.20, y(2.52, 2.52, 2.52), **k), loop(-7.26, -5.0, 1.175, y(2.86, 2.86, 2.86), **k), loop(-7.14, -5.0, 1.16, y(3.02, 3.04, 3.06), **k), loop(-6.98, -5.0, 1.15, y(3.16, 3.22, 3.28), **k),
        loop(-6.72, -5.0, 1.13, y(3.38, 3.46, 3.52), **k), loop(-6.40, -5.0, 1.08, y(3.58, 3.64, 3.70), **k), loop(-6.10, -5.02, .98, y(3.70, 3.75, 3.79), **k), loop(-5.8, -5.05, .6, y(3.77, 3.80, 3.83), **k), loop(-5.6, -5.1, 0, y(3.79, 3.82, 3.85), **k)]
    S = Skin(loops); J = len(loops); arch = .60
    us = [spread(0, 1, 13)[:-1] + spread(1, 2, 14)[:-1] + spread(2, 3, 6), spread(0, 1, 6)[:-1] + spread(1, 2, 6)[:-1] + [2, 2.3, 3], [0, .5, 1, 1.5, 2, 3]][lod]
    c = Car(lod, S, us, [rows(J, 1), rows(J, 1)[::2], rows(J, 2)][lod], (axles[0],), r, arch); m = c.m; side = over('x', .6); front = under('z', -6.2)
    c.arches(.80)
    ws = outline([(-.8, 1.97), (1.075, 1.99), (1.10, 2.03), (1.02, 2.80), (.96, 2.86), (0, 2.90), (-.8, 2.90)], 0); c.glass(field(ws, 'xy', front), .05)
    dl = outline([(-7.14, 2.0), (-6.98, 2.72), (-6.84, 2.82), (-6.02, 2.82), (-6.0, 1.86), (-6.7, 1.86)], .05); c.glass(field(dl, 'zy', side), .03)
    grille = field(outline([(-.6, .98), (.78, .98), (.86, 1.68), (-.6, 1.72)], .05), 'xy', under('z', -7)); m.mark(grille, 'void', ('body',))
    m.mark(lambda P, q: P[:, 1] - .60, 'trim', ('body',))
    hl = outline([(.62, .66), (.60, .86), (1.28, .92), (1.40, .84), (1.32, .68)], .03); hi = hl.buffer(-.02); c.lamp(hl, -7.45, -1, [(hi, 'lens_clear'), (hi.intersection(shapely.box(.70, 0, 1.10, 2)), 'head'), (hi.intersection(shapely.box(1.22, 0, 2, 2)), 'turn_front')], lens='lens_dark', limits=(under('z', -6.5),))
    if fine:
        for i in range(8): kk = 1.03 + i * .085; m.line(lambda P, q: np.where(P[:, 2] < -7, P[:, 1] - kk, 1.), .016, 'trim:slat', ('void',))
        m.line(field(outline([(-7.22, .1), (-7.22, 1.95), (-7.02, 2.80), (-6.85, 2.90), (-5.93, 2.90), (-5.93, .1)], .04), 'zy', side), only=('body', 'trim')); m.line(field(outline([(-.8, .93), (1.0, .93), (1.05, 1.80), (-.8, 1.84)], .04), 'xy', front), only=('body',))
    c.finish({'void': (.05, 'trim')} if fine else {})
    for z0, h in ((-7.36, 2.42),): K.block((.13, .46, .19), 'trim', Matrix.Translation((1.40, h, z0)), 'k', bevel=[.03, .004, .0001][lod], seg=[2, 1, 1][lod]); take(); quad(K.frame((1.40, h, z0 + .097), (0, 0, 1)), .10, .40, 'mirror')
    if fine: [K.tube([(1.02, yy - .03, -6.95), (1.38, yy, -7.36)], .018, 'trim', 'k', seg=6, smooth=0) for yy in (2.60, 2.26)]; take(); handle(S, -6.10, 1.55, lod, .18, 'trim')
    # Frame, tanks and steps.
    box(.30, .42, .72, .98, -6.0, 7.2, 'void', 0, 1); box(.62, 1.18, .42, .98, -5.0, -4.35, 'zinc' if lod else 'alu', .08, lod)
    wheels(1.24, axles[:1], r, .30, .29, lod, spokes=10 if fine else 5, style='solid', dish=.02)
    wheels(1.24, axles[1:], r, .28, .29, lod, first=1, spokes=10 if fine else 5, style='solid', dish=.085)
    for i, z in enumerate(axles[1:] if lod < 2 else ()): # inner tyres of the pairs
        n = len(PARTS); turn([(.30, .13), (r, .11), (r, -.13), (.30, -.13)], 'tyre', [26, 12, 8][lod], 50); place(n, at=(.78, r, z))
        def tag(p): p['F'][:, 3] = (9 + i) / 16
        since(n, tag)
        if lod < 2: K.cyl((0, r, z), (.7, r, z), .07, 'void', 'k', seg=8, bevel=0, cap=False); take()
    # Trailer: box, rails, doors.
    x, y0, y1, z0, z1 = 1.25, 1.16, 3.87, -4.25, 7.70; cells = [.7, 2.4, 0][lod]
    k = lambda L: max(1, round(L / cells)) if cells else 1
    panel((x, y0 + .13, z0), (0, y1 - y0 - .21, 0), (0, 0, z1 - z0), k(2.4), k(12), 'steel_white', (1, 0, 0)); panel((0, y1, z0), (x - .03, 0, 0), (0, 0, z1 - z0), 1, k(12), 'steel_white', (0, 1, 0)); panel((0, y0, z0), (x, 0, 0), (0, y1 - y0, 0), k(1.25), k(2.7), 'steel_white', (0, 0, -1)); panel((0, y0, z0), (x, 0, 0), (0, 0, z1 - z0), k(1.2), k(12), 'void', (0, -1, 0))
    box(x - .06, x + .006, y0 - .04, y0 + .13, z0, z1, 'zinc', .008, lod); box(x - .06, x + .004, y1 - .09, y1 + .005, z0, z1, 'zinc', .02, lod)
    if lod < 2:
        for i in range(12 if fine else 5): z = z0 + .3 + i * (2.4 if lod else .98); quad(K.frame((x + .0095, y0 + .045, z + .3), (1, 0, 0), (0, 0, 1)), .30, .05, 'tape_red'); quad(K.frame((x + .0095, y0 + .045, z + .55 + .0), (1, 0, 0), (0, 0, 1)), .18, .05, 'tape_white')
    if fine:
        for i in range(1, 10): z = z0 + i * (z1 - z0) / 10; box(x - .01, x + .004, y0 + .13, y1 - .09, z - .025, z + .025, 'steel_white', 0, 1)
        for z in (-4.0, 1.8, 7.55): quad(K.frame((x + .009, y0 + .09, z), (1, 0, 0), (0, 0, 1)), .09, .035, 'marker')
        for i in range(14): z = -3.0 + i * .5; box(0, 1.1, y0 - .10, y0, z, z + .05, 'void', 0, 1)
    # Rear: frame, doors with lock rods, lamps on the sill, guard underneath.
    R = z1; box(x - .075, x + .006, y0 - .10, y1 + .005, R - .06, R + .02, 'zinc', .008, lod); box(0, x - .07, y1 - .15, y1 + .004, R - .06, R + .02, 'zinc', .008 * (lod == 0), 1);
    panel((.016 if lod < 2 else 0, y0 + .06, R), (x - .10, 0, 0), (0, y1 - y0 - .22, 0), max(k(1.1), 1) * 2 if lod < 2 else 1, k(2.5) * 2 if lod < 2 else 1, 'steel_white', (0, 0, 1))
    if lod < 2:
        quad(K.frame((0, (y0 + y1) / 2 - .05, R - .001), (0, 0, 1)), .034, y1 - y0 - .22, 'gap')
        for xx in (.30, .86):
            K.cyl((xx, y0 + .02, R + .035), (xx, y1 - .10, R + .035), .017, 'zinc', 'k', seg=[8, 4][lod], bevel=0, cap=False); take()
            if fine:
                for yy in (y0 + .10, 1.95, 2.9, y1 - .2): box(xx - .05, xx + .05, yy - .04, yy + .04, R, R + .05, 'zinc', .008)
        if fine:
            for yy in (1.60, 1.60): box(.30, .74, yy - .018, yy + .018, R + .045, R + .065, 'zinc', .006)
            for yy in (1.42, 2.1, 2.8, 3.5): box(x - .24, x - .02, yy - .035, yy + .035, R, R + .032, 'zinc', .008)
        for i in range(3): quad(K.frame((.12 + i * .40, y0 + .115, R + .004), (0, 0, 1)), .25, .05, 'tape_red' if i % 2 == 0 else 'tape_white'); 
        for a in (.0, .30): quad(K.frame((x - .035, y1 - .22 - a, R + .0215), (0, 0, 1)), .05, .28, 'tape_white' if a else 'tape_red')
    ly = y0 - .085
    if lod < 2: round_lamp(1.08, ly, R + .02, .056, 'turn', lod); round_lamp(.92, ly, R + .02, .056, 'brake', lod); round_lamp(.76, ly, R + .02, .056, 'tail', lod)
    else: quad(K.frame((1.08, ly, R + .022), (0, 0, 1)), .11, .11, 'turn'); quad(K.frame((.92, ly, R + .022), (0, 0, 1)), .11, .11, 'brake'); quad(K.frame((.76, ly, R + .022), (0, 0, 1)), .11, .11, 'tail')
    if lod < 2:
        for a in (.0, .20): quad(K.frame((a, y1 - .07, R + .0225), (0, 0, 1)), .10, .032, 'tail:top')
        quad(K.frame((x - .06, y1 - .07, R + .0225), (0, 0, 1)), .10, .032, 'tail:top')
    _ = lod < 2 and box(.50, .58, .58, y0 - .2, R - .12, R - .04, 'zinc', .01, lod)
    if lod < 2:
        for i in range(3): quad(K.frame((.19 + i * .37, .54, R - .0185), (0, 0, 1)), .30, .05, 'tape_red' if i % 2 == 0 else 'tape_white')
    if lod < 2: quad(K.frame((.92, .58, 6.68), (0, 0, 1)), .62, .72, 'trim'); quad(K.frame((.92, .62, -2.95), (0, 0, 1)), .62, .66, 'trim')
    else: quad(K.frame((.95, .62, 6.68), (0, 0, 1)), .58, .9, 'trim')
    if lod < 2: box(.55, .66, .35, y0, -1.9, -1.78, 'zinc', .01, lod); box(.42, .78, .30, .36, -1.98, -1.70, 'zinc', .01, lod) # landing legs
    # Side skirt between the axles.
    panel((x - .05, .42, -1.5), (0, y0 - .46, 0), (0, 0, 5.3), 2 if lod < 2 else 1, k(5), 'steel_white', (1, 0, 0)); panel((x - .06, .42, -1.5), (0, y0 - .46, 0), (0, 0, 5.3), 1, 1, 'void', (-1, 0, 0))
    mirror_from(c.n0); box(-x - .004, x + .004, y0 - .22, y0 + .05, R - .10, R + .02, 'zinc', .008, lod); box(-1.12, 1.12, .48, .60, R - .12, R - .02, 'zinc', .01, lod)
    number_plate(K.frame((-.35, y0 - .11, R + .022), (0, 0, 1)), lod, 'TR 58214')
    return axles, r

def blob(limbs, mat, lod, voxel=.012, ratio=(.16, .035, .012), squash=()):
    """Clothing: limbs are [(points, radii, flatness)], fused into one soft shape."""
    objs = []
    for pts, rad, flat in limbs: K.tube(pts, rad, 'cloth', 'soft', seg=14, smooth=6, flat=flat, up=(0, 0, 1))
    objs = K.GROUPS.pop('soft'); bpy.ops.object.select_all(action='DESELECT')
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1: bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    K.modify(o, 'REMESH', mode='VOXEL', voxel_size=voxel); K.modify(o, 'SMOOTH', factor=.6, iterations=7)
    if lod < 2: # folds in the cloth
        t = bpy.data.textures.new('folds', 'CLOUDS'); t.noise_scale = .085; t.noise_depth = 2; K.modify(o, 'DISPLACE', texture=t, strength=.022, mid_level=.5, texture_coords='LOCAL')
    K.modify(o, 'DECIMATE', ratio=ratio[lod]); bpy.context.view_layer.update(); K.add(o, mat, 'k', 80); take()
def motorbike(lod):
    axles, r = (-.72, .69), .318; hi = lod == 0; far = lod == 2; seg = [28, 12, 8][lod]
    def tyre(z, r, w, rim, i):
        n = len(PARTS); turn([(rim, w * .30), (rim + .02, w * .42), (r - .045, w * .5), (r - .018, w * .40), (r - .004, w * .2), (r, 0), (r - .004, -w * .2), (r - .018, -w * .40), (r - .045, -w * .5), (rim + .02, -w * .42), (rim, -w * .30)] if not far else [(rim, w * .4), (r, w * .25), (r, -w * .25), (rim, -w * .4)], 'tyre', seg, 60)
        turn([(rim, w * .30), (rim - .025, w * .26), (rim - .025, -w * .26), (rim, -w * .30)], 'satin_black', seg, 30)
        if not far:
            for k in range(5):
                a = 2 * math.pi * k / 5; d = np.array([0, math.cos(a), math.sin(a)]); t = np.array([0, -d[2], d[1]])
                for e in (-1, 1): K.tube([d * .03, d * (rim - .02) + t * e * .03], .011 if hi else .013, 'satin_black', 'k', seg=5 if hi else 3, smooth=0, round_end=False)
            K.cyl((-w * .4, 0, 0), (w * .4, 0, 0), .035, 'satin_black', 'k', seg=10, bevel=0); take()
            for x in ((-.075, .075) if i == 0 else (-.085,)): disc(.15 if i == 0 else .11, x, 'disc', seg, hole=.10 if i == 0 else .06); m0 = len(PARTS); disc(.15 if i == 0 else .11, x - .002, 'disc', seg, hole=.10 if i == 0 else .06); PARTS[-1]['N'] *= -1; PARTS[-1]['T'] = PARTS[-1]['T'][:, ::-1]
        place(n, at=(0, r, z))
        def tag(p): p['F'][:, 3] = (8 + i) / 16
        since(n, tag)
    tyre(axles[0], .30, .12, .215, 0); tyre(axles[1], r, .19, .215, 1)
    T = lambda pts, rad, mat, sg=8, sm=6, flat=None, up=(0, 1, 0): (K.tube(pts, rad, mat, 'k', seg=[sg, max(3, sg // 2), 3][lod], smooth=[sm, sm > 3 and 2, 0][lod], flat=flat, up=up), take())
    n0 = len(PARTS)
    T([(.105, .30, -.74), (.10, .62, -.60), (.095, .92, -.47)], [.028, .026, .024], 'dark_steel', 10, 2) # fork
    T([(.10, .32, .69), (.10, .40, .35), (.09, .44, .10)], [.026, .034, .04], 'alu', 8, 3, .6, (1, 0, 0)) # swingarm
    if not far: T([(.05, .86, -.46), (.20, .955, -.42), (.36, .93, -.34)], .012, 'satin_black', 6, 4); T([(.24, .945, -.40), (.37, .925, -.335)], .018, 'rubber', 8, 2)
    if not far: T([(.21, 1.04, -.62), (.30, 1.14, -.60), (.35, 1.17, -.585)], .008, 'satin_black', 5, 4); K.block((.12, .06, .03), 'satin_black', K.frame((.385, 1.18, -.58), (-.12, 0, 1)), 'k', bevel=.010, seg=1); take(); quad(K.frame((.385, 1.18, -.5645), (-.12, 0, 1)), .10, .045, 'mirror')
    if hi: T([(.09, .33, .10), (.23, .34, .12)], .010, 'alu', 6, 1); T([(.085, .30, .66), (.085, .33, .60)], .02, 'alu', 6, 1)
    mirror_from(n0)
    sk = lambda rows, mat, sub=2, cr=None, ang=50: (K.surface(rows, mat, 'k', sub=[sub, 1, 0][lod], crease=cr, angle=ang), take())
    sec = lambda z, w, lo, hi_, mid=None, top=.35: [(0, lo, z), (w * .55, lo + .01, z), (w, (lo + hi_) / 2 if mid is None else mid, z), (w * .82, hi_ - (hi_ - lo) * .18, z), (w * top, hi_, z), (0, hi_ + .006, z)]
    # Fairing with screen, tank, seat unit.
    sk([sec(-.95, .02, .85, .875), sec(-.93, .10, .80, .92, .87), sec(-.82, .165, .72, .99, .89), sec(-.64, .195, .56, 1.04, .86), sec(-.44, .20, .40, 1.01, .80), sec(-.24, .185, .36, .90, .66), sec(-.10, .165, .40, .72, .58)], 'body', 2, {2: .75, 3: .4})
    sk([sec(-.80, .06, 1.00, 1.03), sec(-.70, .13, 1.00, 1.12), sec(-.56, .155, 1.02, 1.21), sec(-.46, .15, 1.04, 1.25)], 'glass', 1)
    sk([sec(-.44, .08, .88, .98), sec(-.36, .155, .84, 1.035), sec(-.20, .175, .80, 1.05), sec(0., .15, .78, .98), sec(.12, .10, .78, .89)], 'body', 2)
    sk([sec(.04, .10, .74, .86), sec(.20, .135, .74, .855), sec(.40, .13, .76, .87), sec(.50, .10, .80, .88)], 'trim', 2)
    sk([sec(.34, .11, .70, .85), sec(.52, .135, .74, .925, .84), sec(.72, .115, .81, .955, .89), sec(.88, .085, .87, .965, .925), sec(.97, .05, .905, .955, .935)], 'body', 2)
    # Tail lamp, plate and its hanger, mudguard.
    lampz = lambda x: .952 - 1.8 * x * x
    for x0, x1, mat in ((-.062, -.022, 'brake'), (-.022, .022, 'tail'), (.022, .062, 'brake')): panel((x0, .905, lampz((x0 + x1) / 2) + .025), (x1 - x0, 0, 0), (0, .036, -.006), 1, 1, mat, (0, .2, 1))
    if not far: box(-.07, .07, .895, .947, .90, .965, 'lens', .012, lod)
    T([(0, .84, .84), (0, .74, .93), (0, .64, .985)], [.035, .03, .03], 'trim', 6, 3, .5, (0, 0, 1))
    P = K.frame((0, .655, 1.0), (0, .28, 1)); quad(P, .20, .13, 'plate', .004); quad(K.frame((0, .655, 1.0), (0, -.28, -1)), .21, .14, 'trim', .0)
    if hi: text('4M8 27', .055, 'ink', P @ Matrix.Translation((0, 0, .006)), w=.019, bold=.14)
    n1 = len(PARTS)
    if not far: T([(.02, .765, .925), (.115, .765, .93)], .007, 'trim', 5, 0)
    K.block((.055, .028, .035), 'trim', K.frame((.135, .765, .93), (0, 0, 1)), 'k', bevel=.008 if hi else .0001, seg=1); take(); quad(K.frame((.135, .765, .9485), (0, 0, 1)), .048, .024, 'turn'); quad(K.frame((.17, .82, -.835), (.3, 0, -1)), .05, .03, 'turn_front')
    quad(K.frame((.062, .872, -.952), (.38, .15, -1)), .085, .042, 'head')
    if not far: quad(K.frame((.062, .872, -.948), (.38, .15, -1)), .115, .066, 'lens_dark')
    mirror_from(n1)
    [(lambda R: sk([[(x * w, .30 + (R - .03 * x ** 4) * math.sin(a), -.72 - (R - .03 * x ** 4) * math.cos(a)) for x in (0, .5, .85, 1)] for a, w in ((.55, .04), (.8, .062), (1.2, .07), (1.7, .07), (2.1, .06), (2.35, .035))], 'body', 1))(.322)]
    # Engine, frame, silencer on the right.
    box(-.17, .17, .22, .56, -.42, .08, 'dark_steel', .05, lod); box(-.13, .13, .50, .80, -.36, .30, 'void', .04, lod); box(-.20, .20, .27, .43, -.16, .02, 'satin_black', .06, lod)
    T([(.06, .18, -.30), (.10, .17, .05), (.15, .26, .30), (.175, .38, .48)], .024, 'titanium', 8, 5)
    if not far: K.lathe([(.030, 0), (.052, .03), (.056, .30), (.048, .34), (.036, .345), (.034, .30)], 'steel', K.between((.175, .37, .46), (.215, .52, .80))[0], 'k', [18, 8, 5][lod]); take(); n2 = len(PARTS); disc(.035, 0, 'void', 8); f = np.array(K.between((.175, .37, .46), (.215, .52, .80))[0]); place(n2, np.stack([f[:3, 2], f[:3, 0], f[:3, 1]], 1), f[:3, 3] + f[:3, 2] * .32)
    else: T([(.175, .37, .46), (.215, .52, .80)], .055, 'steel')
    # Rider: boots, trousers, jacket, gloves, helmet.
    both = lambda f: [f(d) for d in (-1, 1)]
    blob(both(lambda d: ([(d * .09, .88, .24), (d * .19, .80, .02), (d * .235, .73, -.15), (d * .23, .55, -.03), (d * .195, .38, .10)], [.115, .095, .070, .066, .050], 1.)) + [([(-.09, .90, .25), (0, .92, .27), (.09, .90, .25)], [.125, .13, .125], 1.)], 'denim', lod, ratio=(.10, .012, .005))
    blob(both(lambda d: ([(d * .195, .42, .09), (d * .195, .33, .11), (d * .205, .305, -.04)], [.058, .050, .042], 1.)), 'satin_black', lod, .010, (.12, .016, .007))
    blob([([(0, .95, .24), (0, 1.06, .15), (0, 1.18, .02), (0, 1.27, -.09)], [.165, .175, .195, .13], .72), ([(-.15, 1.235, -.045), (0, 1.27, -.07), (.15, 1.235, -.045)], [.085, .10, .085], 1.)] + both(lambda d: ([(d * .165, 1.235, -.05), (d * .27, 1.14, -.10), (d * .325, 1.045, -.18), (d * .33, .985, -.27), (d * .315, .955, -.34)], [.080, .066, .056, .050, .040], 1.)), 'cloth', lod, ratio=(.10, .013, .005))
    blob(both(lambda d: ([(d * .315, .955, -.325), (d * .310, .945, -.385)], [.040, .036], 1.)), 'rubber', lod, .010, (.2, .05, .03))
    # Helmet: shell with visor cut out of it.
    hx = np.array([0, 1.385, -.155])
    def egg(u, v):
        a, b = u * math.pi, (v - .5) * math.pi * .94; cy, sy = np.cos(b), np.sin(b); return np.stack([.124 * cy * np.sin(a), .138 * sy - .012 * cy * np.cos(a) * 0, -.156 * cy * np.cos(a) * np.where(np.cos(a) > 0, 1.0, .95) - .03 * (1 - v) * np.cos(a)], 1) @ np.array([[1, 0, 0], [0, .97, -.24], [0, .24, .97]]) + hx
    S = Flat(egg, (1, 1)); S.sign = 1 if S.normal(np.array([[.5, .5]]))[0, 0] > 0 else -1; m = Mesh(S, np.linspace(0, 1, [15, 8, 5][lod]), np.linspace(0, 1, [13, 7, 4][lod]))
    vis = lambda P, q: np.maximum(np.abs(q[:, 1] - .54) - .13, q[:, 0] - .42); n3 = len(PARTS)
    if lod < 2: m.cut(lambda P, q: np.where(q[:, 0] < .6, q[:, 1] - .54, 1.)); m.mark(vis, 'glass'); m.mark(lambda P, q: q[:, 1] - .16, 'trim')
    if hi: m.line(vis, .006, only=('body', 'glass')); m.mark(lambda P, q: np.maximum(np.abs(np.abs(P[:, 0]) - .035) - .009, np.maximum(-.35 - q[:, 0] * 0 + .35 + .5 - q[:, 0], .25 - q[:, 1])), 'trim:stripe', ('body',))
    for name in m.names: m.region(name, name.split(':')[0])
    mirror_from(n3)
    if hi: box(-.05, .05, 1.30, 1.36, -.17, -.09, 'cloth', .02)
    return axles, r

KINDS = {'sedan': sedan, 'suv': suv, 'van': van, 'truck': truck, 'motorbike': motorbike}
def build(kind, lod):
    K.reset(); PARTS.clear(); axles, r = KINDS[kind](lod); parts = collect()
    for a in parts.values(): # road dirt towards the ground
        low = ramp(a['P'][:, 1], .75, .15); a['C'][:, :3] *= 1 - low[:, None] * np.array([.16, .20, .26]); a['F'][:, 0] = np.minimum(1, a['F'][:, 0] + low * .10 * (a['F'][:, 1] < .5))
    return parts, dict(axles=[[r if kind != 'motorbike' or i else .30, z] for i, z in enumerate(axles)])
if __name__ == '__main__':
    names = [a for a in sys.argv[1:] if a in KINDS] or list(KINDS); os.makedirs(f'{STORE}/vehicles', exist_ok=True)
    for kind in names:
        lods = []
        for lod in range(3): parts, extras = build(kind, lod); lods.append(bake(parts)); print(kind, lod, triangles(parts), flush=True)
        np.save(f'{STORE}/vehicles/{kind}.npy', np.array([lods, extras], dtype=object), allow_pickle=True)
    done = [k for k in KINDS if os.path.exists(f'{STORE}/vehicles/{k}.npy')]
    export(f'{STORE}/vehicles.glb', {k: tuple(np.load(f'{STORE}/vehicles/{k}.npy', allow_pickle=True)) for k in done})
