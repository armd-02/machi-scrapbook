// @vitest-environment jsdom
/**
 * (#xx) 地図モード（フォーム表示）の場所入力 E2E テスト
 *
 * 検索タブのフォーム表示・地図モードでは「どの街・エリアで探す？」セクションに
 * 場所入力欄を置く（トップの QuickTopIntro「どのあたりの場所？」と同様の挙動）。
 * 本テストはその統合挙動を検証する:
 *
 * - 地図モードの「どの街・エリアで探す？」セクションに場所入力欄＋検索範囲カード
 *   ＋「地名検索」ボタン
 * - 地名入力でサジェスト（自治体ローカル計算＋Overpass 周辺キャッシュの
 *   端末内照合。Nominatim は入力中に叩かない）→ 候補タップで検索エリアを設定
 *   （入力が緑＋候補の表示名（displayName）が入る＋ state.bbox に
 *    bboxSource: geocode で設定）
 * - 「地名検索」ボタン（または Enter）で Nominatim ジオコード → 単一候補で
 *   エリアが設定される（viewbox 付き。現在位置 mock が有効なら）
 * - 自治体の完全一致名は source: municipality で設定される
 * - 複数候補はリストを提示し、タップで選択（1件を勝手に選ばない）
 * - 確定場所（geocode/municipality）は MapView に渡り、地図上に青い矩形
 *   （BBOXオーバーレイ）が描画され、fitBounds でその範囲にfitする
 * - 検索は確定した範囲で実行される（地図の現在表示範囲ではなく確定bbox。
 *    resolveSearchBbox の source 優先判定の統合検証）
 * - 入力をクリアすると矩形が消え、検索範囲は地図の現在表示範囲に戻る
 *
 * MapLibre GLはWebGLが必要でjsdomでは初期化できないためモジュール全体を
 * モックする（mobileLayout.test.jsx と同じパターン）。
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within, cleanup, act } from '@testing-library/react'
import App from '../../../App'
import { getMapInstance } from '../../../hooks/useMapRef'
import { clearCache } from '../../../utils/overpass'
import { loadMunicipalities } from '../../../utils/municipalities'
import { bboxFitZoom, aroundSearchArea, searchAreaGeometry } from '../../../utils/geo'
import { CATEGORY_GROUPS, getCategoriesForPurpose } from '../../../data/categories'

const mockState = vi.hoisted(() => ({ api: null }))
vi.mock('maplibre-gl', async () => {
  const mod = await import('../../../test/maplibreMock')
  mockState.api = mod.createMapLibreMock()
  return mockState.api
})

// ===== テスト用データ =====
const MUNI_DATA = {
  municipalities: [
    { code: '271000', prefCode: '27', prefecture: '大阪府', name: '東大阪市', adminLevel: 8, bbox: { south: 34.56, west: 135.34, north: 34.72, east: 135.52 } },
    // 距離順統一テスト用: 現在位置 mock（34.7, 135.5）から約88km離れた自治体。
    // 「桑名」入力では自治体「桑名市」と駅「桑名駅」が同時に候補になる
    // （前方一致は2文字以上のため「桑名」を使う）
    { code: '29208', prefCode: '29', prefecture: '三重県', name: '桑名市', adminLevel: 8, bbox: { south: 34.5, west: 136.3, north: 34.7, east: 136.6 } },
  ]
}

// 全国駅ファイル（stations.json）のフィクスチャ行（[名前, 緯度, 経度, 種別]。
// 種別: 0=駅・1=路面電車・2=ケーブルカー）。梅田駅は現在位置 mock
// （34.7, 135.5）直下（距離0）、東京駅は遠方（約400km）
const STATION_ROWS = [
  ['梅田駅', 34.7, 135.5, 0],
  ['東京駅', 35.688, 139.766, 0],
  ['西長田ゆりの里', 34.702, 135.49, 1],
  ['美智駅', 34.29, 135.29, 2],
  // 距離順統一テスト用: 現在位置 mock（34.7, 135.5）の約150m先に置く「桑名駅」
  ['桑名駅', 34.701, 135.501, 0],
]

// 「梅田」ジオコード候補（searchAreaFromGeocode による約1km²未満拡大の対象外:
// 範囲が約4.3km²のためそのまま採用される）
const UEDA_ROW = {
  lat: '34.700000',
  lon: '135.500000',
  display_name: '大阪府大阪市北区梅田1丁目',
  name: '梅田',
  type: 'suburb',
  boundingbox: ['34.69', '34.71', '135.49', '135.51'],
  address: { state: '大阪府', county: '北区', city: '大阪市' },
}

const KAGOSHI_UEMACHI_ROW = {
  lat: '31.591600',
  lon: '130.697500',
  display_name: '上本町, 鹿児島市, 鹿児島県, 日本',
  name: '上本町',
  type: 'suburb',
  boundingbox: ['31.58', '31.60', '130.68', '130.71'],
  address: { state: '鹿児島県', city: '鹿児島市' },
}
const OSAKA_UEMACHI_ROW = {
  lat: '34.700000',
  lon: '135.500000',
  display_name: '上本町, 大阪市北区, 大阪府, 日本',
  name: '上本町',
  type: 'suburb',
  boundingbox: ['34.69', '34.71', '135.49', '135.51'],
  address: { state: '大阪府', county: '北区', city: '大阪市' },
}

// 「上本町」複数候補（viewbox 付きの距離順再ソート検証用）。同名で座標・
// 住所ラベルを変えている（重複除去されない）。現在位置 mock（34.7, 135.5）
// からの距離: 大阪市北区 0km < 吹田市 約1.5km < 香芝市 約14km <
// 桑名市 約178km < 東京都新宿区 約397km < 鹿児島市 約564km
const UEMACHI_SUITA_ROW = {
  lat: '34.710000',
  lon: '135.510000',
  display_name: '上本町, 吹田市, 大阪府, 日本',
  name: '上本町',
  type: 'suburb',
  boundingbox: ['34.70', '34.72', '135.50', '135.52'],
  address: { state: '大阪府', city: '吹田市' },
}
const UEMACHI_KASUGANO_ROW = {
  lat: '34.800000',
  lon: '135.600000',
  display_name: '上本町, 香芝市, 奈良県, 日本',
  name: '上本町',
  type: 'suburb',
  boundingbox: ['34.79', '34.81', '135.59', '135.61'],
  address: { state: '奈良県', city: '香芝市' },
}
const UEMACHI_KUWANA_ROW = {
  lat: '33.200000',
  lon: '134.900000',
  display_name: '上本町, 桑名市, 三重県, 日本',
  name: '上本町',
  type: 'suburb',
  boundingbox: ['33.19', '33.21', '134.89', '134.91'],
  address: { state: '三重県', city: '桑名市' },
}
const UEMACHI_TOKYO_ROW = {
  lat: '35.700000',
  lon: '139.700000',
  display_name: '上本町, 新宿区, 東京都, 日本',
  name: '上本町',
  type: 'suburb',
  boundingbox: ['35.69', '35.71', '139.69', '139.71'],
  address: { state: '東京都', city: '新宿区' },
}

// 「大阪府」（都道府県レベル・広すぎる）ジオコード候補
const OSAKA_PREFECTURE_ROW = {
  lat: '34.600000',
  lon: '135.500000',
  display_name: '大阪府, 日本',
  name: '大阪府',
  type: 'administrative_area',
  addresstype: 'province',
  boundingbox: ['34.20', '35.40', '135.00', '136.50'],
  address: { state: '大阪府' },
}

// 梅田エリア（34.69–34.71 / 135.49–135.51）の内側にあるカフェ。
// 検索結果はクライアント側で検索bboxによりフィルタされるため、要素はこの
// 範囲内に置く（mock地図の既定表示範囲 34.8–34.9 / 135.4–135.6 の外）。
const OVERPASS_ELEMENTS = [
  { type: 'node', id: 1001, lat: 34.695, lon: 135.495, tags: { name: 'テスト珈琲店', amenity: 'cafe', cuisine: 'coffee', 'addr:suburb': '梅田' } },
]

// 周辺地名候補（around:5000 クエリ）のレスポンス用要素。
// 現在位置 mock（34.7, 135.5）の周囲に置く
// 駅は全国駅ファイル（stations.json）に一本化されたため周辺クエリには
// 含まれない（地区名・公園のみ）
const NEARBY_ELEMENTS = [
  { type: 'node', id: 2002, lat: 34.701, lon: 135.499, tags: { place: 'neighbourhood', name: '梅田' } },
]

let nominatimRows = [UEDA_ROW]
// (place) Nominatim の fetch を「未解決」に保てる deferred（スピナー表示検証用）。
// null のときは従来どおり nominatimRows を即返す（既存テストへの影響なし）
let nominatimDeferred = null
// 「地名検索」の viewbox・limit 付け検証用に Nominatim リクエストURLを記録
let nominatimUrls = []
// 周辺候補取得の Overpass を失敗（500）にできるステータス
let overpassStatus = 200
// 周辺候補取得の Overpass fetch を「未解決」に保てる deferred
let nearbyDeferred = null
// (geocode-fb) 地名検索の Overpass 全国名前検索（nwr["name"~...]）で返す要素
let nameSearchElements = []
// 名前検索の Overpass を失敗（500）にできるステータス
let nameSearchStatus = 200

function createDeferred() {
  let resolveFn
  const promise = new Promise((r) => { resolveFn = r })
  return {
    promise,
    resolve: (v) => resolveFn(v),
  }
}
let overpassCalls = []

// ===== フック =====
let mediaMatches = true
let mediaListeners = []

function setupMatchMedia() {
  mediaListeners = []
  window.matchMedia = (query) => ({
    matches: mediaMatches,
    media: query,
    addEventListener: (type, cb) => {
      if (type === 'change') mediaListeners.push(cb)
    },
    removeEventListener: (type, cb) => {
      mediaListeners = mediaListeners.filter((l) => l !== cb)
    },
  })
}

// Geolocation API のモック（jsdom には実装が無い）。現在位置は固定値
// （34.7, 135.5）。周辺候補の取得と「地名検索」の viewbox 付けに使う。
// geoMode: 'ok'（既定・即返す）| 'fail'（拒否）| 'deferred'（テストが
// geoOkCb を呼ぶまで未解決。位置取得進行中の再現）
let geoMode = 'ok'
let geoOkCb = null
function setupGeolocationMock() {
  geoMode = 'ok'
  geoOkCb = null
  Object.defineProperty(navigator, 'geolocation', {
    configurable: true,
    value: {
      getCurrentPosition: (ok, err) => {
        if (geoMode === 'fail') {
          setTimeout(() => err(new Error('denied')), 0)
        } else if (geoMode === 'deferred') {
          geoOkCb = ok
        } else {
          setTimeout(() => ok({ coords: { latitude: 34.7, longitude: 135.5 } }), 0)
        }
      },
      watchPosition: () => 0,
      clearWatch: () => {},
    },
  })
}

function setupFetchMock() {
  const mockFetch = vi.fn(async (url, options = {}) => {
    const u = String(url)
    if (u.includes('municipalities.json')) {
      return { ok: true, status: 200, headers: new Map(), json: async () => MUNI_DATA }
    }
    if (u.includes('stations.json')) {
      return { ok: true, status: 200, headers: new Map(), json: async () => STATION_ROWS }
    }
    if (u.includes('nominatim')) {
      nominatimUrls.push(u)
      if (nominatimDeferred) {
        // (place) リクエストを実際に Pending 状態に保ち、スピナー表示を検証する
        return {
          ok: true,
          status: 200,
          headers: new Map(),
          json: () => nominatimDeferred.promise,
        }
      }
      return {
        ok: true,
        status: 200,
        headers: new Map(),
        json: async () => nominatimRows,
      }
    }
    if (u.includes('interpreter') || u.includes('sakura') || u.includes('overpass')) {
      const body = options.body || ''
      const q = new URLSearchParams(body).get('data') || body
      overpassCalls.push(q)
      // (geocode-fb) 地名検索の補完: 全国名前検索（nwr["name"~ を含む）
      if (q.includes('nwr["name"~')) {
        if (nameSearchStatus !== 200) {
          return { ok: false, status: nameSearchStatus, headers: new Map(), json: async () => ({}) }
        }
        return {
          ok: true,
          status: 200,
          headers: new Map(),
          json: async () => ({ version: 0.6, generator: 'Overpass API', osm3s: {}, elements: nameSearchElements }),
        }
      }
      // 周辺候補取得クエリ（around:5000 を含む）と施設検索クエリで返す要素を変える
      const isNearby = q.includes('around:5000')
      if (isNearby && nearbyDeferred) {
        // 周辺取得を Pending 状態に保つ（位置は取れているが Overpass 未完了の再現）
        return {
          ok: true,
          status: 200,
          headers: new Map(),
          json: () => nearbyDeferred.promise,
        }
      }
      if (overpassStatus !== 200) {
        return { ok: false, status: overpassStatus, headers: new Map(), json: async () => ({}) }
      }
      return {
        ok: true,
        status: 200,
        headers: new Map(),
        json: async () => ({ version: 0.6, generator: 'Overpass API', osm3s: {}, elements: isNearby ? NEARBY_ELEMENTS : OVERPASS_ELEMENTS }),
      }
    }
    return { ok: false, status: 404, headers: new Map(), json: async () => ({}) }
  })
  vi.spyOn(globalThis, 'fetch').mockImplementation(mockFetch)
}

function renderApp() {
  window.history.replaceState(null, '', '/')
  render(<App />)
}

// ===== 操作ヘルパー =====

// (#xx) 「くわしく探す」フォームは廃止済み。場所入力はトップ表示の
// 「地名・施設から探す」タブ（既定）にあるため、ここでは何もしない。
async function openMapMode() {}

// 地図モードの場所入力欄（「地名・施設から探す」タブの「どこで探すか」セクション内）
function getLocationInput() {
  return within(screen.getByRole('region', { name: 'どこで探すか' }))
    .getByPlaceholderText('地名・駅名（例: 大阪駅）')
}

// サジェスト候補（role=option）を取得（空配列を返す安全版: 空のときはthrowしない）
function getSuggestOptions() {
  return screen.queryAllByRole('option').filter((o) => o.closest('[role="listbox"]'))
}

// role=alert の要素のテキストから条件に合うものを探す（jest-dom不使用のため）
function findAlertText(pattern) {
  return screen.queryAllByRole('alert').some(
    (el) => el.textContent && pattern.test(el.textContent)
  )
}

// 「地名」を入力してサジェスト候補の表示を待つ。
// 先にフォーカスすることで周辺候補の取得（現在位置→Overpass）が起動し、
// 入力は「自治体＋周辺キャッシュ」の端末内照合候補を即座に表示する
async function typeAndAwaitSuggest(query, { optionCount = 1 } = {}) {
  fireEvent.focus(getLocationInput())
  fireEvent.change(getLocationInput(), { target: { value: query } })
  await waitFor(() => {
    expect(getSuggestOptions().length).toBeGreaterThanOrEqual(optionCount)
  }, { timeout: 8000 })
}

// 地名を入力してサジェストの等待はしない。Nominatim 経路を検証するため、ローカル
// 候補（駅・自治体）が出ない地名「中野」を使う（駅ファイルに「中野」は無いため）。
// この場合候補リストは出ず、「地名検索」で Nominatim を問い合わせる
async function typeQuery(query) {
  fireEvent.focus(getLocationInput())
  fireEvent.change(getLocationInput(), { target: { value: query } })
}

// 候補タップ → 検索エリア設定成功（緑＋入力欄に候補名が入る）を待つ
// （成功フィードバックの「設定しました」文言は廃止されたため、緑の枠線で判定する）
async function selectAndAwaitArea(option) {
  fireEvent.click(option)
  await waitFor(() => {
    expect(getLocationInput().className).toContain('border-green-500')
  }, { timeout: 8000 })
}

// 入力欄で Enter を押して確定し、成功（緑＋入力欄に候補名が入る）を待つ
async function confirmAndAwaitArea() {
  fireEvent.keyDown(getLocationInput(), { key: 'Enter' })
  await waitFor(() => {
    expect(getLocationInput().className).toContain('border-green-500')
  }, { timeout: 8000 })
}

// (#44) 目的チップ→カテゴリチップ でカテゴリを選択する（mobileLayout と同じ）
function selectCategoryChip(catLabel) {
  for (const g of CATEGORY_GROUPS) {
    const cats = getCategoriesForPurpose(g.name) || []
    const cat = cats.find((c) => c.label === catLabel)
    if (!cat) continue
    fireEvent.click(screen.getByRole('button', { name: g.name }))
    fireEvent.click(screen.getByRole('button', { name: catLabel }))
    return true
  }
  throw new Error(`カテゴリチップが見つからない: ${catLabel}`)
}

// トップ表示では目的グループ（タイル）単位で選択する（単一カテゴリチップは廃止）。
// 「食べる」にはカフェが含まれる
function selectPurposeTile(purpose) {
  fireEvent.click(screen.getByRole('button', { name: purpose }))
}

// jsdomではgetBoundingClientRectが常に0を返すため、fitBounds系テストでは
// コンテナのサイズをパッチして「表示中」を再現する（MapView.test.jsx と同じ）
function mockVisibleContainer() {
  const spy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect')
  spy.mockReturnValue({
    width: 300, height: 300, top: 0, left: 0, right: 300, bottom: 300, x: 0, y: 0,
    toJSON: () => ({}),
  })
  return spy
}

// 現在の共有地図モックの fitBounds 呼び出し列
function fitCalls() {
  const map = getMapInstance()
  return (map?._calls || []).filter((c) => c.name === 'fitBounds')
}

// 現在の共有地図モックの panTo / zoomTo 呼び出し列
function panCalls() {
  const map = getMapInstance()
  return (map?._calls || []).filter((c) => c.name === 'panTo')
}
function zoomCalls() {
  const map = getMapInstance()
  return (map?._calls || []).filter((c) => c.name === 'zoomTo')
}

// BBOXオーバーレイ矩形GeoJSONの座標列（閉じたLineString）
function overlayCoords() {
  const map = getMapInstance()
  const src = map?.getSource?.('bbox-overlay')
  return src?._data?.features?.[0]?.geometry?.coordinates || null
}

beforeEach(() => {
  mediaMatches = true
  setupMatchMedia()
  if (mockState.api) mockState.api.resetState()
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  overpassCalls = []
  nominatimRows = [UEDA_ROW]
  nominatimDeferred = null
  nominatimUrls = []
  overpassStatus = 200
  nearbyDeferred = null
  nameSearchElements = []
  nameSearchStatus = 200
  setupGeolocationMock()
  setupFetchMock()
  clearCache()
})

afterEach(() => {
  cleanup()
})

// ===== テスト =====

describe('(#xx) 地図モードの場所入力（「どの街・エリアで探す？」セクション）', () => {
  it('トップ表示では場所入力欄が表示され、未確定時は範囲カードは座標・説明文を非表示にする', async () => {
    renderApp()
    await openMapMode()

    const section = screen.getByRole('region', { name: 'どこで探すか' })
    // 場所入力欄（トップの QuickTopIntro と同じplaceholder）
    expect(within(section).getByPlaceholderText('地名・駅名（例: 大阪駅）')).toBeTruthy()
    // 未確定時は座標・説明文などを表示しない
    expect(within(section).queryByText('地図の現在表示範囲')).toBeNull()
    expect(within(section).queryByText('場所を指定しない場合は')).toBeNull()
    expect(within(section).queryByText(/km²/)).toBeNull()
    // タイル下の検索ボタンラベル（既定タブ）は「指定した場所と種別で検索」
    expect(screen.getByRole('button', { name: '指定した場所と種別で検索' })).toBeTruthy()
  })

  it('範囲が大きすぎ（2500km²超）の場合は「地図で検索」タブのAreaCardに警告が表示される', async () => {
    renderApp()
    await openMapMode()

    // 「地図で検索」タブに切替（AreaCardを表示する）
    fireEvent.click(screen.getByRole('tab', { name: '地図で検索' }))
    // 未確定で通常サイズなら警告は出ない
    expect(screen.queryByText(/検索範囲が広すぎます/)).toBeNull()

    // 地図の表示範囲を広すぎる大きさに書き換え（area > 2500 km²）+ moveend発火
    const map = getMapInstance()
    const bounds = map.getBounds()
    bounds._southWest = { lat: 30.0, lng: 130.0 }
    bounds._northEast = { lat: 40.0, lng: 140.0 }
    map.fire('moveend')

    // AreaCard に「広すぎ」警告が表示される
    await waitFor(() => {
      expect(screen.getByText(/検索範囲が広すぎます/)).toBeTruthy()
    }, { timeout: 4000 })

    // モックの bounds オブジェクトはファイル内で共有されるため、次のテストに
    // 漏れないようデフォルト値に復元する
    bounds._southWest = { lat: 34.8, lng: 135.4 }
    bounds._northEast = { lat: 34.9, lng: 135.6 }
  })

  it('遠方の駅は全国駅ファイルから候補に出る（「東京」で東京駅）', async () => {
    renderApp()
    await openMapMode()
    // 周辺取得（5km圏内）には入らない遠方の駅（東京駅・約400km）も、
    // 全国駅ファイル（stations.json）由来の候補として出る
    await typeAndAwaitSuggest('東京')
    const options = getSuggestOptions()
    expect(options).toHaveLength(1)
    expect(options[0].textContent).toContain('東京駅')
    expect(options[0].textContent).toContain('駅')
  })

  it('路面電車の停留所は駅ファイルから候補に出る（「ゆりの里」で西長田ゆりの里）', async () => {
    renderApp()
    await openMapMode()
    await typeAndAwaitSuggest('ゆりの里')
    const options = getSuggestOptions()
    expect(options).toHaveLength(1)
    expect(options[0].textContent).toContain('西長田ゆりの里')
    expect(options[0].textContent).toContain('路面電車')
  })

  it('地名入力でサジェストが表示され、候補タップで検索エリアが設定される', async () => {
    renderApp()
    await openMapMode()
    // サジェストは端末内照合（自治体＋周辺 Overpass キャッシュ）。
    // Nominatim は入力中に叩かない
    // サジェストは入力時点のデータで作り、表示中は次の入力まで固定する
    // （2026-12-07）。2件の候補は独立した2つの非同期ソース（stations.json
    // の読み込みと周辺 Overpass 取得）から来るため、先にフォーカスして
    // 両ソースの取得完了を待ってから入力する（後から届いたソースは
    // 表示中の一覧には反映されず、次の入力で反映される）
    fireEvent.focus(getLocationInput())
    await act(async () => { await new Promise((r) => setTimeout(r, 50)) })
    fireEvent.change(getLocationInput(), { target: { value: '梅田' } })
    await waitFor(() => { expect(getSuggestOptions()).toHaveLength(2) }, { timeout: 8000 })
    // 梅田（地区・約140m）＋梅田駅（駅・距離0）の2件。地区の名前が検索語と
    // 完全一致するため、距離0の駅より先に来る（完全一致優先・2026-12-07）
    const options = getSuggestOptions()
    expect(options).toHaveLength(2)
    expect(options[0].textContent).toContain('地区')
    expect(options[1].textContent).toContain('梅田駅')
    expect(options[1].textContent).toContain('駅')

    // 駅候補をタップ（点候補: 自治体以外 → around 半径1.0km＝約2km正方形）
    await selectAndAwaitArea(options[1])

    // 緑＋入力欄に候補の表示名（displayName）が入る（「設定しました」文言は出ない）
    const input = getLocationInput()
    expect(input.className).toContain('border-green-500')
    expect(input.value).toBe('梅田駅')
    expect(screen.queryByText(/検索エリアに.*を設定しました/)).toBeNull()

    // 選択後も種別が分かる表示を入力欄の近くに残す（ユーザー指摘 2026-12-19）:
    // サジェストで出た種別「駅」のチップが入力欄の近くに出続ける
    expect(screen.getByTestId('place-kind-chip').textContent).toBe('駅')

    // 確定場所: 「地図で検索」タブに切替するとAreaCardが確定場所を表示
    fireEvent.click(screen.getByRole('tab', { name: '地図で検索' }))
    expect(screen.getByText('確定した場所の範囲で検索されます。')).toBeTruthy()
    // 座標の行は非表示
    expect(screen.queryByText(/km²/)).toBeNull()

    // state.bbox（source: geocode）は MapView に渡り、地図上に検索範囲が描画される。
    // 駅（点）候補は around 半径1.0km → 検索半径に合わせて円形（クローズドリング）で描画
    const map = getMapInstance()
    expect(map.getSource('bbox-overlay')).toBeTruthy()
    expect(map._layers.some((l) => l.id === 'bbox-overlay-line')).toBe(true)
    const area = aroundSearchArea({ lat: 34.7, lon: 135.5 })
    const ring = searchAreaGeometry(area, { lat: 34.7, lon: 135.5, radius: area.around.radiusM }).coordinates[0]
    expect(ring).toHaveLength(65)
    expect(overlayCoords()).toEqual(ring)

    // 入力を編集すると種別チップは消える（キーワードが変わったため）
    fireEvent.click(screen.getByRole('tab', { name: '地名・施設で探す' }))
    fireEvent.change(getLocationInput(), { target: { value: '梅田駅 京都' } })
    expect(screen.queryByTestId('place-kind-chip')).toBeNull()
  })

  it('表示中のサジェストは後着データで差し替わらず、次の入力で反映される', async () => {
    // 周辺取得を Pending に保ち、駅候補だけが先に表示される状態を作る
    nearbyDeferred = createDeferred()
    renderApp()
    await openMapMode()
    await typeAndAwaitSuggest('梅田')
    expect(getSuggestOptions()).toHaveLength(1)
    expect(getSuggestOptions()[0].textContent).toContain('梅田駅')

    // 周辺取得が完了しても、表示中の一覧は差し替わらない（固定）
    await act(async () => {
      nearbyDeferred.resolve({ version: 0.6, generator: 'Overpass API', osm3s: {}, elements: NEARBY_ELEMENTS })
      await new Promise((r) => setTimeout(r, 50))
    })
    expect(getSuggestOptions()).toHaveLength(1)
    expect(getSuggestOptions()[0].textContent).toContain('梅田駅')

    // 次の入力で、届いていた周辺候補（梅田・地区）も反映される
    // （入力し直すと、その時点の全ソースで再計算される）
    fireEvent.change(getLocationInput(), { target: { value: '' } })
    fireEvent.change(getLocationInput(), { target: { value: '梅田' } })
    await waitFor(() => { expect(getSuggestOptions()).toHaveLength(2) }, { timeout: 8000 })
    const texts = getSuggestOptions().map((o) => o.textContent).join(' ')
    expect(texts).toContain('梅田駅')
    expect(texts).toContain('地区')
  })

  it('入力欄でEnterを押すと「地名検索」が実行され、単一候補で検索エリアが確定される', async () => {
    renderApp()
    await openMapMode()

    await typeQuery('中野')
    await confirmAndAwaitArea()

    // Enter は Nominatim ジオコード（「地名検索」と同じ）。
    // 単一候補（梅田: 範囲約4.3km²で拡大対象外）の範囲がそのまま採用される。
    // 入力欄には候補の表示名（displayName＝display_name）が入る
    expect(getLocationInput().className).toContain('border-green-500')
    expect(getLocationInput().value).toBe('大阪府大阪市北区梅田1丁目')
    expect(screen.queryByText(/検索エリアに.*を設定しました/)).toBeNull()
    expect(getMapInstance().getSource('bbox-overlay')).toBeTruthy()
  }, 15000)

  it('確定場所（geocode）ではpanTo/zoomToが中心点・fitBounds準ずのズームで呼ばれる', async () => {
    renderApp()
    await openMapMode()
    expect(panCalls()).toHaveLength(0)

    const spy = mockVisibleContainer()
    try {
      await typeQuery('中野')
      await confirmAndAwaitArea()

      const pans = panCalls()
      expect(pans).toHaveLength(1)
      // 確定範囲の中心点（around 検索の中心＝梅田の座標）
      expect(pans[0].args[0]).toEqual([135.5, 34.7])
      expect(pans[0].args[1]).toEqual({ duration: 800 })

      // ズームは従来のfitBoundsで確定範囲（around半径1.0km＝約2km正方形）が
      // 収まる水準（300x300・padding40・maxZoom17）
      const zooms = zoomCalls()
      expect(zooms).toHaveLength(1)
      expect(zooms[0].args[0]).toBeCloseTo(
        bboxFitZoom(aroundSearchArea({ lat: 34.7, lon: 135.5 }), { width: 300, height: 300, padding: 40, maxZoom: 17 }), 6
      )
      expect(zooms[0].args[1]).toEqual({ duration: 800 })
    } finally {
      spy.mockRestore()
    }
  }, 15000)

  it('自治体の完全一致名はEnterで確定され、source: municipality として矩形が描画される', async () => {
    renderApp()
    // 自治体データ（municipalities.json）はトップ表示中に読み込まれる。ビュー切替
    // （act 内の同期コミット）が先に進むと loadMunicipalities の .then がキャンセル
    // されて state に入らないため、切替前に読み込み完了を待つ
    await act(async () => { await loadMunicipalities() })
    await openMapMode()

    // 自治体サジェストは静的データのローカル計算（デバウンス・Nominatim待ちなし）
    await typeAndAwaitSuggest('東大阪市')
    const option = getSuggestOptions()[0]
    expect(option.textContent).toContain('東大阪市')

    const spy = mockVisibleContainer()
    try {
      fireEvent.keyDown(getLocationInput(), { key: 'Enter' })
      // 確定成功: 緑＋入力欄に候補の表示名（自治体名）が入る
      await waitFor(() => {
        expect(getLocationInput().className).toContain('border-green-500')
      }, { timeout: 8000 })
      expect(getLocationInput().value).toBe('東大阪市')

      // 矩形は東大阪市の範囲で描画される
      expect(overlayCoords()).toEqual([
        [135.34, 34.56],
        [135.52, 34.56],
        [135.52, 34.72],
        [135.34, 34.72],
        [135.34, 34.56],
      ])
      // 中心点移動: 確定範囲の中心点（34.56–34.72 / 135.34–135.52 の中心）
      const pans = panCalls()
      expect(pans).toHaveLength(1)
      expect(pans[0].args[0]).toEqual([135.43, 34.64])
      expect(pans[0].args[1]).toEqual({ duration: 800 })
      // ズームは従来のfitBoundsで確定範囲が収まる水準（300x300・padding40・maxZoom17）
      const zooms = zoomCalls()
      expect(zooms).toHaveLength(1)
      expect(zooms[0].args[0]).toBeCloseTo(10.688, 3)
      expect(zooms[0].args[1]).toEqual({ duration: 800 })
    } finally {
      spy.mockRestore()
    }
  }, 15000)

  it('「地名検索」で候補が複数の場合はリストを提示し、タップした候補のエリアが設定される', async () => {
    nominatimRows = [KAGOSHI_UEMACHI_ROW, OSAKA_UEMACHI_ROW]
    renderApp()
    await openMapMode()

    fireEvent.change(getLocationInput(), { target: { value: '上本町' } })
    // Enter で「地名検索」を実行。Nominatim に候補が2件ある場合は
    // リストを提示する（1件目を勝手に選ばない）
    fireEvent.keyDown(getLocationInput(), { key: 'Enter' })
    await waitFor(() => {
      expect(screen.getByText('候補が複数あります。選んでください。')).toBeTruthy()
    }, { timeout: 8000 })

    // 大阪側の候補を選ぶ（鹿児島側は選ばない）
    const osakaOption = getSuggestOptions().find((o) => o.textContent.includes('大阪府'))
    await selectAndAwaitArea(osakaOption)

    // 入力欄には選ばれた候補の表示名（displayName＝display_name）が入る
    expect(getLocationInput().value).toBe('上本町, 大阪市北区, 大阪府, 日本')
    // 自治体以外の地物（地区）は around 半径1.0km → 当該点中心の円形（クローズドリング）で描画
    const area = aroundSearchArea({ lat: 34.7, lon: 135.5 })
    expect(overlayCoords()).toEqual(
      searchAreaGeometry(area, { lat: 34.7, lon: 135.5, radius: area.around.radiusM }).coordinates[0]
    )
  }, 15000)

  it('場所が見つからない場合はエラーが表示され、エリアは設定されない', async () => {
    nominatimRows = []
    renderApp()
    await openMapMode()

    fireEvent.change(getLocationInput(), { target: { value: '存在しない町' } })
    // Enter で「地名検索」を試みる（実行中のローカルサジェストは自動でクリアされる）
    fireEvent.keyDown(getLocationInput(), { key: 'Enter' })

    await waitFor(() => {
      expect(findAlertText(/場所が見つかりませんでした/)).toBe(true)
    }, { timeout: 8000 })
    // エリアは設定されない（緑にならない・矩形は描画されない）
    expect(getLocationInput().className).not.toContain('border-green-500')
    expect(getMapInstance().getSource('bbox-overlay')).toBeNull()
  }, 15000)

  it('広すぎる候補（都道府県レベル）は「地名検索」でエリアに設定されずエラーが表示される', async () => {
    nominatimRows = [OSAKA_PREFECTURE_ROW]
    renderApp()
    await openMapMode()

    fireEvent.change(getLocationInput(), { target: { value: '大阪府' } })
    // Enter で「地名検索」を実行。単一候補でも広すぎる場合は設定されず、
    // エラーが案内される
    fireEvent.keyDown(getLocationInput(), { key: 'Enter' })

    await waitFor(() => {
      expect(findAlertText(/範囲が広すぎるため検索できません/)).toBe(true)
    }, { timeout: 8000 })
    expect(getLocationInput().className).not.toContain('border-green-500')
    expect(screen.queryByText(/検索エリアに.*を設定しました/)).toBeNull()
    expect(getMapInstance().getSource('bbox-overlay')).toBeNull()
  }, 15000)

  it('検索は確定した範囲で実行される（地図の現在表示範囲ではなく確定bbox）', async () => {
    renderApp()
    await openMapMode()

    // 確定場所を設定（Enter→「地名検索」: 梅田。自治体以外の地物 →
    // around 半径1.0kmの検索エリア）
    await typeQuery('中野')
    await confirmAndAwaitArea()

    // 目的グループ「食べる」（カフェ含む）を選択（mock地図の既定表示範囲は 34.8–34.9 / 135.4–135.6）
    selectPurposeTile('食べる')
    // トップ表示の既定タブ（地名・施設から探す）のボタンは確定bboxで検索する
    fireEvent.click(screen.getByRole('button', { name: '指定した場所と種別で検索' }))

    // Overpass クエリに確定範囲（梅田中心の around）が含まれ、地図表示範囲は
    // 含まれない。overpassCalls には周辺候補取得クエリ（around:5000）と、
    // 地名検索の補完（Overpass 全国名前検索 nwr["name"~）も混入するため、
    // 施設検索クエリ（半径1.0km・名前検索なし）だけを見る
    const facilityCalls = overpassCalls.filter(
      (q) => !q.includes('around:5000') && !q.includes('nwr["name"~')
    )
    await waitFor(() => {
      expect(facilityCalls.length).toBeGreaterThanOrEqual(1)
    }, { timeout: 8000 })
    expect(facilityCalls[0]).toContain('around:1000,34.700000,135.500000')
    expect(facilityCalls[0]).not.toContain('34.800000,135.400000,34.900000,135.600000')

    // 結果は確定範囲内の施設のみ（検索bboxでクライアントフィルタ）
    await waitFor(() => {
      expect(screen.getByText('テスト珈琲店')).toBeTruthy()
    }, { timeout: 8000 })
  }, 15000)

  it('入力をクリアすると矩形が消え、検索範囲は地図の現在表示範囲に戻る', async () => {
    renderApp()
    await openMapMode()

    // 確定場所を設定（Enter→「地名検索」）
    await typeQuery('中野')
    await confirmAndAwaitArea()
    expect(getMapInstance().getSource('bbox-overlay')).toBeTruthy()

    // 入力をクリア（handlePlaceQueryChange('') が SET_BBOX null をdispatch）
    fireEvent.change(getLocationInput(), { target: { value: '' } })

    // 矩形ソース・レイヤが削除される
    await waitFor(() => {
      expect(getMapInstance().getSource('bbox-overlay')).toBeNull()
    }, { timeout: 4000 })
    const map = getMapInstance()
    expect(map._layers.some((l) => l.id === 'bbox-overlay-line')).toBe(false)

    // 緑が解除され、カードの「地図の現在表示範囲」表示は消える
    expect(getLocationInput().className).not.toContain('border-green-500')
    expect(screen.queryByText(/検索エリアに.*を設定しました/)).toBeNull()

    // 「地図で検索」タブに切替（ボタンラベルが「この範囲で検索」に変わる）
    fireEvent.click(screen.getByRole('tab', { name: '地図で検索' }))
    expect(screen.getByRole('button', { name: 'この範囲で検索' })).toBeTruthy()

    // クリア後の検索は地図の表示範囲で実行される（周辺候補クエリを除く）
    selectPurposeTile('食べる')
    fireEvent.click(screen.getByRole('button', { name: 'この範囲で検索' }))
    await waitFor(() => {
      expect(overpassCalls.some((q) => !q.includes('around:5000') &&
        q.includes('34.800000,135.400000,34.900000,135.600000'))).toBe(true)
    }, { timeout: 8000 })
  }, 15000)

  it('「地名検索」実行中に入力欄右端にスピナーが表示され、完了で消える（入力は無効化されない）', async () => {
    renderApp()
    await openMapMode()
    // Nominatim の fetch を未解決に保つ（リクエストを実際に Pending 状態にする）
    nominatimDeferred = createDeferred()

    const input = getLocationInput()
    fireEvent.change(input, { target: { value: '中野' } })

    // 「地名検索」ボタンを押下 → geocodeCandidates が走り、
    // リクエスト開始でスピナーが表示される
    const section = screen.getByRole('region', { name: 'どこで探すか' })
    fireEvent.click(within(section).getByRole('button', { name: '地名検索' }))

    // スピナーが現れるまで待つ（率制限待ちを含む）
    await waitFor(() => {
      expect(screen.queryByTestId('place-input-spinner')).toBeTruthy()
    }, { timeout: 8000 })

    // スピナー表示中も入力は無効化されない（disabled にならない）
    expect(getLocationInput().disabled).toBe(false)
    // 右パディングが広がっている（スピナーのスペース確保: pr-9）
    expect(getLocationInput().className).toContain('pr-9')
    // 「地名検索」ボタン自身も実行中は無効化される
    expect(within(section).getByRole('button', { name: '地名検索' }).disabled).toBe(true)

    // リクエスト完了（単一候補返却）→ スピナー消滅 ＋ エリア設定
    // （入力欄に候補の表示名が入る）
    nominatimDeferred.resolve([UEDA_ROW])
    await waitFor(() => {
      expect(screen.queryByTestId('place-input-spinner')).toBeNull()
    }, { timeout: 8000 })
    await waitFor(() => {
      expect(getLocationInput().value).toBe('大阪府大阪市北区梅田1丁目')
    }, { timeout: 8000 })
  }, 15000)
})

// 「地名検索」の viewbox 付け（位置取得の確定待ち・距離順再ソート）
//
// 背景: viewbox が付かないと Nominatim が全国から返すため、現在地（摂津富田）
// 付近の店舗が候補に入らなかった。修正後は:
// - 位置が取れていれば（周辺 Overpass 取得の成否・完了に関係なく）viewbox を付ける
// - 「地名検索」押下時に位置取得が進行中・未取得なら確定を待ってから問い合わせる
// - viewbox 付きでは limit=40（GEOCODE_CANDIDATE_LIMIT）で取得し、現在位置からの距離順に
//   並べ替えて先頭40件を候補とする（Nominatim は距離順に並べないため）
// - 位置が取れない（拒否・失敗）場合は viewbox なし・limit=40
describe('「地名検索」の viewbox 付けと距離順再ソート', () => {
  // 現在位置（34.7, 135.5）中心 ±0.15度の viewbox パラメータ値
  const EXPECTED_VIEWBOX = '135.35,34.85,135.65,34.55'

  // Nominatim リクエストURLのパラメータを解析する
  function nominatimParams() {
    return new URLSearchParams(nominatimUrls[0].split('?')[1] || '')
  }

  // 周辺取得クエリ（around:5000）が発行されたのを待つ（位置取得完了の確証）
  async function awaitNearbyQuerySent() {
    await waitFor(() => {
      expect(overpassCalls.some((q) => q.includes('around:5000'))).toBe(true)
    }, { timeout: 8000 })
  }

  // 「地名検索」ボタンを押下する（トップ表示の場所入力欄）
  function clickGeocode() {
    const section = screen.getByRole('region', { name: 'どこで探すか' })
    fireEvent.click(within(section).getByRole('button', { name: '地名検索' }))
  }

  it('位置取得に成功した直後（周辺 Overpass 取得が未完了）でも viewbox 付きで問い合わせされる', async () => {
    // 周辺取得を Pending に保つ（位置は取れている・Overpass は未完了）
    nearbyDeferred = createDeferred()
    renderApp()
    await openMapMode()

    fireEvent.focus(getLocationInput())
    await awaitNearbyQuerySent()

    fireEvent.change(getLocationInput(), { target: { value: '中野' } })
    clickGeocode()

    // Nominatim リクエストに viewbox・limit=40 が付いている
    await waitFor(() => {
      expect(nominatimUrls.length).toBeGreaterThanOrEqual(1)
    }, { timeout: 8000 })
    expect(nominatimParams().get('viewbox')).toBe(EXPECTED_VIEWBOX)
    expect(nominatimParams().get('limit')).toBe('40')

    // 単一候補でエリアが設定される（入力欄に候補の表示名が入る）
    await waitFor(() => {
      expect(getLocationInput().value).toBe('大阪府大阪市北区梅田1丁目')
    }, { timeout: 8000 })
  }, 15000)

  it('周辺 Overpass 取得が失敗しても、位置が取れていれば viewbox が付く', async () => {
    overpassStatus = 500
    renderApp()
    await openMapMode()

    fireEvent.focus(getLocationInput())
    // 周辺取得クエリが発行された = 位置取得が成功した（Overpass は失敗する）
    await awaitNearbyQuerySent()

    fireEvent.change(getLocationInput(), { target: { value: '中野' } })
    clickGeocode()

    await waitFor(() => {
      expect(nominatimUrls.length).toBeGreaterThanOrEqual(1)
    }, { timeout: 8000 })
    expect(nominatimParams().get('viewbox')).toBe(EXPECTED_VIEWBOX)
    expect(nominatimParams().get('limit')).toBe('40')
  }, 15000)

  it('「地名検索」押下時に位置取得が進行中なら、確定を待ってから viewbox 付きで問い合わせされる', async () => {
    // 位置取得が未解決のまま（フォーカスで開始した取得が Pending）
    geoMode = 'deferred'
    renderApp()
    await openMapMode()

    const input = getLocationInput()
    fireEvent.focus(input)
    // 位置取得の ok コールバックが保持されている = 取得が進行中
    await waitFor(() => {
      expect(geoOkCb).toBeTruthy()
    }, { timeout: 8000 })

    fireEvent.change(input, { target: { value: '中野' } })
    clickGeocode()

    // 位置取得が確定するまで Nominatim への問い合わせは送られない
    await new Promise((r) => setTimeout(r, 50))
    expect(nominatimUrls.length).toBe(0)

    // 位置取得が確定（34.7, 135.5）→ viewbox 付きで問い合わせされる
    act(() => {
      geoOkCb({ coords: { latitude: 34.7, longitude: 135.5 } })
    })
    await waitFor(() => {
      expect(nominatimUrls.length).toBeGreaterThanOrEqual(1)
    }, { timeout: 8000 })
    expect(nominatimParams().get('viewbox')).toBe(EXPECTED_VIEWBOX)
    expect(nominatimParams().get('limit')).toBe('40')
    await waitFor(() => {
      expect(getLocationInput().value).toBe('大阪府大阪市北区梅田1丁目')
    }, { timeout: 8000 })
  }, 15000)

  it('viewbox 付きの場合は limit=40 で取得し、距離順に並べて先頭40件が提示される', async () => {
    // Nominatim の返却順（距離順とは異なる）に6件。東京（約397km）は5位、
    // 鹿児島（約564km）は6位（上限40件以内のため提示される）。大阪府大阪市と
    // 大阪府吹町の同名「上本町」は近接するため重複集約され1件になる
    nominatimRows = [
      UEMACHI_TOKYO_ROW,
      KAGOSHI_UEMACHI_ROW,
      OSAKA_UEMACHI_ROW,
      UEMACHI_SUITA_ROW,
      UEMACHI_KUWANA_ROW,
      UEMACHI_KASUGANO_ROW,
    ]
    renderApp()
    await openMapMode()

    fireEvent.focus(getLocationInput())
    await awaitNearbyQuerySent()

    fireEvent.change(getLocationInput(), { target: { value: '上本町' } })
    clickGeocode()

    await waitFor(() => {
      expect(screen.getByText('候補が複数あります。選んでください。')).toBeTruthy()
    }, { timeout: 8000 })

    // limit=40 で取得されている
    expect(nominatimParams().get('limit')).toBe('40')
    expect(nominatimParams().get('viewbox')).toBe(EXPECTED_VIEWBOX)

    // 現在位置（34.7, 135.5）からの距離順で提示される（上限40件以内）。
    // 大阪府大阪市と大阪府吹町の同名「上本町」は近接（約1.5km）のため重複集約され
    // 1件（近い大阪府大阪市）が残る → 実質 5 件
    const options = getSuggestOptions()
    expect(options).toHaveLength(5)
    expect(options.map((o) => o.textContent)).toEqual([
      '上本町（大阪府大阪市）',
      '上本町（奈良県香芝市）',
      '上本町（三重県桑名市）',
      '上本町（東京都新宿区）',
      '上本町（鹿児島県鹿児島市）',
    ])
  }, 15000)

  it('viewbox なし（位置取得失敗）の場合は limit=40・Nominatim の順序のまま', async () => {
    // 位置取得が拒否される
    geoMode = 'fail'
    nominatimRows = [KAGOSHI_UEMACHI_ROW, OSAKA_UEMACHI_ROW]
    renderApp()
    await openMapMode()

    const input = getLocationInput()
    fireEvent.focus(input)
    // 位置取得の失敗が確定するのを待つ
    await new Promise((r) => setTimeout(r, 50))

    fireEvent.change(input, { target: { value: '上本町' } })
    clickGeocode()

    await waitFor(() => {
      expect(screen.getByText('候補が複数あります。選んでください。')).toBeTruthy()
    }, { timeout: 8000 })

    // viewbox は付かず、limit=40
    expect(nominatimParams().get('viewbox')).toBeNull()
    expect(nominatimParams().get('limit')).toBe('40')

    // 距離順の並び替えは行われない（Nominatim の返却順のまま）
    const options = getSuggestOptions()
    expect(options.map((o) => o.textContent)).toEqual([
      '上本町（鹿児島県鹿児島市）',
      '上本町（大阪府大阪市）',
    ])
  }, 15000)
})

describe('サジェストの距離順統一（自治体＋駅・周辺）', () => {
  // 「桑名」と入力すると、自治体「桑名市」（bbox 中心 34.6, 136.45・現在地から
  // 約88km）と駅「桑名駅」（34.701, 135.501・現在地から約150m）が同時に候補に
  // なる。並びは現在地の有無によらず自治体が先（2026-12-07 の仕様変更:
  // 自治体は地区・駅より優先）。自治体以外の候補同士は現在地が分かっている
  // 場合に距離順になる

  it('現在地がある場合: 自治体が近い駅より上に来る（自治体優先）', async () => {
    renderApp()
    await openMapMode()
    await typeAndAwaitSuggest('桑名', { optionCount: 2 })

    // 現在地の確定（geolocation setTimeout 0）後に再導出されるが、自治体は
    // 距離より優先されるため、桑名市（約88km）が桑名駅（約150m）より先になる
    await waitFor(() => {
      const opts = getSuggestOptions()
      expect(opts.map((o) => o.textContent)).toEqual([
        expect.stringContaining('桑名市'),
        expect.stringContaining('桑名駅'),
      ])
    }, { timeout: 8000 })
  }, 15000)

  it('現在地がない場合（geolocation 拒否）: 従来の並び（自治体→駅・周辺）が保たれる', async () => {
    geoMode = 'fail'
    renderApp()
    await openMapMode()
    await typeAndAwaitSuggest('桑名', { optionCount: 2 })

    // geolocation 失敗の確定（setTimeout 0）を待つ
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50))
    })

    // 現在地が分からないため並び替えなし: 自治体が先
    const opts = getSuggestOptions()
    expect(opts.map((o) => o.textContent)).toEqual([
      expect.stringContaining('桑名市'),
      expect.stringContaining('桑名駅'),
    ])
  }, 15000)

  it('失敗→再試行成功: 現在地が取れても自治体が先の並びは変わらない', async () => {
    // 初回フォーカスで位置取得が拒否 → 従来の並び（自治体が先）
    geoMode = 'fail'
    renderApp()
    await openMapMode()
    await typeAndAwaitSuggest('桑名', { optionCount: 2 })

    // geolocation 失敗の確定（setTimeout 0）を待つ
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50))
    })
    expect(getSuggestOptions().map((o) => o.textContent)).toEqual([
      expect.stringContaining('桑名市'),
      expect.stringContaining('桑名駅'),
    ])

    // 成功モードにして再フォーカス → 位置取得の再試行が成功 → center が設定される
    geoMode = 'ok'
    fireEvent.focus(getLocationInput())

    // center が設定されても、自治体優先のため並びは変わらない
    // （桑名市・約88km が桑名駅・約150m より先のまま）
    await waitFor(() => {
      const opts = getSuggestOptions()
      expect(opts.map((o) => o.textContent)).toEqual([
        expect.stringContaining('桑名市'),
        expect.stringContaining('桑名駅'),
      ])
    }, { timeout: 8000 })
  }, 15000)
})

// ---------- Overpass 名前検索補完（地名検索フォールバック） ----------
//
// 背景: Nominatim は「検索語と完全に同名の要素」しか返さないため、名称が
// 正確に存在しない POI（例: 「岡山大学」→「岡山大学 津島キャンパス」）は
// どんなに絞り込んでも候補にならない。そこで Nominatim と Overpass の
// 全国名前検索を常に並行で実行し、その結果を1つの候補リストに統合する。
//
// - Nominatim の候補（名前に検索語を含まないものも含む）は全て保留し、
//   名前検索候補と統合する
// - 同名で近接（2km 以内）の候補は1件に集約される
// - 補完が空・失敗なら Nominatim のみで進む（従来どおりの流れ）
// - 補完クエリは一次エンドポイント（armd-01）のみに送る（フォールバック
//   連鎖に乗せない）

describe('Overpass 名前検索補完（地名検索フォールバック）', () => {
  // 「岡山大学 津島キャンパス」（relation、bounds）。自治体以外の地物のため
  // 選択時は around 半径1.0km（bounds中心の約2km正方形）の検索エリアになる
  const TSUSHIMA_ELEMENT = {
    type: 'relation', id: 6605128,
    bounds: { minlat: 34.683, minlon: 133.912, maxlat: 34.692, maxlon: 133.927 },
    tags: { name: '岡山大学 津島キャンパス', amenity: 'university' },
  }
  // 「岡山大学病院」（node）。現在位置 mock（34.7, 135.5）から津島キャンパスより
  // 明確に遠い（約147km vs 約145km）
  const HOSPITAL_ELEMENT = {
    type: 'node', id: 1423610169, lat: 34.651, lon: 133.9,
    tags: { name: '岡山大学病院', amenity: 'hospital' },
  }

  it('検索語と無関係な Nominatim 候補は落とし、Overpass 全国名前検索候補と統合して提示する', async () => {
    // Nominatim は name に「岡山大学」を含まない候補（梅田）を返す
    nominatimRows = [UEDA_ROW]
    nameSearchElements = [HOSPITAL_ELEMENT, TSUSHIMA_ELEMENT]
    renderApp()
    await openMapMode()

    fireEvent.change(getLocationInput(), { target: { value: '岡山大学' } })
    fireEvent.keyDown(getLocationInput(), { key: 'Enter' })

    // 候補リスト: Nominatim の「梅田」（検索語を含まないが保留）＋名前検索候補（2件）
    await waitFor(() => {
      expect(screen.getByText('候補が複数あります。選んでください。')).toBeTruthy()
    }, { timeout: 8000 })

    // 「関西大学」と無関係な Nominatim 候補（梅田）は落とされ、名前検索の
    // 2件だけが距離順に提示される（津島キャンパス約134km < 病院約136km）
    const options = getSuggestOptions()
    expect(options).toHaveLength(2)
    expect(options[0].textContent).toMatch(/岡山大学 津島キャンパス/)
    expect(options[1].textContent).toMatch(/岡山大学病院/)

    // 名前検索クエリは範囲指定なしで全国規模に発行される
    expect(overpassCalls).toContain('[out:json][timeout:25];nwr["name"~"岡山大学"];out bb;')

    // 津島キャンパス候補（1番目）をタップ → エリアが設定される。
    // 自治体以外の地物 → around 半径1.0km（relation の座標中心の円形で描画）
    await selectAndAwaitArea(options[0])
    expect(getLocationInput().value).toBe('岡山大学 津島キャンパス')
    const center = { lat: (34.683 + 34.692) / 2, lon: (133.912 + 133.927) / 2 }
    const area = aroundSearchArea(center)
    expect(overlayCoords()).toEqual(
      searchAreaGeometry(area, { lat: center.lat, lon: center.lon, radius: area.around.radiusM }).coordinates[0]
    )
  }, 20000)

  it('Nominatim 候補が name に検索語を含んでも Overpass 名前検索は実行され、同名候補は統合されて自動確定する', async () => {
    // Nominatim は name に「岡山大学」を含む候補（津島キャンパス）を返す
    nominatimRows = [
      {
        lat: '34.687500',
        lon: '133.919500',
        display_name: '岡山大学 津島キャンパス, 岡山市, 岡山県, 日本',
        name: '岡山大学 津島キャンパス',
        type: 'university',
        boundingbox: ['34.683', '34.692', '133.912', '133.927'],
        address: { state: '岡山県', city: '岡山市' },
      },
    ]
    // 名前検索候補は Nominatim 候補と同名で同一位置のため、統合で1件に集約される
    nameSearchElements = [TSUSHIMA_ELEMENT]
    renderApp()
    await openMapMode()

    fireEvent.change(getLocationInput(), { target: { value: '岡山大学' } })
    fireEvent.keyDown(getLocationInput(), { key: 'Enter' })

    // 単一候補 → 候補リストなしで直接エリアが設定される
    await waitFor(() => {
      expect(getLocationInput().className).toContain('border-green-500')
    }, { timeout: 8000 })
    expect(getLocationInput().value).toBe('岡山大学 津島キャンパス, 岡山市, 岡山県, 日本')

    // 名前検索クエリは発行される（常に実行される）
    expect(overpassCalls.some((q) => q.includes('nwr["name"~'))).toBe(true)
  }, 20000)

  it('Overpass 名前検索が何も見つけない場合、従来どおりの流れ（Nominatim 結果）に戻る', async () => {
    // Nominatim は name に「岡山大学」を含まない候補（梅田）を返す
    nominatimRows = [UEDA_ROW]
    nameSearchElements = [] // 補完は空
    renderApp()
    await openMapMode()

    fireEvent.change(getLocationInput(), { target: { value: '岡山大学' } })
    fireEvent.keyDown(getLocationInput(), { key: 'Enter' })

    // 補完が空 → Nominatim 結果（単一候補 梅田）でエリアが設定される
    await waitFor(() => {
      expect(getLocationInput().className).toContain('border-green-500')
    }, { timeout: 8000 })
    expect(getLocationInput().value).toBe('大阪府大阪市北区梅田1丁目')

    // 名前検索クエリは発行されていた
    expect(overpassCalls.some((q) => q.includes('nwr["name"~'))).toBe(true)
  }, 20000)

  it('Overpass 名前検索が失敗した場合、従来どおりの流れ（「場所が見つかりませんでした」）に戻る', async () => {
    // Nominatim は候補を一切返さない → 補完が発行される
    nominatimRows = []
    nameSearchStatus = 500 // 補完が失敗
    renderApp()
    await openMapMode()

    fireEvent.change(getLocationInput(), { target: { value: '存在しない町' } })
    fireEvent.keyDown(getLocationInput(), { key: 'Enter' })

    // 補完が失敗 → 「場所が見つかりませんでした」
    await waitFor(() => {
      expect(findAlertText(/場所が見つかりませんでした/)).toBe(true)
    }, { timeout: 8000 })
    expect(getLocationInput().className).not.toContain('border-green-500')
    expect(overlayCoords()).toBeNull()
  }, 20000)
})
