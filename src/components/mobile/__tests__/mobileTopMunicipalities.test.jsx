// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within, cleanup, act } from '@testing-library/react'
import App from '../../../App'
import { clearCache } from '../../../utils/overpass'

/**
 * (#68) 一般向けトップの地名入力サジェストに自治体データを組み込んだ検証
 *
 * - 「宇治」と入力すると、自治体候補「宇治市（自治体・京都府）」が候補の先頭に
 *   出る（ローカル計算なので即座に表示。公開 Nominatim の利用ポリシーにより
 *   入力中のジオコード問い合わせは行わない → Nominatim 候補は混ざらない）
 * - 候補を選ぶと自治体の bbox が検索エリアになる（handleCandidateSelect の流れ:
 *   入力欄が緑＋候補の表示名（displayName）が入る。施設検索は実行されない）
 * - 「宇治市」で「場所検索」と、自治体の完全一致で範囲が確定し、Nominatim を
 *   経由せずに自治体の範囲で施設検索（「指定した場所と種別で検索」）が進む
 * - 同名自治体（伊達市×2）の「場所検索」→ 自治体候補だけを複数候補として
 *   提示し、施設検索も Nominatim も実行されない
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
// 実際の public/data/municipalities.json と同じ形のfixture（宇治市・宇治田原町・
// 同名の伊達市×2）。宇治市のbboxは実データ値。
const MUNI_DATA = {
  municipalities: [
    { code: '262048', prefCode: '26', prefecture: '京都府', name: '宇治市', adminLevel: 7, bbox: { south: 34.85793, west: 135.75965, north: 34.95709, east: 135.87992 }, displayName: '宇治市' },
    { code: '263443', prefCode: '26', prefecture: '京都府', name: '宇治田原町', adminLevel: 7, bbox: { south: 34.81365, west: 135.82944, north: 34.89238, east: 135.94703 }, displayName: '宇治田原町' },
    { code: '012335', prefCode: '01', prefecture: '北海道', name: '伊達市', adminLevel: 7, bbox: { south: 42.32789, west: 140.5784, north: 42.82731, east: 141.19908 }, displayName: '伊達市' },
    { code: '072133', prefCode: '07', prefecture: '福島県', name: '伊達市', adminLevel: 7, bbox: { south: 37.68924, west: 140.48632, north: 37.91517, east: 140.73663 }, displayName: '伊達市' },
  ]
}

// 宇治市の bbox（34.85793–34.95709 / 135.75965–135.87992）の内側にある要素。
// 検索結果はクライアント側で検索bboxによりフィルタされるため、要素はエリア内に置く。
const OVERPASS_ELEMENTS_UJI = [
  { type: 'node', id: 5001, lat: 34.9, lon: 135.82, tags: { name: '宇治テスト珈琲店', amenity: 'cafe', cuisine: 'coffee' } },
  { type: 'node', id: 5002, lat: 34.88, lon: 135.8, tags: { name: '宇治ラーメン', amenity: 'restaurant', cuisine: 'ramen' } },
]

// Nominatim応答行。「宇治」のサジェスト検証で「宇治駅」（駅）を返す。
const UJI_STATION_ROW = {
  lat: '34.917400',
  lon: '135.842900',
  display_name: '宇治駅, 宇治市, 京都府, 日本',
  name: '宇治駅',
  class: 'railway',
  type: 'station',
  boundingbox: ['34.916400', '34.918400', '135.841900', '135.843900'],
  address: { state: '京都府', city: '宇治市' },
}

// ===== フック =====
let mediaMatches = true
let mediaListeners = []
let overpassCalls = []
let overpassElements = OVERPASS_ELEMENTS_UJI
let nominatimRows = [UJI_STATION_ROW]
// Nominatim応答の遅延（ms）。サジェストがNominatimを待たず自治体候補を
// 即座に出すことを検証するため、応答を遅らせてから同期で候補を確認できる
let nominatimDelayMs = 0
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
      if (nominatimDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, nominatimDelayMs))
      }
      return { ok: true, status: 200, headers: new Map(), json: async () => nominatimRows }
    }
    if (u.includes('interpreter') || u.includes('sakura') || u.includes('overpass')) {
      const body = options.body || ''
      const q = new URLSearchParams(body).get('data') || body
      overpassCalls.push(q)
      const elements = q.includes('nwr["name"~') || q.endsWith('out bb;') ? [] : overpassElements
      return {
        ok: true,
        status: 200,
        headers: new Map(),
        json: async () => ({ version: 0.6, generator: 'Overpass API', osm3s: {}, elements }),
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

// (#59) その他タブにも同じ入力欄があるため、検索タブの「どこで探すか」セクションに
// スコープして取得する。
function getPlaceInput() {
  return within(screen.getByRole('region', { name: 'どこで探すか' })).getByPlaceholderText(PLACE_INPUT)
}

function navButtons() {
  return within(screen.getByRole('navigation', { name: 'モバイルナビゲーション' }))
}
function tabIsCurrent(label) {
  return navButtons().getByRole('button', { name: label }).getAttribute('aria-current') === 'page'
}

// タイル下の「指定した場所と種別で検索」ボタン（「目的から探す」セクション内に
// スコープ: 下部ナビの「検索」タブや「都道府県から探す」セクションのボタンと区別する）。
// 施設検索のみ実行する（地名のジオコードはしない）
function getTopSearchButton() {
  return within(screen.getByRole('region', { name: '目的から探す' })).getByRole('button', { name: '指定した場所と種別で検索' })
}

// 自治体データ（loadMunicipalities）の読み込み完了を待つ。
// 入力の直前にデータが準備されていることを保証し、「入力→即候補」の
// 同期検証が安定するようにする。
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
  overpassElements = OVERPASS_ELEMENTS_UJI
  nominatimRows = [UJI_STATION_ROW]
  nominatimDelayMs = 0
  nominatimCalls = 0
  setupFetchMock()
  clearCache()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

describe('(#68) トップの地名入力サジェストに自治体候補を組み込む', () => {
  it('「宇治」と入力すると「宇治市（自治体・京都府）」が候補の先頭に即座に出る（ローカル計算）。入力中は Nominatim を叩かない', async () => {
    // Nominatim応答を遅らせる（600ms）: 仮に問い合わせが出ても応答が間に合わず、
    // 候補がローカル計算由来であることが確認できる
    nominatimDelayMs = 600
    renderApp()
    await waitForMuniDataLoaded()

    // 「宇治」と入力した直後（デバウンスなし・同期で）候補が出る
    fireEvent.focus(getPlaceInput())
    fireEvent.change(getPlaceInput(), { target: { value: '宇治' } })

    // 同期で候補リストが存在し、先頭が自治体候補「宇治市（自治体・京都府）」
    const lb = screen.getByRole('listbox')
    const opts = within(lb).getAllByRole('option')
    expect(opts).toHaveLength(2)
    expect(opts[0].textContent).toBe('宇治市（自治体・京都府）')
    expect(opts[1].textContent).toBe('宇治田原町（自治体・京都府）')
    // 入力中は Nominatim への問い合わせが一切無い（公開ポリシー遵守）
    expect(nominatimCalls).toBe(0)

    // 待っても Nominatim 問い合わせは発生せず、候補は自治体2件のまま
    await new Promise((resolve) => setTimeout(resolve, 1000))
    expect(nominatimCalls).toBe(0)
    expect(within(screen.getByRole('listbox')).getAllByRole('option')).toHaveLength(2)
  }, IT_TIMEOUT)

  it('サジェストで自治体候補を選ぶと、自治体のbboxが検索エリアになる（緑＋フィードバック、施設検索は実行されない）', async () => {
    renderApp()
    await waitForMuniDataLoaded()
    fireEvent.focus(getPlaceInput())
    fireEvent.change(getPlaceInput(), { target: { value: '宇治' } })

    // 候補の先頭（自治体候補）をタップ
    const opt = await waitFor(() => {
      const o = within(screen.getByRole('listbox')).queryByRole('option', { name: '宇治市（自治体・京都府）' })
      expect(o).toBeTruthy()
      return o
    }, { timeout: 8000 })
    fireEvent.click(opt)

    // エリア設定: 入力欄が緑＋候補の表示名（displayName）が入る（既存の
    // 「地名が見つかった」流れと同じ。「設定しました」文言は廃止）
    await waitFor(() => {
      expect(getPlaceInput().className).toContain('border-green-500')
    }, { timeout: 8000 })
    expect(getPlaceInput().value).toBe('宇治市')
    // リストは閉じる。施設検索はまだ実行されていない
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(overpassCalls).toHaveLength(0)
    expect(tabIsCurrent('検索結果')).toBe(false)

    // タイル選択+「指定した場所と種別で検索」→ 自治体のbbox範囲で検索が実行される
    fireEvent.click(screen.getByRole('button', { name: '食べる' }))
    fireEvent.click(getTopSearchButton())
    await waitFor(() => expect(overpassCalls).toHaveLength(1), { timeout: 8000 })
    // 宇治市のbbox（34.85793, 135.75965, 34.95709, 135.87992）がそのまま検索範囲になる
    expect(overpassCalls[0]).toContain('34.857930,135.759650,34.957090,135.879920')
    await waitFor(() => expect(tabIsCurrent('検索結果')).toBe(true), { timeout: 8000 })
    expect(screen.getByText('2件見つかりました')).toBeTruthy()
  }, IT_TIMEOUT)

  it('「宇治市」で「場所検索」→ 自治体の完全一致で範囲が確定し、Nominatimを経由せずに自治体の範囲で施設検索が進む', async () => {
    renderApp()
    await waitForMuniDataLoaded()

    // タイル選択 → 地名入力 → 「場所検索」（完全一致の自治体はローカル解決される）
    fireEvent.click(screen.getByRole('button', { name: '食べる' }))
    fireEvent.change(getPlaceInput(), { target: { value: '宇治市' } })
    fireEvent.keyDown(getPlaceInput(), { key: 'Enter' })

    // エリアが自治体のbboxで確定（緑＋入力欄に候補の表示名が入る）
    await waitFor(() => {
      expect(getPlaceInput().className).toContain('border-green-500')
    }, { timeout: 8000 })
    expect(getPlaceInput().value).toBe('宇治市')

    // 「指定した場所と種別で検索」→ 施設検索が自治体の範囲で実行された
    fireEvent.click(getTopSearchButton())
    await waitFor(() => expect(overpassCalls).toHaveLength(1), { timeout: 8000 })
    expect(overpassCalls[0]).toContain('34.857930,135.759650,34.957090,135.879920')
    expect(overpassCalls[0]).toContain('amenity=cafe')
    await waitFor(() => expect(tabIsCurrent('検索結果')).toBe(true), { timeout: 8000 })
    expect(screen.getByText('2件見つかりました')).toBeTruthy()

    // Nominatim は一度も呼ばれていない
    expect(nominatimCalls).toBe(0)
  }, IT_TIMEOUT)

  it('同名自治体（伊達市×2）の「場所検索」→ 自治体候補だけを複数候補として提示し、施設検索もNominatimも実行されない', async () => {
    // 完全一致が2件以上: Nominatimは叩かず、自治体候補だけが複数候補として提示される
    nominatimRows = [UJI_STATION_ROW]
    renderApp()
    await waitForMuniDataLoaded()

    // 「伊達市」と入力した直後（同期で）完全一致の2件が候補として出る
    fireEvent.focus(getPlaceInput())
    fireEvent.change(getPlaceInput(), { target: { value: '伊達市' } })
    let opts = within(screen.getByRole('listbox')).getAllByRole('option')
    expect(opts.map((o) => o.textContent)).toEqual([
      '伊達市（自治体・北海道）',
      '伊達市（自治体・福島県）',
    ])

    // 「場所検索」: 1件目を勝手に選ばず、自治体候補だけを複数候補として提示。
    // 施設検索も実行されない
    fireEvent.keyDown(getPlaceInput(), { key: 'Enter' })
    expect(screen.getByText(/候補が複数あります/)).toBeTruthy()
    opts = within(screen.getByRole('listbox')).getAllByRole('option')
    expect(opts.map((o) => o.textContent)).toEqual([
      '伊達市（自治体・北海道）',
      '伊達市（自治体・福島県）',
    ])
    expect(overpassCalls).toHaveLength(0)
    expect(nominatimCalls).toBe(0)
    expect(tabIsCurrent('検索')).toBe(true)

    // 北海道側の候補を選ぶ → その自治体のbboxが検索エリアになる
    // （入力欄が緑＋候補の表示名「伊達市」が入る）
    fireEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name: '伊達市（自治体・北海道）' }))
    await waitFor(() => {
      expect(getPlaceInput().className).toContain('border-green-500')
    }, { timeout: 8000 })
    expect(getPlaceInput().value).toBe('伊達市')
    expect(overpassCalls).toHaveLength(0)

    // 「指定した場所と種別で検索」→ 選んだ自治体（北海道伊達市）の範囲で検索される
    fireEvent.click(screen.getByRole('button', { name: '食べる' }))
    fireEvent.click(getTopSearchButton())
    await waitFor(() => expect(overpassCalls).toHaveLength(1), { timeout: 8000 })
    expect(overpassCalls[0]).toContain('42.327890,140.578400,42.827310,141.199080')
    await waitFor(() => expect(tabIsCurrent('検索結果')).toBe(true), { timeout: 8000 })
  }, IT_TIMEOUT)
})

describe('自治体名に続く地名の検索', () => {
  it('自治体全体と施設名に分解せず、入力全体で場所を検索して駅周辺を確定する', async () => {
    render(<App />)
    await waitForMuniDataLoaded()
    fireEvent.change(getPlaceInput(), { target: { value: '宇治市 宇治駅' } })
    fireEvent.keyDown(getPlaceInput(), { key: 'Enter' })
    await waitFor(() => expect(getPlaceInput().className).toContain('border-green-500'), { timeout: 8000 })
    expect(nominatimCalls).toBeGreaterThan(0)
    expect(getPlaceInput().value).toContain('宇治駅')
    fireEvent.click(screen.getByRole('button', { name: /食べる/ }))
    fireEvent.click(getTopSearchButton())
    await waitFor(() => expect(overpassCalls.some(query => query.includes('around:1000,34.917400,135.842900'))).toBe(true), { timeout: 8000 })
  }, IT_TIMEOUT)
})

describe('サジェスト末尾からの場所検索', () => {
  it('ローカル候補がない地名も「さらに検索」から確定できる', async () => {
    nominatimRows = [{
      ...UJI_STATION_ROW,
      name: '宇治橋',
      display_name: '宇治橋, 宇治市, 京都府, 日本',
      class: 'man_made',
      type: 'bridge',
    }]
    render(<App />)
    await waitForMuniDataLoaded()
    const input = getPlaceInput()
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: '宇治橋' } })
    expect(screen.queryByRole('option')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '「宇治橋」をさらに検索' }))
    await waitFor(() => expect(input.className).toContain('border-green-500'), { timeout: 8000 })
    expect(nominatimCalls).toBeGreaterThan(0)
    expect(input.value).toContain('宇治橋')
  }, IT_TIMEOUT)
})
