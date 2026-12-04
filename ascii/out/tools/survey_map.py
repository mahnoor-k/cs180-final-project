"""Generate a north-up survey map using the same geometry and DEM as the walk."""

from build_world import DATA, W, H, WEST, SOUTH
import json
import numpy as np
from PIL import Image, ImageDraw


def run():
    world = json.loads((DATA / "world.json").read_text())
    s = 1.4
    ground = np.asarray(
        Image.open(DATA / "ground.png").resize((W, H), Image.Resampling.NEAREST)
    )[:, :, 0]
    colors = np.array(
        [
            [50, 70, 55],
            [66, 88, 59],
            [115, 119, 97],
            [81, 87, 81],
            [84, 86, 72],
            [64, 140, 143],
            [32, 57, 47],
            [49, 69, 57],
            [76, 93, 63],
            [97, 102, 84],
            [73, 78, 61],
            [121, 95, 79],
            [148, 144, 125],
            [150, 113, 83],
            [24, 35, 30],
        ],
        "B",
    )
    dem = np.fromfile(DATA / "terrain.bin", "<f4").reshape(H, W)
    rgb = colors[ground].astype(float)
    north, east = np.gradient(dem)
    slope = np.hypot(north,east)
    rgb += np.clip(-.55*north-.83*east,-.6,.6)[:,:,None]*32
    # Use slope to give contour strokes a consistent width in map space.
    distance = np.abs((dem+2.5)%5-2.5)/np.maximum(.025,slope)
    index = np.rint(dem/5).astype(int)%4 == 0
    contour = np.clip(1-distance/np.where(index,1.4,.85),0,1)
    rgb += contour[:,:,None]*np.where(index,19,10)[:,:,None]*np.array([1,.92,.65])
    rgb[ground == 14] = [24, 35, 30]
    img = Image.fromarray(rgb[::-1].clip(0, 255).astype("B")).resize(
        (int(W * s), int(H * s)), Image.Resampling.BILINEAR
    )
    d = ImageDraw.Draw(img)

    def xy(p):
        return ((p[0] - WEST) * s, (SOUTH + H - p[1]) * s)

    for x,y,height,kind in world["trees"]:
        u,v = xy((x,y))
        radius = max(1.5,height*.22*s)
        d.ellipse((u-radius,v-radius,u+radius,v+radius),fill=(34,55,43))
        d.ellipse((u-radius,v-radius,u+radius*.76,v+radius*.68),fill=(53,79,57))
        d.arc((u-radius,v-radius,u+radius*.76,v+radius*.68),195,265,fill=(93,111,74))

    # Use a separate plate so courtyard holes show the surveyed terrain beneath.
    plate = Image.new("RGBA",img.size)
    pen = ImageDraw.Draw(plate)
    pigments = {"classical":(151,148,121),"doe":(168,146,115),
                "brick":(146,112,88),"victorian":(151,112,86),
                "modern":(111,127,122),"gateway":(107,136,132),"tower":(191,179,143)}
    for building in world["buildings"]:
        for i,ring in enumerate(building["rings"]):
            points = [xy(a) for a in ring]
            if i == 0:
                pen.polygon(points,fill=pigments.get(building["style"],(135,135,115)))
            else:
                pen.polygon(points,fill=(0,0,0,0))
            pen.line(points+[points[0]],fill=(68,76,66),width=2)
            for a,b in zip(points,points[1:]):
                if b[0]-a[0] > abs(b[1]-a[1]):
                    pen.line((a,b),fill=(184,176,144),width=1)
    img.paste(plate,mask=plate.getchannel("A"))
    inside = Image.fromarray((ground[::-1]!=14).astype("B")*255).resize(img.size,Image.Resampling.NEAREST)
    img = Image.composite(img,Image.new("RGB",img.size,(24,35,30)),inside)
    img.save(DATA / "map.png", optimize=True)


if __name__ == "__main__":
    run()
