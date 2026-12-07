// UC Berkeley academic calendar, transcribed from the Office of the Registrar's
// 2025-26 and 2026-27 calendar PDFs (registrar.berkeley.edu/calendars/academic-calendar).
// Dates are inclusive Berkeley-local YYYY-MM-DD strings.
const TERMS = [
  { name: 'Fall 2025', instruction: ['2025-08-27', '2025-12-05'], rrr: ['2025-12-08', '2025-12-12'], finals: ['2025-12-15', '2025-12-19'] },
  { name: 'Spring 2026', instruction: ['2026-01-20', '2026-05-01'], rrr: ['2026-05-04', '2026-05-08'], finals: ['2026-05-11', '2026-05-15'], recess: ['2026-03-23', '2026-03-27'] },
  { name: 'Fall 2026', instruction: ['2026-08-26', '2026-12-04'], rrr: ['2026-12-07', '2026-12-11'], finals: ['2026-12-14', '2026-12-18'] },
  { name: 'Spring 2027', instruction: ['2027-01-19', '2027-04-30'], rrr: ['2027-05-03', '2027-05-07'], finals: ['2027-05-10', '2027-05-14'], recess: ['2027-03-22', '2027-03-26'] }
];
const HOLIDAYS = {
  '2025-09-01': 'Labor Day', '2025-11-11': 'Veterans Day', '2025-11-26': 'Non-instructional day',
  '2025-11-27': 'Thanksgiving', '2025-11-28': 'Thanksgiving', '2026-01-19': 'MLK Day', '2026-02-16': "Presidents' Day",
  '2026-09-07': 'Labor Day', '2026-11-11': 'Veterans Day', '2026-11-25': 'Non-instructional day',
  '2026-11-26': 'Thanksgiving', '2026-11-27': 'Thanksgiving', '2027-01-18': 'MLK Day', '2027-02-15': "Presidents' Day"
};
const FIRST = TERMS[0].instruction[0], LAST = TERMS.at(-1).finals[1];
const within = (day, span) => span && day >= span[0] && day <= span[1];

export function berkeleyDay(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

// phase: 'classes' | 'rrr' | 'finals' | 'holiday' | 'recess' | 'break' | 'unknown'
// classScale multiplies scheduled class flows; ambient scales other campus foot traffic.
export function academicDay(day) {
  if (day < FIRST || day > LAST) return { phase: 'unknown', label: 'outside the transcribed calendar', classScale: 1, ambient: 1 };
  if (HOLIDAYS[day]) return { phase: 'holiday', label: HOLIDAYS[day], classScale: 0, ambient: 0.35 };
  for (const term of TERMS) {
    if (within(day, term.recess)) return { phase: 'recess', label: `${term.name} spring recess`, classScale: 0, ambient: 0.4, term: term.name };
    if (within(day, term.instruction)) {
      const last = day === term.instruction[1];
      return { phase: 'classes', label: last ? `${term.name} · last day of classes` : `${term.name} · classes in session`, classScale: 1, ambient: 1, term: term.name };
    }
    if (within(day, term.rrr)) return { phase: 'rrr', label: `${term.name} · RRR week`, classScale: 0.08, ambient: 0.8, term: term.name };
    if (within(day, term.finals)) return { phase: 'finals', label: `${term.name} · finals week`, classScale: 0, ambient: 0.75, term: term.name };
    // Weekends between the last class, RRR week and finals still belong to the term.
    if (day > term.instruction[1] && day < term.rrr[0]) return { phase: 'rrr', label: `${term.name} · weekend before RRR week`, classScale: 0, ambient: 0.8, term: term.name };
    if (day > term.rrr[1] && day < term.finals[0]) return { phase: 'finals', label: `${term.name} · weekend before finals`, classScale: 0, ambient: 0.75, term: term.name };
  }
  return { phase: 'break', label: 'between terms', classScale: 0, ambient: 0.3 };
}
