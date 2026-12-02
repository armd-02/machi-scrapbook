// @vitest-environment jsdom
/**
 * PCレイアウト（>=1024px）: 検索ボタンの配置（モバイル版との統一）
 *
 * 旧PC専用レイアウト（SearchTabContent）は廃止され、PCはモバイルと同じシェル
 * （MobileShell）を中央寄せmax-widthコンテナ内で表示する。検索タブ（MobileSearchTab）は
 * 常にトップ表示を表示し、検索ボタンは QuickTopTiles（スクロールエリアの外・常に視認可能）
 * に配置される。本ファイルはPC幅（matches=false）でトップ表示の検索ボタンの
 * 配置・ラベルを検証する。
 *
 * 固定する契約:
 * - 検索ボタンはスクロールエリアの外（QuickTopTiles）に常に表示される
 * - ラベルは「地図で検索」タブで「この範囲で検索」に、それ以外は
 *   「指定した場所と種別で検索」に切り替わる（モバイル版と同一規則）
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import App from '../../App'

// MapLibre GLはWebGLが必要でjsdomでは初期化できないためモジュール全体をモックする。
const mockState = vi.hoisted(() => ({ api: null }))
vi.mock('maplibre-gl', async () => {
  const mod = await import('../../test/maplibreMock')
  mockState.api = mod.createMapLibreMock()
  return mockState.api
})

class MockResizeObserver { observe() {} unobserve() {} disconnect() {} }
beforeEach(() => {
  global.ResizeObserver = global.ResizeObserver || MockResizeObserver
  if (!window.matchMedia) {
    // matches: false → PC幅（>=1024px）: モバイルシェルをmax-widthコンテナ内で表示
    window.matchMedia = () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} })
  }
  if (mockState.api) mockState.api.resetState()
  window.history.replaceState(null, '', '/')

  // municipalities.jsonには妥当なフィクスチャを返す（MunicipalitySearchの
  // data.municipalities 反復が空オブジェクトでクラッシュするのを防ぐ）。
  // それ以外のフェッチは空データで応答（検索実行はしない）。
  const MUNI_DATA = {
    count: 1,
    municipalities: [
      { name: '高槻市', code: '272078', prefecture: '大阪府', prefCode: '27', adminLevel: 8, osmId: 101, bbox: { south: 34.78051, west: 135.55719, north: 34.97667, east: 135.67264 }, displayName: '高槻市' }
    ]
  }
  global.fetch = vi.fn(async (url) => {
    const u = String(url)
    if (u.includes('municipalities.json')) {
      return { ok: true, json: async () => MUNI_DATA }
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

describe('PC: 検索ボタンの配置（トップ表示）', () => {
  it('トップ表示では「指定した場所と種別で検索」が常に表示される', async () => {
    render(<App />)

    // トップ表示（既定の「地名・施設から探す」タブ）で、検索ボタンが常に視認可能
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '指定した場所と種別で検索' })).toBeTruthy()
    }, { timeout: 5000 })
  }, IT_TIMEOUT)

  it('「地図で検索」タブではラベルが「この範囲で検索」に切り替わる', async () => {
    render(<App />)

    fireEvent.click(screen.getByRole('tab', { name: '地図で検索' }))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'この範囲で検索' })).toBeTruthy()
    }, { timeout: 5000 })
  }, IT_TIMEOUT)
})
