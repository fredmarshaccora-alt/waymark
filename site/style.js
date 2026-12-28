// The outdoor map. Kinds of path differ by dash pattern, never by colour alone.
const reg = ['Noto Sans Regular'];
const bold = ['Noto Sans Bold'];
const ital = ['Noto Sans Italic'];
const name = ['coalesce', ['get', 'name:en'], ['get', 'name']];
const by = (...stops) => ['interpolate', ['exponential', 1.5], ['zoom'], ...stops];
const cls = (...c) => ['match', ['get', 'class'], c, true, false];
const sub = (...c) => ['match', ['get', 'subclass'], c, true, false];
const halo = { 'text-halo-color': 'rgba(255,255,255,.9)', 'text-halo-width': 1.4 };

const line = (id, layer, filter, paint, extra = {}) => ({
  id, type: 'line', source: 'map', 'source-layer': layer, filter, paint,
  layout: { 'line-cap': 'butt', 'line-join': 'round', ...extra.layout }, ...(extra.minzoom ? { minzoom: extra.minzoom } : {}),
});
const fill = (id, layer, filter, color, extra = {}) => ({
  id, type: 'fill', source: 'map', 'source-layer': layer, ...(filter ? { filter } : {}), paint: { 'fill-color': color, ...extra.paint },
  ...(extra.minzoom ? { minzoom: extra.minzoom } : {}),
});
const solid = ['!=', ['get', 'brunnel'], 'tunnel'];

function road(id, filter, width, colour, minzoom) {
  return [
    line(`${id}-edge`, 'transportation', ['all', filter, solid], { 'line-color': '#7d776c', 'line-width': by(...width.map((v, i) => (i % 2 ? v + 1.6 : v))) }, { minzoom, layout: { 'line-cap': 'round' } }),
    line(id, 'transportation', ['all', filter, solid], { 'line-color': colour, 'line-width': by(...width) }, { minzoom, layout: { 'line-cap': 'round' } }),
  ];
}

export function outdoorStyle(contourUrl, base) {
  const paths = ['all', cls('path'), solid];
  return {
    version: 8,
    glyphs: `${base}fonts/{fontstack}/{range}.pbf`,
    sprite: `${base}sprite/ofm`,
    sources: {
      map: {
        type: 'vector', tiles: ['wm-map://{z}/{x}/{y}'], minzoom: 0, maxzoom: 14,
        attribution: '<a href="https://openfreemap.org">OpenFreeMap</a> <a href="https://www.openmaptiles.org/">© OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      },
      dem: {
        type: 'raster-dem', tiles: ['wm-dem://{z}/{x}/{y}'], tileSize: 512, encoding: 'terrarium', maxzoom: 14,
        attribution: '<a href="https://mapterhorn.com/attribution">© Mapterhorn</a>',
      },
      contours: { type: 'vector', tiles: [contourUrl], minzoom: 11, maxzoom: 15 },
    },
    layers: [
      { id: 'land', type: 'background', paint: { 'background-color': '#fbf9f2' } },
      fill('grass', 'landcover', cls('grass'), '#edf3dc'),
      fill('farm', 'landcover', cls('farmland'), '#faf6e6'),
      fill('built', 'landuse', cls('residential', 'suburb', 'neighbourhood', 'commercial', 'industrial', 'retail'), '#f0ebe2'),
      fill('park', 'park', ['==', ['geometry-type'], 'Polygon'], '#dfeecb', { paint: { 'fill-opacity': 0.45 } }),
      fill('pitch', 'landuse', cls('pitch', 'playground', 'cemetery'), '#dcebc9'),
      fill('wood', 'landcover', cls('wood'), '#cfe3b4'),
      fill('marsh', 'landcover', cls('wetland'), '#dcecea'),
      fill('sand', 'landcover', cls('sand'), '#f6ecc8'),
      {
        id: 'hills', type: 'hillshade', source: 'dem',
        paint: {
          'hillshade-exaggeration': ['interpolate', ['linear'], ['zoom'], 6, 0.35, 12, 0.3, 16, 0.2],
          'hillshade-shadow-color': '#5b5648', 'hillshade-highlight-color': '#ffffff', 'hillshade-accent-color': '#8b8570',
        },
      },
      fill('water', 'water', ['!=', ['get', 'brunnel'], 'tunnel'], '#a9cfe6'),
      line('stream', 'waterway', ['all', cls('stream', 'ditch', 'drain'), solid], { 'line-color': '#2c678f', 'line-width': by(12, 0.6, 16, 2.2) }, { minzoom: 12 }),
      line('river', 'waterway', ['all', cls('river', 'canal'), solid], { 'line-color': '#2c678f', 'line-width': by(8, 0.8, 12, 2, 16, 6) }, { minzoom: 8 }),
      {
        id: 'contour', type: 'line', source: 'contours', 'source-layer': 'contours', filter: ['==', ['get', 'level'], 0],
        paint: { 'line-color': '#b5824c', 'line-opacity': 0.55, 'line-width': 0.7 },
      },
      {
        id: 'contour-main', type: 'line', source: 'contours', 'source-layer': 'contours', filter: ['>', ['get', 'level'], 0],
        paint: { 'line-color': '#a36f38', 'line-opacity': 0.75, 'line-width': 1.3 },
      },
      fill('house', 'building', null, '#d3c9b8', { minzoom: 14, paint: { 'fill-outline-color': '#a99d88' } }),
      line('rail', 'transportation', ['all', cls('rail'), solid], { 'line-color': '#4c4a46', 'line-width': by(9, 0.8, 16, 3) }, { minzoom: 9 }),
      line('rail-ties', 'transportation', ['all', cls('rail'), solid], { 'line-color': '#fff', 'line-width': by(12, 0.8, 16, 1.8), 'line-dasharray': [4, 4] }, { minzoom: 12 }),
      // Farm and forest tracks: two solid edges.
      line('track', 'transportation', ['all', cls('track'), solid], { 'line-color': '#5e5341', 'line-width': by(12, 0.9, 16, 1.6), 'line-gap-width': by(12, 0.6, 16, 3) }, { minzoom: 12 }),
      ...road('lane', ['all', cls('service'), ['!=', ['get', 'service'], 'parking_aisle']], [13, 0.6, 16, 4], '#fff', 13),
      ...road('minor', cls('minor'), [11, 0.7, 14, 3, 17, 11], '#fff', 11),
      ...road('tertiary', cls('tertiary'), [9, 0.7, 14, 4, 17, 13], '#fdf0b4', 9),
      ...road('secondary', cls('secondary'), [8, 0.8, 14, 5, 17, 14], '#f9d98a', 8),
      ...road('primary', cls('primary', 'trunk'), [6, 0.8, 14, 6, 17, 16], '#f0ae74', 6),
      ...road('motorway', cls('motorway'), [5, 1, 14, 7, 17, 18], '#8fb3d9', 5),
      line('path-glow', 'transportation', paths, { 'line-color': '#fff', 'line-opacity': 0.8, 'line-width': by(12, 1.6, 16, 5) }, { minzoom: 12 }),
      // Footpath: short dashes. Bridleway: long dashes. Cycleway: dots. Steps: ladder.
      line('footpath', 'transportation', ['all', paths, ['!', sub('bridleway', 'cycleway', 'steps')]], { 'line-color': '#1f5c3a', 'line-width': by(12, 1, 16, 2.6), 'line-dasharray': [2.4, 1.3] }, { minzoom: 12 }),
      line('bridleway', 'transportation', ['all', paths, sub('bridleway')], { 'line-color': '#1f5c3a', 'line-width': by(12, 1.2, 16, 3), 'line-dasharray': [6, 1.6] }, { minzoom: 12 }),
      line('cycleway', 'transportation', ['all', paths, sub('cycleway')], { 'line-color': '#3a4f86', 'line-width': by(12, 1.2, 16, 3), 'line-dasharray': [1, 1] }, { minzoom: 12 }),
      line('steps', 'transportation', ['all', paths, sub('steps')], { 'line-color': '#333', 'line-width': by(14, 2, 17, 6), 'line-dasharray': [0.35, 0.35] }, { minzoom: 14 }),
      {
        id: 'contour-height', type: 'symbol', source: 'contours', 'source-layer': 'contours', minzoom: 12, filter: ['>', ['get', 'level'], 0],
        layout: { 'symbol-placement': 'line', 'text-field': ['to-string', ['get', 'ele']], 'text-font': reg, 'text-size': 10, 'symbol-spacing': 320 },
        paint: { 'text-color': '#7d5223', ...halo },
      },
      {
        id: 'river-name', type: 'symbol', source: 'map', 'source-layer': 'waterway', minzoom: 12,
        layout: { 'symbol-placement': 'line', 'text-field': name, 'text-font': ital, 'text-size': 12, 'symbol-spacing': 400 },
        paint: { 'text-color': '#2c678f', ...halo },
      },
      {
        id: 'water-name', type: 'symbol', source: 'map', 'source-layer': 'water_name', minzoom: 9, filter: ['==', ['geometry-type'], 'Point'],
        layout: { 'text-field': name, 'text-font': ital, 'text-size': 12, 'text-max-width': 7 },
        paint: { 'text-color': '#2c678f', ...halo },
      },
      {
        id: 'road-name', type: 'symbol', source: 'map', 'source-layer': 'transportation_name', minzoom: 14,
        layout: { 'symbol-placement': 'line', 'text-field': name, 'text-font': reg, 'text-size': by(14, 10.5, 17, 13), 'symbol-spacing': 300 },
        paint: { 'text-color': '#3b3730', ...halo },
      },
      {
        id: 'road-number', type: 'symbol', source: 'map', 'source-layer': 'transportation_name', minzoom: 9, filter: ['all', ['has', 'ref'], cls('motorway', 'trunk', 'primary', 'secondary')],
        layout: { 'symbol-placement': 'line', 'text-field': ['get', 'ref'], 'text-font': bold, 'text-size': 11, 'symbol-spacing': 420, 'text-rotation-alignment': 'viewport' },
        paint: { 'text-color': '#3b3730', ...halo, 'text-halo-width': 2.2 },
      },
      {
        // What a walker looks for: a drink, a loo, a car park, a church to steer by.
        id: 'places', type: 'symbol', source: 'map', 'source-layer': 'poi', minzoom: 14,
        filter: ['any', cls('beer', 'bar', 'cafe', 'toilets', 'parking', 'place_of_worship', 'campsite', 'castle', 'drinking_water', 'picnic_site', 'monument', 'attraction', 'museum'), sub('viewpoint', 'pub', 'station', 'drinking_water', 'toilets')],
        layout: {
          'icon-image': ['match', ['get', 'subclass'], 'pub', 'beer_11', 'viewpoint', 'mountain_11', 'station', 'railway_11', ['concat', ['get', 'class'], '_11']],
          'icon-size': 1.15,
          'text-field': ['step', ['zoom'], '', 15, ['match', ['get', 'class'], ['parking'], '', name]],
          'text-font': reg, 'text-size': 11, 'text-anchor': 'top', 'text-offset': [0, 0.75], 'text-max-width': 8, 'text-optional': true,
          'symbol-sort-key': ['coalesce', ['get', 'rank'], 50],
        },
        paint: { 'text-color': '#4a3f30', ...halo },
      },
      {
        id: 'peak', type: 'symbol', source: 'map', 'source-layer': 'mountain_peak', minzoom: 10,
        layout: {
          'icon-image': 'triangle_11', 'icon-size': 0.9, 'text-font': bold, 'text-size': 11.5, 'text-anchor': 'top', 'text-offset': [0, 0.6],
          'text-field': ['format', name, {}, '\n', {}, ['case', ['has', 'ele'], ['concat', ['to-string', ['get', 'ele']], ' m'], ''], { 'font-scale': 0.9 }],
        },
        paint: { 'text-color': '#3f3322', ...halo },
      },
      {
        id: 'hamlet', type: 'symbol', source: 'map', 'source-layer': 'place', minzoom: 11, filter: cls('hamlet', 'isolated_dwelling', 'suburb', 'quarter', 'neighbourhood'),
        layout: { 'text-field': name, 'text-font': reg, 'text-size': by(11, 11, 15, 14), 'text-max-width': 8 },
        paint: { 'text-color': '#4d463b', ...halo },
      },
      {
        id: 'village', type: 'symbol', source: 'map', 'source-layer': 'place', minzoom: 9, maxzoom: 16, filter: cls('village'),
        layout: { 'text-field': name, 'text-font': bold, 'text-size': by(9, 10.5, 14, 17), 'text-max-width': 8 },
        paint: { 'text-color': '#2f2a22', ...halo },
      },
      {
        id: 'town', type: 'symbol', source: 'map', 'source-layer': 'place', minzoom: 5, maxzoom: 15, filter: cls('town', 'city'),
        layout: { 'text-field': name, 'text-font': bold, 'text-size': by(5, 11, 13, 22), 'text-max-width': 8, 'symbol-sort-key': ['coalesce', ['get', 'rank'], 50] },
        paint: { 'text-color': '#1f1b15', ...halo },
      },
    ],
  };
}
