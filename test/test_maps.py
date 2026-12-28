"""Saving the map: with no signal, when the server fails, at the provider's limit, and when the route is deleted."""
from common import (
    HEIGHTS,
    MAPS,
    Hold,
    forget_seen,
    go,
    open_file,
    phone,
    ridge,
    saved_tiles,
    sheet,
    stored,
)


def test_saved_map_draws_with_no_signal():
    with phone() as (ctx, page):
        page.click("text=Save map")
        page.wait_for_selector("text=map saved", timeout=30000)
        assert saved_tiles(page) >= 40
        forget_seen(page)
        page.click("[data-do=start]")
        go(ctx, page, 52.0925, 0.1540, wait=300)
        ctx.set_offline(True)
        page.problems.clear()
        page.reload()
        page.wait_for_function("window.waymark && waymark.state().going && waymark.map.loaded()")
        page.wait_for_timeout(1500)
        for layer in ("house", "minor", "footpath", "contour"):
            assert page.evaluate("l => waymark.map.queryRenderedFeatures({ layers: [l] }).length", layer) > 0, layer
        clear = page.evaluate("[...Array(20).keys()].map(i => 120 + i * 20).find(y => !waymark.map.queryRenderedFeatures([[160, y - 40], [240, y + 40]], { layers: ['stops'] }).length)")
        page.touchscreen.tap(200, clear)
        page.wait_for_selector("#card:not([hidden])")
        assert page.inner_text("#card").startswith("TL ")
        assert "m high" in page.inner_text("#card")
        assert [p for p in page.problems if "ERR_INTERNET_DISCONNECTED" not in p and "Failed to fetch" not in p] == []


def test_a_failed_save_says_so():
    with phone() as (ctx, page):
        forget_seen(page)
        for host in (MAPS, HEIGHTS):
            ctx.route(host, lambda r: r.fulfill(status=500))
        page.click("text=Save map")
        page.wait_for_selector("#toast:has-text('Could not save the map')")
        assert saved_tiles(page) == 0
        assert "map" not in stored(page)[0]
        assert page.inner_text("[data-do=save]") == "Save map"


def test_a_half_failed_save_can_be_finished():
    with phone() as (ctx, page):
        forget_seen(page)
        ctx.route(HEIGHTS, lambda r: r.fulfill(status=500))
        page.click("text=Save map")
        page.wait_for_selector("#toast:has-text('did not arrive')")
        assert stored(page)[0]["map"] == "part"
        assert 0 < saved_tiles(page) < 40
        ctx.unroute(HEIGHTS)
        page.click("[data-do=save]")
        page.wait_for_selector("text=map saved", timeout=30000)
        assert stored(page)[0]["map"] == "all"


def test_the_providers_limit_is_explained():
    with phone() as (ctx, page):
        forget_seen(page)
        ctx.route(MAPS, lambda r: r.fulfill(status=200, body=b"\0" * 6_000_000))
        page.click("text=Save map")
        page.wait_for_selector("#toast:has-text('in one go')", timeout=30000)
        assert stored(page)[0]["map"] == "part"
        assert page.inner_text("[data-do=save]") == "Save rest of map"


def delete(page):
    if not page.is_visible("[data-do=remove]"):
        page.click("text=More")
    page.click("text=Delete")
    page.click("text=Tap again to delete")
    page.wait_for_function("!waymark.state().route")


def test_deleting_a_route_while_its_map_is_saving():
    with phone() as (ctx, page):
        forget_seen(page)
        stuck = Hold(ctx, HEIGHTS)
        page.click("text=Save map")
        page.wait_for_function("document.querySelector('[data-do=save]').textContent.startsWith('Saving')")
        page.wait_for_timeout(600)
        assert stuck.waiting
        delete(page)
        stuck.release()
        page.wait_for_timeout(1500)
        assert saved_tiles(page) == 0
        assert stored(page) == []
        assert page.is_hidden("#toast")
        assert page.problems == []


def test_deleting_a_route_while_its_heights_are_filled_in(tmp_path):
    with phone() as (ctx, page):
        stuck = Hold(ctx, HEIGHTS)
        open_file(page, ridge(tmp_path))
        page.wait_for_function("waymark.state().route?.pts.length === 20")
        page.wait_for_timeout(400)
        delete(page)
        stuck.release()
        page.wait_for_timeout(1500)
        assert [r["id"] for r in stored(page)] == ["duxford"]
        assert page.is_hidden("#toast")
        assert page.problems == []


def test_deleting_one_route_keeps_the_map_another_needs(tmp_path):
    with phone() as (_, page):
        page.click("text=Save map")
        page.wait_for_selector("text=map saved", timeout=30000)
        first = saved_tiles(page)
        copy = tmp_path / "copy.gpx"
        copy.write_text(page.evaluate("import('./geo.js').then(g => g.toGpx(waymark.state().route))"), encoding="utf-8")
        open_file(page, str(copy))
        page.wait_for_function("waymark.state().route && waymark.state().route.id !== 'duxford'")
        page.click("text=Save map")
        page.wait_for_selector("text=map saved")
        delete(page)
        page.wait_for_timeout(500)
        assert saved_tiles(page) == first
        page.click("[data-do=library]")
        page.click("[data-id=duxford]")
        assert "map saved" in sheet(page)
        delete(page)
        page.wait_for_timeout(500)
        assert saved_tiles(page) == 0
        assert page.problems == []
