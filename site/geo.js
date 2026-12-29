// Pure geometry and GPX. No page or map access except DOMParser.
const R = 6371008.8;
const rad = Math.PI / 180;

export function dist(a, b) {
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function bearing(a, b) {
  const y = Math.sin((b.lon - a.lon) * rad) * Math.cos(b.lat * rad);
  const x = Math.cos(a.lat * rad) * Math.sin(b.lat * rad)
    - Math.sin(a.lat * rad) * Math.cos(b.lat * rad) * Math.cos((b.lon - a.lon) * rad);
  return (Math.atan2(y, x) / rad + 360) % 360;
}

const POINTS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
export const compass = deg => POINTS[Math.round(deg / 45) % 8];

// Climb and descent, ignoring wobbles smaller than `step` metres.
export function climb(eles, step = 3) {
  let up = 0;
  let down = 0;
  let ref = null;
  for (const e of eles) {
    if (e == null) continue;
    if (ref == null) ref = e;
    else if (e - ref >= step) { up += e - ref; ref = e; }
    else if (ref - e >= step) { down += ref - e; ref = e; }
  }
  return { up, down };
}

// ---- GPX -----------------------------------------------------------------

const text = (el, tag) => {
  const c = [...el.children].find(n => n.localName === tag);
  return c ? c.textContent.trim() : '';
};
const point = el => {
  const lat = parseFloat(el.getAttribute('lat'));
  const lon = parseFloat(el.getAttribute('lon'));
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const e = parseFloat(text(el, 'ele'));
  const t = Date.parse(text(el, 'time'));
  return { lat, lon, ele: Number.isFinite(e) ? e : null, t: Number.isFinite(t) ? t : null };
};

function gpxRoot(xml) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const root = doc.documentElement;
  if (doc.querySelector('parsererror') || root.localName !== 'gpx') throw new Error('That is not a GPX file.');
  return root;
}
const nameIn = root => {
  const meta = [...root.children].find(n => n.localName === 'metadata');
  return meta ? text(meta, 'name') : '';
};

export function parseGpx(xml, fallbackName = 'Route') {
  const root = gpxRoot(xml);
  const all = tag => [...root.getElementsByTagNameNS('*', tag)];
  const lines = all('trk').map(k => ({
    name: text(k, 'name'),
    pts: [...k.getElementsByTagNameNS('*', 'trkpt')].map(point).filter(Boolean),
  }));
  if (!lines.some(l => l.pts.length > 1)) {
    lines.push(...all('rte').map(k => ({
      name: text(k, 'name'),
      pts: [...k.getElementsByTagNameNS('*', 'rtept')].map(point).filter(Boolean),
    })));
  }
  const good = lines.filter(l => l.pts.length > 1);
  if (!good.length) throw new Error('That GPX file has no route or track in it.');
  const wpts = [...root.children].filter(n => n.localName === 'wpt').map(el => {
    const p = point(el);
    return p && { ...p, name: text(el, 'name') || 'Waypoint', desc: text(el, 'desc') || text(el, 'cmt') };
  }).filter(Boolean);
  const name = nameIn(root) || good[0].name || fallbackName;
  return good.map((l, i) => ({
    name: good.length > 1 ? (l.name || `${name} ${i + 1}`) : name,
    pts: l.pts,
    wpts,
  }));
}

// A drawn map, such as a garden's visitor map, with where its four corners sit on the ground: top left, top right,
// bottom right, bottom left, each "lon,lat". Null when the file has none. Only a picture held in the file, never a web address.
export function parseDrawn(xml, fallbackName = 'Drawn map') {
  const root = gpxRoot(xml);
  const el = root.getElementsByTagNameNS('urn:waymark:picture', 'picture')[0];
  if (!el) return null;
  const src = el.textContent.trim();
  const corners = (el.getAttribute('corners') || '').trim().split(/\s+/).map(c => c.split(',').map(Number));
  const placed = corners.length === 4 && corners.every(c => c.length === 2 && Math.abs(c[0]) <= 180 && Math.abs(c[1]) <= 85);
  if (!placed || !/^data:image\/(png|jpeg|webp);base64,/.test(src)) throw new Error('The drawn map in that file is damaged.');
  return { name: nameIn(root) || fallbackName, src, corners };
}

export const esc = s => String(s).replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]);

export function toGpx({ name, pts, wpts = [] }) {
  const at = p => `lat="${p.lat.toFixed(6)}" lon="${p.lon.toFixed(6)}"`;
  const ele = p => (p.ele == null ? '' : `<ele>${p.ele.toFixed(1)}</ele>`);
  const time = p => (p.t ? `<time>${new Date(p.t).toISOString()}</time>` : '');
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Waymark" xmlns="http://www.topografix.com/GPX/1/1">
<metadata><name>${esc(name)}</name></metadata>
${wpts.map(w => `<wpt ${at(w)}>${ele(w)}<name>${esc(w.name)}</name>${w.desc ? `<desc>${esc(w.desc)}</desc>` : ''}</wpt>`).join('\n')}
<trk><name>${esc(name)}</name><trkseg>
${pts.map(p => `<trkpt ${at(p)}>${ele(p)}${time(p)}</trkpt>`).join('\n')}
</trkseg></trk>
</gpx>
`;
}

// ---- Route: distances, climb and where you are on it ---------------------

export function measure({ pts, wpts = [] }) {
  const s = [0];
  for (let i = 1; i < pts.length; i++) s.push(s[i - 1] + dist(pts[i - 1], pts[i]));
  const { up, down } = climb(pts.map(p => p.ele));
  const box = pts.reduce((b, p) => [
    Math.min(b[0], p.lon), Math.min(b[1], p.lat), Math.max(b[2], p.lon), Math.max(b[3], p.lat),
  ], [180, 90, -180, -90]);
  const line = { pts, s, length: s[s.length - 1], up, down, box };
  // How far along each waypoint is. A place the route passes twice takes the
  // first pass that comes after the waypoint before it in the file.
  let from = 0;
  line.stops = wpts.map(w => {
    const near = passes(line, w, 25);
    const next = near.find(h => h.s >= from - 5) || near.reduce((a, b) => (b.off < a.off ? b : a));
    if (near.length > 1 || next.s > from) from = Math.max(from, next.s);
    return { ...w, s: next.s, off: next.off };
  });
  return line;
}

function snap(line, i, p) {
  const a = line.pts[i];
  const b = line.pts[i + 1];
  const kx = Math.cos(p.lat * rad) * R * rad;
  const ky = R * rad;
  const ax = (a.lon - p.lon) * kx;
  const ay = (a.lat - p.lat) * ky;
  const dx = (b.lon - a.lon) * kx;
  const dy = (b.lat - a.lat) * ky;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
  return {
    s: line.s[i] + t * (line.s[i + 1] - line.s[i]),
    off: Math.hypot(ax + t * dx, ay + t * dy),
    at: { lon: a.lon + t * (b.lon - a.lon), lat: a.lat + t * (b.lat - a.lat) },
  };
}

// Every separate time the line comes within `slack` metres of its closest approach to p.
function passes(line, p, slack) {
  const hits = [];
  for (let i = 0; i < line.pts.length - 1; i++) hits.push(snap(line, i, p));
  const best = Math.min(...hits.map(h => h.off));
  const out = [];
  let run = null;
  for (const h of hits) {
    if (h.off > best + slack) { run = null; continue; }
    if (run && h.s - run.s < 80 + slack) {
      if (h.off < run.off) Object.assign(run, h);
    } else {
      run = { ...h };
      out.push(run);
    }
  }
  return out;
}

// Where p is along the route. `last` is the previous distance along and `dir`
// the way you are walking (degrees, or null). Where the route covers the same
// ground twice, `last` keeps you on the right lap and `dir` tells the way out
// from the way back.
export function locate(line, p, last = null, dir = null) {
  const hits = [];
  for (let i = 0; i < line.pts.length - 1; i++) hits.push({ i, ...snap(line, i, p) });
  const best = Math.min(...hits.map(h => h.off));
  let pick = null;
  let least = Infinity;
  for (const h of hits) {
    if (h.off > best + 20) continue;
    const ahead = h.s - (last ?? 0);
    let cost = h.off + Math.min(25, ahead >= 0 ? ahead * 0.1 : -ahead * 0.3);
    if (dir != null) cost += 15 * (1 - Math.cos((bearing(line.pts[h.i], line.pts[h.i + 1]) - dir) * rad));
    if (cost < least) { least = cost; pick = h; }
  }
  return pick;
}

// The way someone is walking, from their last few recorded points.
export function travel(pts, p) {
  for (let i = pts.length - 1; i >= Math.max(0, pts.length - 8); i--) {
    if (dist(pts[i], p) >= 15) return bearing(pts[i], p);
  }
  return null;
}

export function heightAt(line, s) {
  let i = line.s.findIndex(v => v >= s);
  if (i < 0) i = line.s.length - 1;
  if (i === 0) return line.pts[0].ele;
  const a = line.pts[i - 1];
  const b = line.pts[i];
  if (a.ele == null || b.ele == null) return b.ele ?? a.ele;
  const w = line.s[i] - line.s[i - 1];
  return a.ele + (w ? (s - line.s[i - 1]) / w : 0) * (b.ele - a.ele);
}

export function pointAt(line, s) {
  let i = line.s.findIndex(v => v >= s);
  if (i < 0) i = line.s.length - 1;
  if (i === 0) return line.pts[0];
  const a = line.pts[i - 1];
  const b = line.pts[i];
  const w = line.s[i] - line.s[i - 1];
  const t = w ? (s - line.s[i - 1]) / w : 0;
  return { lon: a.lon + t * (b.lon - a.lon), lat: a.lat + t * (b.lat - a.lat) };
}

export function climbLeft(line, s) {
  const eles = [heightAt(line, s)];
  line.s.forEach((v, i) => { if (v > s) eles.push(line.pts[i].ele); });
  return climb(eles).up;
}

// Naismith: 5 km an hour plus 10 minutes for every 100 m of climb.
export const walkSeconds = (metres, up) => metres / 5000 * 3600 + up * 6;

// ---- Ordnance Survey grid reference --------------------------------------

function toCartesian(lat, lon, a, b) {
  const e2 = 1 - (b * b) / (a * a);
  const v = a / Math.sqrt(1 - e2 * Math.sin(lat) ** 2);
  return [v * Math.cos(lat) * Math.cos(lon), v * Math.cos(lat) * Math.sin(lon), v * (1 - e2) * Math.sin(lat)];
}

export function osEastNorth({ lat, lon }) {
  // WGS84 to OSGB36 by the Ordnance Survey's published seven-figure shift (good to about 5 m).
  const [x, y, z] = toCartesian(lat * rad, lon * rad, 6378137, 6356752.314245);
  const sec = rad / 3600;
  const k = 1 + 20.4894e-6;
  const rx = -0.1502 * sec;
  const ry = -0.2470 * sec;
  const rz = -0.8421 * sec;
  const X = -446.448 + k * x - rz * y + ry * z;
  const Y = 125.157 + rz * x + k * y - rx * z;
  const Z = -542.060 - ry * x + rx * y + k * z;
  const a = 6377563.396;
  const b = 6356256.909;
  const e2 = 1 - (b * b) / (a * a);
  const p = Math.hypot(X, Y);
  let f = Math.atan2(Z, p * (1 - e2));
  for (let i = 0; i < 8; i++) {
    const v = a / Math.sqrt(1 - e2 * Math.sin(f) ** 2);
    f = Math.atan2(Z + e2 * v * Math.sin(f), p);
  }
  const L = Math.atan2(Y, X);
  // Transverse Mercator, OS "A guide to coordinate systems in Great Britain", annex C.
  const F0 = 0.9996012717;
  const f0 = 49 * rad;
  const L0 = -2 * rad;
  const n = (a - b) / (a + b);
  const sin = Math.sin(f);
  const cos = Math.cos(f);
  const tan2 = Math.tan(f) ** 2;
  const v = a * F0 / Math.sqrt(1 - e2 * sin * sin);
  const rho = a * F0 * (1 - e2) / (1 - e2 * sin * sin) ** 1.5;
  const eta2 = v / rho - 1;
  const d = f - f0;
  const s = f + f0;
  const M = b * F0 * ((1 + n + 1.25 * n ** 2 + 1.25 * n ** 3) * d
    - (3 * n + 3 * n ** 2 + 21 / 8 * n ** 3) * Math.sin(d) * Math.cos(s)
    + (15 / 8 * n ** 2 + 15 / 8 * n ** 3) * Math.sin(2 * d) * Math.cos(2 * s)
    - 35 / 24 * n ** 3 * Math.sin(3 * d) * Math.cos(3 * s));
  const l = L - L0;
  const N = M - 100000 + v / 2 * sin * cos * l ** 2
    + v / 24 * sin * cos ** 3 * (5 - tan2 + 9 * eta2) * l ** 4
    + v / 720 * sin * cos ** 5 * (61 - 58 * tan2 + tan2 ** 2) * l ** 6;
  const E = 400000 + v * cos * l + v / 6 * cos ** 3 * (v / rho - tan2) * l ** 3
    + v / 120 * cos ** 5 * (5 - 18 * tan2 + tan2 ** 2 + 14 * eta2 - 58 * tan2 * eta2) * l ** 5;
  return { e: E, n: N };
}

// Eight-figure grid reference (a 10 m square), or null outside Great Britain's grid.
export function gridRef(p) {
  const { e, n } = osEastNorth(p);
  if (e < 0 || e >= 700000 || n < 0 || n >= 1300000) return null;
  const e100 = Math.floor(e / 100000);
  const n100 = Math.floor(n / 100000);
  const letter = i => String.fromCharCode(65 + i + (i > 7 ? 1 : 0));
  const l1 = (19 - n100) - (19 - n100) % 5 + Math.floor((e100 + 10) / 5);
  const l2 = (19 - n100) * 5 % 25 + e100 % 5;
  const four = v => String(Math.floor(v % 100000 / 10)).padStart(4, '0');
  return `${letter(l1)}${letter(l2)} ${four(e)} ${four(n)}`;
}

// ---- Map tiles -----------------------------------------------------------

export const tileX = (lon, z) => Math.floor((lon + 180) / 360 * 2 ** z);
export const tileY = (lat, z) => Math.floor((1 - Math.asinh(Math.tan(lat * rad)) / Math.PI) / 2 * 2 ** z);

export function tilesInBox([w, s, e, n], zooms) {
  const out = [];
  for (const z of zooms) {
    for (let x = tileX(w, z); x <= tileX(e, z); x++) {
      for (let y = tileY(n, z); y <= tileY(s, z); y++) out.push(`${z}/${x}/${y}`);
    }
  }
  return out;
}

// All tiles within `margin` metres of the line, coarse zooms first.
export function tilesAlong(pts, margin, zooms) {
  const out = new Set();
  for (const z of zooms) {
    let prev = null;
    for (const p of pts) {
      const steps = prev ? Math.ceil(dist(prev, p) / margin) : 1;
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const lat = prev ? prev.lat + t * (p.lat - prev.lat) : p.lat;
        const lon = prev ? prev.lon + t * (p.lon - prev.lon) : p.lon;
        const dy = margin / (R * rad);
        const dx = dy / Math.cos(lat * rad);
        for (const k of tilesInBox([lon - dx, lat - dy, lon + dx, lat + dy], [z])) out.add(k);
      }
      prev = p;
    }
  }
  return [...out];
}

// ---- Words ---------------------------------------------------------------

export const km = m => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(m < 9950 ? 1 : 0)} km`);
export const clock = secs => {
  const m = Math.round(secs / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
};
