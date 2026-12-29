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
import { render, screen, waitFor, cleanup, fireEvent, within, act } from '@testing-library/react'
import PublicMapPage from '../PublicMapPage'
import { MEMOCHO_STORAGE_KEY, MEMOCHO_BOOK_FILTER_KEY } from '../../../utils/memocho'
import * as memocho from '../../../utils/memocho'
import { memoViewUrl } from '../../../utils/memoViewUrl'
import { resetMemochoStore } from '../../../hooks/useMemocho'
import { resetRegistrationBookStore } from '../../../hooks/useRegistrationBook'
import { SCRAPBOOKS_STORAGE_KEY } from '../../../utils/scrapbooks'
import * as scrapbooks from '../../../utils/scrapbooks'
import { resetScrapbooksStore } from '../../../hooks/useScrapbooks'
import { clearRaterToken } from '../../../utils/raterToken'

const mockState = vi.hoisted(() => ({ api: null, failMap: false }))
vi.mock('maplibre-gl', async () => {
  const mod = await import('../../../test/maplibreMock')
  mockState.api = mod.createMapLibreMock()
  const MockMap = mockState.api.Map
  return { ...mockState.api, Map: function Map(options) {
    if (mockState.failMap) throw new Error('WebGL2 is required to display this map')
    return new MockMap(options)
  } }
})

vi.mock('../../../utils/mapCapture', () => ({
  captureMapImage: vi.fn(async () => 'data:image/jpeg;base64,QUJD'),
}))

function makeResponse(status, body) {
  return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) }
}

// 専用サーバー API（books.php / memos.php / ratings.php）を模倣する fetch モック。
// books は owner_display_name で、memos は所属冊子（books から所有権を解決）と
// book_key で絞り込む（サーバー側の挙動と同じ）。calls にURLを記録する。
// ratingStore: 評価の保存先（{ [book_key]: [{ ident, stars }] }）。POST
// /api/ratings.php の登録・更新（同一評価者の再評価は上書き）をモック側で
// 再現し、平均と件数・自分の評価を返す（ident は Bearer トークン、無ければ rater_token）。
function mockFetch({ books = [], memos = [], calls, status = 200, memosStatus = 200, errorBody, ratingStore, ratingsStatus = 200 } = {}) {
  const mock = vi.fn(async (url, init) => {
    if (calls) calls.push(String(url))
    if (status !== 200) return makeResponse(status, errorBody ?? { error: 'エラー' })
    const u = new URL(String(url))
    if (u.pathname.endsWith('/api/ratings.php')) {
      if (ratingsStatus !== 200) return makeResponse(ratingsStatus, errorBody ?? { error: 'エラー' })
      const body = JSON.parse(init?.body ?? '{}')
      const store = ratingStore ?? {}
      const entries = (store[body.book_key] = store[body.book_key] ?? [])
      const ident =
        (init?.headers?.Authorization ?? '').replace(/^Bearer /, '') || body.rater_token || null
      const existing = ident != null ? entries.find((e) => e.ident === ident) : null
      if (existing) existing.stars = body.stars
      else entries.push({ ident, stars: body.stars })
      const avg = entries.reduce((s, e) => s + e.stars, 0) / entries.length
      const my = ident != null ? entries.find((e) => e.ident === ident)?.stars ?? null : null
      return makeResponse(200, {
        rating: { book_key: body.book_key, avg, count: entries.length, my_rating: my },
      })
    }
    if (u.pathname.endsWith('/api/books.php')) {
      const user = u.searchParams.get('user')
      const list = user ? books.filter((b) => b.owner_display_name === user) : books
      return makeResponse(200, { books: list })
    }
    if (u.pathname.endsWith('/api/memos.php')) {
      if (memosStatus !== 200) return makeResponse(memosStatus, errorBody ?? { error: 'エラー' })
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

// window.location.replace による遷移（アプリ本体を開く処理）は jsdom では
// 実行せず、引数を記録するスパイでスタブする。restore で元の location を戻す。
// ※ ページが window.location.search を読むため、setUrl の後に search を
//   引き継いでスタブする
function stubLocationReplace(search = '') {
  const original = window.location
  const replace = vi.fn()
  Object.defineProperty(window, 'location', {
    configurable: true,
    writable: true,
    value: { search, href: `https://example.com${search}`, replace },
  })
  return {
    replace,
    restore: () => {
      Object.defineProperty(window, 'location', {
        configurable: true,
        writable: true,
        value: original,
      })
    },
  }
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
  it('冊子詳細から公開マップへ戻れる', () => {
    mockFetch({ books: [makeBook()], memos: [makeMemo()] })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    const referrer = vi.spyOn(document, 'referrer', 'get').mockReturnValue(`${window.location.origin}/map/`)
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {})
    window.history.pushState({}, '', window.location.href)
    try {
      render(<PublicMapPage />)
      const link = screen.getByRole('link', { name: '← 公開マップに戻る' })
      expect(link.getAttribute('href')).toBe('/map/')
      fireEvent.click(link)
      expect(back).toHaveBeenCalledOnce()
    } finally { back.mockRestore(); referrer.mockRestore() }
  })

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
    // (公開マップのクラスタ表示) 重なり基準のクラスタが有効（clusterRadius 44・
    // clusterMaxZoom 13）。クラスタ円＋件数ラベルのレイヤも追加される
    const src = map._sources.get('results')
    expect(src.cluster).toBe(true)
    expect(src.clusterRadius).toBe(44)
    expect(src.clusterMaxZoom).toBe(13)
    expect(map._layers.map((l) => l.id)).toContain('poi-cluster')
    expect(map._layers.map((l) => l.id)).toContain('poi-cluster-count')
    const cafe = map._lastGeoJSON.data.features.find((f) => f.properties.key === 'node/1001')
    expect(cafe.properties.icon).toBe('cafe.png')
    const library = map._lastGeoJSON.data.features.find((f) => f.properties.key === 'node/2002')
    expect(library.properties.icon).toBe('library.png')
  })

  it('初期表示はデータ範囲（bounds）で、大阪（DEFAULT_CENTER）の一瞬の表示はない', async () => {
    mockFetch({ books: [makeBook()], memos: [makeMemo()], calls: [] })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    render(<PublicMapPage />)
    expect(await screen.findByText('テスト珈琲店')).toBeTruthy()
    const map = await getMap()
    // マップ生成時のカメラにデータ範囲の bounds が入り、大阪中心ではない
    // （CollapsibleResultsMap 経由で fitInitialResults を渡している）
    expect(map._options.bounds).toBeTruthy()
    expect(map._options.center).toBeUndefined()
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

    expect(await screen.findByText(book)).toBeTruthy()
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
    // 初期表示は非選択（スクロール自動選択廃止）なので、まず行をタップして選択する
    fireEvent.click(name.closest('.pm-row-head'))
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
    map.fire('click', 'poi-icon', { features: [{ layer: { id: 'poi-icon' }, properties: { key: 'node/2002' } }] })
    await waitFor(() => {
      expect(document.getElementById('map-card-node/2002').className).toContain('facility-card--selected')
    })
  })

  it('メモ・評価が読み取り専用で表示される（冊子名は行に出さない）', async () => {
    mockFetch({
      books: [makeBook()],
      memos: [makeMemo({ memo: '窓際がおすすめ', rating: 5, book_name: 'お好み' })],
    })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    render(<PublicMapPage />)

    await screen.findByText('テスト珈琲店')
    // 初期表示は非選択（スクロール自動選択廃止）。詳細の全文を見るため行をタップして選択する。
    fireEvent.click(screen.getByText('テスト珈琲店').closest('.pm-row-head'))
    expect(screen.getByText('窓際がおすすめ')).toBeTruthy()
    // (book-name-header) 冊子名は施設行に表示しない（ヘッダーに集約・ユーザー指摘 2026-12-21）
    expect(screen.queryByText('お好み')).toBeNull()
    expect(screen.queryByText('ブック')).toBeNull()
    expect(screen.getByText('★★★★★')).toBeTruthy()
  })

  it('冊子の説明文は地図上の手紙アイコンボタンから開くモーダルで表示される', async () => {
    mockFetch({
      books: [makeBook({ description: '町のカフェを巡る冊子です' })],
      memos: [makeMemo()],
    })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    render(<PublicMapPage />)

    await screen.findByText('テスト珈琲店')
    // 常時表示は廃止: 初期表示では説明文を直接出さない
    expect(screen.queryByText('説明文')).toBeNull()
    expect(screen.queryByText('町のカフェを巡る冊子です')).toBeNull()
    // 地図上に手紙アイコンボタンがある
    fireEvent.click(screen.getByRole('button', { name: '冊子の説明文を表示' }))
    expect(screen.getByText('説明文')).toBeTruthy()
    expect(screen.getByText('町のカフェを巡る冊子です')).toBeTruthy()
    const dialog = screen.getByRole('dialog', { name: '冊子の説明文' })
    expect(dialog).toBeTruthy()
    // 手紙デザイン: 以前リスト先頭のブロックと同じ notebook-paper＋scrapbook-tape＋「説明文」見出し
    expect(dialog.querySelector('.scrapbook-tape .notebook-paper')).toBeTruthy()
    expect(dialog.querySelector('.notebook-paper .desc-letter-heading')?.textContent).toBe('説明文')
  })

  it('説明文モーダルは閉じるボタンと Escape と背景クリックで閉じる', async () => {
    mockFetch({
      books: [makeBook({ description: '町のカフェを巡る冊子です' })],
      memos: [makeMemo()],
    })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    render(<PublicMapPage />)
    await screen.findByText('テスト珈琲店')

    // ✕ ボタンで閉じる
    fireEvent.click(screen.getByRole('button', { name: '冊子の説明文を表示' }))
    fireEvent.click(screen.getByRole('button', { name: '閉じる' }))
    expect(screen.queryByRole('dialog', { name: '冊子の説明文' })).toBeNull()

    // Escape で閉じる
    fireEvent.click(screen.getByRole('button', { name: '冊子の説明文を表示' }))
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: '冊子の説明文' })).toBeNull()

    // 背景クリックで閉じる
    fireEvent.click(screen.getByRole('button', { name: '冊子の説明文を表示' }))
    fireEvent.click(screen.getByRole('dialog', { name: '冊子の説明文' }))
    expect(screen.queryByRole('dialog', { name: '冊子の説明文' })).toBeNull()
  })

  it('説明文が無い冊子は手紙アイコンボタンもモーダルも出さない', async () => {
    mockFetch({ books: [makeBook({ description: '' })], memos: [makeMemo()] })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    render(<PublicMapPage />)

    await screen.findByText('テスト珈琲店')
    expect(screen.queryByText('説明文')).toBeNull()
    expect(screen.queryByRole('button', { name: '冊子の説明文を表示' })).toBeNull()
  })

  it('book_key 指定で公開施設がない冊子は空の案内を出す', async () => {
    mockFetch({ books: [makeBook()], memos: [] })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    render(<PublicMapPage />)

    expect(await screen.findByText('この冊子にはまだ公開されている施設がありません')).toBeTruthy()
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
    // 冊子名と所有者はヘッダー（h1）に出る。ヘッダー下の見出し行は無い
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain(BOOK)
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull()
    // 「{userid}さんの公開スクラップブック」は小さく添える。「○○さんの冊子一覧」
    // リンクは廃止済み（ハンバーガーメニューの「公開スクラップブック一覧」が担う）
    expect(screen.getByText('u1さんの公開スクラップブック')).toBeTruthy()
    expect(screen.queryByText('u1さんの冊子一覧')).toBeNull()
    expect(screen.queryByRole('link', { name: /冊子一覧/ })).toBeNull()
    // document.title も短く（「{冊子名}（{userid}）」）
    await waitFor(() => expect(document.title).toBe(`${BOOK}（u1）`))
  })

  it('userid のみ（冊子一覧）: {userid}さんの公開スクラップブック', async () => {
    mockFetch({ books: [makeBook()] })
    setUrl('/map/?userid=u1')
    render(<PublicMapPage />)
    await screen.findByText('本集')
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('u1さんの公開スクラップブック')
  })

  it('ユーザーの一覧から冊子を開くと冊子名を表示し、戻ると一覧の見出しに戻る', async () => {
    mockFetch({ books: [makeBook()], memos: [makeMemo()] })
    setUrl('/map/?userid=u1')
    render(<PublicMapPage />)
    fireEvent.click((await screen.findByText('本集')).closest('button'))
    await screen.findByText('テスト珈琲店')
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('本集')
    expect(document.title).toBe('本集')
    fireEvent.click(screen.getByRole('button', { name: /一覧に戻る/ }))
    await waitFor(() => expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('u1さんの公開スクラップブック'))
  })

  it('探索モードで冊子が選択されている: 所有者表示のタイトル', async () => {
    mockFetch({ books: [makeBook()], memos: [makeMemo()] })
    setUrl('/map/')
    render(<PublicMapPage />)
    await screen.findByText('本集')
    fireEvent.click(screen.getByText('本集').closest('button'))
    await screen.findByText('テスト珈琲店')
    // 所有者は「（所有者: u1）」。「{userid}さんの公開スクラップブック」にはならない
    // （ヘッダーの h1 は「まちの公開スクラップブック」なのでページタイトルは h2）
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(`本集（所有者: u1）`)
    expect(screen.getByRole('heading', { level: 2 }).textContent).not.toContain('さんの公開スクラップブック')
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
    expect(screen.getByRole('heading', { level: 2 }).textContent).not.toContain('さんの公開スクラップブック')
  })

  it('探索モードの先頭（冊子未選択）: まちのスクラップブック', async () => {
    mockFetch({ books: [makeBook()], memos: [makeMemo()] })
    setUrl('/map/')
    render(<PublicMapPage />)
    await screen.findByText('本集')
    // h1 はヘッダーの「まちの公開スクラップブック」。ページタイトルはヘッダー下の h2
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('まちの公開スクラップブック')
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('まちの公開スクラップブック')
  })
})

describe('共通ヘッダーとハンバーガーメニュー', () => {
  it('ヘッダーはアプリ共通の形: h1（直接詳細では冊子名）がアプリ本体へのリンク、☰メニューつき', async () => {
    mockFetch({ books: [makeBook()], memos: [makeMemo()] })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    render(<PublicMapPage />)
    const appLink = screen.getByRole('link', { name: 'まちのスクラップブック本体を開く' })
    expect(appLink.getAttribute('href')).toBe('/')
    // 直接詳細ではヘッダーに冊子名と所有者を出す。「まちの公開スクラップブック」は出ない
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 }).textContent).toContain(BOOK))
    expect(screen.getByRole('heading', { level: 1 }).textContent).not.toContain('まちの公開スクラップブック')
    const menuButton = screen.getByRole('button', { name: 'メニュー' })
    expect(menuButton.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(menuButton)
    expect(menuButton.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByRole('menu', { name: 'メニュー' })).toBeTruthy()
  })

  it('直接詳細: メニューに「○○さんの公開スクラップブック一覧」とコピー項目が出る', async () => {
    mockFetch({ books: [makeBook()], memos: [makeMemo()] })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    render(<PublicMapPage />)
    await screen.findByText('テスト珈琲店')
    fireEvent.click(screen.getByRole('button', { name: 'メニュー' }))
    const listLink = screen.getByRole('menuitem', { name: 'u1さんの公開スクラップブック一覧' })
    expect(listLink.getAttribute('href')).toBe('/scrapbooks/?userid=u1')
    // 一覧・アプリ本体・マニュアル・プライバシーの各項目が描画されていること
    //（リンククリックは jsdom では遷移しないが、メニューはクリックで閉じるため
    // 存在確認のみとし、コピー動作は別のテストで検証する）
    expect(screen.getByRole('menuitem', { name: /自分のスクラップブックへコピーする/ })).toBeTruthy()
    const openApp = screen.getByRole('menuitem', { name: /まちのスクラップブックを開く/ })
    expect(openApp.getAttribute('href')).toBe('/')
    expect(screen.getByRole('menuitem', { name: /使い方マニュアル/ }).getAttribute('href')).toBe('/manual/')
    expect(screen.getByRole('menuitem', { name: /プライバシーポリシー/ }).getAttribute('href')).toBe('/privacy/')
  })

  it('メニューのコピー項目: 自分以外のマップはコピーしてアプリ本体を開く（ダイアログは出ない）', async () => {
    // 実機指示 2026-12-12: 他人のマップのコピーはダイアログを経由せず、
    // コピー後すぐにまちのスクラップブック（アプリ本体）を開く
    mockFetch({ books: [makeBook()], memos: [makeMemo()] })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    const loc = stubLocationReplace(window.location.search)
    resetScrapbooksStore()
    try {
      render(<PublicMapPage />)
      await screen.findByText('テスト珈琲店')
      fireEvent.click(screen.getByRole('button', { name: 'メニュー' }))
      fireEvent.click(screen.getByRole('menuitem', { name: /自分のスクラップブックへコピーする/ }))
      // 複製ダイアログは表示されない
      expect(screen.queryByRole('dialog')).toBeNull()
      // 新しい冊子（既定名「本集のコピー」）に1件がコピーされている
      const books = JSON.parse(localStorage.getItem(SCRAPBOOKS_STORAGE_KEY))
      const newBook = books.find((b) => b.name === '本集のコピー')
      expect(newBook).toBeTruthy()
      const items = JSON.parse(localStorage.getItem(MEMOCHO_STORAGE_KEY))
      expect(items).toHaveLength(1)
      // まちのスクラップブック（アプリ本体・?view=memo）を開く
      expect(loc.replace).toHaveBeenCalledWith(memoViewUrl())
      // メニューは閉じている
      expect(screen.getByRole('button', { name: 'メニュー' }).getAttribute('aria-expanded')).toBe('false')
      expect(screen.queryByRole('menu')).toBeNull()
    } finally {
      loc.restore()
      resetScrapbooksStore()
    }
  })

  it('メニューのコピー項目: 自分のマップはエラー表示でコピーしない（項目は常に表示）', async () => {
    // この端末で最後に同期した userid を u1 にすると、対象冊子が自分の冊子になる
    localStorage.setItem('machi-cmm-last-userid-v1', JSON.stringify('u1'))
    mockFetch({ books: [makeBook()], memos: [makeMemo()] })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    const loc = stubLocationReplace(window.location.search)
    resetScrapbooksStore()
    try {
      render(<PublicMapPage />)
      await screen.findByText('テスト珈琲店')
      fireEvent.click(screen.getByRole('button', { name: 'メニュー' }))
      // 自分のマップでも項目は常に表示される（実機指示 2026-12-12）
      const copyItem = screen.getByRole('menuitem', { name: /自分のスクラップブックへコピーする/ })
      expect(copyItem).toBeTruthy()
      fireEvent.click(copyItem)
      // エラーを表示し、コピーも遷移もしない
      expect(await screen.findByText('自分のマップのためコピーできません。')).toBeTruthy()
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(loc.replace).not.toHaveBeenCalled()
      expect(localStorage.getItem(MEMOCHO_STORAGE_KEY)).toBeNull()
      const storedBooks = localStorage.getItem(SCRAPBOOKS_STORAGE_KEY)
      if (storedBooks) {
        expect(JSON.parse(storedBooks).some((b) => String(b.name).includes('コピー'))).toBe(false)
      }
    } finally {
      loc.restore()
      resetScrapbooksStore()
    }
  })

  it('userid のみ（冊子一覧）: 所有者不明なのでコピー項目は出ず、一覧リンクのみ', async () => {
    mockFetch({ books: [makeBook()] })
    setUrl('/map/?userid=u1')
    render(<PublicMapPage />)
    await screen.findByText('本集')
    fireEvent.click(screen.getByRole('button', { name: 'メニュー' }))
    expect(screen.getByRole('menuitem', { name: 'u1さんの公開スクラップブック一覧' })).toBeTruthy()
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
    // 全項目が改行しない（「○○さんの公開スクラップブック一覧」が折り返さない）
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
    expect(screen.queryByRole('menuitem', { name: /公開スクラップブック一覧/ })).toBeNull()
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
  it.each([200, 503])('冊子の0件と取得失敗を区別し、一覧に戻れる（HTTP %s）', async (memosStatus) => {
    mockFetch({ books: [makeBook({ memo_count: 0 })], memosStatus })
    setUrl('/map/')
    render(<PublicMapPage />)
    fireEvent.click((await screen.findByText(BOOK)).closest('button'))

    const emptyMessage = 'この冊子にはまだ公開されている施設がありません'
    if (memosStatus === 200) {
      expect(await screen.findByText(emptyMessage)).toBeTruthy()
    } else {
      expect((await screen.findByRole('alert')).textContent).toContain('読み込めませんでした')
      expect(screen.queryByText(emptyMessage)).toBeNull()
    }
    expect(screen.queryByRole('button', { name: '条件をリセット' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '← 一覧に戻る' }))
    expect(await screen.findByText(BOOK)).toBeTruthy()
  })

  it('点灯しないナビ（PublicDiscoveryNav）を出さない（design-p1: books タブ廃止の残骸）', async () => {
    // /map/ はどのナビタブにも対応しないため、現在は現在地をヘッダータイトルで示す。
    // 旧く current="memo"/"books" の残骸ナビが点灯しない状態で出ないことを固定する
    mockFetch({ books: [makeBook()], memos: [makeMemo()] })
    setUrl('/map/')
    render(<PublicMapPage />)
    await screen.findByText(BOOK)
    expect(screen.queryByLabelText('スクラップブックと公開ページ')).toBeNull()
  })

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
    expect(screen.getByText('公開中の全2冊子（収録施設 合計5件）')).toBeTruthy()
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

    fireEvent.change(screen.getByRole('textbox', { name: '冊子名・説明文・所有者で絞り込む' }), {
      target: { value: 'カフェ' },
    })
    expect(screen.queryByText('公園集')).toBeNull()
    expect(screen.getByText('カフェ集')).toBeTruthy()
    expect(screen.getByText('公開中の全2冊子のうち、該当する冊子 1冊（収録施設 合計2件）')).toBeTruthy()

    // 0件になるキーワード → 案内文と「条件をリセット」
    fireEvent.change(screen.getByRole('textbox', { name: '冊子名・説明文・所有者で絞り込む' }), {
      target: { value: 'ないない' },
    })
    expect(await screen.findByText('該当する冊子はありません。')).toBeTruthy()
    expect(screen.getByText('施設名やメモは冊子を開いてから検索できます。')).toBeTruthy()
    // フィルタバーのリセットボタンと0件案内のリセットボタンが出る（design-p1）。
    // どちらも同じリセット処理なのでどちらでもよい
    fireEvent.click(screen.getAllByRole('button', { name: '条件をリセット' })[0])
    expect(await screen.findByText('カフェ集')).toBeTruthy()
    expect(screen.getByText('公開中の全2冊子（収録施設 合計5件）')).toBeTruthy()
  })

  it('冊子のURLを作り、再読み込みとブラウザの戻る・進むに対応する', async () => {
    mockFetch({ books: [makeBook()], memos: [makeMemo()] })
    setUrl('/scrapbooks/')
    const page = render(<PublicMapPage />)
    const card = await screen.findByText(BOOK)
    fireEvent.change(screen.getByRole('textbox', { name: '冊子名・説明文・所有者で絞り込む' }), {
      target: { value: BOOK },
    })
    screen.getByRole('main').scrollTop = 75
    fireEvent.click(card.closest('button'))

    expect(window.location.pathname).toBe('/map/')
    expect(window.location.search).toBe(`?userid=u1&book_key=${BOOK_KEY}`)
    expect(await screen.findByText('テスト珈琲店')).toBeTruthy()
    page.unmount()
    render(<PublicMapPage />)
    expect(await screen.findByText('テスト珈琲店')).toBeTruthy()

    window.history.back()
    const filter = await screen.findByRole('textbox', { name: '冊子名・説明文・所有者で絞り込む' })
    expect(filter.value).toBe(BOOK)
    expect(screen.getByRole('main').scrollTop).toBe(75)
    expect(window.location.pathname).toBe('/scrapbooks/')
    expect(window.location.search).toBe('')
    window.history.forward()
    expect(await screen.findByText('テスト珈琲店')).toBeTruthy()
    expect(window.location.pathname).toBe('/map/')
    expect(window.location.search).toBe(`?userid=u1&book_key=${BOOK_KEY}`)
  })

  it.each([false, true])('WebGL2なしでも施設と絞り込みを表示する（共有URL=%s）', async (direct) => {
    mockState.failMap = true
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      mockFetch({ books: [makeBook()], memos: [makeMemo()] })
      setUrl(direct ? `/map/?userid=u1&book_key=${BOOK_KEY}` : '/map/')
      render(<PublicMapPage />)
      if (!direct) fireEvent.click((await screen.findByText(BOOK)).closest('button'))
      expect(await screen.findByText('この環境では地図を表示できません。')).toBeTruthy()
      expect(screen.getByText('テスト珈琲店')).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: '絞り込み' }))
      expect(screen.getByRole('textbox', { name: '名前・メモで絞り込む' })).toBeTruthy()
      if (!direct) {
        fireEvent.click(screen.getByRole('button', { name: '← 一覧に戻る' }))
        expect(await screen.findByText(BOOK)).toBeTruthy()
      }
    } finally {
      mockState.failMap = false
      consoleError.mockRestore()
    }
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

  it('探索で冊子を選ぶと説明文も手紙アイコンボタンから開ける', async () => {
    mockFetch({
      books: [makeBook({ description: '町のカフェを巡る冊子です' })],
      memos: [makeMemo()],
    })
    setUrl('/map/')
    render(<PublicMapPage />)
    await screen.findByText('本集')
    fireEvent.click(screen.getByText('本集').closest('button'))

    expect(await screen.findByText('テスト珈琲店')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '冊子の説明文を表示' }))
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

  it('手動追加施設（local/<uuid>）は通常施設と同じようにピンとカードに表示される', async () => {
    mockFetch({
      books: [makeBook()],
      memos: [
        makeMemo(),
        makeMemo({
          id: 7,
          osmid: 'local/8d3f2d54-0000-4000-8000-000000000001',
          name: '手動カフェ',
          memo: '手動追加した施設',
          tags: { amenity: 'cafe', name: '手動カフェ' },
          latitude: 34.87,
          longitude: 135.52,
        }),
      ],
    })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    render(<PublicMapPage />)

    // カードに出る（手動追加のメモ本文もそのまま）
    expect(await screen.findByText('テスト珈琲店')).toBeTruthy()
    expect(screen.getByText('手動カフェ')).toBeTruthy()
    // 地図ピンも出る（座標のある2件・key は local/<uuid>）
    const map = await getMap()
    await waitFor(() => {
      expect(map._lastGeoJSON.data.features).toHaveLength(2)
    })
    const keys = map._lastGeoJSON.data.features.map((f) => f.properties.key)
    expect(keys).toContain('local/8d3f2d54-0000-4000-8000-000000000001')
    // OpenStreetMap ID へのリンクは出さない（利用者向け文言に「OSM」も含めない）
    const main = screen.getByRole('main')
    expect(main.textContent).not.toContain('OSM')
    expect(main.querySelector('a[href*="openstreetmap.org"]')).toBeNull()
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

  it('再取得ボタンは赤ではなく中立色（design-p2: 赤は破壊とエラーのみ）', async () => {
    mockFetch({ status: 404, errorBody: { error: 'ユーザーが見つかりません' } })
    setUrl('/map/?userid=u1')
    render(<PublicMapPage />)

    await screen.findByRole('alert')
    const btn = screen.getByRole('button', { name: '再取得する' })
    expect(btn.className).not.toContain('bg-red')
    expect(btn.className).toContain('bg-white')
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
  // スクラップブック登録の削除は端末のスクラップブック（モジュールストア＋localStorage）を
  // 変更するため、テスト間で隔離する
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

  it('他人の冊子でも複製ボタンが出ない', async () => {
    mockFetch({ books: [makeBook()], memos: [makeMemo()] })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    render(<PublicMapPage />)
    await screen.findByText('テスト珈琲店')
    expect(screen.queryByRole('button', { name: 'このスクラップブックを複製する' })).toBeNull()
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

    // design-p1: 全クリアは文字ボタン「条件をリセット」（フィルタバーと0件案内の2箇所）
    fireEvent.click(screen.getAllByRole('button', { name: '条件をリセット' })[0])
    expect(await screen.findByText('テスト珈琲店')).toBeTruthy()
    expect(screen.getByText('1件')).toBeTruthy()
  })

  it('カードに「スクラップブックに追加」「スクラップブックから削除」ボタンは無い（公開マップに追加・削除は置かない）', async () => {
    mockFetch({ books: [makeBook()], memos: [makeMemo()] })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    render(<PublicMapPage />)
    await screen.findByText('テスト珈琲店')
    // 実機指示 2026-12-12: 「＋ スクラップブックに追加」「✕ スクラップブックから削除」
    // どちらもカードには置かない
    expect(screen.queryByRole('button', { name: /スクラップブックに追加/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /スクラップブックから削除/ })).toBeNull()
  })

  it('登録済みの施設でもカードに追加・削除ボタンは出ず、登録状態は変わらない', async () => {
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
    await screen.findByText('テスト珈琲店')

    // 実機指示 2026-12-12: 登録済みでも「スクラップブックから削除」は出さない
    expect(screen.queryByRole('button', { name: /スクラップブックから削除/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /スクラップブックに追加/ })).toBeNull()
    // 登録は変更されない（ごみ箱へ移動もしない）
    const stored = JSON.parse(localStorage.getItem(MEMOCHO_STORAGE_KEY))
    const item = stored.find((i) => i.type === 'node' && i.id === 1001)
    expect(item).toBeTruthy()
    expect(item.deletedAt).toBeFalsy()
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

describe('公開マップ: コンパクト行＋タップ選択（ピースB）', () => {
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

  it('初期表示はどの行も非選択で、全行がコンパクト行（評価・メモ要約）を表示する', async () => {
    // スクロールによる自動選択は廃止（2026-12-20 決定）。選択はタップのみ。
    renderTwoFacilities()
    await screen.findByText('テスト珈琲店')

    const row1 = document.getElementById('map-card-node/1001')
    const row2 = document.getElementById('map-card-node/2002')
    // 初期表示では選択行なし（ハイライトも詳細展開もない）
    expect(row1.className).not.toContain('facility-card--selected')
    expect(row2.className).not.toContain('facility-card--selected')
    expect(document.querySelectorAll('.pm-row-details--open')).toHaveLength(0)
    // 「施設情報」ボタンは選択行だけ → 非選択の初期表示では1つも出ない
    expect(screen.queryAllByRole('button', { name: /施設情報/ })).toHaveLength(0)

    // コンパクト部分: 評価がある行の見出しに星が出る（一行目は評価0なので星なし）
    const head2 = row2.querySelector('.pm-row-head')
    expect(within(head2).getByText('★★★★☆')).toBeTruthy()
    const head1 = row1.querySelector('.pm-row-head')
    expect(head1.querySelector('span[aria-label^="評価"]')).toBeNull()
    // (design-fix-type-badge-info) 種別バッジ（カード右上の琥珀色の絶対配置）は
    // 廃止。カード表面に琥珀バッジは出ず、選択行は展開内の施設情報に
    // 種別行（ラベル「種別」＋値）として出す。
    expect(row1.querySelector('span.bg-amber-100')).toBeNull()
    expect(row2.querySelector('span.bg-amber-100')).toBeNull()
    // (facility-info-unify) 種別行は「施設情報」開閉内（FacilityInfoRows）に
    // あり、開くまで DOM に存在しない。初期表示では種別行は出ない。
    for (const row of [row1, row2]) {
      expect(within(row).queryByText('種別')).toBeNull()
    }

    // メモ要約は非選択行のみ（選択行は詳細に全文が出るため要約は出ない）。
    // 詳細部分にも同じメモ文があるため、要約 p（見出しの直後）に絞って取る。
    expect(within(row1).getByText('一行目のメモ', { selector: '.pm-row-head + p' })).toBeTruthy()
    expect(within(row2).getByText('二行目のメモ', { selector: '.pm-row-head + p' })).toBeTruthy()
  })

  it('施設名見出しに選択枠（フォーカスリング）は無く、行全体の選択表示は維持される（public-map-row-icon-frame）', async () => {
    renderTwoFacilities()
    await screen.findByText('テスト珈琲店')

    const row1 = document.getElementById('map-card-node/1001')
    const head1 = row1.querySelector('.pm-row-head')
    // 見出し自身にフォーカスリング用のクラスを付けない（タップで施設名に枠が出ない）
    expect(head1.className).not.toContain('focus:ring')
    expect(head1.className).not.toContain('ring-primary')
    expect(head1.className).not.toContain('focus:outline-none')
    // 行全体の選択表示（facility-card--selected）は従来どおり選択で付く
    fireEvent.click(head1)
    expect(row1.className).toContain('facility-card--selected')
  })

  it('公開マップ行の施設アイコンは 16px（h-4 w-4・施設名の文字サイズ）で表示する（facility-card-icon-smaller）', async () => {
    renderTwoFacilities()
    await screen.findByText('テスト珈琲店')

    const head1 = document.getElementById('map-card-node/1001').querySelector('.pm-row-head')
    const iconImg = head1.querySelector('img')
    expect(iconImg.className).toContain('h-4')
    expect(iconImg.className).toContain('w-4')
    expect(iconImg.className).not.toContain('h-5')
    expect(iconImg.className).not.toContain('w-5')
    expect(iconImg.className).not.toContain('h-6')
    expect(iconImg.className).not.toContain('w-6')
    // 余白トリミングの scale は他画面と同じ共有クラスのまま
    expect(iconImg.className).toContain('scale-[1.0667]')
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

  it('施設行の左ドラッグで一覧をスクロールし、離した時のクリックだけを抑止する', async () => {
    renderTwoFacilities()
    await screen.findByText('テスト珈琲店')
    const panel = document.querySelector('.public-map-list-panel')
    const head = document.querySelector('#pm-facilities li:nth-child(2) .pm-row-head')
    head.setPointerCapture = vi.fn()
    const pointer = (type, clientY) => fireEvent(head, Object.assign(
      new MouseEvent(type, { bubbles: true, clientY }), { pointerId: 1, pointerType: 'mouse' }
    ))
    pointer('pointerdown', 150)
    pointer('pointermove', 147)
    expect(panel.scrollTop).toBe(0)
    pointer('pointermove', 60)
    pointer('pointerup', 60)
    fireEvent.click(head, { detail: 1 })
    expect(panel.scrollTop).toBe(90)
    expect(head.getAttribute('aria-pressed')).toBe('false')

    pointer('pointerdown', 60)
    pointer('pointerup', 60)
    fireEvent.click(head, { detail: 1 })
    expect(head.getAttribute('aria-pressed')).toBe('true')
  })

  it.each([true, false])('見出しドラッグでPCは位置、モバイルは高さを変える（PC=%s）', async (desktop) => {
    renderTwoFacilities()
    await screen.findByText('テスト珈琲店')
    const grip = screen.getByRole('group', { name: /施設リストの移動/ })
    const panel = document.querySelector('.pm-window')
    grip.setPointerCapture = vi.fn()
    vi.stubGlobal('matchMedia', () => ({ matches: desktop }))
    try {
      const pointer = (type, clientX, clientY) => fireEvent(grip, Object.assign(
        new MouseEvent(type, { bubbles: true, clientX, clientY }), { pointerId: 1, isPrimary: true }
      ))
      pointer('pointerdown', 20, 150)
      pointer('pointermove', 110, 60)
      pointer('pointerup', 110, 60)
      pointer('pointermove', 140, 40)
      expect(panel.style.getPropertyValue('--panel-x')).toBe(desktop ? '90px' : '')
      expect(panel.style.getPropertyValue('--panel-y')).toBe(desktop ? '-90px' : '')
      expect(panel.style.getPropertyValue('--sheet-height')).toBe(desktop ? '' : '90px')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('(drag-handle-cmm-height) ハンドルは上部の薄い帯（gripのみ）、タイトルと件数は下の行', async () => {
    renderTwoFacilities()
    await screen.findByText('テスト珈琲店')
    const grip = screen.getByRole('group', { name: /施設リストの移動/ })
    // 可见ラベルはハンドル帯から離れ、タイトル行（.pm-toolbar-row）側にある
    expect(grip.textContent).toBe('')
    const title = document.querySelector('.pm-toolbar-title')
    expect(title).toBeTruthy()
    expect(title.textContent).toContain('施設リスト')
    expect(title.textContent).toContain('2')
    // タイトル行はボタン2つ（位置戻す・折りたたみ）を内包する
    expect(title.parentElement.className).toContain('pm-toolbar-row')
    expect(title.parentElement.querySelectorAll('button')).toHaveLength(2)
  })

  it('施設リストを折りたたんで戻しても選択が残る', async () => {
    renderTwoFacilities()
    await screen.findByText('テスト珈琲店')
    const row = document.getElementById('map-card-node/2002')
    fireEvent.click(row.querySelector('.pm-row-head'))
    // (design-p1) 開閉記号はシェブロン1系統（▸/▾）。展開中は▾
    const collapseBtn = screen.getByRole('button', { name: '施設リストを折りたたむ' })
    expect(collapseBtn.textContent).toContain('▾')
    fireEvent.click(collapseBtn)
    expect(document.querySelector('.pm-window').dataset.collapsed).toBe('true')
    // 折りたたみ後はボタンが「施設リストを開く」に変わり、記号は▸になる
    const expandBtn = screen.getByRole('button', { name: '施設リストを開く' })
    expect(expandBtn.textContent).toContain('▸')
    fireEvent.click(screen.getByRole('button', { name: '施設リストの位置を戻す' }))
    expect(document.querySelector('.pm-window').dataset.collapsed).toBe('false')
    expect(row.className).toContain('facility-card--selected')
  })

  it('スクロールしても選択と地図位置は変わらない（スクロール自動選択なし）', async () => {
    renderTwoFacilities()
    await screen.findByText('テスト図書館')
    const panel = document.querySelector('.public-map-list-panel')
    panel.getBoundingClientRect = () => ({ top: 0, bottom: 300 })
    const first = document.getElementById('map-card-node/1001')
    const second = document.getElementById('map-card-node/2002')
    first.getBoundingClientRect = () => ({ top: 0, bottom: 80 })
    second.getBoundingClientRect = () => ({ top: 90, bottom: 180 })
    fireEvent.click(second.querySelector('.pm-row-head'))
    const map = await getMap()
    const before = map._calls.length
    // ホイール・スクロールはもう選択が変わらない（廃止済み）
    fireEvent.wheel(first, { deltaY: -60 })
    fireEvent.scroll(panel)
    fireEvent.scroll(panel)
    expect(second.className).toContain('facility-card--selected')
    expect(first.className).not.toContain('facility-card--selected')
    expect(map._calls.slice(before).some(c => c.name === 'easeTo')).toBe(false)

    // 選択を解除した状態でも、スクロールで最上行が自動選択されない
    fireEvent.click(second.querySelector('.pm-row-head'))
    expect(second.className).not.toContain('facility-card--selected')
    fireEvent.scroll(panel)
    expect(first.className).not.toContain('facility-card--selected')
    expect(second.className).not.toContain('facility-card--selected')
  })

  it.each([[34.86, 135.51], [35.5, 136.5]])('一覧から施設を開くとズームを維持してパンする（%s, %s）', async (latitude, longitude) => {
    mockFetch({
      books: [makeBook()],
      memos: [
        makeMemo(),
        makeMemo({ id: 2, osmid: 'node/2002', name: '選択する施設', latitude, longitude }),
      ],
    })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    render(<PublicMapPage />)
    const head = (await screen.findByText('選択する施設')).closest('.pm-row-head')
    const map = await getMap()
    await waitFor(() => expect(map._lastGeoJSON.data.features).toHaveLength(2))
    const cameraCalls = () => map._calls.filter(({ name }) => ['jumpTo', 'easeTo', 'fitBounds', 'flyTo', 'panTo'].includes(name))
    const before = cameraCalls().length

    await act(async () => { fireEvent.click(head) })
    expect(head.getAttribute('aria-pressed')).toBe('true')
    expect(map._layers.find(({ id }) => id === 'poi-selected-background')?.filter).toEqual(['==', ['get', 'key'], 'node/2002'])
    await act(async () => { fireEvent.click(head) })
    expect(head.getAttribute('aria-pressed')).toBe('false')
    expect(cameraCalls().slice(before)).toEqual([{ name: 'panTo', args: [[longitude, latitude], { duration: 400 }] }])
  })

  it.each([
    [40, 65, 0],
    [40, 115, 15],
    [40, 180, 12],
    [10, 180, 0],
  ])('カード開閉で必要な距離だけスクロールする（上端=%s 下端=%s）', async (top, bottom, delta) => {
    renderTwoFacilities()
    await screen.findByText('テスト図書館')
    const panel = document.querySelector('.public-map-list-panel')
    panel.getBoundingClientRect = () => ({ top: 0, bottom: 100 })
    const row = document.getElementById('map-card-node/2002')
    row.getBoundingClientRect = () => ({ top, bottom })
    const head = row.querySelector('.pm-row-head')
    fireEvent.click(head)
    expect(panel.scrollTop).toBe(delta)
    expect(head.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(head)
    expect(panel.scrollTop).toBe(delta)
    expect(head.getAttribute('aria-pressed')).toBe('false')
  })

  it('上のカードが閉じて高さが減っても、押した見出しは画面上の同じ位置に留まる', async () => {
    renderTwoFacilities()
    await screen.findByText('テスト図書館')
    const panel = document.querySelector('.public-map-list-panel')
    panel.getBoundingClientRect = () => ({ top: 0, bottom: 300 })
    panel.scrollTop = 127
    const row = document.getElementById('map-card-node/2002')
    const head = row.querySelector('.pm-row-head')
    row.getBoundingClientRect = () => {
      const expanded = head.getAttribute('aria-pressed') === 'true'
      const top = (expanded ? 167 : 232) - panel.scrollTop
      return { top, bottom: top + (expanded ? 100 : 45) }
    }

    fireEvent.click(head)
    expect(panel.scrollTop).toBe(62)
    expect(row.getBoundingClientRect().top).toBe(105)
  })

  it('ピンで見えている行は動かさず、一覧外の行だけ表示する', async () => {
    renderTwoFacilities()
    await screen.findByText('テスト図書館')
    const map = await getMap()
    await waitFor(() => expect(map._lastGeoJSON.data.features).toHaveLength(2))
    const panel = document.querySelector('.public-map-list-panel')
    panel.getBoundingClientRect = () => ({ top: 0, bottom: 100 })
    const row1 = document.getElementById('map-card-node/1001')
    row1.getBoundingClientRect = () => ({ top: 0, bottom: 40 })
    const row2 = document.getElementById('map-card-node/2002')
    const head = row2.querySelector('.pm-row-head')
    head.getBoundingClientRect = () => ({ top: 40, bottom: 65 })
    row2.getBoundingClientRect = () => ({ top: 40, bottom: 130 })
    const clickPin = () => map.fire('click', 'poi-icon', { features: [{ layer: { id: 'poi-icon' }, properties: { key: 'node/2002' } }] })
    const cameraCalls = () => map._calls.filter(({ name }) => ['easeTo', 'fitBounds', 'flyTo', 'panTo'].includes(name)).length
    const before = cameraCalls()

    act(clickPin)
    expect(panel.scrollTop).toBe(0)
    expect(head.getAttribute('aria-pressed')).toBe('true')
    head.getBoundingClientRect = () => ({ top: 110, bottom: 135 })
    row2.getBoundingClientRect = () => ({ top: 110, bottom: 150 })
    act(clickPin)
    expect(panel.scrollTop).toBe(50)
    expect(cameraCalls()).toBe(before)
  })
})

describe('公開マップ: 施設情報の開閉（回帰・public-map-info-open）', () => {
  // ユーザー報告 2026-12-20「公開マップの施設行で『施設情報』を押しても開かない」
  // の回帰テスト。未選択行・選択済み行の両方から開閉を検証する。
  // 追加情報あり（cuisine）の行と、追加情報0件の行（住所・電話・Web・
  // 営業時間しか登録されていない状況）を1冊子里に並べる。
  function renderFacilities() {
    mockFetch({
      books: [makeBook()],
      memos: [
        makeMemo(),
        makeMemo({
          id: 2,
          osmid: 'node/2002',
          name: 'テスト蕎麦屋',
          memo: '',
          tags: { amenity: 'cafe', name: 'テスト蕎麦屋', cuisine: 'soba' },
          latitude: 34.86,
          longitude: 135.51,
        }),
      ],
    })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    render(<PublicMapPage />)
  }

  const infoButton = (rowId) =>
    within(document.getElementById(rowId)).getByRole('button', { name: /施設情報/ })

  it('未選択行には「施設情報」ボタンが出ず、タップで選択してから開閉できる', async () => {
    renderFacilities()
    await screen.findByText('テスト珈琲店')
    const row1 = document.getElementById('map-card-node/1001')
    const row2 = document.getElementById('map-card-node/2002')

    // 初期表示は全行非選択 → accessible な「施設情報」ボタンは1つもない
    expect(screen.queryAllByRole('button', { name: /施設情報/ })).toHaveLength(0)

    // 行をタップして選択（タップのみ選択は維持）→ ボタンが現れる
    fireEvent.click(row2.querySelector('.pm-row-head'))
    await waitFor(() => {
      expect(row2.className).toContain('facility-card--selected')
    })

    // 開く: aria-expanded と追加情報（🍴 soba）が出る
    fireEvent.click(infoButton('map-card-node/2002'))
    expect(infoButton('map-card-node/2002').getAttribute('aria-expanded')).toBe('true')
    expect(await within(row2).findByText('🍴 soba')).toBeTruthy()

    // 閉じる: もう一度タップすると内容が消える
    fireEvent.click(infoButton('map-card-node/2002'))
    expect(infoButton('map-card-node/2002').getAttribute('aria-expanded')).toBe('false')
    await waitFor(() => {
      expect(within(row2).queryByText('🍴 soba')).toBeNull()
    })

    // 行の再タップで選択解除 → 非選択行にはボタンが出ない（初期表示と同じ）
    fireEvent.click(row2.querySelector('.pm-row-head'))
    await waitFor(() => {
      expect(screen.queryAllByRole('button', { name: /施設情報/ })).toHaveLength(0)
    })
    expect(row1.className).not.toContain('facility-card--selected')
    expect(row2.className).not.toContain('facility-card--selected')
  })

  it('「施設情報」ボタンはタップ領域44px（疑似要素 .tap-44・facility-info-button-smaller）', async () => {
    // ユーザー指摘 2026-12-21: ボタンは右下チップと同じサイズ（h-5）になり、
    // タップ領域44pxは疑似要素 .tap-44 で確保する（見た目はチップサイズのまま）
    renderFacilities()
    await screen.findByText('テスト珈琲店')
    const row2 = document.getElementById('map-card-node/2002')
    fireEvent.click(row2.querySelector('.pm-row-head'))
    await waitFor(() => {
      expect(row2.className).toContain('facility-card--selected')
    })
    const btn = infoButton('map-card-node/2002')
    expect(btn.className).toContain('tap-44')
    // 見た目は公式/Wikiチップと同一サイズ（h-5・text-[10px]）
    expect(btn.className).toContain('h-5')
    expect(btn.className).toContain('text-[10px]')
    // 右下の設備チップ列（corner-icons）の中に並んでいる
    const rowEl = document.getElementById('map-card-node/2002')
    expect(rowEl.querySelector('[data-testid="corner-icons"]').contains(btn)).toBe(true)
  })

  it('選択済み行でも「施設情報」を開閉できる', async () => {
    renderFacilities()
    await screen.findByText('テスト珈琲店')
    const row2 = document.getElementById('map-card-node/2002')

    // まず選択して展開状態にする
    fireEvent.click(row2.querySelector('.pm-row-head'))
    await waitFor(() => {
      expect(row2.className).toContain('facility-card--selected')
    })
    // 選択直後の「施設情報」は閉じた状態（▸）
    expect(infoButton('map-card-node/2002').getAttribute('aria-expanded')).toBe('false')

    // 開く → 閉じる を選択済み行から往復できる
    fireEvent.click(infoButton('map-card-node/2002'))
    expect(infoButton('map-card-node/2002').getAttribute('aria-expanded')).toBe('true')
    expect(await within(row2).findByText('🍴 soba')).toBeTruthy()

    fireEvent.click(infoButton('map-card-node/2002'))
    expect(infoButton('map-card-node/2002').getAttribute('aria-expanded')).toBe('false')
    await waitFor(() => {
      expect(within(row2).queryByText('🍴 soba')).toBeNull()
    })
  })

  it('回帰: 追加情報0件の施設でも「施設情報」を開くと施設情報が表示される', async () => {
    // (facility-info-unify) 施設情報は共通部品 FacilityInfoRows に統一した。
    // 開くと種別・住所などの全項目のブロックが出るため、旧来の「追加情報が
    // 登録されていません」の案内文は不要になった（種別行は常に値が出る）。
    renderFacilities()
    await screen.findByText('テスト珈琲店')
    const row1 = document.getElementById('map-card-node/1001')

    fireEvent.click(row1.querySelector('.pm-row-head'))
    await waitFor(() => {
      expect(row1.className).toContain('facility-card--selected')
    })
    const btn = infoButton('map-card-node/1001')
    fireEvent.click(btn)
    expect(btn.getAttribute('aria-expanded')).toBe('true')
    // 開くと施設情報ブロック（種別行）が出る。旧来の案内文は出さない
    expect(await within(row1).findByText('種別')).toBeTruthy()
    expect(within(row1).queryByText('追加情報が登録されていません')).toBeNull()

    // 閉じると施設情報も消える
    fireEvent.click(infoButton('map-card-node/1001'))
    expect(infoButton('map-card-node/1001').getAttribute('aria-expanded')).toBe('false')
    await waitFor(() => {
      expect(within(row1).queryByText('種別')).toBeNull()
    })
  })

  it('追加情報がある行には種別の他に追加項目も表示される', async () => {
    // (facility-info-unify) 共通ブロックではカテゴリ追加項目（🍴）が
    // 種別・基本項目の下に続けて表示される
    renderFacilities()
    await screen.findByText('テスト珈琲店')
    const row2 = document.getElementById('map-card-node/2002')

    fireEvent.click(row2.querySelector('.pm-row-head'))
    await waitFor(() => {
      expect(row2.className).toContain('facility-card--selected')
    })
    fireEvent.click(infoButton('map-card-node/2002'))
    expect(await within(row2).findByText('🍴 soba')).toBeTruthy()
    expect(within(row2).getByText('種別')).toBeTruthy()
  })
})

describe('公開マップ: 初期表示で先頭カードが見える位置までスクロールする', () => {
  // （ユーザー指摘 2026-12-20）表示時の先頭カードの上端がリスト表示域に入る。
  // jsdom では getBoundingClientRect が全て0を返すため、パネルと先頭カードの
  // 位置を Element.prototype.getBoundingClientRect の差し替えで模倣する
  // （テスト後に元へ戻す）。調整は初期コミットのレイアウトエフェクトで
  // 走るため、描画後の差し替えでは間に合わない。
  function stubPanelAndFirstCard({ panelRect, firstCardTop, simulateScrollTop = null }) {
    const original = Element.prototype.getBoundingClientRect
    let simulated = false
    Element.prototype.getBoundingClientRect = function () {
      const panel = document.querySelector('.public-map-list-panel')
      if (panel && this === panel) {
        // リストが既にスクロールされた状態（スクロール位置の復元など）を模倣する
        if (simulateScrollTop != null && !simulated) {
          simulated = true
          panel.scrollTop = simulateScrollTop
        }
        return panelRect
      }
      if (this.id === 'map-card-node/1001' && panel) {
        const top = firstCardTop - panel.scrollTop
        return { top, bottom: top + 80, left: 0, right: 100, width: 100, height: 80 }
      }
      return original.call(this)
    }
    return () => { Element.prototype.getBoundingClientRect = original }
  }

  function renderOneFacility() {
    mockFetch({ books: [makeBook()], memos: [makeMemo()] })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    render(<PublicMapPage />)
  }

  it('初期表示で先頭カードが表示域より上にあるときは上端が見える位置までスクロールする', async () => {
    // スクロール位置が復元された状態: scrollTop=400、先頭カードの自然上端=100 → 上端=-300
    const restore = stubPanelAndFirstCard({
      panelRect: { top: 0, bottom: 300, left: 0, right: 100, width: 100, height: 300 },
      firstCardTop: 100,
      simulateScrollTop: 400,
    })
    renderOneFacility()
    await screen.findByText('テスト珈琲店')
    const panel = document.querySelector('.public-map-list-panel')
    // 上端(-300)が表示域の外 → 上端を表示域の上端に揃える（scrollTop=100）
    expect(panel.scrollTop).toBe(100)
    restore()
  })

  it('初期表示で先頭カードが表示域より下にあるときも上端が表示域に入る位置までスクロールする', async () => {
    // 説明文などに押されて先頭カードが表示域より下: 自然上端=500 > 表示域下端=300
    const restore = stubPanelAndFirstCard({
      panelRect: { top: 0, bottom: 300, left: 0, right: 100, width: 100, height: 300 },
      firstCardTop: 500,
    })
    renderOneFacility()
    await screen.findByText('テスト珈琲店')
    const panel = document.querySelector('.public-map-list-panel')
    expect(panel.scrollTop).toBe(500)
    restore()
  })

  it('初期表示で先頭カードが既に表示域にあるときはスクロールしない', async () => {
    const restore = stubPanelAndFirstCard({
      panelRect: { top: 0, bottom: 300, left: 0, right: 100, width: 100, height: 300 },
      firstCardTop: 100,
    })
    renderOneFacility()
    await screen.findByText('テスト珈琲店')
    const panel = document.querySelector('.public-map-list-panel')
    expect(panel.scrollTop).toBe(0)
    restore()
  })
})

describe('公開マップのメニューからスクラップブックをコピーする', () => {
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

  it('探索モードの冊子詳細でも複製ボタンは表示しない', async () => {
    await openBookDetail()
    expect(screen.queryByText('このスクラップブックを複製する')).toBeNull()
  })

  function copyFromMenu() {
    fireEvent.click(screen.getByRole('button', { name: 'メニュー' }))
    fireEvent.click(screen.getByRole('menuitem', { name: /自分のスクラップブックへコピーする/ }))
  }

  it('複製すると非公開の新しい冊子が作られ、全施設が cmmId なしで登録される', async () => {
    await openBookDetail()
    copyFromMenu()

    // 成功メッセージ
    expect(await screen.findByText(/「本集のコピー」に2件を追加しました/)).toBeTruthy()

    // 新しいブックが非公開で作られている
    const books = JSON.parse(localStorage.getItem(SCRAPBOOKS_STORAGE_KEY))
    const newBook = books[books.length - 1]
    expect(newBook).toBeTruthy()
    expect(newBook.name).toBe('本集のコピー')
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
    copyFromMenu()

    // 全2件が新しいブックに入っている（node/1001 も）
    expect(await screen.findByText(/「本集のコピー」に2件を追加しました/)).toBeTruthy()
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
    copyFromMenu()

    // node/1001 は1件のみ
    expect(await screen.findByText(/「本集のコピー」に2件を追加しました/)).toBeTruthy()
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
    copyFromMenu()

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
      copyFromMenu()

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
      copyFromMenu()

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
      copyFromMenu()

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
    copyFromMenu()

    expect(await screen.findByText(/「本集のコピー」に2件を追加しました/)).toBeTruthy()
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

it('公開冊子の詳細を一括選択・解除し、複数の項目で絞り込める', async () => {
  mockFetch({
    books: [makeBook({ memo_count: 3 })],
    memos: [
      makeMemo({ name: 'ラーメン店', tags: { amenity: 'restaurant', cuisine: 'ramen' } }),
      makeMemo({ id: 2, osmid: 'node/2002', name: '寿司店', tags: { amenity: 'restaurant', cuisine: 'sushi' } }),
      makeMemo({ id: 3, osmid: 'node/3003', name: '詳細未登録の施設' }),
    ],
  })
  setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
  render(<PublicMapPage />)
  await screen.findByText('ラーメン店')
  fireEvent.click(screen.getByRole('button', { name: /絞り込み/ }))
  fireEvent.click(screen.getByRole('button', { name: '詳細で絞り込む' }))
  const group = within(screen.getByRole('group', { name: '詳細の選択肢' }))
  fireEvent.click(group.getByRole('button', { name: '全て解除（0件表示）' }))
  expect(screen.queryByText('ラーメン店')).toBeNull()
  fireEvent.click(group.getByRole('checkbox', { name: 'ラーメン（1件）' }))
  expect(screen.getByText('ラーメン店')).toBeTruthy()
  expect(screen.queryByText('寿司店')).toBeNull()
  fireEvent.click(group.getByRole('button', { name: '全て選択' }))
  expect(group.getAllByRole('checkbox').every((option) => option.checked)).toBe(true)
  expect(screen.getByText('寿司店')).toBeTruthy()
  expect(screen.getByText('詳細未登録の施設')).toBeTruthy()
})

// (著作権表示可见) 公開マップ重ね表示のレイアウトCSSのテスト。
// jsdom は stylesheet を適用しないため、publicMapLayout.css のルール存在で検証する。
describe('公開マップレイアウトCSS: 地図の著作権表示を隠さない', () => {
  // vitest はプロジェクトルートの cwd で動く
  const css = readFileSync('src/pages/map/publicMapLayout.css', 'utf-8')

  it('モバイルでは地図が可変シートの残りの高さを使う', () => {
    expect(css).toMatch(/\.public-map-pane--full\s*\{\s*position: relative;\s*flex: 1;/)
    expect(css).toContain('var(--sheet-height, 45%)')
  })

  it('PCではパネルの移動範囲に地図コントロールの余白を確保する', () => {
    const pcBlock = css.slice(css.indexOf('@media (min-width: 1024px)'))
    expect(pcBlock).toContain('100% - var(--panel-height) - 32px')
    expect(pcBlock).toContain('100% - 456px')
  })
})

describe('探索モード: 評価（public-map-index-ui）', () => {
  // 評価付きの冊子カード
  const ratedBook = (overrides = {}) => makeBook({
    name: '評価集', memo_count: 2, rating_avg: 3.67, rating_count: 3, my_rating: null, ...overrides,
  })

  it('カードに平均☆と件数が出る。未評価の冊子は「未評価」表示', async () => {
    mockFetch({
      books: [
        ratedBook(),
        makeBook({ book_key: 'bk_b', name: '未評価集', memo_count: 1 }),
      ],
    })
    setUrl('/map/')
    render(<PublicMapPage />)

    expect(await screen.findByText('評価集')).toBeTruthy()
    expect(screen.getByText('☆3.67（3件）')).toBeTruthy()
    expect(screen.getByText('未評価')).toBeTruthy()
    // 星ボタンは各カードに5つずつ（aria-label で識別できる）
    expect(screen.getAllByRole('button', { name: '☆5つ星で評価' })).toHaveLength(2)
    // (design-p3) 登録用の星はタップ領域44px（size-11）
    for (let n = 1; n <= 5; n++) {
      expect(screen.getAllByRole('button', { name: `☆${n}つ星で評価` })[0].className).toContain('size-11')
    }
  })

  it('探索モードの books.php には匿名評価トークン（rater_token）を付けて取得する', async () => {
    const calls = []
    mockFetch({ books: [ratedBook()], calls })
    setUrl('/map/')
    render(<PublicMapPage />)
    await screen.findByText('評価集')

    const booksCall = calls.find((u) => u.includes('/api/books.php'))
    expect(new URL(booksCall).searchParams.get('rater_token')).toMatch(/^[A-Za-z0-9_-]{8,128}$/)
  })

  it('星タップで ratings.php に登録し、平均☆と件数・塗り星が即反映される（詳細表示には遷移しない）', async () => {
    const calls = []
    const ratingStore = {}
    mockFetch({ books: [ratedBook({ rating_avg: null, rating_count: 0 })], calls, ratingStore })
    setUrl('/map/')
    render(<PublicMapPage />)
    await screen.findByText('評価集')

    fireEvent.click(screen.getByRole('button', { name: '☆4つ星で評価' }))
    await waitFor(() => {
      expect(screen.getByText('☆4（1件）')).toBeTruthy()
    })
    // POST の中身（user・book_key・stars・rater_token）
    const post = calls.map((u, i) => ({ u, i })).filter(({ u }) => u.includes('/api/ratings.php'))
    expect(post).toHaveLength(1)
    // 平均と件数の反映（旧サーバー値は上書き）
    // 自分の星が塗られている（aria-pressed）
    expect(screen.getByRole('button', { name: '☆4つ星で評価' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: '☆3つ星で評価' }).getAttribute('aria-pressed')).toBe('false')
    // 星のタップで詳細表示に遷移しない
    expect(window.location.search).toBe('')
  })

  it('星のタップは本体の POST 本文に user・book_key・stars・rater_token を含める', async () => {
    let postedBody = null
    // fetch を直接組み替え、POST 本文を検査する（ratingStore モックでは本文を確認できないため）
    vi.stubGlobal('fetch', vi.fn(async (url, init) => {
      if (String(url).includes('/api/ratings.php')) {
        postedBody = JSON.parse(init.body)
        return makeResponse(200, {
          rating: { book_key: postedBody.book_key, avg: 5, count: 1, my_rating: postedBody.stars },
        })
      }
      const u = new URL(String(url))
      if (u.pathname.endsWith('/api/books.php')) {
        return makeResponse(200, { books: [ratedBook({ rating_avg: null, rating_count: 0 })] })
      }
      throw new Error(`unexpected url: ${String(url)}`)
    }))
    setUrl('/map/')
    render(<PublicMapPage />)
    await screen.findByText('評価集')

    fireEvent.click(screen.getByRole('button', { name: '☆5つ星で評価' }))
    await waitFor(() => {
      expect(screen.getByText('☆5（1件）')).toBeTruthy()
    })
    expect(postedBody.user).toBe('u1')
    expect(postedBody.book_key).toBe(BOOK_KEY)
    expect(postedBody.stars).toBe(5)
    expect(postedBody.rater_token).toMatch(/^[A-Za-z0-9_-]{8,128}$/)
  })

  it('同じカードで星を取り直すと変更になる（件数は増えない・星が塗り直される）', async () => {
    const ratingStore = {}
    mockFetch({ books: [ratedBook({ rating_avg: null, rating_count: 0 })], ratingStore })
    setUrl('/map/')
    render(<PublicMapPage />)
    await screen.findByText('評価集')

    fireEvent.click(screen.getByRole('button', { name: '☆4つ星で評価' }))
    await waitFor(() => { expect(screen.getByText('☆4（1件）')).toBeTruthy() })

    // 同じ評価者（この端末の匿名トークン）で ☆2 に変更
    fireEvent.click(screen.getByRole('button', { name: '☆2つ星で評価' }))
    await waitFor(() => { expect(screen.getByText('☆2（1件）')).toBeTruthy() })
    // 1件まま（上書き）。件数2件にはならない
    expect(screen.queryByText('☆3（2件）')).toBeNull()
    expect(screen.getByRole('button', { name: '☆2つ星で評価' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('登録失敗は role="alert" のメッセージで伝える（平均は変わらない）', async () => {
    mockFetch({ books: [ratedBook({ rating_avg: null, rating_count: 0 })], ratingsStatus: 503 })
    setUrl('/map/')
    render(<PublicMapPage />)
    await screen.findByText('評価集')

    fireEvent.click(screen.getByRole('button', { name: '☆3つ星で評価' }))
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toContain('評価を登録できませんでした')
    expect(screen.getByText('未評価')).toBeTruthy()
  })

  it('「評価済みのみ」で評価0件の冊子が隠れ、解除で戻る', async () => {
    mockFetch({
      books: [
        ratedBook(),
        makeBook({ book_key: 'bk_b', name: '未評価集', memo_count: 1 }),
      ],
    })
    setUrl('/map/')
    render(<PublicMapPage />)
    await screen.findByText('評価集')

    fireEvent.click(screen.getByRole('checkbox', { name: '評価済みのみ' }))
    expect(screen.queryByText('未評価集')).toBeNull()
    expect(screen.getByText('公開中の全2冊子のうち、該当する冊子 1冊（収録施設 合計2件）')).toBeTruthy()

    fireEvent.click(screen.getByRole('checkbox', { name: '評価済みのみ' }))
    expect(await screen.findByText('未評価集')).toBeTruthy()
  })

  it('並び替え: 評価が高い順（同点は件数順）・新しい順・メモ件数が多い順', async () => {
    mockFetch({
      books: [
        makeBook({ book_key: 'bk_low', name: '低評価集', memo_count: 1, rating_avg: 1, rating_count: 1, updated_at: '2026-01-01T00:00:00Z' }),
        makeBook({ book_key: 'bk_high', name: '高評価集', memo_count: 9, rating_avg: 5, rating_count: 1, updated_at: '2026-02-01T00:00:00Z' }),
        makeBook({ book_key: 'bk_new', name: '新着集', memo_count: 0, rating_avg: 3, rating_count: 1, updated_at: '2026-06-01T00:00:00Z' }),
        makeBook({ book_key: 'bk_none', name: '無評価集', memo_count: 5 }),
      ],
    })
    setUrl('/map/')
    render(<PublicMapPage />)
    await screen.findByText('低評価集')

    const cards = () => Array.from(screen.getByRole('main').querySelectorAll('li')).map((li) => li.textContent)

    // 既定（返順そのまま）
    expect(cards()[0]).toContain('低評価集')

    fireEvent.change(screen.getByRole('combobox', { name: '並び順' }), { target: { value: 'rating' } })
    // 評価順: 高評価集(5) → 新着集(3) → 低評価集(1) → 無評価集（末尾）
    expect(cards().map((t) => t.slice(0, 4))).toContain('高評価集')
    expect(cards()[0]).toContain('高評価集')
    expect(cards()[3]).toContain('無評価集')

    fireEvent.change(screen.getByRole('combobox', { name: '並び順' }), { target: { value: 'updated' } })
    expect(cards()[0]).toContain('新着集')

    fireEvent.change(screen.getByRole('combobox', { name: '並び順' }), { target: { value: 'memo' } })
    // メモ件数順: 高評価集(9) → 無評価集(5) → 低評価集(1) → 新着集(0)
    expect(cards()[0]).toContain('高評価集')
    expect(cards()[1]).toContain('無評価集')
    expect(cards()[2]).toContain('低評価集')
    expect(cards()[3]).toContain('新着集')
  })

  it('ヘッダーの「まちの公開スクラップブック」と既存の userid/book_key 表示を壊さない', async () => {
    mockFetch({ books: [ratedBook()], memos: [makeMemo()] })
    setUrl('/map/')
    render(<PublicMapPage />)
    const card = await screen.findByText('評価集')
    // 利用者向け文言に「OSM」を含めない（OpenStreetMap と書く方針）
    expect(screen.getByRole('main').textContent).not.toContain('OSM')
    // 既存どおり: ヘッダーに「まちの公開スクラップブック」、カードをタップすると
    // userid + book_key 付きの詳細 URL になる
    expect(document.body.textContent).toContain('まちの公開スクラップブック')
    fireEvent.click(card.closest('button'))
    expect(window.location.search).toBe(`?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
  })
})

describe('公開マップ: 最大化中のピンタップでシートを戻してカードを表示する', () => {
  function renderTwo() {
    mockFetch({
      books: [makeBook()],
      memos: [
        makeMemo(),
        makeMemo({ id: 2, osmid: 'node/2002', name: 'テスト図書館', tags: { amenity: 'library', name: 'テスト図書館' }, latitude: 34.86, longitude: 135.51 }),
      ],
    })
    setUrl(`/map/?userid=u1&book_key=${encodeURIComponent(BOOK_KEY)}`)
    render(<PublicMapPage />)
  }

  async function clickPin(key = 'node/2002') {
    const map = await getMap()
    // 実 MapLibre のイベントでは feature に layer が含まれる。クラスタ化有効
    // 後のハンドラが layer.id でクラスタ判定するため含める（クラスタでなければ
    // 通常ピンと同じく選択される）
    act(() => map.fire('click', 'poi-icon', { features: [{ layer: { id: 'poi-icon' }, properties: { key } }] }))
  }

  it('リスト折りたたみ（最大化）中にピンをタップすると解除され、該当カードが選択される', async () => {
    renderTwo()
    await screen.findByText('テスト珈琲店')
    const win = document.querySelector('.pm-window')
    fireEvent.click(screen.getByRole('button', { name: '施設リストを折りたたむ' }))
    expect(win.dataset.collapsed).toBe('true')

    await clickPin()

    expect(win.dataset.collapsed).toBe('false')
    expect(document.getElementById('map-card-node/2002').className).toContain('facility-card--selected')
  })

  it('シートを下ドラッグで縮小（最大化）中にピンをタップすると既定の高さに戻り、該当カードが選択される', async () => {
    renderTwo()
    await screen.findByText('テスト珈琲店')
    const win = document.querySelector('.pm-window')
    const grip = screen.getByRole('group', { name: /施設リストの移動/ })
    grip.setPointerCapture = vi.fn()
    Object.defineProperty(win, 'offsetHeight', { configurable: true, value: 300 }) // ドラッグ開始時のシート高さ
    vi.stubGlobal('matchMedia', () => ({ matches: false })) // モバイル
    try {
      const pointer = (type, clientY) => fireEvent(grip, Object.assign(
        new MouseEvent(type, { bubbles: true, clientY }), { pointerId: 1, isPrimary: true }
      ))
      // 300px のシートを 250px 下ドラッグ → --sheet-height: 50px（既定 45%＝315px より小さい）
      pointer('pointerdown', 150)
      pointer('pointermove', 400)
      pointer('pointerup', 400)
      expect(win.style.getPropertyValue('--sheet-height')).toBe('50px')
      // 既定高さの計算に使うコンテナ高さ（モバイル実機相当）
      Object.defineProperty(win.parentElement, 'clientHeight', { configurable: true, value: 700 })

      await clickPin()

      // 縮小が解除されシートは既定サイズ（インライン指定なし）に戻る
      expect(win.style.getPropertyValue('--sheet-height')).toBe('')
      expect(win.dataset.collapsed).toBe('false')
      expect(document.getElementById('map-card-node/2002').className).toContain('facility-card--selected')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('シートを拡大（既定より大きい）にしてあるときはピンタップでも高さを戻さない', async () => {
    renderTwo()
    await screen.findByText('テスト珈琲店')
    const win = document.querySelector('.pm-window')
    const grip = screen.getByRole('group', { name: /施設リストの移動/ })
    grip.setPointerCapture = vi.fn()
    Object.defineProperty(win, 'offsetHeight', { configurable: true, value: 300 })
    Object.defineProperty(win.parentElement, 'clientHeight', { configurable: true, value: 700 }) // 既定 45%＝315px
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    try {
      const pointer = (type, clientY) => fireEvent(grip, Object.assign(
        new MouseEvent(type, { bubbles: true, clientY }), { pointerId: 1, isPrimary: true }
      ))
      // 上ドラッグで拡大 → --sheet-height: 550px（既定より大きい）
      pointer('pointerdown', 400)
      pointer('pointermove', 150)
      pointer('pointerup', 150)
      expect(win.style.getPropertyValue('--sheet-height')).toBe('550px')

      await clickPin()

      expect(win.style.getPropertyValue('--sheet-height')).toBe('550px')
      expect(document.getElementById('map-card-node/2002').className).toContain('facility-card--selected')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('通常の表示（サイズ変更なし）ではピンタップでシートを変更しない', async () => {
    renderTwo()
    await screen.findByText('テスト珈琲店')
    const win = document.querySelector('.pm-window')

    await clickPin()

    expect(win.dataset.collapsed).toBe('false')
    expect(win.style.getPropertyValue('--sheet-height')).toBe('')
    expect(document.getElementById('map-card-node/2002').className).toContain('facility-card--selected')
  })
})
