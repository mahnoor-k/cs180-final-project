"""Orthographic software rasterizer. One depth-tested sample is one printable glyph."""

import math
import time
import json
import zipfile
import argparse
import numpy as np
from PIL import Image, ImageFont, ImageDraw
from build_world import DATA, ROOT, WEST, SOUTH, W, H
from shapely.geometry import Polygon, Point
from shapely.geometry.polygon import orient
from campus_sites import polygons
from shapely import constrained_delaunay_triangles
from scipy.ndimage import gaussian_filter, distance_transform_edt

RX, RY = -0.72, -math.sqrt(1 - 0.72**2)
NX, NY = RY, -RX
S, C = 0.49, math.sqrt(1 - 0.49**2)
SUN = np.array([-0.83, -0.55])
DX, DY = 5.0, 3.125
TW, TH = 160, 112


def project(x, y, z):
    n = x * NX + y * NY
    return (x * RX + y * RY) * DX, (n * S - z * C) * DY, n * C + z * S


def unit(p):
    return p / max(1e-8, np.linalg.norm(p))


def byte(c):
    return ord(c)


def ink(rgb):
    a = np.clip(rgb, 0, 255).astype("uint16")
    return ((a[..., 0] >> 3) << 11) | ((a[..., 1] >> 2) << 5) | (a[..., 2] >> 3)


def noise(x, y):
    a = (
        np.asarray(x, dtype="int32") * 374761393
        + np.asarray(y, dtype="int32") * 668265263
    ).astype("uint32")
    a = (a ^ (a >> 13)) * 1274126177
    return ((a ^ (a >> 16)) & 65535) / 65535.0


def smooth(x):
    return x * x * (3 - 2 * x)


def cloud(x, y):
    i = np.floor(x)
    j = np.floor(y)
    a = smooth(x - i)
    b = smooth(y - j)
    return (noise(i, j) * (1 - a) + noise(i + 1, j) * a) * (1 - b) + (
        noise(i, j + 1) * (1 - a) + noise(i + 1, j + 1) * a
    ) * b


def palette(string, rand):
    return np.frombuffer(string.encode("ascii"), dtype="B")[
        np.minimum(len(string) - 1, (rand * len(string)).astype(int))
    ]


def label_mask(txt):
    font = ImageFont.truetype("C:/Windows/Fonts/georgiab.ttf", 66)
    b = font.getbbox(txt)
    img = Image.new("L", (b[2] - b[0] + 2, b[3] - b[1] + 2))
    ImageDraw.Draw(img).text((1 - b[0], 1 - b[1]), txt, fill=255, font=font)
    return np.asarray(img)


INSCRIPTION = label_mask("THE UNIVERSITY LIBRARY")
HAAS_NAME = label_mask("H A A S   P A V I L I O N")
CELL = np.dtype(
    [
        ("fg", "<u2"),
        ("ch", "u1"),
        ("depth", "<i2"),
        ("floor", "<u2"),
        ("floorch", "u1"),
        ("crown", "<u2"),
        ("backdepth", "<i2"),
        ("groundink", "<u2"),
        ("groundchar", "u1"),
        ("motion", "u1"),
    ]
)


class Scene:
    def __init__(self, focus=None):
        self.world = json.loads((DATA / "world.json").read_text(encoding="utf8"))
        self.dem = np.fromfile(DATA / "terrain.bin", dtype="<f4").reshape(H, W)
        self.aerial = np.asarray(
            Image.open(DATA / "source/naip-campus.jpg").convert("RGB").resize((W, H))
        )[::-1]
        self.land = np.array(Image.open(DATA / "ground.png"))
        self.water_depth = (
            distance_transform_edt(self.land[..., 0] == 5).astype("f") * 0.5
        )
        # A surveyed bank is a stronger cue to water direction than a screen-space wave.
        self.lawn_edge = distance_transform_edt(np.isin(self.land[..., 0], (0, 1, 8))).astype("f") * .5
        pp = np.array(
            [
                project(x, y, z)[:2]
                for x in (WEST - 15, WEST + W + 15)
                for y in (SOUTH - 15, SOUTH + H + 15)
                for z in (45, 280)
            ]
        )
        lo, hi = pp.min(0), pp.max(0)
        if focus:
            x, y = focus
            u, v, _ = project(x, y, self.z(x, y))
            lo = np.array([u - 350, v - 190])
            hi = np.array([u + 350, v + 165])
        self.x0, self.y0 = (np.floor(lo / [TW, TH]) * [TW, TH]).astype(int)
        x1, y1 = (np.ceil(hi / [TW, TH]) * [TW, TH]).astype(int)
        self.ww = x1 - self.x0
        self.hh = y1 - self.y0
        self.work = ROOT.parent / ".bake"
        self.work.mkdir(exist_ok=True)
        self.a = np.memmap(
            self.work
            / (
                "east-buffer.raw"
                if RY > 0.5
                else "north-buffer.raw"
                if RX > 0
                else "buffer.raw"
            ),
            dtype=CELL,
            mode="w+",
            shape=(self.hh, self.ww),
        )
        self.a["depth"] = -32768
        self.a["crown"] = 0
        self.a["backdepth"] = -32768

    def z(self, x, y):
        px = np.clip(x - WEST, 0, W - 1.001)
        py = np.clip(y - SOUTH, 0, H - 1.001)
        ix = np.asarray(px, dtype=int)
        iy = np.asarray(py, dtype=int)
        a = px - ix
        b = py - iy
        return (self.dem[iy, ix] * (1 - a) + self.dem[iy, ix + 1] * a) * (1 - b) + (
            self.dem[iy + 1, ix] * (1 - a) + self.dem[iy + 1, ix + 1] * a
        ) * b

    def ground(self):
        colors = np.array(
            [
                [122, 152, 83],
                [140, 173, 87],
                [208, 204, 186],
                [115, 121, 123],
                [201, 184, 158],
                [60, 131, 128],
                [80, 115, 76],
                [119, 108, 82],
                [139, 169, 87],
                [194, 183, 161],
                [189, 161, 119],
                [181, 120, 94],
                [204, 198, 182],
                [183, 125, 96],
                [0, 0, 0],
            ],
            float,
        )
        yy, xx = np.where(self.land[::4, ::4, 0] != 14)
        sample_x, sample_y = WEST + 2 * xx, SOUTH + 2 * yy
        su, sv, _ = project(sample_x, sample_y, self.z(sample_x, sample_y))
        su -= self.x0
        sv -= self.y0
        for row in range(0, self.hh, 32):
            hh = min(32, self.hh - row)
            nearby = (sv > row - 30) & (sv < row + hh + 30)
            if not np.any(nearby):
                continue
            left = max(0, int(su[nearby].min()) - 32)
            right = min(self.ww, int(su[nearby].max()) + 33)
            if right <= left:
                continue
            col_slice = slice(left, right)
            j, i = np.mgrid[row : row + hh, col_slice]
            u = (i + self.x0 + 0.5) / DX
            v = (j + self.y0 + 0.5) / DY
            z = 92
            for k in range(7):
                n = (v + z * C) / S
                x = u * RX + n * NX
                y = u * RY + n * NY
                z = self.z(x, y)
            unstable = np.abs(n * S - z * C - v) > 0.23
            if np.any(unstable):
                uu = u[unstable]
                vv = v[unstable]
                guess = n[unstable]
                near = guess + 42
                found = np.zeros(near.shape, bool)
                left = near.copy()
                right = guess - 42
                for offset in np.arange(40, -44, -2):
                    m = guess + offset
                    zz = self.z(uu * RX + m * NX, uu * RY + m * NY)
                    hit = (~found) & (m * S - zz * C - vv <= 0)
                    left[hit] = m[hit] + 2
                    right[hit] = m[hit]
                    found |= hit
                for iteration in range(6):
                    m = (left + right) * 0.5
                    zz = self.z(uu * RX + m * NX, uu * RY + m * NY)
                    above = m * S - zz * C - vv > 0
                    left = np.where(above, m, left)
                    right = np.where(above, right, m)
                n[unstable] = np.where(found, (left + right) * 0.5, guess)
                x = u * RX + n * NX
                y = u * RY + n * NY
                z = self.z(x, y)
            valid = (
                (x >= WEST)
                & (x < WEST + W - 0.5)
                & (y >= SOUTH)
                & (y < SOUTH + H - 0.5)
            )
            ix = np.clip(((x - WEST) * 2).astype(int), 0, W * 2 - 1)
            iy = np.clip(((y - SOUTH) * 2).astype(int), 0, H * 2 - 1)
            k, sh, gl, oc = self.land[iy, ix].transpose(2, 0, 1)
            valid &= k != 14
            r = noise(np.floor(x * 5), np.floor(y * 5))
            cl = cloud(x * 0.21, y * 0.21)
            fine = cloud(x * 0.95, y * 0.95)
            grass = (k <= 1) | (k == 6) | (k == 7) | (k == 8)
            path = (k == 2) | (k == 4) | (k == 9)
            shadow = sh.astype(float) / 160
            light = 0.99 + (cl - 0.5) * 0.12 + (fine - 0.5) * 0.07 + (r - 0.5) * 0.08
            light *= 1 - shadow * (0.37 + grass * 0.08 * fine)
            # Relief follows the actual DEM gradient, across material boundaries.
            slope = (self.z(x + 1, y) - z) * 0.83 + (self.z(x, y + 1) - z) * 0.55
            light += np.clip(slope, -0.6, 0.6) * 0.25
            hue = colors[k].copy()
            hue[..., 0] += grass * (cl - 0.5) * 28 - shadow * 12
            hue[..., 2] += shadow * 16
            across = x * 0.959 + y * 0.284
            along = -x * 0.284 + y * 0.959
            seam = (np.mod(across, 2.85) < 0.11) | (np.mod(along, 2.45) < 0.11)
            light -= path * seam * 0.13
            # Upper Sproul: salmon paver fields divided by light concrete bands.
            brick = (k == 11) | (k == 13)
            bands = (np.mod(across, 6.8) < 0.35) | (np.mod(along, 7.8) < 0.38)
            hue[(k == 11) & bands] = [216, 202, 180]
            light -= brick * ~bands * (np.mod(along, 0.48) < 0.12) * 0.12
            tread = k == 12
            steps = np.mod(z * 5.9, 1)
            light += tread * np.where(steps < 0.36, -0.22, 0.08)
            # Small stones, grass blades, fallen leaves and sun-flecks.
            blades = grass & (r > 0.82) & (fine > 0.52)
            light += blades * 0.10
            # Break up the elliptical survey shadows into connected pools of sun.
            dapple = np.clip(
                (cloud(x * 0.53, y * 0.53) + 0.28 * cloud(x * 1.65, y * 1.65) - 0.64)
                * 2.5,
                0,
                1,
            )
            light += ((sh >= 93) & (sh <= 134)) * dapple * 0.24
            leaves = (r > 0.994) & (cl > 0.52) & (k != 5)
            hue[leaves] = hue[leaves] * 0.78 + np.array([180, 154, 89]) * 0.22
            hue += gl[..., None] / 255 * np.array([59, 31, 3])
            water = k == 5
            bed = cloud(x * 0.76, y * 0.81)
            shallows = water & (self.water_depth[iy, ix] < 0.64 + bed * 0.68)
            hue[water] = np.array([60, 122, 118]) + (bed[water, None] - 0.5) * [
                14,
                18,
                16,
            ]
            hue[shallows] = np.array([132, 125, 102]) * (
                0.78 + 0.33 * bed[shallows, None]
            )
            depth = self.water_depth[iy, ix]
            # Narrow, gently broken reflections run parallel to the shoal contours.
            wave = np.cos(depth*5.4 + .85*np.sin(x*.72+y*.39) + 1.6*bed)
            deep = water & ~shallows
            hue[deep] = np.array([49,109,108]) + (bed[deep,None]-.35)*[26,47,42]
            light += water * (wave > .66) * (.20 + .22*r)
            beach = grass & (self.lawn_edge[iy,ix] < 1.6) & (k != 6) & (k != 7)
            hue[...,0] += beach*(12+9*fine)
            hue[...,1] -= beach*3
            ch = palette("..:,;-", r)
            drift = np.sin(x * 0.47 + y * 0.29 + 4.8 * cl + fine * 0.45)
            ch[grass] = np.where(
                drift[grass] > 0.22,
                palette(",//j", r[grass]),
                np.where(
                    drift[grass] < -0.22,
                    palette("v\\,'", r[grass]),
                    palette(",;:", r[grass]),
                ),
            )

            # Keep stone fields quiet; draw joints and brick courses at their actual coordinates.
            ch[path] = palette("..,:'", r[path])
            ch[path & seam] = byte("-")
            mortar = np.mod(along, .48) < .12
            perp = np.mod(across + np.floor(along/.48)*.46, .92) < .12
            ch[brick] = palette(".,:;", r[brick])
            ch[brick & mortar] = byte("-")
            ch[brick & ~mortar & perp] = byte(":")
            ch[tread] = np.where(steps[tread] < .36, byte("="), byte("."))
            # A common golden-green light ties the lawn together in broad patches.
            hue[...,0] += grass * (cl-.5)*15
            hue[...,2] += grass * (1-cl)*8
            ch[water] = np.where(
                wave[water] > 0.15, byte("~"), palette("._:", r[water])
            )
            ch[shallows] = palette("o~:-", r[shallows])
            rocks = shallows & (bed > .61)
            ch[rocks] = palette("oc:",r[rocks])
            hue[rocks] += [22,16,7]
            ch[leaves] = byte("*")
            fg = ink(hue * light[..., None] * 1.04)
            dd = np.rint((n * C + z * S) * 16).astype("int16")
            sl = self.a[row : row + hh, col_slice]
            sl["fg"] = sl["floor"] = sl["groundink"] = fg
            sl["ch"] = sl["floorch"] = sl["groundchar"] = ch
            motion = np.where(
                (k <= 1) | (k == 8), 1, np.where(water, 2, np.where(k == 6, 3, 0))
            )
            # Tree-shadow mask has a different luminance from building shadows.
            sl["motion"] = np.where(
                valid, motion | (((sh >= 93) & (sh <= 134)).astype("B") << 3), 0
            )
            sl["groundink"][~valid] = 0
            sl["depth"] = np.where(valid, dd, -32768)
            for key in ["fg", "floor"]:
                sl[key][~valid] = 0

    def inside(self, pad, x, y, z):
        u, v, _ = project(x, y, z)
        return (
            self.x0 - pad < u < self.x0 + self.ww + pad
            and self.y0 - pad < v < self.y0 + self.hh + pad
        )

    def put(self, xx, yy, depth, color, glyph, tree_ids=None):
        if tree_ids is None and getattr(self, "stem", None) is not None:
            tree_ids = np.full(xx.shape, self.stem)
        yy = yy - self.y0
        xx = xx - self.x0
        ok = (xx >= 0) & (yy >= 0) & (xx < self.ww) & (yy < self.hh)
        if not np.any(ok):
            return
        xx = xx[ok]
        yy = yy[ok]
        dd = np.asarray(depth * 16, dtype="int16")[ok]
        # Promote the empty-cell sentinel before applying the depth tolerance.
        # A roof or canopy can project past the last visible ground sample.
        front = dd >= self.a["depth"][yy, xx].astype("i4") - 1
        xx = xx[front]
        yy = yy[front]
        if tree_ids is not None:
            fresh = ~self.leafmask[yy, xx]
            self.a["floor"][yy[fresh], xx[fresh]] = self.a["fg"][yy[fresh], xx[fresh]]
            self.a["floorch"][yy[fresh], xx[fresh]] = self.a["ch"][yy[fresh], xx[fresh]]
            self.a["backdepth"][yy[fresh], xx[fresh]] = self.a["depth"][
                yy[fresh], xx[fresh]
            ]
            self.a["crown"][yy, xx] = tree_ids[ok][front] + 1
            self.leafmask[yy, xx] = True
        if tree_ids is None:
            self.a["motion"][yy, xx] = getattr(self, "surface_motion", 0)
        self.a["depth"][yy, xx] = dd[front]
        self.a["fg"][yy, xx] = color[ok][front]
        self.a["ch"][yy, xx] = glyph[ok][front]

    def tri(self, p, uv, material, parm):
        p = np.array(p)
        pr = np.array(project(*p.T)).T
        lo = np.maximum(np.floor(pr[:, :2].min(0)), [self.x0, self.y0]).astype(int)
        hi = np.minimum(
            np.ceil(pr[:, :2].max(0)), [self.x0 + self.ww, self.y0 + self.hh]
        ).astype(int)
        if np.any(hi <= lo):
            return
        a, b, c = pr
        dx1, dy1 = b[:2] - a[:2]
        dx2, dy2 = c[:2] - a[:2]
        det = dx1 * dy2 - dx2 * dy1
        if abs(det) < 0.02:
            return
        yy, xx = np.mgrid[lo[1] : hi[1], lo[0] : hi[0]]
        dx = xx + 0.5 - a[0]
        dy = yy + 0.5 - a[1]
        s = (dx * dy2 - dy * dx2) / det
        t = (dy * dx1 - dx * dy1) / det
        ok = (s >= -1e-5) & (t >= -1e-5) & (s + t <= 1.00001)
        if not np.any(ok):
            return
        s = s[ok]
        t = t[ok]
        xx = xx[ok]
        yy = yy[ok]
        q = np.array(uv)
        uvv = q[0] + s[:, None] * (q[1] - q[0]) + t[:, None] * (q[2] - q[0])
        inkv, glyph = shade(uvv[:, 0], uvv[:, 1], xx, yy, material, parm)
        self.put(xx, yy, a[2] + s * (b[2] - a[2]) + t * (c[2] - a[2]), inkv, glyph)

    def quad(self, p, uv, mat, parm):
        self.tri(p[:3], uv[:3], mat, parm)
        self.tri([p[i] for i in [0, 2, 3]], [uv[i] for i in [0, 2, 3]], mat, parm)

    def solid(self, pt, along, width, deep, height, color, base=None, mat="trim"):
        u = unit(np.array(along, dtype=float))
        v = np.array([-u[1], u[0]])
        c = np.array(pt)
        p = [
            c + u * width * i + v * deep * j
            for i, j in [(-0.5, -0.5), (0.5, -0.5), (0.5, 0.5), (-0.5, 0.5)]
        ]
        z = self.z(*c) if base is None else base
        for i in range(4):
            a, b = p[i], p[(i + 1) % 4]
            d = unit(b - a)
            normal = np.array([d[1], -d[0]])
            if normal @ [NX, NY] < -0.001:
                continue
            L = np.linalg.norm(b - a)
            br = 0.69 + 0.32 * max(0, normal @ SUN)
            self.quad(
                [[*a, z], [*b, z], [*b, z + height], [*a, z + height]],
                [[0, 0], [L, 0], [L, height], [0, height]],
                mat,
                (color, br),
            )
        self.quad(
            [[*a, z + height] for a in p], [list(a) for a in p], "trim", (color, 1.13)
        )

    def stroke(self, a, b, r, color, chars="|/+=", endR=None):
        aa = np.array(project(*a))
        bb = np.array(project(*b))
        dx, dy = bb[:2] - aa[:2]
        R = max(r, endR or r)
        lo = np.maximum(
            np.floor(np.minimum(aa[:2], bb[:2]) - [R * DX + 1, R * DY + 1]),
            [self.x0, self.y0],
        ).astype(int)
        hi = np.minimum(
            np.ceil(np.maximum(aa[:2], bb[:2]) + [R * DX + 1, R * DY + 1]),
            [self.x0 + self.ww, self.y0 + self.hh],
        ).astype(int)
        if np.any(hi <= lo):
            return
        yy, xx = np.mgrid[lo[1] : hi[1], lo[0] : hi[0]]
        x = (xx + 0.5 - aa[0]) / DX
        y = (yy + 0.5 - aa[1]) / DY
        vx = dx / DX
        vy = dy / DY
        t = np.clip((x * vx + y * vy) / max(0.00001, vx * vx + vy * vy), 0, 1)
        dist = np.hypot(x - t * vx, y - t * vy)
        radius = r + t * ((endR or r) - r)
        ok = dist < np.maximum(radius, 0.14)
        xx = xx[ok]
        yy = yy[ok]
        t = t[ok]
        q = noise(xx, yy)
        col = ink(
            np.array(color)
            * (0.82 + 0.22 * q + 0.12 * (1 - dist[ok] / np.maximum(radius[ok], 0.14)))[
                :, None
            ]
        )
        self.put(xx, yy, aa[2] + t * (bb[2] - aa[2]) + 0.08, col, palette(chars, q))

    def finish_light(self):
        # Screen-space contact shadows and bounced light only change the ink colour.
        for y in range(0, self.hh, 64):
            y0 = max(0, y - 22)
            y1 = min(self.hh, y + 86)
            a = self.a[y0:y1]
            depth = a["depth"].astype("f") / 16
            rgb = a["fg"].astype("uint32")
            colors = np.stack(
                [
                    (rgb >> 11) * 255 / 31,
                    ((rgb >> 5) & 63) * 255 / 63,
                    (rgb & 31) * 255 / 31,
                ],
                axis=-1,
            ).astype("f")
            glow = np.maximum(0, (colors[:, :, 0] - 185) / 70) * np.clip(
                (colors[:, :, 0] - colors[:, :, 2] - 65) / 80, 0, 1
            )
            spread = gaussian_filter(glow, 4)
            ao = np.zeros_like(depth)
            for dy, dx in [(2, 2), (-2, -2), (4, -5), (-3, 4), (0, -7), (7, 0)]:
                difference = np.roll(depth, (dy, dx), (0, 1)) - depth
                ao += np.clip((difference - 1.45) / 3.6, 0, 1) * np.clip(
                    (48 - difference) / 16, 0, 1
                )
            # Cool occluded planes; preserve warm stone glints along the projecting cornice.
            colors *= 1 - ao[:,:,None] * np.array([.083,.071,.051])
            luma = colors @ np.array([.27,.61,.12])
            warmth = np.clip((luma-118)/95,0,1)
            colors += warmth[:,:,None] * np.array([10,6,-1])

            colors += spread[:, :, None] * np.array([38, 23, 7])
            k = y - y0
            n = min(64, self.hh - y)
            self.a["fg"][y : y + n] = ink(colors[k : k + n])

    def save(self, partial):
        dest = DATA / (
            "preview.pak"
            if partial
            else "east.glyphs"
            if RY > 0.5
            else "north.glyphs"
            if RX > 0
            else "campus.glyphs"
        )
        with zipfile.ZipFile(
            dest.with_suffix(".tmp"),
            "w",
            compression=zipfile.ZIP_DEFLATED,
            compresslevel=5,
        ) as f:
            for y in range(0, self.hh, TH):
                for x in range(0, self.ww, TW):
                    a = self.a[y : y + TH, x : x + TW]
                    if a["depth"].max() > -32768:
                        f.writestr(
                            f"{(x + self.x0) // TW}_{(y + self.y0) // TH}", a.tobytes()
                        )
        dest.with_suffix(".tmp").replace(dest)


def shade(u, v, x, y, mat, p):
    r = noise(x, y)
    grain = 0.91 + 0.085 * r + 0.07 * cloud(u * 0.62, v * 0.62)
    if mat == "inscribed":
        mask, width, height = p
        xx = np.clip((u / width * mask.shape[1]).astype(int), 0, mask.shape[1] - 1)
        yy = np.clip(
            ((1 - v / height) * mask.shape[0]).astype(int), 0, mask.shape[0] - 1
        )
        letters = mask[yy, xx] > 75
        tone = np.where(letters[:, None], [75, 77, 67], [229, 221, 204])
        return ink(tone * grain[:, None]), np.where(letters, byte("#"), byte("-"))
    if mat == "trim":
        color, br = p
        return ink(np.array(color) * (grain * br)[:, None]), palette(".,:--", r)
    if mat == "deck":
        seam = (np.mod(u, 0.90) < 0.15) | (
            np.mod(v + np.floor(u / 0.90) * 0.70, 1.45) < 0.12
        )
        return ink(np.array(p[0]) * (grain * (0.92 - seam * 0.19))[:, None]), palette(
            "=+xn:-", r
        )
    if mat == "brickdeck":
        bands = (np.mod(u, 5.5) < 0.32) | (np.mod(v, 6.4) < 0.32)
        col = np.tile([181, 122, 101], (len(u), 1))
        col[bands] = [212, 202, 184]
        return ink(col * (grain * 0.99)[:, None]), palette("-:+=", r)
    if mat == "glass":
        offset, br, height = p
        station = u + offset
        pane = np.mod(station, 1.58)
        story = np.mod(v, 4.6)
        reflection = 0.5 + 0.5 * np.sin(station * 0.19 + v * 0.17)
        sky = cloud(station * 0.068, v * 0.12)
        col = np.stack([86 + sky * 72, 123 + sky * 62, 139 + sky * 62], axis=-1)
        light = br * (0.75 + 0.21 * reflection + 0.15 * story / 4.6)
        col[v < 4.8] *= 0.68
        fins = pane < 0.26
        col[fins] = [231, 226, 211]
        col[(pane >= 0.26) & (pane < 0.48)] *= 0.67
        col[story < 0.31] = [190, 191, 178]
        return ink(col * light[:, None]), np.where(fins,byte("|"),np.where(story < .31,byte("-"),palette(".:'i",r)))
    if mat == "flat":
        seams = (np.mod(u, 6.4) < 0.10) | (np.mod(v, 9.6) < 0.14)
        return ink(np.array(p[0]) * (grain * (p[1] - seams * 0.11))[:, None]), np.where(seams,byte("-"),palette(".,:-",r))
    if mat == "roof":
        col, br = p
        tile = np.mod(u, 0.69) < 0.14
        course = np.mod(v, 1.05) < 0.18
        shadev = grain * (
            br + 0.08 * tile - 0.10 * course + 0.07 * cloud(u * 0.10, v * 0.12)
        )
        return ink(np.array(col) * shadev[:, None]), np.where(course,byte("="),np.where(tile,byte("/"),palette(".,:-",r)))
    if mat == "facade":
        return campus_facade(u, v, r, grain, *p)
    width, height, br, style, seed, levels, north = p
    classical = style in ("classical", "doe", "victorian", "brick")
    doe = style == "doe"
    modern = style == "modern"
    vic = style == "victorian"
    stone = np.array(
        [229, 225, 207]
        if doe
        else [225, 217, 195]
        if classical
        else [190, 197, 190]
        if modern
        else [211, 202, 181]
    )
    if vic or style == "brick":
        stone = np.array([177, 91, 65])
    if style == "tower":
        stone = np.array([243, 238, 221])
    base = np.tile(stone, (len(u), 1)).astype(float)
    glyph = palette(".,::+-", r)
    blockW = 0.68 if vic else 2.1 if classical else 3.4
    blockH = 0.29 if vic else 0.73 if classical else 1.44
    seams = (np.mod(u + (np.floor(v / blockH) % 2) * blockW / 2, blockW) < 0.12) | (
        np.mod(v, blockH) < 0.11
    )
    light = grain * (br + 0.10 * cloud(u * 0.085, v * 0.12)) * (1 - 0.21 * seams)
    glyph[seams] = byte("-")
    # Moulded base, projecting stringcourses, dentil frieze and deep eaves.
    light *= np.where(v < 1, 0.76, 1)
    light *= np.where(v < 0.32, 1.27, 1)
    corn = height - v
    light *= np.select(
        [corn < 0.31, corn < 0.64, corn < 0.97, corn < 1.25, corn < 1.47],
        [1.45, 0.71, 1.19, 0.62, 1.29],
        default=1,
    )
    dent = (corn > 1.45) & (corn < 2.06)
    light[dent] *= 0.64 + (0.49 * (np.mod(u[dent], 0.86) < 0.53))
    if style == "tower":
        nx = u - width / 2
        light *= np.where((abs(nx) < width * 0.28) & (v > 8) & (v < 57), 0.80, 1)
        slit = (abs(nx) < 0.35) & (v > 9) & (np.mod(v, 10) < 2.2)
        base[slit] = [51, 62, 64]
        glyph[slit] = byte("|")
        rim = (v > 61) & (v < 61.8)
        light[rim] *= 1.42
        # Clock set into a round stone surround, with minute ticks and hands.
        cy = 65.4
        rad = np.hypot(nx, v - cy)
        clock = rad < 2.591  # Four 17-foot dials.
        base[rad < 3.02] = [101, 100, 88]
        base[clock] = [252, 248, 225]
        light[clock] = 1 + 0.06 * r[clock]
        angle = np.arctan2(nx, v - cy)
        ticks = clock & (rad > 2.14) & (abs(np.sin(angle * 6)) < 0.23)
        hands = clock & (
            ((abs(nx + 0.62 * (v - cy)) < 0.18) & (v > cy) & (rad < 1.78))
            | ((abs(v - cy + 0.15 * nx) < 0.20) & (nx > 0) & (rad < 1.55))
            | (rad < 0.29)
            | ticks
        )
        base[hands] = [55, 57, 53]
        glyph[clock] = byte("O")
        glyph[hands] = byte("#")
        bell = (v > 70) & (v < 78)
        bay = np.mod(u, width / 3) / (width / 3)
        arch = v < 76.8 + 1.0 * np.sqrt(np.maximum(0, 1 - ((bay - 0.5) / 0.36) ** 2))
        opening = bell & (abs(bay - 0.5) < 0.36) & arch
        base[opening] = [39, 46, 48]
        glyph[opening] = byte("|")
        light[(v > 68.4) & (v < 69.5)] *= 1.32
        return ink(
            base * light[:, None]
            + (1 - np.minimum(1, light))[:, None] * np.array([-13, 3, 18])
        ), glyph
    span = 7.25 if doe else 5.5 if classical else 3.65 if modern else 4.05
    bays = max(1, round(width / span))
    period = width / bays
    cell = np.floor(u / period)
    a = np.mod(u, period) - period / 2
    if doe:
        # North Reading Room: a giant order above a smaller basement story.
        # The west end of this hall is a single Roman arch under a pediment.
        endarch = not north and 19 < width < 22
        if endarch:
            a = u - width / 2
            rad = width * 0.32
            low = 3.1
            vertical = height - 3.7 - rad
            cap = vertical + np.sqrt(np.maximum(0, rad * rad - a * a))
            win = (abs(a) < rad) & (v > low) & (v < cap)
            archtrim = (
                (abs(a) < rad + 0.88)
                & (v > low - 0.22)
                & (v < vertical + np.sqrt(np.maximum(0, (rad + 0.88) ** 2 - a * a)))
                & ~win
            )
            light[archtrim] *= 1.30
            mull = (np.mod(a + rad + 0.1, 2 * rad / 5) < 0.24) | (
                np.mod(v - low, 2.35) < 0.25
            )
            cell = np.zeros_like(cell)
        else:
            rad = min(period * 0.35, 2.65)
            low = 6.8
            high = height - 3.95
            upper = (abs(a) < rad) & (v > low) & (v < high)
            lower = (abs(a) < rad * 0.73) & (v > 1.10) & (v < 4.17)
            win = upper | lower
            frame = (
                (abs(a) < rad + 0.44) & (v > low - 0.37) & (v < high + 0.32) & ~upper
            )
            light[frame] *= np.where(a[frame] < 0, 1.24, 0.65)
            light[(v > 4.56) & (v < 4.91)] *= 1.39
            light[(v > 4.22) & (v < 4.53)] *= 0.66
            light[(v > low - 0.31) & (v < low - 0.05) & (abs(a) < rad + 0.22)] *= 1.39
            relief = (v > 5.13) & (v < 6.33) & (abs(a) < rad + 0.05)
            light[relief] *= 0.91 + 0.12 * np.cos(a[relief] * 2.8)
            mull = (np.mod(a + rad + 0.1, 2 * rad / 3) < 0.26) | (
                np.mod(v - low, 2.58) < 0.32
            )
            mull |= lower & (abs(a) < 0.16)
            if north:
                center = abs(u - width * 0.5)
                door = (center < 2.15) & (v > 0.2) & (v < 5.3)
                jamb = (center < 2.74) & (v < 5.72) & ~door
                light[jamb] *= 1.26
                base[door] = [47, 52, 54]
                win[door] = False
                light[door] = 0.85
                glyph[door] = byte("H")
                light[(center < 3.06) & (v > 5.3) & (v < 5.85)] *= 1.38
        # Routed inscription sampled into the frieze on the north front.
        if north:
            light *= np.where(
                (a > period * 0.31) & (v > 3.4) & (v < height - 3.1), 0.60, 1
            )
            light *= np.where((corn > 2.62) & (corn < 3.55), 0.72, 1)
            qx = (u / width - 0.22) / 0.56
            qy = (height - 2.05 - v) / 1.02
            ix = np.clip(
                (qx * INSCRIPTION.shape[1]).astype(int), 0, INSCRIPTION.shape[1] - 1
            )
            iy = np.clip(
                (qy * INSCRIPTION.shape[0]).astype(int), 0, INSCRIPTION.shape[0] - 1
            )
            letters = (
                (qx >= 0) & (qx < 1) & (qy >= 0) & (qy < 1) & (INSCRIPTION[iy, ix] > 90)
            )
            light[letters] *= 0.46
        floor = np.zeros_like(u)
    else:
        floorH = (height - 1.6) / max(1, levels)
        floor = np.floor((v - 0.65) / floorH)
        fy = np.mod(v - 0.65, floorH)
        ww = period * (0.38 if modern else 0.29)
        wh = floorH * 0.73
        cap = wh + (
            0.42 * np.sqrt(np.maximum(0, 1 - (a / max(0.01, ww)) ** 2))
            if classical
            else 0
        )
        win = (abs(a) < ww) & (fy > 0.5) & (fy < cap) & (v > 0.8) & (v < height - 1.65)
        sill = (abs(a) < ww + 0.30) & (fy > 0.25) & (fy < 0.5)
        light[sill] *= 1.35
        frame = (abs(a) < ww + 0.25) & (fy > 0.45) & (fy < cap + 0.22) & ~win
        light[frame] *= 0.65
        mull = (abs(a) < 0.095) | (abs(fy - floorH * 0.55) < 0.105)
        if modern:
            light *= np.where(fy < 0.22, 1.27, 1)
    if vic:
        # Tall round-headed sash, stone foundation and brownstone hoods.
        period = width / max(1, round(width / 4.3))
        a = np.mod(u, period) - period * 0.5
        levels = (height - 3.25 - 1.75) * 0.5
        story = np.floor((v - 3.25) / levels)
        local = np.mod(v - 3.25, levels)
        rad = min(1.28, period * 0.295)
        cap = levels - 1.45 + np.sqrt(np.maximum(0, rad**2 - a * a))
        win = (
            (abs(a) < rad)
            & (local > 0.58)
            & (local < cap)
            & (v >= 3.25)
            & (v < height - 1.75)
        )
        base[v < 3.25] = [173, 172, 160]
        base[(v < 3.25) & (abs(a) < rad * 0.72) & (v > 0.74) & (v < 2.55)] = [
            73,
            97,
            101,
        ]
        arch = (
            (abs(a) < rad + 0.23)
            & (local > 0.36)
            & (local < cap + 0.30)
            & (v >= 3.25)
            & (v < height - 1.75)
        )
        base[arch & ~win] = [210, 187, 155]
        light[(v > 3.0) & (v < 3.23)] = 1.15
        light[(story == 1) & (local < 0.21)] = 1.05
        mull = (abs(a) < 0.09) | (abs(local - 2.5) < 0.09)
    # Sky high in the panes, darker trees at their foot. Persistent reflections
    # let the deep reveals and white stonework read at ordinary walking zoom.
    reflection = cloud(u * 0.16 + seed, v * 0.23)
    stripe = 0.5 + 0.5 * np.cos(a * 0.83 + v * 0.22)
    pane = 0.52 + 0.48 * reflection + 0.22 * stripe + 0.27 * v / height
    base[win] = np.array([70, 105, 121]) * pane[win, None]
    light[win] = 0.78 + 0.23 * reflection[win]
    glyph[win] = np.where(pane[win] > 1.04,byte("/"),palette(".:i",r[win]))
    if vic:
        trim = (arch & ~win) & (v > 0.8) & (v < height - 1.6)
        base[trim] = [218, 190, 150]
        base[(corn > 0.85) & (corn < 2.0)] = [180, 149, 120]
    bar = win & mull
    base[bar] = [75, 72, 71]
    light[bar] = 1
    glyph[bar] = byte("|")
    return ink(
        base * light[:, None]
        + (1 - np.minimum(1, light))[:, None] * np.array([-13, 3, 18])
    ), glyph


FACADE = {
    "Haas Pavilion": "arena",
    "Valley Life Sciences Building": "life",
    "Undergraduate Academic Building": "timber",
    "Moffitt Undergraduate Library": "moffitt",
    "C V Starr East Asian Library": "starr",
    "McCone Hall": "mccone",
    "Giannini Hall": "giannini",
    "Wellman Hall": "wellman",
    "Bancroft Library": "bancroft",
    "Bauer Wurster Hall": "concrete",
    "Barker Hall": "frame",
    "Evans Hall": "ribbon",
    "Birge Hall": "bancroft-side",
    "Gilman Hall": "bancroft-side",
    "Koshland Hall": "bancroft-side",
    "Mulford Hall": "bancroft-side",
    "Li Ka Shing Center": "ribbon",
    "Stanley Hall": "ribbon",
    "Hildebrand Hall": "redtile",
    "Pimentel Hall": "redtile",
    "Latimer Hall": "redtile",
    "Martin Luther King Jr. Student Union": "frame",
    "Central Heating Plant": "life",
    "Recreational Sports Facility": "bancroft-side",
    "2251 College Building (Archaeological Research Facility)": "redtile",
    "Bancroft Dance Studio": "wood",
    "Creekside Center": "wood",
    "Old Art Gallery": "redtile",
    "Giauque Hall": "rotunda",
    "Cory Hall": "bancroft-side",
    "O'Brien Hall": "concrete",
    "The Law Building": "frame",
    "The Law Building South": "frame",
    "Grimes Engineering Center": "frame",
    "Stadium Parking Garage": "garage",
    "Bancroft Parking Structure": "garage",
    "Zellerbach Playhouse": "frame",
    "Student Services Building": "frame",
    "Stern Hall": "ochre",
    "Social Sciences Building": "ochre",
    "Genetics and Plant Biology": "bancroft-side",
    "Anthropology and Art Practice Building": "bancroft-side",
    "Sutardja Dai Hall (CITRIS)": "frame",
    "Dwinelle Hall": "dwinelle",
    "Hilgard Hall": "life",
    "Campbell Hall": "concrete",
    "Davis Hall": "concrete",
    "Tan Hall": "concrete",
    "Weill Hall": "frame",
    "Zellerbach Hall": "frame",
    "Chou Hall (North Academic Building)": "frame",
    "Eshleman Hall": "ribbon",
    "Minor Hall Addition": "ribbon",
    "Hargrove Music Library": "blue",
    "Calvin Laboratory": "rotunda",
    "Morrison Hall": "ochre",
    "Blum Hall": "wood",
    "North Gate Hall": "wood",
    "Anthony Hall": "wood",
    "Senior Hall": "wood",
    "Faculty Club": "wood",
    "Women's Faculty Club": "wood",
    "Hertz Hall": "ochre",
    "Minor Hall": "bancroft-side",
    "McLaughlin Hall": "bancroft-side",
}


def campus_facade(u, v, r, grain, width, h, br, kind, levels, normal):
    plaster = {
        "timber": [224, 213, 185],
        "moffitt": [178, 174, 159],
        "concrete": [183, 182, 174],
        "frame": [210, 211, 203],
        "ribbon": [184, 179, 161],
        "blue": [72, 97, 116],
        "rotunda": [225, 224, 213],
        "ochre": [218, 178, 144],
        "wood": [154, 112, 80],
        "redtile": [163, 96, 73],
        "dwinelle": [222, 207, 180],
        "life": [220, 216, 199],
        "starr": [228, 225, 210],
        "mccone": [207, 198, 173],
    }
    col = np.tile(plaster.get(kind, [225, 215, 194]), (len(u), 1)).astype(float)
    story = h / levels
    fv = np.mod(v, story)
    period = width / max(
        1,
        round(
            width
            / {
                "mccone": 4.25,
                "life": 5.2,
                "arena": 6.4,
                "timber": 3.15,
                "bancroft": 4.45,
            }.get(kind, 4.1)
        ),
    )
    axis = np.mod(u, period) / period - 0.5
    pane = (abs(axis) < 0.26) & (fv > story * 0.22) & (fv < story * 0.82)
    br = grain * br
    glyph = palette("..,:-", r)
    bar = (abs(axis) < 0.024) | (abs(fv / story - 0.56) < 0.023)
    if kind == "garage":
        pane = (abs(axis) < 0.44) & (fv > 0.58) & (fv < story - 0.29)
        col[pane] = [53, 61, 62]
        glyph[pane] = byte(":")
        pane[:] = False
    elif kind == "redtile":
        br *= np.where((np.mod(u, 0.72) < 0.09) | (np.mod(v, 0.72) < 0.09), 0.68, 1)
    elif kind == "wood":
        br *= 0.90 + 0.1 * np.cos(u * 7.4)
        glyph = palette("i|:l", r)
    elif kind in ("frame", "ribbon", "blue"):
        pane = (
            (abs(axis) < (0.46 if kind != "blue" else 0.48))
            & (fv > story * 0.18)
            & (fv < story * 0.95)
        )
        br *= np.where(fv < 0.24, 0.67, 1)
    elif kind == "concrete":
        pane = (abs(axis) < 0.26) & (
            (v < story) | (fv > story * 0.24) & (fv < story * 0.85)
        )
        br *= np.where(abs(axis) > 0.405, 0.80, 1)
    elif kind == "rotunda":
        pane = (abs(axis) < 0.15) & (fv > 0.50) & (fv < story - 0.42)
    elif kind == "starr":
        panel = (u > 1.3) & (u < width - 1.3) & (v > 1.6) & (v < h - 0.55)
        if width > 35:
            col[panel] = [93, 84, 62]
            # Interlocking bronze fretwork over the reading-room glazing.
            ax = abs(np.mod(u + np.floor(v / 1.44) % 2 * 0.83, 1.66) - 0.83)
            ay = abs(np.mod(v, 1.44) - 0.72)
            fret = panel & ((abs(ax - ay) < 0.095) | (ax < 0.095) | (ay < 0.065))
            col[fret] = [182, 151, 93]
            glyph[panel] = byte(":")
            glyph[fret] = byte("#")
            pane[:] = False
        else:
            pane = (abs(u - width * 0.54) < 1.25) & (v > 2.8) & (v < h - 1.0)
    elif kind in ("timber", "moffitt"):
        pane = (
            (v > 0.4)
            & (fv > (0.67 if kind == "moffitt" else 0.36))
            & (abs(axis) < 0.45)
        )
        col[abs(axis) >= 0.45] = [188, 149, 96] if kind == "timber" else [146, 145, 130]
        br *= np.where(fv < 0.22, 0.66, 1)
        bar |= abs(axis - 0.24) < 0.018
    elif kind == "life":
        pane = (abs(axis) < 0.34) & (
            ((v > 2.5) & (v < h * 0.72)) | ((v > h * 0.8) & (v < h - 0.95))
        )
        br *= np.where((v > 2) & (v < h * 0.73), 0.90 + 0.11 * np.cos(axis * 12), 1)
        br *= np.where(abs(v - h * 0.745) < 0.25, 0.64, 1)
    elif kind == "arena":
        pane = (abs(axis) < 0.30) & (v > h * 0.67) & (v < h * 0.87)
    elif kind == "wellman":
        pane = (abs(axis) < 0.24) & (v > h * 0.54) & (v < h * 0.90) | (
            pane & (v < h * 0.36)
        )
        br *= np.where((v < h * 0.5) & (np.mod(v, 0.64) < 0.09), 0.67, 1)
    if kind in ("giannini", "bancroft", "life"):
        br *= np.where(
            (np.mod(v, 0.9) < 0.075) | (v > h - 0.95) & (np.mod(v, 0.44) < 0.15),
            0.77,
            1,
        )
    refl = cloud(u * 0.19, v * 0.17)
    # A continuous reflection runs across adjacent glazing, interrupted by the mullions.
    sky_mix = np.clip(.12 + .60*refl + .26*(fv/story) + .16*v/h,0,1)
    col[pane] = np.array([35,56,59]) + sky_mix[pane,None]**2 * np.array([94,122,132])
    col[pane & bar] = [116, 128, 122]
    glyph[pane] = np.where(sky_mix[pane]>.76,byte("/"),byte(":"))
    glyph[pane & bar] = byte("H")
    return ink(col * br[:, None]), glyph


def architectural_bays(sc, kind, A, B, n, z, h):
    u = unit(B - A)
    length = np.linalg.norm(B - A)
    mid = (A + B) * 0.5
    cream = [219, 210, 188]
    if kind in ("timber", "moffitt") and length > 10:
        for level in range(1, 1 + (3 if kind == "moffitt" else round(h / 4))):
            top = z + h * level / (3 if kind == "moffitt" else round(h / 4))
            sc.solid(mid + n * 0.25, u, length, 1.05, 0.42, cream, top - 0.42)
    if kind == "life" and length > 25:
        count = max(2, round(length / 5.2))
        for t in np.linspace(0.65, length - 0.65, count + 1):
            q = A + t * u + n * 0.30
            sc.solid(q, u, 0.90, 0.85, h * 0.58, cream, z + h * 0.14)
            sc.solid(q, u, 1.30, 1.09, 0.50, cream, z + h * 0.72)
    # Entrance surrounds sit on the entry elevation, even on hillside sites.
    entry = (
        kind == "bancroft"
        and n[0] > 0.85
        and length > 30
        or kind == "giannini"
        and n[0] > 0.8
        and n[1] < -0.25
        and 20 < length < 28
        or kind == "mccone"
        and n[1] < -0.8
        and length > 20
    )
    if entry:
        width = min(length * 0.94, 8)
        if kind == "bancroft":
            width = 4.8
        cap = min(6.4, h * 0.47)
        if kind == "mccone":
            cap = 3.8
        sc.solid(mid + n * 0.12, u, width, 0.56, cap, [77, 81, 78], z)
        for t in (-0.46, 0.46):
            q = mid + width * t * u + n * 1.55
            sc.solid(q, u, 0.95, 1.04, cap, cream, z)
        sc.solid(mid + n, u, width + 0.8, 2.5, 0.55, cream, z + cap)
        if kind == "bancroft":
            door = mid + n * .61
            sc.solid(door, u, 2.9, .24, 4.0, [66, 61, 51], z)
            for side in (-1, 1):
                sc.solid(door + u * side * .68 + n * .15, u, 1.12, .09,
                         1.45, [96, 111, 113], z + 1.42)
                post = mid + u * side * 3.95 + n * 5.5
                foot = sc.z(*post)
                sc.stroke([*post, foot], [*post, foot+3.35], .16, [68, 70, 63], "|")
                sc.solid(post, u, .49, .49, .73, [218, 220, 203], foot+3.29)
                sc.solid(post, u, .61, .61, .15, [69, 73, 66], foot+4.02)
            sc.solid(door+n*.15, u, 2.45, .09, .62, [119, 132, 130], z+3.16)
    if kind == "giannini" and entry:
        q = mid + n * 1.78
        for t in (-7.0, -2.5, 2.5, 7.0):
            pier = q + u * t
            sc.solid(pier, u, 1.38, 1.45, h * 0.77, [226, 217, 196], z)
            sc.solid(pier, u, 1.57, 1.62, 0.48, [239, 227, 202], z + h * 0.76)
            for hh in np.arange(h * 0.64, h * 0.75, 0.47):
                sc.stroke(
                    [*(pier + n * 0.76 - u * 0.43), z + hh],
                    [*(pier + n * 0.76 + u * 0.43), z + hh + 0.21],
                    0.13,
                    [177, 162, 130],
                    "/&",
                )
        for side in [-1, 1]:
            sc.solid(q + u * side * 4.8, u, 4.5, 1.14, 0.6, cream, z + h * 0.60)
        # Raised stone apron, central door and ornament over the middle bay.
        sc.solid(q, u, 4.5, 0.50, 5.1, [67, 78, 74], z)
        sc.solid(q, u, 5.2, 1.5, 0.64, cream, z + 5.1)
        for j in range(14):
            a0 = np.pi * j / 14
            a1 = np.pi * (j + 1) / 14

            def rim(angle):
                v = q + n * 0.71 + u * 2.05 * np.cos(angle)
                return [*v, z + h * 0.83 - 1.42 * np.sin(angle)]

            sc.stroke(rim(a0), rim(a1), 0.18, cream)
    if kind == "wellman" and length < 8 and 0.12 < n[0] < 0.55 and n[1] < -0.75:
        width = 2.3
        q = mid + n * 0.12
        for i in range(12):
            angle = np.pi * i / 11
            tail = q + width * np.cos(angle) * u
            sc.stroke(
                [*tail, z + 3.05 + width * np.sin(angle)],
                [
                    *(tail + 0.37 * np.cos(angle) * u),
                    z + 3.05 + (width + 0.37) * np.sin(angle),
                ],
                0.15,
                cream,
            )
        sc.solid(q, u, width * 1.65, 0.27, 3.45, [79, 89, 83], z)


def porch(sc, center, u, n, z, width, depth):
    trim = [207, 185, 155]
    for side in (-1, 1):
        for at in (0.56, depth - 0.43):
            q = center + side * u * (width * 0.5 - 0.58) + n * at
            sc.solid(q, u, 0.74, 0.70, 3.8, trim, z + 2.5)
            sc.solid(q, u, 1.05, 0.97, 0.37, trim, z + 6.05)
    sc.solid(
        center + n * depth * 0.5, u, width + 0.65, depth + 0.45, 0.5, trim, z + 6.42
    )


def wheeler_front(sc, A, B, n, z, h):
    u = unit(B - A)
    mid = (A + B) / 2
    # A monumental arched opening at either end of the long elevation,
    # a rusticated podium, and the giant order set off the reading bays.
    L = np.linalg.norm(B - A)
    if n[1] < -0.75:
        # Wide flight and seven recessed, round-headed entrance bays.
        for off in np.linspace(-0.288, 0.288, 7):
            q = mid + u * (L * off) + n * 0.39
            r = 1.37
            sc.solid(q, u, r * 2, 0.28, 2.3, [62, 70, 65], z + 0.98)
            for j in range(13):
                t0, t1 = np.pi * j / 13, np.pi * (j + 1) / 13

                def pos(t):
                    return [
                        *(q + u * r * np.cos(t) + n * 0.15),
                        z + 3.28 + r * np.sin(t),
                    ]

                sc.tri(
                    [[*(q + n * 0.15), z + 3.27], pos(t0), pos(t1)],
                    [[0, 0], [1, 0], [1, 1]],
                    "trim",
                    ([65, 76, 73], 0.84),
                )
                sc.stroke(pos(t0), pos(t1), 0.16, [226, 218, 196], "o+")
    for off in (-0.39, 0.39):
        q = mid + u * (L * off) + n * 0.28
        r = 3.5
        for k in range(19):
            lo, hi = np.pi * k / 19, np.pi * (k + 1) / 19

            def point(t, rad):
                return [*(q + u * (rad * np.cos(t))), z + h - 6.6 + rad * np.sin(t)]

            sc.tri(
                [[*q, z + h - 6.6], point(lo, r), point(hi, r)],
                [[0, 0], [1, 0], [1, 1]],
                "trim",
                ([77, 111, 126], 0.93),
            )
            sc.stroke(
                point(lo, r + 0.22), point(hi, r + 0.22), 0.34, [222, 213, 189], "=+"
            )
        sc.solid(q, u, 2 * r, 0.36, 5.4, [78, 109, 123], z + h - 12)
        for dx in (-2.2, 0, 2.2):
            sc.stroke(
                [*(q + u * dx + n * 0.24), z + h - 12],
                [*(q + u * dx + n * 0.24), z + h - 6.6 + np.sqrt(r * r - dx * dx)],
                0.13,
                [169, 173, 162],
                "|",
            )
    for off in np.linspace(-0.30, 0.30, 7):
        q = mid + u * (off * L) + n * 0.42
        for v, w, dh in [(4.25, 1.35, 0.35), (4.60, 1.0, h - 7.6), (h - 3, 1.48, 0.64)]:
            sc.solid(q, u, w, 0.85, dh, [221, 213, 194], z + v)
    sc.solid(mid + n * 0.38, u, L + 0.35, 1.32, 0.42, [223, 216, 194], z + 4.0)


def mapped_doors(sc, b, outer):
    for x, y, main in b.get("doors", []):
        target = np.array([x, y])
        best = None
        for A, B in zip(outer, outer[1:]):
            length = np.linalg.norm(B - A)
            if length < 1.1:
                continue
            u = (B - A) / length
            q = A + u * np.clip((target - A) @ u, 0, length)
            dist = np.linalg.norm(q - target)
            if best is None or dist < best[0]:
                best = (dist, q, u)
        if best is None or best[0] > 1.4:
            continue
        _, q, u = best
        n = np.array([u[1], -u[0]])
        if n @ [NX, NY] < 0:
            continue
        q = q + n * 0.26
        z = sc.z(*q)
        width = 2.58 if main else 1.83
        sc.solid(q, u, width + 0.46, 0.60, 2.98, [175, 169, 150], z)
        q = q + n * 0.33
        sc.solid(q, u, width, 0.16, 2.72, [65, 76, 75], z)
        for side in (-1, 1):
            sc.solid(
                q + u * width * 0.25 * side + n * 0.105,
                u,
                width * 0.40,
                0.08,
                1.49,
                [93, 117, 120],
                z + 0.96,
            )
        sc.solid(q + n * 0.10, u, width + 0.30, 0.46, 0.22, [210, 202, 178], z + 2.79)


def greek_theatre(sc):
    mid = np.array([497.2, 184.7])
    facing = unit(np.array([0.79, 0.61]))
    tangent = np.array([-facing[1], facing[0]])
    z = sc.z(*mid)

    def point(theta, r):
        return mid + r * (facing * np.cos(theta) + tangent * np.sin(theta))

    for sector in range(12):
        start = -np.pi / 2 + sector * np.pi / 12
        for k in range(19):
            r = 16 + k * 1.31
            top = z + 0.44 * k
            arc = np.linspace(start + 0.013, start + np.pi / 12 - 0.013, 4)
            for lo, hi in zip(arc, arc[1:]):
                a, b, c, d = (
                    point(lo, r),
                    point(hi, r),
                    point(hi, r + 1.30),
                    point(lo, r + 1.30),
                )
                sc.quad(
                    [[*a, top], [*b, top], [*c, top], [*d, top]],
                    [[0, 0], [1, 0], [1, 1], [0, 1]],
                    "trim",
                    ([203, 194, 171], 1.03),
                )
                sc.quad(
                    [[*a, top - 0.44], [*b, top - 0.44], [*b, top], [*a, top]],
                    [[0, 0], [1, 0], [1, 1], [0, 1]],
                    "trim",
                    ([155, 150, 132], 0.81),
                )
    stage = mid - facing * 9
    sc.solid(stage + facing * 3, tangent, 41, 12, 0.86, [184, 176, 159], z)
    sc.solid(stage - facing * 2, tangent, 41, 2.6, 10, [198, 187, 161], z)
    for t in np.linspace(-18.9, 18.9, 13):
        q = stage + tangent * t
        sc.solid(q, tangent, 1.12, 1.1, 8.6, [215, 204, 179], z + 0.85)
        sc.solid(q, tangent, 1.64, 1.55, 0.37, [226, 214, 185], z + 9.12)
    sc.solid(stage - facing * 0.8, tangent, 42, 4.35, 1.28, [210, 198, 171], z + 9.44)


def foundation(sc, a, b, wall_bottom):
    """Close dips along a wall without changing its facade pattern or upper elevation."""
    along = b-a
    length = np.linalg.norm(along)
    samples = a + np.linspace(0,1,max(2,math.ceil(length*4)+1))[:,None]*along
    lowest = sc.z(samples[:,0],samples[:,1]).min()
    if lowest >= wall_bottom:
        return
    bottom = lowest-.25
    normal = np.array([along[1],-along[0]])/length
    sc.quad([[*a,bottom],[*b,bottom],[*b,wall_bottom],[*a,wall_bottom]],
            [[0,bottom],[length,bottom],[length,wall_bottom],[0,wall_bottom]],
            "trim",([158,155,141],.69+.29*max(0,normal@SUN)))


def building(sc, b):
    xy = np.array(b["center"])
    height = b["height"]
    style = b["style"]
    z = sc.z(*xy)
    if not sc.inside(1150, *xy, z):
        return
    if b["name"] == "Hearst Greek Theatre":
        greek_theatre(sc)
        return
    outer = np.array(b["rings"][0])
    mapped_doors(sc, b, outer)
    poly = Polygon(outer, b["rings"][1:])
    if b["name"] == "Undergraduate Academic Building" and "wing" not in b:
        for indices, levels, ht in [([0, 1, 2, 3], 5, 19.8), ([0, 3, 4, 5], 3, 12.2)]:
            wing = Polygon(outer[indices])
            model = dict(
                b,
                wing=True,
                levels=levels,
                height=ht,
                rings=[list(orient(wing).exterior.coords)],
                lower=None,
            )
            building(sc, model)
        return
    rect = np.array(poly.minimum_rotated_rectangle.exterior.coords)[:4]
    a = unit(rect[1] - rect[0])
    d = unit(rect[2] - rect[1])
    sz1 = np.linalg.norm(rect[1] - rect[0])
    sz2 = np.linalg.norm(rect[2] - rect[1])
    if sz1 < sz2:
        a, d, sz1, sz2 = d, a, sz2, sz1
    rcenter = rect.mean(0)
    kind = FACADE.get(b["name"])
    tower = style == "tower"
    doe = style == "doe"
    vic = style == "victorian"
    wallH = (
        80
        if tower
        else height - 3.5
        if style == "gateway"
        else height - 2.0
        if vic
        else height
    )
    if kind == "arena":
        wallH = 14.2
    if b["name"] == "Cupola of the Old Chemistry Building":
        U = np.array([0.96, 0.28])
        sc.solid(xy, U, 3.1, 3.1, 0.51, [176, 162, 138], z)
        sc.solid(xy, U, 2.65, 2.65, 1.9, [192, 185, 161], z + 0.50)
        for direction in (U, -U, np.array([-U[1], U[0]]), np.array([U[1], -U[0]])):
            cross = np.array([-direction[1], direction[0]])
            q = xy + direction * 1.34
            sc.solid(q, cross, 1.50, 0.18, 1.32, [85, 93, 83], z + 0.78)
            for dz in np.arange(0.86, 2.04, 0.22):
                sc.stroke(
                    [*(q - cross * 0.79 + direction * 0.13), z + dz],
                    [*(q + cross * 0.79 + direction * 0.13), z + dz],
                    0.10,
                    [158, 158, 135],
                    "=",
                )
            sc.tri(
                [
                    [*(xy + direction * 1.67 - cross * 1.67), z + 2.41],
                    [*(xy + direction * 1.67 + cross * 1.67), z + 2.41],
                    [*xy, z + 4.17],
                ],
                [[0, 0], [3, 0], [1.5, 2]],
                "roof",
                ([110, 117, 102], 0.83 + 0.21 * max(0, direction @ SUN)),
            )
        return
    opening = (9.0 if style == "gateway" else 3.8) if b.get("lower") is not None else 0
    # At street level only the actual piers / wings touch the pavement.
    # The same cut polygons define collision and the two interior jamb walls.
    if opening:
        bases = [orient(Polygon(r[0], r[1:])) for r in b["lower"]]
        for base in bases:
            for ring in [base.exterior, *base.interiors]:
                for A, B in zip(ring.coords, list(ring.coords)[1:]):
                    A, B = np.array(A), np.array(B)
                    L = np.linalg.norm(B - A)
                    if L < 0.02:
                        continue
                    normal = np.array([B[1] - A[1], A[0] - B[0]]) / L
                    low = min(z, sc.z(*A), sc.z(*B)) - 0.35
                    foundation(sc,A,B,low)
                    pts = [[*A, low], [*B, low], [*B, z + opening], [*A, z + opening]]
                    sc.quad(
                        pts,
                        [[0, low - z], [L, low - z], [L, opening], [0, opening]],
                        "glass" if style == "gateway" else "trim",
                        (0, 0.84, height)
                        if style == "gateway"
                        else ([167, 160, 143], 0.74),
                    )
        from shapely.ops import unary_union

        overhead = poly.difference(unary_union(bases))
        if style == "gateway":
            # Longitudinal strips give the canopy a shallow raised soffit in the
            # middle and a continuous, illuminated lip at the southern portal.
            def lane_x(y):
                return -339.84 - (y - 201.44) * 0.064

            def soffit(q):
                cross = abs(q[0] - lane_x(q[1]))
                flare = np.clip((214 - q[1]) / 13, 0, 1)
                return z + opening - 2.45 * min(1, cross / (5.6 + 2.65 * flare)) ** 2

            for at in np.arange(-11, 11, 0.68):
                slab = Polygon(
                    [
                        (lane_x(y) + off, y)
                        for off, y in [
                            (at, 180),
                            (at + 0.68, 180),
                            (at + 0.68, 280),
                            (at, 280),
                        ]
                    ]
                )
                for piece in polygons(overhead.intersection(slab)):
                    for tri in constrained_delaunay_triangles(piece).geoms:
                        pts = np.array(tri.exterior.coords)[:3]
                        sc.tri(
                            [[*q, soffit(q)] for q in pts],
                            pts,
                            "trim",
                            ([191, 168, 132], 0.88),
                        )
                    boundary = piece.boundary.intersection(poly.boundary)
                    for edge in getattr(boundary, "geoms", [boundary]):
                        if edge.geom_type != "LineString":
                            continue
                        for a0, b0 in zip(edge.coords, list(edge.coords)[1:]):
                            sc.quad(
                                [
                                    [*a0, soffit(a0)],
                                    [*b0, soffit(b0)],
                                    [*b0, z + opening],
                                    [*a0, z + opening],
                                ],
                                [[0, 0], [1, 0], [1, 1], [0, 1]],
                                "trim",
                                ([210, 208, 190], 0.88),
                            )
                            sc.stroke(
                                [*a0, soffit(a0)],
                                [*b0, soffit(b0)],
                                0.15,
                                [233, 221, 195],
                                "=-",
                            )
        else:
            for tri in constrained_delaunay_triangles(overhead).geoms:
                pts = np.array(tri.exterior.coords)[:3]
                sc.tri(
                    [[*q, z + opening] for q in pts],
                    pts,
                    "flat",
                    ([145, 131, 110], 0.83),
                )
    for ring in b["rings"]:
        offset = 0
        for A, B in zip(ring, ring[1:]):
            A, B = np.array(A), np.array(B)
            vec = B - A
            length = np.linalg.norm(vec)
            if length < 0.03:
                continue
            u = vec / length
            n = np.array([u[1], -u[0]])
            offset += length
            if n @ [NX, NY] < -0.001:
                continue
            z0 = min(sc.z(*A), sc.z(*B), z) - 0.45
            if opening:
                z0 = z + opening
            else:
                foundation(sc,A,B,z0)
            day = max(0, n @ SUN)
            br = 0.74 + 0.29 * day
            front = doe and n[1] > 0.8 and length > 40
            sc.quad(
                [[*A, z0], [*B, z0], [*B, z + wallH], [*A, z + wallH]],
                [[0, z0 - z], [length, z0 - z], [length, wallH], [0, wallH]],
                "glass" if style == "gateway" else "facade" if kind else "wall",
                (offset - length, br, height)
                if style == "gateway"
                else (
                    length,
                    wallH,
                    br,
                    kind,
                    3 if kind == "moffitt" else b["levels"],
                    n,
                )
                if kind
                else (length, wallH, br, style, b["id"] % 733, b["levels"], front),
            )
            if kind:
                architectural_bays(sc, kind, A, B, n, z, wallH)
            if front:
                # Paired end pilasters and fluted Corinthian columns standing clear of the glazing.
                bays = round(length / 7.25)
                col = [233, 223, 199]
                for t in np.linspace(0.60, length - 0.60, bays + 1):
                    pos = A + u * t + n * 0.82
                    sc.solid(pos, u, 1.65, 1.65, 0.42, col, z + 4.85)
                    # A many-sided shaft produces actual relief and self shading.
                    sides = 12
                    for j in range(sides):
                        e = np.array(
                            [
                                math.cos(j * math.tau / sides),
                                math.sin(j * math.tau / sides),
                            ]
                        )
                        f = np.array(
                            [
                                math.cos((j + 1) * math.tau / sides),
                                math.sin((j + 1) * math.tau / sides),
                            ]
                        )
                        norm = unit(e + f)
                        if norm @ [NX, NY] < 0:
                            continue
                        pts = [
                            [*(pos + e * 0.65), z + 5.25],
                            [*(pos + f * 0.65), z + 5.25],
                            [*(pos + f * 0.53), z + 15.5],
                            [*(pos + e * 0.53), z + 15.5],
                        ]
                        sc.quad(
                            pts,
                            [[0, 0], [1, 0], [1, 12], [0, 12]],
                            "trim",
                            (
                                col,
                                0.76 + 0.36 * max(0, norm @ SUN) + 0.10 * (j % 2),
                            ),
                        )
                    for h, w, hgt in [
                        (5.17, 1.55, 0.3),
                        (15.45, 1.48, 0.42),
                        (15.86, 1.72, 0.48),
                        (16.30, 1.94, 0.38),
                    ]:
                        sc.solid(pos, u, w, w, hgt, col, z + h)
                    for side in (-1, 1):
                        q = pos + u * side * 0.70 + n * 0.49
                        sc.stroke(
                            [*q, z + 15.78],
                            [*(q + u * 0.12 * side), z + 16.16],
                            0.25,
                            [198, 185, 157],
                            "@&",
                        )
                for h, w, c0 in [
                    (16.68, 2.08, [166, 157, 138]),
                    (17.04, 2.22, [192, 184, 159]),
                    (18.98, 2.1, [160, 156, 139]),
                    (19.45, 2.55, [205, 196, 169]),
                ]:
                    sc.solid(
                        (A + B) / 2 + n * 0.24, u, length + 0.8, w, 0.37, c0, z + h
                    )
                # Stone podium and a broad flight to the reading room.
                sc.solid(
                    (A + B) / 2 + n * 0.71,
                    u,
                    length + 1.15,
                    1.95,
                    0.44,
                    [159, 154, 142],
                    z,
                )
                for step in range(8):
                    dist = 1.83 + (7 - step) * 0.46
                    sc.solid(
                        (A + B) / 2 + n * dist,
                        u,
                        length * 0.36,
                        0.50,
                        0.064 * (step + 1),
                        [171, 164, 148],
                        z,
                    )
            if b["name"] == "Wheeler Hall" and length > 55:
                wheeler_front(sc, A, B, n, z, wallH)
            if vic and length > 19 and n[0] < -0.55:
                porch(sc, (A + B) / 2, u, n, z, 7.5, 3.15)
    if style == "gateway":
        north_court = outer[3:14]
        for level in range(1, 5):
            h0 = z + level * 4.6
            lip = [0.85, 2.8, 1.15, 3.6, 1.45][level - 1]
            for A, B in [
                *zip(north_court, north_court[1:]),
                *zip(outer[16:-1], outer[17:]),
            ]:
                delta = unit(B - A)
                n = np.array([delta[1], -delta[0]])

                def extension(q):
                    return (
                        np.array([-0.08, 1.0 if A[0] < -320 else -1.0])
                        * lip
                        * (0.35 + 1.6 * np.exp(-(((q[0] + 344) / 8.6) ** 2)))
                    )

                if A[0] > -320 and h0 < z + opening:
                    continue
                aa, bb = A + extension(A), B + extension(B)
                sc.quad(
                    [[*A, h0], [*B, h0], [*bb, h0], [*aa, h0]],
                    [[0, 0], [1, 0], [1, 1], [0, 1]],
                    "trim",
                    ([208, 204, 187], 1.0),
                )
                sc.quad(
                    [[*aa, h0], [*bb, h0], [*bb, h0 - 0.48], [*aa, h0 - 0.48]],
                    [[0, 0], [1, 0], [1, 1], [0, 1]],
                    "trim",
                    ([202, 195, 173], 0.83),
                )
                sc.stroke([*aa, h0], [*bb, h0], 0.14, [240, 229, 204], "=-")
    if b["name"] == "Sproul Hall":
        U = unit(np.array([-0.146, 0.989]))
        N = np.array([-U[1], U[0]])
        q = np.array([92.4, -269.7])
        stone = [230, 222, 199]
        for offset in np.linspace(-8.5, 8.5, 6):
            pos = q + U * offset + N * 2.2
            for h0, width, dh in [
                (1.15, 1.45, 0.5),
                (1.65, 1.08, 8.55),
                (10.2, 1.55, 0.62),
            ]:
                sc.solid(pos, U, width, width, dh, stone, z + h0)
        sc.solid(q + N * 1.0, U, 20.8, 4.4, 1.05, stone, z + 10.82)
        sc.tri(
            [
                [*(q - U * 10.5 + N * 3.15), z + 11.86],
                [*(q + U * 10.5 + N * 3.15), z + 11.86],
                [*(q + N * 3.15), z + 14.3],
            ],
            [[0, 0], [21, 0], [10.5, 2.4]],
            "trim",
            (stone, 1.02),
        )
    if doe:
        U = unit(np.array([0.959, 0.282]))
        N = np.array([-U[1], U[0]])
        O = np.array([-0.07, 49.12])
        L = 69.19
        D = 20.5

        def P(u, n, h):
            return [*(O + U * u + N * n), z + h]

        # The long roof ridge runs parallel to the north colonnade.
        poly = poly.difference(
            Polygon(
                [
                    P(u, n, 0)[:2]
                    for u, n in [(-0.3, 0.4), (L + 0.3, 0.4), (L + 0.3, -D), (-0.3, -D)]
                ]
            )
        )
        for near, far in [(0, -D / 2), (-D, -D / 2)]:
            sc.quad(
                [
                    P(-0.3, near, height),
                    P(L + 0.3, near, height),
                    P(L + 0.3, far, height + 4.1),
                    P(-0.3, far, height + 4.1),
                ],
                [[0, 0], [L, 0], [L, D / 2], [0, D / 2]],
                "roof",
                ([192, 117, 81], 0.93 if near == 0 else 0.68),
            )
        for t in (0, L):
            pp = [
                P(t, 0.22, height),
                P(t, -D - 0.22, height),
                P(t, -D * 0.5, height + 4.14),
            ]
            sc.tri(pp, [[0, 0], [D, 0], [D / 2, 4]], "trim", ([165, 163, 153], 1.05))
            for j in [0, 1]:
                sc.stroke(pp[j], pp[2], 0.30, [185, 180, 159], "=+")
        # Paired stone balustrades overlook the lawn and frame an open central stair.
        for start, end in [(1.2, 24.0), (45.3, 68.1)]:
            n = 14.3
            q = O + N * n + U * (start + end) / 2
            zrail = sc.z(*q)
            sc.solid(q, U, end - start, 0.53, 0.28, [146, 143, 134], zrail)
            sc.solid(q, U, end - start, 0.59, 0.23, [194, 185, 161], zrail + 1.04)
            for t in np.arange(start, end, 0.96):
                q = O + N * n + U * t
                sc.stroke(
                    [*q, zrail + 0.23], [*q, zrail + 1.12], 0.18, [168, 166, 147], "I8"
                )
            for t in [start, (start + end) / 2, end]:
                q = O + N * n + U * t
                sc.solid(q, U, 0.93, 0.90, 1.31, [157, 155, 144], zrail)
                sc.solid(q, U, 1.06, 1.03, 0.15, [209, 196, 165], zrail + 1.31)
    pitched = style in ("doe", "classical", "victorian", "brick", "tower") or (
        style == "stucco" and sz2 < 30
    )
    # Cropping a hip meant for a rectangle against a concave footprint left
    # unsupported roof edges. Use continuous parapets for those plans.
    pitched = pitched and (
        tower or vic or (not doe and poly.area / max(1, sz1 * sz2) > 0.88)
    )
    if (
        kind
        in (
            "starr",
            "moffitt",
            "giannini",
            "bancroft",
            "life",
            "timber",
            "mccone",
            "arena",
        )
        or b["name"] == "Wheeler Hall"
    ):
        pitched = False
    if b.get("upper") or kind in (
        "frame",
        "ribbon",
        "concrete",
        "redtile",
        "blue",
        "garage",
        "rotunda",
    ):
        pitched = False
    rH = (
        13.6
        if tower
        else min(sz2 * 0.23, 7.1)
        if doe
        else min(sz2 * 0.28, 6.4)
        if pitched
        else 0
    )
    if (
        b.get("heightSource") == "lidar roof"
        and pitched
        and b.get("roofSamples")
        and not vic
    ):
        rH = min(rH, max(0.70, float(b["roofSamples"][2]) - z - wallH))
    col = (
        [238, 233, 216]
        if tower
        else [128, 105, 88]
        if doe
        else [84, 88, 100]
        if vic
        else [180, 111, 80]
        if pitched
        else [178, 178, 166]
    )
    if not (tower or vic or doe or style == "gateway" or kind == "timber"):
        # Robust sample of roof pixels inside the footprint, away from canopies.
        from shapely import contains_xy

        x0, y0, x1, y1 = poly.bounds
        gy, gx = np.mgrid[
            max(SOUTH, int(y0)) : min(SOUTH + H, int(y1) + 1) : 2,
            max(WEST, int(x0)) : min(WEST + W, int(x1) + 1) : 2,
        ]
        pix = sc.aerial[gy - SOUTH, gx - WEST].astype(float)
        keep = (
            contains_xy(poly, gx, gy)
            & (pix[..., 0] >= pix[..., 1] - 3)
            & (pix.mean(axis=2) > 76)
        )
        if keep.sum() > 8:
            observed = np.median(pix[keep], axis=0)
            col = np.clip(observed * 0.84 + 39, 85, 219)
    ztop = z + wallH
    if kind == "starr":
        door = np.array([-0.52, 174.44])
        landing = np.array([6.1, 176.24])
        u = unit(landing - door)
        n = np.array([-u[1], u[0]])
        base = sc.z(*landing)
        sc.solid(
            (door + landing) * 0.5,
            u,
            np.linalg.norm(landing - door) + 0.65,
            3.96,
            0.46,
            [197, 192, 177],
            base + 3.18,
        )
        for t in (0.12, 0.58, 0.96):
            for side in (-1, 1):
                q = door + (landing - door) * t + n * 1.76 * side
                sc.stroke([*q, base], [*q, base + 3.18], 0.105, [133, 149, 148], "|")
        for side in (-1, 1):
            e = n * 1.76 * side
            sc.stroke(
                [*(door + e), base + 1.06],
                [*(landing + e), base + 1.06],
                0.125,
                [161, 175, 170],
                "=",
            )
    if b["name"] == "Valley Life Sciences Building":
        mid = np.array([-115.55, -38.84])
        U = unit(np.array([-0.29, 0.96]))
        N = np.array([U[1], -U[0]])
        mid = mid + N * 1.25
        base = sc.z(*mid)
        sc.solid(mid, U, 4.4, 1.0, 12.9, [65, 75, 74], base)
        for side in [-1, 1]:
            q = mid + U * side * 2.69
            sc.solid(q, U, 1.12, 1.28, 13.38, [223, 216, 195], base)
        sc.solid(mid, U, 7.65, 1.55, 0.79, [222, 216, 194], base + 13.38)
        for h in np.arange(4.6, 12.9, 0.97):
            for side in [-1, 1]:
                sc.stroke(
                    [*(mid + U * side * 1.85 + N * 0.58), base + h],
                    [*(mid + U * side * 0.84 + N * 0.58), base + h + 0.66],
                    0.09,
                    [152, 149, 125],
                    "/",
                )
    if kind == "wellman":
        # The south rotunda is inscribed in the segmented OSM apse.
        center = np.array([-241.8, 117.4])
        base_radius = 10.8
        for angle in np.linspace(0, math.tau, 49)[:-1]:
            direction = np.array([np.cos(angle), np.sin(angle)])
            following = np.array(
                [np.cos(angle + math.tau / 48), np.sin(angle + math.tau / 48)]
            )
            p0, p1 = center + direction * base_radius, center + following * base_radius
            q0, q1 = center + direction * 3.9, center + following * 3.9
            sc.quad(
                [
                    [*p0, ztop + 0.3],
                    [*p1, ztop + 0.3],
                    [*q1, ztop + 2.55],
                    [*q0, ztop + 2.55],
                ],
                [[0, 0], [1, 0], [1, 7], [0, 7]],
                "roof",
                ([158, 89, 62], 0.82 + 0.28 * max(0, direction @ SUN)),
            )
            sc.stroke(
                [*p0, ztop + 0.26], [*p1, ztop + 0.26], 0.29, [141, 145, 127], "=-"
            )
            sc.tri(
                [[*q0, ztop + 2.55], [*q1, ztop + 2.55], [*center, ztop + 3.44]],
                [[0, 0], [1, 0], [0, 1]],
                "trim",
                ([120, 131, 113], 0.93),
            )
    if kind == "arena":
        entry = np.array([-155.4, -289.6])
        U = unit(np.array([-0.16, 0.99]))
        N = np.array([U[1], -U[0]])
        base = sc.z(*entry)
        # Four stone piers frame three deep portals, below the broad dark eave.
        for k in [-1, 0, 1]:
            q = entry + U * k * 5.7 + N * 1.45
            sc.solid(q, U, 4.9, 0.42, 10.9, [94, 87, 75], base)
            sc.solid(q + N * 0.26, U, 3.3, 0.23, 4.9, [125, 100, 75], base)
        for k in [-1.5, -0.5, 0.5, 1.5]:
            q = entry + U * k * 5.7 + N * 2.8
            sc.solid(q, U, 1.30, 2.8, 12.1, [225, 217, 197], base)
        sc.solid(entry + N * 2.7, U, 19.6, 3.3, 1.35, [216, 207, 187], base + 12.1)
        sc.solid(entry + N * 2.6, U, 21.2, 4.3, 0.45, [84, 90, 86], base + 13.45)
        panel = entry + N * 4.38
        lo, hi = panel - U * 7.4, panel + U * 7.4
        sc.quad(
            [
                [*lo, base + 12.46],
                [*hi, base + 12.46],
                [*hi, base + 13.25],
                [*lo, base + 13.25],
            ],
            [[0, 0], [14.8, 0], [14.8, 0.79], [0, 0.79]],
            "inscribed",
            (HAAS_NAME, 14.8, 0.79),
        )
        for side in [-1, 1]:
            q = entry + U * 12.2 * side + N * 2
            # Square glass-block lights flank the recessed east portals.
            for bottom, width, height0 in [(1.85, 3.6, 3.1), (8.0, 2.2, 3.65)]:
                sc.solid(q, U, width, .57, height0, [153, 162, 151], base + bottom)
                face = q + N * .33
                for off in np.linspace(-width/2, width/2, round(width/.55)+1):
                    p = face + U * off
                    sc.stroke([*p, base+bottom], [*p, base+bottom+height0],
                              .09, [95, 100, 92], "|")
                for level in np.linspace(bottom, bottom+height0, round(height0/.55)+1):
                    sc.stroke([*(face-U*width/2), base+level], [*(face+U*width/2), base+level],
                              .09, [110, 115, 103], "-")
        # Raised arena volume behind the lower historic entrance walls.
        sc.solid(xy, a, 84, 58, 4.3, [174, 171, 154], ztop)
        for side in (-1, 1):
            normal = d * side
            rim = xy + normal * 29
            ridge = xy + normal * 5
            corners = [rim - a * 42, rim + a * 42, ridge + a * 42, ridge - a * 42]
            sc.quad(
                [[*q, z + hh] for q, hh in zip(corners, [18.5, 18.5, height, height])],
                [[0, 0], [84, 0], [84, 24], [0, 24]],
                "flat",
                ([166, 174, 171], 0.84 + 0.14 * max(0, normal @ SUN)),
            )
            for end in (-1, 1):
                q = xy + a * end * 42
                sc.tri(
                    [
                        [*(q + normal * 29), z + 18.5],
                        [*(q + normal * 5), z + 18.5],
                        [*(q + normal * 5), z + height],
                    ],
                    [[0, 0], [24, 0], [24, 8]],
                    "trim",
                    ([182, 182, 168], 0.87),
                )
        sc.solid(xy, a, 84, 10, height - 18.5, [177, 181, 174], z + 18.5)

    if style == "gateway":
        for pent in polygons(poly.buffer(-2.65, join_style="round")):
            for tri in constrained_delaunay_triangles(pent).geoms:
                pts = np.array(tri.exterior.coords)[:3]
                sc.tri(
                    [[*q, z + height] for q in pts],
                    pts,
                    "flat",
                    ([213, 212, 195], 1.04),
                )
            for A, B in zip(pent.exterior.coords, list(pent.exterior.coords)[1:]):
                A, B = np.array(A), np.array(B)
                L = np.linalg.norm(B - A)
                sc.quad(
                    [[*A, ztop], [*B, ztop], [*B, z + height], [*A, z + height]],
                    [[0, 0], [L, 0], [L, 3.5], [0, 3.5]],
                    "glass",
                    (0, 1.08, 3.5),
                )
                sc.stroke(
                    [*A, z + height], [*B, z + height], 0.22, [222, 218, 199], "=+"
                )
    half = np.array([sz1, sz2]) * 0.5

    def world(q):
        return rcenter + a * q[0] + d * q[1]

    def roofz(q):
        if tower:
            return rH * max(0, 1 - max(abs(q[0] / half[0]), abs(q[1] / half[1])))
        return rH * np.clip(
            min(half[0] - abs(q[0]), half[1] - abs(q[1])) / max(half[1], 0.01), 0, 1
        )

    if doe:
        rH = 0  # The north reading-room ridge is already modeled.
    if vic:
        rH = 4.0
        inset = poly.buffer(-1.55, join_style="mitre")
        for face in constrained_delaunay_triangles(poly.difference(inset)).geoms:
            pts = np.array(face.exterior.coords)[:3]
            elevations = [
                ztop + rH * min(1, poly.boundary.distance(Point(q)) / 1.55) for q in pts
            ]
            sc.tri(
                [[*q, h] for q, h in zip(pts, elevations)],
                pts,
                "roof",
                ([89, 99, 110], 1.0),
            )
        for face in constrained_delaunay_triangles(inset).geoms:
            pts = np.array(face.exterior.coords)[:3]
            sc.tri([[*q, ztop + rH] for q in pts], pts, "flat", ([130, 135, 138], 1.0))
    elif rH > 0.1:
        mid = 0 if tower else half[0] - half[1]
        e, f = half
        sections = [
            [(-e, -f), (e, -f), (mid, 0), (-mid, 0)],
            [(e, -f), (e, f), (mid, 0)],
            [(e, f), (-e, f), (-mid, 0), (mid, 0)],
            [(-e, f), (-e, -f), (-mid, 0)],
        ]
        for i, sec in enumerate(sections):
            geom = poly.intersection(Polygon([world(q) for q in sec]).buffer(0.003))
            # Where a clipped hip meets a recessed wall, close the exposed
            # vertical edge between the wall cornice and the sloped plane.
            if geom.is_empty:
                continue
            border = poly.boundary.intersection(Polygon([world(q) for q in sec]))
            for line in getattr(border, "geoms", [border]):
                if line.geom_type != "LineString":
                    continue
                for A, B in zip(line.coords, list(line.coords)[1:]):
                    pair = np.array([A, B]) - rcenter
                    heights = [roofz(q) for q in np.stack([pair @ a, pair @ d], axis=1)]
                    if max(heights) < 0.13:
                        continue
                    sc.quad(
                        [
                            [*A, ztop],
                            [*B, ztop],
                            [*B, ztop + heights[1]],
                            [*A, ztop + heights[0]],
                        ],
                        [[0, 0], [1, 0], [1, 1], [0, 1]],
                        "trim",
                        ([179, 170, 151], 0.87),
                    )
            for tg in constrained_delaunay_triangles(geom).geoms:
                pts = np.array(tg.exterior.coords)[:3]
                uv = np.stack([(pts - rcenter) @ a, (pts - rcenter) @ d], axis=1)
                zv = [ztop + roofz(q) for q in uv]
                normal = [-d, a, d, -a][i]
                br = 0.75 + 0.34 * max(0, normal @ SUN)
                sc.tri([[*p, h] for p, h in zip(pts, zv)], uv, "roof", (col, br))
        if tower:
            # Corner pinnacles break the outline between the belfry and marble spire.
            for sx in (-1, 1):
                for sy in (-1, 1):
                    corner = world((sx * (half[0] - .4), sy * (half[1] - .4)))
                    sc.solid(corner, a, .85, .85, 1.15, [210, 208, 197], ztop)
                    for axis, side in ((a,d), (d,-a), (-a,-d), (-d,a)):
                        base = corner + side * .47
                        sc.tri([[*(base-axis*.47), ztop+1.15], [*(base+axis*.47), ztop+1.15],
                                [*corner, ztop+2.6]], [[0,0],[1,0],[.5,2]], "trim",
                               ([227,225,213], .77 + .25 * max(0, side @ SUN)))
            sc.stroke(
                [*rcenter, ztop + rH - 0.5],
                [*rcenter, ztop + rH + 1.0],
                0.16,
                [236, 207, 157],
                "+i",
            )
    else:
        for face in constrained_delaunay_triangles(poly).geoms:
            tri = np.array(face.exterior.coords)[:3]
            sc.tri([[*p, ztop] for p in tri], tri, "flat", (col, 1.0))
        for ring in [poly.exterior] if poly.geom_type == "Polygon" else []:
            for A, B in zip(ring.coords, list(ring.coords)[1:]):
                sc.stroke(
                    [*A, ztop + 0.18], [*B, ztop + 0.18], 0.24, [209, 205, 191], "=+"
                )
        if b["name"] in (
            "Sproul Hall",
            "Dwinelle Hall",
            "Wheeler Hall",
            "Doe Memorial Library",
        ):
            inner = poly.buffer(-2.8, join_style="mitre")
            belt = poly.difference(inner)
            for face in constrained_delaunay_triangles(belt).geoms:
                tri = np.array(face.exterior.coords)[:3]
                pts = [
                    [
                        *q,
                        ztop + 0.16 + 0.28 * min(2.8, poly.boundary.distance(Point(q))),
                    ]
                    for q in tri
                ]
                sc.tri(pts, tri, "roof", ([181, 115, 83], 1.02))
        if b["name"] == "Wheeler Hall":
            sc.solid(rcenter, a, sz1 * 0.60, sz2 * 0.60, 2.25, [212, 211, 198], ztop)
    for volume in b.get("upper", []):
        mass = orient(Polygon(volume["rings"][0], volume["rings"][1:]))
        rise = volume["rise"]
        high = ztop + rise
        for tri in constrained_delaunay_triangles(mass).geoms:
            pts = np.array(tri.exterior.coords)[:3]
            sc.tri([[*q, high] for q in pts], pts, "flat", (col, 1.02))
        for ring in [mass.exterior, *mass.interiors]:
            for a0, b0 in zip(ring.coords, list(ring.coords)[1:]):
                A, B = np.array(a0), np.array(b0)
                u = unit(B - A)
                n = np.array([u[1], -u[0]])
                if n @ [NX, NY] < 0:
                    continue
                length = np.linalg.norm(B - A)
                day = 0.75 + 0.29 * max(0, n @ SUN)
                sc.quad(
                    [[*A, ztop], [*B, ztop], [*B, high], [*A, high]],
                    [[0, 0], [length, 0], [length, rise], [0, rise]],
                    "facade",
                    (
                        length,
                        rise,
                        day,
                        kind or "concrete",
                        max(1, round(rise / 3.65)),
                        n,
                    ),
                )
                sc.stroke([*A, high], [*B, high], 0.15, [201, 199, 186], "=-")
    if vic:
        # South Hall's Second Empire silhouette: steep mansard skirts, dormers,
        # chimney stacks, and a projecting central pavilion with a raised cap.
        for side in [-1, 1]:
            N = d * side
            for m in [-0.38, -0.22, -0.08, 0.08, 0.22, 0.38]:
                pos = rcenter + a * (sz1 * m) + N * (sz2 * 0.459)
                if not poly.buffer(1).covers(
                    Polygon(
                        [
                            pos + a * i + d * j
                            for i, j in [
                                (-0.6, -0.4),
                                (0.6, -0.4),
                                (0.6, 0.4),
                                (-0.6, 0.4),
                            ]
                        ]
                    )
                ):
                    continue
                sc.solid(pos, a, 1.95, 1.45, 2.15, [153, 130, 115], ztop + 1.0)
                q = pos + N * 0.75
                sc.solid(q, a, 1.05, 0.12, 1.45, [93, 125, 137], ztop + 1.25)
                sc.solid(pos, a, 2.49, 1.84, 0.41, [115, 112, 108], ztop + 3.12)
                tip = [*pos, ztop + 4.02]
                for side2 in [-1, 1]:
                    sc.tri(
                        [
                            [*(pos - a * 1.24 + N * 0.91 * side2), ztop + 3.51],
                            [*(pos + a * 1.24 + N * 0.91 * side2), ztop + 3.51],
                            tip,
                        ],
                        [[0, 0], [2.48, 0], [1.24, 1]],
                        "roof",
                        ([95, 103, 117], 1.07),
                    )
        for m in (-0.29, 0.28):
            q = rcenter + a * m * sz1
            sc.solid(q, a, 1.38, 1.2, 2.95, [157, 98, 78], ztop + rH - 0.2)
            sc.solid(q, a, 1.62, 1.4, 0.31, [188, 148, 113], ztop + rH + 2.70)
        sc.solid(rcenter, a, 5.1, 4.4, 1.1, [111, 110, 112], ztop + rH - 0.23)
        for side in (-1, 1):
            p = rcenter + d * side * 2.25
            sc.tri(
                [
                    [*(p - a * 2.60), ztop + rH + 0.87],
                    [*(p + a * 2.60), ztop + rH + 0.87],
                    [*rcenter, ztop + rH + 3.2],
                ],
                [[0, 0], [5, 0], [2.5, 2.5]],
                "roof",
                ([100, 107, 117], 0.96),
            )
    if tower:
        for h, dh, m, col0 in [
            (1.6, 0.48, 0.48, [200, 191, 169]),
            (59.8, 0.36, 0.46, [188, 183, 166]),
            (69.0, 0.55, 0.68, [205, 199, 180]),
            (78.42, 0.54, 0.56, [201, 195, 177]),
            (79.4, 0.65, 0.78, [211, 205, 186]),
        ]:
            sc.solid(rcenter, a, sz1 + m, sz2 + m, dh, col0, z + h)
    if doe:
        # Two low glazed light wells flank the terrace approach.
        U = np.array([0.959, 0.282])
        N = np.array([-0.282, 0.959])
        for position in (8, 57):
            pos = np.array([-0.07, 49.12]) + U * position + N * 10.9
            base = sc.z(*pos)
            sc.solid(pos, U, 8.4, 3.7, 0.50, [132, 136, 132], base)
            for side in [-1, 1]:
                M = pos + N * side * 1.72
                pc = [
                    [*(M - U * 4), base + 0.50],
                    [*(M + U * 4), base + 0.50],
                    [*(pos + U * 4), base + 1.35],
                    [*(pos - U * 4), base + 1.35],
                ]
                sc.quad(
                    pc,
                    [[0, 0], [8, 0], [8, 2], [0, 2]],
                    "trim",
                    ([101, 139, 143], 0.89 if side == 1 else 0.66),
                )
                for off in np.linspace(-4, 4, 12):
                    sc.stroke(
                        [*(M + U * off), base + 0.56],
                        [*(pos + U * off), base + 1.43],
                        0.10,
                        [172, 170, 151],
                        "/+",
                    )


def vegetation(sc):
    """Reconstruct measured crown volumes from sparse, height-filtered lidar returns."""
    trees = np.array(sc.world["trees"])
    vox = np.load(DATA / "canopy.npz")
    v = vox["xyz"].astype("f") * 0.01
    ids = vox["tree"].astype(int)
    u, y, dep = project(*v.T)
    ok = (
        (u > sc.x0 - 8)
        & (u < sc.x0 + sc.ww + 8)
        & (y > sc.y0 - 9)
        & (y < sc.y0 + sc.hh + 8)
    )
    ids = ids[ok]
    v = v[ok]
    u = u[ok]
    y = y[ok]
    dep = dep[ok]
    loc = vox["local_top"][ok].astype("f")
    order = np.argsort(dep)
    ids = ids[order]
    v = v[order]
    u = u[order]
    y = y[order]
    dep = dep[order]
    loc = loc[order]
    seen = np.unique(ids)
    for ind in seen:
        sc.stem = ind
        x0, y0, height, kind = trees[ind]
        z0 = sc.z(x0, y0)
        rng = np.random.default_rng(681 + int(ind))
        if not sc.inside(height * 6 + 15, x0, y0, z0):
            continue
        # Boles and lower boughs connect measured crowns to their estimated stem.
        lean = rng.uniform(-0.6, 0.6, 2)
        base = np.array([x0, y0])
        trunk = base + lean
        bark = (
            [188, 187, 163]
            if kind == 5
            else [123, 123, 109]
            if kind == 2
            else [107, 99, 88]
        )
        sc.stroke(
            [*base, z0],
            [*trunk, z0 + height * 0.58],
            max(0.21, min(0.66, height * 0.023)),
            bark,
            "!l/|",
            0.16,
        )
        for k in range(4):
            angle = rng.uniform(0, math.tau)
            direction = np.array([math.cos(angle), math.sin(angle)])
            branch = trunk + direction * min(height * 0.22, 4.3)
            hh = height * rng.uniform(0.38, 0.63)
            sc.stroke(
                [*trunk, z0 + hh * 0.68],
                [*branch, z0 + hh + 0.5],
                max(0.14, height * 0.012),
                bark,
                "Y/r",
                0.11,
            )
    sc.stem = None
    if len(v) == 0:
        return
    stems = trees[ids]
    kinds = stems[:, 3].astype(int)
    zground = sc.z(v[:, 0], v[:, 1])
    h = v[:, 2] - zground
    crown = np.maximum(stems[:, 2] * 0.27, 1.1)
    dx = (v[:, 0] - stems[:, 0]) / crown
    dy = (v[:, 1] - stems[:, 1]) / crown
    sun = np.clip(
        -dx * 0.58 - dy * 0.38 + (h / np.maximum(3, stems[:, 2]) - 0.51) * 0.76, -1, 1
    )
    sky = np.clip(1 - (loc - h) * 0.15, 0, 1)
    hue = np.array(
        [
            [96, 143, 78],
            [128, 151, 82],
            [100, 144, 111],
            [70, 114, 93],
            [131, 152, 85],
            [128, 158, 83],
        ]
    )[kinds].astype("f")
    var = noise(np.floor(v[:, 0] * 1.3), np.floor(v[:, 1] * 1.3 + v[:, 2] * 0.85))
    brightness = 0.52 + 0.27 * sky + 0.33 * np.maximum(sun, 0) + 0.15 * var + 0.07 * sun
    hue[:, 0] += sun * 17
    hue[:, 2] += 10 - sun * 15
    radius = 0.53 + 0.40 * var
    ix = np.rint(u).astype(int)
    iy = np.rint(y).astype(int)
    for oy in range(-4, 5):
        for ox in range(-6, 7):
            nx = (ix + ox - u) / DX / radius
            ny = (iy + oy - y) / DY / radius
            r2 = nx * nx + ny * ny
            inside = r2 < 1
            if not np.any(inside):
                continue
            ii = np.flatnonzero(inside)
            tx = ix[ii] + ox
            ty = iy[ii] + oy
            grain = noise(tx, ty + ids[ii])
            valid = r2[ii] < 0.66 + 0.54 * grain
            ii = ii[valid]
            tx = tx[valid]
            ty = ty[valid]
            grain = grain[valid]
            if not len(ii):
                continue
            nz = np.sqrt(np.maximum(0, 1 - r2[ii]))
            micro = np.maximum(0, -nx[ii] * 0.38 - ny[ii] * 0.68 + nz * 0.25)
            br = brightness[ii] * (0.76 + 0.30 * micro + 0.17 * grain)
            col = hue[ii] * br[:, None] * 1.28
            col[:, 0] += micro * 10
            col[:, 2] -= micro * 6
            # Crown interiors read as a dark mass; light grazes the outer leaf clusters.
            lit = micro + .45*sky[ii] + .26*sun[ii]
            glyph = np.where(lit < .52, palette("m&xv",grain),
                             np.where(lit > .98,palette("vY'j",grain),palette("vj/:",grain)))
            col[:,0] += 7*np.maximum(0,lit-.8)
            col[:,2] += 5*np.maximum(0,.65-lit)
            sc.put(tx, ty, dep[ii] + nz * radius[ii], ink(col), glyph, ids[ii])


def bridges(sc, raised):
    for deck in sc.world["decks"]:
        if bool(deck.get("raised")) != raised:
            continue
        if deck.get("faces"):
            material, pigment = ("trim",[205,198,182]) if deck.get("landing") else ("deck",[153,150,135])
            for face in deck["faces"]:
                sc.tri(face,[p[:2] for p in face],material,(pigment,1))
            for a,b in deck["sides"]:
                bridge_side(sc,a,b,deck["width"])
            continue
        for a, b in zip(deck["path"], deck["path"][1:]):
            a = np.array(a)
            b = np.array(b)
            u = unit(b[:2] - a[:2])
            n = np.array([-u[1], u[0]]) * 0.5 * deck["width"]
            L = np.linalg.norm(b[:2] - a[:2])
            if not sc.inside(L * 5 + 70, *a):
                continue
            p0 = [*(a[:2] + n), a[2]]
            p1 = [*(b[:2] + n), b[2]]
            p2 = [*(b[:2] - n), b[2]]
            p3 = [*(a[:2] - n), a[2]]
            sc.quad(
                [p0, p1, p2, p3],
                [[0, 0], [L, 0], [L, deck["width"]], [0, deck["width"]]],
                "brickdeck" if deck["width"] > 18 else "deck",
                ([153, 150, 135], 1),
            )
            for A, B in [(p0, p1), (p3, p2)]:
                bridge_side(sc, A, B, deck["width"])


def bridge_side(sc, A, B, width):
    A,B = np.array(A),np.array(B)
    L = np.linalg.norm(B[:2]-A[:2])
    sc.quad(
        [A, B, [B[0], B[1], B[2] - 0.91], [A[0], A[1], A[2] - 0.91]],
        [[0, 1], [L, 1], [L, 0], [0, 0]],
        "trim",
        ([120, 128, 121], 0.78),
    )
    thick = width > 10
    cc = [161, 159, 141] if thick else [102, 122, 122]
    for hh in [0.26, 1.03] if thick else [0.48, 0.92]:
        sc.stroke(
            [A[0], A[1], A[2] + hh],
            [B[0], B[1], B[2] + hh],
            0.21 if thick else 0.12,
            cc,
            "=+",
        )
    for t in np.arange(0, 1, 1.15 / max(L, 1)):
        q = np.array(A) + (np.array(B) - A) * t
        sc.stroke(q, q + [0, 0, 1.04], 0.18 if thick else 0.12, cc, "I8")


def gate(sc):
    c = np.array(sc.world["gate"])
    u = unit(np.array([0.959, 0.284]))
    n = np.array([-u[1], u[0]])
    z = sc.z(*c)

    def P(t, h, d=0):
        return [*(c + u * t + n * d), z + h]

    patina = [86, 158, 140]
    edge = [151, 187, 151]
    recess = [43, 81, 73]
    granite = [207, 204, 190]

    def bar(a, b, radius, color, marks):
        sc.stroke(P(*a), P(*b), radius, color, marks)

    def arch(t):
        return 4.10 + 1.86 * math.sqrt(max(0, 1 - (t / 5.45) ** 2))

    # Project the arch and piers onto the receiving plane. Keep the paving glyphs
    # visible through its shadow, including the gaps between the three portals.
    def cast(t, h):
        floor = c + u*t - SUN*h*.85
        return np.asarray(project(*floor, z)[:2])

    outline = [cast(t,h) for t in (-11,11) for h in (0,9)]
    left,top = np.floor(np.min(outline,axis=0)-4).astype(int)
    right,bottom = np.ceil(np.max(outline,axis=0)+4).astype(int)
    if left >= sc.x0 and right <= sc.x0+sc.ww and top >= sc.y0 and bottom <= sc.y0+sc.hh:
        size = (right-left,bottom-top)
        mask = Image.new("L", tuple(3*d for d in size))
        pen = ImageDraw.Draw(mask)
        def shadow_point(t,h):
            return tuple((cast(t,h)-[left,top])*3)
        for t in (-10,-5.3,5.3,10):
            pen.line([shadow_point(t,0),shadow_point(t,3.8)],fill=225,width=14)
        for lo,hi in ((-9.9,-5.3),(-5.3,5.3),(5.3,9.9)):
            points = [shadow_point(t,arch(t)+.42 if lo == -5.3 else 3.35)
                      for t in np.linspace(lo,hi,32)]
            pen.line(points,fill=195,width=8)
        shade = np.asarray(mask.resize(size,Image.Resampling.LANCZOS))/255
        region = sc.a[top-sc.y0:bottom-sc.y0,left-sc.x0:right-sc.x0]
        rows = np.arange(top,bottom)[:,None]+.5
        floor_depth = (rows/DY+z*C)*C/S + z*S
        shade *= np.abs(region["depth"]/16-floor_depth)<2
        for channel in ("fg","groundink"):
            color = region[channel].astype("uint32")
            rgb = np.stack([(color>>11)*255/31, ((color>>5)&63)*255/63,
                            (color&31)*255/31], axis=-1)
            region[channel][:] = np.where(shade>0,ink(rgb*(1-shade[:,:,None]*[.42,.34,.24])),color)

    # Raised mouldings catch the sun above recessed marble panel fields.
    for t in (-10, -5.3, 5.3, 10):
        for bottom, width, height, color in (
            (0, 1.68, .32, granite), (.32, 1.50, .18, [218, 214, 198]),
            (.50, 1.36, 2.64, granite), (3.14, 1.52, .17, granite),
            (3.31, 1.68, .19, [227, 223, 207]), (3.50, 1.15, .22, granite),
        ):
            sc.solid(c + u*t, u, width, width, height, color, z+bottom)
        for side in (-1, 1):
            sc.solid(c + u*t + n*(side*.69), u, .87, .09, 1.85,
                     [183, 180, 165], z+.85)
            sc.solid(c + u*t + n*(side*.75), u, .66, .05, 1.53,
                     [223, 218, 198], z+1.02)
        for low, high, radius, color, marks in (
            (3.72, 3.90, .37, recess, "=-"), (3.94, 4.36, .33, [231, 232, 207], "o()"),
            (4.38, 4.50, .30, patina, "=-"), (4.50, 4.67, .15, recess, "^"),
        ):
            bar((t,low), (t,high), radius, color, marks)

    # The inscription occupies a solid ribbon. The narrow upper rail has open eyes.
    samples = np.linspace(-5.40,5.40,55)
    for a,b in zip(samples,samples[1:]):
        for off, radius, color, marks in (
            (.08,.14,recess,"-="), (.38,.32,patina,"=:-"), (.73,.16,edge,"-"),
            (1.13,.12,patina,"=-"),
        ):
            bar((a,arch(a)+off), (b,arch(b)+off), radius,color,marks)
    for t in np.arange(-5.05,5.2,.56):
        bar((t,arch(t)+.75), (t,arch(t)+1.13), .11,recess,"()")
    def shoulder(q):
        return 3.32 + .96*((10-q)/4.7)**1.7

    for side in (-1,1):
        for t in np.linspace(5.3,9.65,16):
            end=t+.29
            bar((side*t,shoulder(t)), (side*end,shoulder(end)), .16,patina,"-/")
        bar((side*5.30,3.02), (side*9.95,3.02), .16,recess,"=-")
        for t in np.arange(5.7,9.8,.65):
            bar((side*t,3.04), (side*(t+.20),shoulder(t)), .105,edge,"s/")
        for t in (5.98,9.22):
            bar((side*t,.18), (side*t,3.10), .13,patina,"|i")

    # Open bronze wreath with paired leaf sprays and a radial centre.
    for j in range(32):
        a,b = j*math.tau/32,(j+1)*math.tau/32
        bar((.72*math.cos(a),7.66+.82*math.sin(a)),
            (.72*math.cos(b),7.66+.82*math.sin(b)),.14,patina,"o(")
    for j in range(8):
        a=j*math.tau/8
        bar((0,7.66),(.46*math.cos(a),7.66+.53*math.sin(a)),.095,edge,"*/")
    for side in (-1,1):
        for j in range(4):
            t=.51+.32*j
            base=7.18-.09*j
            bar((side*t,base), (side*(t+.37),base+.32-.035*j),.13,patina,"v/")
    # Set raised letters on the camera-facing side of the ribbon in every view.
    facing = 1 if n @ [NX, NY] >= 0 else -1
    bar((0,7.58,.21*facing),(0,7.73,.21*facing),.19,[198,205,157],"*")
    reading = 1 if u @ [RX, RY] >= 0 else -1
    for j,letter in enumerate("SATHER GATE"):
        if letter == " ":
            continue
        t=(j-5)*.42*reading
        xx,yy,dd=project(*P(t,arch(t)+.40,.21*facing))
        sc.put(np.array([math.floor(xx)]),np.array([math.floor(yy)]),
               np.array([dd+.31]),np.array([ink([219,224,185])]),np.array([ord(letter)],"B"))


def furniture(sc):
    for x, y in sc.world["lamps"]:
        z = sc.z(x, y)
        if not sc.inside(32, x, y, z):
            continue
        sc.stroke([x, y, z], [x, y, z + 0.45], 0.22, [92, 99, 95])
        sc.stroke([x, y, z + 0.25], [x, y, z + 3.6], 0.125, [101, 113, 106], "|!")
        sc.stroke([x, y, z + 3.4], [x, y, z + 3.65], 0.32, [111, 120, 100], "=+")
        sc.stroke([x, y, z + 3.65], [x, y, z + 4.12], 0.28, [234, 236, 215], "O@#")
        sc.stroke([x, y, z + 4.12], [x, y, z + 4.33], 0.24, [170, 159, 114], "^*", 0.10)
    u = np.array([0.959, 0.284])
    n = np.array([-0.284, 0.959])
    for x, y in sc.world["plazaPlanters"]:
        p = np.array([x, y])
        z = sc.z(x,y)
        if not sc.inside(35,x,y,z):
            continue
        sc.solid(p,u,3.25,2.47,.48,[144,140,128],z)
        sc.solid(p,u,3.08,2.30,.08,[101,80,56],z+.48)
        for axis, outward, length, offset in [(u,n,4.0,1.36),(n,u,2.45,1.78)]:
            for side in (-1,1):
                center = p + outward*side*offset
                sc.solid(center,axis,length,.52,.18,[141,101,66],z+.38)
                for slat in (-.17,0,.17):
                    sc.solid(center+outward*slat,axis,length,.14,.08,[167,158,135],z+.56)
                back = center - outward*side*.22
                for end in (-.38,.38):
                    sc.solid(back + axis*length*end,axis,.12,.11,.55,[83,86,78],z+.52)
                sc.solid(back,axis,length,.12,.26,[154,156,141],z+.87)
    for x, y in sc.world["benches"]:
        z = sc.z(x, y)
        p = np.array([x, y])
        if not sc.inside(25, x, y, z):
            continue
        for side in [-0.82, 0.82]:
            q = p + u * side
            sc.stroke([*q, z], [*q, z + 0.62], 0.12, [95, 102, 97])
        for h, off in [(0.56, -0.20), (0.56, 0.07), (0.83, 0.27), (1.04, 0.29)]:
            q = p + n * off
            sc.stroke(
                [*(q - u * 1.06), z + h],
                [*(q + u * 1.06), z + h],
                0.14,
                [169, 133, 92],
                "=+-",
            )
    for path, kind in sc.world["fences"]:
        if kind == "rail":
            continue
        for a, b in zip(path, path[1:]):
            a, b = np.array(a), np.array(b)
            L = np.linalg.norm(b - a)
            if L < 0.1 or L > 350:
                continue
            u = (b - a) / L
            mid = (a + b) * 0.5
            if not sc.inside(L * 5 + 20, *mid, sc.z(*mid)):
                continue
            hedge = kind == "hedge"
            hh = 0.96 if not hedge else 1.23
            if kind == "retaining_wall":
                sc.solid(
                    mid, u, L, 0.43, 0.66, [136, 134, 123], min(sc.z(*a), sc.z(*b))
                )
                continue
            sc.surface_motion = 3 if hedge else 0
            for h in [0.58, 0.87] if not hedge else [0.59, 0.94]:
                sc.stroke(
                    [*a, sc.z(*a) + h],
                    [*b, sc.z(*b) + h],
                    0.12 if not hedge else 0.38,
                    [100, 118, 121] if not hedge else [81, 116, 79],
                    "=-+" if not hedge else "vr&",
                )
            sc.surface_motion = 0
            if not hedge:
                for t in np.linspace(0, 1, max(2, int(L / 2.8) + 1)):
                    p = a + (b - a) * t
                    z = sc.z(*p)
                    sc.stroke([*p, z], [*p, z + hh + 0.14], 0.14, [123, 133, 125], "|i")
                    sc.stroke(
                        [*p, z + hh + 0.14],
                        [*p, z + hh + 0.23],
                        0.17,
                        [176, 165, 119],
                        "*",
                    )


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--preview", action="store_true")
    ap.add_argument("--heading", choices=["campus", "north", "east"])
    args = ap.parse_args()

    def render(heading):
        global RX, RY, NX, NY
        if heading == "east":
            RX, RY = -0.15, math.sqrt(1 - 0.15**2)
            NX, NY = RY, -RX
        elif heading == "north":
            RX, RY = math.sqrt(1 - 0.045**2), 0.045
            NX, NY = RY, -RX
        s = Scene((14, 76) if args.preview else None)
        start = time.perf_counter()
        print("Character field", s.ww, s.hh, flush=True)
        s.ground()
        print("Terrain done", round(time.perf_counter() - start, 1), flush=True)
        for flight in s.world["stairs"]:
            a, b = np.array(flight["path"])
            d = b - a
            if not s.inside(np.linalg.norm(d) * 6 + 100, *a):
                continue
            n = unit(np.array([-d[1], d[0]])) * flight["width"] * 0.50
            count = flight["count"]
            for k in range(count):
                aa, bb = a + d * k / count, a + d * (k + 1) / count
                top = aa[2] + 0.08
                if flight.get("modeled"):
                    # These entrance flights stand above grade. Close their sides
                    # down to the terrain using the same tread tops as the walker.
                    base = min(s.z(*(end[:2]+side*n)) for end in (aa,bb) for side in (-1,1))-.25
                    s.solid((aa[:2]+bb[:2])*.5, unit(d[:2]), np.linalg.norm(bb[:2]-aa[:2]),
                            flight["width"], max(.02,top-base), [205,198,182], min(base,top-.02))
                    continue
                pts = [
                    [*(aa[:2] + n), top],
                    [*(bb[:2] + n), top],
                    [*(bb[:2] - n), top],
                    [*(aa[:2] - n), top],
                ]
                s.quad(
                    pts,
                    [[0, 0], [1, 0], [1, 1], [0, 1]],
                    "trim",
                    ([205, 198, 182], 1.02),
                )
                edge = aa if d[2] >= 0 else bb
                lip = [edge[:2] + n, edge[:2] - n]
                drop = max(0.11, abs(d[2]) / count)
                s.quad(
                    [
                        [*lip[0], top - drop],
                        [*lip[1], top - drop],
                        [*lip[1], top],
                        [*lip[0], top],
                    ],
                    [[0, 0], [1, 0], [1, 1], [0, 1]],
                    "trim",
                    ([143, 139, 126], 0.82),
                )
                s.stroke([*lip[0], top], [*lip[1], top], 0.085, [222, 214, 194], "=-")
        # Keep the public walking layer available behind opaque buildings and crowns.
        # Elevated connectors belong to the later pass so the route beneath stays visible.
        bridges(s, raised=False)
        s.a["groundink"] = s.a["fg"]
        s.a["groundchar"] = s.a["ch"]
        for b in s.world["buildings"]:
            building(s, b)
        for roof in s.world["shelters"]:
            poly = Polygon(roof["ring"])
            c = poly.centroid
            base = s.z(c.x, c.y)
            top = base + roof["height"]
            if not s.inside(110, c.x, c.y, top):
                continue
            for tri in constrained_delaunay_triangles(poly).geoms:
                pts = np.array(tri.exterior.coords)[:3]
                s.tri([[*q, top] for q in pts], pts, "flat", ([170, 176, 168], 1.02))
            for q in list(poly.minimum_rotated_rectangle.exterior.coords)[:4]:
                s.stroke([*q, s.z(*q)], [*q, top], 0.15, [120, 123, 115], "I|")
        bridges(s, raised=True)
        gate(s)
        # Ludwig’s Fountain on Upper Sproul, with a broad circular sitting rim.
        center = np.array([45.185, -269.994])
        base = s.z(*center)
        if s.inside(45, *center, base):
            for j in range(42):
                a, b = j * math.tau / 42, (j + 1) * math.tau / 42
                A = center + np.array([math.cos(a), math.sin(a)]) * 3.2
                B = center + np.array([math.cos(b), math.sin(b)]) * 3.2
                s.stroke(
                    [*A, base + 0.42], [*B, base + 0.42], 0.34, [181, 171, 148], "o="
                )
                s.tri(
                    [[*center, base + 0.27], [*A, base + 0.27], [*B, base + 0.27]],
                    [[0, 0], [1, 0], [1, 1]],
                    "trim",
                    ([74, 142, 145], 0.95),
                )
        furniture(s)
        print("Architecture done", round(time.perf_counter() - start, 1), flush=True)
        s.leaves = True
        s.leafmask = np.zeros((s.hh, s.ww), bool)
        vegetation(s)
        s.finish_light()
        s.save(args.preview)
        print("Packed", round(time.perf_counter() - start, 1), "seconds", flush=True)

    for heading in (
        [args.heading]
        if args.heading
        else ["campus"]
        if args.preview
        else ["campus", "north", "east"]
    ):
        render(heading)
