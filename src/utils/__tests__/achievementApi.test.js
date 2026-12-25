/**
 * 実績サーバーAPIクライアント（achievementApi.js）のテスト。
 * fetch をモックして、GET/POST の送信内容とレスポンス検証・エラーを網羅する。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  ACHIEVEMENTS_API_URL,
  AchievementApiError,
  fetchServerAchievements,
  postServerAchievements,
} from '../achievementApi'

const BEARER = 'a'.repeat(64)

let fetchMock

function respond(data, status = 200) {
  fetchMock.mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
  })
}

beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('fetchServerAchievements', () => {
  it('GET で実績記録を読み、Bearer 付きで正規化して返す', async () => {
    respond({
      achievements: {
        'first-memo': { unlockedAt: '2026-01-01T00:00:00.000Z' },
        'first-book': { unlockedAt: '2026-02-01T00:00:00.000Z' },
      },
    })
    const records = await fetchServerAchievements(BEARER)
    expect(records).toEqual({
      'first-memo': { unlockedAt: '2026-01-01T00:00:00.000Z' },
      'first-book': { unlockedAt: '2026-02-01T00:00:00.000Z' },
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe(ACHIEVEMENTS_API_URL)
    expect(init.method).toBe('GET')
    expect(init.headers.Authorization).toBe(`Bearer ${BEARER}`)
  })

  it('不正な項目（空ID・不正な unlockedAt・null エントリ）は除外する', async () => {
    respond({
      achievements: {
        'first-memo': { unlockedAt: '2026-01-01T00:00:00.000Z' },
        'first-book': { unlockedAt: 'bogus' },
        'first-delete': {},
        'first-rating': null,
        '': { unlockedAt: '2026-01-01T00:00:00.000Z' },
      },
    })
    const records = await fetchServerAchievements(BEARER)
    expect(records).toEqual({
      'first-memo': { unlockedAt: '2026-01-01T00:00:00.000Z' },
    })
  })

  it('未認証（401）はサーバーのエラーメッセージで AchievementApiError', async () => {
    respond({ error: '認証が必要です' }, 401)
    await expect(fetchServerAchievements(BEARER)).rejects.toMatchObject({
      name: 'AchievementApiError',
      message: '認証が必要です',
      status: 401,
    })
  })

  it('エラーメッセージのない非2xxは汎用メッセージ', async () => {
    respond(null, 500)
    await expect(fetchServerAchievements(BEARER)).rejects.toMatchObject({
      message: 'サーバーとの通信に失敗しました',
      status: 500,
    })
  })

  it('achievements がオブジェクトでないレスポンスは形式不正エラー', async () => {
    respond({})
    await expect(fetchServerAchievements(BEARER)).rejects.toBeInstanceOf(AchievementApiError)
    respond({ achievements: [1, 2] })
    await expect(fetchServerAchievements(BEARER)).rejects.toBeInstanceOf(AchievementApiError)
  })

  it('ネットワーク失敗は接続エラー', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
    await expect(fetchServerAchievements(BEARER)).rejects.toMatchObject({
      message: 'サーバーに接続できませんでした',
    })
  })
})

describe('postServerAchievements', () => {
  it('実績を POST 本文に载せ、追加後のマップを返す', async () => {
    const entries = { 'first-memo': { unlockedAt: '2026-01-01T00:00:00.000Z' } }
    respond({ achievements: { ...entries, 'first-book': { unlockedAt: '2026-02-01T00:00:00.000Z' } } })
    const merged = await postServerAchievements(BEARER, entries)
    expect(merged['first-book']).toEqual({ unlockedAt: '2026-02-01T00:00:00.000Z' })
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe(ACHIEVEMENTS_API_URL)
    expect(init.method).toBe('POST')
    expect(init.headers.Authorization).toBe(`Bearer ${BEARER}`)
    expect(init.headers['Content-Type']).toBe('application/json')
    expect(JSON.parse(init.body)).toEqual({ achievements: entries })
  })

  it('空・不正な entries は {} として送る', async () => {
    respond({ achievements: {} })
    await postServerAchievements(BEARER, null)
    const [, init] = fetchMock.mock.calls[0]
    expect(JSON.parse(init.body)).toEqual({ achievements: {} })
  })

  it('不正な unlockedAt を含むレスポンスの項目は除外される', async () => {
    respond({ achievements: { 'first-memo': { unlockedAt: 'bad' } } })
    const merged = await postServerAchievements(BEARER, {})
    expect(merged).toEqual({})
  })
})