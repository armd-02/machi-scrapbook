// @vitest-environment jsdom
/**
 * (unsynced-indicator) 同期ボタンへの「未同期の変更」表示のテスト
 *
 * スクラップブック画面（MemochoSection の ScrapbookBar）と検索結果タブ
 * （MobileListTab）の両方の同期ボタンを検証する。
 *
 * 検証内容:
 * - 未同期フラグが立っている＋公開冊子があるとき、aria-label / title に
 *   「未同期の変更があります」が付き、ボタン内に小さな丸（ドット）が出る
 * - 公開冊子が無いとき、表示しない（aria-label / title / バッジとも従来どおり）
 * - 未同期フラグが無ければ表示しない（aria-label / title は「公開地図へ反映」）
 * - ボタンの無効化条件（公開冊子なし）は不変
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, act } from '@testing-library/react'
import MemochoSection from '../MemochoSection'
import MobileListTab from '../MobileListTab'
import { AppContext } from '../../../context/AppContext'
import { appReducer, createInitialState } from '../../../state/appReducer'
import { resetMemochoStore } from '../../../hooks/useMemocho'
import { resetScrapbooksStore } from '../../../hooks/useScrapbooks'
import { MEMOCHO_STORAGE_KEY } from '../../../utils/memocho'
import { SCRAPBOOKS_STORAGE_KEY } from '../../../utils/scrapbooks'
import { markUnsynced, clearUnsynced, resetUnsyncedState } from '../../../utils/unsyncedFlag'

vi.mock('../../../utils/mapCapture', () => ({
  captureMapImage: vi.fn(async () => 'data:image/jpeg;base64,QUJD'),
}))

const mockState = vi.hoisted(() => ({ api: null }))
vi.mock('maplibre-gl', async () => {
  const mod = await import('../../../test/maplibreMock')
  mockState.api = mod.createMapLibreMock()
  return mockState.api
})

function makeItem(overrides = {}) {
  return {
    type: 'node',
    id: 1001,
    name: 'テスト珈琲店',
    lat: 34.85,
    lon: 135.5,
    tags: { name: 'テスト珈琲店', amenity: 'cafe' },
    memo: '',
    addedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

const cafe = { type: 'node', id: 1, name: 'カフェA', tags: { amenity: 'cafe', name: 'カフェA' } }
const listPreActions = [
  { type: 'SET_SEARCH_SOURCE', payload: 'map' },
  { type: 'SET_RESULTS', payload: [cafe] },
  { type: 'SET_STATUS', payload: 'success' },
]

function MemoSectionHarness() {
  const [state, dispatch] = React.useReducer(appReducer, createInitialState())
  return (
    <AppContext.Provider value={{ state, dispatch }}>
      <MemochoSection />
    </AppContext.Provider>
  )
}

function ListHarness({ preActions }) {
  const [state, rawDispatch] = React.useReducer(
    appReducer,
    preActions,
    (acts) => acts.reduce((s, a) => appReducer(s, a), createInitialState())
  )
  return (
    <AppContext.Provider value={{ state, dispatch: rawDispatch }}>
      <MobileListTab />
    </AppContext.Provider>
  )
}

// 未同期ドット（同期ボタン内の小さな丸）を探す
const unsyncedDot = (button) => button.querySelector('.memo-unsynced-dot')

beforeEach(() => {
  localStorage.clear()
  resetMemochoStore()
  resetScrapbooksStore()
  resetUnsyncedState()
  if (mockState.api) mockState.api.resetState()
})

afterEach(() => {
  cleanup()
  localStorage.clear()
  resetMemochoStore()
  resetScrapbooksStore()
  resetUnsyncedState()
  vi.restoreAllMocks()
})

describe('スクラップブック画面の同期ボタン（unsynced-indicator）', () => {
  it('未同期フラグあり＋公開冊子ありで、未同期ドットと「未同期の変更があります」の aria-label / title が出る', () => {
    localStorage.setItem(SCRAPBOOKS_STORAGE_KEY, JSON.stringify([
      { id: 'default', name: 'デフォルト', public: true },
    ]))
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([makeItem({ bookId: 'default' })]))
    markUnsynced()
    render(<MemoSectionHarness />)

    const sync = screen.getByRole('button', { name: '未同期の変更があります。公開地図へ反映' })
    expect(sync.disabled).toBe(false)
    expect(sync.getAttribute('title')).toBe('未同期の変更があります。公開地図へ反映')
    const dot = unsyncedDot(sync)
    expect(dot).toBeTruthy()
    // 意味は aria-label / title で伝えるため、ドット自体は読み上げ対象外
    expect(dot.getAttribute('aria-hidden')).toBe('true')
    expect(dot.textContent).toBe('')
  })

  it('未同期フラグが無ければ表示しない（aria-label / title / ドットとも従来どおり）', () => {
    localStorage.setItem(SCRAPBOOKS_STORAGE_KEY, JSON.stringify([
      { id: 'default', name: 'デフォルト', public: true },
    ]))
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([makeItem({ bookId: 'default' })]))
    render(<MemoSectionHarness />)

    const sync = screen.getByRole('button', { name: '公開地図へ反映' })
    expect(sync.disabled).toBe(false)
    expect(sync.getAttribute('title')).toBe('公開地図へ反映')
    expect(unsyncedDot(sync)).toBeNull()
  })

  it('公開冊子が無いとき、未同期フラグが立っていても表示しない（無効化条件は不変）', () => {
    localStorage.setItem(SCRAPBOOKS_STORAGE_KEY, JSON.stringify([
      { id: 'default', name: 'デフォルト' },
    ]))
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([makeItem()]))
    markUnsynced()
    render(<MemoSectionHarness />)

    const sync = screen.getByRole('button', { name: '公開地図へ反映' })
    expect(sync.disabled).toBe(true)
    expect(unsyncedDot(sync)).toBeNull()
    expect(screen.queryByRole('button', { name: /未同期の変更/ })).toBeNull()
  })
})

describe('検索結果タブの同期ボタン（unsynced-indicator）', () => {
  it('未同期フラグあり＋公開冊子ありで、未同期ドットと「未同期の変更があります」の aria-label / title が出る', () => {
    localStorage.setItem(SCRAPBOOKS_STORAGE_KEY, JSON.stringify([
      { id: 'pub', name: '公開冊子', public: true },
    ]))
    markUnsynced()
    render(<ListHarness preActions={listPreActions} />)

    const sync = screen.getByRole('button', { name: '未同期の変更があります。公開地図へ反映' })
    expect(sync.disabled).toBe(false)
    expect(sync.getAttribute('title')).toBe('未同期の変更があります。公開地図へ反映')
    const dot = unsyncedDot(sync)
    expect(dot).toBeTruthy()
    expect(dot.getAttribute('aria-hidden')).toBe('true')
    expect(dot.textContent).toBe('')
  })

  it('未同期フラグが無ければ表示しない（aria-label / title は「公開地図へ反映」）', () => {
    localStorage.setItem(SCRAPBOOKS_STORAGE_KEY, JSON.stringify([
      { id: 'pub', name: '公開冊子', public: true },
    ]))
    render(<ListHarness preActions={listPreActions} />)

    const sync = screen.getByRole('button', { name: '公開地図へ反映' })
    expect(sync.disabled).toBe(false)
    expect(sync.getAttribute('title')).toBe('公開地図へ反映')
    expect(unsyncedDot(sync)).toBeNull()
  })

  it('公開冊子が無いとき、未同期フラグが立っていても表示しない（無効化条件は不変）', () => {
    localStorage.setItem(SCRAPBOOKS_STORAGE_KEY, JSON.stringify([
      { id: 'secret', name: '非公開冊子' },
    ]))
    markUnsynced()
    render(<ListHarness preActions={listPreActions} />)

    const sync = screen.getByRole('button', { name: '公開地図へ反映' })
    expect(sync.disabled).toBe(true)
    expect(sync.getAttribute('title')).toBe('公開冊子がありません')
    expect(unsyncedDot(sync)).toBeNull()
  })

  it('フラグを下ろすと（同期成功を再現）未同期ドットと aria-label が消える', () => {
    localStorage.setItem(SCRAPBOOKS_STORAGE_KEY, JSON.stringify([
      { id: 'pub', name: '公開冊子', public: true },
    ]))
    markUnsynced()
    const view = render(<ListHarness preActions={listPreActions} />)
    expect(view.container.querySelector('button[aria-label="未同期の変更があります。公開地図へ反映"]')).toBeTruthy()
    expect(view.container.querySelector('.memo-unsynced-dot')).toBeTruthy()

    act(() => { clearUnsynced() })
    expect(view.container.querySelector('button[aria-label="未同期の変更があります。公開地図へ反映"]')).toBeNull()
    expect(view.container.querySelector('.memo-unsynced-dot')).toBeNull()
    expect(view.container.querySelector('button[aria-label="公開地図へ反映"]')).toBeTruthy()
  })
})