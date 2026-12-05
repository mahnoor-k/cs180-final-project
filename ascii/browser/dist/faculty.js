// Public, high-level research summaries linked to each faculty member's Berkeley page.
// The in-game walkers are fictional avatars; their routes do not represent real locations.
export const FACULTY_PROFILES = [
  { id: 'dan-garcia', name: 'Dan Garcia', title: 'Teaching Professor', department: 'Electrical Engineering and Computer Sciences', research: 'Computer science education, equitable assessment, and ways to help more students succeed in introductory CS.', source: 'https://www2.eecs.berkeley.edu/Faculty/Homepages/garcia.html' },
  { id: 'dawn-song', name: 'Dawn Song', title: 'Professor', department: 'Electrical Engineering and Computer Sciences', research: 'AI safety and security, deep learning, privacy, and decentralized systems.', source: 'https://www2.eecs.berkeley.edu/Faculty/Homepages/song.html' },
  { id: 'hany-farid', name: 'Hany Farid', title: 'Professor', department: 'Electrical Engineering and Computer Sciences; School of Information', research: 'Digital forensics, image analysis, misinformation, and human perception.', source: 'https://www.ischool.berkeley.edu/people/hany-farid' },
  { id: 'michael-jordan', name: 'Michael I. Jordan', title: 'Professor Emeritus', department: 'Electrical Engineering and Computer Sciences; Statistics', research: 'Machine learning and statistics, including probabilistic models and algorithms for complex data.', source: 'https://www2.eecs.berkeley.edu/Faculty/Homepages/jordan.html' },
  { id: 'jennifer-doudna', name: 'Jennifer A. Doudna', title: 'Professor', department: 'Chemistry; Molecular and Cell Biology', research: 'Biochemistry and molecular biology, including CRISPR based genome editing.', source: 'https://chemistry.berkeley.edu/people/jennifer-doudna' },
  { id: 'saul-perlmutter', name: 'Saul Perlmutter', title: 'Professor', department: 'Physics', research: 'Astrophysics and cosmology; his supernova research helped reveal the universe’s accelerating expansion.', source: 'https://physics.berkeley.edu/people/faculty/Saul-Perlmutter' },
  { id: 'david-card', name: 'David Card', title: 'Professor Emeritus', department: 'Economics', research: 'Labor economics, including wages, education, immigration, inequality, and public policy.', source: 'https://econ.berkeley.edu/profile/david-card' },
  { id: 'dacher-keltner', name: 'Dacher Keltner', title: 'Distinguished Professor', department: 'Psychology', research: 'Emotion and social interaction, including empathy, power, morality, and awe.', source: 'https://psychology.berkeley.edu/people/dacher-keltner' },
  { id: 'david-patterson', name: 'David A. Patterson', title: 'Professor Emeritus', department: 'Computer Science', research: 'Computer architecture, including RISC processors, RAID storage, and parallel computing.', source: 'https://www2.eecs.berkeley.edu/Faculty/Homepages/patterson.html' },
  { id: 'tsu-jae-king-liu', name: 'Tsu-Jae King Liu', title: 'Distinguished Professor Emerita', department: 'Electrical Engineering and Computer Sciences', research: 'Semiconductor devices, nonvolatile memory, and low-power integrated circuits.', source: 'https://people.eecs.berkeley.edu/~tking/' }
];

export function createFacultyWalkers(life) {
  const routes = life.routes.filter(route => route.Kind === 0 && route.Length > 35);
  return FACULTY_PROFILES.map((profile, index) => {
    // Spread fictional avatars across pedestrian routes without tying a profile
    // to a real faculty member's building or office.
    const route = routes.length ? routes[Math.floor((index + 0.5) * routes.length / FACULTY_PROFILES.length)] : null;
    const target = [59, -277];

    function position(time) {
      if (!route) return { x: target[0], y: target[1], dx: 0, dy: 1 };
      const distance = (time * (0.72 + (index % 4) * 0.09) + route.Phase + route.Length * ((index * 0.173) % 1)) % route.Length;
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
        const badgeRadius = Math.max(5, 8 * zoom);
        ctx.fillStyle = '#f4d17f'; ctx.strokeStyle = '#332a1e'; ctx.lineWidth = Math.max(1, zoom * 1.5);
        ctx.beginPath(); ctx.arc(point.x, point.y - 33 * zoom, badgeRadius, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#332a1e'; ctx.font = `bold ${Math.max(8, 10 * zoom)}px monospace`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(String(index + 1), point.x, point.y - 33 * zoom);
      }
    };
  });
}
