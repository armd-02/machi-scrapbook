<?php
declare(strict_types=1);

final class MapView
{
    public const URI = 'ui://machi-scrapbook/facility-map';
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
  #map { position: relative; height: 300px; overflow: hidden; border-radius: 8px; background: #dbe7e8; }
  #tiles img, .pin { position: absolute; }
  .pin, .number {
    display: grid; place-items: center; width: 24px; height: 24px; flex: 0 0 24px;
    border-radius: 50%; background: #155e75; color: white; font-weight: bold;
  }
  .pin { transform: translate(-50%, -50%); border: 2px solid white; }
  .pin.selected { z-index: 1; background: #9a3412; outline: 2px solid #9a3412; }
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
  <div id="map" role="img" aria-label="施設の位置を示す地図" hidden>
    <div id="tiles"></div>
    <div id="pins"></div>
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
const results = document.querySelector('#results');
const tileSize = 256;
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

function drawMap() {
  const width = map.clientWidth;
  const height = map.clientHeight;
  if (!points.length || !width || !height) return;
  lastMapWidth = width;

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
  const fitHeight = height - 48;
  let zoom = 18;
  while (zoom > 0) {
    const scale = tileSize * 2 ** zoom;
    if ((maxX - minX) * scale <= fitWidth && (maxY - minY) * scale <= fitHeight) break;
    zoom--;
  }
  const tileCount = 2 ** zoom;
  const scale = Math.min(tileSize * tileCount, fitWidth / (maxX - minX), fitHeight / (maxY - minY));
  const tilePixels = scale / tileCount;
  const left = (minX + maxX) * scale / 2 - width / 2;
  const top = (minY + maxY) * scale / 2 - height / 2;

  const images = document.createDocumentFragment();
  for (let y = Math.max(0, Math.floor(top / tilePixels)); y < tileCount && y * tilePixels < top + height; y++) {
    for (let x = Math.floor(left / tilePixels); x * tilePixels < left + width; x++) {
      const image = document.createElement('img');
      image.alt = '';
      image.style.width = image.style.height = tilePixels + 'px';
      image.style.left = (x * tilePixels - left) + 'px';
      image.style.top = (y * tilePixels - top) + 'px';
      const wrappedX = ((x % tileCount) + tileCount) % tileCount;
      image.src = 'https://tile.openstreetmap.org/' + zoom + '/' + wrappedX + '/' + y + '.png';
      images.append(image);
    }
  }
  tiles.replaceChildren(images);

  pins.replaceChildren(...points.map(({pin}, i) => {
    pin.style.left = (xs[i] * scale - left) + 'px';
    pin.style.top = (ys[i] * scale - top) + 'px';
    return pin;
  }));
}

function render(result) {
  const facilities = result.structuredContent?.facilities;
  const rows = [];
  points = [];
  selected = null;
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

  results.replaceChildren(...rows);
  map.hidden = points.length === 0;
  drawMap();
  reportSize();
}

const observer = new ResizeObserver(() => {
  if (map.clientWidth !== lastMapWidth) drawMap();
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
  } else if (initialized && message.method === 'ui/notifications/tool-result') {
    render(message.params ?? {});
  } else if (initialized && message.method === 'ui/resource-teardown' && message.id != null) {
    observer.disconnect();
    window.removeEventListener('message', receive);
    send({id: message.id, result: {}});
  }
  // tool-input is accepted, but this view only needs the tool result.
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
