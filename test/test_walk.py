"""Walking: the whole Duxford route, recording, and picking a walk back up."""
import random

import pytest
from common import HEIGHTS, Hold, go, open_file, phone, ridge, sheet, stored

SPOTS = "import('./geo.js').then(g => { const l = waymark.state().route.line; const a = []; for (let s = 0; s <= l.length; s += 18) a.push(g.pointAt(l, s)); a.push(l.pts.at(-1)); return a; })"
CLEAR_WAY = "p => import('./geo.js').then(g => [[1,0],[0,1],[-1,0],[0,-1]].map(d => [d, g.locate(waymark.state().route.line, { lon: p.lon + d[0] * 100 / 68400, lat: p.lat + d[1] * 100 / 111320 }).off]).sort((a, b) => b[1] - a[1])[0][0])"


def test_the_whole_duxford_walk():
    rnd = random.Random(4)

    def jig():
        return rnd.uniform(-4, 4) / 111320

    with phone() as (ctx, page):
        spots = page.evaluate(SPOTS)
        length = page.evaluate("waymark.state().route.line.length")
        page.click("[data-do=start]")
        worst = 0
        for i, p in enumerate(spots):
            go(ctx, page, p["lat"] + jig(), p["lon"] + jig() * 1.6)
            if i == 62:  # leave the path for 100 m in whichever direction is clear of the route, then come back
                dx, dy = page.evaluate(CLEAR_WAY, p)
                before = page.evaluate("said.length")
                for k in (25, 50, 75, 100, 100):
                    go(ctx, page, p["lat"] + dy * k / 111320, p["lon"] + dx * k / 68400, wait=250)
                assert "Off route. Path is" in page.inner_text(".off")
                page.click("text=Lock for pocket")
                for k in (60, 30, 0, 0):
                    go(ctx, page, p["lat"] + dy * k / 111320, p["lon"] + dx * k / 68400, wait=250)
                heard = page.evaluate(f"said.slice({before})")
                assert any(w.startswith("Off route. The path is") for w in heard)
                assert "Back on the route." in heard
                page.mouse.click(200, 300)
                assert page.is_visible("#pocket"), "a tap must not unlock it"
                box = page.locator(".hold").bounding_box()
                page.mouse.move(box["x"] + 40, box["y"] + 20)
                page.mouse.down()
                page.wait_for_timeout(1150)
                page.mouse.up()
                assert page.is_hidden("#pocket")
            assert "-" not in page.inner_text(".nums") + (page.inner_text(".next").split(",")[-1] if page.is_visible(".next") else "")
            worst = max(worst, abs(page.evaluate("waymark.state().going.s") - min(i * 18, length)))
        page.wait_for_timeout(400)
        assert worst < 60
        names = page.evaluate("waymark.state().route.line.stops.map(w => w.name)")
        heard = page.evaluate("said")
        for name in names:
            words = name[3:] if name[:2].isdigit() else name
            assert words in heard, f"{name} was never announced"
        assert page.inner_text(".nums b").startswith("0 m")
        page.click("[data-do=finish]")
        page.wait_for_timeout(900)
        go(ctx, page, spots[-1]["lat"], spots[-1]["lon"], wait=300)
        assert page.inner_text("[data-do=finish]") == "Tap again", "a new position must not disarm it"
        page.click("[data-do=finish]")
        page.wait_for_function("waymark.state().route.kind === 'track'")
        page.wait_for_timeout(1200)
        wide = page.evaluate("(() => { const b = waymark.state().route.line.box; return waymark.map.project([b[2], b[1]]).x - waymark.map.project([b[0], b[1]]).x; })()")
        assert 0.6 < wide / 390 < 1
        track = next(r for r in stored(page) if r["kind"] == "track")
        assert len(track["pts"]) > 100
        assert page.problems == []


def test_recording_without_a_route():
    with phone(start=(54.527, -3.018)) as (ctx, page):
        assert "south-east" in page.inner_text(".facts")
        page.click("[aria-label=Close]")
        page.click("text=Record")
        for k in range(25):
            go(ctx, page, 54.527 + k * 0.00012, -3.018, wait=70)
        page.wait_for_timeout(1200)
        assert page.evaluate("waymark.state().going.dist") == pytest.approx(24 * 13.34, rel=0.05)
        moving = page.evaluate("waymark.state().going.moving")
        page.evaluate("waymark.state().going.pts.at(-1).t -= 400000")  # nothing heard for over six minutes
        go(ctx, page, 54.5325, -3.018, wait=300)
        assert page.evaluate("waymark.state().going.moving") == moving, "a gap is not walking time"
        page.click("#me")
        page.evaluate("for (let i = 0; i < 3; i++) window.dispatchEvent(Object.assign(new Event('deviceorientationabsolute'), { absolute: true, alpha: 270 }))")
        page.wait_for_timeout(900)
        assert page.evaluate("waymark.map.getBearing()") == pytest.approx(90, abs=1)
        page.click("[data-do=finish]")
        page.click("[data-do=finish]")
        page.wait_for_function("waymark.state().route?.kind === 'track'")
        assert len(stored(page)) == 2
        assert page.problems == []


def test_zooming_out_while_following_is_left_alone():
    with phone() as (ctx, page):
        page.click("[data-do=start]")
        page.wait_for_timeout(900)
        page.evaluate("waymark.map.jumpTo({ zoom: 13 })")
        for k in range(4):
            go(ctx, page, 52.092467 + k * 0.0001, 0.154383, wait=700)
        assert page.evaluate("waymark.map.getZoom()") == pytest.approx(13, abs=0.05)


HIDE = "(() => { Object.defineProperty(document, 'hidden', { get: () => true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); })()"


@pytest.mark.parametrize("leave", ["put away first", "closed outright"])
def test_every_point_survives_the_app_closing(leave):
    with phone() as (ctx, page):
        spots = page.evaluate(SPOTS)
        page.click("[data-do=start]")
        for p in spots[:7]:
            go(ctx, page, p["lat"], p["lon"], wait=200)
        before = page.evaluate("waymark.state().going.pts.length")
        assert before >= 5
        if leave == "put away first":
            page.evaluate(HIDE)
            page.wait_for_timeout(200)
        page.reload()
        page.wait_for_function("window.waymark && waymark.state().going")
        assert page.evaluate("waymark.state().going.pts.length") >= before
        assert page.is_visible("[data-do=pocket]")
        page.wait_for_function("waymark.map.loaded()")
        done = page.evaluate("waymark.map.getSource('done').getData().then(d => d.geometry?.coordinates.length || 0)")
        assert done >= 2, "the part already walked is drawn at once"
        assert page.problems == []


def test_a_walk_comes_back_without_waiting_for_heights(tmp_path):
    with phone(start=(54.527, -3.018)) as (ctx, page):
        stuck = Hold(ctx, HEIGHTS)
        open_file(page, ridge(tmp_path))
        page.wait_for_function("waymark.state().route?.pts.length === 20")
        page.click("[data-do=start]")
        page.wait_for_function("import('./store.js').then(s => s.getState('going')).then(g => !!g)")
        page.reload()
        page.wait_for_function("window.waymark && waymark.state().going", timeout=4000)
        assert page.evaluate("waymark.state().route.pts.length") == 20
        assert "Lock for pocket" in sheet(page)
        assert "Start" not in sheet(page)
        page.wait_for_function("waymark.state().pos", timeout=4000)
        assert stuck.waiting
