// @vitest-environment jsdom
/**
 * PCレイアウト（>=1024px）「地図で検索」: 「この範囲で検索」ボタン
 *
 * 旧PC専用レイアウト（SearchTabContent）は廃止され、PCはモバイルと同じシェル
 * （MobileShell）を中央寄せmax-widthコンテナ内で表示する。そのため本テストは
 * PC幅（matchMedia matches=false）でモバイル共通の検索タブ（MobileSearchTab）の
 * 「地図で検索」タブの地図検索ボタンを検証する。
 *
 * 固定する契約（旧PC版の回帰契約を新レイアウトへ引き継ぐ）:
 * - 「地図で検索」タブで押下すると「押下時点の地図表示範囲（getBounds）」で
 *   検索が実行される（#41方式）。初期表示範囲（モック既定 34.8,135.4,34.9,135.6）
 *   がクエリに反映される
 * - 地図を移動（moveend）した後の押下は、その時点の表示範囲で検索する
 * - 範囲が広すぎ（too_large）のときは検索は実行されない（ボタンは有効のまま、
 *   押下でクエリが発行されない）
 *
 * フッター配置（fullWidth版・固定フッター内）の検証は pcSearchFooterButton.test.jsx。
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import App from '../../App'
import { getMapInstance } from '../../hooks/useMapRef'

// MapLibre GLはWebGLが必要でjsdomでは初期化できないためモジュール全体をモックする。
const mockState = vi.hoisted(() => ({ api: null }))
vi.mock('maplibre-gl', async () => {
  const mod = await import('../../test/maplibreMock')
  mockState.api = mod.createMapLibreMock()
  return mockState.api
})

const overpassCalls = []

// municipalities.json のモックフィクスチャ（MunicipalitySearchがdata.municipalitiesを
// イテレーションするため、空データだとクラッシュする）
const MUNI_FIXTURE = {
  count: 1,
  municipalities: [
    { name: '高石市', code: '272078', prefecture: '大阪府', prefCode: '27', adminLevel: 8, bbox: { south: 34.78051, west: 135.55719, north: 34.97667, east: 135.67264 }, displayName: '高石市' }
  ]
}

class MockResizeObserver { observe() {} unobserve() {} disconnect() {} }
beforeEach(() => {
  overpassCalls.length = 0
  global.ResizeObserver = global.ResizeObserver || MockResizeObserver
  if (!window.matchMedia) {
    // matches: false → PC幅（>=1024px）: モバイルシェルをmax-widthコンテナ内で表示
    window.matchMedia = () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} })
  }
  if (mockState.api) mockState.api.resetState()
  window.history.replaceState(null, '', '/')

  global.fetch = vi.fn(async (url, options) => {
    const u = String(url)
    if (u.includes('interpreter')) {
      const body = options?.body || ''
      const query = String(body).replace(/^data=/, '').replace(/\+/g, ' ')
      overpassCalls.push(decodeURIComponent(query))
      return {
        ok: true,
        status: 200,
        headers: new Map(),
        json: async () => ({ version: 0.6, elements: [
          { type: 'node', id: 1, lat: 34.85, lon: 135.5, tags: { amenity: 'cafe', name: 'Test Cafe' } }
        ] })
      }
    }
    if (u.includes('municipalities.json')) {
      return { ok: true, status: 200, headers: new Map(), json: async () => MUNI_FIXTURE }
    }
    return { ok: true, json: async () => ({}) }
  })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  window.history.replaceState(null, '', '/')
})

const IT_TIMEOUT = 15000

// モックの地図は getBounds() が常に既定範囲を返す
const INITIAL_BOUNDS = '34.800000,135.400000,34.900000,135.600000'

// 「地図で検索」タブに切替（地図を表示し、タイル下のボタンが「この範囲で検索」になる）
function enterMapAreaTab() {
  fireEvent.click(screen.getByRole('tab', { name: '地図で検索' }))
}

describe('(回帰) PC地図モード: ページ開いた直後の検索ボタン', () => {
  it('入力なしでも「地図で検索」タブの「この範囲で検索」は押せる（地図ロード完了で検索可能）', async () => {
    render(<App />)
    enterMapAreaTab()

    // 地図インスタンスが登録される（MapViewのマウント後effect）
    await waitFor(() => {
      expect(getMapInstance()).toBeTruthy()
    }, { timeout: 5000 })

    // トップ表示ではボタンは検索中以外常に有効（no_bboxのまま無効なまま残らない —
    // 旧PC版のP0回帰の同一問題に対する新レイアウトでの保証）
    await waitFor(() => {
      const btn = screen.getByRole('button', { name: 'この範囲で検索' })
      expect(btn.hasAttribute('disabled')).toBe(false)
    }, { timeout: 5000 })
  }, IT_TIMEOUT)

  it('押下すると地図の初期表示範囲（getBounds）で検索が実行される（#41方式の維持）', async () => {
    render(<App />)
    enterMapAreaTab()

    // 地図のロード完了を待ち、ボタンが有効化される
    await waitFor(() => {
      const btn = screen.getByRole('button', { name: 'この範囲で検索' })
      expect(btn.hasAttribute('disabled')).toBe(false)
    }, { timeout: 5000 })

    // 入力（カテゴリ・キーワード）なしでボタンを押す
    fireEvent.click(screen.getByRole('button', { name: 'この範囲で検索' }))

    // 検索が実行され、クエリに地図の初期表示範囲（getBounds）が反映される
    await waitFor(() => expect(overpassCalls.length).toBe(1), { timeout: 5000 })
    expect(overpassCalls[0]).toContain(INITIAL_BOUNDS)
  }, IT_TIMEOUT)

  it('地図を移動（moveend）した後の押下は、その時点の表示範囲で検索する（getBoundsの押下時点評価）', async () => {
    render(<App />)
    enterMapAreaTab()

    // ボタン有効化を待つ
    await waitFor(() => {
      const btn = screen.getByRole('button', { name: 'この範囲で検索' })
      expect(btn.hasAttribute('disabled')).toBe(false)
    }, { timeout: 5000 })

    // 地図の表示範囲を変更（モックのboundsを別の範囲に書き換え）+ moveend発火
    const map = getMapInstance()
    const bounds = map.getBounds()
    bounds._southWest = { lat: 35.0, lng: 139.0 }
    bounds._northEast = { lat: 35.1, lng: 139.1 }
    await waitFor(() => {
      const btn = screen.getByRole('button', { name: 'この範囲で検索' })
      expect(btn.hasAttribute('disabled')).toBe(false)
    }, { timeout: 5000 })

    // 押下 → 変更後の表示範囲（35.0,139.0,35.1,139.1）で検索される
    fireEvent.click(screen.getByRole('button', { name: 'この範囲で検索' }))
    await waitFor(() => expect(overpassCalls.length).toBe(1), { timeout: 5000 })
    expect(overpassCalls[0]).toContain('35.000000,139.000000,35.100000,139.100000')
  }, IT_TIMEOUT)

  it('範囲が広すぎ（too_large）のときは検索は実行されない（ボタンは有効のまま、クエリが発行されない）', async () => {
    render(<App />)
    enterMapAreaTab()

    // 地図インスタンスの登録を待つ
    await waitFor(() => {
      expect(getMapInstance()).toBeTruthy()
    }, { timeout: 5000 })

    const map = getMapInstance()
    const bounds = map.getBounds()

    // 範囲を広すぎる大きさに書き換え（area > 40000 km²）+ moveend発火
    bounds._southWest = { lat: 30.0, lng: 130.0 }
    bounds._northEast = { lat: 40.0, lng: 140.0 }
    map.fire('moveend')

    // ボタンは有効のまま（トップ表示では無効化しない）
    expect(screen.getByRole('button', { name: 'この範囲で検索' }).hasAttribute('disabled')).toBe(false)
    // 「広すぎ」警告は「地図で検索」タブのAreaCardに出る（moveend後の再レンダリングを待つ）
    await waitFor(() => {
      expect(screen.getAllByText(/検索範囲が広すぎます/).length).toBeGreaterThanOrEqual(1)
    }, { timeout: 5000 })

    // 押下してもクエリは発行されない（too_largeバリデーションが機能）
    fireEvent.click(screen.getByRole('button', { name: 'この範囲で検索' }))
    await new Promise((r) => setTimeout(r, 300))
    expect(overpassCalls.length).toBe(0)
  }, IT_TIMEOUT)
})
