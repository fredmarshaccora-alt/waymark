"""One sharp picture of the main screens for the wiki."""
import io
import pathlib

import common
from common import go
from PIL import Image

shots = []


def snap(page):
    page.wait_for_function("waymark.map.loaded()")
    page.wait_for_timeout(700)
    shots.append(Image.open(io.BytesIO(page.screenshot(scale="device"))).convert("RGB"))


with common.phone(scale=2) as (ctx, page):
    page.wait_for_timeout(5500)
    snap(page)
    pts = page.evaluate("import('./geo.js').then(g => { const l = waymark.state().route.line; const a = []; for (let s = 0; s <= 1120; s += 20) a.push(g.pointAt(l, s)); return a; })")
    page.click("text=Start")
    stop = page.evaluate("waymark.state().route.line.stops.find(w => w.name.startsWith('03')).s")
    for i, p in enumerate(pts):
        go(ctx, page, p["lat"], p["lon"], wait=70)
        if abs(i * 20 - stop) < 10:
            snap(page)
    p = pts[-1]
    for k in (25, 50, 75, 90, 90):
        go(ctx, page, p["lat"] - k / 111320, p["lon"], wait=250)
    snap(page)
    page.click("[data-do=finish]")
    page.click("[data-do=finish]")
    page.wait_for_function("waymark.state().route?.kind === 'track'")
    page.click("[aria-label=Close] >> nth=-1")
    page.evaluate("waymark.map.jumpTo({ center: [-3.0163, 54.5270], zoom: 13.6 })")
    page.wait_for_timeout(1500)
    snap(page)
    page.click("[aria-label='Map layers']")
    for name in ("ways", "digs", "ground"):
        page.click(f"[data-layer={name}]")
    page.click("#card .x")
    page.evaluate("waymark.map.jumpTo({ center: [0.0680, 52.1330], zoom: 15.2 })")
    page.wait_for_timeout(5000)
    snap(page)
w, h = shots[0].size
sheet = Image.new("RGB", (w * len(shots) + 40 * (len(shots) - 1), h), "#fff")
for i, s in enumerate(shots):
    sheet.paste(s, (i * (w + 40), 0))
out = pathlib.Path(__file__).parent.parent / "wiki" / "screens.png"
sheet.save(out, optimize=True)
print(out, sheet.size, page.problems)
common.close()
