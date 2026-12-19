// @vitest-environment jsdom
/**
 * (#62) バリアフリー検索の凡例（BarrierFreeLegend）コンポーネントテスト
 *
 * 凡例は地図上のオーバーレイではなく、地図本体の「下」の通常フローで描画する。
 * - 表示条件: resultKind === 'barrier_free' かつ結果が1件以上。コンポーネント内で
 *   AppContext から判定し、条件を満たさない場合は null（非表示）。
 * - (2026-12-17) 市のマップ（誘導ブロックの線誘導／街角整備・エレベーター・
 *   音響信号）に対応するラベル。点字ブロック付き歩道は太い線のスウォッチで示す。
 * - 色は bf-line / bf-node レイヤと同一の共有定数（barrierFreeGeoJSON.js）を使う。
 * - 配置は absolute 位置指定を持たない（地図上のオーバーレイにならない）。
 *
 * 地図本体の下に描画される位置関係のテストは
 * barrierFreeLegendPlacement.test.jsx を参照。
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, fireEvent, cleanup } from '@testing-library/react'
import BarrierFreeLegend from '../BarrierFreeLegend'
import { AppContext } from '../../context/AppContext'
import { PASSABILITY_COLORS, PASSABILITY_GRADIENTS, NODE_ROLE_COLORS, BF_NEW_ELEMENT_COLORS } from '../../utils/barrierFreeGeoJSON'
import { getFacilityIcon, facilityIconUrl } from '../../utils/facilityIcon'

// 表示条件テスト用のバリアフリー結果（barrierFreeMapView.test.jsx と同一形状）
const BF_RESULT = {
  id: 1, type: 'way',
  tags: { highway: 'footway', tactile_paving: 'yes' },
  lat: 34.6705, lon: 135.4805, name: null, osmId: 'way/1',
  bf: { kind: 'way', tactile: 'yes', lengthM: 120, kerb: null, hasSound: false, hasVibration: false,
    geometry: [[135.48, 34.67], [135.481, 34.6705], [135.482, 34.671]] }
}

function renderLegend(state = {}) {
  const fullState = {
    results: [], resultKind: null, ...state
  }
  const view = render(
    <AppContext.Provider value={{ state: fullState, dispatch: vi.fn() }}>
      <BarrierFreeLegend />
    </AppContext.Provider>
  )
  return { view, state: fullState }
}

// 16進カラーを jsdom の style.backgroundColor が返す rgb 文字列に変換
function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16)
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`
}

beforeEach(() => {})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('開閉（2026-12-19: 初期は閉じた状態）', () => {
  it('初期は折りたたみ（閉じ）状態で、凡例の内容は描画されない', () => {
    const { view } = renderLegend({ results: [BF_RESULT], resultKind: 'barrier_free' })
    const toggle = view.getByRole('button', { name: /凡例/ })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    // 内容の見出しは閉じているので出ていない
    expect(view.queryByText('経路（通りやすさ・車椅子）')).toBeNull()
    expect(view.queryByText('施設・案内')).toBeNull()
  })

  it('凡例ボタンで開閉できる', () => {
    const { view } = renderLegend({ results: [BF_RESULT], resultKind: 'barrier_free' })
    const toggle = view.getByRole('button', { name: /凡例/ })
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(view.getByText('経路（通りやすさ・車椅子）')).toBeTruthy()
    expect(view.getByText('施設・案内')).toBeTruthy()
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(view.queryByText('施設・案内')).toBeNull()
  })
})

describe('内容（ラベルと色）', () => {
  // 初期は閉じた状態なので、内容テストは開いてから検証する
  const renderBf = () => {
    const r = renderLegend({ results: [BF_RESULT], resultKind: 'barrier_free' })
    fireEvent.click(r.view.getByRole('button', { name: /凡例/ }))
    return r
  }

  // グループ見出しの div を見つけて、その親（グループ容器）を返す
  const groupByHeading = (view, text) => {
    const heading = [...view.container.querySelectorAll('div')].find((d) => d.textContent.trim() === text)
    expect(heading).toBeTruthy()
    return heading.parentElement
  }

  it('経路グループの先頭は点字ブロック付き歩道（太い線のスウォッチ）である', () => {
    const { view } = renderBf()
    const group = groupByHeading(view, '経路（通りやすさ・車椅子）')
    const items = [...group.querySelectorAll('li')]
    const route = items[0]
    expect(route.textContent).toContain('点字ブロック付き歩道（線誘導）')
    expect(route.textContent).toContain('太い線')
    const swatch = route.querySelector('span[aria-hidden="true"]')
    // 太い線（h-[6px]）。他の線スウォッチ（h-[3px]）より太い
    expect(swatch.className).toContain('h-[6px]')
    expect(swatch.style.backgroundColor).toBe(hexToRgb(PASSABILITY_COLORS.good))
  })

  it('経路グループの4つの通りやすさスウォッチ色が PASSABILITY_COLORS と一致する', () => {
    const { view } = renderBf()
    const group = groupByHeading(view, '経路（通りやすさ・車椅子）')
    // 先頭は点字ブロック（経路）の項目なので 1〜4 番目を通りやすさとして見る
    const items = [...group.querySelectorAll('li')].slice(1, 5)
    const expected = [PASSABILITY_COLORS.good, PASSABILITY_COLORS.caution, PASSABILITY_COLORS.hard, PASSABILITY_COLORS.unknown]
    items.forEach((li, i) => {
      const swatch = li.querySelector('span[aria-hidden="true"]')
      expect(swatch.style.backgroundColor).toBe(hexToRgb(expected[i]))
    })
    // ラベル（市のマップの名称・例の併記）
    expect(items.map((li) => li.textContent)).toEqual([
      '通りやすい', '注意', '通りにくい（階段など）', '情報なし（横断歩道など）'
    ])
  })

  it('経路グループにスロープのグラデーション例（薄い→濃い）がある', () => {
    const { view } = renderBf()
    const group = groupByHeading(view, '経路（通りやすさ・車椅子）')
    const li = [...group.querySelectorAll('li')].find((l) => l.textContent.includes('スロープ'))
    expect(li).toBeTruthy()
    expect(li.textContent).toContain('濃い方が高い位置')
    const swatch = li.querySelector('span[aria-hidden="true"]')
    expect(swatch.style.background).toContain('linear-gradient')
  })

  it('施設・案内グループは市のマップの名称（音響信号・街角整備）で表示し、色が定数と一致する', () => {
    const { view } = renderBf()
    const group = groupByHeading(view, '施設・案内')
    const items = [...group.querySelectorAll('li')]
    expect(items.map((li) => li.textContent)).toEqual([
      'エレベーター', '音響信号（音・振動案内）', '街角整備（低い縁石）', 'トイレ', '車椅子用駐車場'
    ])
    // 点スウォッチの項目（トイレを除く）は定数色と一致する
    const dotExpected = [
      BF_NEW_ELEMENT_COLORS.elevator, NODE_ROLE_COLORS.signal,
      PASSABILITY_COLORS.good, null, BF_NEW_ELEMENT_COLORS.parking
    ]
    items.forEach((li, i) => {
      const swatch = li.querySelector('span[aria-hidden="true"]')
      if (dotExpected[i] === null) {
        // トイレは点スウォッチを持たない（通常アイコンに置換済み）
        expect(swatch).toBeNull()
        return
      }
      expect(swatch.style.backgroundColor).toBe(hexToRgb(dotExpected[i]))
    })
  })

  it('施設・案内グループのトイレは点スウォッチではなく通常の施設アイコン（toilet.png）を表示する', () => {
    const { view } = renderBf()
    const group = groupByHeading(view, '施設・案内')
    const toiletLi = [...group.querySelectorAll('li')].find((li) => li.textContent === 'トイレ')
    expect(toiletLi).toBeTruthy()
    const img = toiletLi.querySelector('img')
    expect(img).toBeTruthy()
    // 他施設と同じ getFacilityIcon 解決（amenity=toilets → toilet.png）の URL
    const expectedUrl = facilityIconUrl(getFacilityIcon({ amenity: 'toilets' }))
    expect(expectedUrl).toMatch(/toilet\.png$/)
    expect(img.getAttribute('src')).toBe(expectedUrl)
    // 種別色の点は出ていない（アイコンは aria-hidden の装飾画像）
    expect(toiletLi.querySelector('span[aria-hidden="true"]')).toBeNull()
    expect(img.getAttribute('aria-hidden')).toBe('true')
  })

  it('凡例には旧横断歩道ピンクと旧トイレ・駐車場の種別色が含まれない', () => {
    const { view } = renderBf()
    const all = [...view.container.querySelectorAll('span[aria-hidden="true"]')]
    const bgColors = all.map((s) => s.style.backgroundColor)
    // 横断歩道のピンク（#db2777 = rgb(219, 39, 119)）は廃止
    expect(bgColors).not.toContain('rgb(219, 39, 119)')
    // 旧トイレのフuchsia（#a21caf = rgb(162, 28, 175)）は廃止
    expect(bgColors).not.toContain('rgb(162, 28, 175)')
    // 旧駐車場の緑（#059669 = rgb(5, 150, 105)）は廃止
    expect(bgColors).not.toContain('rgb(5, 150, 105)')
  })
})

describe('配置（地図上のオーバーレイにならない）', () => {
  it('ルート要素に absolute 位置指定を持たない（通常フロー描画）', () => {
    const { view } = renderLegend({ results: [BF_RESULT], resultKind: 'barrier_free' })
    const root = view.container.firstChild
    expect(root).toBeTruthy()
    expect(root.className).not.toContain('absolute')
    expect(root.className).not.toContain('z-[')
  })
})
