"""Use ground-class returns for terrain and unclassified returns for roofs and crowns."""

import numpy as np
from scipy.spatial import cKDTree
from campus_sites import esplanade
from scipy.ndimage import gaussian_filter, maximum_filter, distance_transform_edt
from PIL import Image, ImageDraw


class Survey:
    def __init__(self, path, dem, west, south):
        self.west = west
        self.south = south
        self.h, self.w = dem.shape
        p = np.load(path)["points"]
        valid = (p[:, 3] == 1) | (p[:, 3] == 2) | (p[:, 3] == 17)
        p = p[valid]
        self.x, self.y, self.z = p[:, :3].T.astype("f") * 0.01
        self.cls = p[:, 3].astype("B")
        self.ret = p[:, 4].astype("B")
        g = self.cls == 2
        spatial = cKDTree(np.c_[self.x[g], self.y[g]])
        gz = self.z[g]
        self.dem = dem.copy()
        for j in range(0, self.h, 64):
            yy, xx = np.mgrid[j : min(j + 64, self.h), : self.w]
            dist, idx = spatial.query(np.c_[xx.ravel() + west, yy.ravel() + south], k=6)
            weights = 1 / (0.3 + dist) ** 2
            sample = (gz[idx] * weights).sum(1) / weights.sum(1)
            coarse = dem[yy, xx].ravel()
            weight = np.clip((38 - dist[:, 0]) / 22, 0, 1)
            self.dem[yy, xx] = (coarse + (sample - coarse) * weight).reshape(xx.shape)
        self.dem = gaussian_filter(self.dem, 0.52)
        self.ix = np.clip(np.rint(self.x - west).astype(int), 0, self.w - 1)
        self.iy = np.clip(np.rint(self.y - south).astype(int), 0, self.h - 1)
        self.agl = self.z - self.dem[self.iy, self.ix]
        self.raster = np.zeros((self.h, self.w), "f")
        sel = (self.cls == 1) & (self.ret == 1) & (self.agl > 2) & (self.agl < 120)
        np.maximum.at(self.raster, (self.iy[sel], self.ix[sel]), self.z[sel])

    def roof(self, poly):
        x0, y0, x1, y1 = poly.bounds
        i = max(0, int(x0 - self.west))
        j = max(0, int(y0 - self.south))
        k = min(self.w, int(x1 - self.west) + 2)
        l = min(self.h, int(y1 - self.south) + 2)
        if k <= i or l <= j:
            return None
        mask = Image.new("L", (k - i, l - j))
        d = ImageDraw.Draw(mask)

        def ring(coords):
            return [(x - self.west - i, y - self.south - j) for x, y in coords]

        d.polygon(ring(poly.exterior.coords), fill=1)
        for hole in poly.interiors:
            d.polygon(ring(hole.coords), fill=0)
        v = self.raster[j:l, i:k]
        ok = (np.asarray(mask) > 0) & (v > 0)
        if ok.sum() < 12:
            return None
        return np.percentile(v[ok], [35, 75, 96]).round(2).tolist()

    def upper_roofs(self, poly, heights):
        """Find coherent upper floors in the survey, in the axes of the building."""
        from shapely import contains_xy
        from shapely.geometry import box
        from shapely.affinity import affine_transform
        from shapely.ops import unary_union
        from scipy.ndimage import label, binary_closing, binary_opening

        base, _, high = heights
        if high - base < 4.2:
            return []
        x0, y0, x1, y1 = poly.bounds
        left = max(0, int(x0 - self.west))
        top = max(0, int(y0 - self.south))
        patch = self.raster[
            top : int(y1 - self.south) + 1, left : int(x1 - self.west) + 1
        ]
        yy, xx = np.where(patch > 0)
        z = patch[yy, xx]
        xy = np.column_stack([xx + left + self.west, yy + top + self.south])
        keep = contains_xy(poly.buffer(-1.2), xy[:, 0], xy[:, 1])
        if keep.sum() < 45:
            return []
        xy, z = xy[keep], z[keep]
        rect = np.array(poly.minimum_rotated_rectangle.exterior.coords)
        u = rect[1] - rect[0]
        u /= np.linalg.norm(u)
        n = np.array([-u[1], u[0]])
        basis = np.stack((u, n), axis=1)
        local = (xy - rect[0]) @ basis
        grid = 3.0
        offset = local.min(0) - grid * 2
        ij = np.floor((local - offset) / grid).astype(int)
        shape = tuple(ij.max(0) + 3)
        total = np.zeros(shape)
        tall = np.zeros(shape)
        threshold = base + max(3.2, (high - base) * 0.47)
        np.add.at(total, tuple(ij.T), 1)
        np.add.at(tall, tuple(ij.T), z >= threshold)
        supported = (tall >= 2) & (tall >= total * 0.66)
        regions, count = label(binary_opening(binary_closing(supported)))
        origin = rect[0] + basis @ offset
        matrix = [*basis[0], *basis[1], *origin]
        result = []
        for k in range(1, count + 1):
            cells = np.argwhere(regions == k)
            if len(cells) * grid**2 < max(62, poly.area * 0.037):
                continue
            samples = z[regions[tuple(ij.T)] == k]
            cap = float(np.median(samples))
            if np.percentile(samples, 80) - np.percentile(samples, 20) > max(
                3.6, (cap - base) * 0.37
            ):
                continue
            tile = unary_union(
                [
                    box(i * grid, j * grid, (i + 1) * grid, (j + 1) * grid)
                    for i, j in cells
                ]
            )
            if tile.area / tile.envelope.area > 0.78:
                tile = tile.envelope
            footprint = affine_transform(
                tile.buffer(1.65, join_style="mitre"), matrix
            ).intersection(poly)
            for part in getattr(footprint, "geoms", [footprint]):
                if part.geom_type == "Polygon" and part.area > 48:
                    part = part.simplify(0.9, preserve_topology=True)
                    result.append(
                        dict(
                            rise=round(cap - base, 2),
                            rings=[list(part.exterior.coords)]
                            + [list(r.coords) for r in part.interiors],
                        )
                    )
        return result

    def canopy(self, occ, ga, known, glade, source):
        # Buildings, their facades and high outliers are rejected before isolating crowns.
        safe = distance_transform_edt(occ[::2, ::2] == 0) > 2.6
        valid = (
            safe[self.iy, self.ix]
            & (self.cls == 1)
            & (self.agl > 2.7)
            & (self.agl < 51)
        )
        i = self.ix[valid]
        j = self.iy[valid]
        z = self.agl[valid]
        shape = ((self.h + 1) // 2, (self.w + 1) // 2)
        high = np.zeros(shape, "f")
        low = np.full(shape, 90.0, "f")
        np.maximum.at(high, (j // 2, i // 2), z)
        np.minimum.at(low, (j // 2, i // 2), z)
        # Canopy continuity guards against isolated lampposts and wires.
        top = gaussian_filter(maximum_filter(high, size=3), 1.0)
        strength = gaussian_filter((high > 3).astype("f"), 1.3)
        peaks = (top == maximum_filter(top, size=5)) & (top > 4.5) & (strength > 0.36)
        py, px = np.where(peaks)
        rng = np.random.default_rng(1868)
        trees = []
        positions = []
        heights = []
        kinds = []
        for ix, iy in zip(px, py):
            x = ix * 2 + self.west
            y = iy * 2 + self.south
            if not safe[iy * 2, ix * 2] or ga[iy * 4, ix * 4] in (3, 5, 9):
                continue
            positions.append((float(x), float(y)))
            heights.append(float(top[iy, ix]))
            kinds.append(int(rng.integers(0, 5)))
        # Retain distinct surveyed stems in formal rows even when adjacent
        # crowns merge into one local height maximum in the older lidar.
        mapped = []
        for x, y, hh, kind in known:
            ix, iy = round(x - self.west), round(y - self.south)
            if ix >= self.w or iy >= self.h or not safe[iy, ix]:
                continue
            mapped.append((x, y))
        if mapped:
            offsets = cKDTree(mapped).query(positions)[0]
            saved = [
                (p, h, k)
                for p, h, k, d in zip(positions, heights, kinds, offsets)
                if d > 5.3
            ]
            for x, y in mapped:
                ix, iy = int((x - self.west) / 2), int((y - self.south) / 2)
                h = float(np.clip(top[iy, ix], 4.3, 35))
                formal = esplanade(x, y) or (36 < x < 80 and -335 < y < -214)
                saved.append(
                    (
                        (x, y),
                        min(7.8, max(5.5, h)) if formal else h,
                        5 if formal else int(rng.integers(5)),
                    )
                )
            positions, heights, kinds = [list(q) for q in zip(*saved)]
        for (x, y), hh, kk in zip(positions, heights, kinds):
            trees.append([x, y, hh, kk])
        kd = cKDTree(positions)
        # One spray per occupied 1.2 x 1.2 x 1.6 m voxel keeps the measured canopy porous.
        xyz = np.c_[self.x[valid], self.y[valid], self.z[valid]]
        keep = (strength[j // 2, i // 2] > 0.29) & (top[j // 2, i // 2] > 4)
        xyz = xyz[keep]
        xyz = xyz[
            np.unique(
                np.floor(xyz / [1.2, 1.2, 1.6]).astype("i"), axis=0, return_index=True
            )[1]
        ]
        dist, tree = kd.query(xyz[:, :2])
        ok = dist < np.maximum(5, np.minimum(17, np.array(heights)[tree] * 0.73))
        ok &= np.array(kinds)[tree] != 5
        xyz = xyz[ok]
        tree = tree[ok]
        high0 = high[
            np.clip(((xyz[:, 1] - self.south) / 2).astype(int), 0, shape[0] - 1),
            np.clip(((xyz[:, 0] - self.west) / 2).astype(int), 0, shape[1] - 1),
        ]
        # Pollarded crowns have a short, wide fork and clusters at the ends
        # of the branches. Use the individual mapped rows for their silhouette.
        extra = []
        extra_ids = []
        extra_top = []
        for ind, ((x, y), h, k) in enumerate(zip(positions, heights, kinds)):
            if k != 5:
                continue
            z0 = self.dem[round(y - self.south), round(x - self.west)]
            for j in range(7):
                angle = j * np.pi * 2 / 7 + ind
                spray = rng.normal(0, [0.70, 0.67, 0.57], size=(15, 3))
                spray += np.array(
                    [x + 1.65 * np.cos(angle), y + 1.65 * np.sin(angle), z0 + h - 0.6]
                )
                extra.extend(spray)
                extra_ids.extend([ind] * len(spray))
                extra_top.extend([h] * len(spray))
        if extra:
            xyz = np.vstack([xyz, extra])
            tree = np.r_[tree, extra_ids]
            high0 = np.r_[high0, extra_top]
        np.savez_compressed(
            source,
            xyz=np.rint(xyz * 100).astype("<i4"),
            tree=tree.astype("<u2"),
            local_top=high0.astype("<f2"),
        )
        return trees
