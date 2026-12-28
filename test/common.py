"""Shared set-up: a phone-sized browser with a pretend GPS, voice and buzzer."""
import contextlib
import functools
import os
import re

from playwright.sync_api import sync_playwright

BASE = os.environ.get("WAYMARK_URL", "http://127.0.0.1:8791/")
GPU = ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"]
HEIGHTS = re.compile(r"https://tiles\.mapterhorn\.com/.*")
MAPS = re.compile(r"https://tiles\.openfreemap\.org/.*")
STUBS = """
window.said = [];
window.buzzed = 0;
Object.defineProperty(window, 'speechSynthesis', { value: { speak: u => u.text && said.push(u.text) } });
navigator.canShare = () => false; // no share sheet on a test machine: use the download route
navigator.vibrate = () => { window.buzzed++; return true; };
const plain = console.error;
console.error = (...a) => plain(...a.map(x => x instanceof Error ? `${x.name}: ${x.message} ${x.stack}` : x));
"""


@functools.cache
def engine():
    return sync_playwright().start()


@functools.cache
def browser():
    return engine().chromium.launch(channel="chromium", args=GPU)


def close():
    browser().close()
    engine().stop()


@contextlib.contextmanager
def phone(grant=True, start=(52.092467, 0.154383), size=(390, 844), scale=1):
    ctx = browser().new_context(
        viewport={"width": size[0], "height": size[1]}, device_scale_factor=scale, has_touch=True, is_mobile=True,
        permissions=["geolocation", "accelerometer", "gyroscope", "magnetometer"] if grant else [], accept_downloads=True,
        geolocation={"latitude": start[0], "longitude": start[1], "accuracy": 6},
    )
    page = ctx.new_page()
    page.set_default_timeout(15000)
    page.problems = []
    page.on("console", lambda m: m.type == "error" and page.problems.append(m.text[:300]))
    page.on("pageerror", lambda e: page.problems.append(f"PAGEERROR {e}"))
    page.on("crash", lambda _: page.problems.append("PAGE CRASHED"))
    page.add_init_script(STUBS)
    page.goto(BASE)
    page.wait_for_function("window.waymark && waymark.state().route && waymark.map.loaded()")
    try:
        yield ctx, page
    finally:
        ctx.close()


class Hold:
    """A signal so poor that no answer comes, until it is let go."""

    def __init__(self, ctx, address):
        self.waiting = []
        self.open = False
        ctx.route(address, self.ask)

    def ask(self, route):
        if self.open:
            route.continue_()
        else:
            self.waiting.append(route)

    def release(self):
        self.open = True
        for route in self.waiting:
            route.continue_()


def go(ctx, page, lat, lon, acc=6, wait=90):
    ctx.set_geolocation({"latitude": lat, "longitude": lon, "accuracy": acc})
    page.wait_for_timeout(wait)


def sheet(page):
    return page.inner_text("#sheet").replace("\n", " | ")


def stored(page):
    """Every route on the phone, read afresh from its storage."""
    return page.evaluate("import('./store.js').then(s => s.listRoutes())")


def saved_tiles(page):
    return page.evaluate("(async () => { let n = 0; for (const k of await caches.keys()) if (k.includes('tiles-saved')) n += (await (await caches.open(k)).keys()).length; return n; })()")


def forget_seen(page):
    """Drop the tiles kept only because they were looked at."""
    page.evaluate("(async () => { await navigator.serviceWorker.ready; for (const k of await caches.keys()) if (k.includes('tiles-seen')) await caches.delete(k); })()")


def ridge(folder):
    """A GPX file of a Lake District ridge with no heights in it."""
    pts = "".join(f'<trkpt lat="{54.527 + i * 0.001:.5f}" lon="{-3.018 + i * 0.0004:.5f}"/>' for i in range(20))
    f = folder / "ridge.gpx"
    f.write_text(f'<?xml version="1.0"?><gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>Ridge &amp; &lt;b&gt;top&lt;/b&gt;</name><trkseg>{pts}</trkseg></trk></gpx>', encoding="utf-8")
    return str(f)


def open_file(page, path):
    page.click("[aria-label=Close]")
    page.click("[data-do=library]")
    page.set_input_files("#file", path)
