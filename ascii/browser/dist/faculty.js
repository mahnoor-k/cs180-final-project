// Public, high-level research summaries linked to each faculty member's Berkeley page.
// The in-game walkers are fictional avatars; their routes do not represent real locations,
// except that the CS 180 instructors walk near The Gateway, where the course is listed.
// Dialogue lines paraphrase sourced public facts in the first person; they are not quotations.
export const FACULTY_PROFILES = [
  { id: 'dan-garcia', name: 'Dan Garcia', title: 'Teaching Professor', department: 'Electrical Engineering and Computer Sciences', research: 'Computer science education, equitable assessment, and ways to help more students succeed in introductory CS.', source: 'https://www2.eecs.berkeley.edu/Faculty/Homepages/garcia.html', lines: [{"text": "Welcome! I co-developed The Beauty and Joy of Computing, Berkeley's CS10 course for non-majors.", "source": "https://www2.eecs.berkeley.edu/Faculty/Homepages/garcia.html"}, {"text": "BJC was one of the five pilot courses for AP CS Principles, and it has been shared with over 1,000 high school teachers.", "source": "https://bjc.berkeley.edu/"}, {"text": "This semester I'm teaching CS10 and CS61C. My office is in the Gateway building.", "source": "https://www2.eecs.berkeley.edu/Faculty/Homepages/garcia.html"}] },
  { id: 'dawn-song', name: 'Dawn Song', title: 'Professor', department: 'Electrical Engineering and Computer Sciences', research: 'AI safety and security, deep learning, privacy, and decentralized systems.', source: 'https://www2.eecs.berkeley.edu/Faculty/Homepages/song.html', lines: [{"text": "I work on computer security, and lately on making AI safe and secure.", "source": "https://en.wikipedia.org/wiki/Dawn_Song"}, {"text": "I co-direct Berkeley's Center for Responsible, Decentralized Intelligence. Everyone calls it RDI.", "source": "https://en.wikipedia.org/wiki/Dawn_Song"}, {"text": "I received a MacArthur Fellowship in 2010.", "source": "https://en.wikipedia.org/wiki/Dawn_Song"}] },
  { id: 'hany-farid', name: 'Hany Farid', title: 'Professor', department: 'Electrical Engineering and Computer Sciences; School of Information', research: 'Digital forensics, image analysis, misinformation, and human perception.', source: 'https://www.ischool.berkeley.edu/people/hany-farid', lines: [{"text": "NOVA scienceNOW called me the father of digital image forensics. I catch faked photos.", "source": "https://en.wikipedia.org/wiki/Hany_Farid"}, {"text": "I helped design PhotoDNA with Microsoft. Platforms use it to stop known child-abuse images from spreading.", "source": "https://en.wikipedia.org/wiki/Hany_Farid"}, {"text": "I wrote the book Photo Forensics, published by MIT Press in 2016.", "source": "https://en.wikipedia.org/wiki/Hany_Farid"}] },
  { id: 'michael-jordan', name: 'Michael I. Jordan', title: 'Professor Emeritus', department: 'Electrical Engineering and Computer Sciences; Statistics', research: 'Machine learning and statistics, including probabilistic models and algorithms for complex data.', source: 'https://www2.eecs.berkeley.edu/Faculty/Homepages/jordan.html', lines: [{"text": "No, not the basketball one! I work on machine learning and statistics.", "source": "https://www2.eecs.berkeley.edu/Faculty/Homepages/jordan.html"}, {"text": "I helped formalise variational methods for approximate inference, and popularised the EM algorithm in machine learning.", "source": "https://en.wikipedia.org/wiki/Michael_I._Jordan"}, {"text": "Latent Dirichlet allocation, the topic model, came from my work with David Blei and Andrew Ng.", "source": "https://en.wikipedia.org/wiki/Latent_Dirichlet_allocation"}] },
  { id: 'jennifer-doudna', name: 'Jennifer A. Doudna', title: 'Professor', department: 'Chemistry; Molecular and Cell Biology', research: 'Biochemistry and molecular biology, including CRISPR based genome editing.', source: 'https://chemistry.berkeley.edu/people/jennifer-doudna', lines: [{"text": "In 2012, Emmanuelle Charpentier and I proposed that CRISPR-Cas9 could be programmed to edit genomes.", "source": "https://en.wikipedia.org/wiki/Jennifer_Doudna"}, {"text": "That work earned us the 2020 Nobel Prize in Chemistry.", "source": "https://en.wikipedia.org/wiki/Jennifer_Doudna"}, {"text": "The Innovative Genomics Institute applies genome editing to health, agriculture and climate change.", "source": "https://en.wikipedia.org/wiki/Innovative_Genomics_Institute"}] },
  { id: 'saul-perlmutter', name: 'Saul Perlmutter', title: 'Professor', department: 'Physics', research: 'Astrophysics and cosmology; his supernova research helped reveal the universe’s accelerating expansion.', source: 'https://physics.berkeley.edu/people/faculty/Saul-Perlmutter', lines: [{"text": "I lead the Supernova Cosmology Project at Lawrence Berkeley National Laboratory.", "source": "https://en.wikipedia.org/wiki/Saul_Perlmutter"}, {"text": "We studied distant Type Ia supernovae and found that the universe's expansion is accelerating.", "source": "https://en.wikipedia.org/wiki/Saul_Perlmutter"}, {"text": "I shared the 2011 Nobel Prize in Physics with Brian Schmidt and Adam Riess for that discovery.", "source": "https://en.wikipedia.org/wiki/Saul_Perlmutter"}] },
  { id: 'david-card', name: 'David Card', title: 'Professor Emeritus', department: 'Economics', research: 'Labor economics, including wages, education, immigration, inequality, and public policy.', source: 'https://econ.berkeley.edu/profile/david-card', lines: [{"text": "Alan Krueger and I studied New Jersey's minimum wage increase. Fast-food jobs there did not fall.", "source": "https://en.wikipedia.org/wiki/David_Card"}, {"text": "I compared Miami after the Mariel boatlift with other cities to measure how immigration affects workers.", "source": "https://en.wikipedia.org/wiki/David_Card"}, {"text": "I shared the 2021 Nobel Prize in Economic Sciences for empirical contributions to labour economics.", "source": "https://www.nobelprize.org/prizes/economic-sciences/2021/card/facts/"}] },
  { id: 'dacher-keltner', name: 'Dacher Keltner', title: 'Distinguished Professor', department: 'Psychology', research: 'Emotion and social interaction, including empathy, power, morality, and awe.', source: 'https://psychology.berkeley.edu/people/dacher-keltner', lines: [{"text": "I'm the founding faculty director of the Greater Good Science Center here at Berkeley.", "source": "https://en.wikipedia.org/wiki/Dacher_Keltner"}, {"text": "I study awe, the feeling of being near something vast. Try looking up at the Campanile.", "source": "https://en.wikipedia.org/wiki/Dacher_Keltner"}, {"text": "With Deborah Gruenfeld, I developed a theory of how power changes the way people behave.", "source": "https://en.wikipedia.org/wiki/Dacher_Keltner"}] },
  { id: 'david-patterson', name: 'David A. Patterson', title: 'Professor Emeritus', department: 'Computer Science', research: 'Computer architecture, including RISC processors, RAID storage, and parallel computing.', source: 'https://www2.eecs.berkeley.edu/Faculty/Homepages/patterson.html', lines: [{"text": "John Hennessy and I won the 2017 Turing Award for developing RISC.", "source": "https://en.wikipedia.org/wiki/David_Patterson_(computer_scientist)"}, {"text": "Garth Gibson, Randy Katz and I coined the term RAID here at Berkeley in 1987.", "source": "https://en.wikipedia.org/wiki/RAID"}, {"text": "Andrew Waterman and I wrote The RISC-V Reader, a guide to the open RISC-V architecture.", "source": "https://en.wikipedia.org/wiki/David_Patterson_(computer_scientist)"}] },
  { id: 'tsu-jae-king-liu', name: 'Tsu-Jae King Liu', title: 'Distinguished Professor Emerita', department: 'Electrical Engineering and Computer Sciences', research: 'Semiconductor devices, nonvolatile memory, and low-power integrated circuits.', source: 'https://people.eecs.berkeley.edu/~tking/', lines: [{"text": "I co-invented the FinFET, the 3D transistor design used in all leading microprocessor chips today.", "source": "https://en.wikipedia.org/wiki/Tsu-Jae_King_Liu"}, {"text": "The National Academy of Engineering elected me in 2017 for contributions to the FinFET.", "source": "https://en.wikipedia.org/wiki/Tsu-Jae_King_Liu"}, {"text": "I served as dean of Berkeley's College of Engineering from 2018 to 2025.", "source": "https://en.wikipedia.org/wiki/Tsu-Jae_King_Liu"}] },
  { id: 'alexei-efros', name: 'Alexei (Alyosha) Efros', title: 'Professor', department: 'Electrical Engineering and Computer Sciences', research: 'Computer vision, computer graphics, and AI, with data-driven methods that learn from large amounts of unlabeled visual data.', source: 'https://www2.eecs.berkeley.edu/Faculty/Homepages/efros.html', home: 'The Gateway', beat: [[-350, 197], [-322, 197]], lines: [{"text": "Hello! I teach CS 180, Intro to Computer Vision and Computational Photography, here at the Gateway.", "source": "https://www2.eecs.berkeley.edu/Faculty/Homepages/efros.html"}, {"text": "I joined Berkeley in 2013, after a decade on the faculty at Carnegie Mellon.", "source": "https://www2.eecs.berkeley.edu/Faculty/Homepages/efros.html"}, {"text": "My students and I made CycleGAN. It can turn horses into zebras without any paired photos.", "source": "https://junyanz.github.io/CycleGAN/"}, {"text": "We once asked a computer: what makes Paris look like Paris?", "source": "http://graphics.cs.cmu.edu/projects/whatMakesParis/"}, {"text": "I received the 2016 ACM Prize in Computing.", "source": "https://en.wikipedia.org/wiki/Alexei_A._Efros"}] },
  { id: 'ren-ng', name: 'Ren Ng', title: 'Associate Professor', department: 'Electrical Engineering and Computer Sciences', research: 'Imaging, graphics, computer vision, human vision, and color perception.', source: 'https://www2.eecs.berkeley.edu/Faculty/Homepages/yirenng.html', home: 'The Gateway', beat: [[-340, 164], [-340, 193]], lines: [{"text": "Hi! I teach CS 180 at the Gateway, Tuesdays and Thursdays at 2.", "source": "https://www2.eecs.berkeley.edu/Faculty/Homepages/yirenng.html"}, {"text": "Before Berkeley, I founded Lytro to bring light field cameras to consumers.", "source": "https://www2.eecs.berkeley.edu/Faculty/Homepages/yirenng.html"}, {"text": "My Stanford thesis, Digital Light Field Photography, won the ACM Doctoral Dissertation Award.", "source": "https://en.wikipedia.org/wiki/Ren_Ng"}, {"text": "We showed people olo, a blue-green more saturated than any colour in the real world.", "source": "https://en.wikipedia.org/wiki/Olo_(color)"}] },
];

// Avatar traits read off each person's public photo (official profile or Wikipedia portrait).
const LOOKS = {
  'dan-garcia': { skin: '#e2b08c', hair: '#8e9094', hairStyle: 'short', glasses: '#3a3b3e', outfit: 'fleece', top: '#233a63', under: '#eeeeee', pants: '#3a3f4a' },
  'dawn-song': { skin: '#efc6a2', hair: '#15151a', hairStyle: 'long', outfit: 'tee', top: '#1d8fe3', pendant: '#d8dde2', pants: '#2c3140' },
  'hany-farid': { skin: '#cf9a74', hair: '#38383a', hairStyle: 'short', greySides: '#7c7c7e', outfit: 'suit', top: '#2e3037', under: '#b5a6dc', pants: '#2e3037' },
  'michael-jordan': { skin: '#efc3a5', hair: '#d4d4d2', hairStyle: 'swept', outfit: 'suit', top: '#5b5d64', under: '#bcd5f0', tie: '#7aa6d8', pants: '#4f5157' },
  'jennifer-doudna': { skin: '#f2cdb3', hair: '#d9dbdd', hairStyle: 'bob', outfit: 'blazer', top: '#1e1e24', under: '#2a2a31', pendant: '#d6d9dc', pants: '#1e1e24' },
  'saul-perlmutter': { skin: '#e9bb9a', hair: '#9b9b98', hairStyle: 'receding', glasses: '#2e2f33', outfit: 'shirt', top: '#6c7e92', pants: '#a39676' },
  'david-card': { skin: '#efc3a8', hair: '#e5e3dd', hairStyle: 'receding', glasses: '#2a2a2c', outfit: 'suit', top: '#262b35', under: '#e9eef6', tie: '#ccab45', pants: '#262b35' },
  'dacher-keltner': { skin: '#dfab85', hair: '#cdb68b', hairStyle: 'shoulder', outfit: 'tee', top: '#2f4066', pants: '#4b5e80' },
  'david-patterson': { skin: '#e9b698', hair: '#e8e6e0', hairStyle: 'bald', fringe: '#e3e0da', outfit: 'shirt', top: '#a7caeb', stripes: '#d7e8f8', pants: '#9b8e73' },
  'tsu-jae-king-liu': { skin: '#eec8a5', hair: '#9b9b9e', hairStyle: 'bob', outfit: 'blazer', top: '#1f2128', under: '#f3f4f6', pants: '#1f2128' },
  'alexei-efros': { skin: '#f3c7ad', hair: '#c98f52', hairStyle: 'short', glasses: '#c3c7cc', outfit: 'jacket', top: '#1c1d21', under: '#d9d9de', stripes: '#9ea3ad', pants: '#3c4962' },
  'ren-ng': { skin: '#e0b089', hair: '#17171a', hairStyle: 'swept', outfit: 'shirt', top: '#4a4f59', pants: '#2a2d33' }
};
for (const profile of FACULTY_PROFILES) profile.look = LOOKS[profile.id];

export function createFacultyWalkers(life) {
  const routes = life.routes.filter(route => route.Kind === 0 && route.Length > 35);
  const roaming = FACULTY_PROFILES.filter(profile => !profile.beat);
  // Profiles with a beat pace an open stretch of a landmark (the CS 180 instructors use the
  // plaza south of The Gateway, in the open rather than under the building's upper floors).
  function beatRoute([a, b]) {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return { Path: [a, b], Distance: [0, length], Length: length, Phase: 0 };
  }
  return FACULTY_PROFILES.map((profile, index) => {
    // Spread fictional avatars across pedestrian routes without tying a profile
    // to a real faculty member's building or office.
    const k = roaming.indexOf(profile);
    const route = profile.beat ? beatRoute(profile.beat)
      : routes.length ? routes[Math.floor((k + 0.5) * routes.length / roaming.length)] : null;
    const target = [59, -277];

    // A walker pauses while the player talks to it, then resumes from the same spot.
    let held = null, offset = 0;
    const clock = time => held ?? time - offset;
    function position(time) {
      time = clock(time);
      if (!route) return { x: target[0], y: target[1], dx: 0, dy: 1, d: 0 };
      // Walk to the end of the route and back, like the crowd, instead of jumping to the start.
      const travel = (time * (0.72 + (index % 4) * 0.09) + route.Phase + route.Length * ((index * 0.173) % 1)) % (2 * route.Length);
      const back = travel > route.Length, distance = back ? 2 * route.Length - travel : travel, sign = back ? -1 : 1;
      let lo = 1, hi = route.Distance.length - 1;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (route.Distance[mid] < distance) lo = mid + 1; else hi = mid; }
      const a = route.Path[lo - 1], b = route.Path[lo], span = route.Distance[lo] - route.Distance[lo - 1] || 1;
      const t = (distance - route.Distance[lo - 1]) / span;
      return { x: a[0] + (b[0] - a[0]) * t, y: a[1] + (b[1] - a[1]) * t, dx: sign * (b[0] - a[0]) / span, dy: sign * (b[1] - a[1]) / span, d: travel };
    }

    return {
      profile,
      badge: index + 1,
      position,
      hold(time) { held ??= time - offset; },
      release(time) { if (held !== null) { offset = time - held; held = null; } },
      distanceTo(x, y, time) { const p = position(time); return Math.hypot(x - p.x, y - p.y); },
      // Figure for drawLife's depth-sorted pass: [x, y, dirX, dirY, distance, badge, standing].
      figure(time, x, y) {
        const p = position(time);
        if (Math.abs(p.x - x) + Math.abs(p.y - y) > 170) return null;
        if (held === null) return [p.x, p.y, p.dx, p.dy, p.d, index + 1, false];
        const len = Math.hypot(x - p.x, y - p.y) || 1;
        return [p.x, p.y, (x - p.x) / len, (y - p.y) / len, 0, index + 1, true];
      }
    };
  });
}
