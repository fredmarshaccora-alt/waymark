"""Draw the home-screen icon: contour rings with a route running up to a pin."""
from pathlib import Path

from PIL import Image, ImageDraw

OUT = Path(__file__).parent.parent / "site" / "icons"
S = 2048
im = Image.new("RGB", (S, S), "#1b4d3a")
d = ImageDraw.Draw(im)
for i, r in enumerate((880, 690, 500, 320)):
    d.ellipse((1180 - r, 860 - r * 0.8, 1180 + r, 860 + r * 0.8), outline="#5f9479", width=34 if i % 2 else 22)
route = [(500, 1600), (760, 1420), (720, 1160), (1010, 1040), (1180, 800)]
for width, colour in ((150, "#1b4d3a"), (86, "#ffffff")):
    d.line(route, fill=colour, width=width, joint="curve")
    for x, y in route:
        d.ellipse((x - width / 2, y - width / 2, x + width / 2, y + width / 2), fill=colour)
d.ellipse((1180 - 175, 800 - 175, 1180 + 175, 800 + 175), fill="#ffffff")
d.ellipse((1180 - 85, 800 - 85, 1180 + 85, 800 + 85), fill="#1b4d3a")
OUT.mkdir(exist_ok=True)
for size in (180, 192, 512):
    im.resize((size, size), Image.LANCZOS).save(OUT / f"{size}.png", optimize=True)
