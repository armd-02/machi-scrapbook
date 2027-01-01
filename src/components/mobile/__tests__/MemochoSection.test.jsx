// @vitest-environment jsdom
/**
 * (スクラップブック 第3ピース) MemochoSection のテスト
 * - 0件のときは案内文が出る（#79 で☰メニューはヘッダーの HeaderMenu に
 *   統一されたため、セクション内にメニューボタン・ファイル入力は無い）
 * - localStorage の保存データが一覧に表示される（メモ欄の初期値含む）
 * - メモ欄: 未編集中は表示モード（改行保持・http(s):// URL リンク化、空メモは
 *   「メモを追加」の案内表示）、タップで編集モード（複数行 textarea・現在の値から
 *   開始・自動フォーカス）に切替し、フォーカスを外すと確定（setMemo）して表示モードに戻る
 * - 表示モード: リンクタップで詳細シートが開かない・編集モードに切替しない（stopPropagation）
 * - 星5つの評価行: タップで設定・現在の星で解除、状態は aria-pressed
 * - カードの✕は2段階確認＋論理削除（deletedAt 付けてごみ箱へ移動）
 * - ごみ箱ビュー（view='trash'）: 削除日時・復元・完全に削除（2段階確認）・
 *   ごみ箱を空にする（2段階確認）・一覧に戻る
 * - 施設情報や地図サムネイルのタップでメモマップ上の施設を選択する
 *   （情報行のタップでは詳細は開かない）
 * - 地図サムネイルの生成・表示
 *
 * 書き出し（JSON/CSV）・読み込み・全消去（2段階確認）のテストは、#79 で
 * ヘッダーメニューに集約されたため HeaderMenu.test.jsx へ移した。
 *
 * - フィルタバー（スクラップブック絞り込み）: スクロール領域に初期閉のキーワード入力とチップ行を
 *   置き、5条件（すべて AND 結合）で絞り込む。キーワード＝名前＋メモ本文の
 *   部分一致（大小文字無視）、WiFi有無＝internet_access（あり＝設定されていて
 *   'no' でない／なし＝それ以外・未設定を含む）、車椅子対応＝wheelchair 値の
 *   完全一致（対応可=yes／一部対応=limited／対応なし=no）、料理の種別＝
 *   tags.cuisine 集計チップ（再クリックで解除・一覧側と同一の部分一致・';'区切り
 *   処理）、★評価＝rating ベース（★N以上＝rating >= N、★5のみ＝rating === 5）。
 *   評価フィルタのUIはカードの★評価行と同じ星ボタン5つ（星nを押すと★N以上・
 *   同じ星を再タップで解除）。
 *   状態はスクラップブックローカル（resultFilters とは無関係、アンマウントで初期化・
 *   保存データに影響しない）。絞り込み中は件数が「全M件中、N件を表示」になり、
 *   「条件をリセット」文字ボタンが出て、クリックで全条件を一括解除できる（design-p1:
 *   入力欄内の✕は入力クリア専用・全クリアは文字ボタンに一本化）。
 *   絞り込みで0件ならリセット案内が出る
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup, within, act } from '@testing-library/react'
import MemochoSection from '../MemochoSection'
import { resetMemochoStore } from '../../../hooks/useMemocho'
import { resetScrapbooksStore } from '../../../hooks/useScrapbooks'
import { resetRegistrationBookStore, REGISTRATION_BOOK_STORAGE_KEY } from '../../../hooks/useRegistrationBook'
import { MEMOCHO_STORAGE_KEY, MEMOCHO_BOOK_FILTER_KEY } from '../../../utils/memocho'
import { SCRAPBOOKS_STORAGE_KEY } from '../../../utils/scrapbooks'
import { captureMapImage } from '../../../utils/mapCapture'
import { AppContext } from '../../../context/AppContext'
import { appReducer, createInitialState } from '../../../state/appReducer'

vi.mock('../../../utils/mapCapture', () => ({
  captureMapImage: vi.fn(async () => 'data:image/jpeg;base64,QUJD'),
}))
const captureMapImageMock = captureMapImage

// (メモマップ) MapLibre GLはWebGLが必要でjsdomでは初期化できないため、
// モジュール全体をモックで置き換える（MobileResultsMap 共用のモック）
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
    tags: { name: 'テスト珈琲店', amenity: 'cafe', cuisine: 'coffee' },
    memo: '',
    addedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

const PARK = {
  type: 'way',
  id: 77,
  name: 'みらい公園',
  lat: 34.8,
  lon: 135.5,
  tags: { name: 'みらい公園', leisure: 'park' },
  memo: '',
  addedAt: '2026-01-02T00:00:00.000Z',
}

function storedItems() {
  const raw = localStorage.getItem(MEMOCHO_STORAGE_KEY)
  return raw == null ? null : JSON.parse(raw)
}

// (メモマップ) MobileResultsMap が AppContext を必要とするため Provider で包む
function SectionHarness(props) {
  const [state, dispatch] = React.useReducer(appReducer, createInitialState())
  return (
    <AppContext.Provider value={{ state, dispatch }}>
      <MemochoSection {...props} />
    </AppContext.Provider>
  )
}

function renderSection(overrides = {}) {
  const view = render(<SectionHarness {...overrides} />)
  return { view }
}

beforeEach(() => {
  localStorage.clear()
  resetMemochoStore()
  if (mockState.api) mockState.api.resetState()
  // jsdom に ResizeObserver がないため no-op スタブ（MobileResultsMap が生成する）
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
  vi.restoreAllMocks()
})

describe('MemochoSection: 基本表示', () => {
  it('0件のときは件数「0件」と案内文が表示される', () => {
    renderSection()
    expect(screen.getByRole('heading', { name: 'スクラップブック' })).toBeTruthy()
    expect(screen.getByText('0件')).toBeTruthy()
    expect(screen.getByText(/まだ登録がありません/)).toBeTruthy()
    expect(screen.getByText(/検索結果で施設にチェックを入れ/)).toBeTruthy()
    // (#79) 書き出し・読み込み・全消去はヘッダーのハンバーガーメニューに統一済み。
    // セクション内にメニューボタン・ファイル入力は存在しない
    expect(screen.queryByRole('button', { name: 'スクラップブックメニュー' })).toBeNull()
    expect(document.querySelector('input[type="file"]')).toBeNull()
  })

  it('localStorage に保存済みのデータがあると一覧に表示される', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([
      makeItem({ memo: '前回訪問済み' }),
      PARK,
    ]))
    renderSection()

    expect(screen.getByText('2件')).toBeTruthy()
    // MobileFacilityCard と同じ見た目: 施設名（h3）＋カテゴリラベル
    expect(screen.getByRole('heading', { name: 'テスト珈琲店' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'みらい公園' })).toBeTruthy()
    expect(screen.getAllByRole('button', { name: '施設情報' })).toHaveLength(2)
    // メモ欄は未編集中なので表示モード: 保存済みメモはテキスト表示・空メモは案内表示
    expect(screen.getByLabelText('テスト珈琲店のメモ').textContent).toBe('前回訪問済み')
    expect(screen.getByLabelText('みらい公園のメモ').textContent).toBe('メモを追加')
  })

  it.each([
    [{ amenity: 'funeral_hall' }, '葬儀場'],
    [{ shop: 'funeral_directors' }, '葬儀社'],
    [{ amenity: 'public_bath' }, '公衆浴場'],
    [{ shop: 'hairdresser' }, '理美容店']
  ])('暮らしに移った保存済み施設 %o の種別を施設情報の展開内に表示する', (tags, label) => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([makeItem({ tags })]))
    renderSection()
    // (design-fix-type-badge-info) カード表面の種別バッジは廃止済み:
    // 展開前も種別を本文に表示する
    expect(screen.getByText(label)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '施設情報' }))
    expect(screen.getByText(label)).toBeTruthy()
  })

  it('osmDeletedAt 付きの施設には「OpenStreetMapから削除された可能性があります」の案内が出る', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([
      makeItem({ osmDeletedAt: '2026-12-12T00:00:00.000Z' }),
      makeItem({ id: 1002, name: 'みらい公園' }),
    ]))
    renderSection()

    // マーク付きの施設だけに案内が出る（自動でのメモ削除はしない: カードは通常どおり残る）
    expect(screen.getByText(/OpenStreetMapから削除された可能性があります/)).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'テスト珈琲店' })).toBeTruthy()
  })

  it('osmDeletedAt の無い施設には削除の案内が出ない', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([makeItem()]))
    renderSection()
    expect(screen.queryByText(/OpenStreetMapから削除された可能性があります/)).toBeNull()
  })

  it('施設カードを押すとメモマップが開いて、対応するピンを強調する', async () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([makeItem()]))
    renderSection()

    fireEvent.click(screen.getByRole('heading', { name: 'テスト珈琲店' }))
    expect(screen.getByRole('button', { name: '地図を閉じる' })).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
    const map = getMemoMap()
    await waitFor(() => expect(map._lastGeoJSON?.data.features).toHaveLength(1))
    expect(map._layers.find((layer) => layer.id === 'poi-selected-background').filter)
      .toEqual(['==', ['get', 'key'], 'default/node/1001'])
    expect(map._calls.filter((call) => call.name === 'easeTo').at(-1).args[0])
      .toMatchObject({ center: [135.5, 34.85], zoom: 17 })
  })

})

describe('MemochoSection: メモ欄', () => {
  it('メモ表示をタップすると textarea が出て、編集後にフォーカスを外すと localStorage に保存される', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([makeItem()]))
    renderSection()

    // 最初は表示モード（メモが空なので「メモを追加」の案内）
    const display = screen.getByLabelText('テスト珈琲店のメモ')
    expect(display.tagName).toBe('DIV')

    // タップで編集モード（複数行 textarea）に切替・textarea は自動フォーカス
    fireEvent.click(display)
    const input = screen.getByLabelText('テスト珈琲店のメモ')
    expect(input.tagName).toBe('TEXTAREA')
    expect(document.activeElement).toBe(input)

    fireEvent.change(input, { target: { value: 'Wi-Fiがあります' } })

    // 編集中は未保存（draft のみ）
    expect(storedItems()[0].memo).toBe('')

    fireEvent.blur(input)

    expect(storedItems()[0].memo).toBe('Wi-Fiがあります')
    // 表示モードに戻り、保存値がテキスト表示される
    const after = screen.getByLabelText('テスト珈琲店のメモ')
    expect(after.tagName).toBe('DIV')
    expect(after.textContent).toBe('Wi-Fiがあります')
  })

  it('編集モードに切替しても変更なしでフォーカスを外すと内容は変わらない', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([makeItem({ memo: '元のメモ' })]))
    renderSection()

    fireEvent.click(screen.getByLabelText('テスト珈琲店のメモ'))
    const input = screen.getByLabelText('テスト珈琲店のメモ')
    // 切替時は現在の値からドラフトが開始され、textarea は自動フォーカスされる
    expect(input.tagName).toBe('TEXTAREA')
    expect(input.value).toBe('元のメモ')
    expect(document.activeElement).toBe(input)

    fireEvent.blur(input)
    expect(storedItems()[0].memo).toBe('元のメモ')
    // 確定で表示モードへ戻る（表示⇄編集の往復）
    expect(screen.getByLabelText('テスト珈琲店のメモ').tagName).toBe('DIV')
  })

  it('編集モードでは複数行を入力でき、改行を保持したまま保存される', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([makeItem()]))
    renderSection()

    fireEvent.click(screen.getByLabelText('テスト珈琲店のメモ')) // 表示モード → 編集モード
    const input = screen.getByLabelText('テスト珈琲店のメモ')
    expect(input.tagName).toBe('TEXTAREA')

    fireEvent.change(input, { target: { value: '1行目\n2行目' } })
    fireEvent.blur(input)

    // 改行（\n）を含む文字列としてそのまま保存される
    expect(storedItems()[0].memo).toBe('1行目\n2行目')
    expect(screen.getByLabelText('テスト珈琲店のメモ').textContent).toBe('1行目\n2行目')
  })

  it('保存済みの複数行メモは改行を保持したまま表示モードで描画される（whitespace-pre-wrap）', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([makeItem({ memo: 'a\nb\nc' })]))
    renderSection()

    const field = screen.getByLabelText('テスト珈琲店のメモ')
    expect(field.tagName).toBe('DIV')
    expect(field.textContent).toBe('a\nb\nc')
    expect(field.className.includes('whitespace-pre-wrap')).toBe(true)
  })
})

describe('MemochoSection: メモ内の URL リンク（表示モード）', () => {
  it('http:// か https:// で始まる URL が target=_blank・rel=noopener のリンクになる', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([
      makeItem({ memo: 'ホーム https://example.com ページ' }),
    ]))
    renderSection()

    const link = screen.getByRole('link', { name: 'https://example.com' })
    expect(link.getAttribute('href')).toBe('https://example.com')
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toBe('noopener noreferrer')
    // 周囲のテキストはそのまま描画され、リンクは表示モードの中にある
    const field = screen.getByLabelText('テスト珈琲店のメモ')
    expect(field.textContent).toBe('ホーム https://example.com ページ')
    expect(field.contains(link)).toBe(true)
  })

  it('リンクをタップしても施設詳細は開かず、編集モードにも切替しない（stopPropagation）', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([
      makeItem({ memo: '参照 https://example.com' }),
    ]))
    renderSection()

    fireEvent.click(screen.getByRole('link', { name: 'https://example.com' }))

    expect(screen.queryByRole('dialog')).toBeNull()
    // まだ表示モード（textarea は出ていない）
    expect(screen.getByLabelText('テスト珈琲店のメモ').tagName).toBe('DIV')
  })

  it('リンク以外のテキストをタップすると編集モード（textarea）に切替する', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([
      makeItem({ memo: 'ノート https://example.com' }),
    ]))
    renderSection()

    fireEvent.click(screen.getByLabelText('テスト珈琲店のメモ'))

    expect(screen.getByLabelText('テスト珈琲店のメモ').tagName).toBe('TEXTAREA')
  })

  it('URL を含む複数行メモは、表示モードで改行を保持したまま URL のみリンク化される', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([
      makeItem({ memo: '1行目\n参照 https://example.com\n3行目' }),
    ]))
    renderSection()

    const field = screen.getByLabelText('テスト珈琲店のメモ')
    // 改行を含む全文がそのまま表示され、pre-wrap クラスが付いている
    expect(field.textContent).toBe('1行目\n参照 https://example.com\n3行目')
    expect(field.className.includes('whitespace-pre-wrap')).toBe(true)
    // URL 部分のみがリンクになり、表示モードの中にある
    const link = screen.getByRole('link', { name: 'https://example.com' })
    expect(field.contains(link)).toBe(true)
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toBe('noopener noreferrer')
  })

  it('スキーム無し（www. 等）のURLはリンク化されない', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([
      makeItem({ memo: 'www.example.com' }),
    ]))
    renderSection()

    // OSM ID 行のリンクは除いて見る（メモ内の URL がリンク化されないことだけを見る）
    const memoLinks = screen.getByLabelText('テスト珈琲店のメモ').querySelectorAll('a')
    expect(memoLinks).toHaveLength(0)
    expect(screen.getByLabelText('テスト珈琲店のメモ').textContent).toBe('www.example.com')
  })
})

describe('MemochoSection: 評価（星5つ）', () => {
  const star = (i) => screen.getByRole('button', { name: `テスト珈琲店を${i}つ星で評価する` })

  it('メモ欄の上に星5つのボタン行があり、未評価なら全部 ☆・pressed なし', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([makeItem()])) // rating 無し（旧データ含む）
    renderSection()

    const group = screen.getByRole('group', { name: 'テスト珈琲店の評価' })
    const buttons = [1, 2, 3, 4, 5].map(star)
    for (const b of buttons) {
      expect(group.contains(b)).toBe(true) // 評価行の中のボタン
      expect(b.textContent).toBe('☆')
      expect(b.getAttribute('aria-pressed')).toBe('false')
    }
    // メモ欄（input）より上（前に）にある
    const input = screen.getByLabelText('テスト珈琲店のメモ')
    expect(group.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('rating 3 のアイテムは ★3つ＋☆2つ、pressed は3番星だけ', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([makeItem({ rating: 3 })]))
    renderSection()

    expect(star(1).textContent).toBe('★')
    expect(star(2).textContent).toBe('★')
    expect(star(3).textContent).toBe('★')
    expect(star(4).textContent).toBe('☆')
    expect(star(5).textContent).toBe('☆')
    expect(star(1).getAttribute('aria-pressed')).toBe('false')
    expect(star(2).getAttribute('aria-pressed')).toBe('false')
    expect(star(3).getAttribute('aria-pressed')).toBe('true')
    expect(star(4).getAttribute('aria-pressed')).toBe('false')
    expect(star(5).getAttribute('aria-pressed')).toBe('false')
  })

  it('星をタップするとその値に設定され、表示と localStorage が更新される', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([makeItem()])) // rating 無し
    renderSection()

    fireEvent.click(star(2))

    expect(storedItems()[0].rating).toBe(2)
    expect(star(1).textContent).toBe('★')
    expect(star(2).textContent).toBe('★')
    expect(star(3).textContent).toBe('☆')
    expect(star(2).getAttribute('aria-pressed')).toBe('true')
    expect(star(1).getAttribute('aria-pressed')).toBe('false')
    // 評価行のタップで詳細シートは開かない（クリック領域の外）
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('現在の値と同じ星をタップすると 0（未評価）に解除される', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([makeItem({ rating: 3 })]))
    renderSection()

    fireEvent.click(star(3))

    expect(storedItems()[0].rating).toBe(0)
    for (const i of [1, 2, 3, 4, 5]) {
      expect(star(i).textContent).toBe('☆')
      expect(star(i).getAttribute('aria-pressed')).toBe('false')
    }
  })

  it('複数アイテムではそれぞれのカードに独立した評価行がある', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([
      makeItem({ rating: 4 }),
      PARK, // rating 無し
    ]))
    renderSection()

    expect(screen.getByRole('button', { name: 'テスト珈琲店を4つ星で評価する' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: 'みらい公園を3つ星で評価する' }).getAttribute('aria-pressed')).toBe('false')
    // (絞り込み) フィルタバーにも role="group" があるため、評価行は
    // aria-label（「…の評価」）でスコープを絞って数える
    expect(screen.getAllByRole('group', { name: /の評価$/ })).toHaveLength(2)
  })

  it('(card-compact) 登録用の星ボタンは見た目を詰めた並びで、タップ領域44pxは疑似要素で確保', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([makeItem()]))
    renderSection()
    for (let i = 1; i <= 5; i++) {
      // 44px の箱（size-11）ではなく、星そのものは小さい見た目に詰める
      expect(star(i).className).not.toContain('size-11')
      expect(star(i).className).toContain('text-sm')
      // タップ領域44pxは疑似要素（.tap-44::before）で確保する
      expect(star(i).className).toContain('tap-44')
    }
  })
})

describe('MemochoSection: 地図サムネイル', () => {
  it('mapImage のあるアイテムではカード上部に画像が出る', () => {
    const item = makeItem({ mapImage: 'data:image/jpeg;base64,QUJD' })
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([item]))
    renderSection()
    const img = document.querySelector('img[src="data:image/jpeg;base64,QUJD"]')
    expect(img).toBeTruthy()
  })

  it('保存済みの地図サムネイルからもメモマップの施設を選択できる', () => {
    const item = makeItem({ mapImage: 'data:image/jpeg;base64,QUJD' })
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([item]))
    renderSection()
    expect(screen.queryByText('© OpenStreetMap contributors')).toBeNull()
    fireEvent.click(document.querySelector('img[src="data:image/jpeg;base64,QUJD"]'))
    expect(screen.getByRole('button', { name: '地図を閉じる' })).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('mapImage が無いアイテムでは生成して保存する', async () => {
    const item = makeItem({ id: 4242 })
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([item]))
    renderSection()
    await waitFor(() => {
      const stored = storedItems()
      expect(stored[0].mapImage).toBe('data:image/jpeg;base64,QUJD')
    })
    expect(captureMapImageMock).toHaveBeenCalledWith(34.85, 135.5)
  })
})

describe('MemochoSection: カードのごみ箱ボタン（2段階確認・論理削除）', () => {
  it('1回目で確認帯が出て、2回目で実行しごみ箱へ移動する（通常一覧は0件）', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([makeItem()]))
    renderSection()
    expect(screen.getByText('テスト珈琲店')).toBeTruthy()
    // スクラップブック内では「登録済み」トグルは出ない
    expect(screen.queryByRole('button', { name: /登録済み/ })).toBeNull()

    // 1回目のタップ: 確認帯のみ表示。ストアは変わらない
    const deleteBtn = screen.getByRole('button', { name: 'テスト珈琲店をスクラップブックから削除' })
    expect(deleteBtn.className).toContain('h-9')
    expect(deleteBtn.textContent).toBe('削除')
    expect(deleteBtn.previousElementSibling).toBe(screen.getByRole('button', { name: '施設情報' }))
    fireEvent.click(deleteBtn)
    expect(screen.getByText(/削除しますか？/)).toBeTruthy()
    expect(screen.getByText(/ごみ箱へ移動します/)).toBeTruthy()
    expect(screen.getByText('テスト珈琲店')).toBeTruthy()
    expect(storedItems()).toHaveLength(1)
    expect(storedItems()[0].deletedAt).toBeUndefined()

    // 2回目（削除ボタン）: 論理削除。通常一覧は0件だがストアには残り続ける
    fireEvent.click(screen.getByRole('button', { name: '削除' }))
    expect(screen.getByText(/まだ登録がありません/)).toBeTruthy()
    const stored = storedItems()
    expect(stored).toHaveLength(1)
    expect(stored[0].deletedAt).toBeTruthy()
  })

  it('キャンセルすると確認帯が消え、アイテムは変更されない', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([makeItem()]))
    renderSection()
    fireEvent.click(screen.getByRole('button', { name: 'テスト珈琲店をスクラップブックから削除' }))
    expect(screen.getByText(/削除しますか？/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'キャンセル' }))
    expect(screen.queryByText(/削除しますか？/)).toBeNull()
    expect(screen.getByText('テスト珈琲店')).toBeTruthy()
    const stored = storedItems()
    expect(stored).toHaveLength(1)
    expect(stored[0].deletedAt).toBeUndefined()
  })
})

describe('MemochoSection: ごみ箱ビュー', () => {
  const TRASH_ITEM = () => makeItem({ deletedAt: '2026-06-15T10:30:00.000Z' })

  it('view="trash" では削除アイテムを「名前＋削除日時」で表示し、操作ボタンが出る', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([TRASH_ITEM()]))
    renderSection({ view: 'trash', onViewChange: vi.fn() })

    expect(screen.getByRole('heading', { name: 'ごみ箱' })).toBeTruthy()
    expect(screen.getByText('テスト珈琲店')).toBeTruthy()
    expect(screen.getByText(/6月15日/)).toBeTruthy()
    expect(screen.getByRole('button', { name: '復元' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '完全に削除' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'ごみ箱を空にする' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'スクラップブックへ' })).toBeTruthy()
  })

  it('復元: deletedAt が除去され、ごみ箱から消えてフィードバックが出る', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([TRASH_ITEM()]))
    renderSection({ view: 'trash' })

    fireEvent.click(screen.getByRole('button', { name: '復元' }))
    expect(screen.getByText(/復元しました/)).toBeTruthy()
    const stored = storedItems()
    expect(stored).toHaveLength(1)
    expect(stored[0].deletedAt).toBeUndefined()
    // ごみ箱の一覧から消える（正確な名称一致。フィードバックは「…を復元しました」）
    expect(screen.queryByText('テスト珈琲店')).toBeNull()
  })

  it('完全に削除: 1回目で確認が出て、2回目でストアから完全に取り除かれる', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([TRASH_ITEM()]))
    renderSection({ view: 'trash' })

    fireEvent.click(screen.getByRole('button', { name: '完全に削除' }))
    expect(screen.getByText(/完全に削除しますか？/)).toBeTruthy()
    expect(screen.getByText(/取り消せません/)).toBeTruthy()
    // まだストアに残っている
    expect(storedItems()).toHaveLength(1)

    fireEvent.click(screen.getByRole('button', { name: '削除' }))
    expect(screen.getByText(/完全に削除しました/)).toBeTruthy()
    expect(storedItems()).toEqual([])
  })

  it('ごみ箱を空にする（2段階）: 2回目で全件が完全削除される', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([
      TRASH_ITEM(),
      makeItem({ id: 77, name: 'みらい公園', tags: { name: 'みらい公園', leisure: 'park' }, deletedAt: '2026-06-16T08:00:00.000Z' }),
    ]))
    renderSection({ view: 'trash' })
    expect(screen.getByText('2件')).toBeTruthy()

    // 1回目: 確認表示に切り替わる
    fireEvent.click(screen.getByRole('button', { name: 'ごみ箱を空にする' }))
    expect(screen.getByRole('button', { name: '本当に空にしますか？' })).toBeTruthy()

    // 2回目: 実行
    fireEvent.click(screen.getByRole('button', { name: '本当に空にしますか？' }))
    expect(screen.getByText(/ごみ箱を空にしました/)).toBeTruthy()
    expect(storedItems()).toEqual([])
    expect(screen.getByText(/ごみ箱は空です/)).toBeTruthy()
  })

  it('「スクラップブックへ」で onViewChange("list") が呼ばれる', () => {
    const onViewChange = vi.fn()
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([TRASH_ITEM()]))
    renderSection({ view: 'trash', onViewChange })

    fireEvent.click(screen.getByRole('button', { name: 'スクラップブックへ' }))
    expect(onViewChange).toHaveBeenCalledWith('list')
  })
})

// ===== フィルタバー（スクラップブック絞り込み） =====
//
// フィクスチャ: internet_access / wheelchair / cuisine / rating / メモ本文の
// 組み合わせで、5条件の各フィルタ判定と AND 適用を検証する5件＋公園1件:
// - WiFi (internet_access): A=wireless / B=no / C=proprietary / E=wired / D=未設定 / 公園=未設定
//   ※ 共通フィルタバー統一後は3状態判定（wifiStatus）: wireless/proprietary/wired='yes'、
//     no='no'、未設定='unknown'（「WiFiなし」に含めない）
// - 車椅子 (wheelchair):    A=yes / C=limited / D=no / 他は未設定
// - 評価 (rating):          A=4 / B=2 / C=3 / E=0 / D=5 / 公園=未設定（0として扱う）
// - メモ本文:               A=「静かでWiFiが速い」/ C=「こしょうが効いている」/ 他は空
const CAFE_WIFI = makeItem({
  id: 2001, name: 'カフェA', memo: '静かでWiFiが速い', rating: 4,
  tags: { name: 'カフェA', amenity: 'cafe', cuisine: 'coffee', internet_access: 'wireless', wheelchair: 'yes' },
})
const CAFE_NO_WIFI = makeItem({
  id: 2002, name: 'カフェB', rating: 2,
  tags: { name: 'カフェB', amenity: 'cafe', cuisine: 'coffee', internet_access: 'no' },
})
const RAMEN_PROP = makeItem({
  id: 2003, name: 'ラーメンC', memo: 'こしょうが効いている', rating: 3,
  tags: { name: 'ラーメンC', amenity: 'restaurant', cuisine: 'ramen', internet_access: 'proprietary', wheelchair: 'limited' },
})
const RAMEN_WIRED = makeItem({
  id: 2004, name: 'ラーメンE', rating: 0,
  tags: { name: 'ラーメンE', amenity: 'restaurant', cuisine: 'ramen', internet_access: 'wired' },
})
const SUSHI_NONE = makeItem({
  id: 2005, name: '寿司D', rating: 5,
  tags: { name: '寿司D', amenity: 'restaurant', cuisine: 'sushi', wheelchair: 'no' },
})
const FILTER_ITEMS = [CAFE_WIFI, CAFE_NO_WIFI, RAMEN_PROP, RAMEN_WIRED, SUSHI_NONE, PARK]

const wifiGroup = () => screen.getByRole('group', { name: '設備で絞る' })
// 設備行の車椅子チェックボックス（Wi-Fi・電源と同じグループ内）
const wcCheck = () => within(wifiGroup()).getByRole('checkbox', { name: '車椅子' })
const ratingGroup = () => screen.getByRole('group', { name: '評価で絞る' })
// 評価行の星ボタン（カードの★評価行と同じインターフェイス）。aria-label は
// フィルタの意味を反映: ★N以上で絞り込む（N=1..4）／★5のみで絞り込む
const RATING_STAR_NAMES = ['★1以上で絞り込む', '★2以上で絞り込む', '★3以上で絞り込む', '★4以上で絞り込む', '★5のみで絞り込む']
const ratingStar = (n) => within(ratingGroup()).getByRole('button', { name: RATING_STAR_NAMES[n - 1] })
// セレクトボックス風ボタン（選択内容＋ ▾）。aria-label「料理ジャンルで絞り込む」
const cuisineHeader = () => screen.queryByRole('button', { name: 'ジャンルで絞り込む' })
// ドロップダウン内の選択肢グループ（チェックボックス群）
const cuisineGroup = () => screen.queryByRole('group', { name: 'ジャンルの選択肢' })
// 選択肢のチェックボックス（件数付きラベル）
const cuisineCheck = (name) => within(cuisineGroup()).getByRole('checkbox', { name })
const clearCuisines = () => fireEvent.click(within(cuisineGroup()).getByRole('button', { name: '全て解除（0件表示）' }))
const selectAllCuisines = () => fireEvent.click(within(cuisineGroup()).getByRole('button', { name: '全て選択' }))
const keywordInput = () => screen.getByRole('textbox', { name: '名前・メモで絞り込む' })

// (メモマップ) 折りたたみ見出し（開くのは見出しボタン「メモマップ」、閉じるのは ✕ ボタン）
const memoMapToggle = () => screen.getByRole('button', { name: 'マップ' })

// 折りたたみ展開 → モックmapの load をフラッシュ
async function openMemoMap() {
  fireEvent.click(memoMapToggle())
  await act(async () => {})
}

// 展開済みのメモマップのモックmapインスタンス
const getMemoMap = () => mockState.api._state.maps.at(-1)

function seedFilterItems() {
  localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify(FILTER_ITEMS))
}

describe('MemochoSection: フィルタバー', () => {
  it('アイテムがあるときフィルタバーが出て、最初はすべて「すべて」が選択', () => {
    seedFilterItems()
    renderSection()
    fireEvent.click(screen.getByRole('button', { name: /^絞り込み/ }))

    // キーワード入力＋3つのチップ行＋料理ジャンル行（cuisine タグを持つアイテムがあるため出る）
    expect(keywordInput()).toBeTruthy()
    expect(wifiGroup()).toBeTruthy()
    expect(wcCheck()).toBeTruthy()
    expect(ratingGroup()).toBeTruthy()
    // 料理ジャンル行はセレクト式: 初期はボタン（閉じた状態）のみ表示・ドロップダウンは非表示
    expect(cuisineHeader()).toBeTruthy()
    expect(cuisineGroup()).toBeNull()

    // 設備行: 未選択（デフォルトは絞らない）
    expect(within(wifiGroup()).getByRole('checkbox', { name: 'Wi-Fi' }).checked).toBe(false)
    expect(within(wifiGroup()).getByRole('checkbox', { name: '電源' }).checked).toBe(false)
    expect(within(wifiGroup()).getByRole('checkbox', { name: '車椅子' }).checked).toBe(false)
    // 評価行: 星ボタン5つ・初期はすべて未選択（全部☆）
    expect(within(ratingGroup()).getAllByRole('button')).toHaveLength(5)
    for (let n = 1; n <= 5; n++) {
      expect(ratingStar(n).getAttribute('aria-pressed')).toBe('false')
      expect(ratingStar(n).textContent).toBe('☆')
    }
    // 料理行: ボタンから開くと、アイテムの tags.cuisine を集計したチェックボックス選択肢（件数付き）・初期状態は全選択
    // coffee は CUISINE_LABELS に載っていないため、仕様どおり生の値で表示される
    fireEvent.click(cuisineHeader())
    expect(cuisineCheck('coffee（2件）').checked).toBe(true)
    expect(cuisineCheck('ラーメン（2件）').checked).toBe(true)
    expect(cuisineCheck('寿司（1件）').checked).toBe(true)

    // フィルタ未適用: 全6件表示・件数は「6件」・リセットボタンは非表示
    expect(screen.getByText('6件')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '条件をリセット' })).toBeNull()
    for (const name of ['カフェA', 'カフェB', 'ラーメンC', 'ラーメンE', '寿司D', 'みらい公園']) {
      expect(screen.getByRole('heading', { name: `${name}` })).toBeTruthy()
    }
  })

  it('WiFiあり: internet_access が設定されていて "no" でないものだけ残る', () => {
    seedFilterItems()
    renderSection()
    fireEvent.click(screen.getByRole('button', { name: /^絞り込み/ }))

    fireEvent.click(within(wifiGroup()).getByRole('checkbox', { name: 'Wi-Fi' }))

    for (const name of ['カフェA', 'ラーメンC', 'ラーメンE']) {
      expect(screen.getByRole('heading', { name: `${name}` })).toBeTruthy()
    }
    // "no"（B）・未設定（D・公園）は残らない
    for (const name of ['カフェB', '寿司D', 'みらい公園']) {
      expect(screen.queryByRole('heading', { name: `${name}` })).toBeNull()
    }
    expect(screen.getByText('全6件中、3件を表示')).toBeTruthy()
  })

  it('車椅子: チェックで「一部対応以上」（gte_partial）、外すと「すべて」（all）', () => {
    seedFilterItems()
    renderSection()
    fireEvent.click(screen.getByRole('button', { name: /^絞り込み/ }))

    // 一部対応以上 → yes + limited が残る（2件: カフェA + ラーメンC）
    fireEvent.click(wcCheck())
    expect(screen.getByRole('heading', { name: 'カフェA' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'ラーメンC' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: '寿司D' })).toBeNull() // no は含めない
    expect(screen.getByText('全6件中、2件を表示')).toBeTruthy()

    // 解除 → 全件（6件）
    fireEvent.click(wcCheck())
    expect(screen.getByRole('heading', { name: '寿司D' })).toBeTruthy()
    expect(screen.getByText('6件')).toBeTruthy()
  })

  it('料理の種別: ジャンルを選ぶと該当アイテムに絞られ、全て選択で全件に戻る', () => {
    seedFilterItems()
    renderSection()
    fireEvent.click(screen.getByRole('button', { name: /^絞り込み/ }))

    fireEvent.click(cuisineHeader())
    clearCuisines()
    fireEvent.click(cuisineCheck('ラーメン（2件）'))
    for (const name of ['ラーメンC', 'ラーメンE']) {
      expect(screen.getByRole('heading', { name: `${name}` })).toBeTruthy()
    }
    for (const name of ['カフェA', 'カフェB', '寿司D', 'みらい公園']) {
      expect(screen.queryByRole('heading', { name: `${name}` })).toBeNull()
    }
    expect(screen.getByText('全6件中、2件を表示')).toBeTruthy()

    selectAllCuisines()
    expect(cuisineCheck('寿司（1件）').checked).toBe(true)
    expect(screen.getByText('6件')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'カフェA' })).toBeTruthy()
  })

  it('4種類のタグを件数付きで表示し、グループをまたいで選択できる', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([
      makeItem({ id: 1, name: '和食店', tags: { cuisine: 'japanese; Japanese' } }),
      makeItem({ id: 2, name: '競技場', tags: { sport: 'baseball; tennis' } }),
      makeItem({ id: 3, name: '博物館', tags: { museum: 'history' } }),
      makeItem({ id: 4, name: '自販機', tags: { vending: 'drinks' } }),
      makeItem({ id: 5, name: '公園', tags: {} }),
    ]))
    renderSection()
    fireEvent.click(screen.getByRole('button', { name: /^絞り込み/ }))
    fireEvent.click(cuisineHeader())
    for (const [group, choice] of [
      ['料理', '和食（1件）'], ['競技', '野球（1件）'],
      ['展示テーマ', '歴史（1件）'], ['自販機の取扱品', '飲料（1件）'],
    ]) {
      expect(within(within(cuisineGroup()).getByRole('group', { name: group })).getByRole('checkbox', { name: choice }).checked).toBe(true)
    }

    clearCuisines()
    fireEvent.click(cuisineCheck('和食（1件）'))
    fireEvent.click(cuisineCheck('野球（1件）'))
    expect(screen.getByText('全5件中、2件を表示')).toBeTruthy()
    expect(screen.getByRole('heading', { name: /和食店/ })).toBeTruthy()
    expect(screen.getByRole('heading', { name: /競技場/ })).toBeTruthy()
    selectAllCuisines()
    expect(screen.getByRole('heading', { name: /公園/ })).toBeTruthy()
  })

  it('料理ジャンル行は初期状態が閉じたセレクト（ボタンは表示・ドロップダウンは非表示・aria-expanded=false）', () => {
    seedFilterItems()
    renderSection()
    fireEvent.click(screen.getByRole('button', { name: /^絞り込み/ }))

    const header = cuisineHeader()
    expect(header).toBeTruthy()
    expect(header.textContent).toContain('すべて')
    expect(header.getAttribute('aria-expanded')).toBe('false')
    expect(cuisineGroup()).toBeNull()
  })

  it('ドロップダウンを閉じた状態で料理ジャンルを選択済みの場合、ボタンに選択中ジャンルのラベルが表示される', () => {
    seedFilterItems()
    renderSection()
    fireEvent.click(screen.getByRole('button', { name: /^絞り込み/ }))

    // 開く → ラーメン選択肢にチェック → 再度閉じる
    fireEvent.click(cuisineHeader())
    clearCuisines()
    fireEvent.click(cuisineCheck('ラーメン（2件）'))
    fireEvent.click(cuisineHeader())

    // 閉じた状態＋選択中: ボタンは「ラーメン」・ドロップダウンは DOM に無い
    const header = cuisineHeader()
    expect(header.textContent).toContain('ラーメン')
    expect(header.getAttribute('aria-expanded')).toBe('false')
    expect(cuisineGroup()).toBeNull()
    // フィルタ自体は効いたまま（2件だけ表示）
    expect(screen.getByText('全6件中、2件を表示')).toBeTruthy()

    // 再度開くと選択中はチェックされたまま
    fireEvent.click(header)
    expect(cuisineCheck('ラーメン（2件）').checked).toBe(true)
  })

  it('★評価: 星4を押すと rating が 4 以上だけ残り、星5を押すと 5 星だけ残る', () => {
    seedFilterItems()
    renderSection()
    fireEvent.click(screen.getByRole('button', { name: /^絞り込み/ }))

    fireEvent.click(ratingStar(4))
    for (const name of ['カフェA', '寿司D']) {
      expect(screen.getByRole('heading', { name: `${name}` })).toBeTruthy()
    }
    for (const name of ['カフェB', 'ラーメンC', 'ラーメンE', 'みらい公園']) {
      expect(screen.queryByRole('heading', { name: `${name}` })).toBeNull()
    }
    expect(screen.getByText('全6件中、2件を表示')).toBeTruthy()

    fireEvent.click(ratingStar(5))
    expect(screen.getByRole('heading', { name: '寿司D' })).toBeTruthy()
    for (const name of ['カフェA', 'カフェB', 'ラーメンC', 'ラーメンE', 'みらい公園']) {
      expect(screen.queryByRole('heading', { name: `${name}` })).toBeNull()
    }
    expect(screen.getByText('全6件中、1件を表示')).toBeTruthy()
  })

  it('★評価: 星3を押すと星1〜3が灯り「★3以上」で絞り込み、同じ星3をもう一度押すと解除される', () => {
    seedFilterItems()
    renderSection()
    fireEvent.click(screen.getByRole('button', { name: /^絞り込み/ }))

    // ★3 を押す → 星1〜3が★（amber）・星4〜5が☆、aria-pressed は星3だけ
    fireEvent.click(ratingStar(3))
    for (const n of [1, 2, 3]) {
      expect(ratingStar(n).textContent).toBe('★')
    }
    for (const n of [4, 5]) {
      expect(ratingStar(n).textContent).toBe('☆')
    }
    expect(ratingStar(3).getAttribute('aria-pressed')).toBe('true')
    for (const n of [1, 2, 4, 5]) {
      expect(ratingStar(n).getAttribute('aria-pressed')).toBe('false')
    }

    // 「★3以上」: rating 3 以上のカフェA(4)・ラーメンC(3)・寿司D(5) が残る
    for (const name of ['カフェA', 'ラーメンC', '寿司D']) {
      expect(screen.getByRole('heading', { name: `${name}` })).toBeTruthy()
    }
    for (const name of ['カフェB', 'ラーメンE', 'みらい公園']) {
      expect(screen.queryByRole('heading', { name: `${name}` })).toBeNull()
    }
    expect(screen.getByText('全6件中、3件を表示')).toBeTruthy()

    // 同じ星（★3）をもう一度押す → 解除して「すべて」に戻る
    fireEvent.click(ratingStar(3))
    for (let n = 1; n <= 5; n++) {
      expect(ratingStar(n).getAttribute('aria-pressed')).toBe('false')
      expect(ratingStar(n).textContent).toBe('☆')
    }
    expect(screen.getByText('6件')).toBeTruthy()
  })

  it('★評価: 星5を押すと実質「★5のみ」で絞り込み、別の星を押すとその条件に切り替わる', () => {
    seedFilterItems()
    renderSection()
    fireEvent.click(screen.getByRole('button', { name: /^絞り込み/ }))

    // ★5 を押す → 5星が全て灯り（カードと同じ見た目）、寿司D（rating 5）だけ残る
    fireEvent.click(ratingStar(5))
    for (const n of [1, 2, 3, 4, 5]) {
      expect(ratingStar(n).textContent).toBe('★')
    }
    expect(ratingStar(5).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('heading', { name: '寿司D' })).toBeTruthy()
    for (const name of ['カフェA', 'カフェB', 'ラーメンC', 'ラーメンE', 'みらい公園']) {
      expect(screen.queryByRole('heading', { name: `${name}` })).toBeNull()
    }
    expect(screen.getByText('全6件中、1件を表示')).toBeTruthy()

    // ★2 を押す →「★2以上」に切り替わる（カフェA(4)・カフェB(2)・ラーメンC(3)・寿司D(5)）
    fireEvent.click(ratingStar(2))
    expect(ratingStar(2).getAttribute('aria-pressed')).toBe('true')
    expect(ratingStar(5).getAttribute('aria-pressed')).toBe('false')
    for (const n of [1, 2]) {
      expect(ratingStar(n).textContent).toBe('★')
    }
    for (const n of [3, 4, 5]) {
      expect(ratingStar(n).textContent).toBe('☆')
    }
    for (const name of ['カフェA', 'カフェB', 'ラーメンC', '寿司D']) {
      expect(screen.getByRole('heading', { name: `${name}` })).toBeTruthy()
    }
    expect(screen.getByText('全6件中、4件を表示')).toBeTruthy()
  })

  it('(design-p3) 評価フィルタの星はタップ領域44px・適用中は「★n以上」の文字バッジを常時表示', () => {
    seedFilterItems()
    renderSection()
    fireEvent.click(screen.getByRole('button', { name: /^絞り込み/ }))

    // 星5つのタップ領域は44px（size-11）
    for (let n = 1; n <= 5; n++) {
      expect(ratingStar(n).className).toContain('size-11')
    }
    // 未適用のときは文字バッジは出ない（星ボタン5つのみ）
    expect(within(ratingGroup().parentElement).queryByText('★3以上')).toBeNull()

    // ★3 を押す → 行内に「★3以上」の文字バッジが出る（色だけに頼らない）
    fireEvent.click(ratingStar(3))
    expect(within(ratingGroup().parentElement).getByText('★3以上')).toBeTruthy()

    // ★5 に切り替える → バッジは「★5のみ」になる
    fireEvent.click(ratingStar(5))
    expect(within(ratingGroup().parentElement).getByText('★5のみ')).toBeTruthy()
    expect(within(ratingGroup().parentElement).queryByText('★5以上')).toBeNull()

    // 同じ星（★5）でもう一度押して解除 → バッジは消える
    fireEvent.click(ratingStar(5))
    expect(within(ratingGroup().parentElement).queryByText('★5のみ')).toBeNull()
  })

  it('キーワード: 名前を対象に部分一致する（大小文字無視）', () => {
    seedFilterItems()
    renderSection()
    fireEvent.click(screen.getByRole('button', { name: /^絞り込み/ }))

    fireEvent.change(keywordInput(), { target: { value: 'ラーメン' } })
    for (const name of ['ラーメンC', 'ラーメンE']) {
      expect(screen.getByRole('heading', { name: `${name}` })).toBeTruthy()
    }
    for (const name of ['カフェA', 'カフェB', '寿司D', 'みらい公園']) {
      expect(screen.queryByRole('heading', { name: `${name}` })).toBeNull()
    }
    expect(screen.getByText('全6件中、2件を表示')).toBeTruthy()
  })

  it('キーワード: メモ本文を対象に部分一致する（大小文字無視）', () => {
    seedFilterItems()
    renderSection()
    fireEvent.click(screen.getByRole('button', { name: /^絞り込み/ }))

    // 「静か」はカフェAのメモ本文にしか出ない
    fireEvent.change(keywordInput(), { target: { value: '静か' } })
    expect(screen.getByRole('heading', { name: 'カフェA' })).toBeTruthy()
    expect(screen.getByText('全6件中、1件を表示')).toBeTruthy()

    // 「WIFI」はカフェAのメモ「静かでWiFiが速い」に大小文字無視で一致する
    fireEvent.change(keywordInput(), { target: { value: 'WIFI' } })
    expect(screen.getByRole('heading', { name: 'カフェA' })).toBeTruthy()
    for (const name of ['カフェB', 'ラーメンC', 'ラーメンE', '寿司D', 'みらい公園']) {
      expect(screen.queryByRole('heading', { name: `${name}` })).toBeNull()
    }
    expect(screen.getByText('全6件中、1件を表示')).toBeTruthy()
  })

  it('複数条件は AND で適用される（WiFiあり ＋ ラーメン ＝ internet_access 登録のラーメンだけ）', () => {
    seedFilterItems()
    renderSection()
    fireEvent.click(screen.getByRole('button', { name: /^絞り込み/ }))

    fireEvent.click(within(wifiGroup()).getByRole('checkbox', { name: 'Wi-Fi' }))
    fireEvent.click(cuisineHeader())
    expect(cuisineCheck('寿司（1件）')).toBeTruthy()
    clearCuisines()
    fireEvent.click(cuisineCheck('ラーメン（2件）'))

    expect(screen.getByRole('heading', { name: 'ラーメンC' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'ラーメンE' })).toBeTruthy()
    for (const name of ['カフェA', 'カフェB', '寿司D', 'みらい公園']) {
      expect(screen.queryByRole('heading', { name: `${name}` })).toBeNull()
    }
    expect(screen.getByText('全6件中、2件を表示')).toBeTruthy()
  })

  it('複数条件は AND で適用される（キーワード ＋ ★評価 ＝ 両方一致のものだけ）', () => {
    seedFilterItems()
    renderSection()
    fireEvent.click(screen.getByRole('button', { name: /^絞り込み/ }))

    fireEvent.change(keywordInput(), { target: { value: 'ラーメン' } })
    fireEvent.click(ratingStar(1))

    // ラーメンC（rating 3）は一致するが、ラーメンE（rating 0 ＝ 未評価）は一致しない
    expect(screen.getByRole('heading', { name: 'ラーメンC' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'ラーメンE' })).toBeNull()
    for (const name of ['カフェA', 'カフェB', '寿司D', 'みらい公園']) {
      expect(screen.queryByRole('heading', { name: `${name}` })).toBeNull()
    }
    expect(screen.getByText('全6件中、1件を表示')).toBeTruthy()
  })

  it('絞り込み結果が0件のときは案内文と「条件をリセット」が出る、リセットで全件に戻る', () => {
    seedFilterItems()
    renderSection()
    fireEvent.click(screen.getByRole('button', { name: /^絞り込み/ }))

    // 車椅子一部対応以上 {カフェA, ラーメンC} × ★5のみ {寿司D} ＝ 0件（両方を満たすアイテムが無い）
    fireEvent.click(wcCheck())
    fireEvent.click(ratingStar(5))

    expect(screen.getByText('現在の絞り込み条件に一致するアイテムはありません。')).toBeTruthy()
    for (const name of ['カフェA', 'カフェB', 'ラーメンC', 'ラーメンE', '寿司D', 'みらい公園']) {
      expect(screen.queryByRole('heading', { name: `${name}` })).toBeNull()
    }

    // (design-p2) リセットは中立色: amber（評価・種別バッジ専用）を使わない
    for (const btn of screen.getAllByRole('button', { name: '条件をリセット' })) {
      expect(btn.className).not.toContain('amber')
    }

    // design-p1: 全クリアは文字ボタン「条件をリセット」（フィルタバーと0件案内の2箇所）。
    // どちらも同じリセット処理なのでどちらでもよい
    fireEvent.click(screen.getAllByRole('button', { name: '条件をリセット' })[0])
    expect(screen.getByText('6件')).toBeTruthy()
    expect(wcCheck().checked).toBe(false)
    // 星ボタンは全て解除（「すべて」に戻る）
    for (let n = 1; n <= 5; n++) {
      expect(ratingStar(n).getAttribute('aria-pressed')).toBe('false')
    }
    expect(screen.getByRole('heading', { name: 'カフェA' })).toBeTruthy()
  })

  it('絞り込み中は「条件をリセット」文字ボタンが出て、クリックで全5条件が一括解除される（design-p1）', () => {
    seedFilterItems()
    renderSection()
    fireEvent.click(screen.getByRole('button', { name: /^絞り込み/ }))

    // 絞り込みしていないときはリセットボタンが出ない
    expect(screen.queryByRole('button', { name: '条件をリセット' })).toBeNull()

    // 全5条件（キーワード・WiFi・車椅子・料理・評価）を同時に適用する
    fireEvent.change(keywordInput(), { target: { value: 'ラーメン' } })
    fireEvent.click(within(wifiGroup()).getByRole('checkbox', { name: 'Wi-Fi' }))
    fireEvent.click(wcCheck())
    fireEvent.click(cuisineHeader())
    clearCuisines()
    fireEvent.click(cuisineCheck('ラーメン（2件）'))
    fireEvent.click(ratingStar(2))

    // 5条件の AND で一致するのはラーメンCだけ（rating 3 が ★2以上を満足）
    expect(screen.getByRole('heading', { name: 'ラーメンC' })).toBeTruthy()
    for (const name of ['カフェA', 'カフェB', 'ラーメンE', '寿司D', 'みらい公園']) {
      expect(screen.queryByRole('heading', { name: `${name}` })).toBeNull()
    }
    expect(screen.getByText('全6件中、1件を表示')).toBeTruthy()

    // 全クリアは文字ボタン「条件をリセット」（✕は入力クリア専用）
    const resetBtn = screen.getByRole('button', { name: '条件をリセット' })
    expect(resetBtn).toBeTruthy()
    fireEvent.click(resetBtn)

    // キーワードが空になり、全条件（チップ・星）が解除され、全件が表示される
    expect(keywordInput().value).toBe('')
    expect(within(wifiGroup()).getByRole('checkbox', { name: 'Wi-Fi' }).checked).toBe(false)
    expect(wcCheck().checked).toBe(false)
    // 星ボタンは全て解除（「すべて」に戻る）
    for (let n = 1; n <= 5; n++) {
      expect(ratingStar(n).getAttribute('aria-pressed')).toBe('false')
    }
    expect(cuisineCheck('ラーメン（2件）').checked).toBe(true)
    expect(screen.getByText('6件')).toBeTruthy()
    for (const name of ['カフェA', 'カフェB', 'ラーメンC', 'ラーメンE', '寿司D', 'みらい公園']) {
      expect(screen.getByRole('heading', { name: `${name}` })).toBeTruthy()
    }
    expect(screen.queryByRole('button', { name: '条件をリセット' })).toBeNull()
  })

  it('キーワードを入力すると入力欄の✕（キーワードをクリア）が出て、クリックで入力だけ消える', () => {
    seedFilterItems()
    renderSection()
    fireEvent.click(screen.getByRole('button', { name: /^絞り込み/ }))

    const kw = screen.getByRole('textbox', { name: '名前・メモで絞り込む' })
    // 入力が無いとき: 入力欄の✕は出ない（design-p1: 消すものが無い）
    expect(screen.queryByRole('button', { name: 'キーワードをクリア' })).toBeNull()

    // 入力が有るとき: ✕が出て、クリックで入力だけ消える
    fireEvent.change(kw, { target: { value: 'ラーメン' } })
    const clearBtn = screen.getByRole('button', { name: 'キーワードをクリア' })
    expect(clearBtn.parentElement).toBe(kw.parentElement)
    expect(clearBtn.title).toBe('入力したキーワードを消します')
    fireEvent.click(clearBtn)
    expect(screen.getByRole('textbox', { name: '名前・メモで絞り込む' }).value).toBe('')
    expect(screen.queryByRole('button', { name: 'キーワードをクリア' })).toBeNull()
  })

  it('ジャンルを持つ施設がなければ、ジャンル欄に選択肢がないと表示する', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([PARK]))
    renderSection()
    fireEvent.click(screen.getByRole('button', { name: /^絞り込み/ }))

    expect(keywordInput()).toBeTruthy()
    expect(wifiGroup()).toBeTruthy()
    expect(wcCheck()).toBeTruthy()
    expect(ratingGroup()).toBeTruthy()
    expect(cuisineHeader().disabled).toBe(true)
    expect(cuisineHeader().textContent).toContain('該当ジャンルなし')
    expect(cuisineGroup()).toBeNull()
  })

  it('0件のときはフィルタバーは出ない', () => {
    renderSection()
    expect(screen.queryByRole('textbox', { name: '名前・メモで絞り込む' })).toBeNull()
    expect(screen.queryByRole('group', { name: '設備で絞る' })).toBeNull()
    expect(screen.queryByRole('checkbox', { name: '車椅子' })).toBeNull()
    expect(screen.queryByRole('group', { name: '評価で絞る' })).toBeNull()
  })

  it('フィルタ状態はスクラップブックローカル: 再レンダで初期化される・保存データは変わらない', () => {
    seedFilterItems()
    const { view } = renderSection()
    fireEvent.click(screen.getByRole('button', { name: /^絞り込み/ }))

    fireEvent.click(within(wifiGroup()).getByRole('checkbox', { name: 'Wi-Fi' }))
    expect(screen.getByText('全6件中、3件を表示')).toBeTruthy()

    // コンポーネントをアンマウントして再レンダ（状態はローカルなので初期化される）
    view.unmount()
    renderSection()
    fireEvent.click(screen.getByRole('button', { name: /^絞り込み/ }))

    expect(screen.getByText('6件')).toBeTruthy()
    expect(within(wifiGroup()).getByRole('checkbox', { name: 'Wi-Fi' }).checked).toBe(false)
    // 絞り込みは表示のみで、localStorage の保存データは変更されない
    expect(storedItems()).toHaveLength(6)
  })
})

describe('MemochoSection: 横長コンパクトフィルタバー（id 28。1行1コントロール＋チップ横スクロール）', () => {
  it('設備は狭い幅で折り返す、評価行は星5つの1行', () => {
    seedFilterItems()
    renderSection()
    fireEvent.click(screen.getByRole('button', { name: /^絞り込み/ }))

    // 設備のチェックボックス群は見出しなしで折り返せる。
    const wc = wcCheck()
    const wcGroup = wc.parentElement.parentElement
    expect(wcGroup.className).toContain('flex')
    expect(wcGroup).toBe(screen.getByRole('group', { name: '設備で絞る' }))
    expect(wcGroup.className).toContain('flex-wrap')
    expect(wcGroup.className).not.toContain('overflow-x-auto')
    expect(wcGroup.parentElement.className).toContain('min-h-[44px]')
    expect(wcGroup.previousElementSibling).toBeNull()

    // 評価行: 星ボタン5つの1行（カードの★評価行と同じ。5つの小さいボタンは
    //   横にはみ出さないため overflow-x-auto は不要・改行しない flex 1行）
    const rating = ratingGroup()
    expect(rating.className).toContain('flex')
    expect(rating.className).not.toContain('flex-wrap')
    expect(within(rating).getAllByRole('button')).toHaveLength(5)
    const row = rating.parentElement
    expect(row.className).toContain('flex')
    expect(row.className).toContain('min-h-[44px]')
    // 見出し（★ 評価）は星群と同じ行に横並び
    expect(rating.previousElementSibling).toBeTruthy()
    expect(rating.previousElementSibling.className).toContain('min-h-[44px]')
  })

  it('料理ジャンルのトグルをクリックすると展開されてチップ群が表示される', () => {
    seedFilterItems()
    renderSection()
    fireEvent.click(screen.getByRole('button', { name: /^絞り込み/ }))

    const header = cuisineHeader()
    expect(header.getAttribute('aria-expanded')).toBe('false')
    expect(cuisineGroup()).toBeNull() // 初期は折りたたみ（チップ群非表示）

    fireEvent.click(header) // 展開
    expect(header.getAttribute('aria-expanded')).toBe('true')
    expect(cuisineGroup()).toBeTruthy() // 展開でチップ群が表示される
  })
})

describe('MemochoSection: メモマップ（保存済み施設を地図で表示）', () => {
  it('地図・フィルタ・選択操作が同じパネルを切り替える', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([makeItem()]))
    renderSection()
    const map = memoMapToggle()
    const filter = screen.getByRole('button', { name: /絞り込み/ })
    const select = screen.getByRole('button', { name: '選択' })
    const panel = document.getElementById(map.getAttribute('aria-controls'))

    expect(panel.hidden).toBe(true)
    fireEvent.click(map)
    expect(panel.querySelector('.results-map-body')).toBeTruthy()
    fireEvent.click(filter)
    expect(panel.querySelector('.results-map-body')).toBeNull()
    expect(within(panel).getByRole('textbox')).toBeTruthy()
    fireEvent.click(select)
    expect(within(panel).queryByRole('textbox')).toBeNull()
    expect(within(panel).getByRole('button', { name: '全て選択' })).toBeTruthy()
    fireEvent.click(map)
    expect(within(panel).queryByRole('button', { name: '全て選択' })).toBeNull()
    expect(panel.querySelector('.results-map-body')).toBeTruthy()
  })

  it('座標を持つアイテムが施設アイコンピンで地図に表示される（既定は折りたたみ・展開でピンが出る）', async () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([makeItem(), PARK]))
    renderSection()

    // 地図ブロックは出るが既定は折りたたみ（地図は生成されない）
    const toggle = memoMapToggle()
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(mockState.api._state.maps).toHaveLength(0)

    // 展開 → 地図がマウントされ、アイテムがアイコンピンで表示される
    await openMemoMap()
    const map = getMemoMap()
    expect(map).toBeTruthy()

    await waitFor(() => {
      const features = map._lastGeoJSON.data.features
      expect(features).toHaveLength(2)
      expect(features.map((f) => f.properties.key).sort()).toEqual(['default/node/1001', 'default/way/77'])
      expect(features.find((f) => f.properties.key === 'default/node/1001').properties.icon).toBe('cafe.png')
      expect(features.find((f) => f.properties.key === 'default/way/77').properties.icon).toBe('tree_and_bench.png')
    })
  })

  it('重なり基準でクラスタ表示される（公開マップと同じ clusterRadius 44・clusterMaxZoom 13）', async () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([makeItem(), PARK]))
    renderSection()
    await openMemoMap()
    // ソース／レイヤは地図の load 後（非同期）に追加される
    await waitFor(() => {
      expect(getMemoMap()._sources.get('results')).toBeTruthy()
    })
    const map = getMemoMap()
    const src = map._sources.get('results')
    expect(src.cluster).toBe(true)
    expect(src.clusterRadius).toBe(44)
    expect(src.clusterMaxZoom).toBe(13)
    // クラスタ円＋件数ラベルのレイヤが出る（公開マップと同一）
    const ids = map._layers.map((l) => l.id)
    expect(ids).toContain('poi-cluster')
    expect(ids).toContain('poi-cluster-count')
  })

  it('ピンはフィルタに連動する（フィルタで除外されたアイテムは地図に出ない）', async () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([
      makeItem(), // テスト珈琲店
      makeItem({ id: 2002, name: 'ラーメン屋', tags: { name: 'ラーメン屋', cuisine: 'ramen' } }),
    ]))
    renderSection()
    await openMemoMap()
    const map = getMemoMap()
    await waitFor(() => expect(map._lastGeoJSON.data.features).toHaveLength(2))

    // キーワード「珈琲」で絞り込む → 珈琲店だけ残る
    fireEvent.click(screen.getByRole('button', { name: /^絞り込み/ }))
    fireEvent.change(keywordInput(), { target: { value: '珈琲' } })
    await openMemoMap()
    await waitFor(() => {
      const features = getMemoMap()._lastGeoJSON.data.features
      expect(features).toHaveLength(1)
      expect(features[0].properties.key).toBe('default/node/1001')
    })
  })

  it('ピンをタップすると対応するカードが選択される（スクロール＋ハイライト・詳細シートは開かない）', async () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([makeItem(), PARK]))
    renderSection()
    await openMemoMap()
    const map = getMemoMap()
    await waitFor(() => expect(map._lastGeoJSON.data.features).toHaveLength(2))

    // 公園のピンをタップ（公開マップテストと同じく layer を付与: クラスタ
    // 有効時、ハンドラが feature.layer.id を見るため）
    const feature = map._lastGeoJSON.data.features.find((f) => f.properties.key === 'default/way/77')
    act(() => {
      map.fire('click', 'poi-icon', {
        features: [{ ...feature, layer: { id: 'poi-icon' } }],
        lngLat: { lat: feature.geometry.coordinates[1], lng: feature.geometry.coordinates[0] }
      })
    })

    // 対応するカードがハイライトされる
    const card = document.getElementById('memocho-card-default/way/77')
    expect(card).toBeTruthy()
    await waitFor(() => {
      expect(card.className).toContain('facility-card--selected')
    })
    // 詳細シートは開かない
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('一覧の最後のカードを選んでも一覧をスクロールしない', async () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([makeItem(), PARK]))
    renderSection()
    await openMemoMap()
    const scrollSpy = vi.fn()
    Element.prototype.scrollIntoView = scrollSpy
    try {
      const cards = document.querySelectorAll('.memo-list [id^="memocho-card-"]')
      expect(cards).toHaveLength(2)
      const [first, last] = cards
      fireEvent.click(first.querySelector('h3'))
      fireEvent.click(last.querySelector('h3'))
      expect(last.className).toContain('facility-card--selected')
      expect(scrollSpy).not.toHaveBeenCalled()
    } finally {
      delete Element.prototype.scrollIntoView
    }
  })

  it('別のカードを選ぶと同じ地図で施設へ移動し、一覧全体に再フィットしない', async () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([makeItem(), PARK]))
    renderSection()
    await openMemoMap()
    const map = getMemoMap()
    const cameraCalls = () => map._calls.filter(({ name }) => name === 'fitBounds' || name === 'easeTo')
    await waitFor(() => expect(cameraCalls().some(({ name }) => name === 'fitBounds')).toBe(true))
    const beforeSelection = cameraCalls().length

    await act(async () => {
      fireEvent.click(screen.getByRole('heading', { name: 'テスト珈琲店' }))
    })
    await act(async () => {
      fireEvent.click(screen.getByRole('heading', { name: PARK.name }))
    })

    expect(getMemoMap()).toBe(map)
    const moves = cameraCalls().slice(beforeSelection)
    expect(moves.map(({ name }) => name)).toEqual(['easeTo', 'easeTo'])
    expect(moves.map(({ args }) => args[0].center)).toEqual([[135.5, 34.85], [PARK.lon, PARK.lat]])
  })

  it('ピンをタップすると対応カードへスクロールする（scrollIntoView が呼ばれる）', async () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([makeItem()]))
    renderSection()
    await openMemoMap()
    const map = getMemoMap()
    await waitFor(() => expect(map._lastGeoJSON.data.features).toHaveLength(1))

    // jsdom には Element.prototype.scrollIntoView が無いのでスタブする
    const scrollSpy = vi.fn()
    Element.prototype.scrollIntoView = scrollSpy
    const feature = map._lastGeoJSON.data.features[0]
    act(() => {
      map.fire('click', 'poi-icon', {
        features: [{ ...feature, layer: { id: 'poi-icon' } }],
        lngLat: { lat: feature.geometry.coordinates[1], lng: feature.geometry.coordinates[0] }
      })
    })

    expect(scrollSpy).toHaveBeenCalledWith(expect.objectContaining({ behavior: 'smooth', block: 'start' }))
    delete Element.prototype.scrollIntoView
  })

  it('最大化中のピンタップで最大化が解除され、カードが選択される', async () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([makeItem()]))
    renderSection()
    await openMemoMap()
    const map = getMemoMap()
    await waitFor(() => expect(map._lastGeoJSON.data.features).toHaveLength(1))

    // 最大化 → ポータル表示（fixed）になる。地図が張り替えられるため
    // 新しい地図の描画を待ってからピンをタップする
    fireEvent.click(screen.getByRole('button', { name: '地図を最大化' }))
    const panel = () => document.querySelector('.results-map-panel')
    expect(panel().className).toContain('fixed')
    await waitFor(() => expect(getMemoMap()._lastGeoJSON?.data?.features).toHaveLength(1))
    const map2 = getMemoMap()
    const scrollSpy = vi.fn()
    Element.prototype.scrollIntoView = scrollSpy
    const feature = map2._lastGeoJSON.data.features[0]
    act(() => {
      map2.fire('click', 'poi-icon', {
        features: [{ ...feature, layer: { id: 'poi-icon' } }],
        lngLat: { lat: feature.geometry.coordinates[1], lng: feature.geometry.coordinates[0] }
      })
    })

    // 最大化が解除され（fixed が外れる）
    expect(panel().className).not.toContain('fixed')
    // カードが選択され、スクロールも呼ばれる
    const card = document.getElementById('memocho-card-default/node/1001')
    expect(card).toBeTruthy()
    await waitFor(() => expect(card.className).toContain('facility-card--selected'))
    expect(scrollSpy).toHaveBeenCalledWith(expect.objectContaining({ behavior: 'smooth', block: 'start' }))
    delete Element.prototype.scrollIntoView
  })

  it('非表示（フィルタで除外された）カードのピンをタップしても何も起きない', async () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([
      makeItem(),
      makeItem({ id: 2002, name: 'ラーメン屋', tags: { name: 'ラーメン屋', cuisine: 'ramen' } }),
    ]))
    renderSection()
    fireEvent.click(screen.getByRole('button', { name: /^絞り込み/ }))

    // キーワード「珈琲」で絞り込む（ラーメン屋が除外される）
    fireEvent.change(keywordInput(), { target: { value: '珈琲' } })
    await openMemoMap()
    const map = getMemoMap()
    await waitFor(() => expect(map._lastGeoJSON.data.features).toHaveLength(1))

    // 除外されたラーメン屋のピンをタップ → 選択されない
    act(() => {
      map.fire('click', 'poi-icon', {
        features: [{ layer: { id: 'poi-icon' }, properties: { key: 'default/node/2002' } }],
        lngLat: { lat: 34.85, lng: 135.5 }
      })
    })
    expect(document.getElementById('memocho-card-default/node/2002')).toBeNull()
    expect(document.getElementById('memocho-card-default/node/1001').className).not.toContain('facility-card--selected')
  })

  it('座標を持たないアイテムはピンにならない（全アイテムが座標なしなら地図は出ない）', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([
      makeItem({ lat: null, lon: null }),
    ]))
    renderSection()

    // カードは表示されるが、地図ブロックは出ない
    expect(screen.getByText('テスト珈琲店')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'マップ' })).toBeNull()
    expect(mockState.api._state.maps).toHaveLength(0)
  })

  it('ごみ箱ビューでは地図が表示されない', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([
      { ...makeItem(), deletedAt: '2026-01-03T00:00:00.000Z' },
    ]))
    renderSection({ view: 'trash' })

    expect(screen.queryByRole('button', { name: 'マップ' })).toBeNull()
    expect(mockState.api._state.maps).toHaveLength(0)
  })

  it('ローカル施設（手動追加）のピンも地図に表示され、タップで対応カードが選択される', async () => {
    const LOCAL = {
      type: 'local',
      id: '9f8e7d6c5b4a3210',
      name: '街角の喫茶店',
      lat: 34.82,
      lon: 135.52,
      tags: { name: '街角の喫茶店', amenity: 'cafe' },
      memo: '',
      addedAt: '2026-01-03T00:00:00.000Z',
    }
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([makeItem(), LOCAL]))
    renderSection()
    await openMemoMap()
    const map = getMemoMap()
    await waitFor(() => expect(map._lastGeoJSON.data.features).toHaveLength(2))

    // ロカル施設のピンも表示される（OSM 施設と区別しない・同じ操作で扱える）
    const feature = map._lastGeoJSON.data.features.find(
      (f) => f.properties.key === 'default/local/9f8e7d6c5b4a3210'
    )
    expect(feature).toBeTruthy()

    // ピンをタップ → 対応カードが選択される
    act(() => {
      map.fire('click', 'poi-icon', {
        features: [{ ...feature, layer: { id: 'poi-icon' } }],
        lngLat: { lat: feature.geometry.coordinates[1], lng: feature.geometry.coordinates[0] }
      })
    })
    const card = document.getElementById('memocho-card-default/local/9f8e7d6c5b4a3210')
    expect(card).toBeTruthy()
    await waitFor(() => expect(card.className).toContain('facility-card--selected'))
    // 詳細シートは開かない
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

// ===== レイアウト: 検索結果画面（MobileListTab）に揃える =====
describe('MemochoSection: レイアウト（見出しとメモマップを固定・リストは独立スクロール）', () => {
  it('見出しと操作タブは固定され、カードリストは独立してスクロールする', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([makeItem()]))
    renderSection()

    // フル高さの縦flex（MobileListTabと同じ骨格）
    const section = document.querySelector('section[aria-label="スクラップブック"]')
    expect(section.className).toContain('h-full')
    expect(section.className).toContain('flex')
    expect(section.className).toContain('flex-col')

    // メモマップは見出しより後の固定領域
    const mapBlock = screen.getByRole('button', { name: 'マップ' }).closest('.shrink-0')
    const heading = screen.getByRole('heading', { name: 'スクラップブック' })
    expect(mapBlock).toBeTruthy()
    expect(mapBlock.className).toContain('shrink-0')
    expect(heading.compareDocumentPosition(mapBlock) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    // フィルタ・カードリストは独立スクロールエリア内
    const scrollArea = section.querySelector('.overflow-y-auto')
    expect(section.firstElementChild.contains(heading)).toBe(true)
    expect(screen.queryByRole('combobox', { name: '並び順' })).toBeNull()
    const filter = screen.getByRole('button', { name: '絞り込み' })
    fireEvent.click(filter)
    const panel = document.getElementById(filter.getAttribute('aria-controls'))
    expect(within(panel).getByRole('combobox', { name: '並び順' }).value).toBe('none')
    expect(scrollArea.className).toContain('overflow-y-auto')
    expect(scrollArea.className).toContain('min-h-0')
    const card = document.getElementById('memocho-card-default/node/1001')
    expect(scrollArea.contains(card)).toBe(true)
  })

  it('座標を持つアイテムが0件のときは地図ブロックが無く、見出しは最上部に固定される', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([
      makeItem({ lat: null, lon: null }),
    ]))
    renderSection()

    const section = document.querySelector('section[aria-label="スクラップブック"]')
    // スクロールエリアは flex-1 の子要素（スクラップブックバー・地図ブロックより下）
    const scrollArea = [...section.children].find((el) => el.className.includes('flex-1'))
    expect(scrollArea.className).toContain('overflow-y-auto')
    expect(scrollArea.className).toContain('min-h-0')
    // 地図が無くても見出しは固定領域
    const heading = screen.getByRole('heading', { name: 'スクラップブック' })
    expect(scrollArea.contains(heading)).toBe(false)
    expect(section.firstElementChild.contains(heading)).toBe(true)
    expect(screen.queryByRole('button', { name: 'マップ' })).toBeNull()
  })
})


describe('MemochoSection: コンテキストメニューと最大化（ピースO）', () => {
  const cardId = 'memocho-card-default/node/1001'

  // 各テストは独立して1回だけ render（beforeEach で二重描画しない。
  // useMemocho はモジュールキャッシュ経由で読み込むため、localStorage 変更後に
  // 再描画するには resetMemochoStore() が必要）
  const renderWith = (items, overrides = {}) => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify(items))
    resetMemochoStore()
    renderSection(overrides)
  }

  const openMenu = () => {
    const card = document.getElementById(cardId)
    fireEvent.contextMenu(card, { clientX: 100, clientY: 100 })
    return screen.getByRole('menu')
  }

  it('カードの右クリックでメニューが開き、「最大化」「登録削除」の2項目が出る', () => {
    renderWith([makeItem()])
    const menu = openMenu()
    expect(menu).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: '最大化' })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: '登録削除' })).toBeTruthy()
  })

  it('カード内の対話要素（星ボタン）の右クリックではメニューが開かない', () => {
    renderWith([makeItem()])
    const starBtn = screen.getByRole('button', { name: /を1つ星で評価する/ })
    fireEvent.contextMenu(starBtn, { clientX: 100, clientY: 100 })
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('メニューの外をタップすると閉じる', () => {
    renderWith([makeItem()])
    openMenu()
    expect(screen.getByRole('menu')).toBeTruthy()
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('Escキーでメニューを閉じる', () => {
    renderWith([makeItem()])
    openMenu()
    expect(screen.getByRole('menu')).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('スクロールでメニューを閉じる', () => {
    renderWith([makeItem()])
    openMenu()
    expect(screen.getByRole('menu')).toBeTruthy()
    fireEvent.scroll(window)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('画面端でクリックしてもメニューはビューポート内に収まる', () => {
    renderWith([makeItem()])
    const card = document.getElementById(cardId)
    fireEvent.contextMenu(card, { clientX: 5000, clientY: 5000 })
    const menu = screen.getByRole('menu')
    const left = parseInt(menu.style.left, 10)
    const top = parseInt(menu.style.top, 10)
    expect(left).toBeLessThanOrEqual(window.innerWidth - 8)
    expect(top).toBeLessThanOrEqual(window.innerHeight - 8)
  })

  it('「登録削除」を選ぶとメニューが閉じ、カードの2段階確認帯が出る', () => {
    renderWith([makeItem()])
    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: '登録削除' }))
    expect(screen.queryByRole('menu')).toBeNull()
    expect(screen.getByText(/削除しますか？/)).toBeTruthy()
    expect(screen.getByText(/ごみ箱へ移動します/)).toBeTruthy()
    expect(storedItems()).toHaveLength(1)
    expect(storedItems()[0].deletedAt).toBeUndefined()
  })

  it('「最大化」を選ぶとメニューが閉じ、オーバーレイにカードが表示される', () => {
    renderWith([makeItem()])
    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: '最大化' }))
    expect(screen.queryByRole('menu')).toBeNull()
    // オーバーレイに「閉じる」ボタンが出る
    expect(screen.getByRole('button', { name: '閉じる' })).toBeTruthy()
    // 一覧からは除外される（単一アイテムなのでリストにはカードが無い）
    const scrollArea = screen.getByRole('region', { name: 'スクラップブック' }).querySelector('.overflow-y-auto')
    expect(scrollArea.contains(document.getElementById(cardId))).toBe(false)
    // オーバーレイ内にカードが表示される
    const overlay = screen.getByRole('button', { name: '閉じる' }).closest('.fixed')
    expect(overlay).toBeTruthy()
    expect(overlay.contains(document.getElementById(cardId))).toBe(true)
  })

  it('最大化表示ではメモ欄のtextareaは行数12・文字サイズが大きく、通常は行数3', () => {
    renderWith([makeItem()])
    // 通常: rows=3
    fireEvent.click(screen.getByLabelText('テスト珈琲店のメモ'))
    expect(screen.getByLabelText('テスト珈琲店のメモ').rows).toBe(3)
    // フォーカスを外して確定（編集モードを抜ける）
    fireEvent.blur(screen.getByLabelText('テスト珈琲店のメモ'))

    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: '最大化' }))
    // 最大化: rows=12
    fireEvent.click(screen.getByLabelText('テスト珈琲店のメモ'))
    const textarea = screen.getByLabelText('テスト珈琲店のメモ')
    expect(textarea.rows).toBe(12)
    expect(textarea.className).toContain('text-sm')
  })

  it('「閉じる」ボタンでオーバーレイを閉じ、カードが一覧に戻る', () => {
    renderWith([makeItem()])
    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: '最大化' }))
    fireEvent.click(screen.getByRole('button', { name: '閉じる' }))
    expect(screen.queryByRole('button', { name: '閉じる' })).toBeNull()
    const scrollArea = screen.getByRole('region', { name: 'スクラップブック' }).querySelector('.overflow-y-auto')
    expect(scrollArea.contains(document.getElementById(cardId))).toBe(true)
  })

  it('Escキーでオーバーレイを閉じる', () => {
    renderWith([makeItem()])
    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: '最大化' }))
    expect(screen.getByRole('button', { name: '閉じる' })).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('button', { name: '閉じる' })).toBeNull()
  })

  it('最大化中にメモを削除するとオーバーレイが閉じる', () => {
    renderWith([makeItem()])
    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: '最大化' }))
    expect(screen.getByRole('button', { name: '閉じる' })).toBeTruthy()
    // カードのごみ箱ボタン（2段階確認）で削除
    fireEvent.click(screen.getByRole('button', { name: 'テスト珈琲店をスクラップブックから削除' }))
    fireEvent.click(screen.getByRole('button', { name: '削除' }))
    expect(screen.queryByRole('button', { name: '閉じる' })).toBeNull()
    expect(screen.getByText(/まだ登録がありません/)).toBeTruthy()
    expect(storedItems()[0].deletedAt).toBeTruthy()
  })

  it('ごみ箱ビューではコンテキストメニューが出ない', () => {
    renderWith([makeItem({ deletedAt: '2026-06-15T10:30:00.000Z' })], { view: 'trash' })
    const el = screen.getByText('テスト珈琲店')
    fireEvent.contextMenu(el, { clientX: 100, clientY: 100 })
    expect(screen.queryByRole('menu')).toBeNull()
  })

  describe('長押し（約550ms）', () => {
    it('550msの長押しでメニューが開く', () => {
      vi.useFakeTimers()
      renderWith([makeItem()])
      const card = document.getElementById(cardId)
      fireEvent.pointerDown(card, { clientX: 100, clientY: 100, button: 0 })
      expect(screen.queryByRole('menu')).toBeNull()
      act(() => { vi.advanceTimersByTime(550) })
      expect(screen.getByRole('menu')).toBeTruthy()
      vi.useRealTimers()
    })

    it('長押し中にポインタが10px以上動いた場合はキャンセルされる', () => {
      vi.useFakeTimers()
      renderWith([makeItem()])
      const card = document.getElementById(cardId)
      fireEvent.pointerDown(card, { clientX: 100, clientY: 100, button: 0 })
      fireEvent.pointerMove(card, { clientX: 160, clientY: 100 })
      act(() => { vi.advanceTimersByTime(550) })
      expect(screen.queryByRole('menu')).toBeNull()
      vi.useRealTimers()
    })

    it('550ms未満で離れた場合はキャンセルされる', () => {
      vi.useFakeTimers()
      renderWith([makeItem()])
      const card = document.getElementById(cardId)
      fireEvent.pointerDown(card, { clientX: 100, clientY: 100, button: 0 })
      fireEvent.pointerUp(card)
      act(() => { vi.advanceTimersByTime(550) })
      expect(screen.queryByRole('menu')).toBeNull()
      vi.useRealTimers()
    })

    it('カード内の対話要素（星ボタン）の長押しではメニューが開かない', () => {
      vi.useFakeTimers()
      renderWith([makeItem()])
      const starBtn = screen.getByRole('button', { name: /を1つ星で評価する/ })
      fireEvent.pointerDown(starBtn, { clientX: 100, clientY: 100, button: 0 })
      act(() => { vi.advanceTimersByTime(550) })
      expect(screen.queryByRole('menu')).toBeNull()
      vi.useRealTimers()
    })

    it('長押しで開いた直後のクリックはカードの選択処理を走らせない（抑止）', () => {
      vi.useFakeTimers()
      renderWith([makeItem()])
      const card = document.getElementById(cardId)
      fireEvent.pointerDown(card, { clientX: 100, clientY: 100, button: 0 })
      act(() => { vi.advanceTimersByTime(550) })
      expect(screen.getByRole('menu')).toBeTruthy()
      // メニューを外側タップで閉じてからカードをクリック（通常なら選択される）
      fireEvent.pointerDown(document.body)
      fireEvent.click(screen.getByText('テスト珈琲店'))
      expect(card.className).not.toContain('facility-card--selected')
      vi.useRealTimers()
    })

    it('通常クリック（長押しなし）は従来どおりカードを選択する', () => {
      renderWith([makeItem()])
      const card = document.getElementById(cardId)
      fireEvent.click(screen.getByText('テスト珈琲店'))
      expect(card.className).toContain('facility-card--selected')
    })
  })
})

describe('MemochoSection: カード列数の仕様を3画面で統一しCSSを共通化（ピースP）', () => {
  it('カード一覧は共通の .card-grid を使い、従来のコンテナクエリ指定は削除されている', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([makeItem()]))
    resetMemochoStore()
    renderSection()
    const card = document.getElementById('memocho-card-default/node/1001')
    const list = card.closest('.card-grid')
    expect(list).toBeTruthy()
    expect(list.className).not.toContain('grid-cols-2')
    expect(list.className).not.toContain('@min-[620px]')
  })
})

// 折りたたみ中も条件と並び順を保持する。
describe('MemochoSection: フィルタの開閉と要約', () => {
  it('条件を要約し、種別の変更で選べなくなったジャンルを解除する', () => {
    seedFilterItems()
    renderSection()
    const toggle = screen.getByRole('button', { name: /^絞り込み/ })
    fireEvent.click(toggle)
    fireEvent.click(cuisineHeader())
    clearCuisines()
    fireEvent.click(cuisineCheck('ラーメン（2件）'))
    fireEvent.click(within(wifiGroup()).getByRole('checkbox', { name: '電源' }))
    fireEvent.click(wcCheck())
    fireEvent.click(ratingStar(5))
    expect(screen.getByText('電源・車椅子・★5以上・ジャンル: ラーメン')).toBeTruthy()
    const category = screen.getByRole('button', { name: '種別で絞り込む' })
    fireEvent.click(category)
    const checks = within(screen.getByRole('group', { name: '種別の選択肢' })).getAllByRole('checkbox')
    // 未設定（全選択）なので、最初選択肢以外を外すと最初の選択肢だけが残る
    checks.slice(1).forEach((c) => fireEvent.click(c))
    fireEvent.click(toggle)
    expect(screen.getByText('電源・車椅子・★5以上')).toBeTruthy()
  })

  it('初期状態は閉じており、開閉後も適用条件の要約と絞り込み結果を保持する', () => {
    seedFilterItems()
    renderSection()
    const toggle = screen.getByRole('button', { name: /^絞り込み/ })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('textbox', { name: '名前・メモで絞り込む' })).toBeNull()
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(document.getElementById(toggle.getAttribute('aria-controls')).contains(keywordInput())).toBe(true)
    fireEvent.change(keywordInput(), { target: { value: 'カフェ' } })
    fireEvent.click(within(wifiGroup()).getByRole('checkbox', { name: 'Wi-Fi' }))
    fireEvent.click(ratingStar(3))
    expect(screen.getByText('キーワード「カフェ」・Wi-Fi・★3以上')).toBeTruthy()
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('textbox', { name: '名前・メモで絞り込む' })).toBeNull()
    expect(screen.getByText('キーワード「カフェ」・Wi-Fi・★3以上')).toBeTruthy()
    expect(screen.queryByRole('combobox', { name: '並び順' })).toBeNull()
    fireEvent.click(toggle)
    fireEvent.change(screen.getByRole('combobox', { name: '並び順' }), { target: { value: 'asc' } })
    fireEvent.click(toggle)
    fireEvent.click(toggle)
    expect(screen.getByRole('combobox', { name: '並び順' }).value).toBe('asc')
    expect(keywordInput().value).toBe('カフェ')
    fireEvent.click(screen.getByRole('button', { name: '条件をリセット' }))
    expect(screen.queryByText('キーワード「カフェ」・Wi-Fi・★3以上')).toBeNull()
  })
})

describe('MemochoSection: OSM 登録の通知バナー（#77 第3段階-3）', () => {
  const NOTICES_KEY = 'machi-migration-notices-v1'

  function setNotices(notices) {
    localStorage.setItem(NOTICES_KEY, JSON.stringify(notices))
  }

  it('未表示の記録があるときだけバナーが出る（1件）', () => {
    setNotices([{ name: 'うおまん', key: 'node/14465287286', recordedAt: '2026-12-09T00:00:00.000Z' }])
    renderSection()
    const banner = screen.getByTestId('migration-notice-banner')
    expect(banner).toBeTruthy()
    expect(banner.textContent).toContain(
      '『うおまん』が OpenStreetMap に登録されました。メモは登録された施設に付け替えました。'
    )
  })

  it('記録が複数件ときは「など◯件」の形で出す', () => {
    setNotices([
      { name: 'うおまん', key: 'node/14465287286', recordedAt: '2026-12-09T00:00:00.000Z' },
      { name: 'テスト喫茶店', key: 'way/123', recordedAt: '2026-12-09T00:01:00.000Z' },
    ])
    renderSection()
    expect(screen.getByTestId('migration-notice-banner').textContent).toContain(
      '『うおまん』など2件の施設が OpenStreetMap に登録されました。メモは登録された施設に付け替えました。'
    )
  })

  it('閉じると消えて記録は破棄され、再表示しない', () => {
    setNotices([{ name: 'うおまん', key: 'node/14465287286', recordedAt: '2026-12-09T00:00:00.000Z' }])
    const { view } = renderSection()
    const banner = screen.getByTestId('migration-notice-banner')
    fireEvent.click(within(banner).getByRole('button', { name: '閉じる' }))
    expect(screen.queryByTestId('migration-notice-banner')).toBeNull()
    // 記録は破棄されている
    expect(localStorage.getItem(NOTICES_KEY)).toBeNull()
    // 再描画しても再表示しない
    view.unmount()
    renderSection()
    expect(screen.queryByTestId('migration-notice-banner')).toBeNull()
  })

  it('記録がないときはバナーを出さない', () => {
    renderSection()
    expect(screen.queryByTestId('migration-notice-banner')).toBeNull()
  })
})

// ===== (追加2択・2026-12-18) 右下＋ボタン: 「検索して追加」/「手動で追加」の2択メニュー =====
describe('MemochoSection: 追加方法メニュー（右下＋の2択）', () => {
  beforeEach(() => {
    // ストアは localStorage から遅延ロードされるため、シード前にメモリ上の状態を忘れる
    resetScrapbooksStore()
    resetRegistrationBookStore()
  })
  afterEach(() => {
    cleanup()
    // この describe でシードした冊子・登録先冊子が他テストに漏れないようリセット
    resetScrapbooksStore()
    resetRegistrationBookStore()
  })

  it('選択モードを終了すると施設追加ボタンが再表示される', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([makeItem()]))
    renderSection()
    const select = screen.getByRole('button', { name: '選択' })
    fireEvent.click(select)
    fireEvent.click(screen.getByRole('button', { name: '全て選択' }))
    expect(screen.queryByRole('button', { name: '施設を追加' })).toBeNull()
    fireEvent.click(select)
    fireEvent.click(screen.getByRole('button', { name: '施設を追加' }))
    expect(select.getAttribute('aria-expanded')).toBe('false')
    expect(screen.getByRole('menuitem', { name: '手動で追加' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '閉じる' }))
    fireEvent.click(select)
    expect(screen.getByText('0件選択中')).toBeTruthy()
  })

  it('＋ボタンで「検索して追加」/「手動で追加」のメニューが開き、再押下で閉じる', () => {
    renderSection()
    const btn = screen.getByRole('button', { name: '施設を追加' })
    expect(btn.getAttribute('aria-haspopup')).toBe('menu')
    expect(btn.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByTestId('add-method-menu')).toBeNull()

    fireEvent.click(btn)
    expect(screen.getByTestId('add-method-menu')).toBeTruthy()
    expect(btn.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByRole('menuitem', { name: /検索して追加/ })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: /手動で追加/ })).toBeTruthy()

    fireEvent.click(btn)
    expect(screen.queryByTestId('add-method-menu')).toBeNull()
    expect(btn.getAttribute('aria-expanded')).toBe('false')
  })

  it('外側（背景レイヤー）をタップするとメニューが閉じる', () => {
    renderSection()
    fireEvent.click(screen.getByRole('button', { name: '施設を追加' }))
    expect(screen.getByTestId('add-method-menu')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '閉じる' }))
    expect(screen.queryByTestId('add-method-menu')).toBeNull()
    // ＋ボタンは閉じている
    expect(screen.getByRole('button', { name: '施設を追加' }).getAttribute('aria-expanded')).toBe('false')
  })

  it('「手動で追加」で LocalFacilityAddPanel が開き、初期中心は表示中カードの重心になる', async () => {
    // 2枚のカード（緯度 34.85 / 34.8、経度とも 135.5）→ 重心 [135.5, 34.825]
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([makeItem(), PARK]))
    renderSection()

    fireEvent.click(screen.getByRole('button', { name: '施設を追加' }))
    fireEvent.click(screen.getByRole('menuitem', { name: /手動で追加/ }))

    // 既存のパネルが開き、メニューは閉じる
    expect(screen.getByRole('dialog', { name: '施設を追加' })).toBeTruthy()
    expect(screen.queryByTestId('add-method-menu')).toBeNull()
    // 位置選択マップの初期中心が大阪中心（DEFAULT_CENTER）ではなくカードの重心
    await waitFor(() => expect(getMemoMap()).toBeTruthy())
    expect(getMemoMap()._options.center).toEqual([135.5, 34.825])
  })

  it('座標のない施設しかないとき「手動で追加」は日本全体（[138, 36] zoom 4）で開く', async () => {
    // ユーザー指示 2026-12-18: 大阪固定フォールバックは廃止。現在地は
    // 許可済みの場合のみ試みるが、テスト環境（permissions API 無し）では
    // 日本全体フォールバックになる
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([
      makeItem({ id: 2002, name: '座標なし店', lat: null, lon: null }),
    ]))
    renderSection()

    fireEvent.click(screen.getByRole('button', { name: '施設を追加' }))
    fireEvent.click(screen.getByRole('menuitem', { name: /手動で追加/ }))

    expect(screen.getByRole('dialog', { name: '施設を追加' })).toBeTruthy()
    await waitFor(() => expect(getMemoMap()).toBeTruthy())
    // LocalLocationPicker のフォールバック（日本全体）になる
    expect(getMemoMap()._options.center).toEqual([138, 36])
    expect(getMemoMap()._options.zoom).toBe(4)
  })

  it('「手動で追加」の位置選択マップはメモマップのズームを引き継ぐ', async () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([makeItem()]))
    renderSection()

    // メモマップをズーム 9 まで動かした状態を模す
    await openMemoMap()
    const map = getMemoMap()
    map._options.zoom = 9
    act(() => { map.fire('moveend') })

    fireEvent.click(screen.getByRole('button', { name: '施設を追加' }))
    fireEvent.click(screen.getByRole('menuitem', { name: /手動で追加/ }))

    await waitFor(() => expect(getMemoMap()).toBeTruthy())
    // 追加パネルの位置選択マップがメモマップのズーム 9 を引き継ぐ
    expect(getMemoMap()._options.zoom).toBe(9)
  })

  it('「検索して追加」はシェルへ検索場所（表示中カードの重心）を渡す', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([makeItem(), PARK]))
    const onAddBySearch = vi.fn()
    renderSection({ onAddBySearch })

    fireEvent.click(screen.getByRole('button', { name: '施設を追加' }))
    fireEvent.click(screen.getByRole('menuitem', { name: /検索して追加/ }))

    expect(onAddBySearch).toHaveBeenCalledTimes(1)
    expect(onAddBySearch).toHaveBeenCalledWith({ center: [135.5, 34.825] })
    // メニューは閉じる
    expect(screen.queryByTestId('add-method-menu')).toBeNull()
  })

  it('「検索して追加」はメモマップの現在中心を優先する（地図を動かした場合はその中心）', async () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([makeItem(), PARK]))
    const onAddBySearch = vi.fn()
    renderSection({ onAddBySearch })

    // メモマップを開き、東京駅へ移動した状態を模す（moveend で中心が更新される）
    await openMemoMap()
    const map = getMemoMap()
    map._options.center = [139.767, 35.681]
    act(() => { map.fire('moveend') })

    fireEvent.click(screen.getByRole('button', { name: '施設を追加' }))
    fireEvent.click(screen.getByRole('menuitem', { name: /検索して追加/ }))

    expect(onAddBySearch).toHaveBeenCalledTimes(1)
    expect(onAddBySearch).toHaveBeenCalledWith({ center: [139.767, 35.681] })
  })

  it('「検索して追加」は表示中の冊子を登録先冊子の初期値にする', () => {
    localStorage.setItem(SCRAPBOOKS_STORAGE_KEY, JSON.stringify([{ id: 'sb_cafe', name: 'カフェ' }]))
    localStorage.setItem(MEMOCHO_BOOK_FILTER_KEY, 'sb_cafe')
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([makeItem({ bookId: 'sb_cafe' })]))
    const onAddBySearch = vi.fn()
    renderSection({ onAddBySearch })

    fireEvent.click(screen.getByRole('button', { name: '施設を追加' }))
    fireEvent.click(screen.getByRole('menuitem', { name: /検索して追加/ }))

    expect(localStorage.getItem(REGISTRATION_BOOK_STORAGE_KEY)).toBe('sb_cafe')
    expect(onAddBySearch).toHaveBeenCalledTimes(1)
  })

  it('「検索して追加」は冊子の選択が未設定ならデフォルト冊子を登録先にする', () => {
    localStorage.setItem(SCRAPBOOKS_STORAGE_KEY, JSON.stringify([{ id: 'sb_cafe', name: 'カフェ' }]))
    localStorage.setItem(REGISTRATION_BOOK_STORAGE_KEY, 'sb_cafe')
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([makeItem()]))
    renderSection()

    fireEvent.click(screen.getByRole('button', { name: '施設を追加' }))
    fireEvent.click(screen.getByRole('menuitem', { name: /検索して追加/ }))

    expect(localStorage.getItem(REGISTRATION_BOOK_STORAGE_KEY)).toBe('default')
  })
})

// ----- (bf-way-bundle-books) 登録済みウェイの束ね表示 -----

describe('MemochoSection: バリアフリーウェイの束ね表示', () => {
  // 登録済みウェイのヘルパー（makeItem と同じ形、type=way・highway=footway）
  const makeFootway = ({ id, lat, lon, name = null, tags = {} }) => ({
    type: 'way',
    id,
    name,
    lat,
    lon,
    tags: { highway: 'footway', ...tags },
    memo: '',
    rating: 0,
    addedAt: '2026-01-01T00:00:00.000Z',
  })

  it('近くのウェイ2件が束ね1枚カードになり、構成ウェイを展開/格納できる', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([
      makeFootway({ id: 101, lat: 35.7, lon: 139.7, name: '駅前歩道', tags: { tactile_paving: 'yes' } }),
      makeFootway({ id: 102, lat: 35.7, lon: 139.7005, tags: { tactile_paving: 'yes' } }),
      makeItem(), // 別の場所のノード → 従来どおりの個別カード
    ]))
    renderSection()

    // 総件数は従来どおり3件（束ねは表示時のみ・登録データは変えない）
    expect(screen.getByText('3件')).toBeTruthy()
    // 束ねカード: 名前＋区間数＋点字ブロック＋案内文
    expect(screen.getByRole('heading', { name: '駅前歩道' })).toBeTruthy()
    expect(screen.getByText('2区間')).toBeTruthy()
    expect(screen.getByText('点字ブロック 有')).toBeTruthy()
    expect(screen.getByText('構成ウェイ2件が個別に登録されています（表示時の束ね）。')).toBeTruthy()
    // 展開前: 構成ウェイのカードはまだ出ない
    const toggle = screen.getByRole('button', { name: '構成ウェイを表示（2件）' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByLabelText('駅前歩道のメモ')).toBeNull()
    expect(document.getElementById('memocho-card-default/way/102')).toBeNull()
    // 束ね対象外のノードは従来どおりの個別カード
    expect(screen.getByRole('heading', { name: 'テスト珈琲店' })).toBeTruthy()

    // 展開 → 構成ウェイが個別カードとして出る（メモ編集などの操作つき）
    fireEvent.click(toggle)
    expect(screen.getByRole('button', { name: '構成ウェイを隠す' }).getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByLabelText('駅前歩道のメモ')).toBeTruthy()
    expect(document.getElementById('memocho-card-default/way/101')).toBeTruthy()
    expect(document.getElementById('memocho-card-default/way/102')).toBeTruthy()
    // 束ねカードの DOM id（地図ピンタップ時のスクロール先）
    expect(document.getElementById('memocho-bundle-card-way/101,way/102')).toBeTruthy()

    // 再度タップ → 格納されて非表示に戻る
    fireEvent.click(screen.getByRole('button', { name: '構成ウェイを隠す' }))
    expect(screen.queryByLabelText('駅前歩道のメモ')).toBeNull()
  })

  it('150m を超えて離れているウェイは束ねない（個別カードのまま）', () => {
    // 経度 0.002° ≒ 222m
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([
      makeFootway({ id: 101, lat: 35.7, lon: 139.7, name: '歩道A' }),
      makeFootway({ id: 102, lat: 35.7, lon: 139.702, name: '歩道B' }),
    ]))
    renderSection()
    expect(screen.queryByRole('button', { name: /構成ウェイを表示/ })).toBeNull()
    expect(screen.getByRole('heading', { name: '歩道A' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: '歩道B' })).toBeTruthy()
  })

  it('束ねキー（tactile_paving）が違うウェイは束ねない', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([
      makeFootway({ id: 101, lat: 35.7, lon: 139.7, name: '歩道A', tags: { tactile_paving: 'yes' } }),
      makeFootway({ id: 102, lat: 35.7, lon: 139.7001, name: '歩道B', tags: { tactile_paving: 'no' } }),
    ]))
    renderSection()
    expect(screen.queryByRole('button', { name: /構成ウェイを表示/ })).toBeNull()
    expect(screen.getByRole('heading', { name: '歩道A' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: '歩道B' })).toBeTruthy()
  })

  it('構成ウェイのピンをタップすると束ねカードへスクロールする', async () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([
      makeFootway({ id: 101, lat: 35.7, lon: 139.7, name: '歩道A', tags: { tactile_paving: 'yes' } }),
      makeFootway({ id: 102, lat: 35.7, lon: 139.7005, name: '歩道B', tags: { tactile_paving: 'yes' } }),
    ]))
    renderSection()
    await openMemoMap()
    const map = getMemoMap()
    await waitFor(() => expect(map._lastGeoJSON.data.features).toHaveLength(2))

    // jsdom には Element.prototype.scrollIntoView が無いのでスタブする
    const scrollSpy = vi.fn()
    Element.prototype.scrollIntoView = scrollSpy
    // way/102（束ねの2件目）のピンをタップ
    const feature = map._lastGeoJSON.data.features.find((f) => f.properties.key === 'default/way/102')
    act(() => {
      map.fire('click', 'poi-icon', {
        features: [{ ...feature, layer: { id: 'poi-icon' } }],
        lngLat: { lat: feature.geometry.coordinates[1], lng: feature.geometry.coordinates[0] }
      })
    })

    // スクロール先は束ねカード（展開前の個別カード DOM は存在しない）
    const scrolledIds = scrollSpy.mock.contexts.map((ctx) => ctx.id)
    expect(scrolledIds).toContain('memocho-bundle-card-way/101,way/102')
    expect(scrolledIds).not.toContain('memocho-card-default/way/102')
    delete Element.prototype.scrollIntoView
  })

  it('フィルタで絞り込まれると残りのウェイで束ねが再計算される', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([
      makeFootway({ id: 101, lat: 35.7, lon: 139.7, name: '駅前歩道', tags: { tactile_paving: 'yes' } }),
      makeFootway({ id: 102, lat: 35.7, lon: 139.7005, name: '川沿い歩道', tags: { tactile_paving: 'yes' } }),
    ]))
    renderSection()
    // 初期は束ね1枚カード
    expect(screen.getByRole('button', { name: '構成ウェイを表示（2件）' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /^絞り込み/ }))
    fireEvent.change(keywordInput(), { target: { value: '駅前' } })

    // 「駅前歩道」だけが残る → 1区間の束ねは作らない → 従来どおりの個別カード
    expect(screen.queryByRole('button', { name: /構成ウェイを表示/ })).toBeNull()
    expect(screen.getByRole('heading', { name: '駅前歩道' })).toBeTruthy()
    expect(screen.getByText('全2件中、1件を表示')).toBeTruthy()
  })
})
