using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.IO;
using System.Windows.Forms;
using System.Diagnostics;
using System.Web.Script.Serialization;

namespace BerkeleyWalk
{
public sealed class SavedWalk
{
    public int version, visits, zoom, pin, heading;
    public bool muted, north;
    public double x, y;
}
public sealed partial class Walk : IDisposable
{
    public Campus World;
    public InkRenderer Ink;
    public Bitmap Survey;
    static readonly PointF GatewaySouth = new PointF(-338,188);
    public bool Paused;
    public double X, Y, VX, VY, CamX, CamY, Travel, Clock, FaceX, FaceY = -1;
    public double Feet;
    public int Zoom = 2, Visits, Pin = -1, Selected, Mode;
    public string Nearby = "", District = "";
    public readonly double[] Scales = { .25, .4375, .625, .875, 1.25, 1.75 };
    public HashSet<Keys> KeysDown = new HashSet<Keys>();
    public bool Bare = false;
    public readonly bool Persist;
    private double locationTimer;
    private bool dirty;
    public bool SaveIssue;
    private string saveFile = Path.Combine(Campus.Root, "save", "walk.json");
    public Walk(bool persist, string customSave = null)
    {
        if (customSave != null)
            saveFile = customSave;
        Persist = persist;
        World = new Campus();
        Ink = new InkRenderer(World);
        Survey = new Bitmap(Path.Combine(Campus.Root, "data", "map.png"));
        Jump(0, false);
        if (persist && File.Exists(saveFile))
        {
            try
            {
                var s = new JavaScriptSerializer().Deserialize<SavedWalk>(File.ReadAllText(saveFile));
                if (s != null && s.version == 1)
                {
                    Muted = s.muted;
                    World.Heading = s.heading == 2 ? 2 : s.north ? 1 : 0;
                    if (World.Clear(s.x, s.y))
                    {
                        X = s.x;
                        Y = s.y;
                    }
                    else if (s.x > World.Geo.west && s.x < World.Geo.west + World.Geo.w && s.y > World.Geo.south &&
                             s.y < World.Geo.south + World.Geo.h)
                    {
                        bool found = false;
                        for (int r = 1; r <= 18 && !found; r++)
                            for (int angle = 0; angle < 16 && !found; angle++)
                            {
                                double x = s.x + r * Math.Cos(angle * Math.PI / 8),
                                       y = s.y + r * Math.Sin(angle * Math.PI / 8);
                                if (World.Clear(x, y))
                                {
                                    X = x;
                                    Y = y;
                                    found = true;
                                }
                            }
                    }
                    Visits = s.visits & ((1 << Campus.Places.Length) - 1);
                    Pin = s.pin >= 0 && s.pin < Campus.Places.Length ? s.pin : -1;
                    Zoom = Math.Max(0, Math.Min(5, s.zoom));
                }
            }
            catch (IOException)
            {
            }
            catch (ArgumentException)
            {
            }
            catch (InvalidOperationException)
            {
            }
        }
        Snap();
        Locate();
        BuildLife();
    }
    public int Count
    {
        get {
            int n = 0;
            for (int i = 0; i < Campus.Places.Length; i++)
                if ((Visits & (1 << i)) != 0)
                    n++;
            return n;
        }
    }
    public void Save()
    {
        if (!Persist || !dirty)
            return;
        var s = new SavedWalk { version = 1,     x = X,     y = Y,         zoom = Zoom,
                                visits = Visits, pin = Pin, muted = Muted, heading = World.Heading, north = World.Heading == 1 };
        try
        {
            // Preserve notes from another open walk when its save reached disk first.
            if (File.Exists(saveFile))
            {
                try
                {
                    var current = new JavaScriptSerializer().Deserialize<SavedWalk>(File.ReadAllText(saveFile));
                    if (current != null && current.version == 1)
                    {
                        Visits |= current.visits & ((1 << Campus.Places.Length) - 1);
                        s.visits = Visits;
                    }
                }
                catch (ArgumentException)
                {
                }
                catch (InvalidOperationException)
                {
                }
            }
            Directory.CreateDirectory(Path.GetDirectoryName(saveFile));
            string tmp = saveFile + "." + Process.GetCurrentProcess().Id + ".tmp";
            File.WriteAllText(tmp, new JavaScriptSerializer().Serialize(s));
            if (File.Exists(saveFile))
                File.Replace(tmp, saveFile, null);
            else
                File.Move(tmp, saveFile);
            dirty = false;
            SaveIssue = false;
        }
        catch (IOException)
        {
            SaveIssue = true;
        }
        catch (UnauthorizedAccessException)
        {
            SaveIssue = true;
        }
    }
    public void Snap()
    {
        Feet = World.Floor(X, Y);
        var p = Point();
        CamX = p.X;
        CamY = p.Y;
    }
    public PointF Point()
    {
        return World.Project(X, Y, Feet);
    }
    public void Jump(int i, bool adjust)
    {
        Paused = false;
        SetHeading(i == 3 ? 2 : i == 4 || i == 5 || i == 6 || i == 7 || i == 8 ? 1 : 0);
        Site s = Campus.Places[i];
        X = i == 7 ? GatewaySouth.X : s.X;
        Y = i == 7 ? GatewaySouth.Y : s.Y;
        if (!World.Clear(X, Y))
        {
            bool found = false;
            for (int r = 1; r < 20 && !found; r++)
                for (int a = 0; a < 16 && !found; a++)
                {
                    double x = X + r * Math.Cos(a * Math.PI / 8), y = Y + r * Math.Sin(a * Math.PI / 8);
                    if (World.Clear(x, y))
                    {
                        X = x;
                        Y = y;
                        found = true;
                    }
                }
        }
        VX = VY = 0;
        FaceX = 0;
        FaceY = -1;
        Mode = 0;
        Selected = i;
        if (adjust)
            Zoom = i == 2 ? 0 : i == 5 ? 3 : (i == 0 || i == 1 || i == 6) ? 1 : 2;
        Ink.ResetSight();
        Snap();
        Locate();
        dirty = true;
    }
    public void SetHeading(int heading)
    {
        if (World.Heading == heading)
            return;
        World.Heading = heading;
        bool understory = Ink.Understory;
        Ink.Dispose();
        Ink = new InkRenderer(World);
        Ink.Understory = understory;
        VX = VY = 0;
        Snap();
        dirty = true;
    }
    public void SetZoom(int d)
    {
        Zoom = Math.Max(0, Math.Min(Scales.Length - 1, Zoom + d));
        dirty = true;
    }
    private bool Held(params Keys[] keys)
    {
        foreach (var k in keys)
            if (KeysDown.Contains(k))
                return true;
        return false;
    }
    public void Step(double elapsed)
    {
        double dt = Math.Min(.065, elapsed);
        if (Paused) return;
        if (Mode != 0)
        {
            VX = VY = 0;
            return;
        }
        Clock += dt;
        double sx = (Held(Keys.D, Keys.Right) ? 1 : 0) - (Held(Keys.A, Keys.Left) ? 1 : 0);
        double sy = (Held(Keys.S, Keys.Down) ? 1 : 0) - (Held(Keys.W, Keys.Up) ? 1 : 0);
        double mag = Math.Sqrt(sx * sx + sy * sy);
        if (mag > 0)
        {
            sx /= mag;
            sy /= mag;

        }
        double speed = Held(Keys.ShiftKey, Keys.LShiftKey, Keys.RShiftKey) ? 10.5 : 4.9;
        double ex = (sx * World.RX + sy * World.NX) * speed, ey = (sx * World.RY + sy * World.NY) * speed;
        double pull = 1 - Math.Exp(-dt * (mag > 0 ? 8.7 : 13));
        VX += (ex - VX) * pull;
        VY += (ey - VY) * pull;
        if (Math.Abs(VX) + Math.Abs(VY) < .012)
        {
            VX = VY = 0;
        }
        double actualSpeed = Math.Sqrt(VX * VX + VY * VY);
        if (actualSpeed > .16)
        {
            FaceX = (VX * World.RX + VY * World.RY) / actualSpeed;
            FaceY = (VX * World.NX + VY * World.NY) / actualSpeed;
        }
        double dx = VX * dt, dy = VY * dt;
        int steps = Math.Max(1, (int)Math.Ceiling(Math.Sqrt(dx * dx + dy * dy) / .16));
        double ox = X, oy = Y;
        for (int i = 0; i < steps; i++)
        {
            if (World.Clear(X + dx / steps, Y))
                X += dx / steps;
            if (World.Clear(X, Y + dy / steps))
                Y += dy / steps;
        }
        Feet += (World.Floor(X, Y, Feet) - Feet) * (1 - Math.Exp(-dt * 19));
        double dist = Math.Sqrt((X - ox) * (X - ox) + (Y - oy) * (Y - oy));
        Travel += dist;
        if (dist > .0001)
            dirty = true;
        PointF dest = Point();
        dest.X += (float)((VX * World.RX + VY * World.RY) * 2.4);
        dest.Y += (float)((VX * World.NX + VY * World.NY) * 1.2);
        double follow = 1 - Math.Exp(-dt * 7.8);
        CamX += (dest.X - CamX) * follow;
        CamY += (dest.Y - CamY) * follow;
        locationTimer -= dt;
        if (locationTimer <= 0)
        {
            Locate();
            locationTimer = .3;
        }
    }
    double DistanceToWall(Building building, out PointF closest)
    {
        double best = double.MaxValue;
        closest = new PointF((float)building.center[0],(float)building.center[1]);
        foreach (var ring in building.rings)
            for (int i = 1; i < ring.Length; i++)
            {
                var a = ring[i-1];
                double dx = ring[i][0] - a[0], dy = ring[i][1] - a[1];
                double t = Math.Max(0, Math.Min(1, ((X-a[0])*dx+(Y-a[1])*dy) / Math.Max(.0001,dx*dx+dy*dy)));
                double px = a[0]+t*dx, py = a[1]+t*dy;
                double d = (px-X)*(px-X)+(py-Y)*(py-Y);
                if (d >= best) continue;
                best = d;
                closest = new PointF((float)px,(float)py);
            }
        return Math.Sqrt(best);
    }
    public void Locate()
    {
        double best = double.MaxValue;
        int found = -1;
        int oldEntries = Visits;
        for (int i = 0; i < Campus.Places.Length; i++)
        {
            Site s = Campus.Places[i];
            double d = Math.Sqrt((X - s.X) * (X - s.X) + (Y - s.Y) * (Y - s.Y));
            if (i == 7) d = Math.Min(d,LengthOf(X-GatewaySouth.X,Y-GatewaySouth.Y));
            if (d < s.Range)
            {
                Visits |= 1 << i;
                if (Pin == i)
                {
                    Pin = -1;
                    dirty = true;
                }
                if (d < best)
                {
                    best = d;
                    found = i;
                }
            }
        }
        if (Visits != oldEntries && Clock > 2)
        {
            NoticeUntil = Clock + 4;
            dirty = true;
        }
        if (found >= 0)
        {
            Nearby = Campus.Places[found].Name;
            District = Campus.Places[found].Kind;
            return;
        }
        best = 29;
        string name = "";
        foreach (var b in World.Geo.buildings)
        {
            if (String.IsNullOrEmpty(b.name) || Math.Abs(X - b.center[0]) > 160 || Math.Abs(Y - b.center[1]) > 160)
                continue;
            PointF wall;
            double distance = DistanceToWall(b, out wall);
            if (distance < best)
            {
                best = distance;
                name = b.name;
            }
        }
        Nearby = name.Length > 0 ? name : "Campus Park";
        District = name.Length > 0 ? "Nearby building"
                   : X < -170      ? "West campus"
                   : Y > 180       ? "North campus"
                                   : "Central campus";
    }
    public void Toggle(int m)
    {
        Mode = Mode == m ? 0 : m;
        KeysDown.Clear();
        VX = VY = 0;
    }
    public void Key(Keys key)
    {
        if (key == Keys.Space && Mode == 0)
        {
            Paused = !Paused;
            KeysDown.Clear();
            return;
        }
        if (key == Keys.V)
        {
            Muted = !Muted;
            dirty = true;
            if (Muted && bells != null)
                bells.Stop();
            return;
        }
        if (key == Keys.C && Mode == 0)
        {
            Listen();
            return;
        }
        if (key == Keys.Escape)
        {
            Mode = 0;
            KeysDown.Clear();
            return;
        }
        if (key == Keys.M)
        {
            Toggle(1);
            return;
        }
        if (key == Keys.J)
        {
            Toggle(2);
            return;
        }
        if (key == Keys.F1 || key == Keys.OemQuestion)
        {
            Toggle(3);
            return;
        }
        if (Mode != 0)
        {
            if (Mode == 1 || Mode == 2)
            {
                if (key == Keys.Up || key == Keys.W)
                    Selected = (Selected + Campus.Places.Length - 1) % Campus.Places.Length;
                if (key == Keys.Down || key == Keys.S)
                    Selected = (Selected + 1) % Campus.Places.Length;
                if (key >= Keys.D1 && key <= Keys.D9)
                    Selected = (int)key - (int)Keys.D1;
                if (key == Keys.Enter)
                    Jump(Selected, true);
                if (key == Keys.P)
                {
                    Pin = Pin == Selected ? -1 : Selected;
                    dirty = true;
                    Mode = 0;
                }
            }
            return;
        }
        if (key == Keys.Oemplus || key == Keys.Add)
            SetZoom(1);
        if (key == Keys.OemMinus || key == Keys.Subtract)
            SetZoom(-1);
        if (key == Keys.R)
            SetHeading((World.Heading + 1) % 3);
        if (key == Keys.H)
            Bare = !Bare;
        if (key == Keys.T)
        {
            Ink.Understory = !Ink.Understory;
            Ink.ResetSight();
        }
    }
    public void Dispose()
    {
        if (bells != null)
            bells.Dispose();
        ClearActorImages();
        foreach (var shadow in silhouettes.Values) shadow.Dispose();
        foreach (var p in sprites.Values)
            p.Dispose();
        foreach (var p in typefaces.Values)
            p.Dispose();
        foreach (var b in brushes.Values)
            b.Dispose();
        Survey.Dispose();
        Ink.Dispose();
        World.Dispose();
    }
}

public sealed partial class Walk
{
    static Color cream = Color.FromArgb(238, 232, 214), gold = Color.FromArgb(224, 190, 125),
                 muted = Color.FromArgb(167, 177, 161), line = Color.FromArgb(64, 77, 67),
                 dark = Color.FromArgb(19, 29, 27);
    Dictionary<string, Font> typefaces = new Dictionary<string, Font>();
    Dictionary<int, SolidBrush> brushes = new Dictionary<int, SolidBrush>();
    Font F(string family, float size, FontStyle style = FontStyle.Regular)
    {
        string id = family + "-" + size + "-" + style;
        Font f;
        if (!typefaces.TryGetValue(id, out f))
        {
            f = new Font(family, size, style, GraphicsUnit.Pixel);
            typefaces[id] = f;
        }
        return f;
    }
    SolidBrush Brush(Color c)
    {
        int k = c.ToArgb();
        SolidBrush b;
        if (!brushes.TryGetValue(k, out b))
        {
            b = new SolidBrush(c);
            brushes[k] = b;
        }
        return b;
    }
    void Text(Graphics g, string s, float x, float y, Font font, Color color)
    {
        g.DrawString(s, font, Brush(color), x, y, StringFormat.GenericTypographic);
    }
    void Right(Graphics g, string s, float x, float y, Font font, Color color)
    {
        Text(g, s, x - g.MeasureString(s, font, 10000, StringFormat.GenericTypographic).Width, y, font, color);
    }
    void Rule(Graphics g, Color c, float x1, float y1, float x2, float y2, float thick = 1)
    {
        using (var p = new Pen(c, thick)) g.DrawLine(p, x1, y1, x2, y2);
    }
    void Caps(Graphics g, string text, float x, float y, Color c, float size = 10)
    {
        var f = F("Consolas", size);
        foreach (char a in text.ToUpperInvariant())
        {
            Text(g, a.ToString(), x, y, f, c);
            x += size * .73f;
        }
    }
    class ActionBox
    {
        public RectangleF R;
        public Action Fn;
    }
    List<ActionBox> hits = new List<ActionBox>();
    void Hit(RectangleF r, Action fn)
    {
        hits.Add(new ActionBox { R = r, Fn = fn });
    }
    public void Click(float x, float y)
    {
        for (int i = hits.Count - 1; i >= 0; i--)
            if (hits[i].R.Contains(x, y))
            {
                hits[i].Fn();
                return;
            }
    }
    public bool IsButton(float x, float y)
    {
        foreach (var hit in hits)
            if (hit.R.Contains(x, y))
                return true;
        return false;
    }
    float Hint(Graphics g, string key, string label, float x, float y, Action action = null)
    {
        var font = F("Consolas", 11);
        float kw = Math.Max(20, g.MeasureString(key, font).Width + 7);
        g.FillRectangle(Brush(Color.FromArgb(35, 44, 39)), x, y, kw, 19);
        using (var pen = new Pen(line)) g.DrawRectangle(pen, x + .5f, y + .5f, kw - 1, 18);
        Text(g, key, x + (kw - g.MeasureString(key, font, 100, StringFormat.GenericTypographic).Width) / 2, y + 2, font,
             cream);
        Text(g, label, x + kw + 7, y + 1, F("Segoe UI", 12), muted);
        float w = kw + 7 + g.MeasureString(label, F("Segoe UI", 12)).Width;
        if (action != null)
            Hit(new RectangleF(x - 4, y - 7, w + 8, 32), action);
        return w;
    }
    public void Draw(Graphics g, int w, int h)
    {
        hits.Clear();
        g.Clear(Color.FromArgb(13, 19, 25));
        g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        if (Mode == 1 || Mode == 2)
        {
            Atlas(g, w, h);
            return;
        }
        if (Mode == 3)
        {
            Help(g, w, h);
            return;
        }
        int top = Bare ? 0 : 49, foot = Bare ? 0 : 39, sh = h - top - foot;
        double scale = Scales[Zoom];
        // A short window still needs enough sky above the Campanile at skyline zoom.
        if (Zoom == 0 && sh < 695) scale = sh < 510 ? .15625 : sh < 600 ? .1875 : .21875;
        var state = g.Save();
        g.SetClip(new Rectangle(0, top, w, sh));
        g.TranslateTransform(0, top);
        // At the skyline zoom, keep the spire and the walker in the same frame.
        double towerDistance = Math.Sqrt((X - 190.53) * (X - 190.53) + (Y - 6.67) * (Y - 6.67));
        double lift = Zoom == 0 ? Math.Max(0, Math.Min(1, (85 - towerDistance) / 48)) * sh * .205 / scale : 0;
        if (Zoom == 1 && (Nearby == "Doe Memorial Library" || Nearby == "Memorial Glade" || Nearby == "Wheeler Hall"))
            lift = sh * .075 / scale;
        if (Zoom == 2 && Nearby == "South Hall")
            lift = -sh * .10 / scale;
        double viewY = CamY - lift;
        var bp = Point();
        double pd = World.Depth(X, Y, Feet);
        double fx = X, fy = Y, fh = 1;
        bool extra = false;
        // Protect an elevation as well as the ground around the walker.
        foreach (var b in World.Geo.buildings)
        {
            if (b.name.Length == 0)
                continue;
            double dx = b.center[0] - X, dy = b.center[1] - Y;
            if (dx * dx + dy * dy > 85 * 85)
                continue;
            if (b.name == Nearby || (Nearby == "Memorial Glade" && b.style == "doe") ||
                (Nearby == "Sather Tower" && b.style == "tower") ||
                (Nearby == "Sproul Plaza" && b.name == "Sproul Hall"))
            {
                fx = b.center[0];
                fy = b.center[1];
                fh = b.style == "tower" ? 16 : 8;
                // On a long building the student is looking at the nearest elevation.
                // Its courtyard or geometric center can be several wings away.
                if (b.name == Nearby && b.style != "tower" && b.style != "doe")
                {
                    PointF wall;
                    DistanceToWall(b, out wall);
                    fx = wall.X;
                    fy = wall.Y;
                    fh = 4.3;
                }
                extra = true;
                break;
            }
        }
        if (Math.Abs(X - 43) + Math.Abs(Y + 195) < 65)
        {
            fx = 43.15;
            fy = -195.31;
            fh = 3;
            extra = true;
        }
        else if (Nearby == "Strawberry Creek")
        {
            fx = -155;
            fy = -188;
            fh = 1.2;
            extra = true;
        }
        var focus = World.Project(fx, fy, World.Floor(fx, fy) + fh);
        Ink.Sight(new PointF(bp.X, bp.Y - 15), pd, focus, World.Depth(fx, fy, World.Floor(fx, fy) + fh), extra, Clock);
        Ink.Scene(g, w, sh, CamX, viewY, scale);
        var px = new PointF((float)(w * .5 + (bp.X - CamX) * scale), (float)(sh * .65 + (bp.Y - viewY) * scale));
        DrawLife(g, w, sh, CamX, viewY, scale);
        Ink.Cutaway(g, px, bp, World.Depth(X, Y, Feet), scale);
        Walker(g, px, scale);
        g.Restore(state);
        if (Bare)
            return;
        Bar(g, w);
        // The location caption fades directly into the scene like a field-plate caption.
        int band = Math.Min(126, sh / 3);
        using (var fade = new LinearGradientBrush(new Rectangle(0, h - foot - band, w, band + 1),
                                                  Color.FromArgb(0, 12, 21, 20), Color.FromArgb(220, 12, 21, 20), 90))
        {
            g.FillRectangle(fade, 0, h - foot - band, w, band);
        }
        float baseY = h - foot - 80;
        Rule(g, gold, 29, baseY + 6, 50, baseY + 6, 2);
        Caps(g, District, 59, baseY, gold);
        Text(g, Nearby, 26, baseY + 15, F("Georgia", Nearby.Length > 37 ? 25 : 31), cream);
        Compass(g, w - 56, top + 54);
        if (SaveIssue)
        {
            Right(g, "Save pending", w - 28, h - foot - 35, F("Consolas", 12), gold);
        }
        else if (Pin >= 0)
        {
            var d = Campus.Places[Pin];
            double dist = Math.Sqrt(Math.Pow(d.X - X, 2) + Math.Pow(d.Y - Y, 2));
            string label = d.Name + "   " + Math.Round(dist) + " m";
            Right(g, label, w - 26, h - foot - 30, F("Consolas", 12), gold);
        }
        else
        {
            Right(g, Count + " / " + Campus.Places.Length, w - 28, h - foot - 53, F("Georgia", 23), cream);
            Right(g,
                  Clock < NoticeUntil
                      ? (Count == Campus.Places.Length ? "FIELD JOURNAL COMPLETE" : "FIELD NOTE RECORDED")
                      : "LANDMARKS VISITED",
                  w - 28, h - foot - 26, F("Consolas", 10), Clock < NoticeUntil ? gold : muted);
        }
        g.FillRectangle(Brush(dark), 0, h - foot, w, foot);
        Rule(g, line, 0, h - foot, w, h - foot);
        float hx = 25;
        hx += Hint(g, "WASD", "Walk", hx, h - 28) + 17;
        hx += Hint(g, "Shift", "Run", hx, h - 28) + 17;
        if (w > 800)
            hx += Hint(g, "+ / -", "Zoom", hx, h - 28) + 16;
        if (w > 1000)
            hx += Hint(g, "R", "Turn view", hx, h - 28) + 16;
        if (w > 1000 && TowerNear())
            Hint(g, "C", Muted ? "Bells muted" : "Listen to bells", hx, h - 28, delegate { Listen(); });
        float rx = w - ((w > 800) ? 353 : 289);
        rx += Hint(g, "M", "Campus map", rx, h - 28, delegate { Toggle(1); }) + 17;
        rx += Hint(g, "J", "Field notes", rx, h - 28, delegate { Toggle(2); }) + 17;
        Hint(g, "?", "Help", rx, h - 28, delegate { Toggle(3); });
    }
    void Bar(Graphics g, int w)
    {
        g.FillRectangle(Brush(dark), 0, 0, w, 49);
        Rule(g, line, 0, 48, w, 48);
        // A tiny typographic Campanile forms the imprint.
        Text(g, "^", 25, 5, F("Consolas", 12), gold);
        Text(g, "H", 25, 13, F("Consolas", 12), gold);
        Text(g, "||", 25, 23, F("Consolas", 9), gold);
        Rule(g, gold, 23, 36, 35, 36);
        Text(g, "Berkeley", 47, 6, F("Georgia", 27), cream);
        Rule(g, line, 160, 12, 160, 36);
        Caps(g, "Campus walks", 176, 19, muted, 11);
        Right(g, (Paused ? "PAUSED   /   SPACE TO RESUME" : "AFTERNOON") + "    /    ELEV. " + Math.Round(World.Floor(X, Y)) + " M", w - 26, 19, F("Consolas", 11),
              gold);
    }
    void Compass(Graphics g, float x, float y)
    {
        using (var b = new SolidBrush(Color.FromArgb(140, 14, 24, 24))) g.FillEllipse(b, x - 25, y - 25, 50, 50);
        using (var p = new Pen(Color.FromArgb(102, 151, 156, 133))) g.DrawEllipse(p, x - 24, y - 24, 48, 48);
        float ax = (float)World.RY, ay = (float)(World.NY * Campus.S), len = (float)Math.Sqrt(ax * ax + ay * ay);
        ax /= len;
        ay /= len;
        PointF[] diamond = { new PointF(x + ax * 14, y + ay * 14), new PointF(x - ay * 3, y + ax * 3),
                             new PointF(x + ay * 3, y - ax * 3) };
        g.FillPolygon(Brush(gold), diamond);
        diamond[0] = new PointF(x - ax * 13, y - ay * 13);
        g.FillPolygon(Brush(muted), diamond);
        Text(g, "N", x + ax * 31 - 3, y + ay * 31 - 6, F("Consolas", 10), cream);
        if (Pin >= 0)
        {
            Site s = Campus.Places[Pin];
            var to = World.Project(s.X, s.Y, World.Floor(X, Y));
            var p = Point();
            double dx = to.X - p.X, dy = to.Y - p.Y, mag = Math.Max(.01, Math.Sqrt(dx * dx + dy * dy));
            g.FillEllipse(Brush(gold), (float)(x + 22 * dx / mag - 2.5), (float)(y + 22 * dy / mag - 2.5), 5, 5);
        }
    }
    Dictionary<int, Bitmap> sprites = new Dictionary<int, Bitmap>();
    Bitmap Person(int facing, int stride, int variant = 0)
    {
        int key = variant * 100 + facing * 10 + stride + 3;
        Bitmap b;
        if (sprites.TryGetValue(key, out b))
            return b;
        // Each letter in the costume plan selects a printed glyph and its ink.
        string[] rows = { "    hhHH    ", "   mhHHHh   ", "   hHHhhF   ", "    wffF    ", "    sss     ",
                          "   cCCbCc   ", "  cCBbBbCc  ", "  cCBGGBCc  ", "  cCBgGBCc  ", "  wcBGGBCc  ",
                          "  w CbbbCw  ", "   cCCCCCw  ", "    dd DD   ", "    dd DD   ", "    d  DD   ",
                          "    d   D   ", "   qq   QQ  " };
        b = new Bitmap(58, 116, PixelFormat.Format32bppArgb);
        for (int y = 0; y < rows.Length; y++)
            for (int x = 0; x < rows[y].Length; x++)
            {
                char c = rows[y][x];
                if (c == ' ')
                    continue;
                int rgb;
                char glyph;
                switch (c)
                {
                case 'h':
                    rgb = 0x9d8268;
                    glyph = 'm';
                    break;
                case 'H':
                case 'm':
                    rgb = 0x544941;
                    glyph = 'W';
                    break;
                case 'w':
                case 'f':
                    rgb = 0xe6bc8e;
                    glyph = '&';
                    break;
                case 'F':
                    rgb = 0x9e7760;
                    glyph = '8';
                    break;
                case 's':
                    rgb = 0xd57843;
                    glyph = '=';
                    break;
                case 'C':
                    rgb = 0xf2e9c9;
                    glyph = 'M';
                    break;
                case 'c':
                    rgb = 0xb0c8bf;
                    glyph = 'H';
                    break;
                case 'b':
                    rgb = 0x785a3e;
                    glyph = '=';
                    break;
                case 'B':
                    rgb = 0xdba24c;
                    glyph = 'H';
                    break;
                case 'G':
                    rgb = 0xffc369;
                    glyph = '#';
                    break;
                case 'g':
                    rgb = 0xf4d992;
                    glyph = '=';
                    break;
                case 'd':
                    rgb = 0x89a7aa;
                    glyph = 'H';
                    break;
                case 'D':
                    rgb = 0x536f7c;
                    glyph = 'H';
                    break;
                default:
                    rgb = 0x4b443e;
                    glyph = 'W';
                    break;
                }
                if (facing == 1 && "BGgb".IndexOf(c) >= 0)
                {
                    rgb = x == 4 ? 0xafbcad : 0xe9dfc1;
                    glyph = 'H';
                }
                if (facing == 0 && y == 3)
                {
                    rgb = 0xb58f65;
                    glyph = 'w';
                }
                if (variant > 0)
                {
                    if ("wfF".IndexOf(c) >= 0 && !(facing == 0 && y == 3))
                        rgb = c == 'F' ? (skinInk[variant] >> 1 & 0x7f7f7f) + (skinInk[variant] >> 2 & 0x3f3f3f) : skinInk[variant];
                    if (c == 'H' || c == 'm' || (facing == 0 && y == 3))
                        rgb = hairInk[variant];
                    if ("Cc".IndexOf(c) >= 0)
                        rgb = shirts[variant];
                    if ("GbBg".IndexOf(c) >= 0)
                        rgb = variant % 2 == 1 ? 0x526b78 : 0x75614d;
                }
                if (facing >= 2 && y >= 5 && y <= 10 && (x <= 2 || x >= 9))
                    continue;
                int walk = y > 12 ? (x < 6 ? stride : -stride) : 0;
                int arm = (x < 3 || x > 8) && y >= 6 && y <= 10 ? (x < 5 ? stride : -stride) : 0;
                int px = (facing == 3 ? 11 - x : x) * 4 + 3, py = y * 6 + 4 + walk * 2 + arm;
                if (facing >= 2 && y >= 13)
                    px += walk * (y - 12);
                for (int j = 0; j < 8; j++)
                    for (int i = 0; i < 5; i++)
                    {
                        int a = World.Font[(int)glyph * 40 + j * 5 + i];
                        if (a < 12)
                            continue;
                        int old = b.GetPixel(px + i, py + j).A;
                        b.SetPixel(px + i, py + j,
                                   Color.FromArgb(Math.Max(old, Math.Min(255, (int)(a * 1.28))),
                                                  Color.FromArgb(unchecked((int)0xff000000) | rgb)));
                    }
            }
        sprites[key] = b;
        return b;
    }
    void Walker(Graphics g, PointF pt, double zoom)
    {
        bool moving = Math.Abs(VX) + Math.Abs(VY) > .22;
        int stride = moving ? (int)Math.Round(Math.Sin(Travel * 4.3) * 2) : 0;
        int facing = Math.Abs(FaceY) >= Math.Abs(FaceX) ? (FaceY >= 0 ? 1 : 0) : (FaceX < 0 ? 2 : 3);
        float z = (float)zoom, sw = 48 * z, sh = 83 * z,
              bob = moving ? (float)Math.Abs(Math.Sin(Travel * 4.3)) * 1.35f * z : 0;
        Bitmap pose = Person(facing, stride);
        CastWalkingShadow(g,pose,new RectangleF(pt.X-sw*.5f,pt.Y-sh*.91f,sw,sh),.91f);
        g.InterpolationMode = zoom >= 1.2 ? InterpolationMode.NearestNeighbor : InterpolationMode.HighQualityBilinear;
        g.DrawImage(pose, new RectangleF(pt.X - sw * .5f, pt.Y - sh * .91f - bob, sw, sh));
    }
}
}
