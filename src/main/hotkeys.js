'use strict';

// Global hotkeys via Electron's globalShortcut (Windows RegisterHotKey). Windows only
// notifies us when one of the registered combinations is pressed; no other keys are
// seen, logged or stored.

const { globalShortcut } = require('electron');

class Hotkeys {
  constructor(actions) {
    this.actions = actions;
    this.state = {};
  }

  /** Register the configured hotkeys, replacing any previous ones. Returns per-action status. */
  apply(hotkeys) {
    globalShortcut.unregisterAll();
    this.state = {};
    for (const [action, accel] of Object.entries(hotkeys)) {
      if (!accel || !this.actions[action]) {
        this.state[action] = { accel, registered: false, reason: accel ? 'unknown action' : 'disabled' };
        continue;
      }
      let ok = false;
      try {
        ok = globalShortcut.register(accel, () => this.actions[action]());
      } catch {
        ok = false;
      }
      this.state[action] = { accel, registered: ok, reason: ok ? null : 'in use by another app' };
    }
    return this.state;
  }

  dispose() {
    globalShortcut.unregisterAll();
  }
}

module.exports = { Hotkeys };
