"""Bake collision-checked walking directions with a preference for surveyed paths."""
from pathlib import Path
import gzip
import heapq
import json
import math

base = Path(__file__).resolve().parent
native = base.parent / 'out/data'
dest = base / 'dist/data'
world = json.loads((native / 'world.json').read_text())
width, height = world['w'], world['h']
west, south = world['west'], world['south']
bits = (native / 'collision.bin').read_bytes()
sites = json.loads((dest / 'entry-sites.json').read_text())
size = width * height

def clear(x, y):
    for dx, dy in [(0, .22), (0, -.22), (.22, 0), (-.22, 0)]:
        col, row = math.floor(2*(x+dx)), math.floor(2*(y+dy))
        if not (26 <= col < 2*width-26 and 26 <= row < 2*height-26):
            return False
        i = row*width*2 + col
        if bits[i//8] & (1 << (i%8)):
            return False
    return True

# Four cardinal edges, validated at the cell and shared midpoint against the
# same four-point footprint as the outdoor movement controller.
cells = bytearray(clear(i%width, i//width) for i in range(size))
edges = bytearray(size)
for i, valid in enumerate(cells):
    if not valid:
        continue
    for j, flag, back, dx, dy in [(i+1, 2, 8, .5, 0), (i+width, 1, 4, 0, .5)]:
        if cells[j] and clear(i%width+dx, i//width+dy):
            edges[i] |= flag
            edges[j] |= back

cost = bytearray([8])*size
for line in world['walks']:
    for a,b in zip(line,line[1:]):
        steps = max(1, math.ceil(math.dist(a,b)*2))
        for t in range(steps+1):
            x = round(a[0]+(b[0]-a[0])*t/steps-west)
            y = round(a[1]+(b[1]-a[1])*t/steps-south)
            for dx,dy in [(0,0),(-1,0),(1,0),(0,1),(0,-1)]:
                if 0 <= x+dx < width and 0 <= y+dy < height:
                    cost[(y+dy)*width+x+dx] = 1

for key, site in sites.items():
    x,y = site['goal']
    root = (y-south)*width + x-west
    assert cells[root], site['name']
    directions = bytearray(size)
    distance = [math.inf]*size
    directions[root], distance[root] = 5, 0
    queue = [(0,root)]
    while queue:
        d,i = heapq.heappop(queue)
        if d != distance[i]:
            continue
        for flag,step,back in [(1,width,3),(2,1,4),(4,-width,1),(8,-1,2)]:
            if not edges[i] & flag:
                continue
            j = i+step
            candidate = d+cost[j]+cost[i]
            if candidate < distance[j]:
                distance[j],directions[j] = candidate, back
                heapq.heappush(queue,(candidate,j))
    (dest/(key+'-walk.gz')).write_bytes(gzip.compress(directions,mtime=0))
    print(key, sum(bool(v) for v in directions), 'reachable outdoor cells')
