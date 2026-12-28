"""Check geo.js in a real browser: distances, GPX in and out, position on the route, grid references."""
import json
import sys

from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8791/"
JS = r"""
async () => {
  const g = await import('./geo.js');
  const out = {};
  const xml = await (await fetch('routes/duxford-village-walk.gpx')).text();
  const r = g.parseGpx(xml)[0];
  const line = g.measure(r);
  out.length = line.length; out.up = line.up; out.points = r.pts.length;
  out.stops = line.stops.map(w => [w.name, Math.round(w.s), Math.round(w.off)]);
  const again = g.parseGpx(g.toGpx(r))[0];
  out.round = [again.pts.length, again.wpts.length, again.wpts[1].desc === r.wpts[1].desc, Math.abs(g.measure(again).length - line.length)];
  // Walk it end to end in 5 m steps with up to 8 m of GPS wander: progress must track the true distance.
  const walk = (line, wander, seed) => {
    const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647 - 0.5;
    let last = null, worst = 0, at = 0;
    const seen = [];
    for (let s = 0; s <= line.length; s += 5) {
      const p = g.pointAt(line, s);
      const q = { lon: p.lon + rnd() * 2 * wander / 68400, lat: p.lat + rnd() * 2 * wander / 111320 };
      last = g.locate(line, q, last, g.travel(seen, q)).s;
      seen.push(q);
      if (Math.abs(last - s) > worst) { worst = Math.abs(last - s); at = s; }
    }
    return [Math.round(worst), at];
  };
  out.worst = [1, 2, 3, 4].map(k => [walk(line, 3, k * 991), walk(line, 8, k * 991)]);
  // Straight out 2 km and back the same way.
  const leg = [...Array(41).keys()].map(i => ({ lon: 0.1, lat: 52 + i * 0.00045, ele: 0 }));
  out.outAndBack = walk(g.measure({ pts: [...leg, ...leg.slice(0, -1).reverse()] }), 6, 77);
  // Ordnance Survey's own published check point: Caister water tower.
  out.refs = { duxford: g.gridRef({ lat: 52.0935, lon: 0.158 }), nevis: g.gridRef({ lat: 56.79685, lon: -5.003508 }), snowdon: g.gridRef({ lat: 53.068497, lon: -4.076231 }), paris: g.gridRef({ lat: 48.85, lon: 2.35 }) };
  out.climb = g.climb([0, 1, 2, 1, 0, 10, 9, 20, 5]);
  out.tiles = [g.tilesAlong(r.pts, 1000, [14]).length, g.tilesAlong(r.pts, 1000, [...Array(15).keys()]).length];
  try { g.parseGpx('<html></html>'); out.bad = 'accepted'; } catch (e) { out.bad = e.message; }
  try { g.parseGpx('junk'); out.junk = 'accepted'; } catch (e) { out.junk = e.message; }
  return out;
}
"""
with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page()
    page.goto(BASE)
    print(json.dumps(page.evaluate(JS), indent=1, ensure_ascii=True))
    b.close()
