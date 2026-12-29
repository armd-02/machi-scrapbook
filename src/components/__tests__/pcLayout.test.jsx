// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, within, waitFor, cleanup, act } from '@testing-library/react'
import App from '../../App'
import { useApp } from '../../context/AppContext'
import { MEMOCHO_STORAGE_KEY } from '../../utils/memocho'
import { resetMemochoStore } from '../../hooks/useMemocho'
import { getMapInstance } from '../../hooks/useMapRef'
import { clearCache } from '../../utils/overpass'

/**
 * (#72) PCレイアウト（幅 >= 1024px）: 2ペインレイアウトのテスト
 *
 * - 左ペイン（幅600px）: 縦 flex 列。上に「検索」（MobileSearchTab: 常にトップ表示）、
 *   下に下フッター（「検索結果」「スクラップブック」「その他」の3タブ。「一覧」ボタンは出さない）
 * - 右ペイン（残り幅）: 「一覧」（MobileListTab）／「スクラップブック」（MemochoSection）／
 *   「その他」（MobileOtherTab）の3種類。非表示は hidden で保持（アンマウントしない）
 * - ヘッダー・ステータスは全幅で常時表示。フッターは左ペインの列内に収まる
 * - 幅 <1024px では従来のモバイルシェル（MobileShell、4タブフッター）が表示される
 */

let mediaMatches = false // PC幅をデフォルトでシミュレート
let mediaListeners = [] // matchMedia 'change'リスナー（モックが保持）

// 検索結果のテストフィクスチャ（カフェ1件 + 他2件）
// 座標はモック地図の初期表示範囲（34.8,135.4,34.9,135.6）内に置く。
// 検索結果は表示範囲（bbox）で切り詰められる（filterByBbox）ため、
// 範囲外だと結果が0件になる。
const OVERPASS_ELEMENTS = [
  { type: 'node', id: 1, lat: 34.85, lon: 135.5, tags: { amenity: 'cafe', name: 'テスト珈琲店' } },
  { type: 'node', id: 2, lat: 34.86, lon: 135.51, tags: { amenity: 'restaurant', name: 'レストランA' } },
  { type: 'node', id: 3, lat: 34.87, lon: 135.52, tags: { shop: 'bakery', name: 'ベーカリーB' } }
]

// municipalities.json フィクスチャ（モバイル側テストと同一形式）
const MUNI_DATA = {
  count: 4,
  source: 'test-fixture',
  municipalities: [
    { name: '高槻市', code: '272078', prefecture: '大阪府', prefCode: '27', adminLevel: 8, osmId: 101, bbox: { south: 34.78051, west: 135.55719, north: 34.97667, east: 135.67264 }, displayName: '高槻市' },
    { name: '吹田市', code: '272051', prefecture: '大阪府', prefCode: '27', adminLevel: 8, osmId: 102, bbox: { south: 34.73111, west: 135.45811, north: 34.83111, east: 135.55811 }, displayName: '吹田市' },
    { name: '大阪市', code: '271004', prefecture: '大阪府', prefCode: '27', adminLevel: 7, osmId: 103, bbox: { south: 34.56, west: 135.34, north: 34.72, east: 135.52 }, displayName: '大阪市' },
    { name: '豊中市', code: '272035', prefecture: '大阪府', prefCode: '27', adminLevel: 8, osmId: 104, bbox: { south: 34.75, west: 135.4, north: 34.8, east: 135.47 }, displayName: '豊中市' }
  ]
}

// Overpassクエリを記録するfetchモック
const overpassCalls = []
const mockFetch = vi.fn(async (url, options) => {
  const u = String(url)
  if (u.includes('municipalities.json')) {
    return { ok: true, json: async () => MUNI_DATA }
  }
  if (u.includes('interpreter')) {
    const body = options?.body || ''
    const query = String(body).replace(/^data=/, '').replace(/\+/g, ' ')
    overpassCalls.push(decodeURIComponent(query))
    return {
      ok: true,
      status: 200,
      headers: new Map(),
      json: async () => ({ version: 0.6, elements: OVERPASS_ELEMENTS })
    }
  }
  return { ok: true, json: async () => ({}) }
})

// maplibre-glをモック（useMapRef経由でgetMapInstance()が使える）
// マーカークリックをシミュレートするため _lastClickPoint / _markerClickHandler を持つ
const mockState = vi.hoisted(() => ({ api: null }))
vi.mock('maplibre-gl', async () => {
  const mod = await import('../../test/maplibreMock')
  mockState.api = mod.createMapLibreMock()
  return mockState.api
})

// jsdomにResizeObserverがないためスタブ（MapViewが使用）
class MockResizeObserver { observe() {} unobserve() {} disconnect() {} }
global.ResizeObserver = MockResizeObserver

function setMediaMatches(v) {
  mediaMatches = v
}

function renderApp(query = '') {
  window.history.replaceState(null, '', query ? `?${query}` : '/')
  return render(<App />)
}

function fireMediaChange(mobile) {
  mediaMatches = mobile
  mediaListeners.forEach((cb) => cb({ matches: mobile }))
}

// ---- ヘルパー ----

const IT_TIMEOUT = 15000 // waitFor(5000ms)に余裕を持たせる

// 2ペインのペイン要素取得（data-testidベース）
function getLeftPane() {
  return document.querySelector('[data-testid="pc-left-pane"]')
}
function getRightPane() {
  return document.querySelector('[data-testid="pc-right-pane"]')
}
function getOtherPane() {
  return document.querySelector('[data-testid="pc-right-other"]')
}

function navButtons() {
  return within(screen.getByRole('navigation', { name: 'モバイルナビゲーション' }))
}
function clickTab(label) {
  fireEvent.click(navButtons().getByRole('button', { name: label }))
}
function tabIsCurrent(label) {
  return navButtons().getByRole('button', { name: label }).getAttribute('aria-current') === 'page'
}

// 地図モードで「この範囲で検索」を実行し、検索完了（Overpass発火+成功）を待つ
// （トップ表示: 「地図で検索」タブに切替後、地図表示範囲で検索）
async function runMapSearch() {
  fireEvent.click(screen.getByRole('tab', { name: '地図で検索' }))
  fireEvent.click(screen.getByRole('button', { name: 'この範囲で検索' }))
  await waitFor(() => expect(overpassCalls.length).toBeGreaterThanOrEqual(1), { timeout: 5000 })
  await waitFor(() => expect(tabIsCurrent('検索結果')).toBe(true), { timeout: 5000 })
}

// 右ペインの一覧でカテゴリ=カフェの検索結果（1件: テスト珈琲店）が表示されるのを待つ
async function expectRightListVisible() {
  await waitFor(() => {
    expect(within(getRightPane()).getByRole('heading', { name: 'テスト珈琲店' })).toBeTruthy()
  }, { timeout: 5000 })
}

beforeEach(() => {
  mediaMatches = false
  mediaListeners = []
  window.matchMedia = (query) => ({
    matches: mediaMatches,
    media: query,
    addEventListener: (type, cb) => {
      if (type === 'change') mediaListeners.push(cb)
    },
    removeEventListener: (type, cb) => {
      mediaListeners = mediaListeners.filter((l) => l !== cb)
    },
    addListener: () => {},
    removeListener: () => {}
  })
  // 検索・地理コード・municipalities.json などのfetchをモックする。
  // vi.restoreAllMocks()が afterEach で spy を回復するため毎テスト再インストールする
  vi.spyOn(globalThis, 'fetch').mockImplementation(mockFetch)
  // 同一クエリのOverpassレスポンスキャッシュをクリア（モバイルテストと同じ機構）。
  // クリアしないと、ファイル内の2件目以降の検索がキャッシュヒットしてfetchが呼ばれない
  clearCache()
  overpassCalls.length = 0
  localStorage.clear()
  resetMemochoStore()
  window.history.replaceState(null, '', '/')
  if (mockState.api) mockState.api.resetState()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

// スクラップブックのテストフィクスチャをlocalStorageに植える
function seedMemocho() {
  localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([
    {
      type: 'node', id: 999, name: 'メモ珈琲店',
      lat: 35.75, lon: 139.75,
      tags: { amenity: 'cafe', name: 'メモ珈琲店' },
      memo: '静かでいい店', addedAt: '2026-01-01T00:00:00.000Z'
    }
  ]))
}

describe('PC 2ペインレイアウト（幅 >= 1024px）', () => {
  it('検索成功で右ペインが自動的に一覧へ切替され、左ペインは検索のまま', async () => {
    renderApp()
    await runMapSearch()
    await expectRightListVisible()

    // 右ペイン: 一覧。モックはクエリ問わず3件返し、種別フィルタ（catFilter）は
    // 検索フォームのカテゴリをミラーしないため、全3件が表示される。
    expect(within(getRightPane()).getByText('全3件')).toBeTruthy()
    // 左ペイン: 検索（トップ表示）がそのまま（地図モードの検索ボタンが在席）
    expect(getLeftPane().hasAttribute('hidden')).toBe(false)
    expect(within(getLeftPane()).getByRole('button', { name: 'この範囲で検索' })).toBeTruthy()

    // フッターの active が「検索結果」へ（右ペインが一覧）
    expect(tabIsCurrent('検索結果')).toBe(true)
    expect(tabIsCurrent('スクラップブック')).toBe(false)
  }, IT_TIMEOUT)

  it('フッター「検索結果」「スクラップブック」で右ペインの内容が切替され、一覧フィルタ状態は保持される', async () => {
    renderApp()
    await runMapSearch()
    await expectRightListVisible()

    // (折りたたみフィルタバー) 一覧の絞り込みパネルを開いてから操作する
    fireEvent.click(within(getRightPane()).getByRole('button', { name: '条件（絞り込み）' }))

    // 一覧で名前フィルタを設定
    const nameInput = within(getRightPane()).getByPlaceholderText('名前・メモで絞り込む')
    fireEvent.change(nameInput, { target: { value: '珈琲' } })
    await waitFor(() => {
      expect(within(getRightPane()).getByText(/3件中、1件を表示/)).toBeTruthy()
    })

    // フッター「スクラップブック」→ 右ペインがスクラップブックへ
    clickTab('スクラップブック')
    await waitFor(() => {
      expect(within(getRightPane()).getByText('まだ登録がありません。検索結果で施設にチェックを入れ、画面下から登録できます。')).toBeTruthy()
    })
    expect(tabIsCurrent('スクラップブック')).toBe(true)
    expect(tabIsCurrent('検索結果')).toBe(false)
    // 一覧パネルはアンマウントされず hidden 属性で保持されている
    expect(document.querySelector('[data-testid="pc-right-list"]')).toBeTruthy()
    expect(document.querySelector('[data-testid="pc-right-list"]').hasAttribute('hidden')).toBe(true)

    // フッター「検索結果」→ 右ペインが一覧へ戻り、フィルタ状態が保持される
    clickTab('検索結果')
    await waitFor(() => {
      expect(within(getRightPane()).getByRole('heading', { name: 'テスト珈琲店' })).toBeTruthy()
    })
    expect(within(getRightPane()).getByPlaceholderText('名前・メモで絞り込む').value).toBe('珈琲')
    expect(tabIsCurrent('検索結果')).toBe(true)
  }, IT_TIMEOUT)

  it('検索結果の下から登録すると、右ペインに登録先のスクラップブックが開く', async () => {
    renderApp()
    await runMapSearch()
    await expectRightListVisible()
    const pane = within(getRightPane())
    fireEvent.click(pane.getByRole('button', { name: /^登録冊子：/ }))
    fireEvent.click(within(pane.getByRole('group', { name: '冊子一覧' })).getByRole('button', { name: 'デフォルト' }))
    fireEvent.click(pane.getByRole('checkbox', { name: /テスト珈琲店を登録対象に選ぶ/ }))
    fireEvent.click(pane.getByRole('button', { name: '1件を登録' }))

    await waitFor(() => expect(tabIsCurrent('スクラップブック')).toBe(true))
    expect(pane.getByRole('button', { name: 'スクラップブック：デフォルト' })).toBeTruthy()
    expect(pane.getByRole('heading', { name: 'テスト珈琲店' })).toBeTruthy()
    expect(pane.getByText(/1件を『デフォルト』に登録しました/)).toBeTruthy()
  }, IT_TIMEOUT)

  it('フッター「その他」: 右ペインに「その他」が表示され、左ペイン（検索＋フッター）は常時表示。フッター「検索結果」で右ペインの一覧へ', async () => {
    renderApp()
    await runMapSearch()
    await expectRightListVisible()

    const mapBefore = getMapInstance()
    expect(mapBefore).toBeTruthy()

    // フッター「その他」→ 右ペインに「その他」を表示。左ペインは常時表示
    clickTab('その他')
    await waitFor(() => {
      expect(getOtherPane().hasAttribute('hidden')).toBe(false)
    })
    expect(getLeftPane().hasAttribute('hidden')).toBe(false)
    expect(getRightPane().hasAttribute('hidden')).toBe(false)
    expect(tabIsCurrent('その他')).toBe(true)
    // 左ペインは常時表示（検索状態・地図が維持される）。
    // ※byRole系クエリはhiddenサブツリーを除外するため、テキスト照合で確認する
    expect(within(getLeftPane()).queryByText(/まちを探す。集める。共有する。/)).toBeTruthy()

    // フッター「検索結果」→ 右ペインが一覧へ（内容は直前のまま＝一覧）
    clickTab('検索結果')
    await waitFor(() => {
      expect(getOtherPane().hasAttribute('hidden')).toBe(true)
    })
    expect(getLeftPane().hasAttribute('hidden')).toBe(false)
    expect(getRightPane().hasAttribute('hidden')).toBe(false)
    // 右ペインは一覧のまま（結果カードが在席）
    expect(within(getRightPane()).getByRole('heading', { name: 'テスト珈琲店' })).toBeTruthy()
    expect(tabIsCurrent('検索結果')).toBe(true)
    expect(tabIsCurrent('その他')).toBe(false)

    // 地図インスタンスは同一（マウント維持）。左ペインは常時表示のため
    // 右ペイン切替で表示領域が変わらず、resize() は呼ばれない
    expect(getMapInstance()).toBe(mapBefore)
    expect(mapBefore._calls.some((c) => c.name === 'resize')).toBe(false)
  }, IT_TIMEOUT)

  it('ヘッダーのタイトルボタン: 一般トップ（右ペイン＝スクラップブック）へ戻り、左ペインの検索はそのまま', async () => {
    renderApp()
    await runMapSearch()
    await expectRightListVisible()

    // 一覧表示の状態からタイトルボタンをクリック
    fireEvent.click(screen.getByRole('button', { name: 'トップ画面に戻る' }))

    // 右ペイン: 一般トップ（メモ帳＝PCの既定のトップ表示）へ戻る
    await waitFor(() => {
      expect(document.querySelector('[data-testid="pc-right-memo"]').hasAttribute('hidden')).toBe(false)
    })
    // フッターの active は「スクラップブック」（右ペインがトップ）
    expect(tabIsCurrent('スクラップブック')).toBe(true)
    expect(tabIsCurrent('検索結果')).toBe(false)
    // 左ペイン: 検索（トップ表示）は常時表示のまま
    expect(getLeftPane().hasAttribute('hidden')).toBe(false)
    expect(within(getLeftPane()).getByText('まちを探す。集める。共有する。')).toBeTruthy()
  }, IT_TIMEOUT)

  it('左ペインの地図は地物を表示せず、クリックしても詳細シートが開かない', async () => {
    renderApp()
    await runMapSearch()
    await expectRightListVisible()

    // (#xx) 検索範囲の地図には地物レイヤ（point-circle・clusters）も
    // results ソースも存在しない
    const map = getMapInstance()
    expect(map._sources.has('results')).toBe(false)
    expect(map._layers.some((l) => l.id === 'point-circle' || l.id === 'clusters')).toBe(false)

    // 地図をクリックしても詳細シートは開かない
    act(() => {
      map.fire('click', { lngLat: { lat: 34.85, lng: 135.5 } })
    })
    expect(screen.queryByRole('dialog')).toBeNull()
  }, IT_TIMEOUT)

  it('スクラップブックと検索結果で施設を選ぶと、それぞれの地図が開く', async () => {
    seedMemocho()
    renderApp()

    fireEvent.click(within(getRightPane()).getByRole('button', { name: 'メモ珈琲店を地図で選択' }))
    expect(within(getRightPane()).getByRole('button', { name: '地図を閉じる' })).toBeTruthy()
    expect(document.getElementById('memocho-card-default/node/999').className).toContain('facility-card--selected')
    expect(screen.queryByRole('dialog')).toBeNull()

    // 検索結果の施設名を押すと、施設カードが選択される
    await runMapSearch()
    await expectRightListVisible()
    fireEvent.click(within(getRightPane()).getByRole('button', { name: 'テスト珈琲店を地図で選択' }))
    expect(document.getElementById('facility-card-node/1').className).toContain('facility-card--selected')
    expect(screen.queryByRole('dialog')).toBeNull()
  }, IT_TIMEOUT)
})

describe('matchMedia 変更でレイアウトが追従する', () => {
  it('PC(2ペイン) → モバイル(単一シェル) → PC(2ペイン) と切替される', async () => {
    setMediaMatches(false)
    renderApp()
    expect(getLeftPane()).toBeTruthy()

    // モバイルへ
    fireMediaChange(true)
    await waitFor(() => {
      expect(getLeftPane()).toBeNull()
    })
    expect(screen.getByText('まちを探す。集める。共有する。')).toBeTruthy()

    // PCへ
    fireMediaChange(false)
    await waitFor(() => {
      expect(getLeftPane()).toBeTruthy()
    })
    expect(getOtherPane()).toBeTruthy()
  })
})

describe('PC「その他」タブ機能（2ペインレイアウト下）', () => {
  // 一括照合は検索結果（state.results）と照合するため、先に検索が必要
  it('「店名→座標」CSV一括照合: 全幅で照合実行でき、結果とCSV出力ボタンが表示される', async () => {
    renderApp()
    await runMapSearch()

    clickTab('その他')
    fireEvent.click(screen.getByRole('tab', { name: '店名→座標' }))
    const other = getOtherPane()
    expect(other.hasAttribute('hidden')).toBe(false)
    expect(tabIsCurrent('その他')).toBe(true)

    // サブタブ「店名→座標」がデフォルトで有効
    expect(within(other).getByRole('tab', { name: '店名→座標' }).getAttribute('aria-selected')).toBe('true')

    // 施設名を入力 → 照合実行
    const textarea = within(other).getByRole('textbox', { name: '店名リスト（1行1件）' })
    fireEvent.change(textarea, { target: { value: 'テスト珈琲店' } })
    fireEvent.click(within(other).getByRole('button', { name: '照合実行' }))

    // 照合結果: 1件・完全一致は自動確定される（BatchMatchContext）ため「確認済 1」
    await waitFor(() => {
      expect(within(other).getByText(/確認済 1/)).toBeTruthy()
    })

    // CSV出力ボタン
    expect(within(other).getByRole('button', { name: /地図用CSV/ })).toBeTruthy()
    expect(within(other).getByRole('button', { name: '照合CSV' })).toBeTruthy()

    // フッター「検索結果」で2ペインレイアウトへ復帰でき、下フッターは常時表示される
    clickTab('検索結果')
    await waitFor(() => {
      expect(getLeftPane().hasAttribute('hidden')).toBe(false)
    })
    expect(screen.getByRole('navigation', { name: 'モバイルナビゲーション' })).toBeTruthy()
  }, IT_TIMEOUT)
})

describe('ヘッダーのハンバーガーメニュー', () => {
  it('画面を切り替えると、その画面の操作だけを表示する', () => {
    renderApp()
    clickTab('検索結果')
    const header = within(document.querySelector('header'))
    const openMenu = () => {
      fireEvent.click(header.getByRole('button', { name: 'メニュー' }))
      return within(screen.getByRole('menu'))
    }

    const searchMenu = openMenu()
    expect(searchMenu.getByRole('menuitem', { name: /^CSVで保存/ }).disabled).toBe(true)
    expect(searchMenu.getByRole('menuitem', { name: /GeoJSONで保存/ }).disabled).toBe(true)
    // 共通フッターの「管理画面」を含むので 3 項目
    expect(searchMenu.getAllByRole('menuitem')).toHaveLength(3)
    expect(searchMenu.getByRole('menuitem', { name: /管理画面/ })).toBeTruthy()

    clickTab('スクラップブック')
    expect(screen.queryByRole('menu')).toBeNull()
    const scrapbookMenu = openMenu()
    expect(scrapbookMenu.getByRole('menuitem', { name: /バックアップを読み込む/ })).toBeTruthy()
    expect(scrapbookMenu.queryByRole('menuitem', { name: /GeoJSONで保存/ })).toBeNull()

    clickTab('その他')
    expect(header.queryByRole('button', { name: 'メニュー' })).toBeNull()
    expect(screen.queryByRole('menu')).toBeNull()
  })
})
