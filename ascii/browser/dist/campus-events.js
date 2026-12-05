// Recurring college-night patterns, not a live event feed.
const clamp01 = value => Math.max(0, Math.min(1, value));
const triangle = (hour, start, peak, end) => hour < start || hour > end
  ? 0
  : hour <= peak ? (hour - start) / (peak - start) : (end - hour) / (end - peak);

export function collegeSocialFlows(minute, weekday, phase = 'classes') {
  const hour = minute / 60;
  const previousNight = (weekday === 3 || weekday === 5) && hour < 1;
  const socialNight = weekday === 2 || weekday === 4 || previousNight;
  if (!socialNight) return { outbound: 0, returning: 0 };

  const socialHour = previousNight ? hour + 24 : hour;
  const season = phase === 'classes' ? 1 : phase === 'rrr' ? 0.72 : phase === 'finals' ? 0.58 : 0.42;
  return {
    outbound: 14 * season * clamp01(triangle(socialHour, 17.5, 19.5, 21.7)),
    returning: 12 * season * clamp01(triangle(socialHour, 20.8, 23, 25))
  };
}

export function campusEventState(weekday, minute, phase = 'classes') {
  const flows = collegeSocialFlows(minute, weekday, phase);
  if (flows.outbound > 0.5) return { note: 'Tuesday/Thursday evening · students are heading toward Frat Row and the Telegraph/Durant bar area.' };
  if (flows.returning > 0.5) return { note: 'Tuesday/Thursday late evening · students are heading home from Frat Row and Telegraph/Durant.' };
  return { note: 'Weekday campus crowds follow class-day routines; late nights and weekends are quieter.' };
}
