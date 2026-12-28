"""Record without a route, resume after a gap, use the compass button, and check small and wide screens."""
import sys

from common import go, phone

OUT = sys.argv[1]
with phone(start=(54.527, -3.018)) as (ctx, page):
    print("far away:", page.inner_text(".facts"))
    page.click("[aria-label=Close]")
    page.click("text=Record")
    for k in range(25):
        go(ctx, page, 54.527 + k * 0.00012, -3.018, wait=70)
    page.wait_for_timeout(1200)
    print("recording:", page.inner_text(".nums").replace("\n", " "))
    page.evaluate("waymark.state().going.pts.at(-1).t -= 400000")
    go(ctx, page, 54.5325, -3.018, wait=300)
    print("after a gap:", page.inner_text(".nums").replace("\n", " "))
    page.click("#me")
    page.evaluate("for (let i = 0; i < 3; i++) window.dispatchEvent(Object.assign(new Event('deviceorientationabsolute'), { absolute: true, alpha: 270 }))")
    page.wait_for_timeout(900)
    print("map turned to face:", round(page.evaluate("waymark.map.getBearing()")), "mode", page.get_attribute("#me", "data-mode"))
    page.screenshot(path=f"{OUT}/n1.png")
    for size, name in (((320, 568), "n2"), ((844, 390), "n3"), ((1280, 800), "n4")):
        page.set_viewport_size({"width": size[0], "height": size[1]})
        page.wait_for_timeout(700)
        print(size, "sideways scroll:", page.evaluate("document.documentElement.scrollWidth > innerWidth"))
        page.screenshot(path=f"{OUT}/{name}.png")
    page.click("[data-do=finish]")
    page.click("[data-do=finish]")
    page.wait_for_function("waymark.state().route?.kind === 'track'")
    page.wait_for_timeout(800)
    print("saved:", page.inner_text("#sheet").replace("\n", " | "))
    print("problems:", page.problems)
