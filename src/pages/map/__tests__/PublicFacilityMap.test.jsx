// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import PublicFacilityMap, { bookletMapUrl } from '../PublicFacilityMap'
import { fetchPublicBooks, fetchPublicBookMemos } from '../../../utils/scrapbookApi'

vi.mock('../../../utils/scrapbookApi', () => ({
  // achievementApi（実績ストア経由）が SCRAPBOOK_API_BASE_URL を読むため含める
  SCRAPBOOK_API_BASE_URL: 'https://example.invalid/api',
  fetchPublicBooks: vi.fn(),
  fetchPublicBookMemos: vi.fn(),
  fetchPublicOwnerMemos: vi.fn(),
  postBookRating: vi.fn(),
}))

vi.mock('../../../components/mobile/MobileResultsMap', () => ({
  default: ({ results, onMarkerClick, showNavigation, polygons, onPolygonClick }) => (
    <div data-testid="results-map" data-navigation={showNavigation}>
      {results.map((item) => (
      <button key={item.id} onClick={() => onMarkerClick(item)}>{item.name}</button>
      ))}
      {/* 冊子モードの凸包ポリゴン（本物の MobileResultsMap は fill/line/circle
          レイヤで描くが、テストではタップ可能なボタンとして露出させる） */}
      {polygons?.features.map((feature, i) => (
        <button
          key={`${feature.properties.key}-${i}`}
          type="button"
          data-polygon-key={feature.properties.key}
          data-polygon-color={feature.properties.color}
          onClick={() => onPolygonClick?.(feature.properties)}
        />
      ))}
    </div>
  ),
}))

afterEach(() => {
  cleanup()
  window.history.replaceState(null, '', '/')
  vi.clearAllMocks()
})

it('公開マップでは標準の地図コントロールを有効にする', async () => {
  fetchPublicBooks.mockResolvedValue([])
  render(<PublicFacilityMap />)
  expect((await screen.findByTestId('results-map')).getAttribute('data-navigation')).toBe('true')
})

it('userid 付きの公開マップでは施設単位のピンを従来どおり表示し、掲載冊子へリンクする', async () => {
  // 引数あり（userid）は従来どおりの施設モード。引数なしは冊子モードになった
  // （別のテスト「引数なしの公開マップでは…」参照）
  window.history.replaceState(null, '', '/map/?userid=作者A')
  fetchPublicBooks.mockResolvedValue([
    { book_key: 'one', owner_display_name: '作者A', name: '喫茶店' },
    { book_key: 'two', owner_display_name: '作者B', name: 'お気に入り' },
  ])
  fetchPublicBookMemos.mockResolvedValue([
    { osmid: 'node/1', name: 'テストカフェ', latitude: 34.7, longitude: 135.5 },
  ])
  render(<PublicFacilityMap />)

  fireEvent.click(screen.getByRole('button', { name: 'メニュー' }))
  expect(screen.getByRole('menuitem', { name: /使い方マニュアル/ }).getAttribute('href')).toBe('/manual/')
  fireEvent.click(screen.getByRole('button', { name: 'メニュー' }))
  fireEvent.click(await screen.findByRole('button', { name: 'テストカフェ' }))
  const info = screen.getByRole('region', { name: '施設情報' })
  expect(within(info).getAllByRole('link', { name: /作者[AB]/ }).map((link) => link.getAttribute('href')).sort()).toEqual([
    '/map/?userid=%E4%BD%9C%E8%80%85A&book_key=one',
    '/map/?userid=%E4%BD%9C%E8%80%85B&book_key=two',
  ])

  fireEvent.click(screen.getByRole('button', { name: '検索' }))
  fireEvent.change(screen.getByRole('textbox', { name: '施設名・キーワード' }), {
    target: { value: '該当なし' },
  })
  // 反映方式は即時（design-p4）: 送信ボタンは無く、入力でそのまま絞り込まれる
  expect(screen.queryByRole('button', { name: '施設を検索' })).toBeNull()
  expect(screen.queryByRole('region', { name: '施設情報' })).toBeNull()
  expect(screen.getByText('該当する施設がありません')).toBeTruthy()
})

it('引数なしの公開マップでは施設ではなく冊子をピンとカードで表示する', async () => {
  window.history.replaceState(null, '', '/map/')
  fetchPublicBooks.mockResolvedValue([
    { book_key: 'one', owner_display_name: '作者A', name: '喫茶店', memo_count: 1, updated_at: '2026-12-01T00:00:00Z' },
    { book_key: 'two', owner_display_name: '作者B', name: 'お気に入り', memo_count: 1, rating_avg: 4, rating_count: 2 },
  ])
  fetchPublicBookMemos.mockImplementation(async (userid, bookKey) =>
    bookKey === 'one'
      ? [{ osmid: 'node/1', name: 'テストカフェ', latitude: 34.7, longitude: 135.5 }]
      : [{ osmid: 'node/2', name: '図書館', latitude: 35.1, longitude: 136.9 }])
  // jsdom には Element.prototype.scrollIntoView が無いのでスタブする
  const scrollSpy = vi.fn()
  Element.prototype.scrollIntoView = scrollSpy
  render(<PublicFacilityMap />)

  // 地図のピンは冊子単位（代表座標あり）。施設名のピンは出ない
  const map = await screen.findByTestId('results-map')
  expect(within(map).getByRole('button', { name: '喫茶店' })).toBeTruthy()
  expect(within(map).getByRole('button', { name: 'お気に入り' })).toBeTruthy()
  expect(within(map).queryByRole('button', { name: 'テストカフェ' })).toBeNull()
  expect(within(map).queryByRole('button', { name: '図書館' })).toBeNull()

  // 一覧は冊子カード（/scrapbooks/ 探索一覧と同じ ExploreBookCard）。
  // 従来どおりの「該当施設 N件」ではなく冊子の件数表示になる
  const list = screen.getByRole('region', { name: '公開スクラップブック一覧' })
  expect(within(list).getByRole('button', { name: /喫茶店/ })).toBeTruthy()
  expect(within(list).getByText('作者A')).toBeTruthy()
  // 両冊子とも 1 件なので件数バッジは2つある
  expect(within(list).getAllByText('1件')).toHaveLength(2)
  expect(within(list).getByText('未評価')).toBeTruthy()
  expect(within(list).getByText('☆4（2件）')).toBeTruthy()
  expect(screen.getByRole('status').textContent).toContain('公開中の全2冊子')
  expect(screen.getByRole('status').textContent).toContain('合計2件')

  expect(list.classList.contains('pm-window')).toBe(true)
  fireEvent.click(within(list).getByRole('button', { name: '公開スクラップブックを折りたたむ' }))
  expect(list.getAttribute('data-collapsed')).toBe('true')

  // ピンタップで一覧が開き、該当カードへスクロールする
  fireEvent.click(within(map).getByRole('button', { name: '喫茶店' }))
  expect(list.getAttribute('data-collapsed')).toBe('false')
  const selectedCard = list.querySelector('[data-booklet-key="one"]')
  expect(selectedCard?.className).toContain('ring-2')
  expect(scrollSpy).toHaveBeenCalled()

  // 検索パネルには冊子の絞り込み（キーワード・並び順・評価済みのみ）が出る。
  // キーワードは送信ボタンなしで入力の即反映（design-p4: 即時に統一）
  fireEvent.click(screen.getByRole('button', { name: '検索' }))
  expect(screen.getByRole('combobox', { name: '並び順' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: '冊子を検索' })).toBeNull()
  fireEvent.change(screen.getByRole('textbox', { name: '冊子名・キーワード' }), {
    target: { value: '喫茶' },
  })
  expect(within(list).getByRole('button', { name: /喫茶店/ })).toBeTruthy()
  expect(within(list).queryByRole('button', { name: /お気に入り/ })).toBeNull()
})

it('件数表示はヘッダー直下に固定され、検索パネルの開閉で場所が動かない', async () => {
  window.history.replaceState(null, '', '/map/?userid=作者A')
  fetchPublicBooks.mockResolvedValue([
    { book_key: 'one', owner_display_name: '作者A', name: '喫茶店' },
  ])
  fetchPublicBookMemos.mockResolvedValue([
    { osmid: 'node/1', name: 'テストカフェ', latitude: 34.7, longitude: 135.5 },
  ])
  render(<PublicFacilityMap />)
  await screen.findByTestId('results-map')

  // 件数行（role=status の span を包む div）は検索パネルより前の位置に固定
  const countRow = screen.getByRole('status').closest('div')
  const panel = document.getElementById('public-map-search')
  const isBefore = (a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
  expect(countRow.textContent).toContain('該当施設 1件')
  expect(isBefore(countRow, panel)).toBe(true)
  expect(panel.hasAttribute('hidden')).toBe(true)

  // 検索パネルを開いても閉じても、件数行の位置（パネルより前）と内容は不変
  fireEvent.click(screen.getByRole('button', { name: '検索' }))
  expect(panel.hasAttribute('hidden')).toBe(false)
  expect(isBefore(countRow, panel)).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: '検索' }))
  expect(panel.hasAttribute('hidden')).toBe(true)
  expect(isBefore(countRow, panel)).toBe(true)
  expect(countRow.textContent).toContain('該当施設 1件')
})

it('冊子ポリゴンの遷移先 URL はその冊子だけの公開マップ（施設単位表示）になる', () => {
  expect(bookletMapUrl({ userid: '作者A', key: 'one' })).toBe('/map/?userid=%E4%BD%9C%E8%80%85A&book_key=one')
  expect(bookletMapUrl({ userid: null, key: 'one' })).toBeNull()
  expect(bookletMapUrl({ userid: '作者A', key: '' })).toBeNull()
  expect(bookletMapUrl(null)).toBeNull()
})

it('冊子モード: 各冊子の全施設座標の凸包ポリゴンをテーマ色で描く', async () => {
  window.history.replaceState(null, '', '/map/')
  fetchPublicBooks.mockResolvedValue([
    { book_key: 'one', owner_display_name: '作者A', name: 'カフェ巡り', theme: 'sakura' },
    { book_key: 'two', owner_display_name: '作者B', name: '寺院巡り' }, // テーマ未指定 → natural
  ])
  // 2件は線（LineString）、3件は多角形（Polygon）の凸包になる（bookletPolygons.js）
  fetchPublicBookMemos.mockImplementation(async (userid, bookKey) =>
    bookKey === 'one'
      ? [
        { osmid: 'node/1', name: 'カフェい', latitude: 34.7, longitude: 135.5 },
        { osmid: 'node/2', name: 'カフェろ', latitude: 34.72, longitude: 135.53 },
      ]
      : [
        { osmid: 'node/3', name: '寺さん', latitude: 34.69, longitude: 135.49 },
        { osmid: 'node/4', name: '寺にもん', latitude: 34.71, longitude: 135.51 },
        { osmid: 'node/5', name: '寺やさん', latitude: 34.7, longitude: 135.54 },
      ])
  render(<PublicFacilityMap />)

  const map = await screen.findByTestId('results-map')
  // 冊子ごとに1つずつポリゴンが出て、色は冊子カードのテーマアクセント色と同じ
  const polygons = [...map.querySelectorAll('[data-polygon-key]')]
  expect(polygons).toHaveLength(2)
  expect(map.querySelector('[data-polygon-key="one"]').dataset.polygonColor).toBe('#be5372') // sakura
  expect(map.querySelector('[data-polygon-key="two"]').dataset.polygonColor).toBe('#a76821') // natural
})

it('冊子ポリゴンをタップすると、その冊子だけの公開マップ（施設単位表示）へ遷移する', async () => {
  window.history.replaceState(null, '', '/map/')
  fetchPublicBooks.mockResolvedValue([
    { book_key: 'one', owner_display_name: '作者A', name: 'カフェ巡り' },
  ])
  fetchPublicBookMemos.mockResolvedValue([
    { osmid: 'node/1', name: 'カフェい', latitude: 34.7, longitude: 135.5 },
    { osmid: 'node/2', name: 'カフェろ', latitude: 34.72, longitude: 135.53 },
  ])
  render(<PublicFacilityMap />)
  const map = await screen.findByTestId('results-map')

  const original = window.location
  const descriptor = Object.getOwnPropertyDescriptor(window, 'location')
  try {
    Object.defineProperty(window, 'location', { configurable: true, value: { href: '' } })
    fireEvent.click(map.querySelector('[data-polygon-key="one"]'))
    expect(window.location.href).toBe('/map/?userid=%E4%BD%9C%E8%80%85A&book_key=one')
  } finally {
    if (descriptor) Object.defineProperty(window, 'location', descriptor)
    else Object.defineProperty(window, 'location', { configurable: true, value: original })
  }
})

// ----- (bf-way-bundle-books) 施設モードでの登録済みウェイの束ね表示 -----

it('施設モード: 近くの登録済みウェイは1本のピンに束ねられ、束ねカードを表示する', async () => {
  window.history.replaceState(null, '', '/map/?userid=作者A')
  fetchPublicBooks.mockResolvedValue([
    { book_key: 'one', owner_display_name: '作者A', name: '歩道メモ' },
  ])
  fetchPublicBookMemos.mockResolvedValue([
    { osmid: 'way/101', name: '駅前歩道', latitude: 35.7, longitude: 139.7,
      tags: { highway: 'footway', tactile_paving: 'yes' }, book_name: '歩道メモ' },
    { osmid: 'way/102', name: null, latitude: 35.7, longitude: 139.7005,
      tags: { highway: 'footway', tactile_paving: 'yes' }, book_name: '歩道メモ' },
  ])
  render(<PublicFacilityMap />)

  const map = await screen.findByTestId('results-map')
  // 束ねられた1本のピンだけが出る（代表座標・束ね名。個別ウェイのピンは出ない）
  expect(within(map).getAllByRole('button')).toHaveLength(1)
  expect(within(map).getByRole('button', { name: '駅前歩道' })).toBeTruthy()

  // 件数表示は従来どおり（登録件数の数。束ねは表示時のみ）
  expect(screen.getByRole('status').textContent).toContain('該当施設 2件')

  // ピンタップ → 情報パネルは束ねカード
  fireEvent.click(within(map).getByRole('button', { name: '駅前歩道' }))
  const info = screen.getByRole('region', { name: '施設情報' })
  expect(within(info).getByRole('heading', { name: '駅前歩道' })).toBeTruthy()
  expect(within(info).getByText('2区間')).toBeTruthy()
  expect(within(info).getByText('歩道')).toBeTruthy()
  expect(within(info).getByText('点字ブロック 有')).toBeTruthy()
  expect(within(info).getByText('登録済みウェイ2件を表示時に束ねたカードです。登録は個別ウェイのままです。')).toBeTruthy()
  expect(within(info).getByText('構成ウェイ（2件）')).toBeTruthy()

  // 構成ウェイ一覧は OSM のウェイページへ（名前のないウェイは osmid 表記）
  const hrefs = [...info.querySelectorAll('a')].map((a) => a.getAttribute('href'))
  expect(hrefs).toContain('https://www.openstreetmap.org/way/101')
  expect(hrefs).toContain('https://www.openstreetmap.org/way/102')
  expect(within(info).getByRole('link', { name: 'way/102' })).toBeTruthy()

  // 掲載冊子フッターは全構成ウェイの冊子の和集合（重複除去で1件）
  expect(within(info).getByText('掲載されている冊子')).toBeTruthy()
  const bookLinks = [...info.querySelectorAll('a')].filter((a) => (a.getAttribute('href') || '').startsWith('/map/'))
  expect(bookLinks).toHaveLength(1)
  expect(bookLinks[0].textContent).toBe('歩道メモ（作者A）')

  // 閉じるとパネルが消える
  fireEvent.click(within(info).getByRole('button', { name: '施設情報を閉じる' }))
  expect(screen.queryByRole('region', { name: '施設情報' })).toBeNull()
})

it('施設モード: 束ね名のないウェイの束ねは「N区間の種別」名で表示する', async () => {
  window.history.replaceState(null, '', '/map/?userid=作者A')
  fetchPublicBooks.mockResolvedValue([
    { book_key: 'one', owner_display_name: '作者A', name: '歩道メモ' },
  ])
  fetchPublicBookMemos.mockResolvedValue([
    { osmid: 'way/101', name: null, latitude: 35.7, longitude: 139.7,
      tags: { highway: 'pedestrian' }, book_name: '歩道メモ' },
    { osmid: 'way/102', name: null, latitude: 35.7, longitude: 139.7005,
      tags: { highway: 'pedestrian' }, book_name: '歩道メモ' },
  ])
  render(<PublicFacilityMap />)

  const map = await screen.findByTestId('results-map')
  expect(within(map).getByRole('button', { name: '2区間の歩行者専用道路' })).toBeTruthy()
  fireEvent.click(within(map).getByRole('button', { name: '2区間の歩行者専用道路' }))
  const info = screen.getByRole('region', { name: '施設情報' })
  expect(within(info).getByRole('heading', { name: '2区間の歩行者専用道路' })).toBeTruthy()
  // 名前がないので種別バッジは出ない（束ねカードの種別バッジのみ）
  expect(within(info).getAllByText('歩行者専用道路')).toHaveLength(1)
})

it('施設モード: 150m を超えて離れているウェイは束ねない（個別ピン・個別カード）', async () => {
  window.history.replaceState(null, '', '/map/?userid=作者A')
  fetchPublicBooks.mockResolvedValue([
    { book_key: 'one', owner_display_name: '作者A', name: '歩道メモ' },
  ])
  fetchPublicBookMemos.mockResolvedValue([
    { osmid: 'way/101', name: '歩道A', latitude: 35.7, longitude: 139.7,
      tags: { highway: 'footway' }, book_name: '歩道メモ' },
    // 経度 0.002° ≒ 222m
    { osmid: 'way/102', name: '歩道B', latitude: 35.7, longitude: 139.702,
      tags: { highway: 'footway' }, book_name: '歩道メモ' },
  ])
  render(<PublicFacilityMap />)

  const map = await screen.findByTestId('results-map')
  expect(within(map).getAllByRole('button')).toHaveLength(2)
  fireEvent.click(within(map).getByRole('button', { name: '歩道A' }))
  const info = screen.getByRole('region', { name: '施設情報' })
  // 従来どおりの施設カード（束ねカードではない）
  expect(within(info).queryByText(/表示時に束ねたカード/)).toBeNull()
})

it('本体から開いた公開マップには、元の画面へ戻る操作がある', () => {
  const referrer = vi.spyOn(document, 'referrer', 'get').mockReturnValue(`${window.location.origin}/?view=list`)
  const back = vi.spyOn(window.history, 'back').mockImplementation(() => {})
  window.history.pushState({}, '', '/map/')
  fetchPublicBooks.mockResolvedValue([])
  fetchPublicBookMemos.mockResolvedValue([])
  try {
    render(<PublicFacilityMap />)
    const link = screen.getByRole('link', { name: '← アプリに戻る' })
    expect(link.getAttribute('href')).toContain('?view=list')
    fireEvent.click(link)
    expect(back).toHaveBeenCalledOnce()
  } finally {
    back.mockRestore()
    referrer.mockRestore()
  }
})

it('公開マップを直接開いた場合も本体への戻り先を表示する', () => {
  const referrer = vi.spyOn(document, 'referrer', 'get').mockReturnValue('https://example.org/')
  fetchPublicBooks.mockResolvedValue([])
  fetchPublicBookMemos.mockResolvedValue([])
  try {
    render(<PublicFacilityMap />)
    expect(screen.getByRole('link', { name: '← アプリに戻る' }).getAttribute('href')).toBe('/')
  } finally { referrer.mockRestore() }
})
