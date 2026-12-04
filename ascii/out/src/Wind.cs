using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

namespace BerkeleyWalk
{
public sealed partial class InkRenderer
{
    Bitmap movingInk;
    int[] pixels;
    GCHandle windHandle;
    void ReleaseWind()
    {
        if (movingInk != null)
            movingInk.Dispose();
        movingInk = null;
        if (windHandle.IsAllocated)
            windHandle.Free();
    }
    // Sparse impressions ride over the static depth field. Each gust crosses tile
    // boundaries in world coordinates, including after the camera has stopped.
    void Stamp(byte[] cells, int p, int ch, int x, int y, int w, int h, double zoom, int opacity, int highlight)
    {
        int sw = Math.Max(2, (int)(5 * zoom + .5)), sh = Math.Max(2, (int)(8 * zoom + .5));
        if (x < 0 || y < 0 || x + sw > w || y + sh > h)
            return;
        int rgb = cells[p] | cells[p + 1] << 8;
        int red = Math.Max(0,Math.Min(255, ((rgb >> 11) * 255 / 31) + highlight));
        int green = Math.Max(0,Math.Min(255, (((rgb >> 5) & 63) * 255 / 63) + highlight));
        int blue = Math.Max(0,Math.Min(255, ((rgb & 31) * 255 / 31) + highlight));
        for (int j = 0; j < sh; j++)
            for (int i = 0; i < sw; i++)
            {
                int a = campus.Font[ch * 40 + (j * 8 / sh) * 5 + i * 5 / sw] * opacity / 255;
                if (a > 24)
                    pixels[(y + j) * w + x + i] =
                        (a << 24) | (red * a / 255 << 16) | (green * a / 255 << 8) | blue * a / 255;
            }
    }

    void PrepareBranches(Tile tile, double zoom)
    {
        tile.LightRuns = new List<Tile.LightRun>();
        for (int row = 0; row < Tile.H; row++)
            for (int col = 0; col < Tile.W;)
            {
                int p = (row * Tile.W + col) * Tile.Stride;
                byte material = tile.Cells[p + 15];
                int end = col + 1;
                if (material != 0 && Crown(tile.Cells, p) == 0)
                {
                    while (end < Tile.W && end - col < 7)
                    {
                        int q = p + (end - col) * Tile.Stride;
                        if (tile.Cells[q + 15] != material || Crown(tile.Cells, q) != 0)
                            break;
                        end++;
                    }
                    tile.LightRuns.Add(new Tile.LightRun { X = (col + end) * .5f, Y = row, Material = material,
                                                           Left = (short)Math.Round(col * 5 * zoom),
                                                           Right = (short)Math.Round(end * 5 * zoom),
                                                           Top = (short)Math.Round(row * 8 * zoom),
                                                           Bottom = (short)Math.Round((row + 1) * 8 * zoom) });
                }
                col = end;
            }
        var bands = new List<Tile.WindBand>();
        byte[] cells = tile.Cells;
        for (int row = 0; row < Tile.H; row++)
            for (int col = 0; col < Tile.W;)
            {
                int p = (row * Tile.W + col) * Tile.Stride, id = Crown(cells, p);
                if (id == 0)
                {
                    col++;
                    continue;
                }
                int end = col + 1;
                while (end < Tile.W && Crown(cells, p + (end - col) * Tile.Stride) == id)
                    end++;
                if (end - col >= 3 && cells[p + 2] != '|' && cells[p + 2] != '!')
                {
                    int last = p + (end - col - 1) * Tile.Stride;
                    bands.Add(new Tile.WindBand {
                        Left = (int)Math.Round(col * 5 * zoom), Right = (int)Math.Round(end * 5 * zoom),
                        Top = (int)Math.Round(row * 8 * zoom), Bottom = (int)Math.Round((row + 1) * 8 * zoom), Id = id,
                        Phase = id * .59 + row * .049, BackLeft = ColorAt(cells[p + 5] + (cells[p + 6] << 8), 143),
                        BackRight = ColorAt(cells[last + 5] + (cells[last + 6] << 8), 143)
                    });
                }
                col = end;
            }
        tile.Branches = bands;
        if (bands.Count == 0)
            return;
        var img = tile.Image;
        tile.Pigment = new int[img.Width * img.Height];
        var bits = img.LockBits(new Rectangle(0, 0, img.Width, img.Height), ImageLockMode.ReadOnly, img.PixelFormat);
        Marshal.Copy(bits.Scan0, tile.Pigment, 0, tile.Pigment.Length);
        img.UnlockBits(bits);
    }
    // Low-contrast travelling bands carry across the lawn between individual blades.
    // Runs stop at material and crown boundaries, including along narrow paths.
    static readonly double[] sine = MakeSine();
    static double[] MakeSine()
    {
        double[] samples = new double[2048];
        for (int i = 0; i < samples.Length; i++)
            samples[i] = Math.Sin(2 * Math.PI * i / samples.Length);
        return samples;
    }
    static double WindSin(double angle)
    {
        return sine[(int)(angle * (2048 / (Math.PI * 2))) & 2047];
    }
    void Sunlight(Tile tile, int tx, int ty, int left, int top, int w, int h)
    {
        double clock = Time * 1.45;
        int worldX = tx * Tile.W, worldY = ty * Tile.H;

        foreach (var run in tile.LightRuns)
        {
            int y0 = Math.Max(0, top + run.Top);
            int y1 = Math.Min(h, top + run.Bottom);
            if (y1 <= y0)
                continue;
            int x0 = Math.Max(0, left + run.Left);
            int x1 = Math.Min(w, left + run.Right);
            if (x1 <= x0)
                continue;
            double x = worldX + run.X, y = worldY + run.Y;
            double crest = WindSin(clock - x * .057 - y * .082 + 1.5 * WindSin(y * .029 + clock * .41));
            int a;
            bool cool = false;
            if ((run.Material & 8) != 0)
            {
                double light = crest * WindSin(.105*x-.065*y+clock*.62);
                cool = light < 0;
                a = (int)(Math.Abs(light) * (cool ? 22 : 36));
            }
            else if ((run.Material & 7) == 2)
                a = (int)(Math.Max(0, WindSin(x * .16 + y * .31 + clock * 1.6) - .38) * 31);
            else
                a = (int)(Math.Max(0, crest - .12) * 15);
            if (a < 2)
                continue;
            int color = cool
                ? (a << 24) | ((a*38/255) << 16) | ((a*64/255) << 8) | a*74/255
                : (a << 24) | ((a*237/255) << 16) | ((a*231/255) << 8) | a*172/255;
            for (int j = y0; j < y1; j++)
                for (int i = j * w + x0, end = j * w + x1; i < end; i++)
                    pixels[i] = color;
        }
    }
    void Sway(Tile tile, int left, int top, int w, int h, double zoom)
    {
        if (Understory || tile.Pigment == null)
            return;
        int stride = tile.Image.Width;
        double gust = (1.6 + .65 * WindSin(Time * .93)) * zoom;
        foreach (var band in tile.Branches)
        {
            int start = left + band.Left, end = left + band.Right;
            if (end < 0 || start > w || top + band.Bottom < 0 || top + band.Top >= h || hidden.Contains(band.Id))
                continue;
            int shift = (int)Math.Round(
                gust * (WindSin(Time * 1.85 + band.Phase) + .34 * WindSin(Time * 3.16 + band.Phase * .93)));
            if (shift == 0)
                continue;
            int x0 = Math.Max(0, start + shift), x1 = Math.Min(w, end + shift);
            if (x0 >= x1)
                continue;
            int vacated = Math.Max(0, shift > 0 ? start : end + shift);
            int limit = Math.Min(w, shift > 0 ? start + shift : end);
            int back = shift > 0 ? band.BackLeft : band.BackRight;
            for (int y = Math.Max(0, top + band.Top); y < Math.Min(h, top + band.Bottom); y++)
            {
                int row = y * w;
                for (int x = vacated; x < limit; x++)
                    pixels[row + x] = back;
                Array.Copy(tile.Pigment, (y - top) * stride + x0 - left - shift, pixels, row + x0, x1 - x0);
            }
        }
    }
    double windTime = -1, windX, windY, windZoom;
    bool windUnderstory;
    readonly PointF[] tracks = new PointF[20];
    readonly double[] trackTime = new double[20];
    int nextTrack;
    PointF lastTrack;
    void TrackFootfall()
    {
        PointF foot = new PointF(sight.X, sight.Y + 15);
        double dx = foot.X - lastTrack.X, dy = foot.Y - lastTrack.Y;
        if (dx * dx + dy * dy > 10000 || snapSight)
            for (int j = 0; j < tracks.Length; j++)
                trackTime[j] = -5;
        if (dx * dx + dy * dy > 42 || snapSight)
        {
            tracks[nextTrack] = lastTrack = foot;
            trackTime[nextTrack] = Time;
            nextTrack = (nextTrack + 1) % tracks.Length;
        }
    }
    double Bend(double x, double y)
    {
        double dx = x - sight.X, dy = (y - sight.Y - 15) * 1.7;
        if (Math.Abs(dx) > 165 || Math.Abs(dy) > 165)
            return 0;
        double amount = Math.Max(0, 1 - (dx * dx + dy * dy) / 1650);
        for (int j = 0; j < tracks.Length; j++)
        {
            double recovery = 1 - (Time - trackTime[j]) / 1.65;
            if (recovery <= 0)
                continue;
            dx = x - tracks[j].X;
            dy = (y - tracks[j].Y) * 1.7;
            amount = Math.Max(amount, recovery * (1 - (dx * dx + dy * dy) / 1400));
        }
        return amount;
    }
    readonly HashSet<int> windHidden = new HashSet<int>();
    void DrawWind(Graphics g, int w, int h, double ox, double oy, double zoom, int x0, int x1, int y0, int y1)
    {
        // Wind advances independently of the camera. Between gust samples
        // translate the cached impressions with the campus so the ground stays registered.
        TrackFootfall();
        const int margin = 20;
        w += margin * 2;
        h += margin * 2;
        ox += margin;
        oy += margin;
        int dx = (int)Math.Round(ox - windX), dy = (int)Math.Round(oy - windY);
        if (!snapSight && movingInk != null && movingInk.Width == w && movingInk.Height == h && windZoom == zoom &&
            Time >= windTime && Time - windTime < 1.0 / 22 && Math.Abs(dx) < margin && Math.Abs(dy) < margin &&
            windUnderstory == Understory && windHidden.SetEquals(hidden))
        {
            g.DrawImageUnscaled(movingInk, dx - margin, dy - margin);
            return;
        }
        windX = ox;
        windY = oy;
        windTime = Time;
        windZoom = zoom;
        windUnderstory = Understory;
        windHidden.Clear();
        windHidden.UnionWith(hidden);
        if (movingInk == null || movingInk.Width != w || movingInk.Height != h)
        {
            ReleaseWind();
            pixels = new int[w * h];
            windHandle = GCHandle.Alloc(pixels, GCHandleType.Pinned);
            movingInk = new Bitmap(w, h, w * 4, PixelFormat.Format32bppPArgb, windHandle.AddrOfPinnedObject());
        }
        Array.Clear(pixels, 0, pixels.Length);
        int stride = zoom < .35 ? 13 : zoom < .5 ? 8 : 5;
        for (int ty = y0; ty <= y1; ty++)
            for (int tx = x0; tx <= x1; tx++)
            {
                Tile tile = Load(tx, ty);
                if (tile == null)
                    continue;
                byte[] c = tile.Cells;
                int left = (int)Math.Round(ox + tx * 800 * zoom), top = (int)Math.Round(oy + ty * 896 * zoom);
                Sunlight(tile,tx,ty,left,top,w,h);
                Sway(tile,left,top,w,h,zoom);
                // Sample every nearby tuft independently of the sparse distant wind lattice.
                int footCol = (int)(sight.X / 5) - tx*Tile.W;
                int footRow = (int)((sight.Y+15) / 8) - ty*Tile.H;
                for (int row = Math.Max(0,footRow-16); row <= Math.Min(Tile.H-1,footRow+16); row++)
                    for (int col = Math.Max(0,footCol-33); col <= Math.Min(Tile.W-1,footCol+33); col++)
                    {
                        int cell = (row*Tile.W+col)*Tile.Stride;
                        if ((c[cell+15]&7) != 1 || ((row+col)&1) != 0) continue;
                        int crown = Crown(c,cell);
                        if (crown != 0 && !Understory && !hidden.Contains(crown)) continue;
                        int ink = cell+(crown == 0 ? 0 : 5);
                        int gx = (tx*Tile.W+col)*5, gy = (ty*Tile.H+row)*8;
                        double pressure = Bend(gx,gy);
                        if (pressure < .08) continue;
                        int side = gx < sight.X ? -1 : 1;
                        int tip = pressure > .66 ? '_' : side < 0 ? 92 : '/';
                        int px = (int)(ox+gx*zoom), py = (int)(oy+gy*zoom);
                        Stamp(c,ink,'m',px,py,w,h,zoom,(int)(215*pressure),-46);
                        Stamp(c,ink,tip,px+(int)(side*pressure*4*zoom),py+(int)(pressure*2*zoom),
                              w,h,zoom,(int)(220*Math.Sqrt(pressure)),48);
                    }
                for (int row = 2; row < Tile.H - 2; row += stride)
                    for (int col = 2; col < Tile.W - 2; col += stride)
                    {
                        int seed =
                            unchecked((tx * Tile.W + col) * 73856093 ^ (ty * Tile.H + row) * 19349663) & 0x7fffffff;
                        int i = Math.Min(Tile.W - 1, col + seed % stride),
                            j = Math.Min(Tile.H - 1, row + (seed >> 8) % stride);
                        int wx = tx * Tile.W + i, wy = ty * Tile.H + j;
                        int x = (int)(ox + wx * 5 * zoom), y = (int)(oy + wy * 8 * zoom);
                        if (x < -12 || x > w || y < -16 || y > h + 12)
                            continue;
                        int p = (j * Tile.W + i) * Tile.Stride, id = Crown(c, p);
                        bool leaf = id != 0 && !Understory && !hidden.Contains(id);
                        int k = p + (id != 0 && !leaf ? 5 : 0);
                        int original = c[k + 2];
                        int material = c[p + 15];
                        if ((!leaf && material == 0) || original < 32)
                            continue;
                        double wave = WindSin(Time * 2.2 + wx * .042 + wy * .053);
                        double gust = .5 + .5 * WindSin(Time * 1.11 - wx * .018 + wy * .035);
                        if (leaf)
                        {
                            int sway = (int)Math.Round(zoom * (wave * (1.1 + 3.4 * gust)));
                            if (sway != 0 && i > 0 && i < Tile.W - 1 && j > 0 &&
                                (Crown(c, p - Tile.Stride) != id || Crown(c, p - Tile.W * Tile.Stride) != id))
                            {
                                int bg = p + 5;
                                Stamp(c, bg, c[bg + 2], x, y, w, h, zoom, 222, 0);
                                Stamp(c, k, original, x + sway, y + (int)(wave * zoom), w, h, zoom, 244, 5);
                            }
                            for (int n = 0; n < 5; n++)
                            {
                                int xx = x + sway + (int)((n - 2) * 3.8 * zoom);
                                int yy = y + (int)((Math.Abs(n - 2) * 1.7 + wave * n * .55) * zoom);
                                Stamp(c, k, n % 2 == 0 ? 'v' : '/', xx, yy, w, h, zoom, 146, 19);
                            }
                        }
                        else
                        {
                            int surface = material & 7;
                            if (surface == 1 || surface == 3)
                            {
                                double bend = surface == 1 ? Bend(wx*5,wy*8) : 0;
                                double lean = wave * (.35 + gust) + bend * (wx*5 < sight.X ? -2.2 : 2.2);
                                int mark = bend > .45 ? (int)'_' : lean > .24 ? (int)'/' : lean < -.24 ? 92 : (int)'i';
                                // Adjacent blades share a phase. Crossings and stone keep their silhouettes.
                                // A narrow sunward band travels over the slower oscillation of individual blades.
                                double front = Math.Max(0, WindSin(wx*.026 + wy*.044 - Time*1.55 +
                                                                    .78*WindSin(wy*.038 + Time*.26)));
                                front *= front;
                                int shine = (int)(4 + 15*gust + 7*wave + 46*front*front);
                                for (int blade = 0; blade < 3 && i+blade<Tile.W; blade++)
                                {
                                    int cell = p + blade*Tile.Stride;
                                    if ((c[cell+15] & 7) != surface || Crown(c, cell) != id) break;
                                    int ink = cell + (k-p);
                                    Stamp(c,ink,mark,x+(int)((blade*5+lean)*zoom),y,w,h,zoom,152,shine);
                                }
                            }
                            else if (surface == 2)
                            {
                                // Project a westward current into the active camera's glyph grid.
                                double along = -wx*campus.RX - wy*campus.NX;
                                double crest = WindSin(along*.18 - Time*2.5 +
                                                       .9*WindSin(wy*.10 + wx*.035 - Time*.55));
                                if (crest > .12)
                                {
                                    for (int tip = -1; tip <= 1; tip++)
                                    {
                                        if (i+tip < 0 || i+tip >= Tile.W) continue;
                                        int cell = p + tip*Tile.Stride;
                                        if ((c[cell+15]&7) != 2 || Crown(c,cell) != id) continue;
                                        int alpha = (int)((tip == 0 ? 170 : 98)*crest);
                                        Stamp(c,cell+(k-p),tip == 0 ? '~' : '-',x+(int)(tip*5*zoom),
                                              y,w,h,zoom,alpha,tip == 0 ? 53 : 32);
                                    }
                                }
                            }
                            if ((material & 8) != 0 && gust > .48)
                            {
                                double pool = WindSin(wx*.116 + WindSin(wy*.117 + Time*.64) + Time*.76);
                                if (pool > .05)
                                    Stamp(c,k,original,x,y,w,h,zoom,(int)(140*pool*gust),43);
                            }
                        }
                    }
            }
        g.DrawImageUnscaled(movingInk, -margin, -margin);
    }
}
}
