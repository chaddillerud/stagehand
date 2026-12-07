/* Stagehand: app shell only. Never cache API responses or recordings. */
const CACHE = 'stagehand-shell-v2.0.22';
const SHELL = '/index.html';
const isStatic = (path) => /^\/static\/[a-zA-Z0-9._/-]+$/.test(path);
async function verified(url, type) {
  const response = await fetch(url, { credentials: 'same-origin', cache: 'reload' });
  if (!response.ok || response.redirected || !response.headers.get('content-type')?.includes(type)) {
    throw new Error('Cannot cache application shell: ' + url);
  }
  return response;
}
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const manifest = await (await verified('/asset-manifest.json', 'json')).json();
    const entries = [...new Set(manifest.entrypoints || [])].map(p => '/' + p.replace(/^\//, ''));
    if (!entries.some(p => p.endsWith('.js')) || entries.some(p => !isStatic(p))) throw new Error('Invalid build manifest');
    const cache = await caches.open(CACHE);
    await Promise.all(entries.map(async p => cache.put(p, await verified(p, p.endsWith('.css') ? 'css' : 'javascript'))));
    await cache.put(SHELL, await verified(SHELL, 'text/html'));
    // Do not interrupt an already-open performance with a forced update.
  })());
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    await Promise.all((await caches.keys()).filter(k => k.startsWith('stagehand-shell-') && k !== CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', event => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname === '/api' || url.pathname === '/healthz') return;
  if (req.mode === 'navigate') {
    // The offline player and the teleprompter open from the cached app when the network is unreachable
    // (the teleprompter then offers the set's saved copy). Other pages need the server anyway.
    const offlineCapable = url.pathname === '/offline' || url.pathname.startsWith('/offline/') || url.pathname.startsWith('/prompter/');
    if (!offlineCapable) return;
    event.respondWith(fetch(req).catch(async () => (await (await caches.open(CACHE)).match(SHELL)) || Response.error()));
  } else if (isStatic(url.pathname)) {
    event.respondWith((async () => (await (await caches.open(CACHE)).match(url.pathname)) || fetch(req))());
  }
});
