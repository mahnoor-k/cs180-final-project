export const interiorColors = {
  corridor: '#a9d4ed',
  room: '#f7df9f',
  route: '#fdb515',
  navy: '#003262',
  trim: '#f5e8bd'
};

export function wallColor(room, light) {
  const tone = room ? [218, 188, 117] : [123, 174, 207];
  return 'rgb(' + tone.map(value => Math.round(value + 28 * light)).join(',') + ')';
}
