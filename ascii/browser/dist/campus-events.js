// Event previews are deliberately separate from live event feeds. A future
// Berkeley calendar adapter can resolve official game dates and localized
// route targets into this same shape.
export const EVENT_PREVIEWS = {
  telegraph: {
    title: 'Telegraph / Frat Row evening',
    zone: 'Sather Gate · Telegraph Avenue',
    anchor: { lat: 37.86902, lon: -122.25898 },
    crowdScale: 1.45,
    source: 'preview'
  },
  stadium: {
    title: 'Memorial Stadium game day',
    zone: 'California Memorial Stadium · Gayley Road',
    anchor: { lat: 37.8707, lon: -122.2506 },
    crowdScale: 1.8,
    source: 'preview'
  }
};

export function campusEventState(mode = 'auto') {
  const event = EVENT_PREVIEWS[mode];
  return event
    ? { ...event, active: true, note: `${event.title} preview · modeled campus-wide crowd boost; connect an event calendar for live timing.` }
    : { title: 'Class schedule', zone: 'Campus routes', anchor: null, crowdScale: 1, source: 'schedule', active: false, note: 'Class-change rushes use the loaded Berkeley class schedule.' };
}
