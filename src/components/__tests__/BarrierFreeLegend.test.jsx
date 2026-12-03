// @vitest-environment jsdom
/**
 * (#62) バリアフリー検索の凡例（BarrierFreeLegend）コンポーネントテスト
 *
 * 凡例は地図上のオーバーレイではなく、地図本体の「下」の通常フローで描画する。
 * - 表示条件: resultKind === 'barrier_free' かつ結果が1件以上。コンポーネント内で
 *   AppContext から判定し、条件を満たさない場合は null（非表示）。
 * - 線（歩道）3種・点（ノード役割）3種のラベルと色を列挙する。
 * - 色は bf-line / bf-node レイヤと同一の共有定数（barrierFreeGeoJSON.js）を使う。
 * - 配置は absolute 位置指定を持たない（地図上のオーバーレイにならない）。
 *
 * 地図本体の下に描画される位置関係のテストは
 * barrierFreeLegendPlacement.test.jsx を参照。
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup } from '@testing-library/react'
import BarrierFreeLegend from '../BarrierFreeLegend'
import { AppContext } from '../../context/AppContext'
import { PASSABILITY_COLORS, PASSABILITY_GRADIENTS, NODE_ROLE_COLORS, BF_NEW_ELEMENT_COLORS } from '../../utils/barrierFreeGeoJSON'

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

describe('内容（ラベルと色）', () => {
  const renderBf = () => renderLegend({ results: [BF_RESULT], resultKind: 'barrier_free' })

  // グループ見出しの div を見つけて、その親（グループ容器）を返す
  const groupByHeading = (view, text) => {
    const heading = [...view.container.querySelectorAll('div')].find((d) => d.textContent.trim() === text)
    expect(heading).toBeTruthy()
    return heading.parentElement
  }

  it('通りやすさグループの4つのスウォッチ色が PASSABILITY_COLORS と一致する', () => {
    const { view } = renderBf()
    const group = groupByHeading(view, '通りやすさ（車椅子）')
    const items = [...group.querySelectorAll('li')].slice(0, 4)
    const expected = [PASSABILITY_COLORS.good, PASSABILITY_COLORS.caution, PASSABILITY_COLORS.hard, PASSABILITY_COLORS.unknown]
    items.forEach((li, i) => {
      const swatch = li.querySelector('span[aria-hidden="true"]')
      expect(swatch.style.backgroundColor).toBe(hexToRgb(expected[i]))
    })
  })

  it('通りやすさグループにスロープのグラデーション例（薄い→濃い）がある', () => {
    const { view } = renderBf()
    const group = groupByHeading(view, '通りやすさ（車椅子）')
    const li = [...group.querySelectorAll('li')].find((l) => l.textContent.includes('スロープ'))
    expect(li).toBeTruthy()
    expect(li.textContent).toContain('濃い方が高い位置')
    const swatch = li.querySelector('span[aria-hidden="true"]')
    expect(swatch.style.background).toContain('linear-gradient')
  })

  it('施設・案内グループのスウォッチ色が BF_NEW_ELEMENT_COLORS / NODE_ROLE_COLORS と一致する', () => {
    const { view } = renderBf()
    const group = groupByHeading(view, '施設・案内')
    const items = [...group.querySelectorAll('li')]
    const expected = [BF_NEW_ELEMENT_COLORS.elevator, BF_NEW_ELEMENT_COLORS.toilets, BF_NEW_ELEMENT_COLORS.parking, NODE_ROLE_COLORS.signal]
    items.forEach((li, i) => {
      const swatch = li.querySelector('span[aria-hidden="true"]')
      expect(swatch.style.backgroundColor).toBe(hexToRgb(expected[i]))
    })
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
