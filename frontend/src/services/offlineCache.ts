import axios, { type AxiosAdapter, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';

/**
 * Last answers of the server, kept on this device for the signed-in account:
 * - with a slow network, a screen shows what it showed last time, then refreshes by itself;
 * - without Internet, screens already opened stay readable.
 * Only reads (GET) are kept; nothing is ever sent from here. Signing out erases everything.
 */

const DB = 'assakina-cache';
const STORE = 'responses';
// Answer from the device when the server is slower than this (a copy must exist).
export const SLOW_NETWORK_MS = 2500;
// Never kept: sign-in, live counters, files and receipts, exports.
const NEVER = /^\/?(auth|changes|receipts|push|notifications\/push)(\/|$)|\/(export|photo|documents?|download|file|pdf)(\/|$|\?)/;
const MAX_BYTES = 2_000_000;

type Saved = { key: string; data: unknown; savedAt: number };

let opening: Promise<IDBDatabase | null> | null = null;
function database(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (!opening) {
    opening = new Promise(resolve => {
      const request = indexedDB.open(DB, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'key' });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    });
  }
  return opening;
}

async function read(key: string): Promise<Saved | null> {
  const db = await database();
  if (!db) return null;
  return new Promise(resolve => {
    try {
      const request = db.transaction(STORE, 'readonly').objectStore(STORE).get(key);
      request.onsuccess = () => resolve((request.result as Saved) || null);
      request.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
}

async function write(entry: Saved) {
  const db = await database();
  if (!db) return;
  try { db.transaction(STORE, 'readwrite').objectStore(STORE).put(entry); } catch { /* storage full or private mode */ }
}

/** Erases every kept answer (sign-out, another account). */
export async function clearOfflineCache() {
  const db = await database();
  if (!db) return;
  try { db.transaction(STORE, 'readwrite').objectStore(STORE).clear(); } catch { /* nothing to erase */ }
}

const account = () => {
  try { const user = JSON.parse(localStorage.getItem('user') || 'null'); return user?.userId || user?.id || user?.username || ''; } catch { return ''; }
};

function keyOf(config: InternalAxiosRequestConfig) {
  const who = account();
  if (!who) return null;
  if ((config.method || 'get').toLowerCase() !== 'get') return null;
  if (config.responseType && config.responseType !== 'json') return null;
  const url = config.url || '';
  if (NEVER.test(url)) return null;
  const params = config.params ? JSON.stringify(Object.keys(config.params).sort().filter(name => config.params[name] !== undefined).map(name => [name, config.params[name]])) : '';
  return `${who}|${url}|${params}`;
}

/** When the last answer shown came from the device, and since when. */
let fromDevice: number | null = null;
export const servedFromDeviceSince = () => fromDevice;
const announce = (savedAt: number | null) => {
  if (fromDevice === savedAt) return;
  fromDevice = savedAt;
  window.dispatchEvent(new CustomEvent('offline-cache', { detail: savedAt }));
};

let refreshTimer: number | undefined;
/** Fresh answers arrived after a copy was shown: screens reload once. */
const freshArrived = () => {
  window.clearTimeout(refreshTimer);
  refreshTimer = window.setTimeout(() => window.dispatchEvent(new Event('offline-cache-refreshed')), 400);
};

const copyOf = (saved: Saved, config: InternalAxiosRequestConfig): AxiosResponse => ({
  data: structuredClone(saved.data), status: 200, statusText: 'OK', headers: { 'x-from-device': String(saved.savedAt) }, config, request: null,
});

const keep = (key: string, data: unknown) => {
  try {
    const size = JSON.stringify(data)?.length || 0;
    if (size > MAX_BYTES) return;
  } catch { return; }
  void write({ key, data, savedAt: Date.now() });
};

const isNetworkFailure = (error: any) => !error?.response && error?.code !== 'ERR_CANCELED';

/** Wraps axios' own adapter: network first, the device's copy when the network is absent or too slow. */
export function withOfflineCache(base: AxiosAdapter): AxiosAdapter {
  return async config => {
    const key = keyOf(config);
    if (!key) return base(config);
    const saved = await read(key);
    const network = base(config).then(response => {
      if (response.status >= 200 && response.status < 300) keep(key, response.data);
      return response;
    });
    if (!saved) {
      const response = await network;
      announce(null);
      return response;
    }
    if (navigator.onLine === false) {
      network.then(freshArrived, () => undefined);
      announce(saved.savedAt);
      return copyOf(saved, config);
    }
    let slow: number | undefined;
    const late = new Promise<'late'>(resolve => { slow = window.setTimeout(() => resolve('late'), SLOW_NETWORK_MS); });
    try {
      const first = await Promise.race([network, late]);
      if (first === 'late') {
        network.then(() => { announce(null); freshArrived(); }, () => undefined);
        announce(saved.savedAt);
        return copyOf(saved, config);
      }
      announce(null);
      return first;
    } catch (error) {
      if (isNetworkFailure(error)) { announce(saved.savedAt); return copyOf(saved, config); }
      throw error;
    } finally { window.clearTimeout(slow); }
  };
}

export const defaultAdapter = () => axios.getAdapter(axios.defaults.adapter);
