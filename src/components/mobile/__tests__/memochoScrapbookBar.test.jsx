// @vitest-environment jsdom
/**
 * (スクラップブック) ピース2: スクラップブック画面のスクラップブックバーとブック絞り込みのテスト
 *
 * 冊子の切り替え、編集、施設の移動、共有パネルの操作を検証する。
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react'
import MemochoSection from '../MemochoSection'
import { resetMemochoStore } from '../../../hooks/useMemocho'
import { resetScrapbooksStore } from '../../../hooks/useScrapbooks'
import { MEMOCHO_STORAGE_KEY } from '../../../utils/memocho'
import { CMM_LAST_SYNC_KEY } from '../../../hooks/useCmmSync'
import { SCRAPBOOKS_STORAGE_KEY } from '../../../utils/scrapbooks'
import { resetUnsyncedState, markUnsynced } from '../../../utils/unsyncedFlag'
import { AppContext } from '../../../context/AppContext'
import { appReducer, createInitialState } from '../../../state/appReducer'

// (スクラップブックバー) 選択中のブックを保存するキー（MemochoSection.jsx 内で定義）
const BOOK_FILTER_KEY = 'machi-memocho-book-filter'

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

function seedBooks(books) {
  localStorage.setItem(SCRAPBOOKS_STORAGE_KEY, JSON.stringify(books))
}

function seedMemos(items) {
  localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify(items))
}

function SectionHarness(props) {
  const [state, dispatch] = React.useReducer(appReducer, createInitialState())
  return (
    <AppContext.Provider value={{ state, dispatch }}>
      <MemochoSection {...props} />
    </AppContext.Provider>
  )
}

function renderSection(overrides = {}) {
  return render(<SectionHarness {...overrides} />)
}

const getMemoMap = () => mockState.api._state.maps.at(-1)

// (スクラップブックバー) ブック切替セレクト（aria-label「スクラップブック」）
const bookSelect = () => screen.getByRole('button', { name: /^スクラップブック：/ })
const selectBook = (id) => {
  fireEvent.click(bookSelect())
  const list = screen.getByRole('group', { name: '冊子一覧' })
  fireEvent.click(Array.from(list.querySelectorAll('button')).find(button => button.value === id))
}
const optionTexts = () => {
  fireEvent.click(bookSelect())
  const names = Array.from(document.querySelectorAll('.memo-book-options button[aria-pressed]'),
    button => button.textContent.replace('✓', '').replace('🌐', ''))
  fireEvent.click(bookSelect())
  return names
}
const openShare = () => fireEvent.click(screen.getByRole('button', { name: '共有' }))
const openManage = (id = bookSelect().value === 'all' ? 'default' : bookSelect().value) => {
  fireEvent.click(bookSelect())
  const list = screen.getByRole('group', { name: '冊子一覧' })
  const row = Array.from(list.querySelectorAll('button')).find(button => button.value === id).parentElement
  fireEvent.click(within(row).getByRole('button', { name: /を編集$/ }))
}
const closeManage = () => fireEvent.click(screen.getByRole('button', { name: '設定を閉じて一覧に戻る' }))
const addBookButton = () => screen.getByRole('button', { name: '冊子を追加' })
const openCreate = () => fireEvent.click(addBookButton())

beforeEach(() => {
  localStorage.clear()
  resetMemochoStore()
  resetScrapbooksStore()
  // (unsynced-indicator) 未同期フラグの持ち越しを防ぐ（ボタン名の検証に影響するため）
  resetUnsyncedState()
  if (mockState.api) mockState.api.resetState()
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
})

afterEach(() => {
  cleanup()
  localStorage.clear()
  resetMemochoStore()
  resetScrapbooksStore()
  resetUnsyncedState()
  vi.restoreAllMocks()
})

describe('バーの表示', () => {
  it('すべての冊子でも編集を表示し、Escapeで一覧を閉じる', () => {
    seedMemos([makeItem()])
    renderSection()

    expect(optionTexts()).toEqual(['すべての冊子', 'デフォルト'])
    expect(bookSelect().value).toBe('all')
    fireEvent.click(bookSelect())
    expect(screen.getByRole('button', { name: '「デフォルト」を編集' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '「すべての冊子」を編集' })).toBeNull()
    fireEvent.keyDown(bookSelect(), { key: 'Escape' })
    expect(bookSelect().getAttribute('aria-expanded')).toBe('false')
  })

  it('追加と絞り込みには共通の操作ボタンのスタイルを使う', () => {
    seedMemos([makeItem()])
    renderSection()

    const filterToggle = screen.getByRole('button', { name: /絞り込み/ })
    expect(addBookButton().classList.contains('memo-tool')).toBe(true)
    expect(filterToggle.classList.contains('memo-tool')).toBe(true)
  })

  it('区切りの違う冊子を同じ見出しにまとめ、選択には元のIDを使う', () => {
    seedBooks([
      { id: 'sb_park', name: '大阪\\公園' },
      { id: 'sb_cafe', name: '大阪/カフェ' },
    ])
    renderSection()
    fireEvent.click(bookSelect())
    const group = screen.getByRole('group', { name: '大阪' })
    expect(within(group).getAllByRole('button', { pressed: false }).map(button => button.value)).toEqual(['sb_cafe', 'sb_park'])
    fireEvent.click(within(group).getByText('カフェ'))
    expect(bookSelect().value).toBe('sb_cafe')
    expect(bookSelect().textContent).toContain('大阪/カフェ')
  })

  it('作成したブックはセレクトの選択肢に現れる（デフォルトを含めて名前順に並ぶ）', () => {
    seedBooks([{ id: 'sb_cafe', name: 'カフェ' }, { id: 'sb_park', name: '公園' }])
    seedMemos([makeItem()])
    renderSection()

    expect(optionTexts()).toEqual(['すべての冊子', 'カフェ', 'デフォルト', '公園'])
  })

  it('ごみ箱ビューにはバーは出ない', () => {
    seedMemos([makeItem({ deletedAt: '2026-01-02T00:00:00.000Z' })])
    renderSection({ view: 'trash', onViewChange: vi.fn() })

    expect(screen.queryByRole('button', { name: /^スクラップブック：/ })).toBeNull()
    expect(screen.queryByRole('button', { name: '冊子の管理' })).toBeNull()
  })

  it('冊子選択と共有と管理を並べ、共有と管理は一方だけ開く', () => {
    seedMemos([makeItem()])
    renderSection()
    const share = screen.getByRole('button', { name: '共有' })
    // (sync-button-scrapbook) 操作行の並びは 冊子セレクト・冊子を追加・共有・同期
    const sync = screen.getByRole('button', { name: '公開地図へ反映' })
    expect(Array.from(bookSelect().parentElement.children)).toEqual([bookSelect(), addBookButton(), share, sync])
    expect(screen.queryByText('未同期')).toBeNull()
    expect(screen.queryByText('公開冊子がありません')).toBeNull()
    // (design-p1) アイコンのみのボタンに短い文字ラベルが添えられる
    expect(share.textContent).toBe('共有')
    expect(share.querySelector('svg')).toBeTruthy()
    expect(addBookButton().textContent).toBe('追加')
    expect(sync.textContent).toBe('反映')
    fireEvent.click(share)
    expect(screen.getByRole('heading', { name: '共有・公開設定' })).toBeTruthy()
    expect(screen.getByText('未同期')).toBeTruthy()
    expect(screen.getByText('公開冊子がありません')).toBeTruthy()
  })
})

describe('公開表示と共有/同期ラベル（design-p1）', () => {
  it('操作行のボタンには短い文字ラベル（追加・共有・反映）とアイコンが出る', () => {
    seedMemos([makeItem()])
    renderSection()
    expect(addBookButton().textContent).toBe('追加')
    expect(screen.getByRole('button', { name: '共有' }).textContent).toBe('共有')
    const sync = screen.getByRole('button', { name: '公開地図へ反映' })
    expect(sync.textContent).toBe('反映')
    expect(addBookButton().querySelector('svg')).toBeTruthy()
    expect(sync.querySelector('svg')).toBeTruthy()
  })

  it('選択中の冊子が公開中ならセレクトボタンに「公開」バッジが出る（🌐は使わない）', () => {
    seedBooks([{ id: 'pub', name: 'カフェ', public: true }])
    seedMemos([makeItem({ bookId: 'pub' })])
    localStorage.setItem(BOOK_FILTER_KEY, 'pub')
    renderSection()
    const sel = bookSelect()
    expect(sel.textContent).toContain('カフェ')
    expect(sel.textContent).toContain('公開')
    expect(sel.textContent).not.toContain('🌐')
  })

  it('非公開の冊子ならセレクトボタンに「公開」バッジが出ない', () => {
    seedBooks([{ id: 'secret', name: 'ヒミツの冊子' }])
    seedMemos([makeItem({ bookId: 'secret' })])
    localStorage.setItem(BOOK_FILTER_KEY, 'secret')
    renderSection()
    const sel = bookSelect()
    expect(sel.textContent).toContain('ヒミツの冊子')
    expect(sel.textContent).not.toContain('公開')
  })

  it('未同期のときは同期ボタンに小さな丸（ドット）が出る（文字バッジではない）', () => {
    seedBooks([{ id: 'default', name: 'デフォルト', public: true }])
    seedMemos([makeItem({ bookId: 'default' })])
    markUnsynced()
    renderSection()
    const sync = screen.getByRole('button', { name: '未同期の変更があります。公開地図へ反映' })
    const dot = sync.querySelector('.memo-unsynced-dot')
    expect(dot).toBeTruthy()
    expect(dot.getAttribute('aria-hidden')).toBe('true')
    expect(dot.textContent).toBe('')
    // 文字バッジは廃止済み
    expect(sync.textContent).toBe('反映')
  })
})

describe('ブック絞り込み', () => {
  it('ブックを選択するとそのブックのメモだけ表示される（件数表示・bookId 無いものはデフォルト扱い）', () => {
    seedBooks([{ id: 'sb_cafe', name: 'カフェ' }])
    seedMemos([
      makeItem({ bookId: 'sb_cafe' }),
      makeItem({ id: 1002, name: 'デフォメモ店', tags: { name: 'デフォメモ店' } }),
    ])
    renderSection()

    // 初期は「すべて」: 両方表示
    expect(bookSelect().value).toBe('all')
    expect(screen.getByText('2件')).toBeTruthy()

    // 「カフェ」を選択
    selectBook('sb_cafe')
    expect(bookSelect().value).toBe('sb_cafe')
    expect(screen.getByText('全2件中、1件を表示')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'テスト珈琲店' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'デフォメモ店' })).toBeNull()

    // 「すべて」に戻すと両方表示される
    selectBook('all')
    expect(screen.getByText('2件')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'デフォメモ店（デフォルト）' })).toBeTruthy()
  })

  it('選択は localStorage に保存され、次回開いたときも維持される', async () => {
    seedBooks([{ id: 'sb_cafe', name: 'カフェ' }])
    seedMemos([
      makeItem({ bookId: 'sb_cafe' }),
      makeItem({ id: 1002, name: 'デフォメモ店', tags: { name: 'デフォメモ店' } }),
    ])
    renderSection()

    selectBook('sb_cafe')
    expect(localStorage.getItem(BOOK_FILTER_KEY)).toBe('sb_cafe')

    cleanup()

    // 再レンダリング: 保存された選択が復元される
    renderSection()
    expect(bookSelect().value).toBe('sb_cafe')
    expect(screen.getByText('全2件中、1件を表示')).toBeTruthy()
  })

  it('stale な選択（存在しないブック）は「すべて」にフォールバックする', () => {
    seedBooks([{ id: 'sb_cafe', name: 'カフェ' }])
    localStorage.setItem(BOOK_FILTER_KEY, 'sb_gone')
    seedMemos([makeItem({ bookId: 'sb_cafe' })])
    renderSection()

    expect(bookSelect().value).toBe('all')
    expect(screen.getByText('1件')).toBeTruthy()
  })

  it('ブック絞り込みと従来のフィルタは AND 結合される', () => {
    seedBooks([{ id: 'sb_park', name: '公園' }])
    seedMemos([
      makeItem({
        id: 2001,
        name: 'みらい公園',
        tags: { name: 'みらい公園', leisure: 'park' },
        bookId: 'sb_park',
      }),
      makeItem({
        id: 2002,
        name: 'ちゅうでん公園',
        tags: { name: 'ちゅうでん公園', leisure: 'park' },
        bookId: 'sb_park',
      }),
    ])
    renderSection()

    // 「公園」ブックを選択 → 2件
    selectBook('sb_park')
    expect(screen.getByText('全2件中、2件を表示')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /^絞り込み/ }))
    // キーワードで「みらい」に絞り込む → 1件のみ
    fireEvent.change(screen.getByRole('textbox', { name: '名前・メモで絞り込む' }), {
      target: { value: 'みらい' },
    })
    expect(screen.getByText('全2件中、1件を表示')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'みらい公園' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'ちゅうでん公園' })).toBeNull()
  })

  it('「条件をリセット」はブック選択も「すべて」に戻す', () => {
    seedBooks([{ id: 'sb_cafe', name: 'カフェ' }])
    seedMemos([
      makeItem({ bookId: 'sb_cafe' }),
      makeItem({ id: 1002, name: 'デフォメモ店', tags: { name: 'デフォメモ店' } }),
    ])
    renderSection()

    selectBook('sb_cafe')
    fireEvent.click(screen.getByRole('button', { name: /^絞り込み/ }))
    // ブック選択だけでも「絞り込み中」なので「条件をリセット」が出る（design-p1:
    // 全クリアは文字ボタンに一本化）
    fireEvent.click(screen.getByRole('button', { name: '条件をリセット' }))

    expect(screen.getByText('2件')).toBeTruthy()
    expect(bookSelect().value).toBe('all')
    expect(localStorage.getItem(BOOK_FILTER_KEY)).toBe('all')
  })

  it('ブック選択中はメモマップのピンもそのブック分だけになる', async () => {
    seedBooks([{ id: 'sb_cafe', name: 'カフェ' }])
    seedMemos([
      makeItem({ bookId: 'sb_cafe' }),
      makeItem({
        id: 1002,
        name: 'みらい公園',
        tags: { name: 'みらい公園', leisure: 'park' },
      }),
    ])
    renderSection()

    // 「カフェ」を選択して地図を開く
    selectBook('sb_cafe')
    fireEvent.click(screen.getByRole('button', { name: 'マップ' }))
    const map = getMemoMap()

    await waitFor(() => {
      expect(map._lastGeoJSON.data.features).toHaveLength(1)
    })
    expect(map._lastGeoJSON.data.features[0].properties.key).toBe('sb_cafe/node/1001')
  })
})

describe('冊子の管理（新規作成・名前を変更・削除）', () => {
  it('新規作成: 名前を入力して作成すると、新ブックが選択肢に現れ選択状態になる', () => {
    seedMemos([makeItem()])
    renderSection()

    openCreate()

    // 名前が空だと「作成」は disabled
    const createBtn = screen.getByRole('button', { name: '作成' })
    expect(createBtn.disabled).toBe(true)

    fireEvent.change(screen.getByLabelText('新規冊子の名前'), { target: { value: '  桜  ' } })
    expect(createBtn.disabled).toBe(false)
    fireEvent.click(createBtn)

    // 新ブック「桜」が選択肢に現れ選択状態に（前後空白はトリムされる）
    expect(optionTexts()).toEqual(['すべての冊子', 'デフォルト', '桜'])
    // localStorage に保存される
    const books = JSON.parse(localStorage.getItem(SCRAPBOOKS_STORAGE_KEY))
    expect(books.some((b) => b.name === '桜' && b.id !== 'default')).toBe(true)
    // 選択も保存され、モーダルは閉じる
    expect(localStorage.getItem(BOOK_FILTER_KEY)).toBe(books.find((b) => b.name === '桜').id)
    expect(screen.queryByRole('dialog')).toBeNull()
    // リストは新ブックに絞られる（該当メモがまだ無いので 0 件）
    expect(screen.getByText('全1件中、0件を表示')).toBeTruthy()
  })

  it('説明文の保存結果を示し、編集再開で消し、設定下部から一覧に戻れる', () => {
    renderSection()
    selectBook('default')
    openManage()
    const input = screen.getByLabelText('冊子の説明文')
    fireEvent.change(input, { target: { value: '散歩の記録' } })
    const save = screen.getByRole('button', { name: '説明文を保存' })
    const failure = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota') })
    try {
      fireEvent.click(save)
      expect(screen.getByRole('alert').textContent).toContain('保存できませんでした')
    } finally {
      failure.mockRestore()
    }
    fireEvent.click(save)
    expect(screen.getByRole('status').textContent).toContain('この端末に保存しました')
    fireEvent.change(input, { target: { value: '追記' } })
    expect(screen.queryByText('✓ 保存しました')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '設定を閉じて一覧に戻る' }))
    expect(bookSelect().getAttribute('aria-expanded')).toBe('false')
  })

  it('本＋からテーマ付き冊子を作り、設定でテーマを変更できる', () => {
    seedMemos([makeItem()])
    renderSection()
    openCreate()
    const dialog = screen.getByRole('dialog', { name: '新しい冊子を作成' })
    fireEvent.change(within(dialog).getByLabelText('新規冊子の名前'), { target: { value: '散歩' } })
    fireEvent.click(within(dialog).getByRole('radio', { name: '桜' }))
    fireEvent.click(within(dialog).getByRole('button', { name: '作成' }))
    const section = document.querySelector('.memo-section')
    expect(section.dataset.bookTheme).toBe('sakura')
    openManage()
    expect(screen.queryByLabelText('新規冊子の名前')).toBeNull()
    const input = screen.getByLabelText('冊子の名前')
    fireEvent.change(input, { target: { value: '編集中' } })
    fireEvent.click(screen.getByRole('radio', { name: '青空' }))
    expect(input.value).toBe('編集中')
    expect(section.dataset.bookTheme).toBe('sky')
    expect(JSON.parse(localStorage.getItem(SCRAPBOOKS_STORAGE_KEY)).at(-1).theme).toBe('sky')
    selectBook('all')
    expect(section.dataset.bookTheme).toBe('natural')
  })

  it('作成をキャンセルすると入力内容とテーマを破棄する', () => {
    renderSection()
    openCreate()
    fireEvent.click(screen.getByRole('radio', { name: '新緑' }))
    fireEvent.click(screen.getByRole('button', { name: 'キャンセル' }))
    openCreate()
    expect(screen.getByRole('radio', { name: 'ナチュラル' }).checked).toBe(true)
    expect(bookSelect().value).toBe('all')
  })

  // (ピースH) ブック数の上限（デフォルト含む 100 冊）
  it('上限（100冊）に達しているとき、作成はできず上限の案内が出る', () => {
    // デフォルト＋99冊のブックをシード（合計100冊）
    const books = [{ id: 'default', name: 'デフォルト', createdAt: null }]
    for (let i = 1; i < 100; i += 1) {
      books.push({ id: `sb_${String(i).padStart(3, '0')}`, name: `冊子${i}`, createdAt: null })
    }
    seedBooks(books)
    seedMemos([makeItem()])
    renderSection()

    openCreate()

    // 作成の入力欄・ボタンが disabled
    const createInput = screen.getByLabelText('新規冊子の名前')
    expect(createInput.disabled).toBe(true)
    expect(screen.getByRole('button', { name: '作成' }).disabled).toBe(true)

    // 上限の案内が表示される
    expect(screen.getByText(/冊子の上限（100冊）に達しているため/)).toBeTruthy()

    // 作成できない（ブック数は100冊のまま）
    fireEvent.change(createInput, { target: { value: 'もう一冊' } })
    expect(JSON.parse(localStorage.getItem(SCRAPBOOKS_STORAGE_KEY))).toHaveLength(100)
  })

  it('名前を変更: 選択中のブックの名前が変更され、選択状態はそのまま維持される', () => {
    seedBooks([{ id: 'sb_cafe', name: 'カフェ' }])
    seedMemos([makeItem({ bookId: 'sb_cafe' })])
    renderSection()

    // 「カフェ」を選択してからフォームを開く（入力欄に現行名が入る）
    selectBook('sb_cafe')
    openManage()

    const renameInput = screen.getByLabelText('冊子の名前')
    expect(renameInput.value).toBe('カフェ')

    fireEvent.change(renameInput, { target: { value: 'コーヒー' } })
    fireEvent.click(screen.getByRole('button', { name: '変更' }))

    // 名前が変わり、選択状態（sb_cafe）は維持される
    expect(optionTexts()).toEqual(['すべての冊子', 'コーヒー', 'デフォルト'])
    expect(bookSelect().value).toBe('sb_cafe')
    // localStorage に反映される
    const books = JSON.parse(localStorage.getItem(SCRAPBOOKS_STORAGE_KEY))
    expect(books.find((b) => b.id === 'sb_cafe').name).toBe('コーヒー')
  })

  it('冊子名の保存失敗時は元の名前と入力を保ち、再試行後に変更を知らせる', () => {
    renderSection()
    selectBook('default')
    openManage()
    const input = screen.getByLabelText('冊子の名前')
    const change = screen.getByRole('button', { name: '変更' })
    expect(change.disabled).toBe(true)
    fireEvent.change(input, { target: { value: '散歩' } })
    const failure = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota') })
    fireEvent.click(change)
    failure.mockRestore()
    expect(screen.getByText(/冊子名を保存できませんでした/)).toBeTruthy()
    expect(bookSelect().textContent).toContain('デフォルト')
    expect(input.value).toBe('散歩')
    fireEvent.click(change)
    expect(screen.getByText(/冊子名を「散歩」に変更しました/)).toBeTruthy()
    expect(change.disabled).toBe(true)
    fireEvent.change(input, { target: { value: '散歩道' } })
    expect(screen.queryByText(/冊子名を「散歩」に変更しました/)).toBeNull()
  })

  it('名前を変更: 「すべて」選択中は名前変更の欄が出ない', () => {
    seedBooks([{ id: 'sb_cafe', name: 'カフェ' }])
    seedMemos([makeItem({ bookId: 'sb_cafe' })])
    renderSection()

    selectBook('all')
    expect(screen.queryByLabelText('冊子の名前')).toBeNull()
    expect(screen.queryByRole('button', { name: '変更' })).toBeNull()
    expect(screen.queryByText(/名前を変更/)).toBeNull()
  })

  it('削除: 確認モーダルで実行すると、そのブックのメモは「デフォルト」へ移動しブックが消える', async () => {
    seedBooks([{ id: 'sb_cafe', name: 'カフェ' }])
    seedMemos([
      makeItem({ bookId: 'sb_cafe' }),
      makeItem({ id: 1002, bookId: 'sb_cafe', name: 'カフェ二号店', tags: { name: 'カフェ二号店', amenity: 'cafe' } }),
      makeItem({ id: 1003, name: 'デフォメモ店', tags: { name: 'デフォメモ店' } }),
    ])
    renderSection()

    // 「カフェ」を選択してフォームを開く
    selectBook('sb_cafe')
    openManage()

    // 削除ボタン: 確認モーダルが出る（まだ削除されない）
    fireEvent.click(screen.getByRole('button', { name: '「カフェ」を削除' }))
    const dialog = screen.getByRole('dialog')
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(within(dialog).getByText('『カフェ』を削除しますか？メモ2件が「デフォルト」へ移動します。')).toBeTruthy()
    expect(bookSelect().value).toBe('sb_cafe')

    // モーダルの「削除する」で実行
    fireEvent.click(within(dialog).getByRole('button', { name: '削除する' }))
    await waitFor(() => {
      expect(optionTexts()).toEqual(['すべての冊子', 'デフォルト'])
    })

    // メモは「デフォルト」へ移動された（localStorage を直接検証）
    const items = JSON.parse(localStorage.getItem(MEMOCHO_STORAGE_KEY))
    const moved = items.filter((it) => [1001, 1002].includes(it.id))
    expect(moved).toHaveLength(2)
    for (const it of moved) {
      expect(it.bookId).toBe('default')
    }
    // ブックは削除され、選択は「すべて」に戻っている
    const books = JSON.parse(localStorage.getItem(SCRAPBOOKS_STORAGE_KEY))
    expect(books.some((b) => b.id === 'sb_cafe')).toBe(false)
    expect(localStorage.getItem(BOOK_FILTER_KEY)).toBe('all')
    // 3件とも表示される
    expect(screen.getByText('3件')).toBeTruthy()
  })

  it('削除: 「キャンセル」で確認を解除でき、何も削除されない', () => {
    seedBooks([{ id: 'sb_cafe', name: 'カフェ' }])
    seedMemos([makeItem({ bookId: 'sb_cafe' })])
    renderSection()

    selectBook('sb_cafe')
    openManage()
    fireEvent.click(screen.getByRole('button', { name: '「カフェ」を削除' }))
    expect(screen.getByRole('dialog')).toBeTruthy()

    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'キャンセル' }))

    // モーダルが消え、ブックと選択はそのまま
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByText(/を削除しますか？/)).toBeNull()
    expect(bookSelect().value).toBe('sb_cafe')
    const books = JSON.parse(localStorage.getItem(SCRAPBOOKS_STORAGE_KEY))
    expect(books.some((b) => b.id === 'sb_cafe')).toBe(true)
  })

  it('削除: 「デフォルト」は削除できない（案内文が表示される）', () => {
    seedMemos([makeItem()])
    renderSection()

    // 「デフォルト」を選択してフォームを開く
    selectBook('default')
    openManage()

    expect(screen.getByText('「デフォルト」は削除できません（名前変更はできます）。')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /を削除/ })).toBeNull()
  })

  it('削除: 「すべて」選択中は削除の欄が出ない', () => {
    seedBooks([{ id: 'sb_cafe', name: 'カフェ' }])
    seedMemos([makeItem({ bookId: 'sb_cafe' })])
    renderSection()

    openManage()
    expect(screen.queryByRole('button', { name: /を削除/ })).toBeNull()
    expect(screen.queryByText('削除')).toBeNull()
  })

  it('すべての冊子から編集を開き、編集画面のまま対象を切り替えられる', () => {
    seedBooks([{ id: 'sb_cafe', name: 'カフェ' }])
    renderSection()
    openManage('sb_cafe')
    expect(screen.getByLabelText('冊子の名前').value).toBe('カフェ')
    selectBook('default')
    expect(screen.getByLabelText('冊子の名前').value).toBe('デフォルト')
  })

  it('冊子一覧から編集を開いて閉じられる', () => {
    seedMemos([makeItem()])
    renderSection()
    selectBook('default')
    openManage()
    expect(screen.getByLabelText('冊子の名前')).toBeTruthy()
    closeManage()
    expect(screen.queryByLabelText('冊子の名前')).toBeNull()
  })

  // (suggest-overlay) 冊子選択ドロップダウンも DOM に挿入して下を押し下げず
  // その上に重ねて表示する（ユーザー指示 2026-12-16）
  it('冊子一覧は開くと絶対配置で重ねる（フローティング・ボタン行の下にオーバーレイ表示）', () => {
    seedMemos([makeItem()])
    renderSection()

    // 閉じているときは一覧はない（フローティング枠も存在しない）
    expect(screen.queryByRole('group', { name: '冊子一覧' })).toBeNull()

    fireEvent.click(bookSelect())
    const list = screen.getByRole('group', { name: '冊子一覧' })
    // BookPickerList の floating モード: 絶対配置で入力欄（ボタン行）の下に重ねる
    const panel = list.closest('.memo-book-options')
    expect(panel.className).toContain('absolute')
    expect(panel.className).toContain('top-full')
    // アンカー（ボタン行）は相対配置＋開いている間は手前面（z-30）
    const anchor = panel.parentElement
    expect(anchor.className).toContain('relative')
    expect(anchor.className).toContain('z-30')
    // 候補が多い場合は一覧内でスクロールできる（最大高さ）
    expect(list.className).toContain('max-h-')
    expect(list.className).toContain('overflow-y-auto')
    // 不透明な背景（候補が読み取れる）
    expect(panel.className).toContain('bg-white')

    // 閉導入（ボタン再押下で閉じ、z-30 が外れる。既存の操作を壊さない）
    fireEvent.click(bookSelect())
    expect(screen.queryByRole('group', { name: '冊子一覧' })).toBeNull()
    expect(bookSelect().closest('.relative').className).not.toContain('z-30')
  })
})

describe('公開設定（CMM への公開）', () => {
  it('公開ブックはセレクトのラベルに「（公開）」が付く', () => {
    seedBooks([
      { id: 'sb_cafe', name: 'カフェ', public: true },
      { id: 'sb_park', name: '公園' },
    ])
    seedMemos([makeItem()])
    renderSection()

    expect(optionTexts()).toEqual(['すべての冊子', 'カフェ（公開）', 'デフォルト', '公園'])
  })

  it('公開設定: 非公開ブックは「公開」を選ぶと公開される', () => {
    seedBooks([{ id: 'sb_cafe', name: 'カフェ' }])
    seedMemos([makeItem({ bookId: 'sb_cafe' })])
    renderSection()

    selectBook('sb_cafe')
    openShare()

    // 現在非公開なので「公開」が出る
    expect(screen.getByRole('radio', { name: '公開', checked: false })).toBeTruthy()
    expect(screen.getByRole('radio', { name: '非公開', checked: true })).toBeTruthy()

    fireEvent.click(screen.getByRole('radio', { name: '公開' }))

    // public: true が保存され、ラベルに「（公開）」が付く。フォームは開いたまま
    // ボタンラベルが現在状態を示すように切り替わる
    const books = JSON.parse(localStorage.getItem(SCRAPBOOKS_STORAGE_KEY))
    expect(books.find((b) => b.id === 'sb_cafe').public).toBe(true)
    expect(optionTexts()).toEqual(['すべての冊子', 'カフェ（公開）', 'デフォルト'])
    expect(bookSelect().value).toBe('sb_cafe') // 選択状態は維持される
    expect(screen.getByRole('radio', { name: '非公開', checked: false })).toBeTruthy()
  })

  it('公開設定: 公開ブックは「非公開」を選ぶと非公開になる', () => {
    seedBooks([{ id: 'sb_cafe', name: 'カフェ', public: true }])
    seedMemos([makeItem({ bookId: 'sb_cafe' })])
    renderSection()

    selectBook('sb_cafe')
    openShare()

    expect(screen.getByRole('radio', { name: '非公開', checked: false })).toBeTruthy()
    expect(screen.getByRole('radio', { name: '公開', checked: true })).toBeTruthy()

    fireEvent.click(screen.getByRole('radio', { name: '非公開' }))

    const books = JSON.parse(localStorage.getItem(SCRAPBOOKS_STORAGE_KEY))
    expect(books.find((b) => b.id === 'sb_cafe').public).toBe(false)
    expect(optionTexts()).toEqual(['すべての冊子', 'カフェ', 'デフォルト'])
    expect(screen.getByRole('radio', { name: '公開', checked: false })).toBeTruthy()
  })

  it('公開設定: 「デフォルト」ブックも公開設定を変更できる', () => {
    seedMemos([makeItem()])
    renderSection()

    selectBook('default')
    openShare()

    fireEvent.click(screen.getByRole('radio', { name: '公開' }))

    const books = JSON.parse(localStorage.getItem(SCRAPBOOKS_STORAGE_KEY))
    expect(books.find((b) => b.id === 'default').public).toBe(true)
    expect(optionTexts()).toEqual(['すべての冊子', 'デフォルト（公開）'])
    expect(bookSelect().value).toBe('default')
  })

  it('公開設定: 「すべて」選択中は公開設定の欄が出ない', () => {
    seedBooks([{ id: 'sb_cafe', name: 'カフェ' }])
    seedMemos([makeItem({ bookId: 'sb_cafe' })])
    renderSection()

    openShare()

    // 冊子の選択を案内し、公開設定などのブック対象の欄は出ない
    expect(screen.getByText('公開設定を変更するには冊子を選んでください。')).toBeTruthy()
    expect(screen.queryByRole('radiogroup', { name: '公開設定' })).toBeNull()
    expect(screen.queryByRole('radio', { name: '公開' })).toBeNull()
    expect(screen.queryByRole('radio', { name: '非公開' })).toBeNull()
  })

  it('新規作成したブックは非公開（public: false）で作られる', () => {
    seedMemos([makeItem()])
    renderSection()

    openCreate()
    fireEvent.change(screen.getByLabelText('新規冊子の名前'), { target: { value: '桜' } })
    fireEvent.click(screen.getByRole('button', { name: '作成' }))

    const books = JSON.parse(localStorage.getItem(SCRAPBOOKS_STORAGE_KEY))
    expect(books.find((b) => b.name === '桜').public).toBe(false)
    expect(optionTexts()).toEqual(['すべての冊子', 'デフォルト', '桜'])
  })
})

describe('別の冊子へ移動（チェック＋移動先指定）', () => {
  const enterEditMode = () => {
    fireEvent.click(screen.getByRole('button', { name: '選択' }))
  }
  const check = (name) => fireEvent.click(screen.getByRole('checkbox', { name: `${name}を移動・削除対象に選ぶ` }))
  const openMove = () => fireEvent.click(screen.getByRole('button', { name: '選択を冊子へ移動' }))
  const moveTo = (bookId) => {
    if (!screen.queryByRole('combobox', { name: '移動先の冊子' })) openMove()
    fireEvent.change(screen.getByRole('combobox', { name: '移動先の冊子' }), { target: { value: bookId } })
    fireEvent.click(screen.getByRole('button', { name: '移動する' }))
  }

  it('選択中はカードとチェック欄のどちらでも一度だけ切り替わり、解除後に地図操作が戻る', () => {
    seedMemos([makeItem()])
    renderSection()
    enterEditMode()
    const box = screen.getByRole('checkbox', { name: /移動・削除対象/ })
    expect(screen.queryByRole('button', { name: /を地図で選択/ })).toBeNull()
    fireEvent.click(screen.getByText('テスト珈琲店'))
    expect(box.checked).toBe(true)
    fireEvent.click(box.closest('label'))
    expect(box.checked).toBe(false)
    fireEvent.click(box)
    expect(box.checked).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: '施設情報' }))
    expect(box.checked).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: '選択' }))
    expect(screen.getByRole('button', { name: /を地図で選択/ })).toBeTruthy()
  })

  it('冊子の管理フォーム外のカード一覧直前から移動モードを開始できる', () => {
    seedMemos([makeItem()])
    renderSection()

    const editButton = screen.getByRole('button', { name: '選択' })

    // 管理フォームを開いても、その中に移動モードのボタンは入っていない
    // （「別の冊子へ移動」はフォーム外のカード一覧側にある）
    selectBook('default')
    openManage()
    expect(screen.getByLabelText('冊子の名前')).toBeTruthy()
    const manageBlock = bookSelect().parentElement
    expect(within(manageBlock).queryByRole('button', { name: '選択' })).toBeNull()
    closeManage()

    fireEvent.click(editButton)
    expect(screen.getByRole('checkbox', { name: 'テスト珈琲店を移動・削除対象に選ぶ' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '選択' }).getAttribute('aria-expanded')).toBe('true')
    expect(screen.queryByRole('combobox', { name: '移動先の冊子' })).toBeNull()
  })

  it('全て選択は表示中の冊子の施設だけを選び、全て解除しても選択モードは続く', () => {
    seedBooks([{ id: 'sb_cafe', name: 'カフェ' }])
    seedMemos([makeItem(), makeItem({ id: 2345, bookId: 'sb_cafe' })])
    renderSection()
    selectBook('default')
    enterEditMode()

    fireEvent.click(screen.getByRole('button', { name: '全て選択' }))
    const checkbox = screen.getByRole('checkbox', { name: /を移動・削除対象に選ぶ/ })
    expect(checkbox.checked).toBe(true)
    expect(screen.getByText('1件選択中')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '全て解除' }))
    expect(checkbox.checked).toBe(false)
    expect(screen.getByText('0件選択中')).toBeTruthy()
    expect(screen.getByRole('button', { name: '選択' }).getAttribute('aria-expanded')).toBe('true')
  })

  it('移動モード中も冊子の管理フォームを開閉でき、ボタンから終了できる', () => {
    seedMemos([makeItem()])
    renderSection()

    enterEditMode()
    selectBook('default')
    openManage()
    expect(screen.getByLabelText('冊子の名前')).toBeTruthy()
    closeManage()

    fireEvent.click(screen.getByRole('button', { name: '選択' }))
    expect(screen.getByRole('button', { name: '選択' }).getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('checkbox', { name: /を移動・削除対象に選ぶ/ })).toBeNull()
  })

  it('モード OFF のときはカードにチェックボックスは出ない', () => {
    seedBooks([{ id: 'sb_cafe', name: 'カフェ' }])
    seedMemos([makeItem({ bookId: 'sb_cafe' })])
    renderSection()

    expect(screen.queryByRole('checkbox', { name: /を移動・削除対象に選ぶ/ })).toBeNull()
  })

  it('移動先でも同じグループ内の冊子を名前順に選べる', () => {
    seedBooks([
      { id: 'sb_b', name: '大阪/B' },
      { id: 'sb_a', name: '大阪\\A' },
    ])
    seedMemos([makeItem()])
    renderSection()
    enterEditMode()
    check('テスト珈琲店')
    expect(screen.queryByRole('combobox', { name: '移動先の冊子' })).toBeNull()
    openMove()
    const destination = screen.getByRole('combobox', { name: '移動先の冊子' })
    const group = within(destination).getByRole('group', { name: '大阪' })
    expect(within(group).getAllByRole('option').map(option => option.value)).toEqual(['sb_a', 'sb_b'])
    moveTo('sb_a')
    expect(JSON.parse(localStorage.getItem(MEMOCHO_STORAGE_KEY))[0].bookId).toBe('sb_a')
  })

  it('確認をキャンセルでき、削除確定時は選んだ冊子の施設だけをごみ箱に移す', () => {
    seedBooks([{ id: 'sb_cafe', name: 'カフェ' }])
    seedMemos([
      makeItem({ bookId: 'default' }),
      makeItem({ bookId: 'sb_cafe' }),
      makeItem({ id: 1002, bookId: 'sb_cafe', name: '二号店' }),
    ])
    renderSection()
    enterEditMode()
    fireEvent.click(screen.getAllByRole('checkbox', { name: /テスト珈琲店を移動・削除/ })[0])
    check('二号店')
    const click = name => fireEvent.click(screen.getByRole('button', { name }))
    click('選択を冊子から削除')
    expect(screen.getByText('選択した2件をごみ箱に移動しますか？')).toBeTruthy()
    click('キャンセル')
    expect(screen.getByText('2件選択中')).toBeTruthy()
    click('選択を冊子から削除')
    click('削除する')
    const items = JSON.parse(localStorage.getItem(MEMOCHO_STORAGE_KEY))
    expect(items.filter(item => item.deletedAt)).toHaveLength(2)
    expect(items.filter(item => !item.deletedAt).map(item => item.id)).toEqual([items[0].id])
    expect(screen.getByText('0件選択中')).toBeTruthy()
  })

  it('チェックしたメモを指定の冊子へまとめて移動できる', () => {
    seedBooks([
      { id: 'sb_cafe', name: 'カフェ' },
      { id: 'sb_park', name: '公園' },
    ])
    seedMemos([
      makeItem({ bookId: 'sb_cafe' }),
      makeItem({ id: 1002, bookId: 'sb_cafe', name: 'カフェ二号店', tags: { name: 'カフェ二号店', amenity: 'cafe' } }),
      makeItem({ id: 1003, bookId: 'sb_cafe', name: '残す店', tags: { name: '残す店', amenity: 'cafe' } }),
    ])
    renderSection()

    enterEditMode()
    check('テスト珈琲店')
    check('カフェ二号店')
    expect(screen.getByText('2件選択中')).toBeTruthy()
    moveTo('sb_park')

    const items = JSON.parse(localStorage.getItem(MEMOCHO_STORAGE_KEY))
    expect(items.filter((it) => it.bookId === 'sb_park')).toHaveLength(2)
    expect(items.filter((it) => it.bookId === 'sb_cafe')).toHaveLength(1)
    expect(screen.getByRole('status').textContent).toContain('2件を「公園」へ移動しました')
    // 移動後は選択が解除される
    expect(screen.getByText('0件選択中')).toBeTruthy()
  })

  it('特定ブック表示中に移動すると、カードはその場で一覧から消える', () => {
    seedBooks([
      { id: 'sb_cafe', name: 'カフェ' },
      { id: 'sb_park', name: '公園' },
    ])
    seedMemos([
      makeItem({ bookId: 'sb_cafe' }),
      makeItem({ id: 1002, bookId: 'sb_cafe', name: 'カフェ二号店', tags: { name: 'カフェ二号店', amenity: 'cafe' } }),
    ])
    renderSection()

    selectBook('sb_cafe')
    enterEditMode()
    check('テスト珈琲店')
    moveTo('sb_park')

    expect(screen.queryByRole('heading', { name: 'テスト珈琲店' })).toBeNull()
    expect(screen.getByRole('heading', { name: 'カフェ二号店' })).toBeTruthy()
  })

  it('移動先に同じ施設があるものは移動せず、件数を知らせる', () => {
    seedBooks([
      { id: 'sb_cafe', name: 'カフェ' },
      { id: 'sb_park', name: '公園' },
    ])
    seedMemos([
      makeItem({ bookId: 'sb_cafe' }),
      makeItem({ bookId: 'sb_park' }),
    ])
    renderSection()

    enterEditMode()
    const boxes = screen.getAllByRole('checkbox', { name: 'テスト珈琲店を移動・削除対象に選ぶ' })
    fireEvent.click(boxes[0])
    moveTo('sb_park')

    expect(screen.getByRole('status').textContent).toContain('1件は移動先に同じ施設があるか')
    const items = JSON.parse(localStorage.getItem(MEMOCHO_STORAGE_KEY))
    expect(items.filter((it) => it.bookId === 'sb_cafe')).toHaveLength(1)
    expect(items.filter((it) => it.bookId === 'sb_park')).toHaveLength(1)
  })

  it('「すべて」表示で同じ施設が2冊子に並ぶとき、一方のメモ編集が他方に影響しない', () => {
    seedBooks([
      { id: 'sb_cafe', name: 'カフェ' },
      { id: 'sb_park', name: '公園' },
    ])
    seedMemos([
      makeItem({ bookId: 'sb_cafe', memo: 'メモA' }),
      makeItem({ bookId: 'sb_park', memo: 'メモB' }),
    ])
    renderSection()

    // 同じ施設が2冊子に並ぶ。メモテキストで1つのカードを選んで編集する
    const memos = screen.getAllByLabelText('テスト珈琲店のメモ')
    const memoA = memos.find((el) => el.textContent === 'メモA')
    expect(memoA).toBeTruthy()
    fireEvent.click(memoA)
    const textarea = screen.getAllByLabelText('テスト珈琲店のメモ')
      .find((el) => el.tagName === 'TEXTAREA')
    expect(textarea).toBeTruthy()
    fireEvent.change(textarea, { target: { value: 'メモA2' } })
    fireEvent.blur(textarea)

    const items = JSON.parse(localStorage.getItem(MEMOCHO_STORAGE_KEY))
    const cafe = items.find((it) => it.bookId === 'sb_cafe')
    const park = items.find((it) => it.bookId === 'sb_park')
    expect(cafe.memo).toBe('メモA2')
    expect(park.memo).toBe('メモB')
  })

  it('「すべて」表示で同じ施設が2冊子に並ぶとき、一方の削除が他方に影響しない', () => {
    seedBooks([
      { id: 'sb_cafe', name: 'カフェ' },
      { id: 'sb_park', name: '公園' },
    ])
    seedMemos([
      makeItem({ bookId: 'sb_cafe', memo: 'メモA' }),
      makeItem({ bookId: 'sb_park', memo: 'メモB' }),
    ])
    renderSection()

    // カードは複合キーで区別される。カフェ側のカードを削除する（2段階確認）
    const cafeCard = document.getElementById('memocho-card-sb_cafe/node/1001')
    expect(cafeCard).toBeTruthy()
    fireEvent.click(cafeCard.querySelector('button[aria-label*="スクラップブックから削除"]'))
    const cafeCard2 = document.getElementById('memocho-card-sb_cafe/node/1001')
    const confirmDeleteBtn = Array.from(cafeCard2.querySelectorAll('button'))
      .find((b) => b.textContent.trim() === '削除')
    fireEvent.click(confirmDeleteBtn)

    const items = JSON.parse(localStorage.getItem(MEMOCHO_STORAGE_KEY))
    const cafe = items.find((it) => it.bookId === 'sb_cafe')
    const park = items.find((it) => it.bookId === 'sb_park')
    // cafe だけごみ箱へ移動、park はそのまま
    expect(cafe.deletedAt).toBeTruthy()
    expect(park.deletedAt).toBeUndefined()
    // パーク側のカードは一覧に残る
    expect(document.getElementById('memocho-card-sb_park/node/1001')).toBeTruthy()
  })
})

describe('冊子バーの操作行と注記行', () => {
  // (sync-button-scrapbook) 同期ボタン（公開地図へ反映）は操作行（冊子セレクトの並び）へ
  // 移動。URLコピー・公開マップを開くなど冊子固有のものは共有メニューに残る
  it('公開地図へ反映は操作行にあり、URLコピー・公開マップを開くは共有メニューにまとまる', () => {
    seedBooks([{ id: 'sb_cafe', name: 'カフェ', public: true }])
    seedMemos([makeItem({ bookId: 'sb_cafe' })])
    renderSection()
    fireEvent.click(screen.getByRole('button', { name: '共有' }))
    selectBook('sb_cafe')

    const select = bookSelect()
    const sync = screen.getByRole('button', { name: '公開地図へ反映' })
    // 同期ボタンは操作行（冊子セレクトと同じ行）の既存ボタンと同じ見た目（w-12 の memo-tool）
    expect(select.parentElement.contains(sync)).toBe(true)
    expect(sync.classList.contains('memo-tool')).toBe(true)
    expect(sync.classList.contains('w-12')).toBe(true)
    expect(sync.querySelector('svg')).toBeTruthy()
    const copy = screen.getByRole('button', { name: '公開マップのURLをコピー' })
    const open = screen.getByRole('button', { name: '自分の公開マップを開く' })
    expect(select.parentElement.contains(copy)).toBe(false)
    expect(select.parentElement.contains(open)).toBe(false)
    for (const button of [copy, open]) {
      expect(button.textContent).toBe(button.getAttribute('aria-label'))
      expect(button.querySelector('svg')).toBeTruthy()
      expect(button.classList.contains('memo-tool')).toBe(true)
    }
    const notes = screen.getByText('公開設定済み').parentElement
    expect(notes.contains(screen.getByText('未同期'))).toBe(true)
    expect(notes.classList.contains('text-[11px]')).toBe(true)
  })
})

describe('同期・公開系ボタンの有効条件（新仕様）', () => {
  it('他に公開冊子があっても非公開冊子では共有操作を隠す（同期ボタンは全公開冊子対象で常に有効）', () => {
    seedBooks([
      { id: 'sb_cafe', name: 'カフェ', public: true },
      { id: 'sb_park', name: '公園', public: false },
    ])
    seedMemos([makeItem()])
    renderSection()
    fireEvent.click(screen.getByRole('button', { name: '共有' }))

    selectBook('sb_park')

    // 同期は全公開冊子が対象なので、非公開冊子を選択中でも操作行のボタンは有効のまま
    expect(screen.getByRole('button', { name: '公開地図へ反映' }).disabled).toBe(false)
    expect(screen.queryByRole('button', { name: '公開マップのURLをコピー' })).toBeNull()
    expect(screen.queryByRole('button', { name: '自分の公開マップを開く' })).toBeNull()
    expect(screen.queryByText('公開冊子がありません')).toBeNull()
  })

  it('公開冊子があり「すべて」選択中でも「公開地図へ反映」とURLコピー・公開マップを開くは有効', () => {
    seedBooks([
      { id: 'sb_cafe', name: 'カフェ', public: true },
      { id: 'sb_park', name: '公園', public: false },
    ])
    seedMemos([makeItem()])
    renderSection()
    fireEvent.click(screen.getByRole('button', { name: '共有' }))

    // 既定は「すべて」選択
    expect(bookSelect().value).toBe('all')
    expect(screen.getByRole('button', { name: '公開地図へ反映' }).disabled).toBe(false)
    expect(screen.getByRole('button', { name: '公開マップのURLをコピー' }).disabled).toBe(false)
    expect(screen.getByRole('button', { name: '自分の公開マップを開く' }).disabled).toBe(false)
    expect(screen.queryByText('公開冊子がありません')).toBeNull()
  })

  it('公開冊子がゼロのとき「公開地図へ反映」は無効化され、「公開冊子がありません」の注記が出る', () => {
    seedBooks([{ id: 'sb_cafe', name: 'カフェ', public: false }])
    seedMemos([makeItem({ bookId: 'sb_cafe' })])
    renderSection()
    fireEvent.click(screen.getByRole('button', { name: '共有' }))

    // 操作行の同期ボタンは常に存在し、公開冊子が無ければ無効（sync-button-scrapbook）
    expect(screen.getByRole('button', { name: '公開地図へ反映' }).disabled).toBe(true)
    selectBook('sb_cafe')
    expect(screen.getByText('公開冊子がありません')).toBeTruthy()
    expect(screen.getByRole('button', { name: '公開地図へ反映' }).disabled).toBe(true)
  })

  it('共有から公開設定を開き、冊子を公開設定にすると反映できる', () => {
    seedBooks([{ id: 'sb_cafe', name: 'カフェ', public: false }])
    seedMemos([makeItem({ bookId: 'sb_cafe' })])
    renderSection()
    selectBook('sb_cafe')
    fireEvent.click(screen.getByRole('button', { name: '共有' }))
    fireEvent.click(screen.getByRole('radio', { name: '公開' }))
    // (unsynced-indicator) 公開切替は「未同期の変更」にあたるため、同期ボタンに
    // 未同期である旨の aria-label が付き、表示は従来どおり有効のまま
    expect(screen.getByRole('button', { name: '未同期の変更があります。公開地図へ反映' }).disabled).toBe(false)
  })

  it('公開冊子を選択中は両ボタンとも有効で、注記は出ない', () => {
    seedBooks([{ id: 'sb_cafe', name: 'カフェ', public: true }])
    seedMemos([makeItem({ bookId: 'sb_cafe' })])
    renderSection()
    fireEvent.click(screen.getByRole('button', { name: '共有' }))

    selectBook('sb_cafe')

    expect(screen.getByRole('button', { name: '公開地図へ反映' }).disabled).toBe(false)
    expect(screen.getByRole('button', { name: '公開マップのURLをコピー' }).disabled).toBe(false)
    expect(screen.queryByText('公開冊子がありません')).toBeNull()
  })

  it('公開冊子がゼロでも「最終: ...」の同期時刻表示はそのまま残る', () => {
    localStorage.setItem(CMM_LAST_SYNC_KEY, JSON.stringify('2026-01-18T14:32:00Z'))
    seedBooks([{ id: 'sb_cafe', name: 'カフェ', public: false }])
    seedMemos([makeItem({ bookId: 'sb_cafe' })])
    renderSection()
    fireEvent.click(screen.getByRole('button', { name: '共有' }))

    selectBook('sb_cafe')

    expect(screen.getByRole('button', { name: '公開地図へ反映' }).disabled).toBe(true)
    expect(screen.getByText(/最終: \d{4}\/\d{2}\/\d{2} \d{2}:\d{2}/)).toBeTruthy()
  })
})

describe('公開状態の説明と表示（U3）', () => {
  it('非公開の冊子を選択中なら「非公開」の状態表示が出る', () => {
    seedBooks([{ id: 'sb_cafe', name: 'カフェ', public: false }])
    seedMemos([makeItem({ bookId: 'sb_cafe' })])
    renderSection()
    openShare()

    selectBook('sb_cafe')

    expect(screen.getByRole('radio', { name: '非公開', checked: true })).toBeTruthy()
    expect(screen.queryByText('公開設定済み')).toBeNull()
  })

  it('公開設定済みの冊子を選択中なら「公開設定済み」の状態表示が出る', () => {
    seedBooks([{ id: 'sb_cafe', name: 'カフェ', public: true }])
    seedMemos([makeItem({ bookId: 'sb_cafe' })])
    renderSection()
    openShare()

    selectBook('sb_cafe')

    expect(screen.getByText('公開設定済み')).toBeTruthy()
    expect(screen.getByRole('radio', { name: '非公開', checked: false })).toBeTruthy()
  })

  it('「すべて」選択中は冊子単位の状態表示は出ない', () => {
    seedBooks([
      { id: 'sb_cafe', name: 'カフェ', public: true },
      { id: 'sb_park', name: '公園', public: false },
    ])
    seedMemos([makeItem()])
    renderSection()
    openShare()

    selectBook('all')

    expect(screen.queryByText('非公開')).toBeNull()
    expect(screen.queryByText('公開設定済み')).toBeNull()
  })

  it('公開設定には「公開設定だけでは公開されない」の注記が出る', () => {
    seedBooks([{ id: 'sb_cafe', name: 'カフェ', public: true }])
    seedMemos([makeItem({ bookId: 'sb_cafe' })])
    renderSection()

    selectBook('sb_cafe')
    openShare()

    expect(
      screen.getByText('公開設定だけでは公開されません。「公開地図へ反映」を実行すると公開マップに反映されます。')
    ).toBeTruthy()
  })

  it('非公開の冊子では「非公開にしても…」の取り下げ説明の注記が出る', () => {
    localStorage.setItem(CMM_LAST_SYNC_KEY, JSON.stringify('2026-01-18T14:32:00Z'))
    seedBooks([{ id: 'sb_cafe', name: 'カフェ', public: false }])
    seedMemos([makeItem({ bookId: 'sb_cafe' })])
    renderSection()

    selectBook('sb_cafe')
    openShare()

    expect(
      screen.getByText('以前に公開した内容は、取り下げるまで公開マップに残ります。')
    ).toBeTruthy()
  })

  it('公開の冊子では「非公開にしても…」の取り下げ説明の注記は出ない', () => {
    seedBooks([{ id: 'sb_cafe', name: 'カフェ', public: true }])
    seedMemos([makeItem({ bookId: 'sb_cafe' })])
    renderSection()

    selectBook('sb_cafe')
    openShare()

    expect(
      screen.queryByText('以前に公開した内容は、取り下げるまで公開マップに残ります。')
    ).toBeNull()
    // 公開状態なので「非公開」が未選択
    expect(screen.getByRole('radio', { name: '非公開', checked: false })).toBeTruthy()
  })

  it('「非公開」で切り替えると、フォーム内で取り下げ説明の注記が出る', () => {
    localStorage.setItem(CMM_LAST_SYNC_KEY, JSON.stringify('2026-01-18T14:32:00Z'))
    seedBooks([{ id: 'sb_cafe', name: 'カフェ', public: true }])
    seedMemos([makeItem({ bookId: 'sb_cafe' })])
    renderSection()

    selectBook('sb_cafe')
    openShare()
    fireEvent.click(screen.getByRole('radio', { name: '非公開' }))

    // 切り替えで非公開になる（フォームは開いたまま）
    const books = JSON.parse(localStorage.getItem(SCRAPBOOKS_STORAGE_KEY))
    expect(books.find((b) => b.id === 'sb_cafe').public).toBe(false)
    expect(screen.getByRole('radio', { name: '公開', checked: false })).toBeTruthy()

    // 非公開になったので、取り下げ説明の注記がすぐに出る
    expect(
      screen.getByText('以前に公開した内容は、取り下げるまで公開マップに残ります。')
    ).toBeTruthy()
  })
})
