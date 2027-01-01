// @vitest-environment jsdom
/**
 * (#44) MobileListTab:
 * - 種別ドロップダウンの操作は表示フィルタ（resultFilters.catFilter）にdispatchされる
 * - 「条件をリセット」で検索フォームのカテゴリ・目的も一緒に解除される
 * - 公式サイトがあればカード右下に🌐＋「公式」チップが表示される（official-site-chip）
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, within, cleanup, waitFor, act } from '@testing-library/react'
import { AppContext } from '../../../context/AppContext'
import { appReducer, createInitialState } from '../../../state/appReducer'
import MobileListTab from '../MobileListTab'
import MemochoSection from '../MemochoSection'
import { facilityIconUrl, getFacilityIcon } from '../../../utils/facilityIcon'
import { resetMemochoStore } from '../../../hooks/useMemocho'
import { resetScrapbooksStore } from '../../../hooks/useScrapbooks'
import { resetRegistrationBookStore, REGISTRATION_BOOK_STORAGE_KEY } from '../../../hooks/useRegistrationBook'
import { MEMOCHO_STORAGE_KEY, loadMemocho } from '../../../utils/memocho'
import * as memocho from '../../../utils/memocho'
import { SCRAPBOOKS_STORAGE_KEY } from '../../../utils/scrapbooks'
import { resetUnsyncedState } from '../../../utils/unsyncedFlag'

// 実際のOverpass正規化と同様に tags.name → 顶层name にコピーする
// MapLibre GLはWebGLが必要でjsdomでは初期化できないためモジュール全体をモックする。
// (修正) 一覧タブに MobileResultsMap を埋め込んだため必須。
const mockGuild = vi.hoisted(() => ({ submit: vi.fn(async () => null) }))
vi.mock('../../../utils/guildIntake', () => ({ submitLocalFacility: mockGuild.submit }))
const mockState = vi.hoisted(() => ({ api: null }))
vi.mock('maplibre-gl', async () => {
  const mod = await import('../../../test/maplibreMock')
  mockState.api = mod.createMapLibreMock()
  return mockState.api
})

const cafeWithWeb = { type: 'node', id: 1, name: 'カフェA', tags: { amenity: 'cafe', website: 'https://cafe.example.jp', name: 'カフェA' } }
const park = { type: 'node', id: 2, name: '中央公園', tags: { leisure: 'park', name: '中央公園' } }

function Harness({ preActions = [], log = [], children }) {
  const [state, rawDispatch] = React.useReducer(
    appReducer,
    preActions,
    (acts) => acts.reduce((s, a) => appReducer(s, a), createInitialState())
  )
  const dispatch = (a) => {
    log.push(a)
    rawDispatch(a)
  }
  return (
    <AppContext.Provider value={{ state, dispatch }}>
      {children || (state.screen === 'memo' ? <MemochoSection /> : <MobileListTab />)}
    </AppContext.Provider>
  )
}

function registerResult(cardId = 'facility-card-node/1') {
  fireEvent.click(within(document.getElementById(cardId)).getByRole('checkbox'))
  fireEvent.click(screen.getByRole('button', { name: '1件を登録' }))
}

beforeEach(() => {
  vi.clearAllMocks()
  // (unsynced-indicator) 未同期フラグの持ち越しを防ぐ（同期ボタン名の検証に影響するため）
  resetUnsyncedState()
  if (mockState.api) mockState.api.resetState()
})
afterEach(() => cleanup())

// (折りたたみフィルタバー) フィルタコントロールは初期状態で折りたたまれているため、
// 操作前に「絞り込み ▸」見出しボタンでパネルを開く
function openFilters() {
  fireEvent.click(screen.getByRole('button', { name: '条件（絞り込み）' }))
}

describe('MobileListTab: 種別選択=表示フィルタ (#44)', () => {
  it('ドロップダウンで種別ラベルを選ぶとSET_RESULT_FILTERSにdispatchされ対象外が隠れる', () => {
    const log = []
    render(<Harness preActions={[{ type: 'SET_SEARCH_SOURCE', payload: 'map' }, { type: 'SET_RESULTS', payload: [cafeWithWeb, park] }, { type: 'SET_STATUS', payload: 'success' }]} log={log} />)
    openFilters()

    expect(screen.getByText('中央公園')).toBeTruthy()
    const select = screen.getByRole('button', { name: '種別で絞り込む' })
    fireEvent.click(select)
    // 未設定（全選択）なので、対象外の公園を外すとカフェだけが残る
    fireEvent.click(screen.getByRole('checkbox', { name: '公園（1件）' }))

    expect(log.some(a => a.type === 'SET_RESULT_FILTERS' && a.payload.catFilter?.join(',') === '喫茶店')).toBe(true)
    expect(log.some(a => a.type === 'SET_SIMPLE_SEARCH')).toBe(false)
    expect(screen.queryByText('中央公園')).toBeNull()
    expect(screen.getByRole('button', { name: '種別で絞り込む' }).textContent).toContain('喫茶店')
  })

  it('自治体モードでも同じくSET_RESULT_FILTERS（検索フォームは変わらない）', () => {
    const log = []
    render(<Harness
      preActions={[
        { type: 'SET_SEARCH_SOURCE', payload: 'municipality' },
        { type: 'SET_RESULTS', payload: [cafeWithWeb, park] },
        { type: 'SET_STATUS', payload: 'success' }
      ]}
      log={log}
    />)
    openFilters()
    const select = screen.getByRole('button', { name: '種別で絞り込む' })
    fireEvent.click(select)
    // 未設定（全選択）なので、対象外のカフェを外すと公園だけが残る
    fireEvent.click(screen.getByRole('checkbox', { name: '喫茶店（1件）' }))

    expect(log.some(a => a.type === 'SET_RESULT_FILTERS' && a.payload.catFilter?.join(',') === '公園')).toBe(true)
    expect(log.some(a => a.type === 'SET_SIMPLE_SEARCH')).toBe(false)
    expect(log.some(a => a.type === 'SET_MUNICIPALITY_SEARCH')).toBe(false)
    expect(screen.getByRole('button', { name: '種別で絞り込む' }).textContent).toContain('公園')
  })

  it('検索目的や並び順だけでは印を出さず、Wi-Fiの選択と解除で印を切り替える', () => {
    render(<Harness preActions={[
      { type: 'SET_RESULTS', payload: [cafeWithWeb, park] },
      { type: 'SET_STATUS', payload: 'success' },
      { type: 'SET_RESULT_FILTERS', payload: { purposeFilter: '食べる', sortDir: 'asc' } },
    ]} />)
    const tab = screen.getByRole('button', { name: '条件（絞り込み）' })
    const indicator = () => tab.querySelector('span[aria-hidden="true"]')
    expect(indicator()).toBeNull()
    fireEvent.click(tab)
    const wifi = screen.getByRole('checkbox', { name: 'Wi-Fi' })
    fireEvent.click(wifi)
    expect(tab.textContent).toBe('条件')
    expect(indicator()).toBeTruthy()
    fireEvent.click(within(document.getElementById(tab.getAttribute('aria-controls'))).getByRole('button', { name: '条件をリセット' }))
    expect(wifi.checked).toBe(false)
    expect(indicator()).toBeNull()
  })

  it('「条件をリセット」で検索フォームのカテゴリ・目的も解除される', async () => {
    const log = []
    render(<Harness
      preActions={[
        { type: 'SET_SEARCH_SOURCE', payload: 'map' },
        { type: 'SET_RESULTS', payload: [cafeWithWeb, park] },
        { type: 'SET_STATUS', payload: 'success' },
        { type: 'SET_SIMPLE_SEARCH', payload: { category: 'cafe' } },
        { type: 'SET_RESULT_FILTERS', payload: { nameFilter: '存在しない名' } }
      ]}
      log={log}
    />)

    // 条件に一致する施設なし → リセットボタン表示
    expect(screen.getByText(/現在の絞り込み条件に一致する施設はありません/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '条件をリセット' }))

    expect(log.some(a => a.type === 'SET_SIMPLE_SEARCH' && a.payload.category === '' && a.payload.purpose === '')).toBe(true)
    expect(log.some(a => a.type === 'SET_RESULT_FILTERS' && a.payload.nameFilter === '' && a.payload.catFilter === null && a.payload.purposeFilter === '')).toBe(true)

    // 両方（cafe+park）が再び表示される
    await waitFor(() => {
      expect(screen.getByText('カフェA')).toBeTruthy()
      expect(screen.getByText('中央公園')).toBeTruthy()
    })
  })
})

describe('MobileListTab: カード距離表示の基準点（自治体の代表点）', () => {
  it('bbox.center（代表点）があるときは距離表示も代表点基準になる', () => {
    // bbox中心は (34.71, 135.51)、代表点(center)は (34.719, 135.519)（別点）
    const result = { type: 'node', id: 1, name: 'カフェA', lat: 34.719, lon: 135.519, tags: { amenity: 'cafe', name: 'カフェA' } }
    render(<Harness preActions={[
      { type: 'SET_SEARCH_SOURCE', payload: 'municipality' },
      { type: 'SET_RESULTS', payload: [result] },
      { type: 'SET_BBOX', payload: { south: 34.7, west: 135.5, north: 34.72, east: 135.52, center: { lat: 34.719, lon: 135.519 } } },
      { type: 'SET_STATUS', payload: 'success' }
    ]} />)
    expect(screen.getByText('カフェA')).toBeTruthy()
    // 代表点に位置する結果は「0.0 km」（bbox中心基準なら約1.3km）
    expect(screen.getByText('0.0 km')).toBeTruthy()
  })

  it('bbox.centerが無いときは従来どおりbbox中心基準', () => {
    const result = { type: 'node', id: 1, name: 'カフェA', lat: 34.71, lon: 135.51, tags: { amenity: 'cafe', name: 'カフェA' } }
    render(<Harness preActions={[
      { type: 'SET_SEARCH_SOURCE', payload: 'municipality' },
      { type: 'SET_RESULTS', payload: [result] },
      { type: 'SET_BBOX', payload: { south: 34.7, west: 135.5, north: 34.72, east: 135.52 } },
      { type: 'SET_STATUS', payload: 'success' }
    ]} />)
    expect(screen.getByText('カフェA')).toBeTruthy()
    // bbox中心に位置する結果は「0.0 km」
    expect(screen.getByText('0.0 km')).toBeTruthy()
  })
})

describe('MobileListTab: 公式サイト', () => {
  it('websiteタグがある施設カードの表面に公式サイトのリンクが出る', () => {
    const log = []
    render(<Harness preActions={[{ type: 'SET_RESULTS', payload: [cafeWithWeb, park] }, { type: 'SET_STATUS', payload: 'success' }]} log={log} />)
    const links = screen.getAllByRole('link', { name: /公式サイト/ })
    expect(links).toHaveLength(1)
    expect(links[0].closest('p')).toBeTruthy()
  })
})

describe('MobileListTab: 属性の充足率表示 (B1)', () => {
  it('場所と目的の見出しと件数を表示し、通常表示にも登録冊子の欄を出す', () => {
    render(<Harness preActions={[
      { type: 'SET_RESULTS', payload: [cafeWithWeb, park], resultContext: { place: '上新庄', subject: '食べる' } },
      { type: 'SET_STATUS', payload: 'success' },
    ]} />)
    const title = screen.getByRole('heading', { name: '上新庄の「食べる」検索結果' })
    const count = screen.getByRole('button', { name: '全2件' })
    expect(title.parentElement.contains(count)).toBe(true)
    expect(screen.getByRole('button', { name: /^登録冊子：/ })).toBeTruthy()
  })

  it('登録状況は初期状態では閉じ、件数行で開閉できる', () => {
    const cafePhone = { type: 'node', id: 3, name: 'カフェB', tags: { amenity: 'cafe', phone: '06-1111-0000', 'addr:street': '天神3-4-5', name: 'カフェB' } }
    render(<Harness preActions={[
      { type: 'SET_RESULTS', payload: [cafeWithWeb, cafePhone, park] },
      { type: 'SET_STATUS', payload: 'success' }
    ]} />)
    const toggle = screen.getByRole('button', { name: '全3件' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByLabelText('主要属性の充足率')).toBeNull()
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText(/電話あり 1\/3件/)).toBeTruthy()
    expect(screen.getByText(/営業時間あり 0\/3件/)).toBeTruthy()
    expect(screen.getByText(/Webサイトあり 1\/3件/)).toBeTruthy()
    expect(screen.getByText(/住所あり 1\/3件/)).toBeTruthy()
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByLabelText('主要属性の充足率')).toBeNull()
  })

  it('カテゴリ絞り込み後に充足率が再計算される', () => {
    const cafePhone = { type: 'node', id: 3, name: 'カフェB', tags: { amenity: 'cafe', phone: '06-1111-0000', name: 'カフェB' } }
    render(<Harness preActions={[
      { type: 'SET_RESULTS', payload: [cafeWithWeb, cafePhone, park] },
      { type: 'SET_STATUS', payload: 'success' }
    ]} />)

    openFilters()
    const select = screen.getByRole('button', { name: '種別で絞り込む' })
    fireEvent.click(select)
    // 未設定（全選択）なので、対象外の公園を外すとカフェ2件だけが残る
    fireEvent.click(screen.getByRole('checkbox', { name: '公園（1件）' }))

    fireEvent.click(screen.getByRole('button', { name: '全3件中、2件を表示' }))

    // park が絞られて 2 件ベースに再計算される
    expect(screen.getByText(/電話あり 1\/2件/)).toBeTruthy()
    expect(screen.getByText(/Webサイトあり 1\/2件/)).toBeTruthy()
  })

  it('結果なし（0件）ときは充足率表示が出ない', () => {
    render(<Harness preActions={[
      { type: 'SET_RESULTS', payload: [] },
      { type: 'SET_STATUS', payload: 'success' }
    ]} />)
    expect(screen.queryByText(/電話あり/)).toBeNull()
  })
})

describe('MobileListTab: 種別選択肢は取得データに基づいて絞り込まれる (#44)', () => {
  it('結果に出現した施設タイプラベルのみを件数付きで表示する', () => {
    render(<Harness preActions={[
      { type: 'SET_RESULTS', payload: [cafeWithWeb, park] },
      { type: 'SET_STATUS', payload: 'success' }
    ]} />)
    openFilters()
    const select = screen.getByRole('button', { name: '種別で絞り込む' })
    fireEvent.click(select)
    const optTexts = screen.getAllByRole('checkbox').map((o) => o.parentElement.textContent)
    expect(select.textContent).toContain('種別: すべて')
    expect(optTexts).toContain('喫茶店（1件）')
    expect(optTexts).toContain('公園（1件）')
    expect(optTexts.some((t) => t.startsWith('レストラン'))).toBe(false)
  })

  it('結果なしときはカテゴリセレクト自体が表示されない（フィルタバー非表示）', () => {
    render(<Harness />)
    expect(screen.queryByRole('button', { name: '種別で絞り込む' })).toBeNull()
  })
})

// ===== (#62) バリアフリー検索結果 =====
const bfFootway = {
  type: 'way',
  id: 100,
  name: '中央通り歩道',
  lat: 34.003333,
  lon: 135.01,
  tags: { highway: 'footway', tactile_paving: 'yes', name: '中央通り歩道' },
  osmId: 'way/100',
  bf: { kind: 'way', tactile: 'yes', lengthM: 152, kerb: null, hasSound: false, hasVibration: false, geometry: [[135.0, 34.0], [135.01, 34.01], [135.02, 34.0]] }
}
const bfKerb = {
  type: 'node',
  id: 200,
  name: null,
  lat: 34.1,
  lon: 135.1,
  tags: { barrier: 'kerb' },
  osmId: 'node/200',
  bf: { kind: 'node', tactile: null, lengthM: null, kerb: null, hasSound: false, hasVibration: false, geometry: [135.1, 34.1] }
}
const bfUnnamedFootway = {
  type: 'way',
  id: 101,
  name: null,
  lat: 34.003,
  lon: 135.01,
  tags: { highway: 'footway', tactile_paving: 'yes' },
  osmId: 'way/101',
  bf: { kind: 'way', tactile: 'yes', lengthM: 80, kerb: null, hasSound: false, hasVibration: false, geometry: [[135.0, 34.0], [135.01, 34.0]] }
}

// 新規テスト用のフィクチャ生成ヘルパ
function bfWayFixture(id, tags, tactile) {
  return {
    type: 'way',
    id,
    name: null,
    lat: 34.2,
    lon: 135.2,
    tags,
    osmId: `way/${id}`,
    bf: {
      kind: 'way',
      tactile: tactile ?? null,
      lengthM: 60,
      kerb: null,
      hasSound: false,
      hasVibration: false,
      // (bf-way-bundle) id ごとの異なる geometry を与える。全フィクチャが同じ
      // 端点を共享すると端点一致＋束ねキー一致で意図せず1カードに束ねられてしまう
      geometry: [[135.2 + id * 0.001, 34.2], [135.21 + id * 0.001, 34.2]]
    }
  }
}
function bfKerbNodeFixture(id, kerb) {
  return {
    type: 'node',
    id,
    name: null,
    lat: 34.3,
    lon: 135.3,
    tags: { barrier: 'kerb', ...(kerb ? { kerb } : {}) },
    osmId: `node/${id}`,
    bf: {
      kind: 'node',
      tactile: null,
      lengthM: null,
      kerb: kerb ?? null,
      hasSound: false,
      hasVibration: false,
      geometry: [135.3, 34.3]
    }
  }
}
const bfSoundNode = {
  type: 'node',
  id: 305,
  name: null,
  lat: 34.4,
  lon: 135.4,
  tags: { 'traffic_signals:sound': 'yes' },
  osmId: 'node/305',
  bf: {
    kind: 'node',
    tactile: null,
    lengthM: null,
    kerb: null,
    hasSound: true,
    hasVibration: false,
    geometry: [135.4, 34.4]
  }
}

// 指定のosmIdのカード要素を取得（凡例等の同じ文字列マッチを除外するため）
function cardOf(osmId) {
  return document.getElementById(`barrier-free-card-${osmId}`)
}

const BF_MOBILE_RESULTS = [bfFootway, bfKerb]

function bfMobileActions(results = BF_MOBILE_RESULTS) {
  return [
    { type: 'SET_RESULTS', payload: results },
    { type: 'SET_RESULT_KIND', payload: 'barrier_free' },
    { type: 'SET_STATUS', payload: 'success' }
  ]
}

describe('MobileListTab: バリアフリー検索結果 (#62)', () => {
  it('共通の操作列からバリアフリー要素を一括選択できる', () => {
    render(<Harness preActions={bfMobileActions()} />)
    expect(screen.getByRole('heading', { name: '「バリアフリー」検索結果' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '施設を追加' })).toBeTruthy()
    expect(screen.getByRole('button', { name: /^登録冊子：/ })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '全て選択' }))
    expect(screen.getByText('2件選択中')).toBeTruthy()
    expect(screen.getByRole('button', { name: /^\d+件を登録$/ }).disabled).toBe(false)
  })

  it('専用カードに名称・点字ブロック・長さを表示する', () => {
    render(<Harness preActions={bfMobileActions()} />)

    expect(screen.getByText('全2件')).toBeTruthy()
    expect(screen.getByText('中央通り歩道')).toBeTruthy()
    expect(screen.getByText('点字ブロック 有')).toBeTruthy()
    expect(screen.getByText('152 m')).toBeTruthy()
    // 名称が無い縁石はタイトルが「名称無し」、バッジが「縁石」（カード内で1件）
    const kerbCard = cardOf('node/200')
    expect(within(kerbCard).getAllByText('縁石')).toHaveLength(1)
    expect(within(kerbCard).queryByText('縁石（未記録）')).toBeNull()
    expect(cardOf('way/100')).toBeTruthy()
    // (card-compact / design-fix-info-closed) バリアフリー一覧のカードは MobileFacilityCard そのもの。
    // 施設情報は初期閉じなので、開くと住所・OSM ID 行が出る。リンクは OSM のみで、
    // iD で編集リンクは出ない
    fireEvent.click(within(cardOf('way/100')).getByRole('button', { name: '施設情報' }))
    expect(document.querySelector('[id="barrier-free-card-way/100"] a[href*="openstreetmap.org"]')).toBeTruthy()
    expect(screen.queryByRole('link', { name: /iDで編集/ })).toBeNull()
  })

  it('施設向けのコントロール（カテゴリ選択・Webサイトチェック）は表示しない', () => {
    render(<Harness preActions={bfMobileActions()} />)
    expect(screen.queryByRole('button', { name: '種別で絞り込む' })).toBeNull()
    expect(screen.queryByText('Webサイトがあるものだけ')).toBeNull()
    expect(screen.queryByRole('combobox', { name: '属性の欠落で絞る' })).toBeNull()
  })

  it('タイプフィルタで node のみを選択すると way 卡片が消える', () => {
    render(<Harness preActions={bfMobileActions()} />)
    openFilters()
    expect(screen.getByText('中央通り歩道')).toBeTruthy()

    fireEvent.change(screen.getByRole('combobox', { name: '要素種別で絞り込む' }), { target: { value: 'node' } })

    expect(screen.queryByText('中央通り歩道')).toBeNull()
    expect(within(cardOf('node/200')).getAllByText('縁石')).toHaveLength(1)
  })

  it('名称が無い歩道はタイトルが種別ラベル「歩道」のみで、点字ブロック状態はバッジで出る', () => {
    render(<Harness preActions={bfMobileActions([bfUnnamedFootway])} />)

    // タイトル: 種別ラベルのみ（点字ブロックの状態は含まない）
    expect(screen.getByText('歩道')).toBeTruthy()
    expect(screen.queryByText(/歩道（点字ブロック/)).toBeNull()
    // 点字ブロックの状態はバッジとして表示
    expect(screen.getByText('点字ブロック 有')).toBeTruthy()
    // 長さチップは従来どおり
    expect(screen.getByText('80 m')).toBeTruthy()
  })

  it('#70: 歩道以外の way（トイレ等）には点字ブロックバッジ・延長を表示しない', () => {
    const bfToiletWay = {
      type: 'way',
      id: 102,
      name: null,
      lat: 34.003333,
      lon: 135.01,
      tags: { amenity: 'toilets', tactile_paving: 'yes' },
      osmId: 'way/102',
      bf: { kind: 'way', tactile: 'yes', lengthM: 120, kerb: null, hasSound: false, hasVibration: false, geometry: [[135.0, 34.0], [135.01, 34.01]] }
    }
    render(<Harness preActions={bfMobileActions([bfToiletWay])} />)

    const card = cardOf('way/102')
    expect(card).toBeTruthy()
    // 名称が無いトイレはタイトルが「トイレ」（MobileFacilityCard 側の種別解決）
    expect(within(card).getByText('トイレ')).toBeTruthy()
    // 点字ブロックバッジは出ない
    expect(within(card).queryByText('点字ブロック 有')).toBeNull()
    expect(within(card).queryByText(/点字ブロック/)).toBeNull()
    // 延長チップは出ない
    expect(within(card).queryByText('120 m')).toBeNull()
  })

  it('#70: 歩行者用通路（path）の way は点字ブロックバッジ・延長を表示する', () => {
    const bfPath = {
      type: 'way',
      id: 103,
      name: null,
      lat: 34.003333,
      lon: 135.01,
      tags: { highway: 'path', tactile_paving: 'yes' },
      osmId: 'way/103',
      bf: { kind: 'way', tactile: 'yes', lengthM: 200, kerb: null, hasSound: false, hasVibration: false, geometry: [[135.0, 34.0], [135.01, 34.01]] }
    }
    render(<Harness preActions={bfMobileActions([bfPath])} />)

    const card = cardOf('way/103')
    expect(card).toBeTruthy()
    // path のタイトルは iD プリセット由来で「小道（自動車通行不可）」（種別はバッジにのみ）
    expect(within(card).getByText('小道（自動車通行不可）')).toBeTruthy()
    expect(within(card).getByText('点字ブロック 有')).toBeTruthy()
    expect(within(card).getByText('200 m')).toBeTruthy()
  })

  it('案内信号バッジは名称が無名でも表示される', () => {
    render(<Harness preActions={bfMobileActions([bfSoundNode])} />)

    // タイトルは「名称無し」（名称・種別は MobileFacilityCard 側の解決）
    expect(screen.getByText('（名称無し）')).toBeTruthy()
    // 名称が無い場合でもバッジが出る
    expect(screen.getByText('音声案内')).toBeTruthy()
  })

  it('縁石ノードでkerbタグの値があれば日本語ラベルが続く', () => {
    render(<Harness preActions={bfMobileActions([
      bfKerbNodeFixture(310, 'low'),
      bfKerbNodeFixture(311, 'flat'),
    ])} />)
    expect(screen.getByText('縁石 低縁石')).toBeTruthy()
    // KERB_VALUE_LABELS に無い値はそのまま表示
    expect(screen.getByText('縁石 フラット')).toBeTruthy()
  })

  it('縁石の高さがあれば優先し、なければ lowered を日本語で表示する', () => {
    const measured = bfKerbNodeFixture(312, 'lowered')
    measured.tags['kerb:height'] = '0.045'
    render(<Harness preActions={bfMobileActions([
      measured,
      bfKerbNodeFixture(313, 'lowered'),
    ])} />)

    expect(screen.getByText('縁石 4.5 cm')).toBeTruthy()
    expect(screen.getByText('縁石 低め（3 cm以下）')).toBeTruthy()
  })

  it('追加チップ（横断歩道・幅・路面）はタグがある場合だけ出る', () => {
    const withTags = bfWayFixture(320, {
      highway: 'footway',
      footway: 'crossing',
      wheelchair: 'limited',
      width: '3',
      surface: 'asphalt',
      tactile_paving: 'yes'
    }, 'yes')
    const plain = bfWayFixture(321, { highway: 'footway', tactile_paving: 'yes' }, 'yes')

    render(<Harness preActions={bfMobileActions([withTags, plain])} />)

    // タグがあるカードにチップが出る
    expect(within(cardOf('way/320')).getByText('横断歩道')).toBeTruthy()
    expect(within(cardOf('way/321')).queryByText('横断歩道')).toBeNull()
    expect(screen.getByText('幅 3 m')).toBeTruthy()
    expect(screen.getByText('路面 asphalt')).toBeTruthy()
    // (2026-12-19) 車椅子のチップは廃止（右下の設備チップに統一）
    expect(screen.queryByText('車椅子 制限あり')).toBeNull()
  })

  it('車椅子の表示は右下の設備チップだけ（カード内の「車椅子 …」チップは廃止）', () => {
    // (2026-12-19) design-fix-barrierfree-unify: 車椅子は通常カードと同じ
    // 右下チップ（FacilityCornerIcons・cardCornerIcons.js）だけに統一する。
    // yes/designated→「対応」、limited→「一部」、no・未登録→出さない。
    const cornerWc = (osmId) =>
      cardOf(osmId)?.querySelector('[data-testid="facility-badges"] [role="img"][aria-label^="車椅子"]')

    render(<Harness preActions={bfMobileActions([
      bfWayFixture(330, { highway: 'footway', wheelchair: 'yes' }, null),
      bfWayFixture(331, { highway: 'footway', wheelchair: 'no' }, null),
      bfWayFixture(332, { highway: 'footway', wheelchair: 'limited' }, null),
      bfWayFixture(333, { highway: 'footway', wheelchair: 'designated' }, null),
      bfWayFixture(334, { highway: 'footway' }, null),
    ])} />)

    expect(cornerWc('way/330')?.getAttribute('aria-label')).toBe('車椅子対応')
    expect(cornerWc('way/332')?.getAttribute('aria-label')).toBe('車椅子一部対応（条件付き）')
    expect(cornerWc('way/333')?.getAttribute('aria-label')).toBe('車椅子対応') // designated は yes 扱い
    expect(cornerWc('way/331')).toBeNull() // no は出さない（design-p3）
    expect(cornerWc('way/334')).toBeNull() // 未登録は出さない

    // 旧カード内チップ（車椅子 可/不可/制限あり/生値）はどこにも出ない
    for (const t of ['車椅子 可', '車椅子 不可', '車椅子 制限あり', '車椅子 designated']) {
      expect(screen.queryByText(t)).toBeNull()
    }
  })

  it('幅が数値らしくない場合は値をそのまま表示する', () => {
    render(<Harness preActions={bfMobileActions([
      bfWayFixture(340, { highway: 'footway', width: 'narrow' }, null),
      bfWayFixture(341, { highway: 'footway', width: '2.5' }, null),
    ])} />)
    expect(screen.getByText('幅 narrow')).toBeTruthy()
    expect(screen.getByText('幅 2.5 m')).toBeTruthy()
  })

  it('リセットで表示フィルタが解除される（フォームのカテゴリは残る）', () => {
    const log = []
    render(<Harness preActions={bfMobileActions()} log={log} />)
    openFilters()
    fireEvent.change(screen.getByRole('combobox', { name: '要素種別で絞り込む' }), { target: { value: 'node' } })
    fireEvent.click(screen.getByRole('button', { name: '条件をリセット' }))
    expect(screen.getByText('中央通り歩道')).toBeTruthy()
    // SET_SIMPLE_SEARCH / SET_MUNICIPALITY_SEARCH へのdispatchは無い（検索条件は不変）
    expect(log.some((a) => a.type === 'SET_SIMPLE_SEARCH')).toBe(false)
    expect(log.some((a) => a.type === 'SET_MUNICIPALITY_SEARCH')).toBe(false)
    expect(log.some((a) => a.type === 'SET_RESULT_FILTERS' && a.payload.typeFilter === 'all')).toBe(true)
  })

  it('0件時はバリアフリー向けのメッセージを表示する', () => {
    render(<Harness preActions={bfMobileActions([])} />)
    expect(screen.getByText(/バリアフリー関連の登録がありません/)).toBeTruthy()
  })

  it('アイコンは MobileFacilityCard 側の解決で表示する（fallback を含めて常に表示）', () => {
    const cases = [
      { id: 330, tags: { highway: 'elevator' } },
      { id: 331, tags: { amenity: 'toilets' } },
      { id: 332, tags: { highway: 'steps' } },
      { id: 333, tags: { highway: 'footway', tactile_paving: 'yes' } },
      { id: 334, tags: { 'ramp:wheelchair': 'yes' } },
    ]
    render(<Harness preActions={bfMobileActions(cases.map((c) => bfWayFixture(c.id, c.tags, null)))} />)

    for (const c of cases) {
      const card = cardOf(`way/${c.id}`)
      const img = card.querySelector('img')
      // MobileFacilityCard は fallback を含めてアイコンを常に表示する（src は getFacilityIcon で決まる）
      expect(img).toBeTruthy()
      expect(img.getAttribute('src')).toContain('icons/')
      expect(img.getAttribute('src')).toContain(getFacilityIcon(c.tags))
    }
    // 既知: エレベーターは対応表にあり、歩道は fallback（いずれもアイコン表示）
    expect(cardOf('way/330').querySelector('img')).toBeTruthy()
    expect(cardOf('way/333').querySelector('img')).toBeTruthy()
  })

  // ===== (#70) バリアフリーの視点: 3グループ + 車椅子表示の統一 + フィルタ =====

  it('対応施設 / 設備 / 移動時の参考・注意箇所の3グループで見出しごとに表示する', () => {
    const results = [
      bfWayFixture(1, { amenity: 'toilets', wheelchair: 'yes' }, null), // 対応施設
      bfWayFixture(10, { highway: 'elevator' }, null),                 // 設備
      bfWayFixture(20, { highway: 'footway' }, null),                  // 参考・注意
    ]
    render(<Harness preActions={bfMobileActions(results)} />)
    expect(screen.getByText('施設')).toBeTruthy()
    expect(screen.getByText('設備')).toBeTruthy()
    expect(screen.getByText('移動時の参考・注意箇所')).toBeTruthy()
  })

  it('施設カードの車椅子表示は右下チップのみ（旧4状態バッジは廃止）', () => {
    // (2026-12-19) design-fix-barrierfree-unify: 「対応（登録情報）」等の
    // 4状態バッジと「車椅子 可」チップは削除し、右下チップに統一した。
    const results = [
      bfWayFixture(1, { amenity: 'toilets', wheelchair: 'yes' }, null),
      bfWayFixture(2, { amenity: 'toilets', wheelchair: 'limited' }, null),
      bfWayFixture(3, { amenity: 'toilets', wheelchair: 'no' }, null),
      bfWayFixture(4, { amenity: 'toilets' }, null),
    ]
    render(<Harness preActions={bfMobileActions(results)} />)
    // 旧4状態バッジの文字はどこにも出ない
    for (const t of ['対応（登録情報）', '非対応（登録情報）', '条件付き', '不明']) {
      expect(screen.queryByText(t)).toBeNull()
    }
    // 右下チップ: yes→対応、limited→一部、no・未登録→出さない
    const cornerWc = (osmId) =>
      cardOf(osmId)?.querySelector('[data-testid="facility-badges"] [role="img"][aria-label^="車椅子"]')
    expect(cornerWc('way/1')?.getAttribute('aria-label')).toBe('車椅子対応')
    expect(cornerWc('way/2')?.getAttribute('aria-label')).toBe('車椅子一部対応（条件付き）')
    expect(cornerWc('way/3')).toBeNull()
    expect(cornerWc('way/4')).toBeNull()
  })

  it('設備・参考のカードも同じ右下チップ経路（通常カードと統一）', () => {
    const results = [
      bfWayFixture(10, { highway: 'elevator', wheelchair: 'yes' }, null), // 設備
      bfWayFixture(20, { highway: 'footway' }, null),  // 参考
    ]
    render(<Harness preActions={bfMobileActions(results)} />)
    // 旧4状態バッジの文字はグループを問わず出ない
    for (const id of ['way/10', 'way/20']) {
      for (const t of ['対応（登録情報）', '条件付き', '非対応（登録情報）', '不明']) {
        expect(within(cardOf(id)).queryByText(t)).toBeNull()
      }
    }
    // 設備カードは wheelchair=yes なので右下チップが出る（共通経路）
    expect(cardOf('way/10').querySelector('[data-testid="facility-badges"] [role="img"][aria-label="車椅子対応"]')).toBeTruthy()
    // (facility-info-button-smaller) 参考カードには設備チップはないが、
    // compact では「施設情報」開閉ボタンがチップ列に常時並ぶため列自体はある
    expect(cardOf('way/20').querySelector('[data-testid="facility-badges"] [role="img"]')).toBeNull()
    expect(within(cardOf('way/20')).getByRole('button', { name: '施設情報' })).toBeTruthy()
  })

  it('車椅子の状況フィルタ（セレクト）で対応施設だけ絞り、設備・参考は残す', () => {
    const results = [
      bfWayFixture(1, { amenity: 'toilets', wheelchair: 'yes' }, null),
      bfWayFixture(2, { amenity: 'toilets', wheelchair: 'no' }, null),
      bfWayFixture(10, { highway: 'elevator' }, null),
      bfWayFixture(20, { highway: 'footway' }, null),
    ]
    render(<Harness preActions={bfMobileActions(results)} />)
    openFilters()

    const select = screen.getByRole('combobox', { name: '車椅子の状況' })
    expect(select.value).toBe('all')
    fireEvent.change(select, { target: { value: 'no' } })

    // wheelchair=no の施設だけが残る（yes は消える）
    expect(cardOf('way/2')).toBeTruthy()
    expect(cardOf('way/1')).toBeNull()
    // 設備・参考は残る
    expect(cardOf('way/10')).toBeTruthy()
    expect(cardOf('way/20')).toBeTruthy()
    expect(screen.getByText(/4件中、3件を表示/)).toBeTruthy()
  })

  it('#70 Y4: バリアフリーカードにも「詳細」ボタンは出ない（詳細シート廃止）', () => {
    render(<Harness preActions={bfMobileActions()} />)

    expect(screen.queryByRole('button', { name: /の詳細を表示/ })).toBeNull()
  })

  it('#70 Y4: カード本体のタップは従来通り地図選択（選択状態のハイライトリング）', () => {
    render(<Harness preActions={bfMobileActions()} />)

    const card = cardOf('way/100')
    fireEvent.click(card)

    // 選択状態（ハイライトリング）
    expect(card.className).toContain('facility-card--selected')
  })

  it('#70 Y4: POI 一覧のカードには「詳細」ボタンが出ない', () => {
    render(<Harness preActions={[
      { type: 'SET_RESULTS', payload: [cafeWithWeb, park] },
      { type: 'SET_STATUS', payload: 'success' }
    ]} />)

    expect(screen.queryByRole('button', { name: /の詳細を表示/ })).toBeNull()
  })
})

// ===== (修正) モバイル結果マップ =====
// 検索成功後に自動で一覧タブへ切り替わるため、一覧タブでも結果の位置を
// マップで確認できることを検証する。
const poiWithCoords = [
  { type: 'node', id: 30, name: 'カフェA', lat: 34.7, lon: 135.5, tags: { amenity: 'cafe', name: 'カフェA' } },
  { type: 'node', id: 31, name: '中央公園', lat: 34.71, lon: 135.51, tags: { leisure: 'park', name: '中央公園' } }
]

describe('MobileListTab: 結果マップ（折りたたみ式・修正）', () => {
  it('POI検索結果: 初期は折りたたみ（地図非表示）で、「地図を表示」を押すと結果範囲にフィットして表示される', async () => {
    render(<Harness preActions={[
      { type: 'SET_RESULTS', payload: poiWithCoords },
      { type: 'SET_STATUS', payload: 'success' }
    ]} />)

    // 初期状態は折りたたみ: 地図は描画されず、「地図を表示」ボタンが出る
    expect(screen.queryByRole('application', { name: '検索結果マップ' })).toBeNull()
    expect(mockState.api._state.maps).toHaveLength(0)
    const toggle = screen.getByRole('button', { name: 'マップ' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')

    // 展開: 地図が表示され、結果座標が設定され、結果範囲にfitBoundsされる
    fireEvent.click(toggle)
    await waitFor(async () => {
      const map = mockState.api._state.maps.at(-1)
      expect(map._lastGeoJSON?.data?.features?.length).toBe(2)
    })
    const map = mockState.api._state.maps.at(-1)
    expect(map._lastGeoJSON.data.features[0].geometry.coordinates).toEqual([135.5, 34.7])
    // カメラは結果の範囲（extent）にfitBoundsされる
    const fit = map._calls.find((c) => c.name === 'fitBounds')
    expect(fit.args[0]).toEqual([[135.5, 34.7], [135.51, 34.71]])
  })

  it('「地図を閉じる」（✕）で折りたたみに戻ると地図が非表示になり、マップが破棄される', async () => {
    render(<Harness preActions={[
      { type: 'SET_RESULTS', payload: poiWithCoords },
      { type: 'SET_STATUS', payload: 'success' }
    ]} />)

    fireEvent.click(screen.getByRole('button', { name: 'マップ' }))
    await waitFor(() => expect(mockState.api._state.maps).toHaveLength(1))
    const map = mockState.api._state.maps[0]

    fireEvent.click(screen.getByRole('button', { name: '地図を閉じる' }))
    expect(screen.queryByRole('application', { name: '検索結果マップ' })).toBeNull()
    expect(map._removed).toBe(true)
    expect(screen.getByRole('button', { name: 'マップ' }).getAttribute('aria-expanded')).toBe('false')
  })

  it('結果がない場合は結果マップ（・折りたたみボタン）が表示されない', () => {
    render(<Harness />)
    expect(screen.queryByRole('application', { name: '検索結果マップ' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'マップ' })).toBeNull()
    expect(mockState.api._state.maps).toHaveLength(0)
  })

  it('検索結果マップに距離計算の基準点（中心）マーカーを表示する', async () => {
    render(<Harness preActions={[
      { type: 'SET_RESULTS', payload: poiWithCoords },
      { type: 'SET_STATUS', payload: 'success' },
      // bbox の中心: lat (34.7+34.72)/2=34.71, lon (135.5+135.52)/2=135.51
      { type: 'SET_BBOX', payload: { south: 34.7, west: 135.5, north: 34.72, east: 135.52 } }
    ]} />)

    // 展開して地図を表示する
    fireEvent.click(screen.getByRole('button', { name: 'マップ' }))
    await waitFor(() => {
      const map = mockState.api._state.maps.at(-1)
      expect(map._sources.get('search-center')).toBeTruthy()
    })
    const map = mockState.api._state.maps.at(-1)
    const centerSource = map._sources.get('search-center')
    // 距離計算の基準点（bbox の中心）にマーカーの feature が入る
    await waitFor(() => expect(centerSource._data.features).toHaveLength(1))
    expect(centerSource._data.features[0].geometry.coordinates).toEqual([135.51, 34.71])
  })


  it('検索結果はスクロールが止まったときだけ近くのカード上端に揃える', () => {
    const { container } = render(<Harness preActions={[
      { type: 'SET_RESULTS', payload: poiWithCoords },
      { type: 'SET_STATUS', payload: 'success' },
    ]} />)
    const list = container.querySelector('.search-results-facility-list')
    list.style.scrollPaddingTop = '12px'
    vi.spyOn(list, 'getBoundingClientRect').mockReturnValue({ top: 100 })
    const cards = [...list.querySelectorAll('.card-grid > *')]
    vi.spyOn(cards[0], 'getBoundingClientRect').mockReturnValue({ top: 132 })
    cards.slice(1).forEach((card) => {
      vi.spyOn(card, 'getBoundingClientRect').mockReturnValue({ top: 300 })
    })

    list.scrollTop = 200
    fireEvent(list, new Event('scrollend'))
    expect(list.scrollTop).toBe(200)
    fireEvent.touchMove(list)
    fireEvent.scroll(list)
    expect(list.scrollTop).toBe(200)
    fireEvent(list, new Event('scrollend'))
    expect(list.scrollTop).toBe(220)

    fireEvent(list, new Event('scrollend'))
    expect(list.scrollTop).toBe(220)
  })

  it('結果マップの最大化・閉じるボタン（アイコン）が動く', async () => {
    const { container } = render(<Harness preActions={[
      { type: 'SET_RESULTS', payload: poiWithCoords },
      { type: 'SET_STATUS', payload: 'success' },
    ]} />)
    // 折りたたみ中はボタンは無い
    expect(screen.queryByRole('button', { name: '地図を最大化' })).toBeNull()
    expect(screen.queryByRole('button', { name: '地図を閉じる' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'マップ' }))
    expect(screen.getByRole('application', { name: '検索結果マップ' })).toBeTruthy()
    const mapHeader = document.querySelector('.results-map-panel')
    expect(within(mapHeader).getByRole('button', { name: '地図を最大化' })).toBeTruthy()
    expect(within(mapHeader).getByRole('button', { name: '地図を閉じる' })).toBeTruthy()
    const panel = () => document.querySelector('.results-map-panel')
    expect(panel().className).not.toContain('fixed')
    expect(container.contains(panel())).toBe(true)

    // 最大化: パネルが fixed になり body 直下へ移る（祖先の包含に閉じ込められない）。ボタンは「戻す」に変わる
    fireEvent.click(screen.getByRole('button', { name: '地図を最大化' }))
    expect(panel().className).toContain('fixed')
    expect(document.body.contains(panel())).toBe(true)
    expect(container.contains(panel())).toBe(false)
    expect(screen.getByRole('button', { name: '地図を元の大きさに戻す' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '地図を元の大きさに戻す' }))
    expect(panel().className).not.toContain('fixed')

    // 閉じる: 地図が閉じてボタンも消える
    fireEvent.click(screen.getByRole('button', { name: '地図を閉じる' }))
    expect(screen.queryByRole('application', { name: '検索結果マップ' })).toBeNull()
    expect(screen.queryByRole('button', { name: '地図を閉じる' })).toBeNull()
    expect(screen.getByRole('button', { name: 'マップ' })).toBeTruthy()
  })

  it('POI: 最大化中のピンタップで最大化が解除され、カードが選択・スクロールされる', async () => {
    const { container } = render(
      <Harness preActions={[
        { type: 'SET_RESULTS', payload: poiWithCoords },
        { type: 'SET_STATUS', payload: 'success' }
      ]} />
    )

    fireEvent.click(screen.getByRole('button', { name: 'マップ' }))
    await waitFor(() => {
      const map = mockState.api._state.maps.at(-1)
      expect(map._lastGeoJSON?.data?.features?.length).toBe(2)
    })

    // 最大化 → ポータル表示（fixed）になる
    fireEvent.click(screen.getByRole('button', { name: '地図を最大化' }))
    const panel = () => document.querySelector('.results-map-panel')
    expect(panel().className).toContain('fixed')
    // 最大化で地図が張り替えられるため、新しい地図の描画を待つ
    await waitFor(() => expect(mockState.api._state.maps.at(-1)._lastGeoJSON?.data?.features?.length).toBe(2))

    const map = mockState.api._state.maps.at(-1)
    const feature = map._lastGeoJSON.data.features.find((f) => f.properties.key === 'node/30')
    const card = document.getElementById('facility-card-node/30')
    const list = card.closest('.overflow-y-auto')
    vi.spyOn(list, 'getBoundingClientRect').mockReturnValue({ top: 100 })
    for (const row of list.querySelectorAll('.card-grid > *')) {
      vi.spyOn(row, 'getBoundingClientRect').mockReturnValue({ top: row === card ? 120 : 300 })
    }
    fireEvent.wheel(list, { deltaY: 40 })
    card.scrollIntoView = vi.fn()
    act(() => {
      map.fire('click', 'poi-icon', {
        features: [feature],
        lngLat: { lat: feature.geometry.coordinates[1], lng: feature.geometry.coordinates[0] }
      })
    })

    // 最大化が解除され（fixed が外れて usual 配置に戻る）
    expect(panel().className).not.toContain('fixed')
    expect(document.body.contains(panel())).toBe(true)
    expect(container.contains(panel())).toBe(true)
    // カードが選択され、スクロールも呼ばれる
    expect(card.className).toContain('facility-card--selected')
    expect(card.scrollIntoView).toHaveBeenCalledWith(expect.objectContaining({ block: 'start', behavior: 'smooth' }))
    list.scrollTop = 200
    fireEvent(list, new Event('scrollend'))
    expect(list.scrollTop).toBe(200)
  })

  it('一覧のWi-Fi・電源・車椅子・料理ジャンルの絞り込みを地図のピンにも反映する', async () => {
    const [cafe, park] = poiWithCoords
    render(<Harness preActions={[
      { type: 'SET_RESULTS', payload: [
        { ...cafe, tags: { ...cafe.tags, internet_access: 'wlan', wheelchair: 'yes', cuisine: 'coffee' } },
        { ...park, tags: { ...park.tags, power_supply: 'yes', cuisine: 'japanese' } },
      ] },
      { type: 'SET_STATUS', payload: 'success' },
    ]} />)
    const mapTab = () => screen.getByRole('button', { name: 'マップ' })
    const filterTab = screen.getByRole('button', { name: '条件（絞り込み）' })
    fireEvent.click(mapTab())
    await waitFor(() => expect(mockState.api._state.maps.at(-1)._lastGeoJSON?.data.features).toHaveLength(2))
    fireEvent.click(filterTab)
    expect(screen.queryByRole('application', { name: '検索結果マップ' })).toBeNull()

    fireEvent.click(screen.getByRole('checkbox', { name: 'Wi-Fi' }))
    fireEvent.click(screen.getByRole('checkbox', { name: '車椅子' }))
    fireEvent.click(cuisineHeader())
    fireEvent.click(within(cuisinePanel()).getByRole('button', { name: '全て解除（0件表示）' }))
    fireEvent.click(cuisineCheck('coffee（1件）'))
    fireEvent.click(mapTab())
    await waitFor(() => {
      const features = mockState.api._state.maps.at(-1)._lastGeoJSON?.data.features
      expect(features?.map((feature) => feature.properties.key)).toEqual(['node/30'])
    })

    fireEvent.click(filterTab)
    fireEvent.click(screen.getByRole('checkbox', { name: '電源' }))
    fireEvent.click(mapTab())
    await waitFor(() => expect(mockState.api._state.maps.at(-1)._lastGeoJSON?.data.features).toHaveLength(0))
  })

  it('施設カードを選ぶと地図を開き、選んだピンにズームする', async () => {
    const [cafe, park] = poiWithCoords
    render(
      <Harness preActions={[
        { type: 'SET_RESULTS', payload: [cafe, { ...park, tags: { ...park.tags, website: 'https://park.example' } }] },
        { type: 'SET_STATUS', payload: 'success' }
      ]} />
    )

    expect(screen.queryByRole('application', { name: '検索結果マップ' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'カフェAを地図で選択' }))
    expect(screen.getByRole('button', { name: '地図を閉じる' })).toBeTruthy()
    const map = mockState.api._state.maps.at(-1)
    await waitFor(() => expect(map._lastGeoJSON?.data.features).toHaveLength(2))

    const backgroundFilter = (instance) => instance._layers.find((layer) => layer.id === 'poi-selected-background').filter
    const selectedKeyFilter = (key) => ['==', ['get', 'key'], key]
    const focusCalls = (instance) => instance._calls
      .filter((call) => call.name === 'easeTo')
      .map((call) => call.args[0])
    expect(backgroundFilter(map)).toEqual(selectedKeyFilter('node/30'))
    expect(focusCalls(map)).toEqual([{ center: [135.5, 34.7], zoom: 17 }])

    const parkCard = document.getElementById('facility-card-node/31')
    fireEvent.click(within(parkCard).getByRole('link', { name: /公式サイト/ }))
    expect(backgroundFilter(map)).toEqual(selectedKeyFilter('node/30'))
    expect(focusCalls(map)).toHaveLength(1)

    fireEvent.click(within(parkCard).getByRole('heading'))
    expect(backgroundFilter(map)).toEqual(selectedKeyFilter('node/31'))
    expect(focusCalls(map).at(-1)).toEqual({ center: [135.51, 34.71], zoom: 17 })
    map.getZoom = () => 19
    fireEvent.click(parkCard)
    expect(backgroundFilter(map)).toEqual(selectedKeyFilter(''))
    expect(parkCard.className).not.toContain('facility-card--selected')
    fireEvent.click(parkCard)
    expect(focusCalls(map).at(-1)).toEqual({ center: [135.51, 34.71], zoom: 19 })
    expect(map._calls.filter((call) => call.name === 'fitBounds')).toHaveLength(1)

    fireEvent.click(screen.getByRole('button', { name: '地図を閉じる' }))
    expect(screen.queryByRole('application', { name: '検索結果マップ' })).toBeNull()
    fireEvent.click(parkCard)
    expect(screen.queryByRole('application', { name: '検索結果マップ' })).toBeNull()
    fireEvent.click(parkCard)
    expect(screen.getByRole('application', { name: '検索結果マップ' })).toBeTruthy()
    const reopened = mockState.api._state.maps.at(-1)
    await waitFor(() => expect(reopened._lastGeoJSON?.data.features).toHaveLength(2))
    expect(backgroundFilter(reopened)).toEqual(selectedKeyFilter('node/31'))
    expect(focusCalls(reopened)).toEqual([{ center: [135.51, 34.71], zoom: 17 }])
  })

  it('POI: 結果マップのピンタップで一覧を対応する施設カードへスクロールして選択状態にする（詳細シートは開かない）', async () => {
    render(
      <Harness preActions={[
        { type: 'SET_RESULTS', payload: poiWithCoords },
        { type: 'SET_STATUS', payload: 'success' }
      ]} />
    )

    // 折りたたみを展開して結果マップをマウントし、結果の設定を待つ
    fireEvent.click(screen.getByRole('button', { name: 'マップ' }))
    await waitFor(async () => {
      const map = mockState.api._state.maps.at(-1)
      expect(map._lastGeoJSON?.data?.features?.length).toBe(2)
    })

    // ピン（カフェA node/30）をタップ → アイコンレイヤのclickイベントを発火
    const map = mockState.api._state.maps.at(-1)
    const feature = map._lastGeoJSON.data.features.find((f) => f.properties.key === 'node/30')
    expect(feature).toBeTruthy()
    expect(feature.properties.icon).toBe('cafe.png')
    const card = document.getElementById('facility-card-node/30')
    const list = card.closest('.overflow-y-auto')
    expect(list).toBeTruthy()
    expect(list.contains(screen.getByRole('application', { name: '検索結果マップ' }))).toBe(false)
    expect(list.contains(screen.getByRole('button', { name: '地図を閉じる' }))).toBe(false)
    card.scrollIntoView = vi.fn()
    act(() => {
      map.fire('click', 'poi-icon', {
        features: [feature],
        lngLat: { lat: feature.geometry.coordinates[1], lng: feature.geometry.coordinates[0] }
      })
    })

    // 対応するカード（id: facility-card-node/30）へスクロールして選択状態にする
    expect(card.scrollIntoView).toHaveBeenCalledWith(expect.objectContaining({ block: 'start', behavior: 'smooth' }))
    expect(card).toBeTruthy()
    expect(card.className).toContain('facility-card--selected')
    expect(card.className).toContain('facility-card--selected')
    // 他のカードは選択されない
    expect(document.getElementById('facility-card-node/31').className).not.toContain('facility-card--selected')
  })

  it('POI: フォールバック点（アイコン読込失敗）のタップでも対応するカードが選択される', async () => {
    mockState.api.setImageLoadFailures([facilityIconUrl('cafe.png')])
    render(
      <Harness preActions={[
        { type: 'SET_RESULTS', payload: poiWithCoords },
        { type: 'SET_STATUS', payload: 'success' }
      ]} />
    )

    // 折りたたみを展開して結果マップをマウントし、結果の設定を待つ
    fireEvent.click(screen.getByRole('button', { name: 'マップ' }))
    await waitFor(async () => {
      const map = mockState.api._state.maps.at(-1)
      expect(map._lastGeoJSON?.data?.features?.length).toBe(2)
    })

    // カフェAのアイコン読込失敗 → フォールバック点（properties.icon が空）
    const map = mockState.api._state.maps.at(-1)
    const feature = map._lastGeoJSON.data.features.find((f) => f.properties.key === 'node/30')
    expect(feature.properties.icon).toBe('')
    act(() => {
      map.fire('click', 'poi-fallback', {
        features: [feature],
        lngLat: { lat: feature.geometry.coordinates[1], lng: feature.geometry.coordinates[0] }
      })
    })

    const card = document.getElementById('facility-card-node/30')
    expect(card.className).toContain('facility-card--selected')
  })

  it('POI: 再検索（結果の置換）で選択がクリアされる', async () => {
    let dispatchRef
    function Inner() {
      const [state, dispatch] = React.useReducer(
        appReducer,
        [{ type: 'SET_RESULTS', payload: poiWithCoords }, { type: 'SET_STATUS', payload: 'success' }],
        (acts) => acts.reduce((s, a) => appReducer(s, a), createInitialState())
      )
      dispatchRef = dispatch
      return (
        <AppContext.Provider value={{ state, dispatch }}>
          <MobileListTab />
        </AppContext.Provider>
      )
    }
    render(<Inner />)

    // 折りたたみを展開して結果マップをマウントし、結果の設定を待つ
    fireEvent.click(screen.getByRole('button', { name: 'マップ' }))
    await waitFor(async () => {
      const map = mockState.api._state.maps.at(-1)
      expect(map._lastGeoJSON?.data?.features?.length).toBe(2)
    })

    // ピン（カフェA node/30）をタップ → カードが選択される
    const map = mockState.api._state.maps.at(-1)
    const feature = map._lastGeoJSON.data.features.find((f) => f.properties.key === 'node/30')
    act(() => {
      map.fire('click', 'poi-icon', {
        features: [feature],
        lngLat: { lat: feature.geometry.coordinates[1], lng: feature.geometry.coordinates[0] }
      })
    })
    expect(document.getElementById('facility-card-node/30').className).toContain('facility-card--selected')

    // 再検索（新しい結果に置き換え）→ 選択がクリアされる
    await act(async () => {
      dispatchRef({ type: 'SET_RESULTS', payload: [park] })
    })
    expect(document.getElementById('facility-card-node/30')).toBeNull()
    const card = screen.getByRole('heading', { name: '中央公園' }).closest('[id^="facility-card-"]')
    expect(card.className).not.toContain('facility-card--selected')
  })

  it('バリアフリー検索結果: マップを開くと線・点の結果範囲にフィットし、凡例も表示', async () => {
    render(<Harness preActions={bfMobileActions()} />)

    expect(screen.queryByRole('application', { name: 'バリアフリー要素マップ' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'マップ' }))
    const mapCanvas = screen.getByRole('application', { name: 'バリアフリー要素マップ' })
    expect(screen.getByRole('button', { name: '地図を閉じる' })).toBeTruthy()
    // 凡例は地図ブロック側（固定領域）にあるため、リストのスクロール領域には入らない
    expect(screen.getByText('凡例').closest('.results-map-body')).toBeTruthy()
    // 凡例と地図は同じ地図ブロック内
    const mapBlock = screen.getByText('凡例').closest('.shrink-0')
    expect(mapBlock).toBeTruthy()
    expect(mapBlock.contains(mapCanvas)).toBe(true)
    // 凡例は初期闭（折りたたみ・2026-12-19）。開くと2カラムの内容が出る
    const legendToggle = screen.getByRole('button', { name: /凡例/ })
    expect(legendToggle.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(legendToggle)
    expect(screen.getByText('凡例').nextElementSibling.className).toContain('grid-cols-2')

    // 線（LineString）・点（Point）が設定され、結果範囲にfitBoundsされる
    await waitFor(async () => {
      const map = mockState.api._state.maps.at(-1)
      const features = map._lastGeoJSON?.data?.features || []
      expect(features.length).toBe(2)
      expect(features.map((f) => f.geometry.type).sort()).toEqual(['LineString', 'Point'])
    })
    const map = mockState.api._state.maps.at(-1)
    // 線（135.0〜135.02, 34.0〜34.01）と点（135.1, 34.1）を含む範囲
    const fit = map._calls.find((c) => c.name === 'fitBounds')
    expect(fit.args[0]).toEqual([[135.0, 34.0], [135.1, 34.1]])
    openFilters()

    fireEvent.change(screen.getByRole('combobox', { name: '要素種別で絞り込む' }), { target: { value: 'node' } })
    fireEvent.click(screen.getByRole('button', { name: 'マップ' }))
    await waitFor(() => expect(mockState.api._state.maps.at(-1)._lastGeoJSON.data.features.map((f) => f.geometry.type)).toEqual(['Point']))
  })

  it('バリアフリー地図: ✕で閉じられる（地図非表示・破棄）し、もう一度開くと結果範囲に再フィットする', async () => {
    render(<Harness preActions={bfMobileActions()} />)

    fireEvent.click(screen.getByRole('button', { name: 'マップ' }))
    expect(screen.getByRole('application', { name: 'バリアフリー要素マップ' })).toBeTruthy()
    await waitFor(() => expect(mockState.api._state.maps).toHaveLength(1))
    const firstMap = mockState.api._state.maps[0]

    // 閉じる: 地図がアンマウントされ破棄される。凡例も閉じる
    fireEvent.click(screen.getByRole('button', { name: '地図を閉じる' }))
    expect(screen.queryByRole('application', { name: 'バリアフリー要素マップ' })).toBeNull()
    expect(firstMap._removed).toBe(true)
    expect(screen.getByRole('button', { name: 'マップ' }).getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('凡例')).toBeNull()

    // 再展開: 地図が新規マウントされ、結果範囲にfitBoundsされる
    fireEvent.click(screen.getByRole('button', { name: 'マップ' }))
    await waitFor(async () => {
      const map = mockState.api._state.maps.at(-1)
      expect(map._lastGeoJSON?.data?.features?.length).toBe(2)
    })
    const map = mockState.api._state.maps.at(-1)
    expect(screen.getByRole('application', { name: 'バリアフリー要素マップ' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '地図を閉じる' })).toBeTruthy()
    const fit = map._calls.find((c) => c.name === 'fitBounds')
    expect(fit.args[0]).toEqual([[135.0, 34.0], [135.1, 34.1]])
  })

  it('バリアフリーのカードを選ぶと地図が開き、対応する線や点を強調する', async () => {
    render(<Harness preActions={bfMobileActions()} />)
    fireEvent.click(screen.getByRole('button', { name: '中央通り歩道を地図で選択' }))
    expect(screen.getByRole('application', { name: 'バリアフリー要素マップ' })).toBeTruthy()

    const map = mockState.api._state.maps.at(-1)
    await waitFor(() => expect(map._lastGeoJSON?.data.features).toHaveLength(2))
    const highlight = (id) => map._layers.find((layer) => layer.id === id).filter
    const keyFilter = (key) => ['==', ['get', 'key'], key]
    expect(highlight('bf-selected-line')).toEqual(['all', ['==', ['get', 'kind'], 'way'], keyFilter('way/100')])
    expect(cardOf('way/100').className).toContain('facility-card--selected')
    expect(map._calls.filter((c) => c.name === 'fitBounds').at(-1).args[0]).toEqual([[135.0, 34.0], [135.02, 34.01]])

    fireEvent.click(screen.getByRole('button', { name: '（名称無し）を地図で選択' }))
    expect(highlight('bf-selected-node')).toEqual(['all', ['==', ['get', 'kind'], 'node'], keyFilter('node/200')])
    expect(cardOf('way/100').className).not.toContain('facility-card--selected')
    expect(cardOf('node/200').className).toContain('facility-card--selected')
    expect(map._calls.filter((c) => c.name === 'easeTo').at(-1).args[0]).toMatchObject({ center: [135.1, 34.1], zoom: 17 })

    fireEvent.click(screen.getByRole('button', { name: '（名称無し）を地図で選択' }))
    expect(cardOf('node/200').className).not.toContain('facility-card--selected')
    expect(highlight('bf-selected-node')).toEqual(['all', ['==', ['get', 'kind'], 'node'], keyFilter('')])
    fireEvent.click(screen.getByRole('button', { name: '（名称無し）を地図で選択' }))

    openFilters()
    fireEvent.change(screen.getByRole('combobox', { name: '要素種別で絞り込む' }), { target: { value: 'way' } })
    fireEvent.click(screen.getByRole('button', { name: 'マップ' }))
    const reopened = mockState.api._state.maps.at(-1)
    await waitFor(() => expect(reopened._lastGeoJSON?.data.features).toHaveLength(1))
    expect(reopened._layers.find(layer => layer.id === 'bf-selected-node').filter).toEqual(['all', ['==', ['get', 'kind'], 'node'], keyFilter('')])
  })

  it('バリアフリー地図の地物を選ぶと、固定された地図の下で対応カードへスクロールする', async () => {
    render(<Harness preActions={bfMobileActions()} />)
    fireEvent.click(screen.getByRole('button', { name: 'マップ' }))
    const map = mockState.api._state.maps.at(-1)
    await waitFor(() => expect(map._lastGeoJSON?.data.features).toHaveLength(2))
    const card = document.getElementById('barrier-free-card-node/200')
    const list = card.closest('.overflow-y-auto')
    card.scrollIntoView = vi.fn()

    const point = map._lastGeoJSON.data.features.find((feature) => feature.properties.key === 'node/200')
    act(() => { map.fire('click', 'bf-node', { features: [point] }) })

    expect(card.className).toContain('facility-card--selected')
    expect(card.scrollIntoView).toHaveBeenCalledWith(expect.objectContaining({ block: 'start', behavior: 'smooth' }))
    expect(map._layers.find((layer) => layer.id === 'bf-selected-node').filter)
      .toEqual(['all', ['==', ['get', 'kind'], 'node'], ['==', ['get', 'key'], 'node/200']])
    expect(map._calls.filter((call) => call.name === 'easeTo')).toHaveLength(0)
  })
})

// ===== 料理ジャンルセレクト（cuisine、POI一覧） =====
const ramenCafe = { type: 'node', id: 140, name: 'ラーメン店A', tags: { amenity: 'restaurant', cuisine: 'ramen', name: 'ラーメン店A' } }
const sushiShop = { type: 'node', id: 141, name: '寿司屋B', tags: { amenity: 'restaurant', cuisine: 'sushi', name: '寿司屋B' } }
const multiShop = { type: 'node', id: 142, name: 'ラーメン&Sushi C', tags: { amenity: 'restaurant', cuisine: 'ramen;sushi', name: 'ラーメン&Sushi C' } }
const CUISINE_RESULTS = [ramenCafe, sushiShop, multiShop]

// セレクトボックス風ボタン（選択内容＋ ▾）。aria-label「料理ジャンルで絞り込む」
const cuisineHeader = () => screen.queryByRole('button', { name: 'ジャンルで絞り込む' })
// ドロップダウン内の選択肢グループ（チェックボックス群）
const cuisinePanel = () => screen.queryByRole('group', { name: 'ジャンルの選択肢' })
// 選択肢のチェックボックス（件数付きラベル）
const cuisineCheck = (name) => within(cuisinePanel()).getByRole('checkbox', { name })

describe('MobileListTab: ジャンルセレクト（POI一覧）', () => {
  it('料理ジャンルを外しても、ジャンル未登録の施設を表示する', () => {
    render(<Harness preActions={[
      { type: 'SET_SIMPLE_SEARCH', payload: { purpose: '買う' } },
      { type: 'SET_RESULTS', payload: [
        { type: 'node', id: 500, tags: { name: '飲料の自販機', amenity: 'vending_machine', vending: 'drinks' } },
        { type: 'node', id: 501, tags: { name: 'パン屋', shop: 'bakery', cuisine: 'bread' } },
        { type: 'node', id: 502, tags: { name: '近所のスーパー', shop: 'supermarket' } },
      ] },
      { type: 'SET_STATUS', payload: 'success' },
    ]} />)
    openFilters()
    fireEvent.click(cuisineHeader())
    const panel = within(cuisinePanel())
    expect(panel.queryByRole('checkbox', { name: '飲料（1件）' })).toBeNull()
    const unregistered = panel.getByRole('checkbox', { name: 'ジャンル未登録（1件）' })
    expect(unregistered.checked).toBe(true)
    const bread = panel.getAllByRole('checkbox').find((checkbox) => checkbox !== unregistered)
    fireEvent.click(bread)
    expect(screen.getByRole('heading', { name: '近所のスーパー' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'パン屋' })).toBeNull()
    expect(screen.queryByRole('heading', { name: '飲料の自販機' })).toBeNull()
    fireEvent.click(unregistered)
    expect(screen.queryByRole('heading', { name: '近所のスーパー' })).toBeNull()
    fireEvent.click(bread)
    fireEvent.click(unregistered)
    expect(cuisineHeader().textContent).toContain('ジャンル: すべて')
  })

  it('結果にcuisineタグがあれば、ボタンから開くと日本語ラベルと件数付きのチェックボックス選択肢が出る', () => {
    render(<Harness preActions={[
      { type: 'SET_RESULTS', payload: CUISINE_RESULTS },
      { type: 'SET_STATUS', payload: 'success' }
    ]} />)
    openFilters()

    // 初期状態: セレクト風ボタンは表示されるがドロップダウンは閉じている（group が DOM に無い）
    expect(cuisineHeader().textContent).toContain('ジャンル: すべて')
    expect(cuisinePanel()).toBeNull()
    // ボタンをタップして開くと選択肢が表示される
    fireEvent.click(cuisineHeader())
    // ramenは2件（ラーメン店A + C）、sushiも2件（寿司屋B + C）
    expect(cuisineCheck('ラーメン（2件）')).toBeTruthy()
    expect(cuisineCheck('寿司（2件）')).toBeTruthy()
    // 初期状態: すべて選択されている
    expect(cuisineCheck('ラーメン（2件）').checked).toBe(true)
  })

  it('チェックボックスを選ぶと該当する結果だけ残る（チェックも更新される）', () => {
    render(<Harness preActions={[
      { type: 'SET_RESULTS', payload: CUISINE_RESULTS },
      { type: 'SET_STATUS', payload: 'success' }
    ]} />)

    openFilters()
    fireEvent.click(cuisineHeader())
    fireEvent.click(cuisineCheck('寿司（2件）'))

    expect(screen.getByText('ラーメン店A')).toBeTruthy()
    expect(screen.getByText('ラーメン&Sushi C')).toBeTruthy()
    expect(screen.queryByText('寿司屋B')).toBeNull()
    expect(screen.getByText(/3件中、2件を表示/)).toBeTruthy()
    expect(cuisineCheck('ラーメン（2件）').checked).toBe(true)
    expect(cuisineCheck('寿司（2件）').checked).toBe(false)
  })

  it('料理と競技を複数選択でき、全て選択でジャンル未登録の施設も表示する', () => {
    render(<Harness preActions={[
      { type: 'SET_RESULTS', payload: [ramenCafe, sushiShop, park, { ...park, id: 300, name: '競技場', tags: { sport: 'baseball' } }] },
      { type: 'SET_STATUS', payload: 'success' },
    ]} />)
    openFilters()
    fireEvent.click(cuisineHeader())
    fireEvent.click(within(cuisinePanel()).getByRole('button', { name: '全て解除（0件表示）' }))
    fireEvent.click(cuisineCheck('ラーメン（1件）'))
    fireEvent.click(cuisineCheck('野球（1件）'))
    expect(screen.getByText(/4件中、2件を表示/)).toBeTruthy()
    fireEvent.click(within(cuisinePanel()).getByRole('button', { name: '全て選択' }))
    expect(screen.getByText('全4件')).toBeTruthy()
  })

  it('ジャンルのタグが無ければジャンル欄を無効にする', () => {
    render(<Harness preActions={[
      { type: 'SET_RESULTS', payload: [cafeWithWeb, park] },
      { type: 'SET_STATUS', payload: 'success' }
    ]} />)
    openFilters()
    expect(cuisineHeader().disabled).toBe(true)
    expect(cuisineHeader().textContent).toContain('該当ジャンルなし')
    expect(cuisinePanel()).toBeNull()
  })

  it('ドロップダウンを閉じた状態でジャンルを選択済みの場合、ボタンに選択中ジャンルのラベルが表示される', () => {
    render(<Harness preActions={[
      { type: 'SET_RESULTS', payload: CUISINE_RESULTS },
      { type: 'SET_STATUS', payload: 'success' },
      { type: 'SET_RESULT_FILTERS', payload: { genres: ['cuisine:ramen'] } }
    ]} />)
    openFilters()

    // 閉じた状態＋選択中: ボタンは「ラーメン」・ドロップダウンは DOM に無い
    const header = cuisineHeader()
    expect(header).toBeTruthy()
    expect(header.textContent).toContain('ジャンル: ラーメン')
    expect(cuisinePanel()).toBeNull()
    expect(header.getAttribute('aria-expanded')).toBe('false')

    // 開くと選択肢が出て、選択中はチェックされたまま
    fireEvent.click(header)
    expect(cuisineCheck('ラーメン（2件）').checked).toBe(true)
    expect(header.getAttribute('aria-expanded')).toBe('true')
  })

  it('「条件をリセット」でジャンルの絞り込みも解除される', async () => {
    const log = []
    // cuisine=italian で全件除外される結果セット（0件 → 「条件をリセット」ボタン表示）
    render(<Harness
      preActions={[
        { type: 'SET_RESULTS', payload: CUISINE_RESULTS },
        { type: 'SET_STATUS', payload: 'success' },
        { type: 'SET_RESULT_FILTERS', payload: { genres: ['cuisine:italian'] } }
      ]}
      log={log}
    />)

    expect(screen.getByText(/現在の絞り込み条件に一致する施設はありません/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '条件をリセット' }))

    expect(log.some((a) => a.type === 'SET_RESULT_FILTERS' && a.payload.genres === null)).toBe(true)
    await waitFor(() => {
      expect(screen.getByText('ラーメン店A')).toBeTruthy()
      expect(screen.getByText('寿司屋B')).toBeTruthy()
    })
  })
})

// ===== 縁石の高さセレクト（kerbHeight、バリアフリー一覧） =====
const bfKerbFlush501 = bfKerbNodeFixture(501, 'flush')
const bfKerbLowered502 = bfKerbNodeFixture(502, 'lowered')
const bfKerbRaised503 = bfKerbNodeFixture(503, 'raised')
const bfKerbUnknown504 = bfKerbNodeFixture(504, null) // barrier=kerb のみ（未記録）
const bfKerbHeight505 = { ...bfKerbNodeFixture(505, null), tags: { barrier: 'kerb', 'kerb:height': '0.05' } }
const bfFootway506 = bfWayFixture(506, { highway: 'footway', tactile_paving: 'yes' }, 'yes')
const KERB_BF_RESULTS = [bfKerbFlush501, bfKerbLowered502, bfKerbRaised503, bfKerbUnknown504, bfKerbHeight505, bfFootway506]

describe('MobileListTab: 縁石の高さセレクト（バリアフリー一覧）', () => {
  it('「縁石の高さ」セレクトがフィルタバーに出る（すべて/段差なし/低め/高め/未記録）', () => {
    render(<Harness preActions={bfMobileActions(KERB_BF_RESULTS)} />)
    openFilters()

    const select = screen.getByRole('combobox', { name: '縁石の高さ' })
    expect(select.value).toBe('any')
    const optTexts = [...select.options].map((o) => o.textContent)
    expect(optTexts).toEqual([
      '縁石の高さ: すべて',
      '縁石の高さ: 段差なし',
      '縁石の高さ: 低め（3cm以下）',
      '縁石の高さ: 高め（3cm超）',
      '縁石の高さ: 未記録'
    ])
  })

  it('「段差なし」を選ぶと flush の縁石だけ残り、歩道・bf無し・非縁石は除外される', () => {
    render(<Harness preActions={bfMobileActions(KERB_BF_RESULTS)} />)
    openFilters()

    fireEvent.change(screen.getByRole('combobox', { name: '縁石の高さ' }), { target: { value: 'flat' } })

    expect(cardOf('node/501')).toBeTruthy()
    for (const id of ['node/502', 'node/503', 'node/504', 'node/505', 'way/506']) {
      expect(screen.queryByText(id)).toBeNull()
    }
    expect(screen.getByText(/6件中、1件を表示/)).toBeTruthy()
  })

  it('「低め（3cm以下）」: lowered と kerb:height 0.03以下の縁石だけ残る', () => {
    const lowHeight = { ...bfKerbNodeFixture(507, null), tags: { barrier: 'kerb', 'kerb:height': '0.03' } }
    render(<Harness preActions={bfMobileActions([bfKerbLowered502, bfKerbHeight505, lowHeight, bfFootway506])} />)
    openFilters()

    fireEvent.change(screen.getByRole('combobox', { name: '縁石の高さ' }), { target: { value: 'low' } })

    expect(cardOf('node/502')).toBeTruthy()
    expect(cardOf('node/507')).toBeTruthy()
    expect(cardOf('node/505')).toBeNull()
    expect(cardOf('way/506')).toBeNull()
    expect(screen.getByText(/4件中、2件を表示/)).toBeTruthy()
  })

  it('「高め（3cm超）」: raised と kerb:height 0.03超の縁石だけ残る', () => {
    render(<Harness preActions={bfMobileActions(KERB_BF_RESULTS)} />)
    openFilters()

    fireEvent.change(screen.getByRole('combobox', { name: '縁石の高さ' }), { target: { value: 'high' } })

    expect(cardOf('node/503')).toBeTruthy()
    expect(cardOf('node/505')).toBeTruthy()
    expect(cardOf('node/501')).toBeNull()
    expect(cardOf('node/502')).toBeNull()
    expect(cardOf('way/506')).toBeNull()
    expect(screen.getByText(/6件中、2件を表示/)).toBeTruthy()
  })

  it('「未記録」: 高さもkerb値も無い縁石要素だけ残る', () => {
    render(<Harness preActions={bfMobileActions(KERB_BF_RESULTS)} />)
    openFilters()

    fireEvent.change(screen.getByRole('combobox', { name: '縁石の高さ' }), { target: { value: 'unknown' } })

    expect(cardOf('node/504')).toBeTruthy()
    for (const id of ['node/501', 'node/502', 'node/503', 'node/505', 'way/506']) {
      expect(screen.queryByText(id)).toBeNull()
    }
  })

  it('「すべて」に戻すと全件が再表示される', async () => {
    render(<Harness preActions={bfMobileActions(KERB_BF_RESULTS)} />)
    openFilters()

    fireEvent.change(screen.getByRole('combobox', { name: '縁石の高さ' }), { target: { value: 'flat' } })
    expect(cardOf('way/506')).toBeNull()

    fireEvent.change(screen.getByRole('combobox', { name: '縁石の高さ' }), { target: { value: 'any' } })
    await waitFor(() => {
      expect(cardOf('way/506')).toBeTruthy()
    })
    expect(screen.getByText(/全6件/)).toBeTruthy()
  })

  it('リセットで kerbHeight も any に戻り全件が表示される', async () => {
    const log = []
    render(<Harness preActions={bfMobileActions(KERB_BF_RESULTS)} log={log} />)
    openFilters()

    fireEvent.change(screen.getByRole('combobox', { name: '縁石の高さ' }), { target: { value: 'flat' } })
    expect(cardOf('way/506')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '条件をリセット' }))
    expect(log.some((a) => a.type === 'SET_RESULT_FILTERS' && a.payload.kerbHeight === 'any')).toBe(true)
    await waitFor(() => {
      expect(cardOf('way/506')).toBeTruthy()
      expect(cardOf('node/504')).toBeTruthy()
    })
  })

  it('cuisine はバリアフリー一覧では適用されない（stale な cuisine で結果が消えない）', () => {
    render(<Harness preActions={[
      ...bfMobileActions(KERB_BF_RESULTS),
      { type: 'SET_RESULT_FILTERS', payload: { cuisine: 'ramen' } }
    ]} />)
    // bfFilters が cuisine を中和するため全6件表示される
    expect(screen.getByText(/全6件/)).toBeTruthy()
  })
})

// ===== 縁石の高さの施設一覧での非表示 =====
describe('MobileListTab: 縁石の高さセレクトは施設一覧に出ない', () => {
  it('POI一覧のフィルタバーに「縁石の高さ」セレクトは存在しない', () => {
    render(<Harness preActions={[
      { type: 'SET_RESULTS', payload: CUISINE_RESULTS },
      { type: 'SET_STATUS', payload: 'success' }
    ]} />)
    expect(screen.queryByRole('combobox', { name: '縁石の高さ' })).toBeNull()
  })

  it('stale な kerbHeight でも施設一覧の結果は除外されない', () => {
    render(<Harness preActions={[
      { type: 'SET_RESULTS', payload: CUISINE_RESULTS },
      { type: 'SET_STATUS', payload: 'success' },
      { type: 'SET_RESULT_FILTERS', payload: { kerbHeight: 'flat' } }
    ]} />)
    // poiFilters が kerbHeight を 'any' に固定するため全3件表示される
    expect(screen.getByText('全3件')).toBeTruthy()
  })
})

// ===== (作業スペース系) 電源・Wi-Fi 集計 =====
describe('MobileListTab: 作業スペース系の電源・Wi-Fi 集計', () => {
  const cafeA = { type: 'node', id: 1, name: 'カフェA', tags: { amenity: 'cafe', name: 'カフェA', internet_access: 'wlan', socket: 'yes' } }
  const cafeB = { type: 'node', id: 2, name: 'カフェB', tags: { amenity: 'cafe', name: 'カフェB' } }
  const ramen = { type: 'node', id: 3, name: 'ラーメンC', tags: { amenity: 'restaurant', name: 'ラーメンC', internet_access: 'wlan' } }

  it('表示中の一覧の対象施設を母数として集計が表示される（対象外は含まれない）', () => {
    render(<Harness preActions={[
      { type: 'SET_RESULTS', payload: [cafeA, cafeB, ramen] },
      { type: 'SET_STATUS', payload: 'success' },
    ]} />)
    fireEvent.click(screen.getByRole('button', { name: '全3件' }))
    // 母数=対象2件（cafe）。restaurant の wifi は集計に含まれない
    expect(screen.getByText('⚡ 電源あり 1件（50%）')).toBeTruthy()
    expect(screen.getByText('📶 Wi-Fi あり 1件（50%）')).toBeTruthy()
  })

  it('フィルタ適用後の一覧を追従する（絞り込みで母数が変わる）', () => {
    const library = { type: 'node', id: 4, name: '図書館D', tags: { amenity: 'library', name: '図書館D', internet_access: 'wlan' } }
    render(<Harness preActions={[
      { type: 'SET_RESULTS', payload: [cafeA, library] },
      { type: 'SET_STATUS', payload: 'success' },
    ]} />)
    openFilters()
    fireEvent.click(screen.getByRole('button', { name: '全2件' }))
    // フィルタ前: 母数2・wifiあり2件（100%）
    expect(screen.getByText('📶 Wi-Fi あり 2件（100%）')).toBeTruthy()
    // 名前フィルタ「カフェ」→ カフェAのみ → 母数1
    fireEvent.change(screen.getByRole('textbox', { name: '名前・メモで絞り込む' }), { target: { value: 'カフェ' } })
    expect(screen.getByText('📶 Wi-Fi あり 1件（100%）')).toBeTruthy()
    expect(screen.queryByText('図書館D')).toBeNull()
  })

  it('絞り込みで対象施設が0件になると集計自体が表示されない', () => {
    render(<Harness preActions={[
      { type: 'SET_RESULTS', payload: [cafeA, ramen] },
      { type: 'SET_STATUS', payload: 'success' },
      { type: 'SET_RESULT_FILTERS', payload: { catFilter: 'レストラン全般' } },
    ]} />)
    // ramen のみ表示（対象外）→ 集計は出ない
    expect(screen.queryByText(/⚡ 電源あり \d+件/)).toBeNull()
    expect(screen.queryByText(/📶 Wi-Fi あり \d+件/)).toBeNull()
    expect(screen.getByText('ラーメンC')).toBeTruthy()
  })
})

// ===== (共通フィルタバー) POI一覧の新規チップ行 =====
//
// WiFi・電源・車椅子対応の3行は検索一覧とスクラップブックで共用の
// ResultFilterBar コンポーネント（ResultFilterBar.jsx）で描画される。
// ここでは POI 一覧側で正しく表示され、3状態判定（wifiStatus /
// powerStatus / matchesWheelchair）に従って絞り込みが効くことを検証する。
const CAFE_WIFI_ALL = { type: 'node', id: 71, name: 'カフェG', tags: { amenity: 'cafe', name: 'カフェG', internet_access: 'wireless', power_supply: 'yes', wheelchair: 'yes' } }
const CAFE_PLAIN = { type: 'node', id: 72, name: 'カフェH', tags: { amenity: 'cafe', name: 'カフェH' } }
const CAFE_LIMITED = { type: 'node', id: 74, name: 'カフェJ', tags: { amenity: 'cafe', name: 'カフェJ', wheelchair: 'limited' } }
const RAMEN_SOCKET = { type: 'node', id: 73, name: 'ラーメンI', tags: { amenity: 'restaurant', name: 'ラーメンI', internet_access: 'no', 'socket:indoor': 'yes', wheelchair: 'designated' } }
const FILTERBAR_ITEMS = [CAFE_WIFI_ALL, CAFE_PLAIN, CAFE_LIMITED, RAMEN_SOCKET]

describe('MobileListTab: 共通フィルタバー（POI一覧のWiFi・電源・車椅子行）', () => {
  it('POI一覧バーに WiFi・電源・車椅子対応 の行が出て、初期はすべて「すべて」', () => {
    render(<Harness preActions={[
      { type: 'SET_RESULTS', payload: FILTERBAR_ITEMS },
      { type: 'SET_STATUS', payload: 'success' },
    ]} />)
    openFilters()

    // 設備行: Wi-Fi・電源・車椅子を1行に統合（WifiPowerRow）
    const wp = screen.getByRole('group', { name: '設備で絞る' })
    const wc = within(wp).getByRole('checkbox', { name: '車椅子' })

    // デフォルト: 3つのチェックボックスは未選択（絞り込みなし）
    expect(within(wp).getByRole('checkbox', { name: 'Wi-Fi' }).checked).toBe(false)
    expect(within(wp).getByRole('checkbox', { name: '電源' }).checked).toBe(false)
    expect(wc).toBeTruthy()
    expect(wc.checked).toBe(false)
    // 「なし」絞り込みは廃止: なし系チェックボックスは存在しない
    expect(within(wp).queryByRole('checkbox', { name: 'WiFiなし' })).toBeNull()
    expect(within(wp).queryByRole('checkbox', { name: '電源なし' })).toBeNull()
  })

  it('WiFiあり: 登録済みで "no" でないものだけ残る（「なし」絞り込みは廃止）', () => {
    render(<Harness preActions={[
      { type: 'SET_RESULTS', payload: FILTERBAR_ITEMS },
      { type: 'SET_STATUS', payload: 'success' },
    ]} />)
    openFilters()
    const wp = screen.getByRole('group', { name: '設備で絞る' })

    fireEvent.click(within(wp).getByRole('checkbox', { name: 'Wi-Fi' }))
    expect(screen.getByText('カフェG')).toBeTruthy()
    expect(screen.queryByText('カフェH')).toBeNull() // 未登録
    expect(screen.queryByText('ラーメンI')).toBeNull() // 'no'
  })

  it('Wikiのチェック項目はなく、記事の登録有無にかかわらず結果を表示する', () => {
    render(<Harness preActions={[
      { type: 'SET_RESULTS', payload: [
        { type: 'node', id: 81, tags: { amenity: 'cafe', name: '記事ありの施設', wikipedia: 'ja:大阪城' } },
        { type: 'node', id: 83, tags: { amenity: 'cafe', name: '記事なしの施設' } },
      ] },
      { type: 'SET_STATUS', payload: 'success' },
    ]} />)
    openFilters()
    expect(screen.queryByRole('checkbox', { name: /Wiki/ })).toBeNull()
    expect(screen.getByRole('heading', { name: '記事ありの施設' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: '記事なしの施設' })).toBeTruthy()
  })

  it("電源あり: power_supply=yes または socket 系キーが設定済み（no 以外）のものだけ残る", () => {
    render(<Harness preActions={[
      { type: 'SET_RESULTS', payload: FILTERBAR_ITEMS },
      { type: 'SET_STATUS', payload: 'success' },
    ]} />)
    openFilters()
    const wp = screen.getByRole('group', { name: '設備で絞る' })

    fireEvent.click(within(wp).getByRole('checkbox', { name: '電源' }))
    expect(screen.getByText('カフェG')).toBeTruthy() // power_supply=yes
    expect(screen.getByText('ラーメンI')).toBeTruthy() // socket:indoor=yes
    expect(screen.queryByText('カフェH')).toBeNull() // 未登録
  })

  it('車椅子: チェックで「一部対応以上」（gte_partial）、外すと「すべて」（all）', () => {
    render(<Harness preActions={[ 
      { type: 'SET_RESULTS', payload: FILTERBAR_ITEMS },
      { type: 'SET_STATUS', payload: 'success' },
    ]} />)
    openFilters()
    const wp = screen.getByRole('group', { name: '設備で絞る' })

    // 一部対応以上 → yes/designated/limited が残る（未登録は除外）
    fireEvent.click(within(wp).getByRole('checkbox', { name: '車椅子' }))
    expect(screen.getByText('カフェG')).toBeTruthy() // yes
    expect(screen.getByText('カフェJ')).toBeTruthy() // limited
    expect(screen.getByText('ラーメンI')).toBeTruthy() // designated
    expect(screen.queryByText('カフェH')).toBeNull() // 未登録

    // 解除 → 全件（4件）
    fireEvent.click(within(wp).getByRole('checkbox', { name: '車椅子' }))
    expect(screen.getByText('カフェH')).toBeTruthy()
  })
})

describe('MobileListTab: 横長コンパクトフィルタバー（id 28。1行1コントロール＋チップ横スクロール）', () => {
  it('設備は狭い幅で折り返す。車椅子はチェックボックス', () => {
    render(<Harness preActions={[ 
      { type: 'SET_RESULTS', payload: FILTERBAR_ITEMS },
      { type: 'SET_STATUS', payload: 'success' },
    ]} />)
    openFilters()

    // 設備のチェックボックス群は見出しなしで折り返せる。
    const wc = screen.getByRole('checkbox', { name: '車椅子' })
    const wcGroup = wc.parentElement.parentElement
    expect(wcGroup.className).toContain('flex')
    expect(wcGroup).toBe(screen.getByRole('group', { name: '設備で絞る' }))
    expect(wcGroup.className).toContain('flex-wrap')
    expect(wcGroup.className).not.toContain('overflow-x-auto')
    expect(wcGroup.parentElement.className).toContain('min-h-[44px]')
    expect(wcGroup.previousElementSibling).toBeNull()
  })

  it('入力・セレクト行も横長の1行で、見出し（アイコン＋文言）がコントロールの右隣に並ぶ', () => {
    render(<Harness preActions={[
      { type: 'SET_RESULTS', payload: FILTERBAR_ITEMS },
      { type: 'SET_STATUS', payload: 'success' },
    ]} />)
    openFilters()

    // キーワード入力行: 見出し（線画の虫眼鏡アイコンのみ・文言は除去）＋入力が同じ flex 行。
    // 入力は relative のラッパーで包まれ、フィルタクリアシンボルはボックス内右端に出る
    const kw = screen.getByRole('textbox', { name: '名前・メモで絞り込む' })
    expect(kw.parentElement.className).toContain('relative')
    const kwRow = kw.parentElement.parentElement
    expect(kwRow.className).toContain('flex')
    expect(kwRow.className).toContain('min-h-[44px]')
    const kwHeading = kw.parentElement.previousElementSibling
    expect(kwHeading).toBeTruthy()
    // (design-p3) 🔍 絵文字は廃止: 線画アイコン（MemoIcon search の svg）が表示される
    expect(kwHeading.querySelector('svg[aria-hidden="true"]')).toBeTruthy()
    expect(kwHeading.textContent).not.toContain('キーワード')
    // 入力文字と重ならないよう右パディングが入力欄に確保される
    expect(kw.className).toContain('pr-10')

    // カテゴリ・並び順セレクト: 見出しはアイコンのみ（文言はセレクト自体の
    // 表示と重複するため除去。ユーザー決定 2026-12-01）
    const cat = screen.getByRole('button', { name: '種別で絞り込む' })
    expect(cat.parentElement.className).toContain('flex')
    expect(cat.previousElementSibling.textContent).toContain('📁')
    expect(cat.previousElementSibling.textContent).not.toContain('種別詳細')
    const sort = screen.getByRole('combobox', { name: '並び順' })
    expect(sort.parentElement.className).toContain('flex')
    expect(sort.previousElementSibling.textContent).toContain('↕️')
    expect(sort.previousElementSibling.textContent).not.toContain('並び順')
  })

  it('バリアフリー一覧: 要素種別セレクトとリセットが1行に横並びし、種別見出しはセレクトの右隣', () => {
    render(<Harness preActions={bfMobileActions()} />)
    openFilters()

    // バリアフリー一覧には施設向けのカテゴリ・未登録セレクトは出ない
    expect(screen.queryByRole('button', { name: '種別で絞り込む' })).toBeNull()
    expect(screen.queryByRole('combobox', { name: '属性の欠落で絞る' })).toBeNull()

    const type = screen.getByRole('combobox', { name: '要素種別で絞り込む' })
    const reset = screen.getByRole('button', { name: '条件をリセット' })
    // 種別セレクト行とリセットは同じ flex 行（1行に横並び）。
    // リセットの直前の子が種別セレクト行（row）なら、両者は同じ flex 行の隣り合う子
    const typeRow = type.parentElement // FilterSelect の row（見出し＋セレクト）
    expect(typeRow).toBe(reset.previousElementSibling)
    expect(reset.parentElement.className).toContain('flex') // 両方を収める flex 行
    // 見出し（📏 要素種別）はセレクトの右隣に並ぶ
    expect(type.previousElementSibling.textContent).toContain('要素種別')
    expect(type.previousElementSibling.textContent).toContain('📏')
  })
})

describe('MobileListTab: キーワード入力のクリア✕と「条件をリセット」', () => {
  it('キーワードを入力すると入力欄の右側に✕（aria-label「キーワードをクリア」）が出て、クリックで入力だけ消える', () => {
    render(<Harness preActions={[
      { type: 'SET_RESULTS', payload: FILTERBAR_ITEMS },
      { type: 'SET_STATUS', payload: 'success' },
    ]} />)
    openFilters()

    // 入力が無いときは✕を出さない（消すものが無い。design-p1）
    const kwInput = screen.getByRole('textbox', { name: '名前・メモで絞り込む' })
    expect(screen.queryByRole('button', { name: 'キーワードをクリア' })).toBeNull()
    // 入力文字と重ならないよう右パディング（pr-10）は常に確保済み
    expect(kwInput.className).toContain('pr-10')

    // キーワードを入力 → ✕が出る（入力欄内の右端・ツールチップ付き）
    fireEvent.change(kwInput, { target: { value: 'ラーメン' } })
    const clearBtn = screen.getByRole('button', { name: 'キーワードをクリア' })
    expect(clearBtn).toBeTruthy()
    // ✕はテキストボックス内の右端に重ねて配置・ツールチップと aria-label で
    // 「入力したキーワードを消す」操作であることを示す
    expect(clearBtn.parentElement).toBe(kwInput.parentElement)
    expect(clearBtn.title).toBe('入力したキーワードを消します')

    // クリック → 入力だけ消える（✕は消え、入力が空になる）
    fireEvent.click(clearBtn)
    expect(screen.getByRole('textbox', { name: '名前・メモで絞り込む' }).value).toBe('')
    expect(screen.queryByRole('button', { name: 'キーワードをクリア' })).toBeNull()
  })

  it('キーワード入力が空なら✕は出ず、他の絞り込みは「条件をリセット」文字ボタンで解除する（design-p1）', () => {
    render(<Harness preActions={bfMobileActions()} />)
    openFilters()

    // 絞り込みなし: 入力欄の✕は出ない
    expect(screen.queryByRole('button', { name: 'キーワードをクリア' })).toBeNull()

    // 要素種別で絞り込む（way: 歩道1件が残る）→ 入力は空なので✕は出ず、
    // 全クリアは「条件をリセット」文字ボタンが担う
    fireEvent.change(screen.getByRole('combobox', { name: '要素種別で絞り込む' }), { target: { value: 'way' } })
    expect(screen.queryByRole('button', { name: 'キーワードをクリア' })).toBeNull()
    expect(screen.getByRole('button', { name: '条件をリセット' })).toBeTruthy()
  })
})

describe('MobileListTab: 絞り込みパネルは折りたたみ式（初期は閉じる）', () => {
  it('POI一覧: 初期は折りたたみで、「絞り込み」で開閉を切り替えられる', () => {
    render(<Harness preActions={[
      { type: 'SET_RESULTS', payload: [cafeWithWeb, park] },
      { type: 'SET_STATUS', payload: 'success' },
    ]} />)

    const toggle = screen.getByRole('button', { name: '条件（絞り込み）' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    // 折りたたみ中: フィルタコントロールは DOM に存在しない
    expect(screen.queryByRole('button', { name: '種別で絞り込む' })).toBeNull()
    expect(screen.queryByRole('textbox', { name: '名前・メモで絞り込む' })).toBeNull()

    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByRole('button', { name: '種別で絞り込む' })).toBeTruthy()

    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('textbox', { name: '名前・メモで絞り込む' })).toBeNull()
  })

  it('POI一覧: フィルタ適用中は件数欄に条件の要約が出る', () => {
    render(<Harness preActions={[
      { type: 'SET_RESULTS', payload: [cafeWithWeb, park] },
      { type: 'SET_STATUS', payload: 'success' },
      { type: 'SET_RESULT_FILTERS', payload: { nameFilter: 'カフェ', wifi: 'yes' } },
    ]} />)

    const toggle = screen.getByRole('button', { name: '条件（絞り込み）' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.getByText('キーワード「カフェ」・Wi-Fi')).toBeTruthy()
  })

  it('バリアフリー一覧: 初期は折りたたみで、「絞り込み」で開閉を切り替えられる', () => {
    render(<Harness preActions={bfMobileActions()} />)

    const toggle = screen.getByRole('button', { name: '条件（絞り込み）' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('combobox', { name: '要素種別で絞り込む' })).toBeNull()

    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByRole('combobox', { name: '要素種別で絞り込む' })).toBeTruthy()
  })

  it('バリアフリー一覧: フィルタ適用中は条件の要約が出る', () => {
    render(<Harness preActions={bfMobileActions()} />)

    const toggle = screen.getByRole('button', { name: '条件（絞り込み）' })
    expect(toggle.textContent).not.toContain('要素種別')

    fireEvent.click(toggle)
    fireEvent.change(screen.getByRole('combobox', { name: '要素種別で絞り込む' }), { target: { value: 'node' } })
    fireEvent.click(screen.getByRole('button', { name: '条件（絞り込み）' }))
    expect(screen.getByText('要素種別: 点')).toBeTruthy()
  })
})

function chooseRegistrationBook(name) {
  fireEvent.click(screen.getByRole('button', { name: /^登録冊子：/ }))
  fireEvent.click(within(screen.getByRole('group', { name: '冊子一覧' })).getByRole('button', { name }))
}

describe('MobileListTab: 登録冊子', () => {
  const preActions = [
    { type: 'SET_RESULTS', payload: [cafeWithWeb, park] },
    { type: 'SET_STATUS', payload: 'success' },
  ]

  beforeEach(() => {
    localStorage.removeItem('machi-registration-guide-done-v1')
    localStorage.removeItem(MEMOCHO_STORAGE_KEY)
    localStorage.setItem(SCRAPBOOKS_STORAGE_KEY, JSON.stringify([{ id: 'outing', name: '遊ぶ・巡る' }]))
    localStorage.removeItem(REGISTRATION_BOOK_STORAGE_KEY)
    resetRegistrationBookStore()
    resetMemochoStore()
    resetScrapbooksStore()
  })

  afterEach(() => {
    localStorage.removeItem(MEMOCHO_STORAGE_KEY)
    localStorage.removeItem(SCRAPBOOKS_STORAGE_KEY)
    resetMemochoStore()
    resetScrapbooksStore()
  })

  it('初回ガイドから保存先を選択し、保存するとガイドが終了する', () => {
    render(<Harness preActions={preActions} />)
    fireEvent.click(screen.getByRole('button', { name: '施設を保存する冊子を選びましょう' }))
    fireEvent.click(within(screen.getByRole('group', { name: '冊子一覧' })).getByRole('button', { name: '遊ぶ・巡る' }))
    expect(screen.getByText(/カード右上のチェックを入れ/)).toBeTruthy()
    registerResult()
    expect(screen.queryByLabelText('冊子登録ガイド')).toBeNull()
    expect(localStorage.getItem('machi-registration-guide-done-v1')).toBe('1')
  })

  it('閉じたガイドは次回の表示でも出さない', () => {
    const view = render(<Harness preActions={preActions} />)
    fireEvent.click(screen.getByRole('button', { name: '冊子登録ガイドを閉じる' }))
    view.unmount()
    render(<Harness preActions={preActions} />)
    expect(screen.queryByLabelText('冊子登録ガイド')).toBeNull()
  })

  it('施設にチェックを入れた状態でも手動追加を開ける', () => {
    render(<Harness preActions={preActions} />)
    fireEvent.click(within(document.getElementById('facility-card-node/1')).getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: '施設を追加' }))
    expect(screen.getByRole('dialog', { name: '施設を追加' })).toBeTruthy()
  })

  it('冊子選択を一覧の前に表示し、施設を登録した後に対象のスクラップブックへ移る', () => {
    render(<Harness preActions={preActions} />)

    const card = document.getElementById('facility-card-node/1')
    expect(screen.getByRole('button', { name: '0件を登録' }).disabled).toBe(true)
    const destination = screen.getByRole('button', { name: '登録冊子：冊子を選択' })
    expect(destination.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(within(card).queryByRole('button', { name: /スクラップブックに追加/ })).toBeNull()
    chooseRegistrationBook('遊ぶ・巡る')
    registerResult()
    expect(loadMemocho()).toEqual([expect.objectContaining({ id: 1, bookId: 'outing' })])
    expect(screen.getByText(/『遊ぶ・巡る』に登録しました/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'スクラップブック：遊ぶ・巡る' })).toBeTruthy()
  })

  it('登録冊子の候補から新しい冊子を作り、その冊子に施設を追加できる', () => {
    render(<Harness preActions={preActions} />)
    fireEvent.click(screen.getByRole('button', { name: /^登録冊子：/ }))
    fireEvent.click(screen.getByRole('button', { name: '新しい冊子を作成' }))
    const dialog = within(screen.getByRole('dialog', { name: '新しい冊子を作成' }))
    fireEvent.change(dialog.getByRole('textbox', { name: '新規冊子の名前' }), { target: { value: '呉まち歩き' } })
    fireEvent.click(dialog.getByRole('button', { name: '作成' }))

    const picker = screen.getByRole('button', { name: '登録冊子：呉まち歩き' })
    expect(picker.getAttribute('aria-expanded')).toBe('false')
    registerResult()
    expect(loadMemocho()).toEqual([expect.objectContaining({ id: 1, bookId: picker.value })])
    expect(screen.getByText(/『呉まち歩き』に登録しました/)).toBeTruthy()
  })

  it('ごみ箱にある施設を選択した冊子に復元し、元のメモを引き継ぐ', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([{
      ...cafeWithWeb,
      bookId: 'outing',
      memo: '保存したメモ',
      deletedAt: new Date().toISOString(),
    }]))
    render(<Harness preActions={preActions} />)

    chooseRegistrationBook('遊ぶ・巡る')
    registerResult()

    const [item] = loadMemocho()
    expect(loadMemocho()).toHaveLength(1)
    expect(item).toMatchObject({ id: 1, bookId: 'outing', memo: '保存したメモ' })
    expect(item.deletedAt).toBeUndefined()
  })

  it('他冊子のごみ箱にある施設を追加すると新規登録となり、元のごみ箱はそのまま残る（Issue #76 多冊子）', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([{
      ...cafeWithWeb,
      bookId: 'default',
      memo: '保存したメモ',
      deletedAt: new Date().toISOString(),
    }]))
    render(<Harness preActions={preActions} />)

    chooseRegistrationBook('遊ぶ・巡る')
    registerResult()

    const items = loadMemocho()
    expect(items).toHaveLength(2)
    // 選択した冊子（outing）には新規登録（メモは空・アクティブ）
    const added = items.find((it) => it.bookId === 'outing')
    expect(added).toBeTruthy()
    expect(added.id).toBe(1)
    expect(added.memo).toBe('')
    expect(added.deletedAt).toBeUndefined()
    // 元の冊子（default）のごみ箱はそのまま残る
    const trashed = items.find((it) => it.bookId === 'default')
    expect(trashed).toBeTruthy()
    expect(trashed.id).toBe(1)
    expect(trashed.memo).toBe('保存したメモ')
    expect(trashed.deletedAt).toBeTypeOf('string')
  })

  // (results-book-edit) 検索結果画面の登録冊子編集（スクラップブック画面と同じ BookEditForm）
  const openBookEdit = (name) => {
    fireEvent.click(screen.getByRole('button', { name: /^登録冊子：/ }))
    fireEvent.click(within(screen.getByRole('group', { name: '冊子一覧' })).getByRole('button', { name: `「${name}」を編集` }))
  }

  it('一覧の✕から編集フォームが開き、名前変更・説明文の保存が反映される', () => {
    render(<Harness preActions={preActions} />)

    openBookEdit('遊ぶ・巡る')
    const input = screen.getByLabelText('冊子の名前')
    expect(input.value).toBe('遊ぶ・巡る')
    fireEvent.change(input, { target: { value: 'おでかけ' } })
    fireEvent.click(screen.getByRole('button', { name: '変更' }))

    // 名前が保存され、登録冊子セレクトにも反映される（編集フォームは開いたまま）
    const books = JSON.parse(localStorage.getItem(SCRAPBOOKS_STORAGE_KEY))
    expect(books.find((b) => b.id === 'outing').name).toBe('おでかけ')
    expect(screen.getByRole('button', { name: '登録冊子：おでかけ' })).toBeTruthy()
    expect(screen.getByLabelText('冊子の名前')).toBeTruthy()

    // 説明文も保存できる
    fireEvent.change(screen.getByLabelText('冊子の説明文'), { target: { value: 'おでかけの記録' } })
    fireEvent.click(screen.getByRole('button', { name: '説明文を保存' }))
    expect(JSON.parse(localStorage.getItem(SCRAPBOOKS_STORAGE_KEY)).find((b) => b.id === 'outing').description).toBe('おでかけの記録')

    // 「設定を閉じる」でフォームを閉じられる
    fireEvent.click(screen.getByRole('button', { name: '設定を閉じる' }))
    expect(screen.queryByLabelText('冊子の名前')).toBeNull()
  })

  it('編集フォームから冊子を削除すると、メモはデフォルトへ移され冊子が消えてフォームが閉じる', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([{ ...cafeWithWeb, bookId: 'outing', memo: 'メモ' }]))
    render(<Harness preActions={preActions} />)

    openBookEdit('遊ぶ・巡る')
    fireEvent.click(screen.getByRole('button', { name: '「遊ぶ・巡る」を削除' }))
    expect(screen.getByText(/メモ1件が「デフォルト」へ移動します/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '削除する' }))

    // 冊子が削除され、メモはデフォルトへ移る
    const books = JSON.parse(localStorage.getItem(SCRAPBOOKS_STORAGE_KEY))
    expect(books.some((b) => b.id === 'outing')).toBe(false)
    const [item] = loadMemocho()
    expect(item).toMatchObject({ id: 1, bookId: 'default', memo: 'メモ' })
    // フォームは閉じ、登録冊子は「デフォルト」に戻る
    // （setRegistrationBookId は不正値を 'default' に正規化して保存する）
    expect(screen.queryByLabelText('冊子の名前')).toBeNull()
    expect(screen.getByRole('button', { name: '登録冊子：デフォルト' })).toBeTruthy()
    expect(localStorage.getItem(REGISTRATION_BOOK_STORAGE_KEY)).toBe('default')
  })

  it('「デフォルト」は削除できず、その旨の案内が出る（名前変更はできる）', () => {
    render(<Harness preActions={preActions} />)

    openBookEdit('デフォルト')
    expect(screen.getByText('「デフォルト」は削除できません（名前変更はできます）。')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '「デフォルト」を削除' })).toBeNull()

    // 名前変更はできる
    fireEvent.change(screen.getByLabelText('冊子の名前'), { target: { value: 'すべて' } })
    fireEvent.click(screen.getByRole('button', { name: '変更' }))
    const books = JSON.parse(localStorage.getItem(SCRAPBOOKS_STORAGE_KEY))
    expect(books.find((b) => b.id === 'default').name).toBe('すべて')
  })
})

describe('MobileListTab: 選択した施設の一括追加・削除', () => {
  const bulkPreActions = [
    { type: 'SET_RESULTS', payload: [cafeWithWeb, park] },
    { type: 'SET_STATUS', payload: 'success' },
  ]

  beforeEach(() => {
    localStorage.removeItem(MEMOCHO_STORAGE_KEY)
    localStorage.removeItem(REGISTRATION_BOOK_STORAGE_KEY)
    localStorage.setItem(SCRAPBOOKS_STORAGE_KEY, JSON.stringify([{ id: 'outing', name: '遊ぶ・巡る' }]))
    resetMemochoStore()
    resetScrapbooksStore()
    resetRegistrationBookStore()
  })

  afterEach(() => {
    localStorage.removeItem(MEMOCHO_STORAGE_KEY)
    localStorage.removeItem(SCRAPBOOKS_STORAGE_KEY)
    localStorage.removeItem(REGISTRATION_BOOK_STORAGE_KEY)
    resetMemochoStore()
    resetScrapbooksStore()
    resetRegistrationBookStore()
  })

  it('「全て選択」後の「追加」は未登録の施設だけが対象冊子に入り、登録済みは二重登録されず、件数のトーストが出る', () => {
    // node/1（カフェA）は outing に登録済み、node/2（中央公園）は未登録
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([
      { ...cafeWithWeb, bookId: 'outing', memo: '既存のメモ' },
    ]))
    render(<Harness preActions={bulkPreActions} />)
    chooseRegistrationBook('遊ぶ・巡る')

    fireEvent.click(screen.getByRole('button', { name: '全て選択' }))
    expect(screen.getByText('1件はこの冊子に登録済みです。未登録の1件を追加します。')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /^\d+件を登録$/ }))
    expect(screen.getByText(/1件を『遊ぶ・巡る』に登録しました/)).toBeTruthy()

    const items = loadMemocho()
    expect(items).toHaveLength(2)
    // 登録済みの node/1 は二重登録されない（元のメモもそのまま）
    expect(items.filter((it) => it.id === 1)).toHaveLength(1)
    expect(items.find((it) => it.id === 1).memo).toBe('既存のメモ')
    // 未登録だった node/2 が追加される（メモは空・アクティブ）
    expect(items.find((it) => it.id === 2)).toMatchObject({ bookId: 'outing', memo: '' })
  })

  it('全て登録済みの場合は理由を表示し、別の冊子を選ぶと登録できる', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([
      { ...cafeWithWeb, bookId: 'default', memo: '' },
      { ...park, bookId: 'default', memo: '' },
    ]))
    render(<Harness preActions={bulkPreActions} />)
    chooseRegistrationBook('デフォルト')
    fireEvent.click(screen.getByRole('button', { name: '全て選択' }))
    expect(screen.getByText('選択した2件はこの冊子に登録済みです。別の冊子にも登録できます。')).toBeTruthy()
    expect(screen.getByRole('button', { name: '登録済み' }).disabled).toBe(true)
    chooseRegistrationBook('遊ぶ・巡る')
    expect(screen.getByRole('button', { name: '2件を登録' }).disabled).toBe(false)
  })

  it('カードに常時チェック欄があり、未選択の施設は追加されない', () => {
    render(<Harness preActions={bulkPreActions} />)
    const card = within(document.getElementById('facility-card-node/1'))
    expect(card.queryByRole('button', { name: 'スクラップブックに追加' })).toBeNull()
    expect(screen.queryByRole('button', { name: '選択' })).toBeNull()
    expect(screen.queryByRole('button', { name: '選択を冊子から削除' })).toBeNull()
    expect(screen.getByRole('button', { name: /^\d+件を登録$/ }).disabled).toBe(true)

    fireEvent.click(card.getByRole('checkbox'))
    expect(screen.getByText('1件選択中')).toBeTruthy()
    expect(screen.getByRole('button', { name: /^\d+件を登録$/ }).disabled).toBe(true)
    chooseRegistrationBook('デフォルト')
    fireEvent.click(screen.getByRole('button', { name: '全て選択' }))
    expect(screen.getByText('2件選択中')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '全て解除' }))
    expect(screen.getByText('0件選択中')).toBeTruthy()
    fireEvent.click(card.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: '1件を登録' }))
    expect(loadMemocho().map((item) => item.id)).toEqual([1])
  })

  it('登録ボタンは一覧の下にあり、選択数を表示する', () => {
    render(<Harness preActions={bulkPreActions} />)
    const card = document.getElementById('facility-card-node/1')
    const register = screen.getByRole('button', { name: '0件を登録' })
    expect(register.disabled).toBe(true)
    expect(card.compareDocumentPosition(register) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const checkbox = within(card).getByRole('checkbox')
    const touchTarget = checkbox.closest('label')
    expect(touchTarget.className).toContain('size-11')
    expect(touchTarget.parentElement.className).toContain('right-2 top-2')
    expect(touchTarget.className).toContain('border-primary-600')
    fireEvent.click(checkbox)
    expect(touchTarget.className).toContain('bg-primary-600')
    expect(register.textContent).toBe('1件を登録')
  })
})

describe('MobileListTab: カード列数の仕様を3画面で統一しCSSを共通化（ピースP）', () => {
  it('POI一覧とバリアフリー一覧のカード一覧は共通の .card-grid を使う', () => {
    render(<Harness preActions={[
      { type: 'SET_RESULTS', payload: [cafeWithWeb] },
      { type: 'SET_STATUS', payload: 'success' },
    ]} />)
    // POI一覧: カードの親が共通グリッド
    const poiCard = document.getElementById('facility-card-node/1')
    expect(poiCard).toBeTruthy()
    expect(poiCard.closest('.card-grid')).toBeTruthy()

    cleanup()
    render(<Harness preActions={bfMobileActions()} />)
    // バリアフリー一覧: 同じ共通グリッド
    const bfCard = document.getElementById('barrier-free-card-node/200')
    expect(bfCard).toBeTruthy()
    expect(bfCard.closest('.card-grid')).toBeTruthy()
  })
})

describe('MobileListTab: スクラップブックの保存フィードバック (#73 U2)', () => {
  beforeEach(() => {
    localStorage.clear()
    localStorage.setItem(REGISTRATION_BOOK_STORAGE_KEY, 'default')
    resetRegistrationBookStore()
    resetMemochoStore()
    resetScrapbooksStore()
  })

  it('画面下で登録すると「『デフォルト』に登録しました」のトーストが表示される', () => {
    render(<Harness preActions={[
      { type: 'SET_RESULTS', payload: [cafeWithWeb] },
      { type: 'SET_STATUS', payload: 'success' },
    ]} />)
    registerResult()
    expect(screen.getByText(/『デフォルト』に登録しました/)).toBeTruthy()
  })

  it('保存失敗時は「保存できませんでした。容量不足の可能性があります」のトーストが表示される', () => {
    // jsdom の localStorage.setItem は vi.spyOn でモックできないため、
    // saveMemocho そのものをモックして保存失敗を再現する
    const spy = vi.spyOn(memocho, 'saveMemocho').mockImplementation(() => {
      throw new Error('quota exceeded')
    })
    try {
      render(<Harness preActions={[
        { type: 'SET_RESULTS', payload: [cafeWithWeb] },
        { type: 'SET_STATUS', payload: 'success' },
      ]} />)
      registerResult()
      expect(screen.getByText('保存できませんでした。容量不足の可能性があります')).toBeTruthy()
      expect(loadMemocho()).toHaveLength(0)
      expect(screen.getByText('1件選択中')).toBeTruthy()
      spy.mockRestore()
      fireEvent.click(screen.getByRole('button', { name: '1件を登録' }))
      expect(loadMemocho()).toHaveLength(1)
      expect(screen.getByText(/『デフォルト』に登録しました/)).toBeTruthy()
    } finally {
      spy.mockRestore()
      localStorage.clear()
      resetMemochoStore()
      resetScrapbooksStore()
    }
  })
})


describe('MobileListTab: 施設追加の初期中心', () => {
  const bbox = { west: 135, east: 136, south: 34, north: 35 }

  it('結果マップが未表示なら検索範囲の中心を使う', () => {
    render(<Harness preActions={[{ type: 'SET_BBOX', payload: bbox }]} />)
    fireEvent.click(screen.getByRole('button', { name: '施設を追加' }))
    expect(mockState.api._state.maps.at(-1)._options.center).toEqual([135.5, 34.5])
  })

  it('移動後の結果マップの中心を検索範囲より優先する', async () => {
    render(<Harness preActions={[
      { type: 'SET_BBOX', payload: bbox },
      { type: 'SET_RESULTS', payload: [{ ...cafeWithWeb, lon: 135.5, lat: 34.5 }] },
      { type: 'SET_STATUS', payload: 'success' }
    ]} />)
    fireEvent.click(screen.getByRole('button', { name: 'マップ' }))
    await waitFor(() => expect(mockState.api._state.maps[0]?._sources.get('results')).toBeTruthy())
    const map = mockState.api._state.maps[0]
    map._options.center = [139.75, 35.68]
    act(() => map.fire('moveend'))
    fireEvent.click(screen.getByRole('button', { name: '施設を追加' }))
    expect(mockState.api._state.maps.at(-1)._options.center).toEqual([139.75, 35.68])
  })
})


describe('MobileListTab: 2000件超の結果では地図のピンも表示中のカードに揃える', () => {
  it('2001件の結果でも地図へ渡るのは最初の2000件で、カードのないピンは出ない', async () => {
    const many = Array.from({ length: 2001 }, (_, i) => ({
      type: 'node',
      id: 1000 + i,
      lat: 34.7 + i * 0.0001,
      lon: 135.5,
      name: `施設${i + 1}`,
      tags: { amenity: 'cafe', name: `施設${i + 1}` },
    }))
    render(<Harness preActions={[
      { type: 'SET_RESULTS', payload: many },
      { type: 'SET_STATUS', payload: 'success' },
    ]} />)
    // カードは2000件まで＋件数注記
    expect(screen.getByText(/最初の2,000件を表示しています（全2,001件）/)).toBeTruthy()
    // 地図を開き、results ソースへ渡った GeoJSON の件数がカードと一致する
    fireEvent.click(screen.getByRole('button', { name: 'マップ' }))
    await waitFor(() => expect(mockState.api._state.maps[0]?._sources.get('results')?._data).toBeTruthy())
    const features = mockState.api._state.maps[0]._sources.get('results')._data.features
    expect(features).toHaveLength(2000)
  }, 30000)
})

// ===== 点字ブロックセレクト・バリアフリー要素チェックボックス（バリアフリー一覧） =====
const bfTactileNo701 = bfWayFixture(701, { highway: 'footway', tactile_paving: 'no' }, 'no')
const bfTactileUnrecorded702 = bfWayFixture(702, { highway: 'footway' }, null)
const bfTactileYes703 = bfWayFixture(703, { highway: 'footway', tactile_paving: 'yes' }, 'yes')
const bfSeparate704 = bfWayFixture(704, { highway: 'footway', tactile_paving: 'separate' }, null)
const BF_TACTILE_RESULTS = [bfTactileYes703, bfSeparate704, bfTactileNo701, bfTactileUnrecorded702, bfKerbFlush501]

describe('MobileListTab: 点字ブロックセレクト（バリアフリー一覧）', () => {
  it('「点字ブロック」セレクトがフィルタバーに出る（すべて/あり/なし/未記録）', () => {
    render(<Harness preActions={bfMobileActions(BF_TACTILE_RESULTS)} />)
    openFilters()

    const select = screen.getByRole('combobox', { name: '点字ブロック' })
    expect(select.value).toBe('all')
    const optTexts = [...select.options].map((o) => o.textContent)
    expect(optTexts).toEqual([
      '点字ブロック: すべて',
      '点字ブロック: あり',
      '点字ブロック: なし',
      '点字ブロック: 未記録'
    ])
  })

  it('「あり」を選ぶと tactile_paving = yes / separate だけ残る', () => {
    render(<Harness preActions={bfMobileActions(BF_TACTILE_RESULTS)} />)

    openFilters()

    fireEvent.change(screen.getByRole('combobox', { name: '点字ブロック' }), { target: { value: 'yes' } })

    expect(cardOf('way/703')).toBeTruthy()
    expect(cardOf('way/704')).toBeTruthy()
    for (const id of ['way/701', 'way/702', 'node/501']) {
      expect(screen.queryByText(id)).toBeNull()
    }
    expect(screen.getByText(/5件中、2件を表示/)).toBeTruthy()
  })

  it('「なし」を選ぶと tactile_paving = no だけ残る', () => {
    render(<Harness preActions={bfMobileActions(BF_TACTILE_RESULTS)} />)

    openFilters()

    fireEvent.change(screen.getByRole('combobox', { name: '点字ブロック' }), { target: { value: 'no' } })

    expect(cardOf('way/701')).toBeTruthy()
    expect(screen.queryByText('way/702')).toBeNull()
  })

  it('「未記録」を選ぶと tactile_paving タグが無いものだけ残る', () => {
    render(<Harness preActions={bfMobileActions(BF_TACTILE_RESULTS)} />)

    openFilters()

    fireEvent.change(screen.getByRole('combobox', { name: '点字ブロック' }), { target: { value: 'unknown' } })

    expect(cardOf('way/702')).toBeTruthy()
    // 排除された行は DOM から消える（バリアフリー一覧の cardOf は
    // #barrier-free-card-{type}/{id} を見る）
    expect(cardOf('node/501')).toBeTruthy()
    for (const id of ['way/701', 'way/703', 'way/704']) {
      expect(document.getElementById(`barrier-free-card-${id}`)).toBeNull()
    }
  })

  it('リセットで tactile も all に戻り全件が表示される', async () => {
    const log = []
    render(<Harness preActions={bfMobileActions(BF_TACTILE_RESULTS)} log={log} />)
    openFilters()

    fireEvent.change(screen.getByRole('combobox', { name: '点字ブロック' }), { target: { value: 'yes' } })

    fireEvent.click(screen.getByRole('button', { name: '条件をリセット' }))
    expect(log.some((a) => a.type === 'SET_RESULT_FILTERS' && a.payload.tactile === 'all')).toBe(true)
    await waitFor(() => {
      expect(screen.getByText(/全5件/)).toBeTruthy()
    })
  })
})

describe('MobileListTab: バリアフリー要素があるものだけチェックボックス', () => {
  const bfPlain705 = bfWayFixture(705, { highway: 'footway' }, null) // 単なる歩道
  const bfPlain706 = bfWayFixture(706, { highway: 'steps' }, null) // 階段
  const BF_ELEMENT_RESULTS = [bfTactileYes703, bfPlain705, bfPlain706, bfSoundNode, bfKerbFlush501]

  it('チェックボックスがフィルタバーに出る（初期はunchecked）', () => {
    render(<Harness preActions={bfMobileActions(BF_ELEMENT_RESULTS)} />)
    openFilters()
    const checkbox = screen.getByRole('checkbox', { name: 'バリアフリー要素があるものだけ' })
    expect(checkbox.checked).toBe(false)
  })

  it('チェックすると単なる歩道・階段が除外され、点字ブロック・信号・縁石は残る', () => {
    render(<Harness preActions={bfMobileActions(BF_ELEMENT_RESULTS)} />)
    openFilters()

    fireEvent.click(screen.getByRole('checkbox', { name: 'バリアフリー要素があるものだけ' }))

    expect(cardOf('way/703')).toBeTruthy()
    expect(cardOf('node/305')).toBeTruthy()
    expect(cardOf('node/501')).toBeTruthy()
    expect(screen.queryByText('way/705')).toBeNull()
    expect(screen.queryByText('way/706')).toBeNull()
    expect(screen.getByText(/5件中、3件を表示/)).toBeTruthy()
  })

  it('リセットで bfOnly も false に戻る', () => {
    const log = []
    render(<Harness preActions={bfMobileActions(BF_ELEMENT_RESULTS)} log={log} />)
    openFilters()

    fireEvent.click(screen.getByRole('checkbox', { name: 'バリアフリー要素があるものだけ' }))
    fireEvent.click(screen.getByRole('button', { name: '条件をリセット' }))
    expect(log.some((a) => a.type === 'SET_RESULT_FILTERS' && a.payload.bfOnly === false)).toBe(true)
  })
})

describe('MobileListTab: 点字ブロック・bfOnly は施設一覧に影響しない', () => {
  it('POI一覧のフィルタバーに「点字ブロック」セレクトとチェックボックスは存在しない', () => {
    render(<Harness preActions={[
      { type: 'SET_RESULTS', payload: CUISINE_RESULTS },
      { type: 'SET_STATUS', payload: 'success' }
    ]} />)
    expect(screen.queryByRole('combobox', { name: '点字ブロック' })).toBeNull()
    expect(screen.queryByRole('checkbox', { name: 'バリアフリー要素があるものだけ' })).toBeNull()
  })

  it('stale な bfOnly / tactile でも施設一覧の結果は除外されない', () => {
    render(<Harness preActions={[
      { type: 'SET_RESULTS', payload: CUISINE_RESULTS },
      { type: 'SET_STATUS', payload: 'success' },
      { type: 'SET_RESULT_FILTERS', payload: { bfOnly: true, tactile: 'yes' } }
    ]} />)
    // poiFilters が bfOnly / tactile を既定値に固定するため全3件表示される
    expect(screen.getByText('全3件')).toBeTruthy()
  })
})

// (registration-sync-flow-review) 一覧タブからの同期（公開地図へ反映）。
// スクラップブック画面（MemochoSection）と同じボタン・確認パネル・表記を使う。
describe('MobileListTab: 公開地図へ反映（同期）', () => {
  const preActions = [
    { type: 'SET_RESULTS', payload: [cafeWithWeb, park] },
    { type: 'SET_STATUS', payload: 'success' },
  ]

  beforeEach(() => {
    localStorage.clear()
    resetRegistrationBookStore()
    resetMemochoStore()
    resetScrapbooksStore()
    resetUnsyncedState()
  })

  afterEach(() => {
    localStorage.clear()
    resetRegistrationBookStore()
    resetMemochoStore()
    resetScrapbooksStore()
    resetUnsyncedState()
  })

  it('検索結果の登録冊子行には同期ボタンを表示しない', () => {
    localStorage.setItem(SCRAPBOOKS_STORAGE_KEY, JSON.stringify([
      { id: 'pub', name: '公開冊子', public: true },
    ]))
    render(<Harness preActions={preActions} />)
    expect(screen.getByRole('button', { name: '条件（絞り込み）' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /同期/ })).toBeNull()
  })

  it('公開中の冊子を登録冊子にすると、セレクトボタンに「公開」バッジが出る', () => {
    localStorage.setItem(SCRAPBOOKS_STORAGE_KEY, JSON.stringify([
      { id: 'pub', name: '公開冊子', public: true },
    ]))
    localStorage.setItem(REGISTRATION_BOOK_STORAGE_KEY, 'pub')
    render(<Harness preActions={preActions} />)
    const picker = screen.getByRole('button', { name: '登録冊子：公開冊子' })
    expect(picker.textContent).toContain('公開')
    expect(picker.textContent).not.toContain('🌐')
  })

  it('公開冊子への保存では「公開地図へ反映」の案内がトーストに出る', () => {
    localStorage.setItem(SCRAPBOOKS_STORAGE_KEY, JSON.stringify([
      { id: 'pub', name: '公開冊子', public: true },
    ]))
    localStorage.setItem(REGISTRATION_BOOK_STORAGE_KEY, 'pub')
    resetRegistrationBookStore()
    render(<Harness preActions={preActions} />)
    registerResult()
    expect(screen.getByText(/『公開冊子』に登録しました。「同期」で公開マップに反映できます/)).toBeTruthy()
  })

  it('非公開冊子への保存では公開マップに反映されないことがトーストで伝わる', () => {
    localStorage.setItem(SCRAPBOOKS_STORAGE_KEY, JSON.stringify([
      { id: 'secret', name: '非公開冊子' },
    ]))
    localStorage.setItem(REGISTRATION_BOOK_STORAGE_KEY, 'secret')
    resetRegistrationBookStore()
    render(<Harness preActions={preActions} />)
    registerResult()
    expect(screen.getByText(/『非公開冊子』に登録しました。非公開の冊子なので公開マップには反映されません/)).toBeTruthy()
  })
})

describe('MobileListTab: 歩道ウェイの束ね表示 (#bf-way-bundle)', () => {
  // 端点がつながるウェイ群（共有端点 [135.51, 34.5]）
  function bfChainWay(id, geometry, tags = { highway: 'footway', tactile_paving: 'yes' }, name = null) {
    return {
      type: 'way',
      id,
      name,
      lat: geometry[0][1],
      lon: geometry[0][0],
      tags: name ? { ...tags, name } : tags,
      osmId: `way/${id}`,
      bf: {
        kind: 'way',
        tactile: tags.tactile_paving ?? null,
        lengthM: 60,
        kerb: null,
        hasSound: false,
        hasVibration: false,
        geometry
      }
    }
  }
  const chainA = bfChainWay(901, [[135.5, 34.5], [135.51, 34.5]])
  const chainB = bfChainWay(902, [[135.51, 34.5], [135.52, 34.5]], undefined, '中央通り歩道')
  // 束ねカードのID: bundle.wayIds の順（入力順）
  const bundleCardOf = (...wayIds) =>
    document.getElementById(`barrier-free-bundle-card-${wayIds.join(',')}`)

  beforeEach(() => {
    localStorage.removeItem(MEMOCHO_STORAGE_KEY)
    resetMemochoStore()
  })
  afterEach(() => {
    localStorage.removeItem(MEMOCHO_STORAGE_KEY)
    resetMemochoStore()
  })

  it('端点がつながるウェイは1枚の束ねカードになり、種別名・区間数・合計延長を出す', () => {
    render(<Harness preActions={bfMobileActions([chainA, chainB])} />)

    // 元のウェイ個別カードは出ない（1枚に束ねられる）
    expect(cardOf('way/901')).toBeNull()
    expect(cardOf('way/902')).toBeNull()
    const card = bundleCardOf('way/901', 'way/902')
    expect(card).toBeTruthy()
    // 表示項目: 種別名・区間数・合計延長
    expect(within(card).getByText('中央通り歩道')).toBeTruthy()
    expect(within(card).getByText('歩道')).toBeTruthy()
    expect(within(card).getByText('2区間')).toBeTruthy()
    expect(within(card).getByText('合計 120 m')).toBeTruthy()
  })

  it('束ねキー（tactile_paving）が違うウェイは束ねない', () => {
    const other = bfChainWay(903, [[135.51, 34.5], [135.52, 34.5]], { highway: 'footway', tactile_paving: 'no' })
    render(<Harness preActions={bfMobileActions([chainA, chainB, other])} />)

    const card = bundleCardOf('way/901', 'way/902')
    expect(card).toBeTruthy()
    // tactile_paving=no の way/903 は別グループ（単独カードのまま）
    expect(cardOf('way/903')).toBeTruthy()
    expect(within(card).getByText('2区間')).toBeTruthy()
  })

  it('選択中は束ねた歩道の区間を個別に選び、選択分だけ保存できる', () => {
    render(<Harness preActions={bfMobileActions([chainA, chainB])} />)
    const bundleCard = within(bundleCardOf('way/901', 'way/902'))
    fireEvent.click(bundleCard.getByText('区間ごとに選択'))
    fireEvent.click(bundleCard.getByRole('checkbox', { name: '区間 2（way/902）' }))
    expect(bundleCard.getByRole('checkbox', { name: /全区間を選ぶ/ }).indeterminate).toBe(true)
    expect(screen.getByText('1件選択中')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /^\d+件を登録$/ }))
    expect(loadMemocho().map(item => item.id)).toEqual([902])
  })

  it('束ねカードには個別の登録・削除ボタンを表示しない', () => {
    render(<Harness preActions={bfMobileActions([chainA, chainB])} />)
    const card = bundleCardOf('way/901', 'way/902')
    expect(within(card).queryByRole('button', { name: /スクラップブックに追加|スクラップブックから削除/ })).toBeNull()
  })

  it('束ねカードのタップで選択が切り替わり、再タップで解除される', () => {
    render(<Harness preActions={bfMobileActions([chainA, chainB])} />)

    const card = bundleCardOf('way/901', 'way/902')
    // 初期: 選択枠なし
    expect(card.className).not.toContain('ring-primary-500')
    // カード本体タップ（オーバーレイボタン経由）で選択
    fireEvent.click(within(card).getByRole('button', { name: /を地図で選択/ }))
    expect(bundleCardOf('way/901', 'way/902').className).toContain('ring-primary-500')
    // 再タップで解除
    fireEvent.click(within(bundleCardOf('way/901', 'way/902')).getByRole('button', { name: /を地図で選択/ }))
    expect(bundleCardOf('way/901', 'way/902').className).not.toContain('ring-primary-500')
  })

  it('1ウェイの束ね（単独）は従来どおり個別カードのまま', () => {
    const lone = bfChainWay(904, [[135.7, 34.7], [135.71, 34.7]])
    render(<Harness preActions={bfMobileActions([lone])} />)
    expect(cardOf('way/904')).toBeTruthy()
    expect(document.querySelector('[id^="barrier-free-bundle-card-"]')).toBeNull()
  })
})

describe('検索結果のスマートフォン用条件シート', () => {
  it('条件と件数を表示し、閉じても絞り込みを維持する', async () => {
    const originalMatchMedia = window.matchMedia
    window.matchMedia = (query) => ({ matches: query.includes('max-width'), addEventListener() {}, removeEventListener() {} })
    try {
      const cafe = { ...cafeWithWeb, tags: { ...cafeWithWeb.tags, internet_access: 'wlan', cuisine: 'coffee' } }
      render(<Harness preActions={[
        { type: 'SET_RESULTS', payload: [cafe, park] },
        { type: 'SET_STATUS', payload: 'success' },
      ]} />)
      const trigger = screen.getByRole('button', { name: '条件（絞り込み）' })
      fireEvent.click(trigger)
      const sheet = screen.getByRole('dialog', { name: '条件で絞り込む' })
      expect(trigger.getAttribute('aria-expanded')).toBe('true')
      expect(document.activeElement).toBe(within(sheet).getByRole('button', { name: '条件を閉じる' }))
      fireEvent.click(within(sheet).getByRole('checkbox', { name: 'Wi-Fi' }))
      await waitFor(() => expect(within(sheet).getByRole('button', { name: '1件を表示' })).toBeTruthy())
      fireEvent.click(within(sheet).getByRole('button', { name: '1件を表示' }))
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(document.activeElement).toBe(trigger)
      expect(screen.getByText('カフェA')).toBeTruthy()
      expect(screen.queryByText('中央公園')).toBeNull()
      expect(trigger.getAttribute('aria-description')).toBe('絞り込み条件を適用中')
      fireEvent.click(trigger)
      const reopened = screen.getByRole('dialog', { name: '条件で絞り込む' })
      expect(within(reopened).getByRole('checkbox', { name: 'Wi-Fi' }).checked).toBe(true)
      const category = within(reopened).getByRole('button', { name: '種別で絞り込む' })
      fireEvent.click(category)
      let categoryPanel = within(reopened).getByRole('group', { name: '種別の選択肢' })
      expect(categoryPanel.closest('.workspace-inline-panel')).toBeTruthy()
      const genre = within(reopened).getByRole('button', { name: 'ジャンルで絞り込む' })
      fireEvent.pointerDown(genre)
      fireEvent.click(genre)
      expect(within(reopened).getByRole('group', { name: 'ジャンルの選択肢' })).toBeTruthy()
      expect(within(reopened).queryByRole('group', { name: '種別の選択肢' })).toBeNull()
      fireEvent.pointerDown(category)
      fireEvent.click(category)
      categoryPanel = within(reopened).getByRole('group', { name: '種別の選択肢' })
      // パネル先頭の × を押すと閉じ、元の絞り込み画面（ボタン行）に戻る
      expect(within(categoryPanel).getByText('種別')).toBeTruthy()
      fireEvent.click(within(categoryPanel).getByRole('button', { name: '種別を閉じる' }))
      expect(within(reopened).queryByRole('group', { name: '種別の選択肢' })).toBeNull()
      expect(within(reopened).getByRole('button', { name: '種別で絞り込む' })).toBeTruthy()
      fireEvent.click(category)
      categoryPanel = within(reopened).getByRole('group', { name: '種別の選択肢' })
      const cafeOption = within(categoryPanel).getByRole('checkbox', { name: '喫茶店（1件）' })
      fireEvent.pointerDown(cafeOption)
      fireEvent.click(cafeOption)
      expect(within(reopened).getByRole('group', { name: '種別の選択肢' })).toBeTruthy()
      await waitFor(() => expect(within(reopened).getByRole('button', { name: '0件を表示' })).toBeTruthy())
      fireEvent.keyDown(category, { key: 'Escape' })
      expect(screen.getByRole('dialog', { name: '条件で絞り込む' })).toBeTruthy()
      expect(category.getAttribute('aria-expanded')).toBe('false')
      fireEvent.keyDown(reopened, { key: 'Escape' })
      expect(screen.queryByRole('dialog')).toBeNull()
      fireEvent.click(trigger)
      fireEvent.click(screen.getByRole('dialog', { name: '条件で絞り込む' }).parentElement)
      expect(screen.queryByRole('dialog')).toBeNull()
    } finally {
      window.matchMedia = originalMatchMedia
    }
  })
})


describe('検索結果からの手動施設追加', () => {
  beforeEach(() => {
    sessionStorage.clear()
    localStorage.clear()
    resetMemochoStore()
    resetScrapbooksStore()
    resetRegistrationBookStore()
  })
  afterEach(() => sessionStorage.clear())

  async function addPending() {
    fireEvent.click(screen.getByRole('button', { name: '施設を追加' }))
    const next = screen.getByRole('button', { name: 'この位置で次へ' })
    await waitFor(() => expect(next.disabled).toBe(false))
    fireEvent.click(next)
    fireEvent.change(screen.getByLabelText(/名称/), { target: { value: '登録待ち喫茶' } })
    fireEvent.change(screen.getByLabelText(/種別/), { target: { value: 'cafe' } })
    expect(screen.queryByLabelText('登録先冊子')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '検索結果に追加' }))
  }

  it('一括登録まで冊子とギルドに送らず、保存成功時に送信する', async () => {
    render(<Harness preActions={[
      { type: 'SET_RESULTS', payload: [cafeWithWeb] },
      { type: 'SET_STATUS', payload: 'success' },
    ]} />)
    await addPending()
    expect(screen.getByText('登録待ち喫茶')).toBeTruthy()
    expect(loadMemocho()).toHaveLength(0)
    expect(mockGuild.submit).not.toHaveBeenCalled()
    expect(screen.getByText('1件選択中')).toBeTruthy()
    fireEvent.click(within(document.getElementById('facility-card-node/1')).getByRole('checkbox'))
    chooseRegistrationBook('デフォルト')
    fireEvent.click(screen.getByRole('button', { name: '2件を登録' }))
    expect(loadMemocho()).toHaveLength(2)
    const savedLocal = loadMemocho().find(item => item.type === 'local')
    expect(savedLocal).toMatchObject({ type: 'local', name: '登録待ち喫茶', bookId: 'default' })
    expect(loadMemocho().find(item => item.type === 'node')).toBeTruthy()
    expect(mockGuild.submit).toHaveBeenCalledTimes(1)
    expect(mockGuild.submit.mock.calls[0][0].id).toBe(savedLocal.id)
    expect(sessionStorage.getItem('machi-pending-facilities-v1')).toBeNull()
  })

  it('登録待ちは同じタブで復元でき、登録せず取り除ける', async () => {
    const view = render(<Harness preActions={[{ type: 'SET_STATUS', payload: 'success' }]} />)
    await addPending()
    view.unmount()
    render(<Harness />)
    expect(screen.getByText('登録待ち喫茶')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '登録待ちから除く' }))
    expect(screen.queryByText('登録待ち喫茶')).toBeNull()
    expect(loadMemocho()).toHaveLength(0)
    expect(mockGuild.submit).not.toHaveBeenCalled()
    expect(sessionStorage.getItem('machi-pending-facilities-v1')).toBeNull()
  })

  it('冊子の保存に失敗したら登録待ちと選択を残し、ギルドへ送らない', async () => {
    render(<Harness preActions={[{ type: 'SET_STATUS', payload: 'success' }]} />)
    await addPending()
    chooseRegistrationBook('デフォルト')
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
      if (key === MEMOCHO_STORAGE_KEY) throw new Error('storage full')
    })
    try {
      fireEvent.click(screen.getByRole('button', { name: '1件を登録' }))
      expect(screen.getByText(/保存できませんでした/)).toBeTruthy()
      expect(screen.getByText('登録待ち喫茶')).toBeTruthy()
      expect(screen.getByText('1件選択中')).toBeTruthy()
      expect(mockGuild.submit).not.toHaveBeenCalled()
    } finally { spy.mockRestore() }
  })
})

describe('自治体境界の取得に失敗した検索結果', () => {
  it('周辺自治体の施設が含まれる可能性を表示する', () => {
    render(<Harness preActions={[
      { type: 'SET_RESULTS', payload: [] },
      { type: 'SET_FETCH_META', payload: { boundaryUnavailable: true } },
      { type: 'SET_STATUS', payload: 'success' }
    ]} />)
    expect(screen.getByText(/周辺の自治体の施設が含まれる場合があります/)).toBeTruthy()
  })
})

describe('検索結果の段階表示', () => {
  it('初回は100件を描画し、スクロールで続きを表示し、全件選択は全結果を対象にする', () => {
    vi.stubGlobal('IntersectionObserver', undefined)
    const rows = Array.from({ length: 205 }, (_, i) => ({ type: 'node', id: i + 1, name: `施設${i + 1}`, tags: { name: `施設${i + 1}`, amenity: 'cafe' } }))
    render(<Harness preActions={[{ type: 'SET_RESULTS', payload: rows }, { type: 'SET_STATUS', payload: 'success' }]} />)
    expect(document.querySelectorAll('[id^="facility-card-node/"]')).toHaveLength(100)
    fireEvent.click(screen.getByRole('button', { name: '全て選択' }))
    expect(screen.getByText('205件選択中')).toBeTruthy()
    fireEvent.scroll(document.querySelector('.search-results-facility-list'))
    expect(document.querySelectorAll('[id^="facility-card-node/"]')).toHaveLength(200)
    fireEvent.scroll(document.querySelector('.search-results-facility-list'))
    expect(document.querySelectorAll('[id^="facility-card-node/"]')).toHaveLength(205)
    expect(screen.queryByRole('button', { name: /続きを表示/ })).toBeNull()
    vi.unstubAllGlobals()
  })
})

describe('検索結果が0件の場合の登録冊子', () => {
  it('冊子の選択欄を表示し、冊子を選べる', () => {
    localStorage.removeItem(REGISTRATION_BOOK_STORAGE_KEY)
    resetRegistrationBookStore()
    render(<Harness preActions={[
      { type: 'SET_RESULTS', payload: [], searchArea: { type: 'Polygon', coordinates: [[[135, 34], [136, 34], [136, 35], [135, 34]]] } },
      { type: 'SET_STATUS', payload: 'success' },
    ]} />)
    expect(screen.getByText('見つかりませんでした。')).toBeTruthy()
    chooseRegistrationBook('デフォルト')
    expect(screen.getByRole('button', { name: '登録冊子：デフォルト' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'マップ' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '条件（絞り込み）' })).toBeNull()
  })
})

describe('半径検索で0件の場合', () => {
  it('5kmで0件なら検索半径と10kmへの拡大ボタンを表示する', () => {
    const bbox = { south: 34, west: 135, north: 35, east: 136, around: { lat: 34.5, lon: 135.5, radiusM: 5000 } }
    const criteria = { bbox, query: 'query', rebuildQuery: () => 'query' }
    render(<Harness preActions={[
      { type: 'SET_RESULTS', payload: [], searchCriteria: criteria },
      { type: 'SET_FETCH_META', payload: { searchRadiusM: 5000 } },
      { type: 'SET_STATUS', payload: 'success' },
    ]} />)
    expect(screen.getByText('検索範囲：半径5km')).toBeTruthy()
    expect(screen.getByText('半径5km以内には見つかりませんでした。')).toBeTruthy()
    expect(screen.getByRole('button', { name: '10kmまで広げる' })).toBeTruthy()
  })
})
