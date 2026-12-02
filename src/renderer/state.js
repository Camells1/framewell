// State shared between pages, and navigation (wired up by app.js).

export const shared = { session: null, clips: null, info: null, settings: null };

let navigateImpl = () => {};

export function setNavigator(fn) {
  navigateImpl = fn;
}

export function navigate(name, arg) {
  return navigateImpl(name, arg);
}
