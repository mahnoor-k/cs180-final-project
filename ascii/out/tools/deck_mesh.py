"""Shared top faces and exposed sides for bridges whose centerline bends."""
import math

from shapely import constrained_delaunay_triangles
from shapely.geometry import LineString, Point
from shapely.ops import polygonize, unary_union


def join_deck(deck):
    path = deck["path"]
    if len(path) <= 2:
        return deck
    axis = LineString([p[:2] for p in path])
    half = deck["width"] / 2
    outline = axis.buffer(half, cap_style="flat", join_style="bevel")
    stations = [0.]
    cuts = [outline.boundary, axis]
    for a,b in zip(path,path[1:]):
        dx,dy = b[0]-a[0],b[1]-a[1]
        length = math.hypot(dx,dy)
        stations.append(stations[-1]+length)
        if length == 0:
            continue
        for x,y,_ in (a,b):
            nx,ny = -dy*half/length,dx*half/length
            cuts.append(LineString([(x-nx,y-ny),(x+nx,y+ny)]))
    def vertex(x,y):
        t = axis.project(Point(x,y))
        for i,end in enumerate(stations[1:]):
            if t <= end and end > stations[i]:
                f = (t-stations[i])/(end-stations[i])
                return [x,y,path[i][2]*(1-f)+path[i+1][2]*f]
        return [x,y,path[-1][2]]

    faces, sides = [], []
    for patch in polygonize(unary_union(cuts)):
        if not outline.covers(patch.representative_point()):
            continue
        for tri in constrained_delaunay_triangles(patch).geoms:
            if tri.area > 1e-9:
                faces.append([vertex(*p) for p in list(tri.exterior.coords)[:3]])
        for a,b in zip(patch.exterior.coords,list(patch.exterior.coords)[1:]):
            edge = LineString([a,b])
            midpoint = edge.interpolate(.5,normalized=True)
            if edge.length < 1e-7 or outline.boundary.distance(midpoint) > 1e-7:
                continue
            # Leave both entrances open. Only the exposed banks carry a rail.
            at = axis.project(midpoint)
            if 1e-7 < at < axis.length-1e-7:
                sides.append([vertex(*a),vertex(*b)])
    deck.update(faces=faces,sides=sides)
    return deck
def join_stairs(stairs):
    """Set back two adjoining runs and connect their ends with one level landing."""
    from collections import defaultdict
    from shapely.geometry import MultiPoint, Polygon

    endpoints = defaultdict(list)
    for index, stair in enumerate(stairs):
        if not stair.get("modeled"):
            for end,point in enumerate(stair["path"]):
                endpoints[tuple(point)].append((index,end))
    turns = []
    for point, refs in endpoints.items():
        if len(refs) != 2:
            continue
        rays = []
        lengths = []
        for index,end in refs:
            other = stairs[index]["path"][1-end]
            dx,dy = other[0]-point[0],other[1]-point[1]
            length = math.hypot(dx,dy)
            rays.append((dx/length,dy/length))
            lengths.append(length)
        dot = sum(a*b for a,b in zip(*rays))
        if dot < -.985 or dot > .98:
            continue
        tangent = math.sqrt((1+dot)/(1-dot))
        # Leave room for a landing at both ends of a short intermediate run.
        limit = .76*min(lengths)/tangent
        for index,_ in refs:
            stairs[index]["width"] = min(stairs[index]["width"],limit)
        turns.append((point,refs,rays,tangent))

    landings = []
    for (x,y,z),refs,rays,tangent in turns:
        half = max(stairs[i]["width"] for i,_ in refs)*.5
        setback = half*tangent
        corners, path = [], []
        for (index,end),(dx,dy) in zip(refs,rays):
            stair = stairs[index]
            px,py = x+dx*setback,y+dy*setback
            stair["path"][end] = [px,py,z]
            path.append([px,py,z+.08])
            radius = stair["width"]*.5
            for sign in (-1,1):
                corners.append((px-sign*dy*radius,py+sign*dx*radius))
                corners.append((x-sign*dy*radius,y+sign*dx*radius))
        hull = MultiPoint(corners).convex_hull
        # Clip the fan exactly at each end cross-section. On acute turns the
        # untrimmed convex hull can extend back over the first raised tread.
        span = 4*(half+setback+1)
        for (px,py,_),(dx,dy) in zip(path,rays):
            nx,ny = -dy*span,dx*span
            clip = Polygon([(px+nx,py+ny),(px-nx,py-ny),
                            (px-nx-span*dx,py-ny-span*dy),(px+nx-span*dx,py+ny-span*dy)])
            hull = hull.intersection(clip)
        faces = [[[px,py,z+.08] for px,py in list(t.exterior.coords)[:3]]
                 for t in constrained_delaunay_triangles(hull).geoms if t.area>1e-9]
        landings.append(dict(path=path,width=half*2,faces=faces,sides=[],landing=True,raised=False))
    return landings
