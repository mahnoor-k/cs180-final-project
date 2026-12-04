using System;
using System.IO;
using System.Collections.Generic;
using System.Drawing;
using System.Media;

namespace BerkeleyWalk
{
public sealed partial class Walk
{
    public bool Muted;
    public double NoticeUntil;
    SoundPlayer bells;
    double lastBell = -20;
    sealed class Stroll
    {
        public double[][] Path;
        public double[] Distance;
        public double Length, Phase, Speed, MinX, MaxX, MinY, MaxY;
        public int Color, Kind;
        public Stroll(List<double[]> points, double phase, double speed, int color, int kind)
        {
            Path = points.ToArray();
            MinX = MaxX = points[0][0];
            MinY = MaxY = points[0][1];
            foreach (var point in points)
            {
                MinX = Math.Min(MinX,point[0]); MaxX = Math.Max(MaxX,point[0]);
                MinY = Math.Min(MinY,point[1]); MaxY = Math.Max(MaxY,point[1]);
            }
            Distance = new double[Path.Length];
            for (int i = 1; i < Path.Length; i++)
                Distance[i] = Distance[i - 1] + LengthOf(Path[i][0] - Path[i - 1][0], Path[i][1] - Path[i - 1][1]);
            Length = Distance[Distance.Length - 1];
            Phase = phase;
            Speed = speed;
            Color = color;
            Kind = kind;
        }
    }
    sealed class Figure
    {
        public Bitmap Sprite;
        public RectangleF Box;
        public double Depth;
        public bool Walking;
    }
    readonly List<Stroll> students = new List<Stroll>();
    readonly List<Figure> visible = new List<Figure>();
    readonly List<PointF> currents = new List<PointF>();
    readonly List<PointF> ripples = new List<PointF>();
    static double LengthOf(double x, double y)
    {
        return Math.Sqrt(x * x + y * y);
    }
    bool TowerNear()
    {
        return LengthOf(X - 190.53, Y - 6.67) < 85;
    }
    void Listen()
    {
        if (!Persist || Muted || !TowerNear() || Clock - lastBell < 4)
            return;
        if (bells == null)
            bells = new SoundPlayer(Path.Combine(Campus.Root, "data", "carillon.wav"));
        bells.Play();
        lastBell = Clock;
    }
    void WalkSegment(List<double[]> points, Random rng)
    {
        if (points.Count < 2)
            return;
        double[] a = points[0];
        bool sproul = a[0] > 25 && a[0] < 94 && a[1] > -357 && a[1] < -178;
        var path = new Stroll(points, 0, 1 + rng.NextDouble() * .63, rng.Next(1, 8), 0);
        if (path.Length < 6 || (!sproul && rng.NextDouble() > .41))
            return;
        int count = sproul ? Math.Min(9, 2 + (int)(path.Length / 8)) : Math.Min(4, 1 + (int)(path.Length / 45));
        for (int i = 0; i < count; i++)
        {
            var person = (i == 0) ? path : new Stroll(points, 0, .91 + rng.NextDouble() * .69, rng.Next(1, 8), 0);
            person.Phase = (i + rng.NextDouble()) / count * person.Length * 2;
            students.Add(person);
        }
    }
    void BuildLife()
    {
        Random rng = new Random(1868);
        foreach (var path in World.Geo.walks)
        {
            var run = new List<double[]>();
            // Split at actual obstacles, including piers and railings.
            for (int j = 1; j < path.Length; j++)
            {
                var a = path[j - 1];
                var b = path[j];
                int n = Math.Max(1, (int)Math.Ceiling(LengthOf(b[0] - a[0], b[1] - a[1]) / .48));
                for (int k = j == 1 ? 0 : 1; k <= n; k++)
                {
                    double t = k / (double)n, x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t;
                    if (!World.Clear(x, y))
                    {
                        WalkSegment(run, rng);
                        run.Clear();
                    }
                    else if (k == n || run.Count == 0 || k % 5 == 0)
                        run.Add(new double[] { x, y });
                }
            }
            WalkSegment(run, rng);
        }
        // Short, clear runs near surveyed trees. Each squirrel pauses between bounds.
        foreach (var tree in World.Geo.trees)
        {
            if (rng.NextDouble() > .22)
                continue;
            double angle = rng.NextDouble() * Math.PI * 2, length = 3 + rng.NextDouble() * 6;
            double x = tree[0] + 1.2 * Math.Cos(angle), y = tree[1] + 1.2 * Math.Sin(angle);
            bool clear = true;
            for (double t = 0; t <= length; t += .35)
                clear &= World.Clear(x + t * Math.Cos(angle), y + t * Math.Sin(angle));
            if (clear)
                students.Add(new Stroll(
                    new List<double[]> { new double[] { x, y },
                                         new double[] { x + length * Math.Cos(angle), y + length * Math.Sin(angle) } },
                    rng.NextDouble() * 8, 1.6, 0, 3));
        }
        foreach (var road in World.Geo.traffic)
        {
            var r =
                new Stroll(new List<double[]>(road.path), 0, road.bike ? 3.7 : 6.3, rng.Next(1, 7), road.bike ? 2 : 1);
            if (r.Length < 9)
                continue;
            r.Phase = rng.NextDouble() * r.Length * 2;
            if (r.Length > 28 || road.bike)
                students.Add(r);
            if (!road.bike && r.Length > 48)
                students.Add(new Stroll(new List<double[]>(road.path), r.Phase + r.Length, 4.2, 3, 2));
        }
        foreach (var river in World.Geo.creeks)
            for (int j = 1; j < river.Length; j++)
            {
                var a = river[j - 1];
                var b = river[j];
                double len = LengthOf(b[0] - a[0], b[1] - a[1]);
                for (double n = 0; n < len; n += 2.8)
                {
                    currents.Add(new PointF((float)((b[0]-a[0])/len), (float)((b[1]-a[1])/len)));
                    ripples.Add(
                        new PointF((float)(a[0] + (b[0] - a[0]) * n / len), (float)(a[1] + (b[1] - a[1]) * n / len)));
                }
            }
    }
    // Project and depth-test every actor against the same revealed character tile used for scenery.
    bool ActorPoint(double x, double y, double z, double height, double zoom, double ox, double oy, int w, int h,
                    out PointF s)
    {
        var p = World.Project(x, y, z);
        s = new PointF((float)(ox + p.X * zoom), (float)(oy + p.Y * zoom));
        return s.X > -100 && s.X < w + 100 && s.Y > -25 && s.Y < h + 100 &&
               Ink.Front(p.X, p.Y - height * 16, zoom) <= World.Depth(x, y, z + height) + 1.2;
    }
    readonly Dictionary<Bitmap, Bitmap> actorImages = new Dictionary<Bitmap, Bitmap>();
    double actorZoom = -1;
    void ClearActorImages()
    {
        foreach (var image in actorImages.Values)
            image.Dispose();
        actorImages.Clear();
    }
    readonly Dictionary<Bitmap, Bitmap> silhouettes = new Dictionary<Bitmap, Bitmap>();
    void CastWalkingShadow(Graphics g, Bitmap pose, RectangleF box, float baseline)
    {
        Bitmap silhouette;
        if (!silhouettes.TryGetValue(pose, out silhouette))
        {
            silhouette = new Bitmap(pose.Width, pose.Height);
            using (var ink = Graphics.FromImage(silhouette))
            using (var tint = new System.Drawing.Imaging.ImageAttributes())
            {
                var color = new System.Drawing.Imaging.ColorMatrix();
                color.Matrix00 = color.Matrix11 = color.Matrix22 = 0;
                color.Matrix40 = .065f; color.Matrix41 = .10f; color.Matrix42 = .13f;
                color.Matrix33 = .43f;
                tint.SetColorMatrix(color);
                ink.DrawImage(pose, new Rectangle(0,0,pose.Width,pose.Height), 0,0,pose.Width,pose.Height,
                              GraphicsUnit.Pixel,tint);
            }
            silhouettes.Add(pose,silhouette);
        }
        // The two axes lie on the pavement, along and across the afternoon sun.
        double r=World.RX, s=World.RY;
        var cross = new PointF((float)((.55*r-.83*s)*box.Width),
                               (float)((.55*s+.83*r)*box.Width*.49));
        var cast = new PointF((float)((.83*r+.55*s)*box.Height*.72),
                              (float)((.83*s-.55*r)*box.Height*.72*.49));
        var top = new PointF(box.X+box.Width*.5f-cross.X*.5f+baseline*cast.X,
                             box.Y+box.Height*baseline-cross.Y*.5f+baseline*cast.Y);
        g.DrawImage(silhouette,new PointF[]{top,new PointF(top.X+cross.X,top.Y+cross.Y),
                                            new PointF(top.X-cast.X,top.Y-cast.Y)});
    }
    void DrawFigure(Graphics g, Figure figure, double zoom)
    {
        var r = figure.Box;
        Bitmap image;
        if (!actorImages.TryGetValue(figure.Sprite, out image))
        {
            image = new Bitmap(Math.Max(1, (int)Math.Round(r.Width)), Math.Max(1, (int)Math.Round(r.Height)));
            using (var gr = Graphics.FromImage(image))
            {
                if (!figure.Walking) Text(gr, ";::::", image.Width * .40f, image.Height * .84f,
                     F("Consolas", (float)(12 * zoom), FontStyle.Bold), Color.FromArgb(125, 35, 45, 41));
                gr.DrawImage(figure.Sprite, new Rectangle(0, 0, image.Width, image.Height));
            }
            actorImages.Add(figure.Sprite, image);
        }
        if (figure.Walking) CastWalkingShadow(g,figure.Sprite,r,63f/71f);
        g.DrawImageUnscaled(image, (int)Math.Round(r.X), (int)Math.Round(r.Y));
    }
    void DrawLife(Graphics g, int w, int h, double camx, double camy, double zoom)
    {
        double ox = w * .5 - camx * zoom, oy = h * .65 - camy * zoom;
        DrawPlazaSeats(g,w,h,ox,oy,zoom);
        visible.Clear();
        foreach (var s in students)
        {
            if (X < s.MinX - 190 || X > s.MaxX + 190 || Y < s.MinY - 190 || Y > s.MaxY + 190)
                continue;
            double cycle = (Clock * s.Speed + s.Phase) % (s.Length * 2);
            if (s.Kind == 3)
            {
                double phase = (Clock * s.Speed + s.Phase) % (s.Length * 2 + 10);
                cycle = Math.Min(s.Length, phase) + Math.Max(0, Math.Min(s.Length, phase - s.Length - 5));
            }
            bool reverse = cycle > s.Length;
            double along = reverse ? s.Length * 2 - cycle : cycle;
            // Ease into each turn over the last walking pace on the path.
            if (s.Kind == 0)
            {
                double end = Math.Min(along, s.Length-along);
                if (end < 1.2)
                {
                    double t0 = end / 1.2;
                    double eased = end * t0 * (2-t0);
                    along = along < s.Length*.5 ? eased : s.Length-eased;
                }
            }
            int i = Array.BinarySearch(s.Distance, along);
            if (i < 0)
                i = ~i;
            i = Math.Min(s.Path.Length - 1, Math.Max(1, i));
            var a = s.Path[i - 1];
            var b = s.Path[i];
            double len = Math.Max(.001, s.Distance[i] - s.Distance[i - 1]), t = (along - s.Distance[i - 1]) / len;
            double dx = (b[0] - a[0]) / len, dy = (b[1] - a[1]) / len;
            double x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t;
            if (Math.Abs(x - X) + Math.Abs(y - Y) > 240)
                continue;
            if (reverse)
            {
                dx = -dx;
                dy = -dy;
            }
            if (s.Kind == 1 || s.Kind == 2)
            {
                double lane = s.Kind == 1 ? 1.7 : .85;
                x += lane * dy;
                y -= lane * dx;
            }
            double z = World.Floor(x, y);
            PointF p;
            if (!ActorPoint(x, y, z, s.Kind == 3 ? .35 : 1.5, zoom, ox, oy, w, h, out p))
                continue;
            double vx = dx * World.RX + dy * World.RY, vy = dx * World.NX + dy * World.NY;
            int face = Math.Abs(vx) > .72 ? (vx < 0 ? 2 : 3) : (vy > 0 ? 1 : 0);
            Bitmap sprite;
            RectangleF box;
            if (s.Kind == 0)
            {
                sprite = Person(face, (int)Math.Round(Math.Sin(along * 3.8 + s.Color) * 2), s.Color);
                box = new RectangleF(p.X - (float)(21 * zoom), p.Y - (float)(63 * zoom), (float)(42 * zoom),
                                     (float)(71 * zoom));
            }
            else if (s.Kind == 3)
            {
                sprite = Squirrel(vx < 0, Math.Sin(along * 8) > 0);
                box = new RectangleF(p.X-(float)(18*zoom),p.Y-(float)(18*zoom),(float)(36*zoom),(float)(22*zoom));
            }
            else
            {
                int angle = (int)Math.Round(Math.Atan2(vy, vx) * 8 / Math.PI + 16) % 16;
                sprite = Vehicle(s.Kind, angle, s.Color);
                box = new RectangleF(p.X - (float)(68 * zoom), p.Y - (float)(69 * zoom), (float)(136 * zoom),
                                     (float)(112 * zoom));
            }
            visible.Add(new Figure { Sprite = sprite, Box = box, Walking = s.Kind == 0, Depth = World.Depth(x, y, z) });
        }
        for (int i = 0; i < World.Geo.lawnSeats.Length; i++)
        {
            var seat = World.Geo.lawnSeats[i];
            PointF q = new PointF((float)seat[0], (float)seat[1]);
            if (LengthOf(q.X - X, q.Y - Y) > 145)
                continue;
            PointF p;
            double z = World.Elev(q.X, q.Y);
            if (!ActorPoint(q.X, q.Y, z, 1, zoom, ox, oy, w, h, out p))
                continue;
            double gesture = (Clock + i*2.73) % (6.5 + i%4);
            int pose = gesture < 1.1 ? 2 : gesture < 1.5 || gesture > 6.2+i%4 ? 1 : 0;
            visible.Add(new Figure { Sprite = Seated(i % 7 + 1, i%3, pose), Depth = World.Depth(q.X, q.Y, z),
                                     Box = new RectangleF(p.X - (float)(18 * zoom), p.Y - (float)(32 * zoom),
                                                          (float)(36 * zoom), (float)(36 * zoom)) });
        }
        visible.Sort((a, b) => a.Depth.CompareTo(b.Depth));
        if (actorZoom != zoom)
        {
            ClearActorImages();
            actorZoom = zoom;
        }
        foreach (var f in visible)
            DrawFigure(g, f, zoom);
        if (LengthOf(X - 45.185, Y + 269.994) < 135)
            for (int jet = 0; jet < 3; jet++)
            {
                double x = 45.185 + Math.Cos(jet * 2.094) * 1.25, y = -269.994 + Math.Sin(jet * 2.094) * 1.25;
                for (int k = 0; k < 7; k++)
                {
                    double t = (Clock * 1.15 + k / 7.0 + jet * .28) % 1;
                    double z = World.Elev(x, y) + .35 + 1.8 * 4 * t * (1 - t);
                    PointF p;
                    if (ActorPoint(x + .28 * t, y, z, 0, zoom, ox, oy, w, h, out p))
                        Text(g, t < .55 ? "|" : "'", p.X, p.Y, F("Consolas", (float)(8 * zoom)),
                             Color.FromArgb(174, 209, 225, 217));
                }
            }
        if(LengthOf(X-45.185,Y+269.994)<85)
            for(int jet=0;jet<3;jet++){
                double cx=45.465+Math.Cos(jet*2.094)*1.25,cy=-269.994+Math.Sin(jet*2.094)*1.25;
                double phase=(Clock*.8+jet*.37)%1,radius=.13+.98*phase,z=World.Elev(cx,cy)+.39;
                var color=Color.FromArgb((int)(199*(1-phase)),198,228,217);
                for(int i=0;i<12;i++){
                    double angle=i*Math.PI/6;
                    PointF p;
                    if(ActorPoint(cx+radius*Math.Cos(angle),cy+radius*Math.Sin(angle),z,0,zoom,ox,oy,w,h,out p))
                        Text(g,i%3==0?".":"~",p.X,p.Y,F("Consolas",(float)(8*zoom),FontStyle.Bold),color);
                }
            }
        for (int i = 0; i < ripples.Count; i++)
        {
            PointF q = ripples[i];
            if (Math.Abs(q.X - X) + Math.Abs(q.Y - Y) > 105)
                continue;
            double t = (Clock * .48 + i * .618) % 1;
            if (t < .08 || t > .94)
                continue;
            double x = q.X + currents[i].X * t * 2.8, y = q.Y + currents[i].Y * t * 2.8;
            double z = World.Elev(x, y) + .09;
            PointF p;
            if (ActorPoint(x, y, z, 0, zoom, ox, oy, w, h, out p))
                Text(g, t > .34 && t < .75 ? "~- " : "~", p.X, p.Y, F("Consolas", (float)(10 * zoom)),
                     Color.FromArgb(140, 166, 214, 209));
        }
        Flocks(g,w,h,ox,oy,zoom);
        FallingLeaves(g,w,h,ox,oy,zoom);
        Air(g, w, h, ox, oy, zoom);
    }

    static readonly int[] shirts = { 0, 0xb25e52, 0x769aa9, 0x34578a, 0xe2b33e, 0x60856e, 0xcba6ac, 0xede6cb };
    static readonly int[] skinInk = { 0xe6bc8e, 0x98684e, 0xd9ad87, 0xb77c55, 0x805544, 0xe5bd9f, 0xc48f72, 0xaa7558 };
    static readonly int[] hairInk = { 0x544941, 0x342d2b, 0x625046, 0x373133, 0x332d2c, 0x845f43, 0x4a3830, 0x403637 };
    Bitmap Squirrel(bool left, bool bound)
    {
        int key = 5200 + (left ? 2 : 0) + (bound ? 1 : 0);
        Bitmap image;
        if (sprites.TryGetValue(key, out image))
            return image;
        image = new Bitmap(36, 22);
        using (var gr = Graphics.FromImage(image))
        {
            var fur = Color.FromArgb(151, 125, 100);
            var f = F("Consolas", 10, FontStyle.Bold);
            Text(gr, "C", 1, 0, f, Color.FromArgb(194, 167, 133));
            Text(gr, "S", 3, 4, f, fur);
            Text(gr, "om", 9, bound ? 4 : 7, f, fur);
            Text(gr, "^.", 20, bound ? 1 : 3, f, Color.FromArgb(197, 168, 133));
            Text(gr, bound ? "/  '" : "u u", 8, 12, f, Color.FromArgb(97, 83, 68));
        }
        if (left)
            image.RotateFlip(RotateFlipType.RotateNoneFlipX);
        sprites[key] = image;
        return image;
    }
    void DrawPlazaSeats(Graphics g, int w, int h, double ox, double oy, double zoom)
    {
        if (World.Geo.plazaPlanters == null || Math.Abs(X+18)+Math.Abs(Y+150)>120) return;
        using (Pen timber = new Pen(Color.FromArgb(175,172,150), (float)Math.Max(1,2.5*zoom)))
        using (Pen edge = new Pen(Color.FromArgb(78,80,70), (float)Math.Max(1,1.3*zoom)))
        foreach (var bed in World.Geo.plazaPlanters)
        {
            double z = World.Elev(bed[0],bed[1]);
            for (int side=0; side<4; side++)
            {
                double ux = side%2==0 ? .959 : -.284, uy = side%2==0 ? .284 : .959;
                int sign = side<2 ? 1 : -1;
                double nx=-uy*sign, ny=ux*sign;
                double offset=side%2==0 ? 1.36 : 1.78, half=side%2==0 ? 2 : 1.225;
                for (int slat=0; slat<4; slat++)
                {
                    double off=offset+(slat<2 ? -.22 : (slat-2.5)*.30);
                    double x=bed[0]+nx*off,y=bed[1]+ny*off, height=z+(slat==0 ? 1.13 : slat==1 ? .87 : .64);
                    PointF center;
                    if (!ActorPoint(x,y,height,0,zoom,ox,oy,w,h,out center)) continue;
                    PointF a=World.Project(x-ux*half,y-uy*half,height), b=World.Project(x+ux*half,y+uy*half,height);
                    g.DrawLine(slat==1 ? edge : timber,(float)(ox+a.X*zoom),(float)(oy+a.Y*zoom),
                               (float)(ox+b.X*zoom),(float)(oy+b.Y*zoom));
                }
            }
        }
    }
    Bitmap Seated(int variant, int activity, int pose)
    {
        int key = 2000 + activity*32 + pose*8 + variant;
        Bitmap b;
        if (sprites.TryGetValue(key, out b))
            return b;
        b = new Bitmap(48, 48);
        using (var g = Graphics.FromImage(b))
        {
            var f = F("Consolas", 10, FontStyle.Bold);
            string[] shape = { "   @o", "   8o", "  mMM", "  MMMv", "  HHH&", " xx===xx", "ww/  \\ww" };
            if (activity == 1) shape[5] = "  xx==/x";
            if (activity == 2) shape[6] = " ww/   w";
            for (int i = 0; i < shape.Length; i++)
                Text(g, shape[i], i < 3 ? pose : 0, i * 5 + (i < 2 && activity == 0 ? pose : 0), f,
                     Color.FromArgb(unchecked((int)0xff000000) | (i == 0   ? hairInk[variant]
                                                                  : i == 1 ? skinInk[variant]
                                                                  : i < 5  ? shirts[variant]
                                                                           : 0x475f69)));
            if (activity == 0)
            {
                Text(g, "v=", 23, 20, f, Color.Wheat);
                if (pose != 0) Text(g, pose == 1 ? "/" : "|", 29, 16, f, Color.Ivory);
            }
            else if (activity == 1)
                Text(g, pose == 2 ? "o/" : pose == 1 ? "/o" : "_o", 23, 20-pose*3,
                     f, Color.FromArgb(unchecked((int)0xff000000) | skinInk[variant]));
        }
        sprites.Add(key, b);
        return b;
    }
    Bitmap Vehicle(int kind, int angle, int variant)
    {
        int key = 3000 + kind * 256 + angle * 8 + variant;
        Bitmap b;
        if (sprites.TryGetValue(key, out b))
            return b;
        b = new Bitmap(136, 112);
        double dir = angle * Math.PI / 8, cs = Math.Cos(dir), sn = Math.Sin(dir);
        var marks = new List<Tuple<double, float, float, char, int>>();
        Action<double, double, double, char, int> dot = (u, v, z, c, ink) =>
        {
            double n = u * sn + v * cs;
            marks.Add(Tuple.Create(n * Campus.C + z * Campus.S, (float)(67 + (u * cs - v * sn) * 25),
                                   (float)(65 + (n * Campus.S - z * Campus.C) * 25), c, ink));
        };
        if (kind == 1)
        {
            for (double u = -2.1; u <= 2.1; u += .17)
                for (double v = -.86; v <= .86; v += .17)
                {
                    bool cab = u > -.99 && u < .91 && Math.Abs(v) < .74;
                    double roof = cab ? 1.32 - .19 * Math.Abs(u) : .72;
                    int col = cab && (u > .46 || u < -.67) ? 0x668695 : shirts[variant];
                    dot(u, v, .37, '=', 0x343e43);
                    dot(u, v, roof, cab ? '=' : 'x', col);
                    if (Math.Abs(v) > .64 && Math.Abs(u) < .75)
                        dot(u, v, .96, 'H', 0x3e565d);
                    if (Math.Abs(v) > .70 && (Math.Abs(u - 1.25) < .26 || Math.Abs(u + 1.25) < .26))
                        dot(u, v, .25, 'O', 0x27343a);
                }
        }
        else
        {
            foreach (double center in new double[] { -.62, .62 })
                for (int j = 0; j < 16; j++)
                    dot(center + .31 * Math.Cos(j * Math.PI / 8), 0, .32 + .31 * Math.Sin(j * Math.PI / 8), 'o',
                        0x344546);
            for (int j = 0; j <= 10; j++)
            {
                double t = j * .1;
                dot(-.62 + t * 1.24, 0, .32 + Math.Sin(t * Math.PI) * .45, '/', 0xb89762);
                dot(.4 + t * .24, 0, .93 - t * .61, '|', 0x43585c);
                dot(-.12 + t * .30, 0, .80 + t * .53, 'H', shirts[variant]);
            }
            dot(.18, 0, 1.45, '@', 0xb99471);
            dot(.18, 0, 1.55, 'm', 0x344757);
        }
        marks.Sort((a, c) => a.Item1.CompareTo(c.Item1));
        using (var g = Graphics.FromImage(b)) foreach (var m in marks)
            Text(g, m.Item4.ToString(), m.Item2 - 2, m.Item3 - 3, F("Consolas", 8, FontStyle.Bold),
                 Color.FromArgb(unchecked((int)0xff000000) | m.Item5));
        sprites.Add(key, b);
        return b;
    }
    sealed class PlazaBird
    {
        public double X,Y,FromX,FromY,Start=-100;
    }
    readonly PlazaBird[] plazaBirds=new PlazaBird[15];
    static readonly double[,] clearings={{55,-274},{32,115},{47,-211}};
    static readonly double[] flightTurns={0,.7,-.7,1.4,-1.4,Math.PI};
    void Flocks(Graphics g,int w,int h,double ox,double oy,double zoom)
    {
        for(int site=0;site<3;site++){
            double ax=clearings[site,0],ay=clearings[site,1];
            if(LengthOf(X-ax,Y-ay)>85)continue;
            for(int i=0;i<5;i++){
                int key=site*5+i;
                var b=plazaBirds[key]??(plazaBirds[key]=new PlazaBird{X=ax+3*Math.Cos(i*2.4),Y=ay+2.6*Math.Sin(i*2.4)});
                double age=Clock-b.Start;
                if(age>3 && LengthOf(X-b.X,Y-b.Y)<4.5-i*.21){
                    double flee=Math.Atan2(b.Y-Y,b.X-X)+Math.Sin(i)*.35;
                    foreach(double turn in flightTurns){
                        double tx=b.X+Math.Cos(flee+turn)*(5+i*.45),ty=b.Y+Math.Sin(flee+turn)*(5+i*.45);
                        if(LengthOf(tx-ax,ty-ay)>14||!World.Clear(tx,ty))continue;
                        b.FromX=b.X;b.FromY=b.Y;b.X=tx;b.Y=ty;b.Start=Clock;age=0;break;
                    }
                }
                double t=Math.Min(1,age/1.8),ease=t*t*(3-2*t);
                double x=b.FromX+(b.X-b.FromX)*ease,y=b.FromY+(b.Y-b.FromY)*ease,z=World.Floor(x,y)+.09;
                PointF p;
                if(ActorPoint(x,y,z,0,zoom,ox,oy,w,h,out p))
                    Text(g,".",p.X,p.Y,F("Consolas",(float)(9*zoom),FontStyle.Bold),Color.FromArgb(140,67,69,58));
                double beat=(Clock*.62+i*.37)%1;
                double lift=t<1?Math.Sin(t*Math.PI)*(1.4+i*.14):(beat<.18?.18*Math.Sin(beat/.18*Math.PI):0);
                if(!ActorPoint(x,y,z+lift+.1,0,zoom,ox,oy,w,h,out p))continue;
                Text(g,"o",p.X,p.Y-(float)(2*zoom),F("Consolas",(float)(14*zoom),FontStyle.Bold),Color.FromArgb(210,200,172));
                string glyph=t<1?(Math.Sin(age*18+i)>0?"\\v/":"/v\\"):(Math.Sin(Clock*2.3+i*3.7)>.72?"o,":"o'");
                Text(g,glyph,p.X,p.Y,F("Consolas",(float)(14*zoom),FontStyle.Bold),Color.FromArgb(56,66,69));
            }
        }
    }
    // Leaves release in small groups, turn edge-on in descent, then skim the ground.
    void FallingLeaves(Graphics g, int w, int h, double ox, double oy, double zoom)
    {
        for (int index = 0; index < World.Geo.trees.Length; index += 4)
        {
            var tree = World.Geo.trees[index];
            if (Math.Abs(tree[0]-X)+Math.Abs(tree[1]-Y) > 100) continue;
            int id = index/4;
            double period = 7 + id%5;
            for (int leaf = 0; leaf < 3; leaf++)
            {
                double age = (Clock + id*2.39 + leaf*.46) % period;
                double fall = 3.5 + (id%4)*.3;
                if (age > fall+1.2) continue;
                double t = Math.Min(1,age/fall), angle = id + leaf*2.1 + age*2.65;
                double x = tree[0]+2*Math.Cos(id)+1.45*age+.67*Math.Sin(angle);
                double y = tree[1]+2*Math.Sin(id)+.58*age+.48*Math.Cos(angle);
                double z = World.Elev(x,y)+.12+Math.Min(9,tree[2]*.62)*(1-t*t);
                PointF p;
                if (!ActorPoint(x,y,z,0,zoom,ox,oy,w,h,out p)) continue;
                double turn = Math.Sin(angle);
                string mark = age>fall ? "-" : turn>.38 ? "/" : turn<-.38 ? "\\" : "'";
                int alpha = (int)(200*Math.Min(1,age*4)*Math.Min(1,(fall+1.2-age)*2));
                var ink = turn>.1 ? Color.FromArgb(alpha,228,203,130) : Color.FromArgb(alpha,132,123,65);
                Text(g,mark,p.X,p.Y,F("Consolas",(float)(11*zoom),FontStyle.Bold),ink);
            }
        }
    }
    void Air(Graphics g, int w, int h, double ox, double oy, double zoom)
    {
        int cx = (int)Math.Floor(X / 42), cy = (int)Math.Floor(Y / 42);
        for (int j = cy - 3; j <= cy + 3; j++)
            for (int i = cx - 3; i <= cx + 3; i++)
            {
                int seed = unchecked(i * 65719 ^ j * 93199) & 65535;
                bool bird = seed % 8 == 0;
                double t = Clock * (bird ? .19 : .43) + seed;
                double x = i * 42 + 21 + Math.Sin(t) * (bird ? 24 : 8),
                       y = j * 42 + 19 + Math.Cos(t * .83) * (bird ? 18 : 3);
                double z = World.Elev(x, y) + (bird ? 14 + Math.Sin(t * .55) * 4 : 3.2 + Math.Sin(t) * 1.6);
                PointF p;
                if (!ActorPoint(x, y, z, 0, zoom, ox, oy, w, h, out p))
                    continue;
                double beat = Math.Sin(Clock * 8 + seed);
                bool gliding = Math.Sin(t * 2.8) > .18;
                string ch = bird ? (gliding ? "-v-" : beat > .32 ? "\\v/" : beat < -.32 ? "/v\\" : "-v-")
                                 : (seed % 3 == 0 ? "'" : Math.Sin(t*3) > 0 ? "/" : "\\");
                Text(g, ch, p.X, p.Y, F("Consolas", (float)((bird ? 12 : 7) * zoom), FontStyle.Bold),
                     bird            ? Color.FromArgb(63, 75, 77)
                     : seed % 3 == 0 ? Color.Ivory
                                     : Color.FromArgb(169, 136, 68));
            }
    }
}
}
