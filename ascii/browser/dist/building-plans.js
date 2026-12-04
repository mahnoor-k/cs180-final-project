const plans = {
  wheeler: {
    title: 'Wheeler Hall',
    description: 'Walk the CAD-based classroom plan, follow routes, and change floors.',
    source: 'Wheeler room footprints and connectors are traced from supplied CAD sheets.',
    src: 'classrooms.html',
    link: 'classrooms.html',
    linkLabel: 'Open full view ↗',
    frameTitle: 'Wheeler Hall interactive floor plan'
  },
  doe: {
    title: 'Doe Library',
    description: 'Five floor sheets show public spaces, entrances, elevators, rooms, and restrooms.',
    source: 'Floor plans from the UC Berkeley Library. The linked PDF identifies Doe Library and Doe Annex.',
    src: 'https://www.lib.berkeley.edu/sites/default/files/doe-floorplan-allfloors.pdf#view=FitH',
    link: 'https://www.lib.berkeley.edu/visit/doe',
    linkLabel: 'Doe Library source ↗',
    frameTitle: 'Official Doe Library and Annex floor plan PDF'
  },
  stacks: {
    title: 'Main (Gardner) Stacks',
    description: 'Four level maps show study rooms, circulation, elevators, restrooms, and the Moffitt connection.',
    source: 'Floor plans from the UC Berkeley Library. Access to the stacks is restricted; check the library’s current visitor policy.',
    src: 'https://www.lib.berkeley.edu/sites/default/files/stacks-allfloors.pdf#view=FitH',
    link: 'https://www.lib.berkeley.edu/visit/main-stacks',
    linkLabel: 'Main Stacks source ↗',
    frameTitle: 'Official Main Gardner Stacks floor plan PDF'
  },
  moffitt: {
    title: 'Moffitt Library',
    description: 'Five floor sheets map study areas, classrooms, stairs, elevators, and library services.',
    source: 'Floor plans from the UC Berkeley Library. Access to Moffitt is limited to eligible campus and library card holders.',
    src: 'https://www.lib.berkeley.edu/sites/default/files/moff-allfloors.pdf#view=FitH',
    link: 'https://www.lib.berkeley.edu/visit/moffitt',
    linkLabel: 'Moffitt Library source ↗',
    frameTitle: 'Official Moffitt Library floor plan PDF'
  }
};

const select = document.querySelector('#building');
const frame = document.querySelector('#map');
const title = document.querySelector('#map-title');
const description = document.querySelector('#map-description');
const sourceNote = document.querySelector('#source-note');
const sourceLink = document.querySelector('#open-source');

select.addEventListener('change', () => {
  const plan = plans[select.value];
  title.textContent = plan.title;
  description.textContent = plan.description;
  sourceNote.textContent = plan.source;
  sourceLink.href = plan.link;
  sourceLink.textContent = plan.linkLabel;
  frame.title = plan.frameTitle;
  if (frame.src !== new URL(plan.src, location.href).href) frame.src = plan.src;
});
