// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup, act, within } from '@testing-library/react'
import MemochoSection from '../MemochoSection'
import { resetMemochoStore } from '../../../hooks/useMemocho'
import { resetScrapbooksStore } from '../../../hooks/useScrapbooks'
import { MEMOCHO_STORAGE_KEY, loadMemocho } from '../../../utils/memocho'
import { SCRAPBOOKS_STORAGE_KEY } from '../../../utils/scrapbooks'
import { resetUnsyncedState } from '../../../utils/unsyncedFlag'
import { AppContext } from '../../../context/AppContext'
import { appReducer, createInitialState } from '../../../state/appReducer'
import { getCmmOsmSession, startCmmOsmLogin, takeCmmOsmReturn } from '../../../utils/cmmOsmSession'
import { syncMemos, CmmError } from '../../../utils/cmmSync'
import { restoreMemos } from '../../../utils/cmmRestore'
import { CMM_LAST_SYNC_KEY, CMM_LAST_USERID_KEY } from '../../../hooks/useCmmSync'

vi.mock('../../../utils/cmmSync', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, syncMemos: vi.fn() }
})

vi.mock('../../../utils/cmmOsmSession', () => ({ getCmmOsmSession: vi.fn(), startCmmOsmLogin: vi.fn(), takeCmmOsmReturn: vi.fn() }))

vi.mock('../../../utils/cmmRestore', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, restoreMemos: vi.fn() }
})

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

function seedMemos(items) {
  localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify(items))
}

function seedBooks(books) {
  localStorage.setItem(SCRAPBOOKS_STORAGE_KEY, JSON.stringify(books))
}

function SectionHarness(props) {
  const [state, dispatch] = React.useReducer(appReducer, createInitialState())
  return (
    <AppContext.Provider value={{ state, dispatch }}>
      <MemochoSection {...props} />
    </AppContext.Provider>
  )
}

const bookSelect = () => screen.getByRole('button', { name: /^スクラップブック：/ })
const selectBook = (id) => {
  fireEvent.click(bookSelect())
  const list = screen.getByRole('group', { name: '冊子一覧' })
  fireEvent.click(Array.from(list.querySelectorAll('button')).find(button => button.value === id))
}

function renderSection(overrides = {}) {
  const utils = render(<SectionHarness {...overrides} />)
  // このファイルは同期フローが目的なので、公開のデフォルトを選んでから操作する
  selectBook('default')
  fireEvent.click(screen.getByRole('button', { name: '共有' }))
  return utils
}

function returnFromLogin() {
  takeCmmOsmReturn.mockReturnValueOnce(Promise.resolve({ session: { userid: 'user1', osm_id: 12 } }))
  renderSection()
}

const syncButton = () => screen.getByRole('button', { name: '同期' })
// 未同期フラグ表示（接頭辞）を許容するバリアント（sync-result-after のヘルパー用）
const syncButtonTolerant = () => screen.getByRole('button', { name: /同期$/ })
const syncingButton = () => screen.getByRole('button', { name: /同期$/, busy: true })
const copyButton = () => screen.getByRole('button', { name: '公開マップのURLをコピー' })

function mockClipboard() {
  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', Object.create(navigator, { clipboard: { value: { writeText } } }))
  return writeText
}

const okResult = (overrides = {}) => ({
  created: [],
  updated: [],
  deleted: [],
  imported: [],
  errors: [],
  lastSyncAt: '2026-01-18T14:32:00Z',
  ...overrides,
})

beforeEach(() => {
  localStorage.clear()
  resetMemochoStore()
  resetScrapbooksStore()
  // (unsynced-indicator) 未同期フラグの持ち越しを防ぐ（同期ボタン名の検証に影響するため）
  resetUnsyncedState()
  if (mockState.api) mockState.api.resetState()
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  seedMemos([makeItem()])
  seedBooks([{ id: 'default', name: 'デフォルト', createdAt: '2026-01-01T00:00:00Z', public: true }])
  getCmmOsmSession.mockReturnValue(null)
  startCmmOsmLogin.mockReset().mockResolvedValue(undefined)
  takeCmmOsmReturn.mockReset()
  syncMemos.mockResolvedValue(okResult())
  restoreMemos.mockReset()
})

afterEach(() => {
  cleanup()
  localStorage.clear()
  resetMemochoStore()
  resetScrapbooksStore()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('バーの表示', () => {
  it('「公開地図へ反映」ボタンと「未同期」表示が表示される', () => {
    renderSection()
    expect(syncButton()).toBeTruthy()
    expect(screen.getByText('未同期')).toBeTruthy()
  })

  it('最終同期時刻が保存済みなら「最終: ...」が表示される', () => {
    localStorage.setItem(CMM_LAST_SYNC_KEY, JSON.stringify('2026-01-18T14:32:00Z'))
    renderSection()
    expect(screen.queryByText('未同期')).toBeNull()
    expect(screen.getByText(/最終: \d{4}\/\d{2}\/\d{2} \d{2}:\d{2}/)).toBeTruthy()
  })
})

describe('公開マップのURLをコピー', () => {
  it('ユーザーIDが未保存なら案内が出てコピーされない（入力欄は無い）', async () => {
    const writeText = mockClipboard()
    renderSection()
    fireEvent.click(copyButton())

    expect(screen.queryByRole('textbox', { name: /コミュニティマップメーカーのユーザーID/ })).toBeNull()
    expect(screen.getByRole('status').textContent).toBe('公開マップのURLは、『同期』をした後にコピーできます')
    expect(writeText).not.toHaveBeenCalled()
    expect(screen.getByText('未同期')).toBeTruthy()
    expect(syncMemos).not.toHaveBeenCalled()
  })

  it('同期を実行したら使ったユーザーIDが保存され、URLがコピーできる', async () => {
    const writeText = mockClipboard()
    localStorage.setItem(CMM_LAST_USERID_KEY, JSON.stringify('user1'))
    returnFromLogin()

    await waitFor(() => expect(JSON.parse(localStorage.getItem(CMM_LAST_USERID_KEY))).toBe('user1'))

    fireEvent.click(copyButton())
    const defaultBookKey = JSON.parse(localStorage.getItem(SCRAPBOOKS_STORAGE_KEY))
      .find((b) => b.id === 'default')?.bookKey
    expect(writeText).toHaveBeenCalledWith(
      `https://machi-scrapbook.openacrossbase.net/map/?userid=user1&book_key=${encodeURIComponent(defaultBookKey)}`
    )
    expect(await screen.findByText('公開マップのURLをコピーしました')).toBeTruthy()
  })

  it('選択した公開スクラップブックごとに違うURLをコピーする', async () => {
    const writeText = mockClipboard()
    localStorage.setItem(CMM_LAST_USERID_KEY, JSON.stringify('user1'))
    seedBooks([
      { id: 'parks', name: '公園 & 散歩', public: true },
      { id: 'cafes', name: '喫茶店', public: true },
    ])
    renderSection()


    // render 後に loadScrapbooks が各ブックに bookKey を生成・保存している
    const stored = JSON.parse(localStorage.getItem(SCRAPBOOKS_STORAGE_KEY))
    const bookKeyOf = (id) => stored.find((b) => b.id === id)?.bookKey

    for (const id of ['parks', 'cafes']) {
      selectBook(id)
      fireEvent.click(copyButton())
      await screen.findByText('公開マップのURLをコピーしました')
      const url = new URL(writeText.mock.calls.at(-1)[0])
      const params = Object.fromEntries(url.searchParams)
      expect(params.userid).toBe('user1')
      expect(params.book).toBeUndefined()
      expect(params.book_key).toBe(bookKeyOf(id))
    }
    expect(writeText.mock.calls[0][0]).not.toBe(writeText.mock.calls[1][0])
  })

  it('ユーザーIDがメールアドレス形式なら案内が出てコピーされない', async () => {
    const writeText = mockClipboard()
    localStorage.setItem(CMM_LAST_USERID_KEY, JSON.stringify('user1@example.com'))
    renderSection()
    fireEvent.click(copyButton())

    expect(screen.getByRole('status').textContent).toBe('メールアドレス形式のIDでは公開マップのURLを作れません')
    expect(writeText).not.toHaveBeenCalled()
  })

  it('以前の「すべて」の保存設定はデフォルト冊子に戻り、その公開URLをコピーする', async () => {
    const writeText = mockClipboard()
    localStorage.setItem(CMM_LAST_USERID_KEY, JSON.stringify('user1'))
    seedBooks([
      { id: 'default', name: 'デフォルト', createdAt: '2026-01-01T00:00:00Z', public: true },
      { id: 'sb_park', name: '公園', public: false },
    ])
    localStorage.setItem('machi-memocho-book-filter', 'all')
    render(<SectionHarness />)
    expect(bookSelect().value).toBe('default')
    fireEvent.click(screen.getByRole('button', { name: '共有' }))
    fireEvent.click(copyButton())
    await screen.findByText('公開マップのURLをコピーしました')
    const url = new URL(writeText.mock.calls.at(-1)[0])
    const selected = JSON.parse(localStorage.getItem(SCRAPBOOKS_STORAGE_KEY)).find(book => book.id === 'default')
    expect(url.searchParams.get('userid')).toBe('user1')
    expect(url.searchParams.get('book_key')).toBe(selected.bookKey)
    expect(url.searchParams.has('book')).toBe(false)
  })

  it('非公開冊子から公開冊子に戻すと、選択した冊子のURLをコピーする', async () => {
    const writeText = mockClipboard()
    localStorage.setItem(CMM_LAST_USERID_KEY, JSON.stringify('user1'))
    seedBooks([
      { id: 'default', name: 'デフォルト', createdAt: '2026-01-01T00:00:00Z', public: true },
      { id: 'sb_park', name: '公園', public: false },
    ])
    renderSection()
    selectBook('sb_park')
    expect(syncButton().disabled).toBe(false)
    expect(screen.queryByRole('button', { name: '公開マップのURLをコピー' })).toBeNull()
    selectBook('default')
    fireEvent.click(copyButton())
    await screen.findByText('公開マップのURLをコピーしました')
    const url = new URL(writeText.mock.calls.at(-1)[0])
    const selected = JSON.parse(localStorage.getItem(SCRAPBOOKS_STORAGE_KEY)).find(book => book.id === 'default')
    expect(url.searchParams.get('userid')).toBe('user1')
    expect(url.searchParams.get('book_key')).toBe(selected.bookKey)
    expect(url.searchParams.has('book')).toBe(false)
  })

  it('非公開冊子から公開冊子に戻して、選択した冊子の公開マップを開く', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)
    localStorage.setItem(CMM_LAST_SYNC_KEY, JSON.stringify('2026-01-18T14:32:00Z'))
    localStorage.setItem(CMM_LAST_USERID_KEY, JSON.stringify('user1'))
    seedBooks([
      { id: 'default', name: 'デフォルト', createdAt: '2026-01-01T00:00:00Z', public: true },
      { id: 'sb_park', name: '公園', public: false },
    ])
    renderSection()
    selectBook('sb_park')
    expect(syncButton().disabled).toBe(false)
    expect(screen.queryByRole('button', { name: '自分の公開マップを開く' })).toBeNull()
    selectBook('default')
    const open = screen.getByRole('button', { name: '自分の公開マップを開く' })
    expect(open.disabled).toBe(false)
    fireEvent.click(open)
    expect(openSpy).toHaveBeenCalledTimes(1)
    const url = new URL(openSpy.mock.calls.at(-1)[0])
    const selected = JSON.parse(localStorage.getItem(SCRAPBOOKS_STORAGE_KEY)).find(book => book.id === 'default')
    expect(url.searchParams.get('userid')).toBe('user1')
    expect(url.searchParams.get('book_key')).toBe(selected.bookKey)
    expect(url.searchParams.has('book')).toBe(false)
  })
})

describe('公開地図へ反映の認証', () => {
  // (sync-result-after) 確認ダイアログ（SyncConfirmDialog）は廃止済み。
  // 「公開地図へ反映」の押下で確認なしに即認証→同期を実行する
  it('認証が必要なら確認なしで即認証を開始する（確認ダイアログは出ない）', async () => {
    renderSection()
    await act(async () => fireEvent.click(syncButton()))

    // 確認ダイアログを経由せず、押下ですぐ認証を開始する（同期はまだ）
    expect(startCmmOsmLogin).toHaveBeenCalledOnce()
    expect(syncMemos).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('端末に公開冊子もメモもない状態から手動同期できる', async () => {
    seedBooks([])
    seedMemos([])
    render(<SectionHarness />)
    const session = { userid: 'user1' }
    getCmmOsmSession.mockReturnValue(session)
    fireEvent.click(screen.getByRole('button', { name: '同期' }))
    await waitFor(() => expect(syncMemos).toHaveBeenCalledWith(
      expect.objectContaining({ session, memos: [] })
    ))
  })

  it('有効な認証があればログインを開始せず即同期する', async () => {
    const session = { userid: 'user1' }
    getCmmOsmSession.mockReturnValue(session)
    renderSection()
    // 起動時のバックグラウンド同期（silent）が完了するのを待ってから操作する
    await waitFor(() => expect(syncMemos).toHaveBeenCalledTimes(1))
    fireEvent.click(syncButton())

    // 確認なしで同期を実行（セッション有効なのでログインはしない）
    await waitFor(() => expect(syncMemos).toHaveBeenCalledWith(expect.objectContaining({ session })))
    expect(startCmmOsmLogin).not.toHaveBeenCalled()
    expect(await screen.findByText('同期が完了しました')).toBeTruthy()
    expect(screen.queryByRole('dialog', { name: '同期結果' })).toBeNull()
  })

  it('認証を開始できない場合に同期ボタンの近くにエラーを表示する', async () => {
    startCmmOsmLogin.mockRejectedValueOnce(new Error('認証を開始できませんでした。'))
    renderSection()
    fireEvent.click(syncButton())

    // 確認なしで認証開始を試行する
    expect((await screen.findByRole('alert')).textContent).toBe('認証を開始できませんでした。')
    expect(syncButton().disabled).toBe(false)
  })

  describe('同期後の冊子一覧（sync-result-after）', () => {
    // 認証済みセッションで描画し、起動時のバックグラウンド同期の完了を待ってから手動同期する
    async function syncWithSession() {
      getCmmOsmSession.mockReturnValue({ userid: 'user1', osm_id: 12 })
      renderSection()
      await waitFor(() => expect(syncMemos).toHaveBeenCalledTimes(1))
      // 地図サムネイルの非同期生成（setMapImage）で未同期フラグが再び立ち、
      // ボタン名が「未同期の変更があります。同期」になることがあるため、
      // 接頭辞を許容して押す（同期中は「公開地図へ反映中」なので末尾アンカーで除外）
      await waitFor(() => expect(syncButtonTolerant()).toBeTruthy())
      fireEvent.click(syncButtonTolerant())
      await waitFor(() => expect(syncMemos).toHaveBeenCalledTimes(2))
    }

    it('件数にローカル施設も含まれる（local-facilities-public: 手動追加施設も同期対象）', async () => {
      // OSM メモ1件＋ローカル施設1件 → 一覧の件数は2件
      seedMemos([
        makeItem({ bookId: 'default' }),
        makeItem({ type: 'local', id: '3f6f0f52-0000-4000-8000-000000000001', name: '手動の店', bookId: 'default' }),
      ])
      await syncWithSession()

      const status = await screen.findByRole('status')
      const summary = within(status).getByText('同期対象の件数（スクラップブック別）')
      expect(summary.parentElement.open).toBe(false)
      fireEvent.click(summary)
      expect(summary.parentElement.open).toBe(true)
      expect(within(status).getByText('デフォルト')).toBeTruthy()
      expect(within(status).getByText('2件')).toBeTruthy()
    })

    it('件数はアクティブメモだけ数える（ごみ箱は対象外）', async () => {
      // 破棄済み1件＋アクティブ1件 → デフォルトは1件
      seedMemos([
        makeItem({ id: 1002, deletedAt: '2026-01-02T00:00:00Z' }),
        makeItem({ id: 1003 }),
      ])
      await syncWithSession()

      const status = await screen.findByRole('status')
      const summary = within(status).getByText('同期対象の件数（スクラップブック別）')
      expect(summary.parentElement.open).toBe(false)
      fireEvent.click(summary)
      expect(summary.parentElement.open).toBe(true)
      expect(within(status).getByText('デフォルト')).toBeTruthy()
      expect(within(status).getByText('1件')).toBeTruthy()
    })

    it('公開中の全冊子を名＋件数で一覧に出す（非公開は出ない）', async () => {
      seedMemos([makeItem({ bookId: 'parks' }), makeItem({ bookId: 'cafes' })])
      seedBooks([
        { id: 'default', name: 'デフォルト', createdAt: '2026-01-01T00:00:00Z', public: true },
        { id: 'parks', name: '公園 & 散歩', public: true },
        { id: 'cafes', name: '喫茶店', public: true },
        { id: 'priv', name: '非公開D', public: false },
      ])
      await syncWithSession()

      const status = await screen.findByRole('status')
      const summary = within(status).getByText('同期対象の件数（スクラップブック別）')
      expect(summary.parentElement.open).toBe(false)
      fireEvent.click(summary)
      expect(summary.parentElement.open).toBe(true)
      expect(within(status).getByText('デフォルト')).toBeTruthy()
      expect(within(status).getByText('公園 & 散歩')).toBeTruthy()
      expect(within(status).getByText('喫茶店')).toBeTruthy()
      expect(within(status).queryByText('非公開D')).toBeNull()
      // 件数も添える（デフォルトは0件、他冊子各1件）
      expect(within(status).getByText('0件')).toBeTruthy()
      expect(within(status).getAllByText('1件').length).toBe(2)
    })

    it('エラーのときは一覧を出さない', async () => {
      syncMemos
        .mockResolvedValueOnce(okResult()) // 起動時のバックグラウンド同期
        .mockRejectedValueOnce(new CmmError({ kind: 'auth', message: '認証に失敗しました' }))
      getCmmOsmSession.mockReturnValue({ userid: 'user1', osm_id: 12 })
      renderSection()
      await waitFor(() => expect(syncMemos).toHaveBeenCalledTimes(1))
      fireEvent.click(syncButton())

      expect(await screen.findByRole('alert')).toBeTruthy()
      expect(screen.queryByRole('status')).toBeNull()
    })
  })

  it('認証をキャンセルして戻った場合にエラーを表示して同期しない', async () => {
    takeCmmOsmReturn.mockReturnValueOnce(Promise.resolve({ error: new Error('認証がキャンセルされました。') }))
    renderSection()

    expect((await screen.findByRole('alert')).textContent).toBe('認証がキャンセルされました。')
    expect(syncMemos).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('同期実行', () => {
  it('OpenStreetMap ログインの完了で syncMemos が呼ばれ、反映中はアクセシブル名を変更して無効化', async () => {
    let resolveSync
    syncMemos.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSync = () => resolve(okResult())
        })
    )

    returnFromLogin()

    await waitFor(() => expect(syncMemos).toHaveBeenCalledTimes(1))
    // 確認ダイアログは廃止済みのため出ない。ボタンが無効化され、アクセシブル名が反映中になる
    expect(screen.queryByRole('dialog')).toBeNull()
    const btn = syncingButton()
    expect(btn).toBeTruthy()
    expect(btn.disabled).toBe(true)
    expect(btn.getAttribute('aria-busy')).toBe('true')
    // 操作行のボタンは同期中にスピナー表示＋「反映中」ラベルになる（design-p1）
    expect(btn.textContent).toBe('同期')
    expect(btn.querySelector('.animate-spin')).toBeTruthy()

    // 引数検証: 認証情報・メモ・ブックが渡る
    expect(syncMemos).toHaveBeenCalledWith(
      expect.objectContaining({
        session: expect.objectContaining({ userid: 'user1' }),
        memos: expect.arrayContaining([expect.objectContaining({ type: 'node', id: 1001 })]),
      })
    )

    await act(async () => {
      resolveSync()
    })
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /同期$/, busy: true })).toBeNull()
    )
    expect(syncButton().disabled).toBe(false)
  })

  it('成功 → 結果パネル（role="status"）で件数サマリーが表示される', async () => {
    syncMemos.mockResolvedValue(
      okResult({ created: [{ id: 'act/11', osmid: 'node/1001', localBookId: 'default', updated_at: '2026-01-18T14:32:00Z' }] })
    )
    returnFromLogin()

    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('公開地図に1件追加')
    })

    // 最終同期時刻が表示され、localStorage に保存される
    expect(screen.getByText(/最終: \d{4}\/\d{2}\/\d{2} \d{2}:\d{2}/)).toBeTruthy()
    expect(JSON.parse(localStorage.getItem(CMM_LAST_SYNC_KEY))).toBe('2026-01-18T14:32:00Z')

    // 使ったユーザー名も localStorage に保存される
    expect(JSON.parse(localStorage.getItem(CMM_LAST_USERID_KEY))).toBe('user1')

    // cmmId が該当メモに保存される
    const item = loadMemocho().find((it) => it.type === 'node' && it.id === 1001)
    expect(item.cmmId).toBe('act/11')

    // ✕ で結果パネルが閉じる
    fireEvent.click(screen.getByRole('button', { name: '同期結果を閉じる' }))
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('同期結果を閉じても、公開マップのURLを直接コピーできる', async () => {
    const writeText = mockClipboard()
    localStorage.setItem(CMM_LAST_USERID_KEY, JSON.stringify('user1'))
    returnFromLogin()

    const defaultBookKey = JSON.parse(localStorage.getItem(SCRAPBOOKS_STORAGE_KEY))
      .find((b) => b.id === 'default')?.bookKey
    const url = `https://machi-scrapbook.openacrossbase.net/map/?userid=user1&book_key=${encodeURIComponent(defaultBookKey)}`
    // (2026-12-18 コンパクト化) 結果パネルには URL全文のリンクは出ず、
    // バナー内の「リンクをコピー」ボタンだけが出る
    await screen.findByRole('button', { name: /リンクをコピー$/ })
    expect(screen.queryByRole('link', { name: url })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '同期結果を閉じる' }))
    expect(screen.queryByRole('button', { name: /リンクをコピー$/ })).toBeNull()
    // 結果パネルを閉じても、スクラップブックバーのコピーボタンでURLをコピーできる
    fireEvent.click(copyButton())
    expect(writeText).toHaveBeenCalledWith(url)
    expect(await screen.findByText('公開マップのURLをコピーしました')).toBeTruthy()
  })

  it('失敗（auth） → role="alert" で再ログインの案内が出る', async () => {
    syncMemos.mockRejectedValue(new CmmError({ kind: 'auth', message: '認証に失敗しました' }))
    returnFromLogin()

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('同期に失敗しました')
    expect(alert.textContent).toContain('再度ログインしてください')

    // 最終同期時刻は更新されない
    expect(localStorage.getItem(CMM_LAST_SYNC_KEY)).toBeNull()
    expect(screen.getByText('未同期')).toBeTruthy()

    expect(localStorage.getItem(CMM_LAST_USERID_KEY)).toBeNull()
  })
})

describe('公開取り下げ導線（V5）', () => {
  // 公開冊子がゼロ＋同期記録がある状態をセットして描画する
  function renderNoPublicBooks() {
    seedBooks([{ id: 'default', name: 'デフォルト', createdAt: '2026-01-01T00:00:00Z', public: false }])
    localStorage.setItem(CMM_LAST_SYNC_KEY, JSON.stringify('2026-01-18T14:32:00Z'))
    renderSection()
  }

  const TAKEDOWN_MSG = '公開中の冊子がありません。以前に反映した内容が公開マップに残っている場合は、取り下げることができます。'

  it('公開冊子がゼロで同期記録があるときは、案内文と「公開を取り下げる」ボタンが出る', () => {
    renderNoPublicBooks()

    expect(screen.getByText(TAKEDOWN_MSG)).toBeTruthy()
    expect(screen.getByRole('button', { name: '公開を取り下げる' })).toBeTruthy()
  })

  it('公開冊子が1つあるときは、取り下げ導線は出ない', () => {
    seedBooks([{ id: 'default', name: 'デフォルト', createdAt: '2026-01-01T00:00:00Z', public: true }])
    localStorage.setItem(CMM_LAST_SYNC_KEY, JSON.stringify('2026-01-18T14:32:00Z'))
    renderSection()

    expect(screen.queryByText(TAKEDOWN_MSG)).toBeNull()
    expect(screen.queryByRole('button', { name: '公開を取り下げる' })).toBeNull()
  })

  it('同期記録がなくても公開冊子がゼロなら、取り下げ導線は出ない', () => {
    seedBooks([{ id: 'default', name: 'デフォルト', createdAt: '2026-01-01T00:00:00Z', public: false }])
    renderSection()

    expect(screen.queryByText(TAKEDOWN_MSG)).toBeNull()
    expect(screen.queryByRole('button', { name: '公開を取り下げる' })).toBeNull()
  })

  it('「公開を取り下げる」を押すと確認パネルが出て、2点の予告と「取り下げる」「キャンセル」が出る', () => {
    renderNoPublicBooks()

    fireEvent.click(screen.getByRole('button', { name: '公開を取り下げる' }))

    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.getByText('公開の取り下げを確認')).toBeTruthy()
    expect(screen.getByText('公開マップに残っている自分の投稿（メモ）がすべて削除されます。')).toBeTruthy()
    expect(screen.getByText('新しく公開されるものは何もないです。')).toBeTruthy()
    expect(screen.getByRole('button', { name: '取り下げる' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'キャンセル' })).toBeTruthy()
  })

  it('確認の「キャンセル」でパネルが閉じられ、同期は実行されない', async () => {
    renderNoPublicBooks()

    fireEvent.click(screen.getByRole('button', { name: '公開を取り下げる' }))
    fireEvent.click(screen.getByRole('button', { name: 'キャンセル' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(syncMemos).not.toHaveBeenCalled()
  })

  it('確認の「取り下げる」でパネルが閉じられ、同期（syncMemos）が実行される', async () => {
    renderNoPublicBooks()

    // 認証セッションが既にあるので、ログイン画面は出ず直接同期が実行される
    getCmmOsmSession.mockReturnValue({ userid: 'user1' })

    fireEvent.click(screen.getByRole('button', { name: '公開を取り下げる' }))
    fireEvent.click(screen.getByRole('button', { name: '取り下げる' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(syncMemos).toHaveBeenCalledTimes(1))
    expect(syncMemos).toHaveBeenCalledWith(expect.objectContaining({ session: { userid: 'user1' } }))
  })
})

describe('非公開への切り替え時の取り下げ案内（U5）', () => {
  // 公開の「デフォルト」を「非公開」で切り替える（renderSection は default を選択済み）
  function renderPublicDefault(items) {
    seedMemos(items)
    seedBooks([{ id: 'default', name: 'デフォルト', createdAt: '2026-01-01T00:00:00Z', public: true }])
    renderSection()
  }

  // 選択中の「デフォルト」を「非公開」へ切り替える（「冊子の管理」フォームを開いてから）
  const clickMakePrivate = () => {
    fireEvent.click(screen.getByRole('radio', { name: '非公開' }))
  }

  it('cmmId 付きメモがある冊子を非公開にすると、取り下げ確認ダイアログが出る', () => {
    renderPublicDefault([
      makeItem({ bookId: 'default', cmmId: 'act/1' }),
      makeItem({ id: 1002, bookId: 'default', cmmId: 'act/2' }),
    ])

    clickMakePrivate()

    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.getByText('公開の取り下げを確認')).toBeTruthy()
    expect(
      screen.getByText('『デフォルト』を非公開にしました。この冊子はサーバーに 2 件公開されています。サーバーの分も取り下げますか？')
    ).toBeTruthy()
    expect(
      screen.getByText('取り下げは同期として実行され、他の公開冊子の現在の状態もあわせて反映されます。')
    ).toBeTruthy()
    expect(screen.getByRole('button', { name: '取り下げる' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'あとで' })).toBeTruthy()
  })

  it('cmmId を持たないメモのみの冊子を非公開にすると、ダイアログは出ない（設定は切り替わる）', () => {
    renderPublicDefault([makeItem({ bookId: 'default' })])

    clickMakePrivate()

    expect(screen.queryByRole('dialog')).toBeNull()
    const books = JSON.parse(localStorage.getItem(SCRAPBOOKS_STORAGE_KEY))
    expect(books.find((b) => b.id === 'default').public).toBe(false)
  })

  it('非公開 → 公開への切り替えでは、取り下げダイアログは出ない', () => {
    seedMemos([makeItem({ bookId: 'default', cmmId: 'act/1' })])
    seedBooks([{ id: 'default', name: 'デフォルト', createdAt: '2026-01-01T00:00:00Z', public: false }])
    renderSection()

    fireEvent.click(screen.getByRole('radio', { name: '公開' }))

    // 非公開化時の取り下げダイアログは出ない
    expect(screen.queryByText('公開の取り下げを確認')).toBeNull()
    const books = JSON.parse(localStorage.getItem(SCRAPBOOKS_STORAGE_KEY))
    expect(books.find((b) => b.id === 'default').public).toBe(true)
  })

  it('ダイアログの「取り下げる」で同期（syncMemos）が実行される', async () => {
    renderPublicDefault([makeItem({ bookId: 'default', cmmId: 'act/1' })])
    // 認証セッションが既にあるので、ログイン画面は出ず直接同期が実行される
    getCmmOsmSession.mockReturnValue({ userid: 'user1' })

    clickMakePrivate()
    fireEvent.click(screen.getByRole('button', { name: '取り下げる' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(syncMemos).toHaveBeenCalledTimes(1))
    expect(syncMemos).toHaveBeenCalledWith(expect.objectContaining({ session: { userid: 'user1' } }))
  })

  it('ダイアログの「あとで」では同期（syncMemos）は実行されない', async () => {
    renderPublicDefault([makeItem({ bookId: 'default', cmmId: 'act/1' })])
    getCmmOsmSession.mockReturnValue({ userid: 'user1' })

    clickMakePrivate()
    fireEvent.click(screen.getByRole('button', { name: 'あとで' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(syncMemos).not.toHaveBeenCalled()
  })
})

describe('公開への切り替え時の反映案内（U5 逆向き）', () => {
  // 非公開の「デフォルト」を「公開」で切り替える
  function renderPrivateDefault(items) {
    seedMemos(items)
    seedBooks([{ id: 'default', name: 'デフォルト', createdAt: '2026-01-01T00:00:00Z', public: false }])
    renderSection()
  }

  const clickMakePublic = () => {
    fireEvent.click(screen.getByRole('radio', { name: '公開' }))
  }

  it('メモが1件以上ある冊子を公開にすると、反映確認ダイアログが出る', () => {
    renderPrivateDefault([
      makeItem({ bookId: 'default' }),
      makeItem({ id: 1002, bookId: 'default' }),
    ])

    clickMakePublic()

    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.getByText('公開の反映を確認')).toBeTruthy()
    expect(
      screen.getByText('『デフォルト』を公開にしました。この冊子のメモは 2 件あります。サーバーへ反映しますか？')
    ).toBeTruthy()
    expect(
      screen.getByText('反映は同期として実行され、他の公開冊子の現在の状態もあわせて反映されます。')
    ).toBeTruthy()
    expect(screen.getByRole('button', { name: '反映する' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'あとで' })).toBeTruthy()
  })

  it('ローカル施設だけの冊子を公開すると、ダイアログが出て1件として同期対象になる', () => {
    renderPrivateDefault([
      makeItem({ type: 'local', id: '3f6f0f52-0000-4000-8000-000000000002', name: '手動の店', bookId: 'default' }),
    ])

    clickMakePublic()

    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.getByText('『デフォルト』を公開にしました。この冊子のメモは 1 件あります。サーバーへ反映しますか？')).toBeTruthy()
    const books = JSON.parse(localStorage.getItem(SCRAPBOOKS_STORAGE_KEY))
    expect(books.find((b) => b.id === 'default').public).toBe(true)
  })

  it('メモが0件の冊子を公開にすると、ダイアログは出ない（設定は切り替わる）', () => {
    renderPrivateDefault([])

    clickMakePublic()

    expect(screen.queryByRole('dialog')).toBeNull()
    const books = JSON.parse(localStorage.getItem(SCRAPBOOKS_STORAGE_KEY))
    expect(books.find((b) => b.id === 'default').public).toBe(true)
  })

  it('ダイアログの「反映する」で同期（syncMemos）が実行される', async () => {
    renderPrivateDefault([makeItem({ bookId: 'default' })])
    // 認証セッションが既にあるので、ログイン画面は出ず直接同期が実行される
    getCmmOsmSession.mockReturnValue({ userid: 'user1' })

    clickMakePublic()
    fireEvent.click(screen.getByRole('button', { name: '反映する' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(syncMemos).toHaveBeenCalledTimes(1))
    expect(syncMemos).toHaveBeenCalledWith(expect.objectContaining({ session: { userid: 'user1' } }))
  })

  it('ダイアログの「あとで」では同期（syncMemos）は実行されない', async () => {
    renderPrivateDefault([makeItem({ bookId: 'default' })])
    getCmmOsmSession.mockReturnValue({ userid: 'user1' })

    clickMakePublic()
    fireEvent.click(screen.getByRole('button', { name: 'あとで' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(syncMemos).not.toHaveBeenCalled()
  })
})

describe('公開冊子の復元 (#75)', () => {
  const restoreResult = {
    books: [
      { id: 'default', name: 'デフォルト', createdAt: '2026-01-01T00:00:00Z', public: true },
      { id: 'sb_cafe', name: 'カフェ', createdAt: '2026-01-01T00:00:00Z', public: true },
    ],
    items: [
      makeItem({ bookId: 'default', cmmId: 'act/1', cmmUpdatedAt: '2026-03-01T12:00:00Z' }),
      makeItem({ id: 1002, bookId: 'sb_cafe', cmmId: 'act/2', cmmUpdatedAt: '2026-03-01T12:00:00Z' }),
    ],
    restoredBooks: 2,
    added: 1,
    updated: 1,
    skipped: 0,
    defaultBookFallback: 0,
    errors: [],
  }

  it('認証復帰時に purpose が "restore" なら restoreMemos だけが呼ばれ、syncMemos は呼ばれない', async () => {
    restoreMemos.mockResolvedValue(restoreResult)
    takeCmmOsmReturn.mockReturnValueOnce(Promise.resolve({ session: { userid: 'user1' }, purpose: 'restore' }))
    renderSection()

    await waitFor(() => expect(restoreMemos).toHaveBeenCalledTimes(1))
    expect(restoreMemos).toHaveBeenCalledWith(expect.objectContaining({
      session: { userid: 'user1' },
      memos: expect.arrayContaining([expect.objectContaining({ type: 'node', id: 1001 })]),
      books: expect.any(Array),
      createBook: expect.any(Function),
    }))
    expect(syncMemos).not.toHaveBeenCalled()

    // メモ帳に復元結果が反映される（mapImage は描画時に自動取得されるため存在しうる）
    await waitFor(() => {
      const stored = JSON.parse(localStorage.getItem(MEMOCHO_STORAGE_KEY))
      expect(stored).toHaveLength(restoreResult.items.length)
      expect(stored[0].cmmId).toBe('act/1')
      expect(stored[0].bookId).toBe('default')
      expect(stored[1].cmmId).toBe('act/2')
      expect(stored[1].bookId).toBe('sb_cafe')
    })

    // 最終同期日時・ユーザーIDは変更されない
    expect(localStorage.getItem(CMM_LAST_SYNC_KEY)).toBeNull()
    expect(localStorage.getItem(CMM_LAST_USERID_KEY)).toBeNull()
  })

  it('purpose が "restore" でない場合は従来どおり同期する', async () => {
    restoreMemos.mockResolvedValue(restoreResult)
    takeCmmOsmReturn.mockReturnValueOnce(Promise.resolve({ session: { userid: 'user1' }, purpose: 'sync' }))
    renderSection()

    await waitFor(() => expect(syncMemos).toHaveBeenCalledTimes(1))
    expect(restoreMemos).not.toHaveBeenCalled()
  })
})

describe('バックグラウンド同期（起動時の自動・静かな同期）', () => {
  it('初回マウント時にログインセッションがあれば、UI操作なしで同期が1回実行される', async () => {
    getCmmOsmSession.mockReturnValue({ userid: 'user1', osm_id: 12 })
    renderSection()

    await waitFor(() => expect(syncMemos).toHaveBeenCalledTimes(1))
  })

  it('成功しても結果パネルを出さず（「同期完了」非表示）、最終同期時刻は更新される', async () => {
    getCmmOsmSession.mockReturnValue({ userid: 'user1', osm_id: 12 })
    renderSection()

    await waitFor(() => expect(syncMemos).toHaveBeenCalledTimes(1))
    expect(screen.queryByText(/同期が完了しました/)).toBeNull()
    expect(screen.getByText(/最終: \d{4}\/\d{2}\/\d{2}/)).toBeTruthy()
    expect(localStorage.getItem(CMM_LAST_SYNC_KEY)).toContain('2026-01-18T14:32:00Z')
  })

  it('失敗してもエラーを表示しない（「同期に失敗しました」非表示）', async () => {
    getCmmOsmSession.mockReturnValue({ userid: 'user1', osm_id: 12 })
    syncMemos.mockRejectedValue(new CmmError({ kind: 'network', message: '接続失敗' }))
    renderSection()

    await waitFor(() => expect(syncMemos).toHaveBeenCalledTimes(1))
    expect(screen.queryByText(/同期に失敗しました/)).toBeNull()
  })

  it('未ログイン（セッションなし）では同期せず、ログイン画面へも飛ばさない', async () => {
    getCmmOsmSession.mockReturnValue(null)
    renderSection()

    expect(syncMemos).not.toHaveBeenCalled()
    expect(startCmmOsmLogin).not.toHaveBeenCalled()
  })

  it('バックグラウンド同期の後に手動同期すれば、結果パネルが出る（従来どおり）', async () => {
    getCmmOsmSession.mockReturnValue({ userid: 'user1', osm_id: 12 })
    renderSection()

    await waitFor(() => expect(syncMemos).toHaveBeenCalledTimes(1))
    // 確認ダイアログ（廃止済み）は出ず、押下ですぐに同期が実行される
    fireEvent.click(syncButton())
    await waitFor(() => expect(syncMemos).toHaveBeenCalledTimes(2))
    expect(screen.getByText(/同期が完了しました/)).toBeTruthy()
  })
})
