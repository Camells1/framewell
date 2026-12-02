'use strict';

// Starter profiles, and the plain-language preview of what a profile will change.

const PLANS = {
  balanced: '381b4222-f694-41f0-9685-ff5bb260df2e',
  high: '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c',
  ultimate: 'e9a42b02-d5df-448d-aa00-03f14749eb61',
  saver: 'a1841308-3541-4fab-bc81-f71556f20b4a',
};

const TEMPLATES = [
  {
    id: 'balanced',
    name: 'Balanced',
    blurb: 'Windows Balanced plan, nothing paused. A safe default that only adds frame logging.',
    plans: ['balanced'],
    pauseAll: false,
  },
  {
    id: 'performance',
    name: 'Max performance',
    blurb: 'Ultimate or High performance plan, and every program on your pausable list is paused while you play.',
    plans: ['ultimate', 'high'],
    pauseAll: true,
  },
  {
    id: 'quiet',
    name: 'Quiet',
    blurb: 'Power saver plan for lower clocks and fan noise in light games, with your pausable list paused.',
    plans: ['saver', 'balanced'],
    pauseAll: true,
  },
];

/** A new, unsaved profile draft from a template, using only plans that exist on this PC. */
function draftFromTemplate(id, { plans, pausable }) {
  const t = TEMPLATES.find((x) => x.id === id);
  if (!t) throw new Error(`Unknown template "${id}".`);
  const available = new Set(plans.map((p) => p.guid));
  const plan = t.plans.map((k) => PLANS[k]).find((g) => available.has(g)) || null;
  return {
    name: '',
    target: null,
    powerPlan: plan,
    pauseProcesses: t.pauseAll ? [...pausable] : [],
    recordFrames: true,
    notes: `Started from the ${t.name} template.`,
    template: t.id,
  };
}

/**
 * What applying this profile would do right now, as a list of plain sentences.
 * ctx: { plans:[{guid,name,active}], running:[{name}], pausable:[names] }
 */
function describeChanges(profile, { plans, running, pausable }) {
  const items = [];
  const active = plans.find((p) => p.active);
  const target = plans.find((p) => p.guid === profile.powerPlan);
  if (!profile.powerPlan) {
    items.push({ kind: 'plan', text: 'Power plan stays as it is.' });
  } else if (!target) {
    items.push({ kind: 'plan', warn: true, text: 'The chosen power plan no longer exists on this PC; it will be skipped.' });
  } else if (active?.guid === target.guid) {
    items.push({ kind: 'plan', text: `Power plan is already ${target.name}; nothing to switch.` });
  } else {
    items.push({ kind: 'plan', text: `Switch power plan from ${active?.name || 'the current plan'} to ${target.name}.`, detail: 'Switched back when the game closes.' });
  }

  const allowed = new Set(pausable);
  for (const name of profile.pauseProcesses || []) {
    if (!allowed.has(name)) {
      items.push({ kind: 'pause', warn: true, text: `${name} will not be paused: it is not on your pausable list.` });
      continue;
    }
    const count = running.filter((p) => p.name.toLowerCase() === name).length;
    items.push({
      kind: 'pause',
      text: count ? `Pause ${name} (${count} running now).` : `Pause ${name} if it is running when the game starts (not running now).`,
      detail: 'Resumed when the game closes.',
    });
  }
  if (!profile.pauseProcesses?.length) items.push({ kind: 'pause', text: 'No programs are paused.' });
  items.push({ kind: 'frames', text: profile.recordFrames ? 'Log frame times with PresentMon (read-only).' : 'No frame log.' });
  items.push({ kind: 'none', text: 'Nothing else changes: no registry, driver, service or startup settings.' });
  return items;
}

module.exports = { TEMPLATES, PLANS, draftFromTemplate, describeChanges };
