# Draws the app icon: an oak seedling in the ink-and-watercolour look of the hero art.
# Pure Pillow + numpy, deterministic. Used by pwa.py (exec'd, so Image/ImageDraw are already imported there).
import math
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageChops

INK = (62, 52, 40)


def _noise(S, sigma, seed, amp, cell=8):
    rng = np.random.default_rng(seed)
    n = rng.normal(0, 1, (max(2, S // cell), max(2, S // cell))).astype(np.float32)
    im = Image.fromarray(((n * 50) + 128).clip(0, 255).astype(np.uint8)).resize((S, S), Image.BICUBIC)
    im = im.filter(ImageFilter.GaussianBlur(sigma))
    return (np.asarray(im).astype(np.float32) / 255 - 0.5) * amp


def _wob(pts, amp, seed, closed=False):
    """Hand-drawn wobble: smooth sideways offset along a polyline."""
    rng = np.random.default_rng(seed)
    n = len(pts)
    f1, f2 = rng.uniform(2.0, 4.0), rng.uniform(5.0, 9.0)
    p1, p2 = rng.uniform(0, 6.3, 2)
    out = []
    for i, (x, y) in enumerate(pts):
        j = (i + 1) % n if closed else min(i + 1, n - 1)
        k = (i - 1) % n if closed else max(i - 1, 0)
        dx, dy = pts[j][0] - pts[k][0], pts[j][1] - pts[k][1]
        l = math.hypot(dx, dy) or 1
        t = i / n
        off = amp * (0.7 * math.sin(2 * math.pi * f1 * t + p1) + 0.3 * math.sin(2 * math.pi * f2 * t + p2))
        out.append((x - dy / l * off, y + dx / l * off))
    return out


def _mask(S, poly):
    m = Image.new('L', (S, S), 0)
    ImageDraw.Draw(m).polygon(poly, fill=255)
    return m


def _wash(img, mask, c1, c2, S, seed, grad=(0.0, 1.0), edge=0.30, tex=22, cx=None):
    """Watercolour fill: two-tone along a direction, pigment noise, darker rim where the paint pools."""
    m = np.asarray(mask).astype(np.float32) / 255
    ys, xs = np.mgrid[0:S, 0:S].astype(np.float32) / S
    g = np.clip((xs * grad[0] + ys * grad[1]) * 1.0, 0, 1) if cx is None else np.clip(cx, 0, 1)
    g = g + _noise(S, S * 0.02, seed, 0.5)
    g = np.clip(g, 0, 1)[..., None]
    col = np.array(c1, np.float32) * (1 - g) + np.array(c2, np.float32) * g
    col += _noise(S, 1.2, seed + 9, tex)[..., None]
    inner = np.asarray(mask.filter(ImageFilter.GaussianBlur(S * 0.006))).astype(np.float32) / 255
    rim = np.clip((m - inner) * 3.0, 0, 1)[..., None]
    col = col * (1 - edge * rim)
    layer = np.dstack([np.clip(col, 0, 255), (m * 255)[..., None]]).astype(np.uint8)
    return Image.alpha_composite(img, Image.fromarray(layer, 'RGBA'))


def _leaf_pts(bx, by, ang, L, W, lobes, bend, ph, n=140):
    up, dn = [], []
    for i in range(n + 1):
        t = i / n
        env = math.sin(math.pi * t ** 1.25) ** 0.85
        lu = 0.40 + 0.60 * abs(math.sin(math.pi * lobes * t + ph)) ** 0.65
        ld = 0.40 + 0.60 * abs(math.sin(math.pi * lobes * t + ph + 1.4)) ** 0.65
        x = t * L
        y = bend * math.sin(math.pi * t) * L
        up.append((x, y - W * env * lu))
        dn.append((x, y + W * env * ld))
    pts = up + dn[::-1]
    c, s = math.cos(ang), math.sin(ang)
    return [(bx + x * c - y * s, by + x * s + y * c) for x, y in pts], (bx, by, c, s)


def draw_icon_art(S=2048, seed=7):
    u = S / 1000.0
    rng = np.random.default_rng(seed)
    # ---- background: warm paper at the top, misty sage lower down, light from the upper right
    yy = np.linspace(0, 1, S, dtype=np.float32)[:, None, None]
    xx = np.linspace(0, 1, S, dtype=np.float32)[None, :, None]
    top = np.array([247, 242, 224], np.float32)
    mid = np.array([206, 219, 176], np.float32)
    k = np.clip(yy * 1.45, 0, 1)
    base = top * (1 - k) + mid * k
    glow = np.clip(1 - np.hypot(xx - 0.78, yy - 0.12) * 1.5, 0, 1) ** 1.6
    base = base + glow * np.array([10, 9, 6], np.float32)
    img = Image.fromarray(np.broadcast_to(base, (S, S, 3)).clip(0, 255).astype(np.uint8)).convert('RGBA')

    # far trunks: pale and out of focus
    far = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    fd = ImageDraw.Draw(far)
    for x, w, a in [(60, 80, 44), (230, 48, 34), (330, 30, 22), (690, 56, 38), (850, 92, 50), (560, 30, 22)]:
        fd.rectangle((x * u, 0, (x + w) * u, 690 * u), fill=(124, 140, 108, int(a * 0.8)))
    img = Image.alpha_composite(img, far.filter(ImageFilter.GaussianBlur(8 * u)))
    # a few nearer trunks, a little sharper, with a faint ink edge
    near = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    nd = ImageDraw.Draw(near)
    for x, w in [(-30, 130), (905, 130)]:
        poly = [(x * u, 0), ((x + w) * u, 0), ((x + w - 12) * u, 700 * u), ((x + 8) * u, 700 * u)]
        nd.polygon(poly, fill=(124, 136, 106, 46))
        nd.line([poly[0], poly[3]], fill=INK + (34,), width=int(2.2 * u))
        nd.line([poly[1], poly[2]], fill=INK + (34,), width=int(2.2 * u))
    img = Image.alpha_composite(img, near.filter(ImageFilter.GaussianBlur(2.6 * u)))
    # bokeh dots
    bk = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    bd = ImageDraw.Draw(bk)
    for _ in range(26):
        x, y, r = rng.uniform(30, 970), rng.uniform(20, 470), rng.uniform(9, 24)
        bd.ellipse(((x - r) * u, (y - r) * u, (x + r) * u, (y + r) * u), fill=(255, 250, 214, int(rng.uniform(30, 70))))
    img = Image.alpha_composite(img, bk.filter(ImageFilter.GaussianBlur(7 * u)))
    # light rays
    ray = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    rd = ImageDraw.Draw(ray)
    for x0, w in [(660, 70), (780, 110), (900, 70)]:
        rd.polygon([((x0 + 20) * u, 0), ((x0 + 20 + w) * u, 0), ((x0 - 260 + w) * u, 760 * u), ((x0 - 260) * u, 760 * u)], fill=(255, 252, 226, 46))
    img = Image.alpha_composite(img, ray.filter(ImageFilter.GaussianBlur(18 * u)))
    # mist band
    mist = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    ImageDraw.Draw(mist).ellipse((-200 * u, 520 * u, 1200 * u, 800 * u), fill=(250, 246, 228, 130))
    img = Image.alpha_composite(img, mist.filter(ImageFilter.GaussianBlur(40 * u)))

    # ---- mossy ground
    pts = []
    for i in range(0, 1061, 20):
        x = i - 30
        y = 790 - 64 * math.sin(i / 1000 * math.pi * 1.05 + 0.1) + 8 * math.sin(i / 71.0)
        pts.append((x * u, y * u))
    gpoly = _wob(pts, 3.0 * u, seed + 3) + [(1040 * u, 1040 * u), (-40 * u, 1040 * u)]
    gm = _mask(S, gpoly)
    img = _wash(img, gm, (176, 198, 106), (122, 150, 74), S, seed + 5, grad=(0.0, 1.3), edge=0.16, tex=24)
    d = ImageDraw.Draw(img)
    d.line(_wob(pts, 2.0 * u, seed + 4), fill=INK + (210,), width=int(3.2 * u), joint='curve')
    # grass and moss tufts: little fans of curved blades
    d = ImageDraw.Draw(img)
    def gy(x): return 790 - 64 * math.sin(x / 1000 * math.pi * 1.05 + 0.1)
    for _ in range(58):
        x = rng.uniform(10, 990)
        y = gy(x) + rng.uniform(10, 215)
        sc = 0.7 + (y - gy(x)) / 260
        dark = rng.random() < 0.5
        for bl in range(rng.integers(3, 6)):
            ang = -math.pi / 2 + rng.uniform(-0.8, 0.8)
            l = rng.uniform(16, 32) * sc
            bend = rng.uniform(-0.5, 0.5)
            pts_ = [(x + math.cos(ang + bend * tt) * l * tt, y + math.sin(ang + bend * tt) * l * tt) for tt in np.linspace(0, 1, 7)]
            col = (86, 116, 56, 190) if dark else (212, 224, 138, 200)
            d.line([(px * u, py * u) for px, py in pts_], fill=col, width=int(2.4 * u), joint='curve')
        if rng.random() < 0.35:
            d.arc(((x - 18 * sc) * u, (y - 4) * u, (x + 18 * sc) * u, (y + 10 * sc) * u), 10, 170, fill=INK + (70,), width=int(1.8 * u))

    # fallen oak leaf (autumn orange, like the hero art)
    fpoly, _ = _leaf_pts(560 * u, 930 * u, math.radians(-14), 120 * u, 34 * u, 3, 0.04, 0.3)
    fpoly = _wob(fpoly, 1.0 * u, seed + 31, closed=True)
    img = _wash(img, _mask(S, fpoly), (224, 160, 72), (178, 104, 46), S, seed + 33, grad=(0.6, 0.4), edge=0.3, tex=10)
    d = ImageDraw.Draw(img)
    d.line(fpoly + [fpoly[0]], fill=INK + (225,), width=int(2.6 * u), joint='curve')
    d.line([(560 * u, 930 * u), (672 * u, 920 * u)], fill=INK + (200,), width=int(2.2 * u))

    # ---- seedling
    stem_pts = []
    for i in range(0, 61):
        t = i / 60
        y = 1020 - t * 530
        x = 505 + 7 * math.sin(t * 3.2) - 4 * t
        stem_pts.append((x * u, y * u))
    top_x, top_y = stem_pts[-1][0] / u, stem_pts[-1][1] / u

    def stem(points, w0, w1):
        n = len(points)
        for i in range(n - 1):
            w = (w0 + (w1 - w0) * i / n) * u
            d.line([points[i], points[i + 1]], fill=(116, 88, 60, 255), width=max(2, int(w)), joint='curve')
        d.line(_wob(points, 1.1 * u, seed + 11), fill=INK + (225,), width=max(2, int(2.6 * u)), joint='curve')
        hi = [(x - 2.2 * u, y) for x, y in points]
        d.line(hi, fill=(176, 146, 104, 160), width=max(1, int(2.0 * u)), joint='curve')

    stem(stem_pts, 17, 10)
    # petioles
    def petiole(x0, y0, x1, y1, w):
        pts_ = [(x0 * u + (x1 - x0) * u * t, y0 * u + (y1 - y0) * u * t - 20 * u * math.sin(math.pi * t)) for t in np.linspace(0, 1, 18)]
        stem(pts_, w, w * 0.7)

    petiole(stem_pts[26][0] / u, stem_pts[26][1] / u, 628, 688, 8)
    petiole(stem_pts[30][0] / u, stem_pts[30][1] / u, 374, 706, 8)

    leaves = [
        # base x, base y, angle, length, half-width, lobes, bend, (light, dark), phase, shade
        (top_x, top_y, math.radians(-166), 350, 92, 5, -0.05, ((198, 224, 120), (104, 152, 62)), 0.0, 0),
        (top_x, top_y, math.radians(-14), 350, 92, 5, 0.05, ((206, 228, 124), (110, 158, 64)), 0.5, 0),
        (top_x, top_y, math.radians(-98), 250, 72, 4, -0.03, ((192, 220, 114), (100, 148, 60)), 0.2, 0),
        (top_x, top_y, math.radians(-132), 220, 64, 4, -0.06, ((174, 210, 106), (92, 140, 62)), 0.9, 0),
        (628, 688, math.radians(-24), 230, 62, 4, 0.05, ((170, 206, 118), (96, 142, 74)), 0.4, 1),
        (374, 706, math.radians(-160), 230, 62, 4, -0.05, ((168, 204, 116), (92, 138, 72)), 0.1, 1),
    ]
    for bx, by, ang, L, W, lob, bend, (lc, dc), ph, shade in leaves:
        poly, (ox, oy, c, s) = _leaf_pts(bx * u, by * u, ang, L * u, W * u, lob, bend, ph)
        poly = _wob(poly, 1.3 * u, seed + int(ang * 10) % 50, closed=True)
        m = _mask(S, poly)
        sh = Image.new('RGBA', (S, S), (0, 0, 0, 0))
        sh.paste((70, 86, 52, 70), (0, 0), ImageChops.offset(m, int(10 * u), int(16 * u)).filter(ImageFilter.GaussianBlur(9 * u)))
        img = Image.alpha_composite(img, sh)
        img = _wash(img, m, lc, dc, S, seed + int(L), grad=(0.25, 0.75), edge=0.34, tex=14)
        # veins drawn on their own layer and clipped to the leaf
        vl = Image.new('RGBA', (S, S), (0, 0, 0, 0))
        vd = ImageDraw.Draw(vl)
        mid = []
        for t in np.linspace(0, 0.96, 26):
            yb = bend * math.sin(math.pi * t) * L * u
            mid.append((ox + t * L * u * c - yb * s, oy + t * L * u * s + yb * c))
        vd.line(mid, fill=INK + (255,), width=int(2.7 * u), joint='curve')
        for kk in range(1, lob * 2):
            t = kk / (lob * 2 + 0.5)
            sgn = 1 if kk % 2 else -1
            px, py = mid[min(25, int(t * 25))]
            ex = px + 0.12 * L * u * c + sgn * (W * 0.58 * u) * (-s)
            ey = py + 0.12 * L * u * s + sgn * (W * 0.58 * u) * c
            vd.line((px, py, ex, ey), fill=INK + (170,), width=int(1.8 * u))
        vl.putalpha(ImageChops.multiply(vl.split()[3], m))
        img = Image.alpha_composite(img, vl)
        d = ImageDraw.Draw(img)
        d.line(poly + [poly[0]], fill=INK + (235,), width=int(3.4 * u), joint='curve')
    d = ImageDraw.Draw(img)
    # terminal bud
    d.ellipse(((top_x - 6) * u, (top_y - 16) * u, (top_x + 6) * u, (top_y + 4) * u), fill=(140, 112, 72, 255), outline=INK + (230,), width=int(2.4 * u))

    # ---- small things on the ground: acorn, mushroom
    ax, ay = 742, 905
    d.polygon([((ax - 30) * u, (ay - 8) * u), ((ax + 30) * u, (ay - 8) * u), ((ax + 24) * u, (ay + 24) * u),
               (ax * u, (ay + 54) * u), ((ax - 24) * u, (ay + 24) * u)], fill=(200, 156, 86, 255), outline=INK + (230,), width=int(3.2 * u))
    d.pieslice(((ax - 36) * u, (ay - 38) * u, (ax + 36) * u, (ay + 22) * u), 180, 360, fill=(122, 94, 62, 255), outline=INK + (230,), width=int(3.2 * u))
    d.line((ax * u, (ay - 38) * u, ax * u, (ay - 54) * u), fill=INK + (230,), width=int(4 * u))
    mx, my = 222, 880
    d.rectangle(((mx - 9) * u, (my - 6) * u, (mx + 9) * u, (my + 40) * u), fill=(244, 236, 214, 255), outline=INK + (230,), width=int(2.8 * u))
    d.pieslice(((mx - 42) * u, (my - 46) * u, (mx + 42) * u, (my + 30) * u), 180, 360, fill=(196, 62, 44, 255), outline=INK + (230,), width=int(3.2 * u))
    for dx, dy, r in [(-18, -22, 6), (4, -32, 7), (22, -18, 5)]:
        d.ellipse(((mx + dx - r) * u, (my + dy - r) * u, (mx + dx + r) * u, (my + dy + r) * u), fill=(250, 244, 226, 255))

    # ---- watercolour finish: soft blotches, paper grain, light vignette
    a = np.asarray(img.convert('RGB')).astype(np.float32)
    a *= (1 + _noise(S, 30 * u, seed + 1, 0.10))[..., None]
    a += _noise(S, 0.9, seed + 2, 14)[..., None]
    ys, xs = np.mgrid[0:S, 0:S].astype(np.float32) / S
    vig = np.clip(np.hypot(xs - 0.5, ys - 0.5) * 1.35 - 0.28, 0, 1) ** 1.6
    a = a * (1 - 0.08 * vig[..., None]) + np.array([60, 70, 40], np.float32) * 0.04 * vig[..., None]
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))
