"""Shared set-up: a phone-sized browser with a pretend GPS, voice and buzzer."""
import contextlib
import os

from playwright.sync_api import sync_playwright

BASE = os.environ.get("WAYMARK_URL", "http://127.0.0.1:8791/")
STUBS = """
window.said = [];
window.buzzed = 0;
Object.defineProperty(window, 'speechSynthesis', { value: { speak: u => u.text && said.push(u.text) } });
navigator.canShare = () => false; // no share sheet on a test machine: use the download route
navigator.vibrate = () => { window.buzzed++; return true; };
"""


@contextlib.contextmanager
def phone(grant=True, start=(52.092467, 0.154383), size=(390, 844), scale=1):
    with sync_playwright() as p:
        b = p.chromium.launch(channel="chromium", args=["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"])
        ctx = b.new_context(
            viewport={"width": size[0], "height": size[1]}, device_scale_factor=scale, has_touch=True, is_mobile=True,
            permissions=["geolocation", "accelerometer", "gyroscope", "magnetometer"] if grant else [], accept_downloads=True,
            geolocation={"latitude": start[0], "longitude": start[1], "accuracy": 6},
        )
        page = ctx.new_page()
        page.set_default_timeout(15000)
        page.problems = []
        page.on("console", lambda m: m.type == "error" and page.problems.append(m.text[:200]))
        page.on("pageerror", lambda e: page.problems.append(f"PAGEERROR {e}"))
        page.add_init_script(STUBS)
        page.goto(BASE)
        page.wait_for_function("window.waymark && waymark.state().route && waymark.map.loaded()")
        page.on("crash", lambda _: print("PAGE CRASHED"))
        yield ctx, page
        b.close()


def go(ctx, page, lat, lon, acc=6, wait=90):
    ctx.set_geolocation({"latitude": lat, "longitude": lon, "accuracy": acc})
    page.wait_for_timeout(wait)
