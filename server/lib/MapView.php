<?php
declare(strict_types=1);

final class MapView
{
    public const URI = 'ui://machi-scrapbook/facility-map-v6';
    // 旧URIをキャッシュしたクライアント向けの別名
    public const URIS = [self::URI, 'ui://machi-scrapbook/facility-map', 'ui://machi-scrapbook/facility-map-v2', 'ui://machi-scrapbook/facility-map-v3', 'ui://machi-scrapbook/facility-map-v4', 'ui://machi-scrapbook/facility-map-v5'];
    public const MIME_TYPE = 'text/html;profile=mcp-app';

    public static function resource(): array
    {
        return [
            'uri' => self::URI,
            'name' => 'facility-map',
            'title' => '施設検索結果の地図',
            'description' => '検索した施設を地図と一覧で表示します。',
            'mimeType' => self::MIME_TYPE,
            '_meta' => ['ui' => [
                'csp' => [
                    'resourceDomains' => [
                        'https://cdn.jsdelivr.net',
                        'https://tile.openstreetmap.jp',
                        'https://tile.openstreetmap.org',
                        'blob:',
                    ],
                    'connectDomains' => ['https://tile.openstreetmap.jp'],
                ],
                'prefersBorder' => true,
                // claude.ai が描画に必須とする値: sha256(MCPエンドポイントURL) の先頭32文字
                'domain' => '5992106a71e306c12c43e871865daf21.claudemcpcontent.com',
            ]],
        ];
    }

    public const HTML = <<<'HTML'
<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>施設検索結果の地図</title>
<style>
  :root { color-scheme: light dark; font: 15px/1.5 system-ui, sans-serif; }
  body { margin: 0; }
  main { padding: 8px; }
  p { margin: 0 0 8px; }
  #map { position: relative; height: 300px; overflow: hidden; border-radius: 8px; background: #dbe7e8; touch-action: none; cursor: grab; user-select: none; }
  #raster-map, #vector-map { position: absolute; inset: 0; }
  #raster-map:active { cursor: grabbing; }
  #vector-map { visibility: hidden; }
  #vector-map.ready { visibility: visible; }
  .vector-marker.maplibregl-marker { pointer-events: none; }
  .vector-marker > .pin, .vector-marker > .search-center { position: static; transform: none; }
  .vector-marker:has(.selected), .vector-marker:has(.search-center) { z-index: 1; }
  .zoom-controls { position: absolute; z-index: 2; top: 8px; left: 8px; display: grid; gap: 2px; }
  .zoom-controls button { width: 36px; height: 36px; cursor: pointer; font: bold 20px system-ui; }
  #tiles img, .pin { position: absolute; }
  .pin, .number {
    display: grid; place-items: center; width: 24px; height: 24px; flex: 0 0 24px;
    border-radius: 50%; background: #155e75; color: white; font-weight: bold;
  }
  .pin { transform: translate(-50%, -50%); border: 2px solid white; }
  .pin.selected { z-index: 1; background: #9a3412; outline: 2px solid #9a3412; }
  .center-symbol { color: #b91c1c; font-weight: bold; }
  .search-center {
    position: absolute; z-index: 1; transform: translate(-50%, -50%);
    background: white; border-radius: 50%; font-size: 22px; line-height: 1;
    pointer-events: none;
  }
  .legend {
    position: absolute; z-index: 2; top: 8px; right: 8px; padding: 2px 6px;
    border-radius: 4px; background: white; color: #17252b; font-size: 12px;
  }
  .attribution {
    position: absolute; z-index: 2; bottom: 0; right: 0; padding: 1px 4px;
    background: white; color: #17252b; font-size: 11px;
  }
  #results { max-height: 220px; overflow: auto; margin: 0; padding: 0; list-style: none; }
  #results button {
    display: flex; align-items: center; gap: 8px; width: 100%; padding: 8px;
    border: 0; border-bottom: 1px solid GrayText; background: transparent;
    color: inherit; font: inherit; text-align: start; cursor: pointer;
  }
  #results button[aria-pressed="true"] { background: Highlight; color: HighlightText; }
  .details { min-width: 0; overflow-wrap: anywhere; }
  small { display: block; }
</style>
</head>
<body>
<main>
  <p id="status" role="status">検索結果を待っています…</p>
  <div id="map" role="region" aria-label="施設の位置を示す地図" hidden>
    <div id="vector-map"></div>
    <div id="raster-map" hidden>
      <div id="tiles"></div>
      <div id="pins"></div>
      <div class="zoom-controls">
        <button type="button" id="zoom-in" aria-label="拡大">＋</button>
        <button type="button" id="zoom-out" aria-label="縮小">−</button>
      </div>
    </div>
    <span id="legend" class="legend" hidden><span class="center-symbol">◎</span> 検索中心</span>
    <span class="attribution">© OpenStreetMap contributors</span>
  </div>
  <ul id="results" aria-label="施設一覧"></ul>
</main>
<script>
'use strict';

const host = window.parent;
const layout = document.querySelector('main');
const status = document.querySelector('#status');
const map = document.querySelector('#map');
const vectorContainer = document.querySelector('#vector-map');
const rasterContainer = document.querySelector('#raster-map');
const tiles = document.querySelector('#tiles');
const pins = document.querySelector('#pins');
const legend = document.querySelector('#legend');
const results = document.querySelector('#results');
const tileSize = 256;
const maxZoom = 19;
const zoomIn = document.querySelector('#zoom-in');
const zoomOut = document.querySelector('#zoom-out');
const pointers = new Map();
let visibleTiles = new Map();
let camera = null;
let adjusted = false;
let frame = 0;
let hostOrigin = '*';
let initialized = false;
let lastHeight = 0;
let lastMapWidth = 0;
let points = [];
let selected = null;

const mapLibreCdn = 'https://cdn.jsdelivr.net/npm/maplibre-gl@5.6.1/dist/';
const vectorStyle = {
  version: 8,
  glyphs: 'https://tile.openstreetmap.jp/fonts/{fontstack}/{range}.pbf',
  sources: {
    openmaptiles: {
      type: 'vector',
      url: 'https://tile.openstreetmap.jp/data/planet.json',
      maxzoom: 14,
    },
  },
  // Selected layers from community_mapmaker/tiles/osmfj_nopoi.json.
  layers: [
    {
      "id": "background","type": "background",
      "paint": {"background-color": {"stops": [[6,"rgba(252, 247, 229, 1)"],[10,"rgba(252, 247, 229, 1)"],[14,"rgba(246, 241, 229, 1)"],[15,"rgba(246, 241, 229, 1)"]]}}
    },
    {
      "id": "landcover_cropland","type": "fill","source": "openmaptiles","source-layer": "landcover",
      "paint": {"fill-color": "rgba(243, 235, 195, 1)","fill-opacity": {"base": 1,"stops": [[4,1],[8,0]]}},
      "filter": ["all",["==","class","crop"]]
    },
    {
      "id": "landcover_forestland","type": "fill","source": "openmaptiles","source-layer": "landcover",
      "paint": {"fill-color": "rgba(171, 217, 170, 1)","fill-opacity": {"base": 1,"stops": [[4,1],[8,0]]}},
      "filter": ["all",["==","class","forest"]]
    },
    {
      "id": "park_outline","type": "line","source": "openmaptiles","source-layer": "park",
      "paint": {"line-color": "rgba(228, 241, 215, 1)","line-opacity": 1,"line-dasharray": [1,1.5]}
    },
    {
      "id": "landuse_residential","type": "fill","source": "openmaptiles","source-layer": "landuse","maxzoom": 8,
      "paint": {"fill-color": {"base": 1,"stops": [[9,"rgba(233, 227, 210, 0.80)"],[12,"rgba(233, 227, 210, 0.80)"]]}},
      "filter": ["all",["in","class","residential","suburbs","neighbourhood"]]
    },
    {
      "id": "landcover_wood","type": "fill","source": "openmaptiles","source-layer": "landcover",
      "paint": {"fill-color": "hsla(98, 61%, 72%, 0.7)","fill-opacity": 0.4,"fill-antialias": false},
      "filter": ["all",["==","class","wood"]]
    },
    {
      "id": "landcover_grass","type": "fill","source": "openmaptiles","source-layer": "landcover",
      "paint": {"fill-color": "rgba(176, 213, 154, 1)","fill-opacity": 0.3,"fill-antialias": false},
      "filter": ["all",["in","class","farmland","grass"]]
    },
    {
      "id": "landuse_cemetery","type": "fill","source": "openmaptiles","source-layer": "landuse",
      "paint": {"fill-color": "hsl(75, 37%, 81%)"},
      "filter": ["==","class","cemetery"]
    },
    {
      "id": "landuse_hospital","type": "fill","source": "openmaptiles","source-layer": "landuse",
      "paint": {"fill-color": "rgba(249, 225, 220, 1)"},
      "filter": ["==","class","hospital"]
    },
    {
      "id": "landuse_school","type": "fill","source": "openmaptiles","source-layer": "landuse",
      "paint": {"fill-color": "rgb(236,238,204)"},
      "filter": ["==","class","school"]
    },
    {
      "id": "waterway_river","type": "line","source": "openmaptiles","source-layer": "waterway",
      "layout": {"line-cap": "round"},
      "paint": {"line-color": "#a0c8f0","line-width": {"base": 1.2,"stops": [[11,0.5],[20,6]]}},
      "filter": ["all",["==","class","river"],["!=","brunnel","tunnel"],["!=","intermittent",1]]
    },
    {
      "id": "waterway_other","type": "line","source": "openmaptiles","source-layer": "waterway",
      "layout": {"line-cap": "round"},
      "paint": {"line-color": "#a0c8f0","line-width": {"base": 1.3,"stops": [[13,0.5],[20,6]]}},
      "filter": ["all",["!=","class","river"],["!=","brunnel","tunnel"],["!=","intermittent",1]]
    },
    {
      "id": "water","type": "fill","source": "openmaptiles","source-layer": "water",
      "paint": {"fill-color": "rgba(134, 204, 250, 1)"},
      "filter": ["all",["!=","intermittent",1],["!=","brunnel","tunnel"]]
    },
    {
      "id": "water_intermittent","type": "fill","source": "openmaptiles","source-layer": "water",
      "paint": {"fill-color": "rgba(172, 218, 251, 1)","fill-opacity": 0.85},
      "filter": ["all",["==","intermittent",1]]
    },
    {
      "id": "ferry","type": "line","source": "openmaptiles","source-layer": "transportation",
      "layout": {"line-join": "round"},
      "paint": {"line-color": "rgba(108, 159, 182, 1)","line-width": 1.1,"line-dasharray": [2,2]},
      "filter": ["all",["in","class","ferry"]]
    },
    {
      "id": "tunnel_trunk_primary","type": "line","source": "openmaptiles","source-layer": "transportation",
      "layout": {"line-join": "round"},
      "paint": {"line-color": "#fff4c6","line-width": {"base": 1.2,"stops": [[5,0],[7,1],[20,18]]}},
      "filter": ["all",["==","brunnel","tunnel"],["in","class","primary","trunk"]]
    },
    {
      "id": "tunnel_motorway","type": "line","source": "openmaptiles","source-layer": "transportation",
      "layout": {"line-join": "round"},
      "paint": {"line-color": "#ffdaa6","line-width": {"base": 1.2,"stops": [[5,0],[7,1],[20,18]]}},
      "filter": ["all",["==","class","motorway"],["==","brunnel","tunnel"]]
    },
    {
      "id": "tunnel_major_rail","type": "line","source": "openmaptiles","source-layer": "transportation","minzoom": 10,
      "paint": {"line-color": "rgba(107, 107, 107, 0.41)","line-width": {"base": 1.4,"stops": [[12,3],[15,6],[20,10]]}},
      "filter": ["all",["==","brunnel","tunnel"],["in","class","rail"]]
    },
    {
      "id": "road_area_pier","type": "fill","source": "openmaptiles","source-layer": "transportation",
      "paint": {"fill-color": "rgba(246, 241, 229, 1)","fill-antialias": true},
      "filter": ["all",["==","$type","Polygon"],["==","class","pier"]]
    },
    {
      "id": "road_pier","type": "line","source": "openmaptiles","source-layer": "transportation",
      "layout": {"line-cap": "round","line-join": "round"},
      "paint": {"line-color": "rgba(246, 241, 229, 1)","line-width": {"base": 1.2,"stops": [[15,1],[17,4]]}},
      "filter": ["all",["==","$type","LineString"],["in","class","pier"]]
    },
    {
      "id": "road_minor_casing","type": "line","source": "openmaptiles","source-layer": "transportation","minzoom": 12,
      "layout": {"line-cap": "round","line-join": "round"},
      "paint": {"line-color": "rgba(226, 225, 225, 1)","line-width": {"base": 1.2,"stops": [[13,1.5],[14,4],[20,20]]},"line-opacity": {"stops": [[12,0],[12.5,1]]}},
      "filter": ["all",["==","$type","LineString"],["!in","brunnel","bridge","tunnel"],["in","class","minor"],["!=","ramp","1"]]
    },
    {
      "id": "road_secondary_tertiary_casing-copy","type": "line","source": "openmaptiles","source-layer": "transportation",
      "layout": {"line-cap": "round","line-join": "round"},
      "paint": {"line-color": "rgba(195, 189, 187, 1)","line-width": {"base": 1.2,"stops": [[8,1.5],[20,17]]},"line-opacity": 1},
      "filter": ["all",["!in","brunnel","bridge","tunnel"],["in","class","secondary","tertiary"],["!=","ramp",1]]
    },
    {
      "id": "road_trunk_primary_casing","type": "line","source": "openmaptiles","source-layer": "transportation",
      "layout": {"line-cap": "butt","line-join": "round"},
      "paint": {"line-color": "#e9ac77","line-width": {"base": 1.2,"stops": [[5,0.4],[6,0.7],[7,1.75],[20,22]]},"line-opacity": 1},
      "filter": ["all",["!in","brunnel","bridge","tunnel"],["!=","ramp",1],["in","class","primary","trunk"],["!=","ramp",1]]
    },
    {
      "id": "road_motorway_casing","type": "line","source": "openmaptiles","source-layer": "transportation","minzoom": 5,
      "layout": {"line-cap": "butt","line-join": "round"},
      "paint": {"line-color": "#e9ac77","line-width": {"base": 1.2,"stops": [[5,0.4],[6,0.7],[7,1.75],[20,22]]}},
      "filter": ["all",["!in","brunnel","bridge","tunnel"],["==","class","motorway"],["!=","ramp",1]]
    },
    {
      "id": "road_path_pedestrian-copy","type": "line","source": "openmaptiles","source-layer": "transportation","minzoom": 14,
      "layout": {"line-join": "round"},
      "paint": {"line-color": "rgba(211, 198, 186, 0.55)","line-width": {"base": 1.2,"stops": [[14,1],[20,6]]},"line-dasharray": [1,1]},
      "filter": ["all",["==","$type","LineString"],["!in","brunnel","bridge","tunnel"],["in","class","path"]]
    },
    {
      "id": "road_motorway_link","type": "line","source": "openmaptiles","source-layer": "transportation","minzoom": 12,
      "layout": {"line-cap": "round","line-join": "round"},
      "paint": {"line-color": "#fc8","line-width": {"base": 1.2,"stops": [[12.5,0],[13,1.5],[14,2.5],[20,11.5]]}},
      "filter": ["all",["!in","brunnel","bridge","tunnel"],["==","class","motorway"],["==","ramp",1]]
    },
    {
      "id": "road_service_track","type": "line","source": "openmaptiles","source-layer": "transportation",
      "layout": {"line-cap": "round","line-join": "round"},
      "paint": {"line-color": "#fff","line-width": {"base": 1.2,"stops": [[15.5,1],[16,2],[20,7.5]]}},
      "filter": ["all",["!in","brunnel","bridge","tunnel"],["in","class","service","track"]]
    },
    {
      "id": "road_minor","type": "line","source": "openmaptiles","source-layer": "transportation","minzoom": 12,
      "layout": {"line-cap": "round","line-join": "round"},
      "paint": {"line-blur": 1,"line-color": "#fff","line-width": {"base": 1.2,"stops": [[13,1],[14,2.5],[20,18]]},"line-opacity": 1,"line-gap-width": 0},
      "filter": ["all",["==","$type","LineString"],["all",["!in","brunnel","bridge","tunnel"],["in","class","minor"]]]
    },
    {
      "id": "road_secondary_tertiary","type": "line","source": "openmaptiles","source-layer": "transportation",
      "layout": {"line-cap": "round","line-join": "round"},
      "paint": {"line-color": "rgba(245, 245, 243, 1)","line-width": {"base": 1.2,"stops": [[6.5,0],[8,0.5],[20,13]]}},
      "filter": ["all",["!in","brunnel","bridge","tunnel"],["in","class","secondary","tertiary"]]
    },
    {
      "id": "road_trunk_primary","type": "line","source": "openmaptiles","source-layer": "transportation",
      "layout": {"line-cap": "round","line-join": "round"},
      "paint": {"line-color": "#fea","line-width": {"base": 1.2,"stops": [[5,0],[7,1],[20,18]]}},
      "filter": ["all",["!in","brunnel","bridge","tunnel"],["!=","ramp",1],["in","class","primary","trunk"]]
    },
    {
      "id": "road_motorway","type": "line","source": "openmaptiles","source-layer": "transportation","minzoom": 5,
      "layout": {"line-cap": "round","line-join": "round"},
      "paint": {"line-color": {"base": 1,"stops": [[5,"hsl(26, 87%, 62%)"],[6,"#fc8"]]},"line-width": {"base": 1.2,"stops": [[5,0],[7,1],[20,18]]}},
      "filter": ["all",["!in","brunnel","bridge","tunnel"],["==","class","motorway"],["!=","ramp",1]]
    },
    {
      "id": "road_major_rail","type": "line","source": "openmaptiles","source-layer": "transportation","minzoom": 10,
      "paint": {"line-color": "rgba(96, 96, 96, 0.73)","line-width": {"base": 1.4,"stops": [[12,2],[16,4],[20,8]]}},
      "filter": ["all",["!in","brunnel","bridge","tunnel"],["==","class","rail"]]
    },
    {
      "id": "road_major_rail_hatching","type": "line","source": "openmaptiles","source-layer": "transportation","minzoom": 10,
      "paint": {"line-color": "rgba(255, 255, 255, 0.95)","line-width": {"base": 1.4,"stops": [[12,2],[16,4],[20,8]]},"line-opacity": 1,"line-dasharray": [4,4]},
      "filter": ["all",["!in","brunnel","bridge","tunnel"],["==","class","rail"]]
    },
    {
      "id": "building","type": "fill","source": "openmaptiles","source-layer": "building","minzoom": 13,"maxzoom": 14,
      "paint": {"fill-color": "rgba(189, 185, 181, 0.3)","fill-outline-color": {"base": 1,"stops": [[13,"hsla(35, 6%, 79%, 0.32)"],[14,"hsl(35, 6%, 79%)"]]}}
    },
    {
      "id": "building-3d","type": "fill-extrusion","source": "openmaptiles","source-layer": "building","minzoom": 14,
      "paint": {"fill-extrusion-color": "#c8b8a7","fill-extrusion-opacity": 0.45,"fill-extrusion-base": ["number",["get","render_min_height"],0],"fill-extrusion-height": ["number",["get","render_height"],8]},
      "filter": ["all",["!has","hide_3d"]]
    },
    {
      "id": "bridge_minor","type": "line","source": "openmaptiles","source-layer": "transportation",
      "layout": {"line-join": "round"},
      "paint": {"line-color": "#fff","line-width": {"base": 1.2,"stops": [[13.5,0],[14,2.5],[20,18]]},"line-opacity": 1},
      "filter": ["all",["==","brunnel","bridge"],["in","class","minor"]]
    },
    {
      "id": "bridge_secondary_tertiary","type": "line","source": "openmaptiles","source-layer": "transportation",
      "layout": {"line-join": "round"},
      "paint": {"line-color": "rgba(245, 245, 243, 1)","line-width": {"base": 1.2,"stops": [[6.5,0],[8,0.5],[20,13]]}},
      "filter": ["all",["==","brunnel","bridge"],["in","class","secondary","tertiary"]]
    },
    {
      "id": "bridge_trunk_primary","type": "line","source": "openmaptiles","source-layer": "transportation",
      "layout": {"line-join": "round"},
      "paint": {"line-color": "#fea","line-width": {"base": 1.2,"stops": [[5,0],[7,1],[20,18]]}},
      "filter": ["all",["==","brunnel","bridge"],["in","class","primary","trunk"]]
    },
    {
      "id": "bridge_motorway","type": "line","source": "openmaptiles","source-layer": "transportation",
      "layout": {"line-join": "round"},
      "paint": {"line-color": "#fc8","line-width": {"base": 1.2,"stops": [[5,0],[7,1],[20,18]]}},
      "filter": ["all",["==","class","motorway"],["==","brunnel","bridge"],["!=","ramp",1]]
    },
    {
      "id": "bridge_major_rail","type": "line","source": "openmaptiles","source-layer": "transportation","minzoom": 10,
      "paint": {"line-blur": 1,"line-color": "rgba(96, 96, 96, 0.73)","line-width": {"base": 1.4,"stops": [[12,2],[16,4],[20,8]]}},
      "filter": ["all",["==","class","rail"],["==","brunnel","bridge"]]
    },
    {
      "id": "bridge_major_rail_hatching","type": "line","source": "openmaptiles","source-layer": "transportation","minzoom": 10,
      "paint": {"line-blur": 1,"line-color": "rgba(255, 255, 255, 0.78)","line-width": {"base": 1.4,"stops": [[12,2],[16,4],[20,8]]},"line-dasharray": [4,4]},
      "filter": ["all",["==","class","rail"],["==","brunnel","bridge"]]
    },
    {
      "id": "boundary_3","type": "line","source": "openmaptiles","source-layer": "boundary",
      "layout": {"line-join": "round"},
      "paint": {"line-color": "#9e9cab","line-width": {"base": 1,"stops": [[4,0.4],[5,1],[12,1.8]]},"line-dasharray": [5,3]},
      "filter": ["all",["in","admin_level",3,4]]
    },
    {
      "id": "boundary_2_z5-","type": "line","source": "openmaptiles","source-layer": "boundary","minzoom": 5,
      "layout": {"line-cap": "round","line-join": "round"},
      "paint": {"line-color": "hsl(248, 1%, 41%)","line-width": {"base": 1,"stops": [[5,1.2],[12,3]]},"line-opacity": {"base": 1,"stops": [[0,0.4],[4,0.8]]}},
      "filter": ["all",["==","admin_level",2],["==","disputed",0]]
    },
    {
      "id": "station-label","type": "symbol","source": "openmaptiles","source-layer": "poi","minzoom": 11,
      "layout": {"text-font": ["Noto Sans Regular"],"text-size": 14,"text-field": ["coalesce",["get","name:ja"],["get","name"]],"text-anchor": "center","text-offset": [0,0],"text-padding": 2,"text-max-width": 9,"symbol-placement": "point","text-line-height": 2},
      "paint": {"text-color": "#29333b","text-halo-color": "#fff","text-halo-width": 1.5},
      "filter": ["all",["==","class","railway"],["==","subclass","station"]]
    },
    {
      "id": "road_label-ja","type": "symbol","source": "openmaptiles","source-layer": "transportation_name","minzoom": 12,
      "layout": {"text-font": ["Noto Sans Regular"],"text-size": {"base": 1,"stops": [[13,12],[14,13]]},"text-field": ["coalesce",["get","name:ja"],["get","name"]],"text-anchor": "center","text-offset": [0,0.15],"symbol-placement": "line"},
      "paint": {"text-color": "#29333b","text-halo-color": "#fff","text-halo-width": 1.5}
    },
    {
      "id": "place_other-ja","type": "symbol","source": "openmaptiles","source-layer": "place","minzoom": 10,"maxzoom": 24,
      "layout": {"text-font": ["Noto Sans Regular"],"text-size": 12,"text-field": ["coalesce",["get","name:ja"],["get","name"]],"text-max-width": 9,"text-transform": "uppercase","text-letter-spacing": 0.1},
      "paint": {"text-color": "#29333b","text-halo-color": "#fff","text-halo-width": 1.5},
      "filter": ["all",["in","class","hamlet","island","islet","neighbourhood","suburb"]]
    },
    {
      "id": "place_village-ja","type": "symbol","source": "openmaptiles","source-layer": "place",
      "layout": {"text-font": ["Noto Sans Regular"],"text-size": {"base": 1.2,"stops": [[10,10],[15,12]]},"text-field": ["coalesce",["get","name:ja"],["get","name"]],"text-max-width": 8},
      "paint": {"text-color": "#29333b","text-halo-color": "#fff","text-halo-width": 1.5},
      "filter": ["all",["==","class","village"]]
    },
    {
      "id": "place_town-ja","type": "symbol","source": "openmaptiles","source-layer": "place",
      "layout": {"text-font": ["Noto Sans Regular"],"text-size": {"base": 1.2,"stops": [[7,10],[11,12]]},"text-field": ["coalesce",["get","name:ja"],["get","name"]],"text-anchor": "bottom","text-offset": [0,0],"text-max-width": 8},
      "paint": {"text-color": "#29333b","text-halo-color": "#fff","text-halo-width": 1.5},
      "filter": ["all",["==","class","town"]]
    },
    {
      "id": "place_city-ja","type": "symbol","source": "openmaptiles","source-layer": "place","minzoom": 6,
      "layout": {"text-font": ["Noto Sans Regular"],"text-size": {"base": 1.1,"stops": [[7,10],[11,16]]},"text-field": ["coalesce",["get","name:ja"],["get","name"]],"text-anchor": "bottom","text-offset": [0,0],"text-max-width": 8},
      "paint": {"text-color": "#29333b","text-halo-color": "#fff","text-halo-width": 1.5},
      "filter": ["all",["==","class","city"]]
    }
  ],
};
let vectorMap = null;
let vectorMarkers = [];
let vectorTimeout = 0;
let vectorUnavailable = false;
let mapLibreAssets;

function loadMapLibre() {
  const script = document.createElement('script');
  script.src = mapLibreCdn + 'maplibre-gl.js';
  const stylesheet = document.createElement('link');
  stylesheet.rel = 'stylesheet';
  stylesheet.href = mapLibreCdn + 'maplibre-gl.css';
  return Promise.all([script, stylesheet].map(asset => new Promise((resolve, reject) => {
    asset.onload = resolve;
    asset.onerror = reject;
    document.head.append(asset);
  })));
}

function removeVectorMap() {
  clearTimeout(vectorTimeout);
  vectorTimeout = 0;
  vectorMarkers.forEach(marker => marker.remove());
  vectorMarkers = [];
  vectorMap?.remove();
  vectorMap = null;
  vectorContainer.classList.remove('ready');
}

function useRasterMap() {
  vectorUnavailable = true;
  removeVectorMap();
  rasterContainer.hidden = false;
  pins.append(...points.map(({pin}) => pin));
  fitMap();
  drawMap();
}

function fitVectorMap() {
  if (!vectorMap || !points.length || !map.clientWidth) return;
  const {minX, maxX} = longitudeBounds();
  const latitudes = points.map(({lat}) => lat);
  vectorMap.fitBounds([
    [minX * 360 - 180, Math.min(...latitudes)],
    [maxX * 360 - 180, Math.max(...latitudes)],
  ], {padding: 24, maxZoom: 17, duration: 0, pitch: 15});
  lastMapWidth = map.clientWidth;
}

function updateVectorMap() {
  vectorMarkers.forEach(marker => marker.remove());
  vectorMarkers = points.map(({lat, x, pin}) => {
    const element = document.createElement('div');
    element.className = 'vector-marker';
    element.append(pin);
    return new maplibregl.Marker({element}).setLngLat([x * 360 - 180, lat]).addTo(vectorMap);
  });
  vectorMap.resize();
  fitVectorMap();
}

function showMap() {
  if (!points.length) {
    removeVectorMap();
    return;
  }
  if (vectorUnavailable) {
    useRasterMap();
    return;
  }
  if (vectorMap) {
    updateVectorMap();
    return;
  }
  if (vectorTimeout) return;

  vectorTimeout = setTimeout(useRasterMap, 10000);
  mapLibreAssets ??= loadMapLibre();
  mapLibreAssets.then(() => {
    if (vectorUnavailable || !points.length || vectorMap || !vectorTimeout) return;
    vectorMap = new maplibregl.Map({
      container: vectorContainer,
      style: vectorStyle,
      maxZoom,
      maxPitch: 60,
      dragRotate: false,
      pitchWithRotate: true,
      attributionControl: false,
    });
    vectorMap.on('error', useRasterMap);
    vectorMap.on('webglcontextlost', useRasterMap);
    vectorMap.once('load', () => {
      clearTimeout(vectorTimeout);
      vectorTimeout = 0;
      vectorContainer.classList.add('ready');
    });
    vectorMap.on('movestart', event => {
      if (event.originalEvent) adjusted = true;
    });
    vectorMap.addControl(new maplibregl.NavigationControl({showCompass: false}), 'top-left');
    vectorMap.touchZoomRotate.disableRotation();
    updateVectorMap();
  }).catch(() => {
    if (vectorTimeout && !vectorUnavailable) useRasterMap();
  });
}

function send(message) {
  host.postMessage({jsonrpc: '2.0', ...message}, hostOrigin);
}

function reportSize() {
  const height = Math.ceil(layout.getBoundingClientRect().height);
  if (initialized && height !== lastHeight) {
    lastHeight = height;
    send({method: 'ui/notifications/size-changed', params: {height}});
  }
}

function project({lat, lon}) {
  const radians = Math.max(-85.05112878, Math.min(85.05112878, lat)) * Math.PI / 180;
  return {
    x: ((lon + 180) / 360) % 1,
    y: (1 - Math.asinh(Math.tan(radians)) / Math.PI) / 2,
    lat: radians * 180 / Math.PI,
  };
}

function longitudeBounds() {
  // Start just after the largest longitude gap so points across ±180° stay together.
  const longitudes = points.map(point => point.x).sort((a, b) => a - b);
  let start = longitudes[0];
  let largestGap = start + 1 - longitudes.at(-1);
  for (let i = 1; i < longitudes.length; i++) {
    const gap = longitudes[i] - longitudes[i - 1];
    if (gap > largestGap) {
      largestGap = gap;
      start = longitudes[i];
    }
  }
  const xs = points.map(point => point.x < start ? point.x + 1 : point.x);
  return {minX: Math.min(...xs), maxX: Math.max(...xs)};
}

function fitMap() {
  const width = map.clientWidth;
  const height = map.clientHeight;
  if (!points.length || !width || !height) return;

  const {minX, maxX} = longitudeBounds();
  const ys = points.map(point => point.y);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const fitWidth = Math.max(1, width - 48);
  const fitHeight = Math.max(1, height - 48);
  const fitScale = Math.min(tileSize * 2 ** 18, fitWidth / (maxX - minX), fitHeight / (maxY - minY));
  const zoom = Math.floor(Math.log2(fitScale / tileSize));
  camera = {
    x: (minX + maxX) / 2,
    y: (minY + maxY) / 2,
    scale: zoom < 0 ? fitScale : tileSize * 2 ** zoom,
    minScale: Math.min(tileSize, fitScale),
  };
}

function drawMap() {
  if (!camera || map.hidden) return;
  const width = map.clientWidth;
  const height = map.clientHeight;
  if (!width || !height) return;
  lastMapWidth = width;
  const {x: centerX, y: centerY, scale, minScale} = camera;
  const zoom = Math.max(0, Math.min(maxZoom, Math.floor(Math.log2(scale / tileSize))));
  const tileCount = 2 ** zoom;
  const tilePixels = scale / tileCount;
  const left = centerX * scale - width / 2;
  const top = centerY * scale - height / 2;

  const nextTiles = new Map();
  for (let y = Math.max(0, Math.floor(top / tilePixels)); y < tileCount && y * tilePixels < top + height; y++) {
    for (let x = Math.floor(left / tilePixels); x * tilePixels < left + width; x++) {
      const key = zoom + '/' + x + '/' + y;
      let tile = visibleTiles.get(key);
      if (!tile) {
        tile = document.createElement('img');
        tile.alt = '';
        tile.draggable = false;
        const wrappedX = ((x % tileCount) + tileCount) % tileCount;
        tile.src = 'https://tile.openstreetmap.org/' + zoom + '/' + wrappedX + '/' + y + '.png';
        tiles.append(tile);
      }
      tile.style.width = tile.style.height = tilePixels + 'px';
      tile.style.left = (x * tilePixels - left) + 'px';
      tile.style.top = (y * tilePixels - top) + 'px';
      nextTiles.set(key, tile);
    }
  }
  for (const [key, tile] of visibleTiles) {
    if (!nextTiles.has(key)) tile.remove();
  }
  visibleTiles = nextTiles;

  for (const {x, y, pin} of points) {
    const wrappedX = x + Math.round(centerX - x);
    pin.style.left = (wrappedX * scale - left) + 'px';
    pin.style.top = (y * scale - top) + 'px';
  }
  zoomIn.disabled = scale >= tileSize * 2 ** maxZoom;
  zoomOut.disabled = scale <= minScale;
}

function scheduleDraw() {
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    drawMap();
  });
}

function moveMap(from, to, factor = 1) {
  if (!camera) return;
  const width = map.clientWidth;
  const height = map.clientHeight;
  const scale = Math.max(camera.minScale, Math.min(tileSize * 2 ** maxZoom, camera.scale * factor));
  camera.x += (from.x - width / 2) / camera.scale - (to.x - width / 2) / scale;
  camera.y += (from.y - height / 2) / camera.scale - (to.y - height / 2) / scale;
  camera.x = ((camera.x % 1) + 1) % 1;
  camera.y = Math.max(0, Math.min(1, camera.y));
  camera.scale = scale;
  adjusted = true;
  scheduleDraw();
}

function zoomAt(point, factor) {
  moveMap(point, point, factor);
}

function center() {
  return {x: map.clientWidth / 2, y: map.clientHeight / 2};
}

function eventPosition(event) {
  const bounds = map.getBoundingClientRect();
  return {x: event.clientX - bounds.left, y: event.clientY - bounds.top};
}

function gesture() {
  const [first, second] = pointers.values();
  if (!second) return {...first, distance: 0};
  return {
    x: (first.x + second.x) / 2,
    y: (first.y + second.y) / 2,
    distance: Math.hypot(first.x - second.x, first.y - second.y),
  };
}

zoomIn.addEventListener('click', () => zoomAt(center(), 2));
zoomOut.addEventListener('click', () => zoomAt(center(), 0.5));
rasterContainer.addEventListener('wheel', event => {
  if (!camera || !event.deltaY || event.target.closest('.zoom-controls')) return;
  event.preventDefault();
  zoomAt(eventPosition(event), event.deltaY < 0 ? 2 : 0.5);
}, {passive: false});

rasterContainer.addEventListener('pointerdown', event => {
  if (!camera || event.button !== 0 || pointers.size >= 2 || event.target.closest('button')) return;
  rasterContainer.setPointerCapture(event.pointerId);
  pointers.set(event.pointerId, eventPosition(event));
});
rasterContainer.addEventListener('pointermove', event => {
  if (!pointers.has(event.pointerId)) return;
  const before = gesture();
  pointers.set(event.pointerId, eventPosition(event));
  const after = gesture();
  const factor = before.distance && after.distance ? after.distance / before.distance : 1;
  moveMap(before, after, factor);
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  rasterContainer.addEventListener(type, event => pointers.delete(event.pointerId));
}

let toolInput;

function render(result) {
  const facilities = result.structuredContent?.facilities;
  const searchCenter = result.structuredContent?.center ?? toolInput;
  const rows = [];
  points = [];
  selected = null;
  camera = null;
  adjusted = false;
  pointers.clear();
  visibleTiles.clear();
  tiles.replaceChildren();
  pins.replaceChildren();

  if (result.isError) {
    status.textContent = result.content?.find(item => item.type === 'text')?.text || '検索に失敗しました。';
  } else if (!Array.isArray(facilities) || !facilities.length) {
    status.textContent = '該当する施設がありません。';
  } else {
    const total = result.structuredContent.total;
    status.textContent = Number.isInteger(total) && total > facilities.length
      ? `全${total}件中 ${facilities.length}件を表示`
      : `${facilities.length}件の施設`;

    facilities.forEach((facility, index) => {
      const item = document.createElement('li');
      const row = document.createElement('button');
      row.type = 'button';
      const number = document.createElement('span');
      number.className = 'number';
      number.textContent = index + 1;
      const details = document.createElement('span');
      details.className = 'details';
      details.textContent = facility.name || facility.label || '名称なし';
      const subtitle = document.createElement('small');
      subtitle.textContent = [
        facility.label,
        Number.isFinite(facility.distance_m) ? facility.distance_m.toLocaleString('ja-JP') + ' m' : '',
      ].filter(Boolean).join(' · ');
      details.append(subtitle);
      row.append(number, details);
      item.append(row);
      rows.push(item);

      if (!Number.isFinite(facility.lat) || Math.abs(facility.lat) > 90
        || !Number.isFinite(facility.lon) || Math.abs(facility.lon) > 180) {
        row.disabled = true;
        return;
      }
      const pin = document.createElement('span');
      pin.className = 'pin';
      pin.textContent = index + 1;
      points.push({...project(facility), pin});

      row.setAttribute('aria-pressed', 'false');
      row.addEventListener('click', () => {
        selected?.pin.classList.remove('selected');
        selected?.row.setAttribute('aria-pressed', 'false');
        selected = {row, pin};
        pin.classList.add('selected');
        row.setAttribute('aria-pressed', 'true');
      });
    });
  }

  legend.hidden = true;
  if (!result.isError && Number.isFinite(searchCenter?.lat) && Math.abs(searchCenter.lat) <= 90
    && Number.isFinite(searchCenter.lon) && Math.abs(searchCenter.lon) <= 180) {
    const pin = document.createElement('span');
    pin.className = 'search-center center-symbol';
    pin.textContent = '◎';
    pin.setAttribute('aria-hidden', 'true');
    points.push({...project(searchCenter), pin});
    legend.hidden = false;
  }

  results.replaceChildren(...rows);
  map.hidden = points.length === 0;
  showMap();
  reportSize();
}

const observer = new ResizeObserver(() => {
  if (points.length && map.clientWidth !== lastMapWidth) {
    if (vectorMap) {
      vectorMap.resize();
      if (!adjusted) fitVectorMap();
      lastMapWidth = map.clientWidth;
    } else if (vectorUnavailable) {
      if (!adjusted) fitMap();
      drawMap();
    }
  }
  reportSize();
});
observer.observe(layout);

function receive(event) {
  const message = event.data;
  if (event.source !== host || message?.jsonrpc !== '2.0'
    || (hostOrigin !== '*' && event.origin !== hostOrigin)) return;

  if (!initialized && message.id === 'initialize' && message.result) {
    if (event.origin !== 'null') hostOrigin = event.origin;
    initialized = true;
    send({method: 'ui/notifications/initialized'});
    reportSize();
  } else if (initialized && message.method === 'ui/notifications/tool-input') {
    toolInput = message.params?.arguments;
  } else if (initialized && message.method === 'ui/notifications/tool-result') {
    render(message.params ?? {});
  } else if (initialized && message.method === 'ui/resource-teardown' && message.id != null) {
    observer.disconnect();
    removeVectorMap();
    cancelAnimationFrame(frame);
    window.removeEventListener('message', receive);
    send({id: message.id, result: {}});
  }
}

window.addEventListener('message', receive);
send({
  id: 'initialize',
  method: 'ui/initialize',
  params: {
    protocolVersion: '2026-01-26',
    appInfo: {name: 'machi-scrapbook-facility-map', version: '0.1.0'},
    appCapabilities: {},
  },
});
</script>
</body>
</html>
HTML;
}
