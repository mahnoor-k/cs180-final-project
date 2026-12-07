using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace BerkeleyWalk
{
public sealed class Window : Form
{
    Walk game;
    Timer timer;
    Stopwatch watch = new Stopwatch();
    long previous, lastSave;
    HashSet<Keys> physical = new HashSet<Keys>();
    FormBorderStyle oldBorder;
    Rectangle oldBounds;
    bool full;
    public Window(Walk w)
    {
        game = w;
        Text = "Berkeley · Campus Walks";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        ClientSize = new Size(1240, 762);
        MinimumSize = new Size(760, 585);
        StartPosition = FormStartPosition.CenterScreen;
        DoubleBuffered = true;
        KeyPreview = true;
        SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer,
                 true);
        timer = new Timer();
        timer.Interval = 16;
        timer.Tick += delegate
        {
            long t = watch.ElapsedTicks;
            double dt = (t - previous) / (double)Stopwatch.Frequency;
            previous = t;
            game.Step(dt);
            if (t - lastSave > Stopwatch.Frequency * 9)
            {
                game.Save();
                lastSave = t;
            }
            if (WindowState != FormWindowState.Minimized)
                Invalidate();
        };
        Shown += delegate
        {
            watch.Start();
            timer.Start();
        };
        Activated += delegate
        {
            timer.Interval = 16;
        };
        Deactivate += delegate
        {
            timer.Interval = 140;
            physical.Clear();
            game.KeysDown.Clear();
            game.VX = game.VY = 0;
        };
        FormClosed += delegate
        {
            timer.Stop();
            game.Save();
            timer.Dispose();
        };
    }
    protected override bool IsInputKey(Keys keyData)
    {
        switch (keyData & Keys.KeyCode)
        {
        case Keys.Up:
        case Keys.Down:
        case Keys.Left:
        case Keys.Right:
            return true;
        }
        return base.IsInputKey(keyData);
    }
    protected override void OnKeyDown(KeyEventArgs e)
    {
        if (e.Alt && e.KeyCode == Keys.F4)
        {
            base.OnKeyDown(e);
            return;
        }
        if (physical.Add(e.KeyCode))
        {
            if (e.KeyCode == Keys.F11)
            {
                if (!full)
                {
                    oldBorder = FormBorderStyle;
                    oldBounds = Bounds;
                    FormBorderStyle = FormBorderStyle.None;
                    Bounds = Screen.FromControl(this).Bounds;
                }
                else
                {
                    FormBorderStyle = oldBorder;
                    Bounds = oldBounds;
                }
                full = !full;
            }
            else
                game.Key(e.KeyCode);
        }
        game.KeysDown.Add(e.KeyCode);
        e.Handled = true;
        e.SuppressKeyPress = true;
    }
    protected override void OnKeyUp(KeyEventArgs e)
    {
        physical.Remove(e.KeyCode);
        game.KeysDown.Remove(e.KeyCode);
    }
    protected override void OnMouseWheel(MouseEventArgs e)
    {
        if (game.Mode == 0)
            game.SetZoom(Math.Sign(e.Delta));
    }
    Point down, last;
    bool mapPressed, dragged;
    protected override void OnMouseDown(MouseEventArgs e)
    {
        if (e.Button != MouseButtons.Left) return;
        down = last = e.Location;
        mapPressed = game.OnMap(down);
        dragged = false;
        if (mapPressed) Capture = true;
    }
    protected override void OnMouseUp(MouseEventArgs e)
    {
        if (e.Button != MouseButtons.Left) return;
        mapPressed = false;
        Capture = false;
        if (!dragged) game.Click(e.X, e.Y);
    }
    protected override void OnMouseCaptureChanged(EventArgs e)
    {
        if (!Capture) mapPressed = false;
        base.OnMouseCaptureChanged(e);
    }
    protected override void OnMouseMove(MouseEventArgs e)
    {
        if (mapPressed)
        {
            dragged |= Math.Abs(e.X - down.X) + Math.Abs(e.Y - down.Y) >= 4;
            if (dragged)
            {
                game.PanMap(e.X - last.X, e.Y - last.Y);
                last = e.Location;
                Invalidate();
            }
        }
        Cursor = mapPressed || game.OnMap(e.Location) || game.IsButton(e.X, e.Y) ? Cursors.Hand : Cursors.Default;
    }
    protected override void OnPaint(PaintEventArgs e)
    {
        game.Draw(e.Graphics, ClientSize.Width, ClientSize.Height);
    }
    protected override void OnPaintBackground(PaintEventArgs e)
    {
    }
}
public static class Program
{
    [DllImport("user32.dll")]
    static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")]
    static extern IntPtr SendMessage(IntPtr handle, int message, IntPtr wParam, IntPtr lParam);
    static void Shot(Walk g, string folder, string name)
    {
        using (var b = new Bitmap(1280, 800, PixelFormat.Format32bppArgb))
        {
            using (var gr = Graphics.FromImage(b)) g.Draw(gr, b.Width, b.Height);
            b.Save(Path.Combine(folder, name + ".png"), ImageFormat.Png);
        }
    }
    // Find a pavement-level composition with a clear line of sight to a facade.
    // A free collision cell alone can be hidden by a neighbouring building.
    struct Approach
    {
        public double X,Y,Score;
        public int Heading;
    }
    static void BuildingViews(Walk g,string folder)
    {
        Directory.CreateDirectory(folder);
        var buildings = g.World.Geo.buildings;
        var best = new Approach[buildings.Length];
        for (int i=0;i<best.Length;i++) best[i].Score = double.NegativeInfinity;
        for (int heading=0;heading<3;heading++)
        {
            g.SetHeading(heading);
            double nx=g.World.NX, ny=g.World.NY;
            for (int i=0;i<buildings.Length;i++)
            {
                var building=buildings[i];
                var ring=building.rings[0];
                for(int edge=1;edge<ring.Length;edge++)
                {
                    var a=ring[edge-1]; var b=ring[edge];
                    double dx=b[0]-a[0],dy=b[1]-a[1],length=Math.Sqrt(dx*dx+dy*dy);
                    if(length<2) continue;
                    double facing=Math.Abs(dy*nx-dx*ny)/length;
                    if(facing<.35) continue;
                    foreach(double along in new double[]{.25,.5,.75})
                    {
                        double fx=a[0]+dx*along,fy=a[1]+dy*along;
                        double facade=0;
                        foreach(double side in new double[]{-.18,0,.18})
                        foreach(double height in new double[]{1.4,3.5,6.5})
                        {
                            double x=fx+side*dx+nx*.55,y=fy+side*dy+ny*.55;
                            double z=g.World.Floor(x,y)+height;
                            var p=g.World.Project(x,y,z);
                            if(g.Ink.Front(p.X,p.Y,1)<g.World.Depth(x,y,z)+1.8) facade++;
                        }
                        foreach(double distance in new double[]{10,16,23,32})
                        {
                            double x=fx+nx*distance,y=fy+ny*distance;
                            if(!g.World.Clear(x,y)) continue;
                            double z=g.World.Floor(x,y)+1.4;
                            var pos=g.World.Project(x,y,z);
                            double openness=0;
                            foreach(int offset in new int[]{-22,0,22})
                                if(g.Ink.Front(pos.X+offset,pos.Y,1)<g.World.Depth(x,y,z)+1.8) openness++;
                            // Penalize views looking off the model at the campus boundary.
                            int outside=0;
                            foreach(int side in new int[]{-650,0,650})
                            foreach(int row in new int[]{-470,245})
                                if(g.Ink.Front(pos.X+side,pos.Y+row,1)<-2000) outside++;
                            double score=facade*2+openness*4+facing*3-outside*1.7+Math.Min(30,length)*.10
                                         -Math.Abs(distance-16)*.10-Math.Abs(along-.5);
                            if(score>best[i].Score)
                                best[i]=new Approach{X=x,Y=y,Score=score,Heading=heading};
                        }
                    }
                }
            }
        }
        g.Bare=true;
        for (int i=0;i<buildings.Length;i++)
        {
            var view=best[i];
            // Very small footprints and boundary fragments can lack a long exposed wall.
            if(double.IsNegativeInfinity(view.Score))
            {
                var center=buildings[i].center;
                foreach(int heading in new int[]{0,1,2})
                {
                    g.SetHeading(heading);
                    for(int ray=0;ray<16;ray++)
                    foreach(int radius in new int[]{8,16,32,54,80,108})
                    {
                        double angle=ray*Math.PI/8;
                        double dx=radius*Math.Cos(angle),dy=radius*Math.Sin(angle);
                        double x=center[0]+dx,y=center[1]+dy;
                        if(!g.World.Clear(x,y))continue;
                        double z=g.World.Floor(x,y)+1.4;
                        var pos=g.World.Project(x,y,z);
                        double score=(dx*g.World.NX+dy*g.World.NY)/radius*4
                                     -radius*.07-Math.Max(0,g.Ink.Front(pos.X,pos.Y,1)-g.World.Depth(x,y,z));
                        if(score>view.Score)view=new Approach{X=x,Y=y,Score=score,Heading=heading};
                    }
                }
            }
            if(double.IsNegativeInfinity(view.Score))
                throw new InvalidOperationException("No public approach for "+buildings[i].name);
            g.SetHeading(view.Heading); g.X=view.X; g.Y=view.Y;
            g.Zoom=buildings[i].style=="tower"?0:2;
            g.Snap(); g.Locate(); g.Ink.ResetSight();
            if(buildings[i].style=="gateway") g.Jump(7,true);
            if(buildings[i].style=="tower") g.Jump(2,true);
            Shot(g,folder,i.ToString("000"));
        }
    }
    static void Motion(Walk g, string folder, string prefix, Action<int> drive = null)
    {
        using (var full = new Bitmap(1280, 800)) using (var gr = Graphics.FromImage(full))
        {
            for (int frame = 0; frame < 16; frame++)
            {
                for (int tick = 0; tick < 8; tick++)
                {
                    if (drive != null) drive(frame*8+tick);
                    g.Step(1.0 / 64);
                }
                g.Draw(gr, 1280, 800);
                using (var small = new Bitmap(full, 768, 480))
                    small.Save(Path.Combine(folder, prefix + "-" + frame.ToString("00") + ".png"), ImageFormat.Png);
            }
        }
    }
    [STAThread]
    public static int Main(string[] args)
    {
        bool automated = args.Length > 0;
        try
        {
            if (!automated)
            {
                SetProcessDPIAware();
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
            }
            using (Walk g = new Walk(!automated))
            {
                if (!automated)
                {
                    using (var form = new Window(g)) Application.Run(form);
                    return 0;
                }
                if (args[0] == "--approaches" && args.Length == 2)
                {
                    BuildingViews(g,args[1]);
                    return 0;
                }
                if (args[0] == "--motion")
                {
                    for (int site = 0; site < Campus.Places.Length; site++)
                    {
                        g.Jump(site, true);
                        g.Bare = true;
                        Motion(g, args[1], site.ToString());
                    }
                    g.Jump(6,true);
                    g.X = 83.1; g.Y = -109.85; g.Zoom = 4; g.Snap(); g.Locate();
                    double foot = g.Feet, peak = foot;
                    Motion(g,args[1],"wheeler-steps", delegate(int tick) {
                        g.KeysDown.Clear();
                        g.KeysDown.Add(tick < 80 ? Keys.W : Keys.S);
                        if (tick >= 80) g.KeysDown.Add(Keys.ShiftKey);
                        peak = Math.Max(peak,g.Feet);
                    });
                    if (peak-foot < .65 || peak-g.Feet < .29)
                        throw new Exception("Wheeler walk did not ascend and descend the flight.");
                    g.KeysDown.Clear();
                    g.Jump(1,true);
                    g.X = 32; g.Y = 116; g.Zoom = 4; g.Snap(); g.Locate();
                    Motion(g,args[1],"lawn-walk", delegate(int tick) {
                        g.KeysDown.Clear();
                        if (tick < 95) g.KeysDown.Add(Keys.D);
                        if (tick >= 38 && tick < 95) g.KeysDown.Add(Keys.W);
                    });
                    g.KeysDown.Clear();
                    return 0;
                }
                if (args[0] == "--walk")
                {
                    string[] points = File.ReadAllLines(args[1]);
                    int ticks = 0, samples = 0;
                    double nextShot = 0;
                    g.Jump(8, true);
                    g.Key(Keys.R);
                    g.Bare = true;
                    for (int waypoint = 0; waypoint < points.Length; waypoint++)
                    {
                        var pair = points[waypoint].Split(',');
                        int x = int.Parse(pair[0]), y = int.Parse(pair[1]);
                        if (waypoint == 0)
                        {
                            g.X = x;
                            g.Y = y;
                            g.Snap();
                            g.Ink.ResetSight();
                        }
                        int legTicks = 0;
                        while (Math.Sqrt(Math.Pow(g.X - x, 2) + Math.Pow(g.Y - y, 2)) > .43)
                        {
                            // Drive the same eight-way input as a keyboard, correcting for inertia.
                            double dx = x - g.X - g.VX * .072, dy = y - g.Y - g.VY * .072;
                            double sx = dx * g.World.RX + dy * g.World.RY, sy = dx * g.World.NX + dy * g.World.NY;
                            g.KeysDown.Clear();
                            if (Math.Abs(sx) > .415 * Math.Abs(sy))
                                g.KeysDown.Add(sx > 0 ? Keys.D : Keys.A);
                            if (Math.Abs(sy) > .415 * Math.Abs(sx))
                                g.KeysDown.Add(sy > 0 ? Keys.S : Keys.W);
                            g.Step(1.0 / 60);
                            ticks++;
                            if (++legTicks > 240 || !g.World.Clear(g.X, g.Y))
                                throw new Exception("Route failed at " + x + "," + y + " from " + g.X + "," + g.Y);
                        }
                        if (g.Travel >= nextShot || waypoint == points.Length - 1)
                        {
                            Shot(g, Path.GetDirectoryName(args[2]), "walk-" + samples.ToString("000"));
                            nextShot = g.Travel + 40;
                            samples++;
                        }
                    }
                    File.WriteAllText(args[2], Math.Round(g.Travel) + " m walked, " + ticks + " keyboard ticks, " +
                                                   samples + " route views, reached " + points[points.Length - 1]);
                    return 0;
                }
                if (args[0] == "--facades" || args[0] == "--facade-motion")
                {
                    string[] names = { "haas",  "vlsb",   "undergraduate", "moffitt",  "giannini",     "wellman",
                                       "starr", "mccone", "bancroft",      "dwinelle", "gateway-south" };
                    double[,] views = { { -146, -293, 2 }, { -92, -50, 2 }, { -154, -151, 1 }, { -79, 17, 1 },
                                        { -170, 131, 2 },  { -245, 81, 1 }, { -25, 128, 1 },   { 35, 197, 1 },
                                        { 143, 28, 2 },    { 12, -154, 2 }, { -338, 188, 1 } };
                    Directory.CreateDirectory(args[1]);
                    for (int i = 0; i < names.Length; i++)
                    {
                        g.Jump(views[i, 2] == 1 ? 6 : 0, true);
                        g.SetHeading((int)views[i, 2]);
                        g.X = views[i, 0];
                        g.Y = views[i, 1];
                        g.Zoom = views[i, 2] == 2 || i == 10 ? 2 : 1;
                        g.Snap();
                        g.Locate();
                        g.Bare = true;
                        if (args[0] == "--facade-motion")
                            Motion(g, args[1], names[i]);
                        else
                            Shot(g, args[1], names[i]);
                    }
                    return 0;
                }
                if (args[0] == "--screenshots")
                {
                    string dir = args.Length > 1 ? Path.GetFullPath(args[1]) : Path.Combine(Campus.Root, "screenshots");
                    Directory.CreateDirectory(dir);
                    g.Jump(0, true);
                    Shot(g, dir, "01-library-terrace");
                    g.Jump(2, true);
                    Shot(g, dir, "02-campanile");
                    g.Jump(5, true);
                    Shot(g, dir, "03-sather-gate");
                    g.Jump(4, true);
                    Shot(g, dir, "04-strawberry-creek");
                    g.Jump(1, true);
                    Shot(g, dir, "05-memorial-glade");
                    g.Jump(3, true);
                    Shot(g, dir, "06-south-hall");
                    g.Jump(6, true);
                    Shot(g, dir, "09-wheeler");
                    g.Jump(7, true);
                    Shot(g, dir, "10-gateway");
                    g.Jump(8, true);
                    Shot(g, dir, "11-sproul");
                    g.Jump(0, true);
                    g.Mode = 1;
                    Shot(g, dir, "07-campus-map");
                    g.Jump(5,true);
                    g.X = 44.5;
                    g.Y = -202;
                    g.Zoom = 5;
                    g.Snap();
                    g.Locate();
                    Shot(g, dir, "08-glyph-detail");
                    return 0;
                }
                if (args[0] == "--check")
                {
                    var report = new List<string>();
                    Action<bool, string> test = (ok, msg) =>
                    {
                        if (!ok)
                            throw new Exception("Check failed: " + msg);
                        report.Add("PASS  " + msg);
                    };
                    test(Array.Exists(g.World.Geo.buildings, b => b.name == "Haas Pavilion") &&
                         !Array.Exists(g.World.Geo.buildings, b => b.name == "Bancroft Hotel" || b.name == "Main Stacks"),
                         "campus footprint includes Haas and excludes off-campus and underground structures");
                    foreach (var b in g.World.Geo.buildings)
                        if (b.style == "tower")
                            test(!g.World.Clear(b.center[0], b.center[1]), "tower collision");
                    for (int i = 0; i < Campus.Places.Length; i++)
                    {
                        g.Jump(i, true);
                        test(g.World.Clear(g.X, g.Y) && g.Nearby == Campus.Places[i].Name,
                             "arrival and discovery at " + Campus.Places[i].Name);
                    }
                    int heading = g.World.Heading;
                    int zoom = g.Zoom;
                    g.Key(Keys.R);
                    test(g.World.Heading != heading && g.Zoom == zoom, "reverse camera heading preserves zoom");
                    g.Key(Keys.Add);
                    g.Key(Keys.Subtract);
                    test(g.Zoom == zoom, "plus and minus zoom");
                    double[] distances = new double[2];
                    for (int mode = 0; mode < 2; mode++)
                    {
                        g.Jump(5, true);
                        double before = g.Travel;
                        g.KeysDown.Add(Keys.W);
                        if (mode == 1)
                            g.KeysDown.Add(Keys.ShiftKey);
                        for (int tick = 0; tick < 24; tick++)
                            g.Step(1.0 / 60);
                        distances[mode] = g.Travel - before;
                        g.KeysDown.Clear();
                    }
                    test(distances[1] > distances[0] * 1.9 && distances[0] > 1, "walking and Shift run speeds");
                    test(g.Count == Campus.Places.Length, "all field notes collected");
                    g.Jump(0, true);
                    double x = g.X, y = g.Y;
                    g.KeysDown.Add(Keys.W);
                    for (int i = 0; i < 50; i++)
                        g.Step(1.0 / 60);
                    g.KeysDown.Clear();
                    test(Math.Abs(x - g.X) + Math.Abs(y - g.Y) > 1, "keyboard movement");
                    for (int i = 0; i < 100; i++)
                        g.Step(1.0 / 60);
                    test(Math.Abs(g.CamX - g.Point().X) < .2, "camera settles");
                    g.Key(Keys.M);
                    test(g.Mode == 1, "map opens");
                    g.Key(Keys.Down);
                    g.Key(Keys.Enter);
                    test(g.Mode == 0, "keyboard landmark travel");
                    using (var bitmap = new Bitmap(1280, 800)) using (var graphics = Graphics.FromImage(bitmap))
                    {
                        g.Draw(graphics, 1280, 800);
                        var t = Stopwatch.StartNew();
                        g.KeysDown.Add(Keys.D);
                        for (int n = 0; n < 120; n++)
                        {
                            g.Step(1.0 / 60);
                            g.Draw(graphics, 1280, 800);
                        }
                        report.Add("120 moving frames, 1280 x 800, software bitmap target: " +
                                   (t.Elapsed.TotalMilliseconds / 120).ToString("F2") + " ms/frame");
                    }
                    foreach (int site in new int[] { 2, 4, 5 })
                    {
                        g.KeysDown.Clear();
                        g.Jump(site, true);
                        using (var bm = new Bitmap(1280, 800)) using (var gr = Graphics.FromImage(bm))
                        {
                            g.Draw(gr, 1280, 800);
                            g.KeysDown.Add(Keys.W);
                            g.KeysDown.Add(Keys.ShiftKey);
                            var samples = new double[90];
                            for (int j = 0; j < samples.Length; j++)
                            {
                                var timer = Stopwatch.StartNew();
                                g.Step(1.0 / 60);
                                g.Draw(gr, 1280, 800);
                                samples[j] = timer.Elapsed.TotalMilliseconds;
                            }
                            Array.Sort(samples);
                            report.Add(Campus.Places[site].Name + " moving render, median " +
                                       samples[45].ToString("F2") + " ms, p95 " + samples[85].ToString("F2") + " ms");
                        }
                    }
                    g.KeysDown.Clear();
                    g.Jump(5, true);
                    test(g.World.Floor(g.X, g.Y) >= g.World.Elev(g.X, g.Y), "bridge deck elevation");
                    bool supported = true;
                    foreach (var stair in g.World.Geo.stairs)
                    {
                        var a = stair.path[0]; var b = stair.path[1];
                        double lastTread = b[2]-(b[2]-a[2])/stair.count+.08;
                        supported &= g.World.Floor(a[0],a[1]) >= a[2]+.08-1e-6;
                        supported &= g.World.Floor(b[0],b[1]) >= lastTread-1e-6;
                    }
                    test(supported,"both ends of each flight retain their tread elevation");
                    g.Key(Keys.J);
                    test(g.Mode == 2, "field journal opens");
                    g.Key(Keys.Escape);
                    g.Key(Keys.T);
                    test(g.Ink.Understory, "canopy control");
                    string reportPath = args.Length > 1 ? Path.GetFullPath(args[1])
                                                        : Path.Combine(Campus.Root, "screenshots", "checks.txt");
                    Directory.CreateDirectory(Path.GetDirectoryName(reportPath));
                    string save =
                        Path.Combine(Path.GetDirectoryName(reportPath), "qa-" + Guid.NewGuid().ToString("N") + ".json");
                    try
                    {
                        using (var saved = new Walk(true, save))
                        {
                            saved.Jump(3, true);
                            saved.SetHeading(2);
                            saved.Key(Keys.J);
                            saved.Key(Keys.Down);
                            saved.Key(Keys.P);
                            saved.Save();
                        }
                        using (var resumed = new Walk(true, save))
                        {
                            test(resumed.World.Heading == 2 && resumed.Nearby == "South Hall" && resumed.Pin == 4 && (resumed.Visits & 9) == 9,
                                 "saved position, east-side view, pin and field notes restore");
                        }
                    }
                    finally
                    {
                        if (File.Exists(save))
                            File.Delete(save);
                    }
                    using (var form = new Window(g))
                    {
                        g.Mode = 0;
                        SendMessage(form.Handle, 0x100, (IntPtr)Keys.M, IntPtr.Zero);
                        SendMessage(form.Handle, 0x101, (IntPtr)Keys.M, IntPtr.Zero);
                        test(g.Mode == 1, "native window dispatches the map shortcut");
                        using (var before = new Bitmap(1240, 762)) using (var after = new Bitmap(1240, 762))
                        {
                            using (var gr = Graphics.FromImage(before)) g.Draw(gr, 1240, 762);
                            int selected = g.Selected;
                            SendMessage(form.Handle, 0x201, (IntPtr)1, (IntPtr)((338 << 16) | 420));
                            SendMessage(form.Handle, 0x200, (IntPtr)1, (IntPtr)((389 << 16) | 520));
                            SendMessage(form.Handle, 0x202, IntPtr.Zero, (IntPtr)((389 << 16) | 520));
                            using (var gr = Graphics.FromImage(after)) g.Draw(gr, 1240, 762);
                            int changed = 0;
                            for (int yy=185;yy<620;yy+=17)
                                for (int xx=55;xx<780;xx+=17)
                                    if (before.GetPixel(xx,yy) != after.GetPixel(xx,yy)) changed++;
                            test(changed > 50 && g.Selected == selected, "drag pans map without selecting a landmark (" + changed + " sampled pixels moved)");
                        }
                        SendMessage(form.Handle, 0x100, (IntPtr)Keys.Escape, IntPtr.Zero);
                        SendMessage(form.Handle, 0x101, (IntPtr)Keys.Escape, IntPtr.Zero);
                        test(g.Mode == 0, "native window returns to walking");
                    }
                    File.WriteAllLines(reportPath, report);
                    return 0;
                }
                throw new ArgumentException("Use --screenshots or --check.");
            }
        }
        catch (Exception e)
        {
            if (automated)
            {
                Console.Error.WriteLine(e);
                File.WriteAllText(Path.Combine(Campus.Root, "diagnostic.txt"), e.ToString());
            }
            else
                MessageBox.Show(e.Message, "Berkeley Campus Walks", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
}
}
