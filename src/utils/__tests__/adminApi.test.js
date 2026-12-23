/**
 * システム管理 API クライアント（adminApi.js）
 *
 * - リクエスト先・メソッド・クエリ・Bearer ヘッダーが正しい
 * - 応答の形を検証し、不正なら ScrapbookApiError（メッセージ付き）で拒否
 * - HTTP 非 2xx は { error } メッセージと status を保持して送出
 * - 未解決のみ・OSM ID 検証などのパラメータ処理
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  addAdmin,
  fetchAdminGuild,
  fetchAdminMe,
  fetchAdminStats,
  fetchAdminUsers,
  fetchAdmins,
  removeAdmin,
} from '../adminApi.js'
import { ScrapbookApiError } from '../scrapbookApi.js'

const bearer = 'a'.repeat(64)
const mePayload = { userid: 'admin user', osm_id: 7, is_admin: true }
const statsPayload = {
  totals: { books: { total: 3, public: 2, private: 1 }, memos: 42, users: 5 },
  users: [{ osm_id: 7, display_name: 'admin user', book_count: 3, memo_count: 42 }],
  categories: [{ id: 'leisure', label: 'レジャー', count: 10 }],
  prefectures: [{ prefecture: '山梨県', count: 30 }],
}
const guildPayload = { guild_check: 'ok', facilities: [{ memo_id: 'local/1', name: '公園' }], unresolved: [] }
const adminsPayload = { admins: [{ osm_id: 7, display_name: 'admin user', source: 'env' }] }
const usersPayload = { users: [{ osm_id: 7, display_name: 'admin user' }, { osm_id: 8, display_name: 'user two' }] }

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('fetchAdminMe', () => {
  it('action=me に Bearer を付けて取得し、検証した応答を返す', async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json(mePayload))
    vi.stubGlobal('fetch', fetch)

    await expect(fetchAdminMe(bearer)).resolves.toEqual(mePayload)
    const [url, options] = fetch.mock.calls[0]
    expect(url).toMatch(/\/api\/admin\.php\?action=me$/)
    expect(options.method).toBe('GET')
    expect(options.headers.Authorization).toBe(`Bearer ${bearer}`)
  })

  it('応答の形が不正なら ScrapbookApiError', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ userid: 'x' })))
    await expect(fetchAdminMe(bearer)).rejects.toBeInstanceOf(ScrapbookApiError)
  })
})

describe('fetchAdminStats', () => {
  it('action=stats の集計をそのまま返す', async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json(statsPayload))
    vi.stubGlobal('fetch', fetch)

    await expect(fetchAdminStats(bearer)).resolves.toEqual(statsPayload)
    expect(fetch.mock.calls[0][0]).toMatch(/\?action=stats$/)
  })

  it('totals が欠けていれば拒否する', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ totals: {}, users: [], categories: [], prefectures: [] })))
    await expect(fetchAdminStats(bearer)).rejects.toBeInstanceOf(ScrapbookApiError)
  })
})

describe('fetchAdminGuild', () => {
  it('未解決のみ指定で unresolved=1 を付ける', async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json(guildPayload))
    vi.stubGlobal('fetch', fetch)

    await expect(fetchAdminGuild(bearer, { unresolvedOnly: true })).resolves.toEqual(guildPayload)
    expect(fetch.mock.calls[0][0]).toMatch(/\?action=guild&unresolved=1$/)
  })

  it('既定では unresolved を付けない', async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json(guildPayload))
    vi.stubGlobal('fetch', fetch)

    await fetchAdminGuild(bearer)
    expect(fetch.mock.calls[0][0]).toMatch(/\?action=guild$/)
  })

  it('facilities が配列でなければ拒否する', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ guild_check: 'ok', facilities: null, unresolved: [] })))
    await expect(fetchAdminGuild(bearer)).rejects.toBeInstanceOf(ScrapbookApiError)
  })
})

describe('fetchAdminUsers', () => {
  it('action=users の一覧を返す', async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json(usersPayload))
    vi.stubGlobal('fetch', fetch)

    await expect(fetchAdminUsers(bearer)).resolves.toEqual(usersPayload.users)
    expect(fetch.mock.calls[0][0]).toMatch(/\?action=users$/)
  })

  it('users が配列でなければ拒否する', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ users: null })))
    await expect(fetchAdminUsers(bearer)).rejects.toBeInstanceOf(ScrapbookApiError)
  })

  it('osm_id か表示名が不正な行があれば拒否する', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ users: [{ osm_id: 7 }] })))
    await expect(fetchAdminUsers(bearer)).rejects.toBeInstanceOf(ScrapbookApiError)
  })
})

describe('管理者の追加・削除', () => {
  it('addAdmin は osm_id と表示名を POST して追加後の一覧を返す', async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ admins: [adminsPayload.admins[0], { osm_id: 8, display_name: 'new', source: 'table' }] }))
    vi.stubGlobal('fetch', fetch)

    const admins = await addAdmin(bearer, { osmId: 8, displayName: 'new' })
    expect(admins).toHaveLength(2)
    const [url, options] = fetch.mock.calls[0]
    expect(url).toMatch(/\?action=admins$/)
    expect(options.method).toBe('POST')
    expect(JSON.parse(options.body)).toEqual({ osm_id: 8, display_name: 'new' })
  })

  it('addAdmin は OSM ID が正の整数でなければ通信せずに拒否する', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)

    await expect(addAdmin(bearer, { osmId: 0 })).rejects.toBeInstanceOf(ScrapbookApiError)
    await expect(addAdmin(bearer, { osmId: 1.5 })).rejects.toBeInstanceOf(ScrapbookApiError)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('removeAdmin は osm_id をクエリに付けた DELETE で削除後の一覧を返す', async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json(adminsPayload))
    vi.stubGlobal('fetch', fetch)

    await expect(removeAdmin(bearer, 8)).resolves.toEqual(adminsPayload.admins)
    const [url, options] = fetch.mock.calls[0]
    expect(url).toMatch(/\?action=admins&osm_id=8$/)
    expect(options.method).toBe('DELETE')
  })

  it('fetchAdmins は action=admins の一覧を返す', async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json(adminsPayload))
    vi.stubGlobal('fetch', fetch)

    await expect(fetchAdmins(bearer)).resolves.toEqual(adminsPayload.admins)
  })
})

describe('HTTP エラー', () => {
  it('403 はサーバーの error メッセージと status を保持する', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ error: '管理者のみ利用できます' }, { status: 403 })))
    await expect(fetchAdminStats(bearer)).rejects.toMatchObject({
      status: 403,
      message: '管理者のみ利用できます',
    })
  })

  it('401 も同様に送出される（呼び出し側で未ログイン判定に使う）', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ error: '認証が必要です' }, { status: 401 })))
    await expect(fetchAdminMe(bearer)).rejects.toMatchObject({ status: 401 })
  })

  it('JSON でない応答も HTTP status を保持して送出する', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('oops', { status: 500 })))
    await expect(fetchAdminMe(bearer)).rejects.toMatchObject({ status: 500, message: 'HTTP 500' })
  })
})