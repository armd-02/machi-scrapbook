import { withMapFallback } from './MapFallback'
import React, { useEffect, useRef } from 'react'
import * as maplibregl from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import { useApp } from '../context/AppContext'
import { setMapInstance } from '../hooks/useMapRef'
import { isValidBbox } from '../utils/searchBbox'
import { searchCenterOf, bboxFitZoom, searchAreaGeometry } from '../utils/geo'
import { facilityName } from '../utils/facilityLabels'
import { BASEMAP_STYLE } from '../utils/mapStyle'
import { wheelchairBadge } from '../utils/accessibility'
import { buildOsmElementUrl } from '../utils/editLinks'
import { barrierFreeToMapGeoJSON, NODE_ROLE_COLORS, BF_NEW_ELEMENT_COLORS, PASSABILITY_COLORS, PASSABILITY_GRADIENTS } from '../utils/barrierFreeGeoJSON'
import { barrierFreeLabel } from '../utils/barrierFree'

// Default center: Osaka, Japan（MapLibreは[経度, 緯度]順）
const DEFAULT_CENTER = [135.5023, 34.6937]
const DEFAULT_ZOOM = 13

// 結果マーカー用のGeoJSONソース・レイヤID
const RESULTS_SOURCE = 'results'
const POINT_LAYER = 'point-circle'
const CLUSTERS_LAYER = 'clusters'
const CLUSTER_COUNT_LAYER = 'cluster-count'

// (#62) バリアフリー結果用のソース・レイヤID（第4ピース）
// 既存のクラスタリングソース（cluster: true）は点のみをクラスタするため、
// way の線描画には別途 cluster 無効のソースを使う。
const BF_SOURCE = 'barrier-free'
const BF_LINE_LAYER = 'bf-line'
const BF_NODE_LAYER = 'bf-node'
// (修正) バリアフリー結果マップの当たり判定専用レイヤ（透明：見た目を変えない）。
// 実際の描画レイヤよりタップ範囲を広げることで、指でのタップを外しにくくする。
const BF_LINE_HIT_LAYER = 'bf-line-hit'
const BF_NODE_HIT_LAYER = 'bf-node-hit'

// 空のFeatureCollection（ソースのデータクリア用。共有して再利用する）
const EMPTY_FC = { type: 'FeatureCollection', features: [] }

// (Task 1) 既存の「500件上限」をネイティブクラスタリングに置き換え。
// superclusterベースのクラスタは全件を扱えるため上限・警告バナーは不要。
const CLUSTER_RADIUS = 45
const CLUSTER_MAX_ZOOM = 13

// MapLibreスタイル仕様に準拠したレイヤ定義。
// - paint/layoutプロパティはkebab-caseで、それぞれ paint: / layout: オブジェクト内に書く。
// - レイヤのトップレベルに置いたcamelCaseプロパティ（circleRadius等）はMapLibreが
//   検証も適用もせず無言で無視するため、必ずnestingが必要。
// - symbolの text-field/text-font/text-size はMapLibre仕様のlayoutプロパティ
//   （Mapboxではpaint側だがMapLibreで分類が異なる）。
// 回帰テスト: src/components/__tests__/mapViewLayerDefs.test.js
export const POINT_LAYER_DEF = {
  id: POINT_LAYER,
  type: 'circle',
  source: RESULTS_SOURCE,
  filter: ['!', ['has', 'point_count']],
  paint: {
    'circle-radius': 6,
    'circle-color': '#2563eb',
    'circle-stroke-width': 2,
    'circle-stroke-color': '#ffffff'
  }
}

export const CLUSTERS_LAYER_DEF = {
  id: CLUSTERS_LAYER,
  type: 'circle',
  source: RESULTS_SOURCE,
  filter: ['has', 'point_count'],
  paint: {
    'circle-radius': ['step', ['get', 'point_count'], 12, 4, 16, 16, 20, 24, 32],
    'circle-color': '#f59e0b',
    'circle-stroke-width': 2,
    'circle-stroke-color': '#ffffff'
  }
}

export const CLUSTER_COUNT_LAYER_DEF = {
  id: CLUSTER_COUNT_LAYER,
  type: 'symbol',
  source: RESULTS_SOURCE,
  filter: ['has', 'point_count'],
  layout: {
    'text-field': ['get', 'point_count'],
    'text-font': ['Noto Sans Regular'],
    'text-size': 12,
    'text-anchor': 'center'
  },
  paint: {
    'text-color': '#ffffff'
  }
}

// (#62) バリアフリー結果のレイヤ定義（第4ピース）。
// 色は barrierFreeGeoJSON.js の定数を使う（凡例 BarrierFreeLegend と同一）。
// (#xx) 通りやすさ軸化: 移動可能な要素（歩道・横断歩道・縁石・階段・スロープ）は
// pass（通りやすさ）で色分け、対応施設（elevator/toilets/parking）は種別色、
// 案内信号は紫。
// - bf-line: way を線描画。色は pass（通りやすさ）で分ける。
//   点字ブロック付き歩道（route: true）は太い線で「通れる経路」として強調する。
//   way の近似中心点（頂点平均の中心点）はマーカーとしては描画しない。
// - bf-line-casing: bf-line の下に引く白い縁取り（ケーシング）。線に輪郭を出し、
//   点（bf-node の白い縁取り）と続けて見えるようにして経路として読ませる。
// - bf-node: node を点描画。色は pass（通りやすさ）と案内信号（紫）で分ける。
export const BF_LINE_LAYER_DEF = {
  id: BF_LINE_LAYER,
  type: 'line',
  source: BF_SOURCE,
  // (#xx) スロープで向きの gradient が付与されたものは gradient レイヤが描画するため除外する。
  // 向きの分からないスロープ（gradient なし）はここで pass で一色描画する。
  filter: [
    'all',
    ['==', ['get', 'kind'], 'way'],
    ['!', ['all', ['==', ['get', 'newType'], 'ramp'], ['has', 'gradient']]]
  ],
  paint: {
    // (#xx) 対応施設は種別（newType）ごとに色分けし、
    // それ以外は pass（通りやすさ）で色分けする。
    'line-color': ['case',
      ['==', ['get', 'newType'], 'elevator'], BF_NEW_ELEMENT_COLORS.elevator,
      ['==', ['get', 'newType'], 'toilets'], BF_NEW_ELEMENT_COLORS.toilets,
      ['==', ['get', 'newType'], 'parking'], BF_NEW_ELEMENT_COLORS.parking,
      ['match', ['get', 'pass'],
        'good', PASSABILITY_COLORS.good,
        'caution', PASSABILITY_COLORS.caution,
        'hard', PASSABILITY_COLORS.hard,
        PASSABILITY_COLORS.unknown]],
    // 点字ブロック付き歩道（route）は太く、その他の歩道は従来どおり。
    'line-width': ['case', ['==', ['get', 'route'], true], 7, 4],
    'line-opacity': 0.9
  }
}

// (#xx) 線経路の白い縁取り（bf-line の下に描く）。市のバリアフリーマップの
// 「誘導ブロック（線誘導）」のような太い経路線を読みやすくするため、
// 点字ブロック付き歩道は broad（10px）、その他は細い（6px）縁取りを引く。
export const BF_LINE_CASING_LAYER_DEF = {
  id: 'bf-line-casing',
  type: 'line',
  source: BF_SOURCE,
  filter: ['==', ['get', 'kind'], 'way'],
  paint: {
    'line-color': '#ffffff',
    'line-width': ['case', ['==', ['get', 'route'], true], 10, 6],
    'line-opacity': 0.85
  }
}

export const BF_NODE_LAYER_DEF = {
  id: BF_NODE_LAYER,
  type: 'circle',
  source: BF_SOURCE,
  filter: ['==', ['get', 'kind'], 'node'],
  paint: {
    'circle-radius': 6,
    // (#xx) 対応施設は種別（newType）ごとに色分けし、案内信号は紫、
    // それ以外は pass（通りやすさ）で色分けする。
    'circle-color': ['case',
      ['==', ['get', 'newType'], 'elevator'], BF_NEW_ELEMENT_COLORS.elevator,
      ['==', ['get', 'newType'], 'toilets'], BF_NEW_ELEMENT_COLORS.toilets,
      ['==', ['get', 'newType'], 'parking'], BF_NEW_ELEMENT_COLORS.parking,
      ['==', ['get', 'role'], 'signal'], NODE_ROLE_COLORS.signal,
      ['match', ['get', 'pass'],
        'good', PASSABILITY_COLORS.good,
        'caution', PASSABILITY_COLORS.caution,
        'hard', PASSABILITY_COLORS.hard,
        PASSABILITY_COLORS.unknown]],
    'circle-stroke-width': 2,
    'circle-stroke-color': '#ffffff'
  }
}

// (#xx) スロープの「上がり/下り」グラデーションレイヤー。
// line-gradient はデータ式（get）をサポートしないため、通りやすさ × 向き（up/down）
// で静的なグラデーションを持つレイヤーを分ける（6件）。
// 始点(progress 0) → 終点(progress 1)。up: 薄い側が低(始点)で濃い側が高い(終点)。
// down は逆に、濃い側が低(始点)で薄い側が高い(終点)。
export const BF_LINE_GRADIENT_LAYER_DEFS = Object.entries(PASSABILITY_GRADIENTS).flatMap(([pass, [light, dark]]) => [
  {
    id: `bf-line-gradient-${pass}-up`,
    type: 'line',
    source: BF_SOURCE,
    filter: ['all',
      ['==', ['get', 'kind'], 'way'],
      ['==', ['get', 'newType'], 'ramp'],
      ['==', ['get', 'pass'], pass],
      ['==', ['get', 'gradient'], 'up']],
    paint: {
      'line-gradient': ['interpolate', ['linear'], ['line-progress'], 0, light, 1, dark],
      'line-width': 4,
      'line-opacity': 0.9
    }
  },
  {
    id: `bf-line-gradient-${pass}-down`,
    type: 'line',
    source: BF_SOURCE,
    filter: ['all',
      ['==', ['get', 'kind'], 'way'],
      ['==', ['get', 'newType'], 'ramp'],
      ['==', ['get', 'pass'], pass],
      ['==', ['get', 'gradient'], 'down']],
    paint: {
      'line-gradient': ['interpolate', ['linear'], ['line-progress'], 0, dark, 1, light],
      'line-width': 4,
      'line-opacity': 0.9
    }
  }
])

// (修正) バリアフリー結果マップの当たり判定専用レイヤ（透明: opacity 0、visibility は visible のまま）。
// 見た目は一切変えないが、タップ範囲を広げる。既存レイヤと同じ source・フィルタを使い、
// feature も同じ properties（key を含む）を持つため、選択処理（key で結果を引く）は従来どおり。
// 優先順位は「点（bf-node の当たり判定）> 線（bf-line の当たり判定）」で、
// MobileResultsMap では点の当たり判定レイヤを線の当たり判定レイヤより上に配置する。
export const BF_LINE_HIT_LAYER_DEF = {
  id: BF_LINE_HIT_LAYER,
  type: 'line',
  source: BF_SOURCE,
  filter: ['==', ['get', 'kind'], 'way'],
  paint: {
    'line-width': 20,
    'line-opacity': 0,
  }
}
export const BF_NODE_HIT_LAYER_DEF = {
  id: BF_NODE_HIT_LAYER,
  type: 'circle',
  source: BF_SOURCE,
  filter: ['==', ['get', 'kind'], 'node'],
  paint: {
    'circle-radius': 18,
    'circle-opacity': 0,
  }
}
// (#xx) 検索範囲矩形（BBOXオーバーレイ）— 確定した検索範囲を地図上に矩形で描画
const BBOX_OVERLAY_SOURCE = 'bbox-overlay'
const BBOX_OVERLAY_LAYER = 'bbox-overlay-line'

// (検索の中心マーカー) 確定場所（地名入力・自治体選択）の中心点（searchCenterOf）を示す専用マーカー。
// 施設ピンとは別ソース/レイヤで描き、クリック対象にもクラスタリングにも含めない。
// MobileResultsMap（検索結果マップ）の中心マーカーと同一の定義を使い、見た目も意味も揃える。
export const CENTER_SOURCE_ID = 'search-center'

// (検索の中心マーカー) 見た目: 赤い◎（二重円）= 白い円（赤い外枠）＋赤い中心点。
// 施設ピン（青い円・白い枠）とは色・形を明確に区別する。
export const CENTER_MARKER_RING_DEF = {
  id: 'search-center-ring',
  type: 'circle',
  source: CENTER_SOURCE_ID,
  paint: {
    'circle-radius': 7,
    'circle-color': '#ffffff',
    'circle-stroke-color': '#dc2626',
    'circle-stroke-width': 2.5,
  },
}
export const CENTER_MARKER_DOT_DEF = {
  id: 'search-center-dot',
  type: 'circle',
  source: CENTER_SOURCE_ID,
  paint: {
    'circle-radius': 2.5,
    'circle-color': '#dc2626',
  },
}

// (検索の中心マーカー) 中心（{lat, lon}）からマーカー用の GeoJSON を作る。
// null / 不正（座標が有限数でないなど）なら空の FeatureCollection（マーカー非表示）。
// 純粋関数（ユニットテストで「中心あり/なし」の生成を検証）。
export function centerMarkerGeoJSON(center) {
  if (!center || typeof center.lat !== 'number' || typeof center.lon !== 'number'
    || !Number.isFinite(center.lat) || !Number.isFinite(center.lon)) {
    return EMPTY_FC
  }
  return {
    type: 'FeatureCollection',
    features: [{
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [center.lon, center.lat] },
      properties: { kind: 'center' },
    }],
  }
}

// bbox({south, west, north, east}) → 閉じた矩形LineString（[経度, 緯度]順）。
// bbox.around がある（自治体以外の場所指定: 駅・寺社仏閣など）ときは
// 中心・半径の円（searchAreaGeometry のクローズドリング）を描画して
// 検索半径に合わせて表示する
export function bboxToOverlayGeoJSON(bbox) {
  const a = bbox && bbox.around
  if (a && Number.isFinite(a.radiusM) && Number.isFinite(a.lat) && Number.isFinite(a.lon)) {
    const ring = searchAreaGeometry(bbox, { lat: a.lat, lon: a.lon, radius: a.radiusM }).coordinates[0]
    return {
      type: 'FeatureCollection',
      features: [{
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: ring },
        properties: {}
      }]
    }
  }
  const { south, west, north, east } = bbox
  return {
    type: 'FeatureCollection',
    features: [{
      type: 'Feature',
      geometry: {
        type: 'LineString',
        coordinates: [
          [west, south],
          [east, south],
          [east, north],
          [west, north],
          [west, south]
        ]
      },
      properties: {}
    }]
  }
}

// bbox の同一性を判定するキー（fitBoundsの再実行防止・ソース維持判定用）
const bboxKey = (bbox) => `${bbox.south},${bbox.west},${bbox.north},${bbox.east}`

// 確定場所（地名入力・自治体選択）で fitBounds を実行する bboxSource
const FIT_BBOX_SOURCES = ['geocode', 'municipality']

// 検索範囲矩形レイヤ（青 #2563eb・実線）
export const BBOX_OVERLAY_LAYER_DEF = {
  id: BBOX_OVERLAY_LAYER,
  type: 'line',
  source: BBOX_OVERLAY_SOURCE,
  paint: {
    'line-color': '#2563eb',
    'line-width': 2.5,
    'line-opacity': 0.9
  }
}

/**
 * 結果マーカーのポップアップ内容をDOMノードで構築する（#38）。
 * setHTMLにタグ由来文字列を渡さず、全テキストはtextContentで設定する。
 * リンク（OSM/iD）はURL生成関数から生成する安全な<a>要素のみ。
 */
function buildPopupElement(result) {
  const root = document.createElement('div')
  root.className = 'map-popup-root'

  const nameEl = document.createElement('div')
  nameEl.className = 'map-popup-name'
  nameEl.textContent = facilityName(result)
  root.appendChild(nameEl)

  const metaEl = document.createElement('div')
  metaEl.className = 'map-popup-meta'
  metaEl.textContent = `${result.type} / ID: ${result.id}`
  root.appendChild(metaEl)

  const wc = wheelchairBadge(result.tags)
  if (wc) {
    const wcEl = document.createElement('div')
    wcEl.className = 'map-popup-wc'
    wcEl.textContent = wc.text.startsWith('♿') ? wc.text : `♿ ${wc.text}`
    root.appendChild(wcEl)
  }

  const linkRow = document.createElement('div')
  linkRow.className = 'map-popup-links'
  const osmLink = document.createElement('a')
  osmLink.href = buildOsmElementUrl(result)
  osmLink.target = '_blank'
  osmLink.rel = 'noopener'
  osmLink.className = 'map-popup-link'
  osmLink.textContent = '🔗 OpenStreetMapで開く'
  linkRow.appendChild(osmLink)
  root.appendChild(linkRow)

  // 主要タグ（name系・wheelchairを除く）を最大3件
  const keyTags = Object.entries(result.tags || {})
    .filter(([k]) => k !== 'name' && k !== 'name:ja' && k !== 'wheelchair')
    .slice(0, 3)
  for (const [k, v] of keyTags) {
    const tagEl = document.createElement('div')
    tagEl.className = 'map-popup-tag'
    tagEl.textContent = `${k}: ${v}`
    root.appendChild(tagEl)
  }

  return root
}

/**
 * 検索結果をクラスタリング用GeoJSONに変換する
 * (#62 第4ピース) bf 付きの項目（バリアフリー結果）は除外する:
 * 歩道ウェイの近似中心点が青い点として表示されるのを防ぐため。
 * 施設検索（bf なし）の表示は従来どおり。
 */
export function resultsToGeoJSON(results) {
  return {
    type: 'FeatureCollection',
    features: (Array.isArray(results) ? results : [])
      .filter((r) => !r.bf && r.lat != null && r.lon != null)
      .map((r) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [r.lon, r.lat] },
        properties: {
          type: r.type,
          id: r.id,
          key: `${r.type}/${r.id}`,
          name: r.name || null
        }
      }))
  }
}

/**
 * 地図コンポーネント（MapLibre GL版）
 *
 * 設計方針 (#29 + #41 + Task 2):
 * - state.bbox は「前回検索に使用したBBOX」であり、地図のpan/zoomでは更新されない
 * - (#41) 検索範囲は「検索する」押下時点の地図表示範囲（getBounds）で決定される
 * - (Task 2) 検索実行（useSearch の SET_BBOX）だけでカメラ位置・ズームを
 *   変更しない。カメラfitは確定場所（bboxSource: geocode/municipality）の
 *   確定時と、URL復元由来（bboxSource='url'）の初回適用時のみ。
 * - (#xx) 検索範囲矩形（BBOXオーバーレイ）: 確定場所（bboxSource:
 *   geocode/municipality）の bbox に対し青（#2563eb）の矩形を地図上に描画する。
 *   入力クリア・別範囲の確定で消える。検索由来（source='search'）・URL由来
 *   （source='url'）の bbox には矩形を描画しない。
 * - マーカーはネイティブクラスタリング（MapLibreのcluster、supercluster不要）で表示
 * - (#38) ポップアップはtextContentベースのDOMノードのみ（setHTML禁止）
 * - (#60) コンテナサイズ変化でmap.resize()（hidden→表示復帰時のタイル再描画）
 */
/**
 * @param {{center:[number,number], zoom:number}|null} [initialCamera=null]
 *   (#63) 再マウント時の初期カメラ（[経度, 緯度]順）。モバイル検索タブで
 *   トップ⇄フォーム切替時に地図が再マウントされるため、前の表示範囲を
 *   引き継ぐのに使う（URL復元bboxのfitBoundsは従来どおり優先される）。
 */
function MapView({ onMarkerClick = null, onMarkerTap = null, initialCamera = null, registerAsShared = true, onMapCreated = null }) {
  // (#63/#59) 複数タブ（検索・その他）で MapView を使う場合、共有インスタンス
  // （getMapInstance）として登録するのは1つだけにする。検索タブ側は既定で
  // 登録し、その他タブ側は registerAsShared=false で登録しない（独自に mapRef
  // で管理）。onMapCreated は map が生成されたときに呼ばれる（ブロック側の
  // mapRef に保持するため）。
  const containerRef = useRef(null)
  const mapInstanceRef = useRef(null)
  const loadedRef = useRef(false)
  const popupRef = useRef(null)
  const highlightMarkerRef = useRef(null)
  // (#41-1 / Task 2) URL復元bboxの初回fitフラグ（一度きり）
  const hasFitInitialBboxRef = useRef(false)
  // (#xx) 確定場所fit: 既にfit済みbboxのキー（同一bboxの再fit防止）
  const fittedBboxKeyRef = useRef(null)
  // (#xx) 確定場所fitの保留中bbox（コンテナ非表示（サイズ0）時に設定し、
  // 表示復帰（resize）時に適用）
  const pendingBboxFitRef = useRef(null)
  // (#xx) オーバーレイ矩形の同期済みbboxキー（同一範囲の重複setData防止）
  const overlayKeyRef = useRef(null)
  // (#60) アクティブ結果のハイライトマーカー
  const { state } = useApp()
  const { results, activeResultId, resultKind } = state

  // (#47) 最新のstateを常に読むためのref（イベントハンドラで旧stateを防ぐ）
  const stateRef = useRef(state)
  useEffect(() => { stateRef.current = state })
  const onMarkerClickRef = useRef(onMarkerClick)
  useEffect(() => { onMarkerClickRef.current = onMarkerClick })
  const onMarkerTapRef = useRef(onMarkerTap)
  useEffect(() => { onMarkerTapRef.current = onMarkerTap })

  // results/activeResultId の最新値（loadイベント内で使用する）
  const resultsRef = useRef(results)
  useEffect(() => { resultsRef.current = results })
  const activeResultIdRef = useRef(activeResultId)
  useEffect(() => { activeResultIdRef.current = activeResultId })

  // (#62) 結果データの地図反映（第4ピース）。
  // 注: maplibre-glのMapにはMap.setGeoJSON()がない（mapbox-gl由来のAPI）。
  // 正しいAPIは getSource(id).setData(geojson) である。
  // バリアフリー検索（resultKind='barrier_free'）の結果は専用ソース
  // （'barrier-free'、線+点）へ、POI検索の結果は既存のクラスタリングソース
  // （'results'）へ反映する。切り替わりで片側のデータを空にする。
  // setDataの順序は「先に旧データをクリア→後に新データを設定」とし、
  // 最終 setData が現在の表示対象になるようにする（モックの_lastGeoJSON参照用）。
  const syncData = () => {
    const map = mapInstanceRef.current
    if (!map || !loadedRef.current) return
    const s = stateRef.current
    const isBf = s.resultKind === 'barrier_free'
    const resultsSource = map.getSource(RESULTS_SOURCE)

    if (isBf) {
      setupBfLayers(map)
      if (resultsSource) resultsSource.setData(EMPTY_FC)
      const bfSource = map.getSource(BF_SOURCE)
      if (bfSource) bfSource.setData(barrierFreeToMapGeoJSON(s.results))
    } else {
      if (map.getSource(BF_SOURCE)) removeBfLayers(map)
      if (resultsSource) resultsSource.setData(resultsToGeoJSON(s.results))
    }
  }

  // (#60) アクティブ結果のハイライトマーカー管理
  const syncHighlight = () => {
    const map = mapInstanceRef.current
    if (!map || !loadedRef.current) return

    const activeId = activeResultIdRef.current
    const active = activeId
      ? resultsRef.current.find((r) => `${r.type}/${r.id}` === activeId)
      : null
    const valid = active && active.lat != null && active.lon != null

    if (!valid) {
      if (highlightMarkerRef.current) {
        highlightMarkerRef.current.remove()
        highlightMarkerRef.current = null
      }
      return
    }

    const lngLat = [active.lon, active.lat]
    if (!highlightMarkerRef.current) {
      const el = document.createElement('div')
      el.className = 'map-highlight-marker'
      const marker = new maplibregl.Marker({ element: el }).setLngLat(lngLat)
      // (#38) 名称はsetText（プレーンテキスト）
      marker.setPopup(new maplibregl.Popup({ offset: 14 }).setText(active.name || '選択中の施設'))
      marker.addTo(map)
      highlightMarkerRef.current = marker
    } else {
      highlightMarkerRef.current.setLngLat(lngLat)
    }
  }

  // (#xx) 確定場所かどうか（入力・選択で確定した geocode/municipality 由来のみ）。
  // 検索実行（source='search'）・URL復元（source='url'）の bbox は「確定場所」では
  // なく、矩形を描画しない（地図移動・検索のたびに矩形が出入りしないための
  // 区分け。モックの _lastGeoJSON 上書き回避にも寄与する）。
  const isConfirmedBbox = (s) =>
    !!s.bbox && isValidBbox(s.bbox) &&
    (s.bboxSource === 'geocode' || s.bboxSource === 'municipality')

  // (#xx) 検索範囲矩形オーバーレイを確定場所（state.bbox）と同期する。
  // 確定場所（geocode/municipality）: 青（#2563eb）の矩形を描画
  //   （ソース・レイヤ未作成なら作成）。
  // それ以外（検索由来・URL由来・null・無効）: 矩形を描画しない。
  //   既存のオーバーレイがあれば削除する（入力クリア・範囲変更時）。
  const syncBboxOverlay = () => {
    const map = mapInstanceRef.current
    if (!map || !loadedRef.current) return
    const s = stateRef.current
    if (isConfirmedBbox(s)) {
      if (!map.getSource(BBOX_OVERLAY_SOURCE)) {
        map.addSource(BBOX_OVERLAY_SOURCE, { type: 'geojson', data: EMPTY_FC })
        map.addLayer(BBOX_OVERLAY_LAYER_DEF)
      }
      map.getSource(BBOX_OVERLAY_SOURCE).setData(bboxToOverlayGeoJSON(s.bbox))
    } else if (map.getSource(BBOX_OVERLAY_SOURCE)) {
      map.removeLayer(BBOX_OVERLAY_LAYER)
      map.removeSource(BBOX_OVERLAY_SOURCE)
    }
  }

  // (#xx) 中心マーカー（赤い◎）を確定場所（state.bbox）と同期する。
  // 確定場所（geocode/municipality）: searchCenterOf の中心点に赤い◎を描画
  //   （ソース・レイヤ未作成なら作成）。施設ピンのレイヤとは別ソースで、
  //   クリック対象にはならない（clickハンドラは登録しない）。
  // それ以外（検索由来・URL由来・null・無効）: マーカーを描画しない。
  //   既存のソースがあれば削除する（入力クリア・範囲変更時）。
  const syncCenterMarker = () => {
    const map = mapInstanceRef.current
    if (!map || !loadedRef.current) return
    const s = stateRef.current
    if (isConfirmedBbox(s)) {
      if (!map.getSource(CENTER_SOURCE_ID)) {
        map.addSource(CENTER_SOURCE_ID, { type: 'geojson', data: EMPTY_FC })
        map.addLayer(CENTER_MARKER_RING_DEF)
        map.addLayer(CENTER_MARKER_DOT_DEF)
      }
      map.getSource(CENTER_SOURCE_ID).setData(centerMarkerGeoJSON(searchCenterOf(s.bbox)))
    } else if (map.getSource(CENTER_SOURCE_ID)) {
      map.removeLayer(CENTER_MARKER_DOT_DEF.id)
      map.removeLayer(CENTER_MARKER_RING_DEF.id)
      map.removeSource(CENTER_SOURCE_ID)
    }
  }

  // (#xx) 確定場所bboxに対しカメラを中心点へ移動する（fitBoundsではなく）。
  // 中心点は searchCenterOf(bbox)（自治体は代表点、それ以外はbbox中心）。
  // ズームは従来のfitBoundsでそのbboxが収まる水準（bboxFitZoom）を目安にし、
  // 中心点が画面中央に来るようにする（中心点だけへ寄せて範囲の手がかりを失わない）。
  const applyBboxFit = (map, bbox) => {
    const center = searchCenterOf(bbox)
    const el = containerRef.current
    const r = el ? el.getBoundingClientRect() : null
    const zoom = r && r.width > 0 && r.height > 0
      ? bboxFitZoom(bbox, { width: r.width, height: r.height, padding: 40, maxZoom: 17 })
      : DEFAULT_ZOOM
    map.panTo([center.lon, center.lat], { duration: 800 })
    map.zoomTo(zoom, { duration: 800 })
    fittedBboxKeyRef.current = bboxKey(bbox)
  }

  // 結果マーカー（点レイヤ）のクリック処理。
  // POINT_LAYER（POI）と BF_NODE_LAYER（バリアフリーノード）で共有する。
  const makeFeatureClickHandler = (map) => (e) => {
    const key = e.features?.[0]?.properties?.key
    if (!key) return
    const result = stateRef.current.results.find((r) => `${r.type}/${r.id}` === key)
    if (!result) return

    // POI説明枠への通知（ポップアップと並行して呼び出す）
    if (onMarkerTapRef.current) {
      onMarkerTapRef.current(result)
    }

    const closePopup = () => {
      if (popupRef.current) {
        popupRef.current.remove()
        popupRef.current = null
      }
    }

    // (#59) モバイル: マーカータップで施設詳細ボトムシートを開く（ポップアップ非表示）
    if (onMarkerClickRef.current) {
      closePopup()
      onMarkerClickRef.current(result)
      return
    }

    // PC: onMarkerTap が設定されている場合はポップアップを廃止し、
    // 説明枠に一本化する（PC版 SearchTabContent で onMarkerTap を渡す）。
    if (onMarkerTapRef.current) {
      closePopup()
      return
    }

    closePopup()
    // (#38) ポップアップ内容はDOMノード（textContent）のみ
    // (#62 第4ピース) バリアフリー項目は buildPopupElement を流用し、
    // 表示名を barrierFreeLabel（例: 歩道・点字ブロックあり）に置き換える。
    // OSMリンク・ID表示等はそのまま（最小限の表示）。
    const popupData = result.bf ? { ...result, name: barrierFreeLabel(result) } : result
    const popup = new maplibregl.Popup({ offset: 10, closeButton: true })
      .setLngLat(e.lngLat)
      .setDOMElement(buildPopupElement(popupData))
    popup.addTo(map)
    popupRef.current = popup
  }

  // クリック・カーソルハンドラ（load後にレイヤが存在的になってから有効）
  const setupInteractions = (map) => {
    map.on('click', POINT_LAYER, makeFeatureClickHandler(map))

    // クラスタクリック → メンバー範囲へ拡大（ユーザー操作によるfitは許可）
    map.on('click', CLUSTERS_LAYER, (e) => {
      const clusterId = e.features?.[0]?.properties?.cluster_id
      if (clusterId == null) return
      const features = map.querySourceFeatures(RESULTS_SOURCE, {
        cluster: clusterId,
        clusterProperties: { expandToSingle: true }
      }) || []
      if (features.length === 0) return
      let west = 180, south = 90, east = -180, north = -90
      for (const f of features) {
        const [x, y] = f.geometry.coordinates
        if (x < west) west = x
        if (x > east) east = x
        if (y < south) south = y
        if (y > north) north = y
      }
      map.fitBounds([[west, south], [east, north]], { padding: 40, maxZoom: 17, duration: 800 })
    })

    // ポインタカーソル
    for (const layerId of [POINT_LAYER, CLUSTERS_LAYER]) {
      map.on('mouseenter', layerId, () => {
        const canvas = map.getCanvas?.()
        if (canvas) canvas.style.cursor = 'pointer'
      })
      map.on('mouseleave', layerId, () => {
        const canvas = map.getCanvas?.()
        if (canvas) canvas.style.cursor = ''
      })
    }
  }

  // (#62) バリアフリー結果のソース・レイヤ setup（第4ピース）。
  // getSource が存在すればスキップ（重複追加防止）。
  const setupBfLayers = (map) => {
    if (map.getSource(BF_SOURCE)) return
    map.addSource(BF_SOURCE, {
      type: 'geojson',
      data: EMPTY_FC,
      // (#xx) スロープのグラデーション（line-gradient）に必要
      lineMetrics: true
    })
    map.addLayer(BF_LINE_CASING_LAYER_DEF)
    map.addLayer(BF_LINE_LAYER_DEF)
    map.addLayer(BF_NODE_LAYER_DEF)
    // (#xx) スロープの「上がり/下り」グラデーションレイヤー
    for (const def of BF_LINE_GRADIENT_LAYER_DEFS) {
      map.addLayer(def)
    }
    // (#62 第4ピース) 線（way）・点（node）のクリックでポップアップを表示。
    // ポイントレイヤ（POINT_LAYER）と同一のハンドラを共有する。
    for (const layerId of [BF_LINE_LAYER, BF_NODE_LAYER]) {
      map.on('click', layerId, makeFeatureClickHandler(map))
      map.on('mouseenter', layerId, () => {
        const canvas = map.getCanvas?.()
        if (canvas) canvas.style.cursor = 'pointer'
      })
      map.on('mouseleave', layerId, () => {
        const canvas = map.getCanvas?.()
        if (canvas) canvas.style.cursor = ''
      })
    }
  }

  // (#62) バリアフリーレイヤの削除（POI検索へ切り返したとき）
  const removeBfLayers = (map) => {
    if (!map.getSource(BF_SOURCE)) return
    map.removeLayer('bf-line-casing')
    map.removeLayer(BF_LINE_LAYER)
    map.removeLayer(BF_NODE_LAYER)
    for (const def of BF_LINE_GRADIENT_LAYER_DEFS) {
      map.removeLayer(def.id)
    }
    map.removeSource(BF_SOURCE)
  }

  const setupResultLayers = (map) => {
    if (map.getSource(RESULTS_SOURCE)) return
    map.addSource(RESULTS_SOURCE, {
      type: 'geojson',
      data: EMPTY_FC,
      cluster: true,
      clusterRadius: CLUSTER_RADIUS,
      clusterMaxZoom: CLUSTER_MAX_ZOOM
    })
    map.addLayer(POINT_LAYER_DEF)
    map.addLayer(CLUSTERS_LAYER_DEF)
    map.addLayer(CLUSTER_COUNT_LAYER_DEF)
    setupInteractions(map)
  }

  // Initialize map
  useEffect(() => {
    if (!containerRef.current || mapInstanceRef.current) return

    // URL復元bbox（bboxSource='url'）があれば中心・ズームをそれに合わせる。
    // (Task 2) 検索由来のbboxでは初期カメラをBBOXに依存させない。
    const s0 = stateRef.current
    const initialBbox = (s0.bbox && s0.bboxSource === 'url') ? s0.bbox : null
    const center = initialCamera && Array.isArray(initialCamera.center) && initialCamera.center.length === 2
      ? initialCamera.center
      : initialBbox
        ? [(initialBbox.west + initialBbox.east) / 2, (initialBbox.south + initialBbox.north) / 2]
        : DEFAULT_CENTER
    const zoom = initialCamera && initialCamera.zoom != null
      ? initialCamera.zoom
      : (initialBbox ? 12 : DEFAULT_ZOOM)

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: BASEMAP_STYLE,
      center,
      zoom,
      // 本アプリは平面（top-down）地図。pitchを常に0に固定し、回転操作での
      // 連動ピッチ（pitchWithRotate既定true）も無効化する。回転自体は有効。
      maxPitch: 0,
      pitchWithRotate: false
    })
    // Leaflet版は左上のズームコントロール。MapLibre標準は右上のため
    // 地名検索ツールバー（右上）と重ならないよう左上に配置。
    map.addControl(new maplibregl.NavigationControl(), 'top-left')
    // 現在地ボタン: タップで現在地へ移動する (ユーザー指示 2026-12-01、全地図共通)
    map.addControl(new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: false }), 'bottom-right')

    mapInstanceRef.current = map
    if (registerAsShared) setMapInstance(map)
    if (onMapCreated) onMapCreated(map)
    hasFitInitialBboxRef.current = false

    map.on('load', () => {
      loadedRef.current = true

      setupResultLayers(map)

      // (#41-1 / Task 2) URL復元由来のBBOXの場合のみ一度だけfit。
      // 検索由来（bboxSource==='search'）のbboxではカメラを変更しない。
      const s = stateRef.current
      if (s.bbox && s.bboxSource === 'url' && !hasFitInitialBboxRef.current) {
        map.fitBounds(
          [[s.bbox.west, s.bbox.south], [s.bbox.east, s.bbox.north]],
          { padding: 20 }
        )
        hasFitInitialBboxRef.current = true
      }

      // (#xx) 検索範囲矩形オーバーレイを描画（マウント時点でbboxが設定されていた場合）
      syncBboxOverlay()

      // (#xx) 確定場所の中心マーカーを描画（マウント時点でbboxが設定されていた場合）
      syncCenterMarker()

      // (#xx) マウント時に保留されていた確定場所fitを適用
      const pendingFit = pendingBboxFitRef.current
      if (pendingFit && isValidBbox(pendingFit) &&
          FIT_BBOX_SOURCES.includes(stateRef.current.bboxSource)) {
        applyBboxFit(map, pendingFit)
        pendingBboxFitRef.current = null
      }

      // (#62) バリアフリー検索の結果なら専用ソース・レイヤもsetupして反映
      syncData()
      syncHighlight()
    })

    // (#41-3/#60) コンテナのsize変化（タブのhidden↔表示切替など）でresize()。
    // display:none→表示復帰時、sizeが0だったコンテナにタイル再描画が走らず
    // 古いタイルのままであるのを防ぐ。
    let roTimer = null
    const ro = new ResizeObserver(() => {
      if (roTimer) clearTimeout(roTimer)
      roTimer = setTimeout(() => {
        const el = containerRef.current
        if (!el || !mapInstanceRef.current) return
        const r = el.getBoundingClientRect()
        if (r.width > 0 && r.height > 0) {
          mapInstanceRef.current.resize()
          // (#xx) 非表示中に保留されていた確定場所fitを適用（トップ→フォーム等）
          const pending = pendingBboxFitRef.current
          if (pending && isValidBbox(pending) &&
              FIT_BBOX_SOURCES.includes(stateRef.current.bboxSource)) {
            applyBboxFit(mapInstanceRef.current, pending)
            pendingBboxFitRef.current = null
          }
        }
      }, 100)
    })
    ro.observe(containerRef.current)

    return () => {
      ro.disconnect()
      if (roTimer) clearTimeout(roTimer)
      if (highlightMarkerRef.current) {
        highlightMarkerRef.current.remove()
        highlightMarkerRef.current = null
      }
      if (popupRef.current) {
        popupRef.current.remove()
        popupRef.current = null
      }
      map.remove()
      mapInstanceRef.current = null
      loadedRef.current = false
      if (registerAsShared) setMapInstance(null)
    }
  }, [])

  // ウィンドウリサイズで地図サイズを再調整
  useEffect(() => {
    let timer = null
    const onResize = () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        if (mapInstanceRef.current && typeof mapInstanceRef.current.resize === 'function') {
          mapInstanceRef.current.resize()
        }
      }, 100)
    }
    window.addEventListener('resize', onResize)
    return () => {
      if (timer) clearTimeout(timer)
      window.removeEventListener('resize', onResize)
    }
  }, [])

  // (#xx) 検索範囲矩形オーバーレイを state.bbox / bboxSource の変化に合わせて更新する。
  // 確定場所（geocode/municipality）→ 矩形描画 / それ以外 → オーバーレイ削除。
  // 同一範囲（bbox値が同じ）の再dispatch（useSearchが毎検索で同じbboxを
  // SET_BBOXし直すケース）では再setDataしない（モックの_lastGeoJSONが矩形で
  // 上書きされないようにする）。
  useEffect(() => {
    if (isConfirmedBbox(state)) {
      const key = bboxKey(state.bbox)
      if (overlayKeyRef.current === key) return
      overlayKeyRef.current = key
    } else {
      overlayKeyRef.current = null
    }
    syncBboxOverlay()
    syncCenterMarker()
  }, [state.bbox, state.bboxSource])

  // (#xx) 確定場所bbox（source: geocode/municipality）でカメラを中心点へ移動する
  // （fitBoundsではない）。確定（bboxの変化）時のみ適用。値が変わらない再dispatch
  // （useSearchが検索ごとに同じbboxをSET_BBOXする）では再適用しない
  // - bboxがnull（クリア）になるとfitフラグをリセットし、同じ場所の再確定で
  //   再度適用できるようにする
  // - コンテナ非表示（サイズ0、例: トップ画面・別タブ中）は保留し、地図が
  //   表示されてから適用する（ResizeObserver / load イベントで適用）
  useEffect(() => {
    const { bbox, bboxSource } = state
    const valid = bbox && isValidBbox(bbox) && FIT_BBOX_SOURCES.includes(bboxSource)
    if (!valid) {
      fittedBboxKeyRef.current = null
      pendingBboxFitRef.current = null
      return
    }
    const map = mapInstanceRef.current
    if (!map || !loadedRef.current) {
      // 地図未ロード: loadイベントで適用する
      pendingBboxFitRef.current = bbox
      return
    }
    const key = bboxKey(bbox)
    if (fittedBboxKeyRef.current === key) return // 既にfit済み
    const el = containerRef.current
    const r = el ? el.getBoundingClientRect() : null
    if (r && r.width > 0 && r.height > 0) {
      applyBboxFit(map, bbox)
    } else {
      pendingBboxFitRef.current = bbox
    }
  }, [state.bbox, state.bboxSource])

  // 結果マーカー更新（クラスタリングGeoJSON / バリアフリー線・点GeoJSON）
  // (#62) resultKind にも従い、POI⇄バリアフリーのソース切り替えを行う。
  useEffect(() => {
    const map = mapInstanceRef.current
    if (!map || !loadedRef.current) return
    // 旧ポップアップは閉じる（参照していた要素が更新されるため）
    if (popupRef.current) {
      popupRef.current.remove()
      popupRef.current = null
    }
    // (Task 11) maplibre-glにはMap.setGeoJSON()が存在しない（mapbox-glのAPI）ため、
    // 検索結果の反映は getSource().setData() で行う。
    syncData()
  }, [results, resultKind])

  // Highlight active result — panToで移動（BBOX・ズームは変更しない）
  // 解除（activeResultId=null）時にもsyncHighlight()を実行し、
  // 既存のハイライトマーカーを削除する
  useEffect(() => {
    const map = mapInstanceRef.current
    if (!map || !loadedRef.current) return
    if (activeResultId) {
      const result = results.find((r) => `${r.type}/${r.id}` === activeResultId)
      if (result && result.lat != null && result.lon != null) {
        map.panTo([result.lon, result.lat], { duration: 500 })
      }
    }
    syncHighlight()
  }, [activeResultId, results])

  return (
    <div className="absolute inset-0">
      <div ref={containerRef} className="w-full h-full" />
      {/* (#62) 凡例（BarrierFreeLegend）は MapView 内で描画しない。
          親レイアウトの地図ブロック側（固定領域）に通常のフローで描画し、
          リスト・本文のスクロールで凡例が流れていかないようにする。 */}
    </div>
  )
}

export default withMapFallback(MapView)
