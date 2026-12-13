import { describe, it, expect, vi, afterEach } from 'vitest'
import {
  CMM_APP_KEY,
  CmmError,
  cmmToMs,
  cmmToRfc3339Z,
  cmmNameOf,
  parseCmmRating,
  memoToActivity,
  activityToMemoPatch,
  fetchActivities,
  saveBatch,
  syncMemos,
  isSyncableMemo,
} from '../cmmSync.js'

/* ---------------------------------------------------------------------------
 * テスト補助
 * ------------------------------------------------------------------------- */

const SESSION = {
  userid: 'user1',
  async readSnapshot() {
    const response = await fetch('https://armd-01.sakura.ne.jp/machi-scrapbook-server/api/memos.php', {
      headers: { Authorization: 'Bearer test-token' },
    })
    const body = JSON.parse(await response.text())
    if (!response.ok) throw new CmmError({ status: response.status, code: body.code })
    return { books: body.books, activities: body.memos }
  },
  async writeBatch(changes) {
    const response = await fetch('https://armd-01.sakura.ne.jp/machi-scrapbook-server/api/sync.php', {
      method: 'POST',
      body: JSON.stringify(changes),
    })
    const body = JSON.parse(await response.text())
    if (!response.ok) {
      const kind = { 401: 'auth', 403: 'permission', 422: 'validation' }[response.status] ?? 'network'
      throw new CmmError({ kind, status: response.status, code: body.code, message: body.message ?? body.code, details: body.errors })
    }
    return body
  },
}

const BOOKS = [
  { id: 'default', name: 'デフォルト', createdAt: '2026-01-01T00:00:00Z', public: false },
  { id: 'b-park', name: '公園', createdAt: '2026-01-01T00:00:00Z', public: true },
  { id: 'b-shop', name: '商店', createdAt: '2026-01-01T00:00:00Z', public: false },
]

function makeMemo(overrides = {}) {
  return {
    type: 'node',
    id: 100,
    name: 'テスト施設',
    lat: 35.0,
    lon: 139.0,
    tags: { name: 'テスト施設' },
    memo: '',
    rating: 0,
    bookId: 'b-park',
    addedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

function makeActivity(overrides = {}) {
  return {
    id: 'machi-scrapbook/20261101T000000-aaaa',
    osmid: 'node/100',
    latitude: 35.0,
    longitude: 139.0,
    created_at: '2026-11-01 00:00:00',
    updated_at: '2026-11-01 00:00:00',
    // （マルチユーザー対応）デフォルトは自分の投稿（SESSION.userid と一致）。
    // 他人の投稿を模擬したい場合は updated_by_userid を上書きする。
    updated_by_userid: 'user1',
    name: 'テスト施設',
    memo: '',
    rating: '',
    book: '公園',
    ...overrides,
  }
}

function makeResponse(status, body) {
  return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) }
}

/**
 * CMM 後端の fetch をモックする。
 * activities.php → 一覧、scrapbook-sync.php → バッチ書き込み。
 */
function mockCmm({
  activities = [],
  listStatus = 200,
  listBody,
  books = [],
  batchStatus = 200,
  batchBody,
  batchStatuses = null, // バッチごとに異なるステータスを順に返したいとき
  batchBodies = null,
  networkError = null,
} = {}) {
  const calls = []
  let batchCallIndex = 0
  const mock = vi.fn(async (url, options = {}) => {
    calls.push({ url: String(url), options })
    if (networkError) throw networkError
    const u = String(url)
    if (u.includes('/api/sync.php')) {
      const status = batchStatuses ? batchStatuses[Math.min(batchCallIndex, batchStatuses.length - 1)] : batchStatus
      const body = batchBodies?.[batchCallIndex] ?? batchBody
        ?? (status === 200
          ? { created: [], updated: [], deleted: JSON.parse(options.body).deletes }
          : { code: 'validation_failed' })
      batchCallIndex += 1
      return makeResponse(status, body)
    }
    if (u.endsWith('/api/memos.php')) {
      return makeResponse(listStatus, listStatus === 200 ? { books, memos: activities }
        : (listBody ?? { code: 'project_not_found' }))
    }
    if (u.includes('/api/activities.php')) {
      return makeResponse(listStatus, listBody ?? (listStatus === 200 ? activities : { code: 'project_not_found' }))
    }
    throw new Error(`unexpected url: ${u}`)
  })
  vi.stubGlobal('fetch', mock)
  return { calls, mock }
}

/** activities.php への取得呼び出しのみ */
function listCallsOf(calls) {
  return calls.filter((c) => c.url.endsWith('/api/memos.php'))
}

/** 呼び出しの URL 配列 */
function urlsOf(calls) {
  return calls.map((c) => c.url)
}

/** scrapbook-sync.php への POST ボディ配列 */
function batchBodiesOf(calls) {
  return calls
    .filter((c) => c.url.includes('/api/sync.php'))
    .map((c) => JSON.parse(c.options.body))
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/* ---------------------------------------------------------------------------
 * 日付ヘルパー
 * ------------------------------------------------------------------------- */

describe('cmmToMs', () => {
  it('スペース区切りの UTC 日時を解析する', () => {
    expect(cmmToMs('2026-11-01 00:00:00')).toBe(Date.parse('2026-11-01T00:00:00Z'))
  })

  it('RFC3339（Z 付き）を解析する', () => {
    expect(cmmToMs('2026-11-01T00:00:00Z')).toBe(Date.parse('2026-11-01T00:00:00Z'))
  })

  it('オフセット付き RFC3339 を解析する', () => {
    expect(cmmToMs('2026-11-03T05:00:00+09:00')).toBe(Date.parse('2026-11-03T05:00:00+09:00'))
  })

  it('空・null・不正値は null', () => {
    expect(cmmToMs('')).toBeNull()
    expect(cmmToMs(null)).toBeNull()
    expect(cmmToMs('garbage')).toBeNull()
    expect(cmmToMs(123)).toBeNull()
  })
})

describe('cmmToRfc3339Z', () => {
  it('ミリ秒を RFC3339（Z 付き、毫秒ゼロなら省略）へ変換する', () => {
    expect(cmmToRfc3339Z(Date.parse('2026-11-01T00:00:00Z'))).toBe('2026-11-01T00:00:00Z')
  })
})

/* ---------------------------------------------------------------------------
 * 変換関数
 * ------------------------------------------------------------------------- */

describe('cmmNameOf', () => {
  it('保存名をそのまま返す', () => {
    expect(cmmNameOf({ name: 'テスト施設' })).toBe('テスト施設')
  })

  it('フォールバック名称「名称なし」は空文字列にする', () => {
    expect(cmmNameOf({ name: '名称なし' })).toBe('')
  })

  it('name 欠落・空は空文字列', () => {
    expect(cmmNameOf({})).toBe('')
    expect(cmmNameOf({ name: '' })).toBe('')
    expect(cmmNameOf(null)).toBe('')
  })
})

describe('parseCmmRating', () => {
  it('文字列 "1".."5" を整数にする', () => {
    expect(parseCmmRating('3')).toBe(3)
  })

  it('整数 1..5 をそのまま返す', () => {
    expect(parseCmmRating(4)).toBe(4)
  })

  it('未設定・不正値は 0', () => {
    expect(parseCmmRating('')).toBe(0)
    expect(parseCmmRating(null)).toBe(0)
    expect(parseCmmRating(undefined)).toBe(0)
    expect(parseCmmRating('0')).toBe(0)
    expect(parseCmmRating('7')).toBe(0)
    expect(parseCmmRating('x')).toBe(0)
    expect(parseCmmRating(0)).toBe(0)
  })
})

describe('memoToActivity', () => {
  it('メモを Activity 入力値に変換する', () => {
    expect(memoToActivity(makeMemo({ rating: 3 }), BOOKS)).toEqual({
      osmid: 'node/100',
      name: 'テスト施設',
      memo: '',
      book: '公園',
      rating: '3',
      latitude: 35.0,
      longitude: 139.0,
      // (ピースG0) OSM タグは JSON 文字列で送る
      tags: '{"name":"テスト施設"}',
    })
  })

  it('rating 0 なら rating キーを出さない', () => {
    const activity = memoToActivity(makeMemo(), BOOKS)
    expect(activity).not.toHaveProperty('rating')
  })

  it('(ピースG0) tags が空・未定義なら tags キーを出さない', () => {
    expect(memoToActivity(makeMemo({ tags: {} }), BOOKS)).not.toHaveProperty('tags')
    expect(memoToActivity(makeMemo({ tags: null }), BOOKS)).not.toHaveProperty('tags')
    expect(memoToActivity(makeMemo({ tags: undefined }), BOOKS)).not.toHaveProperty('tags')
  })

  it('「名称なし」のメモは name を空文字列で送る', () => {
    const activity = memoToActivity(makeMemo({ name: '名称なし', tags: null }), BOOKS)
    expect(activity.name).toBe('')
  })

  it('座標が片方だけなら含めない', () => {
    const activity = memoToActivity(makeMemo({ lon: null }), BOOKS)
    expect(activity).not.toHaveProperty('latitude')
    expect(activity).not.toHaveProperty('longitude')
  })

  it('way / relation の osmid 形式を作る', () => {
    expect(memoToActivity(makeMemo({ type: 'way', id: 5 }), BOOKS).osmid).toBe('way/5')
    expect(memoToActivity(makeMemo({ type: 'relation', id: 7 }), BOOKS).osmid).toBe('relation/7')
  })

  it('未知の bookId はデフォルトブック名で送る', () => {
    const activity = memoToActivity(makeMemo({ bookId: 'unknown' }), BOOKS)
    expect(activity.book).toBe('デフォルト')
  })

  it('bookKey を持つブックは book_key を送る（book と併用）', () => {
    const booksWithKey = [
      { id: 'default', name: 'デフォルト', createdAt: null, public: false, bookKey: 'bk_default' },
      { id: 'b-park', name: '公園', createdAt: null, public: true, bookKey: 'bk_park' },
    ]
    const activity = memoToActivity(makeMemo(), booksWithKey)
    expect(activity.book).toBe('公園')
    expect(activity.book_key).toBe('bk_park')
  })

  it('bookKey が無いブックは book_key を送らない', () => {
    const activity = memoToActivity(makeMemo(), BOOKS)
    expect(activity).not.toHaveProperty('book_key')
  })
})

describe('activityToMemoPatch', () => {
  it('Activity をメモ更新パッチに変換する', () => {
    expect(activityToMemoPatch(makeActivity({ memo: '楽しい', rating: '4' }))).toEqual({
      name: 'テスト施設',
      memo: '楽しい',
      rating: 4,
      book: '公園',
    })
  })

  it('name が空・null なら「名称なし」', () => {
    expect(activityToMemoPatch(makeActivity({ name: '' })).name).toBe('名称なし')
    expect(activityToMemoPatch(makeActivity({ name: null })).name).toBe('名称なし')
  })

  it('memo が null なら空文字列', () => {
    expect(activityToMemoPatch(makeActivity({ memo: null })).memo).toBe('')
  })

  it('rating 未設定は 0', () => {
    expect(activityToMemoPatch(makeActivity({ rating: null })).rating).toBe(0)
  })

  it('book 欠落は空文字列', () => {
    const { book } = activityToMemoPatch({ id: 'x', osmid: 'node/1' })
    expect(book).toBe('')
  })

  it('(ピースG0) tags が JSON 文字列ならオブジェクトとしてパッチに含む', () => {
    const patch = activityToMemoPatch(makeActivity({ tags: '{"amenity":"cafe","name":"X"}' }))
    expect(patch.tags).toEqual({ amenity: 'cafe', name: 'X' })
  })

  it('(ピースG0) tags が不正な JSON・オブジェクト以外なら空オブジェクト', () => {
    expect(activityToMemoPatch(makeActivity({ tags: '{oops' })).tags).toEqual({})
    expect(activityToMemoPatch(makeActivity({ tags: '[1,2]' })).tags).toEqual({})
    expect(activityToMemoPatch(makeActivity({ tags: '"cafe"' })).tags).toEqual({})
  })

  it('(ピースG0) tags が文字列でないなら空オブジェクト', () => {
    expect(activityToMemoPatch(makeActivity({ tags: { amenity: 'cafe' } })).tags).toEqual({})
    expect(activityToMemoPatch(makeActivity({ tags: 42 })).tags).toEqual({})
  })

  it('(ピースG0) tags 項目が無いならパッチに含めない（従来どおり）', () => {
    expect(activityToMemoPatch(makeActivity())).not.toHaveProperty('tags')
    expect(activityToMemoPatch(makeActivity({ tags: null }))).not.toHaveProperty('tags')
  })

  it('null 入力で安全に動作する', () => {
    expect(activityToMemoPatch(null)).toEqual({ name: '名称なし', memo: '', rating: 0, book: '' })
  })
})

describe('(ピースG0) tags の往復変換', () => {
  it('tags を含むメモ → Activity → メモ で tags が一致する', () => {
    const memo = makeMemo({ tags: { amenity: 'cafe', 'name:ja': 'カフェ', wheelchair: 'yes' } })
    const activity = memoToActivity(memo, BOOKS)
    expect(activity.tags).toBe(JSON.stringify(memo.tags))
    expect(activityToMemoPatch(activity).tags).toEqual(memo.tags)
  })

  it('tags が空のメモは往復で tags を送らず・パッチにも含めない', () => {
    const memo = makeMemo({ tags: {} })
    const activity = memoToActivity(memo, BOOKS)
    expect(activity).not.toHaveProperty('tags')
    expect(activityToMemoPatch(activity)).not.toHaveProperty('tags')
  })
})

/* ---------------------------------------------------------------------------
 * API クライアント
 * ------------------------------------------------------------------------- */

describe('fetchActivities', () => {
  it('app パラメータ付きで一覧を取得する', async () => {
    const { calls } = mockCmm({ activities: [makeActivity()] })
    const list = await fetchActivities()
    expect(list).toEqual([makeActivity()])
    expect(urlsOf(calls)).toEqual([
      `https://cmapmaker.openacrossbase.net/api/activities.php?app=${CMM_APP_KEY}`,
    ])
  })

  it('since がある場合は updated_since を付加する（RFC3339・URL エンコード）', async () => {
    const { calls } = mockCmm({ activities: [] })
    await fetchActivities({ since: '2026-11-01T00:00:00Z' })
    expect(urlsOf(calls)[0]).toBe(
      'https://cmapmaker.openacrossbase.net/api/activities.php?app=machi-scrapbook&updated_since=2026-11-01T00%3A00%3A00Z'
    )
  })

  it('解析不能な since は無視して全件取得する', async () => {
    const { calls } = mockCmm({ activities: [] })
    await fetchActivities({ since: 'not-a-date' })
    expect(urlsOf(calls)[0]).toBe(`https://cmapmaker.openacrossbase.net/api/activities.php?app=${CMM_APP_KEY}`)
  })

  it('認証ヘッダは付けない', async () => {
    const { calls } = mockCmm({ activities: [] })
    await fetchActivities()
    expect(calls[0].options.headers.Authorization).toBeUndefined()
  })

  it('project_not_found（404）は network 種のエラー', async () => {
    mockCmm({ listStatus: 404 })
    await expect(fetchActivities()).rejects.toMatchObject({
      kind: 'network',
      status: 404,
      code: 'project_not_found',
    })
  })

  it('422 は validation 種のエラー', async () => {
    mockCmm({ listStatus: 422, listBody: { status: 'error', code: 'validation_failed', errors: { updated_since: 'bad' } } })
    await expect(fetchActivities({ since: 'bad' })).rejects.toBeInstanceOf(CmmError)
    await expect(fetchActivities()).rejects.toMatchObject({ kind: 'validation' })
  })

  it('ネットワーク失敗は network 種のエラー', async () => {
    mockCmm({ networkError: new TypeError('fetch failed') })
    await expect(fetchActivities()).rejects.toMatchObject({ kind: 'network' })
  })

  it('配列以外の応答はエラー', async () => {
    mockCmm({ listBody: { status: 'ok' } })
    await expect(fetchActivities()).rejects.toMatchObject({ kind: 'network' })
  })
})

describe('saveBatch', () => {
  it('変更が空なら通信せず空の結果を返す', async () => {
    const { calls } = mockCmm()
    const result = await saveBatch({ creates: [], updates: [], deletes: [] }, SESSION)
    expect(result).toEqual({ created: [], updated: [], deleted: [], errors: [] })
    expect(calls).toHaveLength(0)
  })

  it('認証情報が無いと auth エラーを返して通信しない', async () => {
    const { calls } = mockCmm()
    const result = await saveBatch({ creates: [makeActivity()] }, null)
    expect(result.errors).toHaveLength(1)
    expect(result.errors[0].kind).toBe('auth')
    expect(calls).toHaveLength(0)
  })

  it('OSM セッションの書き込み処理に変更を渡す', async () => {
    const { calls } = mockCmm()
    await saveBatch({ creates: [makeActivity()] }, SESSION)
    const post = calls[0]
    expect(post.url).toBe('https://armd-01.sakura.ne.jp/machi-scrapbook-server/api/sync.php')
    expect(post.options.method).toBe('POST')
    expect(JSON.parse(post.options.body)).toEqual({
      creates: [makeActivity()],
      updates: [],
      deletes: [],
    })
  })

  it('成功時は created/updated/deleted を返す', async () => {
    const created = makeActivity({ id: 'NEW-1' })
    const updated = makeActivity({ id: 'UPD-1', osmid: 'way/5' })
    mockCmm({ batchBody: { status: 'ok', created: [created], updated: [updated], deleted: ['DEL-1'] } })
    const result = await saveBatch({ creates: [created], updates: [updated], deletes: ['DEL-1'] }, SESSION)
    expect(result.created).toEqual([created])
    expect(result.updated).toEqual([updated])
    expect(result.deleted).toEqual(['DEL-1'])
    expect(result.errors).toHaveLength(0)
  })

  it('1000 件を超える場合は分割して順次送信する', async () => {
    const creates = Array.from({ length: 1001 }, (_, i) => makeActivity({ osmid: `node/${i}` }))
    const { calls } = mockCmm()
    await saveBatch({ creates }, SESSION)
    const posts = batchBodiesOf(calls)
    expect(posts).toHaveLength(2)
    expect(posts[0].creates).toHaveLength(1000)
    expect(posts[1].creates).toHaveLength(1)
  })

  it('混合変更の分割も 1000 件以下に収まる', async () => {
    const creates = Array.from({ length: 600 }, (_, i) => makeActivity({ osmid: `node/${i}` }))
    const updates = Array.from({ length: 500 }, (_, i) => ({ ...makeActivity({ osmid: `way/${i}` }), id: `ID-${i}` }))
    const deletes = Array.from({ length: 50 }, (_, i) => `DEL-${i}`)
    const { calls } = mockCmm()
    await saveBatch({ creates, updates, deletes }, SESSION)
    const posts = batchBodiesOf(calls)
    expect(posts).toHaveLength(2)
    const count = (p) => p.creates.length + p.updates.length + p.deletes.length
    expect(count(posts[0])).toBeLessThanOrEqual(1000)
    expect(count(posts[1])).toBeLessThanOrEqual(1000)
    expect(posts[0].creates).toHaveLength(600)
    expect(posts[0].updates).toHaveLength(400)
    expect(posts[1].updates).toHaveLength(100)
    expect(posts[1].deletes).toHaveLength(50)
  })

  it('バッチごとに成功/失敗を区別して返す（422 の後も次のバッチを送る）', async () => {
    const creates = Array.from({ length: 1001 }, (_, i) => makeActivity({ osmid: `node/${i}` }))
    const okCreated = makeActivity({ id: 'OK-1' })
    mockCmm({
      batchStatuses: [422, 200],
      batchBodies: [
        { status: 'error', code: 'validation_failed', errors: { osmid: 'bad' } },
        { status: 'ok', created: [okCreated], updated: [], deleted: [] },
      ],
    })
    const result = await saveBatch({ creates }, SESSION)
    expect(result.errors).toHaveLength(1)
    expect(result.errors[0]).toMatchObject({ kind: 'validation', status: 422, code: 'validation_failed' })
    expect(result.created).toEqual([okCreated])
  })

  it('認証エラー（401）の後はその後のバッチを送らない', async () => {
    const creates = Array.from({ length: 1001 }, (_, i) => makeActivity({ osmid: `node/${i}` }))
    const { calls } = mockCmm({
      batchStatuses: [401, 200],
      batchBodies: [
        { status: 'error', code: 'authentication_required' },
        { status: 'ok', created: [], updated: [], deleted: [] },
      ],
    })
    const result = await saveBatch({ creates }, SESSION)
    expect(result.errors[0].kind).toBe('auth')
    expect(batchBodiesOf(calls)).toHaveLength(1)
  })

  it('403 は permission 種', async () => {
    mockCmm({ batchStatus: 403, batchBody: { status: 'error', code: 'project_access_denied' } })
    const result = await saveBatch({ deletes: ['X'] }, SESSION)
    expect(result.errors[0]).toMatchObject({ kind: 'permission', status: 403, code: 'project_access_denied' })
  })
})

/* ---------------------------------------------------------------------------
 * syncMemos
 * ------------------------------------------------------------------------- */

const SYNC_DEFAULTS = { books: BOOKS, tombstones: [], session: SESSION, lastSyncAt: null }

function batchCall(calls) {
  return calls.find((c) => c.url.includes('/api/sync.php'))
}

describe('syncMemos', () => {
  it('初回同期で cmmId 無しの公開メモを created として送る', async () => {
    const memo = makeMemo()
    const created = makeActivity({ id: 'NEW-1' })
    const { calls } = mockCmm({ activities: [], batchBody: { status: 'ok', created: [created], updated: [], deleted: [] } })
    const result = await syncMemos({ memos: [memo], ...SYNC_DEFAULTS })

    const body = JSON.parse(batchCall(calls).options.body)
    expect(body.creates).toEqual([memoToActivity(memo, BOOKS)])
    expect(body.updates).toEqual([])
    expect(body.deletes).toEqual([])
    // (Issue #76 W3) server 応答の created に送信元メモの localBookId が付与される
    expect(result.created).toEqual([{ ...created, localBookId: 'b-park' }])
    expect(result.imported).toEqual([])
    expect(result.errors).toEqual([])
    // 取得が空なら lastSyncAt は現在時刻（RFC3339 Z）
    expect(result.lastSyncAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/)
  })

  it('(Issue #76 W3) API ペイロードには localBookId を含めない（created/updates のみ）', async () => {
    const memo = makeMemo()
    const created = makeActivity({ id: 'NEW-1' })
    const { calls } = mockCmm({ activities: [], batchBody: { status: 'ok', created: [created], updated: [], deleted: [] } })
    const result = await syncMemos({ memos: [memo], ...SYNC_DEFAULTS })
    const body = JSON.parse(batchCall(calls).options.body)
    // (Issue #76 W3) server には localBookId を送らない（送信前に除去済み）。
    // 代わりに result.created に localBookId が付与される
    expect(body.creates[0]).not.toHaveProperty('localBookId')
    expect(body.creates).toEqual([memoToActivity(memo, BOOKS)])
    expect(body.updates).toEqual([])
    expect(result.created[0]).toHaveProperty('localBookId', 'b-park')
  })

  it('リモートが新しい場合は取り込み（imported）して書き込まない', async () => {
    const memo = makeMemo({ cmmId: 'ACT-1', cmmUpdatedAt: '2026-11-01T00:00:00Z' })
    const activity = makeActivity({
      id: 'ACT-1',
      updated_at: '2026-11-02 00:00:00',
      name: 'リモート名',
      memo: 'リモートメモ',
      rating: '5',
    })
    const { calls } = mockCmm({ activities: [activity] })
    const result = await syncMemos({ memos: [memo], ...SYNC_DEFAULTS })

    expect(batchCall(calls)).toBeUndefined()
    expect(result.imported).toEqual([
      {
        type: 'update-memo',
        key: 'node/100',
        cmmId: 'ACT-1',
        cmmUpdatedAt: '2026-11-02T00:00:00Z',
        name: 'リモート名',
        memo: 'リモートメモ',
        rating: 5,
        bookName: '公園',
        bookId: 'b-park',
        createBook: false,
      },
    ])
    expect(result.created).toEqual([])
    expect(result.updated).toEqual([])
    expect(result.lastSyncAt).toBe('2026-11-02T00:00:00Z')
  })

  it('ローカルが新しく内容が異なる場合は updated として送る', async () => {
    const memo = makeMemo({ cmmId: 'ACT-1', cmmUpdatedAt: '2026-11-02T00:00:00Z', memo: 'ローカルメモ' })
    const activity = makeActivity({ id: 'ACT-1', updated_at: '2026-11-01 00:00:00' })
    const updated = makeActivity({ id: 'ACT-1', updated_at: '2026-11-03 00:00:00', memo: 'ローカルメモ' })
    const { calls } = mockCmm({ activities: [activity], batchBody: { status: 'ok', created: [], updated: [updated], deleted: [] } })
    const result = await syncMemos({ memos: [memo], ...SYNC_DEFAULTS })

    const body = JSON.parse(batchCall(calls).options.body)
    expect(body.updates).toEqual([{ ...memoToActivity(memo, BOOKS), id: 'ACT-1' }])
    expect(body.creates).toEqual([])
    // (Issue #76 W3) server 応答の updated に送信元メモの localBookId が付与される
    expect(result.updated).toEqual([{ ...updated, localBookId: 'b-park' }])
    expect(result.imported).toEqual([])
  })

  it('内容が同じなら書き込まない', async () => {
    const memo = makeMemo({ cmmId: 'ACT-1', cmmUpdatedAt: '2026-11-02T00:00:00Z' })
    const activity = makeActivity({ id: 'ACT-1', updated_at: '2026-11-01 00:00:00' })
    const { calls } = mockCmm({ activities: [activity] })
    const result = await syncMemos({ memos: [memo], ...SYNC_DEFAULTS })
    expect(batchCall(calls)).toBeUndefined()
    expect(result.imported).toEqual([])
    expect(result.errors).toEqual([])
  })

  it('rating の差を検出して更新する', async () => {
    const memo = makeMemo({ cmmId: 'ACT-1', cmmUpdatedAt: '2026-11-02T00:00:00Z', rating: 3 })
    const activity = makeActivity({ id: 'ACT-1', updated_at: '2026-11-01 00:00:00', rating: '' })
    const { calls } = mockCmm({ activities: [activity] })
    await syncMemos({ memos: [memo], ...SYNC_DEFAULTS })
    const body = JSON.parse(batchCall(calls).options.body)
    expect(body.updates).toEqual([{ ...memoToActivity(memo, BOOKS), id: 'ACT-1' }])
    expect(body.updates[0].rating).toBe('3')
  })

  it('book の差を検出して更新する', async () => {
    const memo = makeMemo({ cmmId: 'ACT-1', cmmUpdatedAt: '2026-11-02T00:00:00Z' })
    const activity = makeActivity({ id: 'ACT-1', updated_at: '2026-11-01 00:00:00', book: '商店' })
    const { calls } = mockCmm({ activities: [activity] })
    await syncMemos({ memos: [memo], ...SYNC_DEFAULTS })
    const body = JSON.parse(batchCall(calls).options.body)
    expect(body.updates[0].book).toBe('公園')
  })

  it('座標の差を検出して更新する', async () => {
    const memo = makeMemo({ cmmId: 'ACT-1', cmmUpdatedAt: '2026-11-02T00:00:00Z' })
    const activity = makeActivity({ id: 'ACT-1', updated_at: '2026-11-01 00:00:00', latitude: 35.1 })
    const { calls } = mockCmm({ activities: [activity] })
    await syncMemos({ memos: [memo], ...SYNC_DEFAULTS })
    const body = JSON.parse(batchCall(calls).options.body)
    expect(body.updates[0].latitude).toBe(35.0)
  })

  it('前回同期時刻があっても、全件取得で実在する cmmId は更新できる', async () => {
    const memo = makeMemo({ cmmId: 'ACT-1', cmmUpdatedAt: '2026-11-01T00:00:00Z', memo: 'ローカル新メモ' })
    const activity = makeActivity({ id: 'ACT-1' })
    const { calls } = mockCmm({ activities: [activity] })
    await syncMemos({ memos: [memo], books: BOOKS, tombstones: [], session: SESSION, lastSyncAt: '2026-11-01T00:00:00Z' })
    const list = listCallsOf(calls)
    expect(list).toHaveLength(1)
    expect(list[0].url).toMatch(/\/api\/memos\.php$/)
    const body = JSON.parse(batchCall(calls).options.body)
    expect(body.updates).toEqual([{ ...memoToActivity(memo, BOOKS), id: 'ACT-1' }])
  })

  it('cmmId 無しの公開メモがリモートの osmid と一致すると取り込む（cmmId を引き継ぐ）', async () => {
    const memo = makeMemo()
    const activity = makeActivity({ id: 'ACT-9', updated_at: '2026-11-05 00:00:00', name: '共有名' })
    const { calls } = mockCmm({ activities: [activity] })
    const result = await syncMemos({ memos: [memo], ...SYNC_DEFAULTS })
    expect(batchCall(calls)).toBeUndefined()
    expect(result.imported).toHaveLength(1)
    expect(result.imported[0]).toMatchObject({ type: 'update-memo', key: 'node/100', cmmId: 'ACT-9', name: '共有名' })
  })

  it('osmid 一致だがローカルが新しい場合は更新として送る（id を引き継ぐ）', async () => {
    const memo = makeMemo({ cmmUpdatedAt: '2026-11-06T00:00:00Z', memo: '新メモ' })
    const activity = makeActivity({ id: 'ACT-9', updated_at: '2026-11-05 00:00:00' })
    const { calls } = mockCmm({ activities: [activity] })
    await syncMemos({ memos: [memo], ...SYNC_DEFAULTS })
    const body = JSON.parse(batchCall(calls).options.body)
    expect(body.updates).toEqual([{ ...memoToActivity(memo, BOOKS), id: 'ACT-9' }])
  })

  it('リモートにだけ存在する Activity を新規メモ（new-memo）として返す', async () => {
    const activity = makeActivity({ id: 'ACT-2', osmid: 'node/200', latitude: 35.5, longitude: 139.5, memo: '発見' })
    const { calls } = mockCmm({ activities: [activity] })
    const result = await syncMemos({ memos: [], ...SYNC_DEFAULTS })
    expect(batchCall(calls)).toBeUndefined()
    expect(result.imported).toEqual([
      {
        type: 'new-memo',
        key: 'node/200',
        cmmId: 'ACT-2',
        cmmUpdatedAt: '2026-11-01T00:00:00Z',
        name: 'テスト施設',
        memo: '発見',
        rating: 0,
        bookName: '公園',
        bookId: 'b-park',
        createBook: false,
        lat: 35.5,
        lon: 139.5,
        // (ピースG0) tags 項目が無い既存の投稿は従来どおり（tags は null）
        tags: null,
      },
    ])
  })

  it('(ピースG0) tags 付きの Activity を新規メモとして取り込む（tags がエントリに残る）', async () => {
    const activity = makeActivity({
      id: 'ACT-2',
      osmid: 'node/200',
      memo: '発見',
      tags: '{"amenity":"cafe","name":"遠くの喫茶店"}',
    })
    mockCmm({ activities: [activity] })
    const result = await syncMemos({ memos: [], ...SYNC_DEFAULTS })
    expect(result.errors).toEqual([])
    expect(result.imported[0]).toMatchObject({
      type: 'new-memo',
      key: 'node/200',
      tags: { amenity: 'cafe', name: '遠くの喫茶店' },
    })
  })

  it('(ピースG0) tags が不正な JSON でも空オブジェクトとして取り込み、同期全体は失敗しない', async () => {
    const activity = makeActivity({ id: 'ACT-2', osmid: 'node/200', tags: '{oops' })
    mockCmm({ activities: [activity] })
    const result = await syncMemos({ memos: [], ...SYNC_DEFAULTS })
    expect(result.errors).toEqual([])
    expect(result.imported).toHaveLength(1)
    expect(result.imported[0]).toMatchObject({ type: 'new-memo', key: 'node/200', tags: {} })
  })

  it('(ピースG0) update-memo の取り込みエントリにも tags が入る', async () => {
    const memo = makeMemo({ cmmId: 'ACT-1', cmmUpdatedAt: '2026-11-01T00:00:00Z' })
    const activity = makeActivity({
      id: 'ACT-1',
      updated_at: '2026-11-02 00:00:00',
      tags: '{"amenity":"cafe"}',
    })
    mockCmm({ activities: [activity] })
    const result = await syncMemos({ memos: [memo], ...SYNC_DEFAULTS })
    expect(result.imported).toHaveLength(1)
    expect(result.imported[0]).toMatchObject({ type: 'update-memo', key: 'node/100', tags: { amenity: 'cafe' } })
  })

  it('リモートの book がローカルに無い場合は createBook: true で返す', async () => {
    const activity = makeActivity({ id: 'ACT-2', osmid: 'node/200', book: '新しいブック' })
    mockCmm({ activities: [activity] })
    const result = await syncMemos({ memos: [], ...SYNC_DEFAULTS })
    expect(result.imported[0]).toMatchObject({ bookName: '新しいブック', bookId: null, createBook: true })
  })

  it('リモートの book が空ならデフォルトブックに入る', async () => {
    const activity = makeActivity({ id: 'ACT-2', osmid: 'node/200', book: '' })
    mockCmm({ activities: [activity] })
    const result = await syncMemos({ memos: [], ...SYNC_DEFAULTS })
    expect(result.imported[0]).toMatchObject({ bookName: '', bookId: 'default', createBook: false })
  })

  it('非公開ブックの cmmId 付きメモはリモートから削除する', async () => {
    const memo = makeMemo({ bookId: 'b-shop', cmmId: 'ACT-3' })
    const { calls } = mockCmm({ activities: [makeActivity({ id: 'ACT-3' })] })
    const result = await syncMemos({ memos: [memo], ...SYNC_DEFAULTS })
    const body = JSON.parse(batchCall(calls).options.body)
    expect(body.deletes).toEqual(['ACT-3'])
    expect(body.creates).toEqual([])
    expect(body.updates).toEqual([])
    expect(result.deleted).toEqual(['ACT-3'])
  })

  it('ごみ箱の cmmId 付きメモはリモートから削除する', async () => {
    const memo = makeMemo({ cmmId: 'ACT-4', deletedAt: '2026-11-01T00:00:00Z' })
    const { calls } = mockCmm({ activities: [makeActivity({ id: 'ACT-4' })] })
    await syncMemos({ memos: [memo], ...SYNC_DEFAULTS })
    const body = JSON.parse(batchCall(calls).options.body)
    expect(body.deletes).toEqual(['ACT-4'])
  })

  it('トンブストーンは削除される', async () => {
    const { calls } = mockCmm({ activities: [makeActivity({ id: 'TOMB-1', osmid: 'node/700' })] })
    const result = await syncMemos({ memos: [], books: BOOKS, tombstones: ['TOMB-1'], session: SESSION, lastSyncAt: null })
    const body = JSON.parse(batchCall(calls).options.body)
    expect(body.deletes).toEqual(['TOMB-1'])
    expect(result.deleted).toEqual(['TOMB-1'])
  })

  it('トンブストーンと cmmId が一致するメモは stale 扱いで作成に降格する', async () => {
    const memo = makeMemo({ cmmId: 'ACT-5' })
    const created = makeActivity({ id: 'NEW-5' })
    const { calls } = mockCmm({
      activities: [makeActivity({ id: 'ACT-5' })],
      batchBody: { status: 'ok', created: [created], updated: [], deleted: [] },
    })
    const result = await syncMemos({ memos: [memo], books: BOOKS, tombstones: ['ACT-5'], session: SESSION, lastSyncAt: null })
    const body = JSON.parse(batchCall(calls).options.body)
    expect(body.deletes).toEqual(['ACT-5'])
    expect(body.creates).toEqual([memoToActivity(memo, BOOKS)])
    // (Issue #76 W3) server 応答の created に送信元メモの localBookId が付与される
    expect(result.created).toEqual([{ ...created, localBookId: 'b-park' }])
  })

  it('osmid が一致する同じ冊子（非公開でも）のメモを持つ Activity は取り込まない', async () => {
    const localMemo = makeMemo({ id: 300, bookId: 'b-shop' })
    const activity = makeActivity({ id: 'ACT-6', osmid: 'node/300', book: '商店' })
    const { calls } = mockCmm({ activities: [activity] })
    const result = await syncMemos({ memos: [localMemo], ...SYNC_DEFAULTS })
    expect(result.imported).toEqual([])
    expect(batchCall(calls)).toBeUndefined()
  })

  it('(Issue #76 V4) 同じ osmid でも冊子が違えば別登録として取り込む', async () => {
    const localMemo = makeMemo({ id: 300, bookId: 'b-shop' })
    const activity = makeActivity({ id: 'ACT-6', osmid: 'node/300', book: '公園' })
    const { calls } = mockCmm({ activities: [activity] })
    const result = await syncMemos({ memos: [localMemo], ...SYNC_DEFAULTS })
    expect(result.imported).toHaveLength(1)
    expect(result.imported[0]).toMatchObject({ type: 'new-memo', key: 'node/300', bookId: 'b-park' })
    expect(batchCall(calls)).toBeUndefined()
  })

  it('ごみ箱のメモの osmid と一致する Activity も取り込まない', async () => {
    const localMemo = makeMemo({ id: 300, deletedAt: '2026-11-01T00:00:00Z' })
    const activity = makeActivity({ id: 'ACT-6', osmid: 'node/300' })
    const { calls } = mockCmm({ activities: [activity] })
    const result = await syncMemos({ memos: [localMemo], ...SYNC_DEFAULTS })
    expect(result.imported).toEqual([])
  })

  it('cmmId が指向する Activity が既に別のメモに対応付け済みの場合は stale 扱いする', async () => {
    // memoB（key node/100・cmmId なし）が osmid 経由で ACT-1 を先に取得し、
    // memoA（key node/101・cmmId=ACT-1）は stale → 新規作成に降格する
    const memoA = makeMemo({ id: 101, cmmId: 'ACT-1' })
    const memoB = makeMemo({ id: 100 })
    const activity = makeActivity({ id: 'ACT-1', osmid: 'node/100' })
    const created = makeActivity({ id: 'NEW-1', osmid: 'node/101' })
    const { calls } = mockCmm({ activities: [activity], batchBody: { status: 'ok', created: [created], updated: [], deleted: [] } })
    const result = await syncMemos({ memos: [memoB, memoA], ...SYNC_DEFAULTS })
    const body = JSON.parse(batchCall(calls).options.body)
    expect(body.creates).toEqual([memoToActivity(memoA, BOOKS)])
    expect(body.updates).toEqual([])
    expect(result.imported).toHaveLength(1)
    expect(result.imported[0]).toMatchObject({ type: 'update-memo', key: 'node/100', cmmId: 'ACT-1' })
    // (Issue #76 W3) server 応答の created に送信元メモの localBookId が付与される
    expect(result.created).toEqual([{ ...created, localBookId: 'b-park' }])
  })

  it('削除セットに入っている Activity には osmid で対応付けない', async () => {
    const memo = makeMemo()
    const activity = makeActivity({ id: 'ACT-7' })
    const created = makeActivity({ id: 'NEW-7' })
    const { calls } = mockCmm({ activities: [activity], batchBody: { status: 'ok', created: [created], updated: [], deleted: [] } })
    const result = await syncMemos({ memos: [memo], books: BOOKS, tombstones: ['ACT-7'], session: SESSION, lastSyncAt: null })
    const body = JSON.parse(batchCall(calls).options.body)
    expect(body.deletes).toEqual(['ACT-7'])
    expect(body.creates).toEqual([memoToActivity(memo, BOOKS)])
    expect(result.imported).toEqual([])
  })

  it('非公開ブックの cmmId 無しメモは何もしない', async () => {
    const memo = makeMemo({ bookId: 'b-shop' })
    const { calls } = mockCmm({ activities: [] })
    const result = await syncMemos({ memos: [memo], ...SYNC_DEFAULTS })
    expect(batchCall(calls)).toBeUndefined()
    expect(result.imported).toEqual([])
  })

  it('ごみ箱の cmmId 無しメモは何もしない', async () => {
    const memo = makeMemo({ deletedAt: '2026-11-01T00:00:00Z' })
    const { calls } = mockCmm({ activities: [] })
    const result = await syncMemos({ memos: [memo], ...SYNC_DEFAULTS })
    expect(batchCall(calls)).toBeUndefined()
  })

  it('取得失敗の場合はエラーを返して書き込まない（lastSyncAt は null）', async () => {
    const memo = makeMemo()
    mockCmm({ listStatus: 404 })
    const result = await syncMemos({ memos: [memo], ...SYNC_DEFAULTS })
    expect(result.errors).toHaveLength(1)
    expect(result.errors[0]).toMatchObject({ kind: 'network', status: 404, code: 'project_not_found' })
    expect(result.created).toEqual([])
    expect(result.lastSyncAt).toBeNull()
  })

  it('バッチの認証エラー（401）は auth 種で返る', async () => {
    const memo = makeMemo()
    mockCmm({ activities: [], batchStatus: 401, batchBody: { status: 'error', code: 'authentication_required' } })
    const result = await syncMemos({ memos: [memo], ...SYNC_DEFAULTS })
    expect(result.errors[0]).toMatchObject({ kind: 'auth', status: 401, code: 'authentication_required' })
    expect(result.created).toEqual([])
    expect(result.lastSyncAt).toBeNull()
  })

  it('バッチの検証エラー（422）は validation 種で返る', async () => {
    const memo = makeMemo()
    mockCmm({ activities: [], batchStatus: 422, batchBody: { status: 'error', code: 'validation_failed', errors: { name: 'too long' } } })
    const result = await syncMemos({ memos: [memo], ...SYNC_DEFAULTS })
    expect(result.errors[0]).toMatchObject({ kind: 'validation', status: 422, code: 'validation_failed' })
    expect(result.errors[0].details).toEqual({ name: 'too long' })
  })

  it('lastSyncAt は取得済み Activity の最新の updated_at になる', async () => {
    mockCmm({
      activities: [
        makeActivity({ id: 'A', updated_at: '2026-11-02 00:00:00' }),
        makeActivity({ id: 'B', osmid: 'node/201', updated_at: '2026-11-03 00:00:00' }),
      ],
    })
    const result = await syncMemos({ memos: [], ...SYNC_DEFAULTS })
    expect(result.lastSyncAt).toBe('2026-11-03T00:00:00Z')
  })

  it('同期時刻が渡されても認証済みの全件を取得する', async () => {
    const { calls } = mockCmm({ activities: [] })
    await syncMemos({ memos: [], books: BOOKS, tombstones: [], session: SESSION, lastSyncAt: '2026-11-01T00:00:00Z' })
    expect(calls[0].url).toBe('https://armd-01.sakura.ne.jp/machi-scrapbook-server/api/memos.php')
  })

  it('多数の変更でバッチが分割され、成功/失敗が区別されて返る', async () => {
    const memos = Array.from({ length: 1001 }, (_, i) => makeMemo({ id: 1000 + i }))
    const okCreated = makeActivity({ id: 'OK-1' })
    mockCmm({
      activities: [],
      batchStatuses: [422, 200],
      batchBodies: [
        { status: 'error', code: 'validation_failed' },
        { status: 'ok', created: [okCreated], updated: [], deleted: [] },
      ],
    })
    const result = await syncMemos({ memos, ...SYNC_DEFAULTS })
    expect(result.errors).toHaveLength(1)
    expect(result.errors[0].kind).toBe('validation')
    expect(result.created).toEqual([okCreated])
  })

  it('入力を mutate しない', async () => {
    const memo = makeMemo()
    const before = JSON.parse(JSON.stringify(memo))
    mockCmm({ activities: [] })
    await syncMemos({ memos: [memo], ...SYNC_DEFAULTS })
    expect(memo).toEqual(before)
  })

  it('不正形のメモ・Activity は安全にスキップされる', async () => {
    const activity = makeActivity({ id: 'ACT-2', osmid: 'node/200' })
    mockCmm({ activities: [null, 'x', 42, activity] })
    const result = await syncMemos({ memos: [null, { type: 'node' }, { id: 5 }, makeMemo({ id: 999, name: '別施設' })], ...SYNC_DEFAULTS })
    // node/200 の Activity は取り込まれ、node/999 のメモは created になる
    expect(result.imported).toHaveLength(1)
    expect(result.imported[0].key).toBe('node/200')
    expect(result.errors).toEqual([])
  })
})

/* ---------------------------------------------------------------------------
 * Issue #76 V4: マルチブック（同一 osmid の複数冊子登録）対応
 *
 * 同一 osmid の施設が複数の公開冊子に登録できるため、対応付け・取り込み・
 * 削除・書き戻しはすべて「osmid + 冊子」単位で行う（osmid 単体で紐付けず、
 * 混線しない）。削除は cmmId 単位、cmmId / cmmUpdatedAt の書き戻しは所属冊子に
 * 限定する。
 * ------------------------------------------------------------------------- */

describe('syncMemos（Issue #76 V4: マルチブック対応）', () => {
  const PUBLIC_BOOKS = [
    { id: 'default', name: 'デフォルト', createdAt: '2026-01-01T00:00:00Z', public: false },
    { id: 'b-a', name: '冊子A', createdAt: '2026-01-01T00:00:00Z', public: true },
    { id: 'b-b', name: '冊子B', createdAt: '2026-01-01T00:00:00Z', public: true },
  ]

  it('同一 osmid が 2 つの公開冊子にあり cmmId 無しのとき、book 名で正しく対応付けられる', async () => {
    const memoA = makeMemo({ bookId: 'b-a' })
    const memoB = makeMemo({ bookId: 'b-b' })
    const activityA = makeActivity({ id: 'ACT-A', osmid: 'node/100', book: '冊子A', updated_at: '2026-11-05 00:00:00' })
    const activityB = makeActivity({ id: 'ACT-B', osmid: 'node/100', book: '冊子B', updated_at: '2026-11-05 00:00:00' })
    const { calls } = mockCmm({ activities: [activityA, activityB] })
    const result = await syncMemos({ memos: [memoA, memoB], books: PUBLIC_BOOKS, tombstones: [], session: SESSION, lastSyncAt: null })
    expect(result.imported).toHaveLength(2)
    expect(result.imported[0]).toMatchObject({ type: 'update-memo', cmmId: 'ACT-A', bookId: 'b-a' })
    expect(result.imported[1]).toMatchObject({ type: 'update-memo', cmmId: 'ACT-B', bookId: 'b-b' })
    // 混線しないためバッチ書き込みは起きない
    expect(batchCall(calls)).toBeUndefined()
  })

  it('同一 osmid が 2 つの公開冊子にあり cmmId 無しのとき、リモートが 1 冊子分だけなら他は新規作成される', async () => {
    const memoA = makeMemo({ bookId: 'b-a' })
    const memoB = makeMemo({ bookId: 'b-b' })
    const activityA = makeActivity({ id: 'ACT-A', osmid: 'node/100', book: '冊子A', updated_at: '2026-11-05 00:00:00' })
    const created = makeActivity({ id: 'NEW-B', osmid: 'node/100' })
    const { calls } = mockCmm({ activities: [activityA], batchBody: { status: 'ok', created: [created], updated: [], deleted: [] } })
    const result = await syncMemos({ memos: [memoA, memoB], books: PUBLIC_BOOKS, tombstones: [], session: SESSION, lastSyncAt: null })
    const body = JSON.parse(batchCall(calls).options.body)
    // A は取り込み、B は新規作成（A の Activity に誤って紐付けられない）
    expect(result.imported).toHaveLength(1)
    expect(result.imported[0]).toMatchObject({ cmmId: 'ACT-A', bookId: 'b-a' })
    expect(body.creates).toHaveLength(1)
    expect(body.creates[0].book).toBe('冊子B')
  })

  it('両方に cmmId があり A だけ非公開化されたとき、削除セットには A だけが入り B に影響しない', async () => {
    const books = [
      { id: 'default', name: 'デフォルト', createdAt: '2026-01-01T00:00:00Z', public: false },
      { id: 'b-a', name: '冊子A', createdAt: '2026-01-01T00:00:00Z', public: false },
      { id: 'b-b', name: '冊子B', createdAt: '2026-01-01T00:00:00Z', public: true },
    ]
    const memoA = makeMemo({ bookId: 'b-a', cmmId: 'ACT-A' })
    const memoB = makeMemo({ bookId: 'b-b', cmmId: 'ACT-B' })
    // ACT-A はサーバーに実在（削除対象）。ACT-B は実在しない（死んだIDガードで除外される）
    const { calls } = mockCmm({ activities: [makeActivity({ id: 'ACT-A', book: '冊子A' })] })
    const result = await syncMemos({ memos: [memoA, memoB], books, tombstones: [], session: SESSION, lastSyncAt: null })
    const body = JSON.parse(batchCall(calls).options.body)
    expect(body.deletes).toEqual(['ACT-A'])
    expect(body.deletes).not.toContain('ACT-B')
    expect(result.deleted).toEqual(['ACT-A'])
  })

  it('リモートに同一 osmid で book が異なる 2 つの Activity がありローカルが 1 冊子分のとき、他は別登録として取り込まれる', async () => {
    const memoA = makeMemo({ bookId: 'b-a' })
    const activityA = makeActivity({ id: 'ACT-A', osmid: 'node/100', book: '冊子A', updated_at: '2026-11-05 00:00:00' })
    const activityB = makeActivity({ id: 'ACT-B', osmid: 'node/100', book: '冊子B', updated_at: '2026-11-05 00:00:00' })
    const { calls } = mockCmm({ activities: [activityA, activityB] })
    const result = await syncMemos({ memos: [memoA], books: PUBLIC_BOOKS, tombstones: [], session: SESSION, lastSyncAt: null })
    expect(result.imported).toHaveLength(2)
    expect(result.imported[0]).toMatchObject({ type: 'update-memo', cmmId: 'ACT-A', bookId: 'b-a' })
    expect(result.imported[1]).toMatchObject({ type: 'new-memo', cmmId: 'ACT-B', bookId: 'b-b' })
    expect(batchCall(calls)).toBeUndefined()
  })

  it('cmmId / cmmUpdatedAt の書き戻しはメモの所属冊子に限定され、他の冊子の登録に影響しない', async () => {
    const memoA = makeMemo({ bookId: 'b-a', cmmId: 'ACT-A', cmmUpdatedAt: '2026-11-01T00:00:00Z' })
    const memoB = makeMemo({ bookId: 'b-b', cmmId: 'ACT-B', cmmUpdatedAt: '2026-11-01T00:00:00Z' })
    // リモートは A だけ新しい（B は同じ）
    const activityA = makeActivity({ id: 'ACT-A', osmid: 'node/100', book: '冊子A', updated_at: '2026-11-05 00:00:00' })
    const activityB = makeActivity({ id: 'ACT-B', osmid: 'node/100', book: '冊子B', updated_at: '2026-11-01 00:00:00' })
    mockCmm({ activities: [activityA, activityB] })
    const result = await syncMemos({ memos: [memoA, memoB], books: PUBLIC_BOOKS, tombstones: [], session: SESSION, lastSyncAt: null })
    // A のみ取り込まれ、書き戻し（cmmId/cmmUpdatedAt）は A の所属冊子に限定される
    expect(result.imported).toHaveLength(1)
    expect(result.imported[0]).toMatchObject({ cmmId: 'ACT-A', bookId: 'b-a', cmmUpdatedAt: '2026-11-05T00:00:00Z' })
    expect(result.updated).toEqual([])
  })

  it('(Issue #76 W2) リモートに A の Activity だけ、ローカルに B のメモ（cmmId なし）だけなら B は新規作成になり A は別登録として取り込まれる', async () => {
    const memoB = makeMemo({ bookId: 'b-b' })
    const activityA = makeActivity({ id: 'ACT-A', osmid: 'node/100', book: '冊子A', updated_at: '2026-11-05 00:00:00' })
    const created = makeActivity({ id: 'NEW-B', osmid: 'node/100' })
    const { calls } = mockCmm({ activities: [activityA], batchBody: { status: 'ok', created: [created], updated: [], deleted: [] } })
    const result = await syncMemos({ memos: [memoB], books: PUBLIC_BOOKS, tombstones: [], session: SESSION, lastSyncAt: null })
    const body = JSON.parse(batchCall(calls).options.body)
    // B は A の Activity に誤って対応付かない → 新規作成になる
    expect(body.creates).toHaveLength(1)
    expect(body.creates[0].book).toBe('冊子B')
    expect(result.updated).toEqual([])
    // A の Activity は冊子が異なる別登録として取り込まれる
    expect(result.imported).toHaveLength(1)
    expect(result.imported[0]).toMatchObject({ type: 'new-memo', cmmId: 'ACT-A', bookId: 'b-a' })
  })

  it('(Issue #76 W2) 冊子名が一致する場合は従来どおり対応付ける（回帰）', async () => {
    const memoB = makeMemo({ bookId: 'b-b' })
    const activityB = makeActivity({ id: 'ACT-B', osmid: 'node/100', book: '冊子B', updated_at: '2026-11-05 00:00:00' })
    const { calls } = mockCmm({ activities: [activityB] })
    const result = await syncMemos({ memos: [memoB], books: PUBLIC_BOOKS, tombstones: [], session: SESSION, lastSyncAt: null })
    // book が一致するため対応付けられ、取り込み対象になる（新規作成ではない）
    expect(result.imported).toHaveLength(1)
    expect(result.imported[0]).toMatchObject({ type: 'update-memo', cmmId: 'ACT-B', bookId: 'b-b' })
    expect(result.created).toEqual([])
    expect(result.updated).toEqual([])
    expect(batchCall(calls)).toBeUndefined()
  })
})

describe('syncMemos（book_key による冊子解決）', () => {
  const BOOKKEY_BOOKS = [
    { id: 'default', name: 'デフォルト', createdAt: '2026-01-01T00:00:00Z', public: false, bookKey: 'bk_default' },
    { id: 'b-park', name: '公園', createdAt: '2026-01-01T00:00:00Z', public: true, bookKey: 'bk_park' },
    { id: 'b-shop', name: '商店', createdAt: '2026-01-01T00:00:00Z', public: true, bookKey: 'bk_shop' },
  ]

  it('book_key がローカルブックと一致し、名前が異なる場合、そのブックを参照し改名情報を付ける', async () => {
    const memo = makeMemo({ bookId: 'b-park', cmmId: 'ACT-1', cmmUpdatedAt: '2026-11-01T00:00:00Z' })
    const activity = makeActivity({ id: 'ACT-1', book_key: 'bk_park', book: '公園（改名）', updated_at: '2026-11-05 00:00:00' })
    const { calls } = mockCmm({
      activities: [activity],
      books: BOOKKEY_BOOKS.map((book) => ({
        book_key: book.bookKey,
        name: book.bookKey === activity.book_key ? activity.book : book.name,
        description: '',
        is_public: Number(book.public),
      })),
    })
    const result = await syncMemos({ memos: [memo], books: BOOKKEY_BOOKS, tombstones: [], session: SESSION, lastSyncAt: null })
    expect(batchCall(calls)).toBeUndefined()
    expect(result.imported).toHaveLength(1)
    expect(result.imported[0]).toMatchObject({ type: 'update-memo', cmmId: 'ACT-1', bookId: 'b-park', renameBookName: '公園（改名）' })
    expect(result.imported[0]).not.toHaveProperty('inheritBookKey')
  })

  it('book_key がローカルブックと一致し、名前も同一の場合、そのブックを参照する（改名・引き継ぎなし）', async () => {
    const memo = makeMemo({ bookId: 'b-park', cmmId: 'ACT-1', cmmUpdatedAt: '2026-11-01T00:00:00Z' })
    const activity = makeActivity({ id: 'ACT-1', book_key: 'bk_park', book: '公園', updated_at: '2026-11-05 00:00:00' })
    const { calls } = mockCmm({ activities: [activity] })
    const result = await syncMemos({ memos: [memo], books: BOOKKEY_BOOKS, tombstones: [], session: SESSION, lastSyncAt: null })
    expect(result.imported).toHaveLength(1)
    expect(result.imported[0]).toMatchObject({ type: 'update-memo', cmmId: 'ACT-1', bookId: 'b-park' })
    expect(result.imported[0]).not.toHaveProperty('renameBookName')
    expect(result.imported[0]).not.toHaveProperty('inheritBookKey')
  })

  it('book_key が一致しないが名前が一致する場合、リモートの book_key を引き継ぐ', async () => {
    const memo = makeMemo({ bookId: 'b-park', cmmId: 'ACT-1', cmmUpdatedAt: '2026-11-01T00:00:00Z' })
    const activity = makeActivity({ id: 'ACT-1', book_key: 'bk_remote', book: '公園', updated_at: '2026-11-05 00:00:00' })
    const { calls } = mockCmm({ activities: [activity] })
    const result = await syncMemos({ memos: [memo], books: BOOKKEY_BOOKS, tombstones: [], session: SESSION, lastSyncAt: null })
    expect(result.imported).toHaveLength(1)
    expect(result.imported[0]).toMatchObject({ type: 'update-memo', cmmId: 'ACT-1', bookId: 'b-park', inheritBookKey: 'bk_remote' })
  })

  it('book_key・名前とも一致しない場合、新規作成（createBook: true）しリモートの book_key を引き継ぐ', async () => {
    const memo = makeMemo({ bookId: 'b-park', cmmId: 'ACT-1', cmmUpdatedAt: '2026-11-01T00:00:00Z' })
    const activity = makeActivity({ id: 'ACT-1', book_key: 'bk_new', book: '知らない冊子', updated_at: '2026-11-05 00:00:00' })
    const { calls } = mockCmm({ activities: [activity] })
    const result = await syncMemos({ memos: [memo], books: BOOKKEY_BOOKS, tombstones: [], session: SESSION, lastSyncAt: null })
    expect(result.imported).toHaveLength(1)
    expect(result.imported[0]).toMatchObject({ type: 'update-memo', cmmId: 'ACT-1', createBook: true, inheritBookKey: 'bk_new' })
  })

  it('内容が同一でも Activity に book_key が無ければ、補完のために更新を送る', async () => {
    const memo = makeMemo({ bookId: 'b-park', cmmId: 'ACT-1', cmmUpdatedAt: '2026-11-01T00:00:00Z' })
    const activity = makeActivity({ id: 'ACT-1', book: '公園', updated_at: '2026-11-01 00:00:00' })
    const updated = makeActivity({ id: 'ACT-1', book_key: 'bk_park', book: '公園', updated_at: '2026-11-02 00:00:00' })
    const { calls } = mockCmm({ activities: [activity], batchBody: { status: 'ok', created: [], updated: [updated], deleted: [] } })
    const result = await syncMemos({ memos: [memo], books: BOOKKEY_BOOKS, tombstones: [], session: SESSION, lastSyncAt: null })
    const body = JSON.parse(batchCall(calls).options.body)
    expect(body.updates).toEqual([{ ...memoToActivity(memo, BOOKKEY_BOOKS), id: 'ACT-1' }])
    expect(body.updates[0].book_key).toBe('bk_park')
    expect(result.updated).toHaveLength(1)
  })

  it('Activity の book_key がローカルブックと一致し内容も同一なら、書き込まない', async () => {
    const memo = makeMemo({ bookId: 'b-park', cmmId: 'ACT-1', cmmUpdatedAt: '2026-11-01T00:00:00Z' })
    const activity = makeActivity({ id: 'ACT-1', book_key: 'bk_park', book: '公園', updated_at: '2026-11-01 00:00:00' })
    const { calls } = mockCmm({
      activities: [activity],
      books: BOOKKEY_BOOKS.map((book) => ({
        book_key: book.bookKey,
        name: book.bookKey === activity.book_key ? activity.book : book.name,
        description: '',
        is_public: Number(book.public),
      })),
    })
    const result = await syncMemos({ memos: [memo], books: BOOKKEY_BOOKS, tombstones: [], session: SESSION, lastSyncAt: null })
    expect(batchCall(calls)).toBeUndefined()
    expect(result.updated).toEqual([])
  })
})

/* ---------------------------------------------------------------------------
 * Issue #76: 同名冊子の誤突合防止
 *
 * 同名の冊子（同じ name を持つ複数のローカルブック）と同一 osmid の Activity が
 * 複数ある場合、byBook[0] で先頭を推測で選ばない。内容が一致する候補がちょうど
 * 1 件のときだけ対応付け、そうでない場合は対応付けも新規作成もせず保留として
 * 数える（unresolved）。取り込み側（resolveRemoteBook）も同じ方針。
 * ------------------------------------------------------------------------- */

describe('syncMemos（Issue #76: 同名冊子の安全性）', () => {
  const SAME_NAME_BOOKS = [
    { id: 'default', name: 'デフォルト', createdAt: '2026-01-01T00:00:00Z', public: false },
    { id: 'b-a', name: '同名', createdAt: '2026-01-01T00:00:00Z', public: true },
    { id: 'b-b', name: '同名', createdAt: '2026-01-01T00:00:00Z', public: true },
  ]

  it('同名候補が 2 件で内容がちょうど 1 件に一致するときは、その Activity に対応付ける', async () => {
    const memo = makeMemo({ bookId: 'b-a' })
    const activityA = makeActivity({ id: 'ACT-A', osmid: 'node/100', book: '同名', updated_at: '2026-11-05 00:00:00' })
    const activityB = makeActivity({ id: 'ACT-B', osmid: 'node/100', book: '同名', memo: 'メモB', updated_at: '2026-11-05 00:00:00' })
    // 一致する A は先頭ではない（先頭を推測で選ぶと B になる）
    mockCmm({ activities: [activityB, activityA] })
    const result = await syncMemos({ memos: [memo], books: SAME_NAME_BOOKS, tombstones: [], session: SESSION, lastSyncAt: null })
    // 内容で特定できた A に対応付けられる
    expect(result.imported).toHaveLength(1)
    expect(result.imported[0]).toMatchObject({ type: 'update-memo', cmmId: 'ACT-A', bookId: 'b-a' })
    expect(result.created).toEqual([])
    expect(result.updated).toEqual([])
    expect(result.unresolved).toBe(0)
  })

  it('同名候補が 2 件で内容が一致しないときは、対応付けも新規作成もせず保留として数える', async () => {
    const memo = makeMemo({ bookId: 'b-a', memo: 'メモA' })
    const activityA = makeActivity({ id: 'ACT-A', osmid: 'node/100', book: '同名', memo: 'メモA2', updated_at: '2026-11-05 00:00:00' })
    const activityB = makeActivity({ id: 'ACT-B', osmid: 'node/100', book: '同名', memo: 'メモB', updated_at: '2026-11-05 00:00:00' })
    mockCmm({ activities: [activityA, activityB] })
    const result = await syncMemos({ memos: [memo], books: SAME_NAME_BOOKS, tombstones: [], session: SESSION, lastSyncAt: null })
    expect(result.imported).toEqual([])
    expect(result.created).toEqual([])
    expect(result.updated).toEqual([])
    expect(result.unresolved).toBe(1)
  })

  it('同名候補が 2 件で内容が両方に一致するときは、対応付けも新規作成もせず保留として数える', async () => {
    const memo = makeMemo({ bookId: 'b-a' })
    const activityA = makeActivity({ id: 'ACT-A', osmid: 'node/100', book: '同名', updated_at: '2026-11-05 00:00:00' })
    const activityB = makeActivity({ id: 'ACT-B', osmid: 'node/100', book: '同名', updated_at: '2026-11-05 00:00:00' })
    mockCmm({ activities: [activityA, activityB] })
    const result = await syncMemos({ memos: [memo], books: SAME_NAME_BOOKS, tombstones: [], session: SESSION, lastSyncAt: null })
    expect(result.imported).toEqual([])
    expect(result.created).toEqual([])
    expect(result.updated).toEqual([])
    expect(result.unresolved).toBe(1)
  })

  it('同名候補がちょうど 1 件のときは従来どおり対応付ける（回帰）', async () => {
    const memo = makeMemo({ bookId: 'b-a' })
    const activityA = makeActivity({ id: 'ACT-A', osmid: 'node/100', book: '同名', updated_at: '2026-11-05 00:00:00' })
    mockCmm({ activities: [activityA] })
    const result = await syncMemos({ memos: [memo], books: SAME_NAME_BOOKS, tombstones: [], session: SESSION, lastSyncAt: null })
    expect(result.imported).toHaveLength(1)
    expect(result.imported[0]).toMatchObject({ type: 'update-memo', cmmId: 'ACT-A', bookId: 'b-a' })
    expect(result.created).toEqual([])
    expect(result.unresolved).toBe(0)
  })

  it('取り込み: 同名ブックが 2 本でローカルメモが無く、Activity の book が同名の場合、取り込みをスキップして保留として数える', async () => {
    const activity = makeActivity({ id: 'ACT-A', osmid: 'node/100', book: '同名', updated_at: '2026-11-05 00:00:00' })
    mockCmm({ activities: [activity] })
    const result = await syncMemos({ memos: [], books: SAME_NAME_BOOKS, tombstones: [], session: SESSION, lastSyncAt: null })
    expect(result.imported).toEqual([])
    expect(result.unresolved).toBe(1)
  })

  it('取り込み: 同名ブックが 2 本で同じ osmid のローカルメモがあるときは重複して取り込まれない', async () => {
    const memo = makeMemo({ bookId: 'b-a' })
    const activityA = makeActivity({ id: 'ACT-A', osmid: 'node/100', book: '同名', memo: 'メモA', updated_at: '2026-11-05 00:00:00' })
    const activityB = makeActivity({ id: 'ACT-B', osmid: 'node/100', book: '同名', memo: 'メモB', updated_at: '2026-11-05 00:00:00' })
    mockCmm({ activities: [activityA, activityB] })
    const result = await syncMemos({ memos: [memo], books: SAME_NAME_BOOKS, tombstones: [], session: SESSION, lastSyncAt: null })
    // メモは内容で特定できないため保留、Activity はどちらも取り込まれない
    expect(result.imported).toEqual([])
    expect(result.unresolved).toBe(1)
  })

  it('取り込み: book 名がローカルに無い場合は従来どおり新規ブック付きで取り込まれる（回帰）', async () => {
    const activity = makeActivity({ id: 'ACT-A', osmid: 'node/100', book: '新本集', updated_at: '2026-11-05 00:00:00' })
    mockCmm({ activities: [activity] })
    const result = await syncMemos({ memos: [], books: SAME_NAME_BOOKS, tombstones: [], session: SESSION, lastSyncAt: null })
    expect(result.imported).toHaveLength(1)
    expect(result.imported[0]).toMatchObject({ type: 'new-memo', cmmId: 'ACT-A', bookId: null, createBook: true, bookName: '新本集' })
    expect(result.unresolved).toBe(0)
  })
})

/* ---------------------------------------------------------------------------
 * マルチユーザー対応（ピースE）: 所有判定
 *
 * 所有の基準は「作成者」。通常経路（ログインIDがユーザーID形式）は
 * userid=<ログインID> でサーバ側に取り込みを絞り、取得できた投稿は最終
 * 更新者が別人でも自分のものとして扱う（手元の updated_by_userid 除外は
 * しない）。フォールバック経路（ログインIDがメールアドレス形式）は
 * userid を使わず、全件取得＋手元で updated_by_userid の完全一致と
 * cmmId 結び付きで判定する（推測で他人の投稿を取り込まない）。
 * ------------------------------------------------------------------------- */

describe('syncMemos（マルチユーザー: 所有判定）', () => {

  describe('Bearer で認証された本人の全件取得', () => {
    it('取得リクエストは Bearer 認証を使う', async () => {
      const { calls } = mockCmm()
      await syncMemos({ ...SYNC_DEFAULTS })
      expect(listCallsOf(calls)).toEqual([expect.objectContaining({
        options: { headers: { Authorization: 'Bearer test-token' } },
      })])
    })

    it('作成者が自分だが最終更新者が別人の投稿も取り込む（new-memo）', async () => {
      const activity = makeActivity({ id: 'MINE-1', osmid: 'way/999', updated_by_userid: 'other1' })
      mockCmm({ activities: [activity] })
      const result = await syncMemos({ memos: [], ...SYNC_DEFAULTS })
      expect(result.imported).toHaveLength(1)
      expect(result.imported[0].cmmId).toBe('MINE-1')
    })

    it('作成者が自分だが最終更新者が別人の投稿も更新の対象にする（cmmId 対応付け）', async () => {
      const memo = makeMemo({ cmmId: 'MINE-1', cmmUpdatedAt: '2026-11-02T00:00:00Z', memo: 'ローカル新メモ' })
      const activity = makeActivity({ id: 'MINE-1', updated_at: '2026-11-01 00:00:00', updated_by_userid: 'other1', memo: '古い' })
      const updated = makeActivity({ id: 'MINE-1' })
      const { calls } = mockCmm({ activities: [activity], batchBody: { status: 'ok', created: [], updated: [updated], deleted: [] } })
      const result = await syncMemos({ memos: [memo], ...SYNC_DEFAULTS })
      const body = JSON.parse(batchCall(calls).options.body)
      // ローカル（11-02）がリモート（11-01）より新しく内容が異なる → update
      expect(body.updates).toEqual([expect.objectContaining({ id: 'MINE-1', memo: 'ローカル新メモ' })])
      expect(body.creates).toEqual([])
      expect(result.imported).toEqual([])
      // (Issue #76 W3) server 応答の updated に送信元メモの localBookId が付与される
      expect(result.updated).toEqual([{ ...updated, localBookId: 'b-park' }])
    })

    it('自分の投稿は従来どおり取り込まれる（new-memo）', async () => {
      const mine = makeActivity({ id: 'MINE-1', osmid: 'way/999' })
      mockCmm({ activities: [mine] })
      const result = await syncMemos({ memos: [], ...SYNC_DEFAULTS })
      expect(result.imported).toHaveLength(1)
      expect(result.imported[0].cmmId).toBe('MINE-1')
    })

    it('cmmId 無しの公開メモは、同一 osmid の自分の投稿と対応付いて取り込む', async () => {
      const memo = makeMemo()
      const mine = makeActivity({ id: 'MINE-1', updated_at: '2026-11-02 00:00:00', name: 'リモート名' })
      mockCmm({ activities: [mine] })
      const result = await syncMemos({ memos: [memo], ...SYNC_DEFAULTS })
      expect(result.imported).toHaveLength(1)
      expect(result.imported[0].cmmId).toBe('MINE-1')
      expect(result.imported[0].key).toBe('node/100')
    })

    it('最終更新者が別人でもリモートが新しい場合は取り込む（updated_at 比較は従来どおり）', async () => {
      const memo = makeMemo({ cmmId: 'MINE-1', cmmUpdatedAt: '2026-11-01T00:00:00Z' })
      const activity = makeActivity({ id: 'MINE-1', updated_at: '2026-11-02 00:00:00', updated_by_userid: 'other1', name: 'リモート名' })
      mockCmm({ activities: [activity] })
      const result = await syncMemos({ memos: [memo], ...SYNC_DEFAULTS })
      expect(result.imported).toHaveLength(1)
      expect(result.imported[0].key).toBe('node/100')
      expect(result.imported[0].name).toBe('リモート名')
      expect(result.updated).toEqual([])
    })

    it('他人の投稿は削除候補（deleteSet）に入らない', async () => {
      const other = makeActivity({ id: 'OTHER-1', updated_by_userid: 'other1' })
      const mine = makeActivity({ id: 'ACT-MINE', osmid: 'node/800' })
      const { calls } = mockCmm({ activities: [other, mine] })
      const result = await syncMemos({ memos: [], ...SYNC_DEFAULTS, tombstones: ['ACT-MINE'] })
      const body = JSON.parse(batchCall(calls).options.body)
      expect(body.deletes).toEqual(['ACT-MINE'])
      expect(result.deleted).toEqual(['ACT-MINE'])
    })
  })

  it.each([null, { ...SESSION, userid: '' }])(
    '有効な公開ユーザーIDのないセッションでは取得・書き込みを行わない',
    async (session) => {
      const { calls } = mockCmm()
      const result = await syncMemos({ ...SYNC_DEFAULTS, session })
      expect(result.errors).toEqual([expect.objectContaining({ kind: 'auth' })])
      expect(calls).toEqual([])
    },
  )
})

describe('syncMemos（local-facilities-public: ローカル施設の同期）', () => {
  function makeLocalFacility(overrides = {}) {
    return {
      type: 'local',
      id: 'uuid-1234',
      name: 'ローカルカフェ',
      lat: 35.1,
      lon: 139.1,
      tags: { name: 'ローカルカフェ' },
      memo: '',
      rating: 0,
      bookId: 'b-park',
      addedAt: '2026-01-01T00:00:00.000Z',
      ...overrides,
    }
  }

  it('isSyncableMemo はローカル施設（type local・文字列 UUID）を許可する', () => {
    expect(isSyncableMemo(makeLocalFacility())).toBe(true)
    expect(isSyncableMemo(makeMemo())).toBe(true)
    expect(isSyncableMemo({ type: 'node', id: '123' })).toBe(false)
    expect(isSyncableMemo({ type: 'local', id: '' })).toBe(false)
    expect(isSyncableMemo(null)).toBe(false)
  })

  it('公開冊子のローカル施設は created として送信される（名前・座標・tags・osmid）', async () => {
    const createdLocal = makeActivity({ id: 'NEW-LOCAL-1', osmid: 'local/uuid-1234', name: 'ローカルカフェ' })
    const { calls } = mockCmm({ activities: [], batchBody: { status: 'ok', created: [createdLocal], updated: [], deleted: [] } })
    const result = await syncMemos({ memos: [makeLocalFacility()], ...SYNC_DEFAULTS })
    expect(result.errors).toEqual([])
    expect(result.created).toHaveLength(1)
    expect(result.deleted).toEqual([])
    expect(result.migrated).toEqual([])
    expect(result.excludedLocal).toBeUndefined()
    const body = JSON.parse(batchCall(calls).options.body)
    expect(body.creates).toHaveLength(1)
    expect(body.creates[0].osmid).toBe('local/uuid-1234')
    expect(body.creates[0].name).toBe('ローカルカフェ')
    expect(body.creates[0].latitude).toBe(35.1)
    expect(body.creates[0].longitude).toBe(139.1)
    expect(JSON.parse(body.creates[0].tags)).toEqual({ name: 'ローカルカフェ' })
  })

  it('非公開冊子のローカル施設は送信されない', async () => {
    const { calls } = mockCmm({ activities: [] })
    const result = await syncMemos({
      memos: [makeLocalFacility({ bookId: 'b-shop' })],
      ...SYNC_DEFAULTS,
    })
    expect(result.errors).toEqual([])
    expect(result.created).toEqual([])
    expect(calls.filter((c) => c.url.includes('/api/sync.php'))).toEqual([])
  })

  it('削除された（ごみ箱の）ローカル施設に cmmId があれば削除候補になる', async () => {
    const { calls } = mockCmm({ activities: [makeActivity({ id: 'CMM-LOCAL-1', osmid: 'local/uuid-1234' })] })
    const result = await syncMemos({
      memos: [makeLocalFacility({ cmmId: 'CMM-LOCAL-1', deletedAt: '2026-01-01T00:00:00Z' })],
      ...SYNC_DEFAULTS,
    })
    expect(result.errors).toEqual([])
    expect(result.deleted).toEqual(['CMM-LOCAL-1'])
    const body = JSON.parse(batchCall(calls).options.body)
    expect(body.deletes).toEqual(['CMM-LOCAL-1'])
  })

  it('非公開冊子へ移ったローカル施設に cmmId があれば削除候補になる', async () => {
    const { calls } = mockCmm({ activities: [makeActivity({ id: 'CMM-LOCAL-1', osmid: 'local/uuid-1234' })] })
    const result = await syncMemos({
      memos: [makeLocalFacility({ cmmId: 'CMM-LOCAL-1', bookId: 'b-shop' })],
      ...SYNC_DEFAULTS,
    })
    expect(result.deleted).toEqual(['CMM-LOCAL-1'])
    const body = JSON.parse(batchCall(calls).options.body)
    expect(body.deletes).toEqual(['CMM-LOCAL-1'])
  })

  it('ローカル施設とリモートの同一 osmid Activity が対応し、差分がなければ更新されない', async () => {
    const { calls } = mockCmm({
      activities: [makeActivity({
        id: 'CMM-LOCAL-1',
        osmid: 'local/uuid-1234',
        name: 'ローカルカフェ',
        latitude: 35.1,
        longitude: 139.1,
        tags: JSON.stringify({ name: 'ローカルカフェ' }),
        book: '公園',
      })],
    })
    const result = await syncMemos({
      memos: [makeLocalFacility({ cmmId: 'CMM-LOCAL-1', cmmUpdatedAt: '2026-11-02T00:00:00Z' })],
      ...SYNC_DEFAULTS,
    })
    expect(result.errors).toEqual([])
    expect(result.created).toEqual([])
    expect(result.updated).toEqual([])
    expect(result.deleted).toEqual([])
    expect(result.imported).toEqual([])
    expect(result.migrated).toEqual([])
    expect(calls.filter((c) => c.url.includes('/api/sync.php'))).toEqual([])
  })

  it('リモートにだけローカル施設 Activity があれば新規メモとして取り込まれる（local/... キー）', async () => {
    mockCmm({ activities: [makeActivity({ id: 'ACT-LOCAL-1', osmid: 'local/uuid-remote' })] })
    const result = await syncMemos({ memos: [], ...SYNC_DEFAULTS })
    expect(result.errors).toEqual([])
    expect(result.deleted).toEqual([])
    expect(result.imported).toHaveLength(1)
    expect(result.imported[0]).toMatchObject({
      type: 'new-memo',
      key: 'local/uuid-remote',
      cmmId: 'ACT-LOCAL-1',
    })
  })

  it('ローカル施設と OSM メモの同時同期では両方が送信される', async () => {
    const createdOsm = makeActivity({ id: 'NEW-OSM-1', osmid: 'node/100' })
    const createdLocal = makeActivity({ id: 'NEW-LOCAL-1', osmid: 'local/uuid-1234' })
    const { calls } = mockCmm({
      activities: [],
      batchBody: { status: 'ok', created: [createdOsm, createdLocal], updated: [], deleted: [] },
    })
    const result = await syncMemos({ memos: [makeLocalFacility(), makeMemo()], ...SYNC_DEFAULTS })
    expect(result.errors).toEqual([])
    expect(result.created).toHaveLength(2)
    const body = JSON.parse(batchCall(calls).options.body)
    expect(body.creates).toHaveLength(2)
    const osmids = body.creates.map((a) => a.osmid)
    expect(osmids).toContain('node/100')
    expect(osmids).toContain('local/uuid-1234')
  })

  it('サーバー側で OSM ID に切り替わった場合、migrated エントリになる（update 送信しない）', async () => {
    const { calls } = mockCmm({
      activities: [makeActivity({
        id: 'CMM-LOCAL-1',
        osmid: 'node/778899',
        name: 'ローカルカフェ（登録後）',
        memo: 'OpenStreetMapに登録されました',
        rating: '4',
      })],
    })
    const result = await syncMemos({
      memos: [makeLocalFacility({ cmmId: 'CMM-LOCAL-1' })],
      ...SYNC_DEFAULTS,
    })
    expect(result.errors).toEqual([])
    expect(result.created).toEqual([])
    expect(result.updated).toEqual([])
    expect(result.deleted).toEqual([])
    expect(result.imported).toEqual([])
    expect(result.migrated).toHaveLength(1)
    expect(result.migrated[0]).toMatchObject({
      type: 'migrate-local',
      uuid: 'uuid-1234',
      localKey: 'local/uuid-1234',
      osmType: 'node',
      osmId: '778899',
      key: 'node/778899',
      cmmId: 'CMM-LOCAL-1',
      name: 'ローカルカフェ（登録後）',
      memo: 'OpenStreetMapに登録されました',
      rating: 4,
      bookId: 'b-park',
    })
    // 切り替え後の Activity に update を送らない（local/<UUID> へ戻さない）
    expect(calls.filter((c) => c.url.includes('/api/sync.php'))).toEqual([])
  })

  it('切り替えエントリは way 型にも対応する', async () => {
    mockCmm({ activities: [makeActivity({ id: 'CMM-LOCAL-1', osmid: 'way/12345' })] })
    const result = await syncMemos({
      memos: [makeLocalFacility({ cmmId: 'CMM-LOCAL-1' })],
      ...SYNC_DEFAULTS,
    })
    expect(result.migrated).toHaveLength(1)
    expect(result.migrated[0]).toMatchObject({ osmType: 'way', osmId: '12345', key: 'way/12345' })
  })

  it('リモートの osmid が local/<UUID> のままなら従来どおり更新判定する', async () => {
    const { calls } = mockCmm({
      activities: [makeActivity({ id: 'CMM-LOCAL-1', osmid: 'local/uuid-1234', name: '変更後' })],
    })
    const result = await syncMemos({
      memos: [makeLocalFacility({ cmmId: 'CMM-LOCAL-1', name: '変更前', cmmUpdatedAt: '2026-12-01T00:00:00Z' })],
      ...SYNC_DEFAULTS,
    })
    expect(result.migrated).toEqual([])
    // 名前が変わっているため update 対象（差分あり・local/<UUID> のまま送る）
    const body = JSON.parse(batchCall(calls).options.body)
    expect(body.updates).toHaveLength(1)
    expect(body.updates[0].osmid).toBe('local/uuid-1234')
  })
})

/* ---------------------------------------------------------------------------
 * 死んだIDガード（2026-12-08 障害対応）
 *
 * サーバーに存在しない投稿ID（activity_key）への更新・削除を送ると、サーバー側の
 * 一括保存全体が 403 でロールバックするため、実在確認（自分の投稿の全件取得）
 * なしに死んだIDを送らない。
 */
describe('syncMemos（死んだIDガード: 実在しない activity_key への更新・削除）', () => {
  const SINCE = '2026-11-01T00:00:00Z'

  it('死んだIDへの削除（墓標）は全件確認後に送られず、他の作成・更新は正常に送られる', async () => {
    const memoCreate = makeMemo()
    const memoUpdate = makeMemo({ cmmId: 'ACT-OK', cmmUpdatedAt: SINCE, memo: 'ローカル更新' })
    const { calls } = mockCmm({
      activities: [makeActivity({ id: 'ACT-OK', osmid: 'node/200' })],
    })
    const result = await syncMemos({
      memos: [memoCreate, memoUpdate], books: BOOKS, tombstones: ['DEAD-1'], session: SESSION, lastSyncAt: SINCE,
    })
    expect(listCallsOf(calls)).toHaveLength(1)
    const body = JSON.parse(batchCall(calls).options.body)
    // 死んだID（墓標）の削除は送らない（削除できた件数にも数えない）
    expect(body.deletes).toEqual([])
    expect(result.deleted).toEqual([])
    // 他の作成・更新は正常に送られる
    expect(body.creates).toEqual([memoToActivity(memoCreate, BOOKS)])
    expect(body.updates).toEqual([{ ...memoToActivity(memoUpdate, BOOKS), id: 'ACT-OK' }])
    expect(result.errors).toEqual([])
  })

  it('死んだIDの更新は osmid＋冊子で全件セット内の投稿に再リンクされ、新しいIDで更新される', async () => {
    const memo = makeMemo({ cmmId: 'DEAD-1', cmmUpdatedAt: SINCE, memo: 'ローカル新メモ' })
    const { calls } = mockCmm({
      activities: [makeActivity({ id: 'NEW-KEY', osmid: 'node/100' })],
    })
    await syncMemos({ memos: [memo], books: BOOKS, tombstones: [], session: SESSION, lastSyncAt: SINCE })
    const body = JSON.parse(batchCall(calls).options.body)
    // 死んだIDは送らず、再リンク先の新しいIDで更新する
    expect(body.updates).toEqual([{ ...memoToActivity(memo, BOOKS), id: 'NEW-KEY' }])
    expect(body.creates).toEqual([])
    expect(body.deletes).toEqual([])
  })

  it('死んだIDの更新で再リンク先が無ければ、新規作成として送られる', async () => {
    const memo = makeMemo({ cmmId: 'DEAD-1', cmmUpdatedAt: SINCE, memo: 'ローカル新メモ' })
    const created = makeActivity({ id: 'NEW-1', osmid: 'node/100' })
    const { calls } = mockCmm({
      // 全件取得でも同じ osmid の投稿は存在しない
      batchBody: { status: 'ok', created: [created], updated: [], deleted: [] },
    })
    const result = await syncMemos({ memos: [memo], books: BOOKS, tombstones: [], session: SESSION, lastSyncAt: SINCE })
    const body = JSON.parse(batchCall(calls).options.body)
    // 死んだIDでの更新は送らず、新規作成として送る（新しい cmmId が書き戻される）
    expect(body.updates).toEqual([])
    expect(body.creates).toEqual([memoToActivity(memo, BOOKS)])
    expect(result.created).toEqual([{ ...created, localBookId: 'b-park' }])
    expect(result.errors).toEqual([])
  })

  it('再リンク候補が複数で特定できなければ保留（unresolved）になり、誤った更新も作成もされない', async () => {
    const AMBIG_BOOKS = [
      { id: 'b-a', name: '冊子A', createdAt: '2026-01-01T00:00:00Z', public: true },
      { id: 'b-b', name: '冊子B', createdAt: '2026-01-01T00:00:00Z', public: true },
    ]
    const memo = makeMemo({ bookId: 'b-a', cmmId: 'DEAD-1', cmmUpdatedAt: SINCE, memo: 'ローカル新メモ' })
    // 同一 osmid・同一冊子名の候補が複数あり、内容の一致では特定できない
    const { calls } = mockCmm({
      activities: [
          makeActivity({ id: 'ACT-X', osmid: 'node/100', book: '冊子A', memo: 'リモートX' }),
          makeActivity({ id: 'ACT-Y', osmid: 'node/100', book: '冊子A', memo: 'リモートY' }),
      ],
    })
    const result = await syncMemos({ memos: [memo], books: AMBIG_BOOKS, tombstones: [], session: SESSION, lastSyncAt: SINCE })
    // 推測で選ばない: 更新も作成もせず、保留として数える
    expect(result.unresolved).toBe(1)
    expect(batchCall(calls)).toBeUndefined()
    expect(result.created).toEqual([])
    expect(result.updated).toEqual([])
  })

  it('全件取得が失敗したら、存在を確認できない ID を送らない', async () => {
    const memo = makeMemo({ cmmId: 'DEAD-1', cmmUpdatedAt: SINCE, memo: 'ローカル新メモ' })
    const { calls } = mockCmm({ listStatus: 500 })
    const result = await syncMemos({
      memos: [memo], books: BOOKS, tombstones: ['DEAD-T'], session: SESSION, lastSyncAt: SINCE,
    })
    // 全件取得の失敗はエラーとして表示し、lastSyncAt は変更しない
    expect(result.errors).toHaveLength(1)
    expect(result.lastSyncAt).toBeNull()
    expect(batchCall(calls)).toBeUndefined()
  })

  it('全件取得は一度で済み、取り込みだけの場合は書き込まない', async () => {
    // リモートが新しく取り込みのみの計画（更新・削除なし）
    const { calls } = mockCmm({ activities: [makeActivity({ id: 'ACT-NEW', updated_at: '2026-11-05 00:00:00', name: 'リモート名' })] })
    const result = await syncMemos({ memos: [], books: BOOKS, tombstones: [], session: SESSION, lastSyncAt: SINCE })
    const list = listCallsOf(calls)
    expect(list).toHaveLength(1)
    expect(list[0].url).toMatch(/\/api\/memos\.php$/)
    expect(result.imported).toHaveLength(1)
    expect(batchCall(calls)).toBeUndefined()
    expect(result.errors).toEqual([])
  })

  it('再現シナリオ: ローカルの cmmId が全て旧ID、リモートは全件新しいID（osmid＋冊子一致）で同期が成功する', async () => {
    const memo1 = makeMemo({ cmmId: 'OLD-1', cmmUpdatedAt: SINCE, memo: 'メモ1' })
    const memo2 = makeMemo({ id: 200, cmmId: 'OLD-2', cmmUpdatedAt: SINCE, memo: 'メモ2' })
    const memo3 = makeMemo({ id: 300, cmmId: 'OLD-3', cmmUpdatedAt: SINCE, memo: 'メモ3' })
    const { calls } = mockCmm({
      // 増分取得では旧IDは出ない。全件取得では 2026-12-07 の再作成で新しい activity_key になった
      // 投稿が返る（memo1/memo2 は osmid＋冊子が一致 → 再リンク、memo3 は存在しない → 新規作成）
      activities: [
          makeActivity({ id: 'ACT-NEW-1', osmid: 'node/100', book: '公園' }),
          makeActivity({ id: 'ACT-NEW-2', osmid: 'node/200', book: '公園' }),
      ],
      batchBody: {
        status: 'ok',
        created: [makeActivity({ id: 'NEW-3', osmid: 'node/300' })],
        updated: [makeActivity({ id: 'ACT-NEW-1', osmid: 'node/100' }), makeActivity({ id: 'ACT-NEW-2', osmid: 'node/200' })],
        deleted: [],
      },
    })
    const result = await syncMemos({ memos: [memo1, memo2, memo3], books: BOOKS, tombstones: [], session: SESSION, lastSyncAt: SINCE })
    const body = JSON.parse(batchCall(calls).options.body)
    // 旧ID（OLD-1〜3）は1件も送られず、再リンク先の新しいIDで更新される
    const sentIds = body.updates.map((a) => a.id)
    expect(sentIds).toEqual(['ACT-NEW-1', 'ACT-NEW-2'])
    expect(JSON.stringify(body)).not.toContain('OLD-')
    // 再リンク先が無い memo3 は新規作成
    expect(body.creates).toEqual([memoToActivity(memo3, BOOKS)])
    // 同期は成功し、作成・更新結果と書き戻し（localBookId）が従来通り返る
    expect(result.errors).toEqual([])
    expect(result.created).toEqual([{ ...makeActivity({ id: 'NEW-3', osmid: 'node/300' }), localBookId: 'b-park' }])
    expect(result.updated).toHaveLength(2)
    expect(result.updated.map((a) => a.localBookId)).toEqual(['b-park', 'b-park'])
  })
})

describe('専用サーバーの冊子メタ情報', () => {
  const localBook = { id: 'b-park', bookKey: 'park', name: '公園', public: true }
  const remoteBook = { book_key: 'park', name: '公園', is_public: 1, description: 'サーバーの説明' }

  it('テーマだけの変更を送り、未編集なら他端末からの変更を取り込む', async () => {
    const { calls } = mockCmm({ books: [{ ...remoteBook, theme: 'sky' }] })
    const result = await syncMemos({ session: SESSION, books: [{ ...localBook, theme: 'sakura', cmmTheme: 'green' }] })
    expect(batchBodiesOf(calls)[0].books[0].theme).toBe('sakura')
    expect(result.importedBooks[0]).toMatchObject({ theme: 'sakura', cmmTheme: 'sakura' })
    const remote = await syncMemos({ session: SESSION, books: [{ ...localBook, theme: 'green', cmmTheme: 'green' }] })
    expect(remote.importedBooks[0]).toMatchObject({ theme: 'sky', cmmTheme: 'sky' })
  })

  it('メモの差分がなくても冊子の説明文を送る', async () => {
    const { calls } = mockCmm({ books: [remoteBook] })
    const result = await syncMemos({
      session: SESSION,
      books: [{ ...localBook, description: 'ローカルの編集', cmmDescription: '以前の説明' }],
    })
    expect(batchBodiesOf(calls)).toEqual([{
      books: [{ ...remoteBook, is_public: true, description: 'ローカルの編集' }],
      creates: [], updates: [], deletes: [],
    }])
    expect(result.importedBooks[0]).toMatchObject({ cmmDescription: 'ローカルの編集' })
  })

  it('未編集の説明文を取り込み、同じキーの非公開冊子を自動公開しない', async () => {
    const { calls } = mockCmm({
      books: [{ ...remoteBook, is_public: 0 }],
      activities: [makeActivity({ id: 'sqlite:17', book_key: 'park' })],
    })
    const result = await syncMemos({
      session: SESSION,
      books: [{ ...localBook, description: '以前の説明', cmmDescription: '以前の説明' }],
      memos: [makeMemo({ cmmId: 'sqlite:17' })],
    })
    expect(batchCall(calls)).toBeUndefined()
    expect(result.importedBooks[0]).toMatchObject({ id: localBook.id, public: false, description: 'サーバーの説明' })
    expect(result.imported[0]).toMatchObject({ type: 'update-memo', cmmId: 'sqlite:17' })
  })

  it('冊子の移動を、移動先への更新と旧行の削除として一緒に送る', async () => {
    const oldBook = { book_key: 'old', name: '移動元', is_public: 1, description: '' }
    const { calls } = mockCmm({
      books: [oldBook, remoteBook],
      activities: [makeActivity({ id: 'sqlite:17', book_key: 'old', book: '移動元' })],
      batchBody: { created: [], updated: [{ id: 'sqlite:18', osmid: 'node/100', book_key: 'park' }],
        deleted: ['sqlite:17'] },
    })
    const result = await syncMemos({
      session: SESSION,
      books: [localBook, { id: 'b-old', bookKey: 'old', name: '移動元', public: true }],
      memos: [makeMemo({ cmmId: 'sqlite:17' })],
    })
    expect(batchBodiesOf(calls)[0]).toMatchObject({
      updates: [{ id: 'sqlite:17', osmid: 'node/100', book_key: 'park' }],
      deletes: ['sqlite:17'],
    })
    expect(result.updated[0]).toMatchObject({ id: 'sqlite:18', localBookId: localBook.id })
    expect(result.deleted).toEqual(['sqlite:17'])
  })
})

it.each([false, true])('削除した冊子を古い端末が再送しても同期しない（サーバー確認済み=%s）', async (confirmed) => {
  const book = { id: 'local-book', bookKey: 'deleted-book', name: '削除済み', public: true }
  const writeBatch = vi.fn(async () => ({ created: [], updated: [], deleted: [] }))
  const session = {
    userid: 'user1',
    writeBatch,
    readSnapshot: async () => ({
      books: [{ book_key: book.bookKey, name: book.name, is_public: 1 }],
      activities: [{ id: 'act/7', osmid: 'node/55', book_key: book.bookKey }],
      deletedBookKeys: confirmed ? [book.bookKey] : [],
    }),
  }
  const result = await syncMemos({
    books: [book],
    memos: [{ type: 'node', id: 55, bookId: book.id }],
    deletedBookKeys: confirmed ? [] : [book.bookKey],
    session,
  })
  expect(result.importedBooks).toEqual([])
  expect(result.imported).toEqual([])
  if (confirmed) {
    expect(result.deletedBookKeys).toEqual([book.bookKey])
    expect(writeBatch).not.toHaveBeenCalled()
  } else {
    expect(writeBatch).toHaveBeenCalledWith({
      deleted_books: [book.bookKey], creates: [], updates: [], deletes: [],
    })
  }
})
