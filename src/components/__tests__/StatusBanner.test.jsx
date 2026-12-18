// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup, act } from '@testing-library/react'
import StatusBanner from '../StatusBanner'
import { AppContext } from '../../context/AppContext'
import { createInitialState } from '../../state/appReducer'

/**
 * StatusBanner テスト（メッセージ表示2種類統一後の仕様）
 *
 * StatusBanner は「検索成功の一時通知（トースト）」だけのコンポーネント:
 * - loading・error・0件: 何も出さない（上部バナーは廃止。
 *   エラーは LocationSearchBlock のその場表示、0件は結果欄の
 *   「見つかりませんでした。」、検索中は検索ボタンの「検索中…」）
 * - success かつ 1件以上: 「N件見つかりました」のトースト
 *   - fixed 配置・pointer-events: none（操作を妨げない）
 *   - 約3秒で自動的に消える（fake timers で検証）
 *   - 新しい検索の成功（fetchedAt の変化）で再表示される
 */

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function bannerWrapper(state) {
  return (
    <AppContext.Provider value={{ state, dispatch: vi.fn() }}>
      <StatusBanner />
    </AppContext.Provider>
  )
}

function successState(count = 3, fetchedAt = 1763000000000, meta = {}) {
  return {
    status: 'success',
    results: Array.from({ length: count }, (_, i) => ({
      type: 'node',
      id: i + 1,
      tags: { amenity: 'cafe', name: `カフェ${i + 1}` }
    })),
    fetchMeta: { fetchedAt, endpoint: 'armd-01', ...meta }
  }
}

describe('StatusBanner — 廃止された上部バナー（何も出さない）', () => {
  it('loading: 何も表示しない（検索中は検索ボタンの「検索中…」だけで伝える）', () => {
    render(bannerWrapper({ ...createInitialState(), status: 'loading' }))
    expect(document.body.textContent).toBe('')
  })

  it('error: 何も表示しない（エラーは LocationSearchBlock のその場表示）', () => {
    render(bannerWrapper({
      ...createInitialState(),
      status: 'error',
      error: '応答がタイムアウトしました',
      errorType: 'timeout'
    }))
    expect(document.body.textContent).toBe('')
  })

  it('success かつ 0件: 何も表示しない（0件は結果欄の「見つかりませんでした。」）', () => {
    render(bannerWrapper({ ...createInitialState(), ...successState(0) }))
    expect(document.body.textContent).toBe('')
  })

  it('success だが results が未設定でも何も表示しない', () => {
    render(bannerWrapper({ ...createInitialState(), status: 'success' }))
    expect(document.body.textContent).toBe('')
  })
})

describe('StatusBanner — 取得成功報のトースト（success かつ 1件以上）', () => {
  it('「N件見つかりました」のトーストを表示する（取得時刻・キャッシュ・接続先は出さない）', async () => {
    vi.useFakeTimers()
    render(bannerWrapper(successState(3, 1763000000000, {
      cached: true,
      endpoint: 'armd-01'
    })))
    expect(screen.getByText('3件見つかりました')).toBeTruthy()
    // 取得時刻・キャッシュ・接続先（エンドポイント）の表示はない
    expect(document.body.textContent).not.toContain('取得:')
    expect(document.body.textContent).not.toContain('キャッシュ')
    expect(document.body.textContent).not.toContain('armd-01')
    // 約3秒で自動的に消える
    await act(async () => { vi.advanceTimersByTime(3000) })
    expect(screen.queryByText('3件見つかりました')).toBeNull()
  })

  it('新しい検索が成功すると再表示する（fetchedAt の変化でタイマーがリセット）', async () => {
    vi.useFakeTimers()
    const { rerender } = render(bannerWrapper(successState(3, 1763000000000)))
    await act(async () => { vi.advanceTimersByTime(3000) })
    // 最初のトーストは消えた
    expect(screen.queryByText('3件見つかりました')).toBeNull()
    // 新しい検索の成功（fetchedAt が変わる）→ 再表示
    rerender(bannerWrapper(successState(3, 1763000060000)))
    expect(screen.getByText('3件見つかりました')).toBeTruthy()
    // 再表示からまた約3秒で消える
    await act(async () => { vi.advanceTimersByTime(3000) })
    expect(screen.queryByText('3件見つかりました')).toBeNull()
  })

})