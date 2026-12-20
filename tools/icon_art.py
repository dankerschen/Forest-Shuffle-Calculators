# Draws the app icon: an oak seedling in the ink-and-watercolour look of the hero art.
# Pure Pillow + numpy, deterministic. Used by pwa.py (exec'd, so Image/ImageDraw are already imported there).
import math
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageChops

INK = (62, 52, 40)

def _noise(S, sigma, seed, amp):
    rng = np.random.default_rng(seed)
    n = rng.normal(0, 1, (S // 8, S // 8)).astype(np.float32)
    im = Image.fromarray(((n * 50) + 128).clip(0, 255).astype(np.uint8)).resize((S, S), Image.BICUBIC)
    im = im.filter(ImageFilter.GaussianBlur(sigma))
    return (np.asarray(im).astype(np.float32) / 255 - 0.5) * amp

def _leaf_pts(bx, by, ang, L, W, lobes, bend, ph=0.0, n=120):
    up, dn = [], []
    for i in range(n + 1):
        t = i / n
        env = math.sin(math.pi * t ** 0.75) ** 0.9
        lob = 0.46 + 0.54 * abs(math.sin(math.pi * lobes * t + ph)) ** 0.5
        h = W * env * lob
        x = t * L; y = bend * math.sin(math.pi * t) * L
        up.append((x, y - h)); dn.append((x, y + h))
    pts = up + dn[::-1]
    c, s = math.cos(ang), math.sin(ang)
    return [(bx + x * c - y * s, by + x * s + y * c) for x, y in pts], (bx, by, c, s)

def draw_icon_art(S=2048, seed=7):
    u = S / 1000.0
    # --- background: warm paper at the top, misty sage lower down
    yy = np.linspace(0, 1, S, dtype=np.float32)[:, None, None]
    top = np.array([246, 241, 222], np.float32); mid = np.array([208, 220, 178], np.float32)
    base = top * (1 - np.clip(yy * 1.5, 0, 1)) + mid * np.clip(yy * 1.5, 0, 1)
    arr = np.broadcast_to(base, (S, S, 3)).copy()
    img = Image.fromarray(arr.astype(np.uint8))
    # soft far trunks (pale, out of focus)
    far = Image.new('RGBA', (S, S), (0, 0, 0, 0)); fd = ImageDraw.Draw(far)
    for x, w, a in [(90, 70, 46), (250, 46, 36), (700, 60, 40), (860, 84, 50), (560, 34, 26)]:
        fd.rectangle((x * u, 0, (x + w) * u, 640 * u), fill=(120, 134, 104, a))
    far = far.filter(ImageFilter.GaussianBlur(9 * u))
    img = Image.alpha_composite(img.convert('RGBA'), far)
    # mist band
    mist = Image.new('RGBA', (S, S), (0, 0, 0, 0)); md = ImageDraw.Draw(mist)
    md.ellipse((-200 * u, 500 * u, 1200 * u, 780 * u), fill=(250, 246, 228, 120))
    img = Image.alpha_composite(img, mist.filter(ImageFilter.GaussianBlur(40 * u)))
    # --- mossy ground, with an ink contour
    ground = Image.new('RGBA', (S, S), (0, 0, 0, 0)); gd = ImageDraw.Draw(ground)
    pts = [(-20, 760)]
    for i in range(0, 1041, 20):
        x = i - 20
        y = 735 - 80 * math.sin(i / 1000 * math.pi * 1.1) + 10 * math.sin(i / 83.0)
        pts.append((x, y))
    pts += [(1020, 1020), (-20, 1020)]
    gd.polygon([(x * u, y * u) for x, y in pts], fill=(140, 163, 86, 255))
    gmask = ground.split()[3]
    tex = _noise(S, 6 * u, seed, 70)[..., None]
    garr = np.asarray(ground).astype(np.float32)
    garr[..., :3] = np.clip(garr[..., :3] + tex * np.array([0.8, 1.0, 0.5]), 0, 255)
    # darker pockets low down
    low = np.clip((np.linspace(0, 1, S)[:, None] - 0.78) * 3, 0, 1)[..., None]
    garr[..., :3] = garr[..., :3] * (1 - 0.25 * low) + np.array([92, 112, 58]) * 0.25 * low
    ground = Image.fromarray(garr.astype(np.uint8)); ground.putalpha(gmask)
    img = Image.alpha_composite(img, ground)
    d = ImageDraw.Draw(img)
    d.line([(x * u, y * u) for x, y in pts[:-2]], fill=INK + (200,), width=int(3.2 * u), joint='curve')
    # moss tufts: short hatching just below the contour
    rng = np.random.default_rng(seed)
    for _ in range(170):
        x = rng.uniform(0, 1000); yc = 735 - 80 * math.sin(x / 1000 * math.pi * 1.1)
        y = yc + rng.uniform(8, 220); l = rng.uniform(8, 20); a = rng.uniform(-0.5, 0.5) - math.pi / 2
        col = (92, 118, 56, 150) if rng.random() < .6 else (190, 205, 120, 160)
        d.line((x * u, y * u, (x + l * math.cos(a)) * u, (y + l * math.sin(a)) * u), fill=col, width=int(2.4 * u))
    # --- seedling
    def stem(points, width):
        d.line([(x * u, y * u) for x, y in points], fill=(110, 84, 58, 255), width=int(width * u), joint='curve')
        d.line([(x * u, y * u) for x, y in points], fill=INK + (230,), width=max(2, int(width * 0.28 * u)), joint='curve')
    main = [(505, 1010), (500, 900), (508, 800), (503, 700), (508, 600), (504, 500), (500, 420)]
    side = [(504, 800), (470, 770), (440, 735), (418, 700)]
    stem(main, 11); stem(side, 7)
    leaves = [  # base x, y, angle, length, half-width, lobes, bend, colour(light, dark), phase
        (500, 424, math.radians(-176), 300, 78, 4, -0.04, ((166, 205, 92), (104, 150, 58)), 0.3),
        (500, 424, math.radians(-4), 300, 78, 4, 0.04, ((172, 210, 96), (108, 154, 60)), 1.0),
        (503, 600, math.radians(-20), 170, 46, 3, 0.05, ((150, 190, 100), (96, 140, 70)), .4),
        (418, 700, math.radians(-165), 170, 46, 3, -0.05, ((150, 190, 100), (96, 140, 70)), .9),
        (505, 640, math.radians(-150), 120, 34, 3, -0.04, ((158, 196, 104), (100, 144, 72)), .2),
    ]
    for bx, by, ang, L, W, lob, bend, (lc, dc), ph in leaves:
        poly, (ox, oy, c, s) = _leaf_pts(bx * u, by * u, ang, L * u, W * u, lob, bend, ph)
        layer = Image.new('RGBA', (S, S), (0, 0, 0, 0)); ld = ImageDraw.Draw(layer)
        ld.polygon(poly, fill=dc + (255,))
        # lighter wash on the upper half, offset a bit, for the watercolour two-tone
        up = [(px + (-s) * 0, py) for px, py in poly]
        half = Image.new('L', (S, S), 0); hd = ImageDraw.Draw(half)
        hd.polygon([(ox + (t * L * u) * c + (-W * u) * (-s), oy + (t * L * u) * s + (-W * u) * c) for t in (-0.05, 1.05)]
                   + [(ox + (t * L * u) * c, oy + (t * L * u) * s) for t in (1.05, -0.05)], fill=255)
        half = half.filter(ImageFilter.GaussianBlur(14 * u))
        light = Image.new('RGBA', (S, S), lc + (255,))
        lm = ImageChops.multiply(half, layer.split()[3])
        layer = Image.composite(light, layer, lm.point(lambda v: int(v * 0.85)))
        layer.putalpha(Image.new('L', (S, S), 0))
        m = Image.new('L', (S, S), 0); ImageDraw.Draw(m).polygon(poly, fill=255)
        # veins drawn on the colour layer, then the polygon mask clips them to the leaf
        ld = ImageDraw.Draw(layer)
        mid = [(ox + (t * L * u) * c - (bend * math.sin(math.pi * t) * L * u) * (-s), oy + (t * L * u) * s + (bend * math.sin(math.pi * t) * L * u) * c) for t in np.linspace(0, 0.97, 24)]
        ld.line(mid, fill=INK + (255,), width=int(2.6 * u), joint='curve')
        for k in range(1, lob * 2):
            t = k / (lob * 2 + 0.6); sgn = 1 if k % 2 else -1
            px, py = mid[int(t * 23)]
            ex = px + (0.13 * L * u) * c + sgn * (W * 0.62 * u) * (-s)
            ey = py + (0.13 * L * u) * s + sgn * (W * 0.62 * u) * c
            ld.line((px, py, ex, ey), fill=INK + (190,), width=int(1.9 * u))
        layer.putalpha(m)
        img = Image.alpha_composite(img, layer)
        d = ImageDraw.Draw(img)
        d.line(poly + [poly[0]], fill=INK + (235,), width=int(3.6 * u), joint='curve')
    # acorn on the moss
    ax, ay = 735, 905
    d.polygon([((ax - 30) * u, (ay - 8) * u), ((ax + 30) * u, (ay - 8) * u), ((ax + 24) * u, (ay + 24) * u), (ax * u, (ay + 54) * u), ((ax - 24) * u, (ay + 24) * u)], fill=(196, 152, 82, 255), outline=INK + (230,), width=int(3.2 * u))
    d.pieslice(((ax - 36) * u, (ay - 36) * u, (ax + 36) * u, (ay + 22) * u), 180, 360, fill=(120, 92, 60, 255), outline=INK + (230,), width=int(3.2 * u))
    d.line((ax * u, (ay - 36) * u, ax * u, (ay - 52) * u), fill=INK + (230,), width=int(4 * u))
    # --- watercolour finish: paper grain + low-frequency blotches
    a = np.asarray(img.convert('RGB')).astype(np.float32)
    a *= (1 + _noise(S, 30 * u, seed + 1, 0.10))[..., None]
    a += _noise(S, 0.9, seed + 2, 16)[..., None]
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))
