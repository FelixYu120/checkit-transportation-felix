const normalizeName = value => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// Presentation scope only; source rows already obey verified membership/RLS.
// Never pick the first institute when an old name-only URL is ambiguous.
export function selectedInstituteNavigation(institutes, { instituteOrAreaId, buildingId } = {}) {
  if (!instituteOrAreaId) return [];
  const direct = institutes.filter(institute => institute.id === instituteOrAreaId);
  if (direct.length) return direct;
  const areas = institutes.filter(institute => institute.areas.some(area =>
    area.id === instituteOrAreaId || area.dbId === instituteOrAreaId
    || normalizeName(area.collegeName || area.name) === normalizeName(instituteOrAreaId)));
  if (areas.length === 1) return areas;
  if (buildingId) {
    const buildings = areas.filter(institute => institute.areas.some(area =>
      (area.buildings || []).some(building => building.id === buildingId || building.dbId === buildingId)));
    if (buildings.length === 1) return buildings;
  }
  return [];
}
