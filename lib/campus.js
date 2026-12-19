// Campus IDs ('west' | 'east' | 'unknown') derived from a machine's stored coordinates, never from
// substring matches on building names (which silently defaulted 22 of 64 machines to West and
// labelled two Campus Drive sites West). Same answer for the live catalog and the bundled survey.
//
// Boundaries (decimal degrees), checked against all 64 surveyed machines:
//   West: longitude ≤ -78.930 (West Campus, Science Drive, Fuqua, Law, the Hollows/Edens quads)
//   East: longitude ≥ -78.9195 and latitude ≥ 36.004 (East Campus quad and residence halls)
// Everything else (the Campus Drive corridor, e.g. the Ruby and the Arts Annex) is 'unknown'; the
// campus filter shows those only under "Both campuses". The app never reads machines.campus from the
// database (older seeds wrote it with the name-list rule), so every view uses this one derivation.
export const CAMPUS_IDS = ['west', 'east', 'unknown'];

export function campusFromLocation(location) {
  const [lat, lng] = Array.isArray(location) ? location.map(Number) : [];
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) return 'unknown';
  if (lng <= -78.930) return 'west';
  if (lng >= -78.9195 && lat >= 36.004) return 'east';
  return 'unknown';
}

export const getMachineCampus = (machine) => campusFromLocation(machine?.location);
