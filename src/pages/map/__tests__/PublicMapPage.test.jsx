// @vitest-environment jsdom
/**
 * (ピースG1) 公開マップページ（/map/）のテスト
 *
 * fetch をモックしてネットワークには一切アクセスしない。
 * maplibre-gl は共通モック（maplibreMock）、地図サムネイル生成
 * （mapCapture）もモックする。
 *
 * データソースは専用サーバー API（scrapbookApi.js 経由の認証不要 GET）:
 *   GET /api/books.php?user=<userid>            公開冊子一覧（userid 無しは全公開冊子）
 *   GET /api/memos.php?user=<userid>&book_key=  冊子のメモ
 *   GET /api/memos.php?user=<userid>            ユーザーの全公開メモ（book 旧リンク用）
 *
 * URL 形: /map/?userid=<ユーザーID>&book_key=<冊子キー>（または &book=<冊子名>・旧リンク互換）
 * - book_key / book あり → その冊子単位の詳細表示（地図＋カード一覧）
 * - userid のみ → そのユーザーの公開冊子の一覧（冊子カード）。施設・地図は出ない
 * - userid なし → 探索モード（全公開冊子のカード）
 */
import React from 'react'
import { readFileSync } from 'node:fs'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, cleanup, fireEvent, within } from '@testing-library/react'
import PublicMapPage from '../PublicMapPage'
import { MEMOCHO_STORAGE_KEY, MEMOCHO_BOOK_FILTER_KEY } from '../../../utils/memocho'
import * as memocho from '../../../utils/memocho'
import { memoViewUrl } from '../../../utils/memoViewUrl'
import { resetMemochoStore } from '../../../hooks/useMemocho'
import { REGISTRATION_BOOK_STORAGE_KEY, resetRegistrationBookStore } from '../../../hooks/useRegistrationBook'
import { SCRAPBOOKS_STORAGE_KEY } from '../../../utils/scrapbooks'
import * as scrapbooks from '../../../utils/scrapbooks'
import { resetScrapbooksStore } from '../../../hooks/useScrapbooks'

const mockState = vi.hoisted(() => ({ api: null }))
vi.mock('maplibre-gl', async () => {
  const mod = await import('../../../test/maplibreMock')
  mockState.api = mod.createMapLibreMock()
  return mockState.api
})

vi.mock('../../../utils/mapCapture', () => ({
  captureMapImage: vi.fn(async () => 'data:image/jpeg;base64,QUJD'),
}))

function makeResponse(status, body) {
  return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) }
}

// 専用サーバー API（books.php / memos.php）を模倣する fetch モック。
// books は owner_display_name で、memos は所属冊子（books から所有権を解決）と
// book_key で絞り込む（サーバー側の挙動と同じ）。calls にURLを記録する。
function mockFetch({ books = [], memos = [], calls, status = 200, errorBody } = {}) {
  const mock = vi.fn(async (url) => {
    if (calls) calls.push(String(url))
    if (status !== 200) return makeResponse(status, errorBody ?? { error: 'エラー' })
    const u = new URL(String(url))
    if (u.pathname.endsWith('/api/books.php')) {
      const user = u.searchParams.get('user')
      const list = user ? books.filter((b) => b.owner_display_name === user) : books
      return makeResponse(200, { books: list })
    }
    if (u.pathname.endsWith('/api/memos.php')) {
      const user = u.searchParams.get('user')
      const bookKey = u.searchParams.get('book_key')
      let list = memos
      if (user) {
        const ownedKeys = new Set(
          books.filter((b) => b.owner_display_name === user).map((b) => b.book_key)
        )
        list = list.filter((m) => ownedKeys.has(m.book_key))
      }
      if (bookKey) list = list.filter((m) => m.book_key === bookKey)
      return makeResponse(200, { memos: list })
    }
    throw new Error(`unexpected url: ${String(url)}`)
  })
  vi.stubGlobal('fetch', mock)
  return mock
}

// 共通の冊子フィクスチャ（bookView・books.php の要素）
const BOOK_KEY = 'bk_test_123'
const BOOK = '本集'
function makeBook(overrides = {}) {
  return {
    book_key: BOOK_KEY,
    name: BOOK,
    description: '',
    is_public: 1,
    memo_count: 0,
    owner_display_name: 'u1',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

// メモフィクスチャ（memoView・memos.php の要素。tags はオブジェクト）
function makeMemo(overrides = {}) {
  return {
    id: 1,
    osmid: 'node/1001',
    name: 'テスト珈琲店',
    memo: '',
    rating: null,
    tags: { amenity: 'cafe', name: 'テスト珈琲店' },
    latitude: 34.85,
    longitude: 135.5,
    book_key: BOOK_KEY,
    book_name: BOOK,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

function setUrl(path) {
  window.history.pushState({}, '', path)
}

// 地図はマウント後の effect で非同期に生成される（モックの load は
// queueMicrotask）。高負荷時（全件テスト実行）に生成がカード表示より
// 遅れることがあるため、生成を待ってから返す
async function getMap() {
  await waitFor(() => {
    if (!mockState.api._state.maps.at(-1)) throw new Error('マップがまだ生成されていません')
  }, 3000)
  return mockState.api._state.maps.at(-1)
}

beforeEach(() => {
  localStorage.clear()
  resetMemochoStore()
  resetRegistrationBookStore()
  setUrl('/')
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('userid と book_key 指定（冊子単位の詳細表示）', () => {
  it('カードと地図ピンが描画される', async () => {
    const calls = []
    mockFetch({
      books: [makeBook()],
      memos: [
        makeMemo(),
        makeMemo({
          id: 2,
          osmid: 'node/2002',
          name: 'テスト図書館',
          tags: { amenity: 'library', name: 'テスト図書館' },
          latitude: 34.86,
          longitude: 135.51,
        }),
      ],
      calls,
    })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    render(<PublicMapPage />)

    // カードが描画される
    expect(await screen.findByText('テスト珈琲店')).toBeTruthy()
    expect(screen.getByText('テスト図書館')).toBeTruthy()
    // 新サーバー API（memos.php は user と book_key、books.php は user 付き）で取得している
    expect(calls.some((u) => u.includes('/api/memos.php') && u.includes('user=u1') && u.includes(`book_key=${BOOK_KEY}`))).toBe(true)
    expect(calls.some((u) => u.includes('/api/books.php') && u.includes('user=u1'))).toBe(true)

    // 地図ピン: 最後の setData GeoJSON に2機能・tags 由来のアイコン名
    const map = await getMap()
    await waitFor(() => {
      expect(map._lastGeoJSON.data.features).toHaveLength(2)
    }, 3000)
    const cafe = map._lastGeoJSON.data.features.find((f) => f.properties.key === 'node/1001')
    expect(cafe.properties.icon).toBe('cafe.png')
    const library = map._lastGeoJSON.data.features.find((f) => f.properties.key === 'node/2002')
    expect(library.properties.icon).toBe('library.png')
  })

  it('book_key 形式のURLでは、指定 book_key のカードとピンだけを表示する', async () => {
    const calls = []
    mockFetch({
      books: [makeBook(), makeBook({ book_key: 'bk_other', name: '別集' })],
      memos: [
        makeMemo(),
        makeMemo({ id: 2, osmid: 'node/2002', name: 'テスト図書館' }),
        makeMemo({ id: 3, osmid: 'node/3003', name: 'テスト公園', book_key: 'bk_other', book_name: '別集', latitude: null, longitude: null }),
      ],
      calls,
    })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    render(<PublicMapPage />)

    expect(await screen.findByText('テスト珈琲店')).toBeTruthy()
    expect(screen.getByText('テスト図書館')).toBeTruthy()
    // 他冊子（bk_other）の施設は出ない（サーバーが book_key で絞っている）
    expect(screen.queryByText('テスト公園')).toBeNull()
    const memosCall = calls.find((u) => u.includes('/api/memos.php'))
    expect(memosCall).toBeTruthy()
    const query = new URL(memosCall).searchParams
    expect(query.get('user')).toBe('u1')
    expect(query.get('book_key')).toBe(BOOK_KEY)

    const map = await getMap()
    await waitFor(() => {
      expect(map._lastGeoJSON.data.features.map((f) => f.properties.key).sort()).toEqual(['node/1001', 'node/2002'])
    })
  })

  it('book_key 指定で、名前変更後も book_key で絞り込まれる（rename 対応）', async () => {
    // 冊子が「旧名」から「新名」に改名済み。book_key は同じ。
    mockFetch({
      books: [makeBook({ name: '現在の名前' })],
      memos: [
        makeMemo({ book_name: '旧名' }),
        makeMemo({ id: 2, osmid: 'node/2002', name: 'テスト図書館', book_name: '旧名' }),
      ],
    })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    render(<PublicMapPage />)

    // 改名後も book_key で両方取れる（冊子名で絞らないため）
    expect(await screen.findByText('テスト珈琲店')).toBeTruthy()
    expect(screen.getByText('テスト図書館')).toBeTruthy()
  })

  it('book_key と book が両方指定されていても book_key が優先する', async () => {
    const calls = []
    mockFetch({
      books: [makeBook()],
      memos: [makeMemo()],
      calls,
    })
    setUrl(`/map/?userid=u1&book=${encodeURIComponent('本集')}&book_key=${encodeURIComponent(BOOK_KEY)}`)
    render(<PublicMapPage />)

    expect(await screen.findByText('テスト珈琲店')).toBeTruthy()
    // book_key 経由の取得のみ（旧リンク用の所有者全件取得は行わない）
    const memosCalls = calls.filter((u) => u.includes('/api/memos.php'))
    expect(memosCalls).toHaveLength(1)
    expect(memosCalls[0]).toContain(`book_key=${BOOK_KEY}`)
  })

  it('book 付きのURLでは指定冊子のカードとピンだけを表示する（旧リンク互換）', async () => {
    const book = '喫茶店 & 散歩'
    mockFetch({
      books: [makeBook({ book_key: 'bk_cafe', name: book })],
      memos: [
        makeMemo({ book_key: 'bk_cafe', book_name: book }),
        makeMemo({
          id: 2,
          osmid: 'node/2002',
          name: 'テスト公園',
          book_key: 'bk_park',
          book_name: '公園',
        }),
      ],
    })
    setUrl(`/map/?userid=u1&book=${encodeURIComponent(book)}`)
    render(<PublicMapPage />)

    expect(await screen.findByRole('heading', { name: book })).toBeTruthy()
    expect(await screen.findByText('テスト珈琲店')).toBeTruthy()
    expect(screen.queryByText('テスト公園')).toBeNull()

    const map = await getMap()
    await waitFor(() => {
      expect(map._lastGeoJSON.data.features.map((feature) => feature.properties.key)).toEqual(['node/1001'])
    })
  })

  it('tags がアイコンと種別ラベルを決定する', async () => {
    mockFetch({ books: [makeBook()], memos: [makeMemo()] })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    render(<PublicMapPage />)

    const name = await screen.findByText('テスト珈琲店')
    // 施設アイコン（amenity=cafe → cafe.png）
    const iconImg = name.parentElement.querySelector('img')
    expect(iconImg.getAttribute('src')).toBe('/icons/cafe.png')
    // 種別ラベル（コンパクットモードでは「施設情報」セクション内に折りたたまれる）
    fireEvent.click(screen.getByRole('button', { name: /施設情報/ }))
    expect(await screen.findByText('喫茶店')).toBeTruthy()
  })

  it('ピンタップで対応カードが選択される', async () => {
    mockFetch({
      books: [makeBook()],
      memos: [makeMemo(), makeMemo({
        id: 2,
        osmid: 'node/2002',
        name: 'テスト図書館',
        tags: { amenity: 'library' },
        latitude: 34.86,
        longitude: 135.51,
      })],
    })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    render(<PublicMapPage />)
    // カードが表示された（= このテスト用の地図がマウントされた）のを待つ
    await screen.findByText('テスト図書館')
    const map = await getMap()
    await waitFor(() => {
      expect(map._lastGeoJSON.data.features).toHaveLength(2)
    }, 3000)

    // ピン（poi-icon レイヤ）をクリック
    map.fire('click', 'poi-icon', { features: [{ properties: { key: 'node/2002' } }] })
    await waitFor(() => {
      expect(document.getElementById('map-card-node/2002').className).toContain('facility-card--selected')
    })
  })

  it('メモ・評価・ブックが読み取り専用で表示される', async () => {
    mockFetch({
      books: [makeBook()],
      memos: [makeMemo({ memo: '窓際がおすすめ', rating: 5, book_name: 'お好み' })],
    })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    render(<PublicMapPage />)

    await screen.findByText('テスト珈琲店')
    expect(screen.getByText('窓際がおすすめ')).toBeTruthy()
    expect(screen.getByText('お好み')).toBeTruthy()
    expect(screen.getByText('★★★★★')).toBeTruthy()
  })

  it('冊子の説明文があれば詳細の先頭に表示される', async () => {
    mockFetch({
      books: [makeBook({ description: '町のカフェを巡る冊子です' })],
      memos: [makeMemo()],
    })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    render(<PublicMapPage />)

    await screen.findByText('テスト珈琲店')
    expect(screen.getByText('説明文')).toBeTruthy()
    expect(screen.getByText('町のカフェを巡る冊子です')).toBeTruthy()
  })

  it('説明文が無い冊子は説明文ブロックを出さない', async () => {
    mockFetch({ books: [makeBook({ description: '' })], memos: [makeMemo()] })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    render(<PublicMapPage />)

    await screen.findByText('テスト珈琲店')
    expect(screen.queryByText('説明文')).toBeNull()
  })

  it('book_key 指定でデータが見つからない場合は冊子名の案内文が出る', async () => {
    mockFetch({ books: [makeBook()], memos: [] })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    render(<PublicMapPage />)

    expect(await screen.findByText(`「${BOOK}」の公開データが見つかりませんでした。`)).toBeTruthy()
  })

  it('冊子メタも取れない場合はユーザー名の案内文が出る', async () => {
    mockFetch({ books: [], memos: [] })
    setUrl('/map/?userid=u1&book_key=bk_missing')
    render(<PublicMapPage />)

    expect(await screen.findByText('ユーザー「u1」の公開データが見つかりませんでした。')).toBeTruthy()
  })
})

describe('タイトル', () => {
  it('userid と book_key の両方があり: 見出しは冊子名、小さく所有者名のみ（冊子一覧リンクはメニューへ移動済み）', async () => {
    mockFetch({ books: [makeBook()], memos: [makeMemo()] })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    render(<PublicMapPage />)
    await screen.findByText('テスト珈琲店')
    // 見出しは冊子名のみ（短い）。アプリ共通ヘッダーの見出し（h1）は別なので h2
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(BOOK)
    // 「{userid}さんのスクラップブック」は小さく添える。「○○さんの冊子一覧」
    // リンクは廃止済み（ハンバーガーメニューの「公開マップ一覧」が担う）
    expect(screen.getByText('u1さんのスクラップブック')).toBeTruthy()
    expect(screen.queryByText('u1さんの冊子一覧')).toBeNull()
    expect(screen.queryByRole('link', { name: /冊子一覧/ })).toBeNull()
    // document.title も短く（「{冊子名}（{userid}）」）
    await waitFor(() => expect(document.title).toBe(`${BOOK}（u1）`))
  })

  it('userid のみ（冊子一覧）: {userid}さんのスクラップブック', async () => {
    mockFetch({ books: [makeBook()] })
    setUrl('/map/?userid=u1')
    render(<PublicMapPage />)
    await screen.findByText('本集')
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('u1さんのスクラップブック')
  })

  it('探索モードで冊子が選択されている: 所有者表示のタイトル', async () => {
    mockFetch({ books: [makeBook()], memos: [makeMemo()] })
    setUrl('/map/')
    render(<PublicMapPage />)
    await screen.findByText('本集')
    fireEvent.click(screen.getByText('本集').closest('button'))
    await screen.findByText('テスト珈琲店')
    // 所有者は「（所有者: u1）」。「{userid}さんのスクラップブック」にはならない
    // （ヘッダーの h1 は「まちの公開マップ」なのでページタイトルは h2）
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(`本集（所有者: u1）`)
    expect(screen.getByRole('heading', { level: 2 }).textContent).not.toContain('さんのスクラップブック')
  })

  it('探索モードで冊子名が無い冊子: 所有者表示を省いたタイトル', async () => {
    mockFetch({
      books: [makeBook({ name: '' })],
      memos: [makeMemo({ name: 'テスト店舗', book_name: '' })],
    })
    setUrl('/map/')
    render(<PublicMapPage />)
    await screen.findByText('冊子なし')
    fireEvent.click(screen.getByText('冊子なし').closest('button'))
    await screen.findByText('テスト店舗')
    // 冊子名なしは「冊子」と表示され、所有者の断定もしない
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('冊子')
    expect(screen.getByRole('heading', { level: 2 }).textContent).not.toContain('さんのスクラップブック')
  })

  it('探索モードの先頭（冊子未選択）: まちのスクラップブック', async () => {
    mockFetch({ books: [makeBook()], memos: [makeMemo()] })
    setUrl('/map/')
    render(<PublicMapPage />)
    await screen.findByText('本集')
    // h1 はヘッダーの「まちの公開マップ」。ページタイトルはヘッダー下の h2
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('まちの公開マップ')
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('まちのスクラップブック')
  })
})

describe('共通ヘッダーとハンバーガーメニュー', () => {
  it('ヘッダーはアプリ共通の形: h1「まちの公開マップ」がアプリ本体へのリンク、☰メニューつき', async () => {
    mockFetch({ books: [makeBook()], memos: [makeMemo()] })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    render(<PublicMapPage />)
    const appLink = screen.getByRole('link', { name: 'まちのスクラップブック本体を開く' })
    expect(appLink.getAttribute('href')).toBe('/')
    // タイトル表示は公開マップ向け。「まちのスクラップブック」ではない
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('まちの公開マップ')
    const menuButton = screen.getByRole('button', { name: 'メニュー' })
    expect(menuButton.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(menuButton)
    expect(menuButton.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByRole('menu', { name: 'メニュー' })).toBeTruthy()
  })

  it('直接詳細: メニューに「○○さんの公開マップ一覧」とコピー項目が出る', async () => {
    mockFetch({ books: [makeBook()], memos: [makeMemo()] })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    render(<PublicMapPage />)
    await screen.findByText('テスト珈琲店')
    fireEvent.click(screen.getByRole('button', { name: 'メニュー' }))
    const listLink = screen.getByRole('menuitem', { name: 'u1さんの公開マップ一覧' })
    expect(listLink.getAttribute('href')).toBe(`?userid=${encodeURIComponent('u1')}`)
    // 一覧・アプリ本体・マニュアル・プライバシーの各項目が描画されていること
    //（リンククリックは jsdom では遷移しないが、メニューはクリックで閉じるため
    // 存在確認のみとし、ダイアログ起動は別のテストで検証する）
    expect(screen.getByRole('menuitem', { name: /自分のスクラップブックへコピーする/ })).toBeTruthy()
    const openApp = screen.getByRole('menuitem', { name: /まちのスクラップブックを開く/ })
    expect(openApp.getAttribute('href')).toBe('/')
    expect(screen.getByRole('menuitem', { name: /使い方マニュアル/ }).getAttribute('href')).toBe('/manual/')
    expect(screen.getByRole('menuitem', { name: /プライバシーポリシー/ }).getAttribute('href')).toBe('/privacy/')
  })

  it('メニューのコピー項目で既存の複製ダイアログが開く', async () => {
    mockFetch({ books: [makeBook()], memos: [makeMemo()] })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    render(<PublicMapPage />)
    await screen.findByText('テスト珈琲店')
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'メニュー' }))
    fireEvent.click(screen.getByRole('menuitem', { name: /自分のスクラップブックへコピーする/ }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toContain('このスクラップブックを複製する')
    // メニューは閉じている
    expect(screen.getByRole('button', { name: 'メニュー' }).getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('自分の冊子ではコピー項目が出ない', async () => {
    // この端末で最後に同期した userid を u1 にすると、対象冊子が自分の冊子になる
    localStorage.setItem('machi-cmm-last-userid-v1', JSON.stringify('u1'))
    mockFetch({ books: [makeBook()], memos: [makeMemo()] })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    render(<PublicMapPage />)
    await screen.findByText('テスト珈琲店')
    fireEvent.click(screen.getByRole('button', { name: 'メニュー' }))
    expect(screen.getByRole('menuitem', { name: 'u1さんの公開マップ一覧' })).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: /コピーする/ })).toBeNull()
  })

  it('userid のみ（冊子一覧）: 所有者不明なのでコピー項目は出ず、一覧リンクのみ', async () => {
    mockFetch({ books: [makeBook()] })
    setUrl('/map/?userid=u1')
    render(<PublicMapPage />)
    await screen.findByText('本集')
    fireEvent.click(screen.getByRole('button', { name: 'メニュー' }))
    expect(screen.getByRole('menuitem', { name: 'u1さんの公開マップ一覧' })).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: /コピーする/ })).toBeNull()
  })

  it('メニュー項目は1行表示: 各項目に whitespace-nowrap、メニューは内容幅（w-max）＋横スクロール', async () => {
    mockFetch({ books: [makeBook()], memos: [makeMemo()] })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    render(<PublicMapPage />)
    await screen.findByText('テスト珈琲店')
    fireEvent.click(screen.getByRole('button', { name: 'メニュー' }))
    const menu = screen.getByRole('menu', { name: 'メニュー' })
    // メニュー幅は内容に合わせ、はみ出しは横スクロールで吸収する
    expect(menu.className).toContain('w-max')
    expect(menu.className).toContain('max-w-[calc(100vw-2rem)]')
    expect(menu.className).toContain('overflow-x-auto')
    // 全項目が改行しない（「○○さんの公開マップ一覧」が折り返さない）
    for (const item of screen.getAllByRole('menuitem')) {
      expect(item.className).toContain('whitespace-nowrap')
    }
  })

  it('探索モードの先頭: ユーザー依存の項目は出ず、アプリ本体へのリンクだけがある', async () => {
    mockFetch({ books: [makeBook()], memos: [makeMemo()] })
    setUrl('/map/')
    render(<PublicMapPage />)
    await screen.findByText('本集')
    fireEvent.click(screen.getByRole('button', { name: 'メニュー' }))
    expect(screen.queryByRole('menuitem', { name: /公開マップ一覧/ })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: /コピーする/ })).toBeNull()
    expect(screen.getByRole('menuitem', { name: /まちのスクラップブックを開く/ })).toBeTruthy()
  })
})

describe('userid のみ（冊子一覧・遅延詳細）', () => {
  it('施設一覧や地図は出ず、そのユーザーの公開冊子一覧が出る', async () => {
    mockFetch({
      books: [
        makeBook({ memo_count: 2 }),
        makeBook({ book_key: 'bk_park', name: '公園集', owner_display_name: 'u1', memo_count: 3 }),
      ],
    })
    setUrl('/map/?userid=u1')
    render(<PublicMapPage />)

    expect(await screen.findByText('本集')).toBeTruthy()
    expect(screen.getByText('公園集')).toBeTruthy()
    // 施設カードは出ない（一覧は冊子のカードのみ）
    expect(screen.queryByText('テスト珈琲店')).toBeNull()
  })

  it('冊子を選ぶとその冊子のメモを遅延取得して詳細表示し、一覧に戻れる', async () => {
    mockFetch({
      books: [makeBook(), makeBook({ book_key: 'bk_park', name: '公園集' })],
      memos: [makeMemo(), makeMemo({ id: 2, osmid: 'node/2002', name: 'テスト図書館' })],
    })
    setUrl('/map/?userid=u1')
    render(<PublicMapPage />)
    await screen.findByText('本集')
    fireEvent.click(screen.getByText('本集').closest('button'))

    // その冊子の施設だけ表示され、地図も出る
    expect(await screen.findByText('テスト珈琲店')).toBeTruthy()
    expect(screen.getByText('テスト図書館')).toBeTruthy()
    expect(screen.queryByText('テスト珈琲店')).toBeTruthy()
    const map = await getMap()
    await waitFor(() => {
      expect(map._lastGeoJSON.data.features).toHaveLength(2)
    }, 3000)

    // 「← 一覧に戻る」で冊子一覧へ戻る（遅延取得結果も破棄）
    fireEvent.click(screen.getByRole('button', { name: '← 一覧に戻る' }))
    expect(await screen.findByText(/公開中の全2冊子/)).toBeTruthy()
  })

  it('そのユーザーの公開冊子が1つも無い場合は案内文が表示される', async () => {
    // サーバーがそのユーザーに返した冊子が 0 件 → 案内文
    mockFetch({ books: [] })
    setUrl('/map/?userid=u1')
    render(<PublicMapPage />)

    expect(await screen.findByText('公開データが見つかりませんでした。')).toBeTruthy()
  })
})

describe('探索モード（userid なし）', () => {
  it('全公開冊子がカードで一覧表示され、件数と所有者が出る', async () => {
    mockFetch({
      books: [
        makeBook({ memo_count: 2 }),
        makeBook({ book_key: 'bk_park', name: '公園集', owner_display_name: 'u2', memo_count: 3 }),
      ],
    })
    setUrl('/map/')
    render(<PublicMapPage />)

    expect(await screen.findByText('本集')).toBeTruthy()
    expect(screen.getByText('公園集')).toBeTruthy()
    expect(screen.getByText('公開中の全2冊子・5件を表示')).toBeTruthy()
    // 所有者表示（「最終更新者」の概念は廃止）
    expect(screen.getByText('u1')).toBeTruthy()
    expect(screen.getByText('u2')).toBeTruthy()
    expect(document.body.textContent).not.toContain('最終更新者')
  })

  it('キーワード絞り込みで該当冊子だけが残る（名前・説明文・所有者に部分一致）', async () => {
    mockFetch({
      books: [
        makeBook({ name: 'カフェ集', memo_count: 2 }),
        makeBook({ book_key: 'bk_park', name: '公園集', owner_display_name: 'u2', memo_count: 3 }),
      ],
    })
    setUrl('/map/')
    render(<PublicMapPage />)
    await screen.findByText('カフェ集')

    fireEvent.change(screen.getByRole('textbox', { name: '名前・メモで絞り込む' }), {
      target: { value: 'カフェ' },
    })
    expect(screen.queryByText('公園集')).toBeNull()
    expect(screen.getByText('カフェ集')).toBeTruthy()
    expect(screen.getByText('公開中の全2冊子・5件中、1冊子・2件を表示')).toBeTruthy()

    // 0件になるキーワード → 案内文と「条件をリセット」
    fireEvent.change(screen.getByRole('textbox', { name: '名前・メモで絞り込む' }), {
      target: { value: 'ないない' },
    })
    expect(await screen.findByText('該当する冊子はありません。')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '条件をリセット' }))
    expect(await screen.findByText('カフェ集')).toBeTruthy()
    expect(screen.getByText('公開中の全2冊子・5件を表示')).toBeTruthy()
  })

  it('所有者が不明な冊子は「不明」と表示され、詳細タイトルは冊子名のみの候補になる', async () => {
    mockFetch({
      books: [makeBook({ owner_display_name: null })],
    })
    setUrl('/map/')
    render(<PublicMapPage />)

    expect(await screen.findByText('本集')).toBeTruthy()
    expect(screen.getByText('不明')).toBeTruthy()
    expect(document.body.textContent).not.toContain('最終更新者')
  })

  it('探索で冊子を選ぶと説明文も詳細の先頭に表示される', async () => {
    mockFetch({
      books: [makeBook({ description: '町のカフェを巡る冊子です' })],
      memos: [makeMemo()],
    })
    setUrl('/map/')
    render(<PublicMapPage />)
    await screen.findByText('本集')
    fireEvent.click(screen.getByText('本集').closest('button'))

    expect(await screen.findByText('テスト珈琲店')).toBeTruthy()
    expect(screen.getByText('説明文')).toBeTruthy()
    expect(screen.getByText('町のカフェを巡る冊子です')).toBeTruthy()
  })

  it('冊子カードは共通の .card-grid を使う', async () => {
    mockFetch({ books: [makeBook()] })
    setUrl('/map/')
    render(<PublicMapPage />)

    await screen.findByText('本集')
    const cardList = screen.getByText('本集').closest('ul')
    expect(cardList).toBeTruthy()
    expect(cardList.className).toContain('card-grid')
  })
})

describe('データの変換', () => {
  it('tags の無いアイテムはフォールバックアイコンでカードが表示される', async () => {
    mockFetch({ books: [makeBook()], memos: [makeMemo({ tags: null })] })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    render(<PublicMapPage />)

    const name = await screen.findByText('テスト珈琲店')
    const iconImg = name.parentElement.querySelector('img')
    expect(iconImg.getAttribute('src')).toBe('/icons/marker-stroked.png')
  })

  it('osmid が不正なメモはカードに出ない', async () => {
    mockFetch({
      books: [makeBook()],
      memos: [
        makeMemo(),
        makeMemo({ id: 9, osmid: 'building/9', name: '不正osmid' }),
      ],
    })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    render(<PublicMapPage />)

    expect(await screen.findByText('テスト珈琲店')).toBeTruthy()
    expect(screen.queryByText('不正osmid')).toBeNull()
  })

  it('座標の無いアイテムはカードは表示されるが地図ピンは出ない', async () => {
    mockFetch({
      books: [makeBook()],
      memos: [
        makeMemo({ latitude: null, longitude: null }),
        makeMemo({ id: 2, osmid: 'node/2002', name: 'テスト図書館', tags: { amenity: 'library' }, latitude: 34.86, longitude: 135.51 }),
      ],
    })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    render(<PublicMapPage />)

    // カードは2件（座標の有無に関係なく表示）
    expect(await screen.findByText('テスト珈琲店')).toBeTruthy()
    expect(screen.getByText('テスト図書館')).toBeTruthy()
    // 地図ピンは座標のある1件のみ
    const map = await getMap()
    await waitFor(() => {
      expect(map._lastGeoJSON.data.features).toHaveLength(1)
    })
    expect(map._lastGeoJSON.data.features[0].properties.key).toBe('node/2002')
  })
})

describe('エラー', () => {
  it('取得失敗は role="alert" で表示され、再取得できる', async () => {
    const calls = []
    mockFetch({ status: 404, errorBody: { error: 'ユーザーが見つかりません' }, calls })
    setUrl('/map/?userid=u1')
    render(<PublicMapPage />)

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('ユーザーが見つかりません')

    // 再取得ボタンで再度フェッチする
    fireEvent.click(screen.getByRole('button', { name: '再取得する' }))
    await waitFor(() => {
      expect(calls.length).toBeGreaterThanOrEqual(2)
    })
  })

  it('詳細表示での取得失敗も role="alert" で表示される', async () => {
    mockFetch({
      status: 404,
      errorBody: { error: '冊子が見つかりません' },
    })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    render(<PublicMapPage />)

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('公開スクラップブックを読み込めませんでした')
    expect(alert.textContent).toContain('冊子が見つかりません')
  })

  it('ネットワークエラーも role="alert" で表示される', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
    setUrl('/map/?userid=u1')
    render(<PublicMapPage />)

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('読み込めませんでした')
  })
})

describe('ピースG2: フィルタ・スクラップブック追加', () => {
  // 「スクラップブックに追加」は端末のスクラップブック（モジュールストア＋localStorage）を変更するため、
  // テスト間で隔離する
  beforeEach(() => {
    localStorage.clear()
    resetMemochoStore()
    resetRegistrationBookStore()
  })
  afterEach(() => {
    localStorage.clear()
    resetMemochoStore()
    resetRegistrationBookStore()
  })

  it('自分の冊子では複製ボタンが出ない', async () => {
    // この端末で最後に同期した userid がページの userid と同じ = 自分の冊子
    localStorage.setItem('machi-cmm-last-userid-v1', JSON.stringify('u1'))
    mockFetch({ books: [makeBook()], memos: [makeMemo()] })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    render(<PublicMapPage />)
    await screen.findByText('テスト珈琲店')
    expect(screen.queryByRole('button', { name: 'このスクラップブックを複製する' })).toBeNull()
  })

  it('他人の冊子では複製ボタンが出る', async () => {
    mockFetch({ books: [makeBook()], memos: [makeMemo()] })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    render(<PublicMapPage />)
    await screen.findByText('テスト珈琲店')
    expect(screen.getByRole('button', { name: 'このスクラップブックを複製する' })).toBeTruthy()
  })

  it('フィルタは初期状態で閉じていて、見出しボタンで開ける', async () => {
    mockFetch({ books: [makeBook()], memos: [makeMemo()] })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    render(<PublicMapPage />)
    await screen.findByText('テスト珈琲店')
    // 初期は閉じている（キーワード入力欄が無い）
    expect(screen.queryByRole('textbox', { name: '名前・メモで絞り込む' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /絞り込み/ }))
    expect(screen.getByRole('textbox', { name: '名前・メモで絞り込む' })).toBeTruthy()
  })

  it('キーワード絞り込みでカード一覧と地図ピンの両方が絞られる', async () => {
    mockFetch({
      books: [makeBook()],
      memos: [
        makeMemo({ tags: { amenity: 'cafe', name: 'テスト珈琲店', internet_access: 'yes' } }),
        makeMemo({
          id: 2,
          osmid: 'node/2002',
          name: 'テスト図書館',
          tags: { amenity: 'library', name: 'テスト図書館' },
          latitude: 34.86,
          longitude: 135.51,
        }),
      ],
    })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    render(<PublicMapPage />)
    expect(await screen.findByText('テスト珈琲店')).toBeTruthy()
    expect(screen.getByText('テスト図書館')).toBeTruthy()

    // キーワード「珈琲」で絞り込む（フィルタを開いてから入力する）
    fireEvent.click(screen.getByRole('button', { name: /絞り込み/ }))
    fireEvent.change(
      screen.getByRole('textbox', { name: '名前・メモで絞り込む' }),
      { target: { value: '珈琲' } },
    )

    // カード一覧: カフェだけ残る
    expect(screen.getByText('テスト珈琲店')).toBeTruthy()
    await waitFor(() => expect(screen.queryByText('テスト図書館')).toBeNull())
    // 件数表示: 「全2件中、1件を表示」
    expect(screen.getByText('全2件中、1件を表示')).toBeTruthy()
    // 地図ピンも絞られる（GeoJSON にカフェだけ）
    const map = await getMap()
    await waitFor(() => {
      expect(map._lastGeoJSON.data.features).toHaveLength(1)
    })
    expect(map._lastGeoJSON.data.features[0].properties.key).toBe('node/1001')
  })

  it('絞り込みで0件のときは案内文が出て、リセットで復旧する', async () => {
    mockFetch({ books: [makeBook()], memos: [makeMemo()] })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    render(<PublicMapPage />)
    await screen.findByText('テスト珈琲店')

    fireEvent.click(screen.getByRole('button', { name: /絞り込み/ }))
    fireEvent.change(
      screen.getByRole('textbox', { name: '名前・メモで絞り込む' }),
      { target: { value: '図書館' } },
    )
    expect(await screen.findByText('現在の絞り込み条件に一致するアイテムはありません。')).toBeTruthy()
    expect(screen.queryByText('テスト珈琲店')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'フィルタをリセット' }))
    expect(await screen.findByText('テスト珈琲店')).toBeTruthy()
    expect(screen.getByText('1件')).toBeTruthy()
  })

  it('「スクラップブックに追加」でこの端末のスクラップブックに保存される（tags を含む）', async () => {
    mockFetch({
      books: [makeBook()],
      memos: [makeMemo({
        tags: {
          amenity: 'cafe',
          name: 'テスト珈琲店',
          internet_access: 'yes',
          opening_hours: '09/01-17/12',
        },
      })],
    })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    render(<PublicMapPage />)
    await screen.findByText('テスト珈琲店')

    // 「スクラップブックに追加」ボタンがある（検索結果カードと同じトグル）
    fireEvent.click(await screen.findByRole('button', { name: /スクラップブックに追加/ }))

    // ボタンが「スクラップブックから削除」に切り替わる
    expect(await screen.findByRole('button', { name: /スクラップブックから削除/ })).toBeTruthy()

    // localStorage のスクラップブックに、投稿の tags を含むアイテムが保存される
    const stored = JSON.parse(localStorage.getItem(MEMOCHO_STORAGE_KEY))
    const item = stored.find((i) => i.type === 'node' && i.id === 1001)
    expect(item).toBeTruthy()
    expect(item.name).toBe('テスト珈琲店')
    expect(item.tags).toEqual({
      amenity: 'cafe',
      name: 'テスト珈琲店',
      internet_access: 'yes',
      opening_hours: '09/01-17/12',
    })
    expect(item.memo).toBe('')
    expect(item.rating).toBe(0)
  })

  it('登録済みの施設は「スクラップブックから削除」表示で、タップで削除される（検索結果と同じ扱い）', async () => {
    // 事前登録: 端末のスクラップブックに node/1001 が入っている
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([
      {
        type: 'node',
        id: 1001,
        name: 'テスト珈琲店',
        lat: 34.85,
        lon: 135.5,
        tags: { amenity: 'cafe', name: 'テスト珈琲店' },
        memo: '',
        rating: 0,
        addedAt: '2026-01-01T00:00:00.000Z',
      },
    ]))
    mockFetch({ books: [makeBook()], memos: [makeMemo()] })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    render(<PublicMapPage />)

    // 初回表示が「スクラップブックから削除」
    expect(await screen.findByRole('button', { name: /スクラップブックから削除/ })).toBeTruthy()

    // (#73 U2) タップすると確認帯が出る（即削除しない）
    fireEvent.click(screen.getByRole('button', { name: /スクラップブックから削除/ }))
    expect(screen.getByText('スクラップブックから削除しますか？')).toBeTruthy()
    // 確認帯の「削除する」で初めてごみ箱へ移動
    fireEvent.click(screen.getByRole('button', { name: '削除する' }))
    expect(await screen.findByRole('button', { name: /スクラップブックに追加/ })).toBeTruthy()
    const stored = JSON.parse(localStorage.getItem(MEMOCHO_STORAGE_KEY))
    const item = stored.find((i) => i.type === 'node' && i.id === 1001)
    expect(item.deletedAt).toBeTruthy()
  })

  it('公開地図は登録先冊子に依存せず default 冊子レベルで保存・チェックする（#76 V3）', async () => {
    // 登録先を sb_travel に設定（検索結果カードなら sb_travel を使う）
    localStorage.setItem(REGISTRATION_BOOK_STORAGE_KEY, 'sb_travel')
    resetRegistrationBookStore()
    // 施設は sb_travel にのみ登録済み（default には無い）
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([
      {
        type: 'node',
        id: 1001,
        name: 'テスト珈琲店',
        lat: 34.85,
        lon: 135.5,
        tags: { amenity: 'cafe', name: 'テスト珈琲店' },
        memo: '',
        rating: 0,
        addedAt: '2026-01-01T00:00:00.000Z',
        bookId: 'sb_travel',
      },
    ]))
    mockFetch({ books: [makeBook()], memos: [makeMemo()] })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    render(<PublicMapPage />)

    // 登録先（sb_travel）に登録済みでも、公開地図は default を見るため「スクラップブックに追加」
    expect(await screen.findByRole('button', { name: /スクラップブックに追加/ })).toBeTruthy()

    // タップで default 冊子に追加される（sb_travel の登録とは独立）
    fireEvent.click(screen.getByRole('button', { name: /スクラップブックに追加/ }))
    const stored = JSON.parse(localStorage.getItem(MEMOCHO_STORAGE_KEY))
    const items = stored.filter((i) => i.type === 'node' && i.id === 1001)
    expect(items).toHaveLength(2)
    expect(items.some((i) => i.bookId === 'default' && !i.deletedAt)).toBe(true)
    expect(items.some((i) => i.bookId === 'sb_travel' && !i.deletedAt)).toBe(true)
  })
})

describe('公開マップ: 重ね表示では1列リスト（ピースA）', () => {
  it('カード一覧は1列リスト（.public-map-list）で、スクロールコンテナに container-type: inline-size がある', async () => {
    mockFetch({ books: [makeBook()], memos: [makeMemo()] })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    render(<PublicMapPage />)

    await screen.findByText('テスト珈琲店')
    const cardList = screen.getByText('テスト珈琲店').closest('ul')
    expect(cardList).toBeTruthy()
    expect(cardList.className).toContain('public-map-list')
    // コンテナクエリのため、一覧のスクロールコンテナが container になっている
    expect(cardList.parentElement.className).toContain('[container-type:inline-size]')
  })
})

describe('公開マップ: コンパクト行＋スクロール連動の選択（ピースB）', () => {
  // jsdom では getBoundingClientRect が全て0を返すため、テストごとに
  // カード行の位置（top/bottom）を模倣して差し替え、後で元に戻す。
  // （document.getElementById をspyするとテスト側の取得まで壊れるため、
  //   実要素のメソッドを直接差し替える）
  function stubCardRects(rects) {
    const undo = []
    for (const [id, r] of Object.entries(rects)) {
      const el = document.getElementById(id)
      if (!el) continue
      const original = el.getBoundingClientRect.bind(el)
      el.getBoundingClientRect = () => ({
        top: r.top, bottom: r.bottom, left: 0, right: 100, width: 100,
        height: r.bottom - r.top,
      })
      undo.push(() => { el.getBoundingClientRect = original })
    }
    return () => undo.forEach((f) => f())
  }

  // スクロールパネル要素の rect（上端位置）を模倣する
  function stubPanelRect(panel, top) {
    panel.getBoundingClientRect = () => ({ top })
  }

  function renderTwoFacilities() {
    mockFetch({
      books: [makeBook()],
      memos: [
        makeMemo({ memo: '一行目のメモ' }),
        makeMemo({
          id: 2,
          osmid: 'node/2002',
          name: 'テスト図書館',
          rating: 4,
          memo: '二行目のメモ',
          tags: { amenity: 'library', name: 'テスト図書館' },
          latitude: 34.86,
          longitude: 135.51,
        }),
      ],
    })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    render(<PublicMapPage />)
  }

  it('初期表示は最上行が選択され、非選択行はコンパクト行（種別・評価・メモ要約）を表示する', async () => {
    renderTwoFacilities()
    await screen.findByText('テスト珈琲店')

    const row1 = document.getElementById('map-card-node/1001')
    const row2 = document.getElementById('map-card-node/2002')
    // 最上行がデフォルト選択（ハイライトクラス＋詳細展開）
    expect(row1.className).toContain('facility-card--selected')
    expect(row2.className).not.toContain('facility-card--selected')
    expect(document.querySelectorAll('.pm-row-details--open')).toHaveLength(1)
    // 「施設情報」ボタンは選択行だけ（非選択行は aria-hidden で支援技術にも出ない）
    expect(screen.getAllByRole('button', { name: /施設情報/ })).toHaveLength(1)

    // コンパクト部分: 非選択行の見出しに種別ラベルと評価が出る
    const head2 = row2.querySelector('.pm-row-head')
    expect(within(head2).getByText('図書館')).toBeTruthy()
    expect(within(head2).getByText('★★★★☆')).toBeTruthy()

    // メモ要約は非選択行のみ（選択行は詳細に全文が出るため要約は出ない）。
    // 詳細部分にも同じメモ文があるため、要約 p（見出しの直後）に絞って取る。
    expect(within(row2).getByText('二行目のメモ', { selector: '.pm-row-head + p' })).toBeTruthy()
    // 選択行の要約 p（見出しの直後の p）は描画されない（全文は詳細にある）
    expect(row1.querySelector('.pm-row-head + p')).toBeNull()
    expect(screen.getByText('一行目のメモ')).toBeTruthy()
  })

  it('コンパクト行をタップするとその行が選択され、地図のハイライトも追随する', async () => {
    renderTwoFacilities()
    await screen.findByText('テスト珈琲店')

    const head2 = document.getElementById('map-card-node/2002').querySelector('.pm-row-head')
    fireEvent.click(head2)

    await waitFor(() => {
      expect(document.getElementById('map-card-node/2002').className).toContain('facility-card--selected')
    })
    expect(document.getElementById('map-card-node/1001').className).not.toContain('facility-card--selected')

    // 地図の選択ハイライトレイヤーが選択行に追随する
    const map = await getMap()
    await waitFor(() => {
      const layer = map._layers.find((l) => l.id === 'poi-selected-background')
      expect(layer?.filter).toEqual(['==', ['get', 'key'], 'node/2002'])
    }, 3000)
  })

  it('リストをスクロールすると最上行が選択行になり、ピンが範囲内ならカメラは動かない', async () => {
    renderTwoFacilities()
    await screen.findByText('テスト珈琲店')

    const panel = document.querySelector('.public-map-list-panel')
    expect(panel).toBeTruthy()
    stubPanelRect(panel, 0)
    const row1 = document.getElementById('map-card-node/1001')
    const row2 = document.getElementById('map-card-node/2002')
    const restore = stubCardRects({
      // 一行目はパネル上端をすでに過ぎており、二行目が最上行
      'map-card-node/1001': { top: -60, bottom: -20 },
      'map-card-node/2002': { top: 0, bottom: 80 },
    })
    fireEvent.scroll(panel)

    await waitFor(() => {
      expect(row2.className).toContain('facility-card--selected')
    })
    expect(row1.className).not.toContain('facility-card--selected')

    // 選択されたピン（34.86, 135.51）は既定の地図範囲内 → カメラは動かさない
    const map = await getMap()
    const easeTo = map._calls.filter((c) => c.name === 'easeTo' && c.args[0]?.center?.[0] === 135.51)
    expect(easeTo).toHaveLength(0)
    restore()
  })

  it('スクロールで範囲外のピンが選択されると、地図がそのピンを中心へパンする', async () => {
    mockFetch({
      books: [makeBook()],
      memos: [
        makeMemo(),
        makeMemo({
          id: 2,
          osmid: 'node/2002',
          name: 'テスト図書館',
          tags: { amenity: 'library', name: 'テスト図書館' },
          // 既定のモック地図範囲（34.8〜34.9, 135.4〜135.6）の外
          latitude: 35.5,
          longitude: 136.5,
        }),
      ],
    })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    render(<PublicMapPage />)
    await screen.findByText('テスト珈琲店')

    const panel = document.querySelector('.public-map-list-panel')
    stubPanelRect(panel, 0)
    const row2 = document.getElementById('map-card-node/2002')
    const restore = stubCardRects({
      'map-card-node/1001': { top: -60, bottom: -20 },
      'map-card-node/2002': { top: 0, bottom: 80 },
    })
    fireEvent.scroll(panel)

    await waitFor(() => {
      expect(row2.className).toContain('facility-card--selected')
    })
    const map = await getMap()
    await waitFor(() => {
      const pan = map._calls.find(
        (c) => c.name === 'easeTo' && c.args[0]?.center?.[0] === 136.5 && c.args[0]?.center?.[1] === 35.5
      )
      expect(pan).toBeTruthy()
    }, 3000)
    restore()
  })

  it('カード行のタップでその行がリスト一番上へスクロールされ、タップ起因のスクロール中は選択が戻らない', async () => {
    renderTwoFacilities()
    await screen.findByText('テスト珈琲店')

    const row1 = document.getElementById('map-card-node/1001')
    const row2 = document.getElementById('map-card-node/2002')
    const scrollCalls = []
    row2.scrollIntoView = (arg) => scrollCalls.push(arg)

    // リスト下部の行をタップ → 選択＋その行が最上部へスクロール
    fireEvent.click(row2.querySelector('.pm-row-head'))
    await waitFor(() => {
      expect(row2.className).toContain('facility-card--selected')
    })
    expect(scrollCalls).toEqual([{ behavior: 'smooth', block: 'start' }])

    // タップ起因のスクロール中（対象行がまだ最上部に到達していない）は
    // 選択追随を止める: 通過中の一行（まだ画面内に一部見えている）が
    // 最上行でも選択は row2 のまま戻らない
    const panel = document.querySelector('.public-map-list-panel')
    stubPanelRect(panel, 0)
    row1.getBoundingClientRect = () => ({ top: 0, bottom: 40, left: 0, right: 100, width: 100, height: 40 })
    row2.getBoundingClientRect = () => ({ top: 40, bottom: 120, left: 0, right: 100, width: 100, height: 80 })
    fireEvent.scroll(panel)
    expect(row2.className).toContain('facility-card--selected')
    expect(row1.className).not.toContain('facility-card--selected')

    // 対象行が最上部に来た → 追随を解除（選択は変わらない）
    row1.getBoundingClientRect = () => ({ top: -60, bottom: -20, left: 0, right: 100, width: 100, height: 40 })
    row2.getBoundingClientRect = () => ({ top: 0, bottom: 80, left: 0, right: 100, width: 100, height: 80 })
    fireEvent.scroll(panel)
    expect(row2.className).toContain('facility-card--selected')

    // 解除後は通常のスクロール追随が働く（一行目が一部見えていれば一行目を選択）
    row1.getBoundingClientRect = () => ({ top: 0, bottom: 40, left: 0, right: 100, width: 100, height: 40 })
    row2.getBoundingClientRect = () => ({ top: 200, bottom: 280, left: 0, right: 100, width: 100, height: 80 })
    fireEvent.scroll(panel)
    await waitFor(() => {
      expect(row1.className).toContain('facility-card--selected')
    })
  })

  it('ピンタップでも対応カードがリスト一番上へスクロールされる（行タップと同じ経路）', async () => {
    renderTwoFacilities()
    await screen.findByText('テスト珈琲店')
    const map = await getMap()
    await waitFor(() => {
      expect(map._lastGeoJSON.data.features).toHaveLength(2)
    }, 3000)

    const row2 = document.getElementById('map-card-node/2002')
    const scrollCalls = []
    row2.scrollIntoView = (arg) => scrollCalls.push(arg)

    // ピン（poi-icon レイヤ）をクリック → 選択＋カードが最上部へスクロール
    map.fire('click', 'poi-icon', { features: [{ properties: { key: 'node/2002' } }] })
    await waitFor(() => {
      expect(row2.className).toContain('facility-card--selected')
    })
    expect(scrollCalls).toEqual([{ behavior: 'smooth', block: 'start' }])
  })
})

describe('Issue #76 第2段階: このスクラップブックを複製する', () => {
  // 複製はスクラップブック＋ブックストアを変更するため、テスト間で隔離する
  beforeEach(() => {
    localStorage.clear()
    // ストアは変更時のみ localStorage に書き出すため、デフォルトブックを初期値として同期する
    localStorage.setItem(SCRAPBOOKS_STORAGE_KEY, JSON.stringify([{ id: 'default', name: 'デフォルト', createdAt: null, public: false }]))
    resetMemochoStore()
    resetScrapbooksStore()
  })
  afterEach(() => {
    localStorage.clear()
    resetMemochoStore()
    resetScrapbooksStore()
  })

  // 探索モードで「本集」の1冊子を表示する共通のセットアップ
  async function openBookDetail() {
    mockFetch({
      books: [makeBook({ memo_count: 2 })],
      memos: [
        makeMemo({ memo: '窓際がおすすめ', rating: 5 }),
        makeMemo({ id: 2, osmid: 'node/2002', name: 'テスト図書館', tags: { amenity: 'library' }, latitude: 34.86, longitude: 135.51 }),
      ],
    })
    setUrl('/map/')
    render(<PublicMapPage />)
    await screen.findByText('本集')
    fireEvent.click(screen.getByText('本集').closest('button'))
    await screen.findByText('テスト珈琲店')
  }

  it('探索モードの冊子詳細で「このスクラップブックを複製する」ボタンが表示される', async () => {
    await openBookDetail()
    expect(screen.getByText('このスクラップブックを複製する')).toBeTruthy()
  })

  it('確認ダイアログに初期の冊子名・施設数・施設一覧が表示される', async () => {
    await openBookDetail()
    fireEvent.click(screen.getByText('このスクラップブックを複製する'))

    const dialog = screen.getByRole('dialog')
    expect(dialog).toBeTruthy()
    // 名前欄の初期値: 「元の冊子名のコピー」
    const input = within(dialog).getByRole('textbox', { name: '新しいブックの名前' })
    expect(input.value).toBe('本集のコピー')
    // 施設一覧（2件）
    expect(within(dialog).getByText('テスト珈琲店')).toBeTruthy()
    expect(within(dialog).getByText('テスト図書館')).toBeTruthy()
    // 評価・メモの表示
    expect(within(dialog).getByText('窓際がおすすめ')).toBeTruthy()
  })

  it('キャンセルでは何も作成されない', async () => {
    await openBookDetail()
    fireEvent.click(screen.getByText('このスクラップブックを複製する'))
    const dialog = screen.getByRole('dialog')

    // 名前を入れてもキャンセルなら無視
    fireEvent.change(within(dialog).getByRole('textbox', { name: '新しいブックの名前' }), { target: { value: '複製本集' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'キャンセル' }))

    // ダイアログが閉じる・ブックが追加されない
    expect(screen.queryByRole('dialog')).toBeNull()
    const books = JSON.parse(localStorage.getItem(SCRAPBOOKS_STORAGE_KEY))
    expect(books).toHaveLength(1) // デフォルトのみ
    expect(localStorage.getItem(MEMOCHO_STORAGE_KEY)).toBeNull()
  })

  it('複製すると非公開の新しい冊子が作られ、全施設が cmmId なしで登録される', async () => {
    await openBookDetail()
    fireEvent.click(screen.getByText('このスクラップブックを複製する'))
    const dialog = screen.getByRole('dialog')
    fireEvent.change(within(dialog).getByRole('textbox', { name: '新しいブックの名前' }), { target: { value: '複製本集' } })
    fireEvent.click(within(dialog).getByRole('button', { name: '複製する' }))

    // 成功メッセージ
    expect(await screen.findByText(/「複製本集」に2件を追加しました/)).toBeTruthy()

    // 新しいブックが非公開で作られている
    const books = JSON.parse(localStorage.getItem(SCRAPBOOKS_STORAGE_KEY))
    const newBook = books[books.length - 1]
    expect(newBook).toBeTruthy()
    expect(newBook.name).toBe('複製本集')
    expect(newBook.public).toBe(false)

    // 全施設が新しいブックに cmmId なしで登録される
    const stored = JSON.parse(localStorage.getItem(MEMOCHO_STORAGE_KEY))
    const newBookItems = stored.filter((i) => i.bookId === newBook.id)
    expect(newBookItems).toHaveLength(2)
    for (const item of newBookItems) {
      expect(item.cmmId).toBeUndefined()
      expect(item.cmmUpdatedAt).toBeUndefined()
    }
    expect(newBookItems.some((i) => i.id === 1001 && i.name === 'テスト珈琲店' && i.rating === 5 && i.memo === '窓際がおすすめ')).toBe(true)
    expect(newBookItems.some((i) => i.id === 2002 && i.name === 'テスト図書館')).toBe(true)
  })

  it('他冊子に登録済みの施設も省略されない（同じ施設は新しい冊子にも追加される）', async () => {
    // 事前登録: node/1001 が default にある
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([
      { type: 'node', id: 1001, name: 'テスト珈琲店', lat: 34.85, lon: 135.5, tags: { amenity: 'cafe' }, memo: '', rating: 0, addedAt: '2026-01-01T00:00:00.000Z' },
    ]))
    resetMemochoStore()
    await openBookDetail()
    fireEvent.click(screen.getByText('このスクラップブックを複製する'))
    const dialog = screen.getByRole('dialog')
    // ダイアログに登録済み件数（1件: node/1001）を表示（値は span に分かれている）
    expect(within(dialog).getByText(/すでに登録済みの施設が/)).toBeTruthy()
    expect(within(dialog).getByText('1件')).toBeTruthy()

    fireEvent.change(within(dialog).getByRole('textbox', { name: '新しいブックの名前' }), { target: { value: '複製本集' } })
    fireEvent.click(within(dialog).getByRole('button', { name: '複製する' }))

    // 全2件が新しいブックに入っている（node/1001 も）
    expect(await screen.findByText(/「複製本集」に2件を追加しました/)).toBeTruthy()
    const stored = JSON.parse(localStorage.getItem(MEMOCHO_STORAGE_KEY))
    const books = JSON.parse(localStorage.getItem(SCRAPBOOKS_STORAGE_KEY))
    const newBook = books[books.length - 1]
    const newBookItems = stored.filter((i) => i.bookId === newBook.id)
    expect(newBookItems.map((i) => i.id).sort()).toEqual([1001, 2002])
    // 元の default の登録は変更されていない（node/1001 は1つ）
    const defaultItems = stored.filter((i) => i.bookId === 'default')
    expect(defaultItems.filter((i) => i.id === 1001)).toHaveLength(1)
  })

  it('公開データ側に同じ osmid が重複していても新しい冊子には1件のみ', async () => {
    mockFetch({
      books: [makeBook({ memo_count: 3 })],
      memos: [
        makeMemo({ name: 'テスト珈琲店' }),
        makeMemo({ id: 1, osmid: 'node/1001', name: 'テスト珈琲店（重複）' }),
        makeMemo({ id: 2, osmid: 'node/2002', name: 'テスト図書館', tags: { amenity: 'library' }, latitude: 34.86, longitude: 135.51 }),
      ],
    })
    setUrl('/map/')
    render(<PublicMapPage />)
    await screen.findByText('本集')
    fireEvent.click(screen.getByText('本集').closest('button'))
    await screen.findByText('テスト珈琲店')
    fireEvent.click(screen.getByText('このスクラップブックを複製する'))
    const dialog = screen.getByRole('dialog')
    fireEvent.change(within(dialog).getByRole('textbox', { name: '新しいブックの名前' }), { target: { value: '複製本集' } })
    fireEvent.click(within(dialog).getByRole('button', { name: '複製する' }))

    // node/1001 は1件のみ
    expect(await screen.findByText(/「複製本集」に2件を追加しました/)).toBeTruthy()
    const stored = JSON.parse(localStorage.getItem(MEMOCHO_STORAGE_KEY))
    const books = JSON.parse(localStorage.getItem(SCRAPBOOKS_STORAGE_KEY))
    const newBook = books[books.length - 1]
    const newBookItems = stored.filter((i) => i.bookId === newBook.id)
    expect(newBookItems).toHaveLength(2)
    expect(newBookItems.filter((i) => i.id === 1001)).toHaveLength(1)
  })

  it('冊子上限（100冊）では作成されず案内が出る', async () => {
    // 100冊を事前作成（デフォルトを含む）
    const books = [{ id: 'default', name: 'デフォルト', createdAt: null, public: false }]
    for (let i = 1; i < 100; i++) {
      books.push({ id: `sb_${i}`, name: `ブック${i}`, createdAt: '2026-01-01T00:00:00.000Z', public: false })
    }
    localStorage.setItem(SCRAPBOOKS_STORAGE_KEY, JSON.stringify(books))
    resetScrapbooksStore()
    await openBookDetail()
    fireEvent.click(screen.getByText('このスクラップブックを複製する'))
    const dialog = screen.getByRole('dialog')
    fireEvent.change(within(dialog).getByRole('textbox', { name: '新しいブックの名前' }), { target: { value: '複製本集' } })
    fireEvent.click(within(dialog).getByRole('button', { name: '複製する' }))

    // 作成できない案内
    expect(await screen.findByText('ブックの数が上限に達しているため複製できません。')).toBeTruthy()
    // ブック数は変わらない（100冊）
    const stored = JSON.parse(localStorage.getItem(SCRAPBOOKS_STORAGE_KEY))
    expect(stored).toHaveLength(100)
    expect(localStorage.getItem(MEMOCHO_STORAGE_KEY)).toBeNull()
  })

  it('スクラップブックへの保存に失敗した場合は、作成した冊子と追加分が残らない', async () => {
    await openBookDetail()
    // saveMemocho の保存失敗（localStorage 容量超過）を再現
    const spy = vi.spyOn(memocho, 'saveMemocho').mockImplementation(() => {
      throw new Error('quota exceeded')
    })
    try {
      fireEvent.click(screen.getByText('このスクラップブックを複製する'))
      const dialog = screen.getByRole('dialog')
      fireEvent.change(within(dialog).getByRole('textbox', { name: '新しいブックの名前' }), { target: { value: '複製本集' } })
      fireEvent.click(within(dialog).getByRole('button', { name: '複製する' }))

      // 失敗の表示
      expect(await screen.findByText('スクラップブックへの保存に失敗しました。')).toBeTruthy()
      // 作成した冊子は削除されている（デフォルトのみ）
      const books = JSON.parse(localStorage.getItem(SCRAPBOOKS_STORAGE_KEY))
      expect(books).toHaveLength(1)
      // 追加分は永続化されていない（localStorage にスクラップブックデータがない）
      expect(localStorage.getItem(MEMOCHO_STORAGE_KEY)).toBeNull()
    } finally {
      spy.mockRestore()
    }
  })

  it('冊子の作成自体の保存に失敗した場合は複製を進めず、冊子が残らない', async () => {
    await openBookDetail()
    // saveScrapbooks の保存失敗（localStorage 容量超過）を再現
    const spy = vi.spyOn(scrapbooks, 'saveScrapbooks').mockImplementation(() => {
      throw new Error('quota exceeded')
    })
    try {
      fireEvent.click(screen.getByText('このスクラップブックを複製する'))
      const dialog = screen.getByRole('dialog')
      fireEvent.change(within(dialog).getByRole('textbox', { name: '新しいブックの名前' }), { target: { value: '複製本集' } })
      fireEvent.click(within(dialog).getByRole('button', { name: '複製する' }))

      expect(await screen.findByText('スクラップブックへの保存に失敗しました。')).toBeTruthy()
      // 冊子は永続化されていない（デフォルトのみ）
      const books = JSON.parse(localStorage.getItem(SCRAPBOOKS_STORAGE_KEY))
      expect(books).toHaveLength(1)
      expect(localStorage.getItem(MEMOCHO_STORAGE_KEY)).toBeNull()
    } finally {
      spy.mockRestore()
    }
  })

  it('追加が 0 件の場合は冊子が作成されず、その旨が表示される', async () => {
    await openBookDetail()
    // addCopiedBookMemos が何もしない（追加 0 件）を再現
    const spy = vi.spyOn(memocho, 'addCopiedBookMemos').mockImplementation((items) => items)
    try {
      fireEvent.click(screen.getByText('このスクラップブックを複製する'))
      const dialog = screen.getByRole('dialog')
      fireEvent.change(within(dialog).getByRole('textbox', { name: '新しいブックの名前' }), { target: { value: '複製本集' } })
      fireEvent.click(within(dialog).getByRole('button', { name: '複製する' }))

      expect(await screen.findByText('追加できる施設がなかったため、冊子は作成しませんでした。')).toBeTruthy()
      // 作成した冊子は削除されている（デフォルトのみ）
      const books = JSON.parse(localStorage.getItem(SCRAPBOOKS_STORAGE_KEY))
      expect(books).toHaveLength(1)
      expect(localStorage.getItem(MEMOCHO_STORAGE_KEY)).toBeNull()
    } finally {
      spy.mockRestore()
    }
  })

  it('「スクラップブックで開く」で新しい冊子をフィルタに設定し、スクラップブック画面の導線がある', async () => {
    await openBookDetail()
    fireEvent.click(screen.getByText('このスクラップブックを複製する'))
    const dialog = screen.getByRole('dialog')
    fireEvent.change(within(dialog).getByRole('textbox', { name: '新しいブックの名前' }), { target: { value: '複製本集' } })
    fireEvent.click(within(dialog).getByRole('button', { name: '複製する' }))

    expect(await screen.findByText(/「複製本集」に2件を追加しました/)).toBeTruthy()
    // 新しい冊子の ID を取得
    const books = JSON.parse(localStorage.getItem(SCRAPBOOKS_STORAGE_KEY))
    const newBook = books[books.length - 1]
    // 選択ブックが新しい冊子に設定される（スクラップブックビューでこの冊子が表示される）
    expect(localStorage.getItem(MEMOCHO_BOOK_FILTER_KEY)).toBe(newBook.id)
    // 「スクラップブックで開く」導線が存在する
    expect(screen.getByRole('button', { name: 'スクラップブックで開く' })).toBeTruthy()
  })

  it('スクラップブック画面への URL は BASE_URL を使って ?view=memo を返す', () => {
    expect(memoViewUrl()).toBe(`${import.meta.env.BASE_URL}?view=memo`)
  })
})

it('公開冊子の種別チェックは複数選択でカードと地図ピンに即時反映される', async () => {
  mockFetch({
    books: [makeBook({ memo_count: 3 })],
    memos: [
      makeMemo(),
      makeMemo({ id: 2, osmid: 'node/2002', name: '選択用公園', tags: { leisure: 'park' } }),
      makeMemo({ id: 3, osmid: 'node/3003', name: '選択用ホテル', tags: { tourism: 'hotel' } }),
    ],
  })
  setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
  render(<PublicMapPage />)
  await screen.findByText('テスト珈琲店')
  fireEvent.click(screen.getByRole('button', { name: /絞り込み/ }))
  fireEvent.click(screen.getByRole('button', { name: '種別で絞り込む' }))
  // 未設定（全選択）なので、ホテルを外すとカフェ＋公園だけが残る（複数選択の即時反映）
  fireEvent.click(screen.getByRole('checkbox', { name: 'ホテル（1件）' }))
  expect(screen.queryByText('選択用ホテル')).toBeNull()
  expect(screen.getByText('テスト珈琲店')).toBeTruthy()
  expect(screen.getByText('選択用公園')).toBeTruthy()
  const map = await getMap()
  await waitFor(() => expect(map._lastGeoJSON.data.features).toHaveLength(2))
})

// (著作権表示可见) 公開マップ重ね表示のレイアウトCSSのテスト。
// jsdom は stylesheet を適用しないため、publicMapLayout.css のルール存在で検証する。
describe('公開マップレイアウトCSS: 地図の著作権表示を隠さない', () => {
  // vitest はプロジェクトルートの cwd で動く
  const css = readFileSync('src/pages/map/publicMapLayout.css', 'utf-8')

  it('全面表示（モバイル幅）では地図の右下コントロール（著作権表示・現在地）を下部シートより上へ巻き上げる', () => {
    // 下部シートは高さ45%。全面表示のとき maplibre の右下コントロールコンテナの
    //下端をシートの上端（45%）＋余白8px まで押し上げるルールがある
    expect(css).toMatch(
      /\.public-map-pane--full \.maplibregl-ctrl-bottom-right\s*\{\s*bottom:\s*calc\(45%\s*\+\s*8px\);/
    )
  })

  it('PC幅（>= 1024px）では巻き上げを解除し、左パネルに隠れない既定位置へ戻す', () => {
    // PC のパネルは左側にあり右下の著作権表示は隠れないため bottom: 0 に戻す
    const pcBlock = css.slice(css.indexOf('@media (min-width: 1024px)'))
    expect(pcBlock).toMatch(/\.public-map-pane--full \.maplibregl-ctrl-bottom-right\s*\{\s*bottom:\s*0;/)
  })
})
