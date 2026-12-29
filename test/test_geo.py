"""geo.js in a real browser: distances, GPX in and out, position on the route, grid references."""
import common
import pytest

LOAD = "const g = await import('./geo.js'); const r = g.parseGpx(await (await fetch('routes/duxford-village-walk.gpx')).text())[0]; const line = g.measure(r);"


@pytest.fixture(scope="module")
def js():
    page = common.browser().new_page()
    page.goto(common.BASE)
    yield lambda body, arg=None: page.evaluate(f"async arg => {{ {LOAD} {body} }}", arg)
    page.close()


def test_duxford_is_measured_right(js):
    length, up, stops = js("return [line.length, line.up, line.stops.map(w => [w.name, w.s, w.off])]")
    assert length == pytest.approx(3229, abs=2)
    assert up == pytest.approx(13, abs=1)
    numbered = [(name, s) for name, s, _ in stops if name[:2].isdigit()]
    assert [int(name[:2]) for name, _ in numbered] == list(range(1, 15))
    assert [s for _, s in numbered] == sorted(s for _, s in numbered)
    assert max(off for name, _, off in stops if name[:2].isdigit()) < 40


def test_gpx_comes_back_the_same(js):
    before, after = js("return [r, g.parseGpx(g.toGpx(r))[0]]")
    assert after["name"] == before["name"]
    assert len(after["pts"]) == len(before["pts"])
    for key in ("pts", "wpts"):
        for a, b in zip(before[key], after[key], strict=True):
            assert (b["lat"], b["lon"]) == (pytest.approx(a["lat"], abs=1e-6), pytest.approx(a["lon"], abs=1e-6))
            assert b["ele"] == pytest.approx(a["ele"], abs=0.051)
    assert [(w["name"], w["desc"]) for w in after["wpts"]] == [(w["name"], w["desc"]) for w in before["wpts"]]



DRAWN = """
const src = 'data:image/png;base64,iVBORw0KGgo=';
const file = (corners, picture) => `<gpx xmlns="http://www.topografix.com/GPX/1/1"><metadata><name>Garden &amp; lake</name></metadata>
<extensions><picture xmlns="urn:waymark:picture" corners="${corners}">${picture}</picture></extensions></gpx>`;
"""
FOUR = "0.1,52.2 0.2,52.2 0.2,52.1 0.1,52.1"


def test_a_drawn_map_is_read_from_its_file(js):
    got, src, none = js(DRAWN + "return [g.parseDrawn(file(arg, src)), src, g.parseDrawn(g.toGpx(r))]", FOUR)
    assert got == {"name": "Garden & lake", "src": src, "corners": [[0.1, 52.2], [0.2, 52.2], [0.2, 52.1], [0.1, 52.1]]}
    assert none is None


@pytest.mark.parametrize(("corners", "picture"), [
    (FOUR, "https://example.com/a.png"), (FOUR, "data:image/svg+xml;base64,AAAA"),
    (FOUR[9:], "data:image/png;base64,iVBORw0KGgo="), (FOUR.replace("52.2", "x", 1), "data:image/png;base64,iVBORw0KGgo="),
])
def test_a_damaged_drawn_map_is_refused(js, corners, picture):
    said = js(DRAWN + "try { g.parseDrawn(file(...arg)); return 'taken'; } catch (e) { return e.message; }", [corners, picture])
    assert said == "The drawn map in that file is damaged."


WALK = """
const walk = (line, wander, seed) => {
  const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647 - 0.5;
  let last = null, worst = 0;
  const seen = [];
  for (let s = 0; s <= line.length; s += 5) {
    const p = g.pointAt(line, s);
    const q = { lon: p.lon + rnd() * 2 * wander / 68400, lat: p.lat + rnd() * 2 * wander / 111320 };
    last = g.locate(line, q, last, g.travel(seen, q)).s;
    seen.push(q);
    worst = Math.max(worst, Math.abs(last - s));
  }
  return worst;
};
"""


@pytest.mark.parametrize("wander", [3, 8])
def test_progress_follows_the_walker(js, wander):
    assert max(js(WALK + "return [1, 2, 3, 4].map(k => walk(line, arg, k * 991))", wander)) < 60


def test_progress_out_and_back_on_the_same_path(js):
    leg = "const leg = [...Array(41).keys()].map(i => ({ lon: 0.1, lat: 52 + i * 0.00045, ele: 0 }));"
    assert js(WALK + leg + "return walk(g.measure({ pts: [...leg, ...leg.slice(0, -1).reverse()] }), 6, 77)") < 60


@pytest.mark.parametrize(("lat", "lon", "ref"), [
    (56.79685, -5.003508, "NN 1667 7128"),  # Ben Nevis
    (53.068497, -4.076231, "SH 6098 5437"),  # Snowdon
    (48.85, 2.35, None),  # Paris is off the grid
])
def test_grid_reference(js, lat, lon, ref):
    assert js("return g.gridRef(arg)", {"lat": lat, "lon": lon}) == ref


def test_the_ordnance_surveys_own_check_point(js):
    # Caister water tower. The published shift is good to 5 m, and the tower stands 0.2 m from a 10 m square's edge.
    at = js("return g.osEastNorth(arg)", {"lat": 52.658007833, "lon": 1.716073973})
    assert (at["e"], at["n"]) == (pytest.approx(651409.8, abs=5), pytest.approx(313177.45, abs=5))


def test_climb_ignores_wobbles(js):
    assert js("return g.climb([0, 1, 2, 1, 0, 10, 9, 20, 5])") == {"up": 20, "down": 15}


def test_tiles_cover_a_kilometre_either_side(js):
    assert js("""
      const keys = new Set(g.tilesAlong(r.pts, 1000, [14]));
      return r.pts.every(p => [[1, 0], [-1, 0], [0, 1], [0, -1]].every(([x, y]) =>
        keys.has(`14/${g.tileX(p.lon + x * 990 / 68400, 14)}/${g.tileY(p.lat + y * 990 / 111320, 14)}`)));""")


@pytest.mark.parametrize("text", ["<html></html>", "junk", '<gpx xmlns="http://www.topografix.com/GPX/1/1"></gpx>'])
def test_other_files_are_refused(js, text):
    assert "GPX file" in js("try { g.parseGpx(arg); return 'accepted'; } catch (e) { return e.message; }", text)
