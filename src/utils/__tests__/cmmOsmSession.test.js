// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://machi-scrapbook.openacrossbase.net/"}
import { webcrypto } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getCmmOsmSession,
  getActiveBearerToken,
  resumeCmmOsmSync,
  startCmmOsmLogin,
  takeAdminLoginHandoff,
  takeCmmOsmReturn,
} from '../cmmOsmSession.js'

const adminHandoffKey = 'machi-admin-handoff-v1'
const sessionKey = 'machi-cmm-session-v1'

const origin = 'https://machi-scrapbook.openacrossbase.net'
const callbackPath = '/oauth/callback/'
const storageKey = 'machi-cmm-oauth-v1'
const verifier = '1'.repeat(64)
const state = '2'.repeat(48)
const token = '3'.repeat(64)
const profile = { token, userid: 'OSM 表示名 @ 地図', osm_id: 789 }
const server = 'https://armd-01.sakura.ne.jp/machi-scrapbook-server'

beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto)
  sessionStorage.clear()
  localStorage.clear()
  window.history.replaceState(null, '', '/')
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function setCallback(params, saved = { verifier, state, startedAt: Date.now(), search: '?keyword=park' }) {
  if (saved) sessionStorage.setItem(storageKey, JSON.stringify(saved))
  window.history.replaceState(null, '', callbackPath + '?' + new URLSearchParams(params))
  resumeCmmOsmSync()
  return takeCmmOsmReturn()
}

it('PKCE と state を作ってから登録済みの認可開始ページへ遷移する', async () => {
  const realWindow = window
  const assign = vi.fn()
  vi.stubGlobal('window', { ...realWindow, location: { origin, search: '?view=memo', assign } })
  await startCmmOsmLogin()
  const pending = JSON.parse(sessionStorage.getItem(storageKey))
  const url = new URL(assign.mock.calls[0][0])
  const hash = await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode(pending.verifier))

  expect(url.origin + url.pathname).toBe('https://www.openstreetmap.org/oauth2/authorize')
  expect(Object.fromEntries(url.searchParams)).toEqual({
    client_id: expect.stringMatching(/\S/),
    redirect_uri: origin + callbackPath,
    response_type: 'code',
    scope: 'read_prefs',
    code_challenge: Buffer.from(hash).toString('base64url'),
    code_challenge_method: 'S256',
    state: pending.state,
  })
  expect(pending.verifier).toMatch(/^[a-f0-9]{64}$/)
  expect(pending.state).toMatch(/^[a-f0-9]{48}$/)
  expect(pending.search).toBe('?view=memo')
})

it('認可コードを一度だけ交換し、取得と一括保存に Bearer トークンを使う', async () => {
  const book = { book_key: 'park', name: '公園', is_public: 0, description: '説明' }
  const point = { osmid: 'node/20', book_key: 'park' }
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json(profile))
    .mockResolvedValueOnce(Response.json({
      books: [book],
      memos: [{ id: 12, ...point, book_name: '公園', tags: { leisure: 'park' } }],
    }))
    .mockResolvedValueOnce(Response.json({
      created: [{ ...point, id: 13 }], updated: [{ ...point, id: 12 }], deleted: [11],
    }))
  vi.stubGlobal('fetch', fetch)

  const pending = setCallback({ code: 'valid-code', state })
  expect(window.location.pathname + window.location.search).toBe('/?keyword=park&view=memo')
  expect(sessionStorage.getItem(storageKey)).toBeNull()
  expect(takeCmmOsmReturn()).toBeNull()

  const { session } = await pending
  expect(session).toMatchObject({ userid: profile.userid, osm_id: profile.osm_id })
  expect(getCmmOsmSession()).toBe(session)
  await expect(session.readSnapshot()).resolves.toEqual({
    books: [book], activities: [{ id: 'sqlite:12', ...point, book: '公園', tags: '{"leisure":"park"}' }],
  })
  const changes = {
    books: [book],
    creates: [{ ...point, name: 'テスト施設', rating: '3', tags: '{"leisure":"park"}' }],
    updates: [{ ...point, id: 'sqlite:12' }],
    deletes: ['sqlite:11'],
  }
  await expect(session.writeBatch(changes)).resolves.toEqual({
    created: [{ ...point, id: 'sqlite:13' }], updated: [{ ...point, id: 'sqlite:12' }], deleted: ['sqlite:11'],
  })

  const [[exchange, options], [read, readOptions], [write, writeOptions]] = fetch.mock.calls
  expect(exchange).toBe(server + '/api/auth.php')
  expect(options).toMatchObject({
    method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'application/json' },
  })
  expect(JSON.parse(options.body)).toEqual({
    redirect_uri: origin + callbackPath,
    code: 'valid-code',
    code_verifier: verifier,
  })
  expect(read).toBe(server + '/api/memos.php')
  expect(write).toBe(server + '/api/sync.php')
  expect([readOptions, writeOptions]).toEqual(Array(2).fill(expect.objectContaining({
    credentials: 'omit', headers: expect.objectContaining({ Authorization: 'Bearer ' + token }),
  })))
  expect(JSON.parse(writeOptions.body)).toEqual({
    books: [book],
    creates: [{ ...point, name: 'テスト施設', rating: 3, tags: { leisure: 'park' } }],
    updates: [{ ...point, id: 12, rating: 0 }],
    deletes: [11],
  })
  expect(localStorage.length).toBe(0)
  // ログインセッションは sessionStorage に永続化される（管理画面など別ページでの流用用）
  expect(JSON.parse(sessionStorage.getItem(sessionKey))).toMatchObject({
    token, userid: profile.userid, osm_id: profile.osm_id,
  })
  expect(Object.keys(JSON.parse(sessionStorage.getItem(sessionKey)))).toEqual(['token', 'userid', 'osm_id', 'expiresAt'])
})

it('アクセストークンの期限後はセッションを再利用しない', async () => {
  const now = vi.spyOn(Date, 'now').mockReturnValue(1000)
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(Response.json(profile)))
  const { session } = await setCallback({ code: 'valid-code', state })

  const expiresAt = 1000 + 30 * 24 * 60 * 60 * 1000
  now.mockReturnValue(expiresAt - 1)
  expect(getCmmOsmSession()).toBe(session)
  now.mockReturnValue(expiresAt)
  expect(getCmmOsmSession()).toBeNull()
  // 永続化レコードも同じ期限で無効化され、トークンは返らない
  expect(getActiveBearerToken()).toBeNull()
})

it('通常ログイン済みなら、別ページ遷移後（メモリ内セッションなし）もトークンを流用できる', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(profile)))
  await setCallback({ code: 'valid-code', state })
  expect(sessionStorage.getItem(sessionKey)).not.toBeNull()

  // /admin/ などの別エントリを模す: モジュールを fresh に再読み込み（メモリ内セッションは空）、
  // sessionStorage は同一タブで共有されるので通常ログインのトークンを復元できる
  vi.resetModules()
  const fresh = await import('../cmmOsmSession.js')
  expect(fresh.getActiveBearerToken()).toBe(token)
  // セッション本体（同期メソッド付き）はページを跨がない（従来どおりメモリ内のみ）
  expect(fresh.getCmmOsmSession()).toBeNull()

  // 期限切れ・不正なレコードは流用しない
  const invalid = [
    { token, userid: 'u', osm_id: 1, expiresAt: Date.now() - 1 },
    { token: 'short', userid: 'u', osm_id: 1, expiresAt: Date.now() + 1000 },
    { token, userid: '', osm_id: 1, expiresAt: Date.now() + 1000 },
    { token, userid: 'u', osm_id: 0, expiresAt: Date.now() + 1000 },
    { token, userid: 'u', osm_id: 1 },
    { broken: true },
  ]
  for (const entry of invalid) {
    sessionStorage.setItem(sessionKey, JSON.stringify(entry))
    expect(fresh.getActiveBearerToken()).toBeNull()
  }
  sessionStorage.setItem(sessionKey, 'not json')
  expect(fresh.getActiveBearerToken()).toBeNull()
})

it('書き込みAPIが認証を拒否したセッションを再利用しない', async () => {
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(Response.json(profile))
    .mockResolvedValueOnce(Response.json({ code: 'invalid_token' }, { status: 401 })))
  const { session } = await setCallback({ code: 'valid-code', state })

  await expect(session.writeBatch({ creates: [], updates: [], deletes: [] })).rejects.toMatchObject({ kind: 'auth' })
  expect(getCmmOsmSession()).toBeNull()
  // 永続化レコードも削除され、別ページから流用できない
  expect(sessionStorage.getItem(sessionKey)).toBeNull()
  expect(getActiveBearerToken()).toBeNull()
})

it.each([
  ['state 不一致', { state: 'wrong', code: 'test' }, undefined],
  ['同意拒否', { state, error: 'access_denied' }, undefined],
  ['再読み込み・保存済みフローなし', { state, code: 'test' }, null],
  ['期限切れ', { state, code: 'test' }, { verifier, state, startedAt: 0 }],
])('%s では通信せず、コールバックのパラメーターを消す', async (_, params, saved) => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  const result = await setCallback(params, saved)
  expect(result.error.kind).toBe('auth')
  expect(fetch).not.toHaveBeenCalled()
  expect(window.location.search).not.toMatch(/(code|state|error)=/)
  expect(sessionStorage.getItem(storageKey)).toBeNull()
})

describe('目的パラメータ（#75 公開冊子復元）', () => {
  async function startLogin(options) {
    const realWindow = window
    const assign = vi.fn()
    vi.stubGlobal('window', { ...realWindow, location: { origin, search: '?view=memo', assign } })
    await startCmmOsmLogin(options)
    return { pending: JSON.parse(sessionStorage.getItem(storageKey)), assign }
  }

  it('startCmmOsmLogin の既定は purpose "sync" が保存される', async () => {
    const { pending } = await startLogin()
    expect(pending.purpose).toBe('sync')
  })

  it('startCmmOsmLogin({ purpose: "restore" }) は "restore" が保存される', async () => {
    const { pending } = await startLogin({ purpose: 'restore' })
    expect(pending.purpose).toBe('restore')
  })

  it('目的が有効でない場合は "sync" にフォールバックする', async () => {
    const { pending } = await startLogin({ purpose: 'unknown' })
    expect(pending.purpose).toBe('sync')
  })

  it('takeCmmOsmReturn の解決値は purpose を含む（既定は sync）', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(Response.json(profile)))
    const pending = setCallback({ code: 'valid-code', state })
    const { session, purpose } = await pending
    expect(session.userid).toBe(profile.userid)
    expect(purpose).toBe('sync')
  })

  it('保存済みレコードが purpose "restore" の場合は restore が返る', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(Response.json(profile)))
    const pending = setCallback(
      { code: 'valid-code', state },
      { verifier, state, startedAt: Date.now(), search: '?keyword=park', purpose: 'restore' },
    )
    const { purpose } = await pending
    expect(purpose).toBe('restore')
  })

  it('認証エラー時も purpose は返る（restore）', async () => {
    const result = await setCallback(
      { state: 'wrong', code: 'test' },
      { verifier, state, startedAt: Date.now(), search: '', purpose: 'restore' },
    )
    expect(result.error.kind).toBe('auth')
    expect(result.purpose).toBe('restore')
  })
})

describe('管理画面ログインの purpose "admin"', () => {
  it('startCmmOsmLogin({ purpose: "admin" }) は "admin" が保存される', async () => {
    const realWindow = window
    const assign = vi.fn()
    vi.stubGlobal('window', { ...realWindow, location: { origin, search: '/admin/', assign } })
    await startCmmOsmLogin({ purpose: 'admin' })
    expect(JSON.parse(sessionStorage.getItem(storageKey)).purpose).toBe('admin')
  })

  it('成功時、トークンを sessionStorage に受け渡して /admin/ へ戻る', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(profile)))
    sessionStorage.setItem(
      storageKey,
      JSON.stringify({ verifier, state, startedAt: Date.now(), search: '', purpose: 'admin' }),
    )
    const realWindow = window
    const replace = vi.fn()
    vi.stubGlobal('window', {
      ...realWindow,
      location: { pathname: callbackPath, search: `?code=valid-code&state=${state}`, origin, replace },
    })

    resumeCmmOsmSync()
    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith('/admin/'))

    const handoff = takeAdminLoginHandoff()
    expect(handoff).toMatchObject({ token, userid: profile.userid, osm_id: profile.osm_id })
    // 読み取り同時消去（1回目で消費され、2回目は null）
    expect(takeAdminLoginHandoff()).toBeNull()
    expect(sessionStorage.getItem(storageKey)).toBeNull()
  })

  it('認証失敗時はエラーメッセージを受け渡して /admin/ へ戻る', async () => {
    vi.stubGlobal('fetch', vi.fn())
    sessionStorage.setItem(
      storageKey,
      JSON.stringify({ verifier, state, startedAt: Date.now(), search: '', purpose: 'admin' }),
    )
    const realWindow = window
    const replace = vi.fn()
    vi.stubGlobal('window', {
      ...realWindow,
      location: { pathname: callbackPath, search: '?code=valid-code&state=wrong', origin, replace },
    })

    resumeCmmOsmSync()
    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith('/admin/'))

    const handoff = takeAdminLoginHandoff()
    expect(typeof handoff.error).toBe('string')
    expect(handoff.token).toBeUndefined()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('takeAdminLoginHandoff は期限切れ・不正なレコードを null にする', () => {
    const valid = { token, userid: 'u', osm_id: 1, expiresAt: Date.now() + 1000 }
    const invalid = [
      { ...valid, token: 'short' },
      { ...valid, userid: '' },
      { ...valid, osm_id: 0 },
      { ...valid, expiresAt: Date.now() - 1 },
      { broken: true },
    ]
    for (const entry of invalid) {
      sessionStorage.setItem(adminHandoffKey, JSON.stringify(entry))
      expect(takeAdminLoginHandoff()).toBeNull()
    }
    sessionStorage.setItem(adminHandoffKey, 'not json')
    expect(takeAdminLoginHandoff()).toBeNull()
    sessionStorage.setItem(adminHandoffKey, JSON.stringify({ error: ' Boom ' }))
    expect(takeAdminLoginHandoff()).toEqual({ error: ' Boom ' })
  })
})
