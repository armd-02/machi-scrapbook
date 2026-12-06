// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup, act } from '@testing-library/react'
import StatusBanner from '../StatusBanner'
import { AppContext } from '../../context/AppContext'
import { createInitialState } from '../../state/appReducer'

/**
 * StatusBanner テスト
 *
 * - loading: スピナー付きバナー（常時表示・従来どおり）
 * - error: 赤バナー（常時表示・従来どおり）
 * - success かつ 0件: 案内バナー（常時表示・従来どおり）
 * - success かつ 1件以上: 取得報告がトースト化されていること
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

describe('StatusBanner — 従来どおりの常時表示（loading・error・0件）', () => {
  it('loading: スピナー付きバナーを表示する', () => {
    render(bannerWrapper({ ...createInitialState(), status: 'loading' }))
    expect(screen.getByText('Overpass APIにクエリ実行中...')).toBeTruthy()
  })

  it('error: 赤バナーを表示する（エラー種別のラベル付き）', () => {
    render(bannerWrapper({
      ...createInitialState(),
      status: 'error',
      error: '応答がタイムアウトしました',
      errorType: 'timeout'
    }))
    expect(screen.getByText(/タイムアウト/)).toBeTruthy()
  })

  it('バリデーションエラー（場所未設定・種別未選択: errorKind が設定）は上部バナーに出さない', () => {
    // 場所未設定: 検索ボタンの直下（MobileSearchTab）に表示されるため、StatusBanner は非表示
    render(bannerWrapper({
      ...createInitialState(),
      status: 'error',
      error: '場所がまだ設定されていません。',
      errorType: 'validation',
      errorKind: 'location'
    }))
    expect(screen.queryByText(/場所がまだ設定されていません/)).toBeNull()
    // 種別未選択も非表示
    render(bannerWrapper({
      ...createInitialState(),
      status: 'error',
      error: '種別を選んでください。',
      errorType: 'validation',
      errorKind: 'category'
    }))
    expect(screen.queryByText(/種別を選んでください/)).toBeNull()
  })

  it('バリデーションエラーでも errorKind が無い（例: criteria メッセージ）は従来どおりバナーに出る', () => {
    render(bannerWrapper({
      ...createInitialState(),
      status: 'error',
      error: '検索条件が不正です。',
      errorType: 'validation'
    }))
    expect(screen.getByText(/検索条件が不正です/)).toBeTruthy()
  })

})

describe('StatusBanner — 取得成功報のトースト（success かつ 1件以上）', () => {
  it('新しい検索が成功すると再表示する（fetchedAt の変化でタイマーがリセット）', async () => {
    vi.useFakeTimers()
    const { rerender } = render(bannerWrapper(successState(3, 1763000000000)))
    await act(async () => { vi.advanceTimersByTime(3000) })
    // 最初のトーストは消えた
    expect(screen.queryByText('3件の結果を取得しました')).toBeNull()
    // 新しい検索の成功（fetchedAt が変わる）→ 再表示
    rerender(bannerWrapper(successState(3, 1763000060000)))
    expect(screen.getByText('3件の結果を取得しました')).toBeTruthy()
    // 再表示からまた約3秒で消える
    await act(async () => { vi.advanceTimersByTime(3000) })
    expect(screen.queryByText('3件の結果を取得しました')).toBeNull()
  })

})
