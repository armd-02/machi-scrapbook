// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within, cleanup, act } from '@testing-library/react'
import App from '../../../App'
import { clearCache } from '../../../utils/overpass'

/**
 * (#59) 「その他」タブにも場所指定ブロックが置かれていることの検証
 * （2026-12-08 改订: 種別タイル・「指定した場所と種別で検索」ボタンは撤去済み）
 *
 * - その他タブには「場所の指定」セクション（3タブ）と地図が表示されるが、
 *   種別タイルと「指定した場所と種別で検索」ボタンは出ず、代わりに
 *   「この場所の施設を取得」ボタンがある
 * - 場所を確定して「この場所の施設を取得」を実行すると、種別で絞らない
 *   クエリ（全種別詳細対象）が実行され、結果が appState.results に入り、
 *   店名→座標一括照合（MobileBatchMatch）で照合候補が使える
 * - 場所未確定のまま取得すると、既存の場所未設定バリデーションが表示される
 * - 検索タブの従来挙動は変らない（別ファイルで検証済み）
 *
 * MapLibre GL は WebGL が必要で jsdom では初期化できないためモジュール全体を
 * モックする（mobileLayout.test.jsx と同じ方式）。
 */
const mockState = vi.hoisted(() => ({ api: null }))
vi.mock('maplibre-gl', async () => {
  const mod = await import('../../../test/maplibreMock')
  mockState.api = mod.createMapLibreMock()
  return mockState.api
})

// ===== テスト用データ =====
const MUNI_DATA = {
  municipalities: [
    { code: '262048', prefCode: '26', prefecture: '京都府', name: '宇治市', adminLevel: 7, bbox: { south: 34.85793, west: 135.75965, north: 34.95709, east: 135.87992 }, displayName: '宇治市' },
    { code: '263443', prefCode: '26', prefecture: '京都府', name: '宇治田原町', adminLevel: 7, bbox: { south: 34.81365, west: 135.82944, north: 34.89238, east: 135.94703 }, displayName: '宇治田原町' },
  ]
}

// 宇治市の bbox 内に置く要素（検索結果として返る）
const OVERPASS_ELEMENTS = [
  { type: 'node', id: 5001, lat: 34.9, lon: 135.82, tags: { name: '宇治テスト珈琲店', amenity: 'cafe', cuisine: 'coffee' } },
  { type: 'node', id: 5002, lat: 34.88, lon: 135.8, tags: { name: '宇治ラーメン', amenity: 'restaurant', cuisine: 'ramen' } },
]

// 駅ファイル（ stations.json ）はトップ表示時に読み込まれるため空でよさ
const STATION_ROWS = []

let mediaMatches = true
let mediaListeners = []
let overpassCalls = []
let nominatimCalls = 0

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

function setupFetchMock() {
  const mockFetch = vi.fn(async (url, options = {}) => {
    const u = String(url)
    if (u.includes('municipalities.json')) {
      return { ok: true, status: 200, headers: new Map(), json: async () => MUNI_DATA }
    }
    if (u.includes('nominatim')) {
      nominatimCalls += 1
      return { ok: true, status: 200, headers: new Map(), json: async () => [] }
    }
    if (u.includes('stations.json')) {
      return { ok: true, status: 200, headers: new Map(), json: async () => STATION_ROWS }
    }
    if (u.includes('interpreter') || u.includes('sakura') || u.includes('overpass')) {
      const body = options.body || ''
      const q = new URLSearchParams(body).get('data') || body
      overpassCalls.push(q)
      return {
        ok: true,
        status: 200,
        headers: new Map(),
        json: async () => ({ version: 0.6, generator: 'Overpass API', osm3s: {}, elements: OVERPASS_ELEMENTS }),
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

const IT_TIMEOUT = 15000
const PLACE_INPUT = '地名・駅名（例: 大阪駅）'

function navButtons() {
  return within(screen.getByRole('navigation', { name: 'モバイルナビゲーション' }))
}
function tabIsCurrent(label) {
  return navButtons().getByRole('button', { name: label }).getAttribute('aria-current') === 'page'
}

// (#59) その他タブのブロックは検索タブと構造が同じため、検索タブとの重複を避ける
// ために「その他タブ」の根コンテナ（data-testid="mobile-other-tab"）にスコープする。
const otherTab = () => screen.getByTestId('mobile-other-tab')
function getOtherPlaceInput() {
  return within(otherTab()).getByPlaceholderText(PLACE_INPUT)
}
function getOtherGeocodeButton() {
  return within(within(otherTab()).getByRole('region', { name: 'どこで探すか' })).getByRole('button', { name: '地名検索' })
}
function getOtherFetchAllButton() {
  return within(otherTab()).getByRole('button', { name: /この場所の施設を取得|取得中…/ })
}

// 自治体データ（loadMunicipalities）の読み込み完了を待つ
async function waitForMuniDataLoaded() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50))
  })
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
  nominatimCalls = 0
  setupFetchMock()
  clearCache()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '')
})

describe('#59 その他タブの場所指定＋施設取得ブロック', () => {
  it('その他タブに場所指定ブロックと「この場所の施設を取得」がある（種別タイル・種別検索ボタンは出ない）', async () => {
    renderApp()

    // その他タブへ切替
    fireEvent.click(navButtons().getByRole('button', { name: 'その他' }))
    // 実績がデフォルト表示のため、店名→座標サブタブへ切り替える
    fireEvent.click(screen.getByRole('tab', { name: '店名→座標' }))
    expect(tabIsCurrent('その他')).toBe(true)

    // 「場所の指定」セクションの3タブがある（場所決めは従来どおり）
    const section = within(otherTab()).getByRole('region', { name: '場所の指定' })
    expect(within(section).getByRole('tab', { name: '地名・施設から探す' })).toBeTruthy()
    expect(within(section).getByRole('tab', { name: '都道府県から探す' })).toBeTruthy()
    expect(within(section).getByRole('tab', { name: '地図で検索' })).toBeTruthy()

    // 地名入力欄がある
    expect(getOtherPlaceInput()).toBeTruthy()

    // 地図ブロックがある（既定タブでは非表示）
    const mapBlock = within(otherTab()).getByTestId('map-block')
    expect(mapBlock.hasAttribute('hidden')).toBe(true)

    // 種別タイルと「指定した場所と種別で検索」ボタンは出ない（2026-12-08）
    expect(within(otherTab()).queryByRole('button', { name: '食べる' })).toBeNull()
    expect(within(otherTab()).queryByRole('button', { name: '指定した場所と種別で検索' })).toBeNull()

    // 「この場所の施設を取得」ボタンがある
    expect(getOtherFetchAllButton()).toBeTruthy()

    // 検索サンプル（QuickSearchTemplates）は検索タブのみで、その他タブには出ない
    expect(within(otherTab()).queryByText(/検索サンプル/)).toBeNull()
  }, IT_TIMEOUT)

  it('その他タブで場所を確定して取得すると全種別で結果が入り、店名→座標の候補が使える', async () => {
    renderApp()
    await waitForMuniDataLoaded()

    // その他タブへ切替
    fireEvent.click(navButtons().getByRole('button', { name: 'その他' }))
    // 実績がデフォルト表示のため、店名→座標サブタブへ切り替える
    fireEvent.click(screen.getByRole('tab', { name: '店名→座標' }))
    expect(tabIsCurrent('その他')).toBe(true)

    // その他タブのブロックで場所を指定（宇治市で地名検索、自治体の完全一致で確定）
    fireEvent.change(getOtherPlaceInput(), { target: { value: '宇治市' } })
    fireEvent.click(getOtherGeocodeButton())
    await waitFor(() => {
      expect(getOtherPlaceInput().className).toContain('border-green-500')
    }, { timeout: 8000 })
    expect(getOtherPlaceInput().value).toBe('宇治市')

    // 「この場所の施設を取得」を実行（種別で絞らない全種別クエリ）
    fireEvent.click(getOtherFetchAllButton())
    await waitFor(() => expect(overpassCalls).toHaveLength(1), { timeout: 8000 })
    // 全種別詳細対象（POI対象タグのunion）で、特定種別（cafe等）の絞り込みはしない
    expect(overpassCalls[0]).toContain('node[amenity]')
    expect(overpassCalls[0]).toContain('way[shop]')
    expect(overpassCalls[0]).toContain('craft')
    expect(overpassCalls[0]).not.toContain('amenity=cafe')

    // 取得成功で一覧タブへ自動切替し、結果（件数）が表示される
    await waitFor(() => expect(tabIsCurrent('検索結果')).toBe(true), { timeout: 8000 })
    expect(screen.getByText('2件の結果を取得しました')).toBeTruthy()

    // その他タブへ戻り、店名→座標の一括照合を行う
    fireEvent.click(navButtons().getByRole('button', { name: 'その他' }))
    // 実績がデフォルト表示のため、店名→座標サブタブへ切り替える
    fireEvent.click(screen.getByRole('tab', { name: '店名→座標' }))
    expect(tabIsCurrent('その他')).toBe(true)

    // 店名リストに入力して照合実行（osmResults が空でないため alert は出ない）
    const nameList = screen.getByLabelText('店名リスト（1行1件）')
    fireEvent.change(nameList, { target: { value: '宇治テスト珈琲店' } })
    fireEvent.click(screen.getByRole('button', { name: '照合実行' }))

    // 照合が実行され、対象施設リストに入力した店名が表示される
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /宇治テスト珈琲店/ })).toBeTruthy()
    }, { timeout: 8000 })

    // 施設を選択するとOSM候補が表示され、確定/取消ボタンが出る（候補が使える）
    fireEvent.click(screen.getByRole('button', { name: /宇治テスト珈琲店/ }))
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: /確定|取消/ })).not.toHaveLength(0)
    }, { timeout: 8000 })
  }, IT_TIMEOUT)

  it('場所未確定のまま「この場所の施設を取得」を押すと、場所指定を促すバリデーションが出る（取得は実行されない）', async () => {
    renderApp()
    await waitForMuniDataLoaded()

    fireEvent.click(navButtons().getByRole('button', { name: 'その他' }))
    // 実績がデフォルト表示のため、店名→座標サブタブへ切り替える
    fireEvent.click(screen.getByRole('tab', { name: '店名→座標' }))
    expect(tabIsCurrent('その他')).toBe(true)

    // 場所を確定せずに取得ボタンを押す
    fireEvent.click(getOtherFetchAllButton())
    await waitFor(() => {
      expect(within(otherTab()).getByRole('alert').textContent).toContain('場所がまだ設定されていません')
    }, { timeout: 8000 })

    // Overpass APIは呼ばれていない（場所未設定バリデーションで止まる）
    expect(overpassCalls).toHaveLength(0)
  }, IT_TIMEOUT)
})
