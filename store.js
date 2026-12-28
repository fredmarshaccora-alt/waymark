// Everything kept on the phone: routes and tracks (IndexedDB) and map tiles (Cache Storage).
import { tilesAlong } from './geo.js';

// ---- Routes, tracks and the recording in progress ------------------------

let opening = null;
function db() {
  opening ||= new Promise((ok, no) => {
    const r = indexedDB.open('waymark', 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('routes', { keyPath: 'id' });
      r.result.createObjectStore('state');
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
  return opening;
}
async function run(store, mode, fn) {
  const t = (await db()).transaction(store, mode);
  const req = fn(t.objectStore(store));
  return new Promise((ok, no) => {
    t.oncomplete = () => ok(req.result);
    t.onerror = () => no(t.error);
    t.onabort = () => no(t.error);
  });
}
export const listRoutes = async () => (await run('routes', 'readonly', s => s.getAll())).sort((a, b) => b.made - a.made);
export const putRoute = r => run('routes', 'readwrite', s => s.put(r));
export const dropRoute = id => run('routes', 'readwrite', s => s.delete(id));
export const getState = k => run('state', 'readonly', s => s.get(k));
export const setState = (k, v) => run('state', 'readwrite', s => s.put(v, k));

// ---- Map tiles -----------------------------------------------------------
// Tiles are kept under plain names ("map/14/8199/5410") so a saved area still
// works after the map provider issues a new weekly version with new addresses.

const SAVED = 'tiles-saved';
const SEEN = 'tiles-seen';
const SEEN_MAX = 1500;
const DEM = 'https://tiles.mapterhorn.com/{k}.webp';
const TILEJSON = 'https://tiles.openfreemap.org/planet';

let mapUrl = null;
async function mapTileUrl(key) {
  if (!mapUrl) {
    mapUrl = fetch(TILEJSON)
      .then(r => { if (!r.ok) throw new Error(`Map server said ${r.status}`); return r.json(); })
      .then(j => j.tiles[0]);
    mapUrl.catch(() => { mapUrl = null; });
  }
  return (await mapUrl).replace('{z}/{x}/{y}', key);
}
const nameOf = (kind, key) => `/tile/${kind}/${key}`;

let writes = 0;
async function remember(name, res) {
  const c = await caches.open(SEEN);
  await c.put(name, res);
  if (++writes % 100 === 0) {
    const keys = await c.keys();
    await Promise.all(keys.slice(0, Math.max(0, keys.length - SEEN_MAX)).map(k => c.delete(k)));
  }
}

// kind is 'map' (roads, paths, woods, names) or 'dem' (heights).
export async function tile(kind, key, signal) {
  const name = nameOf(kind, key);
  const have = await caches.match(name);
  if (have) return have;
  const url = kind === 'dem' ? DEM.replace('{k}', key) : await mapTileUrl(key);
  const res = await fetch(url, { signal });
  if (!res.ok) {
    const e = new Error(`${res.status} for ${name}`);
    e.status = res.status;
    throw e;
  }
  remember(name, res.clone()).catch(e => console.warn('Could not keep a map tile', e));
  return res;
}

const ZOOMS = [...Array(15).keys()];
export const tilesForRoute = pts => tilesAlong(pts, 1000, ZOOMS);

// The map provider allows offline downloads of up to 3,000 tiles and 50 MB
// each, four at a time, every one started by the person. Past that this stops
// and says how many are left, so the next tap carries on.
const MAX_TILES = 2900;
const MAX_BYTES = 47e6;

export async function saveTiles(keys, onProgress) {
  const cache = await caches.open(SAVED);
  const have = new Set((await cache.keys()).map(r => new URL(r.url).pathname));
  const jobs = keys.flatMap(k => ['map', 'dem'].map(kind => ({ kind, k, name: nameOf(kind, k) })))
    .filter(j => !have.has(j.name));
  const total = jobs.length;
  let done = 0;
  let mapTiles = 0;
  let mapBytes = 0;
  let failed = 0;
  let next = 0;
  async function worker() {
    while (next < jobs.length && mapTiles < MAX_TILES && mapBytes < MAX_BYTES) {
      const j = jobs[next++];
      try {
        const res = await tile(j.kind, j.k);
        const body = await res.blob();
        if (j.kind === 'map') { mapTiles++; mapBytes += body.size; }
        await cache.put(j.name, new Response(body, { headers: { 'Content-Type': body.type } }));
      } catch (e) {
        // Where there is no height data (open sea) the server answers 404. That is not a gap.
        if (e.status !== 404) failed++;
      }
      onProgress(++done / total);
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()]);
  navigator.storage?.persist?.();
  return { left: total - done + failed, failed };
}

// Saved tiles that no other saved route needs.
export async function dropTiles(keys, keepLists) {
  const keep = new Set(keepLists.flat());
  const cache = await caches.open(SAVED);
  await Promise.all(keys.filter(k => !keep.has(k)).flatMap(k => ['map', 'dem'].map(kind => cache.delete(nameOf(kind, k)))));
}
