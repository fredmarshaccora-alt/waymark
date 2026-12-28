"""Walk the whole Duxford route with a pretend GPS, wander off once, and finish."""
import random
import sys

from common import go, phone

OUT = sys.argv[1]
random.seed(4)


def jig():
    return random.uniform(-4, 4) / 111320


with phone() as (ctx, page):
    n = page.evaluate("import('./geo.js').then(g => { const l = waymark.state().route.line; const a = []; for (let s = 0; s <= l.length; s += 18) a.push(g.pointAt(l, s)); a.push(l.pts.at(-1)); return a; })")
    page.click("text=Start")
    worst = 0
    for i, p in enumerate(n):
        go(ctx, page, p["lat"] + jig(), p["lon"] + jig() * 1.6)
        if i == 30:
            page.screenshot(path=f"{OUT}/w1.png")
        if i == 62:  # leave the path for 100 m in whichever direction is clear of the route, then come back
            dx, dy = page.evaluate("p => import('./geo.js').then(g => [[1,0],[0,1],[-1,0],[0,-1]].map(d => [d, g.locate(waymark.state().route.line, { lon: p.lon + d[0] * 100 / 68400, lat: p.lat + d[1] * 100 / 111320 }).off]).sort((a, b) => b[1] - a[1])[0][0])", p)
            before = page.evaluate("said.length")
            for k in (25, 50, 75, 100, 100):
                go(ctx, page, p["lat"] + dy * k / 111320, p["lon"] + dx * k / 68400, wait=250)
            print("off route said:", page.evaluate(f"said.slice({before})"), "sheet:", page.inner_text(".off"))
            page.screenshot(path=f"{OUT}/w2.png")
            page.click("text=Lock for pocket")
            page.wait_for_timeout(200)
            page.screenshot(path=f"{OUT}/w3.png")
            for k in (60, 30, 0, 0):
                go(ctx, page, p["lat"] + dy * k / 111320, p["lon"] + dx * k / 68400, wait=250)
            print("back said:", page.evaluate(f"said.slice({before + 1})"))
            page.mouse.click(200, 300)
            print("pocket ignores a tap:", page.is_visible("#pocket"))
            box = page.locator(".hold").bounding_box()
            page.mouse.move(box["x"] + 40, box["y"] + 20)
            page.mouse.down()
            page.wait_for_timeout(1150)
            page.mouse.up()
            print("unlocked by holding:", page.is_hidden("#pocket"))
        s = page.evaluate("waymark.state().going.s")
        worst = max(worst, abs(s - min(i * 18, 3229)))
    page.wait_for_timeout(400)
    print("worst progress error m:", round(worst))
    print("said:", page.evaluate("said"))
    print("numbers at end:", page.inner_text(".nums").replace("\n", " "))
    page.screenshot(path=f"{OUT}/w4.png")
    page.click("[data-do=finish]")
    page.wait_for_timeout(900)
    go(ctx, page, n[-1]["lat"], n[-1]["lon"], wait=300)
    print("still armed after a new fix:", page.inner_text("[data-do=finish]"))
    page.click("[data-do=finish]")
    page.wait_for_function("waymark.state().route.kind === 'track'")
    page.wait_for_timeout(1200)
    w = page.evaluate("(() => { const b = waymark.state().route.line.box; return waymark.map.project([b[2], b[1]]).x - waymark.map.project([b[0], b[1]]).x; })()")
    print("finished walk fills", round(w / 390 * 100), "% of the width")
    print("saved:", page.inner_text("#sheet").replace("\n", " | "))
    page.screenshot(path=f"{OUT}/w5.png")
    print("problems:", page.problems)
