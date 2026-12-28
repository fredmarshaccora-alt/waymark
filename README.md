# Waymark

A walking map for the phone. Open a GPX route, follow it, record a walk, and save the map for when there is no signal.
Plain files in `site/`, no build step, no account. Routes and recorded walks stay on the phone.

- After any change in `site/`: `python tools/stamp.py`, or phones keep the old version.
- Tests: start `python test/serve.py`, then run the scripts in `test/` (they need Playwright).

Map data © OpenStreetMap contributors, tiles and icons by OpenFreeMap and OpenMapTiles, heights by Mapterhorn.
Drawn with MapLibre GL JS and maplibre-contour. Noto Sans is under the SIL Open Font License. Licence texts sit beside
the files they cover.
