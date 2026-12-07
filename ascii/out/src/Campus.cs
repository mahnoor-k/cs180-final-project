using System;
using System.IO;
using System.IO.Compression;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Web.Script.Serialization;

namespace BerkeleyWalk
{
public sealed class Building
{
    public string name, style;
    public double[][][] rings;
    public double[] center;
}
public sealed class Bridge
{
    public double width;
    public bool raised;
    public double[][][] faces;
    internal double minX,maxX,minY,maxY;
    public int count;
    public double[][] path;
}
public sealed class Road
{
    public double[][] path;
    public bool bike;
}
public sealed class Geography
{
    public int west, south, w, h;
    public double[] gate;
    public Bridge[] decks, stairs;
    public Building[] buildings;
    public double[][][] paths, walks, creeks;
    public Road[] traffic;
    public double[][] glade, lawnSeats, trees, plazaPlanters;
}
public sealed class Site
{
    public readonly string Name, Kind, Note;
    public readonly double X, Y, Range;
    public Site(string name, string kind, double x, double y, double range, string note)
    {
        Name = name;
        Kind = kind;
        X = x;
        Y = y;
        Range = range;
        Note = note;
    }
}
public class Campus : IDisposable
{
    public static string Root = AppDomain.CurrentDomain.BaseDirectory;
    public int Heading;
    public double RX
    {
        get {
            return Heading == 2 ? -.15 : Heading == 1 ? Math.Sqrt(1 - .045 * .045) : -.72;
        }
    }
    public double RY
    {
        get {
            return Heading == 2 ? Math.Sqrt(1 - .15 * .15) : Heading == 1 ? .045 : -Math.Sqrt(1 - RX * RX);
        }
    }
    public double NX
    {
        get {
            return RY;
        }
    }
    public double NY
    {
        get {
            return -RX;
        }
    }
    public const double S = .49;
    public static readonly double C = Math.Sqrt(1 - S * S);
    public static Site[] Places = {
        new Site("Doe Memorial Library", "North terrace", 12, 75, 34,
                 "The tall north windows light the reading room. John Galen Howard designed Doe as the center of his " +
                     "classical campus plan. The library opened in 1911."),
        new Site("Memorial Glade", "The central lawn", 21, 103, 46,
                 "Stand on the lawn and look back at Doe. The open ground gives its north facade room to breathe, " +
                     "with the Campanile rising beyond the eastern end."),
        new Site("Campanile", "Campanile Esplanade", 172, 28, 31,
                 "Four clock faces overlook campus from this 93.6-meter tower. Its granite shaft rises to a marble " +
                     "spire. Inside, 61 bells form the Berkeley carillon."),
        new Site("South Hall", "The old campus", 113, -66, 25,
                 "Built in 1873, South Hall is the oldest surviving building on campus. Its brick walls and steep " +
                     "roof recall the first university buildings here."),
        new Site("Strawberry Creek", "South fork footbridge", -155, -189, 23,
                 "Here the south fork threads between tree-lined banks west of Sather Gate. The small footbridge " +
                     "connects the walks on either side. Water and footpaths share a winding route across the campus."),
        new Site("Sather Gate", "South entrance", 48, -213, 30,
                 "Jane Sather gave the gate in memory of her husband Peder. Its bronze arch and globe lamps have " +
                     "marked the old south entrance since 1910."),
        new Site("Wheeler Hall", "South terrace", 72, -124, 25,
                 "The south steps lead up to Wheeler’s granite facade. Look for the monumental arched windows and " +
                     "the pilasters above the rusticated base."),
        new Site("The Gateway", "Hearst and Arch", -344, 266, 38,
                 "The glass wings frame the route from Hearst Avenue into campus. Walk between them and under the " +
                     "upper floors to reach the south side."),
        new Site("Sproul Plaza", "Upper Sproul", 59, -277, 36,
                 "The Savio Steps face the brick plaza. Walk north through the plane trees toward Sather Gate and " +
                     "the bridge over Strawberry Creek."),
        new Site("Dwinelle Hall", "Level D entrance", -29, -155, 18,
                 "Enter here to reach the Level D corridor and its numbered rooms.")
    };
    public Geography Geo;
    public float[] Dem;
    public byte[] Block, Font;
    public ZipArchive Pack
    {
        get {
            return Heading == 2 ? eastPack : Heading == 1 ? northPack : southPack;
        }
    }
    ZipArchive northPack, southPack, eastPack;
    public Campus()
    {
        string dir = Path.Combine(Root, "data");
        var serializer = new JavaScriptSerializer();
        serializer.MaxJsonLength = 16000000;
        Geo = serializer.Deserialize<Geography>(File.ReadAllText(Path.Combine(dir, "world.json")));
        IndexStairs();
        foreach (var deck in Geo.decks)
        {
            deck.minX = deck.minY = double.PositiveInfinity;
            deck.maxX = deck.maxY = double.NegativeInfinity;
            if (deck.faces != null)
            {
                foreach (var face in deck.faces)
                    foreach (var p in face)
                    {
                        deck.minX = Math.Min(deck.minX,p[0]); deck.maxX = Math.Max(deck.maxX,p[0]);
                        deck.minY = Math.Min(deck.minY,p[1]); deck.maxY = Math.Max(deck.maxY,p[1]);
                    }
                continue;
            }
            foreach (var point in deck.path)
            {
                deck.minX = Math.Min(deck.minX,point[0]-deck.width*.5);
                deck.maxX = Math.Max(deck.maxX,point[0]+deck.width*.5);
                deck.minY = Math.Min(deck.minY,point[1]-deck.width*.5);
                deck.maxY = Math.Max(deck.maxY,point[1]+deck.width*.5);
            }
        }
        byte[] raw = File.ReadAllBytes(Path.Combine(dir, "terrain.bin"));
        Dem = new float[raw.Length / 4];
        Buffer.BlockCopy(raw, 0, Dem, 0, raw.Length);
        Block = File.ReadAllBytes(Path.Combine(dir, "collision.bin"));
        Font = File.ReadAllBytes(Path.Combine(dir, "font.bin"));
        eastPack = ZipFile.OpenRead(Path.Combine(dir, "east.glyphs"));
        northPack = ZipFile.OpenRead(Path.Combine(dir, "north.glyphs"));
        southPack = ZipFile.OpenRead(Path.Combine(dir, "campus.glyphs"));
    }
    public double Elev(double x, double y)
    {
        x = Math.Max(0, Math.Min(Geo.w - 1.001, x - Geo.west));
        y = Math.Max(0, Math.Min(Geo.h - 1.001, y - Geo.south));
        int i = (int)x + (int)y * Geo.w;
        double a = x - (int)x, b = y - (int)y;
        return (Dem[i] * (1 - a) + Dem[i + 1] * a) * (1 - b) + (Dem[i + Geo.w] * (1 - a) + Dem[i + Geo.w + 1] * a) * b;
    }
    Dictionary<int, List<Bridge>> stairIndex = new Dictionary<int, List<Bridge>>();
    int StairKey(double x, double y)
    {
        return (int)Math.Floor((x - Geo.west) / 24) + 128 * (int)Math.Floor((y - Geo.south) / 24);
    }
    void IndexStairs()
    {
        foreach (var stair in Geo.stairs)
        {
            var a = stair.path[0];
            var b = stair.path[1];
            double half = stair.width * .5;
            int first = StairKey(Math.Min(a[0], b[0]) - half, Math.Min(a[1], b[1]) - half);
            int last = StairKey(Math.Max(a[0], b[0]) + half, Math.Max(a[1], b[1]) + half);
            for (int j = first / 128; j <= last / 128; j++)
                for (int i = first % 128; i <= last % 128; i++)
                {
                    int key = j * 128 + i;
                    List<Bridge> list;
                    if (!stairIndex.TryGetValue(key, out list))
                        stairIndex[key] = list = new List<Bridge>();
                    list.Add(stair);
                }
        }
    }
    public double Floor(double x, double y, double previous = double.NegativeInfinity)
    {
        double z = Elev(x, y), u = (x + .07) * .959 + (y - 49.12) * .282, n = -(x + .07) * .282 + (y - 49.12) * .959;
        double baseZ = Elev(44.17, 21.08);
        if (u >= -.5 && u < 69.6 && n >= -.2 && n <= 1.69)
            z = Math.Max(z, baseZ + .44);
        if (u > 22.09 && u < 47.10 && n > 1.58 && n < 5.29)
            z = Math.Max(z, baseZ + .064 * (8 - Math.Floor((n - 1.58) / .46)));
        foreach (var bridge in Geo.decks)
        {
            if (x<bridge.minX-1e-8 || x>bridge.maxX+1e-8 || y<bridge.minY-1e-8 || y>bridge.maxY+1e-8)
                continue;
            if (bridge.faces != null)
            {
                foreach (var face in bridge.faces)
                {
                    var a=face[0]; var b=face[1]; var c=face[2];
                    double bx=b[0]-a[0], by=b[1]-a[1], cx=c[0]-a[0], cy=c[1]-a[1];
                    double det=bx*cy-by*cx, px=x-a[0], py=y-a[1];
                    double alongB=(px*cy-py*cx)/det, alongC=(bx*py-by*px)/det;
                    if (alongB < -1e-8 || alongC < -1e-8 || alongB+alongC > 1+1e-8) continue;
                    double height=a[2]+alongB*(b[2]-a[2])+alongC*(c[2]-a[2]);
                    if (!bridge.raised || height <= Math.Max(z,previous)+.68)
                        z=Math.Max(z,height);
                    break;
                }
                continue;
            }
            for (int i = 1; i < bridge.path.Length; i++)
            {
                var a = bridge.path[i - 1];
                var b = bridge.path[i];
                double dx = b[0] - a[0], dy = b[1] - a[1], half = bridge.width * .5;
                if (x < Math.Min(a[0], b[0]) - half || x > Math.Max(a[0], b[0]) + half ||
                    y < Math.Min(a[1], b[1]) - half || y > Math.Max(a[1], b[1]) + half)
                    continue;
                double t = ((x - a[0]) * dx + (y - a[1]) * dy) / Math.Max(.00001, dx * dx + dy * dy);
                if (t >= -1e-8 && t <= 1+1e-8 && Math.Abs((x-a[0])*dy-(y-a[1])*dx) <= half*Math.Sqrt(dx*dx+dy*dy)+1e-8)
                {
                    double deckZ = a[2] + t * (b[2] - a[2]);
                    if (!bridge.raised || deckZ <= Math.Max(z, previous) + .68)
                        z = Math.Max(z, deckZ);
                }
            }
        }
        List<Bridge> nearby;
        if (stairIndex.TryGetValue(StairKey(x, y), out nearby))
            foreach (var stair in nearby)
            {
                var a = stair.path[0];
                var b = stair.path[1];
                double dx = b[0] - a[0], dy = b[1] - a[1], len = dx * dx + dy * dy;
                double t = ((x - a[0]) * dx + (y - a[1]) * dy) / len;
                double cross = (x - a[0]) * dy - (y - a[1]) * dx;
                if (t >= -1e-8 && t <= 1+1e-8 && Math.Abs(cross) <= stair.width*.5*Math.Sqrt(len)+1e-8)
                    z = Math.Max(z, a[2] + (b[2] - a[2]) * Math.Min(stair.count-1,Math.Floor(Math.Max(0,t) * stair.count + 1e-9)) / stair.count + .08);
            }
        return z;
    }
    public bool Clear(double x, double y)
    {
        const double radius = .22;
        return CellClear(x - radius, y) && CellClear(x + radius, y) && CellClear(x, y - radius) &&
               CellClear(x, y + radius);
    }
    private bool CellClear(double x, double y)
    {
        int a = (int)Math.Floor((x - Geo.west) * 2), b = (int)Math.Floor((y - Geo.south) * 2);
        if (a < 26 || b < 26 || a >= Geo.w * 2 - 26 || b >= Geo.h * 2 - 26)
            return false;
        int p = b * Geo.w * 2 + a;
        return (Block[p >> 3] & (1 << (p & 7))) == 0;
    }
    public PointF Project(double x, double y, double z)
    {
        return new PointF((float)((x * RX + y * RY) * 25), (float)(((x * NX + y * NY) * S - z * C) * 25));
    }
    public double Depth(double x, double y, double z)
    {
        return (x * NX + y * NY) * C + z * S;
    }
    public void Dispose()
    {
        eastPack.Dispose();
        northPack.Dispose();
        southPack.Dispose();
    }
}
public sealed class Tile : IDisposable
{
    public struct WindBand
    {
        public int Left, Right, Top, Bottom, Id, BackLeft, BackRight;
        public double Phase;
    }
    public const int W = 160, H = 112, Stride = 16;
    public byte[] Cells;
    public Bitmap Image, Alternate, Previous;
    public int[] Pigment;
    public List<WindBand> Branches;
    public struct LightRun
    {
        public short Left, Right, Top, Bottom;
        public float X, Y;
        public byte Material;
    }
    public List<LightRun> LightRuns;
    public string Signature = "";
    public double ChangeTime;
    public int Age;
    public HashSet<int> Crowns = new HashSet<int>();
    public void ForgetPrevious()
    {
        if (Previous != null && Previous != Image && Previous != Alternate)
            Previous.Dispose();
        Previous = null;
    }
    public void Dispose()
    {
        ForgetPrevious();
        if (Alternate != null)
            Alternate.Dispose();
        if (Image != null)
            Image.Dispose();
        Alternate = null;
        Pigment = null;
        Branches = null;
        LightRuns = null;
        Image = null;
        Signature = "";
    }
}
public sealed partial class InkRenderer : IDisposable
{
    private Campus campus;
    static readonly int[] inkColors = MakeColors();
    static int[] MakeColors()
    {
        var colors = new int[65536 * 32];
        for (int col = 0; col < 65536; col++)
        {
            int r = (col >> 11) * 255 / 31, g = ((col >> 5) & 63) * 255 / 63, b = (col & 31) * 255 / 31;
            r = (int)Math.Round(255 * Math.Pow(r / 255.0, .88));
            g = (int)Math.Round(255 * Math.Pow(g / 255.0, .88));
            b = (int)Math.Round(255 * Math.Pow(b / 255.0, .88));
            // Keep sunlit stone luminous and give blue-green shadows a cooler undertone.
            int value = (r + 2*g + b) / 4;
            int sun = Math.Max(0,value-94), shade = Math.Max(0,112-value);
            r = Math.Max(0,Math.Min(255,r+(r-value)/9+sun/9-shade/16));
            g = Math.Max(0,Math.Min(255,g+(g-value)/9+sun/17));
            b = Math.Max(0,Math.Min(255,b+(b-value)/9-sun/22+shade/17));
            for (int i = 0; i < 32; i++)
            {
                // Reflected daylight between impressions preserves broad material values.
                int baseLight = 84 + (r + 2*g + b) / 11;
                int a = baseLight + i * (255 - baseLight) / 31;
                colors[(col << 5) + i] =
                    unchecked((int)0xff000000) | Channel(16, r, a) << 16 | Channel(25, g, a) << 8 | Channel(32, b, a);
            }
        }
        for (int i=0; i<32; i++) colors[i] = unchecked((int)0xff0d1319);
        return colors;
    }
    private Dictionary<int, Tile> cache = new Dictionary<int, Tile>();
    private int serial;
    private double lastZoom = -1;
    private bool snapSight = true;
    private readonly HashSet<int> hidden = new HashSet<int>();
    private readonly Dictionary<int, double> held = new Dictionary<int, double>();
    public bool Understory;
    public double Time;
    private PointF sight, feature;
    private double sightDepth, featureDepth;
    private bool landmark;
    public void Sight(PointF player, double depth, PointF place, double placeDepth, bool extra, double now)
    {
        sight = player;
        sightDepth = depth;
        feature = place;
        featureDepth = placeDepth;
        landmark = extra;
        Time = now;
    }
    public void ResetSight()
    {
        held.Clear();
        hidden.Clear();
        snapSight = true;
    }
    private static int Crown(byte[] data, int p)
    {
        return data[p + 8] + (data[p + 9] << 8);
    }
    private void Observe(PointF center, double depth, int radius)
    {
        for (int j = -3; j <= 2; j++)
            for (int i = -4; i <= 4; i++)
            {
                int x = (int)Math.Floor((center.X + i * radius) / 5), y = (int)Math.Floor((center.Y + j * radius) / 8);
                Tile t = Load(Div(x, Tile.W), Div(y, Tile.H));
                if (t == null)
                    continue;
                int p = (Wrap(y, Tile.H) * Tile.W + Wrap(x, Tile.W)) * Tile.Stride;
                int id = Crown(t.Cells, p);
                if (id == 0)
                    continue;
                double d = (short)(t.Cells[p + 3] + (t.Cells[p + 4] << 8)) / 16.0;
                if (d > depth - 3)
                    held[id] = Time + 1.3;
            }
    }
    private void UpdateSight()
    {
        Observe(sight, sightDepth - 5, 40);
        // Dense coverage at the head and feet catches isolated leaf tips too.
        Observe(sight, sightDepth - 2, 8);
        if (landmark)
            Observe(feature, featureDepth - 12, 86);
        hidden.Clear();
        var expired = new List<int>();
        foreach (var kv in held)
            if (kv.Value >= Time)
                hidden.Add(kv.Key);
            else
                expired.Add(kv.Key);
        foreach (var id in expired)
            held.Remove(id);
    }
    public InkRenderer(Campus c)
    {
        campus = c;
    }
    static int Channel(int bg, int ink, int alpha)
    {
        return bg + ((ink - bg) * alpha >> 8);
    }
    public int ColorAt(int packed, int alpha)
    {
        return inkColors[(packed << 5) + (alpha >> 3)];
    }
    static int Wrap(int a, int n)
    {
        return ((a % n) + n) % n;
    }
    public static int Div(double a, int n)
    {
        return (int)Math.Floor(a / n);
    }
    readonly Dictionary<int, byte[]> scaledFonts = new Dictionary<int, byte[]>();
    byte[] ScaledFont(int width, int height)
    {
        // Filter each glyph once for each cell size. A fractional zoom uses
        // alternating integer cell widths, with boundaries shared by adjacent tiles.
        int key = width * 64 + height;
        byte[] mask;
        if (scaledFonts.TryGetValue(key, out mask))
            return mask;
        mask = new byte[128 * width * height];
        for (int gy = 0; gy < height; gy++)
            for (int gx = 0; gx < width; gx++)
            {
                double x0 = 5.0 * gx / width, x1 = 5.0 * (gx + 1) / width;
                double y0 = 8.0 * gy / height, y1 = 8.0 * (gy + 1) / height;
                for (int ch = 32; ch < 127; ch++)
                {
                    double sum = 0;
                    for (int y = (int)y0; y < Math.Ceiling(y1); y++)
                        for (int x = (int)x0; x < Math.Ceiling(x1); x++)
                            sum += campus.Font[ch * 40 + y * 5 + x] * (Math.Min(x1, x + 1) - Math.Max(x0, x)) *
                                   (Math.Min(y1, y + 1) - Math.Max(y0, y));
                    mask[(ch * height + gy) * width + gx] =
                        (byte)Math.Min(31, (int)(sum / ((x1 - x0) * (y1 - y0))) / 8);
                }
            }
        scaledFonts.Add(key, mask);
        return mask;
    }
    private Bitmap ImageFor(byte[] c, double zoom, HashSet<int> reveal = null)
    {
        int w = (int)Math.Round(Tile.W * 5 * zoom), h = (int)Math.Round(Tile.H * 8 * zoom);
        var image = new Bitmap(w, h, PixelFormat.Format32bppPArgb);
        var bits = image.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.WriteOnly, image.PixelFormat);
        int cw = (int)Math.Floor(5 * zoom), ch = (int)Math.Floor(8 * zoom);
        byte[][] masks = { ScaledFont(cw, ch), ScaledFont(cw + 1, ch), ScaledFont(cw, ch + 1),
                           ScaledFont(cw + 1, ch + 1) };
        unsafe
        {
            int *dest = (int *)bits.Scan0.ToPointer();
            int top = 0;
            for (int cy = 0; cy < Tile.H; cy++)
            {
                int bottom = (int)Math.Round((cy + 1) * 8 * zoom), height = bottom - top, left = 0;
                for (int cx = 0; cx < Tile.W; cx++)
                {
                    int right = (int)Math.Round((cx + 1) * 5 * zoom), width = right - left;
                    int p = (cy * Tile.W + cx) * Tile.Stride;
                    if (reveal != null && reveal.Contains(Crown(c, p)))
                        p += 5;
                    int ink = (c[p] + (c[p + 1] << 8)) << 5;
                    byte[] mask = masks[(height - ch) * 2 + width - cw];
                    int off = c[p + 2] * width * height;
                    for (int y = top; y < bottom; y++)
                    {
                        int *row = dest + y * w + left;
                        for (int x = 0; x < width; x++)
                            row[x] = inkColors[ink + mask[off++]];
                    }
                    left = right;
                }
                top = bottom;
            }
        }
        image.UnlockBits(bits);
        return image;
    }
    private Tile Load(int x, int y)
    {
        int key = (x << 16) | (y & 65535);
        Tile t;
        if (!cache.TryGetValue(key, out t))
        {
            var entry = campus.Pack.GetEntry(x + "_" + y);
            if (entry == null)
                return null;
            t = new Tile();
            using (var s = entry.Open()) using (var m = new MemoryStream())
            {
                s.CopyTo(m);
                t.Cells = m.ToArray();
            }
            if (t.Cells.Length != Tile.W * Tile.H * Tile.Stride)
                throw new InvalidDataException("Incomplete character tile " + key);
            for (int p = 0; p < t.Cells.Length; p += Tile.Stride)
            {
                int id = Crown(t.Cells, p);
                if (id > 0)
                    t.Crowns.Add(id);
            }
            cache.Add(key, t);
        }
        return t;
    }
    public void Scene(Graphics g, int width, int height, double cx, double cy, double zoom)
    {
        serial++;
        if (lastZoom != zoom)
        {
            foreach (Tile t in cache.Values)
            {
                t.Dispose();
                t.Image = null;
            }
            lastZoom = zoom;
        }
        UpdateSight();
        double ox = width * .5 - cx * zoom, oy = height * .65 - cy * zoom;
        int x0 = Div(-ox / zoom, 800), x1 = Div((width - ox) / zoom, 800), y0 = Div(-oy / zoom, 896),
            y1 = Div((height - oy) / zoom, 896);
        for (int y = y0; y <= y1; y++)
            for (int x = x0; x <= x1; x++)
            {
                Tile t = Load(x, y);
                if (t == null)
                    continue;
                if (t.Image == null)
                {
                    t.Image = ImageFor(t.Cells, zoom);
                    PrepareBranches(t, zoom);
                }
                var ids = new HashSet<int>(t.Crowns);
                if (!Understory)
                    ids.IntersectWith(hidden);
                string signature = String.Join(",", ids);
                if (t.Signature != signature)
                {
                    t.ForgetPrevious();
                    t.Previous = t.Alternate ?? t.Image;
                    t.Alternate = ids.Count > 0 ? ImageFor(t.Cells, zoom, ids) : null;
                    t.Signature = signature;
                    t.ChangeTime = t.Age >= serial - 1 && !snapSight ? Time : -10;
                }
                t.Age = serial;
                Bitmap active = t.Alternate ?? t.Image;
                int px = (int)Math.Round(ox + x * 800 * zoom), py = (int)Math.Round(oy + y * 896 * zoom);
                double fade = (Time - t.ChangeTime) / .24;
                if (t.Previous != null && fade >= 0 && fade < 1)
                {
                    g.DrawImageUnscaled(t.Previous, px, py);
                    using (var attrs = new ImageAttributes())
                    {
                        var matrix = new ColorMatrix();
                        matrix.Matrix33 = (float)fade;
                        attrs.SetColorMatrix(matrix);
                        g.DrawImage(active, new Rectangle(px, py, active.Width, active.Height), 0, 0, active.Width,
                                    active.Height, GraphicsUnit.Pixel, attrs);
                    }
                }
                else
                {
                    t.ForgetPrevious();
                    g.DrawImageUnscaled(active, px, py);
                }
            }
        DrawWind(g, width, height, ox, oy, zoom, x0, x1, y0, y1);
        snapSight = false;
        if (cache.Count > Math.Max(32, (x1 - x0 + 1) * (y1 - y0 + 1) + 9))
        {
            var old = new List<int>();
            foreach (var kv in cache)
                if (kv.Value.Age < serial - 2)
                    old.Add(kv.Key);
            foreach (int k in old)
            {
                cache[k].Dispose();
                cache.Remove(k);
            }
        }
    }
    public double Front(double u, double v, double zoom)
    {
        int x = (int)Math.Floor(u / 5), y = (int)Math.Floor(v / 8);
        Tile t = Load(Div(x, Tile.W), Div(y, Tile.H));
        if (t == null)
            return -2048;
        int p = (Wrap(y, Tile.H) * Tile.W + Wrap(x, Tile.W)) * Tile.Stride;
        int id = Crown(t.Cells, p);
        int offset = id != 0 && (Understory || hidden.Contains(id)) ? 10 : 3;
        return (short)(t.Cells[p + offset] + (t.Cells[p + offset + 1] << 8)) / 16.0;
    }
    // Reveal the terrain immediately around the walker when a roof or crown is in front.
    public void Cutaway(Graphics g, PointF px, PointF basePoint, double depth, double zoom)
    {
        if (Front(basePoint.X, basePoint.Y - 15, zoom) < depth + 2 &&
            Front(basePoint.X, basePoint.Y - 32, zoom) < depth + 2)
            return;
        int cx = (int)Math.Floor(basePoint.X / 5), cy = (int)Math.Floor(basePoint.Y / 8);
        const int cols = 39, rows = 25;
        using (var b = new Bitmap(cols * 5, rows * 8, PixelFormat.Format32bppPArgb))
        {
            var bd = b.LockBits(new Rectangle(0, 0, b.Width, b.Height), ImageLockMode.WriteOnly, b.PixelFormat);
            unsafe
            {
                int *dst = (int *)bd.Scan0.ToPointer();
                int lastX = int.MinValue, lastY = int.MinValue;
                Tile t = null;
                for (int y = 0; y < rows; y++)
                    for (int x = 0; x < cols; x++)
                    {
                        int wc = cx + x - cols / 2, wr = cy + y - rows / 2 - 2;
                        int tx = Div(wc, Tile.W), ty = Div(wr, Tile.H);
                        if (tx != lastX || ty != lastY)
                        {
                            t = Load(tx, ty);
                            lastX = tx;
                            lastY = ty;
                        }
                        if (t == null)
                            continue;
                        int p = (Wrap(wr, Tile.H) * Tile.W + Wrap(wc, Tile.W)) * Tile.Stride;
                        int id = Crown(t.Cells, p);
                        // The canopy backing can itself be an overhead building.
                        // Use a ground sample under that slab as the cutaway floor.
                        if ((short)(t.Cells[p + 3] + (t.Cells[p + 4] << 8)) / 16.0 < depth + 2)
                            continue;
                        double rad = Math.Pow((x - 19) / 19.4, 2) + Math.Pow((y - 12) / 12.4, 2);
                        double fade = Math.Max(0, 1 - rad);
                        fade = fade * fade * (3 - 2 * fade);
                        int a = (int)(fade * 249);
                        if (a == 0)
                            continue;
                        int rgb = t.Cells[p + 12] + (t.Cells[p + 13] << 8), font = t.Cells[p + 14] * 40;
                        for (int j = 0; j < 8; j++)
                            for (int i = 0; i < 5; i++)
                            {
                                int col = ColorAt(rgb, campus.Font[font + j * 5 + i]);
                                dst[(y * 8 + j) * (cols * 5) + x * 5 + i] =
                                    (a << 24) | ((((col >> 16) & 255) * a / 255) << 16) |
                                    ((((col >> 8) & 255) * a / 255) << 8) | ((col & 255) * a / 255);
                            }
                    }
            }
            b.UnlockBits(bd);
            g.DrawImage(b, new RectangleF((float)(px.X + ((cx - cols / 2) * 5 - basePoint.X) * zoom),
                                          (float)(px.Y + ((cy - rows / 2 - 2) * 8 - basePoint.Y) * zoom),
                                          (float)(b.Width * zoom), (float)(b.Height * zoom)));
        }
    }
    public void Dispose()
    {
        ReleaseWind();
        foreach (Tile t in cache.Values)
            t.Dispose();
    }
}
}
