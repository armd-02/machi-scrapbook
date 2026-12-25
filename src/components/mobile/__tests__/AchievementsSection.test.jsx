// @vitest-environment jsdom
/**
 * 実績セクション（AchievementsSection）のテスト。
 * データは achievementStore（サーバーが正）由来のため、fetch をモックして
 * ログインセッションを用意 → refreshAchievementsFromServer → 描画を確認する。
 * - 未ログイン: ログインを促す案内のみ（一覧なし）
 * - 取得失敗: 空一覧＋インラインエラー（role="alert"）
 * - ログイン済み: 解放済みカード（新しい順）・件数・市町村件数・未解放リスト
 * - store 更新（メモ追加での自動記録）が購読経由で反映される
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, renderHook, act, cleanup } from '@testing-library/react'
import AchievementsSection from '../AchievementsSection'
import {
  refreshAchievementsFromServer,
  resetAchievementStore,
  ACHIEVEMENT_FETCH_ERROR_MESSAGE,
} from '../../../utils/achievementStore'
import { MUNICIPALITY_PREFIX } from '../../../utils/achievements'
import { resetMemochoStore, useMemocho } from '../../../hooks/useMemocho'
import { resetScrapbooksStore } from '../../../hooks/useScrapbooks'

const BEARER = 'a'.repeat(64)

let fetchMock

function seedLoginSession() {
  sessionStorage.setItem('machi-cmm-session-v1', JSON.stringify({
    token: BEARER,
    userid: 'user1',
    osm_id: 12,
    expiresAt: Date.now() + 3600_000,
  }))
}

function respondWithAchievements(achievements) {
  fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ achievements }) })
}

/** ログイン済みでサーバー記録を読み込み終える（ready） */
async function loginAndLoad(achievements) {
  seedLoginSession()
  respondWithAchievements(achievements)
  await act(async () => {
    await refreshAchievementsFromServer()
  })
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  resetMemochoStore()
  resetScrapbooksStore()
  resetAchievementStore()
  fetchMock = vi.fn(() => Promise.resolve({ ok: true, status: 200, json: async () => ({ achievements: {} }) }))
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  localStorage.clear()
  sessionStorage.clear()
  resetMemochoStore()
  resetScrapbooksStore()
  resetAchievementStore()
})

describe('未ログイン・取得失敗', () => {
  it('読み込み中（初期状態）は見出しのみで一覧・案内はまだない', () => {
    render(<AchievementsSection />)
    expect(screen.getByTestId('achievements-section')).toBeTruthy()
    expect(screen.queryByTestId('achievements-count')).toBeNull()
    expect(screen.queryByTestId('achievements-login-prompt')).toBeNull()
    expect(screen.queryByTestId('achievements-error')).toBeNull()
  })

  it('未ログインではログインを促す案内を表示し、一覧は出さない', async () => {
    await act(async () => {
      await refreshAchievementsFromServer() // logged-out
    })
    render(<AchievementsSection />)
    expect(screen.getByTestId('achievements-login-prompt')).toBeTruthy()
    expect(screen.queryByTestId('achievements-count')).toBeNull()
    // 未解放リスト（data-locked）も出さない
    expect(document.querySelectorAll('[data-locked]').length).toBe(0)
  })

  it('取得失敗では空一覧＋インラインエラー（role="alert"）を出す', async () => {
    seedLoginSession()
    fetchMock.mockResolvedValue({ ok: false, status: 500, json: async () => ({ error: 'サーバーエラーが発生しました' }) })
    await act(async () => {
      await refreshAchievementsFromServer()
    })
    render(<AchievementsSection />)
    const alert = screen.getByTestId('achievements-error')
    expect(alert.getAttribute('role')).toBe('alert')
    expect(alert.textContent).toBe(ACHIEVEMENT_FETCH_ERROR_MESSAGE)
    expect(screen.queryByTestId('achievements-count')).toBeNull()
    expect(document.querySelectorAll('[data-locked]').length).toBe(0)
  })
})

describe('ログイン済み（ready）', () => {
  it('サーバー記録が空なら 0件解放＋未解放リスト', async () => {
    await loginAndLoad({})
    render(<AchievementsSection />)
    expect(screen.getByTestId('achievements-count').textContent).toBe('0件解放')
    expect(screen.queryByTestId('achievements-muni-count')).toBeNull()
    // 固定実績（市町村テンプレ除く）が未解放として並ぶ
    expect(document.querySelectorAll('[data-locked]').length).toBeGreaterThan(0)
  })

  it('解放済みカードは解放日の新しい順。件数と市町村件数を表示', async () => {
    await loginAndLoad({
      'first-memo': { unlockedAt: '2026-01-01T00:00:00.000Z' },
      'first-book': { unlockedAt: '2026-03-01T00:00:00.000Z' },
      [`${MUNICIPALITY_PREFIX}宇治市`]: { unlockedAt: '2026-02-01T00:00:00.000Z' },
    })
    render(<AchievementsSection />)
    expect(screen.getByTestId('achievements-count').textContent).toBe('3件解放')
    expect(screen.getByTestId('achievements-muni-count').textContent).toContain('市町村 1件')

    // 解放済みカードが新しい順（3月 → 2月 → 1月）に並ぶ
    const names = screen.getAllByTestId('achievements-section')
      .flatMap((s) => Array.from(s.querySelectorAll('li')))
      .map((li) => li.textContent)
      .filter((t) => t.includes('解放'))
    expect(names[0]).toContain('はじめての冊子')
    expect(names[1]).toContain('〈宇治市〉ではじめてのメモ')
    expect(names[2]).toContain('はじめてのメモ')
  })

  it('解放済み実績は未解放リストに出さない', async () => {
    await loginAndLoad({ 'first-memo': { unlockedAt: '2026-01-01T00:00:00.000Z' } })
    render(<AchievementsSection />)
    const text = screen.getByTestId('achievements-section').textContent
    expect(text).toContain('はじめてのメモ')
    expect(document.querySelectorAll('[data-locked]').length).toBeGreaterThan(0)
    // 「はじめてのメモ」のカードには data-locked がない
    const card = screen.getByText('はじめてのメモ').closest('li')
    expect(card.getAttribute('data-locked')).toBeNull()
  })
})

describe('ストア更新の購読反映', () => {
  it('メモ追加による自動記録が一覧に反映される', async () => {
    await loginAndLoad({})
    render(<AchievementsSection />)
    expect(screen.getByTestId('achievements-count').textContent).toBe('0件解放')

    const { result } = renderHook(() => useMemocho())
    act(() => {
      result.current.add({
        type: 'node', id: 1001, lat: 34.85, lon: 135.5,
        tags: { name: 'テスト珈琲店', amenity: 'cafe', 'addr:city': '宇治市' },
      })
    })
    // 自動記録（first-memo＋市町村実績）が反映され、市町村件数も出る
    expect(screen.getByTestId('achievements-count').textContent).toBe('2件解放')
    expect(screen.getByTestId('achievements-muni-count').textContent).toContain('市町村 1件')
    expect(screen.getByText('はじめてのメモ')).toBeTruthy()
    expect(screen.getByText('〈宇治市〉ではじめてのメモ')).toBeTruthy()
  })
})
