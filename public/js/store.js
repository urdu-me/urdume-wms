export const state = {
  user: null,
  catalog: [],
  settings: { expiry_critical_days: 30, expiry_warning_days: 60 },
  labelFields: [],
  zoneTypes: [],
  locationTypes: [],
  locationStatus: [],
  system: null
};

export function setSession(data) {
  state.user = data.user || null;
  state.catalog = Array.isArray(data.catalog) ? data.catalog : [];
  state.settings = data.settings || state.settings;
  state.labelFields = Array.isArray(data.label_fields) ? data.label_fields : [];
  state.zoneTypes = Array.isArray(data.zone_types) ? data.zone_types : [];
  state.locationTypes = Array.isArray(data.location_types) ? data.location_types : [];
  state.locationStatus = Array.isArray(data.location_status) ? data.location_status : [];
}

export function clearSession() {
  state.user = null;
  state.catalog = [];
  state.labelFields = [];
}

export function can(perm) {
  const perms = state.user && state.user.permissions;
  if (!Array.isArray(perms)) return false;
  return perms.includes('*') || perms.includes(perm);
}

export function hasAny(perms) {
  return (perms || []).some(p => can(p));
}

export function navigate(name) {
  if (location.hash === '#/' + name) return;
  location.hash = '#/' + name;
}
