import { withMapFallback } from './MapFallback'
import React, { useEffect, useRef } from 'react'
import * as maplibregl from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import { useApp } from '../context/AppContext'
import { setMapInstance } from '../hooks/useMapRef'
import { isValidBbox } from '../utils/searchBbox'
import { searchCenterOf, bboxFitZoom, searchAreaGeometry } from '../utils/geo'
import { BASEMAP_STYLE } from '../utils/mapStyle'
import { NODE_ROLE_COLORS, BF_NEW_ELEMENT_COLORS, PASSABILITY_COLORS } from '../utils/barrierFreeGeoJSON'
import { attachHeadingCone } from '../utils/mapHeadingCone'

// Default center: Osaka, Japan（MapLibreは[経度, 緯度]順）
const DEFAULT_CENTER = [135.5023, 34.6937]
const DEFAULT_ZOOM = 13

// (#xx) 検索範囲地図は地物（POI点・バリアフリー地物）を描画しないため、
// 検索結果用のソース・レイヤは持たない。残るのは検索範囲（矩形/円）・
// 中心マーカーのみ。
// 空のFeatureCollection（ソース作成時の初期データ。共有して再利用する）
const EMPTY_FC = { type: 'FeatureCollection', features: [] }

// (#xx) 以下のバリアフリーレイヤ定義は「地図で検索」の地図では使わないが、
// MobileResultsMap（検索結果マップ）が共有定義として import するため残す。
// (#62) バリアフリー結果用のソース・レイヤID（第4ピース）
const BF_SOURCE = 'barrier-free'
const BF_LINE_LAYER = 'bf-line'
const BF_NODE_LAYER = 'bf-node'
// (修正) バリアフリー結果マップの当たり判定専用レイヤ（透明：見た目を変えない）。
const BF_LINE_HIT_LAYER = 'bf-line-hit'
const BF_NODE_HIT_LAYER = 'bf-node-hit'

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
 * 地図コンポーネント（MapLibre GL版）—「地図で検索」用の範囲指定地図。
 *
 * (#xx 2026-12-18) この地図は検索範囲を決めるためのもの。検索結果の地物
 * （POI点・バリアフリー地物）は表示せず、クリックで施設詳細やポップアップ
 * を出さない。描画するのは検索範囲（矩形/円オーバーレイ）と確定場所の
 * 中心マーカーのみ。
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
 * - (#60) コンテナサイズ変化でmap.resize()（hidden→表示復帰時のタイル再描画）
 */
/**
 * @param {{center:[number,number], zoom:number}|null} [initialCamera=null]
 *   (#63) 再マウント時の初期カメラ（[経度, 緯度]順）。モバイル検索タブで
 *   トップ⇄フォーム切替時に地図が再マウントされるため、前の表示範囲を
 *   引き継ぐのに使う（URL復元bboxのfitBoundsは従来どおり優先される）。
 * @param {boolean} [visible=true] (#xx 2026-12-19) 地図が表示中かどうか
 *   （「地図で検索」タブが選択されている等）。false→true への遷移（地図が
 *   表示される）時に、検索済み（state.bbox が有効）なら最後に検索した場所
 *   （検索中心）へカメラを再センターする。未検索（bboxなし）では何もしない。
 *   初期マウントが visible=true の場合は既にアクティブとみなし再センターしない
 *   （従来の挙動を維持。LocationSearchBlock は常に明示的に渡す）。
 */
function MapView({ initialCamera = null, registerAsShared = true, onMapCreated = null, visible = true }) {
  // (#63/#59) 複数タブ（検索・その他）で MapView を使う場合、共有インスタンス
  // （getMapInstance）として登録するのは1つだけにする。検索タブ側は既定で
  // 登録し、その他タブ側は registerAsShared=false で登録しない（独自に mapRef
  // で管理）。onMapCreated は map が生成されたときに呼ばれる（ブロック側の
  // mapRef に保持するため）。
  const containerRef = useRef(null)
  const mapInstanceRef = useRef(null)
  const loadedRef = useRef(false)
  // (#41-1 / Task 2) URL復元bboxの初回fitフラグ（一度きり）
  const hasFitInitialBboxRef = useRef(false)
  // (#xx) 確定場所fit: 既にfit済みbboxのキー（同一bboxの再fit防止）
  const fittedBboxKeyRef = useRef(null)
  // (#xx) 確定場所fitの保留中bbox（コンテナ非表示（サイズ0）時に設定し、
  // 表示復帰（resize）時に適用）
  const pendingBboxFitRef = useRef(null)
  // (#xx) オーバーレイ矩形の同期済みbboxキー（同一範囲の重複setData防止）
  const overlayKeyRef = useRef(null)
  // (#xx) アクティブ化再センター（2026-12-19）: 前回の visible 値
  // （false→true 遷移でのみ再センターを実行するため）
  const prevVisibleRef = useRef(visible)
  // (#xx) アクティブ化再センターの保留フラグ（アクティブ化時点で地図未ロードまたは
  // コンテナ非表示（サイズ0）のときに立て、loadイベント/ResizeObserverで表示確認後に適用）
  const pendingActivateRef = useRef(false)
  const { state } = useApp()

  // (#47) 最新のstateを常に読むためのref（イベントハンドラで旧stateを防ぐ）
  const stateRef = useRef(state)
  useEffect(() => { stateRef.current = state })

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

  // (#xx 2026-12-19) 地図表示時の検索中心への再センター（「地図で検索」タブの
  // アクティブ化: visible false→true 遷移時に呼ぶ）。最後に検索した場所
  // （searchCenterOf(state.bbox)）へカメラを移動し、ズームはそのbboxが収まる
  // 水準（applyBboxFit と同じ）。bbox の source 区分（geocode/municipality/
  // search/url）に関わらず有効なbboxなら対象にする（state.bbox は「前回検索に
  // 使用したBBOX」のため、いずれも「最後に検索した場所」である）。
  // - 未検索（bboxなし・無効）: 移動しない（従来どおり）
  // - 確定場所fitの保留（pendingBboxFitRef）があるときは、同じ目的地（state.bbox
  //   と同一）なので保留をここで消費してまとめて適用する（後からload/ResizeObserver
  //   の保留fit経路で二重適用されないようにする）
  const recenterToSearch = (map) => {
    const s = stateRef.current
    const bbox = s.bbox
    if (!bbox || !isValidBbox(bbox)) return
    pendingBboxFitRef.current = null
    applyBboxFit(map, bbox)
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
    // 現在地ボタン: タップで現在地へ移動し、追従し続ける (ユーザー指示 2026-12-20、
    // 全閲覧地図共通)。追従中はユーザーが手で地図を動かすと止まる（標準挙動）。
    const geolocateControl = new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: true })
    map.addControl(geolocateControl, 'bottom-right')
    // デバイスの向き（コンパス方位）を現在地マーカーにコーン（扇形）で表示する
    // （ユーザー指示 2026-12-20）。iOS は現在地ボタン押下時に許可を求める。
    // 許可が無い・非対応なら従来どおり点のみ。
    const detachHeadingCone = attachHeadingCone(map, geolocateControl)

    mapInstanceRef.current = map
    if (registerAsShared) setMapInstance(map)
    if (onMapCreated) onMapCreated(map)
    hasFitInitialBboxRef.current = false

    map.on('load', () => {
      loadedRef.current = true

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
      let pendingFitApplied = false
      if (pendingFit && isValidBbox(pendingFit) &&
          FIT_BBOX_SOURCES.includes(stateRef.current.bboxSource)) {
        applyBboxFit(map, pendingFit)
        pendingBboxFitRef.current = null
        pendingFitApplied = true
      }

      // (#xx 2026-12-19) アクティブ化の保留再センター: コンテナが表示中ならここで
      // 適用する（直前に確定場所fitを適用した場合は同じ目的地なのでスキップ）。
      // 非表示なら ResizeObserver に残す（表示時に正しいズームで適用される）
      if (pendingActivateRef.current) {
        const el = containerRef.current
        const r = el ? el.getBoundingClientRect() : null
        if (r && r.width > 0 && r.height > 0) {
          pendingActivateRef.current = false
          if (!pendingFitApplied) recenterToSearch(map)
        }
      }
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
          let pendingFitApplied = false
          if (pending && isValidBbox(pending) &&
              FIT_BBOX_SOURCES.includes(stateRef.current.bboxSource)) {
            applyBboxFit(mapInstanceRef.current, pending)
            pendingBboxFitRef.current = null
            pendingFitApplied = true
          }
          // (#xx 2026-12-19) アクティブ化の保留再センターを適用（非表示→表示）。
          // 直前に確定場所fitを適用した場合は同じ目的地なのでスキップ
          if (pendingActivateRef.current) {
            pendingActivateRef.current = false
            if (!pendingFitApplied) recenterToSearch(mapInstanceRef.current)
          }
        }
      }, 100)
    })
    ro.observe(containerRef.current)

    return () => {
      ro.disconnect()
      if (roTimer) clearTimeout(roTimer)
      detachHeadingCone()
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

  // (#xx 2026-12-19) 地図の表示化（visible false→true 遷移）時に最後に検索した
  // 場所（検索中心）へ再センターする。「地図で検索」タブを開くたびに検索範囲の
  // 中心へ合わせる（ユーザーが地図を動かした後の再選択でも毎回合わせるのは
  // 仕様どおり。タブ内のパン/ズームは壊さない＝遷移時のみ実行）。
  // - 初回マウント（prev===visible）では発火しない（従来挙動を維持）
  // - 地図未ロード・コンテナ非表示（サイズ0）は保留し、load/ResizeObserverで適用
  useEffect(() => {
    const prev = prevVisibleRef.current
    prevVisibleRef.current = visible
    if (!visible || prev) return
    const map = mapInstanceRef.current
    const el = containerRef.current
    const r = el ? el.getBoundingClientRect() : null
    if (!map || !loadedRef.current || !r || r.width <= 0 || r.height <= 0) {
      pendingActivateRef.current = true
      return
    }
    recenterToSearch(map)
  }, [visible])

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
