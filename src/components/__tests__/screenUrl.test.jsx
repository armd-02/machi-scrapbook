// @vitest-environment jsdom
/**
 * (#80) 画面 ↔ URL同期（ブックマーク・戻る／進む）の統合テスト
 *
 * - 各画面（トップ / 一覧 / スクラップブック / その他）が view パラメータで区別され、
 *   画面切替でURLが追従する（pushState）。
 *   ※「くわしく探す」フォームビューは廃止され、検索タブは常に一般トップを表示する。
 *   view=form は無効値としてトップへフォールバックする（normalizeScreen）。
 * - view パラメータ付きURLを直接開くと対応する画面が表示される
 * - 戻る／進む（popstate）で画面を行き来できる
 * - PC 2ペインレイアウトとの共存（'memo' は PC では 'top' のエイリアス）
 *
 * MapLibre GLはWebGLが必要でjsdomでは初期化できないためモジュール全体をモックする。
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react'
import App from '../../App'

const mockState = vi.hoisted(() => ({ api: null }))
vi.mock('maplibre-gl', async () => {
  const mod = await import('../../test/maplibreMock')
  mockState.api = mod.createMapLibreMock()
  return mockState.api
})

// ===== matchMedia スタブ =====
let mediaMatches = true
function setupMatchMedia() {
  window.matchMedia = (query) => ({
    matches: mediaMatches,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })
}

// ===== fetch モック（本ファイルのテストでは検索実行しない） =====
function setupFetchMock() {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => ({
    ok: false,
    status: 404,
    headers: new Map(),
    json: async () => ({}),
  }))
}

// ===== ヘルパー =====
function renderApp(query = '') {
  window.history.replaceState(null, '', query ? `?${query}` : '/')
  render(<App />)
}

function viewParam() {
  return new URLSearchParams(window.location.search).get('view')
}

// 一般トップ表示の確認（「くわしく探す」フォームは廃止済みのため、
// トップ冒頭の説明テキストで確認する）
function expectTopView() {
  expect(screen.getByText('まちを探す。集める。共有する。')).toBeTruthy()
}

// 下部ナビ（モバイルナビゲーション）のタブをクリック
function navClick(label) {
  const nav = screen.getByRole('navigation', { name: 'モバイルナビゲーション' })
  fireEvent.click(within(nav).getByRole('button', { name: label }))
}

// 戻る／進むのシミュレーション: 履歴エントリのURLへ移動し popstate を送出する。
// （jsdom の history.back() は実ブラウザと挙動が異なることがあるため直接シミュレート）
function popTo(url) {
  window.history.replaceState(null, '', url)
  window.dispatchEvent(new window.PopStateEvent('popstate', { state: null }))
}

const IT_TIMEOUT = 15000

beforeEach(() => {
  setupMatchMedia()
  if (mockState.api) mockState.api.resetState()
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  setupFetchMock()
  window.history.replaceState(null, '', '/')
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  window.history.replaceState(null, '', '/')
})

// ======================================================================
// モバイル
// ======================================================================
describe('(#80) モバイル: 画面 ↔ URL同期', () => {
  beforeEach(() => {
    mediaMatches = true
    setupMatchMedia()
  })

  it('初期表示はトップ画面で、URLにviewパラメータはない', () => {
    renderApp()
    expect(viewParam()).toBeNull()
    // トップ画面（一般向けトップ）が表示されている
    expectTopView()
  })

  it('下部ナビでの画面切替にURLが追従する（top→memo→other→top）', async () => {
    renderApp()
    expect(viewParam()).toBeNull()

    navClick('スクラップブック')
    await waitFor(() => expect(viewParam()).toBe('memo'), { timeout: IT_TIMEOUT })
    expect(screen.getByRole('heading', { name: 'スクラップブック' })).toBeTruthy()

    navClick('その他')
    await waitFor(() => expect(viewParam()).toBe('other'), { timeout: IT_TIMEOUT })

    // 検索タブへ戻るとトップ（view なし）へ
    navClick('検索')
    await waitFor(() => expect(viewParam()).toBeNull(), { timeout: IT_TIMEOUT })
    expectTopView()
  }, IT_TIMEOUT)

  it('ヘッダーの「トップ画面に戻る」でトップへ戻り、viewがURLから消える', async () => {
    renderApp()
    navClick('スクラップブック')
    await waitFor(() => expect(viewParam()).toBe('memo'), { timeout: IT_TIMEOUT })

    fireEvent.click(screen.getByRole('button', { name: 'トップ画面に戻る' }))
    await waitFor(() => expect(viewParam()).toBeNull(), { timeout: IT_TIMEOUT })
    expectTopView()
  }, IT_TIMEOUT)

  it('viewパラメータ付きURLを直接開くと対応する画面が表示される', async () => {
    for (const [view, check] of [
      ['memo', () => screen.getByRole('heading', { name: 'スクラップブック' })],
      ['other', () => screen.getByRole('tablist', { name: 'その他の機能' })],
    ]) {
      cleanup()
      renderApp(`view=${view}`)
      await waitFor(check, { timeout: IT_TIMEOUT })
      // URLは書き換えられない
      expect(viewParam()).toBe(view)
    }
    // view=list を未検索で直接開いた場合は検索タブ（トップ）へ転送され、
    // URLの view も消える（行き止まりの空画面を出さない）
    cleanup()
    renderApp('view=list')
    await waitFor(() => expectTopView(), { timeout: IT_TIMEOUT })
    await waitFor(() => expect(viewParam()).toBeNull(), { timeout: IT_TIMEOUT })
  })

  it('戻る／進むで画面を行き来できる（popstate → 画面復元、URLは書き換えない）', async () => {
    renderApp()
    navClick('スクラップブック')
    await waitFor(() => expect(viewParam()).toBe('memo'), { timeout: IT_TIMEOUT })

    // back → エントリ0（view なし＝トップ）
    popTo('/')
    await waitFor(() => expect(viewParam()).toBeNull(), { timeout: IT_TIMEOUT })
    await waitFor(() => expectTopView(), { timeout: IT_TIMEOUT })

    // forward → ?view=memo（スクラップブック）
    popTo('/?view=memo')
    await waitFor(() => expect(viewParam()).toBe('memo'), { timeout: IT_TIMEOUT })
    await waitFor(() => expect(screen.getByRole('heading', { name: 'スクラップブック' })).toBeTruthy(), { timeout: IT_TIMEOUT })
  }, IT_TIMEOUT)
})

// ======================================================================
// PC（2ペイン）
// ======================================================================
describe('(#80) PC: 画面 ↔ URL同期（2ペイン）', () => {
  beforeEach(() => {
    mediaMatches = false
    setupMatchMedia()
  })

  // 右ペインの表示中かどうか（hidden 属性）
  function rightPaneVisible(testid) {
    const el = document.querySelector(`[data-testid="${testid}"]`)
    return el && !el.hidden
  }

  it('初期表示は2ペイン（左:トップ / 右:スクラップブック）で、URLにviewパラメータはない', async () => {
    renderApp()
    expect(viewParam()).toBeNull()
    // 左ペイン: 一般トップ（「指定した場所と種別で検索」ボタン）
    expect(screen.getByRole('button', { name: '指定した場所と種別で検索' })).toBeTruthy()
    // 右ペイン: スクラップブック（PCの既定）
    await waitFor(() => expect(rightPaneVisible('pc-right-memo')).toBe(true), { timeout: IT_TIMEOUT })
    expect(rightPaneVisible('pc-right-list')).toBe(false)
  }, IT_TIMEOUT)

  it('トップから右ペインを切替えるとURLが追従する（list→memo/top）', async () => {
    renderApp()
    // 既定（右:スクラップブック）はトップ画面＝view なし
    expect(viewParam()).toBeNull()

    // PCでは「一覧」ボタンは出ず、「検索結果」ボタンで右ペインに一覧を表示する
    navClick('検索結果')
    await waitFor(() => expect(viewParam()).toBe('list'), { timeout: IT_TIMEOUT })
    expect(rightPaneVisible('pc-right-list')).toBe(true)

    navClick('スクラップブック')
    // PC では「トップ+右:スクラップブック」＝トップ画面なので view は消える
    await waitFor(() => expect(viewParam()).toBeNull(), { timeout: IT_TIMEOUT })
    expect(rightPaneVisible('pc-right-memo')).toBe(true)
  }, IT_TIMEOUT)

  it('view=form のURLを開くとトップにフォールバックする（右ペインはスクラップブックのまま）', async () => {
    renderApp('view=form')
    // view=form は無効値 → 一般トップへフォールバック
    await waitFor(() => expectTopView(), { timeout: IT_TIMEOUT })
    // 右ペインは既定のスクラップブックのまま
    expect(rightPaneVisible('pc-right-memo')).toBe(true)
  }, IT_TIMEOUT)

  it('view=memo のURLを開くと右ペインのスクラップブックを表示し、URLは書き換えられない', async () => {
    renderApp('view=memo')
    // PC では 'memo' は 'top' のエイリアス（トップ+右:スクラップブック）
    await waitFor(() => {
      expectTopView()
      expect(rightPaneVisible('pc-right-memo')).toBe(true)
    }, { timeout: IT_TIMEOUT })
    // 同期エフェクトがURLを書き換えない（エイリアスでループを回避）
    expect(viewParam()).toBe('memo')
  }, IT_TIMEOUT)
})
