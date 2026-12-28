"""Open the app at phone size and take pictures of the map at several zooms."""
import sys

from playwright.sync_api import sync_playwright

OUT = sys.argv[1]
with sync_playwright() as p:
    b = p.chromium.launch(channel="chromium", args=["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"])
    ctx = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, has_touch=True, is_mobile=True)
    page = ctx.new_page()
    page.on("console", lambda m: m.type in ("error", "warning") and "ReadPixels" not in m.text and print(m.type, m.text[:300]))
    page.on("pageerror", lambda e: print("PAGEERROR", e))
    page.goto("http://127.0.0.1:8791/")
    page.wait_for_function("window.waymark && waymark.map.loaded() && waymark.state().route", timeout=20000)
    page.wait_for_timeout(1500)
    page.screenshot(path=f"{OUT}/1-first.png")
    page.evaluate("waymark.map.jumpTo({center:[0.1565,52.0928],zoom:16.3})")
    page.wait_for_timeout(2500)
    page.screenshot(path=f"{OUT}/2-close.png")
    page.evaluate("waymark.map.jumpTo({center:[-3.02,54.525],zoom:13})")
    page.wait_for_timeout(4000)
    page.screenshot(path=f"{OUT}/3-lakes.png")
    page.evaluate("waymark.map.jumpTo({center:[0.1,52.2],zoom:9.5})")
    page.wait_for_timeout(2500)
    page.screenshot(path=f"{OUT}/4-far.png")
    b.close()
