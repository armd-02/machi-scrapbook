// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within, cleanup, act } from '@testing-library/react'
import App from '../../../App'
import { getMapInstance } from '../../../hooks/useMapRef'
import { clearCache } from '../../../utils/overpass'
import { PLACE_HISTORY_KEY } from '../../../utils/placeHistory'
import { loadStationFile, clearStationCache } from '../../../utils/stationCandidates'
import { loadMunicipalities, municipalityToCandidate } from '../../../utils/municipalities'
import { searchAreaFromGeocode, aroundSearchArea } from '../../../utils/geo'
import { resetMemochoStore } from '../../../hooks/useMemocho'
import { MEMOCHO_STORAGE_KEY } from '../../../utils/memocho'

// (#59) モバイルレイアウト E2E テスト
//
// - ビューポート幅による PC/モバイル レイアウト切替（matchMedia スタブで制御）
// - モバイル3タブ（検索/一覧/その他）の遷移と状態保持（#60: 地図は検索タブ内に内蔵）
// - 検索タブ内の地図モード検索 → クエリに地図BBOXが反映される
// - 検索成功時の「一覧」タブ自動切替
// - 検索タブの「この表示範囲で検索」明示トリガー（地図移動だけでは検索しない）
// - 検索結果カードやサムネイルで地図上の施設を選択
// - 自治体モード検索
// - (#63) 地図で検索タブ: 地図の現在表示範囲で検索（地図移動だけでは実行しない）
// - エラー時: バannerがタブ切替をまたいで表示される
//
// MapLibre GLはWebGLが必要でjsdomでは初期化できないためモジュール全体をモックする。
// vi.mockファクトリはファイル先頭にホイスされるため、共通モックは動的importで参照。
// マップインスタンスの操作は mockState.api._state.maps から取得できる。
const mockState = vi.hoisted(() => ({ api: null, failMap: false }))
vi.mock('maplibre-gl', async () => {
  const mod = await import('../../../test/maplibreMock')
  mockState.api = mod.createMapLibreMock()
  const MockMap = mockState.api.Map
  return { ...mockState.api, Map: function Map(options) {
    if (mockState.failMap) throw new Error('WebGL2 is required to display this map')
    return new MockMap(options)
  } }
})

vi.mock('../../../utils/resultThumbs', () => ({
  getCachedThumb: () => 'data:image/png;base64,AA==',
}))

// ===== テスト用データ =====
const MUNI_DATA = {
  municipalities: [
    { code: '271000', prefCode: '27', prefecture: '大阪府', name: '東大阪市', adminLevel: 8, bbox: { south: 34.56, west: 135.34, north: 34.72, east: 135.52 } },
    { code: '27109', prefCode: '27', prefecture: '大阪府', name: '大阪市', adminLevel: 7, bbox: { south: 34.56, west: 135.34, north: 34.72, east: 135.52 }, displayName: '大阪市（都府県）' },
    { code: '27102', prefCode: '27', prefecture: '大阪府', name: '大阪市北区', adminLevel: 8, bbox: { south: 34.78051, west: 135.47011, north: 34.79045, east: 135.50012 } },
    { code: '27103', prefCode: '27', prefecture: '大阪府', name: '大阪市中央区', adminLevel: 8, bbox: { south: 34.66000, west: 135.47000, north: 34.69000, east: 135.50000 } },
    // (#xx) 検索サンプル「京都・東山の寺院・神社」で解決する東山区の候補（municipalities.json の「東山区」）
    { code: '261050', prefCode: '26', prefecture: '京都府', name: '東山区', adminLevel: 8, bbox: { south: 34.97128, west: 135.76464, north: 35.01085, east: 135.79086 } },
  ]
}

const OVERPASS_ELEMENTS = [
  { type: 'node', id: 1001, lat: 34.85, lon: 135.5, tags: { name: 'テスト珈琲店', amenity: 'cafe', cuisine: 'coffee', 'addr:city': '大阪市', 'addr:suburb': '梅田', 'addr:street': '1-1', phone: '+81-6-1234-5678', website: 'https://example.com/coffee', wheelchair: 'yes', 'wheelchair:description:ja': '段差なし' } },
  { type: 'node', id: 1002, lat: 34.86, lon: 135.51, tags: { name: 'ラーメン屋テスト', amenity: 'restaurant', cuisine: 'ramen' } },
  { type: 'way', id: 2001, center: { lat: 34.87, lon: 135.52 }, tags: { name: 'テスト書店', shop: 'books' } },
]

// (#63) 複合タイル「医療・福祉」検証用の要素（病院＋薬局＋グループ外の書店）
const MEDICAL_ELEMENTS = [
  { type: 'node', id: 4001, lat: 34.85, lon: 135.5, tags: { name: 'テスト病院', amenity: 'hospital' } },
  { type: 'node', id: 4002, lat: 34.86, lon: 135.51, tags: { name: 'テスト薬局', amenity: 'pharmacy' } },
  { type: 'way', id: 4003, center: { lat: 34.87, lon: 135.52 }, tags: { name: 'テスト書店', shop: 'books' } },
]

// (#63) 「梅田」ジオコード検索エリア（34.69–34.71 / 135.49–135.51）の内側にある
// POI要素。POI検索の結果はクライアント側で検索bboxによりフィルタされるため、
// ジオコード/自治体bboxで検索するテストでは要素を検索エリア内に置く。
const OVERPASS_ELEMENTS_UMEDA = [
  { type: 'node', id: 1001, lat: 34.695, lon: 135.495, tags: { name: 'テスト珈琲店', amenity: 'cafe', cuisine: 'coffee', 'addr:city': '大阪市', 'addr:suburb': '梅田', 'addr:street': '1-1', phone: '+81-6-1234-5678', website: 'https://example.com/coffee', wheelchair: 'yes', 'wheelchair:description:ja': '段差なし' } },
  { type: 'node', id: 1002, lat: 34.7, lon: 135.5, tags: { name: 'ラーメン屋テスト', amenity: 'restaurant', cuisine: 'ramen' } },
  { type: 'way', id: 2001, center: { lat: 34.705, lon: 135.505 }, tags: { name: 'テスト書店', shop: 'books' } },
]

const MEDICAL_ELEMENTS_UMEDA = [
  { type: 'node', id: 4001, lat: 34.695, lon: 135.495, tags: { name: 'テスト病院', amenity: 'hospital' } },
  { type: 'node', id: 4002, lat: 34.7, lon: 135.5, tags: { name: 'テスト薬局', amenity: 'pharmacy' } },
  { type: 'way', id: 4003, center: { lat: 34.705, lon: 135.505 }, tags: { name: 'テスト書店', shop: 'books' } },
]

// (修正) バリアフリー検索用の要素（歩道ウェイ＋縁石ノード）
const BF_ELEMENTS = [
  { type: 'way', id: 3001, tags: { highway: 'footway', tactile_paving: 'yes', name: '中央通り歩道' }, geometry: [ { lat: 34.8, lon: 135.4 }, { lat: 34.81, lon: 135.45 }, { lat: 34.82, lon: 135.5 } ] },
  { type: 'node', id: 3002, lat: 34.85, lon: 135.55, tags: { barrier: 'kerb' } },
]

// 東大阪市 bbox（34.56–34.72 / 135.34–135.52）の内側にある要素。
// 自治体モードは地図の表示範囲ではなく市町村のbboxで検索するため、
// 地図モード用（mock地図の既定範囲 34.8–34.9 / 135.4–135.6）の BF_ELEMENTS を
// そのまま使うと bboxフィルタで全て落ちる。
const BF_ELEMENTS_HIGASHIOSAKA = [
  { type: 'way', id: 3003, tags: { highway: 'footway', tactile_paving: 'yes', name: '中央通り歩道' }, geometry: [ { lat: 34.6, lon: 135.4 }, { lat: 34.61, lon: 135.45 }, { lat: 34.62, lon: 135.5 } ] },
  { type: 'node', id: 3004, lat: 34.65, lon: 135.48, tags: { barrier: 'kerb' } },
]

// (#63) 「梅田」ジオコード検索エリア（34.69–34.71 / 135.49–135.51）の内側にある
// バリアフリー要素。バリアフリー検索の結果はクライアント側で検索bboxにより
// フィルタされるため、タイル検索テストでは要素を検索エリア内に置く。
const BF_ELEMENTS_UMEDA = [
  { type: 'way', id: 3005, tags: { highway: 'footway', tactile_paving: 'yes', name: '中央通り歩道' }, geometry: [ { lat: 34.695, lon: 135.495 }, { lat: 34.7, lon: 135.5 }, { lat: 34.705, lon: 135.505 } ] },
  { type: 'node', id: 3006, lat: 34.7, lon: 135.5, tags: { barrier: 'kerb' } },
]

// 周辺地名候補（around:5000 クエリ）のレスポンス要素。
// ローカルサジェスト（端末内照合）の検証用。座標は geolocation モックの
// 固定現在位置（34.7, 135.5）と同じ領域に置く
// 駅は全国駅ファイル（stations.json）に一本化されたため周辺クエリには
// 含まれない（地区名・公園のみ）
const NEARBY_ELEMENTS = [
  { type: 'node', id: 2002, lat: 34.701, lon: 135.499, tags: { place: 'neighbourhood', name: '梅田' } },
  { type: 'node', id: 2003, lat: 34.706, lon: 135.496, tags: { place: 'neighbourhood', name: '大阪' } },
]

// 全国駅ファイル（stations.json）のフィクスチャ行（[名前, 緯度, 経度, 種別]）。
// 座標は従来の NEARBY_ELEMENTS の駅ノードと同じ
const STATION_ROWS = [
  ['梅田駅', 34.7, 135.5, 0],
  ['大阪駅', 34.706, 135.496, 0],
  // (#xx) 検索サンプル「高槻駅周辺のカフェ」で解決するJR高槻駅の候補（stations.json の「高槻」）
  ['高槻', 34.85162, 135.61767, 0],
  ['富田', 34.83512, 135.5926, 0],
  // (#xx) 地名検索のローカル駅解決（完全一致）: 「上野公園」のような駅名を含まない
  // 地名が部分一致で「上野」に引っ掛からないことを検証するための候補（駅サフィックスなし）
  ['上野', 35.7140191, 139.7739291, 0],
]

// Nominatim応答行（geocode / geocodeCandidates 検証用）。
// 既定では「梅田」の単一候補。複数候補の検証では nominatimRows を
// 「上本町」（鹿児島市＋大阪市）の2行に切り替える。
const TAKATSUKI_CITY_ROW = {
  lat: '34.846342',
  lon: '135.616654',
  display_name: '高槻市, 大阪府, 日本',
  name: '高槻市',
  type: 'city',
  boundingbox: ['34.73', '34.92', '135.55', '135.71'],
  address: { state: '大阪府', city: '高槻市' },
}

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
// (#xx) 検索サンプル「上野公園周辺の車いす対応トイレ」で解決する上野公園の候補（Nominatim）。
// 公園候補の boundingbox（面積 1km² 以上）がそのまま検索範囲になる（点中心の ±0.75km ではない）
const UENO_ROW = {
  lat: '35.7140191',
  lon: '139.7739291',
  display_name: '上野公園, 文田, 東京都',
  name: '上野公園',
  type: 'park',
  boundingbox: ['35.7094463', '35.7211723', '139.7678948', '139.7786394'],
  address: { state: '東京都', city: '文田' },
}
let nominatimRows = [UEDA_ROW]
// (place) Nominatim の fetch を「未解決」に保てる deferred（スピナー表示検証用）。
// null のときは従来どおり nominatimRows を即返す（既存テストへの影響なし）
let nominatimDeferred = null
// (place) Nominatim 問い合わせ回数（入力中に Nominatim を問い合わせない検証用）
let nominatimCalls = 0
// (place) 周辺候補取得の Overpass fetch を「未解決」に保てる deferred
// （通信中だった周辺結果が後から届いても候補リストが再表示されない検証用）
let nearbyDeferred = null

function createDeferred() {
  let resolveFn
  const promise = new Promise((r) => { resolveFn = r })
  return {
    promise,
    resolve: (v) => resolveFn(v),
  }
}

// ===== フック =====
let mediaMatches = true
let mediaListeners = []
let overpassCalls = []
let overpassStatus = 200
let overpassElements = OVERPASS_ELEMENTS
// (geocode-fb) 全国名前検索（nwr["name"~）のレスポンス要素。既定は空（名前検索を空で
// 返す）。統合テストではここで切り替える
let nameSearchElements = []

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

function fireMediaChange(matches) {
  mediaMatches = matches
  mediaListeners.forEach((cb) => cb({ matches }))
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
    // (#63) Nominatimジオコード（QuickTopIntroの「検索」・地名入力サジェスト・
    // 複数候補提示の検証用）。テスト側が nominatimRows を切り替えられる
    if (u.includes('nominatim')) {
      nominatimCalls++
      if (nominatimDeferred) {
        // (place) リクエストを実際に Pending 状態に保ち、スピナー表示を検証する
        // （resolve するまで json() が解決しない）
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
      // (geocode-fb) 地名検索の補完: 全国名前検索（nwr["name"~ を含む）。実際の
      // Overpass は検索語に一致する name の要素のみ返すが、このファイルの施設
      // 要素（OVERPASS_ELEMENTS 等）は名前検索と無関係のため既定は空を返す
      if (q.includes('nwr["name"~')) {
        return {
          ok: true,
          status: 200,
          headers: new Map(),
          json: async () => ({ version: 0.6, generator: 'Overpass API', osm3s: {}, elements: nameSearchElements }),
        }
      }
      // 周辺候補取得クエリ（out bb; で終わる）と施設検索クエリで返す要素を変える
      const isNearby = q.endsWith('out bb;')
      if (isNearby && nearbyDeferred) {
        // (place) リクエストを実際に Pending 状態に保つ（通信中だった周辺
        // 結果が後から届いても候補リストが再表示されないことの検証用）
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
        json: async () => ({ version: 0.6, generator: 'Overpass API', osm3s: {}, elements: isNearby ? NEARBY_ELEMENTS : overpassElements }),
      }
    }
    return { ok: false, status: 404, headers: new Map(), json: async () => ({}) }
  })
  vi.spyOn(globalThis, 'fetch').mockImplementation(mockFetch)
}

// Geolocation API のモック（jsdom には実装が無い）。現在位置は固定値
// （34.7, 135.5）。周辺候補の取得と「場所検索」の viewbox 付けに使う
function setupGeolocationMock() {
  Object.defineProperty(navigator, 'geolocation', {
    configurable: true,
    value: {
      getCurrentPosition: (ok) => {
        setTimeout(() => ok({ coords: { latitude: 34.7, longitude: 135.5 } }), 0)
      },
      watchPosition: () => 0,
      clearWatch: () => {},
    },
  })
}

function renderApp(query = '') {
  window.history.replaceState(null, '', query ? `?${query}` : '/')
  render(<App />)
}

const IT_TIMEOUT = 15000

// 一般向けトップの場所入力欄のplaceholder（地名・駅名入力）
const PLACE_INPUT = '地名・駅名（例: 大阪駅）'

// (#59) 地名入力欄（検索タブ側）。その他タブにも同じ入力欄が描画されるため
// getByPlaceholderText（DOMベース、hidden を無視）では2件一致する。「どこで探すか」
// セクション（role=region、hidden を無視しない）にスコープして取得する。
function getPlaceInput() {
  return within(screen.getByRole('region', { name: 'どこで探すか' })).getByPlaceholderText(PLACE_INPUT)
}

// (#59) 検索タブの根コンテナ。その他タブにも同じブロック（エラー表示・map-block など）
// が描画されるため、グローバルな getByText/getByTestId は2件一致する。検索タブに
// スコープして取得する。
const searchTab = () => screen.getByTestId('mobile-search-tab')

// 下部ナビからタブを操作
function navButtons() {
  return within(screen.getByRole('navigation', { name: 'モバイルナビゲーション' }))
}
function clickTab(label) {
  fireEvent.click(navButtons().getByRole('button', { name: label }))
}
function tabIsCurrent(label) {
  const btn = navButtons().getByRole('button', { name: label })
  return btn.getAttribute('aria-current') === 'page'
}

// labelテキストから対応するselectを取得（municipalityFlow.test.jsx と同じパターン）
function getSelectByLabel(label) {
  const el = screen.getByText(label)
  let node = el
  while (node && node.tagName !== 'DIV') node = node.parentElement
  return node?.querySelector('select')
}

// labelテキストから対応する市区町村テキスト入力欄を取得
function getInputByLabel(label) {
  const el = screen.getByText(label)
  let node = el
  while (node && node.tagName !== 'DIV') node = node.parentElement
  return node?.querySelector('input')
}

// サジェストリスト内の候補（role=option）を取得
function getSuggestOptions() {
  return screen.getAllByRole('option').filter((o) => o.closest('[role="listbox"]'))
}

/**
 * (#63) 目的タイルを選択する。トップ画面はカテゴリチップを持たず、目的単位で
 * 選択する（目的選択は目的に属する全カテゴリのunionクエリになる）。
 * 例: selectPurposeTile('食べる') → 「食べる」をタップ
 */
function selectPurposeTile(purpose) {
  fireEvent.click(screen.getByRole('button', { name: purpose }))
  return true
}

// ヘッダーのタイトルボタン（アプリアイコン＋「まちのスクラップブック」。押下でトップ画面に戻る）
function getHeaderButton() {
  return screen.getByRole('button', { name: 'トップ画面に戻る' })
}

// (#63) 検索タブの初期表示は一般向けトップ（QuickTop）。
// 「地図で検索」タブに切替すると地図が表示され、地図の現在表示範囲で検索する
// （旧フォームの「この表示範囲で検索」に相当する検索入口）。
function openMapAreaTab() {
  fireEvent.click(screen.getByRole('tab', { name: '地図で検索' }))
}

// (#63) 「目的から探す」セクション内の検索ボタン。「地図で検索」タブでは
// 「この範囲で検索」（地図の現在表示範囲で検索）になる。
function getMapAreaSearchButton() {
  return within(screen.getByRole('region', { name: '目的から探す' })).getByRole('button', { name: 'この範囲で検索' })
}

// (#63) 「検索エリアが設定済み」状態をテスト上で再現する: 地名を入力して
// Enter を押す（fetchモックが「梅田」のNominatim結果を返す → 検索エリアに
// 設定される）。成功（緑＋入力欄に候補の表示名が入る）を待って返す。
// 後続でタイル選択+「指定した場所と種別で検索」で実際に検索するテストがこれを利用する。
// （トップ画面には地図を描画しないため、旧「ユーザーが地図を動かした」の
// 再現方法はなくなった。検索エリアは地名検索または自治体選択で設定される。）
async function chooseUmedaArea() {
  const area = await screen.findByRole('option', { name: /^梅田（.*大阪/ }, { timeout: 8000 })
  expect(screen.getByRole('option', { name: /^梅田駅（駅/ })).toBeTruthy()
  fireEvent.click(area)
}

async function setAreaByGeocode() {
  fireEvent.change(getPlaceInput(), { target: { value: '梅田' } })
  fireEvent.keyDown(getPlaceInput(), { key: 'Enter' })
  await chooseUmedaArea()
  await waitFor(() => {
    expect(getPlaceInput().className).toContain('border-green-500')
  }, { timeout: 8000 })
}

// (#63) 施設検索の Overpass クエリを集計する。地名検索（geocode）は常に全国名前検索
// （nwr["name"~）を送るようになったため、それと周辺候補取得（out bb;）を除いた
// クエリだけが施設検索クエリになる。施設検索の件数・内容の検証でこれを使う
const facilityOverpassCalls = () =>
  overpassCalls.filter((q) => !q.includes('nwr["name"~') && !q.endsWith('out bb;'))

// (#63) タイル下の「指定した場所と種別で検索」ボタン（施設検索の実行入口）。
// 「目的から探す」セクション内にスコープする: 下部ナビの「検索」タブや
// 「都道府県で探す」セクションの「検索する」との混同を防ぐため。
// タイルタップは選択のみのため、施設検索はこのボタンで実行される。
function getTopSearchButton() {
  return within(screen.getByRole('region', { name: '目的から探す' })).getByRole('button', { name: '指定した場所と種別で検索' })
}

async function selectMunicipality(prefText, munText, prefLabel = '都道府県', munLabel = '市区町村') {
  await waitFor(() => {
    expect(screen.getByText(prefLabel)).toBeTruthy()
  }, { timeout: 3000 })
  const prefSelect = getSelectByLabel(prefLabel)
  expect(prefSelect).toBeTruthy()
  const prefOpt = [...prefSelect.querySelectorAll('option')].find((o) => o.textContent === prefText)
  expect(prefOpt).toBeTruthy()
  fireEvent.change(prefSelect, { target: { value: prefOpt.value } })

  // 市区町村入力欄の出現を待ってから名前の入力と候補クリック
  const input = await waitFor(() => {
    const i = getInputByLabel(munLabel)
    expect(i).toBeTruthy()
    return i
  }, { timeout: 3000 })
  fireEvent.change(input, { target: { value: munText } })
  const munOpt = await waitFor(() => {
    const opt = getSuggestOptions().find((o) => o.textContent.startsWith(munText))
    expect(opt).toBeTruthy()
    return opt
  }, { timeout: 3000 })
  fireEvent.click(munOpt)
}

beforeEach(() => {
  localStorage.removeItem(PLACE_HISTORY_KEY)
  mediaMatches = true
  setupMatchMedia()
  if (mockState.api) mockState.api.resetState()
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  overpassCalls = []
  overpassStatus = 200
  overpassElements = OVERPASS_ELEMENTS
  nameSearchElements = []
  nominatimRows = [UEDA_ROW]
  nominatimDeferred = null
  nominatimCalls = 0
  nearbyDeferred = null
  setupFetchMock()
  clearCache()
  clearStationCache()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

describe('(#59) レイアウト切替（ビューポート幅ベース）', () => {
  it('幅<1024px: モバイルシェル（下部ナビ4タブ）が表示され、PCレイアウトは出ない', async () => {
    mediaMatches = true
    renderApp()

    // 下部ナビが3タブで表示される（#60: 地図タブは廃止、地図は検索タブ内に内蔵）
    const nav = screen.getByRole('navigation', { name: 'モバイルナビゲーション' })
    for (const label of ['検索', '検索結果', 'その他']) {
      expect(within(nav).getByRole('button', { name: label })).toBeTruthy()
    }
    expect(tabIsCurrent('検索')).toBe(true)
    expect(within(nav).queryByRole('button', { name: '地図' })).toBeNull()

    // PCレイアウト固有の要素は存在しない
    expect(screen.queryByText('地図を隠す')).toBeNull()
    expect(screen.queryByText('施設検索')).toBeNull()
  }, IT_TIMEOUT)

  it('未検索で「一覧」タブを押すと検索タブへ転送される（空画面を出さない）', async () => {
    mediaMatches = true
    renderApp()
    const nav = screen.getByRole('navigation', { name: 'モバイルナビゲーション' })
    expect(tabIsCurrent('検索')).toBe(true)
    fireEvent.click(within(nav).getByRole('button', { name: '検索結果' }))
    // 一覧には切り替わらず、検索タブのまま
    expect(tabIsCurrent('検索')).toBe(true)
    expect(tabIsCurrent('検索結果')).toBe(false)
  }, IT_TIMEOUT)

  it('幅>=1024px: 専用2ペインシェル（PcShell）が表示される（PCレイアウト）', async () => {
    mediaMatches = false
    window.history.replaceState(null, '', '/')
    const view = render(<App />)
    const container = view.container

    // 旧構成の中央寄せmax-widthコンテナ（max-w-[520px]）は存在しない
    expect(container.querySelector('.max-w-\\[520px\\]')).toBeNull()

    // (#72) PCの2ペインレイアウト: 左ペイン（検索＋フッター）+ 右ペイン（スクラップブック）
    // + その他（右ペイン内、hidden）
    const left = container.querySelector('[data-testid="pc-left-pane"]')
    const right = container.querySelector('[data-testid="pc-right-pane"]')
    const other = container.querySelector('[data-testid="pc-right-other"]')
    expect(left).toBeTruthy()
    expect(left.hasAttribute('hidden')).toBe(false)
    expect(right).toBeTruthy()
    expect(right.hasAttribute('hidden')).toBe(false)
    expect(other).toBeTruthy()
    expect(other.hasAttribute('hidden')).toBe(true)

    // 下部ナビ（3タブ: 検索結果/スクラップブック/その他）は左ペインの列内に常時表示。activeは右ペインの内容（スクラップブック）に従う
    const nav = screen.getByRole('navigation', { name: 'モバイルナビゲーション' })
    expect(left.contains(nav)).toBe(true)
    for (const label of ['検索結果', 'スクラップブック', 'その他']) {
      expect(within(nav).getByRole('button', { name: label })).toBeTruthy()
    }
    // 旧「検索」ラベル（右ペインの一覧表示とずれていた）は出ない（design-p4）
    expect(within(nav).queryByRole('button', { name: '検索' })).toBeNull()
    expect(tabIsCurrent('スクラップブック')).toBe(true)

    // 左ペイン: 一般向けトップ表示（目的タイル＋検索ボタンが在席）
    expect(screen.getByRole('region', { name: '目的から探す' })).toBeTruthy()
    expect(screen.getByText('まちを探す。集める。共有する。')).toBeTruthy()

    // (#63) トップ画面には地図を描画しない（マウントされたままhidden）
    const mapBlock = within(searchTab()).queryByTestId('map-block')
    expect(mapBlock).toBeTruthy()
    expect(mapBlock.hasAttribute('hidden')).toBe(true)

    // 旧PCレイアウト固有の地図切替ボタン（「地図を隠す」）は存在しない
    expect(screen.queryByText('地図を隠す')).toBeNull()

    // (#75) ヘッダーにはハンバーガーメニューがある（PcShell のヘッダーにも入る）
    const header = container.querySelector('header')
    expect(within(header).getByRole('button', { name: 'メニュー' })).toBeTruthy()
  }, IT_TIMEOUT)

  it('matchMedia change でレイアウトが追従する（回転・キーボード表示に対応）: 2ペイン構造の出現・消滅', async () => {
    mediaMatches = false
    window.history.replaceState(null, '', '/')
    const view = render(<App />)
    const container = view.container

    // PC幅: 2ペインシェル（PcShell）
    expect(container.querySelector('[data-testid="pc-left-pane"]')).toBeTruthy()
    expect(container.querySelector('[data-testid="pc-right-pane"]')).toBeTruthy()
    expect(screen.getByRole('navigation', { name: 'モバイルナビゲーション' })).toBeTruthy()

    // 横画面へ回転（幅が1024px未満になる）→ モバイル: 2ペインが消え、単一シェルに
    fireMediaChange(true)
    await waitFor(() => {
      expect(container.querySelector('[data-testid="pc-left-pane"]')).toBeNull()
    }, { timeout: 3000 })
    // (#63) 検索タブの初期表示は一般向けトップ: トップ固有要素を確認
    expect(screen.getByRole('navigation', { name: 'モバイルナビゲーション' })).toBeTruthy()
    expect(screen.getByText('まちを探す。集める。共有する。')).toBeTruthy()
    expect(screen.getByRole('region', { name: '目的から探す' })).toBeTruthy()

    // 元に戻る → PC: 2ペイン構造が復帰
    fireMediaChange(false)
    await waitFor(() => {
      expect(container.querySelector('[data-testid="pc-left-pane"]')).toBeTruthy()
    }, { timeout: 3000 })
    expect(screen.getByRole('navigation', { name: 'モバイルナビゲーション' })).toBeTruthy()
  }, IT_TIMEOUT)
})

describe('(header) ヘッダー: アプリアイコン＋タイトルボタン', () => {
  it('ヘッダーにアプリアイコンと大きなタイトル（h1内のボタン）が表示される', () => {
    renderApp()

    // タイトルボタン（aria-label「トップ画面に戻る」）が存在し、h1 見出しに包まれる
    const btn = getHeaderButton()
    expect(btn.closest('h1')).toBeTruthy()

    // タイトル文字はボタン内でアイコーの隣に横並び（flex items-center gap-2.5）
    const title = screen.getByText('まちのスクラップブック')
    expect(title.closest('button')).toBe(btn)
    expect(btn.className).toContain('flex')
    expect(btn.className).toContain('items-center')
    expect(btn.className).toContain('gap-2.5')

    // タイトルは大きめ（text-xl font-bold）
    expect(title.className).toContain('text-xl')
    expect(title.className).toContain('font-bold')
    expect(title.className).toContain('scrapbook-title')

    const icon = btn.querySelector('img')
    expect(icon.getAttribute('src')).toBe(import.meta.env.BASE_URL + 'app-icon.png')
    expect(icon.getAttribute('alt')).toBe('')
    expect(icon.getAttribute('aria-hidden')).toBe('true')
    expect(icon.classList.contains('w-9')).toBe(true)
    expect(icon.classList.contains('h-9')).toBe(true)
  })

  it('一覧タブ（検索成功後）からボタンを押すとトップ画面（一般向けトップ）に戻る', async () => {
    renderApp()

    // 従来フォーム→地図モードで検索し、一覧タブへ自動切替させる
    openMapAreaTab()
    selectPurposeTile('食べる')
    fireEvent.click(getMapAreaSearchButton())
    await waitFor(() => {
      expect(tabIsCurrent('検索結果')).toBe(true)
    }, { timeout: 8000 })

    // ヘッダーのタイトルボタンを押す
    fireEvent.click(getHeaderButton())

    // 検索タブがアクティブになり、トップ画面の要素が表示される
    expect(tabIsCurrent('検索')).toBe(true)
    expect(tabIsCurrent('検索結果')).toBe(false)
    expect(screen.getByText('まちを探す。集める。共有する。')).toBeTruthy()
    expect(screen.getByRole('region', { name: '目的から探す' })).toBeTruthy()

    // 従来フォームの要素は消える（view='top' でアンマウントされる）
    expect(screen.queryByRole('button', { name: 'この表示範囲で検索' })).toBeNull()
    expect(screen.queryByRole('tab', { name: '自治体から探す' })).toBeNull()
  }, IT_TIMEOUT)

  it('その他タブからボタンを押すとトップ画面に戻る', () => {
    renderApp()

    // 下部ナビから「その他」タブへ
    clickTab('その他')
    expect(tabIsCurrent('その他')).toBe(true)

    // ヘッダーのタイトルボタンを押す
    fireEvent.click(getHeaderButton())

    expect(tabIsCurrent('検索')).toBe(true)
    expect(tabIsCurrent('その他')).toBe(false)
    expect(screen.getByText('まちを探す。集める。共有する。')).toBeTruthy()
    expect(screen.getByRole('region', { name: '目的から探す' })).toBeTruthy()
  }, IT_TIMEOUT)
})

describe('(#59) 検索タブ: 地図モード検索', () => {
  it('カテゴリ選択→検索する: クエリにカテゴリと地図BBOXが反映され、結果が表示される', async () => {
    renderApp()

    // (#63) 初期表示は一般向けトップ。従来フォームへ切替してから目的チップでカテゴリ選択
    openMapAreaTab()

    // カテゴリ=cafe を目的チップで選択（食べる → カフェ）
    expect(selectPurposeTile('食べる')).toBe(true)

    // フッター（スロールームの外）の「この表示範囲で検索」を押す
    fireEvent.click(getMapAreaSearchButton())

    await waitFor(() => expect(overpassCalls).toHaveLength(1), { timeout: 8000 })
    // カテゴリフィルタと地図の現在表示範囲（モックBBOX）がクエリに含まれる
    expect(overpassCalls[0]).toContain('amenity=cafe')
    expect(overpassCalls[0]).toContain('34.800000,135.400000,34.900000,135.600000')

    await waitFor(() => {
      expect(screen.getByText('3件見つかりました')).toBeTruthy()
    }, { timeout: 8000 })
  }, IT_TIMEOUT)

  it('検索成功後は「一覧」タブへ自動切替され、施設カードが表示される', async () => {
    renderApp()

    // (#63) 初期表示は一般向けトップ。従来フォームへ切替してから検索
    openMapAreaTab()

    // フォームのカテゴリ選択は検索クエリに反映されるが、表示フィルタ（catFilter）には
    // ミラーされない。モックはクエリ非依存で3件を返す。
    selectPurposeTile('食べる')
    fireEvent.click(getMapAreaSearchButton())

    await waitFor(() => {
      expect(tabIsCurrent('検索結果')).toBe(true)
    }, { timeout: 8000 })

    // (#44) 全3件が表示される（種別フィルタはフォームのカテゴリをミラーしない）
    // 電話帳型カード: 施設名はh3（heading）で表示される
    expect(screen.getByRole('heading', { name: /テスト珈琲店/ })).toBeTruthy()
    expect(screen.getByRole('heading', { name: /ラーメン屋テスト/ })).toBeTruthy()
    expect(screen.getByRole('heading', { name: /テスト書店/ })).toBeTruthy()
    expect(screen.getByText('全3件')).toBeTruthy()
  }, IT_TIMEOUT)

  it('タブを離れても選択中の目的タイルが保持される', async () => {
    renderApp()

    // (#63) 目的タイル選択はトップ画面側。地図タブで選択する
    openMapAreaTab()
    selectPurposeTile('食べる')
    const eatTile = screen.getByRole('button', { name: '食べる' })
    expect(eatTile.getAttribute('aria-pressed')).toBe('true')

    // 一覧タブ→その他タブ→検索タブ と往復
    clickTab('検索結果')
    clickTab('その他')
    clickTab('検索')

    // 選択状態が保持されている（コンポーネントがアンマウントされていない）
    expect(screen.getByRole('button', { name: '食べる' }).getAttribute('aria-pressed')).toBe('true')
  }, IT_TIMEOUT)
})

describe('(#59/#60) 検索タブ: 地図の明示的な検索トリガー', () => {
  it('「この表示範囲で検索」押下で地図BBOXを検索に使用する', async () => {
    renderApp()

    // (#63) 初期表示は一般向けトップ。従来フォームへ切替してからカテゴリを設定
    openMapAreaTab()

    // 検索タブでカテゴリを設定（レストラン）
    selectPurposeTile('食べる')
    expect(overpassCalls).toHaveLength(0)

    // 地図のmoveend（移動・拡大）だけでは検索が実行されない
    const map = getMapInstance()
    expect(map).toBeTruthy()
    act(() => {
      map.fire('moveend')
      map.fire('zoomend')
    })
    expect(overpassCalls).toHaveLength(0)

    // 明示的なボタン押下で検索が実行される（moveend後の再レンダリングで有効化される）
    const mapSearchBtn = getMapAreaSearchButton()
    await waitFor(() => {
      expect(mapSearchBtn.hasAttribute('disabled')).toBe(false)
    }, { timeout: 3000 })
    fireEvent.click(mapSearchBtn)
    await waitFor(() => expect(overpassCalls).toHaveLength(1), { timeout: 8000 })
    expect(overpassCalls[0]).toContain('amenity=restaurant')
    expect(overpassCalls[0]).toContain('34.800000,135.400000,34.900000,135.600000')
  }, IT_TIMEOUT)

  it('(#xx) 検索タブの地図は地物を表示せず、クリックしても施設詳細シートが開かない', async () => {
    renderApp()

    // (#63) 初期表示は一般向けトップ。従来フォームへ切替してから検索
    openMapAreaTab()

    selectPurposeTile('食べる')
    fireEvent.click(getMapAreaSearchButton())

    // 検索成功後は一覧タブに自動切替される。検索タブに戻って地図を確認
    await waitFor(() => {
      expect(tabIsCurrent('検索結果')).toBe(true)
    }, { timeout: 8000 })
    clickTab('検索')

    // 検索範囲の地図には地物レイヤ（point-circle・clusters）も results ソースも存在しない
    const map = getMapInstance()
    expect(map._sources.has('results')).toBe(false)
    expect(map._layers.some((l) => l.id === 'point-circle' || l.id === 'clusters')).toBe(false)

    // 地図をクリックしても施設詳細ボトムシートは開かない
    act(() => {
      map.fire('click', { lngLat: { lat: 34.85, lng: 135.5 } })
    })
    expect(screen.queryByRole('dialog')).toBeNull()
  }, IT_TIMEOUT)
})

describe('(#59) 一覧タブ: 結果マップのピンタップ→カード選択（修正）', () => {
  it('一覧タブの結果マップでピンをタップすると一覧が対応する施設カードへスクロールして選択状態になる（詳細シートは開かない）', async () => {
    renderApp()

    // (#63) 初期表示は一般向けトップ。従来フォームへ切替してから地図モード
    openMapAreaTab()

    selectPurposeTile('食べる')
    fireEvent.click(getMapAreaSearchButton())

    // 検索成功後は一覧タブに自動切替される。結果マップは折りたたみ（非表示）
    await waitFor(() => {
      expect(tabIsCurrent('検索結果')).toBe(true)
    }, { timeout: 8000 })

    // 折りたたみの結果マップを展開（「地図を表示」で MobileResultsMap がマウントされる）
    fireEvent.click(screen.getByRole('button', { name: 'マップ' }))

    // 結果マップはグローバルレジストリ（getMapInstance）に登録されないため、
    // 検索タブの地図を除く MapLibre インスタンスを取得する。
    // (#59) その他タブも独立の MapView を持つため、共有外マップは「その他タブの地図」と
    // 「結果マップ」の2つになる。結果マップは「地図を表示」で後からマウントされるため、
    // 共有外マップの最後（pop）が結果マップになる。
    const getResultsMap = () =>
      mockState.api._state.maps.filter((m) => m !== getMapInstance()).pop()

    // 結果が結果マップのGeoJSONに反映されるまで待つ
    await waitFor(() => {
      const map = getResultsMap()
      expect(map).toBeTruthy()
      const features = map._lastGeoJSON?.data?.features || []
      expect(features.length).toBeGreaterThanOrEqual(1)
    }, { timeout: 8000 })

    // ピン（テスト珈琲店 node/1001）をタップ → アイコンレイヤのclickイベントを発火
    const map = getResultsMap()
    const feature = map._lastGeoJSON.data.features.find((f) => f.properties.key === 'node/1001')
    expect(feature).toBeTruthy()
    expect(feature.properties.icon).toBe('cafe.png')
    act(() => {
      map.fire('click', 'poi-icon', {
        features: [feature],
        lngLat: { lat: feature.geometry.coordinates[1], lng: feature.geometry.coordinates[0] }
      })
    })

    // 詳細シートは開かない
    expect(screen.queryByRole('dialog')).toBeNull()
    // 一覧が対応するカードへスクロールし、選択状態（ハイライト）になる
    const card = document.getElementById('facility-card-node/1001')
    expect(card).toBeTruthy()
    expect(card.className).toContain('facility-card--selected')
    expect(card.className).toContain('facility-card--selected')
    expect(tabIsCurrent('検索結果')).toBe(true)
  }, IT_TIMEOUT)
})

describe('(#59) 施設カード（詳細シート廃止後もシートは開かない）', () => {
  it('施設名とサムネイルで施設を選択でき、検索タブの地図をクリックしても詳細は開かない', async () => {
    renderApp()

    // (#63) 初期表示は一般向けトップ。従来フォームへ切替してから検索
    openMapAreaTab()

    selectPurposeTile('食べる')
    fireEvent.click(getMapAreaSearchButton())

    // 一覧タブがアクティブになりカードが表示される
    await waitFor(() => {
      expect(tabIsCurrent('検索結果')).toBe(true)
    }, { timeout: 8000 })

    const card = document.getElementById('facility-card-node/1001')
    const name = within(card).getByRole('heading', { name: 'テスト珈琲店' })
    expect(name.closest('button, [role="button"]')).toBeNull()
    expect(within(card).getAllByRole('button', { name: /選択/ })).toHaveLength(1)
    fireEvent.click(name)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(card.className).toContain('facility-card--selected')
    const thumb = card.querySelector('img[src^="data:image/"]')
    expect(thumb).toBeTruthy()
    expect(thumb.closest('button, [role="button"]')).toBeNull()
    fireEvent.click(thumb)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(card.className).not.toContain('facility-card--selected')

    clickTab('検索')
    await waitFor(() => {
      expect(within(searchTab()).getByTestId('map-block').hasAttribute('hidden')).toBe(false)
    }, { timeout: 3000 })

    // (#xx) 検索タブの地図は地物を描画しない。クリックしても詳細シートは開かない
    const map = getMapInstance()
    expect(map._sources.has('results')).toBe(false)
    expect(map._layers.some((l) => l.id === 'point-circle' || l.id === 'clusters')).toBe(false)
    act(() => {
      map.fire('click', { lngLat: { lat: 34.85, lng: 135.5 } })
    })
    expect(screen.queryByRole('dialog')).toBeNull()
  }, IT_TIMEOUT)
})

describe('(#59) 一覧タブ: クライアント側フィルタ', () => {
  it('WebGL2がなくても地名で検索して施設一覧を表示できる', async () => {
    mockState.failMap = true
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      overpassElements = OVERPASS_ELEMENTS_UMEDA
      renderApp()
      await setAreaByGeocode()
      fireEvent.click(screen.getByRole('button', { name: '食べる' }))
      fireEvent.click(getTopSearchButton())
      await waitFor(() => expect(tabIsCurrent('検索結果')).toBe(true), { timeout: 8000 })
      expect(screen.getByText('テスト珈琲店')).toBeTruthy()
    } finally {
      mockState.failMap = false
      consoleError.mockRestore()
    }
  }, IT_TIMEOUT)

  it('施設名フィルタでカードが絞られ、件数表示も更新される', async () => {
    renderApp()

    // (#63) 初期表示は一般向けトップ。カテゴリ未選択で地図範囲検索（汎用POIクエリ）
    openMapAreaTab()

    // キーワード検索（カテゴリ未選択=汎用POIクエリ）→ 全3件がフィルタ対象になる
    fireEvent.click(getMapAreaSearchButton())

    await waitFor(() => {
      expect(tabIsCurrent('検索結果')).toBe(true)
    }, { timeout: 8000 })
    expect(screen.getByText('全3件')).toBeTruthy()

    // (折りたたみフィルタバー) 絞り込みパネルを開いてから名前フィルタを操作する
    fireEvent.click(screen.getByRole('button', { name: '条件（絞り込み）' }))

    // 施設名フィルタ: 「珈琲」→ テスト珈琲店の1件のみ
    const nameInput = screen.getByLabelText('名前・メモで絞り込む')
    fireEvent.change(nameInput, { target: { value: '珈琲' } })

    await waitFor(() => {
      expect(screen.getByText(/3件中、1件を表示/)).toBeTruthy()
    }, { timeout: 3000 })
    expect(screen.getByRole('heading', { name: /テスト珈琲店/ })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: /ラーメン屋テスト/ })).toBeNull()
  }, IT_TIMEOUT)

  it('検索0件時は「見つかりませんでした」の一文が表示される', async () => {
    renderApp()

    // 結果0件を返すようにする
    overpassCalls = []
    globalThis.fetch.mockImplementation(async (url, options = {}) => {
      const u = String(url)
      if (u.includes('municipalities.json')) {
        return { ok: true, status: 200, headers: new Map(), json: async () => MUNI_DATA }
      }
      if (u.includes('stations.json')) {
        return { ok: true, status: 200, headers: new Map(), json: async () => STATION_ROWS }
      }
      if (u.includes('interpreter') || u.includes('sakura') || u.includes('overpass')) {
        const body = (options.body) || ''
        overpassCalls.push(new URLSearchParams(body).get('data') || body)
        return {
          ok: true, status: 200, headers: new Map(),
          json: async () => ({ version: 0.6, generator: 'Overpass API', osm3s: {}, elements: [] }),
        }
      }
      return { ok: false, status: 404, headers: new Map(), json: async () => ({}) }
    })

    // (#63) 初期表示は一般向けトップ。従来フォームへ切替してから検索
    openMapAreaTab()

    selectPurposeTile('食べる')
    fireEvent.click(getMapAreaSearchButton())

    // 簡素な0件ガイダンスが表示され、一覧タブに自動切替される
    await waitFor(() => {
      expect(tabIsCurrent('検索結果')).toBe(true)
    }, { timeout: 8000 })
    await waitFor(() => {
      expect(screen.getByText('見つかりませんでした。')).toBeTruthy()
    }, { timeout: 3000 })
    // Note報告などの余計な導線は出さない
    expect(screen.queryByText(/Noteで報告/)).toBeNull()
    expect(screen.queryByText(/この地域ではまだ登録がありません/)).toBeNull()
  }, IT_TIMEOUT)
})

describe('(#59) 自治体モード検索', () => {
  it('トップ「都道府県で探す」セクション→市区町村選択→検索: 自治体BBOXのPOIクエリが送出される', async () => {
    overpassElements = OVERPASS_ELEMENTS_UMEDA
    renderApp()

    // (#xx) 自治体検索はトップ画面の「場所の指定」セクションから
    // (#161) 「都道府県で探す」タブに切替して中身を表示する
    const sec = screen.getByRole('region', { name: '場所の指定' })
    fireEvent.click(screen.getByRole('tab', { name: '都道府県で探す' }))

    // 大阪府→大阪市（都府県レベル）を選択（モバイルラベル）
    await selectMunicipality('大阪府', '大阪市（都府県）', 'どの県で探す？', 'どの市区町村で探す？')

    // 検索（カテゴリ未選択=POI検索）。トップ画面には同名ボタンが複数あるためセクション内に限定
    fireEvent.click(within(sec).getByRole('button', { name: '検索する' }))

    await waitFor(() => expect(overpassCalls).toHaveLength(1), { timeout: 8000 })
    const q = overpassCalls[0]
    // 自治体BBOXが反映される
    expect(q).toContain('34.560000,135.340000,34.720000,135.520000')
    // カテゴリ未選択時はPOIタグ制約クエリになる
    expect(q).toContain('amenity')
    expect(q).toContain('shop')

    await waitFor(() => {
      expect(screen.getByText('3件見つかりました')).toBeTruthy()
    }, { timeout: 8000 })
  }, IT_TIMEOUT)
})

describe('(#63) 目的タイル', () => {
  it('目的タイル: 「買う」をタップすると選択状態になり、別タイルをタップすると切り替わる', async () => {
    renderApp()

    // (#63) トップ画面はカテゴリチップを持たず、目的単位で選択する
    const buyTile = screen.getByRole('button', { name: '買う' })
    fireEvent.click(buyTile)
    expect(buyTile.getAttribute('aria-pressed')).toBe('true')

    // 「食べる」をタップ → 選択が切り替わる
    fireEvent.click(screen.getByRole('button', { name: '食べる' }))
    expect(buyTile.getAttribute('aria-pressed')).toBe('false')
    expect(screen.getByRole('button', { name: '食べる' }).getAttribute('aria-pressed')).toBe('true')
  }, IT_TIMEOUT)

})

describe('(#59) エラー表示の継続性', () => {
  it('全エンドポイント失敗時もエラーbannerが表示され、タブ切替をまたいで残る', async () => {
    overpassStatus = 503
    renderApp()

    // (#63) 初期表示は一般向けトップ。従来フォームへ切替してから検索
    openMapAreaTab()

    selectPurposeTile('食べる')
    fireEvent.click(getMapAreaSearchButton())

    // フォールバックチェーン（3エンドポイント）を順に試したあとエラーになる
    await waitFor(() => {
      expect(screen.getByText(/サーバーエラー/)).toBeTruthy()
    }, { timeout: 12000 })
    expect(overpassCalls.length).toBeGreaterThanOrEqual(2)

    // エラーのときも「検索」タブに自動切替される
    expect(tabIsCurrent('検索')).toBe(true)

    // 一覧タブへ移動してもエラーbannerは残る（全タブ共通表示）
    clickTab('検索結果')
    expect(screen.getByText(/サーバーエラー/)).toBeTruthy()
  }, IT_TIMEOUT)
})

describe('StatusBanner: スクラップブックタブ表示中は出さない', () => {
  // 仕様: スクラップブックタブ表示中は StatusBanner を出さない（loading/error/success 全バリアント）。
  // 検索・一覧・その他の3タブでは従来どおり表示される。状態は reducer に保持される
  // ため、スクラップブックを離れると再び表示される。
  it('成功バナー: スクラップブックタブでは出ず、検索・一覧・その他タブでは従来どおり出る', async () => {
    renderApp()

    // (#63) 初期表示は一般向けトップ。従来フォームへ切替してから検索
    openMapAreaTab()

    selectPurposeTile('食べる')
    fireEvent.click(getMapAreaSearchButton())

    // 成功で一覧タブへ自動切替され、成功バナーが表示される（一覧タブ ✓）
    await waitFor(() => expect(tabIsCurrent('検索結果')).toBe(true), { timeout: 8000 })
    await waitFor(() => {
      expect(screen.getByText('3件見つかりました')).toBeTruthy()
    }, { timeout: 8000 })

    // 他タブでも従来どおりバナーが出る（状態が保持されるため）
    clickTab('検索')
    expect(tabIsCurrent('検索')).toBe(true)
    expect(screen.getByText('3件見つかりました')).toBeTruthy() // 検索タブ ✓

    clickTab('その他')
    expect(tabIsCurrent('その他')).toBe(true)
    expect(screen.getByText('3件見つかりました')).toBeTruthy() // その他タブ ✓

    // スクラップブックタブへ → StatusBanner（成功バナー）は表示されない
    clickTab('スクラップブック')
    expect(tabIsCurrent('スクラップブック')).toBe(true)
    expect(screen.queryByText('3件見つかりました')).toBeNull()

    // 一覧タブへ戻る → バナーが再び表示される
    clickTab('検索結果')
    expect(tabIsCurrent('検索結果')).toBe(true)
    expect(screen.getByText('3件見つかりました')).toBeTruthy()
  }, IT_TIMEOUT)

  it('場所未設定エラーは地名入力欄の直下に表示され、StatusBanner には出ない', async () => {
    renderApp()

    // 検索エリア未設定のままタイル選択+「検索する」 → 検証エラーが地名入力欄の直下に
    // 表示される（StatusBanner には出ない）。Overpass クエリは送出されない＝高速
    fireEvent.click(screen.getByRole('button', { name: '食べる' }))
    fireEvent.click(getTopSearchButton())
    await waitFor(() => {
      expect(within(searchTab()).getByText(/場所がまだ設定されていません/)).toBeTruthy()
    }, { timeout: 8000 })
    expect(tabIsCurrent('検索')).toBe(true) // 検索タブ ✓
    expect(overpassCalls).toHaveLength(0)

    // 表示要素は role="alert"、かつ検索タブパネル（main）内（StatusBanner は main 外）
    const err = within(searchTab()).getByText(/場所がまだ設定されていません/)
    const alert = err.closest('[role="alert"]')
    expect(alert).toBeTruthy()
    const input = getPlaceInput()
    expect(input.getAttribute('aria-describedby')).toBe(alert.id)
    expect(input.closest('section').contains(alert)).toBe(true)
    expect(err.closest('main')).toBeTruthy()

    // 他タブへ切替すると検索タブが hidden になるためエラーも非表示（DOM には残る）
    clickTab('検索結果')
    expect(tabIsCurrent('検索結果')).toBe(true)
    expect(within(searchTab()).getByText(/場所がまだ設定されていません/).closest('[hidden]')).toBeTruthy() // 一覧タブ ✓

    clickTab('その他')
    expect(tabIsCurrent('その他')).toBe(true)
    expect(within(searchTab()).getByText(/場所がまだ設定されていません/).closest('[hidden]')).toBeTruthy() // その他タブ ✓

    // スクラップブックタブへ → 同様に非表示
    clickTab('スクラップブック')
    expect(tabIsCurrent('スクラップブック')).toBe(true)
    expect(within(searchTab()).getByText(/場所がまだ設定されていません/).closest('[hidden]')).toBeTruthy()

    // 検索タブへ戻る → ボタンの直下が再び表示される（状態が保持されるため）
    clickTab('検索')
    expect(tabIsCurrent('検索')).toBe(true)
    expect(within(searchTab()).getByText(/場所がまだ設定されていません/).closest('[hidden]')).toBeNull()
  }, IT_TIMEOUT)
})

describe('バリアフリー検索: 成功時は一覧タブへ自動切替（検索の種類によらず統一）', () => {
  it('地図モード: バリアフリー検索成功 → 「一覧」タブへ自動切替され、BFカード・結果マップ・凡例が表示される', async () => {
    renderApp()
    overpassElements = BF_ELEMENTS

    // (#63) 初期表示は一般向けトップ。従来フォームへ切替してから目的チップを選択
    openMapAreaTab()

    // 目的チップ「バリアフリー」でバリアフリー検索に
    fireEvent.click(screen.getByRole('button', { name: 'バリアフリー' }))
    fireEvent.click(getMapAreaSearchButton())

    await waitFor(() => expect(overpassCalls).toHaveLength(1), { timeout: 8000 })
    // バリアフリークエリ（footway等）が送出される
    expect(overpassCalls[0]).toContain('footway')

    await waitFor(() => {
      expect(screen.getByText('2件見つかりました')).toBeTruthy()
    }, { timeout: 8000 })

    // 成功時は通常のPOI検索と同様に「一覧」タブへ自動切替される
    expect(tabIsCurrent('検索結果')).toBe(true)
    expect(tabIsCurrent('検索')).toBe(false)

    // 一覧タブにBFカード（名称・表示名）・件数表示が表示される
    expect(screen.getByText('中央通り歩道')).toBeTruthy()
    // 名称が無い縁石: タイトルは「名称無し」、バッジが「縁石」（カード内で1件）
    const kerbCard = document.getElementById('barrier-free-card-node/3002')
    expect(within(kerbCard).getAllByText('縁石')).toHaveLength(1)
    expect(within(kerbCard).queryByText('縁石（未記録）')).toBeNull()
    expect(screen.getByText('全2件')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'マップ' }))
    // 検索タブ・一覧タブの2つで凡例が描画される（その他タブの場所ブロックは店名→座標サブタブ表示時のみ）
    expect(screen.getAllByText('凡例')).toHaveLength(2)
  }, IT_TIMEOUT)

  it('地図モード: バリアフリーカードに「詳細」ボタンは無く、カードタップでも詳細シートは開かない（詳細シート廃止）', async () => {
    renderApp()
    overpassElements = BF_ELEMENTS

    openMapAreaTab()

    // 目的チップ「バリアフリー」でバリアフリー検索に
    fireEvent.click(screen.getByRole('button', { name: 'バリアフリー' }))
    fireEvent.click(getMapAreaSearchButton())

    await waitFor(() => {
      expect(screen.getByText('2件見つかりました')).toBeTruthy()
    }, { timeout: 8000 })

    // 一覧タブの歩道カードに「詳細」ボタンは存在しない
    const footwayCard = document.getElementById('barrier-free-card-way/3001')
    expect(footwayCard).toBeTruthy()
    expect(within(footwayCard).queryByRole('button', { name: /の詳細を表示/ })).toBeNull()

    // カード本体をタップしても詳細シートは開かない（地図選択のみ）
    fireEvent.click(footwayCard)
    expect(screen.queryByRole('dialog')).toBeNull()
  }, IT_TIMEOUT)

  it('自治体モード: バリアフリー検索成功 → 「一覧」タブへ切替され、searchSourceは自治体モードのまま', async () => {
    renderApp()
    overpassElements = BF_ELEMENTS_HIGASHIOSAKA

    // (#xx) 自治体検索はトップ画面の「場所の指定」セクションから
    // (#161) 「都道府県で探す」タブに切替して中身を表示する
    const sec = screen.getByRole('region', { name: '場所の指定' })
    fireEvent.click(screen.getByRole('tab', { name: '都道府県で探す' }))
    await selectMunicipality('大阪府', '東大阪市', 'どの県で探す？', 'どの市区町村で探す？')

    // 自治体パネル内の目的チップでバリアフリー検索に切り替える。
    const panel = within(sec).getByRole('tabpanel', { name: '都道府県で探す' })
    fireEvent.click(within(panel).getByRole('button', { name: 'バリアフリー' }))
    fireEvent.click(within(panel).getByRole('button', { name: '検索する' }))

    await waitFor(() => expect(overpassCalls).toHaveLength(1), { timeout: 8000 })
    expect(overpassCalls[0]).toContain('footway')

    await waitFor(() => {
      expect(screen.getByText('2件見つかりました')).toBeTruthy()
    }, { timeout: 8000 })

    // 成功時は「一覧」タブへ切替される（旧の searchSource→'map' 切替の例外は無い）
    expect(tabIsCurrent('検索結果')).toBe(true)
    expect(tabIsCurrent('検索')).toBe(false)

    // 一覧タブにBFカード（名称・表示名）・件数表示が表示される
    expect(screen.getByText('中央通り歩道')).toBeTruthy()
    // 名称が無い縁石: タイトルは「名称無し」、バッジが「縁石」（カード内で1件）
    const kerbCard = document.getElementById('barrier-free-card-node/3004')
    expect(within(kerbCard).getAllByText('縁石')).toHaveLength(1)
    expect(within(kerbCard).queryByText('縁石（未記録）')).toBeNull()
    expect(screen.getByText('全2件')).toBeTruthy()

    // (#xx) セクション検索後に検索タブへ戻ると、一般向けトップが表示される
    clickTab('検索')
    expect(tabIsCurrent('検索')).toBe(true)
    expect(screen.getByText('まちを探す。集める。共有する。')).toBeTruthy()
    expect(screen.getByRole('region', { name: '目的から探す' })).toBeTruthy()
  }, IT_TIMEOUT)

  it('バリアフリー検索エラー → 「検索」タブへ自動切替される', async () => {
    overpassStatus = 503
    overpassElements = BF_ELEMENTS
    renderApp()

    // (#63) 初期表示は一般向けトップ。従来フォームへ切替してから目的チップを選択
    openMapAreaTab()

    // 目的チップ「バリアフリー」でバリアフリー検索に
    fireEvent.click(screen.getByRole('button', { name: 'バリアフリー' }))
    fireEvent.click(getMapAreaSearchButton())

    // フォールバックチェーン（3エンドポイント）を順に試したあとエラーになる
    await waitFor(() => {
      expect(screen.getByText(/サーバーエラー/)).toBeTruthy()
    }, { timeout: 12000 })
    expect(overpassCalls.length).toBeGreaterThanOrEqual(2)

    // エラー時は「検索」タブへ自動切替される
    expect(tabIsCurrent('検索')).toBe(true)
    expect(tabIsCurrent('検索結果')).toBe(false)
  }, IT_TIMEOUT)
})

describe('#63 一般向けトップ（QuickTop）: 初期表示とタイル検索', () => {
  it('初期表示は一般向けトップ: intro・場所指定・目的タイルが表示され、従来フォーム要素は出ない', () => {
    renderApp()

    // introと場所指定
    expect(screen.getByText('まちを探す。集める。共有する。')).toBeTruthy()
    expect(screen.getByRole('region', { name: 'どこで探すか' })).toBeTruthy()

    // 目的（種別）タイル12種（バリアフリー含む）が揃って表示される
    for (const label of ['食べる', '買う', '観光・名所', '寺社・教会', '公園・遊び', '泊まる', '移動・交通', '医療・福祉', '教育・仕事', '公共・暮らし', '防災・緊急', 'バリアフリー']) {
      expect(screen.getByRole('button', { name: label })).toBeTruthy()
    }

    // 「くわしく探す」導線は撤去済み（トップ画面は目的タイル＋検索ボタンのみ）
    expect(screen.queryByRole('button', { name: /くわしく探す/ })).toBeNull()

    // タイル下の「指定した場所と種別で検索」ボタン（施設検索の実行入口）が表示される
    expect(getTopSearchButton()).toBeTruthy()
    // 場所入力欄の右にあった旧「検索する」ボタン（ジオコード入口）は
    expect(within(screen.getByRole('region', { name: 'どこで探すか' })).queryByRole('button', { name: '検索する' })).toBeNull()

    // 従来フォーム固有の要素はトップでは表示されない
    expect(screen.queryByRole('button', { name: 'この表示範囲で検索' })).toBeNull()
    expect(screen.queryByRole('tab', { name: '自治体から探す' })).toBeNull()
    expect(screen.queryByPlaceholderText('例: 珈琲、ラーメン')).toBeNull()

    // (#63) トップ画面には地図を描画しない: 地図ブロックはマウントされたまま
    // hidden で非表示（フォーム表示・地図モードでのみ表示される）
    const mapBlock = within(searchTab()).queryByTestId('map-block')
    expect(mapBlock).toBeTruthy()
    expect(mapBlock.hasAttribute('hidden')).toBe(true)
  }, IT_TIMEOUT)

  it('高槻駅のカフェは食べる検索の後に喫茶店だけへ絞り込む', async () => {
    mediaMatches = false
    overpassElements = [
      { type: 'node', id: 8801, lat: 34.85162, lon: 135.61767, tags: { name: '喫茶テスト', amenity: 'cafe' } },
      { type: 'node', id: 8802, lat: 34.85163, lon: 135.61768, tags: { name: '食堂テスト', amenity: 'restaurant' } },
    ]
    renderApp()
    await act(async () => { await loadStationFile(); await loadMunicipalities() })
    fireEvent.click(within(screen.getByRole('region', { name: '検索サンプル' })).getByRole('button', { name: /高槻駅のカフェ/ }))
    await screen.findByText('食堂テスト')
    expect(screen.getByText('喫茶テスト')).toBeTruthy()
    expect(screen.getByText('種別を「喫茶店」に絞り込みます')).toBeTruthy()
    await waitFor(() => expect(screen.queryByText('食堂テスト')).toBeNull(), { timeout: 5000 })
    expect(screen.getByText('喫茶テスト')).toBeTruthy()
  }, IT_TIMEOUT)

  it.each([
    [true, {
      title: /車いす対応トイレ/,
      categoryTag: 'amenity=toilets',
      wheelchairOnly: false,
      place: '上野公園周辺',
      initialWheelchair: 'gte_partial',
      purposeTile: '公共・暮らし',
      // 地名検索（Nominatim）で解決する上野公園の候補（公園の boundingbox を持つ）
      candidate: { name: '上野公園', lat: 35.7140191, lon: 139.7739291, boundingbox: { south: 35.7094463, north: 35.7211723, west: 139.7678948, east: 139.7786394 } },
      setup: () => { nominatimRows = [UENO_ROW] },
    }],
    [false, {
      title: /高槻駅のカフェ/,
      categoryTag: 'amenity=cafe',
      wheelchairOnly: false,
      place: '高槻駅',
      initialWheelchair: null,
      purposeTile: '食べる',
      // 駅サジェスト（stations.json）で解決する高槻駅の候補（点のみ、boundingbox なし）
      candidate: { name: '高槻', lat: 34.85162, lon: 135.61767 },
      setup: () => {},
    }],
    [false, {
      title: /京都・東山の寺院・神社/,
      categoryTag: 'amenity=place_of_worship',
      wheelchairOnly: false,
      place: '京都・東山',
      initialWheelchair: null,
      purposeTile: '寺社・教会',
      // 自治体候補（municipalities.json）で解決する東山区の候補（自治体の boundingbox を持つ）
      candidate: municipalityToCandidate({ code: '261050', prefCode: '26', prefecture: '京都府', name: '東山区', adminLevel: 8, bbox: { south: 34.97128, west: 135.76464, north: 35.01085, east: 135.79086 } }),
      setup: () => {},
    }],
  ])('検索サンプルの場所を設定し、結果に案内を表示する（スマホ=%s）', async (mobile, { title, categoryTag, wheelchairOnly, place, initialWheelchair, purposeTile, candidate, setup }) => {
    mediaMatches = mobile
    const [tagKey, tagValue] = categoryTag.split('=')
    // (#xx) 検索範囲は確定した候補から導出する（テンプレート由来の範囲は使わない）。
    // 自治体候補（東山区）は boundingbox をそのまま使う従来動作。自治体以外の
    // 候補（上野公園・高槻駅）は around 半径1.0km（ユーザー依頼 2026-12-16）
    const isMuni = candidate.kind === '自治体'
    const area = isMuni ? searchAreaFromGeocode(candidate) : aroundSearchArea({ lat: candidate.lat, lon: candidate.lon })
    const bboxStr = isMuni
      ? [area.south, area.west, area.north, area.east].map(n => n.toFixed(6)).join(',')
      : `around:1000,${candidate.lat.toFixed(6)},${candidate.lon.toFixed(6)}`
    // モックの要素を bbox の中心に置く（結果は検索範囲でクライアント側フィルタされる）
    overpassElements = [{
      type: 'node', id: 5001, lat: (area.south + area.north) / 2, lon: (area.west + area.east) / 2,
      tags: { name: 'テスト施設', [tagKey]: tagValue, wheelchair: 'yes' },
    }]
    setup()
    renderApp()
    // (#xx) サンプルの解決は候補データ（駅・自治体）に依存するため読み込み完了を待つ
    // （モジュールキャッシュをテスト側でも await してコンポーネントの状態更新を確定）
    await act(async () => {
      await loadStationFile()
      await loadMunicipalities()
    })
    const templates = screen.getByRole('region', { name: '検索サンプル' })
    expect(overpassCalls).toHaveLength(0)
    fireEvent.click(within(templates).getByRole('button', { name: title }))

    // 結果が少ない地点検索は半径1km、2km、5kmの順に行う。自治体の検索は1回。
    await waitFor(() => expect(overpassCalls).toHaveLength(isMuni ? 1 : 3), { timeout: 8000 })
    expect(overpassCalls[0]).toContain(bboxStr)
    if (!isMuni) {
      expect(overpassCalls[1]).toContain(`around:2000,${candidate.lat.toFixed(6)},${candidate.lon.toFixed(6)}`)
      expect(overpassCalls[2]).toContain(`around:5000,${candidate.lat.toFixed(6)},${candidate.lon.toFixed(6)}`)
    }
    expect(overpassCalls[0]).toContain(categoryTag)
    expect(overpassCalls[0].includes('[wheelchair=yes]')).toBe(wheelchairOnly)
    if (place === '高槻駅') expect(overpassCalls[0]).toContain('amenity=restaurant')
    else expect(overpassCalls[0]).not.toContain('amenity=restaurant')
    await waitFor(() => {
      if (mobile) expect(tabIsCurrent('検索結果')).toBe(true)
      else expect(screen.getByTestId('pc-right-list').hidden).toBe(false)
    })

    // (#xx) 結果フィルタの車椅子: wheelchair-toilets サンプルのみ初期値でチェック済み
    // (折りたたみフィルタバー) 車椅子チェックは折りたたみパネル内なので先に開く
    if (screen.getByRole('button', { name: '条件（絞り込み）' }).getAttribute('aria-expanded') !== 'true') fireEvent.click(screen.getByRole('button', { name: '条件（絞り込み）' }))
    const wheelchairCheckbox = screen.getByRole('checkbox', { name: '車椅子' })
    expect(wheelchairCheckbox.checked).toBe(Boolean(initialWheelchair))

    const guide = screen.getByRole('complementary', { name: '検索サンプルの案内' })
    expect(within(guide).getByText(place)).toBeTruthy()
    expect(within(guide).getByText(/スクラップブックに保存/)).toBeTruthy()
    fireEvent.click(within(guide).getByRole('button', { name: '検索サンプルの案内を閉じる' }))
    expect(screen.queryByRole('complementary', { name: '検索サンプルの案内' })).toBeNull()

    if (mobile) fireEvent.click(navButtons().getByRole('button', { name: '検索' }))
    // (#xx) サンプルの種別が属する目的タイルが選択状態で表示される（手動選択と同一の見た目）。
    // モバイルは上記で「検索」タブへ戻り、PC は検索タブが常に可視のため、ここでの確認で両方に対応
    const tilesRegion = screen.getByRole('region', { name: '目的から探す' })
    const purposeTileButton = within(tilesRegion).getByRole('button', { name: purposeTile })
    expect(purposeTileButton.getAttribute('aria-pressed')).toBe('true')
    // (#xx) 「適用中の条件」・「選択を解除」は表示されない
    expect(screen.queryByText(/適用中の条件/)).toBeNull()
    expect(screen.queryByText('選択を解除')).toBeNull()
    expect(screen.getByRole('textbox', { name: 'どこあたりの場所？' }).value).toBe(place)
    // 地点検索では少数の結果に対して5kmまで拡張する
    expect(overpassCalls).toHaveLength(isMuni ? 1 : 3)
  }, IT_TIMEOUT)

  it('目的タイル（食べる）を選択して「検索する」を押す: 初期ソースが自治体でも検索エリアで検索される（no_bboxにならない）', async () => {
    overpassElements = OVERPASS_ELEMENTS_UMEDA
    renderApp()
    // (#63) タイル検索には検索エリアの設定が必要: ジオコードで「梅田」を設定する
    await setAreaByGeocode()

    // 回帰テスト: 初期ソースがmunicipalityのとき、旧実装は mapBounds 読み取りの条件が
    // `state.searchSource === 'map'` だったため、dispatch で地図モードへ切替した直後の
    // ハンドラ内で切り替え前の古い state を見て mapBounds が null になり、
    // buildSearchCriteria が no_bbox で失敗していた（バナーは「接続エラー」と表示）。
    // 修正後は切り替え前のソースに関係なく更新後の状態からスナップショットを
    // 構築するため、トップのまま検索が実行される。
    // タイルタップは選択だけ（タップで検索しない）。検索は「検索する」で実行される
    fireEvent.click(screen.getByRole('button', { name: '食べる' }))
    fireEvent.click(getTopSearchButton())

    // Overpassクエリがジオコード結果の範囲（梅田・自治体以外の地物 → around 半径1.0km）
    // で送出される（地名検索中の全国名前検索は除外して集計）
    await waitFor(() => expect(facilityOverpassCalls()).toHaveLength(3), { timeout: 8000 })
    expect(facilityOverpassCalls()[0]).toContain('around:1000,34.700000,135.500000')
    // 「食べる」目的グループのunionがクエリに含まれる
    expect(facilityOverpassCalls()[0]).toContain('amenity=cafe')
    expect(facilityOverpassCalls()[0]).toContain('amenity=restaurant')

    // 成功で一覧タブへ自動切替され、検証エラーのバナーは出ない
    await waitFor(() => expect(tabIsCurrent('検索結果')).toBe(true), { timeout: 8000 })
    expect(screen.getByText('3件見つかりました')).toBeTruthy()
    expect(screen.queryByText(/検索範囲が設定されていません/)).toBeNull()
  }, IT_TIMEOUT)

  it('検索エリアが大きすぎる場合: 国サイズのジオコード結果は地名検索段階で遮断され、検証エラーが表示される（「接続エラー」ラベルなし）', async () => {
    renderApp()

    // ジオコード結果のboundingboxが巨大（約230万km²、MAX_SEARCH_AREA_KM2 =
    // 1,000 km² のしきい値超）になるようfetchモックを上書きする
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, options = {}) => {
      const u = String(url)
      if (u.includes('nominatim')) {
        nominatimCalls++
        return {
          ok: true,
          status: 200,
          headers: new Map(),
          json: async () => [
            { lat: '38.0', lon: '137.5', display_name: '日本', name: '日本', class: 'place', type: 'country', boundingbox: ['31', '45', '129', '146'] },
          ],
        }
      }
      if (u.includes('interpreter') || u.includes('sakura') || u.includes('overpass')) {
        const body = options.body || ''
        const q = new URLSearchParams(body).get('data') || body
        overpassCalls.push(q)
        // 全国名前検索は空を返す（このテストは「広すぎる」ガード単体の検証のため）
        if (q.includes('nwr["name"~')) {
          return {
            ok: true,
            status: 200,
            headers: new Map(),
            json: async () => ({ version: 0.6, generator: 'Overpass API', osm3s: {}, elements: [] }),
          }
        }
        return {
          ok: true,
          status: 200,
          headers: new Map(),
          json: async () => ({ version: 0.6, generator: 'Overpass API', osm3s: {}, elements: overpassElements }),
        }
      }
      return { ok: false, status: 404, headers: new Map(), json: async () => ({}) }
    })

    // 地名を入力して「場所検索」を押す。旧仕様では巨大bboxが検索エリアに設定
    // され、後段のcriteria検証（checkBboxSize）で弾かれたが、新仕様では
    // BBOX面積ベースの「広すぎる」ガード（isSearchAreaTooLarge: 1,000 km²以上）が
    // 地名検索段階で遮断し、検索エリアは設定されない。
    // 検索語は「日本」にしている: Nominatim 候補の name（「日本」）が検索語を
    // 含む。名前検索補完（geocode-fb）は常に実行されるが、このテストでは空を
    // 返すため、Nominatim の巨大 bbox による「広すぎる」ガード単体の検証になる
    fireEvent.change(getPlaceInput(), { target: { value: '日本' } })
    fireEvent.keyDown(getPlaceInput(), { key: 'Enter' })

    // 検証エラー（統一エラー文）が表示され、検索エリアは設定されない
    await waitFor(() => {
      expect(screen.getByText(/『日本』の範囲が広すぎるため検索できません/)).toBeTruthy()
    }, { timeout: 8000 })
    // 入力欄は入力文字のまま（緑にならない）
    expect(getPlaceInput().value).toBe('日本')
    expect(getPlaceInput().className).not.toContain('border-green-500')

    // 施設検索の Overpass クエリは送出されない（地名検索中の全国名前検索は送出される）
    expect(facilityOverpassCalls()).toHaveLength(0)

    // 検証エラーは通信エラーではない: 「接続エラー」ラベルが付かない
    expect(screen.queryByText(/接続エラー/)).toBeNull()

    // 一覧タブへ自動切替されず、「検索」タブのまま
    expect(tabIsCurrent('検索')).toBe(true)
    expect(tabIsCurrent('検索結果')).toBe(false)
  }, IT_TIMEOUT)

  it('目的タイル（食べる）: 目的グループの施設種類unionで検索が実行され、成功で一覧タブへ切替', async () => {
    overpassElements = OVERPASS_ELEMENTS_UMEDA
    renderApp()
    // (#63) タイル選択前に検索エリアを設定（ジオコード）する
    await setAreaByGeocode()

    // タイルを選択して「検索する」で検索を実行
    fireEvent.click(screen.getByRole('button', { name: '食べる' }))
    fireEvent.click(getTopSearchButton())

    await waitFor(() => expect(facilityOverpassCalls()).toHaveLength(3), { timeout: 8000 })
    // 「食べる」目的グループ: 飲食系カテゴリのunionがクエリに反映される
    expect(facilityOverpassCalls()[0]).toContain('amenity=cafe')
    expect(facilityOverpassCalls()[0]).toContain('amenity=restaurant')
    expect(facilityOverpassCalls()[0]).toContain('fast_food|bar')
    // 検索範囲はジオコード結果の中心（梅田・around 半径1.0km）
    expect(facilityOverpassCalls()[0]).toContain('around:1000,34.700000,135.500000')

    // 成功で一覧タブへ自動切替され、目的で絞り込まれる（書店=「買う」グループ外は除外）
    await waitFor(() => expect(tabIsCurrent('検索結果')).toBe(true), { timeout: 8000 })
    expect(screen.getByText('3件見つかりました')).toBeTruthy()
    expect(screen.getByText(/3件中、\s*2\s*件を表示/)).toBeTruthy()
    expect(screen.getByRole('heading', { name: /テスト珈琲店/ })).toBeTruthy()
    expect(screen.getByRole('heading', { name: /ラーメン屋テスト/ })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: /テスト書店/ })).toBeNull()
  }, IT_TIMEOUT)

  it('複合タイル（医療・福祉）: 病院＋薬局のunionクエリが送出され、両カテゴリのみ表示される', async () => {
    renderApp()
    overpassElements = MEDICAL_ELEMENTS_UMEDA
    // (#63) タイル選択前に検索エリアを設定（ジオコード）する
    await setAreaByGeocode()

    // タイルを選択して「検索する」で検索を実行
    fireEvent.click(screen.getByRole('button', { name: '医療・福祉' }))
    fireEvent.click(getTopSearchButton())

    await waitFor(() => expect(facilityOverpassCalls()).toHaveLength(1), { timeout: 8000 })
    // 「医療・福祉」= 病院・クリニック＋薬局・ドラッグストア カテゴリのunion
    expect(facilityOverpassCalls()[0]).toContain('amenity=pharmacy')
    expect(facilityOverpassCalls()[0]).toContain('shop=drugstore')
    expect(facilityOverpassCalls()[0]).toContain('hospital|clinic')

    // 成功で一覧タブへ自動切替され、目的の絞り込みで病院＋薬局のみが残る
    await waitFor(() => expect(tabIsCurrent('検索結果')).toBe(true), { timeout: 8000 })
    expect(screen.getByText('3件見つかりました')).toBeTruthy()
    expect(screen.getByText(/3件中、\s*2\s*件を表示/)).toBeTruthy()
    expect(screen.getByRole('heading', { name: /テスト病院/ })).toBeTruthy()
    expect(screen.getByRole('heading', { name: /テスト薬局/ })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: /テスト書店/ })).toBeNull()
  }, IT_TIMEOUT)

  it('バリアフリータイル: バリアフリー専用クエリ（footway等）が送出され、成功で一覧タブへ切替', async () => {
    renderApp()
    // バリアフリー結果はクライアント側で検索bboxによりフィルタされるため、
    // 「梅田」ジオコードエリア内の要素を使う
    overpassElements = BF_ELEMENTS_UMEDA
    // (#63) タイル選択前に検索エリアを設定（ジオコード）する
    await setAreaByGeocode()

    // タイルを選択して「検索する」で検索を実行
    fireEvent.click(screen.getByRole('button', { name: 'バリアフリー' }))
    fireEvent.click(getTopSearchButton())

    await waitFor(() => expect(facilityOverpassCalls()).toHaveLength(1), { timeout: 8000 })
    // バリアフリー専用クエリ（POIタグ指定ではなく歩道・縁石など）
    expect(facilityOverpassCalls()[0]).toContain('footway')

    await waitFor(() => {
      expect(screen.getByText('2件見つかりました')).toBeTruthy()
    }, { timeout: 8000 })
    expect(tabIsCurrent('検索結果')).toBe(true)
    expect(screen.getByText('中央通り歩道')).toBeTruthy()
    // 名称が無い縁石: タイトルは「名称無し」、バッジが「縁石」（カード内で1件）
    const kerbCard = document.getElementById('barrier-free-card-node/3006')
    expect(within(kerbCard).getAllByText('縁石')).toHaveLength(1)
    expect(within(kerbCard).queryByText('縁石（未記録）')).toBeNull()
  }, IT_TIMEOUT)

  it('目的タイル（公共・暮らし）: グループ内カテゴリのunionで検索が実行される', async () => {
    renderApp()
    // (#63) タイル選択前に検索エリアを設定（ジオコード）する
    await setAreaByGeocode()

    // タイルを選択して「検索する」で検索を実行
    fireEvent.click(screen.getByRole('button', { name: '公共・暮らし' }))
    fireEvent.click(getTopSearchButton())

    await waitFor(() => expect(facilityOverpassCalls()).toHaveLength(3), { timeout: 8000 })
    // 目的タイル: グループ内カテゴリ（トイレ・公衆電話・水飲み場・AED・郵便ポスト・役所・公共機関）のunionで検索
    expect(facilityOverpassCalls()[0]).toContain('amenity=toilets')
    expect(facilityOverpassCalls()[0]).toContain('amenity=telephone')
    expect(facilityOverpassCalls()[0]).toContain('amenity=drinking_water')
    expect(facilityOverpassCalls()[0]).toContain('emergency=defibrillator')
    expect(facilityOverpassCalls()[0]).toContain('amenity=post_box')
    expect(facilityOverpassCalls()[0]).toContain('amenity~"^(townhall|post_office|police|fire_station|recycling|shelter|courthouse|public_building)$"')
    expect(facilityOverpassCalls()[0]).toContain('around:1000,34.700000,135.500000')
  }, IT_TIMEOUT)

})

describe('(place) 検索エリア未設定ガード（state.bbox）: 「指定した場所と種別で検索」の制御', () => {
  it('開いた直後（検索エリア未設定）でタイル選択+「指定した場所と種別で検索」: 検索は実行されず（Overpass問い合わせなし）検証メッセージが表示される', async () => {
    renderApp()

    // 検索エリアの設定（地名検索・自治体選択）を何もしないまま
    // タイルを選択して「指定した場所と種別で検索」を押す
    // （旧の「検索する」は地名入力で即ジオコード+検索していたが、今はジオコードを
    // 行わないため、エリア未設定なら未設定ガードの案内が出る）
    fireEvent.click(screen.getByRole('button', { name: '食べる' }))
    fireEvent.click(getTopSearchButton())

    // 検証メッセージ（StatusBanner）が表示される（地図移動に言及しない文言）
    await waitFor(() => {
      expect(within(searchTab()).getByText(/場所がまだ設定されていません/)).toBeTruthy()
    }, { timeout: 8000 })

    // 検索は実行されない: Overpassクエリは送出されない
    expect(overpassCalls).toHaveLength(0)

    // 一覧タブへ自動切替されず、「検索」タブのまま
    expect(tabIsCurrent('検索')).toBe(true)
    expect(tabIsCurrent('検索結果')).toBe(false)

    // 検証エラーであり通信エラーではない: 「接続エラー」ラベルが付かない
    expect(screen.queryByText(/接続エラー/)).toBeNull()

    // ガイダンス文言（地名の「場所検索」または自治体選択の案内）も表示される
    expect(within(searchTab()).getByText(/「都道府県で探す」で自治体を選択してください/)).toBeTruthy()

    // (改行) 案内メッセージは文の区切りで改行され、3行で表示される。
    // 表示側は whitespace-pre-line により改行を保持する（文の途中で折り返さない）
    const banner = within(searchTab()).getByText(/場所がまだ設定されていません/)
    const lines = banner.textContent.split('\n')
    expect(lines).toHaveLength(3)
    expect(lines[0]).toBe('⚠️ 場所がまだ設定されていません。')
    expect(lines[1]).toBe('地名・駅名を入力して候補を選ぶか「さらに検索」を押すか、')
    expect(lines[2]).toBe('「都道府県で探す」で自治体を選択してください。')
    expect(banner.className).toContain('whitespace-pre-line')
  }, IT_TIMEOUT)

  it('自治体選択（トップの「都道府県で探す」）の後、タイルでその自治体の範囲で検索が実行される', async () => {
    overpassElements = OVERPASS_ELEMENTS_UMEDA
    renderApp()

    // トップの「場所の指定」セクションで市区町村を選択する。
    // (#161) 「都道府県で探す」タブに切替して中身を表示する
    const section = screen.getByRole('region', { name: '場所の指定' })
    fireEvent.click(screen.getByRole('tab', { name: '都道府県で探す' }))

    // 都道府県選択（sr-only select。MobileSearchTabMunicipality.test.jsx と同一パターン）
    const prefSelect = await waitFor(() => {
      const sel = within(section).getByLabelText('どの県で探す？')
      expect(sel).toBeTruthy()
      return sel
    }, { timeout: 3000 })
    const prefOpt = [...prefSelect.querySelectorAll('option')].find((o) => o.textContent === '大阪府')
    expect(prefOpt).toBeTruthy()
    fireEvent.change(prefSelect, { target: { value: prefOpt.value } })

    // 市区町村入力→候補クリック
    const munInput = await waitFor(() => {
      const i = within(section).getByLabelText('どの市区町村で探す？')
      expect(i).toBeTruthy()
      return i
    }, { timeout: 3000 })
    fireEvent.change(munInput, { target: { value: '東大阪市' } })
    const munOpt = await waitFor(() => {
      const lb = within(section).getByRole('listbox')
      const opt = within(lb).getByRole('option', { name: '東大阪市（区）' })
      return opt
    }, { timeout: 3000 })
    fireEvent.click(munOpt)

    // 目的タイルを選択し「検索する」を押す（入力が空なので自治体の検索エリアが
    // そのまま使われる。セクション内の目的チップと同名のボタンがあるため
    // 「目的から探す」リージョン内に絞る）
    fireEvent.click(
      within(screen.getByRole('region', { name: '目的から探す' })).getByRole('button', { name: '食べる' })
    )
    fireEvent.click(getTopSearchButton())

    // 検索が実行され、東大阪市（自治体のbbox）の範囲でクエリが送出される
    await waitFor(() => expect(overpassCalls).toHaveLength(1), { timeout: 8000 })
    expect(overpassCalls[0]).toContain('amenity=cafe')
    expect(overpassCalls[0]).toContain('amenity=restaurant')
    expect(overpassCalls[0]).toContain('34.560000,135.340000,34.720000,135.520000')

    // 検証メッセージは表示されず、成功で一覧タブへ自動切替
    expect(screen.queryByText(/場所がまだ設定されていません/)).toBeNull()
    await waitFor(() => expect(tabIsCurrent('検索結果')).toBe(true), { timeout: 8000 })
    expect(screen.getByText('3件見つかりました')).toBeTruthy()
  }, IT_TIMEOUT)

  it('地名入力で「場所検索」（geocode）の後、タイル選択+「指定した場所と種別で検索」でその範囲で検索が実行される', async () => {
    overpassElements = OVERPASS_ELEMENTS_UMEDA
    renderApp()

    // 地名を入力してEnter を押す（fetchモックがNominatim結果を返す → 検索エリア設定）
    fireEvent.change(getPlaceInput(), { target: { value: '梅田' } })
    fireEvent.keyDown(getPlaceInput(), { key: 'Enter' })
    await chooseUmedaArea()

    // 検索エリアが設定される（緑＋入力欄に候補の表示名が入る）
    await waitFor(() => {
      expect(getPlaceInput().className).toContain('border-green-500')
    }, { timeout: 8000 })

    // タイルを選択してから「指定した場所と種別で検索」を押す
    fireEvent.click(screen.getByRole('button', { name: '食べる' }))
    fireEvent.click(getTopSearchButton())

    // ガードを通過して検索が実行される
    //（地名検索中の全国名前検索は除外して集計）
    await waitFor(() => expect(facilityOverpassCalls()).toHaveLength(3), { timeout: 8000 })
    // 「食べる」目的グループのunion＋ジオコード結果の中心（梅田・around 半径1.0km）
    expect(facilityOverpassCalls()[0]).toContain('amenity=cafe')
    expect(facilityOverpassCalls()[0]).toContain('amenity=restaurant')
    expect(facilityOverpassCalls()[0]).toContain('around:1000,34.700000,135.500000')

    // 検証メッセージは表示されず、成功で一覧タブへ自動切替
    expect(screen.queryByText(/場所がまだ設定されていません/)).toBeNull()
    await waitFor(() => expect(tabIsCurrent('検索結果')).toBe(true), { timeout: 8000 })
    expect(screen.getByText('3件見つかりました')).toBeTruthy()
    expect(screen.getByRole('heading', { name: '梅田の「食べる」検索結果' })).toBeTruthy()
    expect(screen.getByRole('button', { name: /^全3件/ })).toBeTruthy()
  }, IT_TIMEOUT)

  it('確定した地名を保存し、再表示時に空の入力欄へフォーカスすると履歴から選べる', async () => {
    renderApp()
    fireEvent.change(getPlaceInput(), { target: { value: '梅田' } })
    expect(localStorage.getItem(PLACE_HISTORY_KEY)).toBeNull()
    fireEvent.keyDown(getPlaceInput(), { key: 'Enter' })
    await chooseUmedaArea()
    await waitFor(() => expect(getPlaceInput().value).toBe(UEDA_ROW.display_name))
    expect(nominatimCalls).toBe(1)
    // 履歴は bbox を保存しない新形式（名前＋座標＋自治体フラグ）
    expect(JSON.parse(localStorage.getItem(PLACE_HISTORY_KEY))[0]).toMatchObject({
      query: '梅田', displayName: UEDA_ROW.display_name, municipality: false
    })
    expect(JSON.parse(localStorage.getItem(PLACE_HISTORY_KEY))[0].center).toBeDefined()

    cleanup()
    renderApp()
    const input = getPlaceInput()
    expect(input.value).toBe('')
    expect(screen.queryByText('最近使った地名')).toBeNull()
    fireEvent.focus(input)
    const history = screen.getByRole('listbox', { name: '地名の候補' })
    expect(within(searchTab()).getByText('最近使った地名')).toBeTruthy()
    const dropdown = history.closest('.absolute')
    expect(dropdown.parentElement.contains(input)).toBe(true)
    fireEvent.blur(input, { relatedTarget: getTopSearchButton() })
    expect(screen.queryByText('最近使った地名')).toBeNull()
    fireEvent.focus(input)
    const entry = screen.getByRole('option', { name: /梅田.*大阪府大阪市北区梅田1丁目/ })
    fireEvent.blur(input, { relatedTarget: entry })
    fireEvent.click(entry)
    expect(input.value).toBe(UEDA_ROW.display_name)
    expect(nominatimCalls).toBe(1)
    expect(screen.queryByText('最近使った地名')).toBeNull()
    expect(JSON.parse(localStorage.getItem(PLACE_HISTORY_KEY))).toHaveLength(1)
  }, IT_TIMEOUT)

  it('最近使った地名の履歴は各行の×ボタンでその行だけ削除され localStorage にも反映される（×でも地名選択は発火しない）', async () => {
    // 履歴を2件シードしてから描画（行の選択はせず削除だけ検証する）
    const A = { query: '梅田', displayName: '梅田駅', center: { lat: 34.7, lon: 135.5 }, municipality: false }
    const B = { query: '高槻市', displayName: '高槻市', center: { lat: 34.85, lon: 135.62 }, municipality: true }
    localStorage.setItem(PLACE_HISTORY_KEY, JSON.stringify([A, B]))
    renderApp()
    fireEvent.focus(getPlaceInput())
    expect(screen.getByText('最近使った地名')).toBeTruthy()
    // 各行に×ボタンがある（aria-label は表示ラベル＋「を履歴から削除」）
    const removeA = screen.getByRole('button', { name: '梅田駅を履歴から削除' })
    const removeB = screen.getByRole('button', { name: '高槻市を履歴から削除' })
    // ×を押しても地名選択は発火しない（入力欄に候補の表示名が入らない・ジオコードしない）
    fireEvent.click(removeA)
    expect(getPlaceInput().value).toBe('')
    expect(nominatimCalls).toBe(0)
    // A行だけが削除され、B行は残る
    expect(screen.queryByRole('option', { name: /梅田駅/ })).toBeNull()
    expect(screen.getByRole('option', { name: /高槻市/ })).toBeTruthy()
    // 削除は保存先（localStorage）にも反映される
    expect(JSON.parse(localStorage.getItem(PLACE_HISTORY_KEY))).toEqual([B])
    // 最後の1件も削除すると履歴0件でリスト自体が消える
    fireEvent.focus(getPlaceInput())
    fireEvent.click(screen.getByRole('button', { name: '高槻市を履歴から削除' }))
    expect(screen.queryByText('最近使った地名')).toBeNull()
    expect(JSON.parse(localStorage.getItem(PLACE_HISTORY_KEY))).toEqual([])
  }, IT_TIMEOUT)

  it('駅候補はテキストボックスと履歴に事業者名を含む（阪急／阪神の区別が残る）', async () => {
    // operator 行付きの stations.json フィクスチャ（阪急／阪神の「梅田駅」）
    let geoCalls = 0
    globalThis.fetch.mockImplementation(async (url, options = {}) => {
      const u = String(url)
      if (u.includes('municipalities.json')) {
        return { ok: true, status: 200, headers: new Map(), json: async () => MUNI_DATA }
      }
      if (u.includes('stations.json')) {
        return { ok: true, status: 200, headers: new Map(), json: async () => [
          ['梅田駅', 34.7024, 135.4981, 0, '阪急電鉄'],
          ['梅田駅', 34.7003, 135.4955, 0, '阪神電気鉄道'],
          ['大阪駅', 34.706, 135.496, 0],
        ] }
      }
      if (u.includes('nominatim')) {
        geoCalls++
        return { ok: true, status: 200, headers: new Map(), json: async () => [] }
      }
      if (u.includes('interpreter') || u.includes('sakura') || u.includes('overpass')) {
        const body = (options.body) || ''
        overpassCalls.push(new URLSearchParams(body).get('data') || body)
        return { ok: true, status: 200, headers: new Map(), json: async () => ({ version: 0.6, generator: 'Overpass API', osm3s: {}, elements: [] }) }
      }
      return { ok: false, status: 404, headers: new Map(), json: async () => ({}) }
    })

    renderApp()
    const input = getPlaceInput()

    // 「梅田」入力 → サジェストの駅候補は事業者名付きで提示される
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: '梅田' } })
    const hankyu = await screen.findByRole('option', { name: '梅田駅（阪急電鉄・大阪府）' }, { timeout: 8000 })
    expect(screen.getByRole('option', { name: '梅田駅（阪神電気鉄道・大阪府）' })).toBeTruthy()

    // 阪急梅田を選択 → テキストボックスの表示に事業者名が含まれる
    fireEvent.click(hankyu)
    await waitFor(() => expect(input.value).toBe('梅田駅（阪急電鉄・大阪府）'), { timeout: 8000 })

    // 履歴の表示名にも事業者名が含まれる。保存形式は bbox 非保存の新形式
    // （座標＋自治体フラグ）。種別表示（kind）も保存される
    const saved = JSON.parse(localStorage.getItem(PLACE_HISTORY_KEY))
    expect(saved[0]).toMatchObject({
      query: '梅田', displayName: '梅田駅（阪急電鉄・大阪府）', municipality: false,
      center: { lat: 34.7024, lon: 135.4981 }, kind: '阪急電鉄'
    })

    // 事業者名付きテキストのまま「場所検索」を押しても検索を壊さない（設定済みで再geocodeしない）
    expect(geoCalls).toBe(0)
    fireEvent.keyDown(getPlaceInput(), { key: 'Enter' })
    await waitFor(() => expect(input.value).toBe('梅田駅（阪急電鉄・大阪府）'), { timeout: 3000 })
    expect(geoCalls).toBe(0)

    // 阪神梅田を選択 → 履歴で別エントリとして残る（同名でも事業者名で区別）
    fireEvent.change(input, { target: { value: '梅田' } })
    const hanshin = await screen.findByRole('option', { name: '梅田駅（阪神電気鉄道・大阪府）' }, { timeout: 8000 })
    fireEvent.click(hanshin)
    await waitFor(() => expect(input.value).toBe('梅田駅（阪神電気鉄道・大阪府）'), { timeout: 8000 })
    await waitFor(() => expect(JSON.parse(localStorage.getItem(PLACE_HISTORY_KEY))).toHaveLength(2), { timeout: 8000 })

    // 履歴表示: 事業者名で区別された2件が出る（「梅田（梅田駅…）」の二重付けなし）
    fireEvent.change(input, { target: { value: '' } })
    fireEvent.focus(input)
    await waitFor(() => expect(screen.getByRole('listbox', { name: '地名の候補' })).toBeTruthy(), { timeout: 8000 })
    expect(within(searchTab()).getByText('最近使った地名')).toBeTruthy()
    expect(screen.getByRole('option', { name: '梅田駅（阪急電鉄・大阪府）' })).toBeTruthy()
    expect(screen.getByRole('option', { name: '梅田駅（阪神電気鉄道・大阪府）' })).toBeTruthy()

    // 履歴から選んでも座標・範囲が維持される（保存済みbboxで再確認される）
    fireEvent.click(screen.getByRole('option', { name: '梅田駅（阪急電鉄・大阪府）' }))
    await waitFor(() => expect(input.value).toBe('梅田駅（阪急電鉄・大阪府）'), { timeout: 8000 })
    // 種別チップは廃止済み（design-fix-remove-labels）: 選択後も入力欄の近くには出ない
    expect(screen.queryByTestId('place-kind-chip')).toBeNull()
    expect(JSON.parse(localStorage.getItem(PLACE_HISTORY_KEY))).toHaveLength(2)
  }, IT_TIMEOUT)

  it('場所未設定エラー: 地名入力欄の下に表示し、スクロールするが履歴は入力欄のフォーカスで開く', async () => {
    localStorage.setItem(PLACE_HISTORY_KEY, JSON.stringify([{
      query: '大阪市',
      displayName: '大阪市',
      bbox: { south: 34.68, north: 34.70, west: 135.49, east: 135.51, source: 'geocode' },
    }]))
    renderApp()
    const scrollIntoView = vi.fn()
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { value: scrollIntoView, configurable: true })
    try {
      // 「都道府県で探す」タブへ切替（place タブから離れた状態でエラーを出して切替を検証）
      fireEvent.click(screen.getByRole('tab', { name: '都道府県で探す' }))
      // タイル選択+「検索する」 → 場所未設定エラー
      fireEvent.click(screen.getByRole('button', { name: '食べる' }))
      fireEvent.click(getTopSearchButton())

      // エラーが地名入力欄の直下に表示される（role="alert"）
      await waitFor(() => {
        expect(within(searchTab()).getByText(/場所がまだ設定されていません/)).toBeTruthy()
      }, { timeout: 8000 })
      expect(within(searchTab()).getByText(/場所がまだ設定されていません/).closest('[role="alert"]')).toBeTruthy()
      // 「地名・施設で探す」タブへ切替される
      expect(screen.getByRole('tab', { name: '地名・施設で探す' }).getAttribute('aria-selected')).toBe('true')
      // 地名入力欄へスクロール（smooth / center）
      expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' })
      // 入力欄に赤いリング＋背景色の強調が付けられる
      const input = getPlaceInput()
      expect(input.className).toContain('ring-2')
      expect(input.className).toContain('ring-red-500')
      expect(input.className).toContain('bg-red-50')
      expect(document.activeElement).not.toBe(input)
      expect(within(searchTab()).queryByText('最近使った地名')).toBeNull()
      fireEvent.focus(input)
      expect(within(searchTab()).getByText('最近使った地名')).toBeTruthy()

      // 2.5秒で自動的に元へ戻る（強調のみ消える。エラー表示は残る）
      await waitFor(() => expect(input.className).not.toContain('ring-2'), { timeout: 8000 })
      expect(input.className).not.toContain('bg-red-50')
      expect(within(searchTab()).getByText(/場所がまだ設定されていません/)).toBeTruthy()
    } finally {
      delete HTMLElement.prototype.scrollIntoView
    }
  }, IT_TIMEOUT)

  it('種別未選択エラー: 検索ボタンの直下に表示されるが、スクロール・強調はしない', async () => {
    renderApp()
    const scrollIntoView = vi.fn()
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { value: scrollIntoView, configurable: true })
    try {
      // 地名を入力して「場所検索」で検索エリアを設定（場所のみ確定、種別は未選択）
      await setAreaByGeocode()
      // タイルを選択せず「指定した場所と種別で検索」 → 種別未選択エラー
      fireEvent.click(getTopSearchButton())

      // エラーが地名入力欄の直下に表示される（role="alert"）
      await waitFor(() => {
        expect(within(searchTab()).getByText(/種別を選んでください/)).toBeTruthy()
      }, { timeout: 8000 })
      expect(within(searchTab()).getByText(/種別を選んでください/).closest('[role="alert"]')).toBeTruthy()
      // スロール・強調はしない
      expect(scrollIntoView).not.toHaveBeenCalled()
      const input = getPlaceInput()
      expect(input.className).not.toContain('ring-2')
      expect(input.className).not.toContain('bg-red-50')
    } finally {
      delete HTMLElement.prototype.scrollIntoView
    }
  }, IT_TIMEOUT)
})

// (修正) トップ検索の「検索中…」が戻らない不具合: ローカル state `searching`
// は true にして setSearching(false) する経路が無く、検索完了後もボタンが
// 「検索中…」のままで固まり再検索ができなかった。`searching` を廃止し
// state.status === 'loading' から導出するよう直したので、検索の実状態
// （loading → success/error/idle）とボタン表示が常に一致することを確認する。
describe('(top) 検索完了後にボタンが通常表示へ戻る（「検索中…」で固まらない）', () => {
  it('トップ検索が成功した後も「指定した場所と種別で検索」ボタンは通常表示に戻り、再検索できる', async () => {
    overpassElements = OVERPASS_ELEMENTS_UMEDA
    renderApp()
    await setAreaByGeocode()

    // タイルを選択して「指定した場所と種別で検索」を押す
    fireEvent.click(screen.getByRole('button', { name: '食べる' }))
    fireEvent.click(getTopSearchButton())

    // 成功で一覧タブへ自動切替
    await waitFor(() => expect(tabIsCurrent('検索結果')).toBe(true), { timeout: 8000 })
    expect(screen.getByText('3件見つかりました')).toBeTruthy()

    // 検索タブ（トップ画面）に戻るとボタンは通常表示に戻っている
    clickTab('検索')
    const btn = getTopSearchButton()
    expect(btn).toBeTruthy()
    expect(btn.textContent).toBe('指定した場所と種別で検索')
    expect(btn.disabled).toBe(false)

    // 続けて再検索できる（2件目の検索が完了し一覧タブへ自動切替される）。
    // 同一クエリはOverpassメモリキャッシュにヒットするため2件目の通信は発生しない
    // が、検索フロー自体（status: loading→success）は実行される
    fireEvent.click(btn)
    await waitFor(() => expect(tabIsCurrent('検索結果')).toBe(true), { timeout: 8000 })
    expect(screen.getByText('3件見つかりました')).toBeTruthy()
  }, IT_TIMEOUT)

  it('トップ検索が失敗した後もボタンは通常表示に戻り、再検索できる', async () => {
    overpassElements = OVERPASS_ELEMENTS_UMEDA
    overpassStatus = 500
    renderApp()
    await setAreaByGeocode()

    // タイルを選択して「指定した場所と種別で検索」を押す
    fireEvent.click(screen.getByRole('button', { name: '食べる' }))
    fireEvent.click(getTopSearchButton())

    // 失敗でサーバーエラーのバナーが表示される（検索タブにとどまる）
    await waitFor(() => {
      expect(screen.getByText(/サーバーエラー/)).toBeTruthy()
    }, { timeout: 8000 })

    // ボタンは通常表示に戻っている（「検索中…」で固まっていない）
    const btn = getTopSearchButton()
    expect(btn).toBeTruthy()
    expect(btn.disabled).toBe(false)

    // 再検索できる（サーバーが復旧すれば結果が取得できる）。
    // 1件目は失敗してキャッシュされていないため、2件目は実際に通信される
    overpassStatus = 200
    fireEvent.click(btn)
    await waitFor(() => expect(tabIsCurrent('検索結果')).toBe(true), { timeout: 8000 })
    expect(screen.getByText('3件見つかりました')).toBeTruthy()
  }, IT_TIMEOUT)
})

// 検索エリア設定成功時に場所入力欄を緑色表示。入力編集で緑と検索エリアを
// 解除（未設定ガードが再び働く）、見つからなかった場合は緑にならない。
// 都道府県で探すでの自治体選択は緑の対象外（既存の地名入力欄のみが対象）。
describe('(place) 場所入力欄の緑色表示（検索エリア設定成功の視覚フィードバック）', () => {
  it('場所検索（geocode）に成功すると、入力欄に候補の表示名が入る（設定した場所が分かる）', async () => {
    renderApp()
    await setAreaByGeocode()

    const input = getPlaceInput()
    // 入力欄には候補の表示名（displayName）が入る（何が設定されたか欄から分かる）
    expect(input.value).toBe('大阪府大阪市北区梅田1丁目')
    // 成功フィードバックの「設定しました」文言は表示されない
    expect(screen.queryByText(/検索エリアに.*を設定しました/)).toBeNull()
  }, IT_TIMEOUT)

  it('成功後に場所入力欄を編集すると: 緑が解除され検索エリアは未設定に戻り、「指定した場所と種別で検索」で未設定ガード（案内メッセージ）が出る', async () => {
    renderApp()
    await setAreaByGeocode()

    // 入力内容を編集（編集すると緑と検索エリアが解除される）
    fireEvent.change(getPlaceInput(), { target: { value: '奈良' } })

    const input = getPlaceInput()
    // 緑が解除される
    expect(input.className).not.toContain('border-green-500')
    expect(input.className).not.toContain('bg-green-50')
    // 入力欄には編集後の値が入る（候補の表示名は消える）
    expect(input.value).toBe('奈良')

    // 入力を空に戻す（= 入力が空で検索エリアも未設定）
    fireEvent.change(getPlaceInput(), { target: { value: '' } })

    // 検索エリアが未設定に戻った: タイル選択+「指定した場所と種別で検索」で未設定ガードが再び働く
    fireEvent.click(within(screen.getByRole('region', { name: '目的から探す' })).getByRole('button', { name: '食べる' }))
    fireEvent.click(getTopSearchButton())
    await waitFor(() => {
      expect(within(searchTab()).getByText(/場所がまだ設定されていません/)).toBeTruthy()
    }, { timeout: 8000 })
    // 検索（施設検索）は実行されない（地名検索中の全国名前検索は送出される）
    expect(facilityOverpassCalls()).toHaveLength(0)
    // 一覧タブへ切替されず、「検索」タブのまま
    expect(tabIsCurrent('検索')).toBe(true)
    expect(tabIsCurrent('検索結果')).toBe(false)
  }, IT_TIMEOUT)

  it('場所が見つからなかった場合（エラー表示時）: 場所入力欄は緑にならない', async () => {
    // Nominatimが空配列を返す（結果なし → 「場所が見つかりませんでした」）。
    // Nominatim 候補がゼロのため Overpass 名前検索補完（geocode-fb）が発動するが、
    // 実際の Overpass は「zzz見つからない」という名称の要素を持たないため、
    // 補完は空を返す（モックも同じく空を返す）
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, options = {}) => {
      const u = String(url)
      if (u.includes('nominatim')) {
        nominatimCalls++
        return { ok: true, status: 200, headers: new Map(), json: async () => [] }
      }
      if (u.includes('interpreter') || u.includes('sakura') || u.includes('overpass')) {
        const body = options.body || ''
        const q = new URLSearchParams(body).get('data') || body
        overpassCalls.push(q)
        if (q.includes('nwr["name"~')) {
          return {
            ok: true,
            status: 200,
            headers: new Map(),
            json: async () => ({ version: 0.6, generator: 'Overpass API', osm3s: {}, elements: [] }),
          }
        }
        return {
          ok: true,
          status: 200,
          headers: new Map(),
          json: async () => ({ version: 0.6, generator: 'Overpass API', osm3s: {}, elements: overpassElements }),
        }
      }
      return { ok: false, status: 404, headers: new Map(), json: async () => ({}) }
    })
    renderApp()

    // 場所が見つからない地名で「場所検索」
    fireEvent.change(getPlaceInput(), { target: { value: 'zzz見つからない' } })
    fireEvent.keyDown(getPlaceInput(), { key: 'Enter' })

    // エラーが表示される
    await waitFor(() => {
      expect(screen.getByText(/場所が見つかりませんでした/)).toBeTruthy()
    }, { timeout: 8000 })

    const input = getPlaceInput()
    // 緑にならない
    expect(input.className).not.toContain('border-green-500')
    expect(input.className).not.toContain('bg-green-50')
    // 入力欄は入力文字のまま
    expect(input.value).toBe('zzz見つからない')
    // 検索エリアも設定されていない: タイル選択+「指定した場所と種別で検索」で
    // 未設定ガードの案内が出る（ジオコードのエラーメッセージはそのまま残る）
    fireEvent.click(within(screen.getByRole('region', { name: '目的から探す' })).getByRole('button', { name: '食べる' }))
    fireEvent.click(getTopSearchButton())
    await waitFor(() => {
      expect(within(searchTab()).getByText(/場所がまだ設定されていません/)).toBeTruthy()
    }, { timeout: 8000 })
    // ジオコードのエラーメッセージもそのまま残る（両方表示）
    expect(screen.getByText(/場所が見つかりませんでした/)).toBeTruthy()
    // 施設検索クエリは送出されない（地名検索補完の名前検索 nwr["name"~ は
    // 補完経路なのでカウントしない。補完は空返りして「見つからない」に戻る）
    expect(overpassCalls.filter((q) => !q.includes('nwr["name"~'))).toHaveLength(0)
  }, IT_TIMEOUT)

})

// (place) 地名検索のローカル候補と Nominatim の統合
//  - 自治体名の完全一致（exactMatchMunicipalities）は Nominatim より先に解決する
//    （1件なら自動確定し、Nominatim は問い合わせない）
//  - 駅名の完全一致（matchStationCandidatesExact）は Nominatim・全国名前検索の
//    結果と統合して提示する（駅だけで打ち切らない。2026-12-07 変更）
//  - 候補を選ぶとサジェスト選択と同一の handleCandidateSelect で場所が確定する
describe('(place) 地名検索のローカル候補優先（駅名・自治体名を Nominatim より先に解決）', () => {
  // 駅ファイル・自治体データがコンポーネントの状態に反映されるのを待つ
  async function loadLocalData() {
    await act(async () => {
      await loadStationFile()
      await loadMunicipalities()
    })
  }

  it('富田駅をサジェストから選ぶと、所在地が入力欄に残る', async () => {
    renderApp()
    await loadLocalData()
    fireEvent.focus(getPlaceInput())
    fireEvent.change(getPlaceInput(), { target: { value: '富田' } })
    fireEvent.click(screen.getByRole('option', { name: '富田（駅・大阪府高槻市）' }))
    expect(getPlaceInput().value).toBe('富田（駅・大阪府高槻市）')
  }, IT_TIMEOUT)

  it('「高槻 カフェ」は候補を表示し、選ぶまで確定しない', async () => {
    renderApp()
    await loadLocalData()
    fireEvent.focus(getPlaceInput())
    fireEvent.change(getPlaceInput(), { target: { value: '高槻 カフェ' } })
    expect(screen.getAllByRole('option').length).toBeGreaterThan(0)
    expect(getPlaceInput().className).not.toContain('border-green-500')
    fireEvent.keyDown(getPlaceInput(), { key: 'Enter' })
    expect(getPlaceInput().value).toBe('高槻 カフェ')
    fireEvent.click(screen.getAllByRole('option')[0])
    expect(getPlaceInput().className).toContain('border-green-500')
    expect(facilityOverpassCalls()).toHaveLength(0)
  }, IT_TIMEOUT)

  it('駅名と施設の種別を入力すると、場所と目的だけを設定する', async () => {
    renderApp()
    await loadLocalData()
    fireEvent.focus(getPlaceInput())
    fireEvent.change(getPlaceInput(), { target: { value: '高槻駅 カフェ' } })
    expect(screen.getByRole('option', { name: /高槻/ })).toBeTruthy()
    fireEvent.keyDown(getPlaceInput(), { key: 'Enter' })
    expect(getPlaceInput().value).toBe('高槻駅 カフェ')
    fireEvent.click(screen.getByRole('option', { name: /高槻/ }))

    expect(getPlaceInput().value).toContain('高槻')
    expect(getPlaceInput().value).not.toContain('カフェ')
    expect(screen.getByRole('button', { name: '食べる' }).getAttribute('aria-pressed')).toBe('true')
    expect(tabIsCurrent('検索')).toBe(true)
    expect(facilityOverpassCalls()).toHaveLength(0)

    fireEvent.click(getTopSearchButton())
    await waitFor(() => expect(tabIsCurrent('検索結果')).toBe(true))
    expect(facilityOverpassCalls()[0]).toContain('amenity=cafe')
    expect(facilityOverpassCalls()[0]).toContain('amenity=restaurant')
    expect(facilityOverpassCalls()[0]).toContain('around:1000,34.851620,135.617670')
  }, IT_TIMEOUT)

  it('店名と駅名を分けて検索し、半径を広げても店名と中心を維持する', async () => {
    overpassElements = [
      { type: 'node', id: 11, lat: 34.85078, lon: 135.618, tags: { name: 'スターバックス駅前店', amenity: 'cafe' } },
      { type: 'node', id: 12, lat: 34.85, lon: 135.625, tags: { name: 'スターバックス東店', amenity: 'cafe' } },
      { type: 'node', id: 13, lat: 34.4, lon: 132.7, tags: { name: 'スターバックス広島店', amenity: 'cafe' } }
    ]
    renderApp()
    await loadLocalData()
    fireEvent.change(getPlaceInput(), { target: { value: 'スターバックス　高槻駅' } })
    fireEvent.keyDown(getPlaceInput(), { key: 'Enter' })
    fireEvent.click(screen.getByRole('option', { name: /高槻/ }))
    expect(getPlaceInput().className).toContain('border-green-500')
    expect(facilityOverpassCalls()).toHaveLength(0)
    expect(tabIsCurrent('検索')).toBe(true)
    fireEvent.click(getTopSearchButton())
    await screen.findByText('スターバックス駅前店')
    expect(screen.queryByText('スターバックス東店')).toBeNull()
    expect(nominatimCalls).toBe(0)
    expect(facilityOverpassCalls()[0]).toContain('around:500,34.85162,135.61767')
    fireEvent.click(screen.getByRole('button', { name: '1kmに広げる' }))
    await screen.findByText('スターバックス東店')
    expect(screen.queryByText('スターバックス広島店')).toBeNull()
    expect(facilityOverpassCalls().at(-1)).toContain('Starbucks')
  }, IT_TIMEOUT)

  it('駅名を含む入力で「場所検索」すると Nominatim も問い合わせ、駅候補だけなら自動確定する', async () => {
    // Nominatim・名前検索が何も返さないケース: 統合結果は駅候補だけになる
    nominatimRows = []
    renderApp()
    await loadLocalData()
    fireEvent.change(getPlaceInput(), { target: { value: 'JR高槻駅周辺' } })
    fireEvent.keyDown(getPlaceInput(), { key: 'Enter' })

    // 駅の完全一致は Nominatim・名前検索と統合される（打ち切らない）ため、
    // Nominatim は問い合わせる。他に候補が無ければ単一候補として自動確定
    await waitFor(() => {
      expect(getPlaceInput().className).toContain('border-green-500')
    }, { timeout: 8000 })
    expect(nominatimCalls).toBe(1)
    expect(getPlaceInput().value).toBe('高槻')
    expect(screen.queryByRole('listbox')).toBeNull()
  }, IT_TIMEOUT)

  it('駅名だけの入力では駅と同名の地物が候補に並び、駅候補を選ぶと検索エリアが設定される', async () => {
    // 「島本」で島本（駅）しか出なかった問題の再現: 駅の完全一致があっても
    // Nominatim の結果（高槻市）も候補に並ぶ（2026-12-07）
    nominatimRows = [TAKATSUKI_CITY_ROW]
    renderApp()
    await loadLocalData()
    fireEvent.change(getPlaceInput(), { target: { value: '高槻' } })
    fireEvent.keyDown(getPlaceInput(), { key: 'Enter' })
    await waitFor(() => {
      expect(screen.getByRole('option', { name: '高槻（駅）' })).toBeTruthy()
    }, { timeout: 8000 })
    expect(screen.getByRole('option', { name: /高槻市/ })).toBeTruthy()
    fireEvent.click(screen.getByRole('option', { name: '高槻（駅）' }))

    // エリア設定: 入力欄が緑＋候補の表示名（高槻）が入る。駅（点）は1.5km四方
    await waitFor(() => {
      expect(getPlaceInput().className).toContain('border-green-500')
    }, { timeout: 8000 })
    expect(getPlaceInput().value).toBe('高槻')
    // リストは閉じる
    expect(screen.queryByRole('listbox')).toBeNull()
  }, IT_TIMEOUT)

  it('ローカル候補が無い地名では従来どおり Nominatim のジオコード候補を提示する', async () => {
    nominatimRows = [KAGOSHI_UEMACHI_ROW, OSAKA_UEMACHI_ROW]
    renderApp()
    await loadLocalData()
    // 「上本町」は駅・自治体のどちらにも一致しない
    fireEvent.change(getPlaceInput(), { target: { value: '上本町' } })
    fireEvent.keyDown(getPlaceInput(), { key: 'Enter' })

    await waitFor(() => {
      expect(screen.getByText(/候補が複数あります/)).toBeTruthy()
    }, { timeout: 8000 })
    const lb = screen.getByRole('listbox')
    expect(within(lb).getByRole('option', { name: '上本町（鹿児島県鹿児島市）' })).toBeTruthy()
    expect(within(lb).getByRole('option', { name: '上本町（大阪府大阪市）' })).toBeTruthy()
    expect(nominatimCalls).toBe(1)
  }, IT_TIMEOUT)

  it('「上野公園」のような駅名と完全一致しない地名では Nominatim 経路が進む（駅候補は出ない）', async () => {
    nominatimRows = [UENO_ROW]
    renderApp()
    await loadLocalData()
    // 「上野公園」は駅（「上野」）と完全一致しないため Nominatim 経路に進む。
    // 部分一致（旧挙動）では「上野」に引っ掛かり、公園の候補に到達できなかった
    fireEvent.change(getPlaceInput(), { target: { value: '上野公園' } })
    fireEvent.keyDown(getPlaceInput(), { key: 'Enter' })

    // 公園候補（単一）が自動確定される（入力欄に候補の表示名が入る）
    await waitFor(() => {
      expect(getPlaceInput().className).toContain('border-green-500')
    }, { timeout: 8000 })
    // Nominatim への問い合わせが行われた（駅候補で終わらない）
    expect(nominatimCalls).toBe(1)
    // 候補リストに駅（「上野（駅）」）が出ていない
    expect(screen.queryByRole('option', { name: '上野（駅）' })).toBeNull()
    expect(getPlaceInput().value).toBe('上野公園, 文田, 東京都')
  }, IT_TIMEOUT)

  it('自治体名で「場所検索」すると完全一致の範囲が確定される（Nominatim は行かない）', async () => {
    renderApp()
    await loadLocalData()
    // 「東山区」は自治体の完全一致（fixture に東山区あり）
    fireEvent.change(getPlaceInput(), { target: { value: '東山区' } })
    fireEvent.keyDown(getPlaceInput(), { key: 'Enter' })

    // 完全一致が1つだけ → 自動確定（候補リストは出ない）。Nominatim は行かない
    await waitFor(() => {
      expect(getPlaceInput().className).toContain('border-green-500')
    }, { timeout: 8000 })
    expect(getPlaceInput().value).toBe('東山区')
    expect(nominatimCalls).toBe(0)
  }, IT_TIMEOUT)
})

// (place) 地名入力のサジェストと複数候補の提示
//  - 2文字以上の入力で約400msのデバウンス後に geocodeCandidates が走り、
//    入力欄の下に候補リスト（ラベルは「名称（都道府県市区町村）」）が表示される
//  - 候補タップ → 検索エリアが設定される（入力欄が緑＋成功フィードバック）。
//    施設検索はまだ実行されない（従来どおり「検索する」で実行）
//  - 「検索する」で候補が2件以上 → 「候補が複数あります。選んでください。」の
//    案内付きで候補リストを表示し、施設検索は実行されない
//  - 候補を選んでから「検索する」を再度押すと、その候補の範囲で検索される
//    （同じ地名の geocode が再実行されず、提示がループしない）
describe('(place) 地名入力のローカルサジェスト（自治体＋周辺Overpassキャッシュ）と複数候補の提示', () => {
  // サジェストリスト（role=listbox）内の指定ラベルの候補を待って返す
  async function waitForSuggestOption(optionName, { timeout = 8000 } = {}) {
    return waitFor(() => {
      const lb = screen.getByRole('listbox')
      const opt = within(lb).queryByRole('option', { name: optionName })
      expect(opt).toBeTruthy()
      return opt
    }, { timeout })
  }

  // フォーカス（周辺候補の Overpass 取得を起動）＋ 入力
  function typeWithFocus(input, value) {
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value } })
  }

  it('2文字以上の入力で周辺候補が端末内照合で表示される（ラベルは「名称（種別・距離）」）+ 入力中にNominatim問い合わせなし', async () => {
    setupGeolocationMock()
    renderApp()
    const input = getPlaceInput()

    // 1文字: 完全一致しない文字は候補なし（1文字は完全一致のみ。部分一致の
    // 全出は候補が多すぎるため）。周辺取得はフォーカスで開始済み
    typeWithFocus(input, '梅')
    await new Promise((r) => setTimeout(r, 600))
    expect(screen.queryByRole('listbox')).toBeNull()

    // 2文字以上: 端末内のローカル照合（デバウンスもネットワーク問い合わせもなし）。
    // 周辺候補の Overpass 応答が到着していれば即座に、でなければ応答到着後に
    // 表示される
    fireEvent.change(input, { target: { value: '梅田' } })
    await waitForSuggestOption(/梅田駅/)

    // ラベル形式: 名称（種別）。距離は名前と分けて右寄せの別要素で表示する
    // （ユーザー指摘 2026-12-19）。距離が0mなら距離表記はない
    expect(screen.getByRole('option', { name: /梅田駅（駅・大阪府）/ })).toBeTruthy()
    // 地区候補: 名称部分に距離が混ざらず、距離（約100〜199m 程度）が別途出る
    const wardOption = screen.getByRole('option', { name: /梅田（地区）/ })
    expect(wardOption.textContent).not.toContain('地区・')
    expect(wardOption.textContent).toMatch(/約1\d\d?m/)

    // 入力中に Nominatim への問い合わせは一切ない（公開 Nominatim 利用規約では
    // オートコンプリート用途の連続問い合わせが禁止のため）
    expect(nominatimCalls).toBe(0)
  }, IT_TIMEOUT)

  // (one-char-suggest) 1文字入力でも完全一致する候補はサジェストに出る
  // （例: 実データの「呉」→ 呉市・呉駅。フィクスチャの駅「上野」で検証）
  it('1文字入力でも完全一致する駅サジェストが出る（「上野」→ 上野。部分一致は出ない）', async () => {
    setupGeolocationMock()
    renderApp()
    const input = getPlaceInput()

    // 1文字の完全一致: 駅「上野」（駅サフィックスなしの駅名）が出る
    typeWithFocus(input, '上野')
    await waitForSuggestOption(/上野/)

    // 1文字の部分一致は出ない: 「梅」では梅田駅・梅田（地区）が出ない
    fireEvent.change(input, { target: { value: '梅' } })
    await new Promise((r) => setTimeout(r, 600))
    expect(screen.queryByRole('listbox')).toBeNull()

    // サジェスト表示中も Nominatim への問い合わせはない（入力中のネットワーク
    // 問い合わせなしの既存ルールを維持）
    expect(nominatimCalls).toBe(0)
  }, IT_TIMEOUT)

  // (suggest-overlay) サジェストは DOM に挿入して下を押し下げず、入力欄の上に
  // 重ねて表示する（ユーザー指示 2026-12-16）
  it('サジェスト候補は入力欄の上に絶対配置で重ねる（下の要素を押し下げない・手前面）', async () => {
    setupGeolocationMock()
    renderApp()
    const input = getPlaceInput()

    typeWithFocus(input, '梅田')
    await waitForSuggestOption(/梅田/)

    // 候補リスト（listbox）は絶対配置のオーバーレイ枠に入っている
    const listbox = screen.getByRole('listbox')
    const overlay = listbox.closest('.absolute')
    expect(overlay).toBeTruthy()
    // 入力欄（relative コンテナ）の直下に重ねる（top-full）＋他の手前面（z-40）
    expect(overlay.className).toContain('top-full')
    expect(overlay.className).toContain('z-40')
    expect(overlay.parentElement.className).toContain('relative')
    // 不透明な背景（候補が読み取れる）と影・はみ出し時のスクロール上限
    expect(overlay.className).toContain('bg-white')
    expect(overlay.className).toContain('shadow-lg')
    expect(listbox.className).toContain('max-h-')
    expect(listbox.className).toContain('overflow-auto')

    // 下の要素（目的タイル）は押し下げられずにそのまま残る
    expect(screen.getByRole('button', { name: /食べる/ })).toBeTruthy()
  }, IT_TIMEOUT)

  it('サジェスト候補タップで検索エリアが設定される（入力欄が緑＋フィードバック、施設検索は実行されない）', async () => {
    setupGeolocationMock()
    renderApp()
    const input = getPlaceInput()
    typeWithFocus(input, '梅田')
    await waitForSuggestOption(/梅田駅/)
    fireEvent.click(screen.getByRole('option', { name: /梅田駅/ }))

    // エリア設定: 入力欄が緑＋候補の表示名（displayName）が入る
    // （「場所検索」で場所が見つかったときと同じ流れ。設定文言は廃止）。
    // 駅（点）→ around 半径1.0km（当該点中心）の範囲が検索エリアになる
    await waitFor(() => {
      const input = getPlaceInput()
      expect(input.className).toContain('border-green-500')
    }, { timeout: 8000 })
    expect(getPlaceInput().value).toBe('梅田駅（駅・大阪府）')
    // リストは閉じる
    expect(screen.queryByRole('listbox')).toBeNull()
    // 施設検索はまだ実行されていない（周辺候補取得を除く）
    expect(overpassCalls.filter((q) => !q.endsWith('out bb;'))).toHaveLength(0)
    expect(tabIsCurrent('検索結果')).toBe(false)

    // タイル選択+「指定した場所と種別で検索」→ 設定済み範囲で検索が実行される
    overpassElements = OVERPASS_ELEMENTS_UMEDA
    fireEvent.click(screen.getByRole('button', { name: '食べる' }))
    fireEvent.click(getTopSearchButton())
    const facilityCall = overpassCalls.find((q) => !q.endsWith('out bb;'))
    // 梅田駅（34.7/135.5）中心の around 半径1.0km
    expect(facilityCall).toContain('around:1000,34.700000,135.500000')
    expect(facilityCall).toContain('amenity=cafe')
    expect(facilityCall).toContain('amenity=restaurant')

    // around 半径1.0kmでは3要素とも円内に入るため、円フィルタ後は全て残る
    // （旧1km四方では珈琲店・書店はわずかに外側で1件のみだった）。
    // 表示一覧は「食べる」目的フィルタで書店（shop=books）が除外されるため2件
    await waitFor(() => expect(tabIsCurrent('検索結果')).toBe(true), { timeout: 8000 })
    expect(screen.getByText('3件見つかりました')).toBeTruthy()
    expect(screen.getByRole('heading', { name: /ラーメン屋テスト/ })).toBeTruthy()
    expect(screen.getByRole('heading', { name: /テスト珈琲店/ })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: /テスト書店/ })).toBeNull()
  }, IT_TIMEOUT)

  it('「場所検索」で候補が複数（2件以上）だと候補リスト＋「候補が複数あります。選んでください。」を表示し、施設検索は実行されない', async () => {
    nominatimRows = [KAGOSHI_UEMACHI_ROW, OSAKA_UEMACHI_ROW]
    renderApp()
    fireEvent.change(getPlaceInput(), { target: { value: '上本町' } })

    // 入力中に Nominatim 問い合わせはなく、ローカル候補も出ない（「上本町」は
    // 自治体・周辺候補のどちらにも一致しない）
    await new Promise((r) => setTimeout(r, 300))
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(nominatimCalls).toBe(0)

    // 「場所検索」: 1件目を勝手に選ばず、複数候補の提示にする
    fireEvent.keyDown(getPlaceInput(), { key: 'Enter' })
    await waitFor(() => {
      expect(screen.getByText(/候補が複数あります/)).toBeTruthy()
    }, { timeout: 8000 })
    const lb = screen.getByRole('listbox')
    expect(within(lb).getByRole('option', { name: '上本町（鹿児島県鹿児島市）' })).toBeTruthy()
    expect(within(lb).getByRole('option', { name: '上本町（大阪府大阪市）' })).toBeTruthy()

    // エリアは設定されていない（緑にならない・入力欄は入力文字のまま）
    const input = getPlaceInput()
    expect(input.className).not.toContain('border-green-500')
    expect(input.value).toBe('上本町')
    // 施設検索は実行されていない（トップ画面のまま）
    //（地名検索中の全国名前検索は除外して集計）
    expect(facilityOverpassCalls()).toHaveLength(0)
    expect(tabIsCurrent('検索結果')).toBe(false)
    expect(tabIsCurrent('検索')).toBe(true)
  }, IT_TIMEOUT)

  it('Nominatim が名前一致候補を1件返し、名前検索が複数の候補を返すときは統合して一覧提示する（関西大学のケースに相当）', async () => {
    // Nominatim は「関西大学」の停留所を1件返す（名前に検索語を含む）。従来はここで
    // 名前検索をスキップし1件のみで自動確定していたが、新実装では名前検索も常に実行し
    // その候補を統合する（1件でなく複数候補の提示になる）
    nominatimRows = [{
      lat: '34.651',
      lon: '133.921',
      display_name: '関西大学, 大阪府大阪府',
      name: '関西大学',
      type: 'bus_stop',
      boundingbox: null,
      address: { state: '大阪府', city: '大阪府' },
    }]
    // 全国名前検索は「関西大学」のキャンパス（bounds 付き way）と「関西大学 東館」を返す
    nameSearchElements = [
      { type: 'way', id: 1, bounds: { minlat: 34.650, minlon: 133.920, maxlat: 34.652, maxlon: 133.923 }, tags: { name: '関西大学', amenity: 'university' } },
      { type: 'node', id: 2, lat: 34.652, lon: 133.923, tags: { name: '関西大学 東館', amenity: 'university' } },
    ]
    renderApp()
    fireEvent.change(getPlaceInput(), { target: { value: '関西大学' } })

    // 入力中に Nominatim 問い合わせはなく、ローカル候補も出ない
    await new Promise((r) => setTimeout(r, 300))
    expect(nominatimCalls).toBe(0)

    // 「場所検索」: Nominatim（1件）と名前検索（2件）を統合して複数候補を提示する
    fireEvent.keyDown(getPlaceInput(), { key: 'Enter' })
    await waitFor(() => {
      expect(screen.getByText(/候補が複数あります/)).toBeTruthy()
    }, { timeout: 8000 })
    const lb = screen.getByRole('listbox')
    // 名前検索由来のキャンパス（bounds 付き → 停留所と統合されて優先）が存在する
    expect(within(lb).getByRole('option', { name: /関西大学（施設/ })).toBeTruthy()
    expect(within(lb).getByRole('option', { name: /関西大学 東館（施設/ })).toBeTruthy()
    // エリアは設定されていない（緑にならない・入力欄は入力文字のまま）
    const input = getPlaceInput()
    expect(input.className).not.toContain('border-green-500')
    expect(input.value).toBe('関西大学')
  }, IT_TIMEOUT)

  it('複数候補から候補を選ぶとエリアが設定され、「指定した場所と種別で検索」でその範囲の検索が実行される', async () => {
    nominatimRows = [KAGOSHI_UEMACHI_ROW, OSAKA_UEMACHI_ROW]
    renderApp()
    fireEvent.change(getPlaceInput(), { target: { value: '上本町' } })

    // 「場所検索」→ 複数候補の提示 → 鹿児島市側の候補をタップ
    fireEvent.keyDown(getPlaceInput(), { key: 'Enter' })
    await waitFor(() => {
      expect(screen.getByText(/候補が複数あります/)).toBeTruthy()
    }, { timeout: 8000 })
    fireEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name: '上本町（鹿児島県鹿児島市）' }))

    // エリアが設定される（緑＋入力欄に候補の表示名が入る）。まだ検索は実行されない
    await waitFor(() => {
      expect(getPlaceInput().className).toContain('border-green-500')
    }, { timeout: 8000 })
    expect(getPlaceInput().value).toBe('上本町, 鹿児島市, 鹿児島県, 日本')
    //（地名検索中の全国名前検索は除外して集計）
    expect(facilityOverpassCalls()).toHaveLength(0)
    // リストは閉じる
    expect(screen.queryByRole('listbox')).toBeNull()

    // タイル選択+「指定した場所と種別で検索」→ 選んだ候補の範囲で検索が実行される
    // （同じ地名の geocode が再実行されず、複数候補の提示がループしない）
    fireEvent.click(screen.getByRole('button', { name: '食べる' }))
    fireEvent.click(getTopSearchButton())
    const facilityCall = facilityOverpassCalls()[0]
    // 自治体以外の地物（地区）→ 候補座標（31.5916/130.6975）中心の around 半径1.0km
    expect(facilityCall).toContain('around:1000,31.591600,130.697500')
    await waitFor(() => expect(tabIsCurrent('検索結果')).toBe(true), { timeout: 8000 })
  }, IT_TIMEOUT)

  it('「場所検索」の問い合わせ中に入力欄右端にスピナーが表示され、完了で消える（入力は無効化されない）', async () => {
    renderApp()
    // Nominatim の fetch を未解決に保つ（リクエストを実際に Pending 状態にする）
    nominatimDeferred = createDeferred()

    const input = getPlaceInput()
    // 地名を入力して「場所検索」を押す → Nominatim リクエスト開始でスピナー表示
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: '梅田' } })
    fireEvent.click(screen.getByRole('button', { name: '「梅田」をさらに検索' }))

    // スピナーが現れるまで待つ
    await waitFor(() => {
      expect(screen.queryByTestId('place-input-spinner')).toBeTruthy()
    }, { timeout: 8000 })

    // スピナー表示中も入力は無効化されない（disabled にならない）
    const inputDuring = getPlaceInput()
    expect(inputDuring.disabled).toBe(false)
    // 右パディングが広がっている（スピナーと消去ボタンのスペースを確保）
    expect(inputDuring.className).toContain('pr-16')
    // 「場所検索」ボタン自体は問い合わせ中なので無効化される
    expect(screen.getByRole('button', { name: '「梅田」をさらに検索' }).disabled).toBe(true)

    // リクエスト完了 → スピナー消滅。駅と地名の候補から範囲を選ぶ。
    nominatimDeferred.resolve([UEDA_ROW])
    await waitFor(() => {
      expect(screen.queryByTestId('place-input-spinner')).toBeNull()
    }, { timeout: 8000 })
    await chooseUmedaArea()
    // 検索エリアが設定される（入力欄に候補の表示名が入る）
    await waitFor(() => {
      expect(getPlaceInput().value).toBe('大阪府大阪市北区梅田1丁目')
    }, { timeout: 8000 })
  }, IT_TIMEOUT)

  it('候補を選んだ後に通信中だった周辺候補の結果が届いても、候補リストは再表示されない', async () => {
    setupGeolocationMock()
    // 周辺候補取得の Overpass fetch を未解決に保つ（リクエスト中を再現）
    nearbyDeferred = createDeferred()
    renderApp()

    const input = getPlaceInput()
    // 「大阪」: 自治体候補（ローカル計算）は即座に出る。周辺候補の
    // Overpass リクエストはフォーカスで発行され、応答待ちのままになる
    typeWithFocus(input, '大阪')
    await waitFor(() => {
      expect(getSuggestOptions().length).toBeGreaterThan(0)
    }, { timeout: 8000 })

    // 自治体候補をタップ → エリアが設定され（緑＋入力欄に候補の表示名が入る）、リストは閉じる
    fireEvent.click(getSuggestOptions()[0])
    await waitFor(() => {
      expect(getPlaceInput().className).toContain('border-green-500')
    }, { timeout: 8000 })
    expect(screen.queryByRole('listbox')).toBeNull()

    // 通信中だった Overpass の応答（地区「大阪」など・「大阪」に一致する
    // 要素を含む）が後から届いても、候補リストは再表示されない
    nearbyDeferred.resolve({ version: 0.6, generator: 'Overpass API', osm3s: {}, elements: NEARBY_ELEMENTS })
    await new Promise((r) => setTimeout(r, 300))
    expect(screen.queryByRole('listbox')).toBeNull()
  }, IT_TIMEOUT)
})

describe('ヘッダーのハンバーガーメニュー', () => {
  it('画面を切り替えると、その画面の操作だけを表示する', () => {
    renderApp()
    const header = within(document.querySelector('header'))
    const openMenu = () => {
      fireEvent.click(header.getByRole('button', { name: 'メニュー' }))
      return within(screen.getByRole('menu'))
    }

    const searchMenu = openMenu()
    expect(searchMenu.getByRole('menuitem', { name: /^CSVで保存/ }).disabled).toBe(true)
    expect(searchMenu.getByRole('menuitem', { name: /GeoJSONで保存/ }).disabled).toBe(true)
    // 共通フッターの「管理画面」を含むので 3 項目
    expect(searchMenu.getAllByRole('menuitem')).toHaveLength(3)
    expect(searchMenu.getByRole('menuitem', { name: /管理画面/ })).toBeTruthy()

    clickTab('スクラップブック')
    expect(screen.queryByRole('menu')).toBeNull()
    const scrapbookMenu = openMenu()
    expect(scrapbookMenu.getByRole('menuitem', { name: /バックアップを読み込む/ })).toBeTruthy()
    expect(scrapbookMenu.queryByRole('menuitem', { name: /GeoJSONで保存/ })).toBeNull()

    clickTab('その他')
    expect(header.queryByRole('button', { name: 'メニュー' })).toBeNull()
    expect(screen.queryByRole('menu')).toBeNull()
  })
})

describe('公開ページの入口: 上部タブ廃止 → フッター「その他」へ (2026-12-18)', () => {
  it('ヘッダーに上部タブ（自分の冊子／公開スクラップブック／公開スクラップマップ）が無い', () => {
    renderApp()
    // 廃止された PublicDiscoveryNav は消えている（アプリ本体には出ない）
    expect(screen.queryByLabelText('スクラップブックと公開ページ')).toBeNull()
    const header = document.querySelector('header')
    expect(header?.querySelector('a[href="/scrapbooks/"]')).toBeNull()
    expect(header?.querySelector('a[href="/map/"]')).toBeNull()
  })

  // (2026-12-18 入口廃止) 公開スクラップマップの冊子モードが探索一覧の機能を
  // 備えるようになったため、入口は公開スクラップマップ（/map/）1枚に一本化
  it('「その他」タブに公開スクラップマップ（/map/）の入口があり、公開スクラップブック（/scrapbooks/）の入口は無い', () => {
    renderApp()
    clickTab('その他')
    expect(tabIsCurrent('その他')).toBe(true)

    const links = screen.getByTestId('other-public-links')
    const map = within(links).getByRole('link', { name: /公開スクラップマップ/ })
    expect(map.getAttribute('href')).toBe('/map/')
    // 廃止された公開スクラップブックへの入口は存在しない
    expect(within(links).queryByRole('link', { name: /公開スクラップブック/ })).toBeNull()
    expect(links.querySelector('a[href="/scrapbooks/"]')).toBeNull()
  }, IT_TIMEOUT)

  // (2026-12-18 入口廃止) 公開スクラップマップ1枚の大きなカード（横幅いっぱい）。
  // その下に従来のサブタブ切り替えがある
  it('公開入口は横幅いっぱいの大きなカード1枚で、その下に従来のサブタブ切り替えがある', () => {
    renderApp()
    clickTab('その他')

    const links = screen.getByTestId('other-public-links')
    const grid = links.querySelector('div')
    // 1枚の入口がグリッドの子として並んでいる（2列の横並びではなく1列＝横幅いっぱい）
    expect(grid?.className).toContain('grid-cols-1')
    const cards = within(grid).getAllByRole('link')
    expect(cards).toHaveLength(1)
    // カードはアイコン＋ラベルを縦に積んだ大きなタップ領域
    expect(cards[0].className).toContain('flex-col')
    expect(cards[0].className).toContain('min-h-24')

    // 従来のサブタブ（実績／店名→座標／使い方）は公開入口より下にある
    const tablist = screen.getByRole('tablist', { name: 'その他の機能' })
    expect(tablist.textContent).toContain('実績')
    expect(tablist.textContent).toContain('店名→座標')
    expect(tablist.textContent).toContain('使い方')
    const pos = links.compareDocumentPosition(tablist)
    expect(pos & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  }, IT_TIMEOUT)
})

// ===== (追加2択・2026-12-18) スクラップブックの右下＋ →「検索して追加」のシェル挙動 =====
describe('(追加2択) スクラップブック「＋」→「検索して追加」のシェル連携 (2026-12-18)', () => {
  // 座標付き2件（緯度 34.85 / 34.8、経度とも 135.5）→ 重心 [135.5, 34.825]
  const ADD_ITEMS = [
    { type: 'node', id: 1001, name: 'テスト珈琲店', lat: 34.85, lon: 135.5,
      tags: { name: 'テスト珈琲店', amenity: 'cafe' }, memo: '', addedAt: '2026-01-01T00:00:00.000Z' },
    { type: 'way', id: 77, name: 'みらい公園', lat: 34.8, lon: 135.5,
      tags: { name: 'みらい公園', leisure: 'park' }, memo: '', addedAt: '2026-01-02T00:00:00.000Z' },
  ]

  beforeEach(() => {
    // ストアは localStorage から遅延ロードされるため、シード前にメモリ上の状態を忘れる
    resetMemochoStore()
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify(ADD_ITEMS))
  })
  afterEach(() => {
    // シードしたメモが他テストに漏れないよう除去
    localStorage.removeItem(MEMOCHO_STORAGE_KEY)
    resetMemochoStore()
  })

  it('モバイル: 「検索して追加」で検索タブへ切り替わり、検索マップがスクラップブックの中心へ移動する', async () => {
    renderApp()
    clickTab('スクラップブック')

    const section = within(screen.getByRole('region', { name: 'スクラップブック' }))
    fireEvent.click(section.getByRole('button', { name: '施設を追加' }))
    fireEvent.click(section.getByRole('menuitem', { name: /検索して追加/ }))

    // 検索タブへ切り替わる
    expect(tabIsCurrent('検索')).toBe(true)
    // 検索マップ（共有インスタンス）がカードの重心へ移動する
    const map = getMapInstance()
    expect(map).toBeTruthy()
    const moved = map._calls.some(
      (call) => call.name === 'easeTo' && JSON.stringify(call.args[0]?.center) === '[135.5,34.825]'
    )
    expect(moved).toBe(true)
    // 検索は自動実行しない（シードしたメモの OSM-id 存在確認（out ids;）は別経路のため除外）
    const searchQueries = overpassCalls.filter((q) => !q.includes('out ids;'))
    expect(searchQueries).toHaveLength(0)
  }, IT_TIMEOUT)

  it('PC: 「検索して追加」でタブ切替なしに検索マップの中心だけ動く（検索は実行しない）', async () => {
    mediaMatches = false
    renderApp()

    // 右ペインは既定でスクラップブックが表示されている
    const right = document.querySelector('[data-testid="pc-right-pane"]')
    expect(right).toBeTruthy()
    const section = within(right)
    fireEvent.click(section.getByRole('button', { name: '施設を追加' }))
    fireEvent.click(section.getByRole('menuitem', { name: /検索して追加/ }))

    // 検索マップ（共有インスタンス）がカードの重心へ移動する
    const map = getMapInstance()
    expect(map).toBeTruthy()
    const moved = map._calls.some(
      (call) => call.name === 'easeTo' && JSON.stringify(call.args[0]?.center) === '[135.5,34.825]'
    )
    expect(moved).toBe(true)
    // 検索は自動実行しない（シードしたメモの OSM-id 存在確認（out ids;）は別経路のため除外）
    const searchQueries = overpassCalls.filter((q) => !q.includes('out ids;'))
    expect(searchQueries).toHaveLength(0)
  }, IT_TIMEOUT)
})
