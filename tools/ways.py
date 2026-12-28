"""Fetch Cambridgeshire's public rights of way into site/ways.json.

The council's map server does not let a web app ask it directly, so the app
carries this dated copy. Run again for a newer one, then tools/stamp.py.
"""
import datetime
import json
import math
import urllib.request
from pathlib import Path

URL = ("https://maps.cambridgeshire.gov.uk/getows.ashx?mapsource=ccc/inspire&service=WFS&VERSION=2.0.0&REQUEST=GetFeature"
       "&TYPENAME=public_rights_of_way&SRSNAME=EPSG:4326&OUTPUTFORMAT=application/json;%20subtype=geojson")
OUT = Path(__file__).parent.parent / "site" / "ways.json"
SLACK = 1  # metres a line may move when points are dropped; the council drew it for 1:10,000


def thin(pts):
    """Drop the points that a straight line passes within SLACK of."""
    across = math.cos(math.radians(pts[0][1])) * 111320
    xy = [(lon * across, lat * 111320) for lon, lat in pts]
    keep = {0, len(pts) - 1}
    spans = [(0, len(pts) - 1)]
    while spans:
        a, b = spans.pop()
        (x1, y1), (x2, y2) = xy[a], xy[b]
        size = (x2 - x1) ** 2 + (y2 - y1) ** 2
        worst, at = SLACK, None
        for i in range(a + 1, b):
            x, y = xy[i]
            t = max(0, min(1, ((x - x1) * (x2 - x1) + (y - y1) * (y2 - y1)) / size)) if size else 0
            off = math.hypot(x - x1 - t * (x2 - x1), y - y1 - t * (y2 - y1))
            if off > worst:
                worst, at = off, i
        if at is not None:
            keep.add(at)
            spans += [(a, at), (at, b)]
    return [[round(v, 5) for v in pts[i]] for i in sorted(keep)]


def main():
    with urllib.request.urlopen(URL, timeout=60) as r:
        found = json.load(r)["features"]
    if len(found) < 4000:
        raise SystemExit(f"Only {len(found)} paths came back, so the old copy is kept")
    features = []
    for f in found:
        p, g = f["properties"], f["geometry"]
        lines = g["coordinates"] if g["type"] == "MultiLineString" else [g["coordinates"]]
        features.append({
            "type": "Feature",
            "properties": {"kind": p["status"].strip() or "Right of way", "no": p["name"].strip(), "parish": p["parish"].strip()},
            "geometry": {"type": "MultiLineString", "coordinates": [thin(line) for line in lines]},
        })
    data = {"type": "FeatureCollection", "copied": datetime.date.today().isoformat(), "features": features}
    OUT.write_text(json.dumps(data, separators=(",", ":")), encoding="utf-8", newline="\n")
    print(f"{len(features)} paths, {OUT.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()
