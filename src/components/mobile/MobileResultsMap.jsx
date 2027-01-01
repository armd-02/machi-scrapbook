import MapDragHandle from '../MapDragHandle'
import { facilityName, hasFacilityName } from '../../utils/facilityLabels'
import { withMapFallback } from '../MapFallback'
import React, { useCallback, useEffect, useRef } from 'react'
import * as maplibregl from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import { useApp } from '../../context/AppContext'
import { BASEMAP_STYLE } from '../../utils/mapStyle'
import {
  BF_LINE_LAYER_DEF,
  BF_LINE_CASING_LAYER_DEF,
  BF_NODE_LAYER_DEF,
  BF_LINE_HIT_LAYER_DEF,
  BF_NODE_HIT_LAYER_DEF,
  CENTER_SOURCE_ID,
  CENTER_MARKER_RING_DEF,
  CENTER_MARKER_DOT_DEF,
  centerMarkerGeoJSON,
} from '../MapView'
import { barrierFreeToMapGeoJSON } from '../../utils/barrierFreeGeoJSON'
import { useMapHeight } from '../../hooks/useMapHeight'
import { getFacilityIcon, facilityIconUrl } from '../../utils/facilityIcon'
import { hasPhotoSource, resolvePhotoUrl, circularPhotoImageData } from '../../utils/facilityPhotoPins'
import { bookletPinInitial, bookletPinColor, bookletPinImageData } from '../../utils/bookletPins'
import { attachHeadingCone } from '../../utils/mapHeadingCone'

/**
 * (修正) モバイル「一覧」タブ上部の結果マップ。
 *
 * 検索成功後、モバイルは自動で一覧タブへ切り替わるため、検索タブの地図に
 * 戻らなくても検索結果の位置を確認できるようにする。バリアフリー検索でも
 * 自治体モード検索でも、一覧タブに結果マップが表示される。
 *
 * 特性:
 * - 自前の MapLibre マップを生成する（グローバルなマップレジストリ
 *   setMapInstance/getMapInstance には登録しない）。検索タブの地図と
 *   干渉しない。
 * - 操作可能（通常の MapLibre マップ）。ドラッグで移動し、ピンチ・
 *   ホイール・ダブルタップでズームできる。検索結果画面では地図を一覧の
 *   スクロール領域の外に置き、表示領域に収まるよう高さを制限する。
 * - kind='poi'      → 白い円の上に施設アイコンを表示（circle + symbol レイヤ）
 *   kind='barrier_free' → 歩道を線・縁石/案内信号を点として表示
 *   （MapView と同じレイヤ定義・色を使うため、見た目が一致する）
 * - (アイコンピン) kind='poi': アイコン解決は施設カードと同じ getFacilityIcon /
 *   facilityIconUrl（utils/facilityIcon.js）。必要なアイコン画像のみを
 *   map.loadImage + map.addImage で読み込み・登録し、読込に成功したアイコンは
 *   施設アイコンで描画する。未解決・読込失敗の施設は青い点（MapView の
 *   POINT_LAYER_DEF と同じ見たみの circle レイヤ）で描画する。検索タブの地図
 *   （MapView）は従来どおり青い点のまま（アイコン化しない）。
 * - (修正) kind='poi': アイコン・円の背景・フォールバック点のタップで
 *   onMarkerClick(result) プロパティを呼び出す（feature の key（keyOf prop、
 *   既定は type/id）から結果を解決してコールバックに渡す）。一覧タブ側はこれを受け、
 *   対応する施設カードへスクロールして選択状態にする（詳細シートは開かない）。
 *   kind='barrier_free' の線・点も同じコールバックで対応カードへ移動する。
 * - 結果の範囲（extent）に fitBounds でカメラを合わせる。範囲が算出できない
 *   場合は前回の検索 bbox に合わせる。
 * - (修正) MobileShell は全タブを常時マウントし非活性タブに hidden を付けるため、
 *   この結果マップは display:none（幅・高さ0）のまま生成・load されることがある。
 *   その状態で fitBounds を呼ぶと 0サイズ前提でカメラが決まり、表示時に結果範囲
 *   と合わない。そのためコンテナのサイズを ResizeObserver で監視し、fitBounds は
 *   コンテナに実際の表示サイズ（幅・高さとも0より大）があるときだけ行う。隠れて
 *   いる間はソースへ setData だけ行いフィットを保留し、0サイズ→表示サイズへ遷移
 *   したとき（タブ表示・折りたたみ展開など）に map.resize() と保留フィットを実行
 *   する。表示サイズ同士の変化（高さドラッグ等）では resize() のみで再フィット
 *   しない。POI・バリアフリー両 kind で同じ挙動。
 *   （表示/非表示の既定は「表示」。実ブラウザでは ResizeObserver の初期コールバック
 *   が map の 'load' より前に必ず発火し、実際の表示状態を反映するため、非表示の
 *   まま生成・load された場合も 'load' 時点で非表示として正しく判定される。）
 * - kind は props で固定し、kind 変化時は親側がコンポーネントを
 *   再生成（remount）させることで、ソース/レイヤの入れ替えロジックを
 *   単純化する。
 * - 地図の高さを地図下のドラッグハンドルで変更できる（検索タブの地図と同じ
 *   useDraggableHeight）。範囲は160〜480px。既定の高さ・保存キーは kind で分ける:
 *   （heightStorageKey prop が指定されていればそれを優先する。メモ帳一覧の
 *   メモマップは mapHeight.memocho を使い、結果マップの高さと独立させる）:
 *   kind='poi' → 既定200px・キー mapHeight.results（従来どおり）
 *   kind='barrier_free' → 既定320px・キー mapHeight.resultsBf（POI地図のキーとは
 *   独立するため、POI側で小さくした高さがバリアフリー地図に引き継がれない）
 *   高さ変更は localStorage に保存され、再マウント時も読み戻す。ドラッグに合わせて
 *   map.resize() を呼ぶ。
 */

const POI_SOURCE_ID = 'results'
const BF_SOURCE_ID = 'barrier-free'
// MapView と同一のソースID（'results' / 'barrier-free'）を使い、
// レイヤ定義（MapView 由来）をそのまま再利用する

// 初期ソースの空データ（MapView の EMPTY_FC と同じ形状）
const EMPTY_FC = { type: 'FeatureCollection', features: [] }
// 初期カメラのデフォルト（MapView と同じ: 大阪・デフォルトズーム）
const DEFAULT_CENTER = [135.5023, 34.6937]
const DEFAULT_ZOOM = 12


// 通常はズーム16まで。近接した検索結果がある場合は最大19まで拡大を許す。
const FIT_OPTIONS = { padding: 24, maxZoom: 16, duration: 0 }
const MAX_DENSE_ZOOM = 19
const SELECTED_POI_MIN_ZOOM = 17
const MARKER_DIAMETER_PX = 44
const WORLD_SIZE_AT_FIT_ZOOM = 512 * 2 ** FIT_OPTIONS.maxZoom

// 結果マップの高さの保存キー（検索タブの mapHeight.mobile とは独立）
const RESULTS_MAP_HEIGHT_KEY = 'mapHeight.results'
// (修正) バリアフリー結果マップ専用の高さ保存キー（POI地図のキーとは独立）
const BF_RESULTS_MAP_HEIGHT_KEY = 'mapHeight.resultsBf'

// (写真ピン) 写真の取得元がある施設ピンは、施設カードの写真（image /
// wikimedia_commons / wikidata P18 / wikipedia）を丸く切り抜いたアイコンピンで
// 表示する（2026-12-18 ユーザー依頼）。写真が無い・取得失敗の pins は従来の
// 種別アイコン（poi-icon レイヤの properties.icon）のまま。
// 写真解決は1施設あたりAPI通信（wikidata/commons）＋画像ダウンロードを伴うため、
// 解決対象は「表示範囲内のピン」に限し、さらに1_viewで最大 PHOTO_PIN_LIMIT 件まで
// （2026-12-18 ユーザー追記: 最大1,000ピン分の一括取得はしない）。範囲外・上限外の
// ピンは moveend 時の更新（refreshPhotoPins）で順次解決する。
const PHOTO_PIN_LIMIT = 120
// 丸アイコンは名目64pxで登録し、Retina向けに2倍のpxで ImageData を作る。
const PHOTO_PIN_SIZE = 64
const PHOTO_PIN_RATIO = 2
// (冊子ピン) 冊子ピンの丸アイコン（テーマ色の円＋所有者名の頭文字・
// 2026-12-18 ユーザー依頼）も同じ表示サイズで登録する（bookletPins.js）
const BOOKLET_PIN_SIZE = PHOTO_PIN_SIZE
const BOOKLET_PIN_RATIO = PHOTO_PIN_RATIO

const POI_BACKGROUND_RADII = [14, 17, 20]
const photoAwareIconSize = (radius, facilitySize) =>
  ['case', ['boolean', ['get', 'hasPhoto'], false], (2 * radius) / PHOTO_PIN_SIZE, facilitySize]
const [smallRadius, mediumRadius, largeRadius] = POI_BACKGROUND_RADII

const HAS_POI_ICON = ['!=', ['get', 'icon'], '']
const POI_CLUSTER_LAYER = 'poi-cluster'
const POI_CLUSTER_FILTER = ['has', 'point_count']
const POI_CLUSTER_COUNT = {
  id: 'poi-cluster-count',
  type: 'symbol',
  source: POI_SOURCE_ID,
  filter: POI_CLUSTER_FILTER,
  layout: {
    'text-field': ['to-string', ['get', 'point_count']],
    'text-font': ['Noto Sans Regular'],
    'text-size': 13,
    'text-allow-overlap': true,
  },
  paint: { 'text-color': '#ffffff' },
}

// コミュニティマップメーカーと同じく、施設アイコンの下に白い円を重ねる。
const POI_BACKGROUND_LAYER_DEF = {
  id: 'poi-background',
  type: 'circle',
  source: POI_SOURCE_ID,
  filter: HAS_POI_ICON,
  paint: {
    'circle-radius': ['step', ['zoom'], smallRadius, 16, mediumRadius, 17, largeRadius],
    'circle-color': '#ffffff',
    'circle-stroke-color': '#bfbfe1',
    'circle-stroke-width': 2,
  },
}

// (アイコンピン) properties.icon が空でない（= 画像の登録に成功した）機能を
// 施設アイコンで描画する。アイコン画像は buildPoiIconGeoJSON が
// map.loadImage + map.addImage で読み込み・登録する（アイコンの出典は
// facilityIcon.js のコメントを参照）。
const POI_ICON_LAYER_DEF = {
  id: 'poi-icon',
  type: 'symbol',
  source: POI_SOURCE_ID,
  filter: HAS_POI_ICON,
  layout: {
    'icon-image': ['get', 'icon'],
    'icon-size': ['step', ['zoom'], photoAwareIconSize(smallRadius, 0.25),
      16, photoAwareIconSize(mediumRadius, 0.3125),
      17, photoAwareIconSize(largeRadius, 0.375)],
    'icon-allow-overlap': true,
  },
}

// (フォールバック) properties.icon が空（= アイコン未解決・画像読込失敗）の
// 機能を青い点として描画する。検索タブの点レイヤ（MapView の POINT_LAYER_DEF）
// と同じ見た目で、従来から結果マップに表示されていた点を引き継ぐ。
const POI_FALLBACK_LAYER_DEF = {
  id: 'poi-fallback',
  type: 'circle',
  source: POI_SOURCE_ID,
  filter: ['==', ['get', 'icon'], ''],
  paint: {
    'circle-radius': 6,
    'circle-color': '#2563eb',
    'circle-stroke-width': 2,
    'circle-stroke-color': '#ffffff',
  },
}

// (店名ラベル) 拡大時（ズーム16以上）にピンの下へ施設名を表示する。
// 選択中はズームによらず表示する（下の SELECTED_POI_LABEL）。
const POI_LABEL_LAYER_DEF = {
  id: 'poi-label',
  type: 'symbol',
  source: POI_SOURCE_ID,
  minzoom: 16,
  filter: ['!=', ['get', 'name'], null],
  layout: {
    'text-field': ['get', 'name'],
    'text-font': ['Noto Sans Regular'],
    'text-size': 11,
    'text-offset': [0, 1.6],
    'text-anchor': 'top',
    'text-max-width': 8,
  },
  paint: {
    'text-color': '#44403c',
    'text-halo-color': 'rgba(255, 253, 247, 0.9)',
    'text-halo-width': 1.5,
  },
}
const SELECTED_POI_LABEL = {
  ...POI_LABEL_LAYER_DEF,
  id: 'poi-selected-label',
  minzoom: 0,
  layout: { ...POI_LABEL_LAYER_DEF.layout, 'text-size': 12, 'text-allow-overlap': true },
  paint: { ...POI_LABEL_LAYER_DEF.paint, 'text-color': '#1d4ed8' },
}

// 選択中の背景とアイコンを通常のピンより手前に重ねる。
const SELECTED_POI_BACKGROUND = {
  ...POI_BACKGROUND_LAYER_DEF,
  id: 'poi-selected-background',
  paint: {
    ...POI_BACKGROUND_LAYER_DEF.paint,
    'circle-color': '#93c5fd',
    'circle-stroke-color': '#2563eb',
  },
}
const SELECTED_POI_ICON = { ...POI_ICON_LAYER_DEF, id: 'poi-selected-icon' }
const SELECTED_BF_LINE = {
  ...BF_LINE_LAYER_DEF,
  id: 'bf-selected-line',
  // (#xx) 選択ハイライトはスロープの gradient 排除とは独立し、選んだ線（どんな種別でも）を強調する
  filter: ['==', ['get', 'kind'], 'way'],
  layout: { 'line-cap': 'round', 'line-join': 'round' },
  paint: { 'line-color': '#2563eb', 'line-width': 8 },
}
const SELECTED_BF_NODE = {
  ...BF_NODE_LAYER_DEF,
  id: 'bf-selected-node',
  paint: {
    'circle-radius': 9,
    'circle-color': '#93c5fd',
    'circle-stroke-color': '#2563eb',
    'circle-stroke-width': 2,
  },
}
function selectedKeyFilter(selection) {
  return ['==', ['get', 'key'], selection?.key ?? '']
}
// (bf-way-bundle) 選択＋束ねのハイライトフィルタ。highlightKeys は選択と合わせて
// 強調する feature キーの配列（束ねカードの構成ウェイ wayIds）。キーが1つなら
// selectedKeyFilter と同じ式、複数なら 'in' 式。空なら空キーに一致させ何も強調しない。
function selectionHighlightFilter(selection, highlightKeys) {
  // 重複キーは除く（選択中のウェイが束ねの構成ウェイと同じキーになり得る）
  const keys = new Set()
  if (selection?.key) keys.add(selection.key)
  if (Array.isArray(highlightKeys)) for (const k of highlightKeys) if (k) keys.add(k)
  if (keys.size === 0) return ['==', ['get', 'key'], '']
  if (keys.size === 1) return ['==', ['get', 'key'], [...keys][0]]
  return ['in', ['get', 'key'], ['literal', [...keys]]]
}

// (冊子ポリゴン) 公開マップの冊子モード: 各冊子の凸包（Polygon）・収載施設2件の
// 線（LineString）・1件の点（Point）をテーマ色（properties.color）で描く。
// 涂りは半透明、輪郭はテーマ色（bookletPolygons.js 参照）。
const BOOKLET_SOURCE_ID = 'booklet-polygons'
const BOOKLET_FILL_LAYER_DEF = {
  id: 'booklet-polygon-fill',
  type: 'fill',
  source: BOOKLET_SOURCE_ID,
  paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.15 },
}
const BOOKLET_LINE_LAYER_DEF = {
  id: 'booklet-polygon-line',
  type: 'line',
  source: BOOKLET_SOURCE_ID,
  layout: { 'line-cap': 'round', 'line-join': 'round' },
  paint: { 'line-color': ['get', 'color'], 'line-width': 2 },
}
const BOOKLET_POINT_LAYER_DEF = {
  id: 'booklet-polygon-point',
  type: 'circle',
  source: BOOKLET_SOURCE_ID,
  filter: ['==', ['geometry-type'], 'Point'],
  paint: {
    'circle-radius': 5,
    'circle-color': ['get', 'color'],
    'circle-opacity': 0.6,
    'circle-stroke-color': ['get', 'color'],
    'circle-stroke-width': 2,
  },
}
const BOOKLET_CLICKABLE_LAYERS = [
  BOOKLET_FILL_LAYER_DEF.id, BOOKLET_LINE_LAYER_DEF.id, BOOKLET_POINT_LAYER_DEF.id,
]

// 座標が現在の地図範囲（LngLatBounds形式）内か。実MapLibre（_sw/_ne）と
// テストモック（_southWest/_northEast）両方の形式を読む。
function isLngLatInBounds(bounds, lon, lat) {
  const sw = bounds?._southWest ?? bounds?._sw
  const ne = bounds?._northEast ?? bounds?._ne
  if (!sw || !ne) return false
  return lon >= sw.lng && lon <= ne.lng && lat >= sw.lat && lat <= ne.lat
}

// (ピースB) panSelectionOnlyWhenOffscreen のとき、点選択でピンが既に地図範囲内に
// いるならカメラを動かさない（false なら従来どおり常にフォーカスする）。
function shouldFocusSelection(map, selection, panOnlyWhenOffscreen) {
  if (selection?.centerOnly || !panOnlyWhenOffscreen) return true
  if (
    selection?.geometry == null &&
    Number.isFinite(selection?.lon) && Number.isFinite(selection?.lat) &&
    isLngLatInBounds(map.getBounds?.(), selection.lon, selection.lat)
  ) {
    return false
  }
  return true
}

function focusSelection(map, selection) {
  const geometry = selection?.geometry
  if (geometry?.type === 'LineString') {
    const extent = extentOfGeoJSON({ features: [{ geometry }] })
    if (extent) {
      map.fitBounds([[extent.west, extent.south], [extent.east, extent.north]], {
        padding: 24, maxZoom: 18, duration: 350
      })
    }
    return
  }
  const [lon, lat] = geometry?.coordinates ?? [selection?.lon, selection?.lat]
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return
  if (selection?.centerOnly) {
    map.panTo([lon, lat], { duration: 400 })
    return
  }
  map.easeTo({ center: [lon, lat], zoom: Math.max(map.getZoom(), SELECTED_POI_MIN_ZOOM) })
}

// (修正) maplibre-gl v6 の map.loadImage(url) は Promise 専用API
// （旧バージョンの loadImage(url, cb) コールバック形式は廃止）。戻り値は
// { data } 形で、data が HTMLImageElement | ImageBitmap
const loadImageAsync = async (map, url) => {
  const res = await map.loadImage(url)
  return res.data
}

// (写真ピン) 写真ピン候補を結果から取り出す。
// - 表示範囲内（bounds 指定時）のピンだけ（2026-12-18 ユーザー追記）
// - 上限 PHOTO_PIN_LIMIT 件まで（大量ピン時のAPI通信・アイコンアトラス確保
//   を抑えるため。範囲外は moveend 更新で順次解決される）
// - 冊子ピン（type='booklet'）は指示どおり対象外（冊子ピンは従来どおり）
export function photoPinCandidates(results, bounds) {
  const out = []
  for (const r of results || []) {
    if (out.length >= PHOTO_PIN_LIMIT) break
    if (r.bf || r.type === 'booklet' || r.lat == null || r.lon == null) continue
    if (!hasPhotoSource(r.tags)) continue
    if (bounds && !isLngLatInBounds(bounds, r.lon, r.lat)) continue
    out.push(r)
  }
  return out
}

// (写真ピン) 候補ピンの丸写真アイコンをマップへ登録する。
// - loads（key → 画像名のPromise）: 読み込み中・完了を兼ねる重複排除キャッシュ。
//   解決済みの画像名は解決のたびに resolved（key → 画像名・同期参照用）へ書き戻す。
//   buildPoiIconGeoJSON は resolved を同期に読むため、写真の通信完了を待って
//   ピン全体が描画遅れしない（pins はまず種別アイコンで即表示され、写真が
//   届いたピンから順に onResolved → 再描画で切り替わる）。
// - 登録済み key はスキップし、新規追加数を返す（呼び出し側は「新規が無ければ
//   更新不要」と判定できる）。
function ensurePhotoPins(map, candidates, loads, resolved, onResolved) {
  let added = 0
  for (const r of candidates) {
    const key = `${r.type}/${r.id}`
    if (loads.has(key)) continue
    added++
    // MapLibre の画像名に使える安全な文字列に整形する
    const name = `photo-${key.replace(/[^0-9A-Za-z_-]/g, '-')}`
    loads.set(key, resolvePhotoUrl(key, r.tags).then(async (url) => {
      if (!url) return ''
      try {
        const image = await loadImageAsync(map, url)
        const data = circularPhotoImageData(image, { size: PHOTO_PIN_SIZE, pixelRatio: PHOTO_PIN_RATIO })
        // 丸切り抜きできない環境（jsdom など）は null → 種別アイコンへフォールバック
        if (!data) return ''
        map.addImage(name, data, { pixelRatio: PHOTO_PIN_RATIO })
        return name
      } catch {
        // 画像のダウンロード・登録に失敗した場合も種別アイコンへフォールバック
        return ''
      }
    }).then((registered) => {
      // 解決済みなら同期参照できる resolved へ書き戻し、再描画を依頼する。
      // （マップ再生成後は新しい Map が渡ってくるため、古いものは影響しない）
      if (registered && resolved.get(key) !== registered) {
        resolved.set(key, registered)
        onResolved?.()
      }
      return registered
    }))
  }
  return added
}

/**
 * (アイコンピン) 結果バッチに必要なアイコンをマップへ登録し、各機能に
 * properties.icon（登録成功=アイコン名 / 失敗=空文字）を付けた GeoJSON を作る。
 *
 * - アイコン解決は getFacilityIcon（施設カードと同じロジック・未対応は
 *   フォールバックアイコン）
 * - 読み込み中の Promise をキャッシュし、連続で絞り込んでも同じ画像の登録を1回にする。
 * - (写真ピン) photoNames（key → 登録済み画像名の同期Map）が渡来时、そのピンは
 *   丸写真アイコンで描画する。通信中は awaited しない（Pins は種別アイコンで
 *   即表示し、写真解決済みになったピンから順に再描画で切り替える）。
 *   写真が無い・登録失敗のピンは従来の種別アイコンのまま。
 * - (冊子ピン) type='booklet' のピンは bookletPins（key → 登録済み画像名・
 *   ''=失敗）をキャッシュに、テーマ色の円＋所有者名の頭文字アイコンを
 *   同期登録して使う（canvas 描画のみで通信は無い）。失敗時は従来の
 *   種別アイコン（フォールバック）に落ちる。
 */
async function buildPoiIconGeoJSON(map, results, iconLoads, keyOf, photoNames, bookletPins) {
  const rs = (Array.isArray(results) ? results : [])
    .filter((r) => !r.bf && r.lat != null && r.lon != null)
  if (rs.length === 0) return { type: 'FeatureCollection', features: [] }

  const icons = [...new Set(rs.map((r) => getFacilityIcon(r.tags || {})))]
  const statuses = await Promise.all(icons.map((icon) => {
    if (!iconLoads.has(icon)) {
      const loading = loadImageAsync(map, facilityIconUrl(icon)).then((image) => {
        // 縦長・横長の画像も長辺を基準に縮め、円の内側に収める。
        const pixelRatio = Math.max(1, image.width / 64, image.height / 64)
        map.addImage(icon, image, { pixelRatio })
        return true
      }).catch(() => false)
      iconLoads.set(icon, loading)
    }
    return iconLoads.get(icon)
  }))
  const loadedIcons = new Set(icons.filter((_, index) => statuses[index]))

  return {
    type: 'FeatureCollection',
    features: rs.map((r) => {
      const icon = getFacilityIcon(r.tags || {})
      const pinKey = `${r.type}/${r.id}`
      const photoIcon = photoNames?.get(pinKey)
      return {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [r.lon, r.lat] },
        properties: {
          type: r.type,
          id: r.id,
          key: keyOf(r),
          name: hasFacilityName(r) ? facilityName(r) : null,
          hasPhoto: Boolean(photoIcon),
          // (写真ピン) 写真アイコン → (冊子ピン) 冊子アイコン → 種別アイコン（読込成功）→ 空（青い点）
          icon: photoIcon
            || (r.type === 'booklet' && bookletPins ? ensureBookletPinIcon(map, r, bookletPins) : '')
            || (loadedIcons.has(icon) ? icon : ''),
        },
      }
    }),
  }
}

// (冊子ピン) 冊子ピン（テーマ色の円＋所有者名の頭文字）をマップへ登録し、
// 画像名を返す。登録はマップごとに1度だけ行われる（bookletPins
// キャッシュ: key → 画像名・''=失敗）。canvas 不可などの失敗時も '' を返し、
// 呼び出し側は従来の種別アイコンへフォールバックする。
function ensureBookletPinIcon(map, r, bookletPins) {
  const key = `${r.type}/${r.id}`
  if (bookletPins.has(key)) return bookletPins.get(key)
  let name = ''
  try {
    const data = bookletPinImageData(bookletPinInitial(r.group), {
      // ポリゴンと同じテーマアクセント色（bookletPolygons.js）
      color: bookletPinColor(r.group),
      size: BOOKLET_PIN_SIZE,
      pixelRatio: BOOKLET_PIN_RATIO,
    })
    if (data) {
      // 画像名: booklet-<冊子key>（冊子ピンは type='booklet' 固定のため id のみで十分）
      name = `booklet-${String(r.id).replace(/[^0-9A-Za-z_-]/g, '-')}`
      map.addImage(name, data, { pixelRatio: BOOKLET_PIN_RATIO })
    }
  } catch {
    name = ''
  }
  bookletPins.set(key, name)
  return name
}

/**
 * GeoJSON FeatureCollection の範囲（BBOX）を算出する。
 * 使用可能な座標が1つもなければ null。
 * 単一点のみだった場合は fitBounds がズームを算出できるよう
 * ごく狭い範囲に拡張する。
 */
function extentOfGeoJSON(fc) {
  let west = 180
  let south = 90
  let east = -180
  let north = -90
  let found = false

  const consider = (coord) => {
    const lon = coord && coord[0]
    const lat = coord && coord[1]
    if (typeof lon !== 'number' || typeof lat !== 'number') return
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) return
    if (lon < west) west = lon
    if (lon > east) east = lon
    if (lat < south) south = lat
    if (lat > north) north = lat
    found = true
  }

  for (const f of (fc && fc.features) || []) {
    const g = f && f.geometry
    if (!g) continue
    if (g.type === 'Point') consider(g.coordinates)
    else if (g.type === 'LineString') for (const c of g.coordinates) consider(c)
    else if (g.type === 'Polygon') for (const c of (g.coordinates && g.coordinates[0]) || []) consider(c)
    else if (g.type === 'MultiPolygon') for (const polygon of g.coordinates || []) for (const c of polygon[0] || []) consider(c)
  }

  if (!found) return null
  if (west === east && south === north) {
    const d = 0.0005
    west -= d
    east += d
    south -= d
    north += d
  }
  return { west, south, east, north }
}

function poiFitOptions(features) {
  if (features.length < 2) return FIT_OPTIONS
  // ズーム16で円の直径より近いピンを、周辺のマスだけ調べて検出する。
  // 同じ座標のピンはズームを上げても離れないので計算から除く。
  const cells = new Map()
  const seen = new Set()
  const minDistance = MARKER_DIAMETER_PX / 2 ** (MAX_DENSE_ZOOM - FIT_OPTIONS.maxZoom)
  let closest = MARKER_DIAMETER_PX
  for (const { geometry: { coordinates } } of features) {
    const [lon, lat] = coordinates
    if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lat) >= 90) continue
    const id = coordinates.join(',')
    if (seen.has(id)) continue
    seen.add(id)

    const x = (lon / 360) * WORLD_SIZE_AT_FIT_ZOOM
    const y = Math.asinh(Math.tan(lat * Math.PI / 180)) * WORLD_SIZE_AT_FIT_ZOOM / (2 * Math.PI)
    const col = Math.floor(x / MARKER_DIAMETER_PX)
    const row = Math.floor(y / MARKER_DIAMETER_PX)
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const point of cells.get(`${col + dx},${row + dy}`) ?? []) {
          closest = Math.min(closest, Math.hypot(x - point.x, y - point.y))
          if (closest <= minDistance) return { ...FIT_OPTIONS, maxZoom: MAX_DENSE_ZOOM }
        }
      }
    }
    const cell = `${col},${row}`
    if (!cells.has(cell)) cells.set(cell, [])
    cells.get(cell).push({ x, y })
  }
  return { ...FIT_OPTIONS, maxZoom: FIT_OPTIONS.maxZoom + Math.log2(MARKER_DIAMETER_PX / closest) }
}

// (修正) keyOf のデフォルト値をモジュールレベルの関数にする。プロパティのデフォルトが
// render ごとに新しい関数になると applyData の deps で keyOf が変化し、applyData が
// 毎回再生成される → 結果変更だけでなく任意のレンダリングでソース更新+フォーカスが
// 再実行されて、ピンタップ時もカメラが動いてしまう（ピンタップでカメラを動かさない
// 修正の前提条件）。
// 安定した参照にすると applyData は実際にデータが変わるときのみ再実行される。
const DEFAULT_KEY_OF = (r) => `${r.type}/${r.id}`

const SEARCH_AREA_SOURCE_ID = 'result-search-area'

function MobileResultsMap({ kind = 'poi', onMarkerClick = null, onMapReady = null, selection = null, results = null, fitPoiDensity = results === null, bbox = null, heightStorageKey = null, fillHeight = false, keyOf = DEFAULT_KEY_OF, center = null, searchArea = null, panSelectionOnlyWhenOffscreen = false, fitInitialResults = false, showNavigation = false, polygons = null, onPolygonClick = null, highlightKeys = null }) {
  const { state } = useApp()
  // 検索結果の絞り込み後のデータやメモ帳のデータが渡されていれば優先する。
  const poiResults = results ?? (state.results || [])
  const poiBbox = bbox ?? state.bbox
  const adjustPoiZoom = kind === 'poi' && fitPoiDensity
  const mapRef = useRef(null)
  const loadedRef = useRef(false)
  // 'load' が非同期で遅れて発火しても、その時点の最新結果を使うよう保持
  const latestRef = useRef({ results, bbox })
  // コンテナが現在表示されているか。既定は true（表示）。jsdom ではレイアウトが
  // 計算されずサイズ信号が常に 0 になるため、実ブラウザでは ResizeObserver の
  // 初期コールバック（map の 'load' より前に必ず発火する）で実際の表示/非表示を
  // 反映する。非表示（display:none・幅高さ0）の間は fitBounds せず保留する。
  const visibleRef = useRef(true)
  // 隠れている間に保留した表示範囲とズーム設定。
  const pendingFitRef = useRef(null)
  // マップごとのアイコン読込 Promise（アイコン名 → 登録に成功したか）。
  const iconLoadsRef = useRef(new Map())
  // (写真ピン) マップごとの写真アイコン登録 Promise（key=type/id → 画像名 or 空文字）。
  // URL解決済みのか・このマップへの登録に成功したかを1つの Promise で持つ。
  // アイコンロードと同じく、マップ再生成時に初期化する（画像はマップ単位）。
  const photoLoadsRef = useRef(new Map())
  // (写真ピン) 登録済み画像名の同期参照（key=type/id → 画像名）。
  // buildPoiIconGeoJSON はこれを await せずに読むため、写真の通信完了を
  // 待たずにピン（種別アイコン）を即表示できる。マップ再生成時に初期化。
  const resolvedPhotoRef = useRef(new Map())
  // (写真ピン) 写真解決完了の再描画要求をまとめるフラグ（同一バッチは1回だけ）
  const photoRefreshQueuedRef = useRef(false)
  // (冊子ピン) マップごとの冊子アイコン登録キャッシュ（key=type/id → 画像名・''=失敗）。
  // 画像はマップ単位のためマップ再生成時に初期化する（写真ピンと同じ）。
  const bookletIconsRef = useRef(new Map())
  // (アイコンピン) applyData の実行番号。非同期のアイコン読込中に新しい
  // applyData が始まったら、古い方の setData をスキップする
  const applySeqRef = useRef(0)

  // 地図の高さをドラッグで変更。地図高さ調整（ハンドル・高さ状態・保存）は
  // 共通フック useMapHeight に統一（検索タブのマップ・メモ帳マップ・公開マップと
  // 共有: 範囲160〜480px・localStorage保存・resize追随・ハンドル見た目が集約済み）。
  // 既定の高さと保存キーは kind で分ける: poi → 既定200px・mapHeight.results /
  // barrier_free → 既定320px・mapHeight.resultsBf。保存値が localStorage に
  // あればそれを初期値として使う（既存フックの挙動）
  const isBarrierFree = kind === 'barrier_free'
  const mapHeight = useMapHeight({
    defaultHeight: isBarrierFree ? 320 : 200,
    storageKey: heightStorageKey || (isBarrierFree ? BF_RESULTS_MAP_HEIGHT_KEY : RESULTS_MAP_HEIGHT_KEY),
    mapRef,
    // 高さがCSS（--results-map-max-height）で制限されるため、
    // ドラッグの起点はコンテナの実際の高さ（clientHeight）を使う
    measureRendered: true
  })
  const containerRef = mapHeight.containerRef

  useEffect(() => {
    latestRef.current = { results: poiResults, bbox: poiBbox, center, searchArea }
  }, [poiResults, poiBbox, center, searchArea])

  // (修正) onMarkerClick の最新値。イベントハンドラは地図生成時に一度だけ
  // 登録されるため、旧クロージャを防ぐために ref 経由で読む（MapView と同様）
  const onMarkerClickRef = useRef(onMarkerClick)
  useEffect(() => { onMarkerClickRef.current = onMarkerClick }, [onMarkerClick])

  // (冊子ポリゴン) 公開マップの冊子モードが渡す凸包等の FeatureCollection と
  // タップハンドラ。イベントハンドラは地図生成時に一度だけ登録されるため
  // クリックハンドラは ref 経由で読む（onMarkerClick と同様）
  const polygonsRef = useRef(polygons)
  const onPolygonClickRef = useRef(onPolygonClick)
  useEffect(() => { onPolygonClickRef.current = onPolygonClick }, [onPolygonClick])

  const selectionRef = useRef(selection)
  // (bf-way-bundle) 選択と合わせて強調するキー（束ねカードの構成ウェイ）。
  // マップ生成（load）時と選択変更 effect の両方から読むため ref も持つ。
  const highlightKeysRef = useRef(highlightKeys)
  // (bf-way-bundle) カメラ移動の判定に使う直前の selection。highlightKeys だけの
  // 変化（束ねカードのタップ）ではカメラを動かさない。
  const lastSelectionRef = useRef(selection)
  // (修正) この地図のピンタップでタップした key を記録する。選択変更の effect で、
  // その key の選択が来たときだけフォーカスを 1回スキップする（ピンタップでは
  // カメラを動かさない）。カード側からの選択はタップ key と一致しないためフォーカスする。
  const tappedKeyRef = useRef(null)
  useEffect(() => {
    selectionRef.current = selection
    highlightKeysRef.current = highlightKeys
    if (!loadedRef.current) return
    const map = mapRef.current
    const filter = selectionHighlightFilter(selection, highlightKeys)
    if (kind === 'barrier_free') {
      map.setFilter(SELECTED_BF_LINE.id, ['all', SELECTED_BF_LINE.filter, filter])
      map.setFilter(SELECTED_BF_NODE.id, ['all', SELECTED_BF_NODE.filter, filter])
    } else {
      map.setFilter(SELECTED_POI_BACKGROUND.id, filter)
      map.setFilter(SELECTED_POI_ICON.id, ['all', HAS_POI_ICON, filter])
    }
    // (bf-way-bundle) selection オブジェクトそのものが変わったときだけカメラを動かす。
    // highlightKeys の変化だけ（束ねカードのタップ）ではハイライトの更新のみ。
    const selectionChanged = lastSelectionRef.current !== selection
    lastSelectionRef.current = selection
    if (!selectionChanged) return
    // (修正) ピンタップ由来の選択変更ではカメラを一切動かさない（easeTo / fitBounds を呼ばない）。
    // 選択状態のハイライト表示（上記 setFilter）は従来どおり行う。ResizeObserver の
    // 保留フィット等はここでは触れない。
    const isFromPinTap = selection?.key === tappedKeyRef.current
    tappedKeyRef.current = null
    if (isFromPinTap || !visibleRef.current) return
    // (ピースB) 選択されたピンが既に見えていればカメラは動かさない
    if (shouldFocusSelection(map, selection, panSelectionOnlyWhenOffscreen)) {
      focusSelection(map, selection)
    }
  }, [kind, selection, panSelectionOnlyWhenOffscreen, highlightKeys])

  // 最新の結果をソースに反映し、結果範囲にカメラを合わせる
  // (修正) fitBounds はコンテナに実際の表示サイズがあるときだけ行う。
  // 隠れている（幅・高さ0）間はソースへ setData だけ行いフィットを保留する。
  // (冊子ポリゴン) polygons プロパティの変化をソースへ反映する。
  // 生成時（load 前）は上の addSource の初期データで反映済みなのでここでは
  // 何もしない。未指定（null）のままの地図では setData せず、他の使い手の
  // モック _lastGeoJSON を乱さない。
  useEffect(() => {
    const prev = polygonsRef.current
    polygonsRef.current = polygons
    const map = mapRef.current
    if (map && loadedRef.current && (polygons != null || prev != null)) {
      map.getSource(BOOKLET_SOURCE_ID)?.setData(polygons ?? EMPTY_FC)
    }
  }, [polygons])

  // (写真ピン) 写真の解決・登録完了時に呼ばれる。同一バッチで複数の写真が
  // 完了しても再描画（applyData({fit:false})）は1回にまとめる。
  // applyDataRef は宣言より前で参照するが、呼び出しは常にレンダ後
  // （非同期の解決・イベント）なので TDZ には触れない。
  const schedulePhotoRefresh = useCallback(() => {
    if (photoRefreshQueuedRef.current) return
    photoRefreshQueuedRef.current = true
    queueMicrotask(() => {
      photoRefreshQueuedRef.current = false
      applyDataRef.current?.({ fit: false })
    })
  }, [])

  const applyData = useCallback(async ({ fit = true } = {}) => {
    const map = mapRef.current
    if (!map || !loadedRef.current) return
    const seq = ++applySeqRef.current
    const { results: rs, bbox: bb, searchArea: area } = latestRef.current
    const sourceId = kind === 'barrier_free' ? BF_SOURCE_ID : POI_SOURCE_ID
    // (写真ピン) kind='poi' のときだけ、表示範囲内の施設ピン（上限あり）の
    // 丸写真アイコンを解決・登録する（冊子ピン・バリアフリーは対象外）。
    // 解決完了は schedulePhotoRefresh 経由で再描画される（ここでは待たない）
    if (kind === 'poi') {
      ensurePhotoPins(
        map,
        photoPinCandidates(rs, map.getBounds?.()),
        photoLoadsRef.current,
        resolvedPhotoRef.current,
        schedulePhotoRefresh
      )
    }
    // (アイコンピン) POI はアイコン画像の読み込み・登録を経て GeoJSON を作る
    // （非同期）。バリアフリーは従来どおり
    const fc = kind === 'barrier_free'
      ? barrierFreeToMapGeoJSON(rs)
      : await buildPoiIconGeoJSON(map, rs, iconLoadsRef.current, keyOf, resolvedPhotoRef.current, bookletIconsRef.current)
    if (seq !== applySeqRef.current || map !== mapRef.current) return
    // (検索の中心マーカー) 中心ソースへ反映。メインソースより先に setData して、
    // モックの _lastGeoJSON がメインソースのデータとして保持されるようする。
    const centerSource = map.getSource(CENTER_SOURCE_ID)
    if (centerSource) centerSource.setData(centerMarkerGeoJSON(latestRef.current.center))
    const areaData = area
      ? { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: area, properties: {} }] }
      : EMPTY_FC
    map.getSource(SEARCH_AREA_SOURCE_ID)?.setData(areaData)
    const source = map.getSource(sourceId)
    if (source) source.setData(fc)

    // (写真ピン) moveend 由来の更新（fit: false）はソース反映だけでカメラは
    // 動かさず、保留中のフィット（pendingFitRef）にも触れない。
    if (!fit) return

    // fitBounds の対象範囲（結果の extent、算出不能なら state.bbox）
    const ext = extentOfGeoJSON(area ? areaData : fc)
    let target = null
    if (ext) {
      target = [[ext.west, ext.south], [ext.east, ext.north]]
    } else if (bb) {
      target = [[bb.west, bb.south], [bb.east, bb.north]]
    }

    const fitOptions = adjustPoiZoom && !area ? poiFitOptions(fc.features) : FIT_OPTIONS
    if (target && visibleRef.current) {
      map.fitBounds(target, fitOptions)
      // (ピースB) 範囲内のピンへの再フォーカスはスキップ（fitBounds のみで行う）
      if (shouldFocusSelection(map, selectionRef.current, panSelectionOnlyWhenOffscreen)) {
        focusSelection(map, selectionRef.current)
      }
      pendingFitRef.current = null
    } else {
      pendingFitRef.current = target ? { target, fitOptions } : null
    }
  }, [kind, adjustPoiZoom, keyOf, panSelectionOnlyWhenOffscreen, schedulePhotoRefresh])

  // (写真ピン) moveend ハンドラはマップ生成時に一度だけ登録されるため、
  // applyData の最新値を ref 経由で読む（クロージャの陈旧を防ぐ）
  const applyDataRef = useRef(null)
  useEffect(() => { applyDataRef.current = applyData }, [applyData])

  // マップ生成（kind 変化時は remount されるため、ここでは kind ごとに
  // 必要なソース/レイヤだけを作る）
  useEffect(() => {
    const el = containerRef.current
    if (!el) return undefined

    const initialExtent = fitInitialResults ? extentOfGeoJSON({
      features: poiResults.map(({ lat, lon }) => ({ geometry: { type: 'Point', coordinates: [lon, lat] } })),
    }) : null
    const initialCamera = initialExtent
      ? { bounds: [[initialExtent.west, initialExtent.south], [initialExtent.east, initialExtent.north]], fitBoundsOptions: FIT_OPTIONS }
      : fitInitialResults ? { center: [138, 36], zoom: 4 } : { center: DEFAULT_CENTER, zoom: DEFAULT_ZOOM }
    const map = new maplibregl.Map({
      container: el,
      style: BASEMAP_STYLE,
      ...initialCamera,
      attributionControl: false,
      // 平面地図のため pitch を常に0に固定（回転での連動ピッチも無効化）
      maxPitch: 0,
      pitchWithRotate: false
    })
    // タイル規約の表示義務を満足するため compact 表記制御を付ける
    map.addControl(new maplibregl.AttributionControl({ compact: true }))
    if (showNavigation) map.addControl(new maplibregl.NavigationControl(), 'top-right')
    // 現在地ボタン: タップで現在地へ移動し、追従し続ける (ユーザー指示 2026-12-20、
    // 全閲覧地図共通)。追従中はユーザーが手で地図を動かすと止まる（標準挙動）。
    const geolocateControl = new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: true })
    map.addControl(geolocateControl, 'bottom-right')
    // デバイスの向き（コンパス方位）を現在地マーカーにコーン（扇形）で表示する
    // （ユーザー指示 2026-12-20）。iOS は現在地ボタン押下時に許可を求める。
    // 許可が無い・非対応なら従来どおり点のみ。
    const detachHeadingCone = attachHeadingCone(map, geolocateControl)
    mapRef.current = map
    loadedRef.current = false
    // (アイコンピン) 新マップのためアイコン読込状態を初期化（旧マップで登録した
    // 画像は新マップには存在しないため、再読込が必要）
    iconLoadsRef.current = new Map()
    // (写真ピン) 写真アイコンの登録状態もマップごとに初期化する
    photoLoadsRef.current = new Map()
    resolvedPhotoRef.current = new Map()
    // (冊子ピン) 冊子アイコンの登録状態もマップごとに初期化する
    bookletIconsRef.current = new Map()

    map.on('load', () => {
      loadedRef.current = true
      onMapReady?.(map)
      const filter = selectionHighlightFilter(selectionRef.current, highlightKeysRef.current)
      let clickableLayers
      map.addSource(SEARCH_AREA_SOURCE_ID, { type: 'geojson', data: EMPTY_FC })
      map.addLayer({
        id: 'result-search-area-outline', type: 'line', source: SEARCH_AREA_SOURCE_ID,
        paint: { 'line-color': '#1d4ed8', 'line-width': 2 },
      })
      if (kind === 'barrier_free') {
        map.addSource(BF_SOURCE_ID, { type: 'geojson', data: EMPTY_FC })
        // (修正) 当たり判定レイヤ（透明）は、線（bf-line-hit）を点（bf-node-hit）
        // より下に来るように配置する。重なった場所では点が選ばれ、
        // 指でのタップを外しにくい（半径18px・幅20px）。
        // 白い縁取り（ケーシング）を線の下に引く（点字ブロック付き歩道を
        // 太い経路として読ませる。MapView の bf-line-casing と同一）
        map.addLayer(BF_LINE_CASING_LAYER_DEF)
        map.addLayer(BF_LINE_LAYER_DEF)
        map.addLayer(BF_LINE_HIT_LAYER_DEF)
        map.addLayer(BF_NODE_LAYER_DEF)
        map.addLayer(BF_NODE_HIT_LAYER_DEF)
        map.addLayer({ ...SELECTED_BF_LINE, filter: ['all', SELECTED_BF_LINE.filter, filter] })
        map.addLayer({ ...SELECTED_BF_NODE, filter: ['all', SELECTED_BF_NODE.filter, filter] })
        clickableLayers = [
          BF_LINE_LAYER_DEF.id, BF_LINE_HIT_LAYER_DEF.id,
          BF_NODE_LAYER_DEF.id, BF_NODE_HIT_LAYER_DEF.id,
          SELECTED_BF_LINE.id, SELECTED_BF_NODE.id
        ]
      } else {
        map.addSource(POI_SOURCE_ID, {
          // (クラスタ表示) 重なり基準（clusterRadius 44・clusterMaxZoom 13）で
          // 近いピンを件数クラスタにする。全画面の既定動作（画面ごとの
          // opt-in は廃止・コードレベルで統一 2026-12-21）。
          type: 'geojson', data: EMPTY_FC, cluster: true, clusterRadius: 44, clusterMaxZoom: 13,
        })
        for (const layer of [POI_BACKGROUND_LAYER_DEF, POI_ICON_LAYER_DEF, POI_FALLBACK_LAYER_DEF, POI_LABEL_LAYER_DEF]) {
          // クラスタポイント（point_count 付き）は個別ピンレイヤには載せない
          map.addLayer({ ...layer, filter: ['all', ['!', POI_CLUSTER_FILTER], layer.filter] })
        }
        map.addLayer({ ...SELECTED_POI_BACKGROUND, filter })
        map.addLayer({ ...SELECTED_POI_ICON, filter: ['all', HAS_POI_ICON, filter] })
        map.addLayer({ ...SELECTED_POI_LABEL, filter: ['all', ['!=', ['get', 'name'], null], filter] })
        clickableLayers = [
          POI_ICON_LAYER_DEF.id, POI_BACKGROUND_LAYER_DEF.id, POI_FALLBACK_LAYER_DEF.id,
          SELECTED_POI_BACKGROUND.id, SELECTED_POI_ICON.id
        ]
        map.addLayer({
          id: POI_CLUSTER_LAYER,
          type: 'circle',
          source: POI_SOURCE_ID,
          filter: POI_CLUSTER_FILTER,
          paint: {
            'circle-radius': ['step', ['get', 'point_count'], 17, 10, 21, 50, 25],
            'circle-color': '#854c20',
            'circle-stroke-color': '#fffdf7',
            'circle-stroke-width': 2,
          },
        })
        map.addLayer(POI_CLUSTER_COUNT)
        clickableLayers.push(POI_CLUSTER_LAYER)
        // (写真ピン) カメラ確定時（moveend）に、新たに表示範囲へ入った施設ピン
        // の写真を解決する。新規解決対象が無ければ何もしない（ setData しない）。
        // setData 自身はカメラを動かさないため、moveend → 更新のループにはならない。
        map.on('moveend', () => {
          const m = mapRef.current
          if (!m || !loadedRef.current || m !== map) return
          const candidates = photoPinCandidates(latestRef.current.results, m.getBounds?.())
          if (ensurePhotoPins(m, candidates, photoLoadsRef.current, resolvedPhotoRef.current, schedulePhotoRefresh) > 0) {
            // setData だけで再描画（再フィットしない。カメラは動かさない）
            applyDataRef.current?.({ fit: false })
          }
        })
      }
      // (検索の中心マーカー) 距離計算の基準点を示す専用ソース/レイヤを追加。
      // 施設ピンのレイヤより後（手前）に来るため上面に描画されるが、クリック対象
      // （clickableLayers）にもクラスタリングにも含めない（施設とは別ソース）。
      map.addSource(CENTER_SOURCE_ID, { type: 'geojson', data: EMPTY_FC })
      map.addLayer(CENTER_MARKER_RING_DEF)
      // (冊子ポリゴン) 冊子モードの凸包/線/点を専用ソースから描く。
      // fill/line/circle はそれぞれ自分の geometry の型しか描画しないため
      // フィルタは不要（Point/LineString/Polygon が混在しても安全）。
      map.addSource(BOOKLET_SOURCE_ID, { type: 'geojson', data: polygonsRef.current ?? EMPTY_FC })
      map.addLayer(BOOKLET_FILL_LAYER_DEF)
      map.addLayer(BOOKLET_LINE_LAYER_DEF)
      map.addLayer(BOOKLET_POINT_LAYER_DEF)
      clickableLayers = clickableLayers.concat(BOOKLET_CLICKABLE_LAYERS)
      map.addLayer(CENTER_MARKER_DOT_DEF)
      map.on('mouseenter', clickableLayers, () => {
        // クラスタは常時クリック可能（タップでズームイン）のためポインター表示
        map.getCanvas().style.cursor = 'pointer'
      })
      map.on('mouseleave', clickableLayers, () => {
        map.getCanvas().style.cursor = ''
      })
      // 重なったレイヤをタップしても選択は1回にする。
      map.on('click', clickableLayers, async (event) => {
        const feature = event.features?.[0]
        // (クラスタ表示) クラスタのタップは展開ズーム（カード連動はしない。
        // 個別ピンをタップしたときのカード連動は下記の既存経路のまま）
        if (feature?.layer?.id === POI_CLUSTER_LAYER && feature.geometry.type === 'Point') {
          try {
            const zoom = await map.getSource(POI_SOURCE_ID).getClusterExpansionZoom(feature.properties.cluster_id)
            if (mapRef.current === map) map.easeTo({ center: feature.geometry.coordinates, zoom })
          } catch {
            // 絞り込みや画面遷移で対象のクラスターが消えることがある。
          }
          return
        }
        const key = feature?.properties?.key
        if (!key) return
        // (冊子ポリゴン) 冊子の凸包/線/点をタップしたらピンとは別に
        // onPolygonClick を呼ぶ（公開マップではその冊子だけの地図へ遷移する）
        if (feature.properties.booklet) {
          onPolygonClickRef.current?.(feature.properties)
          return
        }
        // (修正) ピンタップした key を記録する。選択変更の effect でこの key の選択が
        // 来たらフォーカスを1回スキップする（ピンタップではカメラを動かさない）
        tappedKeyRef.current = key
        const result = latestRef.current.results.find((r) => keyOf(r) === key)
        if (result) onMarkerClickRef.current?.(result)
      })
      applyData()
    })

    // (修正) コンテナサイズを ResizeObserver で監視する。
    // 隠れたまま（幅・高さ0）生成・load された地図は、表示復帰時に
    // resize() しないと古い 0サイズ前提の描画・カメラのままになる。そのため:
    //   - 0サイズ→表示サイズ への遷移（タブ表示・折りたたみ展開）: map.resize()
    //     ＋ 保留中のフィット（applyData が保留した結果範囲への fitBounds）を実行
    //   - 表示サイズ同士の変化（高さドラッグ等）: map.resize() のみ（再フィットしない）
    // ResizeObserver が利用できない環境（旧ブラウザ・jsdom など）では監視しない。
    let ro = null
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver((entries) => {
        const entry = entries[0]
        if (!entry) return
        const w = entry.contentRect.width
        const h = entry.contentRect.height
        const isVisible = w > 0 && h > 0
        const wasVisible = visibleRef.current
        visibleRef.current = isVisible

        const m = mapRef.current
        if (!m || !loadedRef.current) return // 未ロード時は表示状態の更新のみ
        if (isVisible && !wasVisible) {
          // 0サイズ→表示 遷移: 再描画 ＋ 保留フィットの実行
          m.resize()
          if (pendingFitRef.current) {
            const { target, fitOptions } = pendingFitRef.current
            m.fitBounds(target, fitOptions)
            // (ピースB) 範囲内のピンへの再フォーカスはスキップ（fitBounds のみで行う）
            if (shouldFocusSelection(m, selectionRef.current, panSelectionOnlyWhenOffscreen)) {
              focusSelection(m, selectionRef.current)
            }
            pendingFitRef.current = null
          }
        } else if (isVisible && wasVisible) {
          // 表示サイズ同士（高さドラッグ等）: resize のみ（再フィットしない）
          m.resize()
        }
      })
      ro.observe(el)
    }

    return () => {
      if (ro) ro.disconnect()
      detachHeadingCone()
      onMapReady?.(null)
      map.remove()
      mapRef.current = null
      loadedRef.current = false
    }
    // kind は props 固定（親が kind 変化時に remount させる）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind])

  // 結果変化（再検索・フィルタ変更など）時はソース更新 + 範囲に再配置。
  // center 自体を deps に含めない。中心は bbox から決まるため bbox 変化時に
  // latestRef.current.center から読み取られて反映される。center を deps に含めると、
  // 再レンダリングごとに searchCenterOf が新しいオブジェクトを返し、applyData →
  // fitBounds/focusSelection が再実行されてカメラが揺れる（キュー186 回帰）。
  useEffect(() => {
    applyData()
  }, [poiResults, poiBbox, searchArea, applyData])

  const label = kind === 'barrier_free' ? 'バリアフリー要素マップ' : '検索結果マップ'
  // ラウンド枠（rounded-lg）は地図+ハンドルの外側wrapperに持ち、
  // 地図コンテナは既定高さクラス（poi: h-[200px] / barrier_free: h-[320px]）のまま
  // （ドラッグ後はstyle上書き）
  return (
    <div className={`results-map rounded-lg overflow-hidden border border-slate-200${fillHeight ? ' h-full flex flex-col' : ''}`}>
      <div
        ref={containerRef}
        role="application"
        aria-label={label}
        className={fillHeight
          ? 'results-map-canvas bg-slate-100 flex-1 min-h-0'
          : `results-map-canvas bg-slate-100 ${isBarrierFree ? 'h-[320px]' : 'h-[200px]'}`}
        style={fillHeight
          ? { maxHeight: 'none' }
          : { ...mapHeight.containerStyle, maxHeight: 'var(--results-map-max-height, none)' }}
      />
      {/* 高さドラッグハンドル（共通フック useMapHeight の handleProps。
          検索タブ・メモ帳マップと同一の見た目・挙動）。最大化時は隠す。
          (map-height-bar-remove) 「地図の高さ」バーは廃止済み: グリップのみの最小ハンドル */}
      {!fillHeight && (
        <MapDragHandle {...mapHeight.handleProps} />
      )}
    </div>
  )
}

export default withMapFallback(MobileResultsMap)
