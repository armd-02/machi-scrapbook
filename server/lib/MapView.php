<?php
declare(strict_types=1);

final class MapView
{
    public const URI = 'ui://machi-scrapbook/facility-map-v2';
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
                'csp' => ['resourceDomains' => ['https://tile.openstreetmap.org']],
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
  #map:active { cursor: grabbing; }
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
    <div id="tiles"></div>
    <div id="pins"></div>
    <div class="zoom-controls">
      <button type="button" id="zoom-in" aria-label="拡大">＋</button>
      <button type="button" id="zoom-out" aria-label="縮小">−</button>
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
  };
}

function fitMap() {
  const width = map.clientWidth;
  const height = map.clientHeight;
  if (!points.length || !width || !height) return;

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
  const ys = points.map(point => point.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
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
map.addEventListener('wheel', event => {
  if (!camera || !event.deltaY || event.target.closest('.zoom-controls')) return;
  event.preventDefault();
  zoomAt(eventPosition(event), event.deltaY < 0 ? 2 : 0.5);
}, {passive: false});

map.addEventListener('pointerdown', event => {
  if (!camera || event.button !== 0 || pointers.size >= 2 || event.target.closest('button')) return;
  map.setPointerCapture(event.pointerId);
  pointers.set(event.pointerId, eventPosition(event));
});
map.addEventListener('pointermove', event => {
  if (!pointers.has(event.pointerId)) return;
  const before = gesture();
  pointers.set(event.pointerId, eventPosition(event));
  const after = gesture();
  const factor = before.distance && after.distance ? after.distance / before.distance : 1;
  moveMap(before, after, factor);
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  map.addEventListener(type, event => pointers.delete(event.pointerId));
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
  pins.append(...points.map(({pin}) => pin));
  fitMap();
  drawMap();
  reportSize();
}

const observer = new ResizeObserver(() => {
  if (points.length && (!camera || map.clientWidth !== lastMapWidth)) {
    if (!adjusted) fitMap();
    drawMap();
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
