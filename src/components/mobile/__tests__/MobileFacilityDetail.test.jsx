// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, within, cleanup, waitFor, act } from '@testing-library/react'
import MobileFacilityDetail from '../MobileFacilityDetail'
import { MEMOCHO_STORAGE_KEY } from '../../../utils/memocho'
import * as memocho from '../../../utils/memocho'
import { resetMemochoStore } from '../../../hooks/useMemocho'
import { SCRAPBOOKS_STORAGE_KEY } from '../../../utils/scrapbooks'
import { resetScrapbooksStore } from '../../../hooks/useScrapbooks'
import { REGISTRATION_BOOK_STORAGE_KEY, resetRegistrationBookStore } from '../../../hooks/useRegistrationBook'

/**
 * (#59) 施設詳細ボトムシート
 * - role="dialog" + aria-modal + 名称付きaria-label
 * - 施設名＋カテゴリチップ（facilityTypeLabel・カードと同じ見た目）
 * - 基本行はカードと同じラベル付き行の形式（住所/電話/営業時間/Webサイト）
 *   - 住所・営業時間は登録済みの情報のみ表示
 *   - 電話・Webサイトは常時表示。登録あればtel:リンク／外部リンク
 *     （target=_blank + rel=noopener）、なければ「-」
 * - カテゴリ別追加項目（keyInfoFor の items を基本4項目・wheelchair で除外）
 * - メール・FAX（登録時のみ）・SNSリンク（タグがある場合のみ）
 * - OSMリンク。タグ一覧（<details>折りたたみ）は廃止
 * - フッター: 「経路検索」（座標がある場合のみ）・「スクラップブックに追加」。「閉じる」は右上の✕ボタン
 * (#62)
 * - 座標がある場合、ヘッダーと情報エリアの間（スクロール領域の外）に位置マップ
 *   （MiniLocationMap）＋マーカーを表示。地図エリアは flex-1（最小高さ220px）で
 *   シート高さに応じて伸縮する。地図自体はインタラクティブ（パン/ピンチズーム可、
 *   回転・pitchは無効）
 * - 座標がない場合は地図エリア自体も非表示（その分情報エリアが広がる）
 * - 「地図で見る」ボタンは削除済み（シート内に位置マップが表示されるため不要）
 * 固定高さシート（h-[85dvh]）
 * - 2段階（half/full）シートと取っ手のドラッグ/タップ切替は廃止（実機フィードバック）
 * - 開いた時点で 85dvh の固定高さ。全項目（基本4項目・カテゴリ追加項目・メール/FAX・
 *   SNS・バリアフリー情報・座標・OSMリンク）を最初から表示する
 * - 取っ手のバーは撤去。シートは flex column: ヘッダー（auto）→ 地図エリア
 *   （座標がある場合のみ・flex-1・最小高さ220px・スクロール領域の外）→ 情報エリア
 *   （flex-1・overflow-y-auto）→ フッター（auto・常に最下部に固定）。地図自体は
 *   インタラクティブ（パン/ピンチズーム可・回転・pitch無効）
 * - 「本体地図で見る」導線（onShowOnMap）は廃止: 詳細内地図がインタラクティブに
 *   なったため不要。onShowOnMap prop・role=button ラッパー・「本体地図で見る」
 *   ラベルは削除済み
 */

// vi.mockファクトリはファイル先頭にホイスされるため、共通モックは動的importで参照。
const mockState = vi.hoisted(() => ({ api: null, wiki: null }))
vi.mock('maplibre-gl', async () => {
  const mod = await import('../../../test/maplibreMock')
  mockState.api = mod.createMapLibreMock()
  return mockState.api
})

// (#81) Wikipedia 概要取得のモック（タグ解釈・URL組み立ては実装のまま使う）
mockState.wiki = { summary: null, calls: [] }
vi.mock('../../../utils/wikipedia', async (importOriginal) => {
  const mod = await importOriginal()
  return {
    ...mod,
    fetchWikipediaSummary: (lang, title) => {
      mockState.wiki.calls.push({ lang, title })
      return Promise.resolve(mockState.wiki.summary)
    }
  }
})

beforeEach(() => {
  if (mockState.api) mockState.api.resetState()
  mockState.wiki.summary = null
  mockState.wiki.calls = []
  localStorage.clear()
  resetMemochoStore()
  resetScrapbooksStore()
  resetRegistrationBookStore()
})

afterEach(() => cleanup())

const FULL = {
  type: 'node', id: 1001, lat: 34.85, lon: 135.5,
  name: 'テスト珈琲店', // overpass.js が tags.name を上位に正規化した結果を模す
  tags: {
    name: 'テスト珈琲店', amenity: 'cafe', cuisine: 'coffee',
    'addr:city': '大阪市', 'addr:suburb': '梅田', 'addr:street': '1-1',
    phone: '+81-6-1234-5678', website: 'https://example.com/coffee',
  },
}

function renderDetail(result = FULL, props = {}) {
  return render(
    <MobileFacilityDetail
      detail={{ result }}
      onClose={props.onClose || vi.fn()}
    />
  )
}

describe('MobileFacilityDetail', () => {
  it('ボトムシートは role="dialog" + aria-modal で名称を付ける', () => {
    renderDetail()
    const dialog = screen.getByRole('dialog', { name: '施設詳細: テスト珈琲店' })
    expect(dialog.getAttribute('aria-modal')).toBe('true')
  })

  it('住所・電話・Webサイトがカードと同じラベル付き行で表示される', () => {
    renderDetail()
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText(/大阪市 梅田 1-1/)).toBeTruthy()

    // 電話: 電話ラベル付きのtel:リンク
    const phoneLink = within(dialog).getByRole('link', { name: /^電話/ })
    expect(phoneLink.getAttribute('href')).toBe('tel:+81-6-1234-5678')

    // Webサイト: Webサイトラベル付きの外部リンク（target=_blank + rel=noopener）
    const webLink = within(dialog).getByRole('link', { name: /^Webサイト/ })
    expect(webLink.getAttribute('href')).toBe('https://example.com/coffee')
    expect(webLink.getAttribute('target')).toBe('_blank')
    expect(webLink.getAttribute('rel')).toContain('noopener')
  })

  it('OSM ID・座標・OSMリンクが表示される（最初から表示される）', () => {
    renderDetail()
    const dialog = screen.getByRole('dialog')
    // OSM ID（type/id）はヘッダーに表示される
    expect(within(dialog).getByText('node/1001')).toBeTruthy()
    // 座標行・OSMリンクも最初から表示される（2段階廃止）
    expect(within(dialog).getByText(/34.85, 135.5/)).toBeTruthy()
    const osmLink = within(dialog).getByRole('link', { name: /OSMで見る/ })
    expect(osmLink.getAttribute('href')).toBe('https://www.openstreetmap.org/node/1001')
  })

  it('カテゴリ別の追加項目（keyInfoFor）は基本4項目を除外して表示される', () => {
    renderDetail() // cafe: cuisine が追加項目
    const dialog = screen.getByRole('dialog')
    // 基本4項目は基本行で1回のみ（追加項目に二重表示されない）
    expect(within(dialog).getAllByText(/📞 \+81-6-1234-5678/)).toHaveLength(1)
    expect(within(dialog).getAllByText(/大阪市 梅田 1-1/)).toHaveLength(1)
    // cafeプロファイルの追加項目 cuisine は最初から表示される（2段階廃止）
    expect(within(dialog).getByText('🍴 coffee')).toBeTruthy()
  })

  it('電話・Webサイトは未登録でも常時行を表示し「-」と表記する（リンクは生成しない）', () => {
    renderDetail({ type: 'node', id: 9, lat: 34.8, lon: 135.5, tags: { amenity: 'bench' } })
    const dialog = screen.getByRole('dialog')
    // 電話・Webサイト行は常時表示（未登録なら「-」）
    expect(within(dialog).getByText('電話')).toBeTruthy()
    expect(within(dialog).getByText('Webサイト')).toBeTruthy()
    expect(within(dialog).getAllByText('-')).toHaveLength(2)
    // 未登録なのでtel:リンク・外部リンクは出ない
    expect(within(dialog).queryByRole('link', { name: /^電話/ })).toBeNull()
    expect(within(dialog).queryByRole('link', { name: /^Webサイト/ })).toBeNull()
    // フッターは「経路検索」（座標があるため）、「閉じる」は右上の✕ボタン
    expect(within(dialog).getByRole('link', { name: /経路検索/ })).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: '閉じる' })).toBeTruthy()
  })

  it('座標がない要素では「経路検索」リンクが表示されず、閉じるボタンは表示される', () => {
    renderDetail({ type: 'node', id: 9, tags: { amenity: 'bench' } })
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).queryByRole('link', { name: /経路検索/ })).toBeNull()
    expect(within(dialog).queryByRole('link', { name: /iDで編集/ })).toBeNull()
    expect(within(dialog).getByRole('button', { name: '閉じる' })).toBeTruthy()
  })

  it('「閉じる」で onClose が呼ばれる', () => {
    const onClose = vi.fn()
    renderDetail(FULL, { onClose })
    const dialog = screen.getByRole('dialog')

    fireEvent.click(within(dialog).getByRole('button', { name: '閉じる' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('背景クリックで onClose が呼ばれる', () => {
    const onClose = vi.fn()
    renderDetail(FULL, { onClose })
    // 背景（presentation層のブラックオーバーレイ）
    const backdrop = document.querySelector('.bg-black\\/40')
    expect(backdrop).toBeTruthy()
    fireEvent.click(backdrop)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('営業時間・メール・FAXは登録済みのみ表示される', () => {
    renderDetail({
      type: 'node', id: 7, lat: 34.8, lon: 135.5,
      tags: {
        amenity: 'pharmacy',
        opening_hours: 'Mo-Fr 09:00-19:00; Sa 09:00-13:00',
        'contact:email': 'shop@example.com',
        'contact:fax': '+81-6-9999-8888'
      }
    })
    const dialog = screen.getByRole('dialog')
    // 営業時間値が営業時間行（🕐 付き）に表示される（表示のみ日本語化。データは元の値のまま）
    expect(within(dialog).getByText(/月〜金 9:00〜19:00／土 9:00〜13:00/)).toBeTruthy()
    // メール・FAXも最初から表示される（2段階廃止）
    const mail = within(dialog).getByRole('link', { name: /shop@example.com/ })
    expect(mail.getAttribute('href')).toBe('mailto:shop@example.com')
    expect(within(dialog).getByText(/FAX: \+81-6-9999-8888/)).toBeTruthy()
  })
})

describe('MobileFacilityDetail: 位置マップ（#62）', () => {
  it('座標がある場合、施設座標を中心に位置マップが表示される', () => {
    renderDetail()
    const dialog = screen.getByRole('dialog')
    // マップ本体（role=img）が存在する
    const mapEl = within(dialog).getByRole('img')
    expect(mapEl).toBeTruthy()
    // モック経由でMap作成の座標・マーカーを検証
    const map = mockState.api._state.maps[0]
    expect(map).toBeTruthy()
    expect(map._options.center).toEqual([135.5, 34.85]) // [lng, lat]順
    expect(mockState.api._state.markers[0]._lngLat).toEqual([135.5, 34.85])
  })

  it('位置マップはインタラクティブな設定で生成される（パン/ピンチズーム有効・回転・pitch無効）', () => {
    renderDetail()
    const map = mockState.api._state.maps[0]
    expect(map).toBeTruthy()
    // 操作: ドラッグパン・ホイールズーム・ピンチズームは有効、キーボードはオフ
    expect(map._options.dragPan).toBe(true)
    expect(map._options.scrollZoom).toBe(true)
    expect(map._options.touchZoomRotate).toBe(true)
    expect(map._options.keyboard).toBe(false)
    // 回転・pitchは全地図の方針どおり無効
    expect(map._options.dragRotate).toBe(false)
    expect(map._options.maxPitch).toBe(0)
    expect(map._options.pitchWithRotate).toBe(false)
    // ピンチズームの捻り回転のみ無効化（ピンチズーム自体は有効なまま）
    expect(map.touchZoomRotate._rotationDisabled).toBe(true)
  })

  it('座標がある場合、位置マップはスクロール領域の外（ヘッダーと情報エリアの間）に配置される', () => {
    renderDetail()
    const dialog = screen.getByRole('dialog')
    // 情報エリア（スクロール領域）は dialog の直接子
    const infoArea = dialog.querySelector('.overflow-y-auto')
    expect(infoArea).toBeTruthy()
    expect(infoArea.className).toContain('flex-1')
    const mapEl = within(dialog).getByRole('img', { name: /位置マップ/ })
    // 地図はスクロール領域の外にある
    expect(infoArea.contains(mapEl)).toBe(false)
    // 地図エリア（ラッパー）は dialog の直接子で、情報エリアより前に来る
    const zone = mapEl.parentElement
    expect(zone.parentElement).toBe(dialog)
    const children = Array.from(dialog.children)
    expect(children.indexOf(zone)).toBeLessThan(children.indexOf(infoArea))
    // 地図エリアは flex-1（シート高さに応じて伸縮）＋最小高さ220px
    expect(zone.className).toContain('flex-1')
    expect(zone.className).toContain('min-h-[220px]')
  })

  it('座標がない要素では地図エリア自体も非表示（その分情報エリアが広がる）', () => {
    renderDetail({ type: 'node', id: 9, tags: { amenity: 'bench' } })
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).queryByRole('img')).toBeNull()
    expect(mockState.api._state.maps).toHaveLength(0)
    // flex-1 の子要素は情報エリアのみ（地図エリアの分の高さを情報エリアが占める）
    const flexChildren = Array.from(dialog.children).filter((el) =>
      typeof el.className === 'string' && el.className.includes('flex-1')
    )
    expect(flexChildren).toHaveLength(1)
    expect(flexChildren[0]).toBe(dialog.querySelector('.overflow-y-auto'))
  })

  it('位置マップの追加でアクション（経路検索/閉じる）は維持される', () => {
    renderDetail()
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByRole('link', { name: /経路検索/ })).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: '閉じる' })).toBeTruthy()
  })

})

describe('MobileFacilityDetail: 経路検索ボタン', () => {
  it('座標がある場合、フッターに「経路検索」リンクが表示される', () => {
    renderDetail()
    const dialog = screen.getByRole('dialog')
    const link = within(dialog).getByRole('link', { name: /経路検索/ })
    expect(link.getAttribute('href')).toBe('https://www.google.com/maps/dir/?api=1&destination=34.85,135.5')
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toContain('noreferrer')
  })

  it('座標がない要素では「経路検索」リンクが表示されない', () => {
    renderDetail({ type: 'node', id: 9, tags: { amenity: 'bench' } })
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).queryByRole('link', { name: /経路検索/ })).toBeNull()
  })

})

describe('MobileFacilityDetail: バリアフリー情報（#61）', () => {
  it('wheelchair=yes なら「車椅子対応」バッジが表示される', () => {
    renderDetail({
      type: 'node', id: 5, lat: 34.8, lon: 135.5,
      tags: { amenity: 'restaurant', wheelchair: 'yes' }
    })
    const dialog = screen.getByRole('dialog')
    // バリアフリー情報は最初から表示される（2段階廃止）
    expect(within(dialog).getByText(/バリアフリー情報/)).toBeTruthy()
    expect(within(dialog).getByText('車椅子対応')).toBeTruthy()
  })

  it('wheelchair=limited + 説明（:ja優先）がnoteとして表示される', () => {
    renderDetail({
      type: 'node', id: 6, lat: 34.8, lon: 135.5,
      tags: {
        amenity: 'cinema',
        wheelchair: 'limited',
        'wheelchair:description': 'steps at main entrance',
        'wheelchair:description:ja': '正面入口に段差あり（7cm未満）'
      }
    })
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('車椅子一部対応')).toBeTruthy()
    // 説明はバリアフリーセクションのnoteに出る（タグ一覧は廃止されたため1箇所のみ）
    expect(within(dialog).getAllByText('正面入口に段差あり（7cm未満）')).toHaveLength(1)
  })

  it('トイレ・駐車・エレベーター等の複数項目が並ぶ', () => {
    renderDetail({
      type: 'way', id: 8, lat: 34.8, lon: 135.5,
      tags: {
        amenity: 'supermarket',
        wheelchair: 'yes',
        'toilets:wheelchair': 'no',
        'capacity:disabled': '2',
        elevator: 'yes', 'elevator:count': '1',
        tactile_paving: 'yes'
      }
    })
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('車椅子対応')).toBeTruthy()
    expect(within(dialog).getByText('バリアフリートイレ')).toBeTruthy()
    expect(within(dialog).getByText('なし')).toBeTruthy()
    expect(within(dialog).getByText('2台')).toBeTruthy()
    expect(within(dialog).getByText('エレベーター')).toBeTruthy()
    expect(within(dialog).getByText('点字ブロック')).toBeTruthy()
  })

  it('バリアフリータグがなければセクション自体が表示されない', () => {
    renderDetail()
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).queryByText(/バリアフリー情報/)).toBeNull()
  })

  it('バリアフリー要素（bf）でアイコンが対応表にある場合はヘッダーにアイコンが表示される', () => {
    renderDetail({
      type: 'node', id: 20, lat: 34.8, lon: 135.5, name: 'エレベーター',
      tags: { highway: 'elevator', name: 'エレベーター' },
      bf: { kind: 'node', tactile: null, lengthM: null, kerb: null, hasSound: false, hasVibration: false, geometry: [135.5, 34.8] }
    })
    const dialog = screen.getByRole('dialog')
    // エレベーターは対応表にあり（アイコン表示）
    expect(dialog.querySelector('img')).toBeTruthy()
    expect(dialog.querySelector('img').getAttribute('src')).toContain('icons/')
  })

  it('バリアフリー要素（bf）でアイコンが対応表に無い場合はヘッダーにアイコンが表示されない', () => {
    renderDetail({
      type: 'node', id: 21, lat: 34.8, lon: 135.5, name: '歩道',
      tags: { highway: 'footway', name: '歩道' },
      bf: { kind: 'node', tactile: 'yes', lengthM: null, kerb: null, hasSound: false, hasVibration: false, geometry: [135.5, 34.8] }
    })
    const dialog = screen.getByRole('dialog')
    // 歩道は fallback（アイコンなし）
    expect(dialog.querySelector('img')).toBeNull()
  })

  it('バリアフリー要素の数値情報（幅・勾配・平滑度・路面）は登録済み項目のみ表示される', () => {
    renderDetail({
      type: 'way', id: 22, lat: 34.8, lon: 135.5,
      tags: { highway: 'footway', width: '3', incline: '1:20', smoothness: 'smooth', surface: 'asphalt' },
      bf: { kind: 'way', tactile: 'yes', lengthM: 100, kerb: null, hasSound: false, hasVibration: false, geometry: [[135.5, 34.8], [135.51, 34.8]] }
    })
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('数値情報')).toBeTruthy()
    expect(within(dialog).getByText('幅')).toBeTruthy()
    expect(within(dialog).getByText('勾配')).toBeTruthy()
    expect(within(dialog).getByText('平滑度')).toBeTruthy()
    expect(within(dialog).getByText('路面')).toBeTruthy()
    expect(within(dialog).getByText('3 m')).toBeTruthy()
    expect(within(dialog).getByText('1:20')).toBeTruthy()
  })

  it('数値情報が未登録のときは「数値情報」セクションが表示されない', () => {
    renderDetail({
      type: 'way', id: 23, lat: 34.8, lon: 135.5,
      tags: { highway: 'footway' },
      bf: { kind: 'way', tactile: 'yes', lengthM: 100, kerb: null, hasSound: false, hasVibration: false, geometry: [[135.5, 34.8], [135.51, 34.8]] }
    })
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).queryByText('数値情報')).toBeNull()
  })
})

describe('MobileFacilityDetail: バリアフリー要素の登録情報（#70 Y4）', () => {
  const bfKerbNode = {
    type: 'node', id: 30, lat: 34.8, lon: 135.5,
    tags: { barrier: 'kerb', kerb: 'lowered', 'kerb:height': '0.02' },
    bf: { kind: 'node', tactile: null, lengthM: null, kerb: 'lowered', hasSound: false, hasVibration: false, geometry: [135.5, 34.8] }
  }

  it('縁石の高さ登録時は「数値情報」に「縁石の高さ」行が表示される', () => {
    renderDetail(bfKerbNode)
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('数値情報')).toBeTruthy()
    expect(within(dialog).getByText('縁石の高さ')).toBeTruthy()
    expect(within(dialog).getByText('2 cm')).toBeTruthy()
  })

  it('縁石の値は kerb のタグ値でも表示される（高さ未登録）', () => {
    renderDetail({ ...bfKerbNode, tags: { barrier: 'kerb', kerb: 'lowered' } })
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('縁石の高さ')).toBeTruthy()
    expect(within(dialog).getByText('低め（3 cm以下）')).toBeTruthy()
  })

  it('縁石タグが無い要素では「縁石の高さ」は出ない', () => {
    renderDetail({
      type: 'way', id: 31, lat: 34.8, lon: 135.5,
      tags: { highway: 'footway' },
      bf: { kind: 'way', tactile: 'yes', lengthM: 100, kerb: null, hasSound: false, hasVibration: false, geometry: [[135.5, 34.8], [135.51, 34.8]] }
    })
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).queryByText('縁石の高さ')).toBeNull()
  })

  it('車椅子状態は4状態の文字表示: wheelchair=yes → 対応', () => {
    renderDetail({
      type: 'node', id: 32, lat: 34.8, lon: 135.5,
      tags: { amenity: 'restaurant', wheelchair: 'yes' },
      bf: { kind: 'node', tactile: null, lengthM: null, kerb: null, hasSound: false, hasVibration: false, geometry: [135.5, 34.8] }
    })
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('対応')).toBeTruthy()
    expect(within(dialog).queryByText('車椅子対応')).toBeNull()
  })

  it('車椅子状態は4状態の文字表示: wheelchair=limited → 条件付き', () => {
    renderDetail({
      type: 'node', id: 33, lat: 34.8, lon: 135.5,
      tags: { amenity: 'restaurant', wheelchair: 'limited' },
      bf: { kind: 'node', tactile: null, lengthM: null, kerb: null, hasSound: false, hasVibration: false, geometry: [135.5, 34.8] }
    })
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('条件付き')).toBeTruthy()
    expect(within(dialog).queryByText('車椅子一部対応')).toBeNull()
  })

  it('車椅子状態は4状態の文字表示: wheelchair=no → 非対応', () => {
    renderDetail({
      type: 'node', id: 34, lat: 34.8, lon: 135.5,
      tags: { amenity: 'restaurant', wheelchair: 'no' },
      bf: { kind: 'node', tactile: null, lengthM: null, kerb: null, hasSound: false, hasVibration: false, geometry: [135.5, 34.8] }
    })
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('非対応')).toBeTruthy()
    expect(within(dialog).queryByText('車椅子非対応')).toBeNull()
  })

  it('車椅子タグが未登録の bf 要素では車椅子の状態は出ない', () => {
    renderDetail({
      type: 'node', id: 35, lat: 34.8, lon: 135.5,
      tags: { amenity: 'restaurant' },
      bf: { kind: 'node', tactile: null, lengthM: null, kerb: null, hasSound: false, hasVibration: false, geometry: [135.5, 34.8] }
    })
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).queryByText('車椅子')).toBeNull()
    expect(within(dialog).queryByText(/バリアフリー情報/)).toBeNull()
  })

  it('toilets:wheelchair は値に応じて表示される（bf）', () => {
    renderDetail({
      type: 'node', id: 36, lat: 34.8, lon: 135.5,
      tags: { amenity: 'restaurant', 'toilets:wheelchair': 'yes' },
      bf: { kind: 'node', tactile: null, lengthM: null, kerb: null, hasSound: false, hasVibration: false, geometry: [135.5, 34.8] }
    })
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('バリアフリートイレ')).toBeTruthy()
    expect(within(dialog).getByText('あり')).toBeTruthy()
  })
})

describe('MobileFacilityDetail: SNSリンク', () => {
  it('SNSタグが登録されている場合のみ、正しいURLでラベル付き外部リンクが表示される', () => {
    renderDetail({
      type: 'node', id: 3, lat: 34.8, lon: 135.5,
      tags: {
        amenity: 'cafe',
        phone: '+81-6-1234-5678',
        website: 'https://example.com/coffee',
        'contact:instagram': 'saka.cafe',           // アカウント名
        'contact:facebook': 'https://www.facebook.com/saka.cafe', // http値はそのまま
        'contact:twitter': '@saka',                 // 先頭@除去してx.com/<名>
        'contact:youtube': 'saka.channel'           // アカウント名
      }
    })
    const dialog = screen.getByRole('dialog')

    // アカウント名 → https://<ドメイン>/<名>（先頭@除去）
    const insta = within(dialog).getByRole('link', { name: /^Instagram/ })
    expect(insta.getAttribute('href')).toBe('https://instagram.com/saka.cafe')
    // http値はそのままURLとして使用
    const fb = within(dialog).getByRole('link', { name: /^Facebook/ })
    expect(fb.getAttribute('href')).toBe('https://www.facebook.com/saka.cafe')
    const x = within(dialog).getByRole('link', { name: /^X/ })
    expect(x.getAttribute('href')).toBe('https://x.com/saka')
    const yt = within(dialog).getByRole('link', { name: /^YouTube/ })
    expect(yt.getAttribute('href')).toBe('https://youtube.com/saka.channel')

    // すべて外部リンク（target=_blank + rel=noopener）
    for (const link of [insta, fb, x, yt]) {
      expect(link.getAttribute('target')).toBe('_blank')
      expect(link.getAttribute('rel')).toContain('noopener')
    }
    // 表示テキストはアカウント名（先頭@なし）
    expect(x.textContent).toContain('saka')
    expect(insta.textContent).toContain('saka.cafe')
  })

  it('SNSタグが登録されていない場合はSNSリンクが表示されない', () => {
    renderDetail() // FULL: SNSタグなし
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).queryByRole('link', { name: /^Instagram/ })).toBeNull()
    expect(within(dialog).queryByRole('link', { name: /^Facebook/ })).toBeNull()
    expect(within(dialog).queryByRole('link', { name: /^X/ })).toBeNull()
    expect(within(dialog).queryByRole('link', { name: /^YouTube/ })).toBeNull()
  })

  it('登録済みのSNSは一部だけならその分のみ表示される', () => {
    renderDetail({
      type: 'node', id: 4, lat: 34.8, lon: 135.5,
      tags: { amenity: 'bar', 'contact:instagram': '@bar.japan' }
    })
    const dialog = screen.getByRole('dialog')
    const insta = within(dialog).getByRole('link', { name: /^Instagram/ })
    expect(insta.getAttribute('href')).toBe('https://instagram.com/bar.japan')
    expect(within(dialog).queryByRole('link', { name: /^Facebook/ })).toBeNull()
    expect(within(dialog).queryByRole('link', { name: /^X/ })).toBeNull()
    expect(within(dialog).queryByRole('link', { name: /^YouTube/ })).toBeNull()
  })
})

describe('スクラップブックボタン（第2ピース・フッター）', () => {
  it('フッターに「スクラップブックに追加」ボタンがあり、既存ボタンと同じ並び', () => {
    renderDetail()
    const dialog = screen.getByRole('dialog')
    // 経路検索・スクラップブックに追加 の2アクションが並ぶ
    expect(within(dialog).getByRole('link', { name: /経路検索/ })).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: /スクラップブックに追加/ })).toBeTruthy()
  })

  it('押すと追加され「保存済み」に変わり、もう一度押すと元に戻る（toggle）', () => {
    renderDetail()
    const dialog = screen.getByRole('dialog')
    const btn = within(dialog).getByRole('button', { name: /スクラップブックに追加/ })
    expect(within(dialog).queryByRole('button', { name: /スクラップブックから削除/ })).toBeNull()

    fireEvent.click(btn)
    // (#73 U1) 表示が即座に「保存済み」に変わる（スクラップブックから削除にはしない）。
    // (#76 V3) 登録先は既定（default）で、追加先も default なので所属冊子名「デフォルト」が出る
    expect(within(dialog).getByRole('button', { name: /保存済み（デフォルト）/ })).toBeTruthy()
    expect(within(dialog).queryByRole('button', { name: /スクラップブックに追加/ })).toBeNull()
    // localStorage にも保存される
    const stored = JSON.parse(localStorage.getItem(MEMOCHO_STORAGE_KEY))
    expect(stored).toHaveLength(1)
    expect(stored[0]).toMatchObject({ type: 'node', id: 1001, name: 'テスト珈琲店' })

    // (#73 U2) もう一度押すと確認表示が出る（即削除しない）
    fireEvent.click(within(dialog).getByRole('button', { name: /保存済み/ }))
    expect(within(dialog).getByText('スクラップブックから削除しますか？')).toBeTruthy()
    // 確認表示の「削除する」で初めてごみ箱へ移動され「スクラップブックに追加」に戻る
    fireEvent.click(within(dialog).getByRole('button', { name: '削除する' }))
    expect(within(dialog).getByRole('button', { name: /スクラップブックに追加/ })).toBeTruthy()
    // アイテムはごみ箱としてストアに残る（deletedAt が付く）
    const stored2 = JSON.parse(localStorage.getItem(MEMOCHO_STORAGE_KEY))
    expect(stored2).toHaveLength(1)
    expect(stored2[0].deletedAt).toBeTruthy()
  })

  it('保存済みの施設で所属冊子名がボタンに出る', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([
      { type: 'node', id: 1001, name: 'テスト珈琲店', lat: 34.85, lon: 135.5, tags: null, memo: '', addedAt: null, bookId: 'sb_travel' },
    ]))
    localStorage.setItem(SCRAPBOOKS_STORAGE_KEY, JSON.stringify([
      { id: 'default', name: 'デフォルト' },
      { id: 'sb_travel', name: '旅行' },
    ]))
    // (#76 V3) 登録先を sb_travel にして、登録先冊子に登録済みなら「保存済み（旅行）」
    localStorage.setItem(REGISTRATION_BOOK_STORAGE_KEY, 'sb_travel')
    resetRegistrationBookStore()
    renderDetail()
    const dialog = screen.getByRole('dialog')
    // 登録先（sb_travel）にアクティブ登録があるため「保存済み（旅行）」
    expect(within(dialog).getByRole('button', { name: /保存済み（旅行）/ })).toBeTruthy()
    expect(within(dialog).queryByRole('button', { name: /スクラップブックに追加/ })).toBeNull()
  })

  it('登録先冊子に未登録だが他冊子に登録がある場合は「登録済みの冊子」行が出る', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([
      { type: 'node', id: 1001, name: 'テスト珈琲店', lat: 34.85, lon: 135.5, tags: null, memo: '', addedAt: null, bookId: 'sb_travel' },
    ]))
    localStorage.setItem(SCRAPBOOKS_STORAGE_KEY, JSON.stringify([
      { id: 'default', name: 'デフォルト' },
      { id: 'sb_travel', name: '旅行' },
    ]))
    // (#76 V3) 登録先は既定（default）。施設は sb_travel にのみ登録済み
    renderDetail()
    const dialog = screen.getByRole('dialog')
    // 登録先（default）に未登録なので「スクラップブックに追加」ボタン（保存済みではない）
    expect(within(dialog).getByRole('button', { name: /スクラップブックに追加/ })).toBeTruthy()
    expect(within(dialog).queryByRole('button', { name: /保存済み/ })).toBeNull()
    // 他冊子（旅行）に登録済みなので案内行が出る
    expect(within(dialog).getByText('登録済みの冊子：旅行')).toBeTruthy()
  })

  it('既存アクション（経路検索・閉じる）はスクラップブックボタンの追加後も維持される', () => {
    renderDetail()
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByRole('link', { name: /経路検索/ })).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: '閉じる' })).toBeTruthy()
  })

  it('localStorage に保存済みの施設ではフッター表示が「保存済み」（bookId 未指定→デフォルト）', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([
      { type: 'node', id: 1001, name: 'テスト珈琲店', lat: 34.85, lon: 135.5, tags: null, memo: '', addedAt: null },
    ]))
    renderDetail()
    const dialog = screen.getByRole('dialog')
    // bookId が未指定なので読み込み時に 'default' に正規化され、
    // 所属冊子名はデフォルトブックの名前（デフォルト）が出る
    expect(within(dialog).getByRole('button', { name: /保存済み（デフォルト）/ })).toBeTruthy()
    expect(within(dialog).queryByRole('button', { name: /スクラップブックに追加/ })).toBeNull()
  })

  it('保存済みボタンの1回タップでは確認表示が出る（削除されない）', () => {
    renderDetail()
    const dialog = screen.getByRole('dialog')
    // 追加
    fireEvent.click(within(dialog).getByRole('button', { name: /スクラップブックに追加/ }))
    // (#73 U2) 保存済みボタンのタップで確認表示が出る
    fireEvent.click(within(dialog).getByRole('button', { name: /保存済み/ }))
    expect(within(dialog).getByText('スクラップブックから削除しますか？')).toBeTruthy()
    // まだ削除されていない（localStorage に残る）
    const stored = JSON.parse(localStorage.getItem(MEMOCHO_STORAGE_KEY))
    expect(stored).toHaveLength(1)
    expect(stored[0].deletedAt).toBeUndefined()
  })

  it('確認表示のキャンセルで削除されない（確認表示が消える）', () => {
    renderDetail()
    const dialog = screen.getByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: /スクラップブックに追加/ }))
    fireEvent.click(within(dialog).getByRole('button', { name: /保存済み/ }))
    expect(within(dialog).getByText('スクラップブックから削除しますか？')).toBeTruthy()
    // キャンセルで確認表示が消え、削除されない
    fireEvent.click(within(dialog).getByRole('button', { name: 'キャンセル' }))
    expect(within(dialog).queryByText('スクラップブックから削除しますか？')).toBeNull()
    const stored = JSON.parse(localStorage.getItem(MEMOCHO_STORAGE_KEY))
    expect(stored).toHaveLength(1)
    expect(stored[0].deletedAt).toBeUndefined()
  })

  it('保存成功時は「『デフォルト』に保存しました」のフィードバックが表示される', () => {
    renderDetail()
    const dialog = screen.getByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: /スクラップブックに追加/ }))
    expect(within(dialog).getByText('『デフォルト』に保存しました')).toBeTruthy()
  })

  it('保存失敗時は「保存できませんでした。容量不足の可能性があります」が表示される', () => {
    // jsdom の localStorage.setItem は vi.spyOn でモックできないため、
    // saveMemocho そのものをモックして保存失敗を再現する
    const spy = vi.spyOn(memocho, 'saveMemocho').mockImplementation(() => {
      throw new Error('quota exceeded')
    })
    try {
      renderDetail()
      const dialog = screen.getByRole('dialog')
      fireEvent.click(within(dialog).getByRole('button', { name: /スクラップブックに追加/ }))
      expect(within(dialog).getByText('保存できませんでした。容量不足の可能性があります')).toBeTruthy()
    } finally {
      spy.mockRestore()
      localStorage.clear()
      resetMemochoStore()
      resetScrapbooksStore()
    }
  })
})

describe('MobileFacilityDetail: 固定高さシート（h-[85dvh]）', () => {
  it('全項目が最初から表示される（基本項目・ミニ地図・追加項目・SNS・バリアフリー・座標・OSMリンク・フッター）', () => {
    renderDetail({
      type: 'node', id: 1001, lat: 34.85, lon: 135.5,
      name: 'テスト珈琲店', // overpass.js が tags.name を上位に正規化した結果を模す
      tags: {
        name: 'テスト珈琲店', amenity: 'cafe', cuisine: 'coffee',
        'addr:city': '大阪市', 'addr:suburb': '梅田', 'addr:street': '1-1',
        phone: '+81-6-1234-5678', website: 'https://example.com/coffee',
        'contact:instagram': 'saka.cafe',
        wheelchair: 'yes'
      }
    })
    const dialog = screen.getByRole('dialog')
    // 基本項目
    expect(within(dialog).getByText('テスト珈琲店')).toBeTruthy()
    expect(within(dialog).getByText('喫茶店')).toBeTruthy()
    expect(within(dialog).getByText(/大阪市 梅田 1-1/)).toBeTruthy()
    expect(within(dialog).getByRole('link', { name: /^電話/ })).toBeTruthy()
    expect(within(dialog).getByRole('link', { name: /^Webサイト/ })).toBeTruthy()
    // ミニ地図
    expect(within(dialog).getByRole('img', { name: /位置マップ/ })).toBeTruthy()
    // 従来 full のみだった項目も最初から表示される
    expect(within(dialog).getByText('🍴 coffee')).toBeTruthy()
    expect(within(dialog).getByText(/34.85, 135.5/)).toBeTruthy()
    expect(within(dialog).getByRole('link', { name: /OSMで見る/ })).toBeTruthy()
    expect(within(dialog).getByRole('link', { name: /^Instagram/ })).toBeTruthy()
    expect(within(dialog).getByText(/バリアフリー情報/)).toBeTruthy()
    // フッター2ボタン＋閉じる
    expect(within(dialog).getByRole('link', { name: /経路検索/ })).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: /スクラップブックに追加/ })).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: '閉じる' })).toBeTruthy()
  })

  it('情報エリアは flex-1＋内部スクロール、フッターは最下部に固定される', () => {
    renderDetail()
    const dialog = screen.getByRole('dialog')
    // 情報エリア: flex-1（画面に応じて伸縮）+ overflow-y-auto（超過時のみ内部スクロール）
    const infoArea = dialog.querySelector('.overflow-y-auto')
    expect(infoArea).toBeTruthy()
    expect(infoArea.className).toContain('flex-1')
    // フッターはシート（dialog）の最後の直接子要素（最下部に固定）
    const footer = dialog.lastElementChild
    expect(footer.className).toContain('border-t')
    expect(within(footer).getByRole('button', { name: /スクラップブック/ })).toBeTruthy()
  })

  it('✕と背景タップで閉じる挙動は現行どおり', () => {
    const onClose = vi.fn()
    renderDetail(FULL, { onClose })
    const dialog = screen.getByRole('dialog')

    fireEvent.click(within(dialog).getByRole('button', { name: '閉じる' }))
    expect(onClose).toHaveBeenCalledTimes(1)

    cleanup()
    const onClose2 = vi.fn()
    renderDetail(FULL, { onClose: onClose2 })
    const backdrop = document.querySelector('.bg-black\\/40')
    fireEvent.click(backdrop)
    expect(onClose2).toHaveBeenCalledTimes(1)
  })
})

describe('MobileFacilityDetail: 「本体地図で見る」導線は廃止（onShowOnMap 削除）', () => {
  it('地図エリアは導線としてタップ可能になっていない（role=button 付与なし・「本体地図で見る」ラベルなし）', () => {
    renderDetail(FULL)
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).queryByRole('button', { name: 'この施設を本体地図に表示' })).toBeNull()
    expect(within(dialog).queryByText('本体地図で見る')).toBeNull()
    // 地図自体はインタラクティブに表示されたまま（pointer-events: none なし）
    const mapEl = within(dialog).getByRole('img', { name: /位置マップ/ })
    expect(mapEl.className).not.toContain('pointer-events-none')
    expect(mapEl.parentElement.getAttribute('role')).toBeNull()
  })
})

describe('MobileFacilityDetail: ローカル施設（#77 P1-3）', () => {
  const LOCAL = {
    type: 'local',
    id: '9f8e7d6c5b4a3210',
    name: '街角の喫茶店',
    lat: 34.85,
    lon: 135.5,
    tags: { name: '街角の喫茶店', amenity: 'cafe' },
  }

  it('ローカル施設では OSM ID・「OSMで見る」リンクが出ず、位置リンクと未登録注記が出る', () => {
    renderDetail(LOCAL)
    const dialog = screen.getByRole('dialog')
    // ヘッダーの OSM ID 行は出ない
    expect(screen.queryByText('local/9f8e7d6c5b4a3210')).toBeNull()
    // OSM 地物ページへのリンクは出ない
    expect(within(dialog).queryByRole('link', { name: /OSMで見る/ })).toBeNull()
    // 位置表示リンク（緯度経度から openstreetmap.org の位置表示へ）
    const locLink = within(dialog).getByRole('link', { name: /OSM地図で位置を見る/ })
    expect(locLink.getAttribute('href')).toBe('https://www.openstreetmap.org/#map=17/34.85/135.5')
    // OSM 未登録であることを伝える注記
    expect(screen.getByText('手動追加の施設です。OpenStreetMap にはまだ登録されていません。')).toBeTruthy()
  })

  it('ローカル施設でも種別ラベルは従来どおり tags から表示される', () => {
    renderDetail(LOCAL)
    expect(screen.getByText('喫茶店')).toBeTruthy()
  })
})

describe('MobileFacilityDetail: ローカル施設の編集（#77 P1-4）', () => {
  const LOCAL = {
    type: 'local',
    id: '9f8e7d6c5b4a3210',
    name: '街角の喫茶店',
    lat: 34.85,
    lon: 135.5,
    tags: { name: '街角の喫茶店', amenity: 'cafe' },
  }

  it('ローカル施設に「施設情報を編集」ボタンが出、OSM 地物には出ない', () => {
    renderDetail(LOCAL)
    expect(screen.getByRole('button', { name: /施設情報を編集/ })).toBeTruthy()
    cleanup()
    renderDetail(FULL)
    expect(screen.queryByRole('button', { name: /施設情報を編集/ })).toBeNull()
  })

  it('編集フォームは現在の名称・種別・位置を初期値にし、登録先冊子を選ばない', () => {
    renderDetail(LOCAL)
    fireEvent.click(screen.getByRole('button', { name: /施設情報を編集/ }))
    // フォームから表示（位置選択ステップではない）
    const nameInput = screen.getByLabelText(/名称/)
    expect(nameInput.value).toBe('街角の喫茶店')
    // 種別は代表タグから逆引きで事前選択（amenity=cafe → cafe）
    const category = screen.getByRole('combobox', { name: '種別' })
    expect(category.value).toBe('cafe')
    // 位置表示（現在位置）
    expect(screen.getByTestId('local-facility-location').textContent).toBe('緯度 34.85000, 経度 135.50000')
    // 編集は全アイテムに反映されるため、登録先冊子セレクトは出ない
    expect(screen.queryByRole('combobox', { name: '登録先冊子' })).toBeNull()
  })

  it('名称を変更して保存 → localStorage に反映され「変更を保存しました」が表示され、パネルが閉じる', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([{ ...LOCAL, bookId: 'default' }]))
    renderDetail(LOCAL)
    fireEvent.click(screen.getByRole('button', { name: /施設情報を編集/ }))
    fireEvent.change(screen.getByLabelText(/名称/), { target: { value: '改名カフェ' } })
    fireEvent.click(screen.getByRole('button', { name: '変更を保存' }))
    // フィードバック表示
    expect(screen.getByText('変更を保存しました')).toBeTruthy()
    // パネルは閉じる（詳細へ戻る）
    expect(screen.queryByRole('dialog', { name: '施設情報を編集' })).toBeNull()
    // ストアに反映される
    const stored = JSON.parse(localStorage.getItem(MEMOCHO_STORAGE_KEY))
    expect(stored).toHaveLength(1)
    expect(stored[0].name).toBe('改名カフェ')
    expect(stored[0].tags.name).toBe('改名カフェ')
  })

  it('種別を変更すると代表タグが tags に書き換わる', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([{ ...LOCAL, bookId: 'default' }]))
    renderDetail(LOCAL)
    fireEvent.click(screen.getByRole('button', { name: /施設情報を編集/ }))
    fireEvent.change(screen.getByRole('combobox', { name: '種別' }), { target: { value: 'restaurant' } })
    fireEvent.click(screen.getByRole('button', { name: '変更を保存' }))
    const stored = JSON.parse(localStorage.getItem(MEMOCHO_STORAGE_KEY))
    expect(stored[0].tags).toEqual({ name: '街角の喫茶店', amenity: 'restaurant' })
  })

  it('「位置を直す」で位置を変更して保存すると lat/lon が反映される', async () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([{ ...LOCAL, bookId: 'default' }]))
    renderDetail(LOCAL)
    fireEvent.click(screen.getByRole('button', { name: /施設情報を編集/ }))
    // 位置選択ステップへ
    fireEvent.click(screen.getByRole('button', { name: '位置を直す' }))
    // 詳細の位置マップ（maps[0]）＋位置選択マップ（maps[1]）
    const activeMaps = mockState.api._state.maps.filter((m) => !m._removed)
    const map = activeMaps[activeMaps.length - 1]
    expect(map).toBeTruthy()
    expect(map._options.center).toEqual([135.5, 34.85]) // 現在位置が中心
    // モックで中心を動かし move を発火
    map._options.center = [135.51, 34.86]
    map.fire('move')
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'この位置を使う' }).disabled).toBe(false)
    )
    fireEvent.click(screen.getByRole('button', { name: 'この位置を使う' }))
    fireEvent.click(screen.getByRole('button', { name: '変更を保存' }))
    const stored = JSON.parse(localStorage.getItem(MEMOCHO_STORAGE_KEY))
    expect(stored[0].lat).toBe(34.86)
    expect(stored[0].lon).toBe(135.51)
  })

  it('名称が空のときは保存せずエラー表示する', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([{ ...LOCAL, bookId: 'default' }]))
    renderDetail(LOCAL)
    fireEvent.click(screen.getByRole('button', { name: /施設情報を編集/ }))
    fireEvent.change(screen.getByLabelText(/名称/), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: '変更を保存' }))
    expect(screen.getByRole('alert').textContent).toBe('名称を入力してください。')
    // ストアは変更されない
    const stored = JSON.parse(localStorage.getItem(MEMOCHO_STORAGE_KEY))
    expect(stored[0].name).toBe('街角の喫茶店')
  })
})

describe('MobileFacilityDetail: Wikipedia / Wikidata（#81）', () => {
  const WIKI_FACILITY = {
    type: 'node', id: 40, lat: 34.85, lon: 135.5, name: '清水寺',
    tags: { name: '清水寺', tourism: 'attraction', wikipedia: 'ja:清水寺', wikidata: 'Q42' }
  }

  const wikiSummary = {
    extract: '清水寺（きよみずじ）は、京都府京都市東山区に所在する日蓮宗の寺院。',
    thumbnail: 'https://upload.wikimedia.org/thumb/kiyomizu.jpg',
    pageUrl: 'https://ja.wikipedia.org/wiki/%E6%B8%85%E6%B0%B4%E5%AF%BA'
  }

  it('概要が取れた場合は、画像・概要文・「Wikipediaで読む」リンク・出典注記が表示される', async () => {
    mockState.wiki.summary = wikiSummary
    renderDetail(WIKI_FACILITY)
    const dialog = screen.getByRole('dialog')

    // 概要セクションが非同期取得の後に表示される
    await waitFor(() => expect(within(dialog).getByText('Wikipedia')).toBeTruthy())
    // サムネイル画像（aria-hidden のため role 指定ではなく src で検証）
    const img = dialog.querySelector('img[src="https://upload.wikimedia.org/thumb/kiyomizu.jpg"]')
    expect(img).toBeTruthy()
    // 概要文（冒頭）
    expect(within(dialog).getByText(/清水寺（きよみずじ）は/)).toBeTruthy()
    // 「Wikipediaで読む」リンク（記事ページを新しいタブで開く）
    const link = within(dialog).getByRole('link', { name: /Wikipediaで読む/ })
    expect(link.getAttribute('href')).toBe(wikiSummary.pageUrl)
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toContain('noopener')
    // 出典の注記
    expect(within(dialog).getByText(/出典: Wikipedia（CC BY-SA）/)).toBeTruthy()
    // 取得は詳細シート開いたときに行われた
    expect(mockState.wiki.calls).toEqual([{ lang: 'ja', title: '清水寺' }])
  })

  it('画像が無い記事は概要文だけ表示する', async () => {
    mockState.wiki.summary = { ...wikiSummary, thumbnail: null }
    renderDetail(WIKI_FACILITY)
    await screen.findByText(wikiSummary.extract)
    expect(screen.getByText(/出典: Wikipedia/)).toBeTruthy()
    expect(screen.getByRole('dialog').querySelector('img[src*="wikimedia"]')).toBeNull()
  })

  it('brand:wikidata だけではリンクや取得を追加しない', () => {
    renderDetail({ ...FULL, tags: { ...FULL.tags, 'brand:wikidata': 'Q42' } })
    expect(screen.queryByRole('link', { name: /Wikidataで見る/ })).toBeNull()
    expect(mockState.wiki.calls).toHaveLength(0)
  })

  it('施設切替後は前の記事の概要を表示せず、遅い応答も無視する', async () => {
    mockState.wiki.summary = wikiSummary
    const { rerender } = renderDetail(WIKI_FACILITY)
    await screen.findByText(wikiSummary.extract)

    let resolvePending
    mockState.wiki.summary = new Promise(resolve => { resolvePending = resolve })
    const next = { ...WIKI_FACILITY, id: 99, tags: { wikipedia: 'en:Other' } }
    rerender(<MobileFacilityDetail detail={{ result: next }} onClose={() => {}} />)
    expect(screen.queryByText(wikiSummary.extract)).toBeNull()
    expect(screen.getByRole('link', { name: /Wikipediaで読む/ }).getAttribute('href'))
      .toBe('https://en.wikipedia.org/wiki/Other')

    rerender(<MobileFacilityDetail detail={{ result: FULL }} onClose={() => {}} />)
    await act(async () => { resolvePending(wikiSummary) })
    expect(screen.queryByText(wikiSummary.extract)).toBeNull()
    expect(screen.queryByRole('link', { name: /Wikipediaで読む/ })).toBeNull()
  })

  it('概要が取れなかった場合（記事なし・取得失敗）はリンクのみになる', async () => {
    mockState.wiki.summary = null
    renderDetail(WIKI_FACILITY)
    const dialog = screen.getByRole('dialog')
    // リンクは表示される（記事ページへの URL）
    const link = within(dialog).getByRole('link', { name: /Wikipediaで読む/ })
    expect(link.getAttribute('href')).toBe('https://ja.wikipedia.org/wiki/%E6%B8%85%E6%B0%B4%E5%AF%BA')
    // 概要セクション（見出し・出典注記・画像）は出ない
    expect(within(dialog).queryByText('Wikipedia')).toBeNull()
    expect(within(dialog).queryByText(/出典: Wikipedia/)).toBeNull()
    expect(mockState.wiki.calls).toEqual([{ lang: 'ja', title: '清水寺' }])
  })

  it('言語コード付きタグ（en:）は英語版に取得し、英語版の URL でリンクする', async () => {
    mockState.wiki.summary = null
    renderDetail({
      type: 'node', id: 41, lat: 34.85, lon: 135.5, name: 'Kiyomizu-dera',
      tags: { name: 'Kiyomizu-dera', tourism: 'attraction', wikipedia: 'en:Kiyomizu-dera' }
    })
    const dialog = screen.getByRole('dialog')
    const link = within(dialog).getByRole('link', { name: /Wikipediaで読む/ })
    expect(link.getAttribute('href')).toBe('https://en.wikipedia.org/wiki/Kiyomizu-dera')
    expect(mockState.wiki.calls).toEqual([{ lang: 'en', title: 'Kiyomizu-dera' }])
  })

  it('wikipedia タグが無い施設では概要もリンクも出ず、取得もしない', () => {
    renderDetail() // FULL: wikipedia タグなし
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).queryByRole('link', { name: /Wikipediaで読む/ })).toBeNull()
    expect(within(dialog).queryByText('Wikipedia')).toBeNull()
    expect(mockState.wiki.calls).toHaveLength(0)
  })

  it('wikidata タグがある場合、最下部に「Wikidataで見る」リンクが表示される', () => {
    renderDetail(WIKI_FACILITY)
    const dialog = screen.getByRole('dialog')
    const link = within(dialog).getByRole('link', { name: /Wikidataで見る/ })
    expect(link.getAttribute('href')).toBe('https://www.wikidata.org/wiki/Q42')
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toContain('noopener')
    // OSMで見るリンクもそのまま残る
    expect(within(dialog).getByRole('link', { name: /OSMで見る/ })).toBeTruthy()
  })

  it('wikidata タグに複数の値（; 区切り）がある場合は先頭の有効な QID を使う', () => {
    renderDetail({
      type: 'node', id: 42, lat: 34.85, lon: 135.5, name: 'テスト施設',
      tags: { name: 'テスト施設', tourism: 'attraction', wikidata: 'invalid;Q123' }
    })
    const link = screen.getByRole('link', { name: /Wikidataで見る/ })
    expect(link.getAttribute('href')).toBe('https://www.wikidata.org/wiki/Q123')
  })

  it('wikidata タグが無い場合は「Wikidataで見る」リンクは出ない', () => {
    renderDetail() // FULL: wikidata タグなし
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).queryByRole('link', { name: /Wikidataで見る/ })).toBeNull()
  })

  it('ローカル施設でも wikidata タグがあれば「Wikidataで見る」リンクが出る（OSMリンクは出ない）', () => {
    renderDetail({
      type: 'local', id: '1234567890abcdef', name: '手動追加施設',
      lat: 34.85, lon: 135.5,
      tags: { name: '手動追加施設', amenity: 'cafe', wikidata: 'Q42' }
    })
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).queryByRole('link', { name: /OSMで見る/ })).toBeNull()
    const link = within(dialog).getByRole('link', { name: /Wikidataで見る/ })
    expect(link.getAttribute('href')).toBe('https://www.wikidata.org/wiki/Q42')
  })
})
