// Extra layers to switch on over the map: rights of way, buried archaeology and bare ground,
// and any drawn maps, such as a garden's visitor map, opened from a file.
import { esc } from './geo.js';
import { kept } from './store.js';

const HOST = 'https://environment.data.gov.uk/spatialdata/lidar-composite-digital-terrain-model-dtm-1m/wms';
const TRACED = 'https://services-eu1.arcgis.com/ZOdPfBS3aqqDYPUQ/arcgis/rest/services/HE_AIM_data/FeatureServer/0/query';
const OGL = '<a href="https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/">Open Government Licence</a>';
const SQUARE = 13; // archaeology comes in map squares of this zoom, about 3 km across, and shows from here in
const AGAIN = 15000; // ms before asking again for what did not arrive
const empty = { type: 'FeatureCollection', features: [] };

const LAYERS = {
  ways: { name: 'Rights of way', parts: ['way-edge', 'way', 'way-name'] },
  digs: { name: 'Buried archaeology', parts: ['dig-fill', 'dig-line'] },
  ground: { name: 'Bare ground', parts: ['ground'] },
};
const on = new Set(JSON.parse(localStorage.getItem('waymark-layers') || '[]').filter(id => LAYERS[id] || id.startsWith('drawn-')));
const missing = { ways: new Set(), digs: new Set(), ground: new Set() }; // asked for and did not come
const told = new Set(); // layers whose trouble has been announced

let map = null;
let say = null;
let copied = ''; // the day the rights of way were copied from the council
let retry = 0;

// ---- Drawing -------------------------------------------------------------
// Kinds differ by fill, outline and edge, and by the words on a tap, never by colour alone.
export function addLayers(onMap, toast) {
  map = onMap;
  say = toast;
  const by = (...stops) => ['interpolate', ['exponential', 1.5], ['zoom'], ...stops];
  const is = (...kinds) => ['match', ['get', 'LAYER'], kinds, true, false];
  const layer = (l, under) => map.addLayer({ ...l, layout: { visibility: 'none', ...l.layout } }, under);
  const round = { 'line-cap': 'round', 'line-join': 'round' };

  map.addSource('ground', {
    type: 'raster', tiles: ['wm-ground://{z}/{x}/{y}'], tileSize: 512, minzoom: 10, maxzoom: 15, bounds: [-6.5, 49.8, 2.1, 55.9],
    attribution: `© Environment Agency 2022, ${OGL}`,
  });
  layer({ id: 'ground', type: 'raster', source: 'ground', minzoom: 10, paint: { 'raster-contrast': 0.25, 'raster-brightness-min': 0.3, 'raster-fade-duration': 150 } }, 'water');

  map.addSource('digs', { type: 'geojson', data: empty, attribution: `© Historic England 2026, ${OGL}` });
  const ink = '#8a1c12';
  const solid = is('DITCH', 'STRUCTURE', 'SCARP_SLOPE_EDGE', 'RIDGE_AND_FURROW_ALIGNMENT');
  const site = is('EXTENT_OF_FEATURE', 'RIDGE_AND_FURROW_AREA');
  layer({ id: 'dig-fill', type: 'fill', source: 'digs', minzoom: SQUARE, paint: { 'fill-color': ink, 'fill-opacity': ['case', solid, 0.8, site, 0.16, 0.18] } }, 'house');
  layer({ id: 'dig-line', type: 'line', source: 'digs', minzoom: SQUARE, filter: ['!', site], paint: { 'line-color': ink, 'line-width': by(13, 0.5, 17, 1.6) } }, 'house');

  map.addSource('ways', { type: 'geojson', data: empty, attribution: `© Cambridgeshire County Council, contains Ordnance Survey data © Crown copyright, ${OGL}` });
  layer({ id: 'way-edge', type: 'line', source: 'ways', minzoom: 11, paint: { 'line-color': '#5e3300', 'line-width': by(11, 4, 14, 10, 17, 19), 'line-dasharray': [0.22, 0.4] } }, 'path-glow');
  layer({ id: 'way', type: 'line', source: 'ways', minzoom: 11, layout: round, paint: { 'line-color': '#ffb938', 'line-width': by(11, 2, 14, 6, 17, 13) } }, 'path-glow');
  layer({
    id: 'way-name', type: 'symbol', source: 'ways', minzoom: 14,
    layout: { 'symbol-placement': 'line', 'text-field': ['get', 'kind'], 'text-font': ['Noto Sans Bold'], 'text-size': 11.5, 'symbol-spacing': 260, 'text-offset': [0, 1.1] },
    paint: { 'text-color': '#5e3300', 'text-halo-color': '#fff', 'text-halo-width': 1.6 },
  }, 'road-name');

  map.on('moveend', loadDigs);
  map.on('idle', paint);
  for (const id of on) if (LAYERS[id]) show(id);
}

function show(id) {
  for (const p of LAYERS[id].parts) map.setLayoutProperty(p, 'visibility', on.has(id) ? 'visible' : 'none');
  if (id === 'digs') loadDigs();
  if (id === 'ways' && on.has(id)) loadWays();
}
export const isOn = id => on.has(id);
const keepOn = () => localStorage.setItem('waymark-layers', JSON.stringify([...on]));
export function flip(id) {
  if (!LAYERS[id]) return; // a drawn map that has just been replaced
  if (!on.delete(id)) on.add(id);
  keepOn();
  missing[id].clear();
  told.delete(id);
  if (map) show(id); // before the map is up, it is shown when the map arrives
  paint();
}

// ---- Drawn maps: pictures with their corners fixed to the ground ----------
// They lie over the plain map and under the route, the places and the walker. Call it once the map is up.
export function setDrawn(all) {
  for (const id of Object.keys(LAYERS)) {
    if (!id.startsWith('drawn-') || all.some(d => d.id === id)) continue;
    map.removeLayer(id);
    map.removeSource(id);
    delete LAYERS[id];
    on.delete(id);
    keepOn();
  }
  for (const { id, name, src, corners } of all) {
    if (LAYERS[id]) continue;
    LAYERS[id] = { name, parts: [id] };
    missing[id] = new Set();
    NOTES[id] = () => '';
    map.addSource(id, { type: 'image', url: src, coordinates: corners });
    map.addLayer({ id, type: 'raster', source: id, layout: { visibility: 'none' }, paint: { 'raster-fade-duration': 0 } }, 'near');
    show(id);
  }
  const open = document.querySelector('#card:not([hidden]) [data-layer]')?.parentElement;
  if (!open) return;
  for (const b of open.querySelectorAll('[data-layer]')) b.remove();
  open.insertAdjacentHTML('beforeend', switches());
}

// ---- What did not come ---------------------------------------------------
// A blank where a layer should be looks like "nothing here", so it says so, once, and tries again by itself.
function came(id, key) {
  missing[id].delete(key);
  if (!missing[id].size) told.delete(id);
  paint();
}
function missed(id, key, e) {
  if (!on.has(id)) return;
  console.warn(`${LAYERS[id].name} did not load`, e);
  missing[id].add(key);
  if (!told.has(id) && !document.querySelector('#card:not([hidden]) [data-layer]')) { // the open card already says so
    say(`${LAYERS[id].name} did not load. It will try again.`);
    told.add(id);
  }
  retry ||= setTimeout(again, AGAIN);
  paint();
}
function again() {
  retry = 0;
  const tiles = [...missing.ground].map(k => k.split('/').map(Number));
  for (const set of Object.values(missing)) set.clear();
  if (tiles.length && on.has('ground')) map.refreshTiles('ground', tiles.map(([z, x, y]) => ({ z, x, y })));
  if (on.has('ways')) loadWays();
  loadDigs();
}

// ---- Rights of way: a dated copy that comes with the app -----------------
async function loadWays() {
  if (copied) return;
  try {
    const res = await fetch('ways.json');
    if (!res.ok) throw new Error(res.status);
    const data = await res.json();
    map.getSource('ways').setData(data);
    copied = new Date(data.copied).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
    came('ways', 'all');
  } catch (e) { missed('ways', 'all', e); }
}

// ---- Bare ground: pictures from the Environment Agency's laser scan ------
const WORLD = 20037508.342789244;
async function askGround(key, signal) {
  const [z, x, y] = key.split('/').map(Number);
  const size = 2 * WORLD / 2 ** z;
  const box = [x * size - WORLD, WORLD - (y + 1) * size, (x + 1) * size - WORLD, WORLD - y * size];
  const res = await fetch(`${HOST}?${new URLSearchParams({
    service: 'WMS', version: '1.3.0', request: 'GetMap', layers: 'Lidar_Composite_Hillshade_DTM_1m', styles: '', crs: 'EPSG:3857',
    bbox: box.map(v => v.toFixed(3)).join(), width: 1024, height: 1024, format: 'image/jpeg', bgcolor: '0xfbf9f2',
  })}`, { signal });
  if (!res.ok || !res.headers.get('content-type')?.startsWith('image/')) throw new Error(`Ground server said ${res.status}`);
  return res;
}
export async function groundTile(key, signal) {
  try {
    const res = await kept(`/tile/ground/${key}`, () => askGround(key, signal));
    const data = await res.arrayBuffer();
    came('ground', key);
    // Outside the scan the server sends one flat colour, black in Wales. Real ground is never under 10 KB.
    return data.byteLength < 10000 ? new ArrayBuffer(0) : data; // the map draws nothing for an empty picture
  } catch (e) {
    if (!signal.aborted) missed('ground', key, e);
    throw e;
  }
}

// ---- Buried archaeology: shapes traced from air photos and laser scans ---
const squares = new Map(); // square -> its shapes, or null while they are coming

function wanted() {
  if (!on.has('digs') || map.getZoom() < SQUARE) return [];
  const n = 2 ** SQUARE;
  const across = lon => Math.floor((lon + 180) / 360 * n);
  const down = lat => Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * n);
  const b = map.getBounds();
  const keys = [];
  for (let x = across(b.getWest()); x <= across(b.getEast()); x++) {
    for (let y = down(b.getNorth()); y <= down(b.getSouth()); y++) keys.push(`${SQUARE}/${x}/${y}`);
  }
  return keys;
}
function loadDigs() {
  const keys = wanted();
  for (const k of squares.keys()) if (!keys.includes(k)) squares.delete(k);
  for (const k of missing.digs) if (!keys.includes(k)) missing.digs.delete(k);
  for (const k of keys) if (!squares.has(k) && !missing.digs.has(k)) loadSquare(k);
  drawDigs();
}
async function loadSquare(key) {
  squares.set(key, null);
  try {
    const { features } = await (await kept(`/tile/digs/${key}`, () => askDigs(key))).json();
    if (!squares.has(key)) return; // moved on, or switched off
    squares.set(key, features);
    came('digs', key);
    drawDigs();
  } catch (e) {
    if (squares.delete(key)) missed('digs', key, e);
  }
}
async function askDigs(key) {
  const [z, x, y] = key.split('/').map(Number);
  const lon = v => v / 2 ** z * 360 - 180;
  const lat = v => Math.atan(Math.sinh(Math.PI * (1 - 2 * v / 2 ** z))) * 180 / Math.PI;
  const ask = new URLSearchParams({
    geometry: [lon(x), lat(y + 1), lon(x + 1), lat(y)].map(v => v.toFixed(6)).join(), geometryType: 'esriGeometryEnvelope', spatialRel: 'esriSpatialRelIntersects',
    inSR: 4326, outSR: 4326, where: '1=1', outFields: 'OBJECTID,LAYER,PERIOD,MONUMENT_TYPE,EVIDENCE_1,her_link_1,HE_URL1',
    orderByFields: 'OBJECTID', geometryPrecision: 5, maxAllowableOffset: 0.00001, f: 'geojson',
  });
  const features = [];
  for (let more = true; more;) { // the server sends 2,000 shapes at a time
    ask.set('resultOffset', features.length);
    const res = await fetch(`${TRACED}?${ask}`);
    const part = res.ok ? await res.json() : {};
    if (!part.features) throw new Error(`Archaeology server said ${part.error?.message || res.status}`);
    features.push(...part.features);
    more = !!part.properties?.exceededTransferLimit && part.features.length > 0;
  }
  return new Response(JSON.stringify({ features }), { headers: { 'Content-Type': 'application/json' } });
}
// A shape that crosses two squares comes with both, so each is drawn once.
function drawDigs() {
  const shapes = new Map([...squares.values()].flatMap(s => s || []).map(f => [f.properties.OBJECTID, f]));
  map.getSource('digs').setData({ type: 'FeatureCollection', features: [...shapes.values()] });
}

// ---- The switches --------------------------------------------------------
const NOTES = {
  ways: () => `Cambridgeshire${copied && `, copied ${copied}`}`,
  digs: () => {
    if (!on.has('digs')) return '';
    if (map && map.getZoom() < SQUARE) return 'Zoom in to see it';
    const all = map && wanted().every(k => squares.get(k));
    if (all && !map.queryRenderedFeatures({ layers: ['dig-fill'] }).length) return 'Nothing traced here, or not surveyed';
    return '';
  },
  ground: () => 'England',
};
const note = id => (on.has(id) && missing[id].size ? 'Some of it did not load. Trying again.' : NOTES[id]());
export const switches = () => Object.entries(LAYERS).map(([id, { name }]) => `<button class="switch" role="switch" aria-checked="${on.has(id)}" data-layer="${id}">
  <span class="grow"><b>${esc(name)}</b><span class="facts">${note(id)}</span></span><i></i></button>`).join('');
function paint() {
  for (const b of document.querySelectorAll('[data-layer]')) {
    b.setAttribute('aria-checked', on.has(b.dataset.layer));
    const words = b.querySelector('.facts');
    const now = note(b.dataset.layer);
    if (words.textContent !== now) words.textContent = now;
  }
}

// ---- What a tap has hit --------------------------------------------------
const WAY = { Footpath: 'Public footpath', Bridleway: 'Public bridleway', Byway: 'Public byway' };
const SHAPE = {
  DITCH: 'ditch', BANK: 'bank', STRUCTURE: 'structure', SCARP_SLOPE_EDGE: 'edge of a slope', EXTENT_OF_FEATURE: 'whole site',
  RIDGE_AND_FURROW_AREA: 'ridge and furrow', RIDGE_AND_FURROW_ALIGNMENT: 'ridge and furrow',
};
const SEEN_AS = { cropmark: 'seen as a cropmark', soilmark: 'seen as a soilmark', earthwork: 'seen as an earthwork', 'levelled earthwork': 'an earthwork, since levelled' };
const NAMES = /\b(iron age|bronze age|stone age|roman|neolithic|mesolithic|palaeolithic|(first|second) world war|tudor|stuart|georgian|victorian|edwardian)\b/g;
const first = s => s.charAt(0).toUpperCase() + s.slice(1);
// "IRON AGE\ROMAN" is how the record lists more than one.
const list = s => (s || '').toLowerCase().split(/[\\/]/).map(v => v.trim()).filter(v => v && !/^(uncertain|unknown|none given)$/.test(v));

function dig(p) {
  const what = first(list(p.MONUMENT_TYPE).join(', ')) || 'Not identified';
  const when = first(list(p.PERIOD).join(', ').replace('world war ii', 'second world war').replace(NAMES, s => s.split(' ').map(first).join(' '))) || 'Date not known';
  const shape = SHAPE[p.LAYER] || '';
  const seen = list(p.EVIDENCE_1);
  const link = [p.her_link_1, p.HE_URL1].find(u => u?.startsWith('https://www.heritagegateway.org.uk/'));
  return {
    title: what, link,
    facts: [when, what.toLowerCase().includes(shape) ? '' : shape, seen.length === 1 && SEEN_AS[seen[0]] || seen.join(', ')].filter(Boolean),
  };
}
// The path and the buried thing under a point on the screen: [{ title, facts, link }].
export function under({ x, y }) {
  const find = (layers, r) => map?.getLayer(layers[0]) && map.queryRenderedFeatures([[x - r, y - r], [x + r, y + r]], { layers })[0]?.properties;
  const way = on.has('ways') && find(['way'], 10);
  const old = on.has('digs') && (find(['dig-line'], 1) || find(['dig-fill'], 1) || find(['dig-line'], 10));
  return [
    way && { title: [WAY[way.kind] || first(way.kind.toLowerCase()), way.no].filter(Boolean).join(' ') + (way.parish && `, ${way.parish}`), facts: [] },
    old && dig(old),
  ].filter(Boolean);
}
