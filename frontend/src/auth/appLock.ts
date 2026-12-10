// Device-side state of the application lock: when the app was last used and whether it is locked.
const LAST_ACTIVE = 'assakina.lock.lastActive';
export const LOCKED_KEY = 'assakina.lock.locked';
const DELAY = 'assakina.lock.delayMinutes';
const RESET = 'assakina.lock.pinReset';
export const KNOWN_PIN = 'assakina.lock.hasPin';

export const LOCK_DELAYS = [1, 5, 15, 30, 60];
export const DEFAULT_LOCK_DELAY = 5;

export function lockDelayMinutes() {
  const value = Number(localStorage.getItem(DELAY));
  return LOCK_DELAYS.includes(value) ? value : DEFAULT_LOCK_DELAY;
}

export function setLockDelayMinutes(minutes: number) {
  localStorage.setItem(DELAY, String(LOCK_DELAYS.includes(minutes) ? minutes : DEFAULT_LOCK_DELAY));
}

export function markActive(now = Date.now()) {
  localStorage.setItem(LAST_ACTIVE, String(now));
}

export function isLocked() {
  return localStorage.getItem(LOCKED_KEY) === '1';
}

export function setLocked(locked: boolean) {
  if (locked) localStorage.setItem(LOCKED_KEY, '1');
  else localStorage.removeItem(LOCKED_KEY);
}

/** True when the app was left unused longer than the chosen delay. */
export function idleTooLong(now = Date.now()) {
  const last = Number(localStorage.getItem(LAST_ACTIVE)) || 0;
  return Boolean(last) && now - last > lockDelayMinutes() * 60_000;
}

/** A password sign-in opens the app unlocked. */
export function startUnlockedSession() {
  setLocked(false);
  markActive();
}

/** "Forgotten code": after the next password sign-in, the account chooses a new code. */
export function requestPinReset() {
  localStorage.setItem(RESET, '1');
}

export function pinResetRequested() {
  return localStorage.getItem(RESET) === '1';
}

export function clearPinReset() {
  localStorage.removeItem(RESET);
}
