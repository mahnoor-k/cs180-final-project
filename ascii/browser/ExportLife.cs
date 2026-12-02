using System;
using System.Reflection;
using System.IO;
using System.Drawing;
using System.Drawing.Imaging;
using System.Collections.Generic;
using System.Web.Script.Serialization;
using BerkeleyWalk;
public static class ExportLife {
 public static void Main(string[] args){string native=args[0],dest=args[1];
 Campus.Root=native; using(var g=new Walk(false)){
 var flags=BindingFlags.NonPublic|BindingFlags.Instance;
 var paths=(System.Collections.IEnumerable)typeof(Walk).GetField("students",flags).GetValue(g);
 var entries=new List<object>();
 foreach(var path in paths) entries.Add(path);
 var geo=g.World.Geo;
 var serializer=new JavaScriptSerializer {MaxJsonLength=20000000};
 File.WriteAllText(Path.Combine(dest,"life.json"),serializer.Serialize(new {routes=entries,seats=geo.lawnSeats,beds=geo.plazaPlanters,creeks=geo.creeks,places=Campus.Places,buildings=geo.buildings}));
 var meta=new Dictionary<string,int[]>(); int row=0,col=0,tall=0;
 using(var atlas=new Bitmap(2048,4096))using(var pen=Graphics.FromImage(atlas)){
 Action<string,string,object[]> add=(key,name,parameters)=>{
 Bitmap b=(Bitmap)typeof(Walk).GetMethod(name,flags).Invoke(g,parameters);
 if(col+b.Width>2048){col=0;row+=tall;tall=0;}
 pen.DrawImageUnscaled(b,col,row);meta[key]=new int[]{col,row,b.Width,b.Height};
 col+=b.Width;tall=Math.Max(tall,b.Height);
 };
 for(int color=1;color<8;color++)for(int face=0;face<4;face++)for(int stride=-2;stride<=2;stride++)
 add("p/"+color+"/"+face+"/"+stride,"Person",new object[]{face,stride,color});
 for(int color=1;color<8;color++)for(int activity=0;activity<3;activity++)for(int pose=0;pose<3;pose++)
 add("s/"+color+"/"+activity+"/"+pose,"Seated",new object[]{color,activity,pose});
 for(int kind=1;kind<=2;kind++)for(int angle=0;angle<16;angle++)for(int color=1;color<7;color++)
 add("v/"+kind+"/"+angle+"/"+color,"Vehicle",new object[]{kind,angle,color});
 for(int side=0;side<2;side++)for(int bound=0;bound<2;bound++)
 add("q/"+side+"/"+bound,"Squirrel",new object[]{side==1,bound==1});
 using(var crop=atlas.Clone(new Rectangle(0,0,2048,row+tall),PixelFormat.Format32bppArgb))
 crop.Save(Path.Combine(dest,"actors.png"),ImageFormat.Png);
 File.WriteAllText(Path.Combine(dest,"actors.json"),serializer.Serialize(meta));
 }}}
}
