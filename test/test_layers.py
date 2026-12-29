"""The three extra layers: switching them, what a tap says, no signal, and a server that fails."""
import base64
import io
import json
import re

import pytest
from common import Hold, go, open_file, phone, sheet, stored
from PIL import Image, ImageChops

DIGS = re.compile(r"https://services-eu1\.arcgis\.com/.*")
GROUND = re.compile(r"https://environment\.data\.gov\.uk/.*")
WALES = (52.3, -3.6)  # outside the laser scan
HARSTON = (52.1330, 0.0680)  # fields west of the village, with paths and traced shapes
OPEN = {"access-control-allow-origin": "*"}
RECORD = "https://www.heritagegateway.org.uk/Gateway/Results_Single.aspx?uid=MCB1&resourceID=1000"


def look(page, at=HARSTON, zoom=15):
    page.evaluate("([lat, lon, zoom]) => waymark.map.jumpTo({ center: [lon, lat], zoom })", [*at, zoom])


def switch(page, *names):
    if page.is_hidden("[role=switch]"):
        page.click("[aria-label='Map layers']")
    for n in names:
        page.click(f"[data-layer={n}]")


def on(page):
    return page.evaluate("[...document.querySelectorAll('[role=switch]')].map(b => b.getAttribute('aria-checked'))")


def note(page, name):
    return page.inner_text(f"[data-layer={name}] .facts")


def drawn(page, *layers):
    page.wait_for_function("l => waymark.map.getLayer(l[0]) && waymark.map.queryRenderedFeatures({ layers: l }).length > 0", arg=list(layers), timeout=20000)


def square(at=HARSTON, size=0.001, id=1, **about):
    """One ditch round a point, as the archaeology server would send it."""
    lat, lon = at
    ring = [[lon - size, lat - size], [lon + size, lat - size], [lon + size, lat + size], [lon - size, lat + size], [lon - size, lat - size]]
    about = {"OBJECTID": id, "LAYER": "DITCH", "PERIOD": "IRON AGE\\ROMAN", "MONUMENT_TYPE": "ROUND BARROW", "EVIDENCE_1": "CROPMARK", "HE_URL1": None, "her_link_1": RECORD} | about
    return {"type": "Feature", "properties": about, "geometry": {"type": "Polygon", "coordinates": [ring]}}


def send(*features, more=False):
    body = json.dumps({"type": "FeatureCollection", "features": features, **({"properties": {"exceededTransferLimit": True}} if more else {})})
    return lambda r: r.fulfill(status=200, headers=OPEN, content_type="application/geo+json", body=body)


def middle(page):
    """Tap the middle of the map."""
    page.touchscreen.tap(195, 422)
    page.wait_for_selector("#card:not([hidden]) .ref")
    return page.inner_text("#card")


def kept(page, kind):
    """Which stores hold tiles of this kind."""
    return page.evaluate("""async kind => { const out = [];
        for (const k of await caches.keys()) if ((await (await caches.open(k)).keys()).some(r => new URL(r.url).pathname.startsWith(`/tile/${kind}/`))) out.push(k);
        return out; }""", kind)


def test_layers_switch_on_draw_and_are_remembered():
    """Against the real servers."""
    with phone() as (_, page):
        look(page)
        switch(page)
        assert on(page) == ["false"] * 3
        assert page.evaluate("['way', 'dig-fill', 'ground'].every(l => waymark.map.getLayoutProperty(l, 'visibility') === 'none')")
        switch(page, "ways", "digs", "ground")
        assert on(page) == ["true"] * 3
        drawn(page, "way")
        drawn(page, "dig-fill", "dig-line")
        page.wait_for_function("waymark.map.areTilesLoaded()", timeout=30000)
        page.wait_for_timeout(500)
        assert page.evaluate("waymark.map.getSource('digs').getData().then(d => d.features.length)") > 100, "every shape, not one"
        assert kept(page, "ground") == ["waymark-layers-seen"], "kept apart, so they cannot push the walking map out"
        assert kept(page, "digs") == ["waymark-layers-seen"]
        assert page.is_hidden("#toast")
        page.reload()
        page.wait_for_function("window.waymark && waymark.map.loaded()")
        drawn(page, "way")
        drawn(page, "dig-fill", "dig-line")
        switch(page)
        assert on(page) == ["true"] * 3
        switch(page, "ways", "digs", "ground")
        page.wait_for_function("!waymark.map.queryRenderedFeatures({ layers: ['way', 'dig-fill', 'dig-line'] }).length")
        assert page.problems == []


def test_everything_seen_still_shows_with_no_signal():
    with phone() as (ctx, page):
        page.evaluate("navigator.serviceWorker.ready")
        look(page)
        switch(page, "digs", "ground")
        drawn(page, "dig-fill", "dig-line")
        page.wait_for_function("waymark.map.areTilesLoaded()", timeout=30000)
        page.wait_for_timeout(500)
        ctx.set_offline(True)
        page.reload()
        page.wait_for_function("window.waymark")
        drawn(page, "dig-fill", "dig-line")
        switch(page, "ways")
        drawn(page, "way")
        assert page.is_hidden("#toast")
        assert "did not load" not in note(page, "digs") + note(page, "ground")


def scan(grey):
    """A picture as the ground server would send it: one flat grey where it has nothing, or rough ground."""
    im = Image.effect_noise((1024, 1024), 60) if grey == "rough" else Image.new("L", (1024, 1024), grey)
    out = io.BytesIO()
    im.save(out, "JPEG", optimize=True)
    return out.getvalue()


def picture(page):
    """The map alone, once two looks a second apart are the same."""
    last = None
    for _ in range(20):
        page.wait_for_function("waymark.map.loaded() && waymark.map.areTilesLoaded()", timeout=30000)
        now = Image.open(io.BytesIO(page.screenshot(clip={"x": 0, "y": 60, "width": 300, "height": 560}))).convert("RGB")
        if now == last:
            return now
        last = now
        page.wait_for_timeout(1000)
    raise AssertionError("the map never settled")


@pytest.mark.parametrize(("sent", "shows"), [("the real server", False), (0, False), (249, False), ("rough", True)])
def test_bare_ground_changes_the_map_only_where_there_is_a_scan(sent, shows):
    with phone() as (ctx, page):
        if sent != "the real server":
            body = scan(sent)
            ctx.route(GROUND, lambda r: r.fulfill(status=200, headers=OPEN, content_type="image/jpeg", body=body))
        look(page, at=WALES, zoom=12)
        before = picture(page)
        switch(page, "ground")
        page.click("#card .x")
        after = picture(page)
        assert kept(page, "ground") == ["waymark-layers-seen"], "the server was asked"
        most = max(high for _, high in ImageChops.difference(before, after).getextrema())
        assert (most > 40) if shows else (most <= 2)
        assert page.problems == []


def test_a_tap_names_the_path():
    with phone() as (_, page):
        switch(page, "ways")
        look(page, zoom=15.5)
        drawn(page, "way")
        spot = page.evaluate("""() => { const m = waymark.map;
            for (let y = 330; y < 620; y += 6) for (let x = 30; x < 360; x += 6) if (m.queryRenderedFeatures([x, y], { layers: ['way'] }).length) return [x, y]; }""")
        assert spot, "a path is in view"
        page.touchscreen.tap(*spot)
        page.wait_for_selector("#card .ref")
        assert re.search(r"Public (footpath|bridleway|byway) \d+/\d+, \w+", page.inner_text("#card"))
        assert page.problems == []


def test_a_tap_says_what_is_buried():
    with phone() as (ctx, page):
        ctx.route(DIGS, send(square()))
        look(page)
        switch(page, "digs")
        drawn(page, "dig-fill")
        text = middle(page)
        assert "Round barrow" in text
        assert "Iron Age, Roman · ditch · seen as a cropmark" in text
        assert page.get_attribute("#card a", "href") == RECORD
        assert "TL 4" in text, "the place is still named"
        assert page.problems == []


@pytest.mark.parametrize("link", [None, "javascript:alert(1)", "https://gisportal.historicengland.org.uk/portal/sharing/rest/content/items/1/data"])
def test_only_a_real_record_is_linked(link):
    with phone() as (ctx, page):
        ctx.route(DIGS, send(square(her_link_1=link, HE_URL1=link, MONUMENT_TYPE="<img src=x>", PERIOD=None, EVIDENCE_1="NONE GIVEN")))
        look(page)
        switch(page, "digs")
        drawn(page, "dig-fill")
        text = middle(page)
        assert "<img src=x>" in text
        assert "Date not known · ditch" in text
        assert "none given" not in text.lower()
        assert not page.query_selector("#card a, #card img")


def test_a_crowded_square_arrives_whole():
    with phone() as (ctx, page):
        def answer(r):
            later = "resultOffset=0" not in r.request.url
            send(square((HARSTON[0] + (0.002 if later else 0), HARSTON[1]), id=2 if later else 1), more=not later)(r)
        ctx.route(DIGS, answer)
        look(page)
        switch(page, "digs")
        page.wait_for_function("new Set(waymark.map.queryRenderedFeatures({ layers: ['dig-fill'] }).map(f => f.properties.OBJECTID)).size === 2")


def test_a_blank_view_is_explained():
    with phone() as (ctx, page):
        ctx.route(DIGS, send())
        look(page)
        switch(page, "digs")
        page.wait_for_function("document.querySelector('[data-layer=digs] .facts').textContent.includes('Nothing traced')")
        look(page, zoom=11)
        page.wait_for_function("document.querySelector('[data-layer=digs] .facts').textContent.includes('Zoom in')")
        look(page, at=(51.5, -0.12))
        switch(page, "ways")
        page.wait_for_function("document.querySelector('[data-layer=ways] .facts').textContent.includes('Cambridgeshire, copied')")


@pytest.mark.parametrize(("name", "address", "layer"), [("digs", DIGS, "dig-fill"), ("ground", GROUND, None)])
@pytest.mark.parametrize("fault", ["down", "no answer", "an error dressed as an answer"])
def test_a_layer_that_cannot_load_says_so_once(name, address, layer, fault):
    with phone() as (ctx, page):
        asked = []

        def fail(r):
            asked.append(1)
            if fault == "down":
                r.fulfill(status=500, headers=OPEN)
            elif fault == "no answer":
                r.abort()
            else:
                r.fulfill(status=200, headers=OPEN, content_type="application/json", body='{"error":{"code":400,"message":"no"}}')
        ctx.route(address, fail)
        look(page)
        switch(page, name)
        page.wait_for_function("n => document.querySelector(`[data-layer=${n}] .facts`).textContent.includes('did not load')", arg=name)
        assert page.is_hidden("#toast"), "the open card says it, so nothing pops up over the switches"
        page.click("#card .x")
        look(page, at=(52.19, 0.02))
        page.wait_for_selector("#toast:has-text('did not load')")
        page.evaluate("document.getElementById('toast').hidden = true")
        before = len(asked)
        look(page, at=(52.16, 0.05))
        page.wait_for_timeout(700)
        assert len(asked) > before, "it tries again as the map moves"
        assert page.is_hidden("#toast"), "said once, not at every move"
        assert kept(page, name) == [], "a failure is not kept as if it were a map"
        ctx.unroute(address)
        look(page)
        switch(page)
        page.wait_for_function("n => !document.querySelector(`[data-layer=${n}] .facts`).textContent.includes('did not load')", arg=name, timeout=20000)
        if layer:
            drawn(page, "dig-fill", "dig-line")
        assert kept(page, name) == ["waymark-layers-seen"]


def test_switching_off_while_it_is_still_coming():
    with phone() as (ctx, page):
        stuck = Hold(ctx, DIGS)
        look(page)
        switch(page, "digs")
        page.wait_for_timeout(500)
        assert stuck.waiting
        switch(page, "digs")
        stuck.release()
        page.wait_for_timeout(2500)
        assert on(page)[1] == "false"
        assert not page.evaluate("waymark.map.queryRenderedFeatures({ layers: ['dig-fill', 'dig-line'] }).length")
        assert page.is_hidden("#toast")


def test_the_layers_can_be_changed_on_a_walk():
    with phone() as (ctx, page):
        ctx.route(DIGS, send())
        page.click("[data-do=start]")
        go(ctx, page, 52.0925, 0.1540, wait=300)
        switch(page, "ways")
        go(ctx, page, 52.0927, 0.1541, wait=300)
        assert on(page)[0] == "true"
        page.click("#card .x")
        assert "to go" in sheet(page)
        assert page.problems == []


@pytest.mark.parametrize("size", [(320, 568), (844, 390), (1280, 800)])
@pytest.mark.parametrize("maps", [0, 1, 5])
def test_the_switches_fit(size, maps, tmp_path):
    with phone(size=size) as (_, page):
        for i in range(maps):
            add_garden(page, garden(tmp_path, name=f"Garden {i}"))
        if maps:
            page.click("[data-do=library]")
            page.click("#library >> text=Duxford")
        page.click("[data-do=start]")
        switch(page)
        assert not page.evaluate("document.documentElement.scrollWidth > innerWidth")
        rows = page.locator("[role=switch]")
        assert rows.count() == 3 + maps
        for i in range(rows.count()):
            rows.nth(i).scroll_into_view_if_needed()
            b = rows.nth(i).bounding_box()
            assert b["height"] >= 44
            assert b["y"] >= 0
            assert b["y"] + b["height"] <= size[1]
            for x in (b["x"] + 10, b["x"] + b["width"] / 2, b["x"] + b["width"] - 20):
                assert rows.nth(i).evaluate("(row, [x, y]) => row.contains(document.elementFromPoint(x, y))", [x, b["y"] + b["height"] / 2]), "nothing lies over it"


PINK, GREEN = (255, 0, 200), (0, 200, 0)


def garden(folder, colour=PINK, line="", name="Garden &lt;b&gt;map&lt;/b&gt;"):
    """A plain square of one colour as the visitor map of a garden."""
    lat, lon = HARSTON
    square = io.BytesIO()
    Image.new("RGB", (8, 8), colour).save(square, "PNG")
    corners = " ".join(f"{lon + x},{lat + y}" for x, y in [(-0.004, 0.002), (0.004, 0.002), (0.004, -0.002), (-0.004, -0.002)])
    f = folder / "garden.gpx"
    f.write_text(f'''<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"><metadata><name>{name}</name></metadata>{line}
<extensions><picture xmlns="urn:waymark:picture" corners="{corners}">data:image/png;base64,{base64.b64encode(square.getvalue()).decode()}</picture></extensions></gpx>''', encoding="utf-8")
    return str(f)


def add_garden(page, path):
    """Open a drawn map with whatever card is up left as it is."""
    if page.is_visible("#sheet [aria-label=Close]"):
        page.click("#sheet [aria-label=Close]")
    page.click("[data-do=library]")
    page.set_input_files("#file", path)
    page.wait_for_selector("#library", state="hidden")


def shows(page, colour=PINK):
    """Whether the garden is that colour, a little off its middle, with no card over it."""
    if page.is_visible("#card"):
        page.click("#card [aria-label=Close]")
    page.wait_for_timeout(1000)
    x, y = page.evaluate("([lat, lon]) => { const p = waymark.map.project([lon + 0.0005, lat + 0.001]); return [p.x, p.y]; }", list(HARSTON))
    assert page.evaluate("([x, y]) => document.elementFromPoint(x, y).tagName", [x, y]) == "CANVAS"
    seen = Image.open(io.BytesIO(page.screenshot())).convert("RGB").getpixel((int(x), int(y)))
    return all(abs(a - b) < 30 for a, b in zip(seen, colour, strict=True))


def drawn_switches(page):
    if page.is_hidden("[role=switch]"):
        page.click("[aria-label='Map layers']")
    return [(b.inner_text().strip(), b.get_attribute("aria-checked")) for b in page.query_selector_all("[data-layer^=drawn-]")]


def again(page):
    page.reload()
    page.wait_for_function("window.waymark && waymark.map.loaded()")


def test_a_drawn_map_is_a_layer_with_no_route(tmp_path):
    with phone(start=HARSTON) as (_, page):
        before = len(stored(page))
        open_file(page, garden(tmp_path))
        page.wait_for_selector("#library", state="hidden")
        assert shows(page)
        assert page.evaluate("waymark.state().route") is None
        assert len(stored(page)) == before
        assert drawn_switches(page) == [("Garden <b>map</b>", "true")]
        page.click("[data-layer^=drawn-]")
        assert drawn_switches(page) == [("Garden <b>map</b>", "false")]
        assert not shows(page)
        again(page)
        assert not shows(page), "it stays off"
        drawn_switches(page)
        page.click("[data-layer^=drawn-]")
        assert shows(page)
        again(page)
        assert shows(page), "it stays on"
        assert page.problems == []


@pytest.mark.parametrize("card", ["layers", "place"])
def test_adding_a_drawn_map_clears_the_card_that_was_up(tmp_path, card):
    with phone(start=HARSTON) as (_, page):
        page.click("#sheet [aria-label=Close]")
        for colour in (PINK, GREEN):
            switch(page) if card == "layers" else middle(page)
            add_garden(page, garden(tmp_path, colour))
            assert page.is_hidden("#card")
            assert page.locator(".scrub").count() == 0
        assert len(drawn_switches(page)) == 1
        for b in page.query_selector_all("[role=switch]"):
            b.click()
            b.click()
        kept = json.loads(page.evaluate("localStorage.getItem('waymark-layers')"))
        assert kept == [page.get_attribute("[data-layer^=drawn-]", "data-layer")]
        assert page.problems == []


def test_an_open_layers_card_keeps_up_with_the_drawn_maps(tmp_path):
    with phone(start=HARSTON) as (_, page):
        switch(page)
        page.evaluate("""async () => {
            const layers = await import('./layers.js');
            const map = id => ({ id, name: id, src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', corners: [[0, 52.1], [0.1, 52.1], [0.1, 52], [0, 52]] });
            layers.setDrawn([map('drawn-1'), map('drawn-2')]);
            layers.setDrawn([map('drawn-2'), map('drawn-3')]);
            layers.flip('drawn-1');
        }""")
        assert [name for name, _ in drawn_switches(page)] == ["drawn-2", "drawn-3"]
        assert "drawn-1" not in page.evaluate("localStorage.getItem('waymark-layers') || ''")
        page.click("[data-layer=drawn-3]")
        assert [state for _, state in drawn_switches(page)] == ["false", "true"]
        assert page.problems == []


def test_a_newer_drawn_map_takes_the_place_of_the_old_one(tmp_path):
    line = "<trk><trkseg>" + "".join(f'<trkpt lat="{HARSTON[0]}" lon="{HARSTON[1] + i * 0.001}"/>' for i in range(3)) + "</trkseg></trk>"
    with phone(start=HARSTON) as (_, page):
        before = len(stored(page))
        open_file(page, garden(tmp_path))
        page.wait_for_selector("#library", state="hidden")
        assert shows(page)
        page.click("[data-do=library]")
        page.set_input_files("#file", garden(tmp_path, GREEN, line))
        page.wait_for_selector("#library", state="hidden")
        assert shows(page, GREEN)
        assert len(drawn_switches(page)) == 1
        assert len(stored(page)) == before, "a line in the same file is left out"
        assert page.evaluate("localStorage.getItem('waymark-layers')").count("drawn-") == 1
        again(page)
        assert shows(page, GREEN)
        assert page.problems == []
