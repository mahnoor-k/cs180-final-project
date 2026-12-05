// Fictional scaffold profile only. Populate this catalog from verified public
// Berkeley sources before presenting real faculty names, bios, or schedules.
export const FACULTY_PROFILES = [{
  id: 'sample-faculty-npc',
  name: 'Sample Professor NPC',
  department: 'Replace with verified department',
  research: 'Add a short, sourced summary of this faculty member’s public research.',
  source: '',
  placeholder: true
}];

export function createFacultyWalker(life) {
  const route = life.routes.filter(item => item.Kind === 0 && item.Length > 100)
    .sort((a, b) => Math.hypot((a.MinX + a.MaxX) / 2 - 59, (a.MinY + a.MaxY) / 2 + 277) - Math.hypot((b.MinX + b.MaxX) / 2 - 59, (b.MinY + b.MaxY) / 2 + 277))[0];
  const profile = FACULTY_PROFILES[0];
  function position(time) {
    if (!route) return { x: 59, y: -277, dx: 0, dy: 1 };
    const distance = (time * 1.1 + route.Phase) % route.Length;
    let lo = 1, hi = route.Distance.length - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (route.Distance[mid] < distance) lo = mid + 1; else hi = mid; }
    const a = route.Path[lo - 1], b = route.Path[lo], span = route.Distance[lo] - route.Distance[lo - 1] || 1;
    const t = (distance - route.Distance[lo - 1]) / span;
    return { x: a[0] + (b[0] - a[0]) * t, y: a[1] + (b[1] - a[1]) * t, dx: (b[0] - a[0]) / span, dy: (b[1] - a[1]) / span };
  }
  return {
    profile,
    position,
    distanceTo(x, y, time) { const p = position(time); return Math.hypot(x - p.x, y - p.y); },
    draw(ctx, { time, x, y, zoom, floor, project, visible }) {
      const p = position(time);
      if (Math.abs(p.x - x) + Math.abs(p.y - y) > 170) return;
      const z = floor(p.x, p.y), point = project(p.x, p.y, z), face = Math.abs(p.dx) > Math.abs(p.dy) ? (p.dx < 0 ? 2 : 3) : (p.dy > 0 ? 1 : 0);
      if (!visible(point, 1.4)) return;
      const src = life.sprites[`p/7/${face}/0`];
      if (src) ctx.drawImage(life.atlas, ...src, point.x - 15 * zoom, point.y - 27 * zoom, 30 * zoom, 49 * zoom);
      ctx.fillStyle = '#f4d17f'; ctx.strokeStyle = '#332a1e'; ctx.lineWidth = Math.max(1, zoom * 1.5);
      ctx.beginPath(); ctx.arc(point.x, point.y - 33 * zoom, 8 * zoom, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#332a1e'; ctx.font = `bold ${Math.max(8, 11 * zoom)}px monospace`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('P', point.x, point.y - 33 * zoom);
    }
  };
}

export function facultyReplyHook(profile, prompt) {
  const responder = window.BerkeleyFacultyResponder;
  if (typeof responder?.respond === 'function') return responder.respond({ profile, prompt });
  return 'Conversation adapter not connected. Add a grounded responder using verified public faculty sources.';
}
