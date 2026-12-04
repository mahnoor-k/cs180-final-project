using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Windows.Forms;

namespace BerkeleyWalk
{
public sealed partial class Walk
{
    bool wideMap;
    RectangleF mapBounds;
    float mapScale;
    double panEast, panNorth;
    public bool OnMap(Point p) { return Mode == 1 && mapBounds.Contains(p); }
    public void PanMap(int dx, int dy)
    {
        if (Mode == 1 && mapScale > 0)
        {
            panEast += dx / -mapScale;
            panNorth += dy / mapScale;
        }
    }
    PointF MapAnchor(int i)
    {
        Site s = Campus.Places[i];
        if (i == 5)
            return new PointF((float)World.Geo.gate[0], (float)World.Geo.gate[1]);
        if (i == 0 || i == 2 || i == 3 || i == 6 || i == 7)
        {
            foreach (var b in World.Geo.buildings)
                if (b.name == s.Name || (i == 2 && b.style == "tower"))
                    return new PointF((float)b.center[0], (float)b.center[1]);
        }
        return new PointF((float)s.X, (float)s.Y);
    }
    void Button(Graphics g, string s, RectangleF r, Action action, bool primary)
    {
        g.FillRectangle(Brush(primary ? gold : Color.FromArgb(40, 53, 46)), r);
        using (var p = new Pen(primary ? gold : line)) g.DrawRectangle(p, r.X, r.Y, r.Width, r.Height);
        var f = F("Segoe UI", 13, primary ? FontStyle.Bold : FontStyle.Regular);
        Text(g, s, r.X + (r.Width - g.MeasureString(s, f, 1000, StringFormat.GenericTypographic).Width) / 2,
             r.Y + (r.Height - 18) / 2, f, primary ? dark : cream);
        Hit(r, action);
    }
    void Atlas(Graphics g, int w, int h)
    {
        g.Clear(dark);
        Bar(g, w);
        int side = Math.Min(330, Math.Max(244, w / 3)), left = w - side;
        g.FillRectangle(Brush(Color.FromArgb(24, 35, 30)), left, 49, side, h - 49);
        Rule(g, line, left, 49, left, h);
        Caps(g, Mode == 1 ? "Orientation" : "Walker's journal", 24, 74, gold, 10);
        Text(g, Mode == 1 ? "Campus map" : "Field notes", 21, 95, F("Georgia", 34), cream);
        Button(g, "Back to walk", new RectangleF(w - 135, 62, 112, 29), delegate { Mode = 0; }, false);
        Site sel = Campus.Places[Selected];
        float ly = 116;
        float spacing = Math.Min(32, (h - 370) / 9f);
        float dy = 216 - spacing * Campus.Places.Length;
        Caps(g, "Landmarks", left + 22, 105, gold, 10);
        for (int i = 0; i < Campus.Places.Length; i++)
        {
            int index = i;
            float row = ly + 13 + i * spacing;
            var rect = new RectangleF(left + 13, row, side - 26, spacing - 2);
            if (i == Selected)
            {
                g.FillRectangle(Brush(Color.FromArgb(48, 59, 47)), rect);
                g.FillRectangle(Brush(gold), rect.X, rect.Y, 2, rect.Height);
            }
            Text(g, (i + 1).ToString("00"), left + 24, row + 9, F("Consolas", 11), i == Selected ? gold : muted);
            Text(g, Campus.Places[i].Name, left + 56, row + 6, F("Segoe UI", 14), i == Selected ? cream : muted);
            if ((Visits & (1 << i)) != 0)
                g.FillEllipse(Brush(gold), w - 32, row + 13, 5, 5);
            Hit(rect, delegate { Selected = index; });
        }
        Rule(g, line, left + 22, 357 - dy, w - 22, 357 - dy);
        Caps(g, (Visits & (1 << Selected)) != 0 ? "Recorded" : "Undiscovered", left + 23, 375 - dy, gold, 10);
        Text(g, sel.Kind, left + 21, 397 - dy, F("Georgia", 21), cream);
        int bottom = h - 43;
        double dist = Math.Sqrt(Math.Pow(sel.X - X, 2) + Math.Pow(sel.Y - Y, 2));
        g.DrawString(Math.Round(dist) + " m from your position", F("Segoe UI", 13), Brush(muted),
                     new RectangleF(left + 22, 431 - dy, side - 44, 35));
        Button(g, "Start walk here", new RectangleF(left + 22, bottom - 84, side - 44, 32),
               delegate { Jump(Selected, true); }, true);
        Button(g, Pin == Selected ? "Remove compass pin" : "Pin to compass",
               new RectangleF(left + 22, bottom - 40, side - 44, 31), delegate {
                   Pin = Pin == Selected ? -1 : Selected;
                   dirty = true;
                   Mode = 0;
               }, false);
        if (Mode == 1)
        {
            RectangleF area = new RectangleF(22, 153, left - 44, h - 224);
            double spanX = wideMap ? World.Geo.w : Math.Max(520, area.Width / area.Height * 465);
            double spanY = spanX * area.Height / area.Width;
            if (wideMap && spanY < World.Geo.h)
            {
                spanY = World.Geo.h;
                spanX = spanY * area.Width / area.Height;
            }
            double cx = wideMap ? World.Geo.w / 2.0 + World.Geo.west : Math.Max(-280, Math.Min(380, (50 + X) * .5));
            double cy = wideMap ? World.Geo.h / 2.0 + World.Geo.south : Math.Max(-260, Math.Min(250, (Y - 28) * .5));
            float scale = area.Width / (float)spanX;
            mapBounds = area;
            mapScale = scale;
            double limitX = Math.Max(0, (World.Geo.w - spanX) * .5 + spanX * .12);
            double limitY = Math.Max(0, (World.Geo.h - spanY) * .5 + spanY * .12);
            double midX = World.Geo.west + World.Geo.w * .5, midY = World.Geo.south + World.Geo.h * .5;
            panEast = Math.Max(midX - limitX - cx, Math.Min(midX + limitX - cx, panEast));
            panNorth = Math.Max(midY - limitY - cy, Math.Min(midY + limitY - cy, panNorth));
            cx += panEast;
            cy += panNorth;
            Func<double, double, PointF> mp = (x, y) => new PointF(area.X + area.Width / 2 + (float)(x - cx) * scale,
                                                                   area.Y + area.Height / 2 - (float)(y - cy) * scale);
            var gs = g.Save();
            g.SetClip(area);
            var origin = mp(World.Geo.west, World.Geo.south + World.Geo.h);
            g.InterpolationMode = InterpolationMode.HighQualityBilinear;
            g.DrawImage(Survey, new RectangleF(origin.X, origin.Y, World.Geo.w * scale, World.Geo.h * scale));
            for (int i = 0; i < Campus.Places.Length; i++)
            {
                int index = i;
                Site s = Campus.Places[i];
                var anchor = MapAnchor(i);
                var p = mp(anchor.X, anchor.Y);
                float r = i == Selected ? 10 : 8;
                g.FillEllipse(Brush(i == Selected ? gold : dark), p.X - r, p.Y - r, r * 2, r * 2);
                using (var pen = new Pen(gold)) g.DrawEllipse(pen, p.X - r, p.Y - r, r * 2, r * 2);
                Text(g, (i + 1).ToString(), p.X - 3.2f, p.Y - 6, F("Consolas", 11, FontStyle.Bold),
                     i == Selected ? dark : cream);
                if (!wideMap)
                {
                    var fs = F("Segoe UI", 11, FontStyle.Bold);
                    float nx = p.X + 12, ny = p.Y - 7;
                    if (i == 2 || i == 4)
                    {
                        nx = p.X - g.MeasureString(s.Name, fs).Width - 9;
                        ny += i == 4 ? 4 : 0;
                    }
                    g.FillRectangle(Brush(Color.FromArgb(195, 24, 35, 30)), nx - 2, ny - 1,
                                    g.MeasureString(s.Name, fs).Width + 1, 17);
                    Text(g, s.Name, nx, ny, fs, cream);
                }
                Hit(RectangleF.Intersect(area, new RectangleF(p.X - 13, p.Y - 13, 26, 26)),
                    delegate { Selected = index; });
            }
            var player = mp(X, Y);
            using (var pen = new Pen(Color.FromArgb(151, 222, 205), 2))
                g.DrawEllipse(pen, player.X - 13, player.Y - 13, 26, 26);
            g.FillEllipse(Brush(Color.FromArgb(168, 237, 214)), player.X - 3, player.Y - 3, 6, 6);
            Text(g, "N", area.X + 15, area.Y + 13, F("Consolas", 12, FontStyle.Bold), cream);
            Rule(g, cream, area.X + 18, area.Y + 30, area.X + 18, area.Y + 48);
            float sx = area.X + 16, sy = area.Bottom - 16;
            Rule(g, cream, sx, sy, sx + 50 * scale, sy, 2);
            Text(g, "50 m", sx, sy - 17, F("Consolas", 10), cream);
            g.Restore(gs);
            using (var pen = new Pen(line)) g.DrawRectangle(pen, area.X, area.Y, area.Width, area.Height);
            Button(g, wideMap ? "Central campus" : "Whole campus", new RectangleF(left - 145, 104, 121, 27),
                   delegate { wideMap = !wideMap; panEast = panNorth = 0; }, false);
            Text(g, "© OpenStreetMap contributors  ·  USGS terrain", 24, h - 62, F("Consolas", 10), muted);
        }
        else
        {
            int x = 29;
            bool seen = (Visits & (1 << Selected)) != 0;
            Rule(g, line, x, 161, left - 28, 161);
            Caps(g, "Observation " + (Selected + 1).ToString("00"), x, 188, gold, 11);
            Text(g, sel.Name, x - 2, 218, F("Georgia", left < 540 ? 25 : 32), cream);
            Caps(g, sel.Kind, x, 273, muted);
            string note = seen ? sel.Note : "Walk to this landmark to add its entry to your field notes.";
            g.DrawString(note, F("Georgia", 20), Brush(cream), new RectangleF(x, 321, left - 74, 170));
            Rule(g, line, x, h - 142, left - 28, h - 142);
            Text(g,
                 Count == Campus.Places.Length ? "All landmarks recorded."
                                               : Count + " of " + Campus.Places.Length + " landmarks recorded",
                 x, h - 119, F("Georgia", 20, FontStyle.Italic), gold);
        }
        g.FillRectangle(Brush(dark), 0, h - 35, w, 35);
        Rule(g, line, 0, h - 35, w, h - 35);
        Text(g, (Mode == 1 ? "Drag to pan     " : "") + "↑ ↓  Select      Enter  Start walk      P  Pin      Esc  Back", 22, h - 26, F("Consolas", 11), muted);
    }
    void Help(Graphics g, int w, int h)
    {
        g.Clear(dark);
        Bar(g, w);
        float x = Math.Max(32, (w - 690) / 2);
        Caps(g, "Campus walks", x, 86, gold);
        Text(g, "Walking controls", x - 2, 111, F("Georgia", 37), cream);
        string[,] rows = { { "W A S D  /  Arrows", "Walk in the direction of the screen." },
                           { "Shift  /  Space", "Hold Shift to run. Press Space to pause or resume the scene." },
                           { "+  /  −  /  Wheel", "Change the view from the tower skyline to individual glyphs." },
                           { "M", "Drag the map. Select a landmark to visit or pin." },
                           { "J", "Read field notes as you discover the landmarks." },
                           { "T  /  R", "Reveal paths beneath trees or turn the view." },
                           { "C  /  V", "Listen to the bells near Sather Tower, or toggle sound." },
                           { "H  /  F11", "Hide the interface or toggle full screen." },
                           { "F1  /  ?  /  Esc", "Open help or return to your walk." } };
        float rowH = Math.Min(49, (h - 292) / 9f);
        for (int i = 0; i < rows.GetLength(0); i++)
        {
            float y = 188 + i * rowH;
            Rule(g, line, x, y - 7, w - x, y - 7);
            Text(g, rows[i, 0], x, y, F("Consolas", 13), gold);
            Text(g, rows[i, 1], x + 172, y - 2, F("Segoe UI", 14), cream);
        }
        Button(g, "Return to walk", new RectangleF(x, h - 76, 144, 34), delegate { Mode = 0; }, true);
    }
}
}
