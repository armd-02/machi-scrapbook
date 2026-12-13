// @vitest-environment jsdom
/**
 * (top) モバイル「検索」タブ 一般向けトップ表示: 「場所の指定」セクション（タブ化）テスト
 *
 * 説明（QuickTopIntro）のすぐ下・地図（mapBlock）の上に配置されたセクションの検証:
 * - 見出し行の位置に「地名・施設から探す」/「都道府県から探す」/「地図で検索」の3タブを横並びで配置。
 *   既定は「地名・施設から探す」タブが選択済みで、その中身（場所入力: QuickTopPlaceInput）は
 *   従来どおり描画される
 * - 「都道府県から探す」タブに切替すると、MunicipalitySearch と「検索する」が表示される
 * - 「地図で検索」タブに切替すると、AreaCard（確定場所のみ表示）が表示される。検索は
 *   タイル下の「この範囲で検索」ボタンで実行され、地図の表示範囲（liveBounds）で検索される
 * - 「都道府県から探す」タブの市区町村選択→「検索する」で、自治体モードの検索が実行される
 *   （#47 パターン: 状態スナップショット → buildSearchCriteria → search()）。
 *   クエリに市区町村のBBOXが含まれ、成功時に一覧タブへ自動切替（既存の挙動）
 *
 * MapLibre GLはWebGLが必要でjsdomでは初期化できないためモジュール全体をモックする
 * （mobileLayout.test.jsx と同じパターン。vi.mockファクトリはファイル先頭にホイスされる
 * ため、共通モックは動的importで参照する）。
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react'
import App from '../../../App'
import { clearCache } from '../../../utils/overpass'

const mockState = vi.hoisted(() => ({ api: null }))
vi.mock('maplibre-gl', async () => {
  const mod = await import('../../../test/maplibreMock')
  mockState.api = mod.createMapLibreMock()
  return mockState.api
})

// ===== テスト用データ（mobileLayout.test.jsx と同じfixture） =====
const MUNI_DATA = {
  municipalities: [
    { code: '271000', prefCode: '27', prefecture: '大阪府', name: '東大阪市', adminLevel: 8, bbox: { south: 34.56, west: 135.34, north: 34.72, east: 135.52 } },
    { code: '27109', prefCode: '27', prefecture: '大阪府', name: '大阪市', adminLevel: 7, bbox: { south: 34.56, west: 135.34, north: 34.72, east: 135.52 }, displayName: '大阪市（都府県）' },
    { code: '27102', prefCode: '27', prefecture: '大阪府', name: '大阪市北区', adminLevel: 8, bbox: { south: 34.78051, west: 135.47011, north: 34.79045, east: 135.50012 } },
    { code: '27103', prefCode: '27', prefecture: '大阪府', name: '大阪市中央区', adminLevel: 8, bbox: { south: 34.66000, west: 135.47000, north: 34.69000, east: 135.50000 } },
  ]
}

const OVERPASS_ELEMENTS = [
  { type: 'node', id: 1001, lat: 34.695, lon: 135.495, tags: { name: 'テスト珈琲店', amenity: 'cafe', cuisine: 'coffee' } },
  { type: 'node', id: 1002, lat: 34.7, lon: 135.5, tags: { name: 'ラーメン屋テスト', amenity: 'restaurant', cuisine: 'ramen' } },
  { type: 'way', id: 2001, center: { lat: 34.705, lon: 135.505 }, tags: { name: 'テスト書店', shop: 'books' } },
]

// Nominatim応答行（「梅田」の単一候補）。確定場所（bboxSource: geocode）の
// 設定を検証するためのフィクスチャ
const UEDA_ROW = {
  lat: '34.700000',
  lon: '135.500000',
  display_name: '大阪府大阪市北区梅田1丁目',
  name: '梅田',
  type: 'suburb',
  boundingbox: ['34.69', '34.71', '135.49', '135.51'],
  address: { state: '大阪府', county: '北区', city: '大阪市' },
}

// ===== フック =====
let overpassCalls = []

beforeEach(() => {
  // モバイルビューポート（幅 < 1024px）として固定
  window.matchMedia = (query) => ({
    matches: true,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })
  if (mockState.api) mockState.api.resetState()
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  // Geolocation API のモック（jsdom には実装が無い）。現在位置は固定値（34.7, 135.5）
  Object.defineProperty(navigator, 'geolocation', {
    configurable: true,
    value: {
      getCurrentPosition: (ok) => {
        setTimeout(() => ok({ coords: { latitude: 34.7, longitude: 135.5 } }), 0)
      },
      watchPosition: () => 0,
      clearWatch: () => {},
    },
  })
  overpassCalls = []

  const mockFetch = vi.fn(async (url, options = {}) => {
    const u = String(url)
    if (u.includes('municipalities.json')) {
      return { ok: true, status: 200, headers: new Map(), json: async () => MUNI_DATA }
    }
    if (u.includes('nominatim')) {
      return {
        ok: true,
        status: 200,
        headers: new Map(),
        json: async () => [UEDA_ROW],
      }
    }
    if (u.includes('interpreter') || u.includes('sakura') || u.includes('overpass')) {
      const body = options.body || ''
      const q = new URLSearchParams(body).get('data') || body
      overpassCalls.push(q)
      // 地名検索の補完（全国名前検索: nwr["name"~ を含む）は、このファイルの
      // 施設要素（OVERPASS_ELEMENTS）は名前検索と無関係なので常に空を返す
      if (q.includes('nwr["name"~')) {
        return {
          ok: true,
          status: 200,
          headers: new Map(),
          json: async () => ({ version: 0.6, generator: 'Overpass API', osm3s: {}, elements: [] }),
        }
      }
      return {
        ok: true,
        status: 200,
        headers: new Map(),
        json: async () => ({ version: 0.6, generator: 'Overpass API', osm3s: {}, elements: OVERPASS_ELEMENTS }),
      }
    }
    return { ok: false, status: 404, headers: new Map(), json: async () => ({}) }
  })
  vi.spyOn(globalThis, 'fetch').mockImplementation(mockFetch)
  clearCache()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  window.history.replaceState(null, '', '/')
})

function renderApp() {
  window.history.replaceState(null, '', '/')
  return render(<App />)
}

// 「場所の指定」セクション（<section aria-label="場所の指定">）。(#161) 「都道府県から探す」から
// 3タブ（地名・施設から探す / 都道府県から探す / 地図で検索）に拡張
function getSection() {
  return screen.getByRole('region', { name: '場所の指定' })
}

// タブボタン（「地名・施設から探す」/「都道府県から探す」/「地図で検索」）
function getTab(section, name) {
  return within(section).getByRole('tab', { name })
}

// (#59) 地名入力欄（検索タブ側）。その他タブにも同じ入力欄が描画されるため
// getByPlaceholderText（DOMベース、hidden を無視）では2件一致する。「どこで探すか」
// セクション（role=region、hidden を無視しない）にスコープして取得する。
function getPlaceInput() {
  return within(screen.getByRole('region', { name: 'どこで探すか' })).getByPlaceholderText('地名・駅名（例: 大阪駅）')
}

// (#59) 検索タブの根コンテナ。その他タブにも同じブロック（map-block など）が
// 描画されるため、getByTestId は2件一致する。検索タブにスコープして取得する。
const searchTab = () => screen.getByTestId('mobile-search-tab')

// 下部ナビのタブボタン群
function navButtons() {
  return within(screen.getByRole('navigation', { name: 'モバイルナビゲーション' }))
}

const IT_TIMEOUT = 15000

describe('(top) 「場所の指定」セクション（モバイル検索タブトップ表示）', () => {
  it('並び順: 説明 → 「場所の指定」セクション（地名入力を含む）→ 地図 → 目的タイル', () => {
    const { container } = renderApp()

    // a が b より文書順で先である（DOCUMENT_POSITION_FOLLOWING ビット）
    const precedes = (a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0

    const heading = screen.getByText('まちを探す。集める。共有する。')
    const muniSec = getSection()
    // (#161) 場所入力（「どこで探すか」）は「地名・施設から探す」タブの中身としてセクション内に含まれる
    const placeSec = screen.getByRole('region', { name: 'どこで探すか' })
    // 地図ブロック: 高さドラッグハンドル（モバイルトップ画面で唯一の h-7・bg-primary-50・border-t 組み合わせ）の親要素
    const handle = container.querySelector('div[class*="h-7"][class*="bg-primary-50"][class*="border-t"]')
    expect(handle).toBeTruthy()
    const mapBlock = handle.parentElement
    const tilesSec = screen.getByRole('region', { name: '目的から探す' })

    expect(precedes(heading, muniSec)).toBe(true) // 説明 → セクション
    expect(muniSec.contains(placeSec)).toBe(true) // セクション内に地名入力（地名・施設タブの中身）
    expect(precedes(muniSec, mapBlock)).toBe(true) // セクション → 地図
    expect(precedes(mapBlock, tilesSec)).toBe(true) // 地図 → 目的タイル
    // (ピースN) 共有ボタンは検索タブには置かれない（一覧タブの件数行へ移動）
    expect(screen.queryByRole('button', { name: /検索を共有/ })).toBeNull()
  })


  it('サジェストクリップ回避: セクションに overflow-hidden が無く、地図（mapBlock）より上側の重なり順を持つ', () => {
    renderApp()

    const section = getSection()

    // overflow-hidden が付くと、position:absolute な市区町村サジェスト一覧が
    // セクション下端で切れて地図の後ろに隠れる（実機で確認済みの不具合）。付いていないことを確認する
    expect(section.classList.contains('overflow-hidden')).toBe(false)

    // 地図との重なり順で負けないため、セクションは位置付け＋z-index を持つ
    // （mapBlock 側は position/z-index を持たない static・z-auto であることと合わせ、
    // 正の z-index が地図より上側を意味する）
    expect(section.className).toMatch(/(^|\s)relative(\s|$)/)
    expect(section.className).toMatch(/(^|\s)z-\d+(\s|$)/)

    // 見た目の角丸・影は維持される
    expect(section.classList.contains('rounded-xl')).toBe(true)
    expect(section.classList.contains('shadow-sm')).toBe(true)
  })

  it('既定: 「地名・施設から探す」タブが選択済みで中身が表示され、他のタブの中身は表示されない', async () => {
    renderApp()

    const section = getSection()
    const placeTab = getTab(section, '地名・施設から探す')
    const muniTab = getTab(section, '都道府県から探す')
    const mapAreaTab = getTab(section, '地図で検索')
    expect(placeTab.getAttribute('aria-selected')).toBe('true')
    expect(muniTab.getAttribute('aria-selected')).toBe('false')
    expect(mapAreaTab.getAttribute('aria-selected')).toBe('false')

    // 「地名・施設から探す」タブの中身: 場所入力（「どこで探すか」）が描画される
    expect(within(section).getByRole('region', { name: 'どこで探すか' })).toBeTruthy()

    // 「都道府県から探す」タブの中身（MunicipalitySearch）は表示されない
    expect(within(section).queryByText('どの県で探す？')).toBeNull()

    // 「地図で検索」タブの中身（検索ボタンは出さない）も表示されない
    expect(within(section).queryByRole('button', { name: '検索する' })).toBeNull()

    // 既存のトップ表示の要素は影響を受けていない
    expect(screen.getByRole('button', { name: '食べる' })).toBeTruthy()

    // (#xx) 検索ソース切替タブ（「地図から探す」/「自治体から探す」）は撤去済み。
    // トップ画面にも描画されない
    expect(screen.queryByRole('tab', { name: '自治体から探す' })).toBeNull()
    expect(screen.queryByRole('tab', { name: '地図から探す' })).toBeNull()
  })

  it('タブ切替: 「地図で検索」タブに切替するとタイル下のボタンが「この範囲で検索」になり、戻すと「都道府県から探す」の中身に戻る', async () => {
    renderApp()

    const section = getSection()

    // 既定: タイル下のボタンの文言は「指定した場所と種別で検索」
    expect(within(screen.getByRole('region', { name: '目的から探す' })).getByRole('button', { name: '指定した場所と種別で検索' })).toBeTruthy()

    // 「地図で検索」タブに切替
    fireEvent.click(getTab(section, '地図で検索'))
    expect(getTab(section, '地図で検索').getAttribute('aria-selected')).toBe('true')
    expect(getTab(section, '都道府県から探す').getAttribute('aria-selected')).toBe('false')

    // 中身が切り替わる: 「地図で検索」パネルには「検索する」ボタンが無い、MunicipalitySearch も非表示
    // （未確定時は AreaCard は何も描画しないためパネル自体も出ない）
    expect(within(section).queryByRole('button', { name: '検索する' })).toBeNull()
    expect(within(section).queryByText('どの県で探す？')).toBeNull()
    // タイル下のボタンの文言が「この範囲で検索」に変わる
    expect(within(screen.getByRole('region', { name: '目的から探す' })).getByRole('button', { name: 'この範囲で検索' })).toBeTruthy()

    // 「都道府県から探す」タブに戻す
    fireEvent.click(getTab(section, '都道府県から探す'))
    expect(getTab(section, '都道府県から探す').getAttribute('aria-selected')).toBe('true')
    await waitFor(() => {
      expect(within(section).getByText('どの県で探す？')).toBeTruthy()
    }, { timeout: 3000 })
  })

  it('タブ切替: 「地名・施設から探す」タブに切替すると場所入力が表示され、他タブでは非表示', async () => {
    renderApp()

    const section = getSection()

    // 既定で「地名・施設から探す」タブが選択済み（場所入力表示）
    expect(getTab(section, '地名・施設から探す').getAttribute('aria-selected')).toBe('true')
    expect(within(section).getByRole('region', { name: 'どこで探すか' })).toBeTruthy()

    // 「地図で検索」タブに切替すると場所入力が非表示になり、タイル下のボタンが「この範囲で検索」になる
    fireEvent.click(getTab(section, '地図で検索'))
    expect(within(section).queryByRole('region', { name: 'どこで探すか' })).toBeNull()
    expect(within(screen.getByRole('region', { name: '目的から探す' })).getByRole('button', { name: 'この範囲で検索' })).toBeTruthy()

    // 「地名・施設から探す」タブに戻すと場所入力が再表示される
    fireEvent.click(getTab(section, '地名・施設から探す'))
    expect(getTab(section, '地名・施設から探す').getAttribute('aria-selected')).toBe('true')
    expect(within(section).getByRole('region', { name: 'どこで探すか' })).toBeTruthy()
  })

  it('地図ブロックの表示: トップ表示では「地図で検索」タブ選択時だけ地図が表示される', async () => {
    renderApp()

    const section = getSection()
    const mapBlock = within(searchTab()).getByTestId('map-block')

    // 既定（「地名・施設から探す」タブ）では地図ブロックは非表示（#63 の挙動維持）
    expect(mapBlock.hasAttribute('hidden')).toBe(true)

    // 「地図で検索」タブに切替すると地図ブロックが表示される
    // （ユーザーは範囲を決めるために地図を見て動かす必要がある）
    fireEvent.click(getTab(section, '地図で検索'))
    expect(mapBlock.hasAttribute('hidden')).toBe(false)

    // 「都道府県から探す」タブに戻すと再び非表示になる
    fireEvent.click(getTab(section, '都道府県から探す'))
    expect(mapBlock.hasAttribute('hidden')).toBe(true)
  })

  it('市区町村選択→「検索する」: 自治体BBOXのPOIクエリが送出され、成功で一覧タブへ自動切替', async () => {
    renderApp()

    const section = getSection()
    // (#161) 既定は「地名・施設から探す」タブ。中身を調べると「都道府県から探す」タブに切替する
    fireEvent.click(getTab(section, '都道府県から探す'))

    // 都道府県選択（sr-only select フォールバック。既存テストと同一パターン）
    const prefSelect = await waitFor(() => {
      const sel = within(section).getByLabelText('どの県で探す？')
      expect(sel).toBeTruthy()
      return sel
    }, { timeout: 3000 })
    const prefOpt = [...prefSelect.querySelectorAll('option')].find((o) => o.textContent === '大阪府')
    expect(prefOpt).toBeTruthy()
    fireEvent.change(prefSelect, { target: { value: prefOpt.value } })

    // 市区町村入力→候補クリック（大阪市・都府県レベル）
    const munInput = await waitFor(() => {
      const i = within(section).getByLabelText('どの市区町村で探す？')
      expect(i).toBeTruthy()
      return i
    }, { timeout: 3000 })
    fireEvent.change(munInput, { target: { value: '大阪市' } })
    const munOpt = await waitFor(() => {
      const lb = within(section).getByRole('listbox')
      const opt = within(lb).getByRole('option', { name: '大阪市（都府県）' })
      return opt
    }, { timeout: 3000 })
    fireEvent.click(munOpt)

    // 市区町村選択で「検索する」が有効化される
    const searchBtn = within(section).getByRole('button', { name: '検索する' })
    await waitFor(() => {
      expect(searchBtn.hasAttribute('disabled')).toBe(false)
    }, { timeout: 3000 })
    fireEvent.click(searchBtn)

    // Overpassクエリに自治体BBOXが含まれる（カテゴリ未選択=POIタグ制約クエリ）
    await waitFor(() => {
      expect(overpassCalls).toHaveLength(1)
    }, { timeout: 8000 })
    const q = overpassCalls[0]
    expect(q).toContain('34.560000,135.340000,34.720000,135.520000')
    expect(q).toContain('amenity')
    expect(q).toContain('shop')

    // 検索成功で一覧タブへ自動切替され、結果が表示される（既存の挙動）
    await waitFor(() => {
      expect(navButtons().getByRole('button', { name: '検索結果' }).getAttribute('aria-current')).toBe('page')
    }, { timeout: 8000 })
    await waitFor(() => {
      expect(screen.getByText('3件の結果を取得しました')).toBeTruthy()
    }, { timeout: 8000 })
  }, IT_TIMEOUT)

  it('「地図で検索」: 確定した場所があっても地図の表示範囲（liveBounds）で検索される', async () => {
    renderApp()

    // 地名を入力して「地名検索」を押す（Nominatim結果を返す → 検索エリアが確定する: geocode）
    fireEvent.change(getPlaceInput(), { target: { value: '梅田' } })
    fireEvent.click(screen.getByRole('button', { name: '地名検索' }))

    // 検索エリアが設定される（確定場所: geocode）
    await waitFor(() => {
      expect(getPlaceInput().className).toContain('border-green-500')
    }, { timeout: 8000 })

    // 「地図で検索」タブに切替
    const section = getSection()
    fireEvent.click(getTab(section, '地図で検索'))

    // タイル下のボタン（「この範囲で検索」）を押す（地図の表示範囲で検索。確定場所を無視）
    fireEvent.click(within(screen.getByRole('region', { name: '目的から探す' })).getByRole('button', { name: 'この範囲で検索' }))

    // Overpassクエリに地図の表示範囲（mockのbbox）が含まれ、確定場所（梅田）は含まない
    //（地名検索中の全国名前検索（nwr["name"~）は除外して集計）
    await waitFor(() => {
      expect(overpassCalls.filter((q) => !q.includes('nwr["name"~'))).toHaveLength(1)
    }, { timeout: 8000 })
    const q = overpassCalls.find((q) => !q.includes('nwr["name"~'))
    expect(q).toContain('34.800000,135.400000,34.900000,135.600000')
    expect(q).not.toContain('34.690000,135.490000,34.710000,135.510000')

    // 検索成功で一覧タブへ自動切替される
    await waitFor(() => {
      expect(navButtons().getByRole('button', { name: '検索結果' }).getAttribute('aria-current')).toBe('page')
    }, { timeout: 8000 })
    // 地図の表示範囲（mockのbbox）内にはfixtureの施設がないため0件で、
    // 0件ガイダンス（EditPanel）が表示される
    await waitFor(() => {
      expect(screen.getByText(/検索結果が見つかりませんでした。この地域ではまだOpenStreetMapにデータが登録されていない可能性があります/)).toBeTruthy()
    }, { timeout: 8000 })
  }, IT_TIMEOUT)

  it('「地図で検索」: 種別未選択でもタイル下のボタンで検索でき、クエリに liveBounds が含まれ種別フィルタは入らない', async () => {
    renderApp()

    // 「地図で検索」タブに切替（種別タイルは未選択）
    const section = getSection()
    fireEvent.click(getTab(section, '地図で検索'))

    // タイル下の「この範囲で検索」を押す（種別未選択のまま）
    fireEvent.click(within(screen.getByRole('region', { name: '目的から探す' })).getByRole('button', { name: 'この範囲で検索' }))

    // Overpassクエリが発行される
    await waitFor(() => {
      expect(overpassCalls).toHaveLength(1)
    }, { timeout: 8000 })
    const q = overpassCalls[0]
    // liveBounds（mockのbbox）が含まれ、
    expect(q).toContain('34.800000,135.400000,34.900000,135.600000')
    // 種別が指定されていない: 要素フィルタ（[tag=value]）がクエリに存在しない
    expect(q).not.toMatch(/\[[a-zA-Z_]+=/)
  }, IT_TIMEOUT)
})
