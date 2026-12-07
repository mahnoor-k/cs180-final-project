"""Package native survey and glyph archives as independently streamable static assets."""
from pathlib import Path
import gzip,json,re,shutil,zipfile
root=Path(__file__).resolve().parent
native=root.parent/'out'
data=native/'data'
dest=root/'dist'/'data'
dest.mkdir(parents=True,exist_ok=True)
world=json.loads((data/'world.json').read_text())
meta={k:world[k] for k in ('west','south','w','h','stairs','decks')}
meta['leafTrees']=[tree[:3] for tree in world['trees'][::4]]
meta['places']=[[n,float(x),float(y)] for n,x,y in re.findall(r'new Site\("([^"]+)", "[^"]+", ([-.\d]+), ([-.\d]+)',(native/'src/Campus.cs').read_text(encoding='utf-8-sig'))]
meta['tiles']={}
for heading in ['north','campus','east']:
    folder=dest/heading
    folder.mkdir(exist_ok=True)
    with zipfile.ZipFile(data/(heading+'.glyphs')) as archive:
        meta['tiles'][heading]=archive.namelist()
        for name in archive.namelist():
            (folder/(name+'.gz')).write_bytes(gzip.compress(archive.read(name),compresslevel=3,mtime=0))
for name in ['terrain.bin','collision.bin']:
    (dest/(name+'.gz')).write_bytes(gzip.compress((data/name).read_bytes(),mtime=0))
shutil.copy(data/'font.bin',dest)
(dest/'world.json').write_text(json.dumps(meta,separators=(',',':')))
