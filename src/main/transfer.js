'use strict';

// Export and import of settings + profiles as one JSON file. Imports are all-or-nothing:
// any problem rejects the whole file with a message saying what is wrong and where.

const { normalizeSettings } = require('./settings');
const { validateProfile } = require('./profiles');
const { protectedNameReason, normalizeName } = require('./protection');

const FORMAT = 'hitchhound-backup';
const VERSION = 1;

function buildExport(settings, profiles, appVersion) {
  const { tools, setupDone, ...portable } = settings;
  return { format: FORMAT, version: VERSION, app: appVersion, exportedAt: new Date().toISOString(), settings: portable, profiles };
}

/**
 * Parse and validate an export file. Returns { settings, profiles, newPausable } or
 * { errors: [...] }. `current` is the settings in use now; machine-specific values
 * (tool paths) are kept from it.
 */
function parseImport(text, current) {
  let data;
  try {
    data = JSON.parse(String(text).replace(/^﻿/, ''));
  } catch (err) {
    return { errors: [`The file is not valid JSON (${err.message}).`] };
  }
  if (!data || typeof data !== 'object' || data.format !== FORMAT) {
    return { errors: [`This is not a Hitchhound export: it should contain "format": "${FORMAT}".`] };
  }
  if (data.version !== VERSION) {
    return { errors: [`Export version ${data.version} is not supported (this app reads version ${VERSION}). Update the app or re-export.`] };
  }
  const errors = [];
  if (!data.settings || typeof data.settings !== 'object' || Array.isArray(data.settings)) errors.push('"settings" is missing or not an object.');
  if (!Array.isArray(data.profiles)) errors.push('"profiles" is missing or not a list.');
  if (errors.length) return { errors };

  const listed = Array.isArray(data.settings.pausableProcesses) ? data.settings.pausableProcesses : [];
  for (const name of listed) {
    const reason = protectedNameReason(name);
    if (reason) errors.push(`Pausable list: ${name} is not allowed (${reason}).`);
  }
  const settings = normalizeSettings({ ...data.settings, tools: current.tools, setupDone: true });
  const ids = new Set();
  const profiles = [];
  data.profiles.forEach((raw, i) => {
    const label = `Profile ${i + 1}${raw?.name ? ` ("${raw.name}")` : ''}`;
    if (!raw || typeof raw !== 'object') return errors.push(`${label} is not an object.`);
    const { profile, errors: perr } = validateProfile(raw, { pausable: settings.pausableProcesses });
    if (perr.length) return errors.push(`${label}: ${perr.join(' ')}`);
    if (ids.has(profile.id)) return errors.push(`${label}: duplicate id ${profile.id}.`);
    ids.add(profile.id);
    profiles.push({ ...profile, createdAt: raw.createdAt || profile.createdAt });
  });
  if (errors.length) return { errors };

  const known = new Set(current.pausableProcesses.map(normalizeName));
  const newPausable = settings.pausableProcesses.filter((n) => !known.has(n));
  return { settings, profiles, newPausable };
}

module.exports = { buildExport, parseImport, FORMAT };
