// Campus classification, moved verbatim out of app/page.js so it can be tested.

export const campusBuildings = {
  west: ['LSRC', 'Physics', 'Teer', 'Wilkinson', 'Rueben Cooke', 'Social Sciences', 'Allen', 'Perkins', 'Wu', 'BC', 'Flowers', 'Few', 'Wilson Recreation Center', 'Craven', 'Wannamaker', 'Crowell', 'Kilgo', 'Fitzpatrick', 'Keohane', 'Arts Annex', 'Rubenstein Arts Center'],
  east: ['Pegram', 'Bassett', 'Brown', 'Alspaugh', 'Giles', 'Wilson Residence', 'West House', 'Eastern Union', 'West Duke', 'Brodie', 'Blackwell', 'Randolph', 'Bell Tower', 'Trinity', 'Southgate', 'Gilbert Addoms', 'Classroom', 'Biddle', 'Friedl'],
};

export function getMachineCampus(machine) {
  if (campusBuildings.west.some(b => machine.building.includes(b))) return 'west';
  if (campusBuildings.east.some(b => machine.building.includes(b))) return 'east';
  return 'west';
}
