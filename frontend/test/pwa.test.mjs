import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const workerSource = readFileSync(new URL('../pwa/service-worker.js', import.meta.url), 'utf8');
function worker() {
  const events = {}, stores = new Map(), requests = [];
  let networkError = false, skipped = 0, claimed = 0;
  const shown = [], opened = [], fetched = [];
  const cache = name => {
    if (!stores.has(name)) stores.set(name, new Map());
    const keyOf = key => typeof key === 'string' ? key : new URL(key.url, 'https://school.test').pathname;
    return {
      add: async request => { requests.push(request); stores.get(name).set(keyOf(request), new Response(keyOf(request) === '/offline.html' ? 'Public offline notice' : keyOf(request) === '/index.html' ? 'App shell' : 'File ' + keyOf(request))); },
      put: async (request, response) => { stores.get(name).set(keyOf(request), response); },
      match: async key => { const found = stores.get(name).get(keyOf(key)); return found ? found.clone() : undefined; },
    };
  };
  vm.runInNewContext(workerSource.replace('__BUILD_VERSION__', 'test-version').replace('__PRECACHE__', JSON.stringify(['/assets/index-abc.js', '/assets/index-abc.css'])), {
    self: { location: { origin: 'https://school.test' }, addEventListener: (name, fn) => events[name] = fn, skipWaiting: () => skipped++, clients: { claim: async () => claimed++, matchAll: async () => [], openWindow: async url => { opened.push(url); } }, registration: { showNotification: async (title, options) => { shown.push({ title, ...options }); } } },
    caches: { open: async name => cache(name), keys: async () => [...stores.keys()], delete: async name => stores.delete(name) },
    Request: class { constructor(url, options) { this.url = url; Object.assign(this, options); } },
    URL, Response, setTimeout, clearTimeout, fetch: async request => { fetched.push(typeof request === 'string' ? request : request.url); if (networkError) throw Error('Offline'); return new Response('Network-only page'); },
  });
  return { events, stores, requests, shown, opened, fetched, fail: () => networkError = true, counts: () => ({ skipped, claimed }) };
}
const navigate = url => ({ url, mode: 'navigate', method: 'GET' });
const wait = (w, name) => { let promise; w.events[name]({ waitUntil: value => promise = value }); return promise; };
const kept = w => [...w.stores.values()].flatMap(x => [...x.keys()]).sort();
test('the application files are precached without credentials, never school data', async () => {
  const w = worker(); await wait(w, 'install');
  assert.deepEqual(kept(w), ['/assets/index-abc.css', '/assets/index-abc.js', '/index.html', '/offline.html']);
  assert.ok(w.requests.every(request => request.credentials === 'omit'));
  assert.equal(w.counts().skipped, 0, 'No forced activation during a payment form');
});
test('pages come from the network; without it the kept application opens', async () => {
  const w = worker(); await wait(w, 'install');
  let response; w.events.fetch({ request: navigate('https://school.test/students?private=1'), respondWith: value => response = value });
  assert.equal(await (await response).text(), 'Network-only page');
  w.fail(); w.events.fetch({ request: navigate('https://school.test/students'), respondWith: value => response = value });
  assert.equal(await (await response).text(), 'App shell');
  assert.ok(!kept(w).some(key => key.includes('students')), 'a page is never stored');
});
test('when the application could not be kept, a failed navigation shows the public notice', async () => {
  const w = worker(); await wait(w, 'install'); for (const store of w.stores.values()) store.delete('/index.html'); w.fail();
  let response; w.events.fetch({ request: navigate('https://school.test/students'), respondWith: value => response = value });
  assert.equal(await (await response).text(), 'Public offline notice');
});
test('code and icons are served from the device once kept', async () => {
  const w = worker(); await wait(w, 'install'); w.fail();
  let response; w.events.fetch({ request: { url: 'https://school.test/assets/index-abc.js', mode: 'no-cors', method: 'GET' }, respondWith: value => response = value });
  assert.equal(await (await response).text(), 'File /assets/index-abc.js');
});
test('API, downloads, authentication, external requests and writes are never intercepted', () => {
  const w = worker();
  for (const request of [navigate('https://school.test/api'), navigate('https://school.test/api/students'), navigate('https://school.test/api/documents/file'), navigate('https://school.test/auth/login'), navigate('https://auth.school.test/realms/school'), { ...navigate('https://school.test/api/finances/payments'), method: 'POST' }, { url: 'https://school.test/api/students', mode: 'cors', method: 'GET' }, { url: 'https://cdn.test/assets/app.js', mode: 'cors', method: 'GET' }, { url: 'https://school.test/sw.js', mode: 'same-origin', method: 'GET' }]) {
    w.events.fetch({ request, respondWith: () => assert.fail('Must stay on the network: ' + request.url) });
  }
  assert.equal(w.stores.size, 0);
});
test('updates clean only app-owned caches and activate only when explicitly requested', async () => {
  const w = worker(); w.stores.set('assakina-offline-old', new Map()); w.stores.set('other-app', new Map()); await wait(w, 'install'); await wait(w, 'activate');
  assert.equal(w.stores.has('assakina-offline-old'), false); assert.equal(w.stores.has('other-app'), true);
  w.events.message({ data: { type: 'UNRELATED' } }); assert.equal(w.counts().skipped, 0);
  w.events.message({ data: { type: 'SKIP_WAITING' } }); assert.equal(w.counts().skipped, 1); assert.equal(w.counts().claimed, 1);
});
test('manifest contains a stable identity and real correctly-sized icons', () => {
  const manifest = JSON.parse(readFileSync(new URL('../public/manifest.webmanifest', import.meta.url)));
  assert.equal(manifest.id, '/'); assert.equal(manifest.scope, '/'); assert.equal(manifest.display, 'standalone');
  for (const icon of manifest.icons) {
    const data = readFileSync(new URL('../public' + icon.src, import.meta.url));
    assert.equal(data.subarray(1, 4).toString(), 'PNG'); assert.equal(`${data.readUInt32BE(16)}x${data.readUInt32BE(20)}`, icon.sizes);
  }
  assert.ok(manifest.icons.some(icon => icon.purpose === 'maskable'));
});
test('phone notifications show the school message and only open pages of the application', async () => {
  const w = worker();
  const push = data => { let promise; w.events.push({ data: { json: () => data }, waitUntil: value => promise = value }); return promise; };
  await push({ title: 'Paiement reçu : 15 000 F', body: 'Bineta Sow — Mensualité', link: '/finances', tag: 'finances' });
  await push({ title: 'Lien externe', body: '', link: '//evil.test/x' });
  await push({ title: 'Lien absolu', body: '', link: 'https://evil.test/x' });
  assert.equal(w.shown[0].title, 'Paiement reçu : 15 000 F'); assert.equal(w.shown[0].data.link, '/finances');
  assert.deepEqual(w.shown.slice(1).map(n => n.data.link), ['/', '/']);
  let opening; w.events.notificationclick({ notification: { close: () => undefined, data: { link: '/finances' } }, waitUntil: value => opening = value }); await opening;
  assert.deepEqual(w.opened, ['/finances']);
  assert.equal(w.stores.size, 0, 'nothing is stored');
});
