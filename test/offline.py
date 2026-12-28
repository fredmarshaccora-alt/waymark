"""Save the map, cut the signal, reopen the app, and carry on a walk after a restart."""
import sys

from common import go, phone

OUT = sys.argv[1]
with phone() as (ctx, page):
    page.click("text=Save map")
    page.wait_for_selector("text=map saved", timeout=30000)
    print("after saving:", page.inner_text("#sheet").replace("\n", " | "))
    print("saved tiles:", page.evaluate("caches.open('tiles-saved').then(async c => { const k = await c.keys(); let b = 0; for (const r of k) b += (await (await c.match(r)).blob()).size; return [k.length, Math.round(b / 1e5) / 10 + ' MB']; })"))
    print("clearing unsaved tiles")
    page.evaluate("navigator.serviceWorker.ready.then(() => caches.delete('tiles-seen'))")
    page.click("text=Start")
    for k in range(6):
        go(ctx, page, 52.092467 + k * 0.00005, 0.154383 - k * 0.00025, wait=200)
    print("walked a little")
    before = page.evaluate("waymark.state().going.pts.length")
    page.wait_for_timeout(300)
    page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
    ctx.set_offline(True)
    page.problems.clear()
    print("reloading")
    page.reload()
    print("reloaded")
    page.wait_for_function("window.waymark && waymark.state().going && waymark.map.loaded()")
    print("no signal, reopened. points kept:", page.evaluate("waymark.state().going.pts.length"), "of", before, "| walking screen:", page.is_visible("[data-do=pocket]"))
    page.wait_for_timeout(1500)
    page.screenshot(path=f"{OUT}/o1.png")
    seen = page.evaluate("['house','minor','footpath','contour'].map(l => [l, waymark.map.queryRenderedFeatures({ layers: [l] }).length])")
    print("drawn with no signal:", seen)
    page.touchscreen.tap(200, 300)
    page.wait_for_selector("#card:not([hidden])")
    print("tap:", page.inner_text("#card").replace("\n", " | "))
    print("problems:", page.problems)
