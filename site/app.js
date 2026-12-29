import * as geo from './geo.js';
import * as layers from './layers.js';
import * as store from './store.js';
import { outdoorStyle } from './style.js';

const $ = id => document.getElementById(id);
const { maplibregl, mlcontour } = window;
const { km, clock } = geo;

// ---- Settings that decide when the app speaks up -------------------------
const OFF_ROUTE = 40; // metres from the line before it says so
const BACK_ON = 25; // metres from the line to count as back on it
const ARRIVE = 25; // metres from a stop to open it

// ---- State ---------------------------------------------------------------
let items = []; // routes, tracks and saved areas
let route = null; // the item on show, with .line for its measurements
let going = null; // the walk in progress
let pos = null; // latest position
let follow = 'off'; // off | north | heading
let heading = null; // compass, degrees from north
let watch = null;
let saving = null; // { id, part, stop } while a map is being saved

const icon = (d, extra = '') => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true" ${extra}>${d}</svg>`;
const ICON = {
  close: icon('<path d="M6 6l12 12M18 6L6 18"/>'),
  aim: icon('<circle cx="12" cy="12" r="7"/><path d="M12 1v4M12 19v4M1 12h4M19 12h4"/>'),
  north: icon('<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.5" fill="currentColor"/><path d="M12 1v4M12 19v4M1 12h4M19 12h4"/>'),
  heading: icon('<path d="M12 3l7 17-7-4-7 4z" fill="currentColor"/>'),
  layers: icon('<path d="M12 3l9 5-9 5-9-5zM3 12.5l9 5 9-5M3 17l9 5 9-5"/>'),
  warn: icon('<path d="M12 4L2.5 20h19zM12 10v5M12 17.6v.1"/>'),
};
const safe = s => String(s ?? '').replace(/[<>&"]/g, c => `&#${c.charCodeAt(0)};`);
const time = t => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

let toastTimer = 0;
function toast(msg, ms = 6000) {
  $('toast').textContent = msg;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, ms);
}
addEventListener('pointerdown', () => { $('toast').hidden = true; });
const failed = what => e => { console.error(what, e); toast(`${what} ${e.message || ''}`.trim()); };

// ---- Map -----------------------------------------------------------------
const dem = new mlcontour.DemSource({ url: 'dem/{z}/{x}/{y}', encoding: 'terrarium', maxzoom: 14, worker: false, cacheSize: 60, timeoutMs: 60000 });
dem.manager.getTile = async (url, ctl) => ({ data: await (await store.tile('dem', url.slice(4), ctl.signal)).blob() });
maplibregl.addProtocol('wm-dem', async (p, ctl) => {
  const [z, x, y] = p.url.slice(9).split('/').map(Number);
  return { data: await (await dem.manager.fetchTile(z, x, y, ctl)).data.arrayBuffer() };
});
maplibregl.addProtocol('wm-map', async (p, ctl) => ({ data: await (await store.tile('map', p.url.slice(9), ctl.signal)).arrayBuffer() }));
maplibregl.addProtocol('wm-ground', async (p, ctl) => ({ data: await layers.groundTile(p.url.slice(12), ctl.signal) }));
maplibregl.addProtocol(dem.contourProtocolId, dem.contourProtocolV4);

const contourUrl = dem.contourProtocolUrl({
  thresholds: { 11: [20, 100], 12: [10, 50], 14: [5, 25] }, elevationKey: 'ele', levelKey: 'level', contourLayer: 'contours', overzoom: 1,
});
const lastView = JSON.parse(localStorage.getItem('waymark-view') || 'null');
const map = new maplibregl.Map({
  container: 'map', style: outdoorStyle(contourUrl, new URL('./', location.href).href),
  center: lastView?.c || [0.1565, 52.0928], zoom: lastView?.z ?? 14, maxZoom: 19, maxPitch: 0,
  attributionControl: { compact: true }, fadeDuration: 100,
});
map.addControl(new maplibregl.ScaleControl({ maxWidth: 110 }), 'bottom-left');
map.on('moveend', () => {
  const c = map.getCenter();
  localStorage.setItem('waymark-view', JSON.stringify({ c: [c.lng, c.lat], z: map.getZoom() }));
});

setTimeout(() => document.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show'), 5000);

const empty = { type: 'FeatureCollection', features: [] };
const lineOf = pts => (pts.length < 2 ? empty : { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: pts.map(p => [p.lon, p.lat]) } });
const loaded = new Promise(ok => map.on('load', ok)).then(() => {
  layers.addLayers(map, toast);
  const arrow = document.createElement('canvas');
  arrow.width = arrow.height = 48;
  const c = arrow.getContext('2d');
  Object.assign(c, { strokeStyle: '#fff', fillStyle: '#5b1a8b', lineWidth: 8, lineJoin: 'round' });
  const head = new Path2D('M14 9L38 24L14 39L20 24Z');
  c.stroke(head);
  c.fill(head);
  map.addImage('wm-arrow', c.getImageData(0, 0, 48, 48), { pixelRatio: 2 });
  for (const id of ['done', 'route', 'track', 'stops', 'near']) map.addSource(id, { type: 'geojson', data: empty });
  const round = { 'line-cap': 'round', 'line-join': 'round' };
  const under = 'contour-height'; // names stay readable on top of the line
  map.addLayer({ id: 'near', type: 'fill', source: 'near', paint: { 'fill-color': '#0b57d0', 'fill-opacity': 0.12 } }, under);
  map.addLayer({ id: 'route-case', type: 'line', source: 'route', layout: round, paint: { 'line-color': '#fff', 'line-width': 9 } }, under);
  map.addLayer({ id: 'done', type: 'line', source: 'done', layout: round, paint: { 'line-color': '#fff', 'line-width': 9, 'line-opacity': 0.8 } }, under);
  map.addLayer({ id: 'done-line', type: 'line', source: 'done', layout: round, paint: { 'line-color': '#a58fb8', 'line-width': 3 } }, under);
  map.addLayer({ id: 'route', type: 'line', source: 'route', layout: round, paint: { 'line-color': '#5b1a8b', 'line-width': 5.5 } }, under);
  map.addLayer({ id: 'walked', type: 'line', source: 'track', layout: round, paint: { 'line-color': '#111', 'line-width': 4, 'line-dasharray': [0, 1.8] } }, under);
  map.addLayer({ id: 'arrows', type: 'symbol', source: 'route', layout: { 'symbol-placement': 'line', 'symbol-spacing': 110, 'icon-image': 'wm-arrow', 'icon-allow-overlap': true, 'icon-ignore-placement': true } });
  map.addLayer({
    id: 'stops', type: 'circle', source: 'stops',
    paint: { 'circle-radius': ['case', ['==', ['get', 'tag'], ''], 7, 12], 'circle-color': ['case', ['all', ['get', 'seen'], ['!=', ['get', 'tag'], '']], '#5b1a8b', '#fff'], 'circle-stroke-color': '#5b1a8b', 'circle-stroke-width': 2.5 },
  });
  map.addLayer({
    id: 'stop-tags', type: 'symbol', source: 'stops',
    layout: { 'text-field': ['get', 'tag'], 'text-font': ['Noto Sans Bold'], 'text-size': 13, 'text-allow-overlap': true, 'text-ignore-placement': true },
    paint: { 'text-color': ['case', ['get', 'seen'], '#fff', '#3c0f5e'] },
  });
});
const setData = (id, data) => loaded.then(() => map.getSource(id).setData(data));

function footSize() {
  const h = $('sheet').offsetHeight;
  document.documentElement.style.setProperty('--foot', `${h + 6}px`);
  return h;
}
const padding = () => ({ top: 70, bottom: footSize() + 40, left: 40, right: 40 });
function fit(box, ms = 600) {
  setFollow('off');
  map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 }); // left over from walking
  map.fitBounds([[box[0], box[1]], [box[2], box[3]]], { padding: padding(), maxZoom: 16, duration: ms, bearing: 0 });
}

// Height of the ground from the terrain tiles, or null without signal or saved map.
async function ground({ lon, lat }) {
  const z = 14;
  const fx = (lon + 180) / 360 * 2 ** z;
  const fy = (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * 2 ** z;
  try {
    const t = await dem.getDemTile(z, Math.floor(fx), Math.floor(fy));
    const px = Math.min(t.width - 1, Math.floor((fx % 1) * t.width));
    const py = Math.min(t.height - 1, Math.floor((fy % 1) * t.height));
    const h = t.data[py * t.width + px];
    return Number.isFinite(h) ? h : null;
  } catch (e) {
    console.info('No height here', e.message);
    return null;
  }
}

// ---- Position and compass ------------------------------------------------
const dot = document.createElement('div');
dot.className = 'dot nohead';
dot.innerHTML = '<s></s><i></i>';
const me = new maplibregl.Marker({ element: dot, rotationAlignment: 'map' });

let noFix = ''; // why there is no position just now
const lost = () => noFix || (pos ? '' : 'Looking for your position…');
function sayLost(why, ms) {
  noFix = why;
  if (going) redraw(); // the walking panel shows it
  else toast(why, ms);
}
function startWatch() {
  if (watch != null) return;
  noFix = '';
  if (!navigator.geolocation) { sayLost('This phone is not giving the app a location.', 6000); return; }
  watch = navigator.geolocation.watchPosition(onFix, onNoFix, { enableHighAccuracy: true, maximumAge: 2000, timeout: 30000 });
}
function onNoFix(e) {
  if (e.code === 1) {
    navigator.geolocation.clearWatch(watch);
    watch = null;
    setFollow('off');
    sayLost('Location is switched off for Waymark. Allow it in your phone’s settings, then try again.', 9000);
  } else if (!pos || Date.now() - pos.t > 30000) sayLost('Looking for your position…', 4000);
}
function onFix(g) {
  const c = g.coords;
  const first = !pos;
  noFix = '';
  pos = { lon: c.longitude, lat: c.latitude, acc: c.accuracy, course: c.speed > 0.7 && Number.isFinite(c.heading) ? c.heading : null, t: g.timestamp || Date.now() };
  me.setLngLat([pos.lon, pos.lat]);
  if (first) me.addTo(map);
  setData('near', ring(pos, pos.acc));
  aim();
  if (follow !== 'off') centre(first ? 800 : 500, first);
  if (going) step();
  else if (route && first) redraw();
}
function ring(p, r) {
  const k = 111320;
  const pts = [];
  for (let i = 0; i <= 48; i++) {
    const a = i / 24 * Math.PI;
    pts.push([p.lon + r * Math.sin(a) / (k * Math.cos(p.lat * Math.PI / 180)), p.lat + r * Math.cos(a) / k]);
  }
  return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [pts] } };
}
function aim() {
  const h = heading ?? pos?.course;
  dot.classList.toggle('nohead', h == null);
  if (h != null) me.setRotation(h);
}
// near: come in close first. After that the zoom is the walker's own.
function centre(ms, near = false) {
  if (!pos || follow === 'off' || !$('pocket').hidden) return;
  const h = heading ?? pos.course;
  map.easeTo({
    center: [pos.lon, pos.lat], duration: ms, ...(near && { zoom: Math.max(map.getZoom(), 15) }),
    bearing: follow === 'heading' && h != null ? h : 0, padding: { top: $('card').hidden ? 0 : $('card').offsetHeight + 12, bottom: footSize(), left: 0, right: 0 },
  });
}
let turned = 0;
function onCompass(e) {
  let h = null;
  if (e.webkitCompassHeading >= 0) h = e.webkitCompassHeading; // below nought means it does not know
  else if (e.absolute && e.alpha != null) h = 360 - e.alpha;
  if (h == null) return;
  heading = (h + (screen.orientation?.angle || 0)) % 360;
  if (Date.now() - turned < 120) return;
  turned = Date.now();
  aim();
  if (follow === 'heading') centre(150);
}
let compassOn = false;
async function startCompass() {
  if (compassOn || !window.DeviceOrientationEvent) return;
  compassOn = true;
  if (DeviceOrientationEvent.requestPermission) {
    const ok = await DeviceOrientationEvent.requestPermission().catch(() => 'denied');
    if (ok !== 'granted') { compassOn = false; return; }
  }
  // iPhones put the compass in the first event, Android phones in the second.
  addEventListener('deviceorientation', onCompass);
  addEventListener('deviceorientationabsolute', onCompass);
}
function setFollow(mode) {
  follow = mode;
  const b = $('me');
  b.dataset.mode = mode;
  b.innerHTML = { off: ICON.aim, north: ICON.north, heading: ICON.heading }[mode];
  b.setAttribute('aria-label', { off: 'Show where I am', north: 'Turn the map to face the way I am facing', heading: 'Put north at the top' }[mode]);
}
$('me').onclick = () => {
  startWatch();
  startCompass();
  const fresh = follow === 'off';
  setFollow(follow === 'north' ? 'heading' : 'north');
  centre(600, fresh);
};
map.on('dragstart', () => setFollow('off'));

// ---- Alerts --------------------------------------------------------------
let audio = null;
function primeSound() {
  audio ||= new (window.AudioContext || window.webkitAudioContext)();
  audio.resume();
  if (window.speechSynthesis) speechSynthesis.speak(new SpeechSynthesisUtterance(''));
}
function chime(notes) {
  if (!audio) return;
  notes.forEach((f, i) => {
    const o = audio.createOscillator();
    const g = audio.createGain();
    const t = audio.currentTime + i * 0.22;
    o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.4, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
    o.connect(g).connect(audio.destination);
    o.start(t);
    o.stop(t + 0.21);
  });
}
function alertUser(words, notes, buzz) {
  chime(notes);
  navigator.vibrate?.(buzz);
  if (window.speechSynthesis) {
    const u = new SpeechSynthesisUtterance(words);
    u.lang = 'en-GB';
    setTimeout(() => speechSynthesis.speak(u), notes.length * 220);
  }
}

let lock = null;
async function keepAwake() {
  if (!going || document.hidden || !navigator.wakeLock) return;
  try { lock = await navigator.wakeLock.request('screen'); } catch (e) { console.info('Screen may sleep', e.message); }
}

// ---- Walking -------------------------------------------------------------
function start() {
  primeSound();
  startWatch();
  startCompass();
  going = { id: route?.id ?? null, began: Date.now(), pts: [], dist: 0, moving: 0, s: null, off: null, joined: false, strayed: 0, away: false, seen: [], up: 0 };
  disarm();
  setFollow('north');
  closeCard();
  keepAwake();
  if (pos) step();
  render();
  centre(600, true);
  keep();
}
const keep = () => store.setState('going', going).catch(failed('Could not keep the recording.'));
let kept = 0;

function step() {
  record();
  if (route) progress();
  redraw();
  if (Date.now() - kept > 10000) { kept = Date.now(); keep(); }
}

function record() {
  if (pos.acc > 50) return;
  const p = { lon: pos.lon, lat: pos.lat, ele: null, t: pos.t };
  const last = going.pts.at(-1);
  if (last) {
    const d = geo.dist(last, p);
    if (d < Math.max(5, pos.acc / 3)) return;
    const dt = (p.t - last.t) / 1000;
    going.dist += d;
    if (dt > 0 && dt < 90) going.moving += dt;
  }
  going.pts.push(p);
  setData('track', lineOf(going.pts));
  const walk = going;
  ground(p).then(h => { p.ele = h; walk.up = geo.climb(walk.pts.map(q => q.ele)).up; });
}

function progress() {
  const { line } = route;
  const at = geo.locate(line, pos, going.s, geo.travel(going.pts, pos));
  going.off = at.off;
  going.to = { m: at.off, way: geo.compass(geo.bearing(pos, at.at)) };
  if (at.off < BACK_ON) going.joined = true;
  if (!going.joined) return;
  if (at.off <= OFF_ROUTE) {
    going.s = at.s;
    drawLine();
  }
  // Two fixes in a row, both further out than the GPS could be wrong by.
  going.strayed = at.off > Math.max(OFF_ROUTE, pos.acc * 1.5) ? going.strayed + 1 : 0;
  if (!going.away && going.strayed >= 2) {
    going.away = true;
    alertUser(`Off route. The path is ${Math.round(at.off / 10) * 10} metres ${going.to.way}.`, [660, 440, 660, 440], [300, 150, 300, 150, 300]);
  } else if (going.away && at.off < BACK_ON) {
    going.away = false;
    alertUser('Back on the route.', [440, 660], [150]);
  }
  if (cardStop != null && geo.dist(line.stops[cardStop], pos) > 100) closeCard();
  const here = line.stops.findIndex((w, i) => !going.seen.includes(i) && geo.dist(w, pos) < ARRIVE + Math.min(w.off, 30) && Math.abs(w.s - at.s) < 80);
  if (here >= 0) {
    going.seen.push(here);
    drawStops();
    showStop(here, true);
    cardStop = here;
    centre(500);
    alertUser(stopName(line.stops[here]).at(-1), [660, 880], [200]);
  }
}

async function finish() {
  const g = going;
  let track = null;
  if (g.pts.length > 1 && g.dist > 30) {
    const day = new Date(g.began).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
    track = { id: `t${g.began}`, kind: 'track', name: `${route ? route.name : 'Walk'}, ${day}`, made: g.began, moving: g.moving, pts: g.pts, wpts: [] };
    await store.putRoute(track); // before the recording is let go
  }
  going = null;
  lock?.release();
  lock = null;
  $('pocket').hidden = true;
  await store.setState('going', null);
  setData('track', empty);
  if (track) {
    await refresh();
    show(track.id);
  } else {
    show(route?.id);
    toast('Too short to keep, so nothing was saved.');
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if (going) keep(); return; }
  keepAwake();
  if (going) startWatch(); // back from the settings, perhaps
});
addEventListener('pagehide', () => { if (going) keep(); });

// ---- Routes --------------------------------------------------------------
async function refresh() { items = await store.listRoutes(); }

function show(id, move = true) {
  more = false;
  disarm();
  closeCard();
  $('toast').hidden = true;
  const item = items.find(i => i.id === id);
  if (!item) { route = null; draw(); render(); return; }
  route = { ...item, line: geo.measure(item) };
  draw();
  render();
  if (move) fit(route.line.box);
  fillHeights(route).catch(failed('Could not keep the heights.'));
}
// Heights for a route that came without them, fetched while you carry on. Moving
// to another route stops it; the next look at this one picks up where it left off.
async function fillHeights(shown) {
  const gaps = shown.pts.filter(p => p.ele == null);
  if (!gaps.length) return;
  for (const p of gaps) {
    p.ele = await ground(p);
    if (route !== shown) return;
  }
  route.line = geo.measure(route);
  redraw();
  if (gaps.some(p => p.ele == null)) return;
  await store.amendRoute(shown.id, { pts: shown.pts });
  await refresh();
}
function draw() {
  drawLine();
  drawStops();
}
// The part already walked is drawn faintly, the part to come boldly.
function drawLine() {
  const line = route?.line;
  const s = line ? going?.s : null;
  if (s == null) {
    setData('done', empty);
    setData('route', lineOf(line ? line.pts : []));
    return;
  }
  const here = geo.pointAt(line, s);
  setData('done', lineOf([...line.pts.filter((_, i) => line.s[i] < s), here]));
  setData('route', lineOf([here, ...line.pts.filter((_, i) => line.s[i] > s)]));
}
function drawStops() {
  setData('stops', {
    type: 'FeatureCollection',
    features: (route?.line?.stops || []).map((w, i) => ({
      type: 'Feature', geometry: { type: 'Point', coordinates: [w.lon, w.lat] },
      properties: { i, tag: String(parseInt(w.name, 10) || ''), seen: !!going?.seen.includes(i) },
    })).reverse(),
  });
}

$('file').onchange = async e => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try {
    const xml = await f.text();
    const name = f.name.replace(/\.gpx$/i, '');
    const made = Date.now();
    const drawn = geo.parseDrawn(xml, name);
    if (drawn) { await addDrawn({ id: `drawn-${made}`, ...drawn }); return; } // a layer only, whatever else is in the file
    const found = geo.parseGpx(xml, name);
    for (const [i, r] of found.entries()) await store.putRoute({ ...r, id: `r${made + i}`, kind: 'route', made: made + i });
    await refresh();
    closeLibrary();
    show(`r${made}`);
  } catch (err) { failed('Could not open that file.')(err); }
};

// A drawn map becomes one of the map layers. A newer copy takes the place of the one with the same name.
const drawnMaps = async () => (await store.getState('drawn')) || [];
async function addDrawn(drawn) {
  closeCard();
  $('toast').hidden = true;
  const all = [...(await drawnMaps()).filter(d => d.name !== drawn.name), drawn];
  await store.setState('drawn', all);
  await loaded;
  layers.setDrawn(all);
  if (!layers.isOn(drawn.id)) layers.flip(drawn.id);
  closeLibrary();
  const [lons, lats] = [0, 1].map(k => drawn.corners.map(c => c[k]));
  fit([Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)]);
}

async function saveMap(item) {
  if (saving) return;
  if (!navigator.onLine) { toast('You need a signal to save the map.'); return; }
  const mine = { id: item.id, part: 0, stop: new AbortController() };
  saving = mine;
  render();
  try {
    const { left, failed: missed, saved } = await store.saveTiles(store.tilesForRoute(item.pts), part => { mine.part = part; label(); }, mine.stop.signal);
    if (mine.stop.signal.aborted) return; // the route has been deleted
    if (!left || saved) {
      const map = left ? 'part' : 'all';
      await store.amendRoute(item.id, { map });
      await refresh();
      if (route?.id === item.id) route.map = map;
    }
    if (missed && !saved) toast('Could not save the map. The map server did not answer, so try again in a minute.', 9000);
    else if (missed) toast('Some of the map did not arrive. Tap “Save rest of map” to try again.', 9000);
    else if (left) toast('That is as much as the map provider allows in one go. Tap “Save rest of map” for more.', 9000);
  } catch (e) { failed('Could not save the map.')(e); }
  if (saving === mine) saving = null;
  redraw();
}
function label() {
  const b = document.querySelector('[data-do=save]');
  if (b && saving?.id === route?.id) b.textContent = `Saving ${Math.floor(saving.part * 100)}%`;
}

async function share(item) {
  const gpx = geo.toGpx(item);
  const name = `${item.name.replace(/[^\w ,-]+/g, '').trim() || 'route'}.gpx`;
  const file = new File([gpx], name, { type: 'application/gpx+xml' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); } catch (e) { if (e.name !== 'AbortError') failed('Could not share that.')(e); }
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

async function remove(item) {
  if (saving?.id === item.id) { saving.stop.abort(); saving = null; }
  await store.dropRoute(item.id);
  await refresh();
  show(null);
  const needed = items.filter(i => i.map || i.id === saving?.id);
  await store.dropTiles(store.tilesForRoute(item.pts), needed.map(i => store.tilesForRoute(i.pts)));
}

// ---- Bottom sheet --------------------------------------------------------
let sliding = false; // a finger is on the height graph
const redraw = () => { if (!sliding) render(); }; // for news that arrives by itself, which can wait for the finger
function render() {
  if (!$('pocket').hidden) { drawPocket(); return; }
  if (sliding) { sliding = false; scrub.remove(); }
  const s = $('sheet');
  if (going) s.innerHTML = walking();
  else if (route) s.innerHTML = summary();
  else s.innerHTML = '<div class="row"><button class="btn main" data-do="start">Record</button><button class="btn" data-do="library">Routes</button></div>';
  bindProfile();
  footSize();
}

let more = false; // Share and Delete are showing
function summary() {
  const r = route;
  const map1 = saving?.id === r.id ? `<button class="btn" data-do="save" disabled>Saving ${Math.floor(saving.part * 100)}%</button>`
    : r.map === 'all' || r.kind === 'track' ? ''
      : `<button class="btn" data-do="save" ${saving ? 'disabled' : ''}>Save ${r.map ? 'rest of map' : 'map'}</button>`;
  const { length, up } = r.line;
  const facts = [km(length), `${Math.round(up)} m climb`, r.kind === 'track' ? `${clock(r.moving)} walking` : `about ${clock(geo.walkSeconds(length, up))}`];
  if (pos && geo.dist(pos, r.pts[0]) > 100) facts.push(`starts ${km(geo.dist(pos, r.pts[0]))} ${geo.compass(geo.bearing(pos, r.pts[0]))}`);
  if (r.map === 'all') facts.push('map saved');
  return `<div class="row"><h1 class="grow">${safe(r.name)}</h1><button class="x" data-do="close" aria-label="Close">${ICON.close}</button></div>
    <p class="facts">${facts.join(' · ')}</p>${profile()}
    <div class="row acts"><button class="btn ${r.kind === 'track' ? '' : 'main'}" data-do="start">Start</button>${map1}<button class="btn" data-do="more" aria-expanded="${more}">More</button></div>
    ${more ? `<div class="row"><button class="btn" data-do="share">Share</button><button class="btn" data-do="remove">${armed === 'remove' ? 'Tap again to delete' : 'Delete'}</button></div>` : ''}`;
}

function leftToGo() {
  const s = going.s ?? 0;
  const { line } = route;
  const left = line.length - s;
  const up = geo.climbLeft(line, s);
  const own = going.dist > 400 && going.moving > 120;
  const secs = own ? left / (going.dist / going.moving) : geo.walkSeconds(left, up);
  return { left, up, at: Date.now() + secs * 1000 };
}
const num = (v, t) => `<div><b>${v}</b><span>${t}</span></div>`;

function walking() {
  const g = going;
  let top = '';
  let nums;
  let next = '';
  if (route?.line) {
    const { left, up, at } = leftToGo();
    nums = num(km(left), 'to go') + num(`${Math.round(up)} m`, 'climb left') + num(time(at), 'finish');
    if (lost()) top = `<div class="off">${lost()}</div>`;
    else if (!g.joined && g.to) top = `<div class="off">${ICON.warn}<span>Route is ${km(g.to.m)} ${g.to.way}</span></div>`;
    else if (g.away) top = `<div class="off">${ICON.warn}<span>Off route. Path is ${km(g.off)} ${g.to.way}</span></div>`;
    const i = nextStop();
    if (i >= 0) next = `<button class="next" data-stop="${i}">Next: <b>${safe(stopName(route.line.stops[i]).join(' · '))}</b>, ${km(Math.max(0, route.line.stops[i].s - (g.s ?? 0)))}</button>`;
  } else {
    if (lost()) top = `<div class="off">${lost()}</div>`;
    nums = num(km(g.dist), 'walked') + num(`${Math.round(g.up)} m`, 'climb') + num(clock((Date.now() - g.began) / 1000), 'time');
  }
  return `${top}<div class="nums">${nums}</div>${next}
    <div class="row acts"><button class="btn" data-do="pocket">Lock for pocket</button><button class="btn" data-do="finish">${armed === 'finish' ? 'Tap again' : 'Finish'}</button></div>`;
}
const nextStop = () => route.line.stops
  .map((w, i) => ({ i, s: w.s })).filter(w => !going.seen.includes(w.i) && w.s >= (going.s ?? 0) - 10)
  .sort((a, b) => a.s - b.s)[0]?.i ?? -1;

function profile() {
  const { line } = route;
  const e = line.pts.map(p => p.ele);
  if (e.some(v => v == null)) return '';
  const lo = Math.min(...e);
  const hi = Math.max(...e);
  if (hi - lo < 15) return ''; // flat: the climb figure says it all
  const span = Math.max(hi - lo, 40);
  const x = v => v / line.length * 1000;
  const y = v => 54 - (v - lo) / span * 50;
  const d = line.pts.map((p, i) => `${x(line.s[i]).toFixed(1)} ${y(p.ele).toFixed(1)}`).join('L');
  return `<svg class="profile" viewBox="0 0 1000 56" preserveAspectRatio="none" role="img" aria-label="Height along the route, from ${Math.round(lo)} to ${Math.round(hi)} metres">
    <path class="area" d="M0 56L${d}L1000 56Z"/><path class="edge" d="M${d}"/></svg>
    <div class="scale"><span>${Math.round(lo)} to ${Math.round(hi)} m high</span></div>`;
}
const scrubEl = document.createElement('div');
scrubEl.className = 'scrub';
const scrub = new maplibregl.Marker({ element: scrubEl });
function bindProfile() {
  const svg = document.querySelector('.profile');
  if (!svg) return;
  const text = document.querySelector('.scale span');
  const was = text.textContent;
  const move = e => {
    const r = svg.getBoundingClientRect();
    const s = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * route.line.length;
    const p = geo.pointAt(route.line, s);
    scrub.setLngLat([p.lon, p.lat]).addTo(map);
    text.textContent = `${Math.round(geo.heightAt(route.line, s))} m high at ${km(s)}`;
  };
  svg.onpointerdown = e => { sliding = true; svg.setPointerCapture(e.pointerId); move(e); };
  svg.onpointermove = e => { if (e.buttons) move(e); };
  svg.onpointerup = svg.onpointercancel = () => { sliding = false; scrub.remove(); text.textContent = was; };
}

// Finish and Delete need a second tap, so a stray thumb cannot end a walk.
// Anything else you press puts them back to normal.
let armed = ''; // the one waiting for its second tap
let armedTimer = 0;
function disarm() {
  armed = '';
  clearTimeout(armedTimer);
}
function twice(what, second, fn) {
  if (second) { fn(); return; }
  armed = what;
  armedTimer = setTimeout(() => { disarm(); redraw(); }, 3000);
  render();
}
$('foot').addEventListener('click', e => {
  const b = e.target.closest('[data-do],[data-stop]');
  if (!b) return;
  const second = !!armed && armed === b.dataset.do;
  if (armed) { disarm(); render(); }
  if (b.dataset.stop) { showStop(+b.dataset.stop); return; }
  ({
    start, library: openLibrary, pocket: openPocket,
    close: () => show(null), save: () => saveMap(route), share: () => share(route),
    more: () => { more = !more; render(); },
    remove: () => twice('remove', second, () => remove(route).catch(failed('Could not delete that.'))),
    finish: () => twice('finish', second, () => finish().catch(failed('Could not save your walk.'))),
  })[b.dataset.do]();
});

// ---- Top card: a stop, or the place you tapped ---------------------------
let cardStop = null; // the stop whose card opened by itself, so it can close by itself
function card(html) {
  cardStop = null;
  $('card').innerHTML = html;
  $('card').hidden = false;
}
function closeCard() {
  $('card').hidden = true;
  cardStop = null;
  scrub.remove();
  centre(400);
}
$('card').addEventListener('click', e => {
  if (e.target.closest('.x')) closeCard();
  const s = e.target.closest('[data-layer]');
  if (s) layers.flip(s.dataset.layer);
});
const shut = `<button class="x" aria-label="Close">${ICON.close}</button>`;
$('layers').innerHTML = ICON.layers;
$('layers').onclick = () => card(`<div class="row"><h2 class="grow">Map layers</h2>${shut}</div>${layers.switches()}`);
// "07 5 Moorfield Road" is stop 7, at number 5.
function stopName(w) {
  const m = /^(\d{1,3})\s+(.+)$/.exec(w.name);
  return m ? [String(+m[1]), m[2]] : [w.name];
}
function showStop(i, arrived = false) {
  const w = route.line.stops[i];
  const text = arrived ? (w.desc || '').replace(/^Get here:.*$/m, '').trim() : w.desc; // no directions to where you already are
  card(`<div class="row"><h2 class="grow">${safe(stopName(w).join(' · '))}</h2>${shut}</div>${text ? `<div class="body">${safe(text)}</div>` : ''}`);
}
let taps = 0;
map.on('click', async e => {
  const tap = ++taps;
  const near = [[e.point.x - 14, e.point.y - 14], [e.point.x + 14, e.point.y + 14]];
  const hit = map.getLayer('stops') && map.queryRenderedFeatures(near, { layers: ['stops'] })[0];
  if (hit) { showStop(hit.properties.i); return; }
  const finds = layers.under(e.point);
  if (!$('card').hidden) {
    closeCard();
    if (!finds.length) return;
  }
  const p = { lon: e.lngLat.lng, lat: e.lngLat.lat };
  const onMe = pos && geo.dist(p, pos) < Math.max(15, 20 * 40075016 * Math.cos(p.lat * Math.PI / 180) / 512 / 2 ** map.getZoom());
  const at = onMe ? pos : p;
  const ref = geo.gridRef(at) || `${at.lat.toFixed(5)}, ${at.lon.toFixed(5)}`;
  const h = await ground(at);
  if (tap !== taps || !$('card').hidden) return; // something newer is on show
  const facts = [h == null ? '' : `${Math.round(h)} m high`, onMe ? `you are here, give or take ${Math.round(pos.acc)} m` : pos ? `${km(geo.dist(pos, p))} ${geo.compass(geo.bearing(pos, p))} of you` : ''];
  if (!onMe) scrub.setLngLat([p.lon, p.lat]).addTo(map);
  card(`<div class="row"><span class="grow ref">${ref}</span>${shut}</div><p class="facts">${facts.filter(Boolean).join(' · ')}</p>${finds.map(found).join('')}`);
});
const found = f => `<p class="found"><b>${safe(f.title)}</b><span class="facts">${safe(f.facts.join(' · '))}</span>${f.link ? `<a href="${safe(f.link)}" target="_blank" rel="noopener">Read the record</a>` : ''}</p>`;

// ---- Library -------------------------------------------------------------
function shape(item) {
  const { box } = geo.measure({ pts: item.pts });
  const k = Math.cos(box[1] * Math.PI / 180);
  const size = Math.max((box[2] - box[0]) * k, box[3] - box[1]) || 1e-6;
  const ox = 26 - (box[2] - box[0]) * k / size * 22;
  const oy = 26 + (box[3] - box[1]) / size * 22;
  const d = item.pts.map(p => `${(ox + (p.lon - box[0]) * k / size * 44).toFixed(1)} ${(oy - (p.lat - box[1]) / size * 44).toFixed(1)}`).join('L');
  return `<svg viewBox="0 0 52 52" aria-hidden="true"><path class="${item.kind}" d="M${d}"/></svg>`;
}
function openLibrary() {
  $('library').innerHTML = `<div class="row"><h1 class="grow">Routes</h1><button class="x" data-do="close" aria-label="Close">${ICON.close}</button></div>
    <ul>${items.map(i => {
    const m = geo.measure(i);
    const facts = [km(m.length), `${Math.round(m.up)} m climb`, i.kind === 'track' && 'walked', i.map === 'all' && 'map saved'].filter(Boolean).join(' · ');
    return `<li><button data-id="${i.id}">${shape(i)}<span><b>${safe(i.name)}</b><span class="facts">${facts}</span></span></button></li>`;
  }).join('')}</ul>
    <div class="row"><button class="btn main" data-do="open">Open a GPX file</button></div>`;
  $('library').hidden = false;
}
const closeLibrary = () => { $('library').hidden = true; };
$('library').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.id) { closeLibrary(); show(b.dataset.id); } else ({ close: closeLibrary, open: () => $('file').click() })[b.dataset.do]();
});

// ---- Pocket: black screen, touches ignored, still guiding by sound -------
function openPocket() {
  $('pocket').hidden = false;
  drawPocket();
}
function drawPocket() {
  const p = $('pocket');
  if (!p.firstChild) {
    p.innerHTML = '<div class="say"></div><button class="hold"><span>Hold to unlock</span></button>';
    const h = p.querySelector('.hold');
    let timer = 0;
    h.onpointerdown = () => { h.classList.add('down'); timer = setTimeout(() => { h.classList.remove('down'); p.hidden = true; render(); centre(0); }, 1000); };
    h.onpointerup = h.onpointerleave = h.onpointercancel = () => { h.classList.remove('down'); clearTimeout(timer); };
    p.oncontextmenu = e => e.preventDefault();
  }
  const words = lost() ? `<p>${lost()}</p>` : !route?.line ? `<b>${km(going.dist)}</b><p>walked</p>`
    : going.away ? `<b>Off route</b><p>Path ${km(going.off)} ${going.to.way}</p>`
      : `<b>${km(leftToGo().left)}</b><p>to go</p>`;
  p.querySelector('.say').innerHTML = words;
}

// ---- Start up ------------------------------------------------------------
async function boot() {
  setFollow('off');
  drawnMaps().then(all => loaded.then(() => layers.setDrawn(all))).catch(failed('Could not show the drawn maps.'));
  const left = await store.getState('going');
  await refresh();
  if (left) { resume(left); return; }
  render();
  if (!items.length && !(await store.getState('welcomed'))) {
    const xml = await (await fetch('routes/duxford-village-walk.gpx')).text();
    await store.putRoute({ ...geo.parseGpx(xml)[0], id: 'duxford', kind: 'route', made: Date.now() });
    await store.setState('welcomed', true);
    await refresh();
    show('duxford');
  }
  const ok = await navigator.permissions?.query({ name: 'geolocation' }).catch(() => null);
  if (ok?.state === 'granted') startWatch();
}
// Back into a walk that was going when the app closed.
function resume(left) {
  going = left;
  show(left.id, false);
  setData('track', lineOf(left.pts));
  startWatch();
  setFollow('north');
  keepAwake();
  addEventListener('pointerdown', primeSound, { once: true });
}
setInterval(() => { if (going && !document.hidden) redraw(); }, 30000);
addEventListener('resize', footSize);
boot().catch(e => { render(); failed('Waymark could not start.')(e); });

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(e => console.warn('Will not open without signal', e));
window.waymark = { map, state: () => ({ route, going, pos, follow, items }) };
