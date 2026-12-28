// Keeps the app itself on the phone so it opens with no signal. Map tiles are
// looked after by store.js. The next two lines are written by tools/stamp.py.
const VERSION = '4aa5a08c118e';
const FILES = ["./", "app.css", "app.js", "fonts/Noto Sans Bold/0-255.pbf", "fonts/Noto Sans Bold/256-511.pbf", "fonts/Noto Sans Bold/7680-7935.pbf", "fonts/Noto Sans Bold/8192-8447.pbf", "fonts/Noto Sans Italic/0-255.pbf", "fonts/Noto Sans Italic/256-511.pbf", "fonts/Noto Sans Italic/7680-7935.pbf", "fonts/Noto Sans Italic/8192-8447.pbf", "fonts/Noto Sans Regular/0-255.pbf", "fonts/Noto Sans Regular/256-511.pbf", "fonts/Noto Sans Regular/7680-7935.pbf", "fonts/Noto Sans Regular/8192-8447.pbf", "geo.js", "icons/180.png", "icons/192.png", "icons/512.png", "index.html", "layers.js", "manifest.webmanifest", "routes/duxford-village-walk.gpx", "sprite/ofm.json", "sprite/ofm.png", "sprite/ofm@2x.json", "sprite/ofm@2x.png", "store.js", "style.js", "vendor/maplibre-contour.js", "vendor/maplibre-gl.css", "vendor/maplibre-gl.js", "ways.json"];

const SHELL = `waymark-shell-${VERSION}`;
self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(SHELL);
    await c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('waymark-shell-') && k !== SHELL) await caches.delete(k);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith((async () => {
    const c = await caches.open(SHELL);
    return (await c.match(e.request, { ignoreSearch: true })) || fetch(e.request);
  })());
});
