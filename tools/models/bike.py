"""The Modulo RR: an original sportbike, its cockpit and its rider. Run from the repository root:
    /path/to/venv/bin/python tools/models/bike.py [preview-folder]
Origin on the ground between the wheels, forward is -z. Parts that move are separate groups with a pivot."""
import sys, time
sys.path.insert(0, 'tools/models')
from glove import *
import glove

HDR = 'public/assets/sky_lowsun.hdr'
HEAD = np.array([0, .98, -.42])                       # steering head, in the plane of the top yoke
AXIS = np.array([0, .908, .418])                      # steering axis
YOKE = frame(HEAD, AXIS)
G = np.array([.93, -.13, .34]); G /= np.linalg.norm(G) # right grip, pointing outwards
GRIP = np.array([.285, .965, -.33])
FWD = np.array([.343, 0, -.939])                       # ahead of the right grip
UP = np.cross(G, FWD); UP /= np.linalg.norm(UP)
S = lambda d: np.array([d, 1, 1.])
def yoke(u, v, w=0): return np.array(YOKE @ Vector((u, v, w)))
def on_grip(d, s, f=0, u=0): return (GRIP + G * s + FWD * f + UP * u) * S(d)
def grip_frame(d, s, f=0, u=0, up=None): return frame(on_grip(d, s, f, u), (UP if up is None else np.array(up)) * S(d), G * S(d))

def text(body, size, m, mat='print', group='body', onto=None, depth=.0004, font=None, align='CENTER'):
    """Printed lettering; `onto` drapes it over another object."""
    cu = bpy.data.curves.new('t', 'FONT'); cu.body = body; cu.size = size; cu.align_x = align; cu.align_y = 'CENTER'; cu.resolution_u = 4
    if font: cu.font = bpy.data.fonts.load(font, check_existing=True)
    if onto is None: cu.extrude = depth
    o = bpy.data.objects.new('t', cu); bpy.context.scene.collection.objects.link(o); o.matrix_world = m; bpy.context.view_layer.update()
    if onto is None: return add(o, mat, group, 30)
    dg = bpy.context.evaluated_depsgraph_get(); me = bpy.data.meshes.new_from_object(o.evaluated_get(dg), depsgraph=dg); bpy.data.objects.remove(o)
    bm = bmesh.new(); bm.from_mesh(me); bmesh.ops.triangulate(bm, faces=bm.faces)
    for _ in range(4):
        long = [e for e in bm.edges if e.calc_length() > max(.006, size * .16)]
        if not long: break
        bmesh.ops.subdivide_edges(bm, edges=long, cuts=1); bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 3])
    bm.to_mesh(me); bm.free(); o = bpy.data.objects.new('t', me); bpy.context.scene.collection.objects.link(o); o.matrix_world = m
    w = o.modifiers.new('w', 'SHRINKWRAP'); w.target = onto; w.wrap_method = 'PROJECT'; w.use_project_z = True; w.use_negative_direction = w.use_positive_direction = True; w.offset = .0006; w.wrap_mode = 'ABOVE_SURFACE'
    bpy.context.view_layer.update()
    return add(o, mat, group, 80)

# ------------------------------------------------------------------ steering assembly
def steering():
    forks = [(-.108, 0), (.108, 0)]; stem, key = (0, -.036), (0, .046)
    top = unary_union([disc(*f, .0405) for f in forks] + [disc(*stem, .034), disc(*key, .031), rect(0, .008, .07, .075)] + [link(f, stem, .021) for f in forks] + [link(f, key, .019) for f in forks])
    pocket = unary_union([Polygon([(d * .034, .006), (d * .062, .012), (d * .064, -.004), (d * .036, -.013)]) for d in (-1, 1)])
    top = soft(top, .01, .003).difference(soft(pocket, .001, .003)).difference(unary_union([disc(*f, .0288) for f in forks]))
    top = top.difference(unary_union([rect(d * .108, -.036, .0028, .03) for d in (-1, 1)])) # clamp slots
    plate(top, .021, 'black_alu', YOKE, 'bars', .0022)
    for d in (-1, 1):
        c = yoke(d * .108, 0); m = frame(c, AXIS)
        lathe([(.0292, .019), (.0292, .0225), (.0345, .0225), (.0355, .0205)], 'dark_steel', m, 'bars', 48, round_=.0008)
        # Gold fork tube and its cap: preload ring, hexagon, damping screw.
        lathe([(.0276, -.29), (.0276, .0265), (.0262, .0285), (.0232, .0285), (.0232, .0262), (.0205, .0262)], 'gold', m, 'bars', 56, round_=.0008)
        lathe([(.0205, .0255), (.0205, .031), (.0178, .0325), (.0125, .0325), (.0118, .031)], 'gold', m, 'bars', 48, round_=.0007)
        plate(Polygon([(.0098 * math.cos(a), .0098 * math.sin(a)) for a in np.linspace(0, 2 * math.pi, 7)[:-1]]).difference(disc(0, 0, .0052)), .0085, 'blue_alu' if d < 0 else 'gold_dark', m @ Matrix.Translation((0, 0, .029)), 'bars', .0006)
        lathe([(.0052, .034), (.0045, .0362), (0, .0362)], 'steel', m, 'bars', 20, round_=.0004); block((.0075, .0012, .0008), 'satin_black', m @ Matrix.Rotation(.6 * d, 4, 'Z') @ Matrix.Translation((0, 0, .0363)), 'bars', .0002, 1)
        for k in range(16): # engraved scale
            a = k / 16 * 2 * math.pi; block((.0006, .0022, .0003), 'satin_black', m @ Matrix.Rotation(a, 4, 'Z') @ Matrix.Translation((0, .0248, .0286)), 'bars', .0001, 1)
        for v in (.0055, .0155): bolt(yoke(d * .1135, -.0405, v), yoke(d * 1, 0) - yoke(0, 0), .0032, 'steel', 'bars', drive=False)
        # Slider, axle clamp, mudguard stay.
        cyl(yoke(d * .108, 0, -.28), yoke(d * .108, 0, -.36), .0305, 'gold', 'bars', seg=40, bevel=.003); cyl(yoke(d * .108, 0, -.34), yoke(d * .108, .0, -.63), .0215, 'steel', 'bars')
        block((.045, .07, .1), 'black_alu', frame(yoke(d * .108, .004, -.665), AXIS), 'bars', .012)
        block((.034, .062, .115), 'gold_dark', frame(yoke(d * .098, -.062, -.60), AXIS), 'bars', .01); bolt(yoke(d * .117, -.05, -.57), (d, 0, 0), .006, 'steel', 'bars'); bolt(yoke(d * .117, -.05, -.63), (d, 0, 0), .006, 'steel', 'bars')
    # Stem nut and ignition lock with its key.
    m = frame(yoke(*stem), AXIS)
    lathe([(.0265, .02), (.0265, .0225), (.022, .0235)], 'dark_steel', m, 'bars', 48, round_=.0006)
    plate(Polygon([(.0205 * math.cos(a), .0205 * math.sin(a)) for a in np.linspace(0, 2 * math.pi, 7)[:-1]]).buffer(-.001).buffer(.001).difference(disc(0, 0, .0125)), .012, 'gold', m @ Matrix.Translation((0, 0, .022)), 'bars', .0012)
    lathe([(.0125, .0325), (.0118, .024), (0, .024)], 'satin_black', m, 'bars', 32)
    m = frame(yoke(*key), AXIS)
    lathe([(.0265, .018), (.0265, .030), (.0235, .0335), (.0165, .034), (.0155, .0325), (0, .0325)], 'satin_black', m, 'bars', 48, round_=.0012)
    lathe([(.0125, .0325), (.0125, .0345), (.0112, .0352), (0, .0352)], 'steel', m, 'bars', 32, round_=.0004)
    ky = m @ Matrix.Rotation(.5, 4, 'Z')
    block((.009, .0024, .012), 'steel', ky @ Matrix.Translation((0, 0, .039)), 'bars', .0005, 1); block((.023, .0062, .026), 'satin_black', ky @ Matrix.Translation((0, 0, .056)), 'bars', .0028); block((.012, .0068, .010), 'blue_alu', ky @ Matrix.Translation((0, 0, .058)), 'bars', .002)
    text('ON', .0042, m @ Matrix.Translation((.0, .0205, .0343)), group='bars', depth=.0002); text('OFF', .0042, m @ Matrix.Rotation(1.1, 4, 'Z') @ Matrix.Translation((.0, .0205, .0343)), group='bars', depth=.0002)
    text('MODULO RR', .0088, YOKE @ Matrix.Translation((.0, .0015, .0212)), group='bars', depth=.0002, font=FONT)
    # Lower yoke and stem.
    plate(soft(unary_union([disc(d * .108, 0, .041) for d in (-1, 1)] + [link((-.108, 0), (.108, 0), .028), disc(0, -.03, .035)]), .01, .003), .034, 'black_alu', frame(yoke(0, 0, -.2), AXIS), 'bars', .003)
    cyl(yoke(*stem, -.2), yoke(*stem, 0), .024, 'cast_alu', 'bars')
    mirrored(clipon); lines()

def clipon(d):
    c = lambda s, f=0, u=0: on_grip(d, s, f, u)
    m = frame(yoke(d * .108, 0, -.043), AXIS)
    lathe([(.0278, 0), (.0375, 0), (.0375, .031), (.0278, .031)], 'black_alu', m, 'bars', 48, round_=.0025)
    tube([yoke(d * .125, -.02, -.028), yoke(d * .14, -.035, -.022), c(-.128)], [.0175, .017, .0145], 'black_alu', 'bars', 20, 8); bolt(yoke(d * .132, -.036, -.012), AXIS, .0036, 'steel', 'bars')
    cyl(c(-.145), c(.072), .0118, 'black_alu', 'bars')
    # Rubber grip with ribs, flange and bar end.
    prof = [(.0118, -.071), (.0215, -.071), (.0218, -.067), (.0165, -.0655)]
    for k in range(38): z = -.063 + k * .0034; prof += [(.0168, z), (.0168, z + .0019), (.0160, z + .0022), (.0160, z + .0031)]
    lathe(prof + [(.0168, .068), (.0118, .068)], 'rubber', grip_frame(d, 0, up=G), 'bars', 26, 50)
    lathe([(.0118, .068), (.0175, .069), (.0185, .080), (.0172, .097), (.0125, .099), (0, .099)], 'black_alu', grip_frame(d, 0, up=G), 'bars', 36, round_=.0015); bolt(c(.0985), G * S(d), .0036, 'steel', 'bars')
    toward = np.array([-.04, .72, .69]) # the side the rider sees
    toward = toward - G * toward.dot(G); toward /= np.linalg.norm(toward); ahead = np.cross(toward, G)
    at = lambda s, a=0, u=0: frame((GRIP + G * s + ahead * a + toward * u) * S(d), toward * S(d), G * S(d))
    # Switch housing: two shells with a split line, screws, and the controls on top.
    block((.036, .044, .021), 'plastic', at(-.092, 0, .0085), 'bars', .007, 4, (.93, .9)); block((.036, .042, .019), 'plastic', at(-.092, 0, -.0125), 'bars', .007, 4)
    if d > 0:
        block((.019, .017, .012), 'red', at(-.0935, .0065, .021) @ Matrix.Rotation(.22, 4, 'X'), 'bars', .003, 3); text('⏻' if 0 else 'O I', .0052, at(-.0935, .0062, .0272) @ Matrix.Rotation(.22, 4, 'X'), group='bars', depth=.0003)
        lathe([(.0066, .015), (.0066, .0215), (.0055, .0225), (0, .0225)], 'plastic_soft', at(-.0935, -.0125, 0), 'bars', 28, round_=.0008); text('START', .003, at(-.0935, -.0125, .0226), group='bars', depth=.0002)
        block((.024, .03, .03), 'plastic', at(-.0755, .006, -.006), 'bars', .008, 4) # throttle housing
        for k in (0, 1): tube([c(-.077, .012 + k * .01, -.016), c(-.082, .028 + k * .012, -.03), c(-.13, .07, -.05), yoke(.06, .06, -.09), yoke(.02, .02, -.16)], .0032, 'rubber', 'bars', 8)
    else:
        block((.030, .015, .010), 'plastic_soft', at(-.092, .011, .0215), 'bars', .003, 3); block((.007, .010, .009), 'plastic', at(-.092, .011, .0285), 'bars', .002, 3)
        for k, t in enumerate('+-'): block((.0115, .0095, .008), 'plastic_soft', at(-.0985 + k * .0135, -.0035, .0215), 'bars', .002, 3); text(t, .008, at(-.0985 + k * .0135, -.0032, .0257), group='bars', depth=.0003)
        block((.012, .009, .008), 'red', at(-.0985, -.0155, .0205), 'bars', .002, 3); block((.012, .009, .008), 'blue_alu', at(-.085, -.0155, .0205), 'bars', .002, 3); text('SET', .0032, at(-.085, -.0155, .0247), group='bars', depth=.0002)
        block((.02, .012, .018), 'plastic_soft', at(-.09, .026, -.002), 'bars', .003, 3)
    for a in (-.016, .016): bolt((GRIP + G * -.106 + ahead * a + toward * .0165) * S(d), toward * S(d), .0022, 'dark_steel', 'bars', .0008)
    # Lever perch.
    lathe([(.0122, -.011), (.0195, -.011), (.0195, .011), (.0122, .011)], 'black_alu', grip_frame(d, -.128, up=G), 'bars', 32, round_=.002)
    block((.022, .04, .018), 'black_alu', at(-.128, .028, .002), 'bars', .004); bolt(c(-.128, .012, .0165), toward * S(d), .003, 'steel', 'bars')
    lever = 'brake' if d > 0 else 'clutch'
    p = lambda s, f, u=0: on_grip(d, s, f, u - .002)
    tube([p(-.118, .046), p(-.098, .055), p(-.075, .062), p(-.03, .064), p(.02, .061), p(.062, .061), p(.078, .064)], [.0085, .0075, .0066, .0062, .0062, .0064, .0068], 'black_alu', lever, 18, 10, flat=[1.1, .95, .8, .95, 1.25, 1.3, 1.1], up=UP)
    lathe([(0, -.008), (.0088, -.008), (.0088, .008), (0, .008)], 'black_alu', grip_frame(d, -.118, .046, -.002), lever, 28, round_=.002); lathe([(0, .008), (.0046, .008), (.0046, .0105), (0, .0105)], 'steel', grip_frame(d, -.118, .046, -.002), lever, 20, round_=.0005)
    lathe([(0, -.006), (.0075, -.006), (.0075, .006), (0, .006)], 'red', grip_frame(d, -.092, .049, .0, up=FWD), lever, 24, round_=.0012) # reach adjuster
    for k in range(3): cyl(p(.028 + k * .013, .0545), p(.028 + k * .013, .0675), .0021, 'satin_black', lever, seg=12)

def lines():
    # Brake master cylinder, fluid cup on its bracket, hoses and looms.
    cyl(on_grip(1, -.128, .03, .002), on_grip(1, -.137, .092, .002), .0125, 'black_alu', 'bars', bevel=.002); cyl(on_grip(1, -.137, .09, .002), on_grip(1, -.139, .101, .002), .008, 'gold', 'bars', seg=6)
    c = np.array([.176, 1.052, -.468]); m = frame(c, (.10, .93, .34))
    cup = lathe([(0, -.022), (.0215, -.022), (.0245, -.014), (.0262, .021), (0, .021)], 'amber_cup', m, 'bars', 56, round_=.003)
    lathe([(.0262, .0185), (.0302, .0195), (.0302, .034), (.0275, .0375), (.013, .0375), (.012, .0365), (0, .0365)], 'plastic', m, 'bars', 60, round_=.0012)
    for k in range(30): a = k / 30 * 2 * math.pi; block((.0022, .0016, .012), 'plastic', m @ Matrix.Rotation(a, 4, 'Z') @ Matrix.Translation((.0304, 0, .0268)), 'bars', .0006, 1)
    for a in (.7, 2.79, 4.88): bolt(m @ Vector((.0195 * math.cos(a), .0195 * math.sin(a), .0372)), m.to_3x3() @ Vector((0, 0, 1)), .0024, 'steel', 'bars', .0008)
    text('DOT 4 ONLY', .0036, m @ Matrix.Translation((0, 0, .0366)), group='bars', depth=.0002)
    lathe([(.0258, -.004), (.0263, -.004), (.0263, .001), (.0258, .001)], 'print', m, 'bars', 48)
    block((.018, .003, .05), 'alu', frame(c + [-.006, -.028, .029], (.05, .93, .30)), 'bars', .001); tube([c + [-.006, -.05, .032], on_grip(1, -.14, .02, .01)], .0055, 'alu', 'bars', flat=.4, smooth=4)
    bolt(c + [-.006, -.018, .031], (0, .3, 1), .003, 'steel', 'bars')
    tube([c - np.array(m.to_3x3() @ Vector((0, 0, .02))), c + [.0, -.05, .0], on_grip(1, -.137, .072, .03), on_grip(1, -.135, .066, .012)], .0052, 'rubber', 'bars')
    tube([on_grip(1, -.139, .1, .002), on_grip(1, -.17, .125, -.005), (.09, .93, -.49), (.045, .86, -.475), (.02, .74, -.5)], .0042, 'dark_steel', 'bars', 10) # braided line
    tube([on_grip(-1, -.128, .05, .002), on_grip(-1, -.15, .1, .012), (-.10, .985, -.52), (-.05, .93, -.53), (-.03, .8, -.5)], .0042, 'rubber', 'bars', 10)
    cyl(on_grip(-1, -.128, .045, .002), on_grip(-1, -.133, .075, .004), .0075, 'alu', 'bars', r1=.005)
    for d in (-1, 1): tube([on_grip(d, -.1, .01, -.02), on_grip(d, -.14, .035, -.035), yoke(d * .07, .05, -.05), yoke(d * .035, .065, -.09), yoke(d * .02, .03, -.18)], .0046, 'rubber', 'bars', 10)

# ------------------------------------------------------------------ dash, screen, fairing
DASH = np.array([0, 1.047, -.592]); DASH_N = np.array([0, .54, .842]); DASH_M = frame(DASH, DASH_N)
def dash():
    w, h = .103, .064
    outer = soft(Polygon([(-w, -h * .55), (-w * .86, -h), (w * .86, -h), (w, -h * .55), (w, h * .72), (w * .9, h), (-w * .9, h), (-w, h * .72)]), .002, .009)
    glass = soft(rect(0, .001, .186, .109), .001, .006)
    plate(outer.buffer(.002), .024, 'plastic', DASH_M @ Matrix.Translation((0, 0, -.027)), 'body', .005)
    plate(outer.difference(glass), .0055, 'satin_black', DASH_M @ Matrix.Translation((0, 0, -.0045)), 'body', .0018)
    for x in (-.094, .094): bolt(DASH_M @ Vector((x, .046, .0)), DASH_N, .0024, 'dark_steel', 'body', .0008)
    text('MODULO', .0058, DASH_M @ Matrix.Translation((0, -.0585, .0012)), group='body', depth=.0002, font=FONT)
    for d in (-1, 1): tube([DASH_M @ Vector((d * .06, -.05, -.02)), (d * .05, .95, -.60), (d * .03, .88, -.56)], .008, 'black_alu', 'body', 14)
    # Black inner panel between screen, fairing and dash.
    rows = [[(0, 1.004, -.808), (0, 1.02, -.735), (0, 1.055, -.672), (0, 1.088, -.640)], [(.075, 1.003, -.79), (.066, 1.02, -.725), (.06, 1.052, -.668), (.055, 1.084, -.638)],
            [(.142, 1.0, -.735), (.122, 1.012, -.69), (.108, 1.035, -.65), (.1, 1.072, -.632)], [(.19, .996, -.655), (.165, .992, -.632), (.135, 1.004, -.612), (.108, 1.04, -.604)],
            [(.213, .982, -.56), (.182, .955, -.555), (.145, .955, -.555), (.108, .99, -.572)], [(.226, .955, -.45), (.19, .905, -.45), (.14, .89, -.47), (.09, .93, -.535)], [(.226, .93, -.40), (.19, .85, -.40), (.13, .82, -.42), (.07, .86, -.5)]]
    surface(rows, 'plastic', thick=.003)
    for d in (-1, 1):
        tube([(d * .15, .985, -.67), (d * .165, .95, -.56), (d * .155, .90, -.45), (d * .12, .84, -.36)], [.03, .034, .034, .03], 'plastic_soft', 'body', 24, 10, flat=.62) # air duct
        for q in ((.205, .993, -.60), (.222, .966, -.50), (.165, 1.004, -.705)): bolt(np.array(q) * S(d), (d * .3, 1, .15), .0042, 'dark_steel', 'body', .001)
        tube([(d * .11, 1.0, -.60), (d * .13, .955, -.57), (d * .10, .90, -.52), (d * .05, .86, -.50)], .006, 'rubber', 'body', 10)
        block((.03, .022, .038), 'plastic', frame((d * .135, .968, -.575), (0, 1, .3)), 'body', .003); tube([(d * .135, .96, -.56), (d * .12, .93, -.5), (d * .07, .9, -.47)], .0035, 'red' if d > 0 else 'rubber', 'body', 8)
    block((.26, .10, .22), 'satin_black', frame((0, .80, -.53), (0, 1, 0)), 'body', .03)

def windscreen():
    U, V = 14, 10; rows = []
    def at(a, v): # a: 0 middle .. 1 edge
        half = .196 * math.sqrt(max(0, 1 - (v * .985) ** 3.1)) + .004; t = a * math.pi / 2
        dep = .17 * (1 - v * .5); y = 1.002 + v * .188 + .012 * math.exp(-(a / .5) ** 2) * v
        return (math.sin(t) * half, y - .014 * a * a * (1 - v), -.655 - math.cos(t) * dep * (half / .2) ** .6 + v * .135 + .012 * a * (1 - v))
    rows = [[at(a, v) for a in np.linspace(0, 1, U)] for v in np.linspace(0, 1, V)]
    surface(rows, 'gloss', 'glass', 1, thick=0)
    edge = [at(1, v) for v in np.linspace(0, .97, 12)] + [at(a, 1) for a in np.linspace(.8, 0, 4)]
    tube(np.array(edge + [(-x, y, z) for x, y, z in edge[-2::-1]]), .0024, 'rubber', 'body', 8, 4)
    for a in (.22, .55, .85):
        for d in (-1, 1): x, y, z = at(a, .055); bolt((d * x, y + .001, z), (d * math.sin(a * 1.57), .75, -math.cos(a * 1.57) * .8), .0055, 'blue_alu', 'body', .0022)

def fairing():
    nose = [[(.224, .957, -.415), (.262, .905, -.415), (.277, .80, -.415), (.270, .68, -.415), (.245, .55, -.415)], [(.208, .988, -.55), (.25, .935, -.55), (.268, .82, -.55), (.258, .69, -.55), (.232, .565, -.55)],
            [(.168, 1.004, -.69), (.208, .955, -.69), (.228, .85, -.69), (.212, .73, -.69), (.182, .62, -.69)], [(.108, 1.002, -.80), (.142, .95, -.81), (.158, .87, -.82), (.142, .78, -.81), (.115, .70, -.79)],
            [(.050, .985, -.86), (.072, .93, -.885), (.080, .87, -.90), (.066, .81, -.885), (.045, .76, -.86)], [(0, .975, -.88), (0, .925, -.915), (0, .875, -.93), (0, .82, -.91), (0, .775, -.88)]]
    up = surface(nose, 'paint', thick=.0045, crease={1: .55, 3: .4})
    side = [[(.222, .945, -.41), (.262, .90, -.41), (.277, .80, -.41), (.270, .68, -.41), (.245, .55, -.41)], [(.205, .84, -.27), (.252, .80, -.27), (.276, .72, -.27), (.268, .60, -.27), (.235, .46, -.27)], [(.185, .74, -.10), (.236, .70, -.10), (.258, .62, -.10), (.248, .51, -.10), (.21, .37, -.10)],
            [(.165, .655, .06), (.206, .62, .07), (.222, .55, .08), (.212, .46, .09), (.18, .33, .10)], [(.15, .60, .15), (.18, .565, .17), (.19, .50, .19), (.18, .42, .21), (.155, .31, .23)]]
    sd = surface(side, 'paint', thick=.0045, crease={1: .55, 3: .4})
    # Lower edge in near-black blue, with a pale line.
    edge = lambda p: .705 + (p[:, 2] + .4) * -.28 - p[:, 1]
    for o in (up, sd): band(o, lambda p, n: edge(p), lin('#0b1120')); band(o, lambda p, n: .0045 - np.abs(edge(p) + .007), lin('#dfe3e6'))
    for d in (-1, 1): text('MODULO', .070, frame((d * .33, .775, -.255), (d, 0, .12), (0, -.10, -d)), 'print', onto=sd, font=FONT)
    belly = [[(0, .27, -.42), (.09, .28, -.42), (.18, .38, -.41), (.235, .54, -.40)], [(0, .2, -.25), (.10, .21, -.25), (.17, .31, -.25), (.225, .45, -.25)], [(0, .17, 0), (.10, .18, 0), (.155, .26, 0), (.195, .35, 0)], [(0, .18, .22), (.08, .19, .22), (.125, .25, .22), (.15, .31, .22)]]
    recolour(surface(belly, 'paint_dark', thick=.004), lambda p, n, c, f: None)
    # Winglets either side of the screen.
    surface([[(.196, .997, -.70), (.25, 1.004, -.665), (.302, .994, -.628), (.318, .965, -.618)], [(.202, .994, -.66), (.253, 1.000, -.628), (.303, .990, -.600), (.319, .958, -.598)], [(.207, .990, -.60), (.255, .994, -.585), (.304, .985, -.576), (.320, .948, -.578)]], 'paint', thick=.007, crease={2: .5})
    # Lamps and the intake between them.
    for d in (-1, 1): surface([[(d * .035, .888, -.913), (d * .085, .905, -.893), (d * .135, .932, -.842)], [(d * .035, .872, -.917), (d * .088, .884, -.898), (d * .142, .906, -.846)]], 'white', 'headlamp', 2, mirror=False, thick=.004)
    surface([[(0, .858, -.934), (.05, .86, -.918), (.09, .858, -.893)], [(0, .815, -.918), (.045, .815, -.903), (.075, .82, -.88)]], 'satin_black', thick=.002)

def tank():
    rows = [[(0, .930, -.345), (.045, .929, -.343), (.092, .918, -.335), (.118, .888, -.325), (.128, .84, -.315), (.122, .78, -.31)], [(0, .985, -.30), (.055, .984, -.297), (.112, .968, -.285), (.150, .922, -.275), (.160, .855, -.27), (.146, .78, -.265)],
            [(0, 1.018, -.20), (.062, 1.016, -.198), (.128, .996, -.19), (.178, .942, -.185), (.186, .862, -.18), (.160, .775, -.18)], [(0, 1.028, -.06), (.062, 1.026, -.06), (.126, 1.002, -.06), (.174, .94, -.06), (.180, .855, -.06), (.150, .765, -.06)],
            [(0, .998, .08), (.055, .994, .08), (.108, .966, .08), (.142, .905, .08), (.142, .825, .08), (.12, .755, .08)], [(0, .925, .18), (.05, .921, .18), (.088, .897, .18), (.108, .855, .18), (.108, .80, .18), (.10, .745, .18)], [(0, .845, .245), (.045, .843, .245), (.078, .83, .245), (.092, .805, .245), (.094, .775, .245), (.09, .74, .245)]]
    t = surface(rows, 'paint', thick=.003, crease={2: .62, 4: .3})
    band(t, lambda p, n: np.minimum(np.minimum(np.abs(p[:, 0]) - .10, .945 - np.maximum(p[:, 2] + .1, 0) * .5 - p[:, 1]), p[:, 2] + .14), lin('#141518'), [.82, 0, 0, KINDS['rubber'] / 16]) # knee pads
    # Front cover with its two screws, as on most sportbikes.
    for d in (-1, 1): bolt((d * .036, .9745, -.312), (0, .8, -.6), .0062, 'blue_alu', 'body', .003); bolt((d * .098, .9655, -.262), (d * .35, .93, -.1), .0048, 'dark_steel', 'body', .0016)
    m = frame((0, 1.0215, -.135), (0, 1, -.06))
    lathe([(.05, -.01), (.05, .0035), (.046, .006), (.0375, .006), (.036, .0045), (.0345, .0045), (.033, .0075), (.0, .0085)], 'black_alu', m, 'body', 64, round_=.0012)
    for k in range(6): a = k / 6 * 2 * math.pi + .3; bolt(m @ Vector((.0425 * math.cos(a), .0425 * math.sin(a), .0055)), m.to_3x3() @ Vector((0, 0, 1)), .0026, 'steel', 'body', .001)
    block((.026, .009, .004), 'dark_steel', m @ Matrix.Translation((0, .006, .0095)), 'body', .0015)
    text('MODULO', .030, frame((0, 1.06, -.225), (0, 1, -.17)), 'print', onto=t, font=FONT)
    text('READ THE MANUAL BEFORE RIDING\nWEAR A HELMET AND GLOVES\nUNLEADED FUEL ONLY  MIN 95', .0052, frame((.082, 1.05, -.10), (.25, 1, 0)), 'print', onto=t)
    # Frame spars show between tank and fairing.
    for d in (-1, 1):
        tube([(d * .045, .885, -.385), (d * .125, .85, -.335), (d * .172, .76, -.22), (d * .178, .64, -.05), (d * .15, .50, .12), (d * .135, .40, .17)], [.034, .042, .05, .052, .046, .04], 'black_alu', 'body', 20, 12, flat=1.5, up=(0, 1, .4))
        bolt((d * .195, .80, -.30), (d, .3, 0), .008, 'dark_steel', 'body')

# ------------------------------------------------------------------ the rest of the bike
def rear():
    seat = [[(0, .842, .215), (.05, .84, .215), (.088, .815, .215), (.10, .775, .215)], [(0, .815, .30), (.07, .815, .30), (.125, .797, .30), (.135, .755, .30)], [(0, .823, .42), (.08, .822, .42), (.142, .806, .42), (.145, .76, .42)], [(0, .87, .515), (.07, .867, .515), (.12, .84, .515), (.125, .78, .515)]]
    surface(seat, 'suede', thick=.004, crease={2: .4})
    tail = [[(0, .885, .50), (.07, .88, .50), (.125, .845, .49), (.142, .775, .47), (.125, .72, .45)], [(0, .945, .62), (.06, .94, .62), (.108, .905, .615), (.122, .84, .60), (.105, .775, .58)], [(0, .985, .78), (.045, .98, .78), (.08, .95, .775), (.09, .90, .76), (.075, .85, .74)], [(0, 1.0, .93), (.03, .998, .93), (.055, .978, .925), (.062, .945, .915), (.05, .91, .90)], [(0, .985, 1.0), (.022, .984, .998), (.042, .97, .992), (.048, .947, .985), (.038, .925, .97)]]
    t = surface(tail, 'paint', thick=.004, crease={2: .55}, cap_ends=False)
    surface([[(0, .72, .45), (.10, .72, .45)], [(0, .775, .60), (.09, .775, .58)], [(0, .85, .76), (.07, .85, .74)], [(0, .915, .93), (.045, .912, .90)], [(0, .93, .99), (.036, .927, .97)]], 'plastic', thick=.003)
    for d in (-1, 1): text('RR', .075, frame((d * .16, .885, .66), (d, .35, .1), (0, .12, -d)), 'print', onto=t, font=FONT)
    surface([[(0, .985, 1.004), (.02, .984, 1.002), (.04, .97, .996)], [(0, .958, 1.006), (.022, .957, 1.003), (.043, .945, .99)]], 'red', 'taillamp', 2, thick=.004)
    tube([(0, .90, .92), (0, .80, .99), (0, .73, 1.03)], .012, 'plastic', 'body', flat=.6); block((.19, .006, .13), 'print', frame((0, .72, 1.045), (0, .25, 1), (1, 0, 0)) @ Matrix.Rotation(math.pi / 2, 4, 'X'), 'body', .002, 2)
    text('MB 2087', .042, frame((0, .7205, 1.0495), (0, .25, 1)), 'satin_black', depth=.0006, font=FONT)
    for d in (-1, 1): block((.05, .018, .022), 'gloss', frame((d * .075, .80, 1.0), (0, .3, 1)), 'body', .007)
    # Swingarm, chain, shock, exhaust, engine.
    for d in (-1, 1):
        tube([(d * .10, .42, .14), (d * .135, .43, .32), (d * .14, .37, .55), (d * .135, .325, .70)], [.045, .045, .04, .034], 'cast_alu', 'body', 18, 12, flat=1.35); block((.03, .09, .07), 'black_alu', frame((d * .137, .32, .70), (0, 0, 1)), 'body', .01); bolt((d * .15, .32, .70), (d, 0, 0), .016, 'steel', 'body')
        block((.05, .11, .05), 'cast_alu', frame((d * .15, .37, .20), (0, .2, 1)), 'body', .012); cyl((d * .16, .36, .22), (d * .245, .36, .235), .012, 'black_alu', 'body')
    tube([(-.125, .44, .16), (-.125, .43, .45), (-.125, .41, .70)], .009, 'dark_steel', flat=1.2, smooth=4); tube([(-.125, .34, .16), (-.125, .27, .45), (-.125, .235, .70)], .009, 'dark_steel', flat=1.2, smooth=4)
    lathe([(.062, -.004), (.10, -.004), (.10, .004), (.062, .004)], 'gold_dark', frame((-.125, .32, .70), (1, 0, 0)), 'wheelR', 44)
    tube([(.09, .30, -.05), (.12, .27, .10), (.16, .28, .24), (.185, .33, .33)], .027, 'titanium', 'body', 24); m, L = between((.185, .33, .33), (.215, .50, .74))
    lathe([(.024, 0), (.048, .035), (.056, .07), (.058, .32), (.050, .40), (.034, .425), (.030, .42), (.028, .36), (0, .36)], 'titanium', m, 'body', 44, round_=.004); lathe([(.0585, .30), (.0595, .30), (.052, .402), (.050, .402)], 'carbon', m, 'body', 44); lathe([(.0575, .13), (.0592, .13), (.0592, .15), (.0575, .15)], 'dark_steel', m, 'body', 44)
    block((.36, .30, .34), 'black_alu', frame((0, .47, -.10), (0, .94, -.3)), 'body', .04, 4); block((.30, .16, .22), 'cast_alu', frame((0, .66, -.17), (0, .9, -.4)), 'body', .03, 4)
    for d in (-1, 1): lathe([(.075, 0), (.075, .022), (.06, .035), (0, .035)], 'dark_steel', frame((d * .165, .42, -.03), (d, 0, 0)), 'body', 44, round_=.006)
    block((.34, .03, .30), 'satin_black', frame((0, .56, -.41), (0, 1, .25)) @ Matrix.Rotation(math.pi / 2, 4, 'X'), 'body', .006)
    fender = lambda r, a0, a1, w, x0=0: [[(x * w, .305 + math.sin(a) * (r - .035 * (x ** 2)), -.735 - math.cos(a) * (r - .035 * (x ** 2))) for x in (0, .5, .85, 1.0)] for a in np.linspace(a0, a1, 7)]
    surface(fender(.327, .35, 2.45, .078), 'paint', 'bars', thick=.003); surface([[(x * .10, .32 + math.sin(a) * (.345 - .03 * x * x), .70 - math.cos(a) * (.345 - .03 * x * x)) for x in (0, .5, 1.0)] for a in np.linspace(.2, 1.5, 6)], 'satin_black', thick=.003)
    text('MODULO RR', .0, YOKE) if 0 else None

def wheel(z, y, r, w, group, disc_r):
    m = frame((0, y, z), (1, 0, 0)); rim = .222
    prof = [(rim - .012, -w * .36), (rim + .004, -w * .40), (rim + .025, -w * .47)] + [(r - (1 - math.cos(a)) * (r - rim - .03), math.sin(a) * w / 2) for a in np.linspace(-1.42, 1.42, 17)] + [(rim + .025, w * .47), (rim + .004, w * .40), (rim - .012, w * .36)]
    lathe(prof, 'rubber', m, group, 72, 60)
    lathe([(rim + .003, -w * .40), (rim - .002, -w * .37), (rim - .016, -w * .33), (rim - .022, 0), (rim - .016, w * .33), (rim - .002, w * .37), (rim + .003, w * .40)], 'satin_black', m, group, 72, 40)
    lathe([(rim + .002, -w * .402), (rim + .0035, -w * .404), (rim + .0035, -w * .385)], 'blue_alu', m, group, 72); lathe([(rim + .002, w * .402), (rim + .0035, w * .404), (rim + .0035, w * .385)], 'blue_alu', m, group, 72)
    lathe([(0, -.05), (.03, -.05), (.036, -.03), (.036, .03), (.03, .05), (0, .05)], 'satin_black', m, group, 32, round_=.003)
    for k in range(5):
        a = k / 5 * 2 * math.pi; p = lambda q, b, x=0: (x, y + math.cos(a + b) * q, z + math.sin(a + b) * q)
        for b in (-.17, .17): tube([p(.03, b * .3), p(.11, b * .55), p(rim - .012, b)], [.017, .012, .013], 'satin_black', group, 12, 6, flat=.8, up=(1, 0, 0))
    ring = disc(0, 0, disc_r).difference(disc(0, 0, disc_r * .72)); holes = unary_union([disc(disc_r * q * math.cos(a), disc_r * q * math.sin(a), .0036, 3) for i, q in enumerate((.79, .87, .95)) for a in np.linspace(0, 2 * math.pi, 25)[:-1] + i * .087])
    for d in ((-1, 1) if group == 'wheelF' else (1,)):
        x = d * (.062 if group == 'wheelF' else .085); plate(ring.difference(holes), .0045, 'steel', frame((x, y, z), (1, 0, 0)), group, .0004)
        for k in range(8): a = k / 8 * 2 * math.pi; tube([(x * .8, y + .05 * math.cos(a), z + .05 * math.sin(a)), (x, y + disc_r * .74 * math.cos(a), z + disc_r * .74 * math.sin(a))], .006, 'gold_dark', group, 8, 2, flat=.5, up=(1, 0, 0))

# ------------------------------------------------------------------ rider
WRISTS = {}
THROTTLE = 11 # degrees the wrist turns; matches src/bike/model.ts
def rider():
    for d in (1, -1):
        g, a = ('gloveR', 'armR') if d > 0 else ('gloveL', 'armL')
        _, w = build(d, g, GRIP, G, (.12, 0, .99), levels=1); w = w * S(d); WRISTS[d] = w
        arm(d, a, w, w + np.array([.065, -.02, .25]), (.19, 1.235, .13), GRIP + [0, .03, 0] - w)
        for o in GROUPS[a]: # rolling the throttle drops the wrist; the elbow follows less and less
            me = o.data; n = len(me.vertices); p = np.empty(n * 3, 'f4'); me.vertices.foreach_get('co', p); p = p.reshape(-1, 3).astype(float); g = GRIP * S(d)
            turned = (p - g) @ rot(G * S(d), THROTTLE).T + g; far = np.linalg.norm(p - w * S(d), axis=1); w8 = 1 - ss(.05, .34, far)
            me.attributes.new('squeeze', 'FLOAT_VECTOR', 'POINT').data.foreach_set('vector', ((turned - p) * w8[:, None]).astype('f4').ravel())
def body():
    def rings(path, radii, mat, group='rider', folds=.003, seg=36, up0=(0, 1, 0), flip=1, power=2.0):
        P = curve(path, 10); n = len(P); T = np.gradient(P, axis=0); T /= np.linalg.norm(T, axis=1)[:, None]; k = np.linspace(0, 1, len(radii)); R = np.array([[np.interp(t, k, [q[i] for q in radii]) for i in (0, 1)] for t in np.linspace(0, 1, n)])
        up = np.array(up0, float); v, uv = [], []; s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))])
        for i in range(n):
            up = up - T[i] * up.dot(T[i]); up /= np.linalg.norm(up); sd = np.cross(T[i], up)
            for j in range(seg):
                a = 2 * math.pi * j / seg; c, q = math.cos(a), math.sin(a); e = 2 / power
                v.append(P[i] + R[i, 0] * abs(c) ** e * np.sign(c) * sd + R[i, 1] * abs(q) ** e * np.sign(q) * up); uv.append((a * R[i, 0], s[i]))
        v = np.array(v); nr = v - np.repeat(P, seg, 0); nr /= np.linalg.norm(nr, axis=1)[:, None]; v += nr * (folds * (noise3(v, .05, 31) + .6 * noise3(v * [1, 2.2, 1], .022, 32)))[:, None]
        f = [[i * seg + j, i * seg + (j + 1) % seg, (i + 1) * seg + (j + 1) % seg, (i + 1) * seg + j] for i in range(n - 1) for j in range(seg)] + [list(range(seg)), [(n - 1) * seg + j for j in range(seg)][::-1]]
        o = fix_normals(raw(v * [flip, 1, 1], f, uvs=uv)); return add(o, mat, group, 60)
    torso = rings([(0, .88, .42), (0, 1.0, .40), (0, 1.13, .29), (0, 1.225, .15), (0, 1.29, .05), (0, 1.33, -.0)], [(.15, .12), (.165, .125), (.175, .13), (.205, .135), (.19, .11), (.075, .07)], 'leather', seg=44, power=2.4)
    up = lambda n: (n[:, 1] - .2) * .1
    band(torso, lambda p, n: np.minimum(.055 - np.abs(p[:, 0]), up(n)), WHITE * .9); band(torso, lambda p, n: np.minimum(.010 - np.abs(np.abs(p[:, 0]) - .078), up(n)), BLUE)
    rings([(0, 1.27, .06), (0, 1.35, .0), (0, 1.43, -.05)], [(.075, .07), (.062, .06), (.06, .06)], 'leather', folds=.001) # collar
    rings([(0, 1.21, .30), (0, 1.29, .23), (0, 1.36, .12), (0, 1.385, .06)], [(.03, .02), (.075, .05), (.07, .055), (.03, .03)], 'leather', folds=.001) # aerodynamic hump
    for d in (-1, 1):
        thigh = rings([(.10, .90, .42), (.15, .87, .24), (.205, .80, .04), (.222, .735, -.075), (.215, .66, -.05), (.198, .52, .12), (.185, .43, .235)], [(.09, .10), (.095, .10), (.08, .083), (.068, .072), (.066, .066), (.062, .064), (.048, .05)], 'leather', flip=d)
        band(thigh, lambda p, n: np.minimum((n[:, 0] * d - .5) * .05, .016 - np.abs(p[:, 1] - np.interp(p[:, 2], [-.07, .42], [.755, .935]))), WHITE * .85)
        block((.05, .09, .10), 'plastic', frame((d * .275, .73, -.075), (d, .2, -.3)), 'rider', .02, 4)
        boot = rings([(.185, .45, .22), (.183, .385, .27), (.185, .345, .255), (.187, .335, .18), (.188, .335, .115)], [(.052, .058), (.050, .058), (.046, .05), (.045, .036), (.030, .024)], 'white_leather', flip=d, folds=.0005)
        band(boot, lambda p, n: .322 - p[:, 1], BLACK, [.8, 0, 0, KINDS['rubber'] / 16]); band(boot, lambda p, n: .012 - np.abs(p[:, 1] - .40), BLACK)
    # Helmet: shell, visor, vents.
    c = np.array([0, 1.462, -.075]); V, Fh = [], []
    nu, nv = 48, 30
    for j in range(nv + 1):
        for i in range(nu):
            t, a = math.pi * j / nv, 2 * math.pi * i / nu; x, y, z = math.sin(t) * math.cos(a), math.cos(t), math.sin(t) * math.sin(a)
            r = np.array([.123 * (1 - .10 * max(-y, 0)), .142, .152 + .022 * max(z, 0) * max(y + .2, 0) + .018 * max(-z, 0) * max(-y, 0) * 2]); q = np.array([x, y, z]) * r
            if y < -.62: q[1] = -.62 * r[1] - (abs(y) - .62) * .02
            V.append(c + rot([1, 0, 0], -14) @ q)
    Fh = [[j * nu + i, j * nu + (i + 1) % nu, (j + 1) * nu + (i + 1) % nu, (j + 1) * nu + i] for j in range(nv) for i in range(nu)]
    h = add(fix_normals(modify(raw(V, Fh), 'WELD', merge_threshold=1e-4)), 'white', 'rider', 180)
    Q = lambda p: (p - c) @ rot([1, 0, 0], -14); box = lambda q, h, z: np.minimum(z - q[:, 2], h - .07 * q[:, 2] - np.abs(q[:, 1] - .012))
    band(h, lambda p, n: .012 - np.abs(np.abs(Q(p)[:, 0]) - .045 - Q(p)[:, 2] * .12), BLUE); band(h, lambda p, n: -.055 - Q(p)[:, 1], lin('#111317'))
    band(h, lambda p, n: box(Q(p), .047, -.034), lin('#17181a'), [.5, 0, 0, 0]); band(h, lambda p, n: box(Q(p), .039, -.044), lin('#0a0c10'), [.08, 0, 1, 0])
    surface([[(0, 1.60, .02), (.035, 1.592, .02), (.05, 1.575, .025)], [(0, 1.585, .085), (.03, 1.578, .085), (.042, 1.56, .085)], [(0, 1.54, .125), (.02, 1.537, .122), (.03, 1.525, .118)]], 'gloss', 'rider', thick=.003)

FONT = '/usr/share/fonts/truetype/liberation/LiberationSans-BoldItalic.ttf'
PIVOTS = {
    'bars': dict(pivot=HEAD.tolist(), axis=AXIS.tolist()),
    'brake': dict(pivot=on_grip(1, -.118, .046).tolist(), axis=UP.tolist()), 'clutch': dict(pivot=on_grip(-1, -.118, .046).tolist(), axis=(UP * [-1, 1, 1]).tolist()),
    'gloveR': dict(pivot=GRIP.tolist(), axis=G.tolist()), 'gloveL': dict(pivot=(GRIP * [-1, 1, 1]).tolist(), axis=(G * [-1, 1, 1]).tolist()),
    'wheelF': dict(pivot=[0, .305, -.735]), 'wheelR': dict(pivot=[0, .32, .70]),
    'body': dict(dash=dict(at=(DASH + DASH_N * -.0012).tolist(), normal=DASH_N.tolist(), size=[.186, .109])),
}
if __name__ == '__main__':
    t0 = time.time(); out = sys.argv[1] if len(sys.argv) > 1 else None; quick = '--quick' in sys.argv
    if '--gloves' in sys.argv: textures('.assets-src'); sys.exit()
    reset(); sc = bpy.context.scene; sc.render.threads_mode = 'FIXED'; sc.render.threads = 4
    steering(); dash(); windscreen(); fairing(); tank(); rider()
    if not quick: rear(); wheel(-.735, .305, .305, .12, 'wheelF', .155); wheel(.70, .32, .32, .19, 'wheelR', .11); body()
    print(f'built in {time.time() - t0:.0f} s'); join_groups()
    if quick and out:
        preview(f'{out}/c0.png', (0, 1.42, .06), (0, 1.0, -.55), 62, (1200, 720), 20, hdr=HDR, sun=(-.55, .45, -.2))
        print(f'{time.time() - t0:.0f} s'); sys.exit()
    bake_ao(.22, 10, skip=('glass', 'headlamp', 'taillamp'))
    low_poly('lowbike', ['body', 'bars', 'gloveR', 'gloveL', 'armR', 'armL'], 7000); low_poly('lowrider', ['rider', 'wheelF', 'wheelR'], 7000); print(f'shaded in {time.time() - t0:.0f} s')
    import os; os.makedirs('.assets-src/models', exist_ok=True)
    export('.assets-src/models/bike.glb', PIVOTS, {g: ('squeeze',) for g in ('gloveR', 'gloveL', 'armR', 'armL')})
    print(f'exported in {time.time() - t0:.0f} s', flush=True)
    if out:
        for i, (e, g, f) in enumerate([((0, 1.42, .06), (0, 1.0, -.55), 62), ((1.6, 1.3, 2.3), (0, .75, .1), 36), ((-2.6, 1.1, -.4), (0, .72, .05), 36), ((.75, 1.45, .25), (.12, .98, -.42), 36)]):
            preview(f'{out}/b{i}.png', e, g, f, (800, 500), 8, hdr=HDR, hide=('rider',) if i == 0 else (), sun=(-.55, .45, -.2) if i != 1 else (-.5, .5, .6))
    print(f'{time.time() - t0:.0f} s')
