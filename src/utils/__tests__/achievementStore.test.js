// @vitest-environment jsdom
/**
 * 実績ストア（achievementStore.js）のテスト。
 * - refreshAchievementsFromServer: 未ログイン（logged-out）・成功（ready）・
 *   取得失敗（error＋空記録＋インラインエラー用メッセージ）
 * - recordAchievement / deriveAchievements: logged-in の ready 時のみ記録し、
 *   新規分を POST する（既存は上書きしない・不正 id は記録しない）
 * - 未ログインでは一切の記録・POST を行わない
 * - subscribeAchievements の購読・解除
 * - 操作側（useMemocho / useScrapbooks）からの自動記録の配線
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { renderHook, act, cleanup } from '@testing-library/react'
import {
  refreshAchievementsFromServer,
  recordAchievement,
  deriveAchievements,
  getAchievementState,
  subscribeAchievements,
  resetAchievementStore,
  ACHIEVEMENT_FETCH_ERROR_MESSAGE,
} from '../achievementStore'
import { MUNICIPALITY_PREFIX } from '../achievements'
import { resetMemochoStore, useMemocho } from '../../hooks/useMemocho'
import { resetScrapbooksStore, useScrapbooks } from '../../hooks/useScrapbooks'

const BEARER = 'a'.repeat(64)

/** ログインセッションを sessionStorage に用意する（cmmOsmSession の復元条件を満たす形） */
function seedLoginSession() {
  sessionStorage.setItem('machi-cmm-session-v1', JSON.stringify({
    token: BEARER,
    userid: 'user1',
    osm_id: 12,
    expiresAt: Date.now() + 3600_000,
  }))
}

let fetchMock

/** サーバーの実績記録レスポンス（GET/POST 共通） */
function respondWithAchievements(achievements) {
  fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ achievements }) })
}

/** POST リクエストの本文（achievements マップ）を全部返す */
function postedBatches() {
  return fetchMock.mock.calls
    .filter(([, init]) => init?.method === 'POST')
    .map(([, init]) => JSON.parse(init.body).achievements)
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

describe('refreshAchievementsFromServer', () => {
  it('未ログインなら logged-out になり、サーバーには行かない', async () => {
    const ok = await refreshAchievementsFromServer()
    expect(ok).toBe(false)
    expect(getAchievementState()).toEqual({
      status: 'logged-out', records: {}, error: null,
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('ログイン済みなら GET して ready になる（Bearer 付き）', async () => {
    seedLoginSession()
    respondWithAchievements({ 'first-memo': { unlockedAt: '2026-01-01T00:00:00.000Z' } })
    const ok = await refreshAchievementsFromServer()
    expect(ok).toBe(true)
    expect(getAchievementState()).toEqual({
      status: 'ready',
      records: { 'first-memo': { unlockedAt: '2026-01-01T00:00:00.000Z' } },
      error: null,
    })
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toContain('achievements.php')
    expect(init.method).toBe('GET')
    expect(init.headers.Authorization).toBe(`Bearer ${BEARER}`)
  })

  it('取得失敗なら error ＋空記録（一覧は空表示）で、記録もできない', async () => {
    seedLoginSession()
    fetchMock.mockResolvedValue({ ok: false, status: 500, json: async () => ({ error: 'サーバーエラーが発生しました' }) })
    const ok = await refreshAchievementsFromServer()
    expect(ok).toBe(false)
    expect(getAchievementState()).toEqual({
      status: 'error',
      records: {},
      error: ACHIEVEMENT_FETCH_ERROR_MESSAGE,
    })
    expect(recordAchievement('first-memo')).toBe(false)
    expect(deriveAchievements({ memoItems: [{ type: 'node', id: 1, addedAt: null }] })).toEqual({})
    expect(postedBatches()).toEqual([])
  })
})

describe('recordAchievement', () => {
  it('サーバー未取得（loading 初期状態）でも未ログインと同じく記録しない', () => {
    expect(getAchievementState().status).toBe('loading')
    expect(recordAchievement('first-memo')).toBe(false)
    expect(postedBatches()).toEqual([])
  })

  it('ready なら新規記録して POST する（現在時刻の unlockedAt）', async () => {
    seedLoginSession()
    respondWithAchievements({})
    await refreshAchievementsFromServer()
    const before = Date.now()
    expect(recordAchievement('first-delete')).toBe(true)
    const entry = getAchievementState().records['first-delete']
    expect(entry).toBeDefined()
    const at = Date.parse(entry.unlockedAt)
    expect(at).toBeGreaterThanOrEqual(before)
    expect(at).toBeLessThanOrEqual(Date.now())
    // POST は Bearer 付きで、新規1件だけ载る
    await vi.waitFor(() => expect(postedBatches().length).toBe(1))
    const [url, init] = fetchMock.mock.calls.find(([, i]) => i.method === 'POST')
    expect(url).toContain('achievements.php')
    expect(init.headers.Authorization).toBe(`Bearer ${BEARER}`)
    expect(Object.keys(postedBatches()[0])).toEqual(['first-delete'])
  })

  it('既存の実績は上書きしない（2回目は false・POST もしない）', async () => {
    seedLoginSession()
    respondWithAchievements({ 'first-memo': { unlockedAt: '2020-01-01T00:00:00.000Z' } })
    await refreshAchievementsFromServer()
    expect(recordAchievement('first-memo')).toBe(false)
    expect(getAchievementState().records['first-memo'].unlockedAt).toBe('2020-01-01T00:00:00.000Z')
    await Promise.resolve()
    expect(postedBatches()).toEqual([])
  })

  it('不正な id（空文字・非文字列）では何も記録しない', async () => {
    seedLoginSession()
    await refreshAchievementsFromServer()
    expect(recordAchievement('')).toBe(false)
    expect(recordAchievement(null)).toBe(false)
    expect(recordAchievement(42)).toBe(false)
    expect(Object.keys(getAchievementState().records)).toEqual([])
    expect(postedBatches()).toEqual([])
  })

  it('妥当な unlockedAt が渡されればそれを使う。不正なら現在時刻にフォールバック', async () => {
    seedLoginSession()
    await refreshAchievementsFromServer()
    recordAchievement('memo-10', '2026-03-01T00:00:00.000Z')
    expect(getAchievementState().records['memo-10'].unlockedAt).toBe('2026-03-01T00:00:00.000Z')
    recordAchievement('memo-50', 'not-a-date')
    expect(Number.isFinite(Date.parse(getAchievementState().records['memo-50'].unlockedAt))).toBe(true)
  })

  it('未ログインなら記録せず POST もしない', () => {
    expect(recordAchievement('first-memo')).toBe(false)
    expect(postedBatches()).toEqual([])
  })
})

describe('deriveAchievements', () => {
  it('ready なら根拠データから遡及し、新規分だけ POST する', async () => {
    seedLoginSession()
    respondWithAchievements({
      'first-memo': { unlockedAt: '2020-06-01T00:00:00.000Z' },
    })
    await refreshAchievementsFromServer()
    const newly = deriveAchievements({
      memoItems: [
        { type: 'node', id: 1, tags: { 'addr:city': '宇治市' }, addedAt: '2026-01-01T00:00:00.000Z', rating: 0 },
      ],
    })
    // 既存の first-memo は上書きされない。市町村実績は新規
    expect(newly['first-memo']).toBeUndefined()
    expect(newly[`${MUNICIPALITY_PREFIX}宇治市`]).toBe('2026-01-01T00:00:00.000Z')
    expect(getAchievementState().records['first-memo'].unlockedAt).toBe('2020-06-01T00:00:00.000Z')
    expect(getAchievementState().records[`${MUNICIPALITY_PREFIX}宇治市`]).toBeDefined()
    await vi.waitFor(() => expect(postedBatches().length).toBe(1))
    expect(Object.keys(postedBatches()[0])).toEqual([`${MUNICIPALITY_PREFIX}宇治市`])
  })

  it('根拠データに日付がなければ現在時刻で記録する', async () => {
    seedLoginSession()
    await refreshAchievementsFromServer()
    const before = Date.now()
    deriveAchievements({ memoItems: [{ type: 'node', id: 1, addedAt: null, rating: 0 }] })
    const at = Date.parse(getAchievementState().records['first-memo'].unlockedAt)
    expect(Number.isFinite(at)).toBe(true)
    expect(at).toBeGreaterThanOrEqual(before)
  })

  it('既に記録済みの実績は遡及でも再 POST しない', async () => {
    seedLoginSession()
    respondWithAchievements({ 'first-memo': { unlockedAt: '2020-06-01T00:00:00.000Z' } })
    await refreshAchievementsFromServer()
    const newly = deriveAchievements({ memoItems: [{ type: 'node', id: 1, addedAt: '2026-01-01T00:00:00.000Z', rating: 0 }] })
    expect(newly).toEqual({})
    await Promise.resolve()
    expect(postedBatches()).toEqual([])
  })

  it('未ログイン・取得失敗中は記録しない', () => {
    expect(deriveAchievements({ memoItems: [{ type: 'node', id: 1, addedAt: null }] })).toEqual({})
    expect(postedBatches()).toEqual([])
  })
})

describe('subscribeAchievements', () => {
  it('状態変更で購読者に通知され、解除後は呼ばれない', async () => {
    const seen = []
    const unsubscribe = subscribeAchievements((s) => seen.push(s.status))
    await refreshAchievementsFromServer() // logged-out
    expect(seen).toEqual(['logged-out'])
    unsubscribe()
    seedLoginSession()
    await refreshAchievementsFromServer() // ready
    expect(seen).toEqual(['logged-out'])
  })
})

describe('操作側からの自動記録（フックの配線・ログイン済み）', () => {
  beforeEach(async () => {
    seedLoginSession()
    await refreshAchievementsFromServer()
  })

  it('メモ追加 → first-memo と市町村実績が記録される', () => {
    const { result } = renderHook(() => useMemocho())
    act(() => {
      result.current.add({
        type: 'node', id: 1001, lat: 34.85, lon: 135.5,
        tags: { name: 'テスト珈琲店', amenity: 'cafe', 'addr:city': '宇治市' },
      })
    })
    const records = getAchievementState().records
    // addedAt は addMemocho が現在時刻で生成するため、記録も現在時刻になる
    expect(Number.isFinite(Date.parse(records['first-memo']?.unlockedAt))).toBe(true)
    expect(records[`${MUNICIPALITY_PREFIX}宇治市`]).toBeDefined()
    expect(Number.isFinite(Date.parse(records[`${MUNICIPALITY_PREFIX}宇治市`].unlockedAt))).toBe(true)
  })

  it('メモの論理削除（ごみ箱へ）→ first-delete が記録される', () => {
    const { result } = renderHook(() => useMemocho())
    act(() => {
      result.current.add({ type: 'node', id: 1001, lat: 34.85, lon: 135.5, tags: { name: '店' } })
    })
    act(() => {
      result.current.trash('node/1001')
    })
    expect(getAchievementState().records['first-delete']).toBeDefined()
  })

  it('メモの完全削除 → first-delete が記録される', () => {
    const { result } = renderHook(() => useMemocho())
    act(() => {
      result.current.add({ type: 'node', id: 1001, lat: 34.85, lon: 135.5, tags: { name: '店' } })
    })
    act(() => {
      result.current.remove('node/1001')
    })
    expect(getAchievementState().records['first-delete']).toBeDefined()
  })

  it('★評価の付与 → first-rating が記録される', () => {
    const { result } = renderHook(() => useMemocho())
    act(() => {
      result.current.add({ type: 'node', id: 1001, lat: 34.85, lon: 135.5, tags: { name: '店' } })
    })
    act(() => {
      result.current.setRating('node/1001', 4)
    })
    expect(getAchievementState().records['first-rating']).toBeDefined()
  })

  it('新規冊子の作成 → first-book が記録される', () => {
    const { result } = renderHook(() => useScrapbooks())
    act(() => {
      result.current.create('テスト冊子')
    })
    expect(getAchievementState().records['first-book']).toBeDefined()
  })

  it('冊子の公開設定 → first-public が記録される', () => {
    const { result } = renderHook(() => useScrapbooks())
    let newBookId
    act(() => {
      const book = result.current.create('テスト冊子')
      newBookId = book.id
    })
    expect(getAchievementState().records['first-public']).toBeUndefined()
    act(() => {
      result.current.setPublic(newBookId, true)
    })
    expect(getAchievementState().records['first-public']).toBeDefined()
  })

  it('未評価（0）の付与では first-rating を記録しない', () => {
    const { result } = renderHook(() => useMemocho())
    act(() => {
      result.current.add({ type: 'node', id: 1001, lat: 34.85, lon: 135.5, tags: { name: '店' } })
    })
    act(() => {
      result.current.setRating('node/1001', 0)
    })
    expect(getAchievementState().records['first-rating']).toBeUndefined()
  })
})