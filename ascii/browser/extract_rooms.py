from pathlib import Path
import subprocess,json,re,math
from collections import defaultdict
import argparse
parser=argparse.ArgumentParser(description="Extract labeled CAD spaces and door swings using LibreDWG.")
parser.add_argument("plans",type=Path)
parser.add_argument("dwgread")
args=parser.parse_args()
root=args.plans
dest=Path(__file__).resolve().parent/"dist/data"
def contains(poly,p):
 x,y=p;return sum((a[1]>y)!=(b[1]>y) and x<(b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0] for a,b in zip(poly,poly[1:]+poly[:1]))%2
def area(poly):return abs(sum(a[0]*b[1]-a[1]*b[0] for a,b in zip(poly,poly[1:]+poly[:1])))/2
buildings=defaultdict(dict)
for f in sorted(root.rglob('*.dwg')):
 building=f.stem.split('-')[0]; code=f.stem.split('-')[-1].removeprefix('0'); floors=buildings[building]; d=json.loads(subprocess.check_output([args.dwgread,'-O','minJSON',str(f)],stderr=subprocess.DEVNULL));o=d['OBJECTS']; layers={i['handle'][-1]:i['name'] for i in o if i.get('object')=='LAYER'}
 def layer(i):return layers.get(i.get('layer',[0])[-1])
 outlines=[i['points'] for i in o if i.get('entity')=='LWPOLYLINE' and layer(i) in ('triGrossAreaLayer','GSF')]
 if not outlines:continue
 outer=max(outlines,key=area)
 x0=min(x for x,y in outer);y0=max(y for x,y in outer)
 def pt(p):return [round((p[0]-x0)*.0254,2),round((y0-p[1])*.0254,2)]
 polys=[i['points'] for i in o if i.get('entity')=='LWPOLYLINE' and layer(i) in ('triSpaceLayer','A-AREA')]
 liftLabels=defaultdict(list);liftPolys={};liftDoors={};entrances=[];rooms={}; lifts={}; halls=[]; stairs={}; stairPolys={}; stairDoors={}
 for i in o:
  if i.get('entity')!='MTEXT' or layer(i) not in ('A-AREA-IDEN','A-AREA-ID'):continue
  t=re.sub(r'^.*;','',i['text']).strip('{} ');p=i['ins_pt'][:2]
  if layer(i)=='A-AREA-ID':
   shaft=re.fullmatch(r'(?:[0-9A-Z]+)ELEV0*(\d+)',t)
   if not shaft:continue
   t='ELEV '+shaft.group(1)
  t=re.sub(r'^(STRS|STAIRS?|ELEV)[: ]*0*(\d+)$',r'\1 \2',t)
  numbered=bool(re.fullmatch(r'\d{2,4}[A-Z]{0,2}',t))
  if not (numbered or re.fullmatch(r'(?:STRS|STAIRS?|ELEV) \d+',t) or re.search(r'CORR|LOBBY|VEST',t)):continue
  if not contains(outer,p):continue
  match=sorted((q for q in polys if contains(q,p)),key=area)
  if numbered and match:
   if t not in rooms:rooms[t]={'point':pt(p),'outline':[pt(v) for v in match[0]] if match else []}
  elif t.startswith('ELEV'):
   if match:
    sid=str(int(t.split()[-1]))
    polygon=tuple(tuple(pt(v)) for v in match[0])
    liftLabels[polygon].append((int(layer(i)=='A-AREA-ID'),sid,pt(p)))
  elif re.fullmatch(r'(?:STRS|STAIRS?) \d+',t):
   sid=str(int(t.split()[-1]));stairs[sid]=pt(p)
   if match:stairPolys[sid]=[pt(v) for v in match[0]]

  elif match and code!='B02':
   poly=[pt(v) for v in match[0]]
   if poly not in halls:halls.append(poly)
 # The facility space ID identifies the shaft when a display label conflicts.
 # Ambiguous IDs on separate shaft polygons are excluded on this sheet.
 byShaft=defaultdict(list)
 for polygon,labels in liftLabels.items():
  priority=max(row[0] for row in labels)
  best=[row for row in labels if row[0]==priority]
  if len({row[1] for row in best})==1:
   _,sid,pos=best[0];byShaft[sid].append((polygon,pos))
 for sid,candidates in byShaft.items():
  if len(candidates)==1:liftPolys[sid],lifts[sid]=candidates[0]
 # Match CAD door swings to the teaching space and circulation space on opposite sides.
 portals=[]; hallDoors=[]
 for i in o:
  if i.get('entity')!='ARC' or layer(i)!='A-DOOR':continue
  r=i['radius']*.0254
  if not .55<r<1.7:continue
  normal=i.get('extrusion',[0,0,1]); flip=-1 if normal[2]<0 else 1
  if abs(normal[2])<.999:continue
  cx,cy=pt([flip*i['center'][0],i['center'][1]])
  for angle in (i['start_angle'],i['end_angle']):
   dx,dy=flip*math.cos(angle),-math.sin(angle)
   mx,my=cx+r*.5*dx,cy+r*.5*dy
   for sign in (-1,1):
    a=[round(mx+sign*dy*.6,2),round(my-sign*dx*.6,2)]
    b=[round(mx-sign*dy*.6,2),round(my+sign*dx*.6,2)]
    hall=next((j for j,h in enumerate(halls) if contains(h,a)),None)
    if hall is None:continue
    if not contains(outer, [x0+b[0]/.0254,y0-b[1]/.0254]):
     door={'hall':hall,'p':a,'outside':b}
     if door not in entrances:entrances.append(door)
    peer=next((j for j,h in enumerate(halls) if j!=hall and contains(h,b)),None)
    if peer is not None and hall<peer:
     edge={'from':hall,'to':peer,'a':a,'b':b}
     if edge not in hallDoors:hallDoors.append(edge)
    for sid,poly in stairPolys.items():
     if contains(poly,b):
      edge={'hall':hall,'p':a,'inside':b}
      edges=stairDoors.setdefault(sid,[])
      if edge not in edges:edges.append(edge)
    for n,room in rooms.items():
     if room['outline'] and contains(room['outline'],b):
      portal={'room':n,'hall':hall,'hallPoint':a,'roomPoint':b}
      if portal not in portals:portals.append(portal)
 # A sliding lift door can be drawn as parallel lines on the door layer.
 # Require samples on opposite sides to be inside a labeled shaft and hall.
 for item in o:
  if item.get("entity")!="LINE" or layer(item)!="A-DOOR":continue
  a,b=pt(item["start"]),pt(item["end"])
  length=math.dist(a,b)
  if not .65<=length<=2.4:continue
  dx,dy=(b[0]-a[0])/length,(b[1]-a[1])/length
  midpoint=[(a[0]+b[0])/2,(a[1]+b[1])/2]
  for sign in [-1,1]:
   hallpt=[round(midpoint[0]+sign*dy*.56,2),round(midpoint[1]-sign*dx*.56,2)]
   shaftpt=[round(midpoint[0]-sign*dy*.56,2),round(midpoint[1]+sign*dx*.56,2)]
   for sid,poly in liftPolys.items():
    if not contains(poly,shaftpt):continue
    for hall,h in enumerate(halls):
     if contains(h,hallpt):
      edges=liftDoors.setdefault(sid,[])
      edge={"hall":hall,"p":hallpt,"inside":shaftpt}
      if edge not in edges:edges.append(edge)
 floors[code]={'liftDoors':liftDoors,'entrances':entrances,'stairs':stairs,'stairDoors':stairDoors,'source':f.name,'outline':[pt(v) for v in outer],'rooms':rooms,'lifts':lifts,'halls':halls,'doors':portals,'passages':hallDoors}
 print(code,len(hallDoors),len(halls))
for name,plans in buildings.items():
 (dest/(name.lower().replace(' ','')+'-plans.json')).write_text(json.dumps(plans,separators=(',',':')))

subprocess.run(['node',str(Path(__file__).with_name('build_directory.mjs'))],check=True)
