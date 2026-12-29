# Waymark

A walking map for the phone. Open a GPX route, follow it, record a walk, and save the map for when there is no signal.
Three extra layers switch on over the map: rights of way, buried archaeology and bare ground.
A drawn map, such as a garden's visitor map, can be added as a layer too: open a GPX file that carries the picture and where its corners sit on the ground (`parseDrawn` in `site/geo.js`).
Plain files in `site/`, no build step, no account. Routes and recorded walks stay on the phone.

- After any change in `site/`: `python tools/stamp.py`, or phones keep the old version.
- To take a fresh copy of the rights of way: `python tools/ways.py`, then stamp.
- Tests: `python -m pytest test` (needs pytest and Playwright, and a connection for the map tiles).

Map data © OpenStreetMap contributors, tiles and icons by OpenFreeMap and OpenMapTiles, heights by Mapterhorn.

The extra layers are used under the [Open Government Licence v3](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/):

- Rights of way: © Cambridgeshire County Council, contains Ordnance Survey data © Crown copyright. A dated copy of the
  council's working record, in `site/ways.json`. It is not the legal record.
- Buried archaeology: © Historic England 2026, contains Ordnance Survey data © Crown copyright and database right 2026.
- Bare ground: © Environment Agency copyright and/or database right 2022. All rights reserved.

Drawn with MapLibre GL JS and maplibre-contour. Noto Sans is under the SIL Open Font License. Licence texts sit beside
the files they cover.
