// @vitest-environment jsdom
/**
 * 再現テスト: 場所入力検索で前回の地図検索範囲が使われる不具合（ユーザー報告 2026-12-18）
 *
 * 症状: 「地図で検索」で検索した後、「地名・施設で探す」に場所（例: 呉）を入力して
 * 種別検索すると、結果が前回の地図検索の範囲のままになる（入力した場所で検索されていない）。
 *
 * 期待: 2回目（場所入力側）の検索範囲は、その検索方法で確定した場所（地名検索の
 * geocode結果）のものになる。前回の地図検索範囲を引き継がない。
 *
 * テストハーネスは MobileSearchTabMunicipality.test.jsx と同じ（maplibre-gl モック・
 * fetch モック・モバイルビューポート固定）。
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react'
import App from '../../../App'
import { clearCache } from '../../../utils/overpass'

const mockState = vi.hoisted(() => ({ api: null }))
vi.mock('maplibre-gl', async () => {
  const mod = await import('../../../test/maplibreMock')
  mockState.api = mod.createMapLibreMock()
  return mockState.api
})

// ===== テスト用データ（MobileSearchTabMunicipality.test.jsx と同じfixture） =====
const MUNI_DATA = {
  municipalities: [
    { code: '271000', prefCode: '27', prefecture: '大阪府', name: '東大阪市', adminLevel: 8, bbox: { south: 34.56, west: 135.34, north: 34.72, east: 135.52 } },
    { code: '27109', prefCode: '27', prefecture: '大阪府', name: '大阪市', adminLevel: 7, bbox: { south: 34.56, west: 135.34, north: 34.72, east: 135.52 }, displayName: '大阪市（都府県）' },
  ]
}

const OVERPASS_ELEMENTS = [
  { type: 'node', id: 1001, lat: 34.695, lon: 135.495, tags: { name: 'テスト珈琲店', amenity: 'cafe', cuisine: 'coffee' } },
]

// Nominatim応答行（「梅田」の単一候補）
const UEDA_ROW = {
  lat: '34.700000',
  lon: '135.500000',
  display_name: '大阪府大阪市北区梅田1丁目',
  name: '梅田',
  type: 'suburb',
  boundingbox: ['34.69', '34.71', '135.49', '135.51'],
  address: { state: '大阪府', county: '北区', city: '大阪市' },
}

let overpassCalls = []

beforeEach(() => {
  window.matchMedia = (query) => ({
    matches: true,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })
  if (mockState.api) mockState.api.resetState()
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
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
  overpassCalls = []

  const mockFetch = vi.fn(async (url, options = {}) => {
    const u = String(url)
    if (u.includes('municipalities.json')) {
      return { ok: true, status: 200, headers: new Map(), json: async () => MUNI_DATA }
    }
    if (u.includes('nominatim')) {
      return { ok: true, status: 200, headers: new Map(), json: async () => [UEDA_ROW] }
    }
    if (u.includes('interpreter') || u.includes('sakura') || u.includes('overpass')) {
      const body = options.body || ''
      const q = new URLSearchParams(body).get('data') || body
      overpassCalls.push(q)
      if (q.includes('nwr["name"~')) {
        return {
          ok: true, status: 200, headers: new Map(),
          json: async () => ({ version: 0.6, generator: 'Overpass API', osm3s: {}, elements: [] }),
        }
      }
      return {
        ok: true, status: 200, headers: new Map(),
        json: async () => ({ version: 0.6, generator: 'Overpass API', osm3s: {}, elements: OVERPASS_ELEMENTS }),
      }
    }
    return { ok: false, status: 404, headers: new Map(), json: async () => ({}) }
  })
  vi.spyOn(globalThis, 'fetch').mockImplementation(mockFetch)
  clearCache()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  window.history.replaceState(null, '', '/')
})

function renderApp() {
  window.history.replaceState(null, '', '/')
  return render(<App />)
}

function getSection() {
  return screen.getByRole('region', { name: '場所の指定' })
}

function getTab(section, name) {
  return within(section).getByRole('tab', { name })
}

function getPlaceInput() {
  return within(screen.getByRole('region', { name: 'どこで探すか' })).getByPlaceholderText('地名・駅名（例: 大阪駅）')
}

function navButtons() {
  return within(screen.getByRole('navigation', { name: 'モバイルナビゲーション' }))
}

// 地名検索（geocode）を伴わない実検索クエリのみを取り出す
function realSearchQueries() {
  return overpassCalls.filter((q) => !q.includes('nwr["name"~'))
}

const IT_TIMEOUT = 15000

describe('場所入力検索で前回の地図検索範囲が使われる不具合（再現テスト）', () => {
  it('場所確定 → 地図で検索 → 場所タブに戻る → 種別検索: 前回の地図範囲ではなく場所確定範囲で検索される', async () => {
    renderApp()

    const section = getSection()

    // ===== 場所を確定する（梅田・地名検索） =====
    fireEvent.change(getPlaceInput(), { target: { value: '梅田' } })
    fireEvent.click(screen.getByRole('button', { name: '地名検索' }))
    await waitFor(() => {
      expect(getPlaceInput().className).toContain('border-green-500')
    }, { timeout: 8000 })

    // ===== 「地図で検索」で検索（mock地図の表示範囲 34.8,135.4,34.9,135.6） =====
    fireEvent.click(getTab(section, '地図で検索'))
    fireEvent.click(within(screen.getByRole('region', { name: '目的から探す' })).getByRole('button', { name: 'この範囲で検索' }))
    await waitFor(() => {
      expect(realSearchQueries()).toHaveLength(1)
    }, { timeout: 8000 })
    expect(realSearchQueries()[0]).toContain('34.800000,135.400000,34.900000,135.600000')

    // 検索成功で一覧タブへ自動切替されるため、「検索」タブへ戻る
    await waitFor(() => {
      expect(navButtons().getByRole('button', { name: '検索結果' }).getAttribute('aria-current')).toBe('page')
    }, { timeout: 8000 })
    fireEvent.click(navButtons().getByRole('button', { name: '検索' }))

    // ===== 場所タブへ戻り、種別を選んで検索 =====
    fireEvent.click(getTab(section, '地名・施設で探す'))
    // 地図検索後は「梅田が確定済み」状態（緑）であってはならない
    // （state.bbox は地図検索範囲に変わっており、確定場所の範囲ではなくなるため）
    await waitFor(() => {
      expect(getPlaceInput().className).not.toContain('border-green-500')
    }, { timeout: 8000 })

    // 場所を再確定する（「地名検索」でgeocodeされ、梅田の範囲が確定範囲になること）
    fireEvent.click(screen.getByRole('button', { name: '地名検索' }))
    await waitFor(() => {
      expect(getPlaceInput().className).toContain('border-green-500')
    }, { timeout: 8000 })

    fireEvent.click(screen.getByRole('button', { name: '食べる' }))
    fireEvent.click(within(screen.getByRole('region', { name: '目的から探す' })).getByRole('button', { name: '指定した場所と種別で検索' }))

    await waitFor(() => {
      expect(realSearchQueries()).toHaveLength(2)
    }, { timeout: 8000 })
    const q2 = realSearchQueries()[1]
    // 前回の地図検索範囲を使っていないこと
    expect(q2).not.toContain('34.800000,135.400000,34.900000,135.600000')
    // 再確定した場所（梅田 34.7, 135.5 の周辺）の範囲で検索されていること
    expect(q2).toContain('around:1000,34.700000,135.500000')
  }, IT_TIMEOUT)

  it('地図で検索 → 地名入力で場所確定 → 種別検索: 2回目の検索範囲は入力した場所のものになる', async () => {
    renderApp()

    const section = getSection()

    // ===== 1回目: 「地図で検索」で検索（mock地図の表示範囲 34.8,135.4,34.9,135.6） =====
    fireEvent.click(getTab(section, '地図で検索'))
    fireEvent.click(within(screen.getByRole('region', { name: '目的から探す' })).getByRole('button', { name: 'この範囲で検索' }))
    await waitFor(() => {
      expect(realSearchQueries()).toHaveLength(1)
    }, { timeout: 8000 })
    expect(realSearchQueries()[0]).toContain('34.800000,135.400000,34.900000,135.600000')

    // 検索成功で一覧タブへ自動切替されるため、「検索」タブへ戻る
    await waitFor(() => {
      expect(navButtons().getByRole('button', { name: '検索結果' }).getAttribute('aria-current')).toBe('page')
    }, { timeout: 8000 })
    fireEvent.click(navButtons().getByRole('button', { name: '検索' }))

    // ===== 2回目: 「地名・施設で探す」に場所を入力して確定し、種別検索 =====
    fireEvent.click(getTab(section, '地名・施設で探す'))
    fireEvent.change(getPlaceInput(), { target: { value: '梅田' } })
    fireEvent.click(screen.getByRole('button', { name: '地名検索' }))
    // 場所が確定する（入力欄が緑）
    await waitFor(() => {
      expect(getPlaceInput().className).toContain('border-green-500')
    }, { timeout: 8000 })

    // 種別タイルを選択して検索
    fireEvent.click(screen.getByRole('button', { name: '食べる' }))
    fireEvent.click(within(screen.getByRole('region', { name: '目的から探す' })).getByRole('button', { name: '指定した場所と種別で検索' }))

    // 2回目の実検索クエリが発行される
    await waitFor(() => {
      expect(realSearchQueries()).toHaveLength(2)
    }, { timeout: 8000 })
    const q2 = realSearchQueries()[1]
    // 前回の地図検索範囲（mock地図のbbox）を使っていないこと
    expect(q2).not.toContain('34.800000,135.400000,34.900000,135.600000')
    // 入力して確定した場所（梅田 34.7, 135.5 の周辺）の範囲で検索されていること
    expect(q2).toContain('around:1000,34.700000,135.500000')
  }, IT_TIMEOUT)
})