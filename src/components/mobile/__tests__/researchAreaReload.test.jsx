// @vitest-environment jsdom
/**
 * (research-area-reload) 回帰テスト: 「このエリアで再検索」で結果マップが
 * 再作成されないこと。
 *
 * 実機バグ（2026-12-20 報告・モバイル）: 検索結果マップの「このエリアで再検索」を
 * 押すと画面が再読み込みされたように見えた。原因は2つ:
 *  1. 再検索の SET_STATUS('loading') で MobileListTab の結果パネル（マップ/絞り込み/
 *     選択）ごとアンマウントされ、検索成功後に maplibre インスタンスが再作成されていた
 *     （白フラッシュ→タイル再取得→視点リセット）。→ MobileListTab の showResultsPanel
 *     条件で loading 中もパネルを維持するよう修正。
 *  2. useSearch が古い検索の abort 時に SET_STATUS('idle') をディスパッチし、開始した
 *     ばかりの新しい検索の loading を一瞬上書きしていた（タブが検索画面へ差し戻される）。
 *     → useSearch.test.js の「新しい検索に置き換えられたときの status 遷移」で検証。
 *
 * 検証すること:
 *  1. 再検索中（loading）も結果マップパネルと再検索ボタンが DOM に残り、マップ
 *     インスタンスは破棄・再作成されない。成功後も同一インスタンスのまま
 *     「検索結果」タブに留まり、結果が更新される。
 *  2. loading 中の2回目の押下は別の Overpass リクエストを発行しない（ガード）。
 *  3. 0件の状態でも、再検索中もマップが維持される（resultSearchArea 分岐）。
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within, cleanup, act } from '@testing-library/react'
import App from '../../../App'
import { clearCache } from '../../../utils/overpass'

const mockState = vi.hoisted(() => ({ api: null }))
vi.mock('maplibre-gl', async () => {
  const mod = await import('../../../test/maplibreMock')
  mockState.api = mod.createMapLibreMock()
  return mockState.api
})

vi.mock('../../../utils/resultThumbs', () => ({
  getCachedThumb: () => 'data:image/png;base64,AA==',
}))

const OVERPASS_ELEMENTS = [
  { type: 'node', id: 1001, lat: 34.85, lon: 135.5, tags: { name: 'テスト珈琲店', amenity: 'cafe', cuisine: 'coffee' } },
  { type: 'node', id: 1002, lat: 34.86, lon: 135.51, tags: { name: 'ラーメン屋テスト', amenity: 'restaurant', cuisine: 'ramen' } },
  { type: 'way', id: 2001, center: { lat: 34.87, lon: 135.52 }, tags: { name: 'テスト書店', shop: 'books' } },
]

let overpassCalls = []
// そのオーバーパス応答の elements（テストごとに差し替える。0件検証用に空配列も使う）
let overpassElements = OVERPASS_ELEMENTS
// { promise } ならそのプロミス解決まで応答を保留する（loading 中の観察用）
let overpassDeferred = null

function setupMatchMedia() {
  window.matchMedia = (query) => ({
    matches: true,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })
}

function setupFetchMock() {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, options) => {
    const u = String(url)
    if (u.includes('interpreter') || u.includes('sakura') || u.includes('overpass')) {
      const body = (options && options.body) || ''
      const q = new URLSearchParams(body).get('data') || body
      overpassCalls.push(q)
      if (overpassDeferred) {
        return {
          ok: true,
          status: 200,
          headers: new Map(),
          json: () => overpassDeferred.promise,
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
}

function navButtons() {
  return within(screen.getByRole('navigation', { name: 'モバイルナビゲーション' }))
}
function tabIsCurrent(label) {
  const btn = navButtons().getByRole('button', { name: label })
  return btn.getAttribute('aria-current') === 'page'
}
function getMapAreaSearchButton() {
  return within(screen.getByRole('region', { name: '目的から探す' })).getByRole('button', { name: 'この範囲で検索' })
}

const IT_TIMEOUT = 20000

/** 地図モードで検索を実行し、自動遷移後の「検索結果」タブで待つ */
async function searchAndGetToList() {
  window.history.replaceState(null, '', '/')
  render(<App />)
  fireEvent.click(screen.getByRole('tab', { name: '地図で検索' }))
  fireEvent.click(screen.getByRole('button', { name: '食べる' }))
  fireEvent.click(getMapAreaSearchButton())
  await waitFor(() => {
    expect(tabIsCurrent('検索結果')).toBe(true)
  }, { timeout: 10000 })
}

/** 一覧タブの結果マップ（ WorkspaceToolPanel の「マップ」）を開き、再検索ボタンを待つ */
async function openResultsMap() {
  fireEvent.click(screen.getByRole('button', { name: 'マップ' }))
  await waitFor(() => {
    expect(screen.getByRole('button', { name: 'このエリアで再検索' })).toBeTruthy()
  }, { timeout: 5000 })
}

const researchAreaButton = () => screen.getByRole('button', { name: 'このエリアで再検索' })

beforeEach(() => {
  setupMatchMedia()
  if (mockState.api) mockState.api.resetState()
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  overpassCalls = []
  overpassElements = OVERPASS_ELEMENTS
  overpassDeferred = null
  setupFetchMock()
  clearCache()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

describe('「このエリアで再検索」の結果マップ維持 (research-area-reload)', () => {
  it('再検索中もマップパネルが DOM に残り、成功後も同一インスタンスで「検索結果」タブに留まる', async () => {
    await searchAndGetToList()
    await openResultsMap()
    expect(overpassCalls).toHaveLength(1)

    // 結果マップのインスタンスを記録（修正前は loading で破棄され成功時に再作成される）
    const maps = mockState.api._state.maps
    const mapsBefore = maps.length
    const resultMap = maps[mapsBefore - 1]
    expect(mapsBefore).toBeGreaterThan(0)

    // 再検索リクエストを保留にして loading 中に観察する
    let resolveReSearch
    overpassDeferred = { promise: new Promise((res) => { resolveReSearch = res }) }
    fireEvent.click(researchAreaButton())
    await waitFor(() => expect(overpassCalls).toHaveLength(2), { timeout: 10000 })

    // loading 中: パネル・再検索ボタンが DOM に残り、マップインスタンスは破棄されていない
    // （修正前はここでパネルごとアンマウントされボタンが DOM から消えていた）
    expect(researchAreaButton()).toBeTruthy()
    expect(mockState.api._state.maps).toHaveLength(mapsBefore)
    expect(resultMap._removed).toBe(false)

    // 成功: 結果が更新され、「検索結果」タブに留まる
    await act(async () => {
      resolveReSearch({ version: 0.6, generator: 'Overpass API', osm3s: {}, elements: OVERPASS_ELEMENTS })
    })
    await waitFor(() => {
      expect(screen.getByText('3件見つかりました')).toBeTruthy()
    }, { timeout: 10000 })

    expect(tabIsCurrent('検索結果')).toBe(true)
    expect(tabIsCurrent('検索')).toBe(false)
    // マップは再作成されていない（新しい Map インスタンスが生まれていない）
    expect(mockState.api._state.maps).toHaveLength(mapsBefore)
    expect(resultMap._removed).toBe(false)
    // 再検索ボタンもそのまま残っている（連続して再検索できる）
    expect(researchAreaButton()).toBeTruthy()
  }, IT_TIMEOUT)

  it('loading 中の2回目の押下は別の Overpass リクエストを発行しない', async () => {
    await searchAndGetToList()
    await openResultsMap()
    expect(overpassCalls).toHaveLength(1)

    let resolveReSearch
    overpassDeferred = { promise: new Promise((res) => { resolveReSearch = res }) }
    fireEvent.click(researchAreaButton())
    await waitFor(() => expect(overpassCalls).toHaveLength(2), { timeout: 10000 })

    // loading 中にもう一度押す（useResearchArea の loading ガードで無効化されるはず）。
    // 修正前はボタン自体が DOM から消えていたため「存在する」こと自体が回帰確認になる。
    const btnDuringLoading = researchAreaButton()
    fireEvent.click(btnDuringLoading)
    await act(async () => { await new Promise((r) => setTimeout(r, 100)) })
    expect(overpassCalls).toHaveLength(2)

    // 保留中だった再検索を完了させる
    await act(async () => {
      resolveReSearch({ version: 0.6, generator: 'Overpass API', osm3s: {}, elements: OVERPASS_ELEMENTS })
    })
    await waitFor(() => {
      expect(screen.getByText('3件見つかりました')).toBeTruthy()
    }, { timeout: 10000 })
    // 2回目の押下でリクエストは増えていない
    expect(overpassCalls).toHaveLength(2)
    expect(tabIsCurrent('検索結果')).toBe(true)
  }, IT_TIMEOUT)

  it('0件の状態（検索済み範囲のみのマップ）でも、再検索中もマップが維持される', async () => {
    // 1回目の検索は0件を返す（resultSearchArea だけが残り、hasResults は false）
    overpassElements = []
    await searchAndGetToList()
    await openResultsMap()
    expect(overpassCalls).toHaveLength(1)
    // 0件の一覧が表示されている（件数表記と空案内の両方に「0件」が出る）
    expect(screen.getAllByText(/0件/).length).toBeGreaterThan(0)

    const maps = mockState.api._state.maps
    const mapsBefore = maps.length
    const resultMap = maps[mapsBefore - 1]

    let resolveReSearch
    overpassDeferred = { promise: new Promise((res) => { resolveReSearch = res }) }
    fireEvent.click(researchAreaButton())
    await waitFor(() => expect(overpassCalls).toHaveLength(2), { timeout: 10000 })

    // loading 中もパネルとボタンが残り、マップは破棄されていない
    expect(researchAreaButton()).toBeTruthy()
    expect(mockState.api._state.maps).toHaveLength(mapsBefore)
    expect(resultMap._removed).toBe(false)

    // 2回目の検索は3件を返す → 成功して結果が更新される
    overpassElements = OVERPASS_ELEMENTS
    await act(async () => {
      resolveReSearch({ version: 0.6, generator: 'Overpass API', osm3s: {}, elements: OVERPASS_ELEMENTS })
    })
    await waitFor(() => {
      expect(screen.getByText('3件見つかりました')).toBeTruthy()
    }, { timeout: 10000 })
    expect(tabIsCurrent('検索結果')).toBe(true)
    expect(mockState.api._state.maps).toHaveLength(mapsBefore)
    expect(resultMap._removed).toBe(false)
  }, IT_TIMEOUT)
})